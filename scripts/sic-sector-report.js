'use strict';
/**
 * scripts/sic-sector-report.js: where US listings would stand if the official SEC industry code chose the board (W17 step 5c, shadow).
 *
 * Runs the scoring's own routing (routeEntry: router, data gate, track) twice per listing, once with today's sector and industry
 * and once with the official ones from lib/sic-sector.js; everything else in the snapshot stays as it is. It scores and ranks
 * nothing and writes only its own report.
 *
 *   node scripts/sic-sector-report.js --sec <dir with subs/ and ciks.json> --universe <filter/universum.json> --snapshots <dir>
 *     --as-of YYYY-MM-DD [--kept <boards.json of scripts/sec-official-boards.js>] [--out outputs/sic-sector]
 *
 * Output: <out>/report.json, <out>/listings.csv. Exit 0 when every linked listing could be read, 1 when one could not, 2 on wrong arguments.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const formulas = require('../src/scoring/formulas/index.js');
const { routeEntry, MIN_COHORT_N } = require('../src/scoring/score.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');
const { indexSicMap, sicSector } = require('../lib/sic-sector.js');
const { inStartList } = require('../lib/us-start-list.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

/** Where the scoring puts a snapshot: a board with its track, the pre-revenue list, or out with the reason. */
function place(snapshot) {
  const e = routeEntry(snapshot, formulas);
  if (e.action === 'route') return { on: e.formulaId, group: e.formulaId + '|' + e.track };
  return { on: null, group: null, reason: e.action === 'survival' ? 'pre-revenue-list' : e.reason };
}

/**
 * Today's and the official place of one listing.
 * @param {object} snapshot Today's snapshot, not changed.
 * @param {object} official Result of sicSector.
 * @param {string|null} board Board of the live export; null when the listing is on none.
 * @returns {{today: object, then: object, change: string}} change: same, other-board, newly-excluded, ungeklaert,
 *   held-by-data-gate (on the board of the export, but the router run here already leaves it out), comes-in, out-as-today, or
 *   not-shown-today (routed, but the export left it out, for example as a second listing).
 */
function comparePlaces(snapshot, official, board) {
  const today = place(snapshot), then = place({ ...snapshot, meta: { ...snapshot.meta, sector: official.sector, industry: official.industry } });
  // An unclear code may never reach a board or the pre-revenue list, whatever else the snapshot says.
  if (official.state === 'ungeklaert' && (then.on || then.reason === 'pre-revenue-list')) throw new Error('an unclear code reached ' + (then.on || then.reason));
  let change;
  if (board && !today.on) change = 'held-by-data-gate';
  else if (board) change = official.state === 'ungeklaert' ? 'ungeklaert' : !then.on ? 'newly-excluded' : then.on === board ? 'same' : 'other-board';
  else change = !then.on ? 'out-as-today' : today.on ? 'not-shown-today' : 'comes-in';
  return { today, then, change };
}

const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const sorted = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));

/** Counts of all rows; every total stands beside its opposite. */
function summarise(rows) {
  const on = rows.filter((r) => r.board), off = rows.filter((r) => !r.board), boards = {}, matrix = {}, change = {}, outside = {}, groups = {}, ungeklaertBySic = {}, excluded = {}, noLonger = {};
  const b = (k) => boards[k] || (boards[k] = { today: 0, stay: 0, goToOtherBoard: 0, goExcluded: 0, goUngeklaert: 0, comeFromOtherBoard: 0, comeFromOutside: 0, then: 0 });
  const g = (k) => groups[k] || (groups[k] = { today: 0, then: 0, thenWithOfficialFigures: 0 });
  for (const r of on) {
    inc(change, r.change); b(r.board).today++;
    if (r.today.group) g(r.today.group).today++;
    if (r.change === 'same') b(r.board).stay++;
    if (r.change === 'other-board') { b(r.board).goToOtherBoard++; b(r.then.on).comeFromOtherBoard++; (matrix[r.board + ' -> ' + r.then.on] ||= []).push(r); }
    if (r.change === 'newly-excluded') { b(r.board).goExcluded++; inc(excluded, r.board + ' -> ' + r.then.reason); }
    if (r.change === 'ungeklaert') { b(r.board).goUngeklaert++; inc(ungeklaertBySic, r.sic + ' ' + r.sicTitle); }
  }
  for (const r of off) {
    inc(outside, r.change);
    if (r.change === 'comes-in') { b(r.then.on).comeFromOutside++; inc(noLonger, r.today.reason + ' -> ' + r.then.on); }
  }
  for (const r of rows) if (r.then.on && (r.board || r.change === 'comes-in')) { b(r.then.on).then++; g(r.then.group).then++; if (r.kept) g(r.then.group).thenWithOfficialFigures++; }
  const moves = Object.fromEntries(Object.entries(matrix).sort((a, b) => b[1].length - a[1].length).map(([k, list]) => [k, { listings: list.length, marketCapUsd: list.reduce((n, r) => n + (r.marketCap || 0), 0), tickers: list.sort((x, y) => (y.marketCap || 0) - (x.marketCap || 0)).map((r) => r.ticker) }]));
  const thin = (k) => Object.entries(groups).filter(([, v]) => v[k] < MIN_COHORT_N).map(([n, v]) => n + ' ' + v[k]).sort();
  return { boardListings: on.length, boardFirms: new Set(on.map((r) => r.cik)).size, outsideListings: off.length, change, outside, boards, otherBoard: moves, newlyExcluded: sorted(excluded), noLongerExcluded: sorted(noLonger),
    ungeklaertBySic: sorted(ungeklaertBySic), groups, groupsBelow: { limit: MIN_COHORT_N, today: thin('today'), then: thin('then'), thenWithOfficialFigures: thin('thenWithOfficialFigures') } };
}

