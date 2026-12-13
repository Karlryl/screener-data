'use strict';
/**
 * scripts/ghpages-publish-stamp.js: the run stamp of one gh-pages publishing site (B15, 13.12.2026).
 *
 * Why: the four gh-pages publishing loops of daily-pull.yml push without --force since B15, so no commit is lost any more.
 * That alone does not stop an OLDER run from laying its older files over a newer run's files: a scheduled run whose
 * scoring job is late, or a re-run of an old run's failed jobs, fetches the newer tip and copies its own older boards on
 * top with a clean fast-forward push (blind Codex review of B15, P1). findash would then show older numbers, green.
 *
 * What: each site keeps one file `outputs/publish-stamps/<site>.json` on gh-pages with the GitHub run id that published
 * it last. Run ids grow with the time a run is created, so a later-created run pulled later data. Called inside the
 * gh-pages clone right after the fetch/reset of each attempt and before this run copies anything:
 *   - stamp missing, or its run id <= this run's id (same run = a retry or a re-run of this run): write this run's stamp,
 *     exit 0; the loop copies, commits (with the stamp) and pushes. A push that is rejected because another run landed
 *     in between leads to a new fetch and a new check, so check and push act on the same tip.
 *   - stamp run id > this run's id: a newer run already published this site. Print ::error:: and exit 3; the loop ends
 *     the step red and publishes nothing, so the newer data stays and the lost race is visible.
 *   - this run's id missing or not a number, or the stamp unreadable: ::error::, exit 2 (fail closed, never a guess).
 *
 * Usage: node ../scripts/ghpages-publish-stamp.js <site>   (cwd: the gh-pages clone; reads GITHUB_RUN_ID,
 * GITHUB_RUN_ATTEMPT, GITHUB_SHA, GITHUB_EVENT_NAME). Guard: tests/ghpages-push-race.test.js.
 */
const fs = require('fs');
const path = require('path');

const SITES = new Set(['merge-deploy', 'scoring-deploy', 'board-history', 'status-marker']);
const DIR = path.join('outputs', 'publish-stamps');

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
  const runId = String(env.GITHUB_RUN_ID || '');
  if (!/^[1-9][0-9]*$/.test(runId)) return { code: 2, message: `::error::ghpages-publish-stamp: GITHUB_RUN_ID "${runId}" is not a run id; not publishing ${site} without knowing which run this is.` };
  const file = path.join(cwd, DIR, `${site}.json`);
  if (fs.existsSync(file)) {
    let prev;
    try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { prev = null; }
    if (!prev || !/^[1-9][0-9]*$/.test(String(prev.run_id))) {
      return { code: 2, message: `::error::ghpages-publish-stamp: ${DIR}/${site}.json on gh-pages is unreadable or has no run id; not publishing ${site} over a state of unknown age. Check the file on gh-pages.` };
    }
    if (BigInt(prev.run_id) > BigInt(runId)) {
      return { code: 3, message: `::error::NICHT VEROEFFENTLICHT (${site}): ein neuerer Lauf (run ${prev.run_id}, ${prev.written_at || 'Zeit unbekannt'}) hat diese Stelle schon veroeffentlicht; dieser aeltere Lauf (run ${runId}) wuerde seine aelteren Dateien darueberlegen. Die neueren Daten bleiben auf gh-pages, dieser Schritt ist darum rot.` };
    }
  }
  const body = {
    site,
    run_id: runId,
    run_attempt: String(env.GITHUB_RUN_ATTEMPT || ''),
    sha: String(env.GITHUB_SHA || ''),
    event: String(env.GITHUB_EVENT_NAME || ''),
    written_at: now.toISOString(),
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(body, null, 2) + '\n');
  return { code: 0, message: `ghpages-publish-stamp: ${site} stamped by run ${runId}.` };
}

if (require.main === module) {
  const r = stamp(process.argv[2] || '', process.env, process.cwd(), new Date());
  console.log(r.message); // stdout: GitHub reads ::error:: lines from there
  process.exit(r.code);
}

module.exports = { stamp, SITES, DIR };
