'use strict';
// Run standalone: node tests/old-sources-files.test.js (exit 0 green, 1 red).
// The four files of the old sources (scripts/old-sources-files.js): the real steps on 32 real US listings of 2026-12-19, in a copy
// of the checkout, and the comparison with an export of the same sources.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { FILES, steps, copyCheckout, build, compare } = require('../scripts/old-sources-files.js');
const { SIDE } = require('../scripts/official-export-check.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');

const ROOT = path.join(__dirname, '..'), F = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures/official-poison/firms.json.gz'))));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'old-sources-')), at = (...p) => path.join(TMP, ...p), read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
let failed = 0;
const check = (name, fn) => { try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).slice(0, 700)); } };

// A checkout of its own with the 32 listings as its snapshots.
copyCheckout(ROOT, at('root'));
fs.rmSync(at('root/snapshots'), { recursive: true, force: true }); fs.rmSync(at('root/snapshots-smallcap'), { recursive: true, force: true }); fs.mkdirSync(at('root/snapshots'));
for (const [t, s] of Object.entries(F.raw)) fs.writeFileSync(at('root/snapshots', safeSnapshotFilename(t)), JSON.stringify(s));
const COVERAGE = { schema: 'coverage-status/v1', status: 'ok', generated_at: F.asOf + 'T10:00:00.000Z' };
fs.mkdirSync(at('root/outputs')); fs.writeFileSync(at('root/outputs/coverage-status.json'), JSON.stringify(COVERAGE));
Object.assign(process.env, { RUN_DATE_UTC: F.asOf, W21_SMALLCAP_SPLIT: '1' });
const run = (more = {}) => build({ root: at('root'), prices: path.join(ROOT, 'prices'), work: at('work'), out: at(SIDE.name), ...more });

check('the real steps write four files of one run and leave the checkout as it was', () => {
  const before = fs.readdirSync(at('root')).join(), snapshots = fs.readdirSync(at('root/snapshots')).join(), state = fs.readdirSync(at('root/data-health')).map((f) => fs.statSync(at('root/data-health', f)).mtimeMs).join();
  process.env.W17_OFFICIAL_ONLY = '1'; // must not reach the steps
  try { assert.deepEqual(run().sort(), [...SIDE.files].sort()); } finally { delete process.env.W17_OFFICIAL_ONLY; }
  const files = Object.keys(FILES).map((f) => read(at(SIDE.name, f)));
  assert.equal(new Set(files.map((f) => f.generated_at)).size, 1); assert.ok(files.every((f) => f.figuresSource === undefined));
  assert.equal(read(at(SIDE.name, 'universum.json')).rows.length, Object.keys(F.raw).length);
  assert.ok(read(at(SIDE.name, 'universum.json')).rows.some((r) => Number.isFinite(r.pe)));
  assert.ok(read(at(SIDE.name, 'index.json')).coverage, 'the state of the pull is that of the day');
  assert.equal(fs.readdirSync(at('root')).join(), before); assert.equal(fs.readdirSync(at('root/snapshots')).join(), snapshots);
  assert.equal(fs.readdirSync(at('root/data-health')).map((f) => fs.statSync(at('root/data-health', f)).mtimeMs).join(), state);
});
check('compare: the export of the same run is equal but for its time; one figure and one row are named', () => {
  const v1 = at('work/outputs/findash-export/v1'), universe = path.join(v1, FILES['universum.json']), index = path.join(v1, 'index.json');
  fs.writeFileSync(index, JSON.stringify({ ...read(index), generated_at: 'later' }));
  const same = compare(at(SIDE.name), v1); assert.deepEqual(same.differs, []); assert.ok(same.compared > 300);
  const u = read(universe), t = u.rows[0].t; u.rows[0].pe = 1.23; u.rows.pop(); fs.writeFileSync(universe, JSON.stringify(u));
  const { differs } = compare(at(SIDE.name), v1);
  assert.equal(differs.length, 2, differs.join('\n')); assert.ok(differs.some((d) => d.startsWith(`universum.json.rows.${t}.pe: `) && d.endsWith('against 1.23')));
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts/old-sources-files.js'), '--compare', at(SIDE.name), v1], { encoding: 'utf8' });
  assert.equal(cli.status, 1); assert.match(cli.stdout, /2 differ/);
});
check('a failed step leaves no folder, not even the one of before, and another name is refused', () => {
  assert.throws(() => run({ work: at('work2'), prices: at('no-such-store') }), /write-preisschritt-export\.js ended with 1/);
  assert.ok(!fs.existsSync(at(SIDE.name)));
  assert.throws(() => run({ out: at('v1') }), /has to be named/); assert.throws(() => run(), /is not empty/);
});
check('workflow: the steps are those of the daily run in its order, behind a switch of their own that is on before W17_SWITCH', () => {
  const text = fs.readFileSync(path.join(ROOT, '.github/workflows/daily-pull.yml'), 'utf8').replace(/\r\n/g, '\n'), day = text.split(/\n(?= {6}- )/).filter((s) => !/old-sources-files/.test(s)).join('\n');
  const places = steps('r', 'p').map(([script]) => day.search(new RegExp(`\\bnode ${script.replaceAll('.', '\\.')}(?! --check)`)));
  assert.ok(places.every((p, i) => p > 0 && (i === 0 || p > places[i - 1])), places.join());
  const value = (k) => new RegExp(`\\n {6}${k}: '([01])'\\n`).exec(text)[1];
  assert.ok(value('W17_SWITCH') === '0' || value('W17_SIDE_FILES') === '1', 'the running measurement would lose its files');
  const own = text.split(/\n(?= {6}- )/).filter((s) => /node scripts\/old-sources-files\.js/.test(s));
  assert.equal(own.length, 2); assert.ok(own.every((s) => /if: env\.W17_SIDE_FILES == '1'/.test(s) && /continue-on-error: true/.test(s)));
  assert.ok(text.indexOf(own[0]) < text.indexOf('- name: Official figures only')); assert.match(own[1], /W17_OFFICIAL_ONLY != '1'/);
});
fs.rmSync(TMP, { recursive: true, force: true }); // links are removed, not followed
console.log(failed ? failed + ' FAILED' : 'all green');
process.exit(failed ? 1 : 0);
