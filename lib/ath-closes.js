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
 * Closes that later prove the price basis of the high: five days spread over the delivered window, away from its old
 * edge (they must not age out) and from the newest days (still revised at times).
 * @param {Array<{date:string, close:number}>} finished Finished bars of one fetch (the full history in a seed), oldest first.
 * @returns {Object<string, number>} day -> close.
 */
function pickAnchors(finished) {
  // The daily pull drops Saturday and Sunday bars (also Riyadh's real Sundays), so they cannot be found again.
  const recent = finished.filter((b) => { const d = new Date(b.date).getUTCDay(); return d !== 0 && d !== 6; }).slice(-WINDOW_BARS);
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

module.exports = { ISO_DAY, ANCHOR_AGREE, MIN_ANCHORS, SANTIAGO_LATER_BARS, laterBarsFor, validBars, finishedBars, loadRefuted, withoutRefuted, isSuspicious, pickAnchors, basisFactor, anchorsAge };
