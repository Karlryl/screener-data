'use strict';
/**
 * scripts/update-ath-state.js — täglicher, BILLIGER ATH-Fortschrieb (Masterplan 2.2c).
 *
 * Liest external-data/ath-state.json (committet, klein — der einzige ATH-Vertrag,
 * den die CI sieht; die Max-Historie prices-max/ lebt per GG7c AUSSERHALB des
 * CI-Checkouts und wird nur lokal vom Batch scripts/backfill-prices-max.js gepflegt)
 * und den 400-Tage-Preis-Store (prices/history/, 32 Shards). Seit 23.12.2026 zählen nur
 * die Kurse, die der Abruf DIESES Laufs geliefert hat (prices/<Lauftag>.json, Feld
 * fetchedFrom = erster gelieferter Tag). Ältere Kurse im Store sind Reste früherer Abrufe
 * ohne spätere Splits und Dividenden. Je Ticker im State:
 *   - PREISBASIS: adjclose ist RÜCK-adjustiert, jede spätere Dividende multipliziert alle
 *     früheren Kurse mit einem Faktor. Die Prüftage (anchors) zeigen ihn; das Hoch wird
 *     mit ihm auf die heutige Basis gebracht. Ein Sprung über REF_DRIFT_TOLERANCE (Split)
 *     -> needsReseed:true, Anzeige null, bis der lokale Max-Batch neu seedet (NVDA-10:1-Falle).
 *     Sind die Prüftage nicht geliefert oder uneinig -> hold 'basis-unproven': Anzeige null.
 *     Fehlende Prüftage heilt der nächste volle Abruf. Uneinig sind sie, wenn der Anbieter nur
 *     einen Teil der Reihe ändert (etwa eine frühere Dividende); das endet meist erst mit einem Neuabruf.
 *   - gelieferte Schlusskurse ABGESCHLOSSENER Handelstage > ath -> ath/athDate anheben;
 *     ein verdächtiger Ausreißer hebt nicht an, er macht die Anzeige leer (hold 'suspicious-close')
 *   - sieht ein Kurssprung nach einer Aktienteilung aus, die Yahoo in die älteren Kurse nicht
 *     eingerechnet hat (splitDoubts der Tagesdatei) -> hold 'split-basis-unproven', Anzeige null
 *   - lastClose/lastDate nachziehen  (Quelle der Abstands-Anzeige im Export; das ist der
 *     jüngste Kurs bis zum Lauftag, auch der eines noch laufenden Handelstags)
 *   - in diesem Lauf nicht abgerufen -> Eintrag bleibt, wie er ist (Kurs und Hoch stehen
 *     auf derselben alten Basis).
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
const rules = require('../lib/ath-closes.js');
const { ISO_DAY } = rules;

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_STATE = path.join(REPO_ROOT, 'external-data', 'ath-state.json');
// Vertrag: store.loadAll(dir) hängt 'history' SELBST an (price-history-store.js
// HISTORY_DIRNAME) — deshalb der ELTERN-Ordner prices/, identisch zu allen anderen
// loadAll-Aufrufern (pull-historical-prices.js './prices', rank-ic loadPriceIndexOrThrow
// prices/, Tag-321-Fix R2.3). Zeigte er auf prices/history, suchte der Store unter
// prices/history/history/ -> leer -> ATH-State bekam nie Schlusskurse/Split-Erkennung.
const DEFAULT_PRICES = path.join(REPO_ROOT, 'prices');
// Split-Wächter-Toleranz seit dem letzten Lauf mit Abruf: eine Dividende verschiebt die Basis leicht und wird
// eingerechnet; echte Splits springen um Faktoren (2x/4x/10x). 5 % trennt beides sauber.
const REF_DRIFT_TOLERANCE = 0.05;
// Highs proven on the full histories of 23.12.2026 (see repairStart).
const DEFAULT_HIGH_BASE = path.join(REPO_ROOT, 'external-data', 'ath-high-base-2026-12-23.json');
// A close above this multiple of the high is not taken for a high (4722.T: 24 billion instead of 2,434 after Yahoo
// listed a 1:10,000,000 reverse split).
const MAX_HIGH_STEP = 3;
// Reasons an entry is held back; decided anew in every run that fetched the ticker.
const HOLD_CODES = Object.freeze(['basis-unproven', 'split-basis-unproven', 'suspicious-close']);

function isJsonObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function monthsBetween(fromIso, toIso) {
  const a = new Date(fromIso + 'T00:00:00Z'), b = new Date(toIso + 'T00:00:00Z');
  return Math.max(0, Math.round((b - a) / 86400000 / 30.44));
}

/**
 * The entry the daily update starts from. Highs were raised from unfinished sessions and from bars without later splits
 * until 23.12.2026, so an entry without anchors (never advanced by this code) starts from the base file instead of its
 * stored high; every later finished close is read again from the store. Decided per entry in every run, not by a date or
 * a global mark: whatever a run writes before this change is live is repaired as well, and an entry counts as repaired
 * only once a fetch has proven the basis (it then has anchors).
 * @param {object} entry State entry.
 * @param {?[?number, ?string, string, Object<string, number>, string=]} base [ath, athDate, seededAt, anchors] of the ticker; a fifth
 *   value is the day of a step that looks like a split the older closes lack, before the daily window.
 * @returns {?object} Entry with proven high and anchors, null when there is no base for this seed.
 */
