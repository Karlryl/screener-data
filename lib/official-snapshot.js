'use strict';
/**
 * lib/official-snapshot.js: the one loader of plan 4.8 (W17 step s0a, part 2). SHADOW: no scoring or export program
 * calls it yet (tests/official-snapshot.test.js).
 *
 * It takes a stored snapshot apart by the class list (lib/snapshot-field-classes.js): price data, estimates and technical
 * fields are carried over, every company field is emptied first and then filled only from official records. No company
 * field of the input is read, not even to compare, choose or refuse. What stays empty has a named reason.
 *
 * It calculates no key figure of its own. A sum, growth rate or margin of the store is taken over only when it follows
 * again from the labelled figures of the same record; that is also where its label comes from.
 */
const { fieldClasses, normalizePath } = require('./snapshot-field-classes.js');
const { STAMP, BASIS } = require('./official-record.js');
const { exitTable } = require('./sec-business-exits.js');
/** Businesses that left a firm, by CIK (configs/sec-business-exits.json); a wrong row throws here. */
const { proofFault, LINES: PROVEN_LINES } = require('./sec-quarter-proof.js');
const EXITS = exitTable(require('../configs/sec-business-exits.json').entries);

const DAY = 86400000;
const MAX_RATE_AGE = 10;      // days, plan 4.3
const ANNUAL_FORM = /^(?:10-K|20-F|40-F)/;
const SAME_PERIOD = 7;        // days between two ends that mean the same period (52- and 53-week years)
const SEC_NUMBER = /^\d{10}-\d{2}-\d{6}$/;

// Snapshot series -> line of the statement store. sign -1: the snapshot carries an outflow as a negative amount.
// form 'value' = [{ value }], 'scalar' = [number], as src/scoring/snapshot.js FIELD_REGISTRY reads them.
const QUARTERS = { revenueQ: 'revenue', grossProfitQ: 'grossProfit', opIncQ: 'operatingIncome', netIncomeQ: 'netIncome' };
const YEARS = {
  annualRev: { line: 'revenue', group: 'years' }, annualGP: { line: 'grossProfit', group: 'years' },
  annualOpInc: { line: 'operatingIncome', group: 'years' }, annualNetIncome: { line: 'netIncome', group: 'years' },
  annualFCF: { line: 'freeCashFlow', group: 'cashFlows' }, annualOCF: { line: 'operatingCashFlow', group: 'cashFlows' },
  annualCapex: { line: 'capex', group: 'cashFlows', scalar: true, sign: -1 },
  annualSBC: { line: 'shareBasedCompensation', group: 'years', scalar: true },
  annualRnD: { line: 'researchDevelopment', group: 'years', scalar: true },
  annualSGA: { line: 'sellingGeneralAdministrative', group: 'years', scalar: true },
  annualDepreciation: { line: 'depreciationAmortization', group: 'years', scalar: true },
  annualRepurchase: { line: 'repurchases', group: 'years', scalar: true, sign: -1 },
  annualDividendsPaid: { line: 'dividendsPaid', group: 'years', scalar: true, sign: -1 },
  annualShares: { line: 'dilutedShares', group: 'shares', scalar: true },
  annualCostOfRevenue: null, annualNetCommonStockIssuance: null,      // the store has no such line
};
const BALANCE = { totalCash: 'cash', totalAssets: 'assets', accountsReceivable: 'receivables', netPPE: 'netPPE', currentAssets: 'currentAssets',
  currentLiabilities: 'currentLiabilities', totalLiabilities: 'liabilities', totalEquity: 'equity', totalDebt: 'totalDebt' };
// The line called cash is, by concept, not always cash and cash equivalents: some firms print restricted cash or short-term
// investments in one line with it. Only these concepts are the quantity totalCash stands for.
const CASH_CONCEPTS = new Set(['CashAndCashEquivalentsAtCarryingValue', 'Cash', 'CashAndDueFromBanks']);
// A listing key has to come from a directory of the exchange or the SEC and a market value from a filing, never from the vendor or the old snapshot.
const VENDOR_SOURCE = /yahoo|yfinance|vendor|snapshot/i;
// needs: groups that must hold (plan 4.1: a figure that needs two groups is empty unless both are official).
const PROOF_FIELDS = [...PROVEN_LINES, 'start', 'end', 'accn', 'basis', 'place'];
const METRICS = {
  revenueTTM: { at: 'ttm.revenue', needs: ['quarters'] }, revenueGrowthYoY: { at: 'growthYoY', needs: ['quarters'] },
  grossMargin: { at: 'margins.gross', needs: ['quarters'] }, operatingMargin: { at: 'margins.operating', needs: ['quarters'] },
  ebitda: { at: 'ttm.ebitda', needs: ['quarters', 'cashFlows'] }, fcfMarginTTM: { at: 'margins.freeCashFlow', needs: ['quarters', 'cashFlows'] },
};
const MARGIN_LINES = { gross: 'grossProfit', operating: 'operatingIncome', net: 'netIncome', freeCashFlow: 'freeCashFlow' };
const SPANS = { quarter: [60, 125], year: [330, 400], twelveMonths: [345, 385] };
const CURRENCY_FIELDS = ['meta.reportingCurrency', 'meta.reportingCurrencyOriginal', 'meta.fxConverted', 'meta.fxRateApplied', 'meta.fxRateSourceReporting'];
// Blocks that describe a figure of the vendor row by row. Their market leaves (class closes, rates) would be left without the
// figure they belong to, and a reader that only asks whether the block exists would be told something false.
const GOES_WITH_BLOCK = /^(?:annual|timeseries|meta\.(?:statementPeriods|reloadHistoryArchive|reloadHistoryRetained)|marketCap\.(?:classSum|usdOrigin))(?=[.[]|$)/;

// Everything pull-yahoo.js names or converts with the quote currency (_applyTradingScale, _stampFullPullPrice). When the answer
// named none, that currency was taken over from the reporting currency: the amount may be off by the exchange rate, and the
// word gives a company field away. The other amounts of that kind (52-week high, enterprise value, market value) are company.
const IN_QUOTE_CURRENCY = /^(?:price\.(?:regularMarketPrice|currency|currencyUnit)|meta\.(?:tradingCurrency|tradingCurrencyOriginal|tradingFxRateApplied|fxRateSourceTrading|priceCurrency)|metrics\.target(?:Mean|Median)Price\.\w+)$/;

const { isProducer } = require('./sec-hedge-revenue.js');
const isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const text = s => typeof s === 'string' && s.trim() !== '';
const object = o => o !== null && typeof o === 'object' && !Array.isArray(o);
const near = (a, b) => Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b));      // floating-point noise only: one dollar off is off
const amountOf = cell => (Number.isFinite(cell?.value) ? cell.value : Number.isFinite(cell?.derived) ? cell.derived : null);

const classCache = new Map();
/** Class entry of a path, or null when the list does not know it. The list is loaded first, so a faulty list still throws. */
function entryOf(path) {
  const { list, byPath } = fieldClasses(), key = path.replace(/\[\d+\]/g, '[]');
  if (!classCache.has(key)) classCache.set(key, byPath.get(normalizePath(key, list.mapKeys)) || null);
  return classCache.get(key);
}

/** What a record from a filing lacks to carry a label (plan 4.8: source, filing number, concept, period, unit); '' when complete. */
function missingLabel(cell, instant) {
  const lacks = [];
  if (!text(cell.form)) lacks.push('form');
  if (!SEC_NUMBER.test(cell.accn || '')) lacks.push('accn');
  if (!text(cell.concept)) lacks.push('concept');
  if (!instant && !isDay(cell.start)) lacks.push('start');
  if (!isDay(cell.end)) lacks.push('end');
  if (!text(cell.unit)) lacks.push('unit');
  return lacks.join(',');
}

