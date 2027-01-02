'use strict';
// tests/scoring-step-limits.test.js: no step can use up the time of the deploy and the board commit in the job scoring (reading of 2026-12-28, P1-3). A step without a
// limit of its own is allowed only by name below: those are older than this rule. Every other one needs timeout-minutes and continue-on-error, so a new step without them goes red.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawnSync } = require('node:child_process');
const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'daily-pull.yml'), 'utf8').replace(/\r\n/g, '\n');
const scoring = yml.slice(yml.indexOf('\n  scoring:\n'), yml.indexOf('\n  druckenmiller-guard:\n')), steps = scoring.split(/\n(?= {6}- )/).slice(1).map((text) => ({ text: text.split(/\n {6}#/)[0].trimEnd(), name: (/^ {6}- name: (.*)/.exec(text) || [])[1] || text.split('\n')[0] }));

/** Steps of main before this rule. Nothing is added here: a new step gets a limit. */
const OLDER = ['Checkout', 'Setup Node', 'Install dependencies', 'Download Snapshots Artifact', 'Restore Coverage-Floor Baseline (_last_good_disk.json)', 'Live-Universum-Gate (score.integration/quality-board/phase/score-breakdown/acceleration-invariance/anchors.rank)',
  'Gate-Ergebnis belegen (T147)', 'Download merge→scoring handoff (ath-state + macro-regime + coverage-status)', 'Restore SEC board quarters', 'Save SEC board quarters', 'Restore Small-Cap Store (5.2 WEG 1b, isoliert von smallcap-pull.yml)', 'A1/K1 SEC-GAAP-OpInc bevorzugen + ehrliche opIncSource-Etiketten',
  'Upload OpInc-Source-Diff (Beweiskette A1/K1)', 'FCF TTM apply (one margin for all boards)', 'Upload FCF TTM apply counts', 'Run Hypergrowth Screener', 'Save Coverage-Floor Baseline (_last_good_disk.json)', 'Price store of the current pull for the card fields (fail-soft)', 'Value open-items (factor 3, sticky)',
  'Build findash-export v1', 'Verify findash-export v1 schema (contract gate)', 'Build rule40 board (additive, fail-soft)', 'Verify rule40 board (additive, fail-soft)', 'Build and check filter universe (additive, fail-soft)', 'Build and check bewertung (additive, fail-soft)', 'Build and check preisschritt (additive, fail-soft)',
  'Download Druckenmiller-Ledger (Schreiber-Eingang)', 'Druckenmiller-Export schreiben (fail-soft)', 'Druckenmiller-Export pruefen (fail-soft, schreibt _FAILED.json)', 'Upload Druckenmiller-Export (Waechter-Eingang)', 'Oeffentlicher-Baum-Waechter', 'Deploy Scoring Output to GitHub Pages', 'Write board-history vintage (2.3)',
  'Write newcomer log (S0.2)', 'Snapshot ticker map', 'Commit board-history vintage to main', 'Publish board-history vintages to public data channel (F-17a)', 'Verify small-cap split (all lists or none)', 'Value gate verdict (structural checks stay loud)'];
/** Limit of a step in minutes: a whole number, for GitHub reads 0.5 as 0, which is no limit. */
const limitOf = (s) => Number((/\n {8}timeout-minutes: ([1-9]\d*)(?= *(?:#.*)?(?:\n|$))/.exec(s.text) || [])[1]) || null;
const soft = (s) => /\n {8}continue-on-error: true(\n|$)/.test(s.text), isSec = (s) => /sec-(latest-report|quarter-series|official-view)|v1\/sec\b/.test(s.text);
const problems = (list) => list.filter((s) => !OLDER.includes(s.name)).flatMap((s) => [...(limitOf(s) ? [] : [s.name + ': no limit']), ...(soft(s) ? [] : [s.name + ': its failure stops the job'])]);

test('every step of scoring that is not older than this rule has a limit in whole minutes and an error path', () => {
  assert.deepEqual(problems(steps), []);
  assert.equal(new Set(steps.map((s) => s.name)).size, steps.length, 'no second step under the name of an older one');
  assert.deepEqual(steps.filter((s) => isSec(s) && OLDER.includes(s.name)).map((s) => s.name), [], 'none of the official SEC figures counts as older');
  // The rule itself: a new step without a limit, with half a minute, or one that stops the job is seen.
  const added = (lines) => problems([{ name: 'Something new', text: ['      - name: Something new', ...lines].join('\n') }]).length;
  assert.deepEqual([added(['        run: node new.js']), added(['        continue-on-error: true', '        timeout-minutes: 0.5']), added(['        timeout-minutes: 2', '        run: node new.js']), added(['        continue-on-error: true', '        timeout-minutes: 2'])], [2, 1, 1, 0]);
});

test('the limits of the official SEC figures fit into the job beside its longest run, the other limits and a reserve', () => {
  const sec = steps.filter(isSec), sum = sec.reduce((a, s) => a + limitOf(s), 0), cap = Number(/\n {4}timeout-minutes: (\d+)\n/.exec(scoring)[1]), named = (n) => limitOf(steps.find((s) => s.name.startsWith(n)));
  assert.deepEqual([sec.length, sum], [7, 7]);
  // 30: the longest run without the SEC refresh and without these steps, 29.9 minutes (17.12.2026, run 50009832444).
  assert.ok(cap >= 30 + named('Refresh reported US board quarters') + named('Build and check Umsatzwachstum') + named('Board quarter lag watcher') + named('Board quarter lag watcher verdict') + sum + 5, 'cap of the job: ' + cap);
  for (const s of sec.filter((x) => / run: \|/.test(x.text) && x.text.includes('node '))) assert.match(s.text, /timeout -k 5 45 node scripts\//, s.name + ': stopped before the limit of the step, so its warning still comes');
  for (const s of sec.filter((x) => x.text.includes('download-artifact'))) assert.match(s.text, /\n {10}path: \$\{\{ runner\.temp \}\}\/sec-[a-z]+$/, s.name + ': nothing unchecked arrives in the published tree');
  assert.ok(steps.indexOf(sec.at(-1)) < steps.findIndex((s) => s.name === 'Deploy Scoring Output to GitHub Pages'));
});

// As in tests/ghpages-deploy-loops.test.js: a missing bash fails the test, an unexecuted guard is no all-clear.
const BASH = [process.env.BASH, 'bash', path.join('C:', 'Program Files', 'Git', 'bin', 'bash.exe')].filter(Boolean).find((b) => spawnSync(b, ['-c', 'timeout 5 true']).status === 0);
test('a check that hangs, a file cut off on the way and a refused folder leave nothing unchecked in the published tree', () => {
  assert.ok(BASH, 'bash with timeout');
  const run = (step, code, arrived, files) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-steps-')), at = (f) => path.join(dir, f);
    try {
      for (const f of files) { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), '{}'); }
      fs.mkdirSync(at('tmp'), { recursive: true }); fs.writeFileSync(at('node.sh'), code === 'hang' ? 'sleep 30\n' : 'exit ' + code + '\n');
      const s = steps.find((x) => x.name.startsWith(step)), text = s.text.split('\n        run: |\n')[1].replace(/^ {10}/gm, '').replace(/timeout -k 5 45 node/g, 'timeout -k 1 1 bash ./node.sh'), from = Date.now();
      const r = spawnSync(BASH, ['-e', '-c', text], { cwd: dir, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: 'tmp', RUN_DATE_UTC: '2026-12-29', ARRIVED: arrived } });
      const all = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(d, e.name)) : [path.relative(at('outputs/findash-export/v1'), path.join(d, e.name)).replace(/\\/g, '/')])) : []);
      assert.ok(Date.now() - from < 15000, step + ' ends by itself');
      return [r.status, all(at('outputs/findash-export/v1')).sort().join(), r.stdout.includes('::warning::'), fs.existsSync(at('tmp/sec-quarters-refused'))];
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
  const box = ['tmp/sec-report/latest-report.json'], quarters = ['tmp/sec-quarters/index.json', 'tmp/sec-quarters/0000000001-A.json'], view = ['tmp/sec-view/official-view.json'];
  assert.deepEqual([run('Check newest SEC reports', 0, '', box), run('Check newest SEC reports', 1, '', box), run('Check newest SEC reports', 'hang', '', box), run('Check newest SEC reports', 1, '', [])], [[0, 'sec/latest-report.json', false, false], [0, '', true, false], [0, '', true, false], [0, '', true, false]]);
  assert.deepEqual([run('Check official SEC quarters', 0, 'success', quarters), run('Check official SEC quarters', 1, 'success', quarters), run('Check official SEC quarters', 3, 'success', quarters), run('Check official SEC quarters', 'hang', 'success', quarters)], [[0, 'sec/quarters/0000000001-A.json,sec/quarters/index.json', false, false], [0, '', true, false], [0, '', true, true], [0, '', true, false]]);
  assert.deepEqual(run('Check official SEC quarters', 3, 'failure', quarters), [0, '', true, false], 'a folder cut off on the way is missing, not refused: no withdrawal');
  assert.deepEqual([run('Check list of official figures', 0, 'success', view), run('Check list of official figures', 0, 'success', []), run('Check list of official figures', 1, 'success', view), run('Check list of official figures', 'hang', 'success', view), run('Check list of official figures', 0, 'failure', view)], [[0, 'sec/official-view.json', false, false], [0, '', false, false], [0, '', true, false], [0, '', true, false], [0, '', false, false]]);
});
