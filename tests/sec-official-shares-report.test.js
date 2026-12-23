'use strict';
// The scripts around the official share counts (W17 step 5b): reader of the bulk tables, log of left-out listings, causes, sample.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { tsvReader } = require('../scripts/sec-cover-fetch.js');
const { months, receiptsOf } = require('../scripts/sec-share-events-fetch.js');
const { balanceSheets, skippedInLog, causeOf, issueSigns, drawSample } = require('../scripts/sec-official-shares-report.js');
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + e.message.split('\n').slice(0, 12).join('\n  ')); } };

test('bulk reader: rows survive any chunk border, a missing column stops it', () => {
  const file = Buffer.from('adsh\tvalue\ttag\r\na\tCaf\u00e9\tX\r\nb\t2\tY\r\nc\t3\tX'), read = (size) => { const r = tsvReader(['adsh', 'value'], (row) => row.adsh !== 'b'); for (let i = 0; i < file.length; i += size) r.push(file.subarray(i, i + size)); return r.end(); };
  for (const size of [1, 7, 1000]) assert.deepEqual(read(size), { rows: [{ adsh: 'a', value: 'Caf\u00e9' }, { adsh: 'c', value: '3' }], lines: 3 });
  const other = tsvReader(['dimh'], () => true);
  assert.throws(() => other.push(file), /column missing/);
  assert.throws(() => tsvReader(['adsh'], () => true).end(), /empty table/);
});
test('months end at the data day', () => assert.deepEqual(months('2026-11-01', '2026-12-19'), [['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-19']]));
test('receipts: a cut filing list is no proof that none are registered', () => {
  const subs = (form, files) => ({ filings: { recent: { form }, files } });
  assert.deepEqual([receiptsOf(subs(['20-F', 'F-6EF'], [{}])), receiptsOf(subs(['20-F'], [])), receiptsOf(subs(['20-F'], [{}]))], [true, false, null]);
});
test('listings left out by the daily pull, from its log', () => {
  const log = '2026-12-19T08:35:49.7Z [INFO]   \u2298 BV skipped: mcap=0.75B < $0.8B (Small-Cap)\n[INFO]   \u2298 1234.T skipped: mcap=0.31B < $0.8B (Small-Cap)\n[INFO] AAPL done';
  assert.deepEqual([...skippedInLog(log)], [['BV', 0.75e9], ['1234.T', 0.31e9]]);
});
const row = (more) => ({ ticker: 'ABC', form: '10-Q', price: 10, today: 1e9, shares: 1e8, impliedShares: 1e8, classes: [{ value: 1e8, symbols: ['ABC'] }], ...more });
test('balance sheets: the rendered page first, else the store of the data sets, never a guess', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shares-')), cik = '0000000001', save = (parts, text) => { const file = path.join(dir, ...parts); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, zlib.gzipSync(text)); };
  try {
    const stored = (label) => [{ kind: 'income', rows: [{ concept: 'us-gaap:Revenues', label: 'Revenue', values: {} }] }, { kind: 'balance', rows: [{ concept: 'us-gaap:CommonStockValue', label, values: { '202512|0': 1 } }] }];
    save(['print', cik, '2026q1.json.gz'], JSON.stringify({ a: stored('from the store'), b: stored('Class A common stock') }));
    save(['faces', cik, 'a', 'FilingSummary.xml.gz'], '<Report><HtmlFileName>R2.htm</HtmlFileName><ShortName>Consolidated Balance Sheets</ShortName><MenuCategory>Statements</MenuCategory></Report>');
    save(['faces', cik, 'a', 'R2.htm.gz'], '<tr><th class="tl">Balance Sheets - USD ($)</th><th>Sep. 30, 2026</th></tr><tr><td><a onclick="Show.showAR( this, \'defref_us-gaap_CommonStockValue\', window );">Class A shares</a></td><td class="nump">$ 5</td></tr>');
    const read = (dirs) => [...balanceSheets(cik, ['a', 'b', 'c'], dirs)].map(([accn, rows]) => [accn, rows.map((r) => r.label)]).sort();
    assert.deepEqual(read({ print: path.join(dir, 'print'), faces: path.join(dir, 'faces') }), [['a', ['Class A shares']], ['b', ['Class A common stock']]]);
    assert.deepEqual(read({ print: path.join(dir, 'print') })[0], ['a', ['from the store']]);
    assert.deepEqual(read({}), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('causes of a difference', () => {
  assert.equal(causeOf(row({ classes: [{ value: 2e7, symbols: ['ABC'] }] })), 'whole-number-factor:5');
  assert.equal(causeOf(row({ classes: [{ value: 6e7, symbols: ['ABC'] }, { value: 4e7, symbols: ['ABCB'] }] })), 'vendor-values-all-classes-at-one-price');
  assert.equal(causeOf(row({ shares: 8e7, classes: [{ value: 8e7, symbols: ['ABC'] }] })), 'vendor-adds-units-or-classes-not-on-the-cover');
  assert.equal(causeOf(row({ classes: [{ value: 8.5e7, symbols: ['ABC'] }] })), 'vendor-count-higher');
  assert.equal(causeOf(row({ classes: [{ value: 1.2e8, symbols: ['ABC'] }] })), 'vendor-count-lower');
  assert.equal(causeOf(row({ form: '20-F', classes: [{ value: 8.5e7, symbols: ['ABC'] }] })), 'count-of-a-yearly-report');
});
test('signs of new shares are taken only between the count and the data day', () => {
  const f = (filed, form, items = '') => ({ filed, form, items });
  assert.deepEqual(issueSigns([f('2026-11-10', '424B5'), f('2026-11-11', '8-K', '1.01,3.02'), f('2026-12-20', 'SC TO-I'), f('2026-10-01', '424B4')], '2026-10-31', '2026-12-19'), ['prospectus', 'unregistered-sale']);
});
test('the sample is the same on every draw and names each firm once', () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ cik: String(i).padStart(10, '0'), accn: 'a' + i, ticker: 'T' + i, reason: i % 10 === 0 ? 'receipts-registered' : null, classes: i % 3 === 0 ? [{}, {}] : [{}] }));
  const covers = new Map(rows.filter((_, i) => i % 7 === 0).map((r) => [r.cik, [{ splits: [{ day: '2025-06-01', value: 2, where: '' }] }]]));
  const drawn = drawSample(rows, covers);
  assert.deepEqual(drawn, drawSample([...rows].reverse(), covers));
  assert.deepEqual([drawn.length, new Set(drawn.map((r) => r.cik)).size, drawn.filter((r) => r.group === 'split-since-2025').length], [25, 25, 5]);
});

console.log('sec-official-shares-report: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
