'use strict';
/**
 * scripts/report-dates-report.js: the three report dates of all US board listings (W17 step 2, shadow).
 *
 * Reads submissions files, the universe, board-history and the earnings calendar from disk and writes a report; nothing in
 * the live programs reads it. Today's dates are read only to describe the difference.
 *
 *   node scripts/report-dates-report.js --sec <dir with subs/ and ciks.json> --universe <filter/universum.json>
 *     --history <board-history dir> --calendar <earnings-calendar.json> --as-of YYYY-MM-DD
 *     [--registrant-lib <lib/sec-registrant-history.js>] [--cleared <configs/sec-registrant-cleared.json>] [--out outputs/report-dates]
 *
 * Output: <out>/listings.json (one row per listing), <out>/report.json, <out>/sample.json (seeded, for the check against the
 * press release). Exit 0, or 1 when a firm's file is missing or unreadable, 2 on wrong arguments.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { reportDates } = require('../lib/report-dates.js');
const { isMetadataSnapshot } = require('../lib/snapshot-fs.js');
const { evaluateBoard } = require('../lib/e2-earnings-blowout.js');
const { inStartList } = require('../lib/us-start-list.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

const SAMPLE_SEED = 20261222, SAMPLE_SIZE = 25, SAMPLE_FROM = '2025-07-01';
const DAY = 86400000;
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

/** Seeded generator (mulberry32), so that the sample can be drawn again. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Rows of a board vintage, both tracks. */
const vintageRows = (v) => ['profitable', 'unprofitable'].flatMap((t) => v?.cohort?.[t] || []);

/**
 * What the boards carried: the vintage of the data day (what the E2 reader reads) and, over all vintages up to it, the latest
 * report date per ticker that was not in the future on the data day.
 */
function boardHistory(dir, asOf) {
  const today = new Map(), lastPast = new Map(), vintages = [];
  for (const day of fs.readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= asOf).sort()) {
    for (const name of fs.readdirSync(path.join(dir, day)).filter((n) => n.endsWith('.json') && !isMetadataSnapshot(n))) {
      const v = readJson(path.join(dir, day, name));
      if (!v.cohort) continue;
      if (day === asOf) vintages.push(v);
      for (const r of vintageRows(v)) {
        const d = r.pit?.earningsDate;
        if (!d) continue;
        if (day === asOf) today.set(r.ticker, d);
        if (d <= asOf && !(lastPast.get(r.ticker) >= d)) lastPast.set(r.ticker, d);
      }
    }
  }
  if (!vintages.length) throw new Error('no board vintage of ' + asOf);
  return { today, lastPast, vintages };
}

/** Bucket of a difference in days, official release minus the date carried today. */
function bucket(n) {
  const a = Math.abs(n);
  return a === 0 ? '0' : a === 1 ? (n < 0 ? '-1' : '+1') : a <= 7 ? (n < 0 ? '-2..-7' : '+2..+7') : a <= 45 ? (n < 0 ? '-8..-45' : '+8..+45') : n < 0 ? 'below -45' : 'above +45';
}

/** The E2 alerts of the data day with a given date lookup. */
function e2Run(vintages, asOf, earningsOf) {
  const alerts = [], gaps = {};
  for (const v of vintages) for (const t of Object.values(evaluateBoard(v, { now: asOf, earningsOf }).tracks)) {
    for (const a of t.triggered) alerts.push(a.ticker);
    for (const g of t.dataGaps) inc(gaps, g.reason);
  }
  return { alerts: alerts.sort(), gaps };
}

