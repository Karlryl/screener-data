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
const COMMISSION = /^(less:? )?(address |voyage |brokerage )?commissions?\b/i, SPENT = /expens|cost|subcontract|subconsult|purchase|material/i;
const ROYALTY = /royalt/i, OTHER_SALES = /^(total )?other (operating )?(revenues?|sales)\b/i;
// Not sold to customers: other income, gains, finance income, profits of associates. A total that holds one of them is no revenue, whatever its name.
const NOT_SOLD = /^(net )?other (net )?(operating )?income|\bgains?\b|^(net )?financ(e|ial) income|^investment income|share (of|in) .*(profit|loss|earnings|results?|income)|associat|joint venture|equity.account|disposal|ShareOfProfit/i;
const BESIDE = /other|gains?\b|benefit|fair value|financ|grant|surcharge/i; // may stand between the revenue and a total that is more than revenue
const COST = /Cost|(?<!Income)Expense|ProfitLoss|OperatingIncome|Purchase|Material|Depreciation/;
const REVENUE_AND_INCOME = 'ifrs:RevenueAndOperatingIncome';
const MINORITY = /non-?\s?controlling|minorit/i;
const ONE_CLASS = /limited partner|general partner|preferred|preference|\bclass [a-z]\b/i;
const OWNERS = /attributable to|shareholders?|equity ?holders|owners|controlling interest/i;
const LOSS = /\bloss(es)?\b/i, GAIN = /income|profit|earnings|gain|result/i;
const has = (v) => v !== null && v !== undefined;
const close = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b), 1);

/** Notes and brackets of a printed name are no part of it: "Revenue (Note 4)", "Revenues (including related parties of ...)". */
const bare = (label) => label.replace(/\s*\([^()]*(\([^()]*\)[^()]*)*\)/g, ' ').replace(/\s+/g, ' ').trim();

/** The figure of a row in one column: null when it is not printed there, 'conflict' when the filing gives two different ones. */
function cell(row, column, unit) {
  const v = [...new Set(row.cells.filter((c) => c[0] === column.end && c[1] === column.months && c[2] === unit).map((c) => c[3]))];
  return !v.length ? null : v.length > 1 ? 'conflict' : v[0];
}

const isSales = (label) => SALES.test(label) && !NO_SALES.test(label) && !DEDUCTION.test(label.replace(/net of .*$/i, ''));
const PROFIT = /:(ProfitLoss|NetIncomeLoss|ProfitLossAttributableToOwnersOfParent)$/;

/**
 * The income statement of a filing: the first statement with revenue and with a tax or profit row. SEC cannot always tell which statement a page is, and calls
 * the statement of other comprehensive income the income statement then; so the rows decide, not the name. Behind them stand the statements that print only a profit.
 */
function incomeStatements(filing) {
  const list = ['income', 'unclassified', 'comprehensive'].flatMap((kind) => filing.statements.filter((s) => s.kind === kind)), some = (s, f) => s.rows.some(f);
  return list.filter((s) => some(s, (r) => (REVENUE.has(r.concept) || isSales(bare(r.label)))) && some(s, (r) => (PROFIT.test(r.concept) || /BeforeTax|IncomeTaxExpense/.test(r.concept)) && r.cells.length))
    .concat(list.filter((s) => some(s, (r) => PROFIT.test(r.concept) && r.cells.length)));
}

/**
 * The currency of the statement. A column counts for a currency only when it fills at least half as many rows as the fullest column: a translation for the
 * reader's convenience fills one column, a figure per share in a second currency only a row.
 * @param {object[]} rows Rows of the income statement.
 * @returns {{unit: string, extra: string[]}|null} null when two currencies fill the same number of columns, or none.
 */
function currencyOf(rows) {
  const filled = new Map(), seen = new Map();
  for (const r of rows) for (const k of new Set(r.cells.map((c) => c.slice(0, 3).join('|')))) filled.set(k, (filled.get(k) || 0) + 1);
  const full = Math.max(0, ...filled.values());
  for (const [k, n] of filled) { const unit = k.split('|')[2]; seen.set(unit, (seen.get(unit) || 0) + (n >= full / 2 ? 1 : 0)); }
  const list = [...seen].sort((a, b) => b[1] - a[1]);
  return !list.length || (list[1] && list[1][1] === list[0][1]) ? null : { unit: list[0][0], extra: list.slice(1).map((l) => l[0]) };
}

/**
 * The same month end one year earlier.
 * @param {string} end Last day of a month, YYYY-MM-DD.
 * @returns {string} Last day of that month a year before.
 */
