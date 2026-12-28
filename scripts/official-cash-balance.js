#!/usr/bin/env node
'use strict';
/**
 * scripts/official-cash-balance.js: writes official-cash-balance.json beside official-view.json (W17 step 7). SHADOW, no network.
 *
 * node scripts/official-cash-balance.js [--view <official-view.json>] --statements <dir> --rounding <dir> --shares <dir> --size <dir>
 *   --facts <dir> --subs <dir> --print <dir> --face <dir> --as-of YYYY-MM-DD --out <file>
 * --view: list with the block twelveMonths; without it the cells that need its twelve months are empty. --statements, --rounding: output of sec-official-report.js and of filed-precision-report.js on it.
 * --shares: output of sec-official-shares-report.js. --size: size report on the same shares (whether a market value may be formed).
 * --facts: SEC companyfacts per firm (<cik>.json.gz). --subs: SEC's filing lists, named the same way.
 * --print, --face: the printed statements the statement report was made from: SEC's data sets (scripts/sec-statement-sets.js) and its pages (scripts/sec-statement-fetch.js).
 * The file has one entry for every listing of the list and of the share report: a row, or its reason under `without`. The list names one listing of a
 * firm and leaves firms out for rules of its own (no net income in the newest quarter, say). Every other listing gets its row from the statements of its
 * firm; the cells that need the twelve months of the list stay empty there. A reason of the list that speaks about the firm itself, such as a business
 * that left after the report, stands for all listings of the firm.
 * Exit 0 ok, 1 input unreadable or inconsistent (nothing is written), 2 wrong arguments.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { applyRounding } = require('../lib/official-parts.js');
const { statementPages, readPage } = require('../lib/sec-statement-page.js');
const { fromPage } = require('../lib/sec-printed-lines.js');
const { exitTable, businessExit } = require('../lib/sec-business-exits.js');
const { BALANCE, cashBalanceRow, filingUrl } = require('../lib/official-cash-balance.js');

const OPTIONS = { '--view': 'view', '--statements': 'statements', '--rounding': 'rounding', '--shares': 'shares', '--size': 'size', '--facts': 'facts', '--subs': 'subs', '--print': 'print', '--face': 'face', '--as-of': 'asOf', '--out': 'out' };
const MAX_UNREAD_SHARE = 0.01;
/** Reasons of the list that only name a cell it needs for itself. Every other reason, also a new one, keeps the firm out. */
const NEEDS_OF_THE_LIST = new Set(['no-revenue-in-the-newest-quarter', 'no-net-income-in-the-newest-quarter', 'no-quarter-a-year-before', 'no-revenue-a-year-before']);
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw new Error(f + ': ' + e.message); } };
const count = (o, k) => { o[k] = (o[k] || 0) + 1; };

/** Rows of a list by ticker; a ticker that stands there twice is an error of the input. */
function byTicker(rows, name) {
  if (!Array.isArray(rows) || !rows.length) throw new Error(name + ': no rows');
  const map = new Map();
  for (const r of rows) { if (map.has(r.ticker)) throw new Error(`${name}: ${r.ticker} stands there twice`); map.set(r.ticker, r); }
  return map;
}

/** Rows of changes.csv by listing; a row that cannot be read is an error, never skipped. */
function readRounding(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/), columns = head.split(','), out = new Map();
  for (const need of ['ticker', 'line', 'kind', 'end', 'change', 'amount', 'why']) if (!columns.includes(need)) throw new Error('rounding list: no column ' + need);
  for (const line of lines) {
    const cells = line.split(',');
    if (line.includes('"') || cells.length !== columns.length) throw new Error('rounding list: a row cannot be read: ' + line.slice(0, 80));
    const row = Object.fromEntries(columns.map((c, i) => [c, cells[i]]));
    out.set(row.ticker, [...(out.get(row.ticker) || []), row]);
  }
  return out;
}

/** Looks up what one filing gave for a period, in companyfacts; null when it is not there or stands there with two amounts. */
function printedInFacts(facts) {
  return (cell, start, end) => {
    const rows = facts?.facts?.['us-gaap']?.[cell.concept]?.units?.[cell.unit] || [];
    const found = new Set(rows.filter((r) => r.accn === cell.accn && r.start === start && r.end === end).map((r) => r.val));
    return found.size === 1 ? [...found][0] : null;
  };
}

