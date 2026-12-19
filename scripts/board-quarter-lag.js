#!/usr/bin/env node
'use strict';
/** Count dated board quarters behind a confirmed free source, without changing a value.
 * @param {object[]} boardRows Rows {board,ticker,series:{revenueQ,grossProfitQ}}.
 * @param {Function} sources Returns period candidates {source,field,period} for a ticker.
 * @returns {object} Counts per board and source and the affected ticker list. A ticker on several boards gives a row
 *   and a count on each; tickerCount, bySource and tickers count it once.
 */
function countQuarterLag(boardRows, sources) {
  const rows = [], byBoard = {}, bySource = {}, tickers = new Set();
  for (const row of boardRows) {
    const board = byBoard[row.board] ||= { tickers: new Set(), sources: {} };
    for (const candidate of sources(row.ticker, row.series)) {
      const cells = row.series[candidate.field] || [];
      const stored = cells.filter(x => Number.isFinite(x.value) && /^\d{4}-\d{2}-\d{2}$/.test(x.period || ''))
        .map(x => x.period).sort().at(-1) || null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate.period || '') ||
          (stored && (Date.parse(candidate.period) - Date.parse(stored)) / 86400000 <= 15)) continue;
      // Codex review of 2d1c4c84 (F5): a ticker on two boards lags on both; only the global ticker count is deduped.
      const key = `${row.board}|${row.ticker}|${candidate.field}|${candidate.source}`;
      if (rows.some(x => `${x.board}|${x.ticker}|${x.field}|${x.source}` === key)) continue;
      rows.push({ board: row.board, ticker: row.ticker, field: candidate.field, source: candidate.source,
        storedPeriod: stored, reportedPeriod: candidate.period });
      board.tickers.add(row.ticker); (board.sources[candidate.source] ||= new Set()).add(row.ticker);
      (bySource[candidate.source] ||= new Set()).add(row.ticker); tickers.add(row.ticker);
    }
  }
  return { tickerCount: tickers.size, fieldCount: rows.length,
    byBoard: Object.fromEntries(Object.entries(byBoard).map(([name, v]) => [name, { tickerCount: v.tickers.size,
      bySource: Object.fromEntries(Object.entries(v.sources).map(([s, t]) => [s, t.size])) }])),
    bySource: Object.fromEntries(Object.entries(bySource).map(([s, t]) => [s, t.size])),
    tickers: [...tickers].sort(), rows };
}

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { extractSecQuarters } = require('../merge-sec-xbrl.js');
const X = require('../lib/exchange-quarter-check.js');
const S = require('../lib/exchange-quarter-store.js');
const { brSingleQuarters } = S;
const Nse = require('../lib/nse-quarters.js');
const { latestAvailable: nseAvailable } = require('./nse-shadow-report.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');
const value = x => typeof x === 'number' ? x : x?.value;

// Read-only mirror of exchangeSeries in lib/exchange-quarter-check.js. That function is not exported, and the file is a
// sealed GQS-00 dependency (its hash is registered in scripts/gqs00-freeze.js), so it is not edited for this watcher.
// tests/board-quarter-lag.test.js compares this mirror with the original on every company of the CN and TW stores.
const lastObs = list => Array.isArray(list) && list.length ? list[list.length - 1] : null;
const lastConf = o => (o && Array.isArray(o.confirmedBy) && o.confirmedBy.length ? o.confirmedBy[o.confirmedBy.length - 1] : null);
const prevQuarterEnd = p => ({ '06-30': '03-31', '09-30': '06-30', '12-31': '09-30' })[p.slice(5)];
// Codex review of cfdabfb8 (P2): a history day sees only what the store held then. A confirmation counts from its
// fetch (China: the fetch of its source run, as in the provenance below); an observation from its first confirmation.
const confFetch = (store, market, c) => (market === 'CN' ? store.sources?.[c?.src]?.fetchedAt || c?.fetchedAt : c?.fetchedAt) || null;
const confsAt = (store, market, o, asOf) => (o?.confirmedBy || []).filter(c => { const t = confFetch(store, market, c); return t && t.slice(0, 10) <= asOf; });
const obsAt = (store, market, list, asOf) => {
  if (!asOf) return lastObs(list);
  for (let i = (Array.isArray(list) ? list.length : 0) - 1; i >= 0; i--) if (confsAt(store, market, list[i], asOf).length) return list[i];
  return null;
};
const confAt = (store, market, o, asOf) => (asOf ? confsAt(store, market, o, asOf).at(-1) || null : lastConf(o));
const confirmedAt = (store, ticker, key, asOf) => {
  if (!asOf) return S.lastConfirmedAt(store, ticker, key);
  const known = { ...store, sources: Object.fromEntries(Object.entries(store.sources || {}).filter(([, v]) => (v?.fetchedAt || '').slice(0, 10) <= asOf)) };
  return S.lastConfirmedAt(known, ticker, key);
};
/** Exact reported single quarters of one CN or TW listing, with reporting provenance per period.
 * @param {object} store Validated exchange store (cn or tw).
 * @param {string} market CN or TW.
 * @param {string} ticker Listing symbol.
 * @param {string|null} [asOf] History day: only observations and source runs fetched by then count; omitted, the
 *   newest observation counts, exactly as in lib/exchange-quarter-check.js.
 * @returns {object} {lines, quarters, provenance}, or {why} when the store entry cannot be read.
 */
