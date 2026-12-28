'use strict';
/**
 * Gewinn-Serie aus der SEC-Langhistorie (Task 4.5, Teil 1).
 *
 * Beantwortet EINE Frage je Firma: **seit wie vielen Geschaeftsjahren ununterbrochen
 * profitabel** — belegt an den bei der SEC eingereichten Zahlen, nicht an Yahoos
 * ~4-Jahres-Fenster.
 *
 * WARUM DAS NOETIG WAR (gemessen 28.07., 1.909 Firmen mit beiden Quellen):
 * **380 von 1.353 Firmen (28 %) tragen heute das Etikett 'langfristig-profitabel',
 * obwohl ihre Gewinnserie binnen acht Jahren abreisst.** Der Grund ist kein Fehler in
 * `profit-tier.js`, sondern sein Fenster: Yahoo liefert ~4 Jahre, und in vier sauberen
 * Jahren ist jede Firma langfristig profitabel.
 *   American Airlines: 2022-2025 sauber — 2021 aber -1,06 Mrd, 2020 -10,4 Mrd (COVID).
 *   Autodesk:          sieben Jahre sauber — dann ein Verlustjahr 2019.
 * Beide gelten heute als "langfristig profitabel".
 *
 * ⚠ BEWUSST NUR ADDITIV — `profitTierOf` bleibt UNVERAENDERT.
 * Das Etikett selbst wird hier NICHT umgestellt, obwohl es naheliegt. Grund: dieselbe
 * Messung hat einen zweiten, groesseren Befund ausgeloest — Yahoos `annualOpInc`
 * widerspricht der SEC bei 10,3 % der vergleichbaren Firmen im VORZEICHEN (Affirm:
 * Yahoo +274 Mio, SEC -87 Mio). Ob der Screener kuenftig die eingereichte statt der
 * (offenbar normalisierten) Zahl lesen soll, ist eine Methodik-Entscheidung der Klasse
 * GROSS und liegt bei Rat und Gericht. Bis dahin: die Zahl AUSWEISEN, nicht verrechnen.
 * Beleg: `_BEFUND-OPINC-QUELLENKONFLIKT-2026-07-28.md` im Vault.
 *
 * Die Fenster-Erweiterung und die Quellenfrage sind unabhaengig voneinander: AALs
 * Milliardenverluste 2020/21 liegen AUSSERHALB von Yahoos Fenster, dort gibt es keinen
 * Widerspruch, nur eine Luecke. Deshalb ist dieser Teil schon jetzt sauber baubar.
 *
 * Missing years (27.12.2026): a loss, a null value or a missing report stops the streak. The store holds
 * no period ends and its fiscal-year labels are shifted for some reports (NVDA, WMT, GIL), so the distance
 * between two filing dates decides; the labels are a fallback when a filing date is unknown. A newest
 * filing older than 480 days hides the streak once a data day is given. No rule here reads the clock.
 */
const fs = require('fs');
const path = require('path');
const { table: financialCases } = require('../../lib/financial-known-cases.js');
const { norm } = require('./snapshot.js');
const { _tagesnummer, dataDay } = require('../../lib/annual-pairs.js');

const QUELLE = process.env.SEC_BULK_PATH
  || path.join(__dirname, '..', '..', 'external-data', 'sec-annual-bulk.jsonl');

// Ab so vielen ununterbrochenen Jahren gilt die Serie als lang genug, um mehr auszusagen
// als Yahoos Fenster. Nicht willkuerlich: Yahoo liefert ~4 Jahre, also ist alles darunter
// keine neue Information. Reine ANZEIGE-Schwelle, kein Score-Eingriff.
const AUSSAGEKRAEFTIG_AB = 5;

let karte = null; // lazy: erst beim ersten Zugriff lesen, dann gemerkt

function ladeKarte(quelle = QUELLE) {
  const m = new Map();
  let roh;
  try { roh = fs.readFileSync(quelle, 'utf8'); }
  catch (_) { return m; } // Datei fehlt (Fixtures, frischer Checkout) -> leer, alles null
  for (const zeile of roh.split('\n')) {
    if (!zeile.trim()) continue;
    let z;
    try { z = JSON.parse(zeile); } catch (_) { continue; } // eine kaputte Zeile kippt nicht den Lauf
    if (z && z.ticker && z.annual) m.set(z.ticker, z.annual);
  }
  return m;
}

const zahl = (x) => {
  const v = (x && typeof x === 'object') ? x.value : x;
  return Number.isFinite(v) ? v : null;
};

/**
 * Counts unbroken profitable years from the newest one. A gap stops the count like a loss does,
 * because a year without a number is no proven profit year, but it is no loss either:
 * profitStreak() below reports the two differently.
 */
function serieAb(werte) {
  let n = 0;
  for (const w of werte) {
    if (w === null || w < 0) break;
    n += 1;
  }
  return n;
}

/**
 * Counts the corrected annual values, newest first, without bridging missing reports.
 * @param {string} ticker Listing used for documented corrections.
 * @param {object|null} annual SEC annual rows, labels and filing dates.
 * @param {string|null} [day] ISO data day; without it the age rule is off.
 * @returns {{jahre:number, basis:'opInc'|'netIncome', tiefe:number, mindestens:boolean,
 *            letzterVerlust:number|null, financialCorrections?:object[]} | null}
 *   jahre: proven consecutive profit years; basis: operating income, else net income.
 *   tiefe: stored years, or only counted years when a null value or missing report stops the streak.
 *   mindestens: true at the end of the data or a gap; false at a real loss, even without its year.
 *   letzterVerlust: loss label, unless its filing year is at least two years later; gaps never name a loss.
 *   null: no current value, no history, or newest filing more than 480 days before the data day.
 */
