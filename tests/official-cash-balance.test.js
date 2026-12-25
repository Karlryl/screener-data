'use strict';
// W17 step 7: cash flow, balance sheet, share count and the ratios on them. Reads no store and writes only to a temporary folder.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { MIN_BASE_QUARTER_SHARE, MAX_YEAR_AGE_DAYS, cashBalanceRow, revenueGrowth3 } = require('../lib/official-cash-balance.js');
const { build, main, printedInFacts, readRounding } = require('../scripts/official-cash-balance.js');
const board = require('../scripts/write-rule40-export.js');

let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (error) { failed++; console.error('FAIL ' + name + '\n  ' + error.message.split('\n').slice(0, 8).join('\n  ')); } };

const CIK = '0000000001', END = '2026-09-30', START = '2025-10-01', Q = '0000000001-26-000003', K = '0000000001-26-000001', OLD = '0000000001-25-000001';
const flow = (value, more) => ({ value, unit: 'USD', start: START, end: END, accn: Q, form: '10-Q', filed: '2026-11-01', derivation: 'sum-of-four-quarters', ...more });
const day = (value) => ({ value, unit: 'USD', end: END, accn: Q, form: '10-Q', filed: '2026-11-01', derivation: 'reported-date' });
const year = (n, value, accn) => ({ end: `${n}-12-31`, revenue: { value, unit: 'USD', concept: 'Revenues', start: `${n}-01-01`, end: `${n}-12-31`, accn }, operatingCashFlow: { value: 200 }, freeCashFlow: { value: 100 } });
const parts = () => ({
  view: { ticker: 'AAA', cik: CIK, name: 'A Inc.', currency: 'USD', start: '2026-07-01', end: END, newestFiled: '2026-11-01', newestUrl: 'https://www.sec.gov/x',
    revenue: { value: 300, unit: 'USD' }, revenueYearBefore: { value: 240, unit: 'USD' }, twelveMonths: { start: START, end: END, revenue: { value: 1000, unit: 'USD' } } },
  record: { cik: CIK, status: 'ok', sic: '7372', currency: 'USD', newest: { end: END }, quarters: [{ end: END }],
    derived: { ttm: { operatingCashFlow: flow(260), capex: flow(40), freeCashFlow: flow(200, { accns: [Q] }) } },
    balance: [{ end: END, cash: day(50), shortTermInvestments: { value: null, reason: 'not-on-statement' }, totalDebt: day(70), assets: day(900), currentAssets: day(300), currentLiabilities: day(200), liabilities: day(500), equity: day(400) }],
    years: [year(2025, 800, K), year(2024, 700, K), year(2023, 600, K), year(2022, 500, OLD)] },
  listing: { ticker: 'AAA', cik: CIK, asOf: '2026-10-20', form: '10-Q', filed: '2026-11-01', accn: Q, value: 1000, reason: null, classes: [{ class: '', title: 'Common', value: 100, symbols: ['AAA'] }] },
  size: { value: 1000 }, held: false, printedIn: (_c, start) => ({ '2024-01-01': 700, '2023-01-01': 600 })[start] ?? null, asOf: '2026-12-19',
});
const rowOf = (change) => { const p = parts(); change?.(p); return cashBalanceRow(p); };
const reason = (cell, code) => { assert.equal(cell.value === undefined ? cell.count : cell.value, null); assert.equal(cell.reason, code); };

