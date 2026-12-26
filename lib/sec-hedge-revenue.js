'use strict';
/**
 * lib/sec-hedge-revenue.js: revenue of oil and gas producers before price hedges (W17 step s4d, SHADOW).
 *
 * Some producers print the result of their price hedges inside revenue, others below operating income. Oil price moves then turn into
 * revenue growth of the first group only (California Resources, third quarter of 2026: reported -51 %, before hedges +25 %). The method
 * verdict of 2026-12-24, point 1: for producers, growth compares revenue without the whole separately printed hedging row, realised and
 * unrealised, in both periods. Profit, cash flow and every margin stay as reported.
 *
 * The row counts only when it is proven where it stands: the printed rows add up to exactly the revenue taken, with or without it. SEC's
 * data sets leave out rows a filer tags by product (EOG and Antero print their hedges that way), so this reads the page of the statement.
 * A row that was merely not found is unknown, and unknown stays empty with a reason.
 */
const { keyOf } = require('./sec-printed-lines.js');

/** Industry code of crude petroleum and natural gas producers. Traders, lenders and refiners live from such results; they are left alone. */
const PRODUCER = '1311';
/**
 * Is this a firm whose growth is measured before price hedges?
 * @param {string|number|null} sic Industry code of SEC.
 * @returns {boolean} true for oil and gas producers.
 */
const isProducer = (sic) => String(sic ?? '') === PRODUCER;

const HEDGE = /derivativ|hedg|commodity (contract|price|risk)|mark-to-market|risk management/i;
/** Sales and hedges in one row: how much of it is the hedge is not printed. */
const MERGED = /\b(sales|revenues?)\b.*\b(includ\w+|net of|after|with)\b.*(derivativ|hedg)|\b(includ\w+|net of|after)\b[^,]*(derivativ|hedg)/i;
const REVENUE = /revenue|sales/i, NOT_SALES = /cost|expense/i;
/** Revenue from contracts with customers cannot hold a hedge: the accounting standard keeps the two apart. */
const CONTRACTS = /^us-gaap:RevenueFromContractWithCustomer/;

/** The rows of a page that can be parts of revenue, for one column: plain rows from the head of the statement, and rows below a heading (by its axis). */
function candidates(page, at) {
  const v = (r) => r.values[at] ?? null, plain = page.rows.filter((r) => !r.member && v(r) !== null).map((r) => ({ label: r.label, value: v(r) * page.unit, concept: r.concept }));
  const byAxis = new Map(), isRevenue = (r) => REVENUE.test(r.concept) && !NOT_SALES.test(r.concept);
  for (const r of page.rows) if (r.member && v(r) !== null && (isRevenue(r) || HEDGE.test(r.part))) byAxis.set(r.axis, [...(byAxis.get(r.axis) || []), { label: r.part, value: v(r) * page.unit, concept: r.concept }]);
  // A hedging row may carry a name of its own (Kimbell, year 2024) or belong to other income: both readings are tried, the sum decides.
  return { plain, headed: [...byAxis.values()].flatMap((rows) => [rows, ...(rows.every(isRevenue) ? [] : [rows.filter(isRevenue)])]) };
}

const sum = (rows) => rows.reduce((a, r) => a + r.value, 0);

/**
 * The hedging result inside the revenue of one printed column.
 * @param {object} page Page of readPage() (lib/sec-statement-page.js).
 * @param {string} key Column as keyOf() names it.
 * @param {number} revenue Revenue taken for this column, in dollars.
 * @returns {{hedging: number, rows: Array<{label: string, value: number}>, proof: string}|{reason: string}} hedging is 0 when it is proven that none is in it.
 */
