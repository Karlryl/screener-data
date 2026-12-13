'use strict';
/**
 * SEC XBRL -> Snapshot Merge (Folge-PR zu pull-sec-xbrl.js)
 * =========================================================
 * pull-sec-xbrl.js cached companyfacts/CIK<cik>.json fuer SEC-Filer. DIESES Modul
 * extrahiert daraus die TIEFEN ANNUAL-Serien (SEC liefert ~15 Jahre statt Yahoos
 * ~4) und merged sie in die Snapshots. REINE Funktionen, kein Netzwerk, kein I/O
 * (der Aufrufer liest die Cache-Datei).
 *
 * ZWEI BILANZIERUNGSSTANDARDS (19.08.2026): companyfacts liefert Kennzahlen unter
 * 'us-gaap' UND unter 'ifrs-full'. Bis dahin las dieses Modul nur us-gaap und nur
 * 10-K — auslaendische Emittenten mit US-Notierung (20-F/40-F, meist IFRS) fielen
 * damit lautlos heraus, obwohl ihre Zahlen bei der SEC liegen. Sichtbar war das an
 * 45 der 214 Namen in external-data/sec-secannual.json, die als HOHLE Datensaetze
 * ohne eine einzige Zahl im Store standen (BNTX, STLA, LI, YPF, FNV, WFG …).
 * Es wird GENAU EINE Taxonomie je Firma benutzt, nie eine Mischung, und welche es
 * war, steht am Ergebnis (extractSecSeries().taxonomie) — Begruendung an
 * waehleTaxonomie().
 *
 * Ausgabe-Format IDENTISCH zu den Yahoo-Snapshot-Feldern (snapshot.js FIELD_REGISTRY):
 *   annual.*  -> [{value:N|null}] newest-first, INDEX-ALIGNED nach Fiskaljahr
 * -> norm() liest die tieferen Arrays transparent (gleiches {value}-Format).
 *
 * SCOPE (2026-07-02): NUR ANNUAL. Die Quartals-Extraktion (fuer den TTM-ueber-TTM-
 * Pfad overview.js:37 + die Quartals-Achsen) ist ein SEPARATER Folge-Schritt: die
 * juengsten 10-Q-Frames mischen 3-Monats- und YTD-Perioden (an der Datenfront teils
 * mit identischem end-Datum), was ein dediziertes Frame-Dedup braucht. Bis das
 * frame-sicher ist, wird es NICHT gemerged (kein halb-korrekter Fundamental-Pfad).
 *
 * WICHTIGER BEFUND (verifiziert am Code): das Vertiefen der STANDARD-Scoring-Felder
 * ist NICHT score-neutral. Drei Achsen sind tiefen-sensitiv (axes.js): cycleDiscount
 * mittelt ueber ALLE annualOpInc/annualRev-Margenjahre; revAcceleration/marginTrajectory
 * (Quartale). mergeSecIntoSnapshot bietet daher zwei Modi:
 *   - mode='namespace' (DEFAULT, additiv, 0 Score-Aenderung): tiefe Serie unter
 *     snapshot.secAnnual, Standard-Scoring-Felder unberuehrt.
 *   - mode='replace' (Handoff-literal, SCORE-AENDERND): ersetzt die annual-Standard-
 *     felder durch die tiefe SEC-Serie. NUR nach Court+Audit einsetzen.
 */

// --- Jahresbericht-Formen ----------------------------------------------------
// Bis 19.08.2026 stand in annualConcept() hart `form === '10-K'`. Das ist die Form der
// INLAENDISCHEN Filer. Ein auslaendischer Emittent mit US-Notierung reicht 20-F ein,
// ein kanadischer 40-F — beide sind derselbe Jahresbericht. Mit '10-K' allein liefert
// annualConcept() fuer diese Firmen NICHTS, egal welche Taxonomie gelesen wird; das
// Taxonomie-Problem unten waere ohne diese Zeile gar nicht sichtbar geworden.
// Gemessen 19.08.2026 an live geholten companyfacts (Formen je Taxonomie):
//   ARGX 20-F:4238 · GFI 20-F:3384 · DLO 20-F:2127 · BNTX 20-F:2814 · STLA 20-F:6499
//   FNV 40-F:2497 · WFG 40-F:1599   (kein einziger 10-K-Eintrag bei allen sieben)
// BEWUSST OHNE die Berichtigungsformen '10-K/A' / '20-F/A' / '40-F/A': dass Berichtigungen
// unsichtbar bleiben, ist ein EIGENER offener Befund, der ALLE Filer gleich trifft
// (audit-reports/ChatGPT Bug hunt.md, Fundstelle merge-sec-xbrl.js). Hier wird die
// Auslands-Luecke geschlossen, nicht nebenbei die Berichtigungs-Politik geaendert.
// Der Preis ist gemessen, nicht geschaetzt: GFI verliert damit sein aeltestes Jahr
// (FY2017 ist nur im 20-F/A getaggt) — 7 statt 8 Jahre. Ein fehlendes Altjahr ist der
// billigere Fehler als eine still geaenderte Regel fuer 5.000 US-Namen.
const ANNUAL_FORMS = ['10-K', '20-F', '40-F'];
// F-02 (DL26, 22.10.2026): one definition of "a full year" in the repo, 330-380 elapsed days.
const { isAnnualPoint } = require('./lib/sec-pit.js');

// --- SEC-Konzept-Namen (us-gaap) --------------------------------------------
// Umsatz wechselt das Konzept ueber die Jahre -> Prioritaets-Union (aktuelles zuerst).
// T168 (29.08.2026): 'Revenues' steht seit heute VOR dem Including-Tag. Grund ist kein
// Geschmack, sondern ein gemessener Konzeptfehler. Die Annahme darunter ("GLEICHE Groesse,
// andere Steuer-Behandlung") haelt nur fuer Filer, die NUR dieses Tag fuehren. Bei Filern,
// die BEIDE fuehren, ist IncludingAssessedTax haeufig eine kleinere TEILGROESSE, nicht der
// Gesamtumsatz brutto Steuer. Gemessen an den lokal pruefbaren Namen (Ratio-Scan
// agent-reports/diagnose-t168-ratioscan-2026-08-29.md): 48 Geschaeftsjahre mit Koexistenz
// beider Tags; 30 davon weichen um mehr als Faktor 2 ab — die faengt annualRevUnion() schon
// und verwirft das Jahr. Aber 7 liegen in der BLINDEN ZONE zwischen 1,05x und 2,0x und liefen
// bisher als Jahresumsatz durch:
//   CWCO fy2023 108,95 gegen 180,21 Mio. (1,65x) · fy2024 114,59 gegen 133,97 Mio. (1,17x)
//   EXE  fy2018 5.189 gegen 10.231 Mio. (1,97x) · fy2019 4.517 gegen 8.595 Mio. (1,90x)
//   HE   fy2021 2.521 gegen 2.850 Mio. (1,13x) · fy2023 3.297 gegen 3.682 · fy2022 3.465 gegen 3.742
// An genau diesen Stellen ist 'Revenues' die Gesamtzeile des Abschlusses. Der Tausch ist
// monoton korrigierend: er greift AUSSCHLIESSLICH da, wo beide Tags dasselbe fy tragen —
// Filer ohne 'Revenues' behalten das Including-Tag unveraendert (siehe Fallback-Vermerk unten).
const REV_CONCEPTS = [
  'RevenueFromContractWithCustomerExcludingAssessedTax', // ~2019+
  'Revenues',                                            // Gesamtzeile + Fallback-Uebergangsjahre
  'RevenueFromContractWithCustomerIncludingAssessedTax', // ~2019+, Filer die Verkaufssteuern
  //   im Umsatz ausweisen (Einzelhandel, Vertriebe). BLEIBT in der Liste, nur eine Stufe tiefer:
  //   fuer Filer, die ueberhaupt kein 'Revenues' fuehren, ist es die einzige Gesamtgroesse, die
  //   sie haben. Live-Beleg 28.07.: AAR Corp fuehrt AUSSCHLIESSLICH dieses Tag fuer 8 Jahre,
  //   hatte damit 8/16 statt 16/16 Umsatzjahren. Dieselbe Klasse heute belegt: CALX, CEVA,
  //   COHU, LITE tragen Including-Jahre OHNE koexistierendes 'Revenues' — ein Flip ohne diesen
  //   Fallback naehme genau diesen vier ihre Umsatzjahre. Regressionsanker:
  //   tests/t168-rev-priority.test.js.
  'SalesRevenueNet',                                     // ~2017-
];
// BEWUSST NICHT in der Liste: SalesRevenueGoodsNet / SalesRevenueServicesNet. Das sind
// BESTANDTEILE des Umsatzes, keine Gesamtgroesse — bei AAR stehen beide (je 8 Jahre) NEBEN
// SalesRevenueNet. Als Fallback wuerde ein Filer, der Waren und Dienste getrennt ausweist,
// stillschweigend nur seinen Warenanteil melden. Eine fehlende Jahreszahl ist ehrlich,
// ein Bestandteil in der Rolle der Gesamtgroesse ist falsch.
const C_OPINC = 'OperatingIncomeLoss';
const C_NETINC = 'NetIncomeLoss';
const C_OCF = 'NetCashProvidedByUsedInOperatingActivities';
const C_CAPEX = 'PaymentsToAcquirePropertyPlantAndEquipment'; // positiver Cash-Abfluss
const C_GP = 'GrossProfit';
const SEC_QUARTER_CONCEPTS = [...REV_CONCEPTS, C_GP, C_OPINC, C_NETINC];
const SEC_QUARTER_FIELDS = ['start', 'end', 'val', 'form', 'filed', 'accn', 'fy', 'fp'];
// Bilanz (Phase 4.1): Assets/LiabilitiesCurrent -> invested = Assets - CurrLiab je FY (wie capitalEfficiency/
// roicStability). Kanonische, ueber 10-15J stabile us-gaap-Tags (probe-verifiziert: MU 15J, MSFT/NVDA 16J
// lueckenlos). Falls ein frueher Filer driftet: Prio-Union analog REV_CONCEPTS ergaenzen (add when).
const C_ASSETS = 'Assets';
const C_CURLIAB = 'LiabilitiesCurrent';
const SHARE_CONCEPTS = [
  ['dei', 'EntityCommonStockSharesOutstanding', false],
  ['us-gaap', 'CommonStockSharesOutstanding', false],
  ['us-gaap', 'WeightedAverageNumberOfSharesOutstandingBasic', true],
];