function repairStart(entry, base) {
  if (entry.anchors || !base || base[2] !== entry.seededAt) return null;
  return { ...entry, ath: base[0], athDate: base[1], anchors: base[3], ...(base[4] && { hold: 'split-basis-unproven', holdDate: base[4] }) };
}

/**
 * Pure core: advance one state entry by the bars this run's fetch delivered.
 * @param {object} entry State entry (not mutated).
 * @param {Array<{date:string, close:number}>} series Stored series of the ticker.
 * @param {{runDay:string, from:?string, doubts?:Array<[string, number]>, ticker?:string, refuted?:object, base?:Array}} opts Run
 *   day (UTC); first day this run's fetch delivered, null when the ticker was not fetched; its steps that look like an
 *   unadjusted split; table of refuted closes; base of the ticker.
 * @returns {object} New entry.
 */
function advanceEntry(entry, series, { runDay, from, doubts = [], ticker = '', refuted = {}, base = null } = {}) {
  const repair = entry.needsReseed ? null : repairStart(entry, base);
  const held = (e, hold, holdDate) => { const o = { ...e, hold }; if (holdDate) o.holdDate = holdDate; return o; }; // an older open doubt keeps its day
  if (!from) {
    // Not fetched: price and high stand on the same old basis, so nothing moves. Only a high known to be wrong is not shown.
    return repair && (repair.hold || !(Math.abs(repair.ath / entry.ath - 1) < 0.0005)) ? held(entry, 'basis-unproven') : { ...entry };
  }
  if (!ISO_DAY.test(runDay || '')) throw new Error('[ath] advanceEntry needs the run day (YYYY-MM-DD), got ' + runDay);
  // Bars before the first delivered day are leftovers of older fetches; a bar after the run day is no price of today.
  const bars = rules.validBars(Array.isArray(series) ? series : []).filter((b) => b.date >= from && b.date <= runDay);
  if (!bars.length) return held(entry, 'basis-unproven');
  const newest = bars[bars.length - 1];
  const priced = { ...entry, lastClose: newest.close, lastDate: newest.date };
  if (priced.needsReseed) return priced;
  const start = { ...(repair || entry), lastClose: newest.close, lastDate: newest.date };
  // BH-184: a corrupt/missing ath (e.g. null) must not become the window's high via JS coercion. No anchors and no base:
  // an entry of the old form whose high nothing proves.
  if (!(Number.isFinite(start.ath) && start.ath > 0) || !start.anchors) return { ...priced, needsReseed: true };

  const factor = rules.basisFactor(start.anchors, bars);
  if (factor === null) return held(priced, 'basis-unproven');
  if (Math.abs(factor - 1) > REF_DRIFT_TOLERANCE) return { ...priced, needsReseed: true };
  // The high's own bar, when delivered, is the exact value on today's basis. If the vendor revised it on its own, the high
  // before it is the start and every close since then is read again; without that one the high is no longer known.
  // The same when the table has since refuted it (a row can come after the daily update took the close for the high).
  const closeOn = new Map(bars.map((b) => [b.date, b]));
  const usable = new Set(rules.withoutRefuted(ticker, bars, refuted));
  const inTable = new Set((Object.prototype.hasOwnProperty.call(refuted, ticker) ? refuted[ticker] : []).map((x) => x.date));
  // A weekday inside the delivered days that Yahoo does not send: its close is not proven, right or wrong.
  const gone = (day) => day >= from && !rules.isWeekend(day) && !closeOn.has(day);
  const onBasis = ([high, day]) => {
    const bar = closeOn.get(day);
    if (bar ? !usable.has(bar) : inTable.has(day)) return null;
    if (!bar) return gone(day) ? null : [high * factor, day];
    const own = bar.close;
    return Math.abs(own / (high * factor) - 1) <= rules.ANCHOR_AGREE ? [own, day] : null;
  };
  const before = start.before ? onBasis(start.before) : null;
  // A day that is gone mostly comes back, so the lower high before it does not stand in; only a higher close ends the doubt.
  const missing = gone(start.athDate) && !inTable.has(start.athDate);
  const high = missing ? [start.ath * factor, start.athDate] : onBasis([start.ath, start.athDate]) || before;
  if (!high) return held(priced, 'basis-unproven');
  let [ath, athDate] = high;

  const finished = rules.finishedBars(bars, runDay, rules.laterBarsFor(ticker));
  const anchors = factor !== 1 || rules.anchorsAge(start.anchors, finished) ? rules.pickAnchors(finished) : start.anchors;
  const out = { ...start, ath, athDate, anchors, ...(before && before !== high && { before }) };
  if (!before || before === high) delete out.before;
  for (const field of ['refDate', 'refClose', 'beforeFilled', 'hold', 'holdDate']) delete out[field]; // the first three: older forms
  let top = null;
  for (const b of finished) {
    if (!usable.has(b) || b.close <= ath) continue;
    if (b.close > ath * MAX_HIGH_STEP) return held(out, 'suspicious-close', b.date);
    ath = b.close; athDate = b.date; top = b;
  }
  if (missing && !top) return held(out, 'basis-unproven');
  if (!usable.has(newest) || newest.close > ath * MAX_HIGH_STEP) return held(out, 'suspicious-close', newest.date);
  // Only the highest close matters. A suspicious one leaves the high unknown, it is never replaced by the next lower one.
  for (const b of [top, newest.close > ath ? newest : null]) {
    if (b && rules.isSuspicious(bars, bars.indexOf(b))) return held(out, 'suspicious-close', b.date);
  }
  // A step that looks like a split the older closes lack: the high stands only if it is the same either way.
  if (doubts.length) {
    const either = rules.highIfSplit([{ date: high[1], close: high[0] }, ...finished.filter((b) => usable.has(b)), newest], doubts);
    if (Math.abs(either / Math.max(ath, newest.close) - 1) > rules.ANCHOR_AGREE) return held(out, 'split-basis-unproven', doubts[0][0]);
  }
  // It stays unknown when the day in doubt leaves the window undecided.
  if (start.holdDate < bars[0].date) return held(out, start.hold, start.holdDate);
  return { ...out, ath, athDate, ...(top && { before: high }) };
}

