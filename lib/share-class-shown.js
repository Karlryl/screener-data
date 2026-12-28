'use strict';
// W17: which share class of a firm stands on the boards today (configs/share-class-shown.json). See the note there.
const path = require('path');
const FILE = path.join(__dirname, '..', 'configs', 'share-class-shown.json');

/**
 * Index of the table; throws when it is malformed, so a broken table never falls back to the alphabet in silence.
 * @param {object} table Parsed configs/share-class-shown.json.
 * @returns {Map<string, {cik: string, shown: boolean}>} By ticker: the firm, and whether this class is the one shown today.
 */
function shownClasses(table) {
  const index = new Map(), bad = (cik, why) => { throw new Error(`share-class-shown.json: ${cik}: ${why}`); };
  if (!table || !table.firms || typeof table.firms !== 'object') bad('table', 'no firms');
  for (const [cik, { shown, others }] of Object.entries(table.firms)) {
    if (!/^\d{10}$/.test(cik) || typeof shown !== 'string' || !shown || !Array.isArray(others) || !others.length) bad(cik, 'needs a CIK of ten digits, shown and others');
    for (const t of [shown, ...others]) { if (index.has(t)) bad(cik, t + ' stands twice'); index.set(t, { cik, shown: t === shown }); }
  }
  return index;
}

let index = null;
/**
 * Comparison of two share classes of one firm.
 * @param {string} a Ticker.
 * @param {string} b Ticker.
 * @returns {number} Below 0 when a is the class shown today, above 0 when b is, 0 when the table does not decide.
 */
function compareShownClass(a, b) {
  index ||= shownClasses(require(FILE));
  const x = index.get(a), y = index.get(b);
  return x && y && x.cik === y.cik ? Number(y.shown) - Number(x.shown) : 0;
}

module.exports = { shownClasses, compareShownClass };
