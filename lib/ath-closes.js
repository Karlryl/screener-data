'use strict';
/**
 * Shared rules for the all-time high (23.12.2026): which closes may set it, and on which price basis it stands.
 * Used by the local full-history batch (scripts/backfill-prices-max.js) and the daily update (scripts/update-ath-state.js),
 * so a close refused by one cannot come back through the other.
 */
const fs = require('fs');
const path = require('path');

const REFUTED_FILE = path.join(__dirname, '..', 'external-data', 'ath-refuted-closes.json');
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
// Yahoo keeps revising Santiago closes for days after the session (measured 25.08.-23.12.2026: 253 of 528 newest
// closes changed later, 29 of 528 after four more sessions; all other exchanges 46 of 47,161).
const SANTIAGO_LATER_BARS = 5;
const SPIKE = 1.5, SPIKE_BARS = 3, SAME_LEVEL = 0.05;
const ANCHORS = 5, MIN_ANCHORS = 3, ANCHOR_AGREE = 0.001, BASIS_NOISE = 1e-5;
// Change of basis inside one series (a split or a change of unit that reached only the newest bars).
const USUAL_RATIOS = Object.freeze([2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 50, 100].flatMap((k) => [k, 1 / k]));
const RATIO_TOLERANCE = 0.03;
const LISTED_TOLERANCE = 0.1, LISTED_DAYS = 7, MIN_LISTED_RATIO = 1.2; // a smaller split is not told from a normal day
const TURNOVER_BARS = 20, REAL_TURNOVER = 5;
const WINDOW_BARS = 260; // a little less than the 400 calendar days of one daily fetch

/**
 * How many later bars a close of this ticker needs before it counts as final.
 * @param {string} ticker Yahoo symbol.
 * @returns {number}
 */
function laterBarsFor(ticker) { return String(ticker).endsWith('.SN') ? SANTIAGO_LATER_BARS : 0; }

/**
 * Valid bars, oldest first.
 * @param {Array<{date:string, close:number}>} bars Any order, may hold gaps and bad values.
 * @returns {Array<{date:string, close:number}>}
 */
function validBars(bars) {
  return bars.filter((b) => b && b.date && Number.isFinite(b.close) && b.close > 0).sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Bars whose close is final, out of the bars one fetch delivered: dated before the run day in UTC. Bars carry the
 * exchange's own calendar day, and every session ends before its own day ends in UTC, from Auckland to Toronto.
 * @param {Array<{date:string, close:number}>} bars Valid bars of ONE fetch, oldest first.
 * @param {string} runDay Day of the fetch (UTC).
 * @param {number} [laterBars] How many later bars a close needs (Santiago).
 * @returns {Array<{date:string, close:number}>}
 */
function finishedBars(bars, runDay, laterBars = 0) {
  if (!ISO_DAY.test(runDay || '')) throw new Error('[ath] finishedBars needs the run day (YYYY-MM-DD), got ' + runDay);
  return bars.filter((b, i) => b.date < runDay && bars.length - 1 - i >= laterBars);
}

/**
 * The closes proven wrong, each with its source.
 * @param {string} [file] Table file.
 * @returns {Object<string, Array<{date:string, close:number, before:?{date:string, close:number}, after:?{date:string, close:number}}>>}
 */
function loadRefuted(file = REFUTED_FILE) {
  const { closes } = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const [ticker, list] of Object.entries(closes)) {
    for (const r of list) {
      const next = r.before || r.after;
      if (!ISO_DAY.test(r.date) || !(r.close > 0) || !next || !ISO_DAY.test(next.date) || !(next.close > 0) || !r.source) throw new Error('[ath] refuted close malformed: ' + ticker);
    }
  }
  return closes;
}

/**
 * Bars without the closes of the table. A close is recognised by its ratio to a neighbour day, so later splits and
 * dividends do not matter, and a close the vendor has corrected counts again.
 * @param {string} ticker Yahoo symbol.
 * @param {Array<{date:string, close:number}>} bars Valid bars, oldest first.
 * @param {object} refuted Table of loadRefuted().
 * @returns {Array<{date:string, close:number}>}
 */
