'use strict';
/**
 * lib/sec-twelve-months.js: revenue, gross profit, operating income and net income of the last twelve months of a US firm, from the kept quarters and the printed
 * statements behind them (W17 step 2i). Pure, no network, no vendor figure. A sum of quarters is only true when all four are on one basis; a firm that sold a business
 * prints its old quarters anew without it. So the newest report has to confirm both parts of the year itself. Rules: docs/w17/amtliche-ansicht.md, last section.
 */
const { keyOf } = require('./sec-printed-lines.js');
const DAY = 86400000, PRINTED = 'reported-3M', LINES = Object.freeze(['revenue', 'grossProfit', 'operatingIncome', 'netIncome']);
/** Largest difference between a printed part of the year and its quarters, as a share of the twelve months: rounding anew, never a business that left. */
const ROUNDED_ANEW = 0.001;
/** Why a line has no figure over twelve months. */
const REASONS = new Set(['fewer-than-four-quarters', 'a-quarter-is-empty', 'quarters-do-not-adjoin', 'several-currencies', 'statement-not-kept', 'no-annual-report-among-the-four', 'year-not-printed-in-the-row', 'quarters-do-not-add-up-to-the-year',
  'year-to-date-not-printed-in-the-row', 'business-left-since-the-annual-report', 'quarters-of-this-year-restated', 'year-before-not-comparable', 'year-before-restated']);
const total = (quarters, name) => quarters.reduce((s, q) => s + q[name].value, 0);
const has = (c) => !!c && Number.isFinite(c.value), none = (reason) => ({ value: null, reason });
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY), oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();

/** Whether four quarters are one year without a hole: 51 to 54 weeks, a week of play between two of them. */
const isYear = (four) => { const span = days(four[3].start, four[0].end) + 1; return span >= 357 && span <= 378 && four.every((q, i) => !i || Math.abs(days(q.end, four[i - 1].start) - 1) <= 7); };

/** Names of the column with this last day over some months, and of the same one a year before, as the reader names them: "202609|9". */
const columnOf = (end, months) => keyOf({ end, start: new Date(Date.parse(end) - Math.round(months * 30.4) * DAY).toISOString().slice(0, 10) });
const yearEarlier = (key) => Number(key.slice(0, 4)) - 1 + key.slice(4);
/** Amount of a printed row in a column, in whole units (a page read in millions gives 131199999.99999999), or null. */
const amount = (row, key) => (Number.isFinite(row.values?.[key]) ? Math.round(row.values[key]) : null);
/** Rows that hold no amount of money: per share, numbers of shares, rates. */
const NO_MONEY = /per[- ]?(outstanding|basic|diluted|common|share|unit)|shares|\bunits\b|percent|rate/i;
/**
 * Last printed digit of a filing's income statement, read off its amounts: 1,000,000 where all are whole millions, 100,000 where it prints millions with one decimal.
 * Most kept pages (27,075 of 29,018) do not say their unit, and where one does, the amounts are the finer measure. @param {Object<string, object[]>} prints Printed statements. @param {string} accn Filing. @returns {number} At least 1.
 */
function unitOf(prints, accn) {
  const amounts = (prints[accn] || []).flatMap((page) => page.rows).filter((r) => !NO_MONEY.test(r.concept) && !NO_MONEY.test(r.label)).flatMap((r) => Object.values(r.values)).filter(Number.isFinite).map(Math.round);
  let unit = 1;
  while (amounts.length > 2 && unit < 1e6 && amounts.every((v) => v % (unit * 10) === 0)) unit *= 10;
  return unit;
}

/** The rows of a filing that carry this row name; a name cut or freed from its brackets still counts. */
const rowsNamed = (prints, accn, label) => (prints[accn] || []).flatMap((page) => page.rows).filter((r) => { const s = oneLine(r.label); return s === label || s.startsWith(label + ' (') || (label.length >= 200 && s.startsWith(label)); });

