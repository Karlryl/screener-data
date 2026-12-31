'use strict';
/**
 * lib/sec-annual-owners.js and lib/sec-interim.js on small made-up reports, one test per rule, and on two real filers whose expected values were read
 * from the printed statements of the named filings (sec.gov/Archives).
 */
const assert = require('node:assert/strict');
const H = require('../lib/sec-annual-history.js');
const { interimOf } = require('../lib/sec-interim.js');
const { expand, fixture } = require('./helpers/sec-annual-history-fixture.js');

let failed = 0, passed = 0;
const test = (name, run) => { try { run(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + String(e.message).split('\n').slice(0, 14).join('\n  ')); } };
const Y = (y) => [y + '-01-01', y + '-12-31'];
/** One report: facts [tag, start, end, value], rows [statement, line, own tag, tag, label]. */
const report = (form, filed, list, rows = [], figures) => {
  const facts = {};
  for (const [tag, a, b, v, unit = 'USD'] of list) ((facts[tag] ||= {})[unit] ||= []).push([a, b, v]);
  return { form, filed, fy: Number(filed.slice(0, 4)), facts, rows, ...(figures && { figures }) };
};
const run = (reports, context = {}) => {
  const x = expand(1, 'Test', Object.fromEntries(reports.map((r, i) => ['0000000001-' + r.filed.slice(2, 4) + '-00000' + (i + 1), r])));
  return H.annualHistory(x.facts, { rows: x.rows, figures: x.figures, ...context });
};
const why = (row, field, end = row.years[0].end) => row.gaps.find((g) => g.field === field && g.end === end)?.reason;

const FIN = 'NetCashProvidedByUsedInFinancingActivities', INV = 'NetCashProvidedByUsedInInvestingActivities', OPS = 'NetCashProvidedByUsedInOperatingActivities';
const BOUGHT = 'PaymentsToAcquireBusinessesNetOfCashAcquired', CAME = 'CashAcquiredFromAcquisition', DIV = 'PaymentsOfDividends', DIV_COMMON = 'PaymentsOfDividendsCommonStock', BACK = 'PaymentsForRepurchaseOfCommonStock';
const PREF = 'PaymentsOfDividendsPreferredStockAndPreferenceStock', NCI = 'MinorityInterest', RED = 'RedeemableNoncontrollingInterestEquityCarryingAmount', EQ = 'StockholdersEquity', EQ_ALL = 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest';
/** A cash flow statement with its three totals; `inv` and `fin` are rows [tag, label, amount, own]. An amount of undefined is only given by parts, null is an empty cell of SEC's sets, 'nothing' stands nowhere. */
function flows(inv, fin, field, { sheet = [], other = {}, totals = [OPS, INV, FIN] } = {}) {
  const facts = [['Assets', null, '2020-12-31', 1000], ['IncomeTaxExpenseBenefit', ...Y(2020), 7]], rows = [], figures = [];
  let line = 0;
  const total = (tag) => { if (totals.includes(tag)) { rows.push(['CF', ++line, 0, tag, tag]); facts.push([tag, ...Y(2020), 5], [tag, ...Y(2019), 4]); } };
  const put = ([tag, label, v, own = 0]) => {
    rows.push(['CF', ++line, own, tag, label]);
    if (v === 'nothing') return;
    if (own || v === null) figures.push([tag, '2020-12-31', 1, 'USD', '', v ?? null]); else if (v !== undefined) facts.push([tag, ...Y(2020), v]);
    else figures.push([tag, '2020-12-31', 1, 'USD', '~parts', null]);
  };
  total(OPS); inv.forEach(put); total(INV); fin.forEach(put); total(FIN);
  rows.push(['BS', 1, 0, 'Assets', 'Total assets']);
  sheet.forEach(([tag, label, v], i) => { rows.push(['BS', i + 2, 0, tag, label]); if (v !== undefined) facts.push([tag, null, '2020-12-31', v]); });
  for (const [t, v] of Object.entries(other)) facts.push([t, ...Y(2020), v]);
  const row = run([report('10-K', '2021-02-15', facts, rows, figures)]), c = row.years[0].f[field];
  return c.v === null ? why(row, field) : c.v;
}
const bought = (...inv) => flows(inv, [], 'acquisitions'), paid = (...fin) => flows([], fin, 'dividendsPaid'), back = (...fin) => flows([], fin, 'sharesRepurchased');

// Two real filers

test('outside owners, bought businesses and payments to shareholders (Timken 10-K 0000098362-25-000055)', () => {
  const x = fixture(98362), row = H.annualHistory(x.facts, { rows: x.rows, figures: x.figures }), M = 1e6;
  const want = { '2024-12-31': [167.4, 96.1, 40.5, 375.3, 157.6], '2023-12-31': [638.8, 94, 250.9, 408, 120], '2022-12-31': [453.7, 91.7, 211.6, 417, null] };
  for (const [end, list] of Object.entries(want)) {
    const { f } = row.years.find((y) => y.end === end) || assert.fail('no year ' + end);
    assert.deepEqual(['acquisitions', 'dividendsPaid', 'sharesRepurchased', 'netIncomeAll', 'minorityInterest'].map((k) => f[k].v), list.map((v) => (v === null ? null : Math.round(v * M))), end);
  }
});

test('a restated period beside the first print (Honeywell 10-Q 0000773840-26-000143 and 0000773840-25-000105)', () => {
  const x = fixture(773840), i = H.annualHistory(x.facts, { rows: x.rows, figures: x.figures }).interim, M = 1e6;
  assert.deepEqual([i.start, i.end, i.filed, i.form, i.priorStart, i.priorEnd, i.priorFiled], ['2026-01-01', '2026-09-30', '2026-10-22', '10-Q', '2025-01-01', '2025-09-30', '2025-10-23']);
  assert.deepEqual([i.revenue, i.priorRevenue, i.priorRevenueFirst, i.pretaxIncome, i.priorPretaxIncome, i.assetsAtYearEnd], [15004 * M, 14703 * M, 30582 * M, 7474 * M, 2023 * M, 73681 * M]);
  // The filer prints no operating income: the figure under that tag is one of a note.
  assert.deepEqual([i.measure, i.operatingIncome, i.priorOperatingIncome], ['pretaxIncome', null, null]);
});

// Made-up reports

test('bought businesses: every row that names one, less the cash that came with them', () => {
  assert.equal(bought([BOUGHT, 'Acquisitions, net of cash acquired', 90]), 90);
  assert.equal(bought([BOUGHT, 'Acquisition of A, net of cash acquired', 90], ['MyDeal', 'Acquisition of business B', 10, 1]), 100);
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], [CAME, 'Cash acquired in acquisition', 20]), 70);
  assert.equal(bought([CAME, 'Cash acquired in merger', 20]), -20);
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['PaymentsToAcquirePropertyPlantAndEquipment', 'Acquisition of property and equipment', 40]), 90);
});

test('no row, an empty row and a row without a figure are three things', () => {
  assert.equal(bought(['PaymentsToAcquirePropertyPlantAndEquipment', 'Purchases of equipment', 40]), 'not-on-the-statement');
  assert.equal(bought([BOUGHT, 'Acquisitions', null]), 0);
  assert.equal(bought([BOUGHT, 'Acquisitions', undefined]), 'printed-row-without-a-figure');
  assert.equal(bought([BOUGHT, 'Acquisitions', -90]), 'payment-with-a-minus');
  assert.equal(flows([[BOUGHT, 'Acquisitions', 90]], [], 'acquisitions', { totals: [OPS, FIN] }), 'part-of-the-statement-not-shown');
  assert.equal(flows([], [], 'acquisitions', { totals: [OPS, FIN] }), 'not-on-the-statement');
  assert.equal(flows([], [], 'acquisitions', { other: { [BOUGHT]: 9 } }), 'only-in-notes');
});

test('a row that mixes businesses with something else, or both directions, stays empty; without an amount it does no harm', () => {
  for (const label of ['Acquisitions and investments', 'Acquisitions of businesses and intangible assets', 'Acquisitions and divestitures', 'Acquisitions and other']) assert.equal(bought([BOUGHT, label, 90]), 'together-with-other-purchases', label);
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['Mixed', 'Acquisitions and investments', 0, 1]), 90);
  assert.equal(bought([BOUGHT, 'Acquisition of real estate', 90]), 'label-and-tag-disagree');
  assert.equal(bought([BOUGHT, 'Cash received in acquisition', 90]), 'label-and-tag-disagree');
  assert.equal(bought([CAME, 'Acquisitions, net of cash acquired', 90]), 'label-and-tag-disagree');
  assert.equal(bought(['Mine', 'Net cash (paid) received in acquisitions', 90, 1]), 'direction-of-the-payment-not-shown');
});

