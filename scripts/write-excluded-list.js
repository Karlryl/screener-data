#!/usr/bin/env node
'use strict';
/**
 * write-excluded-list.js — die Ausschluss-Liste (Karl-Entscheid 02.08.2026).
 *
 *   node scripts/write-excluded-list.js      # baut outputs/findash-export/v1/excluded.json
 *
 * WARUM ES DIESE DATEI GIBT
 * -------------------------
 * In score.js produceRankings() faellt jede nicht bewertbare Zeile so:
 *     excluded[k] = (excluded[k] || 0) + 1;  continue;
 * Ein Zaehler steigt, die Zeile ist weg. Kein Kuerzel, kein Name ueberlebt. Am Stand
 * vom 19.08. traf das 5.792 Zeilen aus elf Gruenden — darunter echte Wachstumsfirmen
 * (Nubank, Upstart, Palomar, Lemonade, Root, SoFi). Karls eigener Entscheid vom
 * 02.08. steht woertlich in derselben Datei: "Eine Grenze, die Namen wegnimmt, wird
 * durch eine Einteilung ersetzt, die sie sortiert — niemand verschwindet."
 *
 * DER AUSSCHLUSS SELBST BLEIBT. Hier wird NICHTS geoeffnet und NICHTS neu bewertet:
 * Banken und Versicherer in die Umsatz-Achsen zu lassen setzt Japan Post (+5.420 %),
 * AGNC (+3.650 %) und Sompo (+3.409 %) an die Spitze — reine Bilanz- und
 * Anlageergebnis-Artefakte. Diese Datei macht nur SICHTBAR, wer ausgeschlossen wurde.
 *
 * EINE REGEL-QUELLE, NICHT ZWEI
 * -----------------------------
 * Die Gruende werden NICHT nachgebaut. Gelaufen wird derselbe scoreUniverse()-Pass,
 * den run-screener.js fuer die Boards fuehrt; gesammelt werden genau die Zeilen, die
 * produceRankings() wegzaehlt (action 'exclude' oder 'unrouted'), mit demselben
 * Schluessel (`reason || action`, score.js:1416).
 *
 * WICHTIG (Befund beim Bau): route() allein traegt nur ACHT der elf Gruende
 * (non-us, telecom, balance-sheet-bank, insurer, mortgage-reit, non-operating-rev,
 * lender-gp0, no-sector). Die drei uebrigen entstehen erst in scoreUniverse():
 * data-suspect (Qualitaets-Gate vor dem Scoren), dup-issuer (Emittenten-Dedup) und
 * no-axes (alle Roh-Achsen null). Ein Skript, das nur route() befragt, verloere
 * 2.796 der 5.792 Zeilen — die Haelfte der Liste, still. Deshalb der volle Pass.
 *
 * DIE SUMMEN-WACHE IST DER PRODUKT-KERN
 * -------------------------------------
 * Eine Liste, die WENIGER enthaelt als der Zaehler behauptet, ist genau der stille
 * Verlust, den sie beheben soll. Darum wird je Grund gegen die bereits geschriebenen
 * Zaehler in outputs/findash-export/v1/index.json.excluded geprueft und bei jeder
 * Abweichung ABGEBROCHEN (kein Schreiben, exit 1) — nicht gewarnt.
 *
 * FIRMEN STATT BOERSENPLAETZE
 * ---------------------------
 * Mehrfach-Beine desselben Emittenten (HSBC haelt drei) werden ueber issuerDedupGroups()
 * aus score.js zusammengefasst — dieselbe Gruppierung, die die Produktion fuer den
 * Dedup nutzt, keine zweite. Zusammengefasst heisst NICHT verschluckt: jedes Bein steht
 * einzeln unter `beine`, die Summen-Wache zaehlt Beine, nicht Firmen.
 *
 * Waechter: tests/scoring/ausschlussliste.test.js
 */
