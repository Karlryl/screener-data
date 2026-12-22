'use strict';
// Guard for ISA Energia Brasil in the class sum (configs/mcap-class-sum.json "row:ISAE3.SA", added 2026-12-19).
// Before: a share-count row valued the 465,157,744 PN shares in ON equivalents with the close ratio of 03.12.2026 (0.774). On
// 18.12.2026 the ratio was 0.715, so the board showed 3,819 M USD on data day 19.12.2026, 4.5 % above the value of both classes at
// their own closes; Yahoo itself prices all 703,327,748 shares at the ON price (4,490 M USD that day).
// After: ON 238,170,004 x ISAE3.SA close + PN 465,157,744 x ISAE4.SA close, both of one common finished session, times the BRLUSD=X
// close of that day. ISAE4.SA is not pulled: the class sum fetches its chart itself; the missing snapshot costs only that line.
// Real data: the ISAE3.SA snapshot of run 50462063286 in the merge-job state (tests/fixtures/mcap-class-sum-isae3-20261219.json) and
// the Yahoo daily charts of ISAE3.SA, ISAE4.SA and BRLUSD=X fetched after the Friday session (mcap-class-sum-isae3-charts-20261219.json).
// The value is recomputed here from the recorded quotes, independently of the module.
// Break-once on test data only: `node tests/mcap-class-sum-isae3-20261219.test.js --prove-red` prices the PN line at the ON close in
// memory (the old one-price error) and the independent recomputation must exit 1. No wall clock; live files hashed before and after.
process.env.RUN_DATE_UTC = '2026-12-19';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const cs = require('../lib/mcap-class-sum.js');
const guard = require('../lib/market-cap-guard.js');
const pk = require('./fixtures/mcap-class-sum-isae3-20261219.json');
const ch = require('./fixtures/mcap-class-sum-isae3-charts-20261219.json');

const root = path.resolve(__dirname, '..');
const live = ['configs/mcap-class-sum.json', 'configs/share-count-hand-table.json', 'lib/mcap-class-sum.js', 'lib/market-cap-guard.js',
  'tests/fixtures/mcap-class-sum-isae3-20261219.json', 'tests/fixtures/mcap-class-sum-isae3-charts-20261219.json'];
