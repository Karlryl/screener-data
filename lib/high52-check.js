'use strict';
/**
 * lib/high52-check.js (28.12.2026, interim): does the stored 52-week high contradict the project's own closes?
 *
 * WHY: the filter divides today's price by the high of the last full pull, up to 30 days old and more. When the listing has traded higher
 * since, the distance is too small (26.12.2026: CTY -7.54 instead of -30.76). Such a distance is withheld. Interim: PR #264 takes the
 * high daily from the quote. Remove this file, its calls in scripts/write-filter-universe.js and tests/high52-check.test.js with it.
 *
 * ONE RULE, silent whenever a condition is open. The distance is withheld only if, in the listing's own currency, two neighbouring trading
 * days after the pull both closed so far above the stored high that the shown distance is at least MIN_GAP points too small.
 *   Single wrong day   a close counts only up to the height a neighbouring day with another close also reached. On 21.12.2026 Yahoo
 *                      sent one wrong close for 34 listings (HVPE.L). Repeated rows and repeated closes count once.
 *   Currency           the high is stored in USD at the rate of the pull day. It is turned back with that very rate (meta.fxRateApplied,
 *                      stamped the same day), which exists for the trading currency only where the firm also reports in it. Else silent.
 *   Splits, scale      a step of more than MAX_STEP between two closes since the pull makes the scale doubtful: silent.
 *   Old series         newest close older than MAX_AGE_DAYS, or not the price of the quote: silent.
 * NOT covered, stays shown: a high that has left the 52 weeks and a split since the pull. Closes cannot prove either (an intraday high
 * may lie above every close, and the share count has no date). NOT excluded: two neighbouring days with different wrong closes, both less
 * than MAX_STEP off, would count as a confirmation. The sentence would still be true of the stored closes, the emptied value could be right.
 */
const store = require('./price-history-store.js');

const MIN_GAP = 3;          // points; the true high is at least the confirmed close, so the shown distance is off by at least this much
const MAX_STEP = 0.25;      // largest believable change between two closes; splits and closes in another unit lie above it
const MAX_AGE_DAYS = 6;     // calendar days: a weekend or the holidays at the end of the year and one missed run
const PRICE_REL = 0.02;     // the newest close must be the price of the quote
const SAME_CLOSE = 1e-4;    // closes nearer than this are one close (a repeated row, a carried value)
const DAY = 86400000;

const isoDay = value => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString().slice(0, 10) : null);
const positive = value => Number.isFinite(value) && value > 0;

/** Everything the rule reads of meta; a caller that thins a snapshot must keep these. */
const RATE_FIELDS = Object.freeze(['tradingFxRateApplied', 'tradingCurrencyOriginal', 'tradingCurrency', 'reportingCurrencyOriginal', 'fxRateSourceReporting', 'fxRateApplied']);

/** Rates of the listing's currency on the pull day (of the high) and today (of the price), or null when one of them is not known. */
function ratesOf(meta, pulledOn) {
  const now = meta.tradingFxRateApplied, original = meta.tradingCurrencyOriginal ?? meta.tradingCurrency;
  if (original === 'USD') return now === undefined || now === null || now === 1 ? { pull: 1, now: 1 } : null;
  const stampedOn = / @ (\d{4}-\d{2}-\d{2})T[0-9:.]+Z$/.exec(meta.fxRateSourceReporting || '')?.[1];
  if (!original || meta.reportingCurrencyOriginal !== original || stampedOn !== pulledOn) return null;
  return positive(meta.fxRateApplied) && positive(now) ? { pull: meta.fxRateApplied, now } : null;
}

/**
 * Whether the own closes since the pull contradict the stored 52-week high.
 * @param {Array<{date: string, close: number}>|undefined} series Stored daily closes of the listing, any order.
 * @param {object} snapshot Prepared snapshot (price and high in USD, rates and currencies in meta).
 * @param {string} dataDay Data day of the run (YYYY-MM-DD).
 * @returns {boolean} True only when every condition of the rule is met.
 */
