#!/usr/bin/env node
'use strict';
// Verdict on the board quarter lag watcher of this run (master decision 14.12.2026: a watcher that crashes for good
// without any red is a silent failure). The watcher step keeps continue-on-error, so the data run never stops for it;
// this check runs right after it in the scoring job and hands its verdict to the job "quartals-rueckstand-waechter",
// which turns red on its own (a red scoring job would skip druckenmiller-guard and feed-fill-waechter).
// Not ok when the step did not succeed (crash, timeout), when the report is missing or unreadable, when it is not
// today's report (the checkout always holds the report of the day before, so a crash leaves a readable old file), or
// when the watcher left something out (lagProblems), a missing SEC manifest included.
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Real target of a path that may not exist yet: the deepest existing folder is resolved (junctions, symlinks), the
 * rest appended as written.
 * @param {string} file Absolute or relative path.
 * @returns {string} Resolved path.
 */
function realTarget(file) {
  let dir = path.resolve(file);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(dir), ...rest); } catch { /* not there yet: one folder up */ }
    const up = path.dirname(dir);
    if (up === dir) return path.resolve(file);
    rest.unshift(path.basename(dir));
    dir = up;
  }
}

/**
 * Why a file set by hand (BOARD_QUARTER_LAG_OUT, GITHUB_OUTPUT) may not be written, or null when it may (Codex review
 * of 2d1c4c84, F1: a guard against this checkout alone let a path into another clone through). Allowed is only a file
 * inside a temp folder (os.tmpdir(), TEMP, TMP, RUNNER_TEMP, where GitHub keeps GITHUB_OUTPUT) and inside no git
 * checkout (no folder above it holds .git), after links are resolved.
 * @param {string} file Output path.
 * @returns {string|null} The reason it is refused, or null.
 */
