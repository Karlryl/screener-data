'use strict';
/**
 * lib/high52-check.js (28.12.2026, interim): is the stored 52-week high still the high of the last 52 weeks?
 *
 * WHY: the filter divides today's price by the high of the last full pull, up to 30 days old and more. A high set since, a split
 * since, or a high that has left the 52 weeks makes the distance wrong (26.12.2026: CTY -7.54 instead of -30.76, TECHM.NS -52.32
 * instead of -9.01, KAYNES.NS -57.72 instead of -40.3). Only the distances the project's own stored closes PROVE wrong are withheld;
 * everything else stays. Interim: PR #264 takes the high daily from the quote. Remove this file, its calls in
 * scripts/write-filter-universe.js and tests/high52-check.test.js with it.
 *
 * RULES (measured on 13,848 rows of 26.12.2026 against Yahoo's own high of the 25.12. quote, and on the series cut after 21., 22., 23.
 * and 24.12.: no withheld distance was less than 3 points off; numbers in data-health/erwartungen/pr-d52-1228.json and the commit):
 *   exceeded  a close since the pull puts the price at least MIN_GAP points further below its high than shown. A close more than 3 %
 *             above both neighbours is no proof: on 21.12.2026 Yahoo sent the net asset value as the close of 34 listings (HVPE.L).
 *   split     market cap / price gives at least 1.4 times the shares stored at the pull, and that factor explains the gap to the closes.
 *   aged-out  the closes of the last 52 weeks put the price at least AGED_GAP points nearer to its high than shown, while a close that
 *             the pull still saw and that is older than 52 weeks today reaches 95 % of the stored high.
 * ponytail: closes only, the store keeps no daily high and no split events, so a gap below the limits stays unproven and shown.
 */
const store = require('./price-history-store.js');

const MIN_GAP = 3;          // points; the vendor's own high lies a median 1.8 points further away than the highest close
const AGED_GAP = 8;         // points; below it the day's high above the close explains the gap (7: one row only 2.5 points off)
const NEAR_HIGH = 0.95;     // share of the stored high an old close must reach
const LONE_CLOSE = 1.03;    // a close further above both neighbours proves nothing
const SPLIT_MIN = 1.4;      // new shares per old share
const PRICE_REL = 0.02;     // the newest stored close must be the quote's price, else both sides are not comparable
const MIN_CLOSES = 200;     // closes needed in the 52 weeks before their maximum speaks for the year
const DAY = 86400000;

const isoDay = value => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString().slice(0, 10) : null);
const yearBefore = (day, extraDays = 0) => {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return new Date(d.getTime() - extraDays * DAY).toISOString().slice(0, 10);
};

/**
 * Whether the own closes prove the shown distance to the 52-week high wrong.
 * @param {Array<{date: string, close: number}>|undefined} series Stored daily closes of the listing, any order.
 * @param {object} snapshot Prepared snapshot (price and high in USD, meta.tradingFxRateApplied, shares of the full pull).
 * @param {string} dataDay Data day of the run (YYYY-MM-DD).
 * @returns {{kind: 'exceeded'|'split'|'aged-out', pulledOn: string}|null} The proof, or null when nothing is proven.
 */