function main(argv) {
  const opt = { out: path.join('outputs', 'report-dates') };
  const names = { '--sec': 'sec', '--universe': 'universe', '--history': 'history', '--calendar': 'calendar', '--as-of': 'asOf',
    '--registrant-lib': 'registrantLib', '--cleared': 'cleared', '--out': 'out' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  const lacking = ['sec', 'universe', 'history', 'calendar', 'asOf'].filter((k) => !opt[k]);
  if (lacking.length) { console.error('missing arguments: ' + lacking.join(', ')); return 2; }
  // The registrants to hold back come from the s4 step. Without that rule a date could belong to another business, so no run.
  const { registrantHistory } = require(path.resolve(opt.registrantLib || path.join(__dirname, '..', 'lib', 'sec-registrant-history.js')));
  const clearedFile = opt.cleared || path.join(__dirname, '..', 'configs', 'sec-registrant-cleared.json');
  const cleared = readJson(clearedFile).entries;

  const byTicker = new Map();
  for (const [cik, ts] of Object.entries(readJson(path.join(opt.sec, 'ciks.json')).ciks)) for (const t of ts) byTicker.set(t, cik);
  const board = readJson(opt.universe).rows.filter(inStartList), started = board.filter((r) => !r.b).length;
  const left = { withSuffix: 0, withoutCik: [] }, rows = [], errors = [];
  for (const r of board) {
    const cik = byTicker.get(r.t);
    if (!cik) { if (r.t.includes('.')) left.withSuffix++; else left.withoutCik.push(r.t); continue; }
    let subs;
    try { subs = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(opt.sec, 'subs', cik + '.json.gz'))).toString('utf8')); }
    catch (e) { errors.push({ ticker: r.t, cik, error: e.code || e.message }); continue; }
    const held = registrantHistory(subs, { asOf: opt.asOf, cleared });
    const d = reportDates(subs, { asOf: opt.asOf });
    rows.push({ ticker: r.t, board: r.b || null, cik, name: subs.name, category: d.category, status: held.unclear ? 'changed-registrant' : d.status,
      ...(held.unclear ? { periods: [], next: null, deregistration: null, unmatchedResults: [] } : { periods: d.periods, next: d.next, deregistration: d.deregistration, unmatchedResults: d.unmatchedResults }) });
  }
  rows.sort((a, b) => (a.ticker < b.ticker ? -1 : 1));

  const report = { asOf: opt.asOf, boardListings: board.length, ...(started && { startedListings: started }), notLinked: { withSuffix: left.withSuffix, withoutCik: left.withoutCik.sort() },
    linkedListings: rows.length, firms: new Set(rows.map((r) => r.cik)).size, errors, status: {} };
  const newest = report.newestPeriod = {};
  const count = (field, value) => { const c = newest[field] = newest[field] || { date: 0, empty: 0, reasons: {} }; if (value?.date) c.date++; else { c.empty++; inc(c.reasons, value?.reason || 'no-period'); } };
  const all = report.allPeriodsFrom2025 = { periods: 0, release: 0, releaseReasons: {}, deadline: 0, filedAfterLatestPossibleDeadline: 0, filedAfterPresentStatusDeadline: 0 };
  for (const r of rows) {
    inc(report.status, r.status);
    const p = r.periods[0], why = r.status === 'ok' ? null : { date: null, reason: r.status };
    for (const k of ['earningsReleaseDate', 'regulatoryFilingDate', 'filingDeadline']) count(k, why || p[k]);
    for (const x of r.periods.filter((q) => q.periodEnd >= '2025-01-01')) {
      all.periods++;
      if (x.earningsReleaseDate.date) all.release++; else inc(all.releaseReasons, x.earningsReleaseDate.reason);
      const d = x.filingDeadline;
      if (!d.date) continue;
      all.deadline++;
      // A report filed within the extension of a notice is still counted here: the list says late against the plain deadline.
      if (x.regulatoryFilingDate.date > d.latestDate) all.filedAfterLatestPossibleDeadline++;
      if (x.regulatoryFilingDate.date > d.date) all.filedAfterPresentStatusDeadline++;
    }
  }
  const next = report.next = { computed: 0, notDueYet: 0, overdue: [], overdueButDeregistered: [], noDeadline: {} };
  for (const r of rows) {
    const n = r.next;
    if (!n || n.overdue === null) { inc(next.noDeadline, r.status !== 'ok' ? r.status : n?.reason || 'none'); continue; }
    next.computed++;
    if (!n.overdue) { next.notDueYet++; continue; }
    const item = { ticker: r.ticker, cik: r.cik, name: r.name, board: r.board, category: r.category, form: n.form, periodEnd: n.periodEnd, lastDay: n.lastDay, notice: n.notice, deregistration: r.deregistration };
    next[r.deregistration ? 'overdueButDeregistered' : 'overdue'].push(item);
  }
  report.unmatchedResultsListings = rows.filter((r) => r.unmatchedResults.length).length;

  const history = boardHistory(opt.history, opt.asOf), calendar = readJson(opt.calendar);
  const todayDate = (t) => history.today.get(t) || calendar[t]?.date || null; // the order of lib/e2-earnings-blowout.js
  const official = new Map(rows.map((r) => [r.ticker, r.periods[0]?.earningsReleaseDate.date || null]));
  const e2Listings = new Set(history.vintages.flatMap(vintageRows).map((r) => r.ticker));
  const cmp = report.against = {};
  const sets = { dateTheE2ReaderReads: todayDate, lastPastDateTheBoardsCarried: (t) => history.lastPast.get(t) || null };
  for (const [name, read] of Object.entries(sets)) {
    const c = cmp[name] = { listings: rows.length, both: 0, same: 0, differ: 0, onlyToday: 0, onlyOfficial: 0, neither: 0, differenceDays: {}, todayIsInTheFuture: 0 };
    for (const r of rows) {
      const a = read(r.ticker), b = official.get(r.ticker);
      if (a && a > opt.asOf) c.todayIsInTheFuture++;
      if (a && b) { c.both++; c[a === b ? 'same' : 'differ']++; inc(c.differenceDays, a > opt.asOf ? 'today is the next report (future)' : bucket(days(a, b))); }
      else if (a) c.onlyToday++; else if (b) c.onlyOfficial++; else c.neither++;
    }
  }
  const usRows = rows.filter((r) => e2Listings.has(r.ticker));
  const todayOf = (t) => { const d = todayDate(t); return d ? { date: d, source: 'today' } : null; };
  const officialOf = (t) => { if (!official.has(t)) return todayOf(t); const d = official.get(t); return d ? { date: d, source: 'official' } : null; };
  report.e2 = { usListingsOnTheBoardsOfTheDay: usRows.length,
    wouldLoseTheDate: usRows.filter((r) => todayDate(r.ticker) && !official.get(r.ticker)).length,
    wouldChangeTheDate: usRows.filter((r) => todayDate(r.ticker) && official.get(r.ticker) && todayDate(r.ticker) !== official.get(r.ticker)).length,
    wouldKeepTheDate: usRows.filter((r) => todayDate(r.ticker) && todayDate(r.ticker) === official.get(r.ticker)).length,
    wouldGainADate: usRows.filter((r) => !todayDate(r.ticker) && official.get(r.ticker)).length,
    today: e2Run(history.vintages, opt.asOf, todayOf), withOfficialUsDates: e2Run(history.vintages, opt.asOf, officialOf) };

  const pool = rows.flatMap((r) => r.periods.filter((p) => p.earningsReleaseDate.date && p.periodEnd >= SAMPLE_FROM).map((p) => ({ ticker: r.ticker, cik: r.cik, name: r.name, ...p })));
  const rand = seeded(SAMPLE_SEED);
  for (let i = pool.length - 1; i > 0; i--) { const k = Math.floor(rand() * (i + 1)); [pool[i], pool[k]] = [pool[k], pool[i]]; }

  fs.mkdirSync(opt.out, { recursive: true });
  writeFileAtomic(path.join(opt.out, 'listings.json'), JSON.stringify(rows));
  writeFileAtomic(path.join(opt.out, 'sample.json'), JSON.stringify(pool.slice(0, SAMPLE_SIZE), null, 1) + '\n');
  writeFileAtomic(path.join(opt.out, 'report.json'), JSON.stringify(report, null, 1) + '\n');
  console.log(JSON.stringify(report, null, 1));
  return errors.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main };