function outputRefusal(file) {
  if (typeof file !== 'string' || !file.trim()) return 'is empty';
  const norm = p => (process.platform === 'win32' ? p.toLowerCase() : p);
  const target = norm(realTarget(file));
  const temps = [os.tmpdir(), process.env.TEMP, process.env.TMP, process.env.RUNNER_TEMP].filter(Boolean).map(p => norm(realTarget(p)));
  if (!temps.some(t => target.startsWith(t.endsWith(path.sep) ? t : t + path.sep))) return `lies in no temp folder (${[...new Set(temps)].join(', ')})`;
  // Codex review of 4975085 (F1): a symbolic link, also one whose target does not exist yet, is followed by the
  // write and can create a file in a checkout; realTarget cannot resolve a dangling link. Only a plain file or none.
  try {
    const own = fs.lstatSync(path.resolve(file));
    if (own.isSymbolicLink()) return 'is a symbolic link';
    if (!own.isFile()) return 'is not a regular file';
  } catch (e) { if (e.code !== 'ENOENT') return `cannot be inspected (${e.code || e.message})`; }
  // A hard link in a temp folder can be the same file as one in a checkout; resolving its path does not reveal this.
  try {
    const stat = fs.statSync(realTarget(file));
    if (stat.isFile() && stat.nlink > 1) return 'has more than one hard link';
  } catch (e) { if (e.code !== 'ENOENT') return `cannot be inspected (${e.code || e.message})`; }
  for (let dir = path.dirname(realTarget(file)); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return 'lies in the git checkout ' + dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/**
 * Everything the watcher skipped, could not read or found collapsed today (systematic pass after the Opus review of
 * ddc0846e: the verdict must not say ok while something was left out). A missing SEC manifest counts too (Codex review
 * of 2d1c4c84, F2: without it the whole US source is out for the day); only unreadable remembered report dates stay
 * warnings.
 * @param {object} report Parsed data-health/board-quarter-lag.json.
 * @returns {string[]} One short phrase per problem; empty when nothing was left out.
 */
function lagProblems(report) {
  const out = [], src = report.sources || {};
  if (!(report.boardRows > 0)) out.push('no board rows counted');
  for (const key of ['board', 'snapshots', 'sec', 'calendar', 'cn', 'tw', 'br', 'in']) if (!src[key]) out.push(key + ' not reported');
  const board = src.board || {};
  if (board.filesWithoutRows?.length) out.push('board files without rows: ' + board.filesWithoutRows.join(', '));
  if (board.rowsWithoutTicker) out.push(board.rowsWithoutTicker + ' board rows without ticker');
  if (board.rowsUnreadable) out.push(board.rowsUnreadable + ' board rows unreadable');
  if (board.collapsed) out.push(`no stored revenue quarter for any of the ${board.tickers} board tickers`);
  for (const d of board.dropped || []) out.push(`board ${d.metric} fell from ${d.reference} (${d.referenceDay}) to ${d.today}`);
  if (src.calendar?.stagedMissing) out.push('calendar of this run missing, the older checkout calendar was read');
  if (src.snapshots?.unreadable) out.push(src.snapshots.unreadable + ' snapshots unreadable');
  if (src.snapshots?.missing) out.push(src.snapshots.missing + ' snapshots missing');
  for (const key of ['sec', 'calendar', 'cn', 'tw', 'br', 'in']) {
    const x = src[key];
    if (!x) continue;
    if (!x.available) out.push(`${key} not read (${x.reason})`);
    if (x.entriesUnreadable) out.push(`${x.entriesUnreadable} ${key} entries unreadable`);
    if (x.companyFilesUnreadable) out.push(x.companyFilesUnreadable + ' SEC company files unreadable');
    if (x.companyFilesMissing) out.push(x.companyFilesMissing + ' SEC company files missing');
    for (const d of x.dropped || []) out.push(`${key} ${d.metric} fell from ${d.reference} (${d.referenceDay}) to ${d.today}`);
    if (x.collapsed) out.push(`${key} yields no ${key === 'calendar' ? 'past report date' : 'quarter'} for its ${x.boardTickers} board tickers`);
  }
  return out;
}

/**
 * Judge the watcher run of today.
 * @param {{outcome: string, file: string, runDate: string}} input Step outcome, report path and run day (YYYY-MM-DD).
 * @returns {{ok: boolean, kind: string, reason: string}} The verdict, its kind (ok; incomplete: today's report written but
 *   something left out; missing: no valid report of today) and a one-line reason.
 */
function checkLagReport({ outcome, file, runDate }) {
  if (outcome !== 'success') return { ok: false, kind: 'missing', reason: `watcher step outcome '${outcome || '<empty>'}' (crash, timeout or not run)` };
  let report;
  try { report = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return { ok: false, kind: 'missing', reason: e.code === 'ENOENT' ? 'report missing' : 'report unreadable: ' + e.message }; }
  if (!report || !Array.isArray(report.rows) || !report.sources) return { ok: false, kind: 'missing', reason: 'report has no rows or sources' };
  if (report.dataDay !== runDate) return { ok: false, kind: 'missing', reason: `report is for ${report.dataDay}, not today ${runDate}` };
  const problems = lagProblems(report);
  if (problems.length) return { ok: false, kind: 'incomplete', reason: `report of ${runDate} written, but: ${problems.join('; ')}` };
  return { ok: true, kind: 'ok', reason: `report of ${runDate} written (${report.rows.length} rows)` };
}

if (require.main === module) {
  const root = path.join(__dirname, '..');
  const verdict = checkLagReport({
    outcome: process.env.LAG_WATCHER_OUTCOME,
    file: process.env.BOARD_QUARTER_LAG_OUT || path.join(root, 'data-health', 'board-quarter-lag.json'),
    runDate: process.env.RUN_DATE_UTC || new Date().toISOString().slice(0, 10),
  });
  const reason = verdict.reason.replace(/[\r\n]+/g, ' ');
  console.log(`${verdict.ok ? '' : '::warning::'}Board quarter lag watcher verdict: ${verdict.ok ? 'ok' : 'NOT ok'}, ${reason}`);
  // F1: GITHUB_OUTPUT is appended to only where the runner keeps it; elsewhere nothing is written, the step fails and
  // the missing verdict counts as not ok in job quartals-rueckstand-waechter.
  if (process.env.GITHUB_OUTPUT) {
    const refused = outputRefusal(process.env.GITHUB_OUTPUT);
    if (refused) { console.log(`::error::GITHUB_OUTPUT ${refused}; the verdict was not written: ${process.env.GITHUB_OUTPUT}`); process.exitCode = 1; }
    else fs.appendFileSync(process.env.GITHUB_OUTPUT, `ok=${verdict.ok}\nkind=${verdict.kind}\nreason=${reason}\n`);
  }
}

module.exports = { checkLagReport, lagProblems, outputRefusal, realTarget };
