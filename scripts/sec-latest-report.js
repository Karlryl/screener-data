'use strict';
/**
 * scripts/sec-latest-report.js: writes v1/sec/latest-report.json, the newest printed revenue and net income of each US listing (W17).
 *
 * update: keeps one state per firm and fetches only what changed. SEC's daily index names the firms that filed a report or an 8-K since the
 * last run; such a firm has no row until its filing list shows that filing. Only if a report, a correction, a withdrawal or a name changed,
 * companyfacts and the printed pages of the newest report are read. New listings follow, then unread reports, rows of an older reader and the
 * lists of all firms not looked at for a week, or since a day whose index SEC never gave: whoever has waited longest comes first.
 * At most four requests a second. check: exit 1 when the file must not be published.
 * With --series-state the firms just read also bring their kept quarters up to date, from the same answers of SEC; an error there leaves this file
 * as it is. quarters then fetches what older reports are still missing and writes v1/sec/quarters/ (docs/w17/firmenreihen.md).
 *
 *   node scripts/sec-latest-report.js update --universe <filter/universum.json> --state <file.json.gz> --out <file.json>
 *     [--seed external-data/sec-latest-report-state.json.gz] [--as-of YYYY-MM-DD] [--budget-min 40] [--watch watchlist.json]
 *     --watch (W17_SWITCH on): the firms are those of the official store, with or without a rank; without it the listings with a board.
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
const { guardTerms } = require('../lib/guard-terms.js');
const { listOf } = require('../lib/us-listings.js');
const { latestReport, filingsToRead, newestFilings, signature, buildFile, fileErrors, EXITS, NOT_READ } = require('../lib/sec-latest-report.js');
const { businessExit, tableMark } = require('../lib/sec-business-exits.js');
const { updateSeries, buildFolder, STATE: SERIES_STATE, SERIES, OLDER_NOT_READ, CHECK_FAILED } = require('../lib/sec-quarter-series.js');
const { twelveMonths, twelveMonthsError } = require('../lib/sec-twelve-months.js');
const { writeFolder } = require('./write-sec-quarter-series.js');

/** Raise it when the reader or one of its hand tables changes (not for configs/sec-business-exits.json: the firms it names are looked at by themselves):
 * every firm is then read again, its old row stands until that. If the old rows are wrong, replace the seed and the cache key too. */
const READER = 1;
/** Raise it when lib/sec-business-exits.js changes: until a firm's own list was looked at under this version it has no row. */
const DEALS = 3;
const STATE = 'sec-latest-report-state/v1', SPACING_MS = 250, DAY = 86400000, STOP_AFTER = 5;
const LOOK_DAYS = 7, GAP_LOOK_DAYS = 3, LATE_DAYS = 14, FILES_DAYS = 550, MIN_INDEX_ROWS = 200, MAX_LABEL = 2000, REDIRECTS = 3;
const NOT_READABLE = 'report-not-readable';
const TRIGGER = /^(10-[QK]|8-K|20-F|40-F)/;
const today = () => new Date().toISOString().slice(0, 10), plus = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10), age = (day, asOf) => (Date.parse(asOf) - Date.parse(day)) / DAY;

/** The contact in the User-Agent belongs to SEC alone, so a redirect is followed only inside sec.gov. */
async function ask(url, agent) {
  for (let hop = 0; hop <= REDIRECTS; hop++) {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:' || !/(^|\.)sec\.gov$/.test(hostname)) throw Object.assign(new Error('address outside sec.gov'), { name: 'redirect to ' + hostname });
    const res = await fetch(url, { headers: { 'User-Agent': agent }, redirect: 'manual', signal: AbortSignal.timeout(60000) }), to = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (!to) return { status: res.status, body: res.ok ? await res.text() : void (await res.arrayBuffer()) };
    await res.arrayBuffer();
    url = new URL(to, url).href;
  }
  return { status: 'too many redirects' };
}

