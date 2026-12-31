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
const historyOf = (cik, only) => { const x = fixture(cik, only); return H.annualHistory(x.facts, { rows: x.rows, figures: x.figures }); };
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
  // -745 less 523 for outside owners and 40 of "preferred dividends attributable to redeemable noncontrolling interest", theirs too: -1,308, which over 1,039 million shares is the printed -1.26.
  printed(row, '2014-12-31', M, { netIncome: -1308 });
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

test('a lone later nought against an amount is no figure, and the amount is none either (Kite Realty 0001286043-19-000021 prints 174,564 for 2016 and tags 0)', () => {
  const row = historyOf(1286043);
  assert.deepEqual([year(row, '2016-12-31').f.depreciation.v, why(row, '2016-12-31', 'depreciation')], [null, 'nought-against-an-amount-in-another-report']);
  assert.equal(year(row, '2017-12-31').f.depreciation.v, 172091000);
});

// Rows with a figure in the filing: what the statement prints under any name is found, and what it does not print keeps its reason.

test('short-term investments under any tag (NIKE 10-K 0000320187-26-000088, -23-000039; NVIDIA 0001045810-26-000021; Mastercard 0001141391-26-000013)', () => {
  const nike = historyOf('nike');
  printed(nike, '2026-05-31', M, { shortTermInvestments: 1464 });
  printed(nike, '2025-05-31', M, { shortTermInvestments: 1687 });
  printed(nike, '2023-05-31', M, { shortTermInvestments: 3234 });
  printed(nike, '2022-05-31', M, { shortTermInvestments: 4423 });
  printed(historyOf('nvidia'), '2026-01-25', M, { shortTermInvestments: 51951 });
  printed(historyOf('nvidia'), '2025-01-26', M, { shortTermInvestments: 34621 });
  printed(historyOf('mastercard'), '2025-12-31', M, { shortTermInvestments: 332 });
});

test('short-term investments under any tag (Visa 10-K 0001403161-23-000099, -25-000089; Lam Research 0000707549-20-000138; Procter & Gamble 0000080424-19-000050)', () => {
  printed(historyOf('visa'), '2023-09-30', M, { shortTermInvestments: 3842 });
  printed(historyOf('visa'), '2025-09-30', M, { shortTermInvestments: 1833 });
  printed(historyOf('lam'), '2020-06-28', 1e3, { shortTermInvestments: 1795080 });
  printed(historyOf('lam'), '2019-06-30', 1e3, { shortTermInvestments: 1772984 });
  printed(historyOf('procter'), '2019-06-30', M, { shortTermInvestments: 6048 });
  assert.equal(why(historyOf('procter'), '2026-06-30', 'shortTermInvestments'), 'not-on-the-statement');
});

test('an amount in the column beside it does not make an empty cell a nought (Monster 10-K 0001104659-26-020831: long-term debt, a dash in 2025 that SEC’s data do not hold, 373,951 in 2024)', () => {
  const row = historyOf('monster');
  printed(row, '2025-12-31', 1e3, { totalDebt: null, longTermDebt: null });
  assert.equal(why(row, '2025-12-31', 'totalDebt'), 'printed-row-without-a-figure');
  printed(row, '2024-12-31', 1e3, { totalDebt: 373951 });
});

test('debt printed by division, purchases printed in two rows (Caterpillar 10-K 0000018230-26-000008: 5,514 + 7,120 + 30,696; 2,821 + 1,465)', () => {
  const row = historyOf('caterpillar');
  printed(row, '2025-12-31', M, { totalDebt: 43330, capex: 4286 });
  printed(row, '2024-12-31', M, { totalDebt: 38409, capex: 3215 });
  printed(row, '2023-12-31', M, { capex: 3092 });
});

test('purchases of two kinds are added (Zimmer Biomet 10-K 0001193125-26-059853: 300.5 + 224.5; Camping World 0001104659-26-021548: 129,442 + 122,842)', () => {
  printed(historyOf('zimmer'), '2025-12-31', 1e5, { capex: 5250 });
  printed(historyOf('zimmer'), '2023-12-31', 1e5, { capex: 6028 });
  printed(historyOf('campingworld'), '2025-12-31', 1e3, { capex: 252284 });
  printed(historyOf('campingworld'), '2024-12-31', 1e3, { capex: 100439 });
});

test('a row that leaves something out and the row for it (Workday 10-K 0001327811-17-000008: 120,813 + 106,997; Penn National 0001047469-14-001467: 119,051 + 80,862)', () => {
  printed(historyOf('workday'), '2017-01-31', 1e3, { capex: 227810 });
  printed(historyOf('workday'), '2016-01-31', 1e3, { capex: 133667 });
  printed(historyOf('penn'), '2013-12-31', 1e3, { capex: 199913 });
  printed(historyOf('penn'), '2012-12-31', 1e3, { capex: 472985 });
});

test('capital expenditures under the filer\'s own tag (NVIDIA 10-K 0001045810-21-000010; Dominion 0000950170-25-028387; Deluxe 0000027996-22-000078; Greif 0000043920-24-000056)', () => {
  printed(historyOf('nvidia'), '2021-01-31', M, { capex: 1128 });
  printed(historyOf('nvidia'), '2019-01-27', M, { capex: 600 });
  printed(historyOf('dominion'), '2024-12-31', M, { capex: 12198 });
  printed(historyOf('deluxe'), '2021-12-31', 1e3, { capex: 109140 });
  printed(historyOf('greif'), '2024-10-31', 1e5, { capex: 1865 });
  printed(historyOf('greif'), '2022-10-31', 1e5, { capex: 1763 });
});

test('a row whose tag names another purchase than its label (Microchip 10-K 0000827054-17-000098: 75,310; 97,895)', () => {
  printed(historyOf('microchip'), '2017-03-31', 1e3, { capex: 75310 });
  printed(historyOf('microchip'), '2016-03-31', 1e3, { capex: 97895 });
});

test('several rows of building work are no single figure (Highwoods 10-K 0000921082-26-000005)', () => {
  assert.equal(why(historyOf('highwoods'), '2025-12-31', 'capex'), 'several-rows-of-investment');
});

test('every printed row of debt is counted (Dominion 10-K 0000950170-25-028387: 1,725 + 2,500 + 37,525; Evergy 0001711269-26-000017: 367.0 + 1,394.0 + 402.0 + 13,039.2)', () => {
  printed(historyOf('dominion'), '2024-12-31', M, { totalDebt: 41750, longTermDebt: 37525 });
  printed(historyOf('dominion'), '2023-12-31', M, { totalDebt: 44243 });
  printed(historyOf('evergy'), '2025-12-31', 1e5, { totalDebt: 152022 });
  printed(historyOf('evergy'), '2024-12-31', 1e5, { totalDebt: 140695 });
});

test('every printed row of debt is counted (Applied Optoelectronics 10-K 0001437749-26-005875: 33,975 + 129,829; Trinity 0000099780-14-000019: 419.0 + 1,314.7 + 1,256.1)', () => {
  printed(historyOf('aaoi'), '2025-12-31', 1e3, { totalDebt: 163804 });
  printed(historyOf('aaoi'), '2024-12-31', 1e3, { totalDebt: 161180 });
  printed(historyOf('trinity'), '2013-12-31', 1e5, { totalDebt: 29898 });
  printed(historyOf('trinity'), '2012-12-31', 1e5, { totalDebt: 30550 });
});

test('cash printed alone under the tag for cash with restricted cash (Procter & Gamble 10-K 0000080424-26-000103: 9,942; debt 11,296 + 22,842)', () => {
  const row = historyOf('procter');
  printed(row, '2026-06-30', M, { cash: 9942, totalDebt: 34138, longTermDebt: 22842, currentDebt: 11296 });
  printed(row, '2025-06-30', M, { cash: 9556, totalDebt: 34508 });
  printed(row, '2019-06-30', M, { totalDebt: 30092 });
});

test('principal, issuance costs and net amount are one borrowing (FS Bancorp 10-K 0001437749-26-008243: 129,305 + 50,000 less 339)', () => {
  printed(historyOf('fsbancorp'), '2025-12-31', 1e3, { totalDebt: 178966 });
  printed(historyOf('fsbancorp'), '2024-12-31', 1e3, { totalDebt: 357400 });
});

test('labels and tags of two rows crosswise in SEC\'s sets give no debt (Dycom 10-K 0000067215-20-000012); the report before has it (-19-000008: 5,625 + 867,574)', () => {
  assert.equal(why(historyOf('dycom', ['0000067215-20-000012']), '2020-01-25', 'totalDebt'), 'printed-debt-row-not-counted');
  printed(historyOf('dycom'), '2019-01-26', 1e3, { totalDebt: 873199, capex: 164963 });
});

test('a borrowing out of its place in SEC\'s sets leaves the total open (PulteGroup 10-K 0000822416-23-000007: 586,711 beside 2,045,527)', () => {
  assert.equal(why(historyOf('pulte'), '2022-12-31', 'totalDebt'), 'printed-debt-row-not-counted');
});

test('obligations that hold operating leases are no debt (Watsco 10-K 0001193125-20-056004: 69,421 with 68,199 of leases)', () => {
  const row = historyOf('watsco');
  assert.deepEqual(['totalDebt', 'currentDebt'].map((f) => why(row, '2019-12-31', f)), ['printed-debt-row-not-counted', 'printed-debt-row-not-counted']);
});

test('diluted shares: millions, one count for basic and diluted, class A as converted (McDonald\'s 10-K 0000063908-26-000035; EverQuote 0001193125-22-054390; Visa 0001403161-23-000099)', () => {
  printed(historyOf('mcdonalds'), '2025-12-31', 1e5, { dilutedShares: 7164 });
  printed(historyOf('mcdonalds'), '2023-12-31', 1e5, { dilutedShares: 7323 });
  printed(historyOf('everquote'), '2021-12-31', 1e3, { dilutedShares: 29088 });
  printed(historyOf('everquote'), '2019-12-31', 1e3, { dilutedShares: 25759 });
  printed(historyOf('visa'), '2023-09-30', M, { dilutedShares: 2085 });
  printed(historyOf('visa'), '2021-09-30', M, { dilutedShares: 2188 });
});

test('a row of its own that equals two others by chance (NextEra 10-K 0000753308-19-000039), notes due from affiliates (Life360 0001581760-23-000031)', () => {
  printed(historyOf('nextera'), '2018-12-31', M, { shortTermBorrowings: 2749 + 5465, currentDebt: 2716, longTermDebt: 26782, totalDebt: 2749 + 5465 + 2716 + 26782 });
  printed(historyOf('life360'), '2022-12-31', 1e3, { currentDebt: 3513, longTermDebt: 4060, totalDebt: 7573 });
});

test('a split of a filer that printed its counts by class only (Alphabet 10-K 0001652044-22-000019: 112.20, 58.61; -23-000016: 5.61, 2.93; net income 76,033 in both)', () => {
  const row = historyOf('alphabetsplit');
  assert.deepEqual(row.splits.map((s) => [s.factor, ...s.betweenFiled]), [[20, '2022-02-02', '2023-02-03']]);
  printed(row, '2021-12-31', M, { netIncome: 76033 });
});

test('counts by class in a note only stay empty (Greif 10-K 0000043920-24-000056; Alphabet 0001652044-21-000010)', () => {
  assert.equal(why(historyOf('greif'), '2024-10-31', 'dilutedShares'), 'only-by-class-of-shares');
  assert.equal(year(historyOf('alphabet'), '2020-12-31').f.dilutedShares.v, null);
});

test('interest after interest income changes its sign with the printed row (NIKE 10-K 0000320187-22-000038: 205, 262, 89; -23-000039: (6); -26-000088: (50), (107), (161))', () => {
  const row = historyOf('nike');
  for (const [end, v] of Object.entries({ '2026-05-31': -50, '2025-05-31': -107, '2024-05-31': -161, '2023-05-31': -6, '2022-05-31': 205, '2021-05-31': 262, '2020-05-31': 89 })) printed(row, end, M, { interestExpenseNet: v, interestExpense: null });
  printed(row, '2026-05-31', M, { pretaxIncome: 3900, operatingIncome: null });
});

test('interest after interest income changes its sign with the printed row (Texas Roadhouse 10-K 0001558370-21-001970: 4,091, (1,514), 591)', () => {
  const row = historyOf('texasroadhouse');
  printed(row, '2020-12-29', 1e3, { interestExpenseNet: 4091 });
  printed(row, '2019-12-31', 1e3, { interestExpenseNet: -1514 });
  printed(row, '2018-12-25', 1e3, { interestExpenseNet: 591 });
  assert.equal(why(row, '2020-12-29', 'interestExpense'), 'only-net-of-interest-income');
});

test('income before taxes where no operating line is printed (Ryder 10-K 0000085961-26-000007: 685, 661, 618)', () => {
  const row = historyOf('ryder');
  for (const [end, v] of [['2025-12-31', 685], ['2024-12-31', 661], ['2023-12-31', 618]]) printed(row, end, M, { pretaxIncome: v, operatingIncome: null });
  assert.equal(why(row, '2025-12-31', 'operatingIncome'), 'no-such-line-on-the-statement');
});

// Part 2: rules on made-up filings

const Y = (y) => [y + '-01-01', y + '-12-31'];
const IS = (tag, label = tag, line = 1, own = 0) => ['IS', line, own, tag, label], BS = (tag, label = tag, line = 1, own = 0) => ['BS', line, own, tag, label], CF = (tag, label = tag, line = 1, own = 0) => ['CF', line, own, tag, label];
/** One annual report: flows and instants of its own year, more = facts of other periods [tag, start, end, value, unit]. */
function report(y, flows = {}, instants = {}, rows = [], { form = '10-K', filed = (y + 1) + '-02-15', more = [], shares = {}, figures } = {}) {
  const facts = {}, [start, end] = Y(y), put = (tag, unit, f) => ((facts[tag] ||= {})[unit] ||= []).push(f);
  for (const [t, v] of Object.entries({ IncomeTaxExpenseBenefit: 7, ...flows })) put(t, 'USD', [start, end, v]);
  for (const [t, v] of Object.entries({ Assets: 1000, ...instants })) put(t, 'USD', [null, end, v]);
  for (const [t, v] of Object.entries(shares)) put(t, /PerShare/.test(t) ? 'USD/shares' : 'shares', [start, end, v]);
  for (const [t, a, b, v, unit = 'USD'] of more) put(t, unit, [a, b, v]);
  return { form, filed, fy: y, facts, rows, ...(figures && { figures }) };
}
const run = (reports) => { const x = expand(1, 'Test', Object.fromEntries(reports.map((r, i) => ['0000000001-' + r.filed.slice(2, 4) + '-00000' + (i + 1), r]))); return H.annualHistory(x.facts, { rows: x.rows, figures: x.figures }); };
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

test('preferred dividends of a subsidiary go to outside owners too; what stands taken off above the net income is not taken off again', () => {
  const part = 'NetIncomeLossAttributableToNoncontrollingInterest', common = 'NetIncomeLossAvailableToCommonStockholdersBasic', pref = 'PreferredStockDividendsIncomeStatementImpact', held = { MinorityInterest: 50 }, none = 'only-with-the-share-of-minorities';
  const rows = [IS('ProfitLoss', 'Net loss', 1), IS(part, 'Net income attributable to noncontrolling interests', 2), IS(pref, 'Preferred dividends attributable to redeemable noncontrolling interest', 3), IS(common, 'Net loss attributable to common stockholders', 4)];
  // Freeport 2015, in millions.
  assert.equal(only({ ProfitLoss: -12089e6, [part]: 106e6, [pref]: 41e6, [common]: -12236e6 }, held, rows, 'netIncome'), -12236e6);
  assert.equal(only({ ProfitLoss: -12089e6, [part]: 106e6, [pref]: 41e6, [common]: -12300e6 }, held, rows, 'netIncome'), none);
  assert.equal(only({ ProfitLoss: -12089e6, [part]: 106e6, [pref]: 41e6 }, held, rows.slice(0, 3), 'netIncome'), none);
  // The parent's own preferred dividends are not taken off.
  const own = rows.map((x) => (x[3] === pref ? IS(pref, 'Preferred dividends', 3) : x));
  assert.equal(only({ ProfitLoss: 1000, [part]: 100, [pref]: 40, [common]: 860 }, held, own, 'netIncome'), 900);
  // "Net income", then the dividends of the subsidiary (PG&E); a row that is the parent's by name stands.
  const after = (label) => only({ NetIncomeLoss: 1000, [pref]: 14, [common]: 986 }, {}, [IS('NetIncomeLoss', label, 1), IS(pref, 'Preferred stock dividend requirement of subsidiary', 2), IS(common, 'Income available for common shareholders', 3)], 'netIncome');
  assert.deepEqual([after('Net income'), after('Net income attributable to shareholders')], [986, 1000]);
  // Analog Devices 2007: "Minority interest" above "Net income".
  const place = (line) => only({ ProfitLoss: 496907, [part]: -219 }, held, [IS(part, 'Minority interest', line), IS('ProfitLoss', 'Net income', 5)], 'netIncome');
  assert.deepEqual([place(6), place(2)], [497126, none]);
});

test('a net income tagged as the parent\'s that the statement contradicts', () => {
  const part = 'NetIncomeLossAttributableToNoncontrollingInterest', common = 'NetIncomeLossAvailableToCommonStockholdersBasic', held = { MinorityInterest: 50 }, none = 'only-with-the-share-of-minorities';
  const rows = (label = 'Net Income', line = 1) => [IS('NetIncomeLoss', label, line), IS(part, 'Net Income Attributable to Noncontrolling Interests', 2), IS(common, 'Net Income Attributable to Common Shareholders', 3)];
  const flows = { NetIncomeLoss: 1212686, [part]: 7519 };
  // Eversource 2020 (0000072741-23-000004), in thousands: the same figure for all owners and for the parent's.
  assert.equal(only({ ...flows, ProfitLoss: 1212686, [common]: 1205167 }, held, rows(), 'netIncome'), 1205167);
  // Eversource 2009: no row for all owners, the tag stands on "Net Income" above the part of the others.
  assert.equal(only({ ...flows, [common]: 1205167 }, held, rows(), 'netIncome'), 1205167);
  // Nothing tells, or neither fits.
  assert.equal(only(flows, held, rows().slice(0, 2), 'netIncome'), none);
  assert.equal(only({ ...flows, [common]: 1190000 }, held, rows(), 'netIncome'), none);
  // The figure for the common shares speaks for the tag; the row is the parent's by name; it stands below the others.
  assert.equal(only({ ...flows, [common]: 1212686 }, held, rows(), 'netIncome'), 1212686);
  assert.equal(only(flows, held, rows('Net income attributable to Eversource').slice(0, 2), 'netIncome'), 1212686);
  assert.equal(only({ ...flows, ProfitLoss: 1220205 }, held, rows('Net income', 4).slice(0, 2), 'netIncome'), 1212686);
});

test('the signs of one report must fit each other, and those of two reports too', () => {
  const D = 'EarningsPerShareDiluted', INV = 'NetCashProvidedByUsedInInvestingActivities', FIN = 'NetCashProvidedByUsedInFinancingActivities', CHANGE = 'CashAndCashEquivalentsPeriodIncreaseDecrease', PRE = 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', E20 = '2020-12-31', OPERATING_ = 'NetCashProvidedByUsedInOperatingActivities', SIGN = 'sign-against-the-other-figures-of-the-report', APART = 'reports-differ-by-the-sign';
  const is = [IS('NetIncomeLoss', 'Net loss', 3), IS(PRE, 'Loss before taxes', 1), IS('IncomeTaxExpenseBenefit', 'Taxes', 2)], pick = (flows, field, shares) => only(flows, {}, is, field, { shares });
  // Annexon 2021 to 2023: 130 of loss tagged as income before taxes. The loss per share tells which of the two is turned.
  assert.equal(pick({ NetIncomeLoss: -130, [PRE]: 130, IncomeTaxExpenseBenefit: 0 }, 'pretaxIncome', { [D]: -3 }), SIGN);
  assert.equal(pick({ NetIncomeLoss: -130, [PRE]: 130, IncomeTaxExpenseBenefit: 0 }, 'netIncome', { [D]: -3 }), -130);
  assert.equal(pick({ NetIncomeLoss: 130, [PRE]: -130, IncomeTaxExpenseBenefit: 0 }, 'netIncome', { [D]: -3 }), SIGN);
  // Hilton 2018: a tax of 309 with a minus; 1,078 less 309 is 769.
  assert.equal(pick({ NetIncomeLoss: 769, [PRE]: 1078, IncomeTaxExpenseBenefit: -309 }, 'incomeTax'), SIGN);
  assert.equal(pick({ NetIncomeLoss: 769, [PRE]: 1078, IncomeTaxExpenseBenefit: 309 }, 'incomeTax'), 309);
  // Edgewell 2023: 216 in the first report, -216 in the second; what the cash did settles it, or nothing does.
  const year20 = (v, proof) => [[OPERATING_, ...Y(2020), v], ...(proof ? [[INV, ...Y(2020), -50], [FIN, ...Y(2020), -100], [CHANGE, ...Y(2020), 66]] : [])];
  const cash = (proof) => { const row = run([report(2020, { [OPERATING_]: 216, ...(proof && { [INV]: -50, [FIN]: -100, [CHANGE]: 66 }) }), report(2021, {}, {}, [], { more: year20(-216, proof) })]); return year(row, E20).f.operatingCashFlow.v ?? why(row, E20, 'operatingCashFlow'); };
  assert.deepEqual([cash(true), cash(false)], [216, APART]);
});

