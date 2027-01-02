'use strict';
/**
 * lib/sec-printed-lines.js: which rows of the printed statements of one filing give which official line (W17, shadow).
 *
 * companyfacts does not say where a figure stands: a segment figure from the notes and the line of the statement carry the same concept.
 * So a line is read from the statement itself: the row whose meaning fits, or the sum of rows that the statement prints apart. Every
 * other case gets a named reason. Statements come from SEC's data sets (scripts/sec-statement-sets.js) or pages (lib/sec-statement-page.js).
 */
const { judgeStatement, columnKey } = require('./sec-statement-page.js');
const { periodDays } = require('./sec-pit.js');

const GAAP = 'us-gaap:';
const name = (row) => (row.concept.startsWith(GAAP) ? row.concept.slice(GAAP.length) : '');
/** Footnotes and the words of the taxonomy in square brackets are no part of a name; anything else in them is ("[euro-denominated]"). */
const NOTE = /,?\s*\[\s*(?:(?:note|notes|see)\b[^\]]*|(?:\d+|[a-z]|[ivx]+)(?:\s*[,;]\s*(?:\d+|[a-z]|[ivx]+))*|member|abstract|line items|axis|domain|table|roll forward|text block)\s*\]/gi;
/** The tag without its prefix, also one of the firm's own. */
const tag = (row) => row.concept.replace(/^.*?:/, '');
const words = (row) => row.label.replace(/[‘’]/g, "'").replace(/[‐-―−]/g, '-').replace(/\s*\((in|note|notes|see|unaudited)\b[^)]*\)/gi, '').replace(NOTE, '').trim();
const num = (row, key) => (Number.isFinite(row.values[key]) ? row.values[key] : null);
const lacks = (reason, row) => ({ rows: null, reason, ...(row && { label: row.label, row }) });
const takes = (...rows) => ({ rows, reason: null });
/** A row the statement prints only for parts of the firm (a segment, a subsidiary): it stands there, but no figure of the whole firm does. */
const onlyParts = (r) => !/(Abstract|LineItems|Table|Axis|Domain|RollForward|Extensible(Enumeration|List))$/.test(r.concept) && Object.values(r.values).every((v) => v === null);
/** The same for one column; a page names the columns in which the parts carry an amount (EagleRock: only the year before). */
const partsIn = (r, key) => onlyParts(r) && (!r.parts || r.parts.includes(key));
const add = (rows, key) => rows.reduce((a, r) => a + num(r, key), 0);

/**
 * A statement page in the shape of the data sets: amounts in units, keyed by column, whole registrant only.
 * @param {{unit: number, rows: object[], columns: Array<string|null>}} page Result of readPage. @param {string} kind income, cash or balance.
 * @returns {{kind: string, rows: object[], tol: number}} tol is half the printed unit.
 */
function fromPage(page, kind) {
  // A balance sheet shows days, also where SEC's page sets a length above them (Clarivate, nVent: "9 Months Ended").
  const columns = kind === 'balance' ? page.columns.map((k) => k && k.replace(/\d+$/, '0')) : page.columns;
  // Lengths count in quarters (16 weeks are "4 Months Ended"); a column of an odd length never takes the place of a whole quarter beside it.
  const whole = new Set(columns.filter((k) => k && Number(k.split('|')[1]) % 3 === 0));
  const keys = columns.map((k) => { if (!k || whole.has(k)) return k; const q = k.replace(/\d+$/, (m) => Math.max(3, 3 * Math.round(m / 3))); return whole.has(q) ? null : q; });
  const foreign = page.currency !== undefined && page.currency !== 'USD'; // as in the data sets: a row without a unit is in US dollars
  const rows = page.rows.filter((r) => !r.member && r.values.length === page.columns.length).map((r) => {
    const values = {};
    keys.forEach((k, i) => { const v = r.values[i] === null ? null : r.values[i] * page.unit; if (k && v !== null) values[k] = k in values && values[k] !== v ? null : v; });
    return { concept: r.concept, label: r.label, ...(foreign && { unit: page.currency || 'unnamed' }), values };
  });
  // The data sets keep a row that only parts of the firm fill as a row without amounts; so does this (RH: term loans below the real estate loan),
  // at the end, because a page prints parts below the statement. Statements of subsidiaries on the same page (Dominion, PPL) are no parts.
  const known = new Set(rows.map((r) => r.concept)), parts = new Map();
  if (kind !== 'income') for (const r of page.rows) {
    if (!r.member || /LegalEntityAxis/.test(r.axis || '') || known.has(r.concept)) continue;
    const at = keys.filter((k, i) => k && r.values[i]);
    if (!parts.has(r.concept)) parts.set(r.concept, { concept: r.concept, label: r.label, values: {}, parts: [] });
    parts.get(r.concept).parts.push(...at);
  }
  rows.push(...[...parts.values()].filter((r) => r.parts.length));
  // What the page divides an amount of the statement into (products, services, interest): never a row, only to see what a total is made of (rule 10).
  const divided = kind !== 'income' ? [] : page.rows.filter((r) => r.member && r.part && !/LegalEntityAxis/.test(r.axis) && r.values.length === page.columns.length && r.values.some((v) => v))
    .map((r) => ({ concept: r.concept, part: r.part, axis: r.axis, values: Object.fromEntries(keys.flatMap((k, i) => (k && r.values[i] !== null ? [[k, r.values[i] * page.unit]] : []))) }));
  return { kind, rows, tol: page.unit / 2, ...(divided.length && { divided }) };
}

const REVENUE = new Set(['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet', 'RevenuesNetOfInterestExpense',
  'RegulatedAndUnregulatedOperatingRevenue', 'RegulatedOperatingRevenue', 'RevenuesExcludingInterestAndDividends', 'RealEstateRevenueNet', 'OilAndGasRevenue', 'HealthCareOrganizationRevenue', 'ElectricUtilityRevenue']);
const REVENUE_WORDS = /\brevenues?\b|\b(net|total|gross) sales\b|^sales\b|\bsales (and|to customers|, net)\b|\bturnover\b|total (net )?investment income$/i;
const NOT_REVENUE = /revenue shar|cost|expense|deferred|percent|% of|provision|allowance|(less|minus|in excess of|over|before|excluding|excess of) |loss from|income from operations|operating (income|profit)|gross (profit|margin)|taxes other|gains? on sale|sales? of (assets|business|propert|invest|securit)|marketing/i;
const NET_OF_INTEREST = /^(total )?net (operating )?revenues?|revenues?,? net of interest/i;
const PLUS_OTHER = /(and|&|plus) (net )?\(?(gains?|losses)\b|(and|&|plus|,) (other|non-?operating|investment|equity)( \w+){0,2} (income|gains?|losses)|(and|&) (other|income):?$|(and|&|plus) (\w+ ){0,3}(grants?|settlements?)\b/i;
const HEDGE = /derivativ|hedg|commodity (contract|price|risk)|mark-to-market|risk management/i;
const SPENDING = /cost|expens|purchased|benefits|compensation|salaries|payroll|fuel|materials|labor|provision|depreciation|amorti[sz]|general|administrative|research|selling|claims|interest on|wages|\brent\b|lease operating|taxes/i;
const PROFIT = /gross (profit|margin)|operating (income|profit|loss)|(income|loss|earnings) (\(loss\) )?(from|before)|net (income|loss|earnings)|margin$/i;
/** Income below or beside the sales that a statement adds to its total: shares in other firms, sales of assets, investments and plain other income (rule 7). */
const OUTSIDE_SALES = /^(net )?(equity in|income( \(loss\))? from equity)( \(?\w+\)?){0,3} (earnings|income|affiliates?|investees|investments)\b(?!.*\bother\b)|^(net )?\(?(gains?|loss(es)?)\)?( \(loss(es)?\)| \(gains?\)|, net)? (on|from) ((sales?|dispositions?|disposals?|divestitures?)( of (assets|propert(y|ies)|business(es)?))?|asset (sales|dispositions))( and other)?(, net)?$|^other income( \(loss\)| \(expense\))?(, net)?$|^investment( and other)? income( \(loss\))?(, net)?$|^interest, dividends and other income$|^((patent|legal|litigation) ){0,2}settlements?( gains?)?$/i;
/** Banks, lenders and brokers by industry code: their interest expense belongs to earning the revenue (rule 6). */
const isLender = (sic) => sic >= 6000 && sic < 6300;
const INTEREST_COST = /^(?!.*\b(net of|before|after|excluding)\b).*\binterest expense\b/i;
/** An amount printed beside the taken one, as named evidence. */
const amounts = (key, ...rows) => rows.map((r) => ({ label: r.label, value: num(r, key) }));
const isTotal = (r) => /\btotal\b/i.test(words(r)) && !/\btotal (\w+ )?(contracts?|products?|services?|rental|leases?|other|premium|interest|affiliates?|related|non-?interest|subscription|license)\b/i.test(words(r));

/** Total revenue of an income statement for one column: the printed total, never one of its parts. */
function revenueRow(rows, key, sic) {
  const v = (r) => num(r, key), valued = rows.filter((r) => v(r) !== null && !/per (common |diluted |basic )?(share|unit)/i.test(r.label));
  const named = (r) => { const l = words(r).replace(/,? (excluding|including) assessed tax|,? net of interest expense|,? before excise tax(es)?|,? net of (returns|allowances|discounts)[\w ,&]*|\b(and|&) other (operating )?income.*$/i, ''); return !NOT_REVENUE.test(l) && name(r) !== 'GrossProfit' && (REVENUE_WORDS.test(l) || (REVENUE.has(name(r)) && !SPENDING.test(l) && !PROFIT.test(l))); };
  const first = valued.findIndex((r) => !named(r) && !REVENUE.has(name(r)) && (SPENDING.test(words(r)) || PROFIT.test(words(r))));
  const block = first < 0 ? valued : valued.slice(0, first), seen = valued.filter(named);
  if (!seen.length) return lacks('not-on-statement');
  // A total below interest expense (brokers, banks) stands behind the first cost row; there only its name shows it.
  const heads = seen.filter((r) => block.includes(r)), later = seen.filter((r) => !block.includes(r) && REVENUE.has(name(r)) && (isTotal(r) || NET_OF_INTEREST.test(words(r)) || /^revenues?$/i.test(words(r)))), pool = [...heads, ...later];
  if (!pool.length) return lacks('revenue-not-at-the-head-of-the-statement', seen[0]);
  const close = (a, b) => Math.abs(a - b) <= 8 * rows.tol + 1e-9 * Math.abs(a);
  /** The rows directly above that add up to this one, the longest run first; null when none do. */
  const parts = (r) => { const above = valued.slice(0, valued.indexOf(r)); for (let from = 0; above.length - from > 1; from++) if (close(add(above.slice(from), key), v(r))) return above.slice(from); return null; };
  const totals = pool.filter(isTotal), top = pool.reduce((a, r) => (v(r) > v(a) ? r : a)), sums = pool.filter(parts);
  const pick = totals[totals.length - 1] || sums[sums.length - 1] || (pool.every((r) => v(r) === v(top)) ? top : null) ||
    // A last row named just "Revenues" is the total although rows of single segments above it are not in the reading.
    (/^(net )?revenues?$/i.test(words(top)) && pool.indexOf(top) === pool.length - 1 ? top : null);
  if (!pick) return lacks('several-revenue-rows-without-a-total', top);
  const above = valued.slice(0, valued.indexOf(pick)), own = parts(pick);
  const last = /^(net )?revenues?$/i.test(words(pick)) && pool.indexOf(pick) === pool.length - 1 && v(pick) > add(above, key);
  if (!totals.length && !own && !last && above.some((r) => !pool.includes(r) && v(r) !== 0)) return lacks('rows-above-do-not-add-up-to-it', pick);
  // The same statement can print sales with and without excise tax or interest expense. Where the printed row between them is just the difference,
  // sales count after excise tax (rule 5), and the total of a bank, lender or broker after interest expense, any other before it (rule 6).
  const at = (r) => valued.indexOf(r), differ = (r) => Math.abs(v(r) - v(pick)) > 2 * rows.tol, less = (a, cost, b) => at(a) < at(cost) && at(cost) < at(b) && Math.abs(v(a) - Math.abs(v(cost)) - v(b)) <= 3 * rows.step;
  const isNet = (r) => NET_OF_INTEREST.test(words(r)) || name(r) === 'RevenuesNetOfInterestExpense';
  const excise = valued.find((r) => /excise/i.test(words(r)) && !named(r) && v(r) !== 0 && seen.some((x) => at(x) < at(r)) && seen.some((x) => at(x) > at(r)));
  if (excise) {
    const before = seen.filter((r) => at(r) < at(excise)).pop(), after = seen.find((r) => at(r) > at(excise));
    return less(before, excise, after) && v(after) > 0 ? { ...takes(after), proof: 'after-excise-tax', definition: 'after-excise-tax', beside: amounts(key, before, excise) } : lacks('sales-before-and-after-excise-tax', excise);
  }
  const net = isNet(pick) && pool.some((r) => r !== pick && isTotal(r) && v(r) !== v(pick)) ? pick : [...pool, ...(isLender(sic) ? valued.filter((r) => name(r) === 'RevenuesNetOfInterestExpense' && REVENUE_WORDS.test(words(r))) : [])].find((r) => at(r) > at(pick) && differ(r) && isNet(r));
  if (net) {
    // Only the net total is printed as one: the revenue without interest and the net interest above it add up to it (Morgan Stanley).
    const cost = valued.filter((r) => at(r) < at(net) && INTEREST_COST.test(words(r))).pop(), left = valued[at(net) - 1];
    if (isLender(sic) && cost && at(cost) > at(pick) && at(left) >= at(cost) && /non-?\s?interest/i.test(words(pick)) && close(v(pick) + v(left), v(net))) return { ...takes(net), proof: 'after-interest-expense', definition: 'after-interest-expense', beside: amounts(key, cost) };
    const gross = cost && pool.filter((r) => r !== net && less(r, cost, net)).pop();
    if (!gross || !(v(net) > 0)) return lacks('two-revenue-totals-on-the-statement', net === pick ? pool.find((r) => r !== pick && isTotal(r) && v(r) !== v(pick)) : net);
    return isLender(sic) ? { ...takes(net), proof: 'after-interest-expense', definition: 'after-interest-expense', beside: amounts(key, gross, cost) } : { ...takes(gross), proof: 'before-interest-expense', definition: 'before-interest-expense', beside: amounts(key, cost, net) };
  }
  if (/non-?\s?interest/i.test(words(pick))) return lacks('only-part-of-revenue-on-statement', pick);
  // A hedging loss makes the total smaller than the sales above it; it belongs to the total (plan 7a, a).
  const hedgeLoss = (r) => valued.slice(valued.indexOf(r) + 1, valued.indexOf(pick)).some((x) => HEDGE.test(words(x)) && v(x) < 0);
  const larger = pool.find((r) => r !== pick && v(r) > v(pick) + 2 * rows.tol && !(own || []).includes(r) && !(totals.includes(pick) && hedgeLoss(r)));
  if (larger) return lacks('larger-revenue-row-on-the-statement', larger);
  // OppFi prints its revenue after the losses on its loans, other lenders print them as a cost; which one counts is not decided.
  const losses = (own || []).find((r) => v(r) < 0 && /change in fair value|provision|charge-?offs/i.test(words(r)) && /receivable|loans|credit loss/i.test(words(r)));
  if (losses) return lacks('revenue-after-credit-losses', losses);
  // "Revenues and other income" is revenue only where nothing but revenue and hedging results stands above it (plan 7a, a).
  // A row named only "Total" or "Revenues" says what it holds in the heading above it (EOG, Exxon Mobil). SEC's data sets carry no headings;
  // there a gain on the sale of assets above a bare "Total" tells the same. "Total revenues" with such a gain stays: the firm itself calls it revenue.
  const label = words(pick), bare = /^(total|(net |total )?revenues?)$/i.test(label);
  const heading = bare && rows.slice(0, rows.indexOf(pick)).reverse().find((r) => /Abstract$/.test(r.concept)), said = heading && REVENUE_WORDS.test(words(heading)) ? words(heading) : label;
  const sold = /^total$/i.test(label) && above.find((r) => v(r) !== 0 && /^GainLossOn(Disposition|Sale)Of(Assets|OilAndGas|Propert|Business)/.test(name(r)));
  const other = sold || (PLUS_OTHER.test(said) && (above.find((r) => v(r) !== 0 && !named(r) && !HEDGE.test(words(r))) || (!above.length && pick)));
  if (other) return operatingRevenue(rows, key, own, (r) => named(r) || (REVENUE.has(name(r)) && !SPENDING.test(words(r)) && !PROFIT.test(words(r)))) || lacks('total-includes-other-income', other);
  // Before the sums: with a revenue of zero the costs alone add up to their total, which would look like a larger revenue (Kymera).
  if (!(v(pick) > 0)) return lacks(v(pick) === 0 ? 'zero-revenue' : 'negative-revenue', pick);
  // Rows behind the revenue that the statement adds to a still larger total, unless that total says it holds other income.
  // A row named just "Total" shows it by the rows it adds: nothing but other income (Occidental).
  const rest = heads.includes(pick) ? valued.slice(valued.indexOf(pick) + 1, valued.indexOf(pick) + 13) : [], withOther = (i) => /other|income|gain/i.test(words(rest[i])) || (/^total$/i.test(words(rest[i])) && rest.slice(0, i).every((r) => v(r) === 0 || OUTSIDE_SALES.test(words(r))));
  for (let i = 1; i < rest.length; i++) if (v(rest[i]) > v(pick) && close(v(pick) + add(rest.slice(0, i), key), v(rest[i])) && !(REVENUE_WORDS.test(label) && withOther(i))) return lacks('larger-total-on-the-statement', rest[i]);
  // A bank prints its fees first and the total of the firm behind the net interest income (Bank of New York Mellon).
  const whole = !/^total (net )?revenues?$/i.test(label) && valued.slice(valued.indexOf(pick) + 1).find((r) => WHOLE_REVENUE.test(words(r)) && v(r) > v(pick) + rows.step);
  if (whole) return lacks('larger-total-on-the-statement', whole);
  const hedges = (own || above).filter((r) => HEDGE.test(words(r)) && v(r) !== 0);
  // What this total is as well, for filings of the firm that print more than one (oneDefinition in lib/sec-official-statements.js).
  const implied = own && above.some((r) => INTEREST_COST.test(words(r)) && v(r) !== 0) ? 'after-interest-expense' : null, unsplit = PLUS_OTHER.test(label) && !above.some((r) => v(r) === 0 && OUTSIDE_SALES.test(words(r)));
  return { ...takes(pick), ...(implied && { implied }), ...(unsplit && { unsplit }), proof: own ? 'sum-of-printed-rows' : totals.length ? 'printed-total' : 'only-revenue-row', ...(hedges.length && { hedging: amounts(key, ...hedges) }) };
}

/**
 * The printed rows of operating revenue above a total that holds other income as well (rule 7), hedging results with them. The rows must add up to the
 * total, so none of them overlap, and each must say what it is: one that may be both leaves the revenue empty (null).
 */
function operatingRevenue(rows, key, own, isSales) {
  const filled = (own || []).filter((r) => num(r, key) !== 0), hedges = filled.filter((r) => HEDGE.test(words(r))), sales = filled.filter((r) => !hedges.includes(r) && !OUTSIDE_SALES.test(words(r)));
  if (!sales.length || sales.some((r) => !isSales(r) || PLUS_OTHER.test(words(r)) || /\bother (operating )?income\b|\binterest\b/i.test(words(r))) || !(add([...sales, ...hedges], key) > 0)) return null;
  const outside = filled.filter((r) => !sales.includes(r) && !hedges.includes(r));
  return { ...takes(...filled.filter((r) => !outside.includes(r))), proof: 'operating-revenue-rows', beside: amounts(key, ...outside), ...(hedges.length && { hedging: amounts(key, ...hedges) }) };
}

/** One row of a statement by concept or label; several rows with different amounts are named, not chosen from. */
function oneRow(rows, key, { concepts, is, not, own }) {
  const valued = rows.filter((r) => num(r, key) !== null), fits = (r) => is.test(words(r)) && !(not && not.test(words(r)));
  const byConcept = valued.filter((r) => concepts.includes(name(r))), good = byConcept.filter(fits);
  const hits = good.length ? good : own ? valued.filter((r) => !byConcept.includes(r) && own.test(words(r)) && fits(r)) : [];
  if (!hits.length) return byConcept.length ? lacks('label-names-another-line', byConcept[0]) : lacks('not-on-statement');
  if (hits.some((r) => num(r, key) !== num(hits[0], key))) return lacks('several-rows-of-this-name', hits[1]);
  return takes(hits[0]);
}

const COST_TOTAL = /^(total )?costs? of (goods( and services)?|sales|revenues?|products?( and services?)?|services?)( sold)?$/i, EXPENSE_TOTAL = /^total (other )?operating expenses?(, net)?$/i, ALL_COSTS = /^total ((other|costs? of (revenues?|sales) and) )?operating expenses?(, net)?$/i;
/** Names of rows further down that the same difference can hit by chance. */
const FURTHER_DOWN = /before|\btax(es)?\b|^net (income|loss|earnings)|per (diluted |basic )?share/i;
/**
 * Gross profit or operating income under a name of the firm's own (rule 8). Gross profit: revenue less the printed total cost of revenue gives exactly
 * the row behind it, and operating expenses follow. Operating income: gross profit less the printed total of operating expenses gives it.
 * @returns {object|null} null when the rows do not prove it.
 */
function byArithmetic(rows, key, line, from, total = EXPENSE_TOTAL) {
  const v = (r) => num(r, key), valued = rows.filter((r) => v(r) !== null), start = from.rows?.length === 1 ? valued.indexOf(from.rows[0]) : -1, gross = line === 'grossProfit';
  if (start < 0) return null;
  const at = valued.findIndex((r, i) => i > start && (gross ? COST_TOTAL : total).test(words(r))), cost = valued[at], hit = valued[at + 1];
  if (!cost || !hit || FURTHER_DOWN.test(words(hit)) || Math.abs(v(valued[start]) - Math.abs(v(cost)) - v(hit)) > 3 * rows.step) return null;
  // The cost row is the whole of what stands between: alone, or as the sum of the rows above it.
  const between = valued.slice(start + 1, at), sum = between.reduce((a, r) => a + v(r), 0);
  if (between.length && Math.abs(Math.abs(sum) - Math.abs(v(cost))) > (between.length + 1) * rows.step) return null;
  if (gross ? name(hit) === 'OperatingIncomeLoss' || /operating|operations/i.test(words(hit)) || !valued.slice(at + 2).some((r) => /selling|general|administrative|marketing|research|operating expenses/i.test(words(r))) : between.some((r) => v(r) !== 0 && /\binterest\b|income tax|equity (in|method)|earnings of/i.test(words(r)))) return null;
  return { ...takes(hit), proof: gross ? 'revenue-less-cost-of-revenue' : 'gross-profit-less-operating-expenses', beside: amounts(key, valued[start], cost) };
}

/**
 * Operating income that the firm files as such under a name of another line: a name that says "before other income" or "before other items" is no other
 * line (Tarsus, Simon Property); any other name needs the total revenue or the gross profit less the printed total of the costs (Clover, Digital Turbine).
 * @returns {object|null} null when neither holds.
 */
function namedProfit(rows, key, hit, ask) {
  if (hit.reason !== 'label-names-another-line') return null;
  if (BEFORE_OTHER.test(words(hit.row))) { const named = oneRow(rows, key, NAMED_PROFIT); if (named.rows) return named; }
  const from = ask('grossProfit', key), proven = byArithmetic(rows, key, 'operatingIncome', from, ALL_COSTS), whole = proven ? null : byArithmetic(rows, key, 'operatingIncome', ask('revenue', key), ALL_COSTS);
  return proven || (whole && { ...whole, proof: 'revenue-less-operating-expenses' });
}

/** Names of the whole cost of revenue. The last three speak of goods, of services or of product sales alone and need a revenue that is nothing else (rule 10). */
const COST_NAMES = Object.freeze({
  all: /^(total )?costs? of (net )?(sales|revenues?|sales and (services?|revenues?)( revenues?)?|(goods|products?) and services?( sold| provided)?|(goods sold|products? sold) and services( provided)?|services( provided)? and (goods|products?) sold)$/i,
  goods: /^(total )?costs? of (goods|products?|merchandise)( sold)?$/i, services: /^(total )?costs? of services?( provided| rendered)?$/i, products: /^(total )?costs? of products? (sales|revenues?)$/i });
/** What a revenue must be made of for such a name to cover it. */
const COVERED = Object.freeze({ all: /./, goods: /\b(products?|goods|merchandise|sales|equipment|hardware)\b(?!.*\b(services?|licens|royalt|collaborat|other)\b)/i, services: /\b(services?|fees?)\b(?!.*\b(sales|products?|other)\b)/i, products: /\bproducts?\b(?!.*\b(services?|licens|royalt|collaborat|other)\b)/i });
const COST_LEFT_OUT = /exclu(d|s)|\bexcept\b|\bbefore\b|(shown|stated|presented|disclosed|reflected|listed|items) (separately|below)|\bnet of\b/i;
/** Income inside the revenue that has a cost of another name (interest expense, claims) or none. */
const FINANCE_INCOME = /\b(interest|financ\w*|premiums?|investments?|insurance|lending|mortgages?|loans?)\b/i;
/** Income beside the sales that the total revenue holds: Walmart's membership fees, Macy's credit cards, results of affiliates and of sales of assets. Whether the cost of sales covers it is a question of method. */
const OTHER_INCOME = /\bother\b|\bmembership\b|\bincome\b|\bcredit cards?\b|\bequity\b|\bearnings\b|\bgains?\b|\b(shares?|interests?)\b.*\b(results?|profits?|loss(es)?)\b|\bresults? (of|from)\b/i;
/** What speaks for income of another kind in a row that names a hedge too ("Hedge and other income"). */
const BESIDE_HEDGE = /\bother\b|\bmembership\b|\bcredit cards?\b|\bequity\b/i;
/** Costs that a row keeps out of the cost of sales by its concept or its name (Delek: "Operating expenses related to wholesale business"). */
const KEPT_OUT = /Exclu\w*From\w*Costs?Of/, OPERATING_COST_OF = /^operating (expenses?|costs?) (related|relating|attributable|for|of|from)\b/i;
/** Concepts of a cost of revenue. A row filed under one of them with a name that is no cost of revenue (Ziff Davis: "Direct costs") says that the cost is cut otherwise. */
const COST_CONCEPT = /^us-gaap:(CostOfRevenue|CostOfGoodsAndServicesSold|CostOfGoodsSold|CostOfServices)$/;
/** The name of a row without brackets, plural and closing words, to find the same row in another filing. */
const plainName = (s) => s.toLowerCase().replace(/\([^)]*\)?/g, ' ').replace(/&/g, ' and ').replace(/[^a-z]+/g, ' ').replace(/\b(expenses?|costs?|charges?|net|total|the)\b/g, (w) => (/^cost/.test(w) ? 'cost' : '')).replace(/s\b/g, '').replace(/\s+/g, ' ').trim();
const WEARS = /depreciation|depletion|amorti[sz]ation/i;
/** Costs that can belong to what was sold, whatever else their row says. */
const NEAR_COST = /\bcosts? of\b|inventor|royalt|freight|shipping|distribution|warehous|occupancy|\blabor\b|\bfuel\b|warrant(y|ies)|\boperations\b|infrastructure|fulfil|merchandise|content|\bprograms?\b|benefits?,|claims|medical|stock-based|share-based|\blease\b|\brent/i;
/** Overhead and one-off items by name: never a part of the cost of revenue that the statement shows apart. A name the list does not know leaves the line empty. */
const OVERHEAD = new RegExp(['\\b(selling|administrati(ve|on)|marketing|advertising|corporate)\\b', '\\bgeneral and\\b', '\\bresearch\\b', '\\b(product|software|systems?)( and [a-z]+)? development', '\\btechnology( and)? development', '^product and technology', '^engineering', 'in-?process', '\\bipr&?d\\b',
  'impairment', 'restructuring', 'rationali[sz]ation', 'reorgani[sz]ation', 'severance', 'workforce (reduction|rebalancing)', 'business optimization', '^business and asset actions$', '^write-?offs? of (goodwill|intangible)', 'insurance (proceeds|recover)', '^investment( and other)? income', 'integration', '\\b(acquisition|divestiture|separation|transaction|transformation|business combination|merger|exit)\\b', 'special (\\(gains|charges|items)', 'litigation|\\blegal\\b|settlement',
  '\\b(gains?|loss(es)?)\\b', '^(net )?equity\\b.*\\b(earnings|income)', '\\binterest\\b', 'contingent consideration', 'foreign (currency|exchange)', '^pre-?opening', 'credit loss|doubtful|bad debt',
  '^(all )?(other|sundry|miscellaneous)[\\W\\d]*((net|operating|non-?operating|and|income|expenses?|costs?|charges?|deductions?)[\\W\\d]*)*$'].join('|'), 'i');
