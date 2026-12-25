'use strict';
// tests/tw-official-view.test.js: the list of Taiwan listings with official figures only (W17, Taiwan). No network.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const V = require('../lib/tw-official-view.js'), W = require('../scripts/write-tw-official-view.js'), { buildArchive } = require('../scripts/build-tw-half-year.js'), { parseDataset } = require('../lib/tw-openapi.js');
const ROOT = path.join(__dirname, '..'), json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));

const state = (v, over = {}) => ({ form: 'ci', basis: 'ytd', v: { revenue: 300, grossProfit: 90, operatingIncome: 60, netIncome: 33, netIncomeParent: 30, ...v }, ...over });
/** One made-up firm: nine months 3,000,000 after a half year of 1,900,000; the year before 1,000,000 in the quarter. */
function firm(change = () => {}) {
  const d = { name: { en: 'Test Co', local: '測試' }, sourceDates: { '2026Q2': '2026-09-10', '2026Q3': '2026-12-21' }, printed: undefined,
    periods: { '2026Q2': state({ revenue: 1900000, grossProfit: 600000, operatingIncome: 300000, netIncome: 220000, netIncomeParent: 200000 }), '2026Q3': state({ revenue: 3000000, grossProfit: 950000, operatingIncome: 480000, netIncome: 350000, netIncomeParent: 320000 }) },
    months: { '2026-07': [350000, 2250000, 300000, 2100000], '2026-09': [400000, 3000000, 360000, 2800000] } };
  change(d);
  return V.listingOf('1234.TW', d);
}
const print = (now, before) => ({ seasons: { '115Q3': [{ columns: [['115年第3季', now], ['114年第3季', before], ['115年01月01日至115年09月30日', 3000000], ['114年01月01日至114年09月30日', 2800000]] }] } });

test('a quarter is the newest year to date less the one before, in whole TWD; the year before comes from the monthly reports', () => {
  const { row: r } = firm();
  assert.deepEqual([r.revenue.value, r.grossProfit.value, r.operatingIncome.value, r.netIncome.value, r.revenueYearBefore.value], [1.1e9, 3.5e8, 1.8e8, 1.2e8, 1e9]);
  assert.deepEqual([r.start, r.end, r.startYearBefore, r.endYearBefore, r.currency, r.revenue.unit], ['2026-07-01', '2026-09-30', '2025-07-01', '2025-09-30', 'TWD', 'TWD']);
  assert.deepEqual(r.revenueGrowth, { value: 10, unit: 'percent' });
  assert.deepEqual(r.revenue.basis.map((b) => [b.period, b.value]), [['2026Q3', 3e9], ['2026Q2', 1.9e9]], 'both states stand beside the figure');
  assert.equal(r.netIncome.label, '淨利（淨損）歸屬於母公司業主', "the parent's share, not the total with minorities");
  assert.ok(!('cik' in r) && !('newestUrl' in r) && !('newestFiled' in r), 'no fields of an SEC filing');
});

test('the first quarter needs no earlier state', () => {
  const { row: r } = firm((d) => { d.periods = { '2027Q1': state({ revenue: 900000 }) }; d.sourceDates = { '2027Q1': '2027-05-20' }; d.months = { '2027-01': [300000, 300000, 200000, 200000], '2027-03': [300000, 900000, 200000, 600000] }; });
  assert.deepEqual([r.revenue.value, r.revenue.derivation, r.revenueYearBefore.value, r.start, r.endYearBefore, 'basis' in r.revenue], [9e8, 'reported-3M', 6e8, '2027-01-01', '2026-03-31', false]);
});

test('nine months never stand as a quarter: without the earlier state the listing is out', () => {
  assert.deepEqual(firm((d) => { delete d.periods['2026Q2']; }), { reason: 'no-revenue-in-the-newest-quarter', detail: 'no-earlier-state-kept' });
  assert.equal(firm((d) => { d.periods['2026Q1'] = d.periods['2026Q2']; delete d.periods['2026Q2']; }).detail, 'no-earlier-state-kept', 'an older state than the one just before does not do');
});

