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
const OVERVIEW_ROWS = 200; // engine topN (100) times 2, see docs/findash-export-v1.md
const OVERVIEW_SHORT_MAX = 5; // the export's size guard drops rows after the cap, so a right list can be a little short
const COMPARISON_ROWS = 20, COMPARISON_MIN_POOL = 40; // see write-umsatz-vergleich-export.js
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
      const total = head.cohortDelivery ? null : head[key === mainKey ? 'rowsTotal' : 'rowsSmallcapTotal'];
      if (total !== null && (!Number.isInteger(total) || total < rows.length || (total > 0 && !rows.length))) errs.push(`${label}.${key}: ${rows.length} rows of a total of ${JSON.stringify(total)}`);
      let rank = 0, last = Infinity;
      for (const r of rows) {
        if (seen.has(r.ticker)) errs.push(`${label}.${key}: ${r.ticker} on both lists or twice`);
        seen.add(r.ticker);
        if (isSmall(r) !== small) errs.push(`${label}.${key}: ${r.ticker} has size class ${JSON.stringify(r.mcapKlasse)}`);
        if (r.rank !== null && r.rank !== ++rank) { errs.push(`${label}.${key}: ${r.ticker} has rank ${r.rank}, expected ${rank}`); rank = r.rank; }
        if ((r.rank === null) !== Boolean(r.rankGrund)) errs.push(`${label}.${key}: ${r.ticker} has rank ${r.rank} and rankGrund ${JSON.stringify(r.rankGrund ?? null)}`);
        if (order && Number.isFinite(r[order])) { if (r[order] > last) errs.push(`${label}.${key}: ${r.ticker} is out of ${order} order`); last = r[order]; }
      }
    }
  }
  return complete;
}

/** Problems of a run that should be split everywhere.
 * @param {string} v1 Export directory.
 * @param {string} history Vintage directory board-history/<day>.
 * @param {{branches: string[], counts: object, generated_at: string}} index Parsed index.json.
 * @returns {{errs: string[], stand: object}} Problems and the counted rows.
 */
function checkOn(v1, history, { branches, counts = {}, generated_at: generatedAt }) {
  const errs = [], stand = { boards: 0, mainRows: 0, smallRows: 0, overviewShort: 0 };
  const cohort = [], delivered = {}, classes = new Map();
  for (const id of branches) {
    const board = read(path.join(v1, id + '.json'), errs, id), full = read(path.join(v1, 'full', id + '.json'), errs, 'full/' + id);
    const vintage = read(path.join(history, id + '.json'), errs, 'board-history/' + id);
    if (full && !TRACKS.every(t => Array.isArray(full[t]))) { errs.push(`full/${id}: a track is missing`); continue; }
    if (full) for (const track of TRACKS) for (const r of full[track]) { cohort.push(r); classes.set(id + '|' + r.ticker, r.mcapKlasse ?? null); }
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
      const all = cohort.filter(r => isSmall(r) === small), total = overview.smallcapSplit[small ? 'rowsSmallcapTotal' : 'rowsTotal'];
      if (total !== all.length) errs.push(`overview.${key}: total ${JSON.stringify(total)}, the full/ boards have ${all.length}`);
      const short = Math.min(OVERVIEW_ROWS, all.length) - overview[key].length;
      if (short < 0 || short > OVERVIEW_SHORT_MAX) errs.push(`overview.${key}: ${overview[key].length} rows, ${Math.min(OVERVIEW_ROWS, all.length)} expected`);
      else stand.overviewShort += short;
      const rows = overview[key], shown = new Set(tickers(rows)), lowest = Math.min(...rows.map(r => r.score).filter(Number.isFinite));
      // Scores in the files are rounded, so only a strictly higher rounded score proves a missing company.
      const missed = all.filter(r => !shown.has(r.ticker) && r.score > lowest);
      if (missed.length) errs.push(`overview.${key}: ${missed.length} companies with a higher score are missing, first ${missed[0].ticker} (${missed[0].score} > ${lowest})`);
    }
  }
  if (fs.existsSync(path.join(v1, 'rule40', '_failed'))) errs.push('rule40: marked as failed (_failed)');
  const r40 = read(path.join(v1, 'rule40', 'overview.json'), errs, 'rule40/overview');
  if (r40 && checkLists(r40, 'rule40/overview', [['rows', 'rowsSmallcap']], errs, 'r40')) {
    if (r40.generated_at !== generatedAt) errs.push(`rule40/overview: stamped ${r40.generated_at}, index.json ${generatedAt}, not the same run`);
    // Each list holds at least its best 100 (or all of them); the exact number on both lists together is in the index.
    for (const [key, total] of [['rows', r40.smallcapSplit.rowsTotal], ['rowsSmallcap', r40.smallcapSplit.rowsSmallcapTotal]]) {
      if (r40[key].length < Math.min(BOARD_CAP, total)) errs.push(`rule40/overview.${key}: ${r40[key].length} rows of a total of ${total}, at least ${Math.min(BOARD_CAP, total)} expected`);
    }
    const r40Index = read(path.join(v1, 'rule40', 'index.json'), errs, 'rule40/index');
    if (r40Index) {
      const exported = r40Index.rule40?.counts?.exported, both = r40.rows.length + r40.rowsSmallcap.length;
      if (r40Index.generated_at !== generatedAt) errs.push(`rule40/index: stamped ${r40Index.generated_at}, index.json ${generatedAt}, not the same run`);
      if (exported !== both) errs.push(`rule40: ${both} rows on both lists, rule40/index.json counts ${JSON.stringify(exported)} exported`);
    }
    for (const r of [...r40.rows, ...r40.rowsSmallcap]) {
      const known = classes.get(r.formulaId + '|' + r.ticker);
      if (known !== undefined && known !== (r.mcapKlasse ?? null)) errs.push(`rule40/overview: ${r.ticker} has size class ${JSON.stringify(r.mcapKlasse)}, full/ says ${JSON.stringify(known)}`);
    }
  }
  checkComparison(read(path.join(v1, 'vergleich', 'umsatzwachstum.json'), errs, 'vergleich/umsatzwachstum'), { delivered, classes, branches, generatedAt }, errs);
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

