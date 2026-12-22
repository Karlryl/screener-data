'use strict';
/**
 * scripts/sec-official-report.js: official SEC statements of all US board listings (W17 step 4/4a, shadow).
 *
 * Reads companyfacts and submissions from disk, writes the official store and a report, and changes nothing else. Today's
 * snapshot values are read only to describe the difference; they never reach lib/sec-official-statements.js.
 *
 *   node scripts/sec-official-report.js --sec <dir with facts/, subs/, ciks.json> --universe <filter/universum.json>
 *     --snapshots <dir> --as-of YYYY-MM-DD [--instances <cache of scripts/sec-instance-fetch.js>] [--out outputs/sec-official] [--workers 3]
 *
 * Output: <out>/statements.ndjson.gz (one line per firm), <out>/report.json, <out>/listings.json (one row per listing).
 * Exit 0 when every firm could be read, 1 when one could not, 2 on wrong arguments.
 */
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { officialStatements, REVENUE_ORDER, OTHER_TOTALS } = require('../lib/sec-official-statements.js');
const { pitSingleQuarters } = require('../lib/sec-single-quarters.js');
const { readInstance, withInstances } = require('../lib/sec-xbrl-instance.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

const TOL = 0.01, DAY = 86400000, SET_QUARTERS = 8;
// Yahoo moves a filed period end to a month end; a quarter lies 91 days from the next, so 20 days cannot mix two.
const END_TOL = 20;
const has = (c) => !!c && c.value !== null && c.value !== undefined;
const dist = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
const close = (a, b) => Math.abs(a - b) <= TOL * Math.max(Math.abs(a), Math.abs(b));

/** Fields compared with today's snapshot: official line, vendor series and the series that carries its period ends. */
const QUARTER_FIELDS = [
  ['revenue', 'revenueQ', 'revenueQEnds'], ['grossProfit', 'grossProfitQ', 'grossProfitQEnds'], ['operatingIncome', 'opIncQ', 'opIncQEnds'],
  ['netIncome', 'netIncomeQ', 'revenueQEnds']]; // netIncomeQ has no ends of its own yet (step 1), so its period is that of revenueQ
const num = (x) => (Number.isFinite(x) ? x : Number.isFinite(x?.value) ? x.value : null);

/** Newest vendor value of a series with its period end. */
function vendorNewest(group, key, endsKey) {
  const v = group?.[key], ends = group?.[endsKey];
  if (!Array.isArray(v) || !v.length || num(v[0]) === null) return null;
  return { value: num(v[0]), end: (ends?.[0] || '').slice(0, 10) || null };
}

/** Today's value against the official one: same period first, then size. */
function compare(cell, officialEnd, today) {
  if (!has(cell)) return { state: today ? 'official-empty' : 'both-empty' };
  if (!today) return { state: 'no-value-today' };
  if (!today.end) return { state: 'period-today-unknown' };
  if (dist(today.end, officialEnd) > END_TOL) return { state: today.end < officialEnd ? 'official-newer' : 'today-newer', today: today.value, todayEnd: today.end };
  return { state: close(cell.value, today.value) ? 'within' : 'outside', today: today.value, todayEnd: today.end };
}

/** Why an official quarter and today's value differ, judged only by what the filings themselves contain. */
function explain(companyfacts, cell, today, asOf, meta) {
  if (meta.fx) return 'currency-converted-today';
  if (today === 0) return 'zero-today';
  if (close(-today, cell.value)) return 'sign';
  for (const f of [1000, 1e6, 0.001, 1e-6]) if (close(today * f, cell.value)) return 'scale';
  const gaap = companyfacts.facts['us-gaap'] || {}, hits = [];
  const own = (gaap[cell.concept]?.units?.[cell.unit] || []);
  if (own.some((f) => f.start && dist(f.start, cell.start) <= 3 && dist(f.end, cell.end) <= 3 && close(f.val, today))) return 'other-version-of-the-same-line';
  for (const [concept, node] of Object.entries(gaap)) {
    if (concept === cell.concept || /ProForma/.test(concept)) continue;
    const rows = (node.units?.[cell.unit] || []).filter((f) => f.start && f.end <= cell.end.replace(/.$/, '9') && dist(f.end, cell.end) < 420);
    if (!rows.some((f) => dist(f.end, cell.end) <= 3)) continue;
    const q = pitSingleQuarters(rows, { asOf }).find((x) => dist(x.end, cell.end) <= 3);
    if (q && close(q.val, today)) hits.push(concept);
  }
  if (!hits.length) return 'unexplained';
  const rank = [...REVENUE_ORDER, ...OTHER_TOTALS, 'ProfitLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic'];
  hits.sort((a, b) => (rank.indexOf(a) + 1 || 99) - (rank.indexOf(b) + 1 || 99));
  return 'other-line:' + hits[0];
}

function readGz(file) { return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')); }

/** The filings of a firm that companyfacts leaves out and that were fetched as XBRL instances. */
function cachedInstances(dir, cik) {
  const folder = dir && path.join(dir, cik);
  if (!folder || !fs.existsSync(folder)) return [];
  return fs.readdirSync(folder).filter((n) => n.endsWith('.json')).sort().map((n) => {
    const filing = JSON.parse(fs.readFileSync(path.join(folder, n), 'utf8'));
    return { accn: filing.accn, ...readInstance(zlib.gunzipSync(fs.readFileSync(path.join(folder, filing.accn + '.xml.gz'))).toString('utf8'), filing) };
  });
}

/** One firm: its official store entry and one row per listing. */
function processFirm({ cik, listings }, opt) {
  const factsFile = path.join(opt.sec, 'facts', cik + '.json.gz'), subsFile = path.join(opt.sec, 'subs', cik + '.json.gz');
  const plain = fs.existsSync(factsFile) ? readGz(factsFile) : null, subs = fs.existsSync(subsFile) ? readGz(subsFile) : null;
  const instances = cachedInstances(opt.instances, cik), facts = instances.length ? withInstances(plain, instances) : plain;
  const recent = subs?.filings?.recent, filings = [];
  if (recent) for (let i = 0; i < recent.form.length; i++) if (/^10-[QK]/.test(recent.form[i])) filings.push({ form: recent.form[i], filed: recent.filingDate[i], reportDate: recent.reportDate[i], accn: recent.accessionNumber[i] });
  const official = officialStatements(facts, { asOf: opt.asOf, sic: subs?.sic, filings });
  const entry = { cik, name: subs?.name || null, sic: subs?.sic || null, ...official };
  const rows = listings.map(({ ticker, board }) => {
    const file = path.join(opt.snapshots, ticker + '.json'), snap = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    const row = { ticker, cik, board, sic: entry.sic, status: official.status, currency: official.currency, newest: official.newest?.end || null, ...(instances.length && { missingAtSource: instances.length }), snapshot: !!snap, fields: {} };
    const meta = { fx: !!snap && (snap.meta.reportingCurrency !== official.currency || (snap.meta.reportingCurrencyOriginal || snap.meta.reportingCurrency) !== official.currency) };
    const today = vendorNewest(snap?.timeseries, 'revenueQ', 'revenueQEnds');
    row.todayEnd = today?.end || null; row.revenueToday = today && row.todayEnd && row.newest && dist(row.todayEnd, row.newest) <= END_TOL ? today.value : null;
    const q0 = official.quarters[0];
    for (const [name, key, ends] of QUARTER_FIELDS) {
      const cell = q0?.[name] || { value: null, reason: official.status };
      const c = compare(cell, q0?.end, vendorNewest(snap?.timeseries, key, ends));
      if (c.state === 'outside') c.cause = explain(facts, cell, c.today, opt.asOf, meta);
      row.fields[name] = { value: cell.value, reason: cell.reason, settledRounding: cell.settledRounding, rejected: cell.rejected, concept: cell.concept, proof: cell.proof, derivation: cell.derivation, ...c };
    }
    row.set = cutOver(official);
    return row;
  });
  return { entry, rows };
}

/** What a listing would show at the cut: every group either complete or with the first gap and its reason. */
function cutOver(official) {
  const q = official.quarters, out = {};
  const run = (name, newestPrinted) => {
    if (official.status !== 'ok') return official.status;
    for (let i = 0; i < SET_QUARTERS; i++) {
      if (!q[i]) return 'fewer-than-eight-quarters-filed';
      if (!has(q[i][name]) && !(newestPrinted && q[i][name].newestPrinted)) return (i === 0 ? 'newest-quarter:' : i === 4 ? 'year-ago-quarter:' : 'other-quarter:') + q[i][name].reason;
      if (i && dist(q[i - 1].end, q[i].end) > 125) return 'quarters-do-not-adjoin';
    }
    return null;
  };
  for (const n of ['revenue', 'operatingIncome', 'netIncome', 'grossProfit']) { out[n + '8Q'] = run(n); out[n + '8QIfNewestPrintedWins'] = run(n, true); }
  const d = official.derived || {};
  const one = (c) => (official.status !== 'ok' ? official.status : has(c) ? null : c?.reason || 'missing');
  out.revenueNewest = one(q[0]?.revenue); out.revenueGrowth = one(d.growthYoY); out.revenueTTM = one(d.ttm?.revenue);
  out.netIncomeTTM = one(d.ttm?.netIncome); out.freeCashFlowTTM = one(d.ttm?.freeCashFlow);
  // A 10-K reports the year's average, not the fourth quarter's: at a fiscal year end the year's count stands for the newest one.
  const y = official.years || [], y0 = y[0], atYearEnd = q[0] && y0 && dist(q[0].end, y0.end) <= 3, shares = has(q[0]?.dilutedShares) || !atYearEnd ? q[0]?.dilutedShares : y0.dilutedShares;
  out.dilutedSharesNewest = one(shares);
  const noYear = official.status !== 'ok' ? official.status : y0 ? null : 'no-annual-report-yet';
  const years = (name, n) => { if (noYear) return noYear; for (let i = 0; i < n; i++) { if (!y[i]) return 'fewer-than-' + n + '-years-filed'; if (!has(y[i][name])) return 'year-' + (i + 1) + ':' + y[i][name].reason; } return null; };
  for (const [name, key] of [['revenue', 'revenue'], ['operatingIncome', 'operatingIncome'], ['netIncome', 'netIncome'], ['grossProfit', 'grossProfit']]) { out[key + '2Y'] = years(name, 2); out[key + '5Y'] = years(name, 5); }
  out.freeCashFlowYear = years('freeCashFlow', 1); out.shareBasedCompensationYear = years('shareBasedCompensation', 1);
  const b0 = official.balance?.[0], balance = (names) => (official.status !== 'ok' ? official.status : names.map((n) => (has(b0?.[n]) ? null : n + ':' + (b0?.[n]?.reason || 'missing'))).find(Boolean) || null);
  out.balance = balance(['cash', 'assets', 'equity']); out.balanceCurrent = balance(['currentAssets', 'currentLiabilities']); out.balanceLiabilities = balance(['liabilities']);
  out.revenueNewestAndYearAgo = out.revenueNewest || out.revenueGrowth;
  return out;
}

if (!isMainThread) {
  for (const firm of workerData.firms) {
    try { const { entry, rows } = processFirm(firm, workerData.opt); parentPort.postMessage({ cik: firm.cik, line: JSON.stringify(entry), rows }); }
    catch (e) { parentPort.postMessage({ cik: firm.cik, error: String(e && e.message || e) }); }
  }
}

/** Complete sets: the brief's, the quarters of the first cut, and everything a firm page shows. Every listing is complete or not in each. */
const SETS = {
  brief: ['revenueNewestAndYearAgo', 'netIncomeTTM', 'freeCashFlowYear'],
  quarters: ['revenue8Q', 'operatingIncome8Q', 'netIncome8Q'],
  full: ['revenue8Q', 'operatingIncome8Q', 'netIncome8Q', 'revenue5Y', 'operatingIncome5Y', 'netIncome5Y', 'freeCashFlowYear', 'balance', 'dilutedSharesNewest'],
};
const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
const sorted = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
const short = (r) => String(r).split(':').slice(0, 3).join(':');

/** Counts over all listings; every figure with its reverse. */
function summarise(rows) {
  const firms = new Set(rows.map((r) => r.cik)), report = { listings: rows.length, firms: firms.size, status: {}, fields: {}, cut: {} };
  for (const r of rows) inc(report.status, r.status);
  for (const [name] of QUARTER_FIELDS) {
    const f = report.fields[name] = { official: 0, officialFirms: 0, empty: 0, emptyReasons: {}, openedByRounding: 0, state: {}, causes: {}, proof: {} }, with1 = new Set();
    for (const r of rows) {
      const c = r.fields[name];
      if (c.value === null) { f.empty++; inc(f.emptyReasons, short(c.reason)); } else { f.official++; if (c.settledRounding) f.openedByRounding++; with1.add(r.cik); if (c.proof) inc(f.proof, c.proof); }
      inc(f.state, c.state); if (c.cause) inc(f.causes, c.cause);
    }
    f.officialFirms = with1.size; f.emptyReasons = sorted(f.emptyReasons); f.state = sorted(f.state); f.causes = sorted(f.causes); f.proof = sorted(f.proof);
  }
  for (const k of Object.keys(rows[0]?.set || {})) {
    const c = report.cut[k] = { complete: 0, empty: 0, reasons: {} };
    for (const r of rows) if (r.set[k] === null) c.complete++; else { c.empty++; inc(c.reasons, short(r.set[k])); }
    c.reasons = sorted(c.reasons);
  }
  const best = report.revenueCandidates = {}; // refused concepts and, as description only, whether today's value equals them
  for (const r of rows) for (const c of r.fields.revenue.rejected || []) {
    const b = best[c.why] = best[c.why] || { listings: 0, equalsToday: 0, differsFromToday: 0 };
    b.listings++; if (c.value !== null && r.revenueToday !== null) b[close(c.value, r.revenueToday) ? 'equalsToday' : 'differsFromToday']++;
  }
  report.completeSets = {};
  for (const [name, needs] of Object.entries(SETS)) {
    const set = report.completeSets[name] = { needs, complete: 0, incomplete: 0, missesOnly: {}, missesAny: {}, boards: {} };
    for (const r of rows) {
      const m = needs.filter((k) => r.set[k] !== null), b = set.boards[r.board] = set.boards[r.board] || { complete: 0, incomplete: 0, missesOnly: {} };
      if (!m.length) { set.complete++; b.complete++; continue; }
      set.incomplete++; b.incomplete++;
      if (r.status !== 'ok') { inc(set.missesOnly, 'no-10-Q-or-10-K'); inc(b.missesOnly, 'no-10-Q-or-10-K'); continue; }
      for (const k of m) inc(set.missesAny, k);
      if (m.length === 1) { inc(set.missesOnly, m[0]); inc(b.missesOnly, m[0]); }
    }
    set.missesOnly = sorted(set.missesOnly); set.missesAny = sorted(set.missesAny);
  }
  report.newerQuarterThanToday = { officialNewer: 0, same: 0, todayNewer: 0, unknown: 0 };
  for (const r of rows) {
    const n = r.fields.revenue.value === null || !r.todayEnd ? 'unknown' : dist(r.newest, r.todayEnd) <= END_TOL ? 'same' : r.newest > r.todayEnd ? 'officialNewer' : 'todayNewer';
    report.newerQuarterThanToday[n]++;
  }
  return report;
}

async function main(argv) {
  const opt = { out: path.join('outputs', 'sec-official'), workers: String(Math.max(1, Math.min(3, os.availableParallelism() - 1))) };
  const names = { '--sec': 'sec', '--universe': 'universe', '--snapshots': 'snapshots', '--as-of': 'asOf', '--instances': 'instances', '--out': 'out', '--workers': 'workers' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  const lacking = ['sec', 'universe', 'snapshots', 'asOf'].filter((k) => !opt[k]);
  if (lacking.length) { console.error('missing arguments: ' + lacking.join(', ')); return 2; }
  const byTicker = new Map();
  for (const [cik, ts] of Object.entries(JSON.parse(fs.readFileSync(path.join(opt.sec, 'ciks.json'), 'utf8')).ciks)) for (const t of ts) byTicker.set(t, cik);
  const board = JSON.parse(fs.readFileSync(opt.universe, 'utf8')).rows.filter((r) => r.b), firms = new Map();
  const left = { withSuffix: 0, withoutCik: [] };
  for (const r of board) {
    const cik = byTicker.get(r.t);
    if (!cik) { if (r.t.includes('.')) left.withSuffix++; else left.withoutCik.push(r.t); continue; }
    (firms.get(cik) || firms.set(cik, { cik, listings: [] }).get(cik)).listings.push({ ticker: r.t, board: r.b });
  }
  const list = [...firms.values()].sort((a, b) => (a.cik < b.cik ? -1 : 1)), n = Math.max(1, Number(opt.workers) || 1);
  const lines = new Map(), rows = [], errors = [];
  await Promise.all(Array.from({ length: n }, (_, k) => new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: { firms: list.filter((_x, i) => i % n === k), opt } });
    w.on('message', (m) => { if (m.error) errors.push({ cik: m.cik, error: m.error }); else { lines.set(m.cik, m.line); rows.push(...m.rows); } });
    w.on('error', reject); w.on('exit', (code) => (code ? reject(new Error('worker exit ' + code)) : resolve()));
  })));
  rows.sort((a, b) => (a.ticker < b.ticker ? -1 : 1));
  const report = { asOf: opt.asOf, boardListings: board.length, notLinked: { withSuffix: left.withSuffix, withoutCik: left.withoutCik.sort() }, errors, ...summarise(rows) };
  fs.mkdirSync(opt.out, { recursive: true });
  writeFileAtomic(path.join(opt.out, 'statements.ndjson.gz'), zlib.gzipSync([...lines.keys()].sort().map((k) => lines.get(k)).join('\n') + '\n'));
  writeFileAtomic(path.join(opt.out, 'listings.json'), JSON.stringify(rows));
  writeFileAtomic(path.join(opt.out, 'report.json'), JSON.stringify(report, null, 1) + '\n');
  console.log(JSON.stringify(report, null, 1));
  if (errors.length) console.error(errors.length + ' firms could not be read');
  return errors.length ? 1 : 0;
}

if (isMainThread && require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e); process.exitCode = 1; });
module.exports = { compare, cutOver, summarise, vendorNewest };
