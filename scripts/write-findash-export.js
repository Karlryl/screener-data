#!/usr/bin/env node
'use strict';
/**
 * findash-export v1 writer (task 1.1).
 *
 *   node scripts/write-findash-export.js           # build the export
 *   node scripts/write-findash-export.js --check    # validate an already-built export, exit 1 on breach
 *   node scripts/write-findash-export.js --selftest  # runnable self-check (assert-based)
 *
 * READS  (read-only inputs, never a write target):
 *   outputs/hypergrowth/<branch>.json  (13 boards, {profitable[],unprofitable[]})
 *   outputs/hypergrowth/full/<branch>.json  (19.08.: dieselben 13 Boards UNGEKAPPT)
 *   outputs/hypergrowth/overview.json  (flat cross-branch top-200)
 *   outputs/hypergrowth/survival.json  (flat pre-revenue, runway-desc)
 *   outputs/hypergrowth/index.json     (meta: counts/branches/excluded)
 *   outputs/coverage-status.json       (degradation banner marker, optional)
 * NEVER touches picks-history/ or earnings-calendar.json (Retention Grundgesetz 7a).
 *
 * WRITES (atomic tmp+rename, assertFinite -> fail-loud on NaN/Inf, never silent-null):
 *   outputs/findash-export/v1/<branch>.json
 *   outputs/findash-export/v1/full/<branch>.json  (19.08.: die VOLLE Kohorte, on-demand)
 *   outputs/findash-export/v1/overview.json
 *   outputs/findash-export/v1/survival.json
 *   outputs/findash-export/v1/index.json
 *   outputs/findash-export/v1/quality/<id>.json  (3.2: QC-Board, DIAGNOSTIC — additive subdir)
 *   outputs/findash-export/v1/quality/overview.json
 *   outputs/findash-export/v1/quality/index.json
 * The quality/ subdir mirrors outputs/quality/ (produced by run-screener runQualityPass).
 * Optional-when-absent: an old local run without outputs/quality/ writes NO quality files
 * (loud warning, no crash); but once quality/index.json exists it is fully --check-validated.
 *
 * Contract: docs/findash-export-v1.md. Every file carries schema:'findash-export/v1'.
 * A v2 bump is the ONLY sanctioned way to rename/remove/retype a field.
 *
 * THE GATE IS THE PRODUCT: --check is Karl's only alarm channel (red X). It MUST catch
 * a missing field, a wrong type, or a bad enum on ANY Pflicht field of ANY of the 15
 * files. Every validate*Row() below checks BOTH presence AND type/enum for every field
 * the schema-doc marks Pflicht. Proven against real outputs/hypergrowth: 22 tamper
 * variants (incl. 4 simultaneous breaches on energy.json) all exit 1.
 */
const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('../lib/atomic-write.js');
const { reportCycleRampDeadline } = require('./cycle-ramp-deadline.js');
const { overviewGrowthHold } = require('../lib/overview-known-cases.js');
const { captureSnapshot, writeProvenance, provenanceErrors, writeProvenanceFailure } = require('../lib/export-provenance.js');
const { boardStatus: boardStatusOf } = require('../src/scoring/board-status.js'); // 2.1: core|diagnostic per board
const { TIERS } = require('../src/scoring/profit-tier.js'); // 1.2: profitTier-Enum
const { mcapKlasseOf } = require('../src/scoring/score.js'); // validateGeo: the size class must follow marketCap
const { smallcapSplitOn, istSmallcap, teileNachGroesse, splitKopf, overviewBinding } = require('../lib/smallcap-split.js'); // W21 draft, off by default
// P89 SHADOW (master decision on review finding 2): the class table is validated strictly
// (lib throws, the PR check tests this exact file), but a shadow table must never abort the
// live daily export. On a load/validation error every row gets rankGrundShadow = null and the
// run log carries ONE loud warning naming the error. write-rule40-export.js reuses this lookup.
let rankGrundShadowFor;
try {
  ({ rankGrundShadowFor } = require('../lib/non-operating-classes.js'));
} catch (err) {
  rankGrundShadowFor = () => null;
  console.warn('::warning::[non-operating-shadow] Klassentabelle ungueltig, rankGrundShadow = null fuer alle Zeilen: ' + err.message);
}

const ROOT = path.join(__dirname, '..');
const HG_DIR = path.join(ROOT, 'outputs', 'hypergrowth');
const QUALITY_DIR = path.join(ROOT, 'outputs', 'quality'); // 3.2: QC-Board source (runQualityPass)
const SMALLCAP_DIR = path.join(ROOT, 'outputs', 'smallcap'); // 5.2: Small-Cap-Board source (runSmallcapPass)
const COVERAGE = path.join(ROOT, 'outputs', 'coverage-status.json');
// Court-Auflage 27.07.2026 (Antrag 1 DENIED, rettende Auflage): Die Groessenklasse allein
// ('mega') ist eine Aussage ueber die LISTE, nicht ueber die Firma — sie sagt nur 'oberstes
// Fuenftel dieses Universums'. Das Gericht hat den Umbau der Klassifikation und den
// Board-Umzug abgelehnt, aber genau EINE Massnahme freigegeben: die absoluten Grenzen
// mitliefern, damit die Klasse lesbar wird ('Mega (ab 27,8 Mrd.)'). Voller Informationswert,
// kein neuer Zustand, kein neuer Widerspruch. Quelle sind die data-learned Quintil-Grenzen
// aus outputs/calibration.json (score.js mcapBounds) — es wird NICHTS neu gerechnet.
const CALIBRATION_FILE = path.join(ROOT, 'outputs', 'calibration.json');
// [p20, p40, p60, p80] in USD | null, wenn die Datei fehlt oder das Feld unbrauchbar ist.
// Fehlt sie, entfaellt die Spanne in der Anzeige — kein Abbruch, keine geratenen Grenzen.
function readMcapBounds() {
  try {
    const c = JSON.parse(fs.readFileSync(CALIBRATION_FILE, 'utf8'));
    const b = c && c.mcapBounds;
    if (!Array.isArray(b) || b.length !== 4 || !b.every((x) => Number.isFinite(x) && x > 0)) return null;
    // Monoton steigend — sonst waere die Zuordnung Klasse->Spanne sinnlos.
    for (let i = 1; i < b.length; i++) if (!(b[i] > b[i - 1])) return null;
    return b;
  } catch (_) { return null; }
}
// ---- P87 (06.10.2026): FCF-Schatten aus der Jahres-Kapitalflussrechnung, NUR additiv ----
// Ratsentscheid Frage 1, Option C, Formel-Weg Schritt 1: jede HyperGrowth-Zeile (Branchen-
// boards, Vollboards, Uebersicht) traegt zusaetzlich das Objekt fcfShadow. Es aendert KEINE
// vorhandene Zahl; findash verwirft unbekannte Schluessel (data-layer/screener.js), die Anzeige
// sieht den Schatten also nicht. Quality und Small-Cap bleiben ohne Schatten (Quality hat keine
// Rule-of-X-Achse, Small-Cap rechnet aus snapshots-smallcap/). Werte sind Geschaeftsjahreswerte,
// nie TTM. Vertrag: docs/findash-export-v1.md, Abschnitt fcfShadow.
const { boardSchatten, ladeBehoerdenJahre } = require('../lib/fcf-stmt-shadow.js');
const { annualPairsShadow, dataDay, sealedEraSnapshot, withoutPeriodGate } = require('../lib/annual-pairs.js');
const FORMEL_ALPHA = new Map(Object.values(require('../src/scoring/formulas')).map((f) => [f.id, f.alpha]));
// W8 EX-01 (28.10.2026): whether a board's formula splits its cohort into a profitable and an unprofitable
// track. Read from the formula definition, the same splitMetric switch as src/scoring/score.js trackOf():
// only 'FCF', 'OpInc' and 'NetIncome' split; 'none' (or absent) puts every row on the profitable track.
// Never inferred from row counts: an empty unprofitable track of a split board stays a split board.
const SPLIT_METRICS = Object.freeze(['FCF', 'OpInc', 'NetIncome']);
/** @param {string[]} ids Board ids as keyed in boardStatus. @param {object} registry Formula registry by id.
 * @returns {object} {[id]: boolean}, or null for an id without a formula (never guessed). */
function profitSplitMap(ids, registry) {
  return Object.fromEntries((ids || []).map((id) => [id, Object.hasOwn(registry, id) ? SPLIT_METRICS.includes(registry[id].splitMetric) : null]));
}
let _wachstumsSchranken;
let _annualPairsBounds = null;
let _annualPairsBoundsWarned = false;
function wachstumsSchranken() {
  if (_wachstumsSchranken !== undefined) return _wachstumsSchranken;
  try {
    const c = JSON.parse(fs.readFileSync(CALIBRATION_FILE, 'utf8'));
    _wachstumsSchranken = Array.isArray(c && c.growthBounds) ? c.growthBounds : null;
    const qoq = c && c.winsorBounds && c.winsorBounds.qoq;
    _annualPairsBounds = Array.isArray(qoq) && qoq.length === 2 && qoq.every(Number.isFinite) && qoq[0] <= qoq[1] ? qoq : null;
  } catch (_) { _wachstumsSchranken = null; }
  return _wachstumsSchranken;
}
/**
 * Computes the annual-pair shadow from a prepared snapshot and the existing calibration source.
 * @param {object|null} snapshot Already prepared snapshot; no second file read or overlay.
 * @param {string} [missingCode] Missing/unreadable snapshot reason.
 * @returns {object} Additive shadow with acceleration clamped as in score.rawAxisValue.
 */
function annualPairsShadowForSnapshot(snapshot, missingCode) {
  if (snapshot) {
    wachstumsSchranken();
    if (_annualPairsBounds === null && !_annualPairsBoundsWarned) {
      _annualPairsBoundsWarned = true;
      console.warn('::warning::[annual-pairs-shadow] Keine Beschleunigungsgrenzen in outputs/calibration.json vorhanden, die Schattenrechnung bleibt ungeklemmt.');
    }
  }
  return annualPairsShadow(snapshot, _annualPairsBounds, missingCode || 'no-snapshot');
}
// Comparison of PR #72 until 04.12.2026 (Karl's rule, at most four weeks): the shown growth and the three score axes the gate
// reaches (gross profit, acceleration, capital efficiency), recomputed from the same snapshot with the period gate off; no score.
// The hand-table holds of #72 stay on. Capital efficiency is computed without the SEC and regional annual series the score
// attaches (run-screener mergeSecIntoUniverse), so it differs from the score for those firms (147 on 31.10.2026). Remove with the comparison.
// Codex R31 (05.11.2026): the end is bound to the data day, RUN_DATE_UTC (else the UTC clock day): from 04.12.2026 no row carries it.
// The end date lives with every other comparison end in lib/comparison-ends.js (arm periodGate).
const { comparisonShown } = require('../lib/comparison-ends.js');
/** @param {string} [day] Data day YYYY-MM-DD. @returns {boolean} true while the comparison is shown. */
function periodGateShadowShown(day) { return comparisonShown('periodGate', day); }
function periodGateShadowForSnapshot(snapshot) {
  if (!snapshot) return null;
  wachstumsSchranken();
  const axes = require('../src/scoring/axes.js');
  return withoutPeriodGate(() => {
    const leg = revGrowthLeg(snapshot);
    return { growth: leg.pct ?? null, basis: leg.basis ?? null, periodEnd: leg.periodEnd ?? null, priorPeriodEnd: leg.priorPeriodEnd ?? null,
      gpAxis: axes.gpGrowth(snapshot), accelerationAxis: axes.revAcceleration(snapshot, _annualPairsBounds), capitalEfficiencyAxis: axes.capitalEfficiency(snapshot) };
  });
}
// Basis label of the revenue acceleration axis (07.11.2026, display only): which branch revAcceleration() took on this
// snapshot and how many usable year-ago quarter comparisons it found. The quarterly basis needs at least two, and the newest
// must not be stale; otherwise the annual series (or the sourced newer year) carries the axis, or there is none.
const REV_ACCELERATION_BASES = Object.freeze(['quarter', 'year', 'sourcedYear', 'none']);
function revAccelerationBasisForSnapshot(snapshot) {
  if (!snapshot) return null;
  let basis = null, quarterComparisons = 0, newestQuarterStale = false;
  const value = require('../src/scoring/axes.js').revAcceleration(snapshot, undefined, (b, n, stale) => {
    basis = b;
    if (n !== undefined) { quarterComparisons = n; newestQuarterStale = stale; }
  });
  const label = value === null ? 'none' : REV_ACCELERATION_BASES.includes(basis) ? basis : null;
  return label === null ? null : { basis: label, quarterComparisons, newestQuarterStale };
}
let _behoerde;
let _schrankenGewarnt = false;
// Alle vorkommenden Wachstumsgewichte; der Schatten wird beim EINEN Snapshot-Lesevorgang je Ticker
// (snapAbleitungenFuer) fuer jedes Gewicht gerechnet. Ein zweites Lesen wuerde die Handtabellen-
// Zaehler im Lauf-Protokoll doppelt zaehlen (lib/yahoo-q4-known-cases.js runtimeCounters).
const SCHATTEN_ALPHAS = Array.from(new Set(FORMEL_ALPHA.values()));
function fcfSchattenJeAlpha(snap, ticker) {
  if (_behoerde === undefined) _behoerde = ladeBehoerdenJahre();
  const schranken = wachstumsSchranken();
  if (schranken === null && !_schrankenGewarnt) {
    _schrankenGewarnt = true;
    console.warn('::warning::[fcf-shadow] keine growthBounds in outputs/calibration.json — ruleOfXHeute/ruleOfXShadow ungeklemmt, nicht gleich dem gescorten Wert');
  }
  const m = new Map();
  for (const a of SCHATTEN_ALPHAS.concat([null])) m.set(a, boardSchatten(snap, a, schranken, _behoerde.get(ticker)));
  return m;
}
const LEERER_SCHATTEN = (grund) => ({ fcfMarginStmtFY: null, grund, gjEnde: null, ruleOfXHeute: null, ruleOfXShadow: null,
  schattenFcfAktiv: false, behoerdeFcfMarginFY: null, behoerdeGeschaeftsjahr: null, behoerdeQuelle: null, behoerdeAbstandPp: null });
function fcfSchattenFuer(ticker, formulaId) {
  const abl = snapAbleitungenFuer(ticker);
  if (!abl.fcfSchatten) return LEERER_SCHATTEN(abl.snapFehler || 'no-snapshot');
  const alpha = FORMEL_ALPHA.has(formulaId) ? FORMEL_ALPHA.get(formulaId) : null;
  return abl.fcfSchatten.get(alpha);
}
function mitFcfSchatten(formulaId) {
  return (row) => newerPeriodLast(g31Last(Object.assign(row, { fcfShadow: fcfSchattenFuer(row.ticker, formulaId || row.formulaId) })));
}

// Period gate round 2 (30.10.2026): a pair with no end at all empties revenue growth. The score axes excuse it only on the 25
// sealed golden fixtures with unchanged statements (lib/annual-pairs.js), so a fixture on a live board means a store restored
// with exactly those statements; this watcher says so,
// whichever axis it reaches. ponytail: exported rows only, a small-cap firm outside the export stays unseen.
const _undatedAxisTickers = new Set();
/** Warning line of the watcher. @param {Iterable<string>} tickers Tickers counted. @returns {string|null} ::warning:: line, or null when none. */
function undatedAxisWarning(tickers) {
  const list = [...tickers].sort();
  if (!list.length) return null;
  return `::warning::[period-gate-undated] ${list.length} Zeilen: versiegelter Prueffall auf einem Board, seine Score-Achsen duerfen ein Paar ohne Periodenende zaehlen: ${list.slice(0, 20).join(', ')}`;
}
/** P286: without a data day the age rule is off; a run on Actions says so instead of staying silent. @returns {string|null} ::warning:: line, or null when none. */
function ageRuleOffWarning() {
  return process.env.GITHUB_ACTIONS && !dataDay() ? '::warning::[age-rule-off] Export ohne RUN_DATE_UTC: Die Altersregel fuer veraltete Reihen gilt in diesem Lauf nicht.' : null;
}
// Small-cap rows carry no annualPairsShadow, so their count reads the snapshot's derivation; no row field is added.
function zaehleUndatiertSmallcap(row) {
  if (snapAbleitungenFuer(row.ticker, smallcapGrowthSource()).sealedFixture) _undatedAxisTickers.add(row.ticker);
  return row;
}

function mitAnnualPairsSchatten(row) {
  const abl = snapAbleitungenFuer(row.ticker);
  const annualPairsShadow = abl.annualPairsShadow;
  const shadow = periodGateShadowShown() ? { periodGateShadow: abl.periodGateShadow } : {}; // R31: gone from 04.12.2026
  if (abl.sealedFixture) _undatedAxisTickers.add(row.ticker);
  return Object.assign(row, { annualPairsShadow }, shadow);
}

const OUT_DIR = path.join(ROOT, 'outputs', 'findash-export', 'v1');
const QOUT_DIR = path.join(OUT_DIR, 'quality'); // 3.2: QC-Board export subdir
const SCOUT_DIR = path.join(OUT_DIR, 'smallcap'); // 5.2: Small-Cap-Board export subdir
// ---- Vollboards (19.08.2026) ----------------------------------------------------------
// BEFUND: run-screener.js ruft produceRankings(results, {topN: topN || 100}) und die CI ruft
// ohne --topN. Von 8.908 bewerteten Firmen erreichten damit 1.940 die Oberflaeche — 6.968
// waren weder abrufbar noch erwaehnt. Das bricht die Direktive "nichts verschwindet":
// Rang 101 existierte fuer Karl schlicht nicht.
// Die vollen Kohorten liegen seit 2.3-A8 in outputs/hypergrowth/full/, wurden aber nie
// publiziert (der gh-pages-Deploy kopiert hypergrowth flach: `cp ../outputs/hypergrowth/*.json`).
// WEG: derselbe Schreiber, dieselben Mapper, dieselbe Rangvergabe -> v1/full/<branch>.json,
// von findash on demand nachgeladen. KEIN --topN-Flag (jedes N unter dem Kohortenmaximum
// verletzt die Direktive weiter und flutete den Newcomer-Log), KEIN zweites Format (dem
// rohen hypergrowth/full/ fehlen rank/rankGrund, ath, Waehrungsbeleg, Namens-Normalisierung
// und die Schema-Huelle), KEINE zweite Detailtiefe im Erstload (+1,3 MB in JEDEM Aufruf).
const HG_FULL_DIR = path.join(HG_DIR, 'full');
const FULL_OUT_DIR = path.join(OUT_DIR, 'full');

const SCHEMA = 'findash-export/v1';
// T194: the fast HG board is a top-100 view per track. Keep that delivery limit
// explicit in the payload and cross-check it against index.json's full-cohort counts.
const BOARD_TRACK_CAP = 100;
const COHORT_TRACKS = Object.freeze(['profitable', 'unprofitable']);
const BRANCHES = [
  'consumer-discretionary', 'consumer-staples', 'energy', 'financials',
  'health-care', 'industrials', 'it-services', 'materials', 'real-estate',
  'semiconductors', 'software-comm-services', 'tech-hardware', 'utilities',
];
// The exact descriptive fields the engine writes on every board+overview+survival row.
// Task 1.2: profitTier (4-Stufen-Enum) + ipoYear (durchgereicht) sind seit 1.2 real (vorher RESERVIERT).
// Task 2.13 #23: coverageAxes ("n/m" present-Achsen) + coverageWeight (C4-Gewicht) — additiv OPTIONAL,
// ausweisen statt verrechnen (score-inert); nicht in den Pflicht-Feld-Check (Auflage B1).
// Task 2.10: cohortN (Kohortengroesse je Zeile) + cohortFallback (Eltern-Kohorten-Basis aktiv) — PFLICHT
// (Tamper -> exit 1), anders als die optionalen coverage-Felder. Auf routed Board/Overview-Zeilen finite
// Zahl bzw. boolean; auf pre-revenue survival-Zeilen null (nie gescort).
// Task 2.11 Stufe A: scoreBase + scoreShrunk (number|null) + factors ({burn,growth,cycle}|null) — additiv OPTIONAL
// (Score-Transparenz, wie coverageAxes NICHT im --check, damit legitime Abwesenheit/alte Consumer nicht brechen).
// Since 24.10. --check validates PRESENT values (scale and product, checkScoreBreakdown); absence stays legal.
// F-5 (Karl 26.07.): revGrowthYoYPct = Umsatzwachstum als ANZEIGE-Spalte in findash.
// Reine Anzeige, kein Score-Input. Quelle ist derselbe selbst gerechnete Wert, den auch die
// Achse revGrowthLevel sieht (score.js) — NICHT Yahoos metrics.revenueGrowthYoY, das wegen
// belegter Defekte am 14.07. aus der Achse entfernt wurde. Additiv OPTIONAL wie die
// coverage-Felder: alte Consumer und legitime Abwesenheit brechen nicht.
// K-3 (Karl 27.07., Sichtabnahme): mcapKlasse = ABSOLUTE Groessenklasse (micro/small/mid/
// large/mega) nach Marktstandard. Neben dem bestehenden mcapBand, das aus dem Universum
// GELERNT wird und deshalb mit ihm wandert — am 27.07. fielen CRDO (39,8 Mrd.) und NVIDIA
// (5.010 Mrd.) in dieselbe gelernte Klasse. findash filtert nach mcapKlasse, die Kohorten
// und das Scoring nutzen weiter mcapBand. Additiv OPTIONAL wie die coverage-Felder.
// F-2 Stufe 1 (Karl-Mandat, 03.08.): einmalertragPrognose = Prognose-Zustand zur Lampe
// 'einmalertrag' (string|null), erzeugt in src/scoring/lamps.js einmalertragPrognose().
// Additiv OPTIONAL wie revGrowthYoYPct. NUR Zeilen, die die Lampe tragen, duerfen einen
// Zustand fuehren — das prueft checkEinmalertragPrognose in BEIDE Richtungen.
// Urteil 16.08. (Sichtbarkeits-Stufe): einmalertragBewertbarkeit = 'zuWenigQuartale' |
// 'ungleicheKadenz' | null. null heisst "die Lampe konnte urteilen" (an ODER sauber); ein
// Grund heisst "nicht bewertbar" — der dritte Zustand, der bisher als stummes null ankam und
// von "sauber" ununterscheidbar war. Additiv OPTIONAL wie einmalertragPrognose. NUR Zeilen
// OHNE die Lampe duerfen einen Grund fuehren (traegt die Zeile die Lampe, WAR sie bewertbar)
// — checkEinmalertragBewertbarkeit prueft Wertemenge und diese Richtung.
// 03.08.: shareDilution = {ratePct, pctl} | null — der BETRAG zur Lampe 'shareCountDilution'
// (Jahres-Verwaesserungsrate in Prozent + Kohorten-Perzentil), erzeugt in
// src/scoring/run-screener.js lampeBNachruesten(). Additiv OPTIONAL wie revGrowthYoYPct.
// Die Lampe sagte nur an/aus: ein Kohorten-Spitzenreiter mit +1 % Aktienzahl im Jahr sah aus
// wie einer mit +66 %. NUR Zeilen mit der Lampe duerfen einen Betrag fuehren — und sie
// MUESSEN einen fuehren; checkShareDilution prueft beide Richtungen.
// P22/P118: the files that carry provenance against provenance/hypergrowth.json.
const PROVENANCE_FILES = () => [...BRANCHES.map(id => id + '.json'), 'overview.json'];
const ROW_FIELDS = ['name', 'country', 'region', 'sector', 'marketCap', 'phase', 'mcapBand', 'mcapKlasse', 'ipoRecency', 'profitTier', 'ipoYear', 'coverageAxes', 'coverageWeight', 'cohortN', 'cohortFallback', 'scoreBase', 'scoreShrunk', 'factors', 'axisBreakdown', 'revGrowthYoYPct', 'profitStreak', 'einmalertragPrognose', 'einmalertragBewertbarkeit', 'shareDilution'];
// Task 4.5: profitStreak = {jahre, basis, tiefe, mindestens, letzterVerlust} | null.
// Additiv OPTIONAL wie revGrowthYoYPct. Belegte Laenge der ununterbrochenen Gewinnserie
// aus der SEC-Langhistorie — NEBEN profitTier, nicht statt dessen. Grund: profitTier sieht
// nur Yahoos ~4 Jahre, und in vier sauberen Jahren ist jede Firma 'langfristig profitabel'
// (gemessen 28.07.: 380 von 1.353 tragen das Etikett trotz Serienabriss binnen 8 Jahren,
// darunter American Airlines und Autodesk). REINE ANZEIGE, kein Score-Input.

// Task 2.2: ATH-Anzeige (Karl-A6-Lösung) — additiv OPTIONAL je Zeile: ath = {distancePct,
// athDate, monthsAgo} | null. Quelle = external-data/ath-state.json (committeter Vertrag,
// geseedet vom lokalen Max-Batch, täglich billig fortgeschrieben; Split-Wächter -> null).
// Reine ANZEIGE, nie Score-Input (Grundgesetz 1). --check validiert die FORM wenn present
// (nicht Pflicht — Abwesenheit ist legitim, Präzedenz coverageAxes/B1).
const { displayFor, athReasonFor, ATH_REASON_CODES } = require('./update-ath-state.js');
let _athEntries = null, _athStateLesbar = true;
function athEntryFor(ticker) {
  if (_athEntries === null) {
    // FINDASH_ATH_STATE: test seam like FINDASH_SNAPSHOTS_DIR, so fixture tests do not read the live state (23.11.2026).
    const st = readJSONOrNull(process.env.FINDASH_ATH_STATE || path.join(__dirname, '..', 'external-data', 'ath-state.json'));
    _athStateLesbar = !!(st && st.entries && typeof st.entries === 'object' && !Array.isArray(st.entries));
    if (!_athStateLesbar) console.log('::warning::[card] external-data/ath-state.json missing or unreadable: every row gets athReason "state-unreadable".');
    _athEntries = _athStateLesbar ? st.entries : {};
  }
  // Held until review: the entry counts as needing a reseed, so the value is empty with an existing reason code.
  const entry = _athEntries[ticker];
  return entry && storeHeld(ticker, 'ath') ? { ...entry, needsReseed: true } : entry;
}
function athFor(ticker) { return displayFor(athEntryFor(ticker)); }

// Card data contract (23.11.2026, findash S7 company card): per row, additive, display only, never a
// score input and read after ranking, so no rank or score can move. A null value comes with a reason
// CODE (G2), never a 0; the German wording lives in findash (codes keep the full boards small):
//   athReason            why ath is null (scripts/update-ath-state.js ATH_REASON_CODES, plus 'state-unreadable')
//   price12m / price12mReason   12-month change of the close from the 400-day store (lib/price12m.js).
//                        In the daily run FINDASH_PRICES_DIR points at the store of the tip of main (the
//                        checkout is the trigger commit, one pull older), so price12m ends on ath.lastDate.
//   fcfMarginPct / fcfMarginSource / fcfMarginPeriodEnd / fcfMarginReason   the FCF margin with its
//                        twelve months and source on every board, through the rule40 data gates
//                        (lib/fcf-ttm.js fcfMargeVertrauenswuerdig, MAX_FCF_MARGIN_PCT); FCF_REASON_CODES.
const priceStore = require('../lib/price-history-store.js');
const { price12mFor, SOURCE: PRICE12M_SOURCE, START_GAP_DAYS: PRICE12M_GAP_DAYS } = require('../lib/price12m.js');
const { MAX_FCF_MARGIN_PCT, SUPPRESS_ABS_PCT, fcfMargeVertrauenswuerdig, isCalendarDay } = require('../lib/fcf-ttm.js');
const PRICES_DIR = process.env.FINDASH_PRICES_DIR || path.join(__dirname, '..', 'prices');
const FCF_REASON_CODES = Object.freeze(['no-snapshot', 'suppressed', 'stale', 'implausible', 'none', 'untrusted', 'over-revenue', 'unknown-source', 'no-period']);

// The store is read one shard at a time (32 shards) and each shard is reduced to the finished results at
// once: peak memory is one shard, not all 36,000 series (the whole store per load ran tests out of heap),
// and a module loaded again and again in tests reads only the shards of its own tickers.
let _kursStore; // undefined = not checked yet; {fehler:true} or {ok:true}
const _kursErgebnis = new Map(); // shard -> Map(ticker -> result) | null (shard unreadable)
function kursStoreStatus() {
  if (_kursStore !== undefined) return _kursStore;
  let meta = null, grund = null;
  try { meta = priceStore.loadMeta(PRICES_DIR); } catch (e) { grund = 'unreadable _meta.json (' + e.message + ')'; }
  if (!grund && meta == null) grund = 'no stamped store';
  if (!grund && !(meta.tickerCount > 0)) grund = 'stamped store with 0 tickers';
  // BH-139 rule of loadAll: once stamped, every shard file exists; a missing one is a partial checkout.
  if (!grund) {
    for (let n = 0; n < priceStore.SHARD_COUNT; n++) {
      if (!fs.existsSync(priceStore.shardPath(PRICES_DIR, n))) { grund = 'shard ' + n + ' missing (partial checkout)'; break; }
    }
  }
  if (grund) console.log('::warning::[card] price store ' + PRICES_DIR + ': ' + grund + ' — price12m is null with "store-unreadable" on every row.');
  _kursStore = grund ? { fehler: true } : { ok: true };
  return _kursStore;
}
function price12mAusStore(ticker) {
  // Held until review: the series has a known break the jump guard does not see, so the value is empty with the guard's own code.
  if (storeHeld(ticker, 'price12m')) return { price12m: null, price12mReason: 'jump' };
  if (kursStoreStatus().fehler) return { price12m: null, price12mReason: 'store-unreadable' };
  const n = priceStore.shardOf(ticker);
  if (!_kursErgebnis.has(n)) {
    let shard = null;
    try { shard = priceStore.loadShard(PRICES_DIR, n); }
    catch (e) { console.log('::warning::[card] price store shard ' + n + ' unreadable (' + e.message + ') — its tickers get "store-unreadable".'); }
    const tag = dataDay();
    _kursErgebnis.set(n, shard ? new Map(Object.entries(shard).map(([t, reihe]) => [t, price12mFor(reihe, tag)])) : null);
  }
  const m = _kursErgebnis.get(n);
  if (m === null) return { price12m: null, price12mReason: 'store-unreadable' };
  return m.get(ticker) || { price12m: null, price12mReason: 'no-series' };
}
/**
 * ATH, its reason and the 12-month change of one ticker (also used by the rule40 board, which keeps
 * its own FCF margin). @param {string} ticker Row ticker.
 * @returns {{ath:(object|null), athReason:(string|null), price12m:(object|null), price12mReason:(string|null)}}
 */
function athUndKurs(ticker) {
  const entry = athEntryFor(ticker);
  const ath = displayFor(entry);
  const { price12m, price12mReason } = price12mAusStore(ticker);
  // Compact on the wire (the full boards sit near findash's read limit): a reason key only next to a
  // null value, never "reason": null. Absent = null for every reader (contract: additive OPTIONAL).
  return { ath, ...(ath === null ? { athReason: _athStateLesbar ? athReasonFor(entry) : 'state-unreadable' } : {}),
    price12m, ...(price12m === null ? { price12mReason } : {}) };
}
/** Card fields of one board row (see above). @param {string} ticker Row ticker. @param {string} [snapshotStore] 'smallcap' or main. */
function kartenFelder(ticker, snapshotStore) {
  const { ath: _ath, ...rest } = athUndKurs(ticker); // row.ath is already set by athFor (same entry)
  const abl = snapAbleitungenFuer(ticker, snapshotStore === 'smallcap' ? 'smallcap' : 'main');
  return { ...rest, ...(abl.fcfAnzeige || fcfAnzeigeAus(null)) };
}

/** 28.12.2026: is the FCF margin withheld by the hand table (002939.SZ)? @param {object|null} snap Prepared snapshot. @returns {boolean} */
function fcfMarginHeld(snap) { return Boolean(snap?.metrics?.fcfMarginTTM?.financialMissing); }

/**
 * The FCF margin of one snapshot for the card with source and period, or (no margin keys) its reason code.
 * @param {object|null} snap Snapshot after the FCF overlay (scripts/fcf-ttm-overlay.js), null when none.
 * @returns {{fcfMarginPct:number, fcfMarginSource:string, fcfMarginPeriodEnd:string}|{fcfMarginReason:string}}
 */
function fcfAnzeigeAus(snap) {
  // Compact like athUndKurs: without a margin only the reason, with a margin no reason key.
  const leer = (code) => ({ fcfMarginReason: code });
  if (!snap) return leer('no-snapshot');
  const meta = snap.meta || {};
  if (meta.fcfMarginTTMSuppressed) return leer('suppressed');
  if (fcfMarginHeld(snap)) return leer('implausible'); // the sentence is in financialDataReasons
  const v = metricVal(snap, 'fcfMarginTTM');
  if (!Number.isFinite(v)) {
    const code = typeof meta.fcfMarginTTMReason === 'string' ? meta.fcfMarginTTMReason : '';
    return leer(/stale/.test(code) ? 'stale' : /invalid|over-200|negative/.test(code) ? 'implausible' : 'none');
  }
  if (!fcfMargeVertrauenswuerdig(v, norm(snap, 'annualFCF'), norm(snap, 'annualOCF'))) return leer('untrusted');
  if (v > MAX_FCF_MARGIN_PCT) return leer('over-revenue');
  if (v < -SUPPRESS_ABS_PCT) return leer('implausible');
  const m = snap.metrics && snap.metrics.fcfMarginTTM;
  const source = m && typeof m.source === 'string' ? m.source : null;
  if (source !== 'sec-ttm' && source !== 'yahoo-fts-ttm') return leer('unknown-source');
  if (!isCalendarDay(m.periodEnd) || (dataDay() && m.periodEnd > dataDay())) return leer('no-period');
  return { fcfMarginPct: Math.round(v * 10) / 10, fcfMarginSource: source, fcfMarginPeriodEnd: m.periodEnd };
}

