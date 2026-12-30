'use strict';
// tests/sec-profit-sum.test.js: the second gate before a net income (lib/sec-profit-sum.js, W17 step 2l). The way from the last cost to earnings per share is known row by row and adds up, or the field is empty.
const test = require('node:test'), assert = require('node:assert/strict');
const { unproven, kindOf, NO_END } = require('../lib/sec-profit-sum.js'), { doubt, rowReader, NOT_KNOWN, NO_SUM } = require('../lib/sec-profit-rows.js'), { printedLines } = require('../lib/sec-printed-lines.js');
const { latestReport } = require('../lib/sec-latest-report.js'), { readSeries } = require('../lib/sec-quarter-series.js');

const KEY = '202609|3', M = 1e6, g = (c) => (c.includes(':') ? c : 'us-gaap:' + c), COMMON = 'NetIncomeLossAvailableToCommonStockholdersBasic', MIN = 'NetIncomeLossAttributableToNoncontrollingInterest', OCI = 'OtherComprehensiveIncomeLossNetOfTax', GOING = 'IncomeLossFromContinuingOperations', PREFERRED = 'PreferredStockDividendsIncomeStatementImpact';
const page = (rows) => ({ kind: 'income', tol: 0.5 * M, rows: [['Revenues', 'Revenues', 900], ...rows].map(([concept, label, v]) => ({ concept: g(concept), label, values: { [KEY]: v * M } })) });
const read = (rows, name = 'X Inc.') => printedLines([page(rows)], [], undefined, [name])('netIncome', KEY), why = (rows, name) => { const a = read(rows, name); return a.rows ? a.rows[0].values[KEY] / M : a.reason; };
/** A quarterly report with these rows, as the box and the series read it. */
function report(rows, name = 'X Inc.') {
  const span = { start: '2026-07-01', end: '2026-09-30' }, accn = '0000000009-26-000003', filed = '2026-11-02', p = page(rows);
  const subs = { cik: 9, name, sic: '3571', formerNames: [], filings: { files: [], recent: { form: ['10-Q'], filingDate: [filed], reportDate: [span.end], accessionNumber: [accn], items: [''], primaryDocument: ['x.htm'] } } };
  const gaap = Object.fromEntries(['Revenues', 'ProfitLoss', 'NetIncomeLoss'].map((c) => [c, p.rows.filter((r) => r.concept === g(c))]).filter(([, l]) => l.length).map(([c, l]) => [c, { units: { USD: l.map((r) => ({ ...span, accn, filed, form: '10-Q', fy: 2026, fp: 'Q3', val: r.values[KEY] })) } }]));
  return { subs, asOf: '2026-11-03', instances: [], facts: { cik: 9, entityName: name, facts: { 'us-gaap': gaap } }, prints: { [accn]: [p] } };
}
/** What the reader, the box and the series show of its net income. */
function ways(rows, name = 'X Inc.') {
  const given = report(rows, name), a = read(rows, name);
  return [a.rows ? a.rows[0].values[KEY] : null, latestReport(given).row?.netIncome.value ?? null, readSeries(given).firm?.quarters[0].netIncome.value ?? null].map((v) => (v === null ? null : v / M));
}
const pre = ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', 'Income before income taxes', 157], tax = ['IncomeTaxExpenseBenefit', 'Income tax expense', 7], op = ['OperatingIncomeLoss', 'Operating income', 160], eps = ['EarningsPerShareBasic', 'Basic', 0.000001];
const all = (v) => ['ProfitLoss', 'Net income', v], ni = (v, l = 'Net income') => ['NetIncomeLoss', l, v], min = (v) => [MIN, 'Noncontrolling interests', v], units = 'Preferred unit distributions', members = 'Distributions to Class B members', sponsor = 'Entitlement of the sponsor';