/** One request at a time. Returns the body, null for "not there" (403 and 404: SEC answers both for a missing file), throws an error marked `network` on anything else. */
function secFetcher(agent) {
  let last = 0;
  return async function get(url) {
    for (let attempt = 1; ; attempt++) {
      const wait = last + SPACING_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      last = Date.now();
      const { status, body } = await ask(url, agent).catch((e) => ({ status: e.name }));
      if (body !== undefined) return body;
      if (status === 403 || status === 404) return null;
      if (attempt >= 2) throw Object.assign(new Error('SEC answered ' + status + ' for ' + url), { network: true });
      if (status === 429 || status === 503) await new Promise((r) => setTimeout(r, RATE_LIMIT_BACKOFF_MS));
    }
  };
}

const folder = (cik, accn) => 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/';
const padded = (cik) => 'CIK' + cik + '.json';

/** Version of what a kept series rests on: the reader, its hand tables and the published cell. */
const VERSION = READER + '.' + SERIES;
/** Whether the kept series belongs to the filing list and the reader of the row beside it. */
const seriesFits = (s, sig) => !!s && !s.retry && s.version === VERSION && s.sig === sig;

/**
 * The own XBRL of a filing.
 * @param {string} cik Ten digits. @param {object} f The filing. @param {function(string): Promise<string|null>} get Reads an address.
 * @returns {Promise<object|null>} Its figures, {} for a file without one (a correction of the text alone), null when SEC does not give it.
 */
async function ownFacts(cik, f, get) {
  const xml = f.inline && f.document ? await get(folder(cik, f.accn) + f.document.replace(/\.htm$/, '_htm.xml')) : null;
  if (!xml) return null;
  try { const own = readInstance(xml, { cik, ...f }); return own.facts ? own : {}; } catch (e) { if (e.code === 'NO_OWN_FACTS') return {}; throw e; }
}

/** The printed statements of a filing, or null when a page is missing: it must not look like a missing line. Throws when a page or the list of pages breaks off. */
async function printedPages(cik, accn, get, kinds) {
  const summary = await get(folder(cik, accn) + 'FilingSummary.xml');
  if (!summary) return null;
  if (!/<\/FilingSummary>\s*$/.test(summary)) throw new Error('the list of pages breaks off: ' + accn); // it must not look like a filing without statements
  const pages = statementPages(summary), read = [];
  for (const kind of kinds) for (const name of pages[kind]) {
    const html = await get(folder(cik, accn) + name);
    if (!html) return null;
    if (!/<\/(?:DOCUMENT|html)>\s*$/i.test(html)) throw new Error('a page breaks off: ' + accn + ' ' + name);
    const page = readPage(html);
    for (const row of page.rows) row.label = row.label.slice(0, MAX_LABEL); // the name patterns get slow on endless text
    read.push(fromPage(page, kind));
  }
  return read;
}

/** Reads one firm: its entry (the stored one when nothing its row depends on has changed) and the filings SEC lists for it. `series` keeps the quarters beside it. */
async function readFirm(cik, old, asOf, get, series, exits) {
  const list = await get('https://data.sec.gov/submissions/' + padded(cik));
  if (!list) throw Object.assign(new Error('no filing list for CIK ' + cik), { network: true }); // SEC refuses a busy caller with 403: no news about the firm
  const subs = JSON.parse(list), recent = subs.filings.recent, listed = new Set(recent.accessionNumber), sig = signature(subs, asOf, exits);
  // A stored row or series never outlives a block, whatever rule let it through (review of 2026-12-24).
  const left = businessExit(subs, asOf, exits), stands = !(old?.row && left.reason);
  if (left.reason && series) { const { firm, retry, ...kept } = series.firms[cik] || {}; series.firms[cik] = { ...kept, sig, version: VERSION, reason: left.reason }; }
  // What only the quarters lack waits for fillSeries: a failure on the way must not cost the box a row that stands.
  if (!series?.fill && old && stands && !old.retry && old.reader === READER && old.sig === sig && old.deals === tableMark(cik, exits)) return { next: Object.assign(old, { checked: DEALS }), listed };
  const files = newestFilings(subs, asOf).some((f) => age(f.filed, asOf) <= FILES_DAYS);
  const entry = (r) => ({ listed, next: { sig, reader: READER, checked: DEALS, ...(!files && { files }), ...(r.row ? { row: r.row } : { reason: r.reason }), ...(left.unread.length && { unread: left.unread }), ...([NOT_READ, NOT_READABLE].includes(r.reason) && { retry: true }) } });
  if (left.reason) return entry(left); // before anything else is fetched: a failure there must not undo what the list says
  try { return entry(await readFigures(cik, subs, asOf, get, exits, series, sig)); } catch (e) {
    // The list names filings the stored row does not know. The row is out of date, whatever SEC refuses to send now.
    if (old && old.sig !== sig) e.next = entry({ reason: e.network ? NOT_READ : NOT_READABLE }).next;
    throw e;
  }
}