// --- Taxonomien (us-gaap + ifrs-full) ---------------------------------------
// companyfacts liefert Kennzahlen nach BILANZIERUNGS-STANDARD getrennt. Bis 19.08.2026 las
// extractSecSeries() ausschliesslich facts['us-gaap'] — Firmen, die nach IFRS bilanzieren,
// fielen lautlos heraus. Live gemessen 19.08.2026: ARGX 250 ifrs-full-Kennungen (us-gaap: 2),
// DLO 236 (us-gaap: 0, gar keine us-gaap-Sektion), GFI 279.
//
// Die Zuordnung ist NICHT geraten, sondern je Rolle an den drei Testfaellen abgelesen
// (20-F, fp=FY, Einheit USD; Werte in Mio. USD, neuestes Jahr zuerst). ALLE ACHT Zeilen sind
// seit 19.08.2026 in tests/sec-ifrs-taxonomie.test.js als Assertion festgenagelt — vorher
// standen nur vier davon (OpInc/NetInc/Rev/GP) im Test, die vier anderen konnten sich
// lautlos verschieben:
//   Umsatz    ifrs-full:Revenue                     GFI 7J 2024=5202/2023=4501 · DLO 5J 2025=1094/2024=746
//   OpInc     ProfitLossFromOperatingActivities     ARGX 6J 2025=1054/2024=-22 · DLO 5J 2025=220
//   NetInc    ProfitLoss                            ARGX 6J 2025=1292 · GFI 7J 2024=1291 · DLO 5J 2025=197
//   OCF       CashFlowsFromUsedInOperatingActivities ARGX 5J 2025=685 · GFI 7J 2024=1607 · DLO 5J 2025=416
//   Capex     PurchaseOfPropertyPlantAndEquipment-   ARGX 5J 2025=6,2 · GFI 7J 2024=1183 · DLO 5J 2025=2,3
//             ClassifiedAsInvestingActivities        (positiver Abfluss, gleiche Konvention wie us-gaap)
//   GP        GrossProfit (gleicher Name wie us-gaap) DLO 5J 2025=403 · ARGX/GFI fuehren keins
//   Assets    Assets      (gleicher Name)            ARGX 5J 2025=8683 · GFI 7J 2024=10143 · DLO 5J 2025=1541
//   CurrLiab  CurrentLiabilities                     ARGX 5J 2025=1320 · GFI 7J 2024=1710 · DLO 5J 2025=966
//                                                    (us-gaap heisst es LiabilitiesCurrent)
//
// Korrektur 19.08.2026: GFI stand bei NetInc/OCF/Capex mit '8J' hier, geliefert werden aber
// 7 Jahre (FY2018-2024). Die 8 war vor dem Formfilter gezaehlt: GFIs achtes Jahr (FY2017)
// steht NUR im 20-F/A, und Berichtigungsformen sind bewusst draussen (ANNUAL_FORMS). Die
// Zahl war also nicht falsch gemessen, sondern an der falschen Stelle abgelesen — hier zaehlt,
// was ankommt. Alle WERTE stimmten; der Test haelt jetzt Werte und Jahreszahl fest.
//
// ACHTUNG CAPEX-VORZEICHEN: fcfCell() unten rechnet OCF - Capex und setzt damit voraus, dass
// die SEC den Abfluss POSITIV meldet (an allen drei Fixtures ueber alle Jahre so). Kaeme er
// je negativ, waere der freie Cashflow um den doppelten Investitionsbetrag zu hoch. Der Test
// rechnet Capex aus OCF-FCF zurueck und wird bei gedrehtem Vorzeichen rot.
//
// ⚠ UMSATZ: die Liste enthaelt BEWUSST NUR 'Revenue' — dieselbe Regel wie bei den us-gaap-
// Bestandteilen oben, hier an ARGX belegt. argenx fuehrt kein 'Revenue' in USD, dafuer
// 'RevenueFromContractsWithCustomers' — das aber als BESTANDTEIL: FY2023 stehen dort 35,5 Mio.
// neben 'RevenueFromSaleOfGoods' 1.190,8 Mio. (Gesamtzeile des Abschlusses: 1.268,6 Mio.).
// Wer RevenueFromContractsWithCustomers als Gesamtumsatz nimmt, meldet fuer argenx 35,5 statt
// 1.226 Mio. — Faktor 35 zu niedrig, lautlos, in jede Wachstums- und Margenachse hinein.
// Ebenso NICHT drin: 'RevenueAndOperatingIncome' (ARGX 6J). Das ist Umsatz PLUS sonstige
// betriebliche Ertraege (FY2023 1.268,6 = 1.190,8 + 35,5 + 42,3) — eine andere Groesse. Sie
// neben 'Revenue' zu stellen hiesse, GFI und ARGX mit zwei verschiedenen Definitionen in
// DERSELBEN Spalte zu vergleichen. Folge, so gewollt: argenx bekommt KEINE Umsatzjahre aus
// SEC (annualRev bleibt null -> Yahoo-Fallback), seine sieben uebrigen Reihen kommen an.
// Ein fehlendes Jahr ist ehrlich, ein Bestandteil in der Rolle der Gesamtgroesse ist falsch.
const TAXONOMIEN = {
  // Reihenfolge ist Teil der Regel: bei Gleichstand im juengsten Geschaeftsjahr gewinnt
  // us-gaap (siehe waehleTaxonomie) -> reine US-Filer verhalten sich exakt wie vorher.
  'us-gaap': {
    rev: REV_CONCEPTS,
    opinc: C_OPINC, netinc: C_NETINC, ocf: C_OCF, capex: C_CAPEX,
    gp: C_GP, assets: C_ASSETS, curliab: C_CURLIAB,
  },
  'ifrs-full': {
    rev: ['Revenue'],
    opinc: 'ProfitLossFromOperatingActivities',
    netinc: 'ProfitLoss',
    ocf: 'CashFlowsFromUsedInOperatingActivities',
    capex: 'PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities',
    gp: 'GrossProfit',
    assets: 'Assets',
    curliab: 'CurrentLiabilities',
  },
};

