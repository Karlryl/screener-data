'use strict';
// B15 (review 12.12.2026, held at 90 %): the four gh-pages publishing loops in daily-pull.yml pushed with
// `git push --force`. A manual dispatch runs beside the scheduled run on purpose (own concurrency group, Tag 219a), so
// a second run could push between this run's clone/fetch and its push; the force push then replaced that run's commit
// without a word, and both runs reported "published". The loops now push without --force.
//
// This guard runs each of the four real loops, as they stand in the workflow, with REAL git against a local bare repo
// that plays gh-pages (never the live repo). A second clone plays the other run and pushes right before this run's push:
//   race once     -> this run's push is rejected, the next attempt fetches, re-applies its files on top and pushes:
//                    exit 0, the other run's commit is an ancestor of the new tip and its file is still there.
//   race always   -> every attempt loses: the step ends red (non-zero), the other run's last commit is the tip.
//   no race       -> exit 0, this run's file is published, the seed file is untouched.
//   newer run, same site -> the other run (higher run id) published THIS site with newer content in between: this older
//                    run stops red before copying (run stamp, scripts/ghpages-publish-stamp.js), the newer content stays.
//   older run, same site -> the other run (lower run id) published this site in between: this newer run re-applies on top.
// Break once (test data only): the same loop with `--force` put back must lose the other run's file in "race once", and
// the loop without its stamp call must let an older run lay its files over the newer ones; if not, this guard is blind.
// Run: node tests/ghpages-push-race.test.js (exit 0/1). Needs git and bash (Git for Windows on Windows).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const WF = path.resolve(__dirname, '..', '.github', 'workflows', 'daily-pull.yml');
const PUSH_LINE = /^\s*if git push origin gh-pages; then\s*$/m;

const BASH_CANDIDATES = [process.env.BASH, 'bash', path.join('C:', 'Program Files', 'Git', 'bin', 'bash.exe'), path.join('C:', 'Program Files', 'Git', 'usr', 'bin', 'bash.exe')];
const BASH = BASH_CANDIDATES.filter(Boolean).find(b => spawnSync(b, ['-c', 'exit 0']).status === 0);

/**
 * The `for i in ...; do` loops of the workflow that push gh-pages, with the failure ending after `done` (same rule as
 * tests/ghpages-deploy-loops.test.js), dedented to column 0.
 * @param {string} text Workflow text with LF line ends.
 * @returns {{line: number, script: string}[]} One entry per loop.
 */
