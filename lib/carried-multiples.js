'use strict';
/**
 * P/S and P/E of the filter feed on today's quote instead of the price of the last full pull (up to 30 days old, longer when
 * pulls fail). DISPLAY ONLY: metrics.priceSales and metrics.pe stay as pulled, so board-history (pit.priceSales with its own
 * date), rank-ic, e1-compression and filter/bewertung.json read what they read before. No score or board rank reads either.
 *
 *   P/S = market cap / revenueTTM. That IS Yahoo's ratio (25.12.2026: equal in 277 of 277 live answers and in 774 of 775 stored
 *   full pulls, the last one an old file without the currency correction), and the price-only run renews the market cap daily.
 *   The daily market cap also moves when the vendor switches a share count (CVNA, UTZ in November 2026: back and forth at an
 *   almost unchanged price), so it is compared with the price since the full pull first.
 *   P/E = the trailing P/E of the daily quote (equal to the quoteSummary value in 206 of 206 answers). Yahoo divides today's
 *   price by its current earnings per share; carrying the price alone would keep old earnings.
 */

const { heldValue } = require('./financial-known-cases.js');

const SUBUNITS = { GBp: 'GBP', GBX: 'GBP', GBPENCE: 'GBP', ZAc: 'ZAR', ILA: 'ILS' }; // units as in scripts/write-bewertung-export.js
const VENDOR_CAPS = new Set(['yahoo_quote', 'yahoo_quoteSummary']);
// A step of the market cap (or of the price at unchanged earnings per share) by this factor between two runs may be a share split
// the vendor has booked on one side only (3:2 and larger, also when the price moves that day; Bosch, 23.12.2026: x18.8). A real
// move looks the same: 289 daily closes of 8,893 board firms in 131 trading days to 25.12.2026, about 2 a day. An empty field with
// a reason until the next full pull is the lesser fault. ponytail: 5:4 and smaller stock dividends pass unseen.
const SPLIT_STEP = 1.3;
const splitLike = r => r >= SPLIT_STEP || r <= 1 / SPLIT_STEP;
// Market cap against price since the full pull: beyond this gap the vendor counts other shares than on the day of the revenue.
const SHARE_GAP = 0.10;
const apart = (a, b) => Math.abs(a / b - 1) > SHARE_GAP;

const positive = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
/**
 * German reason for a field emptied by the split mark.
 * @param {string} label Field name as findash reads it ('P/S' or 'P/E').
 * @returns {string} One sentence.
 */
const splitReason = label => `${label} wird nicht gezeigt, weil Kurs oder Börsenwert bei Yahoo stark gesprungen sind und ein Aktiensplit dahinterstecken kann.`;
const SHARES_REASON = 'P/S wird nicht gezeigt, weil der Börsenwert bei Yahoo anders gestiegen oder gefallen ist als der Kurs und die Aktienzahl dahinter nicht geprüft ist.';
const NO_PE_REASON = 'P/E wird nicht gezeigt, weil Yahoo keines mehr nennt.';
const HELD_PE = 'pe-implausible'; // the code findash already explains

/**
 * Trailing P/E and native price of one vendor answer, stored as meta.quotePe by both pull paths.
 * @param {*} pe Vendor trailing P/E (absent for a loss).
 * @param {*} price Vendor price in the quote's own unit.
 * @param {string} at ISO time of the pull.
 * @param {*} pullPrice Price of the last full pull, handed on by the price-only run; the full pull passes its own price.
 * @returns {{value: number|null, price: number|null, at: string, pullPrice: number|null}} Record.
 */
const quotePe = (pe, price, at, pullPrice) => ({ value: positive(pe) ? pe : null, price: positive(price) ? price : null, at, pullPrice: positive(pullPrice) ? pullPrice : null });

/**
 * Whether a run moved a snapshot like a half-booked split. The mark stays until the next full pull writes new meta.
 * @param {{cap: object, capBefore: object, pe: object, peBefore: (object|undefined), marked: *}} o Market-cap cells (USD), records of
 *   quotePe, old mark. Only two vendor market caps are compared, never a class sum with the value of one line.
 * @returns {boolean} True when P/S and P/E must not be carried.
 */
function splitStep({ cap, capBefore, pe, peBefore, marked }) {
  if (marked === true) return true;
  if ([cap, capBefore].every(c => positive(c?.value) && VENDOR_CAPS.has(c.source)) && splitLike(cap.value / capBefore.value)) return true;
  if (!peBefore || ![pe.value, pe.price, peBefore.value, peBefore.price].every(positive)) return false;
  const price = pe.price / peBefore.price, eps = price / (pe.value / peBefore.value);
  return splitLike(price) && !apart(eps, 1);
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
  if (listing && reporting && (SUBUNITS[listing] || listing) === (SUBUNITS[reporting] || reporting)) {
    const then = meta.fxRateApplied, now = meta.tradingFxRateApplied * (SUBUNITS[listing] ? 100 : 1);
    if (!positive(then) || !positive(now)) return { value: ps, reason: null };
    fx = then / now;
  }
  const value = cap.value / revenue.value * fx, { price, pullPrice } = meta.quotePe || {};
  // Files from before 25.12.2026 lack the price of the full pull: nothing to check against, so the pulled ratio stays until the next one.
  if (!positive(price) || !positive(pullPrice)) return { value: ps, reason: null };
  // A split booked on both sides moves the price alone and leaves the ratio where it was.
  if (apart(value / ps, price / pullPrice) && apart(value, ps)) return { value: null, reason: SHARES_REASON };
  return { value, reason: null };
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
  if (!positive(quote.value)) return { value: null, reason: NO_PE_REASON };
  // The hand table checked the number of the full pull; the same bad number can come with a later quote.
  return heldValue(meta.ticker, 'pe', quote.value) ? { value: null, reason: HELD_PE } : { value: quote.value, reason: null };
}

module.exports = { quotePe, splitStep, carriedPs, carriedPe, splitReason, SHARES_REASON, NO_PE_REASON, HELD_PE };