/** The newest report of one firm from its figures and printed pages, and its quarters beside it; { reason: NOT_READ } while one of them is out of reach. */
async function readFigures(cik, subs, asOf, get, exits, series, sig) {
  const raw = await get('https://data.sec.gov/api/xbrl/companyfacts/' + padded(cik)), facts = raw ? JSON.parse(raw) : null, known = new Set(), instances = [];
  for (const node of Object.values(facts?.facts?.['us-gaap'] || {})) for (const rows of Object.values(node.units || {})) for (const f of rows) known.add(f.accn);
  // SEC leaves the filings of some firms with co-registrants out of companyfacts, and new ones arrive there late.
  // Every one of the newest period must be read: a correction that is out of reach would leave the old figure standing as the newest.
  for (const f of newestFilings(subs, asOf)) if (f.xbrl && !known.has(f.accn)) {
    const own = await ownFacts(cik, f, get);
    if (!own) return { reason: NOT_READ };
    if (own.concepts) instances.push({ accn: f.accn, ...own });
  }
  const prints = {};
  for (const accn of filingsToRead({ subs, facts, instances, asOf })) if (!(prints[accn] = await printedPages(cik, accn, get, ['income', 'cash', 'balance']))) return { reason: NOT_READ };
  if (series) await keepSeries(series, cik, { subs, facts, instances, prints, asOf, sig, version: VERSION, exits }, get);
  return latestReport({ subs, facts, instances, prints, asOf, exits });
}

/** The quarters of the firm just read. An error here never reaches the row of the newest report; the firm then has no quarters and is tried again. */
async function keepSeries(series, cik, read, get) {
  const kept = series.firms[cik], older = (accn) => { const r = read.subs.filings.recent, i = r.accessionNumber.indexOf(accn); return { accn, form: r.form[i], filed: r.filingDate[i], reportDate: r.reportDate[i], document: r.primaryDocument[i], inline: true }; };
  const fill = series.fill ? { instance: (accn) => ownFacts(cik, older(accn), get), statements: (accn) => printedPages(cik, accn, get, ['income']) } : null;
  try { series.firms[cik] = await updateSeries(kept, read, fill); }
  catch (e) {
    if (e.network) throw e;
    series.failed.push(cik + ' ' + e.message);
    series.firms[cik] = { ...kept, firm: undefined, sig: read.sig, version: VERSION, reason: NOT_READABLE, retry: true };
  }
}

/**
 * Brings the state up to date.
 * @param {object|null} state Last state, changed in place. @param {{asOf: string, universe: (object[]|null), get: function(string): Promise<string|null>, late: function(): boolean, exits?: Map<string, object[]>}} run
 *   Data day, rows of filter/universum.json (null: the listings of the last run), the fetcher, whether the time budget is used up and what left which firm.
 *   watch: the stocks of watchlist.json, then listOf() names the firms as for the official store (switch on), and universe is not asked.
 * @param {{firms: Object<string, object>}} [series] Kept quarters by CIK, changed in place; without it only the newest reports are read.
 * @returns {Promise<{state: object, stats: object}>} The new state and what was done.
 */
