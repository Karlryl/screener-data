'use strict';
/**
 * lib/kr-dart-statements.js — pure helpers for the second OpenDART shadow store: the lines of income statement, cash
 * flow and balance sheet with their comparison columns, from the same fnlttSinglAcntAll answers as the revenue store.
 * Written by scripts/fetch-kr-dart-quarters.js, counted by scripts/kr-dart-shadow-report.js.
 *
 * SHADOW: no scoring, export or board file reads it (guard: tests/kr-dart-statements.test.js).
 *
 * Source facts (see also lib/kr-dart-quarters.js):
 *   - Income statement: thstrm_amount = three months in an interim report, the year in the annual report;
 *     thstrm_add_amount = year to date.
 *   - Cash flow: read as year to date in every report. ASSUMPTION, TO BE PROVEN ON THE FIRST REAL ANSWERS: the guide's
 *     three-month rule names only the income statement, no recorded answer holds an interim cash flow row yet. What
 *     speaks against it in the data is the named gap 'cash-flow-period-unclear', never a guess (see cashToDate and
 *     unclearCashReports).
 *   - Comparison columns: frmtrm_q_amount and frmtrm_add_amount (three months and year to date of the year before) in an
 *     interim report, frmtrm_amount in the annual report; on the balance sheet frmtrm_amount = previous fiscal year end.
 *   - Balance sheet: the figure at the period end.
 *   - The same account_id also stands in the statement of changes in equity (SCE) with other values, so every line is
 *     bound to its own statement.
 *
 * STORED AS FILED: amounts keep the printed sign. Purchases, dividends and repurchases are filed with either sign by
 * different firms; only readStatements() turns them into positive amounts paid.
 */
const K = require('./kr-dart-quarters.js');

const INCOME = ['IS', 'CIS'];
const CASH = ['CF'];
const BALANCE = ['BS'];

/**
 * The one line table. ids: XBRL elements in fixed order; names: printed labels, used only when no id is there
 * (without spaces, leading numbering and "(손실)"). Never chosen by size. A label that names a loss (영업손실) is left
 * out: its sign is unclear.
 *   signed: may be negative in a quarter; outflow: filed with either sign; helper: only for the checks, not stored.
 * Ids without a comment were seen in a real answer (tests/fixtures/kr-dart, kr-opendart-hynix-fy2025.json).
 */