const readGz = (f) => { try { return zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'); } catch (e) { throw new Error(f + ': ' + e.message); } };
/**
 * Reader of the printed balance sheets of one filing, first from SEC's data sets, then from its pages, as scripts/sec-official-report.js takes them.
 * null when the filing is in neither; a page missing from a fetched filing is an error of the run.
 */
function printedReader(print, face) {
  for (const dir of [print, face]) if (!fs.existsSync(dir)) throw new Error('no printed statements under ' + dir);
  return (cik, accn, filed) => {
    // A set holds the filings of its quarter, so older sets than the filing cannot hold it.
    const folder = path.join(print, cik), quarter = `${filed.slice(0, 4)}q${Math.ceil(Number(filed.slice(5, 7)) / 3)}`;
    for (const n of fs.existsSync(folder) ? fs.readdirSync(folder).filter((x) => x.endsWith('.json.gz') && x.slice(0, 6) >= quarter).sort() : []) { const set = JSON.parse(readGz(path.join(folder, n))); if (set[accn]) return set[accn].filter((s) => s.kind === 'balance'); }
    const dir = path.join(face, cik, accn), text = (n) => readGz(path.join(dir, n + '.gz'));
    return fs.existsSync(dir) ? statementPages(text('FilingSummary.xml')).balance.map((n) => fromPage(readPage(text(n)), 'balance')) : null;
  };
}

/** Builds the file from inputs already read. `factsOf(cik)` gives the companyfacts of a firm or null, `printedOf(cik, accn, filed)` the printed balance sheets of a filing or null, `exitOf(cik)` why its newest report no longer describes the firm, or null. */
function build({ view, records, rounding, shares, size, marks = {}, factsOf, printedOf, exitOf, asOf, generatedAt }) {
  if (view && view.schema !== 'sec-official-view/v1') throw new Error('official list: unknown schema ' + view.schema);
  if (view && view.asOf !== asOf) throw new Error(`official list is of ${view.asOf}, not of ${asOf}`);
  const listed = view ? byTicker(view.rows, 'official list') : new Map(), listings = byTicker(shares, 'share report'), sizes = byTicker(size, 'size report');
  if (view && ![...listed.values()].some((r) => r.twelveMonths)) throw new Error('official list: no row has the block twelveMonths');
  const rows = [], without = [], filled = {}, reasons = {}, wanted = new Map(listed), corrections = new Map(), refused = new Map(), passed = new Set([...listed.values()].map((r) => r.cik));
  for (const w of view?.without || []) if (listings.has(w.ticker) && !NEEDS_OF_THE_LIST.has(w.reason)) refused.set(listings.get(w.ticker).cik, w.reason);
  for (const [ticker, l] of listings) {
    const r = records.get(l.cik), newest = r?.newest;
    if (!listed.has(ticker)) wanted.set(ticker, { ticker, cik: l.cik, name: r?.name ?? null, currency: r?.currency, end: newest?.end, newestFiled: newest?.filed ?? null, newestUrl: newest?.accn ? filingUrl(l.cik, newest.accn) : null });
  }
  // The rounding list names a firm by one of its listings, not always by that of the official list.
  for (const [ticker, found] of rounding) corrections.set(wanted.get(ticker)?.cik ?? ticker, found);
  for (const [ticker, row] of [...wanted].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const no = passed.has(row.cik) || !records.has(row.cik) ? null : refused.get(row.cik) ?? exitOf(row.cik);
    if (no) { without.push({ ticker, reason: no }); continue; }
    const record = records.get(row.cik), statements = record && applyRounding(record, corrections.get(row.cik)).statements;
    const facts = record ? factsOf(row.cik) : null, sheet = record?.balance?.find((b) => b.end === row.end)?.assets;
    const printed = sheet?.accn ? printedOf(row.cik, sheet.accn, sheet.filed) : null;
    const made = cashBalanceRow({ view: row, record: statements, listing: listings.get(ticker), size: sizes.get(ticker)?.evidence?.marketCap, printed, printedIn: printedInFacts(facts), asOf, facts, marks: marks[row.cik] });
    if (made.without) { without.push({ ticker, reason: made.without }); continue; }
    rows.push(made.row);
    const cells = { ...made.row.cash, ...made.row.balance, netDebt: made.row.netDebt, ...made.row.dividends, shareCount: { value: made.row.shares.count, reason: made.row.shares.reason }, freeCashFlowMargin: made.row.margins.freeCashFlow, ruleOf40: made.row.ruleOf40, revenueGrowth3y: made.row.revenueGrowth3y };
    for (const [k, c] of Object.entries(cells)) { filled[k] ??= 0; if (c.value === null) count(reasons[k] ??= {}, c.reason.replace(/^quarter-\d+:/, '')); else filled[k]++; }
  }
  const everyClassPriced = rows.filter((r) => r.shares.everyClassPriced).length, whyWithout = {};
  for (const w of without) count(whyWithout, w.reason);
  return { file: { schema: 'sec-official-cash-balance/v1', asOf, generatedAt, counts: { listed: listed.size, fromStatements: rows.filter((r) => !listed.has(r.ticker)).length, rows: rows.length, without: whyWithout, filled, everyClassPriced }, rows, without }, reasons };
}

function main(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i += 2) { if (!OPTIONS[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[OPTIONS[argv[i]]] = argv[i + 1]; }
  const lacking = Object.entries(OPTIONS).filter(([, k]) => k !== 'view' && !opt[k]).map(([o]) => o);
  if (lacking.length || !/^\d{4}-\d{2}-\d{2}$/.test(opt.asOf)) { console.error('missing or wrong arguments: ' + (lacking.join(', ') || '--as-of')); return 2; }
  try {
    const records = new Map();
    for (const line of zlib.gunzipSync(fs.readFileSync(path.join(opt.statements, 'statements.ndjson.gz'))).toString('utf8').split('\n')) if (line) { const r = JSON.parse(line); if (records.has(r.cik)) throw new Error('statements: ' + r.cik + ' stands there twice'); records.set(r.cik, r); }
    const report = readJson(path.join(opt.statements, 'report.json'));
    if (report.asOf !== opt.asOf) throw new Error(`statements are of ${report.asOf}, not of ${opt.asOf}`);
    const exits = exitTable(readJson(path.join(__dirname, '..', 'configs', 'sec-business-exits.json')).entries), factsOf = (cik) => { const f = path.join(opt.facts, cik + '.json.gz'); return fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')) : null; };
    const { file, reasons } = build({ view: opt.view ? readJson(opt.view) : null, records, rounding: readRounding(fs.readFileSync(path.join(opt.rounding, 'changes.csv'), 'utf8')), shares: readJson(path.join(opt.shares, 'listings.json')), size: readJson(path.join(opt.size, 'listings.json')),
      marks: readJson(path.join(__dirname, '..', 'configs', 'official-special-dividends.json')).entries, factsOf, printedOf: printedReader(opt.print, opt.face), exitOf: (cik) => businessExit(JSON.parse(readGz(path.join(opt.subs, cik + '.json.gz'))), opt.asOf, exits).reason, asOf: opt.asOf, generatedAt: new Date().toISOString() });
    if (!file.rows.length) throw new Error('no firm has a row');
    // Single filings can print another total than they file; many mean that the printed statements belong to another run.
    const unread = file.rows.filter((r) => r.balance.totalDebt.reason === 'printed-sheet-not-read').length;
    if (unread > MAX_UNREAD_SHARE * file.rows.length) throw new Error(`${unread} of ${file.rows.length} printed balance sheets not found`);
    fs.mkdirSync(path.dirname(path.resolve(opt.out)), { recursive: true });
    writeFileAtomic(opt.out, JSON.stringify(file) + '\n');
    console.log(JSON.stringify({ counts: file.counts, reasons }, null, 1));
    return 0;
  } catch (e) { console.error('[official-cash-balance] ' + e.message); return 1; }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { BALANCE, build, printedInFacts, printedReader, readRounding, main };