test('a column of another year, and the results of another business, are not read', () => {
  const E20 = '2020-12-31', OPERATING_ = 'NetCashProvidedByUsedInOperatingActivities';
  const full = (y, k) => ({ Revenues: 8525 * k, NetIncomeLoss: 145 * k, [OPERATING_]: 377 * k }), more = (y, f) => Object.entries(f).map(([t, v]) => [t, ...Y(y), v]);
  // R F Industries: the report of 2023 gives 2023 as it is and tags the same amounts as 2022.
  const slip = run([report(2020, full(2020, 1)), report(2021, full(2021, 3), {}, [], { more: more(2020, full(2021, 3)) })]);
  assert.deepEqual(['netIncome', 'operatingCashFlow'].map((k) => year(slip, E20).f[k].v), [145, 377]);
  // A restatement to another amount stands.
  assert.equal(year(run([report(2020, full(2020, 1)), report(2021, full(2021, 3), {}, [], { more: more(2020, { NetIncomeLoss: 151 }) })]), E20).f.netIncome.v, 151);
  // EchoStar 2021: after a merger the results of the joined business; the balance sheet of the old one does not go with them.
  const joined = (extra) => run([report(2020, full(2020, 1), { Assets: 6045 }), report(2022, full(2022, 7), { Assets: 57000 }, [], { more: more(2020, { ...full(2020, 11), ...extra }) })]);
  const whole = joined({});
  assert.deepEqual([...['netIncome', 'operatingCashFlow', 'assets'].map((k) => year(whole, E20).f[k].v), why(whole, E20, 'assets')], [145 * 11, 377 * 11, null, 'another-business-than-in-the-newest-report']);
  assert.deepEqual(['operatingCashFlow', 'assets'].map((k) => year(joined({ NetIncomeLoss: 145 }), E20).f[k].v), [377 * 11, 6045]);
  // The same cash and nearly the same net income: a restatement of one business (Cardinal Health 2022).
  const cash = 'CashAndCashEquivalentsAtCarryingValue', again = (n, c) => year(run([report(2020, { ...full(2020, 1), NetIncomeLoss: 9380 }, { Assets: 6045, [cash]: 4717 }), report(2022, full(2022, 7), { Assets: 57000 }, [], { more: [...more(2020, { ...full(2020, 11), NetIncomeLoss: n }), [cash, null, E20, c]] })]), E20).f.assets.v;
  assert.deepEqual([again(9330, 4717), again(9330, 5123), again(5012, 5123)], [6045, null, null]);
  // Crane NXT 0001628280-24-006375: 2,129.4 million of assets at the end of 2022 and of 2023, 1,345.6 owed and 783.8 of equity at the end of 2022.
  const twice = (Liabilities) => year(run([report(2020, {}, { Assets: 4390 }), report(2021, {}, { Assets: 21294 }, [], { more: [['Assets', null, E20, 21294], ['Liabilities', null, E20, Liabilities], ['StockholdersEquity', null, E20, 7838]] })]), E20).f.assets.v;
  assert.deepEqual([twice(13456), twice(9999)], [21294, 4390]);
});

test('no debt above all that is owed, none in bankruptcy, no balance sheet without assets, no equity with the part of others', () => {
  const rows = [BS('LongTermDebt', 'Long-term debt', 5), BS('Liabilities', 'Total liabilities', 6)], debt = (instants) => only({}, { Assets: 900, ...instants }, rows, 'totalDebt');
  assert.deepEqual([debt({ LongTermDebt: 500, Liabilities: 600 }), debt({ LongTermDebt: 700, Liabilities: 600 }), debt({ LongTermDebt: 700, StockholdersEquity: 300 })], [500, 'more-than-all-liabilities', 'more-than-all-liabilities']);
  assert.equal(debt({ LongTermDebt: 0, Liabilities: 600, LiabilitiesSubjectToCompromise: 400 }), 'liabilities-subject-to-compromise');
  // An environmental reserve or the end of a contract under a name of that family is no bankruptcy (Federal Signal 2016, Radiant Logistics 2018).
  for (const t of ['EnvironmentalContingencies', 'EarlyContractTerminationFees']) assert.equal(only({}, { Assets: 900, LongTermDebt: 500, Liabilities: 600, ['LiabilitiesSubjectToCompromise' + t]: 4 }, [BS('LongTermDebt', 'Long-term debt', 5), BS('Liabilities', 'Total liabilities', 6)], 'totalDebt'), 500, t);
  assert.equal(only({}, { Assets: 0, StockholdersEquity: 5 }, rows, 'equity'), 'no-assets-on-the-balance-sheet');
  const all = 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', sheet = [BS('Assets', 'Total assets', 1), BS(all, 'Total equity', 9)], held = (extra, more = [], flows = {}) => only(flows, { Assets: 900, [all]: 500, ...extra }, [...sheet, ...more], 'equity');
  // Plains GP: the row of the others has a tag of its own.
  assert.equal(held({ NoncontrollingInterestInPartnership: 400 }, [BS('NoncontrollingInterestInPartnership', 'Noncontrolling interests', 8)]), 'only-with-the-share-of-minorities');
  assert.equal(held({}), 500);
});

test('an amount above assets and sales that stands a thousand times apart from the year beside it is in another unit', () => {
  const pay = 'ShareBasedCompensation', E20 = '2020-12-31', of = (a, b) => run([report(2019, { [pay]: a }), report(2020, { [pay]: b })]);
  const row = of(14, 14213);
  assert.deepEqual([year(row, E20).f.shareBasedCompensation.v, why(row, E20, 'shareBasedCompensation'), year(row, '2019-12-31').f.shareBasedCompensation.v], [null, 'amount-in-another-unit', 14]);
  assert.equal(year(of(1400, 14213), E20).f.shareBasedCompensation.v, 14213);
});

test('parts in a foreign currency leave a row open, whichever other row shows the axis to be complete', () => {
  const E20 = '2020-12-31', part = (tag, name, v, unit = 'USD') => [tag, E20, 0, unit, 'Currency=' + name, v], rows = [BS('Assets', 'Total assets', 1), BS('LineOfCredit', 'Credit line', 5), BS('Liabilities', 'Total liabilities', 9)];
  const of = (list) => only({}, { Assets: 1000, Liabilities: 700 }, rows, 'totalDebt', { figures: [part('Assets', 'A', 600), part('Assets', 'B', 400), part('LineOfCredit', 'A', 30), part('LineOfCredit', 'B', 10), ...list] });
  assert.equal(of([]), 40);
  assert.equal(typeof of([part('LineOfCredit', 'C', 4000, 'JPY')]), 'string');
});

test('a newer annual report that company facts lack is named', () => {
  const x = expand(1, 'Test', { '0000000001-21-000001': report(2020, { NetIncomeLoss: 5 }) }), of = (end) => H.annualHistory(x.facts, { rows: x.rows, figures: { '0000000001-22-000001': [{ tag: 'Assets', end, flow: false, unit: 'USD', part: '~parts', val: null }] } }).gaps.filter((g) => g.field === '*');
  assert.deepEqual(of('2021-12-31'), [{ field: '*', end: '2020-12-31', reason: 'newer-annual-report-not-in-company-facts:2021-12-31' }]);
  assert.deepEqual(of('2020-12-31'), []);
  // One report for two registrants, filed under the number of the other one (EIDP in Corteva's report).
  const joint = (accn, end) => H.annualHistory(x.facts, { rows: x.rows, joint: [{ accn, end }] }).gaps.filter((g) => g.field === '*').map((g) => g.reason);
  assert.deepEqual([joint('0000000002-22-000001', '2021-12-31'), joint('0000000002-22-000001', '2020-12-31'), joint('0000000001-21-000001', '2021-12-31')], [['newer-annual-report-not-in-company-facts:2021-12-31'], [], []]);
});

test('the parent’s profit is open where others hold equity under any name, and another year is no proof of a loss', () => {
  const common = 'NetIncomeLossAvailableToCommonStockholdersBasic', part = 'NetIncomeLossAttributableToNoncontrollingInterest', own = 'NoncontrollingInterestInVariableInterestEntity', none = 'only-with-the-share-of-minorities';
  const sheet = [BS('Assets', 'Total assets', 1), BS('Liabilities', 'Total liabilities', 5), BS(own, 'Noncontrolling interests', 8), BS('LiabilitiesAndStockholdersEquity', 'Total', 12)];
  assert.equal(only({ ProfitLoss: 1000 }, { [own]: 100 }, sheet, 'netIncome'), none);
  assert.equal(only({ ProfitLoss: 1000 }, {}, sheet.slice(0, 2), 'netIncome'), 1000);
  // 2019 shows the whole to be the parent's; 2020 has 100 of profit, 150 for the others, and nothing that tells.
  const row = run([report(2019, { ProfitLoss: 1000, [part]: 30, [common]: 1000 }, { MinorityInterest: 9 }), report(2020, { ProfitLoss: 100, [part]: 150 }, { MinorityInterest: 9 })]);
  assert.deepEqual([year(row, '2019-12-31').f.netIncome.v, why(row, '2020-12-31', 'netIncome')], [1000, none]);
});

test('basic and diluted counts of two bases give no count of today', () => {
  const D = 'WeightedAverageNumberOfDilutedSharesOutstanding', B = 'WeightedAverageNumberOfSharesOutstandingBasic', E = 'EarningsPerShareDiluted';
  // The later report restates the basic count and the loss per share for a split of 1:20 and leaves the diluted count as it was.
  const row = run([report(2020, { NetIncomeLoss: -4e6 }, {}, [], { shares: { [D]: 2e6, [B]: 2e6, [E]: -2 } }), report(2021, { NetIncomeLoss: -4e6 }, {}, [], { shares: { [D]: 1e5, [B]: 1e5, [E]: -40 }, more: [[B, ...Y(2020), 1e5, 'shares'], [E, ...Y(2020), -40, 'USD/shares']] })]);
  const f = year(row, '2020-12-31').f, k = f.dilutedShares.adj && f.basicShares.adj ? f.dilutedShares.adj / f.basicShares.adj : 1;
  assert.ok(k < 1.2 && k > 1 / 1.2, String(k));
});

test('opening figures that differ, and no balance sheet of the day: none is taken (Berkshire Hills 2009)', () => {
  const C = 'CashAndCashEquivalentsAtCarryingValue', of = (a, b) => { const row = run([report(2021, {}, { [C]: 5 }, [], { more: [[C, null, '2019-12-31', a], ['NetIncomeLoss', ...Y(2019), 3]] }), report(2022, {}, { [C]: 6 }, [], { more: [[C, null, '2019-12-31', b]] })]); return row.years.find((y) => y.end === '2019-12-31')?.f.cash.v; };
  assert.deepEqual([of(32608, 32608), of(32608, 13858)], [32608, null]);
  // Rounded further in one of them, it is the same figure (Nike 2008); a last digit that differs is not rounding.
  assert.deepEqual([of(2133900000, 2134000000), of(2133900000, 2135000000), of(1768000, 1767000)], [2134000000, null, null]);
});

