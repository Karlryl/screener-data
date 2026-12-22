'use strict';
// tests/sec-latest-report.test.js: the newest printed revenue and net income per US listing (W17), on Apple's real 10-Q and 10-K with a made-up SEC server.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { update, publish } = require('../scripts/sec-latest-report.js');
const { fileErrors, buildFile } = require('../lib/sec-latest-report.js');
const fixture = (...p) => fs.readFileSync(path.join(__dirname, 'fixtures', ...p), 'utf8');
const CIK = '0000320193', Q = '0000320193-26-000020', K = '0000320193-26-000026', facts = fixture('sec-official-statements', 'aapl.json');
const page = (n) => fixture('sec-statement-page', n + '.htm');
const SUMMARY = ['Statements of Operations', 'Statements of Cash Flows'].map((n, i) => '<Report><HtmlFileName>R' + (i + 2) + '.htm</HtmlFileName><ShortName>' + n + '</ShortName><MenuCategory>Statements</MenuCategory></Report>').join('');
const INDEX = (rows) => ['Company Name            Form Type   CIK         Date Filed  File Name', '-'.repeat(90), ...rows.map(([form, cik]) => 'APPLE INC'.padEnd(24) + form.padEnd(12) + String(Number(cik)).padEnd(12) + '20261103    edgar/data/x.txt')].join('\n');

/** A small SEC: `filed` lists the filings SEC names on that day, `index` the daily index rows by day (absent = no index). */
function sec({ filed, index = {}, gone = [], change = (url, body) => body }) {
  const asked = [], recent = { form: [], filingDate: [], reportDate: [], items: [], accessionNumber: [], primaryDocument: [], isInlineXBRL: [] };
  for (const f of filed) { recent.form.push(f.form); recent.filingDate.push(f.filed); recent.reportDate.push(f.end); recent.items.push(f.items || ''); recent.accessionNumber.push(f.accn); recent.primaryDocument.push('a.htm'); recent.isInlineXBRL.push(1); }
  const list = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [i, { ticker: 'X' + i, cik_str: 9000000 + i }])); list.a = { ticker: 'AAPL', cik_str: 320193 };
  const get = async (url) => {
    asked.push(url);
    if (gone.some((g) => url.includes(g))) return null;
    const day = /company\.(\d{4})(\d\d)(\d\d)\.idx/.exec(url), accn = url.includes(Q.replace(/-/g, '')) ? 'aapl-10q-' : 'aapl-10k-';
    const body = url.endsWith('company_tickers.json') ? JSON.stringify(list) : day ? (index[day.slice(1).join('-')] ? INDEX(index[day.slice(1).join('-')]) : null)
      : url.includes('/submissions/') ? JSON.stringify({ cik: 320193, sic: '3571', formerNames: [], filings: { files: [], recent } }) : url.includes('/companyfacts/') ? facts
        : url.endsWith('FilingSummary.xml') ? SUMMARY : url.endsWith('R2.htm') ? page(accn + 'income') : url.endsWith('R3.htm') ? page(accn + 'cash') : null;
    return body === null ? null : change(url, body);
  };
  return { get, asked };
}
const TEN_Q = { form: '10-Q', filed: '2026-07-31', end: '2026-06-27', accn: Q }, TEN_K = { form: '10-K', filed: '2026-11-03', end: '2026-09-26', accn: K };
const UNIVERSE = [{ t: 'AAPL', b: 'tech' }, { t: 'APC.DE', b: 'tech' }, { t: 'NOCIK', b: 'tech' }, { t: 'X1' }];
const run = (state, asOf, server, late = () => false) => update(state && structuredClone(state), { asOf, universe: UNIVERSE, get: server.get, late });
const summer = () => run(null, '2026-08-05', sec({ filed: [TEN_Q] }));

test('a 10-Q gives its printed quarter, a 10-K the whole printed year and never a calculated quarter', async () => {
  const q = publish((await summer()).state, '2026-08-05').rows.AAPL, facts10K = publish((await run(null, '2026-12-19', sec({ filed: [TEN_K, TEN_Q] }))).state, '2026-12-19');
  assert.deepEqual([q.kind, q.start, q.end, q.form, q.filed, q.currency], ['quarter', '2026-03-29', '2026-06-27', '10-Q', '2026-07-31', 'USD']);
  assert.ok(page('aapl-10q-income').includes((q.revenue.value / 1e6).toLocaleString('en-US')) && page('aapl-10q-income').includes((q.netIncome.value / 1e6).toLocaleString('en-US')), 'both stand on the page');
  assert.deepEqual(facts10K.rows.AAPL, { cik: CIK, kind: 'year', start: '2025-09-28', end: '2026-09-26', form: '10-K', filed: '2026-11-03', url: 'https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/0000320193-26-000026-index.htm',
    currency: 'USD', revenue: { value: 478834000000, label: 'Net sales' }, netIncome: { value: 132175000000, label: 'Net income' } });
  assert.deepEqual([Object.keys(facts10K.rows), facts10K.counts], [['AAPL'], { listings: 1, rows: 1, without: {} }], 'foreign tickers, unknown ones and names without a board are not covered');
  assert.deepEqual(fileErrors(facts10K, '2026-12-19'), []);
});

