'use strict';
/**
 * scripts/update-ath-state.js — täglicher, BILLIGER ATH-Fortschrieb (Masterplan 2.2c).
 *
 * Liest external-data/ath-state.json (committet, klein — der einzige ATH-Vertrag,
 * den die CI sieht; die Max-Historie prices-max/ lebt per GG7c AUSSERHALB des
 * CI-Checkouts und wird nur lokal vom Batch scripts/backfill-prices-max.js gepflegt)
 * und den 400-Tage-Preis-Store (prices/history/, 32 Shards). Je Ticker im State:
 *   - neue Tages-Schlusskurse > ath  -> ath/athDate anheben (ATH kann nur steigen),
 *     seit 23.12.2026 nur aus ABGESCHLOSSENEN Handelstagen (finishedBars unten)
 *   - lastClose/lastDate nachziehen  (Quelle der Abstands-Anzeige im Export; das ist der
 *     jüngste Kurs, auch der eines noch laufenden Handelstags)
 *   - SPLIT-WÄCHTER: adjclose ist RÜCK-adjustiert — nach einem Split re-basiert der
 *     Store historische Tage (fetched-wins-Merge, Ledger A7-b). Der beim Seeding
 *     eingefrorene Referenzpunkt (refDate/refClose) weicht dann ab -> needsReseed:true,
 *     Anzeige wird null (ehrlich), bis der lokale Max-Batch neu seedet. NIE stille
 *     falsche ATH-Anzeige nach Splits (NVDA-10:1-Falle).
 * Ticker OHNE State-Eintrag werden NIE hier ergänzt (kein Max-Wissen ohne Max-Pull) —
 * Neuzugänge holt der lokale Batch on-demand (2.2, Vorgehen 4).
 *
 * Anzeige-Semantik: Abstand = lastClose/ath − 1 (Verhältnis in Handelswährung —
 * währungsfrei wie Forward-Returns, L18). Reine ANZEIGE, nie Score-Input (Grundgesetz 1).
 *
 * Usage: node scripts/update-ath-state.js [--state <file>] [--prices-dir <dir>]
 * Exit 0 = ok (auch "kein State" = No-op) · 1 = harter I/O-Fehler.
 */
