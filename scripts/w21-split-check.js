#!/usr/bin/env node
'use strict';
/**
 * W21 activation check: does ONE finished run carry the small-cap split everywhere, or nowhere?
 *
 * The switch W21_SMALLCAP_SPLIT=1 has to reach four steps (engine, findash export, Rule of 40, board history), and
 * the Rule of 40 and comparison-list steps are fail-soft, so a green workflow proves nothing (activation point 7 of
 * PR #188). This script reads the written files only. It rebuilds the expected lists from the undivided full/ boards
 * and the size class on each row, without using the writers' split code, and changes nothing.
 *
 *   node scripts/w21-split-check.js --expect on|off [--v1 <export dir>] [--history <board-history/<day> dir>]
 *
 * --history is required with --expect on. Exit 0: consistent. Exit 1: problems, one ::error:: line each.
 * Exit 2: wrong arguments or index.json not readable.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TRACKS = ['profitable', 'unprofitable'];
const BOARD_CAP = 100;
const SMALL_BELOW_USD = 2e9;
const isSmall = row => row.mcapKlasse === 'micro' || row.mcapKlasse === 'small';
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const tickers = rows => rows.map(r => r.ticker);

/** Reads one JSON file; a missing or broken file is a problem, not an exception.
 * @param {string} file Path.
 * @param {string[]} errs Problem list.
 * @param {string} label Name for the message.
 * @returns {object|null} Parsed content or null.
 */
function read(file, errs, label) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { errs.push(`${label}: not readable (${e.code || 'no valid JSON'})`); return null; }
}

/** Head, list lengths, size classes, own gapless ranks and score order of one split file.
 * @param {object} file Parsed export file.
 * @param {string} label Name for the message.
 * @param {string[][]} pairs [main key, small key] per list pair.
 * @param {string[]} errs Problem list.
 * @param {string|null} order Field the rows must fall by, or null.
 * @returns {boolean} true when every list is an array.
 */
function checkLists(file, label, pairs, errs, order) {
  const head = file.smallcapSplit;
  if (!head || typeof head !== 'object') { errs.push(`${label}: smallcapSplit missing`); return false; }
  if (head.belowUsd !== SMALL_BELOW_USD || JSON.stringify(head.classes) !== '["micro","small"]') errs.push(`${label}: smallcapSplit names another border (${head.belowUsd}, ${JSON.stringify(head.classes)})`);
  let complete = true;
  for (const [mainKey, smallKey] of pairs) {
    const seen = new Set();
    for (const [key, small] of [[mainKey, false], [smallKey, true]]) {
      const rows = file[key];
      if (!Array.isArray(rows)) { errs.push(`${label}.${key}: missing`); complete = false; continue; }
      const expected = head.rowsExpected && head.rowsExpected[key];
      if (expected !== rows.length) errs.push(`${label}.${key}: ${rows.length} rows, rowsExpected ${JSON.stringify(expected)}`);
      let rank = 0, last = Infinity;
      for (const r of rows) {
        if (seen.has(r.ticker)) errs.push(`${label}.${key}: ${r.ticker} on both lists or twice`);
        seen.add(r.ticker);
        if (isSmall(r) !== small) errs.push(`${label}.${key}: ${r.ticker} has size class ${JSON.stringify(r.mcapKlasse)}`);
        if (r.rank !== null && r.rank !== ++rank) { errs.push(`${label}.${key}: ${r.ticker} has rank ${r.rank}, expected ${rank}`); rank = r.rank; }
        if (order && Number.isFinite(r[order])) { if (r[order] > last) errs.push(`${label}.${key}: ${r.ticker} is out of ${order} order`); last = r[order]; }
      }
    }
  }
  return complete;
}

/** Problems of a run that should be split everywhere.
 * @param {string} v1 Export directory.
 * @param {string} history Vintage directory board-history/<day>.
 * @param {string[]} branches Board ids of index.json.
 * @param {object} counts index.json counts.
 * @returns {{errs: string[], stand: object}} Problems and the counted rows.
 */