function highContradicted(series, snapshot, dataDay) {
  const high = snapshot?.metrics?.fiftyTwoWeekHigh, usdPrice = snapshot?.price?.regularMarketPrice, pulledOn = isoDay(high?.asOf);
  if (!Array.isArray(series) || !positive(usdPrice) || !positive(high?.value) || !pulledOn) return false;
  const rates = ratesOf(snapshot.meta || {}, pulledOn);
  if (!rates) return false;

  const byDay = new Map();
  for (const bar of series) {
    if (!bar || !/^\d{4}-\d{2}-\d{2}$/.test(bar.date) || !positive(bar.close)) continue;
    if (byDay.has(bar.date) && byDay.get(bar.date) !== bar.close) return false; // two closes for one day: neither is known
    byDay.set(bar.date, bar.close);
  }
  const days = [...byDay.keys()].sort(), newest = days.at(-1);
  if (!newest || newest > dataDay || (Date.parse(dataDay) - Date.parse(newest)) / DAY > MAX_AGE_DAYS) return false;
  if ((Date.parse(dataDay) - Date.parse(pulledOn)) / DAY > 360) return false; // the closes since the pull must lie inside the 52 weeks
  const price = usdPrice / rates.now, storedHigh = high.value / rates.pull;
  if (Math.abs(byDay.get(newest) / price - 1) > PRICE_REL) return false;

  let confirmed = 0, before = null; // before = last different close
  for (const day of days) {
    const close = byDay.get(day), other = before !== null && Math.abs(close / before.close - 1) > SAME_CLOSE;
    if (day > pulledOn && before !== null) {
      if (Math.max(close / before.close, before.close / close) > 1 + MAX_STEP) return false;
      if (other && before.day > pulledOn) confirmed = Math.max(confirmed, Math.min(close, before.close));
    }
    if (before === null || other) before = { day, close };
  }
  if (!(confirmed > storedHigh)) return false;
  const below = top => Math.min(0, (price / top - 1) * 100); // distance of the price to a high, points
  const atMost = below(confirmed);
  const shown = Math.min(0, (usdPrice / high.value - 1) * 100); // as the filter computes it, today's rate against the old one
  return shown - atMost >= MIN_GAP && below(storedHigh) - atMost >= MIN_GAP;
}

/**
 * Tickers whose stored high the own closes contradict, one price shard in memory at a time.
 * A failure of this second read must never cost the filter feed: the rule then says nothing for any row and logs it.
 * @param {string} pricesDir Price store root (the folder that holds history/).
 * @param {object[]} snapshots Prepared snapshots.
 * @param {string} dataDay Data day of the run (YYYY-MM-DD).
 * @returns {Set<string>} Tickers to withhold.
 */
function loadContradictedHighs(pricesDir, snapshots, dataDay) {
  try {
    const shards = new Map(), found = new Set();
    for (const s of snapshots) {
      if (!s?.meta?.ticker || !positive(s.metrics?.fiftyTwoWeekHigh?.value)) continue;
      const n = store.shardOf(s.meta.ticker);
      if (!shards.has(n)) shards.set(n, []);
      shards.get(n).push(s);
    }
    for (const [n, group] of shards) {
      const shard = store.loadShard(pricesDir, n);
      for (const s of group) if (Object.hasOwn(shard, s.meta.ticker) && highContradicted(shard[s.meta.ticker], s, dataDay)) found.add(s.meta.ticker);
    }
    console.log('[high52-check] stored 52-week high contradicted by own closes: ' + found.size);
    return found;
  } catch (error) {
    console.warn('::warning::[high52-check] rule skipped, no 52-week distance withheld by it: ' + (error?.message || error));
    return new Set();
  }
}

/**
 * 30.12.2026: is a shown 0 % unproven? The filter cuts a price above the stored high to 0 % ("at the high"). Such a price only proves that
 * the high is out of date: the high was fetched before the price, and the true one lies anywhere from the price upwards. A price equal to
 * the old high proves no more. Feed of 30.12.2026, 615 rows with 0 %, checked against daily highs: 378 had traded higher (601886.SS, right
 * -9.9), 139 were right, 98 undecidable. So 0 % stays only when the high was fetched after its price. Interim, goes with PR #264.
 * @param {object} snapshot Prepared snapshot whose distance is shown as 0.
 * @returns {boolean} True unless the high is known to be at least as new as the price.
 */
function highOlderThanPrice(snapshot) {
  const fetched = Date.parse(snapshot?.metrics?.fiftyTwoWeekHigh?.asOf), quoted = Date.parse(snapshot?.marketCap?.regularMarketTime);
  return !(fetched >= quoted); // a time that is missing or unreadable proves nothing
}

/** The German reason. findash maps its start to the d52 cell and scripts/feed-fill-guard.js counts it as an explained gap. */
const HIGH_CONTRADICTED = 'Abstand zum 52-Wochen-Hoch wird nicht gezeigt, weil das gespeicherte Hoch nicht zu unseren gespeicherten Schlusskursen passt.';

/** Starts like the reason above, for findash. scripts/feed-fill-guard.js counts it apart (hochAltMax). */
const HIGH_OLDER = 'Abstand zum 52-Wochen-Hoch wird nicht gezeigt, weil der Kurs das gespeicherte Hoch erreicht hat und dieses seitdem nicht neu abgerufen wurde.';

module.exports = { highContradicted, loadContradictedHighs, highOlderThanPrice, HIGH_CONTRADICTED, HIGH_OLDER, RATE_FIELDS };