const refuse = why => ({ empty: 'refused:' + why });
/** One printed or derived figure of the statement store: { value, label } or { empty: reason }. rowEnd: end of the row it stands in. */
function readCell(cell, at, span, rowEnd) {
  if (!object(cell)) return { empty: 'statements:not-in-record' };
  if (cell.value === null || cell.value === undefined) return { empty: 'statements:' + (cell.reason || 'no-reason-given') };
  if (!Number.isFinite(cell.value)) return refuse('value-is-no-number');
  const lacks = missingLabel(cell, !span);
  if (lacks) return refuse('label-incomplete:' + lacks);
  if (rowEnd !== undefined && !(Math.abs(days(cell.end, rowEnd)) <= SAME_PERIOD)) return refuse('period-differs-from-its-row');
  if (span) {
    const length = days(cell.start, cell.end) + 1;
    if (length < span[0] || length > span[1]) return refuse('period-length');
  }
  return { value: cell.value, label: { source: 'SEC ' + cell.form, accns: [cell.accn], concepts: [cell.concept], ...(span && { start: cell.start }), end: cell.end, unit: cell.unit,
    filed: cell.filed ?? null, derivation: cell.derivation ?? null, ...(cell.uncertainty !== undefined && { uncertainty: cell.uncertainty }), ...(cell.state !== undefined && { state: cell.state }), ...(cell.calculated && { calculated: true }), at } };
}

/** Whether the sign follows from the ends it stands on; the upper end is never above the cash flow it starts from. */
function signFits({ value, atMost, atLeast, cash }) {
  if (!Number.isFinite(atMost) || !(atMost <= cash)) return false;
  return value === -1 ? atMost < 0 : value === 1 && Number.isFinite(atLeast) && atLeast > 0 && atLeast <= atMost;
}

/** Label of a calculated figure: everything its parts say, so no filing behind it is lost. */
function joinLabels(cell, parts, at) {
  const all = key => [...new Set(parts.flatMap(p => p[key]))];
  return { source: [...new Set(parts.map(p => p.source))].sort().join(' + '), accns: all('accns'), concepts: all('concepts'), start: cell.start, end: cell.end, unit: cell.unit,
    filed: parts.map(p => p.filed).filter(Boolean).sort().pop() ?? null, derivation: cell.derivation, ...(cell.uncertainty !== undefined && { uncertainty: cell.uncertainty }), ...(parts.some(p => p.calculated) && { calculated: true }), at, parts: parts.map(p => p.at) };
}

/** The newest fiscal year end the record itself marks: the newest report is an annual one, or a balance sheet stands at a year end. */
function newestYearEnd({ newest, balance }) {
  const ends = (Array.isArray(balance) ? balance : []).filter(r => r?.yearEnd === true && isDay(r.end)).map(r => r.end);
  return [...ends, ...(ANNUAL_FORM.test(newest.form || '') ? [newest.end] : [])].sort().pop();
}
/** Why a block of rows cannot be used at all: readers find a period by its place, so the order and the first row have to be right. */
function rowFault(block, statements) {
  const rows = statements[block], newestEnd = statements.newest.end, yearEnd = block === 'years' ? newestYearEnd(statements) : null;
  // A year that ended without a row of its own: the year before it would stand in its place.
  const yearMissing = first => yearEnd && !(days(first, yearEnd) <= SAME_PERIOD) ? 'refused:newest-year-has-no-row' : null;
  if (!Array.isArray(rows) || !rows.length) return yearMissing(null);
  if (rows.some(r => !isDay(r?.end))) return 'refused:label-incomplete:row-end';
  if (rows.some((r, i) => i && !(r.end < rows[i - 1].end))) return 'refused:rows-not-from-new-to-old';
  const behind = days(rows[0].end, newestEnd);
  if (behind < -SAME_PERIOD) return 'refused:rows-newer-than-the-newest-report';
  // Plan 4.1: an older quarter never stands in for the newest one. Years and balance sheets may be older than a quarterly report.
  return block === 'quarters' && behind > SAME_PERIOD ? 'refused:newest-period-has-no-quarter' : yearMissing(rows[0].end);
}

/**
 * A calculated figure of the store, accepted only when it follows again from labelled parts of the same record.
 * noYears: { block, group }, why the block of years or its group of figures is refused; then nothing may be read from it here either.
 */
function readDerived(statements, where, noYears) {
  const at = 'derived.' + where, cell = where.split('.').reduce((o, k) => o?.[k], statements.derived), quarters = statements.quarters || [];
  if (!object(cell)) return { empty: 'statements:not-in-record' };
  if (cell.value === null || cell.value === undefined) return { empty: 'statements:' + (cell.reason || 'no-reason-given') };
  if (!Number.isFinite(cell.value)) return refuse('value-is-no-number');
  const [block, line] = where.split('.');
  if (!isDay(cell.end) || !(Math.abs(days(cell.end, quarters[0]?.end)) <= SAME_PERIOD)) return refuse('period-differs-from-newest-quarter');
  if (cell.unit !== (block === 'ttm' ? statements.currency : '%')) return refuse('unit-is-not-the-one-of-the-statement');
  if (cell.derivation === 'printed-year' || cell.derivation === 'calculated-year') {
    if (noYears.block) return { empty: noYears.block };
    // The figure stands in the row of that year too; without that second place nothing here could tell a wrong amount.
    const year = (statements.years || []).find(y => Math.abs(days(y.end, cell.end)) <= SAME_PERIOD)?.[line];
    if (!object(year) || year.value !== cell.value || year.unit !== cell.unit) return refuse('differs-from-its-year-row');
    return noYears.group ? { empty: noYears.group } : readCell(cell, at, SPANS.twelveMonths);
  }
  if (!isDay(cell.start) || !text(cell.unit)) return refuse('label-incomplete:start,unit');
  // A figure built on one from the refused years falls for the same reason as the years.
  const partGone = parts => { const why = [noYears.block, noYears.group].find(w => w && parts.some(p => p.empty === w)); return why ? { empty: why } : refuse('a-part-of-it-is-empty'); };
  const follows = (value, parts, unit) => (unit !== cell.unit ? refuse('unit-differs-from-its-parts') : near(value, cell.value) ? { value: cell.value, label: joinLabels(cell, parts, at) } : refuse('does-not-follow-from-its-parts'));

  if (cell.derivation === 'sum-of-four-quarters') {
    const four = quarters.slice(0, 4).map(q => q[line]);
    // A quarter withheld for its rounding still carries its label and the difference: in the sum that rounding cancels out.
    if (four.length < 4 || four.some(c => !object(c) || amountOf(c) === null || missingLabel(c, false))) return refuse('a-quarter-behind-it-has-no-label');
    if (four.some((c, i) => !(Math.abs(days(c.end, quarters[i].end)) <= SAME_PERIOD))) return refuse('period-differs-from-its-row');
    if (four[3].start !== cell.start || four[0].end !== cell.end || new Set(four.map(c => c.unit)).size > 1) return refuse('period-differs-from-its-parts');
    if (four.some((c, i) => i && (days(c.end, four[i - 1].start) < 0 || days(c.end, four[i - 1].start) > 7))) return refuse('quarters-do-not-adjoin');
    return follows(four.reduce((sum, c) => sum + amountOf(c), 0), four.map((c, i) => readCell({ ...c, value: amountOf(c) }, `quarters[${i}].${line}`, null).label), four[0].unit);
  }
  if (cell.derivation === 'operating-income-plus-depreciation') {
    const parts = ['ttm.operatingIncome', 'ttm.depreciationAmortization'].map(p => readDerived(statements, p, noYears));
    if (parts.some(p => p.empty)) return partGone(parts);
    if (parts.some(p => p.label.start !== cell.start || p.label.unit !== parts[0].label.unit)) return refuse('period-differs-from-its-parts');
    return follows(parts[0].value + parts[1].value, parts.map(p => p.label), parts[0].label.unit);
  }
  if (cell.derivation === 'ratio' && block === 'margins') {
    const parts = ['ttm.' + MARGIN_LINES[line], 'ttm.revenue'].map(p => readDerived(statements, p, noYears));
    if (parts.some(p => p.empty)) return partGone(parts);
    if (parts.some(p => p.label.start !== cell.start || p.label.unit !== parts[0].label.unit) || !(parts[1].value > 0)) return refuse('period-differs-from-its-parts');
    return follows(parts[0].value / parts[1].value * 100, parts.map(p => p.label), '%');
  }
  if (cell.derivation === 'against-year-ago') {
    const then = quarters.findIndex(q => q.revenue?.end === cell.priorEnd);
    const parts = [0, then].map(i => readCell(quarters[i]?.revenue, `quarters[${i}].revenue`, SPANS.quarter, quarters[i]?.end));
    if (parts.some(p => p.empty)) return refuse('a-part-of-it-is-empty');
    if (parts[0].label.unit !== parts[1].label.unit || parts[0].label.end !== cell.end || !(parts[1].value > 0) || Math.abs(days(cell.priorEnd, cell.end) - 365) > 10) return refuse('period-differs-from-its-parts');
    return follows((parts[0].value / parts[1].value - 1) * 100, parts.map(p => p.label), '%');
  }
  if (cell.derivation === 'against-own-comparison') {
    // The quarter of the year before is empty in the series (filings give it in two versions): both columns of the newest report, for growth alone.
    const now = quarters[0]?.revenue, own = statements.comparison, ago = own?.revenue;
    const parts = [readCell(now, 'quarters[0].revenue', SPANS.quarter, quarters[0]?.end), readCell(ago, 'comparison.revenue', SPANS.quarter, own?.end)];
    if (parts.some(p => p.empty)) return refuse('a-part-of-it-is-empty');
    if (!quarters.some(q => Math.abs(days(q.end, own?.end)) <= SAME_PERIOD && amountOf(q.revenue) === null && /^restatement-conflict:/.test(q.revenue?.reason || ''))) return refuse('year-ago-quarter-is-not-in-two-versions');
    if (now.accn !== statements.newest.accn || ago.accn !== now.accn || !text(now.label) || ago.label !== now.label || ago.concept !== now.concept || [now, ago].some(c => c.derivation !== 'reported-3M')) return refuse('not-two-columns-of-the-newest-report');
    if (parts[0].label.unit !== parts[1].label.unit || parts[0].label.end !== cell.end || ago.end !== cell.priorEnd || !(ago.value > 0) || Math.abs(days(cell.priorEnd, cell.end) - 365) > 10) return refuse('period-differs-from-its-parts');
    return follows((parts[0].value / parts[1].value - 1) * 100, parts.map(p => p.label), '%');
  }
  return refuse('unknown-derivation');
}

