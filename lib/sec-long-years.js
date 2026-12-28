'use strict';
/**
 * lib/sec-long-years.js: fiscal years older than the printed statements, for the readers that need a long series (W17, shadow).
 *
 * The stored pages begin with the filings of 2022, so a printed year reaches back seven years at most (MAX_YEARS in
 * lib/sec-official-statements.js). The cycle deduction looks for changes of sign and a fall of revenue over a much longer time. The older
 * years stand in companyfacts, without a page. They are read by the same rules (filedStatements: only 10-Ks, full years, the newest printed
 * value, what the issuer withdrew left out, own sums of the filing) and join a line only when four things hold:
 *   the same line   where the filing of a printed year carries that tag, it holds the printed figure; one contradiction refuses the tag;
 *   one definition  another name of the revenue line needs a year that carries both with one figure, or the own sum of its filing;
 *   one history     each 10-K repeats a figure of the year before as that year's own 10-K gave it; where none is repeated another business
 *                   reported under the number (Swift before Knight took it over), and what was filed before stays out;
 *   no gap          the years follow each other, and the series ends with the oldest year that has both revenue and operating income.
 * Nothing is filled: a year without an admissible figure stays empty with its reason, and a printed year is never answered from here.
 */
const { filedStatements, REVENUE_ORDER, OTHER_TOTALS } = require('./sec-official-statements.js');
const { effectiveDay } = require('./sec-single-quarters.js');
const { isAnnualPoint } = require('./sec-pit.js');

const DAY = 86400000;
/**
 * Seventeen fiscal years, printed ones included: as deep as the deepest series the scoring reads today (external-data/sec-secannual.json, from
 * the first tagged 10-Ks on). The comparison columns before that exist for large filers only and would give them a longer look back.
 */
const DEPTH = Object.freeze({ years: 17, lookbackDays: 6600 });
const LINES = Object.freeze({ revenue: 'years', operatingIncome: 'years', assets: 'balance', currentLiabilities: 'balance' });
const TOTAL_BY_SUM = new Set(['gross-profit', 'operating-income', 'pre-tax-income']);
const NO_PAGE = 'statement-not-read';
const TEN_K = /^10-K(\/A)?$/;
/** Figures that a 10-K repeats for the year before; a sold business or a new rule changes some of them, never all. */
const REPEATED = ['NetIncomeLoss', 'ProfitLoss', 'OperatingIncomeLoss', 'NetCashProvidedByUsedInOperatingActivities', 'Assets', 'LiabilitiesAndStockholdersEquity', 'Liabilities', 'StockholdersEquity',
  'CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', ...REVENUE_ORDER];

const gapOf = (newer, older) => (Date.parse(newer) - Date.parse(older)) / DAY;
/** Days a column of the statements lies before the end of the report: three years of flows, two balance sheets. An older year in a filing stands in a note. */
const PRINTED = { flow: 750, balance: 390 };
/**
 * Names of revenue; a figure below one of them in the same filing is not the total: Bel Fuse 2013 has 103.3 in a note and 349.2 of goods on the
 * statement, Intercontinental Exchange 2015 has 3,338 less transaction-based expenses beside 4,682, UDR 2015 has 871.9 of rent beside 894.6.
 */
const OTHER_NAMES = [...new Set(['SalesRevenueGoodsNet', 'SalesRevenueServicesNet', 'RealEstateRevenueNet', ...OTHER_TOTALS, ...REVENUE_ORDER])];

const near = (a, b) => Math.abs(gapOf(a, b)) <= 3;
const same = (a, b) => a !== 0 && Math.abs(a - b) <= 0.0005 * Math.max(Math.abs(a), Math.abs(b));
const has = (cell) => Number.isFinite(cell?.value);
const withoutPage = (cell) => !cell || (!has(cell) && cell.reason === NO_PAGE);

/**
 * The companyfacts file cut down to what the statements of its 10-Ks print: full years and balance dates of the report and its comparison columns.
 * @returns {object} The same structure with fewer rows.
 */
