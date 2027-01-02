'use strict';
/**
 * lib/kr-dart-statements.js — pure helpers for the second OpenDART shadow store: the lines of income statement, cash
 * flow and balance sheet with their comparison columns, from the same fnlttSinglAcntAll answers as the revenue store.
 * Written by scripts/fetch-kr-dart-quarters.js, counted by scripts/kr-dart-shadow-report.js.
 *
 * SHADOW: no scoring, export or board file reads it (guard: tests/kr-dart-statements.test.js).
 *
 * Source facts (see also lib/kr-dart-quarters.js; what is not proven stands in ASSUMPTIONS and unprovenIds()):
 *   - Income statement: thstrm_amount = three months in an interim report, the year in the annual report;
 *     thstrm_add_amount = year to date.
 *   - Cash flow: the guide does not name the period of an interim column. A half-year or Q3 report has to prove it itself:
 *     cash at the beginning of the period = cash at the previous fiscal year end on its own balance sheet, so the column
 *     runs from 1 January. Without that proof its cash flow lines are 'cash-flow-period-unproven' (see periodGap).
 *   - Comparison columns: frmtrm_q_amount and frmtrm_add_amount (three months and year to date of the year before) in an
 *     interim report, frmtrm_amount in the annual report; on the balance sheet frmtrm_amount = previous fiscal year end.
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

// Rows that buy something, tested on "label id". A purchase row counts as part of a line unless it is certainly something
// else, so an unknown one is a gap; an increase (증가) counts only with a word of the line itself, because most are loans or deposits.
const BUYS = /취득|매입|구입|Purchase|Acqui/;
const PLANT = /유형자산|유[·ㆍ]?무형|토지|건물|구축물|기계|차량|공구|기구|비품|집기|시설|설비|금형|선박|항공기|건설중|PropertyPlant|PurchaseOf(Land|Building|Structure|Machinery|Vehicle|Tool|Fixture|OfficeEquipment|ConstructionInProgress)/;
const INTANGIBLE = /무형자산|영업권|개발비|개발중|산업재산권|특허권|저작권|소프트웨어|회원권|Intangible|Goodwill|PurchaseOf(Development|IndustrialProperty|Patent|Software|ComputerSoftware|Membership)/;
const ELSE = /금융자산|금융상품|파생상품|투자자산|투자부동산|증권|주식|우선주|출자|사채|국공채|채권|예금|보증금|대여금|종속기업|종속회사|관계기업|관계회사|공동기업|사업결합|사업양수|비지배지분|사용권자산|매입채무|재고자산|Financial|Securities|InvestmentProperty|EquityMethod|Subsidiar|Associate|JointVenture|Business|EntitysShares|TreasuryS|Rightofuse|Inventor/;
const buys = (mine, known) => (text) => (BUYS.test(text) || (mine.test(text) && text.includes('증가'))) && (mine.test(text) || !known.some((k) => k.test(text)));

/**
 * The one line table. ids: XBRL elements, the first one present names the account; names: printed labels as label() writes
 * them, used without an id and as a cross check beside one. Never chosen by size.
 *   signed: may be negative; outflow: filed with either sign; parts: another cash flow row that may be part of the line;
 *   helper: only for the checks, not stored; proof: stored, but no line on reading.
 */
