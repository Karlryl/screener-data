'use strict';
// Run standalone: node tests/official-ratios.test.js (exit 0 green, 1 red). P/S, P/E, EV/sales and dividend yield from official figures, lib/official-ratios.js.
const assert = require('node:assert/strict');
const { epsTwelveMonths, otherClaims, claimsProof, equityValue, commonHolders, averageShares, toPriceOfDay, priceSales, priceEarnings, evSales, dividendYield, setRatios } = require('../lib/official-ratios.js');

let failed = 0;
const check = (name, fn) => { try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).slice(0, 500)); } };

// Marvell as filed (USD, shares in units): year to 31.01.2026 3.07, nine months since 1.14, nine months before 2.61. The large gain of
// the third quarter 2025 has left the twelve months; the vendor still showed P/E 54.9 for it on 18.12.2026.
const YEAR = ['2025-02-02', '2026-01-31'], SINCE = ['2026-02-01', '2026-10-31'], BEFORE = ['2025-02-02', '2025-11-01'];
const AT = { end: '2026-10-31', asOf: '2026-12-19' };
const fact = ([start, end], val, filed, accn) => ({ start, end, val, filed, accn });
/** Company facts with earnings per share, income and shares per period. */
function facts({ eps = [3.07, 1.14, 2.61], shares = [870e6, 880e6, 868e6], income, sold = [0, 0, 0], concept = 'EarningsPerShareDiluted' } = {}) {
  const periods = [YEAR, SINCE, BEFORE], filed = ['2026-03-11', '2026-12-03', '2026-12-03'];
  const rows = (list) => periods.map((p, i) => fact(p, list[i], filed[i], 'a' + i)).filter((f) => Number.isFinite(f.val));
  return { facts: { 'us-gaap': {
    [concept]: { units: { 'USD/shares': rows(eps) } }, NetIncomeLoss: { units: { USD: rows(income ?? eps.map((e, i) => e * shares[i])) } },
    WeightedAverageNumberOfDilutedSharesOutstanding: { units: { shares: rows(shares) } }, IncomeLossFromDiscontinuedOperationsNetOfTax: { units: { USD: rows(sold) } } } } };
}
const reason = (f, at = AT) => epsTwelveMonths(f, at).reason;

check('twelve months: year plus nine months less the nine months before', () => {
  const r = epsTwelveMonths(facts(), AT);
  assert.equal(r.value, 1.6); assert.equal(r.shares, 880e6); assert.equal(r.derivation, 'year-plus-months-since-less-months-before'); assert.deepEqual(r.accns, ['a0', 'a1', 'a2']);
});
check('the newest report is an annual one: the printed year alone', () => {
  const r = epsTwelveMonths(facts(), { end: '2026-01-31', asOf: '2026-04-01' });
  assert.equal(r.value, 3.07); assert.equal(r.derivation, 'printed-year');
});
check('nothing filed after the data day is read', () => assert.equal(reason(facts(), { end: '2026-10-31', asOf: '2026-12-01' }), 'no-twelve-months-of-earnings-per-share'));
check('a restated figure replaces the first one', () => {
  const f = facts(); f.facts['us-gaap'].EarningsPerShareDiluted.units['USD/shares'].unshift(fact(BEFORE, 9.99, '2025-12-03', 'old'));
  assert.equal(epsTwelveMonths(f, AT).value, 1.6);
});
check('a split between the year and the restated months stays empty', () => {
  // 3 for 2: the year is on the old shares, the months since and before on the new ones.
  assert.equal(reason(facts({ eps: [3.07, 0.76, 1.74], shares: [870e6, 1320e6, 1302e6] })), 'number-of-shares-moved');
});
check('missing parts, sold business, rounding, foreign row and disagreeing signs stay empty', () => {
  assert.equal(reason(null), 'no-company-facts');
  assert.equal(reason(facts({ eps: [3.07, 1.14, NaN] })), 'no-twelve-months-of-earnings-per-share');
  assert.equal(reason(facts({ shares: [870e6, NaN, 868e6], income: [2.67e9, 1e9, 2.26e9] })), 'a-part-of-the-twelve-months-is-missing');
  assert.equal(reason(facts({ sold: [4e8, 0, 0] })), 'net-income-holds-a-sold-business');
  assert.equal(reason(facts({ eps: [0.3, 0.2, 0.21] })), 'rounding-uncertainty-too-large');
  assert.equal(reason(facts({ income: [2.67e6, 1e6, 2.26e6] })), 'earnings-per-share-do-not-fit-income-and-shares');
  assert.equal(reason(facts({ income: [2.67e9, -1e9, 2.26e9] })), 'earnings-per-share-and-net-income-disagree');
});
check('earnings per share of continuing operations count only when nothing is sold', () => {
  const concept = 'IncomeLossFromContinuingOperationsPerDilutedShare';
  assert.equal(epsTwelveMonths(facts({ concept }), AT).value, 1.6);
  assert.equal(reason(facts({ concept, sold: [1e6, 0, 0] })), 'net-income-holds-a-sold-business');
});

// The cover names one class of common stock, and this listing is it.
const ONE = { count: 878e6, classes: [{ title: 'Common Stock', member: null, count: 878e6, symbols: ['MRVL'] }] }, CLASS = { shares: ONE };
const record = (more = {}) => ({ meta: { ticker: 'MRVL', tradingCurrency: 'USD', mostRecentQuarter: AT.end + 'T00:00:00.000Z' }, price: { regularMarketPrice: 175.2, currencyUnit: 'USD' }, marketCap: { value: 175.2 * 878e6, asOf: '2026-12-18' }, metrics: { revenueTTM: { value: 10.53e9 } }, ...more });
// What scripts/official-eps-report.js writes beside the earnings per share.
const BUILT = { commonHolders: null, averageShares: 878e6 };
const eps = { ...epsTwelveMonths(facts(), AT), ...BUILT };
check('P/E of a clean record, and P/S once the full value is proven', () => {
  const s = record(); setRatios(s, eps, CLASS);
  assert.ok(Math.abs(s.metrics.pe.value - 109.5) < 1e-9); assert.equal(s.metrics.pe.periodEnd, AT.end);
  s.equityValue = { value: s.marketCap.value }; assert.ok(Math.abs(priceSales(s).value - 14.608) < 0.001, 'the full value over the revenue');
  assert.equal(s.metrics.pe.asOf, '2026-12-18'); assert.match(s.metrics.pe.source, /^SEC/);
});
check('a loss has no P/E and no sentence, an unproven figure has a sentence', () => {
  const s = record(); setRatios(s, { value: -1.2, net: -1e9, profit: -1e9, common: null, most: -1e9, shares: 878e6, end: AT.end, ...BUILT });
  assert.equal(s.metrics.pe.value, null); assert.equal(s.metrics.pe.financialMissing, undefined); assert.deepEqual([s.metrics.pe.loss, s.metrics.pe.periodEnd], [true, AT.end]);
  setRatios(s, { value: null, reason: 'number-of-shares-moved', ...BUILT });
  assert.match(s.metrics.pe.financialMissing.reason, /^P\/E wird nicht gezeigt, weil /);
  assert.throws(() => setRatios(record(), { value: null, reason: 'new-reason', ...BUILT }), /no sentence for "new-reason"/);
});
check('price and earnings of different shares, no market value, other currency, revenue below zero', () => {
  assert.equal(priceEarnings(record({ marketCap: { value: 175.2 * 1756e6 } }), eps, CLASS).reason, 'price-and-earnings-per-share-of-different-shares');
  assert.equal(priceEarnings(record(), { ...eps, end: '2026-06-30' }, CLASS).reason, 'earnings-end-on-another-day');
  assert.equal(priceEarnings(record({ marketCap: null }), eps, CLASS).reason, 'no-market-value');
  assert.ok(eps.net > 0); assert.equal(priceEarnings(record(), { ...eps, value: -0.01 }, CLASS).reason, 'loss-per-share-beside-a-profit'); assert.equal(priceEarnings(record(), { ...eps, value: -0.01, net: -5e6, profit: -5e6 }, CLASS).reason, 'loss');
  assert.equal(priceSales(record({ marketCap: null })).reason, 'no-market-value');
  assert.equal(priceEarnings(record({ price: { regularMarketPrice: 175.2, currencyUnit: 'EUR' } }), eps, CLASS).reason, 'no-price-in-the-currency-of-the-report');
  assert.equal(priceSales(record({ metrics: { revenueTTM: { value: -5 } } })).reason, 'revenue-not-positive');
  assert.equal(priceSales(record({ metrics: {} })).reason, 'no-revenue-of-twelve-months');
});