function readJSON(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }
function readJSONOrNull(p) { try { return readJSON(p); } catch (_) { return null; } }
// Like readJSONOrNull, but a file that exists and cannot be parsed is marked, so "missing" and "unreadable" stay apart (F6).
function readJSONOrUnreadable(p) { try { return readJSON(p); } catch (e) { return e.code === 'ENOENT' ? null : { _unreadable: true }; } }
// The _failed marker carries the reason of a failed pass. A corrupt marker keeps the pass failed and says so (F4).
function readFailedMarker(p, label) {
  try { const m = readJSON(p); if (m && typeof m === 'object' && !Array.isArray(m)) return m; } catch (_) { /* reported below */ }
  console.warn(`::warning::findash-export: ${label}/_failed unlesbar — Ausfallgrund geht verloren, Pass bleibt als FAILED markiert.`);
  return { reason: 'Fehlermarker unlesbar (beschaedigt); der urspruengliche Ausfallgrund ist nicht mehr lesbar', markerUnreadable: true };
}

// ---- Waehrungs-Waechter (Waehrungs-Chunk 4a, 16.08.2026, Karl-Freigabe) -----------
// WARUM HIER: das ist die Engstelle, durch die JEDE Zeile muss, bevor Karl sie sieht.
// Die Groesse einer Firma ist im Board eine USD-Aussage — sie steuert Groessenklassen,
// Reiter und Karls Bauchgefuehl. Yahoo liefert marketCap aber in der HANDELS-Waehrung;
// ob die Umrechnung stattgefunden hat, stand bisher nirgends in der Auslieferung.
// Belegt am 08.06.-Bestand: 124 .HK-Zeilen trugen eine mit dem CNY-Berichtskurs statt
// dem HKD-Handelskurs skalierte Groesse, +16,6 %, ohne jede Spur.
// REGEL (Karl): eine Zeile OHNE nachgewiesene Handelskurs-Umrechnung wird auf null
// gesetzt statt ausgeliefert — eine fehlende Groesse ist harmlos, eine falsche nicht.
const { safeSnapshotFilename, isMetadataSnapshot } = require('../lib/snapshot-fs.js');
const { smallcapCapStatus } = require('../lib/size-exits.js');
const { officialOnly, vendorStore, sourceText, fileMark, rowMark } = require('../lib/official-only.js');
const { prepareSnapshot: prepareYahooQ4Snapshot } = require('../lib/yahoo-q4-known-cases.js');
const { financialReasons, storeHeld } = require('../lib/financial-known-cases.js');
const { revGrowthLeg, REV_GROWTH_BASES, isoTag } = require('../lib/rev-growth-basis.js');
const { shownGrowthHold } = require('../lib/shown-growth-hold.js');
const { readValueFlags, valueFlagProblems } = require('../lib/value-open-items.js');
const { loadDupIssuerShadowTable, secondaryIndex, applyDupIssuerShadow, homeListingIndex, dupIssuerRankGrund } = require('../lib/dup-issuer-shadow-table.js');
const { loadRegistry, computeClassesShadow, deviationPct } = require('../lib/mcap-classes-shadow.js');
// Ueberschreibbar wie in build-secannual.js / fetch-secbulk.js (SEC_SNAPSHOTS_DIR):
// Waechter, die die Snapshot-VERDRAHTUNG pruefen, brauchen einen eigenen Bestand.
// Ohne diesen Seam legte tests/belegpunkte.test.js seine Fixture im PRODUKTIVEN
// snapshots/ ab — aus dem run-screener.js sein Universum baut (M9).
const SNAP_DIR = process.env.FINDASH_SNAPSHOTS_DIR || path.join(ROOT, 'snapshots');
let _mcapClassesByTicker = null;
let _mcapClassesDir = SNAP_DIR;
const _mcapClassesCache = new Map();

/** Loads the shadow registry and resets its generation cache. @param {string} [file] Registry path. @param {string} [snapshotsDir] Merged generation directory. */
function ladeMcapClassesRegistry(file, snapshotsDir = SNAP_DIR) {
  const entries = vendorStore(Object.values(loadRegistry(file)), []); // compares the vendor's market values
  _mcapClassesByTicker = new Map(entries.flatMap((entry) => entry.classes.map((leg) => [leg.ticker, entry])));
  _mcapClassesDir = snapshotsDir;
  _mcapClassesCache.clear();
  return entries.length;
}

/** Appends diagnostic fields after all existing row fields. @param {object} out Completed export row. @param {string} [snapshotStore] 'main' or 'smallcap'; small-cap rows get no shadow. @returns {object} The same row, with no existing field changed. */
function ergaenzeMarketCapClassesShadow(out, snapshotStore = 'main') {
  // Small-cap rows come from snapshots-smallcap/, a different generation than the class registry's
  // main snapshots; P88 covers the main store only, so they get no key (absence, not null).
  if (snapshotStore === 'smallcap') return out;
  // Loaded only by build() (and explicitly by tests): a mapper without a loaded registry adds no key,
  // exactly like before P88, instead of opening files from inside a pure mapper.
  if (_mcapClassesByTicker === null) return out;
  const entry = _mcapClassesByTicker.get(out.ticker);
  if (!entry) return out;
  if (!_mcapClassesCache.has(entry)) {
    const snapshots = Object.fromEntries(entry.classes.map(({ ticker }) =>
      [ticker, readJSONOrUnreadable(path.join(_mcapClassesDir, safeSnapshotFilename(ticker)))]));
    _mcapClassesCache.set(entry, computeClassesShadow(entry, snapshots));
  }
  out.marketCapClassesShadow = _mcapClassesCache.get(entry);
  // listed-classes-only (e.g. Alphabet, unlisted class B): the vendor value covers more than the shadow, so no deviation.
  out.marketCapClassesDeviationPct = out.marketCapClassesShadow.status === 'ok'
    ? deviationPct(out.marketCap, out.marketCapClassesShadow.value) : null;
  return out;
}
// Anteil genullter Zeilen, ab dem der Writer NICHT mehr ausliefert, sondern abbricht.
// Grund: bei einem Schema-Bruch (z. B. der Snapshot-Bestand ist aelter als der Stempel)
// wuerde der Waechter der halben Rangliste die Groesse nehmen und das Board damit
// stumm entwerten. Ein rotes X ist Karls einziger Alarmkanal — ein halbblindes Board
// waere die stille Variante desselben Schadens.
const NULL_ANTEIL_STOPP = 0.25;
let _mcapGenullt = 0, _mcapGeprueft = 0, _mcapVerworfen = 0;
// EIN Snapshot-Lesevorgang je Ticker, zwei Ableitungen daraus (Waehrungsbeleg + Belegpunkte).
// Zwei getrennte Caches hiessen zwei Lesevorgaenge ueber ~9.000 Ticker fuer dieselbe Datei.
const _snapCache = new Map();
const marketCapGuard = require('../lib/market-cap-guard.js');
const { refuseMeasured } = require('../lib/cycle-window.js');
const { g31Export, g31Variant = () => null, g31Last = row => row, withG31Variant = (variant, fn) => fn() } = require('../lib/g31-recency.js');
// Stufe 4, 22.11.2026: no fallbacks here, a missing helper fails loudly (tests/stale-period-label.test.js runs both writers).
const { newestPublished, newerPeriodFacts, newerPeriodLabel, validNewerPeriod, reportCalendar, NEWER_PERIOD_DAYS } = require('../lib/stale-period.js');
const nextReportOf = reportCalendar(path.join(ROOT, 'earnings-calendar.json')); // read on first use
const { overviewMetric } = require('../src/scoring/overview.js');
const round3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null); // = score.js round3 of overview values
function snapAbleitungenFuer(ticker, snapshotStore = 'main') {
  const snapshotDir = snapshotStore === 'smallcap' ? SMALLCAP_SNAP_DIR : SNAP_DIR;
  // P267-r3: the derivations depend on the active G31 arm (overviewLive, wachstum), so the arm is part of the key.
  const cacheKey = `${snapshotDir}:${ticker}:${g31Variant() ?? 'legacy'}`;
  if (_snapCache.has(cacheKey)) return _snapCache.get(cacheKey);
  let snap = null, snapFehler = null;
  try {
    if (snapshotStore === 'smallcap') {
      snap = prepareYahooQ4Snapshot(JSON.parse(fs.readFileSync(path.join(SMALLCAP_SNAP_DIR, safeSnapshotFilename(ticker)), 'utf8')));
    } else {
      snap = prepareYahooQ4Snapshot(JSON.parse(fs.readFileSync(path.join(SNAP_DIR, safeSnapshotFilename(ticker)), 'utf8')));
    }
  }
  catch (e) { snap = null; snapFehler = e && e.code === 'ENOENT' ? 'no-snapshot' : 'snapshot-unreadable'; } // P87: Grund nur fuer fcfShadow
  const abl = {
    sealedFixture: sealedEraSnapshot(snap),
    beleg: beurteileWaehrungsbeleg(snap && snap.meta),
    punkte: belegPunkte(snap && snap.timeseries),
    financialReasons: financialReasons(snap),
    marketCapGuard: snap && (snap.meta?.marketCapReason || marketCapGuard.table[ticker]) ? snap.marketCap : null,
    marketCapRejected: !snap && (marketCapGuard.table[ticker] || marketCapGuard.holds[ticker])
      ? 'Börsenwert nach Größenabgang ohne aktuellen Snapshot.'
      : snap?.meta?.marketCapReason && !Number.isFinite(snap.marketCap?.value) ? snap.meta.marketCapReason
      // Guard: a measured floor exit never reaches a board, whatever the router's band says today.
      : snap?.marketCap?.belowFloor === true ? `Gemessener Börsenwert ${snap.marketCap.value} USD liegt unter der Mindestgröße ${snap.marketCap.floorUsd} USD.` : null,
    correctedMarketCap: marketCapGuard.table[ticker] ? snap?.marketCap?.value : null,
    overviewHold: overviewGrowthHold(ticker, snap),
    wachstum: snap ? revGrowthLeg(snap) : null,
    growthHold: snap && typeof shownGrowthHold === 'function' ? shownGrowthHold(snap) : null,
    meta: snap ? snap.meta : null, // issuer of the shown listing, for the held-sibling hint
    // Newest stored quarter end with a value, for the hint `neuerer-bericht` (a later report than the shown period). Self-contained:
    // tests/smallcap-store-evidence-p159.test.js extracts this function without the module's other bindings.
    neuestesQuartal: snap ? (snap.timeseries?.revenueQEnds || []).filter((e, i) => {
      const cell = snap.timeseries?.revenueQ?.[i];
      return typeof e === 'string' && Number.isFinite(typeof cell === 'number' ? cell : cell?.value);
    }).sort().at(-1) ?? null : null,
    // G31 comparison export (at most four weeks): the pre-G31 growth leg and overview values. From the end in
    // lib/comparison-ends.js (arm g31Legacy, data day 16.11.2026) the *Legacy fields stay in the contract but are null.
    wachstumLegacy: snap && comparisonShown('g31Legacy') ? withG31Variant('legacy', () => revGrowthLeg(snap)) : null,
    overviewLegacy: snap && comparisonShown('g31Legacy') ? withG31Variant('legacy', () => {
      const pick = m => ({ value: m.value, period: m.period ?? null });
      return { gp: pick(overviewMetric(snap)), 'revenue-badge': pick(overviewMetric(snap, { gpClass: 'degenerate' })) };
    }) : null,
    // P267-r2: the live overview value and its period re-derived in the ACTIVE arm (v1 in production, the old
    // calculation inside withG31Variant('legacy')); the label check compares against exactly this candidate.
    overviewLive: snap ? { gp: overviewMetric(snap), 'revenue-badge': overviewMetric(snap, { gpClass: 'degenerate' }) } : null,
    ...(typeof g31Export === 'function' ? g31Export(snap) : { g31Shadow: null, g31Overview: {} }),
    fcfSchatten: snap ? fcfSchattenJeAlpha(snap, ticker) : null, // P87, additiv
    // Card data contract 23.11.2026; inert where this function is extracted without the module (P159 test).
    fcfAnzeige: typeof fcfAnzeigeAus === 'function' ? fcfAnzeigeAus(snap) : null,
    fcfHeld: typeof fcfMarginHeld === 'function' && fcfMarginHeld(snap),
    // Stufe 4 label `newerPeriod`, compact facts only. typeof: tests/smallcap-store-evidence-p159.test.js extracts this function
    // without the module's bindings (like g31Export above); the writer itself always has the helper.
    newerPeriodFacts: snap && typeof newerPeriodFacts === 'function' ? newerPeriodFacts(snap, dataDay(), nextReportOf(ticker)) : null,
    // Shared mappers only read existing derivations; HG builders request this once.
    get annualPairsShadow() {
      const value = annualPairsShadowForSnapshot(snap, snapFehler);
      Object.defineProperty(this, 'annualPairsShadow', { value, enumerable: true });
      return value;
    },
    get revAccelerationBasis() {
      const value = revAccelerationBasisForSnapshot(snap);
      Object.defineProperty(this, 'revAccelerationBasis', { value, enumerable: true });
      return value;
    },
    get periodGateShadow() { // PR #72 comparison until 04.12.2026
      const value = periodGateShadowForSnapshot(snap);
      Object.defineProperty(this, 'periodGateShadow', { value, enumerable: true });
      return value;
    },
    get ffoGrund() { // W8 EX-02, only read for rows with an empty FFO pill
      const value = ffoGrund(snap);
      Object.defineProperty(this, 'ffoGrund', { value, enumerable: true });
      return value;
    },
    snapFehler,
  };
  // Retain evidence from the very snapshot used above. Defer helper failures,
  // not source reads, until the isolated provenance step.
  try { abl.provenanceInputs = captureSnapshot(snap); }
  catch (error) { abl.provenanceError = error; }
  _snapCache.set(cacheKey, abl);
  return abl;
}

// ---- Basis und Zeitraum des Umsatzwachstums (01.10.2026, Lueckenregel-Vorlage Option c) ----
// revGrowthYoYPct ist entweder das juengste Quartal gegen das Vorjahresquartal oder, als
// Rueckfall, ein Geschaeftsjahr gegen das Vorjahr. Der Export sagte nicht, welches: 625
// Brettzeilen zeigten einen Jahreswert unter einem Text, der "Quartal" verspricht.
// lib/rev-growth-basis.js geht denselben Zweig wie revGrowthLevel (axes.js) und liefert die
// Zahl, die es dabei bekommt. Das Etikett wird nur gesetzt, wenn diese Zahl EXAKT die
// exportierte ist; sonst bleiben die drei Felder null (unbeschriftet, gezaehlt, gemeldet) statt
// eine Behauptung ueber eine Zahl zu machen, die ein anderer Snapshot erzeugt hat.
// Small-Cap-Zeilen sind aus snapshots-smallcap/ gerechnet (run-screener.js SMALLCAP_SNAP_DIR).
const SMALLCAP_SNAP_DIR = process.env.FINDASH_SMALLCAP_SNAPSHOTS_DIR || path.join(ROOT, 'snapshots-smallcap');
let _wachstumOhneEtikett = 0;
// Checked definition hints (configs/g31-hinweise.json, key definitionen; 31.10.2026): the vendor's revenue follows a
// definition the firm's own statement does not use, so the number is right but says something else. Bound to the listing,
// not to a period, because the next quarter does not change the definition. Display only: no value, score or rank reads it.
// ponytail: no fingerprint on the vendor packet; a firm that changes its reporting needs its row re-checked by hand.
const DEFINITION_HINTS = new Map(vendorStore(require('../configs/g31-hinweise.json').definitionen, []).map(d => [d.ticker, { code: d.code, reason: d.reason }]));
// Every listing of the main store by loose issuer key, the ones the stale-price gate holds marked with their newest growth
// period; only keys with a held listing are kept. Built once. The whole group is kept so the production guard against two
// firms of one loose name (it needs every US primary listing of the group) decides as it does in score.js (Codex R29 P2).
// Only rows whose own quote time is old or that carry a known hold are prepared, so the scan stays cheap.
let _heldByIssuer = null;
function heldNewerSibling(meta, ticker, shownEnd) {
  const { issuerKeyLoose, issuerDedupGroups } = require('../src/scoring/score.js');
  if (!_heldByIssuer) {
    _heldByIssuer = new Map();
    let files = [];
    try { files = fs.readdirSync(SNAP_DIR); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const { isMetadataSnapshot } = require('../lib/snapshot-fs.js');
    for (const f of files) {
      if (!f.endsWith('.json') || isMetadataSnapshot(f)) continue;
      let raw;
      try { raw = readJSON(path.join(SNAP_DIR, f)); } catch (_) { continue; }
      if (!raw?.meta?.ticker) continue;
      let entry = { ticker: raw.meta.ticker, meta: raw.meta, periodEnd: null };
      if (raw.meta.stalePriceHold || (marketCapGuard.priceAge(raw)?.age ?? 0) > marketCapGuard.STALE_PRICE_WEEKDAYS) {
        const s = prepareYahooQ4Snapshot(raw);
        if (s?.marketCap?.source === marketCapGuard.STALE_PRICE_SOURCE) entry = { ticker: s.meta.ticker, meta: s.meta, periodEnd: revGrowthLeg(s)?.periodEnd || null };
      }
      const key = issuerKeyLoose({ meta: entry.meta });
      if (key) { if (!_heldByIssuer.has(key)) _heldByIssuer.set(key, []); _heldByIssuer.get(key).push(entry); }
    }
    for (const [key, group] of _heldByIssuer) if (!group.some(e => e.periodEnd)) _heldByIssuer.delete(key);
  }
  const key = meta ? issuerKeyLoose({ meta }) : null;
  const group = key && _heldByIssuer.get(key);
  if (!group) return null;
  // The production issuer grouping over the whole loose group decides; the shown line enters with its own meta.
  const entries = [{ ticker, snapshot: { meta } }, ...group.filter(e => e.ticker !== ticker).map(e => ({ ticker: e.ticker, snapshot: { meta: e.meta }, held: e }))];
  const own = issuerDedupGroups(entries).find(g => g.includes(entries[0])) || [];
  return own.map(e => e.held).filter(h => h && h.periodEnd && h.periodEnd > shownEnd)
    .sort((a, b) => (a.periodEnd < b.periodEnd ? 1 : a.periodEnd > b.periodEnd ? -1 : a.ticker < b.ticker ? -1 : 1))[0] || null;
}

// A later report than the shown period counts when Yahoo's mostRecentQuarter lies more than NEWER_REPORT_DAYS after it: fiscal
// quarter ends drift by a few days (27.09. against 30.09.), the next period is at least about 90 days later.
const NEWER_REPORT_DAYS = NEWER_PERIOD_DAYS; // 45, shared with lib/stale-period.js
// Stufe 4: `newerPeriod` is the row's last key, behind the G31 block; lib/g31-recency.js (G31_TRAILING_KEYS) is a GQS-00 sealed
// dependency and stays untouched. Function declaration on purpose: mitFcfSchatten above runs before this line is reached.
function newerPeriodLast(row) {
  if (row && Object.hasOwn(row, 'newerPeriod')) { const value = row.newerPeriod; delete row.newerPeriod; row.newerPeriod = value; }
  return row;
}
const PERIOD_WORD = { quarter: 'das Quartal', halfYear: 'das Halbjahr', ttm: 'die vier Quartale', year: 'das Geschäftsjahr', yearNewerRecord: 'das Geschäftsjahr' };
// The sentence lib/g31-recency.js g31Hinweis() appends when it shows an older quarter pair; that hint already explains the gap.
const OLDER_PAIR_SENTENCE = 'Gezeigt wird der ältere ';
/**
 * Hint for a row whose company has reported a later period than the shown growth period: Yahoo meta.mostRecentQuarter or a
 * newer stored quarter, whichever is later. Text only: no value, score or rank reads it.
 * @param {object|null} meta Snapshot meta of the shown listing.
 * @param {object|null} leg Shown growth leg (basis, periodEnd).
 * @param {object} [context] What else the row says: existing g31Hinweis, a held sibling with newer figures, newest stored quarter end.
 * @param {object|null} [context.existing] Hint already on the row.
 * @param {object|null} [context.heldSibling] Held listing of the same firm with newer figures (the row then names it already).
 * @param {string|null} [context.storedQuarterEnd] Newest stored quarter end with a value.
 * @returns {{code:string, reason:string}|null} Hint `neuerer-bericht`, or null.
 */
function newerReportHint(meta, leg, { existing = null, heldSibling = null, storedQuarterEnd = null } = {}) {
  // Own day check (round trip, like isoTag): tests replace lib/rev-growth-basis.js with stubs that lack isoTag.
  const day = d => {
    if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(d)) return null;
    const t = Date.parse(d.slice(0, 10) + 'T00:00:00Z');
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d.slice(0, 10) ? d.slice(0, 10) : null;
  };
  // The row already names the newer figures (held sibling) or already explains the missing pair (older quarter pair).
  if (heldSibling || existing?.reason?.includes(OLDER_PAIR_SENTENCE)) return null;
  const shown = day(leg?.periodEnd), word = PERIOD_WORD[leg?.basis];
  // Stored quarter ends are rounded to the month end (AEHR: stored 30.09.2026, reported 25.09.2026), so the stored end only wins
  // when it is a truly later period than Yahoo's exact date, more than NEWER_REPORT_DAYS after it (lib/stale-period.js, shared
  // with the label `newerPeriod`; the label also checks Yahoo's date against the report calendar, this hint stays as it was).
  const latest = newestPublished(meta, storedQuarterEnd)?.end ?? null;
  if (!shown || !latest || !word || Date.parse(latest) - Date.parse(shown) <= NEWER_REPORT_DAYS * 864e5) return null;
  const tag = d => d.split('-').reverse().join('.');
  return { code: 'neuerer-bericht', reason: sourceText(`Die Firma hat laut Yahoo schon Zahlen bis ${tag(latest)} veröffentlicht. Für diesen Zeitraum fehlt in den Daten ein geprüfter Vorjahresvergleich des Umsatzes, deshalb zeigt das Board weiter ${word} bis ${tag(shown)}.`) };
}

// Codes lib/g31-recency.js sets without a checked source (pairHinweis flags, joined by '+', and the recency label).
const AUTO_HINT_CODES = new Set(['aktuell-gross', 'vorjahr-klein', 'quartalssumme', 'aelteres-quartalspaar']);
function ergaenzeWachstumsBasis(out, snapshotStore = 'auto') {
  let derivations = snapAbleitungenFuer(out.ticker, snapshotStore);
  const wert = out.revGrowthYoYPct;
  let leg = wert === null ? { basis: 'none', pct: null, periodEnd: null, priorPeriodEnd: null }
    : derivations.wachstum;
  if (snapshotStore === 'auto' && wert !== null && (!leg || leg.pct !== wert)) {
    derivations = snapAbleitungenFuer(out.ticker, 'smallcap');
    leg = derivations.wachstum;
  }
  const passt = leg && leg.pct === wert;
  if (!Object.hasOwn(out, 'runwayQuarters')) {
    out.g31Shadow = derivations.g31Shadow;
    out.g31OverviewShadow = derivations.g31Overview[out.overview?.kind || out.overviewKind] ?? null;
    // P267 rule 1: review hint for a newly admitted B1 pair, only where this snapshot reproduces the shown growth.
    // Codex R08 P3 (04.11.): a checked definition says more than an automatic diagnosis, which would otherwise hide it
    // (BURE.ST with an empty revenueQ[1]); the diagnosis stays as an added sentence. A checked pair entry still wins.
    const pair = passt ? derivations.g31Hinweis : null, def = DEFINITION_HINTS.get(out.ticker) ?? null;
    out.g31Hinweis = def && pair && pair.code.split('+').every(c => AUTO_HINT_CODES.has(c))
      ? { code: def.code, reason: `${def.reason} Zusätzlich: ${pair.reason}` } : pair ?? def ?? null;
  }
  if (!passt) _wachstumOhneEtikett++;
  out.revGrowthBasis = passt ? leg.basis : null;
  out.revGrowthPeriodEnd = passt ? leg.periodEnd : null;
  out.revGrowthPriorPeriodEnd = passt ? leg.priorPeriodEnd : null;
  out.revGrowthSourcePeriodEnd = passt ? leg.sourcePeriodEnd ?? null : null;
  out.revGrowthSourcePriorPeriodEnd = passt ? leg.sourcePriorPeriodEnd ?? null : null;
  out.revAccelerationBasis = derivations.revAccelerationBasis; // display only, from the same snapshot as the growth label
  // A sibling listing of this firm with newer figures is held by the stale-price gate: the shown row says so, naming both.
  const neuer = passt && leg.periodEnd && !Object.hasOwn(out, 'runwayQuarters') && snapshotStore !== 'smallcap' ? heldNewerSibling(derivations.meta, out.ticker, leg.periodEnd) : null;
  if (neuer) {
    const tag = d => d.slice(0, 10).split('-').reverse().join('.');
    const reason = sourceText(`Die Notierung ${neuer.ticker} derselben Firma hat neuere Zahlen bis ${tag(neuer.periodEnd)}, ihr Börsenwert ist wegen einer alten Kursmeldung von Yahoo zurückgehalten. Gezeigt werden die Zahlen von ${out.ticker} bis ${tag(leg.periodEnd)}.`);
    out.g31Hinweis = out.g31Hinweis ? { ...out.g31Hinweis, reason: `${out.g31Hinweis.reason} ${reason}` } : { code: 'gehaltene-notierung-neuer', reason };
  }
  // G31 with G2 (lane sd-halbjahr, 12.11.2026): the company has reported a later period than the shown one, but the data hold
  // no valid pair for it. The row keeps the older correct number and says so; it never guesses the newer one.
  const spaeter = passt && !Object.hasOwn(out, 'runwayQuarters') && snapshotStore !== 'smallcap'
    ? newerReportHint(derivations.meta, leg, { existing: out.g31Hinweis, heldSibling: neuer, storedQuarterEnd: derivations.neuestesQuartal }) : null;
  if (spaeter) out.g31Hinweis = out.g31Hinweis ? { ...out.g31Hinweis, reason: `${out.g31Hinweis.reason} ${spaeter.reason}` } : spaeter;
  // G31 switch (18.10.2026): the pre-G31 numbers of the SAME snapshot as comparison fields for at
  // most four weeks, set only where that snapshot reproduces the exported live number (otherwise
  // null, like an unlabelled row). Display only: no score, rank or membership reads them.
  const alt = passt && (derivations.wachstum?.pct ?? null) === wert ? derivations.wachstumLegacy : null;
  out.revGrowthYoYPctLegacy = alt ? alt.pct : null;
  out.revGrowthBasisLegacy = alt ? alt.basis : null;
  out.revGrowthPeriodEndLegacy = alt ? alt.periodEnd : null;
  out.revGrowthPriorPeriodEndLegacy = alt ? alt.priorPeriodEnd : null;
  const flat = Object.hasOwn(out, 'overviewKind');
  if (flat || Object.hasOwn(out, 'overview')) { // board and overview rows; survival rows carry no overview
    const kind = flat ? out.overviewKind : out.overview?.kind;
    const shown = flat ? out.overviewValue : out.overview?.value ?? null;
    const again = derivations.overviewLive?.[kind];
    const neu = again?.value;
    const gleich = neu !== undefined && (neu === null ? shown === null : round3(neu) === shown);
    const alt = gleich && derivations.overviewLegacy ? derivations.overviewLegacy[kind] : null;
    out.overviewValueLegacy = alt ? round3(alt.value) : null;
    out.overviewPeriodLegacy = alt ? alt.period : null;
    // P267: the live label is the period the engine carried with exactly this value. Where this export's own
    // snapshot re-derives the candidate, value (same output rounding), basis and end must agree; otherwise the
    // label is emptied with its reason instead of pairing a value with another number's period.
    if (Object.hasOwn(out, 'overviewPeriod')) {
      let label = overviewPeriodFor(kind, out.overviewPeriod);
      if (label && label.basis !== 'none' && derivations.wachstum && again?.period
          && (!gleich || again.period.basis !== label.basis || (again.period.periodEnd ?? null) !== label.periodEnd
            || (again.period.priorPeriodEnd ?? null) !== label.priorPeriodEnd)) {
        label = { basis: 'none', periodEnd: null, priorPeriodEnd: null, reason: OVERVIEW_PERIOD_UNCONFIRMED };
      }
      out.overviewPeriod = label;
    }
  }
  // Stufe 4 (22.11.2026): label only, on every row except survival rows (they carry no growth).
  if (!Object.hasOwn(out, 'runwayQuarters')) setNewerPeriod(out, derivations.newerPeriodFacts);
  return out;
}
// findash reads a board file up to 8 MiB (data-layer/http-get.js DEFAULT_MAX_BYTES); full/industrials.json measured 7.01 MB on 21.11.2026.
const FINDASH_READ_CAP = 8 * 1024 * 1024, READ_CAP_WARN = 0.9;
function warnNearReadCap(name, bytes) {
  if (bytes > READ_CAP_WARN * FINDASH_READ_CAP) console.warn(`::warning::[findash-export] ${name}: ${bytes} Byte, über ${READ_CAP_WARN * 100} % der Lesegrenze von findash (${FINDASH_READ_CAP} Byte).`);
}
// A shown growth or gross-profit period older than a newer published one says so with a fixed code (lib/stale-period.js). Called
// again by applyOverviewHold: a held gross-profit value is not shown, so it carries no label either.
function setNewerPeriod(out, facts) {
  const kind = Object.hasOwn(out, 'overviewKind') ? out.overviewKind : out.overview?.kind;
  const gp = kind === 'gp' && out.overviewPeriod && out.overviewPeriod.basis !== 'none' ? out.overviewPeriod.periodEnd : null;
  out.newerPeriod = newerPeriodLabel(facts, { revGrowth: out.revGrowthPeriodEnd, grossProfit: gp });
  return out;
}
function wachstumOhneEtikett() { return _wachstumOhneEtikett; }
const OVERVIEW_PERIOD_UNCONFIRMED = 'Zeitraum nicht bestätigt: Der Datenstand des Exports ergibt für diese Firma einen anderen Wert oder Zeitraum.';
/** Exported label of the overview value (P267): the engine's period for gp/revenue-badge, otherwise null; an
 * engine row without a period gets an empty label with its reason instead of a borrowed one.
 * @param {string|null|undefined} kind Overview kind of the row.
 * @param {object|null|undefined} period Period carried by the engine with the value.
 * @returns {object|null} {basis, periodEnd, priorPeriodEnd, reason} or null.
 */
function overviewPeriodFor(kind, period) {
  if (kind !== 'gp' && kind !== 'revenue-badge') return null;
  if (!period || typeof period !== 'object' || typeof period.basis !== 'string') {
    return { basis: 'none', periodEnd: null, priorPeriodEnd: null, reason: 'Zeitraum nicht übermittelt: die Zeile stammt aus einer Rechnung ohne Zeitraumangabe.' };
  }
  return { basis: period.basis, periodEnd: period.periodEnd ?? null, priorPeriodEnd: period.priorPeriodEnd ?? null, reason: period.reason ?? null };
}

// ---- W8 text additions (28.10.2026): German reasons for two empty display fields, no number changes ----
// EX-02: the FFO pill (overview kind 'ffo-badge') is empty when growthVerdict('ffo-badge') in
// src/scoring/overview.js finds no usable pair. ffoGrund walks the same positions (annual net income plus
// depreciation per position, newest present year, next present year) in the same order of exits and names the
// exit that left it empty, with the fiscal-year ends involved. It explains only a pill that this snapshot
// re-derives as empty; anything else is "Grund nicht im Datenstand" (counted, never a guessed reason).
const { norm, metricVal } = require('../src/scoring/snapshot.js');
const { annualPeriodEnds, staleReason } = require('../lib/annual-pairs.js');
const FFO_GRUND_CODES = Object.freeze(['keinJahrMitBeidenWerten', 'nurEinJahr', 'vorjahrNichtPositiv', 'jahreNichtHintereinander', 'jahreVeraltet', 'grundNichtImDatenstand']);
const _iso = (p) => typeof p === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p);
const tagDe = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
const gjBis = (iso) => (iso ? `das Geschäftsjahr bis ${tagDe(iso)}` : 'ein Geschäftsjahr ohne gespeichertes Periodenende');
const FFO_VORNE = 'Die FFO-Näherung (Jahresüberschuss plus Abschreibungen) bleibt leer';
/** Reason for an empty FFO pill, from the exit of the FFO branch of growthVerdict that left it empty.
 * @param {object|null} s Prepared snapshot of the row (null when missing or unreadable).
 * @returns {{code: string, reason: string}} Code from FFO_GRUND_CODES and a German sentence naming the period. */