test('assets, research and building work are no business', () => {
  for (const label of ['Asset acquisitions', 'Acquired in-process research and development', 'Acquisition and improvement of single family homes', 'Utility construction and acquisition expenditures', 'Acquisition of property and equipment']) assert.equal(bought(['Mine', label, 90, 1]), 'not-on-the-statement', label);
});

test('a printed total of the rows above it counts once', () => {
  assert.equal(bought(['A1', 'Acquisition of business A', 60, 1], ['B1', 'Acquisition of business B', 30, 1], [BOUGHT, 'Total acquisitions, net of cash acquired', 90]), 90);
});

test('dividends of the common shareholders: preferred ones apart, mixed or unclear ones empty', () => {
  assert.equal(paid([DIV, 'Dividends paid', 30]), 30);
  assert.equal(paid([DIV_COMMON, 'Dividends paid on common stock', 30], [PREF, 'Dividends paid on preferred stock', 4]), 30);
  assert.equal(paid([DIV, 'Dividends paid on common and preferred stock', 34]), 'together-with-preferred-dividends');
  assert.equal(flows([], [[DIV, 'Dividends paid', 34]], 'dividendsPaid', { other: { [PREF]: 4 } }), 'may-hold-preferred-dividends');
  assert.equal(flows([], [[DIV, 'Dividends paid', 30], [PREF, 'Preferred dividends', 4]], 'dividendsPaid'), 30);
  assert.equal(paid([PREF, 'Dividends paid', 34]), 'label-and-tag-disagree');
  assert.equal(paid([PREF, 'Dividends paid on preferred stock', 4]), 'not-on-the-statement');
});

test('payments that are no dividend of the filer', () => {
  assert.equal(paid([DIV, 'Dividends paid', 30], ['Mine', 'Distributions to noncontrolling interests', 5, 1], ['Mine2', 'Tax distributions to members', 6, 1], ['Mine3', 'Cash distributed in the spin-off, distribution', 7, 1]), 30);
  assert.equal(paid([DIV, 'Dividends and interest on loans', 30]), 'together-with-other-payments');
  assert.equal(paid(['Mine', 'Contributions (distributions), net', 30, 1]), 'together-with-other-payments');
  assert.equal(paid([DIV, 'Dividends paid and treasury stock purchased', 30]), 'together-with-repurchased-shares');
});

test('distributions to members go to outside owners where the filer has some', () => {
  const at = (sheet) => flows([], [['PaymentsOfCapitalDistribution', 'Distributions to members', 30]], 'dividendsPaid', { sheet });
  assert.equal(at([]), 30);
  assert.equal(at([[NCI, 'Noncontrolling interest', 50]]), 'may-go-to-outside-owners');
});

test('repurchased common shares: withheld taxes, other securities and issues', () => {
  assert.equal(back([BACK, 'Repurchase of common stock', 80]), 80);
  assert.equal(back([BACK, 'Repurchase of common stock', 80], ['Mine', 'Shares repurchased for tax withholdings on vesting', 9, 1]), 80);
  assert.equal(back([BACK, 'Repurchases of common stock and shares withheld for taxes', 89]), 'together-with-withheld-taxes');
  assert.equal(back([BACK, 'Repurchase of common and preferred stock', 89]), 'together-with-other-securities');
  assert.equal(back([BACK, 'Purchase of treasury stock, net of issuances', 70]), 'only-net-of-issues');
  // National Fuel Gas 10-K 0000070145-25-000039.
  assert.equal(back([BACK, 'Shares Repurchased Under Repurchase Plan', 64], ['Mine', 'Net Repurchases of Common Stock Under Stock and Benefit Plans', 4, 1]), 'net-of-what-not-shown');
  assert.equal(back([BACK, 'Repurchases of common stock, net', 70]), 'net-of-what-not-shown');
  assert.equal(back([BACK, 'Repurchase of common stock', 80], ['PaymentsForRepurchaseOfPreferredStockAndPreferenceStock', 'Repurchase of preferred stock', 9], ['RepaymentsOfConvertibleDebt', 'Repurchase of convertible notes', 9], ['Mine', 'Net change in repurchase agreements', 9, 1], ['Mine2', 'Excise tax on share repurchases', 1, 1]), 80);
  assert.equal(back(['ProceedsFromIssuanceOfCommonStock', 'Issuance of treasury stock', 80]), 'not-on-the-statement');
});

/** Balance sheet rows [tag, label, amount]; `field` of the report of 2020. */
const sheetOf = (sheet, field, other) => flows([], [], field, { sheet, other });
test('acquisitions under a tag for land are purchases of property or of businesses, with and without their cash (Welltower 10-K 0000766704-25-000009: the 3,525,449 are part of "Total cash invested in real property"; 0000766704-16-000055: 3,364,891)', () => {
  const LAND = ['PaymentsToAcquireOtherRealEstate', 'PaymentsToAcquireCommercialRealEstate', 'PaymentsToAcquireAndDevelopRealEstate', 'PaymentsToAcquireOilAndGasProperty'];
  for (const tag of LAND) for (const label of ['Cash disbursed for acquisitions', 'Cash disbursed for acquisitions, net of cash acquired']) assert.equal(bought([tag, label, 3525449]), 'row-of-unclear-meaning', tag + ' ' + label);
  assert.equal(bought([LAND[0], 'Acquisitions, net of cash acquired', 90], [BOUGHT, 'Acquisition of businesses', 20]), 20);
  // A business or a name in the label says more than the tag.
  assert.equal(bought([LAND[3], 'Business acquisitions, net of cash acquired', 90]), 90);
  assert.equal(bought([LAND[0], 'Acquisition of REIT II, net of cash acquired', 90]), 90);
  assert.equal(bought(['PaymentsToAcquireIntangibleAssets', 'Acquisitions, net of cash acquired', 90]), 90);
});

test('property, and what others own of a firm, is no business under a tag for businesses either', () => {
  for (const label of ['Acquisition of hotel properties, net of cash acquired', 'Property acquisitions, net of cash acquired', 'Acquisition of minerals and overrides', 'Acquisitions of real estate investments, net of cash acquired']) assert.equal(bought([BOUGHT, label, 90]), 'label-and-tag-disagree', label);
  for (const label of ['Acquisition of a real estate business, net of cash acquired', 'Acquisition of property and casualty company, net of cash acquired']) assert.equal(bought([BOUGHT, label, 90]), 90, label);
  assert.equal(bought(['PaymentsToAcquireBusinessTwoNetOfCashAcquired', 'Acquisition of minerals and overrides', 90], [BOUGHT, 'Acquisitions of businesses', 20]), 20);
  for (const label of ['Acquisition of property and businesses, net of cash acquired', 'Acquisitions of businesses and real property', 'Acquisitions of businesses/intangibles', 'Acquisitions and purchases of noncontrolling interests, net of cash acquired', 'Purchases of consolidated and unconsolidated affiliates, net of cash acquired']) assert.equal(bought([BOUGHT, label, 90]), 'together-with-other-purchases', label);
  // Cash comes only with a firm that is consolidated from then on (Prologis 10-K 0001564590-18-002228).
  assert.equal(bought(['PaymentsToAcquireBusinessesAndInterestInAffiliates', 'Acquisition of a controlling interest in an unconsolidated venture, net of cash received', 90]), 90);
  assert.equal(bought(['PaymentsToAcquireBusinessesAndInterestInAffiliates', 'Acquisition of investment in unconsolidated subsidiary, net of cash received', 90]), 'not-on-the-statement');
  // Branches that bring cash are a business (Signet 10-K 0001193125-13-130663: 56.7); shares, loans and software that bring in cash are none.
  assert.equal(bought([BOUGHT, 'Acquisition of Ultra Stores, Inc., net of cash received', 56.7]), 56.7);
  for (const label of ['Net cash received in branch acquisition', 'Cash received from acquisition of branch']) assert.equal(bought([CAME, label, 57]), -57, label);
  for (const label of ['Cash received from issuance of preferred stock', 'Cash received from taxable property loans receivable', 'Cash received from acquisition of BTX software']) assert.equal(bought([CAME, label, 4]), 'label-and-tag-disagree', label);
  // Occidental 10-K 0000797468-11-000026 prints businesses between other things.
  assert.equal(bought(['PaymentsToAcquireAssetsInvestingActivities', 'Purchases of assets, businesses and equity investments, net', 90]), 'together-with-other-purchases');
  assert.equal(bought(['Mine', 'Acquisiton of G4', 90, 1]), 90);
  // The cash that came with an interest bought before, or with a firm that has a thing in its name.
  for (const label of ['Cash acquired in step acquisition of unconsolidated subsidiaries', 'Cash acquired from Santa Teresa Minerals']) assert.equal(bought([BOUGHT, 'Acquisitions of businesses', 90], [CAME, label, 4]), 86, label);
  const EITHER = 'PaymentsToAcquireBusinessesAndInterestInAffiliates';
  for (const label of ['Investments in unconsolidated entities', 'Acquisition of non-controlling interest in hospice business']) {
    assert.equal(bought([EITHER, label, 90]), 'not-on-the-statement', label);
    assert.equal(bought([BOUGHT, label, 90]), 'label-and-tag-disagree', label);
    assert.equal(bought(['PaymentsToAcquireBusinessesGross', label, 90], [BOUGHT, 'Acquisitions of businesses', 20]), 20, label);
  }
});

