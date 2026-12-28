'use strict';
// tests/sec-net-income-us.test.js: the parent's profit of US firms that file it under another concept or print it only through its parts (W17 step s8b).
// Rows of the named annual reports, in millions of dollars.
const test = require('node:test'), assert = require('node:assert/strict');
const { printedLines, lineFacts } = require('../lib/sec-printed-lines.js');

const KEY = '202512|12', G = (c) => (c.startsWith(':') ? 'us-gaap' + c : c), COMMON = ':NetIncomeLossAvailableToCommonStockholdersBasic', NCI = ':NetIncomeLossAttributableToNoncontrollingInterest', TAX = [':IncomeTaxExpenseBenefit', 'Income tax expense', 1], SALES = [':Revenues', 'Total revenues', 90000];
const pages = (rows, tol = 5e4) => [{ kind: 'income', tol, rows: [SALES, TAX, ...rows].map(([c, label, v]) => ({ concept: G(c), label, values: { [KEY]: v * 1e6 } })) }];
/** Net income as the store takes it, with the amounts the filing files under SEC's concepts. */
function read(rows, filed = {}, tol = 5e4) {
  const f = (val) => [{ start: '2025-01-01', end: '2025-12-31', val: val * 1e6 }], at = new Map(Object.entries({ Revenues: 90000, ...filed }).map(([k, v]) => [k, f(v)]));
  const r = lineFacts({ accn: 'k25', form: '10-K', filed: '2026-02-20' }, pages(rows, tol), at, [], 'USD', 1311), x = r.facts.netIncome?.[0];
  return x ? [Math.round(x.val / 1e5) / 10, x.proof ?? null] : r.why('netIncome', KEY).reason;
}
test('profit less the share of others: Occidental and Sempra 2025', () => {
  const OXY = [[':ProfitLoss', 'NET INCOME', 2369], [NCI, 'Less: Net income attributable to noncontrolling interest', -43], [':PreferredStockDividendsAndOtherAdjustments', 'Less: Preferred stock dividends and redemption premiums', -679], ['own:C', 'NET INCOME ATTRIBUTABLE TO COMMON STOCKHOLDERS', 1647]];
  assert.deepEqual(read(OXY, { ProfitLoss: 2369, NetIncomeLossAttributableToNoncontrollingInterest: 43 }), [2326, 'profit-less-the-share-of-others'], '0001628280-26-009059');
  const SRE = [[':ProfitLoss', 'Net income', 2072], [':NetIncomeLossAttributableToNonredeemableNoncontrollingInterest', 'Earnings attributable to noncontrolling interests', -238], [':NetIncomeLossAttributableToRedeemableNoncontrollingInterest', 'Losses attributable to contingently redeemable noncontrolling interest', 3], [':PreferredStockRedemptionPremium', 'Preferred deemed dividends', -11], [':PreferredStockDividendsIncomeStatementImpact', 'Preferred dividends', -29], [':OtherPreferredStockDividendsAndAdjustments', 'Preferred dividends of subsidiary', -1], [COMMON, 'Earnings attributable to common shares', 1796]];
  // Sempra files 1,837, its profit before the preferred dividends of a subsidiary; without that amount nothing says whose they are.
  assert.deepEqual(read(SRE, { ProfitLoss: 2072, NetIncomeLoss: 1837 }), [1837, 'profit-less-the-share-of-others'], '0001032208-26-000010');
  assert.equal(read(SRE, { ProfitLoss: 2072 }), 'only-profit-before-minorities-on-statement');
  assert.deepEqual(read(SRE, { ProfitLoss: 2072, NetIncomeLoss: 1837 }, 5e5), [1837, 'profit-less-the-share-of-others'], 'also where the page only counts in millions');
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
const BEFORE = 'only-profit-before-minorities-on-statement', SHARE = 'profit-less-the-share-of-others', PREF = ':PreferredStockDividendsIncomeStatementImpact', total = (v, label = 'Net income') => [':ProfitLoss', label, v];
test('preferred dividends of a subsidiary without preferred shares of the firm: the filed amount decides (Sempra 2026)', () => {
  const q3 = [total(1114), [NCI, 'Earnings attributable to noncontrolling interests', -231], ['sre:P', 'Preferred deemed dividends of subsidiary', -6], [COMMON, 'Earnings attributable to common shares', 877]];
  const q2 = [total(942), [NCI, 'Earnings attributable to noncontrolling interests', -145], [PREF, 'Preferred dividends of subsidiary', -1], [COMMON, 'Earnings attributable to common shares', 796]];
  assert.deepEqual([read(q3, { NetIncomeLoss: 883 }, 5e5), read(q2, { NetIncomeLoss: 797 }, 5e5)], [[883, SHARE], [797, SHARE]], '0001032208-26-000054 and -000045');
  assert.deepEqual([read(q3, { NetIncomeLoss: 877 }), read(q3), read(q3, { NetIncomeLoss: 850 })], [[877, 'filed-as-the-parents-profit'], [877, 'profit-less-minorities'], BEFORE]);
});
test('a loss printed without a minus: the share of others is turned with it', () => {
  const parts = (label, nci, pref, common) => [total(60, label), [NCI, 'Less loss attributable to non-controlling interests', nci], [PREF, 'Preferred stock dividends', pref], [COMMON, 'Net loss attributable to common stockholders', common]];
  assert.deepEqual([read(parts('Net loss', -5, 2, 57), { ProfitLoss: -60 }), read(parts('Net loss', 5, 2, 57), { ProfitLoss: -60 }), read(parts('Net loss (income)', -5, 2, 57)), read(parts('Net loss', -5, 2, 57), { ProfitLoss: -60, NetIncomeLoss: -55 })], Array(4).fill([-55, SHARE]), 'the form of Ivanhoe Electric 2024, with a preferred dividend');
  assert.equal(read(parts('Net loss', -5, 2, 57), { ProfitLoss: -60, NetIncomeLoss: -50 }), BEFORE);
  assert.equal(read(parts('Net loss', -5, 2, 53), { ProfitLoss: -60 }), BEFORE, 'a dividend does not make a loss smaller');
});
test('minorities and preferred shares in one row cannot be parted (Shift4), those of a subsidiary can stay together (Entergy)', () => {
  const page = (label, concept = NCI) => read([total(100), [concept, label, -11], [COMMON, 'Net income attributable to common stockholders', 89]]);
  for (const l of ['Net income attributable to noncontrolling interests and preferred stock dividends', 'Less: Dividends on Preferred Stock and redeemable noncontrolling interests', 'Net income attributable to noncontrolling interests and preferred shareholders']) assert.deepEqual([page(l), page(l, 'own:X')], [BEFORE, BEFORE], l);
  assert.deepEqual(page('Preferred dividend requirements of subsidiaries and net income (loss) attributable to noncontrolling interests', 'own:X'), [89, 'profit-less-minorities']);
});
test('a row of stockholders and unit holders before the share of the partnership is not the one of the shareholders', () => {
  const upTo = (label, op, ...pref) => read([total(100), [NCI, 'Net income attributable to noncontrolling interests in joint ventures', -5], ...pref, ['own:A', label, pref.length ? 85 : 95], ...(op ? [[':NoncontrollingInterestInNetIncomeLossOperatingPartnershipsRedeemable', 'Net income attributable to noncontrolling interests in the Operating Partnership', -2]] : []), [COMMON, 'Net income attributable to common stockholders', (pref.length ? 85 : 95) - (op ? 2 : 0)]]);
  const both = 'Net income attributable to common stockholders and OP unitholders', pref = [PREF, 'Preferred stock dividends', -10];
  assert.deepEqual([upTo(both, true, pref), upTo(both, true), upTo(both, false)], [[93, SHARE], [93, 'profit-less-minorities'], [95, 'profit-less-minorities']]);
  assert.deepEqual(read([total(100), [NCI, 'Noncontrolling interest', 5], [PREF, 'Preferred stock dividends', 10], [COMMON, 'Net income attributable to common shareholders / unitholders', 85]]), [95, SHARE], 'the last row of the profit, as American Homes 4 Rent names it');
});
test('the unit of the page is the one it is printed in, and only one share of others may fit', () => {
  const page = (all, nci, pref, common) => read([total(all), [NCI, 'Net income attributable to noncontrolling interests', nci], [PREF, 'Preferred stock dividends', pref], [COMMON, 'Net income attributable to common shareholders', common]], {}, 5e5);
  assert.deepEqual([page(3, 0.4, -0.3, 2.3), page(3, 0.4, 0.3, 3.4), page(100.1, 5.1, 3.1, 92.1)], [[2.6, SHARE], BEFORE, [95, SHARE]], 'a page in millions that prints tenths: a tenth is rounding, one million is not');
  assert.deepEqual([page(677, 1, 1, 676), page(1351, 4, 4, 1347), page(677, 40, 20, 616)], [BEFORE, BEFORE, [637, SHARE]], 'Ameren 2026: within the rounding the one million may go either way');
  const wec = (all, sub, nci, common) => read([total(all), [PREF, 'Preferred stock dividends of subsidiary', sub], [NCI, 'Net (income) loss attributed to noncontrolling interests', nci], [COMMON, 'Net income attributed to common shareholders', common]], {}, 5e5);
  assert.deepEqual([wec(390.3, 0.3, -0.7, 389.3), wec(270.2, 0.3, 1.4, 271.3), wec(390.3, 0.3, -0.7, 390.3)], [[389.3, 'profit-less-minorities'], [271.3, 'profit-less-minorities'], BEFORE], 'WEC Energy 0000783325-26-000107 prints both ways at once');
  assert.deepEqual(page(100, 4, 4, 100), [104, SHARE], 'a dividend never raises the profit, so the loss of the others does');
});
test('a premium on preferred shares lowers the profit like a dividend, and a page with tenths is held to the tenth', () => {
  const row = (nci, pref, premium, common) => read([total(100), [NCI, 'Net loss attributable to noncontrolling interests', nci], [PREF, 'Preferred stock dividends', pref], [':PreferredStockRedemptionPremium', 'Redemption premium on preferred stock', premium], [COMMON, 'Net income attributable to common stockholders', common]], { NetIncomeLossAttributableToNoncontrollingInterest: nci }, 500);
  assert.equal(typeof row(11, -5, -10, 94), 'string', 'turned, the premium would make up for a wrong sign of the minorities');
  assert.deepEqual(row(11, -5, -10, 96), [111, SHARE]);
  // Bought back below its price, the preferred share raises the profit: 5 more for it and 5 for the minorities give the same row as 5 and 5 the other way.
  const gain = [[NCI, 'Net income attributable to noncontrolling interests', 5], [':PreferredStockRedemptionPremium', 'Redemption of preferred stock', 5], [COMMON, 'Net income attributable to common stockholders', 100]];
  assert.equal(typeof read([total(100), ...gain], { ProfitLoss: 100 }, 500), 'string');
  const tenths = (nci, common, filed) => read([total(100), [NCI, 'Net income attributable to noncontrolling interests', nci], [COMMON, 'Net income attributable to common stockholders', common]], filed, 5e5);
  assert.equal(typeof tenths(-1.2, 98.0, { NetIncomeLoss: 98.8 }), 'string');
  assert.equal(typeof tenths(-1.2, 98.0, {}), 'string', 'the rows themselves miss by eight tenths');
  assert.equal(typeof tenths(-1.2, 98.8, { NetIncomeLoss: 98.0 }), 'string', 'the filed amount misses by eight tenths');
  assert.equal(tenths(-1.2, 98.8, { NetIncomeLoss: 98.8 })[0], 98.8);
  assert.equal(typeof read([total(100), [NCI, 'Net income attributable to noncontrolling interests (including preferred stock dividends)', -11], [COMMON, 'Net income attributable to common stockholders', 89]]), 'string');
});
test('the only profit of a statement: no other profit filed, no other owners, nothing else named', () => {
  const after = 'only-profit-after-preferred-dividends-on-statement', only = [5404, 'only-profit-on-the-statement'], one = (filed, ...more) => read([[COMMON, 'Net income', 5404], ...more], filed);
  assert.deepEqual([one({ ProfitLoss: 5404 }), one({ NetIncomeLoss: 5000 }), one({ ProfitLoss: 5900 }), one({ NetIncomeLossAttributableToRedeemableNoncontrollingInterest: 7 })], [only, after, after, after]);
  assert.equal(one({}, ['own:O', 'Less: net income attributable to Continuing LLC Owners', -40], ['own:Y', 'Net income attributable to Firm, Inc.', 5364]), after);
  assert.equal(one({}, [COMMON, 'Net income', 5300]), after, 'the same name with another amount');
  assert.deepEqual(one({}, [':IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments', 'Income before taxes', 6000]), only, 'the concept of the profit before taxes only speaks of minorities');
});
test('a profit under another concept: what is no whole profit, and what the earnings per share do not prove', () => {
  const parts = (concept, ...more) => read([[concept, 'Net income', 100], [NCI, 'Net income attributable to noncontrolling interests', -8], ['own:P', 'Net income attributable to common stockholders', 92], ...more]);
  assert.deepEqual(parts(':NetInvestmentIncome'), [92, 'profit-less-minorities']);
  for (const c of [COMMON, ':NetIncomeLossAttributableToRedeemableNoncontrollingInterest']) assert.equal(typeof parts(c), 'string', c);
  const eps = (concept) => read([[concept, 'Net income', 100], [':EarningsPerShareBasic', 'Basic (in dollars per share)', 2.5], [':WeightedAverageNumberOfSharesOutstandingBasic', 'Basic (in shares)', 40]], { ProfitLoss: 100 });
  assert.deepEqual([eps(':ProfitLoss'), eps(':NetInvestmentIncome')], [[100, 'earnings-per-share'], 'not-on-statement']);
});
