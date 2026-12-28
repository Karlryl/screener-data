'use strict';
/**
 * lib/sec-quarter-proof.js: whether the newest quarter stands in its report exactly as it was taken over (W17, method decision of 2026-12-28, third round, C).
 *
 * The form of a series of numbers is a signal to look, no evidence against a quarter that was read rightly. A quarter that looks conspicuous (newestQtrSuspect
 * in src/scoring/lamps.js) is released only by evidence: the filed amounts (companyfacts, or the filing's own instance) are held against the page of the
 * report, each with its place there (page, row, column) and the unit in the heading of that page. A statement out of SEC's data sets is the same data field
 * again and proves nothing, and neither does the official origin of a figure. The evidence holds for these amounts and this filing only.
 */
const { keyOf } = require('./sec-printed-lines.js');
const { periodDays } = require('./sec-pit.js');

const LINES = Object.freeze(['revenue', 'operatingIncome', 'grossProfit']);
const REPORTED = 'reported-3M', FOURTH = 'year-minus-9M', CALCULATED = 'revenue-less-cost-of-revenue';
/** lib/sec-printed-lines.js: the cost row holds all costs of the revenue, proven by the sums of the statement. */
const WHOLE_COST = new Set(['whole-cost-of-revenue', 'printed-total-cost-of-revenue']);
const QUARTER_DAYS = [80, 100]; // 12 to 14 weeks; a quarter of 16 weeks is no quarter of the length of the ones it is compared with
const DAY = 86400000, day = (d) => Date.parse(d + 'T00:00:00Z') / DAY, near = (a, b) => Math.abs(day(a) - day(b)) <= 3;
const GAAP = 'us-gaap:';
const open = (reason, line) => ({ status: 'open', reason, ...(line && { line }) });
const plain = (label) => String(label).toLowerCase().replace(/\s+/g, ' ').trim();

/** The figures a line is made of, each with the periods behind it: one row, or revenue and its whole cost. */
function rowsBehind(cell) {
  const periods = (c, accn) => (c.parts ? c.parts.map((p) => ({ start: p.start, end: p.end, accn: p.accn, val: p.val })) : [{ start: c.start, end: c.end, accn, val: c.value }]);
  if (!cell.calculated) return [{ concept: cell.concept, label: cell.label, sign: 1, periods: periods(cell, cell.accn) }];
  return (cell.terms || []).map((t, i) => ({ concept: t.concept, label: t.label, sign: i ? -1 : 1, periods: periods(t, t.accn) }));
}

/** The place of an amount on one page: the row of this tag and name, in the column of this period; null when it is not there exactly once. */
function placeOn(page, row, period) {
  const key = keyOf(period), hits = page.rows.filter((r) => r.concept === GAAP + row.concept && plain(r.label) === plain(row.label) && Number.isFinite(r.values[key]));
  return hits.length === 1 ? { row: hits[0].label, column: key, printed: hits[0].values[key] / page.page.unit } : null;
}

/**
 * Holds the revenue, the operating income and the gross profit of the newest quarter against the statement page of its own report.
 * @param {{statements: object, facts: object, prints: Object<string, object[]>, filings: Array<{form: string, filed: string, reportDate: string, accn: string}>, cik: string}} input Result of officialStatements(), the
 *   companyfacts it was read from, the printed statements by accn (a page carries `page` with name, unit and currency), the firm's own list of periodic reports, its SEC number.
 * @returns {{status: string, reason?: string, line?: string, cik?: string, accn?: string, form?: string, filed?: string, start?: string, end?: string, currency?: string, lines?: Object<string, {value: number, places: object[]}>}} status is 'proven' or 'open' with its reason.
 */
