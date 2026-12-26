'use strict';
// tests/sec-warnings-job.test.js: the way of v1/warnzeichen/meldungen.json from the job sec-warnings to gh-pages. The real shell blocks of daily-pull.yml run
// here in bash: curl is a stub, git is real and works against a local bare repo in a temp folder. Actions itself, its cache, its artifacts and the live
// branch cannot be run here. Every property is broken once on a copy of the workflow text and must then be seen. Run: node tests/sec-warnings-job.test.js
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawnSync } = require('node:child_process'), Module = require('node:module');
const { publish, newState, readState, READER } = require('../scripts/sec-warnings.js');
const { fileErrors } = require('../lib/sec-warnings.js');
const { leseJobErgebnisse, baueMarker, JOB_REIHENFOLGE } = require('../scripts/pipeline-status.js');

const ROOT = path.resolve(__dirname, '..'), YML = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'daily-pull.yml'), 'utf8').replace(/\r\n/g, '\n');
const BASH = [process.env.BASH, 'bash', 'C:/Program Files/Git/bin/bash.exe'].filter(Boolean).find((b) => spawnSync(b, ['-c', 'exit 0']).status === 0);
const FILE = 'outputs/findash-export/v1/warnzeichen/meldungen.json', sh = (p) => p.replace(/\\/g, '/');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-warnings-job-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const folder = () => { const d = path.join(tmp, String(++n)); fs.mkdirSync(d); return d; };
const write = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); };
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

const job = (yml, name) => yml.slice(yml.indexOf('\n  ' + name + ':\n') + 1).split(/\n {2}(?=[\w-]+:\n)/)[0];
const steps = (yml, name) => job(yml, name).split(/\n(?= {6}- )/).slice(1);
const step = (yml, name, title) => { const hit = steps(yml, name).filter((s) => s.startsWith('      - name: ' + title)); assert.equal(hit.length, 1, title); return hit[0]; };
const script = (s) => (s.split('run: |\n')[1] || '').split('\n').filter((l) => /^ {10}|^$/.test(l)).map((l) => l.slice(10)).join('\n');
const cap = (s) => Number(/^ {8}timeout-minutes: (\d+)/m.exec(s)?.[1]);
/** Runs a block like Actions does. */
function shell(block, cwd, env = {}) {
  const out = path.join(cwd, 'github-output.txt');
  fs.rmSync(out, { force: true });
  const r = spawnSync(BASH, ['-eo', 'pipefail', '-c', block], { cwd, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: sh(out), GITHUB_WORKSPACE: sh(ROOT), GIT_TERMINAL_PROMPT: '0', PII_GUARD_TERMS: '', FONDS_GUARD_TERMS: '', ...env } });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), output: read(out) || '' };
}