function exchangeQuarters(store, market, ticker, asOf = null) {
  if (!Object.hasOwn(store.companies, ticker)) return { why: 'no-store-entry' };
  const c = store.companies[ticker];
  const periods = c?.[market === 'CN' ? 'ytd' : 'seasons'];
  if (!periods || typeof periods !== 'object' || Array.isArray(periods) || Object.getPrototypeOf(periods) !== Object.prototype ||
      Object.values(periods).some(list => !Array.isArray(list))) return { why: 'store-entry-invalid' };
  try {
    if (market === 'CN') {
      const latest = {}, tables = new Set();
      for (const [p, list] of Object.entries(c.ytd || {})) { const o = obsAt(store, 'CN', list, asOf); if (o) { latest[p] = o; tables.add(o.table); } }
      if (tables.size !== 1) return { why: tables.size ? 'mixed-table' : 'no-store-entry' };
      const table = [...tables][0];
      const lines = table === 'SINCOME' ? ['operate'] : table === 'GINCOME' ? ['total', 'operate'] : null;
      if (!lines) return { why: 'unknown-table' };
      const quarters = {};
      for (const line of lines) {
        const single = S.chinaSingleQuarters(latest, line);
        if (!single) return { why: 'fiscal-year-chain' };
        // One fetch vintage per derived quarter: both YTD operands last read by the same run.
        for (const p of Object.keys(single)) {
          const prev = prevQuarterEnd(p);
          if (prev && latest[p.slice(0, 5) + prev] &&
              confirmedAt(store, ticker, p, asOf) !== confirmedAt(store, ticker, p.slice(0, 5) + prev, asOf)) single[p] = null;
        }
        quarters[line] = single;
      }
      const provenance = p => {
        const o = latest[p], conf = confAt(store, 'CN', o, asOf);
        return o ? { noticeDate: o.noticeDate || null, fetchedAt: (conf && store.sources?.[conf.src]?.fetchedAt) || null } : null;
      };
      return { lines, quarters, provenance };
    }
    const latest = {}, lines = new Set();
    for (const [k, list] of Object.entries(c.seasons || {})) { const o = obsAt(store, 'TW', list, asOf); if (o) { latest[k] = o; lines.add(o.line); } }
    if (lines.size !== 1) return { why: lines.size ? 'mixed-line' : 'no-store-entry' };
    if (!['營業收入合計', '收益合計'].includes([...lines][0])) return { why: 'unknown-line' };
    const keyOf = p => (Number(p.slice(0, 4)) - S.ROC_OFFSET) + 'Q' + (Number(p.slice(5, 7)) / 3);
    const provenance = p => {
      const o = latest[keyOf(p)], conf = confAt(store, 'TW', o, asOf);
      return o ? { noticeDate: null, fetchedAt: conf?.fetchedAt || null } : null;
    };
    return { lines: ['printed'], quarters: { printed: S.taiwanSingleQuarters(latest) }, provenance };
  } catch (e) { return { why: 'store-entry-invalid' }; }
}

/** Quarter end three months after a quarter end, keeping month-end alignment.
 * @param {string} end Quarter end YYYY-MM-DD. @returns {(string|null)} Next quarter end, or null for an invalid date.
 */
function nextQuarter(end) {
  const d = new Date(end + 'T00:00:00Z');
  if (!Number.isFinite(d.getTime())) return null;
  const monthEnd = d.getUTCDate() === new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + 3;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, monthEnd ? last : Math.min(d.getUTCDate(), last))).toISOString().slice(0, 10);
}

/** exchangeQuarters reasons for a stored entry that cannot be read (all but no-store-entry). */
const UNREADABLE_ENTRY = new Set(['store-entry-invalid', 'mixed-table', 'unknown-table', 'fiscal-year-chain', 'mixed-line', 'unknown-line']);
/** A source falling below this share of its reference is named (B1; derivation at the check in main). */
const DROP_RATIO = 0.75;
/** Healthy runs a source's reference keeps; the reference is their maximum, so a slow decline is named too. */
const REFERENCE_RUNS = 7;
/** A calendar date this many days after a remembered one moved the same report (it was postponed). */
const POSTPONE_DAYS = 30;
// Opus round on efabdd39 (F4): a day is a real calendar day (2026-02-30 is not).
const isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;

// realTarget and outputRefusal live in the verdict script, which also checks GITHUB_OUTPUT (Codex review of 2d1c4c84, F1).
const { realTarget, outputRefusal } = require('./board-quarter-lag-check.js');

/**
 * Whether a path lies inside the repository. Every existing folder above its real target is compared with the
 * repository root by identity (device and file id), so links, other spellings of the same folder (UNC, short names,
 * letter case) and folders that do not exist yet do not hide it.
 * @param {string} file Output path.
 * @param {string} root Repository root.
 * @returns {boolean} True inside the repository.
 */