// NUR die USD-Einheit — und das ist bei IFRS-Filern kein Versehen, sondern der Schutz vor
// dem Waehrungs-Mix. companyfacts fuehrt dieselbe Kennzahl teils in mehreren Waehrungen:
// argenx z. B. 2.959 USD- neben 1.900 EUR-Eintraegen (bis FY2020 wurde in EUR berichtet,
// ab FY2021 in USD). Wer die Erstbeste naehme, saehe eine Umsatzreihe, in der 2019 EUR und
// 2022 USD steht — ein erfundenes Wachstum. Weil dieser Filter fuer JEDE Kennzahl gleich
// greift, ist jeder gelieferte Wert USD; ein Jahr ohne USD-Fassung faellt heraus (null),
// statt in fremder Waehrung mitzulaufen. Sichtbare Folge: ARGX' 'Revenue' steht nur in EUR
// (FY2015-2017) und wird korrekt verworfen.
function usdUnits(tax, concept) {
  const node = tax && tax[concept];
  return (node && node.units && Array.isArray(node.units.USD)) ? node.units.USD : [];
}

// Annual (Volljahr): Jahresbericht-Form (ANNUAL_FORMS) & fp 'FY', dedupe je fy
// (neueste 'end' gewinnt). -> Map fy -> {val, end}
//
// F-02 (DL26, 22.10.2026): form and fp 'FY' do not make a period a year. A 10-K also carries
// fourth quarters, single months, successor stubs and since-inception totals under the same fy
// key (16 of 129 locally cached filers; Kodak FY2017 kept a 414 M USD quarter as "annual"
// revenue, which then voided its real 1,531 M USD year in annualRevUnion). Duration concepts
// therefore keep a value only if it is a full year (isAnnualPoint) AND ends on the period end
// the old rule picked for that fy (the anchor). No full year at the anchor -> no value: an
// older comparative year must not move into the gap (DBD FY2023 would show 2022 revenue, EXE
// FY2021 the 2020 operating loss of -8,703 M USD). A missing start proves nothing -> no value.
// Balance-sheet concepts are instants without start: callers pass { instant: true }, which skips the
// full-year and anchor checks. The key check below still applies to them, so instants under a key
// that names no fiscal year go as well (PRTH balance under 43465 and 43830); every other instant
// keeps the old selection. Regression anchor: tests/sec-annual-period.test.js.
// A key more than one year after the period end names no fiscal year of that period: PRTH carries
// the Excel serials 43465 and 43830 as fy, which sorted 2018 and 2019 above 2025 once the sanity check
// stopped rejecting that series by accident; UHT FY2025 capex was the 2023 comparative.
const keyFitsEnd = (x) => !(x.fy - Number(String(x.end).slice(0, 4)) > 1);
// The anchor is the latest end under a key, and a fourth quarter can be tagged a few days after the
// fiscal year end: Penguin FY2020 full year to 2020-08-28, quarter to 2020-08-31; Kohl's FY2019
// 2020-02-01 against 2020-02-02. A full year ending within 7 days before the anchor is the same end.
// The other ten hits among 2,347 filers lie 18 days or more away (predecessor periods at WFRD and
// PIII, DJCO 2014, ABTC 2020) and stay empty. Blind review 31.10.2026.
// The near end also needs the anchor period to overlap the full year (Codex R18, 04.11.2026): Giftify FY2023
// splits predecessor (2023-01-01..12-29) and successor (12-30..12-31); the successor is the anchor and starts
// after the predecessor ends, so the predecessor alone is no fiscal year of the filer and stays a gap. Penguin's
// anchor quarter starts 2020-06-02 and overlaps. The anchor start is the latest start among the rows on the
// anchor end; a row there without a start proves no overlap, then only the exact end counts.
const SAME_END_TOLERANCE_DAYS = 7;
const sameFiscalEnd = (x, a) => !!a && (x.end === a.end
  || (a.start !== null && a.start <= x.end && (Date.parse(a.end) - Date.parse(x.end)) / 86400000 <= SAME_END_TOLERANCE_DAYS));
const isAnnualFact = (x) => ANNUAL_FORMS.includes(x.form) && x.fp === 'FY' && x.fy != null && Number.isFinite(x.val) && keyFitsEnd(x);
function fyAnchors(tax, concepts) {
  const anchor = new Map();
  for (const c of concepts) {
    for (const x of usdUnits(tax, c)) {
      if (!isAnnualFact(x)) continue;
      const a = anchor.get(x.fy), start = x.start || null;
      if (!a || x.end > a.end) anchor.set(x.fy, { end: x.end, start });
      else if (x.end === a.end && a.start !== null && (start === null || start > a.start)) a.start = start;
    }
  }
  return anchor;
}
function annualConcept(tax, concept, { instant = false, anchor = fyAnchors(tax, [concept]) } = {}) {
  const out = new Map();
  for (const x of usdUnits(tax, concept)) {
    if (isAnnualFact(x)) {
      if (!instant && (!sameFiscalEnd(x, anchor.get(x.fy)) || !isAnnualPoint(x))) continue;
      const prev = out.get(x.fy);
      // BH-007: keep accn (filing identity) alongside the value so callers can
      // verify two concepts for the same fy actually came from the same 10-K.
      // 4.1 Auflage 5 (29.07.): `filed` = das EINREICHUNGSDATUM der Fassung, aus der der
      // Wert stammt. Ohne es ist jede Rueckrechnung vergiftet — ein Wert fuer 2016 in der
      // Fassung von 2019 war 2016 noch nicht bekannt. Was jetzt nicht mitgeschrieben wird,
      // fehlt spaeter unwiederbringlich (dieselbe Lektion wie beim Ticker-Mitschnitt).
      const laterEnd = !prev || x.end > prev.end;
      const sameEndLaterFiling = prev && x.end === prev.end && (x.filed || '') > (prev.filed || '');
      if (laterEnd || sameEndLaterFiling) out.set(x.fy, { val: x.val, end: x.end, accn: x.accn, filed: x.filed || null });
    }
  }
  return out;
}

