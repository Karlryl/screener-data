#!/usr/bin/env node
'use strict';
// Verdict on the board quarter lag watcher of this run (master decision 14.12.2026: a watcher that crashes for good
// without any red is a silent failure). The watcher step keeps continue-on-error, so the data run never stops for it;
// this check runs right after it in the scoring job and hands its verdict to the job "quartals-rueckstand-waechter",
// which turns red on its own (a red scoring job would skip druckenmiller-guard and feed-fill-waechter).
// Not ok when the step did not succeed (crash, timeout), when the report is missing or unreadable, when it is not
// today's report (the checkout always holds the report of the day before, so a crash leaves a readable old file), or
// when the watcher left something out (lagProblems).
const fs = require('fs');
const path = require('path');

/**
 * Everything the watcher skipped, could not read or found collapsed today (systematic pass after the Opus review of
 * ddc0846e: the verdict must not say ok while something was left out). Only a missing SEC manifest (first run or
 * cache miss) and unreadable remembered report dates stay warnings.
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
    if (!x.available && !(key === 'sec' && x.reason === 'manifest-missing')) out.push(`${key} not read (${x.reason})`);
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
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `ok=${verdict.ok}\nkind=${verdict.kind}\nreason=${reason}\n`);
  console.log(`${verdict.ok ? '' : '::warning::'}Board quarter lag watcher verdict: ${verdict.ok ? 'ok' : 'NOT ok'}, ${reason}`);
}

module.exports = { checkLagReport, lagProblems };
