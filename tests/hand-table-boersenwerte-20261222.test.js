'use strict';
// Guard for the market-cap rows of 22.12.2026: Yahoo counted share classes twice (CSR, OPFI) or voting shares without value (CNH).
// Values are copied from the stored packets of run 50462063286 (19.12.2026) and run through the REAL lib/market-cap-guard.js.
// Break-once on test data only: --prove-red runs the same packets under tickers without a row and must exit 1. No wall clock.
const test = require('node:test'), assert = require('node:assert/strict');
const guard = require('../lib/market-cap-guard.js');
const red = process.argv.includes('--prove-red');
// ticker: [vendor market cap, price in USD, listing currency, USD per listing currency, filed count]
const SEEN = {
  CSR: [2011409664, 58.3, 'USD', 1, 16823940], OPFI: [820063680, 5.72, 'USD', 1, 84729541], CNH: [18499352576, 11.52, 'USD', 1, 1235413682],
  '1CNHI.MI': [20010977302.60828, 12.461325424, 'EUR', 1.0668943, 1235413682], '37C.DE': [18434768899.25243, 11.479782668, 'EUR', 1.0668943, 1235413682],
  'CNHI.VI': [18469034061.82543, 11.501120554, 'EUR', 1.0668943, 1235413682],
};
const packet = (t, value) => {
  const [mc, price, cur, rate] = SEEN[t], asOf = '2026-12-19T08:30:00.000Z';
  return { meta: { ticker: red ? 'NOROW' : t, asOf, tradingCurrency: cur, tradingCurrencyOriginal: cur, reportingCurrency: 'USD', fxConverted: true, tradingFxRateApplied: rate },
    price: { regularMarketPrice: price, currencyUnit: 'USD' }, marketCap: { value: value ?? mc, source: 'yahoo_quote', asOf },
    metrics: { enterpriseValue: { value: 1 }, enterpriseToRevenue: { value: 1 } } };
};
for (const [t, [mc, price, , , count]] of Object.entries(SEEN)) test(t + ': price times the filed count, vendor ratios empty, German reason', () => {
  const s = packet(t); guard.applyMarketCapGuard(s);
  assert.ok(Math.abs(s.marketCap.value / (price * count) - 1) < 1e-6, 'value ' + s.marketCap.value);
  assert.equal(s.marketCap.yahooValue, mc);
  assert.equal(s.metrics.enterpriseValue, null); assert.equal(s.metrics.enterpriseToRevenue, null);
  assert.ok(s.meta.marketCapReason.includes(count.toLocaleString('de-DE')) && guard.table[t].source.quote.includes(count.toLocaleString('en-US')));
  const right = packet(t, price * count); guard.applyMarketCapGuard(right);
  assert.equal(right.marketCap.value, price * count, 'a right vendor value stays untouched');
  assert.equal(right.marketCap.source, 'yahoo_quote');
  const other = packet(t, mc * 1.2); guard.applyMarketCapGuard(other);
  assert.equal(other.marketCap.value, null, 'an unknown third count is not shown');
});
test('OPFI falls below the size limit, CSR and CNH stay above; CSR with partnership units is right too', () => {
  const below = t => { const s = packet(t); guard.applyMarketCapGuard(s); return guard.correctedBelowFloor(s); };
  assert.deepEqual(['OPFI', 'CSR', 'CNH'].map(below), [true, false, false]);
  const s = packet('CSR', 58.3 * 17701940); guard.applyMarketCapGuard(s);
  assert.equal(s.marketCap.source, 'yahoo_quote');
});
test('CNH: the wrong count is the common shares plus the special voting shares', () => assert.equal(guard.table[red ? 'NOROW' : 'CNH'].wrongShares[0], 1235413682 + 370432786));