test('rows the cut keeps, and rows that count for nothing', () => {
  for (const [statement, tag, own, label, keep] of [['BS', 'Mine', true, 'Minority interest', true], ['BS', NCI, false, 'Others', true], ['BS', 'Mine', true, 'Inventories in hand', false], ['CF', 'Mine', true, 'Dividends paid', true], ['CF', 'Mine', true, 'Purchase of treasury stock', true],
    ['CF', 'Mine', true, 'Change in inventories', false], ['IS', 'Mine', true, 'Dividends per share', false]]) assert.equal(H.isUsefulRow(statement, tag, own, label), keep, label);
  // The filer's own tag counts receipts as positive.
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['ProceedsPaymentsFromToAcquireBusinessesGross', 'Acquisition of D, net of cash acquired', 3, 1]), 'direction-of-the-payment-not-shown');
  // A row printed twice, a row without a figure in any column, and receipts or changes whose label sounds like a payment.
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], [BOUGHT, 'Acquisitions', 90]), 90);
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['Head', 'Acquisitions of businesses:', 'nothing', 1]), 90);
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['ProceedsFromRepaymentOfLoans', 'Business acquisition holdback released', 5], ['Mine', 'Acquisition of property and equipment, net of disposals', 5, 1]), 90);
  assert.equal(paid([DIV, 'Dividends paid', 30], ['ProceedsFromIssuanceOfDebt', 'Financing of dividends', 5], ['IncreaseDecreaseInDividendsPayable', 'Dividends', 5]), 30);
  assert.equal(back([BACK, 'Repurchase of common stock', 80], ['ProceedsFromStockPlans', 'Common shares purchased by employees', 5], ['PaymentsRelatedToTaxWithholdingForShareBasedCompensation', 'Treasury stock acquired', 6], ['Mine', 'Repurchase of senior notes', 7, 1], ['Mine2', 'Repurchase of shares to satisfy tax withholdings', 8, 1], ['Mine3', 'Repurchases of treasury stock and units for tax withholdings', 8, 1]), 80);
});

test('every row a rule can read is kept by the cut, also one whose label or tag alone shows the thing', () => {
  const keep = [['PaymentsToAcquireBusinessTwoNetOfCashAcquired', false, 'Van Brunt'], ['PaymentsToAcquireInterestInSubsidiariesAndAffiliates', false, 'Investment in Northern'], ['Mine', true, 'Purchase of cable systems'], ['Mine', true, 'Purchase of Corner, Inc. (see Note 2)'],
    ['ProceedsFromRepurchaseOfEquity', false, 'Common shares'], ['PaymentsForBusinessAcquisition', true, 'Van Brunt'], ['Mine', true, 'Redemption of shares'], ['Mine', true, 'Shares redeemed'], ['Mine', true, 'Shares purchased']];
  assert.deepEqual(keep.map((x) => H.isUsefulRow('CF', ...x)), keep.map(() => true));
  for (const x of [['Mine', true, 'Investment in Northern'], ['Mine', true, 'Purchase of supplies'], ['Mine', true, 'Shares issued']]) assert.equal(H.isUsefulRow('CF', ...x), false, x[2]);
});

test('repurchased units are the own shares of a partnership, not of a firm with stockholders', () => {
  const back = (holders) => flows([], [[BACK, 'Purchase of treasury stock', 80], ['PaymentsForRepurchaseOfOtherEquity', 'Purchase of units for restricted grants', 6]], 'sharesRepurchased', { sheet: [[EQ, holders, 500]] });
  assert.equal(back('Total stockholders’ equity'), 80);
  assert.equal(back('Total partners’ capital'), 86);
  const alone = (v) => flows([], [['PaymentsForRepurchaseOfOtherEquity', 'Repurchase of units', v]], 'sharesRepurchased', { sheet: [[EQ, 'Total stockholders’ equity', 500]] });
  assert.equal(alone(6), 'only-units-of-a-partnership');
  assert.equal(alone(null), 'not-on-the-statement');
});

test('beside dividends of a firm with stockholders, members are outside owners', () => {
  const MEMBERS = 'DistributionMadeToLimitedLiabilityCompanyLLCMemberCashDistributionsPaid', of = (theirs) => ({ sheet: [[EQ, 'Total stockholders’ equity', 500], [NCI, 'Noncontrolling interests', theirs], [EQ_ALL, 'Total equity', 500 + theirs]] }), holders = of(40);
  const paid = (rows, sheet = holders) => flows([], [...rows, ['PaymentsToMinorityShareholders', 'Distributions to non-controlling interests', 1]], 'dividendsPaid', sheet);
  assert.equal(paid([[DIV, 'Dividends paid', 30], [MEMBERS, 'Members distributions paid', 12]]), 30);
  assert.equal(paid([[MEMBERS, 'Members distributions paid', 12]]), 'may-go-to-outside-owners');
  assert.equal(paid([[DIV, 'Dividends paid', 0], [MEMBERS, 'Members distributions paid', 12]]), 'may-go-to-outside-owners');
  assert.equal(paid([[MEMBERS, 'Members distributions paid', 12]], { sheet: [[EQ, 'Total members’ equity', 500]] }), 12);
  assert.equal(paid([[DIV_COMMON, 'Dividends paid to common stock and unitholders', 30]]), 'may-go-to-outside-owners');
  // Without outside owners on the balance sheet both are the own ones.
  assert.equal(paid([[DIV, 'Dividends paid', 30], [MEMBERS, 'Members distributions paid', 12]], of(0)), 42);
});

test('unknown rows, two values and empty cells of the owners’ fields', () => {
  const bare = (facts) => run([report('10-K', '2021-02-15', [['Assets', null, '2020-12-31', 1000], ['IncomeTaxExpenseBenefit', ...Y(2020), 7], ...facts])]);
  assert.equal(why(bare([[BOUGHT, ...Y(2020), 9]]), 'acquisitions'), 'statement-rows-unknown');
  assert.equal(why(bare([[NCI, null, '2020-12-31', 9]]), 'minorityInterest'), 'statement-rows-unknown');
  const two = (tag, label, statement, at, field) => why(run([report('10-K', '2021-02-15', [['Assets', null, '2020-12-31', 1000], ['IncomeTaxExpenseBenefit', ...Y(2020), 7], ...[OPS, INV, FIN].map((t) => [t, ...Y(2020), 5]), [tag, ...at, 9], [tag, ...at, 8]],
    [['BS', 1, 0, 'Assets', 'Total assets'], ['CF', 1, 0, OPS, OPS], ['CF', 9, 0, INV, INV], ['CF', 19, 0, FIN, FIN], [statement, 5, 0, tag, label]])]), field);
  assert.equal(two(BOUGHT, 'Acquisitions', 'CF', Y(2020), 'acquisitions'), 'two-values-in-one-filing');
  assert.equal(two(NCI, 'Noncontrolling interest', 'BS', [null, '2020-12-31'], 'minorityInterest'), 'two-values-in-one-filing');
  assert.equal(two('ProfitLoss', 'Net income', 'IS', Y(2020), 'netIncomeAll'), 'two-values-in-one-filing');
  assert.equal(two('NetIncomeLoss', 'Net income', 'IS', Y(2020), 'netIncomeAll'), 'two-values-in-one-filing');
  // An empty cell of this year: the amount of the year before proves no nought, the empty cell in SEC's sets does.
  const held = (figures) => run([report('10-K', '2021-02-15', [['Assets', null, '2020-12-31', 1000], ['Assets', null, '2019-12-31', 900], ['IncomeTaxExpenseBenefit', ...Y(2020), 7], [NCI, null, '2019-12-31', 40]], [['BS', 1, 0, 'Assets', 'Total assets'], ['BS', 5, 0, NCI, 'Noncontrolling interest']], figures)]);
  assert.equal(why(held([]), 'minorityInterest'), 'printed-row-without-a-figure');
  const row = held([[NCI, '2020-12-31', 0, 'USD', '', null]]);
  assert.deepEqual([row.years[0].f.minorityInterest.v, row.years[0].f.minorityInterest.tag], [0, NCI]);
  assert.equal(sheetOf([[NCI, 'Noncontrolling interest', 50], [NCI, 'Noncontrolling interest', 50]], 'minorityInterest'), 50);
  assert.equal(sheetOf([['A', 'Noncontrolling interest in A', 20], ['B', 'Noncontrolling interest in B', 30], [NCI, 'Total noncontrolling interests', 50]], 'minorityInterest'), 50);
});

