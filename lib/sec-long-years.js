'use strict';
/**
 * lib/sec-long-years.js: two fiscal years side by side out of one annual report, for the cycle deduction (W17, method decision of 2026-12-28, point 6).
 *
 * A single year is best told by its newest printed value; a change from one year to the next is not. Where a business was sold, the newer reports print
 * the years they still show without it, and the year before those stands in an older report with it: the step between the two is a change of the basis.
 * One report prints its columns on one basis. So each pair of years is read out of the newest valid 10-K that prints both, by the reader of the statements
 * run over that filing alone. Nothing older stands in for a line that filing does not give, and nothing is filled: the pair stays open with its reason.
 *
 * The stored pages begin with the filings of 2022. An older filing is read from companyfacts, and its figure counts only when it is the printed line:
 *   the same line   where a filing with a page carries that tag, it holds the printed figure; one contradiction refuses the tag;
 *   one definition  another name of revenue needs a year that carries both names with one figure, or the own sum of its filing, and no larger total beside it.
 * One history: each 10-K repeats a figure of the year before as that year's own 10-K gave it, or at least its balance sheet total where a business of the
 * parent came in or all figures were corrected; where neither holds another business reported under the number (Swift before Knight took it over), and what
 * was filed before stays out.
 */
const { officialStatements, filedStatements, newestReports, onlyFiling, REVENUE_ORDER, OTHER_TOTALS } = require('./sec-official-statements.js');
const { effectiveDay } = require('./sec-single-quarters.js');
const { isAnnualPoint } = require('./sec-pit.js');
const { STORED_YEARS } = require('./cycle-window.js');

const DAY = 86400000;
const TOTAL_BY_SUM = new Set(['gross-profit', 'operating-income', 'pre-tax-income']);
const TEN_K = /^10-K(\/A)?$/;
/** Figures that a 10-K repeats for the year before; a sold business or a new rule changes some of them, never all. */
const REPEATED = ['NetIncomeLoss', 'ProfitLoss', 'OperatingIncomeLoss', 'NetCashProvidedByUsedInOperatingActivities', 'Assets', 'LiabilitiesAndStockholdersEquity', 'Liabilities', 'StockholdersEquity',
  'CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', ...REVENUE_ORDER];

const gapOf = (newer, older) => (Date.parse(newer) - Date.parse(older)) / DAY;
const follow = (newer, older) => gapOf(newer, older) >= 340 && gapOf(newer, older) <= 390;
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
/** Half the unit a figure is printed in, by its closing zeros, a million at most: Forestar repeats 50.254 million as 50.3. Five million is no rounded 4.8. */
const roundedBy = (v) => ([1e6, 1e5, 1e4, 1e3].find((unit) => v % unit === 0) || 0) / 2;
/** How far the balance sheet total of a day moves when the same business restates its figures (0.98 to 1.03); after a merger into another registrant 1.07 and more. */
const SAME_BUSINESS = 0.05, TOTALS = new Set(['Assets', 'LiabilitiesAndStockholdersEquity']);
/** Whether a newer report gives a figure of an older one again, or the same balance sheet total newly stated (Penske, after it bought a business of its parent). */
const repeats = ([concept, , own], [other, , v]) => concept === other && v !== 0 && (same(v, own) || Math.abs(v - own) <= Math.min(roundedBy(v), 0.005 * Math.abs(own)) || (TOTALS.has(concept) && Math.abs(v - own) <= SAME_BUSINESS * own));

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
 * The newest 10-K that gives other figures for the year before, none as that year's own 10-K gave it and another balance sheet total. Up to there the number
 * carries one business.
 * A year whose own report is missing (withdrawn, not in companyfacts) proves nothing: the years stay, and the pair across the gap is open.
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
    if (!newer.length || own.some((o) => newer.some((n) => repeats(o, n)))) continue;
    return { filed: years[i].map((r) => r.filed).sort()[0], year: years[i + 1][0].end, why: 'other-figures-for-the-year-before' };
  }
  return null;
}

/** The fiscal year ends the 10-Ks print, newest first: from the newest year on the one a year before, or, over a gap, the next one there is. */
function yearEnds(facts, unit, { asOf, newest, cut, most }) {
  const printed = new Set();
  for (const concept of REPEATED) for (const f of annualFacts(facts, concept, unit, asOf)) if (f.start && !(cut && f.filed < cut.filed) && gapOf(newest, f.end) > 3 && gapOf(newest, f.end) <= (most - 1) * 366 + 10) printed.add(f.end);
  const rest = [...printed].sort().reverse(), ends = [newest];
  while (ends.length < most) {
    const next = rest.find((e) => follow(ends.at(-1), e)) || rest.find((e) => gapOf(ends.at(-1), e) > 3);
    if (!next) break;
    ends.push(next);
  }
  return ends;
}

/**
 * The pairs of neighbouring fiscal years of a firm, newest first: revenue and operating income of both years out of one annual report.
 * @param {object} companyfacts SEC companyfacts of the CIK (joined with a proven predecessor, as officialStatements read them).
 * @param {object} official Result of officialStatements for the same facts; it gives the newest fiscal year and the currency.
 * @param {{asOf: string, sic?: (string|number), filings?: object[], withdrawn?: object, prints?: object, readings?: object[], splits?: object[], years?: number}} options As
 *   given to officialStatements; years: how many fiscal years at most, STORED_YEARS by default.
 * @returns {{ends: string[], pairs: object[], cut?: object}|null} pairs[i] stands between ends[i] and ends[i + 1]: { newer, older, accn, form, filed, source, revenue, operatingIncome, open };
 *   a line is { newer, older, start, unit, concept }, a missing one has its reason in open. cut names the report from which on the history is one business. null: no fiscal year.
 */
