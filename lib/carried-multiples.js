'use strict';
/**
 * P/S and P/E of the filter feed on today's quote instead of the price of the last full pull (up to 30 days old, longer when
 * pulls fail). DISPLAY ONLY: metrics.priceSales and metrics.pe stay as pulled, so board-history (pit.priceSales with its own
 * date), rank-ic, e1-compression and filter/bewertung.json read what they read before. No score or board rank reads either.
 *
 *   P/S = market cap / revenueTTM. That IS Yahoo's ratio (25.12.2026: equal in 277 of 277 live answers and in 774 of 775 stored
 *   full pulls, the last one an old file without the currency correction), and the price-only run renews the market cap daily.
 *   The daily market cap also moves when the vendor switches a share count (CVNA, UTZ in November 2026: back and forth at an
 *   almost unchanged price), so it is compared first with the listing's own closes since the full pull (prices/history, which the
 *   vendor restates after a split).
 *   P/E = the trailing P/E of the daily quote (equal to the quoteSummary value in 206 of 206 answers). Yahoo divides today's
 *   price by its current earnings per share; carrying the price alone would keep old earnings.
 */

const store = require('./price-history-store.js');
const { heldValue } = require('./financial-known-cases.js');

const SUBUNITS = { GBp: 'GBP', GBX: 'GBP', GBPENCE: 'GBP', ZAc: 'ZAR', ILA: 'ILS' }; // units as in scripts/write-bewertung-export.js
const VENDOR_CAPS = new Set(['yahoo_quote', 'yahoo_quoteSummary']);
// A step of the quoted price by this factor between two runs may be a share split the vendor has booked on one side only (3:2 and
// larger, also when the price moves that day). A real move looks the same: 289 daily closes of 8,893 board firms in 131 trading
// days to 25.12.2026, about 2 a day. An empty field with a reason is the lesser fault. ponytail: 5:4 and smaller stay unseen.
const SPLIT_STEP = 1.3;
const splitLike = r => r >= SPLIT_STEP || r <= 1 / SPLIT_STEP;
// The mark lapses by itself. Of 543 jumps of Yahoo's share count (board-history, 14.07. to 25.12.2026) 343 went back, 80 % of them
// within 7 days. By then the own closes are restated, and a booking that is still one-sided meets the two comparisons below.
const SPLIT_DAYS = 7;
// Market cap against price since the full pull: beyond this gap the vendor counts other shares than on the day of the revenue.
const SHARE_GAP = 0.10;
const apart = (a, b) => Math.abs(a / b - 1) > SHARE_GAP;
// Earnings per share behind the P/E, against those of the full pull on restated closes. A change this large is either a new
// quarter or a split the vendor has not (or already) booked in the earnings (CHOICEIN.NS, 2:1 on 18.12.2026, P/E 30.79 instead of
// 65). Market cap over the net income of the last four quarters tells them apart. 25.12.2026: 53 of 8,880 rows reach the step.
const EPS_STEP = 1.2, EPS_SUPPORT = 0.15;

const positive = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
/**
 * German reason for a field emptied by the split mark.
 * @param {string} label Field name as findash reads it ('P/S' or 'P/E').
 * @returns {string} One sentence.
 */
const splitReason = label => `${label} wird nicht gezeigt, weil der Kurs bei Yahoo stark gesprungen ist und ein Aktiensplit dahinterstecken kann.`;
const SHARES_REASON = 'P/S wird nicht gezeigt, weil der Börsenwert bei Yahoo anders gestiegen oder gefallen ist als der Kurs und die Aktienzahl dahinter nicht geprüft ist.';
const EPS_REASON = 'P/E wird nicht gezeigt, weil sich der Gewinn je Aktie bei Yahoo stark geändert hat und die letzten vier Quartale das nicht bestätigen.';
/**
 * German reason for a field emptied because the quote is far from the newest own close.
 * @param {string} label Field name as findash reads it ('P/S' or 'P/E').
 * @returns {string} One sentence.
 */
const priceReason = label => `${label} wird nicht gezeigt, weil der Kurs bei Yahoo stark von unserem letzten Schlusskurs abweicht.`;
const NO_PE_REASON = 'P/E wird nicht gezeigt, weil Yahoo keines mehr nennt.';
const HELD_PE = 'pe-implausible'; // the code findash already explains

const day = iso => String(iso || '').slice(0, 10);
const daysBetween = (a, b) => (Date.parse(day(b)) - Date.parse(day(a))) / 864e5;

