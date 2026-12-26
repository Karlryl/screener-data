'use strict';
// Period ends of timeseries.netIncomeQ. New pulls store netIncomeQEnds from the same source row as the value. Older
// snapshots have no such list; their net income was read by position against revenueQEnds. That position is only used
// where the stored record proves it, otherwise the quarter of a value is unknown (never a guessed date).

const amount = cell => (cell && typeof cell === 'object' ? cell.value : cell);

/** Dates of the quarterly net income cells: own ends first, revenue ends only when the assignment is proven.
 * Proven = one net income cell per revenue quarter; older cells beyond the last revenue quarter are empty (the pull
 * trims a trailing row without revenue, gross profit and operating income, but not its net income cell); and every
 * period end stored for the net income cells equals the revenue end at the same position.
 * @param {?object} ts Quarterly block (netIncomeQ, optional netIncomeQEnds, revenueQ, revenueQEnds).
 * @param {?object[]} [periods] Stored meta.statementPeriods.netIncomeQ, if any.
 * @returns {{ends: Array<?string>, basis: 'own'|'revenue'|'undated'}} One end per net income cell (null = unknown). */
function netIncomeEnds(ts, periods) {
  const values = Array.isArray(ts?.netIncomeQ) ? ts.netIncomeQ : [];
  const undated = { ends: values.map(() => null), basis: 'undated' };
  const own = ts?.netIncomeQEnds;
  // An own list of another length dates nothing; it must not fall back to the revenue ends either.
  if (Array.isArray(own)) return own.length === values.length ? { ends: own.slice(), basis: 'own' } : undated;
  const axis = ts?.revenueQEnds, n = Array.isArray(axis) ? axis.length : 0;
  if (!n || !Array.isArray(ts.revenueQ) || ts.revenueQ.length !== n || values.length < n
    || values.slice(n).some(cell => amount(cell) != null)) return undated;
  if (Array.isArray(periods) && periods.length
    && (periods.length !== values.length || periods.some((p, i) => p?.end != null && p.end !== axis[i]))) return undated;
  return { ends: values.map((_, i) => axis[i] ?? null), basis: 'revenue' };
}

module.exports = { netIncomeEnds };
