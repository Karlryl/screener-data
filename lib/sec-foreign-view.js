'use strict';
/**
 * lib/sec-foreign-view.js: the list of board firms that file 20-F, 40-F or 6-K with the SEC, with the figures of their newest report (W17, shadow).
 *
 * One row per listing whose newest readable report prints revenue and the revenue a year before; every other listing stands in `without` with its reason.
 * Each figure is one printed amount in the currency of the report. A row says how many months it covers: the growth of a half-year is never that of a
 * quarter. The only calculated numbers are the growth and, where a filer prints no total, a sum that its gross profit proves. Rules: docs/w17/sec-ausland.md.
 */
const { readForeignFiling, comparisonOf, monthOf } = require('./sec-foreign-statements.js');

const SCHEMA = 'sec-foreign-view/v1', DAY = 86400000;
/** The age at which lib/sec-official-view.js leaves a US firm out. Here it is only counted: a firm that reports once a year passes it every year. */
const OLD_DAYS = 200;
const LINES = ['netIncome', 'operatingIncome', 'grossProfit'];
const NO_REPORT = new Set(['only-the-cover-is-structured', 'no-income-statement-in-the-structured-data']);
const has = (c) => !!c && Number.isFinite(c.value);
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const url = (cik, accn) => 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/' + accn + '-index.htm';

/**
 * Growth in percent with one decimal; empty where the unit of the print can move it by a point or more.
 * @param {number} now Revenue of the period. @param {number} before Revenue a year before.
 * @param {number[]} amounts All amounts of the report; their common power of ten is the unit of the print.
 * @returns {{value: number, unit: string}|{value: null, reason: string}} The growth, or why there is none.
 */
function growthOf(now, before, amounts) {
  let unit = 1;
  while (unit < 1e6 && amounts.every((v) => v % (unit * 10) === 0)) unit *= 10;
  const rate = (a, b) => 100 * (a / b - 1), off = unit / 2;
  if (before <= off || rate(now + off, before - off) - rate(now, before) >= 1) return { value: null, reason: 'rounding-uncertainty-too-large' };
  return { value: Math.round(rate(now, before) * 10) / 10, unit: 'percent' };
}

/**
 * The row of one firm, or why it has none. The newest period wins, at the same end the shorter one, then the newest filing.
 * @param {string} cik Ten digits. @param {Object<string, object>} filings accn -> filing as scripts/sec-foreign-sets.js and scripts/sec-foreign-fetch.js give it.
 * @param {string} asOf Data day; later filings do not count.
 * @returns {{row: object}|{reason: string, detail?: string}} The row without ticker and name.
 */
function rowOf(cik, filings, asOf) {
  const reports = Object.entries(filings || {}).filter(([, f]) => f.filed <= asOf).sort((a, b) => order(b[1].filed, a[1].filed) || order(b[0], a[0])).map(([accn, f]) => readForeignFiling(f, accn));
  if (!reports.length) return { reason: 'no-structured-report' };
  let best = null;
  for (const report of reports) {
    const c = comparisonOf(report);
    if (c.now && (!best || c.now.end > best.now.end || (c.now.end === best.now.end && c.now.months < best.now.months))) best = { ...c, report };
  }
  // A 6-K without a statement is news, not a report; an annual report always is one.
  const unread = (r) => r.reason && r.period && best && monthOf(r.period) > best.now.end.slice(0, 7) && (!r.form.startsWith('6-K') || !NO_REPORT.has(r.reason));
  const newer = reports.find((r) => (r.periods ? !best || r.periods[0].end > best.now.end : unread(r)));
  // An older report never stands in for a newer one that could not be read: its figures are known to be superseded.
  if (newer) { const why = comparisonOf(newer); return best ? { reason: 'newer-report-not-proven', detail: why.reason + (why.detail ? ':' + why.detail : '') } : why; }
  if (!best) return { reason: reports[0].reason };
  const { now, before, report } = best, unit = report.currency;
  const cell = (c) => (has(c) ? { value: c.value, unit, label: c.label, accn: report.accn, ...(c.derivation ? { derivation: c.derivation } : {}) } : { value: null, reason: c.reason });
  const amounts = [now, before].flatMap((p) => ['revenue', ...LINES].map((k) => p[k].value)).filter((v) => Number.isFinite(v));
  return { row: { cik, currency: unit, end: now.day || now.end, endYearBefore: before.day || before.end, endIsMonthEnd: !now.day, months: now.months, form: report.form, filed: report.filed, url: url(cik, report.accn),
    revenue: cell(now.revenue), revenueYearBefore: cell(before.revenue), revenueGrowth: growthOf(now.revenue.value, before.revenue.value, amounts), ...Object.fromEntries(LINES.map((k) => [k, cell(now[k])])) } };
}

