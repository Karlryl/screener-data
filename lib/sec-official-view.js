'use strict';
/**
 * lib/sec-official-view.js: the list behind findash's view "only companies whose figures come from official reports" (W17 step 2d).
 *
 * One row per US listing of v1/sec/quarters/ whose newest quarter has revenue and net income from a filing and whose quarter a year before has
 * revenue from a filing. Every other listing stands in `without` with its reason, none is dropped silently. The figures are the cells of
 * v1/sec/quarters/, unchanged (a year before from `comparison` where the quarter itself is empty); calculated are only the growth of revenue and, from the block of the twelve months, three margins. No vendor figure, no score, no rank. Rules: docs/w17/amtliche-ansicht.md.
 */
const { yearBefore, failedBelow } = require('./sec-quarter-series.js');
const SCHEMA = 'sec-official-view/v1', DAY = 86400000;
/** Quarters of 13 and of 14 weeks are not compared; months of 28 to 31 days are. */
const MOST_DAYS_APART = 3;
/** A firm whose newest quarter ended longer ago is late with its reports: 91 days to the next quarter, 90 more for an annual report, and a grace period. */
const OLD_DAYS = 200;
const isName = (s) => typeof s === 'string' && s.trim() !== '' && s.length <= 200 && !/[<>\u0000-\u001f]/.test(s);
const has = (c) => !!c && Number.isFinite(c.value);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY), length = (q) => days(q.start, q.end) + 1;

/**
 * How far rounding can move the revenue of a quarter: the uncertainty of a calculated one, else half the unit its filing prints, read off all amounts of
 * the two quarters from that filing (Aurora prints 3 and 1 million: the growth lies between 67 and 600 percent).
 */
function roundingOf(quarter, other = {}) {
  const c = quarter.revenue;
  if (c.uncertainty !== undefined) return c.uncertainty;
  const amounts = [...Object.values(quarter), ...Object.values(other)].filter((x) => has(x) && x.accn === c.accn && x.uncertainty === undefined).map((x) => x.value);
  let unit = 1;
  while (unit < 1e6 && amounts.every((v) => v % (unit * 10) === 0)) unit *= 10;
  return unit / 2;
}

/**
 * Growth of revenue against the same quarter a year before, in percent with one decimal, as reported: purchases and sales of businesses are in it.
 * @param {object} now Newest quarter. @param {object} before The quarter a year before; both with a revenue.
 * @returns {{value: number, unit: string}|{value: null, reason: string}} Empty where one quarter is a week longer or rounding moves the result by a point or more.
 */
function growthOf(now, before) {
  if (Math.abs(length(now) - length(before)) > MOST_DAYS_APART) return { value: null, reason: 'quarters-of-different-length' };
  const a = now.revenue, b = before.revenue, rate = (x, y) => 100 * (x / y - 1), offA = roundingOf(now, before), offB = roundingOf(before, now);
  if (b.value <= offB || rate(a.value + offA, b.value - offB) - rate(a.value, b.value) >= 1) return { value: null, reason: 'rounding-uncertainty-too-large' };
  return { value: Math.round(rate(a.value, b.value) * 10) / 10, unit: 'percent' };
}

/** Share of a line in the revenue of the same twelve months, in percent with one decimal; empty with the reason of the line that is missing, or where rounding moves it by a point. */
function marginOf(line, revenue) {
  if (!has(line)) return { value: null, reason: line.reason };
  if (!has(revenue)) return { value: null, reason: revenue.reason };
  const off = 100 * (line.uncertainty + revenue.uncertainty * Math.abs(line.value / revenue.value)) / revenue.value;
  return off >= 1 ? { value: null, reason: 'rounding-uncertainty-too-large' } : { value: Math.round(1000 * line.value / revenue.value) / 10, unit: 'percent' };
}

/**
 * The twelve months of a firm with the three margins. @param {object} t Block `twelveMonths` of a firm file. @returns {object} The block unchanged and `margins` behind it.
 */
function withMargins(t) {
  return { ...t, margins: { gross: marginOf(t.grossProfit, t.revenue), operating: marginOf(t.operatingIncome, t.revenue), net: t.netIncomeHoldsSoldBusiness.twelveMonths && has(t.netIncome) ? { value: null, reason: 'net-income-holds-a-sold-business' } : marginOf(t.netIncome, t.revenue) } };
}