function printedIn10K(companyfacts) {
  const gaap = companyfacts?.facts?.['us-gaap'] || {}, ends = new Map(), out = {};
  const rowsOf = (node, fn) => Object.fromEntries(Object.entries(node.units || {}).map(([unit, rows]) => [unit, Array.isArray(rows) ? rows.filter(fn) : []]));
  const annual = (f) => f && TEN_K.test(f.form || '') && (!f.start || isAnnualPoint(f));
  for (const c of REPEATED) for (const rows of Object.values(gaap[c]?.units || {})) for (const f of rows) if (annual(f) && f.start && !(ends.get(f.accn) >= f.end)) ends.set(f.accn, f.end);
  for (const [c, node] of Object.entries(gaap)) out[c] = { units: rowsOf(node, (f) => annual(f) && ends.has(f.accn) && gapOf(ends.get(f.accn), f.end) <= (f.start ? PRINTED.flow : PRINTED.balance)) };
  return { ...companyfacts, facts: { 'us-gaap': out } };
}

/** The figures of a concept known on the data day. */
function annualFacts(facts, concept, unit, asOf) {
  return (facts.facts['us-gaap'][concept]?.units[unit] || []).filter((f) => Number.isFinite(f.val) && f.accn && f.filed && effectiveDay(f.filed) <= asOf);
}

/**
 * The newest 10-K that repeats no figure of the year before as that year's own 10-K gave it. Up to there the number carries one business.
 * @returns {{filed: string, year: string, why: string}|null} The day from which on figures count, and the year whose report belongs to another history.
 */
function historyCut(facts, unit, asOf) {
  const reports = new Map();
  for (const concept of REPEATED) for (const f of annualFacts(facts, concept, unit, asOf)) {
    const r = reports.get(f.accn) || reports.set(f.accn, { filed: f.filed, end: f.end, figures: [] }).get(f.accn);
    if (f.end > r.end) r.end = f.end;
    r.figures.push([concept, f.end, f.val]);
  }
  const years = [];
  for (const r of [...reports.values()].sort((a, b) => (a.end < b.end ? 1 : -1))) if (years.length && near(years.at(-1)[0].end, r.end)) years.at(-1).push(r); else years.push([r]);
  for (let i = 0; i + 1 < years.length; i++) {
    const of = (list) => list.flatMap((r) => r.figures.filter(([, end]) => near(end, years[i + 1][0].end))), newer = of(years[i]), own = of(years[i + 1]);
    if (own.some(([concept, , val]) => newer.some((n) => n[0] === concept && same(n[2], val)))) continue;
    return { filed: years[i].map((r) => r.filed).sort()[0], year: years[i + 1][0].end, why: 'no-figure-of-the-year-before-repeated' };
  }
  return null;
}

/**
 * The years older than the printed ones of a firm: revenue, operating income, total assets and current liabilities.
 * @param {object} companyfacts SEC companyfacts of the CIK (joined with a proven predecessor, as officialStatements read them).
 * @param {object} official Result of officialStatements for the same facts; its years are the printed ones and stay as they are.
 * @param {{asOf: string, sic?: (string|number), filings?: object[], withdrawn?: object}} options As given to officialStatements.
 * @returns {{years: Array<{end: string, revenue?: object, operatingIncome?: object, assets?: object, currentLiabilities?: object}>, cut?: object}|null}
 *   Newest first; the first row follows the last printed year, or is that year where no page of it is stored. A line without a proven
 *   tag is missing in every row. cut names the report from which on the history is one business, where figures before it were left out. null: no older year with revenue and operating income.
 */
