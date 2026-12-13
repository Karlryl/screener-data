'use strict';

function canonicalDate(value, label) {
  if (typeof value !== 'string' || !/^(?:\d{8}|\d{4}-\d{2}-\d{2})$/.test(value)) {
    throw new Error(label + ' must be a canonical YYYYMMDD or YYYY-MM-DD date');
  }
  const compact = value.replace(/-/g, '');
  const iso = compact.slice(0, 4) + '-' + compact.slice(4, 6) + '-' + compact.slice(6);
  const parsed = new Date(iso + 'T00:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso) {
    throw new Error(label + ' must be a real canonical date');
  }
  return compact;
}

/**
 * Apply insider filings only on trading days strictly after their filed date (T7).
 * @param {string} filingDate SEC Date Filed, YYYYMMDD or YYYY-MM-DD
 * @param {string} tradingDay trading session date, YYYYMMDD or YYYY-MM-DD
 * @returns {boolean}
 */
function insiderWirksamAm(filingDate, tradingDay) {
  return canonicalDate(tradingDay, 'tradingDay') > canonicalDate(filingDate, 'filingDate');
}

module.exports = { insiderWirksamAm };