const IS_OVERHEAD = /\b(selling|general|administrati(ve|on)|marketing)\b/i, IS_GROSS = (r) => name(r) === 'GrossProfit' || /^(total )?gross (profit|margin|loss)/i.test(words(r));
const COSTS_CLOSE = /^(total|net)\b.*\b(costs?|expenses?)\b|^costs, expenses,? and other|^(operating )?costs?,? (and|&) (operating )?expenses\b|\b(costs?|expenses?)\b.*,? total$/i, PROFIT_CLOSES = /^(OperatingIncomeLoss|IncomeLossFromContinuingOperations\w*|NetIncomeLoss|ProfitLoss|IncomeLossAttributableToParent)$/;
/** Rows whose amount may be income although the rows around them are costs. */
const EITHER_WAY = /income|gains?\b|earnings|recover|proceeds|benefit|equity|settlement|interest|other|\(/i;

/**
 * The whole cost of revenue, from which a gross profit may be calculated (rule 10): the row directly behind the total revenue under a name that leaves
 * nothing out, or the printed total of the cost rows between. Every row down to the total of the costs or to the operating result must then be overhead by
 * name, and with them the statement must add up, so no cost stands beside it unread. Depreciation or amortisation printed apart refuses the row: a footnote
 * can say that the cost leaves it out (Pfizer, Bristol-Myers Squibb), and the data sets carry no footnotes.
 */
function costRow(rows, key, revenue) {
  if (!revenue.rows) return lacks('revenue:' + revenue.reason);
  if (revenue.rows.length !== 1 || (revenue.definition && revenue.definition !== 'after-excise-tax')) return lacks('revenue-under-another-definition', revenue.rows[0]);
  const v = (r) => num(r, key), plain = (r) => words(r).replace(/,? \(?(including|includes|inclusive of)\b.*$/i, '').replace(/[\s:]+$/, ''), kind = (r) => Object.keys(COST_NAMES).find((k) => COST_NAMES[k].test(plain(r)));
  const head = revenue.rows[0], valued = rows.filter((r) => v(r) && !/per (common |diluted |basic )?(share|unit)/i.test(r.label)), start = valued.indexOf(head), behind = valued.slice(start + 1);
  const leftOut = (r) => COST_LEFT_OUT.test(r.label) || /Excluding/.test(name(r)), total = behind.find((r) => /^total\b/i.test(words(r)) && kind(r)), cost = total || behind.find(kind);
  if (!cost) { const part = behind.find((r) => /^(total )?(net )?(direct )?costs? (of|and expenses applicable to)\b/i.test(words(r))); if (part) return lacks(leftOut(part) ? 'cost-of-revenue-leaves-costs-out' : 'only-part-of-the-cost-of-revenue-on-statement', part);
    const renamed = behind.find((r) => COST_CONCEPT.test(r.concept));
    return renamed ? lacks(leftOut(renamed) ? 'cost-of-revenue-leaves-costs-out' : 'cost-of-revenue-under-another-name', renamed) : lacks('not-on-statement'); }
  if (leftOut(cost)) return lacks('cost-of-revenue-leaves-costs-out', cost);
  const at = behind.indexOf(cost), parts = behind.slice(0, at), worn = parts.some((r) => WEARS.test(words(r)));
  if (parts.length && !total) return lacks('costs-above-the-cost-of-revenue', parts[0]);
  if (parts.length && Math.abs(Math.abs(add(parts, key)) - Math.abs(v(cost))) > (parts.length + 1) * rows.step) return lacks('parts-of-the-cost-of-revenue-do-not-add-up', cost);
  const odd = parts.find((r) => (leftOut(r) && !worn) || IS_OVERHEAD.test(plain(r).replace(/\([^)]*\)/g, '')));
  if (odd) return lacks(leftOut(odd) ? 'cost-of-revenue-leaves-costs-out' : 'total-cost-holds-overhead', odd);
  // What the revenue is made of, as far as the statement prints it; a total of "revenues" without its rows can hold more than goods or services.
  const above = valued.slice(0, start), covers = COVERED[kind(cost)], finance = [...above, head].find((r) => FINANCE_INCOME.test(words(r)));
  if (finance) return lacks('revenue-holds-finance-income', finance);
  if (rows.partsNotRead) return lacks('page-with-the-parts-of-the-revenue-not-read', head);
  const within = (r, axis) => (rows.divided || []).filter((d) => d.concept === r.concept && d.values[key] && axis.test(d.axis)).map((d) => ({ label: d.part }));
  const lent = within(head, /./).find((r) => FINANCE_INCOME.test(r.label));
  if (lent) return lacks('revenue-holds-finance-income', lent);
  // "Sales and other operating revenues" (LyondellBasell) is the usual name of one total and says nothing about income beside the sales.
  // A part of the revenue whose own part of the cost is printed under the same name is covered (Cintas). Some pages divide by segment only (Dutch Bros: "Franchising and other").
  const sold = within(head, /ProductOrServiceAxis/), uncosted = (axis) => { const costed = new Set(within(cost, axis).map((r) => plainName(r.label))); return within(head, axis).filter((r) => !costed.has(plainName(r.label))); };
  const extra = (r) => OTHER_INCOME.test(r === head ? r.label.replace(/\band other (operating )?revenues?\b/i, '') : r.label) && (!HEDGE.test(r.label) || BESIDE_HEDGE.test(r.label)), other = [...above, head, ...uncosted(/ProductOrServiceAxis/), ...uncosted(/StatementBusinessSegmentsAxis/)].find(extra);
  if (other) return lacks('revenue-holds-other-income', other);
  const goods = above.length ? above : sold;
  const beyond = kind(cost) === 'all' ? null : goods.length ? goods.find((r) => !covers.test(words(r))) : (kind(cost) === 'products' || (isTotal(head) && /revenue/i.test(words(head)))) && !covers.test(words(head)) ? head : null;
  if (beyond) return lacks('cost-of-goods-or-services-only', beyond);
  const rest = behind.slice(at + 1).filter((r) => !IS_GROSS(r)), result = (r) => PROFIT_CLOSES.test(name(r)) || (/^(total )?(net )?\(?(operating|income|loss|earnings|profit)\b/i.test(words(r)) && PROFIT.test(words(r)) && !/expenses?$/i.test(words(r)));
  const closes = (r) => COSTS_CLOSE.test(words(r)) || /^(CostsAndExpenses|OperatingExpenses|BenefitsLossesAndExpenses)$/.test(name(r)) || result(r);
  // A total of one kind of overhead stands for the rows above it (TG Therapeutics); it is no end of the costs.
  const beside = [];
  let end = null;
  for (const r of rest) {
    if (/^total\b/i.test(words(r)) && !/\b(costs?|operating|other) .*expenses?\b|^total (costs?|expenses?)\b/i.test(words(r)) && OVERHEAD.test(words(r))) { let n = 1, sum = 0; for (; n <= beside.length; n++) { sum += v(beside.at(-n)); if (Math.abs(sum - v(r)) <= (n + 1) * rows.step) break; } if (n <= beside.length) beside.splice(-n); beside.push(r); continue; }
    if (closes(r)) { end = r; break; }
    beside.push(r);
  }
  if (!end) return lacks('costs-without-a-total', cost);
  // A heading that leaves something out speaks for the rows below it (BJ's Restaurants), and a row without an amount hides one (Caterpillar).
  const from = rows.indexOf(head), heading = rows.slice(from + 1, rows.indexOf(end)).find((r) => v(r) === null && COST_LEFT_OUT.test(r.label) && /cost|expense/i.test(r.label) && !IS_OVERHEAD.test(r.label));
  if (heading) return lacks('cost-of-revenue-leaves-costs-out', heading);
  const itsOwn = (r) => /exclu\w+( of)? .*\bin(cluded in)? (the )?costs? of/i.test(r.label);
  const wears = worn ? null : beside.find((r) => WEARS.test(plain(r)) && !itsOwn(r));
  if (wears) return lacks('depreciation-or-amortization-printed-apart', wears);
  // Beside a printed total whose rows add up to it, only what names a cost of the goods or services speaks against the statement's own cut.
  const keptOut = (r) => parts.length > 0 && !OVERHEAD.test(plain(r)) && (KEPT_OUT.test(r.concept) || OPERATING_COST_OF.test(plain(r)));
  const soldWith = (r) => NEAR_COST.test(plain(r)) || /(?<!Exclu\w*)Costs?Of/.test(r.concept) || keptOut(r), unread = beside.find((r) => (!WEARS.test(plain(r)) || leftOut(r)) && !itsOwn(r) && (soldWith(r) || (!OVERHEAD.test(plain(r)) && !parts.length)));
  if (unread) return lacks(soldWith(unread) ? 'other-costs-beside-the-cost-of-revenue' : 'row-beside-the-cost-not-understood', unread);
  if (!beside.some((r) => IS_OVERHEAD.test(words(r)))) return lacks('cost-of-revenue-without-overhead', cost);
  const side = Math.sign(v(cost)), sales = v(head), whole = Math.abs(v(cost)), close = v(end), room = (beside.length + 3) * Math.max(rows.step, rows.tol === 0.01 ? stepOf({ rows: rows.slice(from, rows.indexOf(end) + 1) }) : 0), near = (a, b) => Math.abs(a - b) <= room;
  /** Whether a sum of the rows fits, each one that may be income tried both ways. */
  const some = (list, fits) => { const open = list.filter((r) => EITHER_WAY.test(words(r))).slice(0, 8); for (let n = 0; n < 2 ** open.length; n++) if (fits(list.reduce((a, r) => a + side * v(r) * (open.includes(r) && (n >> open.indexOf(r)) & 1 ? -1 : 1), 0))) return true; return false; };
  // A total of the overhead alone says nothing about the cost: then the result behind it must follow from both (Knowles hides a charge between them).
  const next = rest.slice(rest.indexOf(end) + 1), last = next.findIndex(result), apart = () => some(beside, (x) => near(x, Math.abs(close))) && last >= 0 && some(next.slice(0, last), (x) => near(sales - whole - Math.abs(close) - x, v(next[last])));
  const fits = some(beside, (x) => near(whole + x, Math.abs(close)) || (result(end) && near(sales - whole - x, close))) || apart();
  if (!fits) return lacks('costs-do-not-add-up', end);
  // How this statement cuts the costs: a quarter that is a difference needs the same rows on both sides.
  const down = rows.slice(from + 1, rows.indexOf(end)).filter((r) => !IS_GROSS(r)), names = (list) => [...new Set(list.map((r) => plainName(words(r))))];
  return { ...takes(cost), proof: total ? 'printed-total-cost-of-revenue' : 'whole-cost-of-revenue', cut: { cost: plainName(words(cost)), holds: names([...parts, ...beside]), prints: names(down) } };
}

/** Half the unit a statement is rounded to. Data sets do not name it, but there every amount is a multiple of it. */
function stepOf(statement) {
  if (statement.tol) return statement.tol;
  const all = statement.rows.flatMap((r) => Object.values(r.values)).filter((v) => Number.isFinite(v) && Math.abs(v) >= 1e5);
  let unit = all.length < 5 ? 0 : 1e6;
  while (unit > 1 && !all.every((v) => Number.isInteger(v / unit))) unit /= 10;
  return unit > 1 ? unit / 2 : 0.01;
}

/**
 * Half the unit the amounts of a statement are printed in, to tell a rounding from a correction. `tol` follows the heading of a page, but many pages
 * "in Millions" print a decimal (Carlisle), and half a million would hide a correction there. A decimal counts when a third of the amounts have it.
 * @param {{rows: object[], tol?: number}} statement A statement of a page or of the data sets (no tol: amounts as filed).
 * @returns {number} Half the printed unit, 0.01 for the data sets.
 */
function pageHalf(statement) {
  const all = !(statement?.tol >= 50) ? [] : statement.rows.filter((r) => !/Share|Percent|Ratio/.test(r.concept)).flatMap((r) => Object.values(r.values)).filter((v) => v);
  let half = statement?.tol ?? 0.01;
  while (all.length && half > 0.5 && all.filter((v) => Math.round(v) % (2 * half) !== 0).length * 3 >= all.length) half /= 10;
  return half;
}

/** The rows of one section of the cash flow statement, which stand above the section's total; null when the statement is laid out otherwise. */
function sectionOf(rows, which) {
  // Some filers tag the heading of a section, or the words above the adjustments, like its total (Chipotle, Privia); a total carries an amount.
  const total = (r) => Object.values(r.values).some((v) => Number.isFinite(v)) && !/^adjustments?\b|\breconcil/i.test(r.label);
  const all = (kind) => rows.flatMap((r, i) => (total(r) && !/exclusive of/i.test(r.label) && (new RegExp('^NetCashProvidedByUsedIn' + kind + 'Activities(ContinuingOperations)?$').test(name(r)) || ((!r.concept.startsWith(GAAP) || /^NetCash/.test(name(r))) && new RegExp('net cash.*' + kind + ' activities', 'i').test(r.label))) ? [i] : []));
  const [op = -1, ...more] = all('Operating'), same = more.filter((i) => Object.keys(rows[i].values).every((k) => rows[i].values[k] === rows[op].values[k])), [inv = -1] = all('Investing'), [fin = -1] = all('Financing');
  // A section begins behind the total before it: some filers print financing above investing (Alcoa, Howmet), Polaris the operating total twice.
  const end = { operating: op, investing: inv, financing: fin }[which], before = Math.max(-1, ...[op, ...same, inv, fin].filter((i) => i >= 0 && i < end));
  return end >= 0 && op >= 0 && (which === 'operating' || before >= 0) ? rows.slice(before + 1, end) : null;
}

/**
 * The rows of a cash flow statement that mean one line are added. One that is the total of the others stands alone: it equals their sum in
 * every printed column, or it says total and stands behind them with at least their sum. whole tells whether a row without the word may be one.
 */
function added(rows, key, whole = () => true) {
  const v = (r, k) => num(r, k) ?? 0, says = (r) => /\btotal\b(?! return)/i.test(words(r)), others = (r) => rows.filter((x) => x !== r), sum = (r, k) => others(r).reduce((a, x) => a + v(x, k), 0);
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r.values)))].filter((k) => rows.some((r) => v(r, k))), exact = (r) => columns.every((k) => Math.abs(v(r, k) - sum(r, k)) <= 1e-6 * Math.abs(v(r, k)));
  const total = rows.find(says), alone = rows.length > 1 && (rows.find((r) => exact(r) && (says(r) || (columns.length > 1 && whole(r)))) || (total && total === rows.at(-1) && v(total, key) / sum(total, key) >= 0.999 && total));
  if (alone) return takes(alone);
  return total && others(total).some((r) => v(r, key)) ? lacks('total-beside-other-rows', total) : takes(...rows);
}

const DEPRECIATION = /depreciation|depletion/i, AMORTIZATION = /amorti[sz]ation|amorti[sz]e/i;
const OTHER_AMORTIZATION = /debt|discount|premium|financ|issu(e|ance)|loan|deferred|right-?\s?of-?\s?use|operating lease|lease (asset|cost|expense)|content|film|program|contract (cost|acqui|asset)|commission|compensation|stock|share|unearned|inventor|securit|investment|gain|tax|cost to obtain|customer acquisition|acquisition cost|royalt|servicing|cloud|implementation|below|above|swap|hedg|pension|benefit|prior service|actuarial|prepaid|fair value|step-?up|turnaround|dry-?dock|affiliate|equity method|unconsolidated|incentive|bond|note|\brent|nuclear fuel|regulatory|liabilit|revenue|income|impair/i;
const OWN_AMORTIZATION = /intangible|software|technolog|goodwill|customer|patent|licen|trade ?(name|mark)|core deposit|acquired|^amorti[sz]ation( expense)?$|other assets/i;

