'use strict';
/**
 * lib/sec-annual-history.js. Expected values of the first part were read from the printed statements of the named filing (sec.gov/Archives), in the
 * unit of the statement; the fixtures hold the company facts and the printed rows of the same filings. The second part uses small made-up filings, one per rule.
 */
const assert = require('node:assert/strict');
const H = require('../lib/sec-annual-history.js');
const { fixture, expand } = require('./helpers/sec-annual-history-fixture.js');

let failed = 0, passed = 0;
const test = (name, run) => { try { run(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + String(e.message).split('\n').slice(0, 12).join('\n  ')); } };
const M = 1e6;
const historyOf = (cik, only) => { const x = fixture(cik, only); return H.annualHistory(x.facts, { rows: x.rows }); };
const year = (row, end) => row.years.find((y) => y.end === end) || assert.fail('no year ' + end + ', only ' + row.years.map((y) => y.end));
const why = (row, end, field) => row.gaps.find((g) => g.end === end && g.field === field)?.reason;
/** Compares the newest values of a year with printed figures. */
const printed = (row, end, scale, values) => { for (const [field, v] of Object.entries(values)) assert.equal(year(row, end).f[field].v, v === null ? null : Math.round(v * scale), field + ' ' + end); };

// Part 1: figures of real filings

test('capex under PaymentsToAcquireProductiveAssets (HP Inc. 10-K 0000047217-26-000057)', () => {
  const row = historyOf(47217);
  printed(row, '2026-10-31', M, { capex: 791, operatingCashFlow: 3976, freeCashFlow: 3185, revenue: 60527 });
  printed(row, '2025-10-31', M, { capex: 897, operatingCashFlow: 3697 });
  assert.equal(year(row, '2026-10-31').f.capex.tag, 'PaymentsToAcquireProductiveAssets');
});

test('current debt holds the commercial paper once (HP Inc. 10-K 0000047217-26-000057: 1,320 + 7,955)', () => {
  printed(historyOf(47217), '2026-10-31', M, { totalDebt: 9275, currentDebt: 1320, longTermDebt: 7955 });
});

test('cash after a separation: balance sheet of the next report, not its opening cash (HP Inc. 0001047469-15-009251: 17,433; 0000047217-16-000093: 7,584)', () => {
  const c = year(historyOf(47217), '2015-10-31').f.cash;
  assert.deepEqual([c.v, c.v1, c.filed1], [7584 * M, 17433 * M, '2015-12-16']);
});

test('cash in thousands beside short-term investments (Accenture 10-K 0001193125-10-235847)', () => {
  const row = historyOf(1467373);
  printed(row, '2010-08-31', 1e3, { cash: 4838292, shortTermInvestments: 2987 });
  printed(row, '2009-08-31', 1e3, { cash: 4541662, shortTermInvestments: 7904 });
});

test('operating cash flow under the tag for continuing operations (Microsoft 10-K 0001193125-16-662209: 33,325, 29,668, 32,502)', () => {
  const row = historyOf(789019);
  printed(row, '2016-06-30', M, { operatingCashFlow: 33325, netIncome: 16798 });
  printed(row, '2015-06-30', M, { operatingCashFlow: 29668, revenue: 93580 });
  printed(row, '2014-06-30', M, { operatingCashFlow: 32502, netIncome: 22074 });
  assert.equal(year(row, '2014-06-30').f.operatingCashFlow.filed1, '2014-07-31');
});

test('net income under ProfitLoss, and no missing year (Mastercard 10-K 0001141391-16-000085, -18-000009, -19-000013)', () => {
  const row = historyOf(1141391);
  const want = { '2018-12-31': [5859, 14950, 6223], '2017-12-31': [3915, 12497, 5664], '2016-12-31': [4059, 10776, 4637], '2015-12-31': [3808, 9667, null], '2014-12-31': [3617, 9441, null] };
  for (const [end, [netIncome, revenue, operatingCashFlow]] of Object.entries(want)) printed(row, end, M, { netIncome, revenue, ...(operatingCashFlow && { operatingCashFlow }) });
  assert.deepEqual(row.years.slice(0, 5).map((y) => y.end), Object.keys(want));
  assert.equal(row.gaps.filter((g) => g.field === '*').length, 0);
});

test('net income under NetIncomeLossAvailableToCommonStockholdersBasic (Monster 10-K 0001104659-13-016713) and ProfitLoss (0001104659-26-020831)', () => {
  const row = historyOf(865752);
  printed(row, '2012-12-31', 1e3, { netIncome: 340020, revenue: 2060702 });
  printed(row, '2011-12-31', 1e3, { netIncome: 286219 });
  printed(row, '2025-12-31', 1e3, { netIncome: 1905432, revenue: 8294343 });
});

test('net income under ProfitLoss (Verisign 10-K 0001014473-26-000006; Copart 10-K 0000900075-19-000022)', () => {
  printed(historyOf(1014473), '2025-12-31', 1e5, { netIncome: 8257, revenue: 16566 });
  printed(historyOf(900075), '2019-07-31', 1e3, { netIncome: 591693, revenue: 2041957 });
});

test('a year is its period end, not the year of the filing (Costco 10-K 0000909832-19-000019 and -20-000017)', () => {
  const row = historyOf(909832);
  printed(row, '2019-09-01', M, { revenue: 152703, netIncome: 3659, assets: 45400 });
  printed(row, '2020-08-30', M, { revenue: 166761, netIncome: 4002, assets: 55556 });
  printed(row, '2018-09-02', M, { revenue: 141576, netIncome: 3134, assets: 40830 });
});

