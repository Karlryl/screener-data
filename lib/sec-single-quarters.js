'use strict';
/**
 * lib/sec-single-quarters.js: single quarters from cumulative US filings, fail-closed.
 *
 * Ported from pull request 85 (lib/sec-pit.js there: effectiveDay, knownOn, pitSingleQuarters, deriveQuarters), which went
 * through many review rounds. It uses no vendor value. It lives in its own file because lib/sec-pit.js has readers outside
 * this shadow step. The changes against the original are listed here and nowhere else:
 *   1. every quarter names the facts it was built from (`parts`), so that a reader can demand that two concepts come from
 *      the same filings (free cash flow) and can judge each filing behind a figure;
 *   2. periodDays, isQuarterlyPoint and isAnnualPoint come from lib/sec-pit.js, where they already exist;
 *      the 80 and 110 day bounds are repeated here because lib/sec-pit.js does not export them (a test ties them together).
 */
const { periodDays, isQuarterlyPoint, isAnnualPoint } = require('./sec-pit.js');

const QUARTER_MIN_DAYS = 80, QUARTER_MAX_DAYS = 110; // the band of isQuarterlyPoint; lib/sec-pit.js does not export it

const SINGLE_QUARTER_FORMS = /^10-(Q|K|KT)(\/A)?$/;
// Codex R1 on #85 (3): a filing counts from the first US trading day after its filing day (rule T7), never on the day itself.
// Codex R2 (P2-3): the NYSE full-day closures follow the exchange's rules for every year instead of a list ending in 2027:
// New Year (a Saturday is not moved to the Friday before), Martin Luther King Jr. Day, Washington's Birthday, Good Friday,
// Memorial Day, Juneteenth, Independence Day, Labor Day, Thanksgiving, Christmas (Saturday to Friday, Sunday to Monday).
// Unscheduled closures are listed by hand (09.01.2025, national day of mourning).
const NYSE_EXTRA_CLOSED = new Set(['2025-01-09']);
const iso = (d) => d.toISOString().slice(0, 10);
const utc = (y, m, day) => new Date(Date.UTC(y, m, day));
const nthWeekday = (y, m, wd, n) => { const d = utc(y, m, 1); d.setUTCDate(1 + ((wd - d.getUTCDay() + 7) % 7) + 7 * (n - 1)); return d; };
const lastWeekday = (y, m, wd) => { const d = utc(y, m + 1, 0); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() - wd + 7) % 7)); return d; };
const observed = (d) => { const w = d.getUTCDay(); if (w === 6) d.setUTCDate(d.getUTCDate() - 1); else if (w === 0) d.setUTCDate(d.getUTCDate() + 1); return d; };
function easterSunday(y) { // Anonymous Gregorian algorithm (Meeus/Jones/Butcher)
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return utc(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1);
}
const closedYears = new Map();
/**
 * NYSE full-day closures of one year by the exchange's holiday rules.
 * @param {number} y Year. @returns {Set<string>} Closed days YYYY-MM-DD.
 */
function nyseClosed(y) {
  if (closedYears.has(y)) return closedYears.get(y);
  const goodFriday = easterSunday(y); goodFriday.setUTCDate(goodFriday.getUTCDate() - 2);
  const newYear = utc(y, 0, 1), days = [goodFriday, nthWeekday(y, 0, 1, 3), nthWeekday(y, 1, 1, 3), lastWeekday(y, 4, 1), nthWeekday(y, 8, 1, 1),
    nthWeekday(y, 10, 4, 4), observed(utc(y, 6, 4)), observed(utc(y, 11, 25))];
  if (newYear.getUTCDay() === 0) newYear.setUTCDate(2);
  if (newYear.getUTCDay() !== 6) days.push(newYear);
  if (y >= 2022) days.push(observed(utc(y, 5, 19)));
  const out = new Set(days.map(iso));
  closedYears.set(y, out);
  return out;
}
/** First US trading day after a filing day. @param {string} filed YYYY-MM-DD @returns {string} YYYY-MM-DD */
function effectiveDay(filed) {
  const d = new Date(String(filed).slice(0, 10) + 'T00:00:00Z');
  do d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6 || nyseClosed(d.getUTCFullYear()).has(iso(d)) || NYSE_EXTRA_CLOSED.has(iso(d)));
  return iso(d);
}
/**
 * Whether a filing is known on a data day (its effective day is on or before it).
 * @param {string} filed Filing day YYYY-MM-DD.
 * @param {string} [asOf] Data day YYYY-MM-DD; without one every filing counts (the board reader passes a day or holds).
 * @returns {boolean} true when the filing counts on that day.
 */
