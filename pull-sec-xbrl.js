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
// A filing that never yields a newer quarter fact (for example a 10-K/A without financial statements) would stay
// pending and be refetched every day; it is dropped after this many days with a warning.
const PENDING_MAX_DAYS = 14;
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
  const args = { max: Infinity, concurrency: 1, board: false, boardTargeted: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--board') { args.board = true; continue; }
    if (argv[i] === '--board-targeted') { args.board = true; args.boardTargeted = true; continue; }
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
async function get(url, ifModifiedSince, _redirectDepth, compressed = false) {
  const depth = _redirectDepth | 0;
  if (depth > 5) throw new Error('too many redirects (>5) for ' + url);
  // The board path also paces redirects, which otherwise bypass the outer 200 ms launch interval.
  if (compressed) {
    const at = Math.max(Date.now(), nextBoardRequestAt);
    nextBoardRequestAt = at + 200;
    if (at > Date.now()) await sleep(at - Date.now());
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
        try { next = new URL(nextUrl, url).href; } catch (e) {
          return reject(new Error('invalid redirect Location ' + JSON.stringify(nextUrl) + ' from ' + url));
        }
        return get(next, ifModifiedSince, depth + 1, compressed).then(resolve).catch(reject);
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
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        let body = Buffer.concat(chunks);
        try {
          const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
          if (compressed && encoding === 'gzip') body = zlib.gunzipSync(body);
          else if (compressed && encoding === 'deflate') body = zlib.inflateSync(body);
        } catch (e) { return reject(new Error('SEC response decompression failed: ' + e.message)); }
        resolve({ body: body.toString('utf8'), lastModified: res.headers['last-modified'] || null });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(); reject(new Error('timeout')); });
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
  let tickers;
  try { tickers = await (dependencies.fetchSecTickers || fetchSecTickers)(); }
  catch (e) { console.warn('::warning::SEC ticker list unavailable: ' + e.message); tickers = new Map(); }
  await sleepFn(200);
  const board = boardTickers(dependencies.boardHistoryDir, fsApi);
  // Codex review 13.12. (P2): several board tickers can share one CIK (Z and ZG). One fetch per CIK, but every
  // board ticker stays mapped, for the SEC fill and for the lag watch.
  const byCik = new Map();
  for (const t of [...tickers.values()].filter(t => t.cik && board.has(t.ticker))) {
    const known = byCik.get(t.cik);
    if (known) { if (!known.tickers.includes(t.ticker)) known.tickers.push(t.ticker); }
    else byCik.set(t.cik, { ...t, tickers: [t.ticker] });
  }
  for (const [cik, prior] of Object.entries(manifest.entries)) {
    const priorTickers = (Array.isArray(prior.tickers) && prior.tickers.length ? prior.tickers : [prior.ticker]).filter(t => t && board.has(t));
    if (priorTickers.length && !byCik.has(cik)) byCik.set(cik, { ticker: priorTickers[0], cik, tickers: priorTickers });
  }
  if (!byCik.size) { console.warn('::warning::SEC board CIK list unavailable; compact cache retained.'); return; }
  const pending = manifest.pendingCiks && typeof manifest.pendingCiks === 'object' ? manifest.pendingCiks : {};
  const retry = new Set(manifest.retryIndexDays || []);
  const indexDays = new Set(retry);
  const start = Date.parse(manifest.lastIndexDay || new Date(Date.parse(today) - 3 * 86400000).toISOString().slice(0, 10));
  for (let t = start - 2 * 86400000; t <= Date.parse(today); t += 86400000)
    indexDays.add(new Date(t).toISOString().slice(0, 10));
  let indexErrors = 0, indexRead = 0;
  const nextRetry = new Set();
  const allIndexDays = [...indexDays].sort();
  const readDays = allIndexDays.length <= 30 ? allIndexDays
    : [...allIndexDays.slice(0, 29), allIndexDays.at(-1)];
  for (const day of allIndexDays) if (!readDays.includes(day)) nextRetry.add(day);
  // Codex review 13.12. (P2): the process budget also holds the index loop (20 timeouts of 30 s already pass the
  // 10-minute step timeout); every day not read waits as a retry instead of losing the manifest write.
  const deadline = (dependencies.startedAt ?? PROCESS_START) + BOARD_REFRESH_BUDGET_MS;
  let budgetHit = false;
  for (const day of readDays) {
    if (budgetHit || Date.now() > deadline) {
      if (!budgetHit) console.warn('::warning::SEC board refresh time budget reached in the index loop; unread days retry next run.');
      budgetHit = true; nextRetry.add(day); continue;
    }
    if (!isIndexDay(day)) continue;
    try {
      // company.*.idx: SEC stopped publishing form.*.idx on 07.12.2026 (403); the company index carries the same rows.
      const res = await getFn(companyIndexUrl(day), null, 0, true);
      if (res.notFound || res.missing) throw new Error('index unavailable');
      if (typeof res.body !== 'string') throw new Error('index body missing');
      if (!isDailyIndexText(res.body)) throw new Error('invalid daily index header');
      for (const row of parseFormIndex(res.body)) {
        if (!['10-Q', '10-Q/A', '10-K', '10-K/A'].includes(row.form) || !byCik.has(row.cik)) continue;
        // Codex review 13.12. (P2): judged by the stored content, not by the fetch day. companyfacts fetched after the
        // filing day can still lack the filing; the filer stays pending until a quarter filed that day is stored
        // (the same rule that clears it below), or until PENDING_MAX_DAYS.
        const prior = manifest.entries[row.cik];
        if ((prior?.lastQuarterFiled || '') < day && (!pending[row.cik] || pending[row.cik] < day)) pending[row.cik] = day;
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
  for (const [cik, day] of Object.entries(pending)) {
    if ((Date.parse(today) - Date.parse(day)) / 86400000 > PENDING_MAX_DAYS) { delete pending[cik]; pendingExpired++; }
  }
  if (pendingExpired) console.warn(`::warning::SEC board refresh: ${pendingExpired} filed CIKs gave no newer quarter within ${PENDING_MAX_DAYS} days and are no longer prioritised.`);
  manifest.pendingCiks = pending;
  const calendarPath = process.env.SEC_EARNINGS_CALENDAR_PATH || path.join(__dirname, 'earnings-calendar.json');
  let calendar = dependencies.calendar;
  if (!calendar) { try { calendar = JSON.parse(fsApi.readFileSync(calendarPath, 'utf8')); } catch { calendar = {}; } }
  let lagTickers = dependencies.lagTickers;
  if (!lagTickers) { try { lagTickers = JSON.parse(fsApi.readFileSync(path.join(__dirname, 'data-health', 'board-quarter-lag.json'), 'utf8')).tickers || []; } catch { lagTickers = []; } }
  const todo = selectTargetedBoardTickers([...byCik.values()], manifest, calendar, lagTickers, today,
    cik => fsApi.existsSync(path.join(cacheDir, cik + '.json')), new Set(Object.keys(pending))).slice(0, args.max);
  let pulled = 0, errors = 0, notFound = 0, bodyChanged = false;
  const active = new Set();
  const fetchOne = async t => {
    const filePath = path.join(cacheDir, t.cik + '.json');
    try {
      const res = await getFn(`https://data.sec.gov/api/xbrl/companyfacts/CIK${t.cik}.json`, null, 0, true);
      if (res.notFound || res.missing) throw new Error('HTTP 404');
      if (res.notModified) { if (!fsApi.existsSync(filePath)) throw new Error('304 without compact body'); }
      else {
        const compact = compactSecQuarters(validateCompanyfactsBody(res.body), now.toISOString());
        if (String(compact.cik).padStart(10, '0') !== t.cik) throw new Error('companyfacts CIK mismatch');
        const body = JSON.stringify(compact);
        if (!fsApi.existsSync(filePath) || fsApi.readFileSync(filePath, 'utf8') !== body) {
          writeAtomic(filePath, body); bodyChanged = true;
        }
        manifest.entries[t.cik] = { ticker: t.ticker, tickers: (t.tickers || [t.ticker]).slice().sort(), fetchedAt: compact.fetchedAt,
          lastQuarterPeriod: latestQuarterPeriod(compact), lastQuarterFiled: latestQuarterFiled(compact) };
        if (!pending[t.cik] || (manifest.entries[t.cik].lastQuarterFiled || '') >= pending[t.cik]) delete pending[t.cik];
        pulled++;
      }
    } catch (e) {
      errors++; if (e.message === 'HTTP 404') notFound++;
      console.warn(`::warning::SEC board CIK${t.cik} fetch failed: ${e.message}`);
      if (e.statusCode === 429) await sleepFn(RATE_LIMIT_BACKOFF_MS);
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
  manifest.summary = { pulled, errors, notFound, indexRead, indexErrors, pendingExpired, selected: todo.length, totalKnown: byCik.size };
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
  const selected = args.board ? boardTickers(dependencies.boardHistoryDir, fsApi) : null;
  if (args.boardTargeted) for (const [cik, prior] of Object.entries(manifest.entries)) {
    if (prior.ticker && selected.has(prior.ticker) && !tickers.has(prior.ticker))
      tickers.set(prior.ticker, { ticker: prior.ticker, cik });
  }
  if (tickers.size === 0) {
    if (args.boardTargeted) {
      console.warn('::warning::SEC board refresh: ticker list unavailable; old companyfacts cache retained.');
      return;
    }
    console.error('No SEC tickers loaded — aborting.');
    process.exit(1);
  }
  console.log('  ' + tickers.size + ' US tickers known');

  const now = dependencies.now || new Date();
  const today = process.env.RUN_DATE_UTC || now.toISOString().slice(0, 10);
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
  const entries = [...tickers.values()].filter(t => !selected || selected.has(t.ticker));
  const calendarPath = process.env.SEC_EARNINGS_CALENDAR_PATH || path.join(__dirname, 'earnings-calendar.json');
  const calendar = dependencies.calendar || (args.board ? (() => {
    for (const candidate of [calendarPath, path.join(__dirname, 'earnings-calendar.json')]) {
      try { return JSON.parse(fsApi.readFileSync(candidate, 'utf8')); } catch { /* Try the committed calendar. */ }
    }
    return {};
  })() : {});
  if (args.boardTargeted) {
    let lagTickers = dependencies.lagTickers;
    if (!lagTickers) {
      try { lagTickers = JSON.parse(fsApi.readFileSync(path.join(__dirname, 'data-health', 'board-quarter-lag.json'), 'utf8')).tickers || []; }
      catch { lagTickers = []; }
    }
    for (const t of entries) {
      const prior = manifest.entries[t.cik];
      if (!prior || prior.lastQuarterPeriod || !fsApi.existsSync(path.join(cacheDir, t.cik + '.json'))) continue;
      try {
        prior.lastQuarterPeriod = latestQuarterPeriod(JSON.parse(fsApi.readFileSync(path.join(cacheDir, t.cik + '.json'), 'utf8')));
        prior.usQuarterFiler = Boolean(prior.lastQuarterPeriod);
      }
      catch { /* A bad cache body will be re-fetched below. */ }
    }
    const todo = selectTargetedBoardTickers(entries, manifest, calendar, lagTickers, today,
      cik => fsApi.existsSync(path.join(cacheDir, cik + '.json'))).slice(0, args.max);
    entries.length = 0;
    entries.push(...todo);
    console.log(`SEC board refresh: ${todo.length} selected (cap ${args.max})`);
  }
  // audit F-A-2026-06-21: when --max truncates the run, prioritize the LEAST
  // recently fetched CIKs (oldest fetchedAt first, never-fetched = oldest).
  // The old `.slice(0, max)` took the head of insertion order, so partial runs
  // re-pulled the same prefix forever and the tail of the list was never reached.
  if (!args.boardTargeted && Number.isFinite(args.max) && args.max < entries.length) {
    entries.sort((a, b) => {
      const fa = (a.cik && manifest.entries[a.cik] && manifest.entries[a.cik].fetchedAt) || '';
      const fb = (b.cik && manifest.entries[b.cik] && manifest.entries[b.cik].fetchedAt) || '';
      return fa < fb ? -1 : fa > fb ? 1 : 0;
    });
  }
  const todo = entries.slice(0, args.max);

  if (args.boardTargeted && todo.length) await sleepFn(200); // include the SEC ticker-list request in the five-per-second ceiling

  for (const t of todo) {
    if (!t.cik) continue;
    const filePath = path.join(cacheDir, t.cik + '.json');
    const prior = manifest.entries[t.cik];
    const recentFetch = prior?.fetchedAt && Date.now() - Date.parse(prior.fetchedAt) < 86400000;
    const quarterDue = prior?.lastQuarterFiled && Date.now() - Date.parse(prior.lastQuarterFiled) >= 80 * 86400000;
    const earningsSinceFetch = calendar[t.ticker]?.date && prior?.fetchedAt &&
      calendar[t.ticker].date > prior.fetchedAt.slice(0, 10) && calendar[t.ticker].date <= today;
    if (!args.boardTargeted && prior && prior.fetchedAt && (args.board
      ? fsApi.existsSync(filePath) && (recentFetch || (!quarterDue && !earningsSinceFetch && prior.fetchedAt > staleCutoff))
      : prior.fetchedAt > staleCutoff && fsApi.existsSync(filePath))) {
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
        const parsed = validateCompanyfactsBody(res.body);
        writeAtomic(filePath, res.body);
        const period = latestQuarterPeriod(parsed);
        const refreshed = Object.assign({}, prior, {
          ticker: t.ticker,
          fetchedAt: new Date().toISOString(),
          lastModified: res.lastModified,
          bytes: Buffer.byteLength(res.body, 'utf8'),
          lastQuarterFiled: latestQuarterFiled(parsed),
          lastQuarterPeriod: period,
          usQuarterFiler: Boolean(period),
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
        if (rateLimited > (args.boardTargeted ? 3 : 200)) {
          console.warn(`::warning::Persistent SEC 429s (>${args.boardTargeted ? 3 : 200}); stopping this refresh.`);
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
      if (errors > 50 && !args.boardTargeted) {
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
    await sleepFn(args.board ? Math.max(200, RATE_DELAY_MS) : RATE_DELAY_MS);
  }

  manifest.lastRun = today;
  manifest.summary = { pulled, skipped304, skippedFresh, notFound, skippedNotFound, errors, rateLimited, totalKnown: tickers.size, aborted };
  writeAtomic(manifestPath, JSON.stringify(manifest, null, 2));
  console.log('Done. pulled=' + pulled + ' 304=' + skipped304 + ' fresh=' + skippedFresh + ' 404=' + notFound + ' 404-pausiert=' + skippedNotFound + ' err=' + errors + ' 429=' + rateLimited + (aborted ? ' ABORTED' : ''));
  // BH-005 fix: an aborted run must fail the CI step, not exit 0 — the
  // Verify-SEC-Coverage gate only looks at the error *rate*, which an early
  // abort can keep under the 50% threshold (e.g. 100 ok + 51 err = 33.8%).
  if (aborted && !args.boardTargeted) process.exit(1);
}

if (require.main === module) {
  main().catch(e => { console.error(e); process.exit(1); });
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
  _get: get,
  _secRateLimit: SEC_RATE_LIMIT,
};