function checkOn(v1, history, branches, counts) {
  const errs = [], stand = { boards: 0, mainRows: 0, smallRows: 0 };
  const cohort = [], delivered = {};
  for (const id of branches) {
    const board = read(path.join(v1, id + '.json'), errs, id), full = read(path.join(v1, 'full', id + '.json'), errs, 'full/' + id);
    const vintage = read(path.join(history, id + '.json'), errs, 'board-history/' + id);
    if (full) for (const track of TRACKS) for (const r of full[track] || []) cohort.push(r);
    if (vintage && !vintage.listen) errs.push(`board-history/${id}: listen missing`);
    if (!board || !checkLists(board, id, TRACKS.map(t => [t, t + 'Smallcap']), errs, 'score') || !full) continue;
    delivered[id] = board; stand.boards++;
    for (const track of TRACKS) {
      const mainAll = full[track].filter(r => !isSmall(r)), smallAll = full[track].filter(isSmall);
      stand.mainRows += board[track].length; stand.smallRows += board[track + 'Smallcap'].length;
      for (const [key, all, delivery] of [[track, mainAll, board.cohortDelivery], [track + 'Smallcap', smallAll, board.smallcapSplit.cohortDelivery]]) {
        if (!same(tickers(board[key]), tickers(all.slice(0, BOARD_CAP)))) errs.push(`${id}.${key}: not the first ${BOARD_CAP} of its size group in full/${id}.json`);
        const total = delivery && delivery[track] && delivery[track].total;
        if (total !== all.length) errs.push(`${id}.${key}: total ${JSON.stringify(total)}, full/ has ${all.length}`);
      }
      const n = counts[id] && counts[id][track];
      if (n !== mainAll.length + smallAll.length) errs.push(`${id}.${track}: index.json counts ${n}, full/ has ${mainAll.length + smallAll.length}`);
    }
    if (vintage && vintage.listen) checkListen(vintage.listen, board, id, errs);
  }
  const overview = read(path.join(v1, 'overview.json'), errs, 'overview');
  if (overview && checkLists(overview, 'overview', [['rows', 'rowsSmallcap']], errs, 'score')) {
    for (const [key, small] of [['rows', false], ['rowsSmallcap', true]]) {
      const rows = overview[key], shown = new Set(tickers(rows)), lowest = Math.min(...rows.map(r => r.score).filter(Number.isFinite));
      // Scores in the files are rounded, so only a strictly higher rounded score proves a missing company.
      const missed = cohort.filter(r => isSmall(r) === small && !shown.has(r.ticker) && r.score > lowest);
      if (missed.length) errs.push(`overview.${key}: ${missed.length} companies with a higher score are missing, first ${missed[0].ticker} (${missed[0].score} > ${lowest})`);
    }
  }
  if (fs.existsSync(path.join(v1, 'rule40', '_failed'))) errs.push('rule40: marked as failed (_failed)');
  const r40 = read(path.join(v1, 'rule40', 'overview.json'), errs, 'rule40/overview');
  if (r40) checkLists(r40, 'rule40/overview', [['rows', 'rowsSmallcap']], errs, 'r40');
  checkComparison(read(path.join(v1, 'vergleich', 'umsatzwachstum.json'), errs, 'vergleich/umsatzwachstum'), delivered, errs);
  const survival = read(path.join(history, 'survival.json'), errs, 'board-history/survival');
  if (survival && 'listen' in survival) errs.push('board-history/survival: carries listen, survival is not split');
  return { errs, stand };
}

/** The stored lists of one vintage must equal the exported lists, ticker and rank.
 * @param {object} listen Vintage block.
 * @param {object} board Split export board.
 * @param {string} id Board id.
 * @param {string[]} errs Problem list.
 */
function checkListen(listen, board, id, errs) {
  for (const track of TRACKS) for (const [target, key] of [['haupt', track], ['smallcap', track + 'Smallcap']]) {
    const stored = listen[target] && listen[target][track];
    if (!Array.isArray(stored) || JSON.stringify(stored) !== JSON.stringify(board[key].map(r => ({ ticker: r.ticker, rank: r.rank })))) errs.push(`board-history/${id}: listen.${target}.${track} differs from the export`);
  }
}

