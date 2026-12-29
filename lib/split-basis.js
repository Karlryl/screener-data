'use strict';
/**
 * lib/split-basis.js (29.12.2026): which vendor figures per share still rest on the share before a split?
 *
 * WHY: on the ex-date of a split Yahoo sends the new price at once, but its 52-week high, the earnings per share behind P/E and forward P/E
 * and the dividend rate stay per old share, for weeks (2723.HK: high of 1,006 HKD more than two months after its 1:10 split). The distance to
 * the high is then wrong by the split factor on the first day, and the ratios are wrong from the next full pull on.
 *
 * Only for rows of configs/share-count-hand-table.json with oldBasisHigh, i.e. a split a person has read in the issuer's notice, and only once
 * the shown price is proven to be per new share (quoteFrom, maxQuote). No general split detection.
 *   d52          withheld while the high was pulled before the ex-date or is still nearer to the old basis than to the new one
 *   pe, fpe, dy  a value pulled before the ex-date divides old by old and stays; a later one is withheld, its basis is unproven
 *   P/S, EV/Sales  emptied by the hand table together with the corrected cap (emptyDerived); here only the sentence for it (key sales)
 *   quarterly EPS (valuation export): amounts per old share beside the new price, withheld as long as the row exists
 * Everything returns when the row is removed (its reviewByReason names the proof), the distance to the high already with a right high.
 */
const { table, quoteBeforeExDate, tradingRate } = require('./market-cap-guard.js');

const FIELDS = { pe: ['pe', 'P/E'], fpe: ['forwardPE', 'Forward P/E'], dy: ['dividendYield', 'Dividendenrendite'], d52: ['fiftyTwoWeekHigh', 'Abstand zum 52-Wochen-Hoch'] };
const HIGH_END = date => `, weil das Hoch von Yahoo noch für die Aktie vor der Änderung der Aktienzahl vom ${date} gilt.`;
const AMOUNT_END = date => `, weil nicht belegt ist, dass Yahoo die Beträge je Aktie auf die neue Aktienzahl vom ${date} umgerechnet hat.`;
const GAP = /^(.+) wird nicht gezeigt, weil (?:das Hoch von Yahoo noch für die Aktie vor der Änderung der Aktienzahl|nicht belegt ist, dass Yahoo die Beträge je Aktie auf die neue Aktienzahl) vom /;
const positive = value => Number.isFinite(value) && value > 0;
const isoDay = value => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString().slice(0, 10) : null);

/**
 * The split row that applies to the snapshot's price, or null.
 * @param {object} snapshot Prepared snapshot (price in USD).
 * @param {Object<string, object>} [rows] Hand-table rows, default the real table.
 * @returns {object|null} Row with oldBasisHigh whose ex-date the shown price has passed.
 */
function splitRow(snapshot, rows = table) {
  const ticker = snapshot?.meta?.ticker, row = ticker && Object.hasOwn(rows, ticker) ? rows[ticker] : null;
  return row && positive(row.oldBasisHigh) && !quoteBeforeExDate(snapshot, row) ? row : null;
}

/**
 * Filter fields of a listing that must stay empty after its split.
 * @param {object} snapshot Prepared snapshot.
 * @param {Object<string, object>} [rows] Hand-table rows, default the real table.
 * @returns {Object<string, string>} Filter key (pe, fpe, dy, d52, sales for P/S with EV/Sales) to its German reason; empty for every listing without a split row.
 */
function splitBasisGaps(snapshot, rows = table) {
  const row = splitRow(snapshot, rows), gaps = {};
  if (!row) return gaps;
  const date = row.quoteFrom.split('-').reverse().join('.');
  if (snapshot.marketCap?.source === 'hand-table:shares') gaps.sales = `P/S und EV/Sales werden nicht gezeigt, weil Yahoo den Börsenwert dafür noch mit der Aktienzahl von vor dem ${date} berechnet hat.`;
  for (const [key, [metric, label]] of Object.entries(FIELDS)) {
    const m = snapshot.metrics?.[metric];
    if (!positive(m?.value)) continue;
    const pulledBefore = !((isoDay(m.asOf) ?? '') >= row.quoteFrom);
    if (key === 'd52') {
      // Halfway (geometric) between the high on the old and on the new basis; the rate may be some days off, the split factor is not.
      const limit = row.oldBasisHigh * Math.sqrt(row.wrongShares[0] / row.shares);
      if (pulledBefore || !(m.value / tradingRate(snapshot.meta) <= limit)) gaps[key] = `${label} wird nicht gezeigt${HIGH_END(date)}`;
    } else if (!pulledBefore) gaps[key] = `${label} wird nicht gezeigt${AMOUNT_END(date)}`;
  }
  return gaps;
}

/**
 * Filter key that a reason of splitBasisGaps explains, for the validator.
 * @param {string} reason Entry of a row's `aus`.
 * @returns {string|null} pe, fpe, dy, d52, or null for any other reason.
 */
function splitGapKey(reason) {
  const label = GAP.exec(reason)?.[1];
  return label ? Object.keys(FIELDS).find(key => FIELDS[key][1] === label) ?? null : null;
}

module.exports = { splitRow, splitBasisGaps, splitGapKey };