// Umsatz-Union: je fy den Wert des zum Datum gueltigen Konzepts (Prioritaets-Reihenfolge).
// S4-SEC-001-Fix: der erste (hoechst-priorisierte) Treffer gewinnt NICHT mehr blind. Meldet
// ein niedriger priorisiertes Konzept fuer DASSELBE fy einen Wert, der um mehr als Faktor 2
// abweicht, ist das kein Rundungsrauschen, sondern ein Konzept-Mismatch (Beleg: 58,1 Mio. vs.
// 805,7 Mio. im selben Geschaeftsjahr). Fail closed statt raten: das fy wird verworfen (nicht
// in die Union aufgenommen) und fail-loud geloggt (Ticker + beide Konzepte + Werte), statt
// einen falschen Umsatz lautlos in jede Wachstumsachse zu speisen.
// revConcepts: Prioritaets-Liste der GESAMTUMSATZ-Konzepte der gewaehlten Taxonomie
// (Default us-gaap — die bestehenden Aufrufer/Tests bleiben unveraendert).
//
// F-02 (Codex verdict P307, 30.10.2026): the revenue concepts share ONE anchor per fy. A value of
// another concept may replace a rejected stub only on the same period end. With one anchor per
// concept, a comparative year of the next concept moved into the gap: stub 12.08.-31.12.2023 under
// the first tag, full year 2022 under the second tag, both with fy 2023, gave FY2023 = revenue 2022.
// Kodak FY2017 and Lumentum FY2019 replace a quarter on the same end and stay as they are.
function revConceptMaps(tax, revConcepts) {
  const anchor = fyAnchors(tax, revConcepts);
  return revConcepts.map((c) => annualConcept(tax, c, { anchor }));
}
function annualRevUnion(gaap, ticker, revConcepts = REV_CONCEPTS) {
  const maps = revConceptMaps(gaap, revConcepts);
  const fySet = new Set();
  for (const m of maps) for (const fy of m.keys()) fySet.add(fy);
  const out = new Map();
  for (const fy of fySet) {
    let winnerIdx = -1, winner = null, conflictIdx = -1;
    for (let i = 0; i < maps.length; i++) {
      const row = maps[i].get(fy);
      if (!row) continue;
      if (winner === null) { winner = row; winnerIdx = i; continue; }
      // Review-Fund 02.08.: `a > 0 && b > 0` nahm ausgerechnet den schaedlichsten Fall aus
      // der Pruefung — meldet der hoeher priorisierte Tag eine 0 und der andere den echten
      // Umsatz, war der Faktor nicht berechenbar, der Konflikt blieb unbemerkt und die 0
      // ging als Jahresumsatz in die Union. Ein Nullumsatz vergiftet Wachstums- und
      // Margen-Achsen staerker als der Konzept-Mismatch, den die Pruefung fangen soll.
      // Ebenso raus: Math.abs verglich −805 Mio. gegen +805 Mio. als Faktor 1 (kein
      // Konflikt) — ein Vorzeichenfehler im Tag waere so durchgerutscht.
      const a = winner.val, b = row.val;
      const einsNull = (a === 0) !== (b === 0);
      const vorzeichenweg = a !== 0 && b !== 0 && Math.sign(a) !== Math.sign(b);
      const faktor = a !== 0 && b !== 0 && Math.max(Math.abs(a), Math.abs(b)) / Math.min(Math.abs(a), Math.abs(b)) > 2;
      if (einsNull || vorzeichenweg || faktor) { conflictIdx = i; break; }
    }
    if (conflictIdx >= 0) {
      const loser = maps[conflictIdx].get(fy);
      console.warn(
        `[merge-sec-xbrl] Umsatz-Konflikt ${ticker || 'unknown'} FY${fy}: ${revConcepts[winnerIdx]}=${winner.val} ` +
        `vs. ${revConcepts[conflictIdx]}=${loser.val} (Null-gegen-Wert, Vorzeichen oder Faktor>2) — Jahr verworfen statt geraten`
      );
      continue;
    }
    if (winner) out.set(fy, winner);
  }
  return out;
}

function shareFacts(taxonomy, concept) {
  const node = taxonomy && taxonomy[concept];
  const units = node && node.units;
  if (!units) return [];
  if (Array.isArray(units.shares)) return units.shares;
  const first = units[Object.keys(units)[0]];
  return Array.isArray(first) ? first : [];
}

// gewaehlt = die fuer diese Firma gewaehlte Taxonomie-Sektion (us-gaap ODER ifrs-full).
// Der dei-Eintrag traegt die Last: dei ist standard-unabhaengig und im 20-F/40-F genauso
// getaggt wie im 10-K (gemessen: ARGX 9, GFI 16, DLO 5 Eintraege). Die beiden us-gaap-
// Kennungen darunter existieren in ifrs-full schlicht nicht -> IFRS-Filer ohne dei-Eintrag
// bekommen null (kein Wert), nie einen fremden. IFRS-eigene Aktien-Kennungen
// (NumberOfSharesOutstanding/-Issued) sind bewusst nicht ergaenzt: dei deckt alle drei
// Testfaelle ab, ergaenzen wenn ein Filer ohne dei-Eintrag auftaucht.
function sharesAtFyEnd(gewaehlt, dei, fyEnd) {
  if (!fyEnd) return null;
  for (const [taxonomy, concept, annualOnly] of SHARE_CONCEPTS) {
    const tax = taxonomy === 'dei' ? dei : gewaehlt;
    let best = null;
    for (const x of shareFacts(tax, concept)) {
      if (!x || !Number.isFinite(x.val) || !x.end || x.end > fyEnd) continue;
      if (annualOnly && (!ANNUAL_FORMS.includes(x.form) || x.fp !== 'FY')) continue;
      if (!best || x.end >= best.end) best = x;
    }
    if (best) return best.val;
  }
  return null;
}

// Tiefe annual-Serien, alle auf EINER fy-Achse (Union der fy) index-aligned, newest-first.
// `tax` ist EINE Taxonomie-Sektion, `konzepte` die dazu passende Zeile aus TAXONOMIEN —
// beide gehoeren zusammen und werden nie ueber Kreuz gemischt (siehe waehleTaxonomie).
// Default us-gaap: die bestehenden Aufrufer buildAnnual(gaap) / buildAnnual(gaap, {})
// verhalten sich unveraendert.
function buildAnnual(tax, dei = {}, ticker, konzepte = TAXONOMIEN['us-gaap']) {
  const rev = annualRevUnion(tax, ticker, konzepte.rev);
  const opinc = annualConcept(tax, konzepte.opinc);
  const ni = annualConcept(tax, konzepte.netinc);
  const ocf = annualConcept(tax, konzepte.ocf);
  const capex = annualConcept(tax, konzepte.capex);
  const gp = annualConcept(tax, konzepte.gp);
  const assets = annualConcept(tax, konzepte.assets, { instant: true });
  const curliab = annualConcept(tax, konzepte.curliab, { instant: true });

  // gemeinsame fy-Achse = Union ueber die Serien; numerisch absteigend (newest-first).
  const fySet = new Set();
  for (const m of [rev, opinc, ni, ocf, capex, gp, assets, curliab]) for (const fy of m.keys()) fySet.add(fy);
  const fys = [...fySet].sort((a, b) => b - a);
  const fyEnds = new Map();
  for (const m of [rev, opinc, ni, ocf, capex, gp, assets, curliab]) {
    for (const [fy, row] of m) if (!fyEnds.has(fy)) fyEnds.set(fy, row.end);
  }

  const cell = (m, fy) => (m.has(fy) ? { value: m.get(fy).val } : { value: null });
  const fcfCell = (fy) => (ocf.has(fy) && capex.has(fy))
    ? { value: ocf.get(fy).val - capex.get(fy).val }  // FCF = OCF - Capex(positiv)
    : { value: null };
  // BH-007 fix: same fy alone doesn't prove same 10-K -- a fy-union axis can pair
  // an Assets/CurrLiab value that was later amended against an OpInc value that
  // wasn't (or vice versa). axes.js roicStabilitySource relies on this trio being
  // filing-coherent (comment there: "NIE feldweise gemischt"), so gate the balance-
  // sheet cell on matching accn (filing identity) with OpInc for that fy; on
  // mismatch null it out (fail closed) instead of silently pairing two vintages.
  const balCell = (m, fy) => {
    if (!m.has(fy)) return { value: null };
    const opRow = opinc.get(fy);
    if (opRow && m.get(fy).accn !== opRow.accn) return { value: null };
    return { value: m.get(fy).val };
  };

  return {
    _fys: fys,
    annualRev: fys.map((fy) => cell(rev, fy)),
    annualOpInc: fys.map((fy) => cell(opinc, fy)),
    annualNetIncome: fys.map((fy) => cell(ni, fy)),
    annualOCF: fys.map((fy) => cell(ocf, fy)),
    annualFCF: fys.map((fy) => fcfCell(fy)),
    annualGP: fys.map((fy) => cell(gp, fy)),
    // Bilanz (Phase 4.1): index-aligned auf dieselbe _fys-Achse -> Assets/CurrLiab/OpInc eines FY
    // stammen aus DEMSELBEN 10-K (accn-geprueft via balCell) -> invested = Assets - CurrLiab FY-kohaerent.
    annualAssets: fys.map((fy) => balCell(assets, fy)),
    annualCurrentLiabilities: fys.map((fy) => balCell(curliab, fy)),
    annualShares: fys.map((fy) => ({ value: sharesAtFyEnd(tax, dei, fyEnds.get(fy)) })),
    // Je Geschaeftsjahr das SPAETESTE Einreichungsdatum unter den Konzepten, die diese
    // Zeile gefuellt haben — bewusst das spaeteste: erst ab diesem Tag war die ganze
    // Zeile oeffentlich. Ein frueheres Datum wuerde eine Rueckrechnung Wissen unterstellen,
    // das damals noch nicht da war. Null, wenn die SEC kein filed mitliefert.
    annualFiled: fys.map((fy) => {
      let spaetestes = null;
      for (const m of [rev, opinc, ni, ocf, capex, gp, assets, curliab]) {
        const row = m.get(fy);
        const f = row && row.filed;
        if (f && (spaetestes == null || f > spaetestes)) spaetestes = f;
      }
      return { value: spaetestes };
    }),
  };
}

