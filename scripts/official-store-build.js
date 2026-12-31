#!/usr/bin/env node
'use strict';
/**
 * scripts/official-store-build.js: runs the finished scripts of the official figures in their order and leaves every part of one data day in
 * its own folder (W17 step 10). Computes no figure itself and reads no network.
 *
 *   node --max-old-space-size=6000 scripts/official-store-build.js --inputs <folder of official-store-inputs.js> --out <new folder outside every checkout>
 *     --as-of YYYY-MM-DD --snapshots <dir> --prices <prices/YYYY-MM-DD.json> [--view <official-view.json of the same day>]
 *     [--history board-history] [--calendar earnings-calendar.json]
 *
 * Always over all firms of the input folder. Firms on its open list, and listings without a stored snapshot, are taken out before the first
 * script and named in build.json, because the scripts refuse a whole run over one unread report.
 * Exit 0: every part is there. 1: the inputs are not complete, a script did not end with 0 or a part is of another day; what follows is not run.
 */
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), { spawnSync } = require('node:child_process');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { loadManifest, unfinished, usableRows, changedFiles, shareEvidence } = require('../lib/official-store-inputs.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');
const { sortUnread } = require('./official-corpus.js');
const ROOT = path.join(__dirname, '..'), FLOOR_USD = '800000000', CASH = 'official-cash-balance.js';
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** The steps: [part, script, arguments, file whose field asOf has to be the data day (null: the file has none)]. */
function steps({ inputs, out, asOf, snapshots, prices, history, calendar, view }) {
  const i = (...x) => path.join(inputs, ...x), o = (...x) => path.join(out, ...x), universe = ['--universe', o('universe.json')], sec = ['--sec', i('sec')], day = ['--as-of', asOf];
  const withFolder = (name, dir) => (fs.existsSync(dir) && fs.readdirSync(dir).length ? [name, dir] : []), withInstances = (dir) => withFolder('--instances', dir);
  return [
    ['statements', 'sec-official-report.js', [...sec, ...universe, '--snapshots', snapshots, ...day, '--print', i('print'), ...withInstances(i('instances')), ...withFolder('--predecessors', i('predecessors')), '--out', o('statements')], 'statements/report.json'],
    ['rounding', 'filed-precision-report.js', ['--statements', o('statements'), '--precision', i('precision'), ...withInstances(i('precision-instances')), '--out', o('rounding')], 'rounding/report.json'],
    ['dates', 'report-dates-report.js', [...sec, ...universe, '--history', history, '--calendar', calendar, ...day, '--out', o('dates')], 'dates/report.json'],
    ['sector', 'sic-sector-report.js', [...sec, ...universe, '--snapshots', snapshots, ...day, '--out', o('sector')], 'sector/report.json'],
    ['shares', 'sec-official-shares-report.js', ['--cache', i('shares'), '--subs', i('sec', 'subs'), ...universe, '--snapshots', snapshots, '--prices', prices, ...shareEvidence(inputs), ...day, '--out', o('shares')], 'shares/report.json'],
    ['new-shares', 'sec-new-shares-report.js', ['--shares', o('shares'), '--subs', i('sec', 'subs'), ...day, '--cache', i('new-shares', 'cache.ndjson'), '--out', o('new-shares')], null],
    ['size', 'official-size-report.js', ['--shares', o('shares'), '--fsn', i('shares', 'fsn'), ...day, '--floor', FLOOR_USD, '--cover', i('cover', 'cover.ndjson'), '--new-shares', o('new-shares', 'new-shares.json'), '--facts', i('sec', 'facts'), '--out', o('size')], 'size/report.json'],
    ['readings', 'annual-report-readings-input.js', ['--dates', o('dates', 'listings.json'), '--out', o('readings.json')], null],
    // The day the filing lists are complete for is the data day: the index of that day has been read.
    ['admission', 'official-admission-report.js', ['--dates', o('dates'), '--statements', o('statements'), '--size', o('size'), '--sector', o('sector'), '--code-release', path.join(ROOT, 'configs', 'sic-code-release.json'), ...day, '--fetched-at', asOf, '--readings', o('readings.json'), '--out', o('admission')], 'admission/report.json'],
    ['records', 'official-snapshot-shadow.js', ['--snapshots', snapshots, '--statements', o('statements'), '--dates', o('dates'), '--size', o('size'), '--admission', o('admission'), '--rounding', o('rounding'), '--ciks', i('ciks.json'), ...day, '--out', o('records')], 'records/report.json'],
    ['eps', 'official-eps-report.js', ['--records', o('records', 'records.ndjson.gz'), '--facts', i('sec', 'facts'), '--shares', o('shares'), ...day, '--out', o('eps.json')], 'eps.json'],
    ['cash', CASH, [...(view ? ['--view', view] : []), '--statements', o('statements'), '--rounding', o('rounding'), '--shares', o('shares'), '--size', o('size'), '--facts', i('sec', 'facts'), '--subs', i('sec', 'subs'), '--print', i('print'), '--face', i('sec', 'face'), ...day, '--out', o('cash.json')], 'cash.json'],
  ];
}