function pushLoops(text) {
  const lines = text.split('\n'), out = [];
  lines.forEach((line, i) => {
    const m = /^(\s*)for (\w+) in [^;]+; do\s*$/.exec(line);
    if (!m) return;
    const end = lines.findIndex((l, j) => j > i && l === m[1] + 'done');
    if (end < 0) return;
    let tail = end + 1;
    while (tail < lines.length && tail <= end + 6 && lines[tail].trim() && lines[tail].startsWith(m[1]) && !/^\s/.test(lines[tail].slice(m[1].length))) tail++;
    const block = lines.slice(i, tail);
    if (block.some(l => !/^\s*#/.test(l) && /git push\b[^\n]*\bgh-pages\b/.test(l))) out.push({ line: i + 1, script: block.map(l => l.slice(m[1].length)).join('\n') });
  });
  return out;
}

/** The four loops by what they publish; `ours` is the path and content this run puts on gh-pages. */
const KINDS = [
  { kind: 'merge deploy', site: 'merge-deploy', marker: 'cp ../index.html', ours: ['index.html', 'ours-index\n'] },
  { kind: 'scoring deploy', site: 'scoring-deploy', marker: 'cp ../outputs/hypergrowth/', ours: ['outputs/hypergrowth/ours.json', '{"ours":1}\n'] },
  { kind: 'board-history publish', site: 'board-history', marker: 'cp -r ../_public/board-history', ours: ['outputs/board-history/ours.json', '{"bh":1}\n'] },
  { kind: 'status marker', site: 'status-marker', marker: 'for rel in $MARKER_PFADE', ours: ['outputs/pipeline-status/v1/latest.json', '{"marker":"ours"}\n'] },
];
const MARKER_REL = 'outputs/pipeline-status/v1/latest.json';
const STAMP_SCRIPT = path.resolve(__dirname, '..', 'scripts', 'ghpages-publish-stamp.js');
const OUR_RUN = '1000';
const WF_REF = 'Karlryl/screener-data/.github/workflows/daily-pull.yml@refs/heads/main';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ghp-race-'));
let caseNo = 0;

/** @param {string[]} args git arguments. @param {string} cwd Working folder. @returns {string} stdout; throws on failure. */
function git(args, cwd) {
  const r = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} (${cwd}): ${r.stderr}`);
  return r.stdout.trim();
}
/** @param {string} p Absolute path. @returns {string} A file:// URL (honours --depth, unlike a plain path). */
const fileUrl = p => 'file://' + (p.startsWith('/') ? '' : '/') + p.split(path.sep).join('/');
/** @param {string} file Absolute path. @param {string} body Content. */
function write(file, body) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); }

/**
 * Sets up a bare gh-pages remote with a seed commit, a clone for the other run, and the job folder with the files every
 * loop copies from `..`, then runs one loop in bash -eo pipefail (like Actions) inside a depth-1 clone.
 * races: how many of this run's pushes the other run beats by pushing a new commit right before them.
 * other: optional { site, runId, files: {rel: content} } the other run also writes (its stamp of `site` and its files).
 * @returns {{code: number|null, out: string, remote: string, otherShas: string[]}}
 */
function runLoop(script, races, other = null) {
  const dir = path.join(tmpRoot, String(++caseNo));
  const remote = path.join(dir, 'remote.git'), seed = path.join(dir, 'seed'), otherDir = path.join(dir, 'other'), job = path.join(dir, 'job');
  fs.mkdirSync(dir, { recursive: true });
  git(['init', '-q', '--bare', '-b', 'gh-pages', remote], dir);
  git(['init', '-q', '-b', 'gh-pages', seed], dir);
  write(path.join(seed, 'index.html'), 'seed-index\n');
  write(path.join(seed, 'outputs', 'keep.txt'), 'seed\n');
  write(path.join(seed, MARKER_REL), '{"marker":"seed"}\n');
  write(path.join(seed, 'outputs', 'earnings-calendar.json'), '{"seed":1}\n');
  git(['add', '-A'], seed);
  git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'seed'], seed);
  git(['push', '-q', remote, 'gh-pages'], seed);
  git(['clone', '-q', '--branch', 'gh-pages', fileUrl(remote), otherDir], dir);
  for (const [k, v] of [['user.name', 'other'], ['user.email', 'o@o'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) git(['config', k, v], otherDir);
  // The job folder: what the loops copy from `..`.
  write(path.join(job, 'index.html'), 'ours-index\n');
  write(path.join(job, 'outputs', 'earnings-calendar.json'), '{"ours":"cal"}\n');
  write(path.join(job, 'outputs', 'hypergrowth', 'ours.json'), '{"ours":1}\n');
  write(path.join(job, 'outputs', 'findash-export', 'v1', 'index.json'), '{"v1":1}\n');
  write(path.join(job, MARKER_REL), '{"marker":"ours"}\n');
  write(path.join(job, '_public', 'board-history', 'ours.json'), '{"bh":1}\n');
  // The loops call ../scripts/ghpages-publish-stamp.js from the gh-pages clone; the real script is copied next to it.
  write(path.join(job, 'scripts', 'ghpages-publish-stamp.js'), fs.readFileSync(STAMP_SCRIPT, 'utf8'));
  const site = path.join(job, 'site');
  git(['clone', '-q', '--depth', '1', '--branch', 'gh-pages', fileUrl(remote), site], dir);
  for (const [k, v] of [['user.name', 'yahoo-pull-bot'], ['user.email', 'b@b'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) git(['config', k, v], site);
  const otherSh = otherDir.split(path.sep).join('/');
  const stub = [
    `RACES=${races}; N=0`,
    // The other run pushes a fresh commit (its own file) right before each of this run's first RACES pushes.
    'git() {',
    '  if [ "$1" = "push" ] && [ "$RACES" -gt 0 ]; then',
    '    RACES=$((RACES-1)); N=$((N+1))',
    `    command git -C "${otherSh}" fetch -q origin gh-pages && command git -C "${otherSh}" reset -q --hard origin/gh-pages || return 97`,
    `    mkdir -p "${otherSh}/outputs" && echo "other $N" > "${otherSh}/outputs/anderer-lauf-$N.txt"`,
    ...otherWrites(otherSh, other),
    `    command git -C "${otherSh}" add -A && command git -C "${otherSh}" commit -q -m "other run $N" && command git -C "${otherSh}" push -q origin gh-pages || return 98`,
    `    command git -C "${otherSh}" rev-parse HEAD >> "${otherSh}/../other-shas.txt"`,
    '  fi',
    '  command git "$@"',
    '}',
    'sleep() { :; }',
  ].join('\n');
  const body = script.replace(/\$\{\{[^}]*\}\}/g, 'X');
  const r = spawnSync(BASH, ['-eo', 'pipefail', '-c', stub + '\n' + body], {
    cwd: site, encoding: 'utf8', env: { ...process.env, MARKER_PFADE: MARKER_REL, GIT_TERMINAL_PROMPT: '0', GITHUB_RUN_NUMBER: OUR_RUN, GITHUB_RUN_ID: '777', GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: 'ours', GITHUB_WORKFLOW_REF: WF_REF },
  });
  const shaFile = path.join(dir, 'other-shas.txt');
  const otherShas = fs.existsSync(shaFile) ? fs.readFileSync(shaFile, 'utf8').trim().split('\n').filter(Boolean) : [];
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), remote, otherShas };
}
/**
 * Bash lines with which the other run writes its stamp of one site and its files (plain ASCII content without quotes).
 * @param {string} otherSh The other clone (forward slashes). @param {{site: string, runId: string, files: Object<string, string>}|null} other
 * @returns {string[]}
 */
function otherWrites(otherSh, other) {
  if (!other) return [];
  const files = { ...other.files, [`outputs/publish-stamps/${other.site}.json`]: JSON.stringify({ site: other.site, workflow: WF_REF.split('@')[0], run_number: other.runId, run_id: '1', written_at: 'x' }) + '\n' };
  return Object.entries(files).map(([rel, body]) => `    mkdir -p "$(dirname "${otherSh}/${rel}")" && printf '%s' '${body.replace(/'/g, '')}' > "${otherSh}/${rel}"`);
}

