'use strict';
/**
 * lib/sec-foreign-view.js: the list of board firms that file 20-F, 40-F or 6-K with the SEC, with the figures of their newest report (W17, shadow).
 *
 * One row per listing whose newest structured report prints revenue and the revenue a year before; every other listing stands in `without` with its reason.
 * Many firms file interim reports as plain documents that nothing here reads: `laterReport` and `laterFilingsNotRead` of a row say so.
 * Each figure is one printed amount in the currency of the report. A row says how many months it covers: the growth of a half-year is never that of a
 * quarter. The only calculated numbers are the growth and, where a filer prints no total, a sum that its gross profit proves. Rules: docs/w17/sec-ausland.md.
 */
const { readForeignFiling, comparisonOf, monthOf } = require('./sec-foreign-statements.js');

const SCHEMA = 'sec-foreign-view/v1', DAY = 86400000;
/** The age at which lib/sec-official-view.js leaves a US firm out. Here it is only counted: a firm that reports once a year passes it every year. */
const OLD_DAYS = 200;
const FITS = { revenue: /Revenue|Sales|Turnover/, netIncome: /ProfitLoss|NetIncomeLoss|OwnersOfParent$/, operatingIncome: /(ProfitLossFromOperatingActivities|OperatingIncomeLoss)$/, grossProfit: /GrossProfit$/ };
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

const monthNo = (month) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));
/** A 6-K for a later quarter end, filed at least ten days after it: by its dates an interim report. Many filers give the day of filing instead; those stay unknown. */
function looksLikeReport([form, filed, period], end) {
  const month = monthOf(period), last = Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0), later = monthNo(month) - monthNo(monthOf(end));
  return form.startsWith('6-K') && later > 0 && later % 3 === 0 && Math.abs(Date.parse(period) - last) <= 7 * DAY && Date.parse(filed) - Date.parse(period) >= 10 * DAY;
}

/**
 * The row of one firm, or why it has none. The newest period wins, at the same end the shorter one, then the newest filing.
 * @param {string} cik Ten digits. @param {Object<string, object>} filings accn -> filing as scripts/sec-foreign-sets.js and scripts/sec-foreign-fetch.js give it.
 * @param {string} asOf Data day; later filings do not count. @param {Array<[string, string, string, string, number]>} index The firm's filings in SEC's index: form, filed, period, accn, structured or not.
 * @returns {{row: object}|{reason: string, detail?: string}} The row without ticker and name.
 */
function rowOf(cik, filings, asOf, index) {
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
  const { now, before, report } = best, unit = report.currency, later = index.filter((f) => f[1] <= asOf && f[1] >= report.filed && f[3] !== report.accn && monthOf(f[2]) > now.end.slice(0, 7));
  const us = later.find((f) => /^10-[QK]/.test(f[0]));
  if (us) return { reason: 'newer-report-on-a-us-form', detail: us[0] + ':' + us[2] };
  const missing = later.find((f) => f[4] && !filings[f[3]]);
  if (missing) return { reason: 'newer-structured-filing-not-loaded', detail: missing[0] + ':' + missing[2] };
  const open = later.filter((f) => !(filings[f[3]]?.statements.length)), report6 = open.filter((f) => looksLikeReport(f, now.end)).sort((a, b) => order(b[2], a[2]) || order(a[1], b[1]))[0];
  const cell = (c) => (has(c) ? { value: c.value, unit, label: c.label, concept: c.concept, accn: report.accn, ...(c.derivation ? { derivation: c.derivation } : {}), ...(c.note ? { note: c.note } : {}) } : { value: null, reason: c.reason });
  const amounts = [now, before].flatMap((p) => ['revenue', ...LINES].map((k) => p[k].value)).filter((v) => Number.isFinite(v));
  return { row: { cik, currency: unit, end: now.day || now.end, endYearBefore: before.day || before.end, endIsMonthEnd: !now.day, months: now.months, form: report.form, filed: report.filed, url: url(cik, report.accn),
    laterReport: report6 ? { form: report6[0], filed: report6[1], period: report6[2], accn: report6[3], url: url(cik, report6[3]) } : null, laterFilingsNotRead: open.length,
    revenue: cell(now.revenue), revenueYearBefore: cell(before.revenue), revenueGrowth: growthOf(now.revenue.value, before.revenue.value, amounts), ...Object.fromEntries(LINES.map((k) => [k, cell(now[k])])) } };
}

const tally = (list) => list.reduce((o, k) => { o[k] = (o[k] || 0) + 1; return o; }, {});

/**
 * The whole list.
 * @param {{listings: Array<{ticker: string, name: string, cik: string, index: Array}>, filings: Object<string, Object<string, object>>, asOf: string, generatedAt: string}} input
 *   Listings of the boards that file these forms, cik -> accn -> filing, data day and time of writing. Two listings of one firm are two rows.
 * @returns {object} The published object: rows by name, without by ticker.
 */
function buildView({ listings, filings, asOf, generatedAt }) {
  const rows = [], without = [], done = new Map();
  for (const { ticker, name, cik, index } of listings) {
    const r = done.get(cik) || done.set(cik, rowOf(cik, filings[cik], asOf, index)).get(cik);
    if (r.row) rows.push({ ticker, name, ...r.row }); else without.push({ ticker, ...r });
  }
  rows.sort((a, b) => order(a.name.toLowerCase(), b.name.toLowerCase()) || order(a.ticker, b.ticker));
  without.sort((a, b) => order(a.ticker, b.ticker));
  const old = rows.filter((r) => (Date.parse(asOf) - Date.parse(r.end)) / DAY > OLD_DAYS);
  return { schema: SCHEMA, asOf, generatedAt, attribution: 'U.S. Securities and Exchange Commission, EDGAR', allowedHosts: ['www.sec.gov'],
    counts: { listings: listings.length, rows: rows.length, firms: new Set(rows.map((r) => r.cik)).size, byMonths: tally(rows.map((r) => r.months)), byCurrency: tally(rows.map((r) => r.currency)),
      withGrowth: rows.filter((r) => has(r.revenueGrowth)).length, ...Object.fromEntries(LINES.map((k) => [k, rows.filter((r) => has(r[k])).length])), summedRevenue: rows.filter((r) => r.revenue.derivation).length,
      laterReportNotRead: rows.filter((r) => r.laterReport).length, laterFilingsNotRead: rows.filter((r) => r.laterFilingsNotRead).length,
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
      if (c.unit !== r.currency || !names.every((n) => statements.some((s) => s.rows.some((row) => row.label === n && at(row) && c.concept.split(' + ').includes(row.concept))))) out.push(r.ticker + ': ' + key + ' does not stand in ' + c.accn);
      const line = key === 'revenueYearBefore' ? 'revenue' : key;
      if (!c.concept.split(' + ').every((x) => FITS[line].test(x)) || (line === 'netIncome' && /OperatingActivities|BeforeTax/.test(c.concept))) out.push(r.ticker + ': ' + key + ' is another line');
    }
  }
  if (listings.length >= 20 && view.rows.length < listings.length / 2) out.push('only ' + view.rows.length + ' of ' + listings.length + ' listings have a row');
  if (!out.length && JSON.stringify(buildView({ listings, filings, asOf: view.asOf, generatedAt: view.generatedAt })) !== JSON.stringify(view)) out.push('the list is not what the filings give');
  return out;
}

module.exports = { buildView, viewErrors, rowOf, growthOf, SCHEMA };
