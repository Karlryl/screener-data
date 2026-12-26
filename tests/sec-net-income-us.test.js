'use strict';
// tests/sec-net-income-us.test.js: the parent's profit of US firms that file it under another concept or print it only through its parts (W17 step s8b).
// Rows of the named annual reports, in millions of dollars.
const test = require('node:test'), assert = require('node:assert/strict');
const { printedLines, lineFacts } = require('../lib/sec-printed-lines.js');

const KEY = '202512|12', G = (c) => (c.startsWith(':') ? 'us-gaap' + c : c), COMMON = ':NetIncomeLossAvailableToCommonStockholdersBasic', NCI = ':NetIncomeLossAttributableToNoncontrollingInterest', TAX = [':IncomeTaxExpenseBenefit', 'Income tax expense', 1], SALES = [':Revenues', 'Total revenues', 90000];
const pages = (rows) => [{ kind: 'income', tol: 5e4, rows: [SALES, TAX, ...rows].map(([c, label, v]) => ({ concept: G(c), label, values: { [KEY]: v * 1e6 } })) }];
/** Net income as the store takes it, with the amounts the filing files under SEC's concepts. */
function read(rows, filed = {}) {
  const f = (val) => [{ start: '2025-01-01', end: '2025-12-31', val: val * 1e6 }], at = new Map(Object.entries({ Revenues: 90000, ...filed }).map(([k, v]) => [k, f(v)]));
  const r = lineFacts({ accn: 'k25', form: '10-K', filed: '2026-02-20' }, pages(rows), at, [], 'USD', 1311), x = r.facts.netIncome?.[0];
  return x ? [Math.round(x.val / 1e5) / 10, x.proof ?? null] : r.why('netIncome', KEY).reason;
}
test('profit less the share of others: Occidental and Sempra 2025', () => {
  const OXY = [[':ProfitLoss', 'NET INCOME', 2369], [NCI, 'Less: Net income attributable to noncontrolling interest', -43], [':PreferredStockDividendsAndOtherAdjustments', 'Less: Preferred stock dividends and redemption premiums', -679], ['own:C', 'NET INCOME ATTRIBUTABLE TO COMMON STOCKHOLDERS', 1647]];
  assert.deepEqual(read(OXY, { ProfitLoss: 2369, NetIncomeLossAttributableToNoncontrollingInterest: 43 }), [2326, 'profit-less-the-share-of-others'], '0001628280-26-009059');
  const SRE = [[':ProfitLoss', 'Net income', 2072], [':NetIncomeLossAttributableToNonredeemableNoncontrollingInterest', 'Earnings attributable to noncontrolling interests', -238], [':NetIncomeLossAttributableToRedeemableNoncontrollingInterest', 'Losses attributable to contingently redeemable noncontrolling interest', 3], [':PreferredStockRedemptionPremium', 'Preferred deemed dividends', -11], [':PreferredStockDividendsIncomeStatementImpact', 'Preferred dividends', -29], [':OtherPreferredStockDividendsAndAdjustments', 'Preferred dividends of subsidiary', -1], [COMMON, 'Earnings attributable to common shares', 1796]];
  // Sempra files 1,837, its profit before the preferred dividends of a subsidiary; without that amount they belong to the share of others.
  assert.deepEqual(read(SRE, { ProfitLoss: 2072, NetIncomeLoss: 1837 }), [1837, 'profit-less-the-share-of-others'], '0001032208-26-000010');
  assert.deepEqual(read(SRE, { ProfitLoss: 2072 }), [1836, 'profit-less-the-share-of-others']);
  assert.equal(read(OXY, { ProfitLoss: 2369, NetIncomeLoss: 2000 }), 'only-profit-before-minorities-on-statement', 'another amount filed as the profit of the parent speaks against it');
});
test('a profit under another concept: REX, Match, Booking', () => {
  const rex = (last) => [[':NetInvestmentIncome', 'Net income', 95.1], [':IncomeLossFromContinuingOperationsAttributableToNoncontrollingEntity', 'Net income attributable to noncontrolling interests', -12.1], [COMMON, 'Net income attributable to REX common shareholders', last]];
  assert.deepEqual([read(rex(83)), read(rex(80))], [[83, 'profit-less-minorities'], 'only-profit-after-preferred-dividends-on-statement'], '0000930413-26-000937');
  assert.deepEqual(read([[':IncomeLossFromContinuingOperationsIncludingPortionAttributableToNoncontrollingInterest', 'Net income', 613.5], [NCI, 'Net (income) loss attributable to noncontrolling interests', -0.1], [COMMON, 'Net income attributable to Match Group, Inc. shareholders', 613.4]]), [613.4, 'profit-less-minorities']);
  const alone = (label, ...more) => read([...more, [COMMON, label, 5404]]), after = 'only-profit-after-preferred-dividends-on-statement';
  assert.deepEqual(alone('Net income'), [5404, 'only-profit-on-the-statement'], 'Booking 2025');
  assert.deepEqual([alone('Net income for common stock'), alone('Net income', [':PreferredStockDividendsIncomeStatementImpact', 'Preferred dividends', 3]), alone('Net income', [NCI, 'Noncontrolling interests', 2]), alone('Net income', [COMMON, 'Net income applicable to common stockholders', 5400])], [after, after, after, after], 'Hawaiian Electric and others');
  assert.equal(printedLines(pages([[COMMON, 'Net income', 5404]]), [], (c) => (c === 'NetIncomeLossAttributableToNoncontrollingInterest' ? 7 : null))('netIncome', KEY).reason, after, 'minorities named elsewhere in the filing');
});
