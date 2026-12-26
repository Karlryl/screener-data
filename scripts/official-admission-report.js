'use strict';
/**
 * scripts/official-admission-report.js: the admission gate over every US board listing, a shadow report (W17 b3).
 *
 * Reads four finished inputs, each a folder with its own report.json: dates (listings.json of report-dates-report.js), statements
 * (listings.json and statements.ndjson.gz), size (listings.json of official-size-report.js), sector (listings.csv); the code release
 * (sic-code-release.json); the earlier SEC ticker map and the read registrant changes (both in this repository, other files by option)
 * and, optionally, readings of annual reports by CIK. Writes listings.json, dropped.csv and report.json into --out, all three at the
 * end; a run that fails leaves NOT-CURRENT.txt there beside older output. Nothing live reads them. Today's board is the vendor's: it is only printed, after the decision. No network.
 *
 * node scripts/official-admission-report.js --dates <dir> --statements <dir> --size <dir> --sector <dir> --code-release <file>
 *   --as-of 2026-12-19 --fetched-at 2026-12-22 [--readings <file>] [--earlier-map <file>]
 *   [--registrant-changes <file>] --out outputs/official-admission
 * Exit 0 ok, 1 input unreadable or inconsistent, 2 wrong arguments.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { periodState, yearAgoState, newestAnnualReport, unreadAmendments } = require('../lib/official-period.js');
const { admission, neededPeriods, neededFigures, boardEvidence, POINTS } = require('../lib/official-admission.js');
const { checkedChanges, registrantChange } = require('../lib/official-registrant.js');
const { inStartList } = require('../lib/us-start-list.js');
const { mainUsd } = require('../configs/market-cap-floors.json');

const OPTIONS = { '--dates': 'dates', '--statements': 'statements', '--size': 'size', '--sector': 'sector', '--code-release': 'codeRelease', '--as-of': 'asOf',
  '--fetched-at': 'fetchedAt', '--readings': 'readings', '--earlier-map': 'earlierMap', '--registrant-changes': 'changes', '--out': 'out' };
const inRepo = (...p) => path.join(__dirname, '..', ...p);
const DEFAULTS = { readings: null, earlierMap: inRepo('external-data', 'sec-ticker-cik-map.json'), changes: inRepo('configs', 'registrant-changes.json') };
const MARK = 'NOT-CURRENT.txt';
const SECTOR_COLUMNS = ['ticker', 'cik', 'sic', 'openExclusion', 'boardToday', 'boardOfficial'];
const NOT_ASSIGNED = 'nicht zugeordnet';
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && new Date(s + 'T00:00:00Z').toJSON()?.slice(0, 10) === s;   // 30 February is no day
const readJson = (...parts) => { const f = path.join(...parts); try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw new Error(f + ': ' + e.message); } };
const add = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const bySize = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
const group = (reason) => reason.replace(/^(withdrawn-figure-in-a-needed-period|registrant-change-open(?::[a-z-]+)?).*/, '$1');

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (quoted) throw new Error('sector: a quote is not closed');
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const header = rows.shift() || [];
  for (const k of SECTOR_COLUMNS) if (!header.includes(k)) throw new Error('sector: column ' + k + ' missing');
  if (rows.some((r) => r.length !== header.length)) throw new Error('sector: a row has another number of columns');
  return rows.map((r) => Object.fromEntries(SECTOR_COLUMNS.map((k) => [k, r[header.indexOf(k)]])));
}

