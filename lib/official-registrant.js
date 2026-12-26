'use strict';
/**
 * lib/official-registrant.js: did a listing change its SEC registrant since an earlier map, and was that change read (W17 b3, shadow).
 *
 * Reads what the caller hands in: external-data/sec-ticker-cik-map.json as the earlier state and configs/registrant-changes.json as the
 * read changes. Writes nothing; no file, no network, no clock. A new CIK means that the figures may come from two firms, so it stays
 * open until somebody has read whose accounts the new registrant continues.
 */
const CIK = /^\d{10}$/, ACCN = /^\d{10}-\d{2}-\d{6}$/;
const secUrl = (u) => /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\//.test(u || '');
const words = (s) => (typeof s === 'string' ? s.trim().split(/\s+/).filter(Boolean).length : 0);

/**
 * Check the read registrant changes.
 * @param {object} file Content of configs/registrant-changes.json.
 * @returns {object[]} Its changes.
 * @throws {Error} When an entry lacks a CIK, the day, the kind, the accounting predecessor or its sources, or quotes more than 15 words.
 */
function checkedChanges(file) {
  if (!Array.isArray(file?.changes)) throw new Error('registrant change: no list');
  for (const c of file.changes) {
    const ok = [c?.oldCik, c?.newCik, c?.accountingPredecessor].every((x) => CIK.test(x || '')) && c.oldCik !== c.newCik && /^\d{4}-\d{2}-\d{2}$/.test(c.date || '') && !!c.kind
      && [c, c.accountingSource].every((x) => ACCN.test(x?.accn || '') && secUrl(x.url)) && words(c.passage) >= 1 && words(c.passage) <= 15;
    if (!ok) throw new Error('registrant change not usable: ' + (c?.name || c?.newCik));
  }
  return file.changes;
}

/**
 * Why the registrant of a listing is open compared with the earlier map, or null. A ticker the earlier map lacks is no finding.
 * @param {{ticker: string, cik: string, earlier: Object<string, {cik: string}>, changes: object[]}} input earlier: byTicker of the earlier
 *   map; changes: result of checkedChanges().
 * @returns {string|null} cik-differs-from-the-earlier-map, ticker-of-another-firm-before (the new CIK already stood in that map under
 *   another ticker) or read-change-has-another-accounting-predecessor, each with the earlier CIK.
 */
function registrantChange({ ticker, cik, earlier, changes }) {
  const was = Object.hasOwn(earlier, ticker) ? earlier[ticker].cik : null;
  if (was === null || was === cik) return null;
  const read = changes.find((c) => c.oldCik === was && c.newCik === cik);
  if (read) return read.accountingPredecessor === was ? null : 'read-change-has-another-accounting-predecessor:' + read.accountingPredecessor;
  return (Object.values(earlier).some((x) => x.cik === cik) ? 'ticker-of-another-firm-before:' : 'cik-differs-from-the-earlier-map:') + was;
}

module.exports = { checkedChanges, registrantChange };
