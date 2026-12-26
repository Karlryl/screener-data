'use strict';
// tests/sec-foreign-view.test.js: the list of the official figures of foreign SEC filers and its checker (W17, shadow). Filings: tests/fixtures/sec-foreign/statements.json.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { buildView, viewErrors, growthOf } = require('../lib/sec-foreign-view.js');
const { main, readFilings } = require('../scripts/write-sec-foreign-view.js');
const REAL = require('./fixtures/sec-foreign/statements.json');

const filingsOf = (...names) => names.reduce((o, t) => { (o[REAL[t].cik] ||= {})[REAL[t].accn] = structuredClone(REAL[t].filing); return o; }, {});
const entry = (t) => [REAL[t].filing.form, REAL[t].filing.filed, REAL[t].filing.period, REAL[t].accn, 1];
const listing = (ticker, t = ticker, ...more) => ({ ticker, name: 'Firm ' + ticker, cik: REAL[t].cik, index: [entry(t), ...more] });
const make = (listings, filings, asOf = '2026-12-22') => ({ input: { listings, filings }, view: buildView({ listings, filings, asOf, generatedAt: '2026-12-22T00:00:00.000Z' }) });
const REV = 'us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax';
const NAMES = ['ATAT', 'DSGX', 'NVS', 'DEO', 'BP', 'IAG'], base = () => make([listing('ATAT'), listing('DSGX'), listing('NVS'), listing('NVSEF', 'NVS'), listing('DEO'), listing('BP'), listing('IAG'), { ticker: 'ZZZ', name: 'Firm ZZZ', cik: '0000000001', index: [] }], filingsOf(...NAMES));