async function update(state, { asOf, universe, watch, get, late, exits = EXITS }, series) {
  state = state || { schema: STATE, indexedThrough: plus(asOf, -1), gaps: [], pending: {}, tickers: {}, firms: {} };
  if (state.schema !== STATE) throw new Error('state of another format');
  if (state.asOf > asOf) throw new Error('the state is of ' + state.asOf + ', later than the data day ' + asOf);
  state.asOf = asOf;
  const stats = { indexDays: 0, touched: 0, read: 0, kept: 0, failed: [], left: 0 };
  const listed = await get('https://www.sec.gov/files/company_tickers.json');
  if (!listed) throw new Error('SEC ticker list not available');
  const entries = Object.values(JSON.parse(listed)), ofSec = new Map(entries.map((x) => [x.ticker, String(x.cik_str).padStart(10, '0')])), titles = new Map(entries.map((x) => [ofSec.get(x.ticker), x.title]));
  if (ofSec.size < 5000) throw new Error('SEC ticker list has only ' + ofSec.size + ' entries');
  const tickers = {}, kind = watch ? 'watch' : undefined;
  if (watch) for (const [cik, list] of Object.entries(listOf(watch, JSON.parse(listed)).ciks)) for (const t of list) tickers[t] = cik;
  else for (const r of universe || Object.keys(state.tickers).map((t) => ({ t, b: true }))) if (r.b && !r.t.includes('.')) { tickers[r.t] = ofSec.get(r.t) || null; }
  const count = Object.keys(tickers).length, before = Object.keys(state.tickers).length;
  if (!count) throw new Error('no US listing to read');
  if (state.list === kind && count < 0.8 * before) throw new Error('only ' + count + ' US listings after ' + before);
  state.tickers = tickers;
  if (kind) state.list = kind; else delete state.list; // another kind of list is no shrunken one
  // SEC's names of the firms, for the list of official figures (docs/w17/amtliche-ansicht.md); nothing here reads them.
  state.names = Object.fromEntries([...new Set(Object.values(tickers).filter(Boolean))].map((cik) => [cik, titles.get(cik) || null]));
  const ours = new Set(Object.values(tickers).filter(Boolean)), { pending } = state, touched = new Set();
  const readIndex = async (day) => {
    const text = await get(companyIndexUrl(day)).catch((e) => { if (e.network) return null; throw e; }); // a day SEC does not answer for is a gap, not the end of the run
    if (!isDailyIndexText(text)) return false;
    const rows = parseFormIndex(text).map((r) => ({ ...r, accn: (/(\d{10}-\d{2}-\d{6})\.txt$/.exec(r.fileName) || [])[1] })), lines = text.split(/\n(?=-{5,})/)[1].split('\n').filter((l) => l.trim()).length - 1;
    if (rows.length < MIN_INDEX_ROWS || rows.length < lines || rows.some((r) => !r.accn)) return false; // rows we cannot read could name a report
    // A firm that filed has no row until its own list shows that filing; the list can lag behind the index.
    for (const r of rows) if (ours.has(r.cik) && TRIGGER.test(r.form)) { touched.add(r.cik); (pending[r.cik] = pending[r.cik] || {})[r.accn] = day; }
    if (!/^[a-z]/.test(text.trimEnd().split('\n').pop())) return false; // names in small letters come last: without them the index breaks off, and only what it names counts
    stats.indexDays++;
    return true;
  };
  // A day without an index is a gap only once a later day has one (closed offices); until then the cursor waits for it.
  const gaps = [];
  for (const day of state.gaps) if (!(await readIndex(day))) gaps.push(day);
  let open = [];
  for (let day = plus(state.indexedThrough, 1); day < asOf; day = plus(day, 1)) {
    if (!isIndexDay(day)) { if (!open.length) state.indexedThrough = day; continue; }
    if (await readIndex(day)) { gaps.push(...open); open = []; state.indexedThrough = day; } else open.push(day);
  }
  stats.touched = touched.size;
  const missed = gaps.filter((day) => age(day, asOf) >= GAP_LOOK_DAYS).pop() || '';
  if (series) Object.assign(series, { failed: [], fill: false });
  // Firms without a row they could have come first. Within a group the one asked longest ago is first, so a firm that fails every day keeps nobody else waiting.
  const rank = (cik) => { const f = state.firms[cik]; return pending[cik] || (f && (f.checked !== DEALS || f.deals !== tableMark(cik, exits))) ? 0 : !f ? 1 : f.retry || f.reader !== READER || f.seen <= missed || age(f.seen, asOf) >= LOOK_DAYS ? 2 : 3; };
  const asked = (cik) => state.asked?.[cik] || state.firms[cik]?.seen || '', work = [...ours].filter((c) => rank(c) < 3).sort((a, b) => rank(a) - rank(b) || (asked(a) === asked(b) ? (a < b ? -1 : 1) : asked(a) < asked(b) ? -1 : 1));
  let failures = 0;
  for (const cik of work) {
    if (late() || failures >= STOP_AFTER) { stats.left++; continue; }
    const old = state.firms[cik];
    (state.asked = state.asked || {})[cik] = asOf;
    try {
      const { next, listed: there } = await readFirm(cik, old, asOf, get, series, exits);
      if (next === old) stats.kept++; else { state.firms[cik] = next; stats.read++; }
      next.seen = asOf;
      const mark = tableMark(cik, exits);
      if (mark) next.deals = mark; else delete next.deals;
      // Only the firm's own list, or an answer that the filing itself is gone, ends the wait: SEC takes one back now and then, but time alone proves nothing.
      // SEC refuses a busy caller with the same 403, so "gone" counts only while another filing of the firm can be fetched.
      const at = (accn) => get(folder(cik, accn) + accn + '-index.htm'), gone = async (accn) => there.size > 0 && await at(accn) === null && !!await at([...there][0]), open = [];
      for (const [accn, day] of Object.entries(pending[cik] || {})) if (!there.has(accn) && !(age(day, asOf) > LATE_DAYS && await gone(accn))) open.push([accn, day]);
      if (open.length) pending[cik] = Object.fromEntries(open); else delete pending[cik];
      delete state.asked[cik]; // `seen` takes over; what stays here failed
      failures = 0;
    } catch (e) {
      stats.failed.push(cik + ' ' + e.message);
      failures = e.network ? failures + 1 : 0;
      // Without e.next a refusal taught nothing new, and the stored row stands.
      const next = e.next || (e.network ? null : { reader: READER, checked: DEALS, reason: NOT_READABLE, retry: true });
      if (next) state.firms[cik] = { ...next, seen: asOf, ...(tableMark(cik, exits) && { deals: tableMark(cik, exits) }) };
    }
  }
  for (const cik of Object.keys(state.firms)) if (!ours.has(cik)) delete state.firms[cik];
  for (const o of [pending, state.asked || {}]) for (const cik of Object.keys(o)) if (!ours.has(cik)) delete o[cik];
  // A gap is closed by its index or once every firm's own list was read after that day.
  state.gaps = gaps.filter((day) => [...ours].some((cik) => !(state.firms[cik]?.seen > day)));
  return { state, stats };
}