const tally = (list) => list.reduce((o, k) => { o[k] = (o[k] || 0) + 1; return o; }, {});

/**
 * The whole list.
 * @param {{listings: Array<{ticker: string, name: string, cik: string}>, filings: Object<string, Object<string, object>>, asOf: string, generatedAt: string}} input
 *   Listings of the boards that file these forms, cik -> accn -> filing, data day and time of writing. Two listings of one firm are two rows.
 * @returns {object} The published object: rows by name, without by ticker.
 */
function buildView({ listings, filings, asOf, generatedAt }) {
  const rows = [], without = [], done = new Map();
  for (const { ticker, name, cik } of listings) {
    const r = done.get(cik) || done.set(cik, rowOf(cik, filings[cik], asOf)).get(cik);
    if (r.row) rows.push({ ticker, name, ...r.row }); else without.push({ ticker, ...r });
  }
  rows.sort((a, b) => order(a.name.toLowerCase(), b.name.toLowerCase()) || order(a.ticker, b.ticker));
  without.sort((a, b) => order(a.ticker, b.ticker));
  const old = rows.filter((r) => (Date.parse(asOf) - Date.parse(r.end)) / DAY > OLD_DAYS);
  return { schema: SCHEMA, asOf, generatedAt, attribution: 'U.S. Securities and Exchange Commission, EDGAR', allowedHosts: ['www.sec.gov'],
    counts: { listings: listings.length, rows: rows.length, firms: new Set(rows.map((r) => r.cik)).size, byMonths: tally(rows.map((r) => r.months)), byCurrency: tally(rows.map((r) => r.currency)),
      withGrowth: rows.filter((r) => has(r.revenueGrowth)).length, ...Object.fromEntries(LINES.map((k) => [k, rows.filter((r) => has(r[k])).length])), summedRevenue: rows.filter((r) => r.revenue.derivation).length,
      ['olderThan' + OLD_DAYS + 'Days']: old.length, without: tally(without.map((w) => w.reason)) }, rows, without };
}

/**
 * Checks a list before anything reads it: it must be exactly what the inputs give, and every amount must stand in its filing.
 * @param {string} text The file. @param {{listings: object[], filings: object}} input The same inputs as buildView.
 * @returns {string[]} Errors, empty when the file may be used.
 */
function viewErrors(text, { listings, filings }) {
  let view;
  try { view = JSON.parse(text); } catch { return ['no JSON']; }
  if (view?.schema !== SCHEMA || !Array.isArray(view.rows) || !Array.isArray(view.without)) return ['schema'];
  const out = [], seen = new Set();
  for (const r of [...view.rows, ...view.without]) { if (seen.has(r.ticker)) out.push(r.ticker + ': twice'); seen.add(r.ticker); }
  for (const r of view.rows) {
    if (![3, 6, 9, 12].includes(r.months)) out.push(r.ticker + ': length');
    // Independent of the reader: the amount, its currency, period and name stand in one row of the filing the cell names.
    for (const [key, end] of [['revenue', r.end], ['revenueYearBefore', r.endYearBefore], ...LINES.map((k) => [k, r.end])]) {
      const c = r[key];
      if (!has(c)) { if (!c?.reason || key.startsWith('revenue')) out.push(r.ticker + ': ' + key + ' empty'); continue; }
      const at = (row) => row.cells.some((x) => x[0].slice(0, 7) === monthOf(end) && x[1] === r.months && x[2] === r.currency && (c.derivation || x[3] === c.value));
      const names = c.derivation ? c.label.split(' + ') : [c.label], statements = filings[r.cik]?.[c.accn]?.statements || [];
      if (c.unit !== r.currency || !names.every((n) => statements.some((s) => s.rows.some((row) => row.label === n && at(row))))) out.push(r.ticker + ': ' + key + ' does not stand in ' + c.accn);
    }
  }
  if (listings.length >= 20 && view.rows.length < listings.length / 2) out.push('only ' + view.rows.length + ' of ' + listings.length + ' listings have a row');
  if (!out.length && JSON.stringify(buildView({ listings, filings, asOf: view.asOf, generatedAt: view.generatedAt })) !== JSON.stringify(view)) out.push('the list is not what the filings give');
  return out;
}

module.exports = { buildView, viewErrors, rowOf, growthOf, SCHEMA };