const EMPTY = {
  'A: a part of the own name can be somebody else, and no row says who gets the other 40': [[tax, all(150), ni(110, 'Net income attributable to Beta Corp.')], 'Alpha Beta Inc.'],
  'C: a claim filed as the tax is no tax row': [[['IncomeTaxExpenseBenefit', units, 20], ni(130)]],
  'C: nor beside a true one': [[tax, ['IncomeTaxExpenseBenefit', units, 20], ni(130)]],
  'D: the holders of one class are not all holders (the first gate refuses it already)': [[tax, all(100), ni(90, 'Net income attributable to Class A stockholders')]],
  'E: a claim filed as an amount per share': [[tax, ['PreferredStockDividendsPerShareDeclared', units, 20], ni(130)]],
  'E: the same without a tax row': [[['PreferredStockDividendsPerShareDeclared', units, 20], ni(130)]],
  'E: a share of others filed as earnings per share, below the figure': [[tax, ni(150), ['EarningsPerShareBasic', 'Net income attributable to noncontrolling interests', 40], eps]],
  'E: a class of units filed per share between total and figure': [[tax, all(150), ['PreferredStockDividendsPerShareDeclared', 'Class B units', 20], ni(130, 'Net income attributable to the Company')]],
  'F: nothing above the profit says where the costs end': [[['DistributionsMadeToMemberOrLimitedPartnerCashDistributionsPaid', members, 20], ni(130)]],
  "F: the same under a concept of the firm's own": [[['own:ClassB', members, 20], ni(130)]],
  'G: a claim filed as a cost': [[tax, ['InterestExpense', members, 20], ni(130)]],
  'G: a word nobody has listed, filed as a cost': [[tax, ['InterestExpense', sponsor, 20], ni(130)]],
  "G: a listed cost with a holder's word before it": [[tax, ['InterestExpense', "Sponsor's interest", 20], ni(130)]],
  'G: the same under gains': [[tax, ['GainLossOnSaleOfProperties', 'Loss allocated to the sponsor', 20], ni(130)]],
  "G: investors' share of a gain": [[tax, ['GainLossOnSaleOfProperties', "Investors' share of gain on sale", 20], ni(130)]],
  'G: below the operating result': [[op, ['own:X', sponsor, 20], ni(130)]],
  'G: below the total of the costs': [[['CostsAndExpenses', 'Total expenses', 740], ['own:X', sponsor, 20], ni(130)]],
  'G: filed as the total of the costs': [[['CostsAndExpenses', sponsor, 20], ni(130)]],
  'G: filed as the operating result': [[['OperatingIncomeLoss', 'Operating partnership units', 20], ni(130)]],
  'G: listed words under a concept of holders': [[tax, [PREFERRED, 'Other items', 20], ni(130)]],
  'between the profit before tax and the tax': [[pre, ['own:X', sponsor, 20], tax, ni(130)]],
  'no row at all: profit before tax less tax is 150': [[pre, tax, ni(130)]],
  'filed as comprehensive income, above the figure': [[pre, tax, [OCI, sponsor, 20], ni(130)]],
  'the same below the operating result': [[op, [OCI, sponsor, 20], ni(130)]],
  'the same below the profit of all': [[pre, tax, all(150), [OCI, sponsor, 40]]],
  'a profit by business that is the share of somebody': [[tax, [GOING, 'Earnings attributable to the sponsor from continuing operations', 20], ni(130)]],
  'the same with the members of a class': [[op, [GOING, 'Earnings from continuing operations attributable to Class B members', 20], ni(130)]],
  'the same below the profit of all': [[op, all(150), [GOING, 'Net income from continuing operations attributable to Beta Corp', 40], eps]],
  'a second owner between the profit of all and the figure': [[pre, tax, all(150), ['own:A', 'Net income attributable to Beta Corp', 40], ni(110, 'Net income attributable to Alpha')], 'Alpha Inc.'],
  'a general partnership holds a share too': [[tax, ['own:G', 'General partnership interest', 20], ni(130)]],
};
const SHOWN = [
  [150, [tax, ni(150)]], [150, [op, ['InterestExpense', 'Interest expense', 10], ni(150)]], [150, [['CostsAndExpenses', 'Total expenses', 740], ni(150)]], [150, [pre, tax, ni(150)]],
  [155, [pre, tax, ['IncomeLossFromEquityMethodInvestments', 'Equity in income of affiliated companies', 5], ni(155)]],
  [110, [tax, all(150), min(40), ni(110, 'Net income attributable to X Inc.')]], [110, [pre, tax, all(150), min(40), ni(110, 'Net income attributable to the Company'), [OCI, 'Unrealized gains, net of tax', 3]]],
];

test('neither a name nor a filed concept alone proves whose profit a row is, or that a row takes nothing: reader, box and series', () => {
  for (const [what, [rows, name]] of Object.entries(EMPTY)) assert.deepEqual(ways(rows, name), [null, null, null], what);
  for (const [value, rows] of SHOWN) assert.deepEqual(ways(rows), [value, value, value]);
});