const LINES = {
  revenue: { sj: INCOME, ids: [K.REVENUE_ID], names: K.REVENUE_NAMES },
  costOfSales: { sj: INCOME, ids: ['ifrs-full_CostOfSales'], names: ['매출원가'] },
  grossProfit: { sj: INCOME, signed: true, ids: ['ifrs-full_GrossProfit'], names: ['매출총이익'] },
  operatingIncome: { sj: INCOME, signed: true, ids: ['dart_OperatingIncomeLoss', 'ifrs-full_ProfitLossFromOperatingActivities'], names: ['영업이익'] },
  netIncomeOwners: { sj: INCOME, signed: true, ids: ['ifrs-full_ProfitLossAttributableToOwnersOfParent'], names: ['지배기업의소유주에게귀속되는당기순이익'] },
  netIncomeTotal: { sj: INCOME, signed: true, ids: ['ifrs-full_ProfitLoss'], names: ['당기순이익'] },
  sellingGeneralAdministrative: { sj: INCOME, ids: ['dart_TotalSellingGeneralAdministrativeExpenses'], names: ['판매비와관리비', '판매비및관리비', '판매비및일반관리비'] },
  dilutedEps: { sj: INCOME, signed: true, perShare: true, ids: ['ifrs-full_DilutedEarningsLossPerShare'], names: ['희석주당이익'] },
  operatingCashFlow: { sj: CASH, signed: true, ids: ['ifrs-full_CashFlowsFromUsedInOperatingActivities'],
    names: ['영업활동현금흐름', '영업활동으로인한현금흐름', '영업활동순현금흐름', '영업활동으로인한순현금흐름'] },
  capex: { sj: CASH, outflow: true, ids: ['ifrs-full_PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'], names: ['유형자산의취득', '유형자산취득'],
    parts: buys(PLANT, [INTANGIBLE, ELSE]) },
  intangiblesBought: { sj: CASH, outflow: true, ids: ['ifrs-full_PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities'], names: ['무형자산의취득', '무형자산취득'],
    parts: buys(INTANGIBLE, [PLANT, ELSE]) },
  dividendsPaid: { sj: CASH, outflow: true, ids: ['ifrs-full_DividendsPaidClassifiedAsFinancingActivities'], names: ['배당금의지급', '배당금지급', '배당금의지급액', '배당금지급액'],
    parts: (text) => /배당.*지급|DividendsPaid/.test(text) },
  repurchases: { sj: CASH, outflow: true, ids: ['ifrs-full_PaymentsToAcquireOrRedeemEntitysShares'], names: ['자기주식의취득', '자기주식취득'],
    parts: (text) => /(자기주식|자사주).*(취득|매입|신탁)|(Purchase|Acqui).*(TreasuryS|EntitysShares)/.test(text) },
  openingCash: { sj: CASH, proof: true, ids: ['dart_CashAndCashEquivalentsAtBeginningOfPeriodCf'], names: ['기초현금및현금성자산', '기초의현금및현금성자산'] },
  assets: { sj: BALANCE, ids: ['ifrs-full_Assets'], names: ['자산총계'] },
  currentAssets: { sj: BALANCE, ids: ['ifrs-full_CurrentAssets'], names: ['유동자산'] },
  cash: { sj: BALANCE, ids: ['ifrs-full_CashAndCashEquivalents'], names: ['현금및현금성자산'] },
  // trade receivables only; the wider "trade and other receivables" is another quantity and stays out
  receivables: { sj: BALANCE, ids: ['ifrs-full_CurrentTradeReceivables', 'dart_ShortTermTradeReceivable'], names: ['매출채권'] },
  netPPE: { sj: BALANCE, ids: ['ifrs-full_PropertyPlantAndEquipment'], names: ['유형자산'] },
  liabilities: { sj: BALANCE, ids: ['ifrs-full_Liabilities'], names: ['부채총계'] },
  currentLiabilities: { sj: BALANCE, ids: ['ifrs-full_CurrentLiabilities'], names: ['유동부채'] },
  equityOwners: { sj: BALANCE, signed: true, ids: ['ifrs-full_EquityAttributableToOwnersOfParent'], names: ['지배기업의소유주에게귀속되는자본', '지배기업소유주지분'] },
  equityTotal: { sj: BALANCE, signed: true, ids: ['ifrs-full_Equity'], names: ['자본총계'] },
  // borrowings: the separately printed parts, no total
  shortTermBorrowings: { sj: BALANCE, ids: ['ifrs-full_ShorttermBorrowings'], names: ['단기차입금'] },
  longTermBorrowingsCurrentPortion: { sj: BALANCE, ids: ['ifrs-full_CurrentPortionOfLongtermBorrowings'], names: ['유동성장기차입금'] },
  longTermBorrowings: { sj: BALANCE, ids: ['ifrs-full_LongtermBorrowings'], names: ['장기차입금'] },
  // the element holds short bonds and the current portion of long ones; no label says both
  currentBonds: { sj: BALANCE, ids: ['ifrs-full_CurrentBondsIssuedAndCurrentPortionOfNoncurrentBondsIssued'], names: [] },
  nonCurrentBonds: { sj: BALANCE, ids: ['ifrs-full_NoncurrentPortionOfNoncurrentBondsIssued'], names: ['사채'] },
  nonControllingEquity: { sj: BALANCE, helper: true, signed: true, ids: ['ifrs-full_NoncontrollingInterests'], names: ['비지배지분'] },
  nonControllingIncome: { sj: INCOME, helper: true, signed: true, ids: ['ifrs-full_ProfitLossAttributableToNoncontrollingInterests'], names: ['비지배지분에귀속되는당기순이익'] },
};
/** Ids found in a recorded real answer (tests/fixtures/kr-dart, kr-opendart-hynix-fy2025.json); every other one is from the taxonomy as remembered. */
const SEEN_IDS = ['ifrs-full_Revenue', 'ifrs-full_CostOfSales', 'ifrs-full_GrossProfit', 'dart_OperatingIncomeLoss', 'ifrs-full_ProfitLoss',
  'ifrs-full_CashFlowsFromUsedInOperatingActivities', 'ifrs-full_Assets', 'ifrs-full_Equity'];
