'use strict';
/**
 * scripts/sec-latest-report.js: writes v1/sec/latest-report.json, the newest printed revenue and net income of each US listing (W17).
 *
 * update: keeps one state per firm and fetches only what changed. SEC's daily index names the firms that filed a report or an 8-K since the
 * last run; for those the filing list is read, and only if the newest report, a correction or a withdrawal changed, companyfacts and the
 * printed pages of that report. New listings, unread reports and rows of an older reader follow. Whatever the time budget leaves over has
 * no row until it is read. At most four requests a second. check: exit 1 when the file must not be published.
 *
 *   node scripts/sec-latest-report.js update --universe <filter/universum.json> --state <file.json.gz> --out <file.json>
 *     [--seed external-data/sec-latest-report-state.json.gz] [--as-of YYYY-MM-DD] [--budget-min 40]
 *   node scripts/sec-latest-report.js check --file <file.json> [--as-of YYYY-MM-DD]
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { RATE_LIMIT_BACKOFF_MS } = require('../lib/sec-rate-limit.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { companyIndexUrl, isIndexDay, isDailyIndexText, parseFormIndex } = require('../lib/sec-daily-index.js');
const { statementPages, readPage } = require('../lib/sec-statement-page.js');
const { fromPage } = require('../lib/sec-printed-lines.js');
const { readInstance } = require('../lib/sec-xbrl-instance.js');
const { latestReport, filingsToRead, newestFilings, signature, buildFile, fileErrors, NOT_READ } = require('../lib/sec-latest-report.js');

/** Raise it when the reader or one of its hand tables changes: every firm is then read again, its old row stands until that. */
const READER = 1;
const STATE = 'sec-latest-report-state/v1', SPACING_MS = 250, DAY = 86400000, GAP_DAYS = 14, STOP_AFTER = 5;
const TRIGGER = /^(10-[QK]|8-K|20-F|40-F)/;
const today = () => new Date().toISOString().slice(0, 10), plus = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

/** One request at a time. Returns the body, null for "not there" (403 and 404: SEC answers both for a missing file), throws on anything else. */
function secFetcher(agent) {
  let last = 0;
  return async function get(url) {
    for (let attempt = 1; ; attempt++) {
      const wait = last + SPACING_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      last = Date.now();
      let status, body;
      try { const res = await fetch(url, { headers: { 'User-Agent': agent }, signal: AbortSignal.timeout(60000) }); status = res.status; if (res.ok) body = await res.text(); else await res.arrayBuffer(); } catch (e) { status = e.name; }
      if (body !== undefined) return body;
      if (status === 403 || status === 404) return null;
      if (attempt >= 2) throw new Error('SEC answered ' + status + ' for ' + url);
      if (status === 429 || status === 503) await new Promise((r) => setTimeout(r, RATE_LIMIT_BACKOFF_MS));
    }
  };
}

const folder = (cik, accn) => 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/';
const padded = (cik) => 'CIK' + cik + '.json';

/** Reads one firm. The stored entry stays when nothing its row depends on has changed. */
async function readFirm(cik, old, asOf, get) {
  const list = await get('https://data.sec.gov/submissions/' + padded(cik));
  if (!list) throw new Error('no filing list for CIK ' + cik);
  const subs = JSON.parse(list), sig = signature(subs, asOf);
  if (old && !old.retry && old.reader === READER && old.sig === sig) return old;
  const entry = (r) => ({ sig, reader: READER, ...(r.row ? { row: r.row } : { reason: r.reason }), ...(r.reason === NOT_READ && { retry: true }) });
  const raw = await get('https://data.sec.gov/api/xbrl/companyfacts/' + padded(cik)), facts = raw ? JSON.parse(raw) : null, known = new Set(), instances = [];
  for (const node of Object.values(facts?.facts?.['us-gaap'] || {})) for (const rows of Object.values(node.units || {})) for (const f of rows) known.add(f.accn);
  // SEC leaves the filings of some firms with co-registrants out of companyfacts, and new ones arrive there late.
  for (const f of newestFilings(subs, asOf)) if (f.inline && f.document && !known.has(f.accn)) {
    const xml = await get(folder(cik, f.accn) + f.document.replace(/\.htm$/, '_htm.xml'));
    if (xml) instances.push({ accn: f.accn, ...readInstance(xml, { cik, ...f }) });
  }
  const prints = {};
  for (const accn of filingsToRead({ subs, facts, instances, asOf })) {
    const summary = await get(folder(cik, accn) + 'FilingSummary.xml');
    if (!summary) return entry({ reason: NOT_READ });
    const pages = statementPages(summary), read = [];
    for (const kind of ['income', 'cash', 'balance']) for (const name of pages[kind]) {
      const html = await get(folder(cik, accn) + name);
      if (!html) return entry({ reason: NOT_READ }); // a missing page must not look like a missing line
      read.push(fromPage(readPage(html), kind));
    }
    prints[accn] = read;
  }
  return entry(latestReport({ subs, facts, instances, prints, asOf }));
}

/**
 * Brings the state up to date.
 * @param {object|null} state Last state, changed in place. @param {{asOf: string, universe: (object[]|null), get: function(string): Promise<string|null>, late: function(): boolean}} run
 *   Data day, rows of filter/universum.json (null: the listings of the last run), the fetcher and whether the time budget is used up.
 * @returns {Promise<{state: object, stats: object}>} The new state and what was done.
 */