const fs = require('fs');
const path = require('path');
const store = require('../lib/price-history-store.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_STATE = path.join(REPO_ROOT, 'external-data', 'ath-state.json');
// Vertrag: store.loadAll(dir) hängt 'history' SELBST an (price-history-store.js
// HISTORY_DIRNAME) — deshalb der ELTERN-Ordner prices/, identisch zu allen anderen
// loadAll-Aufrufern (pull-historical-prices.js './prices', rank-ic loadPriceIndexOrThrow
// prices/, Tag-321-Fix R2.3). Zeigte er auf prices/history, suchte der Store unter
// prices/history/history/ -> leer -> ATH-State bekam nie Schlusskurse/Split-Erkennung.
const DEFAULT_PRICES = path.join(REPO_ROOT, 'prices');
// Split-Wächter-Toleranz: adjclose driftet durch Dividenden-Re-Adjustierung leicht;
// echte Splits springen um Faktoren (2x/4x/10x). 5 % trennt beides sauber.
const REF_DRIFT_TOLERANCE = 0.05;
// Verified highs as of the run of 2026-12-23 (see applyHighBase); applied once, marked in state.highBase.
const DEFAULT_HIGH_BASE = path.join(REPO_ROOT, 'external-data', 'ath-high-base-2026-12-23.json');
// Yahoo keeps revising Santiago closes for days after the session (measured 25.08.-23.12.2026: 253 of 528 newest
// closes changed later, 29 of 528 after four more sessions; all other exchanges 46 of 47,161). Such a close counts
// only once this many later bars exist.
const SANTIAGO_LATER_BARS = 5;
// A day-to-day fall below this looks like a split the older bars were not adjusted for (see advanceEntry).
const SPLIT_FALL = 0.71;
// A close above this multiple of the high is a unit or data error (4722.T 2026-12-22: 24 billion instead of 2,434).
const MAX_HIGH_STEP = 3;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function isJsonObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function monthsBetween(fromIso, toIso) {
  const a = new Date(fromIso + 'T00:00:00Z'), b = new Date(toIso + 'T00:00:00Z');
  return Math.max(0, Math.round((b - a) / 86400000 / 30.44));
}

/**
 * Bars whose close is final. The daily run pulls while exchanges trade, and the high is only ever raised, so an
 * intraday price stayed as a false all-time high for good (review of PR #247, 23.12.2026).
 * - Dated before the run day (UTC): bars carry the exchange's own calendar day (exchangeLocalDate), and every session
 *   ends before its own day ends in UTC, from Auckland to Toronto. The run day's bar is read by the next run.
 * - The newest bar only when the series was fetched in this run: the store keeps the old series when a fetch fails, so
 *   an unfinished bar could stay there for good. A bar with a later one behind it was fetched again after its session
 *   (the merge rebuilds the whole fetched window).
 * @param {Array<{date:string, close:number}>} byDate valid bars, oldest first.
 * @param {{runDay:string, fetched?:boolean, laterBars?:number}} opts run day (UTC), whether this run fetched the
 *   series, and how many later bars a close needs (Santiago).
 * @returns {Array<{date:string, close:number}>}
 */
function finishedBars(byDate, { runDay, fetched = false, laterBars = 0 } = {}) {
  if (!ISO_DAY.test(runDay || '')) throw new Error('[ath] finishedBars needs the run day (YYYY-MM-DD), got ' + runDay);
  const need = Math.max(laterBars, fetched ? 0 : 1);
  return byDate.filter((b, i) => b.date < runDay && byDate.length - 1 - i >= need);
}

// Pure Kernlogik (testbar): einen State-Eintrag gegen die Store-Serie fortschreiben.
// series = [{date, close}] beliebiger Ordnung; opts wie finishedBars. Mutiert nichts; liefert neuen Eintrag.
function advanceEntry(entry, series, opts) {
  const out = Object.assign({}, entry);
  if (!Array.isArray(series) || series.length === 0) return out;
  const byDate = series.filter((b) => b && b.date && Number.isFinite(b.close) && b.close > 0)
    .slice().sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!byDate.length) return out;
  // Split-Wächter: Referenzpunkt im Store nachschlagen (exakter Tag).
  if (out.refDate && Number.isFinite(out.refClose)) {
    const ref = byDate.find((b) => b.date === out.refDate);
    if (ref) {
      if (Math.abs(ref.close / out.refClose - 1) > REF_DRIFT_TOLERANCE) {
        out.needsReseed = true; // Re-Basierung erkannt (Split/Adjustierung) — Anzeige aus
      }
    } else if (byDate[0].date > out.refDate) {
      // refDate aus dem rollenden ~400-Tage-Fenster HERAUSGEALTERT (ältester Bar jünger als
      // refDate): byDate.find bliebe für immer undefined -> der Split-Wächter wäre dauerhaft
      // lautlos aus (echter Split nie erkannt, ath friert auf Vor-Split-Skala). Reseed
      // erzwingen -> backfill-prices-max verankert refDate/refClose neu, Anzeige aus bis dahin.
      // (Der Übergang wird in der [ath]-Summenzeile mitgezählt — kein neuer stiller Zustand.)
      out.needsReseed = true;
    }
    // sonst: refDate fehlt als Loch MITTEN im Fenster (Feiertag/Datenloch) -> kein Urteil.
  }
  const newest = byDate[byDate.length - 1];
  out.lastClose = newest.close;
  out.lastDate = newest.date;
  // BH-184: a corrupt/missing out.ath (e.g. null) must not silently become the
  // 400-day window's high via JS coercion (`b.close > null` -> `b.close > 0`,
  // true for every close since byDate is already filtered to close > 0) — that
  // would plant a fake, too-low ATH instead of the honest "no display until
  // reseed". Schema-guard before the bump loop: non-finite/<=0 ath -> reseed.
  if (!out.needsReseed && !(Number.isFinite(out.ath) && out.ath > 0)) {
    out.needsReseed = true;
  }
  if (!out.needsReseed) {
    // The store keeps bars older than the fetched window as they were, so after a split they stay unadjusted, and right
    // after a reseed they raised the high again (CRWD 488.76 of June 2025 over the true 278.86). The seed read the full
    // history up to its day, so a bar older than the seed and before such a fall is skipped.
    let split = 0;
    byDate.forEach((b, i) => { if (i > 0 && b.close < byDate[i - 1].close * SPLIT_FALL) split = i; });
    const unadjustedBefore = split > 0 && ISO_DAY.test(out.seededAt || '') ? byDate[split].date : '';
    const high = { ath: out.ath, athDate: out.athDate };
    for (const b of finishedBars(byDate, opts)) {
      if (b.date < unadjustedBefore && b.date < out.seededAt) continue;
      if (b.close > high.ath * MAX_HIGH_STEP) { out.needsReseed = true; return out; }
      if (b.close > high.ath) { high.ath = b.close; high.athDate = b.date; }
    }
    if (newest.close > high.ath * MAX_HIGH_STEP) { out.needsReseed = true; return out; }
    Object.assign(out, high);
  }
  return out;
}

