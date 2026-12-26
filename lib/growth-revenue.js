'use strict';
/**
 * lib/growth-revenue.js: the revenue that growth is measured on (W17 step s4d).
 *
 * Oil and gas producers: growth, its acceleration and the growth part of rule-of-X compare revenue before price hedges; everything else keeps
 * the reported revenue. Only lib/official-snapshot.js writes `growthRevenue`, so a record of today's source is returned unchanged.
 */
const views = new WeakMap();

/** Shown where the reported revenue would have given a growth rate and the hedging row is not proven. */
const HEDGING_NOT_PROVEN = 'Das Ergebnis der Preisabsicherung ist im Umsatz oder im Vorjahresumsatz nicht getrennt belegt.';

/**
 * The record as growth has to read it.
 * @param {?object} s Snapshot.
 * @returns {?object} The snapshot itself, or a copy whose two revenue series stand before price hedges. The input is never changed.
 */
function growthView(s) {
  const own = s?.growthRevenue;
  if (!own) return s;
  if (!views.has(s)) {
    for (const [box, field] of [['annual', 'annualRev'], ['timeseries', 'revenueQ']]) {
      if (!Array.isArray(own[field]) || own[field].length !== s[box]?.[field]?.length) throw new Error(`growth-revenue: ${s.meta?.ticker || '?'} ${field} does not stand beside the reported series`);
    }
    // The comparison of the newest report goes along before hedging too, or not at all.
    const { growthRevenue, growthComparison: { beforeHedging, ...printed } = {}, ...rest } = s;
    views.set(s, { ...rest, ...(Number.isFinite(beforeHedging) && { growthComparison: { ...printed, value: beforeHedging } }), annual: { ...s.annual, annualRev: own.annualRev }, timeseries: { ...s.timeseries, revenueQ: own.revenueQ } });
  }
  return views.get(s);
}

module.exports = { growthView, HEDGING_NOT_PROVEN };