const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('../lib/atomic-write.js');
const { loadUniverse } = require('../src/scoring/run-screener.js');
const {
  scoreUniverse, issuerKeyLoose, issuerDedupGroups, issuerDedupComparator, issuerDedupComparatorOld, issuerDedupDecision,
} = require('../src/scoring/score.js');
const { isUS } = require('../src/scoring/router.js');
const formulas = require('../src/scoring/formulas/index.js');
const { homeListingRank, shownGrowthMonth, hasHomeExchange, NOT_HOME } = require('../lib/home-listing.js');
const { comparisonShown } = require('../lib/comparison-ends.js');
const { shownGrowthHold } = require('../lib/shown-growth-hold.js');
const { financialReasons } = require('../lib/financial-known-cases.js');
const { mergeSizeExits, sizeExitReasonDe, sizeExitRunDay, readSizeExitHistory, validateSizeExitManifest, SIZE_EXITS_FILE } = require('../lib/size-exits.js');
const { readIntakeLog, deliveredListingExits, readListingExitManifest, LISTING_EXITS_FILE } = require('../discovery/listing-state.js');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'outputs', 'findash-export', 'v1');
const OUT_FILE = path.join(OUT_DIR, 'excluded.json');
const INDEX_FILE = path.join(OUT_DIR, 'index.json');
const { officialOnly, fileMark } = require('../lib/official-only.js');
const SIZE_EXITS_PATH = path.join(ROOT, 'snapshots', SIZE_EXITS_FILE);
// T155/W3: Traeger-Datei fuer den Universums-Hash. Bewusst NICHT unter
// outputs/findash-export/v1/ und nicht unter outputs/hypergrowth/ — nur diese beiden
// Verzeichnisse kopiert der gh-pages-Deploy (daily-pull.yml, "cp ../outputs/hypergrowth/*.json"
// bzw. "cp -r ../outputs/findash-export/v1/."). Der Traeger bleibt damit lauf-lokal und
// erzeugt keine neue oeffentliche Datei; wer den Hash oeffentlich braucht, liest ihn aus
// excluded.json bzw. aus dem Vintage.
const UNIVERSE_HASH_FILE = path.join(ROOT, 'outputs', 'universe-hash.json');
// W3/T155 (Rat 29.08., Weg D): Betriebsmodus-Deklaration + versiegeltes Lauf-Artefakt.
const MODE_FILE = path.join(ROOT, 'configs', 'scoring-mode.json');
const SEALED_CALIB_FILE = path.join(ROOT, 'outputs', 'calibration.json');
const INTAKE_LOG_FILE = path.join(ROOT, 'data-health', 'entdeckungs-ausschluss.json');

/**
 * T155/W3 — Pruefsumme ueber die MENGE der bewerteten Ticker.
 *
 * WOZU. Bewegt sich ein Score zwischen zwei Laeufen, war bisher nicht maschinell
 * unterscheidbar, ob sich die DATEN bewegt haben oder die KOHORTE (das Produkt
 * normiert kohorten-relativ und kalibriert taeglich neu). Mit dem Hash ist die
 * Herkunftsfrage ein Zeichenketten-Vergleich: gleicher Hash + andere Scores =
 * Datenaenderung; anderer Hash = Kohortenwechsel.
 *
 * WAS GEHASHT WIRD. Genau das, was loadUniverse() zurueckgibt — nicht ein
 * Stellvertreter aus einem Board. Ein Board ist gekappt bzw. gefiltert; die
 * Normierungs-Kohorte ist das geladene Universum. Sortiert und dedupliziert, damit
 * die Datei-Lesereihenfolge (OS-abhaengig) den Hash nicht bewegt.
 *
 * FORM. Wie `summeVon` in scripts/snapshot-ticker-map.js:198 (sha256 ueber die
 * sortierte, komma-getrennte Symbolliste, auf 16 Hex gekuerzt) — bewusst NICHT von
 * dort importiert: jenes Modul ruft beim Laden secUserAgent() auf (:68) und wuerde
 * diesen Lauf an eine SEC-Umgebungsvariable binden, die er nicht braucht.
 */
function universumsHash(tickers) {
  // Review-Befund (typescript-reviewer, 28.08.): ohne Pruefung waere ein `undefined`
  // in der Liste KEIN Fehler, sondern eine stille Verschiebung — sort() haengt es
  // hinten an, join() macht ein leeres Feld daraus, und der Hash bewegt sich aus einem
  // Grund, der nichts mit der Kohorte zu tun hat. Genau die Klasse, gegen die diese
  // Pruefsumme gebaut ist. Deshalb: laut werfen statt still faelschen.
  const kaputt = [...tickers].filter((t) => typeof t !== 'string' || t.length === 0).length;
  if (kaputt > 0) {
    throw new Error(`[universums-hash] ${kaputt} von ${[...tickers].length} Eintraegen sind kein nicht-leerer `
      + 'String. Ein solcher Eintrag verschoebe den Hash, ohne dass sich die Kohorte geaendert hat — '
      + 'die Pruefsumme waere damit wertlos.');
  }
  return require('crypto').createHash('sha256')
    .update([...new Set(tickers)].sort().join(',')).digest('hex').slice(0, 16);
}

/**
 * Derselbe Hash, aber ueber ein UNIVERSUM (Snapshot-Objekte) statt ueber eine
 * Tickerliste. Existiert als eigene Funktion, damit die Abbildung
 * `Snapshot -> meta.ticker` gepinnt ist und nicht nur als Einzeiler in main() lebt:
 * ein spaeteres `s.ticker` statt `s.meta.ticker` waere sonst eine Aenderung ohne
 * Waechter (Review-Befund MITTEL, 28.08.). loadUniverse() garantiert `meta.ticker`
 * (run-screener.js:297) — die Pruefung oben faengt eine Aufweichung dieser Garantie.
 */
function universumsHashVon(universe) {
  return universumsHash(universe.map((s) => (s && s.meta ? s.meta.ticker : undefined)));
}
const SCHEMA = 'findash-export/v1';

