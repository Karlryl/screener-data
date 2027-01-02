'use strict';
/**
 * lib/split-basis.js (29.12.2026): which vendor figures per share still rest on the share before a split?
 *
 * WHY: on the ex-date of a split Yahoo sends the new price at once, but its 52-week high, the earnings per share behind P/E and forward P/E
 * and the dividend rate stay per old share, for weeks (2723.HK: high of 1,006 HKD more than two months after its 1:10 split). The distance to
 * the high is then wrong by the split factor on the first day, and the ratios are wrong from the next full pull on.
 *
 * Only for rows of configs/share-count-hand-table.json with oldBasisHigh, i.e. a split a person has read in the issuer's notice, and only from the
 * ex-date on (quoteFrom) while the shown price is not proven to be the old one (maxQuote). No general split detection.
 *   d52          withheld while the high was pulled before the ex-date or is still nearer to the old basis than to the new one
 *   pe, fpe, dy  a value pulled before the ex-date divides old by old and stays; a later one is withheld, its basis is unproven
 *   P/S, EV/Sales  emptied by the hand table together with the cap (emptyDerived) and empty until a full pull brings new ones, also after the
 *                  vendor has corrected its count; here only the sentence for it (key sales), used while both fields are empty
 *   quarterly EPS (valuation export): amounts per old share beside the new price, withheld as long as the row exists
 * With the switch "official company figures only" on (lib/official-only.js) the split still counts for the two figures that go on coming from the
 * vendor, the high and the forward P/E (an estimate), and for nothing else: P/E, dividend yield, P/S and EV/Sales are then calculated from the filings
 * against the price of the day, with guards and sentences of their own (toPriceOfDay in lib/official-ratios.js), and a doubt about the vendor's amounts
 * says nothing about them.
 * Everything returns when the row is removed (its reviewByReason names the proof), the distance to the high already with a right high.
 */
const { splits, tradingRate, runDay } = require('./market-cap-guard.js');
const { officialOnly, sourceText } = require('./official-only.js');

const FIELDS = { pe: ['pe', 'P/E'], fpe: ['forwardPE', 'Forward P/E'], dy: ['dividendYield', 'Dividendenrendite'], d52: ['fiftyTwoWeekHigh', 'Abstand zum 52-Wochen-Hoch'] };
const ALWAYS_VENDOR = ['fpe', 'd52']; // with the switch on too
const HIGH_END = date => `, weil das Hoch von Yahoo noch für die Aktie vor der Änderung der Aktienzahl vom ${date} gilt.`;
const AMOUNT_END = date => `, weil nicht belegt ist, dass Yahoo die Beträge je Aktie auf die neue Aktienzahl vom ${date} umgerechnet hat.`;
const GAP = /^(.+) wird nicht gezeigt, weil (?:das (?:Hoch von Yahoo|gespeicherte Hoch) noch für die Aktie vor der Änderung der Aktienzahl|nicht belegt ist, dass (?:Yahoo|die Quelle der Schätzungen) die Beträge je Aktie auf die neue Aktienzahl) vom /;
const positive = value => Number.isFinite(value) && value > 0;
const isoDay = value => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString().slice(0, 10) : null);

// With fewer new shares per old one than this a new price can rise above maxQuote within days (BCM.VN: factor 1.14, 9.7 % above the price ex right).
const CLEAR_FACTOR = 1.5;

/**
 * The split row that applies to the snapshot's price, or null.
 * The market cap needs proof that a price is per new share (quoteBeforeExDate in lib/market-cap-guard.js). A figure per old share is the other way
 * round: it is only shown beside a price proven to be the old one. A quote time that is missing or older than the split proves nothing, Yahoo
 * divides the price of a line without trade too, and a full pull without a market cap has no quote time at all. The review date does not matter here.
 * @param {object} snapshot Prepared snapshot (price in USD).
 * @param {Object<string, object>} [rows] Hand-table rows, default the split rows of the real table.
 * @param {string} [today] Run day YYYY-MM-DD, default the frozen run day of this process.
 * @returns {object|null} Row with oldBasisHigh from its ex-date on, unless the shown price is still the old one.
 */
function splitRow(snapshot, rows = splits, today = runDay()) {
  const ticker = snapshot?.meta?.ticker, row = ticker && Object.hasOwn(rows, ticker) ? rows[ticker] : null;
  if (!row || !positive(row.oldBasisHigh) || today < row.quoteFrom) return null;
  const rate = tradingRate(snapshot.meta), quoteDay = isoDay(snapshot.marketCap?.regularMarketTime);
  const above = positive(rate) && snapshot.price?.regularMarketPrice / rate > row.maxQuote;
  const oldPrice = above && (row.shares / row.wrongShares[0] >= CLEAR_FACTOR || (quoteDay !== null && quoteDay < row.quoteFrom));
  return oldPrice ? null : row;
}

/**
 * Filter fields of a listing that must stay empty after its split.
 * @param {object} snapshot Prepared snapshot.
 * @param {Object<string, object>} [rows] Hand-table rows, default the split rows of the real table.
 * @param {string} [today] Run day YYYY-MM-DD, default the frozen run day of this process.
 * @returns {Object<string, string>} Filter key (pe, fpe, dy, d52, sales for P/S with EV/Sales) to its German reason; empty for every listing without a split row.
 *   With the switch on fpe and d52 alone.
 */
function splitBasisGaps(snapshot, rows = splits, today = runDay()) {
  const row = splitRow(snapshot, rows, today), gaps = {};
  if (!row) return gaps;
  const date = row.quoteFrom.split('-').reverse().join('.');
  // True whoever left the fields empty: the table empties them to null, and a pull without the vendor's value stores the same null.
  if (!officialOnly()) gaps.sales = `P/S und EV/Sales werden nicht gezeigt, weil noch kein Wert vorliegt, der nachweislich zur neuen Aktienzahl vom ${date} passt.`;
  for (const [key, [metric, label]] of Object.entries(FIELDS)) {
    const m = snapshot.metrics?.[metric];
    if (!positive(m?.value) || (!ALWAYS_VENDOR.includes(key) && officialOnly())) continue;
    const pulledBefore = !((isoDay(m.asOf) ?? '') >= row.quoteFrom);
    if (key === 'd52') {
      // Halfway (geometric) between the high on the old and on the new basis; the rate may be some days off, the split factor is not.
      const limit = row.oldBasisHigh * Math.sqrt(row.wrongShares[0] / row.shares);
      if (pulledBefore || !(m.value / tradingRate(snapshot.meta) <= limit)) gaps[key] = sourceText(`${label} wird nicht gezeigt${HIGH_END(date)}`);
    } else if (!pulledBefore) gaps[key] = sourceText(`${label} wird nicht gezeigt${AMOUNT_END(date)}`);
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
