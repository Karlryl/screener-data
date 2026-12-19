#!/usr/bin/env node
/**
 * Tag 133k: SEC XBRL Fundamentals Overlay (Pull-Phase)
 * ====================================================
 * Holt für jeden in `discovery/sec-tickers.js` bekannten US-Ticker die
 * `companyfacts/CIK{cik}.json` Datei der SEC und cached sie lokal. Diese
 * Files enthalten audited, point-in-time-correct annual & quarterly Werte
 * für ~80% der relevanten Fundamentals — komplementär zu Yahoo.
 *
 * Diese PR macht NUR den Pull. Das Merge-In-Snapshots passiert in einem
 * Folge-PR, sobald wir 1-2 Wochen SEC-Daten gesammelt haben und die Konzepte
 * (us-gaap:Revenues etc.) gegen Yahoo-Werte validiert sind.
 *
 * Cache:
 *   external-data/sec-xbrl/<CIK>.json — git-ignored, runner-local
 *   external-data/sec-xbrl/_manifest.json — committed
 *   --board-targeted: external-data/sec-quarters/<CIK>.json and _manifest.json
 *   live only in the Actions cache; the monthly full-companyfacts path is separate.
 *
 * Rate-Limit: SEC erlaubt 10 req/sec. Wir nutzen 8 req/sec (125ms zwischen Calls)
 *             plus If-Modified-Since-Headers wo möglich.
 *
 * Run: node pull-sec-xbrl.js [--max N] [--concurrency K (reserved, no-op — pull loop is serial)]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');

const { fetchSecTickers } = require('./discovery/sec-tickers.js');
// Tag 189: F-SM-023 — atomic manifest writes.
const { writeFileAtomic } = require('./lib/atomic-write.js');
const { compactSecQuarters } = require('./lib/sec-quarter-store.js');
const { companyIndexUrl, isDailyIndexText, isIndexDay, parseFormIndex } = require('./lib/sec-daily-index.js');

// Cache location is overridable via SEC_XBRL_CACHE_DIR so a full local pull
// (~15GB across ~10k tickers) can be written OUTSIDE a cloud-synced folder.
// The repo lives under OneDrive; the in-repo default would otherwise upload
// the whole companyfacts corpus to the cloud. CI leaves the env unset and so
// keeps the original in-repo path (only _manifest.json is committed anyway).
const CACHE_DIR = process.env.SEC_XBRL_CACHE_DIR || path.join(__dirname, 'external-data', 'sec-xbrl');
const MANIFEST_PATH = path.join(CACHE_DIR, '_manifest.json');
const QUARTERS_DIR = process.env.SEC_QUARTERS_CACHE_DIR || path.join(__dirname, 'external-data', 'sec-quarters');
// The workflow step has a 10-minute timeout; the board refresh stops fetching 7.5 minutes after process start so the
// manifest and the changed flag are always written (a killed step would save nothing and repeat the backfill daily).
const PROCESS_START = Date.now();
const BOARD_REFRESH_BUDGET_MS = 7.5 * 60000;
// Codex review of b1344b38 (P2): no board request runs past this point, one minute before the step is killed.
const BOARD_HARD_STOP_MS = 9 * 60000;
// Codex review of 1fa85a93 (P2): the daily index loop may use at most this much of the budget, so slow failures of
// index days cannot starve the companyfacts fetches; unread days retry next run.
const BOARD_INDEX_PHASE_MS = 3 * 60000;
// A filing that never yields a newer quarter fact (for example a 10-K/A without financial statements) would stay
// pending and be refetched every day; it is dropped after this many days with a warning.
const PENDING_MAX_DAYS = 14;
// The largest companyfacts bodies are tens of MiB; 256 MiB stays far above them and below Node's string limit.
const MAX_DECODED_BYTES = 256 * 1024 * 1024;
// One board request (index day or companyfacts) may take at most this long in total, however the bytes trickle in.
const BOARD_REQUEST_TOTAL_MS = 120000;
// SEC EDGAR Terms of Use REQUIRE a User-Agent carrying a real contact. A
// contactless UA (the old 'screener-data/1.0 (github.com/...)') is silently
// served HTTP 403 by data.sec.gov — empirically confirmed: contactless → 403,
// with-contact → 200. This is the SAME defect Tag 211j fixed in
// pull-insider-form4.js and pull-13f-institutional.js; pull-sec-xbrl.js was
// missed and so the monthly XBRL pull returned err=51/pulled=0 on every run
// (the 51-error abort gate at the pull loop tripped on 51 consecutive 403s).
// Keep this string identical to the other two SEC scripts.
const USER_AGENT = require('./lib/sec-user-agent').secUserAgent();
const SEC_RATE_LIMIT = require('./lib/sec-rate-limit.js');
const { RATE_DELAY_MS, RATE_LIMIT_BACKOFF_MS } = SEC_RATE_LIMIT;
const STALE_DAYS = 90;           // re-pull after 90 days (typical 10-Q cycle)
// Negativ-Cache (29.07.): Ein CIK, der KEINE companyfacts hat, antwortet jeden Monat
// wieder mit 404 — bei rund 1.000 solchen CIKs sind das >1.000 vergebliche Anfragen je
// Monatslauf. Nach NOTFOUND_STREAK aufeinanderfolgenden 404 wird der CIK fuer
// NOTFOUND_PAUSE_DAYS uebersprungen. Bewusst mit Ablauf und nicht fuer immer: eine Firma
// kann anfangen zu berichten (Boersengang, Wechsel von 20-F auf 10-K). Ein einzelner
// 404 aendert weiterhin nichts — der kann eine Stoerung sein.
const NOTFOUND_STREAK = 3;
const NOTFOUND_PAUSE_DAYS = 180;

/**
 * Ist dieser CIK gerade negativ gesperrt? Rein und ohne Nebenwirkung, damit die Regel
 * ohne Netz pruefbar ist. `jetzt` wird hereingereicht statt gelesen — ein Test, der auf
 * die Systemuhr angewiesen ist, prueft die Uhr mit.
 */
