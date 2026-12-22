'use strict';
// tests/sec-official-report.test.js: the shadow report on two made-up listings and the counting rules (W17 step 4/4a).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { compare, vendorNewest } = require('../scripts/sec-official-report.js');
const SCRIPT = path.join(__dirname, '..', 'scripts', 'sec-official-report.js');

test('the period is compared before the size', () => {
  const cell = { value: 100 };
  assert.equal(compare(cell, '2026-09-26', { value: 100.9, end: '2026-09-30' }).state, 'within');
  assert.equal(compare(cell, '2026-09-26', { value: 102, end: '2026-09-30' }).state, 'outside');
  assert.equal(compare(cell, '2026-09-26', { value: 100, end: '2026-06-30' }).state, 'official-newer');
  assert.equal(compare(cell, '2026-06-27', { value: 100, end: '2026-09-30' }).state, 'today-newer');
  assert.equal(compare(cell, '2026-06-27', { value: 100, end: null }).state, 'period-today-unknown');
  assert.equal(compare({ value: null, reason: 'x' }, '2026-06-27', { value: 100, end: '2026-06-30' }).state, 'official-empty');
  assert.equal(compare({ value: 0 }, '2026-06-27', { value: 5, end: '2026-06-30' }).state, 'outside', 'zero against a figure');
  assert.equal(vendorNewest({ revenueQ: [{ value: null }], revenueQEnds: ['2026-06-30'] }, 'revenueQ', 'revenueQEnds'), null);
});

test('a whole run: every board listing is counted once, linked, unlinked or empty with a reason; the store holds the firm', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-official-')), p = (...x) => path.join(dir, ...x);
  try {
    for (const d of ['sec/facts', 'sec/subs', 'snaps']) fs.mkdirSync(p(d), { recursive: true });
    const aapl = fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-official-statements', 'aapl.json'));
    fs.writeFileSync(p('sec/facts/0000320193.json.gz'), zlib.gzipSync(aapl));
    fs.writeFileSync(p('sec/ciks.json'), JSON.stringify({ ciks: { '0000320193': ['AAPL'], '0000000002': ['NOFACTS'] } }));
    fs.writeFileSync(p('u.json'), JSON.stringify({ rows: [{ t: 'AAPL', b: 'tech' }, { t: 'NOFACTS', b: 'tech' }, { t: 'APC.DE', b: 'tech' }, { t: 'UNKNOWN', b: 'tech' }, { t: 'OFF' }] }));
    fs.writeFileSync(p('snaps/AAPL.json'), JSON.stringify({ meta: { reportingCurrency: 'USD' }, timeseries: { revenueQ: [{ value: 114477e6 }], revenueQEnds: ['2026-09-30'], netIncomeQ: [{ value: 30e9 }] } }));
    const args = [SCRIPT, '--sec', p('sec'), '--universe', p('u.json'), '--snapshots', p('snaps'), '--as-of', '2026-12-19', '--out', p('out'), '--workers', '2'];
    const run = spawnSync(process.execPath, args, { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const r = JSON.parse(fs.readFileSync(p('out/report.json'), 'utf8'));
    assert.deepEqual([r.boardListings, r.listings, r.notLinked], [4, 2, { withSuffix: 1, withoutCik: ['UNKNOWN'] }]);
    assert.deepEqual([r.fields.revenue.official, r.fields.revenue.empty, r.fields.revenue.emptyReasons], [1, 1, { 'no-companyfacts': 1 }]);
    assert.deepEqual([r.fields.revenue.state.within, r.fields.netIncome.state.outside], [1, 1]);
    const store = zlib.gunzipSync(fs.readFileSync(p('out/statements.ndjson.gz'))).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(store.map((s) => [s.cik, s.status]), [['0000000002', 'no-companyfacts'], ['0000320193', 'ok']]);
    // A firm that cannot be read turns the run red and is named; it is never counted as merely empty.
    fs.writeFileSync(p('sec/facts/0000000002.json.gz'), 'broken');
    const bad = spawnSync(process.execPath, args, { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(p('out/report.json'), 'utf8')).errors.map((e) => e.cik), ['0000000002']);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--as-of', '2026-12-19']).status, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