test('one row per listing with the newest report, its length, currency and link; every other listing with its reason', () => {
  const { input, view } = base(), row = (t) => view.rows.find((r) => r.ticker === t);
  assert.deepEqual(viewErrors(JSON.stringify(view), input), []);
  assert.deepEqual(view.rows.map((r) => r.ticker), ['ATAT', 'DEO', 'DSGX', 'IAG', 'NVS', 'NVSEF']);
  assert.deepEqual(view.without, [{ ticker: 'BP', reason: 'no-revenue-in-the-newest-period', detail: 'total-includes-other-income' }, { ticker: 'ZZZ', reason: 'no-structured-report' }]);
  const { ticker, name, ...nvs } = row('NVS'), { ticker: t2, name: n2, ...second } = row('NVSEF');
  assert.deepEqual(nvs, second, 'two listings of one firm are two equal rows'); assert.deepEqual([ticker, name, t2, n2], ['NVS', 'Firm NVS', 'NVSEF', 'Firm NVSEF']);
  assert.deepEqual({ ...row('DSGX') }, { ticker: 'DSGX', name: 'Firm DSGX', cik: '0001050140', currency: 'USD', end: '2026-07-31', endYearBefore: '2025-07-31', endIsMonthEnd: true, months: 3, form: '6-K', filed: '2026-09-11',
    url: 'https://www.sec.gov/Archives/edgar/data/1050140/000110465926106807/0001104659-26-106807-index.htm', laterReport: null, laterFilingsNotRead: 0,
    revenue: { value: 201108000, unit: 'USD', label: 'REVENUES', concept: REV, accn: '0001104659-26-106807' }, revenueYearBefore: { value: 179815000, unit: 'USD', label: 'REVENUES', concept: REV, accn: '0001104659-26-106807' }, revenueGrowth: { value: 11.8, unit: 'percent' },
    netIncome: { value: 50029000, unit: 'USD', label: 'NET INCOME', concept: 'us-gaap:NetIncomeLoss', accn: '0001104659-26-106807' }, operatingIncome: { value: 65471000, unit: 'USD', label: 'INCOME FROM OPERATIONS', concept: 'us-gaap:OperatingIncomeLoss', accn: '0001104659-26-106807' }, grossProfit: { value: 156710000, unit: 'USD', label: 'GROSS MARGIN', concept: 'us-gaap:GrossProfit', accn: '0001104659-26-106807' } });
  assert.deepEqual([row('ATAT').currency, row('ATAT').grossProfit], ['CNY', { value: null, reason: 'not-on-statement' }]);
  assert.deepEqual(view.counts, { listings: 8, rows: 6, firms: 5, byMonths: { 3: 3, 12: 3 }, byCurrency: { CNY: 1, USD: 5 }, withGrowth: 6, netIncome: 6, operatingIncome: 6, grossProfit: 5, summedRevenue: 2, laterReportNotRead: 0, laterFilingsNotRead: 0, olderThan200Days: 2, without: { 'no-revenue-in-the-newest-period': 1, 'no-structured-report': 1 } });
});
test('the newest end wins, at the same end the shorter length; a later filing than the data day does not count', () => {
  const firm = REAL.DSGX.cik, only = (months, f = structuredClone(REAL.DSGX.filing)) => { for (const r of f.statements[0].rows) r.cells = r.cells.filter((c) => c[1] === months); return f; };
  const row = (filings, asOf) => make([listing('DSGX')], { [firm]: filings }, asOf).view.rows[0];
  const six = { ...only(6), filed: '2026-09-12' }, three = only(3);
  assert.deepEqual([row({ a: six }).months, row({ a: six }).revenueGrowth.value], [6, 13.2], 'a half-year says that it is one');
  assert.equal(row({ a: six, b: three }).months, 3); assert.equal(row({ a: six, b: three }, '2026-09-11').months, 3);
  assert.equal(make([listing('DSGX')], { [firm]: { a: six } }, '2026-09-11').view.without[0].reason, 'no-structured-report');
});
test('a newer report that proves no figure is never replaced by an older one', () => {
  const newer = structuredClone(REAL.ATAT.filing); newer.filed = '2026-12-01';
  for (const r of newer.statements[0].rows) { for (const c of r.cells) c[0] = String(Number(c[0].slice(0, 4)) + 1) + c[0].slice(4); r.cells = r.cells.filter((c) => c[0] === '2026-12-31'); }
  const got = (later) => { const f = filingsOf('ATAT'); f[REAL.ATAT.cik].later = later; const { rows, without } = make([listing('ATAT')], f).view; return rows.length ? rows[0].end : without[0].reason + ':' + without[0].detail; };
  newer.period = '2026-12-31'; assert.equal(got(newer), 'newer-report-not-proven:several-currencies', 'one year in two currencies');
  for (const r of newer.statements[0].rows) r.cells = r.cells.filter((c) => c[2] === 'CNY');
  assert.equal(got(newer), 'newer-report-not-proven:no-revenue-a-year-before:not-in-this-filing');
  const cover = (form, period) => ({ form, filed: '2026-12-01', period, reason: 'only-the-cover-is-structured', statements: [] });
  assert.equal(got(cover('6-K', '2026-12-01')), '2025-12-31', 'a 6-K with nothing but a cover is news, not a report');
  assert.equal(got(cover('20-F', '2026-11-30')), 'newer-report-not-proven:only-the-cover-is-structured');
  assert.equal(got(cover('20-F/A', '2026-01-03')), '2025-12-31', 'the first days of a month belong to the month before');
});
test('later filings that were not read are named in the row; a later structured one or a report on a US form takes the row away', () => {
  const got = (...index) => { const { rows, without, counts } = make([listing('ATAT', 'ATAT', ...index)], filingsOf('ATAT')).view; return rows.length ? [rows[0].laterReport && rows[0].laterReport.period, rows[0].laterFilingsNotRead, counts.laterReportNotRead] : without[0].reason + ':' + without[0].detail; };
  const later = (form, filed, period, structured = 0) => [form, filed, period, '0000000001-26-000001', structured];
  assert.deepEqual(got(), [null, 0, 0]);
  assert.deepEqual(got(later('6-K', '2026-11-20', '2026-09-30')), ['2026-09-30', 1, 1]);
  assert.deepEqual(got(later('6-K', '2026-08-20', '2026-06-30'), later('6-K', '2026-11-20', '2026-09-27')), ['2026-09-27', 2, 1], 'the latest one, also at the end of a 13-week quarter');
  for (const news of [['6-K', '2026-11-20', '2026-11-20'], ['6-K', '2026-10-05', '2026-09-30'], ['6-K', '2026-11-20', '2026-10-31'], ['6-K', '2026-11-20', '2026-09-20']]) assert.deepEqual(got(later(...news)), [null, 1, 0], 'its dates do not show a report');
  assert.deepEqual(got(later('6-K', '2026-12-23', '2026-09-30')), [null, 0, 0], 'after the data day');
  assert.equal(got(later('10-Q', '2026-11-09', '2026-09-30', 1)), 'newer-report-on-a-us-form:10-Q:2026-09-30', 'as JBS 0001791942-26-000011');
  assert.equal(got(later('6-K', '2026-11-20', '2026-09-30', 1)), 'newer-structured-filing-not-loaded:6-K:2026-09-30');
});
test('a newer 6-K whose statement page cannot be read is no news', () => {
  const f = filingsOf('ATAT'); f[REAL.ATAT.cik].later = { form: '6-K', filed: '2026-11-20', period: '2026-09-30', source: 'page', problems: ['R4.htm:unit-not-certain'], statements: [] };
  assert.deepEqual(make([listing('ATAT')], f).view.without, [{ ticker: 'ATAT', reason: 'newer-report-not-proven', detail: 'statement-page-not-readable' }]);
});
test('two filings with the same period: the newest one', () => {
  const f = filingsOf('ATAT'); f[REAL.ATAT.cik].amended = { ...structuredClone(REAL.ATAT.filing), form: '20-F/A', filed: '2026-06-01' };
  assert.equal(make([listing('ATAT')], f).view.rows[0].form, '20-F/A');
});
test('growth has one decimal and is empty where the unit of the print can move it by a point', () => {
  assert.deepEqual(growthOf(201108000, 179815000, [201108000, 179815000]), { value: 11.8, unit: 'percent' });
  assert.deepEqual(growthOf(3000000, 2000000, [3000000, 2000000]), { value: null, reason: 'rounding-uncertainty-too-large' });
  assert.equal(growthOf(3000000, 2000000, [3000000, 2000000, 2000001]).value, 50, 'another amount of the report shows that it is printed exactly');
});
test('the checker refuses every list that is not what the filings give', () => {
  const { input, view } = base(), bad = (change) => { const v = structuredClone(view); change(v, v.rows.find((r) => r.ticker === 'DSGX')); return viewErrors(JSON.stringify(v), input).join('; '); };
  assert.match(bad((_v, r) => { r.revenue.value += 1000; }), /DSGX: revenue does not stand in/);
  assert.match(bad((_v, r) => { r.revenue.unit = 'CAD'; }), /DSGX: revenue does not stand in/);
  assert.match(bad((_v, r) => { r.months = 6; }), /does not stand in/, 'a quarter sold as a half-year');
  assert.match(bad((_v, r) => { r.months = 4; }), /DSGX: length/);
  assert.match(bad((_v, r) => { r.revenue = { value: null, reason: 'x' }; }), /DSGX: revenue empty/);
  assert.match(bad((_v, r) => { r.netIncome = { value: null }; }), /DSGX: netIncome empty/);
  assert.match(bad((_v, r) => { r.netIncome = r.operatingIncome; }), /DSGX: netIncome is another line/); assert.match(bad((_v, r) => { r.operatingIncome = r.grossProfit; }), /DSGX: operatingIncome is another line/);
  assert.match(bad((_v, r) => { r.revenueGrowth.value = 12; }), /not what the filings give/);
  assert.match(bad((v) => { v.without.pop(); }), /not what the filings give/);
  assert.match(bad((v) => { v.counts.rows++; }), /not what the filings give/);
  assert.match(bad((v) => { v.rows.push(v.rows[0]); }), /twice/);
  assert.deepEqual(viewErrors('{', input), ['no JSON']); assert.deepEqual(viewErrors('{"schema":"x"}', input), ['schema']);
  const many = Array.from({ length: 20 }, (_x, i) => ({ ticker: 'T' + i, name: 'T', cik: String(i).padStart(10, '0'), index: [] })), empty = make(many, {});
  assert.match(viewErrors(JSON.stringify(empty.view), empty.input).join(), /only 0 of 20/);
});
test('the writer reads the newest sets and the pages, a set before a page, and writes only a list that passes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-foreign-view-')), at = (n) => path.join(dir, n), quiet = console.log, loud = console.error;
  console.log = () => {};
  try {
    fs.mkdirSync(at('sets')); const put = (n, o) => fs.writeFileSync(at(n), zlib.gzipSync(JSON.stringify(o)));
    put('sets/2026q3.json.gz', filingsOf('DSGX')); put('sets/2025q2.json.gz', filingsOf('NVS')); for (const q of ['2025q4', '2026q1']) put('sets/' + q + '.json.gz', {});
    const page = filingsOf('DSGX', 'ATAT'); page[REAL.DSGX.cik][REAL.DSGX.accn].source = 'page'; put('pages.json.gz', page);
    assert.throws(() => readFilings({ sets: at('sets'), asOf: '2026-12-22' }), /set missing: 2025q3/, 'the fifth quarter back'); put('sets/2025q3.json.gz', {});
    assert.throws(() => readFilings({ sets: at('sets'), pages: at('pages.json.gz'), asOf: '2026-12-22' }), /set missing: 2026q2/, 'a gap stops it'); put('sets/2026q2.json.gz', {});
    const read = readFilings({ sets: at('sets'), pages: at('pages.json.gz'), asOf: '2026-12-22' });
    assert.deepEqual(Object.keys(read).sort(), [REAL.DSGX.cik, REAL.ATAT.cik].sort(), 'a set older than five closed quarters is not read'); assert.equal(read[REAL.DSGX.cik][REAL.DSGX.accn].source, undefined);
    fs.writeFileSync(at('list.json'), JSON.stringify([listing('DSGX'), listing('ATAT')]));
    const args = ['--listings', at('list.json'), '--sets', at('sets'), '--pages', at('pages.json.gz'), '--as-of', '2026-12-22', '--out', at('out/view.json')];
    assert.equal(main(args), 0); assert.equal(JSON.parse(fs.readFileSync(at('out/view.json'))).rows.length, 2);
    assert.throws(() => readFilings({ sets: at('out'), asOf: '2026-12-22' }), /set missing/);
    fs.writeFileSync(at('list.json'), JSON.stringify([{ ...listing('DSGX'), index: [] }])); fs.rmSync(at('out'), { recursive: true }); console.error = () => {};
    assert.equal(main(args), 1, 'no index, no list'); assert.ok(!fs.existsSync(at('out')));
    fs.writeFileSync(at('list.json'), JSON.stringify([listing('DSGX'), listing('DSGX')])); assert.equal(main(args), 1, 'the checker refuses a ticker twice'); assert.ok(!fs.existsSync(at('out')));
  } finally { console.log = quiet; console.error = loud; fs.rmSync(dir, { recursive: true, force: true }); }
});