function ffoGrund(s) {
  const nichtImDatenstand = (warum) => ({ code: 'grundNichtImDatenstand', reason: `Grund nicht im Datenstand: ${warum}` });
  if (!s) return nichtImDatenstand('Zum Datenstand dieses Exports liegt für die Firma kein lesbarer Datensatz vor.');
  const metric = overviewMetric(s, { specialTrack: 'reit' });
  if (metric.value !== null) return nichtImDatenstand('Der Datenstand dieses Exports ergibt eine FFO-Näherung, die Rangliste zeigt keine.');
  const ni = norm(s, 'annualNetIncome'), dep = norm(s, 'annualDepreciation');
  const values = Array.from({ length: Math.min(ni.length, dep.length) },
    (_, i) => (ni[i] !== null && dep[i] !== null && Number.isFinite(ni[i] + dep[i]) ? ni[i] + dep[i] : null));
  const ends = annualPeriodEnds(s, 'annualNetIncome');
  const newer = values.findIndex(Number.isFinite);
  const older = values.findIndex((v, i) => i > newer && Number.isFinite(v));
  let out;
  if (newer < 0) {
    const fehlt = !dep.some(Number.isFinite) ? sourceText('die Abschreibungen fehlen beim Anbieter für alle Jahre')
      : !ni.some(Number.isFinite) ? 'der Jahresüberschuss fehlt für alle Jahre'
        : 'die beiden Werte liegen nie für dasselbe Geschäftsjahr vor';
    const datiert = ends.filter(Boolean).sort();
    const spanne = datiert.length > 1 ? `geprüft wurden die Geschäftsjahre mit Ende zwischen ${tagDe(datiert[0])} und ${tagDe(datiert.at(-1))}`
      : datiert.length ? `geprüft wurde ${gjBis(datiert[0])}` : 'die Jahreswerte haben kein gespeichertes Periodenende';
    out = { code: 'keinJahrMitBeidenWerten', reason: `${FFO_VORNE}, weil für kein Geschäftsjahr Jahresüberschuss und Abschreibungen zusammen vorliegen; ${fehlt} (${spanne}).` };
  } else if (older < 0) {
    out = { code: 'nurEinJahr', reason: `${FFO_VORNE}, weil Jahresüberschuss und Abschreibungen nur für ${gjBis(ends[newer])} zusammen vorliegen; ein Vorjahr zum Vergleich fehlt.` };
  } else if (values[older] <= 0) {
    out = { code: 'vorjahrNichtPositiv', reason: `${FFO_VORNE}, weil der Vorjahreswert für ${gjBis(ends[older])} nicht positiv ist; gegen einen Wert von null oder darunter lässt sich für ${gjBis(ends[newer])} kein Wachstum rechnen.` };
  } else if (metric.valuePresent === false && staleReason('year', ends[newer])) {
    out = { code: 'jahreVeraltet', reason: `${FFO_VORNE}, weil ${gjBis(ends[newer])} mehr als 550 Tage vor dem Datenstand endet; Periodenstand veraltet.` };
  } else if (metric.valuePresent === false) {
    out = { code: 'jahreNichtHintereinander', reason: `${FFO_VORNE}, weil ${gjBis(ends[newer])} und ${gjBis(ends[older])}, die beiden jüngsten Jahre mit beiden Werten, nicht direkt aufeinander folgen.` };
  } else {
    return nichtImDatenstand(`Die Prüfung der Jahreswerte für ${gjBis(ends[newer])} findet keinen der bekannten Gründe.`);
  }
  // A net-income cell withheld by the financial hand table reaches this branch as a missing value; say so.
  const gehalten = (s.annual?.annualNetIncome || []).map((row) => row?.financialMissing?.period).filter((p) => _iso(p)).sort().reverse();
  if (gehalten.length) out.reason += ` Der Jahresüberschuss für ${gjBis(gehalten[0])} ist absichtlich leer, siehe die Hinweise zu den Finanzdaten.`;
  return out;
}

// EX-03: the live reason for an empty revGrowthYoYPct is the G31 v1 candidate's own missing reason
// (lib/g31-recency.js); shared display holds below take precedence over a numeric shadow.
const WACHSTUM_GRUND_FEHLT = 'Grund nicht im Datenstand: Die Wachstumsrechnung dieses Exports nennt für das leere Umsatzwachstum keinen Grund.';
/** Appends ffoReason and revGrowthReason (absent where they do not apply). The mappers call it right after the growth
 * fields, so the P88 and G31 shadow keys keep their place at the end of the row.
 * @param {object} out Mapped board or overview row. @param {*} snapshotStore 'smallcap' or anything else (main).
 * @returns {object} The same row, with shared growth holds applied before provenance. */
function ergaenzeTextGruende(out, snapshotStore) {
  const flat = Object.hasOwn(out, 'overviewKind');
  if ((flat ? out.overviewKind : out.overview?.kind) === 'ffo-badge' && (flat ? out.overviewValue : out.overview.value) === null) {
    out.ffoReason = snapAbleitungenFuer(out.ticker, snapshotStore === 'smallcap' ? 'smallcap' : 'main').ffoGrund;
  }
  if (out.revGrowthYoYPct === null && Object.hasOwn(out, 'g31Shadow')) {
    const v1 = out.g31Shadow?.v1;
    out.revGrowthReason = (v1 && v1.pct === null && v1.reason) || (!v1 && out.g31Shadow?.reason) || WACHSTUM_GRUND_FEHLT;
  }
  if (Object.hasOwn(out, 'runwayQuarters')) return out;
  const derivations = snapAbleitungenFuer(out.ticker, snapshotStore === 'smallcap' ? 'smallcap' : 'main');
  // Without its margin the companion would silently fall back to growth alone, so it goes with a withheld margin.
  if (derivations.fcfHeld) {
    if (flat) out.overviewCompanion = null;
    else if (out.overview) out.overview.companion = null;
  }
  const hold = derivations.growthHold;
  const kind = flat ? out.overviewKind : out.overview?.kind;
  const companion = flat ? out.overviewCompanion : out.overview?.companion;
  const badgeValue = kind === 'revenue-badge' ? (flat ? out.overviewValue : out.overview?.value) : null;
  if (hold && (out.revGrowthYoYPct != null || companion != null || badgeValue != null)) {
    if (out.revGrowthYoYPct != null) out.revGrowthReason = hold.reason;
    for (const key of Object.keys(out)) if (key.startsWith('revGrowth') && key !== 'revGrowthReason') out[key] = null;
    out.revGrowthBasis = 'none';
    out.g31Shadow = { v1: { pct: null, basis: 'none', periodEnd: null, reason: out.revGrowthReason } };
    out.g31Hinweis = DEFINITION_HINTS.get(out.ticker) ?? null;
    if (flat) out.overviewCompanion = null;
    else if (out.overview) out.overview.companion = null;
    if (kind === 'revenue-badge') {
      if (flat) out.overviewValue = null;
      else out.overview.value = null;
      out.overviewPeriod = { basis: 'none', periodEnd: null, priorPeriodEnd: null, reason: hold.reason };
      out.overviewValueLegacy = null;
      out.overviewPeriodLegacy = null;
      if (out.g31OverviewShadow) out.g31OverviewShadow = { value: null, reason: hold.reason };
    }
    setNewerPeriod(out, derivations.newerPeriodFacts);
  }
  return out;
}

// Beweis-Frage, bewusst eng: wurde die marketCap dieser Zeile von der HANDELS-Waehrung
// nach USD gebracht? Vier Wege zaehlen als Beleg, alles andere ist unbelegt.
function waehrungsbelegFuer(ticker, snapshotStore = 'main') { return snapAbleitungenFuer(ticker, snapshotStore).beleg; }

// Reine Entscheidung, exportiert — der Waechter tests/waehrung-ausliefer-waechter.test.js
// FUEHRT sie aus, statt den Quelltext nach Schreibmustern abzusuchen.
function isUsableFxRate(rate) {
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0;
}

function beurteileWaehrungsbeleg(meta) {
  if (!meta || typeof meta !== 'object') return { ok: false, grund: 'kein-snapshot', rate: null };
  const rc = meta.reportingCurrencyOriginal || meta.reportingCurrency;
  const tc = meta.tradingCurrencyOriginal || meta.tradingCurrency;
  const rate = isUsableFxRate(meta.tradingFxRateApplied) ? meta.tradingFxRateApplied : null;
  // Die Handelswaehrung ist geraten (pull-yahoo Mapper: Yahoos price.currency fehlte und
  // wurde still durch die Berichtswaehrung ersetzt). Damit ist JEDER Handelskurs-Bezug
  // auf dieser Zeile unbelegt — auch wenn danach sauber gerechnet wurde.
  if (meta.tradingCurrencyAssumed === true) return { ok: false, grund: 'handelswaehrung-geraten', rate };
  if (!tc) return { ok: false, grund: 'handelswaehrung-unbekannt', rate };
  // In USD gehandelt: es gibt nichts umzurechnen, die Zahl IST USD.
  if (String(tc).toUpperCase() === 'USD') return { ok: true, grund: 'usd-gehandelt', rate };
  // Handelskurs nachweislich angewandt (Voll-Pull-Divergenz-Zweig oder price-only-Lauf).
  // Ein Stempel entsteht nur, wo Handel und Bericht SICHTBAR auseinanderfielen — genau der
  // Fall, den der Wurzelfehler nicht erzeugen kann (er setzt sie gleich).
  if (rate !== null) return { ok: true, grund: 'handelskurs-gestempelt', rate };
  // Handels- und Berichtswaehrung sind dieselbe -> der Berichtskurs IST der Handelskurs.
  // ABER (Review-Fix 16.08., KRITISCH): tc === rc ist genau das SYMPTOM des Wurzelfehlers.
  // Vor Tag 938 setzte der Mapper bei fehlendem Yahoo-price.currency die Handelswaehrung
  // still gleich der Berichtswaehrung — ohne das Feld tradingCurrencyAssumed, das es damals
  // noch nicht gab. Auf diesen Alt-Snapshots ist die Gleichheit kein Beleg fuer eine
  // Inlandsnotierung, sondern die Spur der Verwechslung: die 124 .HK-Zeilen vom 08.06. mit
  // +16,6 % zu grosser Marktkapitalisierung tragen exakt dieses Meta-Profil. Der Beweis
  // zaehlt deshalb nur, wenn der heutige Mapper die Gleichheit ausdruecklich BESTAETIGT
  // hat (Feld vorhanden und false). Ein fehlendes Feld ist eine Datenluecke, kein Beleg —
  // fail-closed.
  const identisch = !!rc && String(tc).toUpperCase() === String(rc).toUpperCase();
  if (identisch && meta.tradingCurrencyAssumed === undefined) {
    return { ok: false, grund: 'herkunft-unbekannt', rate };
  }
  if (identisch && meta.fxConverted === true && isUsableFxRate(meta.fxRateApplied)) {
    return { ok: true, grund: 'identitaet', rate: meta.fxRateApplied };
  }
  return { ok: false, grund: 'kein-handelskurs-nachweis', rate };
}

// ---- Belegpunkte (29.08.2026, Abhilfe A der Coverage-Akte) ---------------------------
// BEFUND (agent-reports/befund-coverage-luege-2026-08-29.md, Orchestrator ENTSCHIED 20):
// coverageAxes (src/scoring/score.js:1098, versiegelt) zaehlt "die Achsenfunktion hat eine
// Zahl zurueckgegeben" — NICHT "wie viele Rohdatenpunkte standen dahinter". Die meisten
// Achsen liefern schon ab ZWEI Punkten einen Wert. Gemessen am Vintage 2026-08-29: 295
// Zeilen tragen n>=6 belegte Achsen bei real <3 Quartalspunkten; 7666.HK steht mit
// coverageAxes "7/7" und exakt zwei Umsatzquartalen auf Rang 7 des health-care-Boards.
// Das Belegbarkeits-Gate oben (RANK_MIN_AXES) prueft gegen genau diesen Zaehler und laesst
// sie deshalb durch — es misst Rechenbarkeit und nennt sie Beleg.
//
// WAS HIER GEBAUT WIRD UND WAS NICHT: der Zaehler selbst bleibt unangetastet (score.js ist
// GQS-00-versiegelt; die Wurzel-Umstellung "rechenbar -> belegt" ist S1 und braucht einen
// eigenen Gerichtstermin). Was hier entsteht, ist die MESSEBENE dafuer: zwei rein additive
// Anzeige-Felder, die die Beleglage neben der Coverage-Behauptung sichtbar machen. Kein
// Score-, kein Rang-, kein Gate-Einfluss — die Zeile wird nicht anders behandelt, sie ist
// nur nicht mehr unwiderlegbar.
//   qPunkte   — Anzahl der Quartale mit einem echten Umsatzwert (Quelle: dieselbe
//               timeseries.revenueQ, aus der write-board-history.js pit.revenueQ baut).
//   qSpanTage — Tage zwischen aeltestem und juengstem DATIERTEN Quartalsende. Ohne gueltige
//               Enden null (betrifft ~6,6 % der Zeilen; A10-Nachzuegler).
// null heisst "nicht gemessen" (kein Snapshot / kein Feld), NICHT "null Punkte" — eine
// erfundene 0 waere genau die Sorte Behauptung, die dieser Befund abschafft.
//
// WAS qPunkte NICHT MISST (gemessen am Vintage 2026-08-29, 8.946 gescorte Zeilen): es
// zaehlt QUARTALS-Umsatzpunkte, sonst nichts. 592 Zeilen stehen bei qPunkte 0 und haben
// trotzdem einen Score — mehrere Achsen (revGrowthLevel, revAcceleration) haben einen
// JAHRES-Fallback, und HK/UK/SG-Halbjahres- und Jahresmelder scoren genau darueber.
// qPunkte 0 heisst deshalb "kein Quartalsbeleg", NICHT "keine Daten". Wer das Feld als
// Datenluecken-Alarm liest, faerbt eine ganze legitime Melde-Klasse falsch-rot — und ein
// Beleg-Feld, das selbst zur Fehlbehauptung wird, waere der Befund von vorne.
function belegPunkte(timeseries) {
  if (!timeseries || typeof timeseries !== 'object') return { qPunkte: null, qSpanTage: null };
  // revenueQ ist [{value}] (pull-yahoo-Serialisierung), historisch auch mal blanke Zahlen.
  const roh = Array.isArray(timeseries.revenueQ) ? timeseries.revenueQ : null;
  const wert = (x) => (x && typeof x === 'object' && 'value' in x ? x.value : x);
  // Codex R22 (04.11.2026): quarters kept only as the proof that a firm has revenue (lib/annual-pairs.js, no annual revenue)
  // are no evidence points once the series is past the age limit; the same decision as growth and acceleration.
  const endsRoh = Array.isArray(timeseries.revenueQEnds) ? timeseries.revenueQEnds : [];
  const neuestes = roh === null ? null : endsRoh.filter((d, i) => typeof d === 'string' && Number.isFinite(wert(roh[i]))).sort().at(-1);
  if (neuestes && staleReason('quarter', neuestes)) return { qPunkte: 0, qSpanTage: null };
  const qPunkte = roh === null ? null : roh.filter((x) => Number.isFinite(wert(x))).length;
  const ends = Array.isArray(timeseries.revenueQEnds)
    ? timeseries.revenueQEnds.map((d) => Date.parse(d)).filter((t) => Number.isFinite(t))
    : [];
  const qSpanTage = qPunkte !== 0 && ends.length ? Math.round((Math.max(...ends) - Math.min(...ends)) / 86400000) : null;
  return { qPunkte, qSpanTage };
}

// Anwender fuer die zwei GESCORTEN Mapper. survival-Zeilen bekommen die Felder bewusst
// nicht: sie tragen nie ein coverageAxes, haben also keine Beleg-Behauptung zu stuetzen.
function ergaenzeBelegpunkte(out, snapshotStore = 'main') {
  const p = snapAbleitungenFuer(out.ticker, snapshotStore).punkte;
  out.qPunkte = p.qPunkte;
  out.qSpanTage = p.qSpanTage;
  return out;
}

// ---- valueFlags (Tag 1401, value-gate PR3) ------------------------------------------
// A row whose ticker has an OPEN item in data-health/value-open-items.json (written earlier in
// the same run by the step "Value open-items (factor 3, sticky)") carries valueFlags, one entry per
// open cell. It only MARKS the row: no value is blanked or changed (owner decision 01.10.2026), a
// row without an open item carries no key. Loaded once by build(); a missing or unreadable file
// means no flags and a ::warning:: line, never a failed export (lib/value-open-items.js).
// Mappers called directly (tests, other scripts) see no flags until ladeValueFlags() ran.
const VALUE_OPEN_ITEMS_FILE = path.join(ROOT, 'data-health', 'value-open-items.json');
let _valueFlags = new Map();
// day: the run day (UTC, as the open-items step stamps updatedFor); a list for another day warns.
function ladeValueFlags(file = VALUE_OPEN_ITEMS_FILE, warn = console.warn, day = null) {
  _valueFlags = readValueFlags(file, warn, day);
  return _valueFlags.size;
}

// Shadow reports are repository inputs: missing or malformed tables must throw.
let _dupIssuerShadow = null;
let _homeListing = null; // brief sd-dup: non-home ticker -> home ticker, same table load
function ladeDupIssuerShadowTable(file) {
  const table = loadDupIssuerShadowTable(file);
  _dupIssuerShadow = secondaryIndex(table);
  _homeListing = homeListingIndex(table);
  return _dupIssuerShadow.size;
}

// Ein Anwender fuer alle drei Zeilen-Mapper — drei Kopien derselben Regel laufen auseinander.
/**
 * Why a row's market cap disqualifies it from the export, without side effects.
 * @param {{ticker: string}} row Engine row. @param {string} [snapshotStore] main|smallcap. @param {number} [floor] USD floor.
 * @returns {string|null} German reason, or null when the row stays.
 */
function marketCapVerwerfGrund(row, snapshotStore = 'main', floor) {
  const evidence = snapAbleitungenFuer(row.ticker, snapshotStore);
  const minimum = floor ?? (snapshotStore === 'smallcap' ? require('../configs/market-cap-floors.json').smallcapUsd : marketCapGuard.marketCapFloor());
  return evidence.marketCapRejected || (Number.isFinite(evidence.correctedMarketCap) && evidence.correctedMarketCap < minimum
    ? `Belegter Börsenwert ${evidence.correctedMarketCap} USD liegt unter der Mindestgröße ${minimum} USD.` : null);
}

function verwerfeMarketCap(row, snapshotStore = 'main', floor) {
  const reason = marketCapVerwerfGrund(row, snapshotStore, floor);
  if (!reason) return false;
  _mcapVerworfen++;
  console.error(`::error::${row.ticker}: Exportzeile verworfen. ${reason}`);
  return true;
}

function ergaenzeWaehrungsbeleg(out, snapshotStore = 'main') {
  // Direct mapper callers share the same cached table as the production build.
  if (_dupIssuerShadow === null) ladeDupIssuerShadowTable();
  applyDupIssuerShadow(out, _dupIssuerShadow);
  // Additive, optional field (docs/findash-export-v1.md); lamps stay closed keys the consumer knows.
  const reasons = snapAbleitungenFuer(out.ticker, snapshotStore).financialReasons;
  if (reasons.length) out.financialDataReasons = reasons;
  const checkedCap = snapAbleitungenFuer(out.ticker, snapshotStore).marketCapGuard;
  if (checkedCap && out.marketCap !== checkedCap.value) {
    out.marketCap = Number.isFinite(checkedCap.value) ? checkedCap.value : null;
    // An old pre-scoring file must not retain its false size classification.
    out.mcapBand = null;
    out.mcapKlasse = null;
  }
  const flags = _valueFlags.get(out.ticker);
  if (flags) out.valueFlags = flags.map((f) => ({ ...f, labels: f.labels.slice() }));
  const beleg = waehrungsbelegFuer(out.ticker, snapshotStore);
  // Die Einheit des Feldes, nicht die Einheit des Werts: marketCap ist im v1-Vertrag
  // IMMER USD. Bisher stand das nur in der Doku und war fuer den Konsumenten nicht lesbar.
  out.marketCapCurrency = 'USD';
  out.tradingFxRateApplied = beleg.rate;
  if (out.marketCap !== null && out.marketCap !== undefined) {
    _mcapGeprueft++;
    if (!beleg.ok) {
      _mcapGenullt++;
      out.marketCap = null;
      // Same rule as the guard branch above: a nulled size must not keep its size class.
      out.mcapBand = null;
      out.mcapKlasse = null;
    }
  }
  return out;
}

function waehrungsWaechterBilanz() {
  return { geprueft: _mcapGeprueft, genullt: _mcapGenullt, verworfen: _mcapVerworfen };
}
// 19.08.: einziger Aufrufer ist buildFullBoards — die Vollkohorten-Zeilen werden normal
// geprueft und genullt, zaehlen aber NICHT in die 25-%-Abbruchquote (die auf den gekappten
// Listen gemessen wurde). Kein allgemeiner Setter-Missbrauch: wer die Bilanz sonst
// zuruecksetzt, blendet den Waechter.
function setzeWaehrungsWaechterBilanz(b) {
  _mcapGeprueft = b.geprueft;
  _mcapGenullt = b.genullt;
}
// Nach dem Bau: melden und bei Massen-Nullung abbrechen statt ein halbblindes Board
// auszuliefern.
// Reine Schwellen-Entscheidung (exportiert, damit der Waechter sie AUSFUEHREN kann).
function waehrungsWaechterUrteil(geprueft, genullt, stopp = NULL_ANTEIL_STOPP) {
  if (!geprueft) return { anteil: 0, abbruch: false };
  const anteil = genullt / geprueft;
  return { anteil, abbruch: anteil > stopp };
}
function waehrungsWaechterAbschluss(log = console.warn, stopp = NULL_ANTEIL_STOPP) {
  const u = waehrungsWaechterUrteil(_mcapGeprueft, _mcapGenullt, stopp);
  if (_mcapGenullt > 0) {
    log('::warning::Waehrungs-Waechter: ' + _mcapGenullt + ' von ' + _mcapGeprueft +
      ' Zeilen ohne nachgewiesene Handelskurs-Umrechnung — marketCap auf null gesetzt (' +
      (u.anteil * 100).toFixed(1) + ' %)');
  }
  return { ...u, verworfen: _mcapVerworfen };
}

function normalizeName(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized || null;
}

// ---- Belegbarkeits-Gate (18.08.2026) -------------------------------------
// BEFUND (_BEFUND-BOARDQUALITAET-2026-08-18.md, Vintage 2026-08-16): 21 von ~40 Top-20-Zeilen
// des Finanzwerte-Boards ruhen auf 3-4 von 7 Messachsen — darunter geschlossene Fonds (GGN
// Rang 6; NXP = Nuveen Rang 7, Kuerzel-Kollision mit NXP Semiconductors), ein Hedgefonds
// (BHMU.L Rang 14) und Holdings. Fehlt eine Achse, wird ueber die verbleibenden renormiert;
// auf 3 Achsen genuegt zufaelliges Gutaussehen fuer Rohwerte um 97-99. Die halbe Rangliste
// ist dann keine Firmenrangliste mehr.
//
// KEIN Typ-Filter (Entscheid 18.08.): jedes Fonds-Erkennungsmerkmal hat GEMESSENE
// Kollateralschaeden — quoteType ist blind (Yahoo fuehrt CEFs als EQUITY), Branche
// "Asset Management" traefe BlackRock/Blackstone/KKR, Mitarbeiterzahl killt MCX.BO (Rang 1)
// und Rasan/8313.SR (Rang 2).
//
// STATTDESSEN das Belegbarkeits-Gate: wer weniger als RANK_MIN_AXES belegte Achsen hat,
// bekommt KEINEN Rang — bleibt aber sichtbar, mit Score und mit dem Grund (Feld rankGrund).
// Es wird nichts geloescht und nichts umsortiert; nur die Rangnummer entfaellt.
//
// WARUM 4 UND NICHT 5: gemessen an board-history/2026-08-16 (8.989 gescorte Zeilen) trifft
// die 4er-Schwelle 253 Zeilen (2,8 %) — alle acht Problemfaelle und die komplette Fonds-
// Schicht, waehrend die Schutznamen QXO 7/7, LQDA 7/7, ONDS 8/8, NBIS 7/7 sowie MCX.BO 5/7
// und Rasan 7/7 ihren Rang behalten. Eine 5er-Schwelle wuerde zusaetzlich Schwab, Nomura
// (NMR), FRVO (Rang 3), IDYA (Rang 13) und 127 weitere ECHTE Firmen den Rang kosten;
// financials verloere 53 % seiner gerankten Zeilen. Die 4 ist der Punkt, an dem das Gate
// noch fast nur Nicht-Firmen trifft.
//
// DEKLARIERTES, BEKANNTES LOCH: CBDG.PA (Compagnie du Cambodge, Holding) hat exakt 4 Achsen
// und behaelt seinen Rang. Das ist GEWOLLT, kein Versehen. Wer das spaeter "repariert",
// zahlt dafuer die 127 Fehlschuesse der 5er-Schwelle — die Entscheidung ist gemessen, nicht
// vergessen.
const { RANK_MIN_AXES, RANK_GATE_MIN_NENNER } = require('../lib/home-listing.js'); // 4 and 7, one source with the issuer dedup (Codex R23)
// Das Gate wurde auf den BRANCHEN-Formeln gemessen (7 bzw. 8 gewichtete Achsen). QC-Boards
// (src/scoring/formulas/quality) fuehren nur 5 gewichtete Achsen — dieselbe ABSOLUTE Schwelle
// waere dort eine andere, nie gemessene Regel (4 von 5 = 80 % statt 4 von 7 = 57 %). Deshalb
// greift das Gate erst ab dieser Achsenzahl im NENNER. QC bleibt unberuehrt, bis jemand die
// Wirkung dort misst; waechst eine QC-Formel je auf 7 Achsen, greift es automatisch mit.
// Anteil entrangter Zeilen je Liste, ab dem der Bau laut meldet — das vorab deklarierte
// Scheiternskriterium ("ein Board ueber 40 % heisst: zu scharf") als laufender Waechter.
// Gemessenes Maximum am 16.08.: financials/profitable 36,4 %. Ohne diese Meldung waere ein
// flaechiger Coverage-Einbruch ein STILLER Total-Entrangungs-Unfall.
const RANK_GATE_WARN_ANTEIL = 0.4;

// "n/m" -> {n, m}; alles andere -> null. Konsumiert nur, rechnet nichts nach: coverageAxes
// entsteht in src/scoring/score.js (versiegelt, GQS-00/F-16) und wird hier gelesen.
function belegteAchsen(coverageAxes) {
  const m = typeof coverageAxes === 'string' && coverageAxes.match(/^(\d+)\/(\d+)$/);
  if (!m) return null;
  const n = Number(m[1]);
  const nenner = Number(m[2]);
  // HAERTUNG (Reviewer-Befund 18.08., MITTEL): die Regex allein laesst inhaltlichen Unsinn
  // durch. "0/0" und "9/7" sind regex-gueltig, ergaben aber { n:0, m:0 } bzw. { n:9, m:7 } —
  // und liefen damit in rangGrund() auf den QC-Zweig (m < RANK_GATE_MIN_NENNER) bzw. auf
  // "n >= RANK_MIN_AXES", also beide Male auf **null = 'Rang steht ihr zu'**. Eine Zeile mit
  // kaputter Abdeckungsangabe haette so still einen Rang bekommen statt 'coverageUnbekannt'.
  //
  // Heute kann das nicht entstehen: der Nenner ist die feste Achsenzahl der Formel (7, bei
  // tech-hardware 8, bei QC 5) — nachgesehen in allen 14 Branchen-Formeln plus quality/ und
  // smallcap/. Der Pfad ist tot, NICHT ausnutzbar.
  //
  // Gehaertet wird er trotzdem, und zwar aus einem Grund, der nichts mit heute zu tun hat:
  // coverageAxes ueberquert eine Serialisierungsgrenze (JSON) zwischen dem VERSIEGELTEN
  // src/scoring/ und diesem Skript. Ein kuenftiger Fehler dort, ein Hand-Edit oder eine
  // Migration wuerde hier ueber Rang-Vergabe entscheiden, ohne dass irgendetwas auffaellt.
  // Genau diese Klasse — stille Fehlklassifikation an einer Wertgrenze statt sichtbarem
  // Fehlschlag — ist die teuerste in diesem Projekt.
  return (nenner > 0 && n <= nenner) ? { n, m: nenner } : null;
}
// Grund, warum eine GESCORTE Zeile keinen Rang traegt — null heisst "Rang steht ihr zu".
// FEHLENDES/unlesbares coverageAxes ist bewusst KEIN Freifahrtschein: ohne Beleg kein Rang
// ('coverageUnbekannt'). Durchwinken hiesse, genau die Zeilen zu ranken, ueber deren
// Datenlage nichts bekannt ist — das Gegenteil des Zwecks. Still verworfen wird sie ebenso
// wenig: sie bleibt mit Score in der Liste, traegt ihren eigenen, von 'zuWenigBelegteAchsen'
// UNTERSCHEIDBAREN Grund und zaehlt in die Melde-Quote (RANK_GATE_WARN_ANTEIL).
// Survival-Zeilen sind nie gescort und tragen coverageAxes nie — sie laufen NICHT durch
// dieses Gate (s. buildSurvival/validateSurvivalRow), sonst haetten sie geschlossen alle 101
// ihren Runway-Rang verloren.
// ranking: rankableTickers of the ranking the row stands in (for a short list: its full
// board, across both tracks). Without it (single-row callers) only the coverage reasons are decided.
function rangGrund(row, ranking) {
  const a = belegteAchsen(row && row.coverageAxes);
  if (!a) return 'coverageUnbekannt';
  // QC-Formel (Nenner < RANK_GATE_MIN_NENNER): nie gemessen, nie gegated
  if (a.m >= RANK_GATE_MIN_NENNER && a.n < RANK_MIN_AXES) return 'zuWenigBelegteAchsen';
  // Brief sd-dup (18.10.2026): no firm twice in a ranking. A listing that is not the hand table's
  // home listing keeps its row and data but holds no rank when the home listing can hold one in the
  // same ranking (all scored boards, incl. quality/ and smallcap/; survival never passes this
  // gate). When the home listing is absent or fails the coverage gate above, the issuer's first
  // listing in table order that passes it carries the rank. Existing reasons take precedence.
  if (!ranking) return null;
  if (_homeListing === null) ladeDupIssuerShadowTable();
  return dupIssuerRankGrund(row && row.ticker, _homeListing, ranking);
}
// The tickers that can hold a rank by the coverage gate. The one source of every ranking set, for builder and
// validator: a listing without a rank of its own must not take the rank of another listing of its issuer
// (the issuer dedup in src/scoring/score.js asks the same first, key keinRang).
const rankableTickers = (rows) => new Set((rows || []).filter((r) => r && !rangGrund(r)).map((r) => r.ticker));
// The rankings option of a short list, from its full cohort: engine rows when building, the written full board in --check.
const cohortRankings = (board) => Object.fromEntries(COHORT_TRACKS.map((track) => [track, rankableTickers(board[track])]));
// One issuer per board, including both size lists; supplied full-cohort sets also cover capped rows.
function boardRanking(board, rankings) {
  return new Set(COHORT_TRACKS.flatMap(track => [...(rankings?.[track] || rankableTickers([
    ...listOrEmpty(board[track]), ...listOrEmpty(board[track + 'Smallcap']),
  ]))]));
}
// Builder side of boardRanking: a row the mapper drops for its market cap is not in the written file, so the
// second listing keeps the rank. The validator derives the same set from the file. Same store and floor as the mapper.
function writtenRanking(board, rankings, snapshotStore, floor) {
  return new Set([...boardRanking(board, rankings)].filter(ticker => !marketCapVerwerfGrund({ ticker }, snapshotStore, floor)));
}
// Vergibt die Raenge EINER score-desc-Liste: eine gegatete Zeile bekommt rank:null + Grund
// und verbraucht KEINE Rangnummer — die uebrigen bleiben dadurch luecken- und sprungfrei
// 1..k. Sie behaelt ihre Array-Position (Score-Ordnung bleibt lesbar) und ihren Score.
// opts.warn === false schaltet NUR die Melde-Quote ab, nie die Rangvergabe. Gebraucht von
// den Vollboards (19.08.): die 40-%-Schwelle wurde auf den GEKAPPTEN Listen gemessen
// (Maximum 16.08.: financials/profitable 36,4 %). Im Tail einer Vollkohorte ist duenne
// Abdeckung der Normalfall, nicht der Alarm — dort gerechnet, feuerte die Warnung ab der
// ersten Nacht auf fast jedem Board und niemand laese sie mehr. Alarm-Ermuedung ist ein
// echter Schaden, und eine Schwelle auf einer nie gemessenen Grundgesamtheit ist keine
// Schwelle. Die gekappten Listen behalten sie unveraendert (Pruefung 7b im Waechter).
// opts.ranking: rankableTickers of the whole ranking (boards pass both full cohort tracks);
// default is the list itself.
function vergebeRaenge(rows, wo, opts = {}) {
  let rang = 0, entrangt = 0;
  const ranking = opts.ranking || rankableTickers(rows);
  for (const row of rows) {
    const grund = rangGrund(row, ranking);
    if (grund) { row.rank = null; row.rankGrund = grund; entrangt++; }
    else { row.rank = ++rang; row.rankGrund = null; }
  }
  if (opts.warn !== false && rows.length && entrangt / rows.length > RANK_GATE_WARN_ANTEIL) {
    console.warn('::warning::Belegbarkeits-Gate: ' + wo + ' verliert ' + entrangt + ' von ' +
      rows.length + ' Raengen (' + (100 * entrangt / rows.length).toFixed(1) + ' %) — ueber ' +
      (RANK_GATE_WARN_ANTEIL * 100) + ' %. Entweder ist die Datenlage eingebrochen oder die ' +
      'Schwelle (' + RANK_MIN_AXES + ' Achsen) ist fuer dieses Board zu scharf.');
  }
  return rows;
}

// ---- row mappers ---------------------------------------------------------
// Copy ONLY real engine fields. `rank` is derived = 1-based array index (score-desc;
// survival runway-desc). currency/profitTier/ipoYear are RESERVED (1.2) — NOT
// fabricated; consumers treat absent as "not available".

// ---- Skalen-Deckel (19.08.2026) --------------------------------------------------------
// BEFUND (_BEFUND-BOARDQUALITAET-2026-08-18.md, Vintage 2026-08-16): drei Zeilen tragen einen
// Score ueber 100 (278470.KS 101,0 · CUPID.NS 100,6 · ZEAL.CO 100,1). Der Score ist als
// 0-100-Skala gemeint; der Wachstums-Bonus in src/scoring/score.js hebt strukturell bis
// Faktor 1,05 (96,2 x 1,05 = 101,0). Karl liest '101' auf Platz 1 und 2 seines Boards.
//
// WARUM DER DECKEL HIER STEHT UND NICHT IN score.js — das ist die eigentliche Entscheidung:
// Math.min(100, ...) VOR der Sortierung macht aus 101,0 und 100,6 zwei exakte Gleichstaende.
// Dann entschiede der Ticker-Tie-Break ueber Platz 1 und 2 — der Deckel wuerde Raenge
// verschieben. Hier ist der Rang bereits vergeben und POSITIONAL (rank: i + 1), also kann er
// per Konstruktion keinen Rang aendern. Der versiegelte Ort waere auch der schlechtere.
//
// Deshalb ist das KEIN F-16-Fall: src/scoring/ bleibt unberuehrt, gedeckelt wird die AUSGABE.
// Nach dem Fall der Formel-Sperre ausdruecklich NICHT nachziehen: kein zweiter Deckel in
// score.js. Der Bonus ist gerichtlich bestaetigt, der Skalenbruch ist ein Ausgabe-Problem.
//
// SCHEITERNSKRITERIUM (vorab deklariert): liegen mehr als 10 Zeilen (0,1 %) eines Vintages
// exakt auf 100,0, maskiert der Deckel echte Skaleninflation — dann geht der Fall mit Zahlen
// in den Gauntlet. Stand 19.08.: 2 Zeilen = 0,02 %.
const SCORE_MAX = 100;
function gedeckelt(score) {
  return typeof score === 'number' && Number.isFinite(score) ? Math.min(SCORE_MAX, score) : score;
}

