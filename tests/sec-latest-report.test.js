'use strict';
// tests/sec-latest-report.test.js: the newest printed revenue and net income per US listing (W17), on Apple's real 10-Q and 10-K with a made-up SEC server.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const os = require('node:os'), zlib = require('node:zlib');
const { ownFacts, update, publish, unreadDeals, publishSeries, fillSeries, secFetcher, readState, main } = require('../scripts/sec-latest-report.js');
const { fileErrors, buildFile, latestReport } = require('../lib/sec-latest-report.js');
const { exitTable } = require('../lib/sec-business-exits.js');
const fixture = (...p) => fs.readFileSync(path.join(__dirname, 'fixtures', ...p), 'utf8');
const CIK = '0000320193', Q = '0000320193-26-000020', K = '0000320193-26-000026', facts = fixture('sec-official-statements', 'aapl.json');
const page = (n) => fixture('sec-statement-page', n + '.htm');
const SUMMARY = '<FilingSummary>' + ['Statements of Operations', 'Statements of Cash Flows'].map((n, i) => '<Report><HtmlFileName>R' + (i + 2) + '.htm</HtmlFileName><ShortName>' + n + '</ShortName><MenuCategory>Statements</MenuCategory></Report>').join('') + '</FilingSummary>\n';
/** A daily index: rows of [form, CIK, accession number] between 200 of other firms and one whose name starts with a small letter, as every real one ends. */
const INDEX = (rows) => ['Company Name            Form Type   CIK         Date Filed  File Name', '-'.repeat(90), ...[...Array.from({ length: 200 }, () => ['4', '0000000777']), ...rows].map(([form, cik, accn = '0000000001-26-000001']) =>
  'SOME INC'.padEnd(24) + form.padEnd(12) + String(Number(cik)).padEnd(12) + '20261103    edgar/data/' + Number(cik) + '/' + accn + '.txt'), 'von Some One'.padEnd(24) + '4'.padEnd(12) + '888'.padEnd(12) + '20261103    edgar/data/888/0000000001-26-000002.txt'].join('\n');

/** A small SEC: `filed` lists the filings SEC names on that day, `index` the daily index rows by day (absent = no index). */
function sec({ filed, index = {}, gone = [], instance = null, names = [], change = (url, body) => body }) {
  const asked = [], recent = { form: [], filingDate: [], reportDate: [], items: [], accessionNumber: [], primaryDocument: [], isXBRL: [], isInlineXBRL: [] };
  for (const f of filed) { recent.form.push(f.form); recent.filingDate.push(f.filed); recent.reportDate.push(f.end); recent.items.push(f.items || ''); recent.accessionNumber.push(f.accn); recent.primaryDocument.push('a.htm'); recent.isXBRL.push(f.plain ? 0 : 1); recent.isInlineXBRL.push(f.plain ? 0 : 1); }
  const list = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [i, { ticker: 'X' + i, cik_str: 9000000 + i }])); list.a = { ticker: 'AAPL', cik_str: 320193 };
  const get = async (url) => {
    asked.push(url);
    if (gone.some((g) => url.includes(g))) return null;
    const day = /company\.(\d{4})(\d\d)(\d\d)\.idx/.exec(url), accn = url.includes(Q.replace(/-/g, '')) ? 'aapl-10q-' : 'aapl-10k-';
    const body = url.endsWith('company_tickers.json') ? JSON.stringify(list) : day ? (index[day.slice(1).join('-')] ? INDEX(index[day.slice(1).join('-')]) : null)
      : url.includes('/submissions/') ? JSON.stringify({ cik: 320193, sic: '3571', formerNames: names, filings: { files: [], recent } }) : url.includes('/companyfacts/') ? facts
        : url.endsWith('FilingSummary.xml') ? SUMMARY : url.endsWith('R2.htm') ? page(accn + 'income') : url.endsWith('R3.htm') ? page(accn + 'cash') : url.endsWith('_htm.xml') ? instance : null;
    return body === null ? null : change(url, body);
  };
  return { get, asked };
}
const TEN_Q = { form: '10-Q', filed: '2026-07-31', end: '2026-06-27', accn: Q }, TEN_K = { form: '10-K', filed: '2026-11-03', end: '2026-09-26', accn: K };
const UNIVERSE = [{ t: 'AAPL', b: 'tech' }, { t: 'APC.DE', b: 'tech' }, { t: 'NOCIK', b: 'tech' }, { t: 'X1' }];
const run = (state, asOf, server, late = () => false) => update(state && structuredClone(state), { asOf, universe: UNIVERSE, get: server.get, late });
const file = (state, asOf) => { const f = publish(state, asOf); return { ...f, row: f.rows.find((x) => x.ticker === 'AAPL'), why: f.without.find((x) => x.ticker === 'AAPL')?.reason }; };
const summer = () => run(null, '2026-08-05', sec({ filed: [TEN_Q] }));

test('a 10-Q gives its printed quarter, a 10-K the whole printed year and never a calculated quarter', async () => {
  const q = file((await summer()).state, '2026-08-05').row, facts10K = publish((await run(null, '2026-12-19', sec({ filed: [TEN_K, TEN_Q] }))).state, '2026-12-19');
  assert.deepEqual([q.kind, q.start, q.end, q.form, q.filed, q.currency], ['quarter', '2026-03-29', '2026-06-27', '10-Q', '2026-07-31', 'USD']);
  assert.ok(page('aapl-10q-income').includes((q.revenue.value / 1e6).toLocaleString('en-US')) && page('aapl-10q-income').includes((q.netIncome.value / 1e6).toLocaleString('en-US')), 'both stand on the page');
  assert.deepEqual(facts10K.rows[0], { ticker: 'AAPL', cik: CIK, kind: 'year', start: '2025-09-28', end: '2026-09-26', form: '10-K', filed: '2026-11-03', url: 'https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/0000320193-26-000026-index.htm',
    currency: 'USD', revenue: { value: 478834000000, label: 'Net sales' }, netIncome: { value: 132175000000, label: 'Net income' } });
  assert.deepEqual([facts10K.rows.length, facts10K.without, facts10K.counts], [1, [{ ticker: 'NOCIK', reason: 'not-in-sec-ticker-list' }], { listings: 2, rows: 1, without: { 'not-in-sec-ticker-list': 1 } }], 'foreign tickers and names without a board are not covered, unknown ones are counted');
  assert.deepEqual(fileErrors(facts10K, '2026-12-19'), []);
});

test('a figure the page does not carry, a missing page and a report SEC data lack leave the firm without a row', async () => {
  const at = async (o) => file((await run(null, '2026-12-19', sec({ filed: [TEN_K, TEN_Q], ...o }))).state, '2026-12-19').why;
  assert.equal(await at({ change: (url, body) => (url.endsWith('R2.htm') ? body.replaceAll('478,834', '478,835') : body) }), 'revenue-not-clean');
  assert.equal(await at({ change: (url, body) => (url.endsWith('R2.htm') ? body.replaceAll('132,175', '132,176') : body) }), 'net-income-not-clean');
  assert.equal(await at({ gone: ['R3.htm'] }), 'newest-report-not-read-yet');
  assert.equal(await at({ gone: ['FilingSummary.xml'] }), 'newest-report-not-read-yet');
  assert.equal(await at({ filed: [{ form: '10-Q', filed: '2026-12-18', end: '2026-12-05', accn: '0000320193-26-000099' }, TEN_K] }), 'newest-report-not-read-yet', 'the older report must not stand in');
  assert.equal(await at({ filed: [{ form: '8-K', filed: '2026-12-01', end: '2026-11-30', items: '4.02', accn: '0000320193-26-000098' }, TEN_K] }), 'withdrawn-by-issuer');
});