/** Rows up to the first gap: readers find the year before by position, so a missing period must not pull older ones forward. */
function withoutGap(rows, min, max) {
  const list = Array.isArray(rows) ? rows : [], stop = list.findIndex((r, i) => i && !(days(r.end, list[i - 1].end) >= min && days(r.end, list[i - 1].end) <= max));
  return stop < 0 ? list : list.slice(0, stop);
}

const NOT_ON_THIS_BASIS = 'not-proven-on-one-basis-with-the-newest-quarter:';
const MARGIN_OF = ['revenue', 'operatingIncome'];
/** A quarter withheld only because its rounding is too coarse: nothing speaks against its basis. */
const TOO_ROUGH = /^(?:rounding:)?(?:rounding-uncertainty-too-large|precision-unknown)/;

/** Why one line of a quarter is not proven to be on the basis of the quarter a year after it; null when it is. */
function basisGap(newerCell, olderCell) {
  const newer = newerCell || {}, older = olderCell || {}; // a damaged record can hold null for a cell
  const filled = Number.isFinite(older.value);
  if (filled && newer.accn && newer.accn === older.accn && [newer, older].every(c => c.derivation === 'reported-3M')) return null; // both printed in one filing
  if (newer.yearAgo === 'moved') return 'year-ago-moved';
  if (newer.yearAgo === undefined) return 'statements-without-this-check';
  if (!filled && !TOO_ROUGH.test(older.reason || '')) return /two-versions-of-one-period/.test(older.reason || '') ? 'year-ago-quarter-in-two-versions' : 'year-ago-quarter-empty';
  if (newer.yearAgo !== 'unchanged' || older.basis === 'not-checkable') return 'not-checkable';
  // On a printed line both filings were compared row by row, whatever name they file it under. Without pages the name is all there is.
  return filled && older.concept !== newer.concept && !(newer.line && newer.line === older.line) ? 'year-ago-under-another-concept' : null;
}

/**
 * How many of the newest quarters the margin trajectory may see. It takes the newest margin less the oldest one, so the window has to end one, two or
 * three years back, in the same season, at a quarter that has a margin and is proven to be on the basis of the newest one. A firm that sells or splits
 * off a business prints its old quarters anew without it; the older filings still count it in, and the difference of two such margins is no trend.
 * A filing that gives the figure of a year ago as the filing before it did keeps the same books: the newest quarter proves the one a year before,
 * that one the next. It does not prove the same businesses: a sale that no filing recasts ends the window only where configs/sec-business-exits.json
 * names it. The quarters between are not proven by this; they stay because the trajectory does not use them.
 * @param {object[]} quarters Quarters of the statement record, newest first, without a hole. @param {function(number): boolean} margin Whether a quarter has a margin.
 * @param {Array<{kind: string, left: ?string}>} exits Rows of the table of exits for this firm.
 * @returns {{kept: number, why: ?string}} why: what ended the window. Without a newest margin there is no trajectory to guard, and all quarters stay.
 */
function quartersOnOneBasis(quarters, margin, exits = []) {
  if (!margin(0)) return { kept: quarters.length, why: null };
  // A quarter its own filing speaks for against the older ones: the quarters before it are on another basis, whatever the year before says.
  const against = quarters.findIndex(q => MARGIN_OF.some(n => q[n]?.settledByNewestFiling === true));
  let kept = 1, why = null, passed = null;
  for (let at = 4; !why; at += 4) {
    if (at >= quarters.length || Math.abs(days(quarters[at].end, quarters[at - 4].end) - 365) > 10) why = 'no-quarter-of-a-year-ago';
    else if (against >= 0 && at > against) why = 'newest-filing-disagrees-with-older-ones';
    else {
      const gaps = MARGIN_OF.map(n => basisGap(quarters[at - 4][n], quarters[at][n]));
      if (gaps.includes('year-ago-moved')) why = 'year-ago-moved';
      // Sold and not shown as discontinued: the older end still has the business, for all or a part of its days, the newer one has not.
      else if (exits.some(x => x.kind === 'exit' && x.left <= quarters[at - 4].end && x.left > (quarters[at].revenue?.start || quarters[at].end))) why = 'business-left-within-the-window';
      else why = gaps.find(Boolean) || null;
      if (!why && margin(at)) { kept = at + 1; passed = null; } else if (!why) passed = 'year-ago-quarter-gives-no-margin';
    }
  }
  // Behind a quarter without a margin the window can go on; what ended it is named, and the missing margin only where the record ends.
  return { kept, why: passed && why === 'no-quarter-of-a-year-ago' ? passed : why };
}

/** The rate of one currency as lib/official-fx.js usdPerUnit() returns it: { rate, label parts } or { empty: reason }. */
function rateOf(currency, fx) {
  if (currency === 'USD') return { rate: 1 };
  if (!object(fx)) return { empty: 'store-not-given' };
  const r = fx.rates?.[currency];
  if (!object(r)) return { empty: 'fx:no-rate-given' };
  if (r.ok !== true) return { empty: 'fx:' + (r.reason || 'no-reason-given') };
  if (r.currency !== currency || !(r.usdPerUnit > 0) || !Number.isFinite(r.usdPerUnit) || !text(r.source) || !isDay(r.rateDate)) return refuse('label-incomplete:fx');
  if (!(r.ageDays >= 0 && r.ageDays <= MAX_RATE_AGE)) return { empty: 'fx:rate-too-old' };
  return { rate: r.usdPerUnit, note: { originalCurrency: currency, rate: r.usdPerUnit, rateDate: r.rateDate, rateSource: r.source } };
}

