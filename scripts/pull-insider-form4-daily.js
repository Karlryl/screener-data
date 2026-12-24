#!/usr/bin/env node
/**
 * Workstream A1: SEC EDGAR Form-4 DAILY puller (index-driven, not per-CIK).
 * =========================================================================
 * The per-ticker puller (pull-insider-form4.js) walks the SEC submissions
 * API once PER CIK — O(watchlist) requests/day, far too slow to run daily
 * for a 24k-ticker universe. This script flips the access pattern: it reads
 * SEC's daily form.YYYYMMDD.idx or company.YYYYMMDD.idx (fixed-width text
 * files listing every filing), keeps FormType `4` and `4/A`, and intersects
 * the issuer CIK against the watchlist. That makes the per-day cost a single
 * index fetch (two when fallback is needed) plus one fetch per WATCHLIST HIT
 * — typically a few dozen, not thousands. NEVER iterate per-CIK over the
 * whole universe here.
 *
 *   Daily index URLs:
 *     https://www.sec.gov/Archives/edgar/daily-index/{YYYY}/QTR{n}/form.{YYYYMMDD}.idx
 *     https://www.sec.gov/Archives/edgar/daily-index/{YYYY}/QTR{n}/company.{YYYYMMDD}.idx
 *   Each Form-4 row:
 *     4   {ISSUER COMPANY NAME}   {ISSUER CIK}   {YYYYMMDD}   edgar/data/{cik}/{ACCESSION}.txt
 *   The FileName is the FULL submission .txt (Form-4 XML inline) so
 *   parseForm4Xml works on it directly.
 *
 * Merges into external-data/sec-form4-cache.json (shape shared with
 * pull-insider-form4.js: { updatedAt, userAgent, lookbackDays,
 * lastIndexedDate, indexGaps, byTicker }). Open gaps are retried each run;
 * lastIndexedDate can advance across a recorded gap after the grace period.
 * Transactions deduped by accession+date+
 * code+shares+price+acquiredDisposed+owner; anything older than 180 days is
 * archived to external-data/archive/sec-form4/ and only then removed from the
 * cache, for every ticker, at write time (P280). lastIndexedDate is the
 * resumability cursor (BH-020): targetDates() fills the gap from there to
 * yesterday instead of a fixed DAYS window, so a missed run doesn't
 * permanently drop filings.
 *
 * SEC rules respected: contact User-Agent, gzip Accept-Encoding (the index
 * is large), ≥125ms throttle (≤8 req/s), atomic writes (lib/atomic-write),
 * resumable (cache re-written after every date).
 *
 * Env knobs:
 *   DAYS=5            number of recent trading days to pull (default 5)
 *   DATE=YYYYMMDD     pull a single specific date (overrides DAYS)
 *   SAMPLE_LIMIT=N    cap number of filing .txt fetches (smoke testing)
 *
 * Run:
 *   node scripts/pull-insider-form4-daily.js              # last 5 trading days
 *   DAYS=10 node scripts/pull-insider-form4-daily.js
 *   DATE=20260529 SAMPLE_LIMIT=5 node scripts/pull-insider-form4-daily.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');

const { writeFileAtomic } = require('../lib/atomic-write.js');
// Reuse the (now-extended) Form-4 XML parser — the full submission .txt
// carries the ownership XML inline so parseForm4Xml works on it directly.
// ladeForm4Cache: fail-loud-Leser fuer DIESE Datei — beide Skripte schreiben denselben
// Cache, also gilt dieselbe Erstanlage-Regel (F-CGPT-029, s. Kommentar dort).
const { parseForm4Xml, ladeForm4Cache } = require('./pull-insider-form4.js');
// P280: archive before prune, cap for every ticker, compact rows (see the lib header).
const { archiveThenCap, serializeCache, snapshotRows } = require('../lib/form4-cache-archive.js');

// ─── Config ─────────────────────────────────────────────────────────────
const ROOT = path.join(__dirname, '..');
const WATCHLIST_PATH = path.join(ROOT, 'watchlist.json');
const EXTERNAL_DIR = path.join(ROOT, 'external-data');
const TICKER_CIK_MAP_PATH = path.join(EXTERNAL_DIR, 'sec-ticker-cik-map.json');
const FORM4_CACHE_PATH = path.join(EXTERNAL_DIR, 'sec-form4-cache.json');
const FORM4_ARCHIVE_DIR = path.join(EXTERNAL_DIR, 'archive', 'sec-form4');
const EDGAR_HOLIDAYS = require('../configs/edgar-holidays.json');

const USER_AGENT = require('../lib/sec-user-agent').secUserAgent();
const SEC_RATE_LIMIT = require('../lib/sec-rate-limit.js');
const { RATE_DELAY_MS, RATE_LIMIT_BACKOFF_MS } = SEC_RATE_LIMIT;
// audit/fix: 429 IP-block backoff. On HTTP 429/503 SEC wants the client to slow
// WAY down; the normal 125 ms cadence keeps tripping the 10/s/IP limit and risks
// a ~10-min IP block. Wait 30 s and retry WITHOUT counting it as an error.
const FORM4_LOOKBACK_DAYS = 180;    // drop txns older than this at merge time
// audit/fix BH-020: hard cap on how many trading days a single run will
// catch up when resuming after a gap (CI outage, missed runs). Bounds the
// number of daily-index fetches in one run; days beyond the cap stay
// unindexed and are logged loudly instead of silently, forever, dropped.
const MAX_CATCHUP_DAYS = 60;

const DAILY_INDEX_URL = (y, q, ymd, source = 'form') =>
  `https://www.sec.gov/Archives/edgar/daily-index/${y}/QTR${q}/${source}.${ymd}.idx`;
const DAILY_INDEX_ROOT_URL = 'https://www.sec.gov/Archives/edgar/daily-index/';
const SUBMISSION_TXT_URL = (cik, accDotted) =>
  `https://www.sec.gov/Archives/edgar/data/${cik}/${accDotted}.txt`;

const DAYS = process.env.DAYS ? Math.max(1, parseInt(process.env.DAYS, 10)) : 5;
const SINGLE_DATE = Object.prototype.hasOwnProperty.call(process.env, 'DATE')
  ? String(process.env.DATE).trim()
  : null;
const SAMPLE_LIMIT = process.env.SAMPLE_LIMIT
  ? Math.max(1, parseInt(process.env.SAMPLE_LIMIT, 10))
  : null;

// ─── Tiny utils ─────────────────────────────────────────────────────────
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function readJsonSafe(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) { return null; }
}

function ensureDir(p) { if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true }); }

// HTTP GET with gzip/deflate support (the daily index is large), redirect
// cap, and 404→{notFound} (mirrors pull-insider-form4.js's httpGet but adds
// Accept-Encoding so the index download stays small).
function httpGet(url, _depth) {
  const depth = _depth | 0;
  if (depth > 5) return Promise.reject(new Error('too many redirects (>5) for ' + url));
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': '*/*',
        'Accept-Encoding': 'gzip, deflate'
      }
    }, res => {
      if (res.statusCode === 301 || res.statusCode === 302) {
        res.resume();
        const nextUrl = res.headers.location;
        if (!nextUrl) return reject(new Error('redirect w/o Location: ' + url));
        return httpGet(nextUrl, depth + 1).then(resolve).catch(reject);
      }
      if (res.statusCode === 404) return resolve({ notFound: true });
      // audit/fix: carry the status code on the error (429 IP-block / 403 silent exit-0).
      // Previously every non-200/404 collapsed into a status-less Error, so the
      // per-item loop could not detect a 429 to back off (kept hammering SEC at
      // normal cadence → ~10-min IP block) nor a systemic 403 outage.
      if (res.statusCode === 403) {
        const err = new Error('HTTP 403 (rate-limited or bad UA): ' + url);
        err.statusCode = 403;
        return reject(err);
      }
      if (res.statusCode !== 200) {
        const err = new Error('HTTP ' + res.statusCode + ' for ' + url);
        err.statusCode = res.statusCode;
        return reject(err);
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        const enc = (res.headers['content-encoding'] || '').toLowerCase();
        try {
          if (enc === 'gzip') buf = zlib.gunzipSync(buf);
          else if (enc === 'deflate') buf = zlib.inflateSync(buf);
        } catch (e) { return reject(new Error('gunzip failed for ' + url + ': ' + e.message)); }
        resolve({ body: buf.toString('utf8') });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(60000, () => { req.destroy(); reject(new Error('timeout: ' + url)); });
  });
}