// Derselbe Schluessel wie produceRankings (score.js:1416). Bewusst hier als EINZEILER
// gespiegelt statt neu gedacht: 'unrouted' traegt kein reason, faellt also auf action.
const grundVon = (e) => e.reason || e.action;

// Eine Ausschluss-Zeile, wie Karl sie liest. name/sector/marketCap/revGrowthYoYPct
// haengt scoreUniverse selbst an JEDE Ergebniszeile (score.js "A2", auch an die
// excludierten); industry lebt nur im Snapshot und kommt darum von dort.
function zeile(e) {
  const meta = (e.snapshot && e.snapshot.meta) || null;
  // A quarantined packet (meta.financialDataIssue) must not show the values its own reason
  // text calls unreliable: sector, industry, market cap and growth stay empty, the reason stays.
  const suspekt = !!(meta && meta.financialDataIssue);
  return {
    ticker: e.ticker,
    name: e.name ?? null,
    reason: grundVon(e),
    ...(financialReasons(e.snapshot).length ? { financialDataReasons: financialReasons(e.snapshot) } : {}),
    sector: suspekt ? null : e.sector ?? null,
    industry: !suspekt && meta && typeof meta.industry === 'string' && meta.industry || null,
    marketCap: !suspekt && Number.isFinite(e.marketCap) ? e.marketCap : null,
    revGrowthYoYPct: !suspekt && !shownGrowthHold(e.snapshot) && Number.isFinite(e.revGrowthYoYPct) ? e.revGrowthYoYPct : null,
    // Official figures only: the board below whose ranking the firm is listed without a rank, and why in German (routeEntry in score.js).
    ...(e.board && { board: e.board, reasonText: e.reasonText }),
    // Open cycle deduction: the side of that board, the proven part of the deduction (0 is "at least zero"; it is no final factor), and whether its axes give a rank.
    ...(e.boardTrack && { track: e.boardTrack, cycleDeductionAtLeast: e.cycleDeductionAtLeast, rankedOtherwise: e.rankedOtherwise }),
  };
}

// Wachstum absteigend, Namenlose ans Ende, Ticker als deterministischer Tie-Break.
// (Karls erste Frage an diese Liste ist "wer waechst da unten am staerksten".)
function nachWachstum(a, b) {
  const av = Number.isFinite(a.revGrowthYoYPct) ? a.revGrowthYoYPct : -Infinity;
  const bv = Number.isFinite(b.revGrowthYoYPct) ? b.revGrowthYoYPct : -Infinity;
  if (av !== bv) return bv - av;
  return String(a.ticker) < String(b.ticker) ? -1 : (String(a.ticker) > String(b.ticker) ? 1 : 0);
}

// Dieselbe Bedingung, unter der produceRankings eine Zeile wegzaehlt (score.js:1414).
const istRaus = (e) => e.action === 'exclude' || e.action === 'unrouted';

/**
 * results (aus scoreUniverse) + universe -> { rows, legs, byReason }.
 * Reine Funktion, kein I/O — der Waechter fuettert sie mit Fixtures.
 * @param {Array<object>} results Scored results in snapshot order.
 * @param {Array<object>} universe Loaded scoring snapshots.
 * @param {Array<object>} exits Measured size exits from the retained history.
 * @param {object} options Optional referenceDay for the inclusive 30-day export window.
 * @returns {object} Existing exclusions plus a separate, ticker-sorted size-exit list.
 */
