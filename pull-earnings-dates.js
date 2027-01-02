#!/usr/bin/env node
/**
 * Tag 63 — Earnings-Date-Pull
 * Separater Pull für nextEarningsDate jeder Watchlist-Stock.
 * Output: earnings-calendar.json
 */
'use strict';
const fs = require('fs');
// audit/fix: route the persisted-state write through lib/atomic-write (was the only
// production writer doing a plain non-atomic writeFileSync — a SIGTERM/crash mid-write
// corrupted the committed earnings-calendar.json).
const { writeFileAtomic } = require('./lib/atomic-write.js');
let yf;
try {
  const YF = require('yahoo-finance2').default;
  // Tag 211m: silence schema-validation log spam (Tag 211c sibling fix).
  yf = (typeof YF === 'function')
    ? new YF({ validation: { logErrors: false, logOptionsErrors: false } })
    : YF;
} catch (e) { console.error('yahoo-finance2 not installed'); process.exit(1); }

function parseIntEnv(raw, fallback, { min = 1, name }) {
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (/^\s*\d+\s*$/.test(raw) && Number.isFinite(value) && value >= min) return value;
  console.warn('::warning::' + name + ' ungueltig (' + raw + '), Default ' + fallback);
  return fallback;
}

async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// audit fix BH-057: the Yahoo client has no per-call timeout (undici's ~300s default is the only ceiling), so one
// hung batch would hold the whole run. Race it against a short local timeout. Pure/generic, exported for TDD.
function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Yahoo timeout after ${ms}ms`)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

// audit fix BH-055/BH-056: pure decision — what earnings-calendar.json entry (if any) to
// write for a ticker this run, given its previous entry, this run's parsed date (or null
// on a failed/timed-out call), today, and the rollover-grace window. Extracted for TDD
// (repo pattern, see pull-yahoo.js needsFullPull/shouldRetryKosdaq).
//   BH-056: newDate === null (the call failed) => carry the previous entry forward
//     instead of losing a known date to a merely transient error.
//   BH-055: Yahoo can roll calendarEvents to the next quarter the same day it reports.
//     If that just happened — old date in the past, new date in the future — keep
//     serving the old (just-passed) date for `graceDays` so the report stays visible to
//     needsFullPull() (pull-yahoo.js:3176) instead of vanishing behind the future
//     rollover before a full pull ever fires. Bounded by the 30-day
//     FUNDAMENTALS_REFRESH_DAYS sweep either way, so a short window is enough.
// `estimate` is Yahoo's isEarningsDateEstimate (true = Yahoo's own estimate, false = announced by the company). It always
// belongs to the stored date: a kept old date keeps its old mark, and without a boolean there is no field (unknown).
function resolveEntry(prevEntry, newDate, today, graceDays, estimate) {
  if (!newDate) return prevEntry || null;
  const prevDate = prevEntry && prevEntry.date;
  let date = newDate, mark = estimate;
  if (prevDate && prevDate < today && newDate > today) {
    const daysSincePrev = (new Date(today).getTime() - new Date(prevDate).getTime()) / 86400000;
    if (daysSincePrev <= graceDays) { date = prevDate; mark = prevEntry.estimate; }
  }
  return typeof mark === 'boolean' ? { date, pulledAt: today, estimate: mark } : { date, pulledAt: today };
}

// The report date of one quote row, or null. earningsTimestampStart is the next report while one is scheduled; without
// one Yahoo leaves the LAST report there (values back to 2021), so only a date from `today - graceDays` on counts.
// UTC day on purpose (audit F-A-2026-06-21): every reader parses the bare YYYY-MM-DD as UTC midnight.
// The client turns epoch seconds into a Date; a row it could not validate may still carry the number.
function quoteDate(row, today, graceDays) {
  const raw = row && row.earningsTimestampStart;
  const at = raw instanceof Date ? raw : (Number.isFinite(raw) && raw > 0 ? new Date(raw * 1000) : null);
  if (!at || Number.isNaN(at.getTime())) return null;
  const date = at.toISOString().slice(0, 10);
  const oldest = new Date(new Date(today).getTime() - graceDays * 86400000).toISOString().slice(0, 10);
  return date >= oldest ? date : null;
}

function loadPreviousCalendar(filePath = './earnings-calendar.json') {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('ungueltiges Kalenderformat');
    return parsed;
  }
  catch (e) {
    if (e && e.code === 'ENOENT') return {};
    throw new Error(`earnings-calendar.json ist unlesbar: ${e && e.message || e}`);
  }
}

function carryEntryWithoutDate(prevEntry, today, graceDays) {
  return resolveEntry(prevEntry, null, today, graceDays);
}

// Nachzug Tag 622 (Review-Fund MITTEL): Frist per env verstellbar, Muster der
// Nachbar-Konstanten (EARNINGS_CONCURRENCY etc.) — sie haengt an
// FUNDAMENTALS_REFRESH_DAYS in pull-yahoo.js, das ebenfalls env-uebersteuerbar ist.
function isFreshEntry(entry, today, maxCarryDays = parseIntEnv(process.env.EARNINGS_CARRY_FRESH_DAYS, 30, { name: 'EARNINGS_CARRY_FRESH_DAYS' })) {
  if (!entry || !entry.pulledAt) return false;
  const age = (new Date(today).getTime() - new Date(entry.pulledAt).getTime()) / 86400000;
  return Number.isFinite(age) && age <= maxCarryDays;
}

const errorText = e => `${e && e.code ? 'HTTP/Code ' + e.code + ': ' : ''}${String(e && e.message || e).replace(/\s+/g, ' ').slice(0, 160)}`;

// One request per 200 symbols instead of one per stock (02.01.2027): Yahoo refused 14,331 of 17,363 single requests, always
// the same tail of the list, while the batch form answers the whole universe in about 90 requests. `deps` is for the tests.
async function main(deps = {}) {
  const wl = JSON.parse(fs.readFileSync(deps.watchlistPath || './watchlist.json', 'utf8'));
  const calendarPath = deps.calendarPath || './earnings-calendar.json';
  const wait = deps.sleep || sleep;
  // validateResult off, as in scripts/refill-smallcap.js: one odd row otherwise fails its whole batch. Every field is checked here.
  const quote = deps.quote || (batch => yf.quote(batch, {}, { validateResult: false }));
  // audit fix BH-055/BH-056: load the previous calendar once, up front — fed into
  // resolveEntry() above, and reused below for the coverage counts instead of a second read.
  let prevCalendar;
  try { prevCalendar = loadPreviousCalendar(calendarPath); }
  catch (e) {
    console.error(`::error::${e.message} — Bestand bleibt unangetastet`);
    process.exitCode = 1;
    return;
  }
  const BATCH_SIZE = 200; // the size discovery/mcap-prefilter.js sends from GitHub every day
  const BATCH_PAUSE_MS = 1000;
  const RETRY_WAIT_MS = 15000;
  // Stop asking before the step's 20-minute limit kills the process: only a run that ends by itself saves what came.
  const MAX_RUN_MS = 12 * 60000;
  const MIN_ANSWERED = 0.8;
  const ROLLOVER_GRACE_DAYS = parseIntEnv(process.env.EARNINGS_ROLLOVER_GRACE_DAYS, 3, { min: 0, name: 'EARNINGS_ROLLOVER_GRACE_DAYS' });
  const QUOTE_TIMEOUT_MS = parseIntEnv(process.env.EARNINGS_QUOTE_TIMEOUT_MS, 20000, { name: 'EARNINGS_QUOTE_TIMEOUT_MS' });
  const clock = deps.now || Date.now;
  const startedAt = clock();
  const today = new Date(startedAt).toISOString().slice(0, 10);

  const rows = new Map(); // yahoo symbol -> quote row of this run
  const symbols = [...new Set(wl.stocks.map(s => s.yahoo_symbol).filter(Boolean))];
  let failedBatches = 0, skippedBatches = 0;
  for (let i = 0; i < symbols.length; i += BATCH_SIZE) {
    if (clock() - startedAt > MAX_RUN_MS) { skippedBatches = Math.ceil((symbols.length - i) / BATCH_SIZE); break; }
    const batch = symbols.slice(i, i + BATCH_SIZE);
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const answer = await withTimeout(quote(batch), QUOTE_TIMEOUT_MS);
        if (!Array.isArray(answer)) throw new Error('Antwort ist keine Liste');
        for (const row of answer) if (row && row.symbol) rows.set(row.symbol, row);
        break;
      } catch (e) {
        console.warn(`::warning::Termin-Abruf Paket ${i / BATCH_SIZE + 1} (${batch.length} Kuerzel), Versuch ${attempt} von 2: ${errorText(e)}`);
        if (attempt === 1) await wait(RETRY_WAIT_MS); else failedBatches++;
      }
    }
    if (i + BATCH_SIZE < symbols.length) await wait(BATCH_PAUSE_MS);
  }
  if (skippedBatches) console.warn(`::warning::Zeitgrenze erreicht, ${skippedBatches} Paket(e) nicht mehr angefragt`);

  // No row, or no usable date in it: the previous entry stays exactly as it is (BH-056), its age included.
  const result = {};
  let answered = 0, dated = 0, known = 0, knownAnswered = 0;
  for (const stock of wl.stocks) {
    const row = rows.get(stock.yahoo_symbol), prevEntry = prevCalendar[stock.ticker];
    const date = quoteDate(row, today, ROLLOVER_GRACE_DAYS);
    const entry = date ? resolveEntry(prevEntry, date, today, ROLLOVER_GRACE_DAYS, row.isEarningsDateEstimate)
      : carryEntryWithoutDate(prevEntry, today, ROLLOVER_GRACE_DAYS);
    if (entry) result[stock.ticker] = entry;
    if (row) answered++;
    if (date) dated++;
    if (isFreshEntry(prevEntry, today)) { known++; if (row) knownAnswered++; }
  }

  // audit/fix: coverage floor — refuse to replace a populated calendar with a collapsed one (an unreadable or shrunken
  // watchlist; a Yahoo outage alone cannot, every old entry is carried). prev=0 blocks only a literally empty result.
  const staleCarryCount = Object.values(result).filter(entry => !isFreshEntry(entry, today)).length;
  const have = Object.values(result).filter(entry => isFreshEntry(entry, today)).length;
  const prev = Object.values(prevCalendar).filter(entry => isFreshEntry(entry, today)).length;
  if (staleCarryCount > 0) console.warn(`::warning::${staleCarryCount} weitergetragene Earnings-Eintraege sind aelter als 30 Tage und zaehlen nicht als frisch gedeckt`);
  if (have < Math.max(1, prev * 0.5)) {
    console.error(`::error::earnings coverage collapsed (${have} dates vs prev ${prev}) — refusing to overwrite earnings-calendar.json`);
    process.exitCode = 1;
    return;
  }
  writeFileAtomic(calendarPath, JSON.stringify(result, null, 2));
  console.log(`✓ Saved earnings-calendar.json (${Object.keys(result).length} stocks with date; heute beantwortet ${answered} von ${wl.stocks.length}, davon ${dated} mit Termin; ${failedBatches} Paket(e) gescheitert)`);

  // Count TODAY's answers, not carried entries: until 02.01.2027 entries up to 30 days old counted as fresh, so the step stayed
  // green while Yahoo refused 14,331 of 17,363 requests (02.01.2027). Measured on the stocks with a fresh entry before (on a first run
  // all stocks), so delisted symbols do not weigh in. Answers without a single date mean a renamed Yahoo field.
  const [base, got] = known ? [known, knownAnswered] : [wl.stocks.length, answered];
  if (got < base * MIN_ANSWERED || dated === 0) {
    console.error(`::error::Termine nur teilweise erneuert: Yahoo beantwortete heute ${got} von ${base} Aktien mit bekanntem Termin `
      + `(mindestens ${MIN_ANSWERED * 100} % noetig), ${dated} Antworten tragen einen Termin. Was kam, ist gespeichert; der Rest steht auf dem alten Stand.`);
    process.exitCode = 1;
  }
}
// audit F-A-2026-06-21: guard against (1) silent failure — bare main() let a watchlist
// parse error (or any rejection) die as an unhandled rejection that exits 0 on older Node,
// so CI/cron treated a failed pull as success; now it logs and exits non-zero. And
// (2) auto-run-on-require — without the require.main check, merely require()'ing this
// module (e.g. from a test) kicked off a live Yahoo pull.
if (require.main === module) {
  main().catch(e => { console.error('pull-earnings-dates failed:', e.stack || e.message); process.exit(1); });
}

module.exports = { parseIntEnv, main, resolveEntry, withTimeout, loadPreviousCalendar, isFreshEntry, carryEntryWithoutDate, quoteDate };