test('the year before counts only where the same months of this year give the revenue of the statement', () => {
  const months = (now) => firm((d) => { d.months['2026-09'][1] = now; });
  assert.ok(months(3000550).row, '0.05 percent apart: the same revenue');
  assert.deepEqual(months(3000551), { reason: 'no-revenue-a-year-before', detail: 'monthly-reports-differ-from-the-statement' });
  assert.equal(months(2999000).detail, 'monthly-reports-differ-from-the-statement');
  assert.equal(firm((d) => { delete d.months['2026-07']; }).detail, 'no-monthly-report');
  assert.equal(firm((d) => { d.months['2026-07'][3] = null; }).detail, 'no-monthly-report', 'an empty cell is not zero');
});

test('a year before that the newest report prints differently empties the listing, and is never shown', () => {
  assert.ok(firm((d) => { d.printed = print(1100000, 1000000); }).row);
  assert.deepEqual(firm((d) => { d.printed = print(1100000, 990000); }), { reason: 'no-revenue-a-year-before', detail: 'year-before-restated-in-the-report' });
  assert.equal(firm((d) => { d.printed = print(1100000, 1000400); }).row.revenueYearBefore.value, 1e9, 'the figure stays the one of the open data');
});

test("a firm without minorities prints no split: the total is the parent's; a missing split beside a printed one is not filled", () => {
  const none = (p) => { delete p.v.netIncomeParent; p.gaps = { netIncomeParent: 'not printed' }; };
  const { row } = firm((d) => { none(d.periods['2026Q2']); none(d.periods['2026Q3']); });
  assert.deepEqual([row.netIncome.value, row.netIncome.label], [1.3e8, '本期淨利（淨損）']);
  assert.deepEqual(firm((d) => none(d.periods['2026Q2'])), { reason: 'no-net-income-in-the-newest-quarter', detail: 'not-in-the-earlier-state' });
  assert.deepEqual(firm((d) => none(d.periods['2026Q3'])), { reason: 'no-net-income-in-the-newest-quarter', detail: 'not-in-the-open-data' });
});

test('other industry forms, empty profits and unnamed firms have a reason', () => {
  assert.deepEqual(firm((d) => { d.periods['2026Q3'].form = 'fh'; }), { reason: 'industry-form-not-read', detail: 'fh' });
  assert.deepEqual(firm((d) => { delete d.periods['2026Q3'].v.grossProfit; d.periods['2026Q3'].gaps = { grossProfit: 'columns do not add up' }; }).row.grossProfit, { value: null, reason: 'columns-do-not-add-up' });
  assert.deepEqual(firm((d) => { d.name = { local: '' }; }), { reason: 'no-name-in-the-register' });
  assert.deepEqual(firm((d) => { d.periods = {}; }), { reason: 'not-in-the-open-data' });
  assert.equal(firm((d) => { d.periods['2026Q3'].v.revenue = 1800000; }).detail, 'revenue-of-the-year-shrank');
});

const load = () => ({ income: json('external-data/tw-openapi/income.json'), monthly: json('external-data/tw-openapi/monthly.json'), company: json('external-data/tw-openapi/company.json'), archive: json('external-data/tw-openapi/half-year.json'), printed: json('external-data/exchange-quarters/tw.json') });
const build = (tickers, data = load()) => V.buildTaiwanView({ ...data, tickers, asOf: '2026-12-19', generatedAt: '2026-12-25T14:00:00.000Z' });

test('stored data: TSMC as printed, no listing disappears', () => {
  const view = build(['2330.TW', '2915.TW', '2885.TW', '1312A.TW', '9999.TW', '2330.TW']);
  assert.deepEqual([view.counts.listings, view.rows.map((r) => r.ticker), view.without.map((w) => w.ticker)], [5, ['2330.TW'], ['1312A.TW', '2885.TW', '2915.TW', '9999.TW']]);
  const [r] = view.rows;
  assert.deepEqual([r.name, r.nameLocal, r.revenue.value, r.netIncome.value, r.revenueYearBefore.value, r.revenueGrowth.value], ['TSMC', '台積電', 1494243284e3, 763064422e3, 989918318e3, 50.9]);
  assert.equal(view.without.find((w) => w.ticker === '2915.TW').detail, 'monthly-reports-differ-from-the-statement', 'Ruentex restated its half year: the difference of the two states is wrong');
  assert.match(view.attribution, /Open Government Data License version 1\.0, https:\/\/data\.gov\.tw\/license/, 'the licence demands the source');
});

