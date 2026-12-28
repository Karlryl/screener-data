'use strict';
/**
 * lib/sec-balance-days.js: which filing prints the whole balance sheet of a day, and what later filings print of it in part (W17, method question 9).
 *
 * A later filing often carries a few rows of an older day: opening amounts of its cash flow and equity statements, or a table of corrected
 * figures. SEC's data sets put them into the balance sheet under the older day, sometimes with both totals (CSX 2024: 17 of 34 rows). Such a part
 * never answers for the day. The newest whole sheet does, and every later part is held against it row by row.
 *
 * Whole is a sheet whose content shows it: total assets and the total of the other side are printed, above zero and equal (funds: liabilities
 * and net assets give total assets), and either
 *  - the printed rows of both sides add up to them, or
 *  - no row is missing that the whole sheet before it prints with an amount, unless the filing dropped that row from its own newest column too;
 *    for a day no filing before it prints, no row that its own newest column prints with an amount, or none of the sheet the issuer has withdrawn.
 * The first filing that prints its own report day needs no such proof: there is nothing it could replace, and printedLines refuses what is unusable.
 * What this cannot see: a move between rows that the later part does not print. The older figure stands then, as the last one filed for its row.
 */
const { pageHalf } = require('./sec-printed-lines.js');
const OTHER_MEASURES = require('../configs/sec-other-measures.json').entries;
const GAAP = 'us-gaap:', OTHER_SIDE = /^total liabilities.* and .*(equity|deficit|capital|interests?|net assets)/i;
const SUBTOTAL = /^(AssetsCurrent|AssetsNoncurrent|Liabilities|LiabilitiesCurrent|LiabilitiesNoncurrent|StockholdersEquity|StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest)$/;
const NET = /^(StockholdersEquity|StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest|AssetsNet|PartnersCapital|MembersEquity)$/;
const nameOf = (r) => (r.concept.startsWith(GAAP) ? r.concept.slice(GAAP.length) : ''), at = (r, key) => (Number.isFinite(r.values[key]) ? r.values[key] : null);
const isOther = (r) => nameOf(r) === 'LiabilitiesAndStockholdersEquity' || OTHER_SIDE.test(r.label.trim()), isCount = (r) => /shares/i.test(r.unit || ''), isSum = (r) => SUBTOTAL.test(nameOf(r)) || /^total\b/i.test(r.label.trim());

/** Half the unit amounts are printed in: the largest power of ten that divides them all. Values per share are no whole numbers and say nothing. */
function halfUnit(amounts) {
  const whole = amounts.filter((v) => v && Number.isInteger(v));
  let unit = 1;
  while (unit < 1e9 && whole.length && whole.every((v) => v % (unit * 10) === 0)) unit *= 10;
  return unit / 2;
}

/** Whether rows in printed order add up to a total. A subtotal takes the place of the rows before it that give it; one that nothing gives means rows are missing. */
function addsUp(rows, key, total, half) {
  const left = [], close = (a, b, n) => Math.abs(a - b) <= half * (n + 1);
  for (const r of rows) {
    const v = at(r, key);
    if (v === 0) continue;
    let sum = 0, folded = 0;
    for (let n = 1; n <= left.length; n++) { sum += left[left.length - n]; if (n > 1 && close(sum, v, n)) folded = n; }
    if (folded) left.splice(left.length - folded, folded, v);
    else if (isSum(r) && left.at(-1) === v) continue;   // a sum of one row
    else if (isSum(r)) return false;
    else left.push(v);
  }
  return left.length > 0 && close(left.reduce((a, v) => a + v, 0), total, left.length);
}