/** Every reference rank of the comparison list must be the rank on the named delivered list.
 * @param {object|null} feed Parsed vergleich/umsatzwachstum.json.
 * @param {Object<string, object>} delivered Split boards by id.
 * @param {string[]} errs Problem list.
 */
function checkComparison(feed, delivered, errs) {
  if (!feed) return;
  if (!feed.smallcapSplit) { errs.push('vergleich/umsatzwachstum: still refers to the undivided ranks'); return; }
  for (const b of feed.boards || []) for (const r of b.rows || []) {
    const board = delivered[b.branch];
    if (!board) continue;
    const key = r.track + (r.hyperGrowthListe === 'smallcap' ? 'Smallcap' : '');
    const hit = (board[key] || []).find(x => x.ticker === r.ticker);
    if ((hit ? hit.rank : null) !== r.hyperGrowthRang) errs.push(`vergleich/umsatzwachstum: ${b.branch}/${r.ticker} names rank ${r.hyperGrowthRang}, its list has ${hit ? hit.rank : 'no such row'}`);
  }
}

/** Problems of a run that should not be split anywhere.
 * @param {string} v1 Export directory.
 * @param {string|null} history Vintage directory or null.
 * @param {string[]} branches Board ids.
 * @returns {{errs: string[], stand: object}} Problems and the number of files read.
 */
function checkOff(v1, history, branches) {
  const errs = [];
  let files = 0;
  const none = (file, label, keys) => {
    const data = read(file, errs, label);
    if (!data) return;
    files++;
    for (const k of keys) if (k in data) errs.push(`${label}: carries ${k}`);
  };
  for (const id of branches) {
    none(path.join(v1, id + '.json'), id, ['smallcapSplit', 'profitableSmallcap', 'unprofitableSmallcap']);
    if (history) none(path.join(history, id + '.json'), 'board-history/' + id, ['listen']);
  }
  none(path.join(v1, 'overview.json'), 'overview', ['smallcapSplit', 'rowsSmallcap']);
  // Fail-soft outputs: absent is allowed here (their own steps report it), split is not.
  for (const [rel, keys] of [['rule40/overview', ['smallcapSplit', 'rowsSmallcap']], ['vergleich/umsatzwachstum', ['smallcapSplit']]]) {
    if (fs.existsSync(path.join(v1, rel + '.json'))) none(path.join(v1, rel + '.json'), rel, keys);
  }
  return { errs, stand: { files } };
}

/**
 * Runs the check on the written files of one run.
 * @param {{expect: string, v1: string, history: string|null}} opts Expected state and directories.
 * @returns {{errs: string[], stand: object}} Problems and what was counted.
 */
function run({ expect, v1, history }) {
  const index = JSON.parse(fs.readFileSync(path.join(v1, 'index.json'), 'utf8'));
  if (!Array.isArray(index.branches) || !index.branches.length) throw new Error('index.json names no boards');
  return expect === 'on' ? checkOn(v1, history, index.branches, index.counts || {}) : checkOff(v1, history, index.branches);
}

function main(argv) {
  const arg = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const expect = arg('--expect'), v1 = arg('--v1') || path.join(ROOT, 'outputs', 'findash-export', 'v1'), history = arg('--history') || null;
  if (!['on', 'off'].includes(expect) || (expect === 'on' && !history)) { console.error('usage: --expect on|off [--v1 <dir>] [--history <dir>], --history is required with on'); return 2; }
  let result;
  try { result = run({ expect, v1, history }); } catch (e) { console.error('::error::[w21 split check] ' + e.message); return 2; }
  for (const e of result.errs.slice(0, 40)) console.error('::error::[w21 split check] ' + e);
  if (result.errs.length > 40) console.error(`::error::[w21 split check] and ${result.errs.length - 40} more`);
  console.log(`[w21 split check] expected ${expect}: ${result.errs.length ? result.errs.length + ' problems' : 'consistent'} ${JSON.stringify(result.stand)}`);
  return result.errs.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { run, main };