test('outside owners: the printed rows, checked against the two totals of the equity', () => {
  assert.equal(sheetOf([[EQ, 'Total equity of the company', 900], [NCI, 'Noncontrolling interests', 50], [EQ_ALL, 'Total equity', 950]], 'minorityInterest'), 50);
  assert.equal(sheetOf([[RED, 'Redeemable noncontrolling interests', 20], [EQ, 'Equity', 900], [NCI, 'Noncontrolling interests', 50], [EQ_ALL, 'Total equity', 950]], 'minorityInterest'), 70);
  // A total of what can be redeemed, and another row below it.
  assert.equal(sheetOf([['RedeemableNoncontrollingInterestEquityCommonCarryingAmount', 'Class A units of the noncontrolling interests', 15], ['RedeemableNoncontrollingInterestEquityPreferredCarryingAmount', 'Preferred units of the noncontrolling interests', 5], [RED, 'Total redeemable noncontrolling interests', 20], [EQ, 'Equity', 900], [NCI, 'Noncontrolling interests', 50], [EQ_ALL, 'Total equity', 950]], 'minorityInterest'), 70);
  assert.equal(sheetOf([[EQ, 'Equity', 900], [NCI, 'Noncontrolling interests', 60], [EQ_ALL, 'Total equity', 950]], 'minorityInterest'), 'rows-and-equity-totals-disagree');
  assert.equal(sheetOf([[EQ, 'Equity', 900], [EQ_ALL, 'Total equity', 950]], 'minorityInterest'), 'equity-totals-differ-without-a-row');
  assert.equal(sheetOf([[EQ, 'Total equity', 900]], 'minorityInterest'), 'not-on-the-statement');
  assert.equal(sheetOf([[EQ, 'Equity', 900], ['Payables', 'Due to noncontrolling interests', 5], [RED, 'Redeemable preferred stock', 8]], 'minorityInterest'), 'not-on-the-statement');
});

test('"none" is said only where every report that prints the year says so', () => {
  const one = (y, rows, more = []) => report('10-K', (y + 1) + '-02-15', [['Assets', null, y + '-12-31', 1000], ['Assets', null, (y - 1) + '-12-31', 1000], ['IncomeTaxExpenseBenefit', ...Y(y), 7], ['IncomeTaxExpenseBenefit', ...Y(y - 1), 7], ...more], [['BS', 1, 0, 'Assets', 'Total assets'], ...rows]);
  const row = run([one(2020, [['BS', 2, 0, NCI, 'Noncontrolling interests']]), one(2021, [])]);
  assert.equal(why(row, 'minorityInterest', '2020-12-31'), 'printed-row-without-a-figure');
  assert.equal(why(row, 'minorityInterest', '2021-12-31'), 'not-on-the-statement');
});

// "None" and the rows that might be it. Labels and amounts are those of the named filings; the rows around them are made up.

test('a row that names a business counts whatever qualifies the price', () => {
  // Novanta 10-K 0000950170-24-021689: 21,565 thousand in 2022.
  assert.equal(bought(['NovtBusinesses', 'Acquisition of businesses, net of cash acquired and working capital adjustments', 21565, 1]), 21565);
  // Century Casinos 10-K 0000911147-20-000011: 96,629 thousand in 2019. Group 1 Automotive 10-K 0001031203-22-000007: 1,099.6 million in 2021.
  assert.equal(bought([BOUGHT, 'Acquisition of Mountaineer Casino, Racetrack & Resort, Century Casino Cape Girardeau and Century Casino Caruthersville (net of cash acquired) (Note 3)', 96629]), 96629);
  assert.equal(bought([BOUGHT, "Cash paid for acquisitions, net, including repayment of sellers' floorplan notes payable of $65.2, $0.0 and $25.2, respectively", 1099.6]), 1099.6);
  assert.equal(bought([BOUGHT, 'Acquisition of Royston, EMI and CBH, net of cash acquired, and shares used in acquisition', 90]), 90);
  assert.equal(bought([BOUGHT, 'Payment for acquisitions, net of cash acquired - Note B', 90]), 90);
  // Envision Healthcare 10-K 0001678531-17-000044: 394.3 million paid, 165.8 million of cash came in by the merger; "(see Notes 1 and 4)" names no note that was bought.
  assert.equal(bought([BOUGHT, 'Acquisitions and related expenses, net of cash acquired', 394.3], [CAME, 'Increase in cash due to merger (see Notes 1 and 4)', 165.8]), 228.5);
});

test('a row that might be a business forbids to say "none", and does no harm beside a counted one', () => {
  // Charter Communications 10-K 0001091667-17-000030: "Purchases of cable systems, net" of 28,810 million in 2016.
  assert.equal(bought(['CableSystems', 'Purchases of cable systems, net', 28810, 1]), 'row-of-unclear-meaning');
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['CableSystems', 'Purchases of cable systems, net', 28810, 1]), 90);
  assert.equal(bought(['CableSystems', 'Purchases of cable systems, net', 0, 1]), 'not-on-the-statement');
  assert.equal(bought(['CableSystems', 'Purchases of cable systems, net', undefined]), 'printed-row-without-a-figure');
  assert.equal(bought(['PaymentsToAcquireRealEstate', 'Purchases of hospitals', 90]), 'not-on-the-statement');
  assert.equal(bought(['PaymentsToAcquireProductiveAssets', 'Acquisitions of A and B', 90]), 'row-of-unclear-meaning');
  // A name under a tag for things may be a firm, so it empties the sum of the others; a legal form shows a firm, a small letter a thing.
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['PaymentsToAcquireIntangibleAssets', 'Acquisition of Van\'s', 25]), 'row-of-unclear-meaning');
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['PaymentsToAcquireInvestments', 'Acquisition of Surgalign SPV, Inc.', 17]), 107);
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['PaymentsToAcquireEquityMethodInvestments', 'Acquisition of B, Inc.', 17]), 'row-of-unclear-meaning');
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['PaymentsToAcquireIntangibleAssets', 'Acquisition of tradenames', 25]), 90);
  assert.equal(bought(['PaymentsToAcquireProductiveAssets', 'Cash paid for acquisitions', 25]), 25);
  assert.equal(bought(['PaymentsToAcquireRealEstate', 'Cash paid for acquisitions', 25]), 'row-of-unclear-meaning');
  // PTC Therapeutics 10-K 0001070081-18-000042: 77,163 thousand in 2017 under a tag for intangible assets.
  assert.equal(bought(['PaymentsToAcquireIntangibleAssets', 'Acquisition, including transaction costs', 77163]), 'row-of-unclear-meaning');
  // A nought beside it says no more than no row at all.
  assert.equal(bought([BOUGHT, 'Acquisitions', 0], ['PaymentsToAcquireIntangibleAssets', 'Acquisition, including transaction costs', 77163]), 'row-of-unclear-meaning');
  assert.equal(bought([BOUGHT, 'Acquisitions', null], ['Mine', 'Other', 'nothing', 1], ['PaymentsToAcquireIntangibleAssets', 'Acquisition, including transaction costs', 77163]), 'row-of-unclear-meaning');
  assert.equal(bought([BOUGHT, 'Acquisitions', 0], ['PaymentsToAcquireIntangibleAssets', 'Acquisition, including transaction costs', 0]), 0);
  // A nought on the row for businesses stands beside a row that is plainly something else: Graphic Packaging 10-K 0001408075-23-000010 (2022: no figure, beside 6 million), Polaris 10-K 0001628280-25-006009 (10.0 million).
  const AFFILIATES = 'PaymentsToAcquireInterestInSubsidiariesAndAffiliates', named = [BOUGHT, 'Acquisition of Businesses, Net of Cash Acquired', 0];
  for (const label of ['Beneficial Interest Obtained in Exchange for Proceeds', 'Investments in finance affiliate', 'Investment in non-consolidated affiliates', 'Investments in unconsolidated entities, net', 'Cost of other invested assets acquired']) {
    assert.equal(bought(named, [AFFILIATES, label, 6]), 0, label);
    assert.notEqual(bought([AFFILIATES, label, 6]), 0, label);
  }
  // Westwater Resources 10-K 0001558370-22-001060 prints this row under a tag for businesses.
  assert.equal(bought(named, ['OtherPaymentsToAcquireBusinesses', 'Cash deposits on long lead construction items', 6]), 0);
  // What could be a business keeps its reason; New Jersey Resources 10-K 0000356309-17-000185 has 55,661 thousand for the contracts under a tag for businesses, later reports under an own one.
  for (const label of ['Investments in affiliates', 'Investments', 'Acquisition of controlling interest in subsidiary', 'Purchase of a construction company', 'Acquisition of a subsidiary and beneficial interests']) assert.equal(typeof bought(named, [AFFILIATES, label, 6]), 'string', label);
  assert.equal(bought([BOUGHT, 'Cash paid related to acquisition', 0], ['PaymentstoAcquireBusinessesEnergyContractFairValue', 'Acquisition of retail and wholesale energy contracts', 55661, 1]), 'row-of-unclear-meaning');
  assert.equal(bought(named, ['PaymentsToAcquireInterestInJointVenture', 'Acquisition of interests in unconsolidated ventures, net of cash acquired', 6]), 'row-of-unclear-meaning');
  // Rights are no business, unless cash came with them (Churchill Downs 10-K 0000020212-26-000025).
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['Mine', 'Acquisition of apparel rights', 25, 1]), 90);
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['PaymentsToAcquireIntangibleAssets', 'Acquisition of gaming rights, net of cash acquired', 25]), 115);
  assert.equal(bought([BOUGHT, 'Acquisitions', 90], ['PaymentsToAcquirePropertyPlantAndEquipment', 'Acquisitions from B Energy Corporation', 25]), 90);
  assert.equal(bought(['PaymentsToAcquireInterestInSubsidiariesAndAffiliates', 'Investment in affiliate', 90]), 'row-of-unclear-meaning');
  // The label says a business, the tag a change of working capital or receipts.
  assert.equal(bought(['IncreaseDecreaseInOtherOperatingCapitalNet', 'Acquisition of business, net of cash acquired', 90]), 'label-and-tag-disagree');
  assert.equal(bought(['ProceedsFromOther', 'Acquisition of business B', 90, 1]), 'direction-of-the-payment-not-shown');
  for (const [tag, label] of [['PaymentsToAcquireEquityMethodInvestments', 'Investments in unconsolidated affiliates'], ['PaymentsToAcquireInvestments', 'Purchases of marketable securities'], ['PaymentsToAcquireSoftware', 'Purchase of software licenses'], ['PaymentsToAcquireProductiveAssets', 'Capital expenditures']]) assert.equal(bought([tag, label, 90]), 'not-on-the-statement', label);
});

