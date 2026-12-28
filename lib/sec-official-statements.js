'use strict';
/**
 * lib/sec-official-statements.js: the official statement series of one US filer from SEC companyfacts (W17, shadow).
 *
 * Input is one companyfacts file and a data day; nothing else decides a figure. No vendor value is read, not even as a check.
 * Every figure carries start, end, unit, concept, accn, form, filed and derivation; every empty one a named reason. In doubt
 * a figure stays empty. Shadow only: nothing in the scoring or export chain may read this module (tests/sec-official-shadow.test.js).
 */
const { pitSingleQuarters, effectiveDay, disagree } = require('./sec-single-quarters.js');
const { INCOME_LINES, CASH_LINES, lineFacts, keyOf, DATE_LINES, discontinuedAmount, MOST_UNSEEN } = require('./sec-printed-lines.js');
const { withdrawnBy } = require('./sec-withdrawn-statements.js');
const { openSplits } = require('./sec-splits.js');
const { balanceDays, leftOpen, SHEET_TOTALS } = require('./sec-balance-days.js');
const { periodDays, isQuarterlyPoint, isAnnualPoint } = require('./sec-pit.js');

const DAY = 86400000;
const MAX_QUARTERS = 13;
const MAX_YEARS = 7;
const LOOKBACK_DAYS = 2900;        // seven fiscal years and their comparatives
const QUARTER_LOOKBACK_DAYS = 1650; // 13 quarters and the fiscal year the oldest one belongs to
const END_TOL_DAYS = 3;            // as TILE_GAP_DAYS in lib/sec-single-quarters.js
const FORMS = /^10-(Q|K|KT)(\/A)?$/;
const MAX_ROUNDING_SHARE = 0.01;   // a derived quarter whose rounding uncertainty is larger stays empty
const MAX_ROUNDING_SHARE_SUM = 0.005; // the same for a twelve-month sum
const SAME_TOL = 0.001;            // two printed totals of one filing are the same figure within rounding

/** Total revenue, fixed order (plan 4.1). A concept counts only where the filing's own figures do not show it to be a part. */
const REVENUE_ORDER = Object.freeze([
  'RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues',
  'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet']);
const CONTRACT_ONLY = new Set([REVENUE_ORDER[0], REVENUE_ORDER[2]]); // ASC 606 revenue: leases, interest and premiums are outside
/** Totals of other industries: they can show that a concept is only a part; they are never used as revenue in this step. */
const OTHER_TOTALS = Object.freeze(['RevenuesNetOfInterestExpense', 'RegulatedAndUnregulatedOperatingRevenue', 'RegulatedOperatingRevenue', 'RevenuesExcludingInterestAndDividends']);
const OUTSIDE_CONTRACTS = Object.freeze(['RevenueNotFromContractWithCustomer', 'OperatingLeaseLeaseIncome', 'OperatingLeasesIncomeStatementLeaseRevenue',
  'InterestAndDividendIncomeOperating', 'PremiumsEarnedNet', 'NoninterestIncome', 'RevenueFromRelatedParties']);
const COST_OF_REVENUE = Object.freeze(['CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold', 'CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization']);
const TOTAL_COSTS = Object.freeze(['CostsAndExpenses', 'OperatingExpenses', 'BenefitsLossesAndExpenses', 'NoninterestExpense']);
const EXCISE = Object.freeze(['ExciseAndSalesTaxes']);
const PRETAX = /^IncomeLossFromContinuingOperationsBeforeIncomeTaxes(?!Domestic|Foreign)/; // the tax note splits the same profit by country
const INTEREST = Object.freeze(['InterestExpense', 'InterestExpenseNonoperating', 'InterestExpenseDebt', 'InterestIncomeExpenseNet', 'InterestIncomeExpenseNonoperatingNet']);
const BELOW_OPERATING = Object.freeze(['NonoperatingIncomeExpense', 'IncomeLossFromEquityMethodInvestments', 'OtherNonoperatingIncomeExpense', 'OtherNonoperatingIncome']);

