'use strict';
// tests/sec-calculated-gross-profit.test.js: revenue less the whole cost of revenue, where a statement prints no gross profit (rule 10, W17 step 8).
// The rows are those of the filings named beside them, amounts in millions of dollars.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { printedLines, fromPage } = require('../lib/sec-printed-lines.js');
const { officialStatements, checkYearSums, quartersNearYear } = require('../lib/sec-official-statements.js');
const { officialSnapshot } = require('../lib/official-snapshot.js');
const K = '202512|12';
const income = (rows, tol) => [{ kind: 'income', ...(tol && { tol }), rows: rows.map(([concept, label, v]) => ({ concept: concept.startsWith(':') ? 'us-gaap' + concept : concept, label, values: v === null ? {} : { [K]: Math.round(v * 1e6) } })) }];
/** The cost of revenue in millions, or why there is none. */
const cost = (rows, tol) => { const x = printedLines(income(rows, tol))('costOfRevenue', K); return x.rows ? x.rows[0].values[K] / 1e6 : x.reason; };
const proof = (rows) => printedLines(income(rows))('costOfRevenue', K).proof;
/** The same rows with one of them, found by its label, changed; null takes it out. */
const but = (rows, label, to) => { assert.ok(rows.some((r) => r[1] === label), label); return rows.flatMap((r) => (r[1] !== label ? [r] : to ? [[r[0], r[1], r[2]].map((x, i) => to[i] ?? x)] : [])); };
const SALES = ':RevenueFromContractWithCustomerExcludingAssessedTax', SGA = ':SellingGeneralAndAdministrativeExpense', RD = ':ResearchAndDevelopmentExpense', DA = ':DepreciationAndAmortization', OI = ':OperatingIncomeLoss', ALL = ':CostsAndExpenses';

// 0001652044-26-000018
const ALPHABET = [[':Revenues', 'Revenues', 402836], [':CostOfRevenue', 'Cost of revenues', 162535], [RD, 'Research and development', 61087], [':SellingAndMarketingExpense', 'Sales and marketing', 28693], [':GeneralAndAdministrativeExpense', 'General and administrative', 21482], [ALL, 'Total costs and expenses', 273797], [OI, 'Income from operations', 129039]];
// 0001628280-26-011499
const VALERO = [[':RevenueFromContractWithCustomerIncludingAssessedTax', 'Revenues', 122687], [':CostDirectMaterial', 'Cost of materials and other', 101096], ['own:TaxesOtherThanIncomeTaxes', 'Taxes other than income taxes', 6720], [':CostOfGoodsAndServicesSoldOverhead', 'Operating expenses (excluding depreciation and amortization expense reflected below)', 6344], [':CostOfGoodsAndServicesSoldDepreciationAndAmortization', 'Depreciation and amortization expense', 3095], [':CostOfRevenue', 'Total cost of sales', 117255],
  [':ImpairmentOfLongLivedAssetsHeldForUse', 'Asset impairment loss', 1131], [':OtherCostAndExpenseOperating', 'Other operating expenses', 15], [':GeneralAndAdministrativeExpense', 'General and administrative expenses (excluding depreciation and amortization expense reflected below)', 1042], [DA, 'Depreciation and amortization expense', 63], [OI, 'Operating income', 3181]];
// 0001628280-26-021721: the costs are printed with a minus
const MACYS = [[SALES, 'Net sales', 21764], ['own:OtherRevenueNet', 'Other revenue', 857], [':Revenues', 'Total revenue', 22621], [':CostOfGoodsAndServicesSold', 'Cost of sales', -13497], [SGA, 'Selling, general and administrative expenses', -8240], [':GainLossOnDispositionOfAssets', 'Gains on sale of real estate', 48], [':RestructuringSettlementAndImpairmentProvisions', 'Impairment, restructuring and other costs', -230], [':GainLossRelatedToLitigationSettlement', 'Gain (Loss) from Litigation Settlement', 328], [OI, 'Operating income', 1030]];
// 0000027419-26-000016
const TARGET = [[SALES, 'Net sales', 104780], [':CostOfGoodsAndServicesSold', 'Cost of sales', 75511], [SGA, 'Selling, General and Administrative Expense', 21535], [DA, 'Depreciation and amortization (exclusive of depreciation included in cost of sales)', 2617], [OI, 'Operating income', 5117]];
// 0001437749-26-006133
const TG = [[SALES, 'Revenue', 616.287], [':CostOfGoodsAndServicesSold', 'Cost of revenue', 100.714], ['own:NonCashCompensationResearchAndDevelopmentExpenses', 'Noncash compensation', 16.618], [':OtherResearchAndDevelopmentExpense', 'Other research and development', 143.597], [RD, 'Total research and development', 160.215],
  ['own:NonCashCompensationSellingGeneralAndAdministrativeExpenses', 'Noncash compensation', 48.053], [':OtherSellingGeneralAndAdministrativeExpense', 'Other selling, general and administrative', 183.981], [SGA, 'Total selling, general and administrative', 232.034], [ALL, 'Total costs and expenses', 492.963], [OI, 'Operating income', 123.324]];
// 0000018230-26-000008: the interest expense of Financial Products has lost its amount in the data set
const CATERPILLAR = [[':Revenues', 'Total sales and revenues', 67589], [':CostOfRevenue', 'Cost of goods sold', 44752], [SGA, 'Selling, general and administrative expenses', 6985], [RD, 'Research and development expenses', 2148], [':FinancingInterestExpense', 'Interest expense of Financial Products', null], [':OtherOperatingIncomeExpenseNet', 'Other operating (income) expenses', 1194], [ALL, 'Total operating costs', 56438], [OI, 'Operating profit', 11151]];
// 0000078003-26-000026: the footnote "Exclusive of amortization of intangible assets" on the cost is not in the data set
const PFIZER = [[':RevenueFromCollaborativeArrangementExcludingRevenueFromContractWithCustomer', 'Alliance revenues', 9266], [':Revenues', 'Total revenues', 62579], [':CostOfGoodsAndServicesSold', 'Cost of sales', 16067], [SGA, 'Selling, informational and administrative expenses', 13794], [':ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost', 'Research and development expenses', 10437], [':ResearchAndDevelopmentAssetAcquiredOtherThanThroughBusinessCombinationWrittenOff', 'Acquired in-process research and development expenses', 1613],
  ['own:AmortizationOfIntangibleAssetsNotAssociatedWithSingleFunction', 'Amortization of intangible assets', 4874], ['own:RestructuringChargesAndAcquisitionRelatedCosts', 'Restructuring charges and certain acquisition-related costs', 1550], [':OtherNonoperatingIncomeExpense', 'Other (income)/deductionsnet', 6724], [':IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', 'Income from continuing operations before provision/(benefit) for taxes on income', 7520]];