/** @param {string} remote Bare repo. @param {string} rel Path. @returns {string|null} Content on gh-pages, or null. */
function onPages(remote, rel) {
  const r = spawnSync('git', ['--git-dir', remote, 'show', `gh-pages:${rel}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
}
/** @param {string} remote Bare repo. @param {string} sha Commit. @returns {boolean} sha is on gh-pages' history. */
function isAncestor(remote, sha) {
  return spawnSync('git', ['--git-dir', remote, 'merge-base', '--is-ancestor', sha, 'gh-pages']).status === 0;
}

const text = fs.readFileSync(WF, 'utf8').replace(/\r\n/g, '\n');
const loops = pushLoops(text);

test('bash is available, so the race below really runs', () => {
  assert.ok(BASH, 'no bash found (BASH, PATH, Git for Windows); the real-git race cannot run');
});

test('the four gh-pages publishing loops are found, each once, each with a plain push', () => {
  for (const k of KINDS) {
    const hits = loops.filter(l => l.script.includes(k.marker));
    assert.equal(hits.length, 1, `${k.kind}: expected one loop containing "${k.marker}", found ${hits.length}`);
    assert.match(hits[0].script, PUSH_LINE, `${k.kind}: the push is not the plain "if git push origin gh-pages; then"`);
  }
  assert.equal(loops.length, KINDS.length, 'a gh-pages push loop that this guard does not know: ' + loops.map(l => l.line).join(', '));
});

for (const k of KINDS) {
  test(`${k.kind}: a run that lands in between is kept, this run re-applies on top (race once)`, () => {
    assert.ok(BASH, 'bash required');
    const loop = loops.find(l => l.script.includes(k.marker));
    const r = runLoop(loop.script, 1);
    assert.equal(r.code, 0, `${k.kind}: the step should end green after the retry:\n${r.out}`);
    assert.equal(r.otherShas.length, 1, `${k.kind}: the other run did not push (race not injected):\n${r.out}`);
    assert.ok(isAncestor(r.remote, r.otherShas[0]), `${k.kind}: the other run's commit is gone from gh-pages`);
    assert.equal(onPages(r.remote, 'outputs/anderer-lauf-1.txt'), 'other 1\n', `${k.kind}: the other run's file is gone`);
    assert.equal(onPages(r.remote, k.ours[0]), k.ours[1], `${k.kind}: this run's file is not on gh-pages`);
    assert.equal(onPages(r.remote, 'outputs/keep.txt'), 'seed\n', `${k.kind}: the seed file is gone`);
  });

  test(`${k.kind}: losing every attempt ends red and leaves the other run's commit as the tip (race always)`, () => {
    assert.ok(BASH, 'bash required');
    const loop = loops.find(l => l.script.includes(k.marker));
    const r = runLoop(loop.script, 99);
    assert.notEqual(r.code, 0, `${k.kind}: the step ends green although nothing was published:\n${r.out}`);
    assert.ok(r.otherShas.length >= 1);
    const tip = spawnSync('git', ['--git-dir', r.remote, 'rev-parse', 'gh-pages'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(tip, r.otherShas[r.otherShas.length - 1], `${k.kind}: the other run's last commit is not the tip`);
  });

  test(`${k.kind}: without a race the step publishes and keeps the rest of the branch (no race)`, () => {
    assert.ok(BASH, 'bash required');
    const loop = loops.find(l => l.script.includes(k.marker));
    const r = runLoop(loop.script, 0);
    assert.equal(r.code, 0, `${k.kind}: ${r.out}`);
    assert.equal(onPages(r.remote, k.ours[0]), k.ours[1], `${k.kind}: this run's file is not on gh-pages`);
    assert.equal(onPages(r.remote, 'outputs/keep.txt'), 'seed\n', `${k.kind}: the seed file is gone`);
  });
}

for (const k of KINDS) {
  test(`${k.kind}: a NEWER run that published this site in between wins; this older run stops red and copies nothing`, () => {
    assert.ok(BASH, 'bash required');
    const loop = loops.find(l => l.script.includes(k.marker));
    const r = runLoop(loop.script, 1, { site: k.site, runId: '2000', files: { [k.ours[0]]: 'newer-run\n' } });
    assert.notEqual(r.code, 0, `${k.kind}: an older run must not end green over a newer run's publish:\n${r.out}`);
    assert.match(r.out, /NICHT VEROEFFENTLICHT \(/, `${k.kind}: the red step does not say why`);
    assert.equal(onPages(r.remote, k.ours[0]), 'newer-run\n', `${k.kind}: the newer run's file was replaced by this older run's`);
    assert.equal(JSON.parse(onPages(r.remote, `outputs/publish-stamps/${k.site}.json`)).run_number, '2000');
    const tip = spawnSync('git', ['--git-dir', r.remote, 'rev-parse', 'gh-pages'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(tip, r.otherShas[0], `${k.kind}: this older run pushed something after all`);
  });

  test(`${k.kind}: an OLDER run that published this site in between is replaced by this newer run, on top of its commit`, () => {
    assert.ok(BASH, 'bash required');
    const loop = loops.find(l => l.script.includes(k.marker));
    const r = runLoop(loop.script, 1, { site: k.site, runId: '500', files: { [k.ours[0]]: 'older-run\n' } });
    assert.equal(r.code, 0, `${k.kind}: ${r.out}`);
    assert.equal(onPages(r.remote, k.ours[0]), k.ours[1], `${k.kind}: this newer run's file is not on gh-pages`);
    assert.equal(JSON.parse(onPages(r.remote, `outputs/publish-stamps/${k.site}.json`)).run_number, OUR_RUN);
    assert.ok(isAncestor(r.remote, r.otherShas[0]), `${k.kind}: the older run's commit is gone from the history`);
  });
}

test('break once on test data: without its stamp call each loop lets an older run overwrite a newer one', () => {
  assert.ok(BASH, 'bash required');
  for (const k of KINDS) {
    const loop = loops.find(l => l.script.includes(k.marker));
    const call = `node ../scripts/ghpages-publish-stamp.js ${k.site} || exit 1`;
    assert.ok(loop.script.includes(call), `${k.kind}: the loop has no "${call}"`);
    // the status marker stages its stamp by name; without the stamp call that file is not there, so that line goes too
    const mutant = loop.script.replace(call, ':').replace(`git add outputs/publish-stamps/${k.site}.json`, ':');
    const r = runLoop(mutant, 1, { site: k.site, runId: '2000', files: { [k.ours[0]]: 'newer-run\n' } });
    assert.equal(r.code, 0, `${k.kind}: ${r.out}`);
    assert.equal(onPages(r.remote, k.ours[0]), k.ours[1], `${k.kind}: without the stamp the older run should overwrite; if not, the newer-run test above is blind`);
  }
});

test('run stamp script: orders by run number, never by run id; fails closed on missing numbers, an unknown site, an unreadable, legacy or foreign stamp', () => {
  const { stamp } = require(STAMP_SCRIPT);
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'stamp-'));
  const now = new Date('2026-12-15T06:00:00Z');
  const e = (num, id, extra) => ({ GITHUB_RUN_NUMBER: num, GITHUB_RUN_ID: id, GITHUB_WORKFLOW_REF: WF_REF, ...extra });
  assert.equal(stamp('merge-deploy', {}, dir, now).code, 2, 'no run number, no run id');
  assert.equal(stamp('merge-deploy', { GITHUB_RUN_ID: '5' }, dir, now).code, 2, 'no GITHUB_RUN_NUMBER');
  assert.equal(stamp('merge-deploy', { GITHUB_RUN_NUMBER: '5' }, dir, now).code, 2, 'no GITHUB_RUN_ID');
  assert.equal(stamp('merge-deploy', e('abc', '5'), dir, now).code, 2, 'run number not a number');
  assert.equal(stamp('elsewhere', e('5', '5'), dir, now).code, 2, 'unknown site');
  assert.equal(stamp('merge-deploy', e('5', '500'), dir, now).code, 0, 'first stamp');
  assert.equal(stamp('merge-deploy', e('5', '500', { GITHUB_RUN_ATTEMPT: '2' }), dir, now).code, 0, 'same run again (retry or re-run of this run)');
  assert.equal(stamp('merge-deploy', e('4', '900'), dir, now).code, 3, 'older run number with a LARGER run id after a newer one: the run id does not order');
  assert.equal(stamp('merge-deploy', e('6', '100'), dir, now).code, 0, 'newer run number with a smaller run id: still newer');
  assert.equal(stamp('scoring-deploy', e('4', '4'), dir, now).code, 0, 'sites are separate');
  // numbers beyond 2^53 compare exactly (BigInt)
  assert.equal(stamp('board-history', e('90071992547409930', '1'), dir, now).code, 0);
  assert.equal(stamp('board-history', e('90071992547409929', '1'), dir, now).code, 3);
  const sm = path.join(dir, 'outputs', 'publish-stamps', 'status-marker.json');
  fs.writeFileSync(sm, '{broken');
  assert.equal(stamp('status-marker', e('9', '9'), dir, now).code, 2, 'unreadable stamp');
  fs.writeFileSync(sm, JSON.stringify({ site: 'status-marker', run_id: '1' }));
  assert.equal(stamp('status-marker', e('9', '9'), dir, now).code, 2, 'stamp of the first B15 draft (run_id only): no guess');
  fs.writeFileSync(sm, JSON.stringify({ site: 'status-marker', workflow: 'Karlryl/screener-data/.github/workflows/other.yml', run_number: '1' }));
  assert.equal(stamp('status-marker', e('9', '9'), dir, now).code, 2, 'stamp of another workflow: run numbers do not compare');
  fs.writeFileSync(sm, JSON.stringify({ site: 'status-marker', workflow: WF_REF.split('@')[0], run_number: '1' }));
  assert.equal(stamp('status-marker', e('9', '9', { GITHUB_WORKFLOW_REF: WF_REF.replace('refs/heads/main', 'refs/heads/feature') }), dir, now).code, 0, 'same workflow file, other ref: compares');
  assert.equal(JSON.parse(fs.readFileSync(sm, 'utf8')).workflow, WF_REF.split('@')[0]);
});

test('break once on test data: the same loops with --force put back lose the other run (the bug B15 is about)', () => {
  assert.ok(BASH, 'bash required');
  for (const k of KINDS) {
    const loop = loops.find(l => l.script.includes(k.marker));
    const mutant = loop.script.replace(PUSH_LINE, m => m.replace('git push origin', 'git push --force origin'));
    assert.notEqual(mutant, loop.script, `${k.kind}: the mutant did not change the push`);
    const r = runLoop(mutant, 1);
    assert.equal(r.code, 0, `${k.kind}: the force push "succeeds":\n${r.out}`);
    assert.equal(onPages(r.remote, 'outputs/anderer-lauf-1.txt'), null, `${k.kind}: with --force the other run's file should be lost; if not, this guard cannot see B15`);
    assert.ok(!isAncestor(r.remote, r.otherShas[0]), `${k.kind}: with --force the other run's commit should be gone`);
  }
});

process.on('exit', () => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* temp folder; the OS cleans up */ } });