function buildExcludedList(results, universe, exits = [], options = {}) {
  // scoreUniverse LOESCHT e.snapshot am Ende jedes Laufs (score.js, "SOLANGE der Snapshot
  // lebt"). Ohne ihn gaebe es weder industry noch einen Emittenten-Schluessel, und beides
  // waere still leer. Er kommt ueber die POSITION zurueck, nicht ueber den Ticker: die
  // Ergebnis-Schleife in scoreUniverse laeuft `for (const s of snapshots)` und pusht in
  // JEDEM Zweig genau einmal, ohne Filter, Splice oder Sortierung — results[i] gehoert also
  // zu universe[i]. Nachgezaehlt am echten Universum: 4.494/4.494, 0 Abweichungen. Ein Join
  // ueber den Ticker haette dagegen eine stille Fehlklasse: zwei Snapshots mit demselben
  // Ticker (nirgends erzwungen) haetten einer Zeile den Snapshot der FALSCHEN Firma
  // angehaengt — falsche Branche, falsche Gruppe, und die Summen-Wache sieht es nicht,
  // weil die Zeilenzahl stimmt.
  const alle = (Array.isArray(results) ? results : [])
    .map((e, i) => ({ ...e, snapshot: (universe || [])[i] || null }));

  // EINE Gruppierung ueber ALLE Zeilen, mit derselben Funktion, die die Produktion fuer den
  // Dedup nutzt (inkl. splitFalseIssuerMerges: zwei verschiedene Firmen mit gleich
  // normalisiertem Namen werden bewusst NICHT verschmolzen). Ausgeschlossene und bewertete
  // Beine derselben Firma landen dadurch garantiert in derselben Gruppe. Eine zweite,
  // handgebaute Zuordnung koennte davon abweichen und "steht im Board als X" auf eine
  // FREMDE Firma zeigen lassen — lautlos, weil keine Zahl dabei kaputtgeht.
  //
  // issuerDedupGroups() laesst Eintraege OHNE Emittenten-Schluessel (kein meta.name)
  // ersatzlos fallen — in der Produktion harmlos (sie koennen nicht Dublette sein), hier
  // waere es exakt der stille Verlust, gegen den diese Datei gebaut ist. Sie werden darum
  // als eigene Ein-Bein-Gruppen nachgereicht.
  const ohneSchluessel = alle.filter((e) => istRaus(e) && !issuerKeyLoose(e.snapshot));
  const gruppen = issuerDedupGroups(alle).concat(ohneSchluessel.map((e) => [e]));

  const rows = [];
  for (const g of gruppen) {
    // Derselbe Comparator, den die Produktion fuer die Bein-Wahl nutzt (score.js) —
    // das fuehrende Bein ist damit dasselbe, das der Dedup bevorzugt haette.
    const beine = g.filter(istRaus).sort(issuerDedupComparator);
    if (!beine.length) continue; // Firma vollstaendig bewertet -> gehoert nicht in die Liste
    // dup-issuer stellt fast die Haelfte der Liste. Ohne diesen Hinweis liest sich die
    // Zeile, als sei die Firma weg — dabei steht ihr Hauptlisting im Board.
    const imBoard = g.filter((e) => !istRaus(e)).sort(issuerDedupComparator)[0] || null;
    rows.push({
      ...zeile(beine[0]),
      // ACHTUNG beim Lesen: die ZEILE ist die Firma, nicht der Schluessel. Nach
      // splitFalseIssuerMerges koennen zwei verschiedene Firmen denselben lockeren
      // Schluessel tragen und stehen dann bewusst als zwei Zeilen da.
      issuerKey: issuerKeyLoose(beine[0].snapshot) || null,
      // Tragen die Beine verschiedene Gruende (25 von 980 im Messlauf, meist Heimatboerse
      // + Grey-Market-Schatten), zeigt `reason` nur den des fuehrenden Beins — hier stehen
      // sie alle, damit die Uebersichtszeile nicht die Haelfte verschweigt.
      gruende: [...new Set(beine.map(grundVon))].sort(),
      imBoardAls: imBoard ? imBoard.ticker : null,
      beine: beine.map(zeile),
    });
  }
  rows.sort(nachWachstum);

  const raus = alle.filter(istRaus);
  const homeListing = homeListingReport(gruppen);
  const byReason = {};
  for (const e of raus) { const k = grundVon(e); byReason[k] = (byReason[k] || 0) + 1; }

  const present = new Set((universe || []).map(s => s && s.meta && s.meta.ticker));
  const sizeExits = mergeSizeExits([exits]).filter(r => !present.has(r.ticker))
    .filter(r => options.referenceDay === undefined || (r.date <= options.referenceDay && Date.parse(options.referenceDay) - Date.parse(r.date) <= 30 * 86400000))
    .map(r => ({ ...r, reasonDe: sizeExitReasonDe(r) }));
  return { rows, legs: raus.length, byReason, sizeExits, homeListing };
}

/**
 * P290: names every firm that does not show its home listing and why (a US listing first is the rule, not a fallback),
 * and every firm the rule before P290 would have shown on another listing.
 * @param {Array<Array<object>>} gruppen Issuer groups with snapshots.
 * @returns {{counts: object, fallbacks: Array<object>, oldRuleDiffers: Array<object>}} Sorted by ticker.
 */
