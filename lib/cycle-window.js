'use strict';
/**
 * lib/cycle-window.js: how many fiscal years the cycle deduction looks back in a run on official figures (W17).
 *
 * Seven for every firm (method decision of 2026-12-28, point 5). The store keeps up to seventeen, so that a local run can measure the longer window on the
 * same records: W17_MEASURE_CYCLE_YEARS=17 node src/scoring/run-screener.js. The daily run refuses the option, and no row that was
 * calculated with it gets into the export or a history (scripts/write-findash-export.js, scripts/official-export-check.js,
 * scripts/write-board-history.js, scripts/write-newcomer-log.js).
 */
const CYCLE_YEARS = 7;
const STORED_YEARS = 17;
const OPTION = 'W17_MEASURE_CYCLE_YEARS';

/**
 * Fiscal years the cycle deduction reads.
 * @param {object} [env] Environment; the process's own by default.
 * @returns {number} CYCLE_YEARS, or the number of a local measuring run. Throws on GitHub and for a number out of range.
 */
function cycleYears(env = process.env) {
  const asked = env[OPTION];
  if (asked === undefined || asked === '') return CYCLE_YEARS;
  if (env.GITHUB_ACTIONS || env.CI) throw new Error(`[cycle-window] ${OPTION} is for a local measurement only, never for a run that publishes`);
  if (!/^\d{1,2}$/.test(asked) || Number(asked) < CYCLE_YEARS || Number(asked) > STORED_YEARS) throw new Error(`[cycle-window] ${OPTION}=${asked}: ${CYCLE_YEARS} to ${STORED_YEARS} are possible`);
  return Number(asked);
}

/**
 * Refuses to publish what a measuring run calculated: the option itself, and any row such a run wrote. Every one of them carries the mark, because
 * the learned threshold moves the firms with a short history too.
 * @param {object} [row] Board row. @param {object} [env] Environment; the process's own by default. @returns {void}
 */
function refuseMeasured(row, env = process.env) {
  if (env[OPTION]) throw new Error(`[cycle-window] ${OPTION} is set: a measuring run is not published`);
  if (row && 'measuredCycleYears' in row) throw new Error(`[cycle-window] ${row.ticker || '?'} was calculated over ${row.measuredCycleYears} fiscal years: a measuring run is not published`);
}

/**
 * The same for a whole board file, before a program that keeps a history writes anything.
 * @param {object|object[]} [board] Rows, or lists of rows by name. @returns {void}
 */
function refuseMeasuredBoard(board) {
  for (const r of Object.values(board || {}).flat()) if (r && typeof r === 'object') refuseMeasured(r);
}

module.exports = { cycleYears, refuseMeasured, refuseMeasuredBoard, CYCLE_YEARS, STORED_YEARS, OPTION };