function yearPairs(companyfacts, official, { years: most = STORED_YEARS, ...options }) {
  if (official?.status !== 'ok' || !official.years.length) return null;
  const { asOf, withdrawn, prints = {}, filings = [] } = options, unit = official.currency, lookbackDays = most * 366 + 400;
  const facts = printedIn10K(companyfacts), named = (concept) => annualFacts(facts, concept, unit, asOf), found = historyCut(facts, unit, asOf);
  const ends = yearEnds(facts, unit, { asOf, newest: official.years[0].end, cut: found, most });
  const reports = newestReports(companyfacts, { asOf, withdrawn, lookbackDays }).all.filter((d) => TEN_K.test(d.form) && !(found && d.filed < found.filed)).sort((a, b) => (a.filed < b.filed ? 1 : a.filed > b.filed ? -1 : 0));
  const shows = new Map(reports.map((d) => [d.accn, new Set()]));
  for (const concept of REPEATED) for (const f of named(concept)) if (f.start) shows.get(f.accn)?.add(f.end);
  const prints2 = (accn, end) => [...shows.get(accn)].some((e) => near(e, end));
  const memo = new Map(), read = (accn) => {
    if (!memo.has(accn)) memo.set(accn, prints[accn] ? officialStatements(...onlyFiling(companyfacts, accn, { ...options, filings, prints, lookbackDays }))
      : filedStatements(...onlyFiling(facts, accn, { ...options, filings, prints: {}, lookbackDays })));
    return memo.get(accn);
  };
  const at = (accn, line, end) => read(accn).years?.find((r) => near(r.end, end))?.[line];

  // What the tags of the filings without a page stand for: held against every printed figure of the filings that have one.
  const proofs = new Map(), proofOf = (line) => {
    if (!proofs.has(line)) {
      const agrees = new Set(), refused = new Set(), old = new Set(reports.filter((d) => !prints[d.accn]).flatMap((d) => (read(d.accn).years || []).map((y) => y[line])).filter(has).map((c) => c.concept));
      for (const d of reports) if (prints[d.accn]) for (const y of read(d.accn).years || []) if (has(y[line])) for (const concept of old) for (const f of named(concept)) if (f.accn === d.accn && near(f.end, y.end)) (same(f.val, y[line].value) ? agrees : refused).add(concept);
      for (const concept of refused) agrees.delete(concept);
      proofs.set(line, { agrees, refused, known: [...agrees].flatMap(named) });
    }
    return proofs.get(line);
  };
  const isLine = (line, cell) => {
    const { agrees, refused, known } = proofOf(line);
    if (refused.has(cell.concept)) return false;
    return agrees.has(cell.concept) || (line === 'revenue' && (TOTAL_BY_SUM.has(cell.proof) || named(cell.concept).some((f) => known.some((k) => near(k.end, f.end) && same(k.val, f.val)))));
  };
  const larger = (cell) => OTHER_NAMES.find((c) => named(c).some((f) => f.accn === cell.accn && f.end === cell.end && f.val > cell.value && !same(f.val, cell.value)));

  const lineOf = (line, accn, newer, older) => {
    const a = at(accn, line, newer), b = at(accn, line, older);
    for (const c of [a, b]) {
      if (!has(c)) return { why: c?.reason || 'not-in-the-filing' };
      if (c.unit !== unit) return { why: 'another-unit' };
      if (line === 'revenue' && !(c.value > 0)) return { why: 'revenue-not-positive' };
      // As the reader of the statements has it: as many filings with the amount the other way round as with this sign prove neither (Onto 2021).
      const giving = (v) => new Set(named(c.concept).filter((f) => near(f.end, c.end) && f.val === v).map((f) => f.accn)).size;
      if (c.value !== 0 && giving(-c.value) && giving(-c.value) >= giving(c.value)) return { why: 'sign-differs-between-filings' };
    }
    if (a.concept !== b.concept || (a.label || null) !== (b.label || null)) return { why: 'two-rows-of-one-filing' };
    if (!prints[accn]) for (const c of [a, b]) {
      if (line === 'revenue' && larger(c)) return { why: 'larger-total-in-the-filing:' + larger(c) };
      if (!isLine(line, c)) return { why: 'not-proven-to-be-the-printed-line:' + c.concept };
    }
    return { cell: { newer: a.value, older: b.value, start: b.start, unit, concept: a.concept } };
  };
  const pairs = ends.slice(1).map((older, i) => {
    const newer = ends[i], open = {}, gap = !follow(newer, older), report = gap ? null : reports.find((d) => prints2(d.accn, newer) && prints2(d.accn, older));
    const pair = { newer, older, ...(report && { accn: report.accn, form: report.form, filed: report.filed, source: prints[report.accn] ? 'page' : 'companyfacts' }) };
    for (const line of ['revenue', 'operatingIncome']) {
      const { cell, why } = report ? lineOf(line, report.accn, newer, older) : { why: gap ? 'years-do-not-follow' : 'no-filing-prints-both-years' };
      if (cell) pair[line] = cell; else open[line] = why;
    }
    return { ...pair, ...(Object.keys(open).length && { open }) };
  });
  return { ends, pairs, ...(found && { cut: found }) };
}

module.exports = { yearPairs };