const LINES = {
  revenue: { sj: INCOME, ids: [K.REVENUE_ID], names: K.REVENUE_NAMES },
  costOfSales: { sj: INCOME, ids: ['ifrs-full_CostOfSales'], names: ['매출원가'] },
  grossProfit: { sj: INCOME, signed: true, ids: ['ifrs-full_GrossProfit'], names: ['매출총이익'] },
  operatingIncome: { sj: INCOME, signed: true, names: ['영업이익'], ids: ['dart_OperatingIncomeLoss',
    'ifrs-full_ProfitLossFromOperatingActivities'] }, // the second: not yet seen in a real answer
  netIncomeOwners: { sj: INCOME, signed: true, ids: ['ifrs-full_ProfitLossAttributableToOwnersOfParent'], // not yet seen in a real answer
    names: ['지배기업의소유주에게귀속되는당기순이익', '지배기업의소유주에게귀속되는반기순이익', '지배기업의소유주에게귀속되는분기순이익'] },
  netIncomeTotal: { sj: INCOME, signed: true, ids: ['ifrs-full_ProfitLoss'], names: ['당기순이익', '반기순이익', '분기순이익'] },
  sellingGeneralAdministrative: { sj: INCOME, ids: ['dart_TotalSellingGeneralAdministrativeExpenses'], names: ['판매비와관리비'] }, // not yet seen in a real answer
  dilutedEps: { sj: INCOME, signed: true, perShare: true, ids: ['ifrs-full_DilutedEarningsLossPerShare'], names: ['희석주당이익'] }, // not yet seen in a real answer
  operatingCashFlow: { sj: CASH, signed: true, ids: ['ifrs-full_CashFlowsFromUsedInOperatingActivities'],
    names: ['영업활동현금흐름', '영업활동으로인한현금흐름', '영업활동순현금흐름', '영업활동으로인한순현금흐름'] },
  capex: { sj: CASH, outflow: true, ids: ['ifrs-full_PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'], // not yet seen in a real answer
    names: ['유형자산의취득', '유형자산취득'] },
  intangiblesBought: { sj: CASH, outflow: true, ids: ['ifrs-full_PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities'], // not yet seen in a real answer
    names: ['무형자산의취득', '무형자산취득'] },
  dividendsPaid: { sj: CASH, outflow: true, ids: ['ifrs-full_DividendsPaidClassifiedAsFinancingActivities'], // not yet seen in a real answer
    names: ['배당금의지급', '배당금지급', '배당금의지급액', '배당금지급액'] },
  repurchases: { sj: CASH, outflow: true, ids: ['ifrs-full_PaymentsToAcquireOrRedeemEntitysShares'], // not yet seen in a real answer
    names: ['자기주식의취득', '자기주식취득'] },
  assets: { sj: BALANCE, ids: ['ifrs-full_Assets'], names: ['자산총계'] },
  currentAssets: { sj: BALANCE, ids: ['ifrs-full_CurrentAssets'], names: ['유동자산'] }, // not yet seen in a real answer
  cash: { sj: BALANCE, ids: ['ifrs-full_CashAndCashEquivalents'], names: ['현금및현금성자산'] }, // not yet seen in a real answer
  // trade receivables only; the wider "trade and other receivables" is another quantity and stays out
  receivables: { sj: BALANCE, ids: ['ifrs-full_CurrentTradeReceivables', 'dart_ShortTermTradeReceivable'], names: ['매출채권'] }, // both not yet seen in a real answer
  netPPE: { sj: BALANCE, ids: ['ifrs-full_PropertyPlantAndEquipment'], names: ['유형자산'] }, // not yet seen in a real answer
  liabilities: { sj: BALANCE, ids: ['ifrs-full_Liabilities'], names: ['부채총계'] }, // not yet seen in a real answer
  currentLiabilities: { sj: BALANCE, ids: ['ifrs-full_CurrentLiabilities'], names: ['유동부채'] }, // not yet seen in a real answer
  equityOwners: { sj: BALANCE, ids: ['ifrs-full_EquityAttributableToOwnersOfParent'], // not yet seen in a real answer
    names: ['지배기업의소유주에게귀속되는자본', '지배기업소유주지분'] },
  equityTotal: { sj: BALANCE, ids: ['ifrs-full_Equity'], names: ['자본총계'] },
  // borrowings: the separately printed parts, no total
  shortTermBorrowings: { sj: BALANCE, ids: ['ifrs-full_ShorttermBorrowings'], names: ['단기차입금'] }, // not yet seen in a real answer
  longTermBorrowingsCurrentPortion: { sj: BALANCE, ids: ['ifrs-full_CurrentPortionOfLongtermBorrowings'], names: ['유동성장기차입금', '유동성장기부채'] }, // not yet seen in a real answer
  longTermBorrowings: { sj: BALANCE, ids: ['ifrs-full_LongtermBorrowings'], names: ['장기차입금'] }, // not yet seen in a real answer
  bondsCurrentPortion: { sj: BALANCE, ids: ['ifrs-full_CurrentBondsIssuedAndCurrentPortionOfNoncurrentBondsIssued'], names: ['유동성사채'] }, // not yet seen in a real answer
  bonds: { sj: BALANCE, ids: ['ifrs-full_NoncurrentPortionOfNoncurrentBondsIssued'], names: ['사채'] }, // not yet seen in a real answer
  nonControllingEquity: { sj: BALANCE, helper: true, ids: ['ifrs-full_NoncontrollingInterests'], names: ['비지배지분'] }, // not yet seen in a real answer
  nonControllingIncome: { sj: INCOME, helper: true, ids: ['ifrs-full_ProfitLossAttributableToNoncontrollingInterests'], // not yet seen in a real answer
    names: ['비지배지분에귀속되는당기순이익', '비지배지분에귀속되는반기순이익', '비지배지분에귀속되는분기순이익'] },
};
/** Stored line -> name on reading, where lib/official-snapshot.js uses another one (its net income and equity are the parent's). */
const READ_NAMES = { netIncomeOwners: 'netIncome', equityOwners: 'equity' };
/** whole = sum of the parts inside one report; a difference withholds `lines`. */
const CHECKS = [
  { gap: 'assets-differ-from-liabilities-plus-equity', whole: 'assets', parts: ['liabilities', 'equityTotal'], lines: ['assets', 'liabilities', 'equityTotal'] },
  { gap: 'revenue-less-cost-differs-from-gross-profit', whole: 'revenue', parts: ['costOfSales', 'grossProfit'], lines: ['revenue', 'costOfSales', 'grossProfit'] },
  { gap: 'equity-parts-differ-from-total', whole: 'equityTotal', parts: ['equityOwners', 'nonControllingEquity'], lines: ['equityOwners', 'equityTotal'] },
  { gap: 'net-income-parts-differ-from-total', whole: 'netIncomeTotal', parts: ['netIncomeOwners', 'nonControllingIncome'], lines: ['netIncomeOwners', 'netIncomeTotal'] },
];