const csvCell = (v) => (/[",\r\n]/.test(String(v ?? '')) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v ?? ''));

function byKey(rows, key, name) {
  if (!Array.isArray(rows) || !rows.length) throw new Error(name + ': no rows');
  const map = new Map();
  for (const r of rows) {
    if (!r?.[key] || map.has(r[key])) throw new Error(name + ': ' + key + ' missing or twice: ' + r?.[key]);
    map.set(r[key], r);
  }
  return map;
}

/** Readings by CIK of a known firm, each with its answer on exclusions and a list of readers; anything else is an error, not "unread". */
function checkedReadings(readings, firms) {
  if (!readings || typeof readings !== 'object' || Array.isArray(readings)) throw new Error('readings: no object by CIK');
  for (const [cik, r] of Object.entries(readings)) {
    if (!firms.has(cik)) throw new Error('readings: no listing has the CIK ' + cik);
    if (!Array.isArray(r?.readers) || r.openExclusion === undefined) throw new Error('readings: ' + cik + ' has no readers or no answer on exclusions');
  }
  return readings;
}

/** The earlier SEC ticker map. One as young as the data day cannot show a change. */
function earlierMap(file, asOf) {
  const map = readJson(file), day = String(map.fetchedAt || '').slice(0, 10);
  if (!isDay(day) || day >= asOf || !Object.keys(map.byTicker || {}).length) throw new Error('earlier map: no tickers, no fetch day, or not older than the data day');
  return { day, byTicker: map.byTicker };
}

/** Tickers of board listings without a CIK; the three reports that count them must name the same ones. */
function withoutCik(reports) {
  const lists = [reports.dates.notLinked?.withoutCik, reports.statements.notLinked?.withoutCik, reports.sector.notLinked?.withoutCik?.onBoard];
  if (!Array.isArray(lists[0]) || lists.some((x) => JSON.stringify(x) !== JSON.stringify(lists[0]))) throw new Error('the reports do not name the same listings without a CIK');
  return lists[0];
}

/** All inputs, checked against each other in both directions: same data day, no errors, no board listing that only some of them hold. */
function load(opt) {
  const reports = {};
  for (const k of ['dates', 'statements', 'size', 'sector']) {
    reports[k] = readJson(opt[k], 'report.json');
    if (reports[k].asOf !== opt.asOf) throw new Error(k + ': data day ' + reports[k].asOf + ' instead of ' + opt.asOf);
    const { errors } = reports[k];
    if (errors !== undefined && !(Array.isArray(errors) && !errors.length)) throw new Error(k + ': its own report names errors');
  }
  const dates = readJson(opt.dates, 'listings.json');
  const lines = zlib.gunzipSync(fs.readFileSync(path.join(opt.statements, 'statements.ndjson.gz'))).toString('utf8').split('\n').filter(Boolean);
  const data = { dates, reports,
    listed: byKey(readJson(opt.statements, 'listings.json'), 'ticker', 'statements listings'),
    firms: byKey(lines.map((l) => JSON.parse(l)), 'cik', 'statements'),
    size: byKey(readJson(opt.size, 'listings.json'), 'ticker', 'size'),
    sector: byKey(parseCsv(fs.readFileSync(path.join(opt.sector, 'listings.csv'), 'utf8')), 'ticker', 'sector'),
    release: readJson(opt.codeRelease), noCik: withoutCik(reports) };
  const known = new Set([...byKey(dates, 'ticker', 'dates').keys(), ...data.noCik]), ciks = new Set(dates.map((d) => d.cik));
  if (reports.dates.linkedListings !== dates.length) throw new Error('dates: ' + dates.length + ' listings, its report counts ' + reports.dates.linkedListings);
  for (const d of dates) for (const [name, has] of [['statements listings', data.listed.has(d.ticker)], ['statements', data.firms.has(d.cik)], ['size', data.size.has(d.ticker)], ['sector', data.sector.has(d.ticker)]]) {
    if (!has) throw new Error(name + ': ' + d.ticker + ' missing');
  }
  for (const t of data.noCik) if (!data.size.has(t)) throw new Error('size: ' + t + ' missing');
  // Size and sector also hold listings that do not go through the chain; the vendor's board and the start list only tell which rows the
  // other inputs must hold too. The sector table does not print who was started; the size rows of the same universe do.
  for (const [name, map, board] of [['statements listings', data.listed, () => true], ['size', data.size, inStartList], ['sector', data.sector, (r) => r.boardToday]]) {
    for (const r of map.values()) if (board(r) && !known.has(r.ticker)) throw new Error('dates: ' + r.ticker + ' of ' + name + ' missing');
  }
  // The other way round: a size report made without the start list has not read cover and later share issues of a started listing.
  for (const d of dates) if (!d.board && !inStartList(data.size.get(d.ticker))) throw new Error('size: ' + d.ticker + ' without the start mark');
  for (const cik of data.firms.keys()) if (!ciks.has(cik)) throw new Error('dates: firm ' + cik + ' of statements missing');
  if (reports.size.floorUsd !== mainUsd) throw new Error('size: its report has the floor ' + reports.size.floorUsd + ' instead of ' + mainUsd);
  const map = earlierMap(opt.earlierMap, opt.asOf);
  return { ...data, mapDay: map.day, earlier: map.byTicker, changes: checkedChanges(readJson(opt.changes)), readings: opt.readings ? checkedReadings(readJson(opt.readings), ciks) : {} };
}

/**
 * The evidence of one listing for the gate. Only official fields are copied; the vendor fields beside them stay behind.
 * @param {object} date Entry of dates/listings.json.
 * @param {{listed: Map, firms: Map, size: Map, sector: Map, release: object, readings: object, earlier: object, changes: object[], reports: object}} data
 *   The loaded inputs, by ticker (firms and readings: by CIK).
 * @param {{asOf: string, fetchedAt: string}} opt Data day and fetch day of the filing list.
 * @returns {object} Input of admission().
 */
function evidenceOf(date, data, opt) {
  const row = data.listed.get(date.ticker), firm = data.firms.get(date.cik), size = data.size.get(date.ticker), sector = data.sector.get(date.ticker);
  const period = periodState(date, firm, { asOf: opt.asOf, fetchedAt: opt.fetchedAt });
  const needed = neededPeriods(firm, period.periodEnd), gone = date.deregistration, cap = size.evidence?.marketCap, bound = size.evidence?.marketCapLowerBound;
  const amount = size.proof?.basis === 'lower-bound' ? bound : cap;
  const open = [];
  if (date.status === 'changed-registrant' || firm.status === 'registrant-history-unclear') open.push(row.registrant?.reason || 'registrant-history-unclear');
  if (gone !== null) open.push(gone ? 'registration-ended:' + gone.form + ':' + gone.filed : 'deregistration-not-checked');
  const successor = [size.proof?.reason, cap?.reason].find((x) => /successor-registrant/.test(x || ''));
  if (successor) open.push('named-by-the-size-step:' + successor);
  const changed = registrantChange({ ticker: date.ticker, cik: date.cik, earlier: data.earlier, changes: data.changes });
  if (changed) open.push(changed);
  const sics = [firm.sic || '', sector.sic || ''];
  const board = boardEvidence({ sic: firm.sic, release: data.release, openExclusion: sector.openExclusion || null, reading: Object.hasOwn(data.readings, date.cik) ? data.readings[date.cik] : null,
    annualReports: newestAnnualReport(date, opt.asOf) });
  if (sics[0] !== sics[1]) board.reasons.push('industry-code-differs-between-inputs');
  return {
    identifier: { cik: date.cik, linked: { statementListing: row.cik, statements: firm.cik, size: size.cik, sector: sector.cik }, registrantChange: open,
      source: 'SEC filing list, matched over the inputs and with the earlier SEC ticker map' },
    period: { ...period, announced: date.unmatchedResults || [], unreadAmendments: unreadAmendments(date, needed, period, opt.asOf), source: 'SEC filing list against the report read' },
    revenue: { status: firm.status, currency: firm.currency, quarters: firm.quarters, years: firm.years, halfYears: firm.halfYears, noRevenueLine: firm.noRevenueLine, yearAgo: yearAgoState(date, firm, period),
      source: 'SEC companyfacts and the printed statement of the filing' },
    size: { status: size.proof?.status, basis: size.proof?.basis, reason: size.proof?.reason, value: amount?.value, currency: amount?.currency, floorUsd: data.reports.size.floorUsd,
      detail: { ageDays: size.evidence?.ageDays ?? null, unverifiedSince: size.evidence?.unverifiedSince ?? null, issueSigns: size.evidence?.issueSigns || [], lowerBound: bound || null }, source: 'official share count times own price (lib/official-size.js)' },
    board: { ...board, source: 'SEC industry code, code release ' + data.release.releaseVersion + (board.basis === 'annual-report' ? ', annual report read' : '') },
    withdrawn: { checked: !!data.reports.statements.withdrawn, status: firm.status, hold: row.withdrawn?.hold || null, notices: row.withdrawn?.notices || [], needed,
      figures: neededFigures(firm, period.periodEnd), source: 'SEC 8-K item 4.02 notices as applied by the statement reader' },
  };
}

/** A listing without a CIK: no filing can be looked up, so no point can be proven. */
function noCikRow(ticker, data) {
  const none = { reason: 'no-cik', status: 'no-cik' };
  return { ticker, name: data.size.get(ticker).name, cik: null, ...admission({ identifier: { cik: null, linked: {}, registrantChange: [] }, period: { state: 'unclear', ...none }, revenue: none,
    size: { reason: 'no-cik' }, board: { reasons: ['no-cik'], openExclusion: null }, withdrawn: { checked: true, ...none } }) };
}

/** What the earlier map shows: its age, the listings with another CIK and how many it does not hold. */
function mapSummary(rows, data, opt) {
  const linked = rows.filter((x) => x.cik), missing = linked.filter((x) => !Object.hasOwn(data.earlier, x.ticker));
  return { fetchedAt: data.mapDay, ageDays: (Date.parse(opt.asOf) - Date.parse(data.mapDay)) / 86400000,
    differing: linked.filter((x) => !missing.includes(x) && data.earlier[x.ticker].cik !== x.cik).map((x) => ({ ticker: x.ticker, earlier: data.earlier[x.ticker].cik, now: x.cik,
      open: registrantChange({ ticker: x.ticker, cik: x.cik, earlier: data.earlier, changes: data.changes }), admitted: x.admitted })),
    notInMap: { listings: missing.length, admitted: missing.filter((x) => x.admitted).map((x) => x.ticker) } };
}

/** Counts of the finished decisions, and the estimate for the firms whose annual report nobody has read. */
function summarize(rows, data, opt) {
  const filed = data.dates.flatMap((d) => d.periods.map((p) => p.regulatoryFilingDate?.date || '')).reduce((a, b) => (b > a ? b : a), '');
  const r = { asOf: opt.asOf, filingListFetchedAt: opt.fetchedAt, newestFilingInList: filed || null, codeRelease: data.release.releaseVersion, listings: rows.length, withCik: rows.length - data.noCik.length, withoutCik: data.noCik.length, admitted: 0, refused: 0, admittedPerBoard: {},
    refusedPerPoint: Object.fromEntries(POINTS.map((p) => [p, { listings: 0, onlyThisPoint: 0, reasons: {} }])), combinations: {}, failOnExactlyOnePoint: 0, notes: {}, overdue: [] };
  const estimate = { warning: 'ESTIMATE, no admission: counts firms that fail only because their annual report is unread, as if the unread code mapping of sector/listings.csv (boardOfficial) were right',
    onlyAnnualReportUnread: 0, wouldPass: 0, wouldPassPerBoard: {}, admittedPlusEstimate: 0, mappingNamesNoBoard: 0 };
  for (const x of rows) {
    const failed = x.failedPoints.map((f) => f.point);
    for (const n of new Set(x.notes.map((y) => y.code))) add(r.notes, n);
    if (x.evidence.period.due?.overdue === true) r.overdue.push({ ticker: x.ticker, name: x.name, form: x.evidence.period.due.form, periodEnd: x.evidence.period.due.periodEnd, lastDay: x.evidence.period.due.lastDay, notice: x.evidence.period.due.notice?.form || null, admitted: x.admitted, failed });
    if (x.admitted) { r.admitted++; add(r.admittedPerBoard, x.evidence.board.board); continue; }
    r.refused++; add(r.combinations, failed.join('+'));
    if (failed.length === 1) r.failOnExactlyOnePoint++;
    for (const f of x.failedPoints) {
      const p = r.refusedPerPoint[f.point];
      p.listings++; if (failed.length === 1) p.onlyThisPoint++;
      for (const reason of new Set(f.reasons.map(group))) add(p.reasons, reason);
    }
    if (failed.length === 1 && failed[0] === 'board' && x.failedPoints[0].reasons.every((y) => y.startsWith('annual-report-not-read:'))) {
      estimate.onlyAnnualReportUnread++;
      const guess = data.sector.get(x.ticker).boardOfficial;
      if (guess) { estimate.wouldPass++; add(estimate.wouldPassPerBoard, guess); } else estimate.mappingNamesNoBoard++;
    }
  }
  estimate.admittedPlusEstimate = r.admitted + estimate.wouldPass;
  // Two translations of one code inside step 5c: the release decides here, the older mapping only names the firms worth a reading.
  r.admittedAgainstTheOlderMapping = rows.filter((x) => x.admitted && data.sector.get(x.ticker).boardOfficial !== x.evidence.board.board)
    .map((x) => ({ ticker: x.ticker, sic: x.evidence.board.sic, release: x.evidence.board.board, olderMapping: data.sector.get(x.ticker).boardOfficial || null }));
  for (const p of POINTS) r.refusedPerPoint[p].reasons = bySize(r.refusedPerPoint[p].reasons);
  r.earlierMap = mapSummary(rows, data, opt);
  Object.assign(r, { admittedPerBoard: bySize(r.admittedPerBoard), combinations: bySize(r.combinations), notes: bySize(r.notes) });
  estimate.wouldPassPerBoard = bySize(estimate.wouldPassPerBoard);
  return { ...r, estimate };
}

/**
 * Run the gate over every listing and write the three files.
 * @param {string[]} argv Command line without node and script.
 * @returns {number} 0 ok, 1 input unreadable or inconsistent, 2 wrong arguments.
 */
function main(argv) {
  const opt = {}, now = new Date(), today = new Date(now - now.getTimezoneOffset() * 60000).toJSON().slice(0, 10);
  for (let i = 0; i < argv.length; i += 2) {
    const k = OPTIONS[argv[i]];
    if (!k || opt[k] || !argv[i + 1] || argv[i + 1].startsWith('--')) { console.error('unknown, repeated or empty option: ' + argv[i]); return 2; }
    opt[k] = argv[i + 1];
  }
  const lacking = Object.entries(OPTIONS).filter(([, k]) => !opt[k] && !Object.hasOwn(DEFAULTS, k)).map(([o]) => o);
  if (lacking.length || !isDay(opt.asOf) || !isDay(opt.fetchedAt) || opt.asOf > today || opt.fetchedAt > today) { console.error('missing, no day or a day after today: ' + (lacking.join(' ') || '--as-of --fetched-at')); return 2; }
  const mark = path.join(opt.out, MARK);
  try {
    fs.mkdirSync(opt.out, { recursive: true });
    fs.writeFileSync(mark, 'The last run did not finish. Any other file here is from an earlier run.\n');
    const data = load({ ...DEFAULTS, ...opt }), rows = [];
    for (const d of data.dates) rows.push({ ticker: d.ticker, name: d.name, cik: d.cik, ...admission(evidenceOf(d, data, opt)) });
    for (const t of data.noCik) rows.push(noCikRow(t, data));
    const report = summarize(rows, data, opt);
    // Today's board is joined only here, behind every decision.
    const today = new Map([...data.dates.map((d) => [d.ticker, d.board]), ...data.noCik.map((t) => [t, data.size.get(t).board])]);
    const dropped = rows.filter((x) => !x.admitted).map((x) => [x.ticker, x.name, today.get(x.ticker), x.evidence.board.board || NOT_ASSIGNED,
      x.failedPoints.map((f) => f.point + ': ' + f.reasons.join(', ')).join('; ')]);
    const files = { 'listings.json': '[\n' + rows.map((x) => JSON.stringify(x)).join(',\n') + '\n]\n',
      'dropped.csv': [['ticker', 'name', 'board today', 'official board', 'reasons'], ...dropped].map((c) => c.map(csvCell).join(',') + '\n').join(''),
      'report.json': JSON.stringify(report, null, 1) + '\n' };
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(opt.out, f + '.tmp'), text);
    for (const f of Object.keys(files)) fs.renameSync(path.join(opt.out, f + '.tmp'), path.join(opt.out, f));
    fs.rmSync(mark);
    console.log(JSON.stringify(report, null, 1));
    return 0;
  } catch (e) {
    console.error('[official-admission] ' + e.message);
    return 1;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main, evidenceOf };
