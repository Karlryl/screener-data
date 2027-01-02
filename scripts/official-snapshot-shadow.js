'use strict';
/**
 * scripts/official-snapshot-shadow.js: every official US part put together and scored once, in isolation (W17 step 6). SHADOW.
 *
 * Starts from the list of US listings of the size report, hands the finished parts of each firm to the one loader
 * (lib/official-snapshot.js), writes the new records and scores the admitted ones with the scoring of the boards. The Yahoo hand
 * tables, the stored SEC annual series (accepted against Yahoo) and every published path stay out. No network.
 *
 * node scripts/official-snapshot-shadow.js --snapshots <dir> --statements <dir> --dates <dir> --size <dir> --admission <dir>
 *   --ciks <file> --as-of 2026-12-19 --out <dir outside every repository> [--rounding <dir>] [--frozen <calibration.json>] [--fx <official-fx.json of the store>]
 * --rounding: folder with changes.csv of scripts/filed-precision-report.js, made from the same statements.
 * --frozen: calibration of a run on vendor figures; the growth boards are scored a second time against it, for comparison only.
 * Exit 0 ok, 1 input unreadable or inconsistent, 2 wrong arguments.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const readline = require('node:readline');
const ROOT = path.join(__dirname, '..');
const { officialSnapshot } = require('../lib/official-snapshot.js');
const { fieldClassOf } = require('../lib/snapshot-field-classes.js');
const { usdPerUnit } = require('../lib/official-fx.js');
const { indexSicMap } = require('../lib/sic-sector.js');
const { boardSector, applyRounding, roundingByFirm, newestEmpty, trackBasis } = require('../lib/official-parts.js');

const OPTIONS = { '--snapshots': 'snapshots', '--statements': 'statements', '--dates': 'dates', '--size': 'size', '--admission': 'admission', '--ciks': 'ciks', '--as-of': 'asOf',
  '--out': 'out', '--rounding': 'rounding', '--frozen': 'frozen', '--fx': 'fx' };
const OPTIONAL = ['rounding', 'frozen', 'fx'];
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && new Date(s + 'T00:00:00Z').toJSON()?.slice(0, 10) === s;
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw new Error(f + ': ' + e.message); } };
const add = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const bySize = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
const quantile = (xs, p) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };

/** The first folder above (or at) a path that belongs to a git checkout, or null. */
function checkoutOf(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) { if (fs.existsSync(path.join(d, '.git'))) return d; if (path.dirname(d) === d) return null; }
}

function byTicker(rows, name) {
  if (!Array.isArray(rows) || !rows.length) throw new Error(name + ': no rows');
  const map = new Map();
  for (const r of rows) { if (map.has(r.ticker)) throw new Error(`${name}: ${r.ticker} stands there twice`); map.set(r.ticker, r); }
  return map;
}

/** Rows of changes.csv by the listing they stand under, one per firm. The reasons hold no comma and no quote; a file with one is refused. */
function readRounding(dir) {
  const out = new Map();
  if (!dir) return out;
  const file = path.join(dir, 'changes.csv'), [head, ...lines] = fs.readFileSync(file, 'utf8').trim().split('\n'), columns = head.split(',');
  for (const line of lines) {
    const cells = line.split(',');
    if (line.includes('"') || cells.length !== columns.length) throw new Error(file + ': a row cannot be read: ' + line.slice(0, 80));
    const row = Object.fromEntries(columns.map((c, i) => [c, cells[i]]));
    if (!out.has(row.ticker)) out.set(row.ticker, []);
    out.get(row.ticker).push(row);
  }
  return out;
}

/**
 * Reads the parts and builds one record per listing.
 * @param {object} opt Paths as in the header, `asOf`, and optionally `rawOf(ticker)` in place of the stored snapshot
 *   (the poison run) and `load` in place of the loader (its counter-check).
 * @returns {Promise<{records: object[], input: object}>} Per listing { ticker, cik, board, admitted, failedPoints, snapshot, empty }.
 */