function applyOverviewHold(out, snapshotStore) {
  const flat = Object.hasOwn(out, 'overviewKind');
  if ((flat ? out.overviewKind : out.overview?.kind) !== 'gp') return out;
  // P159b made the snapshot cache store-aware, so the hold reads the row's own store.
  const hold = snapAbleitungenFuer(out.ticker, snapshotStore === 'smallcap' ? 'smallcap' : 'main').overviewHold;
  const value = flat ? out.overviewValue : out.overview.value;
  // A newer snapshot must not release an older, mismatching engine row.
  if (!hold || (Number.isFinite(hold.expectedValue) && value === hold.expectedValue)) return out;
  if (flat) out.overviewValue = null;
  else out.overview.value = null;
  // A held value has no label, comparison or shadow value either (P267: no shadow refills a held field).
  if (Object.hasOwn(out, 'overviewPeriod')) out.overviewPeriod = { basis: 'none', periodEnd: null, priorPeriodEnd: null, reason: hold.reason };
  if (Object.hasOwn(out, 'overviewValueLegacy')) out.overviewValueLegacy = null;
  if (Object.hasOwn(out, 'overviewPeriodLegacy')) out.overviewPeriodLegacy = null;
  if (out.g31OverviewShadow) out.g31OverviewShadow = { value: null, reason: hold.reason };
  if (Object.hasOwn(out, 'newerPeriod')) setNewerPeriod(out, snapAbleitungenFuer(out.ticker, snapshotStore === 'smallcap' ? 'smallcap' : 'main').newerPeriodFacts);
  out.financialDataReasons = [...new Set([...(out.financialDataReasons || []), hold.reason])];
  return out;
}

function mapBoardRow(r, i, snapshotStore, marketCapFloor) {
  if (verwerfeMarketCap(r, snapshotStore, marketCapFloor)) return null;
  const out = {
    rank: i + 1,           // derived: list is score-desc, rank = index+1 — vergebeRaenge()
    rankGrund: null,       // ueberschreibt beides, wenn das Belegbarkeits-Gate greift
    rankGrundShadow: rankGrundShadowFor(r.ticker), // SHADOW only; never used by the ranking gate.
    ticker: r.ticker,
    ...rowMark(),
    score: gedeckelt(r.score),        // round1 display score (sort determinism was internal _raw)
    ...(Object.hasOwn(r, 'scoreCycleLegacy') ? { scoreCycleLegacy: gedeckelt(r.scoreCycleLegacy) } : {}),
    track: r.track,        // 'profitable' | 'unprofitable'
    lamps: r.lamps || [],
    ...(r.lampsUnjudged?.length ? { lampsUnjudged: r.lampsUnjudged } : {}), // lamps.js unjudgedLamps(); absent = nothing open
    overview: r.overview == null ? null : {
      kind: r.overview.kind,           // 'gp'|'revenue-badge'|'ffo-badge'|'runway-badge'
      value: r.overview.value,         // number|null, CAN be negative (YoY shrink)
      companion: r.overview.companion, // number|null (Rule-of-X companion)
      ...(r.overview.companionNote && { companionNote: r.overview.companionNote }), // which margin is in it, or why it is empty (W17_MARGIN_GAP)
    },
    overviewPeriod: r.overview == null ? null : r.overview.period ?? null, // P267: label of exactly this value (trailing key)
  };
  for (const k of ROW_FIELDS) out[k] = k === 'name' ? normalizeName(r[k]) : (r[k] === undefined ? null : r[k]);
  if (r.profitState) out.profitState = r.profitState; // W17: loss of the year and newest quarter, only in a run on official figures
  if (r.quarterJump) out.quarterJump = r.quarterJump; // W17: the newest quarter jumps and is proven; its words stand here, not in lamps
  out.ath = athFor(r.ticker); // 2.2: ATH-Anzeige (null wenn nicht geseedet/Split-Wächter)
  if (typeof kartenFelder === 'function') Object.assign(out, kartenFelder(r.ticker, snapshotStore)); // card contract 23.11.
  refuseMeasured(r);
  for (const k of ['cycleYears', 'cycleOpen']) if (r[k] !== undefined) out[k] = r[k]; // W17: only in a run on official figures
  ergaenzeBelegpunkte(out, snapshotStore); // 29.08.: Belegpunkte neben der Coverage-Behauptung
  // W8: ffoReason/revGrowthReason right after the growth fields, before the P88 and G31 shadow keys (both stay last);
  // inert (identity) in isolated legacy mappers that lack the helper, like g31Last below.
  const mapped = applyOverviewHold(ergaenzeMarketCapClassesShadow((typeof ergaenzeTextGruende === 'function' ? ergaenzeTextGruende : (row) => row)(ergaenzeWachstumsBasis(ergaenzeWaehrungsbeleg(out, snapshotStore), snapshotStore === 'smallcap' ? 'smallcap' : 'main'), snapshotStore), snapshotStore === 'smallcap' ? 'smallcap' : 'main'), snapshotStore);
  const last = typeof g31Last === 'function' ? g31Last(mapped) : mapped; // Optional shadows stay inert in isolated legacy mappers.
  return typeof newerPeriodLast === 'function' ? newerPeriodLast(last) : last;
}

function mapOverviewRow(r, i, snapshotStore, marketCapFloor) {
  if (verwerfeMarketCap(r, snapshotStore, marketCapFloor)) return null;
  const out = {
    rank: i + 1,
    rankGrund: null,            // 18.08.: gesetzt von vergebeRaenge(), s. Belegbarkeits-Gate
    rankGrundShadow: rankGrundShadowFor(r.ticker), // SHADOW only; scores and ranks stay unchanged.
    ticker: r.ticker,
    formulaId: r.formulaId,     // branch id — only present in the flat overview feed
    track: r.track,
    ...rowMark(),
    score: gedeckelt(r.score),
    ...(Object.hasOwn(r, 'scoreCycleLegacy') ? { scoreCycleLegacy: gedeckelt(r.scoreCycleLegacy) } : {}),
    overviewKind: r.overviewKind,           // FLAT here, NOT nested (mirrors engine)
    overviewValue: r.overviewValue,         // number|null, CAN be negative
    overviewCompanion: r.overviewCompanion, // number|null
    lamps: r.lamps || [],
    ...(r.lampsUnjudged?.length ? { lampsUnjudged: r.lampsUnjudged } : {}), // lamps.js unjudgedLamps(); absent = nothing open
    ...(r.overviewCompanionNote && { overviewCompanionNote: r.overviewCompanionNote }),
    overviewPeriod: r.overviewPeriod ?? null, // P267: label of exactly this value (trailing key)
  };
  for (const k of ROW_FIELDS) out[k] = k === 'name' ? normalizeName(r[k]) : (r[k] === undefined ? null : r[k]);
  if (r.profitState) out.profitState = r.profitState; // W17: loss of the year and newest quarter, only in a run on official figures
  if (r.quarterJump) out.quarterJump = r.quarterJump; // W17: the newest quarter jumps and is proven; its words stand here, not in lamps
  out.ath = athFor(r.ticker); // 2.2
  if (typeof kartenFelder === 'function') Object.assign(out, kartenFelder(r.ticker, snapshotStore)); // card contract 23.11.
  refuseMeasured(r);
  for (const k of ['cycleYears', 'cycleOpen']) if (r[k] !== undefined) out[k] = r[k]; // W17: only in a run on official figures
  ergaenzeBelegpunkte(out, snapshotStore); // 29.08.: s. mapBoardRow
  const mapped = applyOverviewHold(ergaenzeMarketCapClassesShadow((typeof ergaenzeTextGruende === 'function' ? ergaenzeTextGruende : (row) => row)(ergaenzeWachstumsBasis(ergaenzeWaehrungsbeleg(out, snapshotStore), snapshotStore === 'smallcap' ? 'smallcap' : 'main'), snapshotStore), snapshotStore === 'smallcap' ? 'smallcap' : 'main'), snapshotStore);
  const last = typeof g31Last === 'function' ? g31Last(mapped) : mapped; // Optional shadows stay inert in isolated legacy mappers.
  return typeof newerPeriodLast === 'function' ? newerPeriodLast(last) : last;
}

function mapSurvivalRow(r, i) {
  if (verwerfeMarketCap(r)) return null;
  // pre-revenue names never scored: no score/track/overview.kind. runwayQuarters
  // (9999 sentinel = quasi-infinite runway) is the sort key, runway-desc nulls-last.
  const out = {
    rank: i + 1,
    rankGrund: null,   // survival laeuft NIE durch das Belegbarkeits-Gate (nie gescort)
    ticker: r.ticker,
    runwayQuarters: r.runwayQuarters,  // number|null, 9999 = inf-runway sentinel
    runwayBasis: r.runwayBasis ?? null, // RUNWAY_BASES; 'unproven' = figure withheld
    lamps: r.lamps || [],
    ...(r.lampsUnjudged?.length ? { lampsUnjudged: r.lampsUnjudged } : {}), // lamps.js unjudgedLamps(); absent = nothing open
  };
  for (const k of ROW_FIELDS) out[k] = k === 'name' ? normalizeName(r[k]) : (r[k] === undefined ? null : r[k]);
  if (r.profitState) out.profitState = r.profitState; // W17: loss of the year and newest quarter, only in a run on official figures
  if (r.quarterJump) out.quarterJump = r.quarterJump; // W17: the newest quarter jumps and is proven; its words stand here, not in lamps
  out.ath = athFor(r.ticker); // 2.2
  if (typeof kartenFelder === 'function') Object.assign(out, kartenFelder(r.ticker, 'main')); // card contract 23.11.
  return ergaenzeMarketCapClassesShadow(ergaenzeWachstumsBasis(ergaenzeWaehrungsbeleg(out), 'main')); // P88 additive shadow, last keys.
}

// ---- build ---------------------------------------------------------------
// opts.srcDir  — Quellverzeichnis (Default outputs/hypergrowth/; die Vollboards reichen
//                outputs/hypergrowth/full/ herein). Sonst ist alles identisch: dieselben
//                Mapper, dieselbe Rangvergabe, dieselbe Schema-Huelle.
// opts.rangOpts — an vergebeRaenge durchgereicht ({warn:false} fuer die Vollboards).
// opts.rankings — cohortRankings of the full cohort (short lists, brief sd-dup).
// opts.deliveryMode / cohortCounts - T194 delivery disclosure for production HG boards.
//                Generic callers can omit both and retain the legacy reusable seam.
function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

function cohortDeliveryFor(id, board, mode, counts) {
  if (!['topN', 'full'].includes(mode)) {
    throw new Error(`[findash-export] ${id}: unsupported cohort delivery mode ${JSON.stringify(mode)}`);
  }
  const isFull = mode === 'full';
  const delivery = {
    cap: isFull ? null : BOARD_TRACK_CAP,
    fullBoard: isFull ? null : `full/${id}.json`,
  };
  for (const track of COHORT_TRACKS) {
    if (!Array.isArray(board && board[track])) {
      throw new Error(`[findash-export] ${id}.${track}: board track is not an array`);
    }
    const delivered = board[track].length;
    const suppliedTotal = counts && counts[track];
    // The production build always supplies index.json counts. The fallback exists only
    // for the established hermetic buildFullBoards seam, whose input is already the
    // complete full/ source; it derives the descriptor from that complete fixture array.
    const total = suppliedTotal === undefined && isFull ? delivered : suppliedTotal;
    if (!isNonNegativeInteger(total)) {
      throw new Error(`[findash-export] ${id}.${track}: invalid full-cohort count ${JSON.stringify(total)}`);
    }
    if (total < delivered) {
      throw new Error(`[findash-export] ${id}.${track}: delivered ${delivered} exceeds full-cohort count ${total}`);
    }
    const expectedDelivered = isFull ? total : Math.min(total, BOARD_TRACK_CAP);
    if (delivered !== expectedDelivered) {
      throw new Error(`[findash-export] ${id}.${track}: delivered ${delivered}, expected ${expectedDelivered} for ${mode}`);
    }
    delivery[track] = { delivered, total, truncated: total > delivered };
  }
  return delivery;
}

function buildBoard(id, coverage, opts = {}) {
  const srcDir = opts.srcDir || HG_DIR;
  const rangOpts = opts.rangOpts;
  const b = opts.sourceBoard || readJSON(path.join(srcDir, id + '.json'));
  const ranking = writtenRanking(b, opts.rankings);
  const board = {
    schema: SCHEMA, ...fileMark(),
    generated_at: new Date().toISOString(),
    branch: id,
    boardStatus: boardStatusOf(id),                 // 'core' (Court-PASSED) | 'diagnostic' (unbewiesen, 2.1)
    coverage,                                       // {status,degraded,blocked,coverage_pct} | null
    mcapBounds: readMcapBounds(),                   // [p20,p40,p60,p80] USD | null — macht mcapBand lesbar
    profitable: vergebeRaenge((b.profitable || []).map(mapBoardRow).filter(Boolean).map(mitAnnualPairsSchatten).map(mitFcfSchatten(id)), (opts.label || id) + '.profitable', { ...rangOpts, ranking }),
    unprofitable: vergebeRaenge((b.unprofitable || []).map(mapBoardRow).filter(Boolean).map(mitAnnualPairsSchatten).map(mitFcfSchatten(id)), (opts.label || id) + '.unprofitable', { ...rangOpts, ranking }),
  };
  if (opts.deliveryMode) {
    board.cohortDelivery = cohortDeliveryFor(id, board, opts.deliveryMode, opts.cohortCounts);
  }
  return board;
}

// ---- W21 small-cap split (draft, switch W21_SMALLCAP_SPLIT=1, off by default) -----------------
// Activation point 10 (19.12.2026): each split head names how many rows each list has after every cap and drop
// (rowsExpected), so --check and readers can tell a list that is short on purpose from one that lost rows on the way.
const SPLIT_LISTS = {
  overview: ['rows', 'rowsSmallcap'],
  board: ['profitable', 'unprofitable', 'profitableSmallcap', 'unprofitableSmallcap'],
};
function rowsExpectedOf(file, lists) {
  return Object.fromEntries(lists.map(k => [k, file[k].length]));
}
// The delivered length of every list must equal its rowsExpected; a missing or partial rowsExpected is refused.
function checkRowsExpected(mk, lists, label, errs) {
  const erw = mk.smallcapSplit && mk.smallcapSplit.rowsExpected;
  if (!erw || typeof erw !== 'object' || Array.isArray(erw)) { errs.push(`${label}: smallcapSplit.rowsExpected missing`); return; }
  for (const k of lists) {
    const n = Array.isArray(mk[k]) ? mk[k].length : null;
    if (!Number.isInteger(erw[k]) || erw[k] !== n) errs.push(`${label}.${k}: ${n} rows delivered, smallcapSplit.rowsExpected.${k}=${JSON.stringify(erw[k])}`);
  }
}
// The size class the export row WILL carry: the mapper nulls marketCap and mcapKlasse when the market cap
// guard corrected the value or the USD conversion is not proven (ergaenzeWaehrungsbeleg). The same function
// runs here on a throwaway row; its watchdog counters are restored so the 25 % stop counts real rows only.
function exportMcapKlasse(row) {
  const vorher = waehrungsWaechterBilanz();
  try {
    return ergaenzeWaehrungsbeleg({ ticker: row.ticker, marketCap: row.marketCap ?? null, mcapBand: null, mcapKlasse: row.mcapKlasse ?? null }).mcapKlasse ?? null;
  } finally {
    setzeWaehrungsWaechterBilanz(vorher);
  }
}

// Main lists without small caps and the small caps as their own lists, both cut from the FULL cohort
// before the cap. Same rows, same scores; each list gets its own ranks and its own cohortDelivery.
// The issuer rank rule looks at both full cohort tracks, as on the unsplit board.
function buildSplitBoard(id, coverage, source, rankings) {
  rankings = rankings || cohortRankings(source);
  const teile = Object.fromEntries(COHORT_TRACKS.map(track => [track, teileNachGroesse(source[track], exportMcapKlasse)]));
  const liste = (teil) => buildBoard(id, coverage, {
    label: teil === 'small' ? id + '.smallcap' : id, // W21: rank warnings name the list
    sourceBoard: Object.fromEntries(COHORT_TRACKS.map(track => [track, teile[track][teil].slice(0, BOARD_TRACK_CAP)])),
    rankings,
    deliveryMode: 'topN',
    cohortCounts: Object.fromEntries(COHORT_TRACKS.map(track => [track, teile[track][teil].length])),
  });
  const board = liste('main');
  const klein = liste('small');
  board.profitableSmallcap = klein.profitable;
  board.unprofitableSmallcap = klein.unprofitable;
  board.smallcapSplit = splitKopf({ cohortDelivery: klein.cohortDelivery,
    ohneKlasse: Object.fromEntries(COHORT_TRACKS.map(track => [track, teile[track].main.filter(r => exportMcapKlasse(r) === null).length])),
    rowsExpected: rowsExpectedOf(board, SPLIT_LISTS.board) });
  return board;
}

// Overview: the engine writes w21/overview-full.json (uncapped, not published) only with the switch on.
// Bound to the same run (Codex review 13.12.2026, rounds 1 and 2): the engine removes an older full overview
// on every run before it writes overview.json (lib/smallcap-split.js writeOverviewFiles), so a file present
// here was written by the run that wrote overview.json; a run with the switch off leaves none and the export
// stops. On top, the file carries the sha256 of those overview.json bytes and its head must equal
// overview.json row by row. A file copied in by hand from another run with the same first rows would pass the
// hash; that is outside the pipeline. The list length follows overview.json (engine topN x 2).
function buildSplitOverview(coverage, hgDir = HG_DIR) {
  const overviewBytes = fs.readFileSync(path.join(hgDir, 'overview.json'));
  const capped = JSON.parse(overviewBytes.toString('utf8'));
  const fremd = (warum) => new Error(`[findash-export] W21: w21/overview-full.json is not from the same run as overview.json (${warum}; stale or foreign file).`);
  const vollPfad = path.join(hgDir, 'w21', 'overview-full.json');
  if (!fs.existsSync(vollPfad)) throw fremd('missing: the engine ran without W21_SMALLCAP_SPLIT=1');
  const datei = readJSON(vollPfad);
  if (!datei || Array.isArray(datei) || !Array.isArray(datei.rows) || typeof datei.overviewSha256 !== 'string') throw fremd('no run binding');
  if (datei.overviewSha256 !== overviewBinding(overviewBytes)) throw fremd('overview.json hash differs');
  const voll = datei.rows;
  if (voll.length < capped.length || capped.some((r, i) => JSON.stringify(r) !== JSON.stringify(voll[i]))) throw fremd('head differs from overview.json');
  const { main, small } = teileNachGroesse(voll, exportMcapKlasse);
  const liste = (rows, wo) => vergebeRaenge(rows.slice(0, capped.length).map(mapOverviewRow).filter(Boolean).map(mitAnnualPairsSchatten).map(mitFcfSchatten(null)), wo);
  const bleibt = (r) => !marketCapVerwerfGrund(r); // totals: cohort before the cap, after the market cap discard
  const out = { schema: SCHEMA, ...fileMark(), generated_at: new Date().toISOString(), coverage, mcapBounds: readMcapBounds(),
    rows: liste(main, 'overview'), rowsSmallcap: liste(small, 'overview.smallcap') };
  out.smallcapSplit = splitKopf({ rowsTotal: main.filter(bleibt).length, rowsSmallcapTotal: small.filter(bleibt).length,
    ohneKlasse: main.filter((r) => bleibt(r) && exportMcapKlasse(r) === null).length, rowsExpected: rowsExpectedOf(out, SPLIT_LISTS.overview) });
  return out;
}

// W21 draft: any of the new fields turns the split checks on, and a file carrying only some of them is refused.
// Codex review 14.12.2026 (new cycle, round 1, P2): gated on the head alone, small-cap rows without a head went unchecked.
const SPLIT_FIELDS = {
  overview: ['smallcapSplit', 'rowsSmallcap'],
  board: ['smallcapSplit', 'profitableSmallcap', 'unprofitableSmallcap'],
};
function splitPresent(mk, fields, label, errs) {
  const present = fields.filter(k => k in mk);
  if (!present.length) return false;
  if (present.length < fields.length) {
    errs.push(`${label}: W21 split fields incomplete (present: ${present.join(', ')}; missing: ${fields.filter(k => !(k in mk)).join(', ')})`);
  }
  for (const k of present) if (k !== 'smallcapSplit' && !Array.isArray(mk[k])) errs.push(`${label}: ${k} not array`);
  if ('smallcapSplit' in mk && (!mk.smallcapSplit || typeof mk.smallcapSplit !== 'object')) errs.push(`${label}: smallcapSplit not an object`);
  return true;
}
const listOrEmpty = x => (Array.isArray(x) ? x : []);

// Guard for every split file: no small cap on a main list, only small caps on a small-cap list, no ticker
// on both. Runs in --check; a file without any split field is not touched.
function checkSmallcapSplit(mainRows, smallRows, kind, errs) {
  if (!Array.isArray(smallRows)) { errs.push(`${kind}: smallcap list not array`); return; }
  const main = new Set();
  (mainRows || []).forEach((r, i) => { main.add(r && r.ticker); if (r && istSmallcap(r.mcapKlasse)) errs.push(`${kind}[${i}] ${r.ticker}: small cap on the main list`); });
  smallRows.forEach((r, i) => {
    if (!r || !istSmallcap(r.mcapKlasse)) errs.push(`${kind}.smallcap[${i}] ${r && r.ticker}: mcapKlasse ${JSON.stringify(r && r.mcapKlasse)} on the small-cap list`);
    if (r && main.has(r.ticker)) errs.push(`${kind}.smallcap[${i}] ${r.ticker}: also on the main list`);
  });
  checkRankSequence(smallRows, `${kind}.smallcap`, errs);
  checkScoreDescending(smallRows, `${kind}.smallcap`, errs);
}

// ---- Vollboards (19.08.2026) ---------------------------------------------------------
// Schreibt je Branche die UNGEKAPPTE Kohorte nach <OUT_DIR>/full/<id>.json, indent 0
// (maschinell nachgeladen, ~5x groesser als das gekappte Board — genau wie die Quelle in
// outputs/hypergrowth/full/, die run-screener.js ebenfalls kompakt schreibt).
//
// Rang-Paritaet ist KONSTRUKTIV garantiert, nicht gehofft: das gekappte Board ist das
// byte-gleiche topN-Praefix der full-Liste (bewiesen in tests/scoring/anchors.rank.test.js
// A8), und vergebeRaenge laeuft je Zeile sequenziell-deterministisch. Die ersten topN
// Zeilen beider Dateien sind deshalb tief gleich, inklusive rank — festgenagelt in
// tests/scoring/export-vollboard.test.js (Pruefung 3), nicht bloss angenommen.
//
// FEHLENDES full/-QUELLVERZEICHNIS IST EIN ABBRUCH, kein Optional-Zweig: der versiegelte
// run-screener.js legt es bei JEDEM Lauf an (mkdirSync + 13 writeJsonAtomic). Ist es weg,
// ist die Engine anomal gelaufen — und ein still leeres Vollboard sieht in findash exakt
// aus wie ein Board ohne Nachruecker. Das ist der teuerste Fehlerfall dieses Feeds.
//
// survival braucht kein full/: die Liste wird nie gekappt (flach, runway-desc).
function buildFullBoards(coverage, opts = {}) {
  const hgFullDir = opts.hgFullDir || HG_FULL_DIR;
  const outFullDir = opts.outFullDir || FULL_OUT_DIR;
  const cohortCounts = opts.cohortCounts;
  if (!fs.existsSync(hgFullDir)) {
    throw new Error('[findash-export] Vollkohorten-Quelle fehlt: ' + hgFullDir +
      ' — run-screener.js schreibt sie bei jedem Lauf (2.3-A8). Fehlt sie, ist der Scoring-Lauf ' +
      'anomal gelaufen; ein stumm leeres Vollboard waere von einem Board ohne Nachruecker nicht zu unterscheiden.');
  }
  // Reviewer-Befund 19.08. (MITTEL, reproduziert: 12 von 13 Dateien lagen nach einem Abbruch
  // im 13. Branch auf der Platte): Ziel-Verzeichnis VOR dem Schreiben leeren — dasselbe Muster,
  // das buildQuality/buildSmallcap seit Tag 348 fahren. Ohne das mischt ein abgebrochener Lauf
  // frische und stehen gebliebene Vollboards des Vorlaufs, und der naechste Blick sieht 13
  // Dateien, von denen einige aus einem anderen Vintage stammen. Ein Teil-Export nach einem
  // Wurf bleibt moeglich — er ist aber immer NUR aus diesem Lauf, und der Wurf macht die CI rot,
  // bevor irgendetwas deployt wird.
  fs.rmSync(outFullDir, { recursive: true, force: true });
  fs.mkdirSync(outFullDir, { recursive: true });
  const woptsRang = { warn: false }; // s. vergebeRaenge: Schwelle gilt fuer die gekappten Listen
  // Die Bilanz des Waehrungs-Waechters (Abbruch ab 25 % genullter Groessen) wurde ebenfalls
  // auf den gekappten Listen gemessen. Die ~7.000 zusaetzlichen Tail-Zeilen gehoeren NICHT
  // in denselben Nenner — sonst entschiede ein Zusatz-Feed ueber eine gemessene Abbruch-
  // grenze und koennte den ganzen Export kippen. GENULLT wird auf den Vollzeilen trotzdem
  // (ergaenzeWaehrungsbeleg laeuft normal), sonst waere die Zeilen-Paritaet gebrochen.
  const bilanzVorher = waehrungsWaechterBilanz();
  let eigen = { geprueft: 0, genullt: 0 };
  try {
    for (const id of BRANCHES) {
      if (cohortCounts !== undefined && (!cohortCounts || typeof cohortCounts !== 'object' ||
          !Object.prototype.hasOwnProperty.call(cohortCounts, id))) {
        throw new Error(`[findash-export] full/${id}: index.json cohort count missing`);
      }
      const board = buildBoard(id, coverage, {
        srcDir: hgFullDir,
        sourceBoard: opts.sourceBoards?.[id],
        rangOpts: woptsRang,
        deliveryMode: 'full',
        cohortCounts: cohortCounts === undefined ? undefined : cohortCounts[id],
      });
      writeJsonAtomic(path.join(outFullDir, id + '.json'), board, { assertFinite: true, indent: 0 });
      warnNearReadCap('full/' + id + '.json', Buffer.byteLength(JSON.stringify(board))); // indent 0: the written byte count
    }
  } finally {
    const nachher = waehrungsWaechterBilanz();
    eigen = { geprueft: nachher.geprueft - bilanzVorher.geprueft, genullt: nachher.genullt - bilanzVorher.genullt };
    setzeWaehrungsWaechterBilanz(bilanzVorher);
  }
  // Reviewer-Befund 19.08. (HOCH): die Zaehler herausrechnen und dann NICHTS melden hiesse,
  // dass ein Ausfall des Waehrungsbelegs, der nur den Tail trifft, voellig unhoerbar bliebe —
  // und der Tail ist nachweislich duenner belegt (gemessen 19.08.: gekappt 61,9 %, voll 66,7 %).
  // Gemeldet wird deshalb eine EIGENE Bilanz. KEINE eigene Abbruchgrenze: jede Zahl waere auf
  // dieser nie gemessenen Grundgesamtheit geraten, und ein geratener Abbruch kippte den ganzen
  // Export. Erst wird gemessen, dann darf jemand eine Schwelle setzen — die Zahl steht ab jetzt
  // im Lauf. Der Kopf der Liste bleibt unabhaengig davon geschuetzt: die ersten topN Zeilen sind
  // tief gleich mit der gekappten Datei, die ihre gemessene 25-%-Grenze weiter traegt.
  if (eigen.genullt > 0) {
    console.warn('::warning::Waehrungs-Waechter (Vollboards, EIGENE Bilanz, nicht in der 25-%-Grenze): ' +
      eigen.genullt + ' von ' + eigen.geprueft + ' Zeilen ohne nachgewiesene Handelskurs-Umrechnung (' +
      (100 * eigen.genullt / Math.max(1, eigen.geprueft)).toFixed(1) + ' %)');
  }
  return { out: outFullDir, boards: BRANCHES.length, mcapGenullt: eigen };
}

function buildOverview(coverage) {
  if (smallcapSplitOn()) return buildSplitOverview(coverage); // W21 draft, off by default
  const o = readJSON(path.join(HG_DIR, 'overview.json'));
  return { schema: SCHEMA, ...fileMark(), generated_at: new Date().toISOString(), coverage, mcapBounds: readMcapBounds(), rows: vergebeRaenge(o.map(mapOverviewRow).filter(Boolean).map(mitAnnualPairsSchatten).map(mitFcfSchatten(null)), 'overview') };
}

function buildSurvival(coverage) {
  const s = readJSON(path.join(HG_DIR, 'survival.json'));
  return { schema: SCHEMA, ...fileMark(), generated_at: new Date().toISOString(), coverage, rows: s.map(mapSurvivalRow).filter(Boolean).map((row, i) => ({ ...row, rank: i + 1 })) };
}

function buildIndex(coverage, sourceIndex) {
  const idx = sourceIndex || readJSON(path.join(HG_DIR, 'index.json'));
  return {
    schema: SCHEMA, ...fileMark(),
    generated_at: new Date().toISOString(),
    coverage,                                        // banner marker for the dashboard
    generatedFromSnapshots: idx.generatedFromSnapshots,
    branches: idx.branches,
    boardStatus: Object.fromEntries(BRANCHES.map((id) => [id, boardStatusOf(id)])), // 2.1: core|diagnostic je Board
    counts: idx.counts,                              // true cohort counts, not topN
    survivalCount: idx.survivalCount,
    excluded: idx.excluded,
    profitSplit: profitSplitMap(BRANCHES, require('../src/scoring/formulas')), // W8 EX-01, last key
  };
}

// ---- QC-Board (quality/) — 3.2 ------------------------------------------
// QC rows are the SAME shape as HG board/overview rows (verified against outputs/quality/*):
// board files carry {profitable[],unprofitable[]} of BoardRow, overview.json is a flat
// OverviewRow[] array, index.json is {schema,generatedFromSnapshots,boards,boardStatus,
// counts,excluded}. So mapBoardRow/mapOverviewRow are reused verbatim; no new mapper.
// Board files are named quality-<stem>.json; the export drops the prefix (quality/<stem>.json,
// branch=<stem>). Board count is discovered, never hardcoded (11 today, may drift).
// FIX 3 (Karl-Audit wfe-orphan-source): the board LIST is index-authoritative (buildQuality
// export branch below reads qualityDir/index.json), not directory-listing-authoritative —
// a stray quality-*.json in qualityDir that isn't in index.boards must never surface.
function qualityStem(file) { return file.replace(/^quality-/, '').replace(/\.json$/, ''); }

function buildQualityBoard(file, coverage, qualityDir) {
  const stem = qualityStem(file);
  const b = readJSON(path.join(qualityDir || QUALITY_DIR, file));
  const ranking = writtenRanking(b);
  return {
    schema: SCHEMA, ...fileMark(),
    generated_at: new Date().toISOString(),
    branch: stem,                                   // = filename stem (prefix dropped)
    boardStatus: boardStatusOf('quality-' + stem),  // always 'diagnostic' by construction (board-status.js)
    coverage,
    profitable: vergebeRaenge((b.profitable || []).map(mapBoardRow).filter(Boolean), 'quality/' + qualityStem(file) + '.profitable', { ranking }),
    unprofitable: vergebeRaenge((b.unprofitable || []).map(mapBoardRow).filter(Boolean), 'quality/' + qualityStem(file) + '.unprofitable', { ranking }),
  };
}

function buildQualityOverview(coverage, qualityDir) {
  const o = readJSON(path.join(qualityDir || QUALITY_DIR, 'overview.json'));
  return { schema: SCHEMA, ...fileMark(), generated_at: new Date().toISOString(), coverage, rows: vergebeRaenge(o.map(mapOverviewRow).filter(Boolean), 'quality/overview') };
}

function buildQualityIndex(coverage, qualityDir) {
  const idx = readJSON(path.join(qualityDir || QUALITY_DIR, 'index.json'));
  return {
    schema: SCHEMA, ...fileMark(),                                  // pinned to the export contract, not quality/diagnostic-v1
    generated_at: new Date().toISOString(),
    coverage,
    generatedFromSnapshots: idx.generatedFromSnapshots,
    boards: idx.boards,                              // 'quality-'-prefixed ids, mirrored as-is
    boardStatus: idx.boardStatus,                    // {[quality-id]: 'diagnostic'}
    counts: idx.counts,
    excluded: idx.excluded,
  };
}

