'use strict';
/**
 * Profitabilitaets-Stufen-Klassifikator (Task 1.2, Karl-Direktive B3).
 *
 * Wird (wie phase/mcapBand/ipoRecency) NACH dem Scoring additiv an die Output-Zeile
 * gehaengt, damit Karl im Findash-Tab nach Turnaround-Reife filtern kann. Auf das
 * HG-Scoring wirkt die Stufe nicht (kein Routing/Track/Achsen/Score-Einfluss, fixture-safe).
 *
 * ⚠ ABER NICHT MEHR REIN DESKRIPTIV (korrigiert 28.07.). Hier stand bis heute "KEIN
 * Score-Einfluss". Das galt bei der Entstehung (Task 1.2, 06.07.), ist aber seit Task 3.1
 * (10.07.) falsch: `quality-route.js` benutzt profitTierOf() als AUFNAHMEREGEL fuers
 * Quality-Board — wer hier die Stufe aendert, aendert dort die Mitgliederliste.
 * Der Waechter in tests/profit-tier.test.js haelt diese Kopplung fest, damit die
 * Beschreibung nicht ein zweites Mal veraltet, ohne dass es jemand merkt.
 *
 * Vier LUECKENLOS kachelnde Stufen auf dem Yahoo-JAHRES-Stream (annual OpInc, Fallback
 * NetIncome; ~4 Jahre) + der Quartals-Trajektorie (opIncQ; ~5 Quartale):
 *   'nicht-profitabel'        operativer Verlust, KEINE erkennbare Breakeven-Trajektorie.
 *   'kurz-vor-profitabel'     Verlust, aber juengstes Quartal schon positiv ODER Verluste
 *                             ueber >=2 Q rueckläufig UND Breakeven bei aktueller Rate
 *                             binnen <= BREAKEVEN_MAX_QUARTERS erreichbar. (B3-Turnaround-Kern)
 *   'seit-kurzem-profitabel'  aktuell profitabel, aber NICHT 'langfristig' (kurze Historie
 *                             ODER ein Verlustjahr im 4-Jahres-Fenster). (B3-Turnaround-Kern)
 *   'langfristig-profitabel'  profitabel in ALLEN vorhandenen >= LONGTERM_MIN_YEARS Jahresperioden.
 *   null                      zu wenig Daten (keine annual-Profit-Serie).
 * Nur amtliche Zahlen (W17): im Verlustjahr nie 'kurz-vor-profitabel', s. profitState().
 *
 * Die beiden mittleren Stufen sind Karls B3-Turnaround-Kern und werden bewusst von
 * 'nicht-profitabel' getrennt. Ober-/Untergrenze von 'seit-kurzem' und 'langfristig' sind
 * gekoppelt (jede profitable Firma unter der Langfrist-Schwelle ist 'seit-kurzem') -> die
 * vier Stufen kacheln lueckenlos, jede gescorte Firma hat genau eine.
 *
 * Bewusst auf den JAEHRLICHEN Stream fuer 'langfristig' gestellt (NICHT ~5 Quartale):
 * Yahoo liefert quartalsweise unabhaengig vom Firmenalter nur ~5 Q -> "volles Fenster"
 * waere fuer jede Firma > 1,25 J trivial erfuellt, und eine seit >=4 J profitable Firma
 * nicht von einer seit 1,3 J profitablen unterscheidbar. Eine frische, seit Boersengang
 * durchgaengig profitable IPO erreicht daher MAX 'seit-kurzem', NIE 'langfristig'.
 *
 * CEILING (im Ledger dokumentiert): eine echte Dekaden-Aussage ist mit ~4 Jahren Yahoo-
 * Historie nicht belegbar. Die belastbare Langfrist-Verfeinerung haengt an der XBRL-
 * Langhistorie (Task 4.1) und laeuft als Folgetask 4.5. Bis dahin ist 'langfristig' =
 * "alle ~4 verfuegbaren Yahoo-Jahre positiv, mind. 4 vorhanden".
 *
 * Schwellen: Ausgangspunkt, im Ledger festgezurrt — als benannte Konstanten, keine Magic Numbers.
 */
const { norm, presentValues, histOpInc, periodEnds } = require('./snapshot.js');
const { annualPeriodEnds } = require('../../lib/annual-pairs.js');
const { officialOnly } = require('../../lib/official-only.js');

const LONGTERM_MIN_YEARS = 4;      // 'langfristig' braucht >= so viele annual-Perioden, alle >= 0
const TRAJECTORY_MIN_QUARTERS = 2; // fuer eine Trajektorie-Aussage mindestens noetige Quartale
const BREAKEVEN_MAX_QUARTERS = 4;  // 'kurz vor': Breakeven bei aktueller Rate binnen <= so viel Q

