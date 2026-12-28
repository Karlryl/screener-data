'use strict';
// Run standalone: node tests/official-ratios.test.js (exit 0 green, 1 red). P/S, P/E, EV/sales and dividend yield from official figures, lib/official-ratios.js.
const assert = require('node:assert/strict');
const { epsTwelveMonths, otherClaims, claimsProof, equityValue, toPriceOfDay, priceSales, priceEarnings, evSales, dividendYield, setRatios } = require('../lib/official-ratios.js');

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

const record = (more = {}) => ({ meta: { ticker: 'MRVL', tradingCurrency: 'USD', mostRecentQuarter: AT.end + 'T00:00:00.000Z' }, price: { regularMarketPrice: 175.2, currencyUnit: 'USD' }, marketCap: { value: 175.2 * 878e6, asOf: '2026-12-18' }, metrics: { revenueTTM: { value: 10.53e9 } }, ...more });
const eps = epsTwelveMonths(facts(), AT);
check('P/E of a clean record, and P/S once the full value is proven', () => {
  const s = record(); setRatios(s, eps);
  assert.ok(Math.abs(s.metrics.pe.value - 109.5) < 1e-9); assert.equal(s.metrics.pe.periodEnd, AT.end);
  s.equityValue = { value: s.marketCap.value }; assert.ok(Math.abs(priceSales(s).value - 14.608) < 0.001, 'the full value over the revenue');
  assert.equal(s.metrics.pe.asOf, '2026-12-18'); assert.match(s.metrics.pe.source, /^SEC/);
});
check('a loss has no P/E and no sentence, an unproven figure has a sentence', () => {
  const s = record(); setRatios(s, { value: -1.2, net: -1e9, profit: -1e9, common: null, most: -1e9, shares: 878e6, end: AT.end });
  assert.equal(s.metrics.pe.value, null); assert.equal(s.metrics.pe.financialMissing, undefined); assert.deepEqual([s.metrics.pe.loss, s.metrics.pe.periodEnd], [true, AT.end]);
  setRatios(s, { value: null, reason: 'number-of-shares-moved' });
  assert.match(s.metrics.pe.financialMissing.reason, /^P\/E wird nicht gezeigt, weil /);
  assert.throws(() => setRatios(record(), { value: null, reason: 'new-reason' }), /no sentence for "new-reason"/);
});
check('price and earnings of different shares, no market value, other currency, revenue below zero', () => {
  assert.equal(priceEarnings(record({ marketCap: { value: 175.2 * 1756e6 } }), eps).reason, 'price-and-earnings-per-share-of-different-shares');
  assert.equal(priceEarnings(record(), { ...eps, end: '2026-06-30' }).reason, 'earnings-end-on-another-day');
  assert.equal(priceEarnings(record({ marketCap: null }), eps).reason, 'no-market-value');
  assert.ok(eps.net > 0); assert.equal(priceEarnings(record(), { ...eps, value: -0.01 }).reason, 'loss-per-share-beside-a-profit'); assert.equal(priceEarnings(record(), { ...eps, value: -0.01, net: -5e6, profit: -5e6 }).reason, 'loss');
  assert.equal(priceSales(record({ marketCap: null })).reason, 'no-market-value');
  assert.equal(priceEarnings(record({ price: { regularMarketPrice: 175.2, currencyUnit: 'EUR' } }), eps).reason, 'no-price-in-the-currency-of-the-report');
  assert.equal(priceSales(record({ metrics: { revenueTTM: { value: -5 } } })).reason, 'revenue-not-positive');
  assert.equal(priceSales(record({ metrics: {} })).reason, 'no-revenue-of-twelve-months');
});

