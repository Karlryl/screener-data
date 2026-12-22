'use strict';
const { SEC_QUARTER_CONCEPTS, SEC_QUARTER_FIELDS } = require('../merge-sec-xbrl.js');

const FORMS = new Set(['10-Q', '10-Q/A', '10-K', '10-K/A']);
// Feeds the revenueQ/grossProfitQ/opIncQ/netIncomeQ overlay, never a Yahoo snapshot reader.

/** Keep only the USD facts the unchanged quarter extractor can inspect.
 * @param {object} companyfacts Full SEC companyfacts response.
 * @param {string} fetchedAt UTC fetch timestamp.
 * @returns {object} Compact, extractor-compatible companyfacts.
 */
function compactSecQuarters(companyfacts, fetchedAt) {
  if (!companyfacts || !companyfacts.facts || typeof companyfacts.facts !== 'object' ||
      !/^[0-9]{1,10}$/.test(String(companyfacts.cik)))
    throw new Error('invalid SEC companyfacts shape');
  const gaap = {};
  for (const concept of SEC_QUARTER_CONCEPTS) {
    const rows = companyfacts.facts['us-gaap']?.[concept]?.units?.USD;
    if (!Array.isArray(rows)) continue;
    const kept = rows.filter(x => {
      if (!FORMS.has(x.form) || !x.start || !x.end || !x.filed || !x.accn || !Number.isFinite(x.val)) return false;
      const days = (Date.parse(x.end) - Date.parse(x.start)) / 86400000;
      return x.form.startsWith('10-Q') ? (days >= 80 && days <= 110) || (days >= 260 && days <= 290)
        : x.fp === 'FY' && days >= 330 && days <= 380;
    }).map(x => Object.fromEntries(SEC_QUARTER_FIELDS.filter(k => Object.hasOwn(x, k)).map(k => [k, x[k]])));
    if (kept.length) gaap[concept] = { units: { USD: kept } };
  }
  const lastQuarterPeriod = Object.values(gaap).flatMap(node => node.units.USD).reduce((latest, x) =>
    x.end > latest ? x.end : latest, '');
  return { cik: companyfacts.cik, lastQuarterPeriod: lastQuarterPeriod || null, fetchedAt,
    facts: { 'us-gaap': gaap } };
}

/** Ticker -> CIK map of the compact store's manifest. Several board tickers can share one CIK (share classes such as
 * Z and ZG); an entry lists them all in `tickers`, older entries only carry `ticker` (Codex review 13.12., P2).
 * @param {object} entries Manifest entries keyed by 10-digit CIK.
 * @returns {Map<string,string>} Every listed ticker to its CIK.
 */
function manifestTickerMap(entries) {
  const out = new Map();
  for (const [cik, e] of Object.entries(entries || {})) {
    for (const t of Array.isArray(e?.tickers) && e.tickers.length ? e.tickers : [e?.ticker]) if (t) out.set(t, cik);
  }
  return out;
}

module.exports = { compactSecQuarters, manifestTickerMap };
