'use strict';
/**
 * lib/price12m.js — change of the close over the last 12 months for the board rows (23.11.2026,
 * card data contract). Display only, never a score input (the score measures quality, not price).
 *
 * Series = the 400-day price store (lib/price-history-store.js), the closes the ATH distance reads
 * (scripts/update-ath-state.js): Yahoo adjclose where Yahoo sends it (splits and dividends
 * back-adjusted), the raw close only for a series without any adjclose (pull-historical-prices.js).
 * The store does not record which of the two a series is, so `source` names the store, not adjclose.
 * End = newest close; start = the last close on or before the same calendar day one year earlier,
 * at most START_GAP_DAYS before it; closes rounded to 6 significant digits, the change computed from the
 * rounded closes. Anything else: null with a reason CODE (the wording lives in
 * findash; repeated German sentences would cost hundreds of KB per full board).
 * Pure function, no clock (the caller passes the data day).
 */
const { isCalendarDay } = require('./fcf-ttm.js');
const { isValidSplitEntry } = require('./price-history-store.js');

const DAY = 86400000;
// Weekends, holidays and exchange closures (Golden Week, Lunar New Year: up to ~10 calendar days).
// ponytail: fixed tolerance, use the exchange calendar if it misfires.
const START_GAP_DAYS = 12;
// A newest close older than this before the data day is no current 12-month change.
const MAX_END_AGE_DAYS = 10;
// A day-to-day ratio beyond this factor inside the window looks like an unadjusted split.
const JUMP_FACTOR = 3;
// A day-to-day ratio within SPLIT_TOLERANCE of a common split ratio (2:1, 3:1, 1:2 reverse ...) looks like a
// split the series did not adjust (raw-close-only series, or a Yahoo adjclose that missed it: 8227.T 1:3 ex
// 2026-02-19, Japanese OTC listings on 2026-09-29). Split rule with Yahoo's split events (store sidecar
// splits-NN.json, 04.12.2026):
//  1. A jump day within one trading day of a recorded event (factor >= MIN_EVENT_STEP) whose close ratio is
//     within SPLIT_TOLERANCE of the event's price ratio (denominator/numerator) is that split: the closes before
//     it are scaled by that ratio and the change is computed (the shown fromClose is the adjusted one, the event rides along in `splits`).
//     Adjusted only on a proven uniform unadjusted basis: no day in the window before the jump moves by half the
//     event's log size or more, and only one jump fits the event; otherwise withheld ('jump'), never adjusted twice.
//     Events count only from the fetch that wrote the series' newest bar (entry.to = last bar), else unknown.
//  2. A remaining day near a split ratio: shown as a real move when the events of a fetch covering that day
//     were recorded and none matched; withheld ('jump') when there is no event information for it (unknown).
//  3. A day beyond JUMP_FACTOR that no event explains stays withheld (a glitch bar must not show either).
// Adjusting without an event would show a wrong number for a real -50 % crash (G2), so it never happens.
// ponytail: no 3:2 band in rule 2; a 3:2 split is adjusted through rule 1 when Yahoo recorded it.
const SPLIT_RATIOS = Object.freeze([2, 3, 4, 5, 10].flatMap((k) => [k, 1 / k]));
const SPLIT_TOLERANCE = 0.03;
// Calendar cap on "one trading day" between an event and its jump bar (weekend plus a holiday).
const MAX_EVENT_DAYS = 5;
// Rule 1 only for events of at least this factor (5:4 and up). Smaller "splits" (bonus issues of 0.7 %, spin-offs
// booked as 1086:1000) lie within an ordinary day's move plus the tolerance: on 2026-12-04 three of them matched
// a normal day, one (006800.KS) on a series Yahoo had already adjusted, so adjusting would have counted it twice.
const MIN_EVENT_STEP = 1.2;
// The band is inclusive: 1.94 / 2 - 1 is 0.030000000000000027 in floating point, so the edge gets 1e-9 of slack.
const nearSplit = (r) => SPLIT_RATIOS.some((k) => Math.abs(r / k - 1) <= SPLIT_TOLERANCE + 1e-9);
const SOURCE = 'yahoo-price-store';

/** Reason codes of price12mReason; the ones with a day carry it after a colon ("short-series:2026-03-02"). */
const PRICE12M_REASON_CODES = Object.freeze(['no-series', 'short-series', 'gap', 'jump', 'stale-series', 'store-unreadable']);

const sig6 = (x) => Number(x.toPrecision(6));

/**
 * The 12-month change of one ticker, or null with the reason code.
 * @param {Array<{date:string, close:number}>|undefined} series closes in any order.
 * @param {string|null} [dataDay] data day of the run (YYYY-MM-DD); without it the age check is skipped.
 * @param {{from:string, to:string, splits:Array<{date:string, numerator:number, denominator:number}>}|null} [splitInfo]
 *   the ticker's split events from the store sidecar; absent = unknown (split-like jumps are withheld).
 * @returns {{price12m: ({fromDate:string, fromClose:number, toDate:string, toClose:number, changePct:number, source:string, splits?:Array<object>}|null), price12mReason: (string|null)}}
 */