test('a report counts from the day after it was filed, weekend or not', async () => {
  const index = { '2026-07-31': [['10-Q', CIK, Q]] }, old = { form: '10-Q', filed: '2026-05-01', end: '2026-03-28', accn: '0000320193-26-000010' };
  const saturday = await run(null, '2026-08-01', sec({ filed: [TEN_Q, old], index }));
  assert.equal(file(saturday.state, '2026-08-01').row.filed, '2026-07-31');
});

test('a sentence behind an overlong name is left out', async () => {
  const change = (url, body) => (url.endsWith('R2.htm') ? body.replace('>Net sales<', '>Net sales (including ' + 'x'.repeat(200) + ')<') : body);
  assert.equal(file((await run(null, '2026-12-19', sec({ filed: [TEN_K, TEN_Q], change }))).state, '2026-12-19').row.revenue.label, 'Net sales');
});

test('a run reads only what the daily index names; an 8-K without effect costs one request', async () => {
  const { state } = await summer();
  assert.equal(state.indexedThrough, '2026-08-04');
  const calm = sec({ filed: [TEN_Q], index: { '2026-08-05': [['4', CIK], ['10-Q', '0000000777']] } }), a = await run(state, '2026-08-06', calm);
  assert.deepEqual([a.stats.touched, a.stats.read, calm.asked.length, a.state.indexedThrough], [0, 0, 2, '2026-08-05']);
  const news = sec({ filed: [{ form: '8-K', filed: '2026-08-05', end: '2026-08-05', items: '5.02', accn: '0000320193-26-000096' }, TEN_Q], index: { '2026-08-05': [['8-K', CIK, '0000320193-26-000096']] } }), b = await run(state, '2026-08-06', news);
  assert.deepEqual([b.stats.touched, b.stats.kept, news.asked.length], [1, 1, 3]);
  assert.deepEqual(publish(b.state, '2026-08-06').rows, publish(state, '2026-08-06').rows);
  const recall = sec({ filed: [{ form: '8-K', filed: '2026-08-05', end: '2026-08-05', items: '4.02', accn: '0000320193-26-000097' }, TEN_Q], index: { '2026-08-05': [['8-K', CIK, '0000320193-26-000097']] } });
  assert.equal(file((await run(state, '2026-08-06', recall)).state, '2026-08-06').why, 'withdrawn-by-issuer', 'an 8-K that takes the report back takes the row away');
});

test('a new report replaces the row; until it is read there is none', async () => {
  const { state } = await summer(), index = { '2026-11-03': [['10-K', CIK, K]] };
  state.indexedThrough = '2026-11-02';
  const done = await run(state, '2026-11-04', sec({ filed: [TEN_K, TEN_Q], index }));
  assert.deepEqual([done.stats.read, file(done.state, '2026-11-04').row.kind], [1, 'year']);
  const late = await run(state, '2026-11-04', sec({ filed: [TEN_K, TEN_Q], index }), () => true);
  assert.deepEqual([late.stats.left, file(late.state, '2026-11-04').why], [1, 'newest-report-not-read-yet']);
  const next = await run(late.state, '2026-11-05', sec({ filed: [TEN_K, TEN_Q], index: { '2026-11-04': [['4', CIK]] } }));
  assert.equal(file(next.state, '2026-11-05').row.kind, 'year', 'what was left over is read by the next run');
  const down = sec({ filed: [TEN_K, TEN_Q], index }), broken = { get: (url) => (url.includes('/submissions/') ? Promise.reject(Object.assign(new Error('503'), { network: true })) : down.get(url)) }, failed = await run(state, '2026-11-04', broken);
  assert.deepEqual([failed.stats.failed.length, file(failed.state, '2026-11-04').why], [1, 'newest-report-not-read-yet']);
  assert.equal(file((await run(failed.state, '2026-11-05', sec({ filed: [TEN_K, TEN_Q], index: { '2026-11-04': [['4', CIK]] } }))).state, '2026-11-05').row.kind, 'year');
});

test('a day without an index is waited for, and stays on the list once a later day has one', async () => {
  const { state } = await summer();
  const wait = await run(state, '2026-08-07', sec({ filed: [TEN_Q] }));
  assert.deepEqual([wait.state.indexedThrough, wait.state.gaps], ['2026-08-04', []]);
  const gap = await run(state, '2026-08-07', sec({ filed: [TEN_Q], index: { '2026-08-06': [['4', CIK]] } }));
  assert.deepEqual([gap.state.indexedThrough, gap.state.gaps], ['2026-08-06', ['2026-08-05']]);
  const monday = await run(state, '2026-08-11', sec({ filed: [TEN_Q], index: Object.fromEntries(['05', '06', '07', '10'].map((d) => ['2026-08-' + d, [['4', CIK]]])) }));
  assert.deepEqual([monday.state.indexedThrough, monday.state.gaps, monday.stats.kept], ['2026-08-10', [], 0], 'a weekend is no gap and needs no second look');
  assert.equal(publish(gap.state, '2026-08-07').indexedThrough, '2026-08-04', 'the file is only as new as the day before the gap');
  const filled = sec({ filed: [TEN_Q], index: { '2026-08-05': [['8-K', CIK, Q]], '2026-08-07': [['4', CIK]] } }), then = await run(gap.state, '2026-08-08', filled);
  assert.deepEqual([then.state.gaps, then.stats.touched], [[], 1], 'the late index still counts');
});

test('one lost index costs only the firms not read since, not the date of the whole file; an answer that fails is no index (review of 2026-12-25)', async () => {
  const { state } = await summer(), index = (...d) => Object.fromEntries(d.map((x) => ['2026-08-' + x, [['4', CIK]]]));
  const busy = sec({ filed: [TEN_Q], index: index('06') }), get = async (url) => { if (url.includes('company.20260805')) throw Object.assign(new Error('SEC answered 503'), { network: true }); return busy.get(url); };
  const lost = await run(state, '2026-08-07', { get });
  assert.deepEqual([lost.state.gaps, lost.state.indexedThrough, publish(lost.state, '2026-08-07').indexedThrough], [['2026-08-05'], '2026-08-06', '2026-08-04']);
  await assert.rejects(run(state, '2026-08-07', { get: async (url) => { if (url.includes('company.20260805')) throw new Error('a mistake of ours'); return busy.get(url); } }), /a mistake of ours/);
  // Three days later the lists are read again; a run without time leaves the firm unread and empty, and the file is as new as the last index.
  const late = await run(lost.state, '2026-08-08', sec({ filed: [TEN_Q], index: index('06', '07') }), () => true), f = file(late.state, '2026-08-08');
  assert.deepEqual([late.state.gaps, f.indexedThrough, f.row, f.why], [['2026-08-05'], '2026-08-07', undefined, 'newest-report-not-read-yet']);
  const seen = structuredClone(late.state); seen.firms[CIK].seen = '2026-08-06';
  assert.equal(file(seen, '2026-08-08').row.kind, 'quarter', 'its own list was read after the lost day');
});

test('no filing list is a refusal, not news about the firm; a state from the future stops the run (review of 2026-12-25)', async () => {
  const { state } = await summer(); state.firms[CIK].seen = '2026-07-01';
  const refused = await run(state, '2026-08-06', sec({ filed: [TEN_Q], index: { '2026-08-05': [] }, gone: ['/submissions/'] }));
  assert.deepEqual([refused.stats.failed.length, file(refused.state, '2026-08-06').row.kind], [1, 'quarter']);
  await assert.rejects(run(state, '2026-08-04', sec({ filed: [TEN_Q] })), /later than the data day/);
});