/** Depreciation and amortisation as the cash flow statement adds it back: one row, or the rows it prints apart. */
function depreciationRows(rows, key) {
  const section = sectionOf(rows, 'operating');
  if (!section) return lacks('cash-flow-statement-not-divided');
  const valued = section.filter((r) => num(r, key) !== null), l = words;
  const main = valued.filter((r) => DEPRECIATION.test(l(r)) && !/discontinued|minority|noncontrolling|unconsolidated|joint venture|equity (method|in)|\bgain|unreali[sz]ed|accelerated|^.*impair.*depreciation/i.test(l(r)));
  const mixed = main.find((r) => num(r, key) !== 0 && /impair|stock|share-based|compensation|\bdebt|deferred (financ|debt|loan|compensation|tax|rent|revenue|charges)|loss(es)? on|write|provision|interest/i.test(l(r)));
  if (mixed) return lacks('depreciation-row-carries-other-items', mixed);
  // One amount printed twice under one concept counts once (Oceaneering).
  const once = main.filter((r, i) => !main.some((x, j) => j < i && x.concept === r.concept && num(x, key) === num(r, key)));
  const apart = valued.filter((r) => !DEPRECIATION.test(l(r)) && AMORTIZATION.test(l(r)) && !OTHER_AMORTIZATION.test(l(r)) && OWN_AMORTIZATION.test(l(r)));
  // Depreciation alone is not both: the amortisation stands in a row with other items, or nowhere on the statement.
  const impaired = valued.find((r) => !main.includes(r) && num(r, key) !== 0 && AMORTIZATION.test(l(r)) && /impair/i.test(l(r)) && OWN_AMORTIZATION.test(l(r)));
  if (impaired) return lacks('amortization-row-carries-other-items', impaired);
  if (main.length && !main.some((r) => AMORTIZATION.test(l(r)) || (/Amortization/.test(name(r)) && num(r, key) !== 0))) {
    const other = valued.find((r) => !main.includes(r) && !apart.includes(r) && num(r, key) !== 0 && AMORTIZATION.test(l(r)) && (OWN_AMORTIZATION.test(l(r)) || (/^amorti[sz]ation( expense)?( and|,| \()/i.test(l(r)) && !/write-?off|issuance|operating lease/i.test(l(r)))));
    if (other) return lacks('amortization-row-carries-other-items', other);
    if (!apart.length) return lacks('only-depreciation-on-statement', main[0]);
  }
  return main.length ? added(section.filter((r) => once.includes(r) || apart.includes(r)), key, (r) => DEPRECIATION.test(l(r)) && AMORTIZATION.test(l(r))) : lacks(apart.length ? 'only-amortization-on-statement' : 'not-on-statement', apart[0]);
}

const PROCEEDS = /proceeds|received|receipts?\b|\bsales? (of|and)|dispos|maturit|refund|reimbursement|collect|\brepayment|insurance|grant|\breturn of|decrease in|release|divest/i;
const PLANT = /property|plant\b|equipment|capital (expenditures?|spending|improvements?|additions|investments? in|projects?)|capitali[sz]ed interest|interest capitali[sz]ed|water systems?|acreage|infrastructure development|fixed assets?|leasehold|construction|machinery|facilit|\bland\b|buildings?|premises|tooling|tools,? dies|\bmolds|vessels?|\bships|vehicles|\bmin(e|es|ing|eral)\b|\boil\b|natural gas|hangar|computer hardware|furniture|capitali[sz]ed expenditures|drilling|exploration|\bwells?\b|timber|network|satellite|cemetery|landfill|utility|pipeline|turnaround|dry-?dock|data center|additions to|completion (costs?|of)|development of|renewals and replacements/i;
const PLANT_NAME = /property|equipment|hangar|computer hardware|plant\b|capital (expend|spend)|fixed assets?|leasehold|construction|buildings?|premises|facilit/i; // beside software or intangibles only these words mean plant
const LEASED = /aircraft|flight equipment|rental|revenue[- ]earning|(held|equipment) (for|under|on) (operating )?(lease|rent)|\b(lease|leased|leasing)\b|real estate|railcars?|locomotives?|containers?|investment propert|operating properties|hotel|income-?producing|tenant improvements|property acquisitions?|\bhomes?\b|shopping|self storage|power purchase agreement|apartment|communit|solar energy systems|costs of energy systems|storage properties|subscriber system asset|\bredevelopment\b|operating leases|homesite|^investments? in vehicles|propert(y|ies) under development|^cash paid for development activit/i;
const INTANGIBLE = /software|intangible|licen[cs]e|patent|internal[- ]use|web ?site|platform|trademark|technolog|spectrum|domain|content|film|curricul|capitali[sz]ed (development|product)|product development|(distribution|product) rights|publi(cation|shing) rights(?! and other)/i;
const FINANCIAL = /securit|investments?\b|loans?\b|notes?\b|deposits? (in|with)|marketable|time deposits|certificates|equity (method|interest)|joint venture|affiliat|unconsolidated|limited partnership|derivativ|treasury|receivable|bonds?\b|life insurance|reverse repurchase|digital assets|bitcoin|restricted|trust\b|funds?\b|escrow|collateral|advances to\b(?! vendors?| suppliers?)|credit (facilit|agreement)|consolidated vehicles/i;
const BUSINESS = /business|compan(y|ies)|acquisitions?,? net|net of cash|subsidiar|merger|cash acquired|practice|utility systems/i;
const PLANT_CONCEPT = /^PaymentsToAcquire(PropertyPlantAndEquipment|ProductiveAssets|OtherPropertyPlantAndEquipment|MachineryAndEquipment|OilAndGasPropert|MiningAssets|Buildings|Furniture)|^PaymentsFor(CapitalImprovements|ConstructionInProcess)|^PaymentsToExploreAndDevelopOilAndGasProperties/;
const LEASED_CONCEPT = /RealEstate|EquipmentOnLease|(?<!Loans|LoansAndLeases)HeldForInvestment|ResidentialReal|RentalProp/;
const BY_CONCEPT_NONE = /^PaymentsToAcquire(Businesses|InterestIn|Investments|Marketable|AvailableForSale|HeldToMaturity|EquityMethod|ShortTerm|Loans|Notes|OtherInvest|DebtSec|EquitySec)/;

/** Rows of the investing section that are no purchase of plant although neither their words nor their concept fall under the patterns above. */
const OTHER_PAYMENT = /earnest money|^acquisition deposits|^deposits for properties under|^(all |net )?other\b|\bother (investing|invested|assets)|^purchases?$|available[- ]for[- ]sale|repurchase|redemption|redeem|income tax|taxes paid|dividend|distributions? (to|of)|withholding|\bBOLI\b|(?<!breeding )\bstock\b|contingent liability|casualty|(related to|settlement from) (the )?sale of|former (share|stock)?(holders|owners)|spin-?off|common shares|partnerships?\b|tax credits?|brokers?\b|\bMSRs?\b|servicing rights|resell|crypto|stablecoin|\bUSDC\b|precious metals|\bputs\b|interest rate caps?|forward contracts|\bfutures\b|retir(e|ement)|removal|emissions?|fiduciary|contributions? (to|in)|contribution payments|insurance|\bLHFI\b|contractholder|materials and supplies|accrued|payable|discontinued|governmental grant|on behalf of|dealer holdback|\bCIEs\b|more than three months|hedg|\bswaps?\b|\bforwards?\b|foreign (currency|exchange) contracts|\boptions?\b|\bwarrants?\b|deconsolidat|separation of|reorgani[sz]ation|(contingent|deferred) consideration|earn-?out|holdbacks?|non-?\s?controlling interests?|ownership interest|partner interests|beneficial interest|(margin|term|interest-bearing|bank|working capital) deposits|^short-?term deposits?$|cash pool|credit support|customer (financing|billings)|customer advances|payments to customers|materials financing|due to parent|cash settlement|benefit plan|financial instruments|\bSAFE\b|working capital|other (non-?current )?(financial|liabilities)|effect of exchange|change in cash|exchange contract|convertible debt|carbon credits|funding to|cash in the distribution|divestitures?/i;
/** The first row of the section may be the total of the operating activities. */
const OPERATING_TOTAL = /^(total )?(net )?cash (flows? )?\(?(provided|used|from|generated)[^.]*operating activities/i;

const ESTATE = /real estate|propert(y|ies)|hotels?|lodging|\bhomes?\b|homesite|communit|apartment|shopping|storage|warehouses?|tenant improvements/i;
const BUILDING = /develop|construct|renovat|refurbish|improve|expansion|capital (expenditures?|investments)|tenant (improvements|asset)/i;
const FLEET = /aircraft|flight equipment|rental (equipment|products?|fleet|assets|vehicles|units)|equipment\b.*\b(rent|rental|leases?|leased)\b|\b(lease|leased|leased-in|leasing) (fleet|equipment|vehicles|assets)|previously leased|vehicles|revenue[- ]earning|railcars?|locomotives?|containers?|subscriber system|energy systems|power purchase agreement|assets under operating lease|operating leases?( assets)?$/i;
/** Paid for a lease or a tenant, not for a thing: no rule says yet whether it reduces free cash flow. */
const LEASE_PAYMENT = /leas(e|ing)( and other leasing| acquisition| related)? (costs?|commissions?|incentives?)|deferred leas|initial direct|direct lease|right-of-use|upfront lease|leases? payments?|prepa(id|yments?)\b.*\bleas|before lease commence|ground lease|financ(e|ing) lease|lease (liabilities|expenditures)|under the .* lease$|\bassumed (operating )?leases?\b|lease (security|acquisition) deposits/i;
/** Loans, shares in ventures and other rows that name real estate or leases and buy none. */
const NO_PURCHASE = /unconsolidated|joint ventures?|real estate[- ](related )?(ventures?|partnerships?|loans?|notes?|debt|securities|mortgages?|investments and other loans)|real estate[- ]related investments$|\bloans?\b|receivables?\b|^investments? in and advances to|^increase in mortgages|mortgages and|\bdebt\b|^investments? in leases\b|value added tax|^(net )?cash (and restricted cash |and cash equivalents |related to )*(assumed|deconsolidat)|deconsolidat|foreclosure|federal home loan|\bFHLB\b|^distributions?\b|distributions? (from|in excess)|non-?real estate investments|\bsales?$/i;
/**
 * What a row about aircraft, rented equipment or real estate buys (rules 1 to 3; finished properties are purchases like any other plant, decision of 2026-12-28, second round, point 4).
 * @returns {string|null} 'fleet' (aircraft and equipment, also for rent), 'vehicles' (for rent: not decided), 'building' (work on real estate), 'bought' (finished properties), 'additions'
 * and 'unsplit' (both in one row), 'lease', 'mixed', 'plant', 'intangible' or null.
 */
function leasedKind(row, l) {
  const t = l.replace(/(?<!investment )property,? (plant,? )?(and )?(?=((revenue[- ]earning|operating lease|rental|other) )?equipment)/gi, '').replace(/non-acquisition|,? net of [^,]*\bassumed\b.*$/gi, ''), estate = ESTATE.test(t);
  if (/OilAndGas|Mineral|Mining/.test(name(row)) || /mineral|acreage|leasehold and property/i.test(t)) return 'plant';
  if (NO_PURCHASE.test(t)) return (BUILDING.test(t) || FLEET.test(t)) && !/unconsolidated|joint venture/i.test(t) ? 'mixed' : null;
  if (/hotel brand/i.test(t)) return 'intangible';
  if (/lease(d|s)? intangible/i.test(t) && !estate) return 'fleet'; // the contracts bought with an aircraft (FTAI Aviation)
  if (/lease buy-?outs?/i.test(t)) return 'fleet'; // things leased so far, bought beside the plant (Kroger)
  if (LEASE_PAYMENT.test(t)) return 'lease';
  if (FLEET.test(t) && !estate) return /for sale|net of (sales|disposals)|^\W*(net )?(change|decrease|increase|disposition)\b/i.test(t) ? 'mixed' : /vehicles|revenue[- ]earning|operating lease assets/i.test(t) ? 'vehicles' : 'fleet';
  if (/^\W*(net )?(deposits?|escrow|(changes?|increase|decrease|refunds?|returns?)\b[^a-z]*(increase|decrease)?\W*(in|of|for)?\b.*\bdeposits?|earnest|(purchase|acquisition|advance|real estate and other) (deposits?|refunds?))/i.test(t)) return null;
  if (/non-?real estate assets/i.test(t)) return 'building';
  if (/^purchases? of (equipment|furniture)\b.* improvements to real estate$/i.test(t)) return 'building';
  if (/^investments? in real estate.* and capital expenditures$/i.test(l)) return 'unsplit';
  // Only the word lease is left and no property: a payment for a contract (CDP: "Acquisition of investment in sales-type lease").
  if (!estate && /leas/i.test(t) && !BUILDING.test(t) && !LEASED_CONCEPT.test(name(row))) return 'lease';
  if (/\b(other|related) investments\b/i.test(t)) return 'mixed'; // shares and loans beside the houses (Medical Properties Trust)
  const build = BUILDING.test(t), buy = /acqui|purchas|bought|^cash paid for/i.test(t);
  if (/^development acquisitions|under development$|^(investments? in|additions to) (\w+ ){0,2}(property|properties|real estate) under development|development activit|development real estate$|(additions to|expenditures (for|related to)) (the )?(re)?development/i.test(t)) return 'building';
  if (buy) return build || /equipment|\bland\b|fixed assets|and other$/i.test(t) ? 'unsplit' : 'bought';
  if (/^(net )?investments? in\b/i.test(t) && (!build || /includ/i.test(t))) return 'unsplit';
  if (/\badditions?\b|^expenditures (for|related to)|improvements to and investments in/i.test(t)) return 'additions';
  return build ? 'building' : 'unsplit';
}

// A firm's own tag that names a purchase of plant or rights under a label that does not (Wendy's: "Franchise development fund").
const OWN_PURCHASE = /^(?!us-gaap:)[a-z\d-]+:Payments?(ToAcquire|For)(Other)?(ProductiveAssets|CapitalImprovements|IntangibleAssets)(?!.*NetOfCashAcquired)/;
/** Whether only the firm's own tag tells of a purchase; a printed sale is a sale, whatever the tag says (Liberty Energy: "Sale of equity securities"). */
const ownPurchase = (row) => OWN_PURCHASE.test(row.concept) && !PROCEEDS.test(words(row));
/**
 * Which kind of payment a row of the investing section is.
 * @param {{concept: string, label: string}} row Printed row.
 * @returns {string|null} 'plant', 'intangible', the kinds of leasedKind (aircraft, rental or leased equipment, real estate), 'deposit' (on a property), 'acquisition' (businesses or single assets, the page does not say
 *   which), 'collective' (purchases are only one of the things in a row "other"), 'mixed' (cannot be split), 'unknown' (the reader does not know what was paid for) or null (none of them).
 */
function investmentKind(row) {
  const kind = kindByName(row) ?? (ownPurchase(row) ? 'unknown' : null);
  if ((!kind || kind === 'unknown') && ESTATE_DEPOSIT.test(words(row)) && /propert|real estate|communit|hotel|homes?\b|\bland\b/i.test(words(row)) && !/equipment|\bsales? of|\bsold\b|received|proceeds|through|reclass/i.test(words(row))) return 'deposit';
  return kind && COLLECTIVE.test(tag(row)) && /\bother\b/i.test(words(row)) ? 'collective' : acquisitionKind(row, kind);
}

/** What is paid down on a property and what comes back of it belong to the purchase, as the deposits on aircraft do (CareTrust: "Escrow deposits for potential acquisitions of real estate", and the acquisitions "net of deposits applied"). */
const ESTATE_DEPOSIT = /\bdeposits?\b|earnest money/i;
/** "... and other": the tag decides. One that names a single thing keeps the row (FTI: "Purchases of property and equipment and other"), one that collects does not (Johnson & Johnson, Las Vegas Sands). */
const COLLECTIVE = /^(PaymentsForProceedsFrom|ProceedsFromPaymentsFor)Other(Investing|Operating)|AndOther(InvestingActivities)?$/;
/** Rows that speak of an acquisition and pay for none: receipts, shares given, money owed, options, leases, fuel. */
const NO_ACQUISITION = /dispos|divest|\bsales?\b|\bsold\b|^(net )?(cash|restricted cash)\b[^.]*\b(acquired|assumed) (from|in|for|upon)\b|^cash (balance|derecog|decrease|contribut|received)|\bequity\b|\bstock\b|\bshares?\b|\bunits?\b|warrants?|options?\b|\bputs\b|derivativ|(un|not (yet )?)paid|noncash|non-cash|to be transferred|leas|right-?of-?use|nuclear|linefill|^proceeds|refund|interests?\b|investments?\b|receivables?|\bloans?\b|\bnotes?\b|securit|working capital|insurance|bitcoin|crypto|digital assets|prepaid|affiliat|\btaxes\b|^other\b/i;
const ACQUIRES = /acqui|business combination|\bmergers?\b/i;
const FIRM = /business|compan(y|ies)|subsidiar|\bmergers?\b|\bentit(y|ies)\b|practices?\b|hospitals|clinics|measurement period/i, FIRM_TAG = /Business|Compan(y|ies)|Subsidiar|Merger/;
const THING = /\bassets?\b|in[- ]?process|IPR&D|research|technolog|\brights\b|licen[cs]e|patent|intangible|intellectual|propert|facilit|equipment|mineral|\bgas\b|\boil\b|systems\b|locations?\b|platform/i, THING_TAG = /Assets?(?!s?Acquired)|InProcess|ResearchAndDevelopment|Intangible|RealEstate|Buildings|Systems|Projects/;
/** Rights and nothing else, also where they came in the shell of a firm (Churchill Downs: "Acquisition of gaming rights, net of cash acquired"). */
const RIGHTS = /in[- ]?process (research|r&d)|IPR&D|licen[cs]e|patents?\b|\brights\b|trademark/i, NOT_RIGHTS = /business|compan|subsidiar|merger|propert|equipment|facilit|technolog|\bassets\b(?<!research and development assets)|\bother\b|^acquisitions?\b(?! of)|milestones?\b/i;
/**
 * What a row that speaks of an acquisition buys. "Net of cash acquired" proves no takeover: the business does, not the shell it came in (decision of 2026-12-28, second round, point 4).
 * A takeover is one whose name or tag says so while neither speaks of a single asset; a purchase of rights names rights and nothing else; every other row is unclear until
 * somebody has read the note (configs/sec-line-readings.json, holds).
 */
function acquisitionKind(row, kind) {
  if (kind !== null && kind !== 'mixed' && kind !== 'unknown') return kind;
  const l = words(row).replace(/net assets (of|acquired in)|,?\s*\(?net of (the )?(cash|restricted|segregated)[^,)]*\)?/gi, ''), c = tag(row).replace(/NetOfNetAssetsAcquired|NetOfCash.*?Acquired/g, '');
  if (OPERATING_TOTAL.test(words(row)) || /^NetCash/.test(name(row))) return kind;
  if (RIGHTS.test(l) && !NOT_RIGHTS.test(l) && /acqui|\bpurchas|paid|payments? (to|for)/i.test(l) && !NO_ACQUISITION.test(l.replace(/\brights\b/gi, '')) && !FINANCIAL.test(l) && !/^(PaymentsToAcquire)?Business/.test(c)) return 'intangible';
  if (!ACQUIRES.test(words(row)) || NO_ACQUISITION.test(l)) return kind;
  if (kind === 'mixed') return 'acquisition';
  if (/business combinations?\b/i.test(l) && !/\band\b|\bor\b|asset (acqui|purchas)/i.test(l)) return null; // the term of the accounting rules, whatever the business owns (Alliance: "Oil & gas reserve business combinations")
  return (FIRM.test(l) && !THING.test(l) && !/AssetAcqui|InProcess|Intangible|RealEstate/.test(c)) || (FIRM_TAG.test(c) && !THING.test(l) && !THING_TAG.test(c)) ? null : 'acquisition';
}

const NET_ASSETS = /^(purchases?|acquisitions?) of net assets of (acquired )?(compan(y|ies)|business(es)?)( acquired)?(,? net of cash[^,]*)?$|^net assets of (compan(y|ies)|business(es)?) acquired(,? net of cash[^,]*)?$/i;
/** The kind from the printed name and SEC's own tags. */
function kindByName(row) {
  if (OPERATING_TOTAL.test(words(row)) || /^NetCash/.test(name(row))) return null;
  const l = words(row).replace(/intellectual property/gi, 'intangibles').replace(/non-?\s?rental|(?<=utility )business(?= construction)|\b(excluding|excludes|other than|except|not including) .*$|,? net of (?!cash)[^()]*(payables|refunds|reimbursements|recoveries|non-cash|sold lease fleet|assets under operating lease).*$/i, '').replace(/ (to be|and assets) sold\b.*$/i, ''), c = name(row);
  // What an investment is made in tells its kind (Cirrus: technology); a share in a company or a venture stays one.
  const into = /^(investments?|invested|additions to( investments in)?) (in )?(?=real estate|(building|land|mineral|infrastructure|construction|capital projects|patent|technology$)\b|(((internally[- ])?developed|capitali[sz]ed|internal[- ]use|computer) )*software\b(?! compan)|web ?site development|intangible assets( and licen[cs]es)?$)/i.test(l) && !/unconsolidated|\b(Inc|LLC|Corp|Ltd)\b/.test(l);
  if (/^repurchase|accru|payable|non-?cash|supplement|\badvances (from|related)|customer advances|contributions? in aid|^removal costs|^(net )?costs? (to (retire|remove)|of (retir|remov))|derecognition|inflows|\bsold\b|exchange memberships?|^(net )?((grant )?proceeds|cash (received|proceeds))/i.test(l) || (/^Proceeds/.test(c) && !/expenditures/i.test(l)) || (PROCEEDS.test(l) && !/purchas|acqui|additions|payments|expenditures/i.test(l))) return null;
  const soft = INTANGIBLE.test(l), plant = (soft ? PLANT_NAME : PLANT).test(l) || (!soft && PLANT_CONCEPT.test(c)), leased = LEASED.test(l) || (!soft && !plant && LEASED_CONCEPT.test(c)); // the printed name goes before the tag: some filers tag a row wrongly
  if (!into && /\b(debt|borrowings|investments)\b/i.test(l) && /^additions? to/i.test(l)) return null;
  // Net assets are all a company owns and owes: bought with the company and filed as a business, they are a takeover (Blackbaud, Archer-Daniels-Midland).
  if (/^PaymentsToAcquireBusinesses/.test(c) && NET_ASSETS.test(l)) return null;
  // A currency trade that covers the price of a takeover buys nothing (Wabtec).
  if (/^settlements? of (foreign )?(currency|exchange) (derivatives?|forwards?|contracts?)\b(?!.*\band\b)(?!.*\b(land|propert|plant|equipment|software|licen[cs]e|vessel|aircraft|building|asset|real estate|mineral|patent|right|intangible))[^,]* acquisitions?$/i.test(l)) return null;
  // An asset acquisition that is named and filed as intangible assets, and as nothing else (Teladoc).
  if (c === 'PaymentsToAcquireIntangibleAssets' && /^asset acquisitions? (resulting in|of) (net )?intangible assets$/i.test(l)) return 'intangible';
  // "Deposits" says nothing against the firm's own tag: an advance payment for plant (United Therapeutics).
  if (/^deposits$/i.test(l) && /^(?!us-gaap:)[a-z\d-]+:AdvancePayments?(RelatedTo|For|On)PropertyPlantAndEquipment$/i.test(row.concept)) return 'plant';
  if (/capital additions/i.test(l) && /investments/i.test(l) || /compan(y|ies) and .*licen[cs]e/i.test(l) || (soft && /\binvestments and|and investments\b/i.test(l))) return 'mixed';
  if (BUSINESS.test(l) && /acqui|purchas/i.test(l) && /real estate|hotel propert/i.test(l) && !/partner|equipment/i.test(l)) return leasedKind(row, l.replace(/,? net of cash.*$/i, ''));
  // Land and houses taken over in one row are finished property also where the tag speaks of improvements (STAG, Macerich).
  if (/^acquisitions? of (land and buildings|property$)/i.test(l) && /RealEstate|CapitalImprovements/.test(c)) return leasedKind(row, l);
  if (BUSINESS.test(l)) return /intangible|property|equipment|software|assets\b(?! acqui)/i.test(l) ? 'mixed' : LEASED_CONCEPT.test(c) && !/partner/i.test(l) ? leasedKind(row, l.replace(/,? net of cash.*$/i, '')) : null; // Welltower names its houses "acquisitions, net of cash acquired"
  // Purchases and sales of securities in one row hold no plant (Pfizer).
  if (/proceeds/i.test(l) && /purchas/i.test(l) && FINANCIAL.test(l) && !plant && !soft && !/\bother\b|\bassets\b|acqui/i.test(l)) return null;
  if ((/asset acquisitions?|acquisitions? of assets|in-?process|\bacquisitions?$/i.test(l) && !PLANT_NAME.test(l) && !/oil|gas|mineral|land|real estate|hotel|communit/i.test(l)) || (/proceeds/i.test(l) && /purchas/i.test(l))) return 'mixed';
  if (c === 'PaymentsForProceedsFromRemovalCosts') return null;
  // "Capital investments in ..." says nothing yet: what stands behind it decides, and a share in something is no plant.
  const object = /\bcapital investments? in (.*)$/i.exec(l)?.[1], built = object && (PLANT.test(object) || /energy assets|maintenance/i.test(object));
  if (object && (FINANCIAL.test(object) || OTHER_PAYMENT.test(object) || /\b(shares?|interests?|stakes?|ventures?|equity)\b/i.test(object))) return built || INTANGIBLE.test(object) ? 'mixed' : null;
  if (object && !built && !INTANGIBLE.test(object) && !LEASED.test(object)) return 'unknown';
  if (/independent power/i.test(l)) return 'mixed'; // plants and shares in plants in one row (NextEra)
  if (/^other\b.*\bincluding capital expenditures/i.test(l)) return 'mixed'; // capital expenditures are only a part of the row (Bread Financial)
  // Named as intangibles and filed as a business: one of the two is wrong (Intuitive Machines bought a company).
  if (/^PaymentsToAcquireBusinesses/.test(c) && /intangible assets?$/i.test(l)) return 'unknown';
  if (BY_CONCEPT_NONE.test(c) && !leased && !into && !/intangible assets|licen[cs]e payment/i.test(l)) return null;
  if ((c === 'PaymentsToAcquireOtherProductiveAssets' && !plant && !soft && !leased) || (/^(additions?|purchases?|acquisitions?|payments?)\b.*\bother (long-?\s?term |non-?current )?assets$/i.test(l) && !PLANT_NAME.test(l) && !soft)) return 'mixed';
  if (leased) return leasedKind(row, l);
  if (FINANCIAL.test(object ?? l) && !PLANT_CONCEPT.test(c) && !into) return (plant && /property|equipment|capital expenditures/i.test(l)) || (soft && /software|intangible/i.test(l)) ? 'mixed' : null;
  return plant ? 'plant' : soft || /Software|Intangible/.test(c) ? 'intangible' : OTHER_PAYMENT.test(l) || /\b(Inc|LLC|Corp|Ltd|GmbH)\b\.?/.test(l) || /^(PaymentsForProceedsFrom|ProceedsFromPaymentsFor)Other/.test(c) ? null : 'unknown';
}

/** Kinds that count as purchases in full. */
const CERTAIN = new Set(['plant', 'intangible', 'fleet', 'building', 'additions', 'bought', 'unsplit', 'deposit']);
/**
 * Whether a column proves that nothing was paid for plant: the statement prints a row for it with an amount in another column and none here, and the section gives
 * its printed total to the digit without it (Harmony). A heading is no such row (H2O America: "Additions to utility plant"). Every other amount of the section has to be
 * known: a purchase (one printed less the sales gives no lower end anyway), a takeover, or securities and loans. A remainder can hold the purchase (Travere's fixed assets stood in
 * "Other"), so can a row nobody can place or a receipt for plant (Franklin's net row is filed as a sale in the months with more receipts).
 * @returns {number|null} What the rounding of the printed amounts can still hide, for this is a bound and no zero; null without the proof.
 */
function nothingForPlant(valued, section, rows, key) {
  const total = rows[rows.indexOf(section.at(-1)) + 1], amounts = valued.filter((x) => num(x.r, key)), known = ({ r, kind }) => CERTAIN.has(kind) || (kind === null && (FINANCIAL.test(words(r)) || ACQUIRES.test(words(r))) && !/\bother\b/i.test(words(r)) && !PLANT.test(words(r)));
  const plant = section.filter((r) => investmentKind(r) === 'plant' && num(r, key) === null && Object.values(r.values).some((v) => Number.isFinite(v)));
  return plant.length > 0 && num(total, key) !== null && !plant.some(netting) && amounts.every(known) && Math.abs(amounts.reduce((a, x) => a + num(x.r, key), 0) - num(total, key)) < 0.5 ? (amounts.length + 1) * rows.tol : null;
}
/** Rows whose purchases nobody can tell from the rest, each with its own reason. */
const UNCLEAR = { mixed: 'investment-row-cannot-be-split', acquisition: 'acquisition-content-unclear', collective: 'collective-row-other' };
/** Vehicles bought for rent: without the constant resale of the old ones free cash flow would mislead (decided 2026-12-23: stays open). */
const VEHICLES_OPEN = 'purchases-of-vehicles-for-rent-undecided';
/** What a purchase is net of when that is no sale of plant: what is still owed, cash that came with it, deposits of its own, loans, refunds of its own cost. */
const OTHER_NETTING = /[,(]?\s*\b(net of|less|excluding)\b[^,)]*\b(payables?|retention|cash|liabilit(y|ies)|mortgages?|deposits? applied|deposit returns?|refunds?|reimbursements?|financings?|holdbacks?|costs? of removal|assets under operating leases?|allowance for equity funds)\b[^,)]*\)?|,? net of\b.*\bnon-?cash\b.*/gi;
const NET_OF_SALES = /\b(net of|less)\b[^)]*\b(sales?|disposals?|dispositions?|retirements?|proceeds|divestitures?|builder deposits)\b/i;
const BOTH_WAYS = /^(?=.*Payments?)(?=.*Proceeds)|^ProceedsOrPayments|NetOf(Sales|Disposals|Proceeds|Adjustments)/;
/**
 * Whether the amount of a purchase is what was paid less what was received: 'sales' when the name says so, 'net' when it says no more than net or only the tag counts both ways.
 * "Net intangible assets", "net of cash acquired" and "net of related payables" are payments (decision of 2026-12-28, second round, point 3).
 */
