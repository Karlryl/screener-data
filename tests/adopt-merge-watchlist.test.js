'use strict';
/**
 * tests/adopt-merge-watchlist.test.js: the scoring job scores with the merge job's watchlist.
 *
 * FINDING (05.12.2026, run 47534897135): discovery added CPAC and IFS in prep and the pull fetched
 * them, but the scoring job checked out the run-start commit and filtered the snapshots by its
 * older watchlist.json; the new firms reached the boards one run later.
 *
 * Pinned on the thing itself, in daily-pull.yml: the merge job copies watchlist.json into the
 * merge-handoff artifact after its commit, and the scoring job swaps it in before the first step
 * that reads the watchlist. Plus the fail-closed fallback of scripts/adopt-merge-watchlist.js.
 *
 * Run: node tests/adopt-merge-watchlist.test.js   (Exit 0/1)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { adopt, MIN_ROWS } = require('../scripts/adopt-merge-watchlist.js');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.error('FAIL   ' + name + '\n       ' + (e && e.stack || e)); }
}

const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'daily-pull.yml'), 'utf8').replace(/\r\n/g, '\n');
/** Steps of a top-level job as [{name, text}] in file order. @param {string} job job id */
function steps(job) {
  const start = yml.indexOf('\n  ' + job + ':\n');
  assert.ok(start >= 0, 'job not found: ' + job);
  const rest = yml.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z][\w-]*:\n/);
  const body = next >= 0 ? rest.slice(0, next + 1) : rest;
  return body.split(/\n      - (?=name:|uses:|run:)/).slice(1)
    // Comment lines belong to the next step in the file and name readers in prose: drop them.
    .map((text) => text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n'))
    .map((text) => ({ name: (text.match(/^name: (.*)/) || [, ''])[1], text }));
}
const idx = (list, pred, what) => {
  const i = list.findIndex(pred);
  assert.ok(i >= 0, 'step not found: ' + what);
  return i;
};

test('merge job: copies its watchlist into merge-handoff after the data commit', () => {
  const m = steps('merge');
  const commit = idx(m, (s) => s.name === 'Commit Snapshots', 'Commit Snapshots');
  const copy = idx(m, (s) => /cp watchlist\.json outputs\/merge-watchlist\.json/.test(s.text), 'copy of watchlist.json');
  const upload = idx(m, (s) => /name: merge-handoff\n/.test(s.text) && /upload-artifact/.test(s.text), 'merge-handoff upload');
  assert.ok(commit < copy && copy < upload, 'order must be Commit Snapshots -> copy -> upload');
  assert.match(m[upload].text, /\n\s+outputs\/merge-watchlist\.json\n/, 'merge-handoff does not carry outputs/merge-watchlist.json');
});

