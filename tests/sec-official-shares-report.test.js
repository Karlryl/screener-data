'use strict';
// The scripts around the official share counts (W17 step 5b): reader of the bulk tables, log of left-out listings, causes, sample.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { tsvReader } = require('../scripts/sec-cover-fetch.js');
const { months, receiptsOf } = require('../scripts/sec-share-events-fetch.js');
const { skippedInLog, causeOf, issueSigns, drawSample, takeSnapshotPrice } = require('../scripts/sec-official-shares-report.js');
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + e.message.split('\n').slice(0, 12).join('\n  ')); } };

test('bulk reader: rows survive any chunk border, a missing column stops it', () => {
  const file = Buffer.from('adsh\tvalue\ttag\r\na\tCaf\u00e9\tX\r\nb\t2\tY\r\nc\t3\tX'), read = (size) => { const r = tsvReader(['adsh', 'value'], (row) => row.adsh !== 'b'); for (let i = 0; i < file.length; i += size) r.push(file.subarray(i, i + size)); return r.end(); };
  for (const size of [1, 7, 1000]) assert.deepEqual(read(size), { rows: [{ adsh: 'a', value: 'Caf\u00e9' }, { adsh: 'c', value: '3' }], lines: 3 });
  const other = tsvReader(['dimh'], () => true);
  assert.throws(() => other.push(file), /column missing/);
  assert.throws(() => tsvReader(['adsh'], () => true).end(), /empty table/);
});
test('a snapshot price without a day never pushes out the dated one of the price file; a dated one does, and any fills a gap', () => {
  const price = (day, before = [['UAN', { price: 92.7, currency: 'USD', day: '2026-12-18', source: 'price-file' }]]) => {
    const prices = new Map(before);
    takeSnapshotPrice(prices, 'UAN', { price: { regularMarketPrice: 93.52, currency: 'USD' }, marketCap: day ? { regularMarketTime: day + 'T21:00:00.000Z' } : null, meta: {} }, '2026-12-19');
    const p = prices.get('UAN'); return [p.price, p.day, p.source];
  };
  assert.deepEqual([price(null), price('2026-12-18')], [[92.7, '2026-12-18', 'price-file'], [93.52, '2026-12-18', 'snapshot']]);
  assert.deepEqual(price(null, []), [93.52, '', 'snapshot']);
  assert.deepEqual([price('2026-12-14'), price('2026-12-21')], [[92.7, '2026-12-18', 'price-file'], [92.7, '2026-12-18', 'price-file']], 'an older day, and one after the data day');
  // The file repeats the close of a share that did not trade; the day of the last trade stands in the snapshot.
  assert.deepEqual(price('2026-11-09', [['UAN', { price: 93.5199966430664, currency: 'USD', day: '2026-12-18', source: 'price-file' }]]), [93.52, '2026-11-09', 'snapshot']);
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

test('the script: a started firm counts beside the boards and keeps its mark, and an undated snapshot price does not enter the value', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shares-report-')), p = (...x) => path.join(dir, ...x), put = (f, v) => { fs.mkdirSync(path.dirname(p(f)), { recursive: true }); fs.writeFileSync(p(f), f.endsWith('.gz') ? zlib.gzipSync(JSON.stringify(v)) : JSON.stringify(v)); };
  try {
    fs.mkdirSync(p('subs')); fs.mkdirSync(p('snaps'));
    put('cache/fsn/2026-11.json.gz', JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sec-official-shares/covers.json'), 'utf8'))); put('cache/tickers.json', { ciks: { '0000014693': ['BF-B', 'BF-A'], '0001067983': ['BRK-B', 'BRK-A'], '0001326801': ['META'] } }); put('cache/receipts.json', {}); put('cache/events.json.gz', { documents: [] });
    put('prices.json', Object.fromEntries([['BF-A', 28], ['BF-B', 27], ['BRK-A', 863237], ['BRK-B', 575], ['META', 800]].map(([t, close]) => [t, { close, currency: 'USD', asOf: '2026-12-18' }])));
    put('snaps/BF-A.json', { price: { regularMarketPrice: 99, currency: 'USD' }, marketCap: null, meta: {} });
    put('u.json', { rows: [{ t: 'BF-A', n: 'BF', b: 'consumer-staples' }, { t: 'BRK-B', n: 'BRK', start: true }, { t: 'META', n: 'META' }] });
    const r = spawnSync(process.execPath, [path.join(__dirname, '../scripts/sec-official-shares-report.js'), '--cache', p('cache'), '--subs', p('subs'), '--universe', p('u.json'), '--snapshots', p('snaps'), '--prices', p('prices.json'), '--as-of', '2026-12-19', '--out', p('out')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const rows = JSON.parse(fs.readFileSync(p('out/listings.json'), 'utf8')), report = JSON.parse(fs.readFileSync(p('out/report.json'), 'utf8'));
    assert.deepEqual(rows.map((x) => [x.ticker, x.board, x.start]), [['BF-A', 'consumer-staples', undefined], ['BRK-B', null, true], ['META', null, undefined]]);
    assert.equal(rows[0].value, 168480849 * 28 + 290383416 * 27);
    assert.deepEqual([report.board.listings, report.startedListings], [2, 1]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

console.log('sec-official-shares-report: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