function profitStreak(ticker, annual, day = null) {
  if (!annual) return null;
  const fys = Array.isArray(annual._fys) ? annual._fys : [];
  const op = (annual.annualOpInc || []).map(zahl);
  const ni = (annual.annualNetIncome || []).map(zahl);
  // Dieselbe Vorrangregel wie annualProfitSeries() in profit-tier.js: Betriebsergebnis
  // zuerst, Nettoergebnis nur, wenn das juengste Betriebsergebnis-Jahr fehlt. Sonst
  // vergliche man zwei verschiedene Groessen, ohne es zu merken.
  const nutzeOp = op.length > 0 && op[0] !== null;
  const field = nutzeOp ? 'annualOpInc' : 'annualNetIncome';
  // SEC bulk stores USD annual values; Yahoo holds and scale rules do not apply here.
  const cases = financialCases.cases.filter(c =>
    (c.ticker === ticker || c.listingAliases?.includes(ticker)) && c.field === field &&
    c.periodType === '12M' && c.currency === 'USD' && c.unit === 'currency' && Number.isFinite(c.replacementValue));
  const financialCorrections = [];
  const werte = (nutzeOp ? op : ni).map((value, i) => {
    const matches = cases.filter(c => Number.isInteger(fys[i]) && c.period.slice(0, 4) === String(fys[i]));
    if (matches.length !== 1) return value;
    const c = matches[0];
    const filed = c.sources.map(s => s.filed).sort().at(-1);
    const filedRow = annual.annualFiled?.[i];
    const secFiled = filedRow && typeof filedRow === 'object' ? filedRow.value : filedRow;
    // Bulk dates cover the whole fiscal year; a newer SEC filing conservatively keeps its value.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(filed) || (secFiled != null && secFiled > filed)) return value;
    financialCorrections.push({ fiscalYear: fys[i], caseId: c.caseId, field,
      period: c.period, value: c.replacementValue, sources: c.sources });
    return c.replacementValue;
  });
  if (!werte.length) return null;
  const filed = werte.map((_, i) => {
    const row = annual.annualFiled?.[i];
    return row && typeof row === 'object' ? row.value : row;
  });
  const days = filed.map(_tagesnummer), today = _tagesnummer(day);
  if (today !== null && days[0] !== null && today - days[0] > 480) return null;
  let jahre = serieAb(werte);
  let luecke = werte[jahre] === null;
  // Stop before crossing a missing year, but never inspect beyond an earlier loss or null gap.
  for (let i = 1; i <= jahre && i < werte.length; i++) {
    const missing = days[i - 1] !== null && days[i] !== null
      ? days[i - 1] - days[i] > 550
      : Number.isInteger(fys[i - 1]) && Number.isInteger(fys[i]) && fys[i - 1] - fys[i] > 1;
    if (missing) { jahre = i; luecke = true; break; }
  }
  if (luecke && jahre === 0) return null;
  const mindestens = luecke || jahre === werte.length;
  const shiftedLoss = days[jahre] != null && Number.isInteger(fys[jahre]) && Number(filed[jahre].slice(0, 4)) - fys[jahre] >= 2;
  return {
    jahre,
    basis: nutzeOp ? 'opInc' : 'netIncome',
    tiefe: luecke ? jahre : werte.length,
    mindestens,
    letzterVerlust: mindestens || shiftedLoss ? null : (fys[jahre] != null ? fys[jahre] : null),
    ...(financialCorrections.length ? { financialCorrections } : {}),
  };
}

/** Looks up the cached SEC history. @param {string} ticker Listing. @param {string|null} [day] Data day, defaults to RUN_DATE_UTC. @returns {object|null} Display streak. */
function profitStreakOf(ticker, day = dataDay()) {
  if (!ticker) return null;
  if (karte === null) karte = ladeKarte();
  return profitStreak(ticker, karte.get(ticker), day);
}

/**
 * The streak of an official record (W17), counted from its own years. The store above and the hand table are keyed by the ticker and
 * rest on another reading of the filings; neither is touched here.
 * @param {object} snapshot Record with the stamp of lib/official-snapshot.js.
 * @returns {?object} As profitStreak(). letzterVerlust names the year only where it ends in December: how a firm names a fiscal year
 *   that ends in another month does not stand in the record.
 */
function officialProfitStreak(snapshot) {
  const a = snapshot.annual || {}, op = norm(snapshot, 'annualOpInc'), ni = norm(snapshot, 'annualNetIncome');
  const ends = Array.from({ length: Math.max(op.length, ni.length) }, (_, i) => a.annualOpIncEnds?.[i] || a.annualNetIncomeEnds?.[i] || null);
  const _fys = ends.map((end) => (typeof end === 'string' && end.slice(5, 7) === '12' ? Number(end.slice(0, 4)) : null));
  // The record has no filing date per year, but it has the end of each: those stand in for the distance rule, so a missing year stops the
  // streak here too, also where no year has a label.
  return profitStreak(null, { _fys, annualFiled: ends, annualOpInc: op, annualNetIncome: ni });
}

/** Nur fuer Tests: Karte zuruecksetzen bzw. setzen. */
function _setKarte(m) { karte = m; }

module.exports = { profitStreakOf, profitStreak, officialProfitStreak, serieAb, ladeKarte, AUSSAGEKRAEFTIG_AB, _setKarte, QUELLE };
