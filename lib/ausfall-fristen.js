'use strict';
/**
 * Dated tolerances of the Yahoo schema canary (tests/yahoo-schema-canary.js): until `bis` (inclusive) a missing vendor field
 * is a warning, from the next day on it stops the daily run. On 22.12.2026 such a day passed unnoticed and the run stood still.
 * Therefore the canary and scripts/tageslauf-erwartungen.js name every deadline from VORLAUF_TAGE days before on. The lines
 * start with "Abbruchfrist", not "Frist": the daily check on the PC reports a red point only once, and its collective point for
 * the "Frist" lines of the hand tables is red most of the time, so a stop of the run would drown there. When nothing is near,
 * one line says so; a missing line means the check ran from an old checkout.
 * Renewing a date needs a new measured decision, never a silent extension.
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const VORLAUF_TAGE = 3;
const AUSFAELLE = Object.freeze({
  aktien: Object.freeze({ feld: 'durchschnittlichen Aktienzahlen', bis: '2027-01-05' }),
  umsatz: Object.freeze({ feld: 'Umsatzwerte', bis: '2027-01-05' }),
});

const tag = d => { const ms = DAY.test(d || '') ? Date.parse(`${d}T00:00:00Z`) : NaN; return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d ? ms / 86400000 : NaN; };
const de = d => d.split('-').reverse().join('.');

/**
 * German lines for the tolerances that end within the lead time or have ended; one all-clear line when none does.
 * @param {string} heute Calendar day YYYY-MM-DD (Berlin).
 * @param {number} [vorlauf] Days before the deadline from which on it is named.
 * @param {object} [ausfaelle] Tolerances (default: the table above).
 * @returns {{nah: string[], zeilen: string[]}} nah: only the near or ended ones; zeilen: these, or the all-clear line. Throws on a day that is no calendar day.
 */
function abbruchFristen(heute, vorlauf = VORLAUF_TAGE, ausfaelle = AUSFAELLE) {
  const now = tag(heute);
  if (!Number.isFinite(now)) throw new Error(`Tag ${heute} ist kein Kalendertag`);
  const alle = Object.values(ausfaelle);
  for (const a of alle) if (!Number.isFinite(tag(a.bis))) throw new Error(`Frist ${a.bis} ist kein Kalendertag`);
  const nah = alle.filter(a => tag(a.bis) - now <= vorlauf).map(a => {
    const rest = tag(a.bis) - now, tage = n => `${n} ${n === 1 ? 'Tag' : 'Tagen'}`;
    if (rest < 0) return `Abbruchfrist ${de(a.bis)} (seit ${tage(-rest)} überschritten): Der Datenlauf bricht ab, solange Yahoo keine ${a.feld} liefert. Neu messen und die Frist aufheben oder mit Beleg verlängern (lib/ausfall-fristen.js).`;
    return `Abbruchfrist ${de(a.bis)} (${rest === 0 ? 'heute' : 'in ' + tage(rest)}): Danach bricht der Datenlauf ab, wenn Yahoo weiter keine ${a.feld} liefert. Vorher neu messen und die Frist aufheben oder mit Beleg verlängern (lib/ausfall-fristen.js).`;
  });
  return { nah, zeilen: nah.length ? nah : [`Abbruchfristen: keine in den nächsten ${vorlauf} Tagen${alle.length ? ` (nächste ${de(alle.map(a => a.bis).sort()[0])})` : ''}.`] };
}

module.exports = { AUSFAELLE, VORLAUF_TAGE, abbruchFristen };
