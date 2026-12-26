#!/usr/bin/env node
'use strict';
/**
 * scripts/fcf-ttm-overlay.js — the ONE place where metrics.fcfMarginTTM is set for the boards
 * (18.11.2026, definition and source order: lib/fcf-ttm.js).
 *
 * Runs in the scoring job of daily-pull.yml right after the OpInc source step and before
 * run-screener.js, so the Rule-of-40 board, the HyperGrowth rule-of-X axis and track and the filter
 * tab all read the same number. Like opinc-source-migrate.js it touches neither the shard caches nor
 * the uploaded snapshots artifact.
 *
 *   node scripts/fcf-ttm-overlay.js refresh-sec    [--max=1500] [--budget-min=8] [--dirs=snapshots,snapshots-smallcap]
 *   node scripts/fcf-ttm-overlay.js refresh-vendor [--max=3000] [--budget-min=8] [--dirs=...]
 *   node scripts/fcf-ttm-overlay.js apply          [--dirs=...] [--json=reports/fcf-ttm-apply.json]
 *
 * Stores (committed with the board-history vintage):
 *   external-data/fcf-ttm-sec.json     byCik:    SEC TTM per company (lib/fcf-ttm.js secTtmFromFacts)
 *   external-data/fcf-ttm-vendor.json  byTicker: Yahoo trailing TTM per listing (vendorTtmFromRows)
 * A refresh reads within a time budget, saves its progress every 100 reads, and never replaces a good
 * entry by a failed or empty read (the failure is recorded as lastAttempt*). apply exits 1 on a missing
 * or unreadable store or when almost no SEC margin is left, so the scoring job stops instead of scoring
 * with the replaced definition.
 */
const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('../lib/atomic-write.js');
const { isMetadataSnapshot } = require('../lib/snapshot-fs.js');
const { secUserAgent, assertSecContact } = require('../lib/sec-user-agent.js');
const { RATE_DELAY_MS } = require('../lib/sec-rate-limit.js');
const { applyFinancialCases } = require('../lib/financial-known-cases.js');
const { secTtmFromFacts, vendorTtmFromRows, chooseFcfMargin, vendorUnlessCorrected, OLD_COMPARISON_UNTIL } = require('../lib/fcf-ttm.js');
const { companyIndexUrl, isDailyIndexText, isIndexDay, parseFormIndex } = require('../lib/sec-daily-index.js');

const ROOT = path.join(__dirname, '..');
const SEC_STORE = process.env.FCF_TTM_SEC_STORE || path.join(ROOT, 'external-data', 'fcf-ttm-sec.json');
const VENDOR_STORE = process.env.FCF_TTM_VENDOR_STORE || path.join(ROOT, 'external-data', 'fcf-ttm-vendor.json');
const CIK_MAP = path.join(ROOT, 'external-data', 'sec-ticker-cik-map.json');
const NEW_SOURCES = new Set(['sec-ttm', 'yahoo-fts-ttm']);
// Every company falls due again after 23 to 36 days (amendments, missed index days); the spread by CIK keeps the
// seeded companies from falling due on one day. Due means queued for the next run with time left, not read by then.
const RECHECK_BASE_DAYS = 23, RECHECK_SPREAD_DAYS = 14;
// Failed index days are never dropped automatically. After 40 days they are flagged overdue and still retried.
const RETRY_INDEX_KEEP_DAYS = 40;
// The index phase may use this share of the time left; the rest is kept for companies, so slow or hanging index days
// do not use up the budget (Codex round 4 of #208, P2-A). A request already running may exceed the share by its 30 s timeout.
const INDEX_BUDGET_SHARE = 0.4;
const INDEX_REREAD_DAYS = 3;       // the daily index of a day is published late: always read the last 3 days again
const SEC_FLOOR = { usListings: 1000, minSecMargins: 200 }; // apply guard: the SEC path went missing

