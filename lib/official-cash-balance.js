'use strict';
/**
 * lib/official-cash-balance.js: cash flow, balance sheet, share count and the ratios built on them, for one US listing (W17 step 7).
 * SHADOW: nothing in the daily run, the export or the boards reads this.
 *
 * Input are finished official parts: the statement record (lib/sec-official-statements.js, after the rounding list), the printed statements
 * of its newest filing, the row of official-view.json with its block twelveMonths, and the listing of the share report (lib/sec-official-shares.js).
 * A cell is { value, unit, ...evidence } or { value: null, reason }. Unknown is never 0. Two figures meet only when both days are equal.
 * Pure functions: no file, no network, no clock.
 */
const { MAX_FCF_MARGIN_PCT, fcfMargeVertrauenswuerdig } = require('./fcf-ttm.js');
const { dividendsOf } = require('./official-dividends.js');
const { keyOf } = require('./sec-printed-lines.js');
const { sheetOf, besideDebt, besideCash, whyNoCash } = require('./official-sheet.js');

const DAY = 86400000;
const MAX_ABS_MARGIN_PCT = 200;        // as lib/fcf-ttm.js and pull-yahoo.js: beyond it a margin says nothing
const MIN_BASE_QUARTER_SHARE = 0.25;   // as scripts/write-rule40-export.js, held equal by the test
const MAX_BASIS_SHIFT = 0.01;          // as basisShift in lib/sec-official-statements.js
const MAX_YEAR_AGE_DAYS = 550;         // as MAX_FISCAL_AGE_DAYS of the Rule of 40 board, held equal by the test
const MAX_COUNT_DAY_GAP = 200;         // days between the share count and the balance sheet
const MAX_ABOVE_AVERAGE = 0.1;         // share count over the average of the quarter
const MAX_TREASURY_MISS = 0.05;        // treasury shares against that difference: shares are bought and issued between the two days
const MOST_DAYS_APART = 3;             // as lib/sec-official-view.js of the official list: quarters of 13 and of 14 weeks are not compared
const BALANCE = ['cash', 'shortTermInvestments', 'totalDebt', 'assets', 'currentAssets', 'currentLiabilities', 'liabilities', 'equity'];
// The counts of all classes stand on the cover; only a price or a listing is missing. Every other reason casts doubt on the count itself.
const COUNT_STANDS = new Set(['class-not-listed', 'price-too-old', 'listing-of-class-unclear']);

