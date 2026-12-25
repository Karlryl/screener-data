'use strict';
// tests/tw-official-view.test.js: the list of Taiwan listings with official figures only (W17, Taiwan). No network.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const V = require('../lib/tw-official-view.js'), W = require('../scripts/write-tw-official-view.js'), A = require('../scripts/build-tw-half-year.js'), { buildArchive } = A, { parseDataset } = require('../lib/tw-openapi.js');
const ROOT = path.join(__dirname, '..'), json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));

const state = (v, over = {}) => ({ form: 'ci', basis: 'ytd', v: { revenue: 300, grossProfit: 90, operatingIncome: 60, netIncome: 33, netIncomeParent: 30, ...v }, ...over });
const print = (now, before) => ({ seasons: { '115Q3': [{ columns: [['115年第3季', now], ['114年第3季', before], ['115年01月01日至115年09月30日', 3000000], ['114年01月01日至114年09月30日', 2800000]] }] } });
/** One made-up firm: nine months 3,000,000 after a half year of 1,900,000; the year before 1,000,000 in the quarter. */
function firm(change = () => {}) {
  const d = { name: { en: 'Test Co', local: '測試' }, sourceDates: { '2026Q2': '2026-09-10', '2026Q3': '2026-12-21' }, monthDate: '2026-10-17', asOf: '2026-12-19', compared: ['2026Q3'], printed: print(1100000, 1000000),
    periods: { '2026Q2': state({ revenue: 1900000, grossProfit: 600000, operatingIncome: 300000, netIncome: 220000, netIncomeParent: 200000 }), '2026Q3': state({ revenue: 3000000, grossProfit: 950000, operatingIncome: 480000, netIncome: 350000, netIncomeParent: 320000 }) },
    months: { '2026-07': [350000, 2250000, 300000, 2100000], '2026-09': [400000, 3000000, 360000, 2800000] } };
  change(d);
  return V.listingOf('1234.TW', d);
}

test('a quarter is the newest year to date less the one before, in whole TWD; the year before comes from the monthly reports', () => {
  const { row: r } = firm();
  assert.deepEqual([r.revenue.value, r.grossProfit.value, r.operatingIncome.value, r.netIncome.value, r.revenueYearBefore.value], [1.1e9, 3.5e8, 1.8e8, 1.2e8, 1e9]);
  assert.deepEqual([r.start, r.end, r.startYearBefore, r.endYearBefore, r.currency, r.revenue.unit], ['2026-07-01', '2026-09-30', '2025-07-01', '2025-09-30', 'TWD', 'TWD']);
  assert.deepEqual(r.revenueGrowth, { value: 10, unit: 'percent' });
  assert.deepEqual(r.revenue.basis.map((b) => [b.period, b.value]), [['2026Q3', 3e9], ['2026Q2', 1.9e9]], 'both states stand beside the figure');
  assert.equal(r.netIncome.label, '淨利（淨損）歸屬於母公司業主', "the parent's share, not the total with minorities");
  assert.ok(!('cik' in r) && !('newestUrl' in r) && !('newestFiled' in r), 'no fields of an SEC filing');
});

