'use strict';
/**
 * scripts/sec-official-boards.js: which US board listings would keep their board with official figures alone (W17, shadow).
 *
 * Reads the store of scripts/sec-official-report.js and today's snapshots. For each listing it takes today's snapshot, removes
 * every company figure of the vendor, puts the official ones in their place (or null) and asks the scoring's own functions
 * (router, data gate, axes) what they can still compute. The requirements therefore come from the code, not from a list here. It
 * scores and ranks nothing and writes only its own report.
 *
 *   node scripts/sec-official-boards.js --store outputs/sec-official --snapshots <dir> [--out outputs/sec-official/boards.json]
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const formulas = require('../src/scoring/formulas/index.js');
const { routeEntry, rawAxisValue } = require('../src/scoring/score.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');

const QUARTERS = { revenueQ: 'revenue', grossProfitQ: 'grossProfit', opIncQ: 'operatingIncome', netIncomeQ: 'netIncome' };
const YEARS = { annualRev: ['revenue', 1], annualGP: ['grossProfit', 1], annualOpInc: ['operatingIncome', 1], annualNetIncome: ['netIncome', 1], annualFCF: ['freeCashFlow', 1], annualOCF: ['operatingCashFlow', 1],
  annualCapex: ['capex', -1], annualSBC: ['shareBasedCompensation', 1], annualRnD: ['researchDevelopment', 1], annualSGA: ['sellingGeneralAdministrative', 1], annualDepreciation: ['depreciationAmortization', 1],
  annualShares: ['dilutedShares', 1], annualRepurchase: ['repurchases', -1], annualDividendsPaid: ['dividendsPaid', -1] };
const BALANCE = { totalCash: 'cash', totalAssets: 'assets', currentAssets: 'currentAssets', currentLiabilities: 'currentLiabilities', totalLiabilities: 'liabilities', totalEquity: 'equity', accountsReceivable: 'receivables', netPPE: 'netPPE' };
const SCALARS = new Set(['annualSBC', 'annualRnD', 'annualSGA', 'annualDepreciation', 'annualShares', 'annualRepurchase', 'annualDividendsPaid', 'annualCapex']);
const MARKET = new Set(['insidersOwnership', 'fiftyTwoWeekHigh', 'beta', 'targetMeanPrice', 'targetMedianPrice', 'numberOfAnalystOpinions', 'recommendationMean', 'recommendationKey']);

/**
 * An older comparison with eight quarters: it does not check whether they are on one basis (quartersOnOneBasis in lib/official-snapshot.js),
 * so its margin trajectory only counts as covered here and is no figure to use.
 * Today's snapshot with the vendor's company figures replaced by the official ones; what is not official is null.
 * @param {object} snapshot Today's snapshot, not changed.
 * @param {object} official One entry of the official store.
 * @returns {object} A snapshot in the same shape.
 */
function officialSnapshot(snapshot, official) {
  const val = (c) => (c && c.value !== null && c.value !== undefined ? c.value : null), wrap = (v) => (v === null ? null : { value: v });
  const q = (official.quarters || []).slice(0, 8), y = official.years || [], b = official.balance || [], d = official.derived || {};
  const timeseries = {}, annual = {}, metrics = {};
  for (const [key, name] of Object.entries(QUARTERS)) { timeseries[key] = q.map((r) => wrap(val(r[name]))); timeseries[key + 'Ends'] = q.map((r) => r.end); }
  for (const [key, [name, sign]] of Object.entries(YEARS)) { const v = y.map((r) => (val(r[name]) === null ? null : sign * val(r[name]))); annual[key] = SCALARS.has(key) ? v : v.map(wrap); annual[key + 'Ends'] = y.map((r) => r.end); }
  annual.annualBalance = y.map((r) => { const at = b.find((x) => Math.abs(Date.parse(x.end) - Date.parse(r.end)) <= 3 * 864e5); return Object.fromEntries(Object.entries(BALANCE).map(([k, n]) => [k, at ? val(at[n]) : null])); });
  annual.annualBalanceEnds = y.map((r) => r.end);
  for (const [k, v] of Object.entries(snapshot.metrics || {})) if (MARKET.has(k)) metrics[k] = v;
  for (const [k, c] of [['revenueTTM', d.ttm?.revenue], ['revenueGrowthYoY', d.growthYoY], ['grossMargin', d.margins?.gross], ['operatingMargin', d.margins?.operating], ['fcfMarginTTM', d.margins?.freeCashFlow]]) metrics[k] = wrap(val(c));
  const { statementPeriods, annualRevNewerYear, opIncSource, ...meta } = snapshot.meta;
  const { secAnnual, ...rest } = snapshot;
  return { ...rest, meta: { ...meta, reportingCurrency: official.currency || meta.reportingCurrency }, timeseries, annual, metrics };
}