// Juengstes Geschaeftsjahr, das diese Taxonomie ueberhaupt hergibt — gemessen mit
// annualConcept(), also mit EXAKT denselben Form-/fp-/USD-Regeln, nach denen nachher
// gebaut wird. Bewusst keine zweite, schnellere Zaehl-Logik: eine zweite Regel waere die
// naechste Drift-Stelle. `null` = diese Taxonomie liefert kein einziges Jahr.
function neuestesJahr(tax, konzepte) {
  let max = null;
  const maps = [...revConceptMaps(tax, konzepte.rev), ...[konzepte.opinc, konzepte.netinc, konzepte.ocf].map((c) => annualConcept(tax, c)), annualConcept(tax, konzepte.assets, { instant: true })];
  for (const m of maps) for (const fy of m.keys()) if (max === null || fy > max) max = fy;
  return max;
}

/**
 * Waehlt GENAU EINE Taxonomie je Firma — nie eine Mischung.
 *
 * WARUM NICHT MISCHEN: dieselbe Firma kann unter zwei Standards unterschiedliche Werte
 * melden (die Doppelnotierungen im Universum zeigen Abweichungen von 1,2 % beim Rohertrag
 * bis 14 % beim Umsatz). Eine Reihe, in der 2019 aus us-gaap und 2023 aus ifrs-full kommt,
 * erfindet an der Nahtstelle einen Sprung, den es nie gab. Deshalb: eine Firma, eine
 * Taxonomie, und welche es war, steht am Datensatz (extractSecSeries().taxonomie).
 *
 * WARUM NACH DEM JUENGSTEN JAHR und nicht "us-gaap zuerst, sonst ifrs": weil "us-gaap hat
 * irgendwas" nicht heisst "us-gaap ist der aktuelle Standard". Gold Fields (GFI) ist der
 * Beleg — 350 us-gaap-Kennungen, aber alle aus den Ueberleitungs-Jahren bis FY2015 und
 * OHNE Umsatz; ifrs-full traegt FY2018-2024 samt Umsatz. Blosser us-gaap-Vorrang haette
 * GFI eine zehn Jahre alte, umsatzlose Reihe angehaengt und das als Erfolg gezaehlt.
 * Gleichstand -> us-gaap (Schluesselreihenfolge in TAXONOMIEN, strikter Vergleich unten):
 * reine US-Filer haben ohnehin nur eine Taxonomie mit Jahren und bleiben unveraendert.
 */
function waehleTaxonomie(facts) {
  let best = null;
  for (const name of Object.keys(TAXONOMIEN)) {
    const tax = (facts && facts[name]) || {};
    const fy = neuestesJahr(tax, TAXONOMIEN[name]);
    if (fy === null) continue;
    if (best === null || fy > best.fy) best = { name, tax, konzepte: TAXONOMIEN[name], fy };
  }
  // Keine Taxonomie liefert ein Jahr -> 'nicht verfuegbar'. Es wird NICHT auf us-gaap
  // "zurueckgefallen" und keine Null erfunden; der Aufrufer sieht taxonomie === null und
  // zaehlt den Fall (build-secannual.js: ohneReihe).
  return best || { name: null, tax: {}, konzepte: TAXONOMIEN['us-gaap'] };
}

/**
 * extractSecSeries(companyfacts, ticker) -> { annual:{...}, taxonomie:'us-gaap'|'ifrs-full'|null }
 * Reine Funktion. companyfacts = geparste CIK<cik>.json. ticker ist OPTIONAL — nur fuer die
 * S4-SEC-001-Konflikt-Logzeile in annualRevUnion (Aufrufer, die ihn nicht kennen, bekommen 'unknown').
 *
 * `taxonomie` ist die HERKUNFT der Reihen und gehoert an jeden Datensatz, der daraus
 * entsteht (build-secannual.js / build-secannual-smallcap.js schreiben sie neben `cik`,
 * fetch-secbulk.js in jede jsonl-Zeile). null = weder us-gaap noch ifrs-full liefert ein
 * Jahr -> nicht verfuegbar, gezaehlt, nie eine 0 und nie ein geschaetzter Wert.
 */
function extractSecSeries(companyfacts, ticker) {
  const facts = (companyfacts && companyfacts.facts) || {};
  const dei = facts.dei || {};
  const w = waehleTaxonomie(facts);
  return { annual: buildAnnual(w.tax, dei, ticker, w.konzepte), taxonomie: w.name };
}

// Quarterly duration facts are never inferred from fp or frame: a 10-Q can
// carry a three-month value and a year-to-date value on the same end date.
const quarterDays = x => (Date.parse(x.end) - Date.parse(x.start)) / 86400000;
const isQuarter = x => x && Number.isFinite(x.val) && x.start && x.end &&
  Number.isFinite(quarterDays(x)) && quarterDays(x) >= 80 && quarterDays(x) <= 110;
const isNineMonths = x => x && x.start && x.end && Number.isFinite(x.val) &&
  quarterDays(x) >= 260 && quarterDays(x) <= 290;
const laterFiled = (a, b) => !b || (a.filed || '') > (b.filed || '') ||
  ((a.filed || '') === (b.filed || '') && (a.accn || '') > (b.accn || ''));

/** Extract exact USD three-month SEC facts and strictly derived fiscal Q4 facts.
 * @param {object} companyfacts Parsed SEC companyfacts response.
 * @param {string} [asOf] Last permitted filing day, for a frozen data-day replay.
 * @returns {{revenueQ:Map<string,object>,grossProfitQ:Map<string,object>,opIncQ:Map<string,object>,netIncomeQ:Map<string,object>,restated:Object<string,{end:string,value:(number|null),concept:(string|null)}[]>}} Period-keyed rows with filing provenance, and per field the restated fiscal year ends with their evidence quarter.
 */