/** The comparison list belongs to this run, covers every board, and names for each company its own list, the delivered
 * rank there and the right reason when there is none.
 * @param {object|null} feed Parsed vergleich/umsatzwachstum.json.
 * @param {{delivered: Object<string, object>, classes: Map<string, string|null>, branches: string[], generatedAt: string}} run Split boards, size classes of full/, board ids and stamp of index.json.
 * @param {string[]} errs Problem list.
 */
function checkComparison(feed, { delivered, classes, branches, generatedAt }, errs) {
  const label = 'vergleich/umsatzwachstum';
  if (!feed) return;
  if (!feed.smallcapSplit) { errs.push(`${label}: still refers to the undivided ranks`); return; }
  if (feed.exportGeneratedAt !== generatedAt) errs.push(`${label}: built from export ${feed.exportGeneratedAt}, index.json ${generatedAt}, not the same run`);
  if (!same((feed.boards || []).map(b => b.branch).sort(), [...branches].sort())) errs.push(`${label}: does not cover every board once`);
  for (const b of feed.boards || []) {
    const n = (b.rows || []).length, want = b.poolZeilen >= COMPARISON_MIN_POOL ? COMPARISON_ROWS : 0;
    if (n !== want || !Number.isInteger(b.poolZeilen)) errs.push(`${label}: ${b.branch} has ${n} rows, ${want} expected from a pool of ${b.poolZeilen}`);
  }
  for (const b of feed.boards || []) for (const r of b.rows || []) {
    const board = delivered[b.branch], klasse = classes.get(b.branch + '|' + r.ticker);
    if (!board) continue;
    const small = isSmall({ mcapKlasse: klasse }), hit = board[r.track + (small ? 'Smallcap' : '')]?.find(x => x.ticker === r.ticker);
    const want = [small ? 'smallcap' : 'haupt', hit ? hit.rank : null, !hit ? 'nicht-ausgeliefert' : hit.rank === null ? 'ohne-rang' : null];
    const got = [r.hyperGrowthListe, r.hyperGrowthRang, r.hyperGrowthRangGrund];
    if (klasse === undefined || !same(want, got)) errs.push(`${label}: ${b.branch}/${r.ticker} says ${JSON.stringify(got)}, ${klasse === undefined ? 'not in full/' : 'expected ' + JSON.stringify(want)}`);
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
  return expect === 'on' ? checkOn(v1, history, index) : checkOff(v1, history, index.branches);
}

function main(argv) {
  const arg = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const expect = arg('--expect'), v1 = arg('--v1') || path.join(ROOT, 'outputs', 'findash-export', 'v1'), history = arg('--history') || null;
  if (!['on', 'off'].includes(expect) || (expect === 'on' && !history)) { console.error('usage: --expect on|off [--v1 <dir>] [--history <dir>], --history is required with on'); return 2; }
  let result;
  try { result = run({ expect, v1, history }); } catch (e) { console.error('::error::[w21 split check] ' + e.message); return 2; }
  for (const e of result.errs.slice(0, 40)) console.error('::error::[w21 split check] ' + e);
  if (result.errs.length > 40) console.error(`::error::[w21 split check] and ${result.errs.length - 40} more`);
  if (!history) console.log('[w21 split check] no --history given: board-history was NOT checked');
  console.log(`[w21 split check] expected ${expect}: ${result.errs.length ? result.errs.length + ' problems' : 'consistent'} ${JSON.stringify(result.stand)}`);
  return result.errs.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { run, main };