function homeListingReport(gruppen) {
  const fallbacks = [], oldRuleDiffers = [];
  const counts = { firmsWithHomeTable: 0, onHomeListing: 0, multiListed: 0, multiListedOnHome: 0, multiListedWithoutCountry: 0 };
  const country = (e) => e.snapshot && e.snapshot.meta && e.snapshot.meta.country;
  for (const g of gruppen) {
    const shown = g.find((e) => !istRaus(e));
    // A leg without a country still is the home of its group's firm (GF.SW next to GEFI.VI).
    const rank = (e) => homeListingRank(e.ticker, country(e) || (shown && country(shown)));
    const legs = g.filter((e) => !istRaus(e) || e.reason === 'dup-issuer');
    if (!shown || !shown.snapshot) continue;
    // The rule before P290 as the visible comparison, only until the end in lib/comparison-ends.js (arm p290OldRule).
    const old = comparisonShown('p290OldRule') ? [...legs].sort(issuerDedupComparatorOld)[0] : null;
    if (old && old.ticker !== shown.ticker) oldRuleDiffers.push({ shown: shown.ticker, oldRule: old.ticker });
    const several = legs.length >= 2 && !isUS(shown.snapshot);
    if (several && !country(shown)) counts.multiListedWithoutCountry++;
    if (isUS(shown.snapshot) || !hasHomeExchange(country(shown))) continue;
    counts.firmsWithHomeTable++;
    if (rank(shown) < NOT_HOME) counts.onHomeListing++;
    if (several) {
      counts.multiListed++;
      if (rank(shown) < NOT_HOME) counts.multiListedOnHome++;
    }
    const home = [...g].filter((e) => e.snapshot && rank(e) < NOT_HOME).sort((a, b) => rank(a) - rank(b) || (a.ticker < b.ticker ? -1 : 1))[0];
    if (!home) {
      if (rank(shown) >= NOT_HOME) fallbacks.push({ issuer: shown.snapshot.meta.name || null, shown: shown.ticker, home: null, reason: 'keineLandesnotierungInGruppe', shownMonth: shownGrowthMonth(shown.snapshot) || null, homeMonth: null });
      continue;
    }
    if (home.ticker === shown.ticker || rank(home) >= rank(shown)) continue;
    const shownMonth = shownGrowthMonth(shown.snapshot), homeMonth = shownGrowthMonth(home.snapshot);
    // Codex R23: the reason is the comparator key that decided, so a rank or axis the home listing lacks is named, not hidden.
    const decided = issuerDedupDecision(shown, home).key;
    const reason = istRaus(home) && home.reason !== 'dup-issuer' ? home.reason : decided === 'vorrangUsOderFx' ? 'fxVerdacht' : decided;
    fallbacks.push({ issuer: shown.snapshot.meta.name || null, shown: shown.ticker, home: home.ticker, reason, shownMonth: shownMonth || null, homeMonth: homeMonth || null });
  }
  const byShown = (a, b) => (a.shown < b.shown ? -1 : a.shown > b.shown ? 1 : 0);
  return { counts, fallbacks: fallbacks.sort(byShown), oldRuleDiffers: oldRuleDiffers.sort(byShown) };
}

/**
 * P290: a vanished meta.country or a broken table would silently put every firm back on the old order. Counts only firms outside
 * the US with more than one listing, since a single listing cannot leave its home; 1,182 of 1,209 stood on it on 31.10.2026.
 * @param {object} counts The counts of homeListingReport.
 * @returns {?string} The warning, or null.
 */
function homeListingWarning(counts) {
  const all = counts.multiListed + counts.multiListedWithoutCountry;
  if (all < 100 || counts.multiListedOnHome >= 0.5 * all) return null;
  return `Heimatnotierung: nur ${counts.multiListedOnHome} von ${all} mehrfach notierten Firmen stehen auf ihr, ${counts.multiListedWithoutCountry} ohne Land.`;
}

/**
 * Summen-Wache: je Grund Liste gegen index.json.excluded. Gibt die Abweichungen
 * zurueck (leer = sauber). Ueber die VEREINIGUNG beider Schluesselmengen — ein Grund,
 * den nur eine Seite kennt, ist genauso ein Bruch wie eine falsche Zahl.
 */
function pruefeSummen(byReason, indexExcluded) {
  const links = byReason || {};
  const rechts = indexExcluded || {};
  const fehler = [];
  for (const k of [...new Set([...Object.keys(links), ...Object.keys(rechts)])].sort()) {
    const a = links[k] || 0, b = rechts[k] || 0;
    if (a !== b) fehler.push(`${k}: Liste ${a}, index.json.excluded ${b}`);
  }
  return fehler;
}

// Anzahl der Beine ueber alle Firmenzeilen — muss legs entsprechen, sonst hat die
// Gruppierung selbst etwas verschluckt.
const beineGesamt = (rows) => rows.reduce((n, r) => n + r.beine.length, 0);

/**
 * Liest die Zaehler, gegen die geprueft wird. Eigene Funktion, damit der Waechter sie
 * ausfuehren kann: "nicht da", "da aber kaputt" und "da, aber ohne excluded-Objekt"
 * duerfen NIEMALS zu "keine Abweichung" degradieren — genau die Degradierung waere der
 * stille Verlust, gegen den diese Datei gebaut ist. Wirft immer, gibt nie null zurueck.
 */
function readExcludedCounter(indexFile) {
  let idx;
  try { idx = JSON.parse(fs.readFileSync(indexFile, 'utf8')); }
  catch (e) {
    throw new Error(`[excluded-list] ${indexFile} fehlt/unlesbar (${e.message}) — ohne die Zaehler ist die `
      + 'Liste unpruefbar. Zuerst run-screener.js und write-findash-export.js laufen lassen.');
  }
  if (!idx || !idx.excluded || typeof idx.excluded !== 'object' || Array.isArray(idx.excluded)) {
    throw new Error(`[excluded-list] ${indexFile} traegt kein excluded-Objekt — Liste unpruefbar.`);
  }
  return idx.excluded;
}

