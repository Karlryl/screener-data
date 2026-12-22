'use strict';
/**
 * Dated tolerances of the Yahoo schema canary (tests/yahoo-schema-canary.js): until `bis` (inclusive) a missing vendor field
 * is a warning, from the next day on it stops the daily run. On 22.12.2026 such a day passed unnoticed and the run stood still.
 * Therefore the canary and scripts/tageslauf-erwartungen.js name every deadline from VORLAUF_TAGE days before on. The line
 * starts with "Frist" and carries "(in N Tagen)", "(heute)" or "(seit N Tagen überschritten)", the wording the daily chain
 * check on the PC already reads as red. Renewing a date needs a new measured decision, never a silent extension.
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const VORLAUF_TAGE = 3;
const AUSFAELLE = Object.freeze({
  aktien: Object.freeze({ feld: 'durchschnittlichen Aktienzahlen', bis: '2027-01-05' }),
  umsatz: Object.freeze({ feld: 'Umsatzwerte (totalRevenue)', bis: '2027-01-05' }),
});

const tag = d => { const ms = DAY.test(d || '') ? Date.parse(`${d}T00:00:00Z`) : NaN; return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d ? ms / 86400000 : NaN; };

/**
 * One German line per tolerance that ends within the lead time or has ended.
 * @param {string} heute Calendar day YYYY-MM-DD (Berlin).
 * @param {number} [vorlauf] Days before the deadline from which on it is named.
 * @param {object} [ausfaelle] Tolerances (default: the table above).
 * @returns {string[]} Lines, empty when no deadline is near. Throws on a day or deadline that is no calendar day.
 */
function ausfallFristZeilen(heute, vorlauf = VORLAUF_TAGE, ausfaelle = AUSFAELLE) {
  const now = tag(heute);
  if (!Number.isFinite(now)) throw new Error(`Tag ${heute} ist kein Kalendertag`);
  return Object.values(ausfaelle).flatMap(a => {
    const rest = tag(a.bis) - now;
    if (!Number.isFinite(rest)) throw new Error(`Frist ${a.bis} ist kein Kalendertag`);
    if (rest > vorlauf) return [];
    const n = Math.abs(rest), wann = rest === 0 ? 'heute' : `${rest > 0 ? 'in' : 'seit'} ${n} ${n === 1 ? 'Tag' : 'Tagen'}${rest < 0 ? ' überschritten' : ''}`;
    return [`Frist ${a.bis.split('-').reverse().join('.')} (${wann}): Bis dahin läuft der Datenlauf ohne die ${a.feld} von Yahoo weiter, ab dem Tag danach bricht er ab. ` +
      'Vorher neu messen, ob Yahoo sie wieder liefert, und die Frist aufheben oder mit Beleg verlängern (lib/ausfall-fristen.js).'];
  });
}

module.exports = { AUSFAELLE, VORLAUF_TAGE, ausfallFristZeilen };
