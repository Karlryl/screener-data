'use strict';
/**
 * What the axis ruleOfX (alpha * revenue growth + free cash flow margin) does when a firm has no trailing free cash flow margin.
 *
 * Until now the margin term just fell away and the firm was ranked by growth alone among firms that carry one, as if its margin were
 * zero. Hiding the known margins of 4,015 firms showed what that costs: 1.0 point of score on average, downwards. The rule (method verdict
 * of 2026-12-24, docs/fehlende-marge-vorher-nachher-2026-12-24.md):
 *   1. The margin of the newest fiscal year stands in where it is proven: free cash flow and revenue of the same twelve months in the
 *      same currency, not older than the age limit of the trailing margin, at most MAX_FCF_MARGIN_PCT, and with the sign that decides the track.
 *   2. Otherwise the growth rank of the firm stands in for its rank on the axis, among firms of the same industry whose margin is settled
 *      (it counts, or it is proven negative and left out on purpose). At least minN of them, first in the own track, then in both.
 *   3. Otherwise the axis is empty with a reason.
 * A stand-in is never a margin: it goes into no field, and no other firm is ranked against it. A margin that is there but fails the
 * sign guard is not a gap; nothing changes for it.
 *
 * Switched by W17_MARGIN_GAP=1 (off by default), so that the boards change on the day it is decided, not on the day this is merged.
 */
const { norm, metricVal } = require('../src/scoring/snapshot.js');
const { fcfMarginValid, q } = require('../src/scoring/engine.js');
const { dataDay } = require('./annual-pairs.js');
const { MAX_AGE_DAYS, MAX_FCF_MARGIN_PCT } = require('./fcf-ttm.js');
const { isOfficialRecord, provenCashSide, cashFlowOfOtherScope } = require('./official-record.js');

const DAY = 86400000;
/** A quarter that ends this long after the fiscal year belongs to a newer year, so the stored year is not the newest one. */
const NEWER_YEAR_DAYS = 350;

/**
 * Is the rule on?
 * @param {object} [env] Environment.
 * @returns {boolean} true only for W17_MARGIN_GAP=1.
 */
const marginGapOn = (env = process.env) => env.W17_MARGIN_GAP === '1';

const dayOf = (iso) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / DAY : NaN);

/**
 * The proven free cash flow margin of the newest fiscal year, or the reason why it cannot stand in.
 * @param {object} s Snapshot.
 * @returns {{margin:(number|null), periodEnd:(string|null), reason:(string|null)}} Margin in percent.
 */
function yearMargin(s) {
  const no = (reason) => ({ margin: null, periodEnd: null, reason });
  if (s?.meta?.fcfMarginTTMSuppressed) return no('trailing-margin-beyond-200-percent'); // a newer, contradicting figure is known
  if (cashFlowOfOtherScope(s)) return no('year-cash-flow-holds-discontinued-operations');
  // Required here, not above: the shadow module reads the axes, which this module serves.
  const { value, grund, gjEnde } = require('./fcf-stmt-shadow.js').fcfMarginStmtFY(s);
  if (value === null) return no('year-' + grund);
  const end = dayOf(gjEnde), run = dayOf(dataDay()), quarter = dayOf(s.timeseries?.revenueQEnds?.[0]);
  if (run < end) return no('year-not-ended');
  if (run - end > MAX_AGE_DAYS) return no('year-too-old'); // without a data day (tests, tools) there is no age rule, as everywhere
  if (quarter - end >= NEWER_YEAR_DAYS) return no('newer-year-without-figures');
  if (value > MAX_FCF_MARGIN_PCT) return no('year-margin-above-100-percent');
  if (!fcfMarginValid(value, norm(s, 'annualFCF'), norm(s, 'annualOCF'))) return no('year-margin-fails-the-sign-guard');
  return { margin: value, periodEnd: gjEnde, reason: null };
}

/**
 * How the free cash flow margin of a firm enters the axis.
 * @param {object} s Snapshot.
 * @returns {{kind:string, margin?:number, periodEnd?:string, reason?:string}} kind: 'counts' (trailing margin, positive), 'negative' (proven
 *   negative, left out on purpose), 'refused' (a trailing margin that contradicts the years: as before), 'year' (margin of the newest
 *   fiscal year), 'gap' (nothing proven, reason says why the year does not help).
 */
function marginState(s) {
  const margin = metricVal(s, 'fcfMarginTTM'), fcf = norm(s, 'annualFCF'), ocf = norm(s, 'annualOCF'), side = provenCashSide(s);
  if (margin !== null) return { kind: !fcfMarginValid(margin, fcf, ocf) ? 'refused' : margin >= 0 ? 'counts' : 'negative' };
  // Investments only reduce free cash flow: a negative newest operating cash flow proves it negative. Older years prove nothing. In an official
  // record that proof has to be one of the twelve months to the newest report: negative is as settled as a known negative margin, positive stays a gap.
  if (isOfficialRecord(s) ? side === 'unprofitable' : (fcf[0] ?? ocf[0] ?? 0) < 0) return { kind: 'negative' };
  const year = yearMargin(s);
  if (side && year.margin < 0) return { kind: 'gap', reason: 'year-margin-contradicts-the-twelve-months' };
  return year.margin === null ? { kind: 'gap', reason: year.reason } : { kind: 'year', margin: year.margin, periodEnd: year.periodEnd };
}

/**
 * Raw axis value and growth of one firm under the rule.
 * @param {object} s Snapshot.
 * @param {number|null} before Raw axis value without the rule (alpha * growth, plus the trailing margin where it counts).
 * @param {number|null} growth Growth part alone (alpha * growth).
 * @returns {{raw:(number|null), growth:(number|null), settled:boolean, note:(object|null)}} raw is null for a gap: nobody is ranked
 *   against a stand-in. settled: the growth may serve as reference for the gaps.
 */
function axisInput(s, before, growth) {
  if (before === null || growth === null) return { raw: before, growth: null, settled: false, note: null };
  const m = marginState(s);
  if (m.kind === 'year') return { raw: growth + m.margin, growth, settled: false, note: { standIn: 'year-margin', periodEnd: m.periodEnd } };
  if (m.kind === 'gap') return { raw: null, growth, settled: false, note: { standIn: 'growth-rank', reason: m.reason } };
  return { raw: before, growth, settled: m.kind !== 'refused', note: null };
}

/**
 * Rank of a firm without a proven margin: its growth among the settled firms.
 * @param {number} growth Growth part of the firm.
 * @param {number[]} own Growth of the settled firms of its industry and track.
 * @param {number[]} both The same over both tracks.
 * @param {number} minN Fewest firms a rank may rest on.
 * @returns {{pct:(number|null), firms:number, reference:(string|null)}} Rank 0 to 100; null when both references are too small.
 */
function growthRank(growth, own, both, minN) {
  const ref = own.length >= minN ? own : both.length >= minN ? both : null;
  return ref ? { pct: q(growth, ref), firms: ref.length, reference: ref === own ? 'track' : 'industry' } : { pct: null, firms: both.length, reference: null };
}

module.exports = { marginGapOn, yearMargin, marginState, axisInput, growthRank, NEWER_YEAR_DAYS };