/** What this store takes for granted; written into the store and the report. */
const ASSUMPTIONS = [
  'cash flow: a first-quarter column runs from 1 January; half-year and Q3 columns only count when the opening cash of the report proves it',
  'cash flow: the comparison columns cover the same months of the year before as the columns of the report itself',
  'the printed unit is the largest of 1, 1,000 and 1,000,000 won that divides an amount; one unit counts as rounding',
  'a fiscal year has twelve months unless the report names it the first term; the term number is read from thstrm_nm',
  'purchases, dividends and repurchases: another row that buys or pays the same is found by words and ids nobody has checked on a real cash flow statement',
  'account ids under unprovenIds are not yet seen in a recorded real answer; printed labels used without an id are not proven either',
];
/** Stored line -> name on reading, where lib/official-snapshot.js (branch amtlich/gesamt) uses another one; both are the parent's share. */
const READ_NAMES = { netIncomeOwners: 'netIncome', equityOwners: 'equity' };
/** whole = sum of the parts inside one report; a difference withholds `lines`, in the comparison columns only their comparison. */
const CHECKS = [
  { gap: 'assets-differ-from-liabilities-plus-equity', whole: 'assets', parts: ['liabilities', 'equityTotal'], lines: ['assets', 'liabilities', 'equityTotal'] },
  { gap: 'revenue-less-cost-differs-from-gross-profit', whole: 'revenue', parts: ['costOfSales', 'grossProfit'], lines: ['revenue', 'costOfSales', 'grossProfit'] },
  { gap: 'equity-parts-differ-from-total', whole: 'equityTotal', parts: ['equityOwners', 'nonControllingEquity'], lines: ['equityOwners', 'equityTotal'] },
  { gap: 'net-income-parts-differ-from-total', whole: 'netIncomeTotal', parts: ['netIncomeOwners', 'nonControllingIncome'], lines: ['netIncomeOwners', 'netIncomeTotal'] },
];

/**
 * The account ids of LINES that no recorded real answer holds, so nobody has checked their spelling or meaning.
 * @returns {Object<string, string[]>} line -> ids
 */
function unprovenIds() {
  return Object.fromEntries(Object.entries(LINES).map(([n, { ids }]) => [n, ids.filter((id) => !SEEN_IDS.includes(id))]).filter(([, ids]) => ids.length));
}

