'use strict';
// W17 step 7: cash flow, balance sheet, share count and the ratios on them. Reads no store and writes only to a temporary folder.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { MIN_BASE_QUARTER_SHARE, MAX_YEAR_AGE_DAYS, MOST_DAYS_APART, MAX_COUNT_DAY_GAP, cashBalanceRow, revenueGrowth3 } = require('../lib/official-cash-balance.js');
const { build, main, printedInFacts, printedReader, readRounding } = require('../scripts/official-cash-balance.js');
const board = require('../scripts/write-rule40-export.js');

let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (error) { failed++; console.error('FAIL ' + name + '\n  ' + error.message.split('\n').slice(0, 8).join('\n  ')); } };

const CIK = '0000000001', END = '2026-09-30', START = '2025-10-01', Q = '0000000001-26-000003', K = '0000000001-26-000001', OLD = '0000000001-25-000001';
const flow = (value, more) => ({ value, unit: 'USD', start: START, end: END, accn: Q, form: '10-Q', filed: '2026-11-01', derivation: 'sum-of-four-quarters', ...more });
const day = (value, concept = 'x') => ({ value, concept, unit: 'USD', end: END, accn: Q, form: '10-Q', filed: '2026-11-01', derivation: 'reported-date' });
const year = (n, value, accn) => ({ end: `${n}-12-31`, revenue: { value, unit: 'USD', concept: 'Revenues', start: `${n}-01-01`, end: `${n}-12-31`, accn }, operatingCashFlow: { value: 200 }, freeCashFlow: { value: 100 } });
/** The printed sheet of the healthy firm: assets 900, of these 300 current; cash 50, a loan of 70. */
const printRow = ([concept, label, value]) => ({ concept, label, values: { '202609|0': value } });
const above = (...more) => [['us-gaap:Cash', 'Cash', 50], ...more, ['us-gaap:OtherAssetsCurrent', 'Other current assets', 250 - more.reduce((a, r) => a + r[2], 0)], ['us-gaap:AssetsCurrent', 'Total current assets', 300], ['us-gaap:Assets', 'Total assets', 900]];
const below = (...more) => [['us-gaap:AccountsPayableCurrent', 'Accounts payable', 130], ['us-gaap:LongTermDebt', 'Long-term debt', 70], ...more, ['us-gaap:StockholdersEquity', 'Total equity', 400], ['us-gaap:LiabilitiesAndStockholdersEquity', 'Total', 900]];
const printed = (assets = above(), liabilities = below()) => [{ kind: 'balance', tol: 0.5, rows: [...assets, ...liabilities].map(printRow) }];
const parts = () => ({
  view: { ticker: 'AAA', cik: CIK, name: 'A Inc.', currency: 'USD', start: '2026-07-01', end: END, startYearBefore: '2025-07-01', endYearBefore: '2025-09-30', newestFiled: '2026-11-01', newestUrl: 'https://www.sec.gov/x',
    revenue: { value: 300, unit: 'USD' }, revenueYearBefore: { value: 240, unit: 'USD' }, twelveMonths: { start: START, end: END, revenue: { value: 1000, unit: 'USD' }, netIncomeHoldsSoldBusiness: { newestQuarter: false, twelveMonths: false } } },
  record: { cik: CIK, status: 'ok', sic: '7372', currency: 'USD', newest: { end: END }, quarters: [{ end: END }],
    derived: { ttm: { operatingCashFlow: flow(260), capex: flow(40), freeCashFlow: flow(200, { accns: [Q] }) } },
    balance: [{ end: END, cash: day(50, 'Cash'), shortTermInvestments: { value: null, reason: 'not-on-statement' }, totalDebt: day(70, 'LongTermDebt'), assets: day(900), currentAssets: day(300), currentLiabilities: day(200), liabilities: day(500), equity: day(400) }],
    years: [year(2025, 800, K), year(2024, 700, K), year(2023, 600, K), year(2022, 500, OLD)] },
  listing: { ticker: 'AAA', cik: CIK, asOf: '2026-10-20', form: '10-Q', filed: '2026-11-01', accn: Q, value: 1000, reason: null, classes: [{ class: '', title: 'Common', value: 100, symbols: ['AAA'] }] },
  size: { value: 1000 }, printed: printed(), printedIn: (_c, start) => ({ '2024-01-01': 700, '2023-01-01': 600 })[start] ?? null, asOf: '2026-12-19',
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
test('twelve months are 52 or 53 weeks, and free cash flow covers the same days as operating cash flow', () => {
  const from = (start, line = 'operatingCashFlow') => rowOf((p) => { p.record.derived.ttm[line].start = start; }).row.cash;
  for (const start of ['2025-10-20', '2025-09-10']) reason(from(start).operatingCashFlowTtm, 'not-twelve-months');
  for (const start of ['2025-10-05', '2025-09-24']) assert.equal(from(start).operatingCashFlowTtm.value, 260);
  reason(from('2025-09-28', 'freeCashFlow').freeCashFlowTtm, 'periods-differ'); reason(from('2025-09-28', 'freeCashFlow').investmentsTtm, 'periods-differ');
});
test('two currencies and figures of zero or below give no ratio', () => {
  const cad = (cell) => { cell.unit = 'CAD'; };
  reason(rowOf((p) => cad(p.view.twelveMonths.revenue)).row.margins.freeCashFlow, 'several-currencies');
  for (const value of [0, -5]) reason(rowOf((p) => { p.view.twelveMonths.revenue.value = value; }).row.margins.freeCashFlow, 'revenue-not-positive');
  reason(rowOf((p) => cad(p.view.revenueYearBefore)).row.ruleOf40, 'several-currencies');
  for (const value of [0, -5]) reason(rowOf((p) => { p.view.revenueYearBefore.value = value; }).row.ruleOf40, 'growth-not-in-the-official-list');
  reason(rowOf((p) => cad(p.record.years[3].revenue)).row.revenueGrowth3y, 'several-currencies');
  for (const i of [0, 3]) reason(rowOf((p) => { p.record.years[i].revenue.value = 0; }).row.revenueGrowth3y, 'revenue-not-positive');
});
test('Rule of 40 adds the exact parts and compares only quarters of the same length', () => {
  // 12.44 + 25.44 = 37.88: the rounded parts would give 37.8.
  const { ruleOf40 } = rowOf((p) => { p.record.derived.ttm.freeCashFlow.value = 124.4; p.view.revenue.value = 301.056; }).row;
  assert.deepEqual([ruleOf40.value, ruleOf40.growth], [37.9, 25.4]);
  assert.equal(MOST_DAYS_APART, 3);
  const before = (start) => rowOf((p) => { p.view.startYearBefore = start; }).row.ruleOf40;
  assert.equal(before('2025-07-04').value, 45); assert.equal(before('2025-06-28').value, 45);
  for (const start of ['2025-07-05', '2025-06-27', undefined]) reason(before(start), 'quarters-of-different-length');
});
test('margin and Rule of 40 carry the sold-business mark of the list, and an unknown one is no "no"', () => {
  const mark = { newestQuarter: false, twelveMonths: true }, of = (m) => { const { row } = rowOf((p) => { p.view.twelveMonths.netIncomeHoldsSoldBusiness = m; }); return [row.margins.freeCashFlow.netIncomeHoldsSoldBusiness, row.ruleOf40.netIncomeHoldsSoldBusiness]; };
  assert.deepEqual(of(mark), [mark, mark]); assert.deepEqual(of(undefined), [null, null]);
});
test('no free cash flow without the operating cash flow', () => {
  const { row } = rowOf((p) => { p.record.derived.ttm.operatingCashFlow = { value: null, reason: 'x' }; });
  reason(row.cash.freeCashFlowTtm, 'operating-cash-flow-empty');
  reason(row.cash.investmentsTtm, 'operating-cash-flow-empty');
});
test('margins that say nothing are empty', () => {
  reason(rowOf((p) => { p.view.twelveMonths.revenue.value = 150; }).row.margins.freeCashFlow, 'free-cash-flow-above-revenue');
  reason(rowOf((p) => { p.record.derived.ttm.freeCashFlow.value = -2500; for (const y of p.record.years) y.freeCashFlow.value = -1; }).row.margins.freeCashFlow, 'margin-beyond-200-percent');
  reason(rowOf((p) => { p.record.derived.ttm.freeCashFlow.value = -2010; for (const y of p.record.years) y.freeCashFlow.value = -1; }).row.margins.freeCashFlow, 'margin-beyond-200-percent');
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
  reason(g(p.record.years, (_c, s) => (s === '2024-01-01' ? 709 : 600)), 'basis-changed-between-filings');
  assert.equal(g(p.record.years, (_c, s) => (s === '2024-01-01' ? 703 : 600)).value, 17);
  reason(g(p.record.years, () => null), 'no-year-in-common-to-prove-the-basis');
  reason(g([year(2025, 800, K), year(2024, 700, K), year(2023, 600, K), year(2021, 500, OLD)]), 'years-do-not-lie-three-years-apart');
  const moved = year(2022, 500, OLD); moved.revenue.end = '2022-11-15'; reason(g([...p.record.years.slice(0, 3), moved]), 'years-do-not-lie-three-years-apart');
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
  for (const why of ['price-too-old', 'listing-of-class-unclear']) assert.deepEqual([shares({ value: null, reason: why }).count, shares({ value: null, reason: why }).whyNotPriced], [100, why]);
  for (const why of ['corporate-action-after-count:split-in-8-K', 'class-missing-on-cover', 'other-classes-not-excluded', 'count-contradicts-balance-sheet', 'a-new-reason']) reason(shares({ value: null, reason: why }), why);
  const later = shares({});
  assert.deepEqual([later.count, later.everyClassPriced, later.whyNotPriced], [100, false, 'new-shares-after-count']);
  for (const value of [900, 995]) reason(shares({}, { value }), 'share-reports-disagree-on-the-count');
  assert.equal(shares({}, { value: 1000.5 }).count, 100);
  reason(shares({ classes: [{ class: 'A', value: 0 }] }, { value: 1000 }), 'class-without-a-count');
  reason(shares({ cik: '0000000002' }), 'share-report-names-another-firm');
  reason(rowOf((p) => { p.listing = undefined; }).row.shares, 'not-in-the-share-report');
});
const debtRow = (label, value = 10) => (p) => { p.printed = printed(above(), below(['x:Row', label, value])); };
test('a financing row outside total debt empties it and is named, the rest of the balance sheet stays', () => {
  const { row } = rowOf(debtRow('Bank acceptance payable'));
  reason(row.balance.totalDebt, 'financing-row-not-counted'); reason(row.netDebt, 'totalDebt:financing-row-not-counted');
  assert.deepEqual([row.balance.totalDebt.rows, row.netDebt.rows], Array(2).fill([{ label: 'Bank acceptance payable', concept: 'x:Row', value: 10 }]));
  assert.equal(row.balance.assets.value, 900);
  // A total that is empty already keeps its own reason.
  reason(rowOf((p) => { debtRow('Bank acceptance payable')(p); p.record.balance[0].totalDebt = { value: null, reason: 'only-long-term-debt-on-statement' }; }).row.balance.totalDebt, 'only-long-term-debt-on-statement');
});
test('without the printed sheet, or when it does not give the total debt, nothing is claimed', () => {
  for (const none of [null, [], [{ kind: 'balance', rows: [] }]]) {
    const { row } = rowOf((p) => { p.printed = none; });
    for (const c of [row.balance.totalDebt, row.balance.shortTermInvestments]) reason(c, 'printed-sheet-not-read');
    reason(row.netDebt, 'totalDebt:printed-sheet-not-read');
    assert.equal(row.balance.cash.value, 50);
  }
  reason(rowOf((p) => { p.record.balance[0].totalDebt.value = 75; }).row.balance.totalDebt, 'printed-rows-do-not-give-the-total');
  const old = rowOf((p) => { p.printed = null; p.record.balance[0].totalDebt = { value: null, reason: 'no-debt-on-statement' }; p.record.balance[0].shortTermInvestments = { value: null, reason: 'several-rows-of-this-name' }; }).row.balance;
  reason(old.totalDebt, 'no-debt-on-statement'); reason(old.shortTermInvestments, 'several-rows-of-this-name');
});
test('securities the record did not count empty net debt, also where the sheet does not say their term', () => {
  const { row } = rowOf((p) => { p.printed = printed(above(['x:Row', 'Investments', 30])); });
  reason(row.balance.shortTermInvestments, 'securities-row-not-counted'); reason(row.netDebt, 'shortTermInvestments:securities-row-not-counted');
  assert.deepEqual(row.netDebt.rows, [{ label: 'Investments', concept: 'x:Row', value: 30 }]);
  assert.equal(row.balance.totalDebt.value, 70);
  const landlord = rowOf((p) => { p.printed = printed([['us-gaap:Cash', 'Cash', 50], ['x:Row', 'Available-for-sale securities', 30], ['us-gaap:Assets', 'Total assets', 900]]); }).row;
  reason(landlord.netDebt, 'shortTermInvestments:securities-row-of-unknown-term');
  // Securities the record did count are not looked for again.
  assert.equal(rowOf((p) => { p.printed = printed(above(['x:Row', 'Investments', 30])); p.record.balance[0].shortTermInvestments = day(30, 'x:Row'); }).row.netDebt.value, -10);
});
test('cash printed only together with restricted cash has its own reason', () => {
  const without = (label) => rowOf((p) => { const rows = above(); rows[0] = ['x:Cash', label, 50]; p.printed = printed(rows); p.record.balance[0].cash = { value: null, reason: 'not-on-statement' }; }).row;
  reason(without('Cash, cash equivalents and restricted cash').balance.cash, 'cash-together-with-restricted-cash');
  reason(without('Cash, cash equivalents and restricted cash').netDebt, 'cash:cash-together-with-restricted-cash');
  reason(without('Cash and due from banks').balance.cash, 'cash-row-not-understood');
  reason(without('Receivables').balance.cash, 'not-on-statement');
});
test('finance leases and redeemable claims are named beside net debt and never added', () => {
  const lease = (value, cash = 50) => rowOf((p) => { p.printed = printed(above(), below(['us-gaap:FinanceLeaseLiabilityCurrent', 'Finance leases, current', value - 1], ['x:L', 'Finance lease liabilities, noncurrent', 1])); p.record.balance[0].cash.value = cash; }).row.netDebt;
  assert.deepEqual([lease(30).value, lease(30).financeLeasesNotCounted.value, lease(30).financeLeasesNotCounted.rows.length], [20, 30, 2]);
  assert.equal(lease(29, 100).value, -30); assert.equal(lease(30, 100).value, -30);
  reason(lease(31, 100), 'finance-leases-turn-the-sign');
  assert.equal(lease(31, 100).rows.length, 2);
  const claim = rowOf((p) => { p.printed = printed(above(), below(['x:R', 'Redeemable noncontrolling interests', 25])); }).row.netDebt;
  assert.deepEqual([claim.value, claim.redeemableNotCounted], [20, { value: 25, rows: [{ label: 'Redeemable noncontrolling interests', concept: 'x:R', value: 25 }] }]);
  for (const k of ['financeLeasesNotCounted', 'redeemableNotCounted']) assert.equal(k in rowOf().row.netDebt, false);
});
test('securities beside counted ones empty both figures (Nvidia)', () => {
  const { row } = rowOf((p) => { p.printed = printed(above(['us-gaap:DebtSecuritiesCurrent', 'Marketable debt securities', 30], ['us-gaap:EquitySecuritiesFvNi', 'Marketable equity securities', 44])); p.record.balance[0].shortTermInvestments = day(30, 'DebtSecuritiesCurrent'); });
  reason(row.balance.shortTermInvestments, 'securities-row-not-counted'); reason(row.netDebt, 'shortTermInvestments:securities-row-not-counted');
  assert.deepEqual(row.netDebt.rows.map((r) => r.value), [44]);
});
test('deposits of a bank empty net debt whatever the industry code', () => {
  const { row } = rowOf((p) => { p.record.sic = '7389'; p.printed = printed(above(), below(['us-gaap:DepositLiabilityCurrent', 'Short-term deposits', 61])); });
  reason(row.netDebt, 'bank-deposits-on-the-sheet');
  assert.deepEqual([row.netDebt.rows[0].value, row.balance.totalDebt.value], [61, 70]);
});
test('counted rows that no word shows to be debt empty it (Innodata)', () => {
  const own = (concept) => rowOf((p) => { p.printed = printed(above(), below().map((r) => (r[2] === 70 ? [concept, 'Long-term obligations, net of current portion', 70] : r))); p.record.balance[0].totalDebt = day(70, concept.replace('us-gaap:', '')); }).row;
  reason(own('inod:NoncurrentPortionOfLongTermObligations').balance.totalDebt, 'debt-row-not-understood');
  assert.equal(own('inod:NoncurrentPortionOfLongTermObligations').netDebt.rows.length, 1);
  assert.equal(own('lkq:LongTermDebtandCapitalLeaseObligations').balance.totalDebt.value, 70); assert.equal(own('us-gaap:LongTermDebt').balance.totalDebt.value, 70);
  // Other liabilities are not debt by their concept (HNI); every other concept of the taxonomy is left to the store.
  reason(own('us-gaap:OtherLiabilitiesNoncurrent').balance.totalDebt, 'debt-row-not-understood'); assert.equal(own('us-gaap:CommercialPaper').balance.totalDebt.value, 70);
});
test('no debt on the statement is untrue where a financing row stands there', () => {
  const none = (...rows) => rowOf((p) => { p.printed = printed(above(), [below()[0], ...rows, ...below().slice(2)]); p.record.balance[0].totalDebt = { value: null, reason: 'no-debt-on-statement' }; }).row.balance.totalDebt;
  reason(none(['x:Row', 'Vendor financing arrangements, current', 2]), 'financing-row-not-counted'); reason(none(), 'no-debt-on-statement');
});
test('cash that only parts of the firm print, or a row that names restricted cash too, has the true reason', () => {
  const cash = (rows, why = 'not-on-statement') => rowOf((p) => { p.printed = printed([...rows, ...above().slice(1)]); p.printed[0].rows.push({ concept: 'us-gaap:Cash', label: 'Cash and equivalents', values: { '202609|0': null } }); p.record.balance[0].cash = { value: null, reason: why }; }).row.balance.cash;
  reason(cash([]), 'printed-only-for-parts-of-the-firm');
  const both = ['x:Cash', 'Cash, cash equivalents and restricted cash', 50];
  reason(cash([both], 'label-names-another-line'), 'cash-together-with-restricted-cash'); reason(cash([['x:Cash', 'Cash and cash investments', 50]], 'label-names-another-line'), 'label-names-another-line');
});
test('a cover count that still holds treasury shares is empty (Accenture)', () => {
  const count = (average, { held = '81 and 72,927,807', tagged, flow = '2026-07-01' } = {}) => rowOf((p) => {
    p.listing.classes[0].value = 671264970; p.printed = printed(above(), below(['us-gaap:TreasuryStockValue', `Treasury shares, at cost: Ordinary, 40,000 shares; Class A ordinary, ${held} shares`, -157]));
    const units = (val, start) => ({ units: { shares: [{ start, end: END, val, filed: '2026-11-01' }] } });
    p.facts = { facts: { 'us-gaap': { WeightedAverageNumberOfSharesOutstandingBasic: units(average, flow), ...(tagged && { TreasuryStockCommonShares: units(tagged) }) } } };
  }).row.shares;
  reason(count(592344649, { held: '81,048,224 and 72,927,807' }), 'count-holds-treasury-shares');
  reason(count(592344649, { tagged: 81048224 }), 'count-holds-treasury-shares');
  // The gap has another cause, is small, or the average is that of a longer period.
  assert.equal(count(592344649).count, 671264970); assert.equal(count(592344649, { tagged: 40000000 }).count, 671264970);
  assert.equal(count(620000000, { tagged: 51264970 }).count, 671264970); assert.equal(count(592344649, { tagged: 81048224, flow: '2026-01-01' }).count, 671264970);
});
test('units of a partnership beside shares are no shares, units alone are the capital', () => {
  const cover = (...classes) => rowOf((p) => { Object.assign(p.listing, { value: null, reason: 'class-not-listed', classes: classes.map(([name, value]) => ({ class: `ClassOfStock=${name};`, value, symbols: [] })) }); }).row.shares;
  reason(cover(['CommonClassA', 348350731], ['PartnershipsExchangeableUnits', 102926279]), 'count-holds-partnership-units');
  assert.equal(cover(['CommonUnits', 60], ['ClassBUnits', 41]).count, 101); assert.equal(cover(['CommonClassA', 60], ['UnitedClass', 41]).count, 101);
});
test('net debt is empty for banks, brokers and insurers and stays for real estate', () => {
  const net = (sic) => rowOf((p) => { p.record.sic = sic; }).row.netDebt;
  for (const sic of ['6000', '6022', '6211', '6411', '6499']) reason(net(sic), 'not-meant-for-banks-brokers-and-insurers');
  for (const sic of ['5999', '6500', '6798', '100']) assert.equal(net(sic).value, 20, sic);
  for (const sic of [null, '', 'x']) reason(net(sic), 'industry-code-missing');
});
test('net debt: borrowings minus cash and securities of the same day, and empty when a part is unknown', () => {
  const net = (change) => rowOf(change).row.netDebt, st = (p) => p.record.balance[0];
  assert.deepEqual([net((p) => { st(p).shortTermInvestments = day(30); }).value, net((p) => { st(p).shortTermInvestments = day(30); }).end], [-10, END]);
  const without = net();
  assert.deepEqual([without.value, without.shortTermInvestments], [20, 'none-on-the-statement']);
  reason(net((p) => { st(p).shortTermInvestments = { value: null, reason: 'several-rows-of-this-name' }; }), 'shortTermInvestments:several-rows-of-this-name');
  reason(net((p) => { st(p).totalDebt = { value: null, reason: 'no-debt-on-statement' }; p.printed = printed(above(), [below()[0], ...below().slice(2)]); }), 'totalDebt:no-debt-on-statement');
  reason(net((p) => { st(p).cash = { value: null, reason: 'several-rows-of-this-name' }; }), 'cash:several-rows-of-this-name');
  assert.deepEqual([without.derivation, without.unit], ['debt-minus-cash-and-securities', 'USD']);
});
test('a total of all classes on the cover is counted once', () => {
  const cover = (classes, more, size) => rowOf((p) => { Object.assign(p.listing, { value: null, reason: 'class-not-listed', classes: classes.map(([name, value]) => ({ class: name && `ClassOfStock=${name};`, value, symbols: [] })) }, more); p.size = size; }).row.shares;
  // GigaCloud, Kiniksa, Zeta: covers of 2026-09-30.
  const gct = cover([['CommonStock', 35624024], ['CommonClassA', 29167292], ['CommonClassB', 6456732]]);
  assert.deepEqual([gct.count, gct.classes.length, gct.totalOnTheCover.count, gct.everyClassPriced], [35624024, 2, 35624024, false]);
  assert.equal(cover([['CommonClassA1', 12781964], ['CommonClassB1', 16057618], ['CommonStock', 78571705], ['CommonClassA', 48836965], ['CommonClassB', 895158]]).count, 78571705);
  assert.equal(cover([['CommonClassAAndCommonClassB', 255458977], ['CommonClassA', 231820551], ['CommonClassB', 23638426]]).count, 255458977);
  // One share off is no total, and neither are classes that only equal each other or some of the others.
  assert.equal(cover([['CommonStock', 101], ['CommonClassA', 60], ['CommonClassB', 40]]).count, 201);
  assert.equal(cover([['CommonClassA', 100], ['CommonClassB', 1], ['CommonClassC', 1]]).count, 102);
  assert.equal(cover([['CommonClassA', 60], ['CommonClassB', 40], ['CommonClassC', 100], ['CommonClassD', 7]]).count, 207);
  assert.equal('totalOnTheCover' in cover([['CommonClassA', 60], ['CommonClassB', 40]]), false);
  // Two equal members: one count only beside the common stock as a whole.
  assert.equal(cover([['CommonStock', 50], ['CommonClassA', 50]]).count, 50); assert.equal(cover([['', 50], ['CommonClassA', 50]]).count, null);
  reason(cover([['CommonClassA', 50], ['CommonClassB', 50]]), 'two-members-with-the-same-count');
  // Real covers whose members only look alike: Charter, ReNew, Televisa keep their count; SQM prints two classes of one size and no common stock.
  assert.equal(cover([['CommonClassA', 114454220], ['CommonClassB', 1], ['CommonClassC', 1]]).count, 114454222);
  assert.equal(cover([['ClassBOrdinaryShares', 1], ['ClassCOrdinaryShares', 118363766], ['ClassAOrdinaryShares', 246038922], ['ClassDOrdinaryShares', 1]]).count, 364402690);
  assert.equal(cover([['SeriesDShares', 76159694921], ['SeriesLShares', 76159694921], ['SeriesShares', 110923532639], ['SeriesBShares', 47871844833]]).count, 311114767314);
  reason(cover([['SeriesACommonShares', 142818904], ['SeriesBCommonShares', 142818904]]), 'two-members-with-the-same-count');
  // A market value that was made with the total among the classes is not passed on as sound.
  const priced = cover([['CommonStock', 100], ['CommonClassA', 60], ['CommonClassB', 40]], { value: 1000, reason: null }, { value: 1000 });
  assert.deepEqual([priced.count, priced.everyClassPriced, priced.whyNotPriced], [100, false, 'cover-carries-a-total']);
  reason(cover([['CommonStock', 100], ['CommonClassA', 60], ['CommonClassB', 40]], { value: 1000, reason: null }, { value: 900 }), 'share-reports-disagree-on-the-count');
});
test('a share count of a day far from the balance sheet is empty', () => {
  const on = (asOf) => rowOf((p) => { p.listing.asOf = asOf; }).row.shares;
  assert.equal(MAX_COUNT_DAY_GAP, 200);
  assert.equal(on('2026-07-31').count, 100); assert.equal(on('2026-03-14').count, 100);
  for (const asOf of ['2025-10-21', '2026-03-13', '2027-04-19', undefined]) reason(on(asOf), 'count-day-far-from-the-balance-sheet');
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
const input = () => { const p = parts(); return { view: view([p.view]), records: new Map([[CIK, p.record]]), rounding: new Map(), shares: [p.listing], size: [{ ticker: 'AAA', evidence: { marketCap: p.size } }], factsOf: () => null, printedOf: () => p.printed, exitOf: () => null, asOf: '2026-12-19', generatedAt: 'x' }; };
test('the file accounts for every firm of the list', () => {
  const i = input(); i.view.rows.push({ ...parts().view, ticker: 'BBB', cik: '0000000009' });
  const { file } = build(i);
  assert.deepEqual([file.counts.listed, file.counts.rows, file.without], [2, 1, [{ ticker: 'BBB', reason: 'not-in-the-statement-store' }]]);
});
test('a listing the list lacks or refuses has its row from the statements of its firm', () => {
  // The official list knows one listing of each firm and leaves firms out for rules of its own: GOOG and 145 others had no net debt for that alone.
  const i = input(), other = '0000000009', record = { ...structuredClone(parts().record), cik: other, name: 'O Inc.', newest: { end: END, filed: '2026-11-01', accn: Q } }, b = { class: 'B', title: 'Class B', value: 50, symbols: ['AAA-B'] };
  Object.assign(i.records.get(CIK), { name: 'A Inc.' }); Object.assign(i.records.get(CIK).newest, { filed: '2026-11-01', accn: Q });
  i.records.set(other, record); i.records.set('0000000010', { cik: '0000000010', status: 'files-20-F' });
  i.shares.push({ ...parts().listing, ticker: 'AAA-B', value: null, reason: 'class-not-listed', classes: [parts().listing.classes[0], b] }, { ...parts().listing, ticker: 'OOO', cik: other }, { ...parts().listing, ticker: 'FOR', cik: '0000000010' }, { ticker: 'NON', cik: null });
  i.size.push({ ticker: 'OOO', evidence: { marketCap: { value: 1000 } } });
  i.rounding = readRounding('ticker,line,kind,end,change,amount,why\n' + `AAA,capex,twelve-months,${END},emptied,40,too-rough`);
  const { file } = build(i), of = (t) => file.rows.find((r) => r.ticker === t);
  assert.deepEqual(file.rows.map((r) => r.ticker), ['AAA', 'AAA-B', 'OOO']);
  assert.deepEqual([file.counts.listed, file.counts.fromStatements, file.counts.rows], [1, 2, 3]);
  assert.deepEqual(file.without, [{ ticker: 'FOR', reason: 'statements-not-read' }, { ticker: 'NON', reason: 'not-in-the-statement-store' }]);
  // The amounts of the firm are those of its other listing, rounding included; the shares are its own.
  for (const part of ['cash', 'balance', 'netDebt']) assert.deepEqual(of('AAA-B')[part], of('AAA')[part], part);
  assert.match(of('AAA-B').cash.freeCashFlowTtm.reason, /^rounding:/);
  assert.deepEqual([of('AAA').shares.everyClassPriced, of('AAA-B').shares.everyClassPriced, of('AAA-B').shares.whyNotPriced], [true, false, 'class-not-listed']);
  assert.deepEqual([of('OOO').name, of('OOO').end, of('OOO').newestFiled, of('OOO').netDebt.value], ['O Inc.', END, '2026-11-01', 20]);
  // What needs the twelve months of the list stays empty.
  reason(of('OOO').margins.freeCashFlow, 'revenue-not-in-the-official-list'); reason(of('OOO').ruleOf40, 'margin:revenue-not-in-the-official-list');
});
test('what the list refuses about the firm itself stays refused for each of its listings, a cell only the list needs does not', () => {
  const cik = (n) => '00000009' + String(n).padStart(2, '0'), i = input(), add = (n, tickers, reason) => { i.records.set(cik(n), { ...structuredClone(parts().record), cik: cik(n), newest: { end: END, filed: '2026-11-01', accn: Q } }); for (const t of tickers) i.shares.push({ ...parts().listing, ticker: t, cik: cik(n) }); if (reason) i.view.without.push({ ticker: tickers[0], reason }); };
  i.view.without = [];
  // Corteva: the seed business left one day after the quarter. Its net debt over today's price would give a wrong ratio, and so would that of a second listing.
  add(1, ['LEFT', 'LEFT-B'], 'business-left-after-the-report'); add(2, ['OLD'], 'older-report-not-read-yet'); add(3, ['NEW'], 'a-reason-of-tomorrow');
  add(4, ['NI'], 'no-net-income-in-the-newest-quarter'); add(5, ['REV'], 'no-revenue-in-the-newest-quarter'); add(6, ['RYA'], 'no-revenue-a-year-before'); add(7, ['QYA'], 'no-quarter-a-year-before');
  // The list does not know these two, or refuses them only for a cell: their own filing lists are asked.
  add(8, ['DEAL']); add(9, ['NI-LEFT'], 'no-net-income-in-the-newest-quarter');
  i.exitOf = (c) => ({ [cik(8)]: 'deal-not-read-yet', [cik(9)]: 'business-left-after-the-report' })[c] ?? null;
  const { file } = build(i);
  assert.deepEqual(file.rows.map((r) => r.ticker), ['AAA', 'NI', 'QYA', 'REV', 'RYA']);
  assert.deepEqual(file.without.map((w) => w.ticker + ' ' + w.reason), ['DEAL deal-not-read-yet', 'LEFT business-left-after-the-report', 'LEFT-B business-left-after-the-report', 'NEW a-reason-of-tomorrow', 'NI-LEFT business-left-after-the-report', 'OLD older-report-not-read-yet']);
});
test('the printed sheet and the marks of special dividends reach the row', () => {
  const i = input(), asked = []; i.printedOf = (...a) => { asked.push(a); return printed(above(), below(['x:Row', 'Bank acceptance payable', 10])); };
  assert.equal(build(i).file.rows[0].balance.totalDebt.reason, 'financing-row-not-counted');
  assert.deepEqual(asked, [[CIK, Q, '2026-11-01']]);
  // Four declared quarters of 1, the second newest with a special of 5.
  const quarters = [['2026-07-01', END], ['2026-04-01', '2026-06-30'], ['2026-01-01', '2026-03-31'], [START, '2025-12-31']], j = input();
  j.records.get(CIK).quarters = quarters.map(([start, end]) => ({ end, revenue: { start, end, value: 1 } }));
  j.factsOf = () => ({ facts: { 'us-gaap': { CommonStockDividendsPerShareDeclared: { units: { 'USD/shares': quarters.map(([start, end], n) => ({ start, end, val: n === 1 ? 6 : 1, form: '10-Q', filed: '2026-11-01', accn: Q })) } } } } });
  reason(build(j).file.rows[0].dividends.regularTtm, 'special-not-excluded');
  j.marks = { [CIK]: [{ amount: 5, declaredBy: '2026-06-30', accn: Q }] };
  assert.deepEqual([build(j).file.rows[0].dividends.regularTtm.value, build(j).file.rows[0].dividends.specialTtm.value], [4, 5]);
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
test('without the official list every firm has the same amounts, only what needs its twelve months is empty', () => {
  const i = input(); Object.assign(i.records.get(CIK), { name: 'A Inc.' }); Object.assign(i.records.get(CIK).newest, { filed: '2026-11-01', accn: Q });
  const [had] = build(i).file.rows, { file } = build({ ...i, view: null }), [row] = file.rows;
  for (const part of ['cash', 'balance', 'netDebt', 'shares', 'dividends', 'revenueGrowth3y']) assert.deepEqual(row[part], had[part], part);
  assert.deepEqual([file.counts.listed, file.counts.fromStatements], [0, 1]); reason(row.margins.freeCashFlow, 'revenue-not-in-the-official-list');
  assert.deepEqual(build({ ...i, view: null, exitOf: () => 'business-left-after-the-report' }).file.without, [{ ticker: 'AAA', reason: 'business-left-after-the-report' }]);
});
test('the rounding list names one listing of a firm and holds for all of them', () => {
  const head = 'ticker,line,kind,end,change,amount,why,uncertaintyOld,uncertaintyNew\n', i = input();
  i.view.rows.push({ ...parts().view, ticker: 'AAA-B' }); i.shares.push({ ...parts().listing, ticker: 'AAA-B' }); i.size.push({ ...i.size[0], ticker: 'AAA-B' });
  for (const named of ['AAA', 'AAA-B']) {
    i.rounding = readRounding(head + `${named},capex,twelve-months,${END},emptied,40,too-rough,,`);
    for (const row of build(i).file.rows) assert.match(row.cash.freeCashFlowTtm.reason, /^rounding:/, `${row.ticker}, the list names ${named}`);
  }
});
test('a list of another day, schema or without twelve months stops', () => {
  const bad = (change) => { const i = input(); change(i); return () => build(i); };
  assert.throws(bad((i) => { i.view.asOf = '2026-12-18'; }), /not of/);
  assert.throws(bad((i) => { i.view.schema = 'x'; }), /unknown schema/);
  assert.throws(bad((i) => { delete i.view.rows[0].twelveMonths; }), /twelveMonths/);
  assert.throws(bad((i) => { i.shares.push(i.shares[0]); }), /twice/);
});
test('one of three printed sheets not found stops the run', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cash-balance-')), at = (n) => path.join(dir, n), i = input(), ciks = [CIK, '0000000801', '0000000802'], log = console.log, err = console.error, put = (n, x) => { fs.mkdirSync(path.dirname(at(n)), { recursive: true }); fs.writeFileSync(at(n), /gz$/.test(n) ? zlib.gzipSync(x) : x); };
  const write = (found) => ciks.forEach((c, n) => put(`pr/${c}/2026q4.json.gz`, JSON.stringify({ [Q]: n < found ? printed() : [] })));
  put('view.json', JSON.stringify(view(ciks.map((cik, n) => ({ ...parts().view, cik, ticker: 'AAA' + n }))))); put('st/report.json', JSON.stringify({ asOf: '2026-12-19' }));
  put('st/statements.ndjson.gz', ciks.map((cik) => JSON.stringify({ ...parts().record, cik }) + '\n').join('')); put('ro/changes.csv', 'ticker,line,kind,end,change,amount,why\n');
  put('sh/listings.json', JSON.stringify(i.shares)); put('si/listings.json', JSON.stringify(i.size)); put('fa/x', ''); put('fc/x', '');
  const run = () => main(['--view', at('view.json'), '--statements', at('st'), '--rounding', at('ro'), '--shares', at('sh'), '--size', at('si'), '--facts', at('fa'), '--subs', at('su'), '--print', at('pr'), '--face', at('fc'), '--as-of', '2026-12-19', '--out', at('out.json')]);
  console.log = console.error = () => {};
  try { write(3); assert.equal(run(), 0); write(2); assert.equal(run(), 1); } finally { console.log = log; console.error = err; fs.rmSync(dir, { recursive: true, force: true }); }
});
test('command line: the filing list of a firm the official list lacks is asked, and without it nothing is written', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cash-balance-')), i = input(), at = (n) => path.join(dir, n), log = console.log, err = console.error, put = (n, x) => { fs.mkdirSync(path.dirname(at(n)), { recursive: true }); fs.writeFileSync(at(n), /gz$/.test(n) ? zlib.gzipSync(x) : x); }, other = '0000000009';
  put('view.json', JSON.stringify(i.view)); put('st/report.json', JSON.stringify({ asOf: '2026-12-19' })); put('ro/changes.csv', 'ticker,line,kind,end,change,amount,why\n'); put('fa/x', ''); put('fc/x', '');
  put('st/statements.ndjson.gz', [parts().record, { ...parts().record, cik: other }].map((r) => JSON.stringify(r) + '\n').join('')); for (const c of [CIK, other]) put(`pr/${c}/2026q4.json.gz`, JSON.stringify({ [Q]: printed() }));
  put('sh/listings.json', JSON.stringify([...i.shares, { ...parts().listing, ticker: 'OOO', cik: other }])); put('si/listings.json', JSON.stringify(i.size));
  const subs = (items) => put(`su/${other}.json.gz`, JSON.stringify({ cik: other, filings: { recent: { form: ['8-K', '10-Q'], filingDate: ['2026-11-20', '2026-11-01'], reportDate: ['2026-11-19', END], items: [items, ''], accessionNumber: ['0000000009-26-000002', '0000000009-26-000001'] } } }));
  const run = (...list) => main([...list, '--statements', at('st'), '--rounding', at('ro'), '--shares', at('sh'), '--size', at('si'), '--facts', at('fa'), '--subs', at('su'), '--print', at('pr'), '--face', at('fc'), '--as-of', '2026-12-19', '--out', at('out.json')]), given = ['--view', at('view.json')], out = () => JSON.parse(fs.readFileSync(at('out.json'), 'utf8'));
  console.log = console.error = () => {};
  try {
    assert.equal(run(...given), 1); assert.equal(fs.existsSync(at('out.json')), false);
    subs('5.02'); assert.equal(run(...given), 0); assert.deepEqual([out().rows.map((r) => r.ticker), out().without], [['AAA', 'OOO'], []]);
    subs('2.01'); assert.equal(run(...given), 0); assert.deepEqual([out().rows.map((r) => r.ticker), out().without], [['AAA'], [{ ticker: 'OOO', reason: 'deal-not-read-yet' }]]);
    subs('5.02'); put(`su/${CIK}.json.gz`, JSON.stringify({ cik: CIK })); assert.equal(run(), 0, 'the list is not needed'); assert.deepEqual(out().rows.map((r) => r.ticker), ['AAA', 'OOO']);
  } finally { console.log = log; console.error = err; fs.rmSync(dir, { recursive: true, force: true }); }
});
test('command line: writes the file, and writes nothing when an input is broken', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cash-balance-')), i = input(), at = (n) => path.join(dir, n), log = console.log, err = console.error;
  for (const n of ['st', 'ro', 'sh', 'si', 'fa', 'fc', 'pr/' + CIK]) fs.mkdirSync(at(n), { recursive: true });
  const set = (statements) => fs.writeFileSync(at(`pr/${CIK}/2026q4.json.gz`), zlib.gzipSync(JSON.stringify({ [Q]: statements })));
  set(printed());
  fs.writeFileSync(at('view.json'), JSON.stringify(i.view)); fs.writeFileSync(at('st/report.json'), JSON.stringify({ asOf: '2026-12-19' }));
  fs.writeFileSync(at('st/statements.ndjson.gz'), zlib.gzipSync(JSON.stringify(parts().record) + '\n'));
  fs.writeFileSync(at('ro/changes.csv'), 'ticker,line,kind,end,change,amount,why\n'); fs.writeFileSync(at('sh/listings.json'), JSON.stringify(i.shares)); fs.writeFileSync(at('si/listings.json'), JSON.stringify(i.size));
  const args = (asOf) => ['--view', at('view.json'), '--statements', at('st'), '--rounding', at('ro'), '--shares', at('sh'), '--size', at('si'), '--facts', at('fa'), '--subs', at('su'), '--print', at('pr'), '--face', at('fc'), '--as-of', asOf, '--out', at('out/x.json')];
  console.log = console.error = () => {};
  try {
    assert.equal(main(args('2026-12-20')), 1); assert.equal(fs.existsSync(at('out/x.json')), false);
    fs.writeFileSync(at('st/report.json'), JSON.stringify({ asOf: '2026-12-18' })); assert.equal(main(args('2026-12-19')), 1); assert.equal(fs.existsSync(at('out/x.json')), false);
    fs.writeFileSync(at('st/report.json'), JSON.stringify({ asOf: '2026-12-19' })); assert.equal(main(args('2026-12-19')), 0); assert.equal(JSON.parse(fs.readFileSync(at('out/x.json'), 'utf8')).rows.length, 1);
    // Printed statements of another run, and a firm that stands twice in the store.
    fs.rmSync(at('out/x.json')); set([]); assert.equal(main(args('2026-12-19')), 1); set(printed());
    fs.writeFileSync(at('st/statements.ndjson.gz'), zlib.gzipSync((JSON.stringify(parts().record) + '\n').repeat(2))); assert.equal(main(args('2026-12-19')), 1); assert.equal(fs.existsSync(at('out/x.json')), false);
    assert.equal(main(['--view']), 2); assert.equal(main([]), 2);
  } finally { console.log = log; console.error = err; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('printed sheets come from the data set of the quarter or a later one, then from the pages; a missing page stops the run', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cash-balance-')), at = (n) => path.join(dir, n), put = (n, text) => { fs.mkdirSync(path.dirname(at(n)), { recursive: true }); fs.writeFileSync(at(n), zlib.gzipSync(text)); };
  try {
    assert.throws(() => printedReader(at('pr'), at('fc')), /no printed statements/);
    fs.mkdirSync(at('fc'));
    put(`pr/${CIK}/2026q3.json.gz`, JSON.stringify({ [Q]: [{ kind: 'balance', rows: ['old'] }] }));
    const read = printedReader(at('pr'), at('fc'));
    assert.equal(read(CIK, Q, '2026-10-01'), null); assert.equal(read('0000000009', Q, '2026-10-01'), null);
    assert.deepEqual(read(CIK, Q, '2026-09-30'), [{ kind: 'balance', rows: ['old'] }]);
    put(`pr/${CIK}/2026q4.json.gz`, JSON.stringify({ [Q]: [{ kind: 'income' }, { kind: 'balance' }] }));
    assert.deepEqual(read(CIK, Q, '2026-10-01'), [{ kind: 'balance' }]);
    put(`fc/${CIK}/${K}/other.gz`, 'x');
    assert.throws(() => read(CIK, K, '2026-10-01'), /FilingSummary/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const OWN = ['lib/official-sheet.js', 'tests/official-sheet.test.js', 'lib/official-cash-balance.js', 'lib/official-dividends.js', 'scripts/official-cash-balance.js', 'tests/official-cash-balance.test.js', 'tests/official-dividends.test.js', 'tests/official-real-filings.test.js', 'tests/official-parts.test.js', 'tests/sec-official-shadow.test.js', 'tests/filed-precision.test.js'];
// The daily store of W17 builds the cash part on purpose; it is off and run by official-store.yml only (guarded in tests/official-store.test.js and sec-official-shadow.test.js).
const STORE = ['scripts/official-store-build.js', 'scripts/official-corpus.js', 'tests/official-store.test.js'];
const usersOf = (files) => [...files].filter(([f, src]) => !OWN.includes(f) && !STORE.includes(f) && /official-(?:cash-balance|dividends|sheet)\b/.test(src)).map(([f]) => f);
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