const quote = (x) => { const s = x === null || x === undefined ? '' : String(x); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function main(argv) {
  const opt = { out: 'outputs/sic-sector' }, names = { '--sec': 'sec', '--universe': 'universe', '--snapshots': 'snapshots', '--as-of': 'asOf', '--kept': 'kept', '--out': 'out' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  const lacking = ['sec', 'universe', 'snapshots', 'asOf'].filter((k) => !opt[k]);
  if (lacking.length) { console.error('missing arguments: ' + lacking.map((k) => '--' + (k === 'asOf' ? 'as-of' : k)).join(' ')); return 2; }
  process.env.RUN_DATE_UTC = opt.asOf; // the price-age guard counts from the run day; without this a frozen day would age
  const map = require('../configs/sic-board-map.json'), index = indexSicMap(map), byTicker = new Map(), subsOf = new Map();
  for (const [cik, ts] of Object.entries(JSON.parse(fs.readFileSync(path.join(opt.sec, 'ciks.json'), 'utf8')).ciks)) for (const t of ts) byTicker.set(t, cik);
  const kept = opt.kept ? new Set(JSON.parse(fs.readFileSync(opt.kept, 'utf8')).rows.filter((r) => r.on).map((r) => r.ticker)) : null;
  const subs = (cik) => { if (!subsOf.has(cik)) { const s = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(opt.sec, 'subs', cik + '.json.gz')))); subsOf.set(cik, { sic: s.sic, title: s.sicDescription }); } return subsOf.get(cik); };
  const rows = [], errors = [], left = { foreignSuffix: { onBoard: 0, outside: 0 }, withoutCik: { onBoard: [], outside: 0 } }, differs = [], words = new Set();
  for (const u of JSON.parse(fs.readFileSync(opt.universe, 'utf8')).rows) {
    const cik = byTicker.get(u.t);
    if (!cik) { if (u.t.includes('.')) left.foreignSuffix[inStartList(u) ? 'onBoard' : 'outside']++; else if (inStartList(u)) left.withoutCik.onBoard.push(u.t); else left.withoutCik.outside++; continue; }
    try {
      const snapshot = prepareSnapshot(JSON.parse(fs.readFileSync(path.join(opt.snapshots, safeSnapshotFilename(u.t)), 'utf8'))), firm = subs(cik), official = sicSector(firm.sic, index);
      words.add(snapshot.meta.industry);
      const r = { ticker: u.t, name: u.n, cik, marketCap: snapshot.marketCap?.value ?? u.mc ?? null, sic: official.sic, sicTitle: map.codes[official.sic]?.title || firm.title || null, board: u.b || null, sectorToday: snapshot.meta.sector || null, industryToday: snapshot.meta.industry || null, sector: official.sector, industry: official.industry, openExclusion: official.openExclusion, state: official.state, reason: official.reason, kept: kept ? kept.has(u.t) : null, ...comparePlaces(snapshot, official, u.b || null) };
      if (u.b && r.today.on !== u.b) differs.push(u.t + ': export ' + u.b + ', router ' + (r.today.on || r.today.reason));
      rows.push(r);
    } catch (e) { errors.push(u.t + ': ' + e.message); }
  }
  // A word of the map that no snapshot carries would route by sector alone and lose an exclusion without a trace.
  const unknownWords = [...new Set([...index.byCode.values()].map((g) => g.industry).filter((i) => i && !words.has(i)))];
  const report = { mapVersion: index.version, asOf: opt.asOf, notLinked: left, errors, exportAndRouterDiffer: differs, mapWordsNoListingCarries: unknownWords, ...summarise(rows), rows };
  fs.mkdirSync(opt.out, { recursive: true });
  writeFileAtomic(path.join(opt.out, 'report.json'), JSON.stringify(report) + '\n');
  const cols = [['ticker', (r) => r.ticker], ['name', (r) => r.name], ['cik', (r) => r.cik], ['marketCapUsd', (r) => r.marketCap], ['sic', (r) => r.sic], ['sicTitle', (r) => r.sicTitle], ['change', (r) => r.change], ['boardToday', (r) => r.board], ['reasonToday', (r) => r.today.reason], ['boardOfficial', (r) => r.then.on], ['reasonOfficial', (r) => (r.state === 'ungeklaert' ? r.reason : r.then.reason)], ['sectorToday', (r) => r.sectorToday], ['industryToday', (r) => r.industryToday], ['sectorOfficial', (r) => r.sector], ['industryOfficial', (r) => r.industry], ['openExclusion', (r) => r.openExclusion]];
  writeFileAtomic(path.join(opt.out, 'listings.csv'), [cols.map((c) => c[0]).join(','), ...rows.sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0)).map((r) => cols.map((c) => quote(c[1](r))).join(','))].join('\n') + '\n');
  const { rows: _, ...shown } = report;
  console.log(JSON.stringify(shown, null, 1));
  return errors.length ? 1 : 0;
}
if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { comparePlaces, summarise };