const q1 = (before) => ({ seasons: { '116Q1': [{ columns: [['116年01月01日至116年03月31日', 900000], ['115年01月01日至115年03月31日', before]] }] } });
test('the first quarter needs no earlier state', () => {
  const { row: r } = firm((d) => { d.periods = { '2027Q1': state({ revenue: 900000 }) }; d.sourceDates = { '2027Q1': '2027-05-20' }; d.asOf = '2027-05-25'; d.printed = q1(600000); d.months = { '2027-01': [300000, 300000, 200000, 200000], '2027-03': [300000, 900000, 200000, 600000] }; });
  assert.deepEqual([r.revenue.value, r.revenue.derivation, r.revenueYearBefore.value, r.start, r.endYearBefore, 'basis' in r.revenue], [9e8, 'reported-3M', 6e8, '2027-01-01', '2026-03-31', false]);
  for (const before of [0, 1, -300000]) assert.deepEqual(firm((d) => { d.periods = { '2027Q1': state({ revenue: 900000 }) }; d.asOf = '2027-05-25'; d.printed = q1(before); d.months = { '2027-01': [300000, 300000, before, before], '2027-03': [300000, 900000, 0, before] }; }).row.revenueGrowth, { value: null, reason: 'rounding-uncertainty-too-large' }, 'no growth on ' + before);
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

test('without a print of the newest report the year before is not checked, and the listing is out', () => {
  assert.deepEqual(firm((d) => { d.printed = undefined; }), { reason: 'no-revenue-a-year-before', detail: 'year-before-not-checked' });
  assert.equal(firm((d) => { d.printed = { seasons: {} }; }).detail, 'year-before-not-checked');
});

test('the fourth quarter is checked too: printed year less printed nine months', () => {
  const q4 = (fy, seasons = {}) => firm((d) => { d.asOf = '2027-04-05'; d.sourceDates['2026Q4'] = '2027-04-01'; d.periods['2026Q4'] = state({ revenue: 4200000, grossProfit: 1300000, operatingIncome: 600000, netIncome: 450000, netIncomeParent: 410000 });
    d.months['2026-10'] = [400000, 3400000, 350000, 3150000]; d.months['2026-12'] = [400000, 4200000, 350000, 3900000]; d.printed = { seasons: { ...print(1100000, 1000000).seasons, '115Q4': [{ columns: [['115年度', 4200000], ['114年度', fy]] }], ...seasons } }; });
  assert.deepEqual([q4(3900000).row.revenue.value, q4(3900000).row.revenueYearBefore.value, q4(3900000).row.start], [1.2e9, 1.1e9, '2026-10-01']);
  assert.equal(q4(3950000).detail, 'year-before-restated-in-the-report');
  assert.equal(q4(3900000, { '115Q3': [] }).detail, 'year-before-not-checked');
});

test('a kept state that a later report restated gives no quarter; a quarter that ended long ago is not the newest', () => {
  assert.deepEqual(firm((d) => { d.periods['2026Q2'].restated = true; }), { reason: 'no-revenue-in-the-newest-quarter', detail: 'earlier-state-restated-since' });
  assert.ok(firm((d) => { d.asOf = '2027-04-18'; }).row, '200 days');
  assert.deepEqual(firm((d) => { d.asOf = '2027-04-19'; }), { reason: 'newest-report-too-old', detail: '2026Q3' });
});

test('a second or third quarter counts only once the earlier states were compared with the prints', () => {
  assert.deepEqual(firm((d) => { d.compared = []; }), { reason: 'no-revenue-in-the-newest-quarter', detail: 'earlier-state-not-compared' });
  assert.deepEqual(load().archive.compared, ['2026Q3']);
  const marked = Object.entries(load().archive.companies).filter(([, c]) => c.periods['2026Q2']?.restated).map(([t]) => t);
  assert.equal(marked.length, 24);
  for (const t of ['3711.TW', '6126.TWO', '8421.TWO']) assert.ok(marked.includes(t), t);
});

/** The half year of a listed firm as the short official file gives it. */
const short = (p) => { for (const k of ['grossProfit', 'netIncomeParent']) { delete p.v[k]; (p.gaps ||= {})[k] = 'half year not in an official file'; } };
test('a listed firm keeps its row; gross profit and the parent\'s share are empty while no official file of its half year holds them', () => {
  const { row: r } = firm((d) => short(d.periods['2026Q2'])), none = { value: null, reason: 'half-year-not-in-an-official-file' };
  assert.deepEqual([r.revenue.value, r.operatingIncome.value, r.netIncome, r.grossProfit], [1.1e9, 1.8e8, none, none]);
  assert.deepEqual(r.revenue.basis.map((b) => b.url), ['https://data.gov.tw/dataset/91998', 'https://data.gov.tw/dataset/20756']);
  const whole = firm((d) => { short(d.periods['2026Q2']); delete d.periods['2026Q3'].v.netIncomeParent; d.periods['2026Q3'].gaps = { netIncomeParent: 'not printed' }; }).row;
  assert.deepEqual([whole.netIncome.value, whole.netIncome.label], [1.3e8, '本期淨利（淨損）'], 'nine months without any split: the total is the parent\'s');
  assert.equal(firm((d) => { short(d.periods['2026Q2']); short(d.periods['2026Q3']); }).row.netIncome.value, null, 'a newest state without the split says nothing');
  assert.equal(firm((d) => { short(d.periods['2026Q2']); delete d.periods['2026Q2'].v.netIncome; delete d.periods['2026Q3'].v.netIncomeParent; d.periods['2026Q3'].gaps = { netIncomeParent: 'not printed' }; }).row.netIncome.value, null);
});

test('each figure names the day of its state and how far it may be off', () => {
  const { row: r } = firm();
  assert.deepEqual([r.sourceDate, r.revenue.sourceDate, r.revenue.uncertainty, r.revenueYearBefore.sourceDate, r.revenueYearBefore.uncertainty], ['2026-12-21', '2026-12-21', 1000, '2026-10-17', 500000]);
  assert.deepEqual(r.netIncome.basis.map((b) => b.sourceDate), ['2026-12-21', '2026-09-10']);
  assert.equal(firm((d) => { d.months['2026-07'] = [35000000, 225000000, 30000000, 210000000]; d.months['2026-09'] = [40000000, 300000000, 36000000, 280000000]; d.printed = print(110000000, 100000000); for (const p of Object.values(d.periods)) p.v.revenue *= 100; }).row.revenueYearBefore.uncertainty, 5e7, '0.05 percent, as far as the guard lets it differ');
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
  const net = (f) => firm(f).row.netIncome, gone = (reason) => ({ value: null, reason });
  assert.deepEqual(net((d) => none(d.periods['2026Q2'])), gone('not-in-the-earlier-state'), 'the row stays, the cell says why');
  const lone = net((d) => { for (const p of Object.values(d.periods)) { none(p); p.gaps.netIncomeParent = 'only the minorities printed'; } });
  assert.deepEqual(lone, gone('only-the-minorities-printed'));
  assert.deepEqual(net((d) => none(d.periods['2026Q3'])), gone('not-in-the-open-data'));
});

test('other industry forms, empty profits and unnamed firms have a reason', () => {
  assert.deepEqual(firm((d) => { d.periods['2026Q3'].form = 'fh'; }), { reason: 'industry-form-not-read', detail: 'fh' });
  assert.deepEqual(firm((d) => { delete d.periods['2026Q3'].v.grossProfit; d.periods['2026Q3'].gaps = { grossProfit: 'columns do not add up' }; }).row.grossProfit, { value: null, reason: 'columns-do-not-add-up' });
  assert.deepEqual(firm((d) => { d.name = { local: '' }; }), { reason: 'no-name-in-the-register' });
  assert.deepEqual(firm((d) => { d.periods = {}; }), { reason: 'not-in-the-open-data' });
  assert.equal(firm((d) => { delete d.periods['2026Q3'].v.revenue; }).detail, 'not-in-the-open-data');
  assert.equal(firm((d) => { d.periods['2026Q3'].v.revenue = 1800000; }).detail, 'revenue-of-the-year-shrank');
});

const load = () => ({ income: json('external-data/tw-openapi/income.json'), monthly: json('external-data/tw-openapi/monthly.json'), company: json('external-data/tw-openapi/company.json'), archive: json('external-data/tw-openapi/half-year.json'), printed: json('external-data/exchange-quarters/tw.json') });
const build = (tickers, data = load()) => V.buildTaiwanView({ ...data, tickers, asOf: '2026-12-19', generatedAt: '2026-12-25T14:00:00.000Z' });

test('stored data: TSMC as printed, no listing disappears', () => {
  const view = build(['2330.TW', '4576.TW', '2885.TW', '1312A.TW', '9999.TW', '2330.TW']);
  assert.deepEqual([view.counts.listings, view.rows.map((r) => r.ticker), view.without.map((w) => w.ticker)], [5, ['2330.TW'], ['1312A.TW', '2885.TW', '4576.TW', '9999.TW']]);
  const [r] = view.rows;
  assert.deepEqual([view.schema, view.country, view.licence.url, view.allowedHosts], ['country-official-view/v1', 'tw', 'https://data.gov.tw/license', ['data.gov.tw']]);
  assert.doesNotMatch(JSON.stringify(view) + fs.readFileSync(path.join(ROOT, 'external-data/tw-openapi/half-year.json'), 'utf8'), /copy|github/i, 'nothing comes through a private copy');
  assert.deepEqual([r.name, r.nameLocal, r.revenue.value, r.netIncome.reason, r.revenueYearBefore.value, r.revenueGrowth.value], ['TSMC', '台積電', 1494243284e3, 'half-year-not-in-an-official-file', 989918318e3, 50.9]);
  assert.equal(view.without.find((w) => w.ticker === '4576.TW').detail, 'monthly-reports-differ-from-the-statement', 'its monthly reports measure another revenue');
  assert.match(view.attribution, /^金融監督管理委員會證券期貨局 2026 上市公司綜合損益表\(一般業\)、.*此開放資料依政府資料開放授權條款 \(Open Government Data License\) 進行公眾釋出.*https:\/\/data\.gov\.tw\/license$/, 'the licence demands this form');
  assert.deepEqual([r.revenue.sourceDate, r.revenue.basis[1].sourceDate, r.revenueYearBefore.sourceDate], ['2026-12-22', '2026-09-17', '2026-10-17']);
  assert.equal(build(['3711.TW']).without[0].detail, 'earlier-state-restated-since');
});

test('the day of a state is the day it was first read, not that of the newest table; names from the register are plain text', () => {
  const data = load(); data.income.datasets['twse:income:ci'].sourceDate = '2027-03-31'; data.company.companies['2454.TW'].current.v.nameLocal = '<img src=x>';
  data.income.companies['2454.TW']['2026Q3'].revisions = [{ replacedOn: '2026-12-29' }];
  const [m, t] = build(['2330.TW', '2454.TW'], data).rows.sort((a, b) => (a.code > b.code ? -1 : 1));
  assert.deepEqual([t.sourceDate, m.sourceDate, m.nameLocal], ['2026-12-22', '2026-12-29', null]);
  const otc = build(['3105.TWO']).rows[0];
  assert.deepEqual([otc.exchange, otc.revenue.url, otc.revenueYearBefore.url, otc.revenueYearBefore.sourceDate, otc.revenue.basis[1].url], ['TPEx', 'https://data.gov.tw/dataset/94853', 'https://data.gov.tw/dataset/56510', '2026-10-17', 'https://data.gov.tw/dataset/94853']);
});

test('write replaces the last good file only with a good one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-view-')), f = (n) => path.join(dir, n), rows = ['2330.TW', '2454.TW'].map((t) => ({ t, b: 'x' })), error = console.error, log = console.log, said = [];
  const run = (universe, day) => { fs.writeFileSync(f('u.json'), JSON.stringify({ rows: universe })); console.error = (x) => said.push(x); console.log = () => {}; try { return W.main(['write', '--universe', f('u.json'), '--as-of', day, '--out', f('v.json')]); } finally { console.error = error; console.log = log; } };
  assert.equal(run(rows, '2026-12-19'), 0);
  const good = fs.readFileSync(f('v.json'), 'utf8');
  assert.deepEqual([run(rows, '2028-06-01'), run([{ t: '2330.TW' }], '2026-12-19'), fs.readFileSync(f('v.json'), 'utf8') === good], [1, 1, true]);
  assert.match(said.join('\n'), /only 0 of 2 listings[\s\S]*no Taiwan listing on the boards/);
  assert.match(JSON.parse(good).attribution, /2026/);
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

test('kept half year of a listed firm: three lines of the short official file, whole or not at all', () => {
  const made = (over = {}, form = 'ci', code = '1234') => buildArchive((id) => (id === 'twse:short' ? [{ 出表日期: '1150917', 年度: '115', 季別: '2', 公司代號: code, 營業收入: '200.00', 營業利益: '30.00', 稅後淨利: '20.00', ...over }] : []), () => form, '2026-12-25');
  const gap = 'half year not in an official file';
  assert.deepEqual(made().store.companies['1234.TW'].periods['2026Q2'], { form: 'ci', basis: 'ytd', start: '2026-01-01', end: '2026-06-30', v: { revenue: 200, operatingIncome: 30, netIncome: 20 }, gaps: { grossProfit: gap, netIncomeParent: gap }, sourceDate: '2026-09-17' });
  assert.deepEqual([made({ 稅後淨利: '' }).refused, made({ 季別: '1' }).refused, made({}, 'ci', '6534').refused], [['1234.TW an empty cell in the short file'], ['1234.TW other period'], ['6534.TW not compared with the prints']]);
  for (const form of ['fh', null]) assert.deepEqual(made({}, form), { ...made({}, form), refused: [] }, 'another form is not refused, only not read');
  assert.deepEqual(made({}, 'fh').store.companies, {});
  assert.equal(made({}, 'ci', '3711').store.companies['3711.TW'].periods['2026Q2'].restated, true);
});

test('the archive is built only from the checked files, and a month only from its own report', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-raw-')); fs.writeFileSync(path.join(dir, 'twse_14_20260917.json'), '[]');
  assert.throws(() => A.main(['--raw', dir, '--out', path.join(dir, 'x.json')]), /twse_14_20260917\.json is not the file that was checked/);
  const month = [{ 出表日期: '1150827', 資料年月: '11506', 公司代號: '1234', '營業收入-當月營收': '1', '營業收入-去年當月營收': '2', '累計營業收入-當月累計營收': '3', '累計營業收入-去年累計營收': '4' }];
  const { store, refused } = buildArchive((id) => (id === 'twse:2026-07' ? month : []), () => null, '2026-12-25');
  assert.deepEqual([store.companies, refused], [{}, ['1234.TW other month 2026-06']]);
  assert.equal(store.sources['twse:2026-07'].sourceDate, '2026-08-27');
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
