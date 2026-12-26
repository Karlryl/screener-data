'use strict';
/**
 * lib/sec-foreign-statements.js: revenue and results of one foreign filing (20-F, 40-F, 6-K) from the rows its income statement prints (W17, shadow).
 *
 * Input is one filing of scripts/sec-foreign-sets.js (or of the page loader, same shape). Nothing is converted, estimated or carried over from another
 * filing: a period and the one a year before stand in the same filing, in the same currency and of the same length. A line whose printed row does
 * not prove what it is stays empty with a reason. Rules: docs/w17/sec-ausland.md.
 */
const REVENUE = new Set(['ifrs:Revenue', 'ifrs:RevenueFromContractsWithCustomers', 'ifrs:RevenueFromSaleOfGoods', 'ifrs:RevenueFromRenderingOfServices', 'us-gaap:Revenues', 'us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax', 'us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax', 'us-gaap:SalesRevenueNet']);
const TOTAL = /^(total )?(net )?(operating )?(revenues?|sales|turnover)(,? net)?( and other operating revenues?)?$|^total (net |operating )?revenues?$/i;
const SALES = /\b(revenues?|sales|turnover)\b/i;
const NO_SALES = /cost|expens|marketing|selling|distribution|general|administrat|commission|percent|%|\bper\b|deferred|gains?\b|loss|profit|margin|earnings|tax(es)? on|result/i;
const OTHER_INCOME = /other (operating )?income|and (other )?(income|gains)|, income|investment income/i;
const DEDUCTION = /excise|dut(y|ies)|tax|vat\b|discount|rebate|refund|return|surcharge|allowance|deduct/i;
const PART = /of which|thereof|\bincluding\b|related part/i;
const MINORITY = /non-?\s?controlling|minorit/i;
const has = (v) => v !== null && v !== undefined;
const close = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b), 1);

/** Notes and brackets of a printed name are no part of it: "Revenue (Note 4)", "Revenues (including related parties of ...)". */
const bare = (label) => label.replace(/\s*\([^()]*(\([^()]*\)[^()]*)*\)/g, ' ').replace(/\s+/g, ' ').trim();

/** The figure of a row in one column: null when it is not printed there, 'conflict' when the filing gives two different ones. */
function cell(row, column, unit) {
  const v = [...new Set(row.cells.filter((c) => c[0] === column.end && c[1] === column.months && c[2] === unit).map((c) => c[3]))];
  return !v.length ? null : v.length > 1 ? 'conflict' : v[0];
}

/** The statement that starts with revenue and ends with the profit: the income statement, or a single statement of comprehensive income. */
function incomeStatement(filing) {
  const profit = (s) => s.rows.some((r) => /:(ProfitLoss|NetIncomeLoss|ProfitLossAttributableToOwnersOfParent)$/.test(r.concept) && r.cells.length);
  const of = (kind) => filing.statements.filter((s) => s.kind === kind && profit(s));
  return of('income')[0] || of('comprehensive')[0] || null;
}

/**
 * The currency of the statement: the one that fills the most columns. A second one with fewer columns is a translation for the reader's convenience.
 * @param {object[]} rows Rows of the income statement.
 * @returns {{unit: string, extra: string[]}|null} null when two currencies fill the same number of columns, or none.
 */
function currencyOf(rows) {
  const seen = new Map();
  for (const r of rows) for (const [end, months, unit] of r.cells) (seen.get(unit) || seen.set(unit, new Set()).get(unit)).add(end + '|' + months);
  const list = [...seen].map(([unit, c]) => [unit, c.size]).sort((a, b) => b[1] - a[1]);
  return !list.length || (list[1] && list[1][1] === list[0][1]) ? null : { unit: list[0][0], extra: list.slice(1).map((l) => l[0]) };
}