// ─── Date helpers ───────────────────────────────────────────────────────
function ymd(d) {
  return d.getUTCFullYear().toString() +
    String(d.getUTCMonth() + 1).padStart(2, '0') +
    String(d.getUTCDate()).padStart(2, '0');
}
function quarterOf(month1to12) { return Math.floor((month1to12 - 1) / 3) + 1; }
function parseYmd(s) {
  // YYYYMMDD → UTC Date
  const y = parseInt(s.slice(0, 4), 10);
  const m = parseInt(s.slice(4, 6), 10);
  const d = parseInt(s.slice(6, 8), 10);
  return new Date(Date.UTC(y, m - 1, d));
}
function assertCanonicalYmd(value, label) {
  const parsed = typeof value === 'string' && /^[0-9]{8}$/.test(value)
    ? parseYmd(value)
    : null;
  if (!parsed || !Number.isFinite(parsed.getTime()) || ymd(parsed) !== value) {
    throw new Error(label + ' must be a real YYYYMMDD calendar date, got: ' +
      JSON.stringify(value));
  }
  return value;
}
function isWeekend(d) { const wd = d.getUTCDay(); return wd === 0 || wd === 6; }
const warnedEdgarCalendarYears = new Set();
function isEdgarHoliday(date) {
  // Only explicitly sourced years are known; all other years retain the old behavior.
  const year = date.slice(0, 4);
  if (!Object.hasOwn(EDGAR_HOLIDAYS.years, year) && !warnedEdgarCalendarYears.has(year)) {
    console.warn('::warning::EDGAR holiday calendar missing year ' + year +
      ' in configs/edgar-holidays.json; using existing weekday/HTTP handling. Update from the official SEC calendar.');
    warnedEdgarCalendarYears.add(year);
  }
  return EDGAR_HOLIDAYS.years[year]?.includes(date) === true;
}
// audit/fix BH-020: string-compare is safe for zero-padded YYYYMMDD.
function maxYmd(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return a > b ? a : b;
}

// ─── Cursor-Ehrlichkeit (F-CGPT-030, P0-Haertung 09.08.2026) ────────────
// Der Cursor rueckte vor, SOBALD der Index-Abruf zurueckkam — auch bei 404, auch bevor
// irgendetwas verarbeitet war. Live nachgestellt (echtes main(), Index 404 fuer den
// Werktag 05.08.): lastIndexedDate=20260805, Log "no daily index (holiday/weekend/
// not-yet-posted)", Exit 0. Der naechste Lauf startet HINTER dem Tag — die Form 4s
// dieses Tages sind dauerhaft weg, weil dieses Skript nur ab dem Cursor nachlaedt.
//
// targetDates() liefert ausschliesslich Werktage. Bekannte EDGAR-Feiertage sind
// sofort erledigt. Ein sonst fehlender Tag bleibt waehrend der Karenz offen;
// danach rueckt der Cursor nur mit einem persistierten, erneut geprueften Gap vor.
const INDEX_KARENZ_TAGE = 3;
const GAP_FINAL_DAYS = 10; // Calendar days from firstSeen; then alert once and retain the record.
// A final gap is still retried, but only once per FINAL_GAP_RETRY_DAYS (from lastAttemptAt,
// else firstSeen), so a day SEC publishes late is recovered without a daily request storm.
const FINAL_GAP_RETRY_DAYS = 7;
function annotateStaleIndex403(date, error) {
  if (error?.statusCode === 403 && Date.now() - parseYmd(date).getTime() > INDEX_KARENZ_TAGE * 86400000) {
    console.warn('::warning::[' + date + '] EDGAR index HTTP 403 older than ' +
      INDEX_KARENZ_TAGE + ' days; recording a retryable gap and advancing the cursor.');
  }
}
function indexNachreichbar(dateYmd, jetzt = Date.now(), karenzTage = INDEX_KARENZ_TAGE) {
  return (jetzt - parseYmd(dateYmd).getTime()) < karenzTage * 86400000;
}

// Since 07.12.2026 SEC has posted company.idx for days without form.idx; a
// missing form object returns 403. Read the quarter listing once per run and
// quarter to recognize either source. Null means the listing was unavailable.
//
// One directory read. Only a body carrying SEC's own title for exactly this folder counts
// as a listing (title format checked on archived copies of daily-index/, 2025/, 2025/QTR1/);
// an error/challenge page with status 200 must not make every recent day "unpublished".
async function readListing(dir, date) {
  let res = null, status = null;
  try { res = await httpGet(DAILY_INDEX_ROOT_URL + dir); }
  catch (e) { status = e.statusCode ?? null; console.warn('[' + date + '] daily-index listing /' + dir + ' unavailable (' + e.message + ')'); }
  await sleep(RATE_DELAY_MS);
  if (res && res.notFound) {
    status = 404;
    console.warn('[' + date + '] daily-index listing /' + dir + ' unavailable (HTTP 404)');
    return { body: null, status };
  }
  if (res && !String(res.body).includes('<title>Directory listing of daily-index/' + dir + '</title>')) {
    console.warn('[' + date + '] daily-index listing /' + dir + ' is not a valid directory listing — ignored');
    return { body: null, status: 200 };
  }
  return { body: res ? res.body : null, status };
}