test('without the universe file the listings of the last run stand', async () => {
  const { state } = await summer(), server = sec({ filed: [TEN_Q], index: { '2026-08-05': [['4', CIK]] } });
  const r = await update(state, { asOf: '2026-08-06', universe: null, get: server.get, late: () => false });
  assert.equal(publish(r.state, '2026-08-06').rows[0].ticker, 'AAPL');
  await assert.rejects(update(null, { asOf: '2026-08-06', universe: null, get: server.get, late: () => false }), /no US listing/);
});

test('the check refuses a file with a wrong row, wrong counts, too few rows or an old index', async () => {
  const good = publish((await summer()).state, '2026-08-05'), bad = (f) => { const c = structuredClone(good); f(c); return fileErrors(c, '2026-08-05').join('; '); };
  assert.equal(bad(() => {}), '');
  for (const [name, f] of Object.entries({
    'schema or fields': (c) => { c.extra = 1; }, 'not for': (c) => { c.asOf = '2026-08-04'; }, 'filing days behind': (c) => { c.indexedThrough = '2026-07-24'; }, 'counts do not match': (c) => { c.counts.rows = 2; },
    'have a row': (c) => { c.rows = []; c.without = [{ ticker: 'AAPL', reason: 'x' }]; c.counts = { listings: 1, rows: 0, without: { x: 1 } }; }, 'a ticker twice': (c) => { c.without[0].ticker = 'AAPL'; }, 'out of order': (c) => { c.without.unshift({ ticker: 'Z', reason: 'x' }); },
    'NOCIK: reason': (c) => { c.without[0].reason = '<b>'; }, 'too old': (c) => { c.asOf = '2027-06-01'; }, 'kind against form': (c) => { c.rows[0].kind = 'year'; }, 'net income under the name': (c) => { c.rows[0].netIncome.label = 'Net income from continuing operations'; }, 'amount or label': (c) => { c.rows[0].revenue.label = '<b>'; }, fields: (c) => { delete c.rows[0].filed; },
    'AAPL: url': (c) => { c.rows[0].url += '" onclick="x'; }, 'cik or currency': (c) => { c.rows[0].currency = '$'; }, '<i>: ticker': (c) => { c.rows[0].ticker = '<i>'; }, days: (c) => { c.rows[0].filed = '2026-06-01'; }, 'above zero': (c) => { c.rows[0].revenue.value = 0; } })) assert.match(bad(f), new RegExp(name), name);
  const thin = structuredClone(good); thin.without.push({ ticker: 'Z', reason: 'x' }); thin.counts = { listings: 3, rows: 1, without: { 'not-in-sec-ticker-list': 1, x: 1 } }; assert.match(fileErrors(thin, '2026-08-05').join(), /^only 1 of 3 listings have a row$/);
  const formless = structuredClone(good); formless.rows[0].form = '10-Q<img>'; assert.match(fileErrors(formless, '2026-08-05').join(), /kind against form/);
  const row = structuredClone(good.rows[0]); delete row.ticker; row.netIncome.label = 'x'.repeat(201);
  assert.deepEqual(buildFile({ asOf: '2026-08-05', indexedThrough: '2026-08-04', tickers: { A: '1' }, firms: { 1: { row } } }).without, [{ ticker: 'A', reason: 'row-check-failed' }], 'one odd row does not take the file down');
  assert.equal(publish((await summer()).state, '2027-06-01').without[0].reason, 'report-too-old');
});

test('the report itself decides: a changed fiscal year, a correction out of reach or one with a wrong date never leaves an older figure as the newest', async () => {
  const at = async (filed, o = {}) => file((await run(null, '2026-12-19', sec({ filed, ...o }))).state, '2026-12-19');
  const fix = { form: '10-K/A', filed: '2026-12-05', end: '2026-09-26', accn: '0000320193-26-000091' };
  assert.equal((await at([fix, TEN_K, TEN_Q])).why, 'newest-report-not-read-yet', 'the correction cannot be fetched');
  assert.equal((await at([{ ...fix, plain: true }, TEN_K, TEN_Q])).row.form, '10-K', 'a correction without data carries no figures');
  const cover = '<xbrl xmlns:us-gaap="http://fasb.org/us-gaap/2025"><context id="a"><entity><identifier scheme="http://www.sec.gov/CIK">0000320193</identifier><segment/></entity><period><instant>2026-09-26</instant></period></context></xbrl>';
  assert.equal((await at([fix, TEN_K, TEN_Q], { instance: cover })).row.form, '10-K', 'a correction of the text alone leaves the report standing');
  assert.equal((await at([{ ...fix, end: '2026-12-05' }, TEN_K, TEN_Q], { instance: cover })).row.form, '10-K', 'a wrong date on the cover of a correction does not hide the report');
  assert.equal((await at([{ ...fix, end: '2026-12-05' }, TEN_K, TEN_Q])).why, 'newest-report-not-read-yet');
});

test('an unread report is tried again the next day, whether or not an index names the firm', async () => {
  const first = await run(null, '2026-12-18', sec({ filed: [TEN_K, TEN_Q], gone: ['R3.htm'] })), next = await run(first.state, '2026-12-19', sec({ filed: [TEN_K, TEN_Q], index: { '2026-12-18': [] } }));
  assert.deepEqual([file(first.state, '2026-12-18').why, file(next.state, '2026-12-19').row?.kind], ['newest-report-not-read-yet', 'year']);
});

test('a transition report is named as the reason', () => {
  const { latestReport } = require('../lib/sec-latest-report.js'), recent = { form: ['10-QT', '10-K'], filingDate: ['2026-11-05', '2026-11-03'], reportDate: ['2026-10-31', '2026-09-26'], accessionNumber: ['0000320193-26-000090', K], items: ['', ''], primaryDocument: ['a.htm', 'a.htm'] };
  assert.equal(latestReport({ subs: { cik: 320193, sic: '3571', formerNames: [], filings: { files: [], recent } }, facts: JSON.parse(facts), prints: {}, asOf: '2026-12-19' }).reason, 'transition-report');
});

test('a name that belongs to another line gives no row', async () => {
  for (const label of ['Total other income', 'Less: Net income attributable to noncontrolling interests', 'Comprehensive income', 'Net income from continuing operations', 'Net income (loss) before equity method income']) {
    const change = (url, body) => (url.endsWith('R2.htm') ? body.replace('>Net income<', '>' + label + '<') : body), got = file((await run(null, '2026-12-19', sec({ filed: [TEN_K, TEN_Q], change }))).state, '2026-12-19');
    assert.equal(got.why, 'net-income-not-clean', label);
  }
  const whole = 'Net income from continuing and discontinued operations', change = (url, body) => (url.endsWith('R2.htm') ? body.replace('>Net income<', '>' + whole + '<') : body);
  assert.equal(file((await run(null, '2026-12-19', sec({ filed: [TEN_K, TEN_Q], change }))).state, '2026-12-19').row.netIncome.label, whole);
});