/** Routing and axes of one snapshot: the board it reaches or the reason, and which weighted axes have a value. */
function assess(snapshot) {
  const e = routeEntry(snapshot, formulas);
  if (e.action !== 'route') return { on: false, reason: e.action + ':' + (e.reason || e.track) };
  let present = 0, total = 0;
  const missing = [];
  for (const a of e.formula.axes) {
    const w = a.w[e.track];
    if (!(w > 0)) continue;
    total += w;
    if (Number.isFinite(rawAxisValue(snapshot, a.key, e.formula, e.track, null, null))) present += w; else missing.push(a.key);
  }
  return present ? { on: true, board: e.formulaId, weight: present / total, missing } : { on: false, reason: 'exclude:no-axes' };
}

const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
function main(argv) {
  const opt = {}, names = { '--store': 'store', '--snapshots': 'snapshots', '--out': 'out' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.store || !opt.snapshots) { console.error('missing arguments: --store and --snapshots are required'); return 2; }
  const byFirm = new Map();
  for (const r of JSON.parse(fs.readFileSync(path.join(opt.store, 'listings.json'), 'utf8'))) (byFirm.get(r.cik) || byFirm.set(r.cik, []).get(r.cik)).push(r);
  const fresh = () => ({ listings: 0, kept: 0, lost: 0, lostReasons: {}, allAxes: 0, weightAtLeast80: 0, weightSum: 0, missingAxes: {}, today: { kept: 0, allAxes: 0, weightSum: 0, missingAxes: {} } });
  const total = fresh(), boards = {}, rows = [];
  for (const line of zlib.gunzipSync(fs.readFileSync(path.join(opt.store, 'statements.ndjson.gz'))).toString('utf8').trim().split('\n')) {
    const official = JSON.parse(line);
    for (const r of byFirm.get(official.cik) || []) {
      const file = path.join(opt.snapshots, safeSnapshotFilename(r.ticker));
      if (!fs.existsSync(file)) { rows.push({ ticker: r.ticker, board: r.board, on: false, reason: 'no-snapshot' }); continue; }
      const snap = JSON.parse(fs.readFileSync(file, 'utf8')), now = assess(snap), then = official.status === 'ok' ? assess(officialSnapshot(snap, official)) : { on: false, reason: official.status };
      rows.push({ ticker: r.ticker, board: r.board, ...then, today: now });
      for (const s of [total, boards[r.board] = boards[r.board] || fresh()]) {
        s.listings++;
        if (now.on) { s.today.kept++; s.today.weightSum += now.weight; if (!now.missing.length) s.today.allAxes++; for (const k of now.missing) inc(s.today.missingAxes, k); }
        if (!then.on) { s.lost++; inc(s.lostReasons, then.reason); continue; }
        s.kept++; s.weightSum += then.weight; if (!then.missing.length) s.allAxes++; if (then.weight >= 0.8) s.weightAtLeast80++;
        for (const k of then.missing) inc(s.missingAxes, k);
      }
    }
  }
  for (const s of [total, ...Object.values(boards)]) for (const x of [s, s.today]) { x.meanWeight = x.kept ? Math.round(x.weightSum / x.kept * 1000) / 1000 : null; delete x.weightSum; }
  const report = { note: 'marginTrajectory counts as covered without a check that its quarters are on one basis; the shadow run over the official records checks it', total, boards, rows };
  writeFileAtomic(opt.out || path.join(opt.store, 'boards.json'), JSON.stringify(report) + '\n');
  console.log(JSON.stringify({ total, boards }, null, 1));
  return 0;
}
if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { officialSnapshot, assess };