function extractSecQuarters(companyfacts, asOf = '9999-12-31') {
  const tax = companyfacts?.facts?.['us-gaap'] || {};
  const read = concept => usdUnits(tax, concept).filter(x => x.filed && x.filed <= asOf && x.accn && x.start && x.end);
  const build = concepts => {
    const out = new Map();
    // A fourth quarter withheld as restated under one concept is withheld under every concept of the
    // same line: a lower-ranked tag that still carries the old figure must not stand in (Codex 13.12.).
    const restatedEnds = new Set();
    // Evidence only, never filled: the fourth quarter of a restated year from its latest filed annual version and
    // the nine months of the same filing year, when that year's own versions agree. The gate compares it with the
    // vendor quarter; when the latest year has no nine months of its filing year there is no evidence.
    const evidence = new Map();
    for (const concept of concepts) {
      const rows = read(concept);
      const annual = rows.filter(x => ['10-K', '10-K/A'].includes(x.form) && x.fp === 'FY' && isAnnualPoint(x));
      const nine = rows.filter(x => ['10-Q', '10-Q/A'].includes(x.form) && isNineMonths(x));
      // Frame is intentionally absent: it is neither a decision input nor board provenance.
      const candidates = rows.filter(x => ['10-Q', '10-Q/A'].includes(x.form) && isQuarter(x))
        .map(x => ({ ...Object.fromEntries(SEC_QUARTER_FIELDS.filter(k => Object.hasOwn(x, k)).map(k => [k, x[k]])), concept }));
      for (const a of annual) {
        const y = nine.filter(x => x.start === a.start && x.end < a.end && x.fy === a.fy &&
          (Date.parse(a.end) - Date.parse(x.end)) / 86400000 >= 80 &&
          (Date.parse(a.end) - Date.parse(x.end)) / 86400000 <= 110)
          .sort((x, z) => laterFiled(x, z) ? -1 : 1)[0];
        // Same reporting basis (PR 197 reviews 13.12.): the year and the nine months are only subtracted
        // when every filed version of each agrees. After a restatement (10-K/A or 10-Q/A with another value)
        // the order of the two amendments decides which bases would meet, so no fourth quarter is derived
        // at all: an empty quarter, never a mixed one (G2).
        // Codex review 13.12. (P1): versions are matched by economic period (start and end) across filing years;
        // a comparative restated in the next year's 10-K or 10-Q carries another fy and is still a restatement.
        const restated = versions => versions.some(v => v.val !== versions[0].val);
        if (y && (restated(annual.filter(v => v.start === a.start && v.end === a.end)) ||
          restated(nine.filter(v => v.start === y.start && v.end === y.end)))) {
          restatedEnds.add(a.end);
          const latest = annual.filter(v => v.start === a.start && v.end === a.end).sort((x, z) => laterFiled(x, z) ? -1 : 1)[0];
          const consistent = a === latest && !restated(annual.filter(v => v.start === a.start && v.end === a.end && v.fy === a.fy)) &&
            !restated(nine.filter(v => v.start === y.start && v.end === y.end && v.fy === y.fy));
          const prior = evidence.get(a.end);
          if (consistent && Number.isFinite(a.val - y.val) && (!prior || (prior.concept === concept && laterFiled(a, prior))))
            evidence.set(a.end, { value: a.val - y.val, concept, filed: a.filed, accn: a.accn });
          continue;
        }
        if (y && Number.isFinite(a.val - y.val)) candidates.push({ val: a.val - y.val,
          start: new Date(Date.parse(y.end) + 86400000).toISOString().slice(0, 10), end: a.end,
          accn: a.accn, filed: a.filed, form: a.form, concept, derivedFrom: y.accn, derivedFromFiled: y.filed,
          // Review 13.12.2026: both operands stay visible, the derived quarter is printed in neither filing.
          derivation: { annual: { accn: a.accn, start: a.start, end: a.end, value: a.val, form: a.form },
            nineMonths: { accn: y.accn, start: y.start, end: y.end, value: y.val, form: y.form } } });
      }
      for (const x of candidates) if (!out.has(x.end) || (out.get(x.end).concept === concept && laterFiled(x, out.get(x.end))))
        out.set(x.end, x);
    }
    for (const end of restatedEnds) if (out.get(end)?.derivedFrom) out.delete(end);
    return [out, [...restatedEnds].sort().map(end => ({ end, value: evidence.get(end)?.value ?? null,
      concept: evidence.get(end)?.concept ?? null }))];
  };
  // restated[field]: fiscal year ends whose year or nine months were filed with different values (Codex review
  // 13.12.), each with the latest consistent fourth quarter as evidence (value null when none). fillSecQuarters
  // checks the vendor quarter at such an end against it, as for any shared quarter; without evidence the field is
  // gated, because a newer SEC quarter could otherwise meet a year-ago vendor quarter of the old basis (BDX).
  const result = { restated: {} };
  for (const [field, concepts] of [['revenueQ', REV_CONCEPTS], ['grossProfitQ', [C_GP]], ['opIncQ', [C_OPINC]], ['netIncomeQ', [C_NETINC]]])
    [result[field], result.restated[field]] = build(concepts);
  return result;
}

/** Fill only USD snapshot gaps from exact SEC quarters; existing Yahoo numbers remain authoritative.
 * @param {object} snapshot Prepared, USD-normalized snapshot.
 * @param {object} companyfacts Parsed SEC companyfacts response.
 * @param {string} [asOf] Last permitted filing day.
 * @returns {{snapshot:object,filled:object[],conflicts:object[],skipped:string|null}} Merge outcome.
 */
