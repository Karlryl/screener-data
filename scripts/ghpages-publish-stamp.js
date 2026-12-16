'use strict';
/**
 * scripts/ghpages-publish-stamp.js: the run stamp of one gh-pages publishing site (B15, 13.12.2026).
 *
 * Why: the four gh-pages publishing loops of daily-pull.yml push without --force since B15, so no commit is lost any more.
 * That alone does not stop an OLDER run from laying its older files over a newer run's files: a scheduled run whose
 * scoring job is late, or a re-run of an old run's failed jobs, fetches the newer tip and copies its own older boards on
 * top with a clean fast-forward push (blind Codex review of B15, P1). findash would then show older numbers, green.
 *
 * What: each site keeps one file `outputs/publish-stamps/<site>.json` on gh-pages with the run that published it last.
 * The order key is GITHUB_RUN_NUMBER: GitHub documents it as starting at 1 for the workflow's first run and growing with
 * each new run, and as unchanged on a re-run. GITHUB_RUN_ID is only documented as unique, so it identifies the run but
 * never orders runs (blind Codex review round 2, P2). Run numbers count per workflow, so the stamp also records the
 * workflow file and a stamp from another workflow is never compared. Called inside the gh-pages clone right after the
 * fetch/reset of each attempt and before this run copies anything:
 *   - stamp missing, or same workflow and its run number <= this run's (same number = a retry or a re-run of this run):
 *     write this run's stamp, exit 0; the loop copies, commits (with the stamp) and pushes. A push that is rejected
 *     because another run landed in between leads to a new fetch and a new check, so check and push act on the same tip.
 *   - stamp run number > this run's: a newer run already published this site. Print ::error:: and exit 3; the loop ends
 *     the step red and publishes nothing, so the newer data stays and the lost race is visible.
 *   - this run's number or id missing or not a number, the stamp unreadable, without a run number (a stamp of the first
 *     B15 draft, which keyed on run_id; none was ever on the live gh-pages, checked 13.12.2026) or from another workflow:
 *     ::error::, exit 2 (fail closed, never a guess). The message says which file on gh-pages to check.
 *
 * Usage: node ../scripts/ghpages-publish-stamp.js <site>   (cwd: the gh-pages clone; reads GITHUB_RUN_NUMBER,
 * GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_WORKFLOW_REF, GITHUB_SHA, GITHUB_EVENT_NAME). Guard: tests/ghpages-push-race.test.js.
 */
const fs = require('fs');
const path = require('path');

const SITES = new Set(['merge-deploy', 'scoring-deploy', 'board-history', 'status-marker']);
const DIR = path.join('outputs', 'publish-stamps');
const NUM = /^[1-9][0-9]*$/;

/**
 * Checks and writes the stamp of one site in the current folder.
 * @param {string} site One of SITES.
 * @param {NodeJS.ProcessEnv} env Environment with the GitHub run variables.
 * @param {string} cwd The gh-pages clone.
 * @param {Date} now Clock for written_at.
 * @returns {{code: number, message: string}} code 0 written, 2 input error, 3 a newer run published this site.
 */
function stamp(site, env, cwd, now) {
  if (!SITES.has(site)) return { code: 2, message: `::error::ghpages-publish-stamp: unknown site "${site}" (known: ${[...SITES].join(', ')}).` };
  const runNumber = String(env.GITHUB_RUN_NUMBER || '');
  const runId = String(env.GITHUB_RUN_ID || '');
  if (!NUM.test(runNumber) || !NUM.test(runId)) {
    return { code: 2, message: `::error::ghpages-publish-stamp: GITHUB_RUN_NUMBER "${runNumber}" or GITHUB_RUN_ID "${runId}" is not a number; not publishing ${site} without knowing which run this is.` };
  }
  // "owner/repo/.github/workflows/daily-pull.yml@refs/heads/main" -> the workflow file; the ref may differ between runs.
  const workflow = String(env.GITHUB_WORKFLOW_REF || '').split('@')[0];
  const rel = `${DIR.split(path.sep).join('/')}/${site}.json`;
  const file = path.join(cwd, DIR, `${site}.json`);
  if (fs.existsSync(file)) {
    let prev;
    try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { prev = null; }
    if (!prev || !NUM.test(String(prev.run_number))) {
      return { code: 2, message: `::error::ghpages-publish-stamp: ${rel} on gh-pages is unreadable or has no run_number; not publishing ${site} over a state of unknown age. Check that file on gh-pages.` };
    }
    if (prev.workflow && workflow && prev.workflow !== workflow) {
      return { code: 2, message: `::error::ghpages-publish-stamp: ${rel} on gh-pages was written by ${prev.workflow}, this run is ${workflow}; run numbers of two workflows do not compare, so ${site} is not published. Check that file on gh-pages.` };
    }
    if (BigInt(prev.run_number) > BigInt(runNumber)) {
      return { code: 3, message: `::error::NICHT VEROEFFENTLICHT (${site}): ein neuerer Lauf (Nummer ${prev.run_number}, run ${prev.run_id || '?'}, ${prev.written_at || 'Zeit unbekannt'}) hat diese Stelle schon veroeffentlicht; dieser aeltere Lauf (Nummer ${runNumber}, run ${runId}) wuerde seine aelteren Dateien darueberlegen. Die neueren Daten bleiben auf gh-pages, dieser Schritt ist darum rot.` };
    }
  }
  const body = {
    site,
    workflow,
    run_number: runNumber,
    run_id: runId,
    run_attempt: String(env.GITHUB_RUN_ATTEMPT || ''),
    sha: String(env.GITHUB_SHA || ''),
    event: String(env.GITHUB_EVENT_NAME || ''),
    written_at: now.toISOString(),
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(body, null, 2) + '\n');
  return { code: 0, message: `ghpages-publish-stamp: ${site} stamped by run number ${runNumber} (run ${runId}).` };
}

if (require.main === module) {
  const r = stamp(process.argv[2] || '', process.env, process.cwd(), new Date());
  console.log(r.message); // stdout: GitHub reads ::error:: lines from there
  process.exit(r.code);
}

module.exports = { stamp, SITES, DIR };
