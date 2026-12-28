#!/usr/bin/env node
'use strict';
/**
 * scripts/write-rule40-export.js — das Rule-of-40-Brett als eigenes Neben-Board.
 *
 * WO ER LAEUFT: im scoring-Job, NACH write-findash-export.js (er liest dessen Ergebnis)
 * und VOR dem Pages-Deploy. Er rechnet KEINE Achse und KEINEN Score neu — er laeuft ueber
 * snapshots/, laesst jeden Namen durch src/scoring/router.js route(), holt sich Wachstum
 * und FCF-Marge aus denselben Funktionen wie das Scoring und schreibt
 * outputs/findash-export/v1/rule40/{index.json,overview.json} in derselben Huelle und
 * Zeilenform wie quality/ und smallcap/.
 *
 * WARUM DAS GEROUTETE UNIVERSUM UND NICHT DIE BRETT-ZEILEN: die Vollboards sind die besten
 * 150 je Branche NACH ENGINE-SCORE. Eine Rule-of-40-Liste, die durch genau die Formel
 * vorgefiltert ist, gegen die sie die Gegenprobe sein soll, waere keine — und reife Namen
 * mit hoher Marge und massvollem Wachstum fehlten darin. Wer zusaetzlich auf einem Vollboard
 * steht, erbt von dort score/lamps/axisBreakdown/Kohorte und das geprueft umgerechnete
 * marketCap; alle anderen tragen onBoard:false, score:null und marketCap:null, ausser ihr Wert ist als USD belegt
 * (mcapBelegt: in USD gehandelt).
 *
 * R40 = Umsatzwachstum (%) + FCF-Marge TTM (%). Das ist ruleOfX mit alpha = 1
 * (src/scoring/axes.js:257). Der Unterschied zur Achse: hier steht die ZAHL im Brett,
 * nicht ihr Kohorten-Perzentil. Deshalb ist das Brett boardStatus='diagnostic' — eine
 * durchsichtige Arithmetik neben dem Score, nie im Score.
 *
 * FUENF REGELN, DIE DIESE DATEI TRAEGT
 *  1. NICHTS NEU RECHNEN, WAS ES SCHON GIBT. Wachstum kommt aus revGrowthLevel (axes.js,
 *     derselbe Aufruf wie score.js:1348), die FCF-Marge laeuft durch die Datentore G0-G2
 *     von fcfMarginValid (engine.js:106-131) statt roh aus metrics, der Emittenten-Dedup
 *     durch issuerDedupGroups/-Comparator (score.js). Alles read-only; diese Datei fasst
 *     src/scoring/ nicht an.
 *  2. DER EXPORTIERTE WACHSTUMSWERT IST NICHT WINSORISIERT. score.js:1348 ruft
 *     revGrowthLevel(snapshot) ABSICHTLICH ohne growthBounds auf: fuer die ANZEIGE
 *     waere ein geklemmter Wert eine stille Verfaelschung. Fuer eine RANGLISTE ist er
 *     es nicht — ungeklemmt fuehrt ein Stub-Basisquartal die Liste an (gemessen am
 *     Stand 2026-08-29: 2548.TW mit +29.049 % gegen p99 = +117,7 %). Deshalb klemmt
 *     dieses Brett den Wachstumsterm mit den universe-eigenen p1/p99-Schranken
 *     (winsorTailBounds, dieselbe Funktion wie die Achse) und legt BEIDE Zahlen in die
 *     Zeile: revGrowthYoYPct (roh, wie im Rest des Exports) und revGrowthPctUsed
 *     (geklemmt, der Term in r40). Wer nachrechnet, sieht welchen.
 *  3. EIN STUB-BASISQUARTAL IST KEIN WACHSTUM. revQuartalsYoY prueft nur b > 0
 *     (axes.js:102) — ein Basisquartal von 1,4 Mio. gegen 693 Mio. TTM ist eine
 *     Teilmeldung, keine Vervielfachung. MIN_BASE_QUARTER_SHARE wirft solche Zeilen
 *     aus dem Brett, statt sie an die Winsor-Schranke zu kleben.
 *  4. NIE NaN. writeJsonAtomic laeuft mit assertFinite; eine nicht endliche Zahl wuerde
 *     als null geschrieben und hiesse dann "nicht gemessen".
 *  5. VIER DATEIEN ODER EIN MARKER. Faellt der Lauf, wird der Ordner NICHT geloescht,
 *     sondern auf den _failed-Marker zurueckgesetzt (die Konvention, die
 *     findash/data-layer/screener-sync.js:228 probt und screener.js:739 liest).
 *     Sonst servierte findash den Stand von gestern als den von heute.
 *
 * Das Brett aendert keinen Score und keine Methode. Es waehlt aus, was der Export
 * ohnehin enthaelt, und nennt eine Summe zweier exportierter Prozentzahlen.
 */
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const { writeJsonAtomic } = require('../lib/atomic-write.js');
const { fileMark, rowMark, officialOnly } = require('../lib/official-only.js');
const { captureSnapshot, writeProvenance, provenanceErrors, writeProvenanceFailure } = require('../lib/export-provenance.js');
const { isMetadataSnapshot } = require('../lib/snapshot-fs.js');
const { prepareSnapshot: prepareYahooQ4Snapshot } = require('../lib/yahoo-q4-known-cases.js');
// Der Waehrungs-Beleg des HAUPT-Schreibers, als reine Funktion von meta (dort exportiert,
// damit genau das hier moeglich ist): sie entscheidet, ob eine marketCap als USD
// ausgeliefert werden darf. Kein zweites FX-Regelwerk — ein zweites liefe irgendwann anders.
const { beurteileWaehrungsbeleg, checkRevGrowthBasis, checkOverviewPeriods, checkValueFlags, rankGrundShadowFor, ergaenzeMarketCapClassesShadow, ladeMcapClassesRegistry } = require('./write-findash-export.js'); // P89: guarded shadow lookup; P88: class-wise market value shadow
const { norm, metricVal, jahresVergleichIdx } = require('../src/scoring/snapshot.js');
const { fcfMarginValid } = require('../src/scoring/engine.js');
const { winsorTailBounds, issuerDedupGroups, issuerDedupComparator, isDataSuspect, routeEntry, dedupCoverage, mcapKlasseOf, mcapBandOf } = require('../src/scoring/score.js');
const { smallcapSplitOn, istSmallcap, teileNachGroesse, splitKopf } = require('../lib/smallcap-split.js'); // W21 draft, off by default
const scoringFormulas = require('../src/scoring/formulas/index.js');
const { newestQtrSuspect, annualCurrencyLeak, evaluateLamps } = require('../src/scoring/lamps.js');
const { route } = require('../src/scoring/router.js');
const axesFns = require('../src/scoring/axes.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const { shownGrowthHold } = require('../lib/shown-growth-hold.js'); // #301: one rule for boards, filter, excluded list and this board
const { g31Variant, g31Shadow, g31Export, g31Last, withG31Variant } = require('../lib/g31-recency.js');
const { comparisonShown } = require('../lib/comparison-ends.js');
const { newerPeriodFacts, newerPeriodLabel, validNewerPeriod, reportCalendar } = require('../lib/stale-period.js'); // Stufe 4, 22.11.2026
const nextReportOf = reportCalendar(path.join(__dirname, '..', 'earnings-calendar.json')); // the file the board writer reads, on first use
const { readValueFlags } = require('../lib/value-open-items.js');
// P87 (06.10.2026): FCF-Schatten aus der Jahres-Kapitalflussrechnung, nur additiv (fcfShadow).
const { fcfMarginStmtFY, ladeBehoerdenJahre, behoerdenSchutz, SCHATTEN_GRUND } = require('../lib/fcf-stmt-shadow.js');
const { isCalendarDay, MAX_FCF_MARGIN_PCT, fcfMargeVertrauenswuerdig } = require('../lib/fcf-ttm.js');
const { annualPairsShadowForSnapshot } = require('./write-findash-export.js');
// Card data contract 23.11.2026: ATH with its reason and the 12-month change from the same helpers as the boards.
const { athUndKurs, checkKartenFelder, warnePrice12mStand, checkLampsUnjudged } = require('./write-findash-export.js');
const { loadDupIssuerShadowTable, secondaryIndex, applyDupIssuerShadow } = require('../lib/dup-issuer-shadow-table.js');
const { shownGrowthMonth } = require('../lib/home-listing.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_V1_DIR = path.join(REPO_ROOT, 'outputs', 'findash-export', 'v1');
// FINDASH_SNAPSHOTS_DIR ist die Naht, die write-findash-export.js:175 benutzt. Beide
// Schreiber MUESSEN dieselbe Snapshot-Menge sehen: laufen sie auseinander, rechnet dieses
// Brett gegen eine andere Population als der Export, und das faellt niemandem auf.
const DEFAULT_SNAPSHOTS_DIR = process.env.FINDASH_SNAPSHOTS_DIR || path.join(REPO_ROOT, 'snapshots');
// Tag 1401: the open-items list of the same run (written before the main export). Read only by
// the CLI (main): build() without opts.valueOpenItemsFile marks off-board names with nothing.
// RULE40_VALUE_OPEN_ITEMS_FILE: test seam, like RULE40_V1_DIR (tests/value-flags.test.js R3 runs main()).
const DEFAULT_VALUE_OPEN_ITEMS_FILE = process.env.RULE40_VALUE_OPEN_ITEMS_FILE || path.join(REPO_ROOT, 'data-health', 'value-open-items.json');

const SCHEMA = 'findash-export/v1';        // Schema-Pin des Konsumenten (screener-contract.js:53)
const BOARD_ID = 'rule40';
const BOARD_STATUS = 'diagnostic';         // durchsichtige Arithmetik, nie im 0-100-Score
const FAILED_NAME = '_failed';             // findash probt genau diesen Namen (screener-sync.js:228)

/**
 * Software/SaaS/Internet nach meta.industry (Yahoo-Strings). Karls Standard-Schnitt oeffnet
 * auf dieser Gruppe; "Internet Retail" gehoert bewusst NICHT dazu (Handel, keine Software).
 */
const SOFTWARE_INDUSTRIES = Object.freeze([
  'Software - Application',
  'Software - Infrastructure',
  'Information Technology Services',
  'Internet Content & Information',
]);

/** Aufnahme-Schwelle des Bretts. Karls Ansicht schaltet darueber (40/50/60) — das Brett liefert ab 40. */
const R40_MIN = 40;
/**
 * Kappe der OBEREN Gruppe, je r40-Gruppe. Ungekappt waren es 738 grosse Werte in einem
 * Brett, das alle 75 s geholt wird — Rang 700 einer Rule-of-40-Liste ist kein Kandidat,
 * sondern Fuellmaterial. Die Zahl VOR der Kappung steht als `largeCapBeforeCap` in counts,
 * damit die Oberflaeche "Top 300 je Gruppe von N" sagen kann statt still zu kappen.
 */
const TOP_N_LARGE = 300;
/**
 * Je Gruppe die besten TOP_N UNTERHALB der Anzeige-Grenze (oberhalb gilt TOP_N_LARGE).
 * Warum zweigeteilt: der Tab oeffnet mit einem sichtbaren, umstellbaren Vorfilter
 * "Marktkap. >= 1 Mrd. USD" — ein Investmentmanager liest einen 11-Mio.-Wert neben
 * Palantir als Rauschen. Waere die Export-Kappe eine einzige Liste, fuellten die kleinen
 * Werte sie auf und die Standard-Ansicht liefe leer.
 */
const TOP_N = 100;
/**
 * ANZEIGE-Konvention dieses Bretts, kein Scoring-Niveau und kein Waechter: oberhalb dieser
 * Marktkapitalisierung wird jede Zeile mit r40 >= R40_MIN exportiert, unterhalb nur die
 * besten TOP_N je Gruppe. Die Zahl entscheidet ueber die VOLLSTAENDIGKEIT der
 * Standard-Ansicht, nicht ueber die Aufnahme einer einzelnen Zeile — jede Zeile unterhalb
 * kann weiterhin ins Brett kommen, sie konkurriert nur um die 100 Plaetze.
 * Zeilen ohne belegte USD-Marktkap (alle Namen ohne Vollboard-Zeile, siehe unten) zaehlen
 * zur unteren Gruppe: ohne Beleg gibt es keine Groessen-Behauptung.
 */
const DISPLAY_LARGE_MCAP_USD = 1e9;
/**
 * Das Vorjahresquartal muss mindestens dieser Anteil eines Durchschnittsquartals (revenueTTM/4)
 * sein — darunter ist es eine Teilmeldung/Umstellung und die YoY-Zahl ein Meldeartefakt.
 * Gemessen am Stand 2026-08-29 ueber 4.603 Zeilen mit Quartalsbein: der gesunde Koerper liegt
 * bei p5 = 0,59 / p50 = 0,92, die Phantomzeilen bei 0,001-0,16.
 */
const MIN_BASE_QUARTER_SHARE = 0.25;
/**
 * Dasselbe Tor fuer das JAHRES-Bein. Wo keine Quartalsreihe traegt, rechnet revGrowthLevel
 * ueber annualRev[0]/annualRev[1] (axes.js:69-75) — und prueft dort ebenfalls nur b > 0.
 * Ein Vorjahr von 2,0 Mio. gegen 46,8 Mio. heute (RZLV, +2.224 %) ist kein Wachstum, sondern
 * ein Unternehmen, das gerade erst anfaengt, Umsatz zu melden.
 * Gemessen am Stand 2026-09-19 ueber 3.893 Zeilen im Jahres-Pfad: der gesunde Koerper liegt
 * bei p5 = 0,63 / p50 = 0,95, die Phantomzeilen bei 0,0025-0,10 — dieselbe Form wie beim
 * Quartals-Zwilling (p5 = 0,59 / p50 = 0,92), deshalb dieselbe Schwelle.
 * Wirkung bei 0,25: 57 von 3.893 Zeilen (1,5 %) fallen, 50 davon trugen > 100 % Wachstum;
 * das hoechste verbleibende Jahres-Wachstum sinkt von 39.183 % auf 289 %.
 * WICHTIG: das Tor haengt am ANTEIL, nicht an der absoluten Groesse. GLXY traegt ein
 * Basisjahr von 1.652 Mio. und trotzdem +4.979 % — eine absolute Untergrenze uebersaehe das
 * und wuerfe dafuer gesunde kleine Firmen hinaus.
 */
const MIN_BASE_YEAR_SHARE = 0.25;
/**
 * Das juengste Quartalsende einer Zeile darf gegenueber generated_at nicht aelter sein als das.
 *
 * Der Anker ist das Ende der Quartalsreihe (neuestesQuartalsEnde), NICHT der Abrufzeitpunkt —
 * die Begruendung steht dort. Deshalb ist der Wert auch kein Abruf-Mass mehr: gemessen ueber
 * die 11.210 gerouteten Namen des Stands 2026-08-29 liegt der gesunde Koerper bei p50 = 151
 * und p95 = 151 Tagen (ein Quartalsmelder haengt hoechstens ein Quartal plus Meldefrist
 * zurueck). Danach kommt eine Luecke, und der Schwanz aendert sich kaum noch: 4,1 % liegen
 * ueber 180, 2,4 % ueber 550, 2,2 % ueber 730 Tagen — es sind weitgehend DIESELBEN Namen,
 * bis hinauf zu 8.003 Tagen (LTC: juengstes Quartal laut mostRecentQuarter 2020-09-30).
 * 550 Tage (rund 18 Monate) laesst jeden Jahres- und Halbjahresmelder samt spaeter Einreichung
 * durch — die 241-Tage-Faelle, die N5/E2 als normal eingestuft hat, bleiben drin — und faellt
 * erst dort, wo keine Meldekadenz den Abstand mehr erklaert und die Abdeckung tot ist.
 */
const MAX_FISCAL_AGE_DAYS = 550;
/**
 * Oekonomischer Deckel des Margen-Terms, in Reihe mit OPMARGIN_CAP = 1.0 (score.js:457,
 * "opInc-Kern <= Umsatz"): freier Cashflow UEBER dem Umsatz ist keine operative Marge,
 * sondern Bilanz-/Einheiten-Artefakt (Mieterloes-Rechnung, Beteiligungsertrag, Verkauf).
 * Solche Zeilen werden VERWORFEN statt geklemmt — ein geklemmtes "100 %" waere in einem
 * Brett, dessen ganzer Zweck die nachrechenbare Summe ist, eine erfundene Zahl.
 * Gemessen am Stand 2026-08-29: trifft 23 von 247 Zeilen, davon 2 in der Software-Gruppe.
 */
// The bound itself lives in lib/fcf-ttm.js (one definition for every board, 23.11.2026).
/**
 * Unter so vielen Kandidaten wird der Wachstumsterm NICHT geklemmt. Ein 1-%-Rand braucht
 * mindestens ein paar Beobachtungen, um ein Rand zu sein; bei 3 Kandidaten IST die
 * "p99-Schranke" die oberste Beobachtung selbst, und das Klemmen wuerde genau die Zeile
 * beschneiden, die es schuetzen soll. Der Produktionslauf liegt bei rund 5.500 Kandidaten
 * (Stand 2026-08-29), also weit darueber; getroffen wird nur ein bereits kaputter Lauf,
 * und dann steht growthWinsorBounds: null sichtbar in der index.json.
 */
const MIN_WINSOR_SAMPLE = 200;
/**
 * Sektoren, in denen eine FCF-Marge nichts ueber das operative Geschaeft sagt (Mieterloese,
 * Zinsertrag, Beteiligungsverkaeufe) — und die Karls Ansage „alle Branchen ohne Finanzwerte"
 * ohnehin ausschliesst. Der Ausschluss gehoert in den SCHREIBER und nicht in die Oberflaeche:
 * sonst verbrauchen diese Zeilen die Top-150-Plaetze und der Gesamt-Blick liefe leer.
 * Der Router nimmt nur Bilanz-Banken, Versicherer und mREITs heraus; Immobilien-REITs,
 * Vermoegensverwalter und Boersenbetreiber bleiben und fuehrten die Liste an.
 */
const SEKTOR_AUSSCHLUSS = Object.freeze(['Financial Services', 'Real Estate']);

/** Zeilenfelder, die 1:1 aus der Vollboard-Zeile uebernommen werden (Reihenfolge = quality/-Zeile). */
const PASSTHROUGH_FIELDS = Object.freeze([
  'name', 'country', 'region', 'sector', 'marketCap', 'phase', 'mcapBand', 'mcapKlasse',
  'ipoRecency', 'profitTier', 'ipoYear', 'coverageAxes', 'coverageWeight', 'cohortN',
  'cohortFallback', 'scoreBase', 'scoreShrunk', 'factors', 'axisBreakdown', 'revGrowthYoYPct',
  'profitStreak', 'einmalertragPrognose', 'einmalertragBewertbarkeit', 'shareDilution',
  'ath', 'marketCapCurrency', 'tradingFxRateApplied',
]);

/** Pflichtfelder der overview-Zeile aus dem geteilten Fixture (docs/findash-export-v1.contract.json). */
const REQUIRED_OVERVIEW_ROW = Object.freeze([
  'rank', 'ticker', 'formulaId', 'track', 'score', 'overviewKind', 'overviewValue',
  'overviewCompanion', 'lamps', 'country', 'region', 'sector', 'marketCap', 'phase',
  'mcapBand', 'ipoRecency', 'profitTier', 'ipoYear', 'cohortN', 'cohortFallback',
]);

const istZahl = (v) => typeof v === 'number' && Number.isFinite(v);
const round1 = (v) => Math.round(v * 10) / 10;

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function readJsonOrNull(p) {
  try { return readJson(p); } catch (_) { return null; }
}

/**
 * WELCHES BEIN TRAEGT DEN WACHSTUMSWERT. revGrowthLevel nimmt das Quartalsbein, wenn
 * revQuartalsYoY eine Zahl liefert, sonst die Jahresreihe (axes.js:127-128). Beide
 * Basis-Tore haengen an dieser einen Frage, und sie muessen dieselbe Antwort benutzen —
 * sonst prueft ein Tor eine Zahl, die gar nicht angezeigt wird. Genau EIN Aufrufpunkt,
 * damit die Zwillinge nicht wieder auseinanderlaufen.
 */
function quartalsBeinTraegt(snapshot) {
  return axesFns.revQuartalsYoY(snapshot) !== null;
}

/**
 * Basisjahr und aktuelles Jahr der Jahresreihe — NUR wenn das Quartalsbein NICHT traegt.
 * Sonst waere dieses Tor fuer eine Zahl zustaendig, die es gar nicht erzeugt hat; bei
 * tragendem Quartalsbein wacht MIN_BASE_QUARTER_SHARE. Die Paarbildung spiegelt
 * adjacentTwoPresent (axes.js:52-56): Index 0 gegen Index 1, beide muessen da sein.
 */
function basisJahr(snapshot) {
  if (g31Variant()) {
    // G31: the operands of the shared candidate (revGrowthLeg keeps its six-key shape without them).
    const leg = g31Shadow(snapshot)[g31Variant()];
    return ['year', 'yearNewerRecord'].includes(leg.basis) ? { basis: leg.prior, aktuell: leg.current } : null;
  }
  if (quartalsBeinTraegt(snapshot)) return null;
  // Tag 1391: reads the Jahresbein a recorded newer fiscal year, this gate checks that pair.
  const neuer = axesFns.annualLegNewerYear(snapshot);
  if (neuer) return { basis: neuer.priorRevenue, aktuell: neuer.revenue };
  const ar = norm(snapshot, 'annualRev');
  const aktuell = ar[0], basis = ar[1];
  if (!istZahl(aktuell) || !istZahl(basis) || aktuell <= 0 || basis <= 0) return null;
  return { basis, aktuell };
}

/**
 * Das Vorjahresquartal, gegen das revQuartalsYoY rechnet (axes.js:95-105) — dieselbe
 * Index-Wahl, damit der Waechter genau die Zahl prueft, die in den Wachstumswert eingeht.
 * null, wenn dieser Name gar kein Quartalsbein hat (dann traegt der Jahres-Fallback).
 *
 * DIE ERSTE ZEILE IST EIN FIX (19.09.2026, silent-failure-hunter, nachgestellt): ohne sie
 * loeste jahresVergleichIdx auch dann ein Vorjahresquartal auf, wenn revQuartalsYoY gar
 * nichts geliefert hat — etwa weil das juengste Quartal keinen Wert traegt (479 von 13.916
 * Snapshots). Dann fiel eine Zeile mit gesundem JAHRES-Wachstum unter dem Zaehler
 * basisQuartalStub heraus, benannt nach einem Bein, das an der angezeigten Zahl keinen
 * Anteil hatte. Gemessen am Bestand: 126 Zeilen loesen das Quartals-Tor aus, 19 davon
 * ohne tragendes Quartalsbein — mit Basisjahr-Anteilen von 49 bis 80 %, also gesund.
 */
function basisQuartal(snapshot) {
  if (g31Variant()) {
    const leg = g31Shadow(snapshot)[g31Variant()];
    return leg.basis === 'quarter' ? leg.prior : leg.basis === 'halfYear' ? leg.prior / 2 : leg.basis === 'ttm' ? leg.prior / 4 : null;
  }
  if (!quartalsBeinTraegt(snapshot)) return null;
  const v = jahresVergleichIdx(snapshot, 'revenueQ', 0);
  if (v === null) return null;
  const rq = norm(snapshot, 'revenueQ');
  if (v.idx >= rq.length) return null;
  const b = rq[v.idx];
  return (istZahl(b) && b > 0) ? b : null;
}

/**
 * Dezimal-statt-Prozent-Signatur, woertlich uebernommen aus dem Fix 98290452c7
 * (methods/rule-of-x.js): beide Terme in (-1,1), ihre Summe unter 1, und nicht beide null.
 * Eine echt fast-flache Prozent-Paarung (+0,8 % / +0,5 %) bleibt damit rechenbar.
 */
function einheitenVerdacht(growth, fcfMargin) {
  return Math.abs(growth) < 1 && Math.abs(fcfMargin) < 1
    && Math.abs(growth) + Math.abs(fcfMargin) < 1
    && (growth !== 0 || fcfMargin !== 0);
}

/**
 * Das Ende des JUENGSTEN Quartals der Reihe, aus der der Wachstumsterm gerechnet wird.
 *
 * Das ist der einzige ehrliche Frische-Anker dieses Bretts. `meta.fundamentalsAsOf` ist es
 * NICHT: es ist auf jedem geprueften Snapshot byte-gleich mit `meta.fetchedAt`, misst also den
 * Zeitpunkt des ABRUFS und nicht den Zeitraum, ueber den die Zahl etwas sagt — ein Waechter
 * darauf feuerte nie (Befund N5/E2, 17.09.2026, an LTC/PLTR/CRM/RYN/SII nachgemessen).
 * `meta.mostRecentQuarter` ist es auch nicht: bei LTC steht dort 2020-09-30, waehrend
 * `revenueQEnds[0]` desselben Snapshots 2026-03-31 nennt und die Quartalsreihe frisch ist —
 * ein Waechter darauf wuerde Zeilen wegwerfen, deren Zahlen stimmen.
 * revenueQEnds[0] kann der Rechnung per Konstruktion nicht widersprechen: es IST ihr Zeitraum.
 */
function neuestesQuartalsEnde(snapshot) {
  if (g31Variant()) {
    const end = revGrowthLeg(snapshot).sourcePeriodEnd;
    return end ? Date.parse(end) : null;
  }
  const ts = (snapshot && snapshot.timeseries) || {};
  const an = (snapshot && snapshot.annual) || {};
  // Quartalsreihe zuerst, sonst die Jahresreihe: wer nur jaehrlich meldet (annualRev-Fallback
  // in revGrowthLevel), hat trotzdem einen Zeitraum — er stand nur bisher nicht zur Verfuegung,
  // und der Waechter uebersprang die Zeile stillschweigend.
  // Das juengste Quartal MIT WERT, nicht das juengste Quartalsende. Ein Ende ohne Zahl
  // dahinter ist ein Platzhalter fuer eine noch nicht gemeldete Periode: die Reihe
  // BEHAUPTET dann eine Frische, die die Zahlen nicht haben. Gemessen am Stand
  // 2026-09-19: 479 von 13.916 Snapshots mit Quartalsreihe tragen ein leeres juengstes
  // Quartal, fast alle genau eines zu weit. Die Pruefung haengt am VORHANDENSEIN des
  // Wertes, nie am Wert selbst — ein Rueckfall auf 0 waere hier genau die Luege, die
  // dieser Anker verhindern soll.
  // A partial quarterly series cannot date growth carried by a valid newer-year record.
  const neuer = !quartalsBeinTraegt(snapshot) ? axesFns.annualLegNewerYear(snapshot) : null;
  if (neuer && Number.isFinite(Date.parse(neuer.end))) return Date.parse(neuer.end);
  for (const [enden, feld] of [[ts.revenueQEnds, 'revenueQ'], [an.annualRevEnds, 'annualRev']]) {
    if (!Array.isArray(enden) || !enden.length) continue;
    const werte = norm(snapshot, feld);
    for (let i = 0; i < enden.length; i++) {
      if (!istZahl(werte[i])) continue;
      const t = Date.parse(enden[i]);
      if (Number.isFinite(t)) return t;
    }
  }
  return null;
}

/**
 * Das ANGEZEIGTE quartalsEnde: der Zeitraum des Beins, das die Wachstumszahl erzeugt hat.
 *
 * neuestesQuartalsEnde bleibt der Frische-Anker (Tore unveraendert, keine Zeile kommt oder geht).
 * Als Etikett war es falsch, wo das Quartalsbein NICHT traegt, die Reihe aber Quartale mit Wert
 * hat: dann nannte es ein Quartalsende fuer eine Jahreszahl (57 von 466 Zeilen am 30.09.2026).
 * Jetzt: Quartalsbein -> unveraendert das Quartalsende; Jahresbein -> das Ende des Geschaeftsjahrs
 * (revGrowthBasis sagt, dass es ein Jahr ist), undatiert -> null statt geraten.
 */
function periodeDesBeins(bein, quartalsEndeMs) {
  if (!bein || bein.basis === 'quarter') return quartalsEndeMs === null ? null : new Date(quartalsEndeMs).toISOString();
  return bein.periodEnd === null ? null : new Date(Date.parse(bein.periodEnd + 'T00:00:00Z')).toISOString();
}


/**
 * ebitdaMargins in PROZENT. Nachgemessen am 17.09.2026 auf sieben Namen (CRM 30,1 /
 * NOW 19,7 / PLTR 38,6 / MSFT 58,5 / ADBE 38,6 / SNOW -22,4 / NVDA 65,3) — dieselbe
 * Einheit wie grossMargin/operatingMargin/fcfMarginTTM. NICHT skalieren.
 * Der Waechter ist die Gegenprobe auf genau diese Annahme: sieht der Wert wie ein
 * BRUCHTEIL aus (dieselbe Signatur, die den Dezimal-statt-Prozent-Fehler erkennt),
 * dann faellt die Zusatzspalte auf null statt eine um Faktor 100 falsche Zahl
 * anzuzeigen. r40 selbst haengt nicht daran — nur r40Ebitda.
 */
function ebitdaMargePct(snapshot, wachstumRoh) {
  const e = metricVal(snapshot, 'ebitdaMargins');
  if (!istZahl(e)) return null;
  if (einheitenVerdacht(wachstumRoh, e)) return null;
  if (ebitdaUnterBetriebsergebnis(snapshot)) return null; // S11 Stufe 4: the reason travels as ebitdaMarginReason
  return e;
}

/**
 * ebitdaMarginReason: EBITDA_GRUND exactly when ebitdaMargePct dropped the margin for being under the operating margin.
 * A margin already dropped as a unit error (einheitenVerdacht) gets no reason, because EBITDA_GRUND would name the wrong cause.
 * @param {object} snapshot Prepared snapshot.
 * @param {number|null} wachstumRoh Raw growth, as for ebitdaMargePct.
 * @returns {string|null} The German reason or null.
 */
function ebitdaGrund(snapshot, wachstumRoh) {
  const e = metricVal(snapshot, 'ebitdaMargins');
  return istZahl(e) && !einheitenVerdacht(wachstumRoh, e) && ebitdaUnterBetriebsergebnis(snapshot) ? EBITDA_GRUND : null;
}

// S11 Stufe 4 (22.11.2026): EBITDA is operating income plus depreciation and amortisation, so its margin cannot lie below
// the operating margin of the same twelve months. EBITDA_TOLERANZ_PP is the sample's margin tolerance: a Yahoo margin
// more than 2 points under it is wrong by at least that much, before any depreciation is added.
const EBITDA_TOLERANZ_PP = 2;
const EBITDA_UMSATZ_ABWEICHUNG = 0.03; // Yahoo's twelve-month revenue within 3 % of the four quarters: same period
const QUARTALSABSTAND_TAGE = [80, 100];
// --check cap on rows that lose their EBITDA margin to EBITDA_GRUND: measured 10 of 484 rows (2.1 %) on 21.11.2026.
// 5 % is about 2.4 times that; above it the quarterly operating income or revenue at Yahoo is more likely broken than
// many single margins wrong, so the board stops. Rounded up, so a board of up to 20 rows may carry one.
const EBITDA_GRUND_MAX_ANTEIL = 0.05;
const EBITDA_GRUND = 'EBITDA-Marge und Rule of 40 mit EBITDA werden nicht gezeigt, weil Yahoos EBITDA-Marge unter der operativen Marge derselben vier Quartale liegt. '
  + 'EBITDA ist das operative Ergebnis plus Abschreibungen und kann nicht darunter liegen, der Anbieter rechnet hier also anders als die Definition.';

/**
 * Whether Yahoo's EBITDA margin contradicts its own definition: more than EBITDA_TOLERANZ_PP below the operating margin
 * of the newest four quarters (opIncQ and revenueQ with the same four consecutive ends), checked only when Yahoo's
 * twelve-month revenue matches those quarters. Dorian LPG 21.11.2026: 67.5 % against 72.3 % operating margin (the
 * vendor removed USD 93.7 million of vessel-sale gains that sit inside operating income).
 * ponytail: only the lower bound is provable without quarterly depreciation; a margin far above (LUNR, extra add-backs)
 * needs a quarterly D&A series first.
 * @param {object} snapshot Prepared snapshot.
 * @returns {boolean} True when the margin must be withheld.
 */
function ebitdaUnterBetriebsergebnis(snapshot) {
  const e = metricVal(snapshot, 'ebitdaMargins'), umsatzTTM = metricVal(snapshot, 'revenueTTM');
  const ts = snapshot && snapshot.timeseries;
  if (!istZahl(e) || !istZahl(umsatzTTM) || !ts) return false;
  const vier = (werte, enden) => {
    const v = norm(snapshot, werte).slice(0, 4), d = Array.isArray(ts[enden]) ? ts[enden].slice(0, 4) : [];
    return v.length === 4 && v.every(istZahl) && d.length === 4 ? { summe: v.reduce((a, b) => a + b, 0), enden: d } : null;
  };
  const umsatz = vier('revenueQ', 'revenueQEnds'), ergebnis = vier('opIncQ', 'opIncQEnds');
  if (!umsatz || !ergebnis || !(umsatz.summe > 0) || !isDeepStrictEqual(umsatz.enden, ergebnis.enden)) return false;
  for (let i = 0; i < 3; i++) {
    const tage = (Date.parse(umsatz.enden[i]) - Date.parse(umsatz.enden[i + 1])) / 86400000;
    if (!(tage >= QUARTALSABSTAND_TAGE[0] && tage <= QUARTALSABSTAND_TAGE[1])) return false;
  }
  if (Math.abs(umsatzTTM / umsatz.summe - 1) > EBITDA_UMSATZ_ABWEICHUNG) return false;
  return e < 100 * ergebnis.summe / umsatz.summe - EBITDA_TOLERANZ_PP;
}

/**
 * Disqualifizierende Datenqualitaets-Signale — mit der Entscheidung der Produktion.
 *
 * scoreUniverse() wirft Namen mit einer FABRIKATIONS-Lampe (erfundenes juengstes Quartal,
 * annual-currency-Leak) oder Grade D aus dem Ranking; sonst koennte ein Auslandsname auf
 * fabriziertem Wachstum die Liste anfuehren. Dieses Brett ruft scoreUniverse() nicht auf —
 * es routet nur — und sah diese Signale deshalb fuer Namen OHNE Brett-Zeile nie
 * (Befund N5/E2 Runde 2: alle Nicht-Brett-Zeilen trugen lamps:[], was nicht "sauber"
 * hiess, sondern "nie geprueft"). Heute ist das folgenlos (0 von 8 betroffen), mit
 * wachsendem Nicht-Brett-Anteil waere es genau die Luecke, die das Gate schliessen soll.
 *
 * Reimplementiert wird nichts: die beiden Lampen sind reine Funktionen des Snapshots
 * (lamps.js), und ueber Ausschluss oder Nicht-Ausschluss entscheidet isDataSuspect
 * (score.js) mit allen dort ausgeurteilten Ausnahmen.
 */
function datenSuspekt(snapshot) {
  const lampen = [];
  if (newestQtrSuspect(snapshot)) lampen.push('newestQtrSuspect');
  if (annualCurrencyLeak(snapshot)) lampen.push('annualCurrencyLeak');
  return isDataSuspect(snapshot, lampen, 'route');
}

/**
 * Die belegte USD-Marktkap einer Zeile, oder null.
 * Zaehlt mit, wie oft der Nicht-Brett-Weg getragen hat — die Oberflaeche muss sagen koennen,
 * was der Groessen-Filter sehen kann und was nicht.
 */
const MCAP_BOUNDS_SAME_RUN_MS = 60 * 60 * 1000;

/**
 * 19.12.2026: the universe quintile bounds of this run, for the mcapBand of off-board rows. Every full board carries
 * the same readMcapBounds() result. A board counts only if written within MCAP_BOUNDS_SAME_RUN_MS of the v1 index
 * (gh-pages 19.12.: index 09:32:26, boards up to 09:32:29; an older run lends no band, Codex review of #215). If they
 * disagree, one is unusable or none is read, no band is guessed. Used by build and by check().
 * @param {{generated_at: string}} index The v1 index.json.
 * @param {Array<{generated_at: string, mcapBounds: unknown}>} koepfe Head fields of the full boards read.
 * @returns {Array<number>|null} Bounds or null.
 */
function laufMcapBounds(index, koepfe) {
  const sets = new Set(koepfe.map((b) => {
    const sameRun = Math.abs(Date.parse(b.generated_at) - Date.parse(index.generated_at)) <= MCAP_BOUNDS_SAME_RUN_MS;
    return JSON.stringify(sameRun ? gueltigeMcapBounds(b.mcapBounds) : null);
  }));
  return sets.size === 1 ? JSON.parse([...sets][0]) : null;
}

/** [p20, p40, p60, p80] in USD, positive and strictly rising (the check of write-findash-export.js readMcapBounds), else null. */
function gueltigeMcapBounds(b) {
  if (!Array.isArray(b) || b.length !== 4 || !b.every((x) => Number.isFinite(x) && x > 0)) return null;
  for (let i = 1; i < b.length; i++) if (!(b[i] > b[i - 1])) return null;
  return b;
}

function mcapBelegt(auchAufBrett, snapshot, meta, zaehler) {
  if (meta.marketCapReason || require('../lib/market-cap-guard.js').table[meta.ticker]) return istZahl(snapshot.marketCap?.value) ? snapshot.marketCap.value : null;
  if (auchAufBrett) return istZahl(auchAufBrett.row.marketCap) ? auchAufBrett.row.marketCap : null;
  const roh = snapshot && snapshot.marketCap && snapshot.marketCap.value;
  const beleg = beurteileWaehrungsbeleg(meta);
  if (beleg.ok && istZahl(roh)) { zaehler.offBoardMcapUsdDirect++; return roh; }
  zaehler.offBoardMcapNull++;
  return null;
}

function r40GruppeVon(industry) {
  return SOFTWARE_INDUSTRIES.includes(industry) ? 'software' : 'other';
}

// ---------------------------------------------------------------------------
// Sammeln
// ---------------------------------------------------------------------------
/**
 * Liest die Vollboards + Snapshots und liefert die rechenbaren Kandidaten samt einer
 * Abweisungs-Statistik. Die Statistik ist kein Schmuck: ohne sie sieht "kleines Brett"
 * genauso aus wie "Snapshots fehlen".
 */
/**
 * P87: Tor fuer die Schattenmarge, Wort fuer Wort dieselben Tore wie fuer die heutige Marge
 * (fcfMargeVertrauenswuerdig, einheitenVerdacht, MAX_FCF_MARGIN_PCT). Der Schatten aendert
 * NICHT, wer aufs Brett kommt; er sagt nur, ob sein Wert dieselben Tore bestanden haette.
 * @param {{value: (number|null), grund: string}} schatten Ergebnis von fcfMarginStmtFY().
 * @param {number} wachstumRoh ungeklemmtes Umsatzwachstum der Zeile in Prozent.
 * @param {object} snapshot Snapshot im Pull-Format.
 * @returns {string} 'ok' oder der Grund, warum der Schattenwert nicht in r40Shadow eingeht.
 */
function r40SchattenTor(schatten, wachstumRoh, snapshot) {
  if (!schatten || !istZahl(schatten.value)) return schatten ? schatten.grund : 'not-computed';
  if (!fcfMargeVertrauenswuerdig(schatten.value, norm(snapshot, 'annualFCF'), norm(snapshot, 'annualOCF'))) return 'fcf-invalid';
  if (einheitenVerdacht(wachstumRoh, schatten.value)) return 'unit-suspect';
  if (schatten.value > MAX_FCF_MARGIN_PCT) return 'fcf-above-revenue';
  return SCHATTEN_GRUND.OK;
}

/**
 * P87: das additive Exportobjekt fcfShadow einer R40-Zeile. Geschaeftsjahreswerte, nie TTM.
 * @param {object} k Kandidat aus sammleKandidaten() mit wachstum (geklemmt) aus baueZeilen().
 * @returns {object|null} null, wenn der Kandidat ohne Schatten gebaut wurde (handgebaute Tests).
 */
function r40SchattenZeile(k) {
  if (!k.fcfSchatten) return null;
  const sh = k.fcfSchatten;
  // round1 dieser Datei macht aus null eine 0 (Math.round(null)); der Schatten darf das nie (T2).
  const r1 = (v) => (istZahl(v) ? round1(v) : null);
  const tor = k.fcfSchattenTor || sh.grund;
  const schutz = k.behoerdenSchutz || behoerdenSchutz(undefined, sh);
  return {
    fcfMarginStmtFY: r1(sh.value),
    grund: sh.grund,
    gjEnde: sh.gjEnde,
    r40Shadow: tor === SCHATTEN_GRUND.OK ? r1(k.wachstum + sh.value) : null,
    r40ShadowGrund: tor,
    behoerdeFcfMarginFY: r1(schutz.marge),
    behoerdeGeschaeftsjahr: schutz.geschaeftsjahr,
    behoerdeQuelle: schutz.quelle,
    behoerdeAbstandPp: r1(schutz.abstandPp),
  };
}

let _behoerdenTabelle;
function behoerdenTabelle() {
  if (_behoerdenTabelle === undefined) _behoerdenTabelle = ladeBehoerdenJahre();
  return _behoerdenTabelle;
}

function sammleKandidaten(opts = {}) {
  const v1Dir = opts.v1Dir || DEFAULT_V1_DIR;
  const snapshotsDir = opts.snapshotsDir || DEFAULT_SNAPSHOTS_DIR;

  const index = readJson(path.join(v1Dir, 'index.json'));
  if (index.schema !== SCHEMA) {
    throw new Error('[rule40] index.json traegt Schema "' + index.schema + '", erwartet "' + SCHEMA
      + '" — ein v2-Bump muss hier nachgezogen werden, bevor dieses Brett weiterlaeuft.');
  }
  if (typeof index.generated_at !== 'string' || !Number.isFinite(Date.parse(index.generated_at))) {
    throw new Error('[rule40] index.generated_at ist kein lesbares Datum ('
      + JSON.stringify(index.generated_at) + ') — ohne Herkunft darf kein Brett daraus entstehen.');
  }
  const branches = Array.isArray(index.branches) ? index.branches : [];
  if (!branches.length) {
    throw new Error('[rule40] index.json nennt keine branches — es gibt kein Vollboard zu lesen.');
  }

  const generatedMs = Date.parse(index.generated_at);
  const labelDay = require('../lib/annual-pairs.js').dataDay(); // Stufe 4: the run's data day (RUN_DATE_UTC), like the board writer

  // Die Vollboard-Zeilen, nach Ticker greifbar. Sie sind hier NICHT das Universum, sondern
  // die Quelle der Engine-Beigaben (score, lamps, axisBreakdown, Kohorte, geprueftes marketCap)
  // fuer die Namen, die es auf ein Brett geschafft haben.
  const boardZeilen = new Map();
  let keinVollboard = 0;
  const brettKoepfe = [];
  for (const branch of branches) {
    const board = readJsonOrNull(path.join(v1Dir, 'full', branch + '.json'));
    if (!board) { keinVollboard++; continue; }
    brettKoepfe.push({ generated_at: board.generated_at, mcapBounds: board.mcapBounds });
    for (const track of ['profitable', 'unprofitable']) {
      for (const row of (Array.isArray(board[track]) ? board[track] : [])) {
        if (row && typeof row.ticker === 'string' && !boardZeilen.has(row.ticker)) {
          boardZeilen.set(row.ticker, { row, branch, track });
        }
      }
    }
  }

  const kandidaten = [];
  const abgewiesen = {
    keinVollboard, nichtGeroutet: 0, datenSuspekt: 0, sektorAusgeschlossen: 0, keinWachstum: 0,
    fcfUnterdrueckt: 0, fcfUngueltig: 0, fcfUeberUmsatz: 0, einheitenVerdacht: 0,
    basisQuartalStub: 0, basisJahrStub: 0, veraltet: 0, frischeUnbekannt: 0, ohneRang: 0, snapshotUnlesbar: 0,
    dupEmittent: 0, offBoardMcapUsdDirect: 0, offBoardMcapNull: 0, marketCap: 0,
  };
  let gelesen = 0;

  // NICHT `!f.startsWith('_')`: Ticker, deren Name unter Windows reserviert ist (CON, PRN,
  // AUX ...), liegen als `_CON.json` auf der Platte. Der Blanket-Filter warf sie still aus
  // dem Universum; isMetadataSnapshot (lib/snapshot-fs.js) kennt genau die zwei echten
  // Metadaten-Dateien. Waechter: tests/p1-welle8-metadata-filter.test.js.
  const dateien = fs.readdirSync(snapshotsDir).filter((f) => f.endsWith('.json') && !isMetadataSnapshot(f));
  for (const datei of dateien) {
    gelesen++;
    const snapshot = prepareYahooQ4Snapshot(readJsonOrNull(path.join(snapshotsDir, datei)));
    // Ein UNLESBARER Snapshot ist etwas anderes als ein fehlender: er wird gezaehlt, damit
    // ein kaputter Pull nicht als "kleines Universum" durchgeht.
    if (!snapshot) { abgewiesen.snapshotUnlesbar++; continue; }
    const meta = snapshot.meta || {};
    // The file name is sanitised (safeSnapshotFilename: CON -> _CON.json, MFRISCO/A-1.MX -> MFRISCO_A-1.MX.json);
    // the board rows, the rank gate and the issuer dedup key on meta.ticker (sweep 24.10.2026, finding 6).
    let ticker = meta.ticker;
    if (typeof ticker !== 'string' || !ticker.trim()) {
      ticker = datei.slice(0, -5);
      console.error('::warning::[rule40] ' + datei + ': meta.ticker fehlt, der Ticker wird aus dem Dateinamen gelesen und kann falsch sein.');
    }

    if (require('../lib/market-cap-guard.js').correctedBelowFloor(snapshot) ||
        (meta.marketCapReason && !Number.isFinite(snapshot.marketCap?.value))) {
      abgewiesen.marketCap++;
      // Only a row that sits on a board is an alarm; a withheld snapshot off the boards (ISBTR.IS) is intended, just counted.
      const text = ticker + ': Rule40-Zeile verworfen. ' + (meta.marketCapReason || 'Belegter Börsenwert liegt unter der Mindestgröße.');
      if (boardZeilen.has(ticker)) console.error('::error::' + text); else console.log(text);
      continue;
    }

    // Universum = das GEROUTETE Universum, nicht die Brett-Zeilen. Die Vollboards sind die
    // besten 150 je Branche NACH ENGINE-SCORE — eine R40-Liste, die durch genau die Formel
    // vorgefiltert ist, an der Karl zweifelt, waere keine Gegenprobe, und reife Namen mit
    // hoher Marge und massvollem Wachstum fehlten.
    const r = route(snapshot);
    if (!r || r.action !== 'route') { abgewiesen.nichtGeroutet++; continue; }

    if (datenSuspekt(snapshot)) { abgewiesen.datenSuspekt++; continue; }
    // Official figures only: a firm the scoring gives no rank (report not read, newest report without growth, profit undecided) gets none here.
    if (officialOnly() && routeEntry(snapshot, scoringFormulas).action !== 'route') { abgewiesen.ohneRang++; continue; }

    const sector = typeof meta.sector === 'string' ? meta.sector : null;
    if (sector !== null && SEKTOR_AUSSCHLUSS.includes(sector)) {
      abgewiesen.sektorAusgeschlossen++; continue;
    }

    const auchAufBrett = boardZeilen.get(ticker) || null;
    // Das Belegbarkeits-Gate (18.08.2026) hat dieser Zeile den Rang verweigert. Wer nicht
    // genug belegte Achsen hat, bekommt auch hier keinen Rang — das Brett ist keine
    // Hintertuer um dieses Gate herum. Fuer Namen OHNE Brett-Zeile gibt es kein Urteil,
    // also auch keinen Ausschluss.
    // Brief sd-dup (18.10.2026): a second listing without a board rank ('dupIssuer') has valid data and
    // stays a candidate, so the learned growth bounds (and every other r40) do not move; this board
    // keeps reporting it through its own dupIssuer marker.
    const brettGrund = auchAufBrett ? auchAufBrett.row.rankGrund : null;
    if (brettGrund !== null && brettGrund !== undefined && brettGrund !== 'dupIssuer') {
      abgewiesen.ohneRang++; continue;
    }

    // EIN Wachstumsbegriff fuer alle: derselbe Aufruf wie score.js:1348 (ohne growthBounds).
    // Fuer Brett-Namen ist das per Konstruktion dieselbe Zahl wie ihr revGrowthYoYPct.
    const wachstumRoh = axesFns.revGrowthLevel(snapshot);
    if (!istZahl(wachstumRoh)) { abgewiesen.keinWachstum++; continue; }
    // 01.10.2026: welches Bein diese Zahl traegt und fuer welchen Zeitraum (lib/rev-growth-basis.js,
    // derselbe Zweig wie revGrowthLevel). Nur wenn es exakt dieselbe Zahl liefert, gilt das Etikett.
    const bein = revGrowthLeg(snapshot);
    const wachstumBein = bein.pct === wachstumRoh ? bein : null;
    // G31 comparison export (at most four weeks): the pre-G31 leg from the same snapshot; display only. Null from the
    // end in lib/comparison-ends.js (arm g31Legacy).
    const wachstumLegacy = comparisonShown('g31Legacy') ? withG31Variant('legacy', () => revGrowthLeg(snapshot)) : null;

    if (meta.fcfMarginTTMSuppressed) { abgewiesen.fcfUnterdrueckt++; continue; }
    const fcf = metricVal(snapshot, 'fcfMarginTTM');
    if (!fcfMargeVertrauenswuerdig(fcf, norm(snapshot, 'annualFCF'), norm(snapshot, 'annualOCF'))) {
      abgewiesen.fcfUngueltig++; continue;
    }
    if (einheitenVerdacht(wachstumRoh, fcf)) { abgewiesen.einheitenVerdacht++; continue; }
    if (fcf > MAX_FCF_MARGIN_PCT) { abgewiesen.fcfUeberUmsatz++; continue; }

    const revenueTTM = metricVal(snapshot, 'revenueTTM');
    const basis = basisQuartal(snapshot);
    if (basis !== null && istZahl(revenueTTM) && revenueTTM > 0
        && basis < MIN_BASE_QUARTER_SHARE * (revenueTTM / 4)) {
      abgewiesen.basisQuartalStub++; continue;
    }

    const jahr = basisJahr(snapshot);
    if (jahr !== null && jahr.basis < MIN_BASE_YEAR_SHARE * jahr.aktuell) {
      abgewiesen.basisJahrStub++; continue;
    }

    const quartalsEndeMs = neuestesQuartalsEnde(snapshot);
    if (quartalsEndeMs === null) {
      // ANZEIGE-Regel, keine Waechter-Logik: "unbekannt" ist nach wie vor nicht "veraltet",
      // und der Frische-Waechter faellt hier ausdruecklich KEIN Urteil. Aber wenn niemand
      // sagen kann, ueber welchen Zeitraum eine Zahl spricht, gehoert sie nicht in eine
      // Rangliste, die einem Profi gezeigt wird — er kann sie nicht nachpruefen.
      // Weiterhin gezaehlt, damit der Unterschied zu "geprueft und in Ordnung" sichtbar ist.
      abgewiesen.frischeUnbekannt++; continue;
    }
    if ((generatedMs - quartalsEndeMs) / 86400000 > MAX_FISCAL_AGE_DAYS) {
      abgewiesen.veraltet++; continue;
    }

    // #301 (28.12.2026): growth the shared rule withholds on the boards is no growth here either, so neither it nor a sum
    // built on it is shown. Last gate on purpose: a name that fails another gate keeps being counted there.
    if (shownGrowthHold(snapshot)) { abgewiesen.keinWachstum++; continue; }

    // P87: Schatten aus derselben Datei, durch dieselben Tore; aendert keine Auswahl.
    const fcfSchatten = fcfMarginStmtFY(snapshot);
    const fcfSchattenTor = r40SchattenTor(fcfSchatten, wachstumRoh, snapshot);
    const schutzEintrag = behoerdenSchutz(behoerdenTabelle().get(ticker), fcfSchatten);

    let provenanceInputs, provenanceError;
    try { provenanceInputs = captureSnapshot(snapshot); }
    catch (error) { provenanceError = error; }
    const jump = snapshot.officialRecord ? routeEntry(snapshot, scoringFormulas).quarterJump : null; // W17: the hint beside a proven quarter that jumps
    kandidaten.push({
      ticker,
      // Only what the issuer dedup needs: meta, market cap and the shown month (P290). Holding the full snapshots of
      // 7,500 names would be costly and pointless: the comparator reads meta and marketCap and takes the month as given.
      // The stamp of an official record goes along: between two of them the class of the firm is fixed (issuerDedupDecision).
      snapshot: { meta, marketCap: snapshot.marketCap, shownGrowthMonth: shownGrowthMonth(snapshot), ...(snapshot.officialRecord && { officialRecord: snapshot.officialRecord }) },
      // Codex R1 on #89 (P1): the coverage and rank capability the scoring computes for this leg (score.js dedupCoverage on the
      // full prepared snapshot), cached before the snapshot is narrowed, so the rank and axes keys decide here as on the boards.
      _dedupCoverage: dedupCoverage(routeEntry(snapshot, scoringFormulas)) || undefined,
      ...(jump && { quarterJump: jump }),
      lampsUnjudged: auchAufBrett ? auchAufBrett.row.lampsUnjudged : evaluateLamps(snapshot).unjudged,
      row: auchAufBrett ? auchAufBrett.row : null,
      branch: auchAufBrett ? auchAufBrett.branch : r.formulaId,
      // Track ohne Brett-Zeile aus dem Vorzeichen der (hier per G0-G2 belegten) Marge —
      // genau die Regel, die fcfTrack bei gueltiger Marge anwendet.
      track: auchAufBrett ? auchAufBrett.track : (fcf >= 0 ? 'profitable' : 'unprofitable'),
      onBoard: !!auchAufBrett,
      // Marktkap: von der Vollboard-Zeile, wenn es eine gibt (dort ist der Beleg schon
      // gefuehrt). Sonst NUR, wenn der Waehrungs-Beleg des Haupt-Schreibers sie traegt —
      // in USD gehandelt heisst: es gibt nichts umzurechnen, die Zahl IST USD. Ohne Beleg
      // bleibt sie null, und die Zeile faellt in die untere Gruppe: ohne Beleg keine
      // Groessen-Behauptung. Ein eigenes FX-Regelwerk entsteht hier NICHT.
      marketCap: mcapBelegt(auchAufBrett, snapshot, meta, abgewiesen),
      meta,
      wachstumRoh,
      fcfMarginPct: fcf,
      // 18.11.2026 (lib/fcf-ttm.js): where the margin comes from and which twelve months it covers (G31),
      // plus the replaced Yahoo financialData value as the visible comparison until its end date.
      // Read from the metric itself (the guard in check() then tests the value's own label, not a side note).
      fcfMarginSource: snapshot.metrics && snapshot.metrics.fcfMarginTTM && typeof snapshot.metrics.fcfMarginTTM.source === 'string'
        ? snapshot.metrics.fcfMarginTTM.source : null,
      fcfMarginPeriodEnd: snapshot.metrics && snapshot.metrics.fcfMarginTTM && typeof snapshot.metrics.fcfMarginTTM.periodEnd === 'string'
        ? snapshot.metrics.fcfMarginTTM.periodEnd : null,
      // Comparison only while it lasts: the overlay drops meta.fcfMarginTTMOld after its `until` day.
      fcfMarginPctOld: meta.fcfMarginTTMOld && istZahl(meta.fcfMarginTTMOld.value)
        && Number.isFinite(generatedMs) && String(meta.fcfMarginTTMOld.until || '') >= new Date(generatedMs).toISOString().slice(0, 10)
        ? meta.fcfMarginTTMOld.value : null,
      ebitdaMarginPct: ebitdaMargePct(snapshot, wachstumRoh),
      ebitdaMarginReason: ebitdaGrund(snapshot, wachstumRoh),
      industry: typeof meta.industry === 'string' ? meta.industry : null,
      quartalsEnde: periodeDesBeins(wachstumBein, quartalsEndeMs),
      wachstumBein,
      wachstumLegacy,
      fcfSchatten,
      annualPairsShadow: annualPairsShadowForSnapshot(snapshot),
      ...g31Export(snapshot),
      newerPeriodFacts: newerPeriodFacts(snapshot, labelDay, nextReportOf(ticker)), // Stufe 4 label `newerPeriod`
      fcfSchattenTor,
      behoerdenSchutz: schutzEintrag,
      provenanceInputs, provenanceError,
    });
  }

  // EMITTENTEN-DEDUP, mit der Funktion der Produktion (score.js) statt einer zweiten Regel.
  // Das geroutete Universum enthaelt jede NOTIERUNG; die Vollboards waren bereits dedupliziert,
  // dieser Weg ist es nicht. Ohne das stand Palantir am Stand 2026-08-29 sechsmal im Brett
  // (PLTR, PLTR.SW, PLTR.VI, PLTR.WA, PTX.DE, 1PLTR.MI) — und zwar mit ZWEI verschiedenen
  // r40-Werten (127,9 und 118,3), weil die Beine unterschiedlich gute Daten tragen.
  // The winner rule of scoring: US primary, US domicile, FX trust, newest shown period, evidenced home listing, market cap (P290).
  const verloren = new Set();
  for (const gruppe of issuerDedupGroups(kandidaten)) {
    if (gruppe.length < 2) continue;
    gruppe.sort(issuerDedupComparator);
    for (const k of gruppe.slice(1)) verloren.add(k.ticker);
  }
  abgewiesen.dupEmittent = verloren.size;
  const entdoppelt = kandidaten.filter((k) => !verloren.has(k.ticker));

  const mcapBounds = laufMcapBounds(index, brettKoepfe);
  return { index, kandidaten: entdoppelt, abgewiesen, gelesen, aufBrett: boardZeilen.size, mcapBounds };
}

// ---------------------------------------------------------------------------
// Zeilen bauen
// ---------------------------------------------------------------------------
/**
 * Aus den Kandidaten das Brett bauen: Wachstumsterm klemmen (p1/p99 des eigenen Universums),
 * r40 rechnen, ab R40_MIN aufnehmen, je Gruppe TOP_N, Vereinigung, nach r40 durchnummerieren.
 * @param {Array<object>} kandidaten Prepared candidates.
 * @param {Map} valueFlags Existing display flags.
 * @param {object} measurement Frozen growthBounds used only inside an explicit G31 measurement arm.
 * @param {Array<number>|null} mcapBounds Universe quintile bounds of the full boards, for off-board mcapBand.
 * @returns {object} Ranked rows, bounds and selection counts.
 */
function baueZeilen(kandidaten, valueFlags = new Map(), measurement = {}, mcapBounds = null) {
  const bounds = g31Variant() && Object.hasOwn(measurement, 'growthBounds') ? measurement.growthBounds : kandidaten.length >= MIN_WINSOR_SAMPLE
    ? winsorTailBounds(kandidaten.map((k) => k.wachstumRoh))
    : null;
  const klemme = (g) => (bounds ? Math.max(bounds[0], Math.min(bounds[1], g)) : g);

  const mitR40 = kandidaten.map((k) => {
    const wachstum = klemme(k.wachstumRoh);
    const r40 = wachstum + k.fcfMarginPct;
    const r40Ebitda = k.ebitdaMarginPct === null ? null : wachstum + k.ebitdaMarginPct;
    return Object.assign({}, k, { wachstum, r40, r40Ebitda, gruppe: r40GruppeVon(k.industry) });
  }).filter((k) => k.r40 >= R40_MIN);

  const nachR40 = (a, b) => b.r40 - a.r40 || a.ticker.localeCompare(b.ticker);
  mitR40.sort(nachR40);
  // JE GRUPPE zwei Toepfe: oberhalb der Anzeige-Grenze ALLES, unterhalb die besten TOP_N.
  // Vorher bekam nur 'software' eine eigene Liste und 'other' musste sich ueber die
  // Gesamtliste qualifizieren — dominiert Software das Mass (und das tut es), fiel die ganze
  // Rest-Gruppe heraus: 200 Software-Zeilen und 100 zulaessige Industrie-Zeilen ergaben 150
  // Zeilen, davon 0 'other' (Befund JS-Review 17.09., nachgestellt).
  const grossGenug = (k) => istZahl(k.marketCap) && k.marketCap >= DISPLAY_LARGE_MCAP_USD;
  // W21 (draft, switch off by default): split BEFORE the pots, so the main list keeps its full count
  // per group and the small-cap list runs the same pot rule on the small caps alone.
  if (smallcapSplitOn()) {
    const { main, small } = teileNachGroesse(mitR40, klasseKandidat);
    const a = waehleToepfe(main), b = waehleToepfe(small);
    return {
      bounds, ueber40: mitR40.length,
      grossExportiert: a.gross + b.gross, kleinExportiert: a.klein + b.klein,
      grossVorKappung: a.grossVorKappung + b.grossVorKappung, kleinVorKappung: a.kleinVorKappung + b.kleinVorKappung,
      rows: a.ausgewaehlt.map(zeileVon), rowsSmallcap: b.ausgewaehlt.map(zeileVon),
      smallcapTotals: { rowsTotal: main.length, rowsSmallcapTotal: small.length,
        ohneKlasse: main.filter((k) => klasseKandidat(k) === null).length },
    };
  }
  const t = waehleToepfe(mitR40);
  return {
    bounds,
    ueber40: mitR40.length,
    grossExportiert: t.gross,
    kleinExportiert: t.klein,
    grossVorKappung: t.grossVorKappung,
    kleinVorKappung: t.kleinVorKappung,
    rows: t.ausgewaehlt.map(zeileVon),
  };

  // Pots per group over an r40-sorted list (unchanged rule, now callable per list).
  function waehleToepfe(liste) {
  const jeGruppe = new Map();
  let gross = 0, klein = 0, grossVorKappung = 0, kleinVorKappung = 0;
  for (const k of liste) {
    if (!jeGruppe.has(k.gruppe)) jeGruppe.set(k.gruppe, { gross: [], klein: [] });
    const toepfe = jeGruppe.get(k.gruppe);
    if (grossGenug(k)) {
      grossVorKappung++;
      if (toepfe.gross.length < TOP_N_LARGE) { toepfe.gross.push(k); gross++; }
    } else {
      kleinVorKappung++;
      if (toepfe.klein.length < TOP_N) { toepfe.klein.push(k); klein++; }
    }
  }

  const gewaehlt = new Map();
  // Beide Listen sind nach r40 fallend: der ERSTE Treffer eines Tickers ist der beste.
  // set() wuerde ihn durch den schlechteren ueberschreiben.
  for (const t of jeGruppe.values()) {
    for (const k of t.gross.concat(t.klein)) {
      if (!gewaehlt.has(k.ticker)) gewaehlt.set(k.ticker, k);
    }
  }
  const ausgewaehlt = Array.from(gewaehlt.values()).sort(nachR40);
  return { ausgewaehlt, gross, klein, grossVorKappung, kleinVorKappung };
  }

  function zeileVon(k, i) {
      const row = k.row || {};
      const ov = row.overview || {};
      const zeile = {
        rank: i + 1,
        rankGrund: null,               // das Brett fuehrt nur Zeilen, die die Achsenbelege haben
        rankGrundShadow: rankGrundShadowFor(k.ticker), // SHADOW only; no filtering or renumbering.
        ticker: k.ticker,
        formulaId: k.branch,           // Herkunftsbrett bzw. Router-Formel; traegt den boardStatus-Schluessel
        track: k.track,
        // Engine-Score, unveraendert — und NULL fuer Namen, die auf keinem Brett stehen.
        // Eine 0 waere dort eine Behauptung ueber die Firma, die niemand aufgestellt hat.
        ...rowMark(),
        score: k.onBoard && istZahl(row.score) ? row.score : null,
        overviewKind: typeof ov.kind === 'string' ? ov.kind : null,
        overviewValue: istZahl(ov.value) ? ov.value : null,
        overviewCompanion: istZahl(ov.companion) ? ov.companion : null,
        lamps: Array.isArray(row.lamps) ? row.lamps : [],
        ...(k.lampsUnjudged?.length ? { lampsUnjudged: k.lampsUnjudged } : {}), // off-board rows too, beside lamps []
      };
      for (const f of PASSTHROUGH_FIELDS) zeile[f] = (f in row) ? row[f] : null;
      // Card data contract 23.11.2026: ATH from the state for every row (off-board rows had none only for lack of a
      // board row), its reason when null, and the 12-month change. Display only, after ranking.
      Object.assign(zeile, athUndKurs(k.ticker));
      if (k.quarterJump) zeile.quarterJump = k.quarterJump; // W17: off-board rows too, the hint beside a proven quarter that jumps
      if (row.financialDataReasons?.length) zeile.financialDataReasons = row.financialDataReasons.slice();
      if (!k.onBoard) {
        // Ohne Brett-Zeile kommen die Stammdaten aus dem Snapshot. marketCap ist nur dann gesetzt,
        // wenn mcapBelegt() den Wert als USD belegt (in USD gehandelt), sonst BEWUSST null: der
        // v1-Vertrag sagt marketCap ist IMMER USD, und der Beleg fuer die Handelskurs-Umrechnung liegt
        // im Haupt-Schreiber, nicht hier. Eine ungeprueft durchgereichte Lokalwaehrungs-Zahl saehe aus wie USD.
        zeile.name = typeof k.meta.longName === 'string' ? k.meta.longName
          : (typeof k.meta.shortName === 'string' ? k.meta.shortName : null);
        zeile.country = typeof k.meta.country === 'string' ? k.meta.country : null;
        zeile.sector = typeof k.meta.sector === 'string' ? k.meta.sector : null;
        // Die belegte Groesse, oder null. marketCapCurrency ist die EINHEIT des Feldes und
        // im v1-Vertrag immer USD — auch wenn der Wert null ist. tradingFxRateApplied bleibt
        // null: auf diesem Weg wurde nichts umgerechnet (in USD gehandelt), und ein Faktor,
        // den niemand angewandt hat, waere eine erfundene Herkunft.
        zeile.marketCap = istZahl(k.marketCap) ? k.marketCap : null;
        zeile.marketCapCurrency = 'USD';
        zeile.tradingFxRateApplied = null;
        // 19.12.2026: the two size fields the same way score.js sets them for board rows (score.js:1397-1400),
        // from the proven USD value only; null marketCap gives null for both.
        zeile.mcapKlasse = mcapKlasseOf(zeile.marketCap);
        zeile.mcapBand = mcapBandOf(zeile.marketCap, mcapBounds);
      }
      // Additiv, nur dieses Brett:
      zeile.r40 = round1(k.r40);
      zeile.revGrowthPctUsed = round1(k.wachstum);   // geklemmt; r40 = dieser Wert + fcfMarginPct
      zeile.revGrowthYoYPct = round1(k.wachstumRoh); // roh, EIN Begriff fuer Brett- und Nicht-Brett-Namen
      zeile.fcfMarginPct = round1(k.fcfMarginPct);
      zeile.fcfMarginSource = k.fcfMarginSource ?? null;          // 'sec-ttm' | 'yahoo-fts-ttm'
      zeile.fcfMarginPeriodEnd = k.fcfMarginPeriodEnd ?? null;    // last day of the twelve months
      zeile.fcfMarginPctOld = istZahl(k.fcfMarginPctOld) ? round1(k.fcfMarginPctOld) : null; // comparison only, never ranked
      zeile.ebitdaMarginPct = k.ebitdaMarginPct === null ? null : round1(k.ebitdaMarginPct);
      zeile.r40Ebitda = k.r40Ebitda === null ? null : round1(k.r40Ebitda);
      if (k.ebitdaMarginReason) zeile.ebitdaMarginReason = k.ebitdaMarginReason; // S11 Stufe 4, additive OPTIONAL
      zeile.fcfShadow = r40SchattenZeile(k); // P87: Schatten, additiv, keine sichtbare Zahl aendert sich
      zeile.annualPairsShadow = k.annualPairsShadow || annualPairsShadowForSnapshot(null);
      zeile.industry = k.industry;
      zeile.r40Group = k.gruppe;
      zeile.onBoard = k.onBoard;
      zeile.quartalsEnde = k.quartalsEnde;
      zeile.revGrowthBasis = k.wachstumBein ? k.wachstumBein.basis : null;
      zeile.revGrowthPeriodEnd = k.wachstumBein ? k.wachstumBein.periodEnd : null;
      zeile.revGrowthPriorPeriodEnd = k.wachstumBein ? k.wachstumBein.priorPeriodEnd : null;
      zeile.revGrowthSourcePeriodEnd = k.wachstumBein ? k.wachstumBein.sourcePeriodEnd ?? null : null;
      zeile.revGrowthSourcePriorPeriodEnd = k.wachstumBein ? k.wachstumBein.sourcePriorPeriodEnd ?? null : null;
      // G31 comparison fields (docs/findash-export-v1.md, G31 switch): the pre-G31 growth of the same
      // snapshot and, on board names, the board row's pre-G31 overview value. Never read for r40 or rank.
      // From the end in lib/comparison-ends.js (arm g31Legacy) all six fields are null here, whatever the inputs carry.
      const shown = comparisonShown('g31Legacy');
      const alt = shown ? k.wachstumLegacy || null : null;
      zeile.revGrowthYoYPctLegacy = alt && istZahl(alt.pct) ? round1(alt.pct) : null;
      zeile.revGrowthBasisLegacy = alt ? alt.basis : null;
      zeile.revGrowthPeriodEndLegacy = alt ? alt.periodEnd : null;
      zeile.revGrowthPriorPeriodEndLegacy = alt ? alt.priorPeriodEnd : null;
      zeile.overviewValueLegacy = shown && istZahl(row.overviewValueLegacy) ? row.overviewValueLegacy : null;
      // P267: the board row's label of its overview value and of the comparison value, never re-derived here.
      zeile.overviewPeriod = row.overviewPeriod ?? null;
      zeile.overviewPeriodLegacy = shown ? row.overviewPeriodLegacy ?? null : null;
      // P267 rule 1: review hint for a newly admitted B1 pair, only where this row's growth is the labelled leg.
      zeile.g31Hinweis = k.wachstumBein ? k.g31Hinweis ?? null : null;
      // Stufe 4 (22.11.2026, lib/stale-period.js): shown growth or FCF period older than a newer published one, with a fixed code.
      zeile.newerPeriod = newerPeriodLabel(k.newerPeriodFacts, { revGrowth: zeile.revGrowthPeriodEnd, fcfMargin: zeile.fcfMarginPeriodEnd });
      // Tag 1401: marks only, never changes a value. On-board names carry the flags of their
      // full-board row (the main export wrote them from the same list); off-board names get them
      // from the list. No open item: no key (absence, not an empty array).
      const flags = k.onBoard ? row.valueFlags : valueFlags.get(k.ticker);
      if (Array.isArray(flags) && flags.length) zeile.valueFlags = flags.map((f) => ({ ...f, labels: f.labels.slice() }));
      // P88 shadow, additive last keys: on-board names carry the main export's value (same issuer, same number);
      // off-board names get it from the same function. Never read for rank, score or membership.
      if (!k.onBoard) ergaenzeMarketCapClassesShadow(zeile);
      if (k.onBoard && 'marketCapClassesShadow' in row) {
        zeile.marketCapClassesShadow = row.marketCapClassesShadow;
        zeile.marketCapClassesDeviationPct = row.marketCapClassesDeviationPct;
      }
      zeile.g31Shadow = k.g31Shadow || g31Export(null).g31Shadow;
      // P267-r2: a board name keeps the board row's shadow exactly (a held value stays held there); only an
      // off-board name, which carries no overview kind, falls back to the own derivation.
      zeile.g31OverviewShadow = k.onBoard && 'g31OverviewShadow' in row ? row.g31OverviewShadow : k.g31Overview?.[ov.kind] ?? null;
      return zeile;
  }
}

// ---------------------------------------------------------------------------
// Huellen
// ---------------------------------------------------------------------------
function buildOverview(index, rows) {
  return {
    schema: SCHEMA, ...fileMark(),
    generated_at: index.generated_at,   // aus DEMSELBEN Lauf — findash prueft das (screener.js:364)
    coverage: index.coverage === undefined ? null : index.coverage,
    rows,
  };
}

/**
 * W21 (draft): size class of a Rule of 40 name. A board name carries the main export's checked class
 * (null when the market cap guard corrected it, as on the HG lists, so both boards agree); an off-board
 * name carries a proven USD market cap or null, classified with the same bounds (score.js). null stays
 * on the main list (T2).
 * @param {{onBoard: boolean, mcapKlasse?: string|null, marketCap?: number|null}} r Candidate or export row.
 * @returns {string|null} Size class or null.
 */
function klasseR40(r) {
  if (r.onBoard) return r.mcapKlasse ?? null;
  return istZahl(r.marketCap) ? mcapKlasseOf(r.marketCap) : null;
}
/** Candidate form: a board name's class sits on its board row. @param {object} k Candidate. @returns {string|null} Class. */
const klasseKandidat = (k) => klasseR40(k.onBoard ? { onBoard: true, mcapKlasse: k.row?.mcapKlasse } : k);

function buildIndex(index, rows, meta) {
  const boardStatus = { [BOARD_ID]: BOARD_STATUS };
  for (const r of rows) boardStatus[r.formulaId] = BOARD_STATUS;
  const counts = { profitable: 0, unprofitable: 0 };
  for (const r of rows) {
    if (r.track === 'profitable') counts.profitable++;
    else if (r.track === 'unprofitable') counts.unprofitable++;
  }
  return {
    schema: SCHEMA, ...fileMark(),
    generated_at: index.generated_at,
    coverage: index.coverage === undefined ? null : index.coverage,
    generatedFromSnapshots: index.generatedFromSnapshots === undefined ? null : index.generatedFromSnapshots,
    boards: [BOARD_ID],
    boardStatus,
    counts: { [BOARD_ID]: counts },
    rule40: {
      universeBasis: meta.universeBasis,     // 'routed' = geroutetes Universum, 'boards' = nur Brett-Zeilen
      r40Min: R40_MIN,
      topN: TOP_N,
      minBaseQuarterShare: MIN_BASE_QUARTER_SHARE,
      minBaseYearShare: MIN_BASE_YEAR_SHARE,
      maxFiscalAgeDays: MAX_FISCAL_AGE_DAYS,
      maxFcfMarginPct: MAX_FCF_MARGIN_PCT,
      minWinsorSample: MIN_WINSOR_SAMPLE,
      displayLargeMcapUsd: DISPLAY_LARGE_MCAP_USD,
      topNLarge: TOP_N_LARGE,
      sectorExclusions: SEKTOR_AUSSCHLUSS,
      softwareIndustries: SOFTWARE_INDUSTRIES,
      // p1/p99 des eigenen Kandidaten-Universums — damit die Oberflaeche sagen kann, wo
      // der Deckel sitzt, statt ihn zu verschweigen. null = nicht geklemmt.
      growthBounds: meta.bounds ? { p1: meta.bounds[0], p99: meta.bounds[1] } : null,
      // Zaehler fuer den Erklaer-Kasten. Ohne sie sieht "kleines Brett" aus wie "Daten fehlen".
      counts: {
        universeBasis: meta.universeBasis,
        universe: meta.gelesen,
        onBoard: meta.aufBrett,
        computable: meta.kandidaten,
        above40: meta.ueber40,
        exported: rows.length,
        exportedLargeCap: meta.grossExportiert,
        exportedSmallCap: meta.kleinExportiert,
        largeCapBeforeCap: meta.grossVorKappung,
        smallCapBeforeCap: meta.kleinVorKappung,
        offBoardMcapUsdDirect: meta.abgewiesen.offBoardMcapUsdDirect,
        offBoardMcapNull: meta.abgewiesen.offBoardMcapNull,
        excludedNotRouted: meta.abgewiesen.nichtGeroutet,
        excludedMarketCap: meta.abgewiesen.marketCap ?? 0,
        excludedDataSuspect: meta.abgewiesen.datenSuspekt,
        excludedSector: meta.abgewiesen.sektorAusgeschlossen,
        excludedOutlier: meta.abgewiesen.einheitenVerdacht,
        excludedStale: meta.abgewiesen.veraltet,
        excludedNoPeriod: meta.abgewiesen.frischeUnbekannt,
        excludedTinyBase: meta.abgewiesen.basisQuartalStub,
        excludedFcfAboveRevenue: meta.abgewiesen.fcfUeberUmsatz,
        excludedDuplicateIssuer: meta.abgewiesen.dupEmittent,
        noValidMargin: meta.abgewiesen.fcfUngueltig + meta.abgewiesen.fcfUnterdrueckt,
        noGrowth: meta.abgewiesen.keinWachstum,
        noRank: meta.abgewiesen.ohneRang,
        unreadableSnapshot: meta.abgewiesen.snapshotUnlesbar,
        missingFullBoard: meta.abgewiesen.keinVollboard,
      },
      rejected: meta.abgewiesen,
    },
  };
}

// ---------------------------------------------------------------------------
// Schreiben
// ---------------------------------------------------------------------------
/**
 * Vor jedem rmSync: der Zielordner MUSS der rule40-Ordner unter dem v1-Verzeichnis sein.
 * leereVerzeichnis loescht rekursiv und wird auch auf dem FEHLER-Weg aufgerufen — ein
 * falsch gesetztes RULE40_OUT_DIR (z. B. auf v1 selbst oder die Repo-Wurzel) wuerde den
 * ganzen Haupt-Export loeschen, und `|| true` im Workflow hielte den Lauf dabei gruen
 * (Befund F10). Geprueft wird NUR der Ordnername: ein eigener Ausgabe-Ort (Fixture-Lauf,
 * Schattenlauf) ist legitim, ein Loeschen ausserhalb eines rule40-Ordners nie. Eine
 * strengere Regel (muss unter v1 liegen) hat im Versuch genau das Gegenteil bewirkt —
 * sie verhinderte auf dem FEHLER-Weg das Schreiben des Markers.
 */
function pruefeZielordner(dir) {
  const ziel = path.resolve(dir);
  if (path.basename(ziel) !== BOARD_ID) {
    throw new Error('[rule40] Zielordner "' + ziel + '" heisst nicht "' + BOARD_ID
      + '" — hier wird rekursiv geloescht, das passiert nur im eigenen Ordner.');
  }
  return ziel;
}

function leereVerzeichnis(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function schreibeBrett(outDir, overview, indexDatei) {
  pruefeZielordner(outDir);
  leereVerzeichnis(outDir);
  writeJsonAtomic(path.join(outDir, 'overview.json'), overview);
  writeJsonAtomic(path.join(outDir, 'index.json'), indexDatei);
}

/**
 * Fehl-Marker statt Alt-Stand. Der Ordner wird geleert und traegt danach NUR _failed:
 * findash ersetzt seinen lokalen Spiegel dann durch den Ausfall-Stub, statt das Brett von
 * gestern als das von heute zu servieren (screener-sync.js:203-213).
 */
function schreibeFehlmarker(outDir, grund) {
  pruefeZielordner(outDir);
  leereVerzeichnis(outDir);
  writeJsonAtomic(path.join(outDir, FAILED_NAME), {
    schema: SCHEMA,
    generated_at: new Date().toISOString(),
    failed: true,
    board: BOARD_ID,
    reason: String(grund),
  });
}

/**
 * Marks every overview row through the shared applicator without changing selection or values.
 * @param {object[]} rows Selected overview rows, mutated in place.
 * @param {Map<string, object>} index Validated secondary index for this build.
 * @returns {object[]} The same rows, with only known secondary markers added.
 */
function applyDupIssuerShadowRows(rows, index) {
  for (const row of rows) g31Last(applyDupIssuerShadow(row, index));
  return rows;
}

function build(opts = {}) {
  const dupIssuerShadow = secondaryIndex(loadDupIssuerShadowTable());
  const v1Dir = opts.v1Dir || DEFAULT_V1_DIR;
  const outDir = opts.outDir || path.join(v1Dir, BOARD_ID);
  const { index, kandidaten, abgewiesen, gelesen, aufBrett, mcapBounds } = sammleKandidaten(opts);
  ladeMcapClassesRegistry(undefined, opts.snapshotsDir || DEFAULT_SNAPSHOTS_DIR); // P88 shadow for off-board rows
  if (!kandidaten.length) {
    throw new Error('[rule40] kein einziger rechenbarer Kandidat aus ' + gelesen + ' Zeilen ('
      + JSON.stringify(abgewiesen) + ') — ein leeres Brett waere eine Aussage, die niemand belegt hat.');
  }
  const valueFlags = opts.valueOpenItemsFile
    ? readValueFlags(opts.valueOpenItemsFile, console.warn, index.generated_at.slice(0, 10)) : new Map();
  const { rows, rowsSmallcap, smallcapTotals, bounds, ueber40, grossExportiert, kleinExportiert, grossVorKappung, kleinVorKappung } = baueZeilen(kandidaten, valueFlags, {}, mcapBounds);
  const alleZeilen = rowsSmallcap ? rows.concat(rowsSmallcap) : rows; // W21 draft: index counts keep both lists
  // Die Leer-Pruefung sitzt HINTER der Auswahl, nicht davor: Kandidaten zu haben und trotzdem
  // keine Zeile ueber der Schwelle ist derselbe unbelegte Zustand wie gar keine Kandidaten —
  // er wuerde sonst als leeres, gueltiges Brett mit Exit 0 veroeffentlicht (Befund F6).
  if (!alleZeilen.length) {
    throw new Error('[rule40] kein einziger Kandidat ueber r40 >= ' + R40_MIN + ' (' + kandidaten.length
      + ' rechenbar aus ' + gelesen + ' gelesen, ' + JSON.stringify(abgewiesen)
      + ') — ein leeres Brett waere eine Aussage, die niemand belegt hat.');
  }
  applyDupIssuerShadowRows(alleZeilen, dupIssuerShadow);
  const indexDatei = buildIndex(index, alleZeilen, {
    bounds, kandidaten: kandidaten.length, gelesen, abgewiesen, aufBrett, ueber40,
    grossExportiert, kleinExportiert, grossVorKappung, kleinVorKappung, universeBasis: 'routed',
  });
  const overview = buildOverview(index, rows);
  // W21 draft; rowsExpected = activation point 10: the length of each list after the pots and caps, checked by --check.
  if (rowsSmallcap) Object.assign(overview, { rowsSmallcap, smallcapSplit: splitKopf({ ...smallcapTotals, rowsExpected: { rows: rows.length, rowsSmallcap: rowsSmallcap.length } }) });
  schreibeBrett(outDir, overview, indexDatei);
  let annotated;
  try {
    // schreibeBrett clears rule40/, so manifest/marker creation must follow it.
    annotated = JSON.parse(JSON.stringify(overview));
    const inputsByTicker = new Map(kandidaten.map(k => [k.ticker, k]));
    (opts.writeProvenance || writeProvenance)([annotated], { outDir: path.dirname(outDir), board: BOARD_ID,
      reviewRoot: path.join(__dirname, '..', 'verification-records'), rounding: 'round1',
      snapshotFor: ticker => {
        const cached = inputsByTicker.get(ticker);
        if (cached?.provenanceError) throw cached.provenanceError;
        return cached?.provenanceInputs;
      } });
  } catch (error) {
    annotated = null;
    writeProvenanceFailure(path.dirname(outDir), BOARD_ID, error);
  }
  if (annotated) {
    annotated.rows.forEach(g31Last);
    if (annotated.rowsSmallcap) annotated.rowsSmallcap.forEach(g31Last); // W21 draft
    writeJsonAtomic(path.join(outDir, 'overview.json'), annotated);
  }
  return { outDir, rows: rows.length, kandidaten: kandidaten.length, gelesen, abgewiesen, bounds, ueber40, aufBrett };
}

// ---------------------------------------------------------------------------
// --check
// ---------------------------------------------------------------------------
/**
 * Prueft das GESCHRIEBENE Brett gegen den Vertrag und gegen sich selbst. Das Tor sitzt
 * bewusst hinter dem Schreiben: was hier faellt, hat es bis auf die Platte geschafft und
 * muss den Deploy anhalten (bzw. den Marker bekommen).
 */
function check(opts = {}) {
  const v1Dir = opts.v1Dir || DEFAULT_V1_DIR;
  const outDir = opts.outDir || path.join(v1Dir, BOARD_ID);
  const fehler = [];
  const melde = (m) => fehler.push(m);

  if (fs.existsSync(path.join(outDir, FAILED_NAME))) {
    return { ok: false, failedMarker: true, errors: ['[rule40] ' + FAILED_NAME + ' liegt im Ordner — der Lauf hat sich selbst als gescheitert markiert.'] };
  }

  let dupIssuerShadow;
  try { dupIssuerShadow = secondaryIndex(loadDupIssuerShadowTable()); }
  catch (error) {
    return { ok: false, errors: ['[rule40] dupIssuer-Handtabelle unlesbar oder ungueltig: ' + error.message] };
  }

  const hauptIndex = readJsonOrNull(path.join(v1Dir, 'index.json'));
  const overview = readJsonOrNull(path.join(outDir, 'overview.json'));
  const idx = readJsonOrNull(path.join(outDir, 'index.json'));
  if (!overview) melde('[rule40] overview.json fehlt oder ist kein gueltiges JSON.');
  if (!idx) melde('[rule40] index.json fehlt oder ist kein gueltiges JSON.');
  if (!overview || !idx) return { ok: false, errors: fehler };

  for (const [name, datei] of [['overview.json', overview], ['index.json', idx]]) {
    if (datei.schema !== SCHEMA) melde('[rule40] ' + name + ': Schema "' + datei.schema + '" statt "' + SCHEMA + '".');
    for (const f of ['schema', 'generated_at', 'coverage']) {
      if (!(f in datei)) melde('[rule40] ' + name + ': Pflichtfeld "' + f + '" der Huelle fehlt.');
    }
  }
  if (hauptIndex && overview.generated_at !== hauptIndex.generated_at) {
    melde('[rule40] overview.generated_at (' + overview.generated_at + ') != index.json des Laufs ('
      + hauptIndex.generated_at + ') — findash wuerde die Bretter als aus verschiedenen Laeufen melden.');
  }
  if (idx.generated_at !== overview.generated_at) {
    melde('[rule40] index.generated_at != overview.generated_at — dasselbe Brett mit zwei Herkuenften.');
  }
  if (!idx.boardStatus || typeof idx.boardStatus !== 'object') {
    melde('[rule40] index.boardStatus fehlt — findash liest daraus den Status jeder Zeile.');
  } else {
    for (const [b, s] of Object.entries(idx.boardStatus)) {
      if (s !== 'core' && s !== 'diagnostic') melde('[rule40] boardStatus.' + b + ' = "' + s + '" ist kein erlaubter Wert.');
    }
  }
  if (!idx.counts || typeof idx.counts !== 'object') {
    melde('[rule40] index.counts fehlt — der Konsument prueft genau boardStatus UND counts (screener-sync.js:127).');
  }

  const rows = Array.isArray(overview.rows) ? overview.rows : null;
  if (!rows) { melde('[rule40] overview.rows ist kein Array.'); return { ok: false, errors: fehler }; }
  const gesehen = new Set(); // shared by both W21 lists: a ticker on both is reported as twice on the board
  // W21 draft: the same content checks run over the small-cap list (own ranks, own r40 order).
  // Any of the two new fields turns these checks on; a file with only one is refused (Codex review 14.12.2026,
  // new cycle, round 1, P2: gated on the head alone, small-cap rows without a head went unchecked).
  const splitFelder = ['smallcapSplit', 'rowsSmallcap'].filter(k => k in overview);
  const mitSplit = splitFelder.length > 0;
  if (mitSplit && splitFelder.length < 2) melde('[rule40] W21-Felder unvollstaendig: nur ' + splitFelder.join(', ') + ' vorhanden, smallcapSplit und rowsSmallcap gehoeren zusammen.');
  const klein = mitSplit && Array.isArray(overview.rowsSmallcap) ? overview.rowsSmallcap : [];
  // Empty only when both lists are empty: with W21 on, a result of small caps only leaves the main list rightly
  // empty (Codex review 13.12.2026, round 3). Without the split klein is [], so this is the old check.
  if (!rows.length && !klein.length) melde('[rule40] overview.rows ist leer.');
  // Codex review r2 of #215 (P2): off-board size fields must equal what the writer derives from marketCap and the
  // same-run bounds, so a missing or wrong label cannot pass the gate.
  const offBoardBounds = hauptIndex && Array.isArray(hauptIndex.branches)
    ? laufMcapBounds(hauptIndex, hauptIndex.branches.map((b) => readJsonOrNull(path.join(v1Dir, 'full', b + '.json'))).filter(Boolean)
      .map((b) => ({ generated_at: b.generated_at, mcapBounds: b.mcapBounds })))
    : null;
  const pruefeListe = (liste, Z) => {
  let letzterR40 = Infinity;
  liste.forEach((r, i) => {
    if (r.onBoard === false) {
      const mc = istZahl(r.marketCap) ? r.marketCap : null;
      if (r.mcapKlasse !== mcapKlasseOf(mc)) melde('[rule40] ' + Z + i + ' (' + r.ticker + '): mcapKlasse ' + JSON.stringify(r.mcapKlasse) + ' passt nicht zu marketCap ' + mc + '.');
      if (r.mcapBand !== mcapBandOf(mc, offBoardBounds)) melde('[rule40] ' + Z + i + ' (' + r.ticker + '): mcapBand ' + JSON.stringify(r.mcapBand) + ' passt nicht zu marketCap und den mcapBounds des Laufs.');
    }
    const expected = applyDupIssuerShadow({ ticker: r.ticker }, dupIssuerShadow).dupIssuer;
    if (!isDeepStrictEqual(r.dupIssuer, expected)) {
      melde('[rule40] ' + Z + i + ' (' + r.ticker + '): dupIssuer stimmt nicht mit der Handtabelle ueberein.');
    }
    for (const f of REQUIRED_OVERVIEW_ROW) {
      if (!(f in r)) melde('[rule40] ' + Z + i + ' (' + r.ticker + '): Pflichtfeld "' + f + '" fehlt.');
    }
    // 18.11.2026 guard: every shown margin went through the TTM switch (scripts/fcf-ttm-overlay.js apply).
    // A row with another source means the switch did not run and the replaced definition would be ranked.
    if (r.fcfMarginSource !== 'sec-ttm' && r.fcfMarginSource !== 'yahoo-fts-ttm') {
      melde('[rule40] ' + Z + i + ' (' + r.ticker + '): fcfMarginSource "' + r.fcfMarginSource + '" ist keine TTM-Quelle (SEC oder Yahoo-TTM).');
    } else if (!isCalendarDay(r.fcfMarginPeriodEnd)) {
      melde('[rule40] ' + Z + i + ' (' + r.ticker + '): fcfMarginPeriodEnd fehlt — die Marge haette keinen Zeitraum.');
    } else if (typeof overview.generated_at === 'string' && r.fcfMarginPeriodEnd > overview.generated_at.slice(0, 10)) {
      melde('[rule40] ' + Z + i + ' (' + r.ticker + '): fcfMarginPeriodEnd ' + r.fcfMarginPeriodEnd + ' liegt nach dem Datenstand.');
    }
    if (r.track !== 'profitable' && r.track !== 'unprofitable') {
      melde('[rule40] ' + Z + i + ' (' + r.ticker + '): track "' + r.track + '" ist kein erlaubter Wert.');
    }
    if ('newerPeriod' in r && !validNewerPeriod(r.newerPeriod)) melde('[rule40] ' + Z + i + ' (' + r.ticker + '): newerPeriod ausserhalb seines Vertrags (lib/stale-period.js).');
    if (gesehen.has(r.ticker)) melde('[rule40] Ticker ' + r.ticker + ' steht zweimal im Brett.');
    gesehen.add(r.ticker);
    if (r.rank !== i + 1) melde('[rule40] ' + Z + i + ' (' + r.ticker + '): rank ' + r.rank + ' statt ' + (i + 1) + '.');
    if (!istZahl(r.r40)) melde('[rule40] ' + Z + i + ' (' + r.ticker + '): r40 ist keine endliche Zahl.');
    else {
      if (r.r40 > letzterR40 + 1e-9) melde('[rule40] ' + Z + i + ' (' + r.ticker + '): r40 ' + r.r40 + ' > vorige Zeile ' + letzterR40 + ' — nicht nach r40 sortiert.');
      letzterR40 = r.r40;
      if (r.r40 < R40_MIN - 1e-9) melde('[rule40] ' + Z + i + ' (' + r.ticker + '): r40 ' + r.r40 + ' unter der Aufnahmeschwelle ' + R40_MIN + '.');
      // Die Arithmetik muss aufgehen, sonst ist "durchsichtig" ein leeres Wort.
      if (istZahl(r.revGrowthPctUsed) && istZahl(r.fcfMarginPct)) {
        const summe = round1(r.revGrowthPctUsed + r.fcfMarginPct);
        if (Math.abs(summe - r.r40) > 0.11) {
          melde('[rule40] ' + Z + i + ' (' + r.ticker + '): r40 ' + r.r40 + ' != revGrowthPctUsed '
            + r.revGrowthPctUsed + ' + fcfMarginPct ' + r.fcfMarginPct + ' (= ' + summe + ').');
        }
      } else melde('[rule40] ' + Z + i + ' (' + r.ticker + '): revGrowthPctUsed/fcfMarginPct fehlen — r40 waere nicht nachrechenbar.');
    }
    // Die EBITDA-Spalte ist eine Nebenspalte, aber sie behauptet dieselbe Arithmetik.
    // Ohne diese Zeile koennte ein Rechenfehler in ihr unbemerkt ausgeliefert werden.
    if (istZahl(r.r40Ebitda) && istZahl(r.revGrowthPctUsed) && istZahl(r.ebitdaMarginPct)) {
      const summeE = round1(r.revGrowthPctUsed + r.ebitdaMarginPct);
      if (Math.abs(summeE - r.r40Ebitda) > 0.11) {
        melde('[rule40] ' + Z + i + ' (' + r.ticker + '): r40Ebitda ' + r.r40Ebitda
          + ' != revGrowthPctUsed ' + r.revGrowthPctUsed + ' + ebitdaMarginPct '
          + r.ebitdaMarginPct + ' (= ' + summeE + ').');
      }
    }
    // S11 Stufe 4: a withheld EBITDA margin carries its German reason and no number beside it.
    if ('ebitdaMarginReason' in r && (typeof r.ebitdaMarginReason !== 'string' || !r.ebitdaMarginReason.trim()
        || r.ebitdaMarginPct !== null || r.r40Ebitda !== null)) {
      melde('[rule40] ' + Z + i + ' (' + r.ticker + '): ebitdaMarginReason ohne Text oder neben einer EBITDA-Zahl.');
    }
    if (r.r40Group !== 'software' && r.r40Group !== 'other') {
      melde('[rule40] ' + Z + i + ' (' + r.ticker + '): r40Group "' + r.r40Group + '" ist kein erlaubter Wert.');
    }
    // 01.10.2026: dieselbe Basis-Regel wie der Haupt-Export, dazu das Etikett: traegt das
    // Jahresbein die Zahl, nennt quartalsEnde dessen Geschaeftsjahresende (oder null), nie ein Quartal.
    checkRevGrowthBasis(r, '[rule40] ' + Z + i + ' (' + r.ticker + ')', fehler);
    checkKartenFelder(r, '[rule40] ' + Z + i + ' (' + r.ticker + ')', fehler); // card data contract 23.11.2026
    checkOverviewPeriods(r, '[rule40] ' + Z + i + ' (' + r.ticker + ')', fehler); // P267 additive OPTIONAL
    checkLampsUnjudged(r, '[rule40] ' + Z + i + ' (' + r.ticker + ')', fehler);   // additive OPTIONAL, never beside the lit lamp
    checkValueFlags(r, '[rule40] ' + Z + i + ' (' + r.ticker + ')', fehler);   // Tag 1401 additive OPTIONAL
    if ((r.revGrowthBasis === 'year' || r.revGrowthBasis === 'yearNewerRecord')
        && r.quartalsEnde !== (r.revGrowthPeriodEnd === null ? null : r.revGrowthPeriodEnd + 'T00:00:00.000Z')) {
      melde('[rule40] ' + Z + i + ' (' + r.ticker + '): quartalsEnde ' + r.quartalsEnde + ' nennt nicht den Zeitraum des Jahresbeins ('
        + r.revGrowthPeriodEnd + ').');
    }
  });
  };
  pruefeListe(rows, 'Zeile ');
  pruefeListe(klein, 'Small-Cap-Zeile ');
  // S11 Stufe 4: cap on rows whose EBITDA margin is withheld (EBITDA_GRUND_MAX_ANTEIL, measured 2.1 % on 21.11.2026).
  const beide = rows.concat(klein);
  const ohneEbitda = beide.filter(r => r && 'ebitdaMarginReason' in r).length;
  if (ohneEbitda > Math.ceil(EBITDA_GRUND_MAX_ANTEIL * beide.length)) {
    melde('[rule40] ' + ohneEbitda + ' von ' + beide.length + ' Zeilen tragen ebitdaMarginReason, erlaubt sind hoechstens '
      + Math.ceil(EBITDA_GRUND_MAX_ANTEIL * beide.length) + ' (' + (100 * EBITDA_GRUND_MAX_ANTEIL) + ' %): eher sind Yahoos Quartalszahlen gestoert als so viele Margen falsch.');
  }

  if (mitSplit) { // W21 draft: no small cap on the main list, only small caps beside it
    const kopf = overview.smallcapSplit && typeof overview.smallcapSplit === 'object' ? overview.smallcapSplit : {};
    if (!Array.isArray(overview.rowsSmallcap)) melde('[rule40] rowsSmallcap ist kein Array.');
    rows.forEach((r, i) => { if (istSmallcap(klasseR40(r))) melde('[rule40] Zeile ' + i + ' (' + r.ticker + '): Small Cap auf der Hauptliste.'); });
    klein.forEach((r, i) => { if (!istSmallcap(klasseR40(r))) melde('[rule40] Small-Cap-Zeile ' + i + ' (' + r.ticker + '): keine Small Cap.'); });
    // Totals count the candidates before the pots: a list longer than its total was not cut from it.
    for (const [liste, feld] of [[rows, 'rowsTotal'], [klein, 'rowsSmallcapTotal']]) {
      if (!Number.isInteger(kopf[feld]) || kopf[feld] < liste.length) melde('[rule40] smallcapSplit.' + feld + ' ' + kopf[feld] + ' passt nicht zu ' + liste.length + ' gelieferten Zeilen.');
    }
    // Activation point 10: each list must have exactly the length the writer recorded.
    const erw = kopf.rowsExpected && typeof kopf.rowsExpected === 'object' ? kopf.rowsExpected : {};
    for (const [liste, feld] of [[rows, 'rows'], [klein, 'rowsSmallcap']]) {
      if (!Number.isInteger(erw[feld]) || erw[feld] !== liste.length) melde('[rule40] smallcapSplit.rowsExpected.' + feld + ' ' + JSON.stringify(erw[feld]) + ' passt nicht zu ' + liste.length + ' gelieferten Zeilen.');
    }
  }

  fehler.push(...provenanceErrors(path.dirname(outDir), ['rule40/overview.json'], opts.requireProvenance));
  warnePrice12mStand(); // card contract: report-only, the rule40 rows count into the same price12m/ath date check
  return { ok: fehler.length === 0, errors: fehler, rows: rows.length };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function main(argv) {
  const v1Dir = process.env.RULE40_V1_DIR || DEFAULT_V1_DIR;
  const snapshotsDir = process.env.RULE40_SNAPSHOTS_DIR || DEFAULT_SNAPSHOTS_DIR;
  const outDir = process.env.RULE40_OUT_DIR || path.join(v1Dir, BOARD_ID);
  const opts = { v1Dir, snapshotsDir, outDir, valueOpenItemsFile: DEFAULT_VALUE_OPEN_ITEMS_FILE, requireProvenance: true };

  if (argv.includes('--check')) {
    const res = check(opts);
    if (res.ok) {
      console.log('[rule40] --check ok (' + res.rows + ' Zeilen).');
      return 0;
    }
    for (const e of res.errors) console.error('::error::' + e);
    // Ein Brett, das sein eigenes Tor nicht besteht, darf nicht als gueltiges Brett
    // veroeffentlicht werden — auch dann nicht, wenn der CI-Schritt fail-soft laeuft
    // (`|| true`). Der Marker macht aus "durchgewunken" ein sichtbares "ausgefallen".
    if (!res.failedMarker) {
      try {
        schreibeFehlmarker(outDir, 'check failed: ' + res.errors.join(' | '));
        console.error('::warning::[rule40] ' + FAILED_NAME + ' geschrieben — das Brett faellt sichtbar aus, statt fehlerhaft ausgeliefert zu werden.');
      } catch (e) {
        console.error('::error::[rule40] konnte nach dem gescheiterten --check keinen Fehl-Marker schreiben: ' + (e && e.message ? e.message : e));
      }
    }
    return 1;
  }

  try {
    const res = build(opts);
    console.log('[rule40] ' + res.rows + ' Zeilen aus ' + res.kandidaten + ' Kandidaten ('
      + res.gelesen + ' gelesen) -> ' + res.outDir);
    console.log('[rule40] Winsor-Schranken Wachstum: ' + JSON.stringify(res.bounds));
    console.log('[rule40] abgewiesen: ' + JSON.stringify(res.abgewiesen));
    return 0;
  } catch (e) {
    console.error('::error::[rule40] Build gescheitert: ' + (e && e.message ? e.message : e));
    try {
      schreibeFehlmarker(outDir, (e && e.message) || e);
      console.error('::warning::[rule40] ' + FAILED_NAME + ' geschrieben — findash zeigt das Brett als ausgefallen statt den Stand von gestern.');
    } catch (e2) {
      console.error('::error::[rule40] konnte nicht einmal den Fehl-Marker schreiben: ' + (e2 && e2.message ? e2.message : e2));
    }
    return 1;
  }
}

if (require.main === module) {
  // Codex R22 (04.11.2026): the data day first, before any snapshot is read and outside every catch.
  if (!process.argv.includes('--check')) require('../lib/annual-pairs.js').requireDataDay();
  process.exitCode = main(process.argv.slice(2));
}

module.exports = {
  SCHEMA, BOARD_ID, BOARD_STATUS, FAILED_NAME, SOFTWARE_INDUSTRIES,
  R40_MIN, TOP_N, TOP_N_LARGE, DISPLAY_LARGE_MCAP_USD, MIN_BASE_QUARTER_SHARE, MIN_BASE_YEAR_SHARE, MAX_FISCAL_AGE_DAYS, MAX_FCF_MARGIN_PCT,
  MIN_WINSOR_SAMPLE, SEKTOR_AUSSCHLUSS,
  REQUIRED_OVERVIEW_ROW, PASSTHROUGH_FIELDS,
  klasseR40, // W21 draft seam (tests/w21-smallcap-split.test.js)
  basisQuartal, basisJahr, einheitenVerdacht, ebitdaMargePct, ebitdaUnterBetriebsergebnis, ebitdaGrund, EBITDA_GRUND, EBITDA_GRUND_MAX_ANTEIL, r40GruppeVon, datenSuspekt, mcapBelegt,
  neuestesQuartalsEnde, fcfMargeVertrauenswuerdig, r40SchattenTor, r40SchattenZeile,
  sammleKandidaten, baueZeilen, buildOverview, buildIndex,
  schreibeBrett, schreibeFehlmarker, pruefeZielordner, applyDupIssuerShadowRows, build, check, main,
};
