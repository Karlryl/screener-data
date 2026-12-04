'use strict';
/** tests/card-contract-fields.test.js — standalone runner (node tests/card-contract-fields.test.js, exit 0/1).
 * Card data contract (23.11.2026, findash S7 company card): athReason, price12m and the FCF margin on
 * every board row. A null value carries a reason code exactly when it is null, never a 0; a shown value
 * carries its own dates and source; the check catches a value without reason, period or window; the row
 * mappers and the rule40 rows really carry the keys. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');

// Isolated stores BEFORE the export module reads its directories at load time.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'card-contract-'));
const snapDir = path.join(tmp, 'snapshots');
const pricesDir = path.join(tmp, 'prices');
fs.mkdirSync(snapDir);
process.env.FINDASH_SNAPSHOTS_DIR = snapDir;
process.env.FINDASH_PRICES_DIR = pricesDir;
delete process.env.RUN_DATE_UTC;

const store = require('../lib/price-history-store.js');
const { price12mFor } = require('../lib/price12m.js');
const { athReasonFor } = require('../scripts/update-ath-state.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');

let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.error('FAIL   ' + name + '\n       ' + e.message); }
}
const EXPORT = path.join(__dirname, '..', 'scripts', 'write-findash-export.js');
const imKind = (env, code) => {
  const r = childProcess.spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', env: { ...process.env, ...env } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

test('price12m: start is the last close ON or BEFORE the day one year back; closes rounded, change from the shown closes', () => {
  // 2025-11-22 is a Saturday: start = Friday 21.11. (80), not Monday 24.11. (130).
  const s = [{ date: '2025-11-20', close: 70 }, { date: '2025-11-21', close: 80 }, { date: '2025-11-24', close: 130 }, { date: '2026-11-22', close: 100 }];
  const r = price12mFor(s);
  assert.deepEqual(r.price12m, { fromDate: '2025-11-21', fromClose: 80, toDate: '2026-11-22', toClose: 100, changePct: 25, source: 'yahoo-price-store' });
  assert.equal(r.price12mReason, null);
  assert.deepEqual(price12mFor([...s].reverse()), r, 'unsorted input gives the same result');
  assert.equal(price12mFor([{ date: '2025-11-21', close: 200 }, { date: '2026-11-21', close: 150 }]).price12m.changePct, -25);
  const g = price12mFor([{ date: '2025-11-21', close: 24.170000076293945 }, { date: '2026-11-21', close: 21.850000381469727 }]).price12m;
  assert.deepEqual([g.fromClose, g.toClose, g.changePct], [24.17, 21.85, -9.6]);
});

test('price12m: 12 days back is a start, 13 is a gap; codes for short, empty, stale and jumping series', () => {
  assert.equal(price12mFor([{ date: '2025-11-09', close: 50 }, { date: '2026-11-21', close: 90 }]).price12m.changePct, 80);
  assert.equal(price12mFor([{ date: '2025-11-08', close: 50 }, { date: '2026-11-21', close: 100 }]).price12mReason, 'gap:2025-11-21');
  assert.equal(price12mFor([{ date: '2026-03-02', close: 1 }, { date: '2026-11-21', close: 2 }]).price12mReason, 'short-series:2026-03-02');
  assert.equal(price12mFor(undefined).price12mReason, 'no-series');
  assert.equal(price12mFor([{ date: '2026-11-21', close: 2 }]).price12mReason, 'no-series');
  const alt = [{ date: '2025-08-24', close: 50 }, { date: '2026-08-24', close: 105 }];
  assert.equal(price12mFor(alt, '2026-11-21').price12mReason, 'stale-series:2026-08-24');
  assert.equal(price12mFor(alt, '2026-08-30').price12m.changePct, 110, 'young enough without the age rule');
  assert.equal(price12mFor([{ date: '2025-11-21', close: 10 }, { date: '2026-05-04', close: 40 }, { date: '2026-11-21', close: 40 }]).price12mReason, 'jump');
  // Impossible days and non-positive closes are dropped, never read as 0.
  const r = price12mFor([{ date: '2025-11-21', close: 50 }, { date: '2026-11-21', close: 90 }, { date: '2026-13-01', close: 1 }, { date: '2026-02-30', close: 1 }, { date: '2026-11-22', close: 0 }]);
  assert.equal(r.price12m.toDate, '2026-11-21');
});

test('price12m: a day at a split ratio is withheld as jump (2:1, 1:2 reverse, 3:1), also when it is a real crash; 3:2 is shown', () => {
  // Raw-close series without split adjustment: 130 trading days at 100, then the split day and flat after it.
  const reihe = (faktor, zuletzt = 100) => {
    const out = [];
    for (let t = Date.parse('2025-11-10T00:00:00Z'), i = 0; t <= Date.parse('2026-11-20T00:00:00Z'); t += 86400000) {
      const w = new Date(t).getUTCDay();
      if (w === 0 || w === 6) continue;
      out.push({ date: new Date(t).toISOString().slice(0, 10), close: i++ < 130 ? 100 : zuletzt / faktor });
    }
    return out;
  };
  for (const [name, k] of [['2:1', 2], ['1:2 reverse', 0.5], ['3:1', 3], ['2:1 on a +2 % day', 2 / 1.02]]) {
    const r = price12mFor(reihe(k));
    assert.equal(r.price12m, null, name + ' shows ' + JSON.stringify(r.price12m));
    assert.equal(r.price12mReason, 'jump', name);
  }
  // ponytail: no 3:2 band (mostly real earnings moves), add once split events are stored; a 3:2 day is shown.
  assert.equal(price12mFor(reihe(1.5)).price12m.changePct, -33.3, '3:2 ratio day is shown');
  // The 3 % band is inclusive at both edges, for 2, 3 and their inverses; just outside it the change is shown.
  const tag = (r) => price12mFor([{ date: '2025-11-20', close: 1 }, { date: '2026-05-04', close: 1 }, { date: '2026-05-05', close: r }, { date: '2026-11-20', close: r }]);
  for (const r of [1.94, 2.06, 0.485, 0.515, 2.91, 3.09, 0.97 / 3, 1.03 / 3]) assert.equal(tag(r).price12mReason, 'jump', 'edge ' + r);
  // Outside the band of 3 only the lower side shows: above 3 and below 1/3 the factor-3 rule withholds anyway.
  for (const r of [1.93, 2.07, 0.48, 0.52, 2.89, 1.04 / 3]) assert.ok(tag(r).price12m, 'just outside ' + r + ' is shown');
  for (const r of [3.1, 0.96 / 3]) assert.equal(tag(r).price12mReason, 'jump', 'beyond factor 3: ' + r);
  // A real -50 % day cannot be told from a 2:1 split without volume or split events: withheld, never "adjusted".
  assert.equal(price12mFor(reihe(1, 50)).price12mReason, 'jump', 'genuine -50 % crash');
  // No split: an ordinary year, and big days off the split ratios (-40 %, +80 %) stay shown.
  assert.equal(price12mFor(reihe(1)).price12m.changePct, 0);
  assert.equal(price12mFor(reihe(1, 60)).price12m.changePct, -40);
  assert.equal(price12mFor(reihe(1, 180)).price12m.changePct, 80);
});

test('athReason: a code exactly when displayFor gives no ATH; needsReseed claims no split', () => {
  const ok = { ath: 10, athDate: '2026-01-02', lastClose: 8, lastDate: '2026-11-20' };
  assert.equal(athReasonFor(ok), null);
  assert.equal(athReasonFor(undefined), 'not-seeded');
  assert.equal(athReasonFor({ ...ok, needsReseed: true }), 'reseed-needed');
  assert.equal(athReasonFor({ ...ok, athDate: '2026-11-21' }), 'close-before-ath');
  assert.equal(athReasonFor({ ...ok, ath: null }), 'entry-incomplete');
});

const exp = require('../scripts/write-findash-export.js');
const snap = (metric, extra = {}) => ({
  meta: { ...(extra.meta || {}) },
  metrics: metric === undefined ? {} : { fcfMarginTTM: metric },
  annual: { annualFCF: extra.fcf ?? [{ value: 5e8 }], annualOCF: [{ value: 7e8 }] },
});

test('FCF margin: shown only with a TTM source and its period; every refusal has its code', () => {
  assert.deepEqual(exp.fcfAnzeigeAus(snap({ value: 12.345, source: 'sec-ttm', periodEnd: '2026-09-30' })),
    { fcfMarginPct: 12.3, fcfMarginSource: 'sec-ttm', fcfMarginPeriodEnd: '2026-09-30' }, 'a shown margin has no reason key');
  // Compact wire format: without a margin only the reason key.
  const leer = (s) => { const r = exp.fcfAnzeigeAus(s); assert.deepEqual(Object.keys(r), ['fcfMarginReason']); return r.fcfMarginReason; };
  assert.equal(leer(null), 'no-snapshot');
  assert.equal(leer(snap({ value: 12, source: 'sec-ttm', periodEnd: '2026-09-30' }, { meta: { fcfMarginTTMSuppressed: true } })), 'suppressed');
  assert.equal(leer(snap(undefined, { meta: { fcfMarginTTMReason: 'vendor-ttm-stale' } })), 'stale');
  assert.equal(leer(snap(undefined, { meta: { fcfMarginTTMReason: 'vendor-invalid-entry' } })), 'implausible');
  assert.equal(leer(snap(undefined)), 'none');
  assert.equal(leer(snap({ value: -12, source: 'sec-ttm', periodEnd: '2026-09-30' })), 'untrusted', 'sign against the newest FCF year (G2)');
  assert.equal(leer(snap({ value: 140, source: 'sec-ttm', periodEnd: '2026-09-30' })), 'over-revenue');
  assert.equal(leer(snap({ value: -400, source: 'sec-ttm', periodEnd: '2026-09-30' }, { fcf: [{ value: -5e8 }] })), 'implausible');
  assert.equal(leer(snap({ value: 12, source: 'yahoo_quoteSummary', periodEnd: '2026-09-30' })), 'unknown-source');
  assert.equal(leer(snap({ value: 12, source: 'yahoo-fts-ttm', periodEnd: null })), 'no-period');
  for (const c of ['no-snapshot', 'suppressed', 'stale', 'implausible', 'none', 'untrusted', 'over-revenue', 'unknown-source', 'no-period']) assert.ok(exp.FCF_REASON_CODES.includes(c));
});

const T = 'ZZCARD';
store.saveAll(pricesDir, { [T]: [{ date: '2025-11-21', close: 40 }, { date: '2026-11-20', close: 50 }, { date: '2026-11-21', close: 60 }] });
fs.writeFileSync(path.join(snapDir, safeSnapshotFilename(T)), JSON.stringify(snap({ value: 8.04, source: 'yahoo-fts-ttm', periodEnd: '2026-06-30' })));

test('row mappers and the rule40 rows carry the card keys (wiring)', () => {
  // ZZCARD: no ATH (reason), a 12-month change (no reason key), a margin (no reason key).
  const KEYS = ['athReason', 'price12m', 'fcfMarginPct', 'fcfMarginSource', 'fcfMarginPeriodEnd'];
  const OHNE = ['price12mReason', 'fcfMarginReason'];
  const roh = { ticker: T, score: 80, track: 'profitable', lamps: [], overview: { kind: 'gp', value: 0.5, companion: null }, marketCap: null, name: 'Card Test' };
  const zeilen = {
    mapBoardRow: exp.mapBoardRow(roh, 0),
    mapOverviewRow: exp.mapOverviewRow({ ...roh, formulaId: 'software', overviewKind: 'gp', overviewValue: 0.5, overviewCompanion: null }, 0),
    mapSurvivalRow: exp.mapSurvivalRow({ ticker: T, runwayQuarters: 9, lamps: [], marketCap: null, name: 'Card Test' }, 0),
  };
  for (const [name, z] of Object.entries(zeilen)) {
    assert.ok(z, name + ' returned no row');
    for (const k of KEYS) assert.ok(Object.hasOwn(z, k), `${name} lacks ${k}`);
    for (const k of OHNE) assert.ok(!Object.hasOwn(z, k), `${name} carries an empty ${k}`);
    assert.equal(z.athReason, 'not-seeded', name);
    assert.equal(z.price12m.changePct, 50, name);
    assert.equal(z.fcfMarginPct, 8, name);
  }
  const rule40 = require('../scripts/write-rule40-export.js');
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'mcap-classes-shadow', 'rule40-before.json'), 'utf8'));
  for (const row of rule40.baueZeilen(structuredClone(fixture.candidates)).rows) {
    assert.ok(Object.hasOwn(row, 'ath') && Object.hasOwn(row, 'price12m'), `rule40 ${row.ticker} lacks ath/price12m`);
    assert.ok(row.ath !== null || Object.hasOwn(row, 'athReason'), `rule40 ${row.ticker}: null ath without athReason`);
    assert.ok(row.price12m !== null || Object.hasOwn(row, 'price12mReason'), `rule40 ${row.ticker}: null price12m without price12mReason`);
    const e = []; exp.checkKartenFelder(row, 'rule40', e); assert.deepEqual(e, []);
  }
});

test('check: unknown code, reason next to a value, window, source, changePct, FCF bounds and period', () => {
  const gut = { ath: null, athReason: 'not-seeded', price12m: { fromDate: '2025-11-21', fromClose: 40, toDate: '2026-11-21', toClose: 60, changePct: 50, source: 'yahoo-price-store' },
    fcfMarginPct: 8, fcfMarginSource: 'sec-ttm', fcfMarginPeriodEnd: '2026-09-30' };
  const fehler = (r) => { const e = []; exp.checkKartenFelder(r, 'row', e); return e; };
  assert.deepEqual(fehler(gut), []);
  assert.deepEqual(fehler({ ...gut, price12m: null, price12mReason: 'short-series:2026-03-02' }), []);
  assert.deepEqual(fehler({ ath: null, athReason: 'not-seeded', price12m: null, price12mReason: 'no-series', fcfMarginReason: 'none' }), []);
  assert.equal(fehler({ ...gut, price12mReason: null }).length, 1, 'a reason key next to a shown value, even null');
  assert.equal(fehler({ ...gut, athReason: null }).length, 1);
  assert.equal(fehler({ ...gut, athReason: 'Allzeithoch fehlt' }).length, 1, 'a sentence is no code');
  assert.equal(fehler({ ...gut, ath: { distancePct: -3 } }).length, 1, 'reason next to a shown ATH');
  assert.equal(fehler({ ...gut, price12m: { ...gut.price12m, changePct: 0 } }).length, 1);
  assert.equal(fehler({ ...gut, price12m: { ...gut.price12m, fromDate: '2026-11-01', changePct: 50 } }).length, 1, 'three weeks are no 12 months');
  assert.equal(fehler({ ...gut, price12m: { ...gut.price12m, source: 'erfunden' } }).length, 1);
  assert.equal(fehler({ ...gut, price12m: null }).length, 1, 'null price12m without reason');
  assert.equal(fehler({ ...gut, fcfMarginPeriodEnd: null }).length, 1);
  assert.equal(fehler({ ...gut, fcfMarginPct: -5000 }).length, 1);
  assert.equal(fehler({ ...gut, fcfMarginPct: null }).length, 2, 'source without margin and no reason');
  assert.equal(fehler({ ...gut, fcfMarginReason: 'none' }).length, 1, 'reason next to a shown margin');
  assert.deepEqual(fehler({ ticker: 'OLD' }), [], 'older rows without the fields stay legal');
});

test('price store problems are named as such for the rows, with a warning, not as a missing series', () => {
  const probe = (dir) => JSON.parse(imKind({ FINDASH_PRICES_DIR: dir, FINDASH_SNAPSHOTS_DIR: snapDir },
    `const e = require(${JSON.stringify(EXPORT)}); process.stdout.write(JSON.stringify(e.athUndKurs(${JSON.stringify(T)})));`).split('\n').filter((l) => l.startsWith('{')).pop());
  assert.equal(probe(path.join(tmp, 'no-prices')).price12mReason, 'store-unreadable', 'no store at all');
  const leer = path.join(tmp, 'empty-prices');
  store.saveAll(leer, {});
  assert.equal(probe(leer).price12mReason, 'store-unreadable', 'stamped store with 0 tickers');
  const teil = path.join(tmp, 'partial-prices');
  store.saveAll(teil, { [T]: [{ date: '2025-11-21', close: 40 }, { date: '2026-11-21', close: 60 }] });
  fs.rmSync(store.shardPath(teil, (store.shardOf(T) + 1) % store.SHARD_COUNT));
  assert.equal(probe(teil).price12mReason, 'store-unreadable', 'a missing shard is a partial checkout (BH-139 rule)');
  const kaputt = path.join(tmp, 'broken-prices');
  store.saveAll(kaputt, { [T]: [{ date: '2025-11-21', close: 40 }, { date: '2026-11-21', close: 60 }] });
  fs.writeFileSync(store.shardPath(kaputt, store.shardOf(T)), '{broken');
  const out = imKind({ FINDASH_PRICES_DIR: kaputt, FINDASH_SNAPSHOTS_DIR: snapDir },
    `const e = require(${JSON.stringify(EXPORT)}); process.stdout.write(JSON.stringify(e.athUndKurs(${JSON.stringify(T)})));`);
  assert.match(out, /::warning::\[card\] price store shard/);
  assert.equal(probe(kaputt).price12mReason, 'store-unreadable', 'an unreadable shard');
});

test('export reads the split-event sidecar: a matched split is adjusted, a broken sidecar keeps the jump withheld', () => {
  const probe = (dir) => imKind({ FINDASH_PRICES_DIR: dir, FINDASH_SNAPSHOTS_DIR: snapDir },
    `const e = require(${JSON.stringify(EXPORT)}); process.stdout.write(JSON.stringify(e.athUndKurs(${JSON.stringify(T)})));`);
  const zeile = (out) => JSON.parse(out.split('\n').filter((l) => l.startsWith('{')).pop());
  const dir = path.join(tmp, 'split-prices');
  store.saveAll(dir, { [T]: [{ date: '2025-11-21', close: 90 }, { date: '2026-02-18', close: 90 }, { date: '2026-02-19', close: 30 }, { date: '2026-11-21', close: 33 }] });
  assert.equal(zeile(probe(dir)).price12mReason, 'jump', 'without a sidecar: unknown, withheld (#166)');
  store.saveSplitsDirty(dir, { [T]: { from: '2025-11-20', to: '2026-11-21', splits: [{ date: '2026-02-19', numerator: 3, denominator: 1 }] } }, [T]);
  const r = zeile(probe(dir));
  assert.equal(r.price12m.changePct, 10, JSON.stringify(r));
  assert.equal(r.price12m.fromClose, 30);
  const errs = []; exp.checkKartenFelder({ ticker: T, ...r }, 'row', errs);
  assert.deepEqual(errs, [], 'the adjusted row passes the export check');
  fs.writeFileSync(store.splitsPath(dir, store.shardOf(T)), '{broken');
  const out = probe(dir);
  assert.match(out, /::warning::\[card\] split events of shard/);
  assert.equal(zeile(out).price12mReason, 'jump');
});

test('end to end: a failed sidecar rewrite leaves the old file, and the export treats it as unknown (no stale "no split")', () => {
  const probe = (dir) => JSON.parse(imKind({ FINDASH_PRICES_DIR: dir, FINDASH_SNAPSHOTS_DIR: snapDir },
    `const e = require(${JSON.stringify(EXPORT)}); process.stdout.write(JSON.stringify(e.athUndKurs(${JSON.stringify(T)})));`).split('\n').filter((l) => l.startsWith('{')).pop());
  const { saveSplitsSafe } = require('../pull-historical-prices.js');
  const dir = path.join(tmp, 'stale-sidecar');
  // Yesterday: the 2:1 split day is already in the series, but Yahoo had not booked the event yet ("none").
  const gestern = [{ date: '2025-11-20', close: 90 }, { date: '2026-11-19', close: 90 }, { date: '2026-11-20', close: 45 }];
  store.saveAll(dir, { [T]: gestern });
  store.saveSplitsDirty(dir, { [T]: { from: '2025-11-19', to: '2026-11-20', splits: [] } }, [T]);
  // Today: one more bar, Yahoo now reports the split, but the sidecar rewrite fails.
  store.saveAll(dir, { [T]: [...gestern, { date: '2026-11-23', close: 45 }] });
  const orig = store.saveSplitsDirty;
  store.saveSplitsDirty = () => { throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); };
  const logs = []; const log = console.log; console.log = (m) => logs.push(String(m));
  try { saveSplitsSafe(dir, { [T]: { from: '2025-11-20', to: '2026-11-23', splits: [{ date: '2026-11-20', numerator: 2, denominator: 1 }] } }, [T]); }
  finally { store.saveSplitsDirty = orig; console.log = log; }
  assert.ok(logs.some((l) => l.startsWith('::warning::split events not written')));
  assert.equal(store.loadSplitsShard(dir, store.shardOf(T))[T].to, '2026-11-20', 'the old file is still there');
  const r = probe(dir);
  assert.equal(r.price12m, null, 'a stale "no split" must not show -50 %: ' + JSON.stringify(r.price12m));
  assert.equal(r.price12mReason, 'jump');
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`card-contract-fields: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