const liveHashes = () => live.map(f => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex'));
const beforeHashes = liveHashes();

const DAY = pk.dataDay, NOW = ch.fetchedAt;
const entry = cs.loadClassSumEntries().find(e => e.name === 'row:ISAE3.SA');
const stub = (charts = ch.charts) => async s => { if (!charts[s]) throw new Error('no chart ' + s); return structuredClone(charts[s]); };
const market = (charts) => cs.fetchMarket([entry], { chart: stub(charts), now: NOW, pauseMs: 0 });
/** Close of one recorded chart on an exchange-local day (bars are stamped at the session open, UTC). */
const closeOn = (charts, symbol, day) => {
  const q = charts[symbol].quotes.filter(x => x.close > 0 && new Date(Date.parse(x.date) + charts[symbol].meta.gmtoffset * 1000).toISOString().slice(0, 10) === day);
  return q.length ? q[q.length - 1].close : null;
};
/** Independent value: shares x close x FX close of the same day, from the recorded quotes only. */
const reference = (day, charts = ch.charts) => {
  const fx = closeOn(charts, 'BRLUSD=X', day);
  return 238170004 * closeOn(charts, 'ISAE3.SA', day) * fx + 465157744 * closeOn(charts, 'ISAE4.SA', day) * fx;
};
const snaps = () => ({ 'ISAE3.SA': structuredClone(pk.snapshot), 'ISAE4.SA': null });

if (process.argv.includes('--prove-red')) {
  (async () => {
    const broken = structuredClone(ch.charts);
    broken['ISAE4.SA'].quotes = broken['ISAE3.SA'].quotes.map(q => ({ ...q })); // the old error: every share at the ON price
    const r = cs.computeClassSum(entry, await market(broken), { 'ISAE3.SA': 'BRL' }, DAY);
    assert.ok(Math.abs(r.value / reference('2026-12-18') - 1) < 1e-9, `ISAE3.SA: class sum ${r.value} is not the two-price value ${reference('2026-12-18')}`);
    console.log('mcap-class-sum-isae3: --prove-red did NOT fire');
    process.exit(0);
  })().catch(e => { console.error(e.message); process.exit(1); });
} else {

test('config: ON and PN with the issuer counts of 30.11.2026, BRL, sourced; neither line keeps a share-count row', () => {
  assert.ok(entry, 'row:ISAE3.SA missing in configs/mcap-class-sum.json');
  assert.equal(entry.issuer, 'ISA Energia Brasil S.A.');
  assert.deepEqual(entry.classes.map(c => [c.ticker, c.class, c.shares, c.currency, c.asOf]),
    [['ISAE3.SA', 'ON', 238170004, 'BRL', '2026-11-30'], ['ISAE4.SA', 'PN', 465157744, 'BRL', '2026-11-30']]);
  for (const c of entry.classes) {
    assert.ok(c.source.url.startsWith('https://ri.isaenergiabrasil.com.br/') && c.source.quote.includes('238.170.004') && c.source.quote.includes('465.157.744'), c.ticker);
    assert.equal(guard.table[c.ticker], undefined, c.ticker + ': a share-count row would correct the line a second time');
  }
  assert.equal(entry.verifiedAt, '2026-12-19');
  assert.equal(entry.reviewBy, '2027-03-31');
  assert.equal(entry.shownLine, undefined, 'ISAE4.SA has no snapshot; the ON line carries the sum by itself');
});

test('the sum on the recorded charts: common day 18.12.2026, each class at its own unadjusted close, BRLUSD=X of that day', async () => {
  const r = cs.computeClassSum(entry, await market(), { 'ISAE3.SA': 'BRL' }, DAY);
  assert.equal(r.reason, null);
  assert.equal(r.date, '2026-12-18');
  assert.deepEqual(r.legs.map(l => [l.ticker, l.close]), [['ISAE3.SA', 36.25], ['ISAE4.SA', closeOn(ch.charts, 'ISAE4.SA', '2026-12-18')]]);
  assert.ok(Math.abs(closeOn(ch.charts, 'ISAE4.SA', '2026-12-18') - 25.92) < 1e-6);
  assert.ok(Math.abs(r.value / reference('2026-12-18') - 1) < 1e-12, `${r.value} vs ${reference('2026-12-18')}`);
  assert.ok(Math.abs(r.value - 3653121897.6) < 1, String(r.value));
});

test('wrong before, right after: Yahoo 4,490 M and the frozen-ratio row 3,819 M on 19.12.2026, the class sum about 3,653 M', async () => {
  const r = cs.computeClassSum(entry, await market(), { 'ISAE3.SA': 'BRL' }, DAY);
  assert.ok(Math.abs(pk.snapshot.marketCap.value - 4490090438.87) < 0.01, 'Yahoo value of the run');
  assert.ok(Math.abs(pk.shownBefore.value - 3819175223.63) < 0.01 && pk.shownBefore.source === 'hand-table:shares', 'shown value of the run');
  assert.ok(pk.shownBefore.value / r.value - 1 > 0.04, 'the old row was more than 4 % too high');
  assert.ok(pk.snapshot.marketCap.value / r.value - 1 > 0.2, 'Yahoo prices the PN shares at the ON price');
});

test('the ON line carries the sum, the missing PN snapshot costs nothing, no vendor-contradiction hint, ratios blanked', async () => {
  const s = snaps();
  const out = cs.writeFirm(s, entry, cs.computeClassSum(entry, await market(), { 'ISAE3.SA': 'BRL' }, DAY), NOW);
  assert.equal(out.shown, 'ISAE3.SA');
  assert.deepEqual(out.written, ['ISAE3.SA']);
  assert.equal(out.result.vendorHint, undefined, 'Yahoo total 703,327,748 equals ON plus PN, no contradiction');
  const isa = s['ISAE3.SA'];
  assert.equal(isa.marketCap.source, cs.SOURCE);
  assert.ok(Math.abs(isa.marketCap.value / reference('2026-12-18') - 1) < 1e-12);
  assert.match(isa.meta.marketCapReason, /238,2 Mio\. Stammaktien zu 36,25 BRL plus 465,2 Mio\. Vorzugsaktien zu 25,92 BRL/);
  assert.doesNotMatch(isa.meta.marketCapReason, /\b(ON|PN)-Aktien/, 'German class names, not the B3 codes');
  for (const f of ['priceSales', 'enterpriseValue', 'enterpriseToRevenue', 'enterpriseToEbitda']) assert.equal(isa.metrics?.[f] ?? null, null, f);
  // twice is the same
  const again = structuredClone(isa);
  cs.writeFirm({ 'ISAE3.SA': again, 'ISAE4.SA': null }, entry, cs.computeClassSum(entry, await market(), { 'ISAE3.SA': 'BRL' }, DAY), NOW);
  assert.equal(again.marketCap.value, isa.marketCap.value);
});

test('read time: the guard keeps the class-sum value and its reason (ISAE3.SA has no share-count row any more)', async () => {
  const s = snaps();
  cs.writeFirm(s, entry, cs.computeClassSum(entry, await market(), { 'ISAE3.SA': 'BRL' }, DAY), NOW);
  const seen = guard.prepareMarketCap(s['ISAE3.SA']);
  assert.equal(seen.marketCap.value, s['ISAE3.SA'].marketCap.value);
  assert.equal(seen.meta.marketCapReason, s['ISAE3.SA'].meta.marketCapReason);
});

test('empty with a reason, never a guess: without the PN chart the sum is empty', async () => {
  const charts = structuredClone(ch.charts); delete charts['ISAE4.SA'];
  const r = cs.computeClassSum(entry, await market(charts), { 'ISAE3.SA': 'BRL' }, DAY);
  assert.equal(r.value, null);
  assert.match(r.reason, /ISAE4\.SA: Tageskurse nicht abrufbar/);
});

test('break-once: with every share at the ON price the independent check is red', () => {
  const { spawnSync } = require('node:child_process');
  const child = spawnSync(process.execPath, [__filename, '--prove-red'], { cwd: root, encoding: 'utf8' });
  assert.equal(child.status, 1, child.stdout);
  assert.match(child.stderr, /ISAE3\.SA: class sum .* is not the two-price value/);
});

test('merge-job step with the live config of all 25 issuers on 19.12.2026: ISA valued and written, the 24 others empty with reason', async () => {
  // The 24 issuers of 07.11.2026 only have charts of that day here (tests/mcap-class-sum.test.js values them on their own day);
  // on 19.12. their newest common close is weeks old, so the step must leave them empty with a reason instead of a stale value.
  const os = require('node:os');
  const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');
  const old = require('./fixtures/mcap-class-sum-charts-20261107.json').charts;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcap-class-sum-isa-'));
  try {
    fs.writeFileSync(path.join(dir, safeSnapshotFilename('ISAE3.SA')), JSON.stringify(pk.snapshot));
    const logged = [];
    const report = await cs.applyClassSums({ snapshotsDir: dir, dataDay: DAY, chart: stub({ ...old, ...ch.charts }), now: NOW, log: (l) => logged.push(l) });
    assert.equal(report.length, 25);
    const isa = report.find(r => r.issuer === 'ISA Energia Brasil S.A.');
    assert.ok(Math.abs(isa.value / reference('2026-12-18') - 1) < 1e-12);
    assert.deepEqual(isa.written, ['ISAE3.SA']);
    const onDisk = JSON.parse(fs.readFileSync(path.join(dir, safeSnapshotFilename('ISAE3.SA')), 'utf8'));
    assert.equal(onDisk.marketCap.source, cs.SOURCE);
    assert.ok(Math.abs(onDisk.marketCap.value / reference('2026-12-18') - 1) < 1e-12);
    const others = report.filter(r => r !== isa);
    assert.equal(others.length, 24);
    for (const r of others) {
      assert.equal(r.value, null, r.issuer);
      assert.match(r.reason, /mehr als 10 Tage zurück/, r.issuer);
      assert.deepEqual(r.written, [], r.issuer + ': no snapshot of it exists here, nothing may be written');
    }
    assert.ok(logged.some(l => /^::error::Klassensumme: 24 von 25 Firmen ohne Börsenwert/.test(l)), JSON.stringify(logged.slice(-2)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a German class name must be real text: the loader refuses an empty labelDe', () => {
  const os = require('node:os');
  const raw = JSON.parse(fs.readFileSync(path.join(root, 'configs/mcap-class-sum.json'), 'utf8'));
  assert.equal(raw['row:ISAE3.SA'].classes[0].labelDe, 'Stammaktien');
  assert.equal(raw['row:ISAE3.SA'].classes[1].labelDe, 'Vorzugsaktien');
  raw['row:ISAE3.SA'].classes[1].labelDe = ' ';
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mcap-label-')), 'c.json');
  fs.writeFileSync(f, JSON.stringify(raw));
  assert.throws(() => cs.loadClassSumEntries(f), /ISAE4\.SA: labelDe must be a non-empty text/);
  fs.rmSync(path.dirname(f), { recursive: true, force: true });
});

test('live files unchanged', () => assert.deepEqual(liveHashes(), beforeHashes));
}