// F11: QC-Export-Entscheidung aus dem Quell-Zustand (rein, testbar). 'export' = gueltiges
// Board-Set (quality/index.json da, QC-Pass lief durch); 'failed' = QC-Fehl-Marker (_failed,
// von run-screener im catch); 'absent' = weder noch (alter Lokallauf ohne QC).
//
// P1-Welle 1 / F-CGPT-024: liegen BEIDE da, entscheidet die FRISCHE, nicht der Dateityp.
// Vorher gewann der index bedingungslos. Das trug, solange clearStaleQualityIndex den alten
// index vor dem Pass sicher entfernt — der Guard ist aber ausdruecklich best-effort und
// schluckt jeden Windows-Handle-/ACL-Fall (run-screener.js). Schlaegt er fehl, koexistieren
// der Alt-Index und der FRISCHE _failed dieses Laufs, und der Export servierte das Board des
// Vorlaufs, waehrend der QC-Ausfall unsichtbar blieb (still, Exit 0 — im Sweep reproduziert).
// Die naheliegende Umkehrung (Marker zuerst) waere die naechste Ganztags-Ausfallklasse: ein
// stehen gebliebenes _failed wuerde jeden spaeteren Erfolgslauf blenden (Tag-343-Semantik).
// mtime beantwortet beide Richtungen mit derselben Regel: der zuletzt geschriebene Zustand
// ist der wahre.
//
// GLEICHSTAND -> 'export' (STRIKT groesser noetig, damit der Marker gewinnt). Die Aenderung
// ist damit rein additiv: sie kippt das Urteil NUR, wenn der Marker nachweislich juenger ist,
// und verhaelt sich sonst byte-gleich zur Vorgaengerversion. Betrieblich ist der Gleichstand
// unerreichbar — die beiden Zustaende stammen aus VERSCHIEDENEN Laeufen (Minuten bis Stunden
// auseinander); ins selbe Millisekunden-Fenster fallen sie nur, wenn ein Test beide direkt
// hintereinander schreibt (dort real beobachtet: Node liefert auf NTFS fuer zwei aufeinander
// folgende Writes denselben mtimeMs). Der Gleichstand darf deshalb kein Muenzwurf sein.
function mtimeOrNull(p) {
  try { return fs.statSync(p).mtimeMs; } catch (_) { return null; }
}

function exportModeOf(dir) {
  const iM = mtimeOrNull(path.join(dir, 'index.json'));
  const fM = mtimeOrNull(path.join(dir, '_failed'));
  if (iM === null && fM === null) return 'absent';
  if (fM === null) return 'export';
  if (iM === null) return 'failed';
  return fM > iM ? 'failed' : 'export';
}

function qualityExportMode(qualityDir) { return exportModeOf(qualityDir); }

// Optional-when-absent -> explizites Fehlsignal (F11). Drei Zustaende statt "Datei da/nicht da":
//   export  -> QC-Boards spiegeln (wie bisher);
//   failed  -> NUR den _failed-Marker in den Export durchreichen (KEIN evtl. stales Board),
//              damit der Deploy den QC-Ausfall sichtbar macht statt still das Alt-Board weiter
//              zu servieren. HG liefert unveraendert weiter (fail-soft);
//   absent  -> nichts schreiben, laut warnen (alter Lokallauf ohne QC-Ordner).
// Einmal geschrieben, ist jede quality/index.json voll --check-validiert (validateQualityExport).
function buildQuality(coverage, opts = {}) {
  const qualityDir = opts.qualityDir || QUALITY_DIR;
  const qoutDir = opts.qoutDir || QOUT_DIR;
  const mode = qualityExportMode(qualityDir);
  if (mode === 'failed') {
    const failed = readFailedMarker(path.join(qualityDir, '_failed'), 'quality');
    // T2: symmetrisch zum export-Zweig (X4/Tag 349) — qoutDir ERST leeren, DANN neu schreiben.
    // Sonst blieben Board-Dateien + index.json eines FRUEHEREN erfolgreichen Laufs liegen,
    // validateQualityExport/Deploy haetten sie stillschweigend als gueltig weiterserviert.
    fs.rmSync(qoutDir, { recursive: true, force: true });
    fs.mkdirSync(qoutDir, { recursive: true });
    writeJsonAtomic(path.join(qoutDir, '_failed'), { schema: SCHEMA, generated_at: new Date().toISOString(), ...failed });
    console.warn('::warning::findash-export: QC-Pass FAILED (quality/_failed) — quality/ nur als _failed-Marker exportiert, KEINE (evtl. stale) QC-Boards.');
    return { boards: 0, failed: true };
  }
  if (mode === 'absent') {
    // Karl-Entscheid: absent raeumt wie failed (T2/Tag 349-Muster) — sonst blieb ein
    // QC-Board-Stand eines FRUEHEREN erfolgreichen Laufs im qoutDir liegen, obwohl
    // dieser Lauf gar kein quality/ hat. validateQualityExport haette das stale
    // index.json weiter als gueltig gelesen (derselbe Stale-QC-Feed-Klasse wie X4/T2).
    fs.rmSync(qoutDir, { recursive: true, force: true });
    fs.mkdirSync(qoutDir, { recursive: true });
    console.warn('::warning::findash-export: outputs/quality/index.json absent — QC board (quality/) NOT exported (optional feed, older local run).');
    return { boards: 0 };
  }
  // mode === 'export': gueltiges QC-Board-Set spiegeln.
  // X4 (Tag 348): qoutDir ERST leeren, DANN neu schreiben. Vorher blieb eine Board-Datei
  // eines seither entfernten/umbenannten QC-Boards aus einem frueheren Lauf liegen —
  // validateQualityExport iteriert nur idx.boards (das FRISCHE index.json), sieht die
  // Karteileiche also nie und der Deploy haette sie stillschweigend mitpubliziert.
  // FIX 3 (Karl-Audit wfe-orphan-source, 2026-07-18): die Board-Liste kam bisher aus einem
  // Verzeichnis-Listing (qualityBoardFiles/readdirSync) statt aus dem Quell-Index. Ein
  // Folgepass mit WENIGER Boards laesst eine alte quality-*.json im Quellordner liegen
  // (clearStaleQualityIndex, run-screener.js, entfernt nur index.json) — das Listing nahm sie
  // wieder auf und kopierte sie in den Export, obwohl validateQualityExport nur idx.boards
  // sieht (stiller Re-Publish einer Board-Leiche). Index-autoritativ statt Verzeichnis-autoritativ:
  // idx.boards traegt bereits die 'quality-'-praefixten IDs ohne .json (verifiziert gegen
  // buildQualityIndex + eine echte outputs/quality/index.json).
  const idx = readJSONOrNull(path.join(qualityDir, 'index.json'));
  const files = (idx && Array.isArray(idx.boards) ? idx.boards : []).map((id) => id + '.json');
  fs.rmSync(qoutDir, { recursive: true, force: true });
  fs.mkdirSync(qoutDir, { recursive: true });
  const wo = { assertFinite: true };
  const index = buildQualityIndex(coverage, qualityDir);
  for (const f of files) {
    const source = readJSON(path.join(qualityDir, f)), board = buildQualityBoard(f, coverage, qualityDir);
    for (const track of COHORT_TRACKS) {
      const count = index.counts?.[f.slice(0, -5)]?.[track];
      if (Number.isFinite(count)) index.counts[f.slice(0, -5)][track] = count - (source[track].length - board[track].length);
    }
    writeJsonAtomic(path.join(qoutDir, qualityStem(f) + '.json'), board, wo);
  }
  writeJsonAtomic(path.join(qoutDir, 'overview.json'), buildQualityOverview(coverage, qualityDir), wo);
  writeJsonAtomic(path.join(qoutDir, 'index.json'), index, wo);
  return { boards: files.length };
}

// ---- 5.2 Small-Cap-Board (smallcap/) -------------------------------------
// Byte-fuer-Byte dasselbe Muster wie QC (quality/) oben — bewusst dupliziert statt
// parametrisiert (buildQualityBoard haengt intern boardStatusOf('quality-'+stem) fest an
// das QC-Praefix; ein gemeinsamer Helper braeuchte den Praefix als weiteren Parameter durch
// alle vier Funktionen, fuer zwei Nutzer kein Gewinn). runSmallcapPass schreibt
// outputs/smallcap/{smallcap-<sektor>,overview,index}.json; boardStatus ist IMMER
// 'diagnostic' (board-status.js: 'smallcap-'-Praefix), Praereg-DIAGNOSTIC-Start.
function smallcapStem(file) { return file.replace(/^smallcap-/, '').replace(/\.json$/, ''); }

let _smallcapGrowthSource;
function smallcapGrowthSource() {
  if (_smallcapGrowthSource !== undefined) return _smallcapGrowthSource;
  let files;
  try { files = fs.readdirSync(SMALLCAP_SNAP_DIR); } catch (_) { return (_smallcapGrowthSource = 'main'); }
  const usable = files.filter(f => f.endsWith('.json') && !f.startsWith('_manifest') && f !== '_last_good_disk.json')
    .some(f => {
      try { return !!prepareYahooQ4Snapshot(readJSON(path.join(SMALLCAP_SNAP_DIR, f)))?.meta?.ticker; }
      catch (e) { if (e.code === 'YAHOO_Q4_HAND_TABLE_FAILED') throw e; return false; }
    });
  return (_smallcapGrowthSource = usable ? 'smallcap' : 'main');
}

function buildSmallcapBoard(file, coverage, smallcapDir) {
  const stem = smallcapStem(file);
  const b = readJSON(path.join(smallcapDir || SMALLCAP_DIR, file));
  const ranking = writtenRanking(b, undefined, smallcapGrowthSource(), require('../configs/market-cap-floors.json').smallcapUsd);
  return {
    schema: SCHEMA, ...fileMark(),
    generated_at: new Date().toISOString(),
    branch: stem,
    boardStatus: boardStatusOf('smallcap-' + stem), // always 'diagnostic' by construction (board-status.js)
    coverage,
    profitable: vergebeRaenge((b.profitable || []).map((r, i) => mapBoardRow(r, i, smallcapGrowthSource(), require('../configs/market-cap-floors.json').smallcapUsd)).filter(Boolean).map(zaehleUndatiertSmallcap), 'smallcap/' + smallcapStem(file) + '.profitable', { ranking }),
    unprofitable: vergebeRaenge((b.unprofitable || []).map((r, i) => mapBoardRow(r, i, smallcapGrowthSource(), require('../configs/market-cap-floors.json').smallcapUsd)).filter(Boolean).map(zaehleUndatiertSmallcap), 'smallcap/' + smallcapStem(file) + '.unprofitable', { ranking }),
  };
}

function buildSmallcapOverview(coverage, smallcapDir) {
  const o = readJSON(path.join(smallcapDir || SMALLCAP_DIR, 'overview.json'));
  return { schema: SCHEMA, ...fileMark(), generated_at: new Date().toISOString(), coverage, rows: vergebeRaenge(o.map((r, i) => mapOverviewRow(r, i, smallcapGrowthSource(), require('../configs/market-cap-floors.json').smallcapUsd)).filter(Boolean), 'smallcap/overview') };
}

// Named firms and reasons behind index.excluded: under the floor, above the band, no fresh value, or thin coverage
// (the fixed floor of configs/smallcap-reference.json). null = no store.
function smallcapNamedReasons(coverageFloor) {
  let files;
  try { files = fs.readdirSync(SMALLCAP_SNAP_DIR); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  // A snapshot that cannot be read is dropped from every count (run-screener counts it as parseFail); name it here (F3).
  const unreadable = [];
  const rows = files.filter(f => f.endsWith('.json') && !isMetadataSnapshot(f)).map(f => {
    const v = readJSONOrNull(path.join(SMALLCAP_SNAP_DIR, f));
    if (v) return v;
    unreadable.push({ file: f, reasonDe: `Snapshot ${f} unlesbar oder beschaedigt: die Firma fehlt in allen Begruendungslisten.` });
    return null;
  }).filter(Boolean);
  if (unreadable.length) console.warn(`::warning::findash-export: ${unreadable.length} Small-Cap-Snapshot(s) unlesbar: ${unreadable.map(u => u.file).join(', ')}`);
  // Every snapshot corrupt: the lists cannot be built, but the named files must not vanish with them. The shape
  // carries only `unreadable`; the boards are untouched (the scoring pass aborts on its own parse-fail share).
  if (!rows.length) return unreadable.length ? { unreadable } : null;
  const watchlist = path.join(ROOT, 'watchlist-smallcap.json');
  // A row a guard holds shows no value, so no sentence about its size or its last value is true of it. The reader the
  // scoring pass uses decides, whichever guard holds the row; its pull clock still counts for the store's newest day.
  const held = new Set(rows.filter(row => { const seen = marketCapGuard.prepareMarketCap(row); return seen.meta?.marketCapReason && !Number.isFinite(seen.marketCap?.value); }).map(row => row.meta?.ticker));
  const listable = new Set(readJSON(watchlist).stocks.map(s => s.ticker).filter(t => !held.has(t)));
  const status = smallcapCapStatus(rows, listable, require('../src/scoring/smallcap-route.js').MAX_MCAP);
  // The sealed pass only counts these. Same pass again, read-only, to name them; --check compares the count.
  const { loadSmallcapUniverse, loadSmallcapReference, scoreSmallcapUniverse } = require('../src/scoring/run-screener.js');
  const thin = scoreSmallcapUniverse(loadSmallcapUniverse(SMALLCAP_SNAP_DIR, watchlist), loadSmallcapReference())
    .filter(e => e.action === 'route' && e.score !== null && e.coverageWeight < coverageFloor)
    .map(e => ({ ticker: e.ticker, name: e.name ?? null, coverageWeight: e.coverageWeight, coverageFloor,
      reasonDe: `Zu wenig belegte Kennzahlen: Abdeckung ${String(e.coverageWeight).replace('.', ',')} unter der festen Grenze ${coverageFloor.toFixed(3).replace('.', ',')}.` }))
    .sort((a, b) => (a.ticker < b.ticker ? -1 : 1));
  return { ...status, counts: { ...status.counts, thinCoverage: thin.length }, thinCoverage: thin, ...(unreadable.length ? { unreadable } : {}) };
}

function buildSmallcapIndex(coverage, smallcapDir) {
  const idx = readJSON(path.join(smallcapDir || SMALLCAP_DIR, 'index.json'));
  return {
    schema: SCHEMA, ...fileMark(),
    generated_at: new Date().toISOString(),
    coverage,
    generatedFromSnapshots: idx.generatedFromSnapshots,
    boards: idx.boards,
    boardStatus: idx.boardStatus,
    counts: idx.counts,
    excluded: idx.excluded,
    withheldMarketCaps: smallcapWithheldMarketCaps(), // additive: the named rows behind the counters above
    coverageFloor: idx.coverageFloor ?? null, // 5.2 Auflage 3: Coverage-Gate-Beleg durchreichen
    coverageFloorLive: idx.coverageFloorLive ?? null, // p10 of this run next to the fixed floor; decides nothing
    reference: idx.reference ?? null, // version, drift and renewal state of the fixed reference
    // W8 EX-01: keyed like boardStatus ('smallcap-<sector>'); the small-cap formulas are the HG ones per sector.
    profitSplit: profitSplitMap(idx.boards, require('../src/scoring/formulas/smallcap')),
    namedReasons: smallcapNamedReasons(idx.coverageFloor),
  };
}

// A row the market-cap guard withholds (stale Yahoo quote message or hand hold) only raises a counter in index.excluded,
// so its reason would reach nobody. The main store has excluded.json for this; here the names stand next to the counters.
// Same reader as the scoring pass, so both agree on which rows are withheld. null = no small-cap store (the pass then
// ran on the main store, and excluded.json names its rows).
function smallcapWithheldMarketCaps(snapDir = SMALLCAP_SNAP_DIR, watchlistPath = path.join(ROOT, 'watchlist-smallcap.json')) {
  const universe = require('../src/scoring/run-screener.js').loadSmallcapUniverse(snapDir, watchlistPath);
  if (!universe) return null;
  return universe.filter(s => s.meta.marketCapReason && !Number.isFinite(s.marketCap?.value))
    .map(s => ({ ticker: s.meta.ticker, name: s.meta.name ?? null, reasonDe: s.meta.marketCapReason }))
    .sort((a, b) => (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0));
}

// Identische Frische-Regel wie qualityExportMode (F-CGPT-024) — der Small-Cap-Pass
// schreibt seinen _failed-Marker ueber denselben Weg und hat dieselbe Luecke.
function smallcapExportMode(smallcapDir) { return exportModeOf(smallcapDir); }

// Optional-when-absent, identisches 3-Zustands-Muster wie buildQuality (F11).
function buildSmallcap(coverage, opts = {}) {
  const smallcapDir = opts.smallcapDir || SMALLCAP_DIR;
  const scoutDir = opts.scoutDir || SCOUT_DIR;
  const mode = smallcapExportMode(smallcapDir);
  if (mode === 'failed') {
    const failed = readFailedMarker(path.join(smallcapDir, '_failed'), 'smallcap');
    fs.rmSync(scoutDir, { recursive: true, force: true });
    fs.mkdirSync(scoutDir, { recursive: true });
    writeJsonAtomic(path.join(scoutDir, '_failed'), { schema: SCHEMA, generated_at: new Date().toISOString(), ...failed });
    console.warn('::warning::findash-export: Small-Cap-Pass FAILED (smallcap/_failed) — smallcap/ nur als _failed-Marker exportiert, KEINE (evtl. stale) Boards.');
    return { boards: 0, failed: true };
  }
  if (mode === 'absent') {
    fs.rmSync(scoutDir, { recursive: true, force: true });
    fs.mkdirSync(scoutDir, { recursive: true });
    console.warn('::warning::findash-export: outputs/smallcap/index.json absent — Small-Cap-Board (smallcap/) NOT exported (optional feed, older local run).');
    return { boards: 0 };
  }
  const idx = readJSONOrNull(path.join(smallcapDir, 'index.json'));
  const files = (idx && Array.isArray(idx.boards) ? idx.boards : []).map((id) => id + '.json');
  fs.rmSync(scoutDir, { recursive: true, force: true });
  fs.mkdirSync(scoutDir, { recursive: true });
  const wo = { assertFinite: true };
  const index = buildSmallcapIndex(coverage, smallcapDir);
  for (const f of files) {
    const source = readJSON(path.join(smallcapDir, f)), board = buildSmallcapBoard(f, coverage, smallcapDir);
    for (const track of COHORT_TRACKS) {
      const count = index.counts?.[f.slice(0, -5)]?.[track];
      if (Number.isFinite(count)) index.counts[f.slice(0, -5)][track] = count - (source[track].length - board[track].length);
    }
    writeJsonAtomic(path.join(scoutDir, smallcapStem(f) + '.json'), board, wo);
  }
  writeJsonAtomic(path.join(scoutDir, 'overview.json'), buildSmallcapOverview(coverage, smallcapDir), wo);
  writeJsonAtomic(path.join(scoutDir, 'index.json'), index, wo);
  return { boards: files.length };
}

// coverage marker is a diagnostic passenger, not a hard input. Absent (fresh runner,
// marker not yet written) -> export still builds; consumers read coverage:null as "unknown".
//
// Rat Q2-2 (2026-09-02): generated_at is carried through as well. The marker and the
// index are written by two different CI jobs, so the marker's own timestamp is the only
// way a consumer can tell a marker from an EARLIER run apart from this run's marker.
// findash already does that comparison on the standalone coverage-status.json
// (data-layer/screener.js, COVERAGE_STALE_MS); until now the copy embedded in the export
// silently lost the field, so the fallback path (env.coverage = index.coverage) had no
// timestamp at all. Additive, optional, no schema bump (docs/findash-export-v1.md §5).
// The file argument is a test seam (tests/coverage-gate-truth-table.test.js EXECUTES this
// against a fixture instead of grepping the source for the key).
function loadCoverage(file = COVERAGE) {
  const m = readJSONOrNull(file);
  if (!m) return null;
  // W7 (30.10.2026): coverage_pct is rows fetched over all rows and moves with list size (65.9 % on
  // 23.10., 80.6 % on 30.10. with fewer fetches). The honest pair is what the 90 % alarm reads; additive.
  return { status: m.status, degraded: m.degraded, blocked: m.blocked, coverage_pct: m.coverage_pct,
    generated_at: m.generated_at, honest_coverage_pct: m.honest_coverage_pct ?? null,
    n_addressable: m.n_addressable ?? null, n_ok: m.n_ok ?? null, n_total: m.n_total ?? null,
    n_failed: m.n_failed ?? null,
    // P316 finding 1: firms whose statements stay empty, with deadline and owner; the run check turns an overdue row into Karl's alarm.
    reporting_ccy_held: Array.isArray(m.reporting_ccy_held) ? m.reporting_ccy_held : null,
    // Codex R09 (04.11.): a missing shard may hold a further firm; the run check needs this to say a filled list may be incomplete.
    manifest_partial: typeof m.manifest_partial === 'boolean' ? m.manifest_partial : null };
}

// seam (test seam, review 6a64562 N2): valueOpenItemsFile, now (run clock), sourceIndexFile. The CLI
// passes none. tests/value-flags.test.js points sourceIndexFile at a missing file, so build() stops
// right after loading the list and before anything is written.
function build(seam = {}) {
  refuseMeasured();
  ladeDupIssuerShadowTable();
  ladeMcapClassesRegistry();
  const day = (seam.now || new Date()).toISOString().slice(0, 10);
  const nFlagged = ladeValueFlags(seam.valueOpenItemsFile || VALUE_OPEN_ITEMS_FILE, console.warn, day); // Tag 1401: before the first mapper runs
  console.log('valueFlags: ' + nFlagged + ' ticker(s) with an open value item are marked (data-health/value-open-items.json)');
  const coverage = loadCoverage();
  const sourceIndex = readJSON(seam.sourceIndexFile || path.join(HG_DIR, 'index.json'));
  const cohortCounts = structuredClone(sourceIndex.counts), sourceBoards = {};
  for (const id of BRANCHES) {
    const full = readJSON(path.join(HG_FULL_DIR, id + '.json'));
    // Validate the source before dropping a row; unrelated incomplete cohorts stay fatal.
    cohortDeliveryFor(id, full, 'full', sourceIndex.counts?.[id]);
    cohortDeliveryFor(id, readJSON(path.join(HG_DIR, id + '.json')), 'topN', sourceIndex.counts?.[id]);
    sourceBoards[id] = {};
    for (const track of COHORT_TRACKS) {
      sourceBoards[id][track] = full[track].filter(row => !verwerfeMarketCap(row));
      cohortCounts[id][track] = sourceBoards[id][track].length;
    }
  }
  fs.mkdirSync(OUT_DIR, { recursive: true }); // writeJsonAtomic does NOT create the dir
  const opts = { assertFinite: true };         // fail loud on a NaN/Inf, never silent-null (A-lib-08)
  for (const id of BRANCHES) {
    if (smallcapSplitOn()) { // W21 draft, off by default
      writeJsonAtomic(path.join(OUT_DIR, id + '.json'), buildSplitBoard(id, coverage, sourceBoards[id]), opts);
      continue;
    }
    writeJsonAtomic(path.join(OUT_DIR, id + '.json'), buildBoard(id, coverage, {
      sourceBoard: Object.fromEntries(COHORT_TRACKS.map(track => [track, sourceBoards[id][track].slice(0, BOARD_TRACK_CAP)])),
      rankings: cohortRankings(sourceBoards[id]), // brief sd-dup: one ranking = the full cohort
      deliveryMode: 'topN',
      cohortCounts: cohortCounts && cohortCounts[id],
    }), opts);
  }
  writeJsonAtomic(path.join(OUT_DIR, 'overview.json'), buildOverview(coverage), opts);
  const survival = buildSurvival(coverage);
  writeJsonAtomic(path.join(OUT_DIR, 'survival.json'), survival, opts);
  writeJsonAtomic(path.join(OUT_DIR, 'index.json'), buildIndex(coverage, { ...sourceIndex, counts: cohortCounts, survivalCount: survival.rows.length }), opts);
  const voll = buildFullBoards(coverage, { cohortCounts, sourceBoards }); // 19.08.: v1/full/ — die Kohorte hinter Rang 100
  const q = buildQuality(coverage); // 3.2: QC-Board subdir (optional-when-absent)
  const sc = buildSmallcap(coverage); // 5.2: Small-Cap-Board subdir (optional-when-absent)
  // Chunk 4a: Bilanz des Waehrungs-Waechters. Einzelne genullte Groessen sind der
  // gewollte Betrieb; nullt er ueber einem Viertel, stimmt nicht die Datenlage, sondern
  // die Annahme des Waechters — dann ist Abbruch (rotes X) richtiger als ein Board, dem
  // stumm die halbe Groessenspalte fehlt.
  const bilanz = waehrungsWaechterAbschluss();
  const undatiert = undatedAxisWarning(_undatedAxisTickers);
  if (undatiert) console.warn(undatiert);
  if (ageRuleOffWarning()) console.warn(ageRuleOffWarning());
  if (_wachstumOhneEtikett > 0) {
    console.warn('::warning::Wachstums-Etikett: ' + _wachstumOhneEtikett + ' Zeilen ohne revGrowthBasis — '
      + 'ihr revGrowthYoYPct liess sich aus keinem Snapshot nachrechnen, die Felder bleiben null statt zu raten.');
  }
  if (bilanz.abbruch) {
    throw new Error('Waehrungs-Waechter: ' + (bilanz.anteil * 100).toFixed(1) +
      ' % der Zeilen ohne Handelskurs-Nachweis (Grenze ' + (NULL_ANTEIL_STOPP * 100) +
      ' %) — Export abgebrochen statt halbblind ausgeliefert. Ursache pruefen: ' +
      'traegt der Snapshot-Bestand meta.tradingFxRateApplied?');
  }
  // P118: overview.json (the flat cross-branch feed findash's HyperGrowth tab reads) is annotated against
  // the SAME manifest as the branch boards; same ticker and value give the same evidence ids.
  const provenancePaths = PROVENANCE_FILES();
  let provenanceFiles;
  try {
    // Baseline boards are complete. Only detached objects receive annotations.
    provenanceFiles = provenancePaths.map(file => readJSON(path.join(OUT_DIR, file)));
    (seam.writeProvenance || writeProvenance)(provenanceFiles, { outDir: OUT_DIR, reviewRoot: path.join(ROOT, 'verification-records'),
      snapshotFor: ticker => {
        const cached = snapAbleitungenFuer(ticker);
        if (cached.provenanceError) throw cached.provenanceError;
        return cached.provenanceInputs;
      } });
  } catch (error) {
    provenanceFiles = null;
    writeProvenanceFailure(OUT_DIR, 'hypergrowth', error);
  }
  if (provenanceFiles) provenancePaths.forEach((file, i) => {
    const board = provenanceFiles[i];
    for (const rows of [board.rows, board.profitable, board.unprofitable, board.rowsSmallcap, board.profitableSmallcap, board.unprofitableSmallcap]) if (Array.isArray(rows)) rows.forEach(g31Last);
    writeJsonAtomic(path.join(OUT_DIR, file), board, { assertFinite: true, indent: 2 });
  });
  reportCycleRampDeadline(OUT_DIR);
  return { out: OUT_DIR, branches: BRANCHES.length, fullBoards: voll.boards, qualityBoards: q.boards, smallcapBoards: sc.boards,
    mcapGenullt: bilanz };
}

// ---- validate (schema-check gate) ---------------------------------------
// Pure per-object checks; validateExport() reads the ON-DISK export and returns a
// list of contract violations (empty = ok). Mirrors coverage-gate.js validateMarker:
// a nonempty list makes the CI --check step exit 1 and block the if:success() deploy.
//
// Every field the schema-doc marks "Pflicht" is checked for BOTH presence AND type/enum.
// "Pflicht (nullable)" = key present AND (null OR correct type). Absence of the key = breach.
const VALID_TRACK = ['profitable', 'unprofitable'];
const VALID_PHASE = ['inflected', 'established', 'unprofitable'];
const VALID_MCAP = ['micro', 'small', 'mid', 'large', 'mega'];
const VALID_IPO = ['recent', 'growth', 'seasoned', 'veteran', 'mature'];
const VALID_OVKIND = ['gp', 'revenue-badge', 'ffo-badge', 'runway-badge'];
const VALID_COVERAGE_STATUS = ['ok', 'degradiert', 'katastrophal'];
const VALID_BOARDSTATUS = ['core', 'diagnostic'];
const VALID_PROFITTIER = TIERS; // 1.2: nicht/kurz-vor/seit-kurzem/langfristig-profitabel

// string|null field must be PRESENT (key exists) and either null or string.
function checkStrOrNull(r, key, where, errs) {
  if (!(key in r)) errs.push(`${where}: ${key} missing`);
  else if (r[key] !== null && typeof r[key] !== 'string') errs.push(`${where}: ${key} not string|null`);
}
// Der neue Producer emittiert name immer. Der geteilte v1-Consumer-Vertrag bleibt
// dagegen additiv/optional, damit bereits gespeicherte v1-Dateien ohne name lesbar bleiben.
function checkProducerName(r, where, errs) {
  if (!('name' in r)) errs.push(`${where}: name missing`);
  else if (r.name !== null && typeof r.name !== 'string') errs.push(`${where}: name not string|null`);
  else if (r.name !== null && normalizeName(r.name) !== r.name) errs.push(`${where}: name not normalized`);
}
// number|null field must be PRESENT and either null or finite number.
function checkNumOrNull(r, key, where, errs) {
  if (!(key in r)) errs.push(`${where}: ${key} missing`);
  else if (r[key] !== null && !Number.isFinite(r[key])) errs.push(`${where}: ${key} not finite|null`);
}
// ADDITIV OPTIONAL: Abwesenheit ist legitim (alter Export, Altbestands-Consumer) und darf
// den --check NICHT rot faerben — Karls einziger Alarmkanal haengt daran. Ist das Feld da,
// wird es voll geprueft (null oder endliche Zahl). Praezedenz: coverageAxes/scoreBase.
function checkOptionalNumOrNull(r, key, where, errs) {
  if (!(key in r)) return;
  if (r[key] !== null && !Number.isFinite(r[key])) errs.push(where + ": " + key + " not finite|null");
}
// FX evidence is multiplicative. Zero or a negative finite number has the right
// JavaScript type but cannot prove a conversion and must never survive into Findash.
function checkOptionalPositiveNumOrNull(r, key, where, errs) {
  if (!(key in r)) return;
  if (r[key] !== null && !isUsableFxRate(r[key])) {
    errs.push(where + ": " + key + " not positive-finite|null");
  }
}
// 29.08.: dasselbe Muster fuer einen ZAEHLER (qPunkte). Eine gebrochene Zahl oder ein
// negativer Wert ist keine Anzahl von Datenpunkten, sondern ein kaputter Erzeuger — und
// ein Beleg-Feld, das selbst Unsinn traegt, waere schlimmer als keins.
function checkOptionalZaehlerOrNull(r, key, where, errs) {
  if (!(key in r)) return;
  if (r[key] !== null && (!Number.isInteger(r[key]) || r[key] < 0)) {
    errs.push(where + ": " + key + " = " + JSON.stringify(r[key]) + " ist keine Anzahl (ganzzahlig >= 0 | null)");
  }
}
// N7 (Nacht-Sweep 29.08.): eine SPANNE (qSpanTage). Wie der Zaehler oben, nur ohne
// Ganzzahl-Zwang — der Vertrag sagt `number >= 0 | null`, nicht `int`. Negative Tage
// zwischen aeltestem und juengstem Quartalsende sind per Konstruktion unerreichbar;
// genau deshalb darf der Pruefer sie benennen, statt sie durchzulassen.
function checkOptionalSpanneOrNull(r, key, where, errs) {
  if (!(key in r)) return;
  if (r[key] !== null && (!Number.isFinite(r[key]) || r[key] < 0)) {
    errs.push(where + ": " + key + " = " + JSON.stringify(r[key]) + " ist keine Spanne (finite >= 0 | null)");
  }
}
// Chunk 4a: dasselbe additiv-optionale Muster fuer ein Enum (marketCapCurrency).
function checkOptionalEnumOrNull(r, key, allowed, where, errs) {
  if (!(key in r)) return;
  if (r[key] !== null && !allowed.includes(r[key])) errs.push(`${where}: ${key}=${JSON.stringify(r[key])}`);
}
// 4.5: profitStreak additiv OPTIONAL — Abwesenheit/null legitim; WENN present, muss die
// Form stimmen. Wie bei revGrowthYoYPct bewusst nicht Pflicht: Karls einziger Alarmkanal
// (das rote X) darf nicht an einem additiven Anzeigefeld haengen.
function checkOptionalProfitStreak(r, where, errs) {
  if (!('profitStreak' in r) || r.profitStreak === null) return;
  const p = r.profitStreak;
  if (typeof p !== 'object') { errs.push(where + ': profitStreak not object|null'); return; }
  if (!Number.isInteger(p.jahre) || p.jahre < 0) errs.push(where + ': profitStreak.jahre not a non-negative integer');
  if (!Number.isInteger(p.tiefe) || p.tiefe < 1) errs.push(where + ': profitStreak.tiefe not a positive integer');
  if (Number.isInteger(p.jahre) && Number.isInteger(p.tiefe) && p.jahre > p.tiefe) {
    errs.push(where + ': profitStreak.jahre > tiefe (Serie laenger als die Reihe)');
  }
  if (p.basis !== 'opInc' && p.basis !== 'netIncome') errs.push(where + ': profitStreak.basis bad enum');
  if (typeof p.mindestens !== 'boolean') errs.push(where + ': profitStreak.mindestens not boolean');
  if (p.letzterVerlust !== null && !Number.isInteger(p.letzterVerlust)) errs.push(where + ': profitStreak.letzterVerlust not int|null');
  // Innere Widerspruchsfreiheit: laeuft die Serie bis zum Reihenanfang, KANN es kein
  // sichtbares Verlustjahr geben — und umgekehrt.
  if (p.mindestens === true && p.letzterVerlust !== null) errs.push(where + ': profitStreak mindestens=true, aber letzterVerlust gesetzt');
}
// F-2 Stufe 1: einmalertragPrognose — additiv OPTIONAL, aber in BEIDE Richtungen gepruefte
// WERTE (nicht Anwesenheit): (1) nur die vier gepflegten Zustaende sind erlaubt, sonst faellt
// findash still auf 'nichtPruefbar' zurueck und ein Tippfehler im Erzeuger bliebe unsichtbar;
// (2) ein Zustand auf einer Zeile OHNE die Lampe ist eine Aussage ueber eine Firma, ueber die
// nichts auszusagen war — der Konsument (lamp-legend.js einmalertragZustand) wuerde ihn nie
// zeigen, und genau deshalb faellt so ein Fehler sonst niemandem auf.
// Die Wertemenge traegt bereits 'bestaetigt'/'eingebrochen' fuer Stufe 2; heute emittiert der
// Erzeuger sie nie (Sperre + Waechter in tests/einmalertrag-prognose.test.js).
const EINMALERTRAG_LAMPE = 'einmalertrag';
const VALID_EINMALERTRAG_PROGNOSE = ['bestaetigt', 'eingebrochen', 'nichtAnwendbar', 'nichtPruefbar'];
// ⚠ WARUM HIER KEIN "Lampe ⟹ non-null" STEHT (Review-Befund 2, 03.08.2026): null IST auf
// einer Lampen-Zeile der SOLL-Zustand, sobald die Prognose vollstaendig und vergleichbar
// ist (lamps.js einmalertragPrognose, letzte Zeile; docs/findash-export-v1.md). Eine solche
// Regel wuerde also genau die am besten belegten Zeilen falsch-rot faerben.
// WO DIE VERDRAHTUNG STATTDESSEN HAENGT: tests/einmalertrag-prognose.test.js, Block "KETTE"
// — er faehrt ein Fixture MIT unvollstaendiger Prognose durch scoreUniverse ->
// produceRankings -> mapBoardRow und verlangt am ENDE 'nichtPruefbar', einen Wert, der nie
// null sein darf. Gegengeprobt am 03.08. durch Ausbau JEDER der drei Stationen:
// ROW_FIELDS -> 3 fail, score.js rowMeta -> 1 fail, lamps.js Erzeuger -> 5 fail.
// Was eine EINZELNE Zeile strukturell nicht sehen kann, prueft checkPrognoseFeldHomogen.
function checkEinmalertragPrognose(r, where, errs) {
  if (!('einmalertragPrognose' in r)) return;   // Abwesenheit legitim (Altbestand)
  const v = r.einmalertragPrognose;
  if (v === null) return;
  if (typeof v !== 'string' || !VALID_EINMALERTRAG_PROGNOSE.includes(v)) {
    errs.push(`${where}: einmalertragPrognose=${JSON.stringify(v)} unbekannter Zustand`);
    return;
  }
  if (!Array.isArray(r.lamps) || !r.lamps.includes(EINMALERTRAG_LAMPE)) {
    errs.push(`${where}: einmalertragPrognose=${JSON.stringify(v)} auf Zeile OHNE Lampe '${EINMALERTRAG_LAMPE}'`);
  }
}
const VALID_EINMALERTRAG_BEWERTBARKEIT = ['zuWenigQuartale', 'ungleicheKadenz'];
function checkEinmalertragBewertbarkeit(r, where, errs) {
  if (!('einmalertragBewertbarkeit' in r)) return;   // Abwesenheit legitim (Altbestand)
  const v = r.einmalertragBewertbarkeit;
  if (v === null) return;
  if (typeof v !== 'string' || !VALID_EINMALERTRAG_BEWERTBARKEIT.includes(v)) {
    errs.push(`${where}: einmalertragBewertbarkeit=${JSON.stringify(v)} unbekannter Grund`);
    return;
  }
  // Die Gegenrichtung: brennt die Lampe, hat sie geurteilt — dann KANN die Zeile nicht
  // gleichzeitig "nicht bewertbar" sein. Beides zusammen heisst: Erzeuger und Lampe sind
  // auseinandergelaufen, und findash zeigte grau UND markiert.
  if (Array.isArray(r.lamps) && r.lamps.includes(EINMALERTRAG_LAMPE)) {
    errs.push(`${where}: einmalertragBewertbarkeit=${JSON.stringify(v)} auf Zeile MIT Lampe '${EINMALERTRAG_LAMPE}'`);
  }
}
// 03.08.: shareDilution = {ratePct, pctl} | null — der Betrag zur Lampe 'shareCountDilution'.
// BEIDE Richtungen, und anders als bei einmalertragPrognose ist hier AUCH "Lampe ⟹ Betrag"
// wahr: die Lampe feuert ausschliesslich, wenn Rate UND Kohorten-Perzentil vorliegen
// (lamps.js shareDilutionDetail — ein Rechenweg fuer beide). Ein leeres Feld auf einer
// Lampen-Zeile heisst also nicht "nichts zu sagen", sondern: die Kette zwischen Erzeuger und
// Writer ist gerissen. Genau diese Panne hielt die Lampe von Tag 421 bis zum 03.08. stumm,
// ohne dass irgendwo etwas rot wurde — "keine Lampe" sieht aus wie "keine Verwaesserung".
const SHARE_DILUTION_LAMPE = 'shareCountDilution';
function checkShareDilution(r, where, errs) {
  if (!('shareDilution' in r)) return;   // Abwesenheit legitim (Altbestand)
  const hatLampe = Array.isArray(r.lamps) && r.lamps.includes(SHARE_DILUTION_LAMPE);
  const v = r.shareDilution;
  if (v === null) {
    if (hatLampe) errs.push(`${where}: Lampe '${SHARE_DILUTION_LAMPE}' ohne shareDilution — die Lampe feuert nur mit Rate UND Perzentil, das Feld kann also nicht leer sein (gerissene Erzeuger-Kette)`);
    return;
  }
  if (typeof v !== 'object' || Array.isArray(v) || !Number.isFinite(v.ratePct) || !Number.isFinite(v.pctl)) {
    errs.push(`${where}: shareDilution=${JSON.stringify(v)} nicht {ratePct:number, pctl:number}`);
    return;
  }
  // pctl ist ein Kohorten-RANG (Anteil strikt kleinerer Werte, buildShareGrowthPctlFn) und liegt
  // deshalb zwingend in [0,1] — dieselbe Skala wie TH.SHARE_DILUTION_PCTL. Ein Wert daneben
  // heisst: hier steht eine Prozentzahl oder ein anderer Begriff. Die SCHWELLE wird bewusst
  // NICHT geprueft: der Writer soll bei einer legitimen Schwellen-Aenderung nicht falsch-rot
  // werden, er prueft den Wertebereich, nicht die Methodik.
  if (v.pctl < 0 || v.pctl > 1) errs.push(`${where}: shareDilution.pctl=${v.pctl} ausserhalb [0,1] (Kohorten-Rang, keine Prozentzahl)`);
  if (!hatLampe) errs.push(`${where}: shareDilution gesetzt auf Zeile OHNE Lampe '${SHARE_DILUTION_LAMPE}'`);
}
// 01.10.: Basis und Zeitraum von revGrowthYoYPct. Abwesenheit legitim (Altbestand); sind die
// Felder da, dann alle drei, mit bekannter Basis, ISO-Tagen und in BEIDEN Richtungen passend
// zur Zahl: 'none' genau dann, wenn revGrowthYoYPct null ist. null-Basis = unbeschriftet
// (Zahl liess sich nicht nachrechnen); dann darf auch kein Zeitraum dastehen.
const REV_GROWTH_FELDER = ['revGrowthBasis', 'revGrowthPeriodEnd', 'revGrowthPriorPeriodEnd'];
const REV_GROWTH_SOURCE_FELDER = ['revGrowthSourcePeriodEnd', 'revGrowthSourcePriorPeriodEnd'];
// G31 switch (18.10.2026): the pre-G31 comparison fields. Absent on older exports; when present,
// all four together and under exactly the rules of the live label (checked on a renamed view).
const REV_GROWTH_LEGACY = Object.freeze({ revGrowthYoYPct: 'revGrowthYoYPctLegacy', revGrowthBasis: 'revGrowthBasisLegacy',
  revGrowthPeriodEnd: 'revGrowthPeriodEndLegacy', revGrowthPriorPeriodEnd: 'revGrowthPriorPeriodEndLegacy' });
// P267: label of the overview value and of its comparison value. Absent on older exports; when present an object
// {basis, periodEnd, priorPeriodEnd, reason} or null, ISO days, no dates on 'none', an empty label always with its reason.
const OVERVIEW_PERIOD_BASES = Object.freeze(['quarter', 'halfYear', 'year', 'yearNewerRecord', 'ttm', 'none']);
function checkOverviewPeriods(r, where, errs) {
  const live = r.overview && typeof r.overview === 'object' ? r.overview.value : r.overviewValue;
  for (const [key, value] of [['overviewPeriod', live], ['overviewPeriodLegacy', r.overviewValueLegacy]]) {
    if (!(key in r) || r[key] === null) continue;
    const p = r[key];
    if (typeof p !== 'object' || Array.isArray(p) || !OVERVIEW_PERIOD_BASES.includes(p.basis)
        || !['periodEnd', 'priorPeriodEnd', 'reason'].every(k => k in p)) { errs.push(`${where}: ${key}=${JSON.stringify(p)} keine Zeitraumangabe`); continue; }
    for (const k of ['periodEnd', 'priorPeriodEnd']) if (p[k] !== null && isoTag(p[k]) !== p[k]) errs.push(`${where}: ${key}.${k}=${JSON.stringify(p[k])} kein ISO-Tag|null`);
    if (p.reason !== null && typeof p.reason !== 'string') errs.push(`${where}: ${key}.reason kein Text|null`);
    if (p.basis === 'none' && (p.periodEnd !== null || p.priorPeriodEnd !== null)) errs.push(`${where}: ${key} 'none' mit Datum`);
    if (p.basis === 'none' && !p.reason) errs.push(`${where}: ${key} 'none' ohne Grund`);
    if ((value ?? null) === null && p.basis !== 'none' && !p.reason) errs.push(`${where}: ${key} Zeitraum ohne Wert und ohne Grund`);
  }
}
function checkRevAccelerationBasis(r, where, errs) {
  if (!('revAccelerationBasis' in r) || r.revAccelerationBasis === null) return;
  const v = r.revAccelerationBasis;
  if (typeof v !== 'object' || Array.isArray(v) || !REV_ACCELERATION_BASES.includes(v.basis)
      || !Number.isInteger(v.quarterComparisons) || v.quarterComparisons < 0 || typeof v.newestQuarterStale !== 'boolean'
      || Object.keys(v).length !== 3) { errs.push(`${where}: revAccelerationBasis=${JSON.stringify(v)} keine Basisangabe`); return; }
  if (v.basis === 'quarter' && (v.quarterComparisons < 2 || v.newestQuarterStale)) {
    errs.push(`${where}: revAccelerationBasis quarter mit ${v.quarterComparisons} Vergleichen${v.newestQuarterStale ? ', jüngstes veraltet' : ''}`);
  }
}
function checkRevGrowthBasis(r, where, errs) {
  const alt = Object.entries(REV_GROWTH_LEGACY).filter(([, k]) => k in r);
  if (alt.length && alt.length !== 4) errs.push(`${where}: revGrowth*Legacy nur teilweise vorhanden`);
  else if (alt.length) {
    const v = r.revGrowthYoYPctLegacy;
    if (v !== null && !Number.isFinite(v)) errs.push(`${where}: revGrowthYoYPctLegacy=${JSON.stringify(v)} keine Zahl|null`);
    checkRevGrowthBasis(Object.fromEntries(alt.map(([live, k]) => [live, r[k]])), `${where} [Legacy]`, errs);
  }
  const da = REV_GROWTH_FELDER.filter((k) => k in r).length;
  const quellenDa = REV_GROWTH_SOURCE_FELDER.filter((k) => k in r).length;
  if (da === 0 && quellenDa === 0) return;
  if (da !== REV_GROWTH_FELDER.length) { errs.push(`${where}: revGrowthBasis/PeriodEnd/PriorPeriodEnd nur teilweise vorhanden`); return; }
  if (quellenDa !== 0 && quellenDa !== REV_GROWTH_SOURCE_FELDER.length) errs.push(`${where}: revGrowthSourcePeriodEnd/SourcePriorPeriodEnd nur teilweise vorhanden`);
  const b = r.revGrowthBasis;
  if (b !== null && !REV_GROWTH_BASES.includes(b) && !(g31Variant() === 'v2' && b === 'ttm')) errs.push(`${where}: revGrowthBasis=${JSON.stringify(b)}`);
  for (const k of [...REV_GROWTH_FELDER.slice(1), ...REV_GROWTH_SOURCE_FELDER.filter(k => k in r)]) {
    if (r[k] !== null && isoTag(r[k]) !== r[k]) errs.push(`${where}: ${k}=${JSON.stringify(r[k])} kein ISO-Tag|null`);
    if (r[k] !== null && (b === null || b === 'none')) errs.push(`${where}: ${k} gesetzt bei revGrowthBasis=${JSON.stringify(b)}`);
  }
  const ohneZahl = (r.revGrowthYoYPct ?? null) === null;
  if (b === 'none' && !ohneZahl) errs.push(`${where}: revGrowthBasis 'none' trotz revGrowthYoYPct=${r.revGrowthYoYPct}`);
  if (b !== null && b !== 'none' && ohneZahl) errs.push(`${where}: revGrowthBasis=${JSON.stringify(b)} ohne revGrowthYoYPct`);
}
// Tag 1401: valueFlags. Absence is the normal state (no open value item). When present: a
// non-empty list, each entry one open cell of data-health/value-open-items.json with the shape
// lib/value-open-items.js valueFlagsByTicker() writes. Quarterly fields carry their period end,
// marketCap none; factor is null exactly when the new value is 0.
// The per-flag rule lives in lib/value-open-items.js valueFlagProblems() (the reader drops a
// flag that breaks it, so a schema-valid list with one bad cell cannot turn this gate red).
function checkValueFlags(r, where, errs) {
  if (!('valueFlags' in r)) return;
  const vf = r.valueFlags;
  if (!Array.isArray(vf) || !vf.length) { errs.push(`${where}: valueFlags not a non-empty array`); return; }
  vf.forEach((f, i) => { for (const p of valueFlagProblems(f)) errs.push(`${where}: valueFlags[${i}].${p}`); });
}
// Datei-Ebene: das Feld ist entweder auf ALLEN Zeilen da oder auf KEINER. Die Zeilen-Pruefung
// oben laesst Abwesenheit durch (Altbestand trug das Feld nie) und kann deshalb einen halb
// verdrahteten Erzeuger nicht sehen. Der Writer fuehrt die Felder in ROW_FIELDS und
// setzt sie auf JEDER Zeile (undefined -> null) — Uneinheitlichkeit innerhalb einer Datei ist
// damit kein legitimer Zustand, sondern ein kaputter Producer. Kein Falsch-Rot-Risiko: alte
// Dateien haben es auf keiner Zeile, neue auf jeder.
// 03.08. verallgemeinert (war auf einmalertragPrognose gepinnt): shareDilution braucht exakt
// dieselbe Pruefung, und zwei Kopien derselben Regel laufen irgendwann auseinander.
function checkFeldHomogen(rows, feld, where, errs) {
  if (!Array.isArray(rows) || rows.length < 2) return;
  const mit = rows.filter((r) => r && typeof r === 'object' && feld in r).length;
  if (mit !== 0 && mit !== rows.length) {
    errs.push(`${where}: ${feld} nur auf ${mit} von ${rows.length} Zeilen vorhanden — halb verdrahteter Producer (das Feld steht in ROW_FIELDS und muss auf jeder Zeile stehen)`);
  }
}
// enum|null field must be PRESENT and either null or one of the allowed values.
function checkEnumOrNull(r, key, allowed, where, errs) {
  if (!(key in r)) errs.push(`${where}: ${key} missing`);
  else if (r[key] !== null && !allowed.includes(r[key])) errs.push(`${where}: ${key}=${JSON.stringify(r[key])}`);
}
// boolean|null field must be PRESENT and either null or a boolean (2.10 cohortFallback on survival rows).
function checkBoolOrNull(r, key, where, errs) {
  if (!(key in r)) errs.push(`${where}: ${key} missing`);
  else if (r[key] !== null && typeof r[key] !== 'boolean') errs.push(`${where}: ${key} not boolean|null`);
}
// Task 2.10: cohortN/cohortFallback on a SCORED row (board/overview) are Pflicht + NON-null: cohortN a
// finite number, cohortFallback a boolean. Field removal or type corruption -> violation (exit 1).
function checkCohortScored(r, where, errs) {
  if (!('cohortN' in r)) errs.push(`${where}: cohortN missing`);
  else if (!Number.isFinite(r.cohortN)) errs.push(`${where}: cohortN not finite`);
  if (!('cohortFallback' in r)) errs.push(`${where}: cohortFallback missing`);
  else if (typeof r.cohortFallback !== 'boolean') errs.push(`${where}: cohortFallback not boolean`);
}

// Pflicht-Metadaten carried by board + overview + survival rows.
// All are "Pflicht (nullable)" per schema-doc 3/4/5.
function validateGeo(r, where, errs) {
  checkProducerName(r, where, errs);
  checkStrOrNull(r, 'country', where, errs);
  checkStrOrNull(r, 'region', where, errs);
  checkStrOrNull(r, 'sector', where, errs);
  checkNumOrNull(r, 'marketCap', where, errs);
  // Daylauf 7 (24.10.): the absolute size class follows the size. Additive OPTIONAL like the other
  // K-3 fields; null stays legal next to a size because the guard branch in ergaenzeWaehrungsbeleg
  // nulls the class when it replaces marketCap.
  checkOptionalEnumOrNull(r, 'mcapKlasse', VALID_MCAP, where, errs);
  if (Number.isFinite(r.marketCap) && r.marketCap <= 0) errs.push(`${where}: marketCap=${r.marketCap} not > 0`);
  const klasse = r.mcapKlasse ?? null;
  if (r.marketCap === null && klasse !== null) errs.push(`${where}: mcapKlasse=${JSON.stringify(klasse)} without marketCap`);
  else if (Number.isFinite(r.marketCap) && klasse !== null && klasse !== mcapKlasseOf(r.marketCap)) {
    errs.push(`${where}: mcapKlasse=${JSON.stringify(klasse)} does not match marketCap ${r.marketCap} (${mcapKlasseOf(r.marketCap)})`);
  }
  // Chunk 4a (16.08.): die Einheit der Groesse und der Nachweis ihrer Umrechnung.
  // Additiv OPTIONAL wie revGrowthYoYPct — bereits gespeicherte v1-Dateien tragen die
  // Felder nicht und duerfen Karls rotes X nicht ausloesen. Sind sie da, werden sie voll
  // geprueft: marketCap ist im v1-Vertrag IMMER USD, ein anderer Wert waere ein Bruch.
  checkOptionalEnumOrNull(r, 'marketCapCurrency', ['USD'], where, errs);
  checkOptionalPositiveNumOrNull(r, 'tradingFxRateApplied', where, errs);
  // 29.08. (Abhilfe A, Coverage-Akte): Belegpunkte neben coverageAxes. Additiv OPTIONAL —
  // bereits ausgelieferte v1-Dateien tragen sie nicht und duerfen nicht rot werden.
  checkOptionalZaehlerOrNull(r, 'qPunkte', where, errs);
  // N7: der Vertrag sagt `number >= 0 | null` (Doku Zeile 101) — eine negative Spanne
  // ist keine Spanne. Bisher stand hier der vorzeichenblinde Pruefer, waehrend qPunkte
  // eine Zeile hoeher voll geprueft wird; die Asymmetrie war unbegruendet.
  checkOptionalSpanneOrNull(r, 'qSpanTage', where, errs);
  checkOptionalNumOrNull(r, 'revGrowthYoYPct', where, errs);
  checkOptionalNumOrNull(r, 'overviewValueLegacy', where, errs);   // G31 switch 18.10. additiv OPTIONAL
  checkOverviewPeriods(r, where, errs);                             // P267 additiv OPTIONAL
  checkRevGrowthBasis(r, where, errs);                             // 01.10. additiv OPTIONAL
  checkRevAccelerationBasis(r, where, errs);                       // 07.11. additiv OPTIONAL
  checkOptionalProfitStreak(r, where, errs);                       // 4.5 additiv OPTIONAL
  checkEinmalertragPrognose(r, where, errs);                       // F-2 Stufe 1 additiv OPTIONAL
  checkEinmalertragBewertbarkeit(r, where, errs);                   // Urteil 16.08. additiv OPTIONAL
  checkShareDilution(r, where, errs);                              // 03.08. Betrag zur Verwaesserungs-Lampe
  checkValueFlags(r, where, errs);                                 // Tag 1401 additiv OPTIONAL
  checkEnumOrNull(r, 'phase', VALID_PHASE, where, errs);
  checkEnumOrNull(r, 'mcapBand', VALID_MCAP, where, errs);
  checkEnumOrNull(r, 'ipoRecency', VALID_IPO, where, errs);
  checkEnumOrNull(r, 'profitTier', VALID_PROFITTIER, where, errs); // 1.2
  checkNumOrNull(r, 'ipoYear', where, errs);                       // 1.2 (durchgereicht)
  // 2.2: ath additiv OPTIONAL — Abwesenheit/null legitim; WENN present, muss die Form stimmen.
  if ('ath' in r && r.ath !== null) {
    if (typeof r.ath !== 'object') errs.push(`${where}: ath not object|null`);
    else {
      if (!Number.isFinite(r.ath.distancePct)) errs.push(`${where}: ath.distancePct not finite`);
      if (typeof r.ath.athDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.ath.athDate)) errs.push(`${where}: ath.athDate`);
      if (!Number.isFinite(r.ath.monthsAgo) || r.ath.monthsAgo < 0) errs.push(`${where}: ath.monthsAgo`);
    }
  }
  checkKartenFelder(r, where, errs);
}