/** The column of one day in the balance sheet a filing prints: the statement as printedLines takes it, and its rows up to both totals. null: nothing printed. */
function column(statements, key) {
  const sheets = statements.filter((s) => s.kind === 'balance'), rows = (s) => s.rows.filter((r) => at(r, key) !== null);
  const s = sheets.find((x) => rows(x).length > 2 && rows(x).some((r) => nameOf(r) === 'Assets')) || sheets.find((x) => rows(x).length > 2) || sheets.find((x) => rows(x).length);
  if (!s) return null;
  const printed = rows(s), assets = printed.findIndex((r) => nameOf(r) === 'Assets'), other = printed.findIndex(isOther);
  // Funds print net assets and no total of the other side.
  const net = other < 0 && assets >= 0 ? printed.findLastIndex((r) => NET.test(nameOf(r))) : -1, debts = printed.find((r) => nameOf(r) === 'Liabilities'), end = Math.max(assets, other, net);
  const fine = pageHalf(s), half = fine < s.tol ? fine : Math.max(s.tol || 0, Math.min(5e5, halfUnit(s.rows.filter((r) => !isCount(r)).flatMap((r) => Object.values(r.values)))));
  const against = other >= 0 ? at(printed[other], key) : net >= 0 && debts ? at(debts, key) + at(printed[net], key) : null;
  const both = assets >= 0 && against !== null && at(printed[assets], key) > 0 && Math.abs(at(printed[assets], key) - against) <= (other >= 0 ? 2 : 3) * half;
  const sides = () => (assets < other ? [printed.slice(0, assets), printed.slice(assets + 1, other)] : [printed.slice(other + 1, assets), printed.slice(0, other)]);
  return { printed, half, key, sheet: end < 0 ? printed : printed.slice(0, end + 1), both, addsUp: () => both && other >= 0 && sides().every((side, i) => addsUp(side, key, at(printed[i ? other : assets], key), half)) };
}

/**
 * The balance sheets of all filings of a firm by day.
 * @param {Array<{accn: string, filed: string, end: string}>} docs Filings with figures. @param {Object<string, object[]>} prints Printed statements by filing.
 * @param {function(string, number): string} keyOf Day -> column key such as "202609|0".
 * @param {Array<{accn: string, filed: string, end: string}>} withdrawn Filings the issuer has withdrawn: they give no figure and only show what a whole sheet has.
 * @returns {{sheet: function(string, string): {rows: object[], half: number}, bothTotals: function(string, string): boolean, elsewhere: function(string, number, string): boolean, isPart: function(string, string): boolean, later: function(string, string): object[]}} isPart: whether a filing prints the day of a column key
 *   only in part; bothTotals: whether such a part prints total assets and the other side, equal; later: the parts of that day that filings after (or on the day of) the named one print, each with accn, filed, form, printed and half.
 */
function balanceDays(docs, prints, keyOf, withdrawn = []) {
  const gone = new Set(withdrawn.map((d) => d.accn)), days = new Map(), all = [...docs, ...withdrawn].filter((d) => prints[d.accn]).sort((a, b) => (a.filed < b.filed ? -1 : a.filed > b.filed ? 1 : a.accn < b.accn ? -1 : 1)), read = all.filter((d) => !gone.has(d.accn));
  const own = new Map(read.map((d) => [d.accn, column(prints[d.accn], keyOf(d.end))]));
  const judged = (key) => {
    if (days.has(key)) return days.get(key);
    const parts = new Map(); let whole = null, model = null;
    for (const d of all) {
      const c = column(prints[d.accn], key);
      if (!c) continue;
      if (gone.has(d.accn)) { if (keyOf(d.end) === key) model = c; continue; }
      const mine = keyOf(d.end) === key, dropped = (r) => !mine && !own.get(d.accn)?.printed.some((x) => x.concept === r.concept);
      const there = new Set(c.printed.map((r) => r.concept)), holds = (x) => x.sheet.every((r) => isCount(r) || at(r, key) === 0 || there.has(r.concept) || dropped(r));
      const lacksNothing = () => (whole ? holds(whole) : (model && holds(model)) || own.get(d.accn)?.sheet.every((r) => isCount(r) || at(r, keyOf(d.end)) === 0 || there.has(r.concept)));
      if (c.printed.length > 2 && ((mine && !whole) || c.addsUp() || (c.both && lacksNothing()))) whole = c; else parts.set(d.accn, { accn: d.accn, form: d.form, filed: d.filed, ...c });
    }
    days.set(key, parts);
    return parts;
  };
  const filed = new Map(docs.map((d) => [d.accn, d.filed]));
  /** Whether an amount is that of another day: segment tables carry the total of the last year end under the day of the quarter (General Dynamics, Commercial Metals). */
  const elsewhere = (concept, val, key) => Math.abs(val) >= 2000 * halfUnit([val]) && read.some((d) => keyOf(d.end) !== key && own.get(d.accn)?.printed.some((r) => r.concept === concept && at(r, keyOf(d.end)) === val));
  /** All rows of a day's sheet in one filing. */
  const sheet = (accn, key) => { const c = column(prints[accn], key); return { rows: c.sheet, half: c.half }; };
  return { sheet, elsewhere, isPart: (accn, key) => judged(key).has(accn), bothTotals: (accn, key) => !!judged(key).get(accn)?.both, later: (accn, key) => [...judged(key).values()].filter((p) => p.filed >= filed.get(accn)) };
}

