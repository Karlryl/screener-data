'use strict';
/**
 * Fixtures of tests/sec-annual-history.test.js: cuts of SEC company facts (values as filed) and the printed statement rows of the same reports.
 * One file per filer, keyed by accession number: facts tag -> unit -> [start, end, value], rows [statement, line, own tag, tag, label].
 */
const fs = require('node:fs'), path = require('node:path');

/**
 * Reads the cut of one filer.
 * @param {number|string} cik CIK, also the file name. @param {string[]} [only] Accession numbers to keep; all when omitted.
 * @returns {{facts: object, rows: object, filings: object}} Company facts in SEC's shape, printed rows by accession, and the raw cut.
 */
function fixture(cik, only) {
  const cut = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'sec-annual-history', cik + '.json'), 'utf8'));
  const filings = Object.fromEntries(Object.entries(cut.filings).filter(([accn]) => !only || only.includes(accn)));
  return { ...expand(cut.cik, cut.entityName, filings), filings };
}

/**
 * Turns filings in the short form into company facts and rows.
 * @param {number} cik CIK. @param {string} entityName Name.
 * @param {Object<string, {form: string, filed: string, fy?: number, facts: object, rows: Array[]}>} filings By accession number.
 * @returns {{facts: object, rows: object}} Company facts in SEC's shape and printed rows by accession.
 */
function expand(cik, entityName, filings) {
  const gaap = {}, rows = {};
  for (const [accn, x] of Object.entries(filings)) {
    for (const [tag, units] of Object.entries(x.facts)) for (const [unit, list] of Object.entries(units)) for (const [start, end, val] of list) {
      ((gaap[tag] ||= { units: {} }).units[unit] ||= []).push({ ...(start && { start }), end, val, accn, fy: x.fy, form: x.form, filed: x.filed });
    }
    if (x.rows?.length) rows[accn] = x.rows.map(([statement, line, own, tag, label]) => ({ statement, line, own: own === 1, tag, label }));
  }
  return { facts: { cik, entityName, facts: { 'us-gaap': gaap } }, rows };
}

module.exports = { fixture, expand };
