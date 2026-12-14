#!/usr/bin/env node
'use strict';
// Verdict on the board quarter lag watcher of this run (master decision 14.12.2026: a watcher that crashes for good
// without any red is a silent failure). The watcher step keeps continue-on-error, so the data run never stops for it;
// this check runs right after it in the scoring job and hands its verdict to the job "quartals-rueckstand-waechter",
// which turns red on its own (a red scoring job would skip druckenmiller-guard and feed-fill-waechter).
// Not ok when the step did not succeed (crash, timeout), when the report is missing or unreadable, or when it is not
// today's report: the checkout always holds the report of the day before, so a crash leaves a readable old file.
const fs = require('fs');
const path = require('path');

/**
 * Judge the watcher run of today.
 * @param {{outcome: string, file: string, runDate: string}} input Step outcome, report path and run day (YYYY-MM-DD).
 * @returns {{ok: boolean, reason: string}} The verdict and a one-line reason.
 */
function checkLagReport({ outcome, file, runDate }) {
  if (outcome !== 'success') return { ok: false, reason: `watcher step outcome '${outcome || '<empty>'}' (crash, timeout or not run)` };
  let report;
  try { report = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return { ok: false, reason: e.code === 'ENOENT' ? 'report missing' : 'report unreadable: ' + e.message }; }
  if (!report || !Array.isArray(report.rows) || !report.sources) return { ok: false, reason: 'report has no rows or sources' };
  if (report.dataDay !== runDate) return { ok: false, reason: `report is for ${report.dataDay}, not today ${runDate}` };
  return { ok: true, reason: `report of ${runDate} written (${report.rows.length} rows)` };
}

if (require.main === module) {
  const root = path.join(__dirname, '..');
  const verdict = checkLagReport({
    outcome: process.env.LAG_WATCHER_OUTCOME,
    file: process.env.BOARD_QUARTER_LAG_OUT || path.join(root, 'data-health', 'board-quarter-lag.json'),
    runDate: process.env.RUN_DATE_UTC || new Date().toISOString().slice(0, 10),
  });
  const reason = verdict.reason.replace(/[\r\n]+/g, ' ');
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `ok=${verdict.ok}\nreason=${reason}\n`);
  console.log(`${verdict.ok ? '' : '::warning::'}Board quarter lag watcher verdict: ${verdict.ok ? 'ok' : 'NOT ok'}, ${reason}`);
}

module.exports = { checkLagReport };