/** A row name without the sign it was printed for: "Net (loss) income attributable to Olin", "Net income (loss) attributable to Olin". */
const signless = (s) => oneLine(oneLine(s).toLowerCase().replace(/[()]/g, ' ').replace(/\b(income|loss|earnings)\b/g, ' '));

/** The years to the last day of a quarter as its own annual report prints them, one for each row of that name; empty where the filing is none. */
const yearsOf = (q, name, prints) => (/^10-K/.test(q[name].form) ? rowsNamed(prints, q[name].accn, q[name].label).map((r) => amount(r, columnOf(q.end, 12))).filter((x) => x !== null) : []);

/** The part of the year before that ends with the quarter a year ago, as reports of that time gave it: from the kept quarters, else from the page of the report a year ago. */
function partAsReportedThen(older, name, row, now, prints, newest) {
  if (older.length === Number(now.slice(7)) / 3 && older.every((q) => has(q[name]))) return total(older, name);
  const said = new Set();
  for (const accn of Object.keys(prints)) {
    if (accn === newest) continue;
    for (const r of prints[accn].flatMap((page) => page.rows)) if (r.concept === row.concept && amount(r, now) === null && amount(r, yearEarlier(now)) !== null) said.add(amount(r, yearEarlier(now)));
  }
  return said.size === 1 ? [...said][0] : null;
}

/**
 * Whether the newest report prints a business as sold or given up that the annual report behind the older quarters still counts among the others: bought after the
 * months a year ago, it would show in neither of the two parts that are compared.
 */
function leftSinceTheYear(four, name, k, prints) {
  const sells = (accn, key) => (prints[accn] || []).some((page) => page.rows.some((r) => isSold(r) && r.values?.[key]));
  return sells(four[0][name].accn, columnOf(four[0].end, 3 * k)) && !sells(four[k][name].accn, columnOf(four[k].end, 12));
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
  if (!isYear(four)) return none('quarters-do-not-adjoin');
  if (new Set(four.map((q) => q[name].unit)).size > 1) return none('several-currencies');
  if (!four.every((q) => prints[q[name].accn])) return none('statement-not-kept');
  const sum = total(four, name), unit = newest.unit, k = four.findIndex((q) => yearsOf(q, name, prints).length);
  if (k < 0) return none(four.some((q) => /^10-K/.test(q[name].form)) ? 'year-not-printed-in-the-row' : 'no-annual-report-among-the-four'); // Wolfspeed 2026: 9 + 3 months after a fresh start
  // A printed quarter is off by half its last digit, a calculated one by what it states.
  const off = four.reduce((s, q) => s + (q[name].uncertainty ?? unitOf(prints, q[name].accn) / 2), 0), years = yearsOf(four[k], name, prints);
  if (k === 0) {
    const year = years.find((x) => Math.abs(x - sum) <= off);
    return year === undefined ? none('quarters-do-not-add-up-to-the-year') : { value: year, unit, derivation: 'printed-year', uncertainty: 0 };
  }
  const soFar = columnOf(four[0].end, 3 * k), before = yearEarlier(soFar);
  // Ford prints the profit of all holders and of its own under two names, and with nothing for the others the newest quarter may carry either: the names of the older quarters are tried too.
  const names = [...new Set(four.map((q) => q[name].label))], older = new Set(names.map(signless)), page = (prints[newest.accn] || []).flatMap((x) => x.rows);
  const rows = [...new Set([...rowsNamed(prints, newest.accn, newest.label), ...page.filter((r) => older.has(signless(r.label)))])].filter((r) => amount(r, columnOf(four[0].end, 3)) === newest.value && amount(r, soFar) !== null && amount(r, before) !== null);
  if (!rows.length) return none('year-to-date-not-printed-in-the-row');
  if (name !== 'netIncome' && leftSinceTheYear(four, name, k, prints)) return none('business-left-since-the-annual-report');
  // Rounding anew moves a part by one last digit at most, however small the firm.
  const limit = Math.max(ROUNDED_ANEW * Math.abs(sum), unitOf(prints, newest.accn), unitOf(prints, four[k][name].accn));
  const checked = rows.map((row) => {
    const now = Math.abs(amount(row, soFar) - total(quarters.slice(0, k), name));
    if (now > limit) return none('quarters-of-this-year-restated');
    const then = partAsReportedThen(quarters.slice(4, 4 + k), name, row, soFar, prints, newest.accn);
    if (then === null) return none('year-before-not-comparable');
    const moved = Math.abs(amount(row, before) - then);
    if (moved > limit) return none('year-before-restated');
    // The other way round: the printed year, plus this part, less the same part a year ago. It catches older quarters that themselves come from later reports.
    const round = Math.min(...years.map((year) => Math.abs(year + amount(row, soFar) - amount(row, before) - sum)));
    if (!(round <= limit + off)) return none('quarters-do-not-add-up-to-the-year');
    return { value: sum, unit, derivation: 'four-quarters', uncertainty: off + Math.max(now + moved, round) };
  });
  return checked.find(has) || checked[0];
}