/**
 * What the quarters still lack, in its own step after the box of the newest report is safe: older reports of a new listing or of a lost state, or
 * a series of an older reader.
 * @param {{firms: Object<string, object>}} series Kept quarters, changed in place. @param {object} state State after update.
 * @param {{asOf: string, get: function(string): Promise<string|null>, late: function(): boolean, exits?: Map<string, object[]>}} run As in update.
 * @returns {Promise<{filled: number, left: number, failed: string[]}>} Firms read, firms still open without a reading, and errors.
 */
async function fillSeries(series, state, { asOf, get, late, exits = EXITS }) {
  Object.assign(series, { failed: [], fill: true });
  let failures = 0, filled = 0, left = 0;
  const ours = new Set(Object.values(state.tickers)); // a listed firm the run did not reach yet keeps its series
  for (const cik of Object.keys(series.firms)) if (!ours.has(cik)) delete series.firms[cik];
  // A firm tried in vain goes behind all others, the longest ago first: five that SEC refuses every day must not keep the rest waiting.
  const tried = (cik) => series.firms[cik]?.tried || '', fits = (cik) => seriesFits(series.firms[cik], state.firms[cik].sig);
  const open = Object.keys(state.firms).filter((cik) => !state.firms[cik].retry && state.firms[cik].files !== false && !state.pending[cik] && !fits(cik)).sort((a, b) => (tried(a) === tried(b) ? (a < b ? -1 : 1) : tried(a) < tried(b) ? -1 : 1));
  for (const cik of open) {
    if (late() || failures >= STOP_AFTER) { left++; continue; }
    // A page that is out of reach is no error, but the firm still waits: only a series that now stands counts as filled.
    try { await readFirm(cik, state.firms[cik], asOf, get, series, exits); if (fits(cik)) filled++; else left++; failures = 0; }
    catch (e) { series.failed.push(cik + ' ' + e.message); if (e.network) failures++; }
    if (!fits(cik)) series.firms[cik] = { ...series.firms[cik], tried: asOf };
  }
  return { filled, left, failed: series.failed };
}