function withoutRefuted(ticker, bars, refuted) {
  const list = Object.prototype.hasOwnProperty.call(refuted, ticker) ? refuted[ticker] : [];
  if (!list.length) return bars;
  const closeOn = new Map(bars.map((b) => [b.date, b.close]));
  return bars.filter((b) => !list.some((r) => {
    if (r.date !== b.date) return false;
    const next = r.before || r.after, now = closeOn.get(next.date);
    return now === undefined || Math.abs((b.close / now) / (r.close / next.close) - 1) <= 0.01;
  }));
}

/**
 * Whether the close at index i looks like a data error: up to three bars at 1.5 times the close before AND after them
 * while those two agree within 5 % (a real jump does not return to its old level), the same at the end of the series
 * until a fourth bar holds the level, or a first bar above three times the second (a missed adjustment). It proves
 * nothing, so the high is then unknown and never the next lower one.
 * @param {Array<{date:string, close:number}>} bars Valid bars, oldest first.
 * @param {number} i Index of the close in question.
 * @returns {boolean}
 */
function isSuspicious(bars, i) {
  if (i === 0) return bars.length > 1 && bars[0].close > 3 * bars[1].close;
  for (let start = Math.max(1, i - SPIKE_BARS + 1); start <= i; start++) {
    const before = bars[start - 1].close;
    for (let end = i; end < start + SPIKE_BARS && end < bars.length; end++) {
      const after = end + 1 < bars.length ? bars[end + 1].close : before;
      if (Math.abs(after / before - 1) > SAME_LEVEL) continue;
      let all = true;
      for (let k = start; k <= end; k++) all = all && bars[k].close >= SPIKE * Math.max(before, after);
      if (all) return true;
    }
  }
  return false;
}

/**
 * The splits one chart answer lists. An entry without a valid date or ratio is left out.
 * @param {?object} events `events` of a yahoo-finance2 chart() result.
 * @param {(date:Date) => string} dayOf Exchange-local day of a timestamp.
 * @returns {Array<{date:string, ratio:number}>} ratio = new shares per old one.
 */
function listedSplits(events, dayOf) {
  return Object.values((events && events.splits) || {})
    .filter((s) => s && s.numerator > 0 && s.denominator > 0 && Number.isFinite(new Date(s.date).getTime()))
    .map((s) => ({ date: dayOf(s.date), ratio: s.numerator / s.denominator }));
}

/**
 * Days on which one chart answer may change its price basis, with the factor the older closes would then need: the step
 * fits a split Yahoo lists near that day (adjusted closes show no such step), or a usual split ratio or 100 (pence and
 * pounds, rand and cents) and the day's trading does not speak for a real move. A split leaves the turnover in money
 * normal, a series whose prices alone change basis leaves the shares normal; a crash or takeover multiplies both.
 * Any other step is taken as real.
 * @param {Array<{date:string, close:number, volume:?number}>} bars Valid bars of one answer, oldest first.
 * @param {Array<{date:string, ratio:number}>} splits Listed splits, ratio = new shares per old one.
 * @returns {Array<[string, number]>} [first day on the new basis, factor for the closes before it].
 */
function splitDoubts(bars, splits) {
  const out = [], near = (r, k, tolerance) => Math.abs(r / k - 1) <= tolerance + 1e-9;
  const shares = (b) => (b.volume > 0 ? b.volume : null), money = (b) => (b.volume > 0 ? b.close * b.volume : null);
  // How many times the usual day (median of the bars before) this day is; 0 when the volume cannot tell.
  const timesUsual = (i, of) => {
    const usual = bars.slice(Math.max(0, i - TURNOVER_BARS), i).map(of).filter((x) => x !== null).sort((a, b) => a - b);
    return of(bars[i]) !== null && usual.length >= TURNOVER_BARS / 2 ? of(bars[i]) / usual[usual.length >> 1] : 0;
  };
  for (let i = 1; i < bars.length; i++) {
    const r = bars[i].close / bars[i - 1].close;
    if (r > 0.9 && r < 1.1) continue;
    const listed = splits.find((s) => Math.max(s.ratio, 1 / s.ratio) >= MIN_LISTED_RATIO && near(r, 1 / s.ratio, LISTED_TOLERANCE)
      && Math.abs(Date.parse(s.date) - Date.parse(bars[i].date)) <= LISTED_DAYS * 86400000);
    if (listed) { out.push([bars[i].date, 1 / listed.ratio]); continue; }
    const usual = USUAL_RATIOS.find((k) => near(r, k, RATIO_TOLERANCE));
    if (!usual) continue;
    const unit = usual === 100 || usual === 1 / 100; // no share moves that far in a day
    if (!unit && Math.min(timesUsual(i, shares), timesUsual(i, money)) >= REAL_TURNOVER) continue;
    out.push([bars[i].date, usual]);
  }
  return out;
}

