'use strict';
/**
 * Starts daily-pull.yml once per trading day, early, when GitHub's schedule is late.
 * Called by .github/workflows/daily-starter.yml; the reasons for the window stand there.
 *
 * Exit 0: started, or nothing to do (reason in the log). Exit 1: runs unreadable, dispatch failed, or the
 * started run never appeared. An unreadable list never counts as "no run yet".
 */
const { execFileSync } = require('node:child_process');

const WORKFLOW = 'daily-pull.yml';
const EARLIEST = 2 * 60 + 17; // minutes UTC: the planned time of daily-pull.yml
const LATEST = 5 * 60 + 15;   // a run takes about 1 h 50. Since October daily-pull's own schedule arrived from 06:56 UTC on, except twice when it was almost a day late (03.12., 04.12.)

/**
 * @param {Date} now
 * @param {{createdAt: string, headBranch: string}[]} runs latest runs of daily-pull.yml, any event and any result
 * @returns {{start: boolean, reason: string}}
 */
function decide(now, runs) {
  if (!Array.isArray(runs) || runs.length === 0) throw new Error('list of daily-pull runs is empty or unreadable');
  for (const r of runs) if (!r || Number.isNaN(Date.parse(r.createdAt)) || typeof r.headBranch !== 'string') throw new Error('run without createdAt or headBranch');
  const weekday = now.getUTCDay();
  if (weekday < 2 || weekday > 6) return { start: false, reason: 'no trading day to compute (Tuesday to Saturday, UTC)' };
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (minutes < EARLIEST) return { start: false, reason: 'before 02:17 UTC' };
  if (minutes > LATEST) return { start: false, reason: 'after 05:15 UTC, left to the schedule of daily-pull.yml' };
  const main = runs.filter((r) => r.headBranch === 'main');
  const day = now.toISOString().slice(0, 10);
  if (main.some((r) => new Date(r.createdAt).toISOString().slice(0, 10) === day)) return { start: false, reason: `a run of ${day} exists already` };
  if (main.some((r) => r.status !== 'completed')) return { start: false, reason: 'an earlier run is still going' };
  return { start: true, reason: `no run of ${day} yet` };
}

/** @returns {object[]} the latest 30 runs of daily-pull.yml */
function listRuns(gh) {
  return JSON.parse(gh(['run', 'list', '--workflow', WORKFLOW, '--limit', '30', '--json', 'databaseId,createdAt,headBranch,status']));
}

/** Decides, starts, and waits until the new run is visible, so that the next starter sees it. */
async function main({ gh, clock = () => new Date(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log }) {
  const before = listRuns(gh);
  const { start, reason } = decide(clock(), before);
  if (!start) { log(`Nothing to do: ${reason}.`); return false; }
  log(`Starting ${WORKFLOW}: ${reason}.`);
  gh(['workflow', 'run', WORKFLOW, '--ref', 'main']);
  const known = new Set(before.map((r) => r.databaseId));
  for (let i = 0; i < 12; i++) {
    await sleep(10000);
    const fresh = listRuns(gh).find((r) => r.headBranch === 'main' && !known.has(r.databaseId));
    if (fresh) { log(`Started: run ${fresh.databaseId}.`); return true; }
  }
  throw new Error('dispatch accepted, but no new run appeared within 2 minutes');
}

module.exports = { decide, main };

if (require.main === module) {
  main({ gh: (args) => execFileSync('gh', args, { encoding: 'utf8', timeout: 60000 }) })
    .catch((e) => { console.error(`::error::Daily pull starter: ${e.message}`); process.exit(1); });
}
