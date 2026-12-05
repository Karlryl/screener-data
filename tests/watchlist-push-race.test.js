'use strict';
/**
 * tests/watchlist-push-race.test.js — two writers of watchlist.json, one row per symbol.
 *
 * FINDING (05.12.2026, CBIO/IBEX/NVCT): smallcap-pull.yml (Saturday hand-back) appended three
 * rows at the end of watchlist.json and pushed; the daily run, checked out earlier, inserted the
 * same symbols in ticker order and integrated the push with `git rebase origin/main`. The two
 * inserts are separate hunks, so git merged both cleanly and each symbol stood twice
 * (R1-SK-010 red, the next daily run stops in its blocking lane).
 *
 * The watcher runs the REAL push blocks, cut from both workflow files, against a local bare
 * remote: one writer pushes first, the other integrates. After the race the remote must hold
 * one row per symbol with the merge rule of scripts/dedup-watchlist.js. A control run with the
 * dedup call removed shows the race itself still produces two rows (mechanism, and proof that
 * the watcher can turn red).
 *
 * FOLLOW-UP (blind review of #174): when the rebase drops the run's own commit as already
 * upstream, HEAD is another writer's commit; the dedup must then land as a separate commit, never
 * as --amend (that rewrote the foreign tip, every push was rejected, the step went red). And a
 * failed dedup in smallcap-pull.yml still pushes the reconcile but ends the step red.
 *
 * Run: node tests/watchlist-push-race.test.js   (Exit 0/1)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DEDUP = path.join(ROOT, 'scripts', 'dedup-watchlist.js');
let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.error('FAIL   ' + name + '\n       ' + (e && e.stack || e)); }
}

/** The `run: |` body of a named step, dedented. */
function runBody(workflow, marker) {
  const text = fs.readFileSync(path.join(ROOT, '.github', 'workflows', workflow), 'utf8').replace(/\r\n/g, '\n');
  const lines = text.slice(text.indexOf(marker)).split('\n');
  assert.ok(text.includes(marker), 'step not found: ' + marker);
  const r = lines.findIndex((l) => /^\s+run: \|\s*$/.test(l));
  const indent = lines[r + 1].match(/^ */)[0].length;
  const body = [];
  for (let i = r + 1; i < lines.length; i++) {
    if (lines[i].trim() && lines[i].match(/^ */)[0].length < indent) break;
    body.push(lines[i].slice(indent));
  }
  return body.join('\n');
}
const DAILY = runBody('daily-pull.yml', '- name: Commit Snapshots');
const SMALLCAP = runBody('smallcap-pull.yml', '- name: Commit aufgeraeumte Small-Cap-Liste');

// Git for Windows' bash first: a bare `bash` on Windows can be the WSL launcher.
const BASH = (() => {
  const kandidaten = process.platform === 'win32'
    ? ['C:/Program Files/Git/usr/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe', 'bash'] : ['bash'];
  for (const k of kandidaten) {
    try { execFileSync(k, ['-c', 'exit 0'], { stdio: 'ignore' }); return k; } catch (e) { /* next */ }
  }
  return assert.fail('no bash found: the race cannot be measured, and a silent skip would look like a pass');
})();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wlrace-'));
const GITCFG = path.join(TMP, 'gitconfig');
fs.writeFileSync(GITCFG, '[user]\n\tname = t\n\temail = t@t\n[core]\n\tautocrlf = false\n');
const ENV = Object.assign({}, process.env, {
  GIT_CONFIG_GLOBAL: GITCFG, GIT_CONFIG_NOSYSTEM: '1', VEROEFFENTLICHEN: 'true',
  PATH: [path.dirname(process.execPath), path.dirname(BASH), process.env.PATH || process.env.Path || ''].join(path.delimiter),
});
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const bash = (cwd, script) => execFileSync(BASH, ['-e', '-c', script], { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const write = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj, null, 2));
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const row = (t) => ({ ticker: t, yahoo_symbol: t, name: t + ' Inc', exchange_hint: 'US' });
const DISCOVERY = { ticker: 'CBIO', yahoo_symbol: 'CBIO', name: 'Crescent Biopharma, Inc.', exchange_hint: 'NasdaqCM',
  added_via: 'nasdaq-trader,sec-edgar', added_at: '2026-12-05T15:34:24.741Z', missingSnapshotSince: '2026-12-05T16:36:28.813Z' };