test('a year that ends in January (Best Buy 10-K 0000764478-21-000024)', () => {
  const row = historyOf(764478);
  printed(row, '2021-01-30', M, { revenue: 47262, netIncome: 1798, assets: 19067 });
  printed(row, '2020-02-01', M, { revenue: 43638, netIncome: 1541, assets: 15591 });
});

test('a transition report is a short period and no year (Best Buy 10-KT 0000764478-13-000014)', () => {
  const row = historyOf(764478);
  assert.deepEqual(row.shortPeriods.map((s) => [s.end, s.form]), [['2013-02-02', '10-KT']]);
  assert.ok(!row.years.some((y) => y.end === '2013-02-02'));
  printed(row, '2012-03-03', M, { netIncome: -1231 });
});

test('no operating income line: empty, with pretax income, interest and debt to work with', () => {
  const cases = [
    // Johnson & Johnson 10-K 0000200406-26-000016
    [200406, '2025-12-28', M, { operatingIncome: null, pretaxIncome: 32581, incomeTax: 5777, interestExpense: 971, equity: 81544, totalDebt: 8495 + 39438, cash: 19709 }],
    // Nike 10-K 0000320187-26-000088; it prints interest net of income only
    [320187, '2026-05-31', M, { operatingIncome: null, pretaxIncome: 3900, interestExpense: null, equity: 14865, totalDebt: 2000 + 5942, cash: 7563 }],
    // Automatic Data Processing 10-K 0000008670-26-000030
    [8670, '2026-06-30', 1e5, { capex: 1966, operatingIncome: null, pretaxIncome: 57303, interestExpense: 4593, equity: 60312, totalDebt: 49641, cash: 42301 }],
    // TJX 10-K 0000109198-26-000008
    [109198, '2026-01-31', M, { operatingIncome: null, pretaxIncome: 7299, interestExpense: 79, equity: 10190, totalDebt: 999 + 1870, cash: 6230 }],
    // Sherwin-Williams 10-K 0000089800-26-000008
    [89800, '2025-12-31', 1e5, { operatingIncome: null, pretaxIncome: 33382, interestExpense: 4650, shortTermBorrowings: 12005, cash: 2072 }],
    // IBM 10-K 0000051143-26-000010
    [51143, '2025-12-31', M, { operatingIncome: null, pretaxIncome: 10328, interestExpense: 1935, revenue: 67535, totalDebt: 6424 + 54836 }],
    // Xerox 10-K 0001770450-26-000009
    [1770450, '2025-12-31', M, { operatingIncome: null, pretaxIncome: -488, revenue: 7022, totalDebt: 231 + 4016 }],
  ];
  for (const [cik, end, scale, values] of cases) { const row = historyOf(cik); printed(row, end, scale, values); assert.ok(why(row, end, 'operatingIncome'), cik + ' without a reason'); }
});

test('an operating income line that is printed is taken (Ross Stores 10-K 0000745732-26-000006)', () => {
  const row = historyOf(745732);
  printed(row, '2026-01-31', 1e3, { operatingIncome: 2707357, pretaxIncome: 2842157, totalDebt: 499743 + 1017863, cash: 4594392, interestExpense: null });
  assert.equal(why(row, '2026-01-31', 'interestExpense'), 'only-parts-of-the-interest');
});

test('commercial paper, current and long-term debt add up; finance leases stay apart (Apple 10-K 0000320193-20-000096; Costco 10-K 0000909832-25-000101)', () => {
  printed(historyOf(320193), '2020-09-26', M, { totalDebt: 4996 + 8773 + 98667, shortTermBorrowings: 4996, currentDebt: 8773, longTermDebt: 98667 });
  printed(historyOf(909832), '2025-08-31', M, { longTermDebt: 5713, financeLeases: 78 + 1401 });
});

test('splits come from the restated counts of the filer (Apple 7:1 and 4:1, 10-K 0001193125-13-416534, -14-383437, 0000320193-19-000119, -20-000096)', () => {
  const row = historyOf(320193), s = (end) => year(row, end).f.dilutedShares;
  assert.deepEqual(row.splits.map((x) => x.factor), [7, 4]);
  assert.deepEqual(row.splits[1].betweenFiled, ['2019-10-31', '2020-10-30']);
  assert.match(row.splits[0].evidence, /0001193125-14-383437/);
  // Printed in thousands: 945,355 for 2012 in the 2013 report, 6,617,483 in the 2014 report.
  assert.deepEqual([s('2012-09-29').v1, s('2012-09-29').v, s('2012-09-29').adj], [945355e3, 6617483e3, 6617483e3 * 4]);
  assert.deepEqual([s('2019-09-28').v1, s('2019-09-28').v, s('2019-09-28').adj], [4648913e3, 18595651e3, 18595651e3]);
});

test('split 10:1 (Lam Research 10-K 0000707549-24-000106 and -25-000075; Mastercard 0001141391-13-000003 and -14-000003)', () => {
  const lam = historyOf(707549), mc = historyOf(1141391);
  assert.deepEqual(lam.splits.map((x) => x.factor), [10]);
  assert.deepEqual([year(lam, '2022-06-26').f.dilutedShares.v, year(lam, '2022-06-26').f.dilutedShares.adj], [140628e3, 1406280e3]);
  assert.deepEqual(mc.splits.map((x) => x.factor), [10]);
  assert.deepEqual([year(mc, '2010-12-31').f.dilutedShares.v, year(mc, '2010-12-31').f.dilutedShares.adj], [131 * M, 1310 * M]);
  assert.equal(year(mc, '2012-12-31').f.dilutedShares.v, 1258 * M);
});

