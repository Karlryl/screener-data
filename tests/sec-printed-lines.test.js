'use strict';
// tests/sec-printed-lines.test.js: every official figure is a row, or a named sum of rows, of the printed statement (W17 step 4, plan 7a).
// The cases are statements of the firms the blind review of 2026-12-22 named, cut from SEC's data sets (one column each).
const test = require('node:test'), assert = require('node:assert/strict');
const { printedLines, lineFacts, pageHalf, fromPage, investmentKind } = require('../lib/sec-printed-lines.js');
const CASES = require('./fixtures/sec-printed-lines/cases.json'), READINGS = require('../configs/sec-line-readings.json').entries;

const statement = (kind, key, rows, tol = 500) => ({ kind, tol, rows: rows.map(([concept, label, value]) => ({ concept: concept.startsWith(':') ? 'us-gaap' + concept : concept, label, values: { [key]: value } })) });
const real = (name) => { const c = CASES[name]; return { key: c.key, list: [statement(c.kind, c.key, c.rows, c.tol)] }; };
/** Amount in millions, or the reason why there is none. */
const read = (name, line, readings, filed) => { const { key, list } = real(name), a = printedLines(list, readings, filed)(line, key); return a.rows ? Math.round(a.rows.reduce((s, r) => s + r.values[key], 0) / 1e3) / 1e3 : a.reason; };
const Y = '202512|12', D = '202512|0';
const own = (kind, rows, line, key = Y, sic = 0) => { const a = printedLines([statement(kind, key, rows, 0.5)], [], undefined, sic)(line, key); return a.rows ? a.rows.reduce((s, r) => s + r.values[key], 0) : a.reason; };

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
  assert.equal(own('income', [mixed, [':RevenueFromContractWithCustomerExcludingAssessedTax', 'Oil sales', 90], [':IncomeLossFromEquityMethodInvestments', 'Income from affiliates', 10], plain, ...costs], 'revenue'), other, 'a row that is neither sales nor named as outside of them');
  for (const c of ['GainLossOnSaleOfOilAndGasProperty', 'GainLossOnSaleOfPropertyPlantEquipment', 'GainLossOnSaleOfBusiness']) assert.deepEqual(['Oil sales', 'Sales and other income'].map((label) => own('income', [[':RevenueFromContractWithCustomerExcludingAssessedTax', label, 90], [':' + c, 'Gain on sale', 10], [':Revenues', 'Total', 100], ...costs], 'revenue')), [90, other], c);
});
test('depreciation and amortisation is what the cash flow statement adds back', () => {
  assert.deepEqual(['CRM', 'PBF', 'ARWR', 'CPRT'].map((t) => read(t + ' cash', 'depreciationAmortization')), [3631, 662.8, 26.622, 'depreciation-row-carries-other-items']);
  const parts = [[':Depreciation', 'Depreciation', 10], [':AmortizationOfIntangibleAssets', 'Amortization of intangible assets', 4], [':AmortizationOfDebtDiscountPremium', 'Amortization of debt discount', 2], [':NetCashProvidedByUsedInOperatingActivities', 'Net cash provided by operating activities', 90]];
  assert.equal(own('cash', parts, 'depreciationAmortization'), 14, 'debt discount is no depreciation');
});
test('investment: plant, separately paid software and intangibles once; aircraft, equipment for rent and work on real estate with them (plan 7a, c; rules 1 to 3)', () => {
  assert.deepEqual(['PPC', 'PLOW', 'AA', 'WSC', 'SKYW', 'KIM'].map((t) => read(t + ' cash', 'capex')), [-711.066, -11.133, -618, -24.331, 'part-of-the-purchases', 'only-aircraft-rental-or-real-estate-purchases-on-statement']);
  assert.deepEqual(['PPC', 'MPWR', 'CLSK', 'WSC', 'SKYW', 'KIM'].map((t) => read(t + ' cash', 'investment')), [-711.066, -174.941, 'acquisition-content-unclear', -342.016, -653.366, -565.993], 'deposits on aircraft with SkyWest; the 218 million Kimco paid for finished real estate count (decision of 2026-12-28, second round, point 4)');
  assert.equal(read('KIM cash', 'propertyPurchases'), -218.377);
  const kind = (label, concept = 'x:Own') => investmentKind({ concept, label });
  assert.deepEqual(['Purchases of property and equipment', 'Capitalized software development costs', 'Purchases of flight equipment', 'Acquisition of businesses, net of cash acquired', 'Purchases of marketable securities', 'Additions to debt', 'Proceeds from sale of property', 'Acquisitions of businesses and intangible assets', 'Capital expenditures excluding equipment leased to others', 'Customer advances related to capital expenditures'].map((l) => kind(l)), ['plant', 'intangible', 'fleet', null, null, null, null, 'acquisition', 'plant', null]);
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
    // Without the printed total of the costs only the reading says what the row means.
    const mine = READINGS.filter((r) => r.ticker === t), { key, list } = real(t + ' income'), rows = list[0].rows.filter((r) => !/^(cost of|total operating expenses)/i.test(r.label));
    const ask = (readings) => { const a = printedLines([{ ...list[0], rows }], readings)(line, key); return a.rows ? Math.round(a.rows[0].values[key] / 1e3) / 1e3 : a.reason; };
    assert.deepEqual([ask([]), ask(mine), ask(mine.map((r) => ({ ...r, label: 'Other name' })))], ['label-names-another-line', value, 'label-names-another-line'], t);
  }
  assert.ok(!READINGS.some((r) => /SPG|CPRI|GFF|MIDD/.test(r.ticker)), 'not read yet');
});
test('gross profit and operating income under a name of the firm, proven by the printed rows above (rule 8)', () => {
  const found = (name, line) => { const { key, list } = real(name), a = printedLines(list)(line, key); return [a.rows && a.rows[0].label, a.rows ? a.rows[0].values[key] / 1e6 : a.reason, a.proof]; };
  assert.deepEqual([found('MTX income', 'grossProfit'), found('GBX income', 'grossProfit')], [['Production margin', 518, 'revenue-less-cost-of-revenue'], ['Margin', 333.7, 'revenue-less-cost-of-revenue']]);
  assert.deepEqual(found('CARG income', 'operatingIncome'), ['Income from continuing operations', 244.445, 'gross-profit-less-operating-expenses']);
  const FCFS = (margin, cost = 'Total cost of revenue') => [[':Revenues', 'Total revenue', 1101.2], ['x:A', 'Cost of retail merchandise sold', 294.3], ['x:B', 'Other cost of revenue', 261.3], [':CostOfRevenue', cost, 555.6], [':GrossProfit', 'Net revenue', margin], [':OperatingCostsAndExpenses', 'Operating expenses', 269.1], [':GeneralAndAdministrativeExpense', 'Administrative expenses', 66.7]];
  const NO = 'label-names-another-line', gross = (rows) => own('income', rows, 'grossProfit');
  assert.deepEqual([gross(FCFS(545.6)), gross(FCFS(500)), gross(FCFS(545.6, 'Cost of retail goods only'))], [545.6, NO, NO], 'FCFS; another amount; a cost row that is not the total');
  assert.equal(gross(FCFS(545.6).filter((r) => r[1] !== 'Other cost of revenue')), NO, 'the total holds a cost that is not printed');
  assert.equal(gross(FCFS(545.6).slice(0, 5)), NO, 'no operating expenses follow');
  const OI = (extra, total, last, label = 'Income from continuing operations') => own('income', [[':Revenues', 'Revenue', 1000], [':CostOfRevenue', 'Cost of goods sold', 600], [':GrossProfit', 'Gross profit', 400], [':SellingGeneralAndAdministrativeExpense', 'Selling, general and administrative expenses', 200], ...extra, [':OperatingExpenses', 'Total operating expenses', total], [':OperatingIncomeLoss', label, last]], 'operatingIncome');
  assert.deepEqual([OI([], 200, 200), OI([], 200, 190), OI([['x:I', 'Interest expense', 30]], 230, 170), OI([], 200, 200, 'Income from continuing operations before income taxes')], [200, NO, NO, NO], 'GFF; other items in the row; interest among the expenses');
});
test('operating income that the firm files as such under a name of another line: the total revenue less the printed total of the costs proves it (Clover); a name that says it is no other line (Tarsus)', () => {
  const own = (kind, rows, line, ownNames = true) => { const a = printedLines([statement(kind, Y, rows, 0.5)], [], undefined, 0, ownNames)(line, Y); return a.rows ? a.rows[0].values[Y] : a.reason; };
  const S = ':SellingGeneralAndAdministrativeExpense', OP = ':OperatingIncomeLoss', PRE = [':IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', 'Earnings before income taxes', 482.3];
  const clover = (total, on) => own('income', [[':Revenues', 'Total revenues', 1924.3], [':PolicyholderBenefitsAndClaimsIncurredNet', 'Net medical claims incurred', 1568.4], [':LaborAndRelatedExpense', 'Salaries and benefits', 225.5], [':GeneralAndAdministrativeExpense', 'General and administrative expenses', 214.3],
    [':DepreciationAndAmortization', 'Depreciation and amortization', 1.6], [':OperatingExpenses', 'Total operating expenses', total], [OP, 'Loss from continuing operations', -85.5], [':InterestExpenseNonoperating', 'Interest expense', 0], [':ProfitLoss', 'Net loss', -85.5]], 'operatingIncome', on);
  assert.deepEqual([clover(2009.8), clover(2009.8, false)], [-85.5, 'label-names-another-line']);
  assert.equal(clover(1990), 'label-names-another-line');
  // Equity LifeStyle files a result after interest as operating income.
  assert.equal(own('income', [[':Revenues', 'Total revenues', 1531.4], ['x:P', 'Property operating and maintenance', 1009], [':InterestExpenseDebt', 'Interest and related amortization', 131], [':CostsAndExpenses', 'Total operating expenses', 1140], [OP, 'Income and other items', 391.4], PRE], 'operatingIncome'), 'label-names-another-line');
  const tarsus = (label, on) => own('income', [[':Revenues', 'Total revenues', 451.4], [':ResearchAndDevelopmentExpense', 'Research and development', 64.3], [S, 'Selling, general and administrative', 427.3], [':CostsAndExpenses', 'Total operating expenses', 522.3], [OP, label, -71], [':NonoperatingIncomeExpense', 'Total other income, net', 6.6], PRE], 'operatingIncome', on);
  assert.equal(tarsus('Loss from operations before other income (expense)'), -71);
  assert.equal(tarsus('Loss from operations before other income (expense)', false), 'label-names-another-line', 'the files of the daily run stay as they are without the switch');
  assert.equal(tarsus('Loss from operations before income taxes'), 'label-names-another-line');
  assert.equal(tarsus('Operating income before other items'), -71, 'Simon Property');
  assert.equal(tarsus('Income before taxes and other items'), 'label-names-another-line', 'Equity LifeStyle');
  assert.equal(tarsus('Loss from operations before other income and before income taxes'), 'label-names-another-line');
  // Digital Turbine 2020: the printed total holds the costs of revenue and the operating expenses.
  const turbine = (label, total) => own('income', [[':RevenueFromContractWithCustomerExcludingAssessedTax', 'Net revenue', 138.7], [':CostOfGoodsAndServicesSold', 'License fees and revenue share', 85.1], [S, 'Selling, general and administrative', 40.4], [':CostsAndExpenses', label, total], [OP, 'Income from continuing operations', 13.2], PRE], 'operatingIncome');
  assert.deepEqual([turbine('Total costs of revenue and operating expenses', 125.5), turbine('Total costs of revenue and operating expenses', 120), turbine('Total costs of revenue and interest expense', 125.5)], [13.2, 'label-names-another-line', 'label-names-another-line']);
});