test('two gates, one behind the other: what is shown is the answer of the first one, unchanged, or nothing', () => {
  const near = (x) => Math.abs(x) <= M, gates = (rows, name = 'X Inc.') => { const a = read(rows, name), row = (a.rows || a.held?.rows)?.[0], list = page(rows).rows, mine = row && list.find((r) => r.concept === row.concept && r.label === row.label); return !mine ? null : { a, first: doubt(list, KEY, mine, near, rowReader([name])), second: unproven(list, KEY, mine, near) }; };
  for (const [rows, name] of [...Object.values(EMPTY), ...SHOWN.map(([, rows]) => [rows])]) {
    const x = gates(rows, name);
    if (x) assert.deepEqual([!!x.a.rows, x.a.reason ?? null], [!x.first && !x.second, (x.first || x.second)?.reason ?? null]);
  }
  // Federal Realty adds up, 68.985 less 2.816, but one row for two owners is on no list of the first gate; Coinbase prints a diluted amount and no basic one.
  const realty = [op, all(68.985), [MIN, 'Net income attributable to noncontrolling interests', -2.816], ni(66.169, 'NET INCOME ATTRIBUTABLE TO THE TRUST / PARTNERSHIP')], diluted = [pre, tax, ni(150), ['NetIncomeLossAvailableToCommonStockholdersDiluted', 'Diluted', 152]];
  assert.deepEqual([realty, diluted].map((rows) => { const x = gates(rows); return [x.first?.reason, x.second, x.a.reason, x.a.rows]; }), [[NOT_KNOWN, null, NOT_KNOWN, null], [NO_SUM, null, NO_SUM, null]]);
  // What the second one refuses is kept, so that later filings can still be held against it.
  assert.equal(read([['own:ClassB', members, 20], ni(130)]).held.rows[0].values[KEY], 130 * M);
});

test('what ends the costs is said by the printed name and the filed concept together', () => {
  const end = (concept, label) => why([[concept, label, 700], ni(150)]);
  for (const [concept, label] of [['IncomeTaxExpenseBenefit', 'Provision for income taxes'], ['OperatingIncomeLoss', 'Income from operations'], ['CostsAndExpenses', 'Total costs and expenses'], ['OperatingExpenses', 'Total operating expenses'], ['NoninterestExpense', 'Total noninterest expense'], ['NetInvestmentIncome', 'Net investment income']]) assert.equal(end(concept, label), 150, label);
  for (const [concept, label] of [['OtherExpenses', 'Income from operations'], ['own:Tax', 'Provision for income taxes'], ['OperatingExpenses', 'Marketing expenses'], ['CostsAndExpenses', 'Costs and expenses'], ['OperatingIncomeLoss', 'Operating distributions'], ['IncomeTaxExpenseBenefit', 'Provision for the trust']]) assert.equal(end(concept, label), NO_END, label);
  // From the first tax row on everything is read, not only from the last one.
  assert.equal(why([pre, ['own:X', sponsor, 20], ['IncomeTaxExpenseBenefit', 'Income tax expense', 7], ni(130)]), NOT_KNOWN);
});

test('each kind of row in the second gate; what the name of a figure per share, a profit by business or comprehensive income has to say', () => {
  const kind = (concept, label, v = 5 * M) => kindOf({ concept: g(concept), label }, v);
  assert.deepEqual([kind('ProfitLoss', 'Net income'), kind('NetIncomeLoss', 'Net income attributable to anybody'), kind(COMMON, 'Net income available to common stockholders'), kind(MIN, 'Noncontrolling interests'), kind('own:P', units), kind(GOING, 'Net income from continuing operations'), kind(OCI, 'Unrealized gains, net of tax'), kind('own:X', sponsor)], ['all', 'holder', 'common', 'others', 'claim', 'part', 'beside', null]);
  assert.deepEqual([kind('EarningsPerShareBasic', 'Basic'), kind('WeightedAverageNumberOfSharesOutstandingBasic', 'Shares outstanding'), kind('EarningsPerShareBasic', 'Net income', 1.2), kind('EarningsPerShareBasic', 'Class B units'), kind('EarningsPerShareBasic', members)], ['share', 'share', 'share', null, null]);
  assert.deepEqual([kind('IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments', 'Net earnings from continuing operations'), kind('IncomeLossFromContinuingOperationsAttributableToNoncontrollingEntity', 'Continuing operations')], ['part', 'others'], 'FIS: a concept before the minorities is not their share');
  for (const [concept, label] of [[PREFERRED, 'Net income'], [MIN, units], [OCI, members], ['own:B', 'Net income before transactions'], ['own:O', 'Net income attributable to other shareholders']]) assert.equal(kind(concept, label), null, label);
});