// 0001018724-26-000004
const AMAZON = [[SALES, 'Total net sales', 716924], [':CostOfGoodsAndServicesSold', 'Cost of sales', 356414], ['own:FulfillmentExpense', 'Fulfillment', 109074], ['own:TechnologyAndInfrastructureExpense', 'Technology and infrastructure', 108521], [':MarketingExpense', 'Sales and marketing', 47129], [':GeneralAndAdministrativeExpense', 'General and administrative', 11172], [':OtherOperatingIncomeExpenseNet', 'Other operating expense (income), net', 4639], [ALL, 'Total operating expenses', 636949], [OI, 'Operating income', 79975]];
// 0000950170-24-123220, third quarter of 2024
const DNOW = [[SALES, 'Revenue', 606], [':CostOfGoodsAndServicesSold', 'Cost of products', 471], ['own:WarehousingSellingAndAdministrativeExpense', 'Warehousing, selling and administrative', 107], [':AssetImpairmentCharges', 'Impairment and other charges', 5], [OI, 'Operating profit', 23]];

test('one row that is the whole cost of revenue, directly behind the revenue', () => {
  assert.deepEqual([cost(ALPHABET), proof(ALPHABET)], [162535, 'whole-cost-of-revenue']);
  assert.equal(cost(but(MACYS, 'Other revenue', null)), -13497, 'printed with a minus');
  assert.equal(cost(TG), 100.714, 'a total of one kind of overhead stands for its rows');
  assert.equal(cost(TARGET), 75511, 'the row of the depreciation itself says that the cost of sales holds its own');
});
test('a printed total of several cost rows', () => {
  assert.deepEqual([cost(VALERO), proof(VALERO)], [117255, 'printed-total-cost-of-revenue']);
  assert.equal(cost(but(VALERO, 'Taxes other than income taxes', [, , 6420])), 'parts-of-the-cost-of-revenue-do-not-add-up');
  assert.equal(cost(but(VALERO, 'Total cost of sales', null)), 'only-part-of-the-cost-of-revenue-on-statement', 'the rows alone are not added up by us');
  assert.equal(cost(but(VALERO, 'Taxes other than income taxes', [, 'Selling expenses'])), 'total-cost-holds-overhead');
});
test('a row that names costs kept out of the printed total of the cost gives nothing', () => {
  // Delek, quarter to 9/2025 (0001628280-26-071515); Delek Logistics prints the same row, 2.9 in 2022 (0001552797-25-000019).
  const name = 'Operating expenses related to wholesale business (excluding depreciation and amortization presented below)';
  const DELEK = [[SALES, 'Net revenues', 2887], [':CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization', 'Cost of materials and other', 2165.7], ['dk:OperatingExpensesIncludingInCostOfSales', 'Operating expenses (excluding depreciation and amortization presented below)', 227.8], [':CostOfGoodsAndServicesSoldDepreciationAndAmortization', 'Depreciation and amortization', 95.8], [':CostOfRevenue', 'Total cost of sales', 2489.3],
    ['dk:OperatingExpensesExcludedFromCostOfSales', name, 3.5], [SGA, 'General and administrative expenses', 76.8], [DA, 'Depreciation and amortization', 5.5], [':AssetImpairmentCharges', 'Asset impairment', 16.3], [':OtherOperatingIncomeExpenseNet', 'Other operating expense (income), net', -0.1], [ALL, 'Total operating costs and expenses', 2591.3], [OI, 'Operating income (loss)', 295.7]];
  // The concept alone and the name alone say it (constructed); overhead by name stays overhead.
  for (const to of [[], [, 'Wholesale business'], ['dk:Row']]) assert.equal(cost(but(DELEK, name, to)), 'other-costs-beside-the-cost-of-revenue', String(to));
  assert.equal(cost(but(DELEK, name, [, 'Selling expenses'])), 2489.3);
});
test('a cost that leaves something out by name gives nothing', () => {
  // Neurocrine 0000914475-26-000054; Mueller Industries 0000089439-26-000008, where only the concept says it.
  assert.equal(cost(but(ALPHABET, 'Cost of revenues', [, 'Cost of revenues, excluding amortization of acquired intangible assets'])), 'cost-of-revenue-leaves-costs-out');
  assert.equal(cost(but(ALPHABET, 'Cost of revenues', [, 'Cost of revenues (exclusive of depreciation and amortization shown separately below)'])), 'cost-of-revenue-leaves-costs-out');
  assert.equal(cost([[SALES, 'Net sales', 4178.547], [':CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization', 'Cost of goods sold', 2966.083], [':DepreciationDepletionAndAmortization', 'Depreciation and amortization', 68.561], [SGA, 'Selling, general, and administrative expense', 248.651], [':GainLossOnSaleOfOtherAssets', 'Gain on disposal of assets, net', -25.878], [':AssetImpairmentCharges', 'Impairment charges', 3.735], [':InsuredEventGainLoss', 'Gain on insurance proceeds', -41.147], [OI, 'Operating income', 958.542]]), 'cost-of-revenue-leaves-costs-out');
  assert.equal(cost([ALPHABET[0], [':CostsAndExpensesAbstract', 'Costs and expenses (exclusive of depreciation shown below):', null], ...ALPHABET.slice(1)]), 'cost-of-revenue-leaves-costs-out', 'a heading speaks for its rows');
  assert.equal(cost(but(ALPHABET, 'Cost of revenues', [, 'Cost of revenues, net of amortization of acquired intangible assets'])), 'cost-of-revenue-leaves-costs-out');
});
test('depreciation or amortisation printed apart refuses the cost, whatever its name says', () => {
  assert.equal(cost(PFIZER), 'depreciation-or-amortization-printed-apart');
  assert.equal(cost(but(TARGET, 'Depreciation and amortization (exclusive of depreciation included in cost of sales)', [, 'Depreciation and amortization'])), 'depreciation-or-amortization-printed-apart');
});
test('another cost of what was sold beside the row, or a row nobody knows', () => {
  assert.equal(cost(AMAZON), 'other-costs-beside-the-cost-of-revenue', 'fulfillment');
  assert.equal(cost(DNOW), 'other-costs-beside-the-cost-of-revenue', 'warehousing: 2026 it was moved into the cost');
  assert.equal(cost(but(DNOW, 'Warehousing, selling and administrative', [, 'Selling and administrative'])), 471);
  for (const label of ['Occupancy', 'Royalties', 'Cost of licenses', 'Shipping and handling']) assert.equal(cost(but(ALPHABET, 'Research and development', ['own:X', label])), 'other-costs-beside-the-cost-of-revenue', label);
  assert.equal(cost(but(ALPHABET, 'Research and development', [':OtherCostOfOperatingRevenue', 'Other'])), 'other-costs-beside-the-cost-of-revenue', 'only the concept names a cost');
  assert.equal(cost(but(ALPHABET, 'Research and development', ['own:X', 'Flight equipment'])), 'row-beside-the-cost-not-understood');
});
test('a cost of goods or of services alone needs a revenue that is nothing else', () => {
  const alnylam = [[SALES, 'Total revenues', 3713.937], [':CostOfGoodsAndServicesSold', 'Cost of goods sold', 677.166], [RD, 'Research and development', 1319.775], [SGA, 'Selling, general and administrative', 1210.713], [ALL, 'Total operating costs and expenses', 3207.654], [OI, 'Income (loss) from operations', 506.283]];
  assert.equal(cost(alnylam), 'cost-of-goods-or-services-only', 'Alnylam: collaborations and royalties have a cost of their own');
  assert.equal(cost(but(alnylam, 'Total revenues', [, 'Net product sales'])), 677.166);
});
test('income of another kind in the revenue, costs above the cost, no overhead at all', () => {
  assert.equal(cost([[':PremiumsEarnedNet', 'Premiums', 134751], [':NetInvestmentIncome', 'Net investment income', 2233], [':Revenues', 'Total revenues', 402067], [':CostOfGoodsAndServicesSold', 'Cost of products sold', 221167], [':PolicyholderBenefitsAndClaimsIncurredNet', 'Health care costs', 125538], [':OtherCostAndExpenseOperating', 'Operating expenses', 44977], [':GoodwillImpairmentLoss', 'Goodwill impairment', 5725], [ALL, 'Total operating costs', 397407], [OI, 'Operating income', 4660]]), 'revenue-holds-finance-income', 'CVS');
  assert.equal(cost([ALPHABET[0], ['own:Labor', 'Field compensation', 1000], ...ALPHABET.slice(1)]), 'costs-above-the-cost-of-revenue');
  assert.equal(cost([[SALES, 'Total revenue', 113.288], [':CostOfGoodsAndServicesSold', 'Cost of sales', 0.753], [RD, 'Research and development', null], [SGA, 'Selling, general and administrative', null], [ALL, 'Total operating costs and expenses', 369.315], [OI, 'Loss from operations', -256.027]]), 'cost-of-revenue-without-overhead', 'ImmunityBio');
});
test('income beside the sales in the revenue leaves the line empty', () => {
  assert.equal(cost(MACYS), 'revenue-holds-other-income', 'credit cards');
  // Walmart 0000104169-26-000055.
  assert.equal(cost(but(MACYS, 'Other revenue', [, 'Membership and other income'])), 'revenue-holds-other-income');
  // Constructed: rows above the total, and the total's own name.
  const total = [':Revenues', 'Total revenue', 23863], with1 = (name) => [[SALES, 'Net sales', 23006], ['own:Row', name, 857], total, ...MACYS.slice(3)];
  for (const name of ['Credit card revenues, net', 'Equity in earnings', 'Gain on sale', 'Membership fees', 'Net gains on sales of assets', 'Hedge and other income', 'Share of results of joint ventures']) assert.equal(cost(with1(name)), 'revenue-holds-other-income', name);
  assert.equal(cost(but(ALPHABET, 'Revenues', [, 'Revenues, including membership fees'])), 'revenue-holds-other-income');
  assert.equal(cost(but(ALPHABET, 'Revenues', [, 'Sales and other operating revenues'])), 162535, 'LyondellBasell 0001489393-26-000012');
  // Only the page divides the revenue. ADP 0000008670-26-000044, BJ's 0001531152-26-000086, Cintas 0000723254-26-000028 (each part has its cost).
  const divided = (rows, ...parts) => { const s = income(rows); s[0].divided = parts.map(([concept, part, v, axis = 'srt_ProductOrServiceAxis']) => ({ concept: 'us-gaap' + concept, part, axis, values: { [K]: v * 1e6 } })); const x = printedLines(s)('costOfRevenue', K); return x.rows ? x.rows[0].values[K] / 1e6 : [x.reason, x.label]; };
  assert.deepEqual(divided(ALPHABET, [':Revenues', 'Revenues, other than interest on funds held for clients', 300000], [':Revenues', 'Interest on funds held for clients', 100000]), ['revenue-holds-finance-income', 'Revenues, other than interest on funds held for clients']);
  assert.deepEqual(divided(ALPHABET, [':Revenues', 'Financial Services', 100000, 'us-gaap_StatementBusinessSegmentsAxis'])[0], 'revenue-holds-finance-income');
  assert.deepEqual(divided(ALPHABET, [':Revenues', 'Net sales', 300000], [':Revenues', 'Membership fee income', 100000]), ['revenue-holds-other-income', 'Membership fee income']);
  assert.equal(divided(ALPHABET, [':Revenues', 'Uniform Rental and Facility Services', 300000], [':Revenues', 'Other', 100000], [':CostOfRevenue', 'Other', 50000]), 162535);
  assert.deepEqual(divided(ALPHABET, [':CostOfRevenue', 'Interest', 5]), 162535, 'a part of another row says nothing about the revenue');
  // Alphabet's own hedges belong to the revenue; the same row with other income in its name does not (constructed).
  assert.equal(divided(ALPHABET, [':Revenues', 'Hedging gains (losses)', -127]), 162535);
  assert.deepEqual(divided(ALPHABET, [':Revenues', 'Hedge and other income', 127]), ['revenue-holds-other-income', 'Hedge and other income']);
  // Dutch Bros, 2025 (0001866581-26-000006): the page divides the revenue by segment only, the cost not at all. Constructed: the cost beside it, and a part by country.
  const SEGMENT = 'us-gaap_StatementBusinessSegmentsAxis', BROS = [[SALES, 'Total revenues', 1638.159], [':CostOfGoodsAndServicesSold', 'Cost of sales', 1214.213], [SGA, 'Selling, general and administrative', 262.766], [ALL, 'Total costs and expenses', 1476.979], [OI, 'Income from operations', 161.18]];
  const shops = [SALES, 'Company-operated shops', 1509.329, SEGMENT], franchise = (axis) => [SALES, 'Franchising and other', 128.83, axis];
  assert.equal(cost(BROS), 1214.213);
  assert.deepEqual(divided(BROS, shops, franchise(SEGMENT)), ['revenue-holds-other-income', 'Franchising and other']);
  assert.equal(divided(BROS, shops, franchise(SEGMENT), [':CostOfGoodsAndServicesSold', 'Franchising and other', 40, SEGMENT]), 1214.213, 'its own part of the cost is printed');
  assert.equal(divided(BROS, franchise('srt_StatementGeographicalAxis')), 1214.213, 'a split by country says nothing about the kind of income');
  // fromPage hands the parts on and makes no row of them; a subsidiary is no part.
  const page = { unit: 1e6, columns: [K], rows: [{ concept: 'us-gaap:Revenues', label: 'Revenues', values: [5490.7], member: false }, { concept: 'us-gaap:Revenues', label: 'Revenues', values: [329.3], member: true, axis: 'srt_ProductOrServiceAxis', part: 'Interest on funds held for clients' }, { concept: 'us-gaap:Revenues', label: 'Revenues', values: [10], member: true, axis: 'dei_LegalEntityAxis', part: 'Interest Corp' }] };
  assert.deepEqual([fromPage(page, 'income').rows.length, fromPage(page, 'income').divided.map((d) => [d.part, d.values[K]]), fromPage(page, 'cash').divided], [1, [['Interest on funds held for clients', 329.3e6]], undefined]);
});
test('a revenue after excise tax counts, a revenue under another definition does not', () => {
  const taxed = [[':RevenueFromContractWithCustomerIncludingAssessedTax', 'Sales', 1100], [':ExciseAndSalesTaxes', 'Excise taxes', 100], [SALES, 'Net sales', 1000], [':CostOfGoodsAndServicesSold', 'Cost of sales', 400], [SGA, 'Selling, general and administrative', 350], [OI, 'Operating income', 250]];
  const revenue = printedLines(income(taxed))('revenue', K);
  assert.deepEqual([revenue.definition, cost(taxed)], ['after-excise-tax', 400]);
  const lent = [[':Revenues', 'Total revenues', 1000], [':InterestExpense', 'Interest expense', 100], [':RevenuesNetOfInterestExpense', 'Net revenues', 900], [':CostOfRevenue', 'Cost of revenue', 400], [SGA, 'Selling, general and administrative', 350], [OI, 'Operating income', 150]];
  assert.deepEqual([printedLines(income(lent))('revenue', K).definition, cost(lent)], ['before-interest-expense', 'revenue-under-another-definition']);
});
test('the statement must add up with the cost, so that no row stands beside it unread', () => {
  assert.equal(cost(CATERPILLAR), 'costs-do-not-add-up');
  assert.equal(cost(but(ALPHABET, 'General and administrative', null)), 'costs-do-not-add-up');
  assert.equal(cost(ALPHABET.slice(0, 5)), 'costs-without-a-total');
  // Knowles 0001587523-23-000081, third quarter of 2022: 28.1 are missing between the cost and the gross profit; the total holds the overhead alone.
  assert.equal(cost([[':Revenues', 'Revenues', 178.2], [':CostOfRevenue', 'Cost of goods sold', 110.1], [RD, 'Research and development expenses', 19.3], [SGA, 'Selling and administrative expenses', 32.6], [':RestructuringCharges', 'Restructuring charges', 2.7], [':OperatingExpenses', 'Operating expenses', 54.6], [OI, 'Operating earnings (loss)', -14.6]]), 'costs-do-not-add-up');
  assert.equal(cost([[':Revenues', 'Revenues', 178.2], [':CostOfRevenue', 'Cost of goods sold', 138.2], [RD, 'Research and development expenses', 19.3], [SGA, 'Selling and administrative expenses', 32.6], [':RestructuringCharges', 'Restructuring charges', 2.7], [':OperatingExpenses', 'Operating expenses', 54.6], [OI, 'Operating earnings (loss)', -14.6]]), 138.2);
  assert.equal(cost([[':Revenues', 'Revenues', 178.2], [':CostOfRevenue', 'Cost of goods sold', 138.2], [RD, 'Research and development expenses', 19.3], [SGA, 'Selling and administrative expenses', 32.6], [':RestructuringCharges', 'Restructuring charges', 2.7], [':OperatingExpenses', 'Operating expenses', 74.6], [OI, 'Operating earnings (loss)', -34.6]]), 'costs-do-not-add-up', 'twenty of the overhead have no row');
});