function longYears(companyfacts, official, { asOf, sic, filings, withdrawn } = {}) {
  if (official?.status !== 'ok' || !official.years.length) return null;
  const facts = printedIn10K(companyfacts), filed = filedStatements(facts, { asOf, sic, filings, withdrawn, ...DEPTH });
  if (filed.status !== 'ok' || filed.currency !== official.currency) return null;
  const cut = historyCut(facts, official.currency, asOf), named = (concept) => annualFacts(facts, concept, official.currency, asOf);
  const larger = (cell) => OTHER_NAMES.find((c) => named(c).some((f) => f.accn === cell.accn && f.end === cell.end && f.val > cell.value && !same(f.val, cell.value)));
  const at = (record, line, end) => record[LINES[line]].find((r) => near(r.end, end) && (LINES[line] === 'years' || r.yearEnd))?.[line];
  const ends = [];
  for (const { end } of [...official.years, ...filed.years.filter((y) => y.end < official.years.at(-1).end && !near(y.end, official.years.at(-1).end))]) {
    if (ends.length && !(gapOf(ends.at(-1), end) >= 340 && gapOf(ends.at(-1), end) <= 390)) break;
    ends.push(end);
  }
  const rows = ends.map((end) => ({ end }));
  let other = false; // a figure of the business before the cut was left out
  for (const line of Object.keys(LINES)) {
    const printed = ends.slice(0, official.years.length).map((end) => at(official, line, end)), first = printed.findLastIndex((c) => !withoutPage(c)) + 1;
    const agrees = new Set(), refused = new Set(), older = new Set(ends.slice(first).map((end) => at(filed, line, end)).filter(has).map((c) => c.concept));
    for (let i = 0; i < first; i++) if (has(printed[i])) {
      const own = at(filed, line, ends[i]), hold = (concept, val) => (same(val, printed[i].value) ? agrees : refused).add(concept);
      if (has(own)) hold(own.concept, own.value);
      // The tag in the filing the printed figure comes from; an older filing may hold the year before its restatement.
      for (const concept of older) for (const f of named(concept)) if (f.accn === printed[i].accn && near(f.end, ends[i])) hold(concept, f.val);
    }
    for (const concept of refused) agrees.delete(concept);
    if (!agrees.size) continue;
    const bothNamed = (concept) => { const known = [...agrees].flatMap(named); return named(concept).some((f) => known.some((k) => near(k.end, f.end) && same(k.val, f.val))); };
    const joins = new Map(), joined = (cell) => { if (!joins.has(cell.concept)) joins.set(cell.concept, agrees.has(cell.concept) || (line === 'revenue' && !refused.has(cell.concept) && bothNamed(cell.concept))); return joins.get(cell.concept) || (line === 'revenue' && !refused.has(cell.concept) && TOTAL_BY_SUM.has(cell.proof)); };
    for (let i = first; i < ends.length; i++) {
      const cell = at(filed, line, ends[i]);
      if (!cell) continue;
      const why = !has(cell) ? cell.reason : cut && cell.filed < cut.filed ? 'filed-by-another-business' : line === 'revenue' && !(cell.value > 0) ? 'zero-revenue'
        : line === 'revenue' && larger(cell) ? 'larger-total-in-the-filing:' + larger(cell) : !joined(cell) ? 'not-proven-to-be-the-printed-line:' + cell.concept : null;
      if (why === 'filed-by-another-business') other = true;
      const { value, start, end, unit, concept, accn, form, filed: day, derivation, proof, restated } = cell;
      rows[i][line] = why ? { value: null, reason: why } : { value, ...(start && { start }), end, unit, concept, accn, form, filed: day, derivation, ...(TOTAL_BY_SUM.has(proof) && { proof }), ...(restated && { restated }) };
    }
  }
  const valueAt = (line, i) => rows[i][line] || (i < official.years.length ? at(official, line, ends[i]) : null);
  const last = rows.findLastIndex((r, i) => (r.revenue || r.operatingIncome) && has(valueAt('revenue', i)) && has(valueAt('operatingIncome', i)));
  const years = rows.slice(0, last + 1).filter((r) => Object.keys(r).length > 1);
  return years.length ? { years, ...(other && { cut }) } : null;
}

module.exports = { longYears, LINES };