function quarterProof({ statements, facts, prints, filings, cik }) {
  const { newest, currency } = statements, quarter = statements.quarters?.[0];
  if (statements.status !== 'ok' || !quarter || !newest || newest.missing || !near(quarter.end, newest.end)) return open('newest-report-not-read');
  if (!/^\d{10}$/.test(cik || '') || Number(facts?.cik) !== Number(cik)) return open('figures-of-another-firm');
  const known = filings || [], lines = {};
  /** The version that counts: in the firm's own list, and no report or correction of the same period after it. */
  const valid = (accn) => { const own = known.find((f) => f.accn === accn); return !own ? 'filing-not-in-the-list-of-the-firm' : known.some((f) => f.accn !== accn && near(f.reportDate, own.reportDate) && f.filed >= own.filed && f.filed <= statements.asOf) ? 'later-version-of-the-report' : null; };
  const filed = (concept, p) => (facts.facts?.['us-gaap']?.[concept]?.units?.[currency] || []).filter((f) => f.accn === p.accn && f.start === p.start && f.end === p.end);
  const cells = LINES.map((name) => [name, quarter[name]]), way = quarter.revenue?.derivation;
  if (way !== REPORTED && way !== FOURTH) return open('quarter-calculated-another-way', 'revenue');
  const pages = new Map(); // period of the report -> its one page: every amount of a period stands in one column of one page
  for (const [name, cell] of cells) {
    if (!cell || !Number.isFinite(cell.value)) return open('no-figure', name);
    if (cell.unit !== currency) return open('another-currency', name);
    if (cell.accn !== newest.accn) return open('not-from-the-newest-report', name);
    if (cell.start !== quarter.revenue.start || !near(cell.end, newest.end) || !(periodDays(cell) >= QUARTER_DAYS[0] && periodDays(cell) <= QUARTER_DAYS[1])) return open('not-the-three-months', name);
    if ((cell.calculated ? cell.from : cell.derivation) !== way) return open('quarter-calculated-another-way', name);
    if (cell.calculated && (cell.derivation !== CALCULATED || !WHOLE_COST.has(cell.proof) || cell.terms?.length !== 2 || cell.terms[0].value !== quarter.revenue.value)) return open('cost-of-revenue-not-complete', name);
    // A fourth quarter is a difference of two reports: both must give the year before alike, else they are not on one basis. Of a cost of revenue nobody has compared that yet.
    if (way === FOURTH && cell.yearAgo !== 'unchanged') return open('reports-not-comparable', name);
    const places = [];
    let sum = 0;
    for (const row of rowsBehind(cell)) {
      if (row.periods.length !== (way === FOURTH ? 2 : 1)) return open('quarter-calculated-another-way', name);
      if (way === FOURTH && !(row.periods[0].accn === newest.accn && near(row.periods[0].end, newest.end) && row.periods[0].start === row.periods[1].start && near(row.periods[1].end, new Date((day(cell.start) - 1) * DAY).toISOString().slice(0, 10)))) return open('year-and-nine-months-do-not-fit', name);
      for (const [i, p] of row.periods.entries()) {
        const fault = valid(p.accn), own = filed(row.concept, p);
        if (fault) return open(fault, name);
        if (!own.length || own.some((f) => f.val !== p.val)) return open('no-filed-amount-beside-the-page', name);
        const at = pages.get(i), read = (prints?.[p.accn] || []).filter((s) => s.kind === 'income' && s.page && (!at || s.page.name === at));
        if (!read.length) return open('page-of-the-report-not-read', name);
        const found = read.map((s) => [s, placeOn(s, row, p)]).find(([, x]) => x);
        if (!found) return open('not-in-the-column-of-the-page', name);
        const [s, place] = found;
        if (s.page.currency !== currency) return open('another-currency-on-the-page', name);
        if (!(Math.abs(place.printed * s.page.unit - p.val) <= s.page.unit / 2 + 1e-9 * Math.abs(p.val))) return open('page-and-filed-amount-differ', name);
        pages.set(i, s.page.name);
        places.push({ accn: p.accn, page: s.page.name, ...place, unit: s.page.unit, currency, filed: p.val, sign: row.sign * (i ? -1 : 1) });
        sum += row.sign * (i ? -1 : 1) * p.val;
      }
    }
    if (Math.abs(sum - cell.value) > 1e-9 * Math.abs(cell.value)) return open('amounts-do-not-give-the-figure', name);
    lines[name] = { value: cell.value, places };
  }
  return { status: 'proven', cik, accn: newest.accn, form: newest.form, filed: newest.filed, start: quarter.revenue.start, end: quarter.revenue.end, currency, lines };
}

/**
 * Whether stored evidence still speaks for the quarter it stands beside; asked again by the loader, because evidence holds for these amounts and this version only.
 * @param {?object} proof Result of quarterProof(). @param {object} statements The record it stands in, with `cik`.
 * @returns {string|null} Why it does not count, or null.
 */
function proofFault(proof, statements) {
  if (!proof || proof.status !== 'proven') return 'statements:' + (proof?.reason || 'no-evidence-for-the-newest-quarter');
  const { newest, currency } = statements, quarter = statements.quarters?.[0];
  if (Number(proof.cik) !== Number(statements.cik) || !Number(proof.cik)) return 'refused:evidence-of-another-firm';
  if (newest?.missing || proof.accn !== newest?.accn || proof.end !== quarter?.revenue?.end || proof.start !== quarter.revenue.start || !near(proof.end, newest.end) || proof.currency !== currency) return 'refused:evidence-of-another-quarter';
  for (const name of LINES) {
    const { value, places = [] } = proof.lines?.[name] || {};
    if (!Number.isFinite(value) || value !== quarter[name]?.value || quarter[name].accn !== proof.accn) return 'refused:evidence-for-another-amount';
    if (!places.length || places.some((p) => !p.accn || !p.page || !p.row || !p.column || p.currency !== currency || !(Math.abs(p.printed * p.unit - p.filed) <= p.unit / 2 + 1e-9 * Math.abs(p.filed)))) return 'refused:evidence-without-its-place';
    if (Math.abs(places.reduce((a, p) => a + p.sign * p.filed, 0) - value) > 1e-9 * Math.abs(value)) return 'refused:evidence-for-another-amount';
  }
  return null;
}

module.exports = { quarterProof, proofFault, LINES };
