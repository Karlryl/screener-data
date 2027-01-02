'use strict';
/**
 * scripts/official-store-day.js: the proof that the daily pull published the data of one day, and which run it was (W17 step 10).
 *
 * The colour of a run says nothing about that: the pull of 2026-12-30 published everything and is red because of a watcher beside it. Proof is
 * what the pull leaves behind when it publishes, and only then (VEROEFFENTLICHEN in daily-pull.yml):
 *   1. the newest commit on gh-pages of the site "scoring-deploy" whose export index was generated on the day,
 *   2. the stamp in the same commit (scripts/ghpages-publish-stamp.js), which names the run; the run is ours, on main, over and not cancelled,
 *   3. its artifact "snapshots", uploaded before the publication and not expired,
 *   4. on main the vintage of the day, committed after the publication, and the closes of the day, not changed after it (a later run that stopped
 *      before its deploy would have left closes that do not belong to these snapshots).
 * A run that only calculated (nur_rechnen), or stopped before the deploy, leaves no such commit. Everything unclear is refused.
 *
 * Usage: node scripts/official-store-day.js --as-of YYYY-MM-DD --repo owner/name   (needs gh with GH_TOKEN; reads only)
 * Prints published=<commit on gh-pages>, run=<id>, artifact=<id>, least=<number of snapshots behind the export>. Exit 1 with ::error:: otherwise.
 * Guard: tests/official-store.test.js.
 */
const { spawnSync } = require('node:child_process');

const EXPORT_INDEX = 'outputs/findash-export/v1/index.json', STAMP = 'outputs/publish-stamps/scoring-deploy.json', WORKFLOW = '.github/workflows/daily-pull.yml';
const PAGE = 100;

/**
 * Find the publication of a day; throws with the reason when one part of the proof is missing.
 * @param {{day: string, repo: string, api: (path: string, raw?: boolean) => (object|null)}} input Data day, owner/name, and a reader of the GitHub API that gives null for 404.
 * @returns {{published: string, run: string, artifact: string, least: number}} Commit on gh-pages, run, artifact and the number of snapshots the export was made from.
 */
function publishedDay({ day, repo, api }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) throw new Error('no data day');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw new Error('no repository');
  const refuse = (why) => { throw new Error(`${day}: ${why}`); };
  const time = (value, what) => { const t = Date.parse(value); return Number.isFinite(t) ? t : refuse(`${what} has no time`); };
  const file = (sha, name) => api(`contents/${name}?ref=${sha}`, true);

  const commits = api(`commits?sha=gh-pages&path=${STAMP}&since=${day}T00:00:00Z&per_page=${PAGE}`) || [];
  let sha = null, index = null;
  for (const c of commits) { // newest first
    const seen = file(c.sha, EXPORT_INDEX), made = String(seen?.generated_at || '').slice(0, 10);
    if (made === day) { sha = c.sha; index = seen; break; }
    if (made && made < day) break;
  }
  if (!sha) refuse(`not published: ${commits.length === PAGE ? `none of the newest ${PAGE} publications` : 'no publication with a run stamp'} on gh-pages carries an export of that day (no pull, a pull that only calculated, or one that stopped before the deploy)`);
  const least = index.generatedFromSnapshots;
  if (!(Number.isInteger(least) && least > 0)) refuse('the published export does not say from how many snapshots it was made');

  const stamp = file(sha, STAMP);
  if (stamp?.site !== 'scoring-deploy' || stamp.workflow !== `${repo}/${WORKFLOW}` || !/^[1-9]\d*$/.test(String(stamp.run_id))) refuse(`the stamp in ${sha} names no run of the daily pull`);
  const deployed = time(stamp.written_at, 'the stamp'), run = api(`actions/runs/${stamp.run_id}`);
  if (!run) refuse(`run ${stamp.run_id} of the stamp does not exist any more`);
  // A branch called main of a fork counts as main here; the repository of the head and these two events make sure that the run is ours.
  if (run.path !== WORKFLOW || run.head_branch !== 'main' || run.head_repository?.full_name !== repo || !['schedule', 'workflow_dispatch'].includes(run.event) || run.head_sha !== stamp.sha) refuse(`run ${stamp.run_id} is no daily pull of ours on main`);
  if (run.status !== 'completed') refuse(`run ${stamp.run_id} is not over (${run.status})`);
  if (!['success', 'failure'].includes(run.conclusion)) refuse(`run ${stamp.run_id} ended as ${run.conclusion}`);

  // A job started again uploads under the same name; the artifact behind the publication is the newest one before it.
  const own = (api(`actions/runs/${stamp.run_id}/artifacts?name=snapshots&per_page=${PAGE}`)?.artifacts || []).filter((a) => a.name === 'snapshots' && time(a.created_at, 'an artifact') <= deployed)
    .sort((a, b) => time(b.created_at, 'an artifact') - time(a.created_at, 'an artifact'));
  if (!own.length) refuse(`run ${stamp.run_id} has no snapshots artifact from before its publication (they are kept for seven days)`);
  if (own[0].expired !== false) refuse(`the snapshots artifact of run ${stamp.run_id} has expired`);

  const lastChange = (name) => { const [c] = api(`commits?sha=main&path=${name}&per_page=1`) || []; return c ? time(c.commit?.committer?.date, name) : refuse(`${name} is not on main`); };
  if (lastChange(`board-history/${day}`) < deployed) refuse(`board-history/${day} on main is older than the publication, its vintage was not committed`);
  if (lastChange(`prices/${day}.json`) > deployed) refuse(`prices/${day}.json on main was changed after the publication, the closes do not belong to these snapshots`);
  return { published: sha, run: String(stamp.run_id), artifact: String(own[0].id), least };
}

/**
 * Reader of the GitHub API through gh. Only a 404 counts as "not there"; every other failure throws, so that a refused or broken request is no answer.
 * @param {string} repo owner/name. @returns {(path: string, raw?: boolean) => (object|null)} Reader for publishedDay.
 */
const ghApi = (repo) => (path, raw = false) => {
  const r = spawnSync('gh', ['api', '--method', 'GET', '-H', `Accept: application/vnd.github${raw ? '.raw' : ''}+json`, `repos/${repo}/${path}`], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status === 0) return JSON.parse(r.stdout);
  if (/HTTP 404/.test(r.stderr || '')) return null;
  throw new Error(`gh api ${path}: ${(r.stderr || r.error?.message || 'no answer').trim().slice(0, 300)}`);
};

/** @param {string[]} argv Command line. @returns {number} Exit code. */
function main(argv) {
  const value = (name) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
  try {
    const repo = value('--repo'), found = publishedDay({ day: value('--as-of'), repo, api: ghApi(repo) });
    for (const [k, v] of Object.entries(found)) console.log(`${k}=${v}`);
    return 0;
  } catch (e) { console.error('::error::' + e.message.replace(/\r?\n/g, ' ')); return 1; }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { publishedDay };