const FILINGS = [['q225', '10-Q', '2025-08-05', [['2025-04-01', '2025-06-30', 3, 1], ['2025-01-01', '2025-06-30', 6, 2]]], ['q325', '10-Q', '2025-11-05', [['2025-07-01', '2025-09-30', 3, 1], ['2025-01-01', '2025-09-30', 9, 3]]], ['q125', '10-Q', '2025-05-05', [['2025-01-01', '2025-03-31', 3, 1]]], ['k25', '10-K', '2026-02-20', [['2025-01-01', '2025-12-31', 12, 4.2]]]];
/** A firm with nine months and a year; `change(rows, accn, months)` alters the rows [concept, label, amount in millions] of one column of a filing. */
function firmInput(change = (rows) => rows, more = []) {
  const facts = {}, prints = {};
  const base = (scale) => [[':Revenues', 'Revenue', 1000 * scale], [':CostOfRevenue', 'Cost of revenue', 400 * scale], [SGA, 'Selling, general and administrative', 350 * scale], [ALL, 'Total costs and expenses', 750 * scale], [OI, 'Income from operations', 250 * scale], [':NetIncomeLoss', 'Net income', 200 * scale]];
  for (const [accn, form, filed, cols] of [...FILINGS, ...more]) {
    const rows = new Map();
    for (const [start, end, months, scale] of cols) for (const [concept, label, v] of change(base(scale), accn, months)) {
      const key = end.slice(0, 7).replace('-', '') + '|' + months, name = concept.slice(1), r = rows.get(name) || { concept: 'us-gaap:' + name, label, values: {} };
      r.values[key] = v * 1e6; rows.set(name, r); ((facts[name] ||= { units: { USD: [] } }).units.USD).push({ start, end, val: v * 1e6, accn, form, filed });
    }
    prints[accn] = [{ kind: 'income', tol: 5e5, rows: [...rows.values()] }];
  }
  return { facts: { 'us-gaap': facts }, prints };
}
const firm = (...a) => { const { facts, prints } = firmInput(...a); return officialStatements({ cik: 1, facts }, { asOf: '2026-03-31', prints }); };
const gross = (row) => [row.grossProfit.value === null ? row.grossProfit.reason : row.grossProfit.value / 1e6, row.grossProfit.derivation, row.grossProfit.calculated];
test('the figure of a year and of its quarters says that it is calculated, from the two rows of the same filings', () => {
  const o = firm(), y = o.years[0].grossProfit, [q4, q3] = o.quarters;
  assert.deepEqual(gross(o.years[0]), [2520, 'revenue-less-cost-of-revenue', true]);
  assert.deepEqual([y.from, y.accn, y.concept, y.label, y.uncertainty, y.terms.map((t) => t.value / 1e6)], ['reported-year', 'k25', 'Revenues - CostOfRevenue', 'Revenue - Cost of revenue', 1e6, [4200, 1680]]);
  assert.deepEqual([gross(q3), q3.grossProfit.from], [[600, 'revenue-less-cost-of-revenue', true], 'reported-3M']);
  assert.deepEqual([gross(q4), q4.grossProfit.from, q4.grossProfit.pairs, q4.grossProfit.uncertainty], [[720, 'revenue-less-cost-of-revenue', true], 'year-minus-9M', ['k25', 'q325'], 2e6], 'year less nine months, both rounded twice');
  assert.deepEqual([o.derived.ttm.grossProfit.value / 1e6, o.derived.ttm.grossProfit.derivation, o.derived.ttm.grossProfit.calculated, o.derived.margins.gross.value, o.derived.margins.gross.calculated], [2520, 'calculated-year', true, 60, true]);
});
test('a printed gross profit wins and is never marked', () => {
  const o = firm((rows, accn) => (accn === 'k25' || accn === 'q325' ? [...rows.slice(0, 2), [':GrossProfit', 'Gross profit', rows[0][2] * 0.6], ...rows.slice(2)] : rows));
  assert.deepEqual([gross(o.years[0]), ...o.quarters.slice(0, 3).map(gross)], [[2520, 'reported-year', undefined], [720, 'year-minus-9M', undefined], [600, 'reported-3M', undefined], [600, 'revenue-less-cost-of-revenue', true]]);
  assert.deepEqual([o.derived.ttm.grossProfit.derivation, o.derived.ttm.grossProfit.calculated], ['printed-year', undefined]);
  // Printed, but not as filed: that is no row that is missing.
  const { facts, prints } = firmInput((rows, accn) => (accn === 'k25' ? [...rows.slice(0, 2), [':GrossProfit', 'Gross profit', 2520], ...rows.slice(2)] : rows));
  facts['us-gaap'].GrossProfit.units.USD[0].val = 2600e6;
  const bad = officialStatements({ cik: 1, facts }, { asOf: '2026-03-31', prints }).years[0].grossProfit;
  assert.deepEqual([bad.value, bad.reason, bad.costOfRevenue], [null, 'printed-and-filed-figure-differ', undefined]);
});
test('a rounded difference that is too rough stays empty', () => {
  const o = firm((rows) => rows.map(([c, l, v]) => [c, l, c === ':CostOfRevenue' ? v * 2.4 : c === SGA ? v * 0.1 : c === ALL ? v / 750 * 995 : c === OI ? v / 50 : v]));
  assert.deepEqual([gross(o.quarters[1])[0], gross(o.years[0])[0]], ['rounding-uncertainty-too-large', 168], '40 with one million of uncertainty, 168 with the same');
});
test('twelve months of four calculated quarters are rounded as their revenues and costs are', () => {
  const t = firm(undefined, [['q126', '10-Q', '2026-03-30', [['2026-01-01', '2026-03-31', 3, 1]]]]).derived.ttm;
  assert.deepEqual([t.grossProfit.value / 1e6, t.grossProfit.derivation, t.grossProfit.calculated], [2520, 'sum-of-four-quarters', true]);
  assert.equal(t.grossProfit.uncertainty, 2 * t.revenue.uncertainty);
});
test('twelve months join no calculated quarter of the newest filing with quarters it speaks against, as those of the revenue', () => {
  // The nine months of the newer filing leave 950 for a third quarter that it prints as 1,000.
  const o = firm((rows, accn, months) => (accn === 'q325' && months === 9 ? rows.map(([c, l, v]) => [c, l, v / 3 * 2.95]) : rows), [['k25b', '10-K', '2026-02-20', [['2025-10-01', '2025-12-31', 3, 1.2]]], ['q126', '10-Q', '2026-03-30', [['2026-01-01', '2026-03-31', 3, 1]]]]);
  const third = o.quarters.find((q) => q.end === '2025-09-30');
  assert.deepEqual([gross(third), third.revenue.settledByNewestFiling, third.grossProfit.settledByNewestFiling], [[600, 'revenue-less-cost-of-revenue', true], true, true]);
  assert.match(o.derived.ttm.revenue.reason, /later-filing-gives-another-sum$/);
  assert.equal(o.derived.ttm.grossProfit.reason, o.derived.ttm.revenue.reason);
});
test('it falls with its revenue, and the newest report decides about the cost too', () => {
  // The quarters give the gross profit of the year, but not its revenue.
  const c = (value) => ({ value, start: '2025-01-01', concept: 'X' }), g = (value) => ({ ...c(value), calculated: true }), quarters = ['2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31'].map((end) => ({ end, revenue: c(100e6), grossProfit: g(60e6) })), years = [{ end: '2025-12-31', revenue: c(420e6), grossProfit: g(240e6) }];
  checkYearSums(years, quarters);
  assert.deepEqual([...years, ...quarters].map((r) => r.grossProfit.reason), Array(5).fill('revenue:quarters-do-not-add-up-to-the-year'));
  // A quarter that is a year under the dates of its last quarter (L3Harris) falls with every line of its report.
  const q = [{ end: '2025-12-31', revenue: { value: 400, form: '10-K', derivation: 'reported-3M', accn: 'k' }, grossProfit: { value: 100, form: '10-K', derivation: 'revenue-less-cost-of-revenue', from: 'reported-3M', calculated: true, accn: 'k' } }];
  quartersNearYear(q, [{ end: '2024-12-31', revenue: { value: 390 } }]);
  assert.deepEqual([q[0].revenue.reason, q[0].grossProfit.reason], Array(2).fill('quarter-as-large-as-a-year'));
  // A later annual report restates the revenue and names another cost beside: its word counts, the cost of the first report does not stand in.
  const later = firm((rows, accn) => (accn === 'k26' ? rows.map((r) => [r[0], r[0] === SGA ? 'Selling and fulfillment' : r[1], r[0] === ':Revenues' ? 4300 : r[2]]) : rows), [['k26', '10-K', '2026-03-25', [['2025-01-01', '2025-12-31', 12, 4.2]]]]).years[0];
  assert.deepEqual([later.revenue.value / 1e6, later.grossProfit.value, later.grossProfit.costOfRevenue], [4300, null, 'other-costs-beside-the-cost-of-revenue']);
});
test('no calculation for a firm of which one filing speaks against the cost', () => {
  const reason = (o) => [...new Set([...o.years, ...o.quarters].map((r) => r.grossProfit.costOfRevenue ?? r.grossProfit.derivation))];
  const named = firm((rows, accn) => (accn === 'q325' ? rows.map((r) => (r[0] === ':CostOfRevenue' ? [r[0], 'Cost of revenue, excluding amortization of acquired intangible assets', r[2]] : r)) : rows));
  assert.deepEqual(new Set(reason(named)), new Set(['another-filing:cost-of-revenue-leaves-costs-out', 'cost-of-revenue-leaves-costs-out']), 'Neurocrine');
  // Aurinia printed the amortisation apart in one annual report only; Incyte called the same cost "Cost of product revenues"; a wait for another page says nothing.
  const once = (edit) => reason(firm((rows, accn) => (accn === 'q125' ? edit(rows) : rows)));
  assert.ok(once((rows) => [...rows.slice(0, 2), [SGA, 'Selling, general and administrative', rows[2][2] - 10], [':AmortizationOfIntangibleAssets', 'Amortization of intangible assets', 10], ...rows.slice(3)]).every((r) => /depreciation-or-amortization-printed-apart$/.test(r)));
  assert.ok(once((rows) => rows.map((r) => (r[0] === ':CostOfRevenue' ? [r[0], 'Cost of product revenues', r[2]] : r))).every((r) => /cost-of-goods-or-services-only$/.test(r)));
  assert.ok(once((rows) => rows.filter((r) => r[0] !== SGA)).includes('revenue-less-cost-of-revenue'), 'costs that do not add up are no word about the cost');
  // Maravai restated the revenue of the period, 202.8 to 202.6: the printed gross profit is another one all the same.
  const restated = (gp) => firm((rows, accn) => (accn === 'q226' ? [[':Revenues', 'Revenue', 998], [':CostOfRevenue', 'Cost of revenue', 998 - gp], [':GrossProfit', 'Gross profit', gp], [SGA, 'Selling, general and administrative', gp - 250], [OI, 'Income from operations', 250], [':NetIncomeLoss', 'Net income', 200]] : rows), [['q226', '10-Q', '2026-03-30', [['2025-04-01', '2025-06-30', 3, 1]]]]);
  assert.deepEqual(reason(restated(585)).filter((r) => r && !/^reported|^year-minus/.test(r)), ['printed-gross-profit-is-another']);
  // DNOW: the next year prints a gross profit for the second quarter of 2025, 129 where revenue less the old cost gives 144.
  const later = (gp) => firm((rows, accn) => (accn === 'q226' ? [[':Revenues', 'Revenue', 1000], [':CostOfRevenue', 'Cost of revenue', 1000 - gp], [':GrossProfit', 'Gross profit', gp], [SGA, 'Selling, general and administrative', gp - 250], [OI, 'Income from operations', 250], [':NetIncomeLoss', 'Net income', 200]] : rows), [['q226', '10-Q', '2026-03-30', [['2025-04-01', '2025-06-30', 3, 1]]]]);
  assert.deepEqual(reason(later(585)).filter((r) => r !== 'reported-3M'), ['printed-gross-profit-is-another']);
  assert.deepEqual(reason(later(600)).filter((r) => r !== 'reported-3M'), ['revenue-less-cost-of-revenue']);
});
test('each word against the cost or the revenue in one filing speaks for the firm', () => {
  // Constructed: the first quarter's report alone is changed, the year must fall with it.
  const AT = { ':Revenues': 0, ':CostOfRevenue': 1, [SGA]: 2 }, one = (edit) => firm((rows, accn) => (accn === 'q125' ? edit(rows) : rows)).years[0].grossProfit;
  const label = (concept, to) => (rows) => rows.map((r, i) => (i === AT[concept] ? [r[0], to, r[2]] : r)), aside = (name, concept = 'x:Row') => (rows) => [...rows.slice(0, 2), [':' + concept.slice(2), name, 10], [SGA, rows[2][1], rows[2][2] - 10], ...rows.slice(3)];
  const above = (name) => (rows) => [[':Part', 'Product sales', rows[0][2] - 10], [':More', name, 10], ...rows];
  for (const [reason, edit] of [
    ['cost-of-revenue-leaves-costs-out', label(':CostOfRevenue', 'Cost of revenue, excluding depreciation')],
    ['depreciation-or-amortization-printed-apart', aside('Depreciation and amortization')],
    ['other-costs-beside-the-cost-of-revenue', aside('Fulfillment')],
    ['costs-above-the-cost-of-revenue', (rows) => [rows[0], [':Labor', 'Field compensation', 10], rows[1], [SGA, rows[2][1], rows[2][2] - 10], ...rows.slice(3)]],
    ['cost-of-goods-or-services-only', label(':CostOfRevenue', 'Cost of product revenues')],
    ['only-part-of-the-cost-of-revenue-on-statement', label(':CostOfRevenue', 'Cost of subscriptions')],
    ['cost-of-revenue-under-another-name', label(':CostOfRevenue', 'Direct costs')],
    ['total-cost-holds-overhead', (rows) => [rows[0], [':Goods', 'Goods', rows[1][2] - 10], [':Admin', 'General and administrative, stores', 10], [rows[1][0], 'Total cost of revenue', rows[1][2]], ...rows.slice(2)]],
    ['revenue-holds-finance-income', above('Interest on funds held for clients')],
    ['revenue-holds-other-income', above('Membership fees')],
  ]) assert.deepEqual([one(edit).value, one(edit).costOfRevenue], [null, 'another-filing:' + reason], reason);
});
test('a cost filed as the cost of revenue under another name refuses the firm, a gross profit that an older filing prints stays', () => {
  // Ziff Davis, quarter to 9/2023: "Cost of revenues" 55.526 in 0001084048-23-000087, "Direct costs" 55.5 in 0001084048-24-000079; 0001084048-26-000052 prints depreciation and amortization of 45.682 apart.
  const ZIFF = [[':Revenues', 'Total revenues', 340.985], [':CostOfRevenue', 'Cost of revenues', 55.526], [':SellingAndMarketingExpense', 'Sales and marketing', 125.1], [RD, 'Research, development, and engineering', 17.6], [':GeneralAndAdministrativeExpense', 'General and administrative', 99.3], [':GoodwillImpairmentLoss', 'Goodwill impairment on business', 56.9], [':OperatingCostsAndExpenses', 'Total operating costs and expenses', 354.426], [OI, '(Loss) income from operations', -13.441]];
  assert.deepEqual([cost(ZIFF), cost(but(ZIFF, 'Cost of revenues', [, 'Direct costs']))], [55.526, 'cost-of-revenue-under-another-name']);
  // Constructed: each concept of a cost of revenue says it, another concept says nothing.
  for (const concept of [':CostOfRevenue', ':CostOfGoodsAndServicesSold', ':CostOfGoodsSold', ':CostOfServices']) assert.equal(cost(but(ZIFF, 'Cost of revenues', [concept, 'Direct costs'])), 'cost-of-revenue-under-another-name', concept);
  assert.equal(cost(but(ZIFF, 'Cost of revenues', [':DirectOperatingCosts', 'Direct costs'])), 'not-on-statement');
  const direct = (rows, accn) => (accn === 'k26' ? rows : rows.map((r) => (accn === 'q325' && r[0] === ':CostOfRevenue' ? [r[0], 'Direct costs', r[2]] : r)));
  const printed = (gp) => firm((rows, accn) => (accn === 'k25' ? [...rows.slice(0, 2), [':GrossProfit', 'Gross profit', gp], ...rows.slice(2)] : direct(rows, accn)), [['k26', '10-K', '2026-03-25', [['2025-01-01', '2025-12-31', 12, 4.2]]]]);
  const o = printed(2520);
  assert.deepEqual([gross(o.years[0]), o.years[0].grossProfit.accn, o.quarters.some((q) => q.grossProfit.calculated)], [[2520, 'reported-year', undefined], 'k25', false]);
  // `edit` changes the filings that print no gross profit; the annual report k25 prints 2,520 for its year.
  const year = (edit, more = [['k26', '10-K', '2026-03-25', [['2025-01-01', '2025-12-31', 12, 4.2]]]]) => gross(firm((rows, accn, months) => (accn === 'k25' ? [...rows.slice(0, 2), [':GrossProfit', 'Gross profit', 2520], ...rows.slice(2)] : edit(rows, accn, months)), more).years[0])[0];
  const named = (rows, name) => rows.map((r) => (r[0] === ':CostOfRevenue' ? [r[0], name, r[2]] : r)), restated = (by) => (rows, accn) => direct(rows, accn).map((r) => (accn === 'k26' && [':Revenues', OI].includes(r[0]) ? [r[0], r[1], r[2] + by] : r));
  assert.equal(year(direct), 2520);
  // Timken 2021 and 2022: the newest report with the revenue of the year has no cost under a known name, that of an older report does not answer for it.
  assert.equal(year((rows, accn) => (accn === 'k26' ? named(rows, 'Direct costs') : rows)), 'not-on-statement');
  // The newest revenue less its cost is another amount, by two million more than the printed units allow.
  assert.deepEqual([year(restated(-1)), year(restated(-2))], [2520, 'not-on-statement']);
  // Applied Digital, year to 5/2023: 11.004 stands in 0001144879-23-000176 only. An older quarter prints depreciation apart, which speaks against the cost whatever the newest filing calls it.
  const worn = (rows) => [...rows.slice(0, 2), [DA, 'Depreciation and amortization', 10], [SGA, rows[2][1], rows[2][2] - 10], ...rows.slice(3)];
  for (const [apart, other] of [['q125', 'q325'], ['q325', 'q125']]) assert.equal(year((rows, accn) => (accn === apart ? worn(rows) : accn === other ? named(rows, 'Direct costs') : rows)), 'not-on-statement', apart);
  // A still later filing cuts the costs of another period otherwise: the older cost of the year is another figure, as without the other name.
  const recut = (rows, accn) => (accn === 'q126' ? rows.map((r) => (r[0] === ':CostOfRevenue' ? [r[0], r[1], r[2] + 100] : r[0] === SGA ? [r[0], r[1], r[2] - 100] : r)) : direct(rows, accn));
  assert.equal(year(recut, [['k26', '10-K', '2026-03-25', [['2025-01-01', '2025-12-31', 12, 4.2]]], ['q126', '10-Q', '2026-03-30', [['2025-01-01', '2025-03-31', 3, 1]]]]), 'not-on-statement');
});
test('a total of revenue that another filing calls sales, or a revenue filed as not from customers, gives none', () => {
  // Target, year to 2/2024: 107,412 is "Total revenue" in 0000027419-24-000032 and "Net sales" in 0000027419-26-000016.
  const why = (first, second) => [...new Set(firm((rows, accn) => rows.map((r) => (r[0] === ':Revenues' ? [r[0], accn === 'k26' ? second : first, r[2]] : r)), [['k26', '10-K', '2026-03-25', [['2025-01-01', '2025-12-31', 12, 4.2]]]]).years.map((y) => y.grossProfit.costOfRevenue ?? y.grossProfit.value / 1e6))];
  assert.deepEqual([why('Total revenue', 'Net sales'), why('Net sales', 'Total revenue')], Array(2).fill(['revenue-total-called-sales-elsewhere']));
  assert.deepEqual([why('Total revenue', 'Revenue'), why('Total net sales', 'Net sales'), why('Revenue', 'Net sales')], Array(3).fill([2520]));
  // Western Union, 2025 (0001193125-26-061340): 171.1 of 4,050.7 are RevenueNotFromContractWithCustomerOther. Alphabet, 2025: hedges of -127 of 402,836.
  const filed = (share, concept) => { const f = firmInput(); f.facts['us-gaap'][concept] = { units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: Math.round(4200e6 * share), accn: 'k25', form: '10-K', filed: '2026-02-20' }] } }; const y = officialStatements({ cik: 1, facts: f.facts }, { asOf: '2026-03-31', prints: f.prints }).years[0].grossProfit; return y.costOfRevenue ?? y.value / 1e6; };
  assert.deepEqual([filed(171.1 / 4050.7, 'RevenueNotFromContractWithCustomerOther'), filed(171.1 / 4050.7, 'RevenueNotFromContractWithCustomer'), filed(-127 / 402836, 'RevenueNotFromContractWithCustomer')], ['revenue-not-from-customers', 'revenue-not-from-customers', 2520]);
  // The limit is one percent, either way. Leidos: 118 of 11,094 in 2019 (0001336920-20-000023); a loss of the same size and 0.8 percent are constructed.
  const beside = (share) => filed(share, 'RevenueNotFromContractWithCustomer');
  assert.deepEqual([beside(118 / 11094), beside(-118 / 11094), beside(0.008)], ['revenue-not-from-customers', 'revenue-not-from-customers', 2520]);
  // The gap between the total and the revenue from customers counts alike. Universal, year to 3/2026 (0001628280-26-039511) and quarter to 9/2024 (0000102037-25-000018).
  const customers = (share) => filed(share, 'RevenueFromContractWithCustomerExcludingAssessedTax');
  assert.deepEqual([customers(2885.078 / 2924.47), customers(2 - 2885.078 / 2924.47), customers(708.368 / 710.762), customers(1)], ['revenue-not-from-customers', 'revenue-not-from-customers', 2520, 2520]);
  // A total that is itself filed as revenue from customers differs from the other one by a tax (constructed: 3 percent).
  const taxed = firmInput(), us = taxed.facts['us-gaap'], gross1 = 'RevenueFromContractWithCustomerIncludingAssessedTax', net1 = 'RevenueFromContractWithCustomerExcludingAssessedTax';
  us[gross1] = us.Revenues; delete us.Revenues;
  for (const [x] of Object.values(taxed.prints)) for (const r of x.rows) if (r.concept === 'us-gaap:Revenues') r.concept = 'us-gaap:' + gross1;
  us[net1] = { units: { USD: us[gross1].units.USD.filter((f) => f.accn === 'k25').map((f) => ({ ...f, val: f.val * 0.97 })) } };
  assert.equal(gross(officialStatements({ cik: 1, facts: taxed.facts }, { asOf: '2026-03-31', prints: taxed.prints }).years[0])[0], 2520);
  // Only the same amount under both names says it: here the later report restates the total by 20.
  const moved = firm((rows, accn) => rows.map((r) => (r[0] === ':Revenues' ? [r[0], accn === 'k26' ? 'Net sales' : 'Total revenue', r[2] - (accn === 'k26' ? 20 : 0)] : r[0] === OI && accn === 'k26' ? [r[0], r[1], r[2] - 20] : r)), [['k26', '10-K', '2026-03-25', [['2025-01-01', '2025-12-31', 12, 4.2]]]]);
  assert.equal(gross(moved.years[0])[0], 2500);
});
test('a page with the parts of the revenue that was not read refuses every filing of the firm', () => {
  // ADP: the interest on client funds stands on two pages only; with one of them broken the figures of the other filings must not come back.
  const f = firmInput(); f.prints.q125[0].partsNotRead = { page: 'R4.htm', why: 'no table' };
  const o = officialStatements({ cik: 1, facts: f.facts }, { asOf: '2026-03-31', prints: f.prints });
  assert.deepEqual([...new Set([...o.years, ...o.quarters].map((r) => r.grossProfit.value ?? r.grossProfit.costOfRevenue))], ['page-with-the-parts-of-the-revenue-not-read']);
  assert.deepEqual([o.years[0].revenue.value / 1e6, o.years[0].operatingIncome.value / 1e6], [4200, 1050]);
  // KLA 0000319201-26-000034: a filing kept as pages only, whose list holds an error text, has no statement but the mark.
  const bare = firmInput(); bare.prints.q125 = [{ kind: 'income', rows: [], partsNotRead: { page: 'FilingSummary.xml', why: 'no income statement listed' } }];
  const b = officialStatements({ cik: 1, facts: bare.facts }, { asOf: '2026-03-31', prints: bare.prints });
  assert.deepEqual([b.years[0].grossProfit.value, b.years[0].grossProfit.costOfRevenue, b.years[0].revenue.value / 1e6], [null, 'page-with-the-parts-of-the-revenue-not-read', 4200]);
});
test('the terms of a calculated figure name its own filing', () => {
  // Target, quarter to 11/2025: figure and cost from 0000027419-26-000053, the revenue was named after 0000027419-25-000126. Air Products, year to 9/2024: figure 0000002969-24-000056, both terms 0000002969-26-000050.
  const again = [['k26', '10-K', '2026-03-25', [['2025-01-01', '2025-12-31', 12, 4.2]]], ['a325', '10-Q/A', '2025-11-20', [['2025-07-01', '2025-09-30', 3, 1], ['2025-01-01', '2025-09-30', 9, 3]]]];
  const o = firm(undefined, again), cells = [...o.years, ...o.quarters].map((r) => r.grossProfit).filter((g) => g.calculated);
  assert.deepEqual([o.years[0].revenue.accn, o.years[0].grossProfit.accn, cells.length > 3, cells.some((g) => g.terms[0].parts)], ['k26', 'k25', true, true]);
  for (const g of cells) assert.deepEqual(g.terms.map((t) => [t.accn, t.parts?.map((p) => p.accn)]), Array(2).fill([g.accn, g.terms[0].parts && g.pairs]));
});
test('loans to the buyers that no page divides from the revenue leave the line empty', () => {
  // D.R. Horton, quarter to 6/2026 (0000882184-26-000096): gains of 142.1 on sales of loans are filed, the page prints one revenue of 9,227.1.
  const with1 = (concept, val, prints) => { const f = firmInput(); f.facts['us-gaap'][concept] = { units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val, accn: 'k25', form: '10-K', filed: '2026-02-20' }] } }; if (prints) prints(f.prints); return gross(officialStatements({ cik: 1, facts: f.facts }, { asOf: '2026-03-31', prints: f.prints }).years[0])[0] ?? 'empty'; };
  const why = (...a) => { const f = firmInput(); f.facts['us-gaap'][a[0]] = { units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: a[1], accn: 'k25', form: '10-K', filed: '2026-02-20' }] } }; return officialStatements({ cik: 1, facts: f.facts }, { asOf: '2026-03-31', prints: f.prints }).years[0].grossProfit.costOfRevenue; };
  assert.equal(why('GainLossOnSalesOfLoansNet', 5e6), 'revenue-may-hold-income-from-loans');
  assert.equal(with1('GainLossOnSalesOfLoansNet', 0), 2520, 'an amount of nothing');
  assert.equal(with1('GainLossOnSalesOfLoansNet', 5e6, (p) => { p.k25[0].divided = [{ concept: 'us-gaap:Revenues', part: 'Homes', axis: 'srt_ProductOrServiceAxis', values: { '202512|12': 4200e6 } }]; }), 2520, 'the page divides the revenue');
  assert.equal(with1('GainLossOnSalesOfLoansNet', 5e6, (p) => { p.k25[0].divided = [{ concept: 'us-gaap:Revenues', part: 'United States', axis: 'srt_StatementGeographicalAxis', values: { '202512|12': 4200e6 } }]; }), 'not-on-statement', 'a split by country does not show the loans');
});
test('a later filing that cuts the costs of a period otherwise ends the older figures', () => {
  // Parker-Hannifin, year to 6/2022: cost of sales 11,387.3 in the report of that year (0000076334-22-000034), 10,550.3 a year later (0000076334-23-000042).
  const cut = (cost) => firm((rows, accn) => (accn === 'k26' ? rows.map((r) => (r[0] === ':CostOfRevenue' ? [r[0], r[1], r[2] + cost] : r[0] === SGA ? [r[0], r[1], r[2] - cost] : r)) : rows), [['k26', '10-K', '2026-03-25', [['2025-01-01', '2025-12-31', 12, 4.2]]]]);
  const o = cut(-300);
  assert.equal(o.quarters[0].grossProfit.value, null);
  assert.deepEqual(gross(o.years[0]), [2820, 'revenue-less-cost-of-revenue', true]);
  assert.deepEqual([...new Set(o.quarters.slice(1).map((q) => q.grossProfit.costOfRevenue))], ['costs-cut-otherwise-by-a-later-filing']);
  assert.deepEqual(gross(cut(0).quarters[1]), [600, 'revenue-less-cost-of-revenue', true], 'the same cost again changes nothing');
});
test('a quarter that is a difference needs the same rows on both sides, both figures from one filing', () => {
  // Constructed: the annual report moves cost into another overhead row, the nine months do not.
  const moved = (label, sga = 'Selling, general and administrative') => firm((rows, accn) => (accn === 'k25' ? rows.map((r) => (r[0] === ':CostOfRevenue' ? [r[0], label, r[2] - 420] : r[0] === SGA ? [r[0], sga, r[2] + 420] : r)) : rows)).quarters[0].grossProfit;
  assert.equal(moved('Cost of sales').costOfRevenue, 'costs-cut-differently-in-the-two-periods');
  assert.equal(moved('Cost of revenue', 'Selling, general, administrative and technology expenses').costOfRevenue, 'costs-cut-differently-in-the-two-periods');
  assert.equal(moved('Costs of revenue').value, 1140e6, 'plural is no other name; a shift under the same names is not to be seen here');
});
test('an older filing that prints the gross profit of the period wins over the calculation', () => {
  // Deluxe: 0000027996-25-000051 prints 1,126.450 for 2024, 0000027996-26-000037 prints none any more.
  const o = firm((rows, accn) => (accn === 'k25' ? [...rows.slice(0, 2), [':GrossProfit', 'Gross profit', 2520], ...rows.slice(2)] : rows), [['k26', '10-K', '2026-03-25', [['2025-01-01', '2025-12-31', 12, 4.2]]]]), g = o.years[0].grossProfit;
  assert.deepEqual([g.value / 1e6, g.derivation, g.calculated, g.accn, g.filed], [2520, 'reported-year', undefined, 'k25', '2026-02-20']);
});
test('filing and day of a calculated figure belong together; two figures got in different ways give none', () => {
  // Cintas, year to 5/2025: the first filing that prints both rows, with its own day.
  const y = firm(undefined, [['k26', '10-K', '2026-03-25', [['2025-01-01', '2025-12-31', 12, 4.2]]]]).years[0].grossProfit;
  assert.deepEqual([y.accn, y.form, y.filed], ['k25', '10-K', '2026-02-20']);
  // The cost of the nine months has no row, so that of the fourth quarter is the year less three quarters.
  const q = firm((rows, accn, months) => (accn === 'q325' && months === 9 ? rows.filter((r) => r[0] !== ':CostOfRevenue') : rows)).quarters[0];
  assert.deepEqual([q.revenue.value / 1e6, q.grossProfit.costOfRevenue], [1200, 'derived-differently']);
});