/**
 * One-time repair of highs that were raised from unfinished sessions before 23.12.2026: every high goes back to the
 * verified high of the base file (rebuilt from the committed state and price history with the rules above), then
 * advanceEntry raises it again from finished closes only. A step in the updater and not an edit of ath-state.json,
 * because the daily run rewrites that file: whatever a run writes before this change is live is repaired as well.
 * Runs once (the caller checks state.highBase), so a later dividend adjustment of the store cannot lower a high through it.
 * Untouched: entries without a base, seeded anew since then, or waiting for a reseed.
 * @param {object} state parsed ath-state.json (mutated).
 * @param {{day:string, entries:Object<string,[number,string,string]>}} base ticker -> [ath, athDate, seededAt].
 * @returns {number} number of highs changed.
 */
function applyHighBase(state, base) {
  if (!isJsonObject(base) || !ISO_DAY.test(base.day || '') || !isJsonObject(base.entries)) {
    throw new Error('[ath] high base file malformed (day/entries)');
  }
  let changed = 0;
  for (const [ticker, entry] of Object.entries(state.entries)) {
    const b = Object.prototype.hasOwnProperty.call(base.entries, ticker) ? base.entries[ticker] : null;
    if (!b || entry.needsReseed || b[2] !== entry.seededAt) continue;
    if (!(Number.isFinite(b[0]) && b[0] > 0 && ISO_DAY.test(b[1]))) throw new Error('[ath] high base entry malformed: ' + ticker);
    if (entry.ath === b[0] && entry.athDate === b[1]) continue;
    state.entries[ticker] = { ...entry, ath: b[0], athDate: b[1] };
    changed++;
  }
  state.highBase = base.day;
  return changed;
}

// Anzeige-Felder für den Export (null-sicher; needsReseed/lückenhaft -> null).
function displayFor(entry) {
  if (!entry || entry.needsReseed) return null;
  if (!Number.isFinite(entry.ath) || entry.ath <= 0 || !Number.isFinite(entry.lastClose) || !entry.athDate || !entry.lastDate) return null;
  // AT-SK-ATH-001 (P1-Welle 1): ath/athDate stammen aus dem lokalen Max-Batch (prices-max/),
  // lastClose/lastDate aus dem rollenden 400-Tage-Store. Bleibt ein Ticker im 400d-Store
  // stehen (Handelsaussetzung, Pull-Luecke), liegt athDate NACH dem letzten Schlusskurs.
  // monthsBetween klemmt die negative Differenz per Math.max(0,…) auf 0 — die Zeile behauptet
  // dann "ATH heute", und distancePct vergleicht zwei Staende, die nie gleichzeitig galten.
  // Live: 1 von 956 Eintraegen (CSH-UN.TO, athDate 2026-07-03 > lastDate 2026-06-15).
  // Kein Reseed-Flag (das gehoert dem Split-Waechter), sondern ehrliches "keine Anzeige",
  // bis der Schlusskurs-Store den ATH-Tag erreicht hat — dann kommt die Zeile von selbst
  // zurueck, ohne dass irgendwo ein Zustand nachgezogen werden muss.
  if (entry.athDate > entry.lastDate) return null;
  // The newest price can stand above the stored high, which takes finished closes only: then today's price is the
  // highest known one. Distance 0 with today's date; never a positive distance or a lower, older high (23.12.2026).
  if (entry.lastClose > entry.ath) return { distancePct: 0, athDate: entry.lastDate, monthsAgo: 0, lastDate: entry.lastDate };
  return {
    distancePct: +((entry.lastClose / entry.ath - 1) * 100).toFixed(1), // <=0 unter ATH
    athDate: entry.athDate,
    monthsAgo: monthsBetween(entry.athDate, entry.lastDate),
    // BH-129: lastDate roh durchreichen — der Export hatte bislang KEINERLEI
    // Zeilen-Datum im ath-Payload, nur den globalen state.asOf-Gesamtstempel.
    // Bei einem lueckenhaften Preis-Store (Ticker seit Wochen ohne neuen Bar)
    // sah eine 32-Tage-alte distancePct unter frischem asOf wie eine heutige
    // Zahl aus. displayFor kennt state.asOf selbst nicht (wird ihm nicht
    // durchgereicht) — lastDate roh exportieren laesst jeden Konsumenten (z.B.
    // Findash) selbst entscheiden, ab wann "zu alt" ist, statt hier eine
    // Schwelle zu erfinden.
    lastDate: entry.lastDate,
  };
}

