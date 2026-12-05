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

test('scoring job: swaps in the merge watchlist before the first reader', () => {
  const s = steps('scoring');
  const fetch = idx(s, (x) => /name: merge-handoff\n/.test(x.text) && /download-artifact/.test(x.text)
    && /path: \$\{\{ runner\.temp \}\}\/merge-handoff\n/.test(x.text), 'merge-handoff download into runner.temp');
  const swap = idx(s, (x) => /node scripts\/adopt-merge-watchlist\.js --from "\$RUNNER_TEMP\/merge-handoff\/outputs\/merge-watchlist\.json" --to watchlist\.json/.test(x.text), 'adopt step');
  assert.ok(fetch < swap, 'download must precede the swap');
  assert.ok(!/continue-on-error/.test(s[swap].text), 'the swap step falls back by itself; it must not hide a crash');
  const readers = /live-universum-gate\.js|run-screener\.js|write-excluded-list\.js|write-filter-universe\.js|write-bewertung-export\.js|write-findash-export\.js/;
  const first = idx(s, (x) => readers.test(x.text), 'first watchlist reader');
  assert.ok(swap < first, 'step "' + s[first].name + '" reads the watchlist before the swap: it would score the run-start watchlist');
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