/** The kept firm with its twelve months; one firm they cannot be calculated for, or whose block its own check refuses, goes without them, and the log names it. */
function withTwelveMonths(cik, { firm, prints }) {
  try {
    const t = twelveMonths(firm, prints), wrong = twelveMonthsError(t, firm.quarters, firm.currency);
    if (wrong) throw new Error(wrong);
    return { ...firm, twelveMonths: t };
  } catch (e) { console.error('[sec-latest-report] ' + cik + ': no twelve months, ' + e.message); return firm; }
}

/** Why the kept series cannot be shown: its reports are read and only the calculation of the present version is open, or an older report is not read; what the box says of the whole firm comes first. */
const NOT_CALCULATED = 'not-calculated-again-yet';
const behind = (s, f) => (!f.row && !/-not-clean$|^transition-report$/.test(f.reason) ? f.reason || NOT_READ : s && !s.retry && s.sig === f.sig ? NOT_CALCULATED : OLDER_NOT_READ);

/** Whether the newest quarter of a series gives another amount than the box, which was read from the same filing for the same days. */
const contradicts = (row, q) => row?.kind === 'quarter' && row.start === q.start && row.end === q.end && ['revenue', 'netIncome'].some((k) => typeof q[k].value === 'number' && q[k].value !== row[k].value);

/**
 * The folder of the quarters: a firm whose newest filing was not read, about which the table of businesses that left says something new, or whose series belongs to another filing list or an older reader or is to be tried again, has none.
 * Two readings of one report must agree: a series whose newest quarter contradicts the box stays away.
 */
function publishSeries(series, state, asOf, generatedAt, exits = EXITS) {
  const firms = Object.fromEntries(Object.entries(state.firms).map(([cik, f]) => {
    const s = series.firms[cik], open = unseen(state, f, asOf) || state.pending[cik] || f.checked !== DEALS || f.deals !== tableMark(cik, exits) || f.retry;
    if (open) return [cik, { firm: null, reason: f.reason === NOT_READABLE ? NOT_READABLE : NOT_READ }];
    if (!s || s.sig !== f.sig || s.version !== VERSION) return [cik, { firm: null, reason: behind(s, f) }];
    if (s.firm && contradicts(f.row, s.firm.quarters[0])) return [cik, { firm: null, reason: CHECK_FAILED }];
    return [cik, s.retry ? { firm: null, reason: s.reason || NOT_READ } : { firm: s.firm ? withTwelveMonths(cik, s) : null, reason: s.reason || null }];
  }));
  return buildFolder({ asOf, generatedAt, indexedThrough: knownThrough(state, asOf), tickers: shownTickers(state), firms });
}

/**
 * A day whose index SEC never gave holds the date of the file back only while it may still come (GAP_LOOK_DAYS). After that the lists of all firms are read
 * again, and until a firm's own list was read after that day the firm alone stays empty: one lost index must not empty the whole file.
 */
const lost = (day, asOf) => age(day, asOf) >= GAP_LOOK_DAYS;
const unseen = (state, f, asOf) => state.gaps.some((day) => lost(day, asOf) && !(f.seen > day));
/** Last filing day known without a gap that may still close. */
const knownThrough = (state, asOf) => [state.indexedThrough, ...state.gaps.filter((day) => !lost(day, asOf)).map((day) => plus(day, -1))].sort()[0];