const yearBefore = (end) => { const y = Number(end.slice(0, 4)) - 1, m = Number(end.slice(5, 7)); return y + end.slice(4, 8) + String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0'); };

/**
 * The printed total of sales for one column.
 * @param {object[]} rows Rows of the income statement in printed order. @param {{end: string, months: number}} column Period. @param {string} unit Currency.
 * @returns {{value: number, label: string, concept: string}|{value: null, reason: string, label?: string}} The total, or why no row proves one.
 */
function revenueOf(rows, column, unit) {
  const printed = rows.map((r, i) => ({ r, i, label: bare(r.label), v: cell(r, column, unit) })).filter((x) => has(x.v));
  const no = (reason, x) => ({ value: null, reason, ...(x ? { label: x.r.label } : {}) }), sum = (list) => list.reduce((a, x) => a + x.v, 0);
  const sales = printed.filter((x) => (REVENUE.has(x.r.concept) || /^(own|ifrs|us-gaap):\w*(Revenue|Sales|Turnover)/.test(x.r.concept)) && isSales(x.label));
  let known = sales.filter((x) => REVENUE.has(x.r.concept) || TOTAL.test(x.label));
  // A total with another name is one when the rows of sales directly above it add up to it.
  for (const x of printed) if (REVENUE.has(x.r.concept) && !sales.includes(x)) { const above = []; for (let k = printed.indexOf(x) - 1; k >= 0 && isSales(printed[k].label); k--) above.push(printed[k]); if (above.length > 1 && close(sum(above), x.v)) return { value: x.v, label: x.r.label, concept: x.r.concept }; }
  // The first amount of the statement is the revenue when it is called so and no other row of sales stands on the statement, printed or empty.
  const first = printed[0], alone = first && (REVENUE.has(first.r.concept) || (/:Revenues?From/.test(first.r.concept) && isSales(first.label))) && !rows.some((r) => r !== first.r && r.concept !== first.r.concept && (r.concept === REVENUE_AND_INCOME || isSales(bare(r.label))));
  if (!known.length && alone) known = [first];
  if (!known.length) {
    if (rows.some((r) => REVENUE.has(r.concept) && !r.cells.length)) return no('revenue-printed-only-for-parts-of-the-firm');
    const total = printed.find((x) => x.r.concept === REVENUE_AND_INCOME && SALES.test(x.label));
    return total ? no('total-includes-other-income', total) : sales.length ? no('no-total-of-the-revenue-rows', sales[0]) : no('no-revenue-row');
  }
  if ([...sales, ...known].some((x) => x.v === 'conflict')) return no('two-figures-for-one-row');
  const pure = known.filter((x) => !OTHER_INCOME.test(x.label));
  if (!pure.length) return no('total-includes-other-income', known[0]);
  let best = pure.reduce((a, x) => (x.v > a.v ? x : a));
  // Sales before excise duty or royalties stand above the sales after them: the net row is the revenue when what is printed between them is the difference.
  const taken = (from, to) => printed.filter((d) => d.i > from && d.i < to && has(d.v) && d.v !== 'conflict' && (DEDUCTION.test(d.r.label) || COMMISSION.test(d.label) || (ROYALTY.test(d.r.label) && !SALES.test(d.r.label))));
  const net = sales.find((x) => { const d = taken(best.i, x.i); return x.i > best.i && x.v < best.v && d.length && [...d.map((y) => Math.abs(y.v)), d.reduce((a, y) => a + Math.abs(y.v), 0)].some((m) => close(best.v - m, x.v)); });
  if (net) best = net;
  // Another net row that the rows between explain: after costs (work passed on to others) the gross stays the revenue; anything else is not known.
  const lower = !net && sales.find((x) => { const d = printed.filter((y) => y.i > best.i && y.i < x.i && y.v !== 'conflict'); return x.v < best.v && d.length && !d.some((y) => isSales(y.label)) && close(best.v - d.reduce((a, y) => a + Math.abs(y.v), 0), x.v) && !d.every((y) => SPENT.test(y.r.label)); });
  if (lower) return no('net-revenue-below-for-an-unknown-reason', lower);
  if (!(best.v > 0)) return no('revenue-zero-or-negative', best);
  if (!net && /^gross\b/i.test(best.label) && taken(best.i, (printed.find((x) => x.i > best.i) || best).i + 1).length) return no('gross-before-deductions', best);
  const notSold = (list) => list.find((x) => x.v && NOT_SOLD.test(x.label + ' ' + x.r.concept.split(':')[1]));
  const inside = notSold(printed.filter((x) => x.i < best.i));
  if (inside) return no('total-includes-other-income', inside);
  const larger = sales.find((x) => x.v > best.v && !OTHER_INCOME.test(x.label) && x.i > best.i);
  if (larger) return no('larger-revenue-row-on-the-statement', larger);
  const after = printed.filter((x) => x.i > best.i), excise = !net && after.find((x) => x.v && /excise/i.test(x.label));
  const hit = { value: best.v, label: best.r.label, concept: best.r.concept, ...(excise ? { note: 'excise-printed-below-not-deducted' } : {}) };
  // Parts may stand below their total, whatever they are called: then the rows below add up to it. Costs and the profit always add up to the revenue, so they end the sum.
  for (let k = 0, run = 0; k < after.length && run < best.v && !COST.test(after[k].r.concept); k++) { run += after[k].v; if (k && close(run, best.v)) { const part = notSold(after.slice(0, k + 1)); return part ? no('total-includes-other-income', part) : hit; } }
  // Otherwise a further row of sales is not in it; the gross profit can prove that both together are the revenue.
  const more = [];
  for (const x of after) { if (!isSales(x.label) || OTHER_INCOME.test(x.label)) break; if (x.v && !PART.test(x.r.label) && x.r.concept !== best.r.concept) more.push(x); }
  if (more.length) {
    const at = (concept) => printed.find((x) => x.r.concept === concept), gross = at('ifrs:GrossProfit') || at('us-gaap:GrossProfit'), cost = at('ifrs:CostOfSales') || at('us-gaap:CostOfRevenue');
    const all = best.v + sum(more);
    return gross && cost && close(all - Math.abs(cost.v), gross.v) ? { value: all, label: [best, ...more].map((x) => x.r.label).join(' + '), concept: [best, ...more].map((x) => x.r.concept).join(' + '), derivation: 'sum-of-the-rows-proven-by-the-gross-profit' } : no('further-revenue-beside-the-total', more[0]);
  }
  const gross = after.findIndex((x) => /:GrossProfit$/.test(x.r.concept)), later = after.slice(0, gross < 0 ? undefined : gross).find((x) => x.v && OTHER_SALES.test(x.label));
  if (later) return no('further-revenue-beside-the-total', later);
  // A total of revenue and income below: what stands between has to be other income, not more revenue under another name (interest of a bank, fees).
  const total = after.find((x) => x.v > best.v * (1 + 1e-6) && (x.r.concept === REVENUE_AND_INCOME || (/revenue|sales/i.test(x.label) && OTHER_INCOME.test(x.label))));
  const between = total && after.find((x) => x.i < total.i && x.v && (!BESIDE.test(x.r.label) || /^interest/i.test(x.label)));
  return between ? no('further-revenue-beside-the-total', between) : hit;
}

/**
 * Whether the sign of a printed profit is certain. Pages print a loss as "Net loss 42" or "Net loss (42)", and "(Income) loss" turns it round: under a name
 * that says only loss a positive figure proves nothing, and under a turned name no figure does.
 */
const signProven = (label, v) => !/\((income|profit|earnings|gain)s?\)\W*(and )?loss/i.test(label) && !(v > 0 && LOSS.test(label) && !GAIN.test(label));

/** Whether any statement of the filing but the cash flows prints minorities with an amount: many firms show them only below the comprehensive income or in the balance sheet. */
const hasMinorities = (filing) => filing.statements.some((s) => s.kind !== 'cash' && s.rows.some((r) => (MINORITY.test(r.label) || /:(MinorityInterest|NoncontrollingInterests?)$|(?<!Including\w*)AttributableTo\w*NoncontrollingInterests?$/.test(r.concept)) && r.cells.some((c) => c[3])));

/** Profit of the owners of the parent; the profit of all only where the filing prints no minorities (`shared`). */
function netIncomeOf(rows, column, unit, shared) {
  const at = (r) => cell(r, column, unit), find = (names) => rows.find((r) => names.includes(r.concept) && has(at(r)));
  let own = find(['ifrs:ProfitLossAttributableToOwnersOfParent', 'us-gaap:NetIncomeLoss']), all = find(['ifrs:ProfitLoss', 'us-gaap:ProfitLoss']);
  // Some filers tag the profit of all as NetIncomeLoss: without another total and without a name that says whose it is, it is the profit of all.
  if (own && !all && own.concept === 'us-gaap:NetIncomeLoss' && !OWNERS.test(own.label)) { all = own; own = null; }
  const others = rows.filter((r) => !/comprehensive|translation|PerShare/i.test(r.label + r.concept) && (/ProfitLoss\w*AttributableToNoncontrollingInterests$|NetIncomeLossAttributableTo\w*NoncontrollingInterests?$|:MinorityInterest\w*$|^own:NoncontrollingInterestInNetIncome/.test(r.concept) || MINORITY.test(r.label)));
  const minority = [...new Map(others.map((r) => [r.concept, at(r)])).values()].filter((v) => has(v) && v !== 0 && v !== 'conflict');
  const no = (reason, r) => ({ value: null, reason, ...(r ? { label: r.label } : {}) });
  let hit = own || all;
  if (!hit) return no('no-net-income-row');
  if (at(hit) === 'conflict') return no('two-figures-for-one-row');
  if (/continuing|before/i.test(hit.label) && !/discontinued/i.test(hit.label)) return no('label-names-another-line', hit);
  if (ONE_CLASS.test(hit.label) && all && !close(at(all), at(hit))) return no('profit-of-one-class-of-owners', hit);
  if (!own && (shared || minority.length || others.some((r) => !r.cells.length))) {
    // The owners' share under another tag counts when it and the minorities add up to the profit of all.
    const rest = Math.abs(minority.reduce((a, v) => a + v, 0));
    hit = minority.length && rows.find((r) => r !== all && !others.includes(r) && !ONE_CLASS.test(r.label) && OWNERS.test(r.label + ' ' + r.concept) && !/comprehensive|PerShare|continuing/i.test(r.label) && has(at(r)) && at(r) !== 'conflict' && close(Math.abs(at(all) - at(r)), rest));
    if (!hit) return no('profit-before-minorities', all);
  }
  const v = at(hit);
  // "Equity holders of the parent" says neither profit nor loss: then the profit of all has to, with the same sign.
  const named = LOSS.test(hit.label) || GAIN.test(hit.label), total = named ? hit : all || rows.find((r) => /:(ProfitLoss|IncomeLoss)FromContinuingOperations$/.test(r.concept) && has(at(r)) && at(r) !== 'conflict');
  if (v && (!total || !signProven(total.label, at(total)) || (total !== hit && at(total) * v < 0 && !close(Math.abs(at(total) - v), Math.abs(minority.reduce((a, m) => a + m, 0)))))) return no('sign-not-proven', hit);
  return { value: v, label: hit.label, concept: hit.concept };
}

/**
 * Whether a row tagged as operating income is only the sum of the items below the gross profit (or below the revenue): then a later row is that base plus this row.
 */
function isSubtotal(rows, column, unit, hit, v) {
  const at = (r) => cell(r, column, unit), i = rows.indexOf(hit), later = rows.slice(i + 1).map(at).filter(Number.isFinite);
  return rows.slice(0, i).some((r) => (/:GrossProfit$/.test(r.concept) || REVENUE.has(r.concept)) && at(r) > 0 && v && later.some((x) => close(x, at(r) + v)));
}

/** Operating income and gross profit: one concept each, and a name that says so. */
function namedOf(rows, column, unit, concepts, is, not) {
  const hit = rows.find((r) => concepts.includes(r.concept) && has(cell(r, column, unit)));
  if (!hit) return { value: null, reason: 'not-on-statement' };
  const v = cell(hit, column, unit), label = bare(hit.label);
  if (v === 'conflict') return { value: null, reason: 'two-figures-for-one-row' };
  if (!signProven(hit.label, v)) return { value: null, reason: 'sign-not-proven', label: hit.label };
  const cost = /GrossProfit$/.test(hit.concept) ? rows.filter((r) => /:CostOf(Sales|Revenue)$/.test(r.concept)) : [];
  if (cost.length && !cost.some((r) => has(cell(r, column, unit)))) return { value: null, reason: 'costs-without-an-amount', label: hit.label };
  if (!/GrossProfit$/.test(hit.concept) && isSubtotal(rows, column, unit, hit, v)) return { value: null, reason: 'subtotal-below-the-gross-profit', label: hit.label };
  return is.test(label) && !not.test(label) ? { value: v, label: hit.label, concept: hit.concept } : { value: null, reason: 'label-names-another-line', label: hit.label };
}

/** All four lines of one column. */
function linesOf(rows, column, unit, shared) {
  return {
    revenue: revenueOf(rows, column, unit),
    netIncome: netIncomeOf(rows, column, unit, shared),
    operatingIncome: namedOf(rows, column, unit, ['ifrs:ProfitLossFromOperatingActivities', 'us-gaap:OperatingIncomeLoss'], /operating|from operations|from operation\b/i, /before|pre-?tax|non-?operating|financ|associat|equity/i),
    grossProfit: namedOf(rows, column, unit, ['ifrs:GrossProfit', 'us-gaap:GrossProfit'], /gross\W+(profit|margin|income|loss|result|earnings|\(loss)/i, /before|adjusted/i),
  };
}

/**
 * The month (YYYY-MM) an exact last day belongs to in SEC's data sets: a day up to the 15th belongs to the month before.
 * @param {string} day YYYY-MM-DD. @returns {string} YYYY-MM.
 */
function monthOf(day) {
  let y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
  if (Number(day.slice(8, 10)) <= 15 && !--m) { m = 12; y--; }
  return y + '-' + String(m).padStart(2, '0');
}

/**
 * What one filing proves.
 * @param {object} filing One filing: form, filed, statements. @param {string} accn Its accession number.
 * @returns {{accn: string, form: string, filed: string, currency: string, convenience: string[], periods: object[]}|{accn: string, form: string, filed: string, reason: string}}
 *   periods: every printed column of 3, 6, 9 or 12 months, newest first and the shortest first within a day, each with end, months and four lines.
 */
function readForeignFiling(filing, accn) {
  const head = { accn, form: filing.form, filed: filing.filed, period: filing.period }, list = incomeStatements(filing), s = list[0];
  if (filing.reason) return { ...head, reason: filing.reason };
  if (!s) return { ...head, reason: filing.problems?.length ? 'statement-page-not-readable' : 'no-income-statement-in-the-structured-data' };
  // Two income statements (of a predecessor, of a subsidiary) that give one period two revenues: nothing here says which one is the firm.
  const amounts = (x) => new Map(x.rows.filter((r) => REVENUE.has(r.concept)).flatMap((r) => r.cells.map((c) => [r.concept + c.slice(0, 3).join('|'), c[3]]))), mine = amounts(s);
  if (list.some((x) => [...amounts(x)].some(([k, v]) => mine.has(k) && !close(v, mine.get(k))))) return { ...head, reason: 'two-income-statements-with-different-revenue' };
  const currency = currencyOf(s.rows);
  if (!currency) return { ...head, reason: 'several-currencies' };
  const columns = new Map(), shared = hasMinorities(filing);
  for (const r of s.rows) for (const [end, months, unit] of r.cells) if (unit === currency.unit && [3, 6, 9, 12].includes(months)) columns.set(end + '|' + months, { end, months });
  const periods = [...columns.values()].map((c) => ({ ...c, ...linesOf(s.rows, c, currency.unit, shared) })).filter((p) => has(p.revenue.value) || has(p.netIncome.value) || p.revenue.reason !== 'no-revenue-row')
    .sort((a, b) => (a.end < b.end ? 1 : a.end > b.end ? -1 : a.months - b.months));
  if (!periods.length) return { ...head, reason: 'no-figures-of-a-whole-period' };
  if (s.days) for (const p of periods) if (s.days[p.end + '|' + p.months]) p.day = s.days[p.end + '|' + p.months];
  return { ...head, currency: currency.unit, convenience: currency.extra, periods };
}

/**
 * The newest period of a filing beside the same period a year before, both from this filing.
 * @param {object} report Result of readForeignFiling.
 * @returns {{now: object, before: object}|{reason: string, detail?: string}} Two periods, or why there is no comparison.
 */
function comparisonOf(report) {
  if (report.reason) return { reason: report.reason };
  const newest = report.periods.filter((p) => p.end === report.periods[0].end), sold = newest.filter((p) => has(p.revenue.value));
  if (!sold.length) return { reason: 'no-revenue-in-the-newest-period', detail: newest[0].revenue.reason };
  let first = null;
  for (const now of sold) { // the shortest length that has a year before
    const before = report.periods.find((p) => p.months === now.months && p.end === yearBefore(now.end));
    const why = !before || !has(before.revenue.value) ? { reason: 'no-revenue-a-year-before', detail: before ? before.revenue.reason : 'not-in-this-filing' }
      : before.revenue.concept !== now.revenue.concept || before.revenue.label !== now.revenue.label ? { reason: 'revenue-row-changed-within-the-filing' } : null;
    if (!why) return { now, before };
    first ||= why;
  }
  return first;
}

module.exports = { readForeignFiling, comparisonOf, revenueOf, currencyOf, yearBefore, monthOf };