/** Company facts with the income available to the common stock beside the net income; NaN = the period is not printed. */
function withCommon(printed, more = {}) {
  const f = facts(printed), g = f.facts['us-gaap'], days = [YEAR, SINCE, BEFORE], filed = ['2026-03-11', '2026-12-03', '2026-12-03'];
  for (const [concept, list] of Object.entries(more)) g['NetIncomeLossAvailableToCommonStockholders' + concept] = { units: { USD: days.map((p, i) => fact(p, list[i] * 1e6, filed[i], 'a' + i)).filter((x) => Number.isFinite(x.val)) } };
  return f;
}
const peOf = (f) => { const s = record(); setRatios(s, epsTwelveMonths(f, AT)); return s.metrics.pe; };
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
  ]) assert.equal(priceEarnings(record(), { ...eps, value: -0.1, net, profit, common, most }).reason, want, JSON.stringify([net, profit, common, most]));
  for (const key of ['net', 'profit', 'common', 'most']) { const old = { ...eps, value: -0.1 }; delete old[key]; assert.throws(() => setRatios(record(), old), /build eps\.json again/, key); }
});
check('the net income of the firm goes before the one with the part of other owners', () => {
  // Adient as filed: -17 m for the firm, +65 m with the part of other owners.
  const f = facts({ eps: [-0.22, NaN, NaN], shares: [77e6, NaN, NaN], income: [-17e6, NaN, NaN] }), s = record(), at = { end: YEAR[1], asOf: AT.asOf };
  f.facts['us-gaap'].ProfitLoss = { units: { USD: [fact(YEAR, 65e6, '2026-03-11', 'a0')] } }; s.meta.mostRecentQuarter = YEAR[1];
  assert.equal(epsTwelveMonths(f, at).profit, -17e6); assert.equal(priceEarnings(s, epsTwelveMonths(f, at)).reason, 'loss');
});
check('the limit for a sold business is measured by the net income when the parts use two names', () => {
  const income = [2670.9e6, 1003.2e6, 2265.48e6], rows = { Diluted: [NaN, 1003.2, 2265.48], Basic: [2670.9, 1003.2, 2265.48] }, shape = (sold) => epsTwelveMonths(withCommon({ income, sold: [sold, 0, 0] }, rows), AT);
  assert.deepEqual([shape(30e6).net, shape(30e6).value], [null, 1.6], '2 % of the net income'); assert.equal(shape(100e6).reason, 'net-income-holds-a-sold-business', '7 %');
});
check('earnings per share of exactly zero are no loss', () => {
  for (const more of [{}, { net: -5e6, profit: -5e6 }]) assert.equal(priceEarnings(record(), { ...eps, ...more, value: 0 }).reason, 'rounding-uncertainty-too-large');
});

// Equity rows of a balance sheet: 200 for the owners, 260 with the other owners, a redeemable part of 5 and preferred stock of 40.
const DAY = { end: '2026-10-31', asOf: '2026-12-19' }, B = 1e9;
const sheet = (more = {}) => ({ facts: { 'us-gaap': Object.fromEntries(Object.entries({ StockholdersEquity: 200, StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: 260, MinorityInterest: 60, RedeemableNoncontrollingInterestEquityCarryingAmount: 5, PreferredStockValue: 40, ...more })
  .filter(([, v]) => v !== null).map(([k, v]) => [k, { units: { USD: [{ end: DAY.end, val: v * B, filed: '2026-12-03' }, { end: '2026-01-31', val: 999 * B, filed: '2026-12-03' }, { end: DAY.end, val: 777 * B, filed: '2026-12-24' }] } }])) } });
