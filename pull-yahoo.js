#!/usr/bin/env node
/**
 * Tag 13: Yahoo-Pull-Skript (v2 — mit yahoo-finance2)
 * ====================================================
 *
 * Liest watchlist.json, pullt für jede ISIN Yahoo-quoteSummary, mappt zu canonicalInput
 * (siehe engine-v7.3) und schreibt JSON-Files pro ISIN in den output-Ordner.
 *
 * Run:
 *   node pull-yahoo.js [--watchlist watchlist.json] [--output ./snapshots] [--rate-limit 1500]
 *
 * Dependencies:
 *   yahoo-finance2 (npm install yahoo-finance2). Yahoo blockt anonyme quoteSummary
 *   seit ~2024; yahoo-finance2 handhabt den Crumb/Cookie-Flow intern.
 *
 * Setup für GitHub-Actions:
 *   - package.json mit yahoo-finance2 als Dependency
 *   - actions/setup-node@v4 + npm ci im Workflow
 *   - rate-limit ≥1500ms gegen Yahoo-403/Blocking
 */

'use strict';

const fs = require('fs');
const path = require('path');

// Tag 133c: data-quality grading (per-snapshot A/B/C/D)
const { gradeSnapshot } = require('./methods/data-quality.js');
// Tag 189: F-DP-052 — atomic FTS-cache + snapshot writes.
const { writeFileAtomic } = require('./lib/atomic-write.js');

// Tag 134: Windows reserved-name sanitization. Continental AG (`CON.DE`) collides
// with the Windows reserved device name CON; the file can't be written on Windows,
// breaking `git checkout` and `git pull` for any Windows developer. Prefix such
// tickers with `_` so the filename is portable. The ticker inside the JSON is
// unchanged — only the on-disk filename differs.
// audit/fix: inline safeSnapshotFilename diverged from lib (writer/reader mismatch on reserved/dotted stems) — use canonical lib/snapshot-fs.js
const { safeSnapshotFilename, isMetadataSnapshot } = require('./lib/snapshot-fs.js');
const { formatSizeFloor, buildSizeExit, mergeSizeExits, sizeExitRunTag, pruneSizeExitReports, quoteStamp, floorExitFault } = require('./lib/size-exits.js');
const { detectNewestQtrSuspect } = require('./lib/newest-qtr-guard.js');
const { detectAnnualCurrencyLeak } = require('./lib/annual-currency-guard.js');
// T322 (W2 2026-09-26): loaded once; a malformed hand table must crash the pull, not silently disable it.
const { loadAdsHandTable, applyAdsHandTable, loadShareCountTable, applyShareCountTable } = require('./lib/ads-hand-table.js');
const ADS_HAND_TABLE = loadAdsHandTable();
// Tag 1397: issuer share counts for lines Yahoo prices with a wrong count (same two write sites).
const SHARE_COUNT_TABLE = loadShareCountTable();
const { applyMarketCapGuard, marketCapFloor, tradingRate, retainStalePriceHold, table: STRICT_SHARE_COUNT_TABLE } = require('./lib/market-cap-guard.js');
const { sizeExitRunDay } = require('./lib/size-exits.js');
const { loadStatementCurrencyTable, statementFactor, statementRowPending, holdStatementSeries } = require('./lib/statement-currency-hand-table.js');
const STATEMENT_CCY_TABLE = loadStatementCurrencyTable();
const { loadReportingCurrencyTable, reportingCurrencyFill, applyReportingRowHold, reportingRowPending, relabelGuessedCurrency, keepHoldClock, holdRow, heldCounters } = require('./lib/reporting-currency-hand-table.js');
const REPORTING_CCY_TABLE = loadReportingCurrencyTable();
// Validate before any pull or per-ticker FX catch can run.
const yahooQ4 = require('./lib/yahoo-q4-known-cases.js');
/**
 * Applies the ADS hand table, else the share-count hand table, to one snapshot and logs the
 * outcome (stale row = WARN; the price-only caller refuses on 'stale' from either table).
 * @param {object} snap Snapshot, mutated in place when corrected.
 * @param {string} ticker Snapshot ticker (table key).
 * @param {number} price ADS price in the marketCap's unit.
 * @returns {{status: string, reason?: string}} Result of applyAdsHandTable.
 */
function _applyAdsHandTable(snap, ticker, price) {
  const r = applyAdsHandTable(snap, ticker, price, ADS_HAND_TABLE);
  if (r.status === 'corrected') _log('INFO', `  ${ticker}: marketCap / ${snap.marketCap.ordinaryPerAds} (ADS hand table) -> ${(snap.marketCap.value / 1e9).toFixed(2)}B`);
  else if (r.status === 'stale') _log('WARN', `  ${ticker}: ADS hand table row STALE, Yahoo value kept: ${r.reason}`);
  if (r.status !== 'no-row') return r;
  // Full pulls pass a native quote; price-only passes its already normalized fresh price.
  const currency = snap.meta?.tradingCurrencyOriginal || snap.meta?.tradingCurrency;
  const rate = snap.meta?.priceCurrency === 'USD' || currency === 'USD' ? 1 : tradingRate(snap.meta || {});
  const priceUsd = Number.isFinite(price) && Number.isFinite(rate) && rate > 0 ? price * rate : null;
  const guarded = applyMarketCapGuard(snap, priceUsd);
  if (guarded.status !== 'no-row' || STRICT_SHARE_COUNT_TABLE[ticker]) return guarded;
  const s = applyShareCountTable(snap, ticker, price, SHARE_COUNT_TABLE);
  if (s.status === 'corrected') _log('INFO', `  ${ticker}: marketCap from issuer share count (share-count hand table) -> ${(snap.marketCap.value / 1e9).toFixed(2)}B`);
  else if (s.status === 'stale') {
    _log('WARN', `  ${ticker}: share-count hand table row STALE, Yahoo value kept: ${s.reason}`);
    console.warn(`::warning::${ticker}: share-count hand table row STALE, Yahoo market cap kept - re-verify configs/share-count-hand-table.json (${s.reason})`);
  }
  if (s.reviewOverdue) console.warn(`::warning::${ticker}: share-count hand table row past reviewBy - re-verify the issuer count in configs/share-count-hand-table.json (row still applied)`);
  return s;
}

/**
 * statementFactor() on the real table, logging a corrected or STALE row (twin of _applyAdsHandTable).
 * @param {object} snap Unconverted snapshot (meta stamped).
 * @param {string} origCurrency Reporting currency the converter uses.
 * @param {number} factor origCurrency -> USD factor.
 * @returns {{factor: number, status: string, series?: string, hold?: boolean}} Statement factor, optional annual-only scope, hold on a stale row.
 */
function _statementFactor(snap, origCurrency, factor) {
  const r = statementFactor(snap, origCurrency, factor, STATEMENT_CCY_TABLE);
  const tk = snap && snap.meta && snap.meta.ticker;
  if (r.status === 'corrected') _log('INFO', `  ${tk}: ${r.series === 'annual' ? 'annual' : 'statement'} series kept in USD (statement-currency hand table), ${origCurrency} factor on financialData${r.series === 'annual' ? ' and quarterly series' : ''}`);
  else if (r.status === 'stale') _log('WARN', `  ${tk}: statement-currency hand table row STALE, ${origCurrency === 'USD' ? 'USD reporting currency, factor 1 kept, nothing withheld' : 'statement series withheld'}: ${r.reason}`);
  return r;
}

let YahooFinance;
try {
  YahooFinance = require('yahoo-finance2').default;
} catch (e) {
  // Fallback: lokale node_modules (z.B. /tmp während Dev)
  try { YahooFinance = require('/tmp/node_modules/yahoo-finance2').default; }
  catch (e2) {
    console.error('FATAL: yahoo-finance2 nicht installiert. Run: npm install yahoo-finance2');
    process.exit(1);
  }
}

// Tag 147: yf-queue concurrency now reads PULL_CONCURRENCY env (same as outer batch).
// Hard-coding 8 made PULL_CONCURRENCY=20 a no-op for actual HTTP parallelism.
const _YF_CONC = parseInt(process.env.PULL_CONCURRENCY || '10', 10);
// Tag 211c: silence yahoo-finance2 schema-validation logging (see
// refresh-universe.js for full rationale). Constructor-level option since
// yahoo-finance2 v3.14.x does not expose setGlobalConfig.
const yf = new YahooFinance({
  suppressNotices: ['yahooSurvey'],
  queue: { concurrency: _YF_CONC },
  validation: { logErrors: false, logOptionsErrors: false },
  // Quick-Win 2026-06-10 (improvement plan): yahoo-finance2 emits a per-call
  // logger.warn that the legacy quoteSummary statement submodules are empty
  // since Nov 2024. We know — the FTS merge IS the primary source — and at
  // 15.7k tickers/run that one warning drowns the pull log. It bypasses
  // suppressNotices (plain logger.warn, not a notice), so filter exactly this
  // message at the logger layer; everything else passes through unchanged.
  logger: {
    info: (...a) => console.log(...a),
    warn: (...a) => {
      if (typeof a[0] === 'string' && a[0].includes('have provided almost no data since Nov 2024')) return;
      console.warn(...a);
    },
    error: (...a) => console.error(...a),
    debug: () => {},
    dir: (obj, opts) => console.dir(obj, opts)
  }
});

// Tag 166: Frequenztrennung — price-only mode for recent snapshots.
// Tickers with existing snapshot < FUNDAMENTALS_MAX_AGE_DAYS get a cheap yf.quote()
// update (~1s) instead of the full quoteSummary+fundamentalsTimeSeries pull (~6 calls, ~5s).
// Composes with Tag 164 staleness-sort: oldest first → full pull, recent → price-only.
const FUNDAMENTALS_MAX_AGE_DAYS = parseInt(process.env.FUNDAMENTALS_MAX_AGE_DAYS || '7', 10);
const FUNDAMENTALS_MAX_AGE_MS = FUNDAMENTALS_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

// audit/fix F3 (2026-06-25): SEPARATE full-pull clock. The price-only fast path
// resets meta.asOf on every daily run, and the price-only eligibility gate reads
// that SAME meta.asOf (age < FUNDAMENTALS_MAX_AGE_MS) — so once a snapshot has the
// current schema, asOf is bumped to "today" each day and the age never crosses 7d,
// meaning a FULL pull (the only path that refreshes annual/metrics/FTS) NEVER runs
// again → fundamentals freeze indefinitely while asOf shows "today". Fix: stamp
// meta.fundamentalsAsOf ONLY on a successful full pull, NEVER touch it in
// _priceOnlyUpdate, and force a full pull when it ages past FUNDAMENTALS_REFRESH_DAYS.
// Lane A 19.09.: ein Ziel-Pull ueber eine Teilliste loeschte das committete _manifest.json
// und schrieb seine eigene Bilanz hinein (n_total 21728 -> 16). Jeder nachgelagerte Job
// — coverage-gate, Merge, Scoring — haette 16 fuer die Tageswahrheit gehalten. Unterhalb
// dieses Anteils am zuletzt bekannten Universum bleibt _manifest.json unberuehrt und die
// Bilanz geht nach _manifest.subset-<version>.json.
const MANIFEST_SUBSET_MIN_SHARE = 0.5;
// Die Regel steht hier und wird exportiert, damit der Waechter sie ausfuehrt statt sie
// nachzubauen (dasselbe Muster wie parseVollPullTicker).
function istTeilmengenLauf(anzahlListe, bekanntesNTotal) {
  const n = Number(anzahlListe), bekannt = Number(bekanntesNTotal);
  if (!Number.isFinite(n) || n < 0) return false;
  // Review 19.09. (KRITISCH): n === 0 gab hier bis eben `false` zurueck und lief damit in den
  // Loeschpfad — die leere Liste ist aber der MAXIMALE Schadensfall, nicht die Ausnahme. Eine
  // abgeschnittene oder leer gefilterte Watchlist haette das Tagesmanifest geloescht und mit
  // n_total 0 ueberschrieben. Kein Lauf ueber null Ticker spricht je fuer das Universum.
  if (!Number.isFinite(bekannt) || bekannt <= 0) return false;   // ohne Nenner nichts zu schuetzen
  return n < MANIFEST_SUBSET_MIN_SHARE * bekannt;
}
let _manifestSubsetTag = null;   // gesetzt in main(), gelesen an der Schreibstelle
let _manifestSchutzUmgangen = null;  // Grund, falls das Altmanifest nicht lesbar war
// Sweep 24.10.: ONE path rule for every slim-manifest write. The incremental flush wrote a
// hard-coded _manifest.json and overwrote the daily manifest on a subset run, while the log
// said it stays untouched. Guard: tests/manifest-teilmenge.test.js runs the real main().
function _slimManifestPath(outputDir) {
  return path.join(outputDir, _manifestSubsetTag
    ? '_manifest.subset-' + _manifestSubsetTag + '.json'
    : '_manifest.json');
}
const _sizeExits = new Map();
let _sizeExitSnapshotTickers = new Set();
let _sizeExitCheckpoint = null;
const FUNDAMENTALS_REFRESH_DAYS = parseInt(process.env.FUNDAMENTALS_REFRESH_DAYS || '30', 10);
const FUNDAMENTALS_REFRESH_MS = FUNDAMENTALS_REFRESH_DAYS * 24 * 60 * 60 * 1000;

// audit/fix F3-budget (2026-06-25): per-run cap on TIME-based fundamentals-stale
// forced full pulls. The F3 fix forces a slow full pull whenever fundamentalsAsOf
// (or fetchedAt) ages past FUNDAMENTALS_REFRESH_DAYS. Because the schema-stale wave
// clustered a large cohort's seed timestamps, that cohort can re-expire together and
// all take the slow full-pull path in ONE run — collapsing n_ok below the coverage
// gate floor (max(2500, total*0.13), a hard CI fail). Since pullAll processes
// oldest-staleness-first, we honor time-based forced fulls only while a per-run
// counter is under budget; once exhausted, the remaining time-stale tickers fall
// back to price-only and are caught next run (still oldest-first). Schema-stale and
// currency-stale forced fulls are correctness-critical and rare — they are NEVER
// budgeted. Generous default so normal runs are unaffected; only a mass re-expiry
// stampede ever hits the cap.
// TASK 0.9 (Pull-Diät): budget cut 4000 → 1500. The full pulls are the run's
// bottleneck (run today: only 1368/23692 finished before the 165-min timeout).
// The budget caps ONLY sole-cause time-based fulls (schema/currency/earnings
// fulls ride free). Lowering it does NOT starve anyone: the oldest-first
// staleness rotation means the 1500 most-overdue tickers refresh each run and
// the rest rotate in over the following days, and the two-stage coverage gate
// now deploys degraded (price-only) results, so a smaller budget no longer
// hard-blocks. Earnings-flagged tickers (new financials) bypass the budget
// entirely via needsFullPull, so freshness where it matters is unaffected.
// ponytail: 1500 sized to fit the 165-min step at the observed full-pull rate,
// raise via env FUNDAMENTALS_REFRESH_BUDGET if the step grows or speeds up.
const FUNDAMENTALS_REFRESH_BUDGET = (() => {
  const v = parseInt(process.env.FUNDAMENTALS_REFRESH_BUDGET || '', 10);
  return (Number.isFinite(v) && v >= 0) ? v : 1500;
})();
let _fundamentalsRefreshUsed = 0;   // per-run counter, reset at the top of pullAll
let _fundamentalsRefreshDeferred = 0; // tickers deferred to price-only this run (logged)

// Durchsatz-Diagnose (19.09.2026, Messung agent-reports/daylauf-2026-09-19/throughput.md):
// der Lauf zieht ~274 Voll-Abrufe, davon 135 zeit-basiert, bei einem Budget von 3000 (4,5 %
// genutzt, "none deferred") — waehrend 8.750 von 15.040 Snapshots auf der Platte eine
// fundamentalsAsOf-Uhr aelter als die eigene 30-Tage-Schwelle tragen (58,2 %). Keiner der
// beiden Deckel bremst also; die Frage ist, welche Ticker der Auswahl-Schritt ueberhaupt
// ANBIETET. Diese vier Zaehler messen genau das und aendern das Verhalten nicht:
//   _selYoungEnough        wie viele Ticker das 7-Tage-Tor (youngEnough) passieren
//   _selYoungAndStale      davon: wie viele fundamentalsStaleness().stale liefern
//   _selNotYoungButStale   Ticker, die das Tor NICHT passieren, deren fundamentalsAsOf aber
//                          aelter als FUNDAMENTALS_REFRESH_DAYS ist — die Population, die der
//                          Kandidaten-Mechanismus verstecken wuerde
//   _selNotYoungUnknown    Ticker ohne Tor-Durchgang, bei denen die Uhr nicht lesbar war —
//                          eigener Eimer, damit der Zaehler darueber nie ein Unbekanntes
//                          als "nicht faellig" verbucht (Rueckfallwert-Regel)
let _selYoungEnough = 0;
let _selYoungAndStale = 0;
let _selNotYoungButStale = 0;
let _selNotYoungUnknown = 0;
// EINE Feldliste fuer BEIDE Manifest-Schreiber. In Chunk 2 hat genau diese Klasse zugeschlagen:
// zwei getrennte Feldlisten, und der zweite Schreiber liess die neuen Zahlen still fallen.
function _selectorCounters() {
  return {
    n_sel_young_enough: _selYoungEnough,
    n_sel_young_and_stale: _selYoungAndStale,
    n_sel_not_young_but_stale: _selNotYoungButStale,
    n_sel_not_young_unknown: _selNotYoungUnknown,
  };
}

// TASK 0.11 (Stille-Fehler-Härtung): per-run silent-error counters. Every catch that
// previously SWALLOWED a real error now bumps one of these, so its AUSFALL is countable
// (surfaced in the manifest _silentErrors object + a pullAll summary log — H4/0.7 fail-loud).
// Behaviour is UNCHANGED: a lamp/cache/parse fault still never crashes the pull; it just
// stops being silent. All reset at the top of pullAll. See ledger §0.11.
let _lampErrors = 0;            // lamp/advisory-tally detectors that threw (data stays faithful)
let _needsFullPullThrew = 0;    // needsFullPull hit its (near-unreachable) catch on exotic input
let _corruptYoungSnapshots = 0; // a young cached snapshot failed to JSON.parse (treated as no-cache)
// T182 (Review-Fund 30.08.): der Schema-Melder hatte weder Fehler- noch Trefferzaehler.
// Beides fehlte an derselben Stelle und aus demselben Grund gefaehrlich: ohne Fehlerzaehler
// wird eine geworfene Ausnahme still zu "Schema aktuell" (die teure Richtung - der Snapshot
// wird nie wieder geprueft), ohne Trefferzaehler ist die Wirkung des Fixes im Lauf gar nicht
// sichtbar (149 -> 18 stand nur in einer Handmessung).
let _schemaProbeErrors = 0;   // Melder geworfen und als "aktuell" gewertet
let _schemaStaleCount = 0;    // wie oft der Melder im Lauf gefeuert hat
let _ftsCacheParseErrors = 0;   // an FTS cache file failed to JSON.parse (treated as cache-miss)
// Outage 05.12.2026: tickers whose fresh FTS answer lacked average shares for a year and kept the
// stored average of the same period end (_resolveFTSAnnualShares). Not an error, but must be visible.
let _sharesAverageCarriedTickers = new Set();
// Same outage, answers without any average that still fell back to balance-sheet period-end counts
// although the ticker had stored averages (period ends did not match) or no snapshot at all.
let _sharesBalanceFallbackTickers = new Set();
// Same outage, years whose stored average matched the end day but not the period length: kept as a marked gap.
let _sharesCarryBlockedTickers = new Set();
// Outage 08.12.2026: FTS answers without totalRevenue (_resolveFTSRevenue). Periods, not tickers, so the
// anchor's reject rate per run is visible; kept/filled are board outcomes (_revenueBoardCheck), counted after the
// write; guardRetained/guardPeriods: tickers retained because stored revenue would have moved (review r1 S1, M3).
const _newRevenueOutage = () => ({ tickers: new Set(), kept: 0, filled: 0, guardRetained: 0, guardPeriods: 0, noAnchor: 0,
  anchorMismatch: 0, quoteSummaryMismatch: 0, blocked: 0, uncovered: 0, carryNull: 0, disprovedZero: 0, rejectedExamples: [], guardExamples: [] });
let _revenueOutage = _newRevenueOutage();
// Manifest _silentErrors fields (summed per shard by scripts/merge-shard-manifests.js REVENUE_OUTAGE_COUNTERS).
const _revenueOutageCounters = () => ({ revenueOutageTickers: _revenueOutage.tickers.size, revenueOutageKept: _revenueOutage.kept,
  revenueOutageFilled: _revenueOutage.filled, revenueOutageGuardRetained: _revenueOutage.guardRetained,
  revenueOutageGuardPeriods: _revenueOutage.guardPeriods, revenueOutageNoAnchor: _revenueOutage.noAnchor,
  revenueOutageAnchorMismatch: _revenueOutage.anchorMismatch, revenueOutageQuoteSummaryMismatch: _revenueOutage.quoteSummaryMismatch,
  revenueOutageBlocked: _revenueOutage.blocked, revenueOutageUncovered: _revenueOutage.uncovered, revenueOutageCarryNull: _revenueOutage.carryNull,
  revenueOutageDisprovedZero: _revenueOutage.disprovedZero });
let _snapshotDeleteErrors = 0;  // stale snapshot/cache could not be removed
// Tag 645 (Review-Fund silent-failure-hunter): eine geglueckte yahoo_symbol-Reparatur
// (Schraegstrich vor .MX entfernt) loggt zwar WARN, ging aber sonst in ~21k
// INFO-Zeilen pro Lauf unter. Gleicher Zaehler-Mechanismus wie corruptYoung/etc.,
// damit die Reparatur auch im Manifest/Tally sichtbar bleibt, nicht nur im Log.
let _symbolsNormalized = 0;     // yahoo_symbol wurde vor dem Pull automatisch repariert
// F-CGPT-012 (P1-Welle 9, 10.08.2026): der Checkpoint-Schreiber des inkrementellen
// Manifests fing jeden Schreibfehler mit einer WARN-Zeile ab, ohne Zaehler. Ein dauerhaft
// scheiterndes Checkpoint-Schreiben (OneDrive-Lock, AV-Scanner, volle Platte) blieb damit
// unzaehlbar — ein timeout-getoeteter Lauf hinterlaesst dann ein VERALTETES Manifest, das
// wie ein frisches aussieht. Bewusst KEIN throw: transiente Schreibfehler duerfen den Pull
// nicht killen, und der finale Manifest-Write stirbt bei einem dauerhaften Problem laut.
let _manifestCheckpointErrors = 0;
let _unparseableTimeAnchors = 0;
let _unparseableTimeAnchorsDue = 0;
let _ftsPartialTickers = 0;
let _ftsFailedSeries = 0;
// Nachzug Tag 622 (Review-Fund MITTEL): der Fall "alle vier Serien kamen erfolgreich,
// aber LEER" wirft nicht und hat failedSeries === 0 — er loeste das
// fundamentalsIncomplete-Verhalten aus, wurde aber nirgends gezaehlt oder gemeldet.
let _ftsAllEmptyTickers = 0;
// FN-2 (_COURT-FTI-NULLWERTE-2026-09-02, blockierend): der Null-GP-Guard zaehlt, was er
// loescht — je Lauf, aufgeschluesselt nach Boersen-Suffix und Sektor. Grundlinie zum
// Vergleichen (gemessen 02.09.2026): 2.014 von 15.040 Snapshots = 13,4 %, diffus ueber
// 20+ Boersen, keine ueber 50 % (US 17,1 · AX 25,6 · MI 15,8 · DE 15,0 · T 12,4 · SZ 2,1).
// Ein Delta von mehreren hundert in EINEM Vintage ist die Ausfall-Signatur (Anbieter-
// Ausfall oder Mapper-Regression, Kipp-Bedingung K2) und muss am Lauf sichtbar sein —
// nicht als Stille. Ohne diesen Zaehler waere Fix 2 genau die Verbergung, gegen die er
// gebaut ist: vorher erzeugte ein Massenausfall sichtbare Score-Krater (GM=0 →
// marginLevel 0,0), nachher nur noch einen leisen Achsen-Drop mit renorm.
let _gpZeroCodingRows = 0;
let _gpZeroCodingBySuffix = Object.create(null);
let _gpZeroCodingBySector = Object.create(null);
// Boersen-Suffix aus dem Yahoo-Symbol: alles nach dem letzten Punkt, sonst 'US' (die
// US-Notierungen tragen kein Suffix). Bewusst hier und nicht in normalizeRegion: die
// Grundlinie oben ist ueber SUFFIXE gemessen, nicht ueber Waehrungsregionen.
function _boersenSuffix(ticker) {
  const t = String(ticker || '');
  const i = t.lastIndexOf('.');
  return i > 0 ? t.slice(i + 1) : 'US';
}
// FN-3: WELCHER Zaehler fuer die gespeicherte Zeile gilt — der des Gewinners, nie der des
// Verlierers. Eigene Funktion, damit der Waechter genau diesen Zweig AUSFUEHRT statt ihn
// als Schreibmuster im Quelltext zu suchen. FTI ist der Lehrfall in die eine Richtung
// (QS genullt, FTS gewinnt, FTS-GP beim Anbieter echt leer -> KEIN Marker), UMAC in die
// andere (QS gewinnt mit der genullten Reihe -> Marker).
function _gpZeroCodingOfWinner(winnerIsFts, ftsYears, qsYears) {
  return (winnerIsFts ? (ftsYears || 0) : (qsYears || 0));
}
function _recordGpZeroCoding(ticker, sector) {
  _gpZeroCodingRows++;
  const suf = _boersenSuffix(ticker);
  _gpZeroCodingBySuffix[suf] = (_gpZeroCodingBySuffix[suf] || 0) + 1;
  const sec = sector || 'unbekannt';
  _gpZeroCodingBySector[sec] = (_gpZeroCodingBySector[sec] || 0) + 1;
}

// ─── A' (Master-Ratifikation 05.09.2026): Bruttogewinn = Umsatz − COGS, wo Yahoo ihn nicht liefert ───
// Anlass FTI (Anker orchestrator-2026-09-05-tag N13): quoteSummary kodiert grossProfit UND
// costOfRevenue als 0, fundamentalsTimeSeries liefert keinen grossProfit, aber costOfRevenue —
// rev − COGS reproduziert FTIs alte GP-Werte exakt (2.181,4 / 1.723,1 / 1.274,1 / 896,3 Mio).
// Abnahme 05.09.: 30 Ticker, 120 Jahre mit berichtetem GP, 120/120 innerhalb 0,5 % (max 0,003 %).
// REGELN, alle Pflicht (Ratifikationstext): nur wenn annualGP[i] null ODER literal 0 (0-kodiert);
// Umsatz UND COGS am selben Index (= dieselbe Zeile derselben Quelle) vorhanden und > 0; COGS <=
// Umsatz, sonst bleibt null und wird gezaehlt; ein berichteter Wert != 0 wird NIE ueberschrieben;
// jeder abgeleitete Wert traegt source GP_DERIVED_SOURCE; Laengen-Mismatch = keine Ableitung
// (fail-closed). Die Funktion ZAEHLT, was sie tut (FN-2-Muster), exportiert fuer den Waechter.
const GP_DERIVED_SOURCE = 'derived_rev_minus_cogs';
let _gpDerivedRows = 0;
// T200: wie oft hat die Schema-Regel die Bilanzreihe entschieden (statt der Zaehlung)?
// Gezaehlt, nie still — sonst weiss niemand, ob der Zweig ueberhaupt je greift.
let _balanceSchemaWins = 0;
let _gpDerivedRejected = 0;
let _gpDerivedSkipped = 0;   // Laengen-Mismatch (Cache-Treffer ohne COGS o. ae.) — gezaehlt, nie still
let _ftsLeadingEmptyDropped = 0;   // 06.09.: fuehrende leere FTS-Quartale (Ende ohne Werte), je Lauf gezaehlt
function _deriveGrossProfitFromCogs(annualRev, annualGP, annualCogs) {
  const out = { derived: 0, rejected: 0 };
  if (!Array.isArray(annualRev) || !Array.isArray(annualGP) || !Array.isArray(annualCogs)) return out;
  if (annualRev.length !== annualGP.length || annualCogs.length !== annualRev.length) return out;
  const v = (x) => (x == null ? null : (typeof x === 'number' ? x : x.value));
  for (let i = 0; i < annualGP.length; i++) {
    const gp = v(annualGP[i]);
    if (Number.isFinite(gp) && gp !== 0) continue;                      // berichtet: nie ueberschreiben
    const rev = v(annualRev[i]);
    const cogs = v(annualCogs[i]);
    if (!(Number.isFinite(rev) && rev > 0 && Number.isFinite(cogs) && cogs > 0)) continue;
    if (cogs > rev) { out.rejected++; continue; }                        // Identitaet verletzt: bleibt null
    annualGP[i] = { value: rev - cogs, source: GP_DERIVED_SOURCE };
    out.derived++;
  }
  return out;
}

// Nachzug Tag 622 (Review-Fund HOCH): meta.fundamentalsIncomplete schlaegt die
// ganze Anker-Kette. Ein Vollabruf, dessen vier FTS-Serien alle LEER kamen, hat
// keine frischen Fundamentaldaten geschrieben — aber er hat meta.fetchedAt/asOf
// gerade frisch gestempelt. Tag 621 loeschte nur meta.fundamentalsAsOf, worauf
// beide Verbraucher auf genau diesen frischen fetchedAt zurueckfielen: der
// luecken hafte Snapshot galt 30 Tage als voll-frisch, der Fix neutralisierte
// sich selbst. Deshalb das explizite Flag VOR den Zeitankern.
function fundamentalsStaleness(meta, now = Date.now()) {
  if (meta && meta.fundamentalsIncomplete === true) return { stale: true, unparseable: false };
  const candidates = meta ? [meta.fundamentalsAsOf, meta.fetchedAt] : [];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const parsed = new Date(candidate).getTime();
    if (Number.isFinite(parsed)) return { stale: (now - parsed) > FUNDAMENTALS_REFRESH_MS, unparseable: false };
  }
  return { stale: true, unparseable: true };
}

// Durchsatz-Diagnose (19.09.2026): der Voll-Abruf-Stempel eines Snapshots, ohne die Datei ganz zu
// parsen. Kopf-Leseweite 4096 Bytes, weil `fundamentalsAsOf` am Live-Bestand spaetestens bei Byte
// 1.331 steht (gemessen ueber 400 Snapshots, 0 Fehltreffer) — dreifache Reserve. `null` heisst
// ausdruecklich "nicht lesbar", nie "nicht faellig": der Aufrufer verbucht das in einem eigenen
// Eimer. Steht NICHT im Entscheidungspfad; kein Voll-Abruf haengt an dieser Zahl.
function fundamentalsAsOfAgeFromFile(fp, now = Date.now()) {
  const head = readFileHead(fp, 4096);
  if (head == null) return null;
  const m = head.match(/"fundamentalsAsOf"\s*:\s*"([^"]+)"/);
  if (!m) return null;
  const ms = new Date(m[1]).getTime();
  if (!Number.isFinite(ms)) return null;
  return now - ms;
}

// T325 (Merge-Desk-Fund an PR #323, 19.09.2026): der Dateikopf-Leser. Das alte Muster
// openSync -> readSync -> closeSync INNERHALB eines try/catch LECKT den Handle, sobald readSync
// wirft: der catch kehrt zurueck, ohne zu schliessen. Auf OneDrive ist das der Normalfall und
// nicht die Ausnahme — eine Cloud-Platzhalter-Datei scheitert genau beim Lesen. In der
// Ticker-Schleife ist das ein Handle pro Ticker, bis EMFILE den Lauf killt. Eine DIAGNOSE darf
// den Lauf niemals umbringen, deshalb steht das Schliessen in einem finally.
// Derselbe Fehler stand seit Tag 166 im Produktionspfad `_getExistingSnapshotAge` (jeder Ticker,
// jeder Lauf) — beide Aufrufer gehen jetzt durch DIESE Funktion, damit es nur eine Stelle gibt.
// `null` heisst durchgehend "nicht lesbar", nie 0 und nie "nicht faellig".
function readFileHead(fp, bytes) {
  let fd = null;
  try {
    if (!fs.existsSync(fp)) return null;
    const buf = Buffer.alloc(bytes);
    fd = fs.openSync(fp, 'r');
    const read = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.toString('utf8', 0, read);
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* ein zweites Scheitern darf den Lauf nicht kippen */ }
    }
  }
}

// Welcher Diagnose-Eimer eine Zeile trifft. Rein, damit die Zuordnung pruefbar ist, ohne den
// Abruf zu fahren. `ageMs` ist die asOf-Uhr (die der Preis-Pfad taeglich zuruecksetzt),
// `fundamentalsAgeMs` die separate Voll-Abruf-Uhr.
//   'young'    -> passiert das Tor, wird von der Staleness-Probe gesehen
//   'overdue'  -> jenseits des Tors UND ueberfaellig: die Population, die der Kandidaten-
//                 Mechanismus verstecken wuerde
//   'unknown'  -> jenseits des Tors, Uhr nicht lesbar (nie als 'nicht faellig' verbucht)
//   'none'     -> kein Snapshot vorhanden: es gibt nichts zu verstecken
function selectorBucket(ageMs, fundamentalsAgeMs,
                        maxAgeMs = FUNDAMENTALS_MAX_AGE_MS, refreshMs = FUNDAMENTALS_REFRESH_MS) {
  if (ageMs == null) return 'none';
  if (ageMs < maxAgeMs) return 'young';
  if (fundamentalsAgeMs == null) return 'unknown';
  return fundamentalsAgeMs > refreshMs ? 'overdue' : 'young-enough-clock';
}

function ftsFailureSummary(fts) {
  const keys = ['annualFin', 'quarterlyFin', 'annualCash', 'annualBs'];
  const failedSeries = Number(fts && fts._failedSeries) || 0;
  return { failedSeries, allEmpty: keys.every(k => !Array.isArray(fts && fts[k]) || fts[k].length === 0) };
}

function _removeStaleFiles(paths, ticker, unlinkSync = fs.unlinkSync) {
  const failed = [];
  for (const filePath of paths) {
    if (!fs.existsSync(filePath)) continue;
    try { unlinkSync(filePath); }
    catch (e) {
      _snapshotDeleteErrors++;
      failed.push({ path: filePath, error: e && e.message || String(e) });
      _log('WARN', `  ${ticker}: stale Datei konnte nicht entfernt werden (${filePath}): ${e && e.message || e}`);
    }
  }
  return failed;
}

// TASK 0.11: run a non-fatal "lamp"/advisory detector safely. On throw: count it
// (run-level _lampErrors + per-snapshot meta._lampErrors, so the offending ticker is
// self-describing), log a WARN, and CONTINUE — a lamp must never break the pull, but its
// failure is now LOUD instead of silent. Values stay faithful; Loop-B disposition unchanged.
function runLamp(name, meta, fn) {
  try { fn(); }
  catch (e) {
    _lampErrors++;
    if (meta && typeof meta === 'object') {
      meta._lampErrors = (meta._lampErrors || 0) + 1;
      (meta._lampErrorNames = meta._lampErrorNames || []).push(name);
    }
    _log('WARN', `lamp '${name}' threw (non-fatal, data faithful): ${e && e.message}`);
  }
}

function _applyCurrencyConsistencyGuard(canonical) {
  const result = detectAnnualCurrencyLeak(canonical);
  if (result.suspect && canonical && canonical.meta) {
    canonical.meta._annualCurrencyLeakSuspect = true;
    canonical.meta._annualCurrencyLeakReason = result.reason;
    canonical.meta._currencyInconsistencySuspect = true;
    canonical.meta._currencyInconsistencyReason = result.reason;
  }
  return result;
}

// Market-cap floor (USD). Env-configurable so a wider universe sweep — e.g.
// "screen every US company" — can lower it without a code edit, and so the
// local fill-pull, scoring and export share the daily 800M default from
// configs/market-cap-floors.json. Explicit MIN_MCAP_USD overrides remain supported.
// Used by BOTH the price-only floor and the full-pull floor.
const MIN_MCAP_USD = marketCapFloor(process.env);
// The small-cap merge job runs without MIN_MCAP_USD; its store has this floor.
const SMALLCAP_FLOOR_USD = require('./configs/market-cap-floors.json').smallcapUsd;

// audit fix BH-047: a single not-found response (transient 404 / momentarily-empty
// fundamentals) must not permanently delist a ticker — the very next daily
// prune-watchlist run removes anything flagged meta.delisted, irreversibly. Require
// NOT_FOUND_DELIST_STREAK consecutive not-found runs before flagging.
const NOT_FOUND_DELIST_STREAK = parseInt(process.env.NOT_FOUND_DELIST_STREAK || '2', 10);

/**
 * Tag 466 — die Ueberspring-Entscheidung der Small-Cap-Eigentumsgrenze, als reine Funktion
 * herausgezogen (gleiches Muster wie nextNotFoundState darunter: pruefbar ohne Platte).
 *
 * WARUM DAS EINEN EIGENEN WAECHTER BRAUCHT: an genau dieser Bedingung haengt, ob eine Firma,
 * die ueber die Bandgrenze waechst, im Hauptboard sichtbar ist. Die aeltere Fassung lautete
 * "steht auf der Small-Cap-Liste -> ueberspringen" und machte Aufsteiger bis zu eine Woche
 * unsichtbar. Tag 456 hat das auf "steht drauf UND hat KEINE eigene Kursdatei" verschaerft.
 *
 * Der Unterschied ist von aussen unsichtbar: beide Fassungen laufen gruen, beide melden
 * plausible Zahlen. Erst am 27.07. wurde am CI-Bestand nachgemessen, dass mit der neuen
 * Bedingung NULL von fuenf Aufsteigern uebersprungen werden — vorher waeren es fuenf gewesen.
 * Ohne Waechter faellt ein Rueckbau also niemandem auf, und die Luecke kaeme lautlos zurueck.
 * Festgenagelt in tests/smallcap-eigentumsgrenze.test.js.
 */
function ueberspringtSmallcapTicker({ aufSmallcapListe, hatSnapshot }) {
  if (!aufSmallcapListe) return false;   // gehoert dem Hauptlauf — immer ziehen
  return !hatSnapshot;                   // ohne eigene Kursdatei holt sie der Small-Cap-Lauf
}

// audit fix BH-047: pure decision extracted so it's unit-testable without touching disk.
function nextNotFoundState(existingMeta) {
  const streak = ((existingMeta && existingMeta.notFoundStreak) || 0) + 1;
  return { streak, delisted: streak >= NOT_FOUND_DELIST_STREAK };
}

// F-DP-006 + daily-pull run 48287011859 (2026-12-09): Node's built-in fetch (undici) rejects with
// a TypeError 'fetch failed' (connect/reset/DNS/TLS) or 'terminated' (socket closed mid-body,
// cause code UND_ERR_SOCKET) on transient network errors; the real error is in e.cause. That is
// NOT a mapper bug; counting it as one exits 1, drops the shard manifest and marks the merged
// manifest partial. Mapping code never sets a cause, so the exact message PLUS a cause is the
// network signature; the same message without a cause stays 'mapper-bug'. Returns 'network' /
// 'mapper-bug' / null (= fall through to the message-regex classes).
function classifyThrownError(e) {
  if (!e || !e.constructor) return null;
  const n = e.constructor.name;
  if (n === 'TypeError' && e.cause && (e.message === 'fetch failed' || e.message === 'terminated')) return 'network';
  return (n === 'TypeError' || n === 'ReferenceError') ? 'mapper-bug' : null;
}

// audit fix BH-042: pure decision extracted so it's unit-testable without a yf mock.
function shouldRetryKosdaq(stock, errClass) {
  return errClass === 'not-found' && !!(stock && stock.suffixUnsure) && !stock._kqRetried
    && /\.KS$/i.test((stock && stock.yahoo_symbol) || '');
}

// W7 night run 2026-09-26 (cause 3): the TMX listing file carries only the root
// ("BIP", "TECK"), so discovery/tsx-ca.js builds "BIP.TO" where Yahoo lists the
// security as "BIP-UN.TO" (units) or "TECK-B.TO" (share class). Run 36227380588:
// 118 bare .TO/.V rows failed, 100 quote under one of these suffixes. Discovery
// cannot know the suffix without a Yahoo call, so the fix sits here, next to the
// KOSDAQ retry. Fixed order (used only as tie-break): UN, B, A, X, U.
const CA_CLASS_SUFFIXES = ['UN', 'B', 'A', 'X', 'U'];
const CA_BARE_RE = /^([A-Z0-9]+)\.(TO|V)$/;

function shouldRetryCaClass(stock, errClass) {
  return (errClass === 'not-found' || errClass === 'schema-fail') && !!stock && !stock._caRetried
    && CA_BARE_RE.test(String(stock.yahoo_symbol || '').toUpperCase());
}

function caClassCandidates(symbol) {
  const m = CA_BARE_RE.exec(String(symbol || '').toUpperCase());
  return m ? CA_CLASS_SUFFIXES.map(s => `${m[1]}-${s}.${m[2]}`) : [];
}

// Class choice rule: of the variants Yahoo quotes, take the main line =
// (1) a line Yahoo reports a marketCap for beats one without (some USD "-U"
// lines carry marketCap 0, e.g. HOT-U.TO), then (2) highest 3-month average
// traded value (averageDailyVolume3Month x regularMarketPrice); ties fall back
// to CA_CLASS_SUFFIXES order. Returns null if the bare symbol itself quotes (a
// working symbol is never swapped) or no variant quotes.
// ponytail: traded value compares a USD "-U" line with a CAD line unconverted.
// Measured 2026-09-26 on the 100 resolved rows: converting CAD->USD flips no
// pick (closest: QETH 98k CAD vs 58k USD). Convert via fx if a pick ever sits
// within the CAD/USD rate.
// Same-company check: when the watchlist row carries a name, a variant only
// counts if the first word of that name is a word of Yahoo's long/short name
// (a reused TSX root must not point the old ticker at a new issuer).
const _caNameWords = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
function _caSameIssuer(expectedName, q) {
  const first = _caNameWords(expectedName)[0];
  if (!first) return true; // ponytail: no watchlist name -> no check (tsx rows always carry one)
  return _caNameWords(`${q.longName || ''} ${q.shortName || ''}`).includes(first);
}
function pickCaClassLine(baseSymbol, quotes, expectedName) {
  const bySym = new Map((quotes || []).filter(q => q && q.symbol).map(q => [String(q.symbol).toUpperCase(), q]));
  if (bySym.has(String(baseSymbol || '').toUpperCase())) return null;
  let best = null, bestMcap = -1, bestVal = -1;
  for (const sym of caClassCandidates(baseSymbol)) {
    const q = bySym.get(sym);
    if (!q || !(q.regularMarketPrice > 0) || !_caSameIssuer(expectedName, q)) continue;
    const hasMcap = q.marketCap > 0 ? 1 : 0;
    const val = (q.averageDailyVolume3Month > 0 ? q.averageDailyVolume3Month : 0) * q.regularMarketPrice;
    if (hasMcap > bestMcap || (hasMcap === bestMcap && val > bestVal)) { best = sym; bestMcap = hasMcap; bestVal = val; }
  }
  return best;
}

// One batch quote (bare symbol + all variants) -> chosen line or null.
// quoteFn(symbols) must resolve to Yahoo quote objects (missing symbols omitted).
async function resolveCaClassSymbol(stock, errClass, quoteFn) {
  if (!shouldRetryCaClass(stock, errClass)) return null;
  const quotes = await quoteFn([stock.yahoo_symbol, ...caClassCandidates(stock.yahoo_symbol)]);
  return pickCaClassLine(stock.yahoo_symbol, Array.isArray(quotes) ? quotes : [], stock.name);
}

// The catch-block step of processOne: returns the stock row to retry with (same
// ticker/snapshot file, resolved yahoo_symbol), { probeFailed: true } when the
// Yahoo probe itself threw, or null. Only a failing bare
// symbol is probed; original and resolved symbol are both logged and the repair
// is counted in symbolsNormalized (manifest _silentErrors).
// ponytail: the resolved symbol is not written back to watchlist.json (same
// trade-off as the KOSDAQ retry) — ~3 extra requests per affected ticker per run
// (~100 tickers). Persist yahoo_symbol at discovery if that ever matters.
async function caClassRetryStock(stock, errClass, quoteFn = (syms) => _gatedQuote(syms, stock.ticker + '/ca-class')) {
  if (!shouldRetryCaClass(stock, errClass)) return null;
  let pick = null;
  try {
    pick = await resolveCaClassSymbol(stock, errClass, quoteFn);
  } catch (e) {
    _log('WARN', `  ${stock.ticker}: TSX class/unit probe failed (${e.message}) — keeping ${stock.yahoo_symbol}`);
    return { probeFailed: true };
  }
  if (!pick) {
    _log('INFO', `  ${stock.ticker}: no TSX class/unit line quotes for ${stock.yahoo_symbol} (tried ${caClassCandidates(stock.yahoo_symbol).join(', ')})`);
    return null;
  }
  _log('WARN', `  yahoo_symbol aufgeloest (TSX class/unit): "${stock.yahoo_symbol}" -> "${pick}" (${stock.ticker}, ${errClass})`);
  _symbolsNormalized++;
  return Object.assign({}, stock, { yahoo_symbol: pick, _caRetried: true });
}

// Tag 645 (belegter Datenfehler 19.08.2026): 47 mexikanische Ticker fragten Yahoo
// mit einem Schraegstrich vor der Klassen-/Serien-Kennung an (z.B. "GFNORTE/O.MX"),
// den Yahoo nicht kennt -> 404 bei jedem Pull. Live verifiziert: "GFNORTEO.MX" (ohne
// Schraegstrich) trifft ("Grupo Financiero Banorte, Equity"), "GFNORTE/O.MX" trifft
// nicht. Chirurgisch eng: NUR ein Schraegstrich unmittelbar vor der .MX-Endung wird
// entfernt. Jede andere Boerse/Kennung (inkl. .KS/.KQ, US-Dash-Formen) laeuft
// unveraendert durch — im ganzen aktuellen watchlist.json kommt "/" ausschliesslich
// in .MX-Kennungen vor (grep-verifiziert, 47/47 Treffer), ein breiterer Guard waere
// unbelegt. EIN Punkt (processOne, s.u.), durch den jeder Yahoo-Aufruf dieser Datei
// laeuft (quoteSummary, quote, FTS) — kein Guard pro Aufrufer.
function normalizeYahooSymbol(symbol) {
  if (typeof symbol !== 'string') return symbol;
  if (!/\.MX$/i.test(symbol)) return symbol;
  // audit fix (silent-failure-hunter, Tag 645): the belegter Fall always has
  // EXACTLY ONE slash (e.g. "GFNORTE/O.MX", "CEMEX/CPO.MX" — never adjacent to
  // ".MX" itself, always somewhere before it). A blind global replace() would
  // have silently collapsed an unknown MULTI-slash shape into a guessed symbol
  // that could resolve to a DIFFERENT company — exactly the "silently pulls the
  // wrong company's data" failure mode this project fears most. So: only touch
  // the single-slash shape that is actually verified; anything else (0 or 2+
  // slashes) passes through untouched and keeps failing loud as a 404, same as
  // before this fix.
  const slashCount = (symbol.match(/\//g) || []).length;
  if (slashCount !== 1) return symbol;
  return symbol.replace('/', '');
}

// Modules die wir brauchen für canonicalInput-Mapping
const MODULES = [
  'summaryDetail',                      // marketCap, priceToSalesTrailing12Months, forwardPE, trailingPE
  'financialData',                      // profitMargins, operatingMargins, grossMargins, freeCashflow, totalRevenue, revenueGrowth
  'defaultKeyStatistics',               // sharesOutstanding, beta, enterpriseValue
  'incomeStatementHistory',             // annual rev/OpInc/NetInc/grossProfit
  'balanceSheetHistory',                // cash, debt, totalAssets
  'cashflowStatementHistory',           // OpCash, capex
  'incomeStatementHistoryQuarterly',    // quartal-rev/OpInc — für Acceleration-Detection
  'price',                              // currency, exchange
  'assetProfile',                       // sector, industry
  'insiderTransactions',                // Tag 137: Form 4 insider buy/sell activity
  'earningsTrend',                      // Tag 211h: epsRevisions per period — activates analyst-revision-breadth
  // Tag 220c (audit F-219c-F6 MEDIUM): majorHoldersBreakdown — institutionsPercentHeld,
  // institutionsCount, insidersPercentHeld. Free fallback for institutional-ownership-13f
  // when the SEC 13F by-ticker cache is missing or hasn't been refreshed yet.
  'majorHoldersBreakdown',
  // Tag 220c (audit F-219c-F7 MEDIUM): earningsHistory — last 4 quarters with
  // epsActual / epsEstimate / epsDifference / surprisePercent / quarter.
  // Exposed via stock.external.earningsHistory; no new method (data lake build).
  'earningsHistory'
];

// ─── Task 0.13 (Tag 288): Schema-Salvage für falsch-negative Validator-Rejects ──
// Befund 0.12/0.13: 1.126 LEBENDE Ticker (ADYEN.AS, 4188.T Mitsubishi Chemical,
// 5101.T Yokohama Rubber, ALOT, …) scheiterten client-seitig am strikten
// yahoo-finance2-Schema: Yahoo lässt in earningsHistory.history[i] die Keys
// epsActual/epsEstimate/epsDifference/surprisePercent für Quartale ohne
// Estimate/Actual GANZ WEG (typisch JP/EU-Titel), das Schema verlangt die Keys
// aber als required (number|null — identisch bis v3.15.4, Library-Update fixt
// nichts). Ein Loch im unkritischen Enrichment-Modul riss so den kompletten
// 13-Module-Payload ab → Ticker zählte als schema-fail, obwohl Kurs, MCap und
// Jahres-GuV vollständig da sind.
//
// Vorsicht F-A-2026-06-21 (audit-reports/2026-06-21-round1-raw-findings.json,
// A-pull-yahoo-02-Verdict) bleibt gewahrt — validateResult wird NICHT (auch
// nicht per Call) abgeschaltet: der Validator läuft unverändert und wirft
// weiter; die {raw,fmt}→Number/Date-Koerzierung passiert in-place VOR dem
// Throw (empirisch verifiziert 2026-07-10: e.result trägt plain numbers +
// echte Date-Instanzen). Gerettet wird NUR, wenn alle drei Bedingungen halten:
//   1. ALLE Validator-Fehler liegen in SALVAGEABLE_MODULES — Enrichment-Module,
//      deren Konsumenten (_v/_y/_normTxTs) ohnehin defensiv unwrappen/nullen.
//      Fehler in price/summaryDetail/financialData/Statements → weiter Reject.
//   2. Ein whitelisted Modul mit einem ANDEREN Fehler als "Missing required
//      properties" (z. B. Typ-Mismatch à la Issue #839) wird KOMPLETT aus dem
//      Payload entfernt (fehlendes Modul = null bei allen Konsumenten). Es
//      bleibt also nie schema-invalides Material im geretteten Payload —
//      Löcher bleiben Löcher, Müll fliegt raus.
//   3. Pflichtfeld-Check: price.regularMarketPrice finite > 0 UND
//      price.currency non-empty string. Das lasttragende Paar (Kurs = Herz des
//      Snapshots, currency treibt die gesamte FX-Skalierung). Eine leere Hülle
//      / ein kaputter Payload bleibt ein Fail.
const SALVAGEABLE_MODULES = new Set([
  'earningsHistory', 'earningsTrend', 'insiderTransactions', 'majorHoldersBreakdown'
]);
function salvageValidationReject(e) {
  if (!e || e.name !== 'FailedYahooValidationError') return null;
  const res = e.result;
  const errs = e.errors;
  if (!res || typeof res !== 'object' || !Array.isArray(errs) || errs.length === 0) return null;
  const seen = new Set();
  const dropModules = new Set();
  for (const err of errs) {
    const mod = String((err && err.instancePath) || '').split('/')[1] || '';
    if (!SALVAGEABLE_MODULES.has(mod)) return null; // Fehler außerhalb Enrichment → echter Fail
    seen.add(mod);
    if (!/^Missing required propert/.test(String((err && err.message) || ''))) dropModules.add(mod);
  }
  const p = res.price;
  const px = p && p.regularMarketPrice;
  if (!p || !Number.isFinite(px) || px <= 0) return null;
  if (typeof p.currency !== 'string' || p.currency.length === 0) return null;
  for (const m of dropModules) delete res[m];
  return { result: res, salvagedModules: [...seen].sort() };
}

// ─── Logger ───────────────────────────────────────────────────────


// Tag-87c / Tag-133b: FX-Rates für Currency-Conversion (USD-base).
// Live-Rates aus fx-rates.json (refresh-fx.js Workflow-Step) wenn vorhanden + frisch (≤14d).
// Fallback: hardgecodete Tabelle (kann Monate stale sein — flagged via _log WARN).
// F-DQ-007 (Tag 188): FX_FALLBACK expanded to match refresh-fx.js CURRENCIES list.
// One missed CI run >14 days ago previously left TRY/IDR/EM tickers silently
// fxConversionFailed (no rate at all → meta.fxRateApplied=null) — universe
// effectively shrank without alarm. Hardcoded fallbacks are stale 2026-Q1 ish;
// flagged via FX_PROVENANCE='fallback-hardcoded' so downstream code can warn.
const FX_FALLBACK = {
  USD: 1.0, EUR: 1.08, GBP: 1.27, CHF: 1.10,
  SEK: 0.095, NOK: 0.092, DKK: 0.145,
  JPY: 0.0067, HKD: 0.128, CNY: 0.139,
  AUD: 0.65, CAD: 0.74, KRW: 0.00074, INR: 0.012,
  TWD: 0.031, BRL: 0.20, MXN: 0.058, ZAR: 0.054,
  SGD: 0.74,
  // F-DQ-007 additions — currencies refresh-fx now fetches but FX_FALLBACK lacked.
  PLN: 0.25, TRY: 0.029, THB: 0.029, IDR: 0.000063,
  MYR: 0.22, PHP: 0.018, VND: 0.000040, CZK: 0.044,
  HUF: 0.0028, RON: 0.22, AED: 0.27, SAR: 0.27,
  QAR: 0.27, ILS: 0.27
};
// V-SK-001 (Hard Review 2026-07-31): single source of truth for "is this a usable
// FX rate". Zero, negative, non-finite (NaN/Infinity), or non-numeric values must
// never be trusted as a conversion factor — a 0 rate zeros out marketCap/financials,
// a negative rate flips their sign, both silently, both with fxConverted:true.
function _isValidFxRate(r) {
  return typeof r === 'number' && Number.isFinite(r) && r > 0;
}
// Review-Nachzug (09.08.2026, Befund C): dieselbe Sache stand in ZWEI unverknuepften
// Schreibweisen im Code — 'fallback-hardcoded' als INTERNER Herkunfts-Code und
// 'hardcoded-fallback' als EXTERNER Snapshot-Marker, den scripts/watch-fx-sanity.js
// zeichengenau vergleicht. Ein Dreher in einer der beiden Zeichenketten haette den
// Betriebs-Alarm STUMM gestellt, ohne dass irgendein Test rot geworden waere. Ab jetzt
// je Seite genau EINE Definition; der Waechter importiert den Marker aus dieser Datei
// statt ein eigenes Literal zu fuehren.
const FX_PROVENANCE_HARDCODED = 'fallback-hardcoded'; // intern: Herkunft EINES Kurses
const FX_MARKER_HARDCODED = 'hardcoded-fallback';     // extern: Marker IM Snapshot
const FX_STALE_DAYS = 14;
const FX_FUTURE_TOLERANCE_DAYS = 1;
function _parseFxTimestamp(value) {
  if (typeof value !== 'string') return null;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts) return null;
  const [, year, month, day, hour, minute, second] = parts.map(Number);
  const calendarDay = new Date(Date.UTC(year, month - 1, day));
  if (calendarDay.getUTCFullYear() !== year || calendarDay.getUTCMonth() !== month - 1 ||
      calendarDay.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}
let FX_TO_USD = FX_FALLBACK;
let FX_SOURCE = FX_PROVENANCE_HARDCODED;
// F-DQ-003 (Tag 181): track per-currency provenance so a per-stock conversion can
// report whether its specific rate was live or 2024-hardcoded. Without this,
// Object.assign(FX_FALLBACK, raw.rates) for a partial-refresh leaked stale 2024
// values into snapshots whose fxRateSource reported "live".
const FX_PROVENANCE = {};   // key uppercase currency → 'live' | FX_PROVENANCE_HARDCODED
for (const k of Object.keys(FX_FALLBACK)) FX_PROVENANCE[k] = FX_PROVENANCE_HARDCODED;
(function loadFx() {
  try {
    const fxPath = require('path').join(__dirname, 'fx-rates.json');
    if (!require('fs').existsSync(fxPath)) {
      // P0-Haertung 2 (F-CGPT-001): der einzige Weg in die Hartkodierung, der bisher
      // NICHTS geloggt hat — fehlte die Datei, lief der Pull kommentarlos auf der
      // hartkodierten Tabelle weiter. Die Snapshots tragen jetzt an jedem Bein
      // den Hartkodiert-Marker (scripts/watch-fx-sanity.js wird ab dem
      // ersten Treffer rot), aber das Log soll es auch im Lauf selbst sagen.
      console.warn('[FX] fx-rates.json FEHLT — es wird mit der hartkodierten Tabelle gerechnet. ' +
        'Betroffene Snapshots tragen fxRateSourceReporting/fxRateSourceTrading=' +
        FX_MARKER_HARDCODED + '; watch-fx-sanity.js wird rot.');
      return;
    }
    const raw = JSON.parse(require('fs').readFileSync(fxPath, 'utf8'));
    if (!raw || !raw.rates || typeof raw.rates !== 'object') return;
    const fetchedAt = _parseFxTimestamp(raw.fetchedAt);
    const ageDays = fetchedAt ? (Date.now() - fetchedAt.getTime()) / 86400000 : Infinity;
    // Review round 3 (PR #198): a stamp more than a day in the future is as untrustworthy as a malformed one.
    if (!fetchedAt || ageDays > FX_STALE_DAYS || ageDays < -FX_FUTURE_TOLERANCE_DAYS) {
      if (fetchedAt && ageDays < -FX_FUTURE_TOLERANCE_DAYS) {
        console.warn('::warning::[FX] fx-rates.json fetchedAt lies in the future (' + JSON.stringify(raw.fetchedAt) + ') — using fallback');
      } else if (raw.fetchedAt != null && !fetchedAt) {
        console.warn('[FX] fx-rates.json has invalid fetchedAt (' + JSON.stringify(raw.fetchedAt) + ') — using fallback');
      } else {
        console.log('[FX] fx-rates.json is ' + ageDays.toFixed(1) + 'd old — using fallback');
      }
      return;
    }
    // F-DP-008: raw.rates may carry verbatim casing (e.g. "Eur", "gbp") while
    // every lookup uppercases the currency (FX_TO_USD[ccy.toUpperCase()]). An
    // Object.assign of raw.rates verbatim leaves lower/mixed-case keys that the
    // uppercased reads never hit — the rate is silently ignored and the value
    // falls through to FX_FALLBACK (or stale). Seed the table uppercased.
    FX_TO_USD = Object.assign({}, FX_FALLBACK);
    for (const [k, rate] of Object.entries(raw.rates)) {
      FX_TO_USD[k.toUpperCase()] = rate;
    }
    FX_SOURCE = 'fx-rates.json @ ' + (raw.fetchedAt || 'unknown');
    // F-DP-051 / F-DQ-008 (Tag 188): per-currency staleness gate.
    // refresh-fx now writes currencyMeta[c].lastSuccessAt per-currency, but the
    // top-level fetchedAt only fails the freshness check above if EVERY currency
    // failed >14d. If TRY/IDR/EM-currency individually has been failing for 30d
    // while majors succeed, fetchedAt looks fresh and the stale per-currency rate
    // is silently applied — whole EM legs mis-priced. Honor lastSuccessAt: drop
    // rates whose per-currency last success is older than FX_STALE_DAYS so the
    // fallback table (with provenance='fallback-hardcoded') takes over.
    const currencyMeta = raw.currencyMeta || {};
    const failedList = Array.isArray(raw.failed) ? raw.failed : [];
    let staleCount = 0;
    let inFailedButFreshCount = 0;
    for (const k of Object.keys(raw.rates)) {
      const up = k.toUpperCase();
      const meta = currencyMeta[k] || currencyMeta[up] || null;
      const hasLastSuccess = meta && Object.prototype.hasOwnProperty.call(meta, 'lastSuccessAt');
      const lastSuccess = hasLastSuccess ? _parseFxTimestamp(meta.lastSuccessAt) : fetchedAt;
      const perCurAgeDays = lastSuccess
        ? (Date.now() - lastSuccess.getTime()) / 86400000
        : Infinity;
      const inFailedList = failedList.includes(k) || failedList.includes(up);
      // V-SK-001 (Hard Review 2026-07-31): raw.rates[k] came off disk (fx-rates.json)
      // with no numeric validation. A 0, negative, or non-numeric rate silently
      // reached FX_TO_USD and from there _convertSnapshotToUSD — zeroing or
      // inverting marketCap/financials instead of failing loud. Treat an invalid
      // rate exactly like a stale one: fall back to the hardcoded table (or drop
      // the currency entirely so conversion fails closed).
      const rawRate = raw.rates[k];
      const rateIsValid = _isValidFxRate(rawRate);
      const lastSuccessInFuture = perCurAgeDays < -FX_FUTURE_TOLERANCE_DAYS;
      if (perCurAgeDays > FX_STALE_DAYS || !rateIsValid || lastSuccessInFuture) {
        // F-DP-051 / F-DQ-008: revert to FX_FALLBACK; mark provenance so
        // snapshot-side ratios that depend on this currency can flag
        // fxRateSource accordingly.
        if (FX_FALLBACK[up] != null) {
          FX_TO_USD[up] = FX_FALLBACK[up];
        } else {
          delete FX_TO_USD[up];  // no fallback at all → conversion will fail loudly
        }
        FX_PROVENANCE[up] = FX_PROVENANCE_HARDCODED;
        if (!rateIsValid) {
          console.warn('[FX] ' + up + ' has invalid rate (' + rawRate + ') in fx-rates.json — using fallback');
        } else if (lastSuccessInFuture) {
          staleCount++;
          console.warn('::warning::[FX] ' + up + ' has lastSuccessAt in the future (' + JSON.stringify(meta && meta.lastSuccessAt) + ') — using fallback');
        } else if (hasLastSuccess && !lastSuccess) {
          staleCount++;
          console.warn('[FX] ' + up + ' has invalid lastSuccessAt (' + JSON.stringify(meta.lastSuccessAt) + ') — using fallback');
        } else {
          staleCount++;
          console.log('[FX] ' + up + ' stale (' + perCurAgeDays.toFixed(1) +
            'd since last success) → using fallback');
        }
      } else {
        FX_PROVENANCE[up] = 'live';
        FX_TO_USD[up] = rawRate;  // ensure uppercase key lookup hits
        // F-DP-034 (Tag 190): if the latest refresh-fx run failed THIS currency
        // but last-success is still within FX_STALE_DAYS, the rate is OK for
        // now — but worth flagging so operators see drift before it tips over
        // into the hard stale branch.
        if (inFailedList) {
          inFailedButFreshCount++;
          console.warn('[FX] ' + up + ' in failed[] of latest refresh-fx run; ' +
            'rate still fresh (' + perCurAgeDays.toFixed(1) + 'd) — monitor');
        }
      }
    }
    const liveCount = Object.values(FX_PROVENANCE).filter(v => v === 'live').length;
    const fallbackCount = Object.values(FX_PROVENANCE).filter(v => v === FX_PROVENANCE_HARDCODED).length;
    console.log('[FX] Loaded ' + Object.keys(raw.rates).length + ' rates from fx-rates.json (' +
      liveCount + ' live, ' + fallbackCount + ' fallback' +
      (staleCount > 0 ? ', ' + staleCount + ' reverted from stale per-currency' : '') +
      (inFailedButFreshCount > 0 ? ', ' + inFailedButFreshCount + ' in failed[] but fresh' : '') + ')');
  } catch (e) {
    console.log('[FX] fx-rates.json load failed: ' + e.message + ' — using fallback');
  }
})();
// P0-Haertung 2 (09.08.2026, F-CGPT-001): EINE Stelle, die aus einer Waehrungs-
// Bezeichnung einen USD-Faktor macht — inklusive Pence-Sonderfall UND Herkunft des
// Kurses. Vorher stand dieselbe Pence/Rate-Logik dreimal im Code (Reporting-Zweig,
// Trading-Zweig, price-only) und NUR der Reporting-Zweig verriet, ob der Kurs live
// oder aus der hartkodierten 2026-Q1-Tabelle stammte. Genau daran haengt der
// Betriebs-Waechter scripts/watch-fx-sanity.js (er zaehlt den Hartkodiert-Marker
// FX_MARKER_HARDCODED und wird ab dem ersten Treffer rot) — die beiden anderen
// Wege waren fuer ihn unsichtbar.
//   provenance 'identity' = USD→USD. Das ist keine Umrechnung, sondern die Zahl 1;
//   sie darf NIE als "hartkodiert umgerechnet" gezaehlt werden, sonst faerbt eine
//   fehlende fx-rates.json das halbe US-Universum rot (2024 Snapshots) statt der
//   tatsaechlich betroffenen Nicht-USD-Titel.
// Rueckgabe: null = kein brauchbarer Kurs (Aufrufer muss fail-closed reagieren).
function _fxFactorFor(ccyRaw) {
  if (!ccyRaw) return null;
  const s = String(ccyRaw);
  // audit/fix GBP-pence (2026-06-25): case-SENSITIVE. 'GBp'/'GBX' sind Pence, 'GBP' nicht.
  const isPence = s === 'GBp' || s === 'GBX' || s.toUpperCase() === 'GBPENCE';
  const subunit = isPence ? 'GBP' : s === 'ZAc' ? 'ZAR' : s === 'ILA' ? 'ILS' : null;
  const key = subunit || s.toUpperCase();
  if (key === 'USD') return { factor: 1, factorMajorUnit: 1, provenance: 'identity', key };
  const rate = FX_TO_USD[key];
  if (!_isValidFxRate(rate)) return null;   // V-SK-001: 0/negativ/NaN ist kein Kurs
  return {
    // STUECK-KURS-Faktor: fuer alles, was Yahoo in der NOTIERUNGS-Einheit liefert —
    // regularMarketPrice und die Analysten-Kursziele. Bei GBp ist das Pence.
    factor: subunit ? rate / 100 : rate,
    // AGGREGAT-Faktor: fuer alles, was Yahoo in der HAUPT-Einheit derselben Waehrung
    // liefert — marketCap und enterpriseValue. Belegt 02.09.2026 am eigenen Bestand:
    // RIO.L roh 1.2481e11 x GBP-Kurs = 169 Mrd USD = exakt das XETRA-Bein RIO1.DE
    // (169.29 Mrd); als Pence gelesen waeren es 1.69 Mrd. Gegenprobe auf der Kurs-Seite:
    // RIO.L 103.89 USD gegen RIO1.DE 104.09 USD — der Kurs BRAUCHT den Pence-Teiler,
    // Prices in GBp/GBX/GBPENCE, ZAc and ILA use /100; aggregates use the major unit.
    // All other currencies (including ADR trading currencies) keep identical factors.
    factorMajorUnit: rate,
    provenance: FX_PROVENANCE[key] || FX_PROVENANCE_HARDCODED,
    key,
  };
}

// P0-Haertung 2 (F-CGPT-001) + Review-Nachzug (09.08.2026, Befund B): Herkunft in den
// Snapshot stempeln — getrennt nach den ZWEI Beinen, die zu verschiedenen Zeitpunkten
// neu bewertet werden. Vorher gab es nur EIN Feld (meta.fxRateSource), und es wurde nur
// abwaerts gestempelt. Im Voll-Pull ist das richtig (der Snapshot wird ohnehin frisch
// gebaut), im price-only-Schnellweg war es falsch: dort stempelt der Lauf auf das von
// Platte geladene Objekt, ein einmal gesetzter Hartkodiert-Marker heilte also bis zum
// naechsten Voll-Pull (bis zu 7 Tage) NIE — auch wenn seither taeglich mit Live-Kursen
// gerechnet wurde. Ergebnis: bis zu 6 Tage falsch-roter watch-fx-sanity, und ein
// falsches Rot macht einen Alarm wertlos, der als "jeder Treffer ist ein Ereignis"
// kalibriert ist.
//
// Die Trennung nach dem, was das jeweilige Bein tatsaechlich aussagt:
//   meta.fxRateSourceReporting — Herkunft der Kurse, mit denen der letzte VOLL-PULL
//     gerechnet hat (annual/timeseries/metrics/Kursziele stehen bis heute so im
//     Snapshot). Nur ein Voll-Pull kann diesen Stempel erneuern; er heilt bewusst
//     NICHT durch einen price-only-Lauf, denn die betroffenen Werte aendert der nicht.
//   meta.fxRateSourceTrading — Herkunft des Kurses, mit dem der letzte price-only-Lauf
//     Preis und marketCap umgerechnet hat. Wird bei JEDEM Lauf FRISCH gesetzt, auch
//     zurueck auf live/identity.
// Beide Felder liest scripts/watch-fx-sanity.js; das alte Einzelfeld fxRateSource wird
// nicht mehr geschrieben, vom Waechter aber weiter gelesen (Altbestand).
function _stampFxSource(snap, provenance) {
  if (snap && snap.meta && provenance === FX_PROVENANCE_HARDCODED) {
    snap.meta.fxRateSourceReporting = FX_MARKER_HARDCODED;
  }
}

// Herkunfts-Code (intern) → Marker (im Snapshot lesbar). 'identity' ist USD→USD, also
// gar keine Umrechnung — die darf nie als hartkodiert gezaehlt werden, sonst faerbt eine
// fehlende fx-rates.json das halbe US-Universum rot.
function _fxMarkerFor(provenance) {
  if (provenance === 'identity') return 'identity';
  // Zweiter Weg in die Hartkodierung: nicht die einzelne Waehrung, sondern die ganze
  // Tabelle (fx-rates.json fehlt oder ist zu alt). Dann ist auch ein als 'live' gefuehrter
  // Kurs hartkodiert — er kommt aus derselben 2026-Q1-Tabelle.
  if (provenance === FX_PROVENANCE_HARDCODED || FX_SOURCE === FX_PROVENANCE_HARDCODED) {
    return FX_MARKER_HARDCODED;
  }
  return FX_SOURCE;
}

// price-only: FRISCH stempeln, jeden Lauf, in beide Richtungen. Das ist der Unterschied
// zu _stampFxSource — hier ist das Ueberschreiben der Sinn der Sache.
function _stampTradingFxSource(snap, provenance) {
  if (snap && snap.meta) {
    snap.meta.fxRateSourceTrading = _fxMarkerFor(provenance);
  }
}

// P0-Haertung 2 (F-CGPT-003): traegt diese Quote ueberhaupt einen Nutzwert?
// _priceOnlyUpdate prueft bisher nur `if (!q) throw` — eine wahrheitswerte, aber
// leere Quote ({currency:'USD'}) laeuft durch, schreibt den Snapshot neu und meldet
// Status 'price-only' (= Erfolg). Seam fuer tests/p0-haertung2-fx-ehrlichkeit.test.js.
function _quoteHasSubstance(q) {
  return !!q && (Number.isFinite(q.regularMarketPrice) || Number.isFinite(q.marketCap));
}

// P0-Haertung 2 (F-CGPT-002): Handelswaehrung des price-only-Laufs bestimmen.
// Seam fuer tests/p0-haertung2-fx-ehrlichkeit.test.js — vorher lag die Entscheidung
// im Closure von pullAll und war nur ueber einen echten Netz-Pull erreichbar.
function _resolveTradingFx(q, existing) {
  const meta = (existing && existing.meta) || {};
  // Reihenfolge = Verlaesslichkeit: heutige Quote > im Snapshot festgehaltene
  // Quote-Waehrung > meta.tradingCurrency (Mapper, Tag 204 — auf jedem Voll-Pull gesetzt).
  // Waehrungs-Chunk 1: die Herkunft mitgeben. Nur die HEUTIGE Quote belegt die
  // Handelswaehrung; die beiden Rueckfallebenen erben sie aus dem Snapshot und koennen
  // deshalb dieselbe Gleichsetzung mitschleppen, die der Mapper als
  // tradingCurrencyAssumed markiert. Der Aufrufer darf die Annahme nur dann loeschen,
  // wenn quelle === 'quote'.
  const ccy = (q && q.currency)
    || (existing && existing.price && existing.price.currency)
    || meta.tradingCurrency
    || null;
  const quelle = (q && q.currency) ? 'quote'
    : ((existing && existing.price && existing.price.currency) ? 'snapshot-price' : 'meta');
  if (!ccy) {
    // F-CGPT-002: Bisher wurde hier auf meta.fxRateApplied bzw. auf den Faktor 1
    // zurueckgefallen — ein Yen-Kurs landete damit unveraendert als Dollar-Kurs im
    // Snapshot, und der Lauf meldete Erfolg. Es gibt keinen ehrlichen Rateweg:
    // fail-closed. Der Aufrufer faellt auf den Voll-Pull zurueck, der die Waehrung
    // frisch holt; scheitert auch der, zaehlt der Ticker als Fehlschlag.
    return { ok: false, reason: 'keine Handelswaehrung ableitbar (quote.currency, price.currency, meta.tradingCurrency alle leer)' };
  }
  const fx = _fxFactorFor(ccy);
  if (!fx) {
    return { ok: false, reason: 'kein brauchbarer USD-Kurs fuer Handelswaehrung ' + ccy };
  }
  // factor = Stueck-Kurs (Preis, Kursziele), factorMajorUnit = Groessen (marketCap).
  // Ausserhalb von Pence sind beide gleich; siehe _fxFactorFor.
  return { ok: true, factor: fx.factor, factorMajorUnit: fx.factorMajorUnit, provenance: fx.provenance, currency: String(ccy), quelle };
}

/**
 * Stores a full pull's own quote the way the price-only path stores it: USD, per-share factor.
 * Full pulls never stored a price, so the filter feed's distance to the 52-week high stayed empty for
 * every full-pulled row until its next price-only run (30.10.2026: 3,937 of 15,899 rows). The factor
 * lookup is the 52-week high's in _skaliereHandelsMetriken, so their ratio holds no FX at all.
 * No usable quote or factor leaves the field absent. No price.asOf: _priceOnlyUpdate never refreshes it, and
 * lib/export-provenance.js would read a day-old price time and call a hand-table row not reproducible.
 * @param {object} snap Converted full-pull snapshot, mutated in place.
 * @param {*} rawPrice Yahoo quote in its quote unit.
 * @returns {void}
 */
function _stampFullPullPrice(snap, rawPrice) {
  // The market-cap guard already stored this pull's quote on its hand-table rows.
  if (Number.isFinite(snap.price?.regularMarketPrice)) return;
  const fx = _resolveTradingFx(null, snap);
  if (!fx.ok || !Number.isFinite(rawPrice) || rawPrice <= 0) return;
  // No price.currency on purpose: region-mapping reads it, and that path stays as it was on a full pull.
  snap.price = { ...snap.price, regularMarketPrice: rawPrice * fx.factor, currencyUnit: 'USD' };
}

// Waehrungs-Chunk 1/4 (16.08.2026): den KURS selbst mitstempeln, nicht nur seine Herkunft.
// Der price-only-Schnellweg rechnet Preis UND marketCap mit dem Handelskurs um, hat das aber
// nie im Snapshot vermerkt — ein price-only-aufgefrischter Snapshot sah deshalb aus wie einer
// ganz OHNE Handelskurs-Umrechnung. Zwei Folgen: score.js fxSuspect hielt jede taeglich
// korrekt umgerechnete Auslandsnotiz fuer verdaechtig, und der Ausliefer-Waechter in
// scripts/write-findash-export.js haette ~14 400 von 14 900 Zeilen die Groesse genullt.
// Eigene Funktion statt inline, damit tests/waehrung-handelskurs.test.js die Entscheidung
// AUSFUEHREN kann — _priceOnlyUpdate steckt im Closure von pullAll und ist nur ueber einen
// echten Netz-Pull erreichbar.
function _stampeHandelskurs(meta, tradingFx) {
  if (!meta || !tradingFx || tradingFx.ok !== true) return meta;
  // Review-Fix 16.08. (KRITISCH): der Stempel ist ein BEWEIS-Feld — der Ausliefer-Waechter
  // liest ihn als "Handelskurs nachweislich angewandt". Er darf deshalb nur entstehen, wo die
  // Handelswaehrung selbst belegt ist. Drei Wege zaehlen:
  //   quote            — die heutige Quote nennt sie (belegt sie damit auch fuer morgen)
  //   assumed === false — ein frueherer Lauf hat sie bereits per Quote belegt
  //   vorhandener brauchbarer Stempel - ein frueherer Lauf hat eine SICHTBARE Divergenz
  //                        umgerechnet; hier wird nur der heutige Kurs nachgefuehrt
  // Fehlt alles drei, ist die Waehrung aus dem Snapshot geerbt und kann dieselbe stille
  // Gleichsetzung mitschleppen, die Tag 938 als Wurzelfehler beschreibt (Yahoo-Quote ohne
  // currency-Feld, meta.tradingCurrency vom alten Mapper = Berichtswaehrung). Ein Stempel
  // darauf wuerde die Verwechslung nicht nur durchlassen, sondern sie als geprueft
  // ZERTIFIZIEREN und bis zum naechsten Voll-Pull verstetigen. Fail-closed: nicht stempeln.
  const herkunftBelegt = tradingFx.quelle === 'quote'
    || meta.tradingCurrencyAssumed === false
    || _isValidFxRate(meta.tradingFxRateApplied);
  if (!herkunftBelegt) return meta;
  meta.tradingCurrencyOriginal = tradingFx.currency;
  meta.tradingFxRateApplied = tradingFx.factor;
  // Nur die heutige Quote BELEGT die Handelswaehrung. Kommt sie aus dem Snapshot, bleibt eine
  // dort vermerkte Annahme bestehen — sonst verwandelte der Schnellweg eine geratene Waehrung
  // in einen Beleg, indem er sie einmal im Kreis reicht.
  if (tradingFx.quelle === 'quote') meta.tradingCurrencyAssumed = false;
  return meta;
}

// Tag 134: stable region enum derived from currency + exchangeName.
// Replaces the prior bug where meta.region held Yahoo's raw exchangeName
// like "NasdaqGS" / "Frankfurt", which the engine then compared against
// "US" / "EU" — never matched, fell through to 0.25 tax rate fallback.
const REGION_BY_CURRENCY = {
  USD: 'US', CAD: 'CA',
  EUR: 'EU', GBP: 'UK', GBp: 'UK', CHF: 'CH',
  SEK: 'SE', NOK: 'NO', DKK: 'DK', PLN: 'EU',
  JPY: 'JP', HKD: 'HK', CNY: 'CN', KRW: 'KR', TWD: 'TW',
  SGD: 'SG', INR: 'IN', THB: 'EM', IDR: 'EM',
  AUD: 'AU', NZD: 'AU',
  BRL: 'EM', MXN: 'EM', ZAR: 'EM', RUB: 'EM', TRY: 'EM',
  SAR: 'EM', AED: 'EM', ILS: 'EM'
};
function normalizeRegion(currency, exchangeName) {
  if (currency) {
    const cur = String(currency);
    const region = REGION_BY_CURRENCY[cur] || REGION_BY_CURRENCY[cur.toUpperCase()];
    if (region) return region;
  }
  const exch = String(exchangeName || '').toLowerCase();
  if (/nasdaq|nyse|amex|otc|pink|bats/.test(exch)) return 'US';
  if (/london|lse/.test(exch)) return 'UK';
  if (/frankfurt|xetra|stuttgart|berlin|munich|tradegate/.test(exch)) return 'EU';
  if (/paris|euronext|amsterdam|brussels|lisbon|milan/.test(exch)) return 'EU';
  if (/tokyo|osaka/.test(exch)) return 'JP';
  if (/hong ?kong|hkex/.test(exch)) return 'HK';
  if (/shanghai|shenzhen/.test(exch)) return 'CN';
  if (/toronto|tsx/.test(exch)) return 'CA';
  if (/sydney|asx|aussie/.test(exch)) return 'AU';
  return 'OTHER';
}

// Tag 134: single-pass USD normalization applied at end of mapper.
// Closes the structural defect where marketCap was USD but annual/quarterly
// series were left in reportingCurrency — silently corrupting every ratio
// (fcf-yield, ev/ebitda, etc.) for non-USD stocks.
// Bug 1 (audit 2026-07-03): trading-currency scaling for marketCap + analyst
// targets, extracted so it runs in BOTH the USD-reporter and non-USD-reporter
// branches of _convertSnapshotToUSD. Yahoo returns marketCap and
// targetMean/MedianPrice in the TRADING currency (snap.price.currency /
// snap.meta.tradingCurrency), which for a USD-REPORTING but foreign-LISTED
// ticker (e.g. 1299.HK: financialCurrency='USD', price.currency='HKD') differs
// from the reporting currency. Previously the USD branch early-returned before
// this check, so those fields stayed in the trading currency while the snapshot
// claimed 'USD, converted' → mcap ~7.8× overstated (HKD), every mcap ratio and
// analyst upside corrupted, and a flip-flop vs the price-only fast path.
//
// financialFactor is the reporting→USD factor already applied to annual/metrics
// (1.0 in the USD branch). Returns:
//   { ok: true }               → marketCap/targets scaled in place (no-op when
//                                trading ccy == reporting ccy, factor unchanged)
//   { ok: false }              → fail-closed: trading ccy differs but FX_TO_USD
//                                has no finite rate; caller must flag+return.
// Waehrungs-Chunk 3 (16.08.2026, Karl-Freigabe): Yahoo liefert DREI markt-abgeleitete
// Felder in der HANDELS-Waehrung, nicht in der Bilanzierungswaehrung — marketCap,
// enterpriseValue und die Kurs-Ziele. Nur marketCap und die Kurs-Ziele liefen bisher ueber
// den Handelsfaktor; enterpriseValue lief ueber den Berichtsfaktor.
//
// LIVE BELEGT am 16.08.2026 an echten Yahoo-Antworten:
//   BREN.JK  mcap 477 592 880 676 864 IDR, EV 477 595 028 160 512 -> EV/mcap = 1,000
//            rc=USD (financialCurrency), tc=IDR. Berichtsfaktor 1 -> EV blieb in IDR,
//            also 17 831x zu gross. Genau der Grund fuer die 26 .JK-Zeilen mit
//            evSales 13 000 bis 325 000 im Board vom 07.08.
//   9992.HK  mcap 202,10 Mrd HKD, EV 191,26 Mrd -> Nettokasse 10,84 Mrd HKD = 9,3 Mrd CNY.
//            Pop Mart weist rund 9 bis 10 Mrd CNY Nettokasse aus: EV ist in HKD (Handel),
//            NICHT in CNY (Bericht). Damit ist auch die Gegenrichtung belegt, fuer die der
//            alte Kommentar hier noch den Beleg vermisste (nicht-USD Bericht UND nicht-USD
//            Handel) — enterpriseValue gehoert IMMER an den Handelsfaktor.
// Pence-Trennung 02.09.2026: die Liste zerfaellt in ZWEI Einheiten-Klassen. Yahoo liefert
// fuer LSE-Titel den Kurs in GBp (Pence), die Groessen derselben Antwort aber in GBP.
// Solange beide Klassen denselben Faktor bekamen, war genau eine von beiden falsch.
//   STUECK-KURSE (Notierungs-Einheit, brauchen den Pence-Teiler): die Kursziele.
const HANDELS_METRIKEN = ['targetMeanPrice', 'targetMedianPrice'];
//   AGGREGATE (Haupt-Einheit, duerfen den Pence-Teiler NICHT bekommen): enterpriseValue —
//   dieselbe Klasse wie marketCap, gegen das es stromabwaerts verhaeltnismaessig gelesen
//   wird (evSales, ev/ebitda). Waere nur marketCap korrigiert worden, stuenden die 6 Beine,
//   deren EV heute konsistent zur mcap ist (BNC/GLEN/AZN/ITRK/RIO/GFTU), danach 100x
//   auseinander — ein neuer Defekt statt eines behobenen.
const HANDELS_AGGREGAT_METRIKEN = ['enterpriseValue'];
// Yahoos priceToSalesTrailing12Months ist ein MISCH-Verhaeltnis: Zaehler in Handels-,
// Nenner in Berichtswaehrung. Es ist deshalb NICHT einheitenlos, sondern um genau
// Handelsfaktor/Berichtsfaktor verzerrt — und lief bisher voellig unskaliert durch, weil
// die Metrik-Listen Verhaeltnisse pauschal ausnehmen.
//   BREN.JK  Yahoo 746 762,8 x 0,000056082103 = 41,88 = mcap_USD/Umsatz_USD (nachgerechnet)
//   0020.HK  Yahoo 11,351923 x 0,1274421/0,14853986 = 9,74 = mcap_USD/Umsatz_USD
// Bei uebereinstimmenden Waehrungen ist der Faktor exakt 1 (kein Eingriff).
// Review-Fix 16.08. (Chunk-3-Nachzug): enterpriseToRevenue gehoert in dieselbe Liste — und
// ist das Feld, an dem Karl den Schaden ueberhaupt gesehen hat. Chunk 3 nannte als Konsument
// "pit.evSales im Board", hat aber nur enterpriseValue und priceSales korrigiert.
// scripts/write-board-history.js liest pit.evSales aus metrics.enterpriseToRevenue — einem
// RAW-Verhaeltnis von Yahoo (key statistics), das Chunk 3 nicht angefasst hat. Damit war der
// gemeldete Symptomfall (BREN.JK evSales 766 149) nach Chunk 3 weiterhin falsch.
// Nachgerechnet am eingefrorenen Bestand, 0020.HK: Yahoo enterpriseToRevenue 11,899 =
// EV_HKD / Umsatz_CNY (59,67 Mrd / 5,014 Mrd) — Zaehler in Handels-, Nenner in
// Berichtswaehrung, also exakt dasselbe Misch-Verhaeltnis wie priceSales. Ehrlich sind
// 11,899 x 0,1274421/0,14853986 = 10,25. enterpriseToEbitda ist dieselbe Bauart (EV am
// Handel, EBITDA am Bericht) und kommt mit, damit die Liste nicht wieder auseinanderlaeuft;
// einen Konsumenten hat es derzeit nicht.
const MISCH_VERHAELTNIS_METRIKEN = ['priceSales', 'enterpriseToRevenue', 'enterpriseToEbitda'];
// EV reading on mixed-currency rows (30.10.2026, replaces the blanket scaling above for the EV ratios).
// Yahoo's EV is often a mixed sum: market cap as a trading-currency number plus net debt as a reporting-currency
// number. Measured on the 30.10. population against the same firm's factor-1 home line (two factor-1 lines of one
// firm: 90.7 % within 25 %, median error 1.8 %). Every reading must fit the definition EV = market cap + debt - cash
// (USD, newest annual balance) or the row stays empty (G2, T2). Order: (a) trading first, it keeps the vendor values
// and is the closer one where both fit; (c) mixed only for a factor above 1, because below 1 (EV - mcap) / factor
// multiplies any day gap between EV and market cap (BREN.JK 29,310). "All in reporting currency" is no reading:
// it fit the definition by leaving the market cap out (15 of 37 within 25 % of the home line, median error 26 %).
// Tolerance +/-25 %: the definition check on factor-1 rows passes 84.5 %, so a right row can be withheld.
const EV_FIT_LN = Math.log(1.25);
const EV_RATIO_NENNER = { enterpriseToRevenue: 'revenueTTM', enterpriseToEbitda: 'ebitda' };
/**
 * Decides the EV reading of one mixed-currency row. Call after marketCap, EV and revenue are in USD, before the
 * EV ratios are scaled. A factor inside 1/e..e with a positive EV is not tested (outside the tolerance there:
 * 16.4 %, factor-1 rows 15.4 %, 30.10.); a negative EV is tested everywhere and passes only with a negative definition.
 * @param {object} snap Snapshot (annual series still unscaled).
 * @param {number} mischFaktor Trading factor / reporting factor.
 * @param {number} bilanzFaktor Factor X->USD of the unscaled annual balance.
 * @param {number} [vorherMcap] Market cap of the stored snapshot (USD, Yahoo's other source). More than the tolerance
 *   away from this response's: neither is reliable, the definition rests on it, so no reading counts (KXIAY 45 vs 144.8 bn).
 * @returns {{reading: string, reason?: string, balanceEnd?: string, ev?: number}|null} 'trading' | 'mixed' | 'withheld'; null = not tested.
 */
function _evLesart(snap, mischFaktor, bilanzFaktor, vorherMcap) {
  const num = (m) => (m && typeof m === 'object' ? m.value : m);
  const ev = num(snap.metrics.enterpriseValue), evs = num(snap.metrics.enterpriseToRevenue);
  const hatEv = Number.isFinite(ev), hatEvs = Number.isFinite(evs);
  if (!hatEv && !hatEvs && !Number.isFinite(num(snap.metrics.enterpriseToEbitda))) return null;
  if (mischFaktor < Math.E && mischFaktor > 1 / Math.E && !(hatEv && ev <= 0)) return null;
  const mcap = num(snap.marketCap);
  const bil = snap.annual && Array.isArray(snap.annual.annualBalance) ? snap.annual.annualBalance[0] : null;
  const fit = (a, b) => a * b > 0 && Math.abs(Math.log(a / b)) <= EV_FIT_LN; // same sign only; NaN never fits
  if (!hatEv) return { reading: 'withheld', reason: 'no-ev' };
  if (!(mcap > 0)) return { reading: 'withheld', reason: 'no-market-cap' };
  if (vorherMcap > 0 && !fit(vorherMcap, mcap)) return { reading: 'withheld', reason: 'market-cap-disagree' };
  if (!bil || !Number.isFinite(bil.totalDebt) || !Number.isFinite(bil.totalCash)) return { reading: 'withheld', reason: 'no-balance' };
  const balanceEnd = (snap.annual.annualBalanceEnds && snap.annual.annualBalanceEnds[0]) || null;
  const soll = mcap + (bil.totalDebt - bil.totalCash) * bilanzFaktor;
  const umsatz = num(snap.metrics.revenueTTM), sollEvs = soll / umsatz;
  const passt = (evGelesen, evsGelesen) => fit(evGelesen, soll) && (!hatEvs || fit(evsGelesen, sollEvs));
  if (passt(ev, evs * mischFaktor)) return { reading: 'trading', balanceEnd };
  const evMisch = mcap + (ev - mcap) / mischFaktor;
  if (mischFaktor > 1 && passt(evMisch, evMisch / umsatz)) return { reading: 'mixed', ev: evMisch, balanceEnd };
  return { reading: 'withheld', reason: 'no-fit', balanceEnd };
}
// EIN Anwender fuer beide Umrechner-Zweige — zwei Kopien derselben Regel laufen auseinander.
function _skaliereHandelsMetriken(snap, scaleTrading, scaleAggregat, mischFaktor, bilanzFaktor) {
  if (!snap || !snap.metrics) return;
  // Only for the reading check below, not part of the snapshot.
  const vorherMcap = snap.meta && snap.meta.evPriorMarketCapUsd;
  if (snap.meta) delete snap.meta.evPriorMarketCapUsd;
  // fiftyTwoWeekHigh uses the same per-share factor as the price-only path.
  // No usable factor -> null, never an unconverted quote.
  const hoch = snap.metrics.fiftyTwoWeekHigh;
  if (hoch) {
    const fx = _resolveTradingFx(null, snap);
    snap.metrics.fiftyTwoWeekHigh = (fx.ok && Number.isFinite(hoch.value))
      ? Object.assign({}, hoch, { value: hoch.value * fx.factor }) : null;
  }
  for (const k of HANDELS_METRIKEN) {
    if (snap.metrics[k]) snap.metrics[k] = scaleTrading(snap.metrics[k]);
  }
  for (const k of HANDELS_AGGREGAT_METRIKEN) {
    if (snap.metrics[k]) snap.metrics[k] = scaleAggregat(snap.metrics[k]);
  }
  if (!Number.isFinite(mischFaktor)) return;
  // Spur der Korrektur (Review-Fix 16.08.): der price-only-Schnellweg fasst metrics NIE an,
  // ein Voll-Pull steht erst nach FUNDAMENTALS_REFRESH_DAYS (30) wieder an. Ohne Vermerk kann
  // der Board-Writer einem Misch-Verhaeltnis nicht ansehen, ob es korrigiert wurde — und
  // schriebe bis zu 30 Tage lang verzerrte Werte in die DAUERHAFTE Vintage-Historie.
  // Faktor 1 ist ein vollwertiger Beleg (Handel = Bericht, nichts zu korrigieren).
  if (snap.meta) snap.meta.mischVerhaeltnisFaktor = mischFaktor;
  if (mischFaktor === 1) return;
  const lesart = _evLesart(snap, mischFaktor, bilanzFaktor, vorherMcap);
  if (lesart && snap.meta) {
    snap.meta.evCurrencyReading = lesart.reading;
    if (lesart.reason) snap.meta.evWithheldReason = lesart.reason;
    if (lesart.balanceEnd) snap.meta.evDefinitionBalanceEnd = lesart.balanceEnd;
  }
  const QUELLE_MISCH = 'computed:ev-mixed-reading'; // whoever writes the value writes its source
  if (lesart && lesart.reading === 'mixed') {
    snap.metrics.enterpriseValue = Object.assign({}, snap.metrics.enterpriseValue, { value: lesart.ev, source: QUELLE_MISCH });
  }
  for (const k of MISCH_VERHAELTNIS_METRIKEN) {
    const m = snap.metrics[k];
    if (m == null) continue;
    if (lesart && EV_RATIO_NENNER[k]) {
      // ponytail: a withheld row keeps its EV number: nothing visible reads it, and its presence counts for
      // the data-quality grade that can exclude a row from the ranking (methods/data-quality.js). Null it only together with that weight.
      if (lesart.reading === 'withheld') { snap.metrics[k] = null; continue; }
      if (lesart.reading === 'mixed') {
        const nenner = snap.metrics[EV_RATIO_NENNER[k]];
        const n = nenner && typeof nenner === 'object' ? nenner.value : nenner;
        snap.metrics[k] = Number.isFinite(n) && n !== 0 ? Object.assign({}, m, { value: lesart.ev / n, source: QUELLE_MISCH }) : null;
        continue;
      }
    }
    if (typeof m === 'number') {
      if (Number.isFinite(m)) snap.metrics[k] = m * mischFaktor;
    } else if (typeof m === 'object' && 'value' in m && Number.isFinite(m.value)) {
      snap.metrics[k] = Object.assign({}, m, { value: m.value * mischFaktor });
    }
  }
}

function _applyTradingScale(snap, financialFactor) {
  const origCurrency = snap.meta.reportingCurrency || 'USD';
  const tradingCcyRaw = (snap.price && snap.price.currency)
    ? String(snap.price.currency)
    : ((snap.meta && snap.meta.tradingCurrency) ? String(snap.meta.tradingCurrency) : null);
  let tradingFactor = financialFactor; // default: no divergence → identity vs financial factor
  // Pence-Trennung: Stueck-Kurse und Aggregate koennen in derselben Yahoo-Antwort in
  // VERSCHIEDENEN Einheiten derselben Waehrung stehen (GBp vs GBP). Ausserhalb von Pence
  // sind beide Faktoren identisch — fuer die ADR-Klasse ist das ein reiner No-op.
  let tradingAggFactor = financialFactor;
  if (tradingCcyRaw && tradingCcyRaw.toUpperCase() !== origCurrency.toUpperCase()) {
    // P0-Haertung 2 (F-CGPT-001): Kurs UND Herkunft aus einer Hand (_fxFactorFor).
    // Pence-Sonderfall und V-SK-001-Validierung stecken dort; neu ist der Stempel:
    // ein hier hartkodiert umgerechneter marketCap machte den Snapshot bisher zu
    // einem 'fxConverted:true' ohne jede Spur der 2026-Q1-Tabelle.
    const tfx = _fxFactorFor(tradingCcyRaw);
    if (tfx) {
      tradingFactor = tfx.factor;
      tradingAggFactor = tfx.factorMajorUnit;
      snap.meta.tradingCurrencyOriginal = tradingCcyRaw;
      snap.meta.tradingFxRateApplied = tradingFactor;
      _stampFxSource(snap, tfx.provenance);
    } else {
      // FAIL CLOSED — trading ccy differs but no finite rate; do not persist a
      // silently mis-scaled marketCap (mirrors the reporting-missing branch).
      snap.meta.tradingCurrencyOriginal = tradingCcyRaw;
      snap.meta.tradingFxRateApplied = null;
      snap.meta.tradingFxMissing = true;
      snap.meta.fxConversionFailed = true;
      snap.meta.fxConverted = false;
      return { ok: false };
    }
  }
  const scaleBy = (item, f) => {
    if (item == null) return item;
    if (typeof item === 'number') return Number.isFinite(item) ? item * f : item;
    if (typeof item !== 'object') return item;
    if ('value' in item) {
      const out = Object.assign({}, item);
      if (typeof item.value === 'number' && Number.isFinite(item.value)) out.value = item.value * f;
      return out;
    }
    const out = {};
    for (const [k, v] of Object.entries(item)) {
      out[k] = (typeof v === 'number' && Number.isFinite(v)) ? v * f : v;
    }
    return out;
  };
  const scaleTrading = (item) => scaleBy(item, tradingFactor);      // Stueck-Kurse
  const scaleAggregat = (item) => scaleBy(item, tradingAggFactor);  // Groessen
  if (snap.marketCap) snap.marketCap = scaleAggregat(snap.marketCap);
  // Waehrungs-Chunk 3: enterpriseValue + Kurs-Ziele an den Handelsfaktor, priceSales um das
  // Misch-Verhaeltnis korrigieren. Das ist der .JK-Fall (Bericht USD, Handel IDR): hier ist
  // financialFactor = 1, EV blieb deshalb voellig unumgerechnet in IDR stehen.
  // Misch-Verhaeltnisse (priceSales, enterpriseToRevenue, ...) haben eine GROESSE im
  // Zaehler (mcap bzw. EV) und eine Berichtsgroesse im Nenner — also der Aggregat-Faktor.
  _skaliereHandelsMetriken(snap, scaleTrading, scaleAggregat, tradingAggFactor / financialFactor, financialFactor);
  return { ok: true };
}

function _convertSnapshotToUSD(snap) {
  if (!snap || !snap.meta) return snap;
  // C2: exact known cases only, in native currency, before the existing single FX pass.
  // Tag 1403: { atPull: true } keeps the read-time exchange cross-check out of every persisted snapshot.
  const q4Checked = yahooQ4.prepareSnapshot(snap, { atPull: true });
  if (q4Checked !== snap) Object.assign(snap, q4Checked);
  // Corrections also apply to cached USD input; the FX conversion itself stays idempotent.
  if (snap.meta.fxConverted === true) return snap;
  // Reporting-currency hand table: a vendor conflict or a period past the row's bound proves no currency, so nothing is scaled or shown (G2, T2).
  const ccyHold = applyReportingRowHold(snap, REPORTING_CCY_TABLE);
  if (ccyHold) console.warn(`::warning::${snap.meta.ticker}: reporting-currency hand table: ${ccyHold.reason}, ${ccyHold.held} statement values withheld - re-verify configs/reporting-currency-hand-table.json`);
  const origCurrency = snap.meta.reportingCurrency || 'USD';
  if (origCurrency === 'USD') {
    // F-NY-004 (audit 2026-06-08): 'USD' here may be a GUESS — when Yahoo returns
    // no financialCurrency, the mapper falls back to the trading currency and sets
    // ccyAmbiguous. For OTC/pink-sheet listings that combination almost always
    // means a foreign issuer whose financials are in a third currency (NEXHY→EUR,
    // RKWAF→DKK observed live): annual.* would stay local-ccy while marketCap is
    // USD — a silent mixed-currency snapshot. Fail closed instead: flag
    // fxConversionFailed so the pull loop skips the ticker (3 of 4680 snapshots
    // affected as of 2026-06-10). Exchange-listed tickers (NYSE/NASDAQ) keep the
    // USD assumption — US filers report USD.
    if (snap.meta.ccyAmbiguous === true && /otc|pnk|pink/i.test(snap.meta.exchangeName || '')) {
      snap.meta.reportingCurrencyOriginal = 'USD?';
      snap.meta.fxRateApplied = null;
      snap.meta.fxConversionFailed = true;
      snap.meta.fxConverted = false;
      return snap;
    }
    // Bug 1 (audit 2026-07-03): even for a USD REPORTER, marketCap + analyst
    // targets are in the TRADING currency, which for a foreign-LISTED USD
    // reporter (1299.HK etc.) is NOT USD. Scale them here (financial factor = 1.0)
    // before the early return, mirroring the non-USD branch. No-op when the
    // ticker actually trades in USD (tradingFactor = 1.0). Fail-closed if the
    // trading ccy differs but has no finite rate.
    if (!_applyTradingScale(snap, 1.0).ok) return snap;
    // Statement-currency row on a USD/ambiguous reporting currency: factor stays 1, but the row is
    // stamped stale (else statementRowPending re-pulls it on every run and "re-verify" never fires).
    _statementFactor(snap, origCurrency, 1.0);
    snap.meta.reportingCurrencyOriginal = 'USD';
    snap.meta.fxRateApplied = 1.0;
    snap.meta.fxConverted = true;
    return snap;
  }

  // Tag 148: British pence (GBp/GBX) — Yahoo quotes some UK shares in pence, not pounds.
  // marketCap and financial values are already 100x too small relative to GBP.
  // Divide by 100 first to convert pence → pounds, then apply the GBP→USD rate.
  // audit/fix GBP-pence (2026-06-25): case-SENSITIVE pence test. The previous
  // /^GB[Xp]$/i used the /i flag, so the char class [Xp] also matched the uppercase
  // 'P' in 'GBP' → GBP (pounds) was misclassified as pence → factor = GBP_rate/100
  // → ALL GBP-reported financials (revenue/EBITDA/EV, every annual & timeseries
  // series) came out 100× too small. Genuine pence currencies are 'GBp' (lowercase p)
  // and 'GBX' (uppercase X); pounds is 'GBP'. Match ONLY genuine pence, exactly.
  const isPence = origCurrency === 'GBp' || origCurrency === 'GBX' || origCurrency.toUpperCase() === 'GBPENCE';
  const fxKey = isPence ? 'GBP' : origCurrency.toUpperCase();

  const rate = FX_TO_USD[fxKey];
  // V-SK-001: defense-in-depth — loadFx() already keeps invalid rates out of
  // FX_TO_USD, but a consumer must never trust the table blindly either. Same
  // fail-closed treatment as "no rate at all": flag, don't convert.
  if (!_isValidFxRate(rate)) {
    // unknown/invalid currency rate — keep values as-is, flag for diagnostics
    snap.meta.reportingCurrencyOriginal = origCurrency;
    snap.meta.fxRateApplied = null;
    snap.meta.fxConversionFailed = true;
    snap.meta.fxConverted = false; // F-DP-008: not converted
    return snap;
  }
  // F-DP-024 / F-DQ-003 (Tag 181): per-currency provenance — even when FX_SOURCE
  // is fx-rates.json overall, a specific currency that wasn't in raw.rates is
  // still on the 2024 hardcoded fallback. Report that accurately per snapshot.
  const perCurrency = FX_PROVENANCE[fxKey] || FX_PROVENANCE_HARDCODED;
  if (FX_SOURCE === FX_PROVENANCE_HARDCODED || perCurrency === FX_PROVENANCE_HARDCODED) {
    if (FX_SOURCE === FX_PROVENANCE_HARDCODED) {
      console.warn(`FX-FALLBACK: using hardcoded 2024 rates for ${fxKey} — may be stale. Consider running refresh-fx.js`);
    }
    // Befund B: Voll-Pull-Bein → fxRateSourceReporting (siehe _stampFxSource).
    snap.meta.fxRateSourceReporting = perCurrency === 'live' ? FX_SOURCE : FX_MARKER_HARDCODED;
  } else {
    snap.meta.fxRateSourceReporting = FX_SOURCE;
  }

  // Combined factor: pence→pounds (÷100) then pounds→USD (*rate), or just *rate for normal currencies.
  const factor = isPence ? rate / 100 : rate;

  // Tag 232c-8 (audit F-DP-005 HIGH): detect the ADR pattern where Yahoo
  // returns marketCap and price.regularMarketPrice in the TRADING currency
  // (e.g. USD for NYSE-listed TSM/BABA/NU) while the financial reporting
  // currency is foreign (TWD/CNY/HKD). The financial-ccy factor (`factor`
  // above) is correct for annual/quarterly/metrics — those are in reporting
  // currency. But scaling trading-ccy mcap/price by the financial factor
  // produces ~32× too small numbers, then the $1B mcap floor at
  // pull-yahoo.js:1647 silently unlinks the snapshot. Companion fix to
  // Tag 232a-4 which closed the same gap in the price-only fast path.
  //
  // tradingCcy comes from snap.price.currency (Yahoo's quote response,
  // captured by the mapper). When it differs from origCurrency, the
  // ticker is an ADR-class and trading-fx-rate applies to mcap/price.
  // NEW-2/NEW-3 (2026-06-13 audit): snap.price is ONLY present on the
  // price-only fast-path; the full-pull mapper never builds snap.price, so
  // tradingCcyRaw was always null on full pulls and the ADR trading-factor
  // override (and the F-DQ-001 analyst-target fix that depends on it) were
  // dead — ADR marketCap/targets were silently scaled by the reporting-ccy
  // factor (~32× off for TWD-reporting ADRs like TSM). Fall back to
  // snap.meta.tradingCurrency (mapper line 814), which carries the trading
  // quote currency on every full pull.
  const tradingCcyRaw = (snap.price && snap.price.currency)
    ? String(snap.price.currency)
    : ((snap.meta && snap.meta.tradingCurrency) ? String(snap.meta.tradingCurrency) : null);
  let tradingFactor = factor;  // default: equals financial factor (no special handling)
  // Pence-Trennung: siehe _fxFactorFor. Dieser Zweig traegt die Nicht-USD-Melder, die in
  // GBp notieren (BNC.L, ULVR.L — EUR-Melder an der LSE); ohne die Trennung bekaeme ihre
  // marketCap hier denselben Pence-Teiler wie der Kurs.
  // Aggregates (cap, EV) use the major unit. Since P162b a missing financialCurrency on a
  // GBp/GBX quote falls back to GBP in the mapper, so this only matters for an explicit
  // GBp/GBX financialCurrency, which no snapshot carries (0 of 16,233 on 10.10.2026).
  let tradingAggFactor = rate;
  let tradingOverride = false;
  // Preserve the unit difference between GBP and GBp for per-share targets.
  if (tradingCcyRaw && tradingCcyRaw !== origCurrency) {
    // P0-Haertung 2 (F-CGPT-001): Pence-Sonderfall + V-SK-001-Validierung stecken in
    // _fxFactorFor; neu ist der Herkunfts-Stempel. Der Reporting-Kurs kann live sein
    // und der Handelskurs trotzdem aus der hartkodierten Tabelle stammen — dann ist
    // der Snapshot als Ganzes hartkodiert umgerechnet und muss das auch sagen.
    const tfx = _fxFactorFor(tradingCcyRaw);
    if (tfx) {
      tradingFactor = tfx.factor;
      tradingAggFactor = tfx.factorMajorUnit;
      tradingOverride = true;
      snap.meta.tradingCurrencyOriginal = tradingCcyRaw;
      snap.meta.tradingFxRateApplied = tradingFactor;
      _stampFxSource(snap, tfx.provenance);
    } else {
      // audit/fix F4 (2026-06-25): FAIL CLOSED. The trading currency differs from the
      // reporting currency (ADR-class) but FX_TO_USD has no finite rate for it. The
      // old code silently left tradingFactor = reporting `factor`, so marketCap (and
      // analyst targets) got scaled by the WRONG rate and the snapshot was written
      // with a mis-scaled mcap and NO flag — exactly the silent corruption the
      // reporting-missing branch (~line 306) already guards against. Mirror that
      // branch: flag fxConversionFailed (+ a directional tradingFxMissing marker) and
      // return so the full-pull loop's fxConversionFailed skip (~line 2088) DROPS the
      // ticker instead of persisting a silently mis-scaled marketCap.
      snap.meta.tradingCurrencyOriginal = tradingCcyRaw;
      snap.meta.tradingFxRateApplied = null;
      snap.meta.tradingFxMissing = true;
      snap.meta.fxConversionFailed = true;
      snap.meta.fxConverted = false;
      return snap;
    }
  }

  function scale(item) {
    if (item == null) return item;
    if (typeof item === 'number') return Number.isFinite(item) ? item * factor : item;
    if (typeof item !== 'object') return item;
    if ('value' in item) {
      const out = Object.assign({}, item);
      if (typeof item.value === 'number' && Number.isFinite(item.value)) out.value = item.value * factor;
      return out;
    }
    // balance-sheet rows: { totalCash, totalDebt, totalAssets }
    const out = {};
    for (const [k, v] of Object.entries(item)) {
      out[k] = (typeof v === 'number' && Number.isFinite(v)) ? v * factor : v;
    }
    return out;
  }

  // Tag 232c-8: dedicated scaler for trading-currency values (mcap, price).
  // Identical math to scale() but uses tradingFactor; identity when
  // tradingFactor === factor (the non-ADR common case, zero overhead).
  function scaleTradingBy(item, f) {
    if (item == null) return item;
    if (typeof item === 'number') return Number.isFinite(item) ? item * f : item;
    if (typeof item !== 'object') return item;
    if ('value' in item) {
      const out = Object.assign({}, item);
      if (typeof item.value === 'number' && Number.isFinite(item.value)) out.value = item.value * f;
      return out;
    }
    const out = {};
    for (const [k, v] of Object.entries(item)) {
      out[k] = (typeof v === 'number' && Number.isFinite(v)) ? v * f : v;
    }
    return out;
  }
  const scaleTrading = (item) => scaleTradingBy(item, tradingFactor);      // Stueck-Kurse
  const scaleAggregat = (item) => scaleTradingBy(item, tradingAggFactor);  // Groessen
  // Proven USD statement rows override the reporting factor while the mismatch remains visible.
  // MODEC is annual-only: its quarterly series still use the JPY reporting factor. Read the
  // UNSCALED revenueTTM before the metrics loop; omitted series preserves the original all-series scope.
  const stmt = _statementFactor(snap, origCurrency, factor);
  // Sweep 24.10., P301: a row that cannot be confirmed (financialCurrency or the revenue check missing,
  // another currency, mismatch gone) withholds its statement series instead of scaling them (G2, T2: null + marker).
  if (stmt.hold) {
    const held = holdStatementSeries(snap, stmt.series);
    console.warn(`::warning::${snap.meta.ticker}: statement-currency hand table row not verifiable (${stmt.reason}), ${held} statement values withheld - re-verify configs/statement-currency-hand-table.json`);
  }
  const scaleAnnual = (item) => scaleTradingBy(item, stmt.factor);
  const scaleQuarter = (item) => scaleTradingBy(item, stmt.series === 'annual' ? factor : stmt.factor);

  // Tag 232c-8: route marketCap through the trading scaler. Equivalent to
  // scale() when ticker is not ADR-class (tradingFactor === factor, no-op).
  // We intentionally do NOT scale snap.price here — the pre-Tag-232c-8 code
  // never scaled price either (price stays in trading currency by design,
  // consumed by callers that know how to combine it with the converted mcap).
  // Changing that invariant is out of scope for an HIGH-severity targeted fix.
  // Pence-Trennung 02.09.2026: marketCap ist eine GROESSE, kein Stueck-Kurs.
  if (snap.marketCap) snap.marketCap = scaleAggregat(snap.marketCap);
  // Tag 204 (Bug #2 — architectural, LOW severity): explicit metrics.* allow-list.
  // The previous code only scaled `metrics.revenueTTM` ad-hoc; any future
  // currency-denominated metrics field (e.g. fcfTTM, ebitda, enterpriseValue,
  // bookValuePerShare) would silently bypass FX conversion and stay in local ccy.
  // We enumerate explicitly here so additions are reviewed at this single site.
  // RATIOS (margin/growth/pe/sbcRatio/insidersOwnership) and counts (cashRunway in months)
  // are NOT included — they are unit-less or cancel out. AUSNAHME seit Waehrungs-Chunk 3:
  // priceSales ist KEIN einheitenloses Verhaeltnis (s. MISCH_VERHAELTNIS_METRIKEN oben).
  const CCY_DENOMINATED_METRICS = [
    'revenueTTM',
    'fcfTTM',            // currently absent from metrics.* but reserved
    'ebitda',            // POPULATED (Tag 219, financialData.ebitda) — reporting ccy, scaled by `factor` here. Correct: EBITDA is an income-statement quantity in the reporting currency.
    // ⚠ 'enterpriseValue' stand HIER und ist am 16.08.2026 (Waehrungs-Chunk 3) in
    // HANDELS_METRIKEN umgezogen — Yahoo liefert es in der HANDELS-Waehrung. Der alte
    // Kommentar an dieser Stelle hatte den .JK-Fall (Bericht USD / Handel IDR) bereits am
    // 27.07. gemessen, den Umbau aber vertagt, weil fuer die Gegenrichtung (Bericht und
    // Handel beide nicht USD) der Beleg fehlte. Der Beleg liegt jetzt vor: 9992.HK, EV
    // 191,26 Mrd gegen mcap 202,10 Mrd HKD ergibt 10,84 Mrd HKD Nettokasse = 9,3 Mrd CNY,
    // was Pop Marts ausgewiesener Nettokasse entspricht — EV ist in HKD, nicht in CNY.
    // Begruendung und Rechnung stehen an HANDELS_METRIKEN.
    'bookValuePerShare', // currently absent — reserved
    'cashPerShare'       // currently absent — reserved
  ];
  if (snap.metrics) {
    for (const k of CCY_DENOMINATED_METRICS) {
      if (snap.metrics[k]) snap.metrics[k] = scale(snap.metrics[k]);
    }
    // F-DQ-001 (Tag 233d): analyst price targets are quoted in TRADING currency
    // (same as `price`/`marketCap`), NOT the financial-reporting currency. Route
    // them through scaleTrading() (tradingFactor), mirroring how marketCap is
    // handled — scale()'s reporting `factor` mis-prices targets for ADR-class
    // tickers where tradingFactor !== factor. (Non-ADR: tradingFactor === factor,
    // so this is a no-op; the analyst-upside ratio vs currentPrice stays correct.)
    // Waehrungs-Chunk 3: derselbe Anwender wie im USD-Zweig (enterpriseValue kam dazu,
    // priceSales wird um das Misch-Verhaeltnis korrigiert).
    _skaliereHandelsMetriken(snap, scaleTrading, scaleAggregat, tradingAggFactor / factor, stmt.factor);
  }
  if (snap.annual) {
    for (const key of Object.keys(snap.annual)) {
      // NEW-4 (2026-06-13 audit): annualShares is a unit-less share COUNT, not a
      // currency amount. FX-scaling it inflated absolute share counts by the FX
      // factor for non-USD reporters (corrupting dcf-intrinsic-value's per-share
      // math) and desynced it from the unscaled meta.sharesOutstanding. YoY-ratio
      // consumers cancel the factor and are unaffected either way. Skip scaling.
      if (key === 'annualShares') continue;
      if (Array.isArray(snap.annual[key])) snap.annual[key] = snap.annual[key].map(scaleAnnual);
    }
  }
  if (snap.timeseries) {
    for (const key of Object.keys(snap.timeseries)) {
      // audit/fix A10: *Ends sind ISO-Datums-Strings (Perioden-Enden), keine
      // Währungsbeträge — gar nicht erst durch scale() jagen.
      // Nachgemessen 02.08.2026: scale() reicht Strings unverändert durch (Zeile 667:
      // typeof item !== 'object' -> return item), die Enden würden also auch OHNE dieses
      // continue heil bleiben. Der Skip ist die zweite Verteidigungslinie und bleibt —
      // er macht die Absicht explizit und haelt, falls scale() je numerischer wird.
      // (Der frühere Kommentar behauptete "das würde sie zu NaN machen" — das stimmt nicht.)
      if (key.endsWith('Ends')) continue;
      if (Array.isArray(snap.timeseries[key])) snap.timeseries[key] = snap.timeseries[key].map(scaleQuarter);
    }
  }
  snap.meta.reportingCurrencyOriginal = origCurrency;
  snap.meta.reportingCurrency = 'USD';
  // For GBp: store the effective combined factor (pence→USD = GBP_rate/100).
  // fxRateApplied reflects what was actually multiplied so callers can reverse if needed.
  //
  // FX7 — KOPPLUNG, NICHT NUR EIN PROTOKOLLFELD (Urteil `_COURT-A7-FX-2026-08-30.md`,
  // ENTSCHIED 72). `scripts/filter-snapshot-merge.js` (`milanFingerabdruck`) RECHNET DIESE
  // MULTIPLIKATION ZURUECK: es vergleicht die Milan-Spiegelbeine auf der Melde-Waehrung
  // (x / meta.fxRateApplied, kanonisiert auf 15 signifikante Stellen), weil zwei Beine
  // desselben Emittenten an verschiedenen Tagen gezogen werden und dann verschiedene Kurse
  // tragen — auf der konvertierten Ebene hielten gemessen 0 von 52 simulierten Faellen, und
  // der A7-Mengen-Riegel dort bricht den ganzen Tageslauf hart ab.
  //
  // DAHER GILT HIER, BEIM SCHREIBER: wer `fxRateApplied` je an einer anderen Stelle als in
  // `_convertSnapshotToUSD` setzt, den Stempel weglaesst oder ihn ohne die zugehoerige
  // Multiplikation schreibt, bricht die Rueckrechnung stromabwaerts — und zwar still, weil der
  // Leser dann eine falsche Melde-Ebene rekonstruiert statt zu werfen. Ein Waechter, der nur
  // beim Leser stuende, ueberlebte die naechste Aenderung an der FX-Strecke nicht.
  // Zusicherung des heutigen Standes: genau vier Schreibstellen (:866, :879, :903 und diese),
  // alle in dieser Funktion; jeder ungestempelte Rueckweg flaggt `fxConversionFailed` und der
  // Snapshot wird geloescht statt geschrieben (:3734-3738).
  snap.meta.fxRateApplied = factor;
  // F-DP-008: mark as converted to prevent double-scaling on subsequent calls
  snap.meta.fxConverted = true;
  return snap;
}

// Review-Nachzug (09.08.2026, Befund A): _convertSnapshotToUSD skaliert IN PLACE und in
// mehreren Schritten (metrics, dann annual, dann timeseries). Wirft es MITTEN in der
// Umrechnung, ist ein Teil des Snapshots umgerechnet und der Rest nicht — und weder
// fxConverted noch fxConversionFailed sind gesetzt. Der Aufrufer loggte das nur als WARN
// und schrieb den gemischt skalierten Snapshot als Erfolg weiter; sein Skip-Gate prueft
// fxConversionFailed === true, das genau dieser Weg nie setzte. Also fail-closed
// markieren: dann greift das vorhandene Gate und der Ticker faellt aus dem Lauf.
// Rueckgabe: true = umgerechnet, false = fail-closed markiert.
function _convertSnapshotToUSDGuarded(snap, onError) {
  try {
    _convertSnapshotToUSD(snap);
    return true;
  } catch (e) {
    if (e.code === yahooQ4.FAILURE_CODE) throw e;
    if (typeof onError === 'function') onError(e);
    if (snap && snap.meta) {
      snap.meta.fxConversionFailed = true;
      snap.meta.fxConverted = false;
    }
    return false;
  }
}

function _ts() { return new Date().toISOString(); }
function _log(level, msg) { console.log(`[${_ts()}] [${level}] ${msg}`); }

// ─── Mapper-Helpers ───────────────────────────────────────────────

function _y(obj, ...keys) {
  let cur = obj;
  for (const k of keys) {
    if (cur == null) return null;
    cur = cur[k];
  }
  // yahoo-finance2 unwrappt {raw, fmt} schon zu Number — meistens.
  if (cur && typeof cur === 'object' && 'raw' in cur) return cur.raw;
  return cur;
}

function _metric(value, source, confidence, asOf) {
  if (value == null || (typeof value === 'number' && !Number.isFinite(value))) return null;
  return { value, source, confidence, asOf };
}

// Stale-price gate (Daylauf 7): Yahoo's own trade time of the quote behind a market cap. asOf is the pull
// clock and says nothing about the quote (1WAF.MI: asOf 2026-10-23, quote from 2026-09-25). Read by
// lib/market-cap-guard.js. Accepts a Date (yahoo-finance2), epoch seconds or milliseconds, or an ISO string;
// 0 or a negative time is a missing stamp, never 01.01.1970.
function _quoteTime(v) {
  if (v && typeof v === 'object' && !(v instanceof Date) && 'raw' in v) v = v.raw;
  const ms = v instanceof Date ? v.getTime() : typeof v === 'number' ? (v < 1e11 ? v * 1000 : v) : typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
}

// A message time counts only when it was not in the future for the clock that received the message. Judged against a later
// clock, a wrong future time would turn into a known one as soon as that moment has passed.
function _usableQuoteTime(v, receivedAt) {
  const iso = _quoteTime(v), received = _quoteTime(receivedAt);
  return iso && received && iso <= received ? iso : null;
}

// The one place that judges the message time of an answer, called where the answer arrives (daily quote, quoteSummary price).
// It replaces the raw regularMarketTime by its two results, so no later step of the pull, whose clock has moved on, can judge again:
//   quoteTimes.high       time of the 52-week high, or null when unknown (missing, invalid or ahead of the clock on arrival)
//   quoteTimes.marketCap  the vendor's stamp as sent, for the market cap only (stale-price gate and floor carrier have their own rules)
// An answer that was received already passes unchanged.
function _receiveAnswer(answer, receivedAt) {
  if (!answer || typeof answer !== 'object' || answer.quoteTimes) return answer;
  const { regularMarketTime, ...rest } = answer;
  return { ...rest, quoteTimes: Object.freeze({ high: _usableQuoteTime(regularMarketTime, receivedAt), marketCap: _quoteTime(regularMarketTime) }) };
}

// The one builder of a 52-week high (full pull and daily quote): it always carries the time judged on arrival, null included.
// A missing field therefore only means a file from before 28.12.2026.
function _highMetric(value, source, confidence, asOf, quoteTimes) {
  const high = _metric(value, source, confidence, asOf);
  return high && { ...high, regularMarketTime: quoteTimes?.high ?? null };
}

// A stored time, null included, is final and only read. A file from before 28.12.2026 has the time only at the market cap, so
// every writer that changes the market cap secures it here FIRST: judged once by the market cap's own asOf, so with a
// valid asOf the day on which an old file is first touched changes nothing. (Where an earlier full pull kept the old accounts, that asOf
// is a little later than the arrival; the file does not tell.) Without an asOf only the clock of this run is left, and that day counts
// (0 of 16,100 stored files on 26.12.2026).
function _secureHighTime(snapshot, now) {
  const high = snapshot?.metrics?.fiftyTwoWeekHigh, cap = snapshot?.marketCap;
  if (!high) return null;
  if (high.regularMarketTime === undefined) high.regularMarketTime = _usableQuoteTime(cap?.regularMarketTime, _quoteTime(cap?.asOf) ?? now);
  return high.regularMarketTime;
}

// Reference day of a stale-price hold: the workflow day when it is a real day, else this pull's own clock day. A raw
// malformed RUN_DATE_UTC counted no age, so a known stale value lost its hold and was shown again.
const _holdRunDay = asOf => sizeExitRunDay(process.env, () => Date.parse(asOf));

// bug-fix (audit 2026-06-21): trim only TRAILING nulls, preserving interior null years so sibling
// annual arrays stay positionally aligned (methods zip annualRev[i] with annualOpInc[i]/annualFCF[i]
// /annualOCF[i] by index). The old .filter(Boolean) compacted nulls per-array, desyncing the index
// across fields. Matches the FTS path (_ftsExtractByYear) and annualRnD, which already null-preserve.
function _trimTrailingNull(mapped) {
  let end = mapped.length;
  while (end > 0 && mapped[end - 1] == null) end--;
  return mapped.slice(0, end);
}

// NRB-SK-001 (Hard Review 2026-07-31): a literal 0 annual revenue for a fiscal year
// that ALSO reports positive gross profit or positive operating income in that SAME
// year is a logical impossibility, not a real data point — gross profit can never
// exceed revenue (GP = Rev − COGS, COGS >= 0), so GP>0 or OpInc>0 requires Rev>0.
// Yahoo occasionally returns a literal 0 for totalRevenue where the true value is
// simply missing/mistagged. Downstream this 0 was read as -100% YoY growth AND as a
// zero margin denominator that triggers stale-value compression — treat it as
// unknown (null) instead of persisting an impossible data point as fact. Mutates
// annualRev in place (positionally aligned with annualOpInc/annualGP by construction
// at every call site — same source row per index).
// Tag 559: gilt WORTGLEICH fuer Quartale (GP = Umsatz − COGS kennt keine Periode) und
// wird seither auch von _mergeQuarterBundle aufgerufen, dort auf der GEWINNER-Reihe
// nach dem Merge. Die drei Reihen sind auch da index-aligned (dieselbe isHistQ- bzw.
// FTS-Row je Index).
function _nullOutImpossibleZeroRevenue(annualRev, annualOpInc, annualGP) {
  if (!Array.isArray(annualRev)) return annualRev;
  for (let i = 0; i < annualRev.length; i++) {
    const rev = annualRev[i];
    if (!rev || rev.value !== 0) continue;
    const gp = annualGP && annualGP[i];
    const oi = annualOpInc && annualOpInc[i];
    const gpPositive = gp && Number.isFinite(gp.value) && gp.value > 0;
    const oiPositive = oi && Number.isFinite(oi.value) && oi.value > 0;
    if (gpPositive || oiPositive) annualRev[i] = null;
  }
  return annualRev;
}

// Tag 559 (Interleaving-Wurzel Teil 2): _nonZeroCount ist die Nicht-Null-Zaehlung OHNE
// Null-Blindheit — eine literale 0 zaehlt NICHT als Datum. Nur fuer QUELLEN-
// Entscheidungen; die Werte selbst bleiben unangetastet (ein echtes 0-Umsatz-Quartal
// eines Pre-Revenue-Biotechs ist ein valides Datum). Kennt beide Formen, die diese
// Reihen tragen: rohe Zahl und {value:n}.
function _nonZeroCount(arr) {
  return (arr || []).filter(v => {
    const x = (v == null) ? null : (typeof v === 'number' ? v : v.value);
    return Number.isFinite(x) && x !== 0;
  }).length;
}

// ─── Beschluss _COURT-FTI-NULLWERTE-2026-09-02 (Q1, ratifiziert 12:20:22Z) ──────
// Zwei Fixe, EIN untrennbares Paket, unbedingt (keine Umgebungsschalter — FN-1).
//
// FIX 2 — _nullOutAllZeroGrossProfit: der symmetrische Partner zu
// _nullOutImpossibleZeroRevenue (NRB-SK-001). Dort war der Satz: ein 0-Umsatz-Jahr mit
// positivem GP/OpInc ist unmoeglich. Hier die Gegenrichtung: GP = Umsatz − COGS, also ist
// eine Bruttomarge von exakt 0,000 % ueber die GANZE Historie bei irgendwo positivem
// Umsatz kein Geschaeftsbetrieb, sondern die Fehlwert-Kodierung des Anbieters. Yahoo
// sendet den fehlenden Bruttogewinn in incomeStatementHistory als literale 0, nicht als
// null (Rohbefund FTI 2026-09-02); die Pipeline schrieb sie woertlich fort und
// marginLevel las daraus eine Bruttomarge von 0 % statt eines Fehlwerts.
//
// Drei Bedingungen, ALLE noetig:
//   (a) mindestens ZWEI belegte GP-Eintraege sind exakt 0
//   (b) KEIN GP-Eintrag ist von 0 verschieden  (ein einziges echtes Jahr rettet die Reihe)
//   (c) irgendein Umsatzjahr ist > 0           (Pre-Revenue-Faelle bleiben unberuehrt)
//
// (a) traegt die Verschaerfung aus FN-4 (Gericht, Stimme 2, strikt strengere Fassung):
// bei GENAU EINEM Datenpunkt ist die Fehlwert-Lesart eine Behauptung, keine
// Schlussfolgerung. Gemessener Preis der Verschaerfung: 1 Zeile von 2.014 (2923.TW,
// gp=[0] als einziger Eintrag der Historie).
//
// EINGESTANDENE KONZESSION (Gericht §2.2, Kipp-Bedingung K3, Waechter-Fall BP-8): eine
// ECHTE Null-Marge bei positivem Umsatz kann dieser Guard nicht von der Fehlwert-Kodierung
// unterscheiden. Im heutigen Bestand ist die Falsifikator-Population gemessen LEER — 0
// Zeilen, in denen BEIDE Quellen GP=0 bei positivem Umsatz melden. Taucht so ein Fall auf,
// geht die Frage zurueck ans Gericht; sie wird hier nicht selbst gelockert.
//
// Gibt die Zahl der genullten Eintraege zurueck (FN-2: der Guard ZAEHLT, was er loescht —
// ein Guard, der loescht ohne zu zaehlen, senkt die Alarm-Amplitude eines Massenausfalls,
// ohne einen Ersatzkanal zu stellen). Mutiert annualGP an Ort und Stelle, index-aligned zu
// annualRev per Konstruktion — dieselbe Zeile je Index wie bei _nullOutImpossibleZeroRevenue.
function _nullOutAllZeroGrossProfit(annualRev, annualGP) {
  if (!Array.isArray(annualGP) || annualGP.length === 0) return 0;
  let zeroYears = 0;
  for (const g of annualGP) {
    const x = (g == null) ? null : (typeof g === 'number' ? g : g.value);
    if (x == null || !Number.isFinite(x)) continue;
    if (x === 0) { zeroYears++; continue; }
    return 0; // (b) ein echter Wert -> keine Fehlwert-Kodierung
  }
  if (zeroYears < 2) return 0; // (a) FN-4: >= 2 dokumentierte Nulljahre
  const revPositive = (annualRev || []).some(r => {
    const x = (r == null) ? null : (typeof r === 'number' ? r : r.value);
    return Number.isFinite(x) && x > 0;
  });
  if (!revPositive) return 0; // (c)
  for (let i = 0; i < annualGP.length; i++) annualGP[i] = null;
  return zeroYears;
}

// FIX 1 / Seam — die Jahres-Entscheidungsregel steht jetzt auf MODUL-Ebene statt als
// Closure in pullAll, damit der Waechter sie AUSFUEHRT statt sie nachzubauen
// (Fehlerklasse F1334, dieselbe Begruendung wie beim _mergeQuarterBundle-Seam Tag 559).
//
// Die eigentliche Reparatur ist ein Wort: die Buendel-Dichte zaehlt mit _nonZeroCount
// statt _nonNullCount. Der QUARTALS-Zwilling tut das seit Tag 559 (_quarterBundleDensity,
// oben) mit der Begruendung, die dort woertlich steht: eine literale 0 ist kein Beleg
// dafuer, dass diese Quelle die Periode FUEHRT, sie ist genau die Polsterung, die den
// Defekt erzeugt. Der Fix wurde damals nur auf die Quartalsseite ausgerollt; die
// Jahresseite zaehlte weiter null-blind. Genau diese Asymmetrie hat FTI seine echte
// OpInc-Reihe gekostet: quoteSummary 4 Umsatz + 0 OpInc + 4 SCHEIN-Bruttogewinne + 4 NI
// = 12 gegen fundamentalsTimeSeries 4+4+0+4 = 12, Gleichstand, und bei Gleichstand
// behaelt quoteSummary. Mit _nonZeroCount steht es 8:12 und die echte Reihe kommt zurueck.
//
// Die UMSATZ-Vorabentscheidung bleibt bewusst bei _nonNullCount: ein echtes 0-Umsatz-Jahr
// (Pre-Revenue-Biotech) IST ein valides Datum — pull-yahoo.js:1246-1247 haelt genau das
// fest. Sie mitzuziehen ist Variante 1b, und die ist vom Gericht 2:0 fuer ein EIGENES
// Verfahren RESERVIERT (Beschluss Q3), nicht angenommen. Der Waechter pinnt das
// (UMAC-Abwesenheitsprobe, revNN [3,2] muss bei QS bleiben): eine stille Ausweitung nach
// 1b faellt dort rot auf.
//
// `opts` ist AUSSCHLIESSLICH Test-Naht (FN-1 gestattet sie ausdruecklich — der Waechter
// braucht beide Zaehlungen, um die Bruch-Probe fahren zu koennen). Produktion ruft ohne
// opts auf und zaehlt damit unbedingt nicht-null-blind.
function _incomeBundleDensity(b, counter) {
  const c = counter || _nonZeroCount;
  return c(b.annualRev) + c(b.annualOpInc) + c(b.annualGP) + c(b.annualNetIncome);
}
// T200: die Bilanzreihe wird als GANZE Reihe gewaehlt, und der Vergleich ist jetzt
// schema-bewusst.
//
// BEFUND (Messung 2026-08-30, `agent-reports/t198-t200-messung-2026-08-30.md`): entschieden
// hat allein die Zahl "brauchbarer" Zeilen. Die aeltere quoteSummary-Reihe kann die
// Tag-211l-Felder (currentAssets & Co.) STRUKTURELL nie tragen — ihr Zeilenbauer kennt die
// Schluessel nicht. Trug sie ueber Cash/Debt/Assets genug Zeilen, gewann sie die Abstimmung
// und nahm jeden currentAssets-Wert der FTS-Reihe mit. Gemessen am Live-Bestand: 2 Ticker
// mit Total-Verlust (BLD, CWAN), beide 4 Cache-Zeilen gegen 0 im Snapshot.
//
// WARUM KEIN FELD-FUER-FELD-MERGE: eine Bilanzzeile traegt KEINEN Perioden-Schluessel (kein
// endDate, kein Jahr — siehe mapFTSToBalance). Die beiden Reihen sind nur ueber ihren Index
// an dieselbe Geschaeftsjahr-Achse gebunden, und die kann divergieren (dafuer gibt es
// _realignFtsAnchoredSeries). Ein Merge ueber den Index waere bit-fuer-bit die
// Zwei-Quellen-Konstruktion, die Tag 559 auf der Ertragsseite entfernt hat: ein FTS-Feld
// Index-an-Index neben quoteSummary-Werten, durch nichts auf dasselbe Geschaeftsjahr
// verpflichtet. Ohne Join-Schluessel gibt es dafuer keine ehrliche Umsetzung.
//
// DIE REGEL: traegt genau eine der beiden Reihen die Tag-211l-Klasse, gewinnt DIESE —
// unabhaengig von der Zeilenzahl. Eine Reihe, die eine ganze Feldklasse nicht darstellen
// kann, ist keine gueltige Vergleichsgroesse dafuer. Sonst bleibt es bei der Zaehlung.
const BALANCE_TAG211L_FIELDS = ['currentAssets', 'currentLiabilities', 'totalLiabilities',
  'accountsReceivable', 'netPPE'];
const _balanceRowUsable = (r) => r != null && (r.totalDebt != null || r.totalCash != null
  || r.totalAssets != null || BALANCE_TAG211L_FIELDS.some((k) => r[k] != null));
const _balanceHasTag211l = (rows) => (rows || []).some(
  (r) => r != null && BALANCE_TAG211L_FIELDS.some((k) => r[k] != null));

/**
 * Welche Bilanzreihe gilt? Gibt {rows, reason, qsUsable, ftsUsable} zurueck — `reason`
 * benennt den Zweig, damit der Aufrufer zaehlen kann, wie oft die Schema-Regel greift.
 * Reine Funktion, exportiert, damit der Waechter sie AUSFUEHRT statt sie nachzubauen
 * (Fehlerklasse F1334, wie bei _nonNullCount und parseVollPullTicker).
 */
function chooseAnnualBalance(qsRows, ftsRows) {
  const qs = Array.isArray(qsRows) ? qsRows : [];
  const fts = Array.isArray(ftsRows) ? ftsRows : [];
  const qsUsable = qs.filter(_balanceRowUsable).length;
  const ftsUsable = fts.filter(_balanceRowUsable).length;
  const qs211 = _balanceHasTag211l(qs);
  const fts211 = _balanceHasTag211l(fts);
  // Schema-Zweig: nur wenn die reichere Reihe ueberhaupt etwas Brauchbares traegt. Eine
  // leere FTS-Reihe darf eine gefuellte quoteSummary-Reihe nie verdraengen.
  if (fts211 && !qs211 && ftsUsable > 0) {
    return { rows: fts, reason: 'schema-fts', qsUsable, ftsUsable };
  }
  if (qs211 && !fts211 && qsUsable > 0) {
    return { rows: qs, reason: 'schema-qs', qsUsable, ftsUsable };
  }
  if (ftsUsable > qsUsable) return { rows: fts, reason: 'count-fts', qsUsable, ftsUsable };
  return { rows: qs, reason: 'count-qs', qsUsable, ftsUsable };
}

// Dated years both bundles carry, with a finite revenue on both sides; `conflict` is the
// 0.5 % revenue-basis tolerance. ONE predicate for the merge guard below and for the
// newer-year check (_newerAnnualYear), so the two can never drift apart.
function _annualRevPairs(winner, other) {
  const dates = winner.annualRevEnds || [], otherDates = other.annualRevEnds || [];
  return dates.flatMap((end, i) => {
    const j = end ? otherDates.indexOf(end) : -1, a = winner.annualRev?.[i]?.value ?? winner.annualRev?.[i];
    const b = other.annualRev?.[j]?.value ?? other.annualRev?.[j];
    return j >= 0 && Number.isFinite(a) && Number.isFinite(b)
      ? [{ end, a, b, conflict: Math.abs(a - b) > Math.abs(a) * 0.005 }] : [];
  });
}

// Tag 1391 (Diagnose 30.09.2026, 9992.HK / SKS.AX): a strictly newer fiscal year that only
// the LOSING bundle carries used to vanish with it. FTS won on density and came back
// unchanged, so the annual growth leg (annualRev[0]/annualRev[1]) kept a growth one fiscal
// year old although Yahoo already delivered the newer year in quoteSummary.
// The newer year is NOT put into the annual series (round 2, owner rule: an automatic rule
// must not alter correct rows): pullAll records it as meta.annualRevNewerYear, and only the
// annual growth leg reads it (src/scoring/axes.js revAnnualLegYoY), i.e. only when the
// scoring cannot form a quarterly year-over-year pair. It is recorded only when ALL holds:
//  - every year of the kept bundle is dated, its newest year stands at index 0 and is itself
//    a full fiscal year (one FISCAL_YEAR_STEP_DAYS after the year before it) - the denominator;
//  - that newest kept year is shared by both bundles with revenue > 0, and every shared year
//    agrees within 0.5 % (same pairs, same tolerance as the conflict guard). A literal 0 is
//    vendor padding, not an observation (T2): it neither counts as overlap nor as conflict.
//    A sign flip is a real disagreement and blocks;
//  - the new year is dated, has revenue > 0, has the same statement identity (duration,
//    currency, unit, basis) as the kept newest year, and ends exactly one fiscal year after
//    it. A stub/transition period or a skipped year would make the YoY a wrong number.
//    NOTE: on today's Yahoo answers the statement-identity check cannot fire - both modules get
//    the same _statementPeriods defaults (12M / reporting currency / currency / yahoo-statement:
//    17,422 of 17,422 replayed descriptors, 01.10.2026). The real protection is the 350-380-day
//    step, revenue > 0 and the 0.5 % overlap; the identity check only guards a future source
//    that does carry its own descriptors.
// Both revenues are kept in the native statement currency; only their ratio is ever used,
// so no FX factor enters. Returns null when nothing qualifies. Pure, inputs untouched.
// 52/53-week fiscal years end 364 or 371 days apart; a calendar year 365/366. Anything
// outside this window is not "the next fiscal year".
const FISCAL_YEAR_STEP_DAYS = { min: 350, max: 380 };
function _newerAnnualYear(winner, other) {
  const dates = winner.annualRevEnds || [], otherDates = other.annualRevEnds || [];
  if (!dates.length || dates.length !== (winner.annualRev || []).length || dates.some(d => !d)) return null;
  const oneYear = (from, to) => {
    const days = from && to ? (Date.parse(to) - Date.parse(from)) / 86400000 : NaN;
    return days >= FISCAL_YEAR_STEP_DAYS.min && days <= FISCAL_YEAR_STEP_DAYS.max;
  };
  const sorted = dates.slice().sort().reverse(), newest = sorted[0];
  if (dates[0] !== newest || !oneYear(sorted[1], newest)) return null;
  const shared = _annualRevPairs(winner, other).filter(p => p.a !== 0 && p.b !== 0);
  const kept = shared.find(p => p.end === newest && p.a > 0);
  if (!kept || shared.some(p => p.conflict)) return null;
  const period = (b, end) => (b._periods || []).find(p => p && p.end === end);
  const sameStatement = (a, b) => a && b && ['duration', 'currency', 'unit', 'basis'].every(k => a[k] != null && a[k] === b[k]);
  const ref = period(winner, newest);
  const o = otherDates.findIndex(end => oneYear(newest, end));
  const rev = o >= 0 ? (other.annualRev?.[o]?.value ?? other.annualRev?.[o]) : null;
  if (o < 0 || !(Number.isFinite(rev) && rev > 0) || !sameStatement(ref, period(other, otherDates[o]))) return null;
  return { end: otherDates[o], revenue: rev, priorEnd: newest, priorRevenue: kept.a, currency: ref.currency };
}

function mergeAnnualIncomeBundle(qsB, ftsB, opts) {
  // Genau EINE Stelle traegt die Produktions-Zaehlung: der Default von
  // _incomeBundleDensity. `undefined` heisst hier "nimm sie" — eine zweite Kopie der
  // Wahl waere die Drift-Klasse, die diesen Bug ueberhaupt erzeugt hat (Tag 559 wurde
  // auf einer Seite ausgerollt und auf der anderen nicht).
  const counter = (opts && opts.densityNonZero === false) ? _nonNullCount : undefined;
  const revCounter = (opts && opts.revNonZero) ? _nonZeroCount : _nonNullCount;
  const qsRev = revCounter(qsB.annualRev);
  const ftsRev = revCounter(ftsB.annualRev);
  const winner = ftsRev !== qsRev ? (ftsRev > qsRev ? ftsB : qsB)
    : _incomeBundleDensity(ftsB, counter) > _incomeBundleDensity(qsB, counter) ? ftsB : qsB;
  const other = winner === qsB ? ftsB : qsB;
  const dates = winner.annualRevEnds || [], otherDates = other.annualRevEnds || [];
  // Keep main's complete winner when the revenue bases disagree by over 0.5%.
  if (_annualRevPairs(winner, other).some(p => p.conflict)) return winner;
  const fields = ['annualRev', 'annualOpInc', 'annualGP', 'annualNetIncome', 'annualCostOfRevenue'];
  const comparable = (w, o) => {
    const a = winner._periods?.[w], b = other._periods?.[o];
    return a && b && ['duration', 'currency', 'unit', 'basis'].every(k => a[k] != null && a[k] === b[k]);
  };
  // Period joins require a dated statement. Legacy caches retain the old choice.
  const missingOp = otherDates.some((end, i) => end && dates.includes(end) &&
    comparable(dates.indexOf(end), i) && other.annualOpInc?.[i] != null && winner.annualOpInc?.[dates.indexOf(end)] == null);
  if (!missingOp || !dates.length || dates.some(d => !d) || otherDates.some(d => !d)) return winner;
  const allDates = [...new Set([...dates, ...otherDates.filter((end, i) => comparable(0, i))])].sort().reverse();
  const result = Object.fromEntries(fields.map(k => [k, []]));
  result._periods = [];
  for (const end of allDates) {
    const w = dates.indexOf(end), o = otherDates.indexOf(end);
    // Move complete rows only after all shared revenue bases passed the conflict check.
    const useOther = w < 0 || (o >= 0 && comparable(w, o) && other.annualOpInc?.[o] != null && winner.annualOpInc?.[w] == null);
    const from = useOther ? other : winner, index = useOther ? o : w;
    for (const k of fields) result[k].push(from[k]?.[index] ?? null);
    result._periods.push(from._periods?.[index] || null);
  }
  for (const k of fields) result[k + 'Ends'] = allDates.slice();
  result._periodMerged = true;
  return result;
  // Umsatz-Gleichstand → Buendel-Dichte; FTS gewinnt nur strikt reicher (erhaelt das
  // bisherige "QS behaelt es bei Gleichstand"-Vorverhalten).
}

// Tag 559: das QUARTALS-Buendel (revenueQ/opIncQ/grossProfitQ/netIncomeQ + die drei
// Ends) kommt aus EINER Quelle, entschieden von EINER Regel — die Quartals-Spiegelung
// des Jahres-Fixes F2 (mergeAnnualIncomeBundle, fba7f69f3f vom 2026-06-25).
//
// Zwei Defekte lagen vorher hier, beide aus der Familie der verschraenkten Jahresreihen:
//
// (a) NULL-BLINDHEIT der Gewinner-Zaehlung. Verglichen wurde mit _nonNullCount-Semantik,
//     und die zaehlt eine literale 0 als Datum. Melder mit Halbjahres-/unregelmaessigem
//     Rhythmus (JP, HK, CN, EU, SG) liefern in quoteSummary nullgepolsterte
//     Zwischenquartale — 8015.T: [0, 2967G, 0, 2594G] —, die damit als VIER volle
//     Quartale gegen die echten FTS-Quartale antraten und gewannen. Eine 0 ist kein
//     Beleg dafuer, dass diese Quelle das Quartal FUEHRT; sie ist genau die Polsterung,
//     die den Defekt erzeugt. Deshalb _nonZeroCount.
//
// (b) FELD-FUER-FELD-SPLIT zwischen Rev/NI und den Nachbarn. netIncomeQ wurde
//     BEDINGUNGSLOS aus FTS gesetzt, waehrend revenueQ/opIncQ/grossProfitQ dem
//     Zaehl-Vergleich folgten. Gewann quoteSummary, stand ein FTS-Nettoergebnis
//     Index-fuer-Index neben quoteSummary-Umsatzquartalen — zwei Quellen, durch nichts
//     auf dasselbe Quartal verpflichtet. Das ist bit-fuer-bit die Zwei-Regeln-
//     Konstruktion, die auf der Jahresseite die Fremdwert-Einschuebe erzeugt hat.
//
// Entscheidungsregel exakt wie mergeAnnualIncomeBundle: Umsatz-Zaehlung zuerst, bei
// Gleichstand die Buendel-Dichte, FTS gewinnt nur strikt reicher (QS behaelt es bei
// Gleichstand — Vorverhalten). Geschwister folgen bedingungslos, auch wenn leer, damit
// keine quellfremden Reste stehen bleiben.
//
// Danach NRB-SK-001 auf der Gewinner-Reihe: ein 0-Umsatz-Quartal mit positivem GP/OpInc
// im SELBEN Quartal ist genauso unmoeglich wie das 0-Umsatz-Jahr. Auf einer Kopie der
// Umsatzreihe, damit das (evtl. aus dem FTS-Cache stammende) Eingabe-Objekt unberuehrt
// bleibt. Gibt ein neues Buendel zurueck, mutiert die Eingaben nicht.
function _quarterBundleDensity(b) {
  return _nonZeroCount(b.revenueQ) + _nonZeroCount(b.opIncQ) +
         _nonZeroCount(b.grossProfitQ) + _nonZeroCount(b.netIncomeQ);
}
function _mergeQuarterBundle(qsB, ftsB) {
  const qsRev = _nonZeroCount(qsB.revenueQ);
  const ftsRev = _nonZeroCount(ftsB.revenueQ);
  const winner = (ftsRev !== qsRev)
    ? (ftsRev > qsRev ? ftsB : qsB)
    : (_quarterBundleDensity(ftsB) > _quarterBundleDensity(qsB) ? ftsB : qsB);
  const revenueQ = (winner.revenueQ || []).slice();
  const opIncQ = winner.opIncQ || [];
  const grossProfitQ = winner.grossProfitQ || [];
  _nullOutImpossibleZeroRevenue(revenueQ, opIncQ, grossProfitQ);
  return {
    revenueQ, opIncQ, grossProfitQ,
    netIncomeQ: winner.netIncomeQ || [],
    // audit/fix A10 + NRE-SC-001 Teil 1: jedes Ends-Array bewegt sich als EINE Einheit
    // mit seiner Wert-Serie. Cache-Eintraege VOR A10 haben keine Enden → _alignEnds
    // liefert eine ehrliche null-Serie in Serien-Laenge (kein Fabrizieren).
    revenueQEnds: _alignEnds(winner.revenueQEnds, revenueQ),
    grossProfitQEnds: _alignEnds(winner.grossProfitQEnds, grossProfitQ),
    opIncQEnds: _alignEnds(winner.opIncQEnds, opIncQ),
    _source: winner === ftsB ? 'fts' : 'quoteSummary',
  };
}

function _arr(history, key) {
  if (!Array.isArray(history)) return [];
  return _trimTrailingNull(history.map(r => {
    const v = _y(r, key);
    return v == null ? null : { value: v };
  }));
}

// audit/fix A10 (2.3-Vorbedingung, §4b Fundamental-Delivery-IC): das Perioden-Ende
// eines Quartals als ISO-Tag "YYYY-MM-DD". Akzeptiert Date, {raw:epoch}, epoch-Zahl
// (Sekunden ODER ms) und "YYYY-MM-DD…"-String. null wo unbekannt — nie fabrizieren.
function _isoDay(v) {
  if (v == null) return null;
  if (typeof v === 'object' && !(v instanceof Date) && 'raw' in v) v = v.raw;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString().slice(0, 10) : null;
  if (typeof v === 'number' && Number.isFinite(v)) {
    const ms = v < 1e12 ? v * 1000 : v;   // Yahoo-Epochs sind Sekunden, nicht ms
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
  }
  if (typeof v === 'string') {
    const m = v.match(/^\d{4}-\d{2}-\d{2}/);
    return m ? m[0] : null;
  }
  return null;
}

// audit/fix A10: Ends-Array index-aligned und LÄNGENGLEICH zu seiner value-Serie
// halten. Fehlt es (z. B. FTS-Cache-Treffer VOR A10 hat keine Enden) → ehrliche
// null-Serie gleicher Länge, kein Fabrizieren. Geschwister-Feld, ändert value-Shape nie.
function _alignEnds(ends, values) {
  const n = Array.isArray(values) ? values.length : 0;
  if (Array.isArray(ends) && ends.length === n) return ends;
  return new Array(n).fill(null);
}

// Carry the source's statement identity independently of converted numeric arrays.
function _statementPeriods(rows, duration, currency, fetchedAt, dateKey = 'date') {
  return (rows || []).map(r => ({ end: _isoDay(_y(r, dateKey)),
    duration: r.periodType || duration, currency: r.currencyCode || currency,
    unit: r.unit || 'currency', basis: r.statementBasis || 'yahoo-statement', fetchedAt }));
}

// Move values and their own dates together. QS may reuse its own existing dates;
// an undated legacy FTS cache must never borrow dates from another answer.
function _applyAnnualIncomeWinner(annual, winner, winnerIsQS) {
  if (!annual || !winner) return annual;
  // Die bisherigen Enden VOR dem Tausch sichern — sie gehoeren zu den QS-Werten.
  const vorher = {
    rev: annual.annualRevEnds, gp: annual.annualGPEnds, oi: annual.annualOpIncEnds,
  };
  annual.annualRev = winner.annualRev;
  annual.annualOpInc = winner.annualOpInc;
  annual.annualGP = winner.annualGP;
  annual.annualNetIncome = winner.annualNetIncome;
  // Gewinnt QS, sind es dieselben Werte — die Enden bleiben gueltig, _alignEnds prueft
  // nur noch die Laenge. Gewinnt ein fremdes Bundle, sind sie ungueltig -> hart null.
  annual.annualRevEnds = _alignEnds(winner.annualRevEnds || (winnerIsQS ? vorher.rev : null), annual.annualRev);
  annual.annualGPEnds = _alignEnds(winner.annualGPEnds || (winnerIsQS ? vorher.gp : null), annual.annualGP);
  annual.annualOpIncEnds = _alignEnds(winner.annualOpIncEnds || (winnerIsQS ? vorher.oi : null), annual.annualOpInc);
  annual.annualNetIncomeEnds = _alignEnds(winner.annualNetIncomeEnds, annual.annualNetIncome);
  return annual;
}

// ─── Tag 203: Fintech-aware OpInc fallback ────────────────────────
// Yahoo's `incomeStatementHistory.operatingIncome` (and FTS counterpart) is
// null for many Financial-Services tickers — banks (JPM, BAC), credit (UPST,
// SOFI, NU), insurance (LMND) — because the bank/insurance income statement
// uses a different chart-of-accounts (net interest income, premiums,
// provisions). Downstream methods that depend on annualOpInc (loss-magnitude-
// guard, metric-divergence-guard, ni-volatility-guard) then silently exit
// `computable:false`, preventing profitable fintech (NU) from being scored.
//
// This helper derives a per-year OpInc estimate from fields that ARE present
// in the canonical payload, only when:
//   (a) sector === 'Financial Services'  (sector-gated; never fires for tech)
//   (b) annualOpInc is empty after both quoteSummary + FTS paths
//
// Three derivation paths, tried in order:
//   1. "computed-bank":      OpInc[y] = totalRev[y] − totalOpEx[y] − provisionForCreditLosses[y]
//   2. "computed-insurance": OpInc[y] = totalRev[y] − costOfRev[y] − SG&A[y]
//   3. "computed-margin":    OpInc[y] = totalRev[y] × (operatingMargins TTM)
// Path 3 is the universal fallback — it works whenever Yahoo provides revenue
// and an operatingMargin metric (almost always true), even though it folds
// year-by-year volatility into a single TTM margin. Methods can flag this
// as derived via `meta.opIncSource`.
//
// Returns { values: [{value:n}, ...]  // latest-first, _arr-compatible
//         , source: 'computed-bank' | 'computed-insurance' | 'computed-margin' | null }
// `null` source means no fallback was possible (annualRev empty AND no margin).
function _deriveOpIncForFinancials(isHist, annualRev, operatingMarginsRaw) {
  // Path 1 & 2: try per-year line-item extraction from raw isHist rows.
  // Banks: totalRev − totalOperatingExpenses − provisionForLoanLeasesAndCreditLosses.
  // Insurance: totalRev − costOfRevenue − sellingGeneralAdministrative.
  // Yahoo legacy isHist rarely populates these for financials (as of 2026),
  // but if it ever does we prefer the line-item derivation over margin × rev.
  const rows = Array.isArray(isHist) ? isHist : [];
  const bankYearly = [];
  const insYearly = [];
  let bankNonNull = 0;
  let insNonNull = 0;
  for (const r of rows) {
    const rev = _y(r, 'totalRevenue');
    if (rev == null) { bankYearly.push(null); insYearly.push(null); continue; }
    // Bank pattern.
    // Tag 206j (Bug-Hunt Agent D MEDIUM F4): only emit a bank-derived OpInc
    // when BOTH operatingExpenses AND provisionForCreditLosses are present.
    // Previously `provisionForCreditLosses ?? 0` defaulted to zero, which
    // SILENTLY OVERSTATES OpInc by 5-15% of revenue for credit-heavy banks
    // where Yahoo omits the provision line (JPM, BAC, C class). Without the
    // provision the bank-pattern math is incomplete — better to push null and
    // let the insurance or margin-fallback paths handle the year.
    const opEx = _y(r, 'totalOperatingExpenses') ?? _y(r, 'operatingExpense');
    const provCL = _y(r, 'provisionForLoanLeasesAndCreditLosses')
                ?? _y(r, 'provisionForCreditLosses');  // NO fallback to 0
    if (opEx != null && provCL != null) {
      bankYearly.push({ value: rev - opEx - provCL });
      bankNonNull++;
    } else {
      bankYearly.push(null);
    }
    // Insurance pattern
    const cor = _y(r, 'costOfRevenue');
    const sga = _y(r, 'sellingGeneralAdministrative');
    if (cor != null && sga != null) {
      insYearly.push({ value: rev - cor - sga });
      insNonNull++;
    } else {
      insYearly.push(null);
    }
  }
  // Prefer the path with the most non-null derived years.
  // F-004 (audit 2026-06-08): keep null placeholders — .filter(Boolean) compressed
  // the array, so annualOpInc[i] referenced a DIFFERENT fiscal year than
  // annualRev[i] for any bank/insurer with a gap year (JPM/BAC/NU/SOFI pattern).
  // Same alignment rule as the FTS path (F-DP-003); consumers null-check entries.
  if (bankNonNull > 0 && bankNonNull >= insNonNull) {
    return { values: bankYearly, source: 'computed-bank' };
  }
  if (insNonNull > 0) {
    return { values: insYearly, source: 'computed-insurance' };
  }

  // Path 3 (universal): margin × revenue. operatingMarginsRaw is a fraction
  // (Yahoo: 0.43741 = 43.741%). Skip if either input missing.
  if (typeof operatingMarginsRaw !== 'number' || !Number.isFinite(operatingMarginsRaw)) {
    return { values: [], source: null };
  }
  if (!Array.isArray(annualRev) || annualRev.length === 0) {
    return { values: [], source: null };
  }
  const derived = annualRev
    .map(r => (r && typeof r.value === 'number' && Number.isFinite(r.value))
        ? { value: r.value * operatingMarginsRaw }
        : null);
  // F-004: null placeholders preserved here too (same mechanism as the bank/
  // insurance paths above) — emptiness now means "no non-null entry".
  if (!derived.some(Boolean)) return { values: [], source: null };
  return { values: derived, source: 'computed-margin' };
}

// ─── Mapper ────────────────────────────────────────────────────────

function mapYahooToCanonical(yahoo, watchlistEntry, asOf) {
  const SRC = 'yahoo_quoteSummary';
  const CONF = 0.9;
  const sd = yahoo.summaryDetail || {};
  const fd = yahoo.financialData || {};
  const ks = yahoo.defaultKeyStatistics || {};
  const ap = yahoo.assetProfile || {};
  const pr = _receiveAnswer(yahoo.price, asOf) || {}; // pullAll received it already; a direct caller hands over the raw answer here
  const { quoteTimes } = pr;
  const isHist = (yahoo.incomeStatementHistory && yahoo.incomeStatementHistory.incomeStatementHistory) || [];
  const isHistQ = (yahoo.incomeStatementHistoryQuarterly && yahoo.incomeStatementHistoryQuarterly.incomeStatementHistory) || [];
  const cfHist = (yahoo.cashflowStatementHistory && yahoo.cashflowStatementHistory.cashflowStatements) || [];
  const bsHist = (yahoo.balanceSheetHistory && yahoo.balanceSheetHistory.balanceSheetStatements) || [];

  const revGrowth = _y(fd, 'revenueGrowth');
  const revGrowthYoY = revGrowth != null ? revGrowth * 100 : null;

  // Annual-Arrays (latest first)
  const annualRev = _arr(isHist, 'totalRevenue');
  let annualOpInc = _arr(isHist, 'operatingIncome');
  const annualNetIncome = _arr(isHist, 'netIncome');
  const annualGP = _arr(isHist, 'grossProfit');
  // A' (05.09.2026): COGS derselben Zeilen — Eingang fuer die GP-Ableitung im Buendel-Seam.
  const annualCostOfRevenue = _arr(isHist, 'costOfRevenue');
  // _arr trimmt nachlaufende Nullen JE FELD (Review 05.09., HIGH): fehlt COGS nur im aeltesten
  // Jahr, waere die Reihe kuerzer als annualRev und die Ableitung liefe fuer den GANZEN Ticker
  // ins Leere. Deshalb an annualRev ausrichten — dieselben isHist-Zeilen, newest-first, also nur
  // am Ende auffuellen bzw. kappen; die Indizes bleiben Jahr fuer Jahr identisch.
  while (annualCostOfRevenue.length < annualRev.length) annualCostOfRevenue.push(null);
  annualCostOfRevenue.length = annualRev.length;
  // NRB-SK-001: null out any literal 0 revenue year that contradicts positive
  // native GP/OpInc in the same year, BEFORE it can feed the sector-OpInc
  // derivation below (which multiplies annualRev × operatingMargin).
  _nullOutImpossibleZeroRevenue(annualRev, annualOpInc, annualGP);
  // FTI-Beschluss 02.09.2026, Fix 2 (unbedingt): die Gegenrichtung desselben
  // Kohaerenz-Gedankens. Muss VOR der Sektor-OpInc-Ableitung stehen, aus demselben Grund
  // wie NRB-SK-001 — und vor dem Buendel-Merge in pullAll, damit die Schein-Dichte der
  // Nullreihe die Quellenwahl nicht mehr kauft.
  const _gpZeroYearsQS = _nullOutAllZeroGrossProfit(annualRev, annualGP);

  // Tag 203: sector-aware OpInc fallback for Financial Services.
  // Yahoo's incomeStatementHistory.operatingIncome is null for banks (JPM,
  // BAC), credit (UPST, SOFI, NU), and insurance (LMND) because the bank/
  // insurance chart-of-accounts differs from industrials. Compute a per-year
  // OpInc estimate so downstream methods (loss-magnitude-guard, ni-volatility-
  // guard, metric-divergence-guard) become computable on profitable fintech.
  // SECTOR-GATED: never fires for non-financial sectors. Source recorded in
  // meta.opIncSource so methods can flag derived data. The FTS-merge in
  // pullAll re-applies this fallback if FTS also produced empty (see line ~990).
  // A1/K1.2 (Urteil T164, ENTSCHIED 15 vom 29.08.2026): 'native' ist tot. Yahoo bereinigt
  // die Reihe still und unversioniert — 'yahoo-adjusted' sagt das, 'native' behauptete eine
  // Roh-Herkunft, die es nie gab. Vollstaendige Semantik aller Werte: scripts/opinc-source-migrate.js.
  let opIncSource = annualOpInc.length > 0 ? 'yahoo-adjusted' : null;
  const _sectorRaw = _y(ap, 'sector') || null;
  const _opMargRaw = _y(fd, 'operatingMargins');
  // Tag 206f (Bug-Hunt Agent D HIGH F3): Yahoo occasionally returns 'Financials'
  // (singular) instead of 'Financial Services' for holding-co's (BX, KKR class).
  // Strict equality missed those — fallback never ran for them.
  const _isFinancialSector = (_sectorRaw === 'Financial Services' || _sectorRaw === 'Financials');
  if (annualOpInc.length === 0 && _isFinancialSector) {
    const derived = _deriveOpIncForFinancials(isHist, annualRev, _opMargRaw);
    if (derived.values.length > 0 && derived.source) {
      annualOpInc = derived.values;
      opIncSource = derived.source;
    }
  }
  // Tag 202: annualRnD backfill from quoteSummary.incomeStatementHistory.
  // Bug #25 added FTS-based extraction, but Yahoo's FTS `financials` module
  // omits R&D for some tickers (ASML, V, MA, MSFT, NVDA, GOOG observed).
  // The legacy `incomeStatementHistory.researchDevelopment` field is still
  // populated for those names → use it as a primary source and let FTS
  // override below only when FTS has strictly more non-null entries.
  // Preserves positional alignment with annualRev (same isHist iteration).
  // Stored as raw numbers (latest-first) to match the FTS annualRnD shape.
  const annualRnDFromQS = (isHist || []).map(r => {
    const v = _y(r, 'researchDevelopment');
    return v != null ? v : null;
  });
  // P0-Fix Tag 13: capex-fallback `|| 0` ist gefährlich.
  // NVDA hat real $35B Capex/Jahr — wegfallen lassen verfälscht FCF um Milliarden.
  // Wenn capex unknown, FCF=null statt overstated.
  const annualFCF = _trimTrailingNull((cfHist || []).map(r => {
    const op = _y(r, 'totalCashFromOperatingActivities');
    const capex = _y(r, 'capitalExpenditures');
    if (op == null || capex == null) return null;  // interior null preserved (positional alignment)
    return { value: op + capex };  // Yahoo capex ist negativ → echte Subtraktion
  }));
  // Bug #23: annualOCF never written to snapshot — premium-compounder-proof check #6
  // ((Capex+R&D)/OCF) was always computable:false. Extract OCF directly from cfHist.
  const annualOCF = _trimTrailingNull((cfHist || []).map(r => {
    const op = _y(r, 'totalCashFromOperatingActivities');
    return op != null ? { value: op } : null;  // interior null preserved (positional alignment)
  }));
  // P0-Fix Tag 13: 0+0 wenn beide undefined ist semantisch falsch — Engine sieht Debt=0 statt null.
  // Plus: Yahoo-Field-Name-Drift seit Nov 2024 — multi-fallback für cash.
  const annualBalance = _trimTrailingNull((bsHist || []).map(r => {
    const cash = _y(r, 'cash')
              ?? _y(r, 'cashAndCashEquivalents')
              ?? _y(r, 'cashAndShortTermInvestments');
    const std = _y(r, 'shortLongTermDebt');
    const ltd = _y(r, 'longTermDebt');
    // F-NY-002 (audit 2026-06-08, decided 2026-06-10): absence-as-zero summing is
    // KEPT deliberately — 12.4% of live snapshots carry _debtPartial (568/4589),
    // almost always a genuinely absent current-debt line item; nulling totalDebt
    // when either component is missing would destroy leverage data for all of them.
    // The understatement risk is surfaced instead: _debtPartial is persisted and
    // net-debt-ebitda exposes it as debtPartialFlag in its components.
    // audit F-A-2026-06-21: the _debtPartial flag's consumer-contract risk —
    // it is a boolean that says NOTHING about which leg is missing, so every
    // downstream method must individually opt in to size the understatement and
    // most don't. Hardening (summing itself is out-of-scope / forbidden to change):
    // also persist _debtPartialReason so consumers can tell a missing current-debt
    // line (usually benign) from a missing long-term-debt line (materially
    // understates leverage). Failure mode prevented: silent leverage
    // understatement going unsized because the partial-debt signal carried no
    // direction.
    const totalDebt = (std == null && ltd == null) ? null : (std || 0) + (ltd || 0);
    const _debtPartial = totalDebt != null && (std == null || ltd == null); // F-DQ-001
    const _debtPartialReason = _debtPartial ? (std == null ? 'no-current-debt' : 'no-long-term-debt') : null; // audit F-A-2026-06-21
    const totalAssets = _y(r, 'totalAssets');
    if (cash == null && totalDebt == null && totalAssets == null) return null;  // interior null preserved
    return { totalCash: cash, totalDebt, totalAssets, ...(_debtPartial ? { _debtPartial: true, _debtPartialReason } : {}) };
  }));

  // Quartalsweise Timeseries (latest first → wir flippen NICHT, Engine erwartet latest=index 0)
  const revenueQ = _arr(isHistQ, 'totalRevenue');
  const opIncQ = _arr(isHistQ, 'operatingIncome');
  const grossProfitQ = _arr(isHistQ, 'grossProfit');
  // Tag 559: netIncomeQ aus DERSELBEN isHistQ-Row wie die drei Geschwister (Feldname
  // wie im Jahres-Pfad weiter oben: `_arr(isHist,'netIncome')`). Vorher gab es auf der
  // quoteSummary-Seite ueberhaupt keine Quartals-NI-Reihe — canonical.timeseries.netIncomeQ
  // wurde im Merge BEDINGUNGSLOS aus FTS gesetzt. Genau diese Asymmetrie (ein Feld folgt
  // einer anderen Regel als seine Nachbarn) ist die Wurzel der verschraenkten Reihen, die
  // auf der Jahresseite mit fba7f69f3f (F2, 2026-06-25) geschlossen wurde. Mit einer
  // echten QS-Reihe kann das Quartals-Buendel als EINE Einheit aus EINER Quelle kommen,
  // ohne dass die Nettoergebnis-Quartale verloren gehen.
  const netIncomeQ = _arr(isHistQ, 'netIncome');
  // audit/fix A10 (2.3-Vorbedingung, §4b Delivery-IC): Perioden-Ende je Quartal aus
  // DERSELBEN isHistQ-Row (endDate), index-aligned & längengleich zu revenueQ (das
  // _arr trailing-null-getrimmt hat → slice auf revenueQ.length hält den Index).
  const revenueQEnds = isHistQ.slice(0, revenueQ.length).map(r => _isoDay(_y(r, 'endDate')));
  // A10-Symmetrie: grossProfitQ trimmt via _arr unabhängig von revenueQ → eigenes slice
  // auf grossProfitQ.length (beide newest-anchored an isHistQ[0], Index bleibt aligned).
  const grossProfitQEnds = isHistQ.slice(0, grossProfitQ.length).map(r => _isoDay(_y(r, 'endDate')));
  // NRE-SC-001 Teil 1: dieselbe Symmetrie für opIncQ — die dritte Quartalsreihe hatte als
  // einzige kein Perioden-Ende. revenueQEnds ersatzweise zu nehmen trägt NICHT: _arr trimmt
  // jede Reihe einzeln auf ihre letzte Nicht-Null, die Längen laufen also auseinander (eine
  // Firma kann ein operatives Ergebnis für ein Quartal führen, für das kein Umsatz gemeldet
  // ist). Reines Substrat, KEIN Guard — der Guard würde Scores ändern.
  const opIncQEnds = isHistQ.slice(0, opIncQ.length).map(r => _isoDay(_y(r, 'endDate')));

  // FCF-Margin TTM
  // Tag 206b (Bug-Hunt Agent B HIGH-4): Yahoo's fcfMarginTTM is sometimes
  // mathematically implausible — values >200% are virtually always a one-time
  // event (asset sale, divestiture, tax-refund, REIT fair-value movement, M&A
  // working-capital flush). Examples observed: GPT.AX 598%, ASX.AX 275%,
  // 600816.SS 280%. Propagating these inflates R40, pbScore, score-aggregator
  // ratios — every downstream consumer is poisoned.
  //
  // Pattern-based bound: |fcfMargin| > 200% is the smoking gun. Real anchors
  // top out around 50% (MSFT 30, NVDA 27, MA 50, GOOG 25, V 50). Even
  // CRDO/NVDA at extreme growth never exceed 50%. The 200% threshold leaves
  // a very wide margin of safety while catching the obvious artifacts.
  //
  // When fcfMargin exceeds the bound, we null it (forcing downstream methods
  // to use annual.annualFCF / annual.annualRev[0] as the fallback path —
  // which is what rule-of-40.js Tag 201c already does). The validation array
  // gets a structured warning so the audit pipeline can flag affected tickers.
  const fcfTTM = _y(fd, 'freeCashflow');
  const revTTM = _y(fd, 'totalRevenue');
  let fcfMarginTTM = (fcfTTM != null && revTTM && revTTM !== 0) ? (fcfTTM / revTTM) * 100 : null;
  let fcfMarginTTMSuppressed = false;
  if (fcfMarginTTM != null && Math.abs(fcfMarginTTM) > 200) {
    fcfMarginTTMSuppressed = true;
    fcfMarginTTM = null;
  }

  // SBC-Ratio: nicht in Default-Modules — TODO Tag-14: separater financials-Module-Pull
  const sbcRatio = null;

  // Tag 137: Insider transaction activity (last 90 days, open-market buys)
  const insiderActivity = (function() {
    const it = yahoo.insiderTransactions;
    const txns = it && it.transactions;
    if (!txns || !Array.isArray(txns) || txns.length === 0) return null;
    const cutoffMs = Date.now() - 90 * 86400 * 1000;
    let buyCount = 0, sellCount = 0, netShares = 0, lastBuyDate = null;
    // F-DP-053 (Tag 190): normalize startDate via dedicated helper + sanity range.
    // Yahoo has historically passed insider startDate as either seconds, ms, or
    // a parsed Date instance. yahoo-finance2 sometimes converts (depending on
    // schema declaration). A silent unit flip (s vs ms) would shift every
    // timestamp by 1000× — epoch-zero or year-50000 — and the 90d cutoff would
    // silently drop or include the wrong set, flipping the cluster signal.
    // Reject anything outside [2000-01-01, now+1d]; treat as missing.
    const MIN_VALID_MS = Date.UTC(2000, 0, 1);
    const MAX_VALID_MS = Date.now() + 86400 * 1000;
    function _normTxTs(raw) {
      if (raw == null) return null;
      let ms;
      if (raw instanceof Date) ms = raw.getTime();
      else if (typeof raw === 'number') {
        // Heuristic: <1e12 is seconds (1970..~5138 in s), >=1e12 is ms.
        ms = raw < 1e12 ? raw * 1000 : raw;
      } else {
        const parsed = new Date(raw).getTime();
        ms = isNaN(parsed) ? null : parsed;
      }
      if (ms == null || !Number.isFinite(ms)) return null;
      if (ms < MIN_VALID_MS || ms > MAX_VALID_MS) return null;
      return ms;
    }
    // F-DP-038 (Tag 182): "cluster" buys should count UNIQUE insider filers, not
    // total transactions. A single insider buying in 5 separate transactions is
    // momentum-noise, not a cluster signal. Previously clusterBuys90d ≡ buyCount90d
    // which made the "cluster" name misleading. Now: dedupe by filer name.
    const uniqueBuyFilers = new Set();
    for (const tx of txns) {
      const ts = _normTxTs(tx.startDate);
      if (!ts || ts < cutoffMs) continue;
      const text = String(tx.transactionText || '').toLowerCase();
      const shares = (tx.shares && typeof tx.shares === 'object') ? tx.shares.raw : (tx.shares || 0);
      const filer = String(tx.filerName || tx.filerRelation || '').trim();
      // Open-market purchase: text contains "purchase" but NOT "automatic", "grant", "option", "award"
      const isOpenBuy = /purchase/i.test(text) && !/automatic|option|grant|award|vest|exercise/i.test(text);
      const isOpenSell = /sale|sell/i.test(text) && !/automatic/i.test(text);
      if (isOpenBuy) {
        buyCount++;
        netShares += (shares || 0);
        if (filer) uniqueBuyFilers.add(filer);
        const d = new Date(ts).toISOString().slice(0, 10);
        if (!lastBuyDate || d > lastBuyDate) lastBuyDate = d;
      } else if (isOpenSell) {
        sellCount++;
        netShares -= Math.abs(shares || 0);
      }
    }
    return {
      clusterBuys90d: uniqueBuyFilers.size,    // unique filers (cluster signal)
      buyCount90d: buyCount,                    // total open-market buy transactions
      sellCount90d: sellCount,
      netShares90d: netShares,
      lastBuyDate
    };
  })();

  // Tag 204 (Bug #1): ADR-class fix — prefer price.financialCurrency over price.currency
  // when both are present and differ. Yahoo's `price.currency` is the trading-quote ccy
  // (TSM=USD, BABA=USD, 9988.HK=HKD) but financials are reported in the local ccy
  // (TWD, CNY, CNY respectively). Before Tag 204, reportingCurrency was set from
  // `price.currency` → _convertSnapshotToUSD early-returned for ADRs because origCcy
  // matched 'USD', leaving annual.* in trillions of local ccy and corrupting
  // fcf-yield / ev-ebitda / p/s by ~30× for the affected names.
  //
  // Tag 219 (audit F-219c-1 CRITICAL fix): Yahoo's `price` module no longer
  // returns `financialCurrency` (live verified 2026-05-17 on TSM/BABA/9988.HK
  // — all return undefined). Tag 204's intent was to read it from price.
  // The field MOVED to financialData.financialCurrency at some unknown date,
  // making Tag 204 silently dead. ADRs again get the wrong reporting ccy and
  // their financials are mis-FX'd by the ratio of trading-ccy to reporting-ccy.
  // Fix: fall back to financialData.financialCurrency.
  // A proven hand-table row fills a currency Yahoo omits (PSQL, 30.10.2026: euro statements stood as dollars). The agreeing vendor value wins; another one is stamped and held by the converter.
  const _fcFill = reportingCurrencyFill(watchlistEntry.ticker, _y(pr, 'financialCurrency') || _y(yahoo.financialData, 'financialCurrency'), REPORTING_CCY_TABLE);
  const _fc = _fcFill.currency;
  const _tc = _y(pr, 'currency');
  const _ccyMissingCompletely = [
    _y(pr, 'financialCurrency'),
    _y(yahoo.financialData, 'financialCurrency'),
    _tc,
  ].every(v => typeof v !== 'string' || v.trim() === '');
  // Missing reporting currency: assume pounds for pence quotes, but retain the uncertainty.
  const _penceFallback = !_fc && (_tc === 'GBp' || _tc === 'GBX');
  const rcOriginal = _penceFallback ? 'GBP' : ((_fc && _fc !== _tc) ? _fc : (_tc || 'USD'));
  const tradingCurrency = _tc || rcOriginal; // NEW: trading-quote ccy for downstream visibility
  // Waehrungs-Chunk 1 (16.08.2026): der Fallback `_tc || rcOriginal` ist die stille
  // Wurzel des "falscher Kurs auf marketCap"-Falls. Fehlt Yahoos price.currency, BEHAUPTET
  // der Snapshot danach, Handels- und Bilanzierungswaehrung seien identisch — und
  // _convertSnapshotToUSD ueberspringt daraufhin die Handelskurs-Umrechnung und skaliert
  // die (in Wahrheit in HKD notierte) marketCap mit dem CNY-Kurs. Wirkung am HK-Bestand
  // gerechnet: CNY 0,14854 statt HKD 0,12744 = +16,6 % zu hohe Marktkapitalisierung, ohne
  // jede Spur im Snapshot. Auch score.js fxSuspect (Dedup-Tie-Break) kann den Fall NICHT
  // sehen, weil der genau auf tradingCurrency !== reportingCurrency prueft — die
  // Gleichsetzung macht ihn blind.
  // Geraten wird trotzdem weiter (eine fail-closed-Ablehnung wuerde den Ticker ganz
  // verlieren, obwohl bei echten Inlandsnotierungen die Annahme meist stimmt), aber die
  // Annahme wird jetzt MARKIERT. Konsument: scripts/write-findash-export.js, das eine
  // Zeile ohne nachgewiesene Handelskurs-Umrechnung mit marketCap=null ausliefert —
  // fehlende Groesse ist harmlos, falsche nicht.
  const _tradingCurrencyAssumed = (typeof _tc !== 'string' || _tc.trim() === '');
  // Tag 206f (Bug-Hunt Agent D HIGH C2): if Yahoo returns null financialCurrency,
  // we fall back to trading-currency — which is correct for native listings
  // (USD/USD) but WRONG for OTC pink-sheets where annual.* may be in a third
  // currency. Flag this case so the audit pipeline can surface affected tickers.
  // We can't detect the actual financialCurrency without external data, but we
  // CAN flag the uncertainty.
  // P0-Haertung 2 (09.08.2026, Zwilling zu F-CGPT-002): `_tc != null` liess den
  // SCHLIMMSTEN Fall durchrutschen — Yahoo liefert WEDER Handels- noch
  // Bilanzierungswaehrung, rcOriginal faellt auf die Konstante 'USD', und der
  // Snapshot behauptete danach eine gesicherte Waehrung. Auch das ist geraten,
  // also wird es als geraten markiert; fuer OTC/Pink-Sheets greift damit die
  // vorhandene F-NY-004-Fail-Closed-Regel unten mit.
  const _ccyAmbiguous = (_fc == null) || _penceFallback;
  const exchangeName = _y(pr, 'exchangeName') || '';
  // M10 / G3-a (Entscheid 30.08.2026): die HERKUNFT des Namens wird mitgeschrieben.
  //
  // WELCHES MERKMAL EROSIERT — berichtigt durch _COURT-M10-2026-08-30, Auflage M3, Befund K-7.
  // Die urspruengliche Fassung nannte hier das U1-Platzhalter-Merkmal (Name gleich Ticker) als
  // das erodierende. Das war um zwei Groessenordnungen falsch: gemessen ist die Klasse ueber
  // `meta.name === watchlistEntry.name` — 6.862 Zeilen (Akte akte-m10-identitaet-2026-08-30.md
  // §1.5); die U1-Platzhalterklasse zaehlt 110 von 15.046 Snapshots (s. U1-Kopf unten). Nach der
  // Rotation ist dieser Kommentar das Einzige, was noch erklaert, WARUM es das Feld gibt — er
  // darf die Klasse deshalb nicht falsch benennen.
  //
  // Warum jetzt und nicht nach dem Gericht: das Ersatz-Merkmal verschwindet mit der 30-Tage-
  // Rotation der Watchlist — spaetestens am 25.09. traegt jede watchlist-benannte Zeile still
  // einen Feed-Namen. Danach ist die Frage, wie gross die Klasse wirklich ist, nicht mehr
  // unentschieden, sondern UNENTSCHEIDBAR. Das Feld ist rein additiv, hat KEINEN Konsumenten
  // (Auflage M2, Waechter tests/m10-namensherkunft-zaehler.test.js) und trifft keine der sieben
  // Gerichtsfragen vor — es macht die Messung erst moeglich, an der G2 laut Akte ohnehin haengt.
  // Die Frist ist mit dem Feld allein NICHT gestoppt, sondern UMGEZOGEN (Urteil §6): ohne
  // committeten Zaehler zeigt der Bestand am 26.09. nur das ERGEBNIS der Rotation, nie ihren
  // VERLAUF. Der Zaehler ist Auflage M1, Frist 20.09.2026, und schreibt
  // data-health/namensherkunft-history.json.
  // Eine Quelle, nicht zwei: Name und Herkunft entstehen in derselben Kette, sonst driften sie.
  const _namensKette = [
    ['longName', _y(pr, 'longName')],
    ['shortName', _y(pr, 'shortName')],
    ['watchlist', watchlistEntry.name],
    ['ticker', watchlistEntry.ticker],
  ];
  // Review-Fund (30.08.): der Rueckfall darf die Herkunft NICHT auf 'ticker' setzen. Traegt
  // auch der Ticker nichts (leere/kaputte Watchlist-Zeile), hat keine Sprosse geliefert —
  // `nameSource: 'ticker'` waere dann eine Luege, und zwar genau die teure: die Messung
  // zaehlte eine Total-Leerzeile als legitime Ticker-Herkunft und unterschaetzte die Klasse,
  // die dieses Feld ueberhaupt erst sichtbar machen soll. Der NAME bleibt unveraendert.
  const _namensWahl = _namensKette.find(([, wert]) => wert) || [null, watchlistEntry.ticker];
  return {
    identifier: { primary: 'ISIN', value: watchlistEntry.isin || `TICKER:${watchlistEntry.ticker}` },
    meta: {
      ticker: watchlistEntry.ticker,
      // U1 (Orchestrator ENTSCHIED 21, 2026-08-29; Akte befund-doppelgaenger-2026-08-29.md):
      // `shortName` als ZWISCHENSTUFE vor dem Ticker-Rueckfall. Ohne sie landete jeder Stand
      // ohne `longName` bei `name === ticker` — 110 der 15.046 Snapshots und 3.225 der 20.762
      // Watchlist-Zeilen (gemessen 29.08.). Der Emittenten-Dedup gruppiert ueber den Namen
      // (`issuerKeyLoose`, src/scoring/score.js:134), also kann ein solcher Platzhalter NIE mit
      // dem Klarnamen der Zweitnotiz verschmelzen: 27 der 53 doppelt im Board stehenden
      // Emittenten haben genau daran gelegen.
      //
      // EINSEITIGE QUELLE — ABER NICHT EINSEITIGE WIRKUNG.
      // Berichtigt durch _COURT-M10-2026-08-30, Auflage M3 (Befund K-2).
      //
      // WAHR und unveraendert gueltig: alle vier Quellen sind Felder DIESES Wertpapiers
      // (Yahoo-Datensatz + eigene Watchlist-Zeile). Der Name kann von hier aus nie aus einem
      // FREMDEN Datensatz kommen. Genau diese Beobachtung nagelt
      // tests/u1-namensplatzhalter.test.js fest, und jene Assertions bleiben stehen.
      //
      // FALSCH war die daraus gezogene FOLGERUNG: dass diese Kette eine Verschmelzung
      // ausschliesslich VERHINDERN und niemals ERZWINGEN koenne. Ein EIGENES Feld kann den
      // Namen einer FREMDEN Firma tragen — `MRK.SW` trug ueber die Watchlist-Zeile (Sprosse 3)
      // den Namen von Merck & Co. und fiel damit in die Emittentengruppe `merckkgaa`. Das ist
      // eine ERZWUNGENE Verschmelzung, entstanden aus einer einseitigen Quelle. Die
      // Einseitigkeit der QUELLE sagt nichts ueber die Richtung der WIRKUNG.
      //
      // Folge fuer die Bau-Begruendung: dieser Teil (U1, ENTSCHIED 21 Punkt 2) bleibt
      // ratifiziert — das Urteil hat die Beobachtung bestaetigt und nur die Folgerung
      // kassiert. Wer kuenftig eine Sprosse ergaenzt, darf sich NICHT mehr auf
      // "kann nur verhindern" berufen; die fehlende Richtung ist in
      // tests/u1-namensplatzhalter.test.js als eigene Wache festgenagelt (Auflage M4).
      //
      // ANKER-GRENZE (bewusst offen, ENTSCHIED 21 Punkt 2): das Uebertragen eines Klarnamens
      // ueber die Notierungen EINES Emittenten hinweg braucht einen Anker, der die Beine
      // zusammenbringt. Der gebaute Anker ist die `.BO`/`.NS`-Wurzel (s. Vorstufe in
      // scripts/filter-snapshot-merge.js). 11 der 27 Platzhalter-Gruppen haben KEINEN
      // gemeinsamen Ticker-Stamm (ZG/Z, PLD/PRLD.VI, UU2.DE/BLK, ED/EDC.DE, IC2.DE/ICE,
      // NOC/NTH.DE, NFS.DE/NSC, ZOTS.VI/ZTS, ABR0.DE/B, COLO-B.CO/COLO.VI, 1NLOK.MI/GEN) —
      // fuer sie bleibt allein dieser `shortName`-Rueckfall, und der wirkt erst, wenn Yahoo im
      // naechsten Zug ueberhaupt einen `shortName` liefert. Ein Anker ueber beliebige
      // Boersensuffixe waere ungemessen und ist deshalb NICHT gebaut.
      name: _namensWahl[1],
      nameSource: _namensWahl[0],   // longName | shortName | watchlist | ticker — M10/G3-a, ohne Konsument
      sector: _y(ap, 'sector') || null,
      industry: _y(ap, 'industry') || null,
      region: normalizeRegion(rcOriginal, exchangeName),  // Tag 134: enum, not Yahoo string
      exchangeName: exchangeName || null,                  // Tag 134: preserved for diagnostics
      reportingCurrency: rcOriginal,                       // overwritten to 'USD' by _convertSnapshotToUSD
      tradingCurrency,                                     // Tag 204: trading-quote ccy (may differ from reporting for ADRs)
      // Waehrungs-Chunk 1: true = tradingCurrency ist NICHT von Yahoo, sondern aus
      // reportingCurrency uebernommen (price.currency fehlte). Jeder Handelskurs-Bezug
      // auf dieser Zeile ist damit unbelegt.
      tradingCurrencyAssumed: _tradingCurrencyAssumed,
      _ccyMissingCompletely,
      fetchedAt: asOf,
      // Tag 215j: also write `asOf` for the F-CI-016 Verify Snapshot Freshness
      // gate. The gate scans for the `"asOf"` JSON key but pull-yahoo had only
      // ever set `fetchedAt`. Result: every full-pull snapshot was counted as
      // "unparseable" by the freshness gate. Run #107 showed the gate firing
      // a WARN ('continue-on-error: true' so non-blocking) but the underlying
      // bug needed fixing — without asOf the gate could never validate freshness
      // correctly. Same timestamp as fetchedAt so the two are synonyms post-fix;
      // existing consumers that read fetchedAt continue to work.
      asOf,
      filingDate: null,  // Yahoo liefert kein Filing-Datum für TTM
      firstTradeDate: null,  // wird unten aus yf.quote() gesetzt (Tag 106)
      ipoYear: null,
      // Tag 203 / A1-K1.2 (Urteil T164 OpInc, ENTSCHIED 15, 29.08.2026): provenance for
      // annualOpInc. Die Werte und ihre Bedeutung:
      //   'yahoo-adjusted'     = Yahoo isHist/FTS. Yahoo bereinigt still und unversioniert
      //                          (Impairments, Restrukturierung) — ehrlich etikettierter
      //                          Proxy. Hiess bis 29.08.2026 'native'; das Etikett behauptete
      //                          eine Roh-Herkunft, die es nicht gibt, und ist per Urteil tot.
      //   'sec-gaap'           = GAAP-as-filed aus dem SEC-XBRL-Filing. Wird NICHT hier
      //                          gesetzt, sondern von scripts/opinc-source-migrate.js, wenn
      //                          eine SEC-Serie existiert und die Jahres-Ausrichtung am
      //                          Umsatz belegt ist. Die ersetzte Yahoo-Reihe bleibt dabei
      //                          unter annual.annualOpIncYahoo erhalten.
      //   'computed-bank' / 'computed-insurance' = per-year line-item derivation,
      //   'computed-margin'    = annualRev × operatingMargin TTM (universal fallback
      //                          for Financial Services when line-items absent).
      //   null                 = no OpInc at all.
      opIncSource,
      // FN-3 (_COURT-FTI-NULLWERTE-2026-09-02, blockierend): PER-ZEILE-MARKER an genau den
      // Zeilen, deren GP-Reihe von Fix 2 genullt wurde. Drei Pflichten in EINEM Feld:
      //   (i)   die Loeschung ist sichtbar statt still — eine Zeile mit annualGP=[null…]
      //         sagt jetzt selbst, ob WIR eine Null-Kodierung verworfen haben oder ob der
      //         Anbieter nie geliefert hat;
      //   (ii)  es ist der Griff, den scripts/write-board-history.js fuer die
      //         Bruch-Ausnahme braucht — ohne einen solchen Marker ist der Registereintrag
      //         operativ inert (write-board-history.js:686 schliesst ohne Lampe keine Zeile
      //         aus, und der Schrumpfungs-Zweig :732 oeffnet nur bei geschrumpfter Kohorte,
      //         die es hier nicht gibt: 0 verlorene Zeilen);
      //   (iii) er trennt kuenftig "Anbieter hat nie geliefert" von "wir haben eine
      //         Null-Kodierung verworfen" — die Unterscheidung, die Fix 2 sonst zerstoert.
      // Wird in pullAll auf den GEWINNER des Buendel-Merges korrigiert: nur wenn die
      // gespeicherte GP-Reihe die von uns genullte IST, traegt die Zeile den Marker.
      gpZeroCodingNulled: _gpZeroYearsQS > 0,
      gpZeroCodingYears: _gpZeroYearsQS,
      // Tag 206b: fcfMarginTTM was suppressed because |raw value| > 200%.
      // Downstream methods (rule-of-40 etc.) will use the annual-FCF fallback
      // path or report computable:false. Flag preserved so audit pipeline can
      // surface affected tickers without re-deriving the bound.
      fcfMarginTTMSuppressed,
      // Tag 206f: Yahoo returned no financialCurrency — we used trading
      // currency as a best-effort proxy. Audit flag for OTC/pink-sheet edge.
      ccyAmbiguous: _ccyAmbiguous,
      ...(_fcFill.source ? { reportingCurrencySource: _fcFill.source } : {}),
      ...(_fcFill.conflict ? { _reportingCcyHandTableConflict: _fcFill.conflict } : {}),
      // Tag 219 (audit F5 HIGH): Yahoo ships shares fields in
      // defaultKeyStatistics; the MODULES header lists "sharesOutstanding"
      // but the mapper never extracted it. buyback-yield.js docstring
      // lists meta.sharesOutstanding as a fallback that was never wired.
      sharesOutstanding:        _y(ks, 'sharesOutstanding'),
      floatShares:              _y(ks, 'floatShares'),
      impliedSharesOutstanding: _y(ks, 'impliedSharesOutstanding'),
      // Tag 220c (audit F-219c-F6 MEDIUM): majorHoldersBreakdown — institutional
      // ownership data, free fallback for institutional-ownership-13f.js when the
      // SEC 13F by-ticker cache is missing or hasn't been refreshed yet.
      // Priority: SEC 13F cache (curated CIK list, smart-money concentrated) →
      // Yahoo aggregate (broad-based, ~7k institutions, Form 13F-aggregated).
      institutionsPercentHeld:  _y(yahoo.majorHoldersBreakdown, 'institutionsPercentHeld'),
      institutionsCount:        _y(yahoo.majorHoldersBreakdown, 'institutionsCount'),
      insidersPercentHeld:      _y(yahoo.majorHoldersBreakdown, 'insidersPercentHeld'),
      // Tag 220c (audit F-219c-F9 LOW): mostRecentQuarter is the actual fiscal
      // quarter-end date, a more reliable dataAsOf source than fetchedAt (which
      // reflects API CALL time, not data time). Additive only — _dataAsOfFromStock
      // continues to prefer meta.fetchedAt for now; methods may opt in.
      mostRecentQuarter:        (function() {
        const v = _y(ks, 'mostRecentQuarter');
        if (v == null) return null;
        if (v instanceof Date) return v.toISOString();
        try { return new Date(v).toISOString(); } catch (_) { return null; }
      })(),
      // Tag 220c (audit F-219c-F11 LOW): assetProfile fields. Skip
      // longBusinessSummary — at 200-1000 chars × ~19k stocks it would bloat
      // snapshots by 4-20MB on disk; UI tooltip can re-fetch on demand.
      country:                  _y(ap, 'country'),
      fullTimeEmployees:        _y(ap, 'fullTimeEmployees')
    },
    // Tag 134: marketCap stored in reportingCurrency at mapper level;
    // _convertSnapshotToUSD applies FX conversion uniformly across all currency-denominated fields.
    // audit fix BH-046: fall back to price.marketCap when summaryDetail.marketCap is
    // absent (Live-Yahoo-Schema-Drift) — previously a null here unlinked an otherwise
    // valid snapshot (skipped-mcap) even though the price module (already loaded, see
    // MODULES) carried the value.
    marketCap: (function() {
      const m = _metric(_y(sd, 'marketCap') ?? _y(pr, 'marketCap'), SRC, CONF, asOf);
      if (m && quoteTimes?.marketCap) m.regularMarketTime = quoteTimes.marketCap;
      return m;
    })(),
    metrics: {
      revenueTTM:       _metric(revTTM, SRC, CONF, asOf),
      revenueGrowthYoY: _metric(revGrowthYoY, SRC, CONF, asOf),
      grossMargin:      _metric(_y(fd, 'grossMargins') != null ? _y(fd, 'grossMargins') * 100 : null, SRC, CONF, asOf),
      operatingMargin:  _metric(_y(fd, 'operatingMargins') != null ? _y(fd, 'operatingMargins') * 100 : null, SRC, CONF, asOf),
      fcfMarginTTM:     _metric(fcfMarginTTM, SRC, CONF, asOf),
      sbcRatio:         _metric(sbcRatio, SRC, 0.5, asOf),
      insidersOwnership: _metric(_y(ks, 'heldPercentInsiders'), SRC, 0.7, asOf),  // Tag-56
      cashRunway:       null,
      priceSales:       _metric(_y(sd, 'priceToSalesTrailing12Months'), SRC, CONF, asOf),
      forwardPE:        _metric(_y(sd, 'forwardPE'), SRC, CONF, asOf),
      pe:               _metric(_y(sd, 'trailingPE'), SRC, CONF, asOf),
      // W6 filter tab (26.09.2026): summaryDetail was fetched but these were never kept.
      // Yield/payout are unitless fractions -> stored in percent like grossMargin/ROE, no FX.
      // Absent in Yahoo (non-payer, no data) -> null via _metric, never 0.
      // fiftyTwoWeekHigh is a per-share quote -> the price's factor in _skaliereHandelsMetriken.
      dividendYield:    _metric(Number.isFinite(_y(sd, 'dividendYield')) ? _y(sd, 'dividendYield') * 100 : null, SRC, CONF, asOf),
      // Only an answered summaryDetail module can prove the absence of a dividend.
      dividendStatus: _metric(
        !yahoo.summaryDetail || typeof yahoo.summaryDetail !== 'object' || Array.isArray(yahoo.summaryDetail) ? 'unbekannt'
          : !Object.prototype.hasOwnProperty.call(sd, 'dividendYield') ? 'keine'
            : Number.isFinite(_y(sd, 'dividendYield')) && _y(sd, 'dividendYield') > 0 ? 'zahlt' : 'unbekannt',
        SRC, CONF, asOf),
      payoutRatio:      _metric(Number.isFinite(_y(sd, 'payoutRatio')) ? _y(sd, 'payoutRatio') * 100 : null, SRC, CONF, asOf),
      fiftyTwoWeekHigh: _highMetric(Number.isFinite(_y(sd, 'fiftyTwoWeekHigh')) ? _y(sd, 'fiftyTwoWeekHigh') : null, SRC, CONF, asOf, quoteTimes),
      // Tag 219 (audit F2/F3 HIGH): Yahoo provides true EBITDA + Enterprise
      // Value pre-computed; ev-ebitda.js currently uses opInc*1.2 heuristic
      // and reconstructs EV from mcap+totalDebt-totalCash. Native fields are
      // more accurate (Yahoo's EV includes minority interest + preferred).
      ebitda:              _metric(_y(fd, 'ebitda'), SRC, CONF, asOf),
      ebitdaMargins:       _metric(_y(fd, 'ebitdaMargins') != null ? _y(fd, 'ebitdaMargins') * 100 : null, SRC, CONF, asOf),
      enterpriseValue:     _metric(_y(ks, 'enterpriseValue'),    SRC, CONF, asOf),
      enterpriseToEbitda:  _metric(_y(ks, 'enterpriseToEbitda'), SRC, CONF, asOf),
      enterpriseToRevenue: _metric(_y(ks, 'enterpriseToRevenue'),SRC, CONF, asOf),
      beta:                _metric(_y(ks, 'beta'),               SRC, 0.8,  asOf),
      // Tag 220c (audit F-219c-F8 MEDIUM): financialData ratios — all already
      // pulled in the financialData module; only the extraction was missing.
      // None are currency-denominated (ratios + counts + analyst price targets),
      // so no FX implication. SRC tag identifies provenance distinctly from
      // the SRC = 'yahoo_quoteSummary' above to aid downstream filtering.
      debtToEquity:         _metric(_y(fd, 'debtToEquity'),         'yahoo.financialData', 0.7, asOf),
      currentRatio:         _metric(_y(fd, 'currentRatio'),         'yahoo.financialData', 0.7, asOf),
      quickRatio:           _metric(_y(fd, 'quickRatio'),           'yahoo.financialData', 0.7, asOf),
      returnOnEquity:       _metric(_y(fd, 'returnOnEquity') != null ? _y(fd, 'returnOnEquity') * 100 : null,  'yahoo.financialData', 0.7, asOf),
      returnOnAssets:       _metric(_y(fd, 'returnOnAssets') != null ? _y(fd, 'returnOnAssets') * 100 : null,  'yahoo.financialData', 0.7, asOf),
      targetMeanPrice:      _metric(_y(fd, 'targetMeanPrice'),      'yahoo.financialData', 0.7, asOf),
      targetMedianPrice:    _metric(_y(fd, 'targetMedianPrice'),    'yahoo.financialData', 0.7, asOf),
      numberOfAnalystOpinions: _metric(_y(fd, 'numberOfAnalystOpinions'), 'yahoo.financialData', 0.7, asOf),
      recommendationMean:   _metric(_y(fd, 'recommendationMean'),   'yahoo.financialData', 0.7, asOf),
      recommendationKey:    _metric(_y(fd, 'recommendationKey'),    'yahoo.financialData', 0.7, asOf)
    },
    external: {
      // aktienfinderScore via Bookmarklet manuell synced
      // Tag 211h: estimateRevisions from yahoo.earningsTrend — activates
      // methods/analyst-revision-breadth.js (Tag 210d) which was returning
      // computable=false universally before this field was persisted. Keyed
      // by Yahoo period code ('0q','+1q','0y','+1y'); the method picks the
      // first period with non-null upLast30days/downLast30days.
      estimateRevisions: (function() {
        const et = yahoo.earningsTrend;
        const trend = et && Array.isArray(et.trend) ? et.trend : null;
        if (!trend || trend.length === 0) return null;
        const out = {};
        for (const t of trend) {
          if (!t || typeof t !== 'object') continue;
          const pk = t.period;
          if (!pk || typeof pk !== 'string') continue;
          const er = t.epsRevisions;
          if (!er || typeof er !== 'object') continue;
          // Yahoo varies casing ('upLast7days' vs 'upLast7Days'). Coalesce
          // both spellings so the consumer sees a single normalized shape.
          // Unwrap {value:n} envelopes if yahoo-finance2 returns wrapped.
          const _v = (x) => {
            if (x == null) return null;
            if (typeof x === 'number') return Number.isFinite(x) ? x : null;
            if (typeof x === 'object' && Number.isFinite(x.value)) return x.value;
            return null;
          };
          const pick = (a, b) => {
            const va = _v(er[a]); if (va != null) return va;
            return _v(er[b]);
          };
          const row = {
            upLast7Days:    pick('upLast7days',  'upLast7Days'),
            downLast7Days:  pick('downLast7days','downLast7Days'),
            upLast30Days:   pick('upLast30days', 'upLast30Days'),
            downLast30Days: pick('downLast30days','downLast30Days'),
            upLast60Days:   pick('upLast60days', 'upLast60Days'),
            downLast60Days: pick('downLast60days','downLast60Days'),
            upLast90Days:   pick('upLast90days', 'upLast90Days'),
            downLast90Days: pick('downLast90days','downLast90Days')
          };
          // Only emit periods that carry at least one non-null window —
          // saves bytes on snapshots when Yahoo returns empty epsRevisions.
          const hasData = Object.values(row).some(v => v != null);
          if (hasData) out[pk] = row;
        }
        return (Object.keys(out).length > 0) ? out : null;
      })(),
      // 29.07.: revenueEstimates — die UMSATZ-Prognose aus demselben earningsTrend-Modul,
      // das oben schon geholt und dessen epsRevisions-Teil schon persistiert wird. Der
      // Umsatzteil wurde bisher WEGGEWORFEN. Kosten: null zusaetzliche Abrufe.
      //
      // WARUM JETZT UND NICHT ERST BEI BEDARF: die Prognose von heute ist nicht die
      // Prognose von damals. Wird sie nicht ab sofort mitgeschrieben, laesst sich spaeter
      // NIE zeigen, ob eine darauf gebaute Regel getaugt haette — jeder Rueckblick waere
      // Look-ahead. Zwei getrennte Gerichtsurteile haben das als die einzige eilige
      // Massnahme benannt, unabhaengig davon, ob je eine Regel daraus wird. Das hier ist
      // reine Datenerfassung: KEINE Score-Wirkung, kein Konsument.
      // Ehrlich dazu: fuer den Altbestand entsteht die Historie nie. Nur vorwaerts.
      //
      // ZWEI MINEN, beide bindend (am Live-Bestand belegt):
      // (1) Fuer nicht abgedeckte Titel liefert Yahoo NICHT null, sondern avg = 0 bei
      //     numberOfAnalysts = 0. Wer daraus selbst eine Wachstumsrate rechnet
      //     (avg/trailing - 1), erzeugt fuer genau diese Titel -100 % — die maximal
      //     moegliche Negativprognose, ausgerechnet fuer die ohnehin schlecht
      //     abgedeckten asiatischen Nebenwerte. Deshalb: Gate numberOfAnalysts > 0 UND
      //     avg > 0, und die Wachstumsrate wird NIE hergeleitet.
      // (2) growth === null heisst NICHT "keine Abdeckung": LFTO traegt 14 Analysten und
      //     einen gefuellten avg, aber growth null — ein Rechenartefakt der Quelle.
      //     Solche Faelle bleiben mit growth: null stehen (= "nicht anwendbar"), sie
      //     duerfen weder als fehlend noch als negativ gelesen werden.
      // Der Stand gilt zum meta.fetchedAt des Snapshots; ein zweites Datum waere Redundanz.
      revenueEstimates: (function() {
        const et = yahoo.earningsTrend;
        const trend = et && Array.isArray(et.trend) ? et.trend : null;
        if (!trend || trend.length === 0) return null;
        const _v = (x) => {
          if (x == null) return null;
          if (typeof x === 'number') return Number.isFinite(x) ? x : null;
          if (typeof x === 'object' && Number.isFinite(x.value)) return x.value;
          return null;
        };
        const out = {};
        for (const t of trend) {
          if (!t || typeof t !== 'object') continue;
          const pk = t.period;
          if (!pk || typeof pk !== 'string') continue;
          const re = t.revenueEstimate;
          if (!re || typeof re !== 'object') continue;
          const n = _v(re.numberOfAnalysts);
          const avg = _v(re.avg);
          // Mine (1): ohne echte Analystenzahl UND positiven Durchschnitt ist das keine
          // Prognose, sondern eine Fehlstelle. Nicht speichern statt 0 speichern.
          if (!(n > 0) || !(avg > 0)) continue;
          out[pk] = { avg, growth: _v(re.growth), numberOfAnalysts: n };
        }
        return (Object.keys(out).length > 0) ? out : null;
      })(),
      // Tag 220c (audit F-219c-F7 MEDIUM): earningsHistory — last 4 quarters
      // with epsActual / epsEstimate / epsDifference / surprisePercent / quarter.
      // Persisted as data lake (no method consumes it yet); useful future input
      // for earnings-surprise momentum / PEAD diagnostic. Same pattern as
      // estimateRevisions above — only emit non-empty rows.
      earningsHistory: (function() {
        const eh = yahoo.earningsHistory;
        const hist = eh && Array.isArray(eh.history) ? eh.history : null;
        if (!hist || hist.length === 0) return null;
        const _v = (x) => {
          if (x == null) return null;
          if (typeof x === 'number') return Number.isFinite(x) ? x : null;
          if (typeof x === 'object' && Number.isFinite(x.value)) return x.value;
          if (typeof x === 'object' && Number.isFinite(x.raw)) return x.raw;
          return null;
        };
        const out = [];
        for (const q of hist) {
          if (!q || typeof q !== 'object') continue;
          const row = {
            quarter:         q.quarter ? (q.quarter instanceof Date ? q.quarter.toISOString() : String(q.quarter)) : null,
            period:          q.period || null,
            epsActual:       _v(q.epsActual),
            epsEstimate:     _v(q.epsEstimate),
            epsDifference:   _v(q.epsDifference),
            surprisePercent: _v(q.surprisePercent)
          };
          const hasData = row.epsActual != null || row.epsEstimate != null;
          if (hasData) out.push(row);
        }
        return out.length > 0 ? out : null;
      })()
    },
    timeseries: {
      // audit/fix A10: revenueQEnds ist ein ADDITIVES Geschwister-Feld — value-Shapes
      // (revenueQ=[{value:N}]) bleiben unangetastet; norm()/FIELD_REGISTRY lesen es nie.
      revenueQ, opIncQ, grossProfitQ, netIncomeQ, revenueQEnds, grossProfitQEnds, opIncQEnds
    },
    annual: {
      annualRev, annualOpInc, annualNetIncome, annualGP, annualFCF, annualOCF, annualBalance,
      annualCostOfRevenue,   // A' (05.09.2026): index-aligned zu annualRev (dieselben isHist-Zeilen)
      // Tag 202: quoteSummary-derived RnD (primary). FTS path may overwrite below
      // when FTS has strictly more non-null entries (see post-FTS merge in main pull).
      annualRnD: annualRnDFromQS,
      // ── A10-Nachzug fuer die JAHRESseite (Befund 23.08.) ─────────────────────────
      // Die Auflage A10 des 2.8-Bestaetigungs-Courts ("nackte value-Arrays ohne
      // Perioden-Ende") wurde fuer die QUARTALSreihen erfuellt und fuer die
      // Jahresreihen nie gestellt — obwohl an ihnen 100 % des Achsen-Gewichts haengt
      // (gemessen am Vintage 2026-08-19: Gewichtssumme 88.978,9 ueber 9.009 Zeilen,
      // alle acht Achsen lesen annual*). Folge: eine Reihe, deren juengstes Jahr 2012
      // ist, war von einer mit Stand 2025 strukturell nicht unterscheidbar.
      // Die Daten waren immer da: dieselbe isHist-Zeile, aus der _arr NUR den Wert
      // nimmt, traegt ein endDate (live geprueft 23.08. an MSFT: 2026-06-30 |
      // 2025-06-30 | 2024-06-30 | 2023-06-30).
      // REINES SUBSTRAT, KEIN GUARD — woertlich das Muster von opIncQEnds: keine Achse
      // liest diese Felder, FIELD_REGISTRY/norm() kennen sie nicht, der Score bleibt
      // byte-identisch. Der Waechter, der daraus Wirkung zieht, ist gauntlet- und
      // siegelpflichtig und wird hier NICHT gebaut.
      // Je Reihe ein eigenes slice auf ihre EIGENE Laenge: _arr trimmt jede Reihe
      // einzeln auf ihre letzte Nicht-Null, die Laengen laufen also auseinander (eine
      // Firma kann ein operatives Ergebnis fuer ein Jahr fuehren, fuer das kein Umsatz
      // gemeldet ist). _alignEnds ist der fail-safe Abschluss: passt die Laenge nicht,
      // liefert es null-Enden statt versetzter Daten — ein UNBEKANNTES Datum ist
      // harmlos, ein FALSCH zugeordnetes waere schlimmer als gar keines.
      annualRevEnds: _alignEnds(isHist.slice(0, annualRev.length).map((r) => _isoDay(_y(r, 'endDate'))), annualRev),
      annualNetIncomeEnds: isHist.slice(0, annualNetIncome.length).map(r => _isoDay(_y(r, 'endDate'))),
      annualFCFEnds: cfHist.slice(0, annualFCF.length).map(r => _isoDay(_y(r, 'endDate'))),
      annualOCFEnds: cfHist.slice(0, annualOCF.length).map(r => _isoDay(_y(r, 'endDate'))),
      annualGPEnds: _alignEnds(isHist.slice(0, annualGP.length).map((r) => _isoDay(_y(r, 'endDate'))), annualGP),
      annualOpIncEnds: _alignEnds(isHist.slice(0, annualOpInc.length).map((r) => _isoDay(_y(r, 'endDate'))), annualOpInc)
    },
    // Tag 137: insider buy/sell activity (90d window, open-market only)
    insiderActivity: insiderActivity || null
  };
}

// ─── Tag-14: fundamentalsTimeSeries-Pull (für annualOpInc/FCF/opIncQ) ───
// Yahoo's incomeStatementHistory Submodule liefern seit Nov 2024 fast nichts.
// fundamentalsTimeSeries ist die neue API mit annual + quarterly Income/CashFlow.

async function fetchFundamentalsTS(symbol, signal) {
  // Period: 5y back, jetzt
  const period1 = new Date(Date.now() - 5 * 365 * 86400 * 1000);
  const period2 = new Date();
  const out = { annualFin: [], quarterlyFin: [], annualCash: [], annualBs: [], _failedSeries: 0, _quarterlySucceeded: false };
  // F-PY-102: thread the abort signal into every FTS fetch so a wrapper timeout
  // cancels the in-flight request and frees the yahoo-finance2 queue slot.
  const mo = signal ? { fetchOptions: { signal } } : undefined;
  // Defensive: jeder Aufruf eigener try/catch, Teilausfall darf nicht alles töten.
  // audit fix BH-043: acquireYfSlot() before EACH of these 4 sequential HTTP calls —
  // previously only the ticker's first request (quoteSummary) was gated.
  try {
    await acquireYfSlot();
    out.annualFin = await yf.fundamentalsTimeSeries(symbol, { period1, period2, type: 'annual', module: 'financials' }, mo);
  } catch (e) { out._failedSeries++; _log('WARN', `  fundamentalsTimeSeries annual financials failed for ${symbol}: ${e.message}`); }
  try {
    await acquireYfSlot();
    out.quarterlyFin = await yf.fundamentalsTimeSeries(symbol, { period1, period2, type: 'quarterly', module: 'financials' }, mo);
    out._quarterlySucceeded = true;
  } catch (e) { out._failedSeries++; _log('WARN', `  fundamentalsTimeSeries quarterly financials failed for ${symbol}: ${e.message}`); }
  try {
    await acquireYfSlot();
    out.annualCash = await yf.fundamentalsTimeSeries(symbol, { period1, period2, type: 'annual', module: 'cash-flow' }, mo);
  } catch (e) { out._failedSeries++; _log('WARN', `  fundamentalsTimeSeries annual cash-flow failed for ${symbol}: ${e.message}`); }
  // Tag-28: Balance-Sheet via fundamentalsTimeSeries (für ROIC/Sloan/Net-Debt-EBITDA).
  try {
    await acquireYfSlot();
    out.annualBs = await yf.fundamentalsTimeSeries(symbol, { period1, period2, type: 'annual', module: 'balance-sheet' }, mo);
  } catch (e) { out._failedSeries++; _log('WARN', `  fundamentalsTimeSeries annual balance-sheet failed for ${symbol}: ${e.message}`); }
  return out;
}

function _ftsValue(row, ...keys) {
  // F-DP-041 (Tag 184): also try snake_case variants. Some Yahoo FTS edge nodes
  // emit `total_revenue` instead of `totalRevenue`, etc. — previously the entire
  // FTS payload read as null for those rows. Convert each requested key to its
  // snake_case equivalent and try as fallback.
  if (!row) return null;
  for (const k of keys) {
    if (row[k] != null) return row[k];
    // camelCase → snake_case fallback
    const snake = k.replace(/[A-Z]/g, m => '_' + m.toLowerCase());
    if (snake !== k && row[snake] != null) return row[snake];
  }
  return null;
}

// _nonNullCount: counts entries that hold an actual value (handles both raw
// numbers and {value:n} wrappers, the two shapes these arrays carry).
// T142 (Inbox, 2026-08-30): stand bis hierher als block-lokale Konstante mitten im
// FTS-Merge. Auf Modul-Ebene gehoben, damit die Ausschuettungs-Reihen-Wache denselben
// Zaehler benutzt wie der FTS-Merge daneben — ein Nachbau waere Fehler F1334 (die Wache
// wuerde gegen eine ANDERE Regel messen als die, die spaeter wirklich entscheidet).
const _nonNullCount = arr => (arr || []).filter(v => v != null && (v.value != null || typeof v === 'number')).length;

// Mappt fundamentalsTimeSeries-Rows zu engine-Schema-Arrays (latest first).
// Bug #26 fix: preserve null entries for years where the field is absent so that
// annualSBC[i] and annualCapex[i] stay positionally aligned with annualRev[i].
// Previously, null-year rows were silently compacted, causing year-index drift.
function _ftsExtractByYear(rows, fieldNames) {
  const sorted = (rows || []).slice().reverse();  // oldest→latest, reverse → latest first
  const out = [];
  for (const r of sorted) {
    // Push null for empty/missing rows to preserve year-alignment
    const v = (r != null) ? _ftsValue(r, ...fieldNames) : null;
    out.push(v != null ? v : null);
  }
  return out;
}

function _mapFTSAnnualShares(annualFin, annualBs) {
  // Tag 219 (audit F4 HIGH): shares per year — unblocks methods/buyback-yield.js
  // which has been computable=false universally because annual.annualShares
  // never existed. Tries dilutedAverageShares (more conservative — counts
  // options/RSUs) first, falls back to basicAverageShares, then to FTS
  // annualBs ordinarySharesNumber. methods/capital-allocation-quality.js
  // will scale 4/4 instead of 3/4 once this lands.
  let ftsAnnualShares = _ftsExtractByYear(annualFin,
    ['dilutedAverageShares', 'basicAverageShares']);
  if (!ftsAnnualShares.some(v => v != null)) {
    ftsAnnualShares = _ftsExtractByYear(annualBs,
      ['ordinarySharesNumber', 'shareIssued']);
  }
  // Raw companion for the later dilution decision: no diluted or balance-sheet
  // fallback, and null keeps the same year slot where Yahoo has no basic value.
  const ftsAnnualSharesBasic = _ftsExtractByYear(annualFin, ['basicAverageShares']);
  return { ftsAnnualShares, ftsAnnualSharesBasic };
}

// Yahoo outage 05.12.2026: FTS stopped serving dilutedAverageShares/basicAverageShares for
// every ticker while revenue and the balance sheet stayed. _mapFTSAnnualShares then fell back
// to balance-sheet period-end counts, so each re-fetched ticker silently switched its share
// definition while untouched tickers kept averages (dilution lamp B, findash shareDilution and
// the shares-basis markers read one mixed series). When an answer carries no average at all, the
// stored average of the same period (end day and duration) is kept instead. No year is invented:
// a year without such a stored average stays null. An answer with at least one average is mapped
// exactly as before.
const AVERAGE_SHARE_BASES = new Set(['diluted-average-shares', 'basic-average-shares']);

/** Average-based annual share counts of the last persisted snapshot, keyed by period end.
 * Only the snapshot is a source: it is the newest accepted state and one consistent share basis.
 * The FTS cache is never used (review 05.12.2026: after a 3:2 split an older cache topped up a
 * post-split snapshot with a pre-split year; CI never restores the cache anyway).
 * @param {object|null} snapshot Last persisted snapshot of the ticker.
 * @returns {Map<string, {value: number, period: object}>} Stored values by period end.
 */
function _storedAverageShares(snapshot) {
  const out = new Map();
  const values = snapshot?.annual?.annualShares, periods = snapshot?.meta?.statementPeriods?.annualShares;
  (Array.isArray(values) ? values : []).forEach((v, i) => {
    const p = Array.isArray(periods) ? periods[i] : null;
    // Plain numbers only: a corrected or withheld cell is an object and must never be replayed raw.
    if (typeof v === 'number' && Number.isFinite(v) && p && p.end && AVERAGE_SHARE_BASES.has(p.basis) && !out.has(p.end)) {
      out.set(p.end, { value: v, period: p });
    }
  });
  return out;
}

/** Annual share series and its period identity from one fresh FTS answer.
 * Only when the answer carries no average for any year (the outage class) does a year take the
 * stored average of the same period: same end day and same duration. A stored average whose end
 * matches but whose duration differs or is unknown is not carried; that year stays a marked gap
 * (carryBlocked). If no stored end matches at all, the Tag 219 mapping applies. Any answer with an
 * average gets the unchanged Tag 219 mapping, so normal days stay byte-identical.
 * @param {object[]} annualFin FTS income rows, oldest first.
 * @param {object[]} annualBs FTS balance rows, oldest first.
 * @param {{income: object[], balance: object[]}} periods Statement periods per module, latest first.
 * @param {Map} [stored] Output of _storedAverageShares.
 * @returns {{ftsAnnualShares: Array, ftsAnnualSharesBasic: Array, sharesPeriods: object[], carried: number, blocked: number, noAverage: boolean}} Series, periods, carried and blocked years and the outage flag.
 */
function _resolveFTSAnnualShares(annualFin, annualBs, periods, stored) {
  const { ftsAnnualShares, ftsAnnualSharesBasic } = _mapFTSAnnualShares(annualFin, annualBs);
  const incomeRows = (annualFin || []).slice().reverse();
  const incomePeriods = periods.income || [];
  const average = _ftsExtractByYear(annualFin, ['dilutedAverageShares', 'basicAverageShares']);
  const noAverage = average.length > 0 && average.every(v => v == null);
  const match = noAverage && stored ? incomePeriods.map(p => (p && p.end ? stored.get(p.end) : null) || null) : [];
  if (match.some(Boolean)) {
    const sameDuration = (s, p) => typeof p.duration === 'string' && p.duration === s.period.duration;
    const carry = match.map((s, i) => (s && sameDuration(s, incomePeriods[i]) ? s : null));
    return {
      ftsAnnualShares: carry.map(c => (c ? c.value : null)),
      ftsAnnualSharesBasic,
      // Presence flag (T2): a carried cell keeps its stored basis and fetch time and says where it came
      // from; a blocked cell is a marked gap, never the stored value under another period length.
      sharesPeriods: incomePeriods.map((p, i) => (carry[i]
        ? { ...p, unit: 'shares', basis: carry[i].period.basis, fetchedAt: carry[i].period.fetchedAt || p.fetchedAt,
          carriedForward: 'snapshot' }
        : match[i]
          ? { ...p, unit: 'shares', basis: 'shares-basis-unavailable', carryBlocked: 'period-duration-mismatch' }
          : { ...p, unit: 'shares', basis: 'shares-basis-unavailable' })),
      carried: carry.filter(Boolean).length,
      blocked: match.filter((s, i) => s && !carry[i]).length,
      noAverage,
    };
  }
  const sharesFromIncome = average.some(v => v != null);
  return {
    ftsAnnualShares, ftsAnnualSharesBasic,
    sharesPeriods: ((sharesFromIncome ? periods.income : periods.balance) || []).map((p, i) => ({
      ...p, unit: 'shares', basis: sharesFromIncome
        ? _ftsValue(incomeRows[i], 'dilutedAverageShares') != null ? 'diluted-average-shares'
          : _ftsValue(incomeRows[i], 'basicAverageShares') != null ? 'basic-average-shares' : 'shares-basis-unavailable'
        : 'outstanding-shares',
    })),
    carried: 0,
    blocked: 0,
    noAverage,
  };
}

function _readFTSAnnualSharesFromCache(cached) {
  const payload = (cached && cached.payload) || {};
  return {
    ftsAnnualShares: payload.ftsAnnualShares || [],
    ftsAnnualSharesBasic: payload.ftsAnnualSharesBasic || [],
  };
}

// Yahoo outage 08.12.2026: FTS stopped serving totalRevenue (annual, quarterly and trailing rows) for
// every ticker; operatingRevenue stays. An FTS income bundle without revenue loses the merge to
// quoteSummary, whose revenue basis differs for 7,419 of 16,125 stored firms (meta.annualIncomeConflicts,
// snapshots of 05.12.), so boards would silently switch basis. operatingRevenue matched the stored
// revenue within 0.5 % in 93.1 % of firm-periods, but not for every firm (CZR -11 %, SUZB3.SA +20 %;
// measurement yahoo-revenue-1208). Only for a series with a row that answers operatingRevenue without totalRevenue
// at a period the last snapshot holds (_revenueOutageRow, review r3 L1, #190 M1), or in a run in outage
// (_revenueOutageRunState, review r2 M2) for a series with the outage shape (_revenueOutageShape); there only for
// the rows without totalRevenue; a row with it takes it (partial return, review r1 M1):
//  1. a period the last snapshot holds keeps its stored value, in native currency: the stored vendor
//     value (hand-table cells: the value the table replaced; annual: the recorded FTS value of a
//     conflict year), never operatingRevenue. Only where FTS answered that period: its row carries
//     operatingRevenue, or a conflict record holds its FTS value. A stored value FTS never had came from
//     quoteSummary; carried into the FTS bundle it would add a period FTS lacked and flip the merge
//     winner (NBTX, pipeline replay 08.12.: three stored years moved 9-61 %). Such a period stays null
//     in the FTS bundle, as on a normal day without that row;
//  2. a new period takes operatingRevenue only if the (up to) two newest earlier stored periods of the
//     same series that carry operatingRevenue match their stored board value within 0.5 %; without
//     such a period it is rejected. Earlier fills never anchor. A fill is also rejected when quoteSummary
//     reports the same period end more than 0.5 % apart (review r1 M2). A fill carries REVENUE_FILL_SOURCE;
//  3. everything else stays null: never 0, never an estimate.
// A series with totalRevenue in every row that answers revenue maps exactly as before. The merge against
// quoteSummary counts periods, so the outage can still flip its winner; _revenueBoardCheck guards the result.
const REVENUE_FILL_SOURCE = 'yahoo-fts-operatingRevenue-anchored';
const REVENUE_ANCHOR_TOLERANCE = 0.005;
const REVENUE_ANCHOR_PERIODS = 2;

/** Vendor value (native) a hand-table cell replaced; the tables run before the FX pass.
 * @param {object} cell Stored revenue cell carrying yahooQ4Correction, financialCorrection or financialMissing.
 * @returns {?number} Native vendor value, or null when the cell proves none.
 */
function _vendorNativeRevenue(cell) {
  for (let row = cell, depth = 0; row != null && depth < 5; depth++) {
    if (typeof row !== 'object') return Number.isFinite(row) ? row : null;
    const q4 = row.yahooQ4Correction, fc = row.financialCorrection, fm = row.financialMissing;
    if (q4) return Number.isFinite(q4.originalVendorNativeValue) ? q4.originalVendorNativeValue : null;
    if (fc) return Number.isFinite(fc.originalNativeValue) ? fc.originalNativeValue : null;
    if (!fm) return Number.isFinite(row.value) ? row.value : null;
    row = fm.originalVendorRow;
  }
  return null;
}

/** Stored revenue of one series of the last persisted snapshot, keyed by period end, native currency
 * (stored value divided by the factor _convertSnapshotToUSD applied to that series). Plain null cells
 * are not stored: their period counts as new. Only the snapshot is a source, never the FTS cache.
 * @param {object|null} snapshot Last persisted snapshot of the ticker.
 * @param {'annual'|'quarterly'} series Revenue series.
 * @returns {Map<string, {carry: ?number, board: ?number, period: object, filled: boolean, recorded: boolean}>} carry:
 *   value the FTS bundle keeps; board: stored board value (anchor reference); filled: the cell was an earlier fill;
 *   recorded: a conflict record holds the FTS value of the period (FTS answered it).
 */
function _storedRevenue(snapshot, series) {
  const out = new Map(), m = snapshot && snapshot.meta;
  // A held, stale or unconverted record proves no native value.
  if (!m || m.fxConverted !== true || m._reportingCcyHold || m._reportingCcyHandTableConflict || m._statementCcyHandTableStale) return out;
  const annual = series === 'annual', field = annual ? 'annualRev' : 'revenueQ';
  const block = annual ? snapshot.annual : snapshot.timeseries;
  // Statement-currency hand table: its series were scaled by statementFxRateApplied (watch-annual-spikes reads it the same way).
  const stmt = /^[A-Z]{3}$/.test(m.statementCurrencyOriginal || '') && (annual || m.statementCurrencySeries !== 'annual');
  const fx = stmt ? m.statementFxRateApplied : m.fxRateApplied;
  const values = block && block[field], ends = block && block[field + 'Ends'], periods = m.statementPeriods && m.statementPeriods[field];
  if (!(Number.isFinite(fx) && fx > 0) || !Array.isArray(values) || !Array.isArray(ends) || !Array.isArray(periods)) return out;
  const conflicts = new Map(annual ? (m.annualIncomeConflicts || []).filter(c => c && Number.isFinite(c.fts)).map(c => [c.end, c.fts]) : []);
  const seen = new Set(), twice = new Set();
  values.forEach((cell, i) => {
    const end = ends[i], p = periods[i], obj = cell != null && typeof cell === 'object';
    const v = obj ? cell.value : cell;
    const marked = obj && !!(cell.yahooQ4Correction || cell.financialCorrection || cell.financialMissing);
    if (typeof end !== 'string' || _isoDay(end) !== end || !p || p.end !== end || (!marked && !Number.isFinite(v))) return;
    if (seen.has(end)) twice.add(end);
    seen.add(end);
    const board = Number.isFinite(v) ? v / fx : null;
    out.set(end, { carry: conflicts.has(end) ? conflicts.get(end) : marked ? _vendorNativeRevenue(cell) : board,
      board, period: p, filled: obj && cell.source === REVENUE_FILL_SOURCE, recorded: conflicts.has(end) });
  });
  for (const end of twice) out.delete(end);   // an end stored twice is ambiguous
  return out;
}

/** Outage shape of one FTS series: no row carries totalRevenue, or a row answers operatingRevenue without it.
 * Some firms' series never carry totalRevenue (BRVE, SMMT, PDIDB.AX in the 08.12. recording), so the shape alone
 * is no outage evidence; _revenueOutageRunState decides the run (review r2 M2). A row of _revenueOutageRow at a
 * stored period is evidence on its own (review r3 L1, #190 M1).
 * @param {Array<object>} rows FTS financials rows.
 * @returns {boolean} true when the series has the outage shape.
 */
function _revenueOutageShape(rows) {
  const total = rows.map(r => _ftsValue(r, 'totalRevenue', 'TotalRevenue'));
  const op = rows.map(r => { const v = _ftsValue(r, 'operatingRevenue', 'OperatingRevenue'); return Number.isFinite(v) ? v : null; });
  return rows.length > 0 && (total.every(v => v == null) || total.some((v, i) => v == null && op[i] != null));
}

// A row that answers operatingRevenue without totalRevenue: the outage itself, evidence on its own (Yahoo dropped one
// field of a row that has revenue). A series with such a row takes the outage path even when the run-level probe says
// off, so a staggered return (anchors first) keeps the protection (review r3 L1). Rows without any revenue field
// (BRVE-like) are no evidence; for them only the run decides (review r2 M2). The resolver counts such a row only at a
// period the last snapshot holds (review #190 M1); the probe and the canary count any such row of the anchors.
const _revenueOutageRow = r => _ftsValue(r, 'totalRevenue', 'TotalRevenue') == null && Number.isFinite(_ftsValue(r, 'operatingRevenue', 'OperatingRevenue'));

// Review r2 M2: outage mode is a run-level state, not a per-series one. The run is in outage when an anchor of the
// schema canary answers a financials row (annual or quarterly, any row, so a partial return still counts) with
// operatingRevenue but without totalRevenue. Asked once per pullAll and only after a ticker's FTS answer has the
// outage shape, so a normal day with totalRevenue everywhere never asks. No anchor answers: the outage handling stays
// on (it retains or leaves empty, never writes a wrong number). Once the anchors carry totalRevenue again, that same
// run maps every firm exactly as before the outage, held firms included.
const REVENUE_OUTAGE_PROBE = ['NVDA', 'TSM'];
let _revenueOutageRun = null;   // per pullAll: Promise<boolean>
async function _revenueOutageProbe() {
  const period1 = new Date(Date.now() - 5 * 365 * 86400 * 1000), period2 = new Date();
  let answered = 0;
  for (const symbol of REVENUE_OUTAGE_PROBE) {
    for (const type of ['annual', 'quarterly']) {
      let rows;
      try {
        await acquireYfSlot();
        rows = await _withAbortTimeout(signal => yf.fundamentalsTimeSeries(symbol, { period1, period2, type, module: 'financials' },
          { fetchOptions: { signal } }), 60000, symbol + '/revenue-probe');
      } catch (e) { _log('WARN', `revenue outage probe ${symbol} ${type} failed: ${e.message}`); continue; }
      if (!Array.isArray(rows) || !rows.length) continue;
      answered++;
      const row = rows.find(_revenueOutageRow);
      if (row) { _log('WARN', `Yahoo revenue outage: on for this run (${symbol} ${type} ${_isoDay(row.date)} operatingRevenue without totalRevenue)`); return true; }
    }
  }
  _log(answered ? 'INFO' : 'WARN', answered ? `Yahoo revenue outage: off for this run (${answered} probe series carry totalRevenue)`
    : 'Yahoo revenue outage: no probe answer, outage handling stays on for this run');
  return !answered;
}
const _revenueOutageRunState = () => (_revenueOutageRun = _revenueOutageRun || _revenueOutageProbe());

/** Revenue cells of one FTS series (see REVENUE_FILL_SOURCE).
 * @param {object[]} rows FTS rows, latest first.
 * @param {{outage?: boolean, stored?: Map, storedEnds?: Set<string>, currency?: string, quoteSummary?: Map<string, number>}} [ctx]
 *   storedEnds: every period the snapshot holds or held as a disproved 0, for the outage evidence alone (default: stored); outage: the
 *   run-level state (_revenueOutageRunState); without it only a series with a _revenueOutageRow at a stored period
 *   takes the outage path, and without ctx every series maps as before the outage; _storedRevenue of the same
 *   series; the answer's reporting currency; quoteSummary revenue of the same series by period end (native).
 * @param {string} duration Default period length of the series ('12M' annual, '3M' quarterly).
 * @returns {{cells: Array, fill: ?{carried: Map, filled: object[], rejected: object[], blocked: number, uncovered: number,
 *   carryNull: number}}} cells index-aligned to rows; fill only for a series in outage (carried: cell -> stored period;
 *   filled/rejected with anchors, rejected with reason 'no-anchor', 'anchor-mismatch' or 'quotesummary-mismatch';
 *   uncovered: stored periods FTS did not answer, left null; carryNull: hand-table cells without a vendor value, left null).
 */
function _resolveFTSRevenue(rows, ctx, duration) {
  const total = rows.map(r => _ftsValue(r, 'totalRevenue', 'TotalRevenue'));
  const op = rows.map(r => { const v = _ftsValue(r, 'operatingRevenue', 'OperatingRevenue'); return Number.isFinite(v) ? v : null; });
  // Evidence only at a period the last snapshot holds (review #190 M1): Yahoo dropped totalRevenue it had delivered. A sparse
  // operatingRevenue-only row of a never-stored period (ALA.TO 2025-09-30, empty before the outage) is no evidence.
  const storedEnds = (ctx && (ctx.storedEnds || ctx.stored)) || new Set();
  const outage = ctx && (rows.some(r => _revenueOutageRow(r) && storedEnds.has(_isoDay(r.date))) ||
    (ctx.outage === true && _revenueOutageShape(rows)));   // ctx.outage: the run-level state
  if (!outage) return { cells: total.map(v => (v != null ? { value: v } : null)), fill: null };
  const stored = (ctx && ctx.stored) || new Map(), qs = (ctx && ctx.quoteSummary) || new Map();
  const fresh = _statementPeriods(rows.map(r => r || {}), duration, ctx && ctx.currency, null);
  const sameStatement = (a, b) => ['duration', 'currency', 'unit', 'basis'].every(k => a[k] != null && a[k] === b[k]);
  const hit = fresh.map(p => (p.end && stored.get(p.end)) || null);
  const st = hit.map((s, i) => (s && sameStatement(s.period, fresh[i]) ? s : null));
  const fill = { carried: new Map(), filled: [], rejected: [], blocked: 0, uncovered: 0, carryNull: 0 };
  const cells = rows.map((r, i) => {
    if (total[i] != null) return { value: total[i] };   // a returning totalRevenue wins in its row
    if (st[i]) {
      if (!st[i].recorded && !op[i]) { fill.uncovered++; return null; }   // FTS did not answer this period (rule 1)
      if (st[i].carry == null) { fill.carryNull++; return null; }
      const cell = st[i].filled ? { value: st[i].carry, source: REVENUE_FILL_SOURCE } : { value: st[i].carry };
      fill.carried.set(cell, st[i].period);
      return cell;
    }
    if (hit[i]) { fill.blocked++; return null; }   // stored under another statement identity: neither kept nor filled
    if (op[i] == null || op[i] === 0) return null;   // a literal 0 is vendor padding, never a fill (T2)
    const end = fresh[i].end;
    const anchors = fresh.map((p, j) => j)
      .filter(j => end && fresh[j].end && fresh[j].end < end && st[j] && !st[j].filled && op[j] != null)
      .sort((a, b) => fresh[b].end.localeCompare(fresh[a].end)).slice(0, REVENUE_ANCHOR_PERIODS)
      .map(j => ({ end: fresh[j].end, operatingRevenue: op[j], stored: st[j].board, delta: st[j].board ? op[j] / st[j].board - 1 : null }));
    const q = qs.get(end), row = { end, value: op[i], anchors, quoteSummary: Number.isFinite(q) && q !== 0 ? q : null };
    row.reason = !anchors.length ? 'no-anchor'
      : !anchors.every(a => a.delta != null && Math.abs(a.delta) <= REVENUE_ANCHOR_TOLERANCE) ? 'anchor-mismatch'
        : row.quoteSummary != null && Math.abs(op[i] / row.quoteSummary - 1) > REVENUE_ANCHOR_TOLERANCE ? 'quotesummary-mismatch' : null;
    if (!row.reason) {
      fill.filled.push(row);
      return { value: op[i], source: REVENUE_FILL_SOURCE };
    }
    fill.rejected.push(row);
    return null;
  });
  return { cells, fill };
}

// Outage, review of #232: quoteSummary answers a literal 0 for periods in which operatingRevenue is not 0 (6672.TW, quarter
// to 2026-06-30: 0 against TWD 1,613.9m). Before the outage the FTS bundle won there; a firm without a stored snapshot has no
// anchor and no guard, so the 0 reached the board as growth of -100 %. Such a 0 is no revenue: it is emptied in quoteSummary
// and in the baseline read from the last snapshot. Every guard, history refill and retention path compares with and writes
// that baseline, so none of them can keep the 0 or put it back, and all other stored revenue stays protected (Codex on #232).
// The emptied periods stay noted in meta.revenueZeroDisproved while they are empty: they remain evidence that Yahoo dropped
// revenue (the guard would otherwise hold for one run only) and count as stored periods in the window of the board check.
// A 0 that operatingRevenue does not contradict stays; a 0 the hand table names stays for the table, which corrects it.
const _tabledZeroEnds = (ticker, field) => new Set(require('./lib/financial-known-cases.js').table.cases.filter(c => c.field === field &&
  c.expectedBadValue === 0 && (c.ticker === ticker || (c.listingAliases || []).includes(ticker))).map(c => c.period));
function _nonZeroOperatingRevenueEnds(rows, ticker, field) {
  const tabled = _tabledZeroEnds(ticker, field);
  return new Set((rows || []).filter(r => {
    const v = _ftsValue(r, 'operatingRevenue', 'OperatingRevenue');
    return Number.isFinite(v) && v !== 0;
  }).map(r => _isoDay(r.date)).filter(end => end && !tabled.has(end)));
}
function _withoutDisprovedZeros(stored, ends) {
  return new Map([...stored].filter(([end, x]) => !(x.board === 0 && x.carry === 0 && ends.has(end))));
}
const REVENUE_SERIES = [['annual', 'annualRev', 'annual'], ['timeseries', 'revenueQ', 'quarterly']];
const _disprovedZeroEnds = (snapshot, series) => ((snapshot && snapshot.meta && snapshot.meta.revenueZeroDisproved) || {})[series] || [];
function _emptyDisprovedZeros(cells, cellEnds, ends) {
  const emptied = [];
  (cells || []).forEach((c, i) => {
    if ((c && typeof c === 'object' ? c.value : c) === 0 && ends.has((cellEnds || [])[i])) { cells[i] = null; emptied.push(cellEnds[i]); }
  });
  return emptied;
}
/** The last snapshot without its disproved zeros.
 * @param {object} snapshot Last persisted snapshot (never mutated).
 * @param {{annual: Set<string>, quarterly: Set<string>}} ends Period ends whose operatingRevenue is not 0.
 * @returns {object} The same object when no cell changes, otherwise a copy with those cells empty and noted in meta.
 */
function _snapshotWithoutDisprovedZeros(snapshot, ends) {
  let copy = snapshot;
  for (const [block, field, series] of REVENUE_SERIES) {
    const b = snapshot[block];
    if (!b || !Array.isArray(b[field])) continue;
    const cells = b[field].slice(), emptied = _emptyDisprovedZeros(cells, b[field + 'Ends'], ends[series]);
    if (!emptied.length) continue;
    const meta = copy.meta || {};
    copy = { ...copy, [block]: { ...b, [field]: cells }, meta: { ...meta, revenueZeroDisproved: {
      ...meta.revenueZeroDisproved, [series]: [...new Set([..._disprovedZeroEnds(copy, series), ...emptied])].sort() } } };
  }
  return copy;
}
/** Note the emptied periods on the packet to be written while they hold no revenue: until a value arrives or the series starts later.
 * @param {object} next Candidate snapshot (mutated: meta.revenueZeroDisproved).
 * @param {?object} prior Baseline of the last snapshot.
 * @param {{annual: string[], quarterly: string[]}} emptied Periods emptied in this run.
 * @returns {void}
 */
function _noteDisprovedZeros(next, prior, emptied) {
  const note = {};
  for (const [block, field, series] of REVENUE_SERIES) {
    const b = next[block] || {}, ends = b[field + 'Ends'] || [], cells = b[field] || [];
    const open = [...new Set([..._disprovedZeroEnds(prior, series), ...emptied[series]])].filter(end => {
      const i = ends.indexOf(end), c = cells[i];
      return i < 0 ? !ends.some(Boolean) || ends.some(e => e && e < end) : (c && typeof c === 'object' ? c.value : c) == null;
    }).sort();
    if (open.length) note[series] = open;
  }
  if (Object.keys(note).length) next.meta.revenueZeroDisproved = note; else delete next.meta.revenueZeroDisproved;
}

/** A kept revenue cell keeps the fetch time of the snapshot it came from (shares precedent: carriedForward).
 * Matches by cell identity, so only cells that survived the merge are stamped.
 * @param {Array} values Merged revenue series (annualRev or revenueQ).
 * @param {object} periods canonical.meta.statementPeriods (mutated: one field replaced).
 * @param {string} field 'annualRev' or 'revenueQ'.
 * @param {?object} fill _revenueFill of the FTS bundle.
 * @returns {void}
 */
function _stampCarriedRevenue(values, periods, field, fill) {
  if (!fill || !fill.carried.size || !Array.isArray(values) || !periods || !Array.isArray(periods[field])) return;
  periods[field] = periods[field].map((p, i) => {
    const s = fill.carried.get(values[i]);
    return s && p ? { ...p, fetchedAt: s.fetchedAt || p.fetchedAt, carriedForward: 'snapshot' } : p;
  });
}

/** Board-level check of the revenue outage (review r1 S1): every stored revenue period of the last snapshot must
 * reach the board unchanged (native, after hand tables). A stored period may only leave at the old end of a series
 * that gained a newer period (window shift).
 * @param {object} prior Last persisted snapshot.
 * @param {object} next Candidate snapshot after merge, hand tables and FX.
 * @returns {{kept: number, filled: number, moved: Array<{series: string, end: string, before: ?number, after: ?number}>}}
 *   kept: stored periods unchanged; filled: new periods on the board that carry REVENUE_FILL_SOURCE; moved: the rest.
 */
function _revenueBoardCheck(prior, next) {
  const out = { kept: 0, filled: 0, moved: [] };
  for (const series of ['annual', 'quarterly']) {
    const before = _storedRevenue(prior, series), after = _storedRevenue(next, series);
    // Window from every period end of the candidate, empty cells included: a new period whose fill was rejected
    // still pushes the oldest stored one out (review r2 M3).
    const block = series === 'annual' ? next && next.annual : next && next.timeseries;
    const ends = (block && block[series === 'annual' ? 'annualRevEnds' : 'revenueQEnds']) || [];
    const endsAfter = ends.filter(e => typeof e === 'string' && _isoDay(e) === e).sort(), newestBefore = [...before.keys(), ..._disprovedZeroEnds(prior, series)].sort().pop() || '';
    const shifted = end => endsAfter.length && endsAfter[endsAfter.length - 1] > newestBefore && end < endsAfter[0];
    for (const [end, x] of before) {
      const y = after.get(end), a = y ? y.board : null;
      if (!y && shifted(end)) continue;
      if (y && (a === x.board || (x.board != null && a != null && Math.abs(a / x.board - 1) <= 1e-6))) out.kept++;
      else out.moved.push({ series, end, before: x.board, after: a });
    }
    for (const [end, y] of after) if (y.filled && !before.has(end)) out.filled++;
  }
  return out;
}

function _writeFTSCache(cachePath, cacheVersion, ftsPartial, payload) {
  writeFileAtomic(cachePath, JSON.stringify({
    _cacheVersion: cacheVersion,
    _ftsPartial: ftsPartial,
    cachedAt: new Date().toISOString(),
    payload,
  }));
}

// Bug 21 (audit 2026-07-03): re-align an FTS-anchored side-series to a QS-won
// income bundle. The FTS side-series (annualSBC/Capex/RnD/SGA/Depreciation,
// annualBalance) are latest-first and anchored on the FTS newest FY; when the
// income bundle was won by QS whose newest FY is ONE fiscal year NEWER, index 0
// of the FTS series belongs at index 1 relative to the income bundle. Insert a
// single leading null so positional readers pair the same fiscal year.
//   diverges=false → return the array unchanged (the common, aligned case).
//   diverges=true  → prepend one null (renorm-on-shift; downstream null-checks).
//   positive integer → prepend that many proved missing fiscal-year slots.
//   null → no comparable fiscal window; suppress cross-year derived ratios.
// Empty arrays are returned as-is (nothing to align, no phantom leading null).
function _realignFtsAnchoredSeries(arr, diverges) {
  if (!Array.isArray(arr) || arr.length === 0) return arr;
  if (diverges === null) return arr.map(() => null);
  if (!diverges) return arr;
  const offset = Number.isInteger(diverges) && diverges > 0 ? diverges : 1;
  return [...Array(offset).fill(null), ...arr];
}

function mapFTSToAnnual(annualRows, cashRows, revenueCtx) {
  // Rows kommen oldest first → wir wollen latest first.
  // F-DP-030/031 (Tag 180): previously this skipped rows where rev==null
  // ("filtere wenn keine totalRevenue"), but _ftsExtractByYear preserves nulls
  // for annualSBC/Capex/RnD. The two conventions disagreed → annualRev[i] and
  // annualSBC[i] referenced DIFFERENT calendar years whenever a row had no rev.
  // Fix: push null placeholders here too so all annual arrays share positional
  // alignment with annualSBC/Capex/RnD. Downstream methods already null-check.
  // Trailing pure-null rows (no rev/oi/gp/ni at all) are trimmed to keep arrays
  // tight — preserved nulls only matter when surrounding data exists.
  const sorted = (annualRows || []).slice().reverse();
  const annualRev = [];
  const annualOpInc = [];
  const annualGP = [];
  const annualNetIncome = [];
  const annualCostOfRevenue = [];   // A' (05.09.2026): dieselbe Zeile, dieselbe Periode wie annualRev
  // Outage 08.12.2026: without any totalRevenue the cells come from the snapshot or anchored operatingRevenue.
  const revenue = _resolveFTSRevenue(sorted, revenueCtx, '12M');
  for (const [ri, r] of sorted.entries()) {
    const rev = revenue.cells[ri];
    // 28.07.: REIHENFOLGE GEDREHT. Yahoo liefert in DERSELBEN Antwort zwei verschiedene
    // Betriebsergebnisse, und hier stand jahrelang das falsche zuerst:
    //   operatingIncome                 = NORMALISIERT (ohne Wertminderungen,
    //                                     Restrukturierung, M&A — Yahoos totalUnusualItems)
    //   totalOperatingIncomeAsReported  = die BERICHTETE Zahl aus dem Abschluss
    // Weil operatingIncome fast immer belegt ist, wurde der As-Reported-Zweig praktisch
    // nie erreicht. Gemessen an 143 Konfliktfirmen (516 vergleichbare Jahre, live gegen
    // fundamentalsTimeSeries, Jahres-Zuordnung per Umsatz gesichert):
    //     totalOperatingIncomeAsReported == SEC-Abschluss : 483 von 516 (93,6 %)
    //     operatingIncome                == SEC-Abschluss : 121 von 516 (23,4 %)
    // Der Unterschied IST der Einmalaufwand: AGCO FY2024 operatingIncome 927 Mio,
    // berichtet -122 Mio, totalUnusualItems -1.050 Mio (Wertminderung 370, Restrukturierung
    // 173) -> 927-1050 = -123. Gleiches Muster bei ALB, AMN, AAP.
    // Folge des alten Zustands: eine Firma mit berichtetem Betriebsverlust galt dem
    // Screener als profitabel. Das ist kein Methodik-Streit, sondern ein falsches Feld.
    // operatingIncome bleibt als Rueckfall — AsReported fehlt in rund 3 % der Jahre.
    const oi = _ftsValue(r, 'totalOperatingIncomeAsReported', 'TotalOperatingIncomeAsReported', 'operatingIncome', 'OperatingIncome');
    const gp = _ftsValue(r, 'grossProfit', 'GrossProfit');
    const ni = _ftsValue(r, 'netIncome', 'NetIncome', 'netIncomeContinuousOperations');
    // audit/fix F1 (2026-06-25): was `continue` on an all-empty income row. But
    // annualRnD/SGA/Depreciation/Shares are built by _ftsExtractByYear over the
    // SAME fts.annualFin rows WITHOUT any skip (null-preserving). So an interior
    // income-empty-but-RnD-present year was dropped from annualRev/OpInc/GP/NI
    // while kept in annualRnD/SGA/Shares → year-index drift between arrays read
    // off identical rows. Push null placeholders for ALL four income arrays (the
    // same no-skip convention as mapFTSToBalance/mapFTSToQuarterly/_ftsExtractByYear),
    // then trim trailing all-null rows below. Consumers already null-check in place.
    annualRev.push(rev);
    annualOpInc.push(oi != null ? { value: oi } : null);
    annualGP.push(gp != null ? { value: gp } : null);
    const cogs = _ftsValue(r, 'costOfRevenue', 'CostOfRevenue');
    annualCostOfRevenue.push(cogs != null ? { value: cogs } : null);
    annualNetIncome.push(ni != null ? { value: ni } : null);
  }
  // NRB-SK-001 (Hard Review 2026-07-31): same coherence guard as the QS build path —
  // a literal 0 revenue year that also reports positive GP/OpInc is impossible.
  _nullOutImpossibleZeroRevenue(annualRev, annualOpInc, annualGP);
  // FTI-Beschluss 02.09.2026: derselbe Guard auch auf der FTS-Seite. Gemessener No-op
  // (0 Buendel im Bestand), aber EINE Zeile Symmetrie zu NRB-SK-001 — genau die
  // Asymmetrie zwischen den beiden Bau-Pfaden hat diesen Bug erzeugt (der Tag-559-Fix
  // wurde nur auf einer Seite ausgerollt). Der Beschluss haelt den Aufruf ausdruecklich.
  const _gpZeroYearsFTS = _nullOutAllZeroGrossProfit(annualRev, annualGP);
  // audit/fix F1 (2026-06-25): trim trailing all-null income rows (oldest) — no
  // information to contribute; mirrors mapFTSToQuarterly's trailing-null trim so
  // the arrays stay tight while interior nulls (which carry alignment) are kept.
  while (annualRev.length > 0 &&
         annualRev[annualRev.length - 1] == null &&
         annualOpInc[annualOpInc.length - 1] == null &&
         annualGP[annualGP.length - 1] == null &&
         annualNetIncome[annualNetIncome.length - 1] == null) {
    annualRev.pop(); annualOpInc.pop(); annualGP.pop(); annualNetIncome.pop(); annualCostOfRevenue.pop();
  }
  // FCF + OCF aus cash-flow-Module.
  // F-DP-101 (audit 2026-06-11): the old `continue` on pure-empty rows COMPACTED
  // annualOCF/annualFCF, while annualCapex is built null-preservingly by
  // _ftsExtractByYear over the SAME cashRows. reinvestment-rate (a QC MUST-gate)
  // zips annualCapex[j] against annualOCF[j] positionally — a single OCF-empty
  // mid-window year shifted every older OCF entry by one, pairing capex with the
  // wrong fiscal year's OCF. Now push a null placeholder for empty rows (no
  // `continue`), so annualOCF/annualFCF stay index-aligned with annualCapex and
  // annualBalance. Consumers already finite-filter, so their filtered results are
  // unchanged; only the cross-array positional alignment is fixed. (Currently
  // ~0 live incidence because Yahoo's missing year is almost always the oldest —
  // but the mechanism is real and fragile; same null-preservation rule as
  // mapFTSToBalance/mapFTSToQuarterly.)
  const annualFCF = [];
  const annualOCF = [];
  const cashSorted = (cashRows || []).slice().reverse();
  for (const r of cashSorted) {
    const op = (r != null) ? _ftsValue(r, 'operatingCashFlow', 'OperatingCashFlow') : null;
    let fcf = (r != null) ? _ftsValue(r, 'freeCashFlow', 'FreeCashFlow') : null;
    if (fcf == null && r != null) {
      const capex = _ftsValue(r, 'capitalExpenditure', 'CapitalExpenditure');
      if (op != null && capex != null) fcf = op + capex;  // capex ist negativ
    }
    annualOCF.push(op != null ? { value: op } : null);
    annualFCF.push(fcf != null ? { value: fcf } : null);
  }
  // FN-3: die Trefferzahl reist mit dem Buendel, damit pullAll den Marker auf den
  // GEWINNER setzen kann. Gewinnt dieses Buendel, ist SEINE genullte Reihe die
  // gespeicherte — dann traegt die Zeile den Marker, sonst nicht.
  return { annualRev, annualOpInc, annualGP, annualNetIncome, annualFCF, annualOCF,
    annualRevEnds: sorted.slice(0, annualRev.length).map(r => _isoDay(r.date)),
    annualGPEnds: sorted.slice(0, annualGP.length).map(r => _isoDay(r.date)),
    annualOpIncEnds: sorted.slice(0, annualOpInc.length).map(r => _isoDay(r.date)),
    annualNetIncomeEnds: sorted.slice(0, annualNetIncome.length).map(r => _isoDay(r.date)),
    annualFCFEnds: cashSorted.map(r => _isoDay(r?.date)),
    annualOCFEnds: cashSorted.map(r => _isoDay(r?.date)),
    annualCostOfRevenue,
    _gpZeroCodingYears: _gpZeroYearsFTS, ...(revenue.fill ? { _revenueFill: revenue.fill } : {}) };
}

function mapFTSToBalance(bsRows) {
  // Tag-28: Pulled balance-sheet rows from fundamentalsTimeSeries → array of {totalCash, totalDebt, totalAssets}, latest first.
  // Tag 211l: Extended with accountsReceivable, netPPE, currentAssets,
  // currentLiabilities, totalLiabilities — unblocks beneish-m-score (Tag 209d)
  // and ohlson-o-score (Tag 210a) which were both returning computable=false
  // universally because these fields weren't persisted.
  //
  // F-DP-003 (Tag 233c): push null placeholders for all-null rows instead of skipping.
  // Previous `continue` caused annualBalance[i] to reference a DIFFERENT fiscal year
  // than annualRev[i] when mapFTSToAnnual kept a row that mapFTSToBalance skipped
  // (because each function has a different "empty row" skip condition).
  // Pattern matches _ftsExtractByYear which always preserves positional alignment.
  // Methods accessing annualBalance[i] must null-check each entry; if null,
  // wrapEvaluate catches the resulting TypeError → computable:false (correct,
  // not a wrong value from a misaligned year).
  const sorted = (bsRows || []).slice().reverse();
  const annualBalance = [];
  for (const r of sorted) {
    if (!r) {
      annualBalance.push(null);
      continue;
    }
    // Yahoo FTS field names: totalAssets, cashAndCashEquivalents, shortTermDebt, longTermDebt
    const cash = _ftsValue(r, 'cashAndCashEquivalents', 'cashCashEquivalentsAndShortTermInvestments', 'cashAndShortTermInvestments');
    const std = _ftsValue(r, 'currentDebt', 'shortLongTermDebt', 'shortTermDebt');
    const ltd = _ftsValue(r, 'longTermDebt');
    // F-NY-002: absence-as-zero kept deliberately — see the quoteSummary-mapper
    // twin site for the full rationale (12.4% of snapshots are _debtPartial).
    // audit F-A-2026-06-21: mirror the twin site's _debtPartialReason so the
    // partial-debt signal carries direction (which leg is missing) — same
    // consumer-contract failure mode (unsized leverage understatement).
    const totalDebt = (std == null && ltd == null) ? null : (std || 0) + (ltd || 0);
    const _debtPartial = totalDebt != null && (std == null || ltd == null); // F-DQ-001
    const _debtPartialReason = _debtPartial ? (std == null ? 'no-current-debt' : 'no-long-term-debt') : null; // audit F-A-2026-06-21
    const totalAssets = _ftsValue(r, 'totalAssets');
    // Tag 211l extensions (Beneish/Ohlson inputs). All nullable.
    const accountsReceivable = _ftsValue(r, 'accountsReceivable', 'receivables');
    const netPPE = _ftsValue(r, 'netPPE', 'propertyPlantAndEquipmentNet', 'netTangibleAssets');
    const currentAssets = _ftsValue(r, 'currentAssets', 'totalCurrentAssets');
    const currentLiabilities = _ftsValue(r, 'currentLiabilities', 'totalCurrentLiabilities');
    const totalLiabilities = _ftsValue(r, 'totalLiabilitiesNetMinorityInterest', 'totalLiabilities');
    const totalEquity = _ftsValue(r, 'stockholdersEquity', 'commonStockEquity', 'totalEquity', 'stockholdersEquityApplicableToCommonShareholders');
    if (cash == null && totalDebt == null && totalAssets == null &&
        accountsReceivable == null && currentAssets == null &&
        currentLiabilities == null && totalLiabilities == null && netPPE == null) {
      annualBalance.push(null);  // null placeholder — preserves year alignment
      continue;
    }
    annualBalance.push({
      totalCash: cash,
      totalDebt,
      totalAssets,
      accountsReceivable,
      netPPE,
      currentAssets,
      currentLiabilities,
      totalLiabilities,
      totalEquity,
      ...(_debtPartial ? { _debtPartial: true, _debtPartialReason } : {}) // audit F-A-2026-06-21: persist which debt leg is absent
    });
  }
  // Trim trailing nulls — no information to contribute, keeps arrays tidy.
  while (annualBalance.length > 0 && annualBalance[annualBalance.length - 1] === null) {
    annualBalance.pop();
  }
  return annualBalance;
}

function mapFTSToQuarterly(quarterlyRows, revenueCtx) {
  const sorted = (quarterlyRows || []).slice().reverse();
  const revenueQ = [];
  const opIncQ = [];
  const grossProfitQ = [];
  const revenueQEnds = []; // audit/fix A10: Perioden-Enden, index-aligned zu revenueQ
  const grossProfitQEnds = []; // A10-Symmetrie: dieselbe Row-Periode wie grossProfitQ
  const opIncQEnds = []; // NRE-SC-001 Teil 1: dieselbe Row-Periode wie opIncQ
  // F-002 (audit 2026-06-08): a null-revenue row must keep its placeholder in ALL
  // three series. Previously revenueQ was skipped (`continue`) while opIncQ/
  // grossProfitQ got a null pushed — every null-rev row shifted revenueQ left
  // relative to its siblings AND broke the qRev[i] vs qRev[i+4] same-quarter-YoY
  // assumption in quarterly methods (deceleration-guard, q-spike-dataguard,
  // revenue-acceleration-yoy). Null placeholders preserve calendar positions;
  // consumers finite-check each entry (Bug #26 / F-DP-003 pattern).
  const revenue = _resolveFTSRevenue(sorted, revenueCtx, '3M');   // outage 08.12.2026, see REVENUE_FILL_SOURCE
  for (const [ri, r] of sorted.entries()) {
    revenueQ.push(revenue.cells[ri]);
    // Gleiche Reihenfolge wie im Jahres-Pfad oben. Hier fehlte der As-Reported-Zweig
    // bisher KOMPLETT — die Quartalsreihe war also noch systematischer normalisiert als
    // die Jahresreihe. Sie speist u.a. die Breakeven-Trajektorie in profit-tier.js.
    const oi = _ftsValue(r, 'totalOperatingIncomeAsReported', 'TotalOperatingIncomeAsReported', 'operatingIncome', 'OperatingIncome');
    opIncQ.push(oi != null ? { value: oi } : null);
    const gp = _ftsValue(r, 'grossProfit', 'GrossProfit');
    grossProfitQ.push(gp != null ? { value: gp } : null);
    // audit/fix A10: Quartals-Ende aus DERSELBEN FTS-Row. FTS-Rows tragen das Datum
    // als `date` (fallback asOfDate/endDate); fehlt es → null, nicht fabrizieren.
    const _end = _isoDay(r ? (r.date ?? r.asOfDate ?? r.endDate ?? null) : null);
    revenueQEnds.push(_end);
    grossProfitQEnds.push(_end); // dieselbe FTS-Row → dieselbe Periode
    opIncQEnds.push(_end); // NRE-SC-001: ebenfalls dieselbe FTS-Row
  }
  // Trim trailing all-null quarters (oldest) — no information to contribute;
  // mirrors mapFTSToBalance's trailing-null trim.
  while (revenueQ.length > 0 &&
         revenueQ[revenueQ.length - 1] == null &&
         opIncQ[opIncQ.length - 1] == null &&
         grossProfitQ[grossProfitQ.length - 1] == null) {
    revenueQ.pop(); opIncQ.pop(); grossProfitQ.pop(); revenueQEnds.pop(); grossProfitQEnds.pop(); opIncQEnds.pop(); // A10: Ends in Lockstep
  }
  // 06.09.2026 (Worker 3, Master-Entscheid): LEADING all-null quarters (newest) are dropped too.
  // Measured on the CI artifact 33967836117: 305 snapshots (141 board rows) carry a newest slot
  // with a period end but no revenue/GP/OpInc — Yahoo FTS serves the quarter as a row with only
  // share counts and EPS (CVCO 2026-06-30: 8 non-null keys vs 39 for the quarter before) while
  // the values arrive weeks later or, for 85 of 226 rows since 25.08., not at all. F-002 keeps
  // INNER null rows as calendar placeholders (same-quarter YoY index math) — a leading empty row
  // is no placeholder for anything: revenueQ[0] is "newest reported quarter" for every consumer,
  // so it fed BH-080 an honest null (marginTrajectory) and the WB-4' class-4 carve-out. Dropping
  // it restores the pre-row state ("not yet reported"), nothing is fabricated. Counted per run
  // (FN-2 pattern). Partial rows (any of the three present) stay — they are data.
  // Der vordere Trim laeuft NICHT hier, sondern an den zwei Stellen, an denen auch die
  // Nettoergebnis-Quartale (ftsQuarterlyNI, eigener Mapper, index-aligned) vorliegen —
  // s. _dropLeadingEmptyQuarters.
  return { revenueQ, opIncQ, grossProfitQ, revenueQEnds, grossProfitQEnds, opIncQEnds,
    ...(revenue.fill ? { _revenueFill: revenue.fill } : {}) };
}

// 06.09.2026: der vordere Trim als reine Funktion auf dem Buendel PLUS der Nettoergebnis-Reihe.
// Laeuft nach dem Mapper UND auf jedem Cache-Treffer (Review silent-failure HIGH: ein vor dem Merge
// gecachtes Buendel haette den leeren Kopf bis zu CACHE_TTL_MS = 28 Tage weitergereicht; dieselbe
// Luecke wie beim Null-GP-Guard, FTI-Beschluss 02.09.). Re-Review HIGH: ftsQuarterlyNI wird in
// _mergeQuarterBundle index-aligned zu revenueQ gezippt — wird nur das Buendel gekuerzt, rutscht
// das Nettoergebnis um ein Quartal. Deshalb: die NI-Reihe ist Teil der Leer-Bedingung (eine
// Kopfzeile MIT Nettoergebnis ist Datum, kein Platzhalter) und wird im Gleichschritt geschoben.
// Toleriert Buendel ohne Enden-Arrays (Cache vor A10) und fehlende NI-Reihe. Gibt die Zahl der
// verworfenen Kopfzeilen zurueck, mutiert Buendel und NI-Reihe in place.
function _dropLeadingEmptyQuarters(b, ni) {
  if (!b || !Array.isArray(b.revenueQ)) return 0;
  const reihen = ['revenueQ', 'opIncQ', 'grossProfitQ', 'revenueQEnds', 'grossProfitQEnds', 'opIncQEnds'].filter((k) => Array.isArray(b[k]));
  const niArr = Array.isArray(ni) ? ni : null;
  let n = 0;
  while (b.revenueQ.length > 1 && b.revenueQ[0] == null
         && (!Array.isArray(b.opIncQ) || b.opIncQ[0] == null)
         && (!Array.isArray(b.grossProfitQ) || b.grossProfitQ[0] == null)
         && (!niArr || niArr.length === 0 || niArr[0] == null)) {
    for (const k of reihen) b[k].shift();
    if (niArr && niArr.length) niArr.shift();
    n++;
  }
  return n;
}

// Tag 561: Laengengleichheit der drei Quartals-Kernreihen ist seit F-002 eine
// KONSTRUKTIONS-Invariante der Funktion oben — jede Row schreibt in alle drei Reihen,
// der Trailing-Trim poppt alle drei zusammen. Ihre Verletzung ist deshalb ein sicherer
// Nachweis, dass ein Payload aus der Zeit VOR F-002 stammt (damals uebersprang revenueQ
// null-Umsatz-Rows, opIncQ/grossProfitQ nicht), und keine Heuristik.
// Gemessen am lokalen Bestand (fundamentals-cache/, 03.08.2026): 2.044 von 5.054
// Eintraegen (40 %) tragen die Verschiebung, 15 der 23 Tag-559-Namen darunter.
// Warum das jetzt weh tut: seit Tag 559 laeuft NRB-SK-001 auf der Gewinner-Umsatzreihe
// des Quartals-Buendels — bei verschobenen Reihen prueft es den Umsatz gegen ein
// FREMDES Quartals-GP/OpInc und nullt das falsche Quartal (oder eben nicht).
// Rueckgabe: null wenn in Ordnung, sonst die drei Laengen als Meldungstext.
// Kein ftsQuarterly im Payload -> null: das ist der Alt-Cache-Fall aus der Zeit vor der
// Reihe ueberhaupt, den der Merge schon heute vertraegt; ihn zu verwerfen waere eine
// Neu-Fetch-Welle ohne Befund.
function _quarterSeriesMisaligned(ftsQuarterly) {
  if (!ftsQuarterly) return null;
  const nRev = (ftsQuarterly.revenueQ || []).length;
  const nOi = (ftsQuarterly.opIncQ || []).length;
  const nGp = (ftsQuarterly.grossProfitQ || []).length;
  return (nRev === nOi && nRev === nGp) ? null : `rev=${nRev} oi=${nOi} gp=${nGp}`;
}

// Tag 561: die Quartals-Nettoergebnis-Reihe las bisher NUR `r.netIncome`, waehrend die
// Jahres-Seite (mapFTSToAnnual, oben) seit jeher drei Schluessel probiert. Rows, die
// Yahoo mit grossem `NetIncome` oder als `netIncomeContinuousOperations` liefert, kamen
// dadurch als null an. Seit Tag 559 entscheidet die Quartals-NI ueber die Buendel-DICHTE
// mit (_quarterBundleDensity) — eine luecklige Reihe verschiebt dort die QUELLENWAHL,
// nicht bloss eine Kennzahl. _ftsValue deckt zusaetzlich die snake_case-Edge-Nodes ab
// (F-DP-041). FTS liefert oldest-first; die Reihe wird gedreht, damit sie index-aligned
// neben mapFTSToQuarterly steht (newest-first).
function _mapFTSQuarterlyNI(quarterlyRows) {
  return (quarterlyRows || []).slice().reverse()
    .map(r => _ftsValue(r, 'netIncome', 'NetIncome', 'netIncomeContinuousOperations'));
}

// ─── Main Pull ─────────────────────────────────────────────────────

async function _sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// audit fix BH-043: MODULE-scope request-spacing gate shared by every yf.* call site
// (quoteSummary, quote, fundamentalsTimeSeries) — not just once per ticker. The old
// runWorkerPool gate reserved ONE slot per ticker before processOneFn started, but a
// single ticker fires ~6 sequential yf requests (quoteSummary + quote + 4x
// fundamentalsTimeSeries) with NO spacing between them — the "minimum spacing between
// consecutive Yahoo requests" the Tag-163 comment promised was never enforced per-request.
// pullAll() arms _yfGateSleepMs from its rateLimitMs param at the start of each run;
// acquireYfSlot() is a no-op (sleepMs<=0) outside a pullAll() run.
// ponytail: module-level mutable gate instead of threading a gate object through the
// 3 nested + 1 top-level fetch helpers — only one pullAll() runs per process. Revisit
// if concurrent pullAll() calls in one process ever become a real need.
// Tag 436: Wie viele yf.*-Requests ein Ticker im Vollzug abfeuert — quoteSummary + quote
// + 4x fundamentalsTimeSeries (die 7 acquireYfSlot()-Stellen decken 6 Requests je Ticker
// ab; die 7. ist der Retry-Pfad derselben quoteSummary). Der --rate-limit-Wert ist das
// Budget PRO TICKER und wird hierdurch geteilt, damit die mittlere Anfragerate die des
// grün laufenden Vorzustands bleibt. Aendert sich die Zahl der Requests je Ticker, MUSS
// dieser Wert mitgezogen werden — sonst driftet die Anfragerate still.
const YF_REQUESTS_PER_TICKER = 6;

let _yfGateSleepMs = 0;
let _yfGateNextSlotAt = 0;
async function acquireYfSlot() {
  if (!(_yfGateSleepMs > 0)) return;
  const now = Date.now();
  const slot = Math.max(now, _yfGateNextSlotAt);
  _yfGateNextSlotAt = slot + _yfGateSleepMs;
  const waitMs = slot - now;
  if (waitMs > 0) await _sleep(waitMs);
}

// audit F-A-2026-06-21: _withTimeout removed — dead code fully superseded by
// _withAbortTimeout (F-PY-102). The non-aborting Promise.race variant left
// timed-out yahoo-finance2 calls occupying their queue slot as zombies; every
// call site (quoteSummaryWithRetry, quote, FTS) already uses _withAbortTimeout.
// Failure mode prevented: a stray future call site re-using the non-cancelling
// wrapper and re-introducing the queue-zombie throughput collapse.

// F-PY-102 (audit 2026-06-11): the plain Promise.race above stops WAITING for a
// hung request but does NOT cancel it — yahoo-finance2 runs every fetch inside an
// internal concurrency queue (queue.concurrency), so a timed-out call keeps its
// queue slot occupied (a "zombie") until the socket finally dies. Under Yahoo
// throttling every call exceeds the timeout, the queue fills with zombies, and the
// retry-on-timeout path stacks fresh jobs behind them → throughput collapse (the
// real mechanism behind the documented F-003 429-storms). This variant drives an
// AbortController: `makePromise(signal)` must forward the signal to yahoo-finance2
// via its moduleOptions.fetchOptions, so firing the timeout actually aborts the
// underlying fetch and frees the queue slot immediately.
// One gated, abortable yf.quote (single symbol or batch). Shared by the
// price-only refresh and the failure-only TSX class/unit probe, so both stay
// behind the BH-043 gate. The probe is not a normal per-ticker request: it only
// runs after a bare .TO/.V symbol failed, so YF_REQUESTS_PER_TICKER stays 6.
async function _gatedQuote(symbols, label) {
  await acquireYfSlot(); // audit fix BH-043
  return _withAbortTimeout((signal) => yf.quote(symbols, undefined, { fetchOptions: { signal } }), 8000, label);
}

function _withAbortTimeout(makePromise, ms, label) {
  const ac = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { ac.abort(); } catch (_) {}
      reject(new Error(`ETIMEDOUT after ${ms}ms (${label})`));
    }, ms);
  });
  return Promise.race([makePromise(ac.signal), timeout]).finally(() => clearTimeout(timer));
}

// Tag 164: sort by staleness — oldest snapshots pulled first so timeouts
// always refresh the most-stale data. Guarantees full universe coverage over ~3 days.
// Reads only the first 300 bytes of each snapshot to extract meta.asOf without
// parsing the full JSON — keeps overhead low even for 12k-file universes.
//
// Tag 218 (audit F-217a-08 perf fix): precompute ages ONCE into a Map before
// sorting. Previous implementation called getAge() inside the sort comparator,
// which invoked the (3-syscall) staleness probe O(N log N) times — that's
// ~340k sync file opens for a 15k-stock universe and the same ticker's age
// was recomputed dozens of times. Now: one O(N) precompute pass, then sort
// reads from the cached Map in O(1).
//
// Also accept BOTH meta.asOf and meta.fetchedAt — pre-Tag-215j snapshots
// only had fetchedAt; post-Tag-215j have both. Without this dual-read,
// old snapshots looked timestamp-0 and would be pulled first wastefully.
// audit fix BH-044: asOf is preferred, fetchedAt is only the fallback. Both fields
// are present post-Tag-215j, but fetchedAt is written BEFORE asOf in the mapper
// (see mapYahooToCanonical meta) and price-only refreshes update ONLY asOf — a
// single "first match of either" regex always found fetchedAt first (earlier byte
// offset) regardless of which is actually fresher, understating a price-only'd
// ticker's true freshness. A two-stage match makes the priority explicit instead
// of an accident of field order.
function sortByStaleness(stocks, outputDir, earningsCalendar, today) {
  const ageCache = new Map();
  const asOfRegex = /"asOf"\s*:\s*"([^"]+)"/;
  const fetchedAtRegex = /"fetchedAt"\s*:\s*"([^"]+)"/;
  // TASK 0.9 (Pull-Diät): prefer the SEPARATE full-pull clock for the earnings
  // check so a daily-reset asOf doesn't hide a report as "already pulled".
  const fundAsOfRegex = /"fundamentalsAsOf"\s*:\s*"([^"]+)"/;
  const cal = earningsCalendar || {};
  for (const stock of stocks) {
    const ticker = stock.ticker;
    if (ageCache.has(ticker)) continue;
    // TASK 0.9 STRUKTUR-FIX (Tag 260): un-snapshotted tickers sort LAST (MAX age), not
    // first. Mit der Cross-Run-Snapshot-Persistenz (Tag 259) zaehlt die Sortier-Reihenfolge
    // endlich: die gecachten jungen Snapshots MUESSEN zuerst price-only'd werden (schnell,
    // haelt sie frisch UND zaehlt sie in n_ok), BEVOR das 165-min-Budget in un-gecachte
    // Ticker (langsame Voll-Pulls) fliesst. Vorher (age=0 fuer un-gecacht) flutete die
    // Front mit langsamen Fulls und verhungerte die schnellen Price-onlys -> n_ok
    // akkumulierte nie ueber ~1 Full-Batch -> der Tag-259-Cache blieb wirkungslos.
    // has-snapshot -> age = Timestamp (oder 0 fuer earnings-forward/oldest); kein Snapshot
    // -> MAX (Universum-Expansion nur mit Rest-Budget).
    let age = Number.MAX_SAFE_INTEGER;
    try {
      const fp = path.join(outputDir, safeSnapshotFilename(ticker));
      if (fs.existsSync(fp)) {
        age = 0; // hat einen Snapshot: default "aeltester" (refresh), bis ein echter Timestamp gelesen wird
        // T325: auch dieser Kopf-Leser lief als openSync -> readSync -> closeSync in einem
        // try/catch und leckte den Handle bei einem werfenden readSync. Er ist der TEUERSTE
        // der drei: die Sortier-Vorrunde beruehrt JEDEN Ticker der Scheibe, bevor der Abruf
        // ueberhaupt beginnt (~1.280 pro Shard). Verhalten unveraendert: ein vorhandener,
        // aber unlesbarer Snapshot behaelt age = 0 und wird zuerst aufgefrischt.
        const hdr = readFileHead(fp, 1024) || '';
        const m = hdr.match(asOfRegex) || hdr.match(fetchedAtRegex);
        if (m) {
          const t = new Date(m[1]).getTime();
          if (Number.isFinite(t)) age = t;
        }
        // TASK 0.9 (Pull-Diät): if this ticker reported earnings since its last
        // full pull, pull it FORWARD (age 0 = oldest) so the freshness promise
        // holds even when the budget caps how far down the list we get. Reuses
        // the same pure needsFullPull decision the processOne gate uses.
        const fm = hdr.match(fundAsOfRegex);
        const metaForCheck = { fundamentalsAsOf: (fm ? fm[1] : (m ? m[1] : undefined)) };
        if (needsFullPull(metaForCheck, cal[ticker], today) === 'full') age = 0;
      }
    } catch {}
    ageCache.set(ticker, age);
  }
  return stocks.slice().sort((a, b) =>
    (ageCache.get(a.ticker) || 0) - (ageCache.get(b.ticker) || 0)
  );
}

// Retry explicitly restored, still-missing snapshots for 14 UTC calendar days.
// Stable partition: every other ticker retains its relative order and pull rules.
function prioritizeRestoredMissingSnapshots(stocks, outputDir, today) {
  const date = today.toISOString().slice(0, 10);
  const restored = [], ordinary = [];
  for (const stock of stocks) {
    let due = false;
    if (stock.restoreFullPullOn && !fs.existsSync(path.join(outputDir, safeSnapshotFilename(stock.ticker)))) {
      const start = Date.parse(stock.restoreFullPullOn);
      const valid = /^\d{4}-\d{2}-\d{2}$/.test(stock.restoreFullPullOn)
        && Number.isFinite(start) && new Date(start).toISOString().slice(0, 10) === stock.restoreFullPullOn;
      const ageDays = valid ? (Date.parse(date) - start) / 86400000 : NaN;
      due = valid && ageDays >= 0 && ageDays < 14;
      if (!valid || ageDays >= 14) {
        console.warn(`::warning::Wiederaufnahme ${stock.ticker}: Datensatz fehlt; ${valid
          ? '14-Tage-Vorrang seit ' + stock.restoreFullPullOn + ' abgelaufen'
          : 'ungueltiges Wiederaufnahmedatum'}. Firma bleibt in der normalen Abrufliste; Wiederaufnahme pruefen.`);
      }
    }
    (due ? restored : ordinary).push(stock);
  }
  return restored.concat(ordinary);
}

// F1 (Codex-Fund, T2): n_skipped_mcap MUSS ausschliesslich echte mcap-Skips zaehlen —
// exakt wie das Fail-Ratio-Gate bei ~Z.3026. Frueher gebildet als
// results.length - (ok+price-only), was fx-unknown MITzaehlte und sie so aus dem
// adressierbaren Coverage-Nenner (n_addressable = n_total - n_skipped_mcap) warf ->
// coverage-gate honestPct blieb bei Teil-FX-Ausfall faelschlich ~100%. Eine geteilte
// reine Funktion, damit beide Schreibpfade (inkrementell + final) nicht wieder driften.
function countSkippedMcap(results) {
  return results.filter(r => r && r.status === 'skipped-mcap').length;
}

/**
 * Record a floor removal only for a ticker present before this pull or already removed by it.
 * @param {string} ticker Removed snapshot ticker.
 * @param {number} marketCapUsd Measured USD market cap.
 * @param {number} floorUsd Applied USD floor.
 * @param {string} asOf Existing pull timestamp.
 * @param {string} source Either price-only or full-pull.
 * @returns {object|null} Recorded exit, or null when this is not an existing ticker's floor exit.
 */
function recordSizeExit(ticker, marketCapUsd, floorUsd, asOf, source) {
  if (!Number.isFinite(marketCapUsd) || marketCapUsd < 0 || marketCapUsd >= floorUsd ||
      (!_sizeExitSnapshotTickers.has(ticker) && !_sizeExits.has(ticker))) return null;
  const record = buildSizeExit(ticker, marketCapUsd, floorUsd, asOf, source);
  _sizeExits.set(ticker, record);
  if (_sizeExitCheckpoint) _sizeExitCheckpoint();
  return record;
}

// B5: missing size is an observation, not evidence that a company is too small.
// Read the prior file regardless of age; never refresh its financial/price clocks.
function preserveMissingMarketCap(outputDir, stock, observedAt, source, { keepStreak = false } = {}) {
  const file = path.join(outputDir, safeSnapshotFilename(stock.ticker));
  const preserved = fs.existsSync(file);
  // Only SmallCap workers may transport a null observation without a baseline.
  // Main-store tickers never seen before remain absent; no fictitious snapshot.
  if (!preserved && process.env.MISSING_CAP_CARRIER !== '1') {
    return { ticker: stock.ticker, status: 'missing-market-cap', preserved, observedAt };
  }
  const snapshot = preserved ? JSON.parse(fs.readFileSync(file, 'utf8')) : {
    meta: {
      ticker: stock.ticker, name: stock.name || stock.ticker,
      sector: stock.sector || null, industry: stock.industry || null,
      asOf: null, fetchedAt: null, fundamentalsAsOf: null,
      fundamentalsIncomplete: true,
    },
    annual: {}, metrics: {}, timeseries: {},
  };
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new Error('Cannot preserve invalid snapshot for ' + stock.ticker);
  }
  retainStalePriceHold(snapshot, snapshot, observedAt.slice(0, 10));
  _secureHighTime(snapshot, observedAt);
  snapshot.marketCap = { value: null, source, confidence: 0, asOf: observedAt, missing: true };
  // Empty responses invalidate size but do not confirm existence. Carry that
  // distinction through cold SmallCap workers to the restored merge baseline.
  if (keepStreak) snapshot.marketCap.keepStreak = true;
  if (snapshot.meta && !keepStreak) delete snapshot.meta.notFoundStreak;
  writeFileAtomic(file, JSON.stringify(snapshot));
  return { ticker: stock.ticker, status: 'missing-market-cap', preserved, observedAt };
}

// A firm under the floor leaves no file in a SmallCap worker's output, so nothing reached the merge and
// the store kept the last value above the floor (XNET: 311.7 m USD from 15.10., measured below 300 m on
// every run since 16.10.). Carry the measured value through the shard artifact; the merge applies it to
// the baseline. A cap of 0 is no measurement (T2): no carrier, the row stays and reads as not fresh.
// The carrier names Yahoo's own quote time and how the value became USD (quote: this response's time, currency
// and raw cap; only the response itself proves its currency). Without that proof no carrier: the row keeps its
// last value and reads as not fresh, a stale or unconverted quote never takes a firm off a board.
function writeFloorExitCarrier(outputDir, stock, marketCap, floorUsd, observedAt, quote) {
  if (process.env.MISSING_CAP_CARRIER !== '1') return;
  const fx = _fxFactorFor(quote.currency);
  const carried = { ...marketCap, asOf: observedAt, belowFloor: true, floorUsd, regularMarketTime: quoteStamp(quote.time),
    usdOrigin: fx && { currency: String(quote.currency), rawValue: quote.rawValue, factor: fx.factorMajorUnit, rateSource: fx.provenance } };
  const fault = floorExitFault(carried, floorUsd);
  if (fault) { _log('WARN', `  ${stock.ticker}: floor exit without carrier, ${fault}`); return; }
  writeFileAtomic(path.join(outputDir, safeSnapshotFilename(stock.ticker)), JSON.stringify({
    meta: { ticker: stock.ticker, asOf: null, fetchedAt: null, fundamentalsAsOf: null, fundamentalsIncomplete: true },
    annual: {}, metrics: {}, timeseries: {},
    marketCap: carried,
  }));
}

// fetchedAt null marks a carrier: a full row that still holds the marker keeps its own fields.
const isFloorExitCarrier = row => !!(row.marketCap && row.marketCap.belowFloor === true && row.meta && row.meta.fetchedAt === null);

// One invalid row refuses the whole merge before the first write, with the count in the job's error line.
// What stays: a disk failure during the writes leaves earlier files written (each write is atomic per file). The
// job then fails and its store is thrown away, because the cache and artifact steps require
// steps.merge_smallcap.outcome == 'success' (pinned in tests/mcap-null-keep-snapshot.test.js).
function assertSmallcapObservations(incomingDir, outputDir) {
  const names = fs.readdirSync(incomingDir).filter(n => n.endsWith('.json') && !isMetadataSnapshot(n));
  const faults = [];
  for (const name of names) {
    try {
      const incoming = JSON.parse(fs.readFileSync(path.join(incomingDir, name), 'utf8'));
      const ticker = incoming.meta && incoming.meta.ticker;
      const nameFits = !!ticker && safeSnapshotFilename(ticker) === name;
      if (isFloorExitCarrier(incoming)) {
        const fault = nameFits ? floorExitFault(incoming.marketCap, SMALLCAP_FLOOR_USD) : 'ticker and file name differ';
        if (fault) faults.push(`Invalid floor-exit observation: ${name} (${fault})`);
      } else if (incoming.marketCap && incoming.marketCap.missing === true) {
        if (!nameFits || incoming.marketCap.value !== null || !Number.isFinite(Date.parse(incoming.marketCap.asOf))) faults.push('Invalid missing-cap observation: ' + name);
      } else continue;
      // Both observations merge into the stored row, so a broken stored row has to surface here as well.
      const target = path.join(outputDir, name);
      if (fs.existsSync(target)) JSON.parse(fs.readFileSync(target, 'utf8'));
    } catch (error) { faults.push(`Unreadable small-cap row: ${name} (${error.message})`); }
  }
  if (!faults.length) return;
  const message = `Small-cap merge refused, nothing written: ${faults.length} invalid of ${names.length} rows. ${faults.slice(0, 20).join('; ')}`;
  console.error('::error::' + message);
  throw new Error(message);
}

// A cold SmallCap worker may not have the baseline that the merge job restores.
// Apply its explicit null observation to that baseline, rather than replacing
// financials with the worker's incomplete row or silently retaining an old cap.
function mergeSmallcapSnapshots(incomingDir, outputDir) {
  fs.mkdirSync(outputDir, { recursive: true });
  assertSmallcapObservations(incomingDir, outputDir);
  let missing = 0, floorExits = 0;
  for (const name of fs.readdirSync(incomingDir).filter(n => n.endsWith('.json')).sort()) {
    if (isMetadataSnapshot(name)) continue;
    const raw = fs.readFileSync(path.join(incomingDir, name), 'utf8');
    const incoming = JSON.parse(raw);
    if (isFloorExitCarrier(incoming)) {
      const target = path.join(outputDir, name);
      // A carrier only updates an existing baseline; a firm never stored stays absent.
      if (!fs.existsSync(target)) continue;
      const stored = JSON.parse(fs.readFileSync(target, 'utf8'));
      _secureHighTime(stored, incoming.marketCap.asOf);
      stored.marketCap = incoming.marketCap;
      writeFileAtomic(target, JSON.stringify(stored));
      floorExits++;
    } else if (incoming.marketCap && incoming.marketCap.missing === true) {
      const ticker = incoming.meta && incoming.meta.ticker;
      const at = incoming.marketCap.asOf;
      const target = path.join(outputDir, name);
      if (fs.existsSync(target)) {
        preserveMissingMarketCap(outputDir, { ticker }, at, incoming.marketCap.source,
          { keepStreak: incoming.marketCap.keepStreak === true });
      } else {
        // A carrier only invalidates an existing baseline; it is not a company snapshot.
        continue;
      }
      const written = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (written.marketCap.value !== null || written.marketCap.missing !== true) {
        throw new Error('Missing-cap merge retained a value: ' + ticker);
      }
      retainStalePriceHold(written, incoming);
      writeFileAtomic(target, JSON.stringify(written));
      missing++;
    } else {
      const target = path.join(outputDir, name);
      let previous = null;
      if (fs.existsSync(target)) {
        const priorText = fs.readFileSync(target, 'utf8');
        try { previous = JSON.parse(priorText); }
        catch (error) { if (error.name !== 'SyntaxError') throw error; }
      }
      retainStalePriceHold(incoming, previous);
      writeFileAtomic(target, JSON.stringify(incoming));
    }
  }
  return { missingMarketCaps: missing, floorExits };
}

// F-NEU-01: Nicht-OTC-Snapshots ohne irgendeine belastbare Waehrungsangabe duerfen
// den Altbestand weder schreiben noch loeschen. Der outputDir-Parameter ist bewusst
// Teil dieses echten processOne-Seams: Wirkungstests pruefen damit am realen Dateipfad,
// dass der bestehende Snapshot unangetastet bleibt. OTC/Pink bleibt im vorhandenen
// F-NY-004-Konverter-/Loeschpfad.
function preserveSnapshotForMissingCurrency(canonical, stock, outputDir, results) {
  const meta = canonical && canonical.meta;
  if (!meta || meta._ccyMissingCompletely !== true) return false;
  // Review-Nachzug (b), Tag 629: duenne Yahoo-Antworten ohne brauchbaren marketCap (tote
  // Ticker; laut Manifest-Pool 3527 skipped-mcap + 1855 failed) liefen bisher in den
  // skipped-mcap-Loeschpfad (F-DQ-016). Wuerde dieser Kanal sie konservieren, bliebe der
  // Altbestand toter Namen liegen UND jeder Lauf faerbte rot. Also feuert er nur bei
  // Antworten MIT belastbarem marketCap; mcap-lose Faelle bleiben im alten Pfad.
  if (!canonical.marketCap || !Number.isFinite(canonical.marketCap.value)) return false;
  // Review-Nachzug (c), Tag 629: die OTC-Ausnahme gilt NUR, wenn die vorhandene
  // F-NY-004-Regel (_convertSnapshotToUSD) den Fall nachweislich faengt — die setzt
  // ccyAmbiguous===true voraus. Bei Leerstring-Waehrungen ('' statt null) ist
  // ccyAmbiguous false, F-NY-004 greift NICHT, und ohne diese Praezisierung bliebe
  // es fuer OTC beim stillen USD. F-NY-004 selbst bleibt unangetastet.
  if (meta.ccyAmbiguous === true && /otc|pnk|pink/i.test(meta.exchangeName || '')) return false;
  const snapshotPath = path.join(outputDir, safeSnapshotFilename(stock.ticker));
  const existedBeforeSkip = fs.existsSync(snapshotPath);
  results.push({ ticker: stock.ticker, status: 'ccy-missing-completely', preserved: existedBeforeSkip });
  return true;
}

// Tag 226a-2: detect snapshots that pre-date Tag 211l (annualSGA /
// annualDepreciation / currentAssets / currentLiabilities / totalLiabilities)
// or Tag 219 (annualShares). The price-only fast-path keeps a snapshot
// young (<7d) indefinitely by refreshing meta.asOf without touching the
// annual.* block — so a stock pulled before these tags would NEVER pick
// them up unless we force a full pull on schema detection.
//
// Cost: one ~50KB JSON.parse per ticker (only on the snapshots that pass
// the age gate, so ~3500 reads). Probe Tag 225d showed 0/100 random
// snapshots had Tag 211l fields → roughly 98% of the universe will trip
// this once, then settle into normal price-only cadence on subsequent runs.
//
// Constraint: must NOT bump FTS_CACHE_VERSION (per pull-yahoo invariants
// — many fundamentals caches are <28d old and rebuilding them all would
// multiply this run's Yahoo load). Instead: snapshot-level schema gate
// here forces the full-pull code path, which then sees the stale FTS
// cache lacks ftsAnnualSGA and falls through to a fresh FTS fetch via
// the existing `cached._cacheVersion !== FTS_CACHE_VERSION` branch (the
// cache file's _cacheVersion is `undefined` for pre-Tag-211l caches, so
// that branch already handles the FTS-cache side correctly).
// audit F-A-2026-06-21: accepts an already-parsed snapshot object instead of
// re-reading+re-parsing the file. The schema-stale and currency-stale probes
// plus _priceOnlyUpdate previously each did a full readFileSync+JSON.parse —
// 3× parse per fast-path ticker on the ~80%-hit price-only path. Single parse
// is now shared across all three (see processOne). Failure mode prevented:
// wasteful triple-parse CPU/IO blowup on the hottest code path.
//
// T181 (Inbox, gemessen 2026-08-30): stand als block-lokale Funktion INNERHALB von
// pullAll und war damit von aussen nicht aufrufbar. Auf Modul-Ebene gehoben und
// exportiert — identischer Rumpf bis auf die unten belegte Klausel —, damit
// tests/t181-schema-melder-inhalts-wache.test.js die ECHTE Regel misst statt sie
// nachzubauen (Fehler F1334, gleiche Begruendung wie beim _nonNullCount-Hub in T142).
// Die Funktion ist rein: sie liest ausschliesslich ihr Argument, nie eine
// pullAll-Closure-Variable — deshalb ist das Heben verhaltensneutral.
function _existingSnapshotMissingTag211lFields(s) {
  try {
    if (!s) return false;
    const A = s && s.annual;
    if (!A) return false;
    // If the snapshot has no annualRev at all, it's a price-only seed
    // (no fundamentals yet). Don't force full-pull just to add Tag 211l
    // fields — the full-pull path will eventually run via normal age
    // expiry. We only care about snapshots that DO have annual data but
    // are missing the newer fields.
    const hasRev = Array.isArray(A.annualRev) && A.annualRev.length > 0;
    if (!hasRev) return false;
    const bal = A.annualBalance;
    // Bug 13 (audit 2026-07-03): key-PRESENCE, not finite-value. Banks/insurers
    // (mapFTSToBalance writes currentAssets:null) and placeholder balance rows
    // structurally never carry a finite currentAssets → hasCA stayed false after
    // EVERY full pull → the schema-stale probe re-fired each run → permanent
    // full-pull loop (budget drain, bypasses FUNDAMENTALS_REFRESH_BUDGET). Once a
    // post-Tag-211l full pull has written the row, the currentAssets KEY exists
    // (even if its value is null), which is the true "schema is current" signal.
    // T182 (gemessen 2026-08-30, agent-reports/t182-schleifen-messung-2026-08-30.md):
    // hier stand `bal[0] && ('currentAssets' in bal[0])` — ein POSITIONALER Zugriff. Eine
    // erste Bilanzzeile `null` ist falsy, also blieb hasCA false, obwohl weiter hinten eine
    // Zeile mit dem Schluessel stand: der Snapshot HAT einen Voll-Abruf nach Tag 211l
    // gesehen, der Melder sah es nur nicht. Ergebnis waren 149 dauerhafte Voll-Abruf-
    // Schleifen am FUNDAMENTALS_REFRESH_BUDGET vorbei — dieselbe Bug-13-Klasse wie oben,
    // eine Ebene tiefer. Gemessen ueber alle 15.046 Snapshots: 131 der 149 tragen weiter
    // hinten eine Zeile mit dem Schluessel (87,9 %), 18 haben ueberhaupt keine Bilanzzeile.
    // Die 18 bleiben absichtlich stale: fuer sie ist "Schema nicht nachweisbar aktuell"
    // die WAHRE Aussage. Ob sie je heilen koennen, ist eine eigene Frage (Abruf-Diaet) und
    // wird hier NICHT mitentschieden.
    // Der Fall "Zeile ist ein Objekt ohne den Schluessel, spaetere Zeile hat ihn" kommt am
    // Live-Bestand 0-mal vor — die Regel deckt ihn trotzdem ab, weil sie nach Inhalt sucht.
    const hasCA = Array.isArray(bal)
      && bal.some((zeile) => zeile && typeof zeile === 'object' && ('currentAssets' in zeile));
    // T181: die Klausel lautete `return !(hasSGA || hasDepr) || !hasCA;` mit
    //     hasSGA  = Array.isArray(A.annualSGA)          && A.annualSGA.length > 0
    //     hasDepr = Array.isArray(A.annualDepreciation) && A.annualDepreciation.length > 0
    // Diese ODER-Haelfte ist am Live-Bestand TOT und wurde deshalb entfernt, nicht
    // nur repariert. Gemessen ueber alle 15.028 Snapshots im Tor (Bestand 2026-08-29,
    // unveraendert am 30.08. nachgemessen):
    //     Melder gesamt  = 149 Snapshots
    //     !hasCA allein  = 149 Snapshots
    // und zwar MENGENGLEICH, nicht bloss zahlengleich (Differenz in beide Richtungen 0).
    // `!(hasSGA||hasDepr)` trifft heute 16 Namen, davon 16 bereits ueber !hasCA — der
    // eigene Beitrag der Klausel ist EXAKT 0. Grund: Tag 211l hat die Bilanz-Schluessel
    // und SGA/Depreciation GEMEINSAM ausgerollt (s. Kopf dieses Blocks), die Bilanz-
    // Haelfte deckt dieselbe Menge also vollstaendig ab. Ein Vor-Tag-211l-Ueberlebender
    // waere die Kipp-Bedingung — gesucht, 0 von 15.028 gefunden.
    //
    // WARUM ENTFERNEN STATT MITWACHEN: die Klausel misst die LAENGE von annualSGA /
    // annualDepreciation. Sobald die drei Schreibstellen weiter unten (Z. 3550-3554)
    // auf INHALT umgestellt sind, faellt der Schluessel bei durchgehenden Null-Reihen
    // weg — und eine tote Klausel wuerde daraus 51 Namen machen, die BEI JEDEM LAUF
    // voll abrufen (der Voll-Abruf schreibt canonical neu, die Wache unterdrueckt das
    // Feld erneut, der Melder feuert wieder). Genau das Bug-13-Muster von oben, ein
    // drittes Mal. Zuerst-Melder-dann-Wache haelt den Netto-Effekt bei +0; gemessen:
    // 149 vorher, 149 nachher, 0 hinzu, 0 weg. Andersherum waeren es +51 gewesen.
    return !hasCA;
  } catch (e) {
    // Review-Fund 30.08. (HOCH, vorbestehend): hier stand ein zaehler- und logloses
    // `return false`. `false` heisst "Schema ist aktuell" - eine geworfene Ausnahme wurde
    // damit zur Entwarnung, und der Snapshot nie wieder geprueft. Jede Schwester-Sonde
    // dieser Datei zaehlt und meldet ihre verschluckten Fehler (s. _corruptYoungSnapshots);
    // hier fehlte das Gegenstueck. Das VERHALTEN bleibt (fail-open ist hier richtig: eine
    // kaputte Sonde darf nicht 16.000 Voll-Abrufe ausloesen), aber es ist nicht mehr still.
    _schemaProbeErrors++;
    _log('WARN', `schema-stale probe threw (-> als "Schema aktuell" gewertet): ${e && e.message}`);
    return false;
  }
}

async function pullAll(watchlist, outputDir, rateLimitMs) {
  const q4Start = { ...yahooQ4.runtimeCounters };
  const q4Counts = () => Object.fromEntries(Object.entries(yahooQ4.runtimeCounters).map(([k, n]) => [k, n - q4Start[k]]));
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
  // audit/fix F3-budget (2026-06-25): reset the per-run time-based fundamentals-stale
  // counters so the budget is fresh each pullAll invocation.
  _fundamentalsRefreshUsed = 0;
  _fundamentalsRefreshDeferred = 0;
  // TASK 0.11: reset the silent-error counters so each pullAll reports its own tally.
  _lampErrors = 0;
  // Sweep 24.10.: _manifestSubsetTag and _manifestSchutzUmgangen are NOT reset here. main()
  // decides them before calling pullAll; the reset that stood here (JS-Review 19.09.) wiped
  // the subset tag on every run, so both manifest writes went to _manifest.json. Direct
  // pullAll callers (tests) never set them, so nothing leaks between runs.
  _sizeExits.clear();
  _sizeExitCheckpoint = null;
  _sizeExitSnapshotTickers = new Set(watchlist.stocks.filter(stock =>
    fs.existsSync(path.join(outputDir, safeSnapshotFilename(stock.ticker))) ||
    fs.existsSync(path.join(outputDir, `${stock.ticker.replace(/[^A-Z0-9.-]/gi, '_')}.json`)))
    .map(stock => stock.ticker));
  // Run + attempt prevents cached reports from earlier pulls posing as today's exits.
  const sizeExitTag = sizeExitRunTag(process.env) || 'local-' + new Date().toISOString().replace(/\D/g, '');
  const sizeExitPath = path.join(outputDir, `_manifest-size-exits.shard-${watchlist._pullShard ? watchlist._pullShard.index : 'unsharded'}.run-${sizeExitTag}.json`);
  const prunedSizeExitReports = pruneSizeExitReports(outputDir, sizeExitPath, { warn: message => _log('WARN', message) });
  _log('INFO', `[size-exits] Pruned ${prunedSizeExitReports.length} stale shard reports: ${prunedSizeExitReports.join(', ')}`);
  _needsFullPullThrew = 0;
  _corruptYoungSnapshots = 0;
  _schemaProbeErrors = 0;
  _schemaStaleCount = 0;
  _ftsCacheParseErrors = 0;
  _sharesAverageCarriedTickers = new Set();
  _sharesBalanceFallbackTickers = new Set();
  _sharesCarryBlockedTickers = new Set();
  _revenueOutage = _newRevenueOutage();
  _revenueOutageRun = null;
  _manifestCheckpointErrors = 0;
  _symbolsNormalized = 0;
  _unparseableTimeAnchors = 0;
  _unparseableTimeAnchorsDue = 0;
  _selYoungEnough = 0;
  _selYoungAndStale = 0;
  _selNotYoungButStale = 0;
  _selNotYoungUnknown = 0;
  _ftsPartialTickers = 0;
  _ftsFailedSeries = 0;
  _ftsAllEmptyTickers = 0;
  // FN-2: der Null-GP-Zaehler ist eine LAUF-Groesse — die Grundlinie 13,4 % ist je Vintage
  // gemessen, ein Sprung nur gegen den Vorlauf lesbar. Ohne Reset addierte ein zweiter
  // pullAll im selben Prozess (Tests, Shards) zwei Laeufe zu einem Scheinausschlag.
  _gpZeroCodingRows = 0;
  _gpDerivedRows = 0; _gpDerivedRejected = 0; _gpDerivedSkipped = 0;   // A'
  _balanceSchemaWins = 0;   // T200
  _ftsLeadingEmptyDropped = 0;   // 06.09.
  _gpZeroCodingBySuffix = Object.create(null);
  _gpZeroCodingBySector = Object.create(null);
  // TASK 0.9 (Pull-Diät): load the earnings calendar ONCE, in scope for
  // processOne and the staleness sort. Format { ticker: { date, pulledAt } }.
  // READ ONLY — never written here. A failure remains non-fatal, but must be visible.
  let _earningsCalendar = {};
  try {
    _earningsCalendar = JSON.parse(fs.readFileSync(path.join(__dirname, 'earnings-calendar.json'), 'utf8')) || {};
  } catch (e) {
    // Nachzug Tag 622 (Review-Fund HOCH): rohes console.warn, KEIN _log — GitHub
    // erkennt Workflow-Commands nur am Zeilenanfang, und _log stellt '[ts] [WARN] '
    // davor. Stil wie in pull-earnings-dates.js.
    console.warn(`::warning::earnings-calendar.json nicht geladen (${e.message}) — earnings-forced fulls deaktiviert fuer diesen Lauf`);
  }
  const _today = new Date();
  const reload = require('./lib/stale-quarter-reload.js');
  let reloadConfig = {}, rankState = { ranks: {} }, allocation = 'disabled';
  let reloadPlan = { cap: 0, candidates: [], selected: [], observations: new Map(), readErrors: 0, unknownClock: 0, noQuarter: 0 };
  try {
    reloadConfig = reload.validateConfig(JSON.parse(fs.readFileSync(path.join(__dirname, 'configs', 'stale-quarter-reload.json'), 'utf8')));
    const mode = process.env.STALE_QUARTER_RELOAD;
    if (mode !== '0') {
      const rankPath = path.join(__dirname, 'outputs', 'stale-quarter-ranks.json');
      try { rankState = JSON.parse(fs.readFileSync(rankPath, 'utf8')); }
      catch (e) { console.warn('::warning::stale-quarter ordering unavailable: ' + e.message + '; using empty ranks'); }
    }
    const selectionPath = path.join(__dirname, 'outputs', 'stale-quarter-selection.json');
    const selection = mode !== '0' && fs.existsSync(selectionPath) ? JSON.parse(fs.readFileSync(selectionPath, 'utf8')) : null;
    if (!selection && mode === 'planned') throw new Error('Missing stale-quarter global selection');
    allocation = selection ? 'global-rank-order' : mode === 'local' ? 'local-shard-quota' : 'disabled';
    const measured = reload.planReload(watchlist.stocks, { snapshotDir: outputDir,
      cacheDir: path.join(__dirname, 'fundamentals-cache'), ranks: rankState?.ranks || {}, calendar: _earningsCalendar,
      now: +_today, runDate: process.env.RUN_DATE_UTC || undefined, config: reloadConfig, shard: watchlist._pullShard, selection, io: fs });
    if (measured.readErrors) console.warn('::warning::stale-quarter unreadable inputs: ' + measured.readErrors + '; ordinary pulls remain enabled');
    // Keep clock observations for ordinary full pulls, but only an explicit plan/opt-in may force reloads.
    reloadPlan = allocation === 'disabled' ? { ...measured, cap: 0, candidates: [], selected: [] } : measured;
  } catch (e) {
    allocation = 'plan-failed';
    console.warn('::warning::stale-quarter plan failed: ' + e.message + '; continuing with ordinary pull logic');
  }
  const reloadSelected = new Map(reloadPlan.selected.map((row, i) => [row.ticker, { ...row, order: i }]));
  const reloadStats = { eligible: reloadPlan.candidates.length, selected: reloadSelected.size, pulled: 0, newer: 0,
    still_old_yahoo: 0, skipped_cap: reloadPlan.candidates.length - reloadSelected.size, fetch_failed: 0, reload_failed: 0,
    legacy_clock: reloadPlan.selected.filter(r => r.clock.source === 'legacy-full-proxy').length,
    unknown_clock: reloadPlan.unknownClock, no_quarter: reloadPlan.noQuarter };
  const reloadCounters = () => Object.fromEntries(Object.entries(reloadStats).map(([k, v]) => ['n_stale_quarter_' + k, v]));
  const reloadMeta = { reason: reload.REASON, ...reloadConfig, shardCap: reloadPlan.cap,
    allocation,
    rankGeneratedAt: rankState?.generated_at || null, readErrors: reloadPlan.readErrors,
    newerMeaning: 'newer reported quarter (annual-only rows: fiscal year, incl. undated -> dated and young) persisted', legacyClock: 'fundamentalsAsOf/fetchedAt proxy until first measured FTS success' };
  _log('INFO', `${reload.REASON}: selected=${reloadStats.selected}, eligible=${reloadStats.eligible}, skipped-cap=${reloadStats.skipped_cap}, shard-cap=${reloadPlan.cap}, run-cap=${reloadConfig.maxPerRun}, legacy-clock=${reloadStats.legacy_clock}, unknown-clock=${reloadStats.unknown_clock}, read-errors=${reloadPlan.readErrors}`);
  const results = [];
  // Persist each removal: timed-out shards still upload their surviving snapshots.
  // The frozen manifest contract pins the missing-cap counter on every _manifest report.
  // complete stays false until finishPull marks an exit-0 pull (P155 b: merge's sizeExitsKnown).
  _sizeExitCheckpoint = (complete = false) => writeFileAtomic(sizeExitPath, JSON.stringify({
    n_missing_mcap: results.filter(r => r && r.status === 'missing-market-cap').length,
    sizeExits: mergeSizeExits([[..._sizeExits.values()]]),
    complete,
  }));
  const failures = [];
  let n_full_period_regression_blocked = 0;
  const _fullPeriodRegressions = [];
  const manualPeriodRegressionWarnings = new Set();
  // Firms held by the reporting-currency hand table, from the kept or newly written state: a failed retry stays in the count.
  // scripts/ccy-alarm-gate.js reports them with exit 0; a hold never stops the boards.
  const reportingCcyHeld = new Map();
  const reportingCcyCounters = () => heldCounters([...reportingCcyHeld]
    .filter(([ticker]) => fs.existsSync(path.join(outputDir, safeSnapshotFilename(ticker))))
    .map(([ticker, meta]) => holdRow(ticker, meta, new Date().toISOString().slice(0, 10))));
  const fullPeriodReasonDe = 'Die neue Yahoo-Antwort enthält ein älteres Berichtsquartal oder Geschäftsjahr als gespeichert. Die bisherigen Fundamentaldaten bleiben erhalten, nur Kurs und Börsenwert wurden aktualisiert.';
  const fullShownReasonDe = 'Die neue Yahoo-Antwort würde den gezeigten Umsatzwachstums-Zeitraum auf einen älteren Zeitraum zurücksetzen oder das Wachstum verlieren, weil die Vorjahresquartale fehlen. Die bisherigen Fundamentaldaten bleiben erhalten, nur Kurs und Börsenwert wurden aktualisiert.';
  const revenueGuardReasonDe = 'Yahoo liefert seit dem 08.12.2026 keinen Gesamtumsatz (totalRevenue); mit der neuen Antwort hätten sich gespeicherte Umsätze geändert. Die bisherigen Fundamentaldaten bleiben erhalten, nur Kurs und Börsenwert wurden aktualisiert.';
  // audit fix BH-043: (re)arm the shared per-request spacing gate for this run.
  //
  // Tag 436 (Dosis-Korrektur zu BH-043): BH-043 hat die GLIEDERUNG richtig gestellt
  // (jeder yf.*-Request wird einzeln getaktet statt nur der erste je Ticker), dabei
  // aber die BEDEUTUNG von --rate-limit still verschoben: der Wert war historisch das
  // Budget PRO TICKER, wurde danach aber als Budget PRO REQUEST verarbeitet — ohne dass
  // ein Aufrufer seinen Wert anpasste. Da der Gate global serialisiert, sank der
  // effektive Durchsatz um den Faktor YF_REQUESTS_PER_TICKER: bei --rate-limit 2000
  // von ~3 Req/s auf 0,5 Req/s. Folge (gemessen): ~1,93 s -> ~18,2 s je Ticker, alle 17
  // Shards liefen ab dem 21.07. in ihren 165-Minuten-Timeout und meldeten wegen
  // continue-on-error trotzdem "success"; frische Fundamentaldaten fielen von 224 (18.07.)
  // auf 0, und der veroeffentlichte Board stand ab da auf dem Stand vom 18.07. fest.
  //
  // KEIN Revert von BH-043: das Glaetten der Bursts ist richtig und schuetzt gegen genau
  // die Cloudflare-Drosselung, die Tag 430 zum 87-%-Fehlschlag fuehrte. Stattdessen wird
  // das Ticker-Budget auf die Requests eines Tickers verteilt. Ergebnis: dieselbe mittlere
  // Anfragerate wie vor BH-043 (die monatelang gruen lief), aber gleichmaessig verteilt
  // statt in Buendeln — strikt besser als beide Vorzustaende.
  _yfGateSleepMs = rateLimitMs / YF_REQUESTS_PER_TICKER;
  _yfGateNextSlotAt = 0;
  // Tag-80: Parallel pulls in batches of CONCURRENCY
  // audit fix BH-048: validate like args.rateLimit (parseArgs) — but fail-FAST rather
  // than silently falling back to a default. An invalid value here (0/negative/NaN)
  // made runWorkerPool spawn zero workers → empty results → n_ok=0, n_failed=0 →
  // failRatio=0 → exit 0, i.e. a no-op run that reports success while touching nothing.
  const CONCURRENCY = parseInt(process.env.PULL_CONCURRENCY || '10', 10);
  if (!(Number.isFinite(CONCURRENCY) && CONCURRENCY > 0)) {
    _log('ERROR', `Invalid PULL_CONCURRENCY="${process.env.PULL_CONCURRENCY}" (must be a positive integer) — aborting instead of a silent no-op run`);
    process.exit(1);
  }
  _log('INFO', `Parallel pulls: ${CONCURRENCY} concurrent. Total: ${watchlist.stocks.length} stocks.`);
  // Tag 164: sort by staleness — oldest snapshots pulled first so timeouts
  // always refresh the most-stale data. Guarantees full universe coverage over ~3 days.
  watchlist.stocks = sortByStaleness(watchlist.stocks, outputDir, _earningsCalendar, _today);
  // Keep selected board priorities ahead of the ordinary age queue, within this shard.
  watchlist.stocks.sort((a, b) => (reloadSelected.get(a.ticker)?.order ?? Infinity) - (reloadSelected.get(b.ticker)?.order ?? Infinity));
  watchlist.stocks = prioritizeRestoredMissingSnapshots(watchlist.stocks, outputDir, _today);
  _log('INFO', `Sorted ${watchlist.stocks.length} stocks by staleness (oldest first)`);
  // Tag 154: exponential-backoff retry for rate-limit errors.
  // Yahoo 429s are transient — one retry after 10–30s usually succeeds.
  // Max 3 attempts: initial + 2 retries with 10s / 25s sleep.
  // Tag 163: reduced timeouts (30s→12s) and delays (10s/25s→5s/12s) to unblock
  // the worker pool faster — stalled tickers no longer hold up other workers.
  //
  // Tag 215f: extended retry budget to 15s/45s/90s (4 attempts total).
  // Run #107 produced 7,210 rate-limit failures even with retry — Yahoo's
  // Cloudflare Edge throttle needs LONGER backoff than Tag 163's 5s/12s
  // (CDN Retry-After is typically 30-60s). Combined with PULL_CONCURRENCY 8
  // (down from 20) this should drop the rate-limit fail rate dramatically.
  async function quoteSummaryWithRetry(symbol, label) {
    const DELAYS = [15000, 45000, 90000];
    let lastErr;
    for (let attempt = 0; attempt <= DELAYS.length; attempt++) {
      try {
        // audit fix BH-043: acquire the shared spacing slot before EACH attempt
        // (including retries) — this is the request the gate is meant to space.
        await acquireYfSlot();
        // F-PY-102: pass the abort signal through moduleOptions.fetchOptions so a
        // timeout cancels the fetch and frees the yahoo-finance2 queue slot.
        return await _withAbortTimeout(
          (signal) => yf.quoteSummary(symbol, { modules: MODULES }, { fetchOptions: { signal } }),
          12000, label);
      } catch (e) {
        // Task 0.13 (Tag 288): falsch-negativer Validator-Reject (Fehler nur in
        // Enrichment-Modulen, Pflichtfelder intakt) → Payload retten statt failen.
        const salvaged = salvageValidationReject(e);
        if (salvaged) {
          _log('INFO', `  ${label} [schema-salvage]: Validator-Fehler nur in ${salvaged.salvagedModules.join('+')} — Payload gerettet`);
          return salvaged.result;
        }
        lastErr = e;
        const msg = String(e.message || '');
        const isRateLimit = /429|too many request|rate.?limit/i.test(msg);
        // F-DP-048 (Tag 182): previously only `timeout` literal matched. yahoo-finance2
        // raises TimeoutError with message "Operation timed out" — the regex missed
        // it and the request was not retried. Match name + common variants.
        const isTimeout =
          (e.name === 'TimeoutError') ||
          (e.constructor && /timeout/i.test(e.constructor.name || '')) ||
          /timeout|timed out|ETIMEDOUT|ESOCKETTIMEDOUT|EAI_AGAIN/i.test(msg);
        if ((isRateLimit || isTimeout) && attempt < DELAYS.length) {
          const delay = DELAYS[attempt];
          _log('WARN', `  ${label} rate-limited (attempt ${attempt + 1}) — retrying in ${delay / 1000}s`);
          await _sleep(delay);
        } else {
          throw e;
        }
      }
    }
    throw lastErr;
  }

  // Tag 155: incremental manifest write — flushes _manifest.json after every ~100 tickers
  // so a mid-run SIGKILL (GitHub Actions 165-min step timeout) leaves an accurate manifest
  // on disk reflecting snapshots actually written. Without this the downstream Verify Pull
  // Coverage gate sees n_ok=0/n_total=0 even though hundreds of snapshot files exist.
  // F-DP-012: boolean mutex prevents concurrent workers from racing this write.
  let _manifestWriting = false;
  let _manifestPending = false;
  // F-DP-039 (Tag 182): previously a concurrent call while mutex was set
  // returned silently, losing the second flush. Boundary writes (every 100
  // tickers) could be missed entirely. Now: if mutex set, mark pending and
  // re-trigger a single follow-up write when the current one finishes.
  function writeManifestIncremental() {
    if (_manifestWriting) { _manifestPending = true; return; }
    _manifestWriting = true;
    try {
      // F-DP-047 (Tag 192): n_ok previously equaled results.length, but results
      // includes 'skipped-mcap' entries where the snapshot was explicitly
      // deleted (line ~1036). That inflated n_ok and let Verify Pull Coverage
      // pass when actual on-disk snapshot count was much lower. Now: count
      // only entries whose status reflects a real snapshot write.
      const okResults = results.filter(r =>
        r && (r.status === 'ok' || r.status === 'price-only' || r.status === 'reload-retained'));
      const skippedMcap = countSkippedMcap(results);
      // TASK 0.9 (Pull-Diät): split full vs price-only so the diet's effect is
      // readable even on a TIMED-OUT run — the incremental manifest is flushed to
      // disk every ~100 tickers, so these survive a mid-flight SIGKILL. n_full is
      // the expensive full-pull count (the bottleneck the budget caps).
      const nFull = okResults.filter(r => r.status === 'ok').length;
      const nPriceOnly = okResults.filter(r => r.status === 'price-only').length;
      const slim = {
        pulled_at: new Date().toISOString(),
        watchlist_version: watchlist._meta && watchlist._meta.version,
        n_total: watchlist.stocks.length,
        n_ok: okResults.length,
        n_full: nFull,
        n_priceonly: nPriceOnly, n_retained: okResults.filter(r => r.status === 'reload-retained').length,
        ..._selectorCounters(),
        ...reloadCounters(),
        n_full_period_regression_blocked,
        _fullPeriodRegressions: _fullPeriodRegressions.slice().sort((a, b) => a.ticker.localeCompare(b.ticker)),
        ...reportingCcyCounters(),
        _staleQuarterReload: reloadMeta,
        n_skipped_mcap: skippedMcap,
        n_missing_mcap: results.filter(r => r && r.status === 'missing-market-cap').length,
        n_ccy_missing_completely: results.filter(r => r && r.status === 'ccy-missing-completely').length,
        // Tag 464: vor dem Abruf aus DIESER Scheibe entfernt (Small-Cap-Eigentumsgrenze).
        // n_total oben ist bereits ohne sie; der Merge braucht die Zahl, weil er n_total
        // durch das volle Universum ersetzt.
        n_skipped_owned: (watchlist._skippedOwned || 0),
        n_failed: failures.length,
        yahooQ4HandTable: q4Counts(),
        _silentErrors: { lamp: _lampErrors, needsFullPull: _needsFullPullThrew, corruptYoung: _corruptYoungSnapshots, ftsCacheParse: _ftsCacheParseErrors, snapshotDelete: _snapshotDeleteErrors, manifestCheckpoint: _manifestCheckpointErrors, symbolsNormalized: _symbolsNormalized, sharesAverageCarried: _sharesAverageCarriedTickers.size, sharesBalanceFallback: _sharesBalanceFallbackTickers.size, sharesCarryBlocked: _sharesCarryBlockedTickers.size, ..._revenueOutageCounters() },
        partial: true
      };
      const mPath = _slimManifestPath(outputDir);   // same rule as the final write
      writeFileAtomic(mPath, JSON.stringify(slim));
    } catch (e) {
      _manifestCheckpointErrors++;
      _log('WARN', `Incremental manifest write failed: ${e.message}`);
    } finally {
      _manifestWriting = false;
      if (_manifestPending) {
        _manifestPending = false;
        // Don't recurse synchronously — defer one tick so we don't burn CPU on a tight ticker loop.
        setImmediate(writeManifestIncremental);
      }
    }
  }

  // Tag 166: read existing snapshot's asOf to decide price-only vs full pull
  function _getExistingSnapshotAge(ticker) {
    // T325: liest ueber readFileHead, damit der Handle auch bei einem werfenden readSync
    // geschlossen wird (OneDrive-Platzhalter). Leseweite 500 Byte wie seit Tag 166 —
    // `asOf` steht im meta-Kopf, die Weite ist hier NICHT die Aenderung.
    const head = readFileHead(path.join(outputDir, safeSnapshotFilename(ticker)), 500);
    if (head == null) return null;
    const m = head.match(/"asOf"\s*:\s*"([^"]+)"/);
    if (!m) return null;
    const ms = new Date(m[1]).getTime();
    if (!Number.isFinite(ms)) return null;
    return Date.now() - ms;
  }

  // Durchsatz-Diagnose: der SEPARATE Voll-Abruf-Stempel eines vorhandenen Snapshots. Die Arbeit
  // steckt in der modulweiten, testbaren Funktion; hier wird nur der Pfad gebildet.
  function _snapshotFundamentalsAsOfAge(ticker) {
    return fundamentalsAsOfAgeFromFile(path.join(outputDir, safeSnapshotFilename(ticker)));
  }

  // Tag 226a-2 Schema-Melder: steht seit T181 auf Modul-Ebene (s. oben, direkt vor
  // pullAll) — dieselbe Funktion, damit der Waechter sie AUFRUFEN kann statt sie
  // nachzubauen (Fehler F1334). Aufgerufen wird sie unveraendert an Z. 3063.

  // Tag 230a: catch pre-Tag-219c snapshots that carry a non-USD `reportingCurrency`
  // but were written before `_convertSnapshotToUSD` existed (or before it ran on
  // them). The defect (Tag 226c-4): 1,640 intl snapshots have `marketCap` in USD
  // (Yahoo already returned USD-converted quote fields) but `revenueTTM`,
  // `annual.*`, and `annualBalance` still in local reporting currency — every
  // ratio (fcf-yield, ev/ebitda, ROIC, …) is silently wrong.
  //
  // Detection: a normalized snapshot must satisfy ONE of
  //   (a) meta.reportingCurrency === 'USD'                (US-domiciled, no FX)
  //   (b) meta.fxConverted === true                       (Tag 134+ marker)
  //   (c) meta.reportingCurrencyOriginal is set AND       (older Tag 134/148
  //       meta.fxRateApplied is a finite number            converted snapshot)
  // If NONE of the three hold AND the snapshot has any annual data, it's a
  // mixed-currency envelope and must be re-pulled so `_convertSnapshotToUSD`
  // runs on the fresh canonical. Price-only-seed snapshots (no annualRev)
  // are skipped — they'll get fundamentals + FX on their first full pull.
  //
  // Safe: snapshots that legitimately failed FX (meta.fxConversionFailed=true)
  // are NOT re-flagged here — they already carry the failure marker and
  // would just fail again. The full-pull path's existing fxConversionFailed
  // skip filters them out cleanly.
  // audit F-A-2026-06-21: accepts an already-parsed snapshot object (see the
  // schema probe twin above) — shares the single parse done in processOne
  // instead of a second readFileSync+JSON.parse. Failure mode prevented:
  // redundant parse on the fast-path ticker.
  function _existingSnapshotMissingCurrencyNormalization(s) {
    try {
      if (!s) return false;
      const m = s && s.meta;
      if (!m) return false;
      // Price-only seeds (no annualRev) carry no FX-denominated series yet —
      // leave them alone; the next full pull will normalize.
      const A = s.annual;
      const hasRev = A && Array.isArray(A.annualRev) && A.annualRev.length > 0;
      if (!hasRev) return false;
      // Statement-currency hand table: a row converted before the row existed -> re-pull once.
      if (statementRowPending(s, STATEMENT_CCY_TABLE)) return true;
      // Reporting-currency hand table: a row stored under another currency -> re-pull once; a held packet -> every run.
      if (reportingRowPending(s, REPORTING_CCY_TABLE)) return true;
      // (a) USD reporter: no FX to apply.
      if (m.reportingCurrency === 'USD') return false;
      // (b) explicit Tag 134+ converted marker.
      if (m.fxConverted === true) return false;
      // (c) older converted snapshot: original ccy preserved AND finite rate applied.
      if (m.reportingCurrencyOriginal
          && typeof m.fxRateApplied === 'number'
          && Number.isFinite(m.fxRateApplied)) return false;
      // (d) prior FX failure — don't loop on it.
      if (m.fxConversionFailed === true) return false;
      // Otherwise the snapshot's annual.* + revenueTTM are in local ccy while
      // marketCap is USD → mixed envelope, force full pull.
      return true;
    } catch { return false; }
  }

  // Cheap pre-check: the exact reader applies hand tables and records runtime diagnostics.
  function _rawQuarterEnd(snapshot, now) {
    const ts = snapshot?.timeseries || {};
    let latest = null;
    for (const [values, ends] of [['revenueQ', 'revenueQEnds'], ['grossProfitQ', 'grossProfitQEnds'],
      ['opIncQ', 'opIncQEnds'], ['netIncomeQ', 'revenueQEnds']]) {
      if (!Array.isArray(ts[values]) || !Array.isArray(ts[ends])) continue;
      ts[ends].forEach((end, i) => {
        if (typeof end !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return;
        const t = Date.parse(end), raw = ts[values][i], value = raw && typeof raw === 'object' ? raw.value : raw;
        if (Number.isFinite(t) && t <= now && new Date(t).toISOString().slice(0, 10) === end && Number.isFinite(value)) {
          if (!latest || end > latest) latest = end;
        }
      });
    }
    return latest;
  }

  // Ordinary full pulls count only real, positive annual revenue, not vendor padding (T2).
  function _rawAnnualEnd(snapshot, now) {
    const annual = snapshot?.annual || {};
    let latest = null;
    (Array.isArray(annual.annualRevEnds) ? annual.annualRevEnds : []).forEach((end, i) => {
      if (typeof end !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return;
      const t = Date.parse(end), raw = annual.annualRev?.[i], value = raw && typeof raw === 'object' ? raw.value : raw;
      if (Number.isFinite(t) && t <= now && new Date(t).toISOString().slice(0, 10) === end && Number.isFinite(value) && value > 0) {
        if (!latest || end > latest) latest = end;
      }
    });
    return latest;
  }

  // Tag 166: lightweight price-only update — preserves fundamentals from previous snapshot
  // audit F-A-2026-06-21: accepts an optional pre-parsed snapshot (preParsed) so
  // the fast-path doesn't parse the file a THIRD time after the schema/currency
  // probes already parsed it. Falls back to read+parse when called without one
  // (preserves the original contract for any other caller). Failure mode
  // prevented: triple JSON.parse per fast-path ticker.
  async function _priceOnlyUpdate(stock, outputDir, preParsed, suppliedQuote) {
    const fp = path.join(outputDir, safeSnapshotFilename(stock.ticker));
    let existing = preParsed;
    if (existing == null) {
      if (!fs.existsSync(fp)) throw new Error('no existing snapshot to update');
      existing = JSON.parse(fs.readFileSync(fp, 'utf8'));
    }
    const previousQuote = { marketCap: { ...existing.marketCap }, meta: { stalePriceHold: existing.meta?.stalePriceHold } };
    const q = suppliedQuote ?? _receiveAnswer(await _gatedQuote(stock.yahoo_symbol, stock.ticker + '/quote-only'), new Date().toISOString()); // BH-043 gate + F-PY-102 abortable
    if (!Number.isFinite(q && q.marketCap)) {
      throw new Error('price-only refused: quote without finite marketCap - full pull decides');
    }
    if (suppliedQuote) {
      if (!Number.isFinite(q.regularMarketPrice) || q.regularMarketPrice <= 0 || typeof q.currency !== 'string' || !q.currency.trim()) {
        throw new Error('price-only refused: supplied summary without a usable price or trading currency');
      }
      // Copy-on-write: even a late validation failure must leave the retained input pristine.
      existing = JSON.parse(JSON.stringify(existing));
    }
    // P0-Haertung 2 (F-CGPT-003): frueher nur `if (!q)`. Eine wahrheitswerte, aber
    // leere Quote ({currency:'USD'}) aktualisierte nichts, schrieb den Snapshot
    // trotzdem neu (_pullMode/_quality) und meldete Status 'price-only' = Erfolg.
    // Ohne Preis UND ohne Marktkapitalisierung gibt es nichts zu buchen: Ausfall,
    // Alt-Snapshot bleibt unberuehrt stehen.
    if (!_quoteHasSubstance(q)) {
      throw new Error('price-only refused: Quote ohne Preis und ohne marketCap — kein Nutzwert');
    }
    // audit fix BH-047: a successful quote (this call didn't throw not-found) breaks
    // any prior not-found streak — the ticker is confirmed alive.
    if (existing.meta && existing.meta.notFoundStreak) delete existing.meta.notFoundStreak;
    // Update only fields that change daily
    const newAsOf = new Date().toISOString();
    // Tag 232a-4 (audit F-DP-002 CRITICAL): yf.quote() returns regularMarketPrice
    // and marketCap in TRADING currency, NOT financial-reporting currency. The
    // pre-Tag-232a-4 path multiplied by meta.fxRateApplied (the financial→USD
    // rate); for ADRs where trading ccy != financial ccy this produced prices
    // ~32× too small (TSM @ $200 × TWD→USD 0.031 = $6.20). Then the MIN_MCAP
    // floor below silently unlinked the snapshot, dropping every small/mid-cap
    // ADR from the universe on every price-only refresh (~80% of pulls).
    //
    // Fix: derive the TRADING rate from q.currency (Yahoo's quote response).
    // q.currency='USD' for NYSE ADRs (TSM/BABA/NU) → factor=1 → no scaling.
    // q.currency='HKD' for 9988.HK → factor=HKD→USD → correct scale.
    // q.currency='GBp' for LSE pence stocks → factor=(GBP→USD)/100 → correct.
    // Fallback to legacy fxApplied behavior when q.currency is missing.
    //
    // F-DQ-002 (Tag 179): refuse price-only when origCcy non-USD AND fxApplied
    // is missing — still useful as a safety net for the rare q.currency-also-
    // missing corner case where we'd fall back to fxApplied anyway.
    const origCcy = existing.meta && existing.meta.reportingCurrencyOriginal;
    const fxAppliedRaw = existing.meta && existing.meta.fxRateApplied;
    if (origCcy && origCcy !== 'USD' && (fxAppliedRaw == null || !Number.isFinite(fxAppliedRaw))) {
      throw new Error('price-only refused: non-USD original (' + origCcy + ') with no fxRateApplied — full pull needed');
    }
    // P0-Haertung 2: Pence-/Kurs-/Herkunfts-Logik liegt in _resolveTradingFx +
    // _fxFactorFor (Modulebene, exportiert) — hier nur noch Anwenden.
    const tradingFx = _resolveTradingFx(q, existing);
    if (!tradingFx.ok) throw new Error('price-only refused: ' + tradingFx.reason);
    const tradingFactor = tradingFx.factor;
    const tradingAggFactor = tradingFx.factorMajorUnit; // Pence-Trennung, s. marketCap unten
    // Befund B (Review-Nachzug 09.08.2026): FRISCH stempeln, nicht nur abwaerts. Dieses
    // `existing` kommt von PLATTE — ein abwaerts-Stempel haette den Hartkodiert-Marker
    // eines frueheren Laufs bis zum naechsten Voll-Pull konserviert, obwohl heute live
    // gerechnet wurde. Der Voll-Pull-Stempel (fxRateSourceReporting) bleibt unangetastet:
    // annual/metrics/Kursziele hat dieser Lauf nicht angefasst.
    _stampTradingFxSource(existing, tradingFx.provenance);
    existing.meta = existing.meta || {};
    _stampeHandelskurs(existing.meta, tradingFx);
    const heldAt = _secureHighTime(existing, newAsOf); // before the market cap below takes this message's time, also without a price
    if (q.regularMarketPrice != null) {
      // audit fix BH-045: stamp asOf only when a price was actually written. The
      // unconditional stamp (moved) previously marked the F-CI-016 freshness gate's
      // asOf fresh even for a sparse quote ({currency:'USD'} etc.) that updated
      // nothing — a no-op refresh looked like a successful one.
      if (existing.meta) existing.meta.asOf = newAsOf;
      existing.price = existing.price || {};
      // audit F-A-2026-06-21: prevented failure mode — "price-field currency
      // drifts between full-pull and price-only refreshes". The price-only path
      // converts price to USD (`* tradingFactor`), while the full-pull mapper
      // never builds snap.price and _convertSnapshotToUSD deliberately leaves any
      // price in trading currency (see lines ~411-414). So consumers reading
      // existing.price.regularMarketPrice could not tell whether the number was
      // USD (after a price-only refresh) or trading-ccy/absent (after a full
      // pull). We fix the invariant to "stored regularMarketPrice is USD" (the
      // behavior price-only already had and downstream price-only consumers rely
      // on) and record it explicitly in meta so consumers interpret the field
      // from meta.priceCurrency instead of guessing — closing the drift.
      const usdPrice = q.regularMarketPrice * tradingFactor;
      if (!Number.isFinite(usdPrice)) {
        // Never write a non-finite price; that would corrupt the invariant just
        // asserted (USD numeric). Refuse the fast-path so a full pull recomputes.
        throw new Error('price-only refused: non-finite USD price (raw=' + q.regularMarketPrice + ', tradingFactor=' + tradingFactor + ')');
      }
      existing.price.regularMarketPrice = usdPrice;
      // audit F-A-2026-06-21: assert + record the price unit on write so the
      // field is self-describing and the full-pull/price-only ambiguity is gone.
      existing.price.currencyUnit = 'USD';
      existing.meta = existing.meta || {};
      existing.meta.priceCurrency = 'USD';
      // F-DP-040 (Tag 182): previously this overwrote existing.price.currency with
      // Yahoo's live value, flipping GBp ↔ GBP and breaking the invariant against
      // meta.reportingCurrencyOriginal. The snapshot's reporting currency is set
      // at full-pull time and must remain stable; only update if the existing
      // field is missing. NOTE: price.currency is the ORIGINAL trading-quote ccy
      // (provenance of the raw quote); the stored regularMarketPrice number is in
      // USD per meta.priceCurrency — these are intentionally distinct.
      if (existing.price.currency == null) existing.price.currency = q.currency;
      // 25.12.2026: the high of the same quote message. Beside today's price the one of the last full pull (up to 30 days old) missed every
      // new high since. Only Yahoo's own high, not the greatest close of the price store: that one took in the net asset values Yahoo
      // sent as closes of 34 funds on 21.12.2026. Without a high in the quote the stored one stays, with its own date.
      // 27.12.2026: so it does when Yahoo sends an older message than the stored high's (SMCI.SW on 26.12.: 08.12. after 23.12.); that one cannot know the high since.
      // The high keeps its own quote time (_highMetric, _secureHighTime), because the market cap below takes the older one and a repeat would pass. A time in the future counts as none,
      // and a message without a time does not replace a high whose time is known (none of the 15,911 quotes read on 25.12. was such a message).
      const sentAt = q.quoteTimes?.high ?? null; // judged on arrival, never here
      const high = Number.isFinite(q.fiftyTwoWeekHigh) ? q.fiftyTwoWeekHigh * tradingFactor : null;
      const olderOrUndated = existing.metrics?.fiftyTwoWeekHigh?.value > 0 && heldAt && !(sentAt >= heldAt);
      if (!olderOrUndated && Number.isFinite(high) && high > 0) {
        (existing.metrics ??= {}).fiftyTwoWeekHigh = _highMetric(high, suppliedQuote ? 'yahoo_quoteSummary' : 'yahoo_quote', 0.9, newAsOf, q.quoteTimes);
      }
    }
    if (q.marketCap != null) {
      existing.marketCap = existing.marketCap || {};
      // Pence-Trennung 02.09.2026: q.regularMarketPrice kommt in der NOTIERUNGS-Einheit
      // (LSE: Pence), q.marketCap derselben Antwort in der HAUPT-Einheit (GBP). Ein
      // gemeinsamer Faktor macht zwangslaeufig eines von beiden um 100 falsch — bis
      // hierher war es die Groesse (16 Beine im Bestand, alle zuletzt von diesem Weg
      // geschrieben). Ausserhalb von Pence sind beide Faktoren identisch, die ADR-Klasse
      // rechnet also unveraendert. Waechter: tests/waehrung-pence-aggregat.test.js.
      existing.marketCap.value = q.marketCap * tradingAggFactor;
      // Lane A 19.09.: der Schnellpfad schrieb den WERT und liess den STEMPEL stehen. Ein
      // Stempel, der nicht mitgefuehrt wird, luegt: die 16 GBp-Beine trugen asOf aus dem
      // August, obwohl ihr Wert von diesem Weg stammte — und die Alters-Diagnose lief
      // deshalb in die falsche Richtung. Wer den Wert schreibt, schreibt den Stempel.
      // JS-Review 19.09.: derselbe Durchgang hat oben schon `newAsOf` gebildet und stempelt
      // meta.asOf damit. Ein zweiter Date()-Aufruf liesse die beiden Stempel desselben
      // Vorgangs um Millisekunden auseinanderlaufen — zwei Wahrheiten fuer einen Schreibakt.
      existing.marketCap.asOf = newAsOf;
      // Same rule for the quote time: written with the value or removed, never left from an older quote.
      if (q.quoteTimes?.marketCap) existing.marketCap.regularMarketTime = q.quoteTimes.marketCap;
      else delete existing.marketCap.regularMarketTime;
      // Review 19.09.: das `||` liess die alte Herkunft `yahoo_quoteSummary` auf einem Wert
      // stehen, den GERADE der Quote-Weg geschrieben hat — dieselbe Luege wie beim Stempel,
      // nur ein Feld weiter. Wer den Wert schreibt, schreibt auch die Herkunft.
      existing.marketCap.source = 'yahoo_quote';
      if (suppliedQuote) existing.marketCap.source = 'yahoo_quoteSummary';
      if (existing.marketCap.missing === true) {
        delete existing.marketCap.missing;
        existing.marketCap.confidence = 0.9;
      }
      // A new measurement replaces an earlier floor exit; the check below decides afresh.
      delete existing.marketCap.belowFloor;
      delete existing.marketCap.floorUsd;
    }
    if (!Number.isFinite(existing.marketCap && existing.marketCap.value)) {
      throw new Error('price-only refused: converted marketCap is non-finite - full pull decides');
    }
    // T322: ADS lines Yahoo prices with the ordinary share count (price is USD here). A stale
    // verdict here may only mean stale inputs (old price/shares from disk) -> the full pull decides.
    // Tag 1408 (Codex after-the-fact review of #406, P2): a quote with a marketCap but without
    // regularMarketPrice leaves the stored, older price in existing.price; a correction computed
    // on it shrank a right vendor value (ABTC 983 -> 588 m USD) and the mcap floor below could
    // then drop the snapshot. Only this quote's own price counts; without it the row is stale
    // and the full pull decides.
    const quotePrice = q.regularMarketPrice != null ? existing.price && existing.price.regularMarketPrice : null;
    if (_applyAdsHandTable(existing, stock.ticker, quotePrice).status === 'stale') {
      throw new Error('price-only refused: ADS hand table or share-count hand table row not confirmed on quote data — full pull re-checks');
    }
    // F-DQ-009 (Tag 183): price-only path previously skipped the MIN_MCAP floor —
    // a stock that drifted below $1B post-last-full-pull stayed in the universe
    // (survivor bias on the small-cap side). Re-check the floor here; if violated,
    // delete the snapshot and report skipped-mcap-by-priceonly.
    const MIN_MCAP = MIN_MCAP_USD;
    const mcapNow = existing.marketCap && existing.marketCap.value;
    if (mcapNow != null && mcapNow < MIN_MCAP) {
      if (suppliedQuote) throw new Error('price-only floor: supplied summary cap below minimum; stored snapshot retained');
      const deleteFailures = _removeStaleFiles([fp], stock.ticker);
      if (deleteFailures.length) {
        throw new Error('price-only floor: stale snapshot removal failed: ' + deleteFailures[0].error);
      }
      recordSizeExit(stock.ticker, mcapNow, MIN_MCAP, newAsOf, 'price-only');
      writeFloorExitCarrier(outputDir, stock, existing.marketCap, MIN_MCAP, newAsOf, { time: q.quoteTimes?.marketCap, currency: q.currency, rawValue: q.marketCap });
      throw new Error('price-only floor: mcap=' + (mcapNow/1e9).toFixed(2) + 'B < $' + formatSizeFloor(MIN_MCAP) + 'B — snapshot removed');
    }
    // Mark mode for downstream visibility
    existing._pullMode = 'price-only';
    existing._pullModeAt = newAsOf;
    // Tag 232c-12 (audit F-DQ-004 HIGH): preserve _quality.grade across price-
    // only refreshes. Pre-fix, F-DQ-009/F-DP-036 nulled grade + nanRatio +
    // missingFields after price-only, intending to surface "data not re-
    // evaluated" — but score-aggregator's tier-cap check did
    // `if (dataQuality.grade)` which silently skipped the cap on null,
    // hollowing DATAQUALITY_ENFORCE for the ~80%-hit fast path. Price-only
    // doesn't change FIELD presence (only price/mcap), so the grade is still
    // VALID even though it was computed from the last full pull's snapshot
    // shape. Keeping it preserves the dq-enforcement contract without re-
    // grading on every price-only refresh.
    //
    // Still nuke nanRatio + missingFields — those were point-in-time stats
    // that DO go stale (rolling field-coverage history evolves), so leaving
    // them as-is would mislead the data-quality-report. The grade itself
    // is a categorical bucket that's robust to that.
    //
    // staleSincePriceOnly remains as the audit signal: downstream code that
    // needs an exact freshness anchor (rare — only inputDigest-style hashing)
    // can branch on it.
    if (existing._quality) {
      existing._quality.nanRatio = null;
      existing._quality.missingFields = null;
      existing._quality.staleSincePriceOnly = newAsOf;
      // existing._quality.grade preserved on purpose — see Tag 232c-12 above.
    }
    // F-DP-032 (Tag 179) → factored into lib/atomic-write.js in Tag 189.
    // ~80% of daily pulls go through this fast-path; atomic write protects
    // against SIGTERM corruption on CI cancellation.
    // Tag 232c-6 (audit F-PF-002 HIGH): drop the 2-indent. Same anti-pattern
    // as the Tag 222 OOM fix in pull-historical-prices.js. With ~20K snapshots
    // written per pull (and this path the 80%-hit fast-path), pretty-print
    // adds ~30-40% file size + ~5-10× stringify time. Snapshots are read by
    // generators (machine consumers), not humans — no readability cost.
    retainStalePriceHold(existing, previousQuote, _holdRunDay(newAsOf));
    writeFileAtomic(fp, JSON.stringify(existing));
    return { ticker: stock.ticker, status: 'price-only', mcap: q.marketCap, price: q.regularMarketPrice };
  }

  async function processOne(stock) {
    // Tag 645: normalize stock.yahoo_symbol ONCE, before ANY of the several
    // Yahoo call sites below (price-only quote, full quoteSummary, IPO-date
    // quote, FTS) read it. A shallow copy — never mutate the shared watchlist
    // row — so the fix stays local to this pull and the original identifier
    // (used for snapshot filenames, logging, the KOSDAQ-retry suffix check)
    // is untouched. Fail-loud: every actual rewrite is logged AND counted (TASK
    // 0.11 pattern, review-fund Tag 645: a WARN alone drowns among ~21k per-run
    // INFO lines) so a bad normalization can never silently pull the wrong
    // company's data.
    {
      const _normYahooSymbol = normalizeYahooSymbol(stock.yahoo_symbol);
      if (_normYahooSymbol !== stock.yahoo_symbol) {
        _log('WARN', `  yahoo_symbol normalisiert: "${stock.yahoo_symbol}" -> "${_normYahooSymbol}" (${stock.ticker})`);
        _symbolsNormalized++;
        stock = Object.assign({}, stock, { yahoo_symbol: _normYahooSymbol });
      }
    }

    try {
      // Tag 166: price-only fast-path if recent snapshot exists
      // Tag 226a-2: but ONLY if the snapshot already carries the Tag 211l
      // schema. Pre-Tag-211l snapshots that pass the 7-day age gate would
      // otherwise be price-only-refreshed forever, keeping methods/sga-revenue-trend,
      // working-capital-trend, and ohlson-o-score at <2% coverage indefinitely.
      // T181: der Melder erkennt das Schema seit 2026-08-30 allein an den erweiterten
      // Bilanz-Zeilen (currentAssets-Schluessel). Die frueher mitgelesenen
      // annualSGA/annualDepreciation waren am Live-Bestand mengengleich abgedeckt und
      // durften nicht stehen bleiben, sobald die Schreibstellen auf Inhalt wachen —
      // Begruendung und Messung stehen bei _existingSnapshotMissingTag211lFields.
      const age = _getExistingSnapshotAge(stock.ticker);
      const youngEnough = age != null && age < FUNDAMENTALS_MAX_AGE_MS;
      // Durchsatz-Diagnose (reines Zaehlen, keine Entscheidung haengt daran): wer passiert das
      // 7-Tage-Tor, und welche ueberfaelligen Ticker liegen JENSEITS des Tors? Nur Ticker mit
      // vorhandenem Snapshot (age != null) koennen eine Uhr tragen; ohne Snapshot gibt es
      // nichts zu verstecken, sie werden hier gar nicht gezaehlt.
      {
        const bucket = youngEnough
          ? 'young'
          : selectorBucket(age, age == null ? null : _snapshotFundamentalsAsOfAge(stock.ticker));
        if (bucket === 'young') _selYoungEnough++;
        else if (bucket === 'overdue') _selNotYoungButStale++;
        else if (bucket === 'unknown') _selNotYoungUnknown++;
      }
      // Parse any existing snapshot once, including old snapshots whose history and
      // accepted revisions still need protection. Age gates below stay unchanged.
      // audit F-A-2026-06-21: share the
      // object across both staleness probes AND _priceOnlyUpdate. Previously
      // each of the three did its own readFileSync+JSON.parse → 3× parse per
      // fast-path ticker (the ~80%-hit path). Failure mode prevented: redundant
      // triple parse of every young snapshot.
      let _parsedSnapshot = null;
      let _priorSnapshotText = null;
      {
        try {
          const _fp = path.join(outputDir, safeSnapshotFilename(stock.ticker));
          if (fs.existsSync(_fp)) {
            _priorSnapshotText = fs.readFileSync(_fp, 'utf8');
            _parsedSnapshot = JSON.parse(_priorSnapshotText);
          }
        } catch (e) {
          // TASK 0.11: a corrupt young snapshot was silently treated as no-cache. Keep that
          // (the staleness probes then re-fetch, self-healing) but COUNT+log it so disk
          // corruption becomes visible instead of silent.
          _parsedSnapshot = null;
          if (youngEnough) _corruptYoungSnapshots++;
          _log('WARN', `snapshot parse failed for ${stock.ticker} (→ no-cache, re-fetch): ${e && e.message}`);
        }
      }
      if (_parsedSnapshot?.meta?._reportingCcyHold) reportingCcyHeld.set(stock.ticker, _parsedSnapshot.meta);
      const staleSchema = youngEnough
        ? _existingSnapshotMissingTag211lFields(_parsedSnapshot)
        : false;
      if (staleSchema) _schemaStaleCount++;
      // Tag 230a: separate sibling probe for mixed-currency envelopes.
      const staleCurrency = youngEnough
        ? _existingSnapshotMissingCurrencyNormalization(_parsedSnapshot)
        : false;
      // audit/fix F3 (2026-06-25): time-based fundamentals-refresh probe. Reads the
      // SEPARATE full-pull clock (meta.fundamentalsAsOf, stamped only on full pulls)
      // — NOT meta.asOf, which _priceOnlyUpdate resets daily. If fundamentals are
      // older than FUNDAMENTALS_REFRESH_DAYS, force a full pull so annual/metrics/FTS
      // actually refresh instead of freezing behind an ever-young asOf.
      // Backward-compat: snapshots written before this fix carry no fundamentalsAsOf.
      // Fall back to meta.fetchedAt — NOT meta.asOf. asOf is RESET to "today" by
      // _priceOnlyUpdate on every daily refresh, so a pre-existing snapshot that is
      // schema- and currency-current would price-only forever, keep asOf < 30d
      // indefinitely, and NEVER force a full pull → fundamentalsAsOf is never seeded
      // and fundamentals freeze permanently (the exact bug F3 targets, for the exact
      // ~pre-existing population it targets). meta.fetchedAt, by contrast, is written
      // ONLY by the full-pull mapper (mapYahooToCanonical, ~line 872) and is NEVER
      // touched by _priceOnlyUpdate, so it is a faithful "last full pull" clock. As a
      // pre-existing snapshot's fetchedAt naturally ages past FUNDAMENTALS_REFRESH_DAYS
      // it forces one full pull, which seeds fundamentalsAsOf; thereafter the real
      // fundamentalsAsOf clock governs. No day-1 stampede: fetchedAt values are spread
      // across the universe's last-full-pull dates, so only the genuinely-overdue
      // (>30d) fraction force-fulls on any given run — verified ~39% (1837/4681) on
      // the live universe, not 100%. Missing/unparseable timestamp → not forced.
      const staleFundamentals = (youngEnough && _parsedSnapshot && _parsedSnapshot.meta)
        ? (() => {
            const decision = fundamentalsStaleness(_parsedSnapshot.meta);
            if (decision.stale) _selYoungAndStale++;   // Durchsatz-Diagnose, siehe Zaehler-Block
            if (decision.unparseable) {
              _unparseableTimeAnchors++;
              if (decision.stale) _unparseableTimeAnchorsDue++;
            }
            return decision.stale;
          })()
        : false;
      // audit/fix F3-budget (2026-06-25): apply the per-run budget to TIME-based
      // forced fulls only. If this ticker is ALSO schema- or currency-stale, it takes
      // the full pull for correctness regardless (free ride) and must not consume the
      // time budget. Otherwise — when staleFundamentals is the SOLE reason — honor it
      // only while under budget; once the budget is exhausted this run, defer the
      // ticker to price-only (caught next run, oldest-first) so a clustered re-expiry
      // wave can't starve the coverage gate. Counter incremented only on a forced
      // time-based full that we actually honor.
      // TASK 0.9 (Pull-Diät): earnings free-ride. If this ticker reported earnings
      // since its last full pull, new financials exist → force an UNBUDGETED full
      // pull (same free-ride path as staleSchema/staleCurrency). Reporters stay
      // fresh regardless of the time-based budget. needsFullPull is pure and never
      // throws; snapshotMeta is the once-parsed snapshot's meta (carries the
      // separate fundamentalsAsOf full-pull clock).
      const staleEarnings = (youngEnough && _parsedSnapshot)
        ? (needsFullPull(_parsedSnapshot.meta, _earningsCalendar[stock.ticker], _today) === 'full')
        : false;
      // Gezielter Voll-Pull (Orchestrator 02.09.2026): dieselbe Freifahrt wie schema-,
      // currency- und earnings-stale. Die Liste ist auf VOLL_PULL_CAP gedeckelt und in
      // main() gegen die volle watchlist geprueft; sie kann das Budget also nicht leeren.
      // Wichtig: KEIN youngEnough-Vorbehalt — genau der Fall, den die Eingabe heilt, ist
      // ein junger Snapshot (asOf wird taeglich neu gestempelt), der trotzdem falsch ist.
      const vollPullAngefordert = _vollPullTicker.has(stock.ticker);
      const staleQuarterSelected = reloadSelected.has(stock.ticker);
      // Optional reloads may fall back; an existing repair/refresh must keep its full-pull behavior.
      const reloadOnly = staleQuarterSelected && youngEnough && _parsedSnapshot
        && !staleSchema && !staleCurrency && !staleEarnings && !staleFundamentals && !vollPullAngefordert;
      const reloadFailed = async (cause, originalError) => {
        let r;
        try { r = await _priceOnlyUpdate(stock, outputDir, _parsedSnapshot); }
        catch (e) { throw originalError || e; }
        if (reloadOnly) reloadStats.reload_failed++;
        console.warn(`::warning::${stock.ticker} ${reload.REASON}: reload-failed (${cause}); retaining fundamentals and cache, updating price only`);
        results.push({ ...r, status: reloadOnly && r.status === 'price-only' ? 'reload-retained' : r.status,
          fundamentalsRetainedReason: cause, ...(staleQuarterSelected ? { quarterReload: { reason: reload.REASON, outcome: 'reload-failed', cause,
          ...(reloadSelected.get(stock.ticker).basis === 'annual' ? { basis: 'annual' } : {}),
          previousQuarter: reloadSelected.get(stock.ticker).end, storedQuarter: reloadSelected.get(stock.ticker).end } } : {}) });
      };
      let forceFundamentalsFull = staleFundamentals || staleEarnings || vollPullAngefordert || staleQuarterSelected;
      // Budget applies ONLY when time-staleness is the SOLE reason. If the ticker
      // is also schema-, currency-, or earnings-stale it takes the full pull for
      // correctness (free ride) and must not consume the time budget.
      if (staleFundamentals && !staleSchema && !staleCurrency && !staleEarnings && !vollPullAngefordert && !staleQuarterSelected) {
        if (_fundamentalsRefreshUsed < FUNDAMENTALS_REFRESH_BUDGET) {
          _fundamentalsRefreshUsed++;
        } else {
          forceFundamentalsFull = false; // budget exhausted → fall back to price-only
          _fundamentalsRefreshDeferred++;
        }
      }
      if (youngEnough && !staleSchema && !staleCurrency && !forceFundamentalsFull) {
        try {
          const r = await _priceOnlyUpdate(stock, outputDir, _parsedSnapshot);
          results.push(r);
          _log('INFO', `  ✓ ${stock.ticker} [price-only]: mcap=${r.mcap}, price=${r.price}`);
          return;
        } catch (e) {
          _log('WARN', `  price-only failed for ${stock.ticker}, falling through to full pull: ${e.message}`);
          // fall through to full pull below
        }
      } else if (staleSchema) {
        _log('INFO', `  ${stock.ticker} [schema-stale]: forcing full pull to backfill Tag 211l fields`);
      } else if (staleCurrency) {
        _log('INFO', `  ${stock.ticker} [currency-stale]: forcing full pull to normalize pre-Tag-219c FX envelope`);
      } else if (staleEarnings) {
        _log('INFO', `  ${stock.ticker} [earnings-stale]: forcing unbudgeted full pull (reported since last full pull)`);
      } else if (staleQuarterSelected) {
        _log('INFO', `  ${stock.ticker} [${reload.REASON}]: ${reloadSelected.get(stock.ticker).basis === 'annual' ? 'fiscal year' : 'quarter'}=${reloadSelected.get(stock.ticker).end}; bypass fundamentals clock and FTS cache`);
      } else if (vollPullAngefordert) {
        _log('INFO', `  ${stock.ticker} [voll-pull-angefordert]: erzwungener Voll-Pull aus der Eingabe voll_pull_ticker (nur dieser Lauf)`);
      } else if (forceFundamentalsFull) {
        _log('INFO', `  ${stock.ticker} [fundamentals-stale]: forcing full pull (fundamentalsAsOf > ${FUNDAMENTALS_REFRESH_DAYS}d)`);
      }

      _log('INFO', `Pulling ${stock.ticker} (${stock.yahoo_symbol})…`);
      let yahoo;
      try { yahoo = await quoteSummaryWithRetry(stock.yahoo_symbol, stock.ticker); }
      catch (e) {
        // Preserve the existing symbol retries and delisting streak; a quote fallback can mask a dead symbol.
        if (reloadOnly && !/404|not found|invalid symbol|no data found|no fundamentals data found/i.test(String(e.message))) {
          return await reloadFailed(e.message, e);
        }
        throw e;
      }
      if (!yahoo || !Object.values(yahoo).some(v => v && typeof v === 'object' && Object.keys(v).length)) {
        if (reloadOnly) {
          try { return await reloadFailed('quoteSummary without market cap'); }
          catch (_) { /* No usable quote cap either: retain the missing-cap path. */ }
        }
        preserveMissingMarketCap(outputDir, stock, new Date().toISOString(), 'yahoo_quoteSummary', { keepStreak: true });
        throw new Error('full pull refused: empty quoteSummary cannot confirm a live company');
      }
      const asOf = new Date().toISOString();
      yahoo = { ...yahoo, price: _receiveAnswer(yahoo.price, asOf) }; // from here on the raw message time is gone
      const canonical = mapYahooToCanonical(yahoo, stock, asOf);
      if (!Number.isFinite(canonical.marketCap && canonical.marketCap.value)) {
        if (reloadOnly) {
          try { return await reloadFailed('quoteSummary without market cap'); }
          catch (_) { /* No usable quote cap either: retain the missing-cap path. */ }
        }
        const missing = preserveMissingMarketCap(outputDir, stock, asOf, 'yahoo_quoteSummary');
        results.push(missing);
        _log('WARN', `  ${stock.ticker} marketCap missing: ${missing.preserved ? 'snapshot/cache retained' : 'no existing snapshot'}, size eligibility excluded`);
        return;
      }
      if (preserveSnapshotForMissingCurrency(canonical, stock, outputDir, results)) {
        _log('INFO', `  ⊘ ${stock.ticker} skipped: ccy-missing-completely (Altbestand bleibt)`);
        return;
      }
      let _allFtsSeriesEmpty = false;
      const priorClock = reloadPlan.observations.get(stock.ticker)?.clock || reload.fetchClock(_parsedSnapshot, null, +_today);
      let quarterlyFetchedAt = priorClock.at;
      let quarterlyClockSource = priorClock.source;

      // Tag 106: IPO-Datum via separates yf.quote() — quoteSummary.price hat das Feld nicht.
      try {
        await acquireYfSlot(); // audit fix BH-043
        const q = await _withAbortTimeout((signal) => yf.quote(stock.yahoo_symbol, undefined, { fetchOptions: { signal } }), 8000, stock.ticker + '/quote'); // Tag 163: 15s→8s; F-PY-102: abortable
        if (q && q.firstTradeDateMilliseconds) {
          const ftd = new Date(q.firstTradeDateMilliseconds);
          canonical.meta.firstTradeDate = ftd.toISOString();
          canonical.meta.ipoYear = ftd.getUTCFullYear();
        }
      } catch (e) { console.warn('IPO-DATE-FETCH:', stock.ticker, e.message); }

      // Tag-85: Smart-Cache — skip FTS-Pull wenn cache <28 Tage alt
      // F-DP-025: { recursive: true } makes mkdirSync idempotent
      const cacheDir = path.join(__dirname, 'fundamentals-cache');
      fs.mkdirSync(cacheDir, { recursive: true });
      const cachePath = path.join(cacheDir, safeSnapshotFilename(stock.ticker));
      const CACHE_TTL_MS = 28 * 86400 * 1000;
      const CACHE_PARTIAL_TTL_MS = 86400 * 1000; // F-DP-005: 24h for partial results
      const FTS_CACHE_VERSION = 2; // F-DP-019: bump when FTS schema changes (v2: null-alignment fix, added annualRnD)
      // Tag 232c-3 (audit F-DP-001 CRITICAL): when the schema-stale or
      // currency-stale probe forces a full pull, ALSO bypass the FTS cache so
      // the fetch actually retrieves fresh data with the Tag 211l/219c fields.
      // Without this guard, the cache's pre-Tag-211l payload is re-merged into
      // the new snapshot, the new fields stay empty, and the probe fires again
      // on the next run — the infinite full-pull loop the F-DP-001 audit
      // documented. Bumping FTS_CACHE_VERSION would be the cleaner invalidation
      // but Karl's operating constraints forbid it (see fixture_hash_invariant
      // memory). useCache=false on schema/currency-stale tickers is the
      // alternative the audit explicitly endorsed. Cumulative effect: each
      // successfully fully-pulled ticker gets Tag 211l fields persisted →
      // tomorrow's probe doesn't fire on it → fast-path returns → over a few
      // days the schema-stale set drains to ~0 and the universe lands back in
      // the daily Yahoo Pull budget.
      let useCache = false;
      let cached = null;
      let cacheBypassReason = null;
      if (fs.existsSync(cachePath)) {
        try {
          cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
          // F-DP-019: reject cache if version key is missing or differs.
          if (cached._cacheVersion !== FTS_CACHE_VERSION) {
            if (typeof global.__ftsCacheInvalidations === 'undefined') global.__ftsCacheInvalidations = 0;
            global.__ftsCacheInvalidations++;
            cached = null;
          } else {
            const age = Date.now() - new Date(cached.cachedAt).getTime();
            const ttl = cached._ftsPartial ? CACHE_PARTIAL_TTL_MS : CACHE_TTL_MS;
            if (age < ttl) useCache = true;
          }
        } catch (e) {
          // TASK 0.11: a corrupt FTS cache file was silently treated as cache-miss. Keep
          // that safe degradation (fresh fetch) but COUNT+log it so disk corruption becomes
          // visible instead of silently costing a fresh fetch every run.
          cached = null;
          _ftsCacheParseErrors++;
          _log('WARN', `FTS cache parse failed (${path.basename(cachePath)}) → fresh fetch: ${e && e.message}`);
        }
      }
      // Tag 232c-3 (audit F-DP-001 CRITICAL) — refined Tag 232c-19:
      // The audit's "set useCache=false when staleSchema=true" is correct
      // intent but applying it BLINDLY to every stale-schema ticker (~98% of
      // universe per the first run after Tag 211l rollout) forces a fresh
      // FTS fetch on each one. At 4-10s per fresh FTS fetch × 20K tickers /
      // 8 concurrent = far over the 165-min Yahoo Pull budget → n_ok crashes
      // below the coverage gate, pipeline still blocked.
      //
      // Smarter test: bypass cache only if the CACHE ITSELF lacks the Tag
      // 211l fields. Caches written after the Tag 211l puller rollout DO
      // carry ftsAnnualSGA/Depreciation/Shares; re-merging those into the
      // snapshot fills the schema-stale gap WITHOUT a re-fetch. Caches that
      // pre-date Tag 211l do require a fresh FTS hit — those are a smaller
      // subset (the genuine pre-Tag-211l population).
      // Tag 232c-32 — remove the currency-stale cache-bypass entirely. The
      // currency-stale probe (Tag 230a) is about price/marketCap envelope
      // format, which is fixed in mapYahooToCanonical + _convertSnapshotToUSD
      // on every full pull regardless of FTS cache use. Re-fetching FTS data
      // for currency-stale tickers doesn't help (FTS is annual/quarterly/
      // balance time-series, not price). With ~46% of universe currency-
      // stale per audit Tag 230a, the unnecessary bypass added ~75 min of
      // pure overhead — meaningful in the 165-min Yahoo Pull budget.
      if (useCache && cached && cached.payload) {
        const cacheHasTag211l =
          Array.isArray(cached.payload.ftsAnnualSGA) && cached.payload.ftsAnnualSGA.length > 0 ||
          Array.isArray(cached.payload.ftsAnnualDepreciation) && cached.payload.ftsAnnualDepreciation.length > 0;
        if (staleSchema && !cacheHasTag211l) {
          cacheBypassReason = 'schema-stale + cache-pre-Tag-211l';
        }
        // Tag 561: bis hierher wurde cached.payload.ftsQuarterly UNGEPRUEFT in den
        // Merge uebernommen. Ein Payload mit ungleich langen Kernreihen stammt aus der
        // Zeit vor F-002 und ist quartalsverschoben (Volltext an _quarterSeriesMisaligned).
        // Verwerfen statt flicken: WO die fehlenden Umsatz-Quartale sassen, steht im
        // Cache nicht mehr drin — nur der Neu-Fetch stellt die Ausrichtung wieder her.
        // Selbstheilend: der frische Pull schreibt den Cache F-002-konform zurueck, der
        // Befund tritt am selben Namen kein zweites Mal auf. Ueberschreibt einen etwaigen
        // schema-stale-Grund bewusst — beide fuehren zum selben Neu-Fetch, aber diese
        // Diagnose ist die spezifischere.
        const _qDrift = _quarterSeriesMisaligned(cached.payload.ftsQuarterly);
        if (_qDrift) {
          cacheBypassReason = `quartals-laengendrift (${_qDrift}, Cache vor F-002)`;
          // Laut, mit Ticker: der schema-stale-Bypass daneben bleibt bewusst still (er
          // trifft fast das ganze Universum), dieser hier ist ein Datenbefund und muss
          // im Lauf-Log auffindbar sein.
          _log('WARN', `FTS-Cache verworfen (${stock.ticker}): Quartalsreihen ungleich lang (${_qDrift}) → Neu-Fetch`);
        }
      } else if (staleSchema) {
        // No cache to use anyway — re-fetch is happening regardless.
        cacheBypassReason = 'schema-stale (no cache)';
      }
      // A thin accepted reply may leave the older cache untouched. Never replay
      // that older answer over a snapshot which already accepted newer revisions.
      if (cached && Date.parse(_parsedSnapshot?.meta?.fundamentalsTimeseriesFetchedAt) > Date.parse(cached.cachedAt)) {
        cacheBypassReason = 'snapshot-newer-than-cache';
      }
      if (staleQuarterSelected) cacheBypassReason = reload.REASON;
      if (cacheBypassReason) {
        if (typeof global.__ftsCacheStaleBypasses === 'undefined') global.__ftsCacheStaleBypasses = 0;
        global.__ftsCacheStaleBypasses++;
        useCache = false;
      }
      let ftsAnnual, ftsQuarterly, ftsBalance, ftsAnnualSBC, ftsAnnualCapex, ftsAnnualRnD;
      let ftsAnnualSGA, ftsAnnualDepreciation, ftsAnnualShares, ftsAnnualSharesBasic;
      // F-1 (Karl-Mandat 03.08.2026): Ausschuettungs-Reihen. Karls Trennung lautet
      // "Investitionen ins Unternehmen sind nichts Schlechtes, Auszahlungen an Aktionaere schon" —
      // dafuer braucht die Engine ueberhaupt erst die Zahlen. Reine DATENERFASSUNG, kein Scoring:
      // keine Achse und keine Lampe liest die drei Reihen heute (Beleg: scripts/score-digest.js).
      let ftsAnnualRepurchase, ftsAnnualDividendsPaid, ftsAnnualNetCommonStockIssuance;
      let ftsQuarterlyNI;
      let pendingFTSCache = null;
      let pendingSharesTally = null;   // P3-4: counted only after the snapshot is written (see below)
      // A 0 disproved in an earlier run stays disproved, also when today's fundamentals answer is missing or no longer has the period.
      const emptiedZeros = {};
      for (const [block, field, series] of REVENUE_SERIES) {
        const tabled = _tabledZeroEnds(stock.ticker, field);
        emptiedZeros[series] = _emptyDisprovedZeros(canonical[block][field], canonical[block][field + 'Ends'],
          new Set(_disprovedZeroEnds(_parsedSnapshot, series).filter(end => !tabled.has(end))));
        if (emptiedZeros[series].length) _log('WARN', `${stock.ticker}: quoteSummary revenue 0 again in ${field} ${emptiedZeros[series].join(', ')}, disproved in an earlier run; emptied`);
      }
      let pendingRevenueTally = [];    // outage 08.12.2026: _revenueFill of both series, counted after the write
      let pendingRevenueBoard = null;  // _revenueBoardCheck of the written candidate
      let ftsPeriods = {};
      if (useCache && cached.payload) {
        ftsPeriods = cached.payload.ftsPeriods || {};
        ftsAnnual = cached.payload.ftsAnnual;
        // FTI-Beschluss 02.09.2026: der Guard laeuft in mapFTSToAnnual — ein Buendel aus
        // dem Cache kommt daran vorbei. Ohne diese Zeile haette ein vor dem Merge
        // gecachtes Buendel bis zu CACHE_TTL_MS (28 Tage) eine ungepruefte Null-Reihe
        // durchgereicht, und der Marker haette sie nicht getragen — genau die stille
        // Luecke, gegen die FN-2/FN-3 gebaut sind. Gemessen ist der FTS-Zweig heute ein
        // No-op (0 Buendel im Bestand); die Zusicherung soll trotzdem unbedingt gelten.
        if (ftsAnnual && ftsAnnual._gpZeroCodingYears == null) {
          ftsAnnual._gpZeroCodingYears = _nullOutAllZeroGrossProfit(ftsAnnual.annualRev, ftsAnnual.annualGP);
        }
        ftsQuarterly = cached.payload.ftsQuarterly;
        ftsBalance = cached.payload.ftsBalance;
        ftsAnnualSBC = cached.payload.ftsAnnualSBC;
        ftsAnnualCapex = cached.payload.ftsAnnualCapex;
        ftsAnnualRnD = cached.payload.ftsAnnualRnD || [];  // Bug #25: added in cache v2
        ftsQuarterlyNI = cached.payload.ftsQuarterlyNI || [];
        // 06.09.2026: fuehrende leere Quartale auch aus dem Cache-Buendel entfernen (Buendel + NI im
        // Gleichschritt) — sonst traegt ein vor dem Merge gecachtes Buendel den leeren Kopf bis zum
        // Cache-Ablauf (28 Tage) weiter. Der Cache wird hier nicht zurueckgeschrieben (nur im Fetch-Zweig).
        _ftsLeadingEmptyDropped += _dropLeadingEmptyQuarters(ftsQuarterly, ftsQuarterlyNI);
        // Tag 211l: SGA + Depreciation added without FTS_CACHE_VERSION bump.
        // Old caches will return undefined → default to empty array. Stocks get
        // these fields after their cache expires (CACHE_TTL_MS) and re-pulls.
        ftsAnnualSGA = cached.payload.ftsAnnualSGA || [];
        ftsAnnualDepreciation = cached.payload.ftsAnnualDepreciation || [];
        // Tag 219 (audit F4 HIGH): annualShares added — same gradual-rollout
        // pattern as Tag 211l SGA/Depreciation.
        const cachedShares = _readFTSAnnualSharesFromCache(cached);
        ftsAnnualShares = cachedShares.ftsAnnualShares;
        // FTS-basic-series: raw basicAverageShares companion — same gradual
        // rollout as Tag 211l/219/F-1, with NO FTS_CACHE_VERSION bump. Old
        // caches return undefined → empty array and fill over CACHE_TTL_MS.
        ftsAnnualSharesBasic = cachedShares.ftsAnnualSharesBasic;
        // F-1: dieselbe schrittweise Einfuehrung wie Tag 211l/219 — KEIN FTS_CACHE_VERSION-Bump.
        // Alte Caches liefern undefined -> leeres Array -> das Feld fehlt im Snapshot, wie bisher.
        // Die Reihen fuellen sich mit dem Cache-Ablauf (CACHE_TTL_MS = 28 Tage) ueber die
        // Rotation; volle Abdeckung also Ende August, nicht am Tag des Merges.
        ftsAnnualRepurchase = cached.payload.ftsAnnualRepurchase || [];
        ftsAnnualDividendsPaid = cached.payload.ftsAnnualDividendsPaid || [];
        ftsAnnualNetCommonStockIssuance = cached.payload.ftsAnnualNetCommonStockIssuance || [];
      } else {
        // Tag-14: fundamentalsTimeSeries-Pull für annualOpInc/FCF/opIncQ.
        if (staleQuarterSelected) reloadStats.pulled++;
        // F-DP-003: timeout raised to 60s (4 sequential HTTP calls inside);
        //   one retry on timeout/ECONNRESET before propagating.
        let fts;
        let ftsFetchFailed = false;
        let ftsLastErr = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            fts = await _withAbortTimeout((signal) => fetchFundamentalsTS(stock.yahoo_symbol, signal), 60000, stock.ticker + '/fts'); // F-PY-102: abortable
            break;
          } catch (e) {
            ftsLastErr = e;
            // Bug 12 (audit 2026-07-03): case-INSENSITIVE match — _withAbortTimeout
            // throws 'ETIMEDOUT after 60000ms', which case-sensitive includes('timeout')
            // never matched, so the single retry was dead code. Align with the
            // F-DP-048 quoteSummaryWithRetry pattern.
            if (attempt === 0 && (/timeout|timed out|ETIMEDOUT|ECONNRESET/i.test(String(e.message)) || e.code === 'ECONNRESET')) continue;
            ftsFetchFailed = true;
            break;
          }
        }
        // Bug 12: append the original error message so the final throw carries a
        // 'timeout'/'ECONNRESET' token → correct errClass ('timeout'/'network')
        // instead of 'other' in the catch classifier.
        if (ftsFetchFailed || !fts) {
          if (staleQuarterSelected) reloadStats.fetch_failed++;
          if (reloadOnly) return await reloadFailed('FTS fetch failed', ftsLastErr);
          throw new Error('FTS fetch failed for ' + stock.ticker + (ftsLastErr ? ': ' + ftsLastErr.message : ''));
        }
        const ftsFailure = ftsFailureSummary(fts);
        if (staleQuarterSelected && ftsFailure.failedSeries > 0) reloadStats.fetch_failed++;
        if (reloadOnly && (ftsFailure.failedSeries > 0 || !fts._quarterlySucceeded)) {
          return await reloadFailed('FTS series failed: ' + ftsFailure.failedSeries);
        }
        if (fts._quarterlySucceeded) { quarterlyFetchedAt = new Date().toISOString(); quarterlyClockSource = 'fts'; }
        _allFtsSeriesEmpty = ftsFailure.allEmpty;
        if (ftsFailure.failedSeries > 0) {
          _ftsPartialTickers++;
          _ftsFailedSeries += ftsFailure.failedSeries;
        }
        if (ftsFailure.allEmpty) _ftsAllEmptyTickers++;
        // Outage 08.12.2026: an answer without totalRevenue keeps the stored revenue of each period and
        // fills a new period only from anchored operatingRevenue (_resolveFTSRevenue). Snapshot only, never the cache.
        // quoteSummary revenue of the same series (native, before the merge) rejects a fill it contradicts (review r1 M2).
        const qsRevenue = (cells, ends) => new Map((ends || []).map((end, i) => [end, cells && cells[i] != null && typeof cells[i] === 'object' ? cells[i].value : cells && cells[i]])
          .filter(([end, v]) => typeof end === 'string' && Number.isFinite(v)));
        const outageRun = (_revenueOutageShape(fts.annualFin || []) || _revenueOutageShape(fts.quarterlyFin || [])) && await _revenueOutageRunState();
        // Disproved zeros (see _nonZeroOperatingRevenueEnds) for every firm that still lacks totalRevenue in some row, also after
        // the probe anchors have it back and without a stored snapshot (re-check of #232, P2).
        const revenueZeroRule = [...(fts.annualFin || []), ...(fts.quarterlyFin || [])].some(_revenueOutageRow);
        const revenueNonZeroEnds = { annual: _nonZeroOperatingRevenueEnds(revenueZeroRule ? fts.annualFin : [], stock.ticker, 'annualRev'),
          quarterly: _nonZeroOperatingRevenueEnds(revenueZeroRule ? fts.quarterlyFin : [], stock.ticker, 'revenueQ') };
        const storedOf = series => relabelGuessedCurrency(_storedRevenue(_parsedSnapshot, series), _parsedSnapshot && _parsedSnapshot.meta,
          canonical.meta.reportingCurrency, REPORTING_CCY_TABLE);
        const storedRevenue = { annual: storedOf('annual'), quarterly: storedOf('quarterly') };
        const revenueCtx = series => ({ outage: outageRun, storedEnds: new Set([...storedRevenue[series].keys(), ..._disprovedZeroEnds(_parsedSnapshot, series)]),
          stored: _withoutDisprovedZeros(storedRevenue[series], revenueNonZeroEnds[series]), currency: canonical.meta.reportingCurrency,
          quoteSummary: series === 'annual' ? qsRevenue(canonical.annual.annualRev, canonical.annual.annualRevEnds)
            : qsRevenue(canonical.timeseries.revenueQ, canonical.timeseries.revenueQEnds) });
        ftsAnnual = mapFTSToAnnual(fts.annualFin, fts.annualCash, revenueCtx('annual'));
        for (const [name, rows, duration] of [
          ['income', fts.annualFin, '12M'], ['cash', fts.annualCash, '12M'],
          ['balance', fts.annualBs, 'instant'], ['quarter', fts.quarterlyFin, '3M']]) {
          ftsPeriods[name] = _statementPeriods((rows || []).slice().reverse(), duration,
            canonical.meta.reportingCurrency, asOf);
        }
        ftsQuarterly = mapFTSToQuarterly(fts.quarterlyFin, revenueCtx('quarterly'));
        pendingRevenueTally = [ftsAnnual._revenueFill, ftsQuarterly._revenueFill].filter(Boolean);
        if (revenueZeroRule) {
          for (const [block, field, series] of REVENUE_SERIES) {
            emptiedZeros[series].push(..._emptyDisprovedZeros(canonical[block][field], canonical[block][field + 'Ends'], revenueNonZeroEnds[series]));
          }
          const emptied = emptiedZeros.annual.length + emptiedZeros.quarterly.length;
          if (emptied) {
            _revenueOutage.disprovedZero += emptied;
            _log('WARN', `${stock.ticker}: quoteSummary revenue 0 against non-zero operatingRevenue in ${emptied} period(s); emptied`);
          }
          const baseline = _parsedSnapshot && _snapshotWithoutDisprovedZeros(_parsedSnapshot, revenueNonZeroEnds);
          if (baseline !== _parsedSnapshot) {
            _parsedSnapshot = baseline;
            // From the stored text, not from the object: a failed price-only attempt may have changed the object.
            _priorSnapshotText = JSON.stringify(_snapshotWithoutDisprovedZeros(JSON.parse(_priorSnapshotText), revenueNonZeroEnds));
            _log('WARN', `${stock.ticker}: stored revenue 0 against non-zero operatingRevenue; emptied in the stored baseline`);
          }
        }
        ftsBalance = mapFTSToBalance(fts.annualBs);
        ftsAnnualSBC = _ftsExtractByYear(fts.annualCash, ['stockBasedCompensation']);
        ftsAnnualCapex = _ftsExtractByYear(fts.annualCash, ['capitalExpenditure', 'capitalExpenditures']);
        // Bug #25: annualRnD was never extracted — reinvestment-rate always computed Capex-only
        ftsAnnualRnD = _ftsExtractByYear(fts.annualFin, ['researchAndDevelopment', 'ResearchAndDevelopment', 'researchAndDevelopmentExpenses']);
        // Tag 211l: SGA (income statement) + Depreciation (cash flow) — unblocks
        // beneish-m-score (Tag 209d) which needs SGA + Depreciation, and
        // ohlson-o-score (Tag 210a) which needs OCF (already had). Field names
        // verified live against NVDA: 'sellingGeneralAndAdministration' on
        // annualFin and 'depreciationAndAmortization' on annualCash.
        ftsAnnualSGA = _ftsExtractByYear(fts.annualFin, ['sellingGeneralAndAdministration', 'SellingGeneralAndAdministration']);
        ftsAnnualDepreciation = _ftsExtractByYear(fts.annualCash, ['depreciationAndAmortization', 'depreciationAmortizationDepletion', 'DepreciationAndAmortization']);
        // Outage 05.12.2026: an answer without any average keeps the stored snapshot average of the
        // same period instead of switching to balance-sheet period-end counts.
        const storedShares = _storedAverageShares(_parsedSnapshot);
        const sharesResolved = _resolveFTSAnnualShares(fts.annualFin, fts.annualBs, ftsPeriods, storedShares);
        ({ ftsAnnualShares, ftsAnnualSharesBasic } = sharesResolved);
        ftsPeriods.shares = sharesResolved.sharesPeriods;
        // P3-4 (Opus review of #172): staged here, counted after writeFileAtomic(outPath) below, so a ticker that fails
        // later or is filtered out (market cap) never counts. Known gap: a firm that fell back to the balance sheet on
        // day 1 already stores 'outstanding-shares', so on day 2 storedShares is empty and it is not counted again.
        pendingSharesTally = {
          carried: sharesResolved.carried > 0,
          blocked: sharesResolved.blocked > 0,
          balanceFallback: !sharesResolved.carried && !sharesResolved.blocked && sharesResolved.noAverage && (storedShares.size > 0 || !_parsedSnapshot),
        };
        // F-1 (Karl-Mandat 03.08.2026): Ausschuettungen an Aktionaere. KEIN zusaetzlicher
        // Netzabruf — fts.annualCash traegt das komplette Cash-Flow-Modul bereits (Z.~1515),
        // es wurden bisher nur SBC/Capex/D&A daraus gelesen.
        // Schluesselnamen VERIFIZIERT gegen die Bibliotheks-Typen, nicht geraten:
        // node_modules/yahoo-finance2/script/src/modules/fundamentalsTimeSeries.schema.js,
        // Definition FundamentalsTimeSeriesCashFlowResult (Z.1339-1802) fuehrt
        // repurchaseOfCapitalStock (Z.1365), cashDividendsPaid (Z.1425) und
        // netCommonStockIssuance (Z.1443) — alle drei camelCase, alle im cash-flow-Modul.
        // _ftsValue probiert zusaetzlich die snake_case-Variante der Edge-Nodes.
        ftsAnnualRepurchase = _ftsExtractByYear(fts.annualCash, ['repurchaseOfCapitalStock']);
        ftsAnnualDividendsPaid = _ftsExtractByYear(fts.annualCash, ['cashDividendsPaid']);
        ftsAnnualNetCommonStockIssuance = _ftsExtractByYear(fts.annualCash, ['netCommonStockIssuance']);
        // Tag-90: Quarterly NetIncome (8-Quarter-Earnings-Stability)
        // Tag 561: Drei-Schluessel-Lesung wie die Jahres-Seite — Volltext an _mapFTSQuarterlyNI.
        ftsQuarterlyNI = _mapFTSQuarterlyNI(fts.quarterlyFin);
        // 06.09.2026: fuehrende leere Quartale (Ende ohne Umsatz/GP/OpInc/NI) verwerfen — Buendel und
        // NI-Reihe im Gleichschritt, VOR dem Cache-Write, damit der Cache den getrimmten Stand traegt.
        _ftsLeadingEmptyDropped += _dropLeadingEmptyQuarters(ftsQuarterly, ftsQuarterlyNI);
        // Tag 1391: an annual-only row (basis 'annual') has no quarter to compare; its period
        // checks are the annual regression guard before the write and the counters after it.
        if (staleQuarterSelected && reloadSelected.get(stock.ticker).basis !== 'annual' && fts._quarterlySucceeded) {
          const yahooEnd = reload.latestReportedQuarter({ timeseries: { ...ftsQuarterly, netIncomeQ: ftsQuarterlyNI } }, Date.now());
          if (reloadOnly) {
            // Compare the actual merge winner before writing either snapshot or cache.
            const proposed = _mergeQuarterBundle(canonical.timeseries, { ...ftsQuarterly, netIncomeQ: ftsQuarterlyNI });
            const proposedEnd = reload.latestReportedQuarter({ timeseries: proposed }, Date.now());
            if (!proposedEnd || proposedEnd < reloadSelected.get(stock.ticker).end) {
              reloadStats.fetch_failed++;
              return await reloadFailed('Quarterly history empty or older than stored');
            }
          }
          if (!yahooEnd || reload.quarterAgeDays(yahooEnd, Date.now()) > reloadConfig.maxQuarterAgeDays) reloadStats.still_old_yahoo++;
        }
        // F-DP-005: detect partial FTS result — any module that returned empty array
        const ftsPartial = (
          (fts.annualFin || []).length === 0 ||
          (fts.quarterlyFin || []).length === 0 ||
          (fts.annualCash || []).length === 0 ||
          (fts.annualBs || []).length === 0
        );
        // Stage only. A rejected answer must never poison the next full pull.
        // P3-5: a carried, blocked or balance-sheet-fallback series is never cached; a later local cache hit would replay it
        // without the counters. Normal days (answer with averages) have all three flags off and cache as before.
        const sharesOutageSeries = pendingSharesTally.carried || pendingSharesTally.blocked || pendingSharesTally.balanceFallback;
        // Same rule for a revenue-outage bundle: a later local cache hit would replay it without its stored context.
        if (!pendingRevenueTally.length && !ftsFailure.failedSeries && !ftsFailure.allEmpty && !sharesOutageSeries) pendingFTSCache = JSON.parse(JSON.stringify({ partial: ftsPartial, payload: {
            quarterlyFetchedAt, quarterlyClockSource, ftsPeriods,
            ftsAnnual, ftsQuarterly, ftsBalance, ftsAnnualSBC, ftsAnnualCapex, ftsAnnualRnD,
            ftsQuarterlyNI, ftsAnnualSGA, ftsAnnualDepreciation, ftsAnnualShares,
            ftsAnnualSharesBasic, ftsAnnualRepurchase, ftsAnnualDividendsPaid, ftsAnnualNetCommonStockIssuance
          } }));
        if (ftsPartial) canonical._ftsPartial = true;
      }
      // audit F-A-2026-06-21: the FTS-vs-quoteSummary merge below was 7 copies of
      // the same per-field "FTS wins iff it has more data" comparison, each with a
      // slightly different filter predicate (count vs length) and override
      // condition — the structural source of the year-index-drift bug class
      // (annualGP even used a bare .length>0, NOT the non-null count its siblings
      // use). Extracted into two helpers so every field uses identical semantics.
      // Failure mode prevented: divergent per-field predicates silently letting a
      // sparser FTS array overwrite a richer QS array (or vice-versa), drifting
      // the year index between annualRev / annualOpInc / annualGP / annualNetIncome.
      //
      // _nonNullCount steht seit T142 auf Modul-Ebene (s. oben bei _ftsExtractByYear) —
      // dieselbe Funktion, dieselben Semantiken, jetzt auch fuer die Ausschuettungs-Wache.
      // mergePreferRicher: returns ftsArr iff it is strictly richer than qsArr.
      //   mode:'count'  → compare non-null element counts (preserves null-placeholder
      //                   year alignment; the correct default for value series).
      //   mode:'length' → compare raw array lengths (legacy behaviour for series
      //                   where mapFTSToAnnual emits no null placeholders).
      const mergePreferRicher = (qsArr, ftsArr, opts) => {
        const mode = (opts && opts.mode) || 'count';
        if (mode === 'length') {
          return (ftsArr || []).length > 0 ? ftsArr : qsArr;
        }
        return _nonNullCount(ftsArr) > _nonNullCount(qsArr) ? ftsArr : qsArr;
      };
      // audit/fix F2 (2026-06-25): the annual INCOME bundle (Rev/OpInc/GP/NI) must
      // come from ONE source. Previously annualRev (mergePreferRicher), annualOpInc
      // (its own non-null compare), annualGP (mergePreferRicher) and annualNetIncome
      // (its own compare) each picked QS-vs-FTS INDEPENDENTLY by non-null count.
      // EQUAL count does NOT imply equal year anchor: QS is ~4yr anchored at the
      // latest FY (e.g. FY2025) while FTS is ~5yr anchored one year earlier (FY2024).
      // So grossMargin[0]=annualGP[0]/annualRev[0] could divide a QS gross profit
      // (FY2025) by an FTS revenue (FY2024) — different fiscal years. Mirror the
      // mergeQuarterTriplet pattern: decide ONCE off the revenue array's non-null
      // count (tiebreak on total bundle density so an equal-revenue tie still
      // resolves deterministically toward the richer overall source), then move all
      // four arrays from the SAME source together. Null placeholders within each
      // array are preserved (no filtering) so positional year-alignment survives.
      // FTI-Beschluss 02.09.2026 (FN-1/FN-6): die Regel steht als _incomeBundleDensity /
      // mergeAnnualIncomeBundle auf MODUL-Ebene (oben bei _nonZeroCount) — der Waechter
      // fuehrt sie aus, statt sie nachzubauen. Verhalten hier unveraendert bis auf den
      // Zaehler: Dichte jetzt _nonZeroCount, wie auf der Quartalsseite seit Tag 559.

      // Override leere annual-Arrays aus quoteSummary mit FTS-Daten wenn FTS welche hat.
      // audit/fix F2 (2026-06-25): single-source the whole income bundle.
      // Bug 21 (audit 2026-07-03): the FTS-anchored side-series (annualSBC/Capex/
      // RnD/SGA/Depreciation) and annualBalance are ALWAYS set from FTS below,
      // but the income bundle here can be won by QS. QS is ~4yr anchored at the
      // latest FY while FTS is ~5yr anchored one year earlier (documented ~line
      // 2086). When QS wins, positional readers (axes/overview/lamps zip index-
      // for-index) then pair e.g. SBC(FTS-FY2024) with Rev(QS-FY2025) — a fiscal-
      // year mismatch. Each FTS module needs its own offset against the winner.
      let _incomeWinnerIsQS = false;
      let _ftsAnnualShifts = { income: 0, cash: 0, balance: 0 };
      let _incomePeriodMerged = false;
      const qsPeriods = {
        income: _statementPeriods(yahoo.incomeStatementHistory?.incomeStatementHistory, '12M', canonical.meta.reportingCurrency, asOf, 'endDate'),
        cash: _statementPeriods(yahoo.cashflowStatementHistory?.cashflowStatements, '12M', canonical.meta.reportingCurrency, asOf, 'endDate'),
        balance: _statementPeriods(yahoo.balanceSheetHistory?.balanceSheetStatements, 'instant', canonical.meta.reportingCurrency, asOf, 'endDate'),
        quarter: _statementPeriods(yahoo.incomeStatementHistoryQuarterly?.incomeStatementHistory, '3M', canonical.meta.reportingCurrency, asOf, 'endDate'),
      };
      canonical.meta.statementPeriods = {};
      const setPeriods = (field, block, periods) => {
        const values = block[field] || [];
        const knownEnds = block[field + 'Ends'] || (field === 'netIncomeQ' ? block.revenueQEnds : undefined);
        const matched = Array.isArray(knownEnds)
          ? knownEnds.map(end => (periods || []).find(p => end && p?.end === end) || null)
          : (periods || []).slice(0, values.length);
        if (field !== 'netIncomeQ') block[field + 'Ends'] = Array.from({ length: values.length }, (_, i) => matched[i]?.end || knownEnds?.[i] || null);
        canonical.meta.statementPeriods[field] = values.length ?
          Array.from({ length: values.length }, (_, i) => matched[i] || null) : (periods || []).slice();
      };
      {
        const _qsIncome = {
          _periods: qsPeriods.income,
          annualRevEnds: canonical.annual.annualRevEnds,
          annualGPEnds: canonical.annual.annualGPEnds,
          annualOpIncEnds: canonical.annual.annualOpIncEnds,
          annualNetIncomeEnds: canonical.annual.annualNetIncomeEnds,
          annualCostOfRevenue: canonical.annual.annualCostOfRevenue,
          annualRev: canonical.annual.annualRev,
          annualOpInc: canonical.annual.annualOpInc,
          annualGP: canonical.annual.annualGP,
          annualNetIncome: canonical.annual.annualNetIncome,
        };
        const _ftsIncome = {
          _periods: ftsPeriods.income,
          annualRevEnds: ftsAnnual.annualRevEnds,
          annualGPEnds: ftsAnnual.annualGPEnds,
          annualOpIncEnds: ftsAnnual.annualOpIncEnds,
          annualNetIncomeEnds: ftsAnnual.annualNetIncomeEnds,
          annualCostOfRevenue: ftsAnnual.annualCostOfRevenue,
          annualRev: ftsAnnual.annualRev,
          annualOpInc: ftsAnnual.annualOpInc,
          annualGP: ftsAnnual.annualGP,
          annualNetIncome: ftsAnnual.annualNetIncome,
        };
        const _winner = mergeAnnualIncomeBundle(_qsIncome, _ftsIncome);
        _incomePeriodMerged = _winner._periodMerged === true;
        const conflicts = (_qsIncome.annualRevEnds || []).flatMap((end, i) => {
          const j = (ftsAnnual.annualRevEnds || []).indexOf(end);
          const q = _qsIncome.annualRev[i]?.value, f = ftsAnnual.annualRev[j]?.value;
          const reference = _winner === _ftsIncome ? f : q;
          return end && j >= 0 && Number.isFinite(q) && Number.isFinite(f) && Math.abs(q - f) > Math.abs(reference) * 0.005
            ? [{ end, quoteSummary: q, fts: f }] : [];
        });
        if (conflicts.length) {
          canonical.meta.annualIncomeConflicts = conflicts;
          canonical.meta.annualIncomeGapReason = 'conflicting-revenue-basis';
          _log('WARN', `${stock.ticker}: Jahresabschluss-Konflikt; vollstaendiges ${_winner === _ftsIncome ? 'FTS' : 'quoteSummary'}-Buendel beibehalten (${conflicts.map(r => r.end).join(', ')})`);
        }
        // Tag 1391: the annual series stay exactly the merge winner's. A strictly newer fiscal
        // year of the other bundle is only recorded (native revenues, G2: source named); the
        // annual growth leg alone reads it, and only without a quarterly year-over-year pair.
        const _newerYear = (_winner === _qsIncome || _winner === _ftsIncome)
          ? _newerAnnualYear(_winner, _winner === _qsIncome ? _ftsIncome : _qsIncome) : null;
        if (_newerYear) {
          canonical.meta.annualRevNewerYear = { ..._newerYear, source: _winner === _ftsIncome ? 'quoteSummary' : 'fts' };
          _log('INFO', `  ${stock.ticker}: neueres Geschaeftsjahr ${_newerYear.end} aus ${canonical.meta.annualRevNewerYear.source} vermerkt (nur fuer das Jahresbein des Umsatzwachstums)`);
        } else {
          // A record that vanishes while its year is still missing from the series moves the
          // annual growth leg back one fiscal year: say so.
          const prev = _parsedSnapshot && _parsedSnapshot.meta && _parsedSnapshot.meta.annualRevNewerYear;
          if (prev && !(canonical.annual.annualRevEnds || []).includes(prev.end)) {
            _log('WARN', `  ${stock.ticker}: neueres Geschaeftsjahr ${prev.end} nicht mehr bestaetigt (Jahresbein faellt auf das gespeicherte Jahr zurueck)`);
          }
        }
        _incomeWinnerIsQS = (_winner === _qsIncome);
        // Cash flow and balance may lag income by different numbers of years.
        // Use a proved slot in the winner's dated window, preserving older history.
        // A dated but unmatched end never becomes a guessed one-year shift.
        const winnerEnds = _winner.annualRevEnds || [];
        const moduleShift = (module, values, fallbackEnds = []) => {
          const periods = ftsPeriods[module] || [];
          const ends = periods.length ? periods.map(p => p?.end) : fallbackEnds;
          const newest = ends.filter(Boolean).sort().pop();
          if (Date.parse(newest) - Date.parse(winnerEnds[0]) > FISCAL_YEAR_STEP_DAYS.max * 86400000) return null;
          if (!_incomeWinnerIsQS) return 0;
          if (newest) {
            if (!winnerEnds[0] || newest >= winnerEnds[0]) return 0;
            return Math.max(0, winnerEnds.indexOf(newest) - ends.indexOf(newest));
          }
          // Only undated modules retain the conservative legacy window rule.
          return _incomeWinnerIsQS && (values || []).length > (_winner.annualRev || []).length ? 1 : 0;
        };
        _ftsAnnualShifts = {
          income: moduleShift('income', ftsAnnual.annualRev, ftsAnnual.annualRevEnds),
          cash: moduleShift('cash', ftsAnnualSBC, ftsAnnual.annualOCFEnds),
          balance: moduleShift('balance', ftsBalance),
        };
        // Tag 206f: move siblings WITHOUT filtering nulls — null placeholders keep
        // annualOpInc[i]/annualNetIncome[i] aligned with annualRev[i] by fiscal year
        // (a bank's [3,null,2,null] OpInc must stay 4-long, not collapse to [3,2]).
        // A10-Nachzug Jahresseite (23.08.): Werte UND ihre Perioden-Enden in EINEM
        // Schritt — sonst kann der Tausch die Enden vergessen und ein falsches Jahr an
        // einen fremden Wert heften. Details in _applyAnnualIncomeWinner.
        _applyAnnualIncomeWinner(canonical.annual, _winner, _incomeWinnerIsQS);
        const periods = _winner._periods;
        for (const field of ['annualRev', 'annualGP', 'annualOpInc', 'annualNetIncome']) {
          setPeriods(field, canonical.annual, periods);
        }
        _stampCarriedRevenue(canonical.annual.annualRev, canonical.meta.statementPeriods, 'annualRev', ftsAnnual._revenueFill);
        // Tag 203: when the FTS bundle wins and actually carries OpInc, that OpInc is
        // Yahoo data — record provenance. If QS wins (or FTS OpInc is empty)
        // leave opIncSource as mapYahooToCanonical set it; the post-merge sector-aware
        // fallback below re-derives a margin-based OpInc when the winner left it empty.
        // A1/K1.2 (Urteil T164, ENTSCHIED 15): 'native' -> 'yahoo-adjusted', siehe Mapper oben.
        if (_winner !== _qsIncome &&
            (ftsAnnual.annualOpInc || []).some(v => v != null && (typeof v !== 'object' || v.value != null))) {
          if (canonical.meta) canonical.meta.opIncSource = 'yahoo-adjusted';
        }
        // FN-3 + FN-2: Marker auf den GEWINNER korrigieren und erst DANN zaehlen. Der
        // Mapper hat den Marker aus der QS-Sicht gesetzt; gewinnt das FTS-Buendel, ist
        // dessen (ggf. genullte) Reihe die gespeicherte. FTI ist der Lehrfall: QS wurde
        // genullt, FTS gewinnt, und FTS' annualGP ist beim Anbieter ECHT leer — die Zeile
        // darf den Marker also NICHT tragen, sonst behauptete sie eine Loeschung, die
        // nicht im Snapshot steht. UMAC/ASTS umgekehrt: QS gewinnt (revNN entscheidet vor
        // der Dichte), die genullte QS-Reihe wird gespeichert -> Marker.
        if (canonical.meta) {
          const _gpZeroYears = _gpZeroCodingOfWinner(
            _winner === _ftsIncome, ftsAnnual._gpZeroCodingYears, canonical.meta.gpZeroCodingYears);
          canonical.meta.gpZeroCodingYears = _gpZeroYears;
          canonical.meta.gpZeroCodingNulled = _gpZeroYears > 0;
          if (_gpZeroYears > 0) _recordGpZeroCoding(stock.ticker, canonical.meta.sector);
        }
        // A' (05.09.2026): Bruttogewinn aus Umsatz − COGS des GEWINNER-Buendels, nur wo er fehlt
        // oder 0-kodiert ist. COGS reist mit dem Buendel (dieselben Zeilen wie annualRev), ein
        // Cache-Treffer ohne annualCostOfRevenue liefert [] und damit keine Ableitung (fail-closed).
        const _cogsWinner = _winner.annualCostOfRevenue;
        canonical.annual.annualCostOfRevenue = Array.isArray(_cogsWinner) ? _cogsWinner : [];
        const _gpAbl = _deriveGrossProfitFromCogs(canonical.annual.annualRev, canonical.annual.annualGP, canonical.annual.annualCostOfRevenue);
        // Ein Laengen-Mismatch ist ab hier nur noch ueber einen Cache-Treffer ohne COGS oder eine
        // fremde Reihe moeglich — sichtbar machen, statt "0 abgeleitet" mit "nichts zu tun" zu verwechseln.
        if (canonical.annual.annualCostOfRevenue.length !== canonical.annual.annualRev.length) {
          _gpDerivedSkipped++;
          _log('INFO', `  ${stock.ticker}: GP-Ableitung uebersprungen — COGS-Reihe (${canonical.annual.annualCostOfRevenue.length}) und Umsatz-Reihe (${canonical.annual.annualRev.length}) ungleich lang`);
        }
        if (canonical.meta) {
          if (_gpAbl.derived > 0) {
            canonical.meta.gpSource = GP_DERIVED_SOURCE;
            canonical.meta.gpDerivedYears = _gpAbl.derived;
            _gpDerivedRows++;
          }
          if (_gpAbl.rejected > 0) {
            canonical.meta.gpDerivedRejected = _gpAbl.rejected;
            _gpDerivedRejected++;
            _log('WARN', `  ${stock.ticker}: GP-Ableitung abgelehnt in ${_gpAbl.rejected} Jahr(en) — COGS > Umsatz, annualGP bleibt null`);
          }
        }
      }
      // Shift each module's values and, below, its own period evidence together.
      // F-1 distributions share the cash-flow offset; RnD and SGA share income.
      ftsBalance            = _realignFtsAnchoredSeries(ftsBalance, _ftsAnnualShifts.balance);
      ftsAnnualSBC          = _realignFtsAnchoredSeries(ftsAnnualSBC, _ftsAnnualShifts.cash);
      ftsAnnualRnD          = _realignFtsAnchoredSeries(ftsAnnualRnD, _ftsAnnualShifts.income);
      ftsAnnualSGA          = _realignFtsAnchoredSeries(ftsAnnualSGA, _ftsAnnualShifts.income);
      ftsAnnualDepreciation = _realignFtsAnchoredSeries(ftsAnnualDepreciation, _ftsAnnualShifts.cash);
      ftsAnnualRepurchase             = _realignFtsAnchoredSeries(ftsAnnualRepurchase, _ftsAnnualShifts.cash);
      ftsAnnualDividendsPaid          = _realignFtsAnchoredSeries(ftsAnnualDividendsPaid, _ftsAnnualShifts.cash);
      ftsAnnualNetCommonStockIssuance = _realignFtsAnchoredSeries(ftsAnnualNetCommonStockIssuance, _ftsAnnualShifts.cash);
      // Tag-28: annualBalance aus FTS überschreiben wenn FTS mehr nicht-null Werte hat
      // F-DQ-011: extend usability check to include Tag 211l fields so FTS rows that
      // carry accountsReceivable/currentAssets/currentLiabilities/totalLiabilities/netPPE
      // (but lack legacy totalDebt/totalCash/totalAssets) are still counted as usable.
      // Without this, QS can win even though FTS is richer in Tag 211l data.
      // F-001 fix: guard `r != null` first. mapFTSToBalance pushes explicit null
      // placeholder rows for all-empty balance years (year-alignment), and a plain
      // `r.totalDebt` deref on those threw "Cannot read properties of null (reading
      // 'totalDebt')" — the [mapper-bug] that silently dropped the whole ticker's
      // snapshot. Short-circuit on null so placeholder rows count as not-usable.
      // T200: die Entscheidung steht jetzt auf Modul-Ebene (chooseAnnualBalance) — EINE
      // Regel, vom Waechter ausgefuehrt statt nachgebaut. Neu daran ist nur der
      // Schema-Zweig; die Zaehlung entscheidet unveraendert, wenn beide Reihen dieselbe
      // Feldklasse tragen koennen.
      {
        const _bal = chooseAnnualBalance(canonical.annual.annualBalance, ftsBalance);
        canonical.annual.annualBalance = _bal.rows;
        setPeriods('annualBalance', canonical.annual, _bal.rows === ftsBalance ?
          _realignFtsAnchoredSeries(ftsPeriods.balance, _ftsAnnualShifts.balance) : qsPeriods.balance);
        if (_bal.reason === 'schema-fts') {
          _balanceSchemaWins++;
          _log('INFO', `  ${stock.ticker}: Bilanzreihe nach Schema-Regel aus FTS (${_bal.ftsUsable} `
            + `brauchbare Zeilen) statt nach Zaehlung aus quoteSummary (${_bal.qsUsable}) — die `
            + 'quoteSummary-Reihe kann currentAssets & Co. nicht tragen (T200).');
        }
      }
      // Tag-43: annualSBC aus FTS hinzufügen
      canonical.annual.annualSBC = ftsAnnualSBC;
      // Bug #25: annualRnD war nie geschrieben — reinvestment-rate nutzte immer nur Capex
      // Tag 202: prefer FTS-extracted RnD only when it has strictly more non-null
      // entries than the quoteSummary-derived RnD already on canonical.annual.
      // Yahoo FTS `financials` omits researchAndDevelopment for many large caps
      // (ASML, V, MA, MSFT, NVDA, GOOG observed) — without this guard the FTS
      // empty-array overwrites the legacy isHist values and (Capex+0)/OCF stays
      // below the 20% reinvestment-rate gate.
      const qsRnDNonNull = (canonical.annual.annualRnD || []).filter(v => v != null).length;
      const ftsRnDNonNull = (ftsAnnualRnD || []).filter(v => v != null).length;
      if (ftsRnDNonNull > qsRnDNonNull) {
        canonical.annual.annualRnD = ftsAnnualRnD;
      } else if (qsRnDNonNull === 0 && (ftsAnnualRnD || []).length > 0) {
        // Both empty/null — keep FTS shape for downstream length-alignment.
        canonical.annual.annualRnD = ftsAnnualRnD;
      }
      // else: keep canonical.annual.annualRnD as set by mapYahooToCanonical (quoteSummary).
      // Tag 211l: annualSGA + annualDepreciation surfacing — only set if non-empty,
      // mirrors the additive pattern used for annualSBC/annualCapex.
      //
      // T181 (Inbox-Fund, gemessen 2026-08-30): dieselbe Laengen-statt-Inhalt-Klasse wie
      // T142 zwanzig Zeilen weiter unten. `.length > 0` misst die LAENGE, waehrend der
      // Kommentar "only set if non-empty" den INHALT beansprucht. `_ftsExtractByYear`
      // schiebt fuer jedes Geschaeftsjahr ohne Zeile einen null-Platzhalter ein
      // (Bug-#26-Muster, Jahres-Ausrichtung), also lief `[null,null,null]` durch und
      // schrieb ein durchgehend leeres Feld ins Schema. Am Live-Bestand gemessen
      // (15.044 Snapshots mit annual-Block, Vintage 2026-08-29):
      //     annualSGA           1.138 Null-Reihen gegen 13.876 mit Werten
      //     annualDepreciation    849 Null-Reihen gegen 14.137 mit Werten
      //     annualShares           10 Null-Reihen gegen 15.009 mit Werten
      // Vereinigung 1.944 Snapshots, die Abdeckung behaupten, die es nicht gibt.
      //
      // REIHENFOLGE IST KONSTITUTIV: diese Wache darf erst stehen, NACHDEM die
      // SGA/Depr-Klausel aus dem Tag-226a-2-Melder entfernt ist (s. dort). Umgekehrt
      // erzeugt sie 51 dauerhafte Voll-Abruf-Schleifen. Mit beiden Schritten zusammen
      // gemessen: 149 schema-stale vorher, 149 nachher — netto +0.
      //
      // SCORE-NEUTRAL, nachgeprueft (dieselbe Kette wie T142): `norm()` in
      // src/scoring/snapshot.js liefert fuer ein fehlendes Feld [] und fuer
      // [null,null,null] lauter nulls, `presentValues()` macht aus beidem []. Der
      // `_arrLen`-Zaehler in methods/data-quality.js zaehlt nur finite Werte, also in
      // beiden Faellen 0. `field-coverage.js` zaehlt seit F-DQ-005 inhaltsbasiert
      // (`v.some(finite)`), nicht per Laenge. Die beiden laengen-sensitiven Leser
      // (overview.js ffoProxyGrowthYoY, lamps.js annualSharesSeries) sind
      // ERGEBNISgleich: ueber einer reinen Null-Reihe fallen sie ohnehin auf null.
      // Es aendert sich also nur die EHRLICHKEIT des Schemas.
      if (_nonNullCount(ftsAnnualSGA) > 0)          canonical.annual.annualSGA = ftsAnnualSGA;
      if (_nonNullCount(ftsAnnualDepreciation) > 0) canonical.annual.annualDepreciation = ftsAnnualDepreciation;
      // Tag 219: shares per year — see Tag 219c agent F4 fix. Unblocks
      // methods/buyback-yield.js + makes capital-allocation-quality 4/4.
      if (_nonNullCount(ftsAnnualShares) > 0)       canonical.annual.annualShares = ftsAnnualShares;
      // F-1: Ausschuettungs-Reihen, additiv wie SGA/Depreciation (nur setzen wenn nicht leer,
      // damit ein alter FTS-Cache kein leeres Feld ins Schema schreibt). Alle drei sind
      // WAEHRUNGS-Betraege und laufen deshalb — anders als annualShares (Stueckzahl, Z.767) —
      // korrekt durch die FX-Skalierung von snap.annual mit.
      //
      // T142 (Inbox-Fund, gemessen 2026-08-29, gefixt 2026-08-30): die Wache stand auf
      // `.length > 0` und damit auf der LAENGE, waehrend der Kommentar daneben "nur setzen
      // wenn nicht leer" beanspruchte — INHALT. `_ftsExtractByYear` gibt fuer jedes
      // Geschaeftsjahr ohne Cash-Flow-Zeile einen null-Platzhalter zurueck (Bug-#26-Muster,
      // Jahres-Ausrichtung), also lief `[null, null, null]` durch und schrieb ein
      // durchgehend leeres Feld ins Schema. Am Live-Bestand gemessen (15.046 Snapshots,
      // Vintage 2026-08-29): 6.842 x annualRepurchase, 2.272 x annualDividendsPaid,
      // 4.656 x annualNetCommonStockIssuance tragen genau diese Null-Reihen. Anwesenheit
      // behauptete damit Abdeckung, die es nicht gibt — dieselbe Laengen-statt-Inhalt-Klasse
      // wie F-NY-001 zwoelf Zeilen weiter unten und wie der annualRevEnds-Fund aus T134.
      //
      // SCORE-NEUTRAL, nachgeprueft: die drei Reihen haben ausser `norm()` keinen Leser
      // (repo-weit geprueft — `src/scoring/snapshot.js` FIELD_REGISTRY, sonst nichts), und
      // `norm()` liefert fuer ein fehlendes Feld `[]` und fuer `[null,null,null]` lauter
      // nulls; `presentValues()` macht aus beidem `[]`. `methods/data-quality.js` liest
      // keine der drei Reihen. Es aendert sich also nur die EHRLICHKEIT des Schemas.
      //
      // T142 meldete annualSGA/annualDepreciation/annualShares (drei Zeilen darueber) als
      // denselben Fehler, liess sie aber bewusst liegen, weil sie am Tag-226a-2-Melder
      // hingen. NACHGEZOGEN durch T181 (2026-08-30): erst die dort tote SGA/Depr-Klausel
      // aus dem Melder entfernt, dann dieselbe Wache gesetzt — netto +0 Voll-Abrufe.
      if (_nonNullCount(ftsAnnualRepurchase) > 0)              canonical.annual.annualRepurchase = ftsAnnualRepurchase;
      if (_nonNullCount(ftsAnnualDividendsPaid) > 0)           canonical.annual.annualDividendsPaid = ftsAnnualDividendsPaid;
      if (_nonNullCount(ftsAnnualNetCommonStockIssuance) > 0)  canonical.annual.annualNetCommonStockIssuance = ftsAnnualNetCommonStockIssuance;
      for (const field of ['annualSBC', 'annualDepreciation', 'annualRepurchase', 'annualDividendsPaid', 'annualNetCommonStockIssuance', 'annualSGA', 'annualShares', 'annualRnD']) {
        const fromQS = field === 'annualRnD' && canonical.annual.annualRnD !== ftsAnnualRnD;
        const module = ['annualSGA', 'annualRnD'].includes(field) ? 'income' : 'cash';
        const source = field === 'annualShares' ? ftsPeriods.shares : fromQS ? qsPeriods.income : ftsPeriods[module];
        setPeriods(field, canonical.annual, !fromQS && field !== 'annualShares'
          ? _realignFtsAnchoredSeries(source, _ftsAnnualShifts[module]) : source);
      }
      // Tag-90: quarterlyNI in timeseries
      // F-NY-001 (audit 2026-06-08): nulls were wrapped as {value:null}, so length-
      // based "computable" checks saw N entries that could be entirely empty. Keep
      // RAW null placeholders instead (Bug #26 pattern): positional alignment stays,
      // but finite-counting (_arrLen) and v!=null checks now see the truth.
      // Tag 559: die Zuweisung stand hier BEDINGUNGSLOS ("netIncomeQ kommt immer aus
      // FTS") und ist damit in das Quartals-Buendel unten gewandert — sie folgt jetzt
      // demselben Gewinner wie revenueQ/opIncQ/grossProfitQ.
      // audit/fix F2 (2026-06-25): annualGP and annualNetIncome are now moved as part
      // of the single-source income bundle above (alongside annualRev/annualOpInc) so
      // grossMargin / net-margin can never pair a QS gross/net with an FTS revenue from
      // a different fiscal year. (Previously these were two more independent per-array
      // non-null-count merges here — removed.)
      // audit/fix F2 (2026-06-25): bundle the FCF/OCF pair onto ONE source too. OCF and
      // FCF come from the SAME cash-flow rows (FCF often = OCF + capex), and consumers
      // like fcf-conversion zip annualFCF[i] against annualOCF[i] positionally — an
      // independent per-array merge could pick FCF from FTS and OCF from QS with
      // different year anchors. Decide once off OCF's non-null count (FCF density as
      // tiebreak) and move both together; null placeholders preserved for alignment.
      {
        const _qsCash = { annualFCF: canonical.annual.annualFCF, annualOCF: canonical.annual.annualOCF };
        const _ftsCash = { annualFCF: ftsAnnual.annualFCF, annualOCF: ftsAnnual.annualOCF };
        const _qsOcf = _nonNullCount(_qsCash.annualOCF);
        const _ftsOcf = _nonNullCount(_ftsCash.annualOCF);
        let _cashWinner;
        if (_ftsOcf !== _qsOcf) {
          _cashWinner = _ftsOcf > _qsOcf ? _ftsCash : _qsCash;
        } else {
          // OCF tie → break on FCF density; FTS only wins on strictly richer.
          _cashWinner = _nonNullCount(_ftsCash.annualFCF) > _nonNullCount(_qsCash.annualFCF) ? _ftsCash : _qsCash;
        }
        canonical.annual.annualFCF = _cashWinner.annualFCF;
        canonical.annual.annualOCF = _cashWinner.annualOCF;
        if (_cashWinner === _ftsCash) {
          canonical.annual.annualFCFEnds = _alignEnds(ftsAnnual.annualFCFEnds, _cashWinner.annualFCF);
          canonical.annual.annualOCFEnds = _alignEnds(ftsAnnual.annualOCFEnds, _cashWinner.annualOCF);
        }
        for (const field of ['annualFCF', 'annualOCF']) setPeriods(field, canonical.annual,
          _cashWinner === _ftsCash ? ftsPeriods.cash : qsPeriods.cash);
        // Missing OCF is reconstructed as FCF - Capex, so both must keep the cash winner's axis.
        const capexShift = _cashWinner === _qsCash || _ftsAnnualShifts.cash === null ? _ftsAnnualShifts.cash : 0;
        canonical.annual.annualCapex = _realignFtsAnchoredSeries(ftsAnnualCapex, capexShift);
        setPeriods('annualCapex', canonical.annual, _realignFtsAnchoredSeries(ftsPeriods.cash, capexShift));
      }
      if (_incomePeriodMerged) {
        // Positional consumers zip ALL annual series to income. A period-merged
        // income window requires actual date alignment, not the old one-year guess.
        const target = canonical.annual.annualRevEnds;
        for (const field of ['annualBalance', 'annualSBC', 'annualCapex', 'annualRnD', 'annualSGA',
          'annualDepreciation', 'annualShares', 'annualRepurchase', 'annualDividendsPaid',
          'annualNetCommonStockIssuance', 'annualFCF', 'annualOCF']) {
          const series = canonical.annual[field];
          if (!Array.isArray(series) || !series.length) continue;
          const dates = canonical.annual[field + 'Ends'] || [];
          const periods = canonical.meta.statementPeriods[field] || [];
          canonical.annual[field] = target.map(end => series[dates.indexOf(end)] ?? null);
          canonical.annual[field + 'Ends'] = target.slice();
          canonical.meta.statementPeriods[field] = target.map(end => periods[dates.indexOf(end)] || null);
        }
      }
      // F-010 (audit 2026-06-08): opIncQ/grossProfitQ must come from the SAME source
      // as revenueQ. Previously FTS opIncQ/grossProfitQ overwrote unconditionally —
      // when quoteSummary kept revenueQ, methods zipped QS revenue quarters against
      // FTS opInc quarters (different windows/lengths → wrong-quarter ratios). The
      // series move as one unit: FTS wins revenueQ → FTS siblings replace QS siblings
      // (even when empty, to avoid stale cross-source leftovers); QS keeps revenueQ →
      // QS siblings stay. Trade-off: a ticker whose opIncQ only exists in the losing
      // source goes incomputable instead of misaligned.
      //
      // Tag 559 (Interleaving-Wurzel Teil 2): netIncomeQ gehoert seither ins selbe
      // Buendel (es wurde vorher BEDINGUNGSLOS aus FTS gesetzt) und die Gewinner-
      // Zaehlung ist nicht mehr null-blind. Volltext-Begruendung an _mergeQuarterBundle
      // auf Modulebene — hier steht nur noch das Einsammeln der beiden Seiten.
      {
        const _qsQuarters = {
          revenueQ: canonical.timeseries.revenueQ,
          opIncQ: canonical.timeseries.opIncQ,
          grossProfitQ: canonical.timeseries.grossProfitQ,
          netIncomeQ: canonical.timeseries.netIncomeQ,
          revenueQEnds: canonical.timeseries.revenueQEnds,
          grossProfitQEnds: canonical.timeseries.grossProfitQEnds,
          opIncQEnds: canonical.timeseries.opIncQEnds,
        };
        const _ftsQuarters = {
          revenueQ: ftsQuarterly.revenueQ,
          opIncQ: ftsQuarterly.opIncQ,
          grossProfitQ: ftsQuarterly.grossProfitQ,
          // ftsQuarterlyNI stammt aus demselben `quarterlyFin`-Block wie
          // mapFTSToQuarterly und ist genauso newest-first gedreht → index-aligned.
          netIncomeQ: (ftsQuarterlyNI || []).map(v => v != null ? { value: v } : null),
          revenueQEnds: ftsQuarterly.revenueQEnds,
          grossProfitQEnds: ftsQuarterly.grossProfitQEnds,
          opIncQEnds: ftsQuarterly.opIncQEnds,
        };
        // _mergeQuarterBundle entscheidet die Quelle, bewegt alle sieben Reihen
        // zusammen und laesst NRB-SK-001 auf der Gewinner-Umsatzreihe laufen
        // (Volltext-Begruendung an der Funktion, Modulebene).
        const _qWinner = _mergeQuarterBundle(_qsQuarters, _ftsQuarters);
        canonical.timeseries.revenueQ = _qWinner.revenueQ;
        canonical.timeseries.opIncQ = _qWinner.opIncQ;
        canonical.timeseries.grossProfitQ = _qWinner.grossProfitQ;
        canonical.timeseries.netIncomeQ = _qWinner.netIncomeQ;
        canonical.timeseries.revenueQEnds = _qWinner.revenueQEnds;
        canonical.timeseries.grossProfitQEnds = _qWinner.grossProfitQEnds;
        canonical.timeseries.opIncQEnds = _qWinner.opIncQEnds;
        for (const field of ['revenueQ', 'opIncQ', 'grossProfitQ', 'netIncomeQ']) {
          setPeriods(field, canonical.timeseries, _qWinner._source === 'fts' ? ftsPeriods.quarter : qsPeriods.quarter);
        }
        _stampCarriedRevenue(canonical.timeseries.revenueQ, canonical.meta.statementPeriods, 'revenueQ', ftsQuarterly._revenueFill);
      }

      // Tag 203: post-FTS sector-aware OpInc fallback. After both quoteSummary
      // and FTS merges, if annualOpInc is still empty AND sector is Financial
      // Services, derive an estimate from operatingMargin × annualRev. Must run
      // BEFORE _convertSnapshotToUSD so the derived values are FX-converted
      // alongside the rest of annual.*. Idempotent — only fires when needed.
      // The fallback in mapYahooToCanonical already ran on quoteSummary fields,
      // but a partial FTS merge can leave annualOpInc shorter than annualRev;
      // this re-derivation guarantees a complete series when the metric exists.
      runLamp('opIncFinancialsFallback', canonical.meta, () => {
        const _postSector = canonical.meta && canonical.meta.sector;
        const _postRev = canonical.annual && canonical.annual.annualRev || [];
        const _postOpInc = canonical.annual && canonical.annual.annualOpInc || [];
        const _postOpIncNonNull = _postOpInc.filter(v => v != null && (typeof v !== 'object' || v.value != null)).length;
        const _postOpMarg = canonical.metrics && canonical.metrics.operatingMargin && canonical.metrics.operatingMargin.value;
        // operatingMargin.value is in percent (43.741); convert back to fraction.
        const _opMargFrac = (typeof _postOpMarg === 'number' && Number.isFinite(_postOpMarg)) ? _postOpMarg / 100 : null;
        // Tag 206f: accept both Financial Services and Financials variant (same fix as mapper line).
        const _postIsFinancial = (_postSector === 'Financial Services' || _postSector === 'Financials');
        if (_postOpIncNonNull === 0 && _postIsFinancial && _postRev.length > 0) {
          const _retry = _deriveOpIncForFinancials([], _postRev, _opMargFrac);
          if (_retry.values.length > 0 && _retry.source) {
            canonical.annual.annualOpInc = _retry.values;
            canonical.meta.opIncSource = _retry.source;
          }
        }
      });

      // audit/fix (A2 council+court+anchor-fixture, 2026-06-26): newest-quarter source-corruption LAMP.
      // Yahoo intermittently serves a corrupted newest quarter (confirmed 005930.KS: opIncQ[0]/revenueQ[0]
      // ~42.8% vs ~10% trailing, co-corrupting financialData TTM -> a bogus revenueGrowthYoY ~69%). Detecting
      // this internal physical inconsistency is a data-QUALITY concern (Loop A); values stay FAITHFUL and the
      // disposition (down-weight/exclude) is delegated to Loop B per the §6 boundary + ledger §4 — the
      // non-destructive _debtPartial / _quality.grade pattern (NOT value-nulling fcfMarginTTMSuppressed). The
      // within-quarter trigger uses NO annual data (immune to the annual-scaling/TTM-fallback bugs) and was
      // tuned on 2715 real snapshots: flags 005930.KS + SNDK with ZERO legitimate-cyclical leaks (MU/FRO/INSW/
      // DHT/AG/NGD/NVDA all clean). Ratios are FX-invariant, so running pre-conversion is equivalent. Known-
      // shape detector — limited recall by design (see lib/newest-qtr-guard.js + ledger §4).
      runLamp('newestQtrSuspect', canonical.meta, () => {
        const _nqs = detectNewestQtrSuspect(canonical.timeseries);
        if (_nqs.suspect && canonical.meta) {
          canonical.meta._newestQtrSuspect = true;
          canonical.meta._newestQtrSuspectReason = _nqs.reason;
        }
      });

      // Tag 134: single-pass USD conversion across marketCap + revenueTTM + all annual/quarterly series.
      // Must run AFTER FTS overrides (FTS values are also in reporting currency) and BEFORE mcap filter
      // (which compares against $1B USD floor). Fixes the structural currency mismatch where mcap was USD
      // but annual.* was local — silently corrupting fcf-yield, ev/ebitda, ROIC and every other ratio.
      // Befund A: der Wurf-Fall markiert fail-closed (_convertSnapshotToUSDGuarded), damit
      // das fxConversionFailed-Gate weiter unten greift statt einen halb umgerechneten
      // Snapshot als Erfolg zu schreiben.
      // ponytail: no age cap on the stored market cap; an old one can only withhold a row until its next full pull.
      if (canonical.meta && _parsedSnapshot && _parsedSnapshot.marketCap && _parsedSnapshot.marketCap.value > 0) canonical.meta.evPriorMarketCapUsd = _parsedSnapshot.marketCap.value;
      _convertSnapshotToUSDGuarded(canonical, (e) =>
        _log('WARN', `  FX conversion failed for ${stock.ticker}: ${e.message} — Snapshot wird als fx-unknown verworfen`));
      if (!Number.isFinite(canonical.marketCap && canonical.marketCap.value)) {
        results.push(preserveMissingMarketCap(outputDir, stock, asOf, 'yahoo_quoteSummary'));
        return;
      }

      // Annual-revenue currency-leak LAMP. Besides cross-currency leaks, T027 covers the
      // INFY class where reporting + trading both claim USD but annualRev remains INR-sized.
      // Runs after conversion so the envelope metadata is final. Non-destructive: values
      // stay FAITHFUL; only suspect flags are persisted and Loop B owns disposition.
      runLamp('annualCurrencyLeak', canonical.meta, () => {
        _applyCurrencyConsistencyGuard(canonical);
      });

      // F-DQ-002: skip tickers where FX conversion failed — mcap is in local currency and would
      // pass or fail the USD mcap filter incorrectly.
      // F-DQ-016: mirror the skipped-mcap pattern — delete stale snapshot so it doesn't
      // persist and get scored with wrong currency data. Track via results (status
      // 'fx-unknown') rather than failures[] so it doesn't inflate the CI fail-ratio.
      if (canonical.meta && canonical.meta.fxConversionFailed === true) {
        _log('INFO', `  ⊘ ${stock.ticker} skipped: fx-unknown (currency=${canonical.meta.reportingCurrencyOriginal})`);
        const fxFilename = safeSnapshotFilename(stock.ticker);
        const fxOutPath = path.join(outputDir, fxFilename);
        const deleteFailures = _removeStaleFiles([fxOutPath], stock.ticker);
        if (deleteFailures.length) {
          failures.push({ ticker: stock.ticker, error: 'fx-unknown stale snapshot removal failed: ' + deleteFailures[0].error });
          results.push({ ticker: stock.ticker, status: 'failed-delete', reason: deleteFailures[0].error });
          return;
        }
        results.push({ ticker: stock.ticker, status: 'fx-unknown', reason: `currency=${canonical.meta.reportingCurrencyOriginal}` });
        return;
      }

      // T322: ADS lines Yahoo prices with the ordinary share count. After FX conversion, before
      // the mcap floor. Raw quote price = USD for every ADS line in the hand table.
      _applyAdsHandTable(canonical, stock.ticker, _y(yahoo.price, 'regularMarketPrice'));

      // Tag-87a: MarketCap-Filter — skip Stocks außerhalb Karl's Mid/Large-Cap-Range
      // Tag 170 (reverted): $1B min — Mid-Cap coverage preserved per user decision.
      const MIN_MCAP = MIN_MCAP_USD;   // env-configurable (MIN_MCAP_USD), default $800M
      const MAX_MCAP = Infinity;       // Tag 101: kein Mega-Cap-Cut mehr
      const mcapVal = canonical.marketCap && canonical.marketCap.value;
      // B5: keep missing observations separate from measured size exclusions.
      if (!Number.isFinite(mcapVal)) {
        results.push(preserveMissingMarketCap(outputDir, stock, asOf, 'yahoo_quoteSummary'));
        return;
      }
      const mcapOutOfRange = mcapVal < MIN_MCAP || mcapVal > MAX_MCAP;
      if (mcapOutOfRange) {
        const reason = mcapVal < MIN_MCAP ? `mcap=${(mcapVal/1e9).toFixed(2)}B < $${formatSizeFloor(MIN_MCAP)}B (Small-Cap)` : `mcap=${(mcapVal/1e9).toFixed(0)}B > $${MAX_MCAP === Infinity ? 'Infinity' : (MAX_MCAP/1e12).toFixed(0)+'T'} (Mega-Cap)`;
        _log('INFO', `  ⊘ ${stock.ticker} skipped: ${reason}`);
        // Remove existing snapshot if was previously included
        const filename = safeSnapshotFilename(stock.ticker);
        const outPath = path.join(outputDir, filename);
        // Tag 134: also clean up the legacy un-sanitized name if it exists (migration step)
        const legacyFilename = `${stock.ticker.replace(/[^A-Z0-9.-]/gi, '_')}.json`;
        const legacyPath = path.join(outputDir, legacyFilename);
        // F-DP-035 (Tag 183): also clean up the 28-day FTS cache. Without this,
        // a ticker cycling around the $1B boundary gets fresh price mixed with
        // stale fundamentals when it bumps back above.
        const fundCachePath = path.join(__dirname, 'fundamentals-cache', filename);
        const deleteFailures = _removeStaleFiles(
          legacyFilename !== filename ? [outPath, legacyPath, fundCachePath] : [outPath, fundCachePath],
          stock.ticker);
        if (mcapVal < MIN_MCAP && !fs.existsSync(outPath) && !fs.existsSync(legacyPath)) {
          recordSizeExit(stock.ticker, mcapVal, MIN_MCAP, asOf, 'full-pull');
        }
        if (deleteFailures.length) {
          failures.push({ ticker: stock.ticker, error: 'mcap stale data removal failed: ' + deleteFailures.map(x => x.path + ': ' + x.error).join('; ') });
          results.push({ ticker: stock.ticker, status: 'failed-delete', reason });
          return;
        }
        if (mcapVal < MIN_MCAP) writeFloorExitCarrier(outputDir, stock, canonical.marketCap, MIN_MCAP, asOf,
          { time: yahoo.price?.quoteTimes?.marketCap, currency: _y(yahoo.price, 'currency'), rawValue: _y(yahoo.summaryDetail, 'marketCap') ?? _y(yahoo.price, 'marketCap') });
        results.push({ ticker: stock.ticker, status: 'skipped-mcap', reason });
        return;  // skip this stock
      }
      // Tag 133c: data-quality grade — A/B/C/D nach Anteil fehlender kritischer Felder.
      const previousHistory = _parsedSnapshot && yahooQ4.applyKnownCases(_parsedSnapshot).snapshot;
      if (previousHistory) {
        require('./lib/reload-history.js').preserveReloadHistory(canonical, previousHistory);
        const unsafeGaps = (canonical.meta.reloadHistoryGaps || []).filter(g => ['statement-basis-unverified', 'period-revised'].includes(g.reason));
        if (unsafeGaps.length) _log('WARN', `${stock.ticker}: Historische Werte mit abweichender Aussagebasis; ${unsafeGaps.length} Luecken mit Grund im Snapshot`);
      }
      // Wird in jeden Snapshot geschrieben; score-aggregator nutzt es optional (DATAQUALITY_ENFORCE=1).
      try { canonical._quality = gradeSnapshot(canonical); }
      catch (e) {
        // F-DP-045 (Tag 182): previously the exception was swallowed and grade=D
        // attributed to "data quality" — masking grader bugs as missing data.
        // Log the actual error message so a grader regression becomes visible
        // instead of presenting as a wave of bad-data tickers.
        _log('WARN', `gradeSnapshot threw for ${stock.ticker}: ${e.message}`);
        canonical._quality = {
          grade: 'D', nanRatio: 1.0,
          missingFields: ['<grade-error: ' + e.message + '>'],
          computedAt: new Date().toISOString()
        };
      }

      // audit F-A-2026-06-21: emit a snapshot-level count of how many annual-
      // balance years carry an absence-as-zero (partial) totalDebt. The per-row
      // _debtPartial flag alone forces every downstream method to opt in to
      // notice the understatement; a meta-level tally lets score-aggregator
      // tier-cap on the magnitude of the gap without re-walking the array.
      // Failure mode prevented: leverage-based scores silently trusting
      // understated totalDebt across multiple years with no aggregate signal.
      runLamp('debtUnderstatedTally', canonical.meta, () => {
        const _bal = (canonical.annual && canonical.annual.annualBalance) || [];
        const _understatedYears = _bal.filter(b => b && b._debtPartial === true).length;
        if (_understatedYears > 0) {
          canonical.meta = canonical.meta || {};
          canonical.meta._debtUnderstatedYears = _understatedYears;
        }
      });

      const filename = safeSnapshotFilename(stock.ticker);
      const outPath = path.join(outputDir, filename);
      // Tag 134: migrate from legacy un-sanitized name (one-time)
      const legacyFilename = `${stock.ticker.replace(/[^A-Z0-9.-]/gi, '_')}.json`;
      if (legacyFilename !== filename) {
        const legacyPath = path.join(outputDir, legacyFilename);
        if (fs.existsSync(legacyPath)) { try { fs.unlinkSync(legacyPath); } catch (e) {} }
      }
      // F-DP-047 (Tag 192): atomic snapshot write. Vorher: direct writeFileSync
      // konnte unter SIGTERM (CI cancel @165min) eine truncated snapshot-Datei
      // hinterlassen; nächste Pull-Runde liest dann eine korrupte JSON beim
      // price-only-Check (line 801 _priceOnlyUpdate) und wirft, was die teure
      // full-pull-Branch trotz noch-frischer Daten triggert.
      // Tag 232c-6 (audit F-PF-002 HIGH): drop the 2-indent — same rationale
      // as the price-only write above. Full-pull is the slow path (~2s/ticker
      // with retries) so the stringify savings are smaller percentage-wise
      // here, but consistent format across all snapshot writes simplifies
      // downstream parsing assumptions and prevents the 267-MB methods-report
      // class of regressions (Tag 220b).
      // audit/fix F3 (2026-06-25): stamp the SEPARATE full-pull clock here — this is
      // the only point a full pull (fresh annual/metrics/FTS) actually lands on disk.
      // _priceOnlyUpdate NEVER writes this field, so it records the true age of the
      // fundamentals (not the daily-reset meta.asOf), and the eligibility gate uses it
      // to force a full refresh every FUNDAMENTALS_REFRESH_DAYS.
      // Nachzug Tag 622 (Review-Fund HOCH): fundamentalsAsOf wird IMMER gestempelt
      // (Tag 621 loeschte es bei leeren FTS-Serien, was folgenlos blieb — beide
      // Verbraucher fielen dann auf den ebenso frischen fetchedAt zurueck). Die
      // Unvollstaendigkeit steht jetzt als eigenes Flag daneben: Alt-Snapshots ohne
      // Flag verhalten sich unveraendert, und ein spaeterer Vollabruf mit echten
      // FTS-Serien baut canonical.meta neu auf, das Flag verschwindet also von selbst.
      canonical.meta = canonical.meta || {};
      canonical.meta.fundamentalsAsOf = canonical.meta.asOf || new Date().toISOString();
      if (quarterlyFetchedAt) canonical.meta.fundamentalsTimeseriesFetchedAt = quarterlyFetchedAt;
      canonical.meta.fundamentalsTimeseriesClockSource = quarterlyClockSource;
      if (_allFtsSeriesEmpty) canonical.meta.fundamentalsIncomplete = true;
      // A held packet goes through both retention guards below: they would keep the old figures without a count.
      const reportingHold = canonical.meta._reportingCcyHandTableConflict;
      if (reportingHold) keepHoldClock(canonical.meta, _parsedSnapshot && _parsedSnapshot.meta);
      // Tag 1391: fingerprint the stored newest annual revenue the record was measured against
      // (final value after FX, hand tables and reload history). The annual growth leg reads the
      // record only while annualRev[0] still carries exactly this value - no period ends needed.
      // Codex review 04.12.2026 (P1): set before the reload period checks below, which read the annual leg through it;
      // set after them, a valid newer fiscal year read as missing and the reload was rejected as 'shown growth period regressed'.
      if (canonical.meta.annualRevNewerYear) {
        const r0 = canonical.annual.annualRev?.[0];
        canonical.meta.annualRevNewerYear.priorStored = (r0 != null && typeof r0 === 'object' ? r0.value : r0) ?? null;
      }
      if (reloadOnly && !reportingHold) {
        const annualEnd = a => (a?.annualRevEnds || []).filter((end, i) => end &&
          Number.isFinite(a.annualRev?.[i]?.value ?? a.annualRev?.[i]) && Date.parse(end) <= Date.now()).sort().pop() || null;
        const priorAnnualEnd = annualEnd(_parsedSnapshot.annual), nextAnnualEnd = annualEnd(canonical.annual);
        const priorQuarterEnd = reload.latestReportedQuarter(_parsedSnapshot, Date.now());
        const nextQuarterEnd = reload.latestReportedQuarter(canonical, Date.now());
        if ((priorAnnualEnd && (!nextAnnualEnd || nextAnnualEnd < priorAnnualEnd)) ||
            (priorQuarterEnd && (!nextQuarterEnd || nextQuarterEnd < priorQuarterEnd))) {
          reloadStats.fetch_failed++;
          return await reloadFailed('reported annual or quarterly period regressed');
        }
        // Class R (23.11.2026, 006800.KS): a reload whose newest quarter arrives without revenue moved the shown growth
        // back from Q2 2026 to fiscal 2025. A reload never makes the period of the shown revenue growth older.
        const shownEnd = s => { try { return require('./lib/rev-growth-basis.js').revGrowthLeg(yahooQ4.prepareSnapshot(s, { atPull: true })).periodEnd || null; }
          catch (e) { console.warn('::warning::' + stock.ticker + ' shown-growth guard skipped: ' + e.message); return null; } };
        const priorShown = shownEnd(_parsedSnapshot), nextShown = shownEnd(canonical);
        // Only a strictly older shown period counts; no growth at all after a fiscal-year change keeps the old behaviour.
        if (priorShown && nextShown && nextShown < priorShown) {
          reloadStats.fetch_failed++;
          return await reloadFailed('shown growth period regressed');
        }
      }
      if (reloadOnly && !reportingHold && require('./lib/reload-history.js').historyIsThinner(canonical, previousHistory)) {
        reloadStats.fetch_failed++;
        return await reloadFailed('shared-period fundamentals missing');
      }
      // Retaining an old schema or FX envelope would defeat those forced repairs.
      // A summary without finite cap exits earlier via the existing missing-cap path, before this guard.
      if (!reloadOnly && !staleSchema && !staleCurrency && !reportingHold && _parsedSnapshot) { // P137: ordinary full-pull period guard
        const prior = JSON.parse(_priorSnapshotText);
        const now = Date.now();
        let previousAnnualEnd = _rawAnnualEnd(prior, now);
        const nextAnnualEnd = _rawAnnualEnd(canonical, now);
        let previousQuarterEnd = _rawQuarterEnd(prior, now), nextQuarterEnd = _rawQuarterEnd(canonical, now);
        // The candidate already passed the at-pull hook. Only a raw regression needs exact confirmation.
        if (previousAnnualEnd && (!nextAnnualEnd || nextAnnualEnd < previousAnnualEnd)) {
          previousAnnualEnd = reload.latestPreparedAnnualRevenueEnd(prior, now);
        }
        if (previousQuarterEnd && (!nextQuarterEnd || nextQuarterEnd < previousQuarterEnd)) {
          previousQuarterEnd = reload.latestReportedQuarter(prior, now);
          nextQuarterEnd = reload.latestReportedQuarter(canonical, now);
        }
        const periodRegressed = (previousAnnualEnd && (!nextAnnualEnd || nextAnnualEnd < previousAnnualEnd)) ||
          (previousQuarterEnd && (!nextQuarterEnd || nextQuarterEnd < previousQuarterEnd));
        // Lane I finding 13.12.2026 (HAWK, EROC, ACCV, ADRX): a full pull can bring a newer quarter while Yahoo's shorter
        // window drops the year-ago quarters, so the newest period advances but the shown revenue growth falls back from
        // Q2 2026 to fiscal 2025 or vanishes. G31: the board never shows an older growth period than before. Same measure
        // as the reload guard (revGrowthLeg, the board's v1 leg). It counts only lost comparison data: the new record drops a
        // value of the pair the board showed; a lost growth counts only while the shown period itself still carries revenue.
        let shownRegression = null;
        if (!periodRegressed) {
          // Both records go through the at-pull steps (Q4 hand table, financial hand table, zero guard) on a copy, called
          // directly so no event is counted or printed a second time (tests/c10-q4-integration.test.js). The stored record
          // needs them too: a hand-table correction added since its pull must not read as a regression (review P2).
          const prepared = s => require('./lib/zero-financials-guard.js').applyZeroGuard(require('./lib/financial-known-cases.js')
            .applyFinancialCases(yahooQ4.applyKnownCases(JSON.parse(JSON.stringify(s))).snapshot).snapshot).snapshot;
          const shownLeg = s => { try { return require('./lib/rev-growth-basis.js').revGrowthLeg(prepared(s)); }
            catch (e) { console.warn('::warning::' + stock.ticker + ' full-pull shown-growth guard skipped: ' + e.message); return null; } };
          const before = shownLeg(prior), after = shownLeg(canonical);
          const beforeEnd = before && Number.isFinite(before.pct) ? before.periodEnd || null : null;
          const afterEnd = after && Number.isFinite(after.pct) ? after.periodEnd || null : null;
          const v = x => (x && typeof x === 'object' ? x.value : x);
          // Revenue present at a dated period of the leg's own basis (quarter series or fiscal years); 0 is padding (T2).
          // Presence only: a negative amount is a reported value (Codex review of 8cf792ebdc), not missing data.
          const has = x => Number.isFinite(v(x)) && v(x) !== 0;
          const revenueAt = (s, end, basis) => basis === 'year'
            ? (s?.annual?.annualRevEnds || []).some((e, i) => e === end && has(s.annual.annualRev?.[i]))
            : (s?.timeseries?.revenueQEnds || []).some((e, i) => e === end && has(s.timeseries.revenueQ?.[i]));
          if (beforeEnd && ['quarter', 'year'].includes(before.basis)) {
            const shownAt = before.sourcePeriodEnd || beforeEnd, comparedAt = before.sourcePriorPeriodEnd || before.priorPeriodEnd;
            // A regression counts when the new record drops a value of the pair the board showed (HAWK: the year-ago
            // quarter is gone) or brings no newer period with revenue at all (006800.KS pattern: the newest quarter arrives
            // without revenue). A newer statement with revenue beside an intact pair is a non-comparable period, such as a
            // fiscal-year change, and lands even when the growth goes empty (review P2).
            const pairLost = revenueAt(prior, shownAt, before.basis) && !!comparedAt && revenueAt(prior, comparedAt, before.basis) &&
              (!revenueAt(canonical, shownAt, before.basis) || !revenueAt(canonical, comparedAt, before.basis));
            const newerRevenue = [['timeseries', 'revenueQ'], ['annual', 'annualRev']].some(([g, k]) =>
              (canonical?.[g]?.[k + 'Ends'] || []).some((e, i) => typeof e === 'string' && e > beforeEnd && has(canonical[g][k]?.[i])));
            // Codex review of c914bc0c6c (P2): only missing data is held back. An empty newer period (003540.KS: the
            // newest quarter without revenue) is missing data; a comparison that new period facts make invalid (a
            // 3M statement corrected to 6M, every value still present, no newer period) is a correction and lands. An empty
            // newer period the stored record already had is no new loss either (Codex review of 8cf792ebdc).
            const emptyBefore = (g, k, e) => (prior?.[g]?.[k + 'Ends'] || []).some((x, i) => x === e && !has(prior[g][k]?.[i]));
            const newerEnd = [['timeseries', 'revenueQ'], ['annual', 'annualRev']].some(([g, k]) =>
              (canonical?.[g]?.[k + 'Ends'] || []).some(e => typeof e === 'string' && e > beforeEnd && !emptyBefore(g, k, e)));
            const lost = afterEnd ? afterEnd < beforeEnd : revenueAt(canonical, shownAt, before.basis);
            if (lost && revenueAt(prior, shownAt, before.basis) && (pairLost || (newerEnd && !newerRevenue))) {
              shownRegression = { previousShownEnd: beforeEnd, nextShownEnd: afterEnd };
            }
          }
        }
        // Retain the whole bundle if either dimension regresses, even when the other advances.
        if (periodRegressed || shownRegression) {
          // Old snapshots bypass the young-only repair probes above; never retain their broken envelope.
          const guardNeedsSchemaRepair = _existingSnapshotMissingTag211lFields(prior);
          const guardNeedsCurrencyRepair = _existingSnapshotMissingCurrencyNormalization(prior);
          if (vollPullAngefordert && !guardNeedsSchemaRepair && !guardNeedsCurrencyRepair && !manualPeriodRegressionWarnings.has(stock.ticker)) {
            manualPeriodRegressionWarnings.add(stock.ticker);
            console.warn(`::warning::${stock.ticker} full-pull period regression NOT blocked: manual full pull requested (voll_pull_ticker); quarter ${previousQuarterEnd} -> ${nextQuarterEnd}, annual ${previousAnnualEnd} -> ${nextAnnualEnd}`);
          } else if (!vollPullAngefordert && !guardNeedsSchemaRepair && !guardNeedsCurrencyRepair) {
            let event = _fullPeriodRegressions.find(r => r.ticker === stock.ticker);
            if (!event) {
              event = { ticker: stock.ticker, outcome: 'blocked', previousQuarterEnd, nextQuarterEnd,
                previousAnnualEnd, nextAnnualEnd, priceUpdated: false, reason: 'period-regression-retained',
                reasonDe: shownRegression ? fullShownReasonDe : fullPeriodReasonDe, ...(shownRegression || {}) };
              n_full_period_regression_blocked++;
              _fullPeriodRegressions.push(event);
              console.warn(`::warning::${stock.ticker} full-pull period regression blocked (quarter ${previousQuarterEnd} -> ${nextQuarterEnd}, annual ${previousAnnualEnd} -> ${nextAnnualEnd}` +
                (shownRegression ? `, shown growth ${shownRegression.previousShownEnd} -> ${shownRegression.nextShownEnd || 'none'})` : ')'));
            }
            prior.meta = prior.meta || {};
            prior.meta.fundamentalsRetainedReason = shownRegression ? fullShownReasonDe : fullPeriodReasonDe;
            const r = await _priceOnlyUpdate(stock, outputDir, prior, {
              regularMarketPrice: _y(yahoo.price, 'regularMarketPrice'), currency: _y(yahoo.price, 'currency'),
              marketCap: _y(yahoo.summaryDetail, 'marketCap') ?? _y(yahoo.price, 'marketCap'),
              quoteTimes: yahoo.price?.quoteTimes,
              fiftyTwoWeekHigh: _y(yahoo.summaryDetail, 'fiftyTwoWeekHigh'),
            });
            event.priceUpdated = true;
            results.push({ ...r, fundamentalsRetainedReason: shownRegression ? fullShownReasonDe : fullPeriodReasonDe });
            return;
          }
        }
      }
      // Outage 08.12.2026 (review r1 S1): the FTS/quoteSummary merge picks its winner by period count, which the outage
      // moves either way (a stored FTS period without an answer, a new filled period). Every stored revenue period must
      // reach the board unchanged; otherwise the stored fundamentals stay, as with the period guard above. Exceptions:
      // a held packet (own retention) and a forced currency repair (the stored envelope is the error being repaired).
      // A schema repair is retained: missing newer fields cost less than a switched revenue basis, and 18 snapshots
      // without any balance row stay schema-stale for good (T182), so exempting them would disarm the guard there.
      if (pendingRevenueTally.length && !reportingHold && _parsedSnapshot) {   // a corrupt snapshot self-heals (review r2 M1)
        const check = _revenueBoardCheck(JSON.parse(_priorSnapshotText), canonical);
        const moved = check.moved.slice(0, 3).map(m => `${m.series} ${m.end} ${m.before} -> ${m.after}`).join(', ');
        if (check.moved.length && staleCurrency) {
          console.warn(`::warning::${stock.ticker} revenue outage guard skipped for a forced currency repair: ${check.moved.length} stored revenue period(s) move (${moved})`);
        } else if (check.moved.length) {
          _revenueOutage.tickers.add(stock.ticker);
          _revenueOutage.guardRetained++; _revenueOutage.guardPeriods += check.moved.length;
          if (_revenueOutage.guardExamples.length < 10) _revenueOutage.guardExamples.push(stock.ticker + ' ' + check.moved[0].end);
          console.warn(`::warning::${stock.ticker} revenue outage guard: ${check.moved.length} stored revenue period(s) would move (${moved}); retaining fundamentals, updating price only`);
          if (reloadOnly) {
            reloadStats.fetch_failed++;
            return await reloadFailed('stored revenue would move during the Yahoo revenue outage');
          }
          const prior = JSON.parse(_priorSnapshotText);
          prior.meta = prior.meta || {};
          prior.meta.fundamentalsRetainedReason = revenueGuardReasonDe;
          const r = await _priceOnlyUpdate(stock, outputDir, prior, {
            regularMarketPrice: _y(yahoo.price, 'regularMarketPrice'), currency: _y(yahoo.price, 'currency'),
            marketCap: _y(yahoo.summaryDetail, 'marketCap') ?? _y(yahoo.price, 'marketCap'),
            quoteTimes: yahoo.price?.quoteTimes,
            fiftyTwoWeekHigh: _y(yahoo.summaryDetail, 'fiftyTwoWeekHigh'),
          });
          results.push({ ...r, fundamentalsRetainedReason: revenueGuardReasonDe });
          return;
        } else pendingRevenueBoard = check;
      }
      _noteDisprovedZeros(canonical, _parsedSnapshot, emptiedZeros);
      _stampFullPullPrice(canonical, _y(yahoo.price, 'regularMarketPrice'));
      // The price-only attempt may have mutated its parsed input before falling back; use the pristine stored text.
      retainStalePriceHold(canonical, _parsedSnapshot && _priorSnapshotText ? JSON.parse(_priorSnapshotText) : null,
        _holdRunDay(asOf));
      writeFileAtomic(outPath, JSON.stringify(canonical));
      if (pendingSharesTally) {
        if (pendingSharesTally.carried) _sharesAverageCarriedTickers.add(stock.ticker);
        if (pendingSharesTally.blocked) _sharesCarryBlockedTickers.add(stock.ticker);
        if (pendingSharesTally.balanceFallback) _sharesBalanceFallbackTickers.add(stock.ticker);
      }
      if (pendingRevenueTally.length) _revenueOutage.tickers.add(stock.ticker);
      if (pendingRevenueBoard) { _revenueOutage.kept += pendingRevenueBoard.kept; _revenueOutage.filled += pendingRevenueBoard.filled; }
      for (const f of pendingRevenueTally) {
        for (const x of f.rejected) {
          _revenueOutage[{ 'no-anchor': 'noAnchor', 'anchor-mismatch': 'anchorMismatch', 'quotesummary-mismatch': 'quoteSummaryMismatch' }[x.reason]]++;
        }
        _revenueOutage.blocked += f.blocked; _revenueOutage.uncovered += f.uncovered; _revenueOutage.carryNull += f.carryNull;
        if (f.rejected.length && _revenueOutage.rejectedExamples.length < 10) _revenueOutage.rejectedExamples.push(stock.ticker + ' ' + f.rejected[0].end + ' ' + f.rejected[0].reason);
      }
      if (pendingFTSCache && !require('./lib/reload-history.js').cacheIsThinner(pendingFTSCache.payload, cached?.payload)) {
        try { _writeFTSCache(cachePath, FTS_CACHE_VERSION, pendingFTSCache.partial, pendingFTSCache.payload); }
        catch (e) { _log('WARN', 'FTS cache write failed for ' + stock.ticker + ': ' + e.message); }
      }
      if (canonical.meta._reportingCcyHold) reportingCcyHeld.set(stock.ticker, canonical.meta); else reportingCcyHeld.delete(stock.ticker);
      const revStr = canonical.metrics.revenueTTM ? '$' + (canonical.metrics.revenueTTM.value / 1e9).toFixed(1) + 'B' : 'no-rev';
      const growthStr = canonical.metrics.revenueGrowthYoY ? canonical.metrics.revenueGrowthYoY.value.toFixed(1) + '%' : '-';
      // P1-Fix Tag 13: data-completeness pro Stock loggen, damit downstream-Filter
      // selbst entscheiden können bei leeren annual/timeseries-Arrays.
      const completeness = {
        annualRev: canonical.annual.annualRev.length,
        annualOpInc: canonical.annual.annualOpInc.length,
        annualNetIncome: canonical.annual.annualNetIncome.length,
        annualGP: canonical.annual.annualGP.length,
        annualFCF: canonical.annual.annualFCF.length,
        revenueQ: canonical.timeseries.revenueQ.length,
        opIncQ: canonical.timeseries.opIncQ.length
      };
      // Tag 1391: for an annual-only row the compared period is the fiscal year (basis 'annual').
      const annualBasis = staleQuarterSelected && reloadSelected.get(stock.ticker).basis === 'annual';
      const quarterReload = staleQuarterSelected ? { reason: reload.REASON, ...(annualBasis ? { basis: 'annual' } : {}),
        previousQuarter: reloadSelected.get(stock.ticker).end, storedQuarter: annualBasis
          ? reload.latestReportedAnnual(canonical, Date.now()) : reload.latestReportedQuarter(canonical, Date.now()) } : null;
      // An undated annual row counts as newer once it carries a dated, young fiscal year.
      const annualOld = annualBasis && (!quarterReload.storedQuarter
        || reload.quarterAgeDays(quarterReload.storedQuarter, Date.now()) > reload.MAX_ANNUAL_AGE_DAYS);
      if (quarterReload && (quarterReload.storedQuarter > quarterReload.previousQuarter
        || (annualBasis && !quarterReload.previousQuarter && !annualOld))) reloadStats.newer++;
      if (annualOld) reloadStats.still_old_yahoo++;
      results.push({ ticker: stock.ticker, status: 'ok', file: filename, revenue: revStr, growth: growthStr, completeness,
        ...(quarterReload ? { quarterReload } : {}) });
      _log('INFO', `  ✓ ${stock.ticker}: revenue=${revStr}, growth=${growthStr}, sector=${canonical.meta.sector}`);
    } catch (e) {
      // Tag 134 — Phase 5.3: classify error type so pull-stats-check can alert on
      if (e.code === yahooQ4.FAILURE_CODE) throw e;
      // patterns (e.g. >5% rate-limit suggests a Yahoo policy change vs >5% 404
      // suggests universe contains dead tickers).
      let msg = String(e.message || '');
      // F-DP-006: surface programming errors (TypeError/ReferenceError) separately from transient Yahoo failures
      let errClass = 'other';
      const thrownClass = classifyThrownError(e);
      if (thrownClass) {
        errClass = thrownClass;
        if (thrownClass === 'mapper-bug') console.error('MAPPER-BUG', e.stack);
        // undici's message hides the reason; keep the cause code (reset vs DNS vs TLS) in the log/manifest.
        else if (e.cause && e.cause.code) msg += ' (' + e.cause.code + ')';
      } else if (/429|too many request|rate.?limit/i.test(msg)) errClass = 'rate-limit';
      // Bug 2 (audit 2026-07-03): 'Invalid Crumb'/'Invalid Cookie' are Yahoo
      // session/auth failures from the crumb flow — NOT a statement about the
      // symbol. They typically hit many tickers of a run at once when the crumb
      // expires mid-run. Previously they matched the not-found regex below and
      // set meta.delisted=true → prune-watchlist permanently removed live tickers.
      // Classify as a transient 'auth' class (like rate-limit) that never enters
      // the delisted branch, so the ticker is simply retried on the next run.
      else if (/invalid (cookie|crumb)/i.test(msg)) errClass = 'auth';
      else if (/404|not found|invalid symbol|no data found|no fundamentals data found/i.test(msg)) errClass = 'not-found';
      else if (/timeout|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(msg)) errClass = 'timeout';
      else if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|network/i.test(msg)) errClass = 'network';
      else if (/parse|unexpected token|JSON/i.test(msg)) errClass = 'parse';
      // audit F-A-2026-06-21: Yahoo schema-validation failures get their OWN
      // 'schema-fail' class and are NO LONGER reclassified as not-found.
      // Prevents valid international tickers with partial-but-valid payloads
      // from being permanently marked delisted (survivorship attrition of
      // non-US names). Tag 215h originally folded these into not-found so the
      // snapshot got delisted — but the multi-module quoteSummary call only
      // failing the library's strict-shape validator does NOT prove the symbol
      // is gone; many of these are real, listed, internationally-domiciled
      // companies whose payload is merely incomplete for one requested region.
      // 'schema-fail' is still counted in `failures` (so pull-stats-check can
      // monitor the schema-vs-not-found ratio as the sentinel Tag 215h intended)
      // but does NOT enter the delisted branch below → the ticker is retried on
      // the next run instead of being silently dropped from the universe.
      // The delisted flag is reserved for the unambiguous not-found regex above
      // (literal 404 / "no data found" / "invalid symbol").
      else if (/Failed Yahoo Schema validation|schema validation/i.test(msg)) errClass = 'schema-fail';

      // audit fix BH-042: opendart-kr.js (KR universe adapter) flags KOSPI/KOSDAQ-
      // ambiguous tickers with suffixUnsure:true + a default ".KS" guess (corpCode.xml
      // carries no market-segment field) and documents this exact retry as the
      // promised downstream correction ("the downstream Yahoo pull can drop the clean
      // 404 and retry .KQ") — it never existed anywhere in this file. A clean not-found
      // on an unsure .KS symbol very likely means the ticker is actually KOSDAQ (.KQ);
      // retry once with the corrected suffix before falling into the not-found/delisted
      // handling below. _kqRetried guards against re-recursing if .KQ ALSO 404s.
      // ponytail: the corrected suffix is not persisted back to watchlist.json
      // (pull-yahoo.js never writes it) — costs one extra request per affected ticker
      // per run, acceptable given the KR adapter is currently dormant (OPENDART_KEY
      // unset in CI).
      if (shouldRetryKosdaq(stock, errClass)) {
        const kqSymbol = stock.yahoo_symbol.replace(/\.KS$/i, '.KQ');
        _log('INFO', `  ${stock.ticker}: suffixUnsure .KS not-found — retrying as ${kqSymbol}`);
        return processOne(Object.assign({}, stock, { yahoo_symbol: kqSymbol, _kqRetried: true }));
      }

      // TSX/TSXV class/unit line (see CA_CLASS_SUFFIXES / caClassRetryStock).
      // A failed probe leaves the symbol undecided: own class, so it never
      // advances the not-found/delisted streak below.
      const caRetry = await caClassRetryStock(stock, errClass);
      if (caRetry && caRetry.probeFailed) errClass = 'ca-probe-failed';
      else if (caRetry) return processOne(caRetry);

      // Tag 148: mark snapshot as delisted when Yahoo definitively rejects the symbol
      // (not-found class only — transient errors like rate-limit/timeout/network must NOT set this flag).
      if (errClass === 'not-found') {
        const filename = safeSnapshotFilename(stock.ticker);
        const outPath = path.join(outputDir, filename);
        try {
          let existing = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : null;
          if (existing && existing.meta) {
            // audit fix BH-047: require NOT_FOUND_DELIST_STREAK consecutive not-found
            // runs before setting the delisted flag — the next prune-watchlist run
            // removes anything flagged delisted, irreversibly, so a single transient
            // 404/missing-fundamentals response must not trigger it.
            const { streak, delisted } = nextNotFoundState(existing.meta);
            existing.meta.notFoundStreak = streak;
            if (delisted) {
              existing.meta.delisted = true;
              existing.meta.delistedAt = new Date().toISOString();
            }
            // F-DP-028 → factored into writeFileAtomic (Tag 189).
            // Tag 232c-6: compact stringify; see fast-path note above.
            writeFileAtomic(outPath, JSON.stringify(existing));
            _log('INFO', delisted
              ? `  Marked ${stock.ticker} as delisted in snapshot (not-found streak ${streak})`
              : `  ${stock.ticker} not-found (streak ${streak}/${NOT_FOUND_DELIST_STREAK}) — not yet delisted`);
          }
        } catch (writeErr) {
          _log('WARN', `  Could not update delisted flag for ${stock.ticker}: ${writeErr.message}`);
        }
      }

      failures.push({ ticker: stock.ticker, error: msg, errClass });
      _log('ERROR', `  ✗ ${stock.ticker}: [${errClass}] ${msg}`);
    }

    }
  // Tag 163: p-limit style worker pool — each worker independently loops through tickers.
  // A stalled ticker blocks only its own worker, not all CONCURRENCY workers.
  // Replaces batch Promise.all which gated all workers on the slowest ticker.
  // A rate-limited ticker (up to ~29s total: 12s + 5s + 12s timeouts/delays) blocks
  // only its own slot; the other workers keep pulling uninterrupted.
  //
  // audit F-A-2026-06-21: GLOBAL request-spacing gate (prevented failure mode:
  // anti-429 throttle defeated by concurrency — effective request rate was
  // concurrency × the intended rate). The old per-worker `_sleep(sleepMs)` after
  // every ticker meant each of the CONCURRENCY workers independently spaced ITS
  // OWN pulls by rateLimitMs, so aggregate issue rate was ~concurrency/rateLimitMs
  // req/s (e.g. 20 / 1.5s ≈ 13 req/s) — the 1500ms "rate limit" was never a global
  // request spacing and Yahoo saw bursts that tripped 429s.
  //
  // audit fix BH-043: the gate ITSELF (formerly a local `acquireSlot()` reserving
  // one slot per ticker, right here, before processOneFn) moved to the MODULE-scope
  // acquireYfSlot() and is now called before EACH individual yf.* request (quote,
  // quoteSummary, the 4 fundamentalsTimeSeries calls) — a ticker fires ~6 sequential
  // requests, and gating only the ticker START never actually spaced them. Sub-slot
  // reservation logic unchanged (Math.max(now, nextSlotAt) + no-await-between-read-
  // and-write == atomic under Node's single thread); it just now lives where every
  // real request routes through it, instead of once per ticker here.
  async function runWorkerPool(stocks, processOneFn, concurrency, sleepMs, writeManifestFn) {
    let idx = 0;
    async function worker() {
      while (true) {
        const myIdx = idx++;
        if (myIdx >= stocks.length) break;
        const stock = stocks[myIdx];
        await processOneFn(stock).catch(e => {
          if (e.code === yahooQ4.FAILURE_CODE) throw e;
          _log('WARN', `Worker error ${stock.ticker}: ${e.message}`);
        });
        // flush manifest every 100 tickers using the captured local index
        if (myIdx > 0 && myIdx % 100 === 0) writeManifestFn();
      }
    }
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  }

  await runWorkerPool(watchlist.stocks, processOne, CONCURRENCY, rateLimitMs, writeManifestIncremental);
  writeManifestIncremental(); // final incremental flush before full manifest

  // audit/fix F3-budget (2026-06-25): report time-based fundamentals-refresh usage so a
  // mass re-expiry stampede that hit the cap is visible. Deferred tickers fell back to
  // price-only this run and will be picked up next run (oldest-first).
  if (_fundamentalsRefreshDeferred > 0) {
    _log('INFO', `Fundamentals-refresh budget: ${_fundamentalsRefreshUsed}/${FUNDAMENTALS_REFRESH_BUDGET} time-based full pulls used; ${_fundamentalsRefreshDeferred} ticker(s) deferred to price-only (caught next run, oldest-first) to protect the coverage gate.`);
  } else {
    _log('INFO', `Fundamentals-refresh budget: ${_fundamentalsRefreshUsed}/${FUNDAMENTALS_REFRESH_BUDGET} time-based full pulls used; none deferred.`);
  }
  {
    // Durchsatz-Diagnose: die vier Zahlen, die entscheiden, ob der Auswahl-Schritt oder ein
    // Deckel bremst. Erwartung nach der Messung vom 19.09.: n_sel_young_and_stale muesste
    // weit ueber den gezogenen zeit-basierten Voll-Abrufen liegen, wenn das Tor nicht bremst.
    _log('INFO', `Selector-Diagnose: ${_selYoungEnough} Ticker durch das ${FUNDAMENTALS_MAX_AGE_DAYS}-Tage-Tor, davon ${_selYoungAndStale} mit fundamentalsAsOf > ${FUNDAMENTALS_REFRESH_DAYS}d; jenseits des Tors ${_selNotYoungButStale} ueberfaellig und ${_selNotYoungUnknown} mit nicht lesbarer Uhr.`);
  }
  // Nachzug Tag 622 (Review-Fund HOCH): rohes console.warn statt _log — siehe oben,
  // ein '[ts] [WARN] '-Praefix macht die GitHub-Annotation wirkungslos.
  // T182: der Melder-Stand gehoert in die Zusammenfassung, nicht nur in die Ticker-Zeilen -
  // dort ertrinkt er unter ~21k INFO-Zeilen. Erwartung nach dem Fix vom 30.08.: ~18 (die
  // Klasse ohne jede Bilanzzeile). Steigt die Zahl wieder Richtung 149, ist der positionale
  // Zugriff zurueck oder eine neue Klasse entstanden - beides soll man am Lauf sehen und
  // nicht erst an der Abrufmenge.
  _log('INFO', `Schema-Melder: ${_schemaStaleCount} Snapshots als schema-stale gewertet`
    + (_schemaProbeErrors > 0 ? ` - ACHTUNG: ${_schemaProbeErrors} Sonden-Ausnahmen als "aktuell" gewertet` : ''));
  if (_schemaProbeErrors > 0) console.warn(`::warning::Schema-Melder: ${_schemaProbeErrors} Sonden-Ausnahmen still als "Schema aktuell" gewertet`);
  if (_unparseableTimeAnchors > 0) console.warn(`::warning::${_unparseableTimeAnchors} Snapshots mit unparsbarem Zeitanker (${_unparseableTimeAnchorsDue} davon als faellig markiert)`);
  if (_ftsFailedSeries > 0) console.warn(`::warning::FTS-Teilausfaelle: ${_ftsPartialTickers} Ticker / ${_ftsFailedSeries} Serien`);
  if (_ftsAllEmptyTickers > 0) console.warn(`::warning::FTS leer ohne Fehler: ${_ftsAllEmptyTickers} Ticker (als fundamentalsIncomplete markiert, naechster Lauf zieht sie erneut voll)`);
  // FN-2 (_COURT-FTI-NULLWERTE-2026-09-02, blockierend): der Null-GP-Guard meldet je Lauf,
  // WAS er geloescht hat — aufgeschluesselt nach Boersen-Suffix und Sektor. Die Zeile steht
  // IMMER im Protokoll, auch bei 0: nur eine Zahl, die jeden Lauf da ist, macht einen
  // Sprung sichtbar. Grundlinie 02.09.2026: 2.014/15.040 = 13,4 %, diffus, keine Boerse
  // ueber 50 %. Ein Delta von mehreren hundert in EINEM Vintage ist nach K2/FN-15 NICHT
  // diese Umstellung, sondern ein eigener Befund (Anbieter-Ausfall / Mapper-Regression).
  const _gpTop = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}=${n}`).join(' ');
  _log('INFO', `GP-Ableitung (A' 05.09.): ${_gpDerivedRows} Zeilen mit annualGP = Umsatz − COGS (source ${GP_DERIVED_SOURCE}), ${_gpDerivedRejected} Zeilen mit abgelehnten Jahren (COGS > Umsatz), ${_gpDerivedSkipped} Zeilen uebersprungen (Laengen-Mismatch)`);
  _log('INFO', `Bilanzreihe nach Schema-Regel (T200): ${_balanceSchemaWins} Ticker, bei denen die FTS-Reihe gewann, weil die quoteSummary-Reihe die Tag-211l-Felder strukturell nicht tragen kann`);
  _log('INFO', `Fuehrende leere FTS-Quartale (06.09.): ${_ftsLeadingEmptyDropped} Slot(s) mit Perioden-Ende ohne Umsatz/GP/OpInc verworfen (Reihe beginnt beim letzten gemeldeten Quartal)`);
  _log('INFO', `Null-GP-Guard (Fix 2): ${_gpZeroCodingRows} Zeilen mit verworfener GP-Null-Kodierung`
    + ` | Suffix: ${_gpTop(_gpZeroCodingBySuffix) || '-'}`
    + ` | Sektor: ${_gpTop(_gpZeroCodingBySector) || '-'}`);
  const _ccyMissingResults = results.filter(r => r && r.status === 'ccy-missing-completely');
  const nCcyMissingCompletely = _ccyMissingResults.length;
  // Review-Nachzug (h), Tag 629: das je Ticker berechnete preserved-Feld wird hier genutzt —
  // es trennt "es lag ein Altbestand da, der jetzt geschuetzt ist" von "es gab nie einen".
  if (nCcyMissingCompletely > 0) console.warn(`::warning::${nCcyMissingCompletely} Ticker ohne jede Waehrungsangabe — Snapshots NICHT ueberschrieben, Altbestand bleibt (davon ${_ccyMissingResults.filter(r => r.preserved === true).length} mit geschuetztem Altbestand)`);

  // F-DP-047 (Tag 192): same n_ok-vs-skipped-mcap fix as in the incremental
  // writeManifestIncremental() — final manifest must agree with the snapshot
  // count actually on disk.
  const okResultsFinal = results.filter(r =>
    r && (r.status === 'ok' || r.status === 'price-only' || r.status === 'reload-retained'));
  const skippedMcapFinal = countSkippedMcap(results);
  // TASK 0.11: surface the silent-error tally in the run log so it is visible even on a
  // clean run (the manifest carries it too, but the log survives regardless of write path).
  const _silentErrors = { lamp: _lampErrors, needsFullPull: _needsFullPullThrew, corruptYoung: _corruptYoungSnapshots, ftsCacheParse: _ftsCacheParseErrors, snapshotDelete: _snapshotDeleteErrors, manifestCheckpoint: _manifestCheckpointErrors, symbolsNormalized: _symbolsNormalized, sharesAverageCarried: _sharesAverageCarriedTickers.size, sharesBalanceFallback: _sharesBalanceFallbackTickers.size, sharesCarryBlocked: _sharesCarryBlockedTickers.size, ..._revenueOutageCounters() };
  _log('INFO', `Silent-error tally (0.11): lamp=${_lampErrors} needsFullPull=${_needsFullPullThrew} corruptYoung=${_corruptYoungSnapshots} ftsCacheParse=${_ftsCacheParseErrors} snapshotDelete=${_snapshotDeleteErrors} manifestCheckpoint=${_manifestCheckpointErrors} symbolsNormalized=${_symbolsNormalized} sharesAverageCarried=${_sharesAverageCarriedTickers.size} sharesBalanceFallback=${_sharesBalanceFallbackTickers.size} sharesCarryBlocked=${_sharesCarryBlockedTickers.size}`);
  if (_sharesAverageCarriedTickers.size) _log('WARN', `Average shares missing in Yahoo FTS: ${_sharesAverageCarriedTickers.size} tickers kept the stored average share count of the same period end (no balance-sheet fallback), e.g. ${[..._sharesAverageCarriedTickers].slice(0, 10).join(', ')}`);
  if (_sharesCarryBlockedTickers.size) _log('WARN', `Average shares missing in Yahoo FTS: ${_sharesCarryBlockedTickers.size} tickers have years whose stored average has another period length than the answer; kept as marked gaps (carryBlocked), e.g. ${[..._sharesCarryBlockedTickers].slice(0, 10).join(', ')}`);
  { const o = _revenueOutage;
    if (o.tickers.size) _log('WARN', `Yahoo FTS without totalRevenue: ${o.tickers.size} tickers; on the board ${o.kept} stored periods unchanged, ${o.filled} new periods filled from anchored operatingRevenue; ${o.guardRetained} tickers retained by the revenue guard (${o.guardPeriods} stored periods would have moved${o.guardExamples.length ? ', e.g. ' + o.guardExamples.join(', ') : ''}); new periods left empty: ${o.noAnchor} without an earlier anchor, ${o.anchorMismatch} anchor off by more than 0.5 %, ${o.quoteSummaryMismatch} off quoteSummary by more than 0.5 %${o.rejectedExamples.length ? ' (e.g. ' + o.rejectedExamples.join(', ') + ')' : ''}; ${o.blocked} stored periods with another statement identity, ${o.uncovered} stored periods without an FTS answer left to quoteSummary, ${o.carryNull} hand-table cells without a vendor value left empty`); }
  if (_sharesBalanceFallbackTickers.size) _log('WARN', `Average shares missing in Yahoo FTS: ${_sharesBalanceFallbackTickers.size} tickers fell back to balance-sheet period-end counts (no snapshot, or no stored average for the answer's period ends), e.g. ${[..._sharesBalanceFallbackTickers].slice(0, 10).join(', ')}`);
  const manifest = {
    pulled_at: new Date().toISOString(),
    watchlist_version: watchlist._meta && watchlist._meta.version,
    n_total: watchlist.stocks.length,
    n_ok: okResultsFinal.length,
    n_skipped_mcap: skippedMcapFinal,
    n_missing_mcap: results.filter(r => r && r.status === 'missing-market-cap').length,
    n_failed: failures.length,
    yahooQ4HandTable: q4Counts(),
    _silentErrors,
    ...reloadCounters(),
    n_full_period_regression_blocked,
    _fullPeriodRegressions: _fullPeriodRegressions.slice().sort((a, b) => a.ticker.localeCompare(b.ticker)),
    ...reportingCcyCounters(),
    _staleQuarterReload: reloadMeta,
    // FN-2: derselbe Zaehler maschinenlesbar. Das Protokoll ist die Sichtspur, das
    // Manifest der Vergleichspunkt — ein Vintage-gegen-Vintage-Diff braucht die Zahl als
    // Feld, nicht als Logzeile.
    _gpZeroCoding: { rows: _gpZeroCodingRows, bySuffix: { ..._gpZeroCodingBySuffix }, bySector: { ..._gpZeroCodingBySector } },
    _gpDerived: { rows: _gpDerivedRows, rejectedRows: _gpDerivedRejected, skippedRows: _gpDerivedSkipped, source: GP_DERIVED_SOURCE },   // A'
    _ftsLeadingEmpty: { dropped: _ftsLeadingEmptyDropped },   // 06.09.: fuehrende leere FTS-Quartale
    results,
    failures
  };
  // Tag 153: write slim manifest (n_ok/n_failed only) to committed _manifest.json.
  // Full manifest (with per-ticker results/failures) goes to gitignored _manifest-full.json.
  // Saves ~1.4 MB per daily commit (95% of the committed file was diagnostics-only).
  // Tag 155: partial:false signals clean end-of-run write (incremental writes during loop set partial:true).
  // TASK 0.9 (Pull-Diät): carry n_full/n_priceonly on the clean-run slim too, so
  // the coverage step reads the same fields whether the run timed out (partial
  // incremental manifest) or finished (this write).
  const nFullFinal = okResultsFinal.filter(r => r.status === 'ok').length;
  // Task 0.12: n_addressable = ehrlicher Coverage-Nenner (Universum minus mcap-Skips;
  // belegt-tote Ticker sind bereits auf Watchlist-Ebene ausgetragen, siehe
  // data-health/dead-tickers.json). coverage-gate misst die 90%-Latte hiergegen.
  // Tag 464: n_skipped_owned wird hier NICHT von n_addressable abgezogen — n_total ist in
  // diesem Manifest bereits die gefilterte Liste. Nur der Merge, der n_total durch das volle
  // Universum ersetzt, muss die Zahl abziehen. Doppelt abziehen hiesse: Nenner zu klein,
  // Coverage zu optimistisch — und genau das schaltete Karls einzigen Alarm still.
  const slim = { pulled_at: manifest.pulled_at, watchlist_version: manifest.watchlist_version, n_total: manifest.n_total, n_ok: manifest.n_ok, n_full: nFullFinal, n_priceonly: okResultsFinal.filter(r => r.status === 'price-only').length, n_retained: okResultsFinal.filter(r => r.status === 'reload-retained').length, ..._selectorCounters(), ...reloadCounters(), _staleQuarterReload: reloadMeta, n_skipped_mcap: manifest.n_skipped_mcap, n_missing_mcap: manifest.n_missing_mcap, n_ccy_missing_completely: nCcyMissingCompletely, n_skipped_owned: (watchlist._skippedOwned || 0), n_addressable: manifest.n_total - manifest.n_skipped_mcap, n_failed: manifest.n_failed, _silentErrors, partial: false,
    n_full_period_regression_blocked,
    _fullPeriodRegressions: manifest._fullPeriodRegressions,
    ...reportingCcyCounters(),
  };
  slim.yahooQ4HandTable = manifest.yahooQ4HandTable;
  _log('INFO', `full-pull period regression: blocked=${n_full_period_regression_blocked} tickers=${manifest._fullPeriodRegressions.map(r => r.ticker).join(',')}`);
  _log('INFO', `${reload.REASON}: selected=${reloadStats.selected}, pulled=${reloadStats.pulled}, newer=${reloadStats.newer}, still-old-yahoo=${reloadStats.still_old_yahoo}, skipped-cap=${reloadStats.skipped_cap}, fetch-failed=${reloadStats.fetch_failed}, reload-failed=${reloadStats.reload_failed}, no-quarter=${reloadStats.no_quarter}`);
  _log('INFO', `Missing-market-cap observations: ${manifest.n_missing_mcap} (not counted as successful pulls)`);
  // Tag 189: factored into writeFileAtomic helper.
  const slimPath = _slimManifestPath(outputDir);
  if (_manifestSubsetTag) {
    _log('WARN', 'Teilmengen-Lauf: Tagesmanifest bleibt unberuehrt, Bilanz nach ' + path.basename(slimPath));
  }
  writeFileAtomic(slimPath, JSON.stringify(slim));
  // JS-Review 19.09.: dieselbe Fehlerklasse stand auf der Schwesterdatei noch offen. Heute liest
  // sie niemand als Wahrheit (coverage-gate nimmt nur das schlanke Manifest, der Shard-Upload
  // schliesst sie aus) — aber wer sie morgen als Wahrheit liest, erbt den Fehler lautlos.
  const fullPath = path.join(outputDir, _manifestSubsetTag
    ? '_manifest-full.subset-' + _manifestSubsetTag + '.json'
    : '_manifest-full.json');
  writeFileAtomic(fullPath, JSON.stringify(manifest));
  _sizeExitCheckpoint();
  _log('INFO', `Pull complete: ${okResultsFinal.length}/${watchlist.stocks.length} ok (${skippedMcapFinal} skipped-mcap), ${failures.length} failed`);
  return manifest;
}

// 0.2/0.9 Sharding (Tag 279): deterministischer djb2-Hash je Ticker -> STABILE Shard-Zuordnung. Ein Ticker
// landet unabhaengig von Watchlist-Groesse/Reihenfolge immer im selben Shard -> sein Cache bleibt im selben
// Shard konsistent (kein Cache-Miss beim Universe-Wachstum), und die N Shards partitionieren das Universum
// vollstaendig + disjunkt + ~gleichverteilt. Reine Funktion (TDD).
function shardHash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (((h << 5) + h) + s.charCodeAt(i)) >>> 0; // djb2, unsigned 32-bit
  return h;
}
// Behaelt aus stocks nur die des Shards index/count (hash(ticker) % count === index). shard null -> alle.
function shardStocks(stocks, shard) {
  if (!shard) return stocks;
  return stocks.filter((s) => shardHash(String((s && (s.ticker || s.isin)) || '')) % shard.count === shard.index);
}

function parseArgs(argv) {
  // audit fix BH-182/BH-194: `help` and `argError` added. parseArgs previously ignored
  // BOTH unknown flags (so "--help" silently fell through to a full watchlist pull that
  // starts by deleting the committed prod manifest — a real documented incident) AND a
  // malformed-but-present --shard value (WARN + null shard → silent full-universe pull
  // instead of the intended shard slice). main() must check args.help/args.argError
  // BEFORE any file mutation.
  const args = { watchlist: 'watchlist.json', output: './snapshots', rateLimit: 1500, shard: null, help: false, argError: null };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--help' || argv[i] === '-h') args.help = true;
    else if (argv[i] === '--watchlist' && argv[i+1]) args.watchlist = argv[++i];
    else if (argv[i] === '--output' && argv[i+1]) args.output = argv[++i];
    else if (argv[i] === '--rate-limit' && argv[i+1]) {
      const n = parseInt(argv[++i], 10);
      args.rateLimit = (Number.isFinite(n) && n > 0) ? n : 1500;  // P1-Fix Tag 13
    }
    // 0.2/0.9 Sharding: --shard i/N -> nur den i-ten von N Shards ziehen (0<=i<N).
    // BH-194: malformed (flag present, value invalid) is now a hard argError — distinct
    // from "no --shard flag at all" (args.shard stays null, full universe, as designed).
    else if (argv[i] === '--shard' && argv[i+1]) {
      const raw = argv[++i];
      const [idx, cnt] = String(raw).split('/').map((x) => parseInt(x, 10));
      if (Number.isInteger(idx) && Number.isInteger(cnt) && cnt > 0 && idx >= 0 && idx < cnt) args.shard = { index: idx, count: cnt };
      else if (!args.argError) args.argError = `Ungueltiges --shard "${raw}" (erwartet i/N, 0<=i<N)`;
    }
    else if (!args.argError) args.argError = `Unbekanntes Argument "${argv[i]}"`;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  // BH-182: bail BEFORE the manifest-delete/watchlist-load/full-pull below.
  if (args.help) {
    console.log('Usage: node pull-yahoo.js [--watchlist FILE] [--output DIR] [--rate-limit MS] [--shard i/N]');
    process.exit(0);
  }
  if (args.argError) {
    _log('ERROR', args.argError);
    process.exit(1);
  }
  if (!fs.existsSync(args.watchlist)) {
    _log('ERROR', `Watchlist not found: ${args.watchlist}`);
    process.exit(1);
  }
  // Tag 153: delete committed _manifest.json before the pull so a mid-run SIGKILL cannot
  // leave yesterday's stale n_ok on disk, causing the quality gate to pass on partial data.
  const manifestPath = path.join(args.output, '_manifest.json');
  // F-CGPT-005 (P0-Haertung 2026-08-09): das WARN hier war ein Loch in genau dem Schutz,
  // den Tag 153 gebaut hat. Schlaegt das Loeschen fehl (EPERM/gesperrt/Verzeichnis) und der
  // Lauf bricht danach vor dem ersten Checkpoint ab, steht das ALTE Erfolgs-Manifest
  // unveraendert auf Platte und jeder nachgelagerte Job (coverage-gate, Merge, Scoring)
  // haelt den Altstand fuer frisch — bei Exit 0. Fail-loud VOR dem Pull statt Warnung.
  const watchlist = JSON.parse(fs.readFileSync(args.watchlist, 'utf8'));
  if (!watchlist.stocks || !Array.isArray(watchlist.stocks)) {
    _log('ERROR', 'Watchlist must have .stocks array');
    process.exit(1);
  }
  // Lane A 19.09.: erst entscheiden, ob dieser Lauf ueberhaupt fuer das Tagesmanifest
  // spricht. Eine Teilliste spricht nicht fuer das Universum — sie darf es weder
  // loeschen noch ueberschreiben. Nenner ist das n_total des zuletzt bekannten
  // Manifests; ohne Manifest gibt es nichts zu schuetzen.
  if (fs.existsSync(manifestPath)) {
    try {
      const vorher = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const bekannt = Number(vorher && vorher.n_total);
      // SCOPE (Rats-Entscheid 19.09., nach Widerspruch zweier Reviewer): verglichen wird die
      // VOLLE Watchlist-Laenge gegen das n_total des VOLLEN Manifests — beide Seiten also im
      // selben Bezugsrahmen. Das ist Absicht, kein Versehen: jeder der 17 Shard-Prozesse liest
      // dieselbe volle Liste und schneidet sie ERST danach auf ~1/17. Wuerde hier stattdessen
      // das gemessen, was der Shard am Ende schreibt, feuerte die Regel an jedem normalen
      // Tageslauf 17 Mal — ein Schutz, der taeglich falsch ausloest, wird abgeschaltet.
      if (istTeilmengenLauf(watchlist.stocks.length, bekannt)) {
        _manifestSubsetTag = String((watchlist._meta && watchlist._meta.version) || 'teilmenge')
          .replace(/[^A-Za-z0-9._-]/g, '-');
        _log('WARN', 'Teilmengen-Lauf erkannt (' + watchlist.stocks.length + ' von zuletzt '
          + bekannt + '): _manifest.json wird NICHT geloescht.');
      }
    } catch (e) {
      // Review 19.09. (HOCH): schlucken ist hier richtig — ein unlesbares Manifest kann die
      // Entscheidung nicht tragen, und der Altcode loeschte es ohnehin. Lautlos schlucken ist
      // es NICHT: seit dieser Aenderung ist der Manifest-Inhalt die einzige Eingabe der
      // Schutzentscheidung. Faellt sie aus, wird der Schutz umgangen, und das darf im Log
      // nicht wie ein gewoehnlicher Loeschvorgang aussehen.
      _manifestSchutzUmgangen = e && e.message ? e.message : String(e);
      _log('WARN', 'Teilmengen-Schutz UMGANGEN: _manifest.json nicht lesbar (' +
        _manifestSchutzUmgangen + ') — der Lauf darf es ueberschreiben, obwohl niemand geprueft hat, '
        + 'ob er fuer das Universum spricht.');
    }
  }
  if (!_manifestSubsetTag && fs.existsSync(manifestPath)) {
    try {
      fs.unlinkSync(manifestPath);
      _log('INFO', 'Deleted stale _manifest.json'
        + (_manifestSchutzUmgangen ? ' (OHNE Teilmengen-Pruefung, s. WARN oben)' : ''));
    }
    catch (e) {
      throw new Error('Stale _manifest.json konnte nicht geloescht werden (' + e.message
        + ') — Abbruch VOR dem Pull, sonst gilt der Altstand nachgelagert als frisch');
    }
  }
  // Gezielter Voll-Pull: VOR dem Sharding pruefen. shardStocks schneidet die Liste gleich
  // auf ~1/17; gegen die Scheibe geprueft waere derselbe gueltige Ticker in 16 von 17
  // Shards "unbekannt" und braechte 16 Laeufe grundlos ab. Herleitung an der Funktion.
  _vollPullTicker = parseVollPullTicker(
    process.env.VOLL_PULL_TICKER,
    new Set(watchlist.stocks.map((s) => s && s.ticker).filter(Boolean)),
  );
  if (_vollPullTicker.size) {
    _log('INFO', `Gezielter Voll-Pull angefordert fuer ${_vollPullTicker.size} Ticker: `
      + `${[..._vollPullTicker].join(', ')} (gilt nur fuer DIESEN Lauf)`);
  }
  // 0.2/0.9 Sharding: nur die Ticker DIESES Shards ziehen (parallele Matrix-Jobs decken je eine Scheibe ab;
  // zusammen das volle Universum). n_total im Manifest ist dann die SHARD-Groesse — der Merge-/Coverage-Gate
  // im Sammel-Job zaehlt das zusammengefuehrte Universum.
  // REIHENFOLGE (Tag 464): das Sharding steht bewusst VOR der Eigentumsgrenze. shardStocks teilt
  // per Ticker-Hash auf (shardHash(ticker) % count), ist also unabhaengig von Reihenfolge und
  // Laenge der Liste (festgenagelt in tests/pull-shard.test.js: "Universe-Wachstum verschiebt
  // bestehende Ticker NICHT in andere Shards") — die Scheiben sind exakt dieselben wie vorher.
  // Gewonnen ist, dass jeder
  // Shard nur die uebersprungenen Namen SEINER Scheibe zaehlt und die Summe ueber alle Shards
  // genau die globale Zahl ergibt. Filtert man zuerst, meldet jeder der 17 Shards dieselbe
  // globale Zahl und der Merge wuerde sie 17-fach vom Nenner abziehen.
  if (args.shard) {
    const before = watchlist.stocks.length;
    watchlist._pullShard = args.shard;
    watchlist.stocks = shardStocks(watchlist.stocks, args.shard);
    _log('INFO', `Shard ${args.shard.index}/${args.shard.count}: ${watchlist.stocks.length}/${before} Ticker in dieser Scheibe`);
  }

  // 5.2 Auflage 6 / Karl-Entscheid 27.07.2026 ("A — die Small-Cap-Liste besitzt das Band"):
  // 583 der 775 Small-Cap-Ticker standen AUCH in der Hauptliste. Beide Laeufe holten sie
  // taeglich getrennt bei Yahoo ab — der Hauptlauf verwarf sie danach unterhalb seiner
  // 800-Mio.-Grenze. Das ist die Doppellast, die der Council bei Einwand 8 verhindern wollte.
  //
  // Bewusst als FILTER beim Abruf, NICHT als Loeschung aus watchlist.json: die Mitgliedschaft
  // bleibt unveraendert erhalten, der Hauptlauf ueberspringt diese Ticker nur. Damit ist der
  // Schritt jederzeit rueckgaengig (Datei weg = alter Zustand) und es geht keine Historie
  // verloren. Greift NUR, wenn der Hauptlauf mit der Hauptliste laeuft — der Small-Cap-Lauf
  // uebergibt seine eigene Liste per --watchlist und darf sich nicht selbst leerfiltern.
  const SMALLCAP_LISTE = 'watchlist-smallcap.json';
  if (path.resolve(args.watchlist) !== path.resolve(SMALLCAP_LISTE) && fs.existsSync(SMALLCAP_LISTE)) {
    try {
      const sc = JSON.parse(fs.readFileSync(SMALLCAP_LISTE, 'utf8'));
      const scTicker = new Set(
        (Array.isArray(sc) ? sc : (sc.stocks || []))
          .map((e) => (typeof e === 'string' ? e : e && e.ticker))
          .filter(Boolean),
      );
      // ⚠ KORREKTUR (unabhaengige Pruefung 27.07., am Bestand reproduziert): NICHT jeden Namen
      // der Small-Cap-Liste ueberspringen. Karls Entscheid 2 gibt der Small-Cap-Liste das BAND
      // 300–800 Mio. — nicht die Namen, die inzwischen darueber liegen. Wer die pauschal
      // ueberspringt, schaltet fuer sie auch den mcap-Skip-Pfad ab, der ihre Snapshot-Datei
      // sonst pflegt: sie wird weder aktualisiert noch entfernt. Ergebnis waere ein
      // EINGEFRORENER Snapshot, der im Hauptboard weiter mitgescort wird — sichtbar falsch ist
      // schlimmer als unsichtbar. Kein Gate faengt das: die Frische-Pruefung arbeitet auf der
      // Aggregatquote, und ein paar hundert von 12.300 reissen sie nicht.
      // Lokal gemessen: 26 Namen stehen in beiden Listen UND liegen bei >= 800 Mio.
      //
      // Uebersprungen wird deshalb nur, wer nach dem EIGENEN letzten Stand des Hauptlaufs
      // wirklich im Band liegt. Ohne Snapshot wird uebersprungen (der Small-Cap-Lauf holt ihn),
      // mit Snapshot ueber der Grenze wird weiter gezogen.
      // ⚠ ZWEITE KORREKTUR derselben Stelle (unabhaengige Pruefung 27.07., Fund zur
      // Survivor-Bias-Bereinigung): uebersprungen wird nur, wer in snapshots/ GAR KEINE Datei
      // (mehr) hat. Grund: der Hauptlauf loescht die Datei selbst, sobald ein Ticker unter die
      // 800-Mio.-Schwelle faellt — ein Pfad, der ausdruecklich gegen Survivor-Bias gebaut wurde.
      // Wer pauschal uebersprungen wird, erreicht diesen Pfad nie: seine Datei wird weder
      // aktualisiert noch entfernt und bleibt als eingefrorener Stand im Board stehen.
      // Am Bestand gemessen: 98 Ticker stehen in beiden Listen UND haben eine Datei — 26 davon
      // ueber der Schwelle (die bleiben ohnehin, s. o.), 72 darunter, also 72 potenzielle
      // Karteileichen mit eingefrorenen Kursen.
      //
      // Diese Fassung braucht KEINEN neuen Loeschcode: die Namen laufen einmal durch den
      // normalen Weg, der bestehende mcap-Skip raeumt ihre Datei ab, und ab dem naechsten Lauf
      // greift das Ueberspringen von selbst. Einmalig ~98 Abrufe mehr, danach null.
      const ohneStand = (t) => {
        try {
          return !fs.existsSync(path.join(args.output, safeSnapshotFilename(t)));
        } catch (_) { return true; }                          // im Zweifel ueberspringen wie bisher
      };
      if (scTicker.size) {
        const vorher = watchlist.stocks.length;
        let behaltenMitStand = 0;
        watchlist.stocks = watchlist.stocks.filter((e) => {
          const t = typeof e === 'string' ? e : (e && e.ticker);
          const aufSmallcapListe = Boolean(t && scTicker.has(t));
          const hatSnapshot = aufSmallcapListe ? !ohneStand(t) : false;
          // Tag 466: Entscheidung ueber die reine Funktion, damit sie einen Waechter hat.
          if (ueberspringtSmallcapTicker({ aufSmallcapListe, hatSnapshot })) return false;
          if (aufSmallcapListe && hatSnapshot) behaltenMitStand++;
          return true;
        });
        if (behaltenMitStand > 0) {
          _log('INFO', `Small-Cap-Eigentumsgrenze: ${behaltenMitStand} Ticker BLEIBEN im Hauptlauf, weil sie noch eine Snapshot-Datei haben (sonst friere sie ein; der normale mcap-Skip raeumt sie ab)`);
        }
        const weg = vorher - watchlist.stocks.length;
        // Tag 464: die Zahl MUSS ins Manifest. Diese Ticker werden nie versucht, verschwinden im
        // Merge-Schritt aber NICHT aus dem Nenner — der ersetzt n_total durch das volle Universum
        // aus watchlist.json (siehe merge-shard-manifests.js), waehrend n_ok sie nicht enthaelt.
        // Gemessen am Lauf 30230485209: 10.672/12.956 = 82,4 % statt ehrlich 10.672/12.373 = 86,3 %.
        // Wichtig: n_total DIESES Manifests ist bereits um `weg` reduziert (es wird in pullAll aus
        // der gefilterten Liste genommen) — nur der Merge, der n_total ersetzt, zieht sie ab.
        watchlist._skippedOwned = (watchlist._skippedOwned || 0) + weg;
        if (weg > 0) _log('INFO', `Small-Cap-Eigentumsgrenze: ${weg} Ticker uebersprungen (gehoeren ${SMALLCAP_LISTE}); ${watchlist.stocks.length}/${vorher} bleiben`);
      }
    } catch (e) {
      // Fail-soft: eine unlesbare Small-Cap-Liste darf den Hauptlauf nicht stoppen —
      // dann wird eben wie bisher alles geholt (Doppellast, aber keine Datenluecke).
      _log('WARN', `Small-Cap-Liste nicht lesbar (${e.message}) — Hauptlauf holt unveraendert alles`);
    }
  }

  const manifest = await pullAll(watchlist, args.output, args.rateLimit);
  process.exit(finishPull(manifest));
}

/**
 * Decide the pull's exit code; only an exit-0 pull marks its size-exit report complete,
 * so the merge can tell a finished shard from an aborted or failed one (P155 b).
 * @param {object} manifest Manifest returned by pullAll, with results, failures, n_total and n_failed.
 * @returns {number} Process exit code, 0 for success and 1 for failure.
 */
function finishPull(manifest) {
  // Tag 147: threshold is relative to "attempted" (excludes skipped-mcap which never
  // hit the network). Counting skipped-mcap in n_total inflated the denominator and
  // made the 75% guard meaningless for large universes with many micro-cap tickers.
  const skippedMcap = (manifest.results || []).filter(r => r.status === 'skipped-mcap').length;
  // F-DQ-016: exclude fx-unknown from the attempted denominator — these are not network/data
  // failures but missing FX rates; conflating them inflates the fail-ratio and can trip CI.
  const skippedFx = (manifest.results || []).filter(r => r.status === 'fx-unknown').length;
  const attempted = Math.max(1, manifest.n_total - skippedMcap - skippedFx);
  const failRatio = manifest.n_failed / attempted;
  _log('INFO', `Fail-ratio: ${(failRatio * 100).toFixed(1)}% (${manifest.n_failed} fail / ${attempted} attempted; ${skippedMcap} skipped-mcap, ${skippedFx} fx-unknown)`);
  // F-DP-008 (Tag 233b): mapper-bug (TypeError/ReferenceError in mapYahooToCanonical) is
  // a programming error — not a transient Yahoo failure. Even 1 means the mapper is broken
  // for some ticker shape. Exit 1 immediately so CI catches the regression before it
  // gets absorbed into the overall fail-ratio (which only gates at >75%).
  const mapperBugCount = (manifest.failures || []).filter(f => f.errClass === 'mapper-bug').length;
  if (mapperBugCount > 0) {
    _log('ERROR', `MAPPER-BUG: ${mapperBugCount} TypeError/ReferenceError in mapYahooToCanonical — programming error, not transient Yahoo failure`);
    return 1;
  }
  if (failRatio > 0.75) return 1;
  _sizeExitCheckpoint(true);
  return 0;
}

// TASK 0.9 (Pull-Diät): pure decision fn — did this ticker report earnings since
// its last full pull? If so it MUST take an UNBUDGETED full pull (new financials
// exist), like staleSchema/staleCurrency — NOT via FUNDAMENTALS_REFRESH_BUDGET.
// Contract: 'full' iff earningsEntry.date exists AND date <= today AND
// date > meta.fundamentalsAsOf; else 'price-only'. Never throws (returns 'price-only' on
// any bad input); the catch is unreachable on valid input, so the fn is pure/deterministic
// for all VALID inputs (what pull-diet.test.js exercises). TASK 0.11: the catch now
// logs+counts instead of swallowing an exotic throw silently.
// All inputs are treated as untrusted (garbage in → 'price-only', not a throw).
// ponytail: string-compares the two dates by parsing to epoch, not lexical —
// fundamentalsAsOf is a full ISO timestamp, earnings date a YYYY-MM-DD day.
function needsFullPull(snapshotMeta, earningsEntry, today) {
  try {
    // Nachzug Tag 622 (Review-Fund HOCH): gleiche Selbst-Neutralisierung wie in
    // fundamentalsStaleness — ein als unvollstaendig markierter Snapshot ist
    // faellig, UNABHAENGIG von Anker-Kette und Earnings-Datum. Sonst gewinnt der
    // beim leeren Vollabruf frisch gestempelte fetchedAt.
    // ponytail: das ist der UNBUDGETIERTE Pfad (staleEarnings-Freifahrt) — Ticker
    // mit dauerhaft leerer FTS-Antwort ziehen damit jeden Lauf einen Voll-Pull.
    // Der neue Zaehler '::warning::FTS leer ohne Fehler' misst, wie viele das sind;
    // wird die Zahl gross, gehoert das Flag in den budgetierten Zweig.
    if (snapshotMeta && snapshotMeta.fundamentalsIncomplete === true) return 'full';
    const earnDate = earningsEntry && earningsEntry.date;
    if (!earnDate) return 'price-only';
    const earnT = new Date(earnDate).getTime();
    if (!Number.isFinite(earnT)) return 'price-only';

    const todayT = (today instanceof Date) ? today.getTime() : new Date(today).getTime();
    if (!Number.isFinite(todayT)) return 'price-only';
    // Not-yet-reported earnings (future date) carry no new financials → price-only.
    if (earnT > todayT) return 'price-only';

    // Use the first parseable full-pull clock. If neither candidate is parseable,
    // freshness cannot be proven, so an already-reported earnings event is due.
    const anchors = snapshotMeta ? [snapshotMeta.fundamentalsAsOf, snapshotMeta.fetchedAt] : [];
    let asOfT = NaN;
    for (const anchor of anchors) {
      if (!anchor) continue;
      const parsed = new Date(anchor).getTime();
      if (Number.isFinite(parsed)) { asOfT = parsed; break; }
    }
    if (!Number.isFinite(asOfT)) return 'full';

    // Earnings-Datum ist tags-genau (parst als UTC-Mitternacht). Ein Voll-Pull am
    // Earnings-TAG VOR der Veröffentlichung (asOf 02:39Z, Release 08:00) darf den
    // Trigger nicht dauerhaft löschen — Live-Beleg 16.07.: GS/FAST/ERIC (date 07-14,
    // asOf 07-14T02:39Z) bekamen nie einen Earnings-Refresh. Deshalb zählt das ENDE
    // des Earnings-Tages; kostet je Reporter höchstens einen redundanten Voll-Pull.
    const earnEndT = earnT + 86400000;
    return (earnEndT > asOfT) ? 'full' : 'price-only';
  } catch (e) {
    // TASK 0.11: near-unreachable — every untrusted path above returns a defined
    // 'price-only' WITHOUT throwing. If an exotic input (e.g. a throwing valueOf) ever
    // reaches here, make it LOUD (count + log) instead of swallowing it. Still returns
    // 'price-only'; the rolling FUNDAMENTALS_REFRESH_DAYS sweep guarantees the ticker is
    // never permanently frozen out of full pulls. See ledger §0.11.
    _needsFullPullThrew++;
    _log('WARN', `needsFullPull threw on exotic input (non-fatal → price-only): ${e && e.message}`);
    return 'price-only';
  }
}

// ── Gezielter Voll-Pull fuer benannte Ticker (Orchestrator-Beschluss 02.09.2026) ──
// WOFUER. Ein Snapshot kann Daten VERLIEREN und danach unerreichbar feststecken. Belegter
// Fall: FTI verlor im Voll-Pull vom 02.09. seine annualOpInc-Reihe an ein nullgepolstertes
// Buendel (coverageAxes 6/7 -> 4/7, beide Lampen weg). PR #268 repariert die Ursache, aber
// die Reparatur greift erst beim NAECHSTEN Voll-Pull dieses Tickers — und der steht erst
// nach FUNDAMENTALS_REFRESH_DAYS (30) an, also um den 2026-10-02. Bis dahin faellt das
// Board energy in jedem Lauf ueber den Integritaets-Vorrang (Wert-Gate WB-4), das
// Tagesverzeichnis wird komplett vom Commit ausgenommen (daily-pull.yml), der Vorgaenger
// rueckt nie vor — und derselbe Verfall wird am naechsten Tag erneut gegen denselben
// eingefrorenen Stand gemessen. Eine sich selbst verstaerkende Dauersperre ueber ~30 Tage,
// die ALLE 13 Boards trifft, nicht nur das eine.
//
// WARUM KEIN BESTEHENDER WEG REICHT (alle vier am Objekt geprueft):
//   • !youngEnough  — liest "asOf" aus dem Snapshot, und _priceOnlyUpdate stempelt asOf
//                     taeglich neu; fuer einen gepflegten Ticker also nie wahr.
//   • staleSchema   — Inhalts-Praedikat (!hasCA), keine Namensliste.
//   • staleCurrency — nur die Pre-Tag-219c-FX-Huelle.
//   • staleEarnings — FTIs Bericht liegt am 2026-07-30, der Voll-Pull vom 02.09. ist
//                     juenger -> needsFullPull liefert 'price-only'.
// Die globalen Schrauben FUNDAMENTALS_REFRESH_DAYS / _MAX_AGE_DAYS wirken auf das GANZE
// Universum und wuerden gegen Budget und Coverage-Gate laufen. Es fehlte also genau ein
// Weg: EINEN benannten Ticker einmalig voll ziehen.
//
// FORM. Eine workflow_dispatch-Eingabe, kein committetes Dauerregister. Der Bedarf ist
// gemessen einmalig (ueber alle 1.152 am 02.09. voll gezogenen Ticker verliert GENAU EINER
// Daten), und stehende Mechanik fuer einen Einzelfall waere die Bauform, gegen die dieses
// Modul an drei Stellen bereits eine Bug-13-Dauerschleife dokumentiert.
//
// SELBST-ABLAUF, und zwar strukturell statt per Verfallsdatum: die Liste kommt aus der
// Umgebung DIESES Laufs. Der erzwungene Voll-Pull hinterlaesst KEINEN Marker im Snapshot,
// der ihn wiederholen koennte — der naechste Lauf ohne die Eingabe sieht eine leere Menge.
// Genau das trennt ihn von der Bug-13-Klasse (Melder feuert, Wache unterdrueckt das Feld,
// Melder feuert wieder).
//
// FAIL LOUD, NIE STILL: ein Tippfehler im Ticker ist der wahrscheinlichste Bedienfehler und
// die gefaehrlichste Stille — der Lauf saehe aus wie ein Erfolg und die Heilung waere nicht
// passiert. Unbekannter Ticker und Ueberschreitung der Obergrenze brechen deshalb ab und
// NENNEN, was sie gefunden haben. Geprueft wird gegen die VOLLE watchlist, vor dem
// Sharding — sonst waere derselbe Name in 16 von 17 Scheiben "unbekannt".
const VOLL_PULL_CAP = 50;
function parseVollPullTicker(raw, bekannteTicker) {
  const liste = String(raw == null ? '' : raw).split(',').map((s) => s.trim()).filter(Boolean);
  if (liste.length === 0) return new Set();
  if (liste.length > VOLL_PULL_CAP) {
    throw new Error('voll_pull_ticker: ' + liste.length + ' Ticker uebergeben, Obergrenze ist '
      + VOLL_PULL_CAP + '. Die Eingabe heilt EINZELNE beschaedigte Snapshots; eine Massen-'
      + 'Anforderung gehoert nicht hierher (sie liefe am Budget und am Coverage-Gate vorbei). '
      + 'Abbruch VOR dem Pull.');
  }
  const unbekannt = liste.filter((t) => !bekannteTicker.has(t));
  if (unbekannt.length) {
    throw new Error('voll_pull_ticker: unbekannte Ticker ' + unbekannt.join(', ')
      + ' — nicht in der watchlist. Ein stiller Skip liesse den Lauf wie einen Erfolg aussehen, '
      + 'waehrend die angeforderte Heilung nie stattfindet. Abbruch VOR dem Pull.');
  }
  return new Set(liste);
}
// Aus main() gesetzt (volle watchlist, vor dem Sharding), von pullAll gelesen.
let _vollPullTicker = new Set();

if (require.main === module) {
  main().catch(e => {
    _log('FATAL', e.stack || e.message);
    process.exit(1);
  });
}

module.exports = { classifyThrownError, normalizeYahooSymbol, mapYahooToCanonical, pullAll, normalizeRegion, _convertSnapshotToUSD, safeSnapshotFilename, _realignFtsAnchoredSeries, needsFullPull, sortByStaleness,
  prioritizeRestoredMissingSnapshots,
  mergeSmallcapSnapshots,
  fundamentalsStaleness, ftsFailureSummary,
  fundamentalsAsOfAgeFromFile, selectorBucket,   // Durchsatz-Diagnose (19.09.2026)
  readFileHead,                                 // T325 (Handle-Leck)
  _applyAdsHandTable,                           // T322: guard executes the wired helper
  // Gezielter Voll-Pull: die Regel steht auf Modul-Ebene und wird exportiert, damit der
  // Waechter (tests/voll-pull-ticker.test.js) sie AUSFUEHRT statt sie nachzubauen —
  // dieselbe Begruendung wie beim _nonNullCount-Hub in T142 (Fehlerklasse F1334).
  parseVollPullTicker, VOLL_PULL_CAP,
  istTeilmengenLauf, MANIFEST_SUBSET_MIN_SHARE,
  // T142: Inhalts-Zaehler der FTS-Reihen. Exportiert, damit die Ausschuettungs-Wache
  // (tests/t142-ausschuettungsreihen-inhalt.test.js) die ECHTE Regel misst statt sie
  // nachzubauen (Fehler F1334).
  _nonNullCount,
  // T181: der Tag-226a-2-Schema-Melder. Exportiert aus demselben Grund — der Waechter
  // (tests/t181-schema-melder-inhalts-wache.test.js) ruft ihn AUF und prueft an echten
  // Snapshot-Formen, dass die tote SGA/Depr-Klausel weg ist und !hasCA allein entscheidet.
  _existingSnapshotMissingTag211lFields,
  // 0.2/0.9 Sharding (Tag 279): fuer TDD
  shardHash, shardStocks, parseArgs,
  // F1 (Codex-Fund): ehrlicher mcap-Skip-Zaehler (schliesst fx-unknown aus) — fuer TDD
  countSkippedMcap,
  recordSizeExit, finishPull,
  preserveSnapshotForMissingCurrency,
  // Tag 466: Ueberspring-Entscheidung der Small-Cap-Eigentumsgrenze — an ihr haengt, ob
  // Aufsteiger im Hauptboard sichtbar sind. Waechter: tests/smallcap-eigentumsgrenze.test.js
  ueberspringtSmallcapTicker,
  // TASK 0.11 (Stille-Fehler-Härtung): fuer TDD — runLamp + Zugriff auf die Zaehler.
  runLamp,
  // Task 0.13 (Tag 288): Schema-Salvage fuer TDD.
  salvageValidationReject,
  // A10 (2.3-Vorbedingung, §4b Delivery-IC): Perioden-Ende-Substrat fuer TDD.
  mapFTSToQuarterly, _isoDay, _alignEnds, _applyAnnualIncomeWinner, _applyCurrencyConsistencyGuard,
  // Tag 559: die Quartals-Buendel-Entscheidung als Seam — der Waechter
  // (tests/tag559-quartals-buendel.test.js) FUEHRT sie aus, statt Quelltext nach
  // Schreibmustern abzusuchen.
  _mergeQuarterBundle, _nonZeroCount,
  // Tag 561: Cache-Integritaet + Quartals-NI-Lesung als Seams — der Waechter
  // (tests/tag561-fts-cache-integritaet.test.js) FUEHRT sie aus.
  _quarterSeriesMisaligned, _mapFTSQuarterlyNI,
  // 03.08.2026: die FTS-Extraktion als Seam, damit Tests sie AUSFUEHREN koennen statt den
  // Quelltext nach Schreibmustern abzusuchen (tests/scoring/f1-ausschuettungsfelder.test.js).
  _ftsExtractByYear, _mapFTSAnnualShares, _storedAverageShares, _resolveFTSAnnualShares, _readFTSAnnualSharesFromCache, _writeFTSCache,
  // Outage 08.12.2026: revenue fallback seams (tests/fts-revenue-outage-fill.test.js).
  _storedRevenue, _nonZeroOperatingRevenueEnds, _resolveFTSRevenue, _stampCarriedRevenue, _revenueBoardCheck, REVENUE_FILL_SOURCE,
  _silentErrorCounts: () => ({ lamp: _lampErrors, needsFullPull: _needsFullPullThrew, corruptYoung: _corruptYoungSnapshots, ftsCacheParse: _ftsCacheParseErrors, snapshotDelete: _snapshotDeleteErrors, manifestCheckpoint: _manifestCheckpointErrors, symbolsNormalized: _symbolsNormalized, sharesAverageCarried: _sharesAverageCarriedTickers.size, sharesBalanceFallback: _sharesBalanceFallbackTickers.size, sharesCarryBlocked: _sharesCarryBlockedTickers.size, ..._revenueOutageCounters() }),
  _resetSilentErrorCounts: () => { _lampErrors = 0; _needsFullPullThrew = 0; _corruptYoungSnapshots = 0; _ftsCacheParseErrors = 0; _snapshotDeleteErrors = 0; _manifestCheckpointErrors = 0; _symbolsNormalized = 0; _sharesAverageCarriedTickers = new Set(); _sharesBalanceFallbackTickers = new Set(); _sharesCarryBlockedTickers = new Set(); _revenueOutage = _newRevenueOutage(); },
  _removeStaleFiles,
  // audit fix BH-042/BH-047: pure decisions fuer TDD.
  shouldRetryKosdaq, nextNotFoundState,
  shouldRetryCaClass, caClassCandidates, pickCaClassLine, resolveCaClassSymbol, caClassRetryStock,
  // Tag 645: MX-Schraegstrich-Normalisierung fuer TDD (belegter Datenfehler 19.08.).
  normalizeYahooSymbol,
  // audit fix BH-043: shared request-spacing gate fuer TDD (timing test, no network).
  acquireYfSlot, _setYfGateSleepMs: (ms) => { _yfGateSleepMs = ms; _yfGateNextSlotAt = 0; },
  YF_REQUESTS_PER_TICKER, _getYfGateSleepMs: () => _yfGateSleepMs,
  // V-SK-001 (Hard Review 2026-07-31): FX-rate validity predicate fuer TDD.
  _isValidFxRate,
  // P0-Haertung 2 (09.08.2026): FX-Ehrlichkeit als Seams — der Waechter
  // tests/p0-haertung2-fx-ehrlichkeit.test.js FUEHRT diese Entscheidungen aus,
  // statt den Quelltext nach Schreibmustern abzusuchen. _FX_TO_USD/_FX_PROVENANCE
  // sind die LEBENDEN Tabellen: Tests spielen darueber eine Kunst-Waehrung ein und
  // brauchen dafuer weder Netz noch eine manipulierte fx-rates.json.
  _fxFactorFor, _stampFxSource, _quoteHasSubstance, _resolveTradingFx,
  // Waehrungs-Chunk 1 (16.08.2026): Handelskurs-Stempel als Seam fuer
  // tests/waehrung-handelskurs.test.js.
  _stampeHandelskurs,
  // Review-Fix 16.08.: die Misch-Verhaeltnis-Liste als Seam — tests/waehrung-handelskurs.test.js
  // baut sie fuer die Ausbau-Probe wirklich aus und sieht den Waechter rot werden, statt sich
  // auf ein Schreibmuster im Quelltext zu verlassen.
  MISCH_VERHAELTNIS_METRIKEN,
  // Pence-Trennung 02.09.2026: die beiden Einheiten-Klassen als Seam — der Waechter
  // (tests/waehrung-pence-aggregat.test.js) prueft an der LEBENDEN Liste, dass Kursziele
  // und Groessen nicht wieder in denselben Topf wandern.
  HANDELS_METRIKEN, HANDELS_AGGREGAT_METRIKEN,
  _FX_TO_USD: FX_TO_USD, _FX_PROVENANCE: FX_PROVENANCE,
  // Review-Nachzug (09.08.2026): Befund A (fail-closed bei werfender Umrechnung),
  // Befund B (Zwei-Bein-Stempel), Befund C (EINE Marker-Konstante — der Waechter
  // scripts/watch-fx-sanity.js importiert sie hier statt ein eigenes Literal zu fuehren).
  _convertSnapshotToUSDGuarded, _stampTradingFxSource, _fxMarkerFor,
  FX_MARKER_HARDCODED, FX_PROVENANCE_HARDCODED,
  // NRB-SK-001 (Hard Review 2026-07-31): fuer TDD.
  _nullOutImpossibleZeroRevenue,
  // _COURT-FTI-NULLWERTE-2026-09-02 (FN-6): die Jahres-Buendel-Entscheidung, der
  // Null-GP-Guard und der Lauf-Zaehler als Seams — der Waechter
  // (tests/fti-jahresbuendel-nullwerte.test.js) FUEHRT sie aus, statt sie nachzubauen
  // (Fehlerklasse F1334, dieselbe Begruendung wie beim Quartals-Seam Tag 559).
  // _deriveOpIncForFinancials liegt dabei, weil BP-9 am Objekt zeigen muss, dass das
  // Nullen der GP-Reihe der Financials-Ableitung nichts entzieht — die Entlastung fuer
  // die groesste genullte Teilmenge (271 Banken).
  // T200: die Bilanzreihen-Entscheidung + ihr Zaehler, damit der Waechter die ECHTE Regel
  // ausfuehrt statt sie nachzubauen (Fehlerklasse F1334).
  chooseAnnualBalance, BALANCE_TAG211L_FIELDS,
  _balanceSchemaTally: () => _balanceSchemaWins,
  mergeAnnualIncomeBundle, _newerAnnualYear, _incomeBundleDensity, _nullOutAllZeroGrossProfit,
  _deriveOpIncForFinancials, _boersenSuffix, _recordGpZeroCoding, _gpZeroCodingOfWinner,
  // A' (05.09.2026): die Ableitungsregel und ihr Zaehler, exportiert fuer tests/gp-derived-cogs.test.js.
  _deriveGrossProfitFromCogs, GP_DERIVED_SOURCE, mapFTSToAnnual,
  _gpDerivedTally: () => ({ rows: _gpDerivedRows, rejectedRows: _gpDerivedRejected, skippedRows: _gpDerivedSkipped }),
  // 06.09.2026: Zaehler der verworfenen fuehrenden leeren FTS-Quartale, exportiert fuer tests/fts-leading-empty-quarter.test.js.
  _ftsLeadingEmptyTally: () => ({ dropped: _ftsLeadingEmptyDropped }),
  _dropLeadingEmptyQuarters,
  _resetFtsLeadingEmptyTally: () => { _ftsLeadingEmptyDropped = 0; },
  _gpZeroCodingTally: () => ({ rows: _gpZeroCodingRows, bySuffix: { ..._gpZeroCodingBySuffix }, bySector: { ..._gpZeroCodingBySector } }),
  _resetGpZeroCodingTally: () => { _gpZeroCodingRows = 0; _gpZeroCodingBySuffix = Object.create(null); _gpZeroCodingBySector = Object.create(null); } };