test('a firm the index names has no row until its own list shows that filing', async () => {
  const { state } = await summer(), index = { '2026-11-03': [['10-K', CIK, K]] };
  state.indexedThrough = '2026-11-02';
  const lag = await run(state, '2026-11-04', sec({ filed: [TEN_Q], index }));
  assert.deepEqual([file(lag.state, '2026-11-04').why, lag.state.pending[CIK]], ['newest-report-not-read-yet', { [K]: '2026-11-03' }]);
  const next = await run(lag.state, '2026-11-05', sec({ filed: [TEN_K, TEN_Q], index: { '2026-11-04': [] } }));
  assert.deepEqual([file(next.state, '2026-11-05').row.kind, next.state.pending], ['year', {}]);
  const server = sec({ filed: [TEN_Q], index: Object.fromEntries(['04', '05', '06', '09', '10', '12', '13', '16', '17'].map((d) => ['2026-11-' + d, []])) });
  const twoWeeks = async (...pages) => (await run({ ...lag.state, firms: structuredClone(state.firms) }, '2026-11-18', { get: async (url) => (pages.some((a) => url.endsWith(a + '-index.htm')) ? 'its page' : pages[0] === 'empty' && url.endsWith('-index.htm') && !url.includes(K.replace(/-/g, '')) ? '' : server.get(url)) })).state;
  assert.deepEqual((await twoWeeks(Q)).pending, {}, 'a filing that is gone at SEC is forgotten after two weeks');
  for (const pages of [[K, Q], [], ['empty']]) assert.deepEqual([file(await twoWeeks(...pages), '2026-11-18').why, (await twoWeeks(...pages)).pending[CIK]], ['newest-report-not-read-yet', { [K]: '2026-11-03' }], ['SEC refuses everything', 'an empty answer', 'it is still there: time alone does not bring the older report back'][pages.length]);
});

test('an index that cannot be read in full is no index', async () => {
  const { state } = await summer(), index = { '2026-08-05': [['10-Q/A', CIK]] };
  const whole = (change) => run(state, '2026-08-06', sec({ filed: [TEN_Q], index, change: (url, body) => (url.endsWith('.idx') ? change(body) : body) }));
  assert.equal((await whole((b) => b)).state.indexedThrough, '2026-08-05');
  // Cut exactly behind a row, with 200 rows left: the lost part names a report of the firm.
  const cut = await whole((b) => b.split('\n').slice(0, -2).join('\n') + '\n');
  assert.deepEqual([cut.state.indexedThrough, cut.stats.indexDays, cut.stats.touched], ['2026-08-04', 0, 0], 'it is waited for');
  const end = await whole((b) => b.split('\n').slice(0, -1).join('\n'));
  assert.deepEqual([end.state.indexedThrough, end.stats.touched], ['2026-08-04', 1], 'a firm named before the cut is read at once');
  assert.equal((await run(cut.state, '2026-08-07', sec({ filed: [TEN_Q], index: { ...index, '2026-08-06': [] } }))).stats.touched, 1, 'and read when it is whole');
  for (const [name, f] of Object.entries({ 'no rows': (b) => b.split('\n').slice(0, 2).join('\n'), 'other dates': (b) => b.replaceAll('20261103', '11/03/2026'), 'one odd row': (b) => b.replace('von Some', 'APPLE INC   10-Q/A  ?\nvon Some'), 'cut off': (b) => b.slice(0, 3000), 'no number': (b) => b.replace('0000000001-26-000001.txt', 'x.txt') })) assert.equal((await whole(f)).state.indexedThrough, '2026-08-04', name);
});

test('every list is read again after a week, and a gap closes only then', async () => {
  const { state } = await summer(), days = (...d) => Object.fromEntries(d.map((x) => ['2026-08-' + x, []])), renamed = [{ name: 'OTHER CORP', from: '1990-01-01T00:00:00.000Z', to: '2026-08-01T00:00:00.000Z' }];
  const quiet = await run(state, '2026-08-08', sec({ filed: [TEN_Q], index: days('06', '07') }));
  assert.deepEqual([quiet.stats.kept, quiet.state.gaps], [1, []], 'three days after a gap all lists are read, and it is closed');
  const early = await run(state, '2026-08-07', sec({ filed: [TEN_Q], index: days('06') }));
  assert.deepEqual([early.stats.kept, early.state.gaps], [0, ['2026-08-05']]);
  const calm = await run(state, '2026-08-08', sec({ filed: [TEN_Q], index: days('05', '06', '07') }));
  assert.equal(calm.stats.kept + calm.stats.read, 0);
  const week = sec({ filed: [TEN_Q], index: days('05', '06', '07', '10', '11'), names: renamed }), later = await run(state, '2026-08-12', week);
  assert.deepEqual([later.stats.read + later.stats.kept, later.state.firms[CIK].seen, week.asked.filter((u) => u.includes('/submissions/')).length], [1, '2026-08-12', 1]);
});

test('an older reader version is read again and its row stands until then', async () => {
  const { state } = await summer(), server = () => sec({ filed: [TEN_Q], index: { '2026-08-05': [] } });
  state.firms[CIK].reader = 0;
  assert.equal(file((await run(state, '2026-08-06', server(), () => true)).state, '2026-08-06').row.kind, 'quarter');
  assert.equal((await run(state, '2026-08-06', server())).stats.read, 1);
});

test('a refusal keeps the stored row, five in a row stop the run, an unreadable answer takes the row away and stops nothing', async () => {
  const list = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [i, { ticker: 'X' + i, cik_str: 9000000 + i }])), universe = Array.from({ length: 8 }, (_, i) => ({ t: 'X' + i, b: 'tech' }));
  const go = (answer) => update(null, { asOf: '2026-08-05', universe, late: () => false, get: async (url) => (url.endsWith('company_tickers.json') ? JSON.stringify(list) : answer()) });
  const refused = await go(() => { throw Object.assign(new Error('503'), { network: true }); }), odd = await go(() => '{"filings":');
  assert.deepEqual([refused.stats.failed.length, refused.stats.left, odd.stats.failed.length, odd.stats.left], [5, 3, 8, 0]);
  assert.equal(publish(odd.state, '2026-08-05').without[0].reason, 'report-not-readable');
  const { state } = await summer(); state.firms[CIK].seen = '2026-07-01';
  const no = (error) => ({ get: async (url) => { if (url.includes('/submissions/')) throw error; return sec({ filed: [TEN_Q], index: { '2026-08-05': [] } }).get(url); } });
  assert.equal(file((await run(state, '2026-08-06', no(Object.assign(new Error('503'), { network: true })))).state, '2026-08-06').row.kind, 'quarter');
  assert.equal(file((await run(state, '2026-08-06', no(new Error('odd')))).state, '2026-08-06').why, 'report-not-readable');
});