function netting(row) {
  if (/^(net change in )?(deposits?|prepayments?)\b/i.test(words(row)) || /DepositsOnRealEstateAcquisitions$/.test(tag(row)) || investmentKind(row) === 'deposit') return null; // what comes back is its own deposit
  if (NET_OF_SALES.test(words(row))) return 'sales';
  const l = words(row).replace(OTHER_NETTING, ''), named = l !== words(row);
  return /\bnet\b(?! (intangible |tangible )?assets?\b| cash (paid|used|disbursed|contributed)\b)/i.test(l) || (!named && BOTH_WAYS.test(tag(row))) ? 'net' : null;
}
const SALE = /proceeds|\bsales?\b|dispos/i, SALE_TAG = /^ProceedsFromSaleOf(Other)?(PropertyPlantAndEquipment|ProductiveAssets)$/, SALE_OF_LESS = /building|\bships?\b|vessel|held for sale|intangible|non-?financial|business|compan|subsidiar|investment|securit|insurance/i;
/** Whether the section prints the sales of the same kind of thing in a row of its own: a purchase that only says net is then not net of them (Green Plains, Analog Devices). */
function salesApart(section, row, kind) {
  const of = (r) => { const l = words(r); return kind === 'intangible' ? /intangible|\brights\b|licen[cs]e|patent/i.test(l) : !SALE_OF_LESS.test(l) && (SALE_TAG.test(name(r)) || /propert|\bplant\b|equipment|fixed assets|\bassets\b|real estate|hotel/i.test(l)); };
  return section.some((r) => r !== row && SALE.test(words(r)) && !/purchas|acqui|payments/i.test(words(r)) && Object.values(r.values).some((v) => Number.isFinite(v)) && of(r));
}
/** The way this statement prints a payment: -1 with a minus. */
const wayOut = (section, key) => Math.sign(section.reduce((a, r) => a + (/^(Payments|Repayments)/.test(name(r)) && !BOTH_WAYS.test(name(r)) ? Math.sign(num(r, key) || 0) : 0), 0)) || -1;
/** The sales a filing files beside a row that names them as set off (American Express: "net of sales", and one million of sales in the notes): with them the row is the full payment again. */
const FILED_SALES = 'ProceedsFromSaleOfPropertyPlantAndEquipment';
function soldApart(rows, section, row, key) {
  const v = netting(row) === 'sales' ? rows.filedAt?.(FILED_SALES, key) : null;
  return Number.isFinite(v) && v >= 0 && !section.some((r) => name(r) === FILED_SALES) ? { concept: 'us-gaap:' + FILED_SALES, label: 'Sales set off in it, as filed in the notes', values: { [key]: Math.sign(num(row, key)) * v }, unit: row.unit, received: v } : null;
}

/** Whether a mixed row is the printed sum of rows right above or below it, each of them of a known kind (rule 4). */
function printedApart(valued, x, key, tol) {
  const at = valued.indexOf(x), total = num(x.r, key), like = (r) => Math.sign(num(r, key)) === Math.sign(total) && !/\bother\b/i.test(words(r));
  // A small amount is met by chance (California Resources: 3 million beside "Other, net" of 3 million).
  if (Math.abs(total) < 40 * tol) return false;
  return [-1, 1].some((way) => {
    for (let i = at + way, n = 0, sum = 0; valued[i] && !UNCLEAR[valued[i].kind] && valued[i].kind !== 'unknown'; i += way) {
      if (num(valued[i].r, key) === 0) continue;
      if (!like(valued[i].r)) return false;
      sum += num(valued[i].r, key);
      if (++n > 1 && Math.abs(sum - total) <= (n + 1) * tol) return true;
    }
    return false;
  });
}

/**
 * Purchases of plant; those with software, intangibles, aircraft, equipment for rent, work on real estate and finished properties; the finished properties once more on
 * their own; and what stands in the way of a free cash flow (plan 7a, c; rules 1 to 4; decision of 2026-12-28, second round, points 3 and 4).
 */
function investmentRows(rows, key, sic) {
  const got = purchasesOf(rows, key, sic);
  // A lender of cars buys its fleet in a row named just "property, plant and equipment" (U-Haul).
  if (got.all.rows && sic >= 7510 && sic < 7520) got.all = lacks(VEHICLES_OPEN, got.all.rows[0]);
  return { bought: lacks(got.plant.reason || 'not-on-statement'), ...got };
}
const TAKEOVER = /^((net )?(cash|payments?|consideration)( consideration| payments?)?( paid| used| invested)? (for|in) )?(business )?acquisitions?$/i;
function purchasesOf(rows, key, sic) {
  const month = Number(key.split('|')[0]), reading = (r) => rows.read?.find((x) => tag(r) === x.concept.replace(/^.*:/, '') && x.label === r.label && month >= x.from && month <= x.until);
  const printed = sectionOf(rows, 'investing'), turned = printed ? paymentsWithoutMinus(printed, rows, key, reading) : [], section = printed && printed.map((r) => (turned.includes(r) ? { ...r, from: r, values: { ...r.values, [key]: -num(r, key) } } : r));
  if (!section) return { plant: lacks('cash-flow-statement-not-divided'), all: lacks('cash-flow-statement-not-divided') };
  const kindOf = (r) => {
    const read = reading(r.from || r);
    if (read) return read.holds === 'purchase' ? 'intangible' : read.holds === 'business' ? null : 'acquisition'; // what was bought counts beside the plant, whatever it was
    const kind = investmentKind(r);
    // A landlord's "Acquisition deposits" are paid on buildings, a software firm's under the same tag on a business (Verisk).
    if (sic >= 6500 && sic < 6800 && /DepositsOnRealEstateAcquisitions$/.test(name(r)) && kind !== 'bought') return 'deposit';
    // "Acquisitions" and no more, filed as the purchase of businesses: name and tag agree, it is a takeover (Netflix, DaVita). A landlord buys buildings under that name, a driller or a mine buys fields (Magnolia).
    if (kind === 'acquisition' && /^PaymentsToAcquireBusinesses/.test(name(r)) && TAKEOVER.test(words(r)) && !(sic >= 6500 && sic < 6800) && !(sic >= 1000 && sic < 1500)) return null;
    // The properties of a driller or a mine are its plant (Expand Energy); the land and buildings a landlord buys are finished properties (Chiron).
    return kind === 'bought' && sic >= 1000 && sic < 1500 ? 'plant' : kind === 'plant' && sic >= 6500 && sic < 6800 && /^(purchases?|acquisitions?) of land,? (and )?buildings/i.test(words(r)) ? 'bought' : kind;
  };
  const valued = section.filter((r) => num(r, key) !== null).map((r) => ({ r, kind: kindOf(r) })), of = (...k) => valued.filter((x) => k.includes(x.kind)).map((x) => x.r), nonzero = (list) => list.filter((r) => num(r, key) !== 0);
  // A printed total stands for the rows above it (Alaska Air).
  const every = of('plant'), totals = every.filter((r) => /^total\b/i.test(words(r))), leased = nonzero(of('fleet', 'vehicles', 'building', 'additions', 'bought', 'unsplit', 'lease'));
  let plants = totals.length === 1 ? totals : every;
  const mixed = nonzero(valued.filter((x) => UNCLEAR[x.kind] && !printedApart(valued, x, key, rows.step)).map((x) => x.r)), unsplit = (r) => lacks(UNCLEAR[kindOf(r)], r);
  // For the line of the finished properties alone: additions to real estate are work on it only where the statement has a row of its own for the purchases.
  const apart = section.some((r) => kindOf(r) === 'bought' && ESTATE.test(words(r))), open = nonzero(of('unsplit', ...(apart ? [] : ['additions'])));
  // A maker of cars and trucks that leases out equipment leases out vehicles (Paccar).
  const vehicles = nonzero(of('vehicles', ...(sic === 3711 ? ['fleet'] : []))).filter((r) => sic !== 3711 || /vehicles|leas/i.test(words(r)));
  let soft = nonzero(of('intangible')), own = nonzero(of('fleet', 'building', 'additions', 'bought', 'unsplit', 'deposit'));
  const finished = nonzero(of('bought')), signs = (list) => new Set(list.filter((r) => !unpaid(r)).map((r) => Math.sign(num(r, key)))).size;
  const bought = open.length ? { ...lacks('real-estate-row-cannot-be-split', open[0]), lines: open.map((r) => r.label) } : signs(finished) > 1 ? lacks('purchases-with-opposite-signs', finished[0]) : finished.some((r) => /dispos|\bsales?\b/i.test(words(r))) ? lacks('net-of-sales', finished[0]) : of('bought').length ? { ...takes(...of('bought')), proof: 'finished-properties-named-apart' } : lacks('not-on-statement');
  const general = (r) => /property|plant|capital (expend|spend|addit)|fixed assets/i.test(words(r)) && !/^(ground|other|office)\b|other (property|equipment)|[-–—] other$/i.test(words(r));
  // Building work on real estate is the same kind of payment as the plant beside it (Howard Hughes, Ventas); a fleet or a bought house is not.
  const building = (r) => /develop|construction|improvement|renovation|expansion|capital expenditures/i.test(words(r)) && !/acqui|fleet|equipment|leas/i.test(words(r));
  const odd = valued.find((x) => PLANT_CONCEPT.test(name(x.r)))?.r, parts = [...section.filter((r) => !r.parts), ...rows.filter((r) => r.parts)].filter((r) => partsIn(r, key) && investmentKind(r) === 'plant'), blank = parts[0],
    isMain = (r) => /^additions?$|capital expenditures|construction|property/i.test(words(r)) && !/acquisition|\bland\b/i.test(words(r)), main = parts.find(isMain);
  // The main row is filed only for parts of the firm: acquisitions beside it are not the whole (Antero Midstream). With a main row that has
  // its amount, the blank one belongs to a subsidiary that reports on the same page (NextEra, Dominion).
  if (main && plants.length && !plants.some(isMain)) return { plant: lacks('printed-only-for-parts-of-the-firm', main), all: lacks('printed-only-for-parts-of-the-firm', main) };
  // A total holds the aircraft or the software above it when only the sum with them gives it.
  if (totals.length === 1) {
    const above = nonzero(valued.slice(0, valued.findIndex((x) => x.r === totals[0])).filter((x) => x.kind === 'plant' || own.includes(x.r) || soft.includes(x.r)).map((x) => x.r)), fits = (list) => Math.abs(list.reduce((a, r) => a + num(r, key), 0) - num(totals[0], key)) <= (list.length + 1) * rows.step;
    if (above.some((r) => own.includes(r))) {
      if (fits(above)) { own = own.filter((r) => !above.includes(r)); soft = soft.filter((r) => !above.includes(r)); } else if (!fits(above.filter((r) => !own.includes(r) && !soft.includes(r)))) return { plant: lacks('total-does-not-fit-its-rows', totals[0]), all: lacks('total-does-not-fit-its-rows', totals[0]), bought };
    }
  }
  const hidden = plants.length ? null : nothingForPlant(valued, printed, rows, key);
  const other = leased.find((r) => kindOf(r) !== 'lease'); // a payment for a lease says nothing about where the plant stands
  const interest = plants.every((r) => /^(capitali[sz]ed interest|interest capitali[sz]ed)/i.test(words(r))); // a part of the building cost, never the whole of it (Sphere)
  let plant = !plants.length ? lacks(other ? 'only-aircraft-rental-or-real-estate-purchases-on-statement' : odd ? 'label-names-another-line' : blank ? 'printed-only-for-parts-of-the-firm' : hidden !== null ? 'nothing-paid-for-plant' : 'not-on-statement', other || odd || blank) : interest || (leased.length && (!plants.some((r) => general(r) || (own.every((x) => finished.includes(x)) && /^purchases? of other property, plant/i.test(words(r)))) || leased.some(building))) ? lacks('part-of-the-purchases', plants[0]) : takes(...plants);
  // Capital expenditures of one subsidiary beside those of the others in a mixed row are not the firm's (NextEra).
  const sub = mixed.length && plants.find((r) => /^capital expenditures of \w/i.test(words(r)));
  if (sub) return { plant: lacks('part-of-the-purchases', sub), all: { ...unsplit(mixed[0]), lines: mixed.map((r) => r.label) } };
  // A purchase printed less the sales is no amount of the purchases. What is left was paid at least, so it bounds the free cash flow from above; where more came in than went out it says nothing.
  const candidates = nonzero([...plants, ...soft, ...own]), setOff = candidates.filter((r) => netting(r) === 'sales' || (netting(r) && !salesApart(section, r, kindOf(r)))), sold = new Map(setOff.map((r) => [r, soldApart(rows, section, r, key)]).filter(([, x]) => x)), net = setOff.filter((r) => !sold.has(r));
  const outward = Math.sign(num(candidates.find((r) => !net.includes(r) && !unpaid(r) && kindOf(r) !== 'deposit') || { values: {} }, key)) || wayOut(section, key), inward = net.filter((r) => Math.sign(num(r, key)) !== outward), out = (list) => list.filter((r) => !inward.includes(r)), full = (list) => list.flatMap((r) => (sold.has(r) ? [r, sold.get(r)] : [r]));
  const first = plants.find((r) => net.includes(r));
  if (plant.rows) plant = first ? lacks('row-sets-receipts-off', first) : takes(...full(plants));
  plants = out(plants); soft = out(soft); own = out(own);
  // A deposit that comes back or is set off against the delivery belongs to the purchase it was paid for (SkyWest).
  const paid = [...plants, ...soft], against = lacks('purchases-with-opposite-signs', plants[0] || soft[0] || own[0]);
  if (signs(nonzero(paid)) > 1) return { plant: against, all: against };
  if (signs(nonzero([...paid, ...own.filter((r) => !/deposits?/i.test(words(r)) && kindOf(r) !== 'deposit')])) > 1) return { plant, all: against, bought };
  const unknown = nonzero(of('unknown')).filter((r) => Math.sign(num(r, key)) === outward || ownPurchase(r)), leases = nonzero(of('lease'));
  // What is a purchase for certain, and the rows that may hold more of them: together they bound the purchases (method verdict of 2026-12-24, point 3).
  const range = vehicles.length || !nonzero([...plants, ...soft, ...own]).length ? {} : { certain: full(section.filter((r) => plants.includes(r) || soft.includes(r) || own.includes(r))), undecided: section.filter((r) => [...leases, ...mixed, ...unknown, ...inward].includes(r)), net: net.filter((r) => !inward.includes(r)).map((r) => r.concept + '|' + r.label).join(' + '), hidden };
  const both = mixed.find((r) => PLANT_NAME.test(words(r).replace(/intellectual property/gi, '')) && !FLEET.test(words(r)));
  if (both && !leased.length) return { plant: unsplit(both), all: unsplit(both), ...range };
  if (vehicles.length) return { plant, all: { ...lacks(VEHICLES_OPEN, vehicles[0]), lines: vehicles.map((r) => r.label) }, bought };
  if (leases.length) return { plant, all: { ...lacks('payments-for-leases-undecided', leases[0]), lines: leases.map((r) => r.label) }, bought, ...range };
  if (mixed.length) return { plant, all: { ...unsplit(mixed[0]), lines: mixed.map((r) => r.label) }, bought, ...range };
  // A payment of unknown content may be a purchase: no sum of the purchases, and the rows are named.
  if (unknown.length) return { plant, all: { ...lacks('investment-row-not-understood', unknown[0]), lines: unknown.map((r) => r.label) }, bought, ...range };
  if (net.length) return { plant, all: { ...lacks('row-sets-receipts-off', net[0]), lines: net.map((r) => r.label) }, bought, ...range };
  // Without a row for plant the purchases of intangible assets are certain all the same: they bound the free cash flow from above (Travere).
  if (!own.length && !plants.length && nonzero(soft).length) return { plant, all: lacks(plant.reason, odd), bought, ...range };
  if (!own.length) return { plant, all: plants.length && !interest ? takes(...full([...plants, ...soft])) : lacks(plant.reason, odd || plants[0]), bought };
  return { plant, all: { ...takes(...full(section.filter((r) => plants.includes(r) || soft.includes(r) || own.includes(r)))), proof: finished.length ? 'with-finished-properties' : 'with-aircraft-rental-equipment-or-building-work' }, bought };
}

/** Words of a pure payment, and words of a row that sets receipts off against it: such a row can hide purchases larger than itself. */
const PAYMENT = /purchas|acqui|\bpaid\b|payments?|expenditures|invest|additions?|\bcosts\b|buyouts/i;
const SET_OFF = /\bnet\b|proceeds|receiv|receipt|\breleases?\b|\breturn|refund|reimburs|settlement|\bsales? of|dispos|divest|\bless\b|\bother( investing)?( activities)?$/i;
/** A payment that only belongs to a sale is a payment all the same (Jazz: "Payments related to sale of priority review voucher"). */
const PAID_ON_A_SALE = /^payments related to (the )?sale of\b/i;
/**
 * Whether a row sets receipts off against its payments, by its printed name, by the tag, or by a tag of the firm's own that counts both ways: Boston Scientific's
 * "Payments for investments and acquisitions of certain technologies" were 180 million under one, and a year later 240 paid beside 60 received.
 */
const setsOff = (r) => SET_OFF.test(words(r).replace(PAID_ON_A_SALE, '')) || /NetOf|Proceeds/.test(name(r)) || /^(?!us-gaap:)[^:]+:(ProceedsFromPayments?|Payments?ForProceeds)/.test(r.concept);
/** The rows that may hold further purchases, when each of them is a payment and nothing else; otherwise the reason. */
function undecidedPayments(got, key) {
  if (!got.undecided?.length) return lacks('no-undecided-row');
  const sign = Math.sign(num(got.certain.find((r) => num(r, key) !== 0), key));
  const off = got.undecided.find((r) => !PAYMENT.test(words(r)) || setsOff(r) || Math.sign(num(r, key)) !== sign);
  return off ? lacks('row-sets-receipts-off', off) : takes(...got.undecided);
}