test('a figure the page does not carry, a missing page and a report SEC data lack leave the firm without a row', async () => {
  const at = async (o) => publish((await run(null, '2026-12-19', sec({ filed: [TEN_K, TEN_Q], ...o }))).state, '2026-12-19').without.AAPL;
  assert.equal(await at({ change: (url, body) => (url.endsWith('R2.htm') ? body.replaceAll('478,834', '478,835') : body) }), 'revenue-not-clean');
  assert.equal(await at({ change: (url, body) => (url.endsWith('R2.htm') ? body.replaceAll('132,175', '132,176') : body) }), 'net-income-not-clean');
  assert.equal(await at({ gone: ['R3.htm'] }), 'newest-report-not-read-yet');
  assert.equal(await at({ gone: ['FilingSummary.xml'] }), 'newest-report-not-read-yet');
  assert.equal(await at({ filed: [{ form: '10-Q', filed: '2026-12-18', end: '2026-12-05', accn: '0000320193-26-000099' }, TEN_K] }), 'newest-report-not-read-yet', 'the older report must not stand in');
  assert.equal(await at({ filed: [{ form: '8-K', filed: '2026-12-01', end: '2026-11-30', items: '4.02', accn: '0000320193-26-000098' }, TEN_K] }), 'withdrawn-by-issuer');
});

test('a report counts from the day after it was filed, weekend or not', async () => {
  const index = { '2026-07-31': [['10-Q', CIK]] }, old = { form: '10-Q', filed: '2026-05-01', end: '2026-03-28', accn: '0000320193-26-000010' };
  const saturday = await run(null, '2026-08-01', sec({ filed: [TEN_Q, old], index }));
  assert.equal(publish(saturday.state, '2026-08-01').rows.AAPL.filed, '2026-07-31');
});

test('a sentence behind an overlong name is left out', async () => {
  const change = (url, body) => (url.endsWith('R2.htm') ? body.replace('>Net sales<', '>Net sales (including ' + 'x'.repeat(200) + ')<') : body);
  assert.equal(publish((await run(null, '2026-12-19', sec({ filed: [TEN_K, TEN_Q], change }))).state, '2026-12-19').rows.AAPL.revenue.label, 'Net sales');
});

test('a run reads only what the daily index names; an 8-K without effect costs one request', async () => {
  const { state } = await summer();
  assert.equal(state.indexedThrough, '2026-08-04');
  const calm = sec({ filed: [TEN_Q], index: { '2026-08-05': [['4', CIK], ['10-Q', '0000000777']] } }), a = await run(state, '2026-08-06', calm);
  assert.deepEqual([a.stats.touched, a.stats.read, calm.asked.length, a.state.indexedThrough], [0, 0, 2, '2026-08-05']);
  const news = sec({ filed: [{ form: '8-K', filed: '2026-08-05', end: '2026-08-05', items: '5.02', accn: 'x' }, TEN_Q], index: { '2026-08-05': [['8-K', CIK]] } }), b = await run(state, '2026-08-06', news);
  assert.deepEqual([b.stats.touched, b.stats.kept, news.asked.length], [1, 1, 3]);
  assert.deepEqual(publish(b.state, '2026-08-06').rows, publish(state, '2026-08-06').rows);
  const recall = sec({ filed: [{ form: '8-K', filed: '2026-08-05', end: '2026-08-05', items: '4.02', accn: '0000320193-26-000097' }, TEN_Q], index: { '2026-08-05': [['8-K', CIK]] } });
  assert.equal(publish((await run(state, '2026-08-06', recall)).state, '2026-08-06').without.AAPL, 'withdrawn-by-issuer', 'an 8-K that takes the report back takes the row away');
});