/**
 * Card data contract (23.11.2026), additive OPTIONAL: when present, a value has its reason code exactly
 * when it is null, and a shown value carries its own dates and source.
 * @param {object} r Export row. @param {string} where Row locator. @param {string[]} errs Collected errors.
 */
function checkKartenFelder(r, where, errs) {
  if (!('price12m' in r)) return; // a row from before the card contract
  const code = (v, erlaubt) => typeof v === 'string' && erlaubt.includes(v.split(':')[0]);
  const wert = (k) => (r[k] === undefined ? null : r[k]);
  const paar = (feld, grund, codes) => {
    if (wert(feld) === null && !code(r[grund], codes)) errs.push(`${where}: ${feld} null without a known ${grund} (${JSON.stringify(r[grund])})`);
    if (wert(feld) !== null && grund in r) errs.push(`${where}: ${grund} next to a shown ${feld}`);
  };
  paar('ath', 'athReason', ATH_REASON_CODES_EXPORT);
  if (r.price12m !== null) {
    const p = r.price12m;
    const ok = p && typeof p === 'object' && isCalendarDay(p.fromDate) && isCalendarDay(p.toDate)
      && Number.isFinite(p.fromClose) && p.fromClose > 0 && Number.isFinite(p.toClose) && p.toClose > 0
      && p.source === PRICE12M_SOURCE && Number.isFinite(p.changePct)
      && Math.abs(p.changePct - Math.round((p.toClose / p.fromClose - 1) * 1000) / 10) <= 0.05;
    let fenster = false;
    if (ok) { // fromDate lies on or before toDate minus one year, at most the gap tolerance earlier
      const ziel = new Date(p.toDate + 'T00:00:00Z'); ziel.setUTCFullYear(ziel.getUTCFullYear() - 1);
      const abstand = (ziel.getTime() - Date.parse(p.fromDate + 'T00:00:00Z')) / 86400000;
      fenster = abstand >= 0 && abstand <= PRICE12M_GAP_DAYS;
    }
    if (!ok || !fenster) errs.push(`${where}: price12m malformed, outside its 12-month window, or changePct does not follow from its closes`);
    if (r.ath && typeof r.ath.lastDate === 'string' && ok && p.toDate !== r.ath.lastDate) _price12mNebenAth.n++; // report-only (warnePrice12mStand)
  }
  paar('price12m', 'price12mReason', ['no-series', 'short-series', 'gap', 'jump', 'stale-series', 'store-unreadable']);
  // FCF: the rule40 rows carry their own margin (always shown there) and no reason key.
  if ('fcfMarginReason' in r || ('fcfMarginPct' in r && !('r40' in r))) {
    if (wert('fcfMarginPct') !== null) {
      if (!Number.isFinite(r.fcfMarginPct) || r.fcfMarginPct > MAX_FCF_MARGIN_PCT || r.fcfMarginPct < -SUPPRESS_ABS_PCT) errs.push(`${where}: fcfMarginPct=${r.fcfMarginPct}`);
      if (r.fcfMarginSource !== 'sec-ttm' && r.fcfMarginSource !== 'yahoo-fts-ttm') errs.push(`${where}: fcfMarginSource=${JSON.stringify(r.fcfMarginSource)}`);
      if (!isCalendarDay(r.fcfMarginPeriodEnd)) errs.push(`${where}: fcfMarginPeriodEnd missing, the margin would have no period`);
      else if (dataDay() && r.fcfMarginPeriodEnd > dataDay()) errs.push(`${where}: fcfMarginPeriodEnd ${r.fcfMarginPeriodEnd} after the data day`);
    } else if (wert('fcfMarginSource') !== null || wert('fcfMarginPeriodEnd') !== null) {
      errs.push(`${where}: fcfMarginSource/PeriodEnd without a margin`);
    }
    paar('fcfMarginPct', 'fcfMarginReason', FCF_REASON_CODES);
  }
}
const ATH_REASON_CODES_EXPORT = Object.freeze([...(ATH_REASON_CODES || []), 'state-unreadable']); // empty list in sandbox stubs
// Rows whose price12m ends on another day than their ath (the store is behind ath-state): counted by the check.
const _price12mNebenAth = { n: 0 };
/** One warning when price12m and ath stand on different days (wrong price store in the run). @returns {number} count. */
function warnePrice12mStand() {
  const n = _price12mNebenAth.n;
  _price12mNebenAth.n = 0; // one report per check run, so repeated checks in one process do not add up
  if (n > 0) console.log(`::warning::[card] ${n} rows: price12m.toDate differs from ath.lastDate — the price store is not the one ath-state was advanced from (FINDASH_PRICES_DIR).`);
  return n;
}

// Belegbarkeits-Gate, BEIDE Richtungen — der eigentliche Waechter der Regel:
//   (a) eine gegatete Zeile darf KEINEN Rang tragen und MUSS ihren Grund tragen;
//   (b) eine belegte Zeile MUSS einen Rang tragen und darf KEINEN Grund tragen.
// Ohne (a) koennte eine Liste, die vergebeRaenge() nie gesehen hat, mit rank=i+1 stumm
// durchrutschen; ohne (b) koennte ein zu scharfes Gate stumm halbe Boards entrangen.
// Die Zeile bleibt in beiden Faellen sichtbar — score/ticker/Felder werden hier NICHT
// gelockert, nur die Rangnummer haengt am Gate.
function checkRangGate(r, where, errs, ranking) {
  const grund = rangGrund(r, ranking);
  if (grund) {
    if (r.rank !== null) errs.push(`${where}: rank=${JSON.stringify(r.rank)} trotz ${grund} — Belegbarkeits-Gate nicht angewandt`);
  } else if (!Number.isInteger(r.rank) || r.rank < 1) {
    errs.push(`${where}: rank`);
  }
  // Abwesend == null (additiv-optionales Feld, Praezedenz coverageAxes/B1): eine GERANKTE
  // Zeile darf das Feld weglassen. Eine ENTRANGTE nicht — ohne Grund waere sie stumm
  // verschwunden, und genau das soll nie wieder passieren.
  if ((r.rankGrund ?? null) !== grund) errs.push(`${where}: rankGrund=${JSON.stringify(r.rankGrund)}, erwartet ${JSON.stringify(grund)}`);
}

// Daylauf 7 (24.10.): score transparency fields (Task 2.11) on the 0-100 scale. Additive OPTIONAL:
// absence or null stays legal; a present value must be on the scale and must explain the score
// (score.js breakdown: final == scoreShrunk * burn * growth * cycle, capped by gedeckelt()).
const FACTOR_MAX = 1.05; // growth boost tops out at 1 + GROWTH_BOOST_K; burn and cycle are <= 1
// score and scoreShrunk are round1, the factors round3, so the published fields disagree by
// rounding alone: 0.05 (score) + 0.05 * 1.05 (scoreShrunk) + 3 * 0.0005 * 1.05 * scoreShrunk (factors).
// A flat 0.15 would turn rounding noise red: on the 24.10. export the exact per-row rounding bound
// exceeds 0.15 on 6,429 of 13,418 rows (largest bound 0.256; largest deviation seen 0.130).
const productTolerance = (shrunk) => 0.05 + 0.05 * FACTOR_MAX + 3 * 0.0005 * FACTOR_MAX * shrunk + 1e-3;
function checkScoreBreakdown(r, where, errs) {
  const s = r.scoreShrunk ?? null, f = r.factors ?? null;
  // Temporary cycle comparison: optional for old feeds, but both values must agree
  // with the same unchanged pre-factor score whenever either field is present.
  if (Object.hasOwn(r, 'scoreCycleLegacy') || (f && Object.hasOwn(f, 'cycleLegacy'))) {
    if (!(Number.isFinite(r.scoreCycleLegacy) && r.scoreCycleLegacy >= 0 && r.scoreCycleLegacy <= SCORE_MAX
      && Number.isFinite(f?.cycleLegacy) && f.cycleLegacy > 0 && f.cycleLegacy <= 1)) {
      errs.push(`${where}: scoreCycleLegacy/factors.cycleLegacy missing or invalid`);
    } else if (Number.isFinite(s) && Number.isFinite(f.burn) && Number.isFinite(f.growth)) {
      const legacyProduct = s * f.burn * f.growth * f.cycleLegacy;
      if (Math.abs(r.scoreCycleLegacy - Math.min(SCORE_MAX, legacyProduct)) > productTolerance(s)) {
        errs.push(`${where}: scoreCycleLegacy does not match scoreShrunk*factors.cycleLegacy`);
      }
    }
  }
  if (s !== null && !(Number.isFinite(s) && s >= 0 && s <= SCORE_MAX)) errs.push(`${where}: scoreShrunk=${JSON.stringify(s)} outside [0, ${SCORE_MAX}]`);
  if (f !== null) {
    const bad = ['burn', 'growth', 'cycle'].filter((k) => !(Number.isFinite(f[k]) && f[k] > 0 && f[k] <= FACTOR_MAX));
    if (bad.length) errs.push(`${where}: factors.${bad.join('/')} not finite in (0, ${FACTOR_MAX}]`);
    else if (Number.isFinite(s) && Number.isFinite(r.score)) {
      const product = s * f.burn * f.growth * f.cycle;
      if (Math.abs(r.score - Math.min(SCORE_MAX, product)) > productTolerance(s)) {
        errs.push(`${where}: score=${r.score} does not match scoreShrunk*factors=${product.toFixed(2)}`);
      }
    }
  }
  if (r.axisBreakdown != null && !Array.isArray(r.axisBreakdown)) errs.push(`${where}: axisBreakdown not array|null`);
  else if (Array.isArray(r.axisBreakdown)) {
    r.axisBreakdown.forEach((a, i) => {
      const pct = a?.pct ?? null;
      if (pct !== null && !(Number.isFinite(pct) && pct >= 0 && pct <= 100)) errs.push(`${where}: axisBreakdown[${i}].pct=${JSON.stringify(pct)} outside [0, 100]`);
    });
  }
}
// Per file: the Skalen-Deckel criterion declared at SCORE_MAX (more than 10 rows exactly at 100
// means the cap masks scale inflation) and, on full boards, a median that stays mid-scale.
// Master decision 24.10.: the cap count only WARNS. A capped 100 is not a wrong number (G2), and a
// violation here would stop the whole deploy; the median stays a hard violation.
const SCORE_AT_MAX_LIMIT = 10;
const FULL_MEDIAN_RANGE = [20, 80];
function checkScoreScale(rows, kind, errs, isFullBoard, file = kind) {
  const scores = rows.map((r) => r && r.score).filter(Number.isFinite).sort((a, b) => a - b);
  const atMax = scores.filter((x) => x === SCORE_MAX).length;
  if (atMax > SCORE_AT_MAX_LIMIT) console.warn(`::warning::${file}: ${atMax} rows at score ${SCORE_MAX} (Skalen-Deckel criterion: at most ${SCORE_AT_MAX_LIMIT}; the cap may mask scale inflation)`);
  if (!isFullBoard || !scores.length) return;
  const median = (scores[(scores.length - 1) >> 1] + scores[scores.length >> 1]) / 2;
  if (median < FULL_MEDIAN_RANGE[0] || median > FULL_MEDIAN_RANGE[1]) errs.push(`${kind}: median score ${median} outside [${FULL_MEDIAN_RANGE.join(', ')}]`);
}

// W8: the two reason fields, when present: right shape, and only on a row whose display field is empty.
function checkTextGruende(r, where, errs) {
  if (Object.hasOwn(r, 'ffoReason')) {
    const g = r.ffoReason, flat = Object.hasOwn(r, 'overviewKind');
    if (!g || typeof g !== 'object' || !FFO_GRUND_CODES.includes(g.code) || typeof g.reason !== 'string' || !g.reason) errs.push(`${where}: ffoReason=${JSON.stringify(g)}`);
    if ((flat ? r.overviewKind : r.overview?.kind) !== 'ffo-badge' || (flat ? r.overviewValue : r.overview?.value) !== null) errs.push(`${where}: ffoReason on a row without an empty FFO pill`);
  }
  if (Object.hasOwn(r, 'revGrowthReason')) {
    if (typeof r.revGrowthReason !== 'string' || !r.revGrowthReason) errs.push(`${where}: revGrowthReason=${JSON.stringify(r.revGrowthReason)}`);
    if (r.revGrowthYoYPct !== null) errs.push(`${where}: revGrowthReason with revGrowthYoYPct=${JSON.stringify(r.revGrowthYoYPct)}`);
  }
}