/**
 * The highest close if every doubtful step were a change of basis. Equal to the plain high: the doubt does not matter.
 * @param {Array<{date:string, close:number}>} bars Bars that count.
 * @param {Array<[string, number]>} doubts Result of splitDoubts().
 * @returns {number}
 */
function highIfSplit(bars, doubts) {
  let top = 0;
  for (const b of bars) top = Math.max(top, doubts.reduce((c, [day, k]) => (b.date < day ? c * k : c), b.close));
  return top;
}

/**
 * Whether a calendar day is a Saturday or Sunday; the daily pull drops those bars, also Riyadh's real Sundays.
 * @param {string} day YYYY-MM-DD.
 * @returns {boolean}
 */
function isWeekend(day) { const d = new Date(day).getUTCDay(); return d === 0 || d === 6; }

/**
 * Closes that later prove the price basis of the high: five days spread over the delivered window, away from its old
 * edge (they must not age out) and from the newest days (still revised at times).
 * @param {Array<{date:string, close:number}>} finished Finished bars of one fetch (the full history in a seed), oldest first.
 * @returns {Object<string, number>} day -> close.
 */
function pickAnchors(finished) {
  const recent = finished.filter((b) => !isWeekend(b.date)).slice(-WINDOW_BARS); // a weekend bar is not delivered again
  const n = recent.length, lo = n >= 120 ? 60 : 0, hi = n - 1 - Math.min(10, Math.floor(n / 3));
  const out = {};
  for (let k = 0; k < ANCHORS && hi >= lo; k++) {
    const b = recent[lo + Math.floor((k * (hi - lo)) / (ANCHORS - 1))];
    out[b.date] = b.close;
  }
  return out;
}

/**
 * Factor from the basis the anchors were stored on to the basis of the delivered bars. A later split or dividend
 * multiplies every earlier close by one factor, so all delivered anchors must show the same one.
 * @param {Object<string, number>|undefined} anchors Stored anchors.
 * @param {Array<{date:string, close:number}>} bars Bars of one fetch, oldest first.
 * @returns {number|null} The factor (exactly 1 within the vendor's rounding), null when it is not proven.
 */
function basisFactor(anchors, bars) {
  const closeOn = new Map(bars.map((b) => [b.date, b.close]));
  const stored = Object.entries(anchors || {});
  const f = stored.filter(([d]) => closeOn.has(d)).map(([d, c]) => closeOn.get(d) / c).sort((a, b) => a - b);
  // A share listed days ago has fewer anchors than MIN_ANCHORS: then all of them, at least two.
  if (f.length < Math.max(2, Math.min(MIN_ANCHORS, stored.length)) || !(f[0] > 0) || f[f.length - 1] / f[0] - 1 > ANCHOR_AGREE) return null;
  const mid = f[f.length >> 1];
  return Math.abs(mid - 1) < BASIS_NOISE ? 1 : mid;
}

/**
 * Whether the anchors should be chosen anew: one is no longer delivered, there are few (a new listing) or the oldest nears the edge of the window.
 * @param {Object<string, number>} anchors Stored anchors.
 * @param {Array<{date:string, close:number}>} finished Finished bars of one fetch, oldest first.
 * @returns {boolean}
 */
function anchorsAge(anchors, finished) {
  const days = Object.keys(anchors).sort(), at = new Set(finished.map((b) => b.date));
  return days.some((d) => !at.has(d)) || (days.length < ANCHORS && finished.length > days.length) || (finished.length >= 120 && days[0] < finished[20].date);
}

module.exports = { ISO_DAY, ANCHOR_AGREE, MIN_ANCHORS, SANTIAGO_LATER_BARS, laterBarsFor, validBars, finishedBars, loadRefuted, withoutRefuted, isSuspicious, listedSplits, splitDoubts, highIfSplit, isWeekend, pickAnchors, basisFactor, anchorsAge };