function istNegativGesperrt(eintrag, jetzt) {
  if (!eintrag) return false;
  const straehne = eintrag.notFoundStreak || 0;
  if (straehne < NOTFOUND_STREAK) return false;
  const zuletzt = Date.parse(eintrag.lastNotFoundAt || '');
  if (!Number.isFinite(zuletzt)) return false;   // ohne Datum keine Sperre
  const tage = (jetzt.getTime() - zuletzt) / 86400000;
  return tage < NOTFOUND_PAUSE_DAYS;
}

function parseArgs(argv) {
  const args = { max: Infinity, concurrency: 1, boardTargeted: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--board-targeted') { args.boardTargeted = true; continue; }
    if (argv[i] === '--max' && argv[i+1]) {
      // audit/fix: parseInt accepts NaN silently → entries.slice(0, NaN) = [] = silent zero-ticker run.
      // Validate --max is a finite positive int; a passed-but-invalid value is a hard error, not a no-op.
      const raw = argv[++i];
      const n = Number(raw);
      if (!Number.isInteger(n) || n <= 0) {
        console.error(`::error::--max must be a positive integer (got "${raw}")`);
        process.exit(1);
      }
      args.max = n;
    }
    // audit/fix: --concurrency is parsed but never used — the pull loop is serial (NO-OP flag,
    // kept only for CLI back-compat). Do NOT read args.concurrency expecting parallelism.
    else if (argv[i] === '--concurrency' && argv[i+1]) args.concurrency = Math.max(1, parseInt(argv[++i], 10));
  }
  if (args.boardTargeted && !Number.isFinite(args.max)) args.max = 200;
  return args;
}

/** Tickers on the newest board-history day (both cohorts of every board file).
 * @param {string} [dir] board-history directory.
 * @param {object} [fsApi] Filesystem seam.
 * @returns {Set<string>} Board tickers.
 */
function boardTickers(dir = path.join(__dirname, 'board-history'), fsApi = fs) {
  const days = fsApi.readdirSync(dir).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort();
  if (!days.length) throw new Error('No board-history day for SEC board selection');
  const out = new Set();
  for (const file of fsApi.readdirSync(path.join(dir, days.at(-1))).filter(x => x.endsWith('.json') && x !== 'calibration.json')) {
    const doc = JSON.parse(fsApi.readFileSync(path.join(dir, days.at(-1), file), 'utf8'));
    for (const row of [...(doc.cohort?.profitable || []), ...(doc.cohort?.unprofitable || [])]) if (row.ticker) out.add(row.ticker);
  }
  return out;
}

/** Latest filing day of any US 10-Q or 10-K fact.
 * @param {object} companyfacts Parsed (or compact) SEC companyfacts.
 * @returns {string|null} ISO filing day.
 */
function latestQuarterFiled(companyfacts) {
  let latest = null;
  for (const node of Object.values(companyfacts?.facts?.['us-gaap'] || {}))
    for (const fact of node?.units?.USD || [])
      if (['10-Q', '10-Q/A', '10-K', '10-K/A'].includes(fact.form) && fact.filed && (!latest || fact.filed > latest)) latest = fact.filed;
  return latest;
}

/** Latest period end carried by a US 10-Q or 10-K, independent of filing date.
 * @param {object} companyfacts Parsed SEC companyfacts.
 * @returns {string|null} ISO period end.
 */
function latestQuarterPeriod(companyfacts) {
  let latest = null;
  for (const node of Object.values(companyfacts?.facts?.['us-gaap'] || {}))
    for (const fact of node?.units?.USD || [])
      if (['10-Q', '10-Q/A', '10-K', '10-K/A'].includes(fact.form) &&
          /^\d{4}-\d{2}-\d{2}$/.test(fact.end || '') && (!latest || fact.end > latest)) latest = fact.end;
  return latest;
}

/** Prioritize newly filed quarters, reported lag and fresh earnings, then missing entries.
 * @param {object[]} entries SEC ticker records limited to board tickers.
 * @param {object} manifest Existing companyfacts manifest.
 * @param {object} calendar Earnings calendar keyed by ticker.
 * @param {string[]} lagTickers Tickers from the preceding lag report.
 * @param {string} today Frozen run day.
 * @param {Function} hasCache Whether a compact entry exists.
 * @param {Set<string>} filed CIKs pending from the daily index.
 * @returns {object[]} Eligible ticker records in priority order.
 */