/** Printed label without spaces, leading numbering and "(손실)"; the quarter's and half year's net income by its yearly name. */
const label = (s) => String(s || '').replace(/\s+/g, '').replace(/^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩIVX0-9]+\./, '').replace(/\([△▲-]?손실\)/g, '').replace(/(분기|반기)순/, '당기순');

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
 * or {gap, a?, raw?}. Rows that contradict or split the line are a gap, never a choice. Unusable comparison columns do
 * not touch the line itself: cmp names why they do not count.
 */
function pickLine(list, def) {
  const rows = list.filter((r) => r && def.sj.includes(r.sj_div));
  const named = rows.filter((r) => def.names.includes(label(r.account_nm)));
  const id = def.ids.find((i) => rows.some((r) => r.account_id === i));
  // the label on an element that is not in the table: a wider or narrower quantity, or an id nobody has checked yet
  const other = !id && named.find((r) => /^(ifrs|dart)/.test(r.account_id));
  if (other) return { gap: 'label-on-other-id', a: other.account_id };
  const hits = [...new Set([...rows.filter((r) => def.ids.includes(r.account_id)), ...named])];
  if (!hits.length) return { gap: 'missing' };
  const a = id || label(hits[0].account_nm);
  // the right element under a label that names more than the line ("trade and other receivables")
  if (hits.some((r) => !named.includes(r) && /및|기타|[·ㆍ]/.test(label(r.account_nm).replace('현금및현금성자산', '')))) return { gap: 'label-names-more', a };
  if (hits.some((r) => !r.currency)) return { gap: 'currency-missing', a };
  if (hits.some((r) => r.currency !== 'KRW')) return { gap: 'currency-not-krw', a };
  const parse = def.perShare ? parsePerShare : K.parseAmount;
  const now = sameColumns(hits, COLUMNS, parse);
  if (now.gap) return { gap: now.gap, a };
  const negative = (columns) => !def.signed && !def.outflow && Object.values(columns).some((n) => n < 0);
  const before = sameColumns(hits, COMPARISON, parse);
  const cmp = before.gap ? before.gap !== 'empty' && before.gap : negative(before) && 'negative-amount';
  const line = { a, ...now, ...(!before.gap && before), ...(cmp && { cmp }) };
  const part = def.parts && rows.find((r) => !hits.includes(r) && def.parts(label(r.account_nm) + ' ' + r.account_id) && /[1-9]/.test(r.thstrm_amount + ' ' + r.thstrm_add_amount));
  const gap = hits.some((r) => label(r.account_nm).includes('손실')) ? 'sign-unclear' // a label that names a loss
    : negative(now) ? 'negative-amount'
      : part ? 'printed-in-parts' : null;
  return gap ? { gap, ...(gap === 'printed-in-parts' && { part: label(part.account_nm) || part.account_id }), raw: line } : line;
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
/** Amounts of several reports: the coarsest of their units (a zero has none). */
const coarsestUnit = (amounts) => Math.max(1, ...amounts.filter((n) => n).map((n) => printedUnit([n])));

/**
 * All statement lines of one fnlttSinglAcntAll answer, raw, after the checks inside the report.
 * A line of a failed check becomes {gap, raw: <the line as printed>}: no value a reader could take, but
 * the evidence stays. Never throws on the content of a row.
 * @param {object[]} list the `list` of a status-000 answer
 * @param {'CFS'|'OFS'} basis consolidated or separate statements
 * @returns {{basis:string, term?:number, lines:Object<string, object>}} one entry per stored line of LINES; term = number of
 *   the fiscal year ("제 78 기" -> 78), left out when the rows do not show one number
 */
function pickStatements(list, basis) {
  const all = {};
  for (const [name, def] of Object.entries(LINES)) all[name] = pickLine(list, def);
  // every check reads the printed amounts; only afterwards are lines withheld, so the order of the checks does not matter
  const failed = (columns) => CHECKS.filter(({ whole, parts }) => columns.some((k) => {
    const [sum, ...rest] = [whole, ...parts].map((n) => (all[n].gap ? null : all[n][k] ?? null));
    if (sum === null || rest.includes(null)) return false;
    return Math.abs(sum - rest.reduce((x, n) => x + n, 0)) > printedUnit([sum, ...rest]);
  }));
  const own = failed(Object.keys(COLUMNS)), before = failed(Object.keys(COMPARISON));
  for (const { gap, lines } of before) for (const n of lines) if (!all[n].gap) all[n] = { ...all[n], cmp: gap };
  for (const { gap, lines } of own) for (const n of lines) if (!all[n].gap) all[n] = { gap, raw: all[n] };
  // separate statements have no minority: the owners' result is the total, marked with `from`
  if (basis === 'OFS' && all.netIncomeOwners.gap === 'missing' && !all.netIncomeTotal.gap) all.netIncomeOwners = { ...all.netIncomeTotal, from: 'netIncomeTotal' };
  const terms = new Set(list.map((r) => (/제\s*(\d+)\s*\(?[^\d)]*\)?\s*기/.exec((r && r.thstrm_nm) || '') || [])[1]).filter(Boolean));
  return { basis, ...(terms.size === 1 && { term: Number([...terms][0]) }), lines: Object.fromEntries(Object.keys(LINES).filter((n) => !LINES[n].helper).map((n) => [n, all[n]])) };
}