/** A firm's SEC number as ten digits, or null when there is none. */
const secNumber = n => (/^\d{1,10}$/.test(String(n ?? '')) && Number(n) > 0 ? String(n).padStart(10, '0') : null);
/** Why a part cannot be used at all, before any of its fields is looked at. */
function partFaults(official) {
  const faults = {}, FIRM_PARTS = ['statements', 'size', 'sector', 'dates'];
  const numbers = [official.statements?.cik, official.sector?.cik, official.dates?.cik, official.listing?.cik, official.admission?.evidence?.identifier?.cik].map(secNumber).filter(Boolean);
  for (const part of ['statements', 'fx', 'size', 'sector', 'dates', 'admission', 'listing']) {
    if (official[part] === undefined || official[part] === null) faults[part] = 'store-not-given';
    else if (!object(official[part])) faults[part] = 'refused:part-is-no-object';
  }
  // Two SEC numbers in one call: nobody can say which part is the right firm, also for a part that names no number.
  if (new Set(numbers).size > 1) for (const p of FIRM_PARTS) faults[p] ||= 'refused:parts-of-different-firms';
  if (!faults.listing) {
    const l = official.listing;
    if (!text(l.ticker) || !text(l.source) || !isDay(l.asOf)) faults.listing = 'refused:label-incomplete:listing';
    else if (VENDOR_SOURCE.test(l.source)) faults.listing = 'refused:listing-source-is-no-directory';
  }
  if (!faults.listing) for (const p of ['statements', 'size', 'dates']) if (!faults[p] && official[p].ticker != null && official[p].ticker !== official.listing.ticker) faults[p] = 'refused:part-of-another-listing';
  // Once a listing is handed in, its number says which firm every part has to be. Without a listing nothing can be compared with it.
  if (faults.listing !== 'store-not-given') for (const p of ['statements', 'sector', 'dates']) if (!faults[p]) {
    const given = n => n !== undefined && n !== null && n !== '', own = official[p].cik;
    if (faults.listing) faults[p] = 'refused:listing-cannot-be-used';
    else if (!given(official.listing.cik)) faults[p] = 'refused:listing-names-no-firm';
    else if (!secNumber(official.listing.cik)) faults[p] = 'refused:listing-number-unreadable';
    else if (given(own) && !secNumber(own)) faults[p] = 'refused:part-number-unreadable';
    // The record of sicSector() has no number at all; the code check below is all that ties it to a firm. The others always carry one.
    else if (!given(own) && p !== 'sector') faults[p] = 'refused:part-names-no-firm';
  }
  const s = official.statements;
  if (!faults.statements) {
    if (s.status !== 'ok') faults.statements = 'statements:' + (text(s.status) ? s.status : 'no-status-given');
    else if (!text(s.currency) || !isDay(s.newest?.end)) faults.statements = 'refused:label-incomplete:currency,newest';
    // Plan 4.1: an older period never stands in for a newer one that was filed and not read.
    else if (!faults.dates && (official.dates.periods || []).some(p => p?.regulatoryFilingDate?.date && isDay(p.periodEnd) && days(s.newest.end, p.periodEnd) > 7)) faults.statements = 'statements:newer-report-not-read';
  }
  // The size record names the firm whose shares were counted; the listing says which firm it has to be. The filing number cannot say
  // it: its first ten digits are the number of whoever sent the filing in, often an agent.
  if (!faults.size) {
    const firm = faults.listing ? null : secNumber(official.listing.cik), counted = secNumber(official.size.cik);
    if (!counted) faults.size = 'refused:size-names-no-firm';
    else if (!firm) faults.size = 'refused:listing-names-no-firm-for-the-size';
    else if (counted !== firm) faults.size = 'refused:size-of-another-firm';
  }
  if (!faults.sector && !faults.statements && s.sic != null && official.sector.sic != null && String(s.sic) !== String(official.sector.sic)) faults.sector = 'refused:sector-code-of-another-firm';
  return faults;
}

/** Why a lower bound of the size is not taken over, or null. The sum has to follow again from its classes, each counted once. */
function boundFault(b) {
  const rows = Array.isArray(b?.classes) ? b.classes : [];
  if (!rows.length || !(Number.isFinite(b.value) && b.value > 0)) return 'refused:bound-is-no-positive-number';
  if (b.currency !== 'USD') return 'refused:currency-is-not-usd';
  if (!isDay(b.priceDay) || !isDay(b.countDay) || rows.some(c => !isDay(c.priceDay) || !isDay(c.countDay) || !Array.isArray(c.symbols) || !c.symbols.length || !SEC_NUMBER.test(c.sources?.accn || '') || !text(c.sources?.form))) return 'refused:label-incomplete:classes';
  if (new Set(rows.map(c => c.class)).size !== rows.length || new Set(rows.flatMap(c => c.symbols)).size !== rows.flatMap(c => c.symbols).length) return 'refused:class-counted-twice';
  if (rows.some(c => !(c.price > 0 && c.countLow > 0 && c.countLow <= c.count))) return 'refused:bound-above-the-count';
  return Math.abs(rows.reduce((sum, c) => sum + c.countLow * c.price, 0) / b.value - 1) < 1e-9 ? null : 'refused:bound-does-not-follow-from-its-classes';
}