function fillSecQuarters(snapshot, companyfacts, asOf) {
  const result = { snapshot, filled: [], conflicts: [], skipped: null };
  const m = snapshot?.meta, ts = snapshot?.timeseries;
  if (!m || !ts || m.reportingCurrencyOriginal !== 'USD' || m.reportingCurrency !== 'USD' ||
      m.fxRateApplied !== 1 || m.statementCurrencySource || m.ccyAmbiguous || m.fxConversionFailed ||
      (m.financialUnit != null && m.financialUnit !== 'currency') ||
      (m.financialMultiplier != null && m.financialMultiplier !== 1)) {
    result.skipped = 'currency-or-unit'; return result;
  }
  const sec = companyfacts.quarters || extractSecQuarters(companyfacts, asOf);
  const copy = { ...snapshot, timeseries: { ...ts }, meta: { ...m, statementPeriods: { ...m.statementPeriods } } };
  const revenueAxis = Array.isArray(ts.revenueQEnds) ? ts.revenueQEnds : [];
  if ((!Array.isArray(ts.grossProfitQ) || !ts.grossProfitQ.length) && revenueAxis.length) {
    copy.timeseries.grossProfitQ = revenueAxis.map(() => null);
    copy.timeseries.grossProfitQEnds = revenueAxis.slice();
  }
  for (const sibling of ['opIncQ', 'grossProfitQ', 'netIncomeQ']) {
    const rows = ts[sibling];
    if (!Array.isArray(rows) || !rows.length) continue;
    const siblingEnds = ts[sibling + 'Ends'];
    const netIncomeExtra = sibling === 'netIncomeQ' && !Array.isArray(siblingEnds) && rows.length === revenueAxis.length + 1;
    if ((!netIncomeExtra && rows.length !== revenueAxis.length) || (Array.isArray(siblingEnds) && siblingEnds.join() !== revenueAxis.join())) {
      result.skipped = 'unaligned-' + sibling; return result;
    }
  }
  const filledRevenuePeriods = new Set();
  const insertedRevenuePeriods = new Set();
  for (const field of ['revenueQ', 'grossProfitQ', 'opIncQ', 'netIncomeQ']) {
    const values = Array.isArray(copy.timeseries[field]) ? copy.timeseries[field].slice() : [];
    const ends = Array.isArray(copy.timeseries[field + 'Ends']) ? copy.timeseries[field + 'Ends'].slice()
      : field === 'netIncomeQ' ? values.map(() => null) : [];
    if (values.some(row => row && typeof row === 'object' &&
        ((row.currency != null && row.currency !== 'USD') || (row.unit != null && !['currency', 'USD'].includes(row.unit)) ||
         (row.multiplier != null && row.multiplier !== 1) || (row.periodType != null && row.periodType !== '3M')))) {
      result.skipped = 'unit-' + field; continue;
    }
    if (values.length !== ends.length || ends.some((e, i) =>
      (field === 'netIncomeQ' && e === null) ? false :
        !/^\d{4}-\d{2}-\d{2}$/.test(e || '') || (i && ends[i - 1] && e >= ends[i - 1]))) {
      result.skipped = 'unaligned-' + field; continue;
    }
    const periods = Array.isArray(copy.meta.statementPeriods?.[field]) && copy.meta.statementPeriods[field].length === values.length
      ? copy.meta.statementPeriods[field].slice() : null;
    const newest = ts[field + 'Ends']?.[0] || ts.revenueQEnds?.[0] || '';
    const newestSec = [...(sec[field] || new Map()).keys()].sort().at(-1) || '';
    // Concept gate (G2, review 12.12.2026): a filled SEC quarter is later paired with a stored
    // vendor quarter (growth, margin). That pair is only comparable when both sources report the
    // same line, so the series must agree on at least one exact shared period and disagree on none
    // (SNEX 97 %, SUNB 77 %: SEC gross vs vendor net revenue). Otherwise nothing is filled.
    // The proof is per SEC concept: a filer that switched tags (Revenues -> RevenueFromContract...)
    // may carry the new quarter under a concept that never met the vendor line, so only facts of a
    // concept that itself agreed on a shared period may be filled.
    // Review 13.12.2026 (PR 197): operating and net income need the same proof. The vendor's operating
    // income line differs from GAAP OperatingIncomeLoss for many filers (normalised vs reported), so an
    // SEC income quarter next to vendor income quarters is filled only when the two lines agree.
    let approvedConcepts = null;
    if (['revenueQ', 'grossProfitQ', 'opIncQ', 'netIncomeQ'].includes(field)) {
      let agree = 0, disagree = 0;
      // netIncomeQ may carry no own ends; its cells then sit on the revenue axis by position.
      // An allowed extra older cell (netIncomeExtra, one longer than the revenue axis) stays undated and
      // out of the comparison; the leading cells keep their revenue-axis period (Codex cross-review 13.12.).
      const gateEnds = field === 'netIncomeQ' && ends.every(e => e === null)
        ? values.map((_, i) => copy.timeseries.revenueQEnds[i] ?? null) : ends;
      const agreedConcepts = new Set();
      // A vendor series without any usable number cannot be mixed with SEC: every leg is then SEC.
      const vendorNumbers = values.filter(row => {
        const v = typeof row === 'number' ? row : row?.value;
        return Number.isFinite(v) && v !== 0;
      }).length;
      for (const [end, fact] of (sec[field] || new Map())) {
        if (asOf && (fact.filed > asOf || (fact.derivedFromFiled && fact.derivedFromFiled > asOf))) continue;
        const j = gateEnds.indexOf(end);
        const old = j < 0 ? null : (typeof values[j] === 'number' ? values[j] : values[j]?.value);
        if (!Number.isFinite(old) || old === 0) continue;
        const relative = Math.abs(old - fact.val) / Math.max(Math.abs(old), Math.abs(fact.val), 1);
        if (relative > 0.02) {
          disagree++;
          result.conflicts.push({ field, period: end, yahoo: old, sec: fact.val, relative });
        } else { agree++; agreedConcepts.add(fact.concept); }
      }
      if (vendorNumbers > 0) approvedConcepts = agreedConcepts;
      // A restated year that the vendor still carries a quarter for is checked against the latest consistent
      // SEC fourth quarter (BDX 11.12.: vendor 5,891 vs SEC 5,005 after the divestiture restatement). Without such
      // evidence the basis of that vendor quarter is unknown, and nothing is filled (G2).
      const restatedAt = [];
      for (const r of sec.restated?.[field] || []) {
        const j = gateEnds.indexOf(r.end), old = j < 0 ? null : (typeof values[j] === 'number' ? values[j] : values[j]?.value);
        if (!Number.isFinite(old) || old === 0) continue;
        if (!Number.isFinite(r.value)) { restatedAt.push(r.end); continue; }
        const relative = Math.abs(old - r.value) / Math.max(Math.abs(old), Math.abs(r.value), 1);
        if (relative > 0.02) {
          disagree++;
          result.conflicts.push({ field, period: r.end, yahoo: old, sec: r.value, relative, restated: true });
        } else { agree++; agreedConcepts.add(r.concept); }
      }
      if (disagree || restatedAt.length || (!agree && vendorNumbers > 0)) {
        result.gated = result.gated || [];
        result.gated.push({ field, reason: disagree ? 'conflict' : restatedAt.length ? 'restated' : 'no-shared-period', agree, disagree,
          ...(restatedAt.length ? { restatedAt } : {}) });
        if (field === 'revenueQ') break; // without comparable revenue no sibling may be filled either
        continue;
      }
    }
    for (const [end, fact] of [...(sec[field] || new Map())].sort((a, b) => b[0].localeCompare(a[0]))) {
      if (asOf && (fact.filed > asOf || (fact.derivedFromFiled && fact.derivedFromFiled > asOf))) continue;
      if (approvedConcepts && !approvedConcepts.has(fact.concept)) {
        result.gated = result.gated || [];
        result.gated.push({ field, period: end, reason: 'concept-not-proven', concept: fact.concept });
        continue;
      }
      const i = ends.indexOf(end);
      if (field === 'netIncomeQ' && i < 0 && insertedRevenuePeriods.has(end)) {
        const aligned = copy.timeseries.revenueQEnds.indexOf(end);
        if (aligned >= 0 && aligned < values.length) ends[aligned] = end;
      }
      const exact = ends.indexOf(end);
      if (field === 'opIncQ' || field === 'netIncomeQ') {
        if (exact < 0 || !filledRevenuePeriods.has(end) || !copy.timeseries.revenueQEnds.includes(end)) continue;
        const revenueCell = copy.timeseries.revenueQ[copy.timeseries.revenueQEnds.indexOf(end)];
        if (revenueCell?.financialCorrection?.sources?.[0]?.start !== fact.start) continue;
      }
      // Codex review 13.12. (P1): a profit line never opens a quarter of its own. Without a slot on the revenue axis a
      // newer gross profit would sit at index 0 beside an older revenue, and margin checks would pair two quarters.
      if (field !== 'revenueQ' && (exact < 0 || !copy.timeseries.revenueQEnds.includes(end))) continue;
      const near = exact < 0 ? ends.findIndex(e => e && Math.abs(Date.parse(e) - Date.parse(end)) / 86400000 <= 15) : -1;
      if (near >= 0) continue; // Same fiscal quarter with a shifted vendor end; exact period is unproven.
      const old = exact < 0 ? null : (typeof values[exact] === 'number' ? values[exact] : values[exact]?.value);
      if (Number.isFinite(old)) {
        const relative = Math.abs(old - fact.val) / Math.max(Math.abs(old), Math.abs(fact.val), 1);
        if (relative > 0.02) result.conflicts.push({ field, period: end, yahoo: old, sec: fact.val, relative });
        continue;
      }
      // Interior fills are restricted to the year-ago partner of a stored newer quarter.
      const partner = [newest, newestSec].some(e => e && Math.abs((Date.parse(e) - Date.parse(end)) / 86400000 - 365) <= 15);
      if (end <= newest && !partner && !(exact >= 0 && end === newest)) continue;
      const at = exact >= 0 ? exact : ends.findIndex(e => e < end);
      const pos = at < 0 ? ends.length : at;
      const source = { url: `https://www.sec.gov/Archives/edgar/data/${Number(companyfacts.cik)}/${fact.accn.replace(/-/g, '')}/`,
        start: fact.start, end, value: fact.val, currency: 'USD', unit: 'currency', accn: fact.accn, filed: fact.filed };
      const cell = { value: fact.val, financialCorrection: { caseId: `sec-xbrl:${companyfacts.cik}:${field}:${end}`,
        source: 'sec-xbrl', originalVendorRow: exact >= 0 ? values[exact] : null, originalNativeValue: null,
        replacementNativeValue: fact.val, nativeCurrency: 'USD', period: end, accn: fact.accn, filed: fact.filed,
        concept: fact.concept,
        sources: [source], ...(fact.derivedFrom ? { derivedFrom: fact.derivedFrom, derivation: fact.derivation } : {}) } };
      if (exact >= 0) values[exact] = cell;
      else {
        values.splice(pos, 0, cell); ends.splice(pos, 0, end);
        if (periods) periods.splice(pos, 0, { end, duration: '3M', currency: 'USD', unit: 'currency', basis: 'sec-xbrl' });
        if (field === 'revenueQ') {
          insertedRevenuePeriods.add(end);
          for (const sibling of ['opIncQ', 'grossProfitQ', 'netIncomeQ']) {
          if (!Array.isArray(copy.timeseries[sibling]) || !copy.timeseries[sibling].length) continue;
          copy.timeseries[sibling] = copy.timeseries[sibling].slice();
          // An undated extra older net income cell (netIncomeExtra) only holds its place while the revenue
          // axis keeps its old end; a quarter inserted at the old end would push it one period too far back
          // (review 13.12.: a duplicate SEC/vendor value side by side), so it is dropped instead.
          if (sibling === 'netIncomeQ' && !Array.isArray(copy.timeseries.netIncomeQEnds) &&
              copy.timeseries.netIncomeQ.length === ends.length && pos === ends.length - 1) {
            copy.timeseries.netIncomeQ.pop();
            if (Array.isArray(copy.meta.statementPeriods.netIncomeQ) && copy.meta.statementPeriods.netIncomeQ.length === ends.length) {
              copy.meta.statementPeriods.netIncomeQ = copy.meta.statementPeriods.netIncomeQ.slice(0, -1);
            }
          }
          copy.timeseries[sibling].splice(pos, 0, null);
          if (Array.isArray(copy.timeseries[sibling + 'Ends'])) {
            copy.timeseries[sibling + 'Ends'] = copy.timeseries[sibling + 'Ends'].slice();
            copy.timeseries[sibling + 'Ends'].splice(pos, 0, end);
          }
          if (Array.isArray(copy.meta.statementPeriods[sibling])) {
            copy.meta.statementPeriods[sibling] = copy.meta.statementPeriods[sibling].slice();
            copy.meta.statementPeriods[sibling].splice(pos, 0, null);
          }
          }
        }
      }
      if (field === 'revenueQ') filledRevenuePeriods.add(end);
      result.filled.push({ field, period: end, accn: fact.accn, filed: fact.filed });
    }
    copy.timeseries[field] = values; copy.timeseries[field + 'Ends'] = ends;
    if (periods) copy.meta.statementPeriods[field] = periods;
  }
  if (!result.filled.length) {
    // Nothing filled (all gated or nothing newer): keep the stored series untouched, only note conflicts.
    result.snapshot = result.conflicts.length
      ? { ...snapshot, meta: { ...m, secQuarterConflicts: result.conflicts } } : snapshot;
    return result;
  }
  if (result.conflicts.length) copy.meta.secQuarterConflicts = result.conflicts;
  result.snapshot = result.filled.length || result.conflicts.length ? copy : snapshot;
  return result;
}