/** Reason codes of athReason (the wording lives in findash, see docs/findash-export-v1.md). */
const ATH_REASON_CODES = Object.freeze(['not-seeded', 'reseed-needed', 'close-before-ath', 'entry-incomplete', 'state-unreadable']);
/**
 * Why the export shows no ATH for a ticker (23.11.2026, card data contract): a code for exactly the
 * case displayFor() returned null, else null. An ATH needs the full price history (prices-max/, the
 * local batch scripts/backfill-prices-max.js, which nothing runs on a schedule); the 400-day store
 * cannot stand in, a 400-day high is not an ATH. needsReseed has several causes (split re-basing, an
 * anchor day aged out of the store, a damaged entry), so its code does not claim a split.
 * @param {object|undefined} entry ath-state entry of the ticker (undefined = never seeded).
 * @returns {string|null}
 */
function athReasonFor(entry) {
  if (displayFor(entry) !== null) return null;
  if (!entry) return 'not-seeded';
  if (entry.needsReseed) return 'reseed-needed';
  if (entry.athDate && entry.lastDate && entry.athDate > entry.lastDate) return 'close-before-ath';
  return 'entry-incomplete';
}

// Store->History laden, fail-loud statt still leer (Muster rank-ic loadPriceIndexOrThrow,
// Tag 321). Ein leerer Index ODER ein fehlender Frische-Stempel (_meta.json) bedeutet,
// dass dieser Lauf NICHTS fortschreibt — nach dem F3-Miss (falscher pricesDir -> {}) darf
// ein toter ATH-Lauf nie wieder still grün durchlaufen. Wirft -> Node beendet mit Exit != 0.
function loadHistoryOrDie(pricesDir) {
  const history = store.loadAll(pricesDir);
  if (Object.keys(history).length === 0 || store.loadMeta(pricesDir) == null) {
    throw new Error(
      '[ath] Preis-Store LEER/ungestempelt aus ' + pricesDir + ' — der ATH-Fortschrieb würde '
      + 'nichts tun (kein Schlusskurs-Nachzug, kein Split-Wächter). Erwartet wird das '
      + 'prices-Verzeichnis (der Store hängt "history" selbst an), nicht prices/history.',
    );
  }
  return history;
}

// Tickers whose series was fetched in the run of runDay (prices/<runDay>.json, merge-price-shards.js), null without the file.
function fetchedOn(pricesDir, runDay) {
  const file = path.join(pricesDir, runDay + '.json');
  if (!fs.existsSync(file)) return null;
  const daily = JSON.parse(fs.readFileSync(file, 'utf8'));
  return new Set(Object.keys(daily).filter((t) => daily[t] && daily[t].pulledOn === runDay));
}

function loadHighBase(file = DEFAULT_HIGH_BASE) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