function hedgingInside(page, key, revenue) {
  const at = page.columns.indexOf(key);
  if (at < 0) return { reason: 'period-not-on-the-page' };
  const { plain, headed } = candidates(page, at), fits = (rows) => Math.abs(sum(rows) - revenue) <= (rows.length + 1) * 0.5 * page.unit + 1e-9 * Math.abs(revenue);
  // The total is the last row with this amount as long as nothing but rows that cancel out stands between (one product and a hedge of zero).
  const first = plain.findIndex((r) => fits([r])), total = plain.findLastIndex((r, i) => i >= first && first >= 0 && fits([r]) && Math.abs(sum(plain.slice(first + 1, i))) <= (i - first) * page.unit);
  const head = total < 0 ? plain : plain.slice(0, total);
  const found = [];
  // Every run of plain rows at the head, alone or with the rows of one axis; the total itself proves nothing.
  // Without a printed total a run has to begin with the first row: further down, costs and operating income add up to revenue as well.
  for (const extra of [[], ...headed]) for (let from = 0; from <= (total < 0 ? 0 : head.length); from++) for (let to = head.length; to >= from; to--) {
    const rows = [...extra, ...head.slice(from, to)];
    if (rows.length > 1 && fits(rows)) found.push(rows);
  }
  if (found.length) {
    const hedges = found.map((rows) => rows.filter((r) => HEDGE.test(r.label) && r.value !== 0));
    if (hedges.some((h) => h.some((r) => MERGED.test(r.label)))) return { reason: 'sales-and-hedges-in-one-row' };
    if (new Set(hedges.map(sum)).size > 1) return { reason: 'two-breakdowns-disagree' };
    return { hedging: sum(hedges[0]), rows: hedges[0].map(({ label, value }) => ({ label, value })), proof: 'printed-rows-add-up' };
  }
  if (total < 0) return { reason: 'revenue-not-on-the-page' };
  if (MERGED.test(plain[total].label)) return { reason: 'sales-and-hedges-in-one-row' };
  if (CONTRACTS.test(plain[total].concept)) return { hedging: 0, rows: [], proof: 'revenue-from-contracts-only' };
  return { reason: 'revenue-rows-do-not-add-up' };
}

/**
 * One revenue cell without its hedging result.
 * @param {object} cell Revenue cell of the statement store.
 * @param {function(string): object[]} pagesOf Income statement pages by filing number.
 * @returns {object} The same cell with the smaller or larger amount and `hedging`, or { value: null, reason }.
 */
function beforeHedging(cell, pagesOf) {
  const none = (reason) => ({ value: null, reason });
  if (!Number.isFinite(cell?.value)) return none(cell?.reason || 'no-revenue');
  const parts = cell.parts || [{ start: cell.start, end: cell.end, accn: cell.accn, val: cell.value }], rows = [];
  let hedging = 0;
  for (const [i, part] of parts.entries()) {
    const pages = pagesOf(part.accn);
    if (!pages.length) return none('hedging:statement-page-not-read');
    const answers = pages.map((page) => (page.currency === cell.unit ? hedgingInside(page, keyOf(part), part.val) : { reason: 'page-in-another-currency' })), proven = answers.filter((a) => a.proof);
    if (!proven.length) return none('hedging:' + (answers.find((a) => a.reason !== 'period-not-on-the-page') || answers[0]).reason);
    if (new Set(proven.map((a) => a.hedging)).size > 1) return none('hedging:two-pages-disagree');
    hedging += (i ? -1 : 1) * proven[0].hedging;
    rows.push(...proven[0].rows.map((r) => ({ ...r, accn: part.accn, end: part.end, ...(i && { subtracted: true }) })));
  }
  const value = cell.value - hedging;
  if (!(value > 0)) return none('hedging:nothing-left-of-revenue');
  const { proof, hedging: _old, beside, definition, ...rest } = cell;
  return { ...rest, value, line: '@revenueBeforeHedging', hedging, rows };
}

/**
 * Adds the revenue before price hedges to every quarter and year of a producer, and to the comparison of its newest report; other firms are returned unchanged.
 * @param {object} official Record of officialStatements().
 * @param {string|number|null} sic Industry code of SEC.
 * @param {function(string): object[]} pagesOf Income statement pages by filing number.
 * @returns {object} The record, with `revenueBeforeHedging` in every row of a producer.
 */
function withRevenueBeforeHedging(official, sic, pagesOf) {
  if (!isProducer(sic) || official.status !== 'ok') return official;
  const add = (rows) => rows.map((row) => ({ ...row, revenueBeforeHedging: beforeHedging(row.revenue, pagesOf) }));
  const { comparison } = official; // the year before out of the newest report alone (lib/sec-official-statements.js)
  return { ...official, quarters: add(official.quarters), years: add(official.years), ...(comparison && { comparison: { ...comparison, revenueBeforeHedging: beforeHedging(comparison.revenue, pagesOf) } }) };
}

module.exports = { isProducer, hedgingInside, beforeHedging, withRevenueBeforeHedging };
