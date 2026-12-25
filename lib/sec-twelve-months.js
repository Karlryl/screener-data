'use strict';
/**
 * lib/sec-twelve-months.js: revenue, gross profit, operating income and net income of the last twelve months of a US firm, from the kept quarters and the printed
 * statements behind them (W17 step 2i). Pure, no network, no vendor figure. A sum of quarters is only true when all four are on one basis; a firm that sold a business
 * prints its old quarters anew without it. So the newest report has to confirm both parts of the year itself. Rules: docs/w17/amtliche-ansicht.md, last section.
 */
const DAY = 86400000, PRINTED = 'reported-3M', LINES = Object.freeze(['revenue', 'grossProfit', 'operatingIncome', 'netIncome']);
/** Largest difference between a printed part of the year and its quarters, as a share of the twelve months: rounding anew, never a business that left. */
const ROUNDED_ANEW = 0.001;
const has = (c) => !!c && Number.isFinite(c.value), none = (reason) => ({ value: null, reason });
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY), oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();

/**
 * The amount of a printed row for the period of `months` months that ends on or near a day. Columns are named by month and length ("202609|9"); a fiscal quarter may end some days into the next month.
 * @param {object} row Printed row. @param {string} end Last day. @param {number} months 3, 6, 9 or 12. @returns {number|null} Null when the row has no such column.
 */
function column(row, end, months) {
  let best = null;
  for (const [key, value] of Object.entries(row.values || {})) {
    const [month, length] = key.split('|');
    if (Number(length) !== months || !Number.isFinite(value)) continue;
    const off = Math.abs(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(4)), 0) - Date.parse(end)) / DAY;
    if (off <= 40 && (!best || off < best.off)) best = { off, value };
  }
  return best && best.value;
}

/** The rows of a filing that carry this row name; a name cut or freed from its brackets still counts. */
const rowsNamed = (prints, accn, label) => (prints[accn] || []).flatMap((page) => page.rows).filter((r) => { const s = oneLine(r.label); return s === label || s.startsWith(label + ' (') || (label.length >= 200 && s.startsWith(label)); });

/** A day moved by some days; 364 is the same weekday a year away. */
const shifted = (end, by) => new Date(Date.parse(end) + by * DAY).toISOString().slice(0, 10);

/** Quarters of the current fiscal year up to the newest one: the place of the first quarter whose own filing prints a whole year to its last day. Null: none of the four. */
function quartersIntoTheYear(four, name, prints) {
  const at = four.findIndex((q) => /^10-K/.test(q[name].form) && rowsNamed(prints, q[name].accn, q[name].label).some((r) => column(r, q.end, 12) !== null));
  return at < 0 ? null : at;
}

/** The same part of the year before as reports of that time gave it: from the kept quarters, else from the page of the report a year ago. */
function partAsReportedThen(older, name, row, end, months, prints, newest) {
  if (older.length === months / 3 && older.every((q) => has(q[name]))) return older.reduce((s, q) => s + q[name].value, 0);
  const said = new Set();
  for (const accn of Object.keys(prints)) {
    if (accn === newest) continue;
    for (const r of prints[accn].flatMap((page) => page.rows)) if (r.concept === row.concept && column(r, shifted(end, 364), months) === null && column(r, end, months) !== null) said.add(column(r, end, months));
  }
  return said.size === 1 ? [...said][0] : null;
}

/**
 * One line over the last twelve months.
 * @param {object[]} quarters Published quarters, newest first. @param {string} name revenue, grossProfit, operatingIncome or netIncome. @param {Object<string, object[]>} prints Printed statements by accession number.
 * @returns {{value: number, unit: string, derivation: string, uncertainty: number}|{value: null, reason: string}} `printed-year` at the end of a fiscal year, else `four-quarters`.
 */
