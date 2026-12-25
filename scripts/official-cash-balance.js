#!/usr/bin/env node
'use strict';
/**
 * scripts/official-cash-balance.js: writes official-cash-balance.json beside official-view.json (W17 step 7). SHADOW, no network.
 *
 * node scripts/official-cash-balance.js --view <official-view.json> --statements <dir> --rounding <dir> --shares <dir> --size <dir>
 *   --facts <dir> --as-of YYYY-MM-DD --out <file>
 * --view: list with the block twelveMonths. --statements, --rounding: output of sec-official-report.js and of filed-precision-report.js on it.
 * --shares: output of sec-official-shares-report.js. --size: size report on the same shares (whether a market value may be formed).
 * --facts: SEC companyfacts per firm (<cik>.json.gz).
 * The file has one entry for every firm of the list: a row, or its reason under `without`.
 * Exit 0 ok, 1 input unreadable or inconsistent (nothing is written), 2 wrong arguments.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { applyRounding } = require('../lib/official-parts.js');
const { BALANCE, cashBalanceRow } = require('../lib/official-cash-balance.js');

const OPTIONS = { '--view': 'view', '--statements': 'statements', '--rounding': 'rounding', '--shares': 'shares', '--size': 'size', '--facts': 'facts', '--as-of': 'asOf', '--out': 'out' };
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

/** Builds the file from inputs already read. `factsOf(cik)` gives the companyfacts of a firm or null. */
function build({ view, records, rounding, shares, size, held, marks = {}, factsOf, asOf, generatedAt }) {
  if (view.schema !== 'sec-official-view/v1') throw new Error('official list: unknown schema ' + view.schema);
  if (view.asOf !== asOf) throw new Error(`official list is of ${view.asOf}, not of ${asOf}`);
  const listed = byTicker(view.rows, 'official list'), listings = byTicker(shares, 'share report'), sizes = byTicker(size, 'size report');
  if (![...listed.values()].some((r) => r.twelveMonths)) throw new Error('official list: no row has the block twelveMonths');
  const rows = [], without = [], filled = {}, reasons = {};
  for (const [ticker, row] of [...listed].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const record = records.get(row.cik), statements = record && applyRounding(record, rounding.get(ticker)).statements;
    const facts = record ? factsOf(row.cik) : null;
    const made = cashBalanceRow({ view: row, record: statements, listing: listings.get(ticker), size: sizes.get(ticker)?.evidence?.marketCap, held: Object.hasOwn(held, row.cik), printedIn: printedInFacts(facts), asOf, facts, marks: marks[row.cik] });
    if (made.without) { without.push({ ticker, reason: made.without }); continue; }
    rows.push(made.row);
    const cells = { ...made.row.cash, ...made.row.balance, netDebt: made.row.netDebt, ...made.row.dividends, shareCount: { value: made.row.shares.count, reason: made.row.shares.reason }, freeCashFlowMargin: made.row.margins.freeCashFlow, ruleOf40: made.row.ruleOf40, revenueGrowth3y: made.row.revenueGrowth3y };
    for (const [k, c] of Object.entries(cells)) { filled[k] ??= 0; if (c.value === null) count(reasons[k] ??= {}, c.reason.replace(/^quarter-\d+:/, '')); else filled[k]++; }
  }
  const everyClassPriced = rows.filter((r) => r.shares.everyClassPriced).length, whyWithout = {};
  for (const w of without) count(whyWithout, w.reason);
  return { file: { schema: 'sec-official-cash-balance/v1', asOf, generatedAt, counts: { listed: listed.size, rows: rows.length, without: whyWithout, filled, everyClassPriced }, rows, without }, reasons };
}

function main(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i += 2) { if (!OPTIONS[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[OPTIONS[argv[i]]] = argv[i + 1]; }
  const lacking = Object.entries(OPTIONS).filter(([, k]) => !opt[k]).map(([o]) => o);
  if (lacking.length || !/^\d{4}-\d{2}-\d{2}$/.test(opt.asOf)) { console.error('missing or wrong arguments: ' + (lacking.join(', ') || '--as-of')); return 2; }
  try {
    const records = new Map();
    for (const line of zlib.gunzipSync(fs.readFileSync(path.join(opt.statements, 'statements.ndjson.gz'))).toString('utf8').split('\n')) if (line) { const r = JSON.parse(line); if (records.has(r.cik)) throw new Error('statements: ' + r.cik + ' stands there twice'); records.set(r.cik, r); }
    const report = readJson(path.join(opt.statements, 'report.json'));
    if (report.asOf !== opt.asOf) throw new Error(`statements are of ${report.asOf}, not of ${opt.asOf}`);
    const factsOf = (cik) => { const f = path.join(opt.facts, cik + '.json.gz'); return fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')) : null; };
    const { file, reasons } = build({ view: readJson(opt.view), records, rounding: readRounding(fs.readFileSync(path.join(opt.rounding, 'changes.csv'), 'utf8')), shares: readJson(path.join(opt.shares, 'listings.json')), size: readJson(path.join(opt.size, 'listings.json')),
      held: readJson(path.join(__dirname, '..', 'configs', 'official-debt-held.json')).entries, marks: readJson(path.join(__dirname, '..', 'configs', 'official-special-dividends.json')).entries, factsOf, asOf: opt.asOf, generatedAt: new Date().toISOString() });
    if (!file.rows.length) throw new Error('no firm of the official list has a row');
    fs.mkdirSync(path.dirname(path.resolve(opt.out)), { recursive: true });
    writeFileAtomic(opt.out, JSON.stringify(file) + '\n');
    console.log(JSON.stringify({ counts: file.counts, reasons }, null, 1));
    return 0;
  } catch (e) { console.error('[official-cash-balance] ' + e.message); return 1; }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { BALANCE, build, printedInFacts, readRounding, main };