test('a profit under a name that speaks of a loss: only the rows above it can prove that it is one (ACM Research 2025)', () => {
  const facts = (expenses, on = true) => { const rows = [[':RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenue', 901.3], [':CostOfRevenue', 'Cost of revenue', 501.2], [':GrossProfit', 'Gross profit', 400.1], [':SellingAndMarketingExpense', 'Sales and marketing', 76.9], [':ResearchAndDevelopmentExpense', 'Research and development', 145],
    [':GeneralAndAdministrativeExpense', 'General and administrative', 68.8], [':OperatingExpenses', 'Total operating expenses', expenses], [':OperatingIncomeLoss', 'Loss from operations', 109.4]];
    const by = new Map(rows.map(([c, , v]) => [c.slice(1), [{ start: '2025-01-01', end: '2025-12-31', val: v }]]));
    const got = lineFacts({ accn: 'a', form: '10-K', filed: '2026-03-02' }, [statement('income', Y, rows, 0.05)], by, [], 'USD', 0, on); return got.facts.operatingIncome?.[0].val ?? got.why('operatingIncome', Y).reason; };
  assert.deepEqual([facts(290.7), facts(290.7, false)], [109.4, 'printed-and-filed-sign-differ']);
  assert.equal(facts(509.5), 'printed-and-filed-sign-differ');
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
  const page = (rows, filed = {}, key = Y) => { const a = printedLines([statement('income', key, [...sales, ...rows], U / 2)], [], (c) => filed[c] ?? null)('netIncome', key); return a.rows ? Math.round(a.rows.reduce((x, r) => x + r.values[key], 0) / U * 1e6) / 1e6 + ' ' + a.proof : a.reason; };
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
  // d. minorities and the firm's own preferred dividends: the parent's profit is not printed, it is the profit less the printed share of others (Occidental, Sempra)
  const both = '92 profit-less-the-share-of-others', sub = (v) => preferred(v, 'Preferred dividends of subsidiary');
  assert.deepEqual([page([total(), others(8), preferred(3), common(89)]), page([total(), others(-8), preferred(-3), common(89)])], [both, both]);
  assert.equal(page([total(), others(8), preferred(3), common(92)]), no, 'the rows do not give it');
  assert.equal(page([total(), others(8), preferred(3), common(89, 'Net income attributable to the company after preferred dividends')]), no);
  assert.equal(page([total(), sub(1.2), others(3.2, 'Net loss attributed to noncontrolling interests'), common(102)]), '102 profit-less-minorities', 'WEC Energy 2025: the loss of others comes back, a subsidiary has the preferred shares');
  for (const l of ['Dividends on VGLNG Series A preferred shares', 'Private perpetual preferred unit distributions', 'Return to preferred OP units']) assert.equal(page([total(), others(8), preferred(3, l), common(89)]), no, l);
  assert.equal(page([total(), others(8, 'Adjustment of redeemable noncontrolling interest to redemption value'), preferred(3), common(89)]), no);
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
test('the fees of a bank are not its revenue where the page prints a larger total behind the interest (Bank of New York Mellon)', () => {
  const read = (total, label = 'Total revenue', fees = 'Total fee and other revenue') => printedLines([statement('income', Y, [['own:Fees', 'Total fee revenue', 4036], ['own:Other', 'Investment and other revenue', 216], [':NoninterestIncome', fees, 4252],
    [':InterestAndDividendIncomeOperating', 'Interest income', 5940], [':InterestExpenseOperating', 'Interest expense', 4494], [':InterestIncomeExpenseNet', 'Net interest income', 1446],
    ['own:TotalRevenuesIncludingRevenueGeneratedByVariableInterestEntities', label, total], [':NoninterestExpense', 'Total noninterest expense', 3439]], 0.5)], [], undefined, 6022)('revenue', Y);
  assert.equal(read(5698).reason, 'larger-total-on-the-statement', '0001390777-26-000086 R2, second quarter of 2026');
  assert.deepEqual(['Total revenue (a)', 'Total revenues, net', 'Total net revenue(b)'].map((l) => read(5698, l).reason), Array(3).fill('larger-total-on-the-statement'), 'with the mark of a footnote, 0001390777-25-000046');
  assert.equal(read(5698, 'Total revenue', 'Total revenues, net').reason, 'larger-total-on-the-statement', 'fees that call themselves a net total are held against the larger one too (constructed)');
  assert.equal(read(4252).rows?.length, 1, 'the same amount again is no larger total');
  assert.equal(read(5698, 'Total interest and other items').rows?.length, 1, 'only a row that calls itself the total revenue');
});
test('revenue without a settlement; grants, losses on loans and gross commodity sales wait for a decision and stay empty (X-Energy, Vicor, OppFi, StoneX)', () => {
  const costs = [[':CostOfRevenue', 'Cost of sales', 50], [':OperatingIncomeLoss', 'Operating income', 10]], other = 'total-includes-other-income', sales = (v, label = 'Services revenue') => [':RevenueFromContractWithCustomerExcludingAssessedTax', label, v];
  const rev = (...rows) => own('income', [...rows, ...costs], 'revenue');
  assert.equal(rev(sales(52), [':GovernmentGrantIncome', 'Grant income', 15], [':Revenues', 'Total revenues and grant income', 67]), other);
  assert.equal(rev(sales(52), [':GovernmentGrantIncome', 'Grant income', 0], [':Revenues', 'Total revenues and grant income', 52]), 52, 'no grant in this quarter');
  assert.equal(rev(sales(96, 'Revenue'), [':PatentSettlement', 'Patent litigation settlement', 45], [':Revenues', 'Total net revenues and patent litigation settlement', 141]), 96);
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
test('cash used that is printed and filed without a minus: the sum of the page proves the sign, or the field stays empty (rule 9)', () => {
  const OP = ':NetCashProvidedByUsedInOperatingActivities', IN = ':NetCashProvidedByUsedInInvestingActivities', FI = ':NetCashProvidedByUsedInFinancingActivities', FX = ':EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', CH = ':CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect';
  const ask = (rows, tol = 0.05, filed = rows.find((r) => r[0] === OP)[2]) => { const o = lineFacts({ accn: 'a', form: '10-K', filed: '2026-02-01' }, [statement('cash', Y, rows, tol)], new Map([[OP.slice(1), [{ start: '2025-01-01', end: '2025-12-31', val: filed }]]])), f = o.facts.operatingCashFlow?.[0]; return f ? [f.val, f.proof] : o.why('operatingCashFlow', Y).reason; };
  const PROOF = 'cash-flow-adds-up', DIFFER = 'printed-and-filed-sign-differ';
  // Brunswick, nine months of 2026 and 2025 (0000014930-26-000136): "used" with a positive amount, "provided" with a negative one.
  const BC = (op, inv, fin, fx, change) => [[':NetCashProvidedByUsedInOperatingActivitiesContinuingOperations', 'Net Cash used by Operating Activities of Continuing Operations', op + 2.4], [':CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations', 'Net Cash Provided by (Used for) Operating Activities of Discontinued Operations', -2.4], [OP, 'Net Cash used for Operating Activities', op],
    [IN, 'Net Cash Used for Investing Activities', inv], [FI, 'Net Cash Provided by Financing Activities', fin], ...(fx === null ? [] : [[FX, 'Effect of Exchange Rate Changes', fx]]), [CH, 'Net Increase (Decrease) in Cash and Cash Equivalents and Restricted Cash', change]];
  assert.deepEqual([ask(BC(436.4, -173.6, -266.5, -2.6, -6.3)), ask(BC(429.2, -97.5, -313.2, 11.2, 29.7))], [[436.4, PROOF], [429.2, PROOF]], 'BC');
  // Centrus Energy, 2023 to 2025 (0001628280-26-007117): financing and the change in cash carry the same doubt.
  const LEU = (op, inv, fin, fx, change) => [[OP, 'Net cash used in operating activities', op], [IN, 'Cash Provided by (Used in) Investing Activity, Including Discontinued Operation', inv], [FI, 'Net cash used in financing activities', fin], [FX, 'Effect of Exchange Rate on Cash', fx], [CH, 'Decrease in cash, cash equivalents and restricted cash', change]];
  assert.deepEqual([ask(LEU(51, -19.7, 1224.9, -0.1, 1256.1)), ask(LEU(37, -4.1, 437.1, 0.2, 470.2)), ask(LEU(9.1, -1.6, 13.9, 0, 21.4))], [[51, PROOF], [37, PROOF], [9.1, PROOF]], 'LEU');
  // Comfort Systems, six months of 2026 and 2025 (0001104659-26-086258), in thousands; its third quarter is nine months less these six.
  const FIX = (op, inv, fin, change) => [[OP, 'Net cash used in operating activities', op], [IN, 'Net cash used in investing activities', inv], [FI, 'Net cash used in financing activities', fin], [CH, 'NET INCREASE (DECREASE) IN CASH AND CASH EQUIVALENTS', change]];
  assert.deepEqual([ask(FIX(1528254, -467464, -187894, 872896), 0.5), ask(FIX(164545, -182988, -199786, -218229), 0.5)], [[1528254, PROOF], [164545, PROOF]], 'FIX');
  assert.deepEqual(ask(BC(100, -20, 150, 0, 30)), [-100, PROOF], 'a true outflow printed without a minus');
  assert.equal(ask(BC(436.4, -173.6, -266.5, null, -6.3)), DIFFER, 'no currency row');
  assert.equal(ask(BC(436.4, -173.6, -266.5, -2.6, -9.9)), DIFFER, 'a restated cash row');
  assert.equal(ask(BC(0.1, -20, 50, 0, 30)), DIFFER, 'so small that both signs fit within rounding');
  assert.equal(ask([[OP, 'Net cash used in operating activities', 40], [IN, 'Net cash used in investing activities', 40], [FI, 'Net cash provided by financing activities', 70], [CH, 'Net increase in cash', 70]]), DIFFER, 'two rows in doubt, two combinations');
  assert.equal(ask(BC(436.4, -173.6, -266.5, -2.6, -6.3), 0.05, 440), 'printed-and-filed-figure-differ', 'the sum never settles another amount');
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
  assert.equal(rev([':Revenues', 'Total revenues', 17539], [':InterestExpenseOperating', 'Interest expense', -1748], [':RevenuesNetOfInterestExpense', 'Net revenues', 15690]), 'two-revenue-totals-on-the-statement', 'the interest row does not explain the difference');
  assert.equal(rev([':RevenueFromContractWithCustomerExcludingAssessedTax', 'Sales', 3404.9], [':ExciseAndSalesTaxes', 'Excise taxes', -478.4], [':RevenueFromContractWithCustomerIncludingAssessedTax', 'Net sales', 2900]), 'sales-before-and-after-excise-tax', 'the tax row does not explain the difference');
  assert.equal(rev([':Revenues', 'Net revenues', 6000], [':CostOfRevenue', 'Cost of sales', 1500], [':ExciseAndSalesTaxes', 'Excise taxes on products', 900]), 6000, 'MO prints excise tax as a cost');
});
// The rows below carry the printed names of the firm in brackets; the amounts are rounded.
const answer = (rows, sic = 0, tol = 0.5) => { const a = printedLines([statement('income', Y, [...rows, [':CostsAndExpenses', 'Total expenses', 1]], tol)], [], undefined, sic)('revenue', Y); return a.rows ? { value: Math.round(a.rows.reduce((s, r) => s + r.values[Y], 0) * 10) / 10, proof: a.proof, beside: (a.beside || []).map((b) => b.value) } : a.reason; };
test('revenue after excise tax, where both totals and the tax are printed and fit (rule 5)', () => {
  const after = (value, ...beside) => ({ value, proof: 'after-excise-tax', beside }), OUT = ':RevenueFromContractWithCustomerExcludingAssessedTax', IN = ':RevenueFromContractWithCustomerIncludingAssessedTax', TAX = ':ExciseAndSalesTaxes';
  assert.deepEqual(answer([[IN, 'Sales', 1301], [TAX, 'Excise taxes', 286], [OUT, 'Net sales', 1015]]), after(1015, 1301, 286), 'BF.B');
  assert.deepEqual(answer([[OUT, 'Sales', 3404.9], [TAX, 'Excise taxes', -478.4], [IN, 'Net sales', 2926.5]], 2082, 0.05), after(2926.5, 3404.9, -478.4), 'TAP-A files the two concepts the other way round');
  assert.deepEqual(answer([[IN, 'Sales', 2816.7], [TAX, 'Excise taxes', -183.7], [OUT, 'Net sales', 2633]], 2082, 0.05), after(2633, 2816.7, -183.7), 'STZ');
  assert.deepEqual(answer([[IN, 'Net revenue, before excise taxes', 83.9], [TAX, 'Excise taxes', -20.5], [OUT, 'Net revenue', 63.4]], 2833, 0.05), after(63.4, 83.9, -20.5), 'CRON');
});
test('revenue of banks, lenders and brokers after interest expense, of all other firms before it (rule 6)', () => {
  const RJF = [[':Revenues', 'Total revenues', 17539], [':InterestExpenseOperating', 'Interest expense', -1748], [':RevenuesNetOfInterestExpense', 'Net revenues', 15791]];
  assert.deepEqual(answer(RJF, 6211), { value: 15791, proof: 'after-interest-expense', beside: [17539, -1748] }, 'RJF');
  assert.deepEqual(answer(RJF, 7350), { value: 17539, proof: 'before-interest-expense', beside: [-1748, 15791] }, 'the same rows of a firm that lends nothing');
  assert.deepEqual(answer([['x:N', 'Net investment income', 908], ['x:F', 'Management and financial advice fees', 4283], [':Revenues', 'Total revenues', 5191], [':InterestExpenseDeposits', 'Banking and deposit interest expense', 74], [':RevenuesNetOfInterestExpense', 'Total net revenues', 5117]], 6282), { value: 5117, proof: 'after-interest-expense', beside: [5191, 74] }, 'AMP');
  const MS = (net) => [[':InvestmentBankingRevenue', 'Investment banking', 2361], ['x:R', 'Asset management', 14727], [':NoninterestIncome', 'Total non-interest revenues', 17088], [':InterestAndDividendIncomeOperating', 'Interest income', 16188], [':InterestExpenseOperating', 'Interest expense', 12938], [':InterestIncomeExpenseNet', 'Net interest', 3250], [':RevenuesNetOfInterestExpense', 'Net revenues', net]];
  assert.deepEqual([answer(MS(20338), 6211), answer(MS(20400), 6211)], [{ value: 20338, proof: 'after-interest-expense', beside: [12938] }, 'two-revenue-totals-on-the-statement'], 'MS prints no total before interest');
  const SNEX = [[':Revenues', 'Total revenues', 162443.3], [':CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization', 'Cost of sales of physical commodities', 156509.8], [':GrossProfit', 'Operating revenues', 5933.5], [':InterestExpenseOperating', 'Interest expense', 1930.9], ['x:C', 'Interest expense on corporate funding', 111.9], [':RevenuesNetOfInterestExpense', 'Net operating revenues', 2928.4]];
  assert.equal(answer(SNEX, 6200), 'two-revenue-totals-on-the-statement', 'SNEX: goods and fees stand between the totals as well');
  assert.equal(answer([[':Revenues', 'Total operating revenue', 351.2], [':InterestExpenseOperating', 'Interest expense', -42], [':ProvisionForLoanLossesExpensed', 'Provision for credit losses', -200], [':RevenuesNetOfInterestExpense', 'Net margin', 109.2]], 6141).value, 351.2, 'ATLC: a margin is no second revenue');
});
test('a total with other income: only the printed rows of operating revenue, and nothing when one of them is unclear (rule 7)', () => {
  const total = (value) => [':Revenues', 'Total revenues and other income', value], EQ = ':IncomeLossFromEquityMethodInvestments', rows = (value, ...beside) => ({ value, proof: 'operating-revenue-rows', beside });
  assert.deepEqual(answer([[':RevenueFromContractWithCustomerExcludingAssessedTax', 'Sales and other operating revenues', 65237], ['x:E', 'Income (loss) from equity affiliates', 2097], ['x:O', 'Other income (loss)', 464], total(67798)], 2911), rows(65237, 2097, 464), 'CVX');
  assert.deepEqual(answer([[':Revenues', 'Sales and other operating revenues', 19435], [EQ, 'Equity in earnings of affiliates', 448], ['x:G', 'Gain (loss) on dispositions', 54], ['x:O', 'Other income', 120], total(20057)], 1311), rows(19435, 448, 54, 120), 'COP');
  assert.deepEqual(answer([[':RevenueFromContractWithCustomerExcludingAssessedTax', 'Total Revenues from Contracts with Customers', 784.4], [':DerivativeGainLossOnDerivativeNet', 'Derivative fair value income', 58.1], [':OtherIncome', 'Other income', 0.3], total(842.8)], 1311, 0.05), rows(842.5, 0.3), 'RRC: hedging belongs to the sales');
  assert.deepEqual(answer([[':RevenueFromContractWithCustomerExcludingAssessedTax', 'Operating revenues', 872.2], ['x:I', 'Investment income (loss)', 4.1], total(876.3)], 1381, 0.05), rows(872.2, 4.1), 'NBR');
  assert.deepEqual(answer([[':RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenue', 96], ['x:P', 'Patent litigation settlement', 45], [':Revenues', 'Total net revenues and patent litigation settlement', 141]], 3670), rows(96, 45), 'VICR');
  const OPEN = 'total-includes-other-income', sales = [':RevenueFromContractWithCustomerExcludingAssessedTax', 'Net sales', 700];
  assert.equal(answer([sales, ['x:G', 'Gain on sale of assets and other operating income', 5], total(705)]), OPEN, 'MUR');
  assert.equal(answer([sales, ['x:O', 'Other operating income', 5], total(705)]), OPEN, 'SM');
  assert.equal(answer([sales, ['x:S', 'Service charges and other income', 20], [':Revenues', 'Total net sales and other income', 720]]), OPEN, 'DDS');
  assert.equal(answer([sales, ['x:G', 'Gain on sale of assets', 5], total(730)]), OPEN, 'EXE: a row is missing, they do not add up');
  const OXY = (label) => [[':Revenues', 'Net sales', 6567], ['x:I', 'Interest, dividends and other income', 171], ['x:G', label, 34], ['x:T', 'Total', 6772]];
  assert.deepEqual([answer(OXY('Gains on sales of assets and other, net'), 1311).value, answer(OXY('Midstream services'), 1311)], [6567, 'larger-total-on-the-statement'], 'OXY');
});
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
  assert.deepEqual(capex([':PaymentsToAcquireOtherProductiveAssets', 'Ground property and equipment, including technology', -978], ['x:Fleet', 'Flight equipment, including advance payments', -3000]), ['part-of-the-purchases', -3978], 'DAL');
  for (const [what, kind] of [['equity securities', null], ['limited partnerships', null], ['a joint venture', null], ['water systems', 'plant']]) assert.equal(investmentKind({ concept: 'x:Own', label: 'Capital investments in ' + what }), kind, what + ' (invented)');
  assert.deepEqual(capex([PPE, 'Purchases of property, plant and equipment', -100], ['x:Own', 'Capital investments in equity securities', -50]), [-100, -100], 'shares are no plant (invented)');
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
test('all periods of a firm keep one definition of revenue, and growth never crosses two', () => {
  const { officialStatements } = require('../lib/sec-official-statements.js'), IN = 'RevenueFromContractWithCustomerIncludingAssessedTax', OUT = 'RevenueFromContractWithCustomerExcludingAssessedTax', TAX = 'ExciseAndSalesTaxes';
  // Fiscal years 2023 to 2026, each filing with its year and the one before; amounts in millions, the tax is a tenth.
  const sales = { 2022: 900, 2023: 1000, 2024: 1100, 2025: 1200, 2026: 1300 }, both = (y) => [[IN, 'Sales', sales[y]], [TAX, 'Excise taxes', sales[y] / 10], [OUT, 'Net sales', sales[y] * 0.9]], gross = (y) => [[IN, 'Sales', sales[y]]], net = (y) => [[OUT, 'Net revenue', sales[y] * 0.9]];
  const years = (layouts) => {
    const gaap = {}, prints = {};
    for (const [year, rowsOf] of Object.entries(layouts)) {
      const accn = '0000000001-' + String(year).slice(2) + '-000001', rows = new Map();
      for (const y of [Number(year), year - 1]) for (const [c, label, v] of [...rowsOf(y), ['CostsAndExpenses', 'Total expenses', 10], ['NetIncomeLoss', 'Net income', 5]]) {
        ((gaap[c] ||= { units: { USD: [] } }).units.USD).push({ start: y + '-01-01', end: y + '-12-31', val: v * 1e6, accn, form: '10-K', filed: Number(year) + 1 + '-02-10' });
        (rows.get(c) || rows.set(c, { concept: 'us-gaap:' + c, label, values: {} }).get(c)).values[y + '12|12'] = v * 1e6;
      }
      prints[accn] = [{ kind: 'income', tol: 5e5, rows: [...rows.values()] }];
    }
    const o = officialStatements({ cik: 1, facts: { 'us-gaap': gaap } }, { asOf: '2027-12-19', prints });
    return { list: o.years.map((r) => r.revenue.value === null ? r.revenue.reason : r.revenue.value / 1e6), growth: o.derived.year?.revenueGrowth, newest: o.years[0].revenue };
  };
  const OTHER = 'printed-only-under-another-definition', all = years({ 2026: both, 2025: both, 2024: both });
  assert.deepEqual(all.list, [1170, 1080, 990, 900]);
  assert.deepEqual([all.newest.proof, all.newest.definition, all.newest.beside], ['after-excise-tax', 'after-excise-tax', [{ label: 'Sales', value: 1300e6 }, { label: 'Excise taxes', value: 130e6 }]]);
  assert.deepEqual(years({ 2026: both, 2024: gross }).list, [1170, 1080, OTHER, OTHER], 'an older filing that prints only the sales before tax');
  assert.deepEqual(years({ 2026: both, 2025: net, 2024: net }).list, [1170, 1080, 990, 900], 'another name with the same amount for the same year is the same figure');
  const turned = years({ 2026: (y) => (y === 2026 ? gross(y) : []), 2025: both });
  assert.deepEqual([turned.list.slice(0, 2), turned.growth.reason], [[1300, OTHER], 'year-ago:' + OTHER], 'the newest filing leads');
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
test('rare rows that only stand near a line are not that line (findash report check, 2026-12-22)', () => {
  const PPE = ':PaymentsToAcquirePropertyPlantAndEquipment', OTHER = ':PaymentsForProceedsFromOtherInvestingActivities', capex = (...rows) => own('cash', flow('investing', ...rows), 'capex');
  assert.equal(capex(['x:Own', 'Company-funded', -489607], [':PaymentsForProceedsFromRemovalCosts', 'Cost to retire utility plant, net of salvage', -3149]), 'not-on-statement', 'HTO');
  assert.equal(capex([':PaymentsForProceedsFromRemovalCosts', 'Utility plant, net of salvage', -3149]), 'not-on-statement', 'the tag alone says it');
  assert.equal(capex([PPE, 'Capital expenditures (excludes assets placed under finance lease)', -3824], [OTHER, 'Cost to retire property and other investing activities', -214]), -3824, 'CMS');
  assert.equal(capex([OTHER, 'Other, including capital expenditures', -24]), 'collective-row-other', 'BFH');
  assert.equal(capex([':PaymentsToAcquireOtherProductiveAssets', 'Renewals and replacements', -100], [':PaymentsForCapitalImprovements', 'Return on investment', -46]), -146, 'HST');
  assert.equal(capex(['x:Own', 'Reduction of cash from derecognition of property in receivership', -5], [':PaymentsForCapitalImprovements', 'Additions to building and improvements', -42]), -42, 'ESRT');
  assert.equal(capex([PPE, 'Utility business construction and acquisition expenditures', -342], [':PaymentsToAcquireOtherProductiveAssets', 'Other construction and acquisition expenditures', -72]), -414, 'LNT');
  assert.equal(capex([':PaymentsToAcquireOtherPropertyPlantAndEquipment', 'Other property and equipment', -162], [PPE, 'Total property and equipment additions', -696]), -696, 'ALK: the total stands for its parts');
  assert.equal(capex([PPE, 'Purchase of furniture, fixtures and equipment', -5], ['x:C', 'Contributions to Partnerships', -85]), -5, 'HLNE: partnerships are no ships');
  assert.equal(capex([PPE, 'Purchases of property and equipment', -12], [':PaymentsToAcquireFinanceReceivables', 'Issuance of secured revolving credit facility', -30]), -12, 'ENPH');
  assert.equal(capex([PPE, 'Purchases of fixed assets', -8], ['x:V', 'Deconsolidation of previously consolidated vehicles', -107]), -8, 'TPG');
  assert.equal(capex(['x:T', 'Purchases of tools, dies, and molds', -71], [':PaymentsToAcquireOtherPropertyPlantAndEquipment', 'Purchases of other property, plant, and equipment', -111]), -182, 'MAT');
  for (const label of ['Capital expenditures, including cost of removal', 'Capital expenditures, net of cost of removal']) assert.equal(capex([PPE, label, -100]), -100, label);
  assert.equal(capex([PPE, 'Capital expenditures', null]), 'printed-only-for-parts-of-the-firm', 'CMS 2024: 3,018 filed for ongoing capital expenditures, none for the firm');
  assert.equal(capex([PPE, 'Additions', null], [':PaymentsToAcquireProductiveAssets', 'Acquisition of gathering systems and facilities', -70]), 'printed-only-for-parts-of-the-firm', 'AM');
  assert.equal(capex([PPE, 'Purchases of equipment', -50], [':PaymentsToAcquireProductiveAssets', 'Acquisitions of property from third parties', null]), -50, 'an acquisition without an amount takes nothing away');
  assert.equal(capex([PPE, 'Plant construction and other property additions', null], ['x:P', 'Plant construction and other property additions (including nuclear fuel)', -2776]), -2776, 'D: the blank row is that of the subsidiary');
  assert.deepEqual(['Costs of retirement of property', 'Cost to remove utility plant'].map((l) => capex(['x:R', l, -5])), ['not-on-statement', 'not-on-statement']);
  const paid = (...rows) => own('cash', flow('financing', ...rows), 'dividendsPaid'), MINOR = ':PaymentsOfDividendsMinorityInterest';
  assert.equal(paid(['x:PaymentsOfOrdinaryDividendsCommonStockAndPreferredStock', 'Preferred dividends and distributions to stockholders', -2793], [MINOR, 'Distributions to limited partners', -439]), 'common-and-preferred-dividends-together', 'SPG');
  assert.equal(paid([MINOR, 'ACM Shanghai dividends', -7]), 'not-on-statement', 'ACMR');
  assert.equal(paid([MINOR, 'Payment of dividends', -287]), -287, 'HUBB files its own dividend under this tag');
  assert.equal(paid([':ProceedsFromPaymentsToMinorityShareholders', 'Distributions to limited partners in consolidated partnerships, net', -3], ['x:A', 'Dividends paid to common stockholders', -400]), -400, 'REG');
  assert.equal(paid([':PaymentsOfDividendsPreferredStockAndPreferenceStock', 'Dividends paid on CPS', -39]), 'not-on-statement', 'FLR');
  assert.equal(paid(['x:W', 'Tax withholding payments made on shares and dividends', -52]), 'not-on-statement', 'TEVA');
  for (const l of ['Distributions to BellRing Brands, Inc., net', 'Cash distributions to Legence Parent', 'Distributions to or on behalf of Symbotic Holdings LLC partners', 'Payment of dividend to former Parker shareholders', 'Preacquisition dividends paid to former TSYS shareholders',
    'Other payments and distributions', 'Capital contributions (distributions) to Hess associated with acquisitions', 'Distributions to limited liability company unit holders', 'Distributions to CSI Compressco public unitholders', 'Dividend to US Holding', 'Dividend from investment', 'Distributions from (to) Post Holdings, Inc., net', 'Distribution to MSG Entertainment', 'Distribution to related parties for the settlement of share-based awards']) assert.equal(paid(['x:P', l, -50]), 'not-on-statement', l);
  assert.equal(paid([':PaymentsToMinorityShareholders', 'Distributions', -4]), 'not-on-statement', 'filed as paid to other owners');
  assert.equal(paid(['x:L', 'Distributions to limited partners', -90], ['x:N', 'Purchases from noncontrolling shareholders', -1]), -90, 'a partnership');
  assert.equal(paid(['x:L', 'Distributions to limited partners', -90], ['x:N', 'Loans to shareholders', -1]), 'not-on-statement');
  assert.equal(paid(['x:C', 'Dividends paid to common stockholders/ Distributions to partners', -391], ['x:N', 'Loans to shareholders', -1]), -391, 'REG');
  assert.equal(paid(['x:C', 'Dividends to shareholders', -9]), -9);
  assert.equal(paid(['x:D', 'Dividends paid, including tax withholding', -90]), -90);
  const short = (...rows) => own('balance', [...rows, [':Assets', 'Total assets', 900], [':StockholdersEquity', 'Total equity', 40]], 'shortTermInvestments', D), now = [':AssetsCurrent', 'Total current assets', 500];
  assert.equal(short(now, [':MarketableSecuritiesNoncurrent', 'Marketable securities', 52]), 'printed-among-noncurrent-assets', 'FICO');
  assert.equal(short([':MarketableSecuritiesNoncurrent', 'Marketable securities', 52]), 'printed-among-noncurrent-assets', 'the tag alone says it');
  assert.equal(short(now, ['x:M', 'Marketable securities', 52]), 'printed-among-noncurrent-assets', 'the place alone says it');
  assert.equal(short([':ShortTermInvestments', 'Short-term investments', 52], now), 52);
  assert.equal(short([':ShortTermInvestments', 'Investment in Eton Pharmaceuticals', 7], now), 'label-names-another-line', 'HROW');
  assert.equal(short(now, [':CashAndCashEquivalentsAtCarryingValue', 'Cash', 9], ['x:M', 'Marketable securities', 52]), 52, 'the total printed above its parts');
  assert.equal(short([':EquitySecuritiesFvNiCurrentAndNoncurrent', 'Marketable securities', 52]), 52, 'ESS: a balance sheet without a current part');
  assert.equal(short(now, ['x:M', 'Short-term marketable securities', 52]), 52);
  assert.equal(short(now, [':MarketableSecuritiesCurrent', 'Marketable securities', 10]), 10, 'the tag says current');
  assert.equal(short([':ShortTermInvestments', 'Investment in convertible notes', 32], now), 32, 'ACEL');
  const debt = (...rows) => own('balance', [[':Assets', 'Total assets', 1000], [':LiabilitiesCurrent', 'Total current liabilities', 9], ...rows, [':StockholdersEquity', 'Total equity', 40]], 'longTermDebtNoncurrent', D), COSTS = [':DeferredFinanceCostsNet', 'Less: unamortized term loan deferred financing costs', -4];
  assert.deepEqual([debt(COSTS), debt(COSTS, [':SecuredDebt', 'Long-term debt, net', 179])], ['not-on-statement', 179], 'TH');
  assert.equal(debt(['x:D', 'Debt', 4305], ['x:C', 'Less unamortized debt issuance costs', 25], [':LongTermDebt', 'Debt less unamortized debt issuance costs', 4280]), 4280, 'GBDC: the total takes the costs up');
  assert.equal(debt(['x:L', 'Term loan', 500], ['x:C', 'Less: unamortized debt issuance costs', -5], ['x:S', 'Senior notes, net', 300]), 795, 'costs of a loan printed gross stay');
  assert.equal(debt([':OtherLiabilitiesNoncurrent', 'Total Liabilities, Other than Long-term Debt', 1454], [':LongTermDebtNoncurrent', 'Long-term debt', 2385]), 2385, 'OGS');
  assert.equal(short(now, [':MarketableSecuritiesCurrent', 'Marketable Securities, Current', 10]), 10, 'ANF: the data set prints the row at the end');
});
/** The five debt lines of a balance sheet: rows before and after the current total, amounts in millions. */
const debtLines = (now, later, more = []) => { const st = statement('balance', D, [[':Assets', 'Total assets', 100000], ...now, [':LiabilitiesCurrent', 'Total current liabilities', 9999], ...later, [':StockholdersEquity', 'Total equity', 40]], 0.05); st.rows.push(...more);
  const a = printedLines([st]); return Object.fromEntries(['longTermDebtCurrent', 'shortTermBorrowings', 'debtCurrent', 'longTermDebtNoncurrent', 'longTermDebtTotal'].map((l) => { const x = a(l, D); return [l, x.rows ? Math.round(x.rows.reduce((s, r) => s + r.values[D], 0) * 1000) / 1000 : x.reason]; })); };
test('debt: a part never stands for the whole', () => {
  const LTD = [':LongTermDebtNoncurrent', 'Long-term debt', 3965.6];
  assert.deepEqual(debtLines([[':LongTermDebtCurrent', 'Current maturities of long-term debt', 400], [':ShortTermBorrowings', 'Total short-term debt', 315]], [LTD]), { longTermDebtCurrent: 400, shortTermBorrowings: 315, debtCurrent: 715, longTermDebtNoncurrent: 3965.6, longTermDebtTotal: 4365.6 }, 'VMC: the total is not that of the row above');
  assert.equal(debtLines([[':LongTermDebtCurrent', 'Current maturities of long-term debt', 0.5], [':ShortTermBorrowings', 'Total short-term debt', 95]], [LTD]).debtCurrent, 95.5, 'VMC 2024: also where it is larger');
  assert.deepEqual(debtLines([[':OtherShortTermBorrowings', 'Other Short-term Debt', 1864], ['x:F', 'Fuel', 7], [':ShortTermBorrowings', 'Total Short-term Debt', 2614]], []).debtCurrent, 2614, 'a larger total of the same term stands for its rows');
  assert.equal(debtLines([[':LongTermDebtAndCapitalLeaseObligationsCurrent', 'Securities due within one year', 5701], [':ShortTermBorrowings', 'Notes payable', 1673]], [LTD]).debtCurrent, 7374, 'SO');
  assert.equal(debtLines([[':LongTermDebtCurrent', 'Less: current maturities', 25.5], [':ShortTermBorrowings', 'Short-term borrowing', 245.3]], []).longTermDebtCurrent, 25.5, 'CPK');
  assert.deepEqual(debtLines([[':LinesOfCreditCurrent', 'Asset-backed debt – current portion', 2016], [':ConvertibleDebtCurrent', 'Convertible senior notes – current portion', 59]], [[':LongTermLineOfCredit', 'ASSET-BACKED DEBT – Net of current portion', 348], [':ConvertibleDebtNoncurrent', 'CONVERTIBLE SENIOR NOTES – Net of current portion', 639]]), { longTermDebtCurrent: 2075, shortTermBorrowings: 'not-on-statement', debtCurrent: 2075, longTermDebtNoncurrent: 987, longTermDebtTotal: 3062 }, 'OPEN');
  assert.equal(debtLines([[':LongTermDebtCurrent', 'Current portion of long-term debt', 147], [':ShortTermBankLoansAndNotesPayable', 'Short-term borrowings—trade receivable securitization facility', 873]], []).debtCurrent, 1020, 'TDG');
  assert.equal(debtLines([['x:Coll', 'Obligations collateralized by finance receivables', 2064.1], [':LongTermDebtCurrent', 'Current maturities of long-term debt', 5.5]], []).debtCurrent, 2069.6, 'KAR');
  assert.equal(debtLines([], [LTD, ['x:LongTermDebtExcludingCurrentMaturitiesAssetBased', 'Asset-based long-term debt', 302]]).longTermDebtNoncurrent, 4267.6, 'WMG');
});
test('debt: names of loans that the first pattern passed over', () => {
  for (const label of ['Accounts receivable securitization', 'Other debts, non-current', 'Amounts due banks', 'Insurance premium financing payable', 'Term notes', 'Exchangeable notes', 'Notes due 2026, net', 'Subordinated capital notes', 'Warehouse funding facilities', 'Secured financing', 'Long-term debtrelated party', 'Notes', 'Notes issued by securitization trusts', 'Securitization facility', 'Advances from FHLB', 'Junior subordinated debentures (issued in connection with Trust Preferred Securities)', 'Non-recourse debt (secured by assets of $573 million)'])
    assert.equal(debtLines([], [['x:B', label, 80], [':LongTermDebtNoncurrent', 'Long-term debt', 20]]).longTermDebtNoncurrent, 100, label);
});
test('debt: where capital is printed first, the due part alone is not the long-term debt', () => {
  const cpk = (...more) => own('balance', [[':Assets', 'Total assets', 3737.8], [':StockholdersEquity', 'Total stockholders equity', 1499.1], ...more, [':CapitalizationLongtermDebtAndEquity', 'Total capitalization', 2748.7], [':LongTermDebtCurrent', 'Less: current maturities', 25.5], [':LiabilitiesCurrent', 'Total current liabilities', 459.8], [':LiabilitiesAndStockholdersEquity', 'Total', 3737.8]], 'longTermDebtTotal', D);
  assert.deepEqual([cpk(), cpk([':LongTermDebtNoncurrent', 'Long-term debt, net of current maturities', 1249.6])], ['only-the-due-part-on-statement', 1275.1], 'CPK');
  const mge = own('balance', [[':Assets', 'Total Assets', 3359.8], [':LongTermDebtCurrent', 'Long-term debt due within one year', 5.5], [':LiabilitiesCurrent', 'Total Current Liabilities', 188.2], [':StockholdersEquity', 'Common shareholders equity', 1481.5], [':LongTermDebtNoncurrent', 'Long-term debt', 877.9], [':CapitalizationLongtermDebtAndEquity', 'Total Capitalization', 2359.3], [':LiabilitiesAndStockholdersEquity', 'Total', 3359.8]], 'longTermDebtTotal', D);
  assert.equal(mge, 883.4, 'MGEE: long-term debt below the equity');
  assert.equal(debtLines([[':LongTermDebtCurrent', 'Current portion of debt', 418.4]], []).longTermDebtTotal, 418.4, 'LRN: everything is due within a year');
});
test('debt: a row filed as debt whose name does not say what it is empties the lines it can belong to', () => {
  const NOTES = [':ConvertibleLongTermNotesPayable', 'Convertible senior notes', 470.3];
  assert.deepEqual(debtLines([[':CommercialPaper', 'Commercial paper', 100]], [['x:LongTermDebtWithFullRecourseNoncurrent', 'Full recourse', 957], NOTES]), { longTermDebtCurrent: 'not-on-statement', shortTermBorrowings: 100, debtCurrent: 100, longTermDebtNoncurrent: 'debt-row-not-understood', longTermDebtTotal: 'debt-row-not-understood' }, 'a loan of the later section leaves the current lines');
  assert.equal(debtLines([], [['x:LongTermDebtWithFullRecourseNoncurrent', 'Full recourse', 0], NOTES]).longTermDebtNoncurrent, 470.3, 'a row of zero hides nothing');
  for (const [concept, label] of [[':LongTermDebtNoncurrent', 'Deferred royalty obligation'], [':LongTermNotesPayable', 'Payables related to Tax Receivable Agreement'], [':LiabilitiesOtherThanLongtermDebtNoncurrent', 'Total other'], [':OtherLongTermDebtNoncurrent', 'Other long-term liabilities'], [':LongTermDebtNoncurrent', 'TOTAL NONCURRENT LIABILITIES']])
    assert.equal(debtLines([], [NOTES, [concept, label, 50]]).longTermDebtNoncurrent, 470.3, label);
  assert.equal(debtLines([], [[':OtherBorrowings', 'Other', 30], NOTES, ['x:T', 'Total long-term debt', 500.3]]).longTermDebtNoncurrent, 500.3, 'a printed total takes the row up');
  assert.equal(debtLines([], [[':DebtInstrumentCarryingAmount', 'Principal amount', 180], ['x:D', 'Less: unamortized original issue discount', 2], [':LongTermDebt', 'Long-term debt, net', 178]]).longTermDebtNoncurrent, 178, 'TH');
  assert.deepEqual(['Current portion of long-term debt, net', 'Current portion of long-term debt'].map((l) => debtLines([[':LongTermDebtCurrent', l, 179.2], [':DebtInstrumentUnamortizedDiscount', 'Less: unamortized original issue discount', -1.8]], []).debtCurrent), [179.2, 'debt-row-not-understood'], 'TH: a discount counts only below a loan that is not net of it');
  assert.equal(debtLines([[':InterestPayableCurrent', 'Accrued interest on long-term debt', 60]], [NOTES]).longTermDebtNoncurrent, 470.3, 'MGM: interest printed apart');
  assert.equal(debtLines([['x:A', 'Accrued interest and notes payable', 60]], [NOTES]).debtCurrent, 'debt-together-with-other-payables');
});
test('debt: other things near a loan are none', () => {
  const LTD = [':LongTermDebtNoncurrent', 'Long-term debt', 12224];
  assert.equal(debtLines([], [[':FinanceLeaseLiabilityNoncurrent', 'Long-term financing obligations', 12759], LTD]).longTermDebtNoncurrent, 12224, 'CZR');
  assert.equal(debtLines([], [[':OtherLiabilitiesNoncurrent', 'Long-term obligations', 567], LTD]).longTermDebtNoncurrent, 12224, 'XOM');
  assert.equal(debtLines([[':OtherLiabilitiesCurrent', 'Current maturities of other long-term obligations', 14.7], [':DebtCurrent', 'Current maturities of debt', 22.7]], []).debtCurrent, 37.4, 'HNI');
  const undivided = (...rows) => own('balance', [[':Assets', 'Total assets', 100000], ...rows, [':Liabilities', 'Total liabilities', 9999], [':StockholdersEquity', 'Total equity', 40]], 'longTermDebtTotal', D);
  assert.equal(undivided(['x:S', 'Subordinated income incentive fees payable', 35], [':LongTermDebt', 'Debt', 7351]), 7351, 'FSK');
  assert.equal(undivided([':OtherSecuredFinancings', 'Other secured financings', 24], [':UnsecuredLongTermDebt', 'Unsecured long-term borrowings', 300]), 300, 'GS: secured financings are of any term');
});
test('debt: a page row printed only for a kind of debt empties the lines, the statement of a subsidiary does not', () => {
  const row = (concept, label, v, axis) => ({ concept, label, values: [v], member: !!axis, axis }), page = (axis, kind = 'balance') => fromPage({ unit: 1, columns: [D], rows: [row('us-gaap:SecuredLongTermDebt', 'Real estate loan-net', 14.4), row('us-gaap:LongTermNotesAndLoans', 'Term loan-net', 1873.8, axis), row('us-gaap:SecuredLongTermDebt', 'Real estate loan-net', 3, axis)] }, kind).rows.map((r) => [r.label, r.values[D]]);
  assert.deepEqual(page('us-gaap_CreditFacilityAxis'), [['Real estate loan-net', 14.4], ['Term loan-net', undefined]], 'RH');
  assert.deepEqual([page('dei_LegalEntityAxis'), page('us-gaap_CreditFacilityAxis', 'income')], [[['Real estate loan-net', 14.4]], [['Real estate loan-net', 14.4]]], 'D, PPL');
  assert.deepEqual([page('srt_ConsolidatedEntitiesAxis').length, page('us-gaap_CreditFacilityAxis', 'cash').length], [2, 2], 'ARES: debt of the consolidated funds; VLO: capital expenditures by segment');
  assert.equal(debtLines([], [[':SecuredLongTermDebt', 'Real estate loan-net', 14.4]], [{ concept: 'us-gaap:LongTermNotesAndLoans', label: 'Term loan-net', values: {} }]).longTermDebtNoncurrent, 'printed-only-for-parts-of-the-firm');
});
test('repurchases: shares of a subsidiary are not the firm\'s own', () => {
  const bought = (label) => own('cash', flow('financing', [':PaymentsForRepurchaseOfEquity', label, -7]), 'repurchases');
  assert.deepEqual(["Repurchase of ACM Shanghai's shares", "Repurchase shares of Brink's common stock", "Repurchase of the Company's shares"].map(bought), ['not-on-statement', -7, -7]);
});
test('debt: a printed total stands for exactly the rows above it that add up to it', () => {
  const T = 'Total current portion of long-term debt', DUE = [':LongTermDebtCurrent', 'Current portion of long-term debt', 100], OTHER = ['x:LongTermDebtLimitedRecourse', 'Limited recourse', 50];
  assert.equal(debtLines([DUE, OTHER, ['x:T', T, 150]], []).debtCurrent, 150, 'a row that is not understood is part of the total');
  assert.equal(debtLines([DUE, [':FinanceLeaseLiabilityCurrent', 'Finance lease liabilities', 20], ['x:T', T, 120]], []).debtCurrent, 100, 'leases are not');
  assert.equal(debtLines([DUE, OTHER, ['x:T', T, 150], ['x:A', 'Mortgage loans', 30], ['x:B', 'Term loans', 40], ['x:U', 'Total mortgage and term loans', 70]], []).debtCurrent, 220, 'two groups with a total each');
  assert.equal(debtLines([], [['x:LongTermDebtFullRecourse', 'Full recourse', 200], [':ConvertibleNotesPayable', 'Convertible notes', 100], [':LongTermDebt', 'Long-term debt', 300]]).longTermDebtNoncurrent, 300, 'a sum without the word total');
  assert.equal(debtLines([[':ShortTermBorrowings', 'Notes payable', 100], DUE], []).debtCurrent, 200, 'two loans of the same amount');
  assert.equal(debtLines([[':OtherLiabilitiesCurrent', 'Fuel', 60], [':ShortTermBorrowings', 'Notes payable', 40], [':LongTermDebtCurrent', 'Current maturities', 100]], []).debtCurrent, 140, 'a loan that happens to be the sum of other rows is none');
  assert.deepEqual([[70, 100], [170, 170]].map(([t]) => debtLines([DUE, ['x:T', T, t]], []).debtCurrent), ['debt-row-not-understood', 170], 'a total below its row is not understood, a larger one stands for it');
  assert.equal(debtLines([[':ShortTermBorrowings', 'Short-term borrowings', 500], DUE, ['x:T', T, 110]], []).debtCurrent, 610, 'only rows of the same term count for it');
  const undivided = (...rows) => own('balance', [[':Assets', 'Total assets', 100000], ...rows, [':Liabilities', 'Total liabilities', 9999], [':StockholdersEquity', 'Total equity', 40]], 'longTermDebtTotal', D);
  assert.equal(undivided([':CommercialPaper', 'Commercial paper', 50], [':LongTermDebt', 'Long-term debt', 300], ['x:T', 'Total debt', 350]), 300, 'a total with the short-term debt is not the long-term debt');
});
test('debt: what is no debt although its name or tag stands near it', () => {
  const LTD = [':UnsecuredLongTermDebt', 'Long-term debt', 3425.1];
  assert.equal(debtLines([['x:M', 'Performance bonds and guaranty fund contributions', 155179.7]], [LTD]).debtCurrent, 'not-on-statement', 'CME');
  assert.equal(debtLines([[':ServicingLiabilityCurrent', 'Payables to loan owners', 719.4]], [LTD]).debtCurrent, 'not-on-statement', 'FIGR');
  assert.equal(debtLines([[':LongTermDebtCurrent', 'Current portion of long-term debt', 1.517], ['x:M', 'Clearing house performance bonds and guarantee funds', 92.562]], [LTD]).debtCurrent, 1.517, 'MIAX');
  assert.deepEqual(debtLines([], [[':OperatingLeaseLiabilityNoncurrent', 'Operating lease liabilities, net of current portion', 429.269], [':FinanceLeaseLiabilityNoncurrent', 'Finance lease liabilities, net of current portion', 9.697], ['x:L', 'Total long-term obligations', 438.966]]).longTermDebtTotal, 'debt-together-with-leases', 'WSO');
  assert.equal(debtLines([], [[':OperatingLeaseLiabilityNoncurrent', 'Operating lease liabilities', 429], [':FinanceLeaseLiabilityNoncurrent', 'Finance lease liabilities', 9], ['x:L', 'Total long-term obligations', 438], [':LongTermDebt', 'Term loan', 100]]).longTermDebtTotal, 100, 'a loan of its own beside the leases');
  assert.equal(debtLines([[':OtherSecuredFinancings', 'Securitization obligations', 184]], [LTD]).debtCurrent, 184, 'COMP');
  assert.equal(debtLines([], [LTD, [':ServicingLiability', 'Senior obligations of consolidated securitization vehicles, at fair value', 1003.9]]).longTermDebtTotal, 'debt-row-not-understood', 'SLG');
});
test('debt: where capital is printed first, the place decides what is current', () => {
  const lines = (more, now, late) => Object.fromEntries(['shortTermBorrowings', 'debtCurrent', 'longTermDebtNoncurrent', 'longTermDebtTotal'].map((l) => [l, own('balance', [[':Assets', 'Total assets', 90000], [':StockholdersEquity', 'Total equity', 1142.957], ...more, ...now, [':LiabilitiesCurrent', 'Total current liabilities', now.reduce((a, r) => a + r[2], 0)], ...late, [':LiabilitiesAndStockholdersEquity', 'Total', 90000]], l, D)]));
  assert.deepEqual(lines([[':LongTermDebtNoncurrent', 'Long-term debt', 717]], [[':OtherNotesPayableCurrent', 'Long-term debt - current', 73], [':AccountsPayableCurrent', 'Accounts payable', 85]], [[':NotesPayableToBankNoncurrent', 'Notes payable to banks', 115]]), { shortTermBorrowings: 'not-on-statement', debtCurrent: 73, longTermDebtNoncurrent: 832, longTermDebtTotal: 905 }, 'AWR');
  assert.deepEqual(lines([[':LongTermDebtNoncurrent', 'Long-term debt, excluding current portion', 8030]], [[':LongTermDebtCurrent', 'Current portion of long-term debt', 530], ['x:L', 'Loans payable', 139], [':AccountsPayableCurrent', 'Accounts payable', 225]], []), { shortTermBorrowings: 139, debtCurrent: 669, longTermDebtNoncurrent: 8030, longTermDebtTotal: 8560 }, 'WTRG');
  assert.deepEqual(lines([[':LongTermDebtNoncurrent', 'Long-term debt', 3567]], [[':ShortTermBorrowings', 'Notes payable to banks', 0], [':LongTermDebtCurrent', 'Current portion of long-term debt', 0], [':AccountsPayableCurrent', 'Accounts payable', 504]], []), { shortTermBorrowings: 0, debtCurrent: 0, longTermDebtNoncurrent: 3567, longTermDebtTotal: 3567 }, 'NFG');
  assert.equal(lines([[':LongTermDebt', 'Long-term debt', 3567]], [[':LongTermDebtCurrent', 'Current portion of long-term debt', 504]], []).debtCurrent, 504, 'the loan above the current rows');
  assert.equal(lines([[':LongTermDebtNoncurrent', 'Long-term debt', 0]], [[':LongTermDebtCurrent', 'Current portion of long-term debt', 504]], []).longTermDebtNoncurrent, 0, 'no long-term debt left');
  assert.equal(lines([[':LongTermDebtNoncurrent', 'Long-term debt', 700]], [['x:L', 'Loans payable', 139], [':LongTermDebtCurrent', 'Current portion of long-term debt', 530]], []).shortTermBorrowings, 139, 'a loan printed before the first row that says current');
});
test('debt: a row that cannot be read empties only the lines it can belong to', () => {
  const NOW1 = [':ShortTermBorrowings', 'Short-term borrowings', 77], DUE = [':LongTermDebtCurrent', 'Current portion of long-term debt', 921.7], LTD = [':LongTermDebtNoncurrent', 'Long-term debt, net', 856.2], P = 'printed-only-for-parts-of-the-firm', U = 'debt-row-not-understood';
  const part = (concept, label, parts = [D]) => ({ concept: 'us-gaap:' + concept, label, values: {}, parts });
  assert.deepEqual(debtLines([NOW1, DUE], [], [part('LongTermDebtAndCapitalLeaseObligations', 'Long-term debt')]), { longTermDebtCurrent: 921.7, shortTermBorrowings: 77, debtCurrent: 998.7, longTermDebtNoncurrent: P, longTermDebtTotal: P }, 'APD');
  assert.deepEqual(debtLines([], [LTD], [part('LongTermDebtCurrent', 'Debt, current')]), { longTermDebtCurrent: P, shortTermBorrowings: 'not-on-statement', debtCurrent: P, longTermDebtNoncurrent: 856.2, longTermDebtTotal: P }, 'FIGR');
  assert.deepEqual(debtLines([DUE, [':OtherShortTermBorrowings', 'Short-term financial obligations', 52.7]], [LTD]), { longTermDebtCurrent: 921.7, shortTermBorrowings: U, debtCurrent: U, longTermDebtNoncurrent: 856.2, longTermDebtTotal: 1777.9 }, 'THO');
  assert.equal(debtLines([], [LTD], [part('DebtCurrent', 'Current debt - related party', ['202412|0'])]).longTermDebtTotal, 856.2, 'EROK: the parts carry an amount only in the year before');
  assert.equal(debtLines([NOW1], [LTD], [part('SecuredDebt', 'Loans')]).debtCurrent, P, 'a name that does not say the term empties all of them');
  const whole = own('balance', [[':Assets', 'Total assets', 1000], NOW1, [':LiabilitiesCurrent', 'Total current liabilities', 77], [':StockholdersEquity', 'Total equity', 40]], 'debtCurrent', D);
  assert.equal(whole, 77);
  const st = statement('balance', D, [[':Assets', 'Total assets', 1000], NOW1, [':LiabilitiesCurrent', 'Total current liabilities', 77], [':StockholdersEquity', 'Total equity', 40]], 0.05); st.rows.push(part('SecuredDebt', 'Loans'));
  assert.deepEqual(['debtCurrent', 'longTermDebtNoncurrent'].map((l) => printedLines([st])(l, D).reason), [null, P], 'the current rows add up to their total, so none is missing there');
  const early = (...before) => { const x = statement('balance', D, [[':Assets', 'Total assets', 1000], ...before, NOW1, [':LiabilitiesCurrent', 'Total current liabilities', 77], [':StockholdersEquity', 'Total equity', 40]], 0.05); x.rows.push(part('DebtCurrent', 'Current debt of the finance arm')); return printedLines([x])('debtCurrent', D).reason; };
  assert.deepEqual([early(), early(['x:Z', 'Customer funds', 5])], [null, P], 'a further amount above the rows of the sum');
  assert.equal(debtLines([[':LongTermDebtCurrent', 'Current portion of long-term debt, net', 179.743]], [[':DebtInstrumentUnamortizedDiscount', 'Less: unamortized original issue discount', -1.33]]).longTermDebtTotal, 179.743, 'TH, September 2024: the total of the current liabilities stands between');
  const ora = statement('balance', D, [[':Assets', 'Total assets', 1000], [':LongTermDebtCurrentAbstract', 'Current portion of long-term debt:', null], ['x:CurrentPortionOfLongTermDebtWithFullRecourse', 'Full recourse', 215.4], [':LiabilitiesCurrent', 'Total current liabilities', 500], [':LiabilitiesNoncurrentAbstract', 'Long-term debt, net of current portion:', null], ['x:LongTermDebtWithFullRecourse', 'Full recourse', 841.2], [':StockholdersEquity', 'Total equity', 40]], 0.05);
  assert.deepEqual(['longTermDebtCurrent', 'longTermDebtNoncurrent'].map((l) => printedLines([ora])(l, D).rows?.[0].values[D]), [215.4, 841.2], 'ORA: the heading says what the row is');
  assert.equal(own('balance', [[':Assets', 'Total assets', 1000], [':ShortTermBorrowings', 'Short-term financing', 15], [':Liabilities', 'Total liabilities', 800], [':StockholdersEquity', 'Total equity', 40]], 'shortTermBorrowings', D), 'balance-sheet-without-a-current-part', 'PIPR');
});
test('purchases: a payment that is not understood is named, a part of the firm is not the firm', () => {
  const inv = (line, ...rows) => own('cash', flow('investing', ...rows), line), PPE = [':PaymentsToAcquirePropertyPlantAndEquipment', 'Purchases of property and equipment', -36.6];
  assert.equal(inv('investment', PPE, ['x:H', 'Hangar expansion activity, net', -28.8]), 'row-sets-receipts-off', 'AIR: what came in is not printed');
  assert.equal(inv('investment', PPE, ['x:S', 'Payments for the costs of solar energy systems', -1992.9]), -2029.5, 'RUN');
  assert.equal(inv('investment', PPE, ['x:M', 'Milestone and final payments to renewable generation asset developers', -1098.7]), 'investment-row-not-understood', 'NI');
  assert.equal(inv('capex', PPE, ['x:M', 'Milestone and final payments to renewable generation asset developers', -1098.7]), -36.6);
  assert.equal(inv('investment', PPE, ['x:M', 'Settlement of milestones', 1098.7]), -36.6, 'money that came in');
  for (const label of ['Purchases', 'Other investing activities, net', 'Change in other assets', 'Purchases of FHLB stock', 'Cost of removal', 'Purchase of crypto assets', 'Limited partnerships', 'Net cash provided by (used in) operating activities', 'Cross-currency swap terminations', 'Payment of contingent consideration', 'Purchase of Bricata Inc.', 'Deconsolidation of Helix cash', 'Purchases of term deposits']) assert.equal(inv('investment', PPE, ['x:O', label, -5]), -36.6, label);
  assert.equal(inv('investment', PPE, ['x:O', 'Acquisition of West Riverside', -5]), 'acquisition-content-unclear');
  for (const label of ['Nuclear fuel expenditures', 'Purchase of priority review voucher', 'Deposits for future sites']) assert.equal(inv('investment', PPE, ['x:O', label, -5]), 'investment-row-not-understood', label);
  assert.equal(inv('capex', ['x:D', 'Capital expenditures - development and redevelopment', -49.3], ['x:P', 'Capital expenditures - other', -33.6]), 'part-of-the-purchases', 'FRT');
  const NEE = [['x:F', 'Capital expenditures of FPL', -8719], ['x:N', 'Independent power and other investments of NEER', -15332], ['x:O', 'Other capital expenditures', -2]];
  assert.deepEqual(['capex', 'investment'].map((l) => inv(l, ...NEE)), ['part-of-the-purchases', 'investment-row-cannot-be-split'], 'NEE');
  const page = (parts, ...rows) => { const st = statement('cash', Y, flow('investing', ...rows), 0.5); st.rows.push({ concept: 'us-gaap:PaymentsToAcquireProductiveAssets', label: 'Capital expenditures', values: {}, parts }); return printedLines([st])('capex', Y); };
  assert.equal(page([Y]).reason, 'printed-only-for-parts-of-the-firm', 'VLO, FCX: read from a page');
  assert.equal(page(['202412|12']).reason, 'not-on-statement', 'only in the year before');
  assert.equal(page([Y], PPE).rows.length, 1);
});
test('short-term investments: two printed rows are one line', () => {
  const st = (...rows) => own('balance', [[':CashAndCashEquivalentsAtCarryingValue', 'Cash', 9], ...rows, [':AssetsCurrent', 'Total current assets', rows.reduce((a, r) => a + (/^total/i.test(r[1]) ? 0 : r[2]), 9)], ['x:L', 'Long-term marketable securities', 187], [':Assets', 'Total assets', 9000], [':StockholdersEquity', 'Total equity', 40]], 'shortTermInvestments', D);
  assert.equal(st([':DepositsAssetsCurrent', 'Short-term time deposits', 370], [':ShortTermInvestments', 'Short-term investments', 67]), 437, 'ACMR');
  assert.equal(st([':OtherShortTermInvestments', 'Short-term investments', 750], [':AvailableForSaleSecuritiesDebtSecuritiesCurrent', 'Marketable securities', 91]), 841, 'SYK');
  assert.equal(st([':ShortTermInvestments', 'Short-term investments', 333.2], [':MarketableSecurities', 'Marketable securities', 198.3]), 531.5, 'AXON');
  assert.equal(st([':MarketableSecuritiesCurrent', 'Marketable securities', 681.2], [':DepositsAssetsCurrent', 'Short-term deposits', 37.3]), 718.5, 'VRNS');
  assert.equal(st([':ShortTermInvestments', 'Short-term investments', 60], ['x:M', 'Marketable securities', 40], [':MarketableSecuritiesCurrent', 'Total short-term investments', 100]), 100, 'a total is not added to its parts');
  assert.equal(st([':MarketableSecuritiesCurrent', 'Marketable securities', 60], ['x:R', 'Restricted short-term deposits', 40]), 60);
  assert.equal(st([':ShortTermInvestments', 'Short-term investments', 40], [':DepositsAssetsCurrent', 'Registry deposits', 37.3]), 40, 'GDDY');
});
const BOTH = 'short-term-and-long-term-debt-in-one-row', NONE = 'not-on-statement';
/** Current rows alone: [maturities, short-term borrowings, current debt, total] beside long-term debt of 1,000. */
const dueNow = (...now) => { const d = debtLines(now, [[':LongTermDebtNoncurrent', 'Long-term debt', 1000]]); return [d.longTermDebtCurrent, d.shortTermBorrowings, d.debtCurrent, d.longTermDebtTotal]; };
test('debt: trade payables and notes in one row are not the debt', () => {
  const P = 'debt-together-with-other-payables';
  assert.deepEqual(dueNow([':AccountsPayableCurrent', 'Accounts and notes payable', 6959]), Array(4).fill(P), 'FDX, September 2026');
  assert.deepEqual(dueNow([':AccountsPayableCurrent', 'Notes and accounts payable', 6959]), Array(4).fill(P));
  assert.deepEqual(dueNow([':AccountsPayableAndAccruedLiabilitiesCurrent', 'Accounts payable, vehicle floor plan payable and accrued liabilities', 691.474]), Array(4).fill(P), 'GHC');
});
test('debt: convertible notes that fall due are maturities, whatever the row calls them', () => {
  for (const [concept, label, v, who] of [[':ConvertibleDebtCurrent', 'Convertible senior notes, net—current', 997.593, 'TDOC'], [':ConvertibleDebtCurrent', 'Short-term convertible senior notes', 1930, 'PANW'], [':ConvertibleDebtCurrent', 'Convertible debt', 361.529, 'ALNY'], [':SeniorNotesCurrent', 'Senior Notes, net', 416, 'SM'], ['x:N', 'Convertible senior notes, net', 5, 'an own concept']])
    assert.deepEqual(dueNow([concept, label, v]), [v, NONE, v, Math.round((1000 + v) * 1000) / 1000], who);
  const parts = statement('balance', D, [[':Assets', 'Total assets', 9000], [':LiabilitiesCurrent', 'Total current liabilities', 2000], [':LongTermDebtNoncurrent', 'Long-term debt', 1000], [':Liabilities', 'Total liabilities', 4000]], 0.0005);
  parts.rows.splice(1, 0, { concept: 'x:N', label: 'Short-term convertible notes', values: {} });
  assert.equal(printedLines([parts])('longTermDebtCurrent', D).reason, 'printed-only-for-parts-of-the-firm', 'a row of the parts empties the line it belongs to');
});
test('debt: a row called short-term but filed as due long-term debt can hold both', () => {
  // The debt notes show commercial paper and one-year loans inside (Intercontinental Exchange, BeOne) or only maturities (Booking): the statement does not tell them apart.
  for (const [label, v, who] of [['Short-term debt', 2959, 'ICE, September 2026: 962 commercial paper, 1,997 notes'], ['Short-term debt', 248.861, 'ONC'], ['Short-term borrowings', 70, 'AXSM']])
    assert.deepEqual(dueNow([':LongTermDebtCurrent', label, v]), [BOTH, BOTH, v, BOTH], who);
  assert.deepEqual(dueNow([':LongTermDebtCurrent', 'Current portion of long-term debt', 40], [':LongTermDebtCurrent', 'Short-term debt', 7]), [40, 7, 47, 1040], 'the maturities have a row of their own');
  assert.deepEqual(dueNow([':LongTermDebtCurrent', 'Short-term debt', 0]), [NONE, 0, 0, 1000], 'nothing of either');
});
test('debt: a current row without a term holds both where the filing moves commercial paper that has no row of its own', () => {
  const read = (label, flow, ...more) => { const f = printedLines([statement('cash', '202609|3', [[':NetCashProvidedByUsedInOperatingActivities', 'Net cash from operations', 5], ...flow]), statement('balance', D, [[':Assets', 'Total assets', 100000], [':LongTermDebtCurrent', label, 597], ...more, [':LiabilitiesCurrent', 'Total current liabilities', 9999], [':LongTermDebtNoncurrent', 'Long-term debt', 1960], [':StockholdersEquity', 'Total equity', 40]], 0.05)]); return ['longTermDebtCurrent', 'debtCurrent', 'longTermDebtTotal'].map((l) => { const a = f(l, D); return a.rows ? a.rows.reduce((t, r) => t + r.values[D], 0) : a.reason; }); };
  const CP = ['x:P', 'Proceeds from/(Repayments of) commercial paper, net', 200];
  assert.deepEqual(read('Current debt', [CP]), [BOTH, 597, BOTH], 'TPR, September 2026: 200 commercial paper, 397 notes');
  assert.deepEqual(read('Debt payable within one-year', [['x:S', 'Short-term borrowing (repayment) less than 90 days, net', 164]]), [BOTH, 597, BOTH], 'CL');
  assert.deepEqual(read('Current debt', [CP], [':CommercialPaper', 'Commercial paper notes', 340]), [597, 937, 2557], 'ADI: the paper has its own row');
  assert.deepEqual(read('Current portion of long-term debt', [CP]), [597, 597, 2557], 'the name says it');
  assert.deepEqual([read('Current debt', [['x:P', 'Purchases of commercial paper', -9], ['x:P', 'Repayments of commercial paper', 0]]), read('Current debt', [])], Array(2).fill([597, 597, 2557]), 'paper that the firm buys, or none');
});
test('debt: a floor plan payable is a borrowing, with or without the word notes', () => {
  assert.deepEqual(dueNow(['x:VehicleFloorplanPayable', 'Vehicle floorplan payable', 4019.4], [':AccountsPayableCurrent', 'Accounts payable', 349.2], [':CommercialPaper', 'Commercial paper', 555]), [NONE, 4574.4, 4574.4, 1000], 'AN');
  assert.deepEqual(dueNow(['x:T', 'Floor plan payables - trade', 359.32], ['x:N', 'Floor plan payables - non-trade', 371.234], [':LongTermDebtCurrent', 'Current maturities of long-term debt', 1.235]), [1.235, 730.554, 731.789, 1001.235], 'CTOS');
  assert.deepEqual([dueNow(['x:F', 'Floor plan payable', 96.304])[1], dueNow(['x:A', 'Accounts payable—floor plan', 139.227])[1], dueNow(['x:O', 'Floor plan obligations', 5.001])[1]], [96.304, 139.227, 5.001], 'SKY, PLUS, PLOW');
});
test('debt: a current row that does not say of which term it is fills the current debt alone', () => {
  assert.deepEqual(dueNow(['x:RecourseDebtCurrent', 'Recourse debt, current', 9183], ['x:NonRecourseDebtCurrent', 'Non-recourse debt, current', 1389]), [BOTH, BOTH, 10572, BOTH], 'CRWV');
  for (const [concept, label, who] of [[':NotesPayableCurrent', 'Notes payable and other borrowings, current', 'ORCL'], [':DebtCurrent', 'Debt', 'ADBE'], [':DebtCurrent', 'Notes and loans payable', 'XOM'], [':LinesOfCreditCurrent', 'Term loan, net, current', 'DBX'], [':LongTermDebtAndCapitalLeaseObligationsCurrent', 'Short-term debt', 'BWA']]) assert.deepEqual(dueNow([concept, label, 9924]), [BOTH, BOTH, 9924, BOTH], who);
  for (const [concept, label, who] of [[':ShortTermBorrowings', 'Loans and notes payable', 'JNJ'], [':LinesOfCreditCurrent', 'Asset-based loan', 'FTK'], [':OtherNotesPayableCurrent', 'Revolving credit facility', 'the name says it']]) assert.deepEqual(dueNow([concept, label, 70]), [NONE, 70, 70, 1000], who);
  const DUE = [':LongTermDebtCurrent', 'Current maturities of long-term debt', 40];
  assert.deepEqual(dueNow([':NotesPayableCurrent', 'Notes payable', 392], DUE), [40, 392, 432, 1040], 'ED: with the maturities in a row of their own the other row is short-term');
  assert.deepEqual(dueNow([':DebtCurrent', 'Debt', 0]), [NONE, 0, 0, 1000], 'a row of zero hides nothing');
  assert.deepEqual(dueNow([':DebtCurrent', 'Current debt', 6.1], ['x:C', 'Convertible senior notes (Predecessor)', 2]), [BOTH, BOTH, 8.1, BOTH], 'LEU: the maturities of one kind of notes leave the rest open');
  assert.deepEqual(dueNow([':DebtCurrent', 'Short-term debt', 60], DUE), [40, 60, 100, 1040]);
});
test('debt: a row that the data prints behind the last total is read where its amount is missing', () => {
  const sheet = (v, concept = ':ShortTermBorrowings', label = 'Short-term borrowings') => statement('balance', D, [[':Assets', 'Total assets', 3996.1], [':AccountsPayableCurrent', 'Accounts payable', 209.5], [':AccruedLiabilitiesCurrent', 'Accrued liabilities', 336.1], [':AccruedIncomeTaxesCurrent', 'U.S. and foreign taxes on income', 5.8], [':LiabilitiesCurrent', 'Total current liabilities', 568.3],
    [':LongTermDebtNoncurrent', 'Long-term debt, net', 911.6], [':OtherLiabilitiesNoncurrent', 'Other liabilities', 247.7], [':Liabilities', 'Total liabilities', 1727.6], [':StockholdersEquity', 'Total equity', 2268.5], [':LiabilitiesAndStockholdersEquity', 'Total liabilities and equity', 3996.1], [concept, label, v]], 0.05);
  const get = (st) => ['shortTermBorrowings', 'debtCurrent', 'longTermDebtTotal'].map((l) => { const a = printedLines([st])(l, D); return a.rows ? a.rows.reduce((s, r) => s + r.values[D], 0) : a.reason; });
  assert.deepEqual([get(sheet(16.9)), get(sheet(25))], [[16.9, 16.9, 911.6], [NONE, NONE, 911.6]], 'CR: 209.5 + 336.1 + 5.8 + 16.9 = 568.3; another amount is a note');
});
test('debt: the technical row that names where a figure stands is no part of the firm', () => {
  const st = statement('balance', D, [[':Assets', 'Total assets', 758.748], [':NotesPayableCurrent', 'Notes payable to related parties, current portion', 54.826], [':LiabilitiesCurrent', 'Total current liabilities', 198.297], [':LongTermNotesPayable', 'Notes payable to related parties, less current portion', 232.887], [':Liabilities', 'Total liabilities', 619.681], [':StockholdersEquity', 'Total equity', 40]], 0.0005);
  st.rows.splice(4, 0, { concept: 'us-gaap:NotesPayableNoncurrentRelatedPartyTypeExtensibleEnumeration', label: 'Notes Payable, Noncurrent, Related Party [Extensible Enumeration]', values: {} });
  assert.deepEqual(['longTermDebtNoncurrent', 'longTermDebtTotal'].map((l) => printedLines([st])(l, D).rows?.length), [1, 2], 'Andersen Group, September 2026');
});
test('purchases: what the names of the rows say was bought', () => {
  const is = (want, ...rows) => { for (const [label, concept = 'x:Own'] of rows) assert.equal(investmentKind({ concept: concept.replace(/^:/, 'us-gaap:'), label }), want, label); };
  is('plant', ['Deposits and prepayment for equipment', ':PaymentsForProceedsFromOtherDeposits'], ['Prepayment for property'], ['Airport construction projects, net of reimbursements', ':PaymentsForConstructionInProcess'], ['Invested in capital projects, net of insurance recoveries', ':PaymentsToAcquireProductiveAssets'], ['Invested in capital projects, net of insurance recoveries'],
    ['Additions to property and equipment, net of $35, $46 and $32, respectively, of non-cash capital expenditures', PPE], ['Investments in land and construction in progress', ':PaymentsToAcquireLand'], ['Investments in building improvements'], ['Capital investments in major maintenance of energy assets'], ['Investment in infrastructure development'],
    ['Expenditures for property, plant and equipment and intangible assets, net of assets under operating lease and assets sold under buy-back commitments'], ['Acquisition of property and equipment and capitalized software to be sold', PPE], ['Utility Plant Expenditures, Including AFUDC of $154 in 2025, $74 in 2024', ':ProceedsFromDivestitureOfBusinessesNetOfCashDivested'],
    ['Capitalized interest', ':InterestPaidCapitalized'], ['Capitalized interest paid', ':PaymentsForProceedsFromOtherInvestingActivities'], ['Acquisition of Water Systems', ':PaymentsToAcquireWaterSystems'], ['Acreage purchases']);
  is('intangible', ['Acquisition of capitalized software to be sold', ':PaymentsToAcquireSoftware'], ['Investments in technology', ':PaymentsToAcquireIntangibleAssets'], ['Investment in patent and trademark assets', ':PaymentsToAcquireIntangibleAssets'], ['Costs incurred for purchase of information technology applications, net of refunds'],
    ['Advance payment on intangible assets', ':PaymentsToAcquireOtherInvestments'], ['Purchase of distribution rights'], ['Purchase of product rights']);
  is('collective', ['Payments for product rights and other, net', ':PaymentsForProceedsFromOtherInvestingActivities'], ['Acquisition of intangible assets and other', 'lvs:PaymentsToAcquireIntangibleAssetsAndOther']);
  is('acquisition', ['Asset acquisition, net of cash acquired'], ['Purchase of Cobalt Technology Inc., net of cash acquired'], ['Acquisition of midstream assets', ':PaymentsToAcquireBusinessesNetOfCashAcquired']);
  is('deposit', ['Escrow deposits for potential acquisitions of real estate', ':PaymentsForDepositsOnRealEstateAcquisitions'], ['Deposits for property acquisitions'], ['Change in escrow deposits for purchase of single-family properties'], ['Refund of deposits for properties under purchase contract']);
  is('mixed', ['Escrow (funding) release associated with acquisitions', ':PaymentsForProceedsFromDepositsOnRealEstateAcquisitions']);
  is(null, ['Deposits received associated with the sale of real estate assets', ':ProceedsFromDepositsOnRealEstateSales'], ['Deposit for acquisition of a business', ':PaymentsToAcquireBusinessesGross']);
  is('vehicles', ['Investment in vehicles'], ['Purchases of property and revenue earning equipment'], ['Purchases of leased vehicles, net'], ['Purchases of operating lease assets']);
  is('unsplit', ['Investment in real estate assets and capital expenditures']);
  is('building', ['Purchases of equipment, furniture and fixtures and improvements to real estate']);
  is('fleet', ['Purchase of rental equipment, property and other equipment'], ['Pre-delivery deposits for flight equipment, net of refunds'], ['Expenditures for assets under operating leases and assets sold under buy-back commitments'], ['Cost of equipment on operating leases acquired'], ['Expenditures for equipment leased to others'], ['Purchases of rental product'], ['Purchases of leased-in assets'],
    ['Capital expenditures, net of flight equipment purchase deposit returns'], ['Aircraft deposits applied towards acquired aircraft'], ['Purchases of property, equipment and operating lease equipment'], ['Payments for property and equipment, including payments for lease buyouts'], ['Subscriber system asset expenditures'], ['Deposits for acquisition of leasing equipment']);
  is('building', ['Development of real estate investments and other assets, net of reimbursements (including capitalized interest of $1,148 in 2026)'], ['Capital expenditures – leasing, net of sold lease fleet railcars owned one year or less', ':PaymentsToAcquireEquipmentOnLease'], ['Improvements to operating real estate'], ['Development, redevelopment, expansion and renovation of properties'], ['Cash paid for development activity'],
    ['Development acquisitions of and additions to real estate under development'], ['Investments in renovations of existing real estate'], ['Investment in property under development including capitalized interest of $5,271, $3,871, and $1,469 in 2025, 2024 and 2023'], ['Expenditures for development and redevelopment properties and undeveloped land'], ['Capital expenditures - non-real estate assets'], ['Improvements to investments in real estate']);
  is('bought', ['Real estate acquisitions, net', ':PaymentsToAcquireCommercialRealEstate'], ['Real estate acquisitions', ':PaymentsToAcquireRealEstate'], ['Acquisition of property', ':PaymentsToAcquireRealEstate'], ['Cash disbursed for acquisitions, net of cash acquired', ':PaymentsToAcquireOtherRealEstate'], ['Real estate acquired, net of liabilities and cash assumed'], ['Purchase of Manufactured Home Communities, net of mortgages assumed'],
    ['Investments in acquired real estate and related intangible assets, net of cash acquired', ':PaymentsToAcquireRealEstate'], ['Cash paid for single-family properties', ':PaymentsToAcquireResidentialRealEstate'], ['Acquisitions of real estate and deposits'], ['Acquisition of rental property accounted for using the sales-type method'], ['Expenditures for acquisitions of operating properties (Note 2)']);
  is('additions', ['Additions to real estate investments', ':PaymentsToAcquireCommercialRealEstate'], ['Additions to investments in real estate', ':PaymentsToDevelopRealEstateAssets'], ['Expenditures for operating properties and other capital assets'], ['Construction in progress and real estate additions'], ['Improvements to and investments in real estate assets']);
  is('unsplit', ['Investment in homesite inventory, net of builder deposits'], ['Acquisition and development of real estate assets'], ['Acquisition and initial renovations of single-family residential properties', ':PaymentsToAcquireResidentialRealEstate'], ['Investment in real estate, including capital expenditures'], ['Investment in real estate'], ['Purchase of Investment Property and Equipment'], ['Acquisitions of real estate and other'], ['Acquisitions of hotel properties and land'],
    ['Acquisitions of land and buildings and improvements', ':PaymentsForCapitalImprovements'], ['Net investment in real estate property', ':PaymentsToAcquireRealEstate']);
  is('lease', ['Cash paid for an assumed lease', ':PaymentsToAcquireEquipmentOnLease'], ['Leasing commissions'], ['Deferred leasing costs'], ['Improvements to real estate, including leasing costs'], ['Tenant improvements and lease commissions on previously leased space'], ['Payment to acquire operating lease right-of-use assets'], ['Prepayments on financing lease'], ['Payments made before lease commencement'], ['Lease incentives paid']);
  is(null, ['Investments in and advances to real estate joint ventures'], ['Investments in and advances to other investments', ':PaymentsForProceedsFromOtherRealEstatePartnerships'], ['Investments in real estate debt'], ['Mortgage loans on real estate'], ['Net cash assumed in foreclosure of real estate'], ['Lease portfolio sales'], ['Investments in leases - sales-type'], ['Value added taxes paid in connection with acquisition of real estate']);
  is('mixed', ['Acquisitions of finance receivables and operating leases', ':PaymentsToAcquireLoansAndLeasesHeldForInvestment'], ['Purchase of equipment held for operating lease and for sale'], ['Capital expenditures for developments and purchase of note receivable secured by real estate']);
  is('mixed', ['Portfolio investments and capital additions'], ['Capital additions and other investments, net'], ['Investment in private companies and purchases of licenses'], ['Acquisitions of developed technology and investments', ':PaymentsToAcquireIntangibleAssets'], ['Payments for investments and acquisitions of certain technologies']);
  is('unknown', ['Purchase of intangible assets', ':PaymentsToAcquireBusinessesNetOfCashAcquired'], ['Advances to vendors'], ['Advances to suppliers'], ['Net expenditures from breeding stock transactions'], ['Nuclear fuel expenditures']);
  is(null, ['Payments for Offshore Wind Contingent Liability', ':PaymentForContingentConsiderationLiabilityInvestingActivities'], ['Casualty-related recoveries (charges)'], ['Payments related to sale of non-financial assets'], ['Purchase price settlement from sale of HHI', ':PaymentsForProceedsFromBusinessesAndInterestInAffiliates'], ['Payment to former shareholders of TCC'], ['Resolute Holdings cash deconsoldiated as a result of the Spin-Off'],
    ['Additions to non-real estate investments', ':PaymentsToAcquireInvestments'], ['Purchase of technology investments', ':PaymentsToAcquireEquityMethodInvestments'], ['Investments in technology-related initiatives'], ['Investments in solar energy projects', ':PaymentsToAcquireEquityMethodInvestments'], ['Investment in Falcon Oil & Gas Ltd.', ':PaymentsToAcquireEquityMethodInvestments'],
    ['Repurchase of independent distribution rights'], ['Sales of homesite inventory, net of builder deposit credits'], ['Escrow deposits for potential investments'], ['Repayment of Q-Pipe Transaction deposit'], ['Property and other assets sold', ':ProceedsFromSaleOfProductiveAssets'], ['Refunds on machinery and equipment'], ['Advances to affiliates']);
});
test('purchases: beside building work the plant is a part; beside aircraft or a rental fleet the general row is enough', () => {
  const ask = (...rows) => ['capex', 'investment'].map((l) => own('cash', flow('investing', ...rows), l)).map((v) => (typeof v === 'number' ? Math.round(v * 1e3) / 1e3 : v));
  assert.deepEqual(ask(['x:P', 'Property and equipment expenditures', -3.499], ['x:I', 'Operating property improvements', -44.758], ['x:D', 'Property development and redevelopment', -170.959]), ['part-of-the-purchases', -219.216], 'HHH');
  const VTR = [[PPE, 'Capital expenditures', -363.863], ['x:N', 'Net investment in real estate property', -2293.769], [':PaymentsToDevelopRealEstateAssets', 'Development project expenditures', -280.752]];
  assert.deepEqual([ask(...VTR), ask(...VTR, ['x:D', 'Proceeds from real estate disposals', 246.5])], [['part-of-the-purchases', 'row-sets-receipts-off'], ['part-of-the-purchases', -2938.384]], 'VTR prints its sales in a row of their own');
  assert.deepEqual(ask([':PaymentsToAcquireOtherRealEstate', 'Cash disbursed for acquisitions, net of cash acquired', -9704.995], [':PaymentsForCapitalImprovements', 'Cash disbursed for capital improvements to existing properties', -937.095], [':InterestPaidCapitalized', 'Capitalized interest', -30.024]), ['part-of-the-purchases', -10672.114], 'WELL: with 9,705 million for finished houses');
  assert.deepEqual(ask([PPE, 'Purchases of property, plant and equipment', -383.9], [':InterestPaidCapitalized', 'Capitalized interest', -6.1]), [-390, -390], 'JHX');
  assert.deepEqual(ask([':InterestPaidCapitalized', 'Capitalized interest', -29.869]), Array(2).fill('part-of-the-purchases'), 'SPHR, a column that carries nothing else');
  assert.deepEqual(ask([PPE, 'Capital expenditures', -1078], ['x:F', 'Pre-delivery deposits for flight equipment', -44]), [-1078, -1122], 'JBLU');
  assert.deepEqual(ask([PPE, 'Capital expenditures', -366], ['x:F', 'Acquisition and development of real estate assets', -390]), [-366, -756], 'CBRE');
  assert.deepEqual(ask([PPE, 'Purchases of property and equipment', -175.7], ['x:R', 'Rental equipment expenditures', -1097]), [-175.7, -1272.7], 'HRI');
});
test('purchases of finished properties count and are named once more on their own (rules 3 and 4; decision of 2026-12-28, second round, point 4)', () => {
  const at = (...rows) => { const get = printedLines([statement('cash', Y, flow('investing', ...rows), 0.05)]), one = (l) => { const a = get(l, Y); return a.rows ? Math.round(a.rows.reduce((s, r) => s + r.values[Y], 0) * 10) / 10 : a.reason; }; return ['investment', 'propertyPurchases'].map(one); }, SPLIT = 'real-estate-row-cannot-be-split';
  const DEV = [':PaymentsToDevelopRealEstateAssets', 'Real estate development', -100], ADD = ['x:A', 'Additions to real estate', -50], BUY = [':PaymentsToAcquireRealEstate', 'Purchases of real estate', -700];
  assert.deepEqual([at(DEV, ADD, BUY), at(DEV, ADD, [...BUY.slice(0, 2), 0]), at(DEV, ADD)], [[-850, -700], [-150, 0], [-150, SPLIT]], 'ARE: that additions are work only where the purchases have a row of their own matters for the line of the purchases alone');
  assert.deepEqual(at(BUY, [PPE, 'Capital expenditures', -30]), [-730, -700]);
  assert.deepEqual(at(BUY), [-700, -700]);
  const DOWN = ['x:D', 'Escrow deposits for potential acquisitions of real estate', -20]; assert.deepEqual([at(BUY, DOWN), at(BUY, [...DOWN.slice(0, 2), 5]), at(DOWN)], [[-720, -700], [-695, -700], [-20, 'not-on-statement']], 'CTRE: what is paid down belongs to the purchase, and so does what comes back');
  assert.deepEqual(at(BUY, ['x:D', 'Escrow deposits for potential acquisitions of real estate, net', -20]), [-720, -700], 'net of what came back of the same deposits is no sale');
  const DEP = [':PaymentsForProceedsFromDepositsOnRealEstateAcquisitions', 'Acquisition deposits, net', -3]; assert.deepEqual([6798, 7374].map((sic) => own('cash', flow('investing', BUY, DEP), 'investment', Y, sic)), [-703, 'acquisition-content-unclear'], 'STAG, and the same tag at a firm that is no landlord');
  assert.deepEqual(at(DEV, BUY, ['x:L', 'Leasing costs', -9]), ['payments-for-leases-undecided', -700], 'FRT, MAC');
  assert.deepEqual(at(DEV, BUY, ['x:I', 'Investment in real estate', -5]), [-805, SPLIT], 'O');
  assert.deepEqual(at(DEV, BUY, ['x:J', 'Investments in unconsolidated real estate joint ventures', -11], ['x:N', 'Investment in mortgage and other financing receivables', -264]), [-800, -700], 'loans and shares in ventures count nowhere');
  const get = printedLines([statement('cash', Y, flow('investing', DEV, BUY), 0.05)]), a = get('investment', Y);
  assert.deepEqual([a.proof, a.rows.map((r) => r.label)], ['with-finished-properties', ['Real estate development', 'Purchases of real estate']]);
});
test('a printed total stands once for the aircraft above it, and a mixed row counts only when its parts are printed (rules 1 and 4)', () => {
  const at = (...rows) => own('cash', flow('investing', ...rows), 'investment'), AIR = ['x:F', 'Aircraft and aircraft purchase deposits', -900], OTHER = ['x:O', 'Other property and equipment', -100], TOTAL = (v) => [PPE, 'Total property and equipment additions', v];
  assert.deepEqual([at(AIR, OTHER, TOTAL(-1000)), at(AIR, OTHER, TOTAL(-100)), at(AIR, OTHER, TOTAL(-600))], [-1000, -1000, 'total-does-not-fit-its-rows'], 'ALK');
  assert.equal(at([PPE, 'Capital expenditures', -100], AIR, [':PaymentsToAcquireBusinessesNetOfCashAcquired', 'Acquisition of Hawaiian Holdings, Inc., net of cash acquired', -659]), -1000, 'a whole airline is no aircraft');
  assert.equal(at([PPE, 'Capital expenditures', -100], AIR, ['x:H', 'Acquisition of Hawaiian Holdings, Inc., net of cash acquired', -659]), 'acquisition-content-unclear', 'the name of a firm alone does not say that its business was bought');
  assert.equal(at(AIR, OTHER, ['x:R', 'Deposits returned on aircraft', 40]), -960);
  const CAPEX = [PPE, 'Capital expenditures', -80], FIRMS = [':PaymentsToAcquireBusinessesNetOfCashAcquired', 'Acquisitions of businesses, net of cash acquired', -200], MIX = (v) => ['x:M', 'Acquisitions of businesses and capital equipment, net of cash acquired', v];
  assert.deepEqual([at(CAPEX, FIRMS, MIX(-280)), at(CAPEX, FIRMS, MIX(-300))], [-80, 'acquisition-content-unclear']);
  // California Resources 0001609253-26-000147: three million beside "Other, net" of three million is chance, no proof.
  const CRC = (other) => [[PPE, 'Capital investments', -158], [':PaymentsToAcquireBusinessesNetOfCashAcquired', 'Purchase of a business, net of cash acquired', -68], [':PaymentsToAcquireOtherProductiveAssets', 'Asset acquisitions', -3], [':ProceedsFromEquityMethodInvestmentDividendsOrDistributionsReturnOfCapital', 'Distribution from unconsolidated subsidiary', 0], other];
  assert.deepEqual([at(...CRC([':PaymentsForProceedsFromOtherInvestingActivities', 'Other, net', -3])), at(...CRC(['x:V', 'Investment in an unconsolidated venture', -3]))], Array(2).fill('acquisition-content-unclear'));
  const few = [[PPE, 'Capital expenditures', -8], [':PaymentsToAcquireBusinessesNetOfCashAcquired', 'Acquisitions of businesses, net of cash acquired', -4], MIX(-12)];
  assert.deepEqual([at(FIRMS, [':PaymentsForProceedsFromOtherInvestingActivities', 'Other, net', -100], CAPEX, MIX(-300)), at(...few), at([PPE, 'Capital expenditures', -80], FIRMS, [':PaymentsForProceedsFromOtherInvestingActivities', 'Other, net', -20], MIX(-300))], Array(3).fill('acquisition-content-unclear'));
});
test('purchases: the total of the operating activities printed twice does not open the section early', () => {
  const T = [':NetCashProvidedByUsedInOperatingActivities', 'Total net cash provided by operating activities', 700];
  const rows = [T, ['x:A', 'Inventories', -60], T, [PPE, 'Purchase of property and equipment', -120], ['x:F', 'Investment in finance affiliate, net', 5], [':NetCashProvidedByUsedInInvestingActivities', 'Net cash used for investing activities', -115], [':NetCashProvidedByUsedInFinancingActivities', 'Net cash used for financing activities', -500]];
  assert.deepEqual(['capex', 'investment'].map((l) => own('cash', rows, l)), [-120, -120], 'PII, nine months of 2026');
  const VEHICLES = 'purchases-of-vehicles-for-rent-undecided', CAR = [T, [PPE, 'Property and equipment additions', -218], ['x:S', 'Net cash provided by (used in) investing activities exclusive of vehicle programs', -220], ['x:V', 'Investment in vehicles', -10010], [':NetCashProvidedByUsedInInvestingActivities', 'Net cash used in investing activities', -10230], [':NetCashProvidedByUsedInFinancingActivities', 'Net cash provided by financing activities', 1]];
  assert.deepEqual(['capex', 'investment'].map((l) => own('cash', CAR, l)), [-218, VEHICLES], 'CAR');
  assert.deepEqual([own('cash', flow('investing', [PPE, 'Capital expenditures', -30], [':PaymentsToAcquireEquipmentOnLease', 'Acquisitions of equipment for operating leases', -90]), 'investment', Y, 3523), own('cash', flow('investing', [PPE, 'Capital expenditures', -30], [':PaymentsToAcquireEquipmentOnLease', 'Acquisitions of equipment for operating leases', -90]), 'investment', Y, 3711)], [-120, VEHICLES], 'the equipment Paccar leases out is its trucks');
});
test('debt: on a sheet without current rows the short-term loans are told by name or concept and stay out of the long-term debt', () => {
  const total = (...rows) => own('balance', [[':Assets', 'Total Assets', 12296.5], [':AccountsPayableAndAccruedLiabilitiesCurrentAndNoncurrent', 'Accounts Payable and Accrued Expenses', 217.1], ...rows, [':OtherLiabilities', 'Other Liabilities', 107.5], [':Liabilities', 'Total Liabilities', 9857.6], [':StockholdersEquity', 'Total Equity', 2438.9], [':LiabilitiesAndStockholdersEquity', 'Total', 12296.5]], 'longTermDebtTotal', D);
  assert.equal(total([':OtherShortTermBorrowings', 'Borrowings under bank credit facilities', 10.4], ['x:R', 'Recourse debt', 8215.3], [':DebtLongtermAndShorttermCombinedAmount', 'Debt, Long-term and Short-term, Combined Amount', 8225.7]), 8215.3, 'GATX, December 2024');
});
test('rules of the reader that no test held: each is the printed statement of a firm', () => {
  const inv = (line, ...rows) => own('cash', flow('investing', ...rows), line), UNREAD = 'investment-row-not-understood';
  assert.deepEqual([inv('investment', ['x:C', 'Purchases of capital assets', -94.5]), inv('investment', ['x:C', 'Return of capital assets', 94.5])], [UNREAD, 'not-on-statement'], 'DLX: without a purchase beside it, money paid out is what may be one');
  assert.deepEqual([inv('investment', [PPE, 'Purchases of property and equipment', -175.7], ['x:S', 'Subscriber system asset expenditures', -396]), inv('investment', ['x:A', 'Additions and improvements to storage properties', -40]), inv('investment', ['x:A', 'Additions and improvements to storage properties', -40], ['x:B', 'Acquisitions of storage properties', -300])], [-571.7, -40, -340], 'ADT, CUBE');
  const sti = (...rows) => own('balance', [[':CashAndCashEquivalentsAtCarryingValue', 'Cash', 9], ...rows, [':StockholdersEquity', 'Total equity', 40]], 'shortTermInvestments', D);
  assert.equal(sti([':MarketableSecuritiesCurrent', 'Marketable securities', 18763], [':AssetsCurrent', 'Total current assets', 147957], [':MarketableSecuritiesNoncurrent', 'Marketable securities', 77723], [':Assets', 'Total assets', 359241]), 18763, 'AAPL: what stands below the current assets is not short-term');
  assert.notEqual(sti([':ShortTermInvestments', 'Short-term investments', 60], [':MarketableSecuritiesCurrent', 'Total marketable securities', 95], [':AssetsCurrent', 'Total current assets', 500], [':Assets', 'Total assets', 900]), 155, 'a printed total is never added to a row beside it');
  const later = statement('balance', D, [[':GoodwillCurrentAndNoncurrent', 'Goodwill', 26], [':IntangibleAssetsNetExcludingGoodwill', 'Intangible assets, net', 49], [':Assets', 'Total assets', 571.631]], 0.5); later.rows.push({ concept: 'us-gaap:LongTermNotesPayable', label: 'Related-party note payable', values: {} });
  assert.deepEqual(['longTermDebtTotal', 'debtCurrent'].map((l) => printedLines([later])(l, D).reason), Array(2).fill('printed-only-for-parts-of-the-firm'), 'BELFB: an older column that prints assets alone');
});
test('cash flow: rows of one line are added, a total beside its parts stands alone', () => {
  const of = (section, line) => (...rows) => own('cash', flow(section, ...rows), line), buy = of('financing', 'repurchases'), paid = of('financing', 'dividendsPaid'), da = of('operating', 'depreciationAmortization'), OPEN = 'total-beside-other-rows';
  const A = ['x:A', 'Repurchases of class A shares', -30], B = ['x:B', 'Repurchases of class B shares', -20], T = (v) => [BUY, 'Total repurchases of common shares', v];
  assert.deepEqual([buy(A, B), buy(A, B, T(-50)), buy(A, B, T(-65)), buy(A, B, T(-20)), buy(T(-50), A, B), buy(T(-40), A, B)], [-50, -50, -65, OPEN, -50, OPEN], 'a larger total behind the rows holds one the reader does not know');
  assert.deepEqual([paid(['x:C', 'Common dividends', -30], ['x:O', 'Ordinary dividends', -20], [':PaymentsOfDividends', 'Total common dividends', -50]), paid(['x:C', 'Common dividends', -30], ['x:O', 'Ordinary dividends', -30])], [-50, -60]);
  const DA = [':DepreciationDepletionAndAmortization', 'Depreciation and amortization', 64.831], AI = [':AmortizationOfIntangibleAssets', 'Amortization of intangible assets', 37.127];
  assert.equal(da(DA, AI), 101.958, 'NE: the section adds up only with both');
  assert.equal(da(AI, ['x:T', 'Total depreciation and amortization', 101.958], [':Depreciation', 'Depreciation', 64.831]), 101.958);
  // Two columns; without the word total only the same sum in each of them shows a total, and depreciation alone is never one.
  const two = (...rows) => { const st = statement('cash', Y, flow('operating', ...rows.map(([c, l, v]) => [c, l, v])), 0.0005); rows.forEach(([, , , w], i) => { st.rows[i].values['201912|12'] = w; }); const a = printedLines([st])('depreciationAmortization', Y); return a.rows ? a.rows.reduce((s, r) => s + r.values[Y], 0) : a.reason; };
  assert.equal(two(['x:Cost', 'Cost, Depreciation and Amortization', 139.723, 263.427], [':DepreciationDepletionAndAmortization', 'Depreciation and amortization', 139.723, 263.427]), 139.723, 'OII, 2021');
  assert.equal(two(['x:Cost', 'Cost, Depreciation and Amortization', 139.723, 263.427], [':DepreciationDepletionAndAmortization', 'Depreciation and amortization', 139.723, 200]), 279.446, 'one column alone may be chance');
  assert.equal(two([':Depreciation', 'Depreciation', 1.5, 1.2], [':AmortizationOfIntangibleAssets', 'Amortization of intangible assets', 1.5, 1.2]), 3, 'XPEL');
});
test('depreciation: the change in the value of investments is none', () => {
  const da = (...rows) => own('cash', flow('operating', ...rows), 'depreciationAmortization'), U = ['x:U', 'Net change in unrealized (appreciation) depreciation', -55.214];
  assert.deepEqual([da(U, [':DepreciationDepletionAndAmortization', 'Depreciation and amortization', 0.254]), da(U)], [0.254, 'not-on-statement'], 'HTGC, nine months of 2025; BBDC');
});
test('debt: the total of one kind of loan takes the place of that kind only', () => {
  const total = (...rows) => own('balance', [[':Assets', 'Total assets', 1000], ...rows, [':Liabilities', 'Total liabilities', 500], [':StockholdersEquity', 'Total equity', 500]], 'longTermDebtTotal', D);
  const S = ['x:S', 'Senior notes', 100], M = ['x:M', 'Mortgage debt', 50], M2 = ['x:M2', 'Mortgage loans on hotels', 30];
  assert.deepEqual([total(S, M, ['x:T', 'Total mortgage debt', 50]), total(S, M, M2, ['x:T', 'Total mortgage debt', 80]), total(S, M, ['x:T', 'Total debt', 150])], [150, 180, 150]);
  const L = ['x:L', 'Secured long-term bank loan', 50];
  assert.deepEqual([total(L, ['x:T', 'Total unsecured long-term debt', 100]), total(L, ['x:T', 'Total long-term debt', 100]), total(L, ['x:T', 'Total secured long-term debt', 100])], ['debt-row-not-understood', 100, 100], 'the total of another kind (invented)');
});

test('the plant keeps its figure when only the row beside it has the other sign or is a finished property (rules 1 to 3)', () => {
  const inv = (...rows) => ['capex', 'investment', 'propertyPurchases'].map((line) => own('cash', flow('investing', ...rows), line)), SIGNS = 'purchases-with-opposite-signs';
  // Trinity 0000099780-26-000136 (the page store lost the minus of the lease fleet), FTAI Aviation 0001628280-26-068648 (nine months of 2025).
  assert.deepEqual(inv([':PaymentsToAcquireEquipmentOnLease', 'Capital expenditures \u2013 lease fleet', 409.5], [PPE, 'Capital expenditures \u2013 operating and administrative', -34.7]), [-34.7, SIGNS, 'not-on-statement']);
  assert.deepEqual(inv([':PaymentsToAcquireEquipmentOnLease', 'Acquisition of leasing equipment', -489.8], [PPE, 'Acquisition of property, plant and equipment', -17.5], ['x:AcquisitionOfLeaseIntangiblesNet', 'Acquisition of lease intangibles', 2.8]).slice(0, 2), [-17.5, SIGNS]);
  // Equinix 0001101239-26-000180: "other" names what is no finished property; beside a rental fleet it stays a part.
  const OTHER = [':PaymentsToAcquireOtherPropertyPlantAndEquipment', 'Purchases of other property, plant and equipment', -4392];
  assert.deepEqual(inv([':PaymentsToAcquireRealEstate', 'Real estate acquisitions', -234], OTHER), [-4392, -4626, -234]);
  assert.equal(inv([':PaymentsToAcquireEquipmentOnLease', 'Purchases of rental equipment', -234], OTHER)[0], 'part-of-the-purchases');
  // Willis Lease: engines for lease and for sale in one row; its own plant is printed apart.
  assert.deepEqual(inv(['x:PaymentsForEquipmentHeldForLeaseAndForSale', 'Purchase of equipment held for operating lease and for sale', -400], [PPE, 'Purchase of property, equipment and furnishings', -31.1]).slice(0, 2), [-31.1, 'investment-row-cannot-be-split']);
  // Expand Energy buys oil and gas fields; Chiron, a landlord, buys finished houses; a maker's own building stays plant.
  const land = [['x:L', 'Purchase of land, buildings, and other tangible and intangible assets and liabilities', -147], [':PaymentsForCapitalImprovements', 'Capital expenditures on existing real estate investments', -9]], fields = [[':PaymentsToExploreAndDevelopOilAndGasProperties', 'Capital expenditures', -2736], [':PaymentsToAcquireProductiveAssets', 'Property acquisitions', -195]];
  assert.deepEqual([own('cash', flow('investing', ...fields), 'investment', Y, 1311), own('cash', flow('investing', ...fields), 'investment', Y, 2834), own('cash', flow('investing', ...land), 'investment', Y, 6798), own('cash', flow('investing', ...land), 'propertyPurchases', Y, 6798)], [-2931, -2931, -156, -147]);
  // Banks print the purchases of leased equipment less its sales.
  for (const label of ['Net change in operating leases', 'Net decrease (increase) in equipment leased to others under operating leases', 'Disposition (acquisition) of operating lease equipment, net']) assert.equal(inv([PPE, 'Purchases of premises and equipment', -10], ['x:N', label, -5])[1], 'investment-row-cannot-be-split', label);
  // W. R. Berkley 0000011544-25: sales and purchases in one amount are not the purchases.
  assert.equal(inv(['x:PaymentsForProceedsFromRealEstate', 'Real estate disposed (purchased)', -66.6])[2], 'net-of-sales');
});

test('a figure of several printed rows carries the rounding of all of them', () => {
  const facts = (kind, sic, ...rows) => { const list = kind === 'cash' ? flow('investing', ...rows) : rows; return lineFacts({ accn: 'a', form: '10-K', filed: '2026-02-01' }, [statement(kind, Y, list, 0.5)], new Map(list.map(([c, , v]) => [c.replace(/^\w*:/, ''), [{ start: '2025-01-01', end: '2025-12-31', val: Math.abs(v) }]])), [], 'USD', sic).facts; };
  const cash = facts('cash', 6798, [PPE, 'Capital expenditures', -30], [':PaymentsToAcquireEquipmentOnLease', 'Purchases of rental equipment', -90], [':PaymentsToAcquireRealEstate', 'Acquisitions of real estate', -200], [':PaymentsToAcquireResidentialRealEstate', 'Acquisitions of single-family properties', -100]);
  assert.deepEqual([cash.investment[0], cash.propertyPurchases[0], cash.capex[0]].map((f) => [f.val, f.rows, f.tol]), [[420, 4, 2], [300, 2, 1], [30, 1, 0.5]]);
});

test('short-term investments: the printed total of the current assets proves which row repeats the others (invented, review rounds 1 and 2)', () => {
  const G = [':AvailableForSaleSecuritiesDebtSecuritiesCurrent', 'Short-term government debt securities', 60], T = [':TimeDepositsAtCarryingValue', 'Short-term time deposits', 40];
  const at = (current, label, ...rows) => own('balance', [[':CashAndCashEquivalentsAtCarryingValue', 'Cash and cash equivalents', 50], [':MarketableSecuritiesCurrent', label, 100], ...rows, [':AssetsCurrent', 'Total current assets', current], [':Assets', 'Total assets', 1000]], 'shortTermInvestments', D);
  const MANY = 'several-rows-of-this-name', CD = ['x:CD', 'Short-term certificates of deposit', 0];
  assert.equal(at(250, 'Short-term equity securities', G, T), 200, 'as large as the others by chance, and counted once');
  assert.equal(at(250, 'Total short-term equity securities', G, T), 200, 'the total of one kind of securities is not the total of all');
  assert.equal(at(150, 'Total short-term investments', G, T), 100, 'the total of the others');
  assert.equal(at(150, 'Short-term investments', G, T, CD), MANY, 'printed twice, and no word of a total');
  assert.equal(at(150, 'Total short-term equity securities', G, T), MANY, 'printed twice, and the name covers no deposits');
  assert.equal(at(150, 'Total marketable securities', G, T), MANY, 'securities hold no deposits');
  assert.equal(at(150, 'Total short-term equity securities', [':AvailableForSaleSecuritiesCurrent', 'Short-term non-equity securities', 60], [':OtherShortTermInvestments', 'Other short-term non-equity securities', 40]), MANY, 'non-equity is another word');
  assert.equal(at(150, 'Total short-term investments (excluding deposits)', G, T), MANY, 'the brackets count');
  assert.equal(at(150, 'Total short-term equity securities', G, [':OtherShortTermInvestments', 'Short-term corporate debt securities', 40]), MANY, 'printed twice, and equity holds no debt securities');
  assert.equal(at(150, 'Total short-term investments', G, T, ['x:All', 'Total cash and short-term investments', 150]), 100, 'two totals among the rows');
  assert.equal(at(250, 'Total short-term investments', ['x:R', 'Accounts receivable', 100], G, T), MANY, 'a total, but another row could be the repeated one');
  assert.equal(at(400, 'Short-term investments', G, T), MANY, 'as large as the others together, and the current assets do not add up');
  assert.equal(at(400, 'Short-term investments', ['x:O', 'Other receivables', null], G), MANY, 'ACM Research, 2025: a row without its amount proves nothing');
  assert.equal(at(400, 'Short-term investments', G), MANY, 'ACM Research, September 2026: SEC prints the page without that row');
  // Review round 3: a sum that fits by chance, because of a missing amount or by rounding.
  const R = [':AccountsReceivableNetCurrent', 'Accounts receivable', null];
  assert.equal(at(200, 'Total short-term investments', G, T), MANY, 'the investments alone add up, the cash above them does not count');
  assert.equal(at(250, 'Total short-term investments', G, T, R), MANY, 'the missing receivable hides what is counted twice');
  assert.equal(at(250, 'Total short-term investments', G, T), MANY, 'a total cannot count beside its parts');
  assert.equal(at(210, 'Short-term investments', G, R), MANY, 'the investment holds the bonds; the missing receivable of 60 hides it');
  assert.equal(at(310, 'Short-term investments', G, ['x:R', 'Accounts receivable', 100]), 160, 'all rows, each once');
  const small = (current, ...rows) => { const s = statement('balance', D, [[':CashAndCashEquivalentsAtCarryingValue', 'Cash', 50], ...rows, [':AssetsCurrent', 'Total current assets', current], [':Assets', 'Total assets', 1000]], 0.5); const r = printedLines([s])('shortTermInvestments', D); return r.rows ? r.rows.reduce((a, x) => a + x.values[D], 0) : r.reason; };
  const ONE = [':AvailableForSaleSecuritiesDebtSecuritiesCurrent', 'Short-term government debt securities', 1], TWO = [':TimeDepositsAtCarryingValue', 'Short-term time deposits', 1];
  assert.equal(small(52, [':ShortTermInvestments', 'Total short-term investments', 2], ONE, TWO), MANY, 'rounding allows two readings');
  assert.equal(small(151, G, T, ['x:R', 'Accounts receivable', 1]), 100, 'a row below the rounding does not make the others doubtful');
  assert.equal(small(52, [':ShortTermInvestments', 'Short-term investments', 2], ONE, TWO), MANY, 'the same without the word total');
  // Review round 4: the proof starts at the cash, whatever its amount, and sees the rows that fromPage puts behind the last total.
  const cash = (v, current, ...rows) => own('balance', [[':CashAndCashEquivalentsAtCarryingValue', 'Cash', v], ...rows, [':AssetsCurrent', 'Total current assets', current], [':Assets', 'Total assets', 1000]], 'shortTermInvestments', D), S = [':ShortTermInvestments', 'Short-term investments', 100];
  assert.equal(cash(null, 160, S, G), MANY, 'the cash has no amount: it can be the 60 that the investment repeats');
  assert.equal(cash(0, 160, ['x:R', 'Accounts receivable', null], S, G), MANY, 'no cash, and the row below it has no amount');
  assert.equal(cash(0, 160, S, G), 160, 'no cash, and every row has its amount');
  const page = (...behind) => { const r = (concept, label, v, member) => ({ concept, label, values: [v], member: !!member, ...(member && { axis: 'x_SegmentAxis' }) }), us = (rows) => rows.map(([c, l, v]) => r('us-gaap' + c, l, v)); return printedLines([fromPage({ unit: 1, currency: 'USD', columns: [D], rows: [...us([[':CashAndCashEquivalentsAtCarryingValue', 'Cash', 50], S, G, [':AssetsCurrent', 'Total current assets', 210], [':Assets', 'Total assets', 1000]]), ...behind.map((b) => r(...b))] }, 'balance')])('shortTermInvestments', D); };
  assert.equal(page(['us-gaap:AccountsReceivableNetCurrent', 'Accounts receivable', 60, true]).reason, MANY, 'the receivable of a part stands behind the last total and is missing in the sum');
  assert.equal(page(['us-gaap:DepositsAssetsCurrent', 'Deposits for equipment', 60, true]).reason, MANY, 'a deposit paid is an asset');
  assert.equal(page(['us-gaap:DepositsLiabilitiesCurrent', 'Customer deposits', 60, true]).rows.length, 2, 'a deposit received is none');
  assert.equal(page(['us-gaap:AccountsPayableCurrent', 'Accounts payable', 60, true]).rows.length, 2, 'a liability of a part is none of these rows');
  const cash85 = own('balance', [[':CashAndCashEquivalentsAtCarryingValue', 'Cash', 85], [':ShortTermInvestments', 'Short-term investments', 100], G, [T[0], T[1], 25], [':AssetsCurrent', 'Total current assets', 185], [':Assets', 'Total assets', 1000]], 'shortTermInvestments', D);
  assert.equal(cash85, MANY, 'the cash above the rows belongs to the sum');
  assert.equal(at(400, 'Total short-term investments', G), MANY, 'a total beside one of its parts, the other part is missing');
  assert.equal(at(400, 'Short-term investments', ['x:O', 'Other receivables', null], G, T), MANY, 'as large as the others together');
  assert.equal(at(180, 'Short-term investments', ['x:O', 'Other receivables', null], G), MANY, 'more than the total: something is printed twice');
  assert.equal(at(250, 'Short-term investments', ['x:R', 'Accounts receivable', 100], G, T), MANY, 'two rows could be the repeated one');
});

test('purchases of plant: what stands behind "capital investments in" decides (invented, review round 2)', () => {
  const read = (label, line) => own('cash', [[':NetCashProvidedByUsedInOperatingActivities', 'Net cash provided by operating activities', 400], [':PaymentsToAcquirePropertyPlantAndEquipment', 'Purchases of property, plant and equipment', -100], ['x:Own', label, -50], [':NetCashProvidedByUsedInInvestingActivities', 'Net cash used in investing activities', -150]], line, D), capex = (label) => read(label, 'capex');
  for (const what of ['common shares', 'common stock', 'partnerships', 'ownership interests', 'equity securities', 'a joint venture', 'minority stakes']) assert.deepEqual([capex('Capital investments in ' + what), read('Capital investments in ' + what, 'investment')], [-100, -100], what);
  for (const what of ['water systems', 'energy assets', 'major maintenance of energy assets', 'buildings']) assert.equal(capex('Capital investments in ' + what), -150, what);
  for (const what of ['growth initiatives', 'ownership interests in pipelines']) assert.equal(typeof read('Capital investments in ' + what, 'investment'), 'string', what + ': not known, so the whole spending is empty');
});

test('debt: a total stands only for loans its name covers (invented, review round 2)', () => {
  const total = (...rows) => own('balance', [[':Assets', 'Total assets', 1000], ...rows, [':Liabilities', 'Total liabilities', 500], [':StockholdersEquity', 'Total equity', 500]], 'longTermDebtTotal', D);
  const WHY = 'debt-row-not-understood', L = 'Secured long-term bank loan';
  for (const [loan, name, v, want] of [
    [L, 'Total unsecured long-term debt', 50, WHY], ['Recourse long-term debt', 'Total nonrecourse long-term debt', 100, WHY], ['Recourse long-term debt', 'Total non-recourse long-term debt', 50, WHY],
    [L, 'Total secured and unsecured long-term debt', 100, 100], ['Recourse long-term debt', 'Total recourse and non-recourse debt', 100, 100], [L, 'Total secured long-term debt', 50, 50], [L, 'Total long-term debt, net of unamortized debt issuance costs', 100, 100],
    ['Fixed-rate long-term debt', 'Total variable-rate long-term debt', 100, WHY], ['Long-term debt to third parties', 'Total long-term debt to related parties', 100, WHY], [L, 'Total wholesale long-term debt', 100, WHY], [L, 'Total wholesale long-term debt', 50, 50],
  ]) assert.equal(total(['x:L', loan, 50], ['x:T', name, v]), want, `${loan} beside ${name} of ${v}`);
  assert.equal(total(['x:A', 'Secured bank loan', 50], ['x:B', 'Secured notes', 30], ['x:T', 'Total unsecured long-term debt', 80]), WHY, 'a sum by chance');
  assert.equal(total(['x:A', 'Bank loan', 50], ['x:B', 'Notes payable', 30], ['x:T', 'Total secured long-term debt', 80]), WHY, 'nothing says that the two are secured');
  assert.equal(total(['x:L', 'Unsecured long-term bank loan', 50], ['x:T', 'Total secured long-term debt', 100]), WHY, 'secured is a part of the word unsecured');
  // Review round 3: words that no pair of opposites knows; plural and singular are the same word.
  assert.equal(total(['x:A', 'US dollar-denominated long-term debt', 50], ['x:T', 'Total euro-denominated long-term debt', 50]), WHY);
  assert.equal(total(['x:A', 'US dollar-denominated long-term debt', 50], ['x:B', 'Yen-denominated long-term debt', 30], ['x:T', 'Total euro-denominated long-term debt', 80]), WHY);
  assert.equal(total(['x:A', 'US dollar-denominated long-term debt', 50], ['x:B', 'Yen-denominated long-term debt', 30], [':LongTermDebt', 'Total euro-denominated long-term debt', 80]), WHY, 'also under the concept for all loans');
  assert.equal(total(['x:A', 'Unsecured long-term notes', 50], ['x:B', 'Unsecured long-term bank loan', 30], ['x:T', 'Total long-term mortgage debt', 80]), WHY);
  assert.equal(total(['x:A', 'Long-term mortgage loan', 50], ['x:B', 'Unsecured long-term bank loan', 30], ['x:T', 'Total long-term mortgage debt', 80]), WHY, 'one of the two only');
  assert.equal(total(['x:A', 'Long-term mortgage loan', 50], ['x:T', 'Total long-term mortgages', 100]), 100);
  assert.equal(total(['x:A', 'Secured bank loan', 50], ['x:B', 'Unsecured notes', 30], [':LongTermDebt', 'Total secured long-term debt', 80]), WHY, 'the one contradicts it, whatever the concept');
  assert.equal(total([':DebtAndCapitalLeaseObligationsAbstract', 'Debt', null], [':OtherShortTermBorrowings', 'Commercial paper and borrowings under bank credit facilities', 34.6], ['x:RecourseDebt', 'Recourse', 1190.4], [':DebtLongtermAndShorttermCombinedAmount', 'Borrowings under bank credit facilities', 1225]), 1190.4, 'GATX, September 2026');
  assert.equal(total(['x:A', 'Long-term mortgage loan', 50], ['x:B', 'Recourse debt', 30], ['x:C', 'Bank credit facilities', 80]), WHY, 'a row not named a total: its sum may be chance, so neither reading is taken');
  assert.equal(total(['x:A', L, 50], ['x:T', 'Total unsecured debt', 50], ['x:B', 'Notes payable', 30], ['x:T2', 'Total debt', 80]), WHY, 'the larger total must not leave the first loan beside it');
  assert.equal(total(['x:F', 'Federal Home Loan Bank advances', 20250], ['x:W', 'Total wholesale borrowings', 20250], ['x:J', 'Junior subordinated debentures', 579], ['x:S', 'Subordinated notes', 438], [':LongTermDebt', 'Total borrowed funds', 21267]), 21267, 'New York Community, December 2023');
  // Review round 4: whole words on both sides, brackets and what a total leaves out.
  for (const [loan, name, v, want] of [
    ['Long-term debt (US dollar-denominated)', 'Total long-term debt (euro-denominated)', 50, WHY], ['Australian dollar-denominated long-term debt', 'Total US dollar-denominated long-term debt', 50, WHY],
    ['Australian dollar-denominated long-term debt', 'Total U.S. dollar-denominated long-term debt', 50, WHY], ['U.S. dollar-denominated long-term debt', 'Total US dollar-denominated long-term debt', 50, 50],
    ['Non-mortgage long-term debt', 'Total long-term mortgage debt', 50, WHY], ['Long-term bank loans', 'Total long-term debt excluding bank loans', 50, WHY], ['Long-term bank loans', 'Total long-term debt (other than bank loans)', 100, WHY],
    ['Long-term credit facility', 'Total long-term credit facilities', 100, 100], ['Long-term notes payable, net', 'Total long-term debt, net of original issue discount', 50, 50],
    ['Long-term notes payable', 'Total long-term debt, excluding current portion, net of unamortized discount on debt', 50, 50], ['Long-term notes payable', 'Total long-term debt (a)', 50, 50],
    // Review round 5: a loan that is left out stays left out, also where its name is one half of a pair or no kind of its own; square brackets are read too.
    ['Unsecured long-term debt', 'Total secured long-term debt other than unsecured debt', 50, WHY], ['Unsecured long-term debt', 'Total secured long-term debt excluding unsecured debt', 80, WHY], ['Nonrecourse long-term debt', 'Total recourse long-term debt without nonrecourse debt', 50, WHY],
    ['Long-term notes payable', 'Total long-term debt excluding notes payable', 50, WHY], ['Long-term debt [US dollar-denominated]', 'Total long-term debt [euro-denominated]', 50, WHY], ['Long-term notes payable [Member]', 'Total long-term debt [1], [a]', 50, 50],
    ['Long-term notes payable', 'Total long-term debt, excluding debt issuance costs', 50, 50], ['Long-term notes payable', 'Total long-term debt, excluding finance leases', 50, 50],
  ]) assert.equal(total(['x:L', loan, 50], ['x:T', name, v]), want, `${loan} beside ${name} of ${v}`);
  assert.equal(total(['x:A', 'Fixed-rate long-term debt', 50], ['x:B', 'Floating-rate long-term debt', 30], ['x:T', 'Total fixed and floating rate long-term debt', 80]), 80);
  assert.equal(total(['x:A', 'Long-term bank loan', 50], ['x:B', 'Long-term notes', 30], ['x:T', 'Long-term debt, excluding finance leases', 80]), 80, 'leases are no loan that is missing');
  assert.equal(total(['x:A', 'Long-term credit facility A', 50], ['x:B', 'Long-term credit facility B', 30], ['x:T', 'Total long-term credit facilities', 80]), 80);
  assert.equal(total(['x:A', 'Australian mortgage loan', 50], ['x:B', 'Bank loan', 30], [':LongTermDebt', 'Total US mortgage and bank loans', 80]), WHY, 'also where each word may stand in one row only');
});
test('half the printed unit: a decimal counts when a third of the amounts have it, never by shares or percentages', () => {
  const half = (tol, values, concept = 'us-gaap:Assets') => pageHalf({ tol, rows: values.map((v, i) => ({ concept: concept + (i ? 'X' + i : ''), label: 'x', values: { a: v } })) });
  assert.deepEqual([half(5e5, [5496e6, 12e6, 7e6]), half(5e5, [5496.1e6, 12.3e6, 7e6]), half(5e5, [5496.12e6, 12.34e6, 7.01e6])], [5e5, 5e4, 5e3]);
  assert.equal(half(5e5, [5496e6, 12e6, 7e6, 1.5e6]), 5e5, 'one of four');
  assert.deepEqual([half(500, [5496100, 12300]), half(0.5, [5496.1, 3]), half(undefined, [5496.1e6]), pageHalf(undefined)], [50, 0.5, 0.01, 0.01]);
  const mixed = { tol: 5e5, rows: ['EarningsPerShareBasic', 'EarningsPerShareDiluted', 'EffectiveTaxRatePercent'].map((c) => ({ concept: 'us-gaap:' + c, values: { a: 1.23e6 } })).concat([{ concept: 'us-gaap:IncomeLossFromContinuingOperations', values: { a: 9e6 } }]) };
  assert.equal(pageHalf(mixed), 5e5);
});