test('dividends: a plain name under another tag, and the shareholders together with others', () => {
  // EastGroup Properties 10-K 0000049600-23-000021: 193,936 thousand. MFA Financial 10-K 0001055160-22-000005: 156,140 thousand.
  assert.equal(paid(['PaymentsOfOrdinaryDividends', 'Distributions paid to stockholders (not including dividends accrued)', 193936]), 193936);
  assert.equal(paid([DIV_COMMON, 'Dividends paid on common stock and dividend equivalents', 156140], [PREF, 'Dividends paid on preferred stock', 32875]), 156140);
  // Camden 10-K 0000906345-23-000008.
  assert.equal(paid([DIV, 'Distributions to common shareholders and non-controlling interests', 396822]), 'together-with-other-payments');
  assert.equal(paid([DIV, 'Dividends paid (includes noncontrolling interest distributions of $5.1)', 50]), 'together-with-other-payments');
  assert.equal(paid(['ProceedsFromRecoveryOfDividends', 'Recovery of dividends paid', 30, 1]), 'direction-of-the-payment-not-shown');
  assert.equal(paid(['ProceedsFromRelatedPartyDebt', 'Dividends paid', 30]), 'label-and-tag-disagree');
  assert.equal(paid(['PaymentsToMinorityShareholders', 'Distributions to noncontrolling interests', 5]), 'not-on-the-statement');
});

test('repurchases: words about the programme, the cost and the notes change nothing', () => {
  // Comcast 10-K 0001166691-23-000010: 13,328 million. Union Pacific 10-K 0000100885-25-000042: 1,505 million. Weyerhaeuser 10-K 0001564590-20-004822: 60 million. East West Bancorp 10-K 0001104659-14-015311: 199,992 thousand.
  for (const [label, v] of [['Repurchases of common stock under repurchase program and employee plans', 13328], ['Share repurchase programs (Note 18)', 1505], ['Repurchases of common shares (Note 15)', 60], ['Repurchase of shares of treasury stock pursuant to the Stock Repurchase Plan', 199992]]) assert.equal(back([BACK, label, v]), v, label);
  for (const label of ['Purchase of common stock, at cost', 'Purchases at cost of treasury stock', 'Common stock purchased under the share repurchase program']) assert.equal(back(['Mine', label, 9, 1]), 9, label);
  // Central Garden & Pet 10-K 0000887733-22-000017.
  assert.equal(back([BACK, 'Repurchase of common stock, including shares surrendered for tax withholding', 62287]), 'together-with-withheld-taxes');
  assert.equal(back(['Mine', 'Repurchases of common stock and share-based awards withheld for payment of withholding tax requirements', 9, 1]), 'together-with-withheld-taxes');
  assert.equal(back(['Mine', 'Repurchase of restricted shares and awards for tax withholdings', 9, 1]), 'not-on-the-statement');
});

test('borrowing under repurchase facilities and bought-back options are no repurchased shares', () => {
  for (const [tag, label, own] of [['Mine', 'Proceeds from warehouse repurchase facilities', 1], ['Mine', 'Repayment of warehouse repurchase facilities', 1], ['Mine', 'Repurchase program borrowings', 1], ['Mine', 'Stock option buyback', 1], ['RepaymentsOfDebt', 'Repurchase of senior notes', 0]]) assert.equal(back([tag, label, 80, own]), 'not-on-the-statement', label);
  assert.equal(back(['ProceedsFromRepurchaseOfEquity', 'Common stock', 80]), 'only-net-of-issues');
  // General Electric 10-K 0001193125-11-047479 nets both directions; funds print the price of redeemed shares under a tag for costs (0001213900-26-037527).
  assert.equal(back(['Mine', 'Net dispositions (purchases) of GE shares for treasury', 9, 1]), 'only-net-of-issues');
  assert.equal(back(['PaymentsOfStockIssuanceCosts', 'Cost of shares redeemed', 9]), 9);
  const bringBack = ['Payments to redeem common stock', 'Payment to redeeming stockholders', 'Redemption of 10,534,895 ordinary shares', 'Capital share redemptions', 'Purchase and retirement of Company stock', 'Redeemed shares', 'Redemption payment for Public Shares', 'Cash paid for stock redemption'];
  for (const label of bringBack) assert.equal(back(['Mine', label, 9, 1]), 9, label);
  for (const label of ['Payments to non-redeeming stockholders', 'Deferred share units redemption', 'Incentive units redeemed', 'Preferred share redemptions', 'Shares redeemed for employee tax withholdings']) assert.equal(back(['Mine', label, 9, 1]), 'not-on-the-statement', label);
  for (const label of ['Redemption of limited partner units', 'Payments in connection with unit redemption, net']) {
    assert.equal(back([BACK, 'Purchase of common stock', 80], ['Mine', label, 9, 1]), 80, label);
    assert.equal(back(['Mine', label, 9, 1]), 'only-units-of-a-partnership', label);
  }
  // Pinnacle West 10-K 0000764622-20-000017 and Texas Pacific Land Trust 10-K 0001437749-16-026297 under a tag of the statement of equity.
  assert.equal(back(['ProceedsFromIssuanceOfCommonStock', 'Common stock equity issuance and purchases - net', 9]), 'only-net-of-issues');
  const certificates = ['StockRepurchasedDuringPeriodValue', 'Purchase of Sub-share Certificates in Certificates of Proprietary Interest'];
  // 0000764622-25-000023: 341,429 thousand for 2024 under the first tag, the years before under the second.
  assert.equal(back(['ProceedsFromIssuanceOrSaleOfEquity', 'Common stock equity issuance and purchases - net', 341], ['PaymentsForRepurchaseOfCommonStock', 'Common stock equity issuance and purchases - net', undefined]), 'only-net-of-issues');
  assert.equal(back(['ProceedsFromIssuanceOrSaleOfEquity', 'Common stock issued, net of repurchases', 341], ['PaymentsForRepurchaseOfCommonStock', 'Common stock equity issuance and purchases - net', undefined]), 'printed-row-without-a-figure');
  assert.equal(back([...certificates, 9]), 9);
  // That filing gives 2013 as -25,216,940 under this tag: two readings, so no amount.
  assert.equal(back([...certificates, -25.21694]), 'payment-with-a-minus');
  assert.equal(H.isUsefulRow('CF', certificates[0], false, certificates[1]), true);
  assert.equal(back(['StockRepurchasedDuringPeriodValue', 'Cancellation of stock', 9]), 'not-on-the-statement');
  // Metal handed out for shares is no cash.
  assert.equal(back(['Mine', 'Gold bullion distributed for Shares redeemed', 9, 1]), 'not-on-the-statement');
  assert.deepEqual(bringBack.map((label) => H.isUsefulRow('CF', 'Mine', true, label)), bringBack.map(() => true));
});

