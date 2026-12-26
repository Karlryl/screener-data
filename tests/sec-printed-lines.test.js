'use strict';
// tests/sec-printed-lines.test.js: every official figure is a row, or a named sum of rows, of the printed statement (W17 step 4, plan 7a).
// The cases are statements of the firms the blind review of 2026-12-22 named, cut from SEC's data sets (one column each).
const test = require('node:test'), assert = require('node:assert/strict');
const { printedLines, lineFacts, fromPage, investmentKind } = require('../lib/sec-printed-lines.js');
const CASES = require('./fixtures/sec-printed-lines/cases.json'), READINGS = require('../configs/sec-line-readings.json').entries;

const statement = (kind, key, rows, tol = 500) => ({ kind, tol, rows: rows.map(([concept, label, value]) => ({ concept: concept.startsWith(':') ? 'us-gaap' + concept : concept, label, values: { [key]: value } })) });
const real = (name) => { const c = CASES[name]; return { key: c.key, list: [statement(c.kind, c.key, c.rows, c.tol)] }; };
/** Amount in millions, or the reason why there is none. */
const read = (name, line, readings, filed) => { const { key, list } = real(name), a = printedLines(list, readings, filed)(line, key); return a.rows ? Math.round(a.rows.reduce((s, r) => s + r.values[key], 0) / 1e3) / 1e3 : a.reason; };
const Y = '202512|12', D = '202512|0';
const own = (kind, rows, line, key = Y) => { const a = printedLines([statement(kind, key, rows, 0.5)])(line, key); return a.rows ? a.rows.reduce((s, r) => s + r.values[key], 0) : a.reason; };