const yearBefore = (end) => { const y = Number(end.slice(0, 4)) - 1, m = Number(end.slice(5, 7)); return y + end.slice(4, 8) + String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0'); };

/**
 * The printed total of sales for one column.
 * @param {object[]} rows Rows of the income statement in printed order. @param {{end: string, months: number}} column Period. @param {string} unit Currency.
 * @returns {{value: number, label: string, concept: string, row: object}|{value: null, reason: string, label?: string}} The total, or why no row proves one.
 */
function revenueOf(rows, column, unit) {
  const at = (r) => cell(r, column, unit), printed = rows.map((r, i) => ({ r, i, label: bare(r.label), v: at(r) })).filter((x) => has(x.v));
  const sales = printed.filter((x) => (REVENUE.has(x.r.concept) || /^(own|ifrs|us-gaap):\w*(Revenue|Sales|Turnover)/.test(x.r.concept)) && SALES.test(x.label) && !NO_SALES.test(x.label) && !DEDUCTION.test(x.label.replace(/net of .*$/i, '')));
  const known = sales.filter((x) => REVENUE.has(x.r.concept) || TOTAL.test(x.label));
  if (!known.length) return { value: null, reason: 'no-revenue-row' };
  if (sales.some((x) => x.v === 'conflict')) return { value: null, reason: 'two-figures-for-one-row' };
  const pure = known.filter((x) => !OTHER_INCOME.test(x.label));
  if (!pure.length) return { value: null, reason: 'total-includes-other-income', label: known[0].r.label };
  let best = pure.reduce((a, x) => (x.v > a.v ? x : a));
  // Sales before excise duty stand above the sales after it: the net row is the revenue when the duty printed between them is the difference.
  for (const x of pure) if (x.v < best.v && x.i > best.i && printed.some((d) => d.i > best.i && d.i < x.i && DEDUCTION.test(d.r.label) && close(best.v - Math.abs(d.v), x.v))) { best = x; break; }
  if (!(best.v > 0)) return { value: null, reason: 'revenue-zero-or-negative', label: best.r.label };
  const larger = sales.find((x) => x.v > best.v && !OTHER_INCOME.test(x.label) && x.i > best.i);
  if (larger) return { value: null, reason: 'larger-revenue-row-on-the-statement', label: larger.r.label };
  // Parts stand above their total. A further sales row below the largest one, before any other line, is not in it unless the rows below add up to it.
  const below = [];
  for (const x of printed.filter((p) => p.i > best.i)) { if (!SALES.test(x.label) || NO_SALES.test(x.label) || DEDUCTION.test(x.label)) break; if (x.v && !PART.test(x.r.label) && x.r.concept !== best.r.concept) below.push(x); }
  if (below.length && !close(below.reduce((a, x) => a + x.v, 0), best.v)) return { value: null, reason: 'further-revenue-beside-the-total', label: below[0].r.label };
  return { value: best.v, label: best.r.label, concept: best.r.concept, row: best.r };
}

/** Profit of the owners of the parent; the profit of all only where the statement prints no share of minorities. */
function netIncomeOf(rows, column, unit) {
  const find = (names) => rows.find((r) => names.includes(r.concept) && has(cell(r, column, unit)));
  const own = find(['ifrs:ProfitLossAttributableToOwnersOfParent', 'us-gaap:NetIncomeLoss']);
  const all = find(['ifrs:ProfitLoss', 'us-gaap:ProfitLoss']);
  const minority = rows.filter((r) => /:(ProfitLossAttributableToNoncontrollingInterests|NetIncomeLossAttributableTo\w*NoncontrollingInterests?|MinorityInterest\w*)$/.test(r.concept) || (MINORITY.test(r.label) && !/comprehensive/i.test(r.label + r.concept))).map((r) => cell(r, column, unit)).filter((v) => has(v) && v !== 0);
  const hit = own || all;
  if (!hit) return { value: null, reason: 'no-net-income-row' };
  const v = cell(hit, column, unit);
  if (v === 'conflict') return { value: null, reason: 'two-figures-for-one-row' };
  if (/continuing|before/i.test(hit.label) && !/discontinued/i.test(hit.label)) return { value: null, reason: 'label-names-another-line', label: hit.label };
  if (!own && minority.length) return { value: null, reason: 'profit-before-minorities', label: hit.label };
  return { value: v, label: hit.label, concept: hit.concept };
}

/** Operating income and gross profit: one concept each, and a printed name that says so. */
function namedOf(rows, column, unit, concepts, is, not) {
  const hit = rows.find((r) => concepts.includes(r.concept) && has(cell(r, column, unit)));
  if (!hit) return { value: null, reason: 'not-on-statement' };
  const v = cell(hit, column, unit), label = bare(hit.label);
  if (v === 'conflict') return { value: null, reason: 'two-figures-for-one-row' };
  return is.test(label) && !not.test(label) ? { value: v, label: hit.label, concept: hit.concept } : { value: null, reason: 'label-names-another-line', label: hit.label };
}

/** All four lines of one column. */
function linesOf(rows, column, unit) {
  return {
    revenue: revenueOf(rows, column, unit),
    netIncome: netIncomeOf(rows, column, unit),
    operatingIncome: namedOf(rows, column, unit, ['ifrs:ProfitLossFromOperatingActivities', 'us-gaap:OperatingIncomeLoss'], /operating|from operations|from operation\b/i, /before|pre-?tax|non-?operating|financ|associat|equity/i),
    grossProfit: namedOf(rows, column, unit, ['ifrs:GrossProfit', 'us-gaap:GrossProfit'], /gross\W+(profit|margin|income|loss|result|earnings|\(loss)/i, /before|adjusted/i),
  };
}

/**
 * What one filing proves.
 * @param {object} filing One filing: form, filed, statements. @param {string} accn Its accession number.
 * @returns {{accn: string, form: string, filed: string, currency: string, convenience: string[], periods: object[]}|{accn: string, form: string, filed: string, reason: string}}
 *   periods: every printed column of 3, 6, 9 or 12 months, newest first and the shortest first within a day, each with end, months and four lines.
 */
function readForeignFiling(filing, accn) {
  const head = { accn, form: filing.form, filed: filing.filed }, s = incomeStatement(filing);
  if (!s) return { ...head, reason: 'no-income-statement-in-the-structured-data' };
  const currency = currencyOf(s.rows);
  if (!currency) return { ...head, reason: 'several-currencies' };
  const columns = new Map();
  for (const r of s.rows) for (const [end, months, unit] of r.cells) if (unit === currency.unit && [3, 6, 9, 12].includes(months)) columns.set(end + '|' + months, { end, months });
  const periods = [...columns.values()].map((c) => ({ ...c, ...linesOf(s.rows, c, currency.unit) })).filter((p) => has(p.revenue.value) || has(p.netIncome.value))
    .sort((a, b) => (a.end < b.end ? 1 : a.end > b.end ? -1 : a.months - b.months));
  if (!periods.length) return { ...head, reason: 'no-figures-of-a-whole-period' };
  for (const p of periods) for (const k of ['revenue', 'netIncome', 'operatingIncome', 'grossProfit']) delete p[k].row;
  return { ...head, currency: currency.unit, convenience: currency.extra, periods };
}

/**
 * The newest period of a filing beside the same period a year before, both from this filing.
 * @param {object} report Result of readForeignFiling.
 * @returns {{now: object, before: object}|{reason: string, detail?: string}} Two periods, or why there is no comparison.
 */
function comparisonOf(report) {
  if (report.reason) return { reason: report.reason };
  const newest = report.periods[0].end, now = report.periods.find((p) => p.end === newest && has(p.revenue.value)) || report.periods[0];
  if (!has(now.revenue.value)) return { reason: 'no-revenue-in-the-newest-period', detail: now.revenue.reason };
  const before = report.periods.find((p) => p.months === now.months && p.end === yearBefore(now.end));
  if (!before || !has(before.revenue.value)) return { reason: 'no-revenue-a-year-before', detail: before ? before.revenue.reason : 'not-in-this-filing' };
  if (before.revenue.concept !== now.revenue.concept || before.revenue.label !== now.revenue.label) return { reason: 'revenue-row-changed-within-the-filing' };
  return { now, before };
}

module.exports = { readForeignFiling, comparisonOf, revenueOf, currencyOf, yearBefore };