test('a business that left after the report, or a deal nobody has read, takes the row away; a purchase and a newer report bring it back', async () => {
  // Apple stands in for Corteva and Skyworks, whose real filing lists are in tests/sec-business-exits.test.js; the deal is invented.
  const DEAL = { form: '8-K', filed: '2026-08-04', end: '2026-06-26', items: '2.01,9.01', accn: '0000320193-26-000095' }, late = () => true, none = new Map();
  const table = (kind, left) => exitTable({ [CIK]: [{ kind, what: 'x', ...(left && { left }), filing: 'https://www.sec.gov/Archives/edgar/data/320193/000032019326000095/a.htm', quote: 'x', reader: 'test', read: '2026-08-05' }] });
  const go = (state, asOf, filed, exits, more = {}) => update(state && structuredClone(state), { asOf, universe: UNIVERSE, get: sec({ filed }).get, late: () => false, exits, ...more });
  const look = ({ state }, asOf, exits) => { const f = publish(state, asOf, exits); return f.rows.find((x) => x.ticker === 'AAPL')?.kind || f.without.find((x) => x.ticker === 'AAPL').reason; };
  const purchase = table('purchase'), exit = table('exit', '2026-06-28'), unread = await go(null, '2026-08-05', [DEAL, TEN_Q], none);
  assert.equal(look(unread, '2026-08-05', none), 'deal-not-read-yet');
  assert.deepEqual(unreadDeals(unread.state), ['deal to read: AAPL (CIK 0000320193) https://www.sec.gov/Archives/edgar/data/320193/000032019326000095/0000320193-26-000095-index.htm'], 'the run names it');
  const read = await go(unread.state, '2026-08-06', [DEAL, TEN_Q], purchase);
  assert.deepEqual([look(read, '2026-08-06', purchase), unreadDeals(read.state)], ['quarter', []], 'the day after it was entered as a purchase, though no index names the firm');
  // The other way round: a row stands, then the table learns that a business left.
  const gone = await go(read.state, '2026-08-07', [DEAL, TEN_Q], exit), missed = await go(read.state, '2026-08-07', [DEAL, TEN_Q], exit, { late });
  assert.deepEqual([look(gone, '2026-08-07', exit), unreadDeals(gone.state)], ['business-left-after-the-report', []]);
  assert.equal(look(missed, '2026-08-07', exit), 'newest-report-not-read-yet', 'not even for the day on which the run had no time for it');
  const quiet = await go(gone.state, '2026-08-08', [DEAL, TEN_Q], exit);
  assert.deepEqual([quiet.stats.read, look(quiet, '2026-08-08', exit)], [0, 'business-left-after-the-report'], 'nothing new, nothing fetched');
  assert.equal(look(await go(null, '2026-12-19', [TEN_K, DEAL, TEN_Q], exit), '2026-12-19', exit), 'business-left-after-the-report', 'the year began before the business left');
  const before = table('exit', '2025-09-01');
  const YEAR_BEFORE = { form: '10-K', filed: '2025-10-31', end: '2025-09-27', accn: '0000320193-25-000079' };
  assert.equal(look(await go(null, '2026-12-19', [TEN_K, TEN_Q, YEAR_BEFORE], before), '2026-12-19', before), 'year', 'a year that began after it ends the block');
});

test('no text of an 8-K lifts a block by itself, whatever it says: only a row of the table does', async () => {
  const DEAL = { form: '8-K', filed: '2026-08-04', end: '2026-08-03', items: '2.01,9.01', accn: '0000320193-26-000095' }, none = new Map();
  const text = '<p>Item 2.01 Completion of Acquisition or Disposition of Assets. On August 3, 2026, the Company completed its acquisition of Example Ltd.</p>', { state } = await summer();
  const before = structuredClone(state), server = sec({ filed: [DEAL, TEN_Q], index: { '2026-08-05': [] } }), asked = [];
  Object.assign(before.firms[CIK], { checked: 1, texts: { [DEAL.accn]: 'purchase' } }); // what a rule before 2026-12-24 read there does not count either
  const get = async (url) => (url.includes('/000032019326000095/') ? (asked.push(url), text) : server.get(url));
  const next = (await update(before, { asOf: '2026-08-06', universe: UNIVERSE, get, late: () => false, exits: none })).state;
  assert.deepEqual([publish(next, '2026-08-06', none).without[0]?.reason, unreadDeals(next).length, asked.length, next.firms[CIK].texts], ['deal-not-read-yet', 1, 0, undefined]);
  const bare = (await update(null, { asOf: '2026-08-06', universe: UNIVERSE, get: async (url) => (/companyfacts|Archives.*000032019326/.test(url) ? null : server.get(url)), late: () => false, exits: none })).state;
  assert.deepEqual([publish(bare, '2026-08-06', none).without[0]?.reason, unreadDeals(bare).length], ['deal-not-read-yet', 1], 'the deal is named although the figures are out of reach');
});

test('a correction that adds a sale to a purchase that was read before takes the row away (invented, review round 4)', async () => {
  const DEAL = { form: '8-K', filed: '2026-08-04', end: '2026-08-03', items: '2.01', accn: '0000320193-26-000095' }, FIX = { ...DEAL, form: '8-K/A', filed: '2026-08-06', accn: '0000320193-26-000096' };
  const read = new Map([[CIK, [{ accn: DEAL.accn, kind: 'purchase', left: null }]]]), go = (state, asOf, filed) => update(state && structuredClone(state), { asOf, universe: UNIVERSE, get: sec({ filed, index: { '2026-08-05': [], '2026-08-06': filed.includes(FIX) ? [['8-K/A', CIK, FIX.accn]] : [] } }).get, late: () => false, exits: read });
  const { state } = await go(null, '2026-08-06', [DEAL, TEN_Q]), next = (await go(state, '2026-08-07', [FIX, DEAL, TEN_Q])).state;
  assert.equal(publish(state, '2026-08-06', read).rows.length, 1);
  assert.deepEqual([publish(next, '2026-08-07', read).without[0]?.reason, next.firms[CIK].unread], ['deal-not-read-yet', [FIX.accn]]);
});

test('once the filing list is read, no failure after it brings the old row back (invented, review round 5)', async () => {
  const DEAL = { form: '8-K', filed: '2026-10-05', end: '2026-10-01', items: '2.01', accn: '0000320193-26-000095' }, FIX = { ...DEAL, form: '8-K/A', filed: '2026-12-19', accn: '0000320193-26-000096' };
  const table = (kind) => new Map([[CIK, [{ accn: DEAL.accn, kind, left: kind === 'exit' ? '2026-10-01' : null }]]]), index = { '2026-12-18': [] };
  const refuse = () => { throw Object.assign(new Error('503'), { network: true }); }, broken = () => '{', at = (fail, filed) => { const s = sec({ filed, index }); return async (url) => (url.includes('/companyfacts/') ? fail() : s.get(url)); };
  const go = (state, asOf, get, exits, late = () => false) => update(state && structuredClone(state), { asOf, universe: UNIVERSE, get, late, exits });
  const look = ({ state }, exits) => { const f = publish(state, '2026-12-19', exits), named = unreadDeals(state).length; return [f.rows.length, f.without.find((x) => x.ticker === 'AAPL')?.reason, named]; };
  const { state } = await go(null, '2026-12-11', sec({ filed: [DEAL, TEN_K, TEN_Q] }).get, table('purchase'));
  state.indexedThrough = '2026-12-18'; // no index names a filing of the same day yet
  assert.equal(state.firms[CIK].row.kind, 'year');
  for (const fail of [refuse, broken]) for (const from of [state, null]) assert.deepEqual(look(await go(from, '2026-12-19', at(fail, [FIX, DEAL, TEN_K, TEN_Q]), table('purchase')), table('purchase')), [0, 'deal-not-read-yet', 1]);
  assert.deepEqual(look(await go(null, '2026-12-19', at(refuse, [FIX, DEAL, TEN_K, TEN_Q]), table('exit')), table('exit')), [0, 'business-left-after-the-report', 1], 'a correction is named beside a known exit too');
  // The same for a newer report: the list names it, its figures are refused.
  const NEW = { ...TEN_K, form: '10-K/A', filed: '2026-12-19', accn: '0000320193-26-000099' }, purchase = table('purchase');
  const newer = await go(state, '2026-12-19', at(refuse, [NEW, DEAL, TEN_K, TEN_Q]), purchase), odd = await go(state, '2026-12-19', at(broken, [NEW, DEAL, TEN_K, TEN_Q]), purchase);
  assert.deepEqual([look(newer, purchase), look(odd, purchase)], [[0, 'newest-report-not-read-yet', 0], [0, 'report-not-readable', 0]]);
  assert.deepEqual([newer.state.firms[CIK].retry, newer.state.firms[CIK].seen, newer.stats.failed.length], [true, '2026-12-19', 1], 'asked again the next day');
  const old = structuredClone(state); old.firms[CIK].reader = 0;
  assert.deepEqual(look(await go(old, '2026-12-19', at(refuse, [DEAL, TEN_K, TEN_Q]), purchase), purchase), [1, undefined, 0], 'the list names nothing new: the row stands');
  // A row checked under the version before this one is no row while there is no time or no answer.
  const two = structuredClone(state); two.firms[CIK].checked = 2;
  for (const [get, late] of [[sec({ filed: [DEAL, TEN_K, TEN_Q], index }).get, () => true], [async (url) => (url.includes('/submissions/') ? refuse() : sec({ filed: [], index }).get(url)), () => false]]) assert.equal(look(await go(two, '2026-12-19', get, purchase, late), purchase)[0], 0);
});