test('a count that is only printed by share class stays empty (Visa 10-K 0001403161-25-000089)', () => {
  const row = historyOf(1403161);
  printed(row, '2025-09-30', M, { revenue: 40000, netIncome: 20058, dilutedShares: null, basicShares: null });
  assert.equal(why(row, '2025-09-30', 'dilutedShares'), 'printed-row-without-a-figure');
});

test('a changed registrant keeps its history, marked with the older number (Exxon Mobil 10-K 0000034088-26-000045, 10-Q 0000034088-26-000093)', () => {
  const now = fixture(2115436), old = fixture(34088), print = H.fingerprint(now.facts), evidence = H.continues(print, H.fingerprint(old.facts));
  assert.equal(H.annualHistory(now.facts), null);
  assert.match(evidence, /0000034088-26-000093.*448980000000/);
  const joined = H.joinFacts(now.facts, old.facts, print.firstReport);
  const row = H.annualHistory(joined.facts, { rows: old.rows, cikOf: joined.cikOf, predecessors: [{ cik: '0000034088', evidence }] });
  assert.equal(row.cik, '0002115436');
  assert.equal(year(row, '2025-12-31').cik, '0000034088');
  printed(row, '2025-12-31', M, { revenue: 332238, netIncome: 28844, assets: 448980 });
});

test('net income without the share of outside owners, also where no tag marks their row (Freeport-McMoRan 10-K 0000831259-23-000013, -15-000016; REX American 0000930413-26-000937)', () => {
  const row = historyOf(831259);
  printed(row, '2022-12-31', M, { netIncome: 3468 });
  printed(row, '2020-12-31', M, { netIncome: 599 });
  // -745 less 523 for outside owners; the 40 of preferred dividends below them stand in the -1,308 for the common shares.
  printed(row, '2014-12-31', M, { netIncome: -1268 });
  printed(historyOf(744187), '2026-01-31', 1e3, { netIncome: 82951 });
  printed(historyOf(744187), '2025-01-31', 1e3, { netIncome: 58167 });
});

test('construction expenditures, not the row for bought plants (American Electric Power 10-K 0000004904-21-000010)', () => {
  printed(historyOf(4904), '2020-12-31', 1e5, { capex: 62463 });
  printed(historyOf(4904), '2018-12-31', 1e5, { capex: 63109 });
});

test('capex called payments for acquisition of property, plant and equipment (Apple 10-K 0000320193-20-000096)', () => {
  printed(historyOf(320193), '2020-09-26', M, { capex: 7309 });
  printed(historyOf(320193), '2019-09-28', M, { capex: 10495 });
});

test('fees beside rents and sales to related parties are not the revenue (Camden 10-K 0000906345-22-000009: property revenues 1,143,585; Marathon Petroleum 0001193125-13-084698)', () => {
  assert.equal(why(historyOf(906345), '2021-12-31', 'revenue'), 'may-be-one-part-of-the-revenue');
  assert.notEqual(year(historyOf(1510295), '2011-12-31').f.revenue.v, 55 * M);
});

test('a later nought does not wipe out an amount (Kite Realty 10-K 0001286043-17-000025: 174,564; 0 in the facts of 0001286043-19-000021)', () => {
  const c = year(historyOf(1286043), '2016-12-31').f.depreciation;
  assert.deepEqual([c.v, c.filed], [174564000, '2017-02-27']);
});

// Part 2: rules on made-up filings

const Y = (y) => [y + '-01-01', y + '-12-31'];
const IS = (tag, label = tag, line = 1, own = 0) => ['IS', line, own, tag, label], BS = (tag, label = tag, line = 1, own = 0) => ['BS', line, own, tag, label], CF = (tag, label = tag, line = 1, own = 0) => ['CF', line, own, tag, label];
/** One annual report: flows and instants of its own year, more = facts of other periods [tag, start, end, value, unit]. */
function report(y, flows = {}, instants = {}, rows = [], { form = '10-K', filed = (y + 1) + '-02-15', more = [], shares = {} } = {}) {
  const facts = {}, [start, end] = Y(y), put = (tag, unit, f) => ((facts[tag] ||= {})[unit] ||= []).push(f);
  for (const [t, v] of Object.entries({ IncomeTaxExpenseBenefit: 7, ...flows })) put(t, 'USD', [start, end, v]);
  for (const [t, v] of Object.entries({ Assets: 1000, ...instants })) put(t, 'USD', [null, end, v]);
  for (const [t, v] of Object.entries(shares)) put(t, /PerShare/.test(t) ? 'USD/shares' : 'shares', [start, end, v]);
  for (const [t, a, b, v, unit = 'USD'] of more) put(t, unit, [a, b, v]);
  return { form, filed, fy: y, facts, rows };
}
const run = (reports) => { const x = expand(1, 'Test', Object.fromEntries(reports.map((r, i) => ['0000000001-' + r.filed.slice(2, 4) + '-00000' + (i + 1), r]))); return H.annualHistory(x.facts, { rows: x.rows }); };
const only = (flows, instants, rows, field, extra) => { const row = run([report(2020, flows, instants, rows, extra)]), c = row.years[0].f[field]; return c.v ?? why(row, '2020-12-31', field); };

test('every empty cell has a reason and none is zero', () => {
  const row = run([report(2020)]), y = row.years[0];
  for (const field of H.FIELDS) if (field !== 'assets' && field !== 'incomeTax') { assert.equal(y.f[field].v, null, field); assert.ok(why(row, y.end, field), field); }
});