function price12mFor(series, dataDay = null, splitInfo = null) {
  const leer = (reason) => ({ price12m: null, price12mReason: reason });
  const bars = (Array.isArray(series) ? series : [])
    .filter((b) => b && isCalendarDay(b.date) && Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (bars.length < 2) return leer('no-series');
  const to = bars[bars.length - 1];
  if (isCalendarDay(dataDay) && Date.parse(dataDay + 'T00:00:00Z') - Date.parse(to.date + 'T00:00:00Z') > MAX_END_AGE_DAYS * DAY) {
    return leer('stale-series:' + to.date);
  }
  const target = new Date(to.date + 'T00:00:00Z');
  target.setUTCFullYear(target.getUTCFullYear() - 1);
  const targetDay = target.toISOString().slice(0, 10);
  let i0 = -1;
  for (let i = bars.length - 1; i >= 0; i--) if (bars[i].date <= targetDay) { i0 = i; break; }
  if (i0 < 0) return leer('short-series:' + bars[0].date);
  const from = bars[i0];
  if (target.getTime() - Date.parse(from.date + 'T00:00:00Z') > START_GAP_DAYS * DAY) return leer('gap:' + targetDay);
  const win = bars.slice(i0).map((b) => ({ date: b.date, close: b.close }));
  // The events count only when they come from the fetch that wrote this series' newest bar (to = last bar): an
  // older sidecar (its rewrite failed, or a backfill moved the series on) may lack an event Yahoo added since.
  const entry = splitKnowledge(splitInfo);
  const known = entry && entry.to === to.date ? entry : null;
  const applied = [];
  const usedDay = new Set();
  const events = known ? [...known.splits].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)) : [];
  for (const ev of events) { // rule 1
    const k = ev.denominator / ev.numerator;
    if (Math.abs(Math.log(k)) < Math.log(MIN_EVENT_STEP)) continue; // too small to tell from an ordinary day
    let p = bars.findIndex((b) => b.date >= ev.date); // the event's bar in the whole series, then +-1 trading day
    if (p < 0) p = bars.length;
    const near = (r, ziel) => Math.abs(r / ziel - 1) <= SPLIT_TOLERANCE + 1e-9; // inclusive, as nearSplit
    // ponytail: +-1 bar plus a calendar cap, so a data gap cannot stretch "one trading day" into weeks.
    const hits = [p, p - 1, p + 1].map((x) => x - i0).filter((j) => j >= 1 && j < win.length && !usedDay.has(j)
      && Math.abs(Date.parse(win[j].date) - Date.parse(ev.date)) <= MAX_EVENT_DAYS * DAY && near(win[j].close / win[j - 1].close, k));
    if (!hits.length) continue;
    if (hits.length > 1) return leer('jump'); // two jumps for one event: no single basis
    const j = hits[0];
    // Uniform-basis proof: the window before the jump must be one unadjusted stretch. Where a partial Yahoo
    // adjustment stops, the series steps by the event factor times that day's real move (558.SI: +26.8 % on
    // 2026-01-02, a 5:4 event on 01-09). A day before the jump that moves by half the event's log size or more is
    // therefore no proof of one basis, whatever its direction: withheld, never adjusted.
    // ponytail: closes only; a boundary hidden by a real move of more than half the event factor the other way on
    // that same day (5:4: a -10.6 % day) passes, read Yahoo's split-unadjusted closes if that ever shows up.
    const half = Math.abs(Math.log(k)) / 2;
    for (let q = 1; q < j; q++) if (Math.abs(Math.log(win[q].close / win[q - 1].close)) >= half) return leer('jump');
    for (let q = 0; q < j; q++) win[q].close *= k;
    usedDay.add(j);
    applied.push({ date: ev.date, numerator: ev.numerator, denominator: ev.denominator });
  }
  for (let i = 1; i < win.length; i++) {
    const r = win[i].close / win[i - 1].close;
    if (r > JUMP_FACTOR || r < 1 / JUMP_FACTOR) return leer('jump'); // rule 3
    const covered = known && known.from <= win[i - 1].date && win[i].date <= known.to;
    if (!covered && nearSplit(r)) return leer('jump'); // rule 2
  }
  // The change follows from the closes as shown, so a reader (and the export check) can recompute it.
  const fromClose = sig6(win[0].close), toClose = sig6(to.close);
  return {
    price12m: { fromDate: from.date, fromClose, toDate: to.date, toClose,
      changePct: Math.round((toClose / fromClose - 1) * 1000) / 10, source: SOURCE,
      ...(applied.length ? { splits: applied } : {}) },
    price12mReason: null,
  };
}

// A store entry as written by pull-historical-prices.js, or null (= unknown) when absent or malformed in any part.
const splitKnowledge = (info) => (isValidSplitEntry(info) ? info : null);

module.exports = { price12mFor, PRICE12M_REASON_CODES, START_GAP_DAYS, MAX_END_AGE_DAYS, JUMP_FACTOR, SOURCE };