const BUYBACK = /repurchas|buy-?back|reacqui|(purchases?|acquisitions?|acquired|retire(ment|d)?|redemptions?) (of |and retirement of |for )?(\w+ ){0,3}(treasury|common|capital stock|class [a-z]|ordinary|own shares|company stock|shares)|treasury (stock|shares)/i;
const NOT_BUYBACK = /(?<!share |stock )repurchase agreements?|preferred|\bdebt|\bnotes?\b|warrant|non-?controlling|minorit|proceeds|issuance of|subsidiar|convertible|capped|loan|receivable|agreements? to|sold under|facilit|securit(y|ies|ization)|contributions|bonds|borrowings|operating partnership|\bop units|option|mezzanine|redeemable|private placement|\bland\b|\bTRA\b|\bforward\b/i;
const WITHHOLDING = /tax|withh|employee|vest|stock-based|equity award|share-based|restricted stock|stock awards?|benefit plan|\bsbc\b/i;
/** Payments for the firm's own common shares; withholding tax on staff shares is another line. */
function repurchaseRows(rows, key) {
  const section = sectionOf(rows, 'financing');
  if (!section) return lacks('cash-flow-statement-not-divided');
  const hits = section.filter((r) => num(r, key) !== null && (BUYBACK.test(words(r)) || name(r) === 'PaymentsForRepurchaseOfCommonStock') && !NOT_BUYBACK.test(words(r)) && !/(?<!company|corporation|parent|registrant)'s shares\b/i.test(words(r)) && !/^(re)?issu/i.test(words(r)) && !/TaxWithholding/.test(name(r)) && !(/OtherEquity/.test(name(r)) && section.some((x) => name(x) === 'PaymentsForRepurchaseOfCommonStock' && num(x, key) !== null)) && !(/\bunits\b/i.test(words(r)) && !/stock|shares?\b/i.test(words(r)) && section.some((x) => /common (stock|share)|ordinary share/i.test(words(x)))) && !(/excise/i.test(words(r)) && !/(includ|inclusive|\band\b|\bnet of|\bwith|\bplus)[^,]*excise/i.test(words(r))));
  // Excise tax on the buyback belongs to it; tax withheld from staff does not.
  const plain = (r) => words(r).replace(/excise (and \w+ )?tax(es)?|net of tax(es)?/gi, ''), staff = (r) => WITHHOLDING.test(plain(r));
  const both = hits.find((r) => num(r, key) !== 0 && /tax|withh/i.test(plain(r)) && /repurchas|buy-?back|purchase of treasury/i.test(words(r)) && !/repurchase[sd]? (of (\w+ ){0,3})?(from employees|for (the )?(tax|withh)|to (satisfy|cover))/i.test(words(r))), clean = hits.filter((r) => !staff(r));
  if (both) return lacks('repurchases-together-with-withholding-tax', both);
  const net = clean.find((r) => num(r, key) !== 0 && /net (issuance|sales|proceeds)|issuances? (and|of)|net payments|\(repurchases?\)|\(purchases?\)|(sales?|issued?) (and|,)/i.test(words(r)));
  if (net) return lacks('repurchases-net-of-shares-issued', net);
  const units = clean.find((r) => num(r, key) !== 0 && /\bunits?\b/i.test(words(r)));
  if (units && clean.some((r) => /stock|shares?\b/i.test(words(r)))) return lacks('repurchases-together-with-units-of-other-owners', units);
  if (new Set(clean.map((r) => Math.sign(num(r, key))).filter(Boolean)).size > 1) return lacks('purchases-with-opposite-signs', clean[0]);
  return clean.length ? added(clean, key) : lacks('not-on-statement', hits[0]);
}

const NOT_TO_SHAREHOLDERS = /received|proceeds|reinvest|non-?cash|capitali[sz]ed|non-?controlling|minorit|subsidiar|joint venture|operating partnership|partnership units|\bop unit|consolidated (affiliate|entit)|redeemable|contingent|payable|spin|^(payments? (of|for) )?dividend equivalents|restricted|tax (distribution|equity)|other than|\bmembers?\b|\bNCI\b|\bopco\b|contributions? from|participants|class [b-z]\b|continuing llc|\bcosts?\b|agreement|offering|^other distributions?|\b(to|by) parent\b|allocation interests|^tax withholding|limited liability company|public unitholders|former .*holders|\bLLC partners|capital contributions|^other payments|related part|^((cash|payments? of) )?(dividends?|distributions?)( paid)? (to (?!.*(holder|common|partner|owner|member|unit|public|stock|share))|from\b)/i;
/** A row filed as paid to the other owners of a subsidiary counts only under a plain name; Hubbell and Viatris file their own dividends so. */
const OTHER_OWNERS = /^(PaymentsOfDividendsMinorityInterest|(ProceedsFrom)?PaymentsToMinorityShareholders)$/, PLAIN_DIVIDEND = /^(payments? (of|for) )?(cash )?dividends?( paid)?( (on|to|of) .*(common|ordinary|share|stock).*)?$/i;
/** Cash dividends to the common shareholders. */
function dividendRows(rows, key) {
  const section = sectionOf(rows, 'financing');
  if (!section) return lacks('cash-flow-statement-not-divided');
  const hits = section.filter((r) => num(r, key) !== null && (/dividend|distributions?\b/i.test(words(r)) || (/^PaymentsOf(OrdinaryDividends|DividendsCommonStock|Dividends)$/.test(name(r)) && /^(to )?(common|ordinary) (stock|share)/i.test(words(r)))) && !NOT_TO_SHAREHOLDERS.test(words(r)) && !(OTHER_OWNERS.test(name(r)) && !PLAIN_DIVIDEND.test(words(r))) && !(/distributions? to (limited )?partners/i.test(words(r)) && !/dividend/i.test(words(r)) && section.some((x) => /common (stock|share)|ordinary share|(?<!controlling )(stock|share)holders/i.test(words(x))))),
    preferred = hits.filter((r) => /preferred|preference|\bCPS\b/i.test(words(r)));
  const both = preferred.find((r) => (/common|ordinary/i.test(words(r)) || /Common\w*AndPreferred/.test(r.concept)) && num(r, key) !== 0), rest = hits.filter((r) => !preferred.includes(r)), named = rest.filter((r) => /dividend/i.test(words(r)));
  // Distributions are the holders' payment only in a partnership or trust; beside dividends they go to the other owners of a subsidiary.
  const plain = named.length ? named : rest;
  if (both) return lacks('common-and-preferred-dividends-together', both);
  if (plain.some((r, i) => num(r, key) !== 0 && plain.some((x, j) => j < i && words(x) === words(r) && num(x, key) !== 0))) return lacks('several-rows-of-this-name', plain[0]);
  return plain.length ? added(plain, key) : lacks('not-on-statement', hits[0]);
}

const DEBT = /\bdebt\b|notes?,? payable|senior (secured |unsecured )?notes|convertible|borrowings?|term loans?|credit (facilit|agreement|line)|lines? of credit|revolv|mortgage|commercial paper|debentures|\bbonds\b|loans? payable|notes and|\bnotes,|(?<!other )long-term obligations|maturities of other long-term obligations|indebtedness|\bloans?\b|subordinated(?! income)|(promissory|term|seller|exchangeable) notes?\b|^notes$|notes due 20|debt(?=current|less|net\b|related)|securitization (facility|notes|obligations)|asset-backed securitizations|securitization trusts|warehouse (funding )?facilit|(secured|short-term|long-term) financings?\b(?! (obligation|lease|liabilit))|amounts due (to )?banks|\bdebts\b|receivables? securitization|premium financing|obligations collateralized by|federal home loan|\bfhlb\b|floor-?\s?plan/i;
const NOT_DEBT = /other than long-?\s?term debt|(?<!(debt for|by finance|on collateralized|against note) )receivable(?! securitization)|equity|(?<!trust )preferred|accounts payable(?!\W*floor)|accrued|derivative|warrant|deposits|(?<!secured by )assets?\b(?![- ](backed|based|specific))|held for (sale|investment)|(interest|dividends?) payable|investments?\b|stock|purchase obligation|participation|embedded|contingent|\btaxes\b|performance bonds|guarant(y|ee) funds?|loan owners/i;
/** Rows filed as debt whose printed name does not speak of a loan: a plain name of the due part is debt, the listed other things are none, and the rest is not understood. */
const DEBT_CONCEPT = /Debt|Borrowing|CommercialPaper|LineOfCredit|LinesOfCredit|NotesPayable|LoansPayable|LoansFromBank|LoansAndNotes|NotesAndLoans|SeniorNotes|SubordinatedNotes|TermNotes|SeniorLongTermNotes|TermLoan|Recourse|Debenture|BondsPayable/;
const NOT_DEBT_CONCEPT = /OtherThanLong-?[Tt]erm|LessLongTermDebt|ExcludedFromLongTermDebt|Capitalization|Interest(?!Bearing)|Escrow|AdvancePayments|Derivative|Receivable|DebtSecurities|Equity|Repurchase(?!Agreements$)|GuaranteedInvestment|TemporaryEquity|ConversionLiab|Crypto/;
const DUE_PART = /^(less:? )?((the )?current|non-?current|long-?term) (maturities|portion|installments)$|^less:? current portion|^securities due within one year$|^(total |other |long-?term |short-?term )?borrowed funds$|^short-?term (debts|obligations)$/i;
/** Words of a total that name no kind of loan; what is left of its name says for which loans it stands. */
const ANY_LOAN = /\b(non-?|un)?(total|combined|long|short|term|debts?|indebtedness|borrow(ings?|ed)|funds|loans?|notes?|bonds?|payable|obligations?|financings?|outstanding|principal|amounts?|due|currently|within|one|year|twelve|months|current|maturit(y|ies)|portions?|installments?|less|net|gross|before|after|including|includes|see|refer|footnotes?|millions?|billions?|respective(ly)?|january|february|march|april|may|june|july|august|september|october|november|december|as|of|on|in|by|the|its|our|for|at|to|with|from|other|interest|bearing|unamortized|amortized|deferred|debt|issuance|issue|financing|costs?|discounts?|premiums?|fees?|carrying|fair|value)\b|[\d,.:;$'’–—-]+/gi;
const OPPOSITE = [[/(?<!un)secured/i, /unsecured/i], [/(?<!non-?\s?)recourse/i, /non-?\s?recourse/i], [/senior/i, /subordinated|junior/i], [/(?<!non-?\s?)convertible/i, /non-?\s?convertible/i], [/fixed/i, /variable|floating/i], [/domestic/i, /foreign/i], [/(?<!un|non-?)affiliate|related part/i, /unaffiliated|non-?affiliate|third part/i]];
/** Two names that contradict each other: the one names a kind of loan, the other only its opposite. */
const contradict = (a, b) => OPPOSITE.some((p) => [p, [p[1], p[0]]].some(([x, y]) => x.test(a) && !y.test(a) && y.test(b) && !x.test(b)));
/** Concepts that stand for all loans of their term. */
const ALL_LOANS = /^(LongTermDebt(Noncurrent|Current)?|DebtCurrent|DebtLongtermAndShorttermCombinedAmount)$/;
/** What a name leaves out behind "excluding". Costs, due parts and leases are no loans of their own; anything else is a loan that the total does not hold. */
const LEFT_OUT = /\b(?:excluding|excludes|exclusive of|other than|except(?: for)?|without|not including)\b([^,;)]*)/g;
/** One form of a word for one and many. */
const oneForm = (w) => w.replace(/ies$/, 'y').replace(/(?<=\w{3})(?<!s)s$/, '');
/** Both halves of a pair ("secured and unsecured") say nothing. */
const withoutPairs = (t) => OPPOSITE.reduce((u, [x, y]) => (x.test(u) && y.test(u) ? u.replace(new RegExp(y.source, 'gi'), '').replace(new RegExp(x.source, 'gi'), '') : u), t);
/** The words of a name that say which kind of loan it is: whole words, brackets included (but for a footnote's letter), one form for one and many. pairs: see withoutPairs, only for what the name holds. */
function kindWords(label, pairs = false) {
  const plain = label.toLowerCase().replace(/\bu\.\s?s\.?(?=\W|$)/g, 'us').replace(/\bnon[-\s]?(?=[a-z])/g, 'non')
    .replace(/\boriginal issue (?=discount|premium)/g, ' ').replace(/\([a-z]\)/g, ' '), left = [];
  const split = (t) => t.replace(ANY_LOAN, ' ').split(/[^a-z]+/).filter((w) => w && !/^(and|or|s)$/.test(w)).map(oneForm);
  const rest = plain.replace(LEFT_OUT, (all, what) => {
    const other = what.replace(/\b(capital|finance|financing|operating)?\s*leases?\b/g, ' '), kinds = split(other);
    // "excluding notes payable" leaves out loans although its words name no kind of their own; costs and due parts are no loans.
    left.push(...(kinds.length || !DEBT.test(other) || /\b(costs?|discounts?|premiums?|fees?|interest|portions?|maturit(y|ies)|installments?|due)\b/.test(other) ? kinds : ['loan']));
    return ' ';
  });
  return { held: split(pairs ? withoutPairs(rest) : rest), left };
}
/** The words of a total that say which loans it holds and which not. "wholesale" says nothing beside the same amount (same). */
function kindsOf(total, same) {
  const { held, left } = kindWords(total, true);
  return [...held.filter((w) => !(same && w === 'wholesale')), ...left.map((w) => 'without ' + w)];
}
/** Whether a total can stand for a loan: every word that says which loans it holds is in the name of the loan too. A word nobody has read (a currency, a lender) may exclude it. */
const covers = (total, loan, same = false) => !contradict(total, loan) && kindsOf(total, same).every((w) => kindWords(loan).held.includes(w));
// Money received that some count as debt and others do not: buildings sold and rented back, repurchase agreements, royalties sold in advance. Beside it no total stands.
const OTHER_FINANCING = /lease-?\s?back|financing (obligation|liabilit)|sold under (agreements?|repurchase)|repurchase agreements?|sales? of (the )?future|future royalt|royalty (financing|obligation)|revenue (interest|participation)/i;
const NO_LOAN = /leas(e|ing)|royalt|revenue interest|future revenue|tax receivable|contingent consideration|deferred (revenue|income tax)|asset retirement|software liabilit|participations?\b|insurance company payables|^total non-?current liabilities|excluding held for sale|securities loaned|policyholder|structured accounts payable|interest payable|accrued interest on|trade payables|air traffic|investment contracts|other long-?term obligations|other (financial |current |non-?current |long-?term )*liabilit/i;
const BELOW_DEBT = /^(Liabilities|StockholdersEquity|StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest|PreferredStockValue|CommonStockValue|MinorityInterest|LiabilitiesAndStockholdersEquity)$/;
const SHORT = /short-?\s?term|commercial paper|overnight|federal funds|^other secured financings/i;
/** Names and concepts that say a current loan is a short-term borrowing. */
const SHORT_LOAN = /short-?\s?term|commercial paper|overnight|lines? of credit|credit lines?|credit (facilit|agreement)|revolv|overdraft|warehouse|securitization|floor-?\s?plan|payable to banks?|bank (loans|notes)|premium financing|interim/i, SHORT_CONCEPT = /ShortTerm|CommercialPaper|LinesOfCredit|Warehouse|Overdraft|SecuredBorrowings|SecuredFinancings/;
/** Securities of consolidated funds or trusts: whether they are debt of the firm is not decided (SL Green). */
const UNDECIDED_DEBT = /obligations? of consolidated (securitization|variable)/i;
// On a sheet without a current part every loan row counts, so a row that sounds like borrowed money and is not counted empties the total.
/** Loans of funds and trusts the firm only consolidates, in a row of their own (Carlyle, Farmer Mac): whether they are debt of the firm is not decided. */
const OF_FUNDS = /\b(of|by|for) (the )?(consolidated|variable interest|CIP\b)/i;
/** Names that sound like borrowed money: lent securities, federal funds, loans a mortgage bank may have to take back (Rocket), note holders. */
const BORROWED = /\b(loan(s|ed)?|lend(ers?|ing)|borrow\w*|debts?|indebted\w*|financ(ed|ings?)|notes?|bonds?|debentures?|federal funds|repurchase|repo|financial (liabilit(y|ies)|payables?)|advances from)\b/i;
const NOT_BORROWED = /\bleases?\b|leasing|interest payable|accrued interest|accounts payable|\baccrued\b|receivable|not yet purchased|derivative|deferred|\btax(es)?\b|dividends?|distributions?|deposits?\b(?!.*\bloans?\b)|bond premium|performance bonds/i, TAKE_BACK = /(eligible for|subject to) repurchase|repurchase right/i;
/** Cash flows of short-term loans: they say that the filing's current debt can hold such loans. */
const PAPER = /commercial paper|short-?\s?term (debt|borrow|loan|note|bank|financ)/i;
const NOW = ['shortTermBorrowings', 'longTermDebtCurrent', 'debtCurrent', 'longTermDebtTotal'], LATER = ['longTermDebtNoncurrent', 'longTermDebtTotal'];
/**
 * Debt rows of the balance sheet; the current ones apart into maturities of long-term debt and short-term borrowings. A row that cannot be
 * read empties the lines it can belong to and no others: blocked names those lines with the reason.
 */
function debtRows(rows, key) {
  const valued = rows.filter((r) => num(r, key) !== null), at = (c) => valued.findIndex((r) => name(r) === c), assets = at('Assets');
  const isDebt = (r) => (DEBT.test(words(r)) && !NOT_DEBT.test(words(r)) && !(/^OtherLiabilities/.test(name(r)) && /^long-?term obligations$/i.test(words(r)))) || (DUE_PART.test(words(r)) && DEBT_CONCEPT.test(r.concept) && !NOT_DEBT_CONCEPT.test(r.concept)), isCost = (r) => /^(less:? )?(unamortized|deferred) .*costs/i.test(words(r));
  // The data can print a row behind the last total; where its amount is just what the rows of a total lack, it stands there (Crane).
  const missing = (r, from, to) => from >= 0 && to > from && Math.abs(valued.slice(from + 1, to).reduce((a, x) => a + num(x, key), num(r, key)) - num(valued[to], key) + (from > assets ? num(valued[from], key) : 0)) <= 4 * (rows.tol ?? 0.01);
  for (const r of valued.slice(at('LiabilitiesAndStockholdersEquity') + 1)) {
    if (at('LiabilitiesAndStockholdersEquity') < 0 || !isDebt(r) || !num(r, key)) continue;
    const now = at('LiabilitiesCurrent'), to = [[assets, now], [now, at('Liabilities')]].find(([a, b]) => missing(r, a, b))?.[1];
    if (to) { valued.splice(valued.indexOf(r), 1); valued.splice(to, 0, r); }
  }
  const current = at('LiabilitiesCurrent'), below = valued.findIndex((r, i) => i > assets && BELOW_DEBT.test(name(r)));
  if (assets < 0 || below < 0) return null;
  // Utilities print capital and long-term debt first and the current liabilities below.
  const last = at('LiabilitiesAndStockholdersEquity'), turned = current > below, end = (turned && last > current) || (last > below && at('CapitalizationLongtermDebtAndEquity') > below) ? last : below, side = valued.slice(assets + 1, end), split = current > assets && current < end;
  const tol = 4 * (rows.tol ?? 0.01), signed = (r) => (/^less\b/i.test(words(r)) ? -Math.abs(num(r, key)) : num(r, key));
  // Where the current liabilities begin: at the row from which on all rows add up to their total. Only then no current row is missing.
  let start = -1;
  for (let i = current - 1, sum = 0; split && i > assets && start < 0; i--) { sum += signed(valued[i]); if (Math.abs(sum - num(valued[current], key)) <= Math.max(tol, (current - i) * (rows.tol ?? 0.01))) start = i; }
  const complete = start >= 0 && (turned || valued.slice(assets + 1, start).every((r) => num(r, key) === 0));
  if (turned && start < 0) {
    const head = rows.findIndex((r) => name(r) === 'LiabilitiesCurrentAbstract');
    start = head >= 0 ? valued.findIndex((r) => rows.indexOf(r) > head) : valued.findIndex((r, i) => i > assets && i < current && isDebt(r) && (/(Current|ShortTermBorrowings|CommercialPaper)$/.test(name(r)) || /^(current|short-?\s?term|commercial paper|notes payable)|(?<!(excluding|less|net of).*)(due within|current (portion|maturit))/i.test(words(r))));
  }
  // A current loan of nothing before the first amount does not change the sum (National Fuel Gas).
  while (turned && start - 1 > assets && num(valued[start - 1], key) === 0 && isDebt(valued[start - 1]) && !/Noncurrent$/.test(name(valued[start - 1]))) start--;
  const isNow = (r) => { const i = valued.indexOf(r); return i < current && (!turned || (start >= 0 && i >= start)); };
  // A row filed as debt under a heading of the loans is a loan, whatever its own name says (Ormat: "Full recourse").
  const headed = (r) => { for (let i = rows.indexOf(r) - 1; i >= 0; i--) if (/Abstract$/.test(rows[i].concept)) return DEBT.test(words(rows[i])) ? words(rows[i]) : ''; return ''; };
  const filedAsDebt = (r) => DEBT_CONCEPT.test(r.concept) && !NOT_DEBT_CONCEPT.test(r.concept) && !NO_LOAN.test(words(r));
  const title = (r) => words(r) + (filedAsDebt(r) && !isDebt(r) && headed(r) ? ' ' + headed(r) : '');
  const isVague = (r) => DEBT.test(words(r)) && !/^accrued interest(?! (and|&))/i.test(words(r)) && /accounts payable(?!\W*floor)|accounts and notes payable|notes and accounts payable|accrued|other (financial |current |long-term )?liabilities/i.test(words(r));
  // A discount printed below a loan that is already net of it (Target Hospitality) is no row of its own.
  const netBefore = (r) => /^less:? unamortized .*discount/i.test(words(r)) && /\bnet\b/i.test(words(side.slice(0, side.indexOf(r)).reverse().find((x) => isDebt(x) && num(x, key)) || { label: '' }));
  const kindOf = (r) => (isVague(r) ? 'vague' : UNDECIDED_DEBT.test(words(r)) ? 'unread' : isDebt(r) || (filedAsDebt(r) && headed(r) && !isCost(r)) ? 'debt' : /leas(e|ing)/i.test(words(r)) ? 'lease' : !isCost(r) && filedAsDebt(r) && !netBefore(r) ? 'unread' : 'other');
  const due = (r) => /maturit|portion|due within|due currently|installment/i.test(words(r)) && !/(less|net of|excluding|exclusive of) /i.test(words(r));
  /**
   * The rows of a section without what is printed twice: a printed total takes the place of exactly the rows above it that add up to it, whether the
   * reader understands them or not (CenterPoint, Kinder Morgan). Where these hold leases or short-term debt, the rows stay and the total goes.
   */
  const group = (list, apart = () => false) => {
    let kept = [];
    for (const r of list) {
      const v = num(r, key), e = { r, v: signed(r), kind: kindOf(r) }, total = /\btotal\b/i.test(words(r)), debts = kept.filter((x) => x.kind === 'debt');
      if (e.kind !== 'debt' || !v) { kept.push(e); continue; }
      if (total && /lease/i.test(words(r)) && debts.length) continue;
      const run = (pool, only) => { for (let i = pool.length - 1, sum = 0; i >= 0; i--) { sum += pool[i].v; const taken = pool.slice(i), filled = taken.filter((x) => x.v); if (pool[i].apart) return null; if (only && !['debt', 'unread', 'lease'].includes(pool[i].kind) && !/\b(costs|discount|premium)/i.test(words(pool[i].r))) return null; if (Math.abs(sum - v) <= tol && filled.length > (total ? 0 : 1) && filled.some((x) => ['debt', 'unread', 'lease'].includes(x.kind))) return taken; } return null; };
      const parts = run(kept, !total) || run(kept.filter((x) => x.kind === 'debt' || x.kind === 'unread'), true);
      // The same amount proves nothing where the total names a kind of loan that a loan does not name, or where any row contradicts it.
      const against = (parts || []).filter((x) => x.v && (x.kind === 'debt' || x.kind === 'unread')), names = against.map((x) => words(x.r)),
        // A row filed under a concept for all loans (GATX: recourse debt under "Borrowings under bank credit facilities"), or one that lists kinds, needs each word in one of them only.
        wrong = (parts || []).some((x) => x.v && contradict(words(r), words(x.r))) || (!names.every((n) => covers(words(r), n, true)) && !((ALL_LOANS.test(name(r)) || /\band\b|&/i.test(words(r))) && names.length > 1 && kindsOf(words(r), true).every((w) => names.some((n) => kindWords(n).held.includes(w)))));
      // Such a row can be their total or a loan of its own, so the line is not known, and no later total may take it up without them.
      if (wrong) { kept.push({ ...e, kind: 'unread', apart: true }); continue; }
      if (parts) {
        const filled = parts.filter((x) => x.v), loans = filled.some((x) => x.kind === 'debt' || x.kind === 'unread');
        if (loans && filled.some((x) => x.kind === 'lease' || apart(x.r))) continue;
        kept = [...kept.filter((x) => !parts.includes(x)), { ...e, kind: loans ? 'debt' : 'leases' }];
        continue;
      }
      // A total that is not the sum never takes the place of a row of the other term (Vulcan: maturities beside "Total short-term debt"); one below the sum of its own term is not understood.
      const same = !total ? [] : debts.filter((x) => (/short-?\s?term/i.test(words(r)) ? !due(x.r) : due(r) ? !SHORT.test(words(x.r)) : !apart(x.r)));
      // Nor does the total of one kind of loan take the place of another kind (secured beside "Total unsecured debt").
      if (same.length && same.every((x) => covers(words(r), words(x.r))) && v > same.reduce((a, x) => a + x.v, 0)) kept = [...kept.filter((x) => !same.includes(x)), e];
      else kept.push(same.length ? { ...e, kind: 'unread' } : e);
    }
    return kept;
  };
  const rowsOf = (kept) => kept.filter((x) => x.kind === 'debt').map((x) => x.r);
  // Loan costs that no total takes up stand beside a loan already printed net of them (Target Hospitality); they are no debt of their own.
  const netOfCosts = (list) => list.filter((r, i) => !isCost(r) || (i > 0 && !/\bnet\b/i.test(words(list[i - 1]))));
  const body = side.filter((r) => name(r) !== 'LiabilitiesCurrent'), first = split ? group(body.filter(isNow)) : [], second = split ? group(body.filter((r) => !isNow(r))) : [], isShort = (r) => SHORT.test(words(r)) || /ShortTermBorrowings$/.test(name(r)), whole = split ? [] : group(body, isShort);
  const now = netOfCosts(rowsOf(first)), later = netOfCosts(rowsOf(second));
  const mixed = (r) => /short-?\s?term|commercial paper|lines? of credit|revolv|notes payable and|loans payable and/i.test(words(r)) && /long-?term|maturit|portion/i.test(words(r)) || (/overdraft/i.test(words(r)) && /long-?term/i.test(words(r)));
  // Convertible and senior notes are sold for years, so what falls due of them is a maturity, whatever the row calls it (Palo Alto).
  const maturity = (r) => /convertible/i.test(title(r)) || /^(Convertible(Debt|NotesPayable)|SeniorNotes)Current$/.test(name(r)) || !(/short-?\s?term/i.test(title(r)) && !/long-?\s?term|maturit|portion/i.test(title(r))) && (/current (portion|maturit|installment|instalment|part)|maturities|due within|portion|long-?term/i.test(title(r)) || /^LongTermDebt/.test(name(r)));
  // Neither name nor concept say which term it is (CoreWeave, Oracle, Exxon Mobil); a row of its own for the maturities says it.
  const open = (r) => !maturity(r) && ((!SHORT_LOAN.test(title(r)) && !SHORT_CONCEPT.test(r.concept)) || (/^(DebtCurrent|LongTermDebt)/.test(name(r)) && /short-?\s?term/i.test(title(r))) || (/term loan/i.test(title(r)) && !/short-?\s?term/i.test(title(r)))) && !now.some((x) => maturity(x) && (/portion|maturit|long-?\s?term|due within|installment/i.test(title(x)) || /^LongTermDebt/.test(name(x))));
  // "Current debt" filed as due long-term debt, while the filing moves commercial paper that no current row names (Tapestry).
  const untold = (r) => rows.paper && name(r) === 'LongTermDebtCurrent' && !/convertible|long-?\s?term|maturit|portion|installment/i.test(title(r)) && !now.some((x) => !maturity(x));
  const blocked = {}, block = (lines, reason, row) => { for (const l of lines) blocked[l] ||= lacks(reason, row); };
  const linesOf = (r) => (!/convertible/i.test(title(r)) && /short-?\s?term|commercial paper/i.test(title(r)) && !/long-?\s?term|maturit|portion/i.test(title(r)) && !/^LongTermDebt/.test(name(r)) ? ['shortTermBorrowings', 'debtCurrent'] : maturity(r) ? ['longTermDebtCurrent', 'debtCurrent', 'longTermDebtTotal'] : NOW);
  // Rows printed only for parts of the firm. A page does not say where they stand, so there the name tells it.
  const line = rows.findIndex((r) => r === valued[current]);
  for (const r of rows) if (isDebt(r) && partsIn(r, key)) {
    const early = /(?<!non-?)\bcurrent (portion|maturit|installment)|, current|^current|short-?\s?term|due within/i.test(words(r)) && !/(less|net of|excluding) .*current/i.test(words(r)) || /(?<!Non)[Cc]urrent$|^ShortTerm/.test(name(r)), late = !early && (/Noncurrent$|^LongTerm/.test(name(r)) || /long-?\s?term|non-?current|less current|net of current/i.test(words(r)));
    const isEarly = r.parts || turned ? early : rows.indexOf(r) < line, isLate = r.parts || turned ? late : !isEarly;
    block(!split || (!isEarly && !isLate && !complete) ? [...NOW, ...LATER] : !isEarly ? LATER : complete ? [] : linesOf(r), 'printed-only-for-parts-of-the-firm', r);
  }
  const unclear = { unread: 'debt-row-not-understood', vague: 'debt-together-with-other-payables' };
  for (const kind of ['unread', 'vague']) for (const [list, lines] of [[first, linesOf], [second, () => LATER], [whole, () => ['longTermDebtTotal']]]) for (const x of list) if (x.kind === kind && x.v) block(lines(x.r), unclear[kind], x.r);
  // A total of leases alone is no debt (Watsco).
  for (const [list, lines, own] of [[first, linesOf, now], [second, () => LATER, later], [whole, () => ['longTermDebtTotal'], []]]) for (const x of list) if (x.kind === 'leases' && !own.some((r) => num(r, key))) block(lines(x.r), 'debt-together-with-leases', x.r);
  return { split, turned, blocked, whole: rowsOf(whole), within: split ? [] : body.filter((r) => (kindOf(r) === 'debt' || isCost(r)) && !whole.some((x) => x.r === r)), any: whole.some((x) => x.v && ['debt', 'unread', 'vague'].includes(x.kind)), all: rowsOf(whole).filter((r) => !isShort(r)), later, maturities: now.filter(maturity), short: now.filter((r) => !maturity(r)), now, mixed: now.find((r) => (mixed(r) || open(r) || untold(r)) && num(r, key) !== 0) };
}

/** Whether all rows add up to the total printed below them; a row that is the sum of the rows right above it can be their total. */
function reachesTotal(amounts, goal, tol) {
  let ways = [[]];
  for (const v of amounts) {
    const next = [];
    for (const way of ways) {
      next.push([...way, v]);
      for (let i = way.length - 1, sum = 0; i >= 0; i--) { sum += way[i]; if (i < way.length - 1 && Math.abs(sum - v) <= tol) next.push([...way.slice(0, i), v]); }
    }
    ways = next.slice(0, 500);
  }
  return ways.some((way) => Math.abs(way.reduce((a, v) => a + v, 0) - goal) <= tol);
}

/**
 * The total debt of a balance sheet without a current part (landlords, lenders, builders): every loan row of the liabilities, whatever its term.
 * Deposits of customers are no loans. One row that may be borrowed money and is not counted empties the total.
 */
function undividedDebt(rows, key, debt) {
  if (debt.blocked.longTermDebtTotal) return debt.blocked.longTermDebtTotal;
  // Of an older day a filing can print single rows only (UGI: short-term borrowings alone). Without a total of the liabilities, or beside an unfilled total of the current liabilities, loans can be missing.
  const cut = rows.find((r) => /^LiabilitiesCurrent$/.test(name(r)) || /^total current liabilities/i.test(words(r)));
  if (cut || !rows.some((r) => /^Liabilities(AndStockholdersEquity)?$/.test(name(r)) && num(r, key) !== null)) return lacks('balance-sheet-not-complete-for-this-day', cut);
  const used = debt.whole, value = (r) => num(r, key), from = rows.findIndex((r) => name(r) === 'Assets' && value(r) !== null);
  const below = rows.findIndex((r, i) => i > from && BELOW_DEBT.test(name(r)) && value(r) !== null);
  const beside = rows.slice(from + 1, below < 0 ? undefined : below).filter((r) => value(r) && !used.includes(r) && !debt.within.includes(r));
  const fund = [...used, ...beside].find((r) => value(r) && OF_FUNDS.test(words(r).replace(/\([^)]*\)/g, ' ')) && (DEBT.test(words(r)) || used.includes(r)));
  if (fund) return lacks('debt-of-consolidated-funds', fund);
  const other = beside.find((r) => OTHER_FINANCING.test(words(r) + ' ' + r.concept.replace(/([a-z])([A-Z])/g, '$1 $2')) || /securities loaned/i.test(words(r)));
  if (other) return lacks('other-financing-on-statement', other);
  // A liability the page prints only for a part of the firm (Apollo: securities to repurchase of its insurer).
  const part = rows.find((r) => partsIn(r, key) && (OTHER_FINANCING.test(words(r)) || /repurchase|securities loaned|borrowings?|(loans?|notes?|bonds?) payable|payables?\b.*\b(loans?|notes?)\b/i.test(words(r))) && !/receivable|resale|resell/i.test(words(r)));
  if (part) return lacks('printed-only-for-parts-of-the-firm', part);
  // The rows must add up to the total liabilities (without one, to the last total). Otherwise a liability is missing here (Franklin Resources: 16 billion of its funds), unless the page prints one only for a part of the firm, whose name the line above has read.
  const goal = ['Liabilities', 'LiabilitiesAndStockholdersEquity'].map((c) => rows.findIndex((r, i) => i > from && name(r) === c && value(r) !== null)).find((i) => i > 0);
  if (!reachesTotal(rows.slice(from + 1, goal).map((r) => (/^less\b/i.test(words(r)) ? -Math.abs(value(r)) : value(r))).filter(Boolean), value(rows[goal]), Math.max(4 * (rows.tol ?? 0.01), Math.abs(value(rows[goal])) * 1e-6))
    && !rows.some((r) => partsIn(r, key) && /payables?\b|liabilit|\bdue to\b/i.test(words(r)))) return lacks('liability-missing-on-statement');
  const lease = used.find((r) => value(r) && /leas(e|ing)/i.test(words(r).replace(/\b(excluding|exclusive of|other than) .*$/i, '')));
  if (lease) return lacks('debt-together-with-leases', lease);
  const unread = [...used.filter((r) => value(r) && TAKE_BACK.test(words(r))), ...beside.filter((r) => BORROWED.test(words(r)) && !NOT_BORROWED.test(words(r)))][0];
  if (unread) return lacks('debt-row-not-understood', unread);
  return used.length ? takes(...used) : lacks('no-debt-on-statement');
}

