'use strict';
// tests/annual-report-readings-input.test.js: the store build reads every file of annual report readings (W17). Until 28.12.2026 it read the first
// file only: Trupanion (an insurer) and Exzeo had a board by their code alone, Fiserv, NIQ and Corcept had none, although all five had been read twice.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawnSync } = require('node:child_process');
const ROOT = path.join(__dirname, '..'), CONFIGS = path.join(ROOT, 'configs'), SCRIPT = path.join(ROOT, 'scripts', 'annual-report-readings-input.js');
const { boardEvidence } = require('../lib/official-admission.js');
const { mergeForGate, forAdmissionGate } = require('../lib/annual-report-readings.js');
const { FILES, NOT_READ, unnamedFiles } = require('../scripts/annual-report-readings-input.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'readings-input-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), put = (name, x) => { const f = path.join(TMP, name); fs.writeFileSync(f, JSON.stringify(x)); return f; };
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

const FIRMS = { '0000798354': ['7389', ['financials']], '0002054696': ['7370', ['software-comm-services']], '0001088856': ['2834', ['health-care']], '0001371285': ['6324', []], '0001873951': ['7372', []] };
test('live path: Fiserv, NIQ and Corcept have their board, Trupanion and Exzeo none, although their code alone would give one', () => {
  const out = path.join(TMP, 'live.json'), r = run('--dates', put('dates.json', Object.keys(FIRMS).map((cik) => ({ cik }))), '--out', out);
  assert.equal(r.status, 0, r.stderr);
  const gate = json(out), release = json(path.join(CONFIGS, 'sic-code-release.json'));
  for (const [cik, [sic, boards]] of Object.entries(FIRMS)) {
    assert.ok(gate[cik], cik + ' has no reading');
    const got = boardEvidence({ sic, release, reading: gate[cik], annualReports: [gate[cik].readers[0].accn] });
    assert.deepEqual(got.reasons.length ? [] : got.boards, boards, cik + ' ' + got.reasons.join(','));
  }
  for (const cik of ['0001371285', '0001873951']) assert.equal(boardEvidence({ sic: FIRMS[cik][0], release, reading: null }).boards.length, 1, cik + ' by its code alone');
});

test('every file of readings in configs is read or named with the reason why not; a new one stops the step', () => {
  const found = fs.readdirSync(CONFIGS).filter((f) => f.endsWith('.json') && json(path.join(CONFIGS, f))?.schema === 'annual-report-readings/v1').sort();
  assert.ok(found.length >= 2); assert.deepEqual([...FILES, ...Object.keys(NOT_READ)].sort(), found);
  assert.equal(new Set([...FILES, ...Object.keys(NOT_READ)]).size, found.length); for (const why of Object.values(NOT_READ)) assert.ok(why.length > 20);
  assert.deepEqual(unnamedFiles(CONFIGS), []);
  const dir = path.join(TMP, 'configs'); fs.mkdirSync(dir);
  for (const f of FILES) fs.copyFileSync(path.join(CONFIGS, f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, 'other.json'), '{"schema":"other/v1"}'); fs.writeFileSync(path.join(dir, 'list.json'), '[]'); assert.deepEqual(unnamedFiles(dir), []);
  fs.copyFileSync(path.join(CONFIGS, FILES[0]), path.join(dir, 'some-more-answers.json')); assert.deepEqual(unnamedFiles(dir), ['some-more-answers.json'], 'found by its content, whatever its name');
  const r = run('--dates', put('d.json', [{ cik: '0000798354' }]), '--out', path.join(TMP, 'never.json'), '--configs', dir);
  assert.equal(r.status, 1); assert.match(r.stderr, /some-more-answers\.json/); assert.equal(fs.existsSync(path.join(TMP, 'never.json')), false);
});

// Two files that hold the same firm.
const base = json(path.join(CONFIGS, 'annual-report-readings-s9.json')), CIK = '0000798354';
const box = (change, extra = {}) => { const firm = structuredClone(base.firms[CIK]); change?.(firm); return { ...base, objections: {}, secondSplits: {}, firms: { [CIK]: firm }, ...extra }; };
const refile = (f, accn, period, form = '10-K') => { f.url = f.url.replace(f.accn.replace(/-/g, ''), accn.replace(/-/g, '')); Object.assign(f, { accn, period, form }); };
const merged = (a, b) => mergeForGate([['a.json', a], ['b.json', b]]);
test('two files, one firm: the reading of the newest filing counts, in either order, and the older one is named', () => {
  const old = box((f) => refile(f, '0000798354-25-000009', '2024-12-31')), now = box();
  for (const [x, y] of [[old, now], [now, old]]) {
    const m = merged(x, y);
    assert.deepEqual(m.readings, forAdmissionGate(now)); assert.deepEqual(m.replaced, [{ cik: CIK, file: x === old ? 'a.json' : 'b.json', accn: '0000798354-25-000009', by: base.firms[CIK].accn }]);
  }
  const amended = box((f) => refile(f, '0000798354-26-000050', f.period, '10-K/A'));
  for (const m of [merged(now, amended), merged(amended, now)]) assert.equal(m.readings[CIK].readers[0].accn, '0000798354-26-000050', 'the amendment of the same year is the later filing');
});

test('two files, one filing: the same result passes, another one stops, never a silent choice', () => {
  const same = merged(box(), box()); assert.deepEqual([same.readings, same.replaced], [forAdmissionGate(box()), []]);
  const unsure = box((f) => { f.readers[1].sure = 59; }), objected = box(null, { objections: { [CIK]: 'somebody looked again' } });
  for (const other of [unsure, objected]) for (const [x, y] of [[box(), other], [other, box()]]) assert.throws(() => merged(x, y), /0000798354.*a\.json.*b\.json.*do not agree/s);
  // Two filings of one period, both original or both amended: nothing here says which is newer.
  assert.throws(() => merged(box(), box((f) => refile(f, '0000798354-26-000050', f.period))), /0000798354.*which is newer/s);
  assert.throws(() => merged(box(), { ...box(), criteria: 'other' }), /b\.json.*criteria/s, 'each file passes its own checks');
});