function arg(name, dflt) {
  const a = process.argv.find((x) => x.startsWith('--' + name + '='));
  return a ? a.slice(name.length + 3) : dflt;
}
const sleep = (n) => new Promise((r) => setTimeout(r, n));
const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
/** Run day: RUN_DATE_UTC of the daily run, else the clock. */
const runDay = () => (/^\d{4}-\d{2}-\d{2}$/.test(process.env.RUN_DATE_UTC || '') ? process.env.RUN_DATE_UTC : isoDay(Date.now()));

/**
 * Read a store; a missing file is an empty store only when `allowMissing` (first refresh), an
 * unreadable one always throws.
 * @param {string} file path of the store.
 * @param {string} key 'byCik' or 'byTicker'.
 * @param {boolean} [allowMissing=false] treat a missing file as empty.
 * @returns {object}
 */
function readStore(file, key, allowMissing = false) {
  if (!fs.existsSync(file)) {
    if (allowMissing) return { schema: 1, [key]: {} };
    throw new Error(file + ' missing');
  }
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!s || typeof s[key] !== 'object' || s[key] === null) throw new Error(file + ': no ' + key + ' object');
  return s;
}

/**
 * Snapshots of the given folders: {file, ticker, snap}.
 * @param {string[]} dirs folders relative to the repo root.
 * @returns {Array<{file:string, ticker:string, snap:object}>}
 */
function loadSnapshots(dirs) {
  const out = [];
  for (const d of dirs) {
    const dir = path.isAbsolute(d) ? d : path.join(ROOT, d);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json') || isMetadataSnapshot(f)) continue; // the project's one metadata rule (P1 wave 8)
      const file = path.join(dir, f);
      let snap;
      try { snap = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
      const ticker = snap && snap.meta && snap.meta.ticker;
      if (typeof ticker === 'string' && ticker) out.push({ file, ticker, snap });
    }
  }
  return out;
}

/**
 * CIK of a US listing (no exchange suffix) from the SEC ticker map, else null.
 * @param {string} ticker Yahoo ticker.
 * @param {object} byTicker sec-ticker-cik-map.json byTicker.
 * @returns {string|null}
 */
function cikFor(ticker, byTicker) {
  if (ticker.includes('.')) return null;
  const e = byTicker[ticker] || byTicker[ticker.replace('-', '.')];
  return e && e.cik ? String(e.cik).padStart(10, '0') : null;
}

const REQUEST_TIMEOUT_MS = 30000; // one hanging request must not outlive the time budget

