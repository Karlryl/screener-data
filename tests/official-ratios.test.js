'use strict';
// Run standalone: node tests/official-ratios.test.js (exit 0 green, 1 red). P/S and P/E from official figures, lib/official-ratios.js.
const assert = require('node:assert/strict');
const { epsTwelveMonths, priceSales, priceEarnings, setRatios } = require('../lib/official-ratios.js');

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

const record = (more = {}) => ({ meta: { ticker: 'MRVL', tradingCurrency: 'USD' }, price: { regularMarketPrice: 175.2, currencyUnit: 'USD' }, marketCap: { value: 175.2 * 878e6, asOf: '2026-12-18' }, metrics: { revenueTTM: { value: 10.53e9 } }, ...more });
const eps = epsTwelveMonths(facts(), AT);
check('both ratios of a clean record', () => {
  const s = record(); setRatios(s, eps);
  assert.ok(Math.abs(s.metrics.pe.value - 109.5) < 1e-9); assert.ok(Math.abs(s.metrics.priceSales.value - 14.608) < 0.001);
  assert.equal(s.metrics.pe.asOf, '2026-12-18'); assert.match(s.metrics.pe.source, /^SEC/);
});
check('a loss has no P/E and no sentence, an unproven figure has a sentence', () => {
  const s = record(); setRatios(s, { value: -1.2, shares: 878e6 });
  assert.equal(s.metrics.pe.value, null); assert.equal(s.metrics.pe.financialMissing, undefined);
  setRatios(s, { value: null, reason: 'number-of-shares-moved' });
  assert.match(s.metrics.pe.financialMissing.reason, /^P\/E wird nicht gezeigt, weil /);
  assert.throws(() => setRatios(record(), { value: null, reason: 'new-reason' }), /no sentence for "new-reason"/);
});
check('price and earnings of different shares, no market value, other currency, revenue below zero', () => {
  assert.equal(priceEarnings(record({ marketCap: { value: 175.2 * 1756e6 } }), eps).reason, 'price-and-earnings-per-share-of-different-shares');
  assert.equal(priceEarnings(record({ marketCap: null }), eps).reason, 'no-market-value');
  assert.equal(priceSales(record({ marketCap: null })).reason, 'no-market-value');
  assert.equal(priceEarnings(record({ price: { regularMarketPrice: 175.2, currencyUnit: 'EUR' } }), eps).reason, 'no-price-in-the-currency-of-the-report');
  assert.equal(priceSales(record({ metrics: { revenueTTM: { value: -5 } } })).reason, 'revenue-not-positive');
  assert.equal(priceSales(record({ metrics: {} })).reason, 'no-revenue-of-twelve-months');
});
console.log(failed ? failed + ' failed' : 'all green');
process.exitCode = failed ? 1 : 0;