/** What is wrong with the wiring of a workflow text; empty when all is well. */
function wiring(yml) {
  const own = job(yml, 'sec-warnings'), all = steps(yml, 'sec-warnings'), out = [], must = (ok, what) => { if (!ok) out.push(what); };
  const head = own.split('\n    steps:\n')[0], update = step(yml, 'sec-warnings', 'Update warning signs');
  must(/\n {4}needs: prep\n/.test(head) && /\n {4}continue-on-error: true\n/.test(head), 'runs beside the pull and never makes the run red');
  must(/\n {4}permissions:\n {6}contents: read\n(?! {6})/.test(head), 'may only read the repository');
  must(/persist-credentials: false/.test(all[0]), 'no token in the checkout');
  must(all.every((s) => cap(s) > 0) && all.reduce((a, s) => a + cap(s), 0) <= Number(/\n {4}timeout-minutes: (\d+)/.exec(head)[1]) + 1, 'the caps of the steps end before the cap of the job');
  must(Number(/--budget-min (\d+)/.exec(update)?.[1]) < cap(update) - 5, 'the budget ends well before the cap of its step');
  must((yml.match(/^ {4}needs:.*\bsec-warnings\b.*$/gm) || []).length === 1 && /\n {4}needs: \[.*\bsec-warnings\b/.test(job(yml, 'laufstatus')), 'only laufstatus waits for it');
  for (const s of own.match(/uses: .*/g)) must(/^uses: [\w./-]+@[0-9a-f]{40} # v[\d.]+$/.test(s) && yml.split(s).length > 2, 'pinned like in the other jobs: ' + s);
  for (const name of ['SEC_CONTACT', 'PII_GUARD_TERMS', 'FONDS_GUARD_TERMS']) {
    must(new RegExp('\\n {6}' + name + ": ''\\n").test(head), 'the job empties ' + name);
    must((own.match(new RegExp('secrets\\.' + name, 'g')) || []).length === 1 && update.includes('secrets.' + name), 'only the update step gets ' + name);
  }
  must(!/\$\{\{/.test(all.map(script).join('\n')), 'nothing is pasted into a shell line');
  must(!/secrets\.(?!SEC_CONTACT|PII_GUARD_TERMS|FONDS_GUARD_TERMS)|GITHUB_TOKEN|github\.token/.test(own), 'no other secret');
  must(/if: steps\.update\.outcome == 'success' && github\.ref == 'refs\/heads\/main'/.test(step(yml, 'sec-warnings', 'Save state')), 'only a state whose file was accepted is kept');
  must(update.includes('--seed "$GITHUB_WORKSPACE/external-data/sec-warnings-state.json.gz"'), 'a lost cache falls back to the seed');
  const scoring = steps(yml, 'scoring'), at = (t) => scoring.findIndex((s) => s.includes('- name: ' + t));
  must(at('Download official warning signs') >= 0 && at('Download official') + 1 === at('Check official') && at('Check official') < at('Oeffentlicher-Baum-Waechter') && at('Check official') < at('Deploy Scoring Output to GitHub Pages'), 'scoring takes the file before its guards and the deploy');
  for (const t of ['Download official', 'Check official']) must(/\n {8}continue-on-error: true\n/.test(step(yml, 'scoring', t)) && cap(step(yml, 'scoring', t)) <= 2, t + ' can stop nothing');
  return out;
}

test('wiring: beside the pull, read only, pinned, capped, one step with the contact; each rule broken once is seen', () => {
  assert.deepEqual(wiring(YML), []);
  const own = job(YML, 'sec-warnings'), broken = (a, b) => { assert.ok(own.includes(a), a); return wiring(YML.replace(own, () => own.replace(a, () => b))); };
  for (const [a, b, rule] of [
    ['    needs: prep', '    needs: scoring', /beside the pull/], ['    continue-on-error: true', '    continue-on-error: false', /beside the pull/], ['      contents: read', '      contents: write', /only read/],
    ['      contents: read', '      contents: read\n      actions: write', /only read/], ['persist-credentials: false', 'persist-credentials: true', /no token/], ['    timeout-minutes: 75', '    timeout-minutes: 60', /caps of the steps/],
    ['--budget-min 40', '--budget-min 48', /budget/], [/uses: actions\/cache\/save@\S+/.exec(own)[0], 'uses: actions/cache/save@v4', /pinned/], ["      SEC_CONTACT: ''\n", '', /empties SEC_CONTACT/],
    ['          FREIGABE:', '          SEC_CONTACT: ${{ secrets.SEC_CONTACT }}\n          FREIGABE:', /only the update step/], ['if [ "$UPLOAD" = success ]', 'if [ "${{ steps.upload.outcome }}" = success ]', /pasted/],
    ["steps.update.outcome == 'success' && github.ref", 'always() && github.ref', /accepted/], ['--seed "$GITHUB_WORKSPACE/external-data/sec-warnings-state.json.gz" ', '', /seed/]]) assert.match(broken(a, b).join('\n'), rule, a);
  assert.match(wiring(YML.replace('    needs: [prep, merge]\n', '    needs: [prep, merge, sec-warnings]\n')).join('\n'), /only laufstatus/);
});

const HOLEN = script(step(YML, 'sec-warnings', 'Fetch the published file'));
/** The fetch step with a curl that answers the two addresses with the given codes; 000 is a fault of the network. */
function fetchStep(universe, published, env = {}, block = HOLEN) {
  const cwd = folder(), stub = `curl() { local out code; while [ $# -gt 1 ]; do [ "$1" = -o ] && out="$2"; shift; done
    case "$1" in https://example.test/v1/filter/universum.json) code=${universe};; https://example.test/v1/warnzeichen/meldungen.json) code=${published};; *) return 9;; esac
    [ $code = 000 ] && { printf 000; return 6; }; echo "body $code" > "$out"; printf $code; }\n`;
  const r = shell(stub + block, cwd, { BASIS: 'https://example.test/v1', FREIGABE: '', ...env }), at = path.join(cwd, 'outputs', 'sec-warnings');
  return { ...r, compare: (read(path.join(at, 'ergebnis', 'vergleich.txt')) || '').trim().split('\n').join(' '), old: read(path.join(at, 'ergebnis', 'veroeffentlicht.json')), universe: read(path.join(at, 'universe.json')) };
}
test('fetch step: "never published" is only a 404 while the branch itself answers; everything else ends the build', () => {
  const ok = fetchStep(200, 200);
  assert.deepEqual([ok.code, ok.compare, ok.old, ok.universe], [0, '--previous veroeffentlicht.json', 'body 200\n', 'body 200\n']);
  const first = fetchStep(200, 404);
  assert.deepEqual([first.code, first.compare, first.old], [0, '--first yes', null]);
  for (const [u, p] of [[200, 500], [200, '000'], [200, 403], [200, 429], [404, 404], [500, 404], ['000', '000']]) {
    const r = fetchStep(u, p);
    assert.deepEqual([r.code, r.compare], [1, ''], u + ' ' + p);
    assert.match(r.out, /::error::.*could not be fetched/);
  }
  const noUniverse = fetchStep(500, 200);
  assert.deepEqual([noUniverse.code, noUniverse.compare, noUniverse.universe], [0, '--previous veroeffentlicht.json', null], 'the listings of the last run are used');
  assert.equal(fetchStep(200, 500, {}, HOLEN.replace('[ "$alt" = 404 ]', '[ "$alt" != 200 ]')).compare, '--first yes', 'broken once: a fault would pass as a first run');
});
test('fetch step: a permission given by hand reaches the comparison as words, never as commands', () => {
  assert.equal(fetchStep(200, 200, { FREIGABE: 'schrumpfen' }).compare, '--previous veroeffentlicht.json --accept-shrink yes');
  assert.equal(fetchStep(200, 200, { FREIGABE: '0000320193-26-000001,0000320193-26-000002' }).compare, '--previous veroeffentlicht.json --accept-lost 0000320193-26-000001,0000320193-26-000002');
  assert.equal(fetchStep(200, 500, { FREIGABE: 'erster-lauf' }).compare, '--first yes');
  const evil = fetchStep(200, 200, { FREIGABE: '$(touch pwned); touch pwned' });
  assert.deepEqual([evil.code, evil.compare], [0, '--previous veroeffentlicht.json --accept-lost $(touch pwned); touch pwned']);
});

const TODAY = new Date().toISOString().slice(0, 10), CIK = '0000320193';
/** A file as the writer makes it today; `signs` says whether the one invented late notice is in it. */
function file(signs) {
  const state = newState(TODAY), day = new Date(Date.parse(TODAY) - 30 * 86400000).toISOString().slice(0, 10), accn = CIK + '-26-000009';
  state.tickers = { AAPL: CIK };
  state.firms[CIK] = { reader: READER, seen: TODAY, list: { complete: true, since: null, domestic: day, foreign: '', yearly: '', notice: '', ended: '', successor: '', names: ['AAPL'], items: signs ? [{ kind: 'late-quarterly', form: 'NT 10-Q', filed: day, event: day, accn, document: 'main.htm', nameThen: null, nextReport: null }] : [] } };
  return publish(state, TODAY);
}
const CHECK = script(step(YML, 'scoring', 'Check official warning signs'));
/** The check step of scoring on an artifact with these files (null: no artifact came). */
function checkStep(files, block = CHECK) {
  const cwd = folder();
  for (const [name, body] of Object.entries(files || {})) write(path.join(cwd, 'temp', 'sec-warnings', name), body);
  const r = shell(block, cwd, { RUNNER_TEMP: sh(path.join(cwd, 'temp')), RUN_DATE_UTC: TODAY });
  return { ...r, taken: read(path.join(cwd, FILE)), dir: fs.existsSync(path.dirname(path.join(cwd, FILE))) };
}
test('scoring check: a good file goes into the export; no artifact, a broken file or a lost sign leave the folder away and the step green', () => {
  const good = JSON.stringify(file(true)), less = JSON.stringify(file(false)), old = ['--previous', 'veroeffentlicht.json'].join('\n') + '\n', first = '--first\nyes\n';
  assert.equal(JSON.parse(good).rows[0].signs.length, 1);
  for (const [name, files, taken] of [['same', { 'meldungen.json': good, 'veroeffentlicht.json': good, 'vergleich.txt': old }, good], ['first run', { 'meldungen.json': good, 'vergleich.txt': first }, good],
    ['allowed loss', { 'meldungen.json': less, 'veroeffentlicht.json': good, 'vergleich.txt': old + '--accept-lost\n' + CIK + '-26-000009\n' }, less],
    ['no artifact', null, null], ['only the comparison', { 'veroeffentlicht.json': good, 'vergleich.txt': old }, null], ['no comparison', { 'meldungen.json': good }, null], ['empty comparison', { 'meldungen.json': good, 'vergleich.txt': '' }, null],
    ['cut off', { 'meldungen.json': good.slice(0, 200), 'veroeffentlicht.json': good, 'vergleich.txt': old }, null], ['published file missing', { 'meldungen.json': good, 'vergleich.txt': old }, null],
    ['lost sign', { 'meldungen.json': less, 'veroeffentlicht.json': good, 'vergleich.txt': old }, null]]) {
    const r = checkStep(files);
    assert.deepEqual([r.code, r.taken, r.dir, r.output.trim()], [0, taken, !!taken, taken ? 'stand=neu' : 'stand=alt'], name + '\n' + r.out);
    assert.equal(/::warning::/.test(r.out), !taken, name);
  }
  assert.equal(checkStep({ 'meldungen.json': less, 'veroeffentlicht.json': good, 'vergleich.txt': old }, CHECK.replace(/&&\n {2}\(cd[^\n]+\) &&/, '&&')).taken, less, 'broken once: without the check the loss goes through');
});

// The real deploy loop of scoring, with real git, from a branch that holds a published file or none.
const DEPLOY = (() => { const lines = script(step(YML, 'scoring', 'Deploy Scoring Output to GitHub Pages')).split('\n'), from = lines.findIndex((l) => /^for \w+ in [^;]+; do$/.test(l)); assert.ok(from > 0); return lines.slice(from).join('\n').replace(/\$\{\{[^}]*\}\}/g, 'X'); })();
const git = (cwd, ...args) => { const r = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, args.join(' ') + r.stderr); return r.stdout; };
/** @param {{published?: string, fresh?: string, race?: string, block?: string}} o What lies on the branch, what this run built, what another run publishes right before the first push. */
function deploy({ published, fresh, race, block = DEPLOY }) {
  const dir = folder(), remote = path.join(dir, 'remote.git'), seed = path.join(dir, 'seed'), other = path.join(dir, 'other'), work = path.join(dir, 'work'), url = 'file:///' + sh(remote).replace(/^\//, '');
  git(dir, 'init', '-q', '--bare', '-b', 'gh-pages', remote); git(dir, 'init', '-q', '-b', 'gh-pages', seed);
  write(path.join(seed, 'outputs/findash-export/v1/boards/gone.json'), 'old\n');
  if (published) write(path.join(seed, FILE), published);
  git(seed, 'add', '-A'); git(seed, 'commit', '-q', '-m', 'seed'); git(seed, 'push', '-q', remote, 'gh-pages'); git(dir, 'clone', '-q', url, other);
  write(path.join(work, 'outputs/hypergrowth/x.json'), '1\n'); write(path.join(work, 'outputs/earnings-calendar.json'), '{}\n'); write(path.join(work, 'outputs/findash-export/v1/index.json'), 'new boards\n');
  if (fresh) write(path.join(work, FILE), fresh);
  write(path.join(work, 'scripts/ghpages-publish-stamp.js'), fs.readFileSync(path.join(ROOT, 'scripts/ghpages-publish-stamp.js'), 'utf8'));
  const site = path.join(work, 'site');
  git(dir, 'clone', '-q', '--depth', '1', '--branch', 'gh-pages', url, site);
  for (const [k, v] of [['user.name', 'b'], ['user.email', 'b@b'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) { git(site, 'config', k, v); git(other, 'config', k, v); }
  if (race) write(path.join(other, FILE), race);
  const stub = `sleep() { :; }\nRACE=${race ? 1 : 0}\ngit() { if [ "$1" = push ] && [ $RACE = 1 ]; then RACE=0; command git -C "${sh(other)}" add -A; command git -C "${sh(other)}" commit -q -m other; command git -C "${sh(other)}" push -q origin gh-pages; fi; command git "$@"; }\n`;
  const r = shell(stub + block, site, { GITHUB_RUN_NUMBER: '1000', GITHUB_RUN_ID: '777', GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: 'x', GITHUB_WORKFLOW_REF: 'o/r/.github/workflows/daily-pull.yml@refs/heads/main' });
  const show = (rel) => { const s = spawnSync('git', ['--git-dir', remote, 'show', 'gh-pages:' + rel], { encoding: 'utf8' }); return s.status === 0 ? s.stdout : null; };
  return { ...r, warnings: show(FILE), boards: show('outputs/findash-export/v1/index.json'), gone: show('outputs/findash-export/v1/boards/gone.json') };
}
test('seed: it can be read, fits the readers of today and gives a good file for its own day', () => {
  // Raising READER or TEXT_READER makes this red on purpose: the seed has to be built again.
  const seed = readState(path.join(ROOT, 'external-data', 'sec-warnings-state.json.gz')), f = publish(seed, '2026-12-26');
  assert.deepEqual([seed.textReader, fileErrors(f, '2026-12-26'), f.indexedThrough, seed.gaps, seed.pending], [newState('2026-12-26').textReader, [], '2026-12-23', [], {}]);
  assert.ok(f.counts.full > 2000 && f.rows.find((r) => r.ticker === 'HUBG').signs.length >= 5);
  assert.ok(f.rows.filter((r) => r.unclear.some((u) => u.why === 'text-not-read')).length === 0);
});

test('deploy: a run without a new file keeps the published one, the boards go out as always', () => {
  for (const [name, o, expected] of [['new file', { published: 'old signs\n', fresh: 'new signs\n' }, 'new signs\n'], ['no new file', { published: 'old signs\n' }, 'old signs\n'], ['first run', { fresh: 'new signs\n' }, 'new signs\n'], ['never published, none built', {}, null],
    ['another run published in between, none built here', { published: 'old signs\n', race: 'signs of the other run\n' }, 'signs of the other run\n'], ['another run published in between, built here', { published: 'old signs\n', race: 'signs of the other run\n', fresh: 'new signs\n' }, 'new signs\n']]) {
    const r = deploy(o);
    assert.deepEqual([r.code, r.warnings, r.boards, r.gone], [0, expected, 'new boards\n', null], name + '\n' + r.out);
  }
  const without = DEPLOY.replace(/ *if \[ ! -f "\$warnzeichen" \][\s\S]*?\n *fi\n/, '');
  assert.notEqual(without, DEPLOY);
  assert.equal(deploy({ published: 'old signs\n', block: without }).warnings, null, 'broken once: without the lines the published file is gone');
});

test('laufstatus: the failure is named in the marker and in a warning, the run stays as green as it is', () => {
  const needs = (own, scoring, result = 'success') => JSON.stringify(Object.fromEntries(JOB_REIHENFOLGE.map((j) => [j, { result: j === 'sec-warnings' ? result : 'success', outputs: j === 'sec-warnings' ? { stand: own } : j === 'scoring' ? { sec_warnings: scoring } : {} }])));
  const marker = (json) => { const m = baueMarker({ jobErgebnisse: leseJobErgebnisse(json), runId: '1', runAttempt: '1', headSha: 'a'.repeat(40), startedAt: '2026-12-26T02:00:00Z', completedAt: '2026-12-26T05:00:00Z', vorgaenger: null }); return [m.status, m.failed_job, /sec-warnings=failure/.test(m.reason || '')]; };
  assert.deepEqual(marker(needs('neu', 'neu')), ['success', null, false]);
  for (const json of [needs('alt', 'alt'), needs('neu', 'alt'), needs(undefined, 'alt'), needs(undefined, 'alt', 'failure')]) assert.deepEqual(marker(json), ['success', null, true], json);
  const source = path.join(ROOT, 'scripts', 'pipeline-status.js'), copy = new Module(source, module), text = fs.readFileSync(source, 'utf8'), blind = text.replace("const ADDITIVE_JOBS = new Set(['sec-warnings']);", 'const ADDITIVE_JOBS = new Set();');
  assert.notEqual(blind, text);
  copy.filename = source; copy.paths = module.paths; copy._compile(blind, source);
  assert.deepEqual([copy.exports.leseJobErgebnisse(needs('alt', 'alt')).find((j) => j.name === 'sec-warnings').result, copy.exports.baueMarker({ jobErgebnisse: copy.exports.leseJobErgebnisse(needs('', '', 'failure')) }).status], ['success', 'failure'], 'broken once: the failure is hidden, or the whole run turns red');
  const own = script(step(YML, 'sec-warnings', 'A new file was built')), at = (UPLOAD) => { const r = shell(own, folder(), { UPLOAD }); return [r.code, r.output.trim(), /::error::/.test(r.out)]; };
  assert.deepEqual([at('success'), at('failure'), at('skipped'), at('')], [[0, 'stand=neu', false], ...Array(3).fill([1, 'stand=alt', true])]);
  const cwd = folder(), r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/pipeline-status.js'), '--out', path.join(cwd, 'm.json')], { encoding: 'utf8', env: { ...process.env, NEEDS_JSON: needs('alt', 'alt'), RUN_ID: '1', RUN_ATTEMPT: '1', HEAD_SHA: 'a'.repeat(40), STARTED_AT: '2026-12-26T02:00:00Z', COMPLETED_AT: '2026-12-26T05:00:00Z' } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /::warning::Job sec-warnings/);
});