/**
 * The listings the files speak of. By board: all of them. By the watch list: without the firms that file no 10-K or 10-Q, and without those the budget has not
 * reached yet, unless these are most of the list (a lost state must not look like a short list).
 */
function shownTickers(state) {
  if (state.list !== 'watch') return state.tickers;
  const all = Object.entries(state.tickers).filter(([, cik]) => state.firms[cik]?.files !== false), read = all.filter(([, cik]) => state.firms[cik]);
  return Object.fromEntries(2 * read.length >= all.length ? read : all);
}

/** Kept series, one firm per line behind a line with the format; the first file that can be read. An unreadable one costs only the quarters. */
function readSeriesState(...files) {
  for (const file of files) if (file && fs.existsSync(file)) {
    try {
      const [head, ...lines] = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8').trimEnd().split('\n');
      if (JSON.parse(head).schema !== SERIES_STATE || JSON.parse(head).firms !== lines.length) throw new Error('another format or cut off');
      return { firms: Object.fromEntries(lines.map((l) => JSON.parse(l))) };
    } catch (e) { console.log('::warning::[sec-quarter-series] ' + path.basename(file) + ' not usable (' + e.message + ')'); }
  }
  return { firms: {} };
}

/** Text of the kept series. */
const seriesStateText = (series) => { const list = Object.entries(series.firms).sort((a, b) => (a[0] < b[0] ? -1 : 1)); return [JSON.stringify({ schema: SERIES_STATE, firms: list.length }), ...list.map((x) => JSON.stringify(x))].join('\n') + '\n'; };

/** Writes the kept series, whole or not at all. */
function writeSeriesState(file, series) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  writeFileAtomic(file, zlib.gzipSync(seriesStateText(series)));
}

/** The published view of a state: a firm that filed since it was read, whose list was not yet checked for deals under the present rules, or about which the table of businesses that left says something new, has no row, and the file is only as new as the day before the oldest gap that may still close. */
function publish(state, asOf, exits = EXITS) {
  const firms = Object.fromEntries(Object.entries(state.firms).map(([cik, f]) => [cik, unseen(state, f, asOf) || state.pending[cik] || f.checked !== DEALS || f.deals !== tableMark(cik, exits) ? { row: null, reason: NOT_READ } : { row: f.row || null, reason: f.reason || null }]));
  return buildFile({ asOf, indexedThrough: knownThrough(state, asOf), tickers: shownTickers(state), firms });
}

/**
 * The firms that stay empty because of an 8-K about a completed deal that nobody has read. The block ends by itself (lib/sec-business-exits.js); a row in configs/sec-business-exits.json lifts it earlier.
 * @param {object} state State after update. @returns {string[]} One line per firm: tickers, CIK and the address of each 8-K.
 */
function unreadDeals(state) {
  const names = (cik) => Object.keys(state.tickers).filter((t) => state.tickers[t] === cik).join(', ');
  return Object.entries(state.firms).filter(([, f]) => f.unread).map(([cik, f]) => 'deal to read: ' + names(cik) + ' (CIK ' + cik + ') ' + f.unread.map((accn) => folder(cik, accn) + accn + '-index.htm').join(' '));
}

/** The first state that can be read: the last run's, else the seed. */
function readState(...files) {
  for (const file of files) if (file && fs.existsSync(file)) {
    try {
      const state = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
      if (state.schema !== STATE) throw new Error('another format');
      return state;
    } catch (e) { console.log('::warning::[sec-latest-report] ' + path.basename(file) + ' not usable (' + e.message + ')'); }
  }
  return null;
}