test('every rule of the second gate by itself, also where the first one would refuse the page too', () => {
  const near = (x) => Math.abs(x) <= M, company = 'Net income attributable to the Company', pref = [PREFERRED, units, 5];
  // The rows of a page, the figure asked for marked by a true at its end.
  const second = (...rows) => { const list = page(rows.map((r) => r.slice(0, 3))).rows; return unproven(list, KEY, list[rows.findIndex((r) => r[3]) + 1], near)?.reason ?? null; }, asked = (row) => [...row, true];
  assert.equal(second(tax, all(150), min(40), asked(ni(110, company)), pref, [COMMON, 'Net income available to common stockholders', 105], eps), null, 'the page without a fault');
  assert.deepEqual([second(['IncomeTaxExpenseBenefit', 'Income tax attributable to the partnership', 20], asked(ni(130))), second(['IncomeTaxExpenseBenefit', 'Tax receivable agreement', 20], asked(ni(130)))], [NO_END, NO_END], 'words of holders, words nobody has listed');
  assert.equal(second(['PreferredStockDividendsPerShareDeclared', units, 20], tax, asked(ni(130))), NOT_KNOWN, 'a claim in disguise above the end of the costs');
  assert.deepEqual([second(tax, [PREFERRED, 'Other items', 20], asked(ni(130))), second(tax, ['InterestExpense', 'Interest allocated to the partnership', 20], asked(ni(130)))], [NOT_KNOWN, NOT_KNOWN], 'a cost whose concept, or whose name, speaks of holders');
  assert.equal(second(tax, all(150), asked([GOING, 'Net income from continuing operations', 150])), NO_SUM, 'a profit by business is not the figure');
  assert.equal(second(op, asked(all(150)), [GOING, 'Net income from continuing operations attributable to Beta Corp', 40], eps), NO_SUM, 'a part of the profit of somebody else');
  assert.equal(second(tax, asked(all(150)), eps, min(40)), NO_SUM, 'minorities below earnings per share');
  assert.equal(second(tax, all(150), min(40), ['own:R', 'Redeemable noncontrolling interests', -40], asked(ni(150, company))), NO_SUM, 'two shares that cancel out');
  assert.equal(second(tax, all(150), min(40), asked(ni(110, company)), ['own:P', 'Net income attributable to somebody', 70]), NO_SUM, 'another profit that leads nowhere');
  assert.equal(second(tax, all(150), pref, asked(ni(150, company))), NO_SUM, 'a claim above the figure');
  assert.equal(second(tax, all(37), min(5), asked(ni(32, company)), [COMMON, company, 37], pref), NO_SUM, 'a higher profit beside a claim, and no word of common holders');
  assert.equal(second(tax, all(65), min(5), asked(ni(60, company)), pref, ni(60, company)), NO_SUM, 'the same figure above and below a claim');
  assert.equal(second(tax, all(-15), min(2), asked(ni(-17, 'Net income available to common shareholders')), ['own:Partner', "General partner's interest", 3], ['own:P', 'Net income attributable to X Inc.', -16], ['own:Q', 'Net income available to common shareholders', -17]), NO_SUM, 'a profit within the rounding is no other one between the two (made up at random, seed 108771: right is -13)');
});

test('a refused figure is handed on for the comparison with later filings, and never into what is published', () => {
  const { officialStatements } = require('../lib/sec-official-statements.js'), given = report([['own:ClassB', members, 20], ni(130)]), cell = officialStatements(given.facts, { asOf: given.asOf, prints: given.prints }).quarters[0].netIncome;
  assert.deepEqual([cell.value, cell.reason, cell.held.value, JSON.stringify(cell).includes('130000000')], [null, NO_END, 130 * M, false]);
  const series = readSeries(given).firm.quarters[0].netIncome;
  assert.deepEqual([series.value, series.reason, 'held' in series], [null, NO_END, false]);
});