// Annual-Operating-Ergebnis-Stream (Fallback NetIncome), newest-first, nur present values.
// Spiegelt profitSeries() aus score.js — hier standalone gehalten (kein score.js-Import ->
// kein Zyklus, eigenstaendig testbar).
// audit/fix (BH-081): presentValues() ueberspringt eine FUEHRENDE Luecke (raw[0]===null) — annual[0]
// waere dann ein AELTERES Jahr, das profitTierOf() als "juengstes Jahr" liest (Store-Beleg CI:
// annualOpInc=[null,8.44B,-88.6B,7.3B,15.57B] -> stale 8.44B macht CI faelschlich "seit-kurzem-
// profitabel"). Fehlt das juengste OpInc-Jahr, ist die OpInc-Serie fuer DAS aktuelle Jahr nicht
// aussagekraeftig -> komplett auf NetIncome zurueckfallen (dessen eigene Index0-Position gilt dann),
// analog zum bestehenden Fallback bei komplett leerem OpInc.
// K2-Gate (Urteil T164 K2.2, "Profitphasen"): 'langfristig-profitabel' verlangt >= 4 Jahre ALLE
// >= 0. Auf einer konstant-vorzeichigen computed-margin-Reihe ist das automatisch erfuellt — das
// Etikett kaeme aus der Konstruktion, nicht aus der Firma. Und es ist NICHT nur deskriptiv:
// quality-route.js benutzt profitTierOf() als Aufnahmeregel fuers Quality-Board. histOpInc leert
// die Reihe bei Synthetik -> der bereits vorhandene, dokumentierte NetIncome-Fallback (BH-081,
// gleiche Zeile) traegt die Stufe aus einer ECHTEN Reihe. Kein neuer Pfad, kein Nullen.
function annualProfitSeries(s) {
  const raw = histOpInc(s);
  const op = (raw.length && raw[0] !== null && raw[0] !== undefined) ? presentValues(raw) : [];
  if (op.length) return op;
  const ni = norm(s, 'annualNetIncome');
  return Number.isFinite(ni[0]) ? presentValues(ni) : [];
}

const DEFINITIONS = { operatingIncome: { year: 'annualOpInc', quarters: 'opIncQ', text: 'das operative Ergebnis' }, netIncome: { year: 'annualNetIncome', quarters: 'netIncomeQ', text: 'der Jahresüberschuss' } };
const germanDay = (iso) => iso.slice(0, 10).split('-').reverse().join('.');
/**
 * Official figures only (method decision of 2026-12-28, point 6): a loss in the newest fiscal year and the newest quarter, each for its period and both
 * after one definition of profit. An older quarter never answers for the newest one, and no forecast follows from either.
 * @param {object} s Prepared snapshot.
 * @returns {?{definition: string, year: {end: ?string, result: string}, quarter: ?{end: ?string, result: string}, text: string}} null without a loss in
 *   the year or with the switch off; quarter is null when the newest one is unknown. definition is 'operatingIncome', or 'netIncome' where the newest year has no operating income.
 */
function profitState(s) {
  if (!officialOnly()) return null;
  const definition = Number.isFinite(histOpInc(s)[0]) ? 'operatingIncome' : 'netIncome', of = DEFINITIONS[definition];
  if (!(norm(s, of.year)[0] < 0)) return null;
  const end = annualPeriodEnds(s, of.year)[0] ?? null, now = norm(s, of.quarters)[0] ?? null, quarterEnd = periodEnds(s, of.quarters)[0] ?? null, until = (day) => (day ? ` (bis ${germanDay(day)})` : '');
  const quarter = now === null ? null : { end: quarterEnd, result: now > 0 ? 'profit' : now < 0 ? 'loss' : 'zero' }, words = { profit: 'mit Gewinn', loss: 'mit Verlust', zero: 'ohne Gewinn und ohne Verlust' };
  return { definition, year: { end, result: 'loss' }, quarter, text: `Jahresverlust${end ? ` (Geschäftsjahr bis ${germanDay(end)})` : ''}${quarter ? `; neuestes Quartal ${words[quarter.result]}${until(quarterEnd)}` : '. Das neueste Quartal ist nicht belegt'}. Gemeint ist ${of.text}.` };
}

function profitTierOf(s) {
  const annual = annualProfitSeries(s);
  if (annual.length < 1) return null;               // keine annual-Profit-Serie -> unbekannt
  const currentProfitable = annual[0] >= 0;         // annual[0] = juengstes Jahr

  if (currentProfitable) {
    if (annual.length >= LONGTERM_MIN_YEARS && annual.every((v) => v >= 0)) return 'langfristig-profitabel';
    return 'seit-kurzem-profitabel';                // profitabel jetzt, aber Fenster kurz/lueckig
  }

  // Official figures only: 'kurz-vor-profitabel' is a forecast, and no tested rule stands behind it (method decision of 2026-12-28, point 6). The tier
  // speaks of the newest fiscal year, profitState() of the quarter beside it. With an older quarter positive and the newest unknown nothing is said of today.
  const state = profitState(s);
  if (state) return !state.quarter && (s.timeseries?.[DEFINITIONS[state.definition].quarters] || []).some((q) => q?.value > 0) ? null : 'nicht-profitabel';

  // aktuell Verlust -> Breakeven-Trajektorie ueber die Quartale (opIncQ, newest-first)
  const q = presentValues(norm(s, 'opIncQ'));
  if (q.length >= TRAJECTORY_MIN_QUARTERS) {
    if (q[0] >= 0) return 'kurz-vor-profitabel';    // juengstes Quartal schon positiv -> annual folgt
    const rate = q[0] - q[1];                        // >0 = Verluste schrumpfen (weniger negativ)
    if (rate > 0 && q[0] + BREAKEVEN_MAX_QUARTERS * rate >= 0) return 'kurz-vor-profitabel';
  }
  return 'nicht-profitabel';
}

const TIERS = ['nicht-profitabel', 'kurz-vor-profitabel', 'seit-kurzem-profitabel', 'langfristig-profitabel'];

module.exports = { profitTierOf, profitState, annualProfitSeries, TIERS, LONGTERM_MIN_YEARS, TRAJECTORY_MIN_QUARTERS, BREAKEVEN_MAX_QUARTERS };