test('the healthy firm: every figure, and the parts add up', () => {
  const { row } = rowOf();
  assert.equal(row.cash.operatingCashFlowTtm.value - row.cash.investmentsTtm.value, row.cash.freeCashFlowTtm.value);
  assert.equal(row.cash.investmentsTtm.value, 60);
  assert.equal(row.cash.mainCapexRowTtm.value, 40);
  assert.equal(row.margins.freeCashFlow.value, 20);
  assert.deepEqual([row.ruleOf40.value, row.ruleOf40.growth], [45, 25]);
  assert.equal(row.revenueGrowth3y.value, 17);
  assert.deepEqual([row.shares.count, row.shares.everyClassPriced], [100, true]);
  reason(row.balance.shortTermInvestments, 'not-on-statement');
  assert.equal('exact' in row.margins.freeCashFlow, false);
});
test('bounds are those of the Rule of 40 board', () => {
  assert.equal(MIN_BASE_QUARTER_SHARE, board.MIN_BASE_QUARTER_SHARE);
  assert.equal(MAX_YEAR_AGE_DAYS, board.MAX_FISCAL_AGE_DAYS);
});
test('margin and Rule of 40 need the same first and last day', () => {
  const { row } = rowOf((p) => { p.view.twelveMonths.start = '2025-09-28'; });
  reason(row.margins.freeCashFlow, 'periods-differ');
  reason(row.ruleOf40, 'margin:periods-differ');
});
test('a twelve-month figure of an older report or of another length is empty', () => {
  reason(rowOf((p) => { p.record.derived.ttm.operatingCashFlow.end = '2026-06-30'; }).row.cash.operatingCashFlowTtm, 'not-the-newest-period');
  reason(rowOf((p) => { p.record.derived.ttm.capex.start = '2026-01-01'; }).row.cash.mainCapexRowTtm, 'not-twelve-months');
});
test('no free cash flow without the operating cash flow', () => {
  const { row } = rowOf((p) => { p.record.derived.ttm.operatingCashFlow = { value: null, reason: 'x' }; });
  reason(row.cash.freeCashFlowTtm, 'operating-cash-flow-empty');
  reason(row.cash.investmentsTtm, 'operating-cash-flow-empty');
});
test('margins that say nothing are empty', () => {
  reason(rowOf((p) => { p.view.twelveMonths.revenue.value = 150; }).row.margins.freeCashFlow, 'free-cash-flow-above-revenue');
  reason(rowOf((p) => { p.record.derived.ttm.freeCashFlow.value = -2500; for (const y of p.record.years) y.freeCashFlow.value = -1; }).row.margins.freeCashFlow, 'margin-beyond-200-percent');
  reason(rowOf((p) => { p.record.derived.ttm.freeCashFlow.value = -10; }).row.margins.freeCashFlow, 'sign-differs-from-the-newest-year');
  reason(rowOf((p) => { p.view.twelveMonths.revenue = { value: null, reason: 'a-quarter-is-empty' }; }).row.margins.freeCashFlow, 'revenue:a-quarter-is-empty');
});
test('Rule of 40: financials, real estate, missing code and a tiny base quarter are empty', () => {
  for (const sic of ['6021', '6798', '6000']) reason(rowOf((p) => { p.record.sic = sic; }).row.ruleOf40, 'not-meant-for-financials-and-real-estate');
  assert.equal(rowOf((p) => { p.record.sic = '5990'; }).row.ruleOf40.value, 45);
  reason(rowOf((p) => { p.record.sic = null; }).row.ruleOf40, 'industry-code-missing');
  reason(rowOf((p) => { p.view.revenueYearBefore.value = 62; }).row.ruleOf40, 'quarter-a-year-before-too-small');
});
test('three years: a changed basis, no common year, a gap and an old year are empty', () => {
  const p = parts(), g = (years, printed = p.printedIn, asOf = p.asOf) => revenueGrowth3(years, printed, asOf);
  reason(g(p.record.years, (_c, s) => (s === '2024-01-01' ? 720 : 600)), 'basis-changed-between-filings');
  assert.equal(g(p.record.years, (_c, s) => (s === '2024-01-01' ? 703 : 600)).value, 17);
  reason(g(p.record.years, () => null), 'no-year-in-common-to-prove-the-basis');
  reason(g([year(2025, 800, K), year(2024, 700, K), year(2023, 600, K), year(2021, 500, OLD)]), 'years-do-not-lie-three-years-apart');
  reason(g(p.record.years, p.printedIn, '2027-07-10'), 'newest-year-too-old');
  reason(g(p.record.years.slice(0, 3)), 'fewer-than-four-years');
  reason(g([]), 'no-annual-report');
  reason(g([{ revenue: { value: null, reason: 'not-on-statement' } }, ...p.record.years.slice(1)]), 'newest-year:not-on-statement');
  assert.equal(g([year(2025, 800, K), year(2024, 700, K), year(2023, 600, K), year(2022, 500, K)], () => null).value, 17);
});
test('shares: a doubt about the count empties it, a class without a listing does not', () => {
  const shares = (more, size = { value: null, reason: 'new-shares-after-count' }) => rowOf((p) => { Object.assign(p.listing, more); p.size = size; }).row.shares;
  const unlisted = shares({ value: null, reason: 'class-not-listed', classes: [{ class: 'A', value: 60, symbols: ['AAA'] }, { class: 'B', value: 40, symbols: [] }] });
  assert.deepEqual([unlisted.count, unlisted.everyClassPriced, unlisted.whyNotPriced], [100, false, 'class-not-listed']);
  for (const why of ['corporate-action-after-count:split-in-8-K', 'class-missing-on-cover', 'other-classes-not-excluded', 'count-contradicts-balance-sheet', 'a-new-reason']) reason(shares({ value: null, reason: why }), why);
  const later = shares({});
  assert.deepEqual([later.count, later.everyClassPriced, later.whyNotPriced], [100, false, 'new-shares-after-count']);
  reason(shares({}, { value: 900 }), 'share-reports-disagree-on-the-count');
  reason(shares({ classes: [{ class: 'A', value: 0 }] }, { value: 1000 }), 'class-without-a-count');
  reason(shares({ cik: '0000000002' }), 'share-report-names-another-firm');
  reason(rowOf((p) => { p.listing = undefined; }).row.shares, 'not-in-the-share-report');
});
test('debt of a held firm is empty, the rest of its balance sheet stays', () => {
  const { row } = rowOf((p) => { p.held = true; });
  reason(row.balance.totalDebt, 'financing-row-not-counted');
  assert.equal(row.balance.assets.value, 900);
});
test('net debt: borrowings minus cash and securities of the same day, and empty when a part is unknown', () => {
  const net = (change) => rowOf(change).row.netDebt, st = (p) => p.record.balance[0];
  assert.deepEqual([net((p) => { st(p).shortTermInvestments = day(30); }).value, net((p) => { st(p).shortTermInvestments = day(30); }).end], [-10, END]);
  const without = net();
  assert.deepEqual([without.value, without.shortTermInvestments], [20, 'none-on-the-statement']);
  reason(net((p) => { st(p).shortTermInvestments = { value: null, reason: 'several-rows-of-this-name' }; }), 'shortTermInvestments:several-rows-of-this-name');
  reason(net((p) => { st(p).totalDebt = { value: null, reason: 'no-debt-on-statement' }; }), 'totalDebt:no-debt-on-statement');
  reason(net((p) => { st(p).cash = { value: null, reason: 'not-on-statement' }; }), 'cash:not-on-statement');
  reason(net((p) => { p.held = true; }), 'totalDebt:financing-row-not-counted');
});
test('a balance sheet of another day is not used', () => reason(rowOf((p) => { p.record.balance[0].end = '2026-06-30'; }).row.balance.cash, 'no-balance-sheet-of-this-day'));
test('another firm, period or currency gives no row', () => {
  assert.equal(rowOf((p) => { p.record = undefined; }).without, 'not-in-the-statement-store');
  assert.equal(rowOf((p) => { p.record.cik = '0000000002'; }).without, 'statement-store-names-another-firm');
  assert.equal(rowOf((p) => { p.record.newest.end = '2026-06-30'; }).without, 'another-newest-period');
  assert.equal(rowOf((p) => { p.view.currency = 'CAD'; }).without, 'another-currency');
  assert.equal(rowOf((p) => { p.record.status = 'x'; }).without, 'statements-not-read');
  reason(rowOf((p) => { p.record.balance[0].cash.unit = 'CAD'; }).row.balance.cash, 'several-currencies');
});
test('an empty cell without a reason and a figure that is no number stop the run', () => {
  assert.throws(() => rowOf((p) => { p.record.balance[0].cash = { value: null }; }), /without a reason/);
  assert.throws(() => rowOf((p) => { p.record.balance[0].cash.value = '50'; }), /no finite number/);
});
test('companyfacts: two amounts of one filing for one period prove nothing', () => {
  const r = (val, accn = OLD) => ({ accn, start: '2024-01-01', end: '2024-12-31', val }), facts = (...rows) => ({ facts: { 'us-gaap': { Revenues: { units: { USD: rows } } } } }), cell = { concept: 'Revenues', unit: 'USD', accn: OLD };
  assert.equal(printedInFacts(facts(r(700), r(700), r(1, K)))(cell, '2024-01-01', '2024-12-31'), 700);
  assert.equal(printedInFacts(facts(r(700), r(701)))(cell, '2024-01-01', '2024-12-31'), null);
  assert.equal(printedInFacts(null)(cell, '2024-01-01', '2024-12-31'), null);
});