test('revenue is the printed total, not the part that is filed as contract revenue', () => {
  assert.deepEqual(['RSG', 'NI', 'DLTR', 'PACS', 'CLSK', 'WPC', 'ENVA', 'APPS'].map((t) => read(t + ' income', 'revenue')), [16591, 6642.2, 19411.8, 1498.578, 576.534, 468.301, 1009.172, 178.683]);
});
test('revenue: a sum with other income is not revenue, hedging results are (plan 7a, a); a larger total empties it', () => {
  assert.deepEqual(['DDS', 'GLXY', 'NTRS'].map((t) => read(t + ' income', 'revenue')), ['total-includes-other-income', 'total-includes-other-income', 'larger-total-on-the-statement']);
  assert.deepEqual([read('CRC income', 'revenue'), read('BKV income', 'revenue')], [421, 478.37]);
  const { key, list } = real('CRC income');
  assert.deepEqual(printedLines(list)('revenue', key).hedging.map((h) => h.label), ['Net (loss) gain from commodity sales derivatives']);
  assert.equal(own('income', [['x:G', 'Gross sales', 100], [':Revenues', 'Total net sales', 90], [':CostOfRevenue', 'Cost of sales', 50]], 'revenue'), 'larger-revenue-row-on-the-statement');
  assert.equal(own('income', [[':Revenues', 'Sales', 0], [':CostOfRevenue', 'Cost of sales', 5], [':OperatingIncomeLoss', 'Operating loss', -5]], 'revenue'), 'zero-revenue');
  assert.equal(own('income', [[':RevenueFromContractWithCustomerExcludingAssessedTax', 'Product sales', 90], [':OtherIncome', 'Service revenue', 30], [':CostOfRevenue', 'Cost of sales', 50]], 'revenue'), 'several-revenue-rows-without-a-total');
});
test('revenue: a row named only "Total" or "Revenues" is judged by the heading and by a sale of assets above it (blind reading of 2026-12-25)', () => {
  const costs = [[':CostOfRevenue', 'Cost of sales', 50], [':OperatingIncomeLoss', 'Operating income', 40]], other = 'total-includes-other-income';
  // Exxon Mobil: 113,164 under "Revenues and other income", its sales are 110,503.
  assert.equal(own('income', [[':RevenuesAbstract', 'Revenues and other income', null], [':Revenues', 'Revenues', 113164], ...costs], 'revenue'), other);
  assert.equal(own('income', [[':RevenuesAbstract', 'Revenues', null], [':Revenues', 'Revenues', 113164], ...costs], 'revenue'), 113164);
  assert.equal(own('income', [[':RevenuesAbstract', 'Revenues and other income', null], [':Revenues', 'Total sales', 100], ...costs], 'revenue'), 100, 'a row that names its content speaks for itself');
  // EOG: gains on sold assets inside "Total", with the heading of the page and without it, as in SEC's data sets.
  const gain = (v) => [':GainLossOnDispositionOfAssets1', 'Gains (Losses) on Asset Dispositions, Net', v], total = [':Revenues', 'Total', 8549];
  assert.equal(own('income', [[':RevenuesAbstract', 'Operating Revenues and Other', null], gain(242), total, ...costs], 'revenue'), other);
  assert.deepEqual([242, -18, 0].map((v) => own('income', [gain(v), total, ...costs], 'revenue')), [other, other, 8549], 'without a sale nothing printed speaks against the total');
  assert.equal(own('income', [[':RevenuesAbstract', 'Operating Revenues and Other', null], [':RevenueFromContractWithCustomerExcludingAssessedTax', 'Oil sales', 8549], total, ...costs], 'revenue'), 8549, 'nothing but revenue above it');
  assert.equal(own('income', [[':RevenueFromContractWithCustomerExcludingAssessedTax', 'Rental revenue', 90], gain(10), [':Revenues', 'Total revenues', 100], ...costs], 'revenue'), 100, 'the firm itself calls it revenue');
  // The nearest heading above the row counts, not an earlier one, a later one or one that does not speak of revenue.
  const mixed = [':RevenuesAbstract', 'Revenues and other income', null], plain = [':Revenues', 'Revenues', 100];
  assert.equal(own('income', [mixed, [':SalesAbstract', 'Net sales', null], plain, ...costs], 'revenue'), 100);
  assert.equal(own('income', [plain, mixed, ...costs], 'revenue'), 100);
  assert.equal(own('income', [[':StatementAbstract', 'Costs and other', null], plain, ...costs], 'revenue'), 100);
  for (const label of ['Total revenues', 'Net revenues', 'Total', 'Revenue']) assert.equal(own('income', [mixed, [':Revenues', label, 100], ...costs], 'revenue'), other, label);
  assert.equal(own('income', [mixed, [':RevenueFromContractWithCustomerExcludingAssessedTax', 'Oil sales', 90], [':IncomeLossFromEquityMethodInvestments', 'Income from affiliates', 10], plain, ...costs], 'revenue'), other);
  for (const c of ['GainLossOnSaleOfOilAndGasProperty', 'GainLossOnSaleOfPropertyPlantEquipment', 'GainLossOnSaleOfBusiness']) assert.equal(own('income', [[':RevenueFromContractWithCustomerExcludingAssessedTax', 'Oil sales', 90], [':' + c, 'Gain on sale', 10], [':Revenues', 'Total', 100], ...costs], 'revenue'), other, c);
});
test('depreciation and amortisation is what the cash flow statement adds back', () => {
  assert.deepEqual(['CRM', 'PBF', 'ARWR', 'CPRT'].map((t) => read(t + ' cash', 'depreciationAmortization')), [3631, 662.8, 26.622, 'depreciation-row-carries-other-items']);
  const parts = [[':Depreciation', 'Depreciation', 10], [':AmortizationOfIntangibleAssets', 'Amortization of intangible assets', 4], [':AmortizationOfDebtDiscountPremium', 'Amortization of debt discount', 2], [':NetCashProvidedByUsedInOperatingActivities', 'Net cash provided by operating activities', 90]];
  assert.equal(own('cash', parts, 'depreciationAmortization'), 14, 'debt discount is no depreciation');
});
test('investment: plant, separately paid software and intangibles once; aircraft, rental equipment and real estate are not decided (plan 7a, c)', () => {
  assert.deepEqual(['PPC', 'PLOW', 'AA', 'WSC', 'SKYW', 'KIM'].map((t) => read(t + ' cash', 'capex')), [-711.066, -11.133, -618, -24.331, 'part-of-the-purchases', 'only-aircraft-rental-or-real-estate-purchases-on-statement']);
  assert.deepEqual(['PPC', 'MPWR', 'CLSK', 'WSC', 'SKYW', 'KIM'].map((t) => read(t + ' cash', 'investment')), [-711.066, -174.941, 'investment-row-cannot-be-split', ...Array(3).fill('purchases-of-aircraft-rental-or-real-estate-undecided')]);
  const kind = (label, concept = 'x:Own') => investmentKind({ concept, label });
  assert.deepEqual(['Purchases of property and equipment', 'Capitalized software development costs', 'Purchases of flight equipment', 'Acquisition of businesses, net of cash acquired', 'Purchases of marketable securities', 'Additions to debt', 'Proceeds from sale of property', 'Acquisitions of businesses and intangible assets', 'Capital expenditures excluding equipment leased to others', 'Customer advances related to capital expenditures'].map((l) => kind(l)), ['plant', 'intangible', 'leased', null, null, null, null, 'mixed', 'plant', null]);
  assert.equal(kind('Purchases of intangible assets', 'us-gaap:PaymentsToAcquireEquipmentOnLease'), 'intangible', 'the printed name goes before the tag');
});
test('dividends and buybacks: the row of the common shareholders, nothing paid to others beside it', () => {
  assert.deepEqual([read('XHR cash', 'dividendsPaid'), read('KIM cash', 'dividendsPaid'), read('AMT cash', 'dividendsPaid'), read('AA cash', 'dividendsPaid'), read('UWMC cash', 'dividendsPaid')], [-54.197, -714.576, -3157.2, -104, -78.596]);
  assert.deepEqual([read('LDOS cash', 'repurchases'), read('ASTH cash', 'repurchases'), read('DHI cash', 'repurchases'), read('MPWR cash', 'repurchases'), read('SKYW cash', 'repurchases'), read('NXPI cash', 'repurchases')], [-944, -15.429, -3523.8, -7.686, -84.93, 'repurchases-together-with-withholding-tax']);
});
test('debt: every row of the balance sheet, and no split where one row holds both kinds', () => {
  assert.deepEqual(['MAR', 'VNO', 'IART'].map((t) => read(t + ' balance', 'longTermDebtTotal')), [16843, 7448.312, 1826.588]);
  assert.deepEqual(['longTermDebtTotal', 'longTermDebtCurrent', 'shortTermBorrowings', 'debtCurrent'].map((l) => read('EMR balance', l)), [...Array(3).fill('short-term-and-long-term-debt-in-one-row'), 4667]);
  const rows = (debt) => [[':Assets', 'Total assets', 100], ...debt, [':Liabilities', 'Total liabilities', 60], [':StockholdersEquity', 'Total equity', 40]];
  assert.equal(own('balance', rows([[':OtherBorrowings', 'Other borrowings', 30], [':SeniorNotes', 'Senior notes', 10]]), 'longTermDebtTotal', D), 'long-term-debt-not-named-apart');
  assert.equal(own('balance', rows([[':LongTermDebt', 'Long-term debt', null], [':SeniorNotes', 'Senior notes', 10]]), 'longTermDebtTotal', D), 'printed-only-for-parts-of-the-firm');
  assert.equal(own('balance', [[':Assets', 'Total assets', 0], [':Liabilities', 'Total liabilities', 0], [':StockholdersEquity', 'Total equity', 0]], 'assets', D), 'balance-sheet-without-assets', 'a shell before the business (Accelevation)');
});
test('the meaning of a row counts, but only for the filing a person read (plan 7a, h)', () => {
  const cases = [['CARG', 'operatingIncome', 244.445], ['MTX', 'grossProfit', 518], ['GBX', 'grossProfit', 333.7]];
  for (const [t, line, value] of cases) {
    const mine = READINGS.filter((r) => r.ticker === t);
    assert.deepEqual([read(t + ' income', line), read(t + ' income', line, mine), read(t + ' income', line, mine.map((r) => ({ ...r, label: 'Other name' })))], ['label-names-another-line', value, 'label-names-another-line'], t);
  }
  assert.ok(!READINGS.some((r) => /SPG|CPRI|GFF|MIDD/.test(r.ticker)), 'not read yet');
});
test('net income: before minorities only with proof (plan 7a, i); equity likewise', () => {
  const files = (values) => (concept) => values[concept] ?? null;
  assert.deepEqual([read('SHAK income', 'netIncome'), read('SHAK income', 'netIncome', [], files({ NetIncomeLoss: 45725000 }))], [45.725, 45.725], 'the statement proves it, with or without the filed amount');
  assert.deepEqual([read('LSTR income', 'netIncome'), read('LSTR income', 'netIncome', [], files({ NetIncomeLoss: 1 }))], [115.007, 'only-profit-before-minorities-on-statement'], 'Landstar prints one profit, and it is that of its earnings per share; another filed amount speaks against it');
  const all = 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest';
  assert.deepEqual([read('LII balance', 'equity'), read('LII balance', 'equity', [], files({ StockholdersEquity: 1316.9e6, [all]: 1316.9e6 }))], ['only-equity-with-minorities-on-statement', 1316.9]);
});
test('net income: the parent\'s profit under the concept of the common shareholders, only where the statement proves it (Caterpillar, Cummins)', () => {
  const no = 'only-profit-before-minorities-on-statement', sales = [[':Revenues', 'Total sales', 900], [':IncomeTaxExpenseBenefit', 'Taxes', 9]], all = [':ProfitLoss', 'Net income', 100];
  const less = (v, label = 'Less: net income attributable to noncontrolling interests') => [':NetIncomeLossAttributableToNoncontrollingInterest', label, v], parent = (v, label = 'Net income attributable to the company') => [':NetIncomeLossAvailableToCommonStockholdersBasic', label, v];
  const net = (...rows) => own('income', [...sales, ...rows], 'netIncome');
  assert.deepEqual([net(all, less(8), parent(92)), net(all, less(-8), parent(92)), net(all, less(-2, 'Less: Profit (loss) attributable to noncontrolling interests'), parent(102, 'Profit'))], [92, 92, 102], 'minorities printed with either sign; Caterpillar calls the row just "Profit"');
  assert.equal(net(all, less(8), less(3, 'Net income attributable to noncontrolling interests in the operating partnership'), parent(89)), 89, 'two rows of minorities');
  assert.equal(net(all, less(8), parent(80)), no, 'the step is not the minorities');
  assert.equal(net(all, parent(92)), no, 'no minorities printed');
  assert.equal(net(all, parent(100), less(8)), no, 'the minorities are not taken off between the two rows');
  assert.equal(net(all, less(8), parent(92, 'Net income available to common shareholders')), 92, 'nothing goes to preferred shares: the same amount');
  assert.equal(net(all, less(8), [':PreferredStockDividendsIncomeStatementImpact', 'Preferred dividends', 0], parent(92)), 92);
  assert.equal(net(all, less(8), parent(92), [':PreferredStockDividendsIncomeStatementImpact', 'Preferred dividends', 5]), no, 'preferred shares take part');
  // SiteOne: a redemption value is taken off as well, so the row is no longer the parent's profit.
  assert.equal(net(all, less(8), [':TemporaryEquityAccretionToRedemptionValueAdjustment', 'Adjustment of non-controlling interest to redemption value', 2], parent(90)), no);
  assert.equal(net(all, less(8), [':TemporaryEquityAccretionToRedemptionValueAdjustment', 'Adjustment of non-controlling interest to redemption value', 0], parent(92)), 92);
  const diluted = (v, label = 'Net income attributable to the company') => [':NetIncomeLossAvailableToCommonStockholdersDiluted', label, v];
  assert.deepEqual([net(all, less(8), diluted(92), parent(92)), net(all, less(8), diluted(91), parent(92)), net(all, less(8), diluted(92, 'Diluted income'), parent(92))], [92, no, no], 'Tetra Tech prints the same row twice');
  assert.equal(net(all, less(8), [':IncomeLossFromDiscontinuedOperationsNetOfTax', 'Discontinued operations', 8], parent(92)), no, 'another amount stands in between');
});
test('net income: a statement with one profit, or with the row of the common shareholders alone, proves it by its own sums (ITW, AEP, FTAI)', () => {
  const no = 'only-profit-before-minorities-on-statement', U = 1e6, sales = [[':Revenues', 'Total sales', 900 * U], [':IncomeTaxExpenseBenefit', 'Taxes', 9 * U]], total = (v = 100, label = 'Net income') => [':ProfitLoss', label, v * U];
  const page = (rows, filed = {}, key = Y) => { const a = printedLines([statement('income', key, [...sales, ...rows], U / 2)], [], (c) => filed[c] ?? null)('netIncome', key); return a.rows ? a.rows[0].values[key] / U + ' ' + a.proof : a.reason; };
  const eps = (v) => [':EarningsPerShareBasic', 'Basic (in dollars per share)', v], shares = (v, label = 'Basic (in shares)') => [':WeightedAverageNumberOfSharesOutstandingBasic', label, v], yes = '100 earnings-per-share';
  const others = (v, label = 'Less: net income attributable to noncontrolling interests') => [':NetIncomeLossAttributableToNoncontrollingInterest', label, v * U], common = (v, label = 'Net income available to common stockholders') => [':NetIncomeLossAvailableToCommonStockholdersBasic', label, v * U], preferred = (v, label = 'Preferred stock dividends') => [':PreferredStockDividendsIncomeStatementImpact', label, v * U];
  // c. one profit and its earnings per share, kept in the scale of the page or not
  assert.deepEqual([page([total(), eps(2.5e6), shares(40e6)]), page([total(), eps(2.5), shares(40e12)]), page([total(), eps(2.5), shares(40)]), page([total(), eps(2.5e6)], { '#sharesWeightedAverageNumberOfSharesOutstandingBasic': 40e6 })], Array(4).fill(yes));
  const part = (v, w) => [[':IncomeLossFromContinuingOperationsPerBasicShare', 'Continuing', v], [':IncomeLossFromDiscontinuedOperationsNetOfTaxPerBasicShare', 'Discontinued', w]];
  assert.deepEqual([page([total(), ...part(2.51e6, -1e4), shares(40e6)]), page([total(), ...part(2.6e6, -1e4), shares(40e6)])], [yes, no], 'without a total the two parts are added (Advanced Energy)');
  assert.equal(page([total(110.1), eps(2.75e6), shares(40e6)]), '110.1 earnings-per-share', 'a page in millions with one decimal');
  assert.equal(page([total(), eps(2.47e6), shares(40e6)]), no, 'the earnings per share stand for less than this profit');
  assert.deepEqual([100.2, 100.1].map((v) => page([total(v), eps(2.51e6), shares(40e6)])), ['100.2 earnings-per-share', no], 'half a cent is the rounding, more is not');
  // Small earnings per share: the half cent of the printed figure and the distance to it are together at most 2.5 percent of the profit (Gentherm, Navitas).
  const many = 40e6 + 1;
  assert.deepEqual([[10, 0.25], [8.4, 0.21], [8, 0.2]].map(([v, e]) => page([total(v), eps(e * 1e6), shares(many)])), ['10 earnings-per-share', '8.4 earnings-per-share', no]);
  // The number of shares is rounded too: 40 million, half a million more or less, is another 1.25 percent (Ashland).
  assert.deepEqual([40e6, 40, 40.1, 400e6].map((n) => page([total(n === 400e6 ? 100 : 10), eps(0.25e6), shares(n)])), [no, no, '10 earnings-per-share', '100 earnings-per-share']);
  assert.deepEqual([page([total(10.04), eps(0.25e6), shares(many)]), page([total(10.08), eps(0.25e6), shares(many)])], ['10.04 earnings-per-share', no], 'an EPS rounded down leaves less room');
  // An amount like 16.4 million is not a whole number once the unit is multiplied in: the page still counts in tenths of a million (Fortune Brands).
  assert.equal(page([[':OtherNonoperatingIncomeExpense', 'Other income', 16399999.999999998], total(100.2), eps(2.51e6), shares(40e6)]), '100.2 earnings-per-share');
  // 14.62 on a page in thousands is printed as it is; the scale of the page must not widen what counts as rounding.
  assert.deepEqual([14.62, 14.95].map((v) => page([total(146.2 + 0.001), eps(v), shares(10e6)])), ['146.201 earnings-per-share', no]);
  assert.equal(page([total(), eps(-2.5e6), shares(40e6)]), no, 'a profit beside a loss per share');
  assert.equal(page([total(), eps(2.5e6)]), no, 'no number of shares');
  assert.equal(page([total(), eps(2.5e6), shares(40e6), others(0.1)]), no, 'minorities further down');
  assert.equal(page([total(), eps(2.5e6), shares(40e6), others(1).with(2, null)]), no, 'a row of minorities with an empty cell');
  assert.equal(page([total(), eps(2.5e6), shares(40e6), preferred(0.1)]), no);
  assert.equal(page([total(), eps(2.5e6), shares(40e6)], { NetIncomeLossAttributableToNoncontrollingInterest: 5e4 }), no, 'the filing files minorities it does not print');
  assert.equal(page([total(), eps(2.5e6), shares(40e6)], { NetIncomeLoss: 90 * U }), no, 'another amount filed as the profit of the parent');
  assert.equal(page([total(100, 'Net income including noncontrolling interests'), eps(2.5e6), shares(40e6)]), no);
  assert.equal(page([total(100, 'Income from continuing operations'), eps(2.5e6), shares(40e6)]), no);
  assert.equal(page([total(), total(99), eps(2.5e6), shares(40e6)]), no, 'two profits');
  assert.equal(page([total(), eps(2.5e6), shares(40e6), others(0.1, 'Noncontrolling interests')]), no);
  assert.equal(page([total(), eps(2.5e6), shares(40e6), others(1, 'Noncontrolling interests').with(2, null)]), no);
  assert.equal(page([total(), eps(2.5e6), shares(40e6), common(99, 'Net income to common stock')]), no, 'another profit of the common shareholders');
  assert.equal(page([total(), part(0, 2.5e6)[1], shares(40e6)]), no, 'only the earnings per share of what was sold');
  // a. the row of the common shareholders after the minorities alone
  assert.deepEqual([page([total(), others(8), common(92)]), page([total(), others(-8), common(92)]), page([total(100, 'Net income including noncontrolling interests'), common(100, 'Net income attributable to Antero Resources Corporation')])], ['92 profit-less-minorities', '92 profit-less-minorities', '100 profit-less-minorities']);
  assert.equal(page([total(), others(8), common(92)], { NetIncomeLoss: 100 * U }), '92 profit-less-minorities', 'LKQ files the profit before minorities under that concept');
  assert.equal(page([total(), others(8), preferred(3), common(89)]), no, "the parent's profit is not printed");
  assert.equal(page([total(), others(8), common(92), preferred(3)]), no);
  assert.equal(page([[':InterestAndDividendIncomeSecurities', 'Interest on loans and preferred equity investments', 3 * U], total(), others(8), common(92)]), '92 profit-less-minorities', 'income from preferred shares of others');
  assert.equal(page([total(), others(8, 'Adjustment of redeemable noncontrolling interest to redemption value'), common(92)]), no, 'an adjustment is no share of the profit (SiteOne)');
  assert.equal(page([total(), others(8), common(90)]), no);
  assert.equal(page([total(), others(8), common(92, 'Net income attributable to the LLC prior to the reorganization')]), no, 'the profit of a predecessor (Intuitive Machines)');
  assert.equal(page([total(), others(8), ['inr:NetIncomePredecessor', 'Net income attributable to the LLC prior to the reorganization', 92 * U]]), no);
  assert.equal(page([total(), others(-1.295), ['be:NetIncomeLossAttributableToParentIncludingRedeemableNoncontrollingInterest', 'Net income attributable to common stockholders', 101.295 * U]]), '101.295 profit-less-minorities', 'the row of the parent names minorities in its concept only (Bloom Energy)');
  assert.deepEqual([page([total(), others(8), common(92), total(), [':OtherComprehensiveIncome', 'Currency', 5 * U]]), page([[':OtherIncome', 'Gain', 5 * U], total(), [':OtherIncome', 'Gain', 5 * U], total(), others(8), common(92)])], Array(2).fill('92 profit-less-minorities'), 'the profit printed twice (Realty Income)');
  assert.equal(page([total(), others(8), [':NetIncomeLossAvailableToCommonStockholdersDiluted', 'Net income for diluted shares', 90 * U], common(92)]), no, 'something else stands in between');
  assert.equal(page([total(), [':OtherIncome', 'Income of the trust', 8 * U], common(92)]), no, 'taken off, but not for minorities');
  assert.equal(page([total(), others(3, 'Units of the Operating Partnership'), others(5, 'Interests in consolidated property partnerships'), others(8, 'Total net income attributable to noncontrolling interests'), common(92)]), '92 profit-less-minorities', 'the total of the minorities stands for its parts (Kilroy)');
  // Which rows are a share of others is said by the name, by the concept, or by both (review of 2026-12-25: each of these decided real cells and no test held it).
  assert.equal(page([total(26.542), [':NetIncomeLossAllocatedToLimitedPartners', 'Net income attributable to common unitholders', 26.011 * U], [':NetIncomeLossAllocatedToGeneralPartners', 'Net income attributable to the general partner', 0.531 * U]]), no, 'the share of the general partner is not the profit of the unitholders (Natural Resource Partners)');
  assert.equal(page([total(), eps(2.5e6), shares(40e6), [':NetIncomeLossAllocatedToLimitedPartners', 'Common units', 98 * U]]), no, 'limited partners named by the concept only');
  assert.equal(page([total(), eps(2.5e6), shares(40e6), [':NoncontrollingInterestInNetIncomeLossOperatingPartnershipsNonredeemable'.replace('Noncontrolling', ''), 'Common units', 1 * U]]), no, 'an operating partnership likewise');
  assert.equal(page([total(49.794), [':NoncontrollingInterestInNetIncomeLossOperatingPartnershipsNonredeemable', 'Common units in CDPLP', -1.069 * U], ['cdp:MinorityInterestInNetIncomeLossOtherIncludingJointVenturesMinorityInterests', 'Other consolidated entities', -0.984 * U], ['cdp:NetIncomeLossAvailableToCommonStockholdersIncludingParticipatingSecurities', 'Net income attributable to common shareholders', 47.741 * U]]), '47.741 profit-less-minorities', 'COPT Defense');
  assert.equal(page([[':IncomeLossIncludingPortionAttributableToNoncontrollingInterest', 'Income Before Taxes', 131 * U], total(), eps(2.5e6), shares(40e6)]), yes, 'the profit before taxes names minorities in its concept only (Illinois Tool Works)');
  assert.equal(page([['osk:IncomeLossFromContinuingOperationsBeforeMinorityInterestAndIncomeLossFromEquityMethodInvestments', 'Income before earnings of unconsolidated affiliates', 99 * U], total(), eps(2.5e6), shares(40e6)]), yes, 'Oshkosh');
  assert.equal(page([total(2999), ['bam:NetIncomeLossAttributableToPreferredRedeemableNoncontrollingInterest', 'Preferred shares redeemable non-controlling interest', -33 * U], ['bam:NetIncomeLossAttributableToRedeemableNoncontrollingInterestInConsolidatedFunds', 'Redeemable non-controlling interest in consolidated funds', -42 * U], others(-256, 'Non-controlling interest in consolidated entities'), ['bam:NetIncomeLossAttributableToNoncontrollingInterestInConsolidatedFunds', 'Non-controlling interests in consolidated funds', -23 * U], common(2645, 'Net income attributable to the common stockholders')]), '2645 profit-less-minorities', 'the last of several is their total only if the others add up to it (Brookfield)');
  assert.equal(page([total(), eps(2.5e6), shares(40e6), [':NetIncomeLossAttributableToParentDiluted', 'Net income attributable to Oceaneering', 100 * U]]), no, 'a row for the shareholders says that there are others');
  // A row of the shareholders that repeats the profit, while minorities stand elsewhere or are filed.
  assert.deepEqual([page([total(), common(100), others(8)]), page([others(8), total(), common(100)]), page([total(), common(100)], { NetIncomeLossAttributableToNoncontrollingInterest: 8 * U }), page([total(), common(100), others(0)])], [no, no, no, '100 undefined'], 'minorities of zero: the profit itself');
  // 5.1 million shares are printed in tenths of a million: up to 3.2 percent of the profit could be hidden, not 2.3.
  assert.deepEqual([page([total(1.8), eps(0.35e6), shares(5.1e6)]), page([total(18), eps(0.35e6), shares(51.1e6 + 1)])], [no, '18 earnings-per-share']);
  // b. preferred dividends alone lead to the row of the common shareholders
  assert.deepEqual([page([total(), preferred(3), common(97)]), page([total(), preferred(-3), common(97)])], Array(2).fill('100 profit-less-preferred-dividends'));
  assert.equal(page([total(), preferred(3), common(95)]), no);
  assert.equal(page([total(), preferred(3, 'Preferred stock dividends of subsidiary'), common(97)]), no, 'they go to others than the shareholders');
});
test('revenue that waits for a decision stays empty: grants, a settlement, losses on loans, gross commodity sales (X-Energy, Vicor, OppFi, StoneX)', () => {
  const costs = [[':CostOfRevenue', 'Cost of sales', 50], [':OperatingIncomeLoss', 'Operating income', 10]], other = 'total-includes-other-income', sales = (v, label = 'Services revenue') => [':RevenueFromContractWithCustomerExcludingAssessedTax', label, v];
  const rev = (...rows) => own('income', [...rows, ...costs], 'revenue');
  assert.equal(rev(sales(52), [':GovernmentGrantIncome', 'Grant income', 15], [':Revenues', 'Total revenues and grant income', 67]), other);
  assert.equal(rev(sales(52), [':GovernmentGrantIncome', 'Grant income', 0], [':Revenues', 'Total revenues and grant income', 52]), 52, 'no grant in this quarter');
  assert.equal(rev(sales(96, 'Revenue'), [':PatentSettlement', 'Patent litigation settlement', 45], [':Revenues', 'Total net revenues and patent litigation settlement', 141]), other);
  assert.equal(rev([':InterestIncome', 'Interest and other income', 149], [':FairValueChange', 'Change in fair value of finance receivables', -56], [':Revenues', 'Net revenue', 93]), 'revenue-after-credit-losses');
  assert.equal(own('income', [[':Revenues', 'Total revenues', 900], [':CostOfRevenue', 'Cost of sales of physical commodities', 800], [':RevenuesNet', 'Operating revenues', 100], [':InterestExpense', 'Interest expense', 40], [':RevenuesNetOfInterestExpense', 'Net operating revenues', 60], [':IncomeTaxExpenseBenefit', 'Taxes', 5]], 'revenue'), 'two-revenue-totals-on-the-statement');
  assert.equal(rev([':Revenues', 'Net operating revenues', 100]), 100, 'the only total, as at Coca-Cola');
});
test('a page: odd period lengths never take the place of a quarter, a row of a segment is not read', () => {
  const page = { unit: 1000, columns: ['202609|3', '202609|4', '202609|0'], rows: [{ concept: 'us-gaap:Revenues', label: 'Revenue', values: [5, 7, null] }, { concept: 'us-gaap:Revenues', label: 'Segment', values: [1, 1, 1], member: true }] };
  assert.deepEqual(fromPage(page, 'income'), { kind: 'income', tol: 500, rows: [{ concept: 'us-gaap:Revenues', label: 'Revenue', values: { '202609|3': 5000 } }] });
  assert.deepEqual(fromPage({ ...page, columns: ['202609|4', null, null] }, 'income').rows[0].values, { '202609|3': 5000 }, 'sixteen weeks are a quarter');
});
test('line facts: the filed amount behind the printed row, payments positive, and nothing where print and filing differ', () => {
  const doc = { accn: 'a', form: '10-K', filed: '2026-02-01' }, span = { start: '2025-01-01', end: '2025-12-31' }, f = (val) => [{ ...span, val }];
  const cash = (capex) => statement('cash', Y, [[':NetCashProvidedByUsedInOperatingActivities', 'Net cash provided by operating activities', 90e6], [':PaymentsToAcquirePropertyPlantAndEquipment', 'Capital expenditures', capex], ['x:Software', 'Capitalized software', capex / 10], [':NetCashProvidedByUsedInInvestingActivities', 'Net cash used in investing activities', capex * 1.1]], 500);
  const filed = (n) => new Map([['PaymentsToAcquirePropertyPlantAndEquipment', f(n)], ['NetCashProvidedByUsedInOperatingActivities', f(90e6)]]);
  const values = (o) => [o.facts.capex?.[0].val, o.facts.investment?.[0].val];
  assert.deepEqual(values(lineFacts(doc, [cash(-20e6)], filed(20000123))), [20000123, 22000123], 'the exact filed amount, and the own row as printed');
  assert.deepEqual(values(lineFacts(doc, [cash(20e6)], filed(20e6))), [20e6, 22e6], 'payments printed without a sign');
  const o = lineFacts(doc, [cash(-20e6)], filed(21e6));
  assert.deepEqual([o.facts.capex, o.why('capex', Y).reason], [undefined, 'printed-and-filed-figure-differ']);
  assert.deepEqual([lineFacts(doc, [cash(-20e6)], filed(20e6)).facts.investment[0].rows, o.why('revenue', Y).reason, o.why('capex', '202412|12').reason], [2, 'statement-not-read', 'period-not-on-statement']);
});
test('a reading holds only for the filing it was read in', () => {
  const span = { start: '2025-01-01', end: '2025-12-31' }, filed = new Map([['Revenues', [{ ...span, val: 100 }]], ['GrossProfit', [{ ...span, val: 40 }]]]);
  const income = statement('income', Y, [[':Revenues', 'Net sales', 100], [':CostOfGoodsAndServicesSold', 'Cost of goods sold', 60], [':GrossProfit', 'Production margin', 40], [':NetIncomeLoss', 'Net income', 10]], 0.5);
  const gross = (accn) => { const o = lineFacts({ accn, form: '10-K', filed: '2026-02-01' }, [income], filed, [{ line: 'grossProfit', concept: 'us-gaap:GrossProfit', label: 'Production margin', accn: 'read' }]); return o.facts.grossProfit?.[0].val ?? o.why('grossProfit', Y).reason; };
  assert.deepEqual([gross('read'), gross('another')], [40, 'label-names-another-line']);
});
test('a printed profit line with the sign turned against the filing (Starbucks, PVH): the contradiction stays out', () => {
  const cash = statement('cash', Y, [[':NetCashProvidedByUsedInOperatingActivities', 'Net cash provided by operating activities', 90], [':PaymentsToAcquirePropertyPlantAndEquipment', 'Capital expenditures', -30], [':NetCashProvidedByUsedInInvestingActivities', 'Net cash used in investing activities', -30]], 0.5);
  const flow = (label, printed, filed) => { const s = structuredClone(cash); s.rows[0].label = label; s.rows[0].values[Y] = printed; const o = lineFacts({ accn: 'a', form: '10-K', filed: '2026-02-01' }, [s], new Map([['NetCashProvidedByUsedInOperatingActivities', [{ start: '2025-01-01', end: '2025-12-31', val: filed }]]])); return o.facts.operatingCashFlow?.[0].val ?? o.why('operatingCashFlow', Y).reason; };
  const differ = 'printed-and-filed-sign-differ', name = 'Net cash provided by operating activities';
  assert.deepEqual([flow(name, 90, 90), flow(name, 90, -90), flow(name, -90, 90)], [90, differ, differ]);
  assert.deepEqual([flow('Net cash used in operating activities', 90, -90), flow('Net cash used in operating activities', -90, -90), flow('Net cash used in operating activities', -90, 90), flow('Net cash used in operating activities', 90, 90), flow('Cash from (used for) operating activities', 90, 90)], [-90, -90, differ, differ, 90], 'Latham 2022: cash used that is filed as cash provided');
});
test('the filed sign decides which way a payment goes, whatever the data set prints beside it', () => {
  const doc = { accn: 'a', form: '10-K', filed: '2026-02-01' }, PPE = 'PaymentsToAcquirePropertyPlantAndEquipment';
  const capex = (concept, filed, printed, others) => {
    const cash = statement('cash', Y, [[':NetCashProvidedByUsedInOperatingActivities', 'Net cash provided by operating activities', 90e6], [':' + concept, 'Capital expenditures', printed],
      [':NetCashProvidedByUsedInInvestingActivities', 'Net cash used in investing activities', -30e6], ...others.map((v, i) => [':Repayments' + i, 'Repayments ' + i, v])]);
    return lineFacts(doc, [cash], new Map([[concept, [{ start: '2025-01-01', end: '2025-12-31', val: filed }]]])).facts.capex?.[0].val;
  };
  assert.equal(capex(PPE, 1009.8e6, 1009.8e6, [-5e6, -6e6, -7e6]), 1009.8e6, 'Mosaic, nine months 2025: one row without the minus of the others');
  assert.equal(capex(PPE, 163.081e6, -163.081e6, [5e6, 6e6, 7e6]), 163.081e6, 'IES Holdings, year to September 2026: the minus on this row alone');
  assert.equal(capex(PPE, -149.9e6, -149.9e6, [-107.6e6, -126.8e6]), 149.9e6, 'Sonic Automotive, 2025: all payments filed as negative amounts');
  assert.equal(capex(PPE, -2e6, 2e6, [-5e6, -6e6]), -2e6, 'more received than paid stays a minus');
  assert.equal(capex(PPE, -2e6, -2e6, [5e6, 6e6, 7e6]), -2e6, 'a statement without a minus gives no reason to turn a filed one');
});
test('a printed loss never becomes a profit: both signs must say the same, a name that says loss alone may print it plainly', () => {
  const doc = { accn: 'a', form: '10-Q', filed: '2026-11-01' }, Q = '202609|3', B = '202509|3', at = { [Q]: { start: '2026-07-01', end: '2026-09-30' }, [B]: { start: '2025-07-01', end: '2025-09-30' } };
  /** Newest quarter of the profit row; before: printed and filed amount of the quarter a year ago. */
  const net = (label, printed, filed, before = [null, null], concept = ':NetIncomeLoss') => {
    const row = (c, l, now, then) => ({ concept: c.startsWith(':') ? 'us-gaap' + c : c, label: l, values: { [Q]: now, [B]: then } });
    const income = { kind: 'income', tol: 0.5, rows: [row(':Revenues', 'Total revenue', 100, 90), row(':CostsAndExpenses', 'Total expenses', 120, 100), row(concept, label, printed, before[0])] };
    const facts = (now, then) => [[Q, now], [B, then]].filter(([, v]) => v !== null).map(([k, val]) => ({ ...at[k], val }));
    const o = lineFacts(doc, [income], new Map([['Revenues', facts(100, 90)], ['NetIncomeLoss', facts(filed, before[1])]]));
    return o.facts.netIncome?.find((f) => f.end === '2026-09-30')?.val ?? o.why('netIncome', Q).reason;
  };
  const differ = 'printed-and-filed-sign-differ';
  assert.deepEqual([net('Net (income) loss', -20, 20), net('Net loss (income)', 20, -20), net('Net loss (income)', 20, 20), net('Net (income) loss', -20, -20)], [20, -20, differ, differ], 'Ivanhoe Electric 2026: the bracket marks the profit');
  assert.deepEqual([net('Net income (loss)', -20, -20), net('Net income', 20, 20), net('Net loss', -20, -20), net('Net loss', 20, -20)], [-20, 20, -20, -20]);
  assert.deepEqual([net('Net loss', -20, 20), net('Net income (loss)', -20, 20), net('Net income (loss)', 20, -20)], [differ, differ, differ], 'the finding of the review of 2026-12-23');
  assert.deepEqual([net('Net loss', 20, 20), net('Net loss', 20, 20, [-5, -5]), net('Net loss', 20, 20, [5, -5]), net('Net loss', -20, 20, [5, -5])], [differ, 20, differ, 20], 'a profit under this name needs a loss beside it that shows how the row prints');
  assert.deepEqual([net('Net loss', 20, -20, [-10, -10]), net('Net loss', -20, -20, [10, -10]), net('Net loss', 20, -20, [10, -10]), net('Net loss', -20, -20, [-10, -10])], [differ, differ, -20, -20], 'second review of 2026-12-23: the other columns of the row show how it prints a loss');
});
test('a year filed under the dates of its last quarter never answers for the quarter (L3Harris, year 2025)', () => {
  const Q = '202512|3', T = '202512|12', row = (c, label, quarter, year) => ({ concept: 'us-gaap:' + c, label, values: { ...(quarter !== null && { [Q]: quarter }), ...(year !== null && { [T]: year }) } });
  const reads = (rows) => { const r = printedLines([{ kind: 'income', tol: 0.5, rows }]); return [r('revenue', Q).reason, r('revenue', T).reason, r('operatingIncome', T).rows?.length]; };
  const rest = [row('IncomeTaxExpenseBenefit', 'Income taxes', null, 326), row('NetIncomeLoss', 'Net income', null, 1606)];
  assert.deepEqual(reads([row('Revenues', 'Revenue', 21865, null), row('CostOfRevenue', 'Cost of revenue', -16240, null), row('OperatingIncomeLoss', 'Operating income', 2110, 2110), ...rest]), ['year-printed-as-a-quarter', 'not-on-statement', 1]);
  assert.deepEqual(reads([row('Revenues', 'Revenue', 5648, 21865), row('CostOfRevenue', 'Cost of revenue', -4100, -16240), row('OperatingIncomeLoss', 'Operating income', 393, 2110), row('ImpairmentOfGoodwill', 'Impairment', -50, -50), ...rest]), [null, null, 1], 'a one-off item of the last quarter is the same in the year');
  // Third review of 2026-12-23: the first nine months earned nothing in sum, so quarter and year show the same profit beside different sales or costs.
  const profit = [row('IncomeTaxExpenseBenefit', 'Income taxes', 5, 9), row('OperatingIncomeLoss', 'Operating income', 25, 29), row('NetIncomeLoss', 'Net income', 20, 20)];
  assert.deepEqual(reads([row('Revenues', 'Revenue', 100, 400), ...profit])[0], null);
  assert.deepEqual(reads([row('Revenues', 'Revenue', 100, null), row('CostsAndExpenses', 'Costs', 75, 371), ...profit])[0], null);
  assert.deepEqual(reads([row('Revenues', 'Revenue', 400, 400), ...profit])[0], 'year-printed-as-a-quarter', 'another profit alone does not prove the quarter');
  assert.deepEqual(reads([row('Revenues', 'Revenue', 100, null), row('OperatingIncomeLoss', 'Operating income', 25, 29), row('ImpairmentOfGoodwill', 'Impairment', -50, -50), ...rest])[0], null, 'only a total raises the suspicion');
  const closed = printedLines([{ kind: 'income', tol: 0.5, rows: [row('Revenues', 'Revenue', 0, 100), row('CostsAndExpenses', 'Costs', 0, 100), row('GainLossOnSaleOfInvestments', 'Gain on sale', 20, 20), row('NetIncomeLoss', 'Net income', 20, 20)] }]);
  assert.deepEqual([closed('revenue', Q).reason, closed('netIncome', Q).reason], ['zero-revenue', null], 'fourth review of 2026-12-23: a zero beside another amount speaks too');
});
test('a row printed in another currency proves nothing, in the data sets and on a page', () => {
  const doc = { accn: 'a', form: '10-Q', filed: '2026-11-01' }, filed = new Map([['Revenues', [{ start: '2025-01-01', end: '2025-12-31', val: 100 }]]]);
  const income = (unit) => { const s = statement('income', Y, [[':Revenues', 'Total revenue', 100], [':CostsAndExpenses', 'Total expenses', 80], [':NetIncomeLoss', 'Net income', 20]], 0.5); return { ...s, rows: s.rows.map((r) => ({ ...r, ...(unit && { unit }) })) }; };
  const revenue = (unit, currency) => { const o = lineFacts(doc, [income(unit)], filed, [], currency); return o.facts.revenue?.[0].val ?? o.why('revenue', Y).reason; };
  assert.deepEqual([revenue(null), revenue('EUR'), revenue('CAD', 'CAD'), revenue(null, 'CAD')], [100, 'printed-in-another-currency', 100, 'printed-in-another-currency']);
  const page = (currency) => fromPage({ unit: 1, currency, columns: [Y], rows: [{ concept: 'us-gaap:Revenues', label: 'Total revenue', values: [100] }] }, 'income').rows[0].unit;
  assert.deepEqual([page('USD'), page('CAD'), page('mixed'), page(null)], [undefined, 'CAD', 'mixed', 'unnamed']);
});
test('a part of the profit for restricted or participating shares is never the profit', () => {
  const row = (label) => own('income', [[':Revenues', 'Total revenues', 100], [':ProfitLoss', 'Net income', 20], ['x:Part', label, -0.2], [':NoncontrollingInterestInNetIncomeLossOperatingPartnershipsRedeemable', 'Net income attributable to unitholders in the Operating Partnership', -4]], 'netIncome');
  for (const label of ['Net income attributable to restricted shares', 'Net income attributable to unvested awards', 'Net income attributable to participating securities']) assert.notEqual(row(label), -0.2, label + ' (American Assets Trust)');
});
test('revenue: two totals of one statement and a part of it are never the revenue', () => {
  const rev = (...rows) => own('income', [...rows, [':CostsAndExpenses', 'Total expenses', 1]], 'revenue');
  assert.equal(rev([':NoninterestIncome', 'Non-interest revenues', 15122], ['x:I', 'Total interest income', 6858], [':InterestExpenseOperating', 'Total interest expense', 1918], [':RevenuesNetOfInterestExpense', 'Total revenues net of interest expense', 20062]), 20062, 'AXP');
  assert.equal(rev([':NoninterestIncome', 'Total non-interest revenues', 54865], [':NetIncomeLoss', 'Net income', 9]), 'only-part-of-revenue-on-statement');
  assert.equal(rev([':Revenues', 'Total revenues', 17539], [':InterestExpenseOperating', 'Interest expense', -1748], [':RevenuesNetOfInterestExpense', 'Net revenues', 15791]), 'two-revenue-totals-on-the-statement', 'RJF');
  assert.equal(rev([':RevenueFromContractWithCustomerExcludingAssessedTax', 'Sales', 3404.9], [':ExciseAndSalesTaxes', 'Excise taxes', -478.4], [':RevenueFromContractWithCustomerIncludingAssessedTax', 'Net sales', 2926.5]), 'sales-before-and-after-excise-tax', 'TAP-A');
  assert.equal(rev([':RevenueFromContractWithCustomerIncludingAssessedTax', 'Net revenue, before excise taxes', 83.9], [':ExciseAndSalesTaxes', 'Excise taxes', -20.5], [':RevenueFromContractWithCustomerExcludingAssessedTax', 'Net revenue', 63.4]), 'sales-before-and-after-excise-tax', 'CRON');
  assert.equal(rev([':Revenues', 'Net revenues', 6000], [':CostOfRevenue', 'Cost of sales', 1500], [':ExciseAndSalesTaxes', 'Excise taxes on products', 900]), 6000, 'MO prints excise tax as a cost');
});
// The rows below carry the printed names of the firm in brackets; the amounts are rounded.
const flow = (section, ...rows) => {
  const of = (kind) => [':NetCashProvidedByUsedIn' + kind + 'Activities', 'Net cash ' + kind.toLowerCase() + ' activities', 1];
  return section === 'operating' ? [...rows, of('Operating'), of('Investing'), of('Financing')] : section === 'investing' ? [of('Operating'), ...rows, of('Investing'), of('Financing')] : [of('Operating'), of('Investing'), ...rows, of('Financing')];
};
const PPE = ':PaymentsToAcquirePropertyPlantAndEquipment', BUY = ':PaymentsForRepurchaseOfCommonStock';
test('purchases: money that came in and rows of unknown content never count as purchases', () => {
  const capex = (...rows) => ['capex', 'investment'].map((l) => own('cash', flow('investing', ...rows), l));
  assert.deepEqual(capex([PPE, 'Capital expenditure additions', -402], ['x:Grant', 'Grant proceeds for capital expenditures', 6]), [-402, -402], 'HII');
  assert.deepEqual(capex([PPE, 'Property, plant and equipment', -3154], [':ProceedsFromSaleOfPropertyPlantAndEquipment', 'Property, plant and equipment', 710]), [-3154, -3154], 'UHAL prints sales under the same name');
  assert.deepEqual(capex([PPE, 'Capital expenditures', -1349], ['x:Prepaid', 'Prepaid drilling costs', 5]), Array(2).fill('purchases-with-opposite-signs'), 'CRK');
  assert.deepEqual(capex([PPE, 'Additions to property, plant, and equipment', -829], [':PaymentsToAcquireOtherProductiveAssets', 'Additions to other long-term assets', -2]), [-829, 'investment-row-cannot-be-split'], 'PKG');
  assert.deepEqual(capex([PPE, 'Capital expenditures', -43], [':PaymentsToAcquireIntangibleAssets', 'Cash paid for software and intellectual property licenses', -20]), [-43, -63], 'LSCC');
  assert.deepEqual(capex([':PaymentsToAcquireOtherProductiveAssets', 'Ground property and equipment, including technology', -978], ['x:Fleet', 'Flight equipment, including advance payments', -3000]), ['part-of-the-purchases', 'purchases-of-aircraft-rental-or-real-estate-undecided'], 'DAL');
  assert.deepEqual(own('cash', [[':NetCashProvidedByUsedInOperatingActivities', 'Cash from operations', 1], ['x:Debt', 'Additions to debt', 500], [':NetCashProvidedByUsedInFinancingActivities', 'Cash from financing', 1], [PPE, 'Capital expenditures', -40], [':NetCashProvidedByUsedInInvestingActivities', 'Cash from investing', 1]], 'capex'), -40, 'AA prints financing above investing');
});
test('depreciation alone, amortisation mixed with other items and a row printed twice', () => {
  const da = (...rows) => own('cash', flow('operating', ...rows), 'depreciationAmortization'), D1 = [':Depreciation', 'Depreciation', 318];
  assert.equal(da(D1, [':AdjustmentForAmortization', 'Amortization of intangible assets and capitalized contract costs', 194]), 'amortization-row-carries-other-items', 'CTAS');
  assert.equal(da(['x:DA', 'Depreciation and other amortization', 10], ['x:Imp', 'Intangible amortization and impairments', 160]), 'amortization-row-carries-other-items', 'AMG');
  assert.equal(da(D1), 'only-depreciation-on-statement', 'GOOGL');
  assert.equal(da(D1, [':AmortizationOfIntangibleAssets', 'Amortization of definite-lived intangible assets', 4], ['x:W', 'Amortization and write-off of debt issuance costs', 2]), 322, 'KALU');
  assert.equal(da([':CostOfGoodsAndServicesSoldDepreciationAndAmortization', 'Cost, Depreciation and Amortization', 102], [':CostOfGoodsAndServicesSoldDepreciationAndAmortization', 'Cost, Depreciation and Amortization', 102]), 102, 'OII');
  assert.equal(da(['x:A', 'Depreciation and amortization', 8], ['x:B', 'Amortization of license revenue', -1]), 8, 'ADMA');
});
test('buybacks: shares issued, staff tax, units of other owners and debt under similar names', () => {
  const buy = (...rows) => own('cash', flow('financing', ...rows), 'repurchases');
  assert.equal(buy([BUY, 'Net sales (purchases) of treasury shares', -11855]), 'repurchases-net-of-shares-issued', 'CVX');
  assert.equal(buy([BUY, 'Repurchase of common stock', -24], [':ProceedsFromSaleOfTreasuryStock', 'Issue of treasury stock', 1]), -24, 'IOSP');
  assert.equal(buy([BUY, 'Repurchases of ordinary shares', -235], ['x:PP', 'Payments for Repurchase of Private Placement', -125]), -235, 'STE');
  assert.equal(buy([BUY, 'Repurchase of common stock', -1050], [':PaymentsForRepurchaseOfOtherEquity', 'Treasury stock purchased', -80]), -1050, 'ROST: withheld for staff tax');
  assert.equal(buy(['x:Pre', 'Purchase of Class A common stock and redemptions of Common Units from Pre-IPO owners', -1970]), 'repurchases-together-with-units-of-other-owners', 'MDLN');
});
test('dividends: money to former owners or a parent is no dividend of the shareholders', () => {
  const paid = (...rows) => own('cash', flow('financing', ...rows), 'dividendsPaid');
  assert.equal(paid(['x:P', 'Distributions to partners', -518], [BUY, 'Repurchase of common stock', -33]), 'not-on-statement', 'MDLN');
  assert.equal(paid([':DistributionMadeToLimitedPartnerCashDistributionsPaid', 'Distributions to partners', -4725]), -4725, 'ET');
  assert.equal(paid(['x:P', 'Distribution to Parent in connection with IPO', -229]), 'not-on-statement', 'MMED');
});
test('debt: a printed total stands for its parts; leases and other liabilities in the row leave it empty', () => {
  const debt = (...rows) => own('balance', [[':Assets', 'Total assets', 100000], [':LiabilitiesCurrent', 'Total current liabilities', 9], ...rows, [':StockholdersEquity', 'Total equity', 40]], 'longTermDebtNoncurrent', D);
  assert.equal(debt([':SecuredDebt', 'VIE Securitization Bonds, net', 677], [':OtherLongTermDebtNoncurrent', 'Other long-term debt, net', 23000], [':LongTermDebtNoncurrent', 'Total long-term debt, net', 23677]), 23677, 'CNP');
  assert.equal(debt([':LongTermDebtNoncurrent', 'Noncurrent long-term debt', 1675], ['x:All', 'Total long-term debt and right-of-use lease liabilities', 1932]), 1675, 'FLO');
  assert.equal(debt([':LongTermDebtAndCapitalLeaseObligations', 'Debt and finance leases', 9527]), 'debt-together-with-leases', 'DAL');
  assert.equal(debt([':LongTermDebtNoncurrent', 'Long-term debt', 6422], [':OtherLiabilitiesNoncurrent', 'Other long-term obligations', 320]), 6422, 'INTU');
  assert.equal(debt(['x:Mixed', 'Long-term debt and other financial liabilities', 5050]), 'debt-together-with-other-payables', 'BLCO');
});
test('receivables: a part beside the affiliates\' row, suppliers and contract assets are not the receivables of the firm', () => {
  const rec = (...rows) => own('balance', [...rows, [':Assets', 'Total assets', 1000], [':StockholdersEquity', 'Total equity', 40]], 'receivables', D);
  assert.equal(rec(['x:T', 'Accounts receivable-trade', 8], ['x:A', 'Accounts receivable-affiliate', 148]), 'receivables-printed-in-parts', 'HESM');
  assert.equal(rec([':AccountsAndOtherReceivablesNetCurrent', 'Receivables from vendors, net', 915]), 'label-names-another-line', 'SNX');
  assert.equal(rec([':ReceivablesNetCurrent', 'Receivables and contract assets', 3906]), 'label-names-another-line', 'J');
});
test('a quarter that is printed but refused does not come back as a difference of longer periods (Vir Biotechnology, Q3 2026)', () => {
  const { officialStatements } = require('../lib/sec-official-statements.js');
  const fact = (start, end, val, accn, filed) => ({ start, end, val, accn, filed, form: '10-Q', fy: 2026, fp: 'Q3' }), S = '2026-01-01', JUN = '0001628280-26-053549', SEP = '0001628280-26-070273';
  const facts = (q3) => ({ facts: { 'us-gaap': { Revenues: { units: { USD: [fact('2026-04-01', '2026-06-30', 238946e3, JUN, '2026-08-05'), fact(S, '2026-06-30', 238917e3, JUN, '2026-08-05'), fact('2026-07-01', '2026-09-30', q3, SEP, '2026-11-04'), fact(S, '2026-09-30', 238917e3 + q3, SEP, '2026-11-04')] } } } } });
  const page = (q, m, a, b) => [{ kind: 'income', tol: 500, rows: [['Revenues', 'Total revenues', a, b], ['ResearchAndDevelopmentExpense', 'Research and development', 80040e3, 324245e3], ['NetIncomeLoss', 'Net loss', -9e6, -8e6]].map(([c, label, x, y]) => ({ concept: 'us-gaap:' + c, label, values: { [q]: x, [m]: y } })) }];
  const read = (q3) => officialStatements(facts(q3), { asOf: '2026-12-19', prints: { [JUN]: page('202606|3', '202606|6', 238946e3, 238917e3), [SEP]: page('202609|3', '202609|9', q3, 238917e3 + q3) } }).quarters[0].revenue;
  assert.equal(read(40e6).value, 40e6);
  assert.deepEqual([read(-188e3).value, read(-188e3).reason], [null, 'negative-revenue']);
});
test('a quarter whose earnings per share fail the proof does not come back from longer periods that pass it (Gentherm, Q3 2026)', () => {
  const { officialStatements } = require('../lib/sec-official-statements.js');
  const fact = (start, end, val, accn, filed) => ({ start, end, val, accn, filed, form: '10-Q', fy: 2026, fp: 'Q3' }), S = '2026-01-01', JUN = '0001193125-26-314184', SEP = '0001193125-26-428998', K = 1e3;
  const all = (q3) => [fact('2026-04-01', '2026-06-30', 9000 * K, JUN, '2026-07-30'), fact(S, '2026-06-30', 20000 * K, JUN, '2026-07-30'), fact('2026-07-01', '2026-09-30', q3 * K, SEP, '2026-10-29'), fact(S, '2026-09-30', (20000 + q3) * K, SEP, '2026-10-29')];
  const page = (q, m, a, b) => [{ kind: 'income', tol: 500, rows: [['Revenues', 'Total revenues', 380010 * K, 1140030 * K], ['IncomeTaxExpenseBenefit', 'Taxes', 3001 * K, 9001 * K], ['ProfitLoss', 'Net income', a * K, b * K],
    ['EarningsPerShareBasic', 'Basic', Math.round(a / 306.7) / 100, Math.round(b / 306.7) / 100], ['WeightedAverageNumberOfSharesOutstandingBasic', 'Basic', 30670 * K, 30670 * K]].map(([c, label, x, y]) => ({ concept: 'us-gaap:' + c, label, values: { [q]: x, [m]: y } })) }];
  const read = (q3) => officialStatements({ facts: { 'us-gaap': { ProfitLoss: { units: { USD: all(q3) } } } } }, { asOf: '2026-12-19', prints: { [JUN]: page('202606|3', '202606|6', 9000, 20000), [SEP]: page('202609|3', '202609|9', q3, 20000 + q3) } }).quarters[0].netIncome;
  assert.equal(read(9200).value, 9200 * K);
  assert.deepEqual([read(-2590).value, read(-2590).reason], [null, 'only-profit-before-minorities-on-statement']);
});
test('a quarter whose own row proves nothing comes back from longer periods for which the profit of the parent is filed (American Tower, Alliant)', () => {
  const { officialStatements } = require('../lib/sec-official-statements.js');
  const S = '2026-01-01', JUN = '0001193125-26-314184', SEP = '0001193125-26-428998', M = 1e6, fact = (start, end, val, accn, filed) => ({ start, end, val: val * M, accn, filed, form: '10-Q', fy: 2026, fp: 'Q3' });
  const page = (q, m, a, b) => [{ kind: 'income', tol: 5e4, rows: [['Revenues', 'Total revenues', 3801, 11403], ['IncomeTaxExpenseBenefit', 'Taxes', 30, 90], ['ProfitLoss', 'Net income', a + 7, b + 7], ['OtherNonoperatingIncomeExpense', 'Other', 7, 7], ['NetIncomeLossAvailableToCommonStockholdersBasic', 'Net income attributable to common stockholders', a, b]].map(([c, label, x, y]) => ({ concept: 'us-gaap:' + c, label, values: { [q]: x * M, [m]: y * M } })) }];
  const facts = { facts: { 'us-gaap': { NetIncomeLoss: { units: { USD: [fact(S, '2026-06-30', 200, JUN, '2026-07-30'), fact(S, '2026-09-30', 301.5, SEP, '2026-10-29')] } } } } };
  const cell = officialStatements(facts, { asOf: '2026-12-19', prints: { [JUN]: page('202606|3', '202606|6', 90, 200), [SEP]: page('202609|3', '202609|9', 101.5, 301.5) } }).quarters[0].netIncome;
  assert.equal(cell.value, 101.5 * M);
});
test('a fourth quarter calculated from two profits that stand on earnings per share carries what both could hide (Antero Midstream, 2025)', () => {
  const { officialStatements } = require('../lib/sec-official-statements.js');
  const SEP = '0001193125-25-000001', YEAR = '0001193125-26-000002', K = 1e3, S = '2025-01-01', fact = (end, val, accn, form, filed) => ({ start: S, end, val: val * K, accn, form, filed });
  const page = (key, v, others) => [{ kind: 'income', tol: 500, rows: [['Revenues', 'Total revenues', 1140031 * K], ['IncomeTaxExpenseBenefit', 'Taxes', 9001 * K], ['ProfitLoss', 'Net income', v * K], ...(others ? [['NetIncomeLossAttributableToNoncontrollingInterest', 'Noncontrolling interests', 0]] : [['EarningsPerShareBasic', 'Basic', Math.round(v / 4780) / 100], ['WeightedAverageNumberOfSharesOutstandingBasic', 'Basic', 478001 * K]])].map(([c, label, x]) => ({ concept: 'us-gaap:' + c, label, values: { [key]: x } })) }];
  const read = (year, nine, others, ofNine = others) => officialStatements({ facts: { 'us-gaap': { ProfitLoss: { units: { USD: [fact('2025-09-30', nine, SEP, '10-Q', '2025-10-29'), fact('2025-12-31', year, YEAR, '10-K', '2026-02-20')] } } } } }, { asOf: '2026-03-19', prints: { [SEP]: page('202509|9', nine, ofNine), [YEAR]: page('202512|12', year, others) } }).quarters.find((q) => q.end === '2025-12-31').netIncome;
  assert.deepEqual([read(413163, 361234).value, read(413163, 361234).reason], [null, 'only-profit-before-minorities-on-statement'], '52 million, up to 5 more or less unseen');
  assert.equal(read(4131630, 361234 * 5).value, (4131630 - 361234 * 5) * K, 'a large quarter stands');
  const not = 'only-profit-before-minorities-on-statement';
  assert.deepEqual([read(661234, 361234).reason, read(-661234, -361234).reason], [not, not], '300 million: each period alone could hide 1.5 percent, both together 2.8; a loss likewise');
  assert.equal(read(413163, 361234, false, true).reason, not, 'one of the two on earnings per share is enough');
  assert.equal(read(413163, 361234, true).value, 51929 * K, 'minorities of zero are printed: nothing is hidden');
});
test('a heading that carries the tag of the total does not end a section; loans held for investment are no equipment', () => {
  const NET = ':NetCashProvidedByUsedInOperatingActivities', rows = [[NET, 'Cash flows from operating activities', null], [NET, 'Adjustments to reconcile net income to net cash provided by operating activities', null], [':DepreciationDepletionAndAmortization', 'Depreciation and amortization', 90],
    ['x:Soft', 'Capitalized software costs', -7], ['x:Lease', 'Operating lease assets', 3], [NET, 'Net cash provided by operating activities', 1922], [PPE, 'Purchases of leasehold improvements, property and equipment', -640],
    [':PaymentsToAcquireLoansHeldForInvestment', 'Purchases and originations of loans', -50], [':NetCashProvidedByUsedInInvestingActivities', 'Net cash used in investing activities', -690], [':NetCashProvidedByUsedInFinancingActivities', 'Net cash used in financing activities', -9]];
  assert.deepEqual(['depreciationAmortization', 'capex', 'investment'].map((l) => own('cash', rows, l)), [90, -640, -640], 'CMG, SHOP');
  rows[1][2] = 1922;
  assert.equal(own('cash', rows, 'investment'), -640, 'the words above the adjustments with an amount');
});
test('no quarter is derived from a year whose payment is filed the other way round (BitMine 2026)', () => {
  const { officialStatements } = require('../lib/sec-official-statements.js');
  const CAPEX = 'PaymentsToAcquirePropertyPlantAndEquipment', OCF = 'NetCashProvidedByUsedInOperatingActivities', NINE = '0000000001-26-000003', YEAR = '0000000001-26-000004';
  const read = (yearly) => {
    const f = (end, val, accn, form, filed) => ({ start: '2025-09-01', end, val, accn, form, filed });
    const two = (a, b) => ({ units: { USD: [f('2026-05-31', a, NINE, '10-Q', '2026-07-10'), f('2026-08-31', b, YEAR, '10-K', '2026-11-20')] } });
    const page = (key, ocf, capex) => [{ kind: 'cash', tol: 0.5, rows: [{ concept: 'us-gaap:' + OCF, label: 'Net cash provided by operating activities', values: { [key]: ocf } }, { concept: 'us-gaap:' + CAPEX, label: 'Purchase of property and equipment', values: { [key]: -capex } },
      { concept: 'us-gaap:NetCashProvidedByUsedInInvestingActivities', label: 'Net cash used in investing activities', values: { [key]: -5 } }, { concept: 'us-gaap:PaymentsOfDividends', label: 'Dividends paid', values: { [key]: -7e6 } }] }];
    const o = officialStatements({ cik: 1, facts: { 'us-gaap': { [OCF]: two(9000001, 14000003), [CAPEX]: two(406001, yearly) } } }, { asOf: '2026-12-19', prints: { [NINE]: page('202605|9', 9000001, 406001), [YEAR]: page('202608|12', 14000003, yearly) } });
    return o.quarters.find((q) => q.end === '2026-08-31').capex;
  };
  assert.deepEqual([read(906002).value, read(906002).derivation], [500001, 'year-minus-9M']);
  assert.deepEqual([read(-243001).value, read(-243001).reason], [null, 'negative']);
});