test('first and newest value of a year with their days', () => {
  const row = run([report(2020, { NetIncomeLoss: 50 }), report(2021, { NetIncomeLoss: 60 }, {}, [], { more: [['NetIncomeLoss', ...Y(2020), 48]] })]);
  assert.deepEqual(year(row, '2020-12-31').f.netIncome, { v: 48, filed: '2022-02-15', v1: 50, filed1: '2021-02-15', tag: 'NetIncomeLoss' });
});

test('a filing three years later no longer changes a year', () => {
  const row = run([report(2017, { NetIncomeLoss: 50 }), report(2020, { NetIncomeLoss: 60 }, {}, [], { more: [['NetIncomeLoss', ...Y(2017), 11]] })]);
  assert.equal(year(row, '2017-12-31').f.netIncome.v, 50);
});

test('the opening cash of a report two years later is no balance of the day', () => {
  const cash = 'CashAndCashEquivalentsAtCarryingValue', on = (y, v) => [cash, null, y + '-12-31', v];
  const row = run([report(2018, { NetIncomeLoss: 5 }, { [cash]: 50 }), report(2019, { NetIncomeLoss: 5 }, { [cash]: 60 }, [], { more: [on(2018, 45)] }), report(2020, { NetIncomeLoss: 5 }, { [cash]: 70 }, [], { more: [on(2018, 50), on(2019, 60)] })]);
  assert.deepEqual([year(row, '2018-12-31').f.cash.v, year(row, '2018-12-31').f.cash.v1], [45, 50]);
});

test('a missing annual report is a named hole', () => {
  const row = run([report(2016, { NetIncomeLoss: 50 }), report(2020, { NetIncomeLoss: 60 })]);
  assert.deepEqual(row.gaps.filter((g) => g.field === '*'), [{ field: '*', end: '2016-12-31', reason: 'no-annual-report-after-this-year' }]);
});

test('one row of revenue is not the revenue', () => {
  const contract = 'RevenueFromContractWithCustomerExcludingAssessedTax';
  assert.equal(only({ [contract]: 80 }, {}, [IS(contract)], 'revenue'), 80);
  assert.equal(only({ [contract]: 80 }, {}, [IS(contract, 'Products', 1), IS('LeaseRevenue', 'Leases', 2, 1)], 'revenue'), 'may-be-one-part-of-the-revenue');
  assert.equal(only({ [contract]: 80 }, {}, [IS('LeaseRevenue', 'Leases', 1, 1), IS(contract, 'Total', 2)], 'revenue'), 80);
  assert.equal(only({ [contract]: 80 }, {}, [IS(contract, 'Net operating revenues', 1), IS('RevenueNotFromContractWithCustomer', 'Grant income', 2)], 'revenue'), 80);
  assert.equal(only({ [contract]: 80 }, {}, [IS(contract, 'Net sales', 1), IS('OtherCostOfOperatingRevenue', 'Cost of sales', 2)], 'revenue'), 80);
  assert.equal(only({ [contract]: 80, Revenues: 95 }, {}, [IS(contract, 'Products', 1), IS('Revenues', 'Total', 3)], 'revenue'), 95);
  assert.equal(only({ Revenues: 95 }, {}, [IS('IncomeTaxExpenseBenefit')], 'revenue'), 'only-in-notes');
});

test('a total smaller than another row of revenue is none, and rents are revenue', () => {
  const contract = 'RevenueFromContractWithCustomerExcludingAssessedTax', rents = 'OperatingLeaseLeaseIncome';
  assert.equal(only({ Revenues: 20, [rents]: 80 }, {}, [IS(rents, 'Rents'), IS('Revenues', 'Fees', 2)], 'revenue'), 'may-be-one-part-of-the-revenue');
  assert.equal(only({ [contract]: 20, [rents]: 80 }, {}, [IS(contract, 'Fees'), IS(rents, 'Rents', 2)], 'revenue'), 'may-be-one-part-of-the-revenue');
  assert.equal(only({ RevenueFromRelatedParties: 20 }, {}, [IS('RevenueFromRelatedParties', 'Sales to related parties')], 'revenue'), 'no-total-of-the-revenue-on-the-statement');
});

test('the row printed as total revenue goes before the tag, rents never count as contracts', () => {
  const contract = 'RevenueFromContractWithCustomerExcludingAssessedTax', rents = 'OperatingLeaseLeaseIncome';
  assert.equal(only({ Revenues: 60, [contract]: 100 }, {}, [IS(contract, 'Sales of gas'), IS('Revenues', 'Total operating revenues', 2)], 'revenue'), 60);
  assert.equal(only({ Revenues: 20, SalesRevenueNet: 100 }, {}, [IS('Revenues', 'Rental revenue'), IS('SalesRevenueNet', 'Total revenue', 2)], 'revenue'), 100);
  assert.equal(only({ Revenues: 20, SalesRevenueNet: 100 }, {}, [IS('Revenues', 'Total product revenue'), IS('SalesRevenueNet', 'Sales', 2)], 'revenue'), 'may-be-one-part-of-the-revenue');
  assert.equal(only({ [contract]: 80, [rents]: 20 }, {}, [IS(rents, 'Rents'), IS(contract, 'Fees', 2)], 'revenue'), 'may-be-one-part-of-the-revenue');
  assert.equal(only({ [contract]: 20, SalesRevenueGoodsNet: 80 }, {}, [IS('SalesRevenueGoodsNet', 'Goods'), IS(contract, 'Fees', 2)], 'revenue'), 'may-be-one-part-of-the-revenue');
  assert.equal(only({ Revenues: 0, [rents]: 80 }, {}, [IS(rents, 'Rents'), IS('Revenues', 'Trading', 2)], 'revenue'), 'may-be-one-part-of-the-revenue');
});

