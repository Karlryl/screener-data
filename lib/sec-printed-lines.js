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
const words = (row) => row.label.replace(/[‘’]/g, "'").replace(/[‐-―−]/g, '-').replace(/\s*\((in|note|notes|see|unaudited)\b[^)]*\)/gi, '').replace(/,?\s*\[[^\]]*\]/g, '').trim();
const num = (row, key) => (Number.isFinite(row.values[key]) ? row.values[key] : null);
const lacks = (reason, row) => ({ rows: null, reason, ...(row && { label: row.label, row }) });
const takes = (...rows) => ({ rows, reason: null });
/** A row the statement prints only for parts of the firm (a segment, a subsidiary): it stands there, but no figure of the whole firm does. */
const onlyParts = (r) => !/(Abstract|LineItems|Table|Axis|Domain|RollForward)$/.test(r.concept) && Object.values(r.values).every((v) => v === null);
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
  return { kind, rows, tol: page.unit / 2 };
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
const isTotal = (r) => /\btotal\b/i.test(words(r)) && !/\btotal (\w+ )?(contracts?|products?|services?|rental|leases?|other|premium|interest|affiliates?|related|non-?interest|subscription|license)\b/i.test(words(r));

/** Total revenue of an income statement for one column: the printed total, never one of its parts. */
function revenueRow(rows, key) {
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
  if (NET_OF_INTEREST.test(words(pick)) || name(pick) === 'RevenuesNetOfInterestExpense') { const gross = pool.find((r) => r !== pick && isTotal(r) && v(r) !== v(pick)); if (gross) return lacks('two-revenue-totals-on-the-statement', gross); }
  // The same statement can print sales with and without excise tax or interest expense; which one counts is not decided, so neither is taken.
  const at = (r) => valued.indexOf(r), differ = (r) => Math.abs(v(r) - v(pick)) > 2 * rows.tol;
  const net = pool.find((r) => at(r) > at(pick) && differ(r) && (NET_OF_INTEREST.test(words(r)) || name(r) === 'RevenuesNetOfInterestExpense'));
  const excise = valued.find((r) => /excise/i.test(words(r)) && !named(r) && v(r) !== 0 && seen.some((x) => at(x) < at(r)) && seen.some((x) => at(x) > at(r)));
  if (excise) return lacks('sales-before-and-after-excise-tax', excise);
  if (net) return lacks('two-revenue-totals-on-the-statement', net);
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
  if (sold) return lacks('total-includes-other-income', sold);
  if (PLUS_OTHER.test(said)) { const other = above.find((r) => v(r) !== 0 && !named(r) && !HEDGE.test(words(r))); if (other || !above.length) return lacks('total-includes-other-income', other || pick); }
  // Before the sums: with a revenue of zero the costs alone add up to their total, which would look like a larger revenue (Kymera).
  if (!(v(pick) > 0)) return lacks(v(pick) === 0 ? 'zero-revenue' : 'negative-revenue', pick);
  // Rows behind the revenue that the statement adds to a still larger total, unless that total says it holds other income.
  const rest = heads.includes(pick) ? valued.slice(valued.indexOf(pick) + 1, valued.indexOf(pick) + 13) : [];
  for (let i = 1; i < rest.length; i++) if (v(rest[i]) > v(pick) && close(v(pick) + add(rest.slice(0, i), key), v(rest[i])) && !(REVENUE_WORDS.test(label) && /other|income|gain/i.test(words(rest[i])))) return lacks('larger-total-on-the-statement', rest[i]);
  const hedges = (own || above).filter((r) => HEDGE.test(words(r)) && v(r) !== 0);
  return { ...takes(pick), proof: own ? 'sum-of-printed-rows' : totals.length ? 'printed-total' : 'only-revenue-row', ...(hedges.length && { hedging: hedges.map((r) => ({ label: r.label, value: v(r) })) }) };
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

/** The rows of one section of the cash flow statement, which stand above the section's total; null when the statement is laid out otherwise. */
function sectionOf(rows, which) {
  // Some filers tag the heading of a section, or the words above the adjustments, like its total (Chipotle, Privia); a total carries an amount.
  const total = (r) => Object.values(r.values).some((v) => Number.isFinite(v)) && !/^adjustments?\b|\breconcil/i.test(r.label);
  const at = (kind) => rows.findIndex((r) => total(r) && (new RegExp('^NetCashProvidedByUsedIn' + kind + 'Activities(ContinuingOperations)?$').test(name(r)) || ((!r.concept.startsWith(GAAP) || /^NetCash/.test(name(r))) && new RegExp('net cash.*' + kind + ' activities', 'i').test(r.label))));
  const op = at('Operating'), inv = at('Investing'), fin = at('Financing');
  // A section begins behind the total before it: some filers print financing above investing (Alcoa, Howmet).
  const end = { operating: op, investing: inv, financing: fin }[which], before = Math.max(-1, ...[op, inv, fin].filter((i) => i >= 0 && i < end));
  return end >= 0 && op >= 0 && (which === 'operating' || before >= 0) ? rows.slice(before + 1, end) : null;
}

const DEPRECIATION = /depreciation|depletion/i, AMORTIZATION = /amorti[sz]ation|amorti[sz]e/i;
const OTHER_AMORTIZATION = /debt|discount|premium|financ|issu(e|ance)|loan|deferred|right-?\s?of-?\s?use|operating lease|lease (asset|cost|expense)|content|film|program|contract (cost|acqui|asset)|commission|compensation|stock|share|unearned|inventor|securit|investment|gain|tax|cost to obtain|customer acquisition|acquisition cost|royalt|servicing|cloud|implementation|below|above|swap|hedg|pension|benefit|prior service|actuarial|prepaid|fair value|step-?up|turnaround|dry-?dock|affiliate|equity method|unconsolidated|incentive|bond|note|\brent|nuclear fuel|regulatory|liabilit|revenue|income|impair/i;
const OWN_AMORTIZATION = /intangible|software|technolog|goodwill|customer|patent|licen|trade ?(name|mark)|core deposit|acquired|^amorti[sz]ation( expense)?$|other assets/i;

/** Depreciation and amortisation as the cash flow statement adds it back: one row, or the rows it prints apart. */
function depreciationRows(rows, key) {
  const section = sectionOf(rows, 'operating');
  if (!section) return lacks('cash-flow-statement-not-divided');
  const valued = section.filter((r) => num(r, key) !== null), l = words;
  const main = valued.filter((r) => DEPRECIATION.test(l(r)) && !/discontinued|minority|noncontrolling|unconsolidated|joint venture|equity (method|in)|\bgain|accelerated|^.*impair.*depreciation/i.test(l(r)));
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
  return main.length ? takes(...once, ...apart) : lacks(apart.length ? 'only-amortization-on-statement' : 'not-on-statement', apart[0]);
}

const PROCEEDS = /proceeds|received|receipts?\b|\bsales? (of|and)|dispos|maturit|refund|reimbursement|collect|repayment|insurance|grant|\breturn of|decrease in|release|divest/i;
const PLANT = /property|plant\b|equipment|capital (expenditures?|spending|improvements?|additions)|fixed assets?|leasehold|construction|machinery|facilit|\bland\b|buildings?|premises|tooling|vessels?|ships|vehicles|\bmin(e|es|ing|eral)\b|\boil\b|natural gas|drilling|exploration|\bwells?\b|timber|network|satellite|cemetery|landfill|utility|pipeline|turnaround|dry-?dock|data center|additions to|completion (costs?|of)|development of/i;
const PLANT_NAME = /property|equipment|plant\b|capital (expend|spend)|fixed assets?|leasehold|construction|buildings?|premises|facilit/i; // beside software or intangibles only these words mean plant
const LEASED = /aircraft|flight equipment|rental|revenue[- ]earning|(held|equipment) (for|under|on) (operating )?(lease|rent)|\b(lease|leased|leasing)\b|real estate|railcars?|locomotives?|containers?|investment propert|operating properties|hotel|income-?producing|tenant improvements|property acquisitions?|\bhomes?\b|shopping|self storage|power purchase agreement|apartment|communit/i;
const INTANGIBLE = /software|intangible|licen[cs]e|patent|internal[- ]use|web ?site|platform|trademark|technolog|spectrum|domain|content|film|curricul|capitali[sz]ed (development|product)|product development/i;
const FINANCIAL = /securit|investments?\b|loans?\b|notes?\b|deposits? (in|with)|marketable|time deposits|certificates|equity (method|interest)|joint venture|affiliat|unconsolidated|limited partnership|derivativ|treasury|receivable|bonds?\b|life insurance|reverse repurchase|digital assets|bitcoin|restricted|trust\b|funds?\b|escrow|collateral|advances to/i;
const BUSINESS = /business|compan(y|ies)|acquisitions?,? net|net of cash|subsidiar|merger|cash acquired|practice|utility systems/i;
const PLANT_CONCEPT = /^PaymentsToAcquire(PropertyPlantAndEquipment|ProductiveAssets|OtherPropertyPlantAndEquipment|MachineryAndEquipment|OilAndGasPropert|MiningAssets|Buildings|Furniture)|^PaymentsFor(CapitalImprovements|ConstructionInProcess)|^PaymentsToExploreAndDevelopOilAndGasProperties/;
const LEASED_CONCEPT = /RealEstate|EquipmentOnLease|(?<!Loans|LoansAndLeases)HeldForInvestment|ResidentialReal|RentalProp/;
const BY_CONCEPT_NONE = /^PaymentsToAcquire(Businesses|InterestIn|Investments|Marketable|AvailableForSale|HeldToMaturity|EquityMethod|ShortTerm|Loans|Notes|OtherInvest|DebtSec|EquitySec)/;

/**
 * Which kind of payment a row of the investing section is.
 * @param {{concept: string, label: string}} row Printed row.
 * @returns {string|null} 'plant', 'intangible', 'leased' (aircraft, rental or leased equipment, real estate), 'mixed' (cannot be split) or null (none of them).
 */
function investmentKind(row) {
  const l = words(row).replace(/intellectual property/gi, 'intangibles').replace(/non-?\s?rental|\b(excluding|other than|except|not including) .*$|,? net of [\w\s-]*payables?.*$/i, ''), c = name(row);
  if (/accru|payable|non-?cash|supplement|\badvances (from|related)|customer advances|contributions? in aid|removal costs|inflows|\bsold\b|exchange memberships?|^(net )?((grant )?proceeds|cash (received|proceeds))/i.test(l) || /^Proceeds/.test(c) || (PROCEEDS.test(l) && !/purchas|acqui|additions|payments|expenditures/i.test(l))) return null;
  const soft = INTANGIBLE.test(l), plant = (soft ? PLANT_NAME : PLANT).test(l) || (!soft && PLANT_CONCEPT.test(c)), leased = LEASED.test(l) || (!soft && !plant && LEASED_CONCEPT.test(c)); // the printed name goes before the tag: some filers tag a row wrongly
  if (/\b(debt|borrowings|investments)\b/i.test(l) && /^additions? to/i.test(l)) return null;
  if (BUSINESS.test(l)) return /intangible|property|equipment|software|assets\b(?! acqui)/i.test(l) ? 'mixed' : null;
  if ((/asset acquisitions?|acquisitions? of assets|in-?process|\bacquisitions?$/i.test(l) && !PLANT_NAME.test(l) && !/oil|gas|mineral|land/i.test(l)) || (/proceeds/i.test(l) && /purchas/i.test(l))) return 'mixed';
  if (BY_CONCEPT_NONE.test(c) && !leased) return null;
  if ((c === 'PaymentsToAcquireOtherProductiveAssets' && !plant && !soft && !leased) || (/^(additions?|purchases?|acquisitions?|payments?)\b.*\bother (long-?\s?term |non-?current )?assets$/i.test(l) && !PLANT_NAME.test(l) && !soft)) return 'mixed';
  if (leased) return 'leased';
  if (FINANCIAL.test(l) && !PLANT_CONCEPT.test(c)) return (plant && /property|equipment|capital expenditures/i.test(l)) || (soft && /software|intangible/i.test(l)) ? 'mixed' : null;
  return plant ? 'plant' : soft || /Software|Intangible/.test(c) ? 'intangible' : null;
}

/** Purchases of plant; those with software and intangibles; and what stands in the way of a free cash flow (plan 7a, c). */
function investmentRows(rows, key) {
  const section = sectionOf(rows, 'investing');
  if (!section) return { plant: lacks('cash-flow-statement-not-divided'), all: lacks('cash-flow-statement-not-divided') };
  const valued = section.filter((r) => num(r, key) !== null).map((r) => ({ r, kind: investmentKind(r) })), of = (k) => valued.filter((x) => x.kind === k).map((x) => x.r), nonzero = (list) => list.filter((r) => num(r, key) !== 0);
  const plants = of('plant'), leased = nonzero(of('leased')), mixed = nonzero(of('mixed')), soft = nonzero(of('intangible'));
  const general = (r) => /property|plant|capital (expend|spend|addit)|fixed assets/i.test(words(r)) && !/^(ground|other|office)\b|other (property|equipment)/i.test(words(r));
  const odd = valued.find((x) => PLANT_CONCEPT.test(name(x.r)))?.r;
  const plant = !plants.length ? lacks(leased.length ? 'only-aircraft-rental-or-real-estate-purchases-on-statement' : odd ? 'label-names-another-line' : 'not-on-statement', leased[0] || odd) : leased.length && !plants.some(general) ? lacks('part-of-the-purchases', plants[0]) : takes(...plants);
  if (new Set(nonzero([...plants, ...soft]).map((r) => Math.sign(num(r, key)))).size > 1) return { plant: lacks('purchases-with-opposite-signs', plants[0] || soft[0]), all: lacks('purchases-with-opposite-signs', plants[0] || soft[0]) };
  const both = mixed.find((r) => PLANT_NAME.test(words(r)));
  if (both && !leased.length) return { plant: lacks('investment-row-cannot-be-split', both), all: lacks('investment-row-cannot-be-split', both) };
  if (leased.length) return { plant, all: { ...lacks('purchases-of-aircraft-rental-or-real-estate-undecided', leased[0]), lines: leased.map((r) => r.label) } };
  if (mixed.length) return { plant, all: { ...lacks('investment-row-cannot-be-split', mixed[0]), lines: mixed.map((r) => r.label) } };
  return { plant, all: plants.length ? takes(...plants, ...soft) : lacks(plant.reason, odd) };
}

const BUYBACK = /repurchas|buy-?back|reacqui|(purchases?|acquisitions?|acquired|retire(ment|d)?|redemptions?) (of |and retirement of |for )?(\w+ ){0,3}(treasury|common|capital stock|class [a-z]|ordinary|own shares|company stock|shares)|treasury (stock|shares)/i;
const NOT_BUYBACK = /(?<!share |stock )repurchase agreements?|preferred|\bdebt|\bnotes?\b|warrant|non-?controlling|minorit|proceeds|issuance of|subsidiar|convertible|capped|loan|receivable|agreements? to|sold under|facilit|securit(y|ies|ization)|contributions|bonds|borrowings|operating partnership|\bop units|option|mezzanine|redeemable|private placement|\bland\b|\bTRA\b|\bforward\b/i;
const WITHHOLDING = /tax|withh|employee|vest|stock-based|equity award|share-based|restricted stock|stock awards?|benefit plan|\bsbc\b/i;
/** Payments for the firm's own common shares; withholding tax on staff shares is another line. */
function repurchaseRows(rows, key) {
  const section = sectionOf(rows, 'financing');
  if (!section) return lacks('cash-flow-statement-not-divided');
  const hits = section.filter((r) => num(r, key) !== null && (BUYBACK.test(words(r)) || name(r) === 'PaymentsForRepurchaseOfCommonStock') && !NOT_BUYBACK.test(words(r)) && !/^(re)?issu/i.test(words(r)) && !/TaxWithholding/.test(name(r)) && !(/OtherEquity/.test(name(r)) && section.some((x) => name(x) === 'PaymentsForRepurchaseOfCommonStock' && num(x, key) !== null)) && !(/\bunits\b/i.test(words(r)) && !/stock|shares?\b/i.test(words(r)) && section.some((x) => /common (stock|share)|ordinary share/i.test(words(x)))) && !(/excise/i.test(words(r)) && !/(includ|inclusive|\band\b|\bnet of|\bwith|\bplus)[^,]*excise/i.test(words(r))));
  // Excise tax on the buyback belongs to it; tax withheld from staff does not.
  const plain = (r) => words(r).replace(/excise (and \w+ )?tax(es)?|net of tax(es)?/gi, ''), staff = (r) => WITHHOLDING.test(plain(r));
  const both = hits.find((r) => num(r, key) !== 0 && /tax|withh/i.test(plain(r)) && /repurchas|buy-?back|purchase of treasury/i.test(words(r)) && !/repurchase[sd]? (of (\w+ ){0,3})?(from employees|for (the )?(tax|withh)|to (satisfy|cover))/i.test(words(r))), clean = hits.filter((r) => !staff(r));
  if (both) return lacks('repurchases-together-with-withholding-tax', both);
  const net = clean.find((r) => num(r, key) !== 0 && /net (issuance|sales|proceeds)|issuances? (and|of)|net payments|\(repurchases?\)|\(purchases?\)|(sales?|issued?) (and|,)/i.test(words(r)));
  if (net) return lacks('repurchases-net-of-shares-issued', net);
  const units = clean.find((r) => num(r, key) !== 0 && /\bunits?\b/i.test(words(r)));
  if (units && clean.some((r) => /stock|shares?\b/i.test(words(r)))) return lacks('repurchases-together-with-units-of-other-owners', units);
  if (new Set(clean.map((r) => Math.sign(num(r, key))).filter(Boolean)).size > 1) return lacks('purchases-with-opposite-signs', clean[0]);
  return clean.length ? takes(...clean) : lacks('not-on-statement', hits[0]);
}

const NOT_TO_SHAREHOLDERS = /received|proceeds|reinvest|non-?cash|capitali[sz]ed|non-?controlling|minorit|subsidiar|joint venture|operating partnership|partnership units|\bop unit|consolidated (affiliate|entit)|redeemable|contingent|payable|spin|^(payments? (of|for) )?dividend equivalents|restricted|tax (distribution|equity)|other than|\bmembers?\b|\bNCI\b|\bopco\b|contributions? from|participants|class [b-z]\b|continuing llc|\bcosts?\b|agreement|offering|^other distributions?|\b(to|by) parent\b|allocation interests/i;
/** Cash dividends to the common shareholders. */
function dividendRows(rows, key) {
  const section = sectionOf(rows, 'financing');
  if (!section) return lacks('cash-flow-statement-not-divided');
  const hits = section.filter((r) => num(r, key) !== null && (/dividend|distributions?\b/i.test(words(r)) || (/^PaymentsOf(OrdinaryDividends|DividendsCommonStock|Dividends)$/.test(name(r)) && /^(to )?(common|ordinary) (stock|share)/i.test(words(r)))) && !NOT_TO_SHAREHOLDERS.test(words(r)) && !(/distributions? to partners/i.test(words(r)) && section.some((x) => /common (stock|share)|ordinary share/i.test(words(x))))), preferred = hits.filter((r) => /preferred|preference/i.test(words(r)));
  const both = preferred.find((r) => /common|ordinary/i.test(words(r)) && num(r, key) !== 0), rest = hits.filter((r) => !preferred.includes(r)), named = rest.filter((r) => /dividend/i.test(words(r)));
  // Distributions are the holders' payment only in a partnership or trust; beside dividends they go to the other owners of a subsidiary.
  const plain = named.length ? named : rest;
  if (both) return lacks('common-and-preferred-dividends-together', both);
  if (plain.some((r, i) => num(r, key) !== 0 && plain.some((x, j) => j < i && words(x) === words(r) && num(x, key) !== 0))) return lacks('several-rows-of-this-name', plain[0]);
  return plain.length ? takes(...plain) : lacks('not-on-statement', hits[0]);
}

const DEBT = /\bdebt\b|notes?,? payable|senior (secured |unsecured )?notes|convertible|borrowings?|term loans?|credit (facilit|agreement|line)|lines? of credit|revolv|mortgage|commercial paper|debentures|\bbonds\b|loans? payable|notes and|\bnotes,|(?<!other )long-term obligations|maturities of other long-term obligations|indebtedness|\bloans?\b/i;
const NOT_DEBT = /receivable|equity|preferred|accounts payable|accrued|derivative|warrant|deposits|assets?\b|held for (sale|investment)|(interest|dividends?) payable|investments?\b|stock|purchase obligation|participation|embedded|contingent|\btaxes\b/i;
const BELOW_DEBT = /^(Liabilities|StockholdersEquity|StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest|PreferredStockValue|CommonStockValue|MinorityInterest|LiabilitiesAndStockholdersEquity)$/;
/** Debt rows of the balance sheet; the current ones apart into maturities of long-term debt and short-term borrowings. */
function debtRows(rows, key) {
  const valued = rows.filter((r) => num(r, key) !== null), at = (c) => valued.findIndex((r) => name(r) === c), assets = at('Assets'), current = at('LiabilitiesCurrent');
  const below = valued.findIndex((r, i) => i > assets && BELOW_DEBT.test(name(r))), isDebt = (r) => DEBT.test(words(r)) && !NOT_DEBT.test(words(r));
  if (assets < 0 || below < 0 || rows.some((r) => isDebt(r) && onlyParts(r))) return null;
  // Utilities print capital and long-term debt first and the current liabilities below; there the names tell the current rows.
  const last = at('LiabilitiesAndStockholdersEquity'), turned = current > below, end = turned && last > current ? last : below, side = valued.slice(assets + 1, end), split = current > assets && current < end;
  const isNow = (r) => (turned ? /(Current|ShortTermBorrowings|CommercialPaper)$/.test(name(r)) || /^(current|short-?\s?term|commercial paper|notes payable)|(?<!(excluding|less|net of).*)(due within|current (portion|maturit))/i.test(words(r)) : valued.indexOf(r) < current);
  // A total printed below its parts stands for them (CenterPoint, Kinder Morgan); one that adds leases to them does not count.
  const whole = (list) => list.reduce((kept, r) => { const v = num(r, key), sum = kept.reduce((a, x) => a + (/^less\b/i.test(words(x)) ? -Math.abs(num(x, key)) : num(x, key)), 0), total = /\btotal\b/i.test(words(r)); if (!kept.length) return [r]; if (total && /lease/i.test(words(r))) return kept; return total || (kept.length > 1 && v !== 0 && Math.abs(v - sum) <= 4 * (rows.tol ?? 0.01)) ? [r] : [...kept, r]; }, []);
  const now = split ? whole(side.filter((r) => isDebt(r) && isNow(r))) : [], later = split ? whole(side.filter((r) => isDebt(r) && !isNow(r))) : [];
  const mixed = (r) => /short-?\s?term|commercial paper|lines? of credit|revolv|notes payable and|loans payable and/i.test(words(r)) && /long-?term|maturit|portion/i.test(words(r)) || (/overdraft/i.test(words(r)) && /long-?term/i.test(words(r))) || (name(r) === 'DebtCurrent' && /^(total )?current debt|short-?\s?term/i.test(words(r)));
  const maturity = (r) => !(/short-?\s?term/i.test(words(r)) && !/long-?\s?term|maturit|portion/i.test(words(r))) && (/current (portion|maturit|installment|instalment|part)|maturities|due within|portion|long-?term/i.test(words(r)) || /^(LongTermDebt|ConvertibleNotesPayableCurrent)/.test(name(r)));
  return { split, all: whole(side.filter((r) => isDebt(r) && !/short-?\s?term|commercial paper|overnight|federal funds/i.test(words(r)))), later, maturities: now.filter(maturity), short: now.filter((r) => !maturity(r)), now, mixed: now.find((r) => mixed(r) && num(r, key) !== 0), vague: side.find((r) => DEBT.test(words(r)) && /accounts payable|accrued|other (financial |current |long-term )?liabilities/i.test(words(r)) && num(r, key) !== 0) };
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
  shortTermInvestments: { concepts: ['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent', 'AvailableForSaleSecuritiesCurrent', 'HeldToMaturitySecuritiesCurrent', 'DebtSecuritiesCurrent'], is: /short-?\s?term|marketable|investments?|securities|treasur|deposits/i, not: /restricted|cash|long-?term|non-?current|receivable/i, own: /^short-?\s?term (investments|marketable securities)|^marketable securities(, current| - current)?$/i },
  assets: { concepts: ['Assets'], is: /total|assets/i, not: /current|net assets/i },
  currentAssets: { concepts: ['AssetsCurrent'], is: /current|total/i, not: /non-?current/i },
  currentLiabilities: { concepts: ['LiabilitiesCurrent'], is: /current|total/i, not: /non-?current/i },
  liabilities: { concepts: ['Liabilities'], is: /liabilities/i, not: /equity|deficit|capital|\bcurrent|partners/i },
  equity: { concepts: ['StockholdersEquity'], is: /equity|deficit|deficiency|capital|total|investment/i, not: /liabilities and/i },
  receivables: { concepts: ['AccountsReceivableNetCurrent', 'ReceivablesNetCurrent', 'AccountsAndOtherReceivablesNetCurrent', 'AccountsNotesAndLoansReceivableNetCurrent'], is: /receivable|^trade\b|^customers?\b/i, not: /^other receivables|^[^(]*(\btax|related|affiliate|inventor|prepaid|vendor|contract assets)|^notes receivable/i, own: /^(trade |customer )?accounts receivable/i },
  netPPE: { concepts: ['PropertyPlantAndEquipmentNet', 'PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization', 'PublicUtilitiesPropertyPlantAndEquipmentNet'], is: /property|plant|equipment|premises|fixed assets|facilities/i, not: /held for sale|rental equipment|\bgross|operating lease|intangible|real estate/i },
});
/** Rows that only the income statement itself has; a page of comprehensive income or of other expenses lacks them. */
const INCOME_MARKS = /^(Revenue|SalesRevenue|CostsAndExpenses|CostOf|OperatingExpenses|OperatingIncomeLoss|IncomeTaxExpenseBenefit|IncomeLossFromContinuingOperationsBefore|BenefitsLossesAndExpenses|NoninterestExpense|ResearchAndDevelopment|GeneralAndAdministrative|(Gross|Net)?InvestmentIncome)/;
const DEBT_LINES = Object.freeze(['longTermDebtNoncurrent', 'longTermDebtCurrent', 'shortTermBorrowings', 'debtCurrent', 'longTermDebtTotal']);
const DATE_LINES = Object.freeze(['cash', 'shortTermInvestments', ...DEBT_LINES, 'assets', 'currentAssets', 'currentLiabilities', 'liabilities', 'equity', 'receivables', 'netPPE']);
const CASH_LINES = Object.freeze(['operatingCashFlow', 'capex', 'investment', 'depreciationAmortization', 'shareBasedCompensation', 'repurchases', 'dividendsPaid']);
const INCOME_LINES = Object.freeze(['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'researchDevelopment', 'sellingGeneralAdministrative', 'dilutedShares']);

const TO_OTHERS = /non-?\s?controlling|minorit|operating partnership|limited partners/i, OTHERS = /Noncontrolling|Minority|OperatingPartnership|LimitedPartners/;
const PER_SHARE = /PerShare|PerBasicShare|PerDilutedShare|PerBasicAndDilutedShare|PerOutstanding/;
/**
 * The profit of a statement whose parent's row speaks of the common shareholders, or that prints one profit only. The statement has to prove it (plan 7a, i):
 * a. profit less the printed minorities gives the row of the common shareholders to the unit, nothing goes to preferred shares: that row (AEP, CF Industries);
 * b. no minorities anywhere, profit less the printed preferred dividends gives that row: the profit itself;
 * c. no minorities, no preferred shares, no other profit anywhere: the profit itself, if it is what the printed earnings per share stand for (ITW, Parker Hannifin).
 */
function undividedProfit(rows, valued, key, filedAt) {
  const all = valued.filter((r) => name(r) === 'ProfitLoss'), l = words, near = (x, y) => Math.abs(x - y) <= 2 * rows.tol + 1e-9 * Math.abs(x);
  if (new Set(all.map((r) => num(r, key))).size !== 1) return null;
  const total = num(all[0], key), toOthers = (r) => (OTHERS.test(r.concept) ? !/IncludingPortion|BeforeIncomeTaxes|EquityMethod|AttributableToParent/.test(r.concept) : name(r) !== 'ProfitLoss' && TO_OTHERS.test(l(r)) && !/\b(before|including)\b/i.test(l(r))), preferred = (r) => /preferred|preference/i.test(name(r) + ' ' + l(r));
  // The profit can stand once more further down, above the comprehensive income (Realty Income): the last one before the parent's row counts.
  const at = valued.findIndex((r, i) => i > valued.indexOf(all[0]) && !toOthers(r) && !PER_SHARE.test(name(r)) && (name(r) === 'NetIncomeLossAvailableToCommonStockholdersBasic' || !r.concept.startsWith(GAAP)) && /^(total )?(consolidated )?(net )?\(?(income|loss|earnings|profit)\b.*\b(attribut(able|ed)|available|applicable) (to|for)\b/i.test(l(r)) && !/participating|per (share|unit)|before|prior to|^comprehensive|diluted/i.test(l(r)));
  const parent = at < 0 ? null : valued[at], from = Math.max(...all.map((r) => valued.indexOf(r)).filter((i) => i < at)), between = (parent ? valued.slice(from + 1, at) : []).filter((r) => num(r, key) !== 0 && !(name(r) === 'NetIncomeLossAvailableToCommonStockholdersDiluted' && num(r, key) === num(parent, key)));
  const rest = (list) => list.reduce((x, r) => x + Math.abs(num(r, key)), 0), signed = (list) => list.reduce((x, r) => x + num(r, key), 0);
  // A printed total of the minorities stands for its parts (Kilroy).
  const others = between.length > 2 && near(signed(between.slice(0, -1)), num(between[between.length - 1], key)) ? between.slice(-1) : between;
  const gives = (list) => near(total - signed(list), num(parent, key)) || near(total + signed(list), num(parent, key));
  const moved = (r) => /adjustment|accretion|redemption|dividend|distribution/i.test(name(r) + ' ' + l(r));
  // With nothing in between, the row of the shareholders only repeats the profit: then no minorities may stand elsewhere on the page or in the filing.
  if (parent && !between.length && (filedAt('NetIncomeLossAttributableToNoncontrollingInterest') || valued.some((r) => toOthers(r) && num(r, key) !== 0))) return null;
  if (parent && between.every((r) => toOthers(r) && !moved(r)) && gives(others) && !valued.some((r, i) => i > valued.indexOf(all[0]) && preferred(r) && !toOthers(r) && num(r, key) !== 0)) return { ...takes(parent), proof: 'profit-less-minorities' };
  if (rows.some(toOthers) || filedAt('NetIncomeLossAttributableToNoncontrollingInterest')) return null;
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

/** Largest share of a profit that could belong to minorities the page does not name. */
const MOST_UNSEEN = 0.025;
const MINORITIES = 'NetIncomeLossAttributableToNoncontrollingInterest', NOT_ALL_HOLDERS = /common|ordinary|preferred|unit-?\s?holders|participating|prior to|per (share|unit)/i;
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
  const ni = filedAt('NetIncomeLoss'), agrees = (r) => ni === null || Math.abs(ni - num(r, key)) <= 2 * rows.tol + 1e-9 * Math.abs(ni);
  // Another amount filed as the parent's profit speaks against a proof, unless that is the printed profit before minorities (LKQ files it so).
  const proven = () => { const total = valued.find((r) => name(r) === 'ProfitLoss'), w = total && undividedProfit(rows, valued, key, filedAt); return w && (agrees(w.rows[0]) || agrees(total)) ? w : null; };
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
    const step = add(others, key), near = (x) => Math.abs(x - num(parents, key)) <= Math.max(2 * rows.tol, unitOf(valued, key)) + 1e-9 * Math.abs(x);
    const alone = between.every((r) => others.includes(r) || num(r, key) === 0) && !valued.some((r) => /preferred|preference/i.test(l(r)) && num(r, key) !== 0);
    if (others.length && alone && (near(num(all, key) - step) || near(num(all, key) + step))) return { ...takes(parents), proof: 'profit-less-minorities' };
  }
  if (none) return takes(all);
  const whole = !parents && proven();
  if (whole) return whole;
  if (all) return lacks('only-profit-before-minorities-on-statement', all);
  const common = valued.find((r) => name(r) === 'NetIncomeLossAvailableToCommonStockholdersBasic');
  return common ? lacks('only-profit-after-preferred-dividends-on-statement', common) : lacks('not-on-statement');
}

/** Equity of the shareholders; total equity counts where the balance sheet lists no minorities and the filing files the same amount for the shareholders. */
function equityRow(rows, key, filedAt) {
  const hit = oneRow(rows, key, ONE_ROW.equity), all = 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', total = rows.find((r) => name(r) === all && num(r, key) !== null);
  if (hit.rows || !total || hit.reason !== 'not-on-statement') return hit;
  if (rows.some((r) => r !== total && num(r, key) && /non-?controlling|minorit/i.test(words(r))) || filedAt('StockholdersEquity') !== filedAt(all) || filedAt(all) === null) return lacks('only-equity-with-minorities-on-statement', total);
  return takes(total);
}

/** Operating cash flow of the whole firm; the row for continuing operations counts only where no other operations are printed. */
function cashFlowRow(rows, key) {
  const valued = rows.filter((r) => num(r, key) !== null), of = (c) => valued.find((r) => name(r) === 'NetCashProvidedByUsedInOperatingActivities' + c), whole = of(''), part = of('ContinuingOperations');
  if (whole) return !/including discontinued/i.test(words(whole)) && (/before|excluding|discontinued/i.test(words(whole)) || (/continuing/i.test(words(whole)) && valued.some((r) => r !== whole && /discontinued/i.test(words(r)) && num(r, key) !== 0))) ? lacks('label-names-another-line', whole) : takes(whole);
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
 * @param {object[]} [readings] Names that a person read as a line in this firm's filings ({ line, concept, label, accn }).
 * @param {function(string, string): (number|null)} [filed] Amount this filing files for a concept and column key.
 * @returns {function(string, string): {rows: (object[]|null), reason: (string|null), label?: string, proof?: string}} Rows of a line for a column key such as "202609|3".
 */
function printedLines(statements, readings = [], filed = () => null) {
  const memo = new Map(), filled = (r) => Object.values(r.values).some((v) => v !== null);
  const of = (kind) => statements.filter((s) => s.kind === kind && s.rows.some(filled));
  const income = of('income').length ? of('income') : of('comprehensive'), cash = of('cash'), balance = of('balance');
  const read = (line, key) => {
    const list = DATE_LINES.includes(line) ? balance : CASH_LINES.includes(line) ? cash : income;
    if (!list.length) return lacks('statement-not-read');
    // The registrant's own statement stands before those of its subsidiaries.
    const has = (x) => x.rows.filter((r) => num(r, key) !== null).length > 2, marks = list === balance ? /^Assets$/ : list === income ? INCOME_MARKS : /./, s = list.find((x) => has(x) && x.rows.some((r) => marks.test(name(r)) && num(r, key) !== null)) || list.find(has);
    if (!s) return lacks('period-not-on-statement');
    const rows = Object.assign([...s.rows], { tol: s.tol ?? 0.01 });
    if (yearAsQuarter(rows, key)) return lacks('year-printed-as-a-quarter');
    if (list === income && line !== 'netIncome' && !rows.some((r) => INCOME_MARKS.test(name(r)) && num(r, key) !== null)) return lacks('statement-not-read');
    // A shell registrant prints a balance sheet of zeros before that of the business (Accelevation).
    if (list === balance && !rows.some((r) => name(r) === 'Assets' && num(r, key) > 0)) return lacks('balance-sheet-without-assets');
    const reading = readings.find((x) => x.line === line && rows.some((r) => r.concept === x.concept && r.label === x.label && num(r, key) !== null));
    if (reading) return { ...takes(rows.find((r) => r.concept === reading.concept && r.label === reading.label)), proof: 'read-in-' + reading.accn };
    if (line === 'revenue') return revenueRow(rows, key);
    if (line === 'netIncome') return netIncomeRow(rows, key, (c) => filed(c, key));
    if (line === 'equity') return equityRow(rows, key, (c) => filed(c, key));
    if (line === 'operatingCashFlow') return cashFlowRow(rows, key);
    if (line === 'capex') return investmentRows(rows, key).plant;
    if (line === 'investment') return investmentRows(rows, key).all;
    if (line === 'depreciationAmortization') return depreciationRows(rows, key);
    if (line === 'sellingGeneralAdministrative') return sellingRows(rows, key);
    if (line === 'repurchases') return repurchaseRows(rows, key);
    if (line === 'dividendsPaid') return dividendRows(rows, key);
    if (line === 'shareBasedCompensation') { const section = sectionOf(rows, 'operating'); return section ? oneRow(section, key, ONE_ROW[line]) : lacks('cash-flow-statement-not-divided'); }
    if (line === 'receivables') {
      const hit = oneRow(rows, key, ONE_ROW.receivables), at = hit.rows ? rows.indexOf(hit.rows[0]) : -1, beside = at < 0 ? null : [rows[at - 1], rows[at + 1]].find((r) => r && num(r, key) && /^[^(]*(affiliate|related part)/i.test(words(r)) && (/receivable/i.test(words(r)) || /Receivable/.test(name(r))));
      return beside && /trade$|third part/i.test(words(hit.rows[0])) ? lacks('receivables-printed-in-parts', beside) : hit;
    }
    if (ONE_ROW[line]) return oneRow(rows, key, ONE_ROW[line]);
    const debt = debtRows(rows, key), found = (rs) => (rs.length ? takes(...rs) : lacks('not-on-statement'));
    if (!debt) return lacks(rows.some((r) => DEBT.test(words(r)) && onlyParts(r)) ? 'printed-only-for-parts-of-the-firm' : 'balance-sheet-not-divided');
    if (debt.vague) return lacks('debt-together-with-other-payables', debt.vague);
    // Whether finance leases belong to the debt is an open rule question; the filed amount without them is not on the statement.
    const chosen = debt.split ? { longTermDebtNoncurrent: debt.later, longTermDebtCurrent: debt.maturities, shortTermBorrowings: debt.short, debtCurrent: debt.now }[line] || [...debt.maturities, ...debt.later] : debt.all;
    const lease = chosen.find((r) => num(r, key) !== 0 && /leas(e|ing)/i.test(words(r).replace(/\b(excluding|exclusive of|other than) .*$/i, '')));
    if (lease) return lacks('debt-together-with-leases', lease);
    if (debt.mixed && /longTermDebtTotal|longTermDebtCurrent|shortTermBorrowings/.test(line)) return lacks('short-term-and-long-term-debt-in-one-row', debt.mixed);
    if (line === 'longTermDebtTotal' && !debt.split) { const other = debt.all.find((r) => num(r, key) !== 0 && /^other borrow|^(total )?(borrowings|indebtedness)$|warehouse|repurchase|home loan/i.test(words(r))); if (other) return lacks('long-term-debt-not-named-apart', other); }
    if (line === 'longTermDebtTotal') return found(debt.split ? [...debt.maturities, ...debt.later] : debt.all);
    if (!debt.split) return lacks(debt.all.length ? 'balance-sheet-without-a-current-part' : 'not-on-statement');
    return found({ longTermDebtNoncurrent: debt.later, longTermDebtCurrent: debt.maturities, shortTermBorrowings: debt.short, debtCurrent: debt.now }[line]);
  };
  return (line, key) => { const k = line + '#' + key; if (!memo.has(k)) memo.set(k, read(line, key)); return memo.get(k); };
}

const PAID = new Set(['capex', 'investment', 'repurchases', 'dividendsPaid']);
const EXPENSE = new Set(['researchDevelopment', 'sellingGeneralAdministrative']);
const SIGNED = new Set(['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'operatingCashFlow']);
/** A name that says loss (or cash used) alone; such a row may print a loss without a minus. */
/** "Loss (income)": the bracket marks the profit, so a profit prints with a minus and a loss without. */
const lossFirst = (r) => /\bloss(es)?\W*\(\s*(income|earnings|profit)|\(\s*(income|earnings|profit)\s*\)\W*loss/i.test(r.label);
const lossAlone = (r) => /\bloss(es)?\b/i.test(words(r)) && !/income|earning|profit|gain|margin/i.test(words(r)), usedAlone = (r) => /\bused\b/i.test(words(r)) && !/\b(provided|from|generated)\b/i.test(words(r));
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
 * @returns {{facts: Object<string, object[]>, why: function(string, string): object, tolOf: function(object): number}} facts: line -> rows { start, end, val, accn, form, filed, concept, label, rows, tol }; why: the reader's answer for a line and column key; tolOf: half the printed unit of a row's statement.
 */
function lineFacts(doc, statements, filed, readings, currency = 'USD') {
  const spans = new Map(), facts = {};
  const all = [...filed].flatMap(([, rows]) => rows);
  for (const f of all) { const k = keyOf(f), id = (f.start || '') + '|' + f.end, m = spans.get(k) || spans.set(k, new Map()).get(k); m.set(id, (m.get(id) || 0) + 1); }
  const at = (concept, id) => { const hits = (filed.get(concept) || []).filter((f) => (f.start || '') + '|' + f.end === id); return hits.length && hits.every((f) => f.val === hits[0].val) ? hits[0].val : hits.length ? NaN : null; };
  const main = (key) => [...(spans.get(key) || [])].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
  const read = printedLines(statements, (readings || []).filter((x) => x.accn === doc.accn), (concept, key) => { const id = main(key), v = id ? at(concept, id) : null; return Number.isFinite(v) ? v : null; });
  // Whether this statement prints payments with a minus.
  let minus = 0;
  for (const s of statements) if (s.kind === 'cash') for (const r of s.rows) if (/^us-gaap:(Payments|Repayments)/.test(r.concept)) for (const v of Object.values(r.values)) minus -= Math.sign(v || 0);
  // A payment as a positive amount. The filed sign decides: data sets lose the printed one of single rows (Mosaic, IES Holdings). Only a firm that
  // files its payments as negative amounts, just as it prints them, is turned (Sonic Automotive's annual reports).
  const paid = (r, p, f) => {
    if (f === null) return minus >= 0 ? -p : p;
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
  const why = new Map(), tolOf = (row) => statements.find((s) => s.rows.includes(row))?.tol ?? 0.01;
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
        if (PAID.has(line)) return paid(r, p, f);
        if (SIGNED.has(line)) return signed(r, p, f);
        return EXPENSE.has(line) ? f ?? Math.abs(p) : f ?? p;
      });
      if (amounts.includes(null)) answer = lacks('printed-and-filed-figure-differ', answer.rows[amounts.indexOf(null)]);
      else if (amounts.some(Number.isNaN)) answer = lacks('printed-and-filed-sign-differ', answer.rows[amounts.findIndex(Number.isNaN)]);
      why.set(line + '#' + key, answer);
      if (!answer.rows) continue;
      const val = amounts.reduce((a, v) => a + v, 0);
      (facts[line] ||= []).push({ ...(start && { start }), end, val: Object.is(val, -0) ? 0 : val, accn: doc.accn, form: doc.form, filed: doc.filed, concept: answer.rows.map((r) => name(r) || r.concept).join(' + '), label: answer.rows.map((r) => r.label).join(' + '), rows: answer.rows.length, tol: tol * answer.rows.length, ...(answer.proof && { proof: answer.proof }), ...(answer.room && { room: answer.room }), ...(answer.hedging && { hedging: answer.hedging }) });
    }
  }
  return { facts, why: (line, key) => why.get(line + '#' + key) || read(line, key), tolOf };
}

module.exports = { printedLines, lineFacts, keyOf, fromPage, investmentKind, INCOME_LINES, CASH_LINES, DATE_LINES, MOST_UNSEEN };