function highDoubt(series, snapshot, dataDay) {
  const metric = snapshot?.metrics?.fiftyTwoWeekHigh, meta = snapshot?.meta || {};
  const fx = Number.isFinite(meta.tradingFxRateApplied) ? meta.tradingFxRateApplied : meta.tradingCurrency === 'USD' ? 1 : null;
  const usdPrice = snapshot?.price?.regularMarketPrice, pulledOn = isoDay(metric?.asOf);
  if (!Array.isArray(series) || !(fx > 0) || !(usdPrice > 0) || !(metric?.value > 0) || !pulledOn) return null;
  const closes = series.filter(b => b && typeof b.date === 'string' && Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const last = closes.at(-1)?.close, high = metric.value / fx;
  if (!last || Math.abs(last * fx / usdPrice - 1) > PRICE_REL) return null;
  const below = top => Math.min(0, (last / top - 1) * 100); // distance of the newest close to a maximum, points
  const shown = Math.min(0, (usdPrice / metric.value - 1) * 100);
  const supported = closes.filter((b, i) => b.close <= LONE_CLOSE * Math.max(closes[i - 1]?.close ?? 0, closes[i + 1]?.close ?? 0));
  const top = bars => bars.reduce((m, b) => Math.max(m, b.close), 0);

  const since = top(supported.filter(b => b.date >= pulledOn));
  if (since > high && shown - below(since) >= MIN_GAP) return { kind: 'exceeded', pulledOn };

  const from = yearBefore(dataDay, 5); // five days of grace: a high about to leave the 52 weeks still counts as inside
  const year = closes.filter(b => b.date >= from), topYear = top(year);
  if (year.length < MIN_CLOSES || below(topYear) - shown < AGED_GAP) return null;
  const factor = snapshot.marketCap?.value / usdPrice / meta.sharesOutstanding;
  const explained = factor * topYear / high; // 1 when the share factor closes the gap between the stored high and the closes
  if (factor >= SPLIT_MIN && explained > 0.9 && explained < 1.15) return { kind: 'split', pulledOn };
  const old = top(supported.filter(b => b.date < from && b.date >= yearBefore(pulledOn)));
  return old >= NEAR_HIGH * high ? { kind: 'aged-out', pulledOn } : null;
}

/**
 * Proofs for every snapshot, one price shard in memory at a time.
 * Call after loadFrozenRuns (lib/frozen-close.js): its loader refuses a missing or partial store, this one only reads.
 * @param {string} pricesDir Price store root (the folder that holds history/).
 * @param {object[]} snapshots Prepared snapshots.
 * @param {string} dataDay Data day of the run (YYYY-MM-DD).
 * @returns {Map<string, {kind: string, pulledOn: string}>} Ticker to its proof.
 */
function loadHighDoubts(pricesDir, snapshots, dataDay) {
  const shards = new Map(), doubts = new Map();
  for (const s of snapshots) {
    if (!s?.meta?.ticker || !(s.metrics?.fiftyTwoWeekHigh?.value > 0)) continue;
    const n = store.shardOf(s.meta.ticker);
    shards.set(n, [...(shards.get(n) || []), s]);
  }
  for (const [n, group] of shards) {
    const shard = store.loadShard(pricesDir, n);
    for (const s of group) {
      const doubt = highDoubt(Object.hasOwn(shard, s.meta.ticker) ? shard[s.meta.ticker] : undefined, s, dataDay);
      if (doubt) doubts.set(s.meta.ticker, doubt);
    }
  }
  return doubts;
}

const WHY = {
  exceeded: 'die Aktie seitdem schon höher geschlossen hat',
  split: 'sich die Zahl der Aktien seitdem stark erhöht hat, vermutlich durch eine Aktienteilung',
  'aged-out': 'unsere Tageskurse so hohe Kurse nur noch vor mehr als 52 Wochen zeigen',
};
/** Start of the sentence; findash maps it to the d52 cell and scripts/feed-fill-guard.js counts it as an explained gap. */
const HIGH_DOUBT_START = 'Abstand zum 52-Wochen-Hoch wird nicht gezeigt, weil das gespeicherte Hoch am ';
/**
 * The German reason of a withheld distance.
 * @param {{kind: string, pulledOn: string}} doubt Result of highDoubt.
 * @returns {string} One sentence.
 */
const highDoubtReason = doubt => `${HIGH_DOUBT_START}${doubt.pulledOn.split('-').reverse().join('.')} abgerufen wurde und ${WHY[doubt.kind]}.`;

module.exports = { highDoubt, loadHighDoubts, highDoubtReason, HIGH_DOUBT_START, MIN_GAP, AGED_GAP };