async function secGet(url, missingStatuses = [404]) {
  const r = await fetch(url, { headers: { 'User-Agent': secUserAgent(), 'Accept-Encoding': 'gzip, deflate' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (missingStatuses.includes(r.status)) return { status: r.status, missing: true };
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
  return { status: 200, body: r };
}

const weekend = (day) => [0, 6].includes(new Date(day + 'T00:00:00Z').getUTCDay());

/**
 * CIKs with a 10-K/10-Q (or amendment) in the EDGAR daily company index from `from` through `to`
 * (company.*.idx: the daily run got 403 for form.*.idx from 07.12.2026 on; on 19.12.2026 the same files answered 200 again,
 * so this is an observed fetch failure, not a proven shutdown; the company index carries the same filings).
 * www.sec.gov answers 403 or 404 for an index day that does not exist; on a weekday either can also be throttling
 * or a late upload, so it counts as an error there and the day is read again. Days are asked in the given order;
 * returns the latest day actually read, the unread days and the days that were asked at all.
 */
async function filedCiks(days, deadline) {
  const ciks = new Map(); // cik -> latest index day it filed on
  let daysRead = 0, lastRead = null;
  const failedDays = [], askedDays = [];
  // No index exists on weekends and EDGAR holidays (configs/edgar-holidays.json). A weekend is never kept for a retry, a listed
  // holiday only while the last run got no answer for it: the list can be wrong, and out of time or a broken answer proves
  // nothing (Codex round 5 of #208, P2-A). As long as it is in the window it is asked again like any day.
  const keep = (day, answered = false) => { if (isIndexDay(day) || (!answered && !weekend(day))) failedDays.push(day); };
  for (const day of days) {
    if (Date.now() >= deadline) { keep(day); continue; } // out of time: read next run
    askedDays.push(day);
    let res;
    try { res = await secGet(companyIndexUrl(day), [403, 404]); }
    catch { keep(day); continue; }
    await sleep(RATE_DELAY_MS);
    // A weekday 403 or 404 can be throttling or a late upload: kept as a failed day and read again (Codex P1-A on #208).
    if (res.missing) { keep(day, true); continue; }
    let text;
    try { text = await res.body.text(); } catch { keep(day); continue; } // body timeout: day kept (Codex round 3)
    if (!isDailyIndexText(text)) { keep(day); continue; } // an error page is not an empty index day
    daysRead++; if (!lastRead || day > lastRead) lastRead = day;
    for (const row of parseFormIndex(text)) {
      if (['10-K', '10-K/A', '10-Q', '10-Q/A', '10-KT', '10-KT/A'].includes(row.form)) {
        const c = row.cik; if (!ciks.has(c) || ciks.get(c) < day) ciks.set(c, day);
      }
    }
  }
  return { ciks, daysRead, lastRead, failedDays, askedDays };
}

/**
 * Order of the index days of one run: in turn a day after the cursor (new work; yesterday's index is one of them, because
 * the run day itself is not published yet and was kept as a failed day) and a failed day up to the cursor, so neither group
 * can lock the other out while its days hang (Codex round 5 of #208, P2-B); then the already read overlap days. Inside the
 * first two groups the day waiting longest since its last attempt comes first, so slow days take turns (pre-review of
 * 22.12.2026, B1: rereads in front of yesterday's index froze the cursor as soon as one index request took about 20 s).
 * At the very end, with what time is left: the run day, normally not published yet, and the listed EDGAR holidays, so a day
 * wrongly on that list is still read; a holiday kept unread from an earlier run queues like any failed day. Weekends are not asked.
 * @param {string[]} windowDays days from the cursor (with the reread overlap) through the run day, oldest first.
 * @param {string[]} retryDays index days that failed in earlier runs.
 * @param {object} attempts failed day -> run day of its last request, or since when it waits for its first one.
 * @param {string} cursor last index day read.
 * @param {string} today run day.
 * @returns {string[]}
 */
function indexDayOrder(windowDays, retryDays, attempts, cursor, today) {
  const byDay = (a, b) => a.localeCompare(b);
  const byWait = (a, b) => byDay(attempts[a] || '', attempts[b] || '') || byDay(a, b);
  const retry = new Set(retryDays);
  const all = [...new Set([...windowDays, ...retryDays])].filter((d) => !weekend(d));
  const last = (d) => d === today || (!isIndexDay(d) && !retry.has(d));
  const fresh = all.filter((d) => !last(d) && d > cursor).sort(byWait);
  const old = all.filter((d) => !last(d) && d <= cursor && retry.has(d)).sort(byWait);
  const turns = [];
  for (let i = 0; i < Math.max(fresh.length, old.length); i++) turns.push(...fresh.slice(i, i + 1), ...old.slice(i, i + 1));
  return turns.concat(all.filter((d) => !last(d) && d <= cursor && !retry.has(d)).sort(byDay), all.filter(last).sort(byDay));
}

// Reasons of a read that got no answer with facts. A store entry whose only reads ended this way has never been answered.
const UNANSWERED = new Set(['sec-no-companyfacts', 'sec-read-failed']);
/** Day of the last companyfacts answer of a store entry, null when there was none (Codex round 4 of #208, P2-B). */
const answeredOn = (e) => (!e || !e.fetchedAt || (!e.ok && UNANSWERED.has(e.reason)) ? null : e.fetchedAt.slice(0, 10));

/** Days until a company is re-read without a new filing: 23 to 36, fixed per CIK. */
const recheckDays = (cik) => RECHECK_BASE_DAYS + (parseInt(cik, 10) % RECHECK_SPREAD_DAYS);

async function refreshSec(dirs, max, budgetMin) {
  assertSecContact();
  const deadline = Date.now() + budgetMin * 60000;
  const store = readStore(SEC_STORE, 'byCik', true);
  const map = JSON.parse(fs.readFileSync(CIK_MAP, 'utf8')).byTicker || {};
  const wanted = new Map(); // cik -> tickers
  for (const { ticker } of loadSnapshots(dirs)) {
    const cik = cikFor(ticker, map);
    if (cik) wanted.set(cik, [...(wanted.get(cik) || []), ticker]);
  }
  const now = runDay();
  // Work that must not get lost behind the cursor (Codex review round 2): filers found in an index but
  // not yet read (pendingCiks) and index days that failed (retryIndexDays) live in the store until done.
  const pending = new Set(Array.isArray(store.pendingCiks) ? store.pendingCiks : []);
  const retryDays = new Set(Array.isArray(store.retryIndexDays) ? store.retryIndexDays : []);
  const cursor = store.lastIndexDate || isoDay(Date.now() - 7 * 86400000);
  const retryAttempts = store.retryIndexAttempts && typeof store.retryIndexAttempts === 'object' ? store.retryIndexAttempts : {};
  const windowDays = [];
  for (let t = Date.parse(cursor) - INDEX_REREAD_DAYS * 86400000; t <= Date.parse(now); t += 86400000) windowDays.push(isoDay(t));
  const started = Date.now(); // after loading the snapshots, so the share below is taken from the time really left
  const idx = await filedCiks(indexDayOrder(windowDays, [...retryDays], retryAttempts, cursor, now), started + (deadline - started) * INDEX_BUDGET_SHARE);
  if (idx.failedDays.length) console.warn(`::warning::[fcf-ttm] ${idx.failedDays.length} index days unread (403/404/error page/timeout/budget); never dropped automatically, flagged overdue after ${RETRY_INDEX_KEEP_DAYS} days and still retried.`);
  // A filer is pending unless SEC answered with its facts on a later day than the filing (a read on the filing
  // day itself may have come before the filing; the overlap re-reads days). Codex round 3. A failed first read is no
  // answer, whatever its date (Codex round 4 of #208, P2-B).
  const pendingSince = store.pendingSince && typeof store.pendingSince === 'object' ? store.pendingSince : {};
  for (const [c, day] of idx.ciks) {
    const answered = answeredOn(store.byCik[c]);
    if (!answered || answered <= day) { pending.add(c); if (!pendingSince[c]) pendingSince[c] = now; }
  }
  // Pending work stays until a read ANSWERED with facts (the filing is then consumed); a missing or
  // failed answer keeps it pending with a backoff of 1, 2, 4, 7, 7 ... days (Codex round 4: no expiry).
  const attempts = store.pendingAttempts && typeof store.pendingAttempts === 'object' ? store.pendingAttempts : {};
  const dayMs = 86400000;
  const backoffOver = (cik) => {
    const e = store.byCik[cik], last = e && e.lastAttemptAt ? Date.parse(e.lastAttemptAt) : NaN;
    return !Number.isFinite(last) || Date.parse(now) - last >= Math.min(7, 2 ** Math.max(0, (attempts[cik] || 1) - 1)) * dayMs;
  };
  const due = [];
  for (const cik of wanted.keys()) {
    const e = store.byCik[cik];
    // A company SEC has no facts for waits a week from its last attempt; by its first attempt it would be asked every day.
    // A first read that broke (network, HTTP 5xx) says nothing about the company: it waits by its first attempt, as before.
    const noFacts = e && !answeredOn(e) && (e.lastAttemptReason || e.reason) === 'sec-no-companyfacts';
    const lastTry = e && ((noFacts && e.lastAttemptAt) || e.fetchedAt);
    const age = lastTry ? (Date.parse(now) - Date.parse(lastTry)) / dayMs : Infinity;
    // A company whose last read gave no figures is re-read weekly, not after 23-36 days.
    const recheck = e && !e.ok ? Math.min(7, recheckDays(cik)) : recheckDays(cik);
    if (pending.has(cik) ? backoffOver(cik) : (!e || age >= recheck)) due.push({ cik, prio: pending.has(cik) ? 0 : (!e ? 1 : 2), age });
  }
  due.sort((a, b) => a.prio - b.prio || b.age - a.age);
  let fetched = 0, failed = 0, outOfTime = 0;
  const failedRead = (cik, reason) => {
    const old = store.byCik[cik];
    store.byCik[cik] = old ? Object.assign({}, old, { lastAttemptAt: now, lastAttemptReason: reason })
      : { tickers: wanted.get(cik), fetchedAt: now, lastAttemptAt: now, ok: false, reason };
    if (pending.has(cik)) attempts[cik] = (attempts[cik] || 0) + 1;
  };
  for (const { cik } of due.slice(0, max)) {
    if (Date.now() > deadline) { outOfTime++; continue; }
    try {
      const res = await secGet(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`);
      if (res.missing) { failedRead(cik, 'sec-no-companyfacts'); fetched++; continue; }
      const r = secTtmFromFacts(await res.body.json());
      const old = store.byCik[cik];
      if (r.ok) {
        store.byCik[cik] = Object.assign({ tickers: wanted.get(cik), fetchedAt: now }, r);
        pending.delete(cik); delete attempts[cik]; // the filing is consumed only by a successful extraction
      } else if (old && old.ok) {
        // Facts answered but without a complete TTM (e.g. capex tagged days later): the good entry stays,
        // a pending filer stays pending with backoff until extraction succeeds (Codex R4-B).
        failedRead(cik, r.reason);
      } else {
        store.byCik[cik] = Object.assign({ tickers: wanted.get(cik), fetchedAt: now }, r);
        if (pending.has(cik)) { attempts[cik] = (attempts[cik] || 0) + 1; store.byCik[cik].lastAttemptAt = now; }
      }
      fetched++;
      if (fetched % 100 === 0) { store.pendingCiks = [...pending].sort(); writeJsonAtomic(SEC_STORE, store); } // resumable
    } catch (e) { failed++; failedRead(cik, 'sec-read-failed'); if (failed <= 20) console.warn('::warning::[fcf-ttm] SEC ' + cik + ': ' + e.message); }
    finally { await sleep(RATE_DELAY_MS); } // pacing on every path, 404 included (Codex R4-D)
  }
  for (const [cik, tickers] of wanted) if (store.byCik[cik]) store.byCik[cik].tickers = tickers;
  for (const c of [...pending]) if (!wanted.has(c)) pending.delete(c); // filers outside the universe
  store.pendingCiks = [...pending].sort();
  store.pendingSince = Object.fromEntries(store.pendingCiks.map((c) => [c, pendingSince[c] || now]));
  store.pendingAttempts = Object.fromEntries(store.pendingCiks.filter((c) => attempts[c]).map((c) => [c, attempts[c]]));
  const keepFrom = isoDay(Date.parse(now) - RETRY_INDEX_KEEP_DAYS * 86400000);
  store.retryIndexDays = [...new Set(idx.failedDays)].sort();
  const askedNow = new Set(idx.askedDays);
  // One queue for all of them: a day not reached waits from the day before this run, so it comes before the days asked today
  // but not before a day that has waited longer. Without a date it would jump the queue every run (pre-review of Tag 1661, P2).
  const waitsFrom = isoDay(Date.parse(now) - dayMs);
  store.retryIndexAttempts = Object.fromEntries(store.retryIndexDays.map((d) => [d, askedNow.has(d) ? now : retryAttempts[d] || waitsFrom]));
  for (const d of store.retryIndexDays.filter((day) => day < keepFrom)) {
    const example = [...wanted.keys()].find((c) => {
      const e = store.byCik[c];
      return !e || !e.ok || !e.fetchedAt || e.fetchedAt.slice(0, 10) <= d;
    }) || wanted.keys().next().value;
    console.warn(`::warning::[fcf-ttm] index day ${d} overdue after ${RETRY_INDEX_KEEP_DAYS} days, still retried; example CIK ${example || 'none available'}.`);
  }
  // The cursor moves only to the last day actually read; failed days stay in retryIndexDays.
  if (idx.lastRead && (!store.lastIndexDate || idx.lastRead > store.lastIndexDate)) store.lastIndexDate = idx.lastRead;
  store.updatedAt = now;
  writeJsonAtomic(SEC_STORE, store);
  const left = Math.max(0, due.length - max) + outOfTime;
  console.log(`[fcf-ttm] SEC: ${wanted.size} US companies, ${idx.ciks.size} filers in ${idx.daysRead} index days, ${pending.size} still pending, `
    + `${due.length} due, ${fetched} read, ${failed} failed, ${left} left for the next run`);
  if (failed > 0 && fetched === 0) process.exitCode = 1;
}

const VENDOR_RETRY_DAYS = 1; // a failed or empty Yahoo read is tried again after a day (Codex review round 2)

/**
 * Is a Yahoo listing due for a read? New: yes. Last good read older than the snapshot's last full
 * pull: yes, unless a failed attempt was made less than VENDOR_RETRY_DAYS ago. Never read with
 * success: retried every VENDOR_RETRY_DAYS.
 * @param {object|undefined} e store entry.
 * @param {string|undefined} pulledAt snapshot meta.fetchedAt (last full pull).
 * @param {number} nowMs current time.
 * @returns {boolean}
 */
function vendorDue(e, pulledAt, nowMs) {
  if (!e) return true;
  const day = 86400000, pulled = Date.parse(pulledAt || ''), good = e.ok ? Date.parse(e.fetchedAt) : NaN;
  const attempt = Date.parse(e.lastAttemptAt || (e.ok ? '' : e.fetchedAt) || '');
  const backoffOver = !Number.isFinite(attempt) || nowMs - attempt >= VENDOR_RETRY_DAYS * day;
  if (!e.ok) return backoffOver;
  return Number.isFinite(pulled) && pulled > good && backoffOver;
}

async function refreshVendor(dirs, max, concurrency, budgetMin) {
  const YF = require('yahoo-finance2').default;
  const { normalizeYahooSymbol } = require('../pull-yahoo.js');
  const yf = new YF({ suppressNotices: ['yahooSurvey'] });
  const deadline = Date.now() + budgetMin * 60000;
  const store = readStore(VENDOR_STORE, 'byTicker', true);
  const now = new Date();
  const due = [];
  for (const { ticker, snap } of loadSnapshots(dirs)) {
    if (vendorDue(store.byTicker[ticker], snap.meta && snap.meta.fetchedAt, now.getTime())) due.push(ticker);
  }
  // Fair order (Codex round 3): never-read listings first, then the longest-waiting; a listing that keeps
  // failing moves to the back by its own attempt time and cannot starve the others.
  const waitedSince = (t) => { const e = store.byTicker[t]; return e ? (e.lastAttemptAt || e.fetchedAt || '') : ''; };
  due.sort((a, b) => waitedSince(a).localeCompare(waitedSince(b)) || a.localeCompare(b));
  let i = 0, fetched = 0, failed = 0;
  const period1 = new Date(now.getTime() - 2 * 365 * 86400000);
  const keep = (t, reason) => {
    const old = store.byTicker[t];
    const at = new Date().toISOString();
    if (old && old.ok) store.byTicker[t] = Object.assign({}, old, { lastAttemptAt: at, lastAttemptReason: reason });
    else store.byTicker[t] = { fetchedAt: at, ok: false, reason };
  };
  async function worker() {
    while (i < Math.min(due.length, max) && Date.now() < deadline) {
      const t = due[i++];
      try {
        // Same symbol rule as the pull (FUNO/11.MX is FUNO11.MX at Yahoo).
        const rows = await yf.fundamentalsTimeSeries(normalizeYahooSymbol(t), { period1, period2: now, type: 'trailing', module: 'all' },
          { validateResult: false, fetchOptions: { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) } });
        const r = vendorTtmFromRows(rows);
        // An empty answer (Yahoo sometimes returns none for a while) never replaces a good entry.
        if (r.ok) store.byTicker[t] = Object.assign({ fetchedAt: new Date().toISOString() }, r); else keep(t, r.reason);
        fetched++;
      } catch (e) {
        // Every failed attempt is recorded (404, 5xx, timeout), so the fair order and the one-day
        // backoff apply to all of them (Codex round 4).
        const status = e && (e.response && e.response.status || e.status || e.code);
        const notFound = status === 404 || /\b404\b|not found/i.test(String(e && e.message));
        keep(t, notFound ? 'vendor-not-found' : 'vendor-read-failed' + (status ? '-' + String(status).toLowerCase() : ''));
        failed++; if (failed <= 20) console.warn('::warning::[fcf-ttm] Yahoo ' + t + ': ' + e.message);
      }
      if (fetched > 0 && fetched % 100 === 0) writeJsonAtomic(VENDOR_STORE, store); // resumable
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  store.updatedAt = isoDay(now);
  writeJsonAtomic(VENDOR_STORE, store);
  console.log(`[fcf-ttm] vendor: ${due.length} due, ${fetched} read, ${failed} failed, ${Math.max(0, due.length - i)} left`);
  if (failed > 0 && fetched === 0) process.exitCode = 1;
}

/**
 * Write the chosen margin into one snapshot (pure on the object; returns whether it changed).
 * The replaced value is kept once as meta.fcfMarginTTMOld (outside metrics, so no "oldest metric
 * date" reader counts it) and removed once the run day is past OLD_COMPARISON_UNTIL.
 * @param {object} snap snapshot object, changed in place.
 * @param {{value:(number|null),source:(string|null),periodEnd:(string|null),reason:(string|null),suppressed:boolean}} choice
 * @param {string} day run day (ISO), the asOf of the new value.
 * @returns {boolean}
 */
function applyChoice(snap, choice, day) {
  const m = snap.metrics || (snap.metrics = {});
  const meta = snap.meta || (snap.meta = {});
  const state = () => JSON.stringify([m.fcfMarginTTM, meta.fcfMarginTTMOld, meta.fcfMarginTTMSuppressed, meta.fcfMarginTTMReason,
    meta.fcfMarginTTMSource, meta.fcfMarginTTMPeriodEnd]);
  const before = state();
  const cur = m.fcfMarginTTM;
  if (!meta.fcfMarginTTMOld && !(cur && NEW_SOURCES.has(cur.source))) {
    meta.fcfMarginTTMOld = { value: cur && typeof cur.value === 'number' ? cur.value : null,
      source: (cur && cur.source) || 'yahoo_quoteSummary', asOf: (cur && cur.asOf) || null, until: OLD_COMPARISON_UNTIL };
    if (meta.fcfMarginTTMSuppressed) meta.fcfMarginTTMOld.suppressed = true;
  }
  if (meta.fcfMarginTTMOld && day > meta.fcfMarginTTMOld.until) delete meta.fcfMarginTTMOld; // four weeks are over
  if (choice.value === null) delete m.fcfMarginTTM;
  else m.fcfMarginTTM = { value: choice.value, source: choice.source, confidence: 0.95, asOf: day, periodEnd: choice.periodEnd };
  meta.fcfMarginTTMSuppressed = choice.suppressed;
  meta.fcfMarginTTMReason = choice.reason;
  meta.fcfMarginTTMSource = choice.source;
  meta.fcfMarginTTMPeriodEnd = choice.periodEnd;
  return before !== state();
}

/**
 * Newest reported quarter end of a snapshot (timeseries.revenueQEnds, newest first), or null.
 * @param {object} snap snapshot.
 * @returns {string|null}
 */
function newestQuarterEnd(snap) {
  const ends = snap && snap.timeseries && snap.timeseries.revenueQEnds;
  const iso = Array.isArray(ends) ? ends.find((e) => typeof e === 'string' && /^\d{4}-\d{2}-\d{2}/.test(e)) : null;
  return iso ? iso.slice(0, 10) : null;
}

/**
 * Apply the one FCF margin to every snapshot of `dirs`.
 * @param {string[]} dirs snapshot folders.
 * @param {string|null} jsonOut optional path of the count report.
 * @param {string} [day] run day (ISO); default RUN_DATE_UTC or the clock.
 * @returns {object} counts by source and reason.
 */
function apply(dirs, jsonOut, day = runDay()) {
  const sec = readStore(SEC_STORE, 'byCik');
  const vendor = readStore(VENDOR_STORE, 'byTicker');
  const map = JSON.parse(fs.readFileSync(CIK_MAP, 'utf8')).byTicker || {};
  const counts = { day, total: 0, changed: 0, usListings: 0, 'sec-ttm': 0, 'yahoo-fts-ttm': 0, empty: 0, suppressed: 0, reasons: {} };
  const plan = [];
  for (const { file, ticker, snap } of loadSnapshots(dirs)) {
    const cik = cikFor(ticker, map);
    if (cik) counts.usListings++;
    // The stored cells may still be the vendor's: a hand-table case reaches the file only with the next pull of the ticker.
    const row = vendor.byTicker[ticker] || null, filed = row && row.ok ? applyFinancialCases(snap).snapshot : snap;
    const choice = chooseFcfMargin({ sec: cik ? sec.byCik[cik] || null : null, vendor: vendorUnlessCorrected(row, filed),
      newestQuarterEnd: newestQuarterEnd(snap), today: day });
    counts.total++;
    if (choice.suppressed) counts.suppressed++;
    if (choice.reason) counts.reasons[choice.reason] = (counts.reasons[choice.reason] || 0) + 1;
    if (choice.value === null) counts.empty++; else counts[choice.source]++;
    plan.push({ file, snap, choice });
  }
  // Guard before anything is written: with many US listings and almost no SEC margin the SEC path is broken.
  if (counts.usListings >= SEC_FLOOR.usListings && counts['sec-ttm'] < SEC_FLOOR.minSecMargins) {
    throw new Error(`only ${counts['sec-ttm']} SEC margins for ${counts.usListings} US listings (floor ${SEC_FLOOR.minSecMargins}); store broken?`);
  }
  for (const { file, snap, choice } of plan) if (applyChoice(snap, choice, day)) { writeJsonAtomic(file, snap); counts.changed++; }
  console.log('[fcf-ttm] apply: ' + JSON.stringify(counts));
  if (jsonOut) writeJsonAtomic(path.isAbsolute(jsonOut) ? jsonOut : path.join(ROOT, jsonOut), counts);
  return counts;
}

async function main() {
  const cmd = process.argv[2];
  const dirs = arg('dirs', 'snapshots,snapshots-smallcap').split(',').filter(Boolean);
  const budget = Number(arg('budget-min', 8));
  if (cmd === 'refresh-sec') return refreshSec(dirs, Number(arg('max', 1500)), budget);
  if (cmd === 'refresh-vendor') return refreshVendor(dirs, Number(arg('max', 3000)), Number(arg('concurrency', 4)), budget);
  if (cmd === 'apply') { apply(dirs, arg('json', null)); return; }
  console.error('usage: fcf-ttm-overlay.js refresh-sec|refresh-vendor|apply [--dirs=a,b] [--max=n] [--budget-min=m]');
  process.exitCode = 2;
}

if (require.main === module) main().catch((e) => { console.error('[fcf-ttm] ' + e.stack); process.exitCode = 1; });

module.exports = { applyChoice, cikFor, readStore, apply, newestQuarterEnd, recheckDays, vendorDue, filedCiks, indexDayOrder, answeredOn, refreshSec };