// --- Overlap-Validierung (SEC vs Yahoo fuer die gemeinsamen Fuehrungsjahre) ---
const cleanVals = (arr) => (Array.isArray(arr) ? arr.map((x) => (x && typeof x === 'object' ? x.value : x)) : []);

/**
 * ⚠ ANNAHME, die hier drinsteckt und bis 28.07. nirgends stand: Position i der Yahoo-Reihe
 * und Position i der SEC-Reihe meinen DASSELBE Geschaeftsjahr. Der Yahoo-Jahresblock
 * traegt keine Jahres-Labels — die Annahme ist also nicht aus den Daten selbst pruefbar.
 *
 * Am 28.07. erstmals gegengeprueft, indem je Firma der beste Versatz am UMSATZ bestimmt
 * wurde (bei beiden Quellen eindeutig, keine Definitionsfrage), ueber 1.827 Firmen:
 *     Versatz 0 bestaetigt (<2 % Abweichung) : 1.472  (80,6 %)
 *     Versatz +-1 oder +-2                   :    55  ( 2,9 %)
 *     kein Treffer bei keinem Versatz        :   300  (16,4 %)
 * Die Annahme traegt also ueberwiegend, aber nicht immer. Wer diese Funktion fuer eine
 * ERNSTE Aussage benutzt (nicht nur die grobe loose-sanity-Pruefung, fuer die sie gebaut
 * wurde), muss vorher die Zuordnung je Firma belegen — sonst misst er bei jeder fuenften
 * Firma zwei verschiedene Jahre gegeneinander.
 */
function overlapDivergence(yahooArr, secArr) {
  const y = cleanVals(yahooArr), s = cleanVals(secArr);
  const n = Math.min(y.length, s.length);
  let maxRel = 0, compared = 0;
  for (let i = 0; i < n; i++) {
    const a = y[i], b = s[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const denom = Math.max(Math.abs(a), Math.abs(b));
    if (denom === 0) continue;
    maxRel = Math.max(maxRel, Math.abs(a - b) / denom);
    compared++;
  }
  return { maxRel, compared };
}

/**
 * mergeSecIntoSnapshot(snapshot, sec, opts) -> report
 *   opts.mode = 'namespace' (default, additiv) | 'replace' (score-aendernd)
 *   opts.overlapTolerance = 0.12 (12% — SEC audited vs Yahoo weichen leicht ab)
 * Mutiert snapshot in place. Bei grober Overlap-Divergenz (>Toleranz) im replace-Modus
 * das betroffene Feld NICHT ersetzen (Konzept-Mismatch/Restatement) und flaggen.
 */
// Felder, die im replace-Modus ersetzt UND auf Overlap-Divergenz geprueft werden.
// Bug 15: Gate-Loop und Replace-Loop MUESSEN dieselbe Liste nutzen, sonst laufen
// annualFCF/annualOCF ungeprueft durch.
const ANNUAL_FIELDS = ['annualRev', 'annualOpInc', 'annualNetIncome', 'annualFCF', 'annualOCF'];

// Feld hat mindestens eine finite Zelle? (Bug 14: Null-Serie soll echte Yahoo-Werte nicht ueberschreiben.)
function hasFiniteCell(arr) {
  return Array.isArray(arr) && arr.some((c) => Number.isFinite(c && c.value));
}

function mergeSecIntoSnapshot(snapshot, sec, opts = {}) {
  const mode = opts.mode || 'namespace';
  const tol = opts.overlapTolerance != null ? opts.overlapTolerance : 0.12;
  if (!snapshot || typeof snapshot !== 'object') return { merged: false, reason: 'no-snapshot' };
  snapshot.annual = snapshot.annual || {};

  const divergences = {};
  const compared = {};
  for (const f of ANNUAL_FIELDS) {
    const d = overlapDivergence(snapshot.annual[f], sec.annual[f]);
    compared[f] = d.compared;
    if (d.compared > 0 && d.maxRel > tol) divergences[f] = Number(d.maxRel.toFixed(3));
  }

  if (mode === 'replace') {
    for (const f of ANNUAL_FIELDS) {
      if (divergences[f]) continue;                          // grobe Divergenz -> Yahoo behalten + flaggen
      if (!hasFiniteCell(sec.annual[f])) continue;           // Bug 14: reine Null-Serie darf echte Yahoo-Werte nicht ueberschreiben
      // Bug 14: hat Yahoo echte Werte, war aber kein Overlap-Vergleich moeglich (disjunkte fy) -> konservativ Yahoo behalten.
      // Fehlt Yahoo das Feld ganz, darf SEC weiterhin vertiefen (compared===0 ist dann kein Konflikt).
      if (!compared[f] && hasFiniteCell(snapshot.annual[f])) continue;
      if (sec.annual[f] && sec.annual[f].length) snapshot.annual[f] = sec.annual[f];
    }
  } else {
    // additiv: tiefe Serie separat ablegen, Scoring-Felder unberuehrt.
    snapshot.secAnnual = sec.annual;
  }
  return { merged: true, mode, divergences, years: sec.annual._fys.length };
}

module.exports = {
  extractSecSeries, mergeSecIntoSnapshot,
  extractSecQuarters, fillSecQuarters, SEC_QUARTER_CONCEPTS, SEC_QUARTER_FIELDS,
  // fuer Tests / gezielte Wiederverwendung
  buildAnnual, annualConcept, annualRevUnion, overlapDivergence,
  waehleTaxonomie, ANNUAL_FORMS, TAXONOMIEN,
};