test('outside owners in a subsidiary’s preferred stock: a row, and not a clear one', () => {
  // Hawaiian Electric Industries 10-K 0000354707-23-000032: 34,293 thousand between the liabilities and the equity.
  assert.equal(sheetOf([['TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests', 'Preferred stock of subsidiaries - not subject to mandatory redemption', 34293], [EQ, 'Total shareholders’ equity', 900]], 'minorityInterest'), 'row-of-unclear-meaning');
});

test('a row whose figures the sets give to a part of the filer is printed, not missing', () => {
  const at = (statement, tag, label, field, cell) => {
    const facts = [['Assets', null, '2020-12-31', 1000], ['IncomeTaxExpenseBenefit', ...Y(2020), 7], ...[OPS, INV, FIN].map((t) => [t, ...Y(2020), 5])];
    const rows = [['BS', 1, 0, 'Assets', 'Total assets'], ['BS', 9, 0, 'Liabilities', 'Total liabilities'], ['BS', 12, 0, EQ, 'Total equity'], ['CF', 1, 0, OPS, OPS], ['CF', 9, 0, INV, INV], ['CF', 19, 0, FIN, FIN], [statement, statement === 'CF' ? 15 : 5, 1, tag, label]];
    return why(run([report('10-K', '2021-02-15', facts, rows, [[tag, '2020-12-31', statement === 'CF' ? 1 : 0, 'USD', cell, 40]])]), field);
  };
  assert.equal(at('CF', 'Mine', 'Dividends paid', 'dividendsPaid', '~other'), 'printed-row-without-a-figure');
  assert.equal(at('BS', 'Mine', 'Long-term debt', 'totalDebt', '~other'), 'printed-row-without-a-figure');
});

test('debt and operating income: "none" needs every report, and a row of that name under another tag is one', () => {
  const one = (y, sheet, results = []) => report('10-K', (y + 1) + '-02-15', [['Assets', null, y + '-12-31', 1000], ['Assets', null, (y - 1) + '-12-31', 1000], ['Liabilities', null, y + '-12-31', 100], ['Liabilities', null, (y - 1) + '-12-31', 100], ['IncomeTaxExpenseBenefit', ...Y(y), 7], ['IncomeTaxExpenseBenefit', ...Y(y - 1), 7], ...results.map(([t, , v]) => [t, ...Y(y), v])],
    [['BS', 1, 0, 'Assets', 'Total assets'], ...sheet, ['BS', 9, 0, 'Liabilities', 'Total liabilities'], ['IS', 9, 0, 'IncomeTaxExpenseBenefit', 'Income taxes'], ...results.map(([t, l, , own], i) => ['IS', i + 1, own || 0, t, l])]);
  const row = run([one(2020, []), one(2021, [['BS', 5, 0, 'LongTermDebtNoncurrent', 'Long-term debt']])]);
  assert.notEqual(why(row, 'totalDebt', '2020-12-31'), 'no-debt-on-the-statement');
  assert.equal(why(run([one(2020, []), one(2021, [])]), 'totalDebt', '2020-12-31'), 'no-debt-on-the-statement');
  assert.equal(why(run([one(2020, [], [['GrossProfit', 'Operating income', 30]])]), 'operatingIncome'), 'label-and-tag-disagree');
  assert.equal(why(run([one(2020, [], [['GrossProfit', 'Gross profit', 30]])]), 'operatingIncome'), 'no-such-line-on-the-statement');
  assert.equal(why(run([one(2020, [], [['OtherNonoperatingIncomeExpense', 'Interest and other income (expense), net', 30]])]), 'interestExpenseNet'), 'together-with-other-items');
});

test('net income with the part of the outside owners', () => {
  const at = (other, sheet = [[EQ, 'Equity', 900]]) => sheetOf(sheet, 'netIncomeAll', other), with50 = [[EQ, 'Equity', 900], [NCI, 'Noncontrolling interests', 50], [EQ_ALL, 'Total equity', 950]];
  assert.equal(at({ ProfitLoss: 80, NetIncomeLoss: 75 }, with50), 80);
  assert.equal(at({ NetIncomeLoss: 75 }), 75);
  assert.equal(at({ NetIncomeLoss: 75 }, with50), 'only-the-part-of-the-parent');
  assert.equal(at({ NetIncomeLoss: 75, NetIncomeLossAttributableToNoncontrollingInterest: 5 }), 'only-the-part-of-the-parent');
});

test('amortization of intangible assets: the printed row, else the same tag in the notes', () => {
  const a = 'AmortizationOfIntangibleAssets';
  assert.equal(flows([], [], 'amortizationOfIntangibles', { other: { [a]: 9 } }), 9);
  assert.equal(flows([], [], 'amortizationOfIntangibles'), 'not-reported');
  assert.equal(flows([[a, 'Amortization of intangible assets', 9]], [], 'amortizationOfIntangibles'), 9);
});

// Quarterly reports

const OP = 'OperatingIncomeLoss', PRE = 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', INT = 'InterestExpense', SALES = 'RevenueFromContractWithCustomerExcludingAssessedTax';
const HALF = (y) => [y + '-01-01', y + '-06-30'], Q2 = (y) => [y + '-04-01', y + '-06-30'];
const annual = (list = [[OP, 100], [SALES, 1000]], y = 2020) => report('10-K', (y + 1) + '-02-15', [['Assets', null, y + '-12-31', 1000], ['IncomeTaxExpenseBenefit', ...Y(y), 7], ...list.map(([t, v]) => [t, ...Y(y), v])],
  [['BS', 1, 0, 'Assets', 'Total assets'], ...list.map(([t], i) => ['IS', i + 1, 0, t, t])]);
const quarter = (filed, list, { end = '2021-06-30', assets = [['Assets', null, end, 1100], ['Assets', null, '2020-12-31', 1000]], form = '10-Q' } = {}) => report(form, filed, [...assets, ...list]);
const interim = (reports, context) => run([annual(), ...reports], context).interim;
const gap = (x, field) => x.gaps.find((g) => g.field === field)?.reason;

test('the year to date and the same months of the year before, as printed; never the quarter alone or a sum', () => {
  const x = interim([quarter('2021-08-01', [[OP, ...HALF(2021), 60], [OP, ...Q2(2021), 35], [OP, ...HALF(2020), 50], [OP, ...Q2(2020), 28], [SALES, ...HALF(2021), 600], [SALES, ...HALF(2020), 500]])]);
  assert.deepEqual([x.measure, x.start, x.end, x.operatingIncome, x.priorStart, x.priorEnd, x.priorOperatingIncome, x.filed, x.form, x.tag], ['operatingIncome', '2021-01-01', '2021-06-30', 60, '2020-01-01', '2020-06-30', 50, '2021-08-01', '10-Q', OP]);
  assert.deepEqual([x.revenue, x.priorRevenue, x.revenueTag, x.reason], [600, 500, SALES, undefined]);
  const alone = interim([quarter('2021-08-01', [[OP, ...Q2(2021), 35], [OP, ...Q2(2020), 28]])]);
  assert.deepEqual([alone.operatingIncome, alone.reason, alone.end, alone.filed], [null, 'no-figure-for-the-year-to-date', '2021-06-30', '2021-08-01']);
});