test('the loader takes the figure and its label says calculated', () => {
  const load = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'official-snapshot', name + '.json'), 'utf8'));
  const s = load('statements').air, mark = (c, derivation) => Object.assign(c, { derivation, calculated: true });
  for (const r of [...s.quarters, ...s.years]) if (r.grossProfit.value !== null) mark(r.grossProfit, 'revenue-less-cost-of-revenue');
  s.derived.ttm.grossProfit.calculated = s.derived.margins.gross.calculated = true;
  const plain = officialSnapshot(load('raw').AIR, { statements: load('statements').air }), r = officialSnapshot(load('raw').AIR, { statements: s });
  assert.deepEqual(r.snapshot, plain.snapshot, 'the same figures');
  const at = Object.keys(r.sources).filter((k) => /annualGP|grossProfitQ|grossMargin/i.test(k) && r.sources[k].calculated);
  assert.ok(at.some((k) => /annualGP/.test(k)) && at.some((k) => /grossProfitQ/.test(k)) && at.some((k) => /grossMargin/.test(k)), at.join(' '));
  assert.ok(Object.values(plain.sources).every((x) => x.calculated === undefined));
  // Twelve months that are a calculated year stand in the row of that year, as a printed one does.
  const y = s.years[0], first = s.quarters.findIndex((q) => q.end === y.end);
  s.quarters.splice(0, first); Object.assign(s.newest, { end: y.end, form: '10-K' });
  s.derived.ttm.revenue = { ...y.revenue, derivation: 'printed-year' }; s.derived.ttm.grossProfit = { ...y.grossProfit, derivation: 'calculated-year' };
  s.derived.margins.gross = { value: y.grossProfit.value / y.revenue.value * 100, start: y.revenue.start, end: y.end, unit: '%', derivation: 'ratio', calculated: true };
  const year = officialSnapshot(load('raw').AIR, { statements: s });
  assert.deepEqual([year.snapshot.metrics.grossMargin.value > 0, year.sources['metrics.grossMargin.value'].calculated], [true, true]);
});