function runUpdateAthState(stateFile, pricesDir, deps = {}) {
  const existsSync = deps.existsSync || fs.existsSync;
  const readFileSync = deps.readFileSync || fs.readFileSync;
  const loadHistory = deps.loadHistory || loadHistoryOrDie;
  const writeState = deps.writeFileAtomic || writeFileAtomic;
  const today = deps.today || (() => new Date().toISOString().slice(0, 10));
  const loadFetched = deps.loadFetched || fetchedOn;
  const loadBase = deps.loadHighBase || loadHighBase;
  const log = deps.log || console.log;
  let state;
  if (!existsSync(stateFile)) {
    log('[ath] kein ath-state.json — No-op (Seeding via backfill-prices-max.js)');
    return;
  }
  // BH-137: ENOENT (Bootstrap, legitimes No-op) und ein EXISTIERENDER, aber
  // kaputter/truncierter committeter State duerfen nicht denselben stillen
  // No-op-Pfad nehmen — sonst friert ein korrupter Vertrag lautlos ein statt
  // aufzufallen. existsSync trennt beide Faelle; ein Parse-Fehler auf einer
  // vorhandenen Datei ist jetzt fail-loud (wie loadHistoryOrDie unten).
  try { state = JSON.parse(readFileSync(stateFile, 'utf8')); }
  catch (e) {
    throw new Error('[ath] ' + stateFile + ' existiert, ist aber nicht lesbar/parsebar (' + e.message + ') — fail-loud statt stillem No-op auf einem korrupten committeten Vertrag.');
  }
  // A parseable non-object must not collapse through `state.entries || {}` into
  // a healthy empty-state no-op. Every committed artifact revision and the
  // producer use an own JSON object at both the root and entries boundaries.
  if (!isJsonObject(state)) {
    throw new Error('[ath] ATH state root must be a non-null, non-array object: ' + stateFile);
  }
  if (!Object.prototype.hasOwnProperty.call(state, 'entries') || !isJsonObject(state.entries)) {
    throw new Error('[ath] ATH state entries must be a non-null, non-array object: ' + stateFile);
  }
  const entries = state.entries;
  for (const [ticker, entry] of Object.entries(entries)) {
    if (!isJsonObject(entry)) {
      throw new Error('[ath] ATH state entry ' + JSON.stringify(ticker)
        + ' must be a non-null, non-array object: ' + stateFile);
    }
  }
  const tickers = Object.keys(entries);
  if (!tickers.length) { log('[ath] ath-state leer — No-op'); return; }
  const history = loadHistory(pricesDir);
  // The run's frozen start day (daily-pull.yml) when it is earlier: a run over midnight UTC pulled before the clock's day.
  const clockDay = today();
  const frozen = process.env.RUN_DATE_UTC;
  const runDay = ISO_DAY.test(frozen || '') && frozen < clockDay ? frozen : clockDay;
  const fetched = loadFetched(pricesDir, runDay);
  if (!fetched) log(`::warning::[ath] ${runDay}.json missing in ${pricesDir}: the newest close of every series counts one run later.`);
  let repaired = 0;
  if (!state.highBase) {
    const base = loadBase();
    if (base) repaired = applyHighBase(state, base);
    else log('::warning::[ath] high base file missing and state.highBase not set: highs from unfinished sessions stay unrepaired.');
  }
  let bumped = 0, reseed = 0, touched = 0;
  for (const t of tickers) {
    const before = entries[t];
    const after = advanceEntry(before, history[t], {
      runDay, fetched: !!fetched && fetched.has(t), laterBars: t.endsWith('.SN') ? SANTIAGO_LATER_BARS : 0,
    });
    if (after.needsReseed && !before.needsReseed) reseed++;
    if (after.ath > before.ath) bumped++;
    if (JSON.stringify(after) !== JSON.stringify(before)) touched++;
    entries[t] = after;
  }
  state.asOf = clockDay;
  writeState(stateFile, JSON.stringify(state, null, 1));
  log(`[ath] ${tickers.length} Ticker · ${touched} aktualisiert · ${bumped} neue ATHs · ${repaired} repariert · ${reseed} needsReseed (Split-Wächter)`);
}

function main() {
  const args = process.argv.slice(2);
  const getArg = (k, dflt) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : dflt; };
  const stateFile = path.resolve(getArg('--state', DEFAULT_STATE));
  const pricesDir = path.resolve(getArg('--prices-dir', DEFAULT_PRICES));
  return runUpdateAthState(stateFile, pricesDir);
}

module.exports = { advanceEntry, finishedBars, applyHighBase, loadHighBase, SANTIAGO_LATER_BARS, displayFor, athReasonFor, ATH_REASON_CODES, monthsBetween, loadHistoryOrDie, runUpdateAthState, REF_DRIFT_TOLERANCE };
if (require.main === module) main();