test('a firm whose answers were broken once gets its row on the next day (invented, review round 6)', async () => {
  const go = (state, asOf, broken) => update(state && structuredClone(state), { asOf, universe: UNIVERSE, get: async (url) => (broken && url.includes(broken) ? '{' : sec({ filed: [TEN_K, TEN_Q] }).get(url)), late: () => false, exits: new Map() });
  const { state } = await update(null, { asOf: '2026-10-25', universe: UNIVERSE, get: sec({ filed: [TEN_Q] }).get, late: () => false, exits: new Map() });
  state.indexedThrough = '2026-11-03';
  for (const broken of ['/companyfacts/', 'FilingSummary.xml', 'R2.htm']) for (const from of [state, null]) {
    const bad = (await go(from, '2026-11-04', broken)).state, good = (await go(bad, '2026-11-05')).state;
    assert.deepEqual([publish(bad, '2026-11-04', new Map()).rows.length, publish(good, '2026-11-05', new Map()).rows.map((r) => r.kind)], [0, ['year']], broken);
    if (from || broken !== '/companyfacts/') assert.equal(publish(bad, '2026-11-04', new Map()).without.find((x) => x.ticker === 'AAPL').reason, 'report-not-readable', broken);
  }
});

test('a file without a figure of the firm itself is remembered as one, whether the reader takes it as read and empty or refuses it', async () => {
  const others = '<xbrl xmlns:us-gaap="http://fasb.org/us-gaap/2026" xmlns:dei="http://xbrl.sec.gov/dei/2026"><us-gaap:Assets contextRef="c" unitRef="u" decimals="0">5</us-gaap:Assets></xbrl>\n', plain = others.replace(/<us-gaap:Assets.*Assets>/, '');
  const ask = (form, xml) => ownFacts(CIK, { form, filed: '2026-11-06', accn: K, document: 'a.htm', inline: true }, async () => xml);
  for (const form of ['10-K/A', '10-Q']) for (const xml of [others, plain.replace(/ xmlns:us-gaap="[^"]*"/, '')]) assert.deepEqual(await ask(form, xml), {}, form);
  assert.equal(await ask('10-K/A', null), null, 'out of reach is not without figures');
  await assert.rejects(ask('10-K/A', others.replace('</xbrl>', '')), /breaks off/);
});

test('a file of SEC that breaks off is no file without figures (invented, second reading after review round 6)', async () => {
  const go = (state, asOf, more) => update(state && structuredClone(state), { asOf, universe: UNIVERSE, get: sec(more).get, late: () => false, exits: new Map() }), at = (state, day) => { const f = publish(state, day, new Map()); return f.rows[0]?.kind || f.without.find((x) => x.ticker === 'AAPL')?.reason; };
  const { state } = await go(null, '2026-11-04', { filed: [TEN_K, TEN_Q] });
  state.indexedThrough = '2026-11-11'; // no index names the correction: the weekly look at the list finds it
  assert.equal(at(state, '2026-11-04'), 'year');
  // The list of pages breaks off after its first page, the page of the income statement in its middle.
  for (const [name, cut] of [['FilingSummary.xml', (s) => s.slice(0, s.indexOf('</Report>') + 9)], ['R2.htm', (s) => s.slice(0, s.length * 0.4)], ['R2.htm', (s) => s.slice(0, s.lastIndexOf('</table>'))]]) {
    const bad = (await go(null, '2026-11-12', { filed: [TEN_K, TEN_Q], change: (url, body) => (url.endsWith(name) ? cut(body) : body) })).state;
    assert.equal(at(bad, '2026-11-12'), 'report-not-readable', name);
    assert.equal(at((await go(bad, '2026-11-13', { filed: [TEN_K, TEN_Q] })).state, '2026-11-13'), 'year', name);
  }
  // A correction whose instance ends before its figures is no correction of the text alone.
  const FIX = { form: '10-K/A', filed: '2026-11-06', end: TEN_K.end, accn: '0000320193-26-000099' }, whole = '<xbrl xmlns:us-gaap="http://fasb.org/us-gaap/2026" xmlns:dei="http://xbrl.sec.gov/dei/2026"><dei:AmendmentFlag contextRef="c">true</dei:AmendmentFlag></xbrl>\n';
  assert.equal(at((await go(state, '2026-11-12', { filed: [FIX, TEN_K, TEN_Q], instance: whole })).state, '2026-11-12'), 'year', 'text alone');
  const cut = (await go(state, '2026-11-12', { filed: [FIX, TEN_K, TEN_Q], instance: whole.replace('</xbrl>', '') })).state;
  assert.equal(at(cut, '2026-11-12'), 'report-not-readable');
  assert.equal(at((await go(cut, '2026-11-13', { filed: [FIX, TEN_K, TEN_Q], instance: whole })).state, '2026-11-13'), 'year', 'asked again the next day');
});

test('the reader of the figures keeps the block itself, for a caller that does not ask before', async () => {
  const DEAL = { form: '8-K', filed: '2026-10-05', end: '2026-10-01', items: '2.01', accn: '0000320193-26-000095' }, subs = JSON.parse(await sec({ filed: [DEAL, TEN_K, TEN_Q] }).get('https://data.sec.gov/submissions/x'));
  const own = JSON.parse(facts), other = JSON.parse(facts);
  // Discontinued operations in the report lift nothing: they may belong to another business.
  other.facts['us-gaap'].IncomeLossFromDiscontinuedOperationsNetOfTax = { units: { USD: [{ start: '2025-09-28', end: TEN_K.end, val: 1000000, accn: K, form: '10-K', filed: TEN_K.filed }] } };
  for (const f of [own, other]) {
    const r = latestReport({ subs, facts: f, instances: [], prints: {}, asOf: '2026-12-19', exits: new Map() });
    assert.deepEqual([r.row || null, r.reason, r.unread], [null, 'deal-not-read-yet', [DEAL.accn]]);
  }
});

test('a row whose firm was never checked for deals under the present rules is not shown, and the next run checks it', async () => {
  const DEAL = { form: '8-K', filed: '2026-08-04', end: '2026-08-03', items: '2.01', accn: '0000320193-26-000095' }, { state } = await summer(), none = new Map();
  delete state.firms[CIK].checked;
  state.firms[CIK].texts = { [DEAL.accn]: 'purchase' }; // read by older rules
  assert.equal(file(state, '2026-08-05').why, 'newest-report-not-read-yet');
  const go = (filed, late = () => false) => update(structuredClone(state), { asOf: '2026-08-06', universe: UNIVERSE, get: sec({ filed, index: { '2026-08-05': [] } }).get, late, exits: none });
  assert.equal(publish((await go([DEAL, TEN_Q])).state, '2026-08-06', none).without[0].reason, 'deal-not-read-yet', 'though no index names the firm');
  assert.equal(publish((await go([TEN_Q])).state, '2026-08-06', none).rows.length, 1);
  assert.equal(publish((await go([TEN_Q], () => true)).state, '2026-08-06', none).rows.length, 0);
});

test('no stored row outlives a block: neither one left by older rules nor one whose report shows discontinued operations of another business', async () => {
  const DEAL = { form: '8-K', filed: '2026-10-05', end: '2026-10-01', items: '2.01', accn: '0000320193-26-000095' }, none = new Map(), text = '<p>Item 2.01 Completion of Acquisition or Disposition of Assets. The Company completed the sale of its Widgets business.</p>';
  const other = JSON.parse(facts);
  other.facts['us-gaap'].IncomeLossFromDiscontinuedOperationsNetOfTax = { units: { USD: [{ start: '2025-09-28', end: TEN_K.end, val: 1000000, accn: K, form: '10-K', filed: TEN_K.filed }] } };
  const server = sec({ filed: [DEAL, TEN_K, TEN_Q], index: { '2026-12-18': [] }, change: (url, body) => (url.includes('/companyfacts/') ? JSON.stringify(other) : body) });
  const get = async (url) => (url.includes('/000032019326000095/') ? text : server.get(url));
  const go = (state, asOf) => update(state && structuredClone(state), { asOf, universe: UNIVERSE, get, late: () => false, exits: none }), why = ({ state }, asOf) => publish(state, asOf, none).without.find((x) => x.ticker === 'AAPL')?.reason;
  const fresh = await go(null, '2026-12-18');
  assert.equal(why(fresh, '2026-12-18'), 'deal-not-read-yet', 'the amount may belong to another business');
  // The state the rules before 2026-12-24 left behind: the same lists, the same marks, but a row.
  const free = sec({ filed: [TEN_K, TEN_Q] }), row = (await update(null, { asOf: '2026-12-18', universe: UNIVERSE, get: free.get, late: () => false, exits: none })).state.firms[CIK].row;
  assert.equal(row.kind, 'year');
  for (const mark of [{ checked: undefined }, { seen: '2026-12-10' }]) { // older rules; the present ones, at the next look at the firm's list
    const old = structuredClone(fresh.state); Object.assign(old.firms[CIK], { row, reason: null, ...mark }); delete old.firms[CIK].unread;
    const next = await go(old, '2026-12-19');
    assert.deepEqual([why(next, '2026-12-19'), next.state.firms[CIK].row || null], ['deal-not-read-yet', null], JSON.stringify(mark));
  }
});

test('a corrected row of the hand table is read again even when the reason for the empty row stays the same', async () => {
  const table = (left) => exitTable({ [CIK]: [{ kind: 'exit', what: 'x', left, filing: 'https://www.sec.gov/Archives/edgar/data/320193/000032019326000095/a.htm', quote: 'x', reader: 'test', read: '2026-08-05' }] });
  const go = (state, asOf, exits) => update(state && structuredClone(state), { asOf, universe: UNIVERSE, get: sec({ filed: [TEN_Q], index: { '2026-08-05': [] } }).get, late: () => false, exits });
  const first = await go(null, '2026-08-05', table('2026-06-28')), next = await go(first.state, '2026-08-06', table('2026-06-20')), quiet = await go(next.state, '2026-08-06', table('2026-06-20'));
  assert.deepEqual([first.stats.read, next.stats.read, next.stats.kept, quiet.stats.read + quiet.stats.kept], [1, 1, 0, 0]);
});

test('a firm that fails every day keeps no other firm waiting', async () => {
  const list = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [i, { ticker: 'X' + i, cik_str: 9000000 + i }])), cik = (i) => String(9000000 + i).padStart(10, '0'), asked = [];
  const firm = (more) => ({ reader: 1, checked: 1, reason: 'x', seen: '2026-08-05', ...more });
  for (const network of [false, true]) {
    let state = { schema: 'sec-latest-report-state/v1', indexedThrough: '2026-08-04', gaps: [], pending: {}, tickers: {}, firms: { [cik(0)]: firm({ retry: true }), [cik(1)]: firm({ reader: 0 }) } };
    asked.length = 0;
    for (const day of ['2026-08-06', '2026-08-07']) {
      let n = 0; // time for one firm a day
      const get = async (url) => { if (url.endsWith('company_tickers.json')) return JSON.stringify(list); if (url.endsWith('.idx')) return null; asked.push(url.slice(-15, -5)); throw Object.assign(new Error('no'), { network }); };
      state = (await update(state, { asOf: day, universe: [0, 1].map((i) => ({ t: 'X' + i, b: 'tech' })), get, late: () => n++ > 0 })).state;
    }
    assert.deepEqual(asked, [cik(0), cik(1)], network ? 'refused' : 'unreadable');
  }
});