/** Single-concept lines: `order` is the fixed order, `named` only appears in the reason when none of them was filed. */
const LINES = Object.freeze({
  grossProfit: { order: ['GrossProfit'], named: [] },
  operatingIncome: { order: ['OperatingIncomeLoss'], named: [] },
  netIncome: { order: ['NetIncomeLoss'], named: ['ProfitLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic'] },
  operatingCashFlow: { order: ['NetCashProvidedByUsedInOperatingActivities'], named: ['NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'] },
  capex: { order: ['PaymentsToAcquirePropertyPlantAndEquipment'], named: ['PaymentsToAcquireProductiveAssets', 'PaymentsToAcquireOtherPropertyPlantAndEquipment',
    'PaymentsForCapitalImprovements', 'PaymentsToAcquireOilAndGasPropertyAndEquipment', 'PaymentsToExploreAndDevelopOilAndGasProperties', 'PaymentsToAcquireOilAndGasProperty',
    'PaymentsToAcquireMachineryAndEquipment', 'PaymentsToAcquireAndDevelopRealEstate', 'PaymentsToAcquireRealEstate', 'PaymentsToAcquireRealEstateHeldForInvestment',
    'PaymentsToAcquireCommercialRealEstate', 'PaymentsToDevelopRealEstateAssets', 'PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets',
    'PaymentsToAcquireEquipmentOnLease', 'PaymentsToDevelopSoftware', 'PaymentsToAcquireOtherProductiveAssets', 'PaymentsToAcquireMiningAssets'] },
  depreciationAmortization: { order: ['DepreciationDepletionAndAmortization', 'DepreciationAmortizationAndAccretionNet'],
    named: ['DepreciationAndAmortization', 'OtherDepreciationAndAmortization', 'Depreciation'] },
});
/** Lines read per fiscal year only. */
const YEAR_LINES = Object.freeze({
  shareBasedCompensation: { order: ['ShareBasedCompensation'], named: ['AllocatedShareBasedCompensationExpense', 'ShareBasedCompensationIncludingDiscontinuedOperations'] },
  researchDevelopment: { order: ['ResearchAndDevelopmentExpense'], named: ['ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost', 'ResearchAndDevelopmentExpenseSoftwareExcludingAcquiredInProcessCost', 'ResearchAndDevelopmentArrangementContractToPerformForOthersCostsIncurredGross'] },
  sellingGeneralAdministrative: { order: ['SellingGeneralAndAdministrativeExpense'], named: ['GeneralAndAdministrativeExpense', 'SellingAndMarketingExpense'], sum: ['SellingAndMarketingExpense', 'GeneralAndAdministrativeExpense'] },
  repurchases: { order: ['PaymentsForRepurchaseOfCommonStock'], named: ['PaymentsForRepurchaseOfEquity', 'PaymentsForRepurchaseOfOtherEquity', 'PaymentsRelatedToTaxWithholdingForShareBasedCompensation'] },
  dividendsPaid: { order: ['PaymentsOfDividends', 'PaymentsOfDividendsCommonStock'], named: ['PaymentsOfOrdinaryDividends', 'PaymentsOfDividendsMinorityInterest', 'DistributionsMadeToLimitedPartners', 'PaymentsOfCapitalDistribution'] },
});
/** Balance lines. Debt is given in its filed parts; the total stands only where one printed balance sheet gives the long and the due part. */
const BALANCE_LINES = Object.freeze({
  cash: { order: ['CashAndCashEquivalentsAtCarryingValue'], named: ['Cash', 'CashAndDueFromBanks', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', 'CashCashEquivalentsAndShortTermInvestments'] },
  shortTermInvestments: { order: ['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent'], named: ['AvailableForSaleSecuritiesCurrent', 'CashCashEquivalentsAndShortTermInvestments', 'HeldToMaturitySecuritiesCurrent'], alternatives: true },
  longTermDebtNoncurrent: { order: ['LongTermDebtNoncurrent'], named: ['LongTermDebtAndCapitalLeaseObligations', 'LongTermDebt', 'ConvertibleNotesPayableNoncurrent', 'ConvertibleLongTermNotesPayable', 'SeniorLongTermNotes', 'LongTermNotesPayable', 'LongTermLineOfCredit'] },
  longTermDebtCurrent: { order: ['LongTermDebtCurrent'], named: ['LongTermDebtAndCapitalLeaseObligationsCurrent', 'DebtCurrent', 'ConvertibleNotesPayableCurrent', 'NotesPayableCurrent'] },
  shortTermBorrowings: { order: ['ShortTermBorrowings', 'CommercialPaper'], named: ['DebtCurrent', 'LinesOfCreditCurrent', 'OtherShortTermBorrowings'], alternatives: true },
  debtCurrent: { order: ['DebtCurrent'], named: [] },
  longTermDebtTotal: { order: ['LongTermDebt'], named: ['LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities', 'DebtAndCapitalLeaseObligations', 'DebtLongtermAndShorttermCombinedAmount', 'DebtInstrumentCarryingAmount'] },
  totalDebt: { order: [], named: [] },
  assets: { order: ['Assets'], named: [] },
  currentAssets: { order: ['AssetsCurrent'], named: [] },
  currentLiabilities: { order: ['LiabilitiesCurrent'], named: [] },
  liabilities: { order: ['Liabilities'], named: ['LiabilitiesAndStockholdersEquity'] },
  equity: { order: ['StockholdersEquity'], named: ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'PartnersCapital', 'MembersEquity'] },
  receivables: { order: ['AccountsReceivableNetCurrent'], named: ['ReceivablesNetCurrent', 'AccountsReceivableNet', 'AccountsNotesAndLoansReceivableNetCurrent', 'ContractWithCustomerReceivableAfterAllowanceForCreditLossCurrent'] },
  netPPE: { order: ['PropertyPlantAndEquipmentNet'], named: ['PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization', 'RealEstateInvestmentPropertyNet', 'PublicUtilitiesPropertyPlantAndEquipmentNet'] },
});
const MAY_BE_NEGATIVE = new Set(['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'operatingCashFlow', 'equity', 'shareBasedCompensation']);
const EQUITY_ALL = 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest';
const TEMPORARY_EQUITY = Object.freeze(['TemporaryEquityCarryingAmountAttributableToParent', 'TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests',
  'RedeemableNoncontrollingInterestEquityCarryingAmount', 'RedeemableNoncontrollingInterestEquityCommonCarryingAmount', 'RedeemableNoncontrollingInterestEquityPreferredCarryingAmount',
  'RedeemableNoncontrollingInterestEquityOtherCarryingAmount', 'RedeemableNoncontrollingInterestEquityFairValue', 'RedeemableNoncontrollingInterestEquityRedemptionValue', 'TemporaryEquityRedemptionPriceAggregate', 'ConvertiblePreferredStockSubjectToMandatoryRedemptionCarryingAmount']);
const EPS = 'EarningsPerShareDiluted';
const DILUTED = Object.freeze(['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted']);
const CORE = Object.freeze(['NetIncomeLoss', 'ProfitLoss', 'NetCashProvidedByUsedInOperatingActivities', 'Assets', 'StockholdersEquity', ...REVENUE_ORDER]);

const dayNo = (d) => Date.parse(d + 'T00:00:00Z') / DAY;
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const near = (a, b, tol = END_TOL_DAYS) => Math.abs(dayNo(a) - dayNo(b)) <= tol;
const empty = (reason, more) => ({ value: null, reason, ...more });
const has = (cell) => !!cell && cell.value !== null && cell.value !== undefined;

/** Rounding step of a figure: a filer that prints thousands or millions files multiples of it (never more than 1 % of the figure). */
function roundingStep(v) {
  let step = 1;
  while (step < 1e6 && Number.isInteger(v) && v !== 0 && v % (step * 10) === 0 && step * 1000 <= Math.abs(v)) step *= 10;
  return step;
}
/** Whether two totals of one filing are the same figure: 0.1 %, or the rounding of up to three printed figures. */
const same = (a, b) => Math.abs(a - b) <= Math.max(SAME_TOL * Math.max(Math.abs(a), Math.abs(b)), 2 * Math.min(roundingStep(a), roundingStep(b)));

/** Facts of one firm known on the data day, indexed for the checks below. */
function openFacts(companyfacts, asOf, rules = [], lookbackDays = LOOKBACK_DAYS) {
  const gaap = companyfacts?.facts?.['us-gaap'] || {};
  const oldest = addDays(asOf, -lookbackDays), known = new Map();
  const isKnown = (filed) => { let k = known.get(filed); if (k === undefined) known.set(filed, k = effectiveDay(filed) <= asOf); return k; };
  const cache = new Map(), gone = new Map();
  const facts = (concept, unit) => {
    const key = concept + '|' + unit;
    if (!cache.has(key)) {
      const rows = gaap[concept]?.units?.[unit];
      const all = !Array.isArray(rows) ? [] : rows.filter((f) => f && Number.isFinite(f.val) && f.end >= oldest && f.accn && f.filed && FORMS.test(f.form || '') && isKnown(f.filed));
      const out = rules.length ? all.filter((f) => rules.some((x) => withdrawnBy(x, f, all))) : [], dropped = new Set(out);
      gone.set(key, out);
      cache.set(key, dropped.size ? all.filter((f) => !dropped.has(f)) : all);
    }
    return cache.get(key);
  };
  /** Figures of a concept that the issuer has withdrawn and no later report has replaced on its own. */
  const withdrawn = (concept, unit) => { facts(concept, unit); return gone.get(concept + '|' + unit); };
  // Filings read from their own XBRL instance because companyfacts leaves them out (lib/sec-xbrl-instance.js).
  const byInstance = new Set();
  for (const node of Object.values(gaap)) for (const rows of Object.values(node.units || {})) for (const f of rows) if (f.route === 'filing-instance') byInstance.add(f.accn);
  return { gaap, facts, withdrawn, isKnown, byInstance };
}

/**
 * The filings behind the facts: accn -> form, filing day and document period (the newest end among the core lines). An amendment that
 * names a single core line is no statement: a 10-K/A with the pay tables repeats net income of five years and nothing else.
 */
function readDocs(open) {
  const docs = new Map();
  for (const concept of CORE) {
    for (const unit of Object.keys(open.gaap[concept]?.units || {})) {
      if (!/^[A-Z]{3}$/.test(unit)) continue;
      for (const f of open.facts(concept, unit)) {
        const d = docs.get(f.accn) || docs.set(f.accn, { accn: f.accn, form: f.form, filed: f.filed, end: f.end, units: {}, lines: new Set() }).get(f.accn);
        if (f.end > d.end) d.end = f.end;
        d.units[unit] = (d.units[unit] || 0) + 1;
        d.lines.add(concept);
      }
    }
  }
  return [...docs.values()].filter((d) => d.lines.size > 1 || !d.form.endsWith('/A')).map(({ lines, ...d }) => d).sort((a, b) => (a.end !== b.end ? (a.end < b.end ? 1 : -1) : a.filed < b.filed ? 1 : a.filed > b.filed ? -1 : a.accn < b.accn ? 1 : -1));
}

/**
 * The currency of a filing whose facts carry several. A note may name one amount in a foreign currency under the name of a core line (CECO files
 * 750 million euros as `Revenues` in every report since 2024; no statement prints them). The statements decide: all three are read, every amount on
 * them stands in one currency, and a core line of the filing's own period is filed in it. Statements in two currencies, or a missing one, settle nothing.
 * @param {object} open Result of openFacts. @param {object} doc The filing, from readDocs. @param {object[]} [statements] Its printed statements.
 * @returns {string|null} The currency, or null when the printed statements do not settle it.
 */
function printedCurrency(open, doc, statements = []) {
  const kinds = new Set(), seen = new Set();
  for (const s of statements) for (const r of s.rows) {
    if (/shares$/i.test(r.unit || '') || !Object.values(r.values).some((v) => v !== null)) continue;
    kinds.add(s.kind === 'comprehensive' ? 'income' : s.kind); seen.add(r.unit || 'USD');
  }
  const [unit] = seen;
  if (seen.size !== 1 || !['income', 'cash', 'balance'].every((k) => kinds.has(k))) return null;
  return CORE.some((c) => open.facts(c, unit).some((f) => f.accn === doc.accn && f.end === doc.end)) ? unit : null;
}

/** The unit each filing prints its amounts in, read from its core lines; an unknown filing counts as exact. */
function unitReader(open, unit) {
  const byDoc = new Map(), units = new Map();
  for (const c of [...CORE, ...Object.values(LINES).flatMap((l) => l.order)]) for (const f of open.facts(c, unit)) (byDoc.get(f.accn) || byDoc.set(f.accn, []).get(f.accn)).push(f.val);
  return (accn) => { if (!units.has(accn)) units.set(accn, printedUnit(byDoc.get(accn) || [1])); return units.get(accn); };
}

/** Everything one filing reports for spans that end on a day: start -> {concept: value}. Two figures for one context: NaN. */
function spanReader(open, unit) {
  const byDoc = new Map();
  const concepts = Object.keys(open.gaap).filter((c) => REVENUE_ORDER.includes(c) || OTHER_TOTALS.includes(c) || OUTSIDE_CONTRACTS.includes(c)
    || COST_OF_REVENUE.includes(c) || TOTAL_COSTS.includes(c) || EXCISE.includes(c) || PRETAX.test(c) || INTEREST.includes(c) || BELOW_OPERATING.includes(c)
    || ['GrossProfit', 'OperatingIncomeLoss', 'NetIncomeLoss', 'ProfitLoss', 'NetIncomeLossAttributableToNoncontrollingInterest'].includes(c));
  for (const c of concepts) for (const f of open.facts(c, unit)) {
    if (!f.start) continue;
    const key = f.accn + '|' + f.end, spans = byDoc.get(key) || byDoc.set(key, new Map()).get(key);
    const at = spans.get(f.start) || spans.set(f.start, {}).get(f.start);
    at[c] = c in at && at[c] !== f.val ? NaN : f.val;
  }
  return (accn, end) => byDoc.get(accn + '|' + end) || new Map();
}

/** The sum of the filing that proves a figure to be the whole revenue of its income statement, or null. */
function proveTotal(o, v) {
  if (!Number.isFinite(v) || v <= 0) return null; // zero equals zero everywhere and proves nothing
  const num = (names) => names.filter((c) => Number.isFinite(o[c])).map((c) => o[c]);
  const cost = num(COST_OF_REVENUE), all = num(TOTAL_COSTS), gp = o.GrossProfit, oi = o.OperatingIncomeLoss;
  if (Number.isFinite(gp) && gp !== v && cost.some((c) => same(v, gp + c))) return 'gross-profit';
  if (Number.isFinite(oi) && all.some((c) => same(v, oi + c) || cost.some((k) => same(v, oi + c + k)))) return 'operating-income';
  if (num(Object.keys(o).filter((c) => PRETAX.test(c))).some((k) => all.some((c) => same(v, c + k)))) return 'pre-tax-income';
  return null;
}

/**
 * What one filing says about a revenue concept for the spans ending on one day, never against a vendor. The filing's own sums
 * come first (revenue less costs gives the printed profit); only without such a proof do the other totals decide:
 *   part     a sum proves another total, another total is larger, or the profit lines imply a larger one;
 *   unproven the filing shows a second total or revenue outside this concept (leases, interest, premiums) and no sum settles it;
 *   total    otherwise, with the proof found (null: it is the only total the filing names and nothing speaks against it).
 * @param {string} concept One of REVENUE_ORDER.
 * @param {Map<string, Object<string, number>>} spans Span start -> the filing's figures of that span by concept.
 * @param {number} sic Industry code of the filer (6000 to 6799: financial firms and real estate).
 * @returns {{state: string, why: (string|null), proof: (string|null)}} Verdict with its reason or proof.
 */
function judgeRevenue(concept, spans, sic) {
  let proof = null, state = 'total', why = null;
  const worse = (s, w) => { if (state === 'total' || (s === 'part' && state === 'unproven')) { state = s; why = w; } };
  const financial = sic >= 6000 && sic < 6800;
  for (const o of spans.values()) {
    const v = o[concept];
    if (v === undefined) continue;
    if (!Number.isFinite(v)) { worse('part', 'two-figures-for-one-period'); continue; }
    if (v < 0) { worse('part', 'negative-revenue'); continue; }
    const excise = EXCISE.map((c) => o[c]).find((x) => x > 0), own = proveTotal(o, v);
    const others = [...REVENUE_ORDER, ...OTHER_TOTALS].filter((c) => c !== concept && Number.isFinite(o[c]) && !same(o[c], v) && !(excise && same(Math.abs(o[c] - v), excise)));
    const agrees = REVENUE_ORDER.some((c) => c !== concept && Number.isFinite(o[c]) && same(o[c], v));
    const rival = others.find((c) => proveTotal(o, o[c]));
    if (own) { if (rival) worse('unproven', 'two-proven-totals:' + rival); else proof = proof || own; continue; }
    if (rival) { worse('part', 'other-total-proven:' + rival); continue; }
    const larger = others.find((c) => o[c] > v), smaller = others.find((c) => o[c] < v && (c === 'Revenues' || CONTRACT_ONLY.has(c) === CONTRACT_ONLY.has(concept)));
    // Contract revenue above total revenue happens (derivative losses, excise): the larger one is then not the total either.
    if (larger) { worse(concept === 'Revenues' && CONTRACT_ONLY.has(larger) ? 'unproven' : 'part', 'larger-total:' + larger); continue; }
    if (smaller && CONTRACT_ONLY.has(concept)) { worse('unproven', 'second-total:' + smaller); continue; }
    const gp = o.GrossProfit, oi = o.OperatingIncomeLoss, cost = COST_OF_REVENUE.filter((c) => Number.isFinite(o[c]));
    const outside = OUTSIDE_CONTRACTS.find((c) => Number.isFinite(o[c]) && Math.abs(o[c]) > SAME_TOL * v);
    if (Number.isFinite(gp) && cost.length && cost.every((c) => gp + o[c] > v * 1.005)) worse('part', 'gross-profit-implies-larger-total');
    else if (v > 0 && Number.isFinite(gp) && gp > v && !same(gp, v)) worse('part', 'gross-profit-larger-than-revenue');
    // Operating income can exceed total revenue (property or fair-value gains), so it speaks only against contract revenue alone.
    else if (v > 0 && CONTRACT_ONLY.has(concept) && Number.isFinite(oi) && oi > v && !same(oi, v)) worse('unproven', 'operating-income-larger-than-revenue');
    else if (outside && o[outside] > v && !agrees) worse('part', 'larger-line:' + outside);
    else if (financial && CONTRACT_ONLY.has(concept) && !agrees) worse('unproven', 'contract-revenue-of-a-financial-firm');
    else if (financial && Number.isFinite(o.RevenuesNetOfInterestExpense) && !same(o.RevenuesNetOfInterestExpense, v)) worse('unproven', 'gross-and-net-total:RevenuesNetOfInterestExpense');
    else if (CONTRACT_ONLY.has(concept) && outside && !agrees) worse('unproven', 'other-revenue-beside:' + outside);
    else if (agrees) proof = proof || 'second-total-agrees';
  }
  return { state, why, proof };
}

/** The year-ago figure as the filing of a period prints it beside that period, and as the newest filing before gave it; null when one of the two is lacking. */
function yearAgoTwice(rows, part) {
  const days = periodDays(part), ago = rows.filter((f) => f.start && Math.abs(periodDays(f) - days) <= 8
    && Math.abs(dayNo(part.end) - dayNo(f.end) - 365) <= 10 && f.filed <= part.filed);
  const now = ago.filter((f) => f.accn === part.accn), before = ago.filter((f) => f.filed < part.filed);
  if (!now.length || !before.length) return null;
  return { now: now[now.length - 1], before: before.reduce((a, f) => (f.filed > a.filed ? f : a)) };
}

/** The filed figures of one concept behind a filing's comparison period: how far the newer filing moved the year-ago span. */
function comparativeShift(rows, part) {
  const two = yearAgoTwice(rows, part);
  return two && two.now.val - two.before.val;
}

/**
 * Whether the filing behind a quarter still gives the figure of a year ago as the newest filing before it did: `unchanged` (rounding aside) says that
 * both filings are on one basis, `moved` that they are not (S&P Global, third quarter of 2026: 3,443 million where 3,888 had been reported).
 */
function yearAgoBasis(rows, q, unitOf) {
  const two = yearAgoTwice(rows, q.parts?.length ? q.parts[0] : q);
  if (!two) return 'not-checkable';
  return Math.abs(two.now.val - two.before.val) <= 0.5 * (unitOf(two.now.accn) + unitOf(two.before.accn)) || !disagree(two.now.val, two.before.val) ? 'unchanged' : 'moved';
}

/**
 * A derived quarter mixes two filings. When the newer one moved its own year-ago period (a business now shown as discontinued,
 * a reclassification) and the older one had not, the difference is not a quarter of either basis. Returns the share of the
 * quarter that is in doubt, or null when the filings carry no comparison periods to check with.
 */
function basisShift(rows, q) {
  if (q.derivation === 'reported-3M' || !q.parts || q.parts.length < 2) return 0;
  const [big, ...small] = q.parts, moved = comparativeShift(rows, big);
  if (moved === null) return null;
  let before = 0, days = 0;
  for (const p of small) { const s = comparativeShift(rows, p); if (s === null) return moved === 0 ? 0 : 1; before += s; days += periodDays(p); }
  const expected = before === 0 ? 0 : moved * days / periodDays(big);
  const doubt = before === 0 ? Math.abs(moved) : Math.abs(expected - before);
  return q.val === 0 ? (doubt ? 1 : 0) : doubt / Math.abs(q.val);
}

/** Largest power of ten, at most one million, that divides every given figure: the unit a filing is printed in. */
function printedUnit(values) {
  let step = 1;
  while (step < 1e6 && values.every((v) => Number.isInteger(v) && v % (step * 10) === 0)) step *= 10;
  return step;
}

/**
 * Settles a quarter end whose ways do not agree to 0.02 %. Each way (the printed quarter, a cumulative figure less the earlier
 * one, a year less its three printed quarters) is a sum of printed figures, and each printed figure may be off by half the
 * unit of its filing. Ways that differ by no more than that say the same; the printed quarter then stands, or without one the
 * most direct difference. Two versions of one period anywhere in that fiscal year are a restatement, never rounding.
 * @returns {{why: string}|{quarter: object}} the reason why the end stays open, or the quarter.
 */
function settleRounding(rows, end, unitOf) {
  const alike = (a, b) => near(a.start, b.start) && near(a.end, b.end);
  const gap = (a, b) => dayNo(b) - dayNo(a), quarterLong = (d) => d >= 80 && d <= 110;
  const cumulative = rows.filter((f) => near(f.end, end) && periodDays(f) > 110 && periodDays(f) <= 380);
  const from = cumulative.reduce((a, f) => (f.start < a ? f.start : a), addDays(end, -110));
  const year = rows.filter((f) => f.start >= addDays(from, -END_TOL_DAYS) && f.end <= addDays(end, END_TOL_DAYS));
  if (year.some((a, i) => year.some((b, k) => k > i && alike(a, b) && disagree(a.val, b.val)))) {
    // Only counted for the open rule question (newest version wins, plan 4.1): the quarter as the newest filing prints it.
    const own = rows.filter((f) => isQuarterlyPoint(f) && near(f.end, end)), day = own.map((f) => f.filed).sort().pop(), last = own.filter((f) => f.filed === day);
    return { why: 'two-versions-of-one-period', ...(last.length && !last.some((f) => disagree(f.val, last[0].val)) && { newestPrinted: { value: last[0].val, accn: last[0].accn, filed: day } }) };
  }
  const printed = year.filter(isQuarterlyPoint), ways = [];
  const add = (derivation, plus, minus) => ways.push({ derivation, plus, minus, val: plus.val - minus.reduce((a, f) => a + f.val, 0) });
  for (const f of printed) if (near(f.end, end)) add('reported-3M', f, []);
  for (const y of cumulative) {
    const whole = isAnnualPoint(y);
    for (const e of year) if (near(e.start, y.start) && quarterLong(gap(e.end, y.end))) add(whole ? 'year-minus-9M' : 'YTD-minus-YTD', y, [e]);
    if (!whole) continue;
    const three = [];
    for (let at = addDays(y.start, -1); three.length < 3;) { const q = printed.find((f) => near(addDays(f.start, -1), at)); if (!q) break; three.push(q); at = q.end; }
    if (three.length === 3 && quarterLong(gap(three[2].end, y.end))) add('year-minus-three-quarters', y, three);
  }
  if (!ways.length) return { why: 'no-direct-way' };
  const step = (w) => Math.min(...[w.plus, ...w.minus].map((f) => unitOf(f.accn)));
  const rank = ['reported-3M', 'YTD-minus-YTD', 'year-minus-9M', 'year-minus-three-quarters'];
  ways.sort((a, b) => rank.indexOf(a.derivation) - rank.indexOf(b.derivation) || (a.plus.filed < b.plus.filed ? -1 : 1));
  const first = ways[0], day = year.map((f) => f.filed).sort().pop();
  // The newest filing prints the quarter itself; that it does not fit to older filings disputes those, not this one (Digital Turbine, Ameresco).
  // A way through figures of the newest filing alone must still agree.
  const stands = first.derivation === 'reported-3M' && first.plus.filed === day, older = (w) => stands && w !== first && [w.plus, ...w.minus].some((f) => f.filed < day);
  let byNewest = false;
  for (const a of ways) for (const b of ways) {
    // A figure both ways use cancels out and adds no rounding.
    const shared = a.plus.val === b.plus.val && alike(a.plus, b.plus), figures = (shared ? 0 : 2) + a.minus.length + b.minus.length;
    if (disagree(a.val, b.val) && Math.abs(a.val - b.val) > 0.5 * Math.min(step(a), step(b)) * figures) { if (!older(a) && !older(b)) return { why: 'more-than-rounding' }; byNewest = true; }
  }
  const { plus, minus } = first;
  return { byNewest, quarter: { end: plus.end, start: minus.length ? minus[minus.length - 1].end : plus.start, val: first.val, filed: [plus, ...minus].map((f) => f.filed).sort().pop(),
    form: plus.form, accn: plus.accn, days: minus.length ? gap(minus[minus.length - 1].end, plus.end) : periodDays(plus), derivation: first.derivation, parts: [plus, ...minus] } };
}

/** Derivation of a gross profit that no filing prints. */
const CALCULATED = 'revenue-less-cost-of-revenue';
/** Empties a derived figure whose rounding uncertainty is too large, but keeps the difference for sums in which the rounding cancels out. */
const tooRough = (cell, share = MAX_ROUNDING_SHARE) => (cell.uncertainty > share * Math.abs(cell.value) ? { ...cell, value: null, reason: 'rounding-uncertainty-too-large', derived: cell.value } : cell);
/** A figure for a sum: the value, or the difference that is too rough to stand alone. */
const amount = (cell) => (has(cell) ? cell.value : cell?.derived ?? null);

/** A quarter of the port as an official cell. `unitOf` gives the printed unit of a filing. */
function quarterCell(q, unit, concept, rows, unitOf, more) {
  if (q.derivation === 'restatement-conflict') {
    const settled = settleRounding(rows, q.end, unitOf);
    if (settled.why) return empty('restatement-conflict:' + settled.why, { concept, other: [q.val, q.conflictsWith?.val ?? null], ...(settled.newestPrinted && { newestPrinted: settled.newestPrinted }), filed: q.filed, accn: q.accn });
    return quarterCell(settled.quarter, unit, concept, rows, unitOf, { ...more, ...(settled.byNewest ? { settledByNewestFiling: true } : { settledRounding: true }) });
  }
  const doubt = basisShift(rows, q);
  if (doubt !== null && doubt > 0.01) return empty('basis-changed-between-filings', { concept, share: Math.round(doubt * 1000) / 1000 });
  // Each part is off by half the unit of its own filing (CoreWeave: the year in millions, the nine months in thousands).
  const units = q.derivation === 'reported-3M' ? [0] : q.parts.map((p) => unitOf(p.accn)), step = Math.min(...units), uncertainty = 0.5 * units.reduce((a, u) => a + u, 0);
  const parts = q.derivation === 'reported-3M' ? undefined : q.parts.map(({ start, end, accn, val }) => ({ start, end, accn, val }));
  // A derived quarter starts the day after the earlier cumulative period ends.
  const start = q.derivation === 'reported-3M' ? q.start : addDays(q.start, 1);
  return tooRough({ value: q.val, start, end: q.end, days: q.days, unit, concept, accn: q.accn, form: q.form, filed: q.filed, derivation: q.derivation,
    ...(parts && { parts, step, uncertainty }), ...(doubt === null && { basis: 'not-checkable' }), yearAgo: yearAgoBasis(rows, q, unitOf), ...more });
}

/** Net income stays only when the filing's own minority line does not show that it is the profit before minorities. */
function parentIncome(cell, spans) {
  if (!has(cell) || ['profit-less-minorities', 'profit-less-the-share-of-others'].includes(cell.proof)) return cell; // proven on the page; Curbline and NextDecade file the profit of all as the parent's
  for (const p of cell.parts || [cell]) for (const o of spans(p.accn, p.end).values()) {
    const { NetIncomeLoss: ni, ProfitLoss: all, NetIncomeLossAttributableToNoncontrollingInterest: nci } = o;
    if ([ni, all, nci].every(Number.isFinite) && nci !== 0 && same(ni, all) && !same(all - nci, ni)) return empty('net-income-includes-minorities', { concept: 'NetIncomeLoss' });
  }
  return cell;
}

/**
 * Whether the filing's own sums give the operating income it files. Some firms file the total of their segments, or a property
 * result before depreciation and overhead, under the same concept (Walt Disney, Cousins Properties). Total costs, gross profit or
 * the non-operating result must then lead to another figure.
 * @returns {string} The sum that gives the figure, 'contradicted' when such sums exist and none does, or 'no-test'.
 */
function operatingIncomeTest(o, unit) {
  const v = o.OperatingIncomeLoss, num = (names) => names.map((c) => o[c]).filter(Number.isFinite), is = (x) => Number.isFinite(x) && Math.abs(x - v) <= Math.max(SAME_TOL * Math.max(Math.abs(x), Math.abs(v)), 2 * unit);
  const totals = num(REVENUE_ORDER), pretax = num(Object.keys(o).filter((c) => PRETAX.test(c))), costs = num(COST_OF_REVENUE), interest = num(INTEREST).map(Math.abs);
  const equity = num(['IncomeLossFromEquityMethodInvestments'])[0] || 0, other = num(['OtherNonoperatingIncomeExpense', 'OtherNonoperatingIncome'])[0] || 0;
  const direct = { 'revenue-less-total-costs': totals.map((x) => x - o.CostsAndExpenses), 'gross-profit-less-expenses': [o.GrossProfit - o.OperatingExpenses], 'pre-tax-less-non-operating': pretax.map((x) => x - o.NonoperatingIncomeExpense) };
  for (const [name, xs] of Object.entries(direct)) if (xs.some(is)) return name;
  const all = Object.values(direct).flat().filter(Number.isFinite);
  if (totals.some((x) => is(x - o.OperatingExpenses) || costs.some((c) => is(x - c - o.OperatingExpenses)))) return 'revenue-less-expenses';
  if (all.some((x) => is(x - equity) || interest.some((i) => is(x + i)))) return 'own-sum-before-interest';
  if (pretax.some((x) => interest.some((i) => [0, other, equity, other + equity].some((y) => is(x + i - y))))) return 'pre-tax-before-interest';
  return all.length ? 'contradicted' : 'no-test';
}

/** Operating income stays unless the sums of a filing behind it give another figure; a financial or real estate firm needs such a sum. */
function provenOperatingIncome(cell, { spans, unitOf, sic, face }) {
  if (amount(cell) === null) return cell;
  const tests = (cell.parts || [cell]).map((p) => { const o = spans(p.accn, p.end).get(p.start); return o && Number.isFinite(o.OperatingIncomeLoss) ? operatingIncomeTest(o, unitOf(p.accn)) : 'no-test'; });
  // The printed statement decides where it was read; the sums are then only noted (total costs often include interest or one-off items).
  if (face) return { ...cell, ownSums: tests.find((t) => t === 'contradicted' || t === 'no-test') || tests[0] };
  if (tests.includes('contradicted')) return empty('own-sums-give-another-operating-income', { concept: cell.concept, other: [amount(cell)] });
  if (!tests.includes('no-test')) return { ...cell, proof: tests[0] };
  return sic >= 6000 && sic < 6800 ? empty('unproven-operating-income-of-a-financial-firm', { concept: cell.concept, other: [amount(cell)] }) : { ...cell, proof: 'none' };
}

const NO_REPORT = new Set(['no-filing-for-this-quarter', 'filing-not-in-companyfacts', 'not-in-later-filings']);
const NOTHING_FILED = /^(not-on-statement|period-not-on-statement|quarter-not-derivable|no-filing-for-this-quarter|filing-not-in-companyfacts|not-in-later-filings|not-in-filing|fourth-quarter-average-not-reported|only-other-concept:.*)$/;
/**
 * Names the withdrawal where it is why a line is empty: a withdrawn figure of the line ends with this row, a cumulative one before it
 * is missing for the difference, or the report of this row is itself withdrawn and so carries no line at all.
 */
function nameWithdrawn(open, unit, row) {
  const gone = (concepts, u, reach) => concepts.some((c) => open.withdrawn(c, u).some((f) => dayNo(f.end) <= dayNo(row.end) + END_TOL_DAYS && dayNo(f.end) >= dayNo(row.end) - reach));
  const report = gone(CORE, unit, END_TOL_DAYS);
  for (const [name, cell] of Object.entries(row)) {
    if (!cell || has(cell) || !NOTHING_FILED.test(cell.reason || '')) continue;
    const line = LINES[name] || YEAR_LINES[name] || BALANCE_LINES[name], concepts = open.printed ? ['@' + name] : name === 'revenue' ? REVENUE_ORDER : name === 'dilutedShares' ? DILUTED : line ? [...line.order, ...(line.sum || [])] : [];
    if ((report && NO_REPORT.has(cell.reason)) || gone(concepts, name === 'dilutedShares' ? 'shares' : unit, cell.reason === 'quarter-not-derivable' ? 300 : END_TOL_DAYS)) row[name] = empty('withdrawn-by-issuer');
  }
}

function buildQuarters(ctx) {
  const { open, unit, docs, asOf, sic, spans, reports, unitOf } = ctx;
  const oldest = addDays(asOf, -QUARTER_LOOKBACK_DAYS), memo = new Map();
  const rowsOf = (concept, u = unit) => open.facts(concept, u).filter((f) => f.start && f.end >= oldest);
  const quartersOf = (concept) => {
    if (!memo.has(concept)) memo.set(concept, pitSingleQuarters(rowsOf(concept), { asOf }));
    return memo.get(concept);
  };
  const at = (qs, end) => qs.filter((q) => near(q.end, end)).sort((a, b) => Math.abs(dayNo(a.end) - dayNo(end)) - Math.abs(dayNo(b.end) - dayNo(end)))[0] || null;
  // One row per quarter end that a filing covers or that the income and cash lines reach (comparatives of a newly listed firm).
  const ends = [];
  for (const e of [...docs.map((d) => d.end), ...reports.map((x) => x.reportDate), ...['NetIncomeLoss', 'ProfitLoss', 'NetCashProvidedByUsedInOperatingActivities', ...REVENUE_ORDER].flatMap((c) => quartersOf(c).map((q) => q.end)).sort().reverse()]) {
    if (e >= oldest && !ends.some((x) => near(x, e))) ends.push(e);
  }
  ends.sort().reverse();
  // SEC lists the report but companyfacts carries nothing of it: a hole at the source, not a missing report.
  const noFiling = (end) => (reports.some((x) => near(x.reportDate, end)) ? 'filing-not-in-companyfacts' : 'no-filing-for-this-quarter');
  const printed = !!open.printed;
  const missing = (concepts, named, end) => {
    const here = docs.filter((d) => near(d.end, end)).map((d) => d.accn);
    if (!here.length) return empty(noFiling(end));
    const filed = (c, us = [unit]) => us.some((u) => open.facts(c, u).some((f) => here.includes(f.accn)));
    if (concepts.some((c) => filed(c))) return empty('quarter-not-derivable');
    const other = named.find((c) => filed(c));
    return other ? empty('only-other-concept:' + other) : empty('not-in-filing');
  };
  const judged = new Map();
  const judge = (concept, accn, end) => {
    const key = concept + '|' + accn + '|' + end;
    if (!judged.has(key)) judged.set(key, judgeRevenue(concept, spans(accn, end), sic));
    return judged.get(key);
  };
  /** A line as the printed statements give it: the quarter itself, or the difference of two printed periods. */
  const fromStatement = (name, end, u = unit) => {
    const q = at(quartersOf('@' + name), end), here = docs.filter((d) => near(d.end, end));
    const refused = q?.parts?.length > 1 && here.map((d) => open.printed.refused(name, d, q.parts)).find(Boolean);
    if (refused) return refused;
    const loose = q && open.printed.loose(name, q);
    if (loose) return loose;
    // As for years: a filed period that is negative in such a line gives no figure, and none is derived from it (BitMine, Capital Southwest).
    const negative = q && !MAY_BE_NEGATIVE.has(name) && (q.parts?.length > 1 ? q.parts : [q]).filter((p) => p.val < 0).map((p) => p.val);
    if (negative?.length) return empty('negative', { other: negative });
    if (q) {
      const cell = quarterCell(q, u, '@' + name, rowsOf('@' + name), unitOf), disputed = has(cell) && open.printed.disputed(name, cell);
      return disputed || open.printed.describe(name, severalRows(cell, open));
    }
    return here.length ? open.printed.reason(name, here[0], [3, 12, 9, 6]) : (noFiling(end) === 'no-filing-for-this-quarter' && open.printed.beside(name, end)) || empty(noFiling(end));
  };
  const revenue = (end) => {
    if (printed) return fromStatement('revenue', end);
    const rejected = [], total = [];
    for (const concept of REVENUE_ORDER) {
      const q = at(quartersOf(concept), end);
      if (!q) continue;
      const behind = q.parts || rowsOf(concept).filter((f) => near(f.end, end)).map((f) => ({ accn: f.accn, end: f.end }));
      const verdicts = behind.map((p) => judge(concept, p.accn, p.end)), bad = verdicts.find((v) => v.state === 'part') || verdicts.find((v) => v.state !== 'total');
      if (bad) { rejected.push({ concept, value: q.derivation === 'restatement-conflict' ? null : q.val, why: bad.state + ':' + bad.why }); continue; }
      const proof = verdicts.map((v) => v.proof).find(Boolean) || 'sole-total';
      total.push(q.derivation !== 'restatement-conflict' && q.val < 0 ? empty('negative-revenue', { concept }) : quarterCell(q, unit, concept, rowsOf(concept), unitOf, { proof }));
    }
    if (!total.length) {
      if (rejected.length) return empty('no-proven-total:' + rejected[0].why, { rejected });
      return missing(REVENUE_ORDER, [...OTHER_TOTALS, ...OUTSIDE_CONTRACTS], end);
    }
    const values = total.filter(has).map((c) => c.value);
    if (values.some((v) => !same(v, values[0]))) return empty('two-totals', { other: total.filter(has).map((c) => ({ concept: c.concept, value: c.value })) });
    return total[0]; // the fixed order decides, also when its quarter is open
  };
  const line = (name, end) => {
    if (printed) return fromStatement(name, end);
    const { order, named } = LINES[name];
    for (const concept of order) { const q = at(quartersOf(concept), end); if (q) return quarterCell(q, unit, concept, rowsOf(concept), unitOf); }
    return missing(order, named, end);
  };
  const fits = (cell) => (has(cell) && sharesFitEps(open, unit, cell) === false ? empty('shares-do-not-fit-earnings-per-share', { concept: cell.concept, other: [cell.value] }) : cell);
  const shares = (end) => {
    for (const concept of DILUTED) {
      // An average cannot be subtracted: only a reported three-month average counts.
      const all = rowsOf(concept, 'shares').filter((f) => isQuarterlyPoint(f) && (!printed || open.printed.holds('dilutedShares', f))), rows = ctx.splits.prefer(all), q = at(pitSingleQuarters(rows, { asOf }), end);
      if (q) return q.derivation !== 'restatement-conflict' && !(q.val > 0) ? empty('not-positive', { concept }) : fits(ctx.splits.named(quarterCell(q, 'shares', concept, rows, () => 1), all));
    }
    const here = docs.filter((d) => near(d.end, end));
    if (!here.length) return empty(noFiling(end));
    if (printed && !here.every((d) => d.form.startsWith('10-K'))) return open.printed.reason('dilutedShares', here[0], [3]);
    if (!DILUTED.some((c) => open.facts(c, 'shares').some((f) => here.some((d) => d.accn === f.accn)))) return empty('not-in-filing');
    return empty(here.every((d) => d.form.startsWith('10-K')) ? 'fourth-quarter-average-not-reported' : 'quarter-not-derivable');
  };
  return ends.slice(0, MAX_QUARTERS).map((end) => {
    const sales = revenue(end), row = { end, revenue: sales, grossProfit: printedOrCalculated(ctx, line('grossProfit', end), sales, () => line('costOfRevenue', end)), operatingIncome: provenOperatingIncome(line('operatingIncome', end), ctx), netIncome: parentIncome(line('netIncome', end), spans),
      operatingCashFlow: line('operatingCashFlow', end), capex: line('capex', end), ...(printed && { investment: line('investment', end), propertyPurchases: line('propertyPurchases', end) }), depreciationAmortization: line('depreciationAmortization', end), dilutedShares: shares(end) };
    nameWithdrawn(open, unit, row);
    row.freeCashFlow = pairedCashFlow(open, unit, row.operatingCashFlow, row.investment || row.capex);
    if (has(row.revenue) && has(row.grossProfit) && row.grossProfit.value > row.revenue.value && !same(row.grossProfit.value, row.revenue.value)) row.grossProfit = empty('gross-profit-larger-than-revenue');
    if (printed && amount(row.grossProfit) !== null && amount(row.grossProfit) !== 0 && amount(row.grossProfit) === amount(row.operatingIncome)) row.grossProfit = empty('equals-operating-income', { concept: 'GrossProfit' });
    return row;
  });
}

/** The purchases of plant have no row that can be read as theirs: where they stand is open. */
const NO_PLANT_ROW = /^(not-on-statement|label-names-another-line|printed-only-for-parts-of-the-firm)$/;
/**
 * The ends between which the free cash flow of one printed period lies. Cash flow less the certain purchases is its upper end; less the undecided payments
 * too it is the lower one. That one stands only where every payment is printed in full: not beside a row that sets receipts off, which can hide a purchase larger
 * than itself, and not without a row for plant. Each end is [amount, half the printed units behind it].
 * @returns {?object} { cash, top, low, cells, net, open }: the operating cash flow itself, which investments only reduce, and the two ends, null where unknown; net
 *   names the rows that set receipts off; open is the cell of the undecided payments, null without any, false where they or the purchases of plant are not known.
 */
function cashFlowEnds(open, unit, line) {
  const ocf = line('operatingCashFlow'), tol = (name, cell) => open.printed.tolBehind(name, cell);
  if (amount(ocf) === null) return null;
  const cash = [amount(ocf), tol('operatingCashFlow', ocf)], known = amount(line('investment')) !== null, name = known ? 'investment' : 'certainPurchases', sure = line(name), paid = pairedCashFlow(open, unit, ocf, sure);
  if (amount(paid) === null) return { cash, top: null, low: null, cells: [ocf] };
  const top = [amount(paid), cash[1] + tol(name, sure)], more = known ? null : line('undecidedPurchases'), plant = line('capex').reason, net = open.printed.netted(name, sure), whole = !net && !NO_PLANT_ROW.test(plant);
  // Without an undecided row the certain purchases are all of them. Where the page prints no row for plant, whole refuses, unless it proves that nothing was paid for it (Harmony).
  const all = known || more.reason === 'no-undecided-row';
  const low = !whole ? null : all ? top : has(more) ? [top[0] - amount(more), top[1] + tol('undecidedPurchases', more)] : null;
  return { cash, top, low, cells: [ocf, sure, ...(low && more && has(more) ? [more] : [])], net, open: NO_PLANT_ROW.test(plant) ? false : all ? null : has(more) && more };
}

/**
 * Whether what stays open in the months of the last year is the same payment as in that year: one and the same printed row, by name and tag. The months are a
 * part of the year, so what the row pays in them it pays in the year too, and only the rest falls into the twelve months (Acadia's milestone payment). An equal
 * amount in another row proves nothing (method decision of 2026-12-28, second round, point 2).
 */
function samePayments(year, before) {
  const { open } = year, part = before.open, row = (c) => c.concept + '|' + c.label;
  return year.net === before.net && part !== false && (!part || (!!open && row(open) === row(part) && amount(open) >= amount(part)));
}

/**
 * The proven sign of a free cash flow, also where its amount stays unknown (method verdicts of 2026-12-24, point 3, and of 2026-12-28, point 1): a lower end above zero proves a
 * positive one, an upper end below zero a negative one, and a negative lower end proves nothing. Twelve months to a quarter are the fiscal year and the months
 * since, less the same months a year before; what is subtracted enters with its opposite end, unless it is the same payment (samePayments). The ends are no figures of the firm: no margin or amount may be
 * taken from them.
 * @param {object[]} periods What cashFlowEnds gives for the year, and for the months since and those a year before.
 * @returns {object|null} { value: 1|-1, atMost, atLeast, cash, start, end, unit, accn, form, filed, concept, undecided, parts } or null.
 */
function provenSign(unit, [year, now, before]) {
  if (!year || (now === undefined) !== (before === undefined) || now === null || before === null) return null;
  const sum = (a, b, minus) => (now === undefined ? a : a && b && minus ? [a[0] + b[0] - minus[0], a[1] + b[1] + minus[1]] : null);
  const [ofTop, ofLow] = before && samePayments(year, before) ? ['top', 'low'] : ['low', 'top'];
  const cash = sum(year.cash, now?.cash, before?.cash), top = sum(year.top, now?.top, before?.[ofTop]), low = sum(year.low, now?.low, before?.[ofLow]);
  const value = [cash, top].some((x) => x && x[0] < -x[1]) ? -1 : low && low[0] > low[1] ? 1 : 0;
  if (!value) return null;
  const all = [year, now, before].filter(Boolean), last = (now || year).cells[0], undecided = [...new Set(all.map((x) => x.cells[2]?.label).filter(Boolean))].join(' + ');
  return { value, atMost: Math.min(cash[0], top ? top[0] : cash[0]), atLeast: low && low[0], cash: cash[0], start: before ? addDays(before.cells[0].end, 1) : last.start, end: last.end, unit, accn: last.accn, form: last.form,
    filed: all.flatMap((x) => x.cells.map((c) => c.filed)).sort().pop(), concept: (now || year).cells.map((c) => c.concept).join(' - '), derivation: 'sign-only', ...(value > 0 && undecided && { undecided }),
    ...(before && { parts: all.map((x) => ({ start: x.cells[0].start, end: x.cells[0].end, accn: x.cells[0].accn })) }) };
}

/**
 * The proven sign for the twelve months to the newest report. A fiscal year never stands in for them: once a quarter follows it, the months since and the same
 * months a year before have to be printed too, both in one filing, and the older ones as they were in the year (no later version beyond its rounding).
 * @param {object} ctx The reader. @param {string} newest End of the newest report. @param {object} year The newest fiscal year.
 * @returns {object|null} As provenSign.
 */
function twelveMonthSign({ open, unit }, newest, year) {
  const at = (end, forms, months) => (name) => open.printed.newest(name, end, forms, 'sign-only', months) || empty('period-not-on-statement'), whole = cashFlowEnds(open, unit, at(year.end, TEN_K, 12));
  if (near(year.end, newest)) return provenSign(unit, [whole]);
  const months = 3 * Math.round((dayNo(newest) - dayNo(year.end)) / 91.3), now = months >= 3 && months <= 9 ? cashFlowEnds(open, unit, at(newest, /^10-Q/, months)) : null;
  if (!whole || !now) return null;
  const [y] = whole.cells, [n] = now.cells, ago = open.facts('@operatingCashFlow', unit).find((f) => f.accn === n.accn && f.start && near(f.start, y.start) && Math.abs(dayNo(n.end) - dayNo(f.end) - 365) <= 10);
  if (!ago || !near(n.start, addDays(y.end, 1))) return null;
  const before = cashFlowEnds(open, unit, at(ago.end, /^10-Q/, months));
  // Another amount in the older filing is another version of the months, unless it lies within the rounding of the newest print, which already counts against the proof (Jazz: 42 million, before 42.023).
  const same = (c) => !c.restated || Math.abs(c.value - c.restated.from) <= open.printed.tolBehind(c.line.slice(1), c);
  return before && before.cells.every((c) => c.accn === n.accn && same(c)) ? provenSign(unit, [whole, now, before]) : null;
}

/**
 * The filings that carry two figures of the same periods, one for each period behind them.
 * @returns {string[]|string} Their accession numbers, or why the two figures do not belong together.
 */
function sameFilings(open, unit, one, two) {
  const a = one.parts || [one], b = two.parts || [two], pairs = [], val = (p, cell) => (p === cell ? amount(cell) : p.val);
  if (one.derivation !== two.derivation || a.length !== b.length) return 'derived-differently';
  for (let i = 0; i < a.length; i++) {
    if (a[i].start !== b[i].start || a[i].end !== b[i].end) return 'of-different-periods';
    const in1 = (cell, v) => new Set(open.facts(cell.line || cell.concept, unit).filter((f) => f.start === a[i].start && f.end === a[i].end && f.val === v).map((f) => f.accn));
    const left = in1(one, val(a[i], one)), both = [...in1(two, val(b[i], two))].filter((x) => left.has(x)).sort();
    if (!both.length) return 'from-different-filings';
    pairs.push(both[0]);
  }
  return pairs;
}

/**
 * The gross profit: the printed one, or, where the statement prints none, revenue less the whole cost of revenue of the same filings and periods (rule 10).
 * A calculated figure says so in `derivation` and `calculated`; `from` names how its two figures were got and `terms` holds them.
 */
function printedOrCalculated({ open, unit, unitOf }, printed, revenue, costOf) {
  if (!open.printed || printed.reason !== 'not-on-statement' || amount(revenue) === null) return printed;
  const cost = costOf(), refused = { ...printed, costOfRevenue: cost.reason, ...(cost.label && { label: cost.label }) }, pairs = amount(cost) === null ? null : sameFilings(open, unit, revenue, cost);
  if (typeof pairs === 'string') return { ...printed, costOfRevenue: pairs };
  const periods = revenue.parts || [{ start: revenue.start, end: revenue.end }], fact = (line, p, accn) => open.facts(line, unit).find((f) => f.start === p.start && f.end === p.end && (!accn || f.accn === accn));
  // An older filing prints it for these periods (Deluxe): the printed one wins. That revenue less the cost gives the same is asked of the whole firm (costRefusal).
  const shown = periods.map((p) => fact('@grossProfit', p));
  if (!pairs && !shown.every((g) => g && open.printed.statesGross(g))) return refused;
  if (shown.every(Boolean)) {
    const [plus, ...minus] = shown, rounding = shown.reduce((a, f) => a + 0.5 * unitOf(f.accn), 0);
    return tooRough({ value: minus.reduce((a, f) => a - f.val, plus.val), start: revenue.start, end: revenue.end, days: revenue.days, unit, concept: plus.concept, label: plus.label, line: '@grossProfit', accn: plus.accn, form: plus.form, filed: plus.filed, derivation: revenue.derivation, ...(plus.proof && { proof: plus.proof }),
      ...(minus.length && { parts: shown.map((f) => ({ start: f.start, end: f.end, val: f.val, accn: f.accn })), step: Math.max(...shown.map((f) => unitOf(f.accn))), uncertainty: rounding }) });
  }
  if (!pairs) return refused;
  // A difference of two periods needs the same cut of the costs on both sides, else it moves costs into or out of the quarter.
  const cuts = (cost.parts || []).map((p) => fact('@costOfRevenue', p, p.accn)?.cut);
  if (cuts.some((c) => !c || c.cost !== cuts[0].cost || c.holds.some((n) => cuts.some((o) => o && !o.prints.includes(n))))) return { ...printed, costOfRevenue: 'costs-cut-differently-in-the-two-periods' };
  const from = fact(revenue.line || revenue.concept, periods[0], pairs[0]);
  // Both figures are rounded: half a printed unit each, times the periods a derived one is made of.
  // Each operand names the filing the figure is taken from, not another one that repeats the amount (Target, quarter to 11/2025).
  const terms = [['revenue', revenue], ['costOfRevenue', cost]].map(([line, c]) => { const f = fact('@' + line, periods[0], pairs[0]) || c; return { start: c.start, end: c.end, value: amount(c), accn: pairs[0], concept: f.concept, label: f.label, step: c.step ?? unitOf(c.accn), ...(c.parts && { parts: c.parts.map((p, i) => ({ ...p, accn: pairs[i] })) }) }; });
  return tooRough({ value: terms[0].value - terms[1].value, start: revenue.start, end: revenue.end, days: revenue.days, unit, concept: terms[0].concept + ' - ' + terms[1].concept, label: terms[0].label + ' - ' + terms[1].label,
    accn: pairs[0], form: from.form, filed: from.filed, derivation: CALCULATED, calculated: true, from: revenue.derivation, proof: cost.proof, pairs, terms,
    ...((revenue.settledByNewestFiling || cost.settledByNewestFiling) && { settledByNewestFiling: true }),
    step: Math.max(...terms.map((t) => t.step)), uncertainty: terms.reduce((a, t) => a + 0.5 * t.step * (t.parts?.length || 1), 0) });
}

/**
 * Free cash flow only from one basis: every period behind the cash flow must also stand behind the capex, and one filing must
 * carry both figures of that period (plan 4.2).
 */
function pairedCashFlow(open, unit, ocf, capex) {
  if (amount(ocf) === null) return empty('operating-cash-flow:' + ocf.reason);
  if (amount(capex) === null) return empty('capex:' + capex.reason, capex.lines && { lines: capex.lines });
  if (amount(capex) < 0) return empty('capex-negative');
  const pairs = sameFilings(open, unit, ocf, capex);
  if (typeof pairs === 'string') return empty('cash-flow-and-capex-' + pairs);
  return tooRough({ value: amount(ocf) - amount(capex), start: ocf.start, end: ocf.end, days: ocf.days, unit, concept: ocf.concept + ' - ' + capex.concept,
    accn: pairs[0], form: ocf.form, filed: ocf.filed > capex.filed ? ocf.filed : capex.filed, derivation: ocf.derivation, pairs,
    ...(ocf.parts && { uncertainty: ocf.uncertainty + capex.uncertainty }) });
}

const TEN_K = /^10-K(\/A)?$/;
/** Empty capital expenditures beside a full investment line: the statement prints aircraft, equipment for rent or building work in rows of their own. */
const PART_ONLY = /^(part-of-the-purchases|only-aircraft-rental-or-real-estate-purchases-on-statement)$/;

/**
 * The newest admissible version of one figure: of all filings that report the period, those of the newest filing day decide; a
 * later filing beats an earlier one (restatement), two figures of that same day contradict each other and leave it empty.
 */
function newestVersion(facts, concept, unit, derivation, signed = true) {
  if (!facts.length) return null;
  const day = facts.map((f) => f.filed).sort().pop(), last = facts.filter((f) => f.filed === day).sort((a, b) => (a.accn < b.accn ? 1 : a.accn > b.accn ? -1 : a.val - b.val));
  const other = last.find((f) => disagree(f.val, last[0].val));
  if (other) return empty('two-figures-on-one-filing-day', { concept, other: [last[0].val, other.val], accn: last[0].accn });
  // The exact opposite is no restatement but a sign lost in one of the filings. The newest one is believed only when more filings give its sign
  // than the other (Forestar, Hecla); one filing alone turned the operating cash flow of Edgewell and the operating income of Onto.
  const giving = (val) => new Set(facts.filter((x) => x.val === val).map((x) => x.accn)).size, turned = last[0].val ? giving(-last[0].val) : 0;
  // In a line that cannot be negative the positive one is right, and the negative one is refused by the callers.
  if (signed && turned && turned >= giving(last[0].val)) return empty('sign-differs-between-filings', { concept, other: [last[0].val, -last[0].val], accn: last[0].accn });
  const f = last[0], first = facts.reduce((a, x) => (x.filed < a.filed ? x : a));
  return { value: f.val, ...(f.start && { start: f.start }), end: f.end, ...(f.start && { days: periodDays(f) }), unit, concept, accn: f.accn, form: f.form, filed: f.filed, derivation,
    ...(disagree(first.val, f.val) && { restated: { from: first.val, accn: first.accn, filed: first.filed } }) };
}

/** Reads one table (years or balance dates): `rowsAt(concept, end)` gives the facts of that period. */
function tableReader(ctx, rowsAt, derivation) {
  const { unit, docs, reports } = ctx;
  return {
    line(name, { order, named, sum, alternatives }, end, forms) {
      if (ctx.open.printed) return ctx.open.printed.newest(name, end, forms, derivation) || empty(docs.some((d) => near(d.end, end) && forms.test(d.form)) || !reports.some((x) => near(x.reportDate, end) && forms.test(x.form)) ? 'not-in-later-filings' : 'filing-not-in-companyfacts');
      const here = docs.filter((d) => near(d.end, end) && forms.test(d.form));
      const cells = order.map((c) => newestVersion(rowsAt(c, end), c, unit, derivation, MAY_BE_NEGATIVE.has(name))).filter(Boolean);
      let cell = cells.reduce((a, c) => (!a || (has(a) && has(c) && c.filed > a.filed) ? c : a), null); // newest filing first, then the fixed order
      if (cell && alternatives && has(cell)) {
        const rival = cells.find((c) => c !== cell && has(c) && c.accn === cell.accn && !same(c.value, cell.value));
        if (rival) return empty('two-lines-side-by-side', { other: [cell, rival].map((c) => ({ concept: c.concept, value: c.value })) });
      }
      if (!cell && sum) {
        const parts = sum.map((c) => newestVersion(rowsAt(c, end), c, unit, derivation, MAY_BE_NEGATIVE.has(name)));
        if (parts.every(has) && parts.every((c) => c.accn === parts[0].accn && c.start === parts[0].start && c.end === parts[0].end && c.value >= 0))
          cell = { ...parts[0], value: parts.reduce((a, c) => a + c.value, 0), concept: sum.join(' + '), derivation: 'sum-of-two-lines', restated: undefined };
      }
      if (cell) return has(cell) && cell.value < 0 && !MAY_BE_NEGATIVE.has(name) ? empty('negative', { concept: cell.concept, other: [cell.value] }) : cell;
      if (!here.length) return empty(reports.some((x) => near(x.reportDate, end) && forms.test(x.form)) ? 'filing-not-in-companyfacts' : 'not-in-later-filings');
      const other = named.find((c) => rowsAt(c, end).length);
      return other ? empty('only-other-concept:' + other) : empty('not-in-filing');
    },
  };
}

/** Whether a share count fits the printed earnings per share; a count filed in thousands does not. null: nothing to check with. */
function sharesFitEps(open, unit, cell) {
  const of = (c, u) => open.facts(c, u).filter((f) => f.accn === cell.accn && f.start === cell.start && f.end === cell.end).map((f) => f.val)[0];
  const eps = of(EPS, unit + '/shares') ?? of('EarningsPerShareBasicAndDiluted', unit + '/shares') ?? of('IncomeLossFromContinuingOperationsPerDilutedShare', unit + '/shares');
  const income = ['NetIncomeLossAvailableToCommonStockholdersDiluted', 'NetIncomeLossAvailableToCommonStockholdersBasic', 'NetIncomeLoss', 'ProfitLoss'].map((c) => of(c, unit)).find(Number.isFinite);
  if (!Number.isFinite(eps) || !Number.isFinite(income) || Math.abs(eps) < 0.05 || income === 0) return null;
  const k = Math.abs(income) / (Math.abs(eps) * cell.value);
  return k < 30 && k > 1 / 30;
}

/** Fiscal years from 10-K filings, newest first; the newest filed year stands on top even when it cannot be read. */
function buildYears(ctx) {
  const { open, unit, docs, sic, spans, reports, asOf, depth } = ctx, oldest = addDays(asOf, -depth.lookbackDays), memo = new Map();
  const annual = (concept, u = unit) => {
    const key = concept + '|' + u;
    if (!memo.has(key)) memo.set(key, open.facts(concept, u).filter((f) => f.start && TEN_K.test(f.form) && isAnnualPoint(f)));
    return memo.get(key);
  };
  const ends = [];
  for (const e of [...docs.filter((d) => TEN_K.test(d.form)).map((d) => d.end), ...reports.filter((x) => TEN_K.test(x.form)).map((x) => x.reportDate),
    ...['NetIncomeLoss', 'ProfitLoss', 'NetCashProvidedByUsedInOperatingActivities', ...REVENUE_ORDER].flatMap((c) => annual(c).map((f) => f.end))].sort().reverse()) if (e >= oldest && !ends.some((x) => near(x, e))) ends.push(e);
  const at = (concept, end) => annual(concept).filter((f) => near(f.end, end)), table = tableReader(ctx, at, 'reported-year');
  const printed = !!open.printed;
  const revenue = (end) => {
    if (printed) return table.line('revenue', {}, end, TEN_K);
    // The newest filing that names any total of this year decides; an older filing never answers for it.
    const found = REVENUE_ORDER.map((c) => newestVersion(at(c, end), c, unit, 'reported-year')).filter(Boolean);
    if (!found.length) return table.line('revenue', { order: [], named: [...OTHER_TOTALS, ...OUTSIDE_CONTRACTS] }, end, TEN_K);
    const contradiction = found.find((c) => !has(c));
    if (contradiction) return contradiction;
    const day = found.map((c) => c.filed).sort().pop(), rejected = [], total = [];
    for (const cell of found.filter((c) => c.filed === day)) {
      const v = judgeRevenue(cell.concept, spans(cell.accn, cell.end), sic);
      if (v.state !== 'total') rejected.push({ concept: cell.concept, value: cell.value, why: v.state + ':' + v.why });
      else total.push(cell.value < 0 ? empty('negative-revenue', { concept: cell.concept }) : { ...cell, proof: v.proof || 'sole-total' });
    }
    if (!total.length) return empty('no-proven-total:' + rejected[0].why, { rejected });
    const values = total.filter(has).map((c) => c.value);
    if (values.some((v) => !same(v, values[0]))) return empty('two-totals', { other: total.filter(has).map((c) => ({ concept: c.concept, value: c.value })) });
    return total[0];
  };
  const shares = (end) => {
    if (printed) { const cell = table.line('dilutedShares', {}, end, TEN_K); return !has(cell) ? cell : !(cell.value > 0) ? empty('not-positive', { concept: cell.concept }) : sharesFitEps(open, unit, cell) === false ? empty('shares-do-not-fit-earnings-per-share', { concept: cell.concept, other: [cell.value] }) : cell; }
    for (const concept of DILUTED) {
      const cell = newestVersion(annual(concept, 'shares').filter((f) => near(f.end, end)), concept, 'shares', 'reported-year');
      if (!cell) continue;
      if (!has(cell)) return cell;
      if (!(cell.value > 0)) return empty('not-positive', { concept });
      return sharesFitEps(open, unit, cell) === false ? empty('shares-do-not-fit-earnings-per-share', { concept, other: [cell.value] }) : cell;
    }
    return table.line('dilutedShares', { order: [], named: [] }, end, TEN_K);
  };
  return ends.slice(0, depth.years).map((end) => {
    const row = { end, revenue: revenue(end) };
    for (const name of Object.keys(LINES)) row[name] = table.line(name, LINES[name], end, TEN_K);
    row.grossProfit = printedOrCalculated(ctx, row.grossProfit, row.revenue, () => table.line('costOfRevenue', {}, end, TEN_K));
    for (const name of Object.keys(YEAR_LINES)) row[name] = table.line(name, YEAR_LINES[name], end, TEN_K);
    if (printed) for (const name of ['investment', 'propertyPurchases']) row[name] = table.line(name, {}, end, TEN_K);
    row.netIncome = parentIncome(row.netIncome, spans);
    row.operatingIncome = provenOperatingIncome(row.operatingIncome, ctx);
    row.dilutedShares = shares(end);
    nameWithdrawn(open, unit, row);
    row.freeCashFlow = pairedCashFlow(open, unit, row.operatingCashFlow, row.investment || row.capex);
    const sign = printed && amount(row.freeCashFlow) === null && provenSign(unit, [cashFlowEnds(open, unit, (name) => table.line(name, {}, end, TEN_K))]);
    if (sign) row.freeCashFlowSign = sign;
    if (has(row.revenue) && has(row.grossProfit) && row.grossProfit.value > row.revenue.value && !same(row.grossProfit.value, row.revenue.value)) row.grossProfit = empty('gross-profit-larger-than-revenue');
    if (printed && amount(row.grossProfit) !== null && amount(row.grossProfit) !== 0 && amount(row.grossProfit) === amount(row.operatingIncome)) row.grossProfit = empty('equals-operating-income', { concept: 'GrossProfit' });
    row.ebitda = ebitda(row.operatingIncome, row.depreciationAmortization);
    return row;
  });
}

/** Balance dates of all filings of the quarters read, newest first, each checked against assets = liabilities + equity. */
function buildBalance(ctx) {
  const { open, unit, docs, reports, asOf, depth } = ctx, oldest = addDays(asOf, -depth.lookbackDays), ends = [];
  const at = (concept, end) => open.facts(concept, unit).filter((f) => !f.start && near(f.end, end)), table = tableReader(ctx, at, 'reported-date');
  for (const e of [...docs.map((d) => d.end), ...reports.map((x) => x.reportDate)].sort().reverse()) if (e >= oldest && !ends.some((x) => near(x, e))) ends.push(e);
  const fiscal = [...docs, ...reports.map((x) => ({ form: x.form, end: x.reportDate }))].filter((d) => TEN_K.test(d.form)).map((d) => d.end);
  const isYearEnd = (e) => fiscal.some((x) => near(x, e));
  return ends.filter((e, i) => i < MAX_QUARTERS || isYearEnd(e)).map((end) => {
    const row = { end, yearEnd: isYearEnd(end) };
    for (const name of Object.keys(BALANCE_LINES)) row[name] = table.line(name, BALANCE_LINES[name], end, FORMS);
    if (open.printed) open.printed.correctedTotals(row);
    nameWithdrawn(open, unit, row);
    row.totalDebt = checkedDebt(row);
    row.check = checkBalance(open, unit, row);
    if (row.check === 'liabilities-and-equity-do-not-add-up') for (const k of ['liabilities', 'equity']) if (has(row[k])) row[k] = empty('assets-differ-from-liabilities-and-equity', { concept: row[k].concept, other: [row[k].value] });
    if (row.check === 'assets-differ-from-the-other-side') for (const k of ['assets', 'liabilities', 'equity']) if (has(row[k])) row[k] = empty(row.check, { concept: row[k].concept, other: [row[k].value] });
    if (has(row.assets)) for (const k of ['cash', 'currentAssets', 'receivables', 'netPPE', 'shortTermInvestments']) if (has(row[k]) && row[k].accn === row.assets.accn && row[k].value > row.assets.value && !same(row[k].value, row.assets.value)) row[k] = empty('larger-than-assets', { concept: row[k].concept, other: [row[k].value] });
    if (open.printed) open.printed.holdAgainstLaterParts(row);
    return row;
  });
}

/**
 * The total debt, if it is the sum of the parts the record shows; a part refused or taken from another filing refuses the total.
 * @param {object} row Row of one balance date with the debt lines as cells.
 * @returns {object} The cell of the total: unchanged, or empty with the reason.
 */
function checkedDebt({ totalDebt: total, longTermDebtNoncurrent: long, debtCurrent: now, longTermDebtTotal: all, shortTermBorrowings: short }) {
  if (!has(total)) return total;
  const refuse = (reason, ...other) => empty(reason, { concept: total.concept, other: [total.value, ...other] });
  // A sheet without a current part prints no such parts: there the total is every loan row, never less than its long-term ones.
  if ([long, now].every((c) => c.reason === 'balance-sheet-without-a-current-part')) return has(all) && (all.accn !== total.accn || all.value > total.value) ? refuse('debt-parts-do-not-add-up', all.value) : total;
  if (![long, now].every((c) => has(c) && c.accn === total.accn)) return refuse('debt-parts-from-two-filings');
  if (!same(long.value + now.value, total.value)) return refuse('debt-parts-do-not-add-up', long.value + now.value);
  // Cut the other way, by the kind of loan, the parts give the same total (Vulcan, AMD).
  const cut = has(all) && (has(short) || short.reason === 'not-on-statement') ? all.value + (has(short) ? short.value : 0) : total.value;
  return same(cut, total.value) ? total : refuse('debt-parts-do-not-add-up', cut);
}

/** Assets against liabilities plus equity inside the filing the assets come from, with minorities and temporary equity where filed. */
function checkBalance(open, unit, row) {
  if (!has(row.assets)) return 'no-assets';
  const { accn, end, value: assets } = row.assets;
  const of = (c) => open.facts(c, unit).filter((f) => f.accn === accn && f.end === end && !f.start).map((f) => f.val)[0];
  const other = of('LiabilitiesAndStockholdersEquity'), liabilities = of('Liabilities');
  if (Number.isFinite(other) && !same(other, assets)) return 'assets-differ-from-the-other-side';
  if (!Number.isFinite(liabilities)) return Number.isFinite(other) ? 'only-the-total-of-the-other-side' : 'not-checkable';
  const parent = of('StockholdersEquity'), all = of(EQUITY_ALL), minority = of('MinorityInterest');
  const equity = [all, parent, Number.isFinite(parent) && Number.isFinite(minority) ? parent + minority : undefined, of('PartnersCapital'), of('MembersEquity')].filter(Number.isFinite);
  if (!equity.length) return 'not-checkable';
  const temporary = TEMPORARY_EQUITY.map(of).filter((v) => Number.isFinite(v) && v !== 0), extra = [0, ...temporary, temporary.reduce((a, v) => a + v, 0)];
  for (const a of temporary) for (const b of temporary) if (a !== b) extra.push(a + b);
  if (equity.some((e) => extra.some((t) => same(liabilities + e + t, assets)))) return 'adds-up';
  // A rest between liabilities plus equity and assets can only be a line between them that companyfacts does not carry.
  return 'liabilities-and-equity-do-not-add-up';
}

/**
 * The four quarters of a fiscal year against the year: more than 1 % (and more than rounding) apart, the older basis or both are
 * emptied in place. The derivation already leaves most such quarters open; this is the second line of defence.
 * @param {object[]} years Rows of fiscal years. @param {object[]} quarters Rows of quarters, newest first.
 * @returns {Array<{name: string, end: string, year: number, sum: number}>} The failed sums.
 */
function checkYearSums(years, quarters) {
  const NAMES = ['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'operatingCashFlow', 'capex'], failed = [];
  for (const y of years) for (const name of NAMES) {
    const year = y[name];
    if (!has(year)) continue;
    const i = quarters.findIndex((q) => near(q.end, y.end)), four = i < 0 ? [] : quarters.slice(i, i + 4);
    if (four.length < 4 || four.some((q) => amount(q[name]) === null) || !near(addDays(four[3][name].start, -1), addDays(year.start, -1))) continue;
    const sum = four.reduce((a, q) => a + amount(q[name]), 0), size = Math.max(Math.abs(year.value), ...four.map((q) => Math.abs(amount(q[name]))));
    if (Math.abs(sum - year.value) <= Math.max(0.01 * size, sumUncertainty(four.map((q) => q[name])))) { year.quarters = 'add-up'; continue; }
    failed.push({ name, end: y.end, year: year.value, sum });
    for (const q of four) q[name] = empty(year.restated ? 'year-restated-after-the-quarters' : 'quarters-do-not-add-up-to-the-year', { concept: q[name].concept, other: [amount(q[name])] });
    if (!year.restated) y[name] = empty('quarters-do-not-add-up-to-the-year', { concept: year.concept, other: [year.value, sum] });
  }
  // A calculated gross profit falls with the revenue it was taken from.
  for (const r of [...years, ...quarters]) if (r.grossProfit?.calculated && amount(r.revenue) === null) r.grossProfit = empty('revenue:' + r.revenue.reason);
  return failed;
}

const NEAR_YEAR = 0.8;
/**
 * Quarters whose revenue comes near that of a whole year: the year they belong to, or the nearest one with a figure. Growth and single payments make
 * most of them, so they are listed for a reader. One pattern is refused: a quarter printed only in an annual report that prints no such line for the
 * year itself is that year under the dates of its last quarter (L3Harris 2025); then every line the report prints for the quarter falls.
 * @param {object[]} quarters Quarter rows, newest first; refused cells are emptied in place. @param {object[]} years Year rows, newest first.
 * @param {function(object): boolean} [printsYear] Whether the annual report behind a quarter's cell prints the line for its year too, even where that figure could not be taken.
 * @returns {Array<{end: string, value: number, year: string, yearValue: number, refused: boolean}>}
 */
function quartersNearYear(quarters, years, printsYear = () => false) {
  const known = years.filter((y) => has(y.revenue) && y.revenue.value > 0), out = [];
  for (const q of quarters) {
    const c = q.revenue;
    if (!has(c) || !(c.value > 0)) continue;
    const own = known.find((y) => dayNo(y.end) >= dayNo(q.end) - END_TOL_DAYS && dayNo(y.end) - dayNo(q.end) < 330), y = own || [...known].sort((a, b) => Math.abs(dayNo(a.end) - dayNo(q.end)) - Math.abs(dayNo(b.end) - dayNo(q.end)))[0];
    if (!y || c.value < NEAR_YEAR * y.revenue.value) continue;
    const refused = !own && c.derivation === 'reported-3M' && TEN_K.test(c.form) && !printsYear(c);
    out.push({ end: q.end, value: c.value, year: y.end, yearValue: y.revenue.value, refused });
    if (refused) for (const [name, cell] of Object.entries(q)) if (has(cell) && (cell.from || cell.derivation) === 'reported-3M' && cell.accn === c.accn) q[name] = empty('quarter-as-large-as-a-year', { concept: cell.concept, other: [cell.value] });
  }
  return out;
}

const FLOWS = Object.freeze(['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'operatingCashFlow', 'capex', 'freeCashFlow', 'depreciationAmortization']);

/** Rounding uncertainty of a sum of quarters: a cumulative figure added in one quarter and taken off in the next cancels out. */
function sumUncertainty(all) {
  const cells = all.flatMap((c) => c.terms || [c]); // a calculated gross profit is rounded as its revenue and its cost are
  const left = new Map(), step = Math.max(0, ...cells.map((c) => c.step || 0));
  const add = (p, k) => { const key = p.start + '|' + p.end + '|' + p.val; left.set(key, (left.get(key) || 0) + k); };
  for (const c of cells) if (c.parts) c.parts.forEach((p, i) => add(p, i ? -1 : 1)); else add({ start: c.start, end: c.end, val: c.value }, 1);
  return 0.5 * step * [...left.values()].reduce((a, k) => a + Math.abs(k), 0);
}

/** Sum of four adjoining quarters, or the reason why there is none. */
function twelveMonths(quarters, name, from = 0) {
  const rows = quarters.slice(from, from + 4);
  if (rows.length < 4) return empty('fewer-than-four-quarters');
  const bad = rows.findIndex((r) => amount(r[name]) === null);
  if (bad >= 0) return empty('quarter-' + (from + bad + 1) + ':' + rows[bad][name].reason);
  const cells = rows.map((r) => r[name]);
  for (let i = 0; i < 3; i++) { const gap = dayNo(cells[i].start) - dayNo(cells[i + 1].end); if (gap < 0 || gap > END_TOL_DAYS) return empty('quarters-do-not-adjoin'); }
  // A quarter the newest filing prints against older ones speaks against the quarters before it: they stand as filed then, but no sum may join the two versions (Digital Turbine, Compass Diversified). A printed year joins nothing: the bare sum goes along only for its check (BitMine).
  const parts = name === 'freeCashFlow' ? (r) => [r.freeCashFlow, r.operatingCashFlow, r.investment || r.capex] : (r) => [r[name]], late = rows.findIndex((r, i) => i < 3 && parts(r).some((c) => c?.settledByNewestFiling));
  if (late >= 0) return empty('quarter-' + (from + late + 2) + ':later-filing-gives-another-sum', { derived: cells.reduce((a, c) => a + amount(c), 0) });
  const uncertainty = name === 'freeCashFlow' ? sumUncertainty(rows.map((r) => r.operatingCashFlow)) + sumUncertainty(rows.map((r) => r.investment || r.capex)) : sumUncertainty(cells);
  return tooRough({ value: cells.reduce((a, c) => a + amount(c), 0), start: cells[3].start, end: cells[0].end, unit: cells[0].unit, derivation: 'sum-of-four-quarters', ...(cells.some((c) => c.calculated) && { calculated: true }), accns: [...new Set(cells.map((c) => c.accn))], ...(uncertainty && { uncertainty }) }, MAX_ROUNDING_SHARE_SUM);
}

/** The row one year before a row, by filed ends (52/53-week years move an end by up to ten days). */
const yearAgo = (rows, i) => rows.find((r, k) => k > i && Math.abs(dayNo(rows[i].end) - dayNo(r.end) - 365) <= 10) || null;

/** Percentage change against the year before; only between positive figures of one unit and of comparable length. */
function growth(now, ago) {
  if (!has(now)) return empty('current:' + now.reason);
  if (!ago) return empty('no-year-ago-period');
  if (!has(ago)) return empty('year-ago:' + ago.reason);
  if (now.unit !== ago.unit) return empty('units-differ');
  if (!(now.value > 0 && ago.value > 0)) return empty('not-positive');
  if (Math.abs((now.days || 0) - (ago.days || 0)) > 7) return empty('durations-differ');
  // How many points the rounding of derived figures can move this rate (0: both are printed).
  const points = ((now.uncertainty || 0) / ago.value + (ago.uncertainty || 0) * now.value / ago.value ** 2) * 100;
  return { value: (now.value / ago.value - 1) * 100, ...(points && { uncertainty: points }), start: now.start, end: now.end, priorEnd: ago.end, unit: '%', derivation: 'against-year-ago', accns: [...new Set([now.accn, ago.accn])],
    ...((now.days || 0) !== (ago.days || 0) && Math.abs(now.days - ago.days) > 3 && { extraWeek: true }) };
}

/** Reason of an empty quarter that filings give in different versions. */
const TWO_VERSIONS = /^restatement-conflict:/;

/**
 * One filing alone, for the reader: its facts, its printed statements and its line in the filing list.
 * @param {object} companyfacts SEC companyfacts of one CIK. @param {string} accn The filing. @param {object} options As officialStatements, with filings and prints.
 * @returns {object[]} [companyfacts, options] with nothing of any other filing; the options that speak of the firm stay.
 */
function onlyFiling(companyfacts, accn, { filings, prints, ...rest }) {
  const gaap = {};
  for (const [concept, node] of Object.entries(companyfacts.facts['us-gaap'] || {})) {
    const units = Object.entries(node.units || {}).map(([u, rows]) => [u, rows.filter((f) => f.accn === accn)]).filter(([, rows]) => rows.length);
    if (units.length) gaap[concept] = { ...node, units: Object.fromEntries(units) };
  }
  return [{ ...companyfacts, facts: { 'us-gaap': gaap } }, { ...rest, filings: filings.filter((f) => f.accn === accn), prints: { [accn]: prints[accn] } }];
}

/**
 * Revenue a year before as the newest report prints it beside its own quarter, where the series leaves that quarter empty because filings give it in
 * two versions. One filing never mixes two versions, so its two columns are one basis; the reader runs over that filing alone. A report or correction
 * received on its day or later may have changed the quarter again: then, or without the list of filings, there is no comparison. An amount so small
 * that its printed rounding exceeds the limit of a derived quarter, or none at all, gives none either. Both columns are one row: one label and one concept. For growth alone, never for a sum or the series.
 * @param {object[]} quarters The series, newest first.
 * @param {function(string): object[]} readAlone The series out of one filing alone, by filing number.
 * @param {{asOf: string, newest: object, filings: (object[]|undefined), tolOf: function(object): number}} options newest is the newest report, tolOf is half the printed unit behind a cell.
 * @returns {{start: string, end: string, revenue: object}|null} The column as a cell of its own, or null.
 */
function ownComparison(quarters, readAlone, { asOf, newest, filings, tolOf }) {
  const now = quarters[0]?.revenue, ago = yearAgo(quarters, 0);
  if (!has(now) || now.derivation !== 'reported-3M' || now.accn !== newest.accn || !ago || !TWO_VERSIONS.test(ago.revenue.reason || '') || !Array.isArray(filings)) return null;
  if (filings.some((f) => /^10-[QK]/.test(f.form || '') && f.accn !== now.accn && f.filed >= now.filed && effectiveDay(f.filed) <= asOf)) return null;
  const alone = readAlone(now.accn), own = alone[0]?.revenue, cell = alone.length ? yearAgo(alone, 0)?.revenue : null;
  if (!has(own) || own.derivation !== 'reported-3M' || own.value !== now.value || own.start !== now.start || own.end !== now.end || own.label !== now.label) return null;
  if (!has(cell) || cell.derivation !== 'reported-3M' || cell.accn !== now.accn || cell.label !== now.label || cell.concept !== now.concept || !near(cell.end, ago.end) || tolOf(now) > MAX_ROUNDING_SHARE * cell.value) return null;
  return { start: cell.start, end: cell.end, revenue: cell };
}

/** Growth between the two columns of one filing: a word of its own and both columns, so no reader takes the old one for a quarter of the series. */
function growthInOneFiling(now, ago) {
  const g = growth(now, ago), column = ({ start, end, accn, value }) => ({ start, end, accn, val: value });
  return has(g) ? { ...g, derivation: 'against-own-comparison', parts: [column(now), column(ago)] } : g;
}

/** One line in percent of another of the same period. */
function ratio(part, whole) {
  if (!has(whole)) return empty('revenue:' + whole.reason);
  if (!has(part)) return empty(part.reason);
  if (!(whole.value > 0)) return empty('revenue-not-positive');
  if (part.start !== whole.start || part.end !== whole.end || part.unit !== whole.unit) return empty('periods-differ');
  return { value: part.value / whole.value * 100, start: whole.start, end: whole.end, unit: '%', derivation: 'ratio', ...(part.calculated && { calculated: true }) };
}
/** Operating income plus depreciation and amortisation of the same period. */
function ebitda(oi, da) {
  if (!has(oi)) return empty('operating-income:' + oi.reason);
  if (!has(da)) return empty('depreciation:' + da.reason);
  if (oi.start !== da.start || oi.end !== da.end || oi.unit !== da.unit) return empty('periods-differ');
  return { value: oi.value + da.value, start: oi.start, end: oi.end, unit: oi.unit, derivation: 'operating-income-plus-depreciation' };
}

/**
 * The newest 10-Q and the newest 10-K of a firm that carry statements, whose printed pages the face check reads.
 * @param {object} companyfacts SEC companyfacts of one CIK. @param {{asOf: string, withdrawn?: {rules: object[]}, lookbackDays?: number}} options Data day, result of withdrawnStatements, another depth.
 * @returns {{quarter: (object|null), year: (object|null), all: object[]}} Each with accn, form, filed and end; all names every filing with statements, newest first.
 */
function newestReports(companyfacts, { asOf, withdrawn, lookbackDays }) {
  const docs = companyfacts?.facts ? readDocs(openFacts(companyfacts, asOf, withdrawn?.rules, lookbackDays)) : [];
  return { quarter: docs.find((d) => !TEN_K.test(d.form)) || null, year: docs.find((d) => TEN_K.test(d.form)) || null, all: docs };
}

/**
 * The revenue figures of one reading only: where filings print sales before and after a tax, an interest expense or other income, all periods follow
 * the newest filing, and growth never crosses two of them. A figure printed under another name counts when both filings give one period the same
 * amount to the unit; then the row of that name counts in all columns of its filing.
 * @param {object[]} rows Rows of lineFacts for the revenue. @param {object[]} docs Filings, newest first. @returns {object[]} The rows that stay.
 */
function oneDefinition(rows, docs) {
  // Where other income was left out of one total, a total that names it without printing its rows is another reading (Range Resources).
  const apart = rows.some((r) => r.proof === 'operating-revenue-rows'), of = (r) => r.definition || (apart && r.unsplit ? 'with-other-income' : null);
  if (!rows.some(of)) return rows;
  const at = new Map(docs.map((d, i) => [d.accn, i])), first = [...rows].sort((a, b) => at.get(a.accn) - at.get(b.accn) || (a.end < b.end ? 1 : a.end > b.end ? -1 : 0))[0], is = (r, d) => of(r) === d || (d && r.implied === d);
  const want = of(first) || (first.implied && rows.some((r) => r.definition === first.implied) ? first.implied : null), kept = new Set(rows.filter((r) => is(r, want)));
  const bridged = (r) => [...kept].some((k) => (k.start === r.start && k.end === r.end && k.val === r.val) || (k.accn === r.accn && k.label === r.label && (!of(r) || of(k) === of(r))));
  for (let more = true; more;) { more = false; for (const r of rows) if (!kept.has(r) && bridged(r)) { kept.add(r); more = true; } }
  return rows.filter((r) => kept.has(r));
}

/** Refusals of one statement that say what the cost of the firm is, not only that this statement could not be read. */
const AGAINST_COST = /^(cost-of-revenue-leaves-costs-out|depreciation-or-amortization-printed-apart|other-costs-beside-the-cost-of-revenue|costs-above-the-cost-of-revenue|cost-of-goods-or-services-only|only-part-of-the-cost-of-revenue-on-statement|cost-of-revenue-under-another-name|total-cost-holds-overhead|revenue-holds-(finance|other)-income)$/;
/** Revenue that is filed as not coming from customers (Western Union: 171.1 of 4,050.7). Up to one percent of the revenue it stays below the limit that holds for rounding (Alphabet's hedges). */
const NOT_FROM_CUSTOMERS = /^RevenueNotFromContractWithCustomer(Other)?$/, SMALL_PART = 0.01;
/** Revenue from customers. Filed beside a larger total it leaves the same gap without naming it (Universal: 2,885.1 of 2,924.5). */
const FROM_CUSTOMERS = /^RevenueFromContractWithCustomer(Ex|In)cludingAssessedTax$/;
/** Names of one amount: a total of revenue, whose rows a data set may leave out, and plain sales. */
const REVENUE_TOTAL = /^total (net )?(operating )?revenues?\b/i, SALES_ONLY = /^(total )?(net )?sales\b(?!.*\b(revenues?|other)\b)/i;
/** Refusals of the firm that rest on the name of an amount, on what is filed beside it or on a page that was not read: they say nothing against a printed gross profit. */
const FIRM_ONLY = /^(another-filing:cost-of-revenue-under-another-name|page-with-the-parts-of-the-revenue-not-read|revenue-total-called-sales-elsewhere|revenue-not-from-customers)$/;
/** Loans to the buyers that the firm sells on: their income can be in a revenue that no page divides (D.R. Horton). */
const LOANS_SOLD = /^(GainLossOnSalesOfLoansNet|(PaymentsForOriginationOf|ProceedsFromSaleOf|IncreaseDecreaseIn)MortgageLoansHeldForSale|PaymentsForOriginationOfLoansHeldForSale)$/;

/**
 * Why no cost of revenue of a firm may give a gross profit although single statements would allow it, or since when its costs are cut as today.
 * What speaks against the cost itself is asked first and FIRM_ONLY last, so the answer never depends on the order of the filings (Applied Digital: "Services
 * cost of revenue" in the newest, depreciation printed apart in an older one).
 * @returns {{reason: ?string, since: string}} reason: nothing counts; since: day of the last filing that prints another cost for a period than a filing before it.
 */
function costRefusal({ costOfRevenue: costs = [], revenue = [], grossProfit = [] }, docs, why, prints, gaap) {
  const all = { reason: null, since: '' }, no = (reason) => ({ ...all, reason });
  let renamed = null;
  if (!costs.length) return all;
  const sales = (f) => revenue.find((x) => x.accn === f.accn && x.start === f.start && x.end === f.end), room = (...f) => f.reduce((a, x) => a + x.tol, 0) + 1.5 * Math.max(...f.map((x) => (Number.isInteger(x.val) ? Math.min(roundingStep(x.val), 1e6) : 0))), same = (a, b) => a.start === b.start && a.end === b.end;
  // The revenue may be restated in between; a gross profit that moved with it is another one all the same (Maravai).
  for (const g of grossProfit) for (const c of costs) { const r = same(c, g) && sales(c); if (r && Math.abs(r.val - c.val - g.val) > room(r, c, g)) return no('printed-gross-profit-is-another'); }
  for (const d of docs) if (why.has(d.accn)) for (const key of new Set(prints[d.accn].flatMap((x) => (/^(income|comprehensive)$/.test(x.kind) ? x.rows.flatMap((r) => Object.keys(r.values)) : [])))) {
    const { reason } = /\|(3|6|9|12)$/.test(key) ? why.get(d.accn)('costOfRevenue', key) : {};
    if (!AGAINST_COST.test(reason)) continue;
    if (!FIRM_ONLY.test('another-filing:' + reason)) return no('another-filing:' + reason);
    renamed = 'another-filing:' + reason;
  }
  const filed = new Set(docs.map((d) => d.accn)), divides = docs.some((d) => (prints[d.accn] || []).some((x) => x.divided?.some((p) => /ProductOrService|BusinessSegments/.test(p.axis) && revenue.some((r) => p.concept === 'us-gaap:' + r.concept))));
  if (!divides && Object.entries(gaap).some(([c, node]) => LOANS_SOLD.test(c) && Object.values(node.units || {}).some((l) => l.some((f) => f.val && filed.has(f.accn))))) return no('revenue-may-hold-income-from-loans');
  for (const a of costs) for (const b of costs) if (a.filed < b.filed && b.filed > all.since && same(a, b) && Math.abs(a.val - b.val) > room(a, b)) all.since = b.filed;
  if (renamed) return no(renamed);
  // A page beside the data set that could not be read may be the only one that shows what the revenue holds (ADP).
  if (docs.some((d) => prints[d.accn]?.some((x) => x.partsNotRead))) return no('page-with-the-parts-of-the-revenue-not-read');
  // Target printed 107,412 for 2023 as "Total revenue" (0000027419-24-000032) and later as "Net sales": the total held more than sales, its rows are not in the set.
  if (revenue.some((a) => REVENUE_TOTAL.test(a.label) && revenue.some((b) => b.accn !== a.accn && same(a, b) && a.val === b.val && SALES_ONLY.test(b.label)))) return no('revenue-total-called-sales-elsewhere');
  // Named as such, or as what a total holds beyond the revenue from customers of the same filing and period. Where the total itself is filed as revenue
  // from customers, the other concept differs by a tax only.
  const amounts = (names) => Object.entries(gaap).flatMap(([c, node]) => (names.test(c) ? Object.values(node.units || {}).flat() : [])), large = (part, r) => Math.abs(part) > SMALL_PART * Math.abs(r.val);
  const outside = amounts(NOT_FROM_CUSTOMERS), customers = amounts(FROM_CUSTOMERS), beside = (list, r) => list.filter((f) => f.accn === r.accn && same(f, r));
  if (revenue.some((r) => beside(outside, r).some((f) => large(f.val, r)) || (!FROM_CUSTOMERS.test(r.concept) && beside(customers, r).length && beside(customers, r).every((f) => large(r.val - f.val, r))))) return no('revenue-not-from-customers');
  return all;
}

/**
 * The printed statements behind every figure (plan 4.1): the lines of each filing as rows of their own, '@' in front of the line name.
 * What no printed statement shows never enters a series.
 */
function openPrinted(open, unit, docs, prints, readings, rules, sic, withdrawnDocs) {
  const byDoc = new Map(docs.map((d) => [d.accn, new Map()])), lines = {}, why = new Map(), tolOf = new Map(), cache = new Map(), gone = new Map(), known = new Map(docs.map((d) => [d.accn, d]));
  for (const [concept, node] of Object.entries(open.gaap)) for (const u of [unit, 'shares']) for (const f of node.units?.[u] || []) { const m = byDoc.get(f.accn); if (m) { const k = (u === 'shares' ? '#shares' : '') + concept; (m.get(k) || m.set(k, []).get(k)).push(f); } }
  for (const d of docs) {
    if (!prints[d.accn]) continue;
    const r = lineFacts(d, prints[d.accn], byDoc.get(d.accn), readings, unit, sic, open.ownNames);
    why.set(d.accn, r.why); tolOf.set(d.accn, r.tolOf);
    for (const [name, rows] of Object.entries(r.facts)) (lines[name] ||= []).push(...rows);
  }
  if (lines.revenue) {
    const all = lines.revenue, kept = new Set(oneDefinition(all, docs)), other = new Map(all.filter((f) => !kept.has(f)).map((f) => [f.accn + '#' + keyOf(f), f]));
    lines.revenue = [...kept];
    if (other.size) for (const [accn, ask] of why) why.set(accn, (line, key) => { const f = line === 'revenue' && other.get(accn + '#' + key); return f ? { rows: null, reason: 'printed-only-under-another-definition', label: f.label } : ask(line, key); });
  }
  // The cost of revenue is one definition of the firm: a filing that speaks against it speaks for all (Neurocrine; the data sets carry no footnotes and
  // sometimes a shorter name), and once a later filing cuts the costs of a period otherwise, the older filings show another figure (Parker-Hannifin).
  const against = costRefusal(lines, docs, why, prints, open.gaap), costsRead = lines.costOfRevenue || [];
  if (against.reason || against.since) {
    const out = (d) => against.reason || (d.filed < against.since ? 'costs-cut-otherwise-by-a-later-filing' : null);
    lines.costOfRevenue = lines.costOfRevenue.filter((f) => !out(f));
    for (const [accn, ask] of why) { const reason = out(known.get(accn)); if (reason) why.set(accn, (line, key) => { const a = ask(line, key); return line === 'costOfRevenue' && a.rows ? { rows: null, reason, label: a.rows[0].label } : a; }); }
  }
  const rowsOf = (name) => {
    if (!cache.has(name)) { const all = lines[name] || [], out = rules.length ? all.filter((f) => rules.some((x) => withdrawnBy(x, f, all))) : [], dropped = new Set(out); gone.set(name, out); cache.set(name, dropped.size ? all.filter((f) => !dropped.has(f)) : all); }
    return cache.get(name);
  };
  const find = (name, f) => rowsOf(name).find((x) => x.accn === f.accn && x.start === f.start && x.end === f.end);
  /** Puts the filed concept and the printed label in the place of the line name. */
  const describe = (name, cell) => {
    const rows = (cell.parts || [cell]).map((p) => find(name, p)).filter(Boolean), one = rows[0];
    if (!one) return cell;
    return { ...cell, line: '@' + name, concept: one.concept, label: one.label, ...Object.fromEntries(['proof', 'definition', 'beside', 'hedging'].filter((k) => one[k]).map((k) => [k, one[k]])) };
  };
  const dayKey = (end) => columnMonths(end, 0), days = balanceDays(docs, prints, dayKey, withdrawnDocs);
  const because = (a) => empty(a.reason, { ...(a.label && { label: a.label }), ...(a.lines && { lines: a.lines }) });
  return {
    facts: rowsOf,
    /**
     * Whether a printed gross profit is what the newest filing with revenue and cost of its period gives, although the firm as a whole gets no calculated one for
     * one of FIRM_ONLY: the printed figure of an older filing stands all the same (Ziff Davis 2020).
     */
    statesGross(g) {
      if (!FIRM_ONLY.test(against.reason)) return false;
      const same = (f) => f.start === g.start && f.end === g.end, sales = (lines.revenue || []).filter(same).sort((a, b) => (a.filed < b.filed ? 1 : -1))[0], cost = sales && costsRead.find((f) => same(f) && f.accn === sales.accn);
      return !!cost && cost.filed >= against.since && Math.abs(sales.val - cost.val - g.val) <= sales.tol + cost.tol + g.tol;
    },
    withdrawn: (name) => { rowsOf(name); return gone.get(name); }, describe,
    rowsBehind: (cell) => Math.max(1, ...(cell.parts || [cell]).map((p) => find(String(cell.concept).slice(1), p)?.rows || 1)),
    /** Half the printed unit of every row behind a cell, added up. */
    tolBehind: (name, cell) => (cell.parts || [cell]).reduce((a, p) => a + (find(name, p)?.tol ?? 0.01), 0),
    /** The printed rows behind a cell that set receipts off against their payments; empty where none does. */
    netted: (name, cell) => (cell.parts || [cell]).map((p) => find(name, p)?.net).filter(Boolean).join(' + '),
    holds: (name, f) => rowsOf(name).some((x) => x.accn === f.accn && x.start === f.start && x.end === f.end && x.val === f.val),
    /** The reason when a filing prints the quarter itself but the figure there cannot be taken; a difference of longer periods must not bring it back. */
    refused(name, doc, parts = []) {
      // Cash flow statements print no quarter, but the sets carry the quarter's net income in them; and the amount filed as the parent's profit,
      // which proves a row named after common shareholders, can exist for the longer periods only (Alliant, Hawaiian Electric).
      // Where a longer period stands on its earnings per share alone, the quarter has to prove itself too (Gentherm).
      if (!INCOME_LINES.includes(name) || (name === 'netIncome' && !parts.some((p) => find(name, p)?.proof === 'earnings-per-share'))) return null;
      const x = why.get(doc.accn)?.(name, columnMonths(doc.end, 3));
      return x && !x.rows && !/^(period-not-on-statement|statement-not-read|year-printed-as-a-quarter)$/.test(x.reason) ? because(x) : null;
    },
    /**
     * The reason when a profit calculated from longer periods stands on earnings per share too loosely: what each period could hide adds up on a small quarter
     * (Antero Midstream, fourth quarter of 2025: 9 of 52 million).
     */
    loose(name, q) {
      const parts = q.parts?.length > 1 ? q.parts.map((p) => find(name, p)).filter(Boolean) : [], room = parts.reduce((s, p) => s + (p.room || 0), 0);
      return room > MOST_UNSEEN * Math.abs(q.val) ? empty('only-profit-before-minorities-on-statement', { label: parts[0].label }) : null;
    },
    /** Whether the filing behind a cell prints the line for a longer period with the same end, taken or not. */
    prints(name, cell, months) { const a = why.get(cell.accn)?.(name, columnMonths(cell.end, months)); return !!a && !!(a.rows || a.row); },
    /**
     * Whether a filing after those behind a quarter prints it, or a period it was calculated from, under the same concept with another amount
     * and that row could not be taken: then the older amount is disputed and no figure stands (CarGurus). A turned sign alone disputes nothing;
     * another amount is one beyond half the rougher unit of the two printed figures, however small its share is: two in the same unit have to be equal.
     * Only for a quarter calculated from two periods the roundings add up.
     */
    disputed(name, cell) {
      const parts = cell.parts || [cell], from = parts.map((p) => known.get(p.accn)?.filed || '').sort().pop(), concepts = new Set(parts.map((p) => find(name, p)?.concept)); // a line of several rows is named after all of them, so one of its rows never disputes the sum
      const tols = parts.map((p) => { const a = why.get(p.accn)?.(name, keyOf(p)); return a?.rows ? tolOf.get(p.accn)(a.rows[0]) + (a.hidden || 0) : find(name, p)?.tol ?? 0.01; });
      const asked = [...parts.map((p, i) => ({ key: keyOf(p), end: p.end, start: p.start, val: p.val ?? amount(cell), tol: tols[i] })), ...(cell.parts ? [{ key: columnMonths(cell.end, 3), end: cell.end, start: cell.start, val: amount(cell), tol: tols.reduce((x, y) => x + y, 0), calculated: true }] : [])];
      const rounding = (x, half) => (x.calculated ? x.tol + half : Math.max(x.tol, half));
      for (const d of docs) if (d.filed > from && why.has(d.accn)) for (const x of asked) {
        const a = why.get(d.accn)(name, x.key), v = a.rows || !a.row ? null : a.row.values[x.key];
        if (!Number.isFinite(v) || v === null || !concepts.has(String(a.row.concept).replace('us-gaap:', '')) || Math.abs(Math.abs(v) - Math.abs(x.val)) <= rounding(x, tolOf.get(d.accn)(a.row)) + 1e-9 * Math.abs(v)) continue;
        if (!rules.some((r) => withdrawnBy(r, { accn: d.accn, filed: d.filed, form: d.form, start: x.start, end: x.end, val: v }))) return empty('later-filing-prints-another-figure', { label: a.label, other: [v], accn: d.accn });
      }
      return null;
    },
    /** Why the statements of a filing do not give a line for the period that ends with it; lengths in months in the order to ask. */
    reason(name, doc, lengths) {
      const ask = why.get(doc.accn);
      if (!ask) return empty('statement-not-read');
      // The three-month column of a cash flow statement holds a few figures at most; the longer ones say why the line is empty (Riot).
      const order = CASH_LINES.includes(name) ? [...lengths.filter((n) => n !== 3), ...lengths.filter((n) => n === 3)] : lengths;
      const answers = order.map((n) => ask(name, columnMonths(doc.end, n))).filter((x) => x.reason !== 'period-not-on-statement');
      // The quarter itself is printed and readable, and still no figure of it came from companyfacts (Accelevation).
      if (lengths[0] === 3 && ask(name, columnMonths(doc.end, 3)).rows) return empty(rowsOf(name).some((f) => f.start && near(f.end, doc.end) && periodDays(f) > 100 && periodDays(f) <= 125) ? 'quarter-of-sixteen-weeks' : 'printed-but-not-in-companyfacts');
      return !answers.length ? empty('period-not-on-statement') : answers[0].rows ? empty('quarter-not-derivable') : because(answers[0]);
    },
    /** The same for a quarter that no filing on disk ends with: the newest filing that prints it as an earlier column says why its row gives no figure. */
    beside(name, end) {
      for (const d of docs) { const a = why.get(d.accn)?.(name, columnMonths(end, 3)); if (a && !a.rows && !/^(period-not-on-statement|statement-not-read)$/.test(a.reason)) return because(a); }
      return null;
    },
    /** The figure as the newest filing that prints the period gives it. An older filing never answers for a newer one that names no such line. */
    newest(name, end, forms, derivation, months = 12) {
      const instant = DATE_LINES.includes(name), key = columnMonths(end, instant ? 0 : months), long = (f) => (months === 12 ? isAnnualPoint(f) : keyOf(f).endsWith('|' + months)), seen = docs.filter((d) => forms.test(d.form) && d.end >= addDays(end, -END_TOL_DAYS));
      const whole = instant ? seen.filter((d) => !days.isPart(d.accn, key)) : seen;
      const printing = whole.filter((d) => why.has(d.accn) && why.get(d.accn)(name, key).reason !== 'period-not-on-statement' && why.get(d.accn)(name, key).reason !== 'statement-not-read');
      const own = seen.find((d) => near(d.end, end) && !why.has(d.accn));
      if (!printing.length) return own ? empty('statement-not-read') : whole.length < seen.length ? empty('only-a-part-of-the-sheet-printed') : null;
      const rows = rowsOf(name).filter((f) => near(f.end, end) && (instant ? !f.start && !days.isPart(f.accn, key) : f.start && long(f)) && forms.test(f.form)), day = printing.map((d) => d.filed).sort().pop(), last = printing.filter((d) => d.filed === day);
      if (own && own.filed >= day) return empty('statement-not-read');
      if (!rows.some((f) => f.filed === day)) { const a = why.get(last[0].accn)(name, key); return a.rows ? (gone.get(name).some((f) => near(f.end, end)) ? empty('withdrawn-by-issuer') : empty('period-not-on-statement')) : because(a); }
      const cell = newestVersion(rows, '@' + name, name === 'dilutedShares' ? 'shares' : unit, derivation, MAY_BE_NEGATIVE.has(name));
      return !has(cell) ? cell : cell.value < 0 && !MAY_BE_NEGATIVE.has(name) ? empty('negative', { concept: find(name, cell).concept, other: [cell.value] }) : describe(name, cell);
    },
    /**
     * Fills the totals of a day that only a part of a sheet prints, where the issuer had withdrawn the day and a person has read the final column of the
     * correction (correctedTotals in configs/sec-withdrawn-periods.json): both totals are printed there and equal, and each line is one printed row. They
     * say nothing of the rows beside them, which stay empty.
     */
    correctedTotals(row) {
      const key = dayKey(row.end), by = rules.find((x) => x.totalsBy && near(x.end, row.end))?.totalsBy;
      if (!by || !days.bothTotals(by, key)) return;
      for (const name of SHEET_TOTALS) {
        if (row[name].reason !== 'only-a-part-of-the-sheet-printed' || why.get(by)?.(name, key).rows?.length !== 1) continue;
        const cell = newestVersion(rowsOf(name).filter((f) => f.accn === by && !f.start && near(f.end, row.end)), '@' + name, unit, 'reported-date', MAY_BE_NEGATIVE.has(name));
        row[name] = has(cell) ? describe(name, cell) : cell;
      }
    },
    /**
     * Holds the figures of one balance date against what later filings print of that day in part: a figure they give otherwise stands no longer, nor
     * does a sum it belongs to unless they print that sum again unchanged. Changes the row in place.
     */
    holdAgainstLaterParts(row) {
      const key = dayKey(row.end), cells = DATE_LINES.filter((n) => has(row[n])), accns = new Set(cells.map((n) => row[n].accn));
      for (const accn of accns) {
        const parts = days.later(accn, key);
        if (!parts.length) continue;
        const used = Object.fromEntries(cells.filter((n) => row[n].accn === accn).map((n) => [n, why.get(accn)(n, key).rows]).filter(([, rows]) => rows)), sheet = days.sheet(accn, key);
        for (const [name, x] of leftOpen(used, sheet.rows, sheet.half, parts, key, days.elsewhere)) if (has(row[name])) row[name] = empty(x.reason, { concept: row[name].concept, other: x.other || [row[name].value], ...(x.accn && { accn: x.accn }) });
      }
    },
  };
}
/** The key of a printed column that ends on a day. */
const columnMonths = (end, months) => keyOf({ end, ...(months && { start: addDays(end, -Math.round(months * 30.4)) }) });

/** A sum of printed rows carries the rounding of each of them. */
function severalRows(cell, open) {
  const n = open.printed.rowsBehind(cell);
  if (n < 2 || !cell.uncertainty) return cell;
  const { reason, derived, ...rest } = cell;
  return tooRough({ ...rest, value: amount(cell), uncertainty: cell.uncertainty * n });
}

/**
 * Official statement series of one firm, known on a data day.
 * @param {object} companyfacts SEC companyfacts of one CIK.
 * @param {{asOf: string, sic?: (string|number), filings?: Array<{form: string, filed: string, reportDate: string, accn: string}>, registrant?: {unclear: boolean}, withdrawn?: {hold: (string|null), rules: object[]}, prints?: Object<string, object[]>, readings?: object[], ownNames?: boolean}} options Data day
 *   YYYY-MM-DD, the filer's industry code, and the filer's list of filings (only to notice a report that companyfacts lacks);
 *   registrant is the result of registrantHistory: an unclear one keeps every figure out. withdrawn is the result of withdrawnStatements:
 *   a hold keeps every figure out, a rule the withdrawn ones. prints holds the printed statements by accn (readSet or fromPage); a figure
 *   without its printed row stays empty. readings are the row names a person read in this firm's filings (configs/sec-line-readings.json),
 *   splits the stock splits read for it (configs/sec-splits.json); share counts stand on the basis of the newest report (lib/sec-splits.js).
 * @returns {{status: string, asOf: string, currency: (string|null), newest: (object|null), quarters: object[], years: object[], balance: object[], derived: object, comparison?: {start: string, end: string, revenue: object}}} status is 'ok' or a named reason.
 *   comparison is there only where two filings give the quarter a year before differently: its revenue as the newest report prints it beside its own quarter. Only
 *   the growth of the newest quarter rests on it (derivation against-own-comparison); the quarter itself stays empty in the series, the sums and all else.
 */
function officialStatements(companyfacts, options = {}) {
  return buildStatements(companyfacts, { ...options, prints: options.prints || {} });
}

/**
 * The same series before the printed statements are read: what companyfacts alone gives. For tests of the derivation and for counting
 * what the printed statements take away; never to be published. Years older than any stored page leave it only through lib/sec-long-years.js,
 * which holds each line against the printed years first.
 * @param {object} companyfacts SEC companyfacts of one CIK. @param {object} options As officialStatements, without prints; years and lookbackDays
 *   set another depth than MAX_YEARS and LOOKBACK_DAYS.
 * @returns {object} As officialStatements.
 */
function filedStatements(companyfacts, options = {}) {
  return { ...buildStatements(companyfacts, { ...options, prints: null }), beforeFaceCheck: true };
}

/** Builds the series; prints null leaves out the check against the printed statements, alone looks for no comparison (one filing read by itself). */
function buildStatements(companyfacts, options, alone = false) {
  const { asOf, sic, filings, registrant, withdrawn, prints, readings = [], splits = [], ownNames = false, years: most = MAX_YEARS, lookbackDays = LOOKBACK_DAYS } = options;
  if (typeof asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(dayNo(asOf))) throw new Error('[sec-official] data day missing or invalid');
  const out = { status: 'ok', asOf, currency: null, newest: null, quarters: [], years: [], balance: [], derived: {} };
  if (registrant?.unclear) return { ...out, status: 'registrant-history-unclear' };
  if (withdrawn?.hold) return { ...out, status: 'withdrawn-by-issuer' };
  if (!companyfacts?.facts) return { ...out, status: 'no-companyfacts' };
  const open = openFacts(companyfacts, asOf, withdrawn?.rules, lookbackDays), docs = readDocs(open);
  open.ownNames = ownNames;
  if (!docs.length) return { ...out, status: CORE.some((c) => Object.keys(open.gaap[c]?.units || {}).some((u) => open.withdrawn(c, u).length)) ? 'withdrawn-by-issuer' : foreignForms(companyfacts) };
  const lastDoc = docs[0], units = Object.keys(lastDoc.units), unit = units.length === 1 ? units[0] : printedCurrency(open, lastDoc, prints?.[lastDoc.accn]);
  if (!unit) return { ...out, status: 'several-currencies-in-one-filing' };
  out.currency = unit;
  // A periodic report that companyfacts does not carry is still a report: its quarter stands empty, older figures do not move up.
  // Where SEC lists a wrong report date for a filing that was read, the period of its statements counts (Sonic Automotive); a filing whose
  // own period the issuer withdrew keeps its date, because only its older columns are left.
  const read = new Map(docs.map((d) => [d.accn, d])), cut = new Set(CORE.flatMap((c) => open.withdrawn(c, unit).map((f) => f.accn)));
  const reports = (filings || []).filter((f) => FORMS.test(f.form) && f.reportDate && f.filed && open.isKnown(f.filed)).map((f) => (read.has(f.accn) && !cut.has(f.accn) && !near(read.get(f.accn).end, f.reportDate) ? { ...f, reportDate: read.get(f.accn).end } : f)).filter((f) => f.reportDate <= asOf);
  const unread = reports.filter((f) => dayNo(f.reportDate) - dayNo(lastDoc.end) > END_TOL_DAYS).sort((x, y) => (x.reportDate < y.reportDate ? 1 : -1))[0];
  // Only filings that carry statements answer: the pay tables of a 10-K/A repeat net income of five years on another basis (BGC, Newmark).
  const whole = open.facts, listed = new Map();
  open.facts = (concept, u) => { if (concept.startsWith('@')) return open.printed.facts(concept.slice(1)); const k = concept + '|' + u; if (!listed.has(k)) listed.set(k, whole(concept, u).filter((f) => read.has(f.accn))); return listed.get(k); };
  const dropped = open.withdrawn;
  open.withdrawn = (concept, u) => (concept.startsWith('@') ? open.printed.withdrawn(concept.slice(1)) : dropped(concept, u));
  const taken = new Set(docs.map((d) => d.accn)), withdrawnDocs = prints && withdrawn?.rules?.length ? readDocs(openFacts(companyfacts, asOf, [], lookbackDays)).filter((d) => !taken.has(d.accn)) : [];
  if (prints) open.printed = openPrinted(open, unit, docs, prints, readings, withdrawn?.rules || [], Number(sic) || 0, withdrawnDocs);
  const ctx = { face: !!prints, depth: { years: most, lookbackDays }, open, unit, docs, asOf, reports, sic: Number(sic) || 0, spans: spanReader(open, unit), unitOf: unitReader(open, unit) };
  out.newest = unread ? { end: unread.reportDate, form: unread.form, filed: unread.filed, accn: unread.accn, missing: CORE.some((c) => open.withdrawn(c, unit).some((f) => f.accn === unread.accn)) ? 'withdrawn-by-issuer' : 'filing-not-in-companyfacts' }
    : { end: lastDoc.end, form: lastDoc.form, filed: lastDoc.filed, accn: lastDoc.accn };
  ctx.splits = openSplits(open, { unit, docs, asOf, entries: splits });
  const quarters = buildQuarters(ctx), years = buildYears(ctx);
  // One share basis for the whole series, before anything is derived from it.
  for (const row of [...quarters, ...years]) row.dilutedShares = ctx.splits.apply(row.dilutedShares);
  if (ctx.splits.later.length) out.splitAfterNewestReport = ctx.splits.later;
  out.failedYearSums = checkYearSums(years, quarters);
  out.quartersNearYear = quartersNearYear(quarters, years, (c) => !!prints && open.printed.prints('revenue', c, 12));
  // The purchases of finished properties are a line only of the firms that print some (rule 3); a quarter below zero is a later reclassification.
  for (const r of [...quarters, ...years]) if (r.propertyPurchases && amount(r.propertyPurchases) < 0) r.propertyPurchases = empty('negative', { other: [amount(r.propertyPurchases)] });
  if (![...quarters, ...years].some((r) => r.propertyPurchases && has(r.propertyPurchases))) for (const r of [...quarters, ...years]) delete r.propertyPurchases;
  // Free cash flow stands and falls with its two lines; capital expenditures that are only a part of the investment do not decide it.
  const partOnly = (r, k) => k === 'capex' && r.investment && amount(r.investment) !== null && PART_ONLY.test(r.capex.reason);
  for (const row of prints ? years : []) row.ebitda = ebitda(row.operatingIncome, row.depreciationAmortization);
  for (const row of [...years, ...quarters]) for (const [k, label] of [['operatingCashFlow', 'operating-cash-flow'], ['capex', 'capex']]) if (has(row.freeCashFlow) && amount(row[k]) === null && !partOnly(row, k)) row.freeCashFlow = empty(label + ':' + row[k].reason);
  for (const row of years) if (amount(row.operatingCashFlow) === null) delete row.freeCashFlowSign;
  out.quarters = quarters; out.years = years; out.balance = buildBalance(ctx);
  out.derived = deriveQuarterFigures(quarters, years);
  const sign = prints && quarters.length && years.length ? twelveMonthSign(ctx, quarters[0].end, years[0]) : null;
  if (sign) out.derived.freeCashFlowSign = sign;
  const comparison = prints && !alone ? ownComparison(quarters, (accn) => buildStatements(...onlyFiling(companyfacts, accn, options), true).quarters, { asOf, newest: out.newest, filings, tolOf: (cell) => open.printed.tolBehind('revenue', cell) }) : null;
  if (comparison) { out.comparison = comparison; out.derived.growthYoY = growthInOneFiling(quarters[0].revenue, comparison.revenue); }
  if (prints) keepScope(out, docs, prints);
  markRoute(out, open.byInstance);
  return out;
}

/** From this share of revenue on, printed operations sold or given up forbid a margin of the free cash flow. */
const OTHER_SCOPE_SHARE = 0.01;
const OTHER_SCOPE = 'cash-flow-holds-discontinued-operations';

/** Free cash flow is that of the whole firm, revenue only that of the operations it keeps: where the difference is printed and counts, no margin stands. */
function keepScope(out, docs, prints) {
  const heavy = (revenue, list) => amount(revenue) > 0 && list.some(([d, months]) => prints[d.accn] && discontinuedAmount(prints[d.accn], columnMonths(d.end, months)) >= OTHER_SCOPE_SHARE * amount(revenue));
  const { quarters, years, derived } = out, y0 = years[0], end = quarters[0]?.end;
  if (y0 && heavy(y0.revenue, docs.filter((d) => near(d.end, y0.end)).map((d) => [d, 12]))) {
    y0.cashFlowScope = OTHER_SCOPE;
    if (derived.year?.margins && has(derived.year.margins.freeCashFlow)) derived.year.margins.freeCashFlow = empty(OTHER_SCOPE);
  }
  // Each report of the last twelve months speaks for its own period: the quarter, the months of its year so far, or the year.
  if (end && has(derived.margins.freeCashFlow) && heavy(derived.ttm.revenue, docs.filter((d) => d.end <= end && dayNo(end) - dayNo(d.end) < 350).flatMap((d) => [3, 6, 9, 12].map((m) => [d, m])))) derived.margins.freeCashFlow = empty(OTHER_SCOPE);
}

/** Marks every figure that rests on a filing read from its own instance. */
function markRoute(node, byInstance) {
  if (!byInstance.size || !node || typeof node !== 'object') return;
  if (has(node) && [node.accn, ...(node.accns || []), ...(node.pairs || []), ...(node.parts || []).map((p) => p.accn)].some((a) => byInstance.has(a))) node.route = 'filing-instance';
  for (const child of Object.values(node)) markRoute(child, byInstance);
}

/** Which other periodic form the firm filed last when it has no 10-Q or 10-K facts (Agnico Eagle went from 20-F to 40-F). */
function foreignForms(companyfacts) {
  const seen = new Map();
  for (const tax of Object.values(companyfacts.facts)) for (const node of Object.values(tax)) for (const rows of Object.values(node.units || {})) for (const f of rows) { const form = String(f.form || '').replace('/A', ''); if ((f.filed || '') >= (seen.get(form) || '')) seen.set(form, f.filed || ''); }
  const foreign = ['20-F', '40-F'].filter((f) => seen.has(f)).sort((a, b) => (seen.get(a) < seen.get(b) ? 1 : -1))[0];
  return foreign ? 'files-' + foreign : seen.has('10-K') || seen.has('10-Q') ? 'no-current-10-Q-or-10-K' : 'no-periodic-report';
}

/** A quarter nobody can tell from the reports, which says nothing against the year they print. */
const QUARTER_NOT_TOLD = /^quarter-\d:((capex:|operating-cash-flow:)?(quarter-not-derivable|basis-changed-between-filings|row-sets-receipts-off)|cash-flow-and-capex-derived-differently)$/;
/**
 * The twelve months to the newest quarter: at a fiscal year end the printed year, which the four quarters must confirm; otherwise their sum.
 * The free cash flow of that year stands also where one of its quarters cannot be told: the year is these twelve months (decision of 2026-12-28, second round, point 2; Analog Devices, EZCORP).
 */
function yearOrSum(quarters, years, name) {
  const sum = twelveMonths(quarters, name), year = years[0]?.[name];
  if (!has(year) || years[0].end !== quarters[0].end) return sum;
  const printed = { ...year, derivation: year.calculated ? 'calculated-year' : 'printed-year', accns: [year.accn] };
  if (amount(sum) === null) return name === 'freeCashFlow' && QUARTER_NOT_TOLD.test(sum.reason) ? printed : sum;
  return Math.abs(year.value - amount(sum)) <= Math.max(0.01 * Math.abs(year.value), sum.uncertainty || 0) ? printed : empty('quarters-do-not-add-up-to-the-year');
}

/** Year figures against the year before, and margins of the newest year. */
function deriveYearFigures(years) {
  if (!years.length) return {};
  const y0 = years[0], ago = yearAgo(years, 0), against = (name) => growth(y0[name], ago && ago[name]);
  return { end: y0.end, revenueGrowth: against('revenue'), dilutedSharesChange: against('dilutedShares'),
    margins: { gross: ratio(y0.grossProfit, y0.revenue), operating: ratio(y0.operatingIncome, y0.revenue), net: ratio(y0.netIncome, y0.revenue), freeCashFlow: ratio(y0.freeCashFlow, y0.revenue) } };
}

/** Twelve-month sums, growth and margins from the quarters, each from one unit and matching periods. */
function deriveQuarterFigures(quarters, years) {
  if (!quarters.length) return {};
  const ttm = Object.fromEntries(FLOWS.map((k) => [k, yearOrSum(quarters, years, k)]));
  const q0 = quarters[0], ago = yearAgo(quarters, 0);
  return {
    ttm: { ...ttm, ebitda: ebitda(ttm.operatingIncome, ttm.depreciationAmortization) },
    growthYoY: growth(q0.revenue, ago && ago.revenue),
    margins: { gross: ratio(ttm.grossProfit, ttm.revenue), operating: ratio(ttm.operatingIncome, ttm.revenue), net: ratio(ttm.netIncome, ttm.revenue), freeCashFlow: ratio(ttm.freeCashFlow, ttm.revenue) },
    dilutedSharesYoY: growth(q0.dilutedShares, ago && ago.dilutedShares),
    year: deriveYearFigures(years),
  };
}

module.exports = { officialStatements, filedStatements, newestReports, judgeRevenue, checkYearSums, checkedDebt, quartersNearYear, ownComparison, onlyFiling, REVENUE_ORDER, OTHER_TOTALS, FLOWS };
module.exports.LOOKBACK_DAYS = LOOKBACK_DAYS;