const label = (s) => String(s || '').replace(/\s+/g, '').replace(/^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩIVX0-9]+\./, '').replace(/\(손실\)/g, '');

/** Printed per-share amount -> number (decimals allowed); blank -> null; anything else throws. */
function parsePerShare(raw) {
  const t = String(raw ?? '').replace(/,/g, '').trim();
  if (t === '' || t === '-') return null;
  if (!/^-?\d+(\.\d+)?$/.test(t)) throw new Error('per-share amount unparseable');
  return Number(t);
}

const COLUMNS = { v: 'thstrm_amount', y: 'thstrm_add_amount' };
const COMPARISON = { p: 'frmtrm_amount', pq: 'frmtrm_q_amount', py: 'frmtrm_add_amount' };

/** The one set of printed columns of several rows of the same line (rows without any amount do not count), or {gap}. */
function sameColumns(rows, columns, parse) {
  let cells;
  try { cells = rows.map((r) => Object.entries(columns).map(([k, field]) => [k, parse(r[field])]).filter(([, n]) => n !== null)); } catch { return { gap: 'unreadable' }; }
  const distinct = [...new Set(cells.filter((c) => c.length).map((c) => JSON.stringify(c)))];
  return distinct.length > 1 ? { gap: 'ambiguous' } : distinct.length ? Object.fromEntries(JSON.parse(distinct[0])) : { gap: 'empty' };
}

/**
 * One line of one answer as printed: {a: account, v, y, p, pq, py} (see COLUMNS and COMPARISON, blank columns left out),
 * or {gap, a?}. Unusable comparison columns do not touch the line itself: cmp names why they are left out.
 */
function pickLine(list, def) {
  const rows = list.filter((r) => r && def.sj.includes(r.sj_div));
  let hits = [], a = null;
  for (const id of def.ids) if (!hits.length) { hits = rows.filter((r) => r.account_id === id); a = id; }
  for (const name of def.names) if (!hits.length) { hits = rows.filter((r) => label(r.account_nm) === name); a = name; }
  if (!hits.length) return { gap: 'missing' };
  if (hits.some((r) => !r.currency)) return { gap: 'currency-missing', a };
  if (hits.some((r) => r.currency !== 'KRW')) return { gap: 'currency-not-krw', a };
  const parse = def.perShare ? parsePerShare : K.parseAmount;
  const now = sameColumns(hits, COLUMNS, parse);
  if (now.gap) return { gap: now.gap, a };
  const before = sameColumns(hits, COMPARISON, parse);
  return { a, ...now, ...(!before.gap ? before : before.gap !== 'empty' && { cmp: before.gap }) };
}

/**
 * Unit the amounts were printed in, as far as the amounts show it: the largest of million, thousand and one won that
 * divides all of them. The answer itself does not name it.
 * @param {number[]} amounts amounts in won
 * @returns {number} 1000000, 1000 or 1
 */
function printedUnit(amounts) {
  return [1e6, 1e3].find((u) => amounts.every((n) => n % u === 0)) || 1;
}

/**
 * All statement lines of one fnlttSinglAcntAll answer, raw, after the checks inside the report.
 * A line of a failed check becomes {gap, raw: <the line as printed>}: no value a reader could take, but
 * the evidence stays. Never throws on the content of a row.
 * @param {object[]} list the `list` of a status-000 answer
 * @param {'CFS'|'OFS'} basis consolidated or separate statements
 * @returns {{basis:string, lines:Object<string, object>}} one entry per stored line of LINES
 */