test('no quarterly report since the annual one is not the same as a missing figure', () => {
  assert.deepEqual(interim([]), { reason: 'no-interim-report' });
  assert.deepEqual(interim([quarter('2020-08-01', [[OP, ...HALF(2020), 50]], { end: '2020-06-30' })]), { reason: 'no-interim-report' });
  const x = interim([quarter('2021-08-01', [])]);
  assert.deepEqual([x.reason, x.operatingIncome, x.end, x.filed], ['not-reported', null, '2021-06-30', '2021-08-01']);
});

test('a report that SEC’s statement sets know and company facts lack', () => {
  const known = { end: '2021-09-30', filed: '2021-11-01', form: '10-Q' };
  assert.deepEqual(interim([], { quarter: known }), { reason: 'report-not-in-company-facts', ...known });
  const half = quarter('2021-08-01', [[OP, ...HALF(2021), 60]]);
  assert.deepEqual([interim([half], { quarter: known }).newerReport, interim([half], { quarter: known }).operatingIncome], [known, 60]);
  assert.equal(interim([half], { quarter: { end: '2021-06-30', filed: '2021-08-01', form: '10-Q' } }).newerReport, undefined);
  assert.deepEqual(interim([], { quarter: { end: '2020-12-31', filed: '2021-01-05', form: '10-Q' } }), { reason: 'no-interim-report' });
  // The sets round a day to the end of its month: a few days later is the same report.
  assert.equal(interim([quarter('2021-08-01', [], { end: '2021-06-26' })], { quarter: { end: '2021-06-30', filed: '2021-08-01', form: '10-Q' } }).newerReport, undefined);
});

test('the same months as the report of that year gave them, beside the restated figure', () => {
  const then = quarter('2020-08-01', [[OP, ...HALF(2020), 90], [SALES, ...HALF(2020), 900]], { end: '2020-06-30' }), late = quarter('2020-12-01', [[OP, ...HALF(2020), 85], [SALES, ...HALF(2020), 850]], { end: '2020-06-30', form: '10-Q/A' });
  const now = quarter('2021-08-01', [[OP, ...HALF(2021), 60], [OP, ...HALF(2020), 50], [SALES, ...HALF(2021), 600], [SALES, ...HALF(2020), 500]]);
  const x = interim([then, late, now]);
  assert.deepEqual([x.priorOperatingIncome, x.priorOperatingIncomeFirst, x.priorRevenue, x.priorRevenueFirst, x.priorFiled], [50, 90, 500, 900, '2020-08-01']);
  const lone = interim([now]);
  assert.deepEqual([lone.priorOperatingIncomeFirst, gap(lone, 'priorOperatingIncomeFirst')], [null, 'no-report-of-that-quarter']);
  const other = interim([quarter('2020-08-01', [['Revenues', ...HALF(2020), 900]], { end: '2020-06-30' }), now]);
  assert.deepEqual([other.priorRevenueFirst, gap(other, 'priorRevenueFirst')], [null, 'not-reported']);
});

test('years of 52 and 53 weeks', () => {
  const x = run([report('10-K', '2021-02-15', [['Assets', null, '2021-01-02', 1000], ['IncomeTaxExpenseBenefit', '2019-12-29', '2021-01-02', 7], [OP, '2019-12-29', '2021-01-02', 100]], [['BS', 1, 0, 'Assets', 'Total assets'], ['IS', 1, 0, OP, OP]]),
    report('10-Q', '2021-08-01', [['Assets', null, '2021-07-03', 1100], [OP, '2021-01-03', '2021-07-03', 60], [OP, '2019-12-29', '2020-06-27', 50]])]).interim;
  assert.deepEqual([x.operatingIncome, x.priorOperatingIncome, x.priorStart, x.priorEnd], [60, 50, '2019-12-29', '2020-06-27']);
});

test('without an operating income: pretax income and interest expense of both periods, named as such', () => {
  const x = run([annual([[PRE, 80], [INT, 20], [SALES, 1000]]), quarter('2021-08-01', [[PRE, ...HALF(2021), 40], [PRE, ...HALF(2020), 30], [INT, ...HALF(2021), 11], [INT, ...HALF(2020), 9], [OP, ...HALF(2021), 99]])]).interim;
  assert.deepEqual([x.measure, x.reason, x.operatingIncome, x.pretaxIncome, x.priorPretaxIncome, x.interestExpense, x.priorInterestExpense, x.tag, x.interestTag], ['pretaxIncome', 'no-such-line-on-the-statement', null, 40, 30, 11, 9, PRE, INT]);
  const minus = run([annual([[PRE, 80], [INT, 20], [SALES, 1000]]), quarter('2021-08-01', [[PRE, ...HALF(2021), 40], [INT, ...HALF(2021), -11]])]).interim;
  assert.deepEqual([minus.interestExpense, gap(minus, 'interestExpense')], [null, 'expense-with-a-minus']);
});

// Annual income statement from the operating income to the income before taxes: with the net interest between them its sign shows.
const NET = 'InterestIncomeExpenseNet', NETS = (y, raw) => report('10-K', (y + 1) + '-02-15', [['Assets', null, y + '-12-31', 1000], ['IncomeTaxExpenseBenefit', ...Y(y), 7], [SALES, ...Y(y), 90000], [OP, ...Y(y), 10000], [NET, ...Y(y), raw], [PRE, ...Y(y), 8000]],
  [['BS', 1, 0, 'Assets', 'Total assets'], ['IS', 1, 0, SALES, 'Sales'], ['IS', 2, 0, OP, 'Operating income'], ['IS', 3, 0, NET, 'Interest expense, net'], ['IS', 4, 0, PRE, 'Income before taxes']]);
const both = (tag, now, then) => [[tag, ...HALF(2021), now], [tag, ...HALF(2020), then]];

test('pretax income and both kinds of interest also beside an operating income; the tag stays that of the measure', () => {
  const both3 = report('10-K', '2021-02-15', [['Assets', null, '2020-12-31', 1000], ['IncomeTaxExpenseBenefit', ...Y(2020), 7], [OP, ...Y(2020), 10000], [INT, ...Y(2020), 2500], [NET, ...Y(2020), -2000], [PRE, ...Y(2020), 8000]],
    [['BS', 1, 0, 'Assets', 'Total assets'], ['IS', 2, 0, OP, 'Operating income'], ['IS', 3, 0, NET, 'Interest expense, net'], ['IS', 4, 0, PRE, 'Income before taxes']]);
  const x = run([both3, quarter('2021-08-01', [...both(OP, 60, 50), ...both(PRE, 52, 41), ...both(INT, 11, 12), ...both(NET, -8, -9)])]).interim;
  assert.deepEqual([x.measure, x.tag, x.reason, x.operatingIncome, x.priorOperatingIncome], ['operatingIncome', OP, undefined, 60, 50]);
  assert.deepEqual([x.pretaxIncome, x.priorPretaxIncome, x.interestExpense, x.priorInterestExpense, x.interestTag], [52, 41, 11, 12, INT]);
  assert.deepEqual([x.interestExpenseNet, x.priorInterestExpenseNet, x.interestNetTag], [8, 9, NET]);
  // A gross expense smaller than the net one is a part.
  const part = run([both3, quarter('2021-08-01', [...both(OP, 60, 50), ...both(INT, 5, 6), ...both(NET, -8, -9)])]).interim;
  assert.deepEqual([part.interestExpense, part.priorInterestExpense, gap(part, 'interestExpense'), part.interestExpenseNet], [null, null, 'only-parts-of-the-interest', 8]);
});

test('net interest only: turned to an expense as in the annual report, never put into the gross field', () => {
  const x = run([NETS(2020, -2000), quarter('2021-08-01', [...both(OP, 60, 50), ...both(NET, -8, 3)])]).interim;
  assert.deepEqual([x.interestExpenseNet, x.priorInterestExpenseNet, x.interestNetTag], [8, -3, NET]);
  assert.deepEqual([x.interestExpense, x.priorInterestExpense, x.interestTag, gap(x, 'interestExpense')], [null, null, null, 'only-net-of-interest-income']);
  assert.deepEqual([x.pretaxIncome, gap(x, 'pretaxIncome'), gap(x, 'priorPretaxIncome')], [null, 'not-reported', 'not-reported']);
  // The annual report gives an income tag the sign of an expense: whether the quarterly report does so too does not show.
  const odd = run([NETS(2020, 2000), quarter('2021-08-01', [...both(OP, 60, 50), ...both(NET, 8, 0)])]).interim;
  assert.deepEqual([odd.interestExpenseNet, gap(odd, 'interestExpenseNet'), odd.priorInterestExpenseNet], [null, 'sign-of-the-net-interest-not-shown', 0]);
});