/** Which lines a sum of the balance sheet contains; assets stand against liabilities and equity. */
const CONTAINS = Object.freeze({ currentAssets: ['cash', 'shortTermInvestments', 'receivables'], assets: ['currentAssets', 'netPPE'], debtCurrent: ['longTermDebtCurrent', 'shortTermBorrowings'], longTermDebtTotal: ['longTermDebtNoncurrent', 'longTermDebtCurrent'],
  totalDebt: ['longTermDebtNoncurrent', 'debtCurrent', 'longTermDebtTotal'], currentLiabilities: ['debtCurrent'], liabilities: ['currentLiabilities', 'longTermDebtNoncurrent'] });
/** Why a line that a later filing prints differently is empty, and one that rests on it. */
const ANOTHER_FIGURE = 'later-filing-prints-another-figure', NOT_PROVEN = 'later-filing-prints-a-close-figure-rounding-not-proven', ANOTHER_MEASURE = 'later-filing-prints-another-measure';
const RESTS_ON_CHANGE = 'depends-on-a-restated-figure', RESTS_ON_UNPROVEN = 'depends-on-a-figure-without-proof';
const AGAINST = Object.freeze({ assets: ['liabilities', 'equity'], liabilities: ['assets', 'equity'], equity: ['assets', 'liabilities'] });


/**
 * What a later part of a sheet leaves open in the figures of the whole one.
 * @param {Object<string, object[]>} used Line -> printed rows of the whole sheet behind its figure. @param {object[]} sheet All rows of that sheet. @param {number} half Half its printed unit.
 * @param {function(string, number, string): boolean} [elsewhere] See balanceDays.
 * @param {object[]} parts Entries of `later`, oldest first; the newest one that prints a row decides for it. An amount repeats the figure within half the rougher unit of the two
 *   sheets (in the same unit only if it is equal: Chemours corrected by one million), or within the accuracy filed with it (row.rough, lib/sec-stated-accuracy.js); zeros at the end of a single amount say nothing (Ally Financial: 192,877, restated 192,800). @param {string} key Column key of the day.
 * @returns {Map<string, {reason: string, accn?: string, other?: number[]}>} The lines that no longer stand.
 */