const HANDBACK = { ticker: 'CBIO', yahoo_symbol: 'CBIO', name: 'Crescent Biopharma, Inc. - Common Stock', exchange_hint: 'US',
  added_via: 'smallcap-band-exit', added_at: '2026-12-05T15:27:38.848Z' };
const BEFORE = ['B00', 'B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B07'];
const AFTER = ['D00', 'D01', 'D02', 'D03', 'D04', 'D05', 'D06', 'D07'];

/** Bare remote plus a seeded main; returns the remote path. @param {string} dir work dir @param {object[]} stocks watchlist rows */
function seedRemote(dir, stocks) {
  const remote = path.join(dir, 'remote.git');
  git(dir, 'init', '-q', '--bare', '-b', 'main', remote);
  const seed = path.join(dir, 'seed');
  git(dir, 'clone', '-q', remote, seed);
  git(seed, 'checkout', '-q', '-b', 'main');
  fs.mkdirSync(path.join(seed, 'scripts'));
  fs.writeFileSync(path.join(seed, 'scripts', 'dedup-watchlist.js'),
    'process.exitCode = require(' + JSON.stringify(DEDUP) + ').main(process.argv.slice(2));\n');
  write(path.join(seed, 'watchlist.json'), { stocks, lastUniverseRefresh: '2026-12-04T03:27:09.885Z' });
  write(path.join(seed, 'watchlist-smallcap.json'), { stocks: [row('CBIO'), row('S1')] });
  git(seed, 'add', '-A'); git(seed, 'commit', '-q', '-m', 'seed'); git(seed, 'push', '-q', '-u', 'origin', 'main');
  return remote;
}

/**
 * Seed a remote, let both writers add CBIO, push in `order`, return the remote watchlist rows.
 * @param {string[]} order writers in push order ('daily', 'smallcap')
 * @param {string} [ersatz] command that replaces the dedup call ('true' = control without dedup, 'false' = dedup fails)
 * @param {string} [rot] writer whose block must exit non-zero
 */
function race(order, ersatz, rot) {
  const dir = fs.mkdtempSync(path.join(TMP, 'r-'));
  const remote = seedRemote(dir, [...BEFORE, ...AFTER].map(row));

  const daily = path.join(dir, 'daily'); const smallcap = path.join(dir, 'smallcap');
  git(dir, 'clone', '-q', remote, daily); git(dir, 'clone', '-q', remote, smallcap);
  // Daily discovery: refresh-universe.js writes the list sorted by ticker.
  const d = read(path.join(daily, 'watchlist.json'));
  d.stocks = [...d.stocks, DISCOVERY].sort((a, b) => a.ticker.localeCompare(b.ticker));
  write(path.join(daily, 'watchlist.json'), d);
  // Small-cap hand-back: reconcile-smallcap.js appends at the end.
  const m = read(path.join(smallcap, 'watchlist.json'));
  m.stocks.push(HANDBACK);
  write(path.join(smallcap, 'watchlist.json'), m);
  write(path.join(smallcap, 'watchlist-smallcap.json'), { stocks: [row('S1')] });

  const strip = (s) => (ersatz ? s.replace(/node scripts\/dedup-watchlist\.js/g, ersatz) : s);
  for (const w of order) {
    const lauf = () => bash(w === 'daily' ? daily : smallcap, strip(w === 'daily' ? DAILY : SMALLCAP));
    if (w === rot) assert.throws(lauf, undefined, w + ' block ended green although the dedup failed');
    else lauf();
  }
  return JSON.parse(git(dir, '--git-dir', remote, 'show', 'main:watchlist.json')).stocks;
}

/**
 * The writer's own change is already upstream (another writer pushed the identical patch) and
 * origin/main already holds a CBIO duplicate. The rebase drops the writer's commit; the block
 * must still push a merged row on top of the foreign tip without rewriting it.
 * @param {'daily'|'smallcap'} w writer whose real push block runs
 * @returns {{stocks: object[], fremdErhalten: boolean}} remote rows, whether the foreign tip is an ancestor of main
 */