/** Selling, general and administrative expenses: the printed line, or selling and general expenses where they are printed apart. */
function sellingRows(rows, key) {
  const valued = rows.filter((r) => num(r, key) !== null), l = words;
  const whole = valued.filter((r) => (name(r) === 'SellingGeneralAndAdministrativeExpense' || (/selling|sales|marketing/i.test(l(r)) && /general/i.test(l(r)) && /administrative/i.test(l(r)))) && !/exclud|excl\.|related part|research|cost of (sales|goods|revenue)|depreciation|amorti|pre-?spin|predecessor/i.test(l(r)));
  const selling = valued.filter((r) => !whole.includes(r) && /^(total )?(selling|sales|marketing|advertising)\b/i.test(l(r)) && /expenses?$|marketing|selling|advertising|distribution|business development/i.test(l(r)) && !/revenue|cost of|net sales|gain|research|sales to|tax|securities|deductions/i.test(l(r)));
  const general = valued.filter((r) => !whole.includes(r) && !selling.includes(r) && /general (and|&|,) (\w+ )?administrati|^administrative/i.test(l(r)) && !/exclud|related part|research|depreciation|property/i.test(l(r)));
  const complete = whole.filter((r) => /selling|sales|market|sg&a|s,g/i.test(l(r)));
  if (complete.length > 1 || (complete.length && general.length)) return lacks('several-selling-or-general-rows', complete[1] || general[0]);
  if (complete.length) return takes(complete[0]);
  const g = [...whole, ...general];
  if (g.length === 1 && selling.length) return takes(...selling, g[0]);
  return lacks(g.length || selling.length ? 'only-part-of-selling-and-general-on-statement' : 'not-on-statement', g[0] || selling[0]);
}