/** Company facts with the income available to the common stock beside the net income; NaN = the period is not printed. */
function withCommon(printed, more = {}) {
  const f = facts(printed), g = f.facts['us-gaap'], days = [YEAR, SINCE, BEFORE], filed = ['2026-03-11', '2026-12-03', '2026-12-03'];
  for (const [concept, list] of Object.entries(more)) g['NetIncomeLossAvailableToCommonStockholders' + concept] = { units: { USD: days.map((p, i) => fact(p, list[i] * 1e6, filed[i], 'a' + i)).filter((x) => Number.isFinite(x.val)) } };
  return f;
}
const peOf = (f) => { const s = record(); setRatios(s, { ...epsTwelveMonths(f, AT), ...BUILT }); return s.metrics.pe; };
// As filed. Live Nation: other owners' claims turn a net income of 151.1 m into -24.4 m. Bandwidth: the year has a basic row only, the nine months a diluted one of 0.
const LYV = { eps: [-0.24, 0.95, 0.82], shares: [231.8e6, 235.1e6, 234.7e6], income: [496.0e6, 353.2e6, 698.1e6] }, LYV_ROWS = { Diluted: [-54.8, 222.8, 192.3], Basic: [-54.8, 222.8, 192.3] };
const BAND = { eps: [-0.43, 0, -0.33], shares: [30.0e6, 38.0e6, 29.7e6], income: [-12.9e6, 11.8e6, -9.9e6] };
check('a loss per share after deductions, beside a net income above zero, is not called a loss of the firm', () => {
  const r = epsTwelveMonths(withCommon(LYV, LYV_ROWS), AT), pe = peOf(withCommon(LYV, LYV_ROWS));
  assert.deepEqual([r.value, Math.round(r.net / 1e5), Math.round(r.profit / 1e5)], [-0.11, -243, 1511]);
  assert.equal(pe.value, null); assert.equal(pe.loss, undefined); assert.match(pe.financialMissing.reason, /^P\/E wird nicht gezeigt, weil nach Abzügen, .* ein Verlust je Aktie bleibt, obwohl die Firma .* einen Gewinn ausweist\.$/);
  assert.equal(peOf(withCommon({ ...LYV, income: [-40e6, 230e6, 200e6] }, LYV_ROWS)).loss, true, 'a net loss of the firm stays a loss');
});
check('income under two concepts is never added up', () => {
  const mixed = withCommon(BAND, { Diluted: [NaN, 0, -9.9], Basic: [-12.9, 11.8, -9.9] }), r = epsTwelveMonths(mixed, AT);
  assert.deepEqual([r.value, r.net, Math.round(r.profit / 1e5)], [-0.1, null, 88]);
  assert.equal(peOf(mixed).loss, undefined); assert.equal(peOf(mixed).financialMissing.caseId, 'official:income-under-different-names');
  assert.match(peOf(mixed).financialMissing.reason, /^P\/E wird nicht gezeigt, weil die Berichte der Firma den Gewinn .* unterschiedlich abgrenzen und deshalb nicht sicher ist, ob je Aktie ein Gewinn oder ein Verlust bleibt\.$/);
  assert.equal(peOf(withCommon({ ...BAND, income: [-12.9e6, -4e6, -9.9e6] }, { Diluted: [NaN, 0, -9.9], Basic: [-12.9, -4, -9.9] })).loss, true, 'the net income alone proves the loss');
});
check('the net income of the firm comes from the filing of the earnings per share, not from a later one in another unit', () => {
  const later = fact(YEAR, 18963e9, '2026-04-30', 'proxy'), f = withCommon({ eps: [0.14, -0.8, 0.32], shares: Array(3).fill(125.3e6), income: [19.0e6, -100.9e6, 44.2e6] }, { Diluted: [17.2, -100.9, 40.1] });
  f.facts['us-gaap'].NetIncomeLoss.units.USD.push(later);
  assert.equal(Math.round(epsTwelveMonths(f, AT).profit / 1e5), -1261); assert.equal(peOf(f).loss, true);
  const g = f.facts['us-gaap']; g.ProfitLoss = g.NetIncomeLoss; delete g.NetIncomeLoss;
  assert.equal(Math.round(epsTwelveMonths(f, AT).profit / 1e5), -1261, 'a firm that prints only the net income with the part of other owners');
});
check('no row in every part: a loss when every printed row says so, open when one does not', () => {
  // Illumina as filed for the twelve months to 2023-04-02: the year only as ProfitLoss, the months only as NetIncomeLoss.
  const split = (income) => {
    const f = facts({ eps: [-28, 0.02, 0.55], shares: [157e6, 158e6, 158e6], income }), g = f.facts['us-gaap'], [year, ...months] = g.NetIncomeLoss.units.USD;
    g.ProfitLoss = { units: { USD: [year] } }; g.NetIncomeLoss.units.USD = months; return f;
  };
  const ilmn = epsTwelveMonths(split([-4404e6, 3e6, 86e6]), AT);
  assert.deepEqual([ilmn.net, ilmn.profit, ilmn.most], [null, null, -4487e6]); assert.equal(peOf(split([-4404e6, 3e6, 86e6])).loss, true);
  // One more row that shows a profit for the months since: nobody can say which name counts.
  const open = split([-4404e6, 3e6, 86e6]); open.facts['us-gaap'].NetIncomeLossAvailableToCommonStockholdersBasic = { units: { USD: [fact(SINCE, 5e9, '2026-12-03', 'a1')] } };
  assert.equal(peOf(open).loss, undefined); assert.equal(peOf(open).financialMissing.caseId, 'official:income-under-different-names');
});
check('the subtracted part counts with its smallest row', () => {
  // The months before stand as +86 m and as -5,000 m; taken off, the second gives the most: -4,404 + 3 + 5,000.
  const f = facts({ eps: [-28, 0.02, 0.55], shares: [157e6, 158e6, 158e6], income: [-4404e6, 3e6, 86e6] }), g = f.facts['us-gaap'], [year, ...months] = g.NetIncomeLoss.units.USD;
  g.ProfitLoss = { units: { USD: [year, fact(BEFORE, -5000e6, '2026-12-03', 'a2')] } }; g.NetIncomeLoss.units.USD = months;
  assert.equal(epsTwelveMonths(f, AT).most, 599e6); assert.equal(peOf(f).financialMissing?.caseId, 'official:income-under-different-names');
});
check('one row of the common stock over all parts proves the loss per share', () => {
  // The diluted row lacks the year, the basic one stands in every part: -12.9 + 2.0 + 9.9 = -1.0 m, beside a net income of 8.8 m.
  const f = withCommon(BAND, { Diluted: [NaN, 0, -9.9], Basic: [-12.9, 2, -9.9] }), r = epsTwelveMonths(f, AT);
  assert.deepEqual([r.net, Math.round(r.common / 1e5), Math.round(r.profit / 1e5)], [null, -10, 88]);
  assert.equal(peOf(f).loss, undefined); assert.equal(peOf(f).financialMissing.caseId, 'official:loss-per-share-after-deductions');
  assert.equal(Math.round(epsTwelveMonths(withCommon(BAND, { Diluted: [NaN, 0, -9.9], Basic: [-12.9, 11.8, -9.9] }), AT).common / 1e5), 88, 'Bandwidth itself: no loss in that row');
});
check('negative earnings per share: what the income behind them proves', () => {
  const beside = 'loss-per-share-beside-a-profit', after = 'loss-per-share-after-deductions', open = 'income-under-different-names';
  for (const [net, profit, common, most, want] of [
    [-5, -5, -5, -5, 'loss'], [null, -5, null, 5, 'loss'], [null, null, null, -5, 'loss'], [5, 9, 5, 9, beside], [-24.4, 151.1, -24.4, 151.1, after],
    [null, 3.6, -30.6, 43.9, after], // Pebblebrook to 2024-09-30: the firm made a profit, the common stock a loss
    [null, null, -14.6, 15.8, 'loss'], // Dine Brands to 2011-09-30: no net income in the filings, the common stock with a loss
    [null, 8.8, 8.8, 23.6, open], [null, null, null, 5, open],
    [-5, null, null, 5, open], // the net income stands only in other filings than the earnings per share, and one row there shows a profit
  ]) assert.equal(priceEarnings(record(), { ...eps, value: -0.1, net, profit, common, most }, CLASS).reason, want, JSON.stringify([net, profit, common, most]));
  for (const key of ['net', 'profit', 'common', 'most']) { const old = { ...eps, value: -0.1 }; delete old[key]; assert.throws(() => setRatios(record(), old), /build eps\.json again/, key); }
});
check('the net income of the firm goes before the one with the part of other owners', () => {
  // Adient as filed: -17 m for the firm, +65 m with the part of other owners.
  const f = facts({ eps: [-0.22, NaN, NaN], shares: [77e6, NaN, NaN], income: [-17e6, NaN, NaN] }), s = record(), at = { end: YEAR[1], asOf: AT.asOf };
  f.facts['us-gaap'].ProfitLoss = { units: { USD: [fact(YEAR, 65e6, '2026-03-11', 'a0')] } }; s.meta.mostRecentQuarter = YEAR[1];
  assert.equal(epsTwelveMonths(f, at).profit, -17e6); assert.equal(priceEarnings(s, epsTwelveMonths(f, at), CLASS).reason, 'loss');
});
check('the limit for a sold business is measured by the net income when the parts use two names', () => {
  const income = [2670.9e6, 1003.2e6, 2265.48e6], rows = { Diluted: [NaN, 1003.2, 2265.48], Basic: [2670.9, 1003.2, 2265.48] }, shape = (sold) => epsTwelveMonths(withCommon({ income, sold: [sold, 0, 0] }, rows), AT);
  assert.deepEqual([shape(30e6).net, shape(30e6).value], [null, 1.6], '2 % of the net income'); assert.equal(shape(100e6).reason, 'net-income-holds-a-sold-business', '7 %');
});
check('earnings per share of exactly zero are no loss', () => {
  for (const more of [{}, { net: -5e6, profit: -5e6 }]) assert.equal(priceEarnings(record(), { ...eps, ...more, value: 0 }, CLASS).reason, 'rounding-uncertainty-too-large');
});

