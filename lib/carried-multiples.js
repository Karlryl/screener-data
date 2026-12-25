'use strict';
/**
 * P/S and P/E of the filter feed on today's quote instead of the price of the last full pull (up to 30 days old, longer when
 * pulls fail). DISPLAY ONLY: metrics.priceSales and metrics.pe stay as pulled, so board-history (pit.priceSales with its own
 * date), rank-ic, e1-compression and filter/bewertung.json read what they read before. No score or board rank reads either.
 *
 *   P/S = market cap / revenueTTM. That IS Yahoo's ratio (25.12.2026: equal in 277 of 277 live answers and in 774 of 775 stored
 *   full pulls, the last one an old file without the currency correction), and the price-only run renews the market cap daily.
 *   P/E = the trailing P/E of the daily quote (equal to the quoteSummary value in 206 of 206 answers). Yahoo divides today's
 *   price by its current earnings per share; carrying the price alone would keep old earnings.
 */

const SUBUNITS = new Set(['GBp', 'GBX', 'GBPENCE', 'ZAc', 'ILA']); // as in scripts/write-bewertung-export.js
const VENDOR_CAPS = new Set(['yahoo_quote', 'yahoo_quoteSummary']);
// A step of the market cap (or of the price at unchanged earnings per share) between two runs that looks like a share split the
// vendor has booked on one side only: within 3 % of 2:1 or 1:2, or beyond 1:2.9 (Bosch, 23.12.2026: x18.8). A real fall of one
// half looks the same; an empty field with a reason until the next full pull is the lesser fault.
const near = (r, k) => Math.abs(r / k - 1) <= 0.03;
const splitLike = r => near(r, 2) || near(r, 0.5) || r >= 2.9 || r <= 1 / 2.9;

const positive = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
const splitReason = label => `${label} wird nicht gezeigt, weil sich Kurs oder Börsenwert bei Yahoo sprunghaft wie bei einem Aktiensplit geändert haben.`;
const NO_PE_REASON = 'P/E wird nicht gezeigt, weil Yahoo zum aktuellen Kurs keines mehr nennt.';

/**
 * Trailing P/E and native price of one vendor answer, stored as meta.quotePe by both pull paths.
 * @param {*} pe Vendor trailing P/E (absent for a loss).
 * @param {*} price Vendor price in the quote's own unit.
 * @param {string} at ISO time of the pull.
 * @returns {{value: number|null, price: number|null, at: string}} Record.
 */
const quotePe = (pe, price, at) => ({ value: positive(pe) ? pe : null, price: positive(price) ? price : null, at });

/**
 * Whether a price-only run moved a snapshot like a half-booked split. The mark stays until the next full pull writes new meta.
 * @param {{cap: object, capBefore: object, pe: object, peBefore: (object|undefined), marked: *}} o Market-cap cells (USD), records of
 *   quotePe, old mark. Only two vendor market caps are compared, never a class sum with the value of one line.
 * @returns {boolean} True when P/S and P/E must not be carried.
 */
function splitStep({ cap, capBefore, pe, peBefore, marked }) {
  if (marked === true) return true;
  if ([cap, capBefore].every(c => positive(c?.value) && VENDOR_CAPS.has(c.source)) && splitLike(cap.value / capBefore.value)) return true;
  if (!peBefore || ![pe.value, pe.price, peBefore.value, peBefore.price].every(positive)) return false;
  const price = pe.price / peBefore.price, eps = price / (pe.value / peBefore.value);
  return splitLike(price) && near(eps, 1);
}

/**
 * Trailing P/S on today's market cap.
 * @param {object} snapshot Prepared snapshot (hand tables, guards and holds applied).
 * @param {number|null} ps Unrounded ratio of the last full pull after every withholding rule; an empty one stays empty.
 * @returns {{value: number|null, reason: string|null}} Ratio to show, or null with the sentence that explains it.
 */
function carriedPs(snapshot, ps) {
  if (!positive(ps)) return { value: ps, reason: null };
  const meta = snapshot.meta || {}, cap = snapshot.marketCap, pulled = snapshot.metrics?.priceSales, revenue = snapshot.metrics?.revenueTTM;
  if (meta.splitStep === true) return { value: null, reason: splitReason('P/S') };
  // Only the vendor's own pair: a corrected market cap or a revenue of another source or pull is not the ratio's operand.
  if (!positive(cap?.value) || !VENDOR_CAPS.has(cap.source) || !positive(revenue?.value) || revenue.source !== pulled?.source
      || !pulled.asOf || revenue.asOf !== pulled.asOf) return { value: ps, reason: null };
  // Both operands are USD, the revenue at the rate of the full pull, the market cap at today's. With one currency on both sides
  // the ratio has no exchange rate in it, so the two rates are taken out again; otherwise the move of the pair since the pull stays in.
  const listing = meta.tradingCurrencyOriginal, reporting = meta.reportingCurrencyOriginal;
  let fx = 1;
  if (listing && reporting && listing.toUpperCase() === reporting.toUpperCase()) {
    const then = meta.fxRateApplied, now = meta.tradingFxRateApplied * (SUBUNITS.has(listing) ? 100 : 1);
    if (!positive(then) || !positive(now)) return { value: ps, reason: null };
    fx = then / now;
  }
  return { value: cap.value / revenue.value * fx, reason: null };
}

/**
 * Trailing P/E of today's quote.
 * @param {object} snapshot Prepared snapshot.
 * @param {number|null} pe Ratio of the last full pull after every withholding rule; an empty one stays empty.
 * @returns {{value: number|null, reason: string|null}} Ratio to show, or null with the sentence that explains it.
 */
function carriedPe(snapshot, pe) {
  const meta = snapshot.meta || {}, quote = meta.quotePe, pulled = snapshot.metrics?.pe?.asOf;
  if (!positive(pe)) return { value: pe, reason: null };
  if (meta.splitStep === true) return { value: null, reason: splitReason('P/E') };
  if (!quote || !pulled || !(Date.parse(quote.at) >= Date.parse(pulled))) return { value: pe, reason: null };
  return positive(quote.value) ? { value: quote.value, reason: null } : { value: null, reason: NO_PE_REASON };
}

module.exports = { quotePe, splitStep, carriedPs, carriedPe, splitReason, NO_PE_REASON };