/**
 * W3/T155 (Rat 29.08., Weg D) — Betriebsmodus-Pinning ohne Siegelbruch.
 *
 * Der produktive Lauf waehlt seinen Modus ueber SCORING_REF_CALIB (gelesen im
 * versiegelten run-screener.js) und hinterlaesst darueber KEINEN Beleg. Dieses
 * Skript ist der freie Zweitleser: es scort ohnehin ein volles zweites Mal und
 * prueft kuenftig, ob der Lauf TATSAECHLICH im deklarierten Modus fuhr — nicht,
 * was er glaubte. Ground Truth ist das Lauf-Artefakt outputs/calibration.json:
 * im Referenz-Modus stehen die fuenf Lineal-Skalare dort wholesale aus dem
 * Lineal, im live-lernenden Modus aus dem Universum gelernt — die Skalare sind
 * damit modus-diskriminierend. cohortBases/gDist* bleiben bewusst DRAUSSEN
 * (nicht bytestabil ueber die Merge-Feinstruktur). Widerspruch => throw,
 * fail-closed wie die Summen-Wache, die auf derselben Determinismus-Annahme
 * (zwei Passes, gleiches Universum, gleiches Ergebnis) taeglich gruen steht.
 *
 * LOKALER BETRIEB: outputs/calibration.json wird nur von run-screener.js erneuert.
 * Wer dieses Skript lokal ohne vorherigen run-screener-Lauf faehrt, vergleicht gegen
 * ein ALTES Artefakt — im CI unmoeglich (frischer Runner, gleicher Job).
 */
const LINEAL_SKALARE = ['winsorBounds', 'growthBounds', 'cycleDDThreshold', 'mcapBounds', 'ipoBounds'];