test('a revenue of zero is named so, although the costs below it add up to a larger total (Kymera)', () => {
  const rev = (v) => own('income', [[':RevenueFromContractWithCustomerExcludingAssessedTax', 'Collaboration revenue', v], [':ResearchAndDevelopmentExpense', 'Research and development', 128], [':GeneralAndAdministrativeExpense', 'General and administrative', 19], [':OperatingExpenses', 'Total operating expenses', 147], [':OperatingIncomeLoss', 'Loss from operations', -147]], 'revenue');
  assert.deepEqual([rev(0), rev(-3)], ['zero-revenue', 'negative-revenue']);
});
test('a total that says it holds other income or a gain is no revenue (Ligand, Antero, XE)', () => {
  const rev = (label, gain = 28, heading = []) => own('income', [...heading, [':RevenueFromContractWithCustomerExcludingAssessedTax', 'Royalties', 80], [':GainLossOnSaleOfBusiness', 'Income from the business sold', gain], [':Revenues', label, 80 + gain], [':OperatingExpenses', 'Total operating costs', 60], [':OperatingIncomeLoss', 'Operating income', 20 + gain]], 'revenue');
  const other = 'total-includes-other-income';
  assert.deepEqual([rev('Total revenues and income'), rev('Total revenues & income'), rev('Total revenue and other'), rev('Total revenue and other:'), rev('Total revenues and income', 0)], [other, other, other, other, 80]);
  assert.equal(rev('Total revenue', 28, [['x:RevenueAbstract', 'Revenue and other:', null]]), other, 'the heading says it, with a colon');
});
test('net income of the shareholders: a minority row named after comprehensive income, a blank one, and amounts without a named unit (Antero, Ball, Southern Copper)', () => {
  const no = 'only-profit-before-minorities-on-statement', sales = [[':Revenues', 'Total sales', 9e9], [':IncomeTaxExpenseBenefit', 'Taxes', 9e6]], all = (v) => [':ProfitLoss', 'Net income', v], less = (v, label = 'Less: net income attributable to noncontrolling interests') => [':NetIncomeLossAttributableToNoncontrollingInterest', label, v], parent = (v, label = 'Net income attributable to the company') => [':NetIncomeLossAvailableToCommonStockholdersBasic', label, v];
  const net = (...rows) => own('income', [...sales, ...rows], 'netIncome');
  assert.equal(net(all(100e6), less(8e6, 'Less: net income and comprehensive income attributable to noncontrolling interests'), parent(92e6)), 92e6);
  assert.deepEqual([net(all(-94e6), less(null), parent(-94e6)), net(all(-94e6), less(null), parent(-93e6)), net(all(-94e6), parent(-94e6))], [-94e6, no, -94e6], 'blank and equal; blank and unequal; no such row at all, and the row of the shareholders repeats the profit');
  assert.deepEqual(['Net loss available to common shareholders', 'Net loss attributable to common shareholders', 'Net loss of the group'].map((l) => net(all(-94e6), less(null), parent(-94e6, l))), [-94e6, -94e6, no], 'nothing in between, no preferred shares; a row that names no holders proves nothing');
  assert.equal(net(all(-94e6), less(null), [':PreferredStockDividendsIncomeStatementImpact', 'Preferred dividends', 5e6], parent(-94e6)), no);
  assert.equal(net(all(976.7e6), less(3.2e6), parent(973.4e6)), 973.4e6, 'printed in tenths of a million: 973.5 by the sum, 973.4 on the page');
  assert.equal(net(all(976.7e6), less(3.2e6), parent(973.3e6)), no, 'two units are no rounding');
  assert.equal(net(all(976701e3), less(3200e3), parent(973400e3)), no, 'a statement in thousands');
});