function leftOpen(used, sheet, half, parts, key, elsewhere = () => false) {
  const twins = new Map(), widest = Math.max(half, ...parts.map((p) => p.half));
  const twin = (r) => {
    if (!twins.has(r)) twins.set(r, parts.map((p) => { const hits = p.printed.filter((x) => x.concept === r.concept), hit = hits.find((x) => x.label === r.label) || hits[0]; return hit && { val: at(hit, key), half: Math.max(p.half, hit.rough?.[key] || 0), known: !!hit.rough, accn: p.accn }; }).filter((x) => x && !elsewhere(r.concept, x.val, key)).at(-1) || null);
    return twins.get(r);
  };
  const change = (r) => { const t = twin(r); return !t ? null : Math.abs(t.val - at(r, key)) <= Math.max(half, t.half) ? 0 : t.val - at(r, key); };
  // Only the reason, never the figure: a difference of up to one unit of a later sheet in a rougher unit, or, where no accuracy is on file, the right rounding of up to one percent.
  const kind = (r) => {
    const t = twin(r), was = at(r, key), unit = 2 * halfUnit([t.val]), gap = Math.abs(t.val - was);
    if (OTHER_MEASURES.some((m) => m.accn === t.accn && m.concept === r.concept && m.value === t.val && m.day.slice(0, 7).replace('-', '') + '|0' === key)) return ANOTHER_MEASURE;
    return (t.half > half && gap <= half + 2 * t.half) || (!t.known && gap <= Math.abs(was) / 100 && Math.round(was / unit) * unit === t.val) ? NOT_PROVEN : ANOTHER_FIGURE;
  };
  const open = new Map(), again = new Set(), moved = new Map();
  for (const [line, rows] of Object.entries(used)) {
    const by = rows.map(change);
    if (by.some((x) => x)) { const kinds = rows.filter((r, i) => by[i]).map(kind); open.set(line, { reason: [ANOTHER_FIGURE, ANOTHER_MEASURE, NOT_PROVEN].find((k) => kinds.includes(k)), accn: rows.map(twin).filter(Boolean)[0].accn, other: rows.map((r) => twin(r)?.val ?? null) }); if (!by.includes(null)) moved.set(line, by.reduce((a, x) => a + x, 0)); } else if (!by.includes(null)) again.add(line);
  }
  // A line that rests on a real change and on an unproven one follows the change.
  const real = (line) => [ANOTHER_FIGURE, RESTS_ON_CHANGE].includes(open.get(line)?.reason);
  const doubt = (line, from) => {
    const reason = real(from) ? RESTS_ON_CHANGE : RESTS_ON_UNPROVEN;
    if (!used[line] || again.has(line) || (open.has(line) && !(reason === RESTS_ON_CHANGE && open.get(line).reason === RESTS_ON_UNPROVEN))) return false;
    open.set(line, { reason });
    return true;
  };
  // The rows between two sums: when their printed changes give the whole change of the sum, nothing else in it moved (CSX).
  const place = (is) => sheet.findIndex(is), scope = { currentAssets: [0, place((r) => nameOf(r) === 'AssetsCurrent')], assets: [0, place((r) => nameOf(r) === 'Assets')], liabilities: [place((r) => nameOf(r) === 'Assets') + 1, place((r) => nameOf(r) === 'Liabilities')] };
  const explained = (sum) => {
    const [from, to] = scope[sum] || [0, -1], n = Math.max(0, to - from);
    return moved.has(sum) && n > 0 && Math.abs(sheet.slice(from, to).filter((r) => !isSum(r)).reduce((a, r) => a + (change(r) || 0), 0) - moved.get(sum)) <= 2 * widest * (n + 1);
  };
  const down = (sum) => { for (const p of CONTAINS[sum] || []) if (doubt(p, sum)) down(p); };
  for (const sum of Object.keys(CONTAINS)) if (moved.has(sum) && !explained(sum)) down(sum);
  for (const [side, others] of Object.entries(AGAINST)) if (moved.has(side)) others.forEach((o) => doubt(o, side));
  for (let more = true; more;) {
    more = false;
    for (const [sum, parts] of Object.entries(CONTAINS)) for (const p of parts) if (open.has(p) && doubt(sum, p)) more = true;
  }
  return open;
}

/** The totals of a sheet that can stand without its rows. */
const SHEET_TOTALS = Object.freeze(['assets', 'currentAssets', 'liabilities', 'currentLiabilities', 'equity']);

module.exports = { balanceDays, leftOpen, SHEET_TOTALS };