// Kanonische JSON-Form (Schluessel rekursiv sortiert): der Vergleich darf nicht an
// der Serialisierungs-Reihenfolge haengen, nur am Wert. NaN/Infinity/undefined werden
// EXPLIZIT unterscheidbar gemacht — JSON.stringify macht aus NaN ein "null", und ein
// degenerierter NaN-Skalar saehe damit aus wie ein legitimes null der Gegenseite
// (Review-Befund 29.08., unsichere Richtung: stiller Pass statt Widerspruch).
function kanonisch(v) {
  if (v === undefined) return '"__undefined__"';
  if (typeof v === 'number' && !Number.isFinite(v)) return `"__nonfinite:${String(v)}__"`;
  if (Array.isArray(v)) return `[${v.map(kanonisch).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${kanonisch(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

/**
 * Liest die eingecheckte Modus-Deklaration. Wirft bei fehlender/kaputter Datei und
 * unbekanntem Modus — die Datei ist eingecheckt, ihr Fehlen ist ein kaputter
 * Checkout, kein "dann eben Default" (fail-closed, nie still live oder still ref).
 */
function liesModusDeklaration(file = MODE_FILE) {
  let d;
  try { d = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { throw new Error(`[scoring-modus] Deklaration ${file} fehlt/unlesbar (${e.message}) — ohne Deklaration kein Lauf.`); }
  if (!d || d.schema !== 'scoring-mode/v1') throw new Error(`[scoring-modus] ${file}: schema fehlt/unbekannt (erwartet scoring-mode/v1).`);
  if (d.modus === 'live-lernend') return { modus: 'live-lernend', refCalib: null };
  if (d.modus === 'referenz') {
    if (typeof d.refCalib !== 'string' || !d.refCalib) throw new Error(`[scoring-modus] ${file}: modus=referenz braucht refCalib=<Pfad zum Lineal>.`);
    return { modus: 'referenz', refCalib: d.refCalib };
  }
  throw new Error(`[scoring-modus] ${file}: unbekannter modus "${d.modus}" (erlaubt: live-lernend, referenz).`);
}

/**
 * Deklaration gegen die Umgebung DIESES Prozesses (billige Vorstufe, laeuft vor dem
 * teuren Scoring): live-lernend deklariert + SCORING_REF_CALIB gesetzt ist bereits
 * ein undeklarierter Modus — nicht erst der Skalar-Vergleich muss das finden.
 * Rueckgabe: Liste der Verstoesse (leer = sauber), wie pruefeSummen.
 */
function pruefeModusUmgebung(dekl, envRefPath) {
  const fehler = [];
  if (dekl.modus === 'live-lernend' && envRefPath) {
    fehler.push(`Deklaration sagt live-lernend, Umgebung setzt SCORING_REF_CALIB=${envRefPath}`);
  }
  if (dekl.modus === 'referenz' && envRefPath && path.resolve(envRefPath) !== path.resolve(dekl.refCalib)) {
    fehler.push(`Deklaration sagt referenz mit ${dekl.refCalib}, Umgebung setzt SCORING_REF_CALIB=${envRefPath}`);
  }
  return fehler;
}

/**
 * Die fuenf Lineal-Skalare des EIGENEN Passes (unter der Deklaration) gegen das
 * versiegelte Lauf-Artefakt. Ein auf EINER Seite fehlender Skalar ist ein Verstoss,
 * kein Skip — ein Emissions-Refactor (Umbenennung) muss hier LAUT brechen, sonst
 * pruefte der Waechter still nichts mehr. Rueckgabe wie pruefeSummen.
 */
function vergleicheLinealSkalare(eigen, versiegelt) {
  const fehler = [];
  for (const k of LINEAL_SKALARE) {
    const a = eigen ? eigen[k] : undefined;
    const b = versiegelt ? versiegelt[k] : undefined;
    if (a === undefined || b === undefined) {
      fehler.push(`${k}: fehlt ${a === undefined ? 'im eigenen Pass' : ''}${a === undefined && b === undefined ? ' und ' : ''}${b === undefined ? 'im versiegelten Artefakt' : ''}`);
    } else if (kanonisch(a) !== kanonisch(b)) {
      fehler.push(`${k}: eigener Pass ${kanonisch(a)} != versiegelt ${kanonisch(b)}`);
    }
  }
  return fehler;
}

function main() {
  // W3: Deklaration lesen und Umgebung pruefen, BEVOR das teure Scoring startet.
  const dekl = liesModusDeklaration();
  const umgebungsFehler = pruefeModusUmgebung(dekl, process.env.SCORING_REF_CALIB);
  if (umgebungsFehler.length) {
    throw new Error('[scoring-modus] Undeklarierter Betriebsmodus — Deklaration und Umgebung widersprechen sich:\n  '
      + umgebungsFehler.join('\n  '));
  }
  const universe = loadUniverse();
  // W3: dieser Pass scort unter der DEKLARATION, nicht unter der Umgebung — nur so
  // diskriminiert der Skalar-Vergleich unten, was der versiegelte Lauf tatsaechlich tat.
  let refCalibration = null;
  if (dekl.modus === 'referenz') {
    try { refCalibration = JSON.parse(fs.readFileSync(dekl.refCalib, 'utf8')); }
    catch (e) { throw new Error(`[scoring-modus] refCalib deklariert, aber nicht lesbar (${dekl.refCalib}): ${e.message}`); }
  }
  const results = scoreUniverse(universe, formulas, refCalibration ? { refCalibration } : {});

  // W3: Modus-Pinning VOR der Summen-Wache — ein Modus-Widerspruch erklaert abweichende
  // no-axes-Zahlen; die Wurzel gehoert zuerst gemeldet. Fehlendes Artefakt = fail-loud
  // (gleiches Muster wie readExcludedCounter: Degradierung zu "keine Abweichung" waere
  // genau das stille Loch, das W3 schliessen soll).
  let versiegelt;
  try { versiegelt = JSON.parse(fs.readFileSync(SEALED_CALIB_FILE, 'utf8')); }
  catch (e) {
    throw new Error(`[scoring-modus] ${SEALED_CALIB_FILE} fehlt/unlesbar (${e.message}) — ohne das Lauf-Artefakt ist der `
      + 'deklarierte Modus unpruefbar. Zuerst run-screener.js laufen lassen.');
  }
  const skalarFehler = vergleicheLinealSkalare(results.calibration, versiegelt);
  if (skalarFehler.length) {
    throw new Error(`[scoring-modus] Der versiegelte Lauf fuhr NICHT im deklarierten Modus (${dekl.modus}) — `
      + 'Lineal-Skalare widersprechen sich:\n  ' + skalarFehler.join('\n  '));
  }
  // Vakuum-Beweis-Guard (Review 29.08.): sind ALLE fuenf Skalare beidseitig null (denkbar
  // nur auf degenerierten Mini-Universen), hat der Vergleich nichts diskriminiert — dann
  // ist "bestaetigt" eine Luege. Produktion hat immer gelernte Werte; fail-closed.
  const tragend = LINEAL_SKALARE.filter((k) => kanonisch(results.calibration[k]) !== 'null').length;
  if (tragend === 0) {
    throw new Error('[scoring-modus] Alle Lineal-Skalare sind null — der Modus-Vergleich traegt nichts '
      + '(degeneriertes Universum?). Keine Bestaetigung ohne Beweis.');
  }
  console.log(`[scoring-modus] Deklaration "${dekl.modus}" bestaetigt: ${LINEAL_SKALARE.length}/${LINEAL_SKALARE.length} Lineal-Skalare des Zweitlaufs decken sich mit outputs/calibration.json (${tragend} tragend)`);

  let exits, sizeExitsKnown = false, referenceDay;
  try {
    const manifest = validateSizeExitManifest(JSON.parse(fs.readFileSync(SIZE_EXITS_PATH, 'utf8')));
    exits = manifest.exits; sizeExitsKnown = manifest.known; referenceDay = manifest.runDate;
  }
  catch (e) {
    if (e.code !== 'ENOENT') throw e;
    exits = readSizeExitHistory(undefined, fs).exits;
    referenceDay = sizeExitRunDay();
  }
  // W17 switch: the kept size exits carry the vendor's market value of the day they left.
  if (officialOnly()) { exits = []; sizeExitsKnown = false; }
  const { rows, legs, byReason, sizeExits, homeListing } = buildExcludedList(results, universe, exits, { referenceDay });

  const heimatWarnung = homeListingWarning(homeListing.counts);
  if (heimatWarnung) console.warn(`::warning::[excluded-list] ${heimatWarnung}`);
  const fehler = pruefeSummen(byReason, readExcludedCounter(INDEX_FILE));
  if (fehler.length) {
    throw new Error('[excluded-list] Summen-Wache gebrochen — die Liste deckt sich nicht mit den Zaehlern:\n  '
      + fehler.join('\n  '));
  }
  if (beineGesamt(rows) !== legs) {
    throw new Error(`[excluded-list] Gruppierung hat Zeilen verschluckt: ${beineGesamt(rows)} Beine in ${rows.length} Firmen, erwartet ${legs}.`);
  }

  // T155/W3: der Hash wird HIER berechnet, weil hier das Universum ohnehin schon
  // geladen ist — ein zweiter Scan ueber ~15.000 Snapshot-Dateien waere derselbe Wert
  // zum doppelten Preis. write-board-history.js liest ihn spaeter aus der Traeger-Datei
  // (daily-pull.yml: dieser Schritt laeuft vor dem Vintage-Schreiber).
  const universeHash = universumsHashVon(universe);
  // Existing-row exits must survive the watchlist cut before scoring. Keep their counters
  // separate from scoreUniverse exclusions so the original sum guard retains its meaning.
  const listingManifest = path.join(ROOT, 'snapshots', LISTING_EXITS_FILE);
  let listingExits;
  try { listingExits = readListingExitManifest(listingManifest, fs.readFileSync); }
  catch (e) {
    if (e.code !== 'ENOENT') throw e;
    // Legacy local replays lack the handoff. Snapshot membership, not the pre-run
    // checkout watchlist, determines whether a listing returned to this scored run.
    listingExits = deliveredListingExits(readIntakeLog(INTAKE_LOG_FILE, fs.readFileSync), universe.map(row => ({ ticker: row.meta.ticker })));
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  writeJsonAtomic(OUT_FILE, {
    schema: SCHEMA,
    ...fileMark(),
    generated_at: new Date().toISOString(),
    generatedFromSnapshots: universe.length,
    universeHash,
    counts: { firmen: rows.length, zeilen: legs, byReason, sizeExits: sizeExits.length },
    rows,
    homeListing,
    listingExits,
    listingExitCount: listingExits.length,
    sizeExitsKnown,
    sizeExits,
  });
  fs.mkdirSync(path.dirname(UNIVERSE_HASH_FILE), { recursive: true });
  writeJsonAtomic(UNIVERSE_HASH_FILE, {
    schema: 'universe-hash/v1',
    generated_at: new Date().toISOString(),
    universeHash,
    universeCount: universe.length,
  });
  console.log(`[excluded-list] Universums-Hash ${universeHash} ueber ${universe.length} bewertete Ticker`);
  console.log(`[excluded-list] ${legs} Ausschluss-Zeilen in ${rows.length} Firmen -> ${path.relative(ROOT, OUT_FILE)} `
    + `(${(fs.statSync(OUT_FILE).size / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`[excluded-list] Summen je Grund decken sich mit index.json.excluded: `
    + Object.keys(byReason).sort().map((k) => `${k}=${byReason[k]}`).join(' · '));
  if (sizeExitsKnown) console.log(`[excluded-list] ${sizeExits.length} Gr\u00f6\u00dfenabg\u00e4nge sind in der Ausschlussliste enthalten.`);
  else console.log('[excluded-list] Austritte unbekannt, weil kein vollst\u00e4ndiger Bericht dieses Laufs vorliegt.'
    + (sizeExits.length ? ` Es sind weiterhin ${sizeExits.length} fr\u00fchere Austritte aus der Historie aufgef\u00fchrt.` : ''));
}

module.exports = {
  buildExcludedList, homeListingWarning, pruefeSummen, beineGesamt, readExcludedCounter, grundVon, zeile, universumsHash, universumsHashVon,
  liesModusDeklaration, pruefeModusUmgebung, vergleicheLinealSkalare, kanonisch, LINEAL_SKALARE,
  SCHEMA, OUT_FILE, INDEX_FILE, UNIVERSE_HASH_FILE, MODE_FILE, SEALED_CALIB_FILE,
};

// Codex R22 (04.11.2026): the data day first, before any snapshot is read and outside every catch.
if (require.main === module) { require('../lib/annual-pairs.js').requireDataDay(); main(); }