function pickStatements(list, basis) {
  const all = {};
  for (const [name, def] of Object.entries(LINES)) all[name] = pickLine(list, def);
  // every check reads the printed amounts; only afterwards are lines withheld, so the order of the checks does not matter
  const failed = CHECKS.filter(({ whole, parts }) => ['v', 'y'].some((k) => {
    const [sum, ...rest] = [whole, ...parts].map((n) => (all[n].gap ? null : all[n][k] ?? null));
    if (sum === null || rest.includes(null)) return false;
    return Math.abs(sum - rest.reduce((x, n) => x + n, 0)) > printedUnit([sum, ...rest]);
  }));
  for (const { gap, lines } of failed) {
    for (const n of lines) if (!all[n].gap) all[n] = { gap, raw: all[n] };
  }
  // separate statements have no minority: the owners' result is the total, marked with `from`
  if (basis === 'OFS' && all.netIncomeOwners.gap === 'missing' && !all.netIncomeTotal.gap) all.netIncomeOwners = { ...all.netIncomeTotal, from: 'netIncomeTotal' };
  return { basis, lines: Object.fromEntries(Object.keys(LINES).filter((n) => !LINES[n].helper).map((n) => [n, all[n]])) };
}

const latest = (list) => (Array.isArray(list) && list.length ? list[list.length - 1] : null);
const receiptOf = (company, key) => latest((latest(company.reports[key]) || {}).confirmedBy)?.updateDate ?? null;
const startOf = (end, months) => end.slice(0, 5) + String(Number(end.slice(5, 7)) - months + 1).padStart(2, '0') + '-01';
const BEFORE = { 11012: '11013', 11014: '11012', 11011: '11014' }; // report before this one in the same year
const yearLater = (key) => Number(key.slice(0, 4)) + 1 + key.slice(4);
const differs = (a, b) => Math.abs(a - b) > printedUnit([a, b]);
const sameSource = (a, b) => a.basis === b.basis && a.account === b.account;

/** Line of the newest observation of one report in the shape lib/kr-dart-quarters.js reads, or null without a report. */
function observed(company, key, name) {
  const o = latest(company.reports[key]);
  const c = o && o.lines[name];
  if (!c) return null;
  const { a: account, v = null, y = null, gap, ...rest } = c;
  return { basis: o.basis, account: account || (c.raw && c.raw.a), ...(gap ? { gap } : { value: v, ytd: y, ...rest }) };
}

/** Year-to-date amount of a cash flow line; two different columns leave the period unclear. Outflows as amounts paid. */
function cashToDate(o, outflow) {
  if (o.gap) return o;
  if (o.value !== null && o.ytd !== null && o.value !== o.ytd) return { ...o, gap: 'cash-flow-period-unclear' };
  const ytd = o.value ?? o.ytd;
  return { ...o, ytd: outflow ? Math.abs(ytd) : ytd };
}

/**
 * Interim reports whose cash flow column cannot be the year to date: an amount paid since January cannot fall from one
 * report to the next (same basis and account). The period belongs to the column, so every cash flow line of that report
 * is withheld. A yearly amount below the nine months speaks against the nine-month report.
 */
function unclearCashReports(company) {
  const out = new Set();
  for (const [name, { outflow }] of Object.entries(LINES)) {
    if (!outflow) continue;
    for (const key of Object.keys(company.reports)) {
      const before = BEFORE[key.slice(5)] && key.slice(0, 5) + BEFORE[key.slice(5)];
      const [now, prev] = [key, before].map((k) => { const o = k && observed(company, k, name); return o && cashToDate(o, true); });
      if (now && prev && !now.gap && !prev.gap && sameSource(now, prev) && now.ytd < prev.ytd && differs(now.ytd, prev.ytd)) out.add(key.endsWith('11011') ? before : key);
    }
  }
  return out;
}

/** Comparison column of a line for the period of its own report one year earlier: {value} or {gap}. */
function yearBefore(o, name, key, toDate = false) {
  const { sj, outflow } = LINES[name];
  if (o.gap) return { value: null, gap: o.gap };
  if (o.cmp) return { value: null, gap: 'comparison-column-' + o.cmp };
  let n = toDate ? o.py : o.pq;
  if (sj === BALANCE || key.endsWith('11011')) n = o.p;
  else if (sj === CASH) {
    // frmtrm_amount of an interim cash flow row may be the whole year before: not used
    if (o.py !== undefined && o.pq !== undefined && o.py !== o.pq) return { value: null, gap: 'cash-flow-period-unclear' };
    n = o.py ?? o.pq;
  }
  return n === undefined ? { value: null, gap: 'no-comparison-column' } : { value: outflow ? Math.abs(n) : n };
}

const emptyCell = (gap, o, reports, derived = false) => ({ value: null, gap, derived, basis: (o && o.basis) || null, reports });