test('merge job: the copy is gone before outputs/ is mirrored to gh-pages', () => {
  const m = steps('merge');
  const upload = idx(m, (s) => /name: merge-handoff\n/.test(s.text) && /upload-artifact/.test(s.text), 'merge-handoff upload');
  const rm = idx(m, (s) => /\n\s+run: rm -f outputs\/merge-watchlist\.json\n/.test(s.text), 'removal of outputs/merge-watchlist.json');
  assert.ok(rm > upload, 'the removal must follow the upload');
  assert.match(m[rm].text, /\n\s+if: always\(\)\n/, 'the removal must also run after a failed upload');
  // Every step that copies outputs/ somewhere (the Pages deploy: cp -r ../outputs/.) must come after the removal.
  const publish = m.map((s, i) => (/cp -r \.\.\/outputs\//.test(s.text) ? i : -1)).filter((i) => i >= 0);
  assert.ok(publish.length, 'the Pages deploy no longer copies outputs/: re-check where the copy could leak');
  for (const i of publish) assert.ok(i > rm, 'step "' + m[i].name + '" publishes outputs/ while merge-watchlist.json is still there');
});

test('scoring job: swaps in the merge watchlist before any node step, restores it after the last reader', () => {
  const s = steps('scoring');
  const fetch = idx(s, (x) => /name: merge-handoff\n/.test(x.text) && /download-artifact/.test(x.text)
    && /path: \$\{\{ runner\.temp \}\}\/merge-handoff\n/.test(x.text), 'merge-handoff download into runner.temp');
  const swap = idx(s, (x) => /node scripts\/adopt-merge-watchlist\.js --from "\$RUNNER_TEMP\/merge-handoff\/outputs\/merge-watchlist\.json" --to watchlist\.json/.test(x.text), 'adopt step');
  assert.ok(fetch < swap, 'download must precede the swap');
  assert.ok(!/continue-on-error/.test(s[swap].text), 'the swap step falls back by itself; it must not hide a crash');
  // Any node step may read watchlist.json, directly or through a required module: none before the swap.
  const first = idx(s, (x) => /(^|[\s;&|(])node\s/m.test(x.text.replace(/^name: .*/, '')), 'first node step');
  assert.equal(first, swap, 'step "' + s[first].name + '" runs node before the swap: it would see the run-start watchlist');
  // The swapped tracked file goes back after every reader and before the vintage rebase (--autostash).
  const restore = idx(s, (x) => /\n\s+run: git checkout -- watchlist\.json\n/.test(x.text), 'restore of watchlist.json');
  assert.match(s[restore].text, /\n\s+if: always\(\)\n/, 'the restore must also run after a failed step');
  const readers = /run-screener\.js|write-excluded-list\.js|write-filter-universe\.js|write-bewertung-export\.js|adopt-merge-watchlist\.js/;
  s.forEach((x, i) => { if (readers.test(x.text)) assert.ok(i < restore, 'step "' + x.name + '" reads watchlist.json after the restore'); });
  const rebases = s.map((x, i) => (/rebase --autostash/.test(x.text) ? i : -1)).filter((i) => i >= 0);
  assert.ok(rebases.length, 'no autostash rebase found: re-check what the restore protects');
  for (const i of rebases) assert.ok(i > restore, 'step "' + s[i].name + '" rebases with the swapped watchlist.json in the tree');
});

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'adoptwl-'));
const rows = (n, p = 'T') => ({ stocks: Array.from({ length: n }, (_, i) => ({ ticker: p + i, yahoo_symbol: p + i })) });
const put = (name, v) => { const f = path.join(TMP, name); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); return f; };
const quiet = () => { const lines = []; return { lines, log: (l) => lines.push(l) }; };

test('adopt: a plausible merge watchlist replaces the checkout byte for byte, added names are logged', () => {
  const to = put('wl-a.json', rows(MIN_ROWS));
  const neu = rows(MIN_ROWS); neu.stocks.push({ ticker: 'CPAC', yahoo_symbol: 'CPAC' }, { ticker: 'IFS', yahoo_symbol: 'IFS' });
  const from = put('merge-a.json', neu);
  const q = quiet();
  const r = adopt({ from, to, log: q.log });
  assert.equal(r.adopted, true);
  assert.deepEqual(r.added, ['CPAC', 'IFS']);
  assert.equal(fs.readFileSync(to, 'utf8'), fs.readFileSync(from, 'utf8'));
  assert.match(q.lines.join('\n'), /2 added \(CPAC, IFS\)/);
});

for (const [name, content, why] of [
  ['missing', null, /is missing/],
  ['not JSON', '{"stocks": [', /not a readable watchlist/],
  ['wrong shape', '{"x":1}', /not a readable watchlist/],
  ['too small', rows(MIN_ROWS - 1), /199 rows/],
]) {
  test('adopt: ' + name + ' keeps the checkout watchlist with a ::warning::', () => {
    const to = put('wl-' + name + '.json', rows(MIN_ROWS));
    const before = fs.readFileSync(to, 'utf8');
    const from = content === null ? path.join(TMP, 'nope.json') : put('merge-' + name + '.json', content);
    const q = quiet();
    const r = adopt({ from, to, log: q.log });
    assert.equal(r.adopted, false);
    assert.equal(fs.readFileSync(to, 'utf8'), before, 'checkout watchlist changed');
    assert.match(q.lines.join('\n'), /^::warning::/);
    assert.match(r.reason, why);
  });
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