const knownOn = (filed, asOf) => !asOf || effectiveDay(filed) <= asOf;
// Two figures further apart than 0.02 % of the larger one disagree. Master 12.11.2026 (blind delta check N1): with 0.5 % a year
// restated by 0.47 % passed as equal and moved a derived fourth quarter by about 2 growth points. Codex R5 on #85 (P1-B): a gap
// within the tolerance on a large cumulative can still be large on a small remainder (400 or 400.07 minus 399 gives 1 or 1.07), so
// the tolerance is applied to the derived quarter itself over every figure its parts carry; a quarter within 0.02 % moves its
// growth by under 0.1 points for growth up to 400 %. SEC companyfacts carry no rounding precision per fact, so rounding by the
// filer is not inferred.
const RESTATEMENT_REL_TOL = 0.0002;
const TILE_GAP_DAYS = 3;           // a reported start is the day after the previous end, a derived one on it; 52/53-week ends shift by a weekend at most
/**
 * Whether two figures disagree, the same in both orders (Codex R2 P1-1: the tolerance is relative to the larger amount).
 * @param {number} a One figure. @param {number} b The other figure. @returns {boolean} true when they lie more than 0.02 % apart.
 */
const disagree = (a, b) => Math.abs(a - b) > RESTATEMENT_REL_TOL * Math.max(Math.abs(a), Math.abs(b));
const DERIVATION_ORDER = ['reported-3M', 'YTD-minus-YTD', 'year-minus-9M', 'year-minus-three-quarters'];
/**
 * Single quarters of one concept from US filings, known at asOf. Fail-closed (Codex R2 on #85, P1-1 and P1-2): a period
 * with two different figures (any filing day, any order) is contested; a quarter end gets one figure only when every way
 * to reach it (a reported three-month fact, a cumulative minus the earlier cumulative with the same start, a year minus
 * its three quarters) agrees and touches no contested period. Otherwise the end gets a restatement-conflict marker dated
 * by the newest filing involved, so an append-only store holding an older figure for that end leaves it open from then on.
 * @param {Array<{start?: string, end: string, val: number, filed: string, form?: string, accn?: string}>} unitFacts Facts of one unit.
 * @param {{asOf?: string}} [options] Knowledge date.
 * @returns {Array<{end: string, start: string, val: number, filed: string, form: string, accn: string|null, days: number, derivation: string}>} Newest first.
 */
