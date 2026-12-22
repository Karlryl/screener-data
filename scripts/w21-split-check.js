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
 * --history is required with --expect on. Exit 0: consistent. Exit 1: problems, one ::error:: line each. A fail-soft
 * step without any output is a ::warning:: only: the lists are missing, not mixed, and its own step reports that. So are
 * single companies without a size class.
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
const RULE40_LARGE_ROWS = 300; // companies from 1 bn USD per group, see TOP_N_LARGE in write-rule40-export.js
const SAME_RUN_MS = 60 * 60 * 1000; // as in write-rule40-export.js; the boards are stamped up to about a minute before index.json
const NO_CLASS_MAX_SHARE = 0.05, NO_CLASS_FEW = 2; // per board and track, 0 of 8,972 companies on 19.12.2026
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

/** The size border a file states must be the agreed one.
 * @param {object} head Object with belowUsd and classes.
 * @param {string} label Name for the message.
 * @param {string[]} errs Problem list.
 */
function checkBorder(head, label, errs) {
  if (head.belowUsd !== SMALL_BELOW_USD || JSON.stringify(head.classes) !== '["micro","small"]') errs.push(`${label} names another border (${head.belowUsd}, ${JSON.stringify(head.classes)})`);
}

/** A file must be stamped within the hour of index.json, so files of two runs do not pass as one.
 * @param {{generated_at: string}} file Parsed file.
 * @param {string} label Name for the message.
 * @param {string} generatedAt Stamp of index.json.
 * @param {string[]} errs Problem list.
 */