test('parts by currency are no split of a row (Edwards Lifesciences 0001047469-11-001550)', () => {
  const T_ = 'LinesOfCreditCurrent', rows = [BS('Assets', 'Total assets', 1), BS(T_, 'Short-term debt', 2), BS('LiabilitiesCurrent', 'Total current liabilities', 3), BS('LiabilitiesAndStockholdersEquity', 'Total', 6)];
  const by = (axis, foreign) => ['2020-12-31', '2019-12-31'].flatMap((end, i) => [[T_, end, 0, 'USD', axis + '=A', 30 + i], [T_, end, 0, 'USD', axis + '=B', 10], ...(foreign ? [[T_, end, 0, 'JPY', axis + '=C', 4000]] : [])]);
  const of = (...a) => run([report(2020, {}, { LiabilitiesCurrent: 90, [T_]: 40 }, rows, { figures: by(...a), more: [['Assets', null, '2019-12-31', 900], ['NetIncomeLoss', ...Y(2019), 3]] })]).years.map((y) => y.f.shortTermBorrowings.v);
  assert.deepEqual([of('Lender', false), of('Currency', true)], [[40, 41], [40, null]]);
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

test('a nought a report gives is a filed value like any other; an empty cell is none beside an amount', () => {
  const at19 = (v, tag = 'Goodwill') => ({ more: [[tag, null, '2019-12-31', v]] }), filed = (...list) => { const row = run(list), c = year(row, '2019-12-31').f.goodwill; return c.v === null ? why(row, '2019-12-31', 'goodwill') : [c.v, c.v1]; };
  const first = (v) => report(2019, {}, { Goodwill: v }), doubt = 'nought-against-an-amount-in-another-report';
  assert.deepEqual(filed(first(0)), [0, 0]);
  assert.deepEqual(filed(first(0), report(2020, {}, {}, [], at19(9))), [9, 0]);
  // A later nought may be a slip, also where two reports repeat it (Newmark 2023); from a corrected report of the year it is the newest value.
  assert.equal(filed(first(9), report(2020, {}, {}, [], at19(0))), doubt);
  assert.deepEqual(filed(first(9), report(2019, {}, { Goodwill: 0 }, [], { form: '10-K/A', filed: '2020-06-15' })), [0, 9]);
  assert.deepEqual(filed(first(9), report(2020, {}, {}, [], { ...at19(0), form: '10-K/A' })), doubt);
  assert.deepEqual(filed(first(9), report(2020, {}, {}, [], at19(0)), report(2020, {}, {}, [], { ...at19(0), form: '10-K/A', filed: '2021-06-15' })), doubt);
  assert.deepEqual(filed(first(9), report(2020, {}, {}, [], at19(0)), report(2020, {}, {}, [], { ...at19(8), form: '10-K/A', filed: '2021-06-15' })), [8, 9]);
  // Under another tag the nought may be another thing.
  const income = (tag, v, y, extra) => report(y, y === 2019 ? { [tag]: v } : {}, {}, [], { more: y === 2019 ? [] : [[tag, ...Y(2019), v]], ...extra });
  const net = (...list) => { const row = run(list), c = year(row, '2019-12-31').f.interestExpense; return c.v === null ? why(row, '2019-12-31', 'interestExpense') : [c.v, c.v1]; };
  assert.equal(net(income('InterestExpense', 0, 2019), income('InterestAndDebtExpense', 7, 2020)), doubt);
  assert.deepEqual(net(income('InterestExpense', 0, 2019), income('InterestExpense', 7, 2020)), [7, 0]);
  // An empty cell says nothing against the amount of another report.
  const E19 = '2019-12-31', empty = report(2019, {}, {}, [['BS', 1, 0, 'Goodwill', 'Goodwill']], { figures: [['Goodwill', E19, 0, 'USD', '', null]] });
  assert.deepEqual(filed(empty, { ...report(2020, {}, {}, [], at19(9)), figures: [] }), [9, 9]);
});

test('a balance that cannot be less than nothing is none with a minus', () => {
  const minus = 'amount-with-a-minus', sheet = [BS('Assets', 'Total assets', 1), BS('LiabilitiesCurrent', 'Total current liabilities', 30), BS('LiabilitiesAndStockholdersEquity', 'Total', 60)];
  for (const [field, tag] of [['cash', 'CashAndCashEquivalentsAtCarryingValue'], ['goodwill', 'Goodwill'], ['shortTermInvestments', 'ShortTermInvestments'], ['financeLeases', 'FinanceLeaseLiability'], ['currentDebt', 'LongTermDebtCurrent']]) assert.deepEqual([-5, 5].map((v) => only({}, { [tag]: v }, field === 'currentDebt' ? sheet : [], field)), [minus, 5], field);
  assert.equal(only({}, { MinorityInterest: -5, LiabilitiesAndStockholdersEquity: 1000 }, [...sheet, BS('MinorityInterest', 'Noncontrolling interest', 50)], 'minorityInterest'), -5);
});

test('a figure read with the printed rows of another report names that report (HP 10-K filed 2026-12-04, not yet in the statement sets)', () => {
  const row = historyOf(47217), newest = row.years[0].f;
  assert.deepEqual([newest.operatingIncome.v, newest.operatingIncome.layout], [3107 * M, '0000047217-25-000071']);
  // Its own rows: no mark. A field that needs no row: none either.
  assert.equal(year(row, '2024-10-31').f.operatingIncome.layout1, undefined);
  assert.equal(newest.operatingCashFlow.layout, undefined);
  const own = historyOf(1141391);
  assert.ok(own.years.every((y) => Object.values(y.f).every((c) => !('layout' in c))));
});

test('free cash flow comes from one report: the newest with both parts, as shown beside it, or none', () => {
  const O = 'NetCashProvidedByUsedInOperatingActivities', X = 'PaymentsToAcquirePropertyPlantAndEquipment', doubt = 'parts-from-different-reports';
  const again = (list) => ({ more: list.map(([tag, v]) => [tag, ...Y(2019), v]) }), first = report(2019, { [O]: 100, [X]: 20 });
  const of = (...list) => { const row = run(list), c = year(row, '2019-12-31').f.freeCashFlow; return c.v === null ? why(row, '2019-12-31', 'freeCashFlow') : [c.v, c.v1, c.filed]; };
  assert.deepEqual(of(first), [80, 80, '2020-02-15']);
  assert.deepEqual(of(first, report(2020, {}, {}, [], again([[O, 200], [X, 30]]))), [170, 80, '2021-02-15']);
  // Only one of the parts is restated: the two shown figures stand in no report together.
  assert.equal(of(first, report(2020, {}, {}, [], again([[O, 200]]))), doubt);
  // Given again unchanged: the older report still holds both.
  assert.deepEqual(of(first, report(2020, {}, {}, [], again([[O, 100]]))), [80, 80, '2020-02-15']);
  // The parts first come together in the second report.
  assert.deepEqual(of(report(2019, { [O]: 90 }), report(2020, {}, {}, [], again([[O, 100], [X, 20]]))), [80, 80, '2021-02-15']);
  assert.equal(of(report(2019, { [O]: 90 })), 'capex:not-reported');
});

test('a total of the debt that is less than one of its parts is no figure, and interest or a part in a note speaks against "no debt"', () => {
  const total = { Assets: 900, LiabilitiesAndStockholdersEquity: 900, LiabilitiesCurrent: 90 }, sheet = [BS('Assets', 'Total assets', 10), BS('LiabilitiesCurrent', 'Total current liabilities', 30), BS('LiabilitiesAndStockholdersEquity', 'Total', 60)], less = 'less-than-a-part-of-it';
  const long = BS('LongTermDebtNoncurrent', 'Long-term debt', 40), due = BS('LongTermDebtCurrent', 'Current maturities', 21), of = (instants, rows = [], flows = {}, field = 'totalDebt') => only(flows, { ...total, ...instants }, [...sheet, ...rows], field);
  assert.equal(of({ LongTermDebtNoncurrent: 50, LongTermDebtCurrent: 5 }, [long, due]), 55);
  // A nought on the sheet, and a note of borrowings (WhiteFiber 2025: 0 beside 20 million).
  assert.equal(of({ LongTermDebtNoncurrent: 0, ShortTermBorrowings: 20 }, [long]), less);
  assert.equal(of({ LongTermDebtNoncurrent: 50, LongTermDebtCurrent: 5, ShortTermBorrowings: 56 }, [long, due]), less);
  // Together with the long-term part it does not fit either.
  assert.equal(of({ LongTermDebtNoncurrent: 50, LongTermDebtCurrent: 5, ShortTermBorrowings: 6 }, [long, due]), less);
  assert.equal(of({ LongTermDebtNoncurrent: 50, LongTermDebtCurrent: 5, ShortTermBorrowings: 5 }, [long, due]), 55);
  assert.equal(of({}), 'no-debt-on-the-statement');
  assert.equal(of({}, [], { InterestExpense: 3 }), 'interest-without-a-row-of-debt');
  assert.equal(of({}, [], { InterestExpenseRelatedParty: 3 }), 'interest-without-a-row-of-debt');
  assert.equal(of({}, [], { InterestExpense: 0 }), 'no-debt-on-the-statement');
  assert.equal(of({ ShortTermBorrowings: 20 }), 'debt-only-in-notes');
  // Total and part from two reports: neither report contradicts itself, the row would.
  const rows = [...sheet, BS('DebtCurrent', 'Debt due within a year', 20), long], next = { more: [['LongTermDebtNoncurrent', null, '2020-12-31', 70], ['Assets', null, '2020-12-31', 900]], figures: [] };
  const row = run([report(2020, {}, { ...total, DebtCurrent: 5, LongTermDebtNoncurrent: 50 }, rows, { figures: [] }), report(2021, {}, { ...total, DebtCurrent: 5, LongTermDebtNoncurrent: 50 }, rows, next)]);
  assert.deepEqual([year(row, '2020-12-31').f.totalDebt.v, why(row, '2020-12-31', 'totalDebt'), year(row, '2020-12-31').f.longTermDebt.v], [null, less, 70]);
  // The next report gives a nought for a day the first one gave a borrowing for (PG&E 2019).
  const sheets = [...sheet, long], gone = run([report(2020, {}, { ...total, LongTermDebtNoncurrent: 70, LongTermDebtCurrent: 5 }, sheet, { figures: [] }), report(2021, {}, { ...total, LongTermDebtNoncurrent: 0 }, sheets, { more: [['LongTermDebtNoncurrent', null, '2020-12-31', 0], ['Assets', null, '2020-12-31', 900]], figures: [] })]);
  assert.deepEqual([year(gone, '2020-12-31').f.totalDebt.v, why(gone, '2020-12-31', 'totalDebt'), year(gone, '2020-12-31').f.longTermDebt.v], [null, less, null]);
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
  assert.equal(only({ ProfitLoss: 100, NetIncomeLossAttributableToNoncontrollingInterest: 20 }, {}, [IS('ProfitLoss'), IS('NetIncomeLossAttributableToNoncontrollingInterest')], 'netIncome'), 80);
  assert.equal(only({ NetIncomeLossAvailableToCommonStockholdersBasic: 90, PreferredStockDividendsIncomeStatementImpact: 10 }, {}, [], 'netIncome'), 'only-after-preferred-dividends');
});

test('net income with outside owners: the row for the common shares, a derived figure, or what the earnings per share confirm', () => {
  const part = 'NetIncomeLossAttributableToNoncontrollingInterest', common = 'NetIncomeLossAvailableToCommonStockholdersBasic', preferred = 'PreferredStockDividendsIncomeStatementImpact', own = { StockholdersEquity: 500 }, others = { ...own, MinorityInterest: 50 };
  assert.equal(only({ ProfitLoss: 100, [part]: 20, [common]: 80, [preferred]: 1 }, others, [], 'netIncome'), 80);
  assert.equal(only({ ProfitLoss: 100, [part]: 20, [common]: 75, [preferred]: 5 }, others, [], 'netIncome'), 80);
  assert.equal(only({ ProfitLoss: 100, [part]: 20, [common]: 70, [preferred]: 5 }, others, [], 'netIncome'), 'only-with-the-share-of-minorities');
  assert.equal(only({ ProfitLoss: 100 }, own, [], 'netIncome'), 100);
  assert.equal(only({ ProfitLoss: 100 }, others, [], 'netIncome'), 'only-with-the-share-of-minorities');
  assert.equal(only({ ProfitLoss: 100 }, { ...own, MinorityInterest: 4 }, [], 'netIncome'), 'only-with-the-share-of-minorities');
  assert.equal(only({ ProfitLoss: 100, [common]: 99.5, [preferred]: 0.5 }, others, [], 'netIncome'), 'only-with-the-share-of-minorities');
  assert.equal(only({ ProfitLoss: 0, [common]: 80 }, own, [], 'netIncome'), 80);
  // The gap to the common shares: the part of others only where the income statement calls the row the parent's; otherwise it may be participating securities (RBB Bancorp 2019: 39,209 and 39,135).
  const named = (label) => only({ ProfitLoss: 100, [common]: 99 }, others, [IS('ProfitLoss', 'Net income'), IS(common, label, 3)], 'netIncome');
  assert.equal(only({ ProfitLoss: 100, [common]: 99 }, others, [IS('ProfitLoss', 'Net income')], 'netIncome'), 'only-with-the-share-of-minorities');
  assert.deepEqual([named('Net earnings attributable to The Estee Lauder Companies Inc.'), named('Net income attributable to common stockholders'), named('Net income')], [99, 99, 'only-with-the-share-of-minorities']);
  assert.equal(only({ ProfitLoss: 100, [common]: 99 }, others, [IS('ProfitLoss', 'Net income'), IS('OwnRow', 'Less: income attributable to preferred units', 2, 1), IS(common, 'Net income attributable to common stockholders', 3)], 'netIncome'), 'only-with-the-share-of-minorities');
  // An older report calls net income what the next one gives as the whole, with another figure for the common shares: which it is stays open (IFF 2018). Without outside owners the two are one.
  const later = (held) => run([report(2020, { NetIncomeLoss: 100 }, held), report(2021, { ProfitLoss: 120 }, held, [], { more: [['ProfitLoss', ...Y(2020), 100], ...Object.entries(held).map(([t, v]) => [t, null, '2020-12-31', v])] })]).years.find((y) => y.end === '2020-12-31').f.netIncome.v;
  assert.deepEqual([later(own), later(others)], [100, null]);
  // They came only in the year after: the older figure stands (Gentex 2022).
  const came = run([report(2020, { NetIncomeLoss: 100 }), report(2021, { ProfitLoss: 120 }, others, [], { more: [['ProfitLoss', ...Y(2020), 100]] })]);
  assert.equal(year(came, '2020-12-31').f.netIncome.v, 100);
  const sharing = 'UndistributedEarningsLossAllocatedToParticipatingSecuritiesBasic';
  assert.deepEqual([only({ [common]: 99, [sharing]: 1 }, own, [], 'netIncome'), only({ [common]: 99, [sharing]: 1 }, own, [IS(common, 'Net income')], 'netIncome'), only({ [common]: 99 }, own, [], 'netIncome')], ['only-after-the-part-of-participating-securities', 99, 99]);
  assert.equal(only({ ProfitLoss: 100 }, own, [IS('ProfitLoss'), IS(part, 'Less: share of others', 2)], 'netIncome'), 'only-with-the-share-of-minorities');
  const s = (eps) => ({ shares: { WeightedAverageNumberOfDilutedSharesOutstanding: 50, EarningsPerShareDiluted: eps } });
  assert.equal(only({ ProfitLoss: 100 }, others, [], 'netIncome', s(2)), 'only-with-the-share-of-minorities');
  assert.equal(only({ ProfitLoss: 100 }, others, [], 'netIncome', s(1.6)), 'only-with-the-share-of-minorities');
});

test('the parent’s profit is the whole less the profit of the others, however small, and the whole only where the report says so (Mastercard 10-K 0001141391-26-000013: 14,968 of net income, 21 of "activity related to non-controlling interests" in the equity statement)', () => {
  const part = 'NetIncomeLossAttributableToNoncontrollingInterest', [red, rest] = [part.replace('To', 'ToRedeemable'), part.replace('To', 'ToNonredeemable')], none = 'only-with-the-share-of-minorities', held = { MinorityInterest: 9 };
  const of = (flows, { rows = [], count, eps, instants = held } = {}) => only({ ProfitLoss: 1000, ...flows }, instants, rows, 'netIncome', { shares: count ? { [D_]: count, [E_]: eps } : {} });
  const D_ = 'WeightedAverageNumberOfDilutedSharesOutstanding', E_ = 'EarningsPerShareDiluted', shown = [IS('ProfitLoss'), IS(part, 'Less: share of others', 2)];
  assert.equal(of({ [part]: 5 }, { rows: shown }), 995);
  assert.equal(of({ [part]: -5 }, { rows: shown }), 1005);
  // Printed, and the earnings per share speak for the whole: one of the two is wrong.
  assert.equal(of({ [part]: 5 }, { rows: shown, count: 201, eps: 4.98 }), none);
  // Not on the income statement: the earnings per share decide, and without them nothing is claimed.
  assert.deepEqual([of({ [part]: 50 }, { count: 201, eps: 4.98 }), of({ [part]: 50 }, { count: 201, eps: 4.73 }), of({ [part]: 50 }, { count: 201, eps: 3 }), of({ [part]: 50 })], [1000, 950, none, none]);
  // A gap to the figure for the common shares may be the preferred shares of a subsidiary, which outside owners hold (PG&E 2021: -88 million, 14 of them of the subsidiary, -102 for the common shares).
  const all4common = 'NetIncomeLossAvailableToCommonStockholdersBasic', aside = 'PreferredStockDividendsAndOtherAdjustments';
  assert.deepEqual([of({ [all4common]: 986, [aside]: 14 }), of({ [all4common]: 1000 }), of({ [all4common]: 986, [aside]: 14 }, { instants: {} })], [none, 1000, 1000]);
  // Two kinds of outside owners are added; one of them alone, or a total that is not their sum, is no whole.
  const two = [IS('ProfitLoss'), IS(red, 'Redeemable', 2), IS(rest, 'Others', 3)];
  assert.equal(of({ [red]: 5, [rest]: 6 }, { rows: two }), 989);
  assert.equal(of({ [red]: 5 }, { rows: two }), none);
  assert.equal(of({ [red]: 5, [rest]: 6, [part]: 6 }, { rows: two }), none);
  // A total beside redeemable interests it does not hold: the whole stands where neither amount taken off fits (Mastercard 2024: 16 and 5).
  assert.deepEqual([of({ [red]: 50, [part]: 40 }, { count: 201, eps: 4.98 }), of({ [red]: 50, [part]: 40 }, { count: 201, eps: 4.78 }), of({ [red]: 50, [part]: 40 })], [1000, none, none]);
  assert.equal(of({ [part]: 0 }), 1000);
  // Redeemable interests are outside owners as well, whatever their measure.
  assert.equal(of({}, { instants: { RedeemableNoncontrollingInterestEquityFairValue: 3 } }), none);
  assert.equal(of({}, { instants: { MinorityInterest: 0 } }), 1000);
  const mc = historyOf(1141391);
  for (const [end, v] of [['2018-12-31', 5859], ['2017-12-31', 3915], ['2014-12-31', 3617]]) assert.equal(year(mc, end).f.netIncome.v, v * M);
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

const OPERATING = 'NetCashProvidedByUsedInOperatingActivities', INVESTING = 'NetCashProvidedByUsedInInvestingActivities';
/** Capital expenditures of one report whose investing part prints the given rows [tag, label, amount, own]; an amount left out stays an empty column. */
const investing = (rows, extra) => only({ [OPERATING]: 90, [INVESTING]: -50, ...Object.fromEntries(rows.filter((x) => x[2] !== undefined).map((x) => [x[0], x[2]])) }, {}, [CF(OPERATING, 'Net cash from operations', 1), ...rows.map((x, i) => CF(x[0], x[1], i + 2, x[3] || 0)), CF(INVESTING, 'Net cash used in investing', 60)], 'capex', extra);
const PPE = 'PaymentsToAcquirePropertyPlantAndEquipment', OWN = 'PaymentsForSomethingElse';

test('capex: every further row of property and equipment is counted (0001437749-24-009440: 6,208 + 435; 0001558370-25-002116: 43,526 + 80; 0001104659-26-029580: 2,904,461 + 383,539 + 8,436,196)', () => {
  const oil = 'PaymentsToExploreAndDevelopOilAndGasProperties', bought = 'PaymentsToAcquireOilAndGasPropertyAndEquipment';
  assert.equal(investing([[bought, 'Acquisition of proved properties', 12641], [oil, 'Oil and natural gas capital expenditures', 6208], [OWN, 'Property and equipment expenditures', 435, 1]]), 6643);
  assert.equal(investing([[oil, 'Investment in oil and natural gas properties and equipment', 43526], [bought, 'Acquisition of property interests', 51474], [OWN, 'Purchases of furniture, fixtures and other', 80, 1]]), 43606);
  assert.equal(investing([[PPE, 'Purchases of property and equipment', 2904461], [OWN, 'Payments for leasehold improvements', 383539, 1], ['PaymentsForConstructionInProgress', 'Payments for construction in progress', 8436196, 1]]), 11724196);
  for (const label of ['Additions to oil and gas properties', 'Purchase of corporate aircraft', 'Medical equipment purchases', 'Payments for mine development', 'Non-vessel capital expenditures', 'Oil and gas properties', 'Drilling costs capitalized', 'Capital expenditures for turnarounds']) assert.equal(investing([[PPE, 'Purchase of property and equipment', 10], [OWN, label, 4, 1]]), 14, label);
});

test('rows of equipment, wells and borrowings by other names reach the rules', () => {
  for (const label of ['Purchase of corporate aircraft', 'Purchases of furniture, fixtures and other', 'Drilling costs capitalized']) assert.equal(H.isUsefulRow('CF', OWN, true, label), true, label);
  assert.equal(H.isUsefulRow('CF', OWN, true, 'Purchase of rental vehicles'), false);
  for (const label of ['Subscription Credit Agreement (Note 6)', 'FHLB advances', 'Portfolio Term Financings']) assert.equal(H.isUsefulRow('BS', OWN, true, label), true, label);
  assert.equal(H.isUsefulRow('BS', 'FederalFundsPurchasedAndSecuritiesSoldUnderAgreementsToRepurchase', false, 'Federal funds purchased and repurchase agreements'), true);
  for (const label of ['Federal funds sold', 'Securities purchased under agreements to resell', 'Deposits']) assert.equal(H.isUsefulRow('BS', OWN, true, label), false, label);
});

test('capex: rows that are no further purchase of property and equipment stay out', () => {
  for (const label of ['Purchases of equipment held for lease', 'Purchase of rental equipment', 'Change in accrued property and equipment', 'Prepayment for equipment', 'Grants for equipment', 'Improvements to OREO property and equipment', 'Purchase of equipment, discontinued operations',
    'Write-off of property and equipment', 'Proceeds from sale of vehicles', 'Proceeds from sale of software', 'Acquisition of a software business', 'Acquisition of oil and gas properties', 'Net repayment by consolidated investment vehicles', 'Acquisitions of property and equipment']) assert.equal(investing([[PPE, 'Capital expenditures', 10], [OWN, label, 4, 1]]), 10, label);
  // Without the total of the operating part it does not show where the investing one begins.
  assert.equal(only({ [PPE]: 10, [OWN]: 4 }, {}, [CF(PPE, 'Capital expenditures', 1), CF(OWN, 'Property and equipment', 2, 1), CF(INVESTING, 'Net cash used in investing', 4)], 'capex'), 10);
  // A row of the operating part is an adjustment, and a usual tag for another payment is none of these.
  assert.equal(only({ [OPERATING]: 90, [PPE]: 10, [OWN]: 4 }, {}, [CF(OWN, 'Property and equipment', 1, 1), CF(OPERATING, 'Net cash from operations', 2), CF(PPE, 'Capital expenditures', 3), CF(INVESTING, 'Net cash used in investing', 4)], 'capex'), 10);
  assert.equal(investing([[PPE, 'Capital expenditures', 10], ['PaymentsToAcquireBusinessesNetOfCashAcquired', 'Purchase of equipment', 4]]), 10);
});

test('capex: a printed total holds the rows above it, by its name or by its amount', () => {
  const other = 'PaymentsToAcquireOtherPropertyPlantAndEquipment';
  assert.equal(investing([[OWN, 'Aircraft', 7, 1], [other, 'Other property and equipment', 5], [PPE, 'Total property and equipment additions', 13]]), 13);
  assert.equal(investing([[OWN, 'Purchase of aircraft', 7, 1], [other, 'Purchase of vehicles', 5], [PPE, 'Capital expenditures', 12]]), 12);
});

test('capex: bought properties give way to the filer’s own capital expenditures, and leave the field empty beside minor rows', () => {
  assert.equal(investing([[PPE, 'Acquisitions of oil and natural gas properties', 33], [OWN, 'Oil and natural gas properties', 600, 1]]), 600);
  assert.equal(investing([[PPE, 'Property acquisitions, net of cash acquired', 1175], ['PaymentsToAcquireProductiveAssets', 'Capital expenditures', 266]]), 266);
  assert.equal(investing([[PPE, 'Acquisition of property and equipment, net of cash acquired', 57], [OWN, 'Capital expenditures', 27, 1]]), 27);
  assert.equal(investing([[PPE, 'Acquisition of properties', 33], [OWN, 'Purchase of furniture', 2, 1]]), 'may-be-one-part-of-the-capital-expenditures');
});

test('capex: a bought property with nothing beside it stands; capital expenditures on some properties are a part beside other building work (0000920522-26-000003)', () => {
  assert.equal(investing([[PPE, 'Acquisition of property interests', 33], [OWN, 'Purchase of furniture', 0, 1]]), 33);
  const kept = [OWN, 'Capital expenditures on rental properties', 140348, 1];
  assert.equal(investing([kept]), 140348);
  assert.equal(investing([['PaymentsForRedevelopment', 'Redevelopment', 81619, 1], kept]), 'several-rows-of-investment');
});

test('payments for software count with those for property and equipment (0001559865-26-000012: 23,336 + 68,165; 0001408198-26-000011: 39,319 + 90,542)', () => {
  const bought = 'PaymentsForSoftware', made = 'PaymentsToDevelopSoftware', beside = 'software-beside-it-not-read', ppe = [PPE, 'Capital expenditures', 39319];
  assert.equal(investing([[bought, 'Additions to software', 68165], [PPE, 'Property and equipment acquired', 23336]]), 91501);
  assert.equal(investing([ppe, [bought, 'Capitalized software development costs', 90542]]), 129861);
  for (const label of ['Capitalized internal-use software costs', 'Internally developed assets', 'Website development costs', 'Computer software developed']) { assert.equal(investing([ppe, [OWN, label, 1, 1]]), 39320, label); assert.equal(H.isUsefulRow('CF', OWN, true, label), true, label); }
  // A total holds the rows above it, "including" names a part, and what cannot be read leaves no figure.
  assert.equal(investing([[made, 'Software', 4], [PPE, 'Total capital expenditures', 10]]), 10);
  assert.equal(investing([ppe, [made, 'Including software', 4]]), 39319);
  assert.deepEqual([undefined, -4, 0].map((v) => investing([ppe, [made, 'Software developed', v]])), [beside, beside, 39319]);
  assert.equal(only({ [PPE]: 10, [made]: 4 }, {}, [], 'capex'), beside);
  assert.equal(only({ [PPE]: 10 }, {}, [], 'capex'), 10);
  // Rows of the report before say what that one prints: a tag the newer report does not have at all is no row of it (Synopsys 0000883241, year to October 2026).
  const flows = { [OPERATING]: 90, [INVESTING]: -50, [PPE]: 10 }, newer = (extra) => year(run([report(2020, { ...flows, [made]: 2 }, {}, [CF(OPERATING, 'Net cash from operations', 1), CF(PPE, 'Capital expenditures', 2), CF(made, 'Software developed', 3), CF(INVESTING, 'Net cash used in investing', 9)]), report(2021, flows, {}, [], { more: extra })]), '2021-12-31').f.capex.v;
  assert.deepEqual([newer([]), newer([[made, ...Y(2020), 2]])], [10, null]);
});

test('goods bought on credit from a lender are debt (AutoNation, ePlus 0001140361-26-023171, Insight 0000932696-26-000007)', () => {
  const floor = (label, tag = 'AccountsPayableOtherCurrent') => only({}, { Assets: 900, Liabilities: 800, LiabilitiesCurrent: 700, [tag]: 225, LongTermDebtNoncurrent: 100 }, [BS('Assets', 'Total assets', 1), BS(tag, label, 2), BS('LiabilitiesCurrent', 'Total current liabilities', 3), BS('LongTermDebtNoncurrent', 'Long-term debt', 4), BS('Liabilities', 'Total liabilities', 5)], 'totalDebt');
  for (const label of ['Accounts payable - inventory financing facilities', 'Accounts payable—floor plan', 'Floor plan payable', 'Vehicle floorplan payable - trade', 'Vehicle floorplan payable - non-trade', 'Floor plan notes payable']) { assert.equal(floor(label), 325, label); assert.equal(H.isUsefulRow('BS', OWN, true, label), true, label); }
  assert.equal(floor('Accounts payable and floor plan payable'), 'printed-debt-row-not-counted');
  assert.equal(floor('Accrued floor plan interest'), 'only-long-term-debt-on-the-statement');
});

test('a total of the operating cash flow under the tag of the continuing part is not added to (Encompass Health 0000785161-25-000009)', () => {
  const going = OPERATING + 'ContinuingOperations', ended = 'CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations', d = CF(ended, 'Net cash used in operating activities of discontinued operations', 1), t = (label) => CF(going, label, 2);
  const flows = { [going]: 10028, [ended]: -31, [INVESTING]: -6533, NetCashProvidedByUsedInFinancingActivities: -3306 }, change = 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect';
  const of = (extra, rows) => only({ ...flows, ...extra }, {}, rows, 'operatingCashFlow'), total = t('Net cash provided by operating activities');
  assert.equal(of({ [change]: 189 }, [d, total]), 10028);
  assert.equal(of({ [change]: 158 }, [d, total]), 9997);
  assert.equal(of({}, [d, total]), 'total-or-continuing-part-of-the-cash-flow');
  assert.equal(of({}, [d, t('Net cash provided by continuing operations')]), 9997);
  assert.equal(of({}, [CF(ended, 'Net cash used in operating activities of discontinued operations', 3), total]), 9997);
});

test('names and tags that only look like a contradiction leave the figures alone', () => {
  const part = 'NetIncomeLossAttributableToNoncontrollingInterest';
  // EPAM 2012 (0001193125-13-101372): the tag for outside owners on the part of participating securities.
  assert.equal(only({ NetIncomeLoss: 54484, [part]: 3341, NetIncomeLossAvailableToCommonStockholdersBasic: 51143 }, {}, [IS('NetIncomeLoss', 'Net income', 1), IS(part, 'Net income allocated to participating securities', 2), IS('NetIncomeLossAvailableToCommonStockholdersBasic', 'Net income available for common stockholders', 3)], 'netIncome'), 54484);
  // NXP: a provision for claims is no bankruptcy.
  assert.equal(only({}, { Assets: 900, LongTermDebt: 500, Liabilities: 600, LiabilitiesSubjectToCompromiseProvisionForExpectedAndAllowedClaims: 4 }, [BS('LongTermDebt', 'Long-term debt', 5), BS('Liabilities', 'Total liabilities', 6)], 'totalDebt'), 500);
  // Ironwood 2023: a loss of 1,002 million above all assets, a thousand times the next year's profit of 0.9.
  const loss = run([report(2019, { NetIncomeLoss: 880 }, { Assets: 4e5 }), report(2020, { NetIncomeLoss: -1002239, ProfitLoss: -1031559, IncomeTaxExpenseBenefit: 83490, IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest: -948069 }, { Assets: 471073 })]);
  assert.equal(year(loss, '2020-12-31').f.netIncome.v, -1002239);
  // TE Connectivity 2025: interests the others can hand back stand outside the total of the equity.
  const all = 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', red = 'RedeemableNoncontrollingInterestEquityCarryingAmount', sheet = [BS('Assets', 'Total assets', 1), BS('Liabilities', 'Total liabilities', 2), BS(red, 'Redeemable noncontrolling interests', 3), BS(all, 'Total equity', 9), BS('LiabilitiesAndStockholdersEquity', 'Total', 10)];
  const held = (Assets) => only({}, { Assets, Liabilities: 12351, [red]: 145, [all]: 12585 }, sheet, 'equity');
  assert.deepEqual([held(25081), held(24936)], [12585, 'only-with-the-share-of-minorities']);
});

test('a sign the label or the other figures of the report speak against is not shown', () => {
  const sign = 'sign-against-the-other-figures-of-the-report', of = (tag, label, v, k, extra = {}) => only({ [tag]: v, ...extra }, {}, [(k === 'operatingCashFlow' ? CF : IS)(tag, label)], k);
  // 0001753373-22-000003: "NET LOSS" of 17,837 without the minus; 0001753373-23-000006: cash used of 35,181 without it.
  assert.deepEqual([of('NetIncomeLoss', 'NET LOSS', 17837, 'netIncome'), of('NetIncomeLoss', 'Net loss', -17837, 'netIncome'), of('NetIncomeLoss', 'Net income (loss)', 17837, 'netIncome')], [sign, -17837, 17837]);
  assert.deepEqual([of(OPERATING, 'Net cash flows used in operating activities', 35181, 'operatingCashFlow'), of(OPERATING, 'Net cash provided by (used in) operating activities', 35181, 'operatingCashFlow')], [sign, 35181]);
  // The label of the newest year on an older one that was a profit: the earnings per share bear it out.
  assert.equal(only({ NetIncomeLoss: 500 }, {}, [IS('NetIncomeLoss', 'Net loss')], 'netIncome', { shares: { EarningsPerShareDiluted: 0.5 } }), 500);
  // Toro 0000737758-17-000056: "Total operating loss" on earnings before taxes of 353,184, less 85,467 of taxes 267,717.
  const pre = 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest';
  assert.equal(only({ [pre]: 353184, IncomeTaxExpenseBenefit: 85467, NetIncomeLossAvailableToCommonStockholdersBasic: 267717 }, {}, [IS(pre, 'Total operating loss')], 'pretaxIncome'), 353184);
  // The name follows the newest column (Brinker 0000703351-17-000030: a deficit in 2017, 63,094 of equity in 2014).
  const net = 'StockholdersEquity', older = (now) => year(run([report(2019, {}, { [net]: 63094 }), report(2020, {}, { [net]: now }, [BS(net, "Total shareholders' deficit")], { more: [[net, null, '2019-12-31', 63094]] })]), '2019-12-31').f.equity.v;
  assert.deepEqual([older(-5), older(5)], [63094, null]);
  // Both signs in one report, and an older report that only repeats one of them.
  const E = '2020-12-31', row = run([report(2020, { NetIncomeLoss: 17837 }), report(2021, { NetIncomeLoss: 9 }, {}, [], { more: [['NetIncomeLoss', ...Y(2020), 17837], ['ProfitLoss', ...Y(2020), -17837]] })]);
  assert.deepEqual([year(row, E).f.netIncome.v, year(row, E).f.netIncomeAll.v, why(row, E, 'netIncome')], [null, null, sign]);
});

test('a tag on a row for something else is no figure (0001753373-23-000006: InterestExpense on "Total expenses")', () => {
  const of = (label) => only({ InterestExpense: 67442 }, {}, [IS('InterestExpense', label)], 'interestExpense');
  assert.deepEqual(['Total expenses', 'Total operating expenses', 'Interest expense', 'Total', 'Affiliates', 'Total interest expense'].map(of), ['label-and-tag-disagree', 'label-and-tag-disagree', 67442, 67442, 67442, 67442]);
});

test('depreciation beside a row of amortization is a part (SiteOne 0001650729-19-000004: 21.5 and 30.8)', () => {
  const am = 'AmortizationOfOtherAssetsX', end = CF(OPERATING, 'Net cash from operations', 9), of = (label, v = 308, first = 'Depreciation', tag = 'Depreciation') => only({ [OPERATING]: 90, [tag]: 215, ...(v && { [am]: v }) }, {}, [CF(tag, first, 1), CF(am, label, 2, 1), end], 'depreciation');
  assert.equal(of('Amortization of software and other intangibles'), 523);
  assert.equal(of('Amortization of software and other intangibles', 308, 'Depreciation', 'DepreciationDepletionAndAmortization'), 523);
  assert.equal(of('Amortization of software', 308, 'Depreciation and amortization', 'DepreciationDepletionAndAmortization'), 215);
  assert.equal(of('Amortization of debt issuance costs'), 215);
  assert.equal(of('Amortization of intangible assets and deferred financing costs'), 'may-be-one-part-of-the-depreciation');
  assert.equal(of('Amortization of intangible assets', null), 'may-be-one-part-of-the-depreciation');
  for (const label of ['Amortization of software and other intangibles', 'Shares issued for services']) assert.equal(H.isUsefulRow('CF', am, true, label), true, label);
});

test('pay in shares from a note gives way where the statement prints another amount (0001493152-26-003989: 166,667 and 1,207,490)', () => {
  const issued = 'StockIssuedDuringPeriodValueIssuedForServices', of = (rows, v = 1207490) => only({ [OPERATING]: -9, AllocatedShareBasedCompensationExpense: 166667, [issued]: v }, {}, [...rows, CF(OPERATING, 'Net cash used in operations', 9)], 'shareBasedCompensation');
  assert.equal(of([CF(issued, 'Shares issued for services', 2)]), 'only-in-notes-beside-another-printed-amount');
  assert.equal(of([CF(issued, 'Shares issued for services', 2)], 166667), 166667);
  assert.equal(of([]), 166667);
});

test('software in a further row: with equipment it counts, alone it is no capex', () => {
  // Sonim 10-K 0001564590-20-013676: equipment 992, tooling and software 364 thousand in 2019.
  assert.equal(investing([[PPE, 'Purchase of property and equipment', 992], ['PaymentsForSoftware', 'Development of tooling and purchased software licenses', 364]]), 1356);
  assert.equal(investing([[PPE, 'Purchase of property and equipment', 992], ['PaymentsForSoftware', 'Development of tooling and purchased software licenses', 0]]), 992);
  assert.equal(investing([[PPE, 'Purchases of property, equipment and software', 992]]), 992);
  assert.equal(investing([[PPE, 'Purchase of software', 364]]), 'label-and-tag-disagree');
});

test('capex: beside a further row that is blank for the year the printed amount may be a part, a minus leaves the field empty', () => {
  const more = { more: [OWN, PPE].map((t) => [t, ...Y(2019), 7]) }, rows = (v) => [[PPE, 'Capital expenditures', 10], [OWN, 'Purchase of aircraft', v, 1]];
  assert.equal(investing(rows(undefined), more), 'may-be-one-part-of-the-capital-expenditures');
  // Nothing in any other column either: the row was not read, and the amount beside it stays a possible part.
  assert.equal(investing(rows(undefined), { figures: [[OWN, '2020-12-31', 1, 'USD', 'Party=A', 7]] }), 'may-be-one-part-of-the-capital-expenditures');
  assert.equal(investing(rows(undefined), { ...more, figures: [[OWN, '2020-12-31', 1, 'USD', '', null]] }), 10);
  assert.equal(investing(rows(-2)), 'may-be-one-part-of-the-capital-expenditures');
  // The newer report counts, with the amounts it prints for the year (Grand Canyon Education 2017: 113,586 thousand and 10,368 for land beside a blank row of loans).
  const sheet = (list) => [CF(OPERATING, 'Net cash from operations', 1), ...list, CF(INVESTING, 'Net cash used in investing', 9)], flows = { [OPERATING]: 90, [INVESTING]: -50, [PPE]: 10 };
  const beside = CF(OWN, 'Purchase of aircraft', 3, 1), first = CF(PPE, 'Capital expenditures', 2), again = { more: Object.entries(flows).map(([k, v]) => [k, ...Y(2020), v]) };
  const third = CF('Vehicles', 'Purchase of vehicles', 4, 1), again20 = (other) => ({ ...again, figures: [[OWN, '2021-12-31', 1, 'USD', '', 4], ['Vehicles', '2021-12-31', 1, 'USD', '', 1], ...(other ? [[OWN, '2020-12-31', 1, 'USD', '', 3], ['Vehicles', '2020-12-31', 1, 'USD', '', 0]] : [])] });
  const of = (other) => run([report(2020, flows, {}, sheet([first]), { figures: [] }), report(2021, flows, {}, sheet([first, beside, third]), again20(other))]), row = of(true);
  assert.deepEqual([year(row, '2021-12-31').f.capex.v, year(row, '2020-12-31').f.capex.v, year(row, '2020-12-31').f.capex.v1], [15, 13, 10]);
  // A further row that is only blank for that year says nothing against the amount an earlier report printed without it (Waste Connections 2018: 546,145).
  assert.equal(year(of(false), '2020-12-31').f.capex.v, 10);
});

test('a depreciation with a minus is none', () => {
  assert.equal(only({ DepreciationDepletionAndAmortization: -3 }, {}, [CF('DepreciationDepletionAndAmortization')], 'depreciation'), 'amount-with-a-minus');
});

/** Total debt of one balance sheet with a note of 50 and the given further rows [tag, label, amount, own]. */
const sheetDebt = (rows, first = ['NotesPayable', 'Notes payable', 50]) => only({}, { Assets: 9e6, Liabilities: 8e6, LiabilitiesAndStockholdersEquity: 9e6, ...Object.fromEntries([first, ...rows].map((x) => [x[0], x[2]])) },
  [BS('Assets', 'Total assets', 1), ...[first, ...rows].map((x, i) => BS(x[0], x[1], i + 2, x[3] || 0)), BS('Liabilities', 'Total liabilities', 60), BS('LiabilitiesAndStockholdersEquity', 'Total', 61)], 'totalDebt');

test('total debt: borrowings by other names (0001213900-25-019408: credit agreement, 10,750 beside 685,000)', () => {
  assert.equal(sheetDebt([['SubscriptionCreditAgreement', 'Subscription Credit Agreement (Note 6)', 10750, 1], ['UnamortizedCosts', 'Unamortized Subscription Credit Facility issuance costs', -90, 1]], ['LineOfCredit', 'Corporate Credit Facility (Note 6)', 685000]), 695750);
  for (const label of ['FHLB advances', 'Advances from FHLB', 'Borrowed funds', 'Bank indebtedness', 'Portfolio Warehouse Facilities', 'Portfolio Term Financings', 'Liquidity facility']) assert.equal(sheetDebt([['SomethingOwed', label, 7, 1]]), 57, label);
});

test('total debt: a row whose label names another liability is no borrowing, whatever its tag (0001213900-24-023601: fee of 70,299 beside a loan of 480,000)', () => {
  assert.equal(sheetDebt([['NotesPayableCurrentAdministrativeService', 'Administrative service fee payable - related party', 70299, 1]], ['LoansPayableCurrent', 'Loan payable - related party', 480000]), 480000);
  for (const label of ['Dividend payable', 'Accounts payable', 'Franchise tax payable', 'Shares to be issued', 'Resident security deposits', 'Contract liability', 'Payroll liabilities']) assert.equal(sheetDebt([['OtherNotesPayable', label, 7]]), 50, label);
  for (const label of ['Accounts payable - floor plan', 'New market tax credit obligation', 'Payroll Protection Program', 'Long-term debtnet of financing fees']) assert.equal(sheetDebt([['OtherNotesPayable', label, 7]]), 57, label);
  assert.equal(sheetDebt([['DonatedCapitalNote', 'Contributed capital (Note 3(a))', 7, 1], ['LiabilitiesBeforeDebt', 'Sub-total', 9, 1]]), 50);
});

test('total debt: repurchase agreements stay out, and a row that mixes them with borrowings empties it', () => {
  assert.equal(sheetDebt([['SecuritiesSoldUnderAgreementsToRepurchaseAndSecuritiesLoaned', 'Repurchase agreements and securities lending payable', 7, 1]]), 50);
  for (const label of ['Securities sold under agreements to repurchase and other short-term borrowings', 'Repurchase agreements and warehouse facilities', 'Credit facilities and repurchase agreements']) assert.equal(sheetDebt([['RepurchaseAndOther', label, 7, 1]]), 'printed-debt-row-not-counted', label);
});

test('total debt: a printed total of short-term borrowings holds the rows above it beside federal funds (0000705432-17-000014: 7,097 + 866,518 = 873,615)', () => {
  const funds = ['FederalFundsPurchasedAndSecuritiesSoldUnderAgreementsToRepurchase', 'Federal funds purchased and repurchase agreements', 7097], total = ['ShortTermBorrowings', 'Total short-term obligations', 873615], own = ['AdvancesDueWithinOneYear', 'FHLB advances', 866518, 1];
  const long = ['LongTermDebt', 'Total long-term obligations', 601464];
  assert.equal(sheetDebt([own, total, long], funds), 1475079);
  assert.equal(sheetDebt([own, ['ShortTermBorrowings', 'Other short-term borrowings', 873615], long], funds), 2341597);
  assert.equal(sheetDebt([own, ['ShortTermBorrowings', 'Total other short-term obligations', 5000], long], funds), 1472982);
});

test('total debt: what the sheet prints as leases does not complete a long-term row (0001654954-19-003090)', () => {
  const rows = [BS('Assets', 'Total assets', 1), BS('LongTermDebtCurrent', 'Current portion of capital leases', 2), BS('LiabilitiesCurrent', 'Total current liabilities', 3), BS('LongTermDebtNoncurrent', 'Capital leases, net of current portion', 4), BS('OtherLongTermDebtNoncurrent', 'Other term obligations, net of current portion', 5), BS('LiabilitiesAndStockholdersEquity', 'Total', 6)];
  const values = { Assets: 47055177, LongTermDebtCurrent: 107325, LiabilitiesCurrent: 20451991, LongTermDebtNoncurrent: 122040, OtherLongTermDebtNoncurrent: 73952, LiabilitiesAndStockholdersEquity: 47055177 };
  assert.equal(only({}, values, rows, 'totalDebt'), 'only-long-term-debt-on-the-statement');
  assert.equal(only({}, values, rows, 'currentDebt'), 'not-on-the-statement');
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
  // More paper in a note than the printed short-term debt that holds it is the size of a programme or shown as long-term (NXP 2024). A row of maturities alone does not hold it.
  const paper = (label, field) => only({}, { CommercialPaper: 2000, DebtCurrent: 500, LongTermDebtNoncurrent: 10354 }, [sheet[0], sheet[2], BS('DebtCurrent', label, 25), BS('LongTermDebtNoncurrent', 'Long-term debt', 40)], field);
  assert.deepEqual(['shortTermBorrowings', 'currentDebt', 'totalDebt'].map((f) => paper('Short-term debt', f)), ['more-than-the-printed-short-term-debt', 500, 10854]);
  assert.deepEqual(['shortTermBorrowings', 'totalDebt'].map((f) => paper('Current maturities of debt', f)), [2000, 'less-than-a-part-of-it']);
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
  // Also under the tag for the interest on debt (Mondelez 2011: -1,383 million).
  assert.equal(only({ InterestExpenseDebt: -8 }, {}, [], 'interestExpense'), 'expense-with-a-minus');
  assert.equal(only({ InterestExpenseDebt: 8 }, {}, [], 'interestExpense'), 8);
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

test('a count in thousands is found over gaps and in rows of years by the shares on the cover of its report, and never converted (New Concept Energy, New Peoples Bankshares, CION)', () => {
  const D_ = 'WeightedAverageNumberOfDilutedSharesOutstanding', odd = 'count-in-another-unit';
  /** Reports [year, diluted count or null, shares on the cover or null, further facts]. */
  const of = (...list) => {
    const x = expand(1, 'Test', Object.fromEntries(list.map(([y, n, , more = []], i) => ['0000000001-' + String(y + 1).slice(2) + '-00000' + (i + 1), report(y, {}, {}, [], { shares: n ? { [D_]: n } : {}, more })])));
    x.facts.facts.dei = { EntityCommonStockSharesOutstanding: { units: { shares: list.filter((l) => l[2]).map(([y, , k]) => ({ end: (y + 1) + '-01-31', val: k, filed: (y + 1) + '-02-15', form: '10-K', accn: 'x' })) } } };
    const row = H.annualHistory(x.facts, {});
    return row.years.map((y) => [y.f.dilutedShares.v, y.f.dilutedShares.adj, why(row, y.end, 'dilutedShares') || why(row, y.end, 'dilutedShares.adj')]);
  };
  const none = [null, null, odd], fine = (n) => [n, n, undefined], missing = [null, null, 'not-reported'];
  // The year before is missing, so no two neighbours stand against it.
  assert.deepEqual(of([2018, 23.9e6, 24e6], [2019, 23.9e9, 24e6], [2020, null, 24e6], [2021, 24e6, 24e6]), [fine(24e6), missing, none, fine(23.9e6)]);
  // Several years in a row, also the newest ones, and one without a cover beside them.
  assert.deepEqual(of([2017, 5132e3, 5132e3], [2018, 5132e3, 5132e3], [2019, 5132, 5132e3], [2020, 5132, null], [2021, 5132, 5132e3]), [none, none, none, fine(5132e3), fine(5132e3)]);
  assert.deepEqual(of([2018, 5132e3, null], [2019, 5132, null], [2020, 5132, null]), [none, none, none]);
  // The cover itself is a thousand times off (ResMed 2021, Packaging Corp 2026): two other covers speak for the count. One other cover does not settle it.
  assert.deepEqual(of([2018, 144e6, 144e6], [2019, 144e6, 145681], [2020, 146e6, 146e6]), [fine(146e6), fine(144e6), fine(144e6)]);
  assert.deepEqual(of([2019, 144e6, 144e6], [2020, 144e6, 145681]), [none, fine(144e6)]);
  // The two others have to be of the same size: a count far from its own cover beside covers of another size stays in doubt (Tron 2024: 2,030, one cover 796 times as large).
  assert.deepEqual(of([2018, 9e6, 9e6], [2019, 10e6, 10e6], [2020, 2030, 2.1e6])[0], none);
  // Hundreds of times less than its own cover, whatever the exact factor, and nothing in the report bears it out.
  assert.deepEqual(of([2019, 9e6, 9e6], [2020, 9296, 260e6])[0], none);
  // A firm that really had a thousand shares: the cover says so. Its basis does not lead on.
  assert.deepEqual(of([2019, 1000, 1000], [2020, 1e6, 1e6]), [fine(1e6), [1000, null, 'basis-of-the-shares-not-shown']]);
});

test('today’s basis ends where a step between two counts stands in no report', () => {
  const D_ = 'WeightedAverageNumberOfDilutedSharesOutstanding', basis = 'basis-of-the-shares-not-shown';
  const of = (...list) => { const row = run(list.map(([y, n, before]) => report(y, {}, {}, [], { shares: n ? { [D_]: n } : {}, more: before ? [[D_, ...Y(y - 1), before, 'shares']] : [] }))); return row.years.map((y) => [y.f.dilutedShares.v, y.f.dilutedShares.adj, why(row, y.end, 'dilutedShares.adj')]); };
  assert.deepEqual(of([2018, 100e3], [2019, 110e3], [2020, 220e3]), [[220e3, 220e3, undefined], [110e3, null, basis], [100e3, null, basis]]);
  // One report gives both years: shares were issued.
  assert.deepEqual(of([2018, 100e3], [2019, 110e3], [2020, 220e3, 110e3]), [[220e3, 220e3, undefined], [110e3, 110e3, undefined], [100e3, 100e3, undefined]]);
  // Over a missing year.
  assert.deepEqual(of([2018, 100e3], [2019, null], [2020, 200e3]).map((x) => x[1]), [200e3, null, null]);
  assert.deepEqual(of([2018, 100e3], [2019, null], [2020, 110e3]).map((x) => x[1]), [110e3, null, 100e3]);
});

test('a report tagged in thousands as if they were dollars gives no figure', () => {
  // New Concept Energy: the report of 2012 (168) covers 2011 too, the next one gives 2012 in dollars (168,000).
  const full = (y, k, before, own = {}) => report(y, { NetIncomeLoss: y * k, NetCashProvidedByUsedInOperatingActivities: (y + 7) * k, IncomeTaxExpenseBenefit: (y + 1) * k, ...own }, { Assets: (y + 9) * k, StockholdersEquity: (y + 4) * k }, [],
    { more: before ? [['NetIncomeLoss', ...Y(y - 1), (y - 1) * k], ['IncomeTaxExpenseBenefit', ...Y(y - 1), y * k], ['Assets', null, (y - 1) + '-12-31', (y + 8) * k], ['StockholdersEquity', null, (y - 1) + '-12-31', (y + 3) * k]] : [] });
  const net = (row) => row.years.map((y) => y.f.netIncome.v ?? why(row, y.end, 'netIncome')), odd = 'report-in-another-unit';
  // One share per dollar of profit at 1,000 to the unit; the cover counts shares, whatever the amounts are in.
  const covered = (list, shares = 2e6) => { const x = expand(1, 'Test', Object.fromEntries(list.map((r, i) => [`0000000001-2${i}-000001`, r]))), usd = x.facts.facts['us-gaap'].NetIncomeLoss.units.USD.filter((f) => f.form === '10-K');
    x.facts.facts['us-gaap'].EarningsPerShareDiluted = { units: { 'USD/shares': usd.map((f) => ({ ...f, val: 1 })) } };
    (x.facts.facts.dei ||= {}).EntityCommonStockSharesOutstanding = { units: { shares: [...new Map(usd.map((f) => [f.accn, f])).values()].map(({ start, ...f }) => ({ ...f, val: shares })) } };
    return H.annualHistory(x.facts, { rows: x.rows }); };
  const five = [full(2010, 1), full(2011, 1, true), full(2012, 1000, true), full(2013, 1000, true), full(2014, 1000, true)];
  assert.deepEqual(net(covered(five)), [2014000, 2013000, 2012000, 2011000, odd]);
  // The number of reports proves nothing: most of them can repeat the slip. Without the proof of the cover none is read.
  assert.deepEqual(net(covered([full(2011, 1), full(2012, 1, true), full(2013, 1, true), full(2014, 1000, true)])), [2014000, 2013000, odd, odd]);
  assert.deepEqual(net(run(five)), [odd, odd, odd, odd, odd]);
  // The other way round: one report a thousand times too large.
  assert.deepEqual(net(covered([full(2011, 1000), full(2012, 1, true), full(2013, 1, true), full(2014, 1, true)], 2000)), [2014, 2013, 2012, 2011]);
  // As many on either side: nothing shows which are in dollars.
  assert.deepEqual(net(run([full(2011, 1), full(2012, 1000, true)])), [odd, odd]);
  // The slip of one tag, or a table of quarters in thousands, says nothing about the report (Avnet 2018, Ameresco 2012).
  const slip = full(2013, 1000, true);
  slip.facts.IncomeTaxExpenseBenefit.USD.forEach((f) => { f[2] /= 1000; });
  assert.deepEqual(net(run([full(2011, 1000), full(2012, 1000, true), slip, full(2014, 1000, true)])), [2014000, 2013000, 2012000, 2011000]);
  const quarters = full(2013, 1000, true), q = [['2013-01-01', '2013-03-31'], ['2013-04-01', '2013-06-30'], ['2013-07-01', '2013-09-30']];
  for (const t of ['NetIncomeLoss', 'IncomeTaxExpenseBenefit']) quarters.facts[t].USD.push(...q.map(([a, b], i) => [a, b, 5 + i]));
  const ten = { form: '10-Q', filed: '2013-11-05', fy: 2013, rows: [], facts: { NetIncomeLoss: { USD: q.map(([a, b], i) => [a, b, (5 + i) * 1000]) }, IncomeTaxExpenseBenefit: { USD: q.map(([a, b], i) => [a, b, (5 + i) * 1000]) } } };
  assert.deepEqual(net(run([full(2012, 1000), ten, quarters, full(2014, 1000, true)])), [2014000, 2013000, 2012000]);
});

test('after reverse splits a tiny count far below the cover stands where its own report bears it out', () => {
  // Tron 2025: 1:80, 1:10 and 1:10; loss over loss per share and the shares outstanding of the balance sheet give the same size.
  const D_ = 'WeightedAverageNumberOfDilutedSharesOutstanding', odd = 'count-in-another-unit';
  const of = (n, eps, loss, sheet, cover) => { const x = expand(1, 'Test', { '0000000001-21-000001': report(2020, { NetIncomeLoss: loss, NetCashProvidedByUsedInOperatingActivities: loss }, { Assets: 9e6, CommonStockSharesOutstanding: undefined }, [], { shares: { [D_]: n, EarningsPerShareDiluted: eps }, more: sheet ? [['CommonStockSharesOutstanding', null, '2020-12-31', sheet, 'shares']] : [] }) });
    delete x.facts.facts['us-gaap'].IncomeTaxExpenseBenefit;
    (x.facts.facts.dei ||= {}).EntityCommonStockSharesOutstanding = { units: { shares: [{ end: '2021-02-01', val: cover, accn: '0000000001-21-000001', fy: 2020, form: '10-K', filed: '2021-02-15' }] } };
    const row = H.annualHistory(x.facts, { rows: x.rows }); return row.years[0].f.dilutedShares.v ?? why(row, '2020-12-31', 'dilutedShares'); };
  assert.equal(of(3000, -1000, -3000000, 9000, 9e6), 3000);
  // Without the balance sheet, or against it, the report proves nothing; loss per thousand shares would look the same.
  assert.equal(of(3000, -1000, -3000000, null, 9e6), odd);
  assert.equal(of(3000, -1000, -3000000, 3e6, 9e6), odd);
  // Printed to the dollar and the cover about a thousand times the count: count and amounts may both be in thousands (Rave 2012: 8,017 beside 8,438,684).
  assert.equal(of(3000, -1000, -3000001, 9000, 3.1e6), odd);
  assert.equal(of(3000, -1000, -3000001, 9000, 9e6), 3000);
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
  const print = (cik, firstReport, firstYear, assets, flows, filed) => ({ cik, firstReport, firstYear, assets, flows, first: Object.fromEntries([...assets, ...flows].map((k) => [k, filed])), accns: [cik + '-16-000001'] });
  const sheet = ['2014-12-31|5000000'], flows = ['NetIncomeLoss|2014-12-31|9', 'IncomeTaxExpenseBenefit|2014-12-31|4'];
  const old = print('0000000001', '2010-01-01', '2009-12-31', sheet, flows, '2015-02-01'), now = print('0000000002', '2016-02-01', '2015-12-31', sheet, flows, '2016-02-01');
  assert.ok(H.continues(now, old));
  assert.equal(H.continues({ ...now, flows: [] }, old), null);
  assert.equal(H.continues({ ...now, assets: ['2014-12-31|6000000'] }, old), null);
  assert.equal(H.continues(old, now), null);
  // One amount under two tags is one amount; a restated figure beside two that agree does not undo a succession.
  const twice = ['NetIncomeLoss|2014-12-31|9', 'ProfitLoss|2014-12-31|9'], first = Object.fromEntries([...sheet, ...twice].map((k) => [k, '2015-02-01']));
  const early14 = ['2013-12-31|4000000'];
  assert.equal(H.continues({ ...now, assets: early14, flows: twice }, { ...old, assets: early14, flows: twice, first }), null);
  assert.ok(H.continues({ ...now, flows: [...flows, 'ProfitLoss|2014-12-31|7'] }, { ...old, flows: [...flows, 'ProfitLoss|2014-12-31|8'], first: { ...old.first, 'ProfitLoss|2014-12-31|8': '2015-02-01' } }));
  // Knight and Swift: the same figures only after the merger, another business before it.
  const early = ['2010-12-31|3000000', 'NetIncomeLoss|2010-12-31|2', 'IncomeTaxExpenseBenefit|2010-12-31|1'];
  const both = { ...old, assets: [early[0], ...sheet], flows: [...early.slice(1), ...flows], first: { ...Object.fromEntries(early.map((k) => [k, '2011-02-01'])), ...Object.fromEntries([...sheet, ...flows].map((k) => [k, '2015-02-01'])) } };
  assert.equal(H.continues({ ...now, firstReport: '2011-08-01', firstYear: '2011-12-31' }, both), null);
});

const TOP = BS('Assets', 'Total assets', 10), CURRENT = BS('LiabilitiesCurrent', 'Total current liabilities', 30), END = BS('LiabilitiesAndStockholdersEquity', 'Total liabilities and equity', 60);
const E20 = '2020-12-31', none = (tag, flow = 0) => [tag, E20, flow, 'USD', '', null], own = (tag, v, flow = 0) => [tag, E20, flow, 'USD', '', v];
/** Debt fields of a made-up balance sheet: [tag, label, line, amount, own tag]; an amount of null is an empty cell, undefined a row without any figure. */
const sheetOf = (list, field = 'totalDebt', extra = []) => {
  const usual = list.filter(([, , , v, mine]) => v !== null && v !== undefined && !mine);
  const figures = list.flatMap(([tag, , , v, mine]) => (v === null ? [none(tag)] : v !== undefined && mine ? [own(tag, v)] : []));
  return only({}, Object.fromEntries(usual.map(([tag, , , v]) => [tag, v])), [TOP, CURRENT, END, ...list.map(([tag, label, line, , mine]) => BS(tag, label, line, mine ? 1 : 0)), ...extra], field, { figures });
};
const DUE = ['LongTermDebtCurrent', 'Current portion of long-term debt', 21, 5], LONG = ['LongTermDebtNoncurrent', 'Long-term debt', 40, 50];

test('the filer\'s own tag for a borrowing counts, hedges, warrants, commitments, costs and equity do not', () => {
  assert.equal(sheetOf([DUE, LONG, ['HotelLoan', 'Mortgage loan on the hotel', 41, 7, 1]]), 62);
  for (const label of ['Convertible note hedges', 'Notes payable warrants', 'Convertible note derivative liability', 'Forward loan sale commitments', 'Debt issuance costs']) assert.equal(sheetOf([DUE, LONG, ['Mine', label, 41, 7, 1]]), 55, label);
  assert.equal(sheetOf([DUE, LONG, ['TemporaryEquityOfTheNotes', 'Equity part of convertible notes', 41, 7, 1]]), 55);
  assert.equal(sheetOf([DUE, LONG, ['Mine', 'Loans and other liabilities', 41, 7, 1]]), 'printed-debt-row-not-counted');
  assert.equal(sheetOf([DUE, LONG, ['LiabilitiesOtherThanLongTermDebt', 'Notes payable', 41, 7]]), 'printed-debt-row-not-counted');
  assert.equal(sheetOf([DUE, ['LongTermDebtNoncurrent', 'Long-term debt', 40, -50]]), 'printed-debt-row-not-counted');
});

test('leases alone are no debt whatever the tag, obligations beside half of the operating leases stay open', () => {
  assert.equal(sheetOf([['LongTermDebtAndCapitalLeaseObligationsCurrent', 'Current lease liabilities', 21, 5], LONG]), 'only-long-term-debt-on-the-statement');
  const rest = ['LongTermDebtAndCapitalLeaseObligationsCurrent', 'Current portion of long-term obligations', 21, 5];
  assert.equal(sheetOf([rest, LONG]), 55);
  assert.equal(sheetOf([rest, LONG], 'totalDebt', [BS('LeasesLater', 'Operating lease liabilities, net of current portion', 41, 1)]), 'printed-debt-row-not-counted');
});

test('a term of the debt with a row that is not counted stays open', () => {
  assert.equal(sheetOf([DUE, LONG, ['Mine', 'Notes, net of fees and bonuses', 41, 7, 1]], 'longTermDebt'), 57);
  assert.equal(sheetOf([DUE, LONG, ['Mine', 'Loans and other liabilities', 41, 7, 1]], 'longTermDebt'), 'printed-debt-row-not-counted');
  assert.equal(sheetOf([DUE, LONG, ['Mine', 'Loans and other liabilities', 41, 7, 1]], 'currentDebt'), 5);
  const parted = [['Mine', E20, 0, 'USD', 'Party=A', 3], ['Mine', E20, 0, 'USD', 'Party=B', 4]];
  const row = (field) => only({}, { LongTermDebtCurrent: 5, LongTermDebtNoncurrent: 50 }, [TOP, CURRENT, END, BS(DUE[0], DUE[1], 21), BS(LONG[0], LONG[1], 40), BS('Mine', 'Term loan', 41, 1)], field, { figures: parted });
  assert.deepEqual(['longTermDebt', 'currentDebt', 'totalDebt'].map(row), ['printed-row-without-a-figure', 5, 'printed-debt-row-not-counted']);
});

test('a printed total of the debt stands for the rows above it, or the total stays empty', () => {
  const a = ['SeniorNotes', 'Senior notes', 40, 30], b = ['LongTermLineOfCredit', 'Revolving credit facility', 41, 20], total = (v) => ['LongTermDebtNoncurrent', 'Total long-term debt', 42, v];
  assert.equal(sheetOf([DUE, a, b, total(50)]), 55);
  assert.equal(sheetOf([DUE, a, b, total(80)]), 55);
  assert.equal(sheetOf([DUE, ['SeniorNotes', 'Senior notes', 40, 300], ['Mine', 'Less discount on notes', 41, -4, 1], total(296)]), 301);
  assert.equal(sheetOf([DUE, a, b, ['MyTotal', 'Total notes', 42, 40, 1]]), 'printed-debt-row-not-counted');
});

test('a sum between its parts counts once, two tags of one line are one row', () => {
  const three = (a, b, c) => sheetOf([['ShortTermBorrowings', a, 20, 1234], ['LinesOfCreditCurrent', b, 21, 3801], ['CommercialPaper', c, 22, 2567]]);
  assert.equal(three('Foreign revolving credit facilities', 'Revolving debt', 'Domestic revolving credit facility'), 3801);
  assert.equal(three('Commercial paper', 'Total borrowings', 'Bank loans'), 3801);
  // The same figures by chance: the name says that the row is its own, or nothing at all.
  assert.equal(three('Commercial paper', 'Other short-term debt', 'Current portion of long-term debt'), 7602);
  assert.equal(three('Notes payable', 'Convertible notes in default', 'Bank loans'), 7602);
  assert.equal(three('Commercial paper', 'Short-term debt', 'Bank loans'), 'printed-debt-row-not-counted');
  assert.equal(only({}, { LongTermDebtCurrent: 5, LongTermDebtNoncurrent: 50 }, [TOP, CURRENT, END, BS(DUE[0], DUE[1], 21), BS(LONG[0], LONG[1], 40), BS('Mine', LONG[1], 41, 1)], 'totalDebt', { figures: [['Mine', E20, 0, 'USD', '~parts', null]] }), 55);
});

test('a note due from somebody is no borrowing', () => {
  assert.equal(sheetOf([DUE, LONG, ['StockholdersEquityNoteSubscriptionsReceivable', 'Notes due from affiliates', 45, 9]]), 55);
  assert.equal(sheetOf([DUE, LONG, ['Mine', 'Loans due from officers', 45, 9, 1]]), 55);
  assert.equal(sheetOf([DUE, LONG, ['Mine', 'Loans due to officers', 45, 9, 1]]), 64);
});

test('what follows the last total repeats the sheet, unless it is a borrowing of the filer\'s own', () => {
  assert.equal(sheetOf([DUE, LONG, ['SecuredDebt', 'Loans of the trust', 70, 9]]), 55);
  assert.equal(sheetOf([DUE, LONG, ['Mine', 'Loans of a consolidated entity', 70, 9, 1]]), 55);
  assert.equal(sheetOf([DUE, LONG, ['Mine', 'Notes of the finance company', 70, 9, 1]]), 'printed-debt-row-not-counted');
});

test('a sheet that begins with the equity', () => {
  const rows = [TOP, BS('LiabilitiesAndStockholdersEquity', 'Total', 12), BS(DUE[0], DUE[1], 21), CURRENT, BS(LONG[0], LONG[1], 40), BS('Liabilities', 'Total liabilities', 50)];
  assert.equal(only({}, { LongTermDebtCurrent: 5, LongTermDebtNoncurrent: 50 }, rows, 'totalDebt'), 55);
});

test('an empty cell is a nought only where nothing speaks against it', () => {
  const paper = ['CommercialPaper', 'Commercial paper', 18, null];
  assert.equal(sheetOf([paper, DUE, LONG]), 55);
  // A row that shows nothing in any column is a heading; one with amounts by part only has no figure of its own.
  assert.equal(sheetOf([paper.slice(0, 3), DUE, LONG]), 55);
  assert.equal(only({}, { LongTermDebtCurrent: 5, LongTermDebtNoncurrent: 50 }, [TOP, CURRENT, END, BS('CommercialPaper', 'Commercial paper', 18), BS(DUE[0], DUE[1], 21), BS(LONG[0], LONG[1], 40)], 'totalDebt', { figures: [['CommercialPaper', E20, 0, 'USD', '~parts', null]] }), 'printed-row-without-a-figure');
  assert.equal(only({}, { LongTermDebtCurrent: 5, LongTermDebtNoncurrent: 50 }, [TOP, CURRENT, END, BS('CommercialPaper', 'Commercial paper', 18), BS(DUE[0], DUE[1], 21), BS(LONG[0], LONG[1], 40)], 'totalDebt', { more: [['CommercialPaper', null, '2019-12-31', 8]] }), 'printed-row-without-a-figure');
  // The amount stands under another tag of the same line.
  assert.equal(only({}, { ShortTermBorrowings: 8 }, [TOP, CURRENT, END, BS('CommercialPaper', 'Commercial paper', 20), BS('ShortTermBorrowings', 'Commercial paper', 21)], 'totalDebt', { figures: [none('CommercialPaper')] }), 8);
  // Another report gives an amount for the same day.
  const later = report(2021, {}, { CommercialPaper: 9 }, [TOP, CURRENT, END, BS('CommercialPaper', 'Commercial paper', 20)], { more: [['CommercialPaper', null, E20, 6]] });
  const row = run([report(2020, {}, {}, [TOP, CURRENT, END, BS('CommercialPaper', 'Commercial paper', 20)], { figures: [none('CommercialPaper')] }), { ...later, figures: [] }]);
  assert.notEqual(year(row, E20).f.shortTermBorrowings.v1, 0);
});

test('a total beside a blank row is open, the printed part stands, and the blank is no nought (Korn Ferry 0001564590-19-024039 prints 222,878 of long-term debt and a dash for the current part)', () => {
  const rows = [TOP, BS(DUE[0], DUE[1], 21), CURRENT, BS(LONG[0], LONG[1], 40), END], more = [[DUE[0], null, '2019-12-31', 8], [LONG[0], null, '2019-12-31', 60]];
  const of = (instants, extra = {}) => { const y = run([report(2020, {}, instants, rows, { more, ...extra })]); return ['totalDebt', 'longTermDebt', 'currentDebt'].map((k) => year(y, E20).f[k].v ?? why(y, E20, k)); };
  const open = 'printed-row-without-a-figure';
  assert.deepEqual(of({ LongTermDebtNoncurrent: 50 }), [open, 50, open]);
  // Blanks alone, or beside a printed nought, prove no nought.
  assert.deepEqual([of({}), of({ LongTermDebtNoncurrent: 0 })], [[open, open, open], [open, 0, open]]);
  // Another report gives an amount for the blank cell.
  const next = run([report(2020, {}, { LongTermDebtNoncurrent: 50 }, rows, { more }), report(2021, {}, { LongTermDebtNoncurrent: 40, LongTermDebtCurrent: 5 }, rows, { more: [[DUE[0], null, E20, 7]] })]);
  assert.equal(why(next, E20, 'totalDebt'), open);
});

test('a row of one division or entity: the parts that make up the whole of a balance sheet row are added', () => {
  const part = (tag, name, v) => [tag, E20, 0, 'USD', 'Division=' + name, v];
  const rows = [TOP, BS('CommercialPaper', 'Commercial paper', 20), BS(DUE[0], DUE[1], 21), CURRENT, BS(LONG[0], LONG[1], 40), END];
  const parts = [part('CommercialPaper', 'A', 1), part('CommercialPaper', 'B', 2), part(LONG[0], 'A', 20), part(LONG[0], 'B', 30)];
  const of = (figures) => only({}, { CommercialPaper: 3, LongTermDebtCurrent: 5 }, rows, 'totalDebt', { figures });
  assert.equal(of(parts), 58);
  assert.equal(of([...parts, part(LONG[0], 'C', 7)]), 'printed-row-without-a-figure');
  assert.equal(of(parts.slice(1)), 'printed-row-without-a-figure');
  // One part of another axis is larger than the sum: the tag stands for a second row. A fair value says nothing.
  assert.equal(of([...parts, [LONG[0], E20, 0, 'USD', 'RelatedParty=Other', 60]]), 'printed-row-without-a-figure');
  assert.equal(of([...parts, [LONG[0], E20, 0, 'USD', 'FairValueByMeasurementBasis=Estimate', 60]]), 58);
  // What is offset between the parts stands on an axis of its own; the equity of guarantors is in that of the parent.
  assert.equal(of([...parts, [LONG[0], E20, 0, 'USD', 'ConsolidationItems=ConsolidationEliminations', -4]]), 'printed-row-without-a-figure');
  assert.equal(of(parts.map(([t, e, f, u, p, v]) => [t, e, f, u, p.replace('=A', '=GuarantorSubsidiaries'), v])), 'printed-row-without-a-figure');
  // The part of convertible notes that stands with the equity is no debt.
  const notes = [TOP, BS(LONG[0], LONG[1], 40), BS('DebtInstrumentConvertibleCarryingAmountOfTheEquityComponent', 'Convertible senior notes', 45), END];
  assert.equal(only({}, { [LONG[0]]: 50, LongTermDebtCurrent: 5, DebtInstrumentConvertibleCarryingAmountOfTheEquityComponent: 4 }, [...notes, BS(DUE[0], DUE[1], 21), CURRENT], 'totalDebt'), 55);
});

test('short-term investments: the printed name decides between cash and the total of current assets', () => {
  const cashTag = 'CashAndCashEquivalentsAtCarryingValue', rows = (label, line = 5) => [BS(cashTag, 'Cash', 2), BS('Mine', label, line, 1), BS('AssetsCurrent', 'Total current assets', 9), TOP, END];
  const of = (label, line, v = 7) => only({}, { [cashTag]: 5 }, rows(label, line), 'shortTermInvestments', { figures: [own('Mine', v)] });
  assert.deepEqual(['Short-term investments', 'Investments', 'Marketable debt securities', 'Certificates of deposit'].map((l) => of(l)), [7, 7, 7, 7]);
  assert.deepEqual(['Restricted investments', 'Investments held for customers', 'Receivable for securities sold'].map((l) => of(l)), Array(3).fill('not-on-the-statement'));
  assert.equal(of('Short-term investments', 1), 'not-on-the-statement');
  assert.equal(of('Short-term investments', 5, null), 0);
  assert.equal(of('Cash and short-term investments'), 'only-together-with-cash');
});

const BEFORE = CF('NetCashProvidedByUsedInInvestingActivities', 'Net cash used in investing activities', 20);
const spent = (list, field = 'capex') => only(Object.fromEntries(list.filter(([, , , , mine]) => !mine).map(([tag, , , v]) => [tag, v])), {}, [BEFORE, ...list.map(([tag, label, line, , mine]) => CF(tag, label, line, mine ? 1 : 0))], field, { figures: list.filter(([, , , , mine]) => mine).map(([tag, , , v]) => own(tag, v, 1)) });
const PLANT = 'PaymentsToAcquirePropertyPlantAndEquipment';

test('capex: a row that leaves something out counts with the row beside it, a kind of it with the other kinds', () => {
  assert.equal(spent([[PLANT, 'Purchases of equipment, excluding rental equipment', 1, 5], ['Mine', 'Purchases of rental equipment', 2, 7, 1]]), 12);
  assert.equal(spent([[PLANT, 'Purchases of equipment, excluding rental equipment', 1, 5]]), 'may-be-one-part-of-the-capital-expenditures');
  assert.equal(spent([[PLANT, 'Purchases of equipment, excluding acquisitions of businesses', 1, 5], ['Mine', 'Purchases of rental equipment', 2, 7, 1]]), 5);
  assert.equal(spent([['A', 'Capital maintenance expenditures', 1, 5, 1], [PLANT, 'Capital expansion expenditures', 2, 7]]), 12);
  assert.equal(spent([[PLANT, 'Capital expenditures', 1, 5], ['B', 'Other capital expenditures', 2, 7, 1]]), 12);
});

test('capex: what stands below the total of the investing part is no payment, a tag for another payment no purchase', () => {
  assert.equal(spent([[PLANT, 'Purchases of equipment', 1, 5], ['B', 'Other capital expenditures', 30, 7, 1]]), 5);
  assert.equal(spent([['PaymentsToAcquireBusinessesNetOfCashAcquired', 'Capital expenditures', 1, 5]]), 'label-and-tag-disagree');
});

test('capex: improvements beside other rows of building work are a part', () => {
  const some = ['PaymentsForCapitalImprovements', 'Building improvements', 1, 5];
  assert.equal(spent([some]), 5);
  assert.equal(spent([some, ['Mine', 'Development in process', 2, 7, 1]]), 'several-rows-of-investment');
});

/** Net interest of a made-up income statement: [tag, label, amount] in printed order. */
const income = (list, field = 'interestExpenseNet') => only(Object.fromEntries(list.map(([tag, , v]) => [tag, v])), {}, list.map(([tag, label], i) => IS(tag, label, i + 1)), field);
const P = 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', NET = 'InterestIncomeExpenseNet', OP = 'OperatingIncomeLoss';

test('net interest: the way from the operating result to the income before taxes gives the sign, whatever sign the report uses', () => {
  for (const v of [40, -40]) {
    assert.equal(income([[OP, 'Operating income', 1000], [NET, 'Interest, net', v], [P, 'Income before taxes', 960]]), 40);
    assert.equal(income([[OP, 'Operating income', 1000], [NET, 'Interest, net', v], [P, 'Income before taxes', 1040]]), -40);
  }
  assert.equal(income([[OP, 'Operating income', 1000], [NET, 'Interest, net', 40], ['OtherNonoperatingIncomeExpense', 'Other income', 300], [P, 'Income before taxes', 1260]]), 40);
  assert.equal(income([[OP, 'Operating income', 1000], [NET, 'Interest, net', 40], [P, 'Income before taxes', 777]]), 'sign-of-the-net-interest-not-shown');
  assert.equal(income([[NET, 'Interest, net', 40], [P, 'Income before taxes', 777]]), 'sign-of-the-net-interest-not-shown');
});

test('net interest: from the sales through every cost, or from expense less income', () => {
  assert.equal(income([['Revenues', 'Sales', 900000], ['CostOfRevenue', 'Cost of sales', 500000], ['MarketingExpense', 'Marketing expense', 100000], [NET, 'Interest, net', -40000], [P, 'Income before taxes', 260000]]), 40000);
  assert.equal(income([['InterestExpense', 'Interest expense', 50], ['InvestmentIncomeInterest', 'Interest income', 10], [NET, 'Interest expense, net', -40], [P, 'Income before taxes', 777]]), 40);
});

test('net interest and interest expense never take each other\'s place', () => {
  const rows = [[OP, 'Operating income', 1000], ['InterestExpense', 'Interest expense, net', 40], [P, 'Income before taxes', 960]];
  assert.deepEqual([income(rows), income(rows, 'interestExpense')], [40, 'only-net-of-interest-income']);
  const both = [[OP, 'Operating income', 1000], ['InterestExpense', 'Interest expense', 50], ['InvestmentIncomeInterest', 'Interest income', 10], [NET, 'Interest expense, net', 40], [P, 'Income before taxes', 960]];
  assert.deepEqual([income(both), income(both, 'interestExpense')], [40, 50]);
  assert.equal(income([[OP, 'Operating income', 1000], ['InterestExpense', 'Interest expense', 40], [P, 'Income before taxes', 960]]), 'no-such-line-on-the-statement');
  assert.equal(income([['InterestExpense', 'Interest on notes', 30], [OP, 'Operating income', 1000], [NET, 'Interest, net', 40], [P, 'Income before taxes', 960]], 'interestExpense'), 'only-parts-of-the-interest');
  assert.equal(income([[NET, 'Interest expense, net', 40], ['InterestRevenueExpenseNet', 'Net interest', 40]]), 'several-rows-of-net-interest');
});

test('no revenue in a report of the parent company alone is no figure', () => {
  const row = run([report(2020, { OperatingLeaseLeaseIncome: 80 }, {}, [IS('OperatingLeaseLeaseIncome', 'Leasing'), IS('RevenueFromRelatedParties', 'Fees', 2)]), report(2020, { Revenues: 0 }, {}, [IS('Revenues', 'Revenues')], { form: '10-K/A', filed: '2021-04-30' })]);
  assert.equal(why(row, E20, 'revenue'), 'no-total-of-the-revenue-on-the-statement');
});

test('counts by class: the classes whose earnings give the net income', () => {
  const part = (tag, cls, v, unit) => [tag, E20, 1, unit, 'ClassOfStock=' + cls, v], n = (cls, v) => part(D, cls, v, 'shares'), eps = (cls, v) => part(E, cls, v, 'USD/shares');
  const of = (...figures) => only({ NetIncomeLoss: 2000 }, {}, [IS(D, 'Diluted shares'), IS(E, 'Diluted earnings per share', 2)], 'dilutedShares', { figures });
  assert.equal(of(n('A', 1000), eps('A', 2), n('B', 100), eps('B', 3)), 1000);
  assert.equal(of(n('A', 700), eps('A', 2), n('B', 200), eps('B', 3)), 900);
  assert.equal(of(n('A', 700), eps('A', 2), n('B', 100), eps('B', 3)), 'only-by-class-of-shares');
  assert.equal(of(n('A', 700), n('B', 100)), 'only-by-class-of-shares');
});

test('a count in millions is put right where two figures of the report show its unit', () => {
  const s = { [D]: 500, [E]: 2 }, flows = { NetIncomeLoss: 1e9, IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest: 1.2e9 };
  assert.equal(only(flows, {}, [], 'dilutedShares', { shares: s }), 5e8);
  assert.equal(only({ NetIncomeLoss: 1e9 }, {}, [], 'dilutedShares', { shares: s }), 'count-in-another-unit');
});

const ofGoodwill = (rows, instants, extra) => only({}, instants, [TOP, ...rows], 'goodwill', extra);
test('an empty cell: what speaks against a nought, one by one', () => {
  const row = BS('Goodwill', 'Goodwill', 5), before = { more: [['Goodwill', null, '2019-12-31', 8]] };
  assert.equal(ofGoodwill([row], {}, { figures: [none('Goodwill')] }), 0);
  // An amount in the column beside it proves nothing; the nought another report gives does.
  assert.equal(ofGoodwill([row], {}, before), 'printed-row-without-a-figure');
  const own20 = { ...report(2020, {}, {}, [TOP, row], before), figures: [] }, next = report(2021, {}, { Goodwill: 0 }, [TOP, row], { more: [['Goodwill', null, E20, 0]], figures: [] });
  assert.deepEqual([run([own20, next]), run([own20])].map((x) => year(x, E20).f.goodwill.v), [0, null]);
  assert.equal(ofGoodwill([row], {}, { ...before, figures: [['Goodwill', E20, 0, 'USD', '~parts', null]] }), 'printed-row-without-a-figure');
  assert.equal(ofGoodwill([row, BS('OtherGoodwill', 'Goodwill', 6, 1)], {}, { figures: [none('Goodwill'), own('OtherGoodwill', 9)] }), 'printed-row-without-a-figure');
  // An amount of the same year for another span of days.
  assert.equal(only({}, {}, [BEFORE, CF(PLANT, 'Purchases of equipment')], 'capex', { figures: [none(PLANT, 1)] }), 0);
  assert.equal(only({}, {}, [BEFORE, CF(PLANT, 'Purchases of equipment')], 'capex', { figures: [none(PLANT, 1)], more: [[PLANT, '2020-10-01', E20, 5]] }), 'printed-row-without-a-figure');
});

test('an empty cell gives way to the amount another report prints for that day, also inside a total', () => {
  const rows = [TOP, CURRENT, END, BS('CommercialPaper', 'Commercial paper', 18), BS(DUE[0], DUE[1], 21), BS(LONG[0], LONG[1], 40)], debts = { LongTermDebtCurrent: 5, LongTermDebtNoncurrent: 50 };
  const next = report(2021, {}, { CommercialPaper: 9, ...debts }, rows, { more: [['Assets', null, E20, 1000], ['CommercialPaper', null, E20, 6], ['LongTermDebtCurrent', null, E20, 5], ['LongTermDebtNoncurrent', null, E20, 50]] });
  const c = year(run([report(2020, {}, debts, rows, { figures: [none('CommercialPaper')] }), next]), E20).f.totalDebt;
  assert.deepEqual([c.v, c.v1, c.filed1], [61, 61, '2022-02-15']);
});

test('a printed row without a figure and an empty row of revenue', () => {
  const contract = 'RevenueFromContractWithCustomerExcludingAssessedTax';
  assert.equal(only({}, {}, [IS(contract, 'Revenue')], 'revenue', { figures: [none(contract, 1)] }), 0);
  assert.equal(only({}, {}, [IS(contract, 'Revenue')], 'revenue'), 'printed-row-without-a-figure');
  assert.equal(only({}, {}, [BEFORE, CF(PLANT, 'Purchases of equipment')], 'capex'), 'printed-row-without-a-figure');
  assert.equal(only({}, {}, [IS(NET, 'Interest, net')], 'interestExpenseNet'), 'printed-row-without-a-figure');
  assert.equal(only({}, {}, [IS(NET, 'Interest, net')], 'interestExpenseNet', { figures: [none(NET, 1)] }), 0);
  assert.equal(income([[NET, 'Interest, net', 0]]), 0);
  assert.equal(only({}, { CashAndCashEquivalentsAtCarryingValue: 5 }, [BS('CashAndCashEquivalentsAtCarryingValue', 'Cash', 1), BS('ShortTermInvestments', 'Investments', 5), BS('AssetsCurrent', 'Current assets', 9), TOP], 'shortTermInvestments'), 'printed-row-without-a-figure');
});

test('rows that speak of debt without being one', () => {
  assert.equal(sheetOf([DUE, LONG, ['Mine', 'Deferred income on loans', 41, 7, 1]]), 55);
  assert.equal(sheetOf([DUE, LONG, ['Mine', 'Notes payable and accrued expenses', 41, 7, 1]]), 'printed-debt-row-not-counted');
  assert.equal(sheetOf([DUE, LONG, ['TemporaryEquityRedeemable', 'Redeemable notes', 41, 7, 1]]), 55);
  assert.equal(sheetOf([DUE, ['LongTermDebtNoncurrent', 'Total long-term obligations', 42, 50]], 'totalDebt', [BS('LeasesLater', 'Operating lease liabilities, net of current portion', 41, 1), BS('LeasesNow', 'Operating lease liabilities, current portion', 22, 1)]), 'printed-debt-row-not-counted');
  assert.equal(sheetOf([['ShortTermBorrowings', 'Domestic loans', 20, 20], ['LinesOfCreditCurrent', 'Foreign loans', 21, 30], ['CommercialPaper', 'Loans, all', 22, 50]]), 50);
});

test('a sheet that prints equity and long-term debt first, and a net amount below the borrowing', () => {
  const first = [TOP, BS('StockholdersEquity', 'Total equity', 11), BS('Bonds', 'First mortgage bonds', 12, 1), BS(LONG[0], LONG[1], 13), BS('AllLong', 'Total long-term debt', 14, 1), BS(DUE[0], DUE[1], 21), CURRENT, END];
  const of = (field, total) => only({}, { StockholdersEquity: 100, LongTermDebtCurrent: 5, LongTermDebtNoncurrent: 50 }, first, field, { figures: [own('Bonds', 7), own('AllLong', total)] });
  assert.deepEqual(['longTermDebt', 'currentDebt', 'totalDebt'].map((f) => of(f, 59)), [57, 5, 62]);
  assert.equal(only({}, { LineOfCredit: 100, LongTermDebt: 98 }, [TOP, BS('LineOfCredit', 'Credit facility', 18), BS('LongTermDebt', 'Net long-term debt', 20), END], 'totalDebt'), 98);
});

test('rows of building work under a usual tag, and a purchase under a tag of the filer that no rule knows', () => {
  assert.equal(spent([['PaymentsToDevelopRealEstateAssets', 'Development', 1, 5], ['PaymentsForCapitalImprovements', 'Improvements', 2, 7]]), 'several-rows-of-investment');
  assert.equal(spent([['Mine', 'Additions to tooling', 1, 5, 1]]), 'own-tag-of-the-filer');
  assert.equal(spent([['PaymentsToAcquireOtherPropertyPlantAndEquipment', 'Purchases of land use rights and other intangible assets', 1, 5]]), 'may-be-one-part-of-the-capital-expenditures');
  assert.equal(spent([[PLANT, 'Purchases of property, equipment and intangible assets', 1, 5]]), 5);
});

test('net interest: a row turned against its tag, and several only where chance is excluded', () => {
  const rows = (end) => [[OP, 'Operating income', 100123], [NET, 'Interest, net', 4321], ['OtherNonoperatingIncomeExpense', 'Other', 30456], ['ForeignCurrencyTransactionGainLossBeforeTax', 'Currency', 7089], [P, 'Income before taxes', end]];
  assert.equal(income(rows(100123 - 4321 - 30456 + 7089)), 4321);
  assert.equal(income(rows(100123 + 4321 - 30456 - 7089)), -4321);
  assert.equal(income([[OP, 'Operating income', 100], [NET, 'Interest, net', 4], ['OtherNonoperatingIncomeExpense', 'Other', 3], ['ForeignCurrencyTransactionGainLossBeforeTax', 'Currency', 7], [P, 'Income before taxes', 94]]), 'sign-of-the-net-interest-not-shown');
});

test('an expense of one report that is smaller than the net expense of another is a part', () => {
  const row = run([report(2020, { [OP]: 1000, [NET]: 40, [P]: 960 }, {}, [IS(OP), IS(NET, 'Interest, net', 2), IS(P, 'Income before taxes', 3)]), report(2021, { InterestExpense: 31 }, {}, [IS('InterestExpense', 'Interest on notes')], { more: [['InterestExpense', ...Y(2020), 30]] })]);
  assert.deepEqual([year(row, E20).f.interestExpenseNet.v, why(row, E20, 'interestExpense')], [40, 'only-parts-of-the-interest']);
});

test('a report without rows in SEC\'s sets says so when it borrows those of the nearest one', () => {
  const rows = [TOP, CURRENT, END, BS(DUE[0], DUE[1], 21), BS(LONG[0], LONG[1], 40)];
  const row = run([report(2020, {}, { LongTermDebtCurrent: 5, LongTermDebtNoncurrent: 50 }, rows, { figures: [] }), report(2021, {}, { LongTermDebtNoncurrent: 50 }, [])]);
  assert.equal(why(row, '2021-12-31', 'totalDebt'), 'printed-row-without-a-figure:of-the-nearest-report');
});

test('equity without the share of others, current liabilities of a sheet without current items', () => {
  const all = 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest';
  assert.equal(only({}, { [all]: 100, MinorityInterest: 20 }, [], 'equity'), 80);
  assert.equal(only({}, {}, [TOP, END], 'currentLiabilities'), 'balance-sheet-without-current-items');
});

test('goodwill that is no running balance (Urban Outfitters 10-K 0000950170-23-011597: "a carrying value after impairment of $48,970 primarily related to the right-of-use assets")', () => {
  const G = 'Goodwill', at = (y) => [G, null, y + '-12-31', 50 + y - 2020], of = (y, days, extra = []) => report(y, {}, {}, [TOP, END, ...extra], { more: [['Assets', null, (y - 1) + '-12-31', 1000], ...days.map(at)] });
  const goodwill = (reports) => { const row = run(reports); return row.years.map((x) => x.f.goodwill.v ?? why(row, x.end, 'goodwill')); };
  const BROKEN = 'only-in-notes-and-not-for-every-balance-sheet';
  assert.deepEqual(goodwill([of(2020, [2020, 2019]), of(2021, [2020, 2019]), of(2022, [2022])]).slice(0, 3), [BROKEN, BROKEN, BROKEN]);
  // One of the two alone is a balance: written off and never bought again, bought in the year, or left out by one report only.
  assert.deepEqual(goodwill([of(2020, [2020, 2019]), of(2021, [2020])]).slice(1, 2), [50]);
  assert.deepEqual(goodwill([of(2020, [2020]), of(2021, [2021, 2020])]).slice(0, 2), [51, 50]);
  assert.deepEqual(goodwill([of(2020, [2020, 2019]), of(2021, [2020]), of(2022, [2022, 2021])]).slice(0, 3), [52, 51, 50]);
  // A balance sheet that names goodwill settles it.
  assert.equal(goodwill([of(2020, [2020, 2019], [BS('Mine', 'Goodwill and other intangible assets', 20, 1)]), of(2021, [2020]), of(2022, [2022])])[0], 52);
});

test('rows a caller must keep', () => {
  const keep = [['BS', 'Mine', true, 'Term loan'], ['BS', 'Mine', true, 'Marketable securities'], ['BS', 'Mine', true, 'Operating lease liabilities'], ['BS', 'Liabilities', false, 'Total liabilities'], ['CF', 'Mine', true, 'Capital expenditures'], ['CF', 'PaymentsForX', false, 'Development of land'], ['IS', 'Mine', true, 'Interest, net'], ['IS', 'Mine', true, 'Cost of fuel'], ['IS', 'IncomeLossFromContinuingOperations', false, 'Income from operations'], ['CI', 'Mine', true, 'Total operating income'],
    ['BS', 'DebtandCapitalLeaseObligations', true, 'Total'], ['BS', 'Mine', true, 'Federal Reserve line of credit']];
  const drop = [['BS', 'Mine', true, 'Inventories'], ['CF', 'ProceedsFromX', false, 'Development of land'], ['CF', 'Mine', true, 'Change in inventories'], ['IS', 'Mine', true, 'Earnings per share']];
  assert.deepEqual([...keep, ...drop].map((x) => H.isUsefulRow(...x)), [...keep.map(() => true), ...drop.map(() => false)]);
});

test('a report whose rows are unknown: figures that are unmistakable count, the others say why not', () => {
  assert.equal(only({ OperatingIncomeLoss: 9 }, {}, [], 'operatingIncome'), 'statement-rows-unknown');
  assert.equal(only({ [NET]: 9 }, {}, [], 'interestExpenseNet'), 'statement-rows-unknown');
  assert.equal(only({ Revenues: 0 }, {}, [], 'revenue'), 'statement-rows-unknown');
  assert.equal(only({ Revenues: 90 }, {}, [], 'revenue'), 90);
  assert.equal(only({ Revenues: 90, SalesRevenueNet: 70 }, {}, [], 'revenue'), 'revenue-tags-disagree');
  assert.equal(only({ [PLANT]: 9 }, {}, [], 'capex'), 9);
  assert.equal(only({}, { ShortTermInvestments: 9 }, [], 'shortTermInvestments'), 9);
});

test('depreciation: the printed total, or the printed parts together', () => {
  const total = 'DepreciationDepletionAndAmortization', d = 'Depreciation', a = 'AmortizationOfIntangibleAssets';
  assert.equal(only({ [total]: 9, [d]: 5 }, {}, [CF(total), CF(d, d, 2)], 'depreciation'), 9);
  assert.equal(only({ [d]: 5, [a]: 3 }, {}, [CF(d), CF(a, a, 2)], 'depreciation'), 8);
  assert.equal(only({ [d]: 5 }, {}, [CF('ShareBasedCompensation')], 'depreciation'), 'only-depreciation-in-notes');
});

test('two rows of revenue that differ: the one the costs confirm, or none', () => {
  const a = 'RevenueFromContractWithCustomerExcludingAssessedTax', b = 'RevenueFromContractWithCustomerIncludingAssessedTax', rows = [IS(a, 'Sales'), IS(b, 'Net sales', 2)];
  assert.equal(only({ [a]: 80, [b]: 75, GrossProfit: 35, CostOfRevenue: 40 }, {}, rows, 'revenue'), 75);
  assert.equal(only({ [a]: 80, [b]: 75 }, {}, rows, 'revenue'), 'revenue-tags-disagree');
});

test('cash of the balance sheet, else of the cash flow statement', () => {
  const cashTag = 'CashAndCashEquivalentsAtCarryingValue';
  assert.equal(only({}, { [cashTag]: 5 }, [TOP, BS('CashCashEquivalentsAndShortTermInvestments', 'Cash and investments', 2)], 'cash'), 5);
});

const EPS = 'EarningsPerShareDiluted', SHEET = 'CommonStockSharesOutstanding';
/** Two annual reports a year apart: earnings per share of 2018 and 2017 in both, no weighted counts. */
const twice = ({ was, is, income: [n, m] = [5000, 5000], count, unchanged }) => {
  const of = (list, more = []) => [...list.map(([y, v]) => [EPS, ...Y(y), v, 'USD/shares']), ...more];
  return run([report(2018, { NetIncomeLoss: n }, {}, [], { more: of([...was, ...(unchanged ? [[2016, 7]] : [])], count ? [[SHEET, null, '2018-12-31', 1000, 'shares'], ['NetIncomeLoss', ...Y(2017), 4000]] : [['NetIncomeLoss', ...Y(2017), 4000]]) }),
    report(2019, { NetIncomeLoss: 6000 }, {}, [], { more: of([...is, ...(unchanged ? [[2016, 7]] : [])], [['NetIncomeLoss', ...Y(2018), m], ['NetIncomeLoss', ...Y(2017), 4000], ...(count ? [[SHEET, null, '2018-12-31', count, 'shares']] : [])]) })]).splits.map((s) => s.factor);
};
test('a split without weighted counts of one period in two reports: earnings per share with a second sign', () => {
  assert.deepEqual(twice({ was: [[2018, 100], [2017, 80]], is: [[2018, 5], [2017, 4]] }), [20]);
  assert.deepEqual(twice({ was: [[2018, 5], [2017, 4]], is: [[2018, 50], [2017, 40]] }), [0.1]);
  assert.deepEqual(twice({ was: [[2018, 100]], is: [[2018, 5]], count: 20000 }), [20]);
  assert.deepEqual(twice({ was: [[2018, 1.004], [2017, 2.002]], is: [[2018, 2508], [2017, 5003]] }), [1 / 2500]);
  assert.deepEqual(twice({ was: [[2018, 100]], is: [[2018, 5]], count: 1010 }), []);
  assert.deepEqual(twice({ was: [[2018, 100]], is: [[2018, 5]] }), []);
  // Another income, another factor, another unit, or a period that stayed as it was.
  assert.deepEqual(twice({ was: [[2018, 100]], is: [[2018, 5]], income: [5000, 250], count: 20000 }), []);
  assert.deepEqual(twice({ was: [[2018, 100], [2017, 80]], is: [[2018, 73], [2017, 58.4]] }), []);
  assert.deepEqual(twice({ was: [[2018, 9000], [2017, 8000]], is: [[2018, 9], [2017, 8]] }), []);
  assert.deepEqual(twice({ was: [[2018, 100], [2017, 80]], is: [[2018, 5], [2017, 4]], unchanged: true }), []);
  // Cents too few to tell the factor.
  assert.deepEqual(twice({ was: [[2018, 0.04], [2017, 0.06]], is: [[2018, 0.02], [2017, 0.03]] }), []);
});

// Part 3: counts derived from net income and earnings per share, and counts of one class

const DERIVED = 'dilutedSharesDerived', SHARES_OF = 'CommonStockSharesOutstanding';
const derivedOf = (row, end) => { const c = year(row, end).f[DERIVED]; return c?.v ?? why(row, end, DERIVED); };
/** History of a fixture without its printed weighted counts. */
const withoutCounts = (name) => {
  const x = fixture(name), count = /^WeightedAverageNumber/, gaap = x.facts.facts['us-gaap'];
  for (const t of Object.keys(gaap)) if (count.test(t)) delete gaap[t];
  for (const a of Object.keys(x.figures || {})) x.figures[a] = x.figures[a].filter((f) => !count.test(f.tag));
  return H.annualHistory(x.facts, { rows: x.rows, figures: x.figures });
};

/** Diluted counts of class A (with class B as converted) and class C in the note "Net Income Per Share", thousands, before the split of 2022; the last three figures are millions after it. */
const ALPHABET = {
  '2017-12-31': [345942 + 357642, '0001652044-18-000007'], '2018-12-31': [346101 + 357184, '0001652044-20-000008'], '2019-12-31': [346342 + 352214, '0001652044-20-000008'],
  '2020-12-31': [346084 + 340944, '0001652044-22-000019'], '2021-12-31': [345755 + 331919, '0001652044-22-000019'],
};
test('derived count against the note of the same report (Alphabet 10-K 0001652044-18-000007, -20-000008, -22-000019; after the split -23-000016: 6,922 + 6,819 and -24-000022: 6,915 + 6,638)', () => {
  const row = historyOf('alphabetshares');
  for (const [end, [thousands]] of Object.entries(ALPHABET)) {
    const c = year(row, end).f[DERIVED];
    assert.equal(year(row, end).f.dilutedShares.v, null);
    assert.ok(c.roundLow1 <= thousands * 1e3 && thousands * 1e3 <= c.roundHigh1, end + ' ' + JSON.stringify(c));
  }
  for (const [end, millions] of [['2020-12-31', 6922 + 6819], ['2021-12-31', 6915 + 6638]]) {
    const c = year(row, end).f[DERIVED];
    assert.ok(c.roundLow <= millions * M && millions * M <= c.roundHigh, end);
  }
});

test('a derived count carries its inputs, their days and both bases (Alphabet: 40,269 / 58.61 filed 2022-02-02, 40,269 / 2.93 filed 2023-02-03)', () => {
  const c = year(historyOf('alphabetshares'), '2020-12-31').f[DERIVED];
  assert.deepEqual([c.netIncome1, c.eps1, c.filed1, c.v1], [40269 * M, 58.61, '2022-02-02', Math.round(40269 * M / 58.61)]);
  assert.deepEqual([c.netIncome, c.eps, c.filed, c.v, c.tag], [40269 * M, 2.93, '2023-02-03', Math.round(40269 * M / 2.93), 'NetIncomeLoss/EarningsPerShareDiluted']);
});

test('the split of 20 for 1 goes into every derived count once (Alphabet, July 2022)', () => {
  const row = historyOf('alphabetshares');
  for (const [end, [thousands]] of Object.entries(ALPHABET)) assert.ok(Math.abs(year(row, end).f[DERIVED].adj / (thousands * 1e3 * 20) - 1) < 0.001, end + ' ' + year(row, end).f[DERIVED].adj);
  // Only reports from before the split, and one later number of shares outstanding (12,849 million): the counts stay as derived, and none passes as today's.
  const x = fixture('alphabetshares', ['0001652044-18-000007', '0001652044-20-000008']);
  x.facts.facts['us-gaap'].CommonStockSharesOutstanding.units.shares.push({ end: '2022-12-31', val: 12849 * M, accn: '0001652044-23-000016', form: '10-Q', filed: '2023-02-03' });
  const early = H.annualHistory(x.facts, { rows: x.rows, figures: x.figures });
  for (const end of ['2019-12-31', '2018-12-31', '2017-12-31']) assert.deepEqual([Math.round(year(early, end).f[DERIVED].v / 1e8), year(early, end).f[DERIVED].adj, why(early, end, DERIVED + '.adj')], [7, null, 'basis-of-the-shares-not-shown']);
});

test('no derived count where the classes earned different amounts (Alphabet 2015: 22.84 and 24.34) or operations were discontinued (2014)', () => {
  const row = historyOf('alphabetshares');
  assert.equal(derivedOf(row, '2015-12-31'), 'earnings-per-share-differ-by-class');
  assert.equal(derivedOf(row, '2014-12-31'), 'discontinued-operations-in-the-earnings-per-share');
});

test('a split shows in the classes the total is read from (Visa 10-K 0001384108-12-000011: 678, 707; 0001403161-15-000013: 4 for 1, 2,457)', () => {
  const row = historyOf('visasplit');
  assert.deepEqual(row.splits.map((s) => [s.factor, ...s.betweenFiled]), [[4, '2014-11-21', '2015-11-20']]);
  for (const [end, v] of [['2012-09-30', 678], ['2011-09-30', 707]]) assert.deepEqual([year(row, end).f.dilutedShares.v, year(row, end).f.dilutedShares.adj], [v * M, 4 * v * M]);
  assert.equal(year(row, '2015-09-30').f.dilutedShares.adj, 2457 * M);
});

test('one class is not the whole (Clearway 10-K 0001628280-26-010952: class A 35, class C 84; 0001567683-23-000011: 35 and 82)', () => {
  const row = historyOf('clearway');
  for (const end of ['2025-12-31', '2022-12-31']) assert.deepEqual([year(row, end).f.dilutedShares.v, why(row, end, 'dilutedShares')], [null, 'only-by-class-of-shares']);
});

test('no derived count: the figure of the continuing part (Westwater 0001558370-22-001060: 1.58 and 1.10), of the investment income (MSC Income Fund 0001535778-26-000026: 1.33 and 1.91), with interest added back (AirTran 0000948846-11-000013)', () => {
  assert.equal(derivedOf(withoutCounts('westwater'), '2020-12-31'), 'discontinued-operations-in-the-earnings-per-share');
  assert.equal(derivedOf(withoutCounts('mscincome'), '2025-12-31'), 'report-of-an-investment-company');
  assert.equal(derivedOf(withoutCounts('airtran'), '2009-12-31'), 'convertible-debt-in-the-report');
});

const PROFIT = 5123457, B = 'EarningsPerShareBasic', WHOLE = Math.round(PROFIT / 5);
/** One report without weighted counts: a profit of 5,123,457 and 5.00 a share on about 1,024,691 shares; `f` replaces or adds. */
const plain = (y, { eps = 5, basic = 5.01, income = PROFIT, sheet = WHOLE, flows = {}, instants = {}, more = [], rows = [IS(E, 'Diluted')], figures, ...rest } = {}) => report(y, { ...(income !== null && { NetIncomeLoss: income }), ...flows }, instants, rows, {
  shares: {}, more: [...(eps === null ? [] : [[E, ...Y(y), eps, 'USD/shares']]), ...(basic === null ? [] : [[B, ...Y(y), basic, 'USD/shares']]), ...(sheet ? [[SHARES_OF, null, Y(y)[1], sheet, 'shares']] : []), ...more], figures: figures || [['Assets', Y(y)[1], 0, 'USD', '', 1000]], ...rest });
const one = (f) => derivedOf(run([plain(2020, f)]), '2020-12-31');
const classes = (tag, ...values) => values.map((v, i) => [tag, E20, 1, 'USD/shares', 'ClassOfStock=' + 'ABCD'[i], v]);

test('derived count: net income over diluted earnings per share, with what the rounding of the two allows', () => {
  const c = run([plain(2020)]).years[0].f[DERIVED];
  assert.deepEqual([c.v, c.roundLow, c.roundHigh, c.adj], [WHOLE, Math.floor((PROFIT - 0.5) / 5.005), Math.ceil((PROFIT + 0.5) / 4.995), WHOLE]);
  assert.equal(one({ income: -PROFIT, eps: -5, basic: -5 }), WHOLE);
  // Net income with cents.
  assert.equal(run([plain(2020, { income: PROFIT + 0.25 })]).years[0].f[DERIVED].roundHigh, Math.ceil((PROFIT + 0.255) / 4.995));
  // Net income in millions: half a million more or less.
  assert.equal(run([plain(2020, { income: 500e6, sheet: 1e8 })]).years[0].f[DERIVED].roundHigh, Math.ceil(500.5e6 / 4.995));
});

test('every figure is read in the unit its tag asks for: dollars, shares, dollars per share', () => {
  const cad = 'not-in-us-dollars', sheet = [TOP, CURRENT, END], total = { DebtCurrent: 0, Assets: 900, LiabilitiesAndStockholdersEquity: 900, LiabilitiesCurrent: 90 };
  const owed = (tag, unit, v = 700) => only({}, total, [...sheet, BS(tag, 'Long-term notes', 40, 1), BS('DebtCurrent', 'Current debt', 25)], 'totalDebt', { figures: [[tag, E20, 0, unit, '', v]] });
  assert.equal(owed('BankNotesOwed', 'USD'), 700);
  assert.equal(owed('BankNotesOwed', 'CAD'), 'printed-debt-row-not-counted');
  // A usual tag whose amount the sets hold in another currency only: neither a figure nor an empty cell.
  assert.equal(only({}, total, [...sheet, BS('LongTermDebtNoncurrent', 'Long-term debt', 40)], 'totalDebt', { figures: [['LongTermDebtNoncurrent', E20, 0, 'CAD', '', 700]] }), cad);
  assert.equal(only({ [OPERATING]: 90, [INVESTING]: -50 }, {}, [CF(OPERATING, 'Net cash from operations', 1), CF('OwnPlant', 'Purchases of property and equipment', 2, 1), CF(INVESTING, 'Net cash used in investing', 3)], 'capex', { figures: [['OwnPlant', E20, 1, 'EUR', '', 40]] }), 'own-tag-of-the-filer');
  // The same in company facts, by the kind of the tag.
  const money = (unit) => only({}, {}, [IS('Revenues')], 'revenue', { more: [['Revenues', ...Y(2020), 500, unit]] });
  assert.deepEqual([money('USD'), money('CAD'), money('shares'), money('USD/shares')], [500, cad, cad, cad]);
  const goodwill = (unit) => only({}, {}, [TOP, BS('Goodwill', 'Goodwill', 20)], 'goodwill', { more: [['Goodwill', null, E20, 30, unit]] });
  assert.deepEqual([goodwill('USD'), goodwill('GBP')], [30, cad]);
  const count = (unit) => only({}, {}, [IS(D, 'Diluted')], 'dilutedShares', { more: [[D, ...Y(2020), 5e6, unit]] });
  assert.deepEqual([count('shares'), count('USD'), count('USD/shares')], [5e6, 'count-in-another-unit', 'count-in-another-unit']);
  // The sets write earnings per share as dollars; a number of shares is none.
  const perShare = (unit) => one({ eps: null, more: [[E, ...Y(2020), 5, unit]] });
  assert.deepEqual([perShare('USD/shares'), perShare('USD'), perShare('shares')], [WHOLE, WHOLE, 'not-in-us-dollars']);
  // Dollars beside another currency are read as before.
  assert.equal(only({ Revenues: 400 }, {}, [IS('Revenues')], 'revenue', { more: [['Revenues', ...Y(2020), 500, 'CAD']] }), 400);
  // Counts by class in another unit say nothing.
  const classed = (unit) => only({ NetIncomeLoss: 3000 }, {}, [IS(D, 'Diluted')], 'dilutedShares', { shares: { [E]: 1 }, figures: [[D, E20, 1, unit, 'ClassOfStock=A', 1000], [D, E20, 1, unit, 'ClassOfStock=B', 2000]] });
  assert.deepEqual([classed('shares'), classed('USD') === 3000], [3000, false]);
});

test('a printed count keeps the derived one out, and a derived one never enters the printed column', () => {
  const row = run([plain(2020, { more: [[D, ...Y(2020), WHOLE + 5, 'shares']] }), plain(2021, { more: [[E, ...Y(2020), 5, 'USD/shares']] })]);
  assert.equal(DERIVED in year(row, '2020-12-31').f, false);
  assert.deepEqual([year(row, '2021-12-31').f.dilutedShares.v, year(row, '2021-12-31').f.dilutedShares.adj, why(row, '2021-12-31', 'dilutedShares')], [null, null, 'not-reported']);
  assert.equal(derivedOf(row, '2021-12-31'), WHOLE);
  assert.equal(derivedOf(run([plain(2020, { more: [[D, ...Y(2020), 0.1, 'shares']] })]), '2020-12-31'), 'printed-count-in-doubt');
});

test('derived count: every class of the report must show the same earnings per share', () => {
  const by = (list, f = {}) => one({ eps: null, basic: null, figures: list, ...f });
  assert.equal(by(classes(E, 5, 5)), WHOLE);
  assert.equal(by(classes(E, 5, 5), { sheet: 0 }), WHOLE);
  assert.equal(by(classes(E, 5, 5.01)), 'earnings-per-share-differ-by-class');
  assert.equal(by([...classes(E, 5, 5), ...classes(B, 5.1, 5.2)]), 'earnings-per-share-differ-by-class');
  assert.equal(by(classes(E, 5, 4), { eps: 5 }), 'earnings-per-share-differ-by-class');
  assert.equal(by(classes(E, 5)), 'earnings-per-share-of-one-class-only');
});

test('derived count: refusals, one by one', () => {
  const flow = (tag, v = 100) => ({ flows: { [tag]: v } }), day = (tag, v = 100) => ({ instants: { [tag]: v } });
  const want = [
    ['statement-rows-unknown', { rows: [] }],
    ['no-diluted-earnings-per-share', { eps: null }],
    ['something-between-net-income-and-earnings-per-share', flow('NetIncomeLossAvailableToCommonStockholdersDiluted', PROFIT - 9)],
    ['something-between-net-income-and-earnings-per-share', flow('UndistributedEarningsAllocatedToParticipatingSecurities')],
    ['something-between-net-income-and-earnings-per-share', flow('PreferredStockDividendsIncomeStatementImpact')],
    ['something-between-net-income-and-earnings-per-share', { eps: 5.02 }],
    ['something-between-net-income-and-earnings-per-share', { income: -PROFIT, eps: -5, basic: -4.9 }],
    ['preferred-shares-outstanding', day('PreferredStockValue')],
    ['interests-of-others-that-can-be-redeemed', day('RedeemableNoncontrollingInterestEquityCarryingAmount')],
    ['net-income:only-with-the-share-of-minorities', { income: null, flows: { ProfitLoss: PROFIT }, instants: { MinorityInterest: 1, StockholdersEquity: 1000 } }],
    ['net-income-and-earnings-per-share-of-different-signs-or-nought', { income: -PROFIT }],
    ['convertible-debt-in-the-report', day('ConvertibleNotesPayable')],
    ['report-of-an-investment-company', flow('GrossInvestmentIncomeOperating')],
    ['discontinued-operations-in-the-earnings-per-share', flow('IncomeLossFromDiscontinuedOperationsNetOfTax')],
    ['earnings-per-share-too-small', { income: 990000, eps: 0.99, basic: 1, sheet: 1e6 }],
    ['classes-of-shares-not-shown', { sheet: 0 }],
    ['far-from-the-shares-on-the-balance-sheet', { sheet: WHOLE * 3 }],
    ['far-from-the-shares-on-the-balance-sheet', { sheet: Math.round(WHOLE / 3) }],
  ];
  for (const [reason, f] of want) assert.equal(one(f), reason, JSON.stringify(f));
  // Beside each: what does not stand in the way.
  const fine = [flow('NetIncomeLossAvailableToCommonStockholdersDiluted', PROFIT), flow('UndistributedEarningsAllocatedToParticipatingSecurities', 0), day('PreferredStockValue', 0), { income: -PROFIT, eps: -5, basic: -5, instants: { ConvertibleNotesPayable: 100 } },
    { ...flow('IncomeLossFromDiscontinuedOperationsNetOfTax'), more: [['IncomeLossFromContinuingOperationsPerDilutedShare', ...Y(2020), 4.9, 'USD/shares'], ['IncomeLossFromDiscontinuedOperationsNetOfTaxPerDilutedShare', ...Y(2020), 0.1, 'USD/shares']] }];
  for (const f of fine) assert.equal(one(f), WHOLE, JSON.stringify(f));
});

test('derived count: the tags that show another income, other owners or convertible debt, and those that do not', () => {
  const other = 'something-between-net-income-and-earnings-per-share', preferred = 'preferred-shares-outstanding', redeemable = 'interests-of-others-that-can-be-redeemed', owners = 'net-income-of-the-common-shares-not-shown', convertible = 'convertible-debt-in-the-report', investment = 'report-of-an-investment-company';
  const flows = {
    [other]: ['PreferredStockRedemptionPremium', 'PreferredStockRedemptionAmount', 'PreferredStockAccretion', 'PreferredStockDiscount', 'PreferredStockRedemptionDiscount', 'PreferredStockAccretionOfRedemptionDiscount', 'PreferredStockConvertibleInducedConversionExpense', 'PreferredStockDeemedDividend', 'DeemedDividendOnWarrants', 'DividendsPreferredStock', 'AccretionToRedemptionValue', 'InterestOnConvertibleDebtNetOfTax',
      'NetIncomeLossAttributableToParentDiluted', 'DilutiveSecuritiesEffectOnBasicEarningsPerShare', 'NetIncomeLossAllocatedToGeneralPartners', 'NetIncomeLossAllocatedToLimitedPartners'],
    [investment]: ['InvestmentCompanyDividendDistribution', 'InvestmentOwnedAtCostChange'], [convertible]: ['StockIssuedDuringPeriodValueConversionOfNotes', 'ConversionOfDebtAmount'],
    'discontinued-operations-in-the-earnings-per-share': ['DiscontinuedOperationGainLossOnDisposalOfDiscontinuedOperationNetOfTax'],
  };
  const instants = { [preferred]: ['PreferredStockSharesOutstanding', 'PreferredStockSharesIssued', 'PreferredStockIncludingAdditionalPaidInCapital', 'ConvertiblePreferredStockValue', 'TemporaryEquityCarryingAmount', 'TemporaryEquitySharesOutstanding'],
    [redeemable]: ['TemporaryEquityRedemptionValue', 'TemporaryEquityAccretionToDate', 'TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests'], [convertible]: ['ConvertibleDebtNoncurrent'] };
  for (const [reason, tags] of Object.entries(flows)) for (const tag of tags) assert.equal(one({ flows: { [tag]: 100 } }), reason, tag);
  for (const [reason, tags] of Object.entries(instants)) for (const tag of tags) assert.ok([reason, ...(reason === redeemable ? [preferred] : [])].includes(one({ instants: { [tag]: 100 } })), tag);
  for (const [flow, reason] of [['MinorityInterestDecreaseFromDistributions', owners], ['NetIncomeLossAttributableToNoncontrollingInterest', 'net-income:only-with-the-share-of-minorities']]) assert.equal(one({ income: null, flows: { ProfitLoss: PROFIT, [flow]: 100 } }), reason, flow);
  // Words of these tags in the name of something else: numbers of shares, loans, cash, terms of a contract, results before other owners.
  for (const tag of ['PreferredStockDividendsSharesIssued', 'PreferredStockDividendsPerShareDeclared', 'LoansParticipatingInsuranceLoans', 'ParticipatingPolicyDividends', 'ParticipatingPoliciesAmount', 'PaymentsOfDividendsPreferredStock', 'ProceedsFromParticipatingMortgages', 'ConvertiblePreferredDividendsPayableRights',
    'DebtInstrumentConvertibleConversionRatio', 'DebtInstrumentConvertibleConversionPrice', 'DebtInstrumentConvertibleInterestRate', 'DebtInstrumentConvertiblePercentage', 'DebtInstrumentConvertibleTerm', 'DebtInstrumentConvertibleTradingDays', 'ConvertibleSharesAuthorized', 'ConvertiblePreferredStockConverted', 'ConvertibleDebtPerShareAmount']) assert.equal(one({ flows: { [tag]: 100 } }), WHOLE, tag);
  for (const tag of ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments', 'ResultBeforeIncomeTaxesAndNoncontrollingInterest']) assert.equal(one({ income: null, flows: { ProfitLoss: PROFIT, [tag]: 100 } }), WHOLE, tag);
});

test('derived count: what one report refuses about a year holds for the later reports of it, shared earnings for the whole filer', () => {
  const again = (more = []) => ({ more: [[E, ...Y(2019), 5, 'USD/shares'], [B, ...Y(2019), 5.01, 'USD/shares'], ['NetIncomeLoss', ...Y(2019), PROFIT], [SHARES_OF, null, '2019-12-31', WHOLE, 'shares'], ...more] });
  const two = (f, more) => derivedOf(run([plain(2019, f), plain(2020, again(more))]), '2019-12-31'), e19 = (tag, ...values) => values.map((v, i) => [tag, '2019-12-31', 1, 'USD/shares', 'ClassOfStock=' + 'AB'[i], v]);
  assert.equal(two({}), WHOLE);
  const told = {
    'convertible-debt-in-the-report': { instants: { ConvertibleNotesPayable: 100 } }, 'report-of-an-investment-company': { flows: { GrossInvestmentIncomeOperating: 100 } }, 'preferred-shares-outstanding': { instants: { PreferredStockValue: 100 } },
    'interests-of-others-that-can-be-redeemed': { instants: { RedeemableNoncontrollingInterestEquityCarryingAmount: 100 } }, 'net-income-of-the-common-shares-not-shown': { income: null, flows: { ProfitLoss: PROFIT, IncomeLossAttributableToNoncontrollingInterest: 1 } },
    'earnings-per-share-differ-by-class': { eps: null, figures: e19(E, 5, 5.1) }, 'earnings-per-share-of-one-class-only': { eps: null, figures: e19(E, 5) }, 'something-between-net-income-and-earnings-per-share': { flows: { PreferredStockDividendsIncomeStatementImpact: 100 } },
  };
  for (const [reason, f] of Object.entries(told)) assert.equal(two(f), reason);
  // What only this report does not show is no word about the year.
  assert.equal(two({ eps: null }), WHOLE);
  assert.equal(two({}, [['UndistributedEarningsAllocatedToParticipatingSecurities', ...Y(2020), 100]]), 'something-between-net-income-and-earnings-per-share');
});

test('derived count: figures that contradict each other, a balance sheet that proves nothing, and the smallest figure per share', () => {
  assert.equal(one({ more: [[E, ...Y(2020), 5.4, 'USD/shares']] }), 'two-values-in-one-filing');
  assert.equal(one({ income: null }), 'net-income:not-reported');
  assert.equal(one({ basic: null }), WHOLE);
  assert.equal(derivedOf(run([plain(2019), plain(2020, { rows: [] })]), '2020-12-31'), 'statement-rows-unknown');
  assert.equal(one({ income: 1100000, eps: 1, basic: 1, sheet: 1e6 }), 1100000);
  // One class beside the figure for all: the same amount is no contradiction. By class the balance sheet may give one class only.
  assert.equal(one({ figures: classes(E, 5) }), WHOLE);
  assert.equal(one({ eps: null, basic: null, figures: classes(E, 5, 5), sheet: Math.round(WHOLE / 5) }), WHOLE);
});

test('derived count: two reports of one year that do not meet, and a basis no count shows', () => {
  const pair = (f1, f2, more) => run([plain(2019, f1), plain(2020, { ...f2, more: [[E, ...Y(2019), 5, 'USD/shares'], ['NetIncomeLoss', ...Y(2019), PROFIT * (more || 1)]] })]);
  assert.equal(derivedOf(pair({}, {}, 1.1), '2019-12-31'), 'derived-counts-of-two-reports-disagree');
  // Within the rounding of the two figures they meet.
  assert.ok(derivedOf(pair({}, {}, 1.001), '2019-12-31') > 0);
  // A step of three between two years: a split nobody restated, or a real change. The older count keeps its value and gets no basis.
  const step = run([plain(2019, { eps: 15, basic: 15, sheet: WHOLE / 3 }), plain(2020)]);
  assert.deepEqual([derivedOf(step, '2019-12-31'), year(step, '2019-12-31').f[DERIVED].adj, why(step, '2019-12-31', DERIVED + '.adj')], [Math.round(PROFIT / 15), null, 'basis-of-the-shares-not-shown']);
  assert.equal(year(step, '2020-12-31').f[DERIVED].adj, WHOLE);
  // The same for the newest year against the shares outstanding of a later quarter.
  const later = run([plain(2020), { form: '10-Q', filed: '2021-05-01', fy: 2021, facts: { [SHARES_OF]: { shares: [[null, '2021-03-31', WHOLE * 20]] } }, rows: [] }]);
  assert.deepEqual([derivedOf(later, '2020-12-31'), year(later, '2020-12-31').f[DERIVED].adj], [WHOLE, null]);
  const adj = (reports) => Object.fromEntries(run(reports).years.map((y) => [y.end.slice(0, 4), y.f[DERIVED]?.adj]));
  const counted = (y, n) => plain(y, { sheet: n, eps: null, basic: null, more: [[D, ...Y(y), n, 'shares']] }), third = (y) => plain(y, { eps: 15, basic: 15, sheet: WHOLE / 3 });
  // Behind the step nothing has a basis, until a printed count gives one again.
  assert.deepEqual(adj([third(2018), third(2019), plain(2020)]), { 2018: null, 2019: null, 2020: WHOLE });
  assert.deepEqual(adj([third(2017), counted(2018, WHOLE / 3), third(2019), plain(2020)]), { 2017: Math.round(PROFIT / 15), 2018: undefined, 2019: null, 2020: WHOLE });
  assert.equal(adj([plain(2019), third(2020)])[2019], null);
  // Four years without a count between two of them.
  const none = (y) => plain(y, { eps: null, basic: null });
  assert.equal(adj([plain(2017), none(2018), none(2019), plain(2020)])[2017], WHOLE);
  assert.equal(adj([plain(2016), none(2017), none(2018), none(2019), plain(2020)])[2016], null);
});

test('a count without a class that repeats one of several classes', () => {
  const part = (tag, cls, v, unit) => [tag, E20, 1, unit, 'ClassOfStock=' + cls, v], n = (cls, v) => part(D, cls, v, 'shares'), basic = (cls, v) => part('WeightedAverageNumberOfSharesOutstandingBasic', cls, v, 'shares'), eps = (cls, v) => part(E, cls, v, 'USD/shares');
  const of = (v, income, ...figures) => only({ NetIncomeLoss: income }, {}, [IS(D, 'Diluted shares'), IS(E, 'Diluted earnings per share', 2)], 'dilutedShares', { shares: { [D]: v }, figures });
  assert.equal(of(700, 1800, n('A', 700), n('B', 200), basic('A', 700), basic('B', 200), eps('A', 2), eps('B', 2)), 900);
  assert.equal(of(700, 1800, n('A', 700), n('B', 200), basic('A', 700), basic('B', 200)), 'only-by-class-of-shares');
  assert.equal(of(700, 1800, n('A', 700), n('B', 200), basic('A', 690), basic('B', 200)), 'only-by-class-of-shares');
  // Class A as converted holds class B; a named sum of classes is the whole.
  assert.equal(of(905, 1800, n('A', 905), n('B', 200), basic('A', 700), basic('B', 200)), 905);
  assert.equal(of(900, 1800, n('A', 700), n('B', 200), n('AandB', 900), basic('A', 700), basic('B', 200), basic('AandB', 900)), 900);
  assert.equal(of(500, 1800, n('A', 500), n('B', 500), basic('A', 500), basic('B', 500)), 'only-by-class-of-shares');
  // Net income over earnings per share says that class B has no part in the earnings.
  assert.equal(only({ NetIncomeLoss: 1400 }, {}, [IS(D, 'Diluted shares'), IS(E, 'Diluted earnings per share', 2)], 'dilutedShares', { shares: { [D]: 700, [E]: 2 }, figures: [n('A', 700), n('B', 200), basic('A', 700), basic('B', 200)] }), 700);
  assert.equal(of(700, 1800, n('A', 700)), 700);
  assert.equal(of(600, 1800, n('A', 700), n('B', 200), basic('A', 700), basic('B', 200)), 600);
  assert.equal(only({}, {}, [IS(D, 'Diluted shares')], 'dilutedShares', { shares: { [D]: 0.1 } }), 'no-positive-count');
});

/** Two reports that give the same past years: `was` and `is` hold [year, diluted count, basic count, earnings per share]. Net income is the same in both. */
const restated = (was, is, tail = []) => {
  const put = (list) => list.flatMap(([y, n, b, eps]) => [[D, ...Y(y), n, 'shares'], ['WeightedAverageNumberOfSharesOutstandingBasic', ...Y(y), b, 'shares'], ...(eps === undefined ? [] : [[E, ...Y(y), eps, 'USD/shares']])]);
  return run([report(2018, { NetIncomeLoss: 200 }, {}, [], { more: put(was) }), report(2019, { NetIncomeLoss: 220 }, {}, [], { more: put(is) }), ...tail]);
};
const factors = (row) => row.splits.map((s) => s.factor), many = (k, but = {}) => [2018, 2017, 2016, 2015, 2014].map((y, i) => [y, Math.round((100000 + i * 7000) * (but[y] || k)), Math.round((90000 + i * 7000) * k)]);

test('a count with decimals is no count of shares (Stanley Black & Decker 0000093556-22-000006 gives 5.9 under the tag, 0000093556-22-000036 158,081,000)', () => {
  assert.deepEqual(factors(restated([[2018, 5.9, 5.9, 5.8], [2017, 3.04, 3.04, 2.98]], [[2018, 158081000, 158081000, 5.8], [2017, 157490000, 157490000, 2.98]])), []);
  assert.deepEqual(H.findSplits(fixture('stanleysplits').facts), []);
  assert.deepEqual(factors(restated([[2018, 1580810, 1580810, 5.8], [2017, 1574900, 1574900, 2.98]], [[2018, 158081000, 158081000, 0.058], [2017, 157490000, 157490000, 0.0298]])), [100]);
});

test('restated counts that do not agree on a factor: none is given, and no count before it has a basis', () => {
  const row = restated([[2018, 100000, 90000], [2017, 90000, 80000], [2016, 80000, 70000], [2015, 70000, 60000], [2014, 60000, 50000]], [[2018, 200000, 180000], [2017, 180000, 160000], [2016, 344000, 301000], [2015, 210000, 330000], [2014, 78000, 320000]]);
  assert.deepEqual(factors(row), [null]);
  assert.deepEqual([year(row, '2018-12-31').f.dilutedShares.adj, H.adjustForSplits(5, '2018-01-01', row.splits), H.adjustForSplits(5, '2020-02-15', row.splits)], [200000, null, 5]);
  const old = run([report(2016, { NetIncomeLoss: 9 }, {}, [], { shares: { [D]: 7 } })]);
  assert.equal(old.years[0].f.dilutedShares.adj, 7);
});

test('one period restated by a split-like ratio while the others stayed is no split (Capri 10-K 0001530721-19-000023: the quarters under the days of the year before)', () => {
  assert.deepEqual(H.findSplits(fixture('caprisplits').facts), []);
  const was = many(1).slice(0, 4), is = was.map((x, i) => (i === 0 ? [x[0], x[1] * 2, x[2] * 2, 1] : [...x, 3]));
  assert.deepEqual(factors(restated(was.map((x, i) => [...x, i ? 3 : 2]), is)), []);
});

test('a factor a little under one: every restated period must agree (SL Green), else it was a correction (Town Sports)', () => {
  assert.deepEqual(factors(restated(many(1), many(1 / 1.03))), [1 / 1.03]);
  assert.deepEqual(factors(restated(many(1), many(1 / 1.03, { 2015: 0.98 }))), [null]);
  assert.deepEqual(factors(restated(many(1).slice(0, 4), many(1 / 1.03).slice(0, 4))), [null]);
  // A little over one is a stock dividend.
  assert.deepEqual(factors(restated(many(1), many(1.03, { 2015: 1.036 }))), [1.03]);
});

test('a diluted count worked out anew beside a basic one that doubled (Herbalife 2011)', () => {
  assert.deepEqual(factors(restated(many(1), many(2, { 2018: 2.03, 2017: 2.03, 2016: 2.03, 2015: 2.03 }))), [2]);
});

test('earnings per share in thousandths are no split of a thousand and five in a hundred (Landmark Bancorp 0001144204-14-066633)', () => {
  const eps = (y, f) => report(y, { NetIncomeLoss: 200 }, {}, [], { more: f.flatMap(([p, v]) => [[E, ...Y(p), v, 'USD/shares'], ['NetIncomeLoss', ...Y(p), 200 + p]]) });
  assert.deepEqual(factors(run([eps(2018, [[2017, 1850], [2016, 2100]]), eps(2019, [[2017, 1.76], [2016, 2]])])), []);
  assert.deepEqual(factors(run([eps(2018, [[2017, 1850], [2016, 2100]]), eps(2019, [[2017, 18.5], [2016, 21]])])), [100]);
});

test('why a count has no figure on today’s basis: the days of the split, or restated counts that do not agree', () => {
  const at = (filed, pairs) => { const row = run([{ ...report(2012, { NetIncomeLoss: 200 }, {}, [], { shares: { [D]: 100000 } }), filed }, ...pairs]); return [year(row, '2012-12-31').f.dilutedShares.adj, why(row, '2012-12-31', 'dilutedShares.adj')]; };
  const two = (k) => [report(2018, { NetIncomeLoss: 9 }, {}, [], { more: many(1).flatMap(([y, n, b]) => [[D, ...Y(y), n, 'shares'], ['WeightedAverageNumberOfSharesOutstandingBasic', ...Y(y), b, 'shares']]) }), report(2019, { NetIncomeLoss: 9 }, {}, [], { more: many(k[0]).flatMap(([y, n, b], i) => [[D, ...Y(y), Math.round(n * (k[1 + i] || 1)), 'shares'], ['WeightedAverageNumberOfSharesOutstandingBasic', ...Y(y), Math.round(b * (k[1 + i] || 1)), 'shares']]) })];
  assert.deepEqual(at('2018-02-15', two([2])), [200000, undefined]);
  assert.deepEqual(at('2019-06-15', two([2])), [null, 'filed-while-the-split-took-effect']);
  assert.deepEqual(at('2018-02-15', two([2, 1, 1, 1.7, 1.37, 2.6])), [null, 'restated-counts-disagree']);
});

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