const latest = (list) => (Array.isArray(list) && list.length ? list[list.length - 1] : null);
const receiptOf = (company, key) => latest((latest(company.reports[key]) || {}).confirmedBy)?.updateDate ?? null;
const startOf = (end, months) => end.slice(0, 5) + String(Number(end.slice(5, 7)) - months + 1).padStart(2, '0') + '-01';
const BEFORE = { 11012: '11013', 11014: '11012', 11011: '11014' }; // report before this one in the same year
const previousKey = (key) => key.slice(0, 5) + BEFORE[key.slice(5)];
const yearLater = (key) => Number(key.slice(0, 4)) + 1 + key.slice(4);
/** Two printings of one amount differ by more than one unit of the coarser one; a per-share figure has no unit. */
const differs = (a, b, perShare) => (perShare ? a !== b : Math.abs(a - b) > coarsestUnit([a, b]));
const sameSource = (a, b) => a.basis === b.basis && a.account === b.account;

/**
 * Why the cash flow column of a half-year or Q3 report is not proven to run from 1 January, or null: the opening cash in
 * the same column has to be the cash at the previous fiscal year end on the balance sheet of the same report. A firm whose
 * cash flow statement counts other cash than its balance sheet line (overdrafts, cash held for sale) fails here as well.
 */
function periodGap({ lines }, key, column) {
  if (!/-110(12|14)$/.test(key)) return null;
  const { openingCash = {}, cash = {} } = lines, opening = openingCash[column], yearEnd = cash.p;
  if ((!openingCash.a && !openingCash.raw) || openingCash.gap === 'label-on-other-id') return 'cash-flow-period-unproven:opening-cash-not-found';
  if (!opening || yearEnd === undefined) return 'cash-flow-period-unproven';
  return differs(opening, yearEnd) ? 'cash-flow-period-unproven:opening-cash-differs' : null;
}

/**
 * Line of one observation in the shape lib/kr-dart-quarters.js reads: {basis, account, value, ytd, p?, pq?, py?, cmp?} or
 * {basis, account, gap}. A cash flow line has its amount in ytd, outflows as amounts paid.
 */
function lineOf(o, key, name) {
  const { a, v = null, y = null, gap, raw, part, ...rest } = o.lines[name] || { gap: 'line-not-read' }; // stored before the line was in LINES
  const base = { basis: o.basis, account: a || (raw && raw.a) };
  if (gap) return { ...base, gap, ...(part && { part }) };
  // founded during the year: the figure may cover less than twelve months
  if (o.term === 1 && key.endsWith('11011') && LINES[name].sj !== BALANCE) return { ...base, gap: 'first-term-may-be-short' };
  if (LINES[name].sj !== CASH) return { ...base, value: v, ytd: y, ...rest };
  const why = v !== null && y !== null && v !== y ? 'cash-flow-period-unclear' : periodGap(o, key, v !== null ? 'v' : 'y');
  return why ? { ...base, gap: why } : { ...base, value: v, ytd: LINES[name].outflow ? Math.abs(v ?? y) : v ?? y, ...rest };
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
  } else if (!key.endsWith('11013') && o.pq && o.pq === o.py) return { value: null, gap: 'comparison-three-month-equals-ytd' };
  return n === undefined ? { value: null, gap: 'no-comparison-column' } : { value: outflow ? Math.abs(n) : n };
}