async function update(state, { asOf, universe, get, late }) {
  state = state || { schema: STATE, indexedThrough: plus(asOf, -1), gaps: [], tickers: {}, firms: {} };
  if (state.schema !== STATE) throw new Error('state of another format');
  const stats = { indexDays: 0, touched: 0, read: 0, kept: 0, failed: [], left: 0 };
  const listed = await get('https://www.sec.gov/files/company_tickers.json');
  if (!listed) throw new Error('SEC ticker list not available');
  const ofSec = new Map(Object.values(JSON.parse(listed)).map((x) => [x.ticker, String(x.cik_str).padStart(10, '0')]));
  if (ofSec.size < 5000) throw new Error('SEC ticker list has only ' + ofSec.size + ' entries');
  const tickers = {};
  for (const r of universe || Object.keys(state.tickers).map((t) => ({ t, b: true }))) if (r.b && !r.t.includes('.')) { const cik = ofSec.get(r.t) || state.tickers[r.t]; if (cik) tickers[r.t] = cik; }
  if (!Object.keys(tickers).length) throw new Error('no US listing to read');
  state.tickers = tickers;
  const ours = new Set(Object.values(tickers)), touched = new Set();
  const readIndex = async (day) => {
    const text = await get(companyIndexUrl(day));
    if (!isDailyIndexText(text)) return false;
    for (const r of parseFormIndex(text)) if (ours.has(r.cik) && TRIGGER.test(r.form)) touched.add(r.cik);
    stats.indexDays++;
    return true;
  };
  // A day without an index is a gap only once a later day has one (closed offices); until then the cursor waits for it.
  const gaps = [];
  for (const day of state.gaps) if (Date.parse(asOf) - Date.parse(day) <= GAP_DAYS * DAY && !(await readIndex(day))) gaps.push(day);
  let open = [];
  for (let day = plus(state.indexedThrough, 1); day < asOf; day = plus(day, 1)) {
    if (!isIndexDay(day)) { if (!open.length) state.indexedThrough = day; continue; }
    if (await readIndex(day)) { gaps.push(...open); open = []; state.indexedThrough = day; } else open.push(day);
  }
  state.gaps = gaps;
  stats.touched = touched.size;
  // A firm that filed and is not read in this run must not keep its old row.
  for (const cik of touched) if (state.firms[cik]) state.firms[cik].touched = true;
  const rank = (cik) => { const f = state.firms[cik]; return !f ? 1 : f.touched ? 0 : f.retry ? 2 : f.reader !== READER ? 3 : 4; };
  const work = [...ours].filter((c) => rank(c) < 4).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
  let failures = 0;
  for (const cik of work) {
    if (late() || failures >= STOP_AFTER) { stats.left++; continue; }
    const old = state.firms[cik];
    try {
      const next = await readFirm(cik, old, asOf, get);
      if (next === old) { delete old.touched; stats.kept++; } else { state.firms[cik] = next; stats.read++; }
      failures = 0;
    } catch (e) { failures++; stats.failed.push(cik + ' ' + e.message); } // stays touched or unknown: no row, first in line next time
  }
  for (const cik of Object.keys(state.firms)) if (!ours.has(cik)) delete state.firms[cik];
  return { state, stats };
}

/** The published view of a state: a firm that filed since it was read has no row. */
function publish(state, asOf) {
  const firms = Object.fromEntries(Object.entries(state.firms).map(([cik, f]) => [cik, f.touched ? { row: null, reason: NOT_READ } : { row: f.row || null, reason: f.reason || null }]));
  return buildFile({ asOf, indexedThrough: state.indexedThrough, tickers: state.tickers, firms });
}

const readState = (file) => (file && fs.existsSync(file) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')) : null);

async function main([command, ...argv]) {
  const opt = { asOf: today(), budget: '40' }, names = { '--universe': 'universe', '--state': 'state', '--seed': 'seed', '--out': 'out', '--as-of': 'asOf', '--budget-min': 'budget', '--file': 'file' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (command === 'check' && opt.file) {
    const errors = fileErrors(JSON.parse(fs.readFileSync(opt.file, 'utf8')), opt.asOf);
    for (const e of errors.slice(0, 20)) console.error('[sec-latest-report] ' + e);
    if (!errors.length) console.log('[sec-latest-report] file is good');
    return errors.length ? 1 : 0;
  }
  if (command !== 'update' || !opt.universe || !opt.state || !opt.out || !(Number(opt.budget) > 0)) { console.error('usage: update --universe --state --out | check --file'); return 2; }
  const universe = fs.existsSync(opt.universe) ? JSON.parse(fs.readFileSync(opt.universe, 'utf8')).rows : null, end = Date.now() + Number(opt.budget) * 60000;
  const { state, stats } = await update(readState(opt.state) || readState(opt.seed), { asOf: opt.asOf, universe, get: secFetcher(assertSecContact()), late: () => Date.now() > end });
  for (const f of [opt.state, opt.out]) fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true });
  writeFileAtomic(opt.state, zlib.gzipSync(JSON.stringify(state)));
  const file = publish(state, opt.asOf);
  writeFileAtomic(opt.out, JSON.stringify(file) + '\n');
  console.log(JSON.stringify({ indexedThrough: file.indexedThrough, gaps: state.gaps, ...file.counts, ...stats, failed: stats.failed.length }));
  for (const f of stats.failed.slice(0, 10)) console.log('::warning::[sec-latest-report] ' + f);
  if (stats.left) console.log('::warning::[sec-latest-report] ' + stats.left + ' firms not read in this run');
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error('[sec-latest-report] ' + e.message); process.exitCode = 1; });
module.exports = { update, publish, secFetcher };