/** Single quarters of a cash flow line: year to date minus the previous year to date of the same year, basis and account. */
function cashQuarters(at, keys, name) {
  const out = {};
  for (const key of keys) {
    const now = at(key, name), end = K.periodEndOf(key);
    const base = { basis: now.basis, account: now.account };
    if (key.endsWith('11013')) { out[end] = now.gap ? emptyCell(now.gap, now, [key]) : { value: now.ytd, derived: false, ...base, reports: [key] }; continue; }
    const before = key.slice(0, 5) + BEFORE[key.slice(5)], prev = at(before, name);
    const gap = now.gap || (!prev ? 'no-previous-report' : prev.gap ? 'previous-' + prev.gap : prev.basis !== now.basis ? 'basis-mixed'
      : prev.account !== now.account ? 'account-mixed' : null);
    out[end] = gap ? emptyCell(gap, now, [key, before], true) : { value: now.ytd - prev.ytd, derived: true, ...base, reports: [key, before] };
  }
  return out;
}

/** Single quarters of an income line; a per-share figure has no chain and no fourth quarter, because it does not add up. */
function incomeQuarters(at, keys, name) {
  const { signed, perShare } = LINES[name];
  if (!perShare) return K.singleQuarters({ accMt: '12', reports: Object.fromEntries(keys.map((k) => [k, [at(k, name)]])) }, { signed, step: printedUnit });
  return Object.fromEntries(keys.map((key) => {
    const o = at(key, name);
    const gap = o.gap || (key.endsWith('11011') ? 'per-share-has-no-derived-quarter' : o.value === null ? 'empty-quarter-amount'
      : !key.endsWith('11013') && o.value === o.ytd && o.value !== 0 ? 'three-month-equals-ytd' : null);
    return [K.periodEndOf(key), gap ? emptyCell(gap, o, [key]) : { value: o.value, derived: false, basis: o.basis, account: o.account, reports: [key] }];
  }));
}

/**
 * Year minus nine months holds only when both stand on the same scope; nothing inside the year shows a business that was
 * taken out in between. The reports of the next year print the same months again: another amount there for the first
 * quarter, the half year or the nine months means a restatement, and the quarter is withheld (restated months are never
 * used as an operand). Only the same nine months confirm it; without them the quarter stays 'scope-unconfirmed'.
 */
function checkedFourthQuarter(cell, at, name, year) {
  if (cell.value === null) return cell;
  let confirmed = false;
  for (const [code, gap] of [['-11014', 'nine-months-restated'], ['-11012', 'half-year-restated'], ['-11013', 'first-quarter-restated']]) {
    const key = year + code, filed = at(key, name), later = at(yearLater(key), name);
    if (!filed || filed.gap || !later || !sameSource(later, filed)) continue;
    // the first quarter is its own year to date and may be printed in the three-month column only
    const toDate = code !== '-11013', own = toDate || LINES[name].sj === CASH ? filed.ytd : filed.value;
    const again = yearBefore(later, name, key, toDate);
    if (again.value === null || own === null) continue;
    if (differs(again.value, own)) return emptyCell(gap, cell, [...cell.reports, yearLater(key)], true);
    if (code === '-11014') confirmed = true;
  }
  return confirmed ? cell : { ...cell, note: 'scope-unconfirmed' };
}

/** Operating cash flow minus PPE purchases of the same row; without both a gap that names the one that is missing. */
function freeCashFlow({ operatingCashFlow: ocf, capex }) {
  const gap = ocf.gap ? 'operatingCashFlow:' + ocf.gap : capex.gap ? 'capex:' + capex.gap : null;
  const note = ocf.note || capex.note;
  return { value: gap ? null : ocf.value - capex.value, ...(gap ? { gap } : { account: ocf.account + ' - ' + capex.account }), derived: true, basis: ocf.basis,
    ...(note && { note }), start: ocf.start, end: ocf.end, receipts: [...new Set([...ocf.receipts, ...capex.receipts])] };
}