function checkStamp(file, label, generatedAt, errs) {
  if (!(Math.abs(Date.parse(file.generated_at) - Date.parse(generatedAt)) <= SAME_RUN_MS)) errs.push(`${label}: stamped ${file.generated_at}, index.json ${generatedAt}, not the same run`);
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
  checkBorder(head, `${label}: smallcapSplit`, errs);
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
 * @returns {{errs: string[], notes: string[], stand: object}} Problems, outputs that are absent, and the counted rows.
 */
function checkOn(v1, history, { branches, counts = {}, generated_at: generatedAt }) {
  const errs = [], notes = [], stand = { boards: 0, mainRows: 0, smallRows: 0, overviewShort: 0, ohneKlasse: 0 };
  const cohort = [], delivered = {}, classes = new Map();
  for (const id of branches) {
    const board = read(path.join(v1, id + '.json'), errs, id), full = read(path.join(v1, 'full', id + '.json'), errs, 'full/' + id);
    const vintage = read(path.join(history, id + '.json'), errs, 'board-history/' + id);
    if (board) checkStamp(board, id, generatedAt, errs);
    if (full) checkStamp(full, 'full/' + id, generatedAt, errs);
    if (vintage) checkStamp({ generated_at: vintage.calibrationGeneratedAt }, 'board-history/' + id, generatedAt, errs); // the engine's stamp, so a run past midnight is fine
    if (full && !TRACKS.every(t => Array.isArray(full[t]))) { errs.push(`full/${id}: a track is missing`); continue; }
    if (full) for (const track of TRACKS) for (const r of full[track]) { cohort.push(r); classes.set(id + '|' + r.ticker, r.mcapKlasse ?? null); }
    if (vintage && !vintage.listen) errs.push(`board-history/${id}: listen missing`);
    if (!board || !checkLists(board, id, TRACKS.map(t => [t, t + 'Smallcap']), errs, 'score') || !full) continue;
    delivered[id] = board; stand.boards++;
    // Companies without a size class stay on the main list. Many of them would empty a small-cap list unnoticed, so they
    // are counted in full/, a single one is a warning, and the number the board states must be the same.
    for (const track of TRACKS) {
      const noClass = full[track].filter(r => (r.mcapKlasse ?? null) === null).length, stated = board.smallcapSplit.ohneKlasse?.[track];
      stand.ohneKlasse += noClass;
      if (stated !== noClass) errs.push(`${id}.${track}: states ${JSON.stringify(stated)} companies without a size class, full/ has ${noClass}`);
      if (noClass > full[track].length * NO_CLASS_MAX_SHARE && noClass > NO_CLASS_FEW) errs.push(`${id}.${track}: ${noClass} of ${full[track].length} companies have no size class`);
      else if (noClass) notes.push(`${id}.${track}: ${noClass} of ${full[track].length} companies have no size class and stay on the main list`);
    }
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
  if (overview) checkStamp(overview, 'overview', generatedAt, errs);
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
  const softRead = (rel, failed) => {
    const file = path.join(v1, rel + '.json');
    if (failed || !fs.existsSync(file)) { notes.push(`${rel}: ${failed ? 'marked as failed (_failed)' : 'no output'}, split not checked`); return null; }
    return read(file, errs, rel);
  };
  const r40 = softRead('rule40/overview', fs.existsSync(path.join(v1, 'rule40', '_failed')));
  if (r40 && checkLists(r40, 'rule40/overview', [['rows', 'rowsSmallcap']], errs, 'r40')) {
    if (r40.generated_at !== generatedAt) errs.push(`rule40/overview: stamped ${r40.generated_at}, index.json ${generatedAt}, not the same run`);
    // Lower bounds of the delivery rule; the exact number on both lists together is in the index.
    const head = r40.smallcapSplit;
    for (const [key, total, least] of [['rows', head.rowsTotal, Math.min(RULE40_LARGE_ROWS, head.rowsTotal - head.ohneKlasse)], ['rowsSmallcap', head.rowsSmallcapTotal, Math.min(BOARD_CAP, head.rowsSmallcapTotal)]]) {
      if (!(r40[key].length >= least)) errs.push(`rule40/overview.${key}: ${r40[key].length} rows of a total of ${total}, at least ${least} expected`);
    }
    const r40Index = read(path.join(v1, 'rule40', 'index.json'), errs, 'rule40/index');
    if (r40Index) {
      const { exported, above40 } = r40Index.rule40?.counts || {}, totals = head.rowsTotal + head.rowsSmallcapTotal, both = r40.rows.length + r40.rowsSmallcap.length;
      if (r40Index.generated_at !== generatedAt) errs.push(`rule40/index: stamped ${r40Index.generated_at}, index.json ${generatedAt}, not the same run`);
      if (exported !== both) errs.push(`rule40: ${both} rows on both lists, rule40/index.json counts ${JSON.stringify(exported)} exported`);
      if (above40 !== totals) errs.push(`rule40: totals of both lists ${totals}, rule40/index.json counts ${JSON.stringify(above40)} above the limit`);
    }
    for (const r of [...r40.rows, ...r40.rowsSmallcap]) {
      const known = classes.get(r.formulaId + '|' + r.ticker);
      if (known !== undefined && known !== (r.mcapKlasse ?? null)) errs.push(`rule40/overview: ${r.ticker} has size class ${JSON.stringify(r.mcapKlasse)}, full/ says ${JSON.stringify(known)}`);
    }
  }
  checkComparison(softRead('vergleich/umsatzwachstum'), { delivered, classes, branches, generatedAt }, errs);
  const survival = read(path.join(history, 'survival.json'), errs, 'board-history/survival');
  if (survival && 'listen' in survival) errs.push('board-history/survival: carries listen, survival is not split');
  return { errs, notes, stand };
}

/** The stored lists of one vintage must equal the exported lists, ticker and rank.
 * @param {object} listen Vintage block.
 * @param {object} board Split export board.
 * @param {string} id Board id.
 * @param {string[]} errs Problem list.
 */
function checkListen(listen, board, id, errs) {
  checkBorder(listen, `board-history/${id}: listen`, errs);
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
  checkBorder(feed.smallcapSplit, `${label}: smallcapSplit`, errs);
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
 * @returns {{errs: string[], notes: string[], stand: object}} Problems and the number of files read.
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
  return { errs, notes: [], stand: { files } };
}

/**
 * Runs the check on the written files of one run.
 * @param {{expect: string, v1: string, history: string|null}} opts Expected state and directories.
 * @returns {{errs: string[], notes: string[], stand: object}} Problems, notes and what was counted.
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
  for (const n of result.notes) console.log('::warning::[w21 split check] ' + n);
  if (!history) console.log('[w21 split check] no --history given: board-history was NOT checked');
  console.log(`[w21 split check] expected ${expect}: ${result.errs.length ? result.errs.length + ' problems' : 'consistent'} ${JSON.stringify(result.stand)}`);
  return result.errs.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { run, main };