function selectTargetedBoardTickers(entries, manifest, calendar, lagTickers, today, hasCache, filed = new Set()) {
  const lag = new Set(lagTickers);
  const selected = [];
  for (const ticker of entries) {
    if (!ticker.cik) continue;
    const prior = manifest.entries[ticker.cik] || {};
    const missing = !hasCache(ticker.cik);
    const names = Array.isArray(ticker.tickers) && ticker.tickers.length ? ticker.tickers : [ticker.ticker];
    const earnings = names.some(n => Boolean(calendar[n]?.date &&
      calendar[n].date <= today && calendar[n].date > (prior.fetchedAt || '').slice(0, 10)));
    const listedLag = names.some(n => lag.has(n));
    if (!missing && !earnings && !listedLag && !filed.has(ticker.cik)) continue;
    selected.push({ ticker, missing, priority: filed.has(ticker.cik) ? 0 : listedLag ? 1 : earnings ? 2 : 3,
      fetchedAt: prior.fetchedAt || '' });
  }
  let secondary = 0;
  return selected.sort((a, b) => a.priority - b.priority ||
    a.fetchedAt.localeCompare(b.fetchedAt) || a.ticker.ticker.localeCompare(b.ticker.ticker))
    .filter(x => x.priority === 0 || x.missing || ++secondary <= 100)
    .map(x => x.ticker);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// F-SC-015 (Tag 181): cap redirect-follow to 5 hops. Previously this recursed
// without a counter — a misconfigured SEC URL or infinite redirect chain
// would blow the stack and crash the pull. Also drops the body of the redirect
// response (was leaked when SEC sends large 301 pages).
let nextBoardRequestAt = 0;
async function get(url, ifModifiedSince, _redirectDepth, compressed = false, stopAt = null) {
  const depth = _redirectDepth | 0;
  if (depth > 5) throw new Error('too many redirects (>5) for ' + url);
  // Codex review of b1344b38 (P2): on the board path one absolute deadline covers the whole redirect chain; it was
  // 120 s per hop, so five slow redirects ran 174 s. A caller deadline (the hard stop) can only make it earlier.
  const until = compressed
    ? Math.min(Number.isFinite(stopAt) ? stopAt : Infinity, depth === 0 || !Number.isFinite(stopAt) ? Date.now() + BOARD_REQUEST_TOTAL_MS : Infinity)
    : null;
  // The board path also paces redirects, which otherwise bypass the outer 200 ms launch interval.
  if (compressed) {
    const at = Math.max(Date.now(), nextBoardRequestAt);
    nextBoardRequestAt = at + 200;
    if (at > Date.now()) await sleep(Math.min(at, until) - Date.now());
    if (Date.now() >= until) throw new Error('total timeout');
  }
  return new Promise((resolve, reject) => {
    const headers = { 'User-Agent': USER_AGENT, 'Accept': 'application/json' };
    if (compressed) headers['Accept-Encoding'] = 'gzip, deflate';
    if (ifModifiedSince) headers['If-Modified-Since'] = ifModifiedSince;
    const req = https.get(url, { headers }, res => {
      if (res.statusCode === 304) { res.resume(); return resolve({ notModified: true }); }
      if (res.statusCode === 301 || res.statusCode === 302) {
        res.resume();  // drain the body so the socket can be reused
        const nextUrl = res.headers.location;
        if (!nextUrl) return reject(new Error('redirect without Location header'));
        let next;
        try { next = new URL(nextUrl, url); } catch (e) {
          return reject(new Error('invalid redirect Location ' + JSON.stringify(nextUrl) + ' from ' + url));
        }
        // Security review 14.12. (L1): the contact User-Agent never follows a redirect off sec.gov or off https.
        if (next.protocol !== 'https:' || !/(^|\.)sec\.gov$/i.test(next.hostname))
          return reject(new Error('redirect off sec.gov refused: ' + next.protocol + '//' + next.host));
        next = next.href;
        return get(next, ifModifiedSince, depth + 1, compressed, until).then(resolve).catch(reject);
      }
      if (res.statusCode === 404) { res.resume(); return resolve({ notFound: true }); }
      if (res.statusCode !== 200) {
        res.resume();
        // F-006 (audit 2026-06-08): carry the status code so the pull loop can
        // distinguish a transient 429 rate-limit from real errors.
        const err = new Error('HTTP ' + res.statusCode);
        err.statusCode = res.statusCode;
        return reject(err);
      }
      const chunks = [];
      let received = 0;
      // Security review 14.12. (L2): the board path also bounds the raw body, before any decoding.
      res.on('data', c => {
        received += c.length;
        if (compressed && received > MAX_DECODED_BYTES) { req.destroy(); return reject(new Error('SEC response too large')); }
        chunks.push(c);
      });
      res.on('end', () => {
        let body = Buffer.concat(chunks);
        try {
          const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
          // Bounded output: a corrupt or hostile stream cannot inflate past MAX_DECODED_BYTES (throws, caught below).
          if (compressed && encoding === 'gzip') body = zlib.gunzipSync(body, { maxOutputLength: MAX_DECODED_BYTES });
          else if (compressed && encoding === 'deflate') body = zlib.inflateSync(body, { maxOutputLength: MAX_DECODED_BYTES });
        } catch (e) { return reject(new Error('SEC response decompression failed: ' + e.message)); }
        resolve({ body: body.toString('utf8'), lastModified: res.headers['last-modified'] || null });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(); reject(new Error('timeout')); });
    // Security review 14.12. (L3): the idle timeout alone lets a trickling server hold the board step past its budget.
    if (compressed) {
      const total = setTimeout(() => { req.destroy(); reject(new Error('total timeout')); }, Math.max(0, until - Date.now()));
      total.unref?.();
      req.on('close', () => clearTimeout(total));
    }
  });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function manifestCorruption(manifestPath, detail) {
  return new Error(`SEC XBRL manifest is corrupt at ${manifestPath}: ${detail}`);
}

function validateManifest(manifest, manifestPath = MANIFEST_PATH) {
  if (!isRecord(manifest)) {
    throw manifestCorruption(manifestPath, 'root must be an object');
  }
  if (!Object.prototype.hasOwnProperty.call(manifest, 'entries') || !isRecord(manifest.entries)) {
    throw manifestCorruption(manifestPath, 'expected an own entries object');
  }
  for (const [cik, entry] of Object.entries(manifest.entries)) {
    if (!isRecord(entry)) {
      throw manifestCorruption(manifestPath, `entry ${JSON.stringify(cik)} must be an object`);
    }
  }
  return manifest;
}

function loadManifest(manifestPath = MANIFEST_PATH, fsApi = fs) {
  let raw;
  try {
    raw = fsApi.readFileSync(manifestPath, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return { entries: {} };
    const detail = e && e.message ? e.message : String(e);
    throw new Error(`Cannot read SEC XBRL manifest at ${manifestPath}: ${detail}`);
  }

  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch (e) {
    throw manifestCorruption(manifestPath, `invalid JSON: ${e.message}`);
  }
  return validateManifest(manifest, manifestPath);
}

function validateCompanyfactsBody(body) {
  try { return JSON.parse(body); }
  catch (e) {
    throw new Error('invalid SEC companyfacts JSON: ' + e.message);
  }
}

const FILING_FORMS = ['10-Q', '10-Q/A', '10-K', '10-K/A'];
/** Accession number of a daily-index row, from its file name (edgar/data/<cik>/<accession>.txt).
 * @param {{fileName:string}} row Parsed index row. @returns {(string|null)} Accession, or null when the name has none.
 */
function accessionOf(row) {
  const m = /(\d{10}-\d{2}-\d{6})\.txt$/.exec(row?.fileName || '');
  return m ? m[1] : null;
}

/** Filings a raw companyfacts body already carries, read before compaction so an amendment without quarter
 * concepts (a Part III 10-K/A, say) still counts as arrived.
 * @param {object} raw Parsed SEC companyfacts.
 * @returns {{filedDay:(string|null), filedAccns:string[], accns:Set<string>}} Newest 10-Q/10-K filing day, the
 *   accessions filed on that day, and every accession in the body.
 */
function rawFilings(raw) {
  let filedDay = null;
  const byDay = new Map(), accns = new Set();
  for (const concepts of Object.values(raw?.facts || {})) for (const node of Object.values(concepts || {}))
    for (const list of Object.values(node?.units || {})) for (const x of Array.isArray(list) ? list : []) {
      if (x?.accn) accns.add(x.accn);
      if (!x?.accn || !x.filed || !FILING_FORMS.includes(x.form)) continue;
      if (!filedDay || x.filed > filedDay) filedDay = x.filed;
      (byDay.get(x.filed) || byDay.set(x.filed, new Set()).get(x.filed)).add(x.accn);
    }
  return { filedDay, filedAccns: filedDay ? [...byDay.get(filedDay)].sort() : [], accns };
}

/** Tickers whose lag a companyfacts refetch can close: a newer quarter seen at the exchange or due by the earnings
 * calendar. A lag whose source is SEC XBRL itself is excluded, because SEC already has that quarter in the stored
 * facts; counting it would take the refetch slots from earnings-driven refreshes every day.
 * @param {object} report data-health/board-quarter-lag.json (rows with ticker and source).
 * @returns {string[]} Sorted unique tickers.
 */
function lagTickersFromReport(report) {
  const rows = Array.isArray(report?.rows) ? report.rows : [];
  return [...new Set(rows.filter(r => r && r.ticker && r.source !== 'sec-xbrl').map(r => r.ticker))].sort();
}

/** Board tickers of one CIK for the compact store's manifest: the stored names plus the current board names, without
 * a name the loaded SEC ticker list assigns to another CIK.
 * @param {string} cik 10-digit CIK of the entry.
 * @param {object} entry Stored manifest entry (`tickers`, or only `ticker` in older entries).
 * @param {string[]} current Board tickers SEC maps to this CIK today.
 * @param {Map<string,{cik:string}>} secTickers Loaded SEC ticker list (may be empty when unavailable).
 * @returns {string[]} Sorted, unique tickers.
 */
function mappedTickers(cik, entry, current, secTickers) {
  const stored = (Array.isArray(entry.tickers) && entry.tickers.length ? entry.tickers : [entry.ticker]).filter(Boolean);
  return [...new Set([...stored, ...current])].filter(x => {
    const owner = secTickers.get(x)?.cik;
    return !owner || owner === cik;
  }).sort();
}

/** Refresh the independent compact store from newly indexed US board filings.
 * @param {object} dependencies Test seams for filesystem, clock, SEC transport and selection.
 * @param {object} args Parsed CLI arguments.
 * @returns {Promise<void>} The monthly full-companyfacts cache is untouched.
 */
async function refreshBoardQuarters(dependencies, args) {
  const fsApi = dependencies.fs || fs;
  const cacheDir = dependencies.cacheDir || QUARTERS_DIR;
  const manifestPath = dependencies.manifestPath || path.join(cacheDir, '_manifest.json');
  const getFn = dependencies.get || get;
  const sleepFn = dependencies.sleep || sleep;
  const writeAtomic = dependencies.writeFileAtomic || writeFileAtomic;
  const now = dependencies.now || new Date();
  const today = process.env.RUN_DATE_UTC || now.toISOString().slice(0, 10);
  const manifest = loadManifest(manifestPath, fsApi);
  const before = JSON.stringify(manifest);
  if (!fsApi.existsSync(cacheDir)) fsApi.mkdirSync(cacheDir, { recursive: true });
  let tickers, tickerTimer;
  // Self-audit 14.12. (same class as the Codex P2): discovery/sec-tickers.js has only an idle timeout, so a trickling
  // answer could hold the board step; the list gets the same 120 s total as every board request.
  const tickerListMs = dependencies.tickerListTimeoutMs ?? BOARD_REQUEST_TOTAL_MS;
  try {
    tickers = await Promise.race([(dependencies.fetchSecTickers || fetchSecTickers)(),
      new Promise((_, reject) => { tickerTimer = setTimeout(() => reject(new Error('timeout after ' + tickerListMs + ' ms')), tickerListMs); })]);
  } catch (e) { console.warn('::warning::SEC ticker list unavailable: ' + e.message); tickers = new Map(); }
  finally { clearTimeout(tickerTimer); }
  await sleepFn(200);
  const board = boardTickers(dependencies.boardHistoryDir, fsApi);
  // Codex review 13.12. (P2): several board tickers can share one CIK (Z and ZG). One fetch per CIK, but every
  // board ticker stays mapped, for the SEC fill and for the lag watch.
  const byCik = new Map();
  // Security review 14.12.: only 10-digit CIKs, the cache file name is built from them.
  for (const t of [...tickers.values()].filter(t => /^\d{10}$/.test(t.cik || '') && board.has(t.ticker))) {
    const known = byCik.get(t.cik);
    if (known) { if (!known.tickers.includes(t.ticker)) known.tickers.push(t.ticker); }
    else byCik.set(t.cik, { ...t, tickers: [t.ticker] });
  }
  for (const [cik, prior] of Object.entries(manifest.entries)) {
    if (!/^\d{10}$/.test(cik) || !prior || typeof prior !== 'object') continue;
    const priorTickers = (Array.isArray(prior.tickers) && prior.tickers.length ? prior.tickers : [prior.ticker]).filter(t => t && board.has(t) &&
      (!tickers.get(t)?.cik || tickers.get(t).cik === cik));
    if (priorTickers.length && !byCik.has(cik)) byCik.set(cik, { ticker: priorTickers[0], cik, tickers: priorTickers });
  }
  if (!byCik.size) { console.warn('::warning::SEC board CIK list unavailable; compact cache retained.'); return; }
  // Codex review of 6d977afae8 (P2): a stored entry that knows only Z gains ZG as soon as both are on the board,
  // without waiting for a refetch (none happens without a new filing, earnings or lag). Union with the stored names,
  // so a share class that briefly leaves the board does not flip the mapping every day; only with a loaded SEC
  // ticker list, because the manifest fallback above can only repeat what is already stored.
  // A stored name that SEC now lists under another CIK (a reused ticker) is dropped, so one ticker never maps to
  // two firms.
  if (tickers.size) for (const [cik, entry] of Object.entries(manifest.entries)) {
    if (!entry || typeof entry !== 'object') continue;
    entry.tickers = mappedTickers(cik, entry, byCik.get(cik)?.tickers || [], tickers);
    if (!entry.tickers.includes(entry.ticker)) entry.ticker = entry.tickers[0] || null;
  }
  const pending = manifest.pendingCiks && typeof manifest.pendingCiks === 'object' ? manifest.pendingCiks : {};
  // Codex review of 03e7c47c (P2): the 14 days count from the day a filing was first seen while its firm is on the
  // board, never from the filing day (an index read late after an outage would drop a fresh find unfetched).
  const pendingSince = manifest.pendingSince && typeof manifest.pendingSince === 'object' ? manifest.pendingSince : {};
  // Accessions of the pending filings of the pending day, so a second filing on the same day is told apart.
  const pendingAccns = manifest.pendingAccns && typeof manifest.pendingAccns === 'object' ? manifest.pendingAccns : {};
  // Codex review of c064f302 (P2): retries never take the slots of the newest index days. The recent window is read
  // first; retries fill the rest of the 30 requests, and a retry day older than 30 days is dropped and counted (the
  // same cut as scripts/fcf-ttm-overlay.js), so a permanently missing day cannot block the refresh.
  const retryCutoff = new Date(Date.parse(today) - 30 * 86400000).toISOString().slice(0, 10);
  let retryDropped = 0;
  const retry = new Set();
  for (const day of manifest.retryIndexDays || []) { if (day < retryCutoff) retryDropped++; else retry.add(day); }
  const recent = new Set();
  const start = Date.parse(manifest.lastIndexDay || new Date(Date.parse(today) - 3 * 86400000).toISOString().slice(0, 10));
  for (let t = start - 2 * 86400000; t <= Date.parse(today); t += 86400000)
    recent.add(new Date(t).toISOString().slice(0, 10));
  let indexErrors = 0, indexRead = 0;
  const nextRetry = new Set();
  const recentDays = [...recent].sort(), retryDays = [...retry].filter(day => !recent.has(day)).sort();
  // Codex review of 1fa85a93 (P2): newest days first, recent window before retries, so slow failures of older days
  // cannot keep a new index day unread run after run.
  const readRecent = recentDays.slice(-30).reverse();
  const retrySlots = 30 - readRecent.length;
  const readDays = [...readRecent, ...(retrySlots > 0 ? retryDays.slice(-retrySlots).reverse() : [])];
  for (const day of [...recentDays, ...retryDays]) if (!readDays.includes(day) && day >= retryCutoff) nextRetry.add(day);
  if (retryDropped) console.warn(`::warning::SEC board refresh: ${retryDropped} index retry days older than 30 days dropped.`);
  // Codex review 13.12. (P2): the process budget also holds the index loop (20 timeouts of 30 s already pass the
  // 10-minute step timeout); every day not read waits as a retry instead of losing the manifest write.
  const deadline = (dependencies.startedAt ?? PROCESS_START) + BOARD_REFRESH_BUDGET_MS;
  const hardStop = (dependencies.startedAt ?? PROCESS_START) + BOARD_HARD_STOP_MS;
  const stopAt = () => Math.min(hardStop, Date.now() + BOARD_REQUEST_TOTAL_MS);
  const indexStop = (dependencies.startedAt ?? PROCESS_START) + BOARD_INDEX_PHASE_MS;
  let budgetHit = false;
  for (const day of readDays) {
    if (budgetHit || Date.now() >= Math.min(deadline, indexStop)) {
      if (!budgetHit) console.warn('::warning::SEC board refresh index time (3 min) used up; unread days retry next run.');
      budgetHit = true; nextRetry.add(day); continue;
    }
    if (!isIndexDay(day)) continue;
    try {
      // company.*.idx: SEC stopped publishing form.*.idx on 07.12.2026 (403); the company index carries the same rows.
      const res = await getFn(companyIndexUrl(day), null, 0, true, Math.min(stopAt(), indexStop));
      if (res.notFound || res.missing) throw new Error('index unavailable');
      if (typeof res.body !== 'string') throw new Error('index body missing');
      if (!isDailyIndexText(res.body)) throw new Error('invalid daily index header');
      for (const row of parseFormIndex(res.body)) {
        // Codex review of 03e7c47c (P2): a stored firm that is off the board today keeps its new filing pending, so it
        // is fetched when the firm returns (its cache file would otherwise block the refetch).
        if (!['10-Q', '10-Q/A', '10-K', '10-K/A'].includes(row.form) || !(byCik.has(row.cik) || manifest.entries[row.cik])) continue;
        // Codex review 13.12. (P2): judged by the stored content, not by the fetch day. companyfacts fetched after the
        // filing day can still lack the filing; the filer stays pending until a quarter filed that day is stored
        // (the same rule that clears it below), or until PENDING_MAX_DAYS.
        // Codex review of c064f302 (P2): a filing is new by its accession, so a 10-Q/A on the day of the stored 10-Q
        // is found. A newer filing gets its own 14 days; re-reading a known one changes nothing.
        const prior = manifest.entries[row.cik];
        const knownDay = prior?.filedDay || prior?.lastQuarterFiled || '';
        const accn = accessionOf(row);
        const isNew = knownDay < day || (knownDay === day && accn && Array.isArray(prior?.filedAccns) && !prior.filedAccns.includes(accn));
        if (!isNew) continue;
        if (!pending[row.cik] || pending[row.cik] < day) {
          pending[row.cik] = day; pendingAccns[row.cik] = accn ? [accn] : []; pendingSince[row.cik] = today;
        } else if (pending[row.cik] === day && accn && !(pendingAccns[row.cik] || []).includes(accn)) {
          pendingAccns[row.cik] = [...(pendingAccns[row.cik] || []), accn].sort(); pendingSince[row.cik] = today;
        }
      }
      if (!manifest.lastIndexDay || day > manifest.lastIndexDay) manifest.lastIndexDay = day;
      indexRead++;
    } catch (e) {
      indexErrors++; nextRetry.add(day);
      console.warn('::warning::SEC form index ' + day + ' failed: ' + e.message);
    }
    await sleepFn(200);
  }
  manifest.retryIndexDays = [...nextRetry].sort();
  let pendingExpired = 0;
  for (const cik of Object.keys(pending)) {
    // Off the board: the clock waits (the filing is fetched on return); older manifests without a start day start now.
    if (!byCik.has(cik) || !pendingSince[cik]) { pendingSince[cik] = today; continue; }
    if ((Date.parse(today) - Date.parse(pendingSince[cik])) / 86400000 > PENDING_MAX_DAYS) {
      delete pending[cik]; delete pendingSince[cik]; delete pendingAccns[cik]; pendingExpired++;
    }
  }
  for (const cik of Object.keys(pendingSince)) if (!pending[cik]) delete pendingSince[cik];
  for (const cik of Object.keys(pendingAccns)) if (!pending[cik]) delete pendingAccns[cik];
  if (pendingExpired) console.warn(`::warning::SEC board refresh: ${pendingExpired} filed CIKs gave no newer quarter within ${PENDING_MAX_DAYS} days and are no longer prioritised.`);
  manifest.pendingCiks = pending;
  manifest.pendingSince = pendingSince;
  manifest.pendingAccns = pendingAccns;
  const calendarPath = process.env.SEC_EARNINGS_CALENDAR_PATH || path.join(__dirname, 'earnings-calendar.json');
  let calendar = dependencies.calendar;
  if (!calendar) { try { calendar = JSON.parse(fsApi.readFileSync(calendarPath, 'utf8')); } catch { calendar = {}; } }
  let lagTickers = dependencies.lagTickers;
  if (!lagTickers) {
    try { lagTickers = lagTickersFromReport(JSON.parse(fsApi.readFileSync(dependencies.lagReportPath || path.join(__dirname, 'data-health', 'board-quarter-lag.json'), 'utf8'))); }
    catch { lagTickers = []; }
  }
  const todo = selectTargetedBoardTickers([...byCik.values()], manifest, calendar, lagTickers, today,
    cik => fsApi.existsSync(path.join(cacheDir, cik + '.json')), new Set(Object.keys(pending))).slice(0, args.max);
  let pulled = 0, errors = 0, notFound = 0, bodyChanged = false;
  const active = new Set();
  const fetchOne = async t => {
    const filePath = path.join(cacheDir, t.cik + '.json');
    try {
      const res = await getFn(`https://data.sec.gov/api/xbrl/companyfacts/CIK${t.cik}.json`, null, 0, true, stopAt());
      if (res.notFound || res.missing) throw new Error('HTTP 404');
      if (res.notModified) { if (!fsApi.existsSync(filePath)) throw new Error('304 without compact body'); }
      else {
        const raw = validateCompanyfactsBody(res.body);
        const filings = rawFilings(raw);
        const compact = compactSecQuarters(raw, now.toISOString());
        if (String(compact.cik).padStart(10, '0') !== t.cik) throw new Error('companyfacts CIK mismatch');
        const body = JSON.stringify(compact);
        if (!fsApi.existsSync(filePath) || fsApi.readFileSync(filePath, 'utf8') !== body) {
          writeAtomic(filePath, body); bodyChanged = true;
        }
        manifest.entries[t.cik] = { ticker: t.ticker,
          tickers: mappedTickers(t.cik, manifest.entries[t.cik] || {}, t.tickers || [t.ticker], tickers), fetchedAt: compact.fetchedAt,
          lastQuarterPeriod: latestQuarterPeriod(compact), lastQuarterFiled: latestQuarterFiled(compact),
          filedDay: filings.filedDay, filedAccns: filings.filedAccns };
        // Arrived: every pending accession is in the raw body, or a newer filing day is; without accessions (an
        // older manifest) the stored quarter filing day decides as before.
        const waiting = pendingAccns[t.cik] || [];
        const arrived = !pending[t.cik] || (filings.filedDay || '') > pending[t.cik] ||
          (waiting.length ? waiting.every(a => filings.accns.has(a)) : (manifest.entries[t.cik].lastQuarterFiled || '') >= pending[t.cik]);
        if (arrived) { delete pending[t.cik]; delete pendingSince[t.cik]; delete pendingAccns[t.cik]; }
        pulled++;
      }
    } catch (e) {
      errors++; if (e.message === 'HTTP 404') notFound++;
      console.warn(`::warning::SEC board CIK${t.cik} fetch failed: ${e.message}`);
      // Self-audit 14.12.: a backoff that ends past the budget only delays the manifest write; no request starts then.
      if (e.statusCode === 429 && Date.now() + RATE_LIMIT_BACKOFF_MS <= deadline) await sleepFn(RATE_LIMIT_BACKOFF_MS);
    }
  };
  for (const t of todo) {
    if (Date.now() > deadline) { console.warn('::warning::SEC board refresh time budget reached; remaining CIKs retry next run.'); break; }
    while (active.size >= 5) await Promise.race(active);
    if (Date.now() > deadline) { console.warn('::warning::SEC board refresh time budget reached; remaining CIKs retry next run.'); break; }
    const request = fetchOne(t);
    active.add(request);
    request.finally(() => active.delete(request));
    await sleepFn(200);
  }
  await Promise.all(active);
  const changed = bodyChanged || JSON.stringify(manifest) !== before;
  manifest.summary = { pulled, errors, notFound, indexRead, indexErrors, retryDropped, pendingExpired, selected: todo.length, totalKnown: byCik.size };
  if (changed || JSON.stringify(manifest) !== before) writeAtomic(manifestPath, JSON.stringify(manifest));
  if (process.env.GITHUB_OUTPUT) fsApi.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
  console.log(`SEC board quarters: selected=${todo.length} pulled=${pulled} errors=${errors} indexRead=${indexRead} indexErrors=${indexErrors} changed=${changed}`);
}

async function main(dependencies = {}) {
  const fsApi = dependencies.fs || fs;
  const cacheDir = dependencies.cacheDir || CACHE_DIR;
  const manifestPath = dependencies.manifestPath || path.join(cacheDir, '_manifest.json');
  const fetchTickers = dependencies.fetchSecTickers || fetchSecTickers;
  const getFn = dependencies.get || get;
  const sleepFn = dependencies.sleep || sleep;
  const writeAtomic = dependencies.writeFileAtomic || writeFileAtomic;
  const args = parseArgs(dependencies.argv || process.argv);
  if (args.boardTargeted) return refreshBoardQuarters(dependencies, args);
  const manifest = loadManifest(manifestPath, fsApi);
  if (!fsApi.existsSync(cacheDir)) fsApi.mkdirSync(cacheDir, { recursive: true });

  console.log('Fetching SEC ticker list...');
  const tickers = await fetchTickers();
  if (tickers.size === 0) {
    console.error('No SEC tickers loaded — aborting.');
    process.exit(1);
  }
  console.log('  ' + tickers.size + ' US tickers known');

  const today = new Date().toISOString().slice(0, 10);
  const staleCutoff = (() => {
    const d = new Date(); d.setUTCDate(d.getUTCDate() - STALE_DAYS);
    return d.toISOString();
  })();

  let pulled = 0, skipped304 = 0, skippedFresh = 0, notFound = 0, errors = 0, rateLimited = 0, skippedNotFound = 0;
  // BH-005 fix: a break below (429/error abort) used to fall through to a
  // silent exit 0 — manifest.summary carried no trace of the early stop, so
  // e.g. 100 ok + 51 err (33.8%) passed the <50% error-rate gate green.
  // Track the abort explicitly and fail the process on it.
  let aborted = false;
  // audit F-A-2026-06-21: direct Map->array; the old Object.fromEntries(...)/
  // Object.values round-trip silently collapsed duplicate keys and was a no-op
  // rebuild of what [...values()] yields directly.
  const entries = [...tickers.values()];
  // audit F-A-2026-06-21: when --max truncates the run, prioritize the LEAST
  // recently fetched CIKs (oldest fetchedAt first, never-fetched = oldest).
  // The old `.slice(0, max)` took the head of insertion order, so partial runs
  // re-pulled the same prefix forever and the tail of the list was never reached.
  if (Number.isFinite(args.max) && args.max < entries.length) {
    entries.sort((a, b) => {
      const fa = (a.cik && manifest.entries[a.cik] && manifest.entries[a.cik].fetchedAt) || '';
      const fb = (b.cik && manifest.entries[b.cik] && manifest.entries[b.cik].fetchedAt) || '';
      return fa < fb ? -1 : fa > fb ? 1 : 0;
    });
  }
  const todo = entries.slice(0, args.max);

  for (const t of todo) {
    if (!t.cik) continue;
    const filePath = path.join(cacheDir, t.cik + '.json');
    const prior = manifest.entries[t.cik];
    if (prior && prior.fetchedAt && prior.fetchedAt > staleCutoff && fsApi.existsSync(filePath)) {
      skippedFresh++;
      continue;
    }
    // Negativ-Cache: mehrfach hintereinander 404 und die Pause laeuft noch -> gar nicht
    // erst fragen. Die Pause ist absichtlich endlich; nach ihrem Ablauf wird erneut
    // versucht, damit ein Neu-Berichter nicht dauerhaft dunkel bleibt.
    if (istNegativGesperrt(prior, new Date())) {
      skippedNotFound++;
      continue;
    }
    const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${t.cik}.json`;
    try {
      const res = await getFn(url, prior && prior.lastModified);
      if (res.notModified && fsApi.existsSync(filePath)) {
        manifest.entries[t.cik] = Object.assign({}, prior, { fetchedAt: new Date().toISOString() });
        skipped304++;
      } else if (res.notModified) {
        // audit/fix: 304 but the cache body is MISSING on disk (the normal case on a fresh CI runner —
        // the cache dir is git-ignored, only _manifest.json is committed). Stamping a fresh fetchedAt
        // here would mark the CIK "fresh" while its file never gets written -> permanently dark CIK.
        // Drop lastModified (and do NOT refresh fetchedAt) so the next run sends an unconditional GET
        // -> 200 + body. Mirrors the notFound branch below.
        const cleaned = Object.assign({}, prior); delete cleaned.lastModified;
        cleaned.lastError = '304 without cached body — will re-pull full next run';
        manifest.entries[t.cik] = cleaned;
      } else if (res.notFound) {
        // audit/fix: transient 404 must not 90-day-blackout a valid CIK (was fresh fetchedAt on notFound).
        // Mirror the 13F/429 soft-retry pattern: do NOT stamp a fresh fetchedAt, so the stale-gate
        // (~line 145, fetchedAt > staleCutoff) won't suppress the re-fetch — the next run retries soon.
        const straehne = ((prior && prior.notFoundStreak) || 0) + 1;
        manifest.entries[t.cik] = Object.assign({}, prior, {
          ticker: t.ticker, notFound: true, notFoundStreak: straehne,
          lastNotFoundAt: new Date().toISOString(),
          lastError: straehne >= NOTFOUND_STREAK
            ? `HTTP 404 zum ${straehne}. Mal in Folge — pausiert ${NOTFOUND_PAUSE_DAYS} Tage`
            : 'HTTP 404 (not found, will retry next run)',
        });
        notFound++;
      } else {
        // A maintenance/proxy HTML page may arrive with HTTP 200. Validate before
        // replacing the last known-good companyfacts body; the catch below counts
        // the failure and keeps the old cache file untouched/retry-eligible.
        validateCompanyfactsBody(res.body);
        writeAtomic(filePath, res.body);
        const refreshed = Object.assign({}, prior, {
          ticker: t.ticker,
          fetchedAt: new Date().toISOString(),
          lastModified: res.lastModified,
          bytes: Buffer.byteLength(res.body, 'utf8')
        });
        // A successful body supersedes known retry/negative-cache state, but
        // forward-compatible fields owned by newer producers must survive.
        delete refreshed.notFound;
        delete refreshed.notFoundStreak;
        delete refreshed.lastNotFoundAt;
        delete refreshed.lastError;
        manifest.entries[t.cik] = refreshed;
        pulled++;
      }
    } catch (e) {
      // F-006 (audit 2026-06-08): a 429 rate-limit burst used to burn the 50-error
      // abort budget — one burst meant pulled=0 for the whole monthly run. 429s now
      // back off and do NOT count toward the abort gate; fetchedAt is deliberately
      // NOT refreshed so the next run retries the CIK. A separate generous cap
      // still aborts if SEC keeps 429ing the entire run (politeness).
      if (e && e.statusCode === 429) {
        rateLimited++;
        console.warn(`  429 rate-limited on CIK${t.cik} — backing off ${RATE_LIMIT_BACKOFF_MS / 1000}s (${rateLimited} so far)`);
        manifest.entries[t.cik] = Object.assign({}, prior, { lastError: 'HTTP 429 (rate-limited, will retry next run)' });
        await sleepFn(RATE_LIMIT_BACKOFF_MS);
        if (rateLimited > 200) {
          console.error('Persistent 429s (>200) — aborting run, SEC is throttling us.');
          aborted = true;
          break;
        }
        continue;
      }
      errors++;
      // audit/fix: transient non-429 errors (5xx / ECONNRESET / ETIMEDOUT / EAI_AGAIN / TLS /
      // timeout / too-many-redirects) must NOT stamp a fresh fetchedAt. Stamping it let the
      // stale-gate (line 157: fetchedAt > staleCutoff) suppress the re-fetch for the full
      // STALE_DAYS (~90d) window — a momentary network blip would serve stale audited
      // fundamentals for an entire 10-Q cycle. Mirror the deliberately-fixed 429/404 branches:
      // record only lastError and leave prior.fetchedAt intact, so a previously-stale CIK stays
      // retry-eligible next run. (404 and 304 are handled above and never reach this catch.)
      manifest.entries[t.cik] = Object.assign({}, prior, { lastError: e.message });
      if (errors > 50) {
        console.error('Too many errors (>50) — aborting to be polite to SEC.');
        aborted = true;
        break;
      }
    }
    if ((pulled + skipped304) % 100 === 0 && (pulled + skipped304) > 0) {
      console.log(`  progress: pulled=${pulled} 304=${skipped304} fresh=${skippedFresh} 404=${notFound} 404-pausiert=${skippedNotFound} err=${errors}`);
      // F-SM-023 (Tag 189): atomic — every 100-success flush, and final.
      writeAtomic(manifestPath, JSON.stringify(manifest, null, 2));
    }
    await sleepFn(RATE_DELAY_MS);
  }

  manifest.lastRun = today;
  manifest.summary = { pulled, skipped304, skippedFresh, notFound, skippedNotFound, errors, rateLimited, totalKnown: tickers.size, aborted };
  writeAtomic(manifestPath, JSON.stringify(manifest, null, 2));
  console.log('Done. pulled=' + pulled + ' 304=' + skipped304 + ' fresh=' + skippedFresh + ' 404=' + notFound + ' 404-pausiert=' + skippedNotFound + ' err=' + errors + ' 429=' + rateLimited + (aborted ? ' ABORTED' : ''));
  // BH-005 fix: an aborted run must fail the CI step, not exit 0 — the
  // Verify-SEC-Coverage gate only looks at the error *rate*, which an early
  // abort can keep under the 50% threshold (e.g. 100 ok + 51 err = 33.8%).
  if (aborted) process.exit(1);
}

if (require.main === module) {
  // Self-audit 14.12.: the board refresh exits once its manifest is written, so a request the ticker list left open
  // cannot hold the step until it is killed.
  main().then(() => { if (process.argv.includes('--board-targeted')) process.exit(process.exitCode || 0); })
    .catch(e => { console.error(e); process.exit(1); });
}

module.exports = {
  main,
  loadManifest,
  validateManifest,
  istNegativGesperrt,
  validateCompanyfactsBody,
  NOTFOUND_STREAK,
  NOTFOUND_PAUSE_DAYS,
  boardTickers,
  latestQuarterFiled,
  latestQuarterPeriod,
  selectTargetedBoardTickers,
  lagTickersFromReport,
  _get: get,
  _secRateLimit: SEC_RATE_LIMIT,
};