const ONE_ROW = Object.freeze({
  grossProfit: { concepts: ['GrossProfit'], is: /gross\W+(profit|margin|income|loss|earnings)|gross \(loss\)|(revenues?|sales),? (less|minus|net of|in excess of) .*cost/i, not: /before|transaction|%|percent/i, own: /^(total )?gross (profit|margin|\(loss\) profit|profit \(loss\)|margin \(loss\))$/i },
  operatingIncome: { concepts: ['OperatingIncomeLoss'], is: /operating|from (?!continuing|discontinued)(\w+ )?operations/i, not: /before|pre-?tax|segment|non-?operating|per share|margin|expenses?$/i,
    own: /^(total )?(net )?operating (income|profit|loss|earnings|\(loss\))( ?[/(]?(loss|income|profit|earnings)\)?)?$|^(income|earnings|loss|\(loss\) income|income \(loss\)|loss \(income\)) from operations$/i },
  dilutedShares: { concepts: ['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'], is: /./, not: /^basic\b(?!.*dilut)|anti-?dilut|effect of|incremental/i },
  shareBasedCompensation: { concepts: ['ShareBasedCompensation', 'ShareBasedCompensationIncludingDiscontinuedOperations'], is: /(stock|share|equity|unit|incentive|restricted)|compensation|non-?cash/i, not: /tax|payable|proceeds|settle|withh|excess|deferred|depreciation|cash paid|affiliate|allocation|employee benefit|and other|non-?controlling/i, own: /(stock|share|equity|unit)-? ?(based |incentive )?-?compensation/i },
  researchDevelopment: { concepts: ['ResearchAndDevelopmentExpense', 'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost', 'ResearchAndDevelopmentExpenseSoftwareExcludingAcquiredInProcessCost'], is: /research|development|engineering|technolog|r&d/i, not: /selling|general|administrative|related part|reimburse|amorti|^(acquired|purchased) in-?process/i, own: /^(net |total )?research (and|&) (product )?development( expenses?)?$|^product development( expenses?)?$/i },
  cash: { concepts: ['CashAndCashEquivalentsAtCarryingValue', 'Cash'], is: /\bcash\b/i, not: /\brestricted|(?<!temporary cash )invest|securit|marketable|due from|segregat|held (in|for)/i, own: /^cash (and|&) (cash |short-term )?equivalents/i },
  shortTermInvestments: { concepts: ['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent', 'AvailableForSaleSecuritiesCurrent', 'HeldToMaturitySecuritiesCurrent', 'DebtSecuritiesCurrent'], is: /short-?\s?term|marketable|investments?|securities|treasur|deposits/i, not: /restricted|cash|long-?term|non-?current|receivable|^investments? in (?!.*(securit|short|treasur|deposit|marketable|notes|funds?\b|current))/i, own: /^short-?\s?term (investments|marketable securities)|^marketable securities(, current| - current)?$/i },
  assets: { concepts: ['Assets'], is: /total|assets/i, not: /current|net assets/i },
  currentAssets: { concepts: ['AssetsCurrent'], is: /current|total/i, not: /non-?current/i },
  currentLiabilities: { concepts: ['LiabilitiesCurrent'], is: /current|total/i, not: /non-?current/i },
  liabilities: { concepts: ['Liabilities'], is: /liabilities/i, not: /equity|deficit|capital|\bcurrent|partners/i },
  equity: { concepts: ['StockholdersEquity'], is: /equity|deficit|deficiency|capital|total|investment/i, not: /liabilities and/i },
  receivables: { concepts: ['AccountsReceivableNetCurrent', 'ReceivablesNetCurrent', 'AccountsAndOtherReceivablesNetCurrent', 'AccountsNotesAndLoansReceivableNetCurrent'], is: /receivable|^trade\b|^customers?\b/i, not: /^other receivables|^[^(]*(\btax|related|affiliate|inventor|prepaid|vendor|contract assets)|^notes receivable/i, own: /^(trade |customer )?accounts receivable/i },
  netPPE: { concepts: ['PropertyPlantAndEquipmentNet', 'PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization', 'PublicUtilitiesPropertyPlantAndEquipmentNet'], is: /property|plant|equipment|premises|fixed assets|facilities/i, not: /held for sale|rental equipment|\bgross|operating lease|intangible|real estate/i },
});
/** "Loss from operations before other income (expense)", "Operating income before other items": what operating income is. */
const BEFORE_OTHER = /before (?=(total )?other (income|expense|items))/i, NAMED_PROFIT = Object.freeze({ ...ONE_ROW.operatingIncome, not: new RegExp(ONE_ROW.operatingIncome.not.source.replace('before|', BEFORE_OTHER.source.replace('(?=', '(?!') + '|'), 'i') });
/**
 * Whether the rows above the printed total of the current assets, without the ones in skip, add up to it. The sum has to reach the rows of the line
 * and the cash above them; further up may stand other assets of a sheet that begins with its plant.
 */
function addsUp(rows, key, end, from, skip) {
  for (let i = end - 1, sum = 0, n = 0; i >= 0; i--) {
    const v = num(rows[i], key);
    if (v === null || skip.includes(rows[i])) continue;
    sum += v; if (v) n++;
    if (i <= from && Math.abs(sum - num(rows[end], key)) <= Math.max(4, n) * rows.tol) return true;
  }
  return false;
}
/** Concepts of current assets. */
const CURRENT_ASSET = /^(?!.*Liabilit).*Assets?Current$|^(?!.*(Noncurrent|Liabilit|Payable|Debt|Accrued|Deposit|Borrowing|Obligation|Refund|Revenue|Equity|Abstract))(.*(Receivable|Inventor|Prepaid|ShortTermInvestments|MarketableSecurities)|.*Current$|(Restricted)?Cash)/;
/**
 * Which rows of a line count (all), by the printed total of the current assets: all of them, or the one that is named the total of the others.
 * Null when the page does not prove one reading alone: a row without its amount, no sum that fits, or two that do.
 */
function countedOnce(rows, key, end, all) {
  const top = rows.findIndex((r) => /\bcash\b/i.test(words(r)) && !/Abstract$/.test(r.concept)), from = Math.min(rows.indexOf(all[0]), top);
  // The proof starts at the cash, also where it is nothing or missing. A row that only parts of the firm fill can stand behind the last total (fromPage).
  if (top < 0 || rows.slice(from, end).some((r) => num(r, key) === null && !/Abstract$/.test(r.concept)) || rows.slice(end).some((r) => num(r, key) === null && CURRENT_ASSET.test(name(r)))) return null;
  const others = rows.slice(from, end).filter((r) => num(r, key) && !all.includes(r)), fits = (skip) => addsUp(rows, key, end, from, skip);
  // Another row may repeat amounts too ("Total cash and short-term investments"): it is left out where the rows add up only without it.
  const base = [[], ...others.map((r) => [r])].filter(fits), once = base.length === 1 ? base[0] : base.length && !base[0].length ? [] : null;
  const repeated = all.filter((r) => fits([r]) || others.some((x) => fits([r, x])));
  const holds = (t) => isTotal(t) && all.every((r) => r === t || investsIn(words(t), words(r)));
  // A total whose parts stand beside it cannot count beside them, whatever the sum says.
  if (once && !repeated.length) return all.some((r) => holds(r) && Math.abs(2 * num(r, key) - add(all, key)) <= all.length * rows.tol) ? null : all;
  return !once && repeated.length === 1 && holds(repeated[0]) ? repeated : null;
}
/** Whether a total of investments can hold a row by their names: securities hold no deposits, and a kind of security only itself. */
function investsIn(total, row) {
  const split = (t) => t.toLowerCase().replace(/\bnon[-\s]?(?=[a-z])/g, 'non').replace(/\([a-z]\)/g, ' ').replace(/\b(total|short|term|current|marketable|investments?|securities|and|other|net|of|at|fair|value|cost|amortized|the|in)\b/g, ' ').split(/[^a-z]+/).filter(Boolean).map(oneForm);
  const held = split(row);
  return split(total).every((w) => held.includes(w)) && (/investments?\b/i.test(total) || !/deposit|\bfunds?\b/i.test(row));
}
const MORE_SHORT_TERM = /^(OtherShortTermInvestments|MarketableSecurities|DepositsAssetsCurrent|TimeDepositsAtCarryingValue)$/;
/** Rows that only the income statement itself has; a page of comprehensive income or of other expenses lacks them. */
const INCOME_MARKS = /^(Revenue|SalesRevenue|CostsAndExpenses|CostOf|OperatingExpenses|OperatingIncomeLoss|IncomeTaxExpenseBenefit|IncomeLossFromContinuingOperationsBefore|BenefitsLossesAndExpenses|NoninterestExpense|ResearchAndDevelopment|GeneralAndAdministrative|(Gross|Net)?InvestmentIncome)/;
const DEBT_LINES = Object.freeze(['longTermDebtNoncurrent', 'longTermDebtCurrent', 'shortTermBorrowings', 'debtCurrent', 'longTermDebtTotal']);
const DATE_LINES = Object.freeze(['cash', 'shortTermInvestments', ...DEBT_LINES, 'totalDebt', 'assets', 'currentAssets', 'currentLiabilities', 'liabilities', 'equity', 'receivables', 'netPPE']);
const CASH_LINES = Object.freeze(['operatingCashFlow', 'capex', 'investment', 'propertyPurchases', 'certainPurchases', 'undecidedPurchases', 'depreciationAmortization', 'shareBasedCompensation', 'repurchases', 'dividendsPaid']);
const INCOME_LINES = Object.freeze(['revenue', 'costOfRevenue', 'grossProfit', 'operatingIncome', 'netIncome', 'researchDevelopment', 'sellingGeneralAdministrative', 'dilutedShares']);

const TO_OTHERS = /non-?\s?controlling|minorit|operating partnership|limited partners/i, OTHERS = /Noncontrolling|Minority|OperatingPartnership|LimitedPartners/;
const PER_SHARE = /PerShare|PerBasicShare|PerDilutedShare|PerBasicAndDilutedShare|PerOutstanding/;
/** A row that calls itself the total revenue of the firm, with or without the mark of a footnote. */
const WHOLE_REVENUE = /^total (net )?revenues?(,? net)?( ?\([a-z0-9]{1,2}\))*$/i;
const PLAIN_PROFIT = /^(consolidated )?net (income|earnings|\(?loss\)?|income ?\/? ?\(loss\)|\(loss\) ?\/? ?income|earnings \(loss\)|\(loss\) earnings)$/i;
/** The rows of the whole profit: SEC's concept for it, or else rows named "Net income" and no more under a concept that is not the common shareholders' (REX, Match). */
function profitRows(valued) {
  const own = valued.filter((r) => name(r) === 'ProfitLoss');
  return own.length ? own : valued.filter((r) => name(r) && !/AvailableToCommon|PerShare|AttributableTo(Parent|Non|Redeem)/.test(name(r).replace(/IncludingPortionAttributableToNoncontrollingInterest/, '')) && PLAIN_PROFIT.test(words(r)));
}
/** One row for minorities and the firm's own preferred shares together (Shift4): its amount cannot be parted. Preferred shares of a subsidiary, or units, belong to others whole (Entergy). */
const joint = (r) => /preferred|preference/i.test(words(r)) && TO_OTHERS.test(words(r)) && /\b(and|or|plus|including)\b|[&,/]/i.test(words(r)) && !/subsidiar|\bunits?\b|unit-?\s?holders|partnership/i.test(words(r));
/** Half the unit the amounts are really printed in: SEC's pages name millions and may print tenths of them (WEC Energy). The data sets name no unit; a sum there has to be exact. */
function printedHalf(rows) {
  if (rows.tol <= 1) return rows.tol;
  const all = rows.filter((r) => !PER_SHARE.test(name(r)) && !/Shares|Units/.test(r.concept) && !/per (share|unit)/i.test(r.label)).flatMap((r) => Object.values(r.values)).filter((v) => Math.abs(v) >= 1e3);
  let unit = 2 * rows.tol;
  while (unit > 1 && !all.every((v) => Math.abs(v / unit - Math.round(v / unit)) < 1e-6)) unit /= 10;
  return unit / 2;
}
/**
 * The profit of a statement whose parent's row speaks of the common shareholders, or that prints one profit only. The statement has to prove it (plan 7a, i):
 * a. profit less the printed minorities gives the row of the common shareholders to the unit, nothing goes to preferred shares: that row (AEP, CF Industries);
 * b. no minorities anywhere, profit less the printed preferred dividends gives that row: the profit itself;
 * c. no minorities, no preferred shares, no other profit anywhere: the profit itself, if it is what the printed earnings per share stand for (ITW, Parker Hannifin).
 */
function undividedProfit(rows, valued, key, filedAt) {
  const all = profitRows(valued), l = words, unit = 2 * printedHalf(rows), near = (x, y) => Math.abs(x - y) <= unit + 1e-9 * Math.abs(x);
  if (new Set(all.map((r) => num(r, key))).size !== 1) return null;
  const total = num(all[0], key), toOthers = (r) => (OTHERS.test(r.concept) ? !/IncludingPortion|BeforeIncomeTaxes|EquityMethod|AttributableToParent/.test(r.concept) : name(r) !== 'ProfitLoss' && TO_OTHERS.test(l(r)) && !/\b(before|including)\b/i.test(l(r))), preferred = (r) => /preferred|preference/i.test(name(r) + ' ' + l(r));
  // A profit of the stockholders and the unit holders together, with the share of the unit holders still to come: a sum on the way, not the row of the shareholders.
  const last = valued.findIndex((r) => /ComprehensiveIncome/.test(name(r)) || PER_SHARE.test(name(r))), onTheWay = (r, i) => /(stock|share)-?\s?holders/i.test(l(r)) && /\bunit-?\s?holders|\bunits\b|partnership/i.test(l(r)) && valued.slice(i + 1, last > i ? last : undefined).some((x) => toOthers(x) && num(x, key) !== 0);
  // The profit can stand once more further down, above the comprehensive income (Realty Income): the last one before the parent's row counts.
  const at = valued.findIndex((r, i) => i > valued.indexOf(all[0]) && !toOthers(r) && !onTheWay(r, i) && !PER_SHARE.test(name(r)) && (name(r) === 'NetIncomeLossAvailableToCommonStockholdersBasic' || !r.concept.startsWith(GAAP)) && /^(total )?(consolidated )?(net )?\(?(income|loss|earnings|profit)\b.*\b(attribut(able|ed)|available|applicable) (to|for)\b/i.test(l(r)) && !/participating|per (share|unit)|before|prior to|^comprehensive|diluted/i.test(l(r)));
  const parent = at < 0 ? null : valued[at], from = Math.max(...all.map((r) => valued.indexOf(r)).filter((i) => i < at)), between = (parent ? valued.slice(from + 1, at) : []).filter((r, i) => num(r, key) !== 0 && !onTheWay(r, from + 1 + i) && !(name(r) === 'NetIncomeLossAvailableToCommonStockholdersDiluted' && num(r, key) === num(parent, key)));
  const rest = (list) => list.reduce((x, r) => x + Math.abs(num(r, key)), 0), signed = (list) => list.reduce((x, r) => x + num(r, key), 0);
  // A printed total of the minorities stands for its parts (Kilroy).
  const others = between.length > 2 && near(signed(between.slice(0, -1)), num(between[between.length - 1], key)) ? between.slice(-1) : between;
  const gives = (list) => near(total - signed(list), num(parent, key)) || near(total + signed(list), num(parent, key));
  const moved = (r) => /adjustment|accretion|redemption|dividend|distribution/i.test(name(r) + ' ' + l(r));
  // With nothing in between, the row of the shareholders only repeats the profit: then no minorities may stand elsewhere on the page or in the filing.
  if (parent && !between.length && (filedAt('NetIncomeLossAttributableToNoncontrollingInterest') || valued.some((r) => toOthers(r) && num(r, key) !== 0))) return null;
  if (parent && between.every((r) => toOthers(r) && !moved(r) && !joint(r)) && gives(others) && !valued.some((r, i) => i > valued.indexOf(all[0]) && preferred(r) && !toOthers(r) && num(r, key) !== 0)) return { ...takes(parent), proof: 'profit-less-minorities' };
  const shared = parent && between.length ? sharedProfit(between, all[0], parent, key, printedHalf(rows), toOthers, preferred, filedAt) : null;
  if (shared) return shared;
  if (name(all[0]) !== 'ProfitLoss' || rows.some(toOthers) || filedAt('NetIncomeLossAttributableToNoncontrollingInterest')) return null;
  const plain = /^(total |consolidated )*net (income|loss|earnings|\(loss\)|\(earnings\))( ?\/? ?\(?(loss|income|earnings)\)?)?( and comprehensive (income|loss)( \((loss|income)\))?)?$/i.test(l(all[0]));
  if (!plain) return null;
  if (parent) return between.length && rest(between) && between.every((r) => preferred(r) && !/subsidiar|requirement/i.test(l(r))) && gives(between) ? { ...takes(all[0]), proof: 'profit-less-preferred-dividends' } : null;
  if (rows.some((r) => !PER_SHARE.test(name(r)) && !/Abstract$/.test(name(r)) && (preferred(r) || /participating|attributable to/i.test(l(r)))) || valued.some((r) => /AvailableToCommon/.test(name(r)) && num(r, key) !== total)) return null;
  const of = (re) => valued.find((r) => re.test(name(r)) && num(r, key)), eps = of(/^EarningsPerShareBasic(AndDiluted)?$/), shares = of(/^WeightedAverageNumberOf(SharesOutstandingBasic|SharesIssuedBasic|ShareOutstandingBasicAndDiluted)$/);
  // Without a total the earnings per share of the parts that go on and of those that do not are added (Advanced Energy).
  const parts = eps ? [eps] : [of(/^IncomeLossFromContinuingOperationsPerBasic(AndDiluted)?Share$/), of(/^IncomeLossFromDiscontinuedOperationsNetOfTaxPerBasic(AndDiluted)?Share$/)].filter(Boolean);
  const count = shares ? num(shares, key) : filedAt('#sharesWeightedAverageNumberOfSharesOutstandingBasic'), sum = signed(parts);
  if (!sum || !count || (!eps && !/Continuing/.test(name(parts[0])))) return null;
  // Kept pages hold earnings per share and shares in the scale of the page or without it: a wrong scale is a power of a thousand, never the share of a minority.
  const money = valued.filter((r) => !PER_SHARE.test(name(r)) && !/Shares/.test(name(r))), inSteps = (r, step) => Math.round(num(r, key)) % step === 0, page = money.every((r) => inSteps(r, 1e4)) ? 1e6 : money.every((r) => inSteps(r, 1e3)) ? 1e3 : 1;
  // Printed to the cent, an amount in the scale of the page is a multiple of a hundredth of it; 14.62 on a page in thousands is not.
  const value = Math.abs(sum), cent = page / 100, printed = value / (value >= cent && Math.abs(value / cent - Math.round(value / cent)) < 1e-6 ? page : 1), exact = Math.abs(total / count), like = exact * 1000 ** Math.round(Math.log10(printed / exact) / 3);
  // The printed figure is itself rounded by up to half a cent, and the number of shares by half its last digit (Ashland: 46 million; 46.9 million counts in tenths of a million, not in single shares). With both, what could go to
  // others unseen stays within 2.5 percent of the profit. `room` is that amount of money: a difference of two periods has the rooms of both.
  const half = 0.0051 * parts.length, gap = Math.abs(like - printed), digit = count % page === 0 ? page : !Number.isInteger(count) ? 0.1 : count >= 1e6 && count % 1e5 === 0 ? 1e5 : 1, room = (gap + half) / printed + digit / 2 / count;
  return Math.sign(sum) === Math.sign(total) && gap <= half && room <= MOST_UNSEEN ? { ...takes(all[0]), proof: 'earnings-per-share', room: room * Math.abs(total) } : null;
}

/** Words of a dividend on the firm's own preferred shares. Any other word (units, the name of a subsidiary) can mean that others get it. */
const OWN_PREFERRED = /^((preferred|preference|stock|shares?|dividends?|deemed|declared|accrued|cumulative|convertible|perpetual|mandatory|mandatorily|series|[a-z]|redemptions?|repurchases?|premiums?|costs?|excise|tax(es)?|issuance|on|of|to|and|the|less|for|holders?|shareholders|stockholders)( |$))+$/;
/** What changes the price of preferred shares when they are bought back or issued: it can raise the profit of the common shareholders. A page that can be read so proves nothing. */
const NO_DIVIDEND = /redemption|repurchase|premium|issuance|cost|excise|tax/;
/**
 * A profit that both minorities and the firm's own preferred shares, or the preferred shares of a subsidiary, stand below: every row between it and the row of
 * the common shareholders is named, and together they give that row. Statements print such rows with the sign they are added with or as amounts to take off, some
 * both ways at once (WEC Energy); so each row is tried both ways, but what goes to the preferred shares always lowers the profit, and only one share of others may lead to the row of the common shareholders within what
 * rounding can hide. The parent's profit is the profit less that share (Occidental, Sempra); without preferred shares of its own it is the row of the common
 * shareholders itself (Entergy, TXNM).
 */
function sharedProfit(between, total, parent, key, half, toOthers, preferred, filedAt) {
  const l = (r) => words(r).replace(/[^a-z ]+/gi, ' ').replace(/ +/g, ' ').trim().toLowerCase(), subs = (r) => preferred(r) && /subsidiar/i.test(l(r)), others = between.filter((r) => (toOthers(r) || subs(r)) && !joint(r) && !/adjustment|accretion|redemption/i.test((subs(r) ? '' : name(r)) + ' ' + l(r))), own = between.filter((r) => !others.includes(r) && !toOthers(r) && preferred(r) && OWN_PREFERRED.test(l(r)));
  if (!others.some(toOthers) || others.length + own.length !== between.length || between.length > 10 || !between.some(preferred) || /\bafter\b/i.test(l(parent))) return null;
  // A loss printed without a minus: the whole column counts losses, so a dividend raises them (Ivanhoe Electric prints its loss so).
  const v = (r) => num(r, key), profit = v(total), of = filedAt(name(total)), turned = of ? Math.sign(of) !== Math.sign(profit) : lossFirst(total) || (lossAlone(total) && profit > 0);
  const room = (between.length + 2) * half + 1e-9 * Math.abs(profit), near = (x, y) => Math.abs(x - y) <= room, lowers = (by, r) => by.get(r) > 0 === turned, fits = [];
  for (let m = 0; m < 2 ** between.length; m++) {
    const by = new Map(between.map((r, i) => [r, (m >> i) & 1 ? -v(r) : v(r)]));
    if (near([...by.values()].reduce((a, x) => a + x, profit), v(parent)) && between.every((r) => toOthers(r) || NO_DIVIDEND.test(l(r)) || lowers(by, r))) fits.push(by);
  }
  const less = (by, list) => list.reduce((a, r) => a + by.get(r), profit), same = (list) => new Set(fits.map((by) => Math.round(less(by, list)))).size === 1;
  if (!fits.length || fits.some((by) => between.some((r) => !toOthers(r) && !lowers(by, r)))) return null;
  // Whether the preferred dividends of a subsidiary are part of the share of others, only the filed amount says: Sempra files its profit before them.
  const ni = filedAt('NetIncomeLoss'), filed = ni !== null && turned ? -ni : ni, apart = others.filter((r) => !subs(r) || toOthers(r)), off = (x) => Math.abs(x - filed);
  const give = (list) => (same(list) ? { ...takes(total, ...list.map((r) => ({ concept: 'share-of-others', label: words(r), values: { [key]: fits[0].get(r) }, asSummed: true }))), proof: 'profit-less-the-share-of-others' } : null);
  const whole = own.length ? less(fits[0], others) : v(parent);
  if (apart.length < others.length && filed !== null) {
    const before = less(fits[0], apart);
    if (off(before) < off(whole)) return near(before, filed) ? give(apart) : null;
    if (off(before) === off(whole) || !near(whole, filed)) return null;
  } else if (apart.length < others.length && own.length) return null;
  if (!own.length) return { ...takes(parent), proof: 'profit-less-minorities' };
  // Another amount filed as the parent's profit speaks against it, unless that is the printed profit before minorities (NextDecade).
  return filed === null || near(whole, filed) || near(profit, filed) ? give(others) : null;
}

/** Largest share of a profit that could belong to minorities the page does not name. */
const MOST_UNSEEN = 0.025;
const MINORITIES = 'NetIncomeLossAttributableToNoncontrollingInterest', SHARES_OF_OTHERS = [MINORITIES, 'NetIncomeLossAttributableToRedeemableNoncontrollingInterest', 'NetIncomeLossAttributableToNonredeemableNoncontrollingInterest'], NOT_ALL_HOLDERS = /common|ordinary|preferred|unit-?\s?holders|participating|prior to|per (share|unit)/i;
/** Printed unit of a column whose statement does not say it (SEC's data sets), read off its amounts; amounts per share do not count. */
const unitOf = (valued, key) => [1e6, 1e5, 1e3].find((u) => valued.some((r) => Math.abs(num(r, key)) >= u) && valued.every((r) => Math.abs(num(r, key)) < 1e4 || Math.abs(num(r, key) / u - Math.round(num(r, key) / u)) < 1e-6)) || 0;
/** Profit of the parent's shareholders, by the rules of judgeStatement for one column. */
function netIncomeRow(rows, key, filedAt) {
  const valued = rows.filter((r) => num(r, key) !== null), l = words, page = { unit: 1, rows: valued.map((r) => ({ concept: r.concept, label: l(r), values: [num(r, key)], member: false })) };
  const own = valued.find((r) => name(r) === 'NetIncomeLoss');
  const v = judgeStatement({ income: [page], cash: [] }, (c) => valued.filter((r) => name(r) === c).map((r) => num(r, key))).netIncome;
  // Symbotic 2022: the loss of the owners before the listing is not that of the shareholders.
  if (own && /\bprior to\b/i.test(l(own))) return lacks('profit-of-the-owners-before', own);
  if (own) return v.ok ? takes(own) : lacks(v.reason, own);
  // The parent's profit under another concept: the printed row that carries the amount this filing files as the parent's profit.
  const ni = filedAt('NetIncomeLoss'), agrees = (r) => ni === null || Math.abs(ni - num(r, key)) <= 2 * printedHalf(rows) + 1e-9 * Math.abs(ni);
  // Another amount filed as the parent's profit speaks against a proof, unless that is the printed profit before minorities (LKQ files it so).
  const proven = () => { const total = profitRows(valued)[0], w = total && undividedProfit(rows, valued, key, filedAt); return w && (w.rows.length > 1 || agrees(w.rows[0]) || agrees(total)) ? w : null; }; // a sum of rows was held against the filed amount already
  if (ni !== null) {
    const w = judgeStatement({ income: [page], cash: [] }, (c) => (c === 'NetIncomeLoss' ? [ni] : [])).netIncome, hit = w.label && valued.find((r) => l(r) === w.label && Math.abs(num(r, key) - ni) <= rows.tol + 1e-9 * Math.abs(ni));
    if (hit) return w.ok ? { ...takes(hit), proof: 'filed-as-the-parents-profit' } : proven() || lacks(w.reason, hit);
  }
  const minority = valued.filter((r) => name(r) === MINORITIES || (/non-?controlling|minorit/i.test(l(r)) && !/before|including|comprehensive/i.test(l(r)))), all = valued.find((r) => name(r) === 'ProfitLoss');
  const plain = valued.filter((r) => !r.concept.startsWith(GAAP) && /^net (income|loss|earnings|\(loss\) income|income \(loss\)|loss \(income\)|\(loss\) earnings|earnings \(loss\)|\(loss\))( attributable to (?!non)[^,]*)?$/i.test(l(r)) && !/common|preferred|minorit|controlling|restricted|unvested|participating|prior to/i.test(l(r)));
  if (plain.length === 1 && (!minority.length || /attributable/i.test(l(plain[0])))) return takes(plain[0]);
  // Cummins, Caterpillar: the parent's profit is filed under the concept of the common shareholders. It counts where the statement itself proves it:
  // the profit before minorities less the minorities gives this row, and nothing goes to preferred shares or into a redemption value in between.
  const parents = all && minority.length && valued.slice(valued.indexOf(all) + 1).find((r) => name(r) === 'NetIncomeLossAvailableToCommonStockholdersBasic' && !NOT_ALL_HOLDERS.test(l(r)));
  // Ball leaves the cell of the minorities blank in a quarter without any: then the row named after the shareholders repeats the profit.
  const blank = all && !minority.length && rows.some((r) => name(r) === MINORITIES) && valued.slice(valued.indexOf(all) + 1).find((r) => name(r) === 'NetIncomeLossAvailableToCommonStockholdersBasic' && /attributable/i.test(l(r)) && !NOT_ALL_HOLDERS.test(l(r)) && num(r, key) === num(all, key));
  // Thermo Fisher, third quarter 2024: 1,629, others 0 by rounding, the parent 1,630. Where the parent's row beside it prints another amount, that row is asked first.
  const none = all && minority.length && minority.every((r) => num(r, key) === 0);
  if (none && !(parents && num(parents, key) !== num(all, key))) return takes(all);
  if (blank && !valued.some((r) => /preferred|preference/i.test(l(r)) && num(r, key) !== 0)) return { ...takes(blank), proof: 'profit-less-minorities' };
  if (parents) {
    const twin = (r) => name(r) === 'NetIncomeLossAvailableToCommonStockholdersDiluted' && l(r) === l(parents) && num(r, key) === num(parents, key);
    const between = valued.slice(valued.indexOf(all) + 1, valued.indexOf(parents)).filter((r) => !twin(r)), others = between.filter((r) => minority.includes(r) && !/adjustment|accretion|redemption value|dividend|preferred/i.test(name(r) + ' ' + l(r)));
    const step = add(others, key), near = (x) => Math.abs(x - num(parents, key)) <= Math.max(2 * printedHalf(rows), unitOf(valued, key)) + 1e-9 * Math.abs(x);
    const alone = between.every((r) => others.includes(r) || num(r, key) === 0) && !valued.some((r) => /preferred|preference/i.test(l(r)) && num(r, key) !== 0);
    if (others.length && alone && (near(num(all, key) - step) || near(num(all, key) + step))) return { ...takes(parents), proof: 'profit-less-minorities' };
  }
  if (none) return takes(all);
  const whole = !parents && proven();
  if (whole) return whole;
  if (all) return lacks('only-profit-before-minorities-on-statement', all);
  const common = valued.find((r) => name(r) === 'NetIncomeLossAvailableToCommonStockholdersBasic');
  const step = 2 * printedHalf(rows), filedSo = (c) => { const f = filedAt(c); return f === null || Math.abs(f - num(common, key)) <= step + 1e-9 * Math.abs(f); };
  // The one profit of the statement, printed as "Net income" and no more, with nothing for minorities, other owners or preferred shares anywhere and no other
  // profit filed (Booking, Monster).
  if (common && valued.every((r) => name(r) !== name(common) || (PLAIN_PROFIT.test(l(r)) && num(r, key) === num(common, key))) && !valued.some((r) => num(r, key) !== 0 && /preferred|preference|minorit|non-?controlling|redeemable|participating/i.test(l(r) + ' ' + name(r).replace(/BeforeIncomeTaxes.*/, ''))) && !valued.some((r) => ![0, num(common, key)].includes(num(r, key)) && !PER_SHARE.test(name(r)) && /\b(attribut|allocat)\w* to\b|\b(owners|members|predecessor)\b|unit-?\s?holders/i.test(l(r)) && !/comprehensive/i.test(name(r) + ' ' + l(r)))
    && !SHARES_OF_OTHERS.some((c) => filedAt(c)) && filedSo('NetIncomeLoss') && filedSo('ProfitLoss')) return { ...takes(common), proof: 'only-profit-on-the-statement' };
  return common ? lacks('only-profit-after-preferred-dividends-on-statement', common) : lacks('not-on-statement');
}

/** Equity of the shareholders; total equity counts where the balance sheet lists no minorities and the filing files the same amount for the shareholders. */
function equityRow(rows, key, filedAt) {
  const hit = oneRow(rows, key, ONE_ROW.equity), all = 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', total = rows.find((r) => name(r) === all && num(r, key) !== null);
  if (hit.rows || !total || hit.reason !== 'not-on-statement') return hit;
  if (rows.some((r) => r !== total && num(r, key) && /non-?controlling|minorit/i.test(words(r))) || filedAt('StockholdersEquity') !== filedAt(all) || filedAt(all) === null) return lacks('only-equity-with-minorities-on-statement', total);
  return takes(total);
}

/** What was added but not yet paid, taken off the additions beside it or put to them: either sign belongs to the same purchases (HighPeak). */
const UNPAID_ADDITIONS = /^changes? in working capital (associated with|related to) (.*\b(additions|capital expenditures)|additions to [^,]*propert(y|ies))$/i;
/** Such a row under the firm's own tag; the standard tags for payables count a rise as money kept, so their sign says the opposite. */
const unpaid = (r) => !r.concept.startsWith(GAAP) && UNPAID_ADDITIONS.test(words(r));
/**
 * Purchases that SEC's data sets give without the minus the page prints (DigitalOcean): rows filed as payments that stand above zero beside payments
 * below it. The section says so itself: it gives its printed total only when every one of them is taken off. That proves the sign and not what was bought,
 * so a row counts only under a name of its own, or once somebody has read the page (Biogen): data sets that lose the minus often lose the printed name too and give the words of the tag (EPR).
 * @returns {object[]} These rows, or none.
 */
function paymentsWithoutMinus(section, rows, key, read = () => null) {
  const valued = section.filter((r) => num(r, key) !== null), total = rows.slice(rows.indexOf(section.at(-1)) + 1).find((r) => /^NetCashProvidedByUsedInInvestingActivities/.test(name(r)) && num(r, key) !== null);
  const local = (r) => r.concept.replace(/^.*:/, ''), payments = valued.filter((r) => /^(Other)?Payments(To|For)(?!.*Proceeds)/.test(local(r))), without = payments.filter((r) => num(r, key) > 0), letters = (x) => x.replace(/[^a-z]/gi, '').toLowerCase();
  if (!total || !without.length || without.length === payments.length || without.some((r) => (!read(r) && letters(r.label.replace(/^us-gaap[_:]/i, '')) === letters(local(r))) || (rows.filedAt && rows.filedAt(name(r), key) < 0))) return [];
  const off = (x) => Math.abs(x - num(total, key)), room = (valued.length + 1) * rows.step + 1e-6;
  return off(add(valued, key)) > room && off(add(valued, key) - 2 * add(without, key)) <= room ? without : [];
}

/**
 * The printed parts of an operating cash flow that the statement divides into continuing and discontinued operations, when the page proves that nothing is
 * missing: with investing, financing, the currency effect and the discontinued operations they give the printed change in cash.
 * @returns {object[]|null} The rows that make up the operating cash flow of the whole firm. null also where the discontinued operations invested or sold: their
 *   purchases stand in that one net amount, and no free cash flow of the whole firm could be formed.
 */
function wholeInParts(rows, key, part) {
  const at = rows.indexOf(part), behind = rows.slice(at + 1).filter((r) => num(r, key) !== null), of = (is) => behind.filter(is), v = (r) => (r ? num(r, key) : 0), near = (a, b, n) => Math.abs(a - b) <= n * rows.step + 1e-6;
  const one = (list) => (list.length && list.every((r) => num(r, key) === num(list[0], key)) ? list[0] : null);
  const section = (kind) => one(of((r) => name(r) === 'NetCashProvidedByUsedIn' + kind + 'Activities')) || one(of((r) => name(r) === 'NetCashProvidedByUsedIn' + kind + 'ActivitiesContinuingOperations'));
  const given = (kind) => of((r) => name(r) === 'CashProvidedByUsedIn' + kind + 'ActivitiesDiscontinuedOperations'), sum = of((r) => name(r) === 'NetCashProvidedByUsedInDiscontinuedOperations');
  const [op, inv, fin] = ['Operating', 'Investing', 'Financing'].map(given), investing = section('Investing'), financing = section('Financing'), change = of((r) => /PeriodIncreaseDecrease/.test(name(r)) && !/before|excluding|continu|held[- ]for[- ]sale/i.test(words(r).replace(/,? including .*$/i, '')));
  if (!investing || !financing || !one(change) || [op, inv, fin, sum].some((l) => l.length > 1) || (sum.length && !op.length && v(sum[0]))) return null;
  // One amount for all three sections may carry the operating tag; only a label that names the operations tells (General Dynamics).
  const named = op.length ? words(op[0]).replace(/\bdiscontinued operating (segments?|units?)\b/i, '') : '';
  if (op.length && (/investing|financing/i.test(named) || !/\boperating\b|\boperations\s*[-\u2013\u2014,:]\s*discontinued operations/i.test(named))) return null;
  const parts = v(op[0]) + v(inv[0]) + v(fin[0]), effects = of((r) => /^EffectOfExchangeRate/.test(name(r)) && rows.indexOf(r) < rows.indexOf(change[0])), terms = [part, investing, financing, ...op, ...inv, ...fin, ...effects];
  if (v(inv[0]) || (sum.length && !near(v(sum[0]), parts, 4))) return null;
  // A row of discontinued operations that none of these names covers may hold anything.
  if (of((r) => /discontinued/i.test(words(r)) && num(r, key) !== 0 && rows.indexOf(r) < rows.indexOf(change[0]) && ![...terms, ...sum].includes(r)).length) return null;
  return near(terms.reduce((a, r) => a + v(r), 0), v(change[0]), terms.length + 1) ? [part, ...op.filter((r) => num(r, key) !== 0)] : null;
}

/** Operating cash flow of the whole firm; the row for continuing operations counts only where no other operations are printed, or together with theirs. */
function cashFlowRow(rows, key) {
  const valued = rows.filter((r) => num(r, key) !== null), of = (c) => valued.find((r) => name(r) === 'NetCashProvidedByUsedInOperatingActivities' + c), whole = of(''), part = of('ContinuingOperations');
  if (whole) return !/including discontinued/i.test(words(whole)) && (/before|excluding|discontinued/i.test(words(whole)) || (/continuing/i.test(words(whole)) && valued.some((r) => r !== whole && /discontinued/i.test(words(r)) && num(r, key) !== 0))) ? lacks('label-names-another-line', whole) : takes(whole);
  const parts = part && wholeInParts(rows, key, part);
  if (parts) return { ...takes(...parts), proof: 'cash-flow-adds-up' };
  if (part) return /continuing/i.test(words(part)) || valued.some((r) => /discontinued/i.test(words(r)) && num(r, key) !== 0) ? lacks('only-continuing-operations-on-statement', part) : takes(part);
  return lacks('not-on-statement');
}

const WHOLE = /^(Revenue|SalesRevenue|CostOf|CostsAndExpenses$|GrossProfit$|OperatingIncomeLoss$|IncomeLossFromContinuingOperations(?!Per)|NetIncomeLoss$|ProfitLoss$|NetCashProvidedByUsedIn(Operating|Investing|Financing)Activities)/;
/**
 * Whether the quarter column of a statement carries the year: a total stands under both lengths with one amount (L3Harris filed its year 2025 under
 * the dates of the last quarter). One such total can be chance (a year that earns as much as its last quarter), so revenue, costs or cash flows
 * that differ between the two columns speak for a true quarter, a zero in one of them too (a firm that has closed its business).
 */
function yearAsQuarter(rows, key) {
  if (!key.endsWith('|3')) return false;
  const year = key.replace(/\d+$/, '12'), both = rows.filter((r) => WHOLE.test(name(r)) && num(r, key) !== null && num(r, year) !== null), equal = (r) => num(r, key) === num(r, year);
  return both.some((r) => num(r, key) && equal(r)) && !both.some((r) => !equal(r) && /^(Revenue|SalesRevenue|CostOf|CostsAndExpenses$|NetCash)/.test(name(r)));
}

/**
 * Reader for the lines of one filing's printed statements.
 * @param {Array<{kind: string, rows: object[], tol?: number}>} statements Statements in printed order: income, comprehensive, cash, balance.
 * @param {object[]} [readings] Names that a person read as a line in this firm's filings ({ line, concept, label, accn }); with holds and the months from and until, what a row about an acquisition bought.
 * @param {function(string, string): (number|null)} [filed] Amount this filing files for a concept and column key.
 * @param {number} [sic] The filer's industry code; it tells banks, lenders and brokers.
 * @param {boolean} [ownNames] Read operating income under a name of the firm's own too (namedProfit). Only the store of the official statements asks for it; the files of the daily run stay as they are.
 * @returns {function(string, string): {rows: (object[]|null), reason: (string|null), label?: string, proof?: string, definition?: string, beside?: object[]}} Rows of a line for a column key such as "202609|3";
 *   definition names which of several printed readings of the line was taken, beside the amounts printed beside it.
 */
function printedLines(statements, readings = [], filed = () => null, sic = 0, ownNames = false) {
  const memo = new Map(), filled = (r) => Object.values(r.values).some((v) => v !== null);
  const of = (kind) => statements.filter((s) => s.kind === kind && s.rows.some(filled));
  const income = of('income').length ? of('income') : of('comprehensive'), cash = of('cash'), balance = of('balance');
  const read = (line, key) => {
    const list = DATE_LINES.includes(line) ? balance : CASH_LINES.includes(line) ? cash : income;
    if (!list.length) return lacks('statement-not-read');
    // The registrant's own statement stands before those of its subsidiaries.
    const has = (x) => x.rows.filter((r) => num(r, key) !== null).length > 2, marks = list === balance ? /^Assets$/ : list === income ? INCOME_MARKS : /./, s = list.find((x) => has(x) && x.rows.some((r) => marks.test(name(r)) && num(r, key) !== null)) || list.find(has);
    if (!s) return lacks('period-not-on-statement');
    const rows = Object.assign([...s.rows], { tol: s.tol ?? 0.01, step: stepOf(s), filedAt: filed, divided: s.divided, partsNotRead: s.partsNotRead, read: readings.filter((x) => x.holds) });
    if (yearAsQuarter(rows, key)) return lacks('year-printed-as-a-quarter');
    if (list === income && line !== 'netIncome' && !rows.some((r) => INCOME_MARKS.test(name(r)) && num(r, key) !== null)) return lacks('statement-not-read');
    // A shell registrant prints a balance sheet of zeros before that of the business (Accelevation).
    if (list === balance && !rows.some((r) => name(r) === 'Assets' && num(r, key) > 0)) return lacks('balance-sheet-without-assets');
    const reading = readings.find((x) => x.line === line && rows.some((r) => r.concept === x.concept && r.label === x.label && num(r, key) !== null));
    if (reading) return { ...takes(rows.find((r) => r.concept === reading.concept && r.label === reading.label)), proof: 'read-in-' + reading.accn };
    if (line === 'revenue') return revenueRow(rows, key, sic);
    if (line === 'costOfRevenue') return costRow(rows, key, ask('revenue', key));
    if (line === 'netIncome') return netIncomeRow(rows, key, (c) => filed(c, key));
    if (line === 'equity') return equityRow(rows, key, (c) => filed(c, key));
    if (line === 'operatingCashFlow') return cashFlowRow(rows, key);
    if (line === 'capex') return investmentRows(rows, key, sic).plant;
    if (line === 'investment') return investmentRows(rows, key, sic).all;
    if (line === 'propertyPurchases') return investmentRows(rows, key, sic).bought;
    if (line === 'certainPurchases') { const got = investmentRows(rows, key, sic); return got.certain && (got.undecided.length || !got.all.rows) ? { ...takes(...got.certain), net: got.net, hidden: got.hidden } : lacks('no-undecided-row'); }
    if (line === 'undecidedPurchases') return undecidedPayments(investmentRows(rows, key, sic), key);
    if (line === 'depreciationAmortization') return depreciationRows(rows, key);
    if (line === 'sellingGeneralAdministrative') return sellingRows(rows, key);
    if (line === 'repurchases') return repurchaseRows(rows, key);
    if (line === 'dividendsPaid') return dividendRows(rows, key);
    if (line === 'shareBasedCompensation') { const section = sectionOf(rows, 'operating'); return section ? oneRow(section, key, ONE_ROW[line]) : lacks('cash-flow-statement-not-divided'); }
    if (line === 'receivables') {
      const hit = oneRow(rows, key, ONE_ROW.receivables), at = hit.rows ? rows.indexOf(hit.rows[0]) : -1, beside = at < 0 ? null : [rows[at - 1], rows[at + 1]].find((r) => r && num(r, key) && /^[^(]*(affiliate|related part)/i.test(words(r)) && (/receivable/i.test(words(r)) || /Receivable/.test(name(r))));
      return beside && /trade$|third part/i.test(words(hit.rows[0])) ? lacks('receivables-printed-in-parts', beside) : hit;
    }
    if (line === 'shortTermInvestments') {
      // Marketable securities filed or printed among the noncurrent assets are no short-term investments (Fair Isaac, Royal Gold, Eversource).
      const hit = oneRow(rows, key, ONE_ROW[line]), at = (c) => rows.findIndex((r) => c.test(name(r)) && num(r, key) !== null), current = at(/^AssetsCurrent$/) > at(/^(Cash|CashAndCashEquivalentsAtCarryingValue)$/) ? at(/^AssetsCurrent$/) : -1, late = hit.rows?.find((r) => /(?<!CurrentAnd)Noncurrent$/.test(name(r)) || (current >= 0 && rows.indexOf(r) > current && !/Current$|^ShortTerm/.test(name(r)) && !/\bcurrent|short-?\s?term/i.test(words(r))));
      if (late || current < 0) return late ? lacks('printed-among-noncurrent-assets', late) : hit;
      // Two rows of the current assets are one line (Stryker, ACM Research) where the printed total of the current assets proves that each counts once. Otherwise the line stays empty.
      const { concepts, is, not, own } = ONE_ROW[line], all = rows.slice(0, current).filter((r) => num(r, key) && (concepts.includes(name(r)) || (MORE_SHORT_TERM.test(name(r)) && /short-?\s?term|securit|investment|time deposit/i.test(words(r))) || own.test(words(r)) || /^short-?\s?term (time |bank |fixed )?deposits/i.test(words(r))) && is.test(words(r)) && !not.test(words(r)));
      if (all.length < 2) return hit;
      const counted = countedOnce(rows, key, current, all);
      return counted ? takes(...counted) : lacks('several-rows-of-this-name', all.find(isTotal) || all[1]);
    }
    if (ONE_ROW[line]) {
      const hit = oneRow(rows, key, ONE_ROW[line]), from = { grossProfit: 'revenue', operatingIncome: 'grossProfit' }[line];
      return (!hit.rows && from && /^(label-names-another-line|not-on-statement)$/.test(hit.reason) && byArithmetic(rows, key, line, ask(from, key))) || (ownNames && line === 'operatingIncome' && namedProfit(rows, key, hit, ask)) || hit;
    }
    rows.paper = cash.some((x) => x.rows.some((r) => PAPER.test(words(r)) && !/purchase|invest|securit/i.test(words(r)) && Object.values(r.values).some(Boolean)));
    const debt = debtRows(rows, key), found = (rs) => (rs.length ? takes(...rs) : lacks('not-on-statement'));
    if (!debt) return lacks(rows.some((r) => DEBT.test(words(r)) && partsIn(r, key)) ? 'printed-only-for-parts-of-the-firm' : 'balance-sheet-not-divided');
    if (line === 'totalDebt') {
      // The long and the due part of one balance sheet, both printed, a printed nothing too. A part that is not printed is not known to be nothing (Northrop Grumman names 534 million only in its notes).
      if (!debt.split) return undividedDebt(rows, key, debt);
      const long = ask('longTermDebtNoncurrent', key), now = ask('debtCurrent', key), missing = [long, now].map((x) => !x.rows && x.reason === 'not-on-statement');
      const other = [long, now].find((x, i) => !x.rows && !missing[i]);
      if (other) return other;
      const from = rows.findIndex((r) => name(r) === 'Assets'), used = [...(long.rows || []), ...(now.rows || [])];
      const beside = rows.find((r, i) => i > from && num(r, key) && !used.includes(r) && OTHER_FINANCING.test(words(r) + ' ' + r.concept.replace(/([a-z])([A-Z])/g, '$1 $2')));
      if (beside) return lacks('other-financing-on-statement', beside);
      if (missing[0] || missing[1]) return lacks(missing[0] && missing[1] ? 'no-debt-on-statement' : missing[0] ? 'only-current-debt-on-statement' : 'only-long-term-debt-on-statement', used[0]);
      return takes(...used);
    }
    if (debt.blocked[line]) return debt.blocked[line];
    // Whether finance leases belong to the debt is an open rule question; the filed amount without them is not on the statement.
    const chosen = debt.split ? { longTermDebtNoncurrent: debt.later, longTermDebtCurrent: debt.maturities, shortTermBorrowings: debt.short, debtCurrent: debt.now }[line] || [...debt.maturities, ...debt.later] : debt.all;
    const lease = chosen.find((r) => num(r, key) !== 0 && /leas(e|ing)/i.test(words(r).replace(/\b(excluding|exclusive of|other than) .*$/i, '')));
    if (lease) return lacks('debt-together-with-leases', lease);
    if (debt.mixed && /longTermDebtTotal|longTermDebtCurrent|shortTermBorrowings/.test(line)) return lacks('short-term-and-long-term-debt-in-one-row', debt.mixed);
    if (line === 'longTermDebtTotal' && !debt.split) { const other = debt.all.find((r) => num(r, key) !== 0 && /^other borrow|^(total )?(borrowings|indebtedness)$|warehouse|repurchase|home loan/i.test(words(r))); if (other) return lacks('long-term-debt-not-named-apart', other); }
    // A utility that prints capital first: the due part alone, the long-term debt only within the capitalization (Chesapeake Utilities).
    if (line === 'longTermDebtTotal' && debt.turned && !debt.later.length && debt.maturities.some((r) => num(r, key))) return lacks('only-the-due-part-on-statement', debt.maturities[0]);
    if (line === 'longTermDebtTotal') return found(debt.split ? [...debt.maturities, ...debt.later] : debt.all);
    if (!debt.split) return lacks(debt.any || debt.all.length ? 'balance-sheet-without-a-current-part' : 'not-on-statement');
    return found({ longTermDebtNoncurrent: debt.later, longTermDebtCurrent: debt.maturities, shortTermBorrowings: debt.short, debtCurrent: debt.now }[line]);
  };
  function ask(line, key) { const k = line + '#' + key; if (!memo.has(k)) memo.set(k, read(line, key)); return memo.get(k); }
  return ask;
}

const PAID = new Set(['capex', 'investment', 'propertyPurchases', 'certainPurchases', 'undecidedPurchases', 'repurchases', 'dividendsPaid']);
const EXPENSE = new Set(['costOfRevenue', 'researchDevelopment', 'sellingGeneralAdministrative']);
const SIGNED = new Set(['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'operatingCashFlow']);
/** A name that says loss (or cash used) alone; such a row may print a loss without a minus. */
/** "Loss (income)": the bracket marks the profit, so a profit prints with a minus and a loss without. */
const lossFirst = (r) => /\bloss(es)?\W*\(\s*(income|earnings|profit)|\(\s*(income|earnings|profit)\s*\)\W*loss/i.test(r.label);
const lossAlone = (r) => /\bloss(es)?\b/i.test(words(r)) && !/income|earning|profit|gain|margin/i.test(words(r)), usedAlone = (r) => /\bused\b/i.test(words(r)) && !/\b(provided|from|generated)\b/i.test(words(r));
/**
 * The sign of the operating cash flow, proven by the page: the three totals, the currency effect and the rows of discontinued operations behind them give
 * the printed change in cash (rule 9). Every row whose name speaks only of cash used or of a decrease is tried with both signs.
 * @returns {{sign: number, sum: object[]}|null} null when no combination fits, or more than one.
 */
function cashFlowSign(statement, key, row) {
  const { rows } = statement, valued = rows.filter((r) => num(r, key) !== null);
  const total = (kind) => {
    const by = (is) => valued.filter(is), exact = by((r) => name(r) === 'NetCashProvidedByUsedIn' + kind + 'Activities');
    const hits = exact.length ? exact : by((r) => name(r) === 'NetCashProvidedByUsedIn' + kind + 'ActivitiesContinuingOperations' || (!r.concept.startsWith(GAAP) && new RegExp('net cash.*' + kind + ' activities$', 'i').test(words(r))));
    return hits.length && hits.every((r) => num(r, key) === num(hits[0], key)) ? hits[0] : null;
  };
  const totals = [row, total('Investing'), total('Financing')];
  if (totals.includes(null)) return null;
  const last = Math.max(...totals.map((r) => rows.indexOf(r))), changes = valued.filter((r) => rows.indexOf(r) > last && (/PeriodIncreaseDecrease/.test(name(r)) || /^(net )?\(?(increase|decrease|change)\b.*\bcash\b/i.test(words(r))) && !/before|excluding|discontinued|held for sale/i.test(words(r)));
  if (!changes.length || changes.some((r) => num(r, key) !== num(changes[0], key))) return null;
  const terms = [...totals, ...valued.filter((r) => rows.indexOf(r) > last && rows.indexOf(r) < rows.indexOf(changes[0]) && /exchange|currency|translation|discontinued|held[- ]for[- ]sale/i.test(words(r)))], all = [...terms, changes[0]];
  const open = all.filter((r) => num(r, key) !== 0 && (r === row || usedAlone(r) || (/\bdecrease\b/i.test(words(r)) && !/\b(increase|change)\b/i.test(words(r))))), fits = [];
  for (let n = 0; n < 2 ** open.length; n++) {
    const value = (r) => (open.includes(r) && (n >> open.indexOf(r)) & 1 ? -num(r, key) : num(r, key));
    if (Math.abs(terms.reduce((a, r) => a + value(r), 0) - value(changes[0])) <= (all.length) * stepOf(statement) + 1e-6) fits.push(all.map((r) => ({ label: r.label, value: value(r) })));
  }
  return fits.length === 1 ? { sign: Math.sign(fits[0][0].value), sum: fits[0] } : null;
}

/**
 * The column key of a period; lengths count in quarters, as SEC's data sets round them.
 * @param {{start?: string, end: string}} f Period, or a day without start.
 * @returns {string} Key such as "202609|3"; a day ends with "|0".
 */
const keyOf = (f) => columnKey(f.end, f.start ? Math.max(3, 3 * Math.round(periodDays(f) / 91.3)) : 0);

/**
 * Every official line of one filing as rows in the shape of companyfacts, read from its printed statements. The amount is the filed one
 * where the concept is filed, and must be the printed one; a row under the firm's own concept gives its printed amount.
 * @param {{accn: string, form: string, filed: string}} doc The filing. @param {object[]} statements Its printed statements.
 * @param {Map<string, object[]>} filed Concept -> facts of this filing in the statement currency; '#shares' in front of a concept for share counts.
 * @param {object[]} [readings] See printedLines; a reading holds only for the filing it was read in. @param {string} [currency] The statement currency; a row printed in another one proves nothing.
 * @param {number} [sic] The filer's industry code. @param {boolean} [ownNames] See printedLines.
 * @returns {{facts: Object<string, object[]>, why: function(string, string): object, tolOf: function(object): number}} facts: line -> rows { start, end, val, accn, form, filed, concept, label, rows, tol }; why: the reader's answer for a line and column key; tolOf: half the printed unit of a row's statement.
 */
function lineFacts(doc, statements, filed, readings, currency = 'USD', sic = 0, ownNames = false) {
  const spans = new Map(), facts = {};
  const all = [...filed].flatMap(([, rows]) => rows);
  for (const f of all) { const k = keyOf(f), id = (f.start || '') + '|' + f.end, m = spans.get(k) || spans.set(k, new Map()).get(k); m.set(id, (m.get(id) || 0) + 1); }
  const at = (concept, id) => { const hits = (filed.get(concept) || []).filter((f) => (f.start || '') + '|' + f.end === id); return hits.length && hits.every((f) => f.val === hits[0].val) ? hits[0].val : hits.length ? NaN : null; };
  const main = (key) => [...(spans.get(key) || [])].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
  const read = printedLines(statements, (readings || []).filter((x) => x.accn === doc.accn || x.holds), (concept, key) => { const id = main(key), v = id ? at(concept, id) : null; return Number.isFinite(v) ? v : null; }, sic, ownNames);
  // Whether this statement prints payments with a minus.
  let minus = 0;
  for (const s of statements) if (s.kind === 'cash') for (const r of s.rows) if (/^us-gaap:(Payments|Repayments)/.test(r.concept)) for (const v of Object.values(r.values)) minus -= Math.sign(v || 0);
  // A payment as a positive amount. The filed sign decides: data sets lose the printed one of single rows (Mosaic, IES Holdings). Only a firm that
  // files its payments as negative amounts, just as it prints them, is turned (Sonic Automotive's annual reports).
  const paid = (r, p, f) => {
    if (f === null) return minus >= 0 || r.from ? -p : p; // a row that lost its minus was turned already
    if (/^Proceeds/.test(name(r))) return -f;
    return f < 0 && p < 0 && minus > 0 ? -f : f;
  };
  // How a row named after a loss (or cash used) alone prints it: 'plain' (20) or 'minus' (-20), by its columns whose filed amount is one; 'both' when they differ.
  const lossStyle = (r) => {
    const seen = new Set();
    for (const key of spans.keys()) { const p = num(r, key), f = name(r) ? at(name(r), main(key)) : null; if (p && f < 0) seen.add(p > 0 ? 'plain' : 'minus'); }
    return seen.size > 1 ? 'both' : [...seen][0] || null;
  };
  // Profit or loss: the printed and the filed sign must say the same. NaN when they do not, so a printed loss never becomes a profit.
  const signed = (r, p, f) => {
    if (!p || f === 0) return f ?? p;
    if (lossFirst(r)) return f === null || Math.sign(f) === -Math.sign(p) ? f ?? -p : NaN;
    if (!lossAlone(r) && !usedAlone(r)) return f === null || Math.sign(f) === Math.sign(p) ? f ?? p : NaN;
    if (f === null) return p < 0 ? p : NaN;
    const style = lossStyle(r), as = p > 0 ? 'plain' : 'minus';
    // The name and the filed loss agree: only another way of printing beside it ('both') speaks against them. A profit needs that other way as proof.
    if (f < 0) return style !== 'both' ? f : NaN;
    return style && style !== 'both' && style !== as ? f : NaN;
  };
  const why = new Map(), tolOf = (row) => statements.find((s) => s.rows.includes(row.from || row))?.tol ?? 0.01;
  for (const key of spans.keys()) {
    const id = main(key), [start, end] = id.split('|');
    for (const line of start ? [...INCOME_LINES, ...CASH_LINES] : DATE_LINES) {
      let answer = read(line, key);
      if (!answer.rows) { why.set(line + '#' + key, answer); continue; }
      const tol = tolOf(answer.rows[0]), shares = line === 'dilutedShares';
      const other = shares ? null : answer.rows.find((r) => (r.unit || 'USD') !== currency);
      if (other) { why.set(line + '#' + key, lacks('printed-in-another-currency', other)); continue; }
      const amounts = answer.rows.map((r) => {
        const p = num(r, key), f = name(r) ? at((shares ? '#shares' : '') + name(r), id) : null;
        if (f !== null) {
          // A page prints share counts in a unit of their own, so there only the digits can be compared.
          const fits = shares ? p > 0 && f > 0 && Math.abs(Math.log10(f / p) - Math.round(Math.log10(f / p))) < 0.01 : Math.abs(Math.abs(f) - Math.abs(p)) <= tol + 1e-9 * Math.abs(f);
          if (!fits) return null;
        } else if (shares) return null;
        if (r.asSummed) return p;
        if (r.received !== undefined) return r.received; // added to the payment it was set off against
        if (PAID.has(line)) return paid(r, p, f);
        if (SIGNED.has(line)) return signed(r, p, f);
        return EXPENSE.has(line) ? f ?? Math.abs(p) : f ?? p;
      });
      // Beside a turned row or additions not yet paid the section has shown which way it prints a payment: a row without a filed amount goes the same way.
      if (PAID.has(line) && !amounts.includes(null) && answer.rows.some((r) => r.from || unpaid(r))) {
        const open = answer.rows.map((r) => !r.from && (!name(r) || at(name(r), id) === null)), lead = answer.rows.findIndex((_, i) => !open[i] && amounts[i] && num(answer.rows[i], key));
        // A payment printed with a plus above a section total below zero lost its minus: which way the other rows run is then not proven.
        const total = statements.find((s) => s.rows.includes(answer.rows[0].from || answer.rows[0]))?.rows.find((r) => /^NetCashProvidedByUsedInInvestingActivities/.test(name(r)) && num(r, key) !== null), lost = lead >= 0 && total && num(answer.rows[lead], key) > 0 && num(total, key) < 0;
        if (lead >= 0) answer.rows.forEach((r, i) => { if (open[i]) amounts[i] = lost ? NaN : Math.sign(amounts[lead]) * Math.sign(num(answer.rows[lead], key)) * num(r, key); });
      }
      // The parts of a loss printed without a minus are turned with it (Ivanhoe Electric).
      if (answer.rows[1]?.asSummed && Math.sign(amounts[0]) === -Math.sign(num(answer.rows[0], key))) for (let i = 1; i < amounts.length; i++) amounts[i] = -amounts[i];
      // Print and filing agree on the amount and both give it without a minus, under a name that only speaks of cash used: the page itself decides (rule 9).
      if (line === 'operatingCashFlow' && amounts.length === 1 && Number.isNaN(amounts[0]) && usedAlone(answer.rows[0])) {
        const r = answer.rows[0], f = at(name(r), id), proven = num(r, key) > 0 && f > 0 && cashFlowSign(statements.find((s) => s.rows.includes(r)), key, r);
        if (proven) { amounts[0] = proven.sign * f; answer = { ...answer, proof: 'cash-flow-adds-up', beside: proven.sum }; }
      }
      // A profit printed and filed without a minus under a name that only speaks of a loss: the rows above it prove that it is one (ACM Research).
      if (ownNames && line === 'operatingIncome' && amounts.length === 1 && Number.isNaN(amounts[0]) && lossAlone(answer.rows[0])) {
        const r = answer.rows[0], f = at(name(r), id), s = statements.find((x) => x.rows.includes(r)), rows = Object.assign([...s.rows], { step: stepOf(s) });
        const proven = num(r, key) > 0 && f > 0 && [read('grossProfit', key), read('revenue', key)].map((from) => byArithmetic(rows, key, line, from, ALL_COSTS)).find((x) => x?.rows[0] === r);
        if (proven) { amounts[0] = f; answer = proven; }
      }
      if (amounts.includes(null)) answer = lacks('printed-and-filed-figure-differ', answer.rows[amounts.indexOf(null)]);
      else if (amounts.some(Number.isNaN)) answer = lacks('printed-and-filed-sign-differ', answer.rows[amounts.findIndex(Number.isNaN)]);
      why.set(line + '#' + key, answer);
      if (!answer.rows) continue;
      const val = amounts.reduce((a, v) => a + v, 0);
      (facts[line] ||= []).push({ ...(start && { start }), end, val: Object.is(val, -0) ? 0 : val, accn: doc.accn, form: doc.form, filed: doc.filed, concept: answer.rows.map((r) => name(r) || r.concept).join(' + '), label: answer.rows.map((r) => r.label).join(' + '), rows: answer.rows.length, tol: tol * answer.rows.length + (answer.hidden || 0), ...(answer.net && { net: answer.net }), ...(answer.proof && { proof: answer.proof }), ...Object.fromEntries(['definition', 'room', 'implied', 'unsplit', 'beside', 'hedging', 'cut'].filter((k) => answer[k]).map((k) => [k, answer[k]])) });
    }
  }
  return { facts, why: (line, key) => why.get(line + '#' + key) || read(line, key), tolOf: (row) => pageHalf(statements.find((s) => s.rows.includes(row.from || row))) };
}

/**
 * What a filing prints for operations sold or given up in one period: their operating cash flow, or only their result when the cash is not named.
 * Revenue never holds them, the total cash flow does, so the two belong to different firms (Crown Castle 2025).
 * @param {object[]} statements Printed statements of one filing.
 * @param {string} key Column, as keyOf gives it.
 * @returns {number} Largest amount without its sign; 0 when nothing is printed.
 */
function discontinuedAmount(statements, key) {
  const rowsOf = (kind) => statements.filter((s) => s.kind === kind).flatMap((s) => s.rows).filter((r) => num(r, key) !== null && !/PerShare|PerBasic|PerDiluted/.test(r.concept)), largest = (rows) => Math.max(0, ...rows.map((r) => Math.abs(num(r, key))));
  // The words "discontinued operations" themselves are no operating cash flow: a balance (General Electric), the proceeds of the sale (SPX) or one row for all three sections does not speak of it.
  const cash = rowsOf('cash').filter((r) => /OperatingActivitiesDiscontinuedOperations/.test(r.concept) || (/discontinued/i.test(r.label) && /operating|operations/i.test(r.label.replace(/discontinued operations?/gi, '')) && /cash/i.test(r.label) && !/investing|financing|continuing|including/i.test(r.label)));
  if (cash.length) return largest(cash);
  return largest(rowsOf('income').filter((r) => /IncomeLossFromDiscontinuedOperations/.test(r.concept) || (/discontinued/i.test(r.label) && !/per share|basic|diluted|continuing|including|before/i.test(r.label))));
}

module.exports = { printedLines, lineFacts, keyOf, fromPage, pageHalf, investmentKind, discontinuedAmount, INCOME_LINES, CASH_LINES, DATE_LINES, MOST_UNSEEN };