test('net income of the shareholders: each word that keeps a row out, the filed amount and the proof by name (review of 2026-12-25)', () => {
  const no = 'only-profit-before-minorities-on-statement', sales = [[':Revenues', 'Total sales', 9e9], [':IncomeTaxExpenseBenefit', 'Taxes', 9e6]], all = [':ProfitLoss', 'Net income', 100e6];
  const less = (v, label = 'Less: net income attributable to noncontrolling interests') => [':NetIncomeLossAttributableToNoncontrollingInterest', label, v], parent = (v, label = 'Net income attributable to the company') => [':NetIncomeLossAvailableToCommonStockholdersBasic', label, v];
  const read = (rows, filed) => printedLines([statement('income', Y, [...sales, ...rows])], [], filed)('netIncome', Y), net = (...rows) => read(rows).reason ?? 'taken';
  for (const [name, is] of [['ordinary shareholders', 'taken'], ['unitholders', 'taken'], ['unit holders', 'taken'], ['common stockholders', 'taken'], ['participating securities', no], ['the company, after preferred dividends', no], ['the company per share', no], ['the owners prior to the merger', no]]) assert.equal(net(all, less(8e6), parent(92e6, 'Net income attributable to ' + name)), is, name);
  assert.equal(net([':NetIncomeLoss', 'Net loss attributable to Legacy unitholders prior to the business combination', -72e6]), 'profit-of-the-owners-before', 'Symbotic 2022');
  assert.equal(read([all, less(8e6), parent(92e6)]).proof, 'profit-less-minorities');
  assert.equal(net(all, less(0), parent(100e6)), 'taken', 'no minorities in this quarter: the profit of all');
  // Thermo Fisher, third quarter 2024: 1,629, others 0 by rounding, the parent 1,630.
  const tmo = (own, label) => read([all, less(0), parent(own, label)]).rows?.[0].values[Y];
  assert.deepEqual([tmo(101e6), tmo(100e6), tmo(80e6), tmo(101e6, 'Net income available to common stockholders')], [101e6, 100e6, 100e6, 100e6], 'the parent\'s own row, but only one printed unit beside the profit of all');
  assert.equal(net(all, less(8e6, 'Accretion of redeemable noncontrolling interests to redemption value'), parent(92e6)), no, 'a redemption value named after the minorities');
  assert.equal(net(all, less(8e6), parent(91.5e6)), no, 'half a percent beside it');
  const filed = read([all, [':NetIncomeLossAvailableToCommonStockholdersBasic', 'Net income attributable to Alliant', 92e6]], (c) => (c === 'NetIncomeLoss' ? 92e6 : null));
  assert.deepEqual([filed.rows?.[0].values[Y], filed.proof], [92e6, 'filed-as-the-parents-profit']);
});
test('losses on loans above the total: only losses, only on loans (Upstart, OppFi)', () => {
  const rev = (label, v) => own('income', [[':InterestIncome', 'Interest and fees', 149], ['x:Line', label, v], [':Revenues', 'Total net revenue', 149 + v], [':OperatingExpenses', 'Total operating costs', 80], [':OperatingIncomeLoss', 'Operating income', 13]], 'revenue'), out = 'revenue-after-credit-losses';
  assert.deepEqual([rev('Provision for credit losses', -20), rev('Net charge-offs on loans', -20), rev('Change in fair value of loans', -20)], [out, out, out]);
  assert.deepEqual([rev('Change in fair value of loans', 20), rev('Loss on hedges', -20), rev('Change in fair value of warrants', -20)], [169, 129, 129]);
});
