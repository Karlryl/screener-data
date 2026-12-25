'use strict';
// 25.12.2026: the vendor's enterprise value of a firm with two currencies is shown only when the firm's own figures confirm it.
// BTI read EV/Sales 19.95 against 5.04 of its London line because the vendor EV itself was four times too high (NGG, RELX, WPP the same).
const E1 = Math.E;
// The tolerance of the reading check at the pull (pull-yahoo.js EV_FIT_LN). Measured on 19.12.2026 on 615 US firms with one currency and
// official figures: 61 fail it, 38 of them with a right vendor ratio (minority interests, preferred shares, leases); of the 28 vendor
// ratios more than 25 % off the official one it catches 23, a limit of 1.5 only 7.
const EV_FIT_LN = Math.log(1.25);
const num = v => { const x = v !== null && typeof v === 'object' ? v.value : v; return Number.isFinite(x) ? x : null; };

/**
 * Compares the vendor's enterprise value with market cap + debt - cash (USD, newest annual balance). Without total debt the vendor's
 * debt-to-equity (percent) times equity stands in.
 * @param {object} snapshot Prepared snapshot, all amounts in USD.
 * @returns {'fits'|'off'|'open'} fits: within 25 %; off: not; open: market cap, enterprise value, debt or cash is missing.
 */
function evProof(snapshot) {
  const balance = snapshot?.annual?.annualBalance?.[0] ?? {};
  const mcap = num(snapshot?.marketCap), ev = num(snapshot?.metrics?.enterpriseValue), cash = num(balance.totalCash);
  let debt = num(balance.totalDebt);
  if (debt === null) {
    const ratio = num(snapshot?.metrics?.debtToEquity), equity = num(balance.totalEquity);
    if (ratio !== null && ratio >= 0 && equity > 0) debt = ratio / 100 * equity;
  }
  if (!(mcap > 0) || ev === null || debt === null || cash === null) return 'open';
  const own = mcap + debt - cash;
  return ev > 0 && own > 0 && Math.abs(Math.log(ev / own)) <= EV_FIT_LN ? 'fits' : 'off';
}

/**
 * Two currencies whose trading/reporting factor lies inside 1/e..e (GBP, EUR, CHF, HKD against USD): the pull compares no reading there.
 * @param {object} snapshot Prepared snapshot.
 * @returns {boolean} True when the ratios on the enterprise value need evProof.
 */
function evUntested(snapshot) {
  const factor = snapshot?.meta?.mischVerhaeltnisFaktor;
  return factor > 1 / E1 && factor < E1 && factor !== 1;
}

/**
 * Whether the shown ratio on the enterprise value is confirmed, by the pull's reading check or by evProof.
 * @param {object} snapshot Prepared snapshot.
 * @returns {boolean} True when it is.
 */
function evConfirmed(snapshot) {
  const reading = snapshot?.meta?.evCurrencyReading;
  return reading === 'trading' || reading === 'mixed' || evProof(snapshot) === 'fits';
}

module.exports = { evProof, evUntested, evConfirmed, EV_FIT_LN };
