'use strict';
// The scripts around the official share counts (W17 step 5b): reader of the bulk tables, log of left-out listings, causes, sample.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { tsvReader } = require('../scripts/sec-cover-fetch.js');
const { months, receiptsOf, getter, late, search, events } = require('../scripts/sec-share-events-fetch.js');
const { main, unreadFilings, balanceSheets, skippedInLog, causeOf, issueSigns, drawSample, takeSnapshotPrice, firmValue } = require('../scripts/sec-official-shares-report.js');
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
test('"nothing happened" is only said where everything was read (invented, review round 1)', () => {
  const cover = { accn: 'a', filed: '2026-11-05', asOf: '2026-10-30' }, f = (form, filed, accn) => ({ form, filed, accn }), all = { cik: '1', covers: [cover], filings: [f('10-Q', '2026-11-05', 'a')], checked: { 1: '2026-10-30' }, missing: [], asOf: '2026-12-19' }, what = (more) => unreadFilings(cover, { ...all, ...more }).map((x) => x.what);
  assert.deepEqual(what({}), []);
  assert.deepEqual(what({ filings: null }), ['filing-list']);
  assert.deepEqual(what({ filings: [...all.filings, f('10-Q', '2026-12-05', 'b')] }), ['newer-report']);
  assert.deepEqual(what({ filings: [...all.filings, f('10-K/A', '2026-12-05', 'b')] }), ['newer-report']);
  assert.deepEqual(what({ filings: [...all.filings, f('10-Q', '2026-08-05', 'b'), f('10-Q', '2026-12-20', 'c'), f('8-K', '2026-12-05', 'd')] }), [], 'older, later than the data day, no report');
  assert.deepEqual([what({ checked: {} }), what({ checked: { 1: '2026-11-10' } }), what({ checked: { 1: '2026-08-01' } })], [['texts-of-later-filings'], ['texts-of-later-filings'], []]);
  assert.deepEqual([what({ missing: [{ cik: '1', filed: '2026-12-01' }] }), what({ missing: [{ cik: '2', filed: '2026-12-01' }] })], [['text'], []]);
});
test('a whole run: unread texts empty the value, an old event store stops it, a finished folder is not written over, the report comes last', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shares-run-')), at = (...n) => path.join(dir, ...n), put = (name, data) => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), name.endsWith('.gz') ? zlib.gzipSync(JSON.stringify(data)) : JSON.stringify(data)); };
  const cik = '0000000001', accn = '0000000001-26-000001', day = '2026-12-19', log = console.log, error = console.error, real = fs.renameSync;
  const go = (store, out, more = []) => { put('events.json.gz', store); return main(['--cache', dir, '--subs', at('subs'), '--universe', at('universe.json'), '--snapshots', dir, '--prices', at('prices.json'), '--as-of', day, '--out', at(out), ...more]); }, row = (out) => JSON.parse(fs.readFileSync(at(out, 'listings.json')))[0];
  try {
    console.log = console.error = () => {};
    put('fsn/2026-11.json.gz', { sub: [{ adsh: accn, cik: '1', form: '10-Q', filed: '20261105', period: '20260930' }], num: [{ adsh: accn, tag: 'EntityCommonStockSharesOutstanding', ddate: '20261030', datp: '0', dimh: '0x00000000', coreg: '', uom: 'shares', value: '50000000' }], txt: [{ adsh: accn, tag: 'TradingSymbol', dimh: '0x00000000', value: 'ABC' }, { adsh: accn, tag: 'Security12bTitle', dimh: '0x00000000', value: 'Common Stock' }], dim: [] });
    put('tickers.json', { ciks: { [cik]: ['ABC'] } }); put('receipts.json', {}); put('prices.json', { ABC: { close: 10, currency: 'USD', asOf: '2026-12-18' } }); put('universe.json', { rows: [{ t: 'ABC', n: 'Invented', b: 'test' }] });
    put('subs/' + cik + '.json.gz', { name: 'Invented', filings: { files: [], recent: { form: ['10-Q'], filingDate: ['2026-11-05'], accessionNumber: [accn], items: [''], primaryDocument: ['a.htm'], reportDate: ['2026-09-30'], isInlineXBRL: [1] } } });
    const store = { asOf: day, following: true, checked: { [cik]: '2026-10-30' }, documents: [], missing: [] }, missing = [{ cik, accn: 'x', form: '8-K', filed: '2026-12-01' }];
    assert.deepEqual([go(store, 'a'), row('a').value], [0, 5e8]);
    assert.deepEqual([go({ ...store, missing }, 'b'), row('b').value, row('b').reason], [0, null, 'later-filing-not-read']);
    assert.throws(() => go({ ...store, asOf: '2026-11-10' }, 'c'), /end on 2026-11-10/);
    // A named ratio needs the older counts of --facts: the first run has none, the second sees the count double.
    const split = { ...store, documents: [{ cik, accn: 's', form: '8-K', filed: '2026-10-20', sentences: ['The Board of Directors approved a two-for-one stock split of the common stock.'] }] }, fact = (end, val, filed) => ({ end, val, filed });
    put('facts/' + cik + '.json.gz', { facts: { dei: { EntityCommonStockSharesOutstanding: { units: { shares: [fact('2026-07-30', 25e6, '2026-08-05'), fact('2026-10-30', 5e7, '2026-11-05')] } } } } });
    assert.deepEqual([go(split, 'e'), row('e').value, row('e').reason], [0, null, 'corporate-action-after-count:split-in-8-K']);
    assert.deepEqual([go(split, 'f', ['--facts', at('facts')]), row('f').value], [0, 5e8]);
    put('facts/' + cik + '.json.gz', { facts: { dei: { EntityCommonStockSharesOutstanding: { units: { shares: [fact('2026-07-30', 25e6, '2027-01-05')] } } } } });
    assert.deepEqual([go(split, 'g', ['--facts', at('facts')]), row('g').value], [0, null], 'filed after the data day');
    assert.throws(() => go({ asOf: day, documents: [], missing: [] }, 'c'), /later filings/, 'a store from before this rule');
    assert.throws(() => go({ ...store, following: undefined }, 'c'), /run the events step again/);
    assert.deepEqual([go({ ...store, missing }, 'a'), row('a').value], [2, 5e8], 'the finished run stays as it was');
    fs.renameSync = (from, to) => { if (String(to).endsWith('sample.csv')) throw new Error('disk full'); return real(from, to); };
    assert.throws(() => go(store, 'd'), /disk full/);
    assert.deepEqual([fs.existsSync(at('d', 'listings.json')), fs.existsSync(at('d', 'report.json'))], [true, false], 'an unfinished run says so');
  } finally { fs.renameSync = real; console.log = log; console.error = error; fs.rmSync(dir, { recursive: true, force: true }); }
});
test('a declared dividend that a later filing holds back is read from the hand table, for its own firm only', () => {
  const ask = (cik) => { const cover = { cik, accn: 'a', filed: '2026-10-22', form: '10-Q', coRegistrants: [], legalEntityCounts: 0, balance: [], splits: [], securities: [{ class: '', symbols: ['ABC'], title: 'Common Stock', exchanges: ['NASDAQ'] }], counts: [{ class: '', value: 5e7, asOf: '2026-10-16', decimals: 0 }] };
    return firmValue(cik, { covers: new Map([[cik, [cover]]]), tickers: { [cik]: ['ABC'] }, lists: new Map(), older: {}, documents: new Map(), checked: { [cik]: '2026-10-16' }, missing: [], prices: new Map([['ABC', { price: 10, currency: 'USD', day: '2026-12-18' }]]), stores: {} }, '2026-12-19'); };
  assert.equal(ask('0001326801').oldCountIsLow, true);
  assert.equal(ask('0000000001').oldCountIsLow, undefined);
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

test('the script: a started firm counts beside the boards and keeps its mark, and an undated snapshot price does not enter the value', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shares-report-')), p = (...x) => path.join(dir, ...x), put = (f, v) => { fs.mkdirSync(path.dirname(p(f)), { recursive: true }); fs.writeFileSync(p(f), f.endsWith('.gz') ? zlib.gzipSync(JSON.stringify(v)) : JSON.stringify(v)); };
  try {
    fs.mkdirSync(p('subs')); fs.mkdirSync(p('snaps'));
    put('cache/fsn/2026-11.json.gz', JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sec-official-shares/covers.json'), 'utf8'))); put('cache/tickers.json', { ciks: { '0000014693': ['BF-B', 'BF-A'], '0001067983': ['BRK-B', 'BRK-A'], '0001326801': ['META', 'META-B', 'META-C'] } }); put('cache/receipts.json', {}); put('cache/events.json.gz', { asOf: '2026-12-19', following: true, checked: { '0000014693': '2026-01-01' }, documents: [], missing: [] });
    put('subs/0000014693.json.gz', { name: 'Brown-Forman', filings: { files: [], recent: { form: [], filingDate: [], accessionNumber: [], items: [], primaryDocument: [], reportDate: [], isInlineXBRL: [] } } });
    put('prices.json', Object.fromEntries([['BF-A', 28], ['BF-B', 27], ['BRK-A', 863237], ['BRK-B', 575], ['META', 800], ['META-B', 790.0000001], ['META-C', 780]].map(([t, close]) => [t, { close, currency: 'USD', asOf: '2026-12-18' }])));
    put('snaps/BF-A.json', { price: { regularMarketPrice: 99, currency: 'USD' }, marketCap: null, meta: {} });
    // META-B stands on no cover: only the price store knows the day of its price. The snapshot of META-C carries another price than the store.
    for (const [t, price] of [['META-B', 790], ['META-C', 700]]) put('snaps/' + t + '.json', { price: { regularMarketPrice: price, currency: 'USD' }, marketCap: null, meta: {} });
    put('u.json', { rows: [{ t: 'META-B', n: 'META' }, { t: 'META-C', n: 'META' }, { t: 'BF-A', n: 'BF', b: 'consumer-staples' }, { t: 'BRK-B', n: 'BRK', start: true }, { t: 'META', n: 'META' }] });
    const r = spawnSync(process.execPath, [path.join(__dirname, '../scripts/sec-official-shares-report.js'), '--cache', p('cache'), '--subs', p('subs'), '--universe', p('u.json'), '--snapshots', p('snaps'), '--prices', p('prices.json'), '--as-of', '2026-12-19', '--out', p('out')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const [b, c, ...rows] = JSON.parse(fs.readFileSync(p('out/listings.json'), 'utf8')), report = JSON.parse(fs.readFileSync(p('out/report.json'), 'utf8'));
    assert.deepEqual([b.price, b.quote, c.price, c.quote], [790, { currency: 'USD', day: '2026-12-18' }, 700, null], 'the day of the price store belongs to its own price only');
    assert.deepEqual(rows.map((x) => [x.ticker, x.board, x.start]), [['BF-A', 'consumer-staples', undefined], ['BRK-B', null, true], ['META', null, undefined]]);
    assert.equal(rows[0].value, 168480849 * 28 + 290383416 * 27);
    assert.deepEqual([report.board.listings, report.startedListings], [2, 1]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

/** The loading steps on an invented firm; the answers of SEC are given by the test. */
async function loading() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shares-load-')), at = (...n) => path.join(dir, ...n), put = (name, data) => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), zlib.gzipSync(JSON.stringify(data))); }, get = (name) => JSON.parse(zlib.gunzipSync(fs.readFileSync(at(name))));
  const cik = '0000014693', old = '0000014693-26-000001', next = '0000014693-26-000002', before = '0000014693-26-000003', longBefore = '0000014693-26-000004', gone = '0000014693-26-000005', opt = { cache: dir, subs: at('subs'), asOf: '2026-12-19' }, log = console.log, error = console.error;
  const list = (rows) => ({ name: 'Invented', filings: { files: [], recent: { form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), accessionNumber: rows.map((r) => r[2]), items: rows.map((r) => r[3] || ''), primaryDocument: rows.map(() => 'a.htm'), reportDate: rows.map(() => '2026-10-31'), isInlineXBRL: rows.map(() => 1) } } });
  try {
    console.log = console.error = () => {};
    put('fsn/2026-11.json.gz', { sub: [{ adsh: old, cik: '14693', form: '10-Q', filed: '20261105', period: '20260930' }], num: [{ adsh: old, tag: 'EntityCommonStockSharesOutstanding', ddate: '20261030', datp: '0', dimh: '0x00000000', coreg: '', uom: 'shares', value: '50000000' }], txt: [], dim: [{ dimhash: '0x00000000', segments: '' }] });
    put('subs/' + cik + '.json.gz', list([['10-Q', '2026-12-04', next], ['10-Q', '2026-11-05', old]]));
    await late(opt, async () => null);
    assert.deepEqual(get('late.json.gz').withoutInstance.map((x) => x.accn), [next]);
    let asked = 0;
    await late(opt, async () => { asked++; return fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-official-shares', 'bfb-instance.xml')); });
    assert.deepEqual([asked, get('late.json.gz').withoutInstance.length, get('late.json.gz').sub.length], [1, 0, 1], 'what failed once is asked for again and leaves the list');
    fs.rmSync(at('late.json.gz'));
    const hit = (filed, accn, file) => ({ ciks: [cik], accn, file, filed, form: '8-K', type: 'EX-99.1' }), text = async () => Buffer.from('<p>The Board declared a two-for-one stock split.</p>');
    put('search.json.gz', { asOf: '2026-12-10', complete: true, hits: [] });
    await assert.rejects(events(opt, text), /search ends on 2026-12-10/);
    put('search.json.gz', { asOf: opt.asOf, hits: [] });
    await assert.rejects(events(opt, text), /run the search step again/);
    put('search.json.gz', { asOf: opt.asOf, complete: true, hits: [hit('2026-10-20', before, 'x.htm'), hit('2026-05-20', longBefore, 'y.htm'), hit('2026-12-01', gone, 'z.htm'), hit('2026-12-02', '../x', 'w.htm')] });
    await events(opt, async (url) => (/z\.htm$/.test(url) ? null : text()));
    const store = get('events.json.gz');
    assert.deepEqual([store.asOf, store.following && store.checked, store.documents.map((d) => d.accn), store.missing], [opt.asOf, { [cik]: '2026-10-30' }, [before], [{ cik, accn: gone, form: '8-K', filed: '2026-12-01' }, { cik, accn: '../x', form: '8-K', filed: '2026-12-02' }]], 'announced 10 days before the count is read, 163 days before is not; an unusable name is missing, not asked for');
    assert.equal(store.documents[0].sentences.length, 1);
    // The search service on an invented month: ids as given for each page, the total as announced.
    const service = (total, page) => { const seen = {}; return async (url) => { const u = new URL(url), at = Number(u.searchParams.get('from') || 0), key = u.searchParams.get('forms') + u.searchParams.get('startdt'), first = key === '8-K2026-02-01'; if (!at) seen[key] = (seen[key] || 0) + 1; return Buffer.from(JSON.stringify({ hits: { total: { value: !first ? 0 : typeof total === 'function' ? total(at, seen[key]) : total, relation: 'eq' }, hits: first ? page(at, seen[key]).map((n) => ({ _id: 'a' + n + ':f.htm', _source: { ciks: [cik], adsh: 'a' + n, file_date: '2026-02-02', form: '8-K', file_type: '8-K' } })) : [] } })); }; }, span = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
    await search(opt, service(150, (at, round) => (at ? (round === 1 ? [99, ...span(101, 150)] : span(100, 150)) : span(0, 100))));
    assert.deepEqual([get('search.json.gz').complete, get('search.json.gz').hits.length, new Set(get('search.json.gz').hits.map((h) => h.accn)).size], [true, 150, 150], 'one hit twice, another missing: found in the second round');
    // Hit 0 is gone and hit 150 has moved to the page read before: 150 different hits, but not the right ones.
    const moving = (last) => service((at, round) => (at === 0 && round <= last ? 151 : 150), (at, round) => (at ? span(100, 150) : round <= last ? span(0, 100) : [150, ...span(1, 100)]));
    await search(opt, moving(1));
    assert.deepEqual(get('search.json.gz').hits.map((h) => h.accn).filter((a) => /^a(0|150)$/.test(a)), ['a150']);
    // Both rounds miss hit 150; put together they would hold as many as announced, because hit 0 is gone by the second.
    await search(opt, service((at, round) => (round === 1 ? 151 : 150), (at, round) => (round === 1 ? (at ? [99, ...span(100, 150)] : span(0, 100)) : round === 2 ? (at ? [100, ...span(101, 150)] : span(1, 101)) : at ? span(101, 151) : span(1, 101))));
    assert.deepEqual(get('search.json.gz').hits.map((h) => h.accn).filter((a) => /^a(0|150)$/.test(a)), ['a150']);
    fs.rmSync(at('search.json.gz'));
    await assert.rejects(search(opt, moving(3)), /search incomplete: 8-K 2026-02-01/);
    await assert.rejects(search(opt, service(1, () => [])), /search incomplete: 8-K 2026-02-01, 0 of 1/);
    await assert.rejects(search(opt, service(10001, (at) => span(at, at + 100))), /10000 of 10001/);
    assert.equal(fs.existsSync(at('search.json.gz')), false, 'nothing stored');
    const fails = (message) => getter('agent', async () => { throw new Error(message); }), three = async (g) => { for (let i = 0; i < 3; i++) await g('u'); };
    await three(fails('u -> HTTP 404 (kein Retry)'));
    await assert.rejects(three(fails('u -> nach 3 Versuchen aufgegeben: HTTP 503')), /three failures in a row/);
    const answers = [503, 404, 503, 404, 503], mixed = getter('agent', async () => { throw new Error('u -> HTTP ' + answers.shift() + ' (x)'); });
    for (let i = 0; i < 4; i++) await mixed('u');
    await assert.rejects(mixed('u'), /three failures in a row/, 'a file that is not there between two refusals does not hide them');
    passed++;
  } catch (e) { failed++; error('FAIL loading steps\n  ' + e.message); } finally { console.log = log; console.error = error; fs.rmSync(dir, { recursive: true, force: true }); }
}

loading().then(() => {
  console.log('sec-official-shares-report: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
});