test('a new report replaces the row; until it is read there is none', async () => {
  const { state } = await summer(), index = { '2026-11-03': [['10-K', CIK]] };
  state.indexedThrough = '2026-11-02';
  const done = await run(state, '2026-11-04', sec({ filed: [TEN_K, TEN_Q], index }));
  assert.deepEqual([done.stats.read, publish(done.state, '2026-11-04').rows.AAPL.kind], [1, 'year']);
  const late = await run(state, '2026-11-04', sec({ filed: [TEN_K, TEN_Q], index }), () => true);
  assert.deepEqual([late.stats.left, publish(late.state, '2026-11-04').without.AAPL], [1, 'newest-report-not-read-yet']);
  const next = await run(late.state, '2026-11-05', sec({ filed: [TEN_K, TEN_Q], index: { '2026-11-04': [['4', CIK]] } }));
  assert.equal(publish(next.state, '2026-11-05').rows.AAPL.kind, 'year', 'what was left over is read by the next run');
  const down = sec({ filed: [TEN_K, TEN_Q], index }), broken = { get: (url) => (url.includes('/submissions/') ? Promise.reject(new Error('503')) : down.get(url)) }, failed = await run(state, '2026-11-04', broken);
  assert.deepEqual([failed.stats.failed.length, publish(failed.state, '2026-11-04').without.AAPL], [1, 'newest-report-not-read-yet']);
  assert.equal(publish((await run(failed.state, '2026-11-05', sec({ filed: [TEN_K, TEN_Q], index: { '2026-11-04': [['4', CIK]] } }))).state, '2026-11-05').rows.AAPL.kind, 'year');
});

test('a day without an index is waited for, and stays on the list once a later day has one', async () => {
  const { state } = await summer();
  const wait = await run(state, '2026-08-07', sec({ filed: [TEN_Q] }));
  assert.deepEqual([wait.state.indexedThrough, wait.state.gaps], ['2026-08-04', []]);
  const gap = await run(state, '2026-08-07', sec({ filed: [TEN_Q], index: { '2026-08-06': [['4', CIK]] } }));
  assert.deepEqual([gap.state.indexedThrough, gap.state.gaps], ['2026-08-06', ['2026-08-05']]);
  const monday = await run(state, '2026-08-11', sec({ filed: [TEN_Q], index: Object.fromEntries(['05', '06', '07', '10'].map((d) => ['2026-08-' + d, [['4', CIK]]])) }));
  assert.deepEqual([monday.state.indexedThrough, monday.state.gaps], ['2026-08-10', []], 'a weekend is no gap');
  const filled = sec({ filed: [TEN_Q], index: { '2026-08-05': [['10-Q/A', CIK]], '2026-08-07': [['4', CIK]] } }), then = await run(gap.state, '2026-08-08', filled);
  assert.deepEqual([then.state.gaps, then.stats.touched], [[], 1], 'the late index still counts');
});

test('without the universe file the listings of the last run stand', async () => {
  const { state } = await summer(), server = sec({ filed: [TEN_Q], index: { '2026-08-05': [['4', CIK]] } });
  const r = await update(state, { asOf: '2026-08-06', universe: null, get: server.get, late: () => false });
  assert.deepEqual(Object.keys(publish(r.state, '2026-08-06').rows), ['AAPL']);
  await assert.rejects(update(null, { asOf: '2026-08-06', universe: null, get: server.get, late: () => false }), /no US listing/);
});

test('the check refuses a file with a wrong row, wrong counts, too few rows or an old index', async () => {
  const good = publish((await summer()).state, '2026-08-05'), bad = (f) => { const c = structuredClone(good); f(c); return fileErrors(c, '2026-08-05').join('; '); };
  assert.equal(bad(() => {}), '');
  for (const [name, f] of Object.entries({
    'schema or fields': (c) => { c.extra = 1; }, 'not for': (c) => { c.asOf = '2026-08-04'; }, 'filing days behind': (c) => { c.indexedThrough = '2026-07-24'; }, 'counts do not match': (c) => { c.counts.rows = 2; },
    'have a row': (c) => { c.rows = {}; c.without = { AAPL: 'x' }; c.counts = { listings: 1, rows: 0, without: { x: 1 } }; }, 'row and reason': (c) => { c.without.AAPL = 'x'; },
    'kind against form': (c) => { c.rows.AAPL.kind = 'year'; }, 'amount or label': (c) => { c.rows.AAPL.revenue.label = '<b>'; }, 'fields': (c) => { delete c.rows.AAPL.filed; }, url: (c) => { c.rows.AAPL.url = 'https://www.sec.gov/Archives/edgar/data/1/x'; },
    'cik or currency': (c) => { c.rows.AAPL.currency = '$'; }, days: (c) => { c.rows.AAPL.filed = '2026-06-01'; }, 'above zero': (c) => { c.rows.AAPL.revenue.value = 0; } })) assert.match(bad(f), new RegExp(name), name);
  const row = structuredClone(good.rows.AAPL); row.netIncome.label = 'x'.repeat(201);
  assert.deepEqual(buildFile({ asOf: '2026-08-05', indexedThrough: '2026-08-04', tickers: { A: '1' }, firms: { 1: { row } } }).without, { A: 'row-check-failed' }, 'one odd row does not take the file down');
});