test('the check builds the list again and refuses any other file', () => {
  const data = load(), tickers = ['2330.TW', '2454.TW'], view = build(tickers, data), text = (v) => JSON.stringify(v) + '\n';
  assert.deepEqual(W.viewErrors(text(view), tickers, data), []);
  const wrong = JSON.parse(text(view)); wrong.rows[0].revenue.value += 1000;
  assert.deepEqual(W.viewErrors(text(wrong), tickers, data), ['the list is not what the stores give']);
  assert.deepEqual(W.viewErrors('{', tickers, data), ['no JSON']);
  assert.deepEqual(W.viewErrors('{"schema":"x"}', tickers, data), ['schema']);
  assert.ok(W.viewErrors(text(build(['9999.TW', '9998.TW', '2330.TW'], data)), ['9999.TW', '9998.TW', '2330.TW'], data).some((e) => /only 1 of 3/.test(e)));
  assert.deepEqual(W.boardListings({ rows: [{ t: '2330.TW', b: 'x' }, { t: '3081.TWO', b: 'x' }, { t: '1101.TW' }, { t: 'TWO', b: 'x' }, { t: '7203.T', b: 'x' }] }), ['2330.TW', '3081.TWO']);
});

test('kept half year: a copy counts only if both figures equal the archived file', () => {
  const full = (rev, net) => ({ 年度: 115, 季別: 2, 公司代號: 1234, 公司名稱: 'x', 營業收入: rev, 營業成本: rev - 50, '營業毛利（毛損）': 50, '本期淨利（淨損）': net, '淨利（淨損）歸屬於母公司業主': net });
  const short = [{ 出表日期: '1150917', 年度: '115', 季別: '2', 公司代號: '1234', 營業收入: '200.00', 稅後淨利: '20.00' }], read = (id) => (id === 'twse:short' ? short : []);
  const made = (row) => buildArchive(read, () => row, '2026-12-25');
  assert.equal(made(full(200, 20)).store.companies['1234.TW'].periods['2026Q2'].v.revenue, 200);
  assert.deepEqual([made(full(200, 21)).refused, made(full(200, 21)).store.companies], [['1234.TW copy differs from the archived file'], {}]);
  assert.deepEqual(made(null).store.companies, {});
});

test('the monthly reader keeps both years, the register reader the two company names', () => {
  const row = { 出表日期: '1151217', 資料年月: '11511', 公司代號: '1234', '營業收入-當月營收': '1', '營業收入-去年當月營收': '2', '累計營業收入-當月累計營收': '3', '累計營業收入-去年累計營收': '4' };
  assert.deepEqual(parseDataset({ id: 'm', exchange: 'twse', group: 'monthly', form: null }, [row], '2026-12-25').records[0].v, { revenue: 1, revenueYtd: 3, revenueLastYear: 2, revenueYtdLastYear: 4 });
  const reg = { Date: '1151221', SecuritiesCompanyCode: '1234', SecuritiesIndustryCode: '24', IssueShares: '5', 'Paidin.Capital.NTDollars': '50', Symbol: 'Test Co', CompanyAbbreviation: '測試', 董事長: 'a person' };
  assert.deepEqual(parseDataset({ id: 'c', exchange: 'tpex', group: 'company', form: null }, [reg], '2026-12-25').records[0].v, { industryCode: '24', sharesIssued: 5, paidInCapitalTwd: 50, nameEn: 'Test Co', nameLocal: '測試' });
});

test('no part of the screener reads the new files but these', () => {
  const allowed = new Set(['lib/tw-official-view.js', 'scripts/write-tw-official-view.js', 'scripts/build-tw-half-year.js']), hits = [];
  for (const dir of ['lib', 'scripts', 'src', '.github/workflows']) for (const f of fs.existsSync(path.join(ROOT, dir)) ? fs.readdirSync(path.join(ROOT, dir), { recursive: true }) : []) {
    const p = (dir + '/' + f).replace(/\\/g, '/');
    if (/\.(js|yml)$/.test(p) && !allowed.has(p) && /tw-official-view|tw-half-year|half-year\.json/.test(fs.readFileSync(path.join(ROOT, p), 'utf8'))) hits.push(p);
  }
  assert.deepEqual(hits, []);
});