function insideRoot(file, root) {
  const id = p => { try { const st = fs.statSync(p, { bigint: true }); return st.ino ? `${st.dev}:${st.ino}` : null; } catch { return null; } };
  const norm = p => (process.platform === 'win32' ? p.toLowerCase() : p);
  const rootId = id(root), rootReal = norm(realTarget(root));
  for (let dir = realTarget(file); ; dir = path.dirname(dir)) {
    if (norm(dir) === rootReal) return true;
    const here = id(dir);
    if (here !== null && here === rootId) return true;
    if (path.dirname(dir) === dir) return false;
  }
}

/** Write data-health/board-quarter-lag.json for the live board or a frozen board-history day (--history YYYY-MM-DD).
 * @param {string[]} [argv] Process arguments. @returns {object} The written report.
 */
function main(argv = process.argv) {
  // Opus reviews of 3a1cfc00 and ddc0846e: only three argument forms exist. Anything else (--history=DAY used to be
  // ignored and ran the live mode, as did a misspelt flag) stops the run before a path is chosen.
  const args = argv.slice(2);
  let historyDay = null;
  if (args.length) {
    const inline = args.length === 1 ? /^--history=(.*)$/s.exec(args[0]) : null;
    if (inline) historyDay = inline[1];
    else if (args[0] === '--history' && args.length <= 2) historyDay = args[1] ?? '';
    else throw new Error('unknown arguments: ' + args.join(' ') + ' (usage: board-quarter-lag.js [--history YYYY-MM-DD])');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(historyDay)) throw new Error('--history needs a day YYYY-MM-DD');
  }
  // --history needs its own output file (the default would overwrite the live report and its remembered report dates).
  if (historyDay && !process.env.BOARD_QUARTER_LAG_OUT) throw new Error('--history needs BOARD_QUARTER_LAG_OUT; the live report is not overwritten');
  // Opus reviews of e6bd430f and ddc0846e: a test seam would mix fixture data into the live report and prune its
  // remembered report dates. The workflow sets none of them (only SEC_EARNINGS_CALENDAR_PATH and RUN_DATE_UTC).
  const seams = ['BOARD_QUARTER_LAG_BOARD_DIR', 'BOARD_QUARTER_LAG_HISTORY_DIR', 'BOARD_QUARTER_LAG_ACCEPT_PATH', 'FINDASH_SNAPSHOTS_DIR', 'SEC_QUARTERS_CACHE_DIR', 'EXCHANGE_QUARTERS_DIR'].filter(k => process.env[k]);
  if (!historyDay && seams.length && !process.env.BOARD_QUARTER_LAG_OUT) {
    throw new Error(seams.join(', ') + ' need BOARD_QUARTER_LAG_OUT; the live report is not overwritten');
  }
  // Opus pre-check of d2f8a7a2 (B4): a run day is a day, and never after tomorrow; a hand run with a run day in the
  // future would fill the remembered report dates with dates still to come.
  const runDate = process.env.RUN_DATE_UTC;
  if (!historyDay && runDate !== undefined) {
    const latest = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    if (!isDay(runDate) || runDate > latest) throw new Error(`RUN_DATE_UTC ${runDate} is not a day up to ${latest}`);
  }
  const dataDay = historyDay || runDate || new Date().toISOString().slice(0, 10);
  // BOARD_QUARTER_LAG_BOARD_DIR lets tests point the live mode at a fixture board, BOARD_QUARTER_LAG_HISTORY_DIR the
  // history mode at a copy of board-history (the protected days are never edited for a test); the workflow uses neither.
  const boardDir = historyDay ? path.join(process.env.BOARD_QUARTER_LAG_HISTORY_DIR || path.join(ROOT, 'board-history'), historyDay)
    : process.env.BOARD_QUARTER_LAG_BOARD_DIR || path.join(ROOT, 'outputs', 'hypergrowth', 'full');
  // BOARD_QUARTER_LAG_OUT lets tests write (and read the remembered dates) outside the repository.
  const livePath = path.join(ROOT, 'data-health', 'board-quarter-lag.json');
  const dest = process.env.BOARD_QUARTER_LAG_OUT || livePath;
  // Master decisions 14.12. and 15.12. (data-loss paths, Opus reviews of ec30e86b and d2f8a7a2): an output file set
  // by hand never lies inside the repository (live report, board-history and the other protected
  // histories, earnings-calendar.json), in either mode, however the path is spelt or linked and whether or not it
  // exists yet. The workflow never sets it. Checked here and again right before writing.
  const assertWritable = () => {
    if (!process.env.BOARD_QUARTER_LAG_OUT) return;
    if (insideRoot(dest, ROOT)) throw new Error(`BOARD_QUARTER_LAG_OUT may not point into the repository (live report, protected histories): ${dest}`);
    // Codex review of 2d1c4c84 (F1): nor into another checkout or anywhere outside a temp folder.
    const refused = outputRefusal(dest);
    if (refused) throw new Error(`BOARD_QUARTER_LAG_OUT ${refused}: ${dest}`);
  };
  assertWritable();
  const snapshotDir = process.env.FINDASH_SNAPSHOTS_DIR || path.join(ROOT, 'snapshots');
  const secDir = process.env.SEC_QUARTERS_CACHE_DIR || path.join(ROOT, 'external-data', 'sec-quarters');
  // Codex P2 (13.12.): the SEC store is one source among several. A missing or unreadable manifest (first run, cache
  // miss, failed refresh) leaves that source out and says so in the report; the exchange and calendar checks still run.
  const secSource = { available: true, reason: null, companyFilesMissing: 0, companyFilesUnreadable: 0 };
  let cikByTicker = new Map();
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(secDir, '_manifest.json'), 'utf8'));
    if (!manifest || typeof manifest.entries !== 'object' || manifest.entries === null) throw new Error('manifest has no entries object');
    cikByTicker = require('../lib/sec-quarter-store.js').manifestTickerMap(manifest.entries);
    // Opus review of 18c3027d: a manifest without a single company is no SEC source (a failed refresh), not a quiet one.
    if (!cikByTicker.size) { secSource.available = false; secSource.reason = 'manifest-empty'; }
  } catch (e) {
    secSource.available = false;
    secSource.reason = e.code === 'ENOENT' ? 'manifest-missing' : 'manifest-unreadable: ' + e.message;
  }
  const stagedCalendar = process.env.SEC_EARNINGS_CALENDAR_PATH;
  const calendarPath = stagedCalendar && fs.existsSync(stagedCalendar) ? stagedCalendar : path.join(ROOT, 'earnings-calendar.json');
  // Opus review of 3a1cfc00 (P2): every source says in the report whether it was read, a missing or unreadable one is
  // warned, and no unreadable file stops the watcher (a crash left the report of the day before in place).
  const sources = { sec: secSource };
  const unreadable = e => (e.code === 'ENOENT' ? 'missing' : 'unreadable: ' + e.message);
  const readSource = (key, file, valid) => {
    try {
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!valid(doc)) { sources[key] = { available: false, reason: 'unexpected shape' }; return null; }
      sources[key] = { available: true, reason: null }; return doc;
    } catch (e) { sources[key] = { available: false, reason: unreadable(e) }; return null; }
  };
  // Opus review of e6bd430f: a history day takes its report dates from the frozen board rows, never from today's
  // calendar file; live, the report names the file it read, and a staged calendar that is missing is warned.
  let calendar = {};
  if (historyDay) sources.calendar = { available: true, reason: null, file: 'board-history pit.earningsDate' };
  else {
    const stagedMissing = !!stagedCalendar && calendarPath !== stagedCalendar;
    if (stagedMissing) {
      console.log(`::warning::Board quarter lag watcher: staged earnings calendar ${stagedCalendar} missing; read ${path.relative(ROOT, calendarPath)} instead.`);
    }
    calendar = readSource('calendar', calendarPath, doc => !!doc && typeof doc === 'object' && !Array.isArray(doc)) || {};
    sources.calendar.file = path.relative(ROOT, calendarPath).split(path.sep).join('/');
    // Opus review of ec30e86b (B4): the older checkout calendar is a fallback, and the verdict names it.
    if (stagedMissing) sources.calendar.stagedMissing = true;
  }
  const sec = new Map(), prepared = new Map(), snapshots = { missing: 0, unreadable: 0 };
  const exDir = process.env.EXCHANGE_QUARTERS_DIR || path.join(ROOT, 'external-data', 'exchange-quarters');
  const stores = X.loadStores(exDir);
  for (const key of ['cn', 'tw']) sources[key] = stores[key] ? { available: true, reason: null }
    : { available: false, reason: stores.warnings.find(w => w.includes(key + '.json')) || 'not loaded' };
  const br = readSource('br', path.join(exDir, 'br.json'), doc => doc?.schemaVersion === 1 && doc.market === 'BR' && !!doc.tickers && !!doc.companies);
  const india = readSource('in', path.join(exDir, 'in.json'), doc => doc?.version === 1 && doc.market === 'IN' && !!doc.aliases && !!doc.companies);
  // Opus reviews of e6bd430f and 18c3027d (P2): one broken firm entry in any exchange store skips that firm, counted
  // and warned; it neither stops the run nor drops out silently.
  for (const key of ['cn', 'tw', 'br', 'in']) if (sources[key].available) sources[key].entriesUnreadable = 0;
  const entryFailed = (key, ticker, e) => {
    sources[key].entriesUnreadable++;
    console.log(`::warning::Board quarter lag watcher: ${key.toUpperCase()} entry of ${ticker} unreadable (${e.message}); its lag is not counted.`);
  };
  // Opus review of ddc0846e: the board itself is a source too. A board file in an unknown format, rows without a
  // ticker and rows or snapshots whose series cannot be read are counted and warned; such a ticker is not counted at
  // all (an empty stored series would make up a lag row). A board file that is not JSON still stops the run.
  const boardSource = { files: 0, rows: 0, filesWithoutRows: [], rowsWithoutTicker: 0, rowsUnreadable: 0 };
  sources.board = boardSource;
  // Opus pre-check of d2f8a7a2 (B2) and Opus round on efabdd39 (G1): in a live snapshot both series must be there
  // (every real snapshot with series carries all four keys, 11.12.: 16,100 of 16,104, the other 4 none at all); a
  // renamed or dropped field made every stored series empty and every reported quarter a lag. An empty gross-profit
  // series falls back to the revenue (by design); a frozen history row may hold null series.
  const seriesOf = (holder, read, strict) => Object.fromEntries(['revenueQ', 'grossProfitQ'].map(field => {
    if (strict && (holder?.[field] === undefined || holder?.[field + 'Ends'] === undefined)) throw new Error(field + ' series missing');
    const ends = holder?.[field + 'Ends'] ?? [], values = holder?.[field] ?? [];
    if (!Array.isArray(ends) || !Array.isArray(values)) throw new Error(field + ' series is not a list');
    return [field, ends.map((period, i) => ({ period, value: read(values[i]) }))];
  }));
  const boardRows = [], frozenEarnings = new Map();
  for (const file of fs.readdirSync(boardDir).filter(x => x.endsWith('.json') && x !== 'calibration.json' && x !== 'regime.json')) {
    const doc = JSON.parse(fs.readFileSync(path.join(boardDir, file), 'utf8'));
    const board = file.slice(0, -5);
    boardSource.files++;
    // Codex review of c0bd8268 (P2): run-screener writes the live full/survival.json as a flat array.
    const list = Array.isArray(doc) ? doc
      : [...(doc?.cohort?.profitable || doc?.profitable || []), ...(doc?.cohort?.unprofitable || doc?.unprofitable || [])];
    let fileRows = 0;
    for (const row of list) {
      if (!row?.ticker) { boardSource.rowsWithoutTicker++; continue; }
      fileRows++;
      if (historyDay && /^\d{4}-\d{2}-\d{2}$/.test(row.pit?.earningsDate || '')) frozenEarnings.set(row.ticker, row.pit.earningsDate);
      let series;
      if (historyDay) {
        try { series = seriesOf(row.pit, v => v); }
        catch (e) {
          boardSource.rowsUnreadable++;
          console.log(`::warning::Board quarter lag watcher: board row ${row.ticker} in ${file} unreadable (${e.message}); it is not counted.`);
          continue;
        }
      } else {
        if (!prepared.has(row.ticker)) {
          let entry;
          try {
            const s = prepareSnapshot(JSON.parse(fs.readFileSync(path.join(snapshotDir, safeSnapshotFilename(row.ticker)), 'utf8')));
            if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('not a snapshot object');
            entry = { series: seriesOf(s.timeseries, value, true) };
          } catch (e) {
            // A hand-table failure is a failure of the run, as for every other snapshot reader, not a broken snapshot.
            if (e.code === 'YAHOO_Q4_HAND_TABLE_FAILED') throw e;
            if (e.code === 'ENOENT') snapshots.missing++;
            else { snapshots.unreadable++; console.log(`::warning::Board quarter lag watcher: snapshot of ${row.ticker} unreadable (${e.message}); it is not counted.`); }
            entry = { series: null };
          }
          prepared.set(row.ticker, entry);
        }
        series = prepared.get(row.ticker).series;
        if (!series) continue;
      }
      boardRows.push({ board, ticker: row.ticker, series });
    }
    boardSource.rows += fileRows;
    if (!fileRows) boardSource.filesWithoutRows.push(file);
  }
  // Opus pre-check of d2f8a7a2 (B2): the board's own measure, its tickers with a dated stored revenue quarter. Under
  // the same collapse and drop rules as every source.
  const boardTickerSet = new Set(boardRows.map(r => r.ticker));
  boardSource.tickers = boardTickerSet.size;
  const storedIn = field => new Set(boardRows.filter(r => (r.series[field] || []).some(x => isDay(x.period) && Number.isFinite(x.value)))
    .map(r => r.ticker)).size;
  boardSource.withStoredQuarter = storedIn('revenueQ');
  // Opus round on efabdd39 (G1): the stored gross profit under the drop rule too (not the collapse rule: a small
  // board of banks may hold none).
  boardSource.withStoredGrossProfit = storedIn('grossProfitQ');
  if (boardSource.tickers >= 50 && !boardSource.withStoredQuarter) boardSource.collapsed = true;
  // Codex review of c0bd8268 (P2): the calendar keeps a past report date only three days once the next date is known
  // (pull-earnings-dates.js grace), the 10-day check needs it longer. The live run remembers the newest past date per
  // board ticker in its own report (pastEarnings, 180 days); a history day uses the dates frozen in its PIT rows.
  let memory = {}, prior = null;
  if (!historyDay) {
    try {
      prior = JSON.parse(fs.readFileSync(dest, 'utf8'));
      const remembered = prior?.pastEarnings;
      if (remembered && typeof remembered === 'object') memory = remembered;
    } catch (e) {
      if (e.code !== 'ENOENT') console.log(`::warning::Board quarter lag watcher: remembered report dates unreadable (${e.message}); the calendar alone counts today.`);
    }
  }
  const memoryCut = new Date(Date.parse(dataDay) - 180 * 86400000).toISOString().slice(0, 10);
  // Opus review of ec30e86b (B2, master decision 14.12.): a remembered date is kept up to 180 days, also for a ticker
  // that is off the board or unreadable for a day; before, one such day erased it and its next lag went uncounted.
  // Opus pre-check of d2f8a7a2 (B4): a date after today's run day (left by a later run day) is kept as well.
  const pastEarnings = Object.fromEntries(Object.entries(memory).filter(([, d]) => isDay(d) && d >= memoryCut));
  const pastReport = ticker => {
    if (historyDay) { const d = frozenEarnings.get(ticker); return d && d <= dataDay ? d : null; }
    const cal = calendar[ticker]?.date, mem = memory[ticker];
    // Opus pre-check of d2f8a7a2 (B6): a calendar date up to 30 days after the remembered one is the same report moved
    // to a later day (13 to 15 days in the cases found: AMC, HBM, CORZ); the remembered date is dropped. The shortest
    // regular gap between two reports (annual to first quarter) is longer.
    const moved = isDay(cal) && isDay(mem) && cal > mem && (Date.parse(cal) - Date.parse(mem)) / 86400000 <= POSTPONE_DAYS;
    if (moved && pastEarnings[ticker] === mem) delete pastEarnings[ticker];
    const dates = [cal, moved ? null : mem].filter(d => isDay(d) && d <= dataDay && d >= memoryCut).sort();
    const best = dates.at(-1) || null;
    if (best && !(pastEarnings[ticker] > best)) pastEarnings[ticker] = best;
    return best;
  };
  // Opus review of ddc0846e: per source the board tickers it covers and those it yields a quarter (or a past report
  // date) for; a source that covers many board tickers and yields nothing for any (a format change) is named.
  const reach = Object.fromEntries(['sec', 'cn', 'tw', 'br', 'in', 'calendar'].map(k => [k, { covered: new Set(), yielded: new Set() }]));
  const sourcePeriods = (ticker, series) => {
    const out = [], cik = cikByTicker.get(ticker);
    if (cik) reach.sec.covered.add(ticker);
    if (cik && !sec.has(cik)) {
      let q = null;
      try { q = extractSecQuarters(JSON.parse(fs.readFileSync(path.join(secDir, cik + '.json'), 'utf8')), dataDay); }
      catch (e) {
        if (e.code === 'ENOENT') secSource.companyFilesMissing++;
        else { secSource.companyFilesUnreadable++; console.log(`::warning::Board quarter lag watcher: SEC company file ${cik} unreadable (${e.message}); its SEC lag is not counted.`); }
      }
      sec.set(cik, q);
    }
    for (const field of ['revenueQ', 'grossProfitQ']) {
      const q = sec.get(cik)?.[field];
      if (q?.size) { out.push({ source: 'sec-xbrl', field, period: [...q.keys()].sort().at(-1) }); reach.sec.yielded.add(ticker); }
    }
    const market = /\.(SS|SZ)$/.test(ticker) ? 'CN' : /\.(TW|TWO)$/.test(ticker) ? 'TW' : null;
    if (market) {
      const key = market.toLowerCase(), store = stores[key];
      try {
        if (store?.companies?.[ticker]) reach[key].covered.add(ticker);
        const x = store && exchangeQuarters(store, market, ticker, historyDay ? dataDay : null);
        // Codex review of 2d1c4c84 (F3): an entry the store holds but whose format cannot be read is unchecked, counted
        // and warned like a broken one; only a ticker without observations (no-store-entry) is simply not covered.
        if (x?.why && UNREADABLE_ENTRY.has(x.why)) throw new Error(x.why === 'store-entry-invalid' ? 'store entry or one of its source runs cannot be read' : 'store entry in an unreadable format (' + x.why + ')');
        if (x && !x.why) {
          const periods = x.lines.flatMap(line => Object.entries(x.quarters[line] || {}))
            .filter(([period, v]) => {
              const p = x.provenance(period), knownAt = p?.noticeDate || p?.fetchedAt?.slice(0, 10);
              return Number.isFinite(v) && knownAt && knownAt <= dataDay;
            })
            .map(([period]) => period).sort();
          if (periods.length) { out.push({ source: 'exchange', field: 'revenueQ', period: periods.at(-1) }); reach[key].yielded.add(ticker); }
        }
      } catch (e) { entryFailed(key, ticker, e); }
    }
    const brKey = br?.tickers?.[ticker]?.cnpj;
    if (brKey && br.companies[brKey]) {
      reach.br.covered.add(ticker);
      try {
        // A history day reads every BR document as received by then (a later re-filing would replace the one known
        // then); a document without a receipt date was not known then.
        const company = br.companies[brKey];
        const quarters = brSingleQuarters(historyDay ? { ...company, docs: Object.fromEntries(Object.entries(company.docs || {})
          .map(([key, list]) => [key, (Array.isArray(list) ? list : []).filter(o => o?.received && o.received <= dataDay)]).filter(([, list]) => list.length)) } : company);
        const found = [];
        for (const [field, line] of [['revenueQ', 'rev'], ['grossProfitQ', 'gp']]) {
          const periods = Object.entries(quarters).filter(([, cells]) =>
            Number.isFinite(cells[line]?.value) && cells[line]?.received <= dataDay).map(([period]) => period).sort();
          if (periods.length) found.push({ source: 'exchange', field, period: periods.at(-1) });
        }
        out.push(...found);
        if (found.length) reach.br.yielded.add(ticker);
      } catch (e) { entryFailed('br', ticker, e); }
    }
    const inCompany = india?.companies?.[india?.aliases?.[ticker]];
    if (inCompany) {
      try {
        if (!Nse.financialTemplate(inCompany)) {
          reach.in.covered.add(ticker);
          const periods = Object.entries(inCompany.quarterly || {}).filter(([, observations]) => {
            const o = nseAvailable(observations, dataDay);
            return o?.duration === '3M' && o.consolidated === true && o.currency === 'INR' && o.multiplier === 1 &&
              o.element === 'RevenueFromOperations' && Number.isFinite(o.revenue);
          }).map(([period]) => period).sort();
          if (periods.length) { out.push({ source: 'exchange', field: 'revenueQ', period: periods.at(-1) }); reach.in.yielded.add(ticker); }
        }
      } catch (e) { entryFailed('in', ticker, e); }
    }
    // Codex review of cfdabfb8 (P2): the expected quarter comes from each series itself, so a current revenue series
    // cannot hide a stale gross-profit series; a firm without gross-profit data falls back to its revenue, as before.
    const earnings = pastReport(ticker);
    reach.calendar.covered.add(ticker);
    if (earnings) reach.calendar.yielded.add(ticker);
    const latestOf = field => (series[field] || []).filter(x => Number.isFinite(x.value)).map(x => x.period).sort().at(-1);
    if (earnings && earnings <= new Date(Date.parse(dataDay) - 10 * 86400000).toISOString().slice(0, 10)) {
      for (const field of ['revenueQ', 'grossProfitQ']) {
        const latest = latestOf(field) || latestOf('revenueQ'), expected = latest && nextQuarter(latest);
        if (expected && expected < earnings) out.push({ source: 'earnings-calendar', field, period: expected });
      }
    }
    return out;
  };
  if (!historyDay) sources.snapshots = snapshots;
  const counted = countQuarterLag(boardRows, sourcePeriods);
  for (const [key, r] of Object.entries(reach)) {
    if (!sources[key]?.available) continue;
    const yieldKey = key === 'calendar' ? 'withPastReport' : 'withQuarters';
    Object.assign(sources[key], { boardTickers: r.covered.size, [yieldKey]: r.yielded.size });
    // At least 5 covered board tickers (50 for the calendar, which covers every one) before a total loss is named.
    if (r.covered.size >= (key === 'calendar' ? 50 : 5) && !r.yielded.size) sources[key].collapsed = true;
  }
  // Opus review of ec30e86b (B1, master decision 14.12.): a source whose board coverage or yield falls below three
  // quarters of its reference is named; a key or format change seldom empties a source completely. Measured on the 15
  // board days 21.11.-12.12.: the worst healthy day-over-day ratio was 0.952 (BR, 63 to 60 tickers), CN 0.970, TW
  // 0.956, IN 0.984, calendar dates 0.991; SEC is not measured yet (no store in board-history). The reference is the
  // last day without a drop, so a source that stays broken stays named. It is lifted when the source is back above the
  // line, or by an entry {"<source>": {"day": "YYYY-MM-DD", "reason": "..."}} in configs/board-quarter-lag-accept.json
  // once a person has checked that the lower level is real (it applies once, to a reference older than its day).
  if (!historyDay) {
    let accept = {};
    const acceptPath = process.env.BOARD_QUARTER_LAG_ACCEPT_PATH || path.join(ROOT, 'configs', 'board-quarter-lag-accept.json');
    try {
      const doc = JSON.parse(fs.readFileSync(acceptPath, 'utf8'));
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('not an object');
      accept = doc;
    } catch (e) {
      if (e.code !== 'ENOENT') console.log(`::warning::Board quarter lag watcher: accepted source levels unreadable (${e.message}); none applied.`);
    }
    if (sources.calendar.available) sources.calendar.withDate = [...reach.calendar.covered].filter(t => isDay(calendar[t]?.date)).length;
    const unreferenced = [];
    // Opus pre-check of d2f8a7a2 (B5): the reference is the maximum of the last 7 healthy runs, so a decline in small
    // steps is named once it reaches a quarter. Worst healthy ratio against that maximum, 15 board days: BR 0.909.
    for (const key of ['board', 'sec', 'cn', 'tw', 'br', 'in', 'calendar']) {
      const s = sources[key];
      const metrics = key === 'calendar' ? ['withDate'] : key === 'board' ? ['withStoredQuarter', 'withStoredGrossProfit'] : ['boardTickers', 'withQuarters'];
      const kept = prior?.sources?.[key]?.reference?.days;
      const days = Array.isArray(kept) ? kept.filter(d => d && isDay(d.day) && d.day < dataDay && metrics.every(m => Number.isFinite(d[m]))) : [];
      if (key !== 'board' && !s.available) { if (days.length) s.reference = { days }; continue; }
      if (!days.length) unreferenced.push(key);
      const newest = days.at(-1)?.day, a = accept[key];
      const accepted = !!newest && !!a && isDay(a.day) && a.day > newest && a.day <= dataDay && typeof a.reason === 'string' && a.reason.trim().length >= 10;
      const dropped = [];
      if (!accepted) for (const m of metrics) {
        const top = days.reduce((best, d) => (!best || d[m] > best[m] ? d : best), null);
        if (top && top[m] >= 5 && s[m] < DROP_RATIO * top[m]) dropped.push({ metric: m, reference: top[m], referenceDay: top.day, today: s[m] });
      }
      if (dropped.length) { s.dropped = dropped; s.reference = { days }; }
      else s.reference = { days: [...(accepted ? [] : days), { day: dataDay, ...Object.fromEntries(metrics.map(m => [m, s[m]])) }].slice(-REFERENCE_RUNS) };
      if (accepted) { s.accepted = { day: a.day, reason: a.reason.trim() }; console.log(`::notice::Board quarter lag watcher: ${key.toUpperCase()} level of ${dataDay} accepted (${a.reason.trim()}).`); }
    }
    if (unreferenced.length) console.log(`::warning::Board quarter lag watcher: no earlier reference for ${unreferenced.join(', ')}; their drop check starts with the next run.`);
  }
  const report = { dataDay, boardRows: boardRows.length, sources, ...counted };
  if (!historyDay) report.pastEarnings = Object.fromEntries(Object.entries(pastEarnings).sort());
  // Written whole or not at all: the next run reads its remembered report dates from this file.
  // Opus pre-check of d2f8a7a2 (B1): the temp file is created new (a link left at its name is removed first, never
  // written through), so nothing but this report is written.
  assertWritable();
  try { fs.unlinkSync(dest + '.tmp'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  fs.writeFileSync(dest + '.tmp', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(dest + '.tmp', dest);
  console.log(`[board-quarter-lag] ${report.tickerCount} tickers behind a known reported quarter; SEC=${report.bySource['sec-xbrl'] || 0}, exchange=${report.bySource.exchange || 0}, calendar=${report.bySource['earnings-calendar'] || 0}`);
  if (!secSource.available) console.log(`::warning::Board quarter lag watcher ran without the SEC store (${secSource.reason}); SEC lag is not counted today.`);
  if (secSource.companyFilesMissing) console.log(`::warning::Board quarter lag watcher: ${secSource.companyFilesMissing} SEC company files listed in the manifest are missing; their SEC lag is not counted.`);
  for (const key of ['cn', 'tw', 'br', 'in', 'calendar']) if (!sources[key].available)
    console.log(`::warning::Board quarter lag watcher: ${key.toUpperCase()} source not read (${sources[key].reason}); its lag is not counted today.`);
  if (snapshots.missing) console.log(`::warning::Board quarter lag watcher: ${snapshots.missing} board tickers have no snapshot; they are not counted.`);
  for (const file of boardSource.filesWithoutRows) console.log(`::warning::Board quarter lag watcher: board file ${file} has no rows in a known format.`);
  if (boardSource.rowsWithoutTicker) console.log(`::warning::Board quarter lag watcher: ${boardSource.rowsWithoutTicker} board rows have no ticker.`);
  for (const key of ['sec', 'cn', 'tw', 'br', 'in', 'calendar']) if (sources[key].collapsed) {
    console.log(`::warning::Board quarter lag watcher: ${key.toUpperCase()} source yields no ${key === 'calendar' ? 'past report date' : 'quarter'} for any of its ${sources[key].boardTickers} board tickers; its lag is not counted today.`);
  }
  if (boardSource.collapsed) console.log(`::warning::Board quarter lag watcher: no board ticker has a stored revenue quarter (${boardSource.tickers} tickers); the lag cannot be judged today.`);
  for (const key of ['board', 'sec', 'cn', 'tw', 'br', 'in', 'calendar']) for (const d of sources[key].dropped || []) {
    console.log(`::warning::Board quarter lag watcher: ${key.toUpperCase()} ${d.metric} fell from ${d.reference} (${d.referenceDay}) to ${d.today}; its lag is undercounted until it recovers or the new level is accepted.`);
  }
  if (report.tickerCount) console.log(`::warning::${report.tickerCount} board tickers have a newer reported quarter than the stored revenue or gross-profit series.`);
  return report;
}
if (require.main === module) main();
module.exports = { countQuarterLag, nextQuarter, exchangeQuarters, insideRoot, DROP_RATIO, main };