// A balance sheet that adds up: debt of 100, equity of 200 for the owners (preferred stock of 40 in it), 260 with the other owners, a redeemable part of 5.
const DAY = { end: '2026-10-31', asOf: '2026-12-19' }, B = 1e9;
const sheet = (more = {}) => ({ facts: { 'us-gaap': Object.fromEntries(Object.entries({ StockholdersEquity: 200, StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: 260, MinorityInterest: 60, RedeemableNoncontrollingInterestEquityCarryingAmount: 5, PreferredStockValue: 40, Liabilities: 100, LiabilitiesAndStockholdersEquity: 365, ...more })
  .filter(([, v]) => v !== null).map(([k, v]) => [k, { units: { USD: [{ end: DAY.end, val: Math.round(v * B), filed: '2026-12-03' }, { end: '2026-01-31', val: 999 * B, filed: '2026-12-03' }, { end: DAY.end, val: 777 * B, filed: '2026-12-24' }] } }])) } });
const firm = () => { const s = record(); s.meta.mostRecentQuarter = DAY.end; return s; };
const cash = (more = {}) => ({ netDebt: { value: 20 * B, unit: 'USD', end: DAY.end }, shares: { everyClassPriced: true, ...ONE }, dividends: { regularTtm: { value: 0.24, unit: 'USD/shares', end: DAY.end } }, ...more });
check('claims of others: each group once, only the day of the sheet, nothing filed later', () => {
  assert.deepEqual(otherClaims(sheet(), DAY), { value: 105 * B, gap: 0, end: DAY.end, concepts: ['MinorityInterest', 'RedeemableNoncontrollingInterestEquityCarryingAmount', 'PreferredStockValue'], closed: true, alone: false });
  assert.equal(otherClaims(sheet({ PreferredStockValueOutstanding: 40, OtherMinorityInterests: 60 }), DAY).value, 105 * B);
  assert.equal(otherClaims(sheet({ MinorityInterest: null }), DAY).gap, 60 * B);
  assert.equal(otherClaims({ facts: {} }, DAY).value, 0);
});
check('claims between debt and equity: every name counts once, and the sum of the balance sheet has to agree', () => {
  const TOTAL = 'TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests', NCI = 'RedeemableNoncontrollingInterestEquityCarryingAmount', OWN = 'TemporaryEquityCarryingAmountAttributableToParent';
  const COMMON = 'RedeemableNoncontrollingInterestEquityCommonCarryingAmount', claims = (more) => { const c = otherClaims(sheet({ [NCI]: null, PreferredStockValue: null, Liabilities: null, LiabilitiesAndStockholdersEquity: null, ...more }), DAY); return [c.value / B - 60, c.gap / B]; };
  assert.deepEqual(claims({ [TOTAL]: 14 }), [14, 0], 'Henry Schein prints only the total');
  assert.deepEqual(claims({ [COMMON]: 14 }), [14, 0], 'McKesson prints a class of it');
  assert.deepEqual(claims({ [TOTAL]: 14, [NCI]: 9, [OWN]: 5 }), [14, 0], 'the total holds its parts');
  assert.deepEqual(claims({ [NCI]: 9, [COMMON]: 9 }), [9, 0]);
  assert.deepEqual(claims({ [NCI]: 9, [OWN]: 9 }), [9, 0], 'KKR prints one amount under two names');
  const parts = { [NCI]: 9, [OWN]: 5 };
  assert.deepEqual(claims(parts), [14, 5], 'one amount or two: open without the sum');
  assert.deepEqual(claims({ ...parts, Liabilities: 100, LiabilitiesAndStockholdersEquity: 374 }), [14, 0], 'the sum proves two');
  assert.deepEqual(claims({ Liabilities: 100, LiabilitiesAndStockholdersEquity: 374 }), [0, 14], 'Westrock Coffee: the sum shows a claim no row names');
  assert.deepEqual(claims({ RedeemableNoncontrollingInterestEquityFairValue: 14 }), [0, 14], 'another value is a sign, no amount');
  assert.deepEqual(claims({ [TOTAL]: 14, TemporaryEquityLiquidationPreference: 20 }), [14, 0]);
  assert.equal(otherClaims(sheet({ MinorityInterest: null, MinorityInterestInJointVentures: 60 }), DAY).gap, 0);
  const s = firm(), hidden = otherClaims(sheet({ [NCI]: null, RedeemableNoncontrollingInterestEquityFairValue: 40, Liabilities: null, LiabilitiesAndStockholdersEquity: null }), DAY);
  assert.equal(evSales(s, cash(), hidden).reason, 'other-owners-unproven');
});
check('the full value of the equity: empty with its reason until every claim is proven, never a copy of the listed value', () => {
  const alone = { StockholdersEquity: 200, StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: null, MinorityInterest: null, RedeemableNoncontrollingInterestEquityCarryingAmount: null, PreferredStockValue: null, Liabilities: 100, LiabilitiesAndStockholdersEquity: 300 }, of = (more) => otherClaims(sheet({ ...alone, ...more }), DAY);
  // Settled 28.12.2026: silence proves nothing. A sheet that adds up with the owners' equity alone has a name of its own, but is not accepted as proof.
  assert.equal(claimsProof(of({})), 'sheet-adds-up');
  for (const [more, want] of [[{ PreferredStockValue: 40 }, 'other-claims-shown'], [{ MinorityInterest: 1, StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: 201, LiabilitiesAndStockholdersEquity: 301 }, 'other-claims-shown'],
    [{ MinorityInterest: -5, PreferredStockValue: 5 }, 'not-proven'], [{ Liabilities: null }, 'not-proven'], [{ LiabilitiesAndStockholdersEquity: null }, 'not-proven'], [{ LiabilitiesAndStockholdersEquity: 301 }, 'not-proven'],
    [{ StockholdersEquity: null, StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: 200 }, 'not-proven']]) assert.equal(claimsProof(of(more)), want, JSON.stringify(more));
  for (const none of [null, undefined, otherClaims({ facts: {} }, DAY), { value: 0, gap: 0, end: DAY.end, concepts: [] }]) assert.equal(claimsProof(none), 'not-proven');
  for (const [claims, why] of [[of({}), 'claims-not-proven'], [null, 'claims-not-proven'], [of({ PreferredStockValue: 40 }), 'other-claims-shown']]) {
    const s = firm(), cap = s.marketCap.value; setRatios(s, { ...eps, claims }, cash());
    assert.deepEqual([s.equityValue.value, s.equityValue.reason, s.equityValue.label], [null, why, 'Vollständiger Eigenkapital-Vergleichswert']); assert.deepEqual([s.marketCap.value, s.marketCap.label], [cap, 'Börsenwert der notierten Stammaktien']);
    assert.deepEqual([s.metrics.priceSales.value, s.metrics.priceSales.financialMissing.caseId], [null, 'official:' + why]); assert.match(s.metrics.priceSales.financialMissing.reason, /^P\/S wird nicht gezeigt, weil /);
    assert.equal(s.metrics.enterpriseToRevenue.value > 0, claims !== null, 'EV/sales rests on the book values of the claims, not on the full value'); assert.ok(s.metrics.pe.value > 0);
  }
  const bare = firm(); bare.marketCap = { value: null }; setRatios(bare, { ...eps, claims: of({}) }, cash());
  assert.deepEqual([bare.equityValue.value, bare.equityValue.reason, bare.marketCap.label], [null, 'no-market-value', undefined]);
  assert.equal(priceSales(firm()).reason, 'claims-not-proven', 'a record without the field'); assert.equal(equityValue(firm(), { ...of({ PreferredStockValue: 40 }), end: '2026-07-31' }).reason, 'claims-not-proven', 'a balance sheet of another day');
});
check('EV/sales: market value, net debt and the claims of others over the revenue', () => {
  const s = firm(), value = s.marketCap.value;
  assert.ok(Math.abs(evSales(s, cash(), otherClaims(sheet(), DAY)).value - (value + 125 * B) / 10.53e9) < 1e-9);
  assert.equal(evSales(s, cash(), otherClaims(sheet({ MinorityInterest: null }), DAY)).reason, 'other-owners-unproven');
  assert.equal(evSales(s, cash({ netDebt: { value: null, reason: 'x' } }), otherClaims(sheet(), DAY)).reason, 'no-net-debt');
  assert.equal(evSales(s, cash({ netDebt: { value: 20 * B, unit: 'USD', end: '2026-07-31' } }), otherClaims(sheet(), DAY)).reason, 'net-debt-of-another-day');
  assert.equal(evSales(s, cash({ netDebt: { value: -900 * B, unit: 'USD', end: DAY.end } }), otherClaims(sheet(), DAY)).reason, 'enterprise-value-not-positive');
  assert.equal(evSales(s, cash({ shares: { everyClassPriced: false } }), otherClaims(sheet(), DAY)).reason, 'a-class-without-a-price');
  assert.equal(evSales(s, cash({ shares: { reason: 'receipts-registered' } }), otherClaims(sheet(), DAY)).reason, 'number-of-shares-unproven');
  assert.equal(evSales(s, null, null).reason, 'no-net-debt', 'the market value beside it is shown, so its share count is not the reason');
  assert.equal(evSales({ ...firm(), metrics: {} }, cash(), otherClaims(sheet(), DAY)).reason, 'no-revenue-of-twelve-months');
});
check('EV/sales: only over a balance sheet that adds up; a missing row is never zero, and a claim without an amount keeps it empty', () => {
  const s = firm(), ev = (more) => { const c = evSales(s, cash(), otherClaims(sheet(more), DAY)); return c.reason ?? 'shown'; }, SHARES = (n, par, right) => (f) => { const g = f.facts['us-gaap'], put = (k, unit, val) => { if (val !== undefined) g[k] = { units: { [unit]: [{ end: DAY.end, val, filed: '2026-12-03' }] } }; }; put('PreferredStockSharesOutstanding', 'shares', n); put('PreferredStockParOrStatedValuePerShare', 'USD/shares', par); put('PreferredStockLiquidationPreferenceValue', 'USD', right); return f; };
  assert.equal(ev({}), 'shown');
  // Nothing says how large the claims are when a part of the sum is missing: 169 of 620 firms had an EV/sales that way.
  for (const more of [{ Liabilities: null }, { LiabilitiesAndStockholdersEquity: null }, { StockholdersEquity: null, StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: null }]) assert.equal(ev(more), 'balance-sheet-does-not-close', JSON.stringify(more));
  assert.equal(evSales(s, cash(), otherClaims({ facts: {} }, DAY)).reason, 'balance-sheet-does-not-close', 'silence is not zero');
  // Debt in two printed parts and the total of the assets are the same sums under other names.
  assert.equal(ev({ Liabilities: null, LiabilitiesCurrent: 30, LiabilitiesNoncurrent: 70 }), 'shown'); assert.equal(ev({ Liabilities: null, LiabilitiesCurrent: 30, LiabilitiesNoncurrent: 60 }), 'balance-sheet-does-not-close');
  assert.equal(ev({ Liabilities: null, LiabilitiesCurrent: 30 }), 'balance-sheet-does-not-close'); assert.equal(ev({ LiabilitiesAndStockholdersEquity: null, Assets: 365 }), 'shown');
  // No small gap is waved through (it was 1 % of the enterprise value); one printed unit is rounding.
  assert.equal(ev({ LiabilitiesAndStockholdersEquity: 365.001 }), 'shown', 'printed in millions: one million'); assert.equal(ev({ LiabilitiesAndStockholdersEquity: 365.002 }), 'other-owners-unproven'); assert.equal(ev({ LiabilitiesAndStockholdersEquity: 366 }), 'other-owners-unproven');
  // Preferred shares outstanding with a row of zero, or with nothing but their par value: a claim whose amount the sheet does not show.
  const of = (more, ...shares) => otherClaims(SHARES(...shares)(sheet(more)), DAY), with0 = { PreferredStockValue: 0 };
  assert.equal(evSales(s, cash(), of(with0, 2e6)).reason, 'preferred-stock-without-an-amount'); assert.equal(evSales(s, cash(), of({ PreferredStockValue: null }, 2e6)).reason, 'preferred-stock-without-an-amount'); assert.ok(evSales(s, cash(), of(with0, 0)).value > 0, 'none outstanding');
  assert.equal(claimsProof(of({ ...with0, StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: null, MinorityInterest: null, RedeemableNoncontrollingInterestEquityCarryingAmount: null, LiabilitiesAndStockholdersEquity: 300 }, 2e6)), 'other-claims-shown', 'so such a sheet is never one with the owners alone');
  assert.equal(evSales(s, cash(), of({ PreferredStockValue: 0.00002 }, 2e6, 0.01, 5e8)).reason, 'preferred-stock-without-an-amount', '20,000 USD of par value for 500 million'); assert.ok(evSales(s, cash(), of({ PreferredStockValue: 0.5 }, 5e6, 100, 5e8)).value > 0, 'the par value is the right itself'); assert.ok(evSales(s, cash(), of({ PreferredStockValue: 0.4 }, 5e6, 0.01, 5e8)).value > 0, 'a book value below the right is a book value');
  setRatios(s, { ...eps, claims: otherClaims(sheet(), DAY) }, cash()); assert.equal(s.metrics.enterpriseToRevenue.label, 'EV/Umsatz mit Fremd- und Vorzugsanteilen zu Bilanzwerten'); assert.equal(s.metrics.priceSales.label, undefined);
});
// The fiscal year behind earnings yield and book value: net income 700 million, 100 million shares, equity of 5 billion.
const FY = { start: '2025-11-01', end: '2026-10-31' }, MN = 1e6;
const books = ({ year = {}, sheet: at = {} } = {}) => { const g = {}, put = (list, more) => { for (const [k, [unit, val, form = '10-K', filed = '2026-12-10']] of Object.entries(list)) (((g[k] ??= { units: {} }).units[unit]) ??= []).push({ ...more, val, form, filed }); };
  put({ EarningsPerShareBasic: ['USD/shares', 7], WeightedAverageNumberOfSharesOutstandingBasic: ['shares', 100 * MN], ...year }, FY); put({ StockholdersEquity: ['USD', 5 * B], ...at }, { end: FY.end }); return { facts: { 'us-gaap': g } }; };