// W8 EX-01: profitSplit, when present, must be exactly the formula-derived map for the listed boards.
function checkProfitSplit(mk, ids, registry, kind, errs) {
  if (!Object.hasOwn(mk, 'profitSplit')) return;
  const expected = profitSplitMap(ids, registry);
  const got = mk.profitSplit;
  if (!got || typeof got !== 'object' || Array.isArray(got)) { errs.push(`${kind}: profitSplit not an object`); return; }
  for (const k of new Set([...Object.keys(expected), ...Object.keys(got)])) {
    if (got[k] !== expected[k]) errs.push(`${kind}: profitSplit.${k}=${JSON.stringify(got[k])}, formula says ${JSON.stringify(expected[k])}`);
  }
}

function validateBoardRow(r, where, errs, ranking) {
  if (!r || typeof r !== 'object') { errs.push(`${where}: not an object`); return; }
  if (typeof r.ticker !== 'string' || !r.ticker) errs.push(`${where}: ticker`);
  if (!Number.isFinite(r.score)) errs.push(`${where}: score not finite`);
  checkRangGate(r, where, errs, ranking); // 18.08.: rank ist gate-abhaengig (int>=1 ODER null+Grund)
  if (!VALID_TRACK.includes(r.track)) errs.push(`${where}: track=${JSON.stringify(r.track)}`);
  if (!Array.isArray(r.lamps)) errs.push(`${where}: lamps not array`);
  checkLampsUnjudged(r, where, errs);
  // overview: Pflicht (nullable). Key must be present. If object, kind/value/companion checked.
  if (!('overview' in r)) errs.push(`${where}: overview missing`);
  else if (r.overview !== null) {
    if (typeof r.overview !== 'object') errs.push(`${where}: overview not object|null`);
    else {
      if (!VALID_OVKIND.includes(r.overview.kind)) errs.push(`${where}: overview.kind=${JSON.stringify(r.overview.kind)}`);
      if (!('value' in r.overview)) errs.push(`${where}: overview.value missing`);
      else if (r.overview.value !== null && !Number.isFinite(r.overview.value)) errs.push(`${where}: overview.value not finite|null`);
      if (!('companion' in r.overview)) errs.push(`${where}: overview.companion missing`);
      else if (r.overview.companion !== null && !Number.isFinite(r.overview.companion)) errs.push(`${where}: overview.companion not finite|null`);
    }
  }
  validateGeo(r, where, errs);
  checkCohortScored(r, where, errs); // 2.10: cohortN finite + cohortFallback boolean (Pflicht)
  checkScoreBreakdown(r, where, errs);
  checkTextGruende(r, where, errs);
}

function validateOverviewRow(r, where, errs, ranking) {
  if (!r || typeof r !== 'object') { errs.push(`${where}: not an object`); return; }
  checkRangGate(r, where, errs, ranking); // 18.08.: Belegbarkeits-Gate, s. checkRangGate
  if (typeof r.ticker !== 'string' || !r.ticker) errs.push(`${where}: ticker`);
  if (typeof r.formulaId !== 'string' || !r.formulaId) errs.push(`${where}: formulaId`);
  if (!VALID_TRACK.includes(r.track)) errs.push(`${where}: track=${JSON.stringify(r.track)}`);
  if (!Number.isFinite(r.score)) errs.push(`${where}: score not finite`);
  // FLAT overview badge fields (Pflicht nullable): kind enum, value/companion number|null.
  checkEnumOrNull(r, 'overviewKind', VALID_OVKIND, where, errs);
  checkNumOrNull(r, 'overviewValue', where, errs);
  checkNumOrNull(r, 'overviewCompanion', where, errs);
  if (!Array.isArray(r.lamps)) errs.push(`${where}: lamps not array`);
  checkLampsUnjudged(r, where, errs);
  validateGeo(r, where, errs);
  checkCohortScored(r, where, errs); // 2.10: cohortN finite + cohortFallback boolean (Pflicht)
  checkScoreBreakdown(r, where, errs);
  checkTextGruende(r, where, errs);
}

// Lamps with an open verdict: only a non-empty list of known names, none of them lit on the same row.
const UNJUDGED_LAMPS = Object.freeze(['shortRunway']);
function checkLampsUnjudged(r, where, errs) {
  if (!Object.hasOwn(r, 'lampsUnjudged')) return;
  const u = r.lampsUnjudged;
  if (!Array.isArray(u) || !u.length || new Set(u).size !== u.length || u.some(l => !UNJUDGED_LAMPS.includes(l) || (Array.isArray(r.lamps) && r.lamps.includes(l)))) errs.push(`${where}: lampsUnjudged=${JSON.stringify(u)}`);
}

// 'unproven' stands exactly beside a withheld figure: cash flows out, but the store has no line for short-term investments.
// null beside an empty figure means that an input is missing.
const RUNWAY_BASES = Object.freeze(['unproven']);
function checkRunwayBasis(r, where, errs) {
  const { runwayBasis: basis, runwayQuarters: q } = r;
  if (basis !== null && !RUNWAY_BASES.includes(basis)) errs.push(`${where}: runwayBasis=${JSON.stringify(basis)}`);
  else if (basis !== null && (basis === 'unproven') !== (q === null)) errs.push(`${where}: runwayBasis=${JSON.stringify(basis)} beside runwayQuarters=${q}`);
}

function validateSurvivalRow(r, where, errs) {
  if (!r || typeof r !== 'object') { errs.push(`${where}: not an object`); return; }
  // Survival ist von Belegbarkeits-Gate AUSGENOMMEN (nie gescort, traegt coverageAxes nie):
  // rank bleibt Pflicht-Integer, rankGrund muss null sein. Die Ausnahme steht hier als
  // Waechter, nicht nur als Kommentar — ein versehentlich gegatetes survival.json faellt auf.
  if (!Number.isInteger(r.rank) || r.rank < 1) errs.push(`${where}: rank`);
  if ((r.rankGrund ?? null) !== null) errs.push(`${where}: rankGrund=${JSON.stringify(r.rankGrund)} auf survival-Zeile (dort greift kein Gate)`);
  // Dieselbe Ausnahme, dieselbe Bauart (Vertrag docs/findash-export-v1.md §4):
  // survival-Zeilen sind nie gescort, tragen kein coverageAxes und haben deshalb keine
  // Beleg-Behauptung zu stuetzen. Ein qPunkte/qSpanTage hier waere ein Beleg fuer eine
  // Behauptung, die es nicht gibt — und passierte den --check bisher sauber.
  for (const key of ['qPunkte', 'qSpanTage']) {
    if (key in r) errs.push(`${where}: ${key} auf survival-Zeile (dort gibt es keine coverageAxes-Behauptung zu belegen)`);
  }
  if (typeof r.ticker !== 'string' || !r.ticker) errs.push(`${where}: ticker`);
  if (!('runwayQuarters' in r)) errs.push(`${where}: runwayQuarters missing`);
  else if (r.runwayQuarters !== null && !Number.isFinite(r.runwayQuarters)) errs.push(`${where}: runwayQuarters not finite|null`);
  if ('runwayBasis' in r) checkRunwayBasis(r, where, errs);
  if (!Array.isArray(r.lamps)) errs.push(`${where}: lamps not array`);
  checkLampsUnjudged(r, where, errs);
  validateGeo(r, where, errs);
  // 2.10: survival-Zeilen sind NIE gescort -> cohortN/cohortFallback nullable (present + null|Typ).
  checkNumOrNull(r, 'cohortN', where, errs);
  checkBoolOrNull(r, 'cohortFallback', where, errs);
}

// Hull-level coverage marker: Pflicht (value nullable). Key must be present; if
// present-and-nonnull it must be a well-typed object (schema-doc 2).
function validateCoverage(mk, kind, errs) {
  if (!('coverage' in mk)) { errs.push(`${kind}: coverage missing`); return; }
  const c = mk.coverage;
  if (c === null) return;
  if (typeof c !== 'object') { errs.push(`${kind}: coverage not object|null`); return; }
  if (!VALID_COVERAGE_STATUS.includes(c.status)) errs.push(`${kind}: coverage.status=${JSON.stringify(c.status)}`);
  if (typeof c.degraded !== 'boolean') errs.push(`${kind}: coverage.degraded not boolean`);
  if (typeof c.blocked !== 'boolean') errs.push(`${kind}: coverage.blocked not boolean`);
  if (!Number.isFinite(c.coverage_pct)) errs.push(`${kind}: coverage.coverage_pct not finite`);
}

// R2.18: rank is Number.isInteger(>=1)-checked above but that alone is tautological — rank
// is derived as i+1 from array position (mapBoardRow/mapOverviewRow/mapSurvivalRow), so a
// type check can never contradict a broken sort. Two INDEPENDENT value checks close that gap:
//   checkRankSequence  — rank must equal 1-based index within ITS list (pins the derivation
//                         promise; catches rank getting decoupled from array position).
//   checkScoreDescending — score must be non-increasing (score.js produceRankings' byScore
//                         sort). Independent of rank: a broken upstream sort leaves rank=i+1
//                         internally consistent but scores out of order, so this is the check
//                         that actually catches a broken sort. Only wired where score.js
//                         GUARANTEES score-desc order (board tracks + overview.json) — survival
//                         is runway-desc and its rows carry no .score field at all.
// 18.08.: nicht mehr "rank === index+1" — eine vom Belegbarkeits-Gate entrangte Zeile bleibt
// an ihrer Array-Position stehen (rank:null) und verbraucht KEINE Rangnummer. Geprueft wird
// deshalb: die Raenge der uebrigen Zeilen sind in Array-Reihenfolge lueckenlos 1,2,3,… —
// genau die Zusage "kein Loch, wo eine Zeile herausfiel". Ohne Gate ist das identisch zum
// alten Check (jede Zeile gerankt -> Sollrang == index+1).
function checkRankSequence(rows, where, errs) {
  let soll = 0;
  (rows || []).forEach((r, i) => {
    if (!r) return;
    if (r.rank === null) return;   // entrangt: haelt keinen Platz in der Rangfolge
    soll++;
    if (r.rank !== soll) errs.push(`${where}[${i}]: rank!=Sollrang (rank=${JSON.stringify(r.rank)}, erwartet ${soll})`);
  });
}
function checkScoreDescending(rows, where, errs) {
  for (let i = 1; i < (rows || []).length; i++) {
    const prev = rows[i - 1], cur = rows[i];
    if (prev && cur && Number.isFinite(cur.score) && Number.isFinite(prev.score) && cur.score > prev.score + 1e-9) {
      errs.push(`${where}[${i}]: score-Ordnung gebrochen (${cur.score} > ${prev.score})`);
    }
  }
}

function validateCohortCounts(counts, kind, errs) {
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) {
    errs.push(`${kind}: counts not an object`);
    return;
  }
  const keys = new Set(Object.keys(counts));
  for (const id of BRANCHES) {
    const perBoard = counts[id];
    if (!perBoard || typeof perBoard !== 'object' || Array.isArray(perBoard)) {
      errs.push(`${kind}: counts.${id} missing/not object`);
      continue;
    }
    for (const track of COHORT_TRACKS) {
      if (!isNonNegativeInteger(perBoard[track])) {
        errs.push(`${kind}: counts.${id}.${track}=${JSON.stringify(perBoard[track])}`);
      }
    }
  }
  for (const key of keys) {
    if (!BRANCHES.includes(key)) errs.push(`${kind}: counts unexpected key ${key}`);
  }
}

function cohortCountsForValidation(counts, id) {
  if (counts === undefined) return undefined;
  return counts && Object.prototype.hasOwnProperty.call(counts, id) ? counts[id] : null;
}

// T194: a consumer must be able to distinguish a complete track from a capped
// delivery without inferring it from array length. The validator ties that statement
// to both the actual arrays and index.json's full-cohort counts.
function validateCohortDelivery(mk, kind, errs, opts = {}) {
  const mode = opts.mode;
  const counts = opts.counts;
  const delivery = mk && mk.cohortDelivery;
  if (!delivery || typeof delivery !== 'object' || Array.isArray(delivery)) {
    errs.push(`${kind}: cohortDelivery missing/not object`);
    return;
  }
  const expectedCap = mode === 'full' ? null : BOARD_TRACK_CAP;
  const expectedFullBoard = mode === 'full' ? null : `full/${kind}.json`;
  if (delivery.cap !== expectedCap) {
    errs.push(`${kind}: cohortDelivery.cap=${JSON.stringify(delivery.cap)}, expected ${JSON.stringify(expectedCap)}`);
  }
  if (delivery.fullBoard !== expectedFullBoard) {
    errs.push(`${kind}: cohortDelivery.fullBoard=${JSON.stringify(delivery.fullBoard)}, expected ${JSON.stringify(expectedFullBoard)}`);
  }
  for (const track of COHORT_TRACKS) {
    const descriptor = delivery[track];
    const where = `${kind}: cohortDelivery.${track}`;
    if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)) {
      errs.push(`${where} missing/not object`);
      continue;
    }
    const delivered = descriptor.delivered;
    const total = descriptor.total;
    if (!isNonNegativeInteger(delivered)) errs.push(`${where}.delivered=${JSON.stringify(delivered)}`);
    if (!isNonNegativeInteger(total)) errs.push(`${where}.total=${JSON.stringify(total)}`);
    if (typeof descriptor.truncated !== 'boolean') errs.push(`${where}.truncated=${JSON.stringify(descriptor.truncated)}`);

    if (Array.isArray(mk[track]) && isNonNegativeInteger(delivered) && delivered !== mk[track].length) {
      errs.push(`${where}.delivered=${delivered}, array length=${mk[track].length}`);
    }
    if (counts !== undefined) {
      const expectedTotal = counts && counts[track];
      if (!isNonNegativeInteger(expectedTotal)) {
        errs.push(`${where}: index count missing/invalid`);
      } else if (isNonNegativeInteger(total) && total !== expectedTotal) {
        errs.push(`${where}.total=${total}, index count=${expectedTotal}`);
      }
    }
    if (isNonNegativeInteger(delivered) && isNonNegativeInteger(total)) {
      const expectedTruncated = total > delivered;
      if (descriptor.truncated !== expectedTruncated) {
        errs.push(`${where}.truncated=${JSON.stringify(descriptor.truncated)}, expected ${expectedTruncated}`);
      }
      const expectedDelivered = mode === 'full' ? total : Math.min(total, BOARD_TRACK_CAP);
      if (delivered !== expectedDelivered) {
        errs.push(`${where}.delivered=${delivered}, expected ${expectedDelivered} for ${mode}`);
      }
    }
  }
}

// opts.forceDiagnostic (BH-160): true when the caller KNOWS mk is a QC board (quality/*, only
// reachable via validateQualityExport, which reads the file list off the QC index). QC boards
// are 'diagnostic' by construction (board-status.js) and can never legitimately be 'core' — a
// plain enum check lets a tampered 'core' slip through silently. validateFile stays reusable
// for HG boards (where 'core' is legitimate) by defaulting the flag off.
function validateFile(mk, kind, errs, opts = {}) {
  if (!mk || typeof mk !== 'object') { errs.push(`${kind}: not an object`); return; }
  if (mk.schema !== SCHEMA) errs.push(`${kind}: schema=${JSON.stringify(mk.schema)}`);
  if (typeof mk.generated_at !== 'string') errs.push(`${kind}: generated_at`);
  validateCoverage(mk, kind, errs);
  if (kind === 'index') {
    if (!Number.isFinite(mk.generatedFromSnapshots)) errs.push('index: generatedFromSnapshots');
    if (!Array.isArray(mk.branches) || mk.branches.length !== BRANCHES.length) errs.push('index: branches');
    if (!mk.boardStatus || typeof mk.boardStatus !== 'object') errs.push('index: boardStatus map missing');
    else {
      for (const [k, v] of Object.entries(mk.boardStatus)) {
        if (!VALID_BOARDSTATUS.includes(v)) errs.push(`index: boardStatus.${k}=${JSON.stringify(v)}`);
      }
      // BH-078: the loop above only checks PRESENT entries' enum value, never completeness —
      // a boardStatus map missing a branch (or carrying a stray extra key) slipped through with
      // zero violations. Pin exact key-set equality against BRANCHES.
      const bsKeys = new Set(Object.keys(mk.boardStatus));
      for (const b of BRANCHES) if (!bsKeys.has(b)) errs.push(`index: boardStatus missing key ${b}`);
      for (const k of bsKeys) if (!BRANCHES.includes(k)) errs.push(`index: boardStatus unexpected key ${k}`);
    }
    if (!mk.counts || typeof mk.counts !== 'object') errs.push('index: counts');
    else if (opts.requireCohortCounts) validateCohortCounts(mk.counts, 'index', errs);
    if (!Number.isFinite(mk.survivalCount)) errs.push('index: survivalCount');
    if (!mk.excluded || typeof mk.excluded !== 'object') errs.push('index: excluded');
    checkProfitSplit(mk, BRANCHES, require('../src/scoring/formulas'), 'index', errs);
    return;
  }
  if (kind === 'survival') {
    if (!Array.isArray(mk.rows)) { errs.push('survival: rows not array'); return; }
    mk.rows.forEach((r, i) => validateSurvivalRow(r, `survival[${i}]`, errs));
    checkRankSequence(mk.rows, 'survival.rows', errs); // R2.18 (a) — runway-desc, no .score -> no (b) here
    return;
  }
  if (kind === 'overview') {
    if (!Array.isArray(mk.rows)) { errs.push('overview: rows not array'); return; }
    const ranking = rankableTickers(mk.rows); // brief sd-dup: the flat overview is its own ranking
    mk.rows.forEach((r, i) => validateOverviewRow(r, `overview[${i}]`, errs, ranking));
    checkRankSequence(mk.rows, 'overview.rows', errs);     // R2.18 (a)
    checkScoreDescending(mk.rows, 'overview.rows', errs);  // R2.18 (b) — overview.json is globally score-desc
    checkScoreScale(mk.rows, kind, errs, false, opts.file);
    mk.rows.forEach((r, i) => { if (r && 'newerPeriod' in r && !validNewerPeriod(r.newerPeriod)) errs.push(`overview[${i}]: newerPeriod outside its contract`); });
    if (splitPresent(mk, SPLIT_FIELDS.overview, 'overview', errs)) { // W21 draft
      const small = listOrEmpty(mk.rowsSmallcap);
      const rankingS = rankableTickers(small);
      small.forEach((r, i) => validateOverviewRow(r, `overview.smallcap[${i}]`, errs, rankingS));
      checkSmallcapSplit(mk.rows, small, 'overview', errs); // also rank sequence and score order of the small list
      checkRowsExpected(mk, SPLIT_LISTS.overview, 'overview', errs);
      for (const [liste, feld] of [[mk.rows, 'rowsTotal'], [small, 'rowsSmallcapTotal']]) {
        const total = mk.smallcapSplit && mk.smallcapSplit[feld];
        if (!Number.isInteger(total) || total < liste.length) errs.push(`overview.smallcapSplit.${feld}=${JSON.stringify(total)} below ${liste.length} delivered rows`);
      }
      checkScoreScale(small, 'overview.smallcap', errs, false, opts.file);
      small.forEach((r, i) => { if (r && 'newerPeriod' in r && !validNewerPeriod(r.newerPeriod)) errs.push(`overview.smallcap[${i}]: newerPeriod outside its contract`); });
    }
    return;
  }
  // board file: branch (Pflicht, = filename) + profitable/unprofitable arrays of BoardRow.
  if (typeof mk.branch !== 'string' || mk.branch !== kind) errs.push(`${kind}: branch=${JSON.stringify(mk.branch)}`);
  // BH-160: QC boards (opts.forceDiagnostic) are pinned to 'diagnostic' only — 'core' is
  // enum-legal for HG but a QC board can never be core (board-status.js:42).
  const allowedBoardStatus = opts.forceDiagnostic ? ['diagnostic'] : VALID_BOARDSTATUS;
  if (!allowedBoardStatus.includes(mk.boardStatus)) errs.push(`${kind}: boardStatus=${JSON.stringify(mk.boardStatus)}`);
  if (!Array.isArray(mk.profitable)) errs.push(`${kind}: profitable not array`);
  if (!Array.isArray(mk.unprofitable)) errs.push(`${kind}: unprofitable not array`);
  if (opts.deliveryMode) {
    validateCohortDelivery(mk, kind, errs, { mode: opts.deliveryMode, counts: opts.cohortCounts });
  }
  // Both tracks share one issuer set, including the small-cap lists and any supplied full cohort.
  const ranking = boardRanking(mk, opts.rankings);
  (mk.profitable || []).forEach((r, i) => validateBoardRow(r, `${kind}.profitable[${i}]`, errs, ranking));
  (mk.unprofitable || []).forEach((r, i) => validateBoardRow(r, `${kind}.unprofitable[${i}]`, errs, ranking));
  // W21 draft: the small-cap lists (absent without the switch) get the same homogeneity, period and scale checks.
  const alleZeilen = [].concat(mk.profitable || [], mk.unprofitable || [], mk.profitableSmallcap || [], mk.unprofitableSmallcap || []);
  checkFeldHomogen(alleZeilen, 'einmalertragPrognose', kind, errs);
  checkFeldHomogen(alleZeilen, 'einmalertragBewertbarkeit', kind, errs);
  checkFeldHomogen(alleZeilen, 'shareDilution', kind, errs);
  checkFeldHomogen(alleZeilen, 'revGrowthBasis', kind, errs);
  checkFeldHomogen(alleZeilen, 'revAccelerationBasis', kind, errs);
  checkFeldHomogen(alleZeilen, 'revGrowthBasisLegacy', kind, errs);
  checkFeldHomogen(alleZeilen, 'overviewValueLegacy', kind, errs);
  checkFeldHomogen(alleZeilen, 'overviewPeriod', kind, errs);
  checkFeldHomogen(alleZeilen, 'newerPeriod', kind, errs); // Stufe 4 label, lib/stale-period.js
  alleZeilen.forEach((r, i) => { if (r && 'newerPeriod' in r && !validNewerPeriod(r.newerPeriod)) errs.push(`${kind}[${i}]: newerPeriod outside its contract`); });
  checkScoreScale(alleZeilen, kind, errs, opts.deliveryMode === 'full', opts.file); // opts.file: label for the warning
  // R2.18: each track is its OWN score-desc list (score.js rankBy/byScore sorts profitable and
  // unprofitable separately), so rank(a)+score(b) are checked per track, not across both.
  checkRankSequence(mk.profitable, `${kind}.profitable`, errs);
  checkScoreDescending(mk.profitable, `${kind}.profitable`, errs);
  checkRankSequence(mk.unprofitable, `${kind}.unprofitable`, errs);
  checkScoreDescending(mk.unprofitable, `${kind}.unprofitable`, errs);
  if (splitPresent(mk, SPLIT_FIELDS.board, kind, errs)) { // W21 draft: the small-cap lists carry their own delivery and ranks
    const klein = { cohortDelivery: mk.smallcapSplit && mk.smallcapSplit.cohortDelivery, profitable: mk.profitableSmallcap, unprofitable: mk.unprofitableSmallcap };
    const eKlein = []; // kind stays the file id (it names full/<id>.json); messages say which list
    validateCohortDelivery(klein, kind, eKlein, { mode: 'topN' });
    errs.push(...eKlein.map(e => 'smallcap list: ' + e));
    checkRowsExpected(mk, SPLIT_LISTS.board, kind, errs);
    for (const track of COHORT_TRACKS) {
      const rows = klein[track];
      listOrEmpty(rows).forEach((r, i) => validateBoardRow(r, `${kind}.${track}Smallcap[${i}]`, errs, ranking));
      checkSmallcapSplit(mk[track], rows, `${kind}.${track}`, errs);
    }
  }
}

// Validate the ON-DISK export (what CI just wrote). Missing/unreadable file = breach.
function validateExport(outDir = OUT_DIR, opts = {}) {
  reportCycleRampDeadline(outDir, { now: opts.now, warn: opts.warn });
  const errs = [];
  const indexPath = path.join(outDir, 'index.json');
  const index = readJSONOrNull(indexPath);
  if (!index) errs.push('index: missing/unreadable');
  else validateFile(index, 'index', errs, { requireCohortCounts: true });
  const counts = index && index.counts && typeof index.counts === 'object' ? index.counts : undefined;
  for (const id of BRANCHES) {
    const mk = readJSONOrNull(path.join(outDir, id + '.json'));
    if (!mk) { errs.push(`${id}: missing/unreadable`); continue; }
    const full = readJSONOrNull(path.join(outDir, 'full', id + '.json')); // missing full/ is flagged by validateFullExport
    // W21 draft: on a split board the main lists are measured against the cohort without its small caps.
    const zahl = cohortCountsForValidation(counts, id), klein = mk.smallcapSplit && mk.smallcapSplit.cohortDelivery;
    validateFile(mk, id, errs, {
      file: id + '.json',
      deliveryMode: 'topN',
      cohortCounts: klein && zahl ? Object.fromEntries(COHORT_TRACKS.map(track => [track, zahl[track] - (klein[track] ? klein[track].total : NaN)])) : zahl,
      rankings: full ? cohortRankings(full) : undefined,
    });
  }
  for (const [name, kind] of [['overview.json', 'overview'], ['survival.json', 'survival']]) {
    const mk = readJSONOrNull(path.join(outDir, name));
    if (!mk) { errs.push(`${kind}: missing/unreadable`); continue; }
    validateFile(mk, kind, errs, { file: name });
  }
  return errs.concat(provenanceErrors(outDir, PROVENANCE_FILES(), opts.requireProvenance))
             .concat(validateFullExport(path.join(outDir, 'full'), counts)) // 19.08.: Vollboards, PFLICHT
             .concat(validateQualityExport(path.join(outDir, 'quality')))  // 3.2: QC-Board (empty when quality/ absent)
             .concat(validateSmallcapExport(path.join(outDir, 'smallcap'))); // 5.2: Small-Cap-Board (empty when smallcap/ absent)
}

// ---- Vollboard-Validierung (19.08.2026) ---------------------------------------------
// ANDERS ALS quality/ und smallcap/ ist full/ NICHT optional: run-screener.js schreibt die
// Quelle bei jedem Lauf, also gehoert zu jedem der 13 Branchen-Boards ein Vollboard. Fehlt
// eines, hat Karl fuer diese Branche wieder nur die ersten 100 Zeilen — und zwar OHNE dass
// irgendetwas es sagt. Genau diese Klasse (stumm halber Feed statt sichtbarem Ausfall) ist
// die teuerste in diesem Projekt, deshalb ein harter Verstoss statt eines Optional-Zweigs.
// Labels tragen ein 'full/'-Praefix, damit der Alarmkanal ein Vollboard-Problem von einem
// Board-Problem unterscheiden kann (dasselbe Muster wie quality/ und smallcap/).
function validateFullExport(fullDir = FULL_OUT_DIR, countsByBoard) {
  const raw = [];
  for (const id of BRANCHES) {
    const mk = readJSONOrNull(path.join(fullDir, id + '.json'));
    if (!mk) { raw.push(`${id}: missing/unreadable`); continue; }
    validateFile(mk, id, raw, {
      file: 'full/' + id + '.json',
      deliveryMode: 'full',
      cohortCounts: cohortCountsForValidation(countsByBoard, id),
    }); // dieselbe Board-Datei-Pruefung + T194 Vollstaendigkeitsbeleg gegen index.counts
  }
  return raw.map((e) => (e.startsWith('full/') ? e : 'full/' + e));
}

// ---- QC-Board validation (3.2) ------------------------------------------
// QC index is the HG index MINUS branches/survivalCount (QC has no survival board and a
// dynamic board set). Small dedicated check; the board+overview ROWS reuse validateFile /
// validateBoardRow / validateOverviewRow verbatim (no parallel row-validator).
function validateQualityIndex(mk, errs) {
  const kind = 'quality/index';
  if (!mk || typeof mk !== 'object') { errs.push(`${kind}: not an object`); return; }
  if (mk.schema !== SCHEMA) errs.push(`${kind}: schema=${JSON.stringify(mk.schema)}`);
  if (typeof mk.generated_at !== 'string') errs.push(`${kind}: generated_at`);
  validateCoverage(mk, kind, errs);
  if (!Number.isFinite(mk.generatedFromSnapshots)) errs.push(`${kind}: generatedFromSnapshots`);
  if (!Array.isArray(mk.boards) || !mk.boards.length) errs.push(`${kind}: boards`);
  if (!mk.boardStatus || typeof mk.boardStatus !== 'object') errs.push(`${kind}: boardStatus map missing`);
  else {
    // BH-078: QC boardStatus values are restricted to 'diagnostic' only (not the shared
    // VALID_BOARDSTATUS enum) — a manipulated 'core' in the QC index is a real breach, unlike
    // on an HG index where 'core' is legitimate.
    for (const [k, v] of Object.entries(mk.boardStatus)) {
      if (v !== 'diagnostic') errs.push(`${kind}: boardStatus.${k}=${JSON.stringify(v)}`);
    }
    // BH-078: exact key-set match against mk.boards — completeness, not just per-entry enum
    // (a missing or stray extra key previously produced zero violations).
    if (Array.isArray(mk.boards)) {
      const bsKeys = new Set(Object.keys(mk.boardStatus));
      for (const b of mk.boards) if (!bsKeys.has(b)) errs.push(`${kind}: boardStatus missing key ${b}`);
      for (const k of bsKeys) if (!mk.boards.includes(k)) errs.push(`${kind}: boardStatus unexpected key ${k}`);
    }
  }
  if (!mk.counts || typeof mk.counts !== 'object') errs.push(`${kind}: counts`);
  if (!mk.excluded || typeof mk.excluded !== 'object') errs.push(`${kind}: excluded`);
}

// Optional-when-absent: no quality/index.json on disk -> nothing to validate ([]). Once it
// exists, every board it lists + overview become Pflicht and are fully validated. All labels
// carry a 'quality/' prefix so the alarm channel never confuses a QC breach with an HG one.
// P1-Welle 1 / F-CGPT-040: readJSONOrNull liefert fuer "nicht da" und "da, aber unlesbar"
// dasselbe null — der Optional-Zweig machte daraus in BEIDEN Faellen "kein Verstoss", und
// --check bescheinigte einem vorhandenen, korrupten Index Schema-Konformitaet. existsSync
// trennt die Faelle (dasselbe Muster wie BH-137 in update-ath-state.js): abwesend bleibt
// optional, vorhanden-aber-unlesbar ist ein Verstoss.
function validateQualityExport(qoutDir = QOUT_DIR) {
  const raw = [];
  const idxPath = path.join(qoutDir, 'index.json');
  const idx = readJSONOrNull(idxPath);
  if (!idx) {
    if (fs.existsSync(idxPath)) raw.push('quality/index: present but unreadable/not JSON');
    return raw; // quality/ absent -> optional, no breach
  }
  validateQualityIndex(idx, raw);
  const boards = Array.isArray(idx.boards) ? idx.boards : [];
  for (const id of boards) {
    const stem = String(id).replace(/^quality-/, '');
    const mk = readJSONOrNull(path.join(qoutDir, stem + '.json'));
    if (!mk) { raw.push(`quality/${stem}: missing/unreadable`); continue; }
    // BH-160: forceDiagnostic — this file is KNOWN to be a QC board (came off idx.boards), so
    // boardStatus is pinned to 'diagnostic' here, unlike the HG board-file call below.
    validateFile(mk, stem, raw, { forceDiagnostic: true, file: `quality/${stem}.json` }); // reuses board-file check: branch===stem, boardStatus enum, every BoardRow
  }
  const ov = readJSONOrNull(path.join(qoutDir, 'overview.json'));
  if (!ov) raw.push('quality/overview: missing/unreadable');
  else validateFile(ov, 'overview', raw, { file: 'quality/overview.json' }); // reuses OverviewRow check
  return raw.map((e) => (e.startsWith('quality/') ? e : 'quality/' + e));
}