const emptyCell = (gap, o, reports, derived = false) => ({ value: null, gap, ...(o && o.gap === gap && o.part && { part: o.part }), derived, basis: (o && o.basis) || null, reports });

/**
 * Why two cash flow reports of one year must not be subtracted, or null. Cash flow is printed only as year to date, so
 * the revenue of the same two reports (the caller has compared their basis) has to show that nothing left or joined the scope in between: previous
 * year to date + three months = this year to date, up to one printed unit.
 */
function scopeGap(at, key) {
  const now = at(key, 'revenue'), prev = at(previousKey(key), 'revenue');
  const before = prev && !prev.gap && (prev.ytd ?? (key.endsWith('11012') ? prev.value : null));
  if (!now || now.gap || !Number.isFinite(before) || now.account !== prev.account || now.value === null || !now.ytd) return 'scope-unchecked-in-year';
  return Math.abs(before + now.value - now.ytd) > coarsestUnit([before, now.value, now.ytd]) ? 'scope-changed-in-year' : null;
}

/** Single quarters of a cash flow line: year to date minus the previous year to date of the same year, basis and account. */
function cashQuarters(at, keys, name) {
  const out = {};
  for (const key of keys) {
    const now = at(key, name), end = K.periodEndOf(key);
    const base = { basis: now.basis, account: now.account };
    if (key.endsWith('11013')) { out[end] = now.gap ? emptyCell(now.gap, now, [key]) : { value: now.ytd, derived: false, ...base, reports: [key] }; continue; }
    const before = previousKey(key), prev = at(before, name);
    const gap = now.gap || (!prev ? 'no-previous-report' : prev.gap ? 'previous-' + prev.gap : prev.basis !== now.basis ? 'basis-mixed'
      : prev.account !== now.account ? 'account-mixed'
        : LINES[name].outflow && now.ytd < prev.ytd ? 'paid-amount-falls-in-year'
          : key.endsWith('11011') ? null : scopeGap(at, key)); // the annual report prints no three months: see checkedScope
    out[end] = gap ? emptyCell(gap, now, [key, before], true) : { value: now.ytd - prev.ytd, derived: true, ...base, reports: [key, before] };
  }
  return out;
}

/** Single quarters of an income line; a per-share figure has no chain and no fourth quarter, because it does not add up. */
function incomeQuarters(at, keys, name) {
  const { signed, perShare } = LINES[name];
  if (!perShare) return K.singleQuarters({ accMt: '12', reports: Object.fromEntries(keys.map((k) => [k, [at(k, name)]])) }, { signed, step: coarsestUnit, scopeChecked: true });
  return Object.fromEntries(keys.map((key) => {
    const o = at(key, name);
    const gap = o.gap || (key.endsWith('11011') ? 'per-share-has-no-derived-quarter' : o.value === null ? 'empty-quarter-amount' : !key.endsWith('11013') && o.ytd === null ? 'no-year-to-date'
      : !key.endsWith('11013') && o.value === o.ytd && o.value !== 0 ? 'three-month-equals-ytd' : null);
    return [K.periodEndOf(key), gap ? emptyCell(gap, o, [key]) : { value: o.value, derived: false, basis: o.basis, account: o.account, reports: [key] }];
  }));
}