function droppedOwnCommit(w) {
  const dir = fs.mkdtempSync(path.join(TMP, 'd-'));
  const remote = seedRemote(dir, [...BEFORE, ...AFTER].map(row));
  const mine = path.join(dir, 'mine'); const other = path.join(dir, 'other');
  git(dir, 'clone', '-q', remote, mine); git(dir, 'clone', '-q', remote, other);
  const change = (cwd) => (w === 'daily'
    ? fs.writeFileSync(path.join(cwd, 'data.txt'), 'same bytes\n')
    : write(path.join(cwd, 'watchlist-smallcap.json'), { stocks: [row('S1')] }));
  change(other);
  git(other, 'add', '-A'); git(other, 'commit', '-q', '-m', 'same patch');
  const o = read(path.join(other, 'watchlist.json'));
  o.stocks = [...o.stocks, DISCOVERY, HANDBACK];
  write(path.join(other, 'watchlist.json'), o);
  git(other, 'add', '-A'); git(other, 'commit', '-q', '-m', 'duplicate from a writer without dedup');
  git(other, 'push', '-q', 'origin', 'main');
  const fremd = git(other, 'rev-parse', 'HEAD').trim();
  change(mine);
  bash(mine, w === 'daily' ? DAILY : SMALLCAP);
  let fremdErhalten = true;
  try { git(dir, '--git-dir', remote, 'merge-base', '--is-ancestor', fremd, 'main'); } catch (e) { fremdErhalten = false; }
  return { stocks: JSON.parse(git(dir, '--git-dir', remote, 'show', 'main:watchlist.json')).stocks, fremdErhalten };
}

function expectOneMerged(stocks) {
  const cbio = stocks.filter((s) => s.yahoo_symbol === 'CBIO');
  assert.equal(cbio.length, 1, 'CBIO stands ' + cbio.length + ' times after the race');
  assert.equal(cbio[0].added_at, HANDBACK.added_at, 'the earlier added_at must win');
  assert.equal(cbio[0].added_via, 'smallcap-band-exit,nasdaq-trader,sec-edgar');
  assert.ok(!('missingSnapshotSince' in cbio[0]), 'missingSnapshotSince kept although the hand-back row had none');
  assert.equal(stocks.length, BEFORE.length + AFTER.length + 1, 'other rows lost or duplicated');
}

test('mechanism (control): without the dedup call the rebase merges both rows', () => {
  const cbio = race(['smallcap', 'daily'], 'true').filter((s) => s.yahoo_symbol === 'CBIO');
  assert.equal(cbio.length, 2, 'the race no longer reproduces; the watcher below would measure nothing');
});
test('hand-back pushed first, daily run integrates: one CBIO row', () => expectOneMerged(race(['smallcap', 'daily'])));
test('daily run pushed first, hand-back integrates: one CBIO row', () => expectOneMerged(race(['daily', 'smallcap'])));
for (const w of ['daily', 'smallcap']) {
  test(w + ': own commit dropped by the rebase, origin holds a duplicate: separate dedup commit, foreign tip kept', () => {
    const r = droppedOwnCommit(w);
    assert.ok(r.fremdErhalten, 'the foreign tip was rewritten');
    expectOneMerged(r.stocks);
  });
}
test('smallcap: a failed dedup still pushes the reconcile, then the step is red', () => {
  const stocks = race(['daily', 'smallcap'], 'false', 'smallcap');
  assert.equal(stocks.filter((s) => s.yahoo_symbol === 'CBIO').length, 2, 'control: without dedup both rows stay');
  assert.equal(stocks.length, BEFORE.length + AFTER.length + 2, 'the reconcile push did not land');
});

test('dedup-watchlist: unchanged file is not rewritten, invalid file exits 1', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'u-'));
  const f = path.join(dir, 'watchlist.json');
  write(f, { stocks: [row('A'), row('B')] });
  const before = fs.readFileSync(f, 'utf8');
  const log = console.log; console.log = () => {};
  try {
    assert.equal(require(DEDUP).main(['--watchlist', f]), 0);
    assert.equal(fs.readFileSync(f, 'utf8'), before);
    fs.writeFileSync(f, '{"x":1}');
    const err = console.error; console.error = () => {};
    try { assert.equal(require(DEDUP).main(['--watchlist', f]), 1); } finally { console.error = err; }
  } finally { console.log = log; }
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