async function assemble(opt) {
  const size = byTicker(readJson(path.join(opt.size, 'listings.json')), 'size'), dates = byTicker(readJson(path.join(opt.dates, 'listings.json')), 'dates');
  const admission = byTicker(readJson(path.join(opt.admission, 'listings.json')), 'admission');
  const admissionReport = readJson(path.join(opt.admission, 'report.json')), ciks = readJson(opt.ciks), rounding = readRounding(opt.rounding);
  if (admissionReport.asOf !== opt.asOf) throw new Error(`the admission was decided for ${admissionReport.asOf}, not for ${opt.asOf}`);
  const directory = { source: 'SEC company_tickers.json', asOf: String(ciks.fetchedAt).slice(0, 10) }, cikOf = new Map(Object.entries(ciks.ciks).flatMap(([cik, ts]) => ts.map((t) => [t, cik])));
  const corrections = roundingByFirm(rounding, (t) => cikOf.get(t));
  const table = readJson(opt.fx || path.join(ROOT, 'external-data', 'official-fx.json')), index = indexSicMap(readJson(path.join(ROOT, 'configs', 'sic-board-map.json')));
  for (const t of admission.keys()) if (!size.has(t)) throw new Error('admission: ' + t + ' is not in the list of listings');

  const input = { listings: size.size, withAdmission: admission.size, withoutSnapshot: [], rounding: { emptied: 0, notAdded: 0, listings: 0 }, currencies: {} };
  // Windows knows no file CON.json: a copy unpacked there has the name with a line in front.
  const rawOf = opt.rawOf || ((ticker) => { const f = [ticker, '_' + ticker].map((n) => path.join(opt.snapshots, n + '.json')).find((x) => fs.existsSync(x)); return f ? readJson(f) : null; });
  const load = opt.load || officialSnapshot, records = new Map(), firms = new Map();
  for (const [ticker, a] of admission) if (a.cik) { if (!firms.has(a.cik)) firms.set(a.cik, []); firms.get(a.cik).push(ticker); }

  const build = (ticker, statements) => {
    const a = admission.get(ticker), cik = cikOf.get(ticker) || null, raw = rawOf(ticker);
    if (!raw) input.withoutSnapshot.push(ticker);
    let rounded = { statements, emptied: 0, notAdded: 0 };
    if (statements) rounded = applyRounding(statements, corrections.get(statements.cik));
    if (rounded.emptied) input.rounding.listings++;
    input.rounding.emptied += rounded.emptied; input.rounding.notAdded += rounded.notAdded;
    const currency = statements?.currency, official = {
      ...(rounded.statements && { statements: rounded.statements }), ...(cik && { listing: { ticker, cik, ...directory } }),
      fx: { rates: currency && currency !== 'USD' ? { [currency]: usdPerUnit(currency, opt.asOf, table) } : {} },
      size: size.get(ticker).evidence, sector: boardSector(a.evidence?.board, index),
      ...(dates.has(ticker) && { dates: dates.get(ticker) }), admission: { admitted: a.admitted, failedPoints: a.failedPoints, notes: a.notes, evidence: a.evidence },
    };
    if (currency) add(input.currencies, currency);
    const { snapshot, empty } = load(raw || {}, official);
    records.set(ticker, { ticker, cik, board: a.evidence?.board?.board ?? null, admitted: a.admitted, failedPoints: a.failedPoints, snapshot, empty });
  };
  let read = 0;
  for await (const line of readline.createInterface({ input: fs.createReadStream(path.join(opt.statements, 'statements.ndjson.gz')).pipe(zlib.createGunzip()), crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    const statements = JSON.parse(line);
    if (statements.asOf !== opt.asOf) throw new Error(`statements of ${statements.cik}: as of ${statements.asOf}, not ${opt.asOf}`);
    read++;
    for (const ticker of firms.get(statements.cik) || []) build(ticker, statements);
  }
  if (!read) throw new Error('statements: no record');
  input.statementRecords = read;
  for (const ticker of admission.keys()) if (!records.has(ticker)) build(ticker, null);
  return { records: [...admission.keys()].map((t) => records.get(t)), input, outside: [...size.values()].filter((r) => !admission.has(r.ticker)) };
}

/** Runs fn with the clock standing at noon of a day, so that two runs write the same bytes. */
function atNoon(day, fn) {
  const Real = globalThis.Date, now = Real.parse(day + 'T12:00:00Z');
  globalThis.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
  try { return fn(); } finally { globalThis.Date = Real; }
}

/** One snapshot behind a recorder of every leaf that is read. */
function recorded(node, at, seen) {
  if (node === null || typeof node !== 'object') return node;
  const known = new Map();
  return new Proxy(node, { get(target, key, self) {
    const value = Reflect.get(target, key, self);
    if (typeof key === 'symbol' || typeof value === 'function' || (Array.isArray(target) && key === 'length')) return value;
    const p = Array.isArray(target) ? at + '[]' : at ? `${at}.${key}` : key;
    if (value === null || typeof value !== 'object') { seen.add(p); return value; }
    if (!known.has(key)) known.set(key, recorded(value, p, seen));
    return known.get(key);
  } });
}

/** Company fields that the axes of the formulas, the split into tracks and the routing read, each with its readers. */
function inputsOf(snapshots, { formulas, rawAxisValue, trackOf, route }) {
  const readers = {}, note = (name, snapshot, fn) => {
    const seen = new Set(); fn(recorded(snapshot, '', seen));
    for (const p of seen) { if (p.endsWith('.basis')) continue; let c; // the evidence mark every series is checked against, no input
      try { c = fieldClassOf(p).class; } catch { continue; } if (c === 'company') (readers[p] ||= new Set()).add(name); }
  };
  for (const s of snapshots) {
    const r = route(s);
    note('route', s, route);
    if (r.action !== 'route') continue;
    const formula = formulas[r.formulaId], split = trackOf(s, formula), track = split === 'undecided' ? 'profitable' : split;
    if (formula.splitMetric !== 'none') note('track', s, (x) => trackOf(x, formula));
    for (const ax of formula.axes) note(ax.key, s, (x) => rawAxisValue(x, ax.key, formula, track, null, null));
  }
  // An empty position of a series is seen without its `.value`; it is the same field.
  for (const p of Object.keys(readers)) if (readers[p + '.value']) { for (const name of readers[p]) readers[p + '.value'].add(name); delete readers[p]; }
  return Object.fromEntries(Object.entries(readers).sort(([a], [b]) => (a < b ? -1 : 1)).map(([p, set]) => [p, [...set].sort()]));
}

/** The newest position of a field: { has, older, reason }. */
function newestOf(record, field) {
  const at = (index) => { let node = record.snapshot; for (const k of field.replace(/\[\]/g, () => `.${index}`).split('.')) node = node?.[k]; return node; };
  const has = (v) => v !== null && v !== undefined && typeof v !== 'object';
  if (has(at(0))) return { has: true };
  const series = field.includes('[]'), older = series && [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].some((i) => has(at(i)));
  for (let p = field.replace(/\[\]/g, '[0]'); ; p = p.replace(/(?:\.[^.[\]]+|\[0\])$/, '')) {
    const why = record.empty[p] || record.empty[p.replace(/\[0\]/g, '[]')];
    if (why) return { has: false, older, reason: why };
    if (!/[.[]/.test(p)) return { has: false, older, reason: 'not-in-the-record' };
  }
}

/** Per field how many admitted firms have the newest figure, how many only an older one, and why it is missing. */
function fieldCounts(records, readers) {
  return Object.fromEntries(Object.entries(readers).map(([field, by]) => {
    const row = { has: 0, onlyOlder: 0, none: 0, readBy: by, reasons: {} };
    for (const r of records) { const n = newestOf(r, field); if (n.has) row.has++; else { row[n.older ? 'onlyOlder' : 'none']++; add(row.reasons, n.reason.replace(/^(rounding:[a-z-]+).*/, '$1')); } }
    row.reasons = bySize(row.reasons);
    return [field, row];
  }));
}

/** How many quarters of operating income the admitted firms with a newest margin keep for the margin trajectory, and what ended the window of the others. */
function basisCounts(records) {
  const mark = 'not-proven-on-one-basis-with-the-newest-quarter:', out = { noQuarters: 0, noNewestMargin: 0, keptAll: 0, keptQuarters: {}, lossYearOneQuarter: { newestPositive: 0, newestNegative: 0 }, shortened: {}, without: {} };
  const { profitTierOf } = require('../src/scoring/profit-tier.js'), num = (x) => x?.value ?? x ?? null;
  for (const r of records) {
    const series = r.snapshot.timeseries?.opIncQ || [], kept = series.findLastIndex((x) => x !== null) + 1;
    if (!series.length) { out.noQuarters++; continue; }
    // Without a newest margin there is no trajectory, and nothing was cut.
    if (series[0] === null || !(num(r.snapshot.timeseries.revenueQ?.[0]) > 0)) { out.noNewestMargin++; continue; }
    add(out.keptQuarters, String(kept));
    const cut = Object.entries(r.empty).find(([p, why]) => /^timeseries\.opIncQ\[\d+\]$/.test(p) && why.startsWith(mark));
    // Loss years the cut left with one quarter. The label does not depend on a second one (profitState in src/scoring/profit-tier.js); the count says for how many no course can be read.
    if (cut && kept === 1 && profitTierOf(r.snapshot) === 'nicht-profitabel') out.lossYearOneQuarter[num(series[0]) >= 0 ? 'newestPositive' : 'newestNegative']++;
    if (cut) add(kept > 1 ? out.shortened : out.without, cut[1].slice(mark.length));
    else if (kept > 1) out.keptAll++;
    else add(out.without, 'no-older-quarter-with-a-figure');
  }
  return { ...out, shortened: bySize(out.shortened), without: bySize(out.without) };
}

const RESULT = ['ticker', 'action', 'reason', 'formulaId', 'track', 'score', 'scoreBase', 'coverageAxes', 'coverageWeight', 'cohortN', 'cohortFallback', 'lamps', 'overview', 'phase'];
/**
 * Scores the records with the scoring of the boards and writes its boards below out.
 * @param {object[]} records Admitted records of assemble().
 * @param {{asOf: string, out: string, frozen: (object|null)}} opt frozen: calibration for the comparison run.
 * @returns {object} { rows, growth, quality, smallcap, frozen, scoring } with the counts of the report.
 */
function score(records, { asOf, out, frozen }) {
  // The age rule and the size floor take the data day from here (lib/annual-pairs.js); it is set before the scoring loads.
  process.env.RUN_DATE_UTC = asOf;
  const S = require('../src/scoring/score.js'), R = require('../src/scoring/run-screener.js'), formulas = require('../src/scoring/formulas/index.js'), { route } = require('../src/scoring/router.js');
  const { writeJsonAtomic } = require('../lib/atomic-write.js'), universe = records.map((r) => r.snapshot), topN = universe.length;
  return atNoon(asOf, () => {
    const write = (name, value) => { fs.mkdirSync(path.dirname(path.join(out, name)), { recursive: true }); writeJsonAtomic(path.join(out, name), value, { indent: 1 }); };
    const results = S.scoreUniverse(universe, formulas, {}), ranked = S.produceRankings(results, { topN, overviewFull: true });
    for (const [id, b] of Object.entries(ranked.full)) write(`growth/${id}.json`, b);
    write('growth/overview.json', ranked.overviewFull); write('growth/survival.json', ranked.survival); write('growth/calibration.json', results.calibration ?? null);
    const rows = results.map((e) => Object.fromEntries(RESULT.map((k) => [k, k === 'scoreBase' ? e._scoreBase ?? null : e[k] ?? null])));
    const axes = Object.fromEntries(Object.entries(results.calibrationLive.cohortBases).map(([k, v]) => [k, { firms: v.n, ...Object.fromEntries(Object.entries(v.axes).map(([a, xs]) => [a, xs.filter(Number.isFinite).length])) }]));
    const quiet = console.log, warned = [], warn = console.warn; console.log = () => {}; console.warn = (m) => warned.push(String(m));
    try { R.runQualityPass(universe, topN, path.join(out, 'quality')); R.runSmallcapPass(universe, topN, path.join(out, 'smallcap')); } finally { console.log = quiet; console.warn = warn; }
    const inputs = inputsOf(universe, { formulas, rawAxisValue: S.rawAxisValue, trackOf: S.trackOf, route });

    // What limits learned from vendor figures do to the same firms.
    const compare = (mine, other) => { const b = new Map(other.filter((e) => Number.isFinite(e.score)).map((e) => [e.ticker, e.score])), d = mine.filter((e) => Number.isFinite(e.score) && b.has(e.ticker)).map((e) => Math.abs(e.score - b.get(e.ticker)));
      return { firms: d.length, medianChange: quantile(d, 0.5), p90Change: quantile(d, 0.9), largestChange: quantile(d, 1), over5Points: d.filter((x) => x > 5).length }; };
    const drift = (d) => ({ ok: d.ok, maxKs: d.maxKs, limit: d.ksThreshold, axesDrifted: d.drifted.length, axes: d.drifted });
    const reference = R.loadSmallcapReference(), sc = R.scoreSmallcapUniverse(universe, reference), smallcapFormulas = require('../src/scoring/formulas/smallcap/index.js'), { smallcapRoute } = require('../src/scoring/smallcap-route.js');
    const scLive = S.scoreUniverse(universe, smallcapFormulas, { classify: smallcapRoute, growthBoost: false });
    const small = { reference: { version: reference.version, dataDay: reference.dataDay, coverageFloor: reference.coverageFloor }, // Without a firm in the band there is nothing to compare; an empty side would count as drift in every axis.
      ...(Object.keys(sc.calibrationLive.cohortBases).length ? { drift: drift(R.smallcapReferenceDrift(sc.calibrationLive, reference)), againstOwnLimits: compare(sc, scLive) } : { noFirmInTheBand: true }),
       cohorts: Object.fromEntries(Object.entries(sc.calibrationLive.cohortBases).map(([k, v]) => [k, { firms: v.n, inReference: reference.calibration.cohortBases[k]?.n ?? 0 }])) };
    let growthFrozen = null;
    if (frozen) { const f = S.scoreUniverse(universe, formulas, { refCalibration: frozen }); growthFrozen = { drift: drift(S.calibrationDrift(f.calibrationLive, frozen)), againstOwnLimits: compare(results, f) }; }
    const cohorts = {}; for (const e of rows) if (e.action === 'route') (cohorts[`${e.formulaId}|${e.track}`] ||= []).push(e.ticker);
    return { rows, inputs, axes, minCohort: S.MIN_COHORT_N, cohorts: Object.fromEntries(Object.entries(cohorts).map(([k, v]) => [k, v.length]).sort()), excluded: bySize(ranked.excluded), survival: ranked.survival.length,
      quality: readJson(path.join(out, 'quality', 'index.json')), smallcapIndex: readJson(path.join(out, 'smallcap', 'index.json')), smallcap: small, growthFrozen, warned };
  });
}

/** Counts of the run in both directions: what came in, what is held back and why, what the scoring still leaves out. */
function reportOf({ records, input, outside }, scored) {
  const formulas = require('../src/scoring/formulas/index.js'), basisOf = (r) => trackBasis(r.snapshot, formulas[r.board]?.splitMetric);
  const admitted = records.filter((r) => r.admitted), row = new Map(scored.rows.map((r) => [r.ticker, r])), boards = {};
  const of = (b) => (boards[b || 'no official board'] ||= { listings: 0, admitted: 0, heldBack: 0, heldBackPoints: {}, heldBackReasons: {}, scored: 0, notScored: {}, unlikeBoard: 0 });
  for (const r of records) {
    const b = of(r.board); b.listings++;
    if (!r.admitted) { b.heldBack++; for (const p of r.failedPoints) { add(b.heldBackPoints, p.point); for (const why of p.reasons) add(b.heldBackReasons, `${p.point}: ${why}`); } continue; }
    b.admitted++;
    const e = row.get(r.ticker);
    if (e.action === 'route') { b.scored++; if (e.formulaId !== r.board) b.unlikeBoard++; } else add(b.notScored, e.reason === 'track-undecided' ? `track-undecided:${basisOf(r)}` : e.reason || e.action);
  }
  for (const b of Object.values(boards)) { b.heldBackPoints = bySize(b.heldBackPoints); b.heldBackReasons = bySize(b.heldBackReasons); b.notScored = bySize(b.notScored); }
  const newest = {}, basis = {};
  for (const r of admitted) { for (const p of newestEmpty(r.snapshot)) add(newest, p); add(basis[formulas[r.board]?.splitMetric] ||= {}, basisOf(r)); }
  const small = Object.entries(scored.cohorts).filter(([, n]) => n < scored.minCohort);
  return { input, outsideTheAdmission: { listings: outside.length, withCik: outside.filter((r) => r.cik).length, withoutCik: outside.filter((r) => !r.cik).length },
    admitted: admitted.length, heldBack: records.length - admitted.length, scored: scored.rows.filter((r) => r.action === 'route').length, boards,
    excludedByTheScoring: scored.excluded, survival: scored.survival, minCohort: scored.minCohort, cohorts: scored.cohorts, cohortsTooSmall: Object.fromEntries(small),
    quality: { counts: scored.quality.counts, excluded: scored.quality.excluded }, smallcap: { ...scored.smallcap, counts: scored.smallcapIndex.counts, excluded: scored.smallcapIndex.excluded },
    growthFrozen: scored.growthFrozen, axes: scored.axes, fields: fieldCounts(admitted, scored.inputs), marginTrajectoryBasis: basisCounts(admitted), newestEmptyOlderFilled: bySize(newest), trackRestsOn: basis, warnings: scored.warned };
}

/** Runs the whole step; returns the exit code. */
async function main(argv) {
  const opt = {}, usage = 'usage: see the head of scripts/official-snapshot-shadow.js';
  for (let i = 0; i < argv.length; i++) {
    const key = OPTIONS[argv[i]], value = argv[++i];
    if (!key || !value || value.startsWith('--')) { console.error(usage); return 2; }
    opt[key] = value;
  }
  if (Object.values(OPTIONS).some((k) => !opt[k] && !OPTIONAL.includes(k)) || !isDay(opt.asOf)) { console.error(usage); return 2; }
  const checkout = checkoutOf(opt.out);
  if (checkout) { console.error(`--out lies inside the checkout ${checkout}; this run writes outside every repository`); return 2; }
  try {
    fs.mkdirSync(opt.out, { recursive: true });
    const mark = path.join(opt.out, 'NOT-CURRENT.txt'); fs.writeFileSync(mark, 'The run that started here has not finished.\n');
    const built = await assemble(opt);
    const scored = score(built.records.filter((r) => r.admitted), { asOf: opt.asOf, out: opt.out, frozen: opt.frozen ? readJson(opt.frozen) : null }), report = { asOf: opt.asOf, ...reportOf(built, scored) };
    const gz = zlib.createGzip(), file = fs.createWriteStream(path.join(opt.out, 'records.ndjson.gz')), done = new Promise((ok, no) => { file.on('finish', ok); file.on('error', no); });
    gz.pipe(file); for (const r of built.records) if (!gz.write(JSON.stringify(r) + '\n')) await new Promise((ok) => gz.once('drain', ok)); gz.end(); await done;
    fs.writeFileSync(path.join(opt.out, 'rows.json'), JSON.stringify(scored.rows, null, 0) + '\n'); fs.writeFileSync(path.join(opt.out, 'report.json'), JSON.stringify(report, null, 1) + '\n');
    fs.rmSync(mark);
    console.log(JSON.stringify({ listings: report.input.listings, admitted: report.admitted, scored: report.scored, excluded: report.excludedByTheScoring, cohortsTooSmall: report.cohortsTooSmall }, null, 1));
    return 0;
  } catch (e) { console.error('[official-snapshot-shadow] ' + e.stack); return 1; }
}

module.exports = { assemble, score, basisCounts, atNoon, recorded, newestOf, reportOf, checkoutOf, main };
if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