const view = (rows) => ({ schema: 'sec-official-view/v1', asOf: '2026-12-19', rows });
const input = () => { const p = parts(); return { view: view([p.view]), records: new Map([[CIK, p.record]]), rounding: new Map(), shares: [p.listing], size: [{ ticker: 'AAA', evidence: { marketCap: p.size } }], held: {}, factsOf: () => null, asOf: '2026-12-19', generatedAt: 'x' }; };
test('the file accounts for every firm of the list', () => {
  const i = input(); i.view.rows.push({ ...parts().view, ticker: 'BBB', cik: '0000000009' });
  const { file } = build(i);
  assert.deepEqual([file.counts.listed, file.counts.rows, file.without], [2, 1, [{ ticker: 'BBB', reason: 'not-in-the-statement-store' }]]);
});
test('the rounding list empties free cash flow, and one of another run stops', () => {
  const head = 'ticker,line,kind,end,change,amount,why,uncertaintyOld,uncertaintyNew\n', i = input();
  i.rounding = readRounding(head + `AAA,capex,twelve-months,${END},emptied,40,too-rough,,`);
  const { row } = { row: build(i).file.rows[0] };
  assert.match(row.cash.freeCashFlowTtm.reason, /^rounding:/);
  assert.match(row.ruleOf40.reason, /^margin:rounding:/);
  i.rounding = readRounding(head + `AAA,capex,twelve-months,${END},emptied,41,too-rough,,`);
  assert.throws(() => build(i), /does not fit/);
  assert.throws(() => readRounding(head + 'AAA,capex'), /cannot be read/);
});
test('a list of another day, schema or without twelve months stops', () => {
  const bad = (change) => { const i = input(); change(i); return () => build(i); };
  assert.throws(bad((i) => { i.view.asOf = '2026-12-18'; }), /not of/);
  assert.throws(bad((i) => { i.view.schema = 'x'; }), /unknown schema/);
  assert.throws(bad((i) => { delete i.view.rows[0].twelveMonths; }), /twelveMonths/);
  assert.throws(bad((i) => { i.shares.push(i.shares[0]); }), /twice/);
});
test('command line: writes the file, and writes nothing when an input is broken', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cash-balance-')), i = input(), at = (n) => path.join(dir, n), log = console.log, err = console.error;
  for (const n of ['st', 'ro', 'sh', 'si', 'fa']) fs.mkdirSync(at(n));
  fs.writeFileSync(at('view.json'), JSON.stringify(i.view)); fs.writeFileSync(at('st/report.json'), JSON.stringify({ asOf: '2026-12-19' }));
  fs.writeFileSync(at('st/statements.ndjson.gz'), zlib.gzipSync(JSON.stringify(parts().record) + '\n'));
  fs.writeFileSync(at('ro/changes.csv'), 'ticker,line,kind,end,change,amount,why\n'); fs.writeFileSync(at('sh/listings.json'), JSON.stringify(i.shares)); fs.writeFileSync(at('si/listings.json'), JSON.stringify(i.size));
  const args = (asOf) => ['--view', at('view.json'), '--statements', at('st'), '--rounding', at('ro'), '--shares', at('sh'), '--size', at('si'), '--facts', at('fa'), '--as-of', asOf, '--out', at('out/x.json')];
  console.log = console.error = () => {};
  try {
    assert.equal(main(args('2026-12-20')), 1); assert.equal(fs.existsSync(at('out/x.json')), false);
    fs.writeFileSync(at('st/report.json'), JSON.stringify({ asOf: '2026-12-18' })); assert.equal(main(args('2026-12-19')), 1); assert.equal(fs.existsSync(at('out/x.json')), false);
    fs.writeFileSync(at('st/report.json'), JSON.stringify({ asOf: '2026-12-19' })); assert.equal(main(args('2026-12-19')), 0); assert.equal(JSON.parse(fs.readFileSync(at('out/x.json'), 'utf8')).rows.length, 1);
    assert.equal(main(['--view']), 2); assert.equal(main([]), 2);
  } finally { console.log = log; console.error = err; fs.rmSync(dir, { recursive: true, force: true }); }
});