/**
 * Trailing P/E and native price of one vendor answer, stored as meta.quotePe by both pull paths.
 * @param {*} pe Vendor trailing P/E (absent for a loss).
 * @param {*} price Vendor price in the quote's own unit.
 * @param {string} at ISO time of the pull.
 * @returns {{value: number|null, price: number|null, at: string}} Record.
 */
const quotePe = (pe, price, at) => ({ value: positive(pe) ? pe : null, price: positive(price) ? price : null, at });

/**
 * Day of the newest price step that may be a half-booked split, for meta.splitStep. Both pull paths hand the old mark on.
 * @param {{cap: object, capBefore: object, pe: object, peBefore: (object|undefined), marked: *}} o Market-cap cells (USD), records of
 *   quotePe, old mark. Only two vendor market caps are compared, never a class sum with the value of one line.
 * @returns {string|undefined} ISO day, or undefined when P/S and P/E may be carried.
 */
function splitStep({ cap, capBefore, pe, peBefore, marked }) {
  if (positive(pe.price) && positive(peBefore?.price) && splitLike(pe.price / peBefore.price)) {
    const price = pe.price / peBefore.price;
    const caps = [cap, capBefore].every(c => positive(c?.value) && VENDOR_CAPS.has(c.source)) ? cap.value / capBefore.value : null;
    const eps = positive(pe.value) && positive(peBefore.value) ? price / (pe.value / peBefore.value) : null;
    // Booked on both sides, a split leaves the market cap where it was and moves the earnings per share with the price.
    const capBooked = caps !== null && apart(caps, price), epsBooked = eps !== null && apart(eps, 1);
    if (!(capBooked && (epsBooked || eps === null)) && !(caps === null && epsBooked)) return day(pe.at);
  }
  return typeof marked === 'string' && daysBetween(marked, pe.at) <= SPLIT_DAYS ? marked : undefined;
}

/**
 * Own closes around the full pull of every listing with a P/S or P/E: the last one before that day and the one of the day itself.
 * Which of the two the pull saw depends on the exchange's hours, so a comparison counts as failed only against both. Plus the
 * newest close. The store is the one of the run before, dividend-adjusted.
 * @param {string} pricesDir Price store root (the folder that holds history/).
 * @param {object[]} snapshots Prepared snapshots.
 * @returns {Map<string, {pull: number[], last: {date: string, close: number}}>} Closes in the quote's own unit, one or two of the pull;
 *   a listing without any of the pull is absent.
 */
function loadPullCloses(pricesDir, snapshots) {
  const pulledAt = s => [s?.metrics?.priceSales, s?.metrics?.pe].find(m => positive(m?.value) && m.asOf)?.asOf;
  const days = new Map(snapshots.filter(s => s?.meta?.ticker && pulledAt(s)).map(s => [s.meta.ticker, day(pulledAt(s))]));
  const history = store.loadAll(pricesDir, { only: new Set(days.keys()) }), closes = new Map();
  for (const [ticker, pulled] of days) {
    if (!Array.isArray(history[ticker])) continue;
    const near = history[ticker].filter(e => positive(e.close) && day(e.date) <= pulled).slice(-2)
      .filter((e, i, all) => (day(e.date) === pulled || i === all.length - 1 || day(all[i + 1].date) === pulled) && daysBetween(e.date, pulled) <= 10);
    if (near.length) closes.set(ticker, { pull: near.map(e => e.close), last: history[ticker].findLast(e => positive(e.close)) });
  }
  return closes;
}

// The quote's price contradicts the newest own close (6870.TWO, 25.12.2026: 531 against 132.75 after a 4:1 split): market cap and
// P/E of that quote, and of a full pull that saw the same price, are not known to fit. An old close proves nothing.
const strayPrice = (quote, closes) => positive(quote?.price) && positive(closes?.last?.close) && daysBetween(closes.last.date, quote.at) <= 10
  && splitLike(quote.price / closes.last.close);

/**
 * Trailing P/S on today's market cap.
 * @param {object} snapshot Prepared snapshot (hand tables, guards and holds applied).
 * @param {number|null} ps Unrounded ratio of the last full pull after every withholding rule; an empty one stays empty.
 * @param {{pull: number[], last: object}} [closes] Own closes of the listing (loadPullCloses).
 * @returns {{value: number|null, reason: string|null, at: string|null}} Ratio to show, or null with the sentence that explains it, and
 *   the day of the quote behind it (null: the ratio is the one of the full pull).
 */