/** The part that would fill a path, or null when no part of the interface carries it. */
function partOf(path, entry) {
  if (/^(?:annual|timeseries|yearPairs|secAnnual|meta\.statementPeriods)(?=[.[]|$)/.test(path) || path === 'meta.mostRecentQuarter' || path === 'meta.fcfMarginTTMPeriodEnd' || CURRENCY_FIELDS.includes(path)) return 'statements';
  const metric = /^metrics\.(\w+)(?=\.|$)/.exec(path);
  if (metric) return Object.hasOwn(METRICS, metric[1]) ? 'statements' : null;
  if (/^marketCap\.(?:value|source)$/.test(path)) return 'size';
  if (path === 'meta.sector' || path === 'meta.industry') return 'sector';
  if (path === 'meta.filingDate') return 'dates';
  if (path === 'meta.ticker' || path === 'identifier.value') return 'listing';
  return /^admission rules/.test(entry.official || '') ? 'admission' : null;
}

/** Empty company fields every result carries, so its shape does not depend on what the vendor sent. */
let scalars = null;
function companyScalars() {
  if (!scalars) {
    const { list } = fieldClasses(), paths = list.entries.map(e => e.path);
    // insiderActivity is empty as a whole, and a block inside meta or marketCap stays away: a block of nulls still counts as present.
    scalars = list.entries.filter(e => e.class === 'company' && !e.removedAtCut && !/[[{]/.test(e.path) && !GOES_WITH_BLOCK.test(e.path) && !/^(?:(?:meta|marketCap)\.\w+|insiderActivity|marketCapLowerBound|listedSharesValue|freeCashFlowSign|newestQuarterProof|cashFlowScope|growthComparison)\./.test(e.path)
      && (e.path === 'insiderActivity' || !paths.some(p => p.startsWith(e.path + '.')))).map(e => e.path);
  }
  return scalars;
}

/** Sets a value at a dotted path without list positions. */
function setAt(root, path, value) {
  const keys = path.split('.'), last = keys.pop();
  let at = root;
  for (const k of keys) at = object(at[k]) ? at[k] : (at[k] = {});
  at[last] = value;
}

/**
 * Builds the snapshot the scoring may read after the cut: market data, estimates and technical fields of the stored snapshot,
 * company fields only from official records. The input is never written to and there is no fallback.
 * @param {object} raw Snapshot as stored. None of its company fields is read; a field without a class is left out.
 * @param {object} official Records of this one listing. Every part is optional: `statements` (one record of
 *   lib/sec-official-statements.js), `fx` ({ rates: { CAD: result of usdPerUnit() of lib/official-fx.js } }), `size` (result of
 *   sizeEvidence() of lib/official-size.js, the `evidence` object itself; its `cik` has to be the one of `listing`), `sector` (result of sicSector() of lib/sic-sector.js), `dates`
 *   (result of reportDates() of lib/report-dates.js), `admission` (result of admission()) and `listing` ({ ticker, cik, source, asOf },
 *   the key from a directory of the exchange or the SEC; a source that names the vendor or the snapshot is refused; once it is
 *   given, statements, sector and dates need its `cik`). A missing part leaves its fields empty with the reason `store-not-given`.
 * @returns {{snapshot: object, sources: Object<string, object>, empty: Object<string, string>}} The new object, the label per
 *   filled path and the reason per emptied path. Every company path of the input and of the result is in exactly one of the two.
 *   Price fields are in `empty` too when their quote currency was only assumed (`quote-currency-assumed`).
 */
function officialSnapshot(raw, official = {}) {
  if (!object(raw)) throw new TypeError('officialSnapshot: raw must be a snapshot object');
  if (!object(official)) throw new TypeError('officialSnapshot: official must be an object');
  const sources = {}, empty = {}, left = [];
  const faults = partFaults(official), statements = faults.statements ? null : official.statements;

  // 1. Carry over what is no company field; note every other leaf. A dropped leaf leaves no trace in the result.
  const DROP = Symbol('drop');
  // A later price-only run clears the mark once its quote names a currency (_stampeHandelskurs), but leaves tradingCurrency and the
  // price targets as the full pull guessed them. Then the two names differ; no field says where a name came from.
  const { tradingCurrencyAssumed, tradingCurrency, tradingCurrencyOriginal } = raw.meta || {};
  const assumed = tradingCurrencyAssumed === true || (text(tradingCurrencyOriginal) && text(tradingCurrency) && tradingCurrencyOriginal !== tradingCurrency);
  const carry = (node, at) => {
    if (Array.isArray(node) && node.length) {
      const out = node.map((x, i) => carry(x, `${at}[${i}]`));
      return out.every(x => x === DROP) ? DROP : out.map(x => (x === DROP ? null : x));
    }
    if (object(node) && Object.keys(node).length) {
      const out = Object.keys(node).map(k => [k, carry(node[k], at ? at + '.' + k : k)]).filter(([, v]) => v !== DROP);
      return out.length ? Object.fromEntries(out) : DROP;
    }
    const path = Array.isArray(node) ? at + '[]' : at, entry = entryOf(path);
    if (!entry) { empty[path] = 'unknown-path'; return DROP; }
    if (entry.class === 'company') { left.push([path, entry]); return DROP; }
    if (path === 'officialRecord') return DROP; // our own stamp, never taken from the input
    if (GOES_WITH_BLOCK.test(path)) { empty[path] = 'belongs-to-removed-block'; return DROP; }
    if (assumed && IN_QUOTE_CURRENCY.test(path)) { empty[path] = 'quote-currency-assumed'; return DROP; }
    return Array.isArray(node) ? [] : object(node) ? {} : node;
  };
  const carried = carry(raw, ''), snapshot = carried === DROP ? {} : carried;
  for (const path of companyScalars()) setAt(snapshot, path, null);
  snapshot.officialRecord = STAMP; // the scoring's rules for official records hang on it (lib/official-record.js)
  const fill = (path, value, label) => { setAt(snapshot, path, value); sources[path] = label; };

  // 2. Statements. Amounts are turned into US dollars exactly once, here; growth and margins stay in the reporting currency.
  const fx = statements ? rateOf(statements.currency, official.fx) : null;
  const inDollars = (cell, sign = 1) => {
    if (cell.empty || cell.label.unit === '%') return cell;
    const label = { ...cell.label, ...(sign < 0 && { sign: -1 }) };
    if (label.unit === 'shares') return { value: cell.value, label };
    if (fx.empty) return fx;
    if (fx.note) Object.assign(label, { unit: 'USD', originalValue: cell.value, ...fx.note });
    return { value: cell.value === 0 ? 0 : sign * cell.value * fx.rate, label };
  };
  // A block whose rows are out of order or do not start at the newest report is refused as a whole, never sorted or shifted.
  const blockFaults = statements ? Object.fromEntries(['quarters', 'years', 'balance'].map(b => [b, rowFault(b, statements)])) : {};
  const usable = b => (blockFaults[b] ? [] : statements?.[b]), notFilled = {};      // notFilled: reason per path that a part should have filled
  const quarters = withoutGap(usable('quarters'), 60, 125), years = withoutGap(usable('years'), 340, 390);
  for (const [b, name, fields] of [['quarters', 'timeseries', Object.keys(QUARTERS)], ['years', 'annual', [...Object.keys(YEARS).filter(f => YEARS[f]), 'annualBalance']]])
    if (blockFaults[b]) for (const f of fields) for (const p of [`${name}.${f}`, `${name}.${f}Ends`, `meta.statementPeriods.${f}`]) notFilled[p] = blockFaults[b];
  const inMargin = (i, line) => inDollars(readCell(quarters[i]?.[line], `quarters[${i}].${line}`, SPANS.quarter, quarters[i]?.end));
  const window = quartersOnOneBasis(quarters, i => inMargin(i, 'revenue').value > 0 && !inMargin(i, 'operatingIncome').empty, EXITS.get(secNumber(statements?.cik)));
  const cells = [];       // every figure of the statement groups before it is written: { group, cell, write }
  const put = (group, cell, write) => cells.push({ group, cell, write });
  const annual = snapshot.annual = {}, timeseries = snapshot.timeseries = {}, periods = {};
  const series = (box, name, field, rows, block, spec) => {
    const values = box[field] = [], ends = box[field + 'Ends'] = [], marks = periods[field] = [];
    rows.forEach((row, i) => {
      const cell = readCell(row[spec.line], `${block}[${i}].${spec.line}`, block === 'quarters' ? SPANS.quarter : SPANS.year, row.end);
      put(spec.group, cell, given => {
        // The scoring reads opIncQ over revenueQ as a trend of margins (marginTrajectory). Revenue keeps its quarters.
        const done = !given.empty && field === 'opIncQ' && i >= window.kept ? { empty: NOT_ON_THIS_BASIS + window.why } : given;
        const at = `${name}.${field}`, got = done.empty ? done : inDollars(done, spec.sign);
        values[i] = got.empty ? null : spec.scalar ? got.value : { value: got.value };
        ends[i] = done.empty ? null : done.label.end;
        marks[i] = done.empty ? null : { end: done.label.end, duration: block === 'quarters' ? '3M' : '12M', ...(block === 'years' && { days: days(done.label.start, done.label.end) + 1 }), currency: spec.line === 'dilutedShares' ? null : done.label.unit, unit: spec.line === 'dilutedShares' ? 'shares' : 'currency', basis: BASIS };
        if (got.empty) empty[`${at}[${i}]`] = got.empty; else sources[spec.scalar ? `${at}[${i}]` : `${at}[${i}].value`] = got.label;
        const mark = `meta.statementPeriods.${field}[${i}]`;
        if (done.empty) { empty[`${at}Ends[${i}]`] = empty[mark] = done.empty; return; }
        sources[`${at}Ends[${i}]`] = done.label;
        for (const k of Object.keys(marks[i])) { if (marks[i][k] === null) empty[`${mark}.${k}`] = 'not-for-share-counts'; else sources[`${mark}.${k}`] = done.label; }
      });
    });
  };
  for (const [field, line] of Object.entries(QUARTERS)) series(timeseries, 'timeseries', field, quarters, 'quarters', { line, group: 'quarters' });
  for (const [field, spec] of Object.entries(YEARS)) if (spec) series(annual, 'annual', field, years, 'years', spec); else { annual[field] = []; }
  const noBalance = blockFaults.balance || 'statements:no-balance-for-this-year-end';
  annual.annualBalance = []; annual.annualBalanceEnds = []; periods.annualBalance = [];
  years.forEach((year, i) => {
    const b = (usable('balance') || []).findIndex(r => r.yearEnd === true && Math.abs(days(r.end, year.end)) <= 3), row = usable('balance')?.[b];
    annual.annualBalance[i] = Object.fromEntries(Object.keys(BALANCE).map(k => [k, null]));
    annual.annualBalanceEnds[i] = periods.annualBalance[i] = null;
    for (const [key, line] of Object.entries(BALANCE)) {
      const printed = row ? readCell(row[line], `balance[${b}].${line}`, null, row.end) : { empty: noBalance };
      const cell = line === 'cash' && !printed.empty && !CASH_CONCEPTS.has(row.cash.concept) ? { empty: 'cash-line-is-another-quantity' } : printed;
      put('balance', cell, done => {
        const got = done.empty ? done : inDollars(done), at = `annual.annualBalance[${i}].${key}`, mark = `meta.statementPeriods.annualBalance[${i}]`;
        if (got.empty) empty[at] = got.empty; else { annual.annualBalance[i][key] = got.value; sources[at] = got.label; }
        if (done.empty || annual.annualBalanceEnds[i] !== null) return;
        annual.annualBalanceEnds[i] = done.label.end; sources[`annual.annualBalanceEnds[${i}]`] = done.label;
        periods.annualBalance[i] = { end: done.label.end, duration: 'instant', currency: done.label.unit, unit: 'currency', basis: BASIS };
        for (const k of Object.keys(periods.annualBalance[i])) sources[`${mark}.${k}`] = done.label;
      });
    }
  });
  if (statements) snapshot.meta.statementPeriods = periods;

  // A group is official or empty, never mixed: two units in one group empty all of it. A single missing item stays its own gap.
  const mixed = new Set();
  for (const { group, cell } of cells) if (!cell.empty && cell.label.unit !== (group === 'shares' ? 'shares' : statements.currency)) mixed.add(group);
  for (const { group, cell, write } of cells) write(mixed.has(group) ? { empty: `group-mixed:${group}` } : cell);
  annual.annualBalance.forEach((row, i) => { if (annual.annualBalanceEnds[i] === null) for (const at of [`annual.annualBalanceEnds[${i}]`, `meta.statementPeriods.annualBalance[${i}]`]) empty[at] = mixed.has('balance') ? 'group-mixed:balance' : noBalance; });

  // The proven sign of the twelve months to the newest report goes along, also beside an amount of the year; its two ends do not. Neither that amount nor the sign
  // of the year alone (years[0].freeCashFlowSign) is taken for them (method decisions of 2026-12-28, point 1, and second round, point 2).
  const signed = statements?.derived?.freeCashFlowSign;
  if (signed) {
    const at = 'derived.freeCashFlowSign', cell = annual.annualOCF[0] === null ? { empty: 'operating-cash-flow-is-empty' } : readCell(signed, at, SPANS.twelveMonths, quarters[0]?.end);
    const fault = cell.empty || (signFits(signed) ? null : 'refused:sign-does-not-follow-from-its-ends');
    if (fault) empty['freeCashFlowSign.value'] = empty['freeCashFlowSign.end'] = fault;
    else { snapshot.freeCashFlowSign = { value: signed.value, end: signed.end }; for (const k of ['value', 'end']) sources['freeCashFlowSign.' + k] = cell.label; }
  }

  // The evidence that the newest quarter stands in its report as it was taken over (lib/sec-quarter-proof.js). The amounts go along in the currency of the record: the
  // scoring compares them with the series it reads, so evidence for another amount releases nothing. The official source alone is no evidence.
  if (statements) {
    const at = 'newestQuarterProof.', proof = statements.quarterProof, lines = { revenue: timeseries.revenueQ[0], operatingIncome: timeseries.opIncQ[0], grossProfit: timeseries.grossProfitQ[0] };
    const why = blockFaults.quarters || (fx.empty ? fx.empty : proofFault(proof, statements)) || (Object.values(lines).some(x => !x) ? 'a-line-of-the-quarter-is-empty' : null);
    if (why) for (const k of PROOF_FIELDS) empty[at + k] = why;
    else {
      const own = Object.fromEntries(PROVEN_LINES.map(k => [k, inDollars({ value: proof.lines[k].value, label: { unit: proof.currency } }).value])), place = p => `${p.page}, ${p.row}`;
      snapshot.newestQuarterProof = { ...own, start: proof.start, end: proof.end, accn: proof.accn, basis: BASIS, place: [...new Set(PROVEN_LINES.flatMap(k => proof.lines[k].places.map(place)))].join('; ') };
      const label = { source: 'SEC ' + proof.form, accns: [...new Set(PROVEN_LINES.flatMap(k => proof.lines[k].places.map(p => p.accn)))], concepts: ['filed amounts held against the page of the report'], start: proof.start, end: proof.end, unit: proof.currency, filed: proof.filed, derivation: 'compared-with-the-page', at: 'quarterProof' };
      for (const k of PROOF_FIELDS) sources[at + k] = label;
    }
  }

  // The free cash flow of the newest year holds operations that its revenue leaves out: the amount stands, a margin from the two must not be built.
  if (years[0]?.cashFlowScope && annual.annualFCF[0] !== null) { snapshot.cashFlowScope = { value: years[0].cashFlowScope, end: years[0].end }; for (const k of ['value', 'end']) sources['cashFlowScope.' + k] = sources['annual.annualFCF[0].value']; }

  // The cycle deduction compares neighbouring fiscal years, each two out of one filing (lib/sec-long-years.js). Only the change of revenue and the two
  // signs of the operating income go in, no amount: nothing here can be shown as a revenue. An open pair, or one with a flaw, is null with its reason.
  // noOperatingIncome: true where the printed statement was read and has no such row. withoutPair: fiscal years of the statements that no pair reaches, unless
  // they belong to another history (cut); a chain of one year is a short history only without them.
  if (years.length && Array.isArray(statements.yearPairs?.ends)) {
    const { ends, pairs, cut } = statements.yearPairs, box = { ends, revenueChange: [], signNewer: [], signOlder: [], noOperatingIncome: [], withoutPair: [] }, label = (more, end, at) => ({ source: 'SEC 10-K', end, derivation: null, at, ...more });
    const shape = ends.length === pairs?.length + 1 && ends.every(isDay) && Math.abs(days(ends[0], years[0].end)) <= SAME_PERIOD && pairs.every((p, i) => p?.newer === ends[i] && p.older === ends[i + 1] && p.older < p.newer);
    if (!shape) { box.ends = []; empty['yearPairs.ends[0]'] = 'refused:pairs-do-not-fit-the-fiscal-years'; }
    else ends.forEach((end, i) => { sources[`yearPairs.ends[${i}]`] = label({ accns: [], concepts: ['fiscal year end'], unit: 'date' }, end, `yearPairs.ends[${i}]`); });
    for (const [i, p] of (shape ? pairs : []).entries()) for (const [line, fields] of [['revenue', ['revenueChange']], ['operatingIncome', ['signNewer', 'signOlder']]]) {
      const c = p[line], at = `yearPairs.pairs[${i}].${line}`;
      const why = !c ? 'statements:' + (p.open?.[line] || 'no-reason-given') : !Number.isFinite(c.newer) || !Number.isFinite(c.older) || (line === 'revenue' && !(c.newer > 0 && c.older > 0)) ? 'refused:value-is-no-number'
        : !SEC_NUMBER.test(p.accn || '') || !isDay(p.filed) || !text(c.concept) ? 'refused:label-incomplete' : c.unit !== statements.currency ? 'refused:currency' : null;
      const note = why ? null : label({ accns: [p.accn], concepts: [c.concept], start: c.start, unit: 'ratio', filed: p.filed, derivation: line === 'revenue' ? 'newer-year-by-older-year-of-one-filing' : 'sign' }, p.newer, at);
      for (const field of fields) {
        box[field][i] = why ? null : field === 'revenueChange' ? c.newer / c.older : Math.sign(field === 'signNewer' ? c.newer : c.older);
        if (why) empty[`yearPairs.${field}[${i}]`] = why; else sources[`yearPairs.${field}[${i}]`] = field === 'signOlder' ? { ...note, end: p.older } : note;
      }
      if (line === 'revenue') continue;
      const none = why === 'statements:not-on-statement' && p.source === 'page' && SEC_NUMBER.test(p.accn || '') && isDay(p.filed);
      box.noOperatingIncome[i] = none ? true : why ? null : false;
      if (why && !none) empty[`yearPairs.noOperatingIncome[${i}]`] = why;
      else sources[`yearPairs.noOperatingIncome[${i}]`] = none ? label({ accns: [p.accn], concepts: ['OperatingIncomeLoss'], unit: 'none', filed: p.filed, derivation: 'printed-statement-without-this-row' }, p.newer, at) : note;
    }
    const oldest = box.ends.at(-1), left = years.map((y) => y.end).filter((end) => isDay(end) && !box.ends.some((e) => Math.abs(days(end, e)) <= SAME_PERIOD) && !(cut && oldest && end < oldest));
    for (const [i, end] of left.entries()) { box.withoutPair[i] = end; sources[`yearPairs.withoutPair[${i}]`] = label({ accns: [], concepts: ['fiscal year end'], unit: 'date' }, end, `yearPairs.withoutPair[${i}]`); }
    snapshot.yearPairs = box;
  }

  // Producers of oil and gas: growth reads revenue before price hedges (lib/growth-revenue.js). It never knows a period the reported line does not.
  if (statements && isProducer(statements.sic)) {
    snapshot.growthRevenue = {};
    for (const [field, block, rows, reported, span] of [['revenueQ', 'quarters', quarters, timeseries.revenueQ, SPANS.quarter], ['annualRev', 'years', years, annual.annualRev, SPANS.year]]) {
      snapshot.growthRevenue[field] = rows.map((row, i) => {
        const at = `${block}[${i}].revenueBeforeHedging`, cell = reported[i] === null ? { empty: 'reported-revenue-is-empty' } : inDollars(readCell(row.revenueBeforeHedging, at, span, row.end));
        if (cell.empty) { empty[`growthRevenue.${field}[${i}]`] = cell.empty; return null; }
        sources[`growthRevenue.${field}[${i}].value`] = cell.label;
        return { value: cell.value };
      });
    }
  }

  if (statements) {
    const noYears = { block: blockFaults.years, group: mixed.has('years') ? 'group-mixed:years' : null };
    for (const [name, { at, needs }] of Object.entries(METRICS)) {
      const bad = needs.find(g => mixed.has(g)), cell = blockFaults.quarters ? { empty: blockFaults.quarters } : bad ? { empty: `group-mixed:${bad}` } : readDerived(statements, at, noYears), got = cell.empty ? cell : inDollars(cell);
      if (got.empty) { notFilled[`metrics.${name}`] = got.empty; continue; }
      fill(`metrics.${name}.value`, got.value, got.label);
      fill(`metrics.${name}.source`, got.label.source, got.label);
      // The day the figure became public. The fetch time of the vendor figure does not describe this one.
      if (isDay(got.label.filed)) fill(`metrics.${name}.asOf`, got.label.filed, got.label); else empty[`metrics.${name}.asOf`] = 'statements:no-filing-day';
      if (name === 'fcfMarginTTM') for (const p of ['metrics.fcfMarginTTM.periodEnd', 'meta.fcfMarginTTMPeriodEnd']) fill(p, got.label.end, got.label);
    }
    // The year before out of the newest report's own two columns goes along for that one growth, where its rate was accepted (lib/g31-recency.js).
    if (statements.comparison) {
      const { comparison: own } = statements, rate = sources['metrics.revenueGrowthYoY.value'], at = 'growthComparison.';
      const cell = rate?.derivation !== 'against-own-comparison' ? { empty: notFilled['metrics.revenueGrowthYoY'] || 'growth-does-not-rest-on-it' } : inDollars(readCell(own.revenue, 'comparison.revenue', SPANS.quarter, own.end));
      if (cell.empty) for (const k of ['value', 'end', 'currentEnd', 'accn', 'basis']) empty[at + k] = cell.empty;
      else {
        snapshot.growthComparison = { value: cell.value, end: cell.label.end, currentEnd: timeseries.revenueQEnds[0], accn: own.revenue.accn, basis: BASIS };
        for (const k of ['value', 'end', 'accn', 'basis']) sources[at + k] = cell.label;
        sources[at + 'currentEnd'] = sources['timeseries.revenueQ[0].value'];
        if (snapshot.growthRevenue) {
          const before = inDollars(readCell(own.revenueBeforeHedging, 'comparison.revenueBeforeHedging', SPANS.quarter, own.end));
          snapshot.growthComparison.beforeHedging = before.empty ? null : before.value;
          if (before.empty) empty[at + 'beforeHedging'] = before.empty; else sources[at + 'beforeHedging'] = before.label;
        }
      }
    }
    if (snapshot.meta.fcfMarginTTMPeriodEnd === null) notFilled['meta.fcfMarginTTMPeriodEnd'] = notFilled['metrics.fcfMarginTTM'];
    const newest = { ...statements.newest, start: null, concept: 'period of the newest report', unit: 'date' }, lacks = missingLabel(newest, true);
    const label = { source: 'SEC ' + newest.form, accns: [newest.accn], concepts: [newest.concept], end: newest.end, unit: 'date', filed: newest.filed ?? null, derivation: null, at: 'newest' };
    if (lacks) for (const p of ['meta.mostRecentQuarter', ...CURRENCY_FIELDS]) notFilled[p] = 'refused:label-incomplete:' + lacks;
    else {
      fill('meta.mostRecentQuarter', newest.end + 'T00:00:00.000Z', label);
      // As pull-yahoo.js marks a converted record: reportingCurrency names the currency of the amounts, ...Original the filed one.
      const money = { ...label, concepts: ['currency of the statement'], unit: statements.currency, at: 'currency', ...fx.note };
      fill('meta.reportingCurrencyOriginal', statements.currency, money);
      if (fx.empty) for (const p of CURRENCY_FIELDS.filter(p => p !== 'meta.reportingCurrencyOriginal')) notFilled[p] = fx.empty;
      else {
        fill('meta.reportingCurrency', 'USD', money);
        // A firm that files in dollars carries the mark and the rate 1 too, as after _convertSnapshotToUSD: readers divide by it.
        fill('meta.fxConverted', true, money); fill('meta.fxRateApplied', fx.rate, money);
        if (fx.note) { fill('meta.fxRateSourceReporting', `${fx.note.rateSource} @ ${fx.note.rateDate}`, money); }
        else notFilled['meta.fxRateSourceReporting'] = 'no-conversion-needed';
      }
    }
  }

  // 3. Market value. A lower bound of it stands in a block of its own and never in marketCap: it proves the size floor and nothing
  // else (plan 4.3, lib/official-record.js boundProof). With a market value there is no bound.
  if (!faults.size) {
    const m = official.size.marketCap, lacks = object(m) ? [['source', text(m.source)], ['accn', SEC_NUMBER.test(m.accn || '')], ['countDay', isDay(m.countDay)], ['priceDay', isDay(m.priceDay)]].filter(x => !x[1]).map(x => x[0]) : [];
    const why = !object(m) ? 'refused:no-market-value-record' : m.value === null || m.value === undefined ? 'size:' + (m.reason || 'no-reason-given') + (m.rightsReason ? ':' + m.rightsReason : '') : !(Number.isFinite(m.value) && m.value > 0) ? 'refused:value-is-no-positive-number'
      : VENDOR_SOURCE.test(m.source) ? 'refused:size-source-is-no-filing' : m.currency !== 'USD' ? 'refused:currency-is-not-usd' : lacks.length ? 'refused:label-incomplete:' + lacks.join(',') : null;
    if (why) notFilled['marketCap.value'] = notFilled['marketCap.source'] = why;
    else {
      const right = m.byRight; // lib/share-class-rights.js: the annual report with the rights is a source of its own
      const label = { source: m.source, accns: right ? [...new Set([m.accn, right.accn])] : [m.accn], concepts: [right ? 'shares of all classes by their right of exchange x price of the listed class' : 'shares per class x price per class'], end: m.countDay, priceDay: m.priceDay, unit: 'USD', derivation: right ? 'sum-over-classes-by-right' : 'sum-over-classes', at: 'marketCap' };
      fill('marketCap.value', m.value, label); fill('marketCap.source', m.source, label);
      // marketCap.asOf is technical and passes unchanged as long as the value is empty. Here it would date the old vendor value,
      // and rules compare it with a day (gate), so the official value brings its own price day.
      fill('marketCap.asOf', m.priceDay, label);
    }
    const bound = official.size.marketCapLowerBound, noBound = bound === null || bound === undefined ? 'size:' + (official.size.lowerBoundReason || 'no-reason-given') : boundFault(bound);
    if (why && noBound) empty['marketCapLowerBound.value'] = noBound;
    else if (why?.startsWith('size:')) {
      const { value, currency, priceDay, countDay } = bound, accns = [...new Set(bound.classes.map(c => c.sources.accn))];
      const label = { source: 'SEC ' + bound.classes[0].sources.form, accns, concepts: ['shares of the listed classes x own class prices'], end: countDay, priceDay, unit: 'USD', derivation: 'lower-bound', at: 'marketCapLowerBound' };
      snapshot.marketCapLowerBound = { value, currency, priceDay, countDay, classes: bound.classes.map(c => ({ class: c.class, symbols: [...c.symbols], count: c.count, countLow: c.countLow, price: c.price, countDay: c.countDay, priceDay: c.priceDay, accn: c.sources.accn })) };
      for (const k of ['value', 'currency', 'priceDay', 'countDay']) sources['marketCapLowerBound.' + k] = label;
      // Claims beside the listed classes (lib/share-class-rights.js): what the listed ones are worth, for display and for no ratio of the whole firm.
      const listed = official.size.listedSharesValue;
      if (listed) {
        const gone = [['label', text(listed.label)], ['priceDay', isDay(listed.priceDay)], ['countDay', isDay(listed.countDay)]].filter(x => !x[1]).map(x => x[0]), sum = bound.classes.reduce((n, c) => n + c.count * c.price, 0);
        const fault = listed.currency !== 'USD' ? 'refused:currency-is-not-usd' : gone.length ? 'refused:label-incomplete:' + gone.join(',') : !(Math.abs(sum / listed.value - 1) < 1e-9) ? 'refused:value-does-not-follow-from-its-classes' : null;
        if (fault) empty['listedSharesValue.value'] = fault;
        else {
          const { value: worth, currency: unit, label: name, shares, priceDay: priced, countDay: counted } = listed;
          snapshot.listedSharesValue = { value: worth, currency: unit, label: name, shares: shares ?? null, priceDay: priced, countDay: counted };
          for (const k of Object.keys(snapshot.listedSharesValue)) sources['listedSharesValue.' + k] = { ...label, derivation: 'sum-over-listed-classes', at: 'listedSharesValue' };
        }
      }
      snapshot.marketCapLowerBound.classes.forEach((c, i) => { for (const k of Object.keys(c)) for (const p of k === 'symbols' ? c[k].map((_, j) => `symbols[${j}]`) : [k]) sources[`marketCapLowerBound.classes[${i}].${p}`] = label; });
    }
  }

  // 4. Board words, filing day and the key of the listing.
  if (!faults.sector) {
    const s = official.sector, why = s.state !== 'mapped' ? 'sector:' + (text(s.state) ? s.state : 'no-state-given') : s.openExclusion ? 'sector:open-exclusion' : !/^\d{4}$/.test(s.sic || '') || !text(s.mapVersion) ? 'refused:label-incomplete:sic,mapVersion' : null;
    const label = { source: 'SEC SIC code', accns: [], concepts: ['SIC ' + s.sic], unit: 'word', derivation: 'map ' + s.mapVersion, at: 'sector', ...(s.industryExact !== true && { boardOnly: true }) };
    for (const k of ['sector', 'industry']) if (why || !text(s[k])) notFilled['meta.' + k] = why || 'refused:no-word'; else fill('meta.' + k, s[k], label);
  }
  if (!faults.dates) {
    const rows = (Array.isArray(official.dates.periods) ? official.dates.periods : []).filter(p => isDay(p?.periodEnd)).sort((a, b) => (a.periodEnd < b.periodEnd ? 1 : -1)), d = rows[0]?.regulatoryFilingDate, src = d?.source;
    const why = !d ? 'dates:' + (official.dates.status || 'no-status-given') : !d.date ? 'dates:' + (d.reason || 'no-reason-given') : !isDay(d.date) || !text(src?.form) || !SEC_NUMBER.test(src?.accn || '') ? 'refused:label-incomplete:form,accn' : null;
    if (why) notFilled['meta.filingDate'] = why;
    else fill('meta.filingDate', d.date, { source: 'SEC ' + src.form, accns: [src.accn], concepts: ['filing day'], end: rows[0].periodEnd, unit: 'date', filed: d.date, derivation: null, at: 'periods[newest].regulatoryFilingDate' });
  }
  if (!faults.listing) {
    const l = official.listing, label = { source: l.source, accns: [], concepts: ['listing key'], end: l.asOf, unit: 'text', derivation: null, at: 'ticker' };
    fill('meta.ticker', l.ticker, label); fill('identifier.value', 'TICKER:' + l.ticker, label);
  }

  // 5. Every company field that is still empty gets its reason, the ones of the result and the ones of the input.
  const reasonFor = (path, entry) => {
    for (let p = path; ; p = p.replace(/(?:\.[^.[\]]+|\[\d*\])$/, '')) {
      if (empty[p]) return empty[p];
      if (notFilled[p]) return path.endsWith('.confidence') ? 'no-official-meaning' : notFilled[p];
      if (sources[p + '.value'] && /\.confidence$/.test(path)) return 'no-official-meaning';
      if (!/[.[]/.test(p)) break;
    }
    if (entry.removedAtCut) return 'dropped-by-plan';
    const part = partOf(path, entry);
    if (part === 'admission') return faults.admission || 'replaced-by-admission';
    if (part && faults[part]) return faults[part];
    if (part === 'statements' && /[[]/.test(path)) return /annualCostOfRevenue|annualNetCommonStockIssuance/.test(path) ? 'store-has-no-such-line' : 'no-official-row';
    if (part) return 'store-has-no-such-line';
    return /^calculated from/.test(entry.official) || /^(?:metrics|_quality)\./.test(path) && !/price history|proxy/.test(entry.official) ? 'not-calculated-yet' : 'no-store-yet';
  };
  for (const [path, entry] of left) {
    if (sources[path] || empty[path]) continue;
    // The official row at the same place has another form ({ value } or a plain number, or no evidence block).
    empty[path] = /^(?:annual|timeseries|meta\.statementPeriods)[.[]/.test(path) && (sources[path + '.value'] || sources[path.replace(/\.value$/, '')]) ? 'replaced-by-official-row' : reasonFor(path, entry);
  }
  const bare = [['growthRevenue', snapshot.growthRevenue || {}], ['annual', annual], ['timeseries', timeseries], ['meta.statementPeriods', statements ? periods : {}]].flatMap(([at, box]) => Object.keys(box).filter(k => !box[k].length).map(k => `${at}.${k}[]`));
  for (const path of [...companyScalars(), ...bare]) if (!sources[path] && !empty[path]) empty[path] = reasonFor(path, entryOf(path));
  return { snapshot, sources, empty };
}

module.exports = { officialSnapshot, quartersOnOneBasis };
