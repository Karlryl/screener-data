'use strict';

const { shownGrowthCheck } = require('./shown-growth-check.js');
const { revGrowthLeg, isoTag } = require('./rev-growth-basis.js');
const { periodEnds } = require('../src/scoring/snapshot.js');
const { sourceText } = require('./official-only.js');

/** German period names used by the shared export reasons. */
const GROWTH_REASON_LEG = { quarter: 'Quartal', year: 'Geschäftsjahr', yearNewerRecord: 'Geschäftsjahr' };
const value = cell => typeof cell === 'number' ? cell : cell?.value;
const day = iso => iso.split('-').reverse().join('.');
const prefix = withR40 => withR40 ? 'Umsatzwachstum und Rule of 40 werden' : 'Umsatzwachstum wird';

/** German reason for an exchange mismatch of the shown growth pair.
 * @param {object} check Mixed exchange check with both source periods.
 * @param {boolean} withR40 Whether Rule of 40 is also withheld.
 * @returns {string} The existing filter sentence, unchanged.
 */
function growthReason(check, withR40) {
  return prefix(withR40) + ' nicht gezeigt, weil das Wachstum ' +
    `nicht zu den Umsätzen der Börsenmeldung (Eastmoney) für dieselben Zeiträume passt (${GROWTH_REASON_LEG[check.basis]} bis ` +
    `${day(check.periodEnd)} gegen ${day(check.priorPeriodEnd)}, Abweichung mehr als 2 Prozentpunkte und mehr als 5 % des Wachstums laut Börsenmeldung).`;
}

/** Decide whether the shown growth contradicts the exchange or the packet's own revenue.
 * @param {object} snapshot Prepared snapshot; never modified.
 * @returns {object|null} Rule and German reasons, with and without a withheld Rule of 40.
 */
function shownGrowthHold(snapshot) {
  const check = shownGrowthCheck(snapshot);
  if (check?.status === 'mixed') return { rule: 'exchange', reason: growthReason(check, false), reasonWithR40: growthReason(check, true) };
  const leg = revGrowthLeg(snapshot), end = isoTag(leg.sourcePeriodEnd);
  if (leg.pct !== -100 || !end || !['quarter', 'year', 'yearNewerRecord'].includes(leg.basis)) return null;
  const quarter = leg.basis === 'quarter';
  const rows = quarter ? snapshot?.timeseries?.revenueQ : snapshot?.annual?.annualRev;
  const ends = quarter ? periodEnds(snapshot, 'revenueQ') : snapshot?.annual?.annualRevEnds;
  if (!Array.isArray(rows) || !Array.isArray(ends) || rows.length !== ends.length) return null;
  const indices = ends.flatMap((p, i) => isoTag(p) === end ? [i] : []);
  if (indices.length !== 1 || value(rows[indices[0]]) !== 0) return null;
  const ttm = value(snapshot?.metrics?.revenueTTM), ps = value(snapshot?.metrics?.priceSales);
  const positiveTTM = Number.isFinite(ttm) && ttm > 0;
  if (positiveTTM) {
    const qEnds = periodEnds(snapshot, 'revenueQ').map(isoTag);
    const windowEnd = [end, isoTag(snapshot?.meta?.mostRecentQuarter), ...qEnds].filter(Boolean).sort().at(-1);
    const yearBefore = p => { const d = new Date(p + 'T00:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() - 1); return d.toISOString().slice(0, 10); };
    const windowStart = yearBefore(windowEnd), zeroStart = yearBefore(end);
    const explained = (snapshot?.timeseries?.revenueQ || []).reduce((sum, cell, i) => {
      const p = qEnds[i], n = value(cell);
      return p && p > windowStart && p <= windowEnd && (quarter ? p > zeroStart && p < end : p > end)
        && Number.isFinite(n) && n > 0 ? sum + n : sum;
    }, 0);
    if (explained >= 0.98 * ttm) return null;
  } else if (Number.isFinite(ttm) || !(Number.isFinite(ps) && ps > 0)) return null;
  const tail = sourceText(` nicht gezeigt, weil der Anbieter für den verglichenen Zeitraum (${GROWTH_REASON_LEG[leg.basis]} bis ${day(end)}) einen Umsatz von null liefert, ` +
    (positiveTTM ? 'für die letzten zwölf Monate aber einen Umsatz ausweist, der sich nicht aus den übrigen Quartalen ergibt.'
      : 'aber ein positives Kurs-Umsatz-Verhältnis ausweist, das einen positiven Umsatz voraussetzt.'));
  return { rule: 'zero', reason: prefix(false) + tail, reasonWithR40: prefix(true) + tail };
}

module.exports = { shownGrowthHold, growthReason, GROWTH_REASON_LEG };
