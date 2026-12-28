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
 */
const fs = require('fs');
const path = require('path');
const { table: financialCases } = require('../../lib/financial-known-cases.js');
const { norm } = require('./snapshot.js');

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
 * @returns {{jahre:number, basis:'opInc'|'netIncome', tiefe:number, mindestens:boolean,
 *            letzterVerlust:number|null, financialCorrections?:object[]} | null}
 *   jahre          ununterbrochen profitable Geschaeftsjahre, ab dem juengsten
 *   basis          welche Groesse gezaehlt wurde (163 Firmen melden kein Betriebsergebnis)
 *   tiefe          how many years the series offers; when the streak ends at a gap, only the years up to it
 *   mindestens     true when the streak runs to the start of the series or to a gap: the real streak may
 *                  be longer, the data just end here
 *   letzterVerlust the fiscal year of the real negative value that ended the series, null if none is
 *                  in sight. A gap never sets it (F-02, blind review 31.10.2026): findash turns it into
 *                  "Davor steht ein Verlustjahr", and Paycom earned 15.7 M USD in its gap year 2014.
 *   null           also when the newest year itself is a gap: nothing is known about the current streak.
 */
function profitStreak(ticker, annual) {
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
  const jahre = serieAb(werte);
  const luecke = werte[jahre] === null;
  if (luecke && jahre === 0) return null;
  const mindestens = luecke || jahre === werte.length;
  return {
    jahre,
    basis: nutzeOp ? 'opInc' : 'netIncome',
    tiefe: luecke ? jahre : werte.length,
    mindestens,
    letzterVerlust: mindestens ? null : (fys[jahre] != null ? fys[jahre] : null),
    ...(financialCorrections.length ? { financialCorrections } : {}),
  };
}

/** Nachschlag je Ticker gegen die (einmal gelesene) Langhistorie. */
function profitStreakOf(ticker) {
  if (!ticker) return null;
  if (karte === null) karte = ladeKarte();
  return profitStreak(ticker, karte.get(ticker));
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
  const _fys = Array.from({ length: Math.max(op.length, ni.length) }, (_, i) => {
    const end = a.annualOpIncEnds?.[i] || a.annualNetIncomeEnds?.[i];
    return typeof end === 'string' && end.slice(5, 7) === '12' ? Number(end.slice(0, 4)) : null;
  });
  return profitStreak(null, { _fys, annualOpInc: op, annualNetIncome: ni });
}

/** Nur fuer Tests: Karte zuruecksetzen bzw. setzen. */
function _setKarte(m) { karte = m; }

module.exports = { profitStreakOf, profitStreak, officialProfitStreak, serieAb, ladeKarte, AUSSAGEKRAEFTIG_AB, _setKarte, QUELLE };