const asOfIn = (part, file) => { const x = readJson(file); return part === 'rounding' ? x.input.asOf : x.asOf; };

/** Annual report readings that no longer count because the firm has filed a newer report; the rule is that of the admission gate. */
function lapsedReadings(listings, readings) {
  const rows = [];
  for (const l of listings) if (l.failedPoints.some((p) => p.reasons.includes('reading-of-another-report'))) rows.push({ ticker: l.ticker, cik: l.cik, read: readings[l.cik]?.readers[0]?.accn || null, onlyReason: l.failedPoints.length === 1 });
  return rows;
}

/**
 * Builds all parts.
 * @param {object} opt inputs, out, asOf, snapshots, prices, history, calendar, view, and as test seams run(script, args) -> exit code and scriptExists(name).
 * @returns {Promise<object>} Content of build.json.
 */
async function build(opt) {
  const { inputs, out, asOf } = opt, m = loadManifest(inputs), missing = unfinished(m, asOf);
  if (missing.length) throw new Error('the input folder is not complete for ' + asOf + ': ' + missing.join(', '));
  if (fs.existsSync(out) && fs.readdirSync(out).length) throw new Error('the output folder is not empty: ' + path.basename(out));
  const fx = path.join(ROOT, 'external-data', 'official-fx.json'), sameFx = opt.sameFx || (() => fs.readFileSync(fx).equals(fs.readFileSync(path.join(inputs, 'official-fx.json'))));
  if (!sameFx()) throw new Error('external-data/official-fx.json is not the table of the input folder; copy it there first, because the loader reads only that place');
  const cikOf = new Map(Object.entries(m.list.ciks).flatMap(([cik, ts]) => ts.map((t) => [t, cik]))), rows = usableRows(m), kept = rows.filter((r) => fs.existsSync(path.join(opt.snapshots, safeSnapshotFilename(r.t))));
  if (!kept.length) throw new Error('no listing with a stored snapshot');
  const changed = changedFiles(inputs, m, [...new Set(kept.map((r) => cikOf.get(r.t)))].sort());
  if (changed.length) throw new Error('files of the input folder differ from its manifest: ' + changed.length + ', first ' + changed.slice(0, 5).join(', '));
  fs.mkdirSync(out, { recursive: true });
  writeFileAtomic(path.join(out, 'universe.json'), JSON.stringify({ rows: kept }) + '\n');
  const run = opt.run || ((script, args) => spawnSync(process.execPath, ['--max-old-space-size=6000', path.join(__dirname, script), ...args], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true }).status);
  const exists = opt.scriptExists || ((script) => fs.existsSync(path.join(__dirname, script)));
  const named = (key) => Object.fromEntries([...new Set(kept.map((r) => cikOf.get(r.t)))].sort().filter((cik) => m.firms[cik][key]).map((cik) => [cik, m.firms[cik][key]]));
  // The switch gives no figures to a firm with a correction nobody has read. One read from its own XBRL file is read, also when it only adds a pay table.
  const ownFile = (cik, accn) => ['.xml.gz', '.json'].every((end) => fs.existsSync(path.join(inputs, 'instances', cik, accn + end)));
  const unread = Object.fromEntries(Object.entries(named('notInFacts')).map(([cik, list]) => [cik, list.filter((x) => !ownFile(cik, x.accn))]).filter(([, list]) => list.length));
  const left = new Set(kept); let report = null;
  for (const [part, script, args, dated] of steps(opt)) {
    if (part === 'cash' && !exists(script)) throw new Error('part cash: scripts/' + CASH + ' is not in this checkout (draft #275); every other part is there, but without it there is no store');
    if (part === 'cash' && opt.view && !fs.existsSync(opt.view)) throw new Error('part cash: the official-view.json given with --view is not there');
    const started = Date.now(), code = await run(script, part === 'statements' ? [...args, '--precision', path.join(opt.inputs, 'precision')] : args);
    if (code !== 0) throw new Error('part ' + part + ': ' + script + ' ended with ' + code);
    if (dated) { const day = asOfIn(part, path.join(out, dated)); if (day !== asOf) throw new Error('part ' + part + ' is of ' + day + ', not of ' + asOf); }
    (opt.log || console.log)('[official-store-build] ' + part + ' ' + Math.round((Date.now() - started) / 1000) + ' s');
    if (part !== 'admission') continue;
    // Written here, so that the lapsed readings are named also when a later part stops; a store without all parts is refused by the package.
    report = { schema: 'official-store-build/v1', asOf, listings: kept.length, open: m.open, withoutSnapshot: rows.filter((r) => !left.has(r)).map((r) => r.t), notNamedBySec: m.list.unknown.length, fxSha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(inputs, 'official-fx.json'))).digest('hex'),
      daysWithoutIndex: m.notes.daysWithoutIndex || [], notInFacts: unread, notListed: named('notListed'),
      lapsedReadings: lapsedReadings(readJson(path.join(out, 'admission', 'listings.json')), readJson(path.join(out, 'readings.json'))) };
    writeFileAtomic(path.join(out, 'build.json'), JSON.stringify(report, null, 1) + '\n');
    // Known limit, visible and no stop: such a firm keeps its figures.
    const older = [...sortUnread(report, 'build.json').older].sort();
    (opt.log || console.log)((older.length ? '::warning::' : '') + '[official-store-build] older report not read, without a correction: ' + older.length + ' firms' + (older.length ? ', their figures stay: ' + older.slice(0, 40).join(', ') + (older.length > 40 ? ' and more' : '') : ''));
  }
  return report;
}

async function main(argv) {
  const opt = { history: path.join(ROOT, 'board-history'), calendar: path.join(ROOT, 'earnings-calendar.json') }, names = { '--inputs': 'inputs', '--out': 'out', '--as-of': 'asOf', '--snapshots': 'snapshots', '--prices': 'prices', '--view': 'view', '--history': 'history', '--calendar': 'calendar' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || !argv[i + 1]) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (['inputs', 'out', 'snapshots', 'prices'].some((k) => !opt[k]) || !/^\d{4}-\d{2}-\d{2}$/.test(opt.asOf || '')) { console.error('usage: see the head of scripts/official-store-build.js'); return 2; }
  for (const k of ['inputs', 'out', 'snapshots', 'prices', 'history', 'calendar', 'view']) if (opt[k]) opt[k] = path.resolve(opt[k]);
  const r = await build(opt);
  console.log(JSON.stringify({ asOf: r.asOf, listings: r.listings, open: Object.keys(r.open).length, withoutSnapshot: r.withoutSnapshot.length, lapsedReadings: r.lapsedReadings.length }));
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error('::error::[official-store-build] ' + e.message); process.exitCode = 1; });
module.exports = { build, steps, main };