// ---- Small-Cap-Board validation (5.2) -----------------------------------
// Identisches Muster wie validateQualityIndex/validateQualityExport (dupliziert statt
// parametrisiert, s. Kommentar bei buildSmallcap). 'smallcap-'-Praefix statt 'quality-'.
// The profit signs engine.signTrack returns; a named sign basis must carry one of them.
const SMALLCAP_SIGNS = new Set(['profitable', 'unprofitable', 'unknown']);
function validateSmallcapIndex(mk, errs) {
  const kind = 'smallcap/index';
  if (!mk || typeof mk !== 'object') { errs.push(`${kind}: not an object`); return; }
  if (mk.schema !== SCHEMA) errs.push(`${kind}: schema=${JSON.stringify(mk.schema)}`);
  if (typeof mk.generated_at !== 'string') errs.push(`${kind}: generated_at`);
  validateCoverage(mk, kind, errs);
  if (!Number.isFinite(mk.generatedFromSnapshots)) errs.push(`${kind}: generatedFromSnapshots`);
  // W17 switch: no small firm has official figures yet (its admission starts at the size floor), so this list is empty on purpose.
  if (!Array.isArray(mk.boards) || (!mk.boards.length && !officialOnly())) errs.push(`${kind}: boards`);
  if (!mk.boardStatus || typeof mk.boardStatus !== 'object') errs.push(`${kind}: boardStatus map missing`);
  else {
    for (const [k, v] of Object.entries(mk.boardStatus)) {
      if (v !== 'diagnostic') errs.push(`${kind}: boardStatus.${k}=${JSON.stringify(v)}`);
    }
    if (Array.isArray(mk.boards)) {
      const bsKeys = new Set(Object.keys(mk.boardStatus));
      for (const b of mk.boards) if (!bsKeys.has(b)) errs.push(`${kind}: boardStatus missing key ${b}`);
      for (const k of bsKeys) if (!mk.boards.includes(k)) errs.push(`${kind}: boardStatus unexpected key ${k}`);
    }
  }
  if (!mk.counts || typeof mk.counts !== 'object') errs.push(`${kind}: counts`);
  if (!mk.excluded || typeof mk.excluded !== 'object') errs.push(`${kind}: excluded`);
  // Optional, additive: a named row says who and why; null means no small-cap store.
  if (mk.withheldMarketCaps != null && (!Array.isArray(mk.withheldMarketCaps) || mk.withheldMarketCaps.some(r => !r?.ticker || typeof r.reasonDe !== 'string' || !r.reasonDe.trim() || !(r.name === null || typeof r.name === 'string')))) errs.push(`${kind}: withheldMarketCaps`);
  // 5.2 Auflage 3: coverageFloor ist Pflicht (nullable) — der Beleg-Wert des data-abgeleiteten
  // Coverage-Gates dieses Laufs muss im Export ankommen, sonst ist Auflage 3 nicht nachpruefbar.
  if (!('coverageFloor' in mk)) errs.push(`${kind}: coverageFloor missing`);
  else if (mk.coverageFloor !== null && !Number.isFinite(mk.coverageFloor)) errs.push(`${kind}: coverageFloor not finite|null`);
  if (Array.isArray(mk.boards)) checkProfitSplit(mk, mk.boards, require('../src/scoring/formulas/smallcap'), kind, errs);
  // Optional, additive: every counted firm carries a stated reason, and the named thin-coverage firms
  // are exactly the ones the sealed pass counted.
  // `unreadable` entries name a file, not a firm: { file, reasonDe }. The shape { unreadable } alone (every snapshot
  // corrupt) has no reason lists and nothing to compare with the sealed count.
  if (mk.namedReasons != null && mk.namedReasons.unreadable !== undefined && (!Array.isArray(mk.namedReasons.unreadable) || !mk.namedReasons.unreadable.length || mk.namedReasons.unreadable.some(u => !u?.file || typeof u.reasonDe !== 'string' || !u.reasonDe.trim()))) errs.push(`${kind}: namedReasons.unreadable`);
  const onlyUnreadable = mk.namedReasons != null && Object.keys(mk.namedReasons).join() === 'unreadable';
  if (mk.namedReasons != null && !onlyUnreadable) {
    for (const k of ['belowFloor', 'aboveBand', 'noFreshValue', 'thinCoverage']) {
      const list = mk.namedReasons[k];
      if (!Array.isArray(list) || list.length !== mk.namedReasons.counts?.[k] || list.some(r => !r.ticker || !r.reasonDe)) errs.push(`${kind}: namedReasons.${k}`);
    }
    const counted = mk.excluded?.['smallcap-thin-coverage'] ?? 0;
    if (mk.namedReasons.counts?.thinCoverage !== counted) errs.push(`${kind}: namedReasons.thinCoverage=${mk.namedReasons.counts?.thinCoverage}, excluded says ${counted}`);
  }
  // Optional, additive: a group the renewal check cannot watch is named with its reason. A sign basis (any of axis,
  // sign, values present) also names its axis, a sign signTrack can return and its usable values, 0 up to its firms.
  const notMonitored = mk.reference?.notMonitored;
  const badSignBasis = g => ['axis', 'sign', 'values'].some(k => k in g) && (typeof g.axis !== 'string' || !g.axis || !SMALLCAP_SIGNS.has(g.sign) || !Number.isInteger(g.values) || g.values < 0 || g.values > g.firms);
  if (notMonitored != null && (!Array.isArray(notMonitored) || notMonitored.some(g => !g || typeof g !== 'object' || !g.group || !Number.isInteger(g.firms) || g.firms < 0 || !g.reasonDe || badSignBasis(g)))) errs.push(`${kind}: reference.notMonitored`);
  // Optional, additive: the floor in force is the one of the fixed reference, never a value of this run.
  if (mk.reference != null && (typeof mk.reference.version !== 'string' || mk.reference.coverageFloor !== mk.coverageFloor)) {
    errs.push(`${kind}: reference ${mk.reference.version} floor ${mk.reference.coverageFloor}, coverageFloor says ${mk.coverageFloor}`);
  }
}

// F-CGPT-040, identisch zu validateQualityExport.
function validateSmallcapExport(scoutDir = SCOUT_DIR, snapDir = SMALLCAP_SNAP_DIR, watchlistPath = path.join(ROOT, 'watchlist-smallcap.json')) {
  const raw = [];
  const idxPath = path.join(scoutDir, 'index.json');
  const idx = readJSONOrNull(idxPath);
  if (!idx) {
    if (fs.existsSync(idxPath)) raw.push('smallcap/index: present but unreadable/not JSON');
    return raw; // smallcap/ absent -> optional, no breach
  }
  validateSmallcapIndex(idx, raw);
  // The names must be exactly the withheld rows of the store: a row dropped from the list, or the whole list, would vanish without a trace.
  const withheld = smallcapWithheldMarketCaps(snapDir, watchlistPath);
  const nameList = rows => (Array.isArray(rows) ? rows : []).map(r => r?.ticker).join(' ');
  if (withheld && nameList(withheld) !== nameList(idx.withheldMarketCaps)) raw.push(`smallcap/index: withheldMarketCaps names [${nameList(idx.withheldMarketCaps)}], the store withholds [${nameList(withheld)}]`);
  // Each named reason is the one the prepared snapshot carries, not just any text.
  const named = new Map((Array.isArray(idx.withheldMarketCaps) ? idx.withheldMarketCaps : []).map(r => [r?.ticker, r]));
  for (const r of withheld || []) if (named.has(r.ticker) && named.get(r.ticker)?.reasonDe !== r.reasonDe) raw.push(`smallcap/index: withheldMarketCaps reason of ${r.ticker} differs from the store`);
  // So is each name (Codex R29 P3: a wrong company name beside the right ticker passed).
  for (const r of (withheld || []).filter(w => named.has(w.ticker))) if ((named.get(r.ticker)?.name ?? null) !== r.name) raw.push(`smallcap/index: withheldMarketCaps name of ${r.ticker} differs from the store`);
  const boards = Array.isArray(idx.boards) ? idx.boards : [];
  for (const id of boards) {
    const stem = String(id).replace(/^smallcap-/, '');
    const mk = readJSONOrNull(path.join(scoutDir, stem + '.json'));
    if (!mk) { raw.push(`smallcap/${stem}: missing/unreadable`); continue; }
    validateFile(mk, stem, raw, { forceDiagnostic: true, file: `smallcap/${stem}.json` });
  }
  const ov = readJSONOrNull(path.join(scoutDir, 'overview.json'));
  if (!ov) raw.push('smallcap/overview: missing/unreadable');
  else validateFile(ov, 'overview', raw, { file: 'smallcap/overview.json' });
  return raw.map((e) => (e.startsWith('smallcap/') ? e : 'smallcap/' + e));
}

// ---- runnable self-check: node scripts/write-findash-export.js --selftest ----
// Exercises the ACTUAL gate blind spots the Court proved (not just trivial cases):
// every Pflicht field on every row shape must trip a violation when tampered.
function selftest() {
  const assert = require('assert');
  const cleanBoard = {
    ticker: 'NVDA', name: 'NVIDIA Corporation', score: 88.2, track: 'profitable', lamps: ['peakMargin'],
    overview: { kind: 'gp', value: -0.055, companion: 89.1 },
    country: 'United States', region: 'North America', sector: 'Technology',
    marketCap: 5457368842240, phase: 'established', mcapBand: 'mega', ipoRecency: 'mature',
    profitTier: 'langfristig-profitabel', ipoYear: 1999,
    cohortN: 90, cohortFallback: false, // 2.10
    coverageAxes: '7/7', // 18.08.: eine gerankte Zeile MUSS ihre Belegbarkeit ausweisen (Gate)
  };
  const cleanOv = {
    ticker: 'NVDA', name: 'NVIDIA Corporation', formulaId: 'semiconductors', track: 'profitable', score: 94.9,
    overviewKind: 'gp', overviewValue: -1.17, overviewCompanion: 195.3, lamps: [],
    country: 'United States', region: 'North America', sector: 'Technology',
    marketCap: 33018304599.802, phase: 'inflected', mcapBand: 'large', ipoRecency: 'growth',
    cohortN: 90, cohortFallback: false, // 2.10
    coverageAxes: '7/7', // 18.08.: s. cleanBoard
  };
  const cleanSv = {
    ticker: 'PAH3.DE', name: 'Porsche Automobil Holding SE', runwayQuarters: 9999, runwayBasis: null, lamps: ['burning'],
    country: 'Germany', region: 'Europe', sector: 'Consumer Cyclical',
    marketCap: null, phase: null, mcapBand: 'small', ipoRecency: null,
    cohortN: null, cohortFallback: null, // 2.10: survival nie gescort -> nullable
  };
  const cleanErrs = (fn, mapped) => { const e = []; fn(mapped, 'r', e); return e; };
  assert.strictEqual(cleanErrs(validateBoardRow, mapBoardRow(cleanBoard, 0)).length, 0, 'clean board must validate');
  assert.strictEqual(cleanErrs(validateOverviewRow, mapOverviewRow(cleanOv, 0)).length, 0, 'clean overview must validate');
  assert.strictEqual(cleanErrs(validateSurvivalRow, mapSurvivalRow(cleanSv, 0)).length, 0, 'clean survival must validate');
  // negative overview.value + null companion round-trip
  assert.strictEqual(mapBoardRow({ ...cleanBoard, overview: { kind: 'gp', value: -1.17, companion: null } }, 5).overview.value, -1.17);

  // tamper matrix — each MUST produce >=1 violation. If any slips through with 0, the gate is blind.
  const trip = (fn, row, label) => { const e = []; fn(row, 't', e); assert.ok(e.length > 0, `TAMPER SLIPPED: ${label}`); };
  // Gegenstueck zu trip(): ein additiv-OPTIONALES Feld muss in seiner gueltigen Form
  // DURCHGEHEN. Ohne diese Richtung wuerde ein zu strenger Waechter unbemerkt Karls
  // einzigen Alarmkanal rot faerben, sobald das Feld einmal wirklich gefuellt ist.
  const pass_ = (fn, row, label) => { const e = []; fn(row, 't', e); assert.equal(e.length, 0, `FALSCH-ROT: ${label} -> ${e.join('; ')}`); };
  const b0 = mapBoardRow(cleanBoard, 0);
  trip(validateBoardRow, { ...b0, score: NaN }, 'board score NaN');
  trip(validateBoardRow, { ...b0, track: 'ghost' }, 'board track bad enum');
  trip(validateBoardRow, { ...b0, rank: undefined }, 'board rank removed');
  const bNoCountry = { ...b0 }; delete bNoCountry.country; trip(validateBoardRow, bNoCountry, 'board country missing');
  const bNoName = { ...b0 }; delete bNoName.name; trip(validateBoardRow, bNoName, 'board name missing');
  trip(validateBoardRow, { ...b0, name: 12345 }, 'board name number');
  trip(validateBoardRow, { ...b0, sector: 12345 }, 'board sector number');
  const bNoRegion = { ...b0 }; delete bNoRegion.region; trip(validateBoardRow, bNoRegion, 'board region missing');
  trip(validateBoardRow, { ...b0, marketCap: 'GARBAGE' }, 'board marketCap string');
  trip(validateBoardRow, { ...b0, phase: 'zombie' }, 'board phase bad enum');
  trip(validateBoardRow, { ...b0, mcapBand: 'huge' }, 'board mcapBand bad enum');
  trip(validateBoardRow, { ...b0, ipoRecency: 'ancient' }, 'board ipoRecency bad enum');
  trip(validateBoardRow, { ...b0, overview: { kind: 'TOTALLY-BOGUS', value: 1, companion: 1 } }, 'board overview.kind garbage');
  trip(validateBoardRow, { ...b0, overview: { kind: 'gp', value: NaN, companion: 1 } }, 'board overview.value NaN');
  trip(validateBoardRow, { ...b0, overview: { kind: 'gp', value: 1, companion: 'X' } }, 'board overview.companion garbage');
  trip(validateBoardRow, { ...b0, overview: { value: 1, companion: 1 } }, 'board overview.kind removed');
  trip(validateBoardRow, { ...b0, profitTier: 'zombie-tier' }, 'board profitTier bad enum');     // 1.2
  trip(validateBoardRow, { ...b0, ipoYear: 'GARBAGE' }, 'board ipoYear string');                 // 1.2
  const bNoTier = { ...b0 }; delete bNoTier.profitTier; trip(validateBoardRow, bNoTier, 'board profitTier missing'); // 1.2
  // 2.10: cohortN/cohortFallback Pflicht auf gescorten Zeilen (Tamper -> exit 1).
  trip(validateBoardRow, { ...b0, cohortN: 'GARBAGE' }, 'board cohortN string');
  const bNoN = { ...b0 }; delete bNoN.cohortN; trip(validateBoardRow, bNoN, 'board cohortN missing');
  trip(validateBoardRow, { ...b0, cohortFallback: 'yes' }, 'board cohortFallback non-boolean');
  const bNoFb = { ...b0 }; delete bNoFb.cohortFallback; trip(validateBoardRow, bNoFb, 'board cohortFallback missing');

  // 4.5 profitStreak — additiv OPTIONAL: Abwesenheit und null muessen DURCHGEHEN,
  // eine kaputte Form nicht. Beide Richtungen, sonst prueft der Waechter nur die haelfte.
  const bStreakOk = { ...b0, profitStreak: { jahre: 9, basis: 'opInc', tiefe: 16, mindestens: false, letzterVerlust: 2016 } };
  pass_(validateBoardRow, bStreakOk, 'board profitStreak valide Form geht durch');
  pass_(validateBoardRow, { ...b0, profitStreak: null }, 'board profitStreak null geht durch');
  pass_(validateBoardRow, b0, 'board ohne profitStreak geht durch');
  trip(validateBoardRow, { ...bStreakOk, profitStreak: { ...bStreakOk.profitStreak, jahre: -1 } }, 'board profitStreak jahre negativ');
  trip(validateBoardRow, { ...bStreakOk, profitStreak: { ...bStreakOk.profitStreak, basis: 'ebitda' } }, 'board profitStreak basis bad enum');
  trip(validateBoardRow, { ...bStreakOk, profitStreak: { ...bStreakOk.profitStreak, mindestens: 'ja' } }, 'board profitStreak mindestens non-boolean');
  // Die beiden inneren Widersprueche: eine Serie kann nicht laenger sein als die Reihe,
  // und wer bis zum Reihenanfang durchlaeuft, kann kein Verlustjahr in Sicht haben.
  trip(validateBoardRow, { ...bStreakOk, profitStreak: { ...bStreakOk.profitStreak, jahre: 20 } }, 'board profitStreak jahre > tiefe');
  trip(validateBoardRow, { ...bStreakOk, profitStreak: { ...bStreakOk.profitStreak, mindestens: true } }, 'board profitStreak mindestens+letzterVerlust');

  // F-2 Stufe 1 einmalertragPrognose — beide Richtungen. cleanBoard traegt lamps:['peakMargin'],
  // also KEINE Einmalertrags-Lampe: dort muss jeder Zustand auffliegen. Mit Lampe muss jeder der
  // vier gepflegten Zustaende durchgehen, ein unbekannter nicht.
  const bLampe = mapBoardRow({ ...cleanBoard, lamps: ['einmalertrag'] }, 0);
  for (const z of VALID_EINMALERTRAG_PROGNOSE) {
    pass_(validateBoardRow, { ...bLampe, einmalertragPrognose: z }, 'board einmalertragPrognose ' + z + ' mit Lampe geht durch');
    trip(validateBoardRow, { ...b0, einmalertragPrognose: z }, 'board einmalertragPrognose ' + z + ' OHNE Lampe');
  }
  pass_(validateBoardRow, { ...bLampe, einmalertragPrognose: null }, 'board einmalertragPrognose null geht durch');
  pass_(validateBoardRow, b0, 'board ohne einmalertragPrognose geht durch');
  trip(validateBoardRow, { ...bLampe, einmalertragPrognose: 'bestätigt' }, 'board einmalertragPrognose Umlaut-Variante');
  trip(validateBoardRow, { ...bLampe, einmalertragPrognose: 'toString' }, 'board einmalertragPrognose Prototyp-Name');
  trip(validateBoardRow, { ...bLampe, einmalertragPrognose: 1 }, 'board einmalertragPrognose Zahl');

  const o0 = mapOverviewRow(cleanOv, 0);
  trip(validateOverviewRow, { ...o0, track: 'ghost' }, 'overview track bad enum');
  trip(validateOverviewRow, { ...o0, overviewKind: 999 }, 'overview overviewKind number');
  trip(validateOverviewRow, { ...o0, overviewCompanion: 'GARBAGE' }, 'overview companion garbage');
  trip(validateOverviewRow, { ...o0, phase: 'zombie' }, 'overview phase bad enum');
  const oNoRank = { ...o0 }; delete oNoRank.rank; trip(validateOverviewRow, oNoRank, 'overview rank removed');
  const oNoN = { ...o0 }; delete oNoN.cohortN; trip(validateOverviewRow, oNoN, 'overview cohortN missing'); // 2.10
  trip(validateOverviewRow, { ...o0, cohortN: null }, 'overview cohortN null (scored row)');                 // 2.10

  const s0 = mapSurvivalRow(cleanSv, 0);
  const sNoRank = { ...s0 }; delete sNoRank.rank; trip(validateSurvivalRow, sNoRank, 'survival rank removed');
  trip(validateSurvivalRow, { ...s0, marketCap: 'GARBAGE' }, 'survival marketCap garbage');
  trip(validateSurvivalRow, { ...s0, phase: 'zombie' }, 'survival phase bad enum');
  trip(validateSurvivalRow, { ...s0, runwayBasis: 'current-assets' }, 'survival runwayBasis bad enum');
  trip(validateSurvivalRow, { ...s0, lampsUnjudged: [] }, 'survival lampsUnjudged empty');
  trip(validateSurvivalRow, { ...s0, lamps: ['shortRunway'], lampsUnjudged: ['shortRunway'] }, 'survival lamp lit and unjudged');
  trip(validateSurvivalRow, { ...s0, runwayBasis: 'unproven' }, 'survival figure beside unproven');
  trip(validateSurvivalRow, { ...s0, runwayQuarters: null, runwayBasis: 'cash-only' }, 'survival basis unknown to the interim');
  // M8 (Nacht-Sweep 29.08.): eine survival-Zeile MIT Belegpunkten passierte den --check
  // sauber, obwohl der Vertrag (§4) sie dort ausdruecklich ausschliesst. Beide
  // Richtungen: die saubere Zeile OHNE die Felder muss weiterhin durchgehen (die Pruefung
  // darf kein Pflichtfeld daraus machen), die Zeile MIT ihnen muss stolpern.
  assert.strictEqual(cleanErrs(validateSurvivalRow, s0).length, 0, 'survival ohne Belegpunkte muss sauber bleiben');
  trip(validateSurvivalRow, { ...s0, qPunkte: 4 }, 'survival qPunkte');
  trip(validateSurvivalRow, { ...s0, qPunkte: null }, 'survival qPunkte null');
  trip(validateSurvivalRow, { ...s0, qSpanTage: 546 }, 'survival qSpanTage');

  // N7: qSpanTage gegen den eigenen Vertrag (number >= 0 | null). Beide Richtungen —
  // die legitimen Werte (0, echte Spanne, null, Feld ganz abwesend) muessen sauber
  // durchgehen, sonst faerbt die Wache die 6,6 % A10-Nachzuegler falsch-rot.
  for (const gut of [0, 91, 546, null]) {
    assert.strictEqual(cleanErrs(validateBoardRow, { ...b0, qSpanTage: gut }).length, 0,
      `qSpanTage=${JSON.stringify(gut)} ist vertragsgemaess und darf nicht stolpern`);
  }
  trip(validateBoardRow, { ...b0, qSpanTage: -1 }, 'board qSpanTage negativ');
  trip(validateBoardRow, { ...b0, qSpanTage: NaN }, 'board qSpanTage NaN');

  // hull-level: coverage key missing / bad status, branch mismatch, boardStatus (2.1).
  const mkHull = (over = {}) => ({ schema: SCHEMA, generated_at: 'x', boardStatus: 'core', coverage: null, branch: 'energy', profitable: [], unprofitable: [], ...over });
  const mkIdx = (over = {}) => ({ schema: SCHEMA, generated_at: 'x', coverage: null, generatedFromSnapshots: 1, branches: BRANCHES, boardStatus: Object.fromEntries(BRANCHES.map(b => [b, 'core'])), counts: {}, survivalCount: 0, excluded: {}, ...over });
  let e, m;
  e = []; validateFile(mkHull(), 'energy', e); assert.strictEqual(e.length, 0, 'clean board hull must validate');
  m = mkHull(); delete m.coverage; e = []; validateFile(m, 'energy', e);
  assert.ok(e.some(x => /coverage missing/.test(x)), 'coverage key missing must trip');
  e = []; validateFile(mkHull({ branch: 'WRONG' }), 'energy', e);
  assert.ok(e.some(x => /branch=/.test(x)), 'branch mismatch must trip');
  e = []; validateFile(mkHull({ coverage: { status: 'bogus', degraded: true, blocked: false, coverage_pct: 20 } }), 'energy', e);
  assert.ok(e.some(x => /coverage\.status/.test(x)), 'bad coverage.status must trip');
  // 2.1 boardStatus gate: missing / bad enum on a board file must trip.
  m = mkHull(); delete m.boardStatus; e = []; validateFile(m, 'energy', e);
  assert.ok(e.some(x => /boardStatus/.test(x)), 'board boardStatus missing must trip');
  e = []; validateFile(mkHull({ boardStatus: 'bogus' }), 'energy', e);
  assert.ok(e.some(x => /boardStatus=/.test(x)), 'board boardStatus bad enum must trip');
  // index boardStatus map: clean passes, missing map / bad value trip.
  e = []; validateFile(mkIdx(), 'index', e); assert.strictEqual(e.length, 0, 'clean index must validate');
  e = []; validateFile(mkIdx({ boardStatus: { energy: 'bogus' } }), 'index', e);
  assert.ok(e.some(x => /boardStatus\.energy/.test(x)), 'index boardStatus bad enum must trip');
  m = mkIdx(); delete m.boardStatus; e = []; validateFile(m, 'index', e);
  assert.ok(e.some(x => /boardStatus map missing/.test(x)), 'index boardStatus map missing must trip');
  // BH-078: boardStatus map completeness — a missing key (branch dropped from the map, values
  // otherwise all valid) or an unexpected extra key must trip, not just a bad per-entry enum.
  e = []; validateFile(mkIdx({ boardStatus: Object.fromEntries(BRANCHES.slice(1).map(b => [b, 'core'])) }), 'index', e);
  assert.ok(e.some(x => /boardStatus missing key/.test(x)), 'index boardStatus missing key must trip');
  e = []; validateFile(mkIdx({ boardStatus: { ...Object.fromEntries(BRANCHES.map(b => [b, 'core'])), ghost: 'core' } }), 'index', e);
  assert.ok(e.some(x => /boardStatus unexpected key/.test(x)), 'index boardStatus extra key must trip');

  // ---- 3.2 QC-Board (quality/) ------------------------------------------------
  // QC rows are the SAME shape as HG board/overview rows -> row validators reused; only the
  // QC-specific invariants are asserted here.
  assert.strictEqual(boardStatusOf('quality-semiconductors'), 'diagnostic', 'QC board must be diagnostic by construction');
  assert.strictEqual(boardStatusOf('quality-anything'), 'diagnostic', 'every quality-* id is diagnostic');
  // QC board hull: validateQualityExport calls validateFile with forceDiagnostic:true (BH-160)
  // — simulate that here. Plain validateFile (no opts) stays enum-permissive since it is reused
  // for HG boards too, where 'core' is legitimate (see mkHull tests above).
  const mkQHull = (over = {}) => ({ schema: SCHEMA, generated_at: 'x', boardStatus: 'diagnostic', coverage: null, branch: 'semiconductors', profitable: [mapBoardRow(cleanBoard, 0)], unprofitable: [], ...over });
  e = []; validateFile(mkQHull(), 'semiconductors', e, { forceDiagnostic: true }); assert.strictEqual(e.length, 0, 'clean QC board hull must validate');
  // BH-160: 'core' is enum-legal HG-wide but QC boards are always diagnostic (board-status.js:42)
  // — under forceDiagnostic it now MUST trip (previously slipped through silently).
  e = []; validateFile(mkQHull({ boardStatus: 'core' }), 'semiconductors', e, { forceDiagnostic: true });
  assert.ok(e.some(x => /boardStatus=/.test(x)), "BH-160: QC boardStatus 'core' must trip under forceDiagnostic");
  m = mkQHull(); delete m.boardStatus; e = []; validateFile(m, 'semiconductors', e, { forceDiagnostic: true });
  assert.ok(e.some(x => /boardStatus/.test(x)), 'QC boardStatus missing must trip');
  e = []; validateFile(mkQHull({ boardStatus: 'bogus' }), 'semiconductors', e, { forceDiagnostic: true });
  assert.ok(e.some(x => /boardStatus=/.test(x)), 'QC boardStatus bogus must trip');
  // cohortN tamper on a QC row trips (row validator reused).
  trip(validateBoardRow, { ...b0, cohortN: 'GARBAGE' }, 'QC board cohortN string');
  // QC index validator: clean passes; boardStatus bogus / map removed trip.
  const mkQIdx = (over = {}) => ({ schema: SCHEMA, generated_at: 'x', coverage: null, generatedFromSnapshots: 1, boards: ['quality-semiconductors'], boardStatus: { 'quality-semiconductors': 'diagnostic' }, counts: {}, excluded: {}, ...over });
  e = []; validateQualityIndex(mkQIdx(), e); assert.strictEqual(e.length, 0, 'clean QC index must validate');
  e = []; validateQualityIndex(mkQIdx({ boardStatus: { 'quality-semiconductors': 'bogus' } }), e);
  assert.ok(e.some(x => /boardStatus\.quality-semiconductors/.test(x)), 'QC index boardStatus bogus must trip');
  m = mkQIdx(); delete m.boardStatus; e = []; validateQualityIndex(m, e);
  assert.ok(e.some(x => /boardStatus map missing/.test(x)), 'QC index boardStatus map missing must trip');
  // BH-078: QC boardStatus map values are restricted to 'diagnostic' only — 'core' is enum-legal
  // on the shared VALID_BOARDSTATUS list but must trip here (QC can never be core).
  e = []; validateQualityIndex(mkQIdx({ boardStatus: { 'quality-semiconductors': 'core' } }), e);
  assert.ok(e.some(x => /boardStatus\.quality-semiconductors/.test(x)), 'QC index boardStatus core must trip (QC-only-diagnostic)');
  // BH-078: key-set completeness against mk.boards — a board present in `boards` but missing
  // from the boardStatus map (or a stray extra key) must trip.
  e = []; validateQualityIndex(mkQIdx({ boards: ['quality-semiconductors', 'quality-energy'] }), e);
  assert.ok(e.some(x => /boardStatus missing key quality-energy/.test(x)), 'QC index boardStatus missing key must trip');
  e = []; validateQualityIndex(mkQIdx({ boardStatus: { 'quality-semiconductors': 'diagnostic', 'quality-ghost': 'diagnostic' } }), e);
  assert.ok(e.some(x => /boardStatus unexpected key/.test(x)), 'QC index boardStatus extra key must trip');

  // ---- 5.2 Small-Cap-Board (smallcap/) — identisches Muster wie QC, lean (Row-Validatoren
  // sind bereits gegen jeden Tamper bewiesen; hier nur die smallcap-spezifischen Invarianten:
  // boardStatus-Praefix, coverageFloor-Pflichtfeld).
  assert.strictEqual(boardStatusOf('smallcap-semiconductors'), 'diagnostic', 'Small-Cap-Board muss diagnostic sein');
  const mkScIdx = (over = {}) => ({ schema: SCHEMA, generated_at: 'x', coverage: null, generatedFromSnapshots: 1, boards: ['smallcap-semiconductors'], boardStatus: { 'smallcap-semiconductors': 'diagnostic' }, counts: {}, excluded: {}, coverageFloor: 0.42, ...over });
  e = []; validateSmallcapIndex(mkScIdx(), e); assert.strictEqual(e.length, 0, 'clean Small-Cap-index must validate');
  m = mkScIdx(); delete m.coverageFloor; e = []; validateSmallcapIndex(m, e);
  assert.ok(e.some(x => /coverageFloor missing/.test(x)), 'Small-Cap coverageFloor missing must trip (Auflage 3 Beleg-Pflicht)');
  e = []; validateSmallcapIndex(mkScIdx({ coverageFloor: 'GARBAGE' }), e);
  assert.ok(e.some(x => /coverageFloor not finite/.test(x)), 'Small-Cap coverageFloor garbage must trip');
  e = []; validateSmallcapIndex(mkScIdx({ coverageFloor: null }), e);
  assert.strictEqual(e.length, 0, 'Small-Cap coverageFloor null is legit (Degenerations-Guard, quantile() liefert null)');
  e = []; validateSmallcapIndex(mkScIdx({ boardStatus: { 'smallcap-semiconductors': 'core' } }), e);
  assert.ok(e.some(x => /boardStatus\.smallcap-semiconductors/.test(x)), 'Small-Cap boardStatus core must trip (nur-diagnostic)');

  console.log('selftest OK');
}

if (require.main === module) {
  if (process.argv.includes('--selftest')) { selftest(); process.exit(0); }
  if (process.argv.includes('--check')) {
    const errs = validateExport(OUT_DIR, { requireProvenance: true });
    warnePrice12mStand(); // card contract 23.11.2026: report-only, never a schema error
    if (errs.length) {
      console.error(`::error::findash-export/v1 schema contract violation (${errs.length}): ${errs.slice(0, 20).join('; ')}`);
      process.exit(1);
    }
    console.log('findash-export/v1 schema OK.');
    process.exit(0);
  }
  // Codex R22 (04.11.2026): the data day first, before any snapshot is read and outside every catch.
  require('../lib/annual-pairs.js').requireDataDay();
  const r = build();
  console.log(`findash-export/v1 written: ${r.branches} boards + overview + survival + index + ${r.fullBoards} Vollboards (full/) + ${r.qualityBoards} QC boards (quality/) + ${r.smallcapBoards} Small-Cap boards (smallcap/) -> ${r.out}`);
}

module.exports = {
  annualPairsShadowForSnapshot, periodGateShadowForSnapshot, revAccelerationBasisForSnapshot, checkRevAccelerationBasis, periodGateShadowShown, mitAnnualPairsSchatten, undatedAxisWarning, ageRuleOffWarning, buildSmallcapBoard,
  undatedAxisTickers: () => [..._undatedAxisTickers],
  rankGrundShadowFor, // P89: guarded shadow lookup, shared with write-rule40-export.js
  // Rat Q2-2 (2026-09-02): loadCoverage as a Seam — tests/coverage-gate-truth-table.test.js
  // RUNS it against a fixture marker instead of searching the source for generated_at.
  loadCoverage,
  newerReportHint, OLDER_PAIR_SENTENCE, // sd-halbjahr 12.11.2026: hint `neuerer-bericht`, tests/export-hinweis-neuerer-bericht.test.js
  build, validateExport, validateFile, validateBoardRow, validateOverviewRow, validateSurvivalRow, checkLampsUnjudged,
  // Vollboards (19.08.) als Seam: tests/scoring/export-vollboard.test.js FUEHRT Bau und
  // Pruefung auf Tmp-Verzeichnissen aus, statt den Quelltext nach Schreibmustern abzusuchen.
  buildFullBoards, validateFullExport, buildBoard,
  // W21 draft (switch W21_SMALLCAP_SPLIT=1, off by default): tests/w21-smallcap-split.test.js runs these.
  buildSplitBoard, buildSplitOverview, checkSmallcapSplit, exportMcapKlasse,
  // T194: machine-readable top/full delivery contract and its two-way guard.
  cohortDeliveryFor, validateCohortDelivery, BOARD_TRACK_CAP,
  validateQualityExport, validateQualityIndex, buildQuality, qualityExportMode,
  validateSmallcapExport, validateSmallcapIndex, buildSmallcap, smallcapExportMode,
  mapBoardRow, mapOverviewRow, mapSurvivalRow, SCHEMA, BRANCHES,
  // Belegbarkeits-Gate (18.08.) als Seam: tests/scoring/belegbarkeits-gate.test.js FUEHRT die
  // Rangvergabe aus, statt den Quelltext nach Schreibmustern abzusuchen.
  vergebeRaenge, rangGrund, RANK_MIN_AXES,
  // Skalen-Deckel (19.08.) als Seam: tests/scoring/score-deckel.test.js FUEHRT die
  // Deckelung aus, statt den Quelltext nach Math.min abzusuchen.
  gedeckelt, SCORE_MAX,
  // Chunk 4a (16.08.): der Waehrungs-Waechter als Seam — tests/waehrung-ausliefer-waechter.js
  // FUEHRT die Entscheidung aus, statt den Quelltext nach Schreibmustern abzusuchen.
  beurteileWaehrungsbeleg, waehrungsWaechterUrteil, waehrungsWaechterAbschluss,
  waehrungsWaechterBilanz, NULL_ANTEIL_STOPP,
  // 29.08. (Abhilfe A, Coverage-Akte): die Belegpunkt-Ableitung als Seam —
  // tests/belegpunkte.test.js FUEHRT sie aus, statt den Quelltext nach Mustern abzusuchen.
  belegPunkte,
  // 01.10.: Basis/Zeitraum des Umsatzwachstums (tests/rev-growth-basis.test.js FUEHRT es aus).
  ergaenzeWachstumsBasis, checkRevGrowthBasis, checkOverviewPeriods, wachstumOhneEtikett,
  // Tag 1401: valueFlags loader seam (tests/value-flags.test.js runs the mappers with a fixture list).
  ladeValueFlags, checkValueFlags,
  ladeMcapClassesRegistry, ergaenzeMarketCapClassesShadow,
  // W8 (28.10.2026): profit-split marker, FFO reason, live revenue-growth reason (tests/export-w8-*.test.js).
  profitSplitMap, checkProfitSplit, ffoGrund, FFO_GRUND_CODES, ergaenzeTextGruende, checkTextGruende, WACHSTUM_GRUND_FEHLT,
  buildIndex, buildSmallcapIndex, smallcapWithheldMarketCaps, heldNewerSibling,
  // Card data contract 23.11.2026.
  athUndKurs, kartenFelder, fcfAnzeigeAus, checkKartenFelder, warnePrice12mStand, FCF_REASON_CODES,
};
