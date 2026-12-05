'use strict';
// Before/after for the share-count rows renewed on 05.12.2026 (ANDG, ABTC, JBS), same data day, same snapshots.
// The pull applies these rows (pull-yahoo.js), so the after arm is what the next pull writes: for every ticker whose row
// differs between the two tables the stored vendor value is restored and the real applier runs with that arm's table.
// Every other snapshot is byte-identical in both arms. Boards: production scoring, ranking and board-row mapper (HG and
// Quality, all rows of the full boards); filter universe: production buildUniverse. Nothing in the repo is written.
//
//   node --max-old-space-size=8192 scripts/handtabelle-drift-replay.js arm <before|after> <snapshots> <old-table> <new-table> <out-dir>
//   node scripts/handtabelle-drift-replay.js compare <out-dir>
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const [mode, ...args] = process.argv.slice(2);

if (mode === 'compare') {
  const out = path.resolve(args[0]);
  const a = read(path.join(out, 'before.json')), b = read(path.join(out, 'after.json'));
  assert.equal(a.otherDigest, b.otherDigest, 'snapshots outside the changed rows differ');
  assert.equal(a.clock, b.clock);
  const diff = (x, y) => {
    const changes = [];
    for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (JSON.stringify(x[key] ?? null) === JSON.stringify(y[key] ?? null)) continue;
      const fields = x[key] && y[key] ? Object.keys({ ...x[key], ...y[key] }).filter(k => JSON.stringify(x[key][k]) !== JSON.stringify(y[key][k])) : null;
      changes.push({ key, fields, before: x[key] ?? null, after: y[key] ?? null });
    }
    return changes;
  };
  const boards = diff(a.boards, b.boards), filter = diff(a.filter, b.filter);
  const calibrationKeysChanged = Object.keys({ ...a.calibrationKeys, ...b.calibrationKeys }).filter(k => a.calibrationKeys[k] !== b.calibrationKeys[k]);
  const result = { clock: a.clock, changedTickers: a.changedTickers, calibrationEqual: a.calibrationDigest === b.calibrationDigest,
    calibrationKeysChanged, mcapBounds: { before: a.mcapBounds, after: b.mcapBounds },
    boardRows: { before: Object.keys(a.boards).length, after: Object.keys(b.boards).length, changed: boards.length },
    filterRows: { before: Object.keys(a.filter).length, after: Object.keys(b.filter).length, changed: filter.length }, boards, filter };
  fs.writeFileSync(path.join(out, 'comparison.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ...result, boards: boards.map(c => ({ key: c.key, fields: c.fields })), filter: filter.map(c => ({ key: c.key, fields: c.fields })) }, null, 2));
  process.exit(0);
}

assert.equal(mode, 'arm', 'mode must be arm or compare');
const [arm, snapArg, oldArg, newArg, outArg] = args;
assert.ok(['before', 'after'].includes(arm) && snapArg && oldArg && newArg && outArg, 'arm <before|after> <snapshots> <old-table> <new-table> <out-dir>');
const out = path.resolve(outArg), snapDir = path.resolve(snapArg);
assert.ok(!out.startsWith(root + path.sep) && !snapDir.startsWith(root + path.sep), 'snapshots and output must lie outside the repo');
const clock = '2026-12-05T16:56:18.165Z'; // generated_at of the published export of 05.12.2026
process.env.RUN_DATE_UTC = clock.slice(0, 10);
const NativeDate = Date;
global.Date = class extends NativeDate {
  constructor(...a) { super(...(a.length ? a : [clock])); }
  static now() { return NativeDate.parse(clock); }
};

const { applyShareCountTable } = require('../lib/ads-hand-table.js');
const oldTable = read(oldArg), newTable = read(newArg);
const changedTickers = Object.keys(newTable).filter(t => !t.startsWith('_') && JSON.stringify(oldTable[t]) !== JSON.stringify(newTable[t]));
const table = arm === 'before' ? oldTable : newTable;

// Arm snapshot folder: hard copy of the originals, the changed rows re-applied like the next pull does.
const { isMetadataSnapshot, safeSnapshotFilename } = require('../lib/snapshot-fs.js');
const armDir = path.join(out, arm + '-snapshots');
fs.mkdirSync(armDir, { recursive: true });
const files = fs.readdirSync(snapDir).filter(f => f.endsWith('.json')).sort();
const other = crypto.createHash('sha256');
const changedFiles = new Set(changedTickers.map(safeSnapshotFilename));
for (const f of files) {
  const bytes = fs.readFileSync(path.join(snapDir, f));
  if (!changedFiles.has(f)) { fs.writeFileSync(path.join(armDir, f), bytes); if (!isMetadataSnapshot(f)) other.update(f).update(bytes); continue; }
  const snap = JSON.parse(bytes), mc = snap.marketCap;
  if (mc.source === 'hand-table:shares') { mc.value = mc.yahooValue; mc.source = 'yahoo_quoteSummary'; }
  const r = applyShareCountTable(snap, snap.meta.ticker, snap.price?.regularMarketPrice, table);
  console.log(`[${arm}] ${snap.meta.ticker}: ${r.status} -> ${Math.round(snap.marketCap.value)}`);
  fs.writeFileSync(path.join(armDir, f), JSON.stringify(snap));
}
process.env.FINDASH_SNAPSHOTS_DIR = armDir;

const run = require('../src/scoring/run-screener.js');
const raw = fs.readdirSync(armDir).filter(f => f.endsWith('.json') && !isMetadataSnapshot(f)).sort()
  .map(f => run.readScoringSnapshot(path.join(armDir, f))).filter(s => s?.meta?.ticker);
const wl = require('../lib/watchlist-fs.js').loadWatchlist(path.join(root, 'watchlist.json'));
assert.equal(wl.error, null);
const universe = run.mergeSecIntoUniverse(run.filterToAuthorizedUniverse(raw, wl.stocks).filtered);
const S = require('../src/scoring/score.js'), writer = require('./write-findash-export.js');
const boards = {}, official = new Map(), calibrations = {};
for (const [family, formulas, options] of [['hg', require('../src/scoring/formulas/index.js'), {}],
  ['quality', require('../src/scoring/formulas/quality/index.js'), { classify: require('../src/scoring/quality-route.js').qualityRoute, growthBoost: false }]]) {
  const results = S.scoreUniverse(universe, formulas, options);
  calibrations[family] = results.calibration;
  const ranked = S.produceRankings(results, { topN: 100 });
  for (const [branch, tracks] of Object.entries(ranked.full)) for (const [track, rows] of Object.entries(tracks)) {
    const mapped = writer.vergebeRaenge(rows.map((r, i) => writer.mapBoardRow(r, i, 'main')).filter(Boolean), `${family}/${branch}/${track}`, { warn: false });
    for (const row of mapped) {
      boards[`${family}/${branch}/${track}/${row.ticker}`] = row;
      if (family === 'hg') official.set(row.ticker, { branch, row });
    }
  }
}
const { buildUniverse } = require('./write-filter-universe.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const plain = fs.readdirSync(armDir).filter(f => f.endsWith('.json') && !isMetadataSnapshot(f)).sort()
  .map(f => prepareSnapshot(read(path.join(armDir, f)))).filter(s => s?.meta?.ticker);
// The real exclusion list is written after the export; a ticker off every board carries one fixed marker in both arms.
const excluded = new Map(plain.filter(s => !official.has(s.meta.ticker)).map(s => [s.meta.ticker, ['replay-off-board']]));
const feed = buildUniverse({ snapshots: plain, boards: official, excluded, generatedAt: clock });
const filter = Object.fromEntries(feed.rows.map(r => [r.t, r]));
const result = { arm, clock, changedTickers, snapshotCount: raw.length, universe: universe.length, otherDigest: other.digest('hex'),
  calibrationDigest: crypto.createHash('sha256').update(JSON.stringify(calibrations)).digest('hex'),
  calibrationKeys: Object.fromEntries(Object.entries(calibrations).flatMap(([f, c]) => Object.entries(c || {}).map(([k, v]) => [f + '.' + k, crypto.createHash('sha256').update(JSON.stringify(v ?? null)).digest('hex')]))),
  mcapBounds: Object.fromEntries(Object.entries(calibrations).map(([f, c]) => [f, c?.mcapBounds ?? null])), boards, filter };
fs.writeFileSync(path.join(out, arm + '.json'), JSON.stringify(result));
console.log(JSON.stringify({ arm, snapshotCount: raw.length, universe: universe.length, boardRows: Object.keys(boards).length, filterRows: feed.rows.length }));