function twelveMonthsOf(quarters, name, prints) {
  const four = quarters.slice(0, 4), newest = four[0]?.[name];
  if (four.length < 4) return none('fewer-than-four-quarters');
  if (!four.every((q) => has(q[name]))) return none('a-quarter-is-empty');
  const span = days(four[3].start, four[0].end) + 1;
  if (span < 357 || span > 378 || four.some((q, i) => i && Math.abs(days(q.end, four[i - 1].start) - 1) > 7)) return none('quarters-do-not-adjoin');
  if (new Set(four.map((q) => q[name].unit)).size > 1) return none('several-currencies');
  const sum = four.reduce((s, q) => s + q[name].value, 0), off = four.reduce((s, q) => s + (q[name].uncertainty || 0), 0), unit = newest.unit, k = quartersIntoTheYear(four, name, prints);
  if (k === null) return none('no-annual-report-among-the-four');
  const rows = rowsNamed(prints, newest.accn, newest.label);
  if (k === 0) {
    const year = rows.map((r) => column(r, four[0].end, 12)).find((x) => x !== null) ?? null;
    if (year === null) return none('year-not-printed-in-the-row');
    return Math.abs(year - sum) <= Math.max(off, 1) ? { value: year, unit, derivation: 'printed-year', uncertainty: 0 } : none('quarters-do-not-add-up-to-the-year');
  }
  const months = 3 * k, end = four[0].end, before = shifted(end, -364);
  const row = rows.find((r) => column(r, end, 3) === newest.value && column(r, end, months) !== null && column(r, before, months) !== null);
  if (newest.derivation !== PRINTED || !row) return none('year-to-date-not-printed-in-the-row');
  const limit = ROUNDED_ANEW * Math.abs(sum), now = Math.abs(column(row, end, months) - quarters.slice(0, k).reduce((s, q) => s + q[name].value, 0));
  if (now > limit) return none('quarters-of-this-year-restated');
  const then = partAsReportedThen(quarters.slice(4, 4 + k), name, row, before, months, prints, newest.accn);
  if (then === null) return none('year-before-not-comparable');
  const moved = Math.abs(column(row, before, months) - then);
  return moved > limit ? none('year-before-restated') : { value: sum, unit, derivation: 'four-quarters', uncertainty: off + now + moved };
}

/**
 * The twelve months of a firm, with an empty line and its reason where the newest report does not confirm them.
 * @param {object} firm Published firm. @param {Object<string, object[]>} prints Printed statements by accession number. @returns {object} start, end and the four lines.
 */
function twelveMonths(firm, prints) {
  const q = firm.quarters;
  return { start: q[3]?.start ?? null, end: q[0].end, ...Object.fromEntries(LINES.map((n) => [n, twelveMonthsOf(q, n, prints || {})])) };
}

/**
 * What is wrong with the block, judged by the quarters beside it. @param {object} t The block. @param {object[]} quarters Of the same file. @param {string} currency Of the firm. @returns {string|null} Null when it is good.
 */
function twelveMonthsError(t, quarters, currency) {
  if (Object.keys(t || {}).join() !== 'start,end,' + LINES.join() || t.end !== quarters[0]?.end || t.start !== (quarters[3]?.start ?? null)) return 'period or fields';
  for (const n of LINES) {
    const c = t[n], keys = Object.keys(c || {}).join();
    if (c?.value === null) { if (keys !== 'value,reason' || !/^[a-z0-9-]+$/.test(c.reason)) return n + ': empty without a reason'; continue; }
    if (keys !== 'value,unit,derivation,uncertainty' || !Number.isFinite(c.value) || !(c.uncertainty >= 0) || c.unit !== currency || !['printed-year', 'four-quarters'].includes(c.derivation)) return n + ': fields';
    const four = quarters.slice(0, 4).map((q) => q[n]);
    if (four.length < 4 || !four.every(has)) return n + ': a quarter is empty';
    const sum = four.reduce((s, x) => s + x.value, 0), off = four.reduce((s, x) => s + (x.uncertainty || 0), 0);
    if (c.derivation === 'four-quarters' ? c.value !== sum : Math.abs(c.value - sum) > Math.max(off, 1)) return n + ': not the four quarters';
  }
  return null;
}

module.exports = { twelveMonths, twelveMonthsOf, twelveMonthsError, column };