const RESTATED = { 11014: 'nine-months-restated', 11012: 'half-year-restated', 11013: 'first-quarter-restated' };
/**
 * A subtracted quarter holds only when both amounts stand on the same scope. The reports of the next year print the same
 * months again: another amount there for a part of the quarter means a restatement, and the quarter is withheld (restated
 * months are never used as an operand). Year minus nine months is a value only once the same nine months were printed
 * again; until then 'scope-unconfirmed', with the difference in `computed`.
 */
function checkedScope(cell, at, name, key) {
  if (cell.value === null || !cell.derived) return cell;
  const code = key.slice(5), annual = code === '11011';
  let confirmed = false;
  for (const part of annual ? ['11014', '11012', '11013'] : [code, BEFORE[code]]) {
    const partKey = key.slice(0, 5) + part, filed = at(partKey, name), later = at(yearLater(partKey), name);
    if (!filed || filed.gap || !later || !sameSource(later, filed)) continue;
    // the first quarter is its own year to date and may be printed in the three-month column only
    const toDate = part !== '11013', own = toDate || LINES[name].sj === CASH ? filed.ytd : filed.value;
    const again = yearBefore(later, name, partKey, toDate);
    if (again.value === null || own === null) continue;
    if (differs(again.value, own)) return emptyCell(RESTATED[part], cell, [...cell.reports, yearLater(partKey)], true);
    if (part === '11014') confirmed = true;
  }
  return !annual || confirmed ? cell : { ...cell, value: null, gap: 'scope-unconfirmed', computed: cell.value };
}

/** Operating cash flow minus PPE purchases of the same row; without both a gap that names the one that is missing. */
function freeCashFlow({ operatingCashFlow: ocf, capex }) {
  const gap = ocf.gap ? 'operatingCashFlow:' + ocf.gap : capex.gap ? 'capex:' + capex.gap : null;
  return { value: gap ? null : ocf.value - capex.value, ...(gap ? { gap } : { account: ocf.account + ' - ' + capex.account }), derived: true, basis: ocf.basis,
    start: ocf.start, end: ocf.end, receipts: [...new Set([...ocf.receipts, ...capex.receipts])] };
}

/**
 * Single quarters, fiscal years and balance dates of one firm, newest first. Line names as in lib/official-snapshot.js
 * (branch amtlich/gesamt); netIncome and equity are the owners' share, netIncomeTotal and equityTotal include minorities.
 * Cell: {value, derived, basis, account, start, end, receipts, gap?, part?, computed?, from?, yearContradicted?}; value null has a gap.
 *   - value is the figure of the period's own report, in its newest filing. firstSeen stands next to it when the first
 *     observation in the store (it may already be an amendment) had another amount or the report one year later prints another one (beyond rounding); the latter also gives
 *     asRestated {value, report, receipts}.
 *   - yearContradicted marks every quarter and the year of an income line whose reports contradict each other, and earnings per
 *     share by the net income of that year; the values stay as filed.
 *   - The first term may be shorter than a year: no year figure, no Q4, and in the second term no comparison with it.
 *   - yearBefore and growth (per cent) compare the two columns of the SAME report, never two reports. A derived quarter
 *     has no such column: a named gap. On the balance sheet yearBefore is the previous fiscal year end, without growth.
 *   - Derived quarters: see cashQuarters and checkedScope. A figure from two bases or two accounts is a gap.
 *   - SIGN: capex, intangiblesBought, dividendsPaid and repurchases are positive amounts paid here, whatever was filed.
 * December fiscal years only.
 * @param {object} company firm of the statement store ({reports: {key: [obs...]}})
 * @param {{accMt:string, yearEnd?:object}} firm the same firm of the revenue store, which holds the fiscal year end
 * @returns {{status:string, quarters:object[], years:object[], balance:object[]}} status 'ok' or why there are no rows
 */