function pitSingleQuarters(unitFacts, { asOf } = {}) {
  if (!Array.isArray(unitFacts)) return [];
  // Codex R4 on #85 (P2-D): a knowledge date that is given must be a real calendar day; otherwise nothing is known (fail-closed).
  if (asOf !== undefined && !(typeof asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(asOf) && Number.isFinite(Date.parse(asOf + 'T00:00:00Z')) && iso(new Date(asOf + 'T00:00:00Z')) === asOf)) return [];
  const facts = unitFacts.filter((u) => u && Number.isFinite(u.val) && u.start && u.end && u.filed && SINGLE_QUARTER_FORMS.test(u.form || '') && knownOn(u.filed, asOf))
    .sort((a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  const out = deriveQuarters(facts);
  // Codex R5b on #85 (P1): a marker is dated by the first filing day on which its end was open, so a reader of any later data day
  // knows it; the board reader keeps an end open once any marker of it is known, so a later repeat of a figure (the newest
  // filing) neither revives an older stored figure nor needs to outrank it by date.
  const pending = new Map([...out.values()].filter((q) => q.derivation === 'restatement-conflict').map((q) => [q.end, q]));
  // Codex R1 on #85 of 05.12.2026 (P1): an end that had a figure on an earlier filing day and has none now (a later filing
  // broke the derivation that gave it) is withdrawn. The store still holds that figure, so the end gets a marker dated by the
  // first filing day since which it has had no figure, naming the withdrawn figure; the reader then leaves it open.
  const had = new Map(); // end -> {q: last figure, gone: first filing day without a figure since then, or null}
  for (const d of [...new Set(facts.map((u) => u.filed))].sort()) {
    const early = deriveQuarters(facts.filter((u) => u.filed <= d));
    for (const [end, q] of pending) {
      const e = early.get(end);
      if (e?.derivation !== 'restatement-conflict') continue;
      out.set(end, { ...q, filed: d, form: e.form, accn: e.accn });
      pending.delete(end);
    }
    for (const [end, e] of early) if (e.derivation !== 'restatement-conflict') had.set(end, { q: e, gone: null });
    for (const [end, h] of had) if (!h.gone && (early.get(end)?.derivation ?? 'restatement-conflict') === 'restatement-conflict') h.gone = d;
  }
  for (const [end, { q, gone }] of had) {
    if (out.has(end) || !gone) continue;
    const by = facts.filter((u) => u.filed === gone).sort((a, b) => (String(a.accn ?? '') < String(b.accn ?? '') ? -1 : 1))[0];
    out.set(end, { end, start: q.start, val: q.val, filed: gone, form: by.form, accn: by.accn || null, days: q.days, derivation: 'restatement-conflict',
      conflictsWith: { val: q.val, filed: q.filed, accn: q.accn } });
  }
  return [...out.values()].sort((a, b) => (a.end < b.end ? 1 : a.end > b.end ? -1 : 0));
}

/** The filed facts behind a part: a period stands for itself, a derived quarter for its own parts (change 1 of the port). */
const factsBehind = (p) => p.parts || [{ start: p.start, end: p.end, val: p.val, accn: p.accn || null, form: p.form, filed: p.filed }];

/** The quarters of facts already filtered and sorted by end and start (see pitSingleQuarters); end -> quarter or marker. */
function deriveQuarters(facts) {
  const days = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000;
  // One period per exact start and end. Codex R3 and the blind delta check of 12.11. (M1, M2): two facts whose start days AND end
  // days each lie at most TILE_GAP_DAYS apart describe the same span (01.04. and 02.04., 29.06. and 30.06.); every such pair is
  // compared, so no grouping edge, no chain of agreeing facts and no order can hide a contradiction.
  const byKey = new Map();
  for (const u of facts) { const k = u.start + '|' + u.end; (byKey.get(k) || byKey.set(k, []).get(k)).push(u); }
  const near = (a, b) => Math.abs(days(a.start, b.start)) <= TILE_GAP_DAYS && Math.abs(days(a.end, b.end)) <= TILE_GAP_DAYS;
  const clash = new Map(); // key -> every contradicting figure from the same span
  // Codex R5 on #85 (P1-B): every figure of a span, agreeing or not, widens the span's range [lo, hi]; derived quarters use the range.
  const range = new Map();
  // seen: key -> every fact that widened the range, so a marker the range sets off is dated by the newest of them (blind delta
  // check 12.11. evening, M1: a later near-equal year 400.07 opens Q4 from its own filing day, not from the first year's).
  const seen = new Map();
  const widen = (k, u) => { const r = range.get(k), v = u.val; range.set(k, r ? [Math.min(r[0], v), Math.max(r[1], v)] : [v, v]); (seen.get(k) || seen.set(k, []).get(k)).push(u); };
  for (const u of facts) widen(u.start + '|' + u.end, u);
  for (let i = 0; i < facts.length; i++) {
    for (let j = i + 1; j < facts.length; j++) {
      const a = facts[i], b = facts[j];
      if (days(a.end, b.end) > TILE_GAP_DAYS) break; // facts are sorted by end, so no later fact is near
      if (!near(a, b)) continue;
      widen(a.start + '|' + a.end, b); widen(b.start + '|' + b.end, a);
      if (!disagree(a.val, b.val)) continue;
      for (const [x, y] of [[a, b], [b, a]]) { const k = x.start + '|' + x.end; const c = clash.get(k) || clash.set(k, []).get(k); if (!c.includes(y)) c.push(y); }
    }
  }
  // Order-free total order: filing day, then file number, start, figure, form (same answer in every input order). Blind delta
  // check of 12.11. evening (F1): the marker's day and conflictsWith come from all contradicting figures, never the first one met.
  const str = (v) => String(v ?? '');
  const byFiling = (a, b) => (a.filed < b.filed ? -1 : a.filed > b.filed ? 1 : str(a.accn) < str(b.accn) ? -1 : str(a.accn) > str(b.accn) ? 1
    : a.start < b.start ? -1 : a.start > b.start ? 1 : a.val !== b.val ? a.val - b.val : str(a.form) < str(b.form) ? -1 : str(a.form) > str(b.form) ? 1 : 0);
  const newest = (xs) => xs.reduce((a, x) => (byFiling(x, a) > 0 ? x : a));
  // One entry per period: its figure dated by the first filing that reported it, or contested (dated by the newest filing involved).
  const periods = [...byKey.entries()].map(([key, list]) => {
    const sorted = [...list].sort(byFiling), partners = clash.get(key) || [];
    const first = sorted[0], contested = partners.length > 0, last = contested ? newest([...sorted, ...partners]) : first;
    // The figure it conflicts with: the one farthest from its own, then the newest filing.
    const pool = [...sorted, ...partners].filter((x) => disagree(x.val, first.val));
    const other = contested ? (pool.length ? pool : partners).reduce((a, x) => {
      const d = Math.abs(x.val - first.val) - Math.abs(a.val - first.val);
      return d > 0 || (d === 0 && byFiling(x, a) > 0) ? x : a;
    }) : null;
    const [lo, hi] = range.get(key), latest = newest(seen.get(key));
    return { start: first.start, end: first.end, val: first.val, lo, hi, latest, filed: last.filed,
      form: last.form, accn: last.accn || null, contested, other: contested ? other.val : null,
      otherFiled: contested ? other.filed : null, otherAccn: contested ? other.accn || null : null };
  });
  const ends = [...new Set(periods.map((p) => p.end))].sort();
  const out = new Map(), rng = new Map(); // rng: end -> [lo, hi] of a filled quarter over every figure behind it
  // The other figure a marker names (blind delta check 12.11. evening, M1): it widens the range of a part that is open itself.
  const alt = (m) => (m && m.derivation === 'restatement-conflict' && Number.isFinite(m.conflictsWith?.val) ? m.conflictsWith.val : null);
  for (const end of ends) {
    // Range of a part over its own figures. A quarter-long part also carries every accepted way to its own quarter (Codex R6
    // on #85, P1-R6-B: a Q1 reported as 100 and derived as 100.01 makes a half year of 101 give Q2 0.99 to 1, not exactly 1),
    // and, when its end is open, the figure its marker names (that only changes what conflictsWith names, the end is open anyway).
    const span = (p) => {
      const q = isQuarterlyPoint(p) && p.end < end, m = q ? out.get(p.end) : null, v = alt(m) ?? alt(p), r = q ? rng.get(p.end) : null;
      let lo = p.lo ?? p.val, hi = p.hi ?? p.val;
      if (r) { lo = Math.min(lo, r[0]); hi = Math.max(hi, r[1]); }
      return v === null ? [lo, hi] : [Math.min(lo, v), Math.max(hi, v)];
    };
    const ways = [];   // {val, lo, hi, derivation, start, days, parts}
    for (const u of periods) if (u.end === end && isQuarterlyPoint(u)) { const [lo, hi] = span(u); ways.push({ val: u.val, lo, hi, derivation: 'reported-3M', start: u.start, days: periodDays(u), parts: [u] }); }
    for (const y of periods) {
      if (y.end !== end || !(periodDays(y) > QUARTER_MAX_DAYS)) continue;
      for (const e of periods) {
        const gap = days(e.end, y.end);
        if (e.start !== y.start || !(gap >= QUARTER_MIN_DAYS && gap <= QUARTER_MAX_DAYS)) continue;
        const [ylo, yhi] = span(y), [elo, ehi] = span(e);
        ways.push({ val: y.val - e.val, lo: ylo - ehi, hi: yhi - elo, derivation: isAnnualPoint(y) ? 'year-minus-9M' : 'YTD-minus-YTD', start: e.end, days: gap, parts: [y, e] });
      }
      if (!isAnnualPoint(y)) continue;
      // Codex R1 on #85 of 05.12.2026 (P1): an amendment that moves a quarter end by a day or two (30.06. to 29.06.) is a
      // revision of the same quarter, not a fourth one. Ends within TILE_GAP_DAYS form one quarter: a marker among them keeps it
      // open (so the conflict reaches this year's fourth quarter), and figures count once with their joint range. Opus pre-review
      // 05.12.2026 (P3-2): figures that disagree stay in that range too, so the fourth quarter turns open; dropping this way left a
      // year minus nine months as the only, unchallenged way (Q3 100 to 30.09. and 110 to 28.09. gave Q4 90 instead of an open end).
      const inYear = [], slotRange = new Map();
      for (const q of [...out.values()].filter((x) => x.end > y.start && x.end < y.end).sort((a, b) => (a.end < b.end ? -1 : 1))) {
        const prev = inYear[inYear.length - 1];
        if (!prev || days(prev.end, q.end) > TILE_GAP_DAYS) { inYear.push(q); continue; }
        if (q.derivation === 'restatement-conflict') { inYear[inYear.length - 1] = q; continue; }
        if (prev.derivation === 'restatement-conflict') continue;
        const a = slotRange.get(prev) || rng.get(prev.end) || [prev.val, prev.val], b = rng.get(q.end) || [q.val, q.val];
        slotRange.set(prev, [Math.min(a[0], b[0]), Math.max(a[1], b[1])]);
      }
      // Codex R21 (2): the three quarters must tile the first nine months without gap or overlap, and the rest must itself be a quarter.
      if (inYear.length !== 3) continue;
      const tiles = inYear.every((q, i) => {
        const step = days(i ? inYear[i - 1].end : y.start, q.start);
        return q.days >= QUARTER_MIN_DAYS && q.days <= QUARTER_MAX_DAYS && (i ? step >= 0 && step <= TILE_GAP_DAYS : Math.abs(step) <= TILE_GAP_DAYS);
      });
      const last = inYear[2].end, rest = days(last, y.end);
      if (!tiles || !(rest >= QUARTER_MIN_DAYS && rest <= QUARTER_MAX_DAYS)) continue;
      const qr = inYear.map((q) => slotRange.get(q) || rng.get(q.end) || span(q)), [ylo, yhi] = span(y);
      ways.push({ val: y.val - inYear.reduce((a, q) => a + q.val, 0), lo: ylo - qr.reduce((a, r) => a + r[1], 0), hi: yhi - qr.reduce((a, r) => a + r[0], 0),
        derivation: 'year-minus-three-quarters', start: last, days: rest, parts: [y, ...inYear] });
    }
    if (!ways.length) continue;
    // Codex R3 on #85 (P1-A): a quarter-long part counts as open when its own end already is (a conflict marker in out), also when
    // it enters as a raw period in a cumulative difference. Codex R4 (P1-A): that marker also dates this end, so the newest
    // filing involved anywhere in the chain (here a later amendment of the operand) sets the day the end turns open.
    const parts = ways.flatMap((w) => w.parts).flatMap((p) => {
      const m = isQuarterlyPoint(p) && p.end < end ? out.get(p.end) : null;
      return m && m.derivation === 'restatement-conflict' && m !== p ? [p, m] : [p];
    }), at = newest(parts.flatMap((p) => (p.latest ? [p, p.latest] : [p])));
    const open = parts.find((p) => p.contested || p.derivation === 'restatement-conflict');
    // Every way and every figure behind it must give the same quarter: the widest range over all ways decides (Codex R5 P1-B).
    const wlo = Math.min(...ways.map((w) => w.lo)), whi = Math.max(...ways.map((w) => w.hi));
    const far = Math.abs(whi - ways[0].val) >= Math.abs(wlo - ways[0].val) ? whi : wlo;
    const split = disagree(wlo, whi);
    if (open || split) {
      // conflictsWith names another figure for this end where one exists (the far end of the range, filed with its way); otherwise
      // the figure of the open part that keeps the end open, with that figure's own filing (blind delta check, M1 and N2).
      const farWay = ways.find((w) => w.lo === far || w.hi === far), own = farWay.parts.length === 1 && farWay.parts[0].contested && farWay.parts[0].other === far;
      const fw = own ? { filed: farWay.parts[0].otherFiled, accn: farWay.parts[0].otherAccn } : newest(farWay.parts.flatMap((p) => (p.latest ? [p, p.latest] : [p])));
      const conflictsWith = !open || disagree(far, ways[0].val) ? { val: far, filed: fw.filed, accn: fw.accn || null }
        : open.contested ? { val: open.other, filed: open.otherFiled, accn: open.otherAccn }
          : { val: alt(open) ?? open.val, filed: open.conflictsWith?.filed ?? open.filed, accn: open.conflictsWith?.accn ?? open.accn ?? null };
      out.set(end, { end, start: ways[0].start, val: ways[0].val, filed: at.filed, form: at.form, accn: at.accn || null, days: ways[0].days, derivation: 'restatement-conflict', conflictsWith });
      continue;
    }
    // All ways agree: the most direct one stands, dated by the newest filing it needs.
    const w = [...ways].sort((a, b) => DERIVATION_ORDER.indexOf(a.derivation) - DERIVATION_ORDER.indexOf(b.derivation)
      || (a.start < b.start ? -1 : a.start > b.start ? 1 : a.val - b.val))[0], src = newest(w.parts);
    out.set(end, { end, start: w.start, val: w.val, filed: src.filed, form: w.parts[0].form, accn: w.parts[0].accn || null, days: w.days, derivation: w.derivation, parts: w.parts.flatMap(factsBehind) });
    rng.set(end, [wlo, whi]);
  }
  // Opus pre-review of #85, 05.12.2026 (P3-1): quarter ends within TILE_GAP_DAYS are one quarter (the slot rule above). Two of them
  // with figures that disagree (100 reported to 30.06., 110 from a half year to 28.06.; the starts lie too far apart for a clash of
  // one span) leave that quarter open: both become markers naming the farthest other figure, dated by the newest filing involved,
  // so the reader takes neither as current or year-ago quarter. Agreeing twins (WOR 28.02./29.02.2024) stay.
  const nums = [...out.values()].filter((q) => q.derivation !== 'restatement-conflict');
  for (const q of nums) {
    const others = nums.filter((o) => o !== q && Math.abs(days(o.end, q.end)) <= TILE_GAP_DAYS && disagree(o.val, q.val));
    if (!others.length) continue;
    const other = others.reduce((a, x) => { const d = Math.abs(x.val - q.val) - Math.abs(a.val - q.val); return d > 0 || (d === 0 && byFiling(x, a) > 0) ? x : a; });
    const at = newest([q, ...others]);
    out.set(q.end, { ...q, filed: at.filed, form: at.form, accn: at.accn || null, derivation: 'restatement-conflict',
      conflictsWith: { val: other.val, filed: other.filed, accn: other.accn || null } });
  }
  return out;
}

module.exports = { pitSingleQuarters, effectiveDay, knownOn, disagree, RESTATEMENT_REL_TOL, TILE_GAP_DAYS };