test('a nought beside a figure for the same year is no figure, in either order', () => {
  const later = (v) => ({ more: [['Goodwill', null, '2019-12-31', v]] });
  assert.equal(year(run([report(2019, {}, { Goodwill: 9 }), report(2020, {}, {}, [], later(0))]), '2019-12-31').f.goodwill.v, 9);
  const c = year(run([report(2019, {}, { Goodwill: 0 }), report(2020, {}, {}, [], later(9))]), '2019-12-31').f.goodwill;
  assert.deepEqual([c.v1, c.filed1], [9, '2021-02-15']);
  assert.equal(year(run([report(2019, {}, { Goodwill: 0 })]), '2019-12-31').f.goodwill.v, 0);
});

test('the fees of a bank are not its revenue, whatever the order of the rows', () => {
  const fees = 'RevenueFromContractWithCustomerExcludingAssessedTax', net = 'InterestIncomeExpenseNet', flows = { [fees]: 80, [net]: 40 };
  assert.equal(only(flows, {}, [IS(net, 'Net interest income', 1), IS(fees, 'Fees', 2)], 'revenue'), 'no-total-of-the-revenue-on-the-statement');
  assert.equal(only(flows, {}, [IS(fees, 'Trust fees', 1), IS(net, 'Net interest income', 2)], 'revenue'), 'no-total-of-the-revenue-on-the-statement');
  assert.equal(only(flows, {}, [IS(fees, 'Revenue', 1), IS('OperatingIncomeLoss', 'Operating income', 2), IS(net, 'Interest income, net', 3)], 'revenue'), 80);
  assert.equal(only({ ...flows, [net]: -40 }, {}, [IS(fees, 'Revenue', 1), IS(net, 'Interest expense, net', 3)], 'revenue'), 80);
});

test('an operating income of a note or a pretax line is none', () => {
  assert.equal(only({ OperatingIncomeLoss: 9 }, {}, [IS('OperatingIncomeLoss', 'Operating income')], 'operatingIncome'), 9);
  assert.equal(only({ OperatingIncomeLoss: 9 }, {}, [IS('IncomeTaxExpenseBenefit')], 'operatingIncome'), 'only-in-notes');
  assert.equal(only({ OperatingIncomeLoss: 9 }, {}, [IS('OperatingIncomeLoss', 'Income before income taxes')], 'operatingIncome'), 'line-is-the-pretax-income');
  assert.equal(only({ OperatingIncomeLoss: 9 }, {}, [IS('OperatingIncomeLoss', 'Earnings before interest and taxes')], 'operatingIncome'), 9);
});

test('net income with the share of minorities or after preferred dividends is not the net income', () => {
  assert.equal(only({ ProfitLoss: 100, NetIncomeLossAttributableToNoncontrollingInterest: 20 }, {}, [IS('ProfitLoss'), IS('NetIncomeLossAttributableToNoncontrollingInterest')], 'netIncome'), 'only-with-the-share-of-minorities');
  assert.equal(only({ NetIncomeLossAvailableToCommonStockholdersBasic: 90, PreferredStockDividendsIncomeStatementImpact: 10 }, {}, [], 'netIncome'), 'only-after-preferred-dividends');
});

test('net income with outside owners: the row for the common shares, a derived figure, or what the earnings per share confirm', () => {
  const part = 'NetIncomeLossAttributableToNoncontrollingInterest', common = 'NetIncomeLossAvailableToCommonStockholdersBasic', preferred = 'PreferredStockDividendsIncomeStatementImpact', own = { StockholdersEquity: 500 }, others = { ...own, MinorityInterest: 50 };
  assert.equal(only({ ProfitLoss: 100, [part]: 20, [common]: 80, [preferred]: 1 }, others, [], 'netIncome'), 80);
  assert.equal(only({ ProfitLoss: 100, [part]: 20, [common]: 75, [preferred]: 5 }, others, [], 'netIncome'), 80);
  assert.equal(only({ ProfitLoss: 100, [part]: 20, [common]: 70, [preferred]: 5 }, others, [], 'netIncome'), 'only-with-the-share-of-minorities');
  assert.equal(only({ ProfitLoss: 100 }, own, [], 'netIncome'), 100);
  assert.equal(only({ ProfitLoss: 100 }, others, [], 'netIncome'), 'only-with-the-share-of-minorities');
  assert.equal(only({ ProfitLoss: 100 }, { ...own, MinorityInterest: 4 }, [], 'netIncome'), 100);
  assert.equal(only({ ProfitLoss: 100, [common]: 99.5, [preferred]: 0.5 }, others, [], 'netIncome'), 100);
  assert.equal(only({ ProfitLoss: 0, [common]: 80 }, own, [], 'netIncome'), 80);
  assert.equal(only({ ProfitLoss: 100 }, own, [IS('ProfitLoss'), IS(part, 'Less: share of others', 2)], 'netIncome'), 'only-with-the-share-of-minorities');
  const s = (eps) => ({ shares: { WeightedAverageNumberOfDilutedSharesOutstanding: 50, EarningsPerShareDiluted: eps } });
  assert.equal(only({ ProfitLoss: 100 }, others, [], 'netIncome', s(2)), 100);
  assert.equal(only({ ProfitLoss: 100 }, others, [], 'netIncome', s(1.6)), 'only-with-the-share-of-minorities');
});

test('discontinued operations belong to the operating cash flow', () => {
  const going = 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations', ended = 'CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations';
  assert.equal(only({ [going]: 40, [ended]: 5 }, {}, [CF(going), CF(ended)], 'operatingCashFlow'), 45);
  assert.equal(only({ [going]: 40 }, {}, [CF(going), CF(ended)], 'operatingCashFlow'), 'discontinued-part-without-a-figure');
});