function readStatements(company, firm) {
  const none = (status) => ({ status, quarters: [], years: [], balance: [] });
  if (!firm) return none('not-fetched');
  if (firm.accMt !== '12') return none('non-december-fy');
  if (firm.yearEnd) return none('fiscal-year-end-changed');
  if (!company) return none('not-fetched');
  const keys = Object.keys(company.reports).sort((a, b) => (K.periodEndOf(a) < K.periodEndOf(b) ? 1 : -1));
  const at = (key, name) => { const o = latest(company.reports[key]); return o && lineOf(o, key, name); };
  const amountOf = (o, name) => (LINES[name].sj === CASH ? o.ytd : o.value);
  const names = (balance) => Object.keys(LINES).filter((n) => !LINES[n].helper && !LINES[n].proof && (LINES[n].sj === BALANCE) === balance);
  const receipts = (list) => list.map((k) => receiptOf(company, k)).filter(Boolean);

  const single = Object.fromEntries(names(false).map((n) => [n, (LINES[n].sj === CASH ? cashQuarters : incomeQuarters)(at, keys, n)]));
  const contradicted = (name, key) => (LINES[name].perShare ? ['netIncomeOwners', 'netIncomeTotal'] : [name])
    .some((n) => Object.entries(single[n]).some(([end, c]) => end.slice(0, 4) === key.slice(0, 4) && c.yearContradicted));

  const finish = ({ reports, ...c }, name, key, months) => {
    const end = K.periodEndOf(key), o = at(key, name), { perShare } = LINES[name];
    const out = { ...c, ...(months && { start: startOf(end, months) }), end, receipts: receipts(reports), ...(o.from && c.value !== null && { from: o.from }),
      ...(months && contradicted(name, key) && { yearContradicted: true }) };
    if (c.value === null) return out;
    if (c.derived) return { ...out, growth: { value: null, gap: 'derived-quarter-has-no-comparison-column' } };
    const { term } = latest(company.reports[key]), short = !months ? null : term <= 2 ? 'year-before-may-be-short' : months === 12 && !term ? 'term-unread' : null;
    const prior = short ? { value: null, gap: short } : yearBefore(o, name, key), later = at(yearLater(key), name);
    out.yearBefore = { ...prior, column: 'comparison column of the same report', ...(!months && { end: Number(key.slice(0, 4)) - 1 + '-12-31' }) };
    if (!months) return out;
    out.growth = prior.value === null ? { value: null, gap: prior.gap } : prior.value > 0 ? { value: (c.value / prior.value - 1) * 100 } : { value: null, gap: 'year-before-not-positive' };
    const first = amountOf(company.reports[key].map((x) => lineOf(x, key, name)).find((x) => !x.gap && sameSource(x, o) && amountOf(x, name) !== null), name);
    const again = later && sameSource(later, o) ? yearBefore(later, name, key) : { value: null };
    const restated = again.value !== null && differs(again.value, c.value, perShare);
    if (restated || differs(first, c.value, perShare)) out.firstSeen = first;
    if (restated) out.asRestated = { value: again.value, report: yearLater(key), receipts: receipts([yearLater(key)]) };
    return out;
  };
  const printed = (key, name) => {
    const o = at(key, name), value = o.gap ? null : amountOf(o, name);
    return value === null ? emptyCell(o.gap || 'empty', o, [key]) : { value, derived: false, basis: o.basis, account: o.account, reports: [key] };
  };
  const row = (key, months, cellOf) => ({ end: K.periodEndOf(key),
    ...Object.fromEntries(names(!months).map((n) => [READ_NAMES[n] || n, finish(cellOf(n), n, key, months)])) });
  const flow = (key, months, cellOf) => { const r = row(key, months, cellOf); return { ...r, freeCashFlow: freeCashFlow(r) }; };

  return {
    status: 'ok',
    quarters: keys.map((key) => flow(key, 3, (n) => checkedScope(single[n][K.periodEndOf(key)], at, n, key))),
    years: keys.filter((k) => k.endsWith('11011')).map((key) => flow(key, 12, (n) => printed(key, n))),
    balance: keys.map((key) => row(key, 0, (n) => printed(key, n))),
  };
}

module.exports = { LINES, SEEN_IDS, ASSUMPTIONS, READ_NAMES, CHECKS, unprovenIds, printedUnit, pickStatements, readStatements };