// Anzeige-Felder für den Export (null-sicher; needsReseed/hold/lückenhaft -> null).
function displayFor(entry) {
  if (!entry || entry.needsReseed || entry.hold) return null;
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
  // provisional: that price is no proven closing high (its session may still be running); absent otherwise.
  if (entry.lastClose > entry.ath) return { distancePct: 0, athDate: entry.lastDate, monthsAgo: 0, lastDate: entry.lastDate, provisional: true };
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
const ATH_REASON_CODES = Object.freeze(['not-seeded', 'reseed-needed', ...HOLD_CODES, 'close-before-ath', 'entry-incomplete', 'state-unreadable']);
/**
 * Why the export shows no ATH for a ticker (23.11.2026, card data contract): a code for exactly the
 * case displayFor() returned null, else null. An ATH needs the full price history (prices-max/, the
 * local batch scripts/backfill-prices-max.js, which nothing runs on a schedule); the 400-day store
 * cannot stand in, a 400-day high is not an ATH. needsReseed has several causes (split re-basing, a damaged
 * entry, a high nothing proves), so its code does not claim a split. The hold codes: basis-unproven =
 * the fetch did not deliver the anchor days (the next full fetch ends it) or they disagree because the vendor changed
 * part of the series (mostly stays until a new full history); split-basis-unproven = a step
 * looks like a split the older closes lack; suspicious-close = the highest close looks like a data error.
 * @param {object|undefined} entry ath-state entry of the ticker (undefined = never seeded).
 * @returns {string|null}
 */
function athReasonFor(entry) {
  if (displayFor(entry) !== null) return null;
  if (!entry) return 'not-seeded';
  if (entry.needsReseed) return 'reseed-needed';
  if (HOLD_CODES.includes(entry.hold)) return entry.hold;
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

// What the run of runDay fetched, per ticker: first delivered day and doubtful steps (prices/<runDay>.json,
// pull-historical-prices.js); null without the file. A ticker without a valid day counts as not fetched.
function fetchedFrom(pricesDir, runDay) {
  const file = path.join(pricesDir, runDay + '.json');
  if (!fs.existsSync(file)) return null;
  const daily = JSON.parse(fs.readFileSync(file, 'utf8'));
  return new Map(Object.entries(daily).filter(([, d]) => d && d.pulledOn === runDay && ISO_DAY.test(d.fetchedFrom || '')).map(([t, d]) => [t, { from: d.fetchedFrom, doubts: d.splitDoubts || [] }]));
}

function loadHighBase(file = DEFAULT_HIGH_BASE) {
  const base = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!isJsonObject(base) || !isJsonObject(base.entries)) throw new Error('[ath] high base file malformed: ' + file);
  for (const [t, e] of Object.entries(base.entries)) {
    const ok = Array.isArray(e) && ISO_DAY.test(e[2] || '') && (e[0] === null
      || (Number.isFinite(e[0]) && e[0] > 0 && ISO_DAY.test(e[1] || '') && isJsonObject(e[3]) && Object.values(e[3]).every((c) => Number.isFinite(c) && c > 0) && (e[4] === undefined || ISO_DAY.test(e[4]))));
    if (!ok) throw new Error('[ath] high base entry malformed: ' + t);
  }
  return base;
}

function runUpdateAthState(stateFile, pricesDir, deps = {}) {
  const existsSync = deps.existsSync || fs.existsSync;
  const readFileSync = deps.readFileSync || fs.readFileSync;
  const loadHistory = deps.loadHistory || loadHistoryOrDie;
  const writeState = deps.writeFileAtomic || writeFileAtomic;
  const today = deps.today || (() => new Date().toISOString().slice(0, 10));
  const loadFetched = deps.loadFetched || fetchedFrom;
  const loadBase = deps.loadHighBase || loadHighBase;
  const loadRefuted = deps.loadRefuted || rules.loadRefuted;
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
  const from = loadFetched(pricesDir, runDay);
  const nothing = !from || !from.size;
  const base = loadBase().entries, refuted = loadRefuted();
  const own = (o, t) => (Object.prototype.hasOwnProperty.call(o, t) ? o[t] : null);
  let bumped = 0, reseed = 0, touched = 0, unfetched = 0;
  const held = {};
  for (const t of tickers) {
    const before = entries[t];
    const after = advanceEntry(before, history[t], { runDay, from: null, ...(from && from.get(t)), ticker: t, refuted, base: own(base, t) });
    if (!from || !from.has(t)) unfetched++;
    if (after.hold) held[after.hold] = (held[after.hold] || 0) + 1;
    if (after.needsReseed && !before.needsReseed) reseed++;
    if (after.athDate > before.athDate) bumped++;
    if (JSON.stringify(after) !== JSON.stringify(before)) touched++;
    entries[t] = after;
  }
  if (!nothing) state.asOf = clockDay;
  writeState(stateFile, JSON.stringify(state, null, 1));
  log(`[ath] ${tickers.length} Ticker · ${touched} aktualisiert · ${bumped} neue ATHs · ${unfetched} nicht abgerufen · `
    + `${HOLD_CODES.map((c) => (held[c] || 0) + ' ' + c).join(' · ')} · ${reseed} needsReseed (Split-Wächter)`);
  // After writing: the entries only gained holds for highs known to be wrong. Every price and high stands still, which
  // must not look like a good run (the workflow step continues on error).
  if (nothing) {
    const what = `[ath] ${runDay}.json in ${pricesDir} is missing or names no first delivered day (fetchedFrom): no high and no price was updated.`;
    log('::error::' + what);
    throw new Error(what);
  }
}

function main() {
  const args = process.argv.slice(2);
  const getArg = (k, dflt) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : dflt; };
  const stateFile = path.resolve(getArg('--state', DEFAULT_STATE));
  const pricesDir = path.resolve(getArg('--prices-dir', DEFAULT_PRICES));
  return runUpdateAthState(stateFile, pricesDir);
}

module.exports = { advanceEntry, loadHighBase, fetchedFrom, displayFor, athReasonFor, ATH_REASON_CODES, monthsBetween, loadHistoryOrDie, runUpdateAthState, REF_DRIFT_TOLERANCE };
if (require.main === module) main();