/**
 * Single quarters, fiscal years and balance dates of one firm, newest first. Line names as in lib/official-snapshot.js;
 * netIncome and equity are the owners' share, netIncomeTotal and equityTotal include minorities.
 * Cell: {value, derived, basis, account, start, end, receipts, gap?, note?, from?, yearContradicted?}; value null has a gap.
 *   - value is the figure of the period's own report. When the report one year later prints another one for the same
 *     period (beyond rounding), asFirstFiled and asRestated {value, report, receipts} stand next to it.
 *   - yearBefore and growth (per cent) compare the two columns of the SAME report, never two reports. A derived quarter
 *     has no such column: a named gap. On the balance sheet yearBefore is the previous fiscal year end, without growth.
 *   - Q4 = year minus nine months, see checkedFourthQuarter. A figure from two bases or two accounts is a gap.
 *   - SIGN: capex, intangiblesBought, dividendsPaid and repurchases are positive amounts paid here, whatever was filed.
 * December fiscal years only.
 * @param {object} company firm of the statement store ({reports: {key: [obs...]}})
 * @param {{accMt:string, yearEnd?:object}} firm the same firm of the revenue store, which holds the fiscal year end
 * @returns {{status:string, quarters:object[], years:object[], balance:object[]}} status 'ok' or why there are no rows
 */
function readStatements(company, firm) {
  const none = (status) => ({ status, quarters: [], years: [], balance: [] });
  if (!company || !firm) return none('not-fetched');
  if (firm.accMt !== '12') return none('non-december-fy');
  if (firm.yearEnd) return none('fiscal-year-end-changed');
  const keys = Object.keys(company.reports).sort((a, b) => (K.periodEndOf(a) < K.periodEndOf(b) ? 1 : -1));
  const unclear = unclearCashReports(company);
  const at = (key, name) => {
    const o = observed(company, key, name);
    if (!o || LINES[name].sj !== CASH) return o;
    return cashToDate(unclear.has(key) && !o.gap ? { ...o, gap: 'cash-flow-period-unclear' } : o, LINES[name].outflow);
  };
  const names = (balance) => Object.keys(LINES).filter((n) => !LINES[n].helper && (LINES[n].sj === BALANCE) === balance);
  const receipts = (list) => list.map((k) => receiptOf(company, k)).filter(Boolean);

  const finish = ({ reports, ...c }, name, key, months) => {
    const end = K.periodEndOf(key), o = at(key, name);
    const out = { ...c, ...(months && { start: startOf(end, months) }), end, receipts: receipts(reports), ...(o.from && c.value !== null && { from: o.from }) };
    if (c.value === null) return out;
    if (c.derived) return { ...out, growth: { value: null, gap: 'derived-quarter-has-no-comparison-column' } };
    const prior = yearBefore(o, name, key), later = at(yearLater(key), name);
    out.yearBefore = { ...prior, column: 'comparison column of the same report' };
    if (!months) return out;
    out.growth = prior.value === null ? { value: null, gap: prior.gap } : prior.value > 0 ? { value: (c.value / prior.value - 1) * 100 } : { value: null, gap: 'year-before-not-positive' };
    const again = later && sameSource(later, o) ? yearBefore(later, name, key) : { value: null };
    if (again.value !== null && differs(again.value, c.value)) {
      out.asFirstFiled = c.value;
      out.asRestated = { value: again.value, report: yearLater(key), receipts: receipts([yearLater(key)]) };
    }
    return out;
  };
  const printed = (key, name) => {
    const o = at(key, name), value = LINES[name].sj === CASH ? o.ytd : o.value;
    return o.gap || value === null ? emptyCell(o.gap || 'empty', o, [key]) : { value, derived: false, basis: o.basis, account: o.account, reports: [key] };
  };
  const row = (key, months, cellOf) => ({ end: K.periodEndOf(key),
    ...Object.fromEntries(names(!months).map((n) => [READ_NAMES[n] || n, finish(cellOf(n), n, key, months)])) });
  const flow = (key, months, cellOf) => { const r = row(key, months, cellOf); return { ...r, freeCashFlow: freeCashFlow(r) }; };

  const single = Object.fromEntries(names(false).map((n) => [n, (LINES[n].sj === CASH ? cashQuarters : incomeQuarters)(at, keys, n)]));
  return {
    status: 'ok',
    quarters: keys.map((key) => flow(key, 3, (n) => {
      const c = single[n][K.periodEndOf(key)];
      return key.endsWith('11011') ? checkedFourthQuarter(c, at, n, key.slice(0, 4)) : c;
    })),
    years: keys.filter((k) => k.endsWith('11011')).map((key) => flow(key, 12, (n) => printed(key, n))),
    balance: keys.map((key) => row(key, 0, (n) => printed(key, n))),
  };
}

module.exports = { LINES, READ_NAMES, CHECKS, printedUnit, pickStatements, readStatements };
