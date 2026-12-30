'use strict';
/**
 * lib/scope-detect.js: finds firms whose trailing revenue may mix two bases (28.12.2026). Only scripts/refuted-figures-report.js uses
 * it, a person starts that by hand, and no program that writes a figure loads this file (tests/refuted-figures-20261228.test.js follows every require).
 * An automatic rule that emptied figures was refused in review: an amended annual report, a missing balance-sheet tag or a second small sale each
 * misled it. So a person reads the filing and adds a row to configs/refuted-figures.json; docs/refuted-figures.md says when and how.
 *
 * Candidate: the months of last year are printed again more than GAP_TOL apart from what stood in the reports when the fiscal year was first filed.
 */
const { durationFacts, flowTtm } = require('./fcf-ttm.js');
const GAP_TOL = 0.01; // less is rounding or a small correction
const HELD = ['AssetsOfDisposalGroupIncludingDiscontinuedOperation', 'AssetsOfDisposalGroupIncludingDiscontinuedOperationCurrent',
  'DisposalGroupIncludingDiscontinuedOperationAssetsNoncurrent'];

const raw = (facts, c) => {
  const a = facts[c] && facts[c].units && facts[c].units.USD;
  return Array.isArray(a) ? a.filter((f) => f && f.end && typeof f.val === 'number' && /^10-(K|Q|KT)(\/A)?$/.test(String(f.form || ''))) : [];
};
const byFiled = (a, b) => String(a.filed).localeCompare(String(b.filed));

/** Assets of businesses for sale as last printed for one day; null when no report tags them (unknown, not zero). */
function heldAssets(facts, end) {
  const v = HELD.map((c) => { const a = raw(facts, c).filter((f) => f.end === end).sort(byFiled); return a.length ? a[a.length - 1].val : null; });
  return v.every((x) => x === null) ? null : Math.max(v[0] || 0, (v[1] || 0) + (v[2] || 0));
}

/**
 * The hint for one firm: how far last year's months were moved after the fiscal year was filed.
 * @param {object} companyfacts parsed companyfacts document.
 * @param {{end:string, concepts:{revenue:string}}} entry result of secTtmFromFacts on it.
 * @returns {{yearEnd:string, year:number, yearRest:number, gap:number, share:number, heldAtYearEnd:number|null, heldNow:number|null}|null} null: one basis, or no sum.
 */
function scopeOf(companyfacts, entry) {
  const facts = companyfacts.facts['us-gaap'], c = entry.concepts.revenue, t = flowTtm(durationFacts(companyfacts.facts, c), entry.end);
  if (!t || !t.year || !t.prior) return null;
  const yearFirst = raw(facts, c).filter((f) => f.start === t.year.start && f.end === t.year.end).sort(byFiled)[0]; // an amendment does not move the date
  const old = raw(facts, c).filter((f) => f.start === t.prior.start && f.end === t.prior.end && f.filed <= yearFirst.filed).sort(byFiled).pop();
  if (!old || !(Math.abs(old.val - t.prior.val) > GAP_TOL * Math.abs(old.val))) return null;
  // What the year leaves for its last months, against an average earlier month: near 1 the year holds the business, far below it was left out already.
  const span = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000, rest = (t.year.val - old.val) / span(old.end, t.year.end) / (old.val / span(old.start, old.end));
  return { yearEnd: t.year.end, year: t.year.val, yearRest: Math.round(rest * 100) / 100, gap: old.val - t.prior.val, share: (old.val - t.prior.val) / old.val,
    heldAtYearEnd: heldAssets(facts, t.year.end), heldNow: heldAssets(facts, entry.end) };
}

/**
 * Firms with a hint for a period that no person has judged: neither a row nor a note (`looked`) of the table covers firm and period.
 * @param {object} byCik firms read by the report, by CIK, each with its `scope` (null: one basis).
 * @param {{rows:object[], looked?:object[]}} table configs/refuted-figures.json.
 * @returns {Array<{ticker:string, cik:string, end:string, revenue:number, margin:number, scope:object}>}
 */
function candidates(byCik, table) {
  const done = table.rows.concat(table.looked || []);
  return Object.entries(byCik).filter(([cik, e]) => e && e.ok && e.scope && !done.some((r) => r.cik === cik && (r.end === e.end || (r.yearLeg && e.end > r.end && e.end < r.yearLeg.until))))
    .map(([cik, e]) => ({ ticker: (e.tickers || [])[0], cik, end: e.end, revenue: e.revenue, margin: e.margin, scope: e.scope }));
}

module.exports = { scopeOf, candidates, GAP_TOL };