const holders = (more, own = {}) => commonHolders(books(more), { annual: { annualNetIncome: [{ value: 700 * MN }], annualNetIncomeEnds: [FY.end], annualBalance: [{ totalEquity: 5 * B }], annualBalanceEnds: [FY.end], ...own } }, '2026-12-19');
check('the profit of the common holders: printed, or proven by the earnings per share, never the net income by default', () => {
  const p = (year, own) => { const x = holders({ year }, own).profit; return x.reason ?? x.value / MN; };
  assert.equal(p({}), 700, '7.00 USD x 100 million shares is the whole net income: nothing was taken off');
  assert.equal(p({ NetIncomeLossAvailableToCommonStockholdersBasic: ['USD', 640 * MN] }), 640, 'the printed row goes first');
  assert.equal(p({ EarningsPerShareBasic: ['USD/shares', 6.4], PreferredStockDividendsIncomeStatementImpact: ['USD', 60 * MN] }), 640, 'net income less the printed preferred dividends, as the earnings per share say');
  assert.equal(p({ EarningsPerShareBasic: ['USD/shares', 6.4] }), 'profit-of-the-common-holders-unproven', '60 million went somewhere no row names'); assert.equal(p({ EarningsPerShareBasic: ['USD/shares', 6.4], PreferredStockDividendsIncomeStatementImpact: ['USD', 30 * MN] }), 'profit-of-the-common-holders-unproven');
  for (const gone of ['EarningsPerShareBasic', 'WeightedAverageNumberOfSharesOutstandingBasic']) { const f = books(); delete f.facts['us-gaap'][gone]; assert.equal(commonHolders(f, { annual: { annualNetIncome: [700 * MN], annualNetIncomeEnds: [FY.end] } }, '2026-12-19').profit.reason, 'profit-of-the-common-holders-unproven', gone); }
  // Cents: at 0.10 USD a share half a cent is 5 % of the profit, so preferred dividends of that size would not show.
  assert.equal(p({ EarningsPerShareBasic: ['USD/shares', 0.1] }, { annualNetIncome: [{ value: 10 * MN }] }), 'profit-of-the-common-holders-unproven');
  assert.equal(p({ WeightedAverageNumberOfSharesOutstandingBasic: ['shares', 100 * MN] }, { annualNetIncome: [{ value: 700.5 * MN }] }), 700.5, 'within half a cent a share'); assert.equal(p({}, { annualNetIncome: [{ value: 706 * MN }] }), 'profit-of-the-common-holders-unproven');
  // Unless the sheet of that day shows that there is no preferred and no redeemable stock: then there is nothing to hide.
  const small = (at, per = 0.1) => { const x = holders({ year: { EarningsPerShareBasic: ['USD/shares', per] }, sheet: at }, { annualNetIncome: [{ value: 10 * MN }] }).profit; return x.reason ? 'empty' : x.value / MN; }, NONE = { PreferredStockSharesOutstanding: ['shares', 0] };
  assert.equal(small(NONE), 10); assert.equal(small({ PreferredStockSharesOutstanding: ['shares', 1000], PreferredStockLiquidationPreferenceValue: ['USD', 1 * MN] }), 'empty'); assert.equal(small({ ...NONE, TemporaryEquityCarryingAmountAttributableToParent: ['USD', 9 * MN] }), 'empty'); assert.equal(small(NONE, 0.12), 'empty', 'the earnings per share still have to agree');
  // The same proof on the sheet of the year before says nothing about this year.
  const before = books({ year: { EarningsPerShareBasic: ['USD/shares', 0.1] }, sheet: NONE }); for (const c of Object.values(before.facts['us-gaap'])) for (const list of Object.values(c.units)) for (const x of list) if (!x.start) x.end = '2025-10-31';
  const ends = { annualNetIncome: [10 * MN], annualNetIncomeEnds: [FY.end], annualBalance: [{ totalEquity: 5 * B }], annualBalanceEnds: ['2025-10-31'] }, late = commonHolders(before, { annual: ends }, '2026-12-19'); assert.equal(late.equity.value, 5 * B, 'the sheet of that day is proven'); assert.equal(late.profit.value, null, 'a sheet of another year');
  // A proxy statement rounds, a later filing is not known yet, a quarter is no year.
  assert.equal(p({ NetIncomeLossAvailableToCommonStockholdersBasic: ['USD', 640 * MN, 'DEF 14A'] }), 700); assert.equal(p({ NetIncomeLossAvailableToCommonStockholdersBasic: ['USD', 640 * MN, '10-K', '2026-12-24'] }), 700);
  const f = books(); f.facts['us-gaap'].NetIncomeLossAvailableToCommonStockholdersBasic = { units: { USD: [{ start: '2026-08-01', end: FY.end, val: 150 * MN, form: '10-K', filed: '2026-12-10' }] } }; assert.equal(commonHolders(f, { annual: { annualNetIncome: [700 * MN], annualNetIncomeEnds: [FY.end] } }, '2026-12-19').profit.value, 700 * MN);
  assert.equal(holders({}, { annualNetIncome: [] }).profit.reason, 'profit-of-the-common-holders-unproven'); assert.equal(commonHolders(null, { annual: {} }, '2026-12-19').profit.value, null);
  assert.equal(p({ EarningsPerShareBasic: ['USD/shares', -7] }, { annualNetIncome: [{ value: -700 * MN }] }), -700, 'a loss is one');
});
check('the equity of the common holders: without preferred stock, and only where the sheet shows whether there is any', () => {
  const e = (at, own) => { const x = holders({ sheet: at }, own).equity; return x.reason ?? x.value / B; }, ROWS = { CommonStockValue: ['USD', 1 * MN], AdditionalPaidInCapital: ['USD', 3 * B], RetainedEarningsAccumulatedDeficit: ['USD', 2.5 * B], AccumulatedOtherComprehensiveIncomeLossNetOfTax: ['USD', -1 * MN], TreasuryStockValue: ['USD', 0.5 * B] };
  assert.equal(e({}), 'equity-of-the-common-holders-unproven', 'silence about preferred stock'); assert.equal(e({ PreferredStockSharesOutstanding: ['shares', 0] }), 5, 'none outstanding, printed');
  assert.equal(e(ROWS), 5, 'common stock, paid-in capital, earnings and own shares are all of it'); assert.equal(e({ ...ROWS, RetainedEarningsAccumulatedDeficit: ['USD', 2.4 * B] }), 'equity-of-the-common-holders-unproven');
  assert.equal(e({ PreferredStockValue: ['USD', 0] }), 'equity-of-the-common-holders-unproven', 'a row of zero is no count'); assert.equal(e({ ...ROWS, PreferredStockValue: ['USD', 0] }), 5, 'a row of zero, no count, and nothing left over');
  assert.equal(e({ PreferredStockSharesIssued: ['shares', 0] }), 5); assert.equal(e({ ...ROWS, PreferredStockValue: ['USD', 0], PreferredStockSharesIssued: ['shares', 2 * MN] }), 'preferred-stock-without-a-liquidation-value'); assert.equal(e({ PreferredStockSharesIssued: ['shares', 2 * MN], PreferredStockSharesOutstanding: ['shares', 0] }), 5, 'all bought back');
  // Preferred stock goes out with what its holders get, not with its book value.
  const some = { PreferredStockSharesOutstanding: ['shares', 10 * MN], PreferredStockValue: ['USD', 0.9 * B] };
  assert.equal(e({ ...some, PreferredStockLiquidationPreferenceValue: ['USD', 1 * B] }), 4); assert.equal(e({ ...some, PreferredStockLiquidationPreference: ['USD/shares', 100] }), 4); assert.equal(e(some), 'preferred-stock-without-a-liquidation-value');
  assert.equal(e({ ...some, PreferredStockLiquidationPreferenceValue: ['USD', 0.2 * B] }), 'preferred-stock-without-a-liquidation-value', 'the right of one series only'); assert.equal(e({ ...ROWS, PreferredStockSharesOutstanding: ['shares', 2 * MN] }), 'preferred-stock-without-a-liquidation-value');
  // Outstanding with a row of zero beside a redeemable amount: nobody can say whether they stand in the equity at all.
  assert.equal(e({ PreferredStockSharesOutstanding: ['shares', 2 * MN], PreferredStockLiquidationPreferenceValue: ['USD', 1 * B] }), 4); assert.equal(e({ PreferredStockSharesOutstanding: ['shares', 2 * MN], PreferredStockLiquidationPreferenceValue: ['USD', 1 * B], TemporaryEquityCarryingAmountAttributableToParent: ['USD', 1 * B] }), 'preferred-stock-without-a-liquidation-value');
  assert.equal(e({ PreferredStockSharesOutstanding: ['shares', 0] }, { annualBalance: [{ totalEquity: 5.2 * B }] }), 'equity-of-the-common-holders-unproven', 'the equity of the record is another row, with other owners');
  const s = firm(); setRatios(s, { ...eps, commonHolders: holders({ sheet: { PreferredStockSharesOutstanding: ['shares', 0] } }) }, cash()); assert.deepEqual(s.commonHolders, { profit: { value: 700 * MN, end: FY.end, reason: null }, equity: { value: 5 * B, end: FY.end, reason: null } });
  const none = firm(); setRatios(none, eps, cash()); assert.deepEqual([none.commonHolders.profit.value, none.commonHolders.equity.reason], [null, 'equity-of-the-common-holders-unproven'], 'a firm without company facts');
  // An older eps.json: every earnings yield and book value would be empty with a reason nobody has checked, and no guard would see it.
  for (const key of ['commonHolders', 'averageShares']) { const old = { ...eps }; delete old[key]; assert.throws(() => setRatios(firm(), old, cash()), /average number of shares; build eps\.json again/, key); }
});
check('P/E: earnings and price of one class; near share counts are no proof of it, and several classes are never one sum over one price', () => {
  const pe = (shares, s = record()) => { const x = priceEarnings(s, eps, shares && { shares }); return x.reason ?? 'shown'; };
  assert.equal(pe(ONE), 'shown'); assert.equal(pe({ ...ONE, classes: [{ count: 878e6, symbols: [] }] }), 'shown', 'one class without a symbol on the cover');
  // Two classes whose sum is just the diluted number of shares: it was within the limit of 1.25 and passed.
  assert.equal(pe({ count: 878e6, classes: [{ count: 800e6, symbols: ['MRVL'] }, { count: 78e6, symbols: ['MRVLB'] }] }), 'earnings-class-unproven');
  assert.equal(pe({ ...ONE, classes: [{ count: 878e6, symbols: ['OTHR'] }] }), 'earnings-class-unproven');
  // Nobody has the classes of the cover: that is a gap of ours and says nothing about the firm.
  for (const shares of [null, {}, { classes: [] }, { reason: 'receipts-registered' }]) assert.equal(pe(shares), 'cover-classes-not-read', JSON.stringify(shares));
  const dash = record(); dash.meta.ticker = 'BRK-B'; assert.equal(pe({ ...ONE, classes: [{ count: 878e6, symbols: ['BRKB'] }] }, dash), 'shown', 'a dash in the ticker');
  const s = record(); s.meta.mostRecentQuarter = AT.end; setRatios(s, eps, null); assert.match(s.metrics.pe.financialMissing.reason, /auf dem Deckblatt/);
  setRatios(s, eps, { shares: { ...ONE, classes: [{ count: 878e6, symbols: ['OTHR'] }] } }); assert.match(s.metrics.pe.financialMissing.reason, /derselben Aktienart/);
  // 100 shares and 40 units worth the same: the value of all 140 against the 100 shares of the earnings gives 1.40, although the class is right. So the full value is no part of it.
  const units = record(); units.equityValue = { value: 1.4 * units.marketCap.value }; assert.equal(pe(ONE, units), 'shown');
});
check('claims beside the listed classes: no ratio on the part value, a P/E only for the shares behind the earnings per share', () => {
  const part = (shares) => { const s = firm(), n = shares ?? s.marketCap.value / 175.2; s.listedSharesValue = { value: n * 175.2, currency: 'USD', label: 'Wert der notierten Aktien', shares: shares === null ? null : n, priceDay: '2026-12-18', countDay: '2026-11-01' }; s.marketCap = { value: null, asOf: '2026-12-17' }; return s; };
  const s = part(), entry = { ...eps, end: DAY.end, claims: otherClaims(sheet(), DAY) }, own = s.listedSharesValue.shares;
  setRatios(s, entry, cash());
  for (const [field, why] of [['priceSales', 'units-beside-the-cover'], ['enterpriseToRevenue', 'units-beside-the-cover'], ['dividendYield', 'dividend-share-base-unproven']]) assert.deepEqual([s.metrics[field].value, s.metrics[field].financialMissing.caseId], [null, 'official:' + why], field);
  assert.match(s.metrics.priceSales.financialMissing.reason, /^P\/S wird nicht gezeigt, weil /);
  assert.ok(Math.abs(s.metrics.pe.value - 175.2 / eps.value) < 1e-9); assert.equal(s.metrics.pe.asOf, '2026-12-18');
  // Diluted shares that hold the units too (Blackstone prints profit per share of its own stock): not the shares of this price.
  assert.equal(priceEarnings(part(own * 0.6), entry, CLASS).reason, 'price-and-earnings-per-share-of-different-shares');
  assert.equal(priceEarnings(part(null), entry, CLASS).reason, 'units-beside-the-cover', 'several listed classes');
  // Without the value of the listed shares nothing changes.
  const none = firm(); none.marketCap = { value: null }; assert.equal(priceEarnings(none, entry, CLASS).reason, 'no-market-value');
});
check('the value of the listed shares follows the price like a market value, and goes with a step like a split', () => {
  const at = (now) => { const s = record({ price: { regularMarketPrice: now, currencyUnit: 'USD' }, marketCap: { value: null, asOf: '2026-01-02' } }); s.listedSharesValue = { value: 1000, shares: 10, priceDay: '2026-12-18' }; toPriceOfDay(s, 100, '2026-12-22', 100); return s; };
  assert.deepEqual(at(110).listedSharesValue, { value: 1100, shares: 10, priceDay: '2026-12-22' });
  const held = at(50); assert.deepEqual([held.listedSharesValue, held.marketCap.value, held.marketCap.heldFor], [undefined, null, 'price-moved-like-a-split']);
});
check('other owners are never counted twice: a value that holds their units by right of exchange gives no EV/sales', () => {
  const s = firm(); s.marketCap.source = 'SEC 10-Q, share count x price of the listed class, other classes by their right of exchange';
  assert.equal(evSales(s, cash(), otherClaims(sheet(), DAY)).reason, 'other-owners-unproven');
  // The true label of such a value, and a firm without other owners: nothing can count twice.
  const { labelByRights } = require('../lib/share-class-rights.js'), named = labelByRights({ marketCap: { value: 1 } }, { value: 1, form: '10-Q', byRight: [{ class: 'B', accn: 'x' }] });
  assert.match(named.marketCap.source, /right of exchange/);
  assert.ok(evSales(s, cash(), otherClaims(sheet({ StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: null, MinorityInterest: null, RedeemableNoncontrollingInterestEquityCarryingAmount: null, PreferredStockValue: null, LiabilitiesAndStockholdersEquity: 300 }), DAY)).value > 0);
});
check('dividend yield: declared dividends over the price; unknown is never zero', () => {
  assert.ok(Math.abs(dividendYield(firm(), cash(), eps).value - 0.24 / 175.2 * 100) < 1e-9);
  assert.equal(dividendYield(firm(), cash({ dividends: { regularTtm: { value: null, reason: 'x' } } }), eps).reason, 'no-declared-dividend');
  assert.equal(dividendYield(firm(), null, eps).reason, 'no-declared-dividend');
  assert.equal(dividendYield(firm(), cash({ dividends: { regularTtm: { value: 0.24, unit: 'USD/shares', end: '2026-04-30' } } }), eps).reason, 'dividend-too-old');
  // A 2-for-1 split between the declarations and the price.
  assert.equal(dividendYield({ ...firm(), marketCap: { value: 175.2 * 1756e6, asOf: '2026-12-18' } }, cash(), eps).reason, 'dividend-share-base-unproven');
  // The yield is dividend and price of one class. Earnings per share are no part of it: 35 firms were empty for want of them. A printed average number of shares is its check.
  assert.ok(Math.abs(dividendYield(firm(), cash(), { value: null, reason: 'x', averageShares: 878e6 }).value - 0.24 / 175.2 * 100) < 1e-9);
  // Without a figure of the earnings, the average alone has to show a 2-for-1 split after the quarter, shares printed in thousands, and that nothing is printed.
  for (const averageShares of [439e6, 878e3, null, undefined]) assert.equal(dividendYield(firm(), cash(), { value: null, reason: 'earnings-per-share-do-not-fit-income-and-shares', averageShares }).reason, 'dividend-share-base-unproven', String(averageShares));
  assert.equal(dividendYield(firm(), cash(), undefined).reason, 'dividend-share-base-unproven');
  const of = (shares) => cash({ shares: { everyClassPriced: true, ...shares } }), two = { count: 878e6, classes: [{ count: 800e6, symbols: ['MRVL'] }, { count: 78e6, symbols: ['MRVLB'] }] };
  for (const shares of [two, { count: 878e6, classes: [{ count: 878e6, symbols: ['OTHR'] }] }]) assert.equal(dividendYield(firm(), of(shares), eps).reason, 'dividend-share-base-unproven', JSON.stringify(shares));
  for (const shares of [{}, { reason: 'receipts-registered' }]) assert.equal(dividendYield(firm(), cash({ shares }), eps).reason, 'cover-classes-not-read', JSON.stringify(shares));
  for (const e of [eps, { value: null, reason: 'x', averageShares: 878e6 }]) assert.equal(dividendYield({ ...firm(), marketCap: { value: null, asOf: '2026-12-18', heldFor: 'price-moved-like-a-split' } }, cash(), e).reason, 'dividend-share-base-unproven', 'an open split, also without earnings per share to show it');
});
check('the newest printed average number of shares: the quarter before the months since, diluted before basic, nothing of another day', () => {
  const rows = (concept, list) => ({ [concept]: { units: { shares: list.map(([start, end, val, filed = '2026-12-03']) => ({ start, end, val, filed })) } } }), of = (g) => averageShares({ facts: { 'us-gaap': g } }, AT);
  const list = [['2026-02-01', AT.end, 870e6], ['2026-08-02', AT.end, 880e6], ['2026-08-02', AT.end, 860e6, '2026-12-01'], ['2026-05-03', '2026-08-01', 500e6], ['2026-08-02', AT.end, 1e6, '2026-12-24']];
  assert.equal(of(rows('WeightedAverageNumberOfDilutedSharesOutstanding', list)), 880e6); assert.equal(of(rows('WeightedAverageNumberOfSharesOutstandingBasic', list)), 880e6);
  assert.equal(of({ ...rows('WeightedAverageNumberOfSharesOutstandingBasic', [['2026-08-02', AT.end, 7]]), ...rows('WeightedAverageNumberOfDilutedSharesOutstanding', list) }), 880e6); assert.equal(of({}), null); assert.equal(averageShares(null, AT), null);
});
check('a market value of an earlier day follows the price, a step like a split withholds it', () => {
  const at = (now, then, close = then) => { const s = record({ price: { regularMarketPrice: now, currencyUnit: 'USD' }, marketCap: { value: 1000, asOf: '2026-12-18' } }); toPriceOfDay(s, then, '2026-12-22', close); return s.marketCap; };
  assert.deepEqual(at(110, 100), { value: 1100, asOf: '2026-12-22' });
  assert.deepEqual(at(100, 100), { value: 1000, asOf: '2026-12-18' });
  for (const [now, then] of [[50, 100], [66, 100], [150, 100], [100, null], [null, 100], [80, 100], [75.5, 100]]) {
    const cap = at(now, then); assert.equal(cap.value, null, now + '/' + then); assert.equal(cap.heldFor, now && then ? 'price-moved-like-a-split' : 'no-price-of-both-days');
  }
  const held = record({ marketCap: { value: null, heldFor: 'price-moved-like-a-split' } });
  assert.deepEqual([priceSales(held).reason, priceEarnings(held, eps, CLASS).reason, evSales(held, cash(), null).reason], Array(3).fill('price-moved-like-a-split'));
  assert.ok(Math.abs(at(78, 100).value - 780) < 1e-9 && Math.abs(at(82, 100).value - 820) < 1e-9);
  // The close of the store day is recalculated after a split: 5 for 4, a stock dividend of 5 %, no close at all. A dividend moves it a little.
  for (const [now, close] of [[80, 80], [95.2, 95.24], [100, 80], [100, null]]) assert.equal(at(now, 100, close).value, null, now + '/' + close);
  assert.equal(at(110, 100, 96.1).value, 1100);
});
check('setRatios writes all four fields, the empty ones with a sentence', () => {
  const s = firm(); setRatios(s, { ...eps, claims: otherClaims(sheet(), DAY) }, cash());
  assert.equal(s.metrics.dividendYield.periodEnd, cash().dividends.regularTtm.end); assert.equal(s.metrics.enterpriseToRevenue.periodEnd, DAY.end);
  assert.ok(s.metrics.enterpriseToRevenue.value > 20); assert.ok(s.metrics.dividendYield.value > 0.1);
  setRatios(s, eps, null);
  assert.match(s.metrics.enterpriseToRevenue.financialMissing.reason, /^EV\/Sales wird nicht gezeigt/); assert.match(s.metrics.dividendYield.financialMissing.reason, /^Dividendenrendite wird nicht gezeigt/);
});
console.log(failed ? failed + ' failed' : 'all green');
process.exitCode = failed ? 1 : 0;