test('capex: no part, no net figure, no payment with a minus', () => {
  const land = 'PaymentsToAcquireLand', plant = 'PaymentsToAcquireBuildings', main = 'PaymentsToAcquirePropertyPlantAndEquipment';
  assert.equal(only({ [land]: 3 }, {}, [CF(land)], 'capex'), 3);
  assert.equal(only({ [land]: 3, [plant]: 4 }, {}, [CF(land), CF(plant)], 'capex'), 'several-rows-of-investment');
  assert.equal(only({ [land]: 3, [plant]: 4 }, {}, [CF(land, 'Capital expenditures'), CF(plant)], 'capex'), 3);
  assert.equal(only({ PaymentsForProceedsFromProductiveAssets: 3 }, {}, [CF('PaymentsForProceedsFromProductiveAssets')], 'capex'), 'only-net-of-sales');
  assert.equal(only({ [land]: 3 }, {}, [CF(land), CF('Additions', 'Additions to property and equipment', 2, 1)], 'capex'), 'own-tag-of-the-filer');
  assert.equal(only({ [land]: 3 }, {}, [CF(land, 'Utility construction expenditures'), CF('OtherConstruction', 'Other construction expenditures', 2, 1)], 'capex'), 'own-tag-of-the-filer');
  assert.equal(only({ [main]: -3 }, {}, [CF(main)], 'capex'), 'payment-with-a-minus');
});

test('capex: the row called capital expenditures goes before a purchase of a business or a plant, whatever the tags', () => {
  const main = 'PaymentsToAcquirePropertyPlantAndEquipment', wide = 'PaymentsToAcquireProductiveAssets', row = 'PaymentsForConstructionInProcess';
  assert.equal(only({ [main]: 1, [row]: 9 }, {}, [CF(main, 'Acquisitions of Assets', 2), CF(row, 'Construction expenditures')], 'capex'), 9);
  assert.equal(only({ [main]: 1, [wide]: 9 }, {}, [CF(main, 'Acquisition of generation assets'), CF(wide, 'Utility capital/construction expenditures', 2)], 'capex'), 9);
  assert.equal(only({ [main]: 1, [wide]: 9 }, {}, [CF(main, 'Purchase of land and buildings'), CF(wide, 'Capital expenditures', 2)], 'capex'), 9);
  assert.equal(only({ [main]: 1 }, {}, [CF(main, 'Capital expenditures for acquisitions')], 'capex'), 'only-purchases-of-businesses-or-plants');
  assert.equal(only({ PaymentsToAcquireOilAndGasProperty: 1 }, {}, [CF('PaymentsToAcquireOilAndGasProperty', 'Acquisition of offshore interests')], 'capex'), 'not-reported');
  assert.equal(only({ [main]: 5 }, {}, [CF(main, 'Acquisition of property and equipment')], 'capex'), 5);
  assert.equal(only({ PaymentsToAcquireLand: 3 }, {}, [CF('PaymentsToAcquireLand'), CF('PaymentsToAcquireRealEstate', 'Additions to properties', 2)], 'capex'), 'row-outside-the-known-tags');
});

test('capex: a lone row for other things or a printed nought beside a payment is a part', () => {
  const rest = 'PaymentsToAcquireOtherProductiveAssets', kind = 'PaymentsToAcquireOtherPropertyPlantAndEquipment', main = 'PaymentsToAcquireProductiveAssets', part = 'may-be-one-part-of-the-capital-expenditures';
  assert.equal(only({ [kind]: 5 }, {}, [CF(kind, 'Other property and equipment')], 'capex'), part);
  assert.equal(only({ [rest]: 5 }, {}, [CF(rest, 'Purchase of assembled workforce')], 'capex'), part);
  assert.equal(only({ [rest]: 5 }, {}, [CF(rest, 'Capital expenditures')], 'capex'), 5);
  assert.equal(only({ [rest]: 5 }, {}, [CF(rest, 'Capital spending')], 'capex'), 5);
  assert.equal(only({ [kind]: 5 }, {}, [CF(kind, 'Utility construction and acquisition expenditures')], 'capex'), 5);
  assert.equal(only({ [main]: 0, PaymentsForCapitalImprovements: 5 }, {}, [CF(main, 'Purchase of property'), CF('PaymentsForCapitalImprovements', 'Improvements', 2)], 'capex'), part);
  assert.equal(only({ [main]: 0 }, {}, [CF(main, 'Purchase of property')], 'capex'), 0);
  // The row called capital expenditures stands beside additions to loans, intangible assets or taxes on property.
  assert.equal(only({ [kind]: 5 }, {}, [CF(kind, 'Capital expenditures'), CF('PaymentsToAcquireIntangibleAssets', 'Additions to intangibles', 2), CF('PropertyTaxes', 'Property Taxes', 3, 1)], 'capex'), 5);
  assert.equal(only({ PaymentsToAcquireLand: 5 }, {}, [CF('PaymentsToAcquireLand'), CF('PaymentsToAcquireLoansReceivable', 'Additions to loan receivables', 2)], 'capex'), 5);
});

test('a depreciation with a minus is none', () => {
  assert.equal(only({ DepreciationDepletionAndAmortization: -3 }, {}, [CF('DepreciationDepletionAndAmortization')], 'depreciation'), 'amount-with-a-minus');
});