/**
 * Whether a firm stands in the view.
 * @param {object} firm Parsed file of v1/sec/quarters/. @param {string} asOf Data day.
 * @returns {{row: object}|{reason: string, detail?: string}} Its row without ticker, name and file, or why not; detail is the reason of the empty cell.
 */
function rowOf(firm, asOf) {
  const now = firm.quarters[0], ago = yearBefore(firm.quarters);
  // Where two filings give that quarter differently, the newest report's own comparison column counts (firm.comparison).
  const before = ago && !has(ago.revenue) && firm.comparison ? firm.comparison : ago;
  if (days(now.end, asOf) > OLD_DAYS) return { reason: 'report-too-old' };
  if (!has(now.revenue)) return { reason: 'no-revenue-in-the-newest-quarter', detail: now.revenue.reason };
  if (!has(now.netIncome)) return { reason: 'no-net-income-in-the-newest-quarter', detail: now.netIncome.reason };
  if (!before) return { reason: 'no-quarter-a-year-before' };
  if (!has(before.revenue)) return { reason: 'no-revenue-a-year-before', detail: before.revenue.reason };
  return { row: { cik: firm.cik, currency: firm.currency, start: now.start, end: now.end, startYearBefore: before.start, endYearBefore: before.end, newestFiled: firm.newestFiled, newestUrl: firm.newestUrl,
    revenue: now.revenue, revenueYearBefore: before.revenue, revenueGrowth: growthOf(now, before), netIncome: now.netIncome, operatingIncome: now.operatingIncome, grossProfit: now.grossProfit, ...(firm.twelveMonths && { twelveMonths: withMargins(firm.twelveMonths) }) } };
}

/**
 * The view of a folder of quarters.
 * @param {Map<string, string>} files File name -> text of v1/sec/quarters/, already checked (folderErrors). @param {Object<string, string>} names CIK -> name of the firm in SEC's list.
 * @returns {object} The published object; rows by name, without by ticker.
 */
function buildView(files, names) {
  const index = JSON.parse(files.get('index.json')), rows = [], without = index.without.map((w) => ({ ...w })), order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  for (const { ticker, file } of index.rows) {
    const firm = JSON.parse(files.get(file)), r = rowOf(firm, index.asOf), name = names[firm.cik];
    if (r.row && isName(name)) rows.push({ ticker, name, file, ...r.row }); else without.push({ ticker, ...(r.row ? { reason: 'no-name-in-the-sec-list' } : r) });
  }
  rows.sort((a, b) => order(a.name.toLowerCase(), b.name.toLowerCase()) || order(a.ticker, b.ticker));
  without.sort((a, b) => order(a.ticker, b.ticker));
  const count = {};
  for (const { reason } of without) count[reason] = (count[reason] || 0) + 1;
  return { schema: SCHEMA, asOf: index.asOf, generatedAt: index.generatedAt, indexedThrough: index.indexedThrough,
    counts: { listings: rows.length + without.length, rows: rows.length, firms: new Set(rows.map((r) => r.cik)).size, withGrowth: rows.filter((r) => has(r.revenueGrowth)).length, without: count }, rows, without };
}

/**
 * Checks the view before it is published: it must be exactly what the folder beside it gives.
 * @param {string} text The file. @param {Map<string, string>} files The checked folder.
 * @returns {string[]} Errors, empty when it may be published.
 */
function viewErrors(text, files) {
  let view;
  try { view = JSON.parse(text); } catch { return ['no JSON']; }
  if (view?.schema !== SCHEMA || !Array.isArray(view.rows)) return ['schema'];
  const out = [], names = Object.fromEntries(view.rows.map((r) => [r?.cik, r?.name]));
  for (const r of view.rows) if (!isName(r?.name)) out.push(r?.ticker + ': name');
  const unnamed = new Set((view.without || []).filter((w) => w.reason === 'no-name-in-the-sec-list').map((w) => w.ticker));
  if (!out.length && JSON.stringify(buildView(files, names)) !== JSON.stringify(view)) out.push('the view is not what the quarters give');
  if (unnamed.size > 0.01 * view.rows.length) out.push(unnamed.size + ' firms without a name');
  const failed = failedBelow(view.without || [], view.rows.length, 0.5 * (view.rows.length + (view.without || []).length));
  if (failed) out.push(failed + ' listings did not pass their own check');
  if (view.rows.length < 0.5 * (view.rows.length + (view.without || []).length)) out.push('only ' + view.rows.length + ' listings in the view');
  return out;
}

module.exports = { buildView, viewErrors, rowOf, growthOf, withMargins, SCHEMA };