test('a short ticker list or a shrunken universe stops the run', async () => {
  const { state } = await summer(), get = async () => JSON.stringify({ a: { ticker: 'AAPL', cik_str: 320193 } });
  await assert.rejects(update(state, { asOf: '2026-08-06', universe: UNIVERSE, get, late: () => false }), /only 1 entries/);
  await assert.rejects(update(state, { asOf: '2026-08-06', universe: UNIVERSE.slice(0, 1), get: sec({ filed: [TEN_Q] }).get, late: () => false }), /only 1 US listings after 2/);
});

test('the contact goes to sec.gov alone, also after a redirect; only 403 and 404 mean not there', async () => {
  const real = globalThis.fetch, seen = [];
  const answers = (map) => { globalThis.fetch = async (url, o) => { seen.push([url, o.headers['User-Agent'], o.redirect]); const [status, to] = map[url]; return new Response(status === 200 ? 'body' : null, { status, headers: to ? { location: to } : {} }); }; };
  try {
    answers({ 'https://www.sec.gov/a': [302, 'https://data.sec.gov/b'], 'https://data.sec.gov/b': [200], 'https://www.sec.gov/c': [302, 'https://sec.gov.example.org/d'], 'https://www.sec.gov/e': [404], 'https://www.sec.gov/f': [403], 'https://www.sec.gov/g': [500], 'https://www.sec.gov/h': [302, 'http://www.sec.gov/i'] });
    const get = secFetcher('dummy');
    assert.equal(await get('https://www.sec.gov/a'), 'body');
    for (const bad of ['c', 'g', 'h']) await assert.rejects(get('https://www.sec.gov/' + bad), (e) => e.network === true && !/dummy/.test(e.message));
    assert.deepEqual([await get('https://www.sec.gov/e'), await get('https://www.sec.gov/f')], [null, null]);
    assert.ok(seen.every(([url, agent, redirect]) => /^https:\/\/(www|data)\.sec\.gov\//.test(url) && agent === 'dummy' && redirect === 'manual'));
  } finally { globalThis.fetch = real; }
});

test('a broken cached state falls back to the seed; the check refuses a guarded term', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-latest-')), at = (n) => path.join(dir, n), saved = process.env.FONDS_GUARD_TERMS;
  try {
    const { state } = await summer();
    fs.writeFileSync(at('broken'), 'x'); fs.writeFileSync(at('other'), zlib.gzipSync('{"schema":"other"}')); fs.writeFileSync(at('seed'), zlib.gzipSync(JSON.stringify(state)));
    assert.deepEqual([readState(at('broken'), at('seed')), readState(at('other'), at('seed')), readState(at('none'), undefined)], [state, state, null]);
    fs.writeFileSync(at('file.json'), JSON.stringify(publish(state, '2026-08-05')));
    const check = () => main(['check', '--file', at('file.json'), '--as-of', '2026-08-05']);
    process.env.FONDS_GUARD_TERMS = ''; assert.equal(await check(), 0);
    process.env.FONDS_GUARD_TERMS = 'NET SALES'; assert.equal(await check(), 1);
  } finally { if (saved === undefined) delete process.env.FONDS_GUARD_TERMS; else process.env.FONDS_GUARD_TERMS = saved; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('no ticker is a key of the file: the guard over the public export forbids PepsiCo\'s', async () => {
  const { state } = await summer(), f = publish({ ...state, tickers: { PEP: CIK } }, '2026-08-05'), all = new Set();
  JSON.stringify(f, (k, v) => { all.add(k.toLowerCase()); return v; });
  assert.ok(f.rows[0].ticker === 'PEP' && !all.has('pep'));
});

test('the job blocks nothing, writes nothing to the repository and leaves the feed guard whole', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'daily-pull.yml'), 'utf8').replace(/\r\n/g, '\n'), jobs = Object.fromEntries(yml.slice(yml.indexOf('\njobs:\n') + 6).split(/\n {2}(?=[\w-]+:\n)/).slice(1).map((j) => [j.split(':')[0], j])), job = jobs['sec-latest'];
  for (const part of ['\n    needs: prep\n', '\n    continue-on-error: true\n', '\n    permissions:\n      contents: read\n', 'persist-credentials: false']) assert.ok(job.includes(part), part);
  assert.deepEqual(Object.keys(jobs).filter((n) => /^ {4}needs:.*\bsec-latest\b/m.test(jobs[n])), ['laufstatus']);
  const at = ['name: sec-latest-report', 'sec-latest-report.js check --file outputs/findash-export/v1/sec/latest-report.json', 'rm -rf outputs/findash-export/v1/sec;', 'kein-signal-im-oeffentlichen-baum.test.js\n'].map((x) => jobs.scoring.lastIndexOf(x));
  assert.ok(at.every((x, i) => x > (at[i - 1] || 0)), 'fetched, checked or removed, all before the guard over the export: ' + at);
});

// W17, switch on: the boards then hold fewer firms (Microsoft and Alphabet have no rank), but their figures are proven, so they keep the box and the quarters.
const WATCH = [{ ticker: 'AAPL', name: 'Apple' }, { ticker: 'APC.DE', name: 'Apple' }, { ticker: 'NOCIK', name: 'x' }, { ticker: 'X1', name: 'x' }, { ticker: 'X2', name: 'x' }];
/** SEC with Apple, which files reports, and other firms, which file none. */
const wide = (o = {}) => { const s = sec({ filed: [TEN_Q], ...o }), get = async (url) => (/submissions\/CIK000900000/.test(url) ? JSON.stringify({ cik: 9000001, sic: '6770', filings: { files: [], recent: { form: ['6-K'], filingDate: ['2026-05-01'], reportDate: ['2026-04-30'], items: [''], accessionNumber: ['0009000001-26-000001'], primaryDocument: ['a.htm'], isXBRL: [0], isInlineXBRL: [0] } } }) : s.get(url)); return { ...s, get }; };
const runWatch = (state, asOf, server, late = () => false, universe = []) => update(state && structuredClone(state), { asOf, universe, watch: WATCH, get: server.get, late });

test('switch on: a firm without a board is read and shown, the list is that of the official store', async () => {
  const { state } = await runWatch(null, '2026-08-05', wide(), undefined, [{ t: 'AAPL' }]), f = publish(state, '2026-08-05');
  assert.deepEqual(state.tickers, { AAPL: CIK, X1: '0009000001', X2: '0009000002' }, 'no foreign ticker and none that SEC does not name');
  assert.deepEqual(f.rows.map((r) => r.ticker), ['AAPL']);
  assert.equal((await run(null, '2026-08-05', wide())).state.tickers.AAPL, CIK, 'switch off: the board decides');
  await assert.rejects(update(null, { asOf: '2026-08-05', universe: [{ t: 'AAPL' }], get: wide().get, late: () => false }), /no US listing/, 'switch off: without a board nothing is read');
});

test('switch on: firms that file no 10-K or 10-Q are looked at but not shown, or the share check would refuse the whole file', async () => {
  const { state } = await runWatch(null, '2026-08-05', wide()), f = publish(state, '2026-08-05');
  assert.deepEqual([state.firms['0009000001'].files, state.firms[CIK].files, f.counts.listings, f.without], [false, undefined, 1, []]);
  assert.deepEqual(fileErrors(f, '2026-08-05'), []);
  const asked = [], server = wide(), series = { firms: {} };
  await fillSeries(series, state, { asOf: '2026-08-05', late: () => false, get: async (url) => { asked.push(url); return server.get(url); } });
  assert.ok(asked.length > 0 && !asked.some((u) => u.includes('9000001')), 'and cost no request for quarters');
  assert.deepEqual(JSON.parse(publishSeries(series, state, '2026-08-05', '2026-08-05T10:00:00.000Z').get('index.json')).without.map((x) => x.ticker).filter((t) => t !== 'AAPL'), []);
});

test('switch on: firms the budget did not reach on the first day are left out, unless they are most of the list', async () => {
  const known = (await summer()).state, server = wide(); let n = 0;
  const { state, stats } = await runWatch(known, '2026-08-06', server, () => n++ >= 1), f = publish(state, '2026-08-06');
  assert.deepEqual([stats.left, f.counts.listings, f.rows.length], [1, 1, 1]);
  const none = publish({ ...state, firms: {} }, '2026-08-06');
  assert.equal(none.counts.without['newest-report-not-read-yet'], 3, 'a lost state is not hidden');
  assert.ok(fileErrors(none, '2026-08-06').length);
});

test('turning the switch on or off is no shrunken list; within one kind it still is', async () => {
  const on = (await runWatch(null, '2026-08-05', wide())).state;
  const off = await update(structuredClone(on), { asOf: '2026-08-06', universe: UNIVERSE.slice(0, 1), get: wide().get, late: () => false });
  assert.deepEqual([Object.keys(off.state.tickers), Object.keys(off.state.firms), 'list' in off.state], [['AAPL'], [CIK], false], 'the way back works');
  await assert.rejects(update(structuredClone(on), { asOf: '2026-08-06', universe: null, watch: WATCH.slice(0, 1), get: wide().get, late: () => false }), /only 1 US listings after 3/);
});

test('the job takes the list of the switch, and both jobs hold the same switch', () => {
  const yml = fs.readFileSync(path.join(__dirname, '../.github/workflows/daily-pull.yml'), 'utf8'), values = [...yml.matchAll(/^ {6}W17_SWITCH: '(.)'$/gm)].map((m) => m[1]);
  assert.equal(values.length, 2); assert.equal(values[0], values[1], 'one switch, two jobs');
  assert.match(yml, /if \[ "\$W17_SWITCH" = 1 \]; then set -- --watch watchlist\.json; else set --; fi/);
  assert.match(yml, /sec-latest-report\.js update [^\n]*"\$@"/);
});