// Per quarter: the listing body, false when the quarter folder does not exist yet,
// or null when its availability is unknown (source requests still run).
const quarterListings = new Map(); // 'YYYY-Qn' -> body | false | null
async function indexListed(y, q, date) {
  const key = y + '-Q' + q;
  if (!quarterListings.has(key)) {
    let state = null;
    const qtr = await readListing(y + '/QTR' + q + '/', date);
    if (qtr.body != null) state = qtr.body;
    else if (qtr.status === 403 || qtr.status === 404) {
      // Quarter folder missing? Ask the parent; in Q1 the year folder may be missing too.
      const parents = [[y + '/', 'QTR' + q + '/']];
      if (q === 1) parents.push(['', y + '/']);
      for (const [dir, entry] of parents) {
        const p = await readListing(dir, date);
        if (p.body != null) {
          if (!p.body.includes('href="' + entry + '"')) {
            state = false;
            console.warn('[' + date + '] daily-index/' + dir + ' has no ' + entry +
              ' yet — nothing of ' + key + ' is published');
          }
          break;
        }
        if (p.status !== 403 && p.status !== 404) break;
      }
    }
    quarterListings.set(key, state);
  }
  const state = quarterListings.get(key);
  if (state === false) return false;
  return state == null ? null : {
    form: state.includes('href="form.' + date + '.idx"'),
    company: state.includes('href="company.' + date + '.idx"')
  };
}

// Darf der "bis hier ist alles indiziert"-Cursor auf `date` gesetzt werden?
// EINE Regel, zwei Aufrufer (404-Zweig und Ende der Tagesverarbeitung).
function cursorDarfVor({ contiguous, notFound, date, jetzt, tagesFehler = 0, tagVollstaendig = true }) {
  if (!contiguous) return false;                       // eine fruehere Luecke im Lauf blockt alles danach
  if (notFound) return !indexNachreichbar(date, jetzt); // nur der endgueltig fehlende Index zaehlt als erledigt
  return tagesFehler === 0 && tagVollstaendig;          // sonst: nur ein WIRKLICH abgearbeiteter Tag
}