test('the periods are those of the measure; a field beside it for another period stays empty', () => {
  const year = annual([[OP, 100], [PRE, 80], [INT, 20], [SALES, 1000]]), late = ['2021-01-05', '2021-06-30'], lateThen = ['2020-01-05', '2020-06-30'];
  const x = run([year, quarter('2021-08-01', [...both(OP, 60, 50), [PRE, ...late, 40], [PRE, ...lateThen, 30], ...both(INT, 11, 9)])]).interim;
  assert.deepEqual([x.start, x.end, x.priorStart, x.priorEnd], [...HALF(2021), ...HALF(2020)]);
  assert.deepEqual([x.pretaxIncome, x.priorPretaxIncome, gap(x, 'pretaxIncome'), gap(x, 'priorPretaxIncome')], [null, null, 'other-period-than-the-measure', 'other-period-than-the-measure']);
  assert.deepEqual([x.interestExpense, x.priorInterestExpense], [11, 9]);
});

test('revenue has the period of the measure too, in this year, the year before and its first print', () => {
  const late = ['2021-01-08', '2021-06-30'], lateThen = ['2020-01-08', '2020-06-30'], other = 'other-period-than-the-measure';
  const x = interim([quarter('2021-08-01', [...both(SALES, 600, 500), [OP, ...late, 60], [OP, ...lateThen, 50]])]);
  assert.deepEqual([x.start, x.priorStart, x.operatingIncome, x.priorOperatingIncome], ['2021-01-08', '2020-01-08', 60, 50]);
  assert.deepEqual([x.revenue, x.priorRevenue, gap(x, 'revenue'), gap(x, 'priorRevenue'), gap(x, 'priorRevenueFirst')], [null, null, other, other, other]);
  // Only the year before differs.
  const y = interim([quarter('2021-08-01', [...both(SALES, 600, 500), [OP, ...HALF(2021), 60], [OP, ...lateThen, 50]])]);
  assert.deepEqual([y.revenue, y.priorRevenue, y.start, y.priorStart], [600, null, '2021-01-01', '2020-01-08']);
  // Without a measure the revenue sets the period.
  const z = interim([quarter('2021-08-01', both(SALES, 600, 500))]);
  assert.deepEqual([z.measure, z.start, z.revenue, z.priorRevenue], [null, '2021-01-01', 600, 500]);
  // The operating income of the year before alone does not lend its period to the pretax income.
  const w = run([annual([[OP, 100], [PRE, 80], [SALES, 1000]]), quarter('2021-08-01', [[OP, ...lateThen, 50], ...both(PRE, 40, 30)])]).interim;
  assert.deepEqual([w.measure, w.pretaxIncome, w.priorPretaxIncome, w.priorOperatingIncome, w.priorStart], ['pretaxIncome', 40, 30, null, '2020-01-01']);
  // The first print of the year before for other days is another figure.
  const then = quarter('2020-08-01', [[OP, ...lateThen, 48]], { end: '2020-06-30' });
  const first = interim([then, quarter('2021-08-01', both(OP, 60, 50))]);
  assert.deepEqual([first.priorOperatingIncome, first.priorOperatingIncomeFirst, gap(first, 'priorOperatingIncomeFirst')], [50, null, other]);
  // Two tags of one sum for different days are no sum.
  const sum = { end: '2020-12-31', start: '2020-01-01', f: Object.fromEntries(['revenue', 'operatingIncome', 'pretaxIncome', 'interestExpense', 'interestExpenseNet', 'assets'].map((k) => [k, k === 'operatingIncome' ? { v: 5, tag: 'A+B' } : { v: null }])) };
  const parts = (start) => interimOf(expand(1, 'Test', { a: quarter('2021-08-01', [['A', ...HALF(2021), 1], ['B', start, '2021-06-30', 2]]) }).facts, sum, []);
  assert.deepEqual([parts('2021-01-01').operatingIncome, parts('2021-01-08').operatingIncome, gap(parts('2021-01-08'), 'operatingIncome')], [3, null, 'parts-of-different-periods']);
});

test('an annual figure under no single tag has no counterpart', () => {
  const cell = (tag, v = null) => ({ v, filed: '2021-02-15', v1: v, tag }), none = cell(null);
  const year = { end: '2020-12-31', start: '2020-01-01', f: { revenue: cell(SALES + '-' + OP, 900), operatingIncome: cell(OP, 100), pretaxIncome: none, interestExpense: none, interestExpenseNet: none, assets: none } };
  const x = interimOf(expand(1, 'Test', { '0000000001-21-000001': quarter('2021-08-01', [...both(OP, 60, 50), ...both(SALES, 600, 500)]) }).facts, year, []);
  assert.deepEqual([x.operatingIncome, x.revenue, gap(x, 'revenue'), gap(x, 'priorRevenue')], [60, null, 'annual-figure-under-no-single-tag', 'annual-figure-under-no-single-tag']);
});

test('a tag that has become one row of several is no revenue any more', () => {
  const x = interim([quarter('2021-08-01', [[SALES, ...HALF(2021), 200], ['Revenues', ...HALF(2021), 600], [SALES, ...HALF(2020), 500], ['Revenues', ...HALF(2020), 500]])]);
  assert.deepEqual([x.revenue, gap(x, 'revenue'), x.priorRevenue], [null, 'revenue-tags-disagree', 500]);
});

test('a change of the fiscal year, a report filed before its own period, a sum of two tags', () => {
  // After a transition period of three months the year to date starts anew, and total assets of the year end are no longer in the report.
  const short = report('10-KT', '2021-05-15', [['Assets', null, '2021-03-31', 1050], ['IncomeTaxExpenseBenefit', '2021-01-01', '2021-03-31', 2], [OP, '2021-01-01', '2021-03-31', 20]], [['BS', 1, 0, 'Assets', 'Total assets'], ['IS', 1, 0, OP, OP]]);
  const x = interim([short, quarter('2021-11-01', [[OP, '2021-04-01', '2021-09-30', 60], [OP, '2021-01-01', '2021-09-30', 80], [OP, '2020-04-01', '2020-09-30', 50], [OP, '2020-01-01', '2020-09-30', 70]], { end: '2021-09-30' })]);
  assert.deepEqual([x.operatingIncome, x.start, x.priorOperatingIncome, x.priorStart, 'assetsAtYearEnd' in x], [60, '2021-04-01', 50, '2020-04-01', false]);
  // The day of a stray fact after the filing day is no balance day.
  assert.equal(interim([quarter('2021-08-01', [['Cash', null, '2021-06-30', 5], ['Cash', null, '2021-09-30', 5], ['Goodwill', null, '2021-09-30', 5], ['Goodwill', null, '2021-06-30', 5]], { assets: [] })]).end, '2021-06-30');
  assert.equal(interim([quarter('2021-08-01', [['Revenues', ...HALF(2021), 500], [SALES, ...HALF(2021), 600]])]).revenue, 600);
});

test('two values for one period stay out', () => {
  assert.equal(interim([quarter('2021-08-01', [[OP, ...HALF(2021), 60], [OP, '2021-01-02', '2021-06-30', 61]])]).reason, 'two-values-in-one-filing');
});

test('an amendment counts where it has the figures, else the report before it', () => {
  const first = quarter('2021-08-01', [[OP, ...HALF(2021), 60]]);
  assert.equal(interim([first, quarter('2021-09-01', [[OP, ...HALF(2021), 58]], { form: '10-Q/A' })]).operatingIncome, 58);
  assert.equal(interim([first, quarter('2021-09-01', [], { form: '10-Q/A' })]).operatingIncome, 60);
});

test('total assets of the year end in both reports; the day of a report without totals', () => {
  const x = interim([quarter('2021-08-01', [[OP, ...HALF(2021), 60]], { assets: [['Assets', null, '2021-06-30', 1100], ['Assets', null, '2020-12-31', 700]] })]);
  assert.deepEqual([x.assetsAtYearEnd, x.assetsAtYearEndFirst], [700, 1000]);
  const fund = interim([quarter('2021-08-01', [[OP, ...HALF(2021), 60], ['Cash', null, '2021-06-30', 5], ['Cash', null, '2021-07-20', 5]], { assets: [] })]);
  assert.deepEqual([fund.end, fund.operatingIncome, gap(fund, 'assetsAtYearEnd')], ['2021-06-30', 60, 'not-reported']);
});

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