const firm = () => { const s = record(); s.meta.mostRecentQuarter = DAY.end; return s; };
const cash = (more = {}) => ({ netDebt: { value: 20 * B, unit: 'USD', end: DAY.end }, shares: { everyClassPriced: true }, dividends: { regularTtm: { value: 0.24, unit: 'USD/shares', end: DAY.end } }, ...more });
check('claims of others: each group once, only the day of the sheet, nothing filed later', () => {
  assert.deepEqual(otherClaims(sheet(), DAY), { value: 105 * B, gap: 0, end: DAY.end, concepts: ['MinorityInterest', 'RedeemableNoncontrollingInterestEquityCarryingAmount', 'PreferredStockValue'], alone: false });
  assert.equal(otherClaims(sheet({ PreferredStockValueOutstanding: 40, OtherMinorityInterests: 60 }), DAY).value, 105 * B);
  assert.equal(otherClaims(sheet({ MinorityInterest: null }), DAY).gap, 60 * B);
  assert.equal(otherClaims({ facts: {} }, DAY).value, 0);
});
check('claims between debt and equity: every name counts once, and the sum of the balance sheet has to agree', () => {
  const TOTAL = 'TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests', NCI = 'RedeemableNoncontrollingInterestEquityCarryingAmount', OWN = 'TemporaryEquityCarryingAmountAttributableToParent';
  const COMMON = 'RedeemableNoncontrollingInterestEquityCommonCarryingAmount', claims = (more) => { const c = otherClaims(sheet({ [NCI]: null, PreferredStockValue: null, ...more }), DAY); return [c.value / B - 60, c.gap / B]; };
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
  const s = firm(), hidden = otherClaims(sheet({ [NCI]: null, RedeemableNoncontrollingInterestEquityFairValue: 40 }), DAY);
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
check('claims beside the listed classes: no ratio on the part value, a P/E only for the shares behind the earnings per share', () => {
  const part = (shares) => { const s = firm(), n = shares ?? s.marketCap.value / 175.2; s.listedSharesValue = { value: n * 175.2, currency: 'USD', label: 'Wert der notierten Aktien', shares: shares === null ? null : n, priceDay: '2026-12-18', countDay: '2026-11-01' }; s.marketCap = { value: null, asOf: '2026-12-17' }; return s; };
  const s = part(), entry = { ...eps, end: DAY.end, claims: otherClaims(sheet(), DAY) }, own = s.listedSharesValue.shares;
  setRatios(s, entry, cash());
  for (const [field, why] of [['priceSales', 'units-beside-the-cover'], ['enterpriseToRevenue', 'units-beside-the-cover'], ['dividendYield', 'dividend-share-base-unproven']]) assert.deepEqual([s.metrics[field].value, s.metrics[field].financialMissing.caseId], [null, 'official:' + why], field);
  assert.match(s.metrics.priceSales.financialMissing.reason, /^P\/S wird nicht gezeigt, weil /);
  assert.ok(Math.abs(s.metrics.pe.value - 175.2 / eps.value) < 1e-9); assert.equal(s.metrics.pe.asOf, '2026-12-18');
  // Diluted shares that hold the units too (Blackstone prints profit per share of its own stock): not the shares of this price.
  assert.equal(priceEarnings(part(own * 0.6), entry).reason, 'price-and-earnings-per-share-of-different-shares');
  assert.equal(priceEarnings(part(null), entry).reason, 'units-beside-the-cover', 'several listed classes');
  // Without the value of the listed shares nothing changes.
  const none = firm(); none.marketCap = { value: null }; assert.equal(priceEarnings(none, entry).reason, 'no-market-value');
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
  assert.ok(evSales(s, cash(), otherClaims({ facts: {} }, DAY)).value > 0);
});
check('dividend yield: declared dividends over the price; unknown is never zero', () => {
  assert.ok(Math.abs(dividendYield(firm(), cash(), eps).value - 0.24 / 175.2 * 100) < 1e-9);
  assert.equal(dividendYield(firm(), cash({ dividends: { regularTtm: { value: null, reason: 'x' } } }), eps).reason, 'no-declared-dividend');
  assert.equal(dividendYield(firm(), null, eps).reason, 'no-declared-dividend');
  assert.equal(dividendYield(firm(), cash({ dividends: { regularTtm: { value: 0.24, unit: 'USD/shares', end: '2026-04-30' } } }), eps).reason, 'dividend-too-old');
  // A 2-for-1 split between the declarations and the price.
  assert.equal(dividendYield({ ...firm(), marketCap: { value: 175.2 * 1756e6, asOf: '2026-12-18' } }, cash(), eps).reason, 'dividend-share-base-unproven');
  assert.equal(dividendYield(firm(), cash(), { value: null, reason: 'x' }).reason, 'dividend-share-base-unproven');
});
check('a market value of an earlier day follows the price, a step like a split withholds it', () => {
  const at = (now, then, close = then) => { const s = record({ price: { regularMarketPrice: now, currencyUnit: 'USD' }, marketCap: { value: 1000, asOf: '2026-12-18' } }); toPriceOfDay(s, then, '2026-12-22', close); return s.marketCap; };
  assert.deepEqual(at(110, 100), { value: 1100, asOf: '2026-12-22' });
  assert.deepEqual(at(100, 100), { value: 1000, asOf: '2026-12-18' });
  for (const [now, then] of [[50, 100], [66, 100], [150, 100], [100, null], [null, 100], [80, 100], [75.5, 100]]) {
    const cap = at(now, then); assert.equal(cap.value, null, now + '/' + then); assert.equal(cap.heldFor, now && then ? 'price-moved-like-a-split' : 'no-price-of-both-days');
  }
  const held = record({ marketCap: { value: null, heldFor: 'price-moved-like-a-split' } });
  assert.deepEqual([priceSales(held).reason, priceEarnings(held, eps).reason, evSales(held, cash(), null).reason], Array(3).fill('price-moved-like-a-split'));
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
