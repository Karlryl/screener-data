'use strict';
/**
 * W21 (draft, owner request 19.11.2026): the main boards ranked without small caps, the small caps as
 * their own list per board with their own ranks. Same rows, same scores, same normalization cohorts;
 * only the lists are split. OFF by default: without W21_SMALLCAP_SPLIT=1 nothing changes anywhere.
 *
 * "Small cap" = the absolute size class micro or small (src/scoring/score.js MCAP_KLASSEN_USD: below
 * 2 bn USD, half-open, so exactly 2.0 bn is mid). A row without a size class (no proven USD market cap)
 * stays on the main list: a missing market cap is never treated as 0 or as small (T2).
 *
 * ponytail: no hysteresis at the 2 bn border. About 20 of 465 top-20 slots sat at 1.8-2.0 bn on
 * 05.12.2026 and can switch lists from one day to the next on price or FX moves. A band (e.g. stay in
 * the current list until 1.8 / 2.2 bn) needs the previous day's list membership as an input; add it
 * if the switching shows up as a real problem once the switch runs.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { MCAP_KLASSEN_USD } = require('../src/scoring/score.js');

const SMALL_KLASSEN = Object.freeze(['micro', 'small']);

/**
 * The switch. Only the exact value 1 turns the split on.
 * @param {object} [env] Process environment.
 * @returns {boolean} true only for W21_SMALLCAP_SPLIT=1.
 */
function smallcapSplitOn(env = process.env) {
  return env.W21_SMALLCAP_SPLIT === '1';
}

/**
 * Small cap or not; null and unknown classes are not small.
 * @param {string|null|undefined} klasse Size class.
 * @returns {boolean} true for micro and small only.
 */
function istSmallcap(klasse) {
  return SMALL_KLASSEN.includes(klasse);
}

/**
 * Splits a score-ordered list into the main list and the small-cap list, keeping the order in both.
 * Every row lands in exactly one list.
 * @param {object[]} rows Score-ordered rows.
 * @param {(row: object) => (string|null)} klasseOf Size class of a row as the export will show it.
 * @returns {{main: object[], small: object[]}} The two lists.
 */
function teileNachGroesse(rows, klasseOf) {
  const main = [], small = [];
  for (const row of rows) (istSmallcap(klasseOf(row)) ? small : main).push(row);
  return { main, small };
}

/**
 * Header that says what the split did, carried by every split file.
 * @param {object} [extra] Additional header fields (counts, delivery).
 * @returns {object} { classes, belowUsd, ...extra }.
 */
function splitKopf(extra = {}) {
  return { classes: SMALL_KLASSEN.slice(), belowUsd: MCAP_KLASSEN_USD.small, ...extra };
}

/**
 * Binds w21/overview-full.json to overview.json of the same engine run: the sha256 of the exact bytes of
 * overview.json as written. A full overview from an earlier run carries another hash and is refused, also
 * when the tickers are the same and only values (or rows behind the cap) changed (Codex review 13.12.2026).
 * @param {Buffer} overviewBytes Raw bytes of overview.json.
 * @returns {string} Hex sha256.
 */
function overviewBinding(overviewBytes) {
  return crypto.createHash('sha256').update(overviewBytes).digest('hex');
}

/**
 * The engine's one write path for the HyperGrowth overview (run-screener.js). Every run first removes
 * w21/overview-full.json, whatever the switch says, then writes overview.json, then (switch on only) the
 * full overview bound to those bytes. So a full overview can only come from the run that wrote
 * overview.json: a run with the switch off leaves none (the export then stops), and a run whose first
 * rows did not change still replaces the rows behind the cap (Codex review 13.12.2026, round 2).
 * With the switch off the published file overview.json is written exactly as before.
 * @param {string} outDir outputs/hypergrowth.
 * @param {object[]} overview Capped overview rows.
 * @param {object[]|undefined} overviewFull Uncapped rows, only with the switch on.
 * @param {(file: string, data: any, opts?: object) => void} writeJsonAtomic lib/atomic-write.js writer.
 */
function writeOverviewFiles(outDir, overview, overviewFull, writeJsonAtomic) {
  fs.rmSync(path.join(outDir, 'w21', 'overview-full.json'), { force: true });
  writeJsonAtomic(path.join(outDir, 'overview.json'), overview);
  if (!overviewFull) return;
  fs.mkdirSync(path.join(outDir, 'w21'), { recursive: true });
  const overviewSha256 = overviewBinding(fs.readFileSync(path.join(outDir, 'overview.json')));
  writeJsonAtomic(path.join(outDir, 'w21', 'overview-full.json'), { overviewSha256, rows: overviewFull }, { indent: 0 });
}

module.exports = { SMALL_KLASSEN, smallcapSplitOn, istSmallcap, teileNachGroesse, splitKopf, overviewBinding, writeOverviewFiles };