async function main([command, ...argv]) {
  const opt = { asOf: today(), budget: '40' }, names = { '--universe': 'universe', '--state': 'state', '--seed': 'seed', '--out': 'out', '--as-of': 'asOf', '--budget-min': 'budget', '--file': 'file', '--series-state': 'seriesState', '--series-seed': 'seriesSeed', '--series-out': 'seriesOut', '--watch': 'watch' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (command === 'check' && opt.file) {
    const text = fs.readFileSync(opt.file, 'utf8'), errors = fileErrors(JSON.parse(text), opt.asOf);
    if (guardTerms().some((t) => text.toLowerCase().includes(t))) errors.push('a guarded term'); // the guard over the whole export would stop the boards
    for (const e of errors.slice(0, 20)) console.error('[sec-latest-report] ' + e);
    if (!errors.length) console.log('[sec-latest-report] file is good');
    return errors.length ? 1 : 0;
  }
  const get = () => secFetcher(assertSecContact()), end = Date.now() + Number(opt.budget) * 60000, late = () => Date.now() > end;
  if (command === 'quarters' && opt.state && opt.seriesState && opt.seriesOut && Number(opt.budget) > 0) {
    const state = readState(opt.state), series = readSeriesState(opt.seriesState, opt.seriesSeed);
    if (!state) throw new Error('no state of the newest reports');
    const { filled, left, failed } = await fillSeries(series, state, { asOf: opt.asOf, get: get(), late });
    writeSeriesState(opt.seriesState, series);
    const files = publishSeries(series, state, opt.asOf, new Date().toISOString());
    console.log(JSON.stringify({ ...writeFolder(opt.seriesOut, files), ...JSON.parse(files.get('index.json')).counts, filled, left, failed: failed.length }));
    for (const f of failed.slice(0, 10)) console.log('::warning::[sec-quarter-series] ' + f);
    const torn = JSON.parse(files.get('index.json')).without.filter((x) => x.reason === CHECK_FAILED).map((x) => x.ticker);
    if (torn.length) console.log('::warning::[sec-quarter-series] ' + torn.length + ' firms empty: box and quarters disagree, or their file did not pass: ' + torn.slice(0, 20).join(', '));
    return 0;
  }
  if (command !== 'update' || !opt.universe || !opt.state || !opt.out || !(Number(opt.budget) > 0)) { console.error('usage: update --universe --state --out [--series-state] | quarters --state --series-state --series-out | check --file'); return 2; }
  const universe = fs.existsSync(opt.universe) ? JSON.parse(fs.readFileSync(opt.universe, 'utf8')).rows : null;
  const watch = opt.watch ? JSON.parse(fs.readFileSync(opt.watch, 'utf8')).stocks : undefined;
  const series = opt.seriesState ? readSeriesState(opt.seriesState, opt.seriesSeed) : undefined;
  const { state, stats } = await update(readState(opt.state, opt.seed), { asOf: opt.asOf, universe, watch, get: get(), late }, series);
  for (const f of [opt.state, opt.out]) fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true });
  writeFileAtomic(opt.state, zlib.gzipSync(JSON.stringify(state)));
  const file = publish(state, opt.asOf);
  writeFileAtomic(opt.out, JSON.stringify(file) + '\n');
  console.log(JSON.stringify({ indexedThrough: file.indexedThrough, gaps: state.gaps, ...file.counts, ...stats, failed: stats.failed.length }));
  for (const f of stats.failed.slice(0, 10)) console.log('::warning::[sec-latest-report] ' + f);
  for (const line of unreadDeals(state)) console.log('::warning::[sec-latest-report] ' + line);
  if (state.list) console.log('[sec-latest-report] ' + Object.keys(state.tickers).length + ' listings of the watch list, ' + Object.values(state.firms).filter((f) => f.files === false).length + ' firms file no 10-K or 10-Q, ' + (new Set(Object.values(state.tickers)).size - Object.keys(state.firms).length) + ' not looked at yet');
  if (stats.left) console.log('::warning::[sec-latest-report] ' + stats.left + ' firms not read in this run');
  if (series) try { writeSeriesState(opt.seriesState, series); } catch (e) { console.log('::warning::[sec-quarter-series] the quarters read today are lost: ' + e.message); }
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error('[sec-latest-report] ' + e.message); process.exitCode = 1; });
module.exports = { ownFacts, update, publish, unreadDeals, publishSeries, fillSeries, secFetcher, readState, readSeriesState, seriesStateText, VERSION, main };