const has = (c) => typeof c?.value === 'number' && Number.isFinite(c.value);
const empty = (reason) => { if (!reason) throw new Error('official cash balance: an empty cell without a reason'); return { value: null, reason }; };
const round1 = (x) => { const r = Math.round(x * 10) / 10; return r === 0 ? 0 : r; };
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const filingUrl = (cik, accn) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accn.replace(/-/g, '')}/${accn}-index.htm`;

/** A figure of the statement record as a cell of the file. */
function cellOf(cell, cik, currency) {
  if (!cell) return empty('not-in-the-statement-store');
  if (cell.value === null || cell.value === undefined) return empty(cell.reason);
  if (!has(cell)) throw new Error('official cash balance: no finite number, cik ' + cik);
  if (cell.unit !== currency) return empty('several-currencies');
  const out = { value: cell.value, unit: cell.unit };
  for (const k of ['start', 'end', 'label', 'derivation', 'form', 'filed', 'accn', 'accns', 'uncertainty']) if (cell[k] !== undefined) out[k] = cell[k];
  if (cell.accn) out.url = filingUrl(cik, cell.accn);
  return out;
}

/** A twelve-month figure: it has to end with the newest report and to cover one year (52 or 53 weeks). */
function twelveMonthCell(cell, cik, currency, end) {
  const out = cellOf(cell, cik, currency);
  if (!has(out)) return out;
  if (out.end !== end) return empty('not-the-newest-period');
  const days = daysBetween(out.start, out.end) + 1;
  return days < 350 || days > 380 ? empty('not-twelve-months') : out;
}

function cashOf(record, end) {
  const ttm = record.derived?.ttm || {}, take = (line) => twelveMonthCell(ttm[line], record.cik, record.currency, end);
  const ocf = take('operatingCashFlow'), main = take('capex');
  let free = take('freeCashFlow');
  if (has(free) && !has(ocf)) free = empty('operating-cash-flow-empty');
  if (has(free) && (free.start !== ocf.start || free.end !== ocf.end)) free = empty('periods-differ');
  // Free cash flow subtracts every row of investments in own assets; the main row alone would not add up to it.
  const investments = has(free)
    ? { value: ocf.value - free.value, unit: free.unit, start: free.start, end: free.end, derivation: 'operating-cash-flow-minus-free-cash-flow', ...(free.accns && { accns: free.accns }), ...(free.url && { url: free.url }) }
    : empty(free.reason);
  return { operatingCashFlowTtm: ocf, mainCapexRowTtm: main, investmentsTtm: investments, freeCashFlowTtm: free };
}

/** Named rows as one amount. */
const amountOf = (rows) => ({ value: rows.reduce((a, r) => a + r.value, 0), rows });

/**
 * The balance sheet lines, read a second time against the printed rows: a figure that leaves a printed row out is emptied, and an empty cell gets the true reason.
 * @returns {{cells: object, beside: object|null}} beside: what the liabilities print outside total debt (lib/official-sheet.js).
 */
function balanceOf(record, end, printed) {
  const day = (record.balance || []).find((b) => b.end === end);
  const cells = Object.fromEntries(BALANCE.map((k) => [k, day ? cellOf(day[k], record.cik, record.currency) : empty('no-balance-sheet-of-this-day')]));
  if (!day) return { cells, beside: null };
  const sheet = has(day.assets) ? sheetOf(printed, end, day.assets.value) : null;
  if (!sheet) { for (const k of ['totalDebt', 'shortTermInvestments']) if (has(cells[k]) || cells[k].reason === 'not-on-statement') cells[k] = empty('printed-sheet-not-read'); return { cells, beside: null }; }
  const none = cells.totalDebt.reason === 'no-debt-on-statement', beside = has(cells.totalDebt) || none ? besideDebt(sheet, none ? null : day.totalDebt) : null;
  if (has(cells.totalDebt) && !beside) cells.totalDebt = empty('printed-rows-do-not-give-the-total');
  else if (beside?.unproven.length) cells.totalDebt = { ...empty('debt-row-not-understood'), rows: beside.unproven };
  else if (beside?.financing.length) cells.totalDebt = { ...empty('financing-row-not-counted'), rows: beside.financing };
  // Also when the record counted some: Nvidia prints equity securities beside its debt securities.
  if (has(cells.shortTermInvestments) || cells.shortTermInvestments.reason === 'not-on-statement') {
    const { rows, divided } = besideCash(sheet, day.cash, day.shortTermInvestments);
    if (rows.length) cells.shortTermInvestments = { ...empty(divided ? 'securities-row-not-counted' : 'securities-row-of-unknown-term'), rows };
  }
  if (cells.cash.reason === 'not-on-statement') cells.cash = empty(whyNoCash(sheet) || 'not-on-statement');
  if (cells.cash.reason === 'label-names-another-line' && whyNoCash(sheet) === 'cash-together-with-restricted-cash') cells.cash = empty('cash-together-with-restricted-cash');
  return { cells, beside };
}

/**
 * Borrowings minus cash and short-term securities of one day; negative when the firm holds more cash than debt. Restricted cash is not taken off.
 * A sheet that names no short-term securities has none to take off; every other empty part leaves the figure empty.
 * Finance leases and redeemable claims are not in it; where the sheet prints them, the cell names their amount.
 */
function netDebtOf(balance, beside, end, sic) {
  const industry = industryOf(sic);
  if (industry === null) return empty('industry-code-missing');
  // Deposits, client money and insurance reserves stand beside the debt of these firms; debt minus cash says nothing about them.
  if (industry >= 6000 && industry <= 6499) return empty('not-meant-for-banks-brokers-and-insurers');
  for (const k of ['totalDebt', 'cash']) if (!has(balance[k])) return { ...balance[k], reason: k + ':' + balance[k].reason };
  // A bank under an industrial code buys securities with the money of its depositors; taken off without the deposits they make the debt too small (WEX).
  if (beside.deposits.length) return { ...empty('bank-deposits-on-the-sheet'), rows: beside.deposits };
  const securities = balance.shortTermInvestments, none = !has(securities) && securities.reason === 'not-on-statement';
  if (!has(securities) && !none) return { ...securities, reason: 'shortTermInvestments:' + securities.reason };
  const { totalDebt, cash } = balance, value = totalDebt.value - cash.value - (none ? 0 : securities.value), leases = amountOf(beside.financeLeases), redeemable = amountOf(beside.redeemable);
  if (value < 0 && value + leases.value > 0) return { ...empty('finance-leases-turn-the-sign'), rows: leases.rows };
  return { value, unit: totalDebt.unit, end, derivation: 'debt-minus-cash-and-securities', shortTermInvestments: none ? 'none-on-the-statement' : 'taken-off', ...(leases.rows.length && { financeLeasesNotCounted: leases }), ...(redeemable.rows.length && { redeemableNotCounted: redeemable }), ...(totalDebt.url && { url: totalDebt.url }) };
}

/** Units of a partnership on the cover beside classes of shares (Restaurant Brands: they can be exchanged for shares and are none yet). */
const UNITS = /Units?(?=[;A-Z]|$)/;
const unitsBesideShares = (classes) => classes.some((c) => UNITS.test(c.class || '')) && !classes.every((c) => UNITS.test(c.class || ''));

/** Industry code as a number, or null when the SEC gives none. */
const industryOf = (sic) => (/^\d{1,4}$/.test(String(sic ?? '')) ? Number(sic) : null);

/**
 * The classes on the cover without their total: some covers print the sum of all classes as a member of its own (Kiniksa, Zeta, GigaCloud).
 * Two equal members are one count only when one of them is the common stock as a whole; two classes of the same size do exist.
 */
function withoutTotal(classes) {
  const sum = classes.reduce((a, c) => a + c.value, 0), totals = classes.length > 1 ? classes.filter((c) => c.value * 2 === sum) : [];
  if (!totals.length) return { classes, total: null };
  const total = totals.length === 1 ? totals[0] : totals.find((c) => /(^|=)CommonStock;?$/.test(c.class || ''));
  return total ? { classes: classes.filter((c) => c !== total), total } : { doubt: 'two-members-with-the-same-count' };
}

/**
 * Treasury shares that a cover count still holds, or null: the count lies far above the average of the quarter, and the treasury shares of the
 * sheet are the difference (Accenture). They stand in companyfacts or, with several classes, only in the printed name of the row.
 */
function treasuryInCount(count, printed, facts, end) {
  const tagged = (concept) => Object.values(facts?.facts?.['us-gaap']?.[concept]?.units || {}).flat().filter((f) => f.end === end);
  const average = tagged('WeightedAverageNumberOfSharesOutstandingBasic').filter((f) => daysBetween(f.start, f.end) < 125).sort((a, b) => (a.filed < b.filed ? 1 : -1))[0]?.val;
  if (!(average > 0) || count <= average * (1 + MAX_ABOVE_AVERAGE)) return null;
  const key = keyOf({ end }), rows = (printed || []).filter((s) => s.kind === 'balance').flatMap((s) => s.rows).filter((r) => /^us-gaap:TreasuryStock/.test(r.concept) && Number.isFinite(r.values[key]));
  const held = [...['TreasuryStockCommonShares', 'TreasuryStockShares'].flatMap(tagged).map((f) => f.val), ...rows.flatMap((r) => (r.label.match(/\d{1,3}(,\d{3})+/g) || []).map((n) => Number(n.replace(/,/g, ''))))];
  return held.find((n) => n > 0 && Math.abs(count - average - n) <= MAX_TREASURY_MISS * n) ?? null;
}

/**
 * All shares of the firm: the sum over the classes on the cover on its day, or a reason.
 * `everyClassPriced` tells whether a market value may be formed from it; that is decided by the size report (lib/official-size.js), which also
 * knows shares issued after the count.
 */
function sharesOf(listing, cik, size, end, printed, facts) {
  const none = (reason) => ({ count: null, reason });
  if (!listing) return none('not-in-the-share-report');
  if (listing.cik !== cik) return none('share-report-names-another-firm');
  const members = listing.classes || [], counted = Number.isFinite(listing.value) && listing.value > 0;
  if (!counted && !COUNT_STANDS.has(listing.reason)) return none(listing.reason || 'no-reason-in-the-share-report');
  if (!members.length || members.some((c) => !Number.isFinite(c.value) || c.value <= 0)) return none('class-without-a-count');
  // A day far from the sheet is a typing error on the cover or a count of another year (Sonic Automotive).
  if (!(Math.abs(daysBetween(end, listing.asOf)) <= MAX_COUNT_DAY_GAP)) return none('count-day-far-from-the-balance-sheet');
  const { classes, total, doubt } = withoutTotal(members);
  if (doubt) return none(doubt);
  if (unitsBesideShares(classes)) return none('count-holds-partnership-units');
  if (treasuryInCount(classes.reduce((sum, c) => sum + c.value, 0), printed, facts, end) !== null) return none('count-holds-treasury-shares');
  // A market value made with the total among the classes would count them twice.
  const priced = counted && has(size) && !total;
  // Both reports start from the same cover; two market values mean that one of them corrected the count.
  if (counted && has(size) && Math.abs(size.value - listing.value) > 0.001 * listing.value) return none('share-reports-disagree-on-the-count');
  return {
    count: classes.reduce((sum, c) => sum + c.value, 0), unit: 'shares', countDay: listing.asOf, form: listing.form, filed: listing.filed, accn: listing.accn, url: filingUrl(cik, listing.accn),
    classes: classes.map((c) => ({ title: c.title || null, member: c.class || null, count: c.value, symbols: c.symbols || [] })),
    ...(total && { totalOnTheCover: { member: total.class || null, count: total.value } }),
    everyClassPriced: priced, ...(!priced && { whyNotPriced: counted && total ? 'cover-carries-a-total' : (counted ? size?.reason : listing.reason) || 'not-in-the-size-report' }),
  };
}

/** Free cash flow over revenue of the same twelve months, in percent, behind the bounds the boards use today. */
function marginOf(free, twelveMonths, years) {
  if (!has(free)) return empty(free.reason);
  const revenue = twelveMonths?.revenue;
  if (!has(revenue)) return empty(revenue?.reason ? 'revenue:' + revenue.reason : 'revenue-not-in-the-official-list');
  if (twelveMonths.start !== free.start || twelveMonths.end !== free.end) return empty('periods-differ');
  if (revenue.unit !== free.unit) return empty('several-currencies');
  if (revenue.value <= 0) return empty('revenue-not-positive');
  const pct = (free.value / revenue.value) * 100, series = (line) => (years || []).map((y) => (has(y[line]) ? y[line].value : null));
  if (pct > MAX_FCF_MARGIN_PCT) return empty('free-cash-flow-above-revenue');
  if (Math.abs(pct) > MAX_ABS_MARGIN_PCT) return empty('margin-beyond-200-percent');
  if (!fcfMargeVertrauenswuerdig(pct, series('freeCashFlow'), series('operatingCashFlow'))) return empty('sign-differs-from-the-newest-year');
  // Free cash flow is that of the whole firm, revenue that of the business it keeps; the list knows whether a sold business lies between them.
  return { value: round1(pct), unit: 'percent', exact: pct, netIncomeHoldsSoldBusiness: twelveMonths.netIncomeHoldsSoldBusiness ?? null };
}

/**
 * Rule of 40 as the screener defines it: growth of the newest quarter against the same quarter a year before, plus the free cash flow margin.
 * Difference to the board: growth is not clamped to the 1st and 99th percentile of all firms, because one row does not know the others.
 */
function ruleOf40(row, margin, sic) {
  if (!has(margin)) return empty('margin:' + margin.reason);
  const industry = industryOf(sic);
  if (industry === null) return empty('industry-code-missing');
  // The board leaves out financial firms and real estate; the SEC puts both into the codes 6000 to 6799.
  if (industry >= 6000 && industry <= 6799) return empty('not-meant-for-financials-and-real-estate');
  const now = row.revenue, before = row.revenueYearBefore;
  if (!has(now) || !has(before) || before.value <= 0) return empty('growth-not-in-the-official-list');
  if (now.unit !== before.unit) return empty('several-currencies');
  if (before.value < (MIN_BASE_QUARTER_SHARE * row.twelveMonths.revenue.value) / 4) return empty('quarter-a-year-before-too-small');
  const length = (from, to) => (from && to ? daysBetween(from, to) : NaN);
  if (!(Math.abs(length(row.start, row.end) - length(row.startYearBefore, row.endYearBefore)) <= MOST_DAYS_APART)) return empty('quarters-of-different-length');
  const growth = (now.value / before.value - 1) * 100;
  return { value: round1(growth + margin.exact), unit: 'percent', growth: round1(growth), growthEnd: row.end, netIncomeHoldsSoldBusiness: margin.netIncomeHoldsSoldBusiness };
}

/**
 * Yearly revenue growth over three years, from printed annual reports.
 * The oldest year usually stands only in an older report. The two reports have to share a year with the same revenue; otherwise a sold
 * or restated business lies between them and the growth would be wrong.
 * @param {object[]} years Years of the statement record, newest first.
 * @param {(cell: object, start: string, end: string) => number|null} printedIn Revenue that the report of `cell` gives for another period.
 * @param {string} asOf Data day.
 */
function revenueGrowth3(years, printedIn, asOf) {
  const newest = years?.[0]?.revenue, oldest = years?.[3]?.revenue;
  if (!newest) return empty('no-annual-report');
  if (!has(newest)) return empty('newest-year:' + newest.reason);
  if (!oldest) return empty('fewer-than-four-years');
  if (!has(oldest)) return empty('oldest-year:' + oldest.reason);
  if (newest.unit !== oldest.unit) return empty('several-currencies');
  if (Math.abs(daysBetween(oldest.end, newest.end) - 3 * 365) > 30) return empty('years-do-not-lie-three-years-apart');
  if (daysBetween(newest.end, asOf) > MAX_YEAR_AGE_DAYS) return empty('newest-year-too-old');
  if (newest.value <= 0 || oldest.value <= 0) return empty('revenue-not-positive');
  if (oldest.accn !== newest.accn) {
    const shared = [years[1]?.revenue, years[2]?.revenue].filter(has).map((y) => ({ now: y.value, then: printedIn(oldest, y.start, y.end) })).filter((x) => x.then !== null);
    if (!shared.length) return empty('no-year-in-common-to-prove-the-basis');
    if (shared.some((x) => Math.abs(x.now - x.then) > MAX_BASIS_SHIFT * Math.abs(x.then))) return empty('basis-changed-between-filings');
  }
  return {
    value: round1((Math.cbrt(newest.value / oldest.value) - 1) * 100), unit: 'percent-a-year', start: oldest.end, end: newest.end, revenue: newest.value, revenueThreeYearsBefore: oldest.value,
    accns: [...new Set([newest.accn, oldest.accn])],
  };
}

/**
 * One row of official-cash-balance.json.
 * @param {{view: object, record: object, printed: object[]|null, listing: object|undefined, size: object|undefined, printedIn: Function, asOf: string, facts: object|null, marks: object[]}} parts
 *   printed: the printed statements of the filing with the newest balance sheet (lib/sec-printed-lines.js).
 * @returns {{row: object}|{without: string}} The row, or why this firm of the official list has none.
 */
function cashBalanceRow({ view, record, printed = null, listing, size, printedIn, asOf, facts = null, marks = [] }) {
  if (!record) return { without: 'not-in-the-statement-store' };
  if (record.cik !== view.cik) return { without: 'statement-store-names-another-firm' };
  if (record.status !== 'ok' || !record.quarters?.length) return { without: 'statements-not-read' };
  if (record.newest?.end !== view.end) return { without: 'another-newest-period' };
  if (record.currency !== view.currency) return { without: 'another-currency' };
  const cash = cashOf(record, view.end), margin = marginOf(cash.freeCashFlowTtm, view.twelveMonths, record.years), rule = ruleOf40(view, margin, record.sic);
  if (has(margin)) delete margin.exact;
  const { cells: balance, beside } = balanceOf(record, view.end, printed);
  return {
    row: {
      ticker: view.ticker, cik: view.cik, name: view.name, currency: view.currency, end: view.end, newestFiled: view.newestFiled, newestUrl: view.newestUrl,
      cash, balance, netDebt: netDebtOf(balance, beside, view.end, record.sic), shares: sharesOf(listing, view.cik, size, view.end, printed, facts), margins: { freeCashFlow: margin }, ruleOf40: rule, revenueGrowth3y: revenueGrowth3(record.years, printedIn, asOf),
      dividends: dividendsOf({ facts, quarters: record.quarters, currency: view.currency, listing, marks, asOf }),
    },
  };
}

module.exports = { BALANCE, COUNT_STANDS, MOST_DAYS_APART, MAX_COUNT_DAY_GAP, MIN_BASE_QUARTER_SHARE, MAX_YEAR_AGE_DAYS, cashBalanceRow, revenueGrowth3 };
