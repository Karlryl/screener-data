'use strict';
// W17: which share class of a firm stands on the boards today, and which classes are tracking shares (configs/share-class-shown.json). See the note there.
const path = require('path');
const FILE = path.join(__dirname, '..', 'configs', 'share-class-shown.json');

/**
 * Index of the table; throws when it is malformed, so a broken table never falls back to the alphabet in silence.
 * @param {object} table Parsed configs/share-class-shown.json.
 * @returns {Map<string, {cik: string, shown: boolean, tracking: boolean}>} By ticker: the firm, whether this class is the one shown today, and whether it follows only a part of the firm.
 */
function shownClasses(table) {
  const index = new Map(), bad = (cik, why) => { throw new Error(`share-class-shown.json: ${cik}: ${why}`); };
  if (!table || !table.firms || typeof table.firms !== 'object') bad('table', 'no firms');
  for (const [cik, { shown, others, tracking = [] }] of Object.entries(table.firms)) {
    if (!/^\d{10}$/.test(cik) || typeof shown !== 'string' || !shown || !Array.isArray(others) || !others.length) bad(cik, 'needs a CIK of ten digits, shown and others');
    if (!Array.isArray(tracking) || tracking.some((t) => t !== shown && !others.includes(t))) bad(cik, 'tracking names a class that is neither shown nor among the others');
    for (const t of [shown, ...others]) { if (index.has(t)) bad(cik, t + ' stands twice'); index.set(t, { cik, shown: t === shown, tracking: tracking.includes(t) }); }
  }
  return index;
}

let index = null;
const classOf = (ticker) => (index ||= shownClasses(require(FILE))).get(ticker);
/**
 * Comparison of two share classes of one firm. A class the table does not name yet stands behind the one shown today.
 * @param {string} a Ticker.
 * @param {string} b Ticker.
 * @returns {number} Below 0 when a is the class shown today, above 0 when b is, 0 when the table does not decide.
 */
function compareShownClass(a, b) {
  const x = classOf(a), y = classOf(b);
  return x && y && x.cik !== y.cik ? 0 : Number(!!y?.shown) - Number(!!x?.shown);
}

/**
 * Whether a class follows only a part of its firm. Its price says nothing of the whole firm, so it never stands for it, not even as the class shown today
 * (method decision of 2026-12-28, third round, B).
 * @param {string} ticker Ticker.
 * @returns {boolean} Only what the table names.
 */
const isTrackingShare = (ticker) => !!classOf(ticker)?.tracking;

module.exports = { shownClasses, compareShownClass, isTrackingShare };