const SOLD = /^(((Net|ClosedBlockOperations)?IncomeLoss)FromDiscontinuedOperations|DiscontinuedOperation(IncomeLoss|GainLoss|ProvisionForLossGain))/, SOLD_LABEL = /^((net )?\(?(income|loss|gain|earnings|results?)\b.{0,60}\b(discontinued operations?|business(es)? held[- ]for[- ]sale)|discontinued operations?)\b/i;
/**
 * Result of a business that is sold or given up, as a row of the income statement; a tax, a share for others and an amount per share are none. Hawaiian Electric files it as
 * NetIncomeLossFromDiscontinuedOperationsAvailableToCommonShareholdersBasic, Louisiana-Pacific under ClosedBlockOperations. A firm's own concept for what goes to preferred holders
 * is none, whatever name the kept page gives it (the names of Genesis Energy's annual page for 2025 are shifted by one row).
 */
const isSold = (r) => { const c = r.concept.replace(/^us-gaap:/, ''); return !/Per(Basic|Diluted|Outstanding)?(And\w+)?Share|NoncontrollingInterest|Preferred(Unit|Share|Stock)/.test(c) && (SOLD.test(c) || (c === r.concept && SOLD_LABEL.test(oneLine(r.label)) && !/continuing|before|per share/i.test(r.label.replace(/discontinued/gi, '')))); };

/**
 * Whether the net income of the newest quarter and of the four quarters holds the result of a business that is sold or given up. Revenue is that of the business kept,
 * so such a net income says nothing about its margin (Teleflex 2026: 567.8 million of revenue, 927.4 of net income, 54.3 of it from the business kept).
 * @param {object[]} quarters Published quarters, newest first. @param {Object<string, object[]>} prints Printed statements by accession number. @returns {{newestQuarter: boolean, twelveMonths: boolean}}
 */
function soldBusiness(quarters, prints) {
  const four = quarters.slice(0, 4), month = (end) => columnOf(end, 3).slice(0, 6), keys = new Set(four.flatMap((q) => [3, 6, 9, 12].map((m) => month(q.end) + '|' + m)));
  const pages = (q) => [...new Set(LINES.map((n) => q[n]?.accn))].flatMap((accn) => prints[accn] || []);
  const holds = (q, wanted, earlier = () => false) => pages(q).some((page) => page.rows.some((r) => isSold(r) && Object.entries(r.values).some(([k, v]) => v && wanted(k) && !earlier(k, v))));
  // The year of an annual report begins before the twelve months: a result the newest report prints whole for that first part lies outside them (ITT, Bunge).
  const outside = (q) => { const i = four.indexOf(q), first = i && yearEarlier(columnOf(four[0].end, 3 * i)); return (k, v) => !!i && k === columnOf(q.end, 12) && pages(four[0]).some((page) => page.rows.some((r) => isSold(r) && r.values?.[first] === v)); };
  const newestQuarter = holds(four[0], (k) => k === month(four[0].end) + '|3' || (four[0].netIncome?.derivation !== PRINTED && k.startsWith(month(four[0].end))));
  return { newestQuarter, twelveMonths: newestQuarter || four.some((q) => holds(q, (k) => keys.has(k), outside(q))) };
}

/**
 * The twelve months of a firm, with an empty line and its reason where the newest report does not confirm them.
 * @param {object} firm Published firm. @param {Object<string, object[]>} prints Printed statements by accession number. @returns {object} start, end, the four lines and whether net income holds a sold business.
 */
function twelveMonths(firm, prints) {
  const q = firm.quarters;
  return { start: q[3]?.start ?? null, end: q[0].end, ...Object.fromEntries(LINES.map((n) => [n, twelveMonthsOf(q, n, prints || {})])), netIncomeHoldsSoldBusiness: soldBusiness(q, prints || {}) };
}

/** Largest power of ten up to a million that divides all amounts: four quarters printed in it are off by two of it at most. */
const lastDigit = (values) => { let unit = 1; while (unit < 1e6 && values.every((v) => v % (unit * 10) === 0)) unit *= 10; return unit; };

/**
 * What is wrong with the block, judged by the quarters beside it. @param {object} t The block. @param {object[]} quarters Of the same file. @param {string} currency Of the firm. @returns {string|null} Null when it is good.
 */
function twelveMonthsError(t, quarters, currency) {
  if (Object.keys(t || {}).join() !== 'start,end,' + LINES.join() + ',netIncomeHoldsSoldBusiness' || t.end !== quarters[0]?.end || t.start !== (quarters[3]?.start ?? null)) return 'period or fields';
  const s = t.netIncomeHoldsSoldBusiness;
  if (Object.keys(s || {}).join() !== 'newestQuarter,twelveMonths' || typeof s.newestQuarter !== 'boolean' || typeof s.twelveMonths !== 'boolean' || (s.newestQuarter && !s.twelveMonths)) return 'sold business';
  for (const n of LINES) {
    const c = t[n], keys = Object.keys(c || {}).join();
    if (c?.value === null) { if (keys !== 'value,reason' || !REASONS.has(c.reason)) return n + ': empty without a known reason'; continue; }
    if (keys !== 'value,unit,derivation,uncertainty' || !Number.isInteger(c.value) || !(c.uncertainty >= 0) || c.unit !== currency || !['printed-year', 'four-quarters'].includes(c.derivation)) return n + ': fields';
    const four = quarters.slice(0, 4).map((q) => q[n]);
    if (four.length < 4 || !four.every(has)) return n + ': a quarter is empty';
    if (!isYear(quarters.slice(0, 4))) return n + ': no year';
    const sum = four.reduce((s, x) => s + x.value, 0), off = four.reduce((s, x) => s + (x.uncertainty || 0), 0);
    // A 10-KT of less than a year ends a sum of quarters like a quarterly report (Sphere, December 2024).
    if (c.derivation === 'printed-year' ? !/^10-K/.test(four[0].form) : /^10-K(?!T)/.test(four[0].form)) return n + ': a printed year only from an annual report';
    // Beside the rounding of the quarters, each of the two compared parts may be off by the share or by one last digit, millions at most.
    if (c.derivation === 'four-quarters' && (c.uncertainty < off || c.uncertainty > off + 2e6 + 2 * Math.max(ROUNDED_ANEW * Math.abs(sum), 1e6))) return n + ': uncertainty';
    if (c.derivation === 'four-quarters' ? c.value !== sum : c.uncertainty !== 0 || Math.abs(c.value - sum) > off + 2 * lastDigit(four.map((x) => x.value))) return n + ': not the four quarters';
  }
  return null;
}

module.exports = { twelveMonths, twelveMonthsOf, twelveMonthsError, soldBusiness };
