'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'growth-hold-'));
const main = path.join(tmp, 'main'), small = path.join(tmp, 'small'), exchange = path.join(tmp, 'exchange');
for (const dir of [main, small, exchange]) fs.mkdirSync(dir);
process.env.RUN_DATE_UTC = '2026-11-21';
process.env.FINDASH_SNAPSHOTS_DIR = main;
process.env.FINDASH_SMALLCAP_SNAPSHOTS_DIR = small;
process.env.EXCHANGE_QUARTERS_DIR = exchange;
const eq = require('./fixtures/exchange-quarter-check.json');
for (const key of ['cn', 'tw']) fs.writeFileSync(path.join(exchange, key + '.json'), JSON.stringify(eq.store[key]));
const H = require('../lib/shown-growth-hold.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const P = require('../lib/export-provenance.js');
const W = require('../scripts/write-findash-export.js');
const F = require('../scripts/write-filter-universe.js');
const E = require('../scripts/write-excluded-list.js');
const files = ['scripts/write-findash-export.js', 'scripts/write-filter-universe.js', 'scripts/write-excluded-list.js', 'lib/shown-growth-hold.js'];
const hashes = () => files.map(f => createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex'));
const before = hashes();
function compiled(file, source) {
  const filename = path.join(root, file), m = new Module(filename, module);
  m.filename = filename; m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(source, filename); return m.exports;
}
function old(file) {
  if (process.env.GROWTH_BASELINE_DIR) return compiled(file, fs.readFileSync(path.join(process.env.GROWTH_BASELINE_DIR, path.basename(file)), 'utf8'));
  // Keep the pre-fix behavior executable after the original commit leaves shallow CI history.
  let source = fs.readFileSync(path.join(root, file), 'utf8');
  if (file === files[0]) source = source.replace("    growthHold: snap && typeof shownGrowthHold === 'function' ? shownGrowthHold(snap) : null,", '    growthHold: null,');
  if (file === files[1]) source = source.replace('    const growthHold = shownGrowthHold(snapshot);', "    const candidate = shownGrowthHold(snapshot); const growthHold = row.g != null && candidate?.rule === 'exchange' ? candidate : null;");
  if (file === files[2]) source = source.replace('!suspekt && !shownGrowthHold(e.snapshot) &&', '!suspekt &&');
  return compiled(file, source);
}
const oldW = old(files[0]), oldF = old(files[1]), oldE = old(files[2]);
const generatedAt = '2026-11-21T12:00:00Z';
const zero = (ticker = 'ZERO') => ({ meta: { ticker, source: 'yahoo', reportingCurrency: 'USD', tradingCurrency: 'USD',
  tradingFxRateApplied: 1, sector: 'Technology', industry: 'Software - Infrastructure' },
  annual: { annualRev: [0, 100], annualRevEnds: ['2025-12-31', '2024-12-31'] },
  timeseries: {}, metrics: { revenueTTM: { value: 556.7e6 } } });
const bank = zero('002807.SZ');
bank.timeseries = { revenueQ: [138.4e6, 180.8e6, 180.8e6, 132.7e6, 187.6e6],
  revenueQEnds: ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-06-30'] };
const fair = zero('FTA.JO'); fair.annual.annualRevEnds = ['2026-09-30', '2025-09-30']; fair.metrics.revenueTTM.value = 162.8e6;
const cmclf = zero('CMCLF'); cmclf.timeseries = { revenueQ: [0, 0, 9185e6, 7611e6],
  revenueQEnds: ['2026-09-30', '2026-06-30', '2025-12-31', '2025-09-30'] }; cmclf.metrics.revenueTTM.value = 40297e6;
const allo = zero('ALLO'); allo.annual.annualRev[1] = 22000; allo.timeseries = {
  revenueQ: [null, 4640000, null, null, null], revenueQEnds: ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30'] };
allo.metrics.revenueTTM.value = 4640000;
const cn = structuredClone(eq.snapshots['601377.SS']);
const agree = structuredClone(eq.snapshots['601901.SS']);
const us = structuredClone(agree); us.meta.ticker = 'CONTROL';
const zeroBoard = zero('ZEROBOARD');
for (const s of [cn, agree, us, zeroBoard]) for (const dir of [main, small]) fs.writeFileSync(path.join(dir, s.meta.ticker + '.json'), JSON.stringify(s));
function input(s, kind = 'gp', flat = false) {
  const leg = revGrowthLeg(prepareSnapshot(s));
  const period = { basis: leg.basis, periodEnd: leg.periodEnd, priorPeriodEnd: leg.priorPeriodEnd };
  return { ticker: s.meta.ticker, name: s.meta.ticker, score: 55, track: 'profitable', lamps: ['test'],
    revGrowthYoYPct: leg.pct, marketCap: null,
    ...(flat ? { overviewKind: kind, overviewValue: kind === 'revenue-badge' ? leg.pct : 12, overviewCompanion: 25, overviewPeriod: period }
      : { overview: { kind, value: kind === 'revenue-badge' ? leg.pct : 12, companion: 25, period } }) };
}
function feed(writer, s, board) {
  return writer.buildUniverse({ snapshots: [s], boards: board ? new Map([[s.meta.ticker, { branch: 'financials', row: board }]]) : new Map(),
    excluded: new Map([[s.meta.ticker, ['test']]]), generatedAt }).rows[0];
}

test('zero operands: bank, Fairvest, quarter, ALLO and exact boundaries', () => {
  const shapes = [bank, fair, cmclf];
  for (const s of shapes) {
    const saved = structuredClone(s);
    assert.equal(revGrowthLeg(s).pct, -100);
    assert.equal(H.shownGrowthHold(s)?.rule, 'zero');
    assert.deepEqual(s, saved);
  }
  assert.equal(H.shownGrowthHold(bank).reason, 'Umsatzwachstum wird nicht gezeigt, weil der Anbieter für den verglichenen Zeitraum (Geschäftsjahr bis 31.12.2025) einen Umsatz von null liefert, für die letzten zwölf Monate aber einen Umsatz ausweist, der sich nicht aus den übrigen Quartalen ergibt.');
  assert.match(H.shownGrowthHold(cmclf).reason, /Quartal bis 30\.09\.2026/);
  assert.equal(H.shownGrowthHold(allo), null); assert.equal(revGrowthLeg(allo).pct, -100);
  const minus95 = zero(); minus95.annual.annualRev[0] = 5;
  assert.equal(revGrowthLeg(minus95).pct, -95); assert.equal(H.shownGrowthHold(minus95), null);
  const negative = zero(); negative.annual.annualRev[0] = -5;
  assert.equal(revGrowthLeg(negative).pct, -105); assert.equal(H.shownGrowthHold(negative), null);
  const missing = zero(); missing.metrics = {};
  assert.equal(H.shownGrowthHold(missing), null);
  missing.metrics.priceSales = { value: 2 };
  assert.match(H.shownGrowthHold(missing).reason, /positives Kurs-Umsatz-Verhältnis/);
  missing.metrics.revenueTTM = { value: 0 }; assert.equal(H.shownGrowthHold(missing), null);
  const boundary = structuredClone(allo); boundary.metrics.revenueTTM.value = 100; boundary.timeseries.revenueQ[1] = 98;
  assert.equal(H.shownGrowthHold(boundary), null);
  boundary.timeseries.revenueQ[1] = 97.99; assert.equal(H.shownGrowthHold(boundary).rule, 'zero');
  boundary.timeseries.revenueQ[1] = 100; boundary.timeseries.revenueQEnds[1] = null;
  assert.equal(H.shownGrowthHold(boundary).rule, 'zero', 'undated cells explain nothing');
  const outside = zero(); outside.timeseries = { revenueQ: [null, 1000], revenueQEnds: ['2026-09-30', '2024-09-30'] };
  outside.metrics.revenueTTM.value = 100; assert.equal(H.shownGrowthHold(outside).rule, 'zero');
});

function held(row, reason, flat, kind) {
  assert.equal(row.revGrowthYoYPct, null);
  assert.equal(row.revGrowthBasis, 'none'); assert.equal(row.revGrowthReason, reason);
  for (const k of Object.keys(row).filter(k => /^revGrowth.*(?:End|Legacy)$/.test(k))) assert.equal(row[k], null, k);
  assert.equal(row.g31Shadow.v1.pct, null); assert.equal(row.g31Shadow.v2, undefined);
  assert.equal(flat ? row.overviewCompanion : row.overview.companion, null);
  assert.equal(flat ? row.overviewValue : row.overview.value, kind === 'revenue-badge' ? null : 12);
  if (kind === 'revenue-badge') {
    assert.deepEqual(row.overviewPeriod, { basis: 'none', periodEnd: null, priorPeriodEnd: null, reason });
    assert.equal(row.overviewValueLegacy, null); assert.equal(row.overviewPeriodLegacy, null);
    assert.equal(row.g31OverviewShadow.value, null);
  }
  assert.ok(!row.newerPeriod?.fields?.revGrowth); assert.equal(row.g31Hinweis, null);
}
test('real mappers: both stores, all overview kinds, shadows, periods and old-code failure', () => {
  for (const s of [cn, zeroBoard]) for (const store of ['main', 'smallcap']) for (const flat of [false, true]) for (const kind of ['gp', 'ffo-badge', 'revenue-badge']) {
    const map = flat ? 'mapOverviewRow' : 'mapBoardRow', r = input(s, kind, flat);
    const actual = W[map](r, 0, store), prior = oldW[map](r, 0, store), reason = H.shownGrowthHold(prepareSnapshot(s)).reason;
    held(actual, reason, flat, kind);
    assert.throws(() => held(prior, reason, flat, kind), assert.AssertionError, 'old mapper must fail');
    for (const key of Object.keys(prior).filter(k => !k.startsWith('revGrowth') && !k.startsWith('g31') && !k.startsWith('overview') && k !== 'newerPeriod')) {
      assert.deepEqual(actual[key], prior[key], key);
    }
  }
});
test('agreeing China and US controls remain deep-equal; existing empty reasons and survival stay', () => {
  for (const s of [agree, us]) for (const map of ['mapBoardRow', 'mapOverviewRow']) {
    const r = input(s, 'gp', map === 'mapOverviewRow'); assert.deepEqual(W[map](r, 0), oldW[map](r, 0));
  }
  const r = input(cn); r.revGrowthYoYPct = null; r.overview.companion = null;
  assert.deepEqual(W.mapBoardRow(r, 0), oldW.mapBoardRow(r, 0));
  const surv = { ticker: cn.meta.ticker, runwayQuarters: 4, lamps: [] };
  assert.deepEqual(W.mapSurvivalRow(surv, 0), oldW.mapSurvivalRow(surv, 0));
});
test('filter stays byte-identical after the board hold and explains it exactly once', () => {
  const r = input(cn), plain = oldW.mapBoardRow(r, 0), heldBoard = W.mapBoardRow(r, 0);
  const was = feed(oldF, cn, plain), now = feed(F, cn, heldBoard);
  assert.equal(JSON.stringify(now), JSON.stringify(was));
  assert.equal(now.g, undefined); assert.equal(now.r40, undefined);
  assert.equal(now.aus.filter(r => r.startsWith('Umsatzwachstum')).length, 1);
  assert.notDeepEqual(feed(oldF, cn, heldBoard), now, 'old filter loses the reason after the board hold');
  for (const s of [bank, fair, cmclf, zeroBoard]) {
    const out = feed(F, s); assert.equal(out.g, undefined); assert.equal(out.r40, undefined);
    assert.ok(out.aus.some(r => r === H.shownGrowthHold(s).reason || r === H.shownGrowthHold(s).reasonWithR40));
    assert.equal(feed(oldF, s).g, -100, 'old off-board filter shows the false zero growth');
  }
  assert.equal(feed(F, allo).g, -100);
  const quarantined = zero(); quarantined.meta.financialDataIssue = { reason: 'Ungeprüft.' };
  assert.ok(!feed(F, quarantined).aus.some(r => r.startsWith('Umsatzwachstum')));
  const other = { ...plain, revGrowthYoYPct: null, revGrowthReason: 'Anderer Grund.' };
  assert.ok(!feed(F, cn, other).aus.some(r => r.startsWith('Umsatzwachstum')));
});
test('every exchange-held fixture keeps the original filter bytes and both reason variants', () => {
  let count = 0;
  for (const s of Object.values(eq.snapshots)) {
    const hold = H.shownGrowthHold(s);
    if (hold?.rule !== 'exchange') continue;
    count++;
    assert.equal(JSON.stringify(feed(F, s)), JSON.stringify(feed(oldF, s)), s.meta.ticker);
    assert.equal(hold.reason, oldF.growthReason(require('../lib/shown-growth-check.js').shownGrowthCheck(s), false));
    assert.equal(hold.reasonWithR40, oldF.growthReason(require('../lib/shown-growth-check.js').shownGrowthCheck(s), true));
  }
  assert.ok(count >= 15, 'the stored fixture covers at least fifteen mixed listings');
  const ps = zero('PSONLY'); ps.metrics = { priceSales: { value: 2 } };
  assert.equal(feed(F, ps).g, undefined); assert.equal(feed(oldF, ps).g, -100);
  assert.ok(feed(F, ps).aus.includes(H.shownGrowthHold(ps).reason));
});
test('excluded writer changes only held growth and preserves the row keys', () => {
  for (const s of [cn, zeroBoard, agree, us, allo]) {
    const e = { ticker: s.meta.ticker, snapshot: s, revGrowthYoYPct: revGrowthLeg(s).pct, reason: 'test', marketCap: 123 };
    const actual = E.zeile(e), prior = oldE.zeile(e);
    assert.deepEqual(Object.keys(actual), Object.keys(prior));
    if (H.shownGrowthHold(s)) { assert.equal(actual.revGrowthYoYPct, null); assert.notEqual(prior.revGrowthYoYPct, null); }
    else assert.deepEqual(actual, prior);
    assert.deepEqual({ ...actual, revGrowthYoYPct: prior.revGrowthYoYPct }, prior);
  }
});
test('held provenance validates as missing before evidence is attached', () => {
  const row = W.mapBoardRow(input(cn), 0), file = { rows: [row] };
  const manifest = P.buildProvenance([file], { snapshotFor: () => P.captureSnapshot(prepareSnapshot(cn)) });
  assert.equal(P.validateProvenance([file], manifest), true);
  assert.equal(row.fieldStatus.revGrowthYoYPct.presence, 'missing');
  const record = manifest.records.find(r => row.provenance.revGrowthYoYPct.includes(r.id));
  assert.equal(record.normalizedValue, null); assert.ok(record.missingReason);
});
test('watcher breaks once in memory and leaves the live source hashes unchanged', () => {
  const watch = writer => {
    for (const s of [cn, zeroBoard, agree, us]) {
      const row = writer.mapBoardRow(input(s), 0), filter = feed(F, s, row), hold = H.shownGrowthHold(prepareSnapshot(s));
      if (hold) { assert.equal(row.revGrowthYoYPct, null); assert.equal(filter.g, undefined); }
      if (hold?.rule === 'zero') { assert.notEqual(row.revGrowthYoYPct, -100); assert.notEqual(filter.g, -100); }
    }
  };
  watch(W); assert.throws(() => watch(oldW), assert.AssertionError);
  const source = fs.readFileSync(path.join(root, files[0]), 'utf8'), anchor = "    growthHold: snap && typeof shownGrowthHold === 'function' ? shownGrowthHold(snap) : null,";
  const lines = source.split(/\r?\n/); assert.equal(lines.filter(l => l === anchor).length, 1);
  const broken = compiled(files[0], lines.map(l => l === anchor ? '    growthHold: null,' : l).join('\n'));
  assert.throws(() => watch(broken), assert.AssertionError);
  assert.deepEqual(hashes(), before);
});