const OWN = ['lib/official-cash-balance.js', 'lib/official-dividends.js', 'scripts/official-cash-balance.js', 'tests/official-cash-balance.test.js', 'tests/official-dividends.test.js', 'tests/official-parts.test.js', 'tests/sec-official-shadow.test.js', 'tests/filed-precision.test.js'];
const usersOf = (files) => [...files].filter(([f, src]) => !OWN.includes(f) && /official-(?:cash-balance|dividends)/.test(src)).map(([f]) => f);
test('nothing in scoring, export or the daily run uses this shadow', () => {
  const root = path.join(__dirname, '..'), ls = require('node:child_process').spawnSync('git', ['ls-files', '-z', '--', '*.js', '*.mjs', '*.cjs', '*.ts', '*.tsx', '*.py', '*.yml', '*.yaml', '*.ps1', '*.sh', 'package.json'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  assert.equal(ls.status, 0);
  const files = new Map(ls.stdout.split('\0').filter((f) => f && fs.existsSync(path.join(root, f))).map((f) => [f, fs.readFileSync(path.join(root, f), 'utf8')]));
  for (const f of ['src/scoring/run-screener.js', 'pull-yahoo.js', '.github/workflows/daily-pull.yml']) assert.ok(files.has(f), f);
  assert.deepEqual(usersOf(files), []);
  assert.deepEqual(usersOf(new Map([['src/a.js', "require('../lib/official-dividends.js')"], ['.github/workflows/b.yml', 'run: node scripts/official-cash-balance.js']])), ['src/a.js', '.github/workflows/b.yml']);
});
test('the row carries the dividend block, and a firm without companyfacts has none', () => {
  const { row } = rowOf();
  for (const k of ['declaredTtm', 'paidTtm', 'specialTtm', 'regularTtm']) reason(row.dividends[k], 'no-companyfacts');
});

console.log(`official-cash-balance: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