// Build the list of target YYYYMMDD strings. The index is posted ~22:00 ET,
// so "today" is usually not yet available — start from yesterday and walk
// back N *trading* days (skipping weekends; SEC posts no index then).
//
// audit/fix BH-020: N used to be the fixed DAYS env knob (default 5) with no
// memory of what was actually indexed last run — a CI/SEC outage lasting
// longer than DAYS trading days let filings fall permanently out of the
// cache, unnoticed. If `lastIndexedDate` (persisted in the cache by main())
// is given, target from the day AFTER it through yesterday instead, capped
// at MAX_CATCHUP_DAYS with a loud warning for anything beyond the cap. With
// no cursor (first run / fresh cache) we fall back to the old fixed-DAYS
// behaviour.
// Keep holidays in this progress plan: even a holiday-only run must advance the
// cursor. main() completes known holidays without requesting their daily indexes.
function targetDates(lastIndexedDate) {
  if (lastIndexedDate !== null && lastIndexedDate !== undefined) {
    assertCanonicalYmd(lastIndexedDate, 'lastIndexedDate');
  }
  if (SINGLE_DATE !== null) {
    assertCanonicalYmd(SINGLE_DATE, 'DATE');
    return [SINGLE_DATE];
  }
  const yesterday = new Date();
  yesterday.setUTCHours(0, 0, 0, 0);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);

  let wanted = DAYS;
  let cappedFromCursor = false;
  if (lastIndexedDate !== null && lastIndexedDate !== undefined) {
    const since = parseYmd(lastIndexedDate);
    let gapDays = 0;
    const probe = new Date(yesterday);
    let guard2 = 0;
    while (probe.getTime() > since.getTime() && guard2 < (MAX_CATCHUP_DAYS + 30) * 3) {
      guard2++;
      if (!isWeekend(probe)) gapDays++;
      probe.setUTCDate(probe.getUTCDate() - 1);
    }
    if (gapDays > MAX_CATCHUP_DAYS) {
      console.warn('[coverage-gap] last indexed date ' + lastIndexedDate + ' is ' +
        gapDays + ' trading day(s) behind — capping catch-up to ' + MAX_CATCHUP_DAYS +
        ' day(s); remaining days follow in later runs.');
      wanted = MAX_CATCHUP_DAYS;
      cappedFromCursor = true;
    } else {
      wanted = gapDays; // may be 0 (already caught up, e.g. re-run same day)
    }
  }

  if (cappedFromCursor) {
    // Take the oldest pending dates. Taking the latest 60 would skip earlier
    // filings permanently as soon as the cursor advances past them.
    const out = [];
    const cursor = parseYmd(lastIndexedDate);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    while (out.length < wanted && cursor <= yesterday) {
      if (!isWeekend(cursor)) out.push(ymd(cursor));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return out.reverse();
  }

  const out = [];
  const cursor = new Date(yesterday);
  let guard = 0;
  while (out.length < wanted && guard < wanted * 3 + 14) {
    guard++;
    if (!isWeekend(cursor)) out.push(ymd(cursor));
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return out;
}

// ─── Watchlist + ticker↔CIK maps ────────────────────────────────────────
// Build, from the SEC ticker→CIK map intersected with the watchlist:
//   - watchlistCiks: Set of UNPADDED int CIKs that are on the watchlist
//   - cikToTicker:   unpadded-int CIK → watchlist ticker symbol
// The daily index lists issuer CIKs UNPADDED, so we strip leading zeros to
// compare against the 10-digit-padded map CIKs.
function buildMaps() {
  const watchlist = readJsonSafe(WATCHLIST_PATH);
  if (!watchlist || !Array.isArray(watchlist.stocks)) {
    throw new Error('watchlist.json missing or malformed (.stocks[] required)');
  }
  const map = readJsonSafe(TICKER_CIK_MAP_PATH);
  if (!map || !map.byTicker) {
    throw new Error('sec-ticker-cik-map.json missing or malformed (.byTicker required)');
  }
  const byTicker = map.byTicker;

  // Watchlist tickers that have a known SEC CIK (i.e. US-listed bare symbols).
  const watchlistTickers = new Set();
  for (const s of watchlist.stocks) {
    const t = (s.ticker || s.yahoo_symbol || '').toUpperCase().trim();
    if (t && byTicker[t]) watchlistTickers.add(t);
  }

  const watchlistCiks = new Set();
  const cikToTicker = new Map();
  for (const ticker of watchlistTickers) {
    const cikPadded = byTicker[ticker].cik;
    const cikInt = parseInt(cikPadded, 10);
    if (!Number.isFinite(cikInt)) continue;
    watchlistCiks.add(cikInt);
    // First ticker wins if two map to the same CIK (rare share-class case);
    // the daily index resolves the issuer, not the share class, so either
    // symbol is acceptable for keying.
    if (!cikToTicker.has(cikInt)) cikToTicker.set(cikInt, ticker);
  }
  return { watchlistCiks, cikToTicker, watchlistTickers, byTicker };
}

// ─── Daily-index parsing ────────────────────────────────────────────────
// Rows are fixed-width-ish but the company name contains spaces, so we
// anchor on the stable trailing fields: FileName (last token, matches
// edgar/data/...), DateFiled (8 digits before it), CIK (digits before that).
// FormType is the first token. Returns [{cik:int, dateFiled, fileName,
// accession}].
function parseDailyForm4Rows(text) {
  const rows = [];
  const lines = text.split(/\r?\n/);
  // audit F-A-2026-06-21: prevents silent loss of Form 4/A amendments that the
  // quarterly backfill keeps (daily-vs-history cache divergence). Accept the
  // optional '/A' amendment suffix in both the fast-path prefilter and regex.
  // audit F-A-2026-06-22: keep the '/A' amendment optional but NON-capturing — a
  // capturing (\/A)? shifted m[1..4], making cik read the amendment group (NaN).
  // audit/fix BH-024 (2026-07-19): now capturing '/A' AGAIN, deliberately —
  // callers need to tell an amendment apart from an original to purge-and-
  // replace instead of additively merging (see isAmendment below) — every
  // following group index is bumped by one (m[2]=cik, m[3]=date, m[4]=
  // fileName, m[5]=accession).
  const re = /^(4(?:\/A)?)\s+.+?\s+(\d+)\s+(\d{8})\s+(edgar\/data\/\d+\/([0-9-]+)\.txt)\s*$/;
  const dataRows = assertDataRowsComplete(lines, 'form.idx');
  let listed = 0; // Form 4 / 4/A lines: Form Type is the first token, at any column; parsed or not
  for (const line of lines) {
    if (/^\s*4(?:\/A)?\s/.test(line)) listed++;
    if (line.charAt(0) !== '4') continue;       // FormType column starts with '4' (covers '4' and '4/A')
    const m = re.exec(line);
    if (!m) continue;
    rows.push({
      cik: parseInt(m[2], 10),
      dateFiled: m[3],
      fileName: m[4],
      accession: m[5],                          // dotted, e.g. 0001105965-26-000001
      // audit/fix BH-024: needed to treat a 4/A as a correction (replace) of
      // the original filing's txns rather than an additive new filing — the
      // amendment carries its OWN accession, so accession-keyed dedup alone
      // never recognises it as the same underlying report.
      isAmendment: m[1] === '4/A'
    });
  }
  assertForm4RowsParsed(listed, rows.length, 0, 'form.idx', dataRows);
  return rows;
}

// Layout-free witness of a Form 4 / 4/A line in company.idx (review round 1 of PR #210): Form Type is the token right
// before CIK, Date Filed and File Name. It ignores columns and the date format, so a shifted column still counts.
const COMPANY_IDX_FORM4_WITNESS = /(?:^|\s)4(?:\/A)?\s+\d+\s+\S+\s+edgar\/data\/\d+\/[0-9-]+\.txt\s*$/;
const INDEX_ROW_TAIL = /\s(\d+)\s+\d{8}\s+edgar\/data\/\d+\/[0-9-]+\.txt\s*$/;
const INDEX_ROWS_NEED_FORM4 = 500; // the smallest of the 14 days below has 3,413 rows, 1,018 of them Form 4

/**
 * Every row below the dashed line must end in CIK, Date Filed (eight digits) and File Name, with the CIK in the
 * column most rows use, whatever its form type. A damaged row cannot tell its form type reliably, so looking for a
 * 4 in it kept missing cases (review rounds 2 to 4 of PR #210); now one damaged row, an index without any row, or a full
 * index without a single Form 4 makes the day invalid and it is read again. Measured on 22.12.2026 on the 14 index days
 * 01.12. to 18.12.2026: all 119,500 rows of both formats pass.
 * @param {string[]} lines Lines of the index file; without a dashed line there is nothing to check here.
 * @param {string} source Index name for the message.
 * @returns {number} Number of data rows (0 without a dashed line).
 */
function assertDataRowsComplete(lines, source) {
  const dash = lines.findIndex(line => /^-+\s*$/.test(line)); // same pattern as the header check in parseIndexRows
  if (dash < 0) return 0;
  const data = lines.slice(dash + 1).filter(line => line.trim());
  if (data.length === 0) throw new Error('invalid ' + source + ' rows: no data rows at all');
  const cikColumn = line => { const m = INDEX_ROW_TAIL.exec(line); return m ? m.index + 1 : -1; };
  const columns = data.map(cikColumn);
  const count = new Map();
  for (const at of columns) if (at >= 0) count.set(at, (count.get(at) || 0) + 1);
  const expected = [...count].sort((a, b) => b[1] - a[1])[0]?.[0]; // the column most rows use
  const damaged = columns.filter(at => at < 0 || at !== expected).length;
  if (damaged > 0) {
    throw new Error('invalid ' + source + ' rows: ' + damaged + ' of ' + data.length +
      ' rows do not end in CIK, date and path at the usual column (row format changed or file damaged?)');
  }
  return data.length;
}

/**
 * M3 sweep 19.12.2026: a changed SEC row format with the same header made both parsers return [] without
 * error, so the day counted as indexed and the cursor moved past its filings. Every listed Form 4 line must
 * parse (or be a deliberate skip): one unparsed line makes the index invalid, and so does a day whose listed
 * lines were all skipped (review round 2: every CIK/path pair disagreeing is a format change, not a quiet day).
 * The caller then keeps the cursor and names the day in a warning (recent day; the run fails when nothing else could be fetched) or opens a retryable gap that alarms when it turns final (older day).
 * @param {number} listed Form 4 / 4/A lines found by the witness or the column, parsed or not.
 * @param {number} parsed Rows the parser accepted.
 * @param {number} skipped Lines left out on purpose (company.idx: CIK column and file path disagree).
 * @param {string} source Index name for the message.
 * @param {number} dataRows Data rows of the index (0 = unknown).
 * @returns {void}
 */
function assertForm4RowsParsed(listed, parsed, skipped, source, dataRows) {
  if (listed === 0 && dataRows > INDEX_ROWS_NEED_FORM4) {
    throw new Error('invalid ' + source + ' rows: ' + dataRows + ' rows, but no Form 4 line (file cut off or form type written differently?)');
  }
  const unparsed = listed - parsed - skipped;
  if (unparsed > 0) {
    throw new Error('invalid ' + source + ' rows: ' + listed + ' Form 4 lines listed, ' + parsed + ' parsed, '
      + unparsed + ' not parsed (row format changed?)');
  }
  if (listed > 0 && parsed === 0) {
    throw new Error('invalid ' + source + ' rows: ' + listed + ' Form 4 lines listed, 0 parsed, ' + skipped
      + ' skipped (CIK and file path disagree on every line)');
  }
}

function wrappedIndexHeader(lines, firstLine) {
  const at = lines.findIndex((line, i) => firstLine.test(line) &&
    /^\s+Date Filed\s+File Name\s*$/.test(lines[i + 1] || '') &&
    /^-+\s*$/.test(lines[i + 2] || ''));
  return at < 0 ? null : lines[at];
}

function parseDailyCompanyForm4Rows(text) {
  const lines = text.split(/\r?\n/);
  const header = wrappedIndexHeader(lines, /^Company Name\s+Form Type\s+CIK\s*$/);
  if (!header || !lines.some(line => /^Description:\s+Daily Index of EDGAR Dissemination Feed by Company Name\s*$/.test(line))) {
    throw new Error('invalid company.idx header');
  }
  const formAt = header.indexOf('Form Type');
  const cikAt = header.indexOf('CIK', formAt + 1);
  const dataRows = assertDataRowsComplete(lines, 'company.idx');
  const rows = [];
  let listed = 0; // Form 4 / 4/A lines, found by a layout-free witness or by the header's column; parsed or not
  let skipped = 0; // CIK column and file path disagree: left out on purpose, as before
  for (const line of lines) {
    const byColumn = line.length > formAt && ['4', '4/A'].includes(line.slice(formAt, cikAt).trim());
    if (byColumn || COMPANY_IDX_FORM4_WITNESS.test(line)) listed++;
    if (!byColumn) continue;
    const form = line.slice(formAt, cikAt).trim();
    // The second SEC header line starts at column 6, while data dates follow
    // the CIK. Anchor the three trailing data fields rather than their columns.
    const match = /^\s*(\d+)\s+(\d{8})\s+(edgar\/data\/(\d+)\/([0-9-]+)\.txt)\s*$/.exec(line.slice(cikAt));
    if (!match) continue;
    if (Number(match[1]) !== Number(match[4])) {
      // Left out on purpose (the filer cannot be told), but never silently (review round 3).
      console.warn('::warning::company.idx Form 4 row skipped: CIK column ' + match[1] + ' and path CIK ' + match[4] + ' disagree (' + match[3] + ')');
      skipped++; continue;
    }
    rows.push({ cik: Number(match[1]), dateFiled: match[2], fileName: match[3], accession: match[5],
      isAmendment: form === '4/A' });
  }
  assertForm4RowsParsed(listed, rows.length, skipped, 'company.idx', dataRows);
  return rows;
}

function parseIndexRows(body, source) {
  if (source === 'company') return parseDailyCompanyForm4Rows(body);
  if (!wrappedIndexHeader(body.split(/\r?\n/), /^Form Type\s+Company Name\s+CIK\s*$/)) {
    throw new Error('invalid form.idx header');
  }
  return parseDailyForm4Rows(body);
}

// ─── Merge / dedupe ─────────────────────────────────────────────────────
// audit/fix BH-025: accession+date+code+shares alone collides two REAL
// distinct lots of the same accession/date/code/share-count but different
// price or owner (e.g. a stock split into 100@$10 + 100@$12 same day) — the
// second is silently dropped as a "duplicate". Widen the identity key with
// price, acquired/disposed and the reporting person so legitimate multi-lot
// rows stop colliding.
function txnKey(t) {
  return [t.accessionNumber, t.transactionDate, t.transactionCode, t.transactionShares,
    t.transactionPricePerShare, t.acquiredDisposed, t.reportingPersonName || ''].join('|');
}
function withinLookback(dateStr, lookbackDays) {
  if (!dateStr) return false;
  const t = Date.parse(dateStr);
  if (!Number.isFinite(t)) return false;
  return (Date.now() - t) <= lookbackDays * 86400000;
}

// audit/fix BH-024: a 4/A carries its own accession number, so plain
// accession-keyed dedup (txnKey) never recognises it as a correction of the
// original filing — original and amendment txns would just coexist. Drop
// the prior cached txns for the SAME reporting period before the amendment's
// fresh txns are merged in below.
// ponytail: scoped by ticker+periodOfReport, not per-owner — good enough for
// the overwhelming single-owner-per-filing case; a joint-filing amendment
// could in theory also purge an untouched co-filer's txns for that period.
// Upgrade to period+owner if that surfaces in practice.
// Gap retries process days out of filing order, so the purge only removes rows
// filed on or before the amendment: a newer 4/A already in the cache survives an
// older 4/A that is caught up later. Rows without a filingDate count as older.
function purgeAmendedPeriod(entry, periodOfReport, filingDate) {
  if (!entry || !Array.isArray(entry.transactions) || !periodOfReport) return 0;
  const before = entry.transactions.length;
  entry.transactions = entry.transactions.filter(t => t.periodOfReport !== periodOfReport ||
    (typeof filingDate === 'string' && typeof t.filingDate === 'string' && t.filingDate > filingDate));
  return before - entry.transactions.length;
}

// True when the cache already holds a 4/A for the same period that supersedes this
// filing: one filed later (for a 4/A) or on the same day or later (for an original).
// Same ticker+period scope as purgeAmendedPeriod, so an out-of-order catch-up ends
// with the same rows an in-order run would have produced.
function supersededByAmendment(entry, periodOfReport, filingDate, accession, isAmendment) {
  if (!entry || !Array.isArray(entry.transactions) || !periodOfReport) return false;
  return entry.transactions.some(t => t.isAmendment === true && t.periodOfReport === periodOfReport &&
    t.accessionNumber !== accession && typeof t.filingDate === 'string' &&
    (isAmendment ? t.filingDate > filingDate : t.filingDate >= filingDate));
}

// Merge a batch of new txns into byTicker[ticker], dedupe by txnKey. Returns count
// actually added. P280: NO pruning here any more. The 180d window is applied in
// writeCache for EVERY ticker, after the leaving rows are archived (G24); a late
// filing with an old transaction date is therefore archived instead of discarded.
function mergeTransactions(byTicker, ticker, cikPadded, name, newTxns) {
  let entry = byTicker[ticker];
  if (!entry || typeof entry !== 'object') {
    entry = { ticker, cik: cikPadded, name: name || '', fetchedAt: null, transactions: [] };
    byTicker[ticker] = entry;
  }
  if (!Array.isArray(entry.transactions)) entry.transactions = [];

  const seen = new Set(entry.transactions.map(txnKey));
  let added = 0;
  for (const t of newTxns) {
    const k = txnKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    entry.transactions.push(t);
    added++;
  }
  entry.cik = cikPadded;
  if (name && !entry.name) entry.name = name;
  entry.fetchedAt = new Date().toISOString();
  return added;
}

// audit/fix BH-026: pure predicate for the bottom-of-main total-failure gate
// — unit-testable without mocking the SEC network calls.
function _isTotalFailure(fetched, errors, parseErrors, indexedDays = 0, openGapErrors = 0) {
  return fetched === 0 && (errors > 0 || parseErrors > 0 || (openGapErrors > 0 && indexedDays === 0));
}

// audit/fix BH-021: pick the cache merge key from the FILING's own
// issuerTradingSymbol (all txns in one filing share it — issuer-level
// field), falling back to the watchlist ticker only when the filing omits
// it. Pulled out as a pure function so the "first-wins CIK collision"
// regression is unit-testable.
function resolveMergeTicker(parsedTxns, fallbackTicker) {
  const filedSymbol = (parsedTxns[0] && parsedTxns[0].issuerTradingSymbol)
    ? String(parsedTxns[0].issuerTradingSymbol).toUpperCase().trim() : '';
  return filedSymbol || fallbackTicker;
}

// KOMPAKT statt eingerueckt (28.08.2026): die Datei ist mit 58,3 MB die GROESSTE
// getrackte Datei im ganzen Repo und waechst zuletzt ~1 MB pro Tag — bei dem Tempo
// reisst sie im Oktober die 100-MB-Grenze von GitHub. `JSON.stringify(x, null, 2)`
// kostete allein an Einrueckung 21,5 MB: 58.269.916 -> 36.739.725 Bytes (-36,9 %),
// gemessen am echten Stand von origin/main, Round-Trip byte-identisch. Kein Datensatz
// faellt weg, keine Aufbewahrungsfrist aendert sich — das 180-Tage-Fenster (siehe
// FORM4_LOOKBACK_DAYS, mergeTransactions) bleibt unangetastet. Dieselbe Bauform wie
// external-data/sec-annual-bulk.jsonl und die NDJSON-Archive aus archive-old-snapshots.js:
// Massendaten werden hier kompakt geschrieben, nicht menschenlesbar eingerueckt.
// KEIN Ersatz fuer die eigentliche Frage (gehoert die Datei ueberhaupt nach git?) —
// das ist eine Karl-Entscheidung und liegt im Vault (Knowledge/Trading/growth-screener,
// Entscheidungsseite vom 28.08.2026), NICHT in diesem Repo.
// P280: rows of the last persisted cache state; writeCache archives every row that
// left the cache since then. Set in main() right after the cache is loaded.
let cacheBaseline = new Map();
function writeCache(byTicker, lastIndexedDate, indexGaps = []) {
  // Archive first, verify the restore, only then cap (throws -> cache not written).
  const arch = archiveThenCap({ byTicker, baseline: cacheBaseline, archiveDir: FORM4_ARCHIVE_DIR,
    lookbackDays: FORM4_LOOKBACK_DAYS, now: Date.now() });
  if (arch.expired || arch.dropped) {
    console.log('[archive] expired=' + arch.expired + ' dropped=' + arch.dropped +
      ' appended=' + arch.appended + ' -> ' + arch.file);
  }
  writeFileAtomic(FORM4_CACHE_PATH, serializeCache({
    updatedAt: new Date().toISOString(),
    userAgentSource: 'process.env.SEC_CONTACT',
    lookbackDays: FORM4_LOOKBACK_DAYS,
    // audit/fix BH-020: persisted so the NEXT run's targetDates() knows where
    // it left off instead of always looking back a fixed DAYS window.
    lastIndexedDate: lastIndexedDate || null,
    indexGaps,
    byTicker
  }));
  cacheBaseline = arch.baseline;
}

async function getIndexResponse(url, date, source) {
  let res;
  try { res = await httpGet(url); }
  catch (error) {
    await sleep(RATE_DELAY_MS);
    if (error?.statusCode !== 429 && error?.statusCode !== 503) return { error };
    console.warn('[' + date + '] ' + source + ' index rate-limited (HTTP ' + error.statusCode +
      ') — backing off ' + (RATE_LIMIT_BACKOFF_MS / 1000) + 's and retrying');
    await sleep(RATE_LIMIT_BACKOFF_MS);
    try { res = await httpGet(url); }
    catch (retryError) {
      await sleep(RATE_DELAY_MS);
      return { error: retryError };
    }
  }
  await sleep(RATE_DELAY_MS);
  return { res };
}

async function fetchDailyIndex(date) {
  const d = parseYmd(date);
  const y = d.getUTCFullYear(), q = quarterOf(d.getUTCMonth() + 1);
  const listed = await indexListed(y, q, date);
  if (listed === false || (listed && !listed.form && !listed.company)) {
    return { missing: true, unlisted: true, lastStatus: 'not listed', lastSource: 'none' };
  }
  const sources = listed && !listed.form && listed.company ? ['company'] : ['form', 'company'];
  let lastStatus = 'not found', lastSource = 'none', first403 = null;
  for (const source of sources) {
    const url = DAILY_INDEX_URL(y, q, date, source);
    const { res, error } = await getIndexResponse(url, date, source);
    lastSource = source;
    if (error) {
      lastStatus = 'HTTP ' + (error.statusCode ?? 'error');
      if (error.statusCode === 403 || error.statusCode === 404) {
        if (error.statusCode === 403 && !first403) first403 = error;
        continue;
      }
      return { error, lastStatus, lastSource };
    }
    if (res.notFound) { lastStatus = 'HTTP 404'; continue; }
    try {
      const rows = parseIndexRows(res.body, source);
      console.log('[' + date + '] index source=' + source);
      return { rows, source };
    } catch (parseError) {
      return { error: parseError, lastStatus: 'invalid index', lastSource: source };
    }
  }
  return { missing: true, lastStatus: first403 ? 'HTTP 403 / ' + lastStatus : lastStatus,
    lastSource, first403, unlisted: false };
}

// ─── Main ───────────────────────────────────────────────────────────────
async function main() {
  if (SINGLE_DATE !== null) assertCanonicalYmd(SINGLE_DATE, 'DATE');
  ensureDir(EXTERNAL_DIR);

  const { watchlistCiks, cikToTicker, watchlistTickers, byTicker: tickerCikMap } = buildMaps();
  console.log('[maps] watchlist US tickers (CIK known): ' + watchlistTickers.size +
    ' → ' + watchlistCiks.size + ' distinct issuer CIKs');

  // audit/fix BH-020: load the cache BEFORE computing target dates so the
  // last-successfully-indexed cursor (if any) can drive the date range.
  const existing = ladeForm4Cache();
  const byTicker = (existing.byTicker && typeof existing.byTicker === 'object')
    ? existing.byTicker : {};
  cacheBaseline = snapshotRows(byTicker);

  const dates = targetDates(existing.lastIndexedDate);
  console.log('[dates] targeting ' + dates.length + ' date(s): ' + dates.join(', '));

  let grandFetched = 0, grandHits = 0, grandAdded = 0, grandPBuys = 0, grandErrors = 0;
  let grandParseErrors = 0, indexedDays = 0, openGapErrors = 0, finalizedThisRun = false;
  let fetchBudgetLeft = SAMPLE_LIMIT == null ? Infinity : SAMPLE_LIMIT;

  let lastIndexedDate = existing.lastIndexedDate ?? null;
  let cursorContiguous = true;
  const indexGaps = Array.isArray(existing.indexGaps) ? existing.indexGaps : [];
  const retries = indexGaps.filter(g => g.lastStatus !== 'final').sort((a, b) => a.date.localeCompare(b.date));
  const retryDates = new Set(retries.map(g => g.date));
  const finalDates = new Set(indexGaps.filter(g => g.lastStatus === 'final').map(g => g.date));
  const finalDue = indexGaps.filter(g => g.lastStatus === 'final' &&
    Date.now() - Date.parse(g.lastAttemptAt || g.firstSeen) >= FINAL_GAP_RETRY_DAYS * 86400000)
    .sort((a, b) => a.date.localeCompare(b.date));
  const due = [...retries, ...finalDue];
  // Gap retries consume the same MAX_CATCHUP_DAYS date budget as new dates.
  // DATE is the manual recovery knob: it always fetches that day, open or final gap alike,
  // and a successful fetch closes the gap.
  const processDates = SINGLE_DATE !== null
    ? dates.map(date => ({ date, retry: indexGaps.some(g => g.date === date) }))
    : [
      ...due.slice(0, MAX_CATCHUP_DAYS).map(g => ({ date: g.date, retry: true })),
      ...dates.slice().reverse().filter(date => !retryDates.has(date) && !finalDates.has(date))
        .slice(0, Math.max(0, MAX_CATCHUP_DAYS - due.length))
        .map(date => ({ date, retry: false }))
    ];

  for (const { date, retry } of processDates) {
    if (fetchBudgetLeft <= 0) {
      console.log('[sample] SAMPLE_LIMIT reached — stopping before date ' + date);
      break;
    }
    if (isEdgarHoliday(date)) {
      // SEC can return 403 for a non-existent holiday index. This is a calendar
      // decision, never a blanket 403 exemption; older gaps are tracked separately.
      if (!retry && cursorContiguous && date < ymd(new Date())) lastIndexedDate = date;
      if (retry) {
        // A closure added to the calendar after the gap was opened: nothing to fetch.
        const gapAt = indexGaps.findIndex(g => g.date === date);
        if (gapAt >= 0) indexGaps.splice(gapAt, 1);
        console.log('[' + date + '] index gap closed: EDGAR holiday');
      }
      console.log('[' + date + '] EDGAR holiday (calendar as of ' + EDGAR_HOLIDAYS.asOf +
        ') — no index request; cursor=' + (lastIndexedDate || 'null'));
      writeCache(byTicker, maxYmd(existing.lastIndexedDate, lastIndexedDate), indexGaps);
      continue;
    }
    const index = await fetchDailyIndex(date);
    if (index.error) {
      const retriedNextRun = !retry && indexNachreichbar(date); // an older day gets its own gap warning below
      console.warn((retriedNextRun ? '::warning::' : '') + '[' + date + '] index fetch ERROR: ' + index.error.message + ' — skipping date');
      if (retriedNextRun) {
        grandErrors++;
        cursorContiguous = false;
        continue;
      }
    }
    if (index.missing || index.error) {
      if (index.missing && !retry && indexNachreichbar(date)) {
        cursorContiguous = false;
        if (index.unlisted) {
          console.warn('::warning::[' + date + '] neither form nor company index is in the SEC quarter ' +
            'listing yet (not published) — no error; cursor stays on ' + (lastIndexedDate || 'null') +
            ', the next run retries the day.');
        } else if (index.first403) {
          grandErrors++;
          console.warn('[' + date + '] index fetch ERROR: ' + index.lastStatus +
            ' in both formats; cursor stays on ' + (lastIndexedDate || 'null'));
        } else {
          console.warn('::warning::[' + date + '] neither index is available yet (' + index.lastStatus +
            '); cursor stays on ' + (lastIndexedDate || 'null') + ', the next run retries the day.');
        }
        continue;
      }
      if (index.first403) annotateStaleIndex403(date, index.first403);
      let gap = indexGaps.find(g => g.date === date);
      if (!gap) {
        gap = { date, firstSeen: new Date().toISOString(), attempts: 0,
          lastStatus: 'open', lastSource: 'none' };
        indexGaps.push(gap);
      }
      const wasFinal = gap.lastStatus === 'final';
      gap.attempts++;
      gap.lastAttemptAt = new Date().toISOString();
      gap.lastSource = index.lastSource;
      gap.lastError = index.error ? index.lastStatus + ': ' + index.error.message : index.lastStatus;
      if (wasFinal) {
        // Already alarmed when it became final; a failed rare retry stays quiet and final.
        console.warn('::warning::[' + date + '] final index gap retry failed (' + gap.lastError +
          '); next retry in ' + FINAL_GAP_RETRY_DAYS + ' days');
      } else {
        gap.lastStatus = 'open';
        openGapErrors++;
        if (Date.now() - Date.parse(gap.firstSeen) >= GAP_FINAL_DAYS * 86400000) {
          gap.lastStatus = 'final';
          finalizedThisRun = true;
          console.error('::error::[' + date + '] index gap final: Form 4 filings are missing');
        } else {
          console.warn('::warning::[' + date + '] index gap open (' + gap.lastError +
            '); cursor may advance and this day will be retried');
        }
      }
      if (!retry && cursorContiguous) lastIndexedDate = date;
      writeCache(byTicker, maxYmd(existing.lastIndexedDate, lastIndexedDate), indexGaps);
      continue;
    }

    const allRows = index.rows;
    // Intersect issuer CIK with the watchlist.
    const hits = allRows.filter(r => watchlistCiks.has(r.cik));
    console.log('[' + date + '] form-4 rows=' + allRows.length +
      ' watchlist hits=' + hits.length);

    let dayFetched = 0, dayAdded = 0, dayPBuys = 0, dayParseErrors = 0;
    // F-CGPT-030: der Tag gilt nur als indiziert, wenn er auch abgearbeitet wurde.
    let dayErrors = 0, dayVollstaendig = true;
    for (const hit of hits) {
      if (fetchBudgetLeft <= 0) {
        console.log('  [sample] SAMPLE_LIMIT reached mid-date — stopping');
        dayVollstaendig = false;   // abgebrochen -> der Tag ist NICHT durchindiziert
        break;
      }
      const ticker = cikToTicker.get(hit.cik);
      const cikPadded = (tickerCikMap[ticker] && tickerCikMap[ticker].cik) ||
        String(hit.cik).padStart(10, '0');
      const name = (tickerCikMap[ticker] && tickerCikMap[ticker].name) || '';

      const docUrl = SUBMISSION_TXT_URL(hit.cik, hit.accession);
      let docRes;
      try { docRes = await httpGet(docUrl); }
      catch (e) {
        // audit/fix: 429 IP-block backoff. On a rate-limit (429) or 503, back off
        // 30 s and retry this hit WITHOUT incrementing grandErrors and WITHOUT
        // consuming a fetch-budget slot — counting a transient throttle as an
        // error and continuing at normal cadence risks a ~10-min SEC IP block.
        if (e && (e.statusCode === 429 || e.statusCode === 503)) {
          console.warn('  [' + ticker + '] rate-limited (HTTP ' + e.statusCode +
            ') — backing off ' + (RATE_LIMIT_BACKOFF_MS / 1000) + 's and retrying');
          await sleep(RATE_LIMIT_BACKOFF_MS);
          try { docRes = await httpGet(docUrl); }
          catch (e2) {
            console.warn('  [' + ticker + '] fetch ERROR (post-backoff) ' + hit.accession + ': ' + e2.message);
            grandErrors++; dayErrors++;
            await sleep(RATE_DELAY_MS);
            continue;
          }
        } else {
          console.warn('  [' + ticker + '] fetch ERROR ' + hit.accession + ': ' + e.message);
          grandErrors++; dayErrors++;
          await sleep(RATE_DELAY_MS);
          continue;
        }
      }
      await sleep(RATE_DELAY_MS);
      fetchBudgetLeft--;
      if (docRes.notFound || !docRes.body) continue;

      let parsed;
      try { parsed = parseForm4Xml(docRes.body); }
      catch (e) {
        // audit/fix BH-026: count parse failures SEPARATELY from successful
        // fetches — previously dayFetched/grandFetched were incremented
        // before the parse attempt, so a run of all-200-but-unparsable
        // filings looked identical to a healthy 0-hits day in the
        // total-failure gate at the bottom of main().
        dayParseErrors++; grandParseErrors++;
        continue;
      }
      // Counted only once actually parsed — see BH-026 note above.
      dayFetched++; grandFetched++;

      // audit/fix BH-021: key the cache entry by the symbol the FILING
      // itself reports (issuer-level <issuerTradingSymbol>), not by the
      // first-wins watchlist ticker the CIK happened to resolve to — two
      // watchlist tickers can share one CIK (share classes / dual listings)
      // and first-wins silently folds the loser's filings under the
      // winner's symbol. Fall back to the watchlist ticker only when the
      // filing itself omits the symbol.
      const mergeTicker = resolveMergeTicker(parsed, ticker);

      const filingDate = hit.dateFiled.slice(0, 4) + '-' +
        hit.dateFiled.slice(4, 6) + '-' + hit.dateFiled.slice(6, 8);
      const newTxns = [];
      for (const t of parsed) {
        t.accessionNumber = hit.accession;
        t.filingDate = filingDate;
        // Prefer the symbol parsed from the filing; fall back to the
        // watchlist ticker the CIK resolved to.
        if (!t.issuerTradingSymbol) t.issuerTradingSymbol = mergeTicker;
        newTxns.push(t);
        if (t.transactionCode === 'P') { dayPBuys++; grandPBuys++; }
      }
      // audit/fix BH-024: a 4/A replaces (not adds to) the original filing's
      // txns for the same reporting period — purge before merging.
      const period = parsed[0] && parsed[0].periodOfReport;
      if (supersededByAmendment(byTicker[mergeTicker], period, filingDate, hit.accession, hit.isAmendment)) {
        console.log('  [' + mergeTicker + '] ' + hit.accession + ' skipped: a later 4/A for period ' +
          period + ' is already cached');
        continue;
      }
      if (hit.isAmendment) {
        purgeAmendedPeriod(byTicker[mergeTicker], period, filingDate);
        for (const t of newTxns) t.isAmendment = true;
      }
      const added = mergeTransactions(byTicker, mergeTicker, cikPadded, name, newTxns);
      dayAdded += added; grandAdded += added;
    }

    grandHits += hits.length;
    console.log('[' + date + '] done: fetched=' + dayFetched + ' txnsAdded=' +
      dayAdded + ' P-buys=' + dayPBuys + ' parseErrors=' + dayParseErrors);

    // Cursor advances only after processing; known gaps are recorded separately.
    // dayParseErrors do not freeze it forever, but still enter TOTAL FAILURE.
    if (dayErrors === 0 && dayVollstaendig) {
      indexedDays++;
      if (retry) {
        const gapAt = indexGaps.findIndex(g => g.date === date);
        if (gapAt >= 0) {
          indexGaps[gapAt].attempts++;
          indexGaps.splice(gapAt, 1);
        }
        console.log('[' + date + '] index gap closed');
      }
    } else if (retry) {
      const gap = indexGaps.find(g => g.date === date);
      const wasFinal = gap.lastStatus === 'final';
      gap.attempts++;
      gap.lastAttemptAt = new Date().toISOString();
      if (!wasFinal) gap.lastStatus = 'open';
      gap.lastSource = index.source;
      gap.lastError = dayErrors ? 'filing fetch error' : 'incomplete day';
      if (!wasFinal && Date.now() - Date.parse(gap.firstSeen) >= GAP_FINAL_DAYS * 86400000) {
        gap.lastStatus = 'final'; finalizedThisRun = true;
        console.error('::error::[' + date + '] index gap final: Form 4 filings are missing');
      }
    }
    if (!retry && cursorDarfVor({ contiguous: cursorContiguous, notFound: false, date, jetzt: Date.now(),
      tagesFehler: dayErrors, tagVollstaendig: dayVollstaendig })) {
      lastIndexedDate = date;
    } else if (retry && dayErrors === 0 && dayVollstaendig) {
      // Recovered old day does not move the already newer cursor.
    } else {
      if (!retry) cursorContiguous = false;
      console.warn('::warning::[' + date + '] nicht vollstaendig indiziert (Abruffehler=' + dayErrors +
        (dayVollstaendig ? '' : ', vorzeitig abgebrochen') + ') — Cursor bleibt auf ' +
        (lastIndexedDate || 'null') + ', der naechste Lauf holt den Tag nach.');
    }

    // audit/fix BH-020: never move the persisted cursor BACKWARD — guards
    // the SINGLE_DATE ad-hoc-backfill knob (an arbitrary, possibly older,
    // single date) from regressing a cursor that's already further ahead.
    const persistedCursor = maxYmd(existing.lastIndexedDate, lastIndexedDate);
    // Resumable: atomically re-write the full cache after every date.
    writeCache(byTicker, persistedCursor, indexGaps);
  }

  // Final write (covers the SINGLE_DATE / early-break paths).
  writeCache(byTicker, maxYmd(existing.lastIndexedDate, lastIndexedDate), indexGaps);

  const cacheTickers = Object.keys(byTicker).length;
  console.log('');
  console.log('Done. dates=' + dates.length + ' hits=' + grandHits +
    ' fetched=' + grandFetched + ' txnsAdded=' + grandAdded +
    ' P-buys=' + grandPBuys + ' errors=' + grandErrors +
    ' parseErrors=' + grandParseErrors);
  console.log('Cache: ' + FORM4_CACHE_PATH + ' (' + cacheTickers + ' tickers)');

  // Exact total-failure rule: zero parsed filings plus a non-gap index, filing,
  // or parse error fails; open gaps fail only when no day was indexed this run.
  // A newly final gap fails once independently; subsequent runs retain it silently.
  if (_isTotalFailure(grandFetched, grandErrors, grandParseErrors, indexedDays, openGapErrors)) {
    console.error('TOTAL FAILURE: 0 filings fetched with ' + grandErrors +
      ' error(s) / ' + grandParseErrors +
      ' parse-error(s) / ' + openGapErrors + ' open gap(s). Exiting 1.');
    process.exit(1);
  }
  if (finalizedThisRun) process.exit(1);
}

if (require.main === module) {
  main().catch(e => { console.error(e); process.exit(1); });
}

module.exports = {
  // R609-4: `main` exportiert als Test-Seam (Bauform wie build-krannual.js). Der
  // require.main-Guard darueber sorgt dafuer, dass ein require() weiterhin keinen
  // Lauf ausloest.
  main,
  parseDailyForm4Rows, parseDailyCompanyForm4Rows, targetDates, buildMaps, mergeTransactions,
  _internals: {
    httpGet, quarterOf, ymd, parseYmd, withinLookback, txnKey,
    purgeAmendedPeriod, maxYmd, resolveMergeTicker, _isTotalFailure,
    cursorDarfVor, indexNachreichbar, INDEX_KARENZ_TAGE, GAP_FINAL_DAYS, FINAL_GAP_RETRY_DAYS,
    supersededByAmendment
  },
  _secRateLimit: SEC_RATE_LIMIT
};