function carriedPs(snapshot, ps, closes) {
  const kept = { value: ps, reason: null, at: null };
  if (!positive(ps)) return kept;
  const meta = snapshot.meta || {}, cap = snapshot.marketCap, pulled = snapshot.metrics?.priceSales, revenue = snapshot.metrics?.revenueTTM, quote = meta.quotePe;
  if (meta.splitStep) return { value: null, reason: splitReason('P/S'), at: null };
  if (strayPrice(quote, closes)) return { value: null, reason: priceReason('P/S'), at: null };
  // Only the vendor's own pair: a corrected market cap or a revenue of another source or pull is not the ratio's operand.
  if (!positive(cap?.value) || !VENDOR_CAPS.has(cap.source) || !positive(revenue?.value) || revenue.source !== pulled?.source
      || !pulled.asOf || revenue.asOf !== pulled.asOf) return kept;
  // The price to compare with must come from the same quote as the market cap; without own closes nothing can be compared.
  if (!positive(quote?.price) || !quote.at || quote.at !== cap.asOf || !closes?.pull?.length) return kept;
  // Both operands are USD, the revenue at the rate of the full pull, the market cap at today's. With one currency on both sides
  // the ratio has no exchange rate in it, so the two rates are taken out again. With two currencies the move of the listing's rate
  // belongs in; the move of the reporting currency since the pull is left out (25.12.2026: 3,153 rows, at most 4.8 %, 34 from 2 %).
  const listing = meta.tradingCurrencyOriginal, reporting = meta.reportingCurrencyOriginal;
  let fx = 1;
  if (listing && reporting && (SUBUNITS[listing] || listing) === (SUBUNITS[reporting] || reporting)) {
    const then = meta.fxRateApplied, now = meta.tradingFxRateApplied * (SUBUNITS[listing] ? 100 : 1);
    if (!positive(then) || !positive(now)) return kept;
    fx = then / now;
  }
  const value = cap.value / revenue.value * fx;
  // A split the vendor has booked but not yet restated in the closes moves the price alone and leaves the ratio where it was.
  if (apart(value, ps) && closes.pull.every(close => apart(value / ps, quote.price / close))) return { value: null, reason: SHARES_REASON, at: null };
  return { value, reason: null, at: day(quote.at) };
}

/**
 * Trailing P/E of today's quote.
 * @param {object} snapshot Prepared snapshot.
 * @param {number|null} pe Ratio of the last full pull after every withholding rule; an empty one stays empty.
 * @param {{pull: number[], last: object}} [closes] Own closes of the listing (loadPullCloses).
 * @returns {{value: number|null, reason: string|null, at: string|null}} Ratio to show, or null with the sentence that explains it, and
 *   the day of the quote behind it (null: the ratio is the one of the full pull).
 */
function carriedPe(snapshot, pe, closes) {
  const meta = snapshot.meta || {}, quote = meta.quotePe, pulled = snapshot.metrics?.pe?.asOf, empty = reason => ({ value: null, reason, at: null });
  if (!positive(pe)) return { value: pe, reason: null, at: null };
  if (meta.splitStep) return empty(splitReason('P/E'));
  if (strayPrice(quote, closes)) return empty(priceReason('P/E'));
  if (!positive(quote?.price) || !pulled || !(Date.parse(quote.at) >= Date.parse(pulled)) || !closes?.pull?.length) return { value: pe, reason: null, at: null };
  if (!positive(quote.value)) return empty(NO_PE_REASON);
  const eps = close => (quote.price / close) / (quote.value / pe), stepped = r => r >= EPS_STEP || r <= 1 / EPS_STEP;
  if (closes.pull.every(close => stepped(eps(close)))) {
    const quarters = (snapshot.timeseries?.netIncomeQ || []).slice(0, 4).map(q => q?.value);
    const income = quarters.length === 4 && quarters.every(Number.isFinite) ? quarters.reduce((a, b) => a + b, 0) : NaN;
    // NaN without four quarters or a market cap: not confirmed.
    if (!(Math.abs(quote.value * income / snapshot.marketCap?.value - 1) <= EPS_SUPPORT)) return empty(EPS_REASON);
  }
  // The hand table checked the number of the full pull; the same bad number can come with a later quote.
  return heldValue(meta.ticker, 'pe', quote.value) ? empty(HELD_PE) : { value: quote.value, reason: null, at: day(quote.at) };
}

module.exports = { quotePe, splitStep, loadPullCloses, carriedPs, carriedPe, splitReason, priceReason, SHARES_REASON, EPS_REASON, NO_PE_REASON, HELD_PE, SPLIT_DAYS };