test('total debt: every printed debt row is counted or the total stays empty', () => {
  const sheet = [BS('Assets', 'Total assets', 10), BS('LiabilitiesCurrent', 'Total current liabilities', 30)];
  const long = BS('LongTermDebtNoncurrent', 'Long-term debt', 40), due = BS('LongTermDebtCurrent', 'Current portion of long-term debt', 21), paper = BS('CommercialPaper', 'Commercial paper', 20), current = BS('DebtCurrent', 'Total current debt', 25);
  assert.equal(only({}, { LongTermDebtNoncurrent: 50, LongTermDebtCurrent: 5, CommercialPaper: 2 }, [...sheet, long, due, paper], 'totalDebt'), 57);
  assert.equal(only({}, { LongTermDebtNoncurrent: 50, LongTermDebtCurrent: 5, CommercialPaper: 2, DebtCurrent: 9 }, [...sheet, long, due, paper, current], 'totalDebt'), 59);
  assert.equal(only({}, { LongTermDebtNoncurrent: 50, LongTermDebtCurrent: 5, CommercialPaper: 6, DebtCurrent: 9 }, [...sheet, long, due, paper, current], 'totalDebt'), 'current-debt-rows-overlap');
  assert.equal(only({}, { LongTermDebtNoncurrent: 50 }, [...sheet, long], 'totalDebt'), 'only-long-term-debt-on-the-statement');
  assert.equal(only({}, { LongTermDebtNoncurrent: 50, LongTermDebtCurrent: 5 }, [...sheet, long], 'totalDebt'), 55);
  assert.equal(only({}, { LongTermDebtNoncurrent: 50, LongTermDebtCurrent: 5 }, [...sheet, long, due, BS('HotelLoan', 'Mortgage loan on the hotel', 41, 1)], 'totalDebt'), 'printed-debt-row-not-counted');
  assert.equal(only({}, { LongTermDebtNoncurrent: 50 }, [...sheet, long, due], 'totalDebt'), 'printed-row-without-a-figure');
  assert.equal(only({}, {}, sheet, 'totalDebt'), 'no-debt-on-the-statement');
  assert.equal(only({}, { LongTermDebtNoncurrent: 50, LongTermDebtCurrent: 5 }, [], 'totalDebt'), 'statement-rows-unknown');
});

test('a current debt of a note that is smaller than the printed short-term debt is another amount', () => {
  const sheet = [BS('Assets', 'Total assets', 10), BS('ShortTermBorrowings', 'Loans payable', 20), BS('LiabilitiesCurrent', 'Total current liabilities', 30)];
  assert.equal(only({}, { ShortTermBorrowings: 38, DebtCurrent: 36 }, sheet, 'currentDebt'), 'not-on-the-statement');
  assert.equal(only({}, { ShortTermBorrowings: 38, DebtCurrent: 40 }, sheet, 'currentDebt'), 40);
});

test('a finance lease with one half only stays empty and never joins the debt', () => {
  assert.equal(only({}, { FinanceLeaseLiabilityCurrent: 4 }, [], 'financeLeases'), 'only-one-part-of-the-leases');
  assert.equal(only({}, { FinanceLeaseLiabilityCurrent: 4, FinanceLeaseLiabilityNoncurrent: 6 }, [], 'financeLeases'), 10);
});

test('cash together with securities or restricted money is not the cash', () => {
  assert.equal(only({}, { CashCashEquivalentsAndShortTermInvestments: 30 }, [BS('CashCashEquivalentsAndShortTermInvestments')], 'cash'), 'only-together-with-other-money');
});

test('interest: net or negative figures are no expense', () => {
  assert.equal(only({ InterestIncomeExpenseNet: -4 }, {}, [], 'interestExpense'), 'only-net-of-interest-income');
  assert.equal(only({ InterestExpense: -4 }, {}, [], 'interestExpense'), 'expense-with-a-minus');
  assert.equal(only({ InterestExpenseDebt: 4, InterestExpenseOther: 1 }, {}, [], 'interestExpense'), 'only-parts-of-the-interest');
});

test('domestic and foreign pretax income count only when they give the net income', () => {
  const p = 'IncomeLossFromContinuingOperationsBeforeIncomeTaxes';
  assert.equal(only({ [p + 'Domestic']: 60, [p + 'Foreign']: 40, NetIncomeLoss: 93 }, {}, [], 'pretaxIncome'), 100);
  assert.equal(only({ [p + 'Domestic']: 60, [p + 'Foreign']: 40, NetIncomeLoss: 70 }, {}, [], 'pretaxIncome'), 'only-by-domestic-and-foreign');
});

test('a share count in thousands is refused against earnings per share', () => {
  const s = { WeightedAverageNumberOfDilutedSharesOutstanding: 500, EarningsPerShareDiluted: 2 };
  assert.equal(only({ NetIncomeLoss: 1000000 }, {}, [], 'dilutedShares', { shares: s }), 'count-in-another-unit');
  assert.equal(only({ NetIncomeLoss: 1000 }, {}, [], 'dilutedShares', { shares: s }), 500);
});

test('basic and diluted counts that cannot both be right stand only where the earnings per share confirm them', () => {
  const s = { WeightedAverageNumberOfDilutedSharesOutstanding: 500, WeightedAverageNumberOfSharesOutstandingBasic: 50 };
  const both = (shares, field) => only({ NetIncomeLoss: 1000 }, {}, [], field, { shares });
  assert.equal(both(s, 'dilutedShares'), 'basic-and-diluted-counts-disagree');
  assert.equal(both({ ...s, EarningsPerShareDiluted: 2, EarningsPerShareBasic: 2 }, 'dilutedShares'), 500);
  assert.equal(both({ ...s, EarningsPerShareDiluted: 2, EarningsPerShareBasic: 2 }, 'basicShares'), 'basic-and-diluted-counts-disagree');
  assert.equal(both({ WeightedAverageNumberOfDilutedSharesOutstanding: 25000, WeightedAverageNumberOfSharesOutstandingBasic: 50, EarningsPerShareDiluted: 0.04 }, 'dilutedShares'), 'basic-and-diluted-counts-disagree');
  assert.equal(both({ ...s, WeightedAverageNumberOfSharesOutstandingBasic: 480 }, 'basicShares'), 480);
});

test('a count a thousand times off the years beside it is refused', () => {
  const row = run([[2018, 500e3], [2019, 510], [2020, 520e3], [2021, 530e3]].map(([y, n]) => report(y, {}, {}, [], { shares: { WeightedAverageNumberOfDilutedSharesOutstanding: n } })));
  assert.equal(why(row, '2019-12-31', 'dilutedShares'), 'count-in-another-unit');
  assert.equal(year(row, '2020-12-31').f.dilutedShares.v, 520e3);
});

test('versions in another unit are left out, or the cell stays empty', () => {
  const more = (v, y = 2018) => ({ more: [['NetIncomeLoss', ...Y(y), v]] });
  const three = run([report(2018, { NetIncomeLoss: 5000 }), report(2019, { NetIncomeLoss: 6000 }, {}, [], more(5000)), report(2020, { NetIncomeLoss: 7000 }, {}, [], more(5))]);
  assert.equal(year(three, '2018-12-31').f.netIncome.v, 5000);
  const two = run([report(2018, { NetIncomeLoss: 5000 }), report(2019, { NetIncomeLoss: 6000 }, {}, [], more(5))]);
  assert.equal(why(two, '2018-12-31', 'netIncome'), 'filings-in-different-units');
});

test('two different figures for one row of one filing give none, a rounded one gives way to the exact one', () => {
  for (const [a, b] of [[1230, 1234], [1234, 1230]]) assert.equal(only({ NetIncomeLoss: a }, {}, [], 'netIncome', { more: [['NetIncomeLoss', ...Y(2020), b]] }), 1234);
  assert.equal(only({ NetIncomeLoss: 50 }, {}, [], 'netIncome', { more: [['NetIncomeLoss', ...Y(2020), 80]] }), 'two-values-in-one-filing');
});

test('years with the same share count to the last share are counted', () => {
  const s = (n) => ({ shares: { WeightedAverageNumberOfDilutedSharesOutstanding: n } });
  assert.equal(run([2016, 2017, 2018, 2019, 2020].map((y) => report(y, { NetIncomeLoss: y }, {}, [], s(y < 2018 ? 90 + y : 500)))).shareFrozenYears, 3);
  assert.equal(run([2018, 2019, 2020].map((y) => report(y, { NetIncomeLoss: y }))).shareFrozenYears, 0);
});

const D = 'WeightedAverageNumberOfDilutedSharesOutstanding', E = 'EarningsPerShareDiluted';
const again = (n, eps, y = 2018) => ({ shares: { [D]: 220, [E]: 1 }, more: [[D, ...Y(y), n, 'shares'], [E, ...Y(y), eps, 'USD/shares']] });
test('a restated count is a split only when the earnings per share move against it', () => {
  const first = report(2018, { NetIncomeLoss: 200 }, {}, [], { shares: { [D]: 100, [E]: 2 } });
  assert.deepEqual(run([first, report(2019, { NetIncomeLoss: 220 }, {}, [], again(200, 1))]).splits.map((s) => s.factor), [2]);
  assert.deepEqual(run([first, report(2019, { NetIncomeLoss: 220 }, {}, [], again(200, 2))]).splits, []);
  assert.deepEqual(run([first, report(2019, { NetIncomeLoss: 220 }, {}, [], again(137, 1.46))]).splits, []);
  // Two restated periods show nothing while the earnings per share stay as they were.
  const two = (n, eps) => [[D, ...Y(2017), n, 'shares'], [E, ...Y(2017), eps, 'USD/shares']], twice = again(200, 2);
  assert.deepEqual(run([{ ...report(2018, { NetIncomeLoss: 200 }, {}, [], { shares: { [D]: 100, [E]: 2 }, more: two(100, 2) }) }, report(2019, { NetIncomeLoss: 220 }, {}, [], { ...twice, more: [...twice.more, ...two(200, 2)] })]).splits, []);
});

test('split factors', () => {
  assert.deepEqual([2, 0.1, 1.5, 1.05, 1.37, 1, 0].map(H.splitFactor), [2, 0.1, 1.5, 1.05, null, null, null]);
});

test('a count filed between the two days of a split is not adjusted', () => {
  const splits = [{ betweenFiled: ['2019-02-01', '2019-08-01'], factor: 2 }];
  assert.deepEqual(['2019-02-01', '2019-05-01', '2019-08-01'].map((d) => H.adjustForSplits(100, d, splits)), [200, null, 100]);
});

test('registrants are joined on their figures, never on total assets alone', () => {
  const old = { cik: '0000000001', firstReport: '2010-01-01', firstYear: '2009-12-31', assets: ['2014-12-31|5000000'], flows: ['NetIncomeLoss|2014-12-31|9', 'ProfitLoss|2014-12-31|9'], accns: ['0000000001-15-000001'] };
  const now = { cik: '0000000002', firstReport: '2016-02-01', firstYear: '2015-12-31', assets: ['2014-12-31|5000000'], flows: old.flows, accns: ['0000000002-16-000001'] };
  assert.ok(H.continues(now, old));
  assert.equal(H.continues({ ...now, flows: [] }, old), null);
  assert.equal(H.continues({ ...now, assets: ['2014-12-31|6000000'] }, old), null);
  assert.equal(H.continues(old, now), null);
});

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
