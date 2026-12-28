'use strict';
/**
 * lib/sec-annual-history.js: long annual history per US filer from SEC company facts. Pure functions, no file, no network, no clock.
 *
 * Three decisions carry the module (docs/sec-annual-history.md):
 *  1. A year is a PERIOD END, not SEC's `fy` (that is the year of the filing, so a comparative overwrites or loses a year).
 *  2. Every field is read per FILING first and only then across filings: the choice between two tags is made between rows of one report.
 *  3. Which rows a report prints on its statements comes from SEC's Financial Statement Data Sets. Company facts mix statement rows and
 *     notes; a segment total of a note is no operating income, and a row of revenue is not the revenue.
 * What cannot be shown stays null with a reason; an absent row is never zero.
 */
const DAY = 86400000;
const TEN_K = /^10-KT?(\/A)?$/;
const PERIODIC = /^10-[KQ]T?(\/A)?$/;
const NEAR_DAYS = 10;                    // the same balance day is tagged a few days apart (53-week years)
const YEAR_MIN = 350, YEAR_MAX = 380;    // days from start to end; a 52-week year has 363, a 53-week year 370
const PRINTED_LAG = { flow: 2, instant: 1 }; // years a 10-K prints beside its own: statements of three years, balance sheets of two

const days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const near = (a, b) => Math.abs(days(a, b)) <= NEAR_DAYS;
const close = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b));
const isYear = (f) => { const d = f.start ? days(f.start, f.end) : 0; return d >= YEAR_MIN && d <= YEAR_MAX; };

const FIELDS = ['revenue', 'operatingIncome', 'netIncome', 'operatingCashFlow', 'capex', 'freeCashFlow', 'assets', 'currentLiabilities', 'equity', 'longTermDebt', 'currentDebt',
  'shortTermBorrowings', 'financeLeases', 'totalDebt', 'cash', 'shortTermInvestments', 'goodwill', 'depreciation', 'shareBasedCompensation', 'dilutedShares', 'basicShares',
  'pretaxIncome', 'incomeTax', 'interestExpense'];
const INSTANTS = new Set(['assets', 'currentLiabilities', 'equity', 'longTermDebt', 'currentDebt', 'shortTermBorrowings', 'financeLeases', 'totalDebt', 'cash', 'shortTermInvestments', 'goodwill']);
const SHARE_FIELDS = new Set(['dilutedShares', 'basicShares']);

const T = {
  // 'Revenues' first: where a report prints it beside another tag it is the total (Costco: with membership fees); where contract revenue is the larger one it is a note before rebates (Mastercard).
  revenue: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet', 'RevenuesNetOfInterestExpense',
    'RegulatedAndUnregulatedOperatingRevenue', 'UtilityRevenue', 'RealEstateRevenueNet', 'HealthCareOrganizationRevenue', 'OilAndGasRevenue'],
  // Rows of one kind of revenue. They are the total only where they are the sole revenue row of the statement.
  revenueRow: ['SalesRevenueGoodsNet', 'SalesRevenueServicesNet', 'HealthCareOrganizationPatientServiceRevenue', 'ElectricUtilityRevenue', 'RegulatedOperatingRevenue', 'FoodAndBeverageRevenue',
    'LicensesRevenue', 'RoyaltyRevenue', 'ContractsRevenue', 'TechnologyServicesRevenue', 'SalesRevenueServicesGross', 'SalesRevenueGoodsGross', 'RevenueMineralSales', 'CargoAndFreightRevenue'],
  pretax: ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments'],
  minority: ['NetIncomeLossAttributableToNoncontrollingInterest', 'NetIncomeLossAttributableToRedeemableNoncontrollingInterest', 'NetIncomeLossAttributableToNonredeemableNoncontrollingInterest', 'MinorityInterestInNetIncomeLossOfConsolidatedEntities'],
  preferred: ['PreferredStockDividendsAndOtherAdjustments', 'PreferredStockDividendsIncomeStatementImpact', 'DividendsPreferredStock', 'TemporaryEquityAccretionToRedemptionValueAdjustment', 'PreferredStockDividendsIncomeStatementImpact'],
  capex: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'],
  capexRow: ['PaymentsToAcquireOtherPropertyPlantAndEquipment', 'PaymentsForCapitalImprovements', 'PaymentsToAcquireOilAndGasPropertyAndEquipment', 'PaymentsToAcquireOilAndGasProperty', 'PaymentsToAcquireMachineryAndEquipment',
    'PaymentsForConstructionInProcess', 'PaymentsToAcquireEquipmentOnLease', 'PaymentsToExploreAndDevelopOilAndGasProperties', 'PaymentsToAcquireMiningAssets', 'PaymentsToAcquireBuildings', 'PaymentsToAcquireLand',
    'PaymentsToAcquireAndDevelopRealEstate', 'PaymentsToDevelopRealEstateAssets', 'PaymentsToAcquireFurnitureAndFixtures', 'PaymentsToAcquireOtherProductiveAssets', 'PaymentsToAcquireOilAndGasEquipment'],
  capexNet: ['PaymentsForProceedsFromProductiveAssets', 'PaymentsForProceedsFromOtherPropertyPlantAndEquipment'],
  depreciation: ['DepreciationDepletionAndAmortization', 'DepreciationAmortizationAndAccretionNet', 'DepreciationAndAmortization'],
  amortization: ['AmortizationOfIntangibleAssets', 'OtherDepreciationAndAmortization', 'AmortizationOfDeferredCharges', 'CapitalizedComputerSoftwareAmortization1', 'CapitalizedComputerSoftwareAmortization', 'FinanceLeaseRightOfUseAssetAmortization'],
  interest: ['InterestExpense', 'InterestExpenseNonoperating', 'InterestAndDebtExpense'],
  interestPart: ['InterestExpenseDebt', 'InterestExpenseOther', 'InterestExpenseLongTermDebt', 'InterestExpenseShortTermBorrowings', 'InterestExpenseOperating', 'InterestExpenseRelatedParty', 'InterestExpenseBorrowings', 'InterestExpenseDebtExcludingAmortization'],
  interestNet: ['InterestIncomeExpenseNet', 'InterestIncomeExpenseNonoperatingNet', 'InterestRevenueExpenseNet'],
  equityAll: ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest'],
  equityOther: ['PartnersCapital', 'MembersEquity', 'CommonStockholdersEquity'],
  cash: ['CashAndCashEquivalentsAtCarryingValue', 'Cash', 'CashAndDueFromBanks'],
  cashMixed: ['CashCashEquivalentsAndShortTermInvestments', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsIncludingDisposalGroupAndDiscontinuedOperations'],
  securities: ['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent', 'AvailableForSaleSecuritiesCurrent', 'HeldToMaturitySecuritiesCurrent', 'DebtSecuritiesHeldToMaturityAmortizedCostAfterAllowanceForCreditLossCurrent',
    'DebtSecuritiesCurrent', 'EquitySecuritiesFvNiCurrent', 'TradingSecuritiesCurrent', 'OtherShortTermInvestments', 'CertificatesOfDepositCurrent', 'CertificatesOfDepositAtCarryingValue', 'TimeDepositsAtCarryingValue', 'EquitySecuritiesFVNINoncurrentAndCurrent'],
  diluted: ['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'],
  basic: ['WeightedAverageNumberOfSharesOutstandingBasic', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'],
  epsDiluted: ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted'],
  epsBasic: ['EarningsPerShareBasic', 'EarningsPerShareBasicAndDiluted'],
};
/** Rows of borrowed money on a balance sheet, by what they hold. `any` states no term. */
const DEBT = {
  noncurrent: ['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations', 'LongTermNotesPayable', 'LongTermNotesAndLoans', 'ConvertibleLongTermNotesPayable', 'ConvertibleDebtNoncurrent', 'SeniorLongTermNotes', 'LongTermLineOfCredit', 'SecuredLongTermDebt',
    'UnsecuredLongTermDebt', 'OtherLongTermDebtNoncurrent', 'OtherLongTermDebt', 'LongTermLoansPayable', 'LongTermLoansFromBank', 'NotesPayableRelatedPartiesNoncurrent', 'OtherLoansPayableLongTerm', 'SubordinatedLongTermDebt', 'ConvertibleSubordinatedDebtNoncurrent',
    'OtherLongTermNotesPayable', 'LongTermCommercialPaperNoncurrent', 'MediumtermNotesNoncurrent', 'LongTermPollutionControlBond', 'LongTermConstructionLoan', 'JuniorSubordinatedLongTermNotes', 'SpecialAssessmentBondNoncurrent'],
  current: ['LongTermDebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent', 'ConvertibleNotesPayableCurrent', 'ConvertibleDebtCurrent', 'SecuredDebtCurrent', 'UnsecuredDebtCurrent', 'SeniorNotesCurrent', 'NotesPayableCurrent', 'LoansPayableCurrent',
    'NotesPayableRelatedPartiesClassifiedCurrent', 'NotesAndLoansPayableCurrent', 'OtherLongTermDebtCurrent', 'OtherNotesPayableCurrent', 'OtherLoansPayableCurrent', 'SubordinatedDebtCurrent', 'ConvertibleSubordinatedDebtCurrent', 'MediumtermNotesCurrent', 'OtherNotesPayableRelatedPartiesClassifiedCurrent', 'NotesPayableToBankCurrent', 'LoansPayableToBankCurrent'],
  short: ['ShortTermBorrowings', 'CommercialPaper', 'LinesOfCreditCurrent', 'OtherShortTermBorrowings', 'ShortTermBankLoansAndNotesPayable', 'BankOverdrafts', 'ShortTermNonBankLoansAndNotesPayable', 'BridgeLoan'],
  allCurrent: ['DebtCurrent'],
  any: ['LongTermDebt', 'DebtInstrumentCarryingAmount', 'NotesPayable', 'SecuredDebt', 'UnsecuredDebt', 'SeniorNotes', 'LineOfCredit', 'ConvertibleNotesPayable', 'ConvertibleDebt', 'LoansPayable', 'NotesAndLoansPayable', 'DebtAndCapitalLeaseObligations', 'LoansPayableToBank', 'NotesPayableToBank',
    'LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities', 'DebtLongtermAndShorttermCombinedAmount', 'OtherBorrowings', 'SubordinatedDebt', 'JuniorSubordinatedNotes', 'NotesPayableRelatedPartiesCurrentAndNoncurrent', 'OtherNotesPayable', 'MediumTermNotes', 'OtherLoansPayable', 'ConvertibleSubordinatedDebt',
    'JuniorSubordinatedDebentureOwedToUnconsolidatedSubsidiaryTrust', 'FederalHomeLoanBankAdvancesLongTerm', 'AdvancesFromFederalHomeLoanBanks'],
};
const DEBT_KIND = new Map(Object.entries(DEBT).flatMap(([kind, tags]) => tags.map((t) => [t, kind])));
const LEASES = {
  total: ['FinanceLeaseLiability', 'CapitalLeaseObligations'],
  pairs: [['FinanceLeaseLiabilityCurrent', 'FinanceLeaseLiabilityNoncurrent'], ['CapitalLeaseObligationsCurrent', 'CapitalLeaseObligationsNoncurrent']],
};
/** A liability row that speaks of borrowed money, whatever its tag; leases, receivables, interest and taxes are none. */
const SAYS_DEBT = /\b(debts?|borrowings?|notes?|loans?|commercial paper|line of credit|lines of credit|credit facilit(y|ies)|debentures?|bonds?|mortgages?|term loan|revolver|revolving)\b/i;
const NO_DEBT = /receivable|\blease|accrued|interest payable|deferred|\btax|held for sale|investment|securities|\bheld[- ]to|cash|warrant|derivative|stock|equity|allowance|accounts payable|issuance cost|see note|\(note|^commitments|settlement/i;
/** The printed name of a total of revenue, not of one kind of it. */
const TOTAL_REVENUE = /^total\s+(net\s+)?(operating\s+)?(revenues?|sales)(,?\s*net\b.*|\s+and other( income)?)?\W*$/i;
/** Tags of revenue rows, without costs, gains and interest. */
const RENTS = new Set(['OperatingLeaseLeaseIncome', 'OperatingLeaseLeaseIncomeLeasePayments', 'LeaseIncome', 'OperatingLeasesIncomeStatementLeaseRevenue', 'OperatingLeasesIncomeStatementMinimumLeaseRevenue', 'CapitalLeasesIncomeStatementLeaseRevenue', 'CapitalLeasesIncomeStatementDirectFinancingLeaseRevenue']);
const SAYS_REVENUE = (tag) => RENTS.has(tag) || (/Revenue|Sales/.test(tag) && !/Cost|Expense|Interest|Marketing|Gain|Income|Tax/.test(tag));
const BANK_ROWS = new Set(['InterestIncomeExpenseNet', 'InterestExpenseOperating', 'InterestAndDividendIncomeOperating', 'InterestIncomeExpenseAfterProvisionForLoanLoss']);
/** A row the statement itself calls capital expenditures, and a row that buys a business, a plant or a stake whatever its tag. */
const CALLED_CAPEX = /\b(capital|construction)\b.{0,40}\b(expenditures?|spending)\b/i, NOT_CAPEX = /expenditures? for acquisitions?\b|discontinued|accrued|payable|proceeds|not yet paid|unpaid|non-?cash|reimburse|financed|funded/i;
const BUYS = (label) => /expenditures? for acquisitions?\b/i.test(label) || (!CALLED_CAPEX.test(label) && /\bacquisitions?\b|\bacquired\b/i.test(label) && !/\bpropert|equip|\bplant\b|fixed|capital|premises|furniture|software|vehicle|vessel|building|machinery|computer|leasehold|tangible|long-?lived/i.test(label));
const SAYS_CAPEX = /capital expenditure|property|properties|equipment|\bplant\b|fixed assets|construction|\badditions? to\b|expenditures? for/i;

const TAGS = new Set([...Object.values(T).flat(), ...Object.values(DEBT).flat(), ...LEASES.total, ...LEASES.pairs.flat(), 'OperatingIncomeLoss', 'NetIncomeLoss', 'ProfitLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic',
  'NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations', 'CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations', 'Assets', 'LiabilitiesCurrent', 'StockholdersEquity', 'MinorityInterest',
  'RedeemableNoncontrollingInterestEquityCarryingAmount', 'Goodwill', 'Depreciation', 'ShareBasedCompensation', 'AllocatedShareBasedCompensationExpense', 'IncomeTaxExpenseBenefit', 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic',
  'IncomeLossFromContinuingOperationsBeforeIncomeTaxesForeign', 'GrossProfit', 'CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold', 'CostsAndExpenses', 'OperatingExpenses']);

/**
 * Whether a printed row matters to a rule of this module, so that a caller can drop the others.
 * @param {string} statement BS, IS, CI or CF. @param {string} tag Tag of the row. @param {boolean} own Whether it is a tag of the filer's own. @param {string} label Printed label.
 * @returns {boolean} true when the row must be handed to annualHistory.
 */
function isUsefulRow(statement, tag, own, label) {
  if (TAGS.has(tag)) return true;
  if (statement === 'BS') return tag === 'Liabilities' || tag === 'AssetsCurrent' || (SAYS_DEBT.test(label) && !NO_DEBT.test(label));
  if (statement === 'CF') return SAYS_CAPEX.test(label) && (own || /^Payments/.test(tag));
  return SAYS_REVENUE(tag) || BANK_ROWS.has(tag);
}

/** The filings of a company-facts file: accn -> { accn, form, filed, facts: tag -> [{start, end, val}] }, and the period each one reports. */
function filingsOf(companyfacts, forms = TEN_K) {
  const out = new Map(), ends = new Map(), gaap = companyfacts?.facts?.['us-gaap'] || {};
  let otherCurrency = false;
  for (const [tag, node] of Object.entries(gaap)) for (const [unit, rows] of Object.entries(node.units || {})) {
    if (tag === 'Assets' && unit !== 'USD' && /^[A-Z]{3}$/.test(unit) && rows.some((f) => TEN_K.test(f.form || ''))) otherCurrency = true;
    if (unit !== 'USD' && unit !== 'shares' && unit !== 'USD/shares') continue;
    const wanted = TAGS.has(tag) || SAYS_REVENUE(tag);
    for (const f of rows) {
      if (!forms.test(f.form || '') || !f.accn || !f.filed || !f.end || !Number.isFinite(f.val)) continue;
      let filing = out.get(f.accn);
      if (!filing) { out.set(f.accn, filing = { accn: f.accn, form: f.form, filed: f.filed, facts: new Map() }); ends.set(f.accn, new Map()); }
      if (f.end <= f.filed) { const e = ends.get(f.accn); e.set(f.end, (e.get(f.end) || 0) + 1); }
      if (wanted) { const list = filing.facts.get(tag); if (list) list.push(f); else filing.facts.set(tag, [f]); }
    }
  }
  // The period of a report is the latest day many of its figures end on; a single later day is an event after the balance sheet.
  for (const [accn, filing] of out) {
    const e = [...ends.get(accn)], most = Math.max(...e.map(([, n]) => n));
    filing.end = e.filter(([, n]) => n >= most * 0.25).map(([end]) => end).sort().pop() || null;
    if (!filing.end) out.delete(accn);
  }
  return { filings: [...out.values()].sort((a, b) => (a.filed < b.filed ? -1 : a.filed > b.filed ? 1 : a.accn < b.accn ? -1 : 1)), otherCurrency };
}

const FLOW_AXIS = ['NetIncomeLoss', 'ProfitLoss', 'NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations', 'IncomeTaxExpenseBenefit', 'OperatingIncomeLoss', ...T.revenue, ...T.pretax];

/** The most frequent entry; the later one on a tie. */
function commonest(list) {
  const n = new Map();
  for (const x of list) n.set(x, (n.get(x) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0]?.[0] ?? null;
}

/**
 * The years of a filer, newest first, and its short periods.
 * A year is the period end of an annual report, or a full year such a report prints beside its own; two ends less than 350 days apart are never two years, and the
 * report's own end wins (Best Buy prints 27.02.2011 to 28.01.2012 again after it moved its year end; the year is the one to 03.03.2012).
 */
function yearsOf(filings) {
  const full = [];
  for (const filing of filings) for (const tag of FLOW_AXIS) for (const f of filing.facts.get(tag) || []) if (isYear(f)) full.push({ start: f.start, end: f.end, filing });
  const taken = [], shorts = [];
  const take = (end) => {
    const same = full.filter((f) => near(f.end, end));
    if (!same.length || taken.some((y) => Math.abs(days(y.end, end)) < YEAR_MIN)) return false;
    const own = same.filter((f) => near(f.filing.end, f.end)), day = commonest((own.length ? own : same).map((f) => f.end));
    taken.push({ end: day, start: commonest(same.filter((f) => f.end === day).map((f) => f.start)) });
    return true;
  };
  for (const filing of [...filings].reverse()) {
    if (taken.some((y) => near(y.end, filing.end))) continue;
    if (full.some((f) => near(f.end, filing.end)) && take(filing.end)) continue;
    if (shorts.some((s) => near(s.end, filing.end)) || taken.some((y) => near(y.end, filing.end))) continue;
    // No full year ends here: a transition report, or the first months of a new firm.
    const part = FLOW_AXIS.flatMap((t) => filing.facts.get(t) || []).filter((f) => f.start && near(f.end, filing.end)).sort((a, b) => days(b.start, b.end) - days(a.start, a.end))[0];
    if (part && days(part.start, part.end) < YEAR_MIN) shorts.push({ end: part.end, start: part.start, days: Math.round(days(part.start, part.end)) + 1, form: filing.form, filed: filing.filed });
  }
  for (const end of [...new Set(full.map((f) => f.end))].sort().reverse()) take(end);
  const newestFirst = (a, b) => (a.end < b.end ? 1 : -1);
  return { years: taken.sort(newestFirst), shorts: shorts.sort(newestFirst) };
}

const no = (reason) => ({ reason });
const yes = (v, tag) => ({ v, tag });

/** One filing read for one year: values by tag, and where the report prints them. */
function reader(filing, year, sheet) {
  const cache = new Map();
  const value = (tag, instant) => {
    const key = tag + (instant ? '|i' : '');
    if (cache.has(key)) return cache.get(key);
    const fits = (filing.facts.get(tag) || []).filter((f) => near(f.end, year.end) && (instant ? !f.start : isYear(f)));
    const exact = fits.filter((f) => f.end === year.end), rows = exact.length ? exact : fits;
    let v = rows.length ? rows[0].val : undefined;
    // Two figures for one row and one period: the longer number where one is the other rounded, none where they differ.
    for (const f of rows) { if (v !== null && f.val !== v) v = close(f.val, v, 0.01) ? [v, f.val].sort((a, b) => String(b).replace(/0+$/, '').length - String(a).replace(/0+$/, '').length)[0] : null; }
    cache.set(key, v);
    return v;
  };
  const rowsOn = (...statements) => (sheet || []).filter((r) => statements.includes(r.statement));
  const known = { IS: rowsOn('IS', 'CI').length > 0, BS: rowsOn('BS').length > 0, CF: rowsOn('CF').length > 0 };
  const has = (v) => v !== undefined && v !== null;
  return { filing, value, rowsOn, known, has, printed: (tag, ...statements) => rowsOn(...statements).some((r) => r.tag === tag), flow: (t) => value(t, false), at: (t) => value(t, true) };
}

/** First tag with a value; rows printed on the statement go before figures that only a note gives. */
function firstOf(r, tags, get, statements, { notes = true } = {}) {
  const on = tags.filter((t) => r.printed(t, ...statements)), order = [...on, ...(notes || !r.known[statements[0]] ? tags : [])];
  const hit = order.find((t) => r.has(get(t)));
  if (hit) return yes(get(hit), hit);
  if (tags.some((t) => get(t) === null)) return no('two-values-in-one-filing');
  if (on.length) return no('printed-row-without-a-figure');
  return no(tags.some((t) => r.has(get(t))) ? 'only-in-notes' : 'not-reported');
}

/** Whether another pair of rows of the same report adds up to this revenue. */
function addsUp(r, v) {
  const sums = [];
  for (const cost of ['CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold']) if (r.has(r.flow('GrossProfit')) && r.has(r.flow(cost))) sums.push(r.flow('GrossProfit') + r.flow(cost));
  for (const cost of ['CostsAndExpenses', 'OperatingExpenses']) if (r.has(r.flow('OperatingIncomeLoss')) && r.has(r.flow(cost))) sums.push(r.flow('OperatingIncomeLoss') + r.flow(cost));
  return sums.some((s) => close(s, v, 0.002));
}

function revenue(r) {
  const totals = T.revenue.filter((t) => r.has(r.flow(t)));
  if (!r.known.IS) {
    if (!totals.length) return no('not-reported');
    const v = r.flow(totals[0]);
    return totals.every((t) => close(r.flow(t), v, 0.02)) || addsUp(r, v) ? yes(v, totals[0]) : no('revenue-tags-disagree');
  }
  const rows = r.rowsOn('IS', 'CI').filter((x) => T.revenue.includes(x.tag) || SAYS_REVENUE(x.tag)), tags = [...new Set(rows.map((x) => x.tag))];
  const totalled = [...new Set(rows.filter((x) => !x.own && TOTAL_REVENUE.test(x.label)).map((x) => x.tag))];
  if (totalled.length === 1 && r.has(r.flow(totalled[0]))) return yes(r.flow(totalled[0]), totalled[0]);
  const whole = ['Revenues', 'RevenuesNetOfInterestExpense'].find((t) => tags.includes(t));
  // A total cannot be much smaller than another row of revenue (Camden prints its rents beside its fees).
  const small = (v) => v >= 0 && tags.some((t) => r.flow(t) > 1.5 * v);
  if (whole && small(r.flow(whole))) return no('may-be-one-part-of-the-revenue');
  if (whole) return r.has(r.flow(whole)) ? yes(r.flow(whole), whole) : no(r.flow(whole) === null ? 'two-values-in-one-filing' : 'printed-row-without-a-figure');
  const line = (tag) => Math.max(...rows.filter((x) => x.tag === tag).map((x) => x.line));
  let on = T.revenue.filter((t) => tags.includes(t));
  if (!on.length && tags.length === 1 && T.revenueRow.includes(tags[0])) on = tags;
  if (!on.length) return no(rows.length ? (rows.every((x) => x.own) ? 'own-tag-of-the-filer' : 'no-total-of-the-revenue-on-the-statement') : totals.length ? 'only-in-notes' : 'not-reported');
  const given = on.filter((t) => r.has(r.flow(t)));
  if (!given.length) return no(on.some((t) => r.flow(t) === null) ? 'two-values-in-one-filing' : 'printed-row-without-a-figure');
  const proven = given.find((t) => addsUp(r, r.flow(t)));
  if (proven) return yes(r.flow(proven), proven);
  if (small(r.flow(given[0]))) return no('may-be-one-part-of-the-revenue');
  // A bank prints interest as a part of its revenue; a row of contracts with customers is its income from fees, whether it stands above the interest or below it.
  const trades = ['OperatingIncomeLoss', 'GrossProfit', 'CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold'].some((t) => r.printed(t, 'IS', 'CI'));
  if (!trades && [...BANK_ROWS].some((t) => r.printed(t, 'IS', 'CI') && r.flow(t) > 0.1 * r.flow(given[0]))) return no('no-total-of-the-revenue-on-the-statement');
  if (given.some((t) => !close(r.flow(t), r.flow(given[0]), 0.005))) return no('revenue-tags-disagree');
  // Rents are never part of the revenue from contracts with customers.
  if (/^RevenueFromContract/.test(given[0]) && tags.some((t) => RENTS.has(t) && r.flow(t))) return no('may-be-one-part-of-the-revenue');
  // Beside rows of other revenue it is the total only when it stands below them or is called the total.
  const others = rows.filter((x) => !on.includes(x.tag) && x.tag !== 'RevenueFromRelatedParties');
  const total = rows.some((x) => x.tag === given[0] && /\btotal\b|^net operating revenues?$/i.test(x.label));
  return total || others.every((x) => x.line < line(given[0])) ? yes(r.flow(given[0]), given[0]) : no('may-be-one-part-of-the-revenue');
}

function operatingIncome(r) {
  const v = r.flow('OperatingIncomeLoss');
  if (!r.known.IS) return r.has(v) ? no('statement-rows-unknown') : no('not-reported');
  const row = r.rowsOn('IS', 'CI').find((x) => x.tag === 'OperatingIncomeLoss');
  if (!row) return no(r.has(v) ? 'only-in-notes' : 'no-such-line-on-the-statement');
  if (/before.*tax|pre-?tax/i.test(row.label) && !/interest/i.test(row.label)) return no('line-is-the-pretax-income');
  return r.has(v) ? yes(v, 'OperatingIncomeLoss') : no(v === null ? 'two-values-in-one-filing' : 'printed-row-without-a-figure');
}

/** Whether outside owners hold more than 1 % of the equity on any balance sheet of the filing. */
function minoritiesMatter(r) {
  const at = (tag) => (r.filing.facts.get(tag) || []).filter((f) => !f.start);
  return ['MinorityInterest', 'RedeemableNoncontrollingInterestEquityCarryingAmount'].some((t) => at(t).some((m) => {
    const own = [...at('StockholdersEquity'), ...at('StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest')].find((e) => e.end === m.end);
    return m.val !== 0 && !(own && Math.abs(m.val) <= Math.abs(own.val) * 0.01);
  }));
}

function netIncome(r) {
  const own = r.flow('NetIncomeLoss');
  if (r.has(own)) return yes(own, 'NetIncomeLoss');
  const all = r.flow('ProfitLoss'), common = r.flow('NetIncomeLossAvailableToCommonStockholdersBasic');
  if (r.has(all) && !(all === 0 && common)) {
    const minorities = T.minority.map(r.flow).filter(r.has), printed = r.known.IS && T.minority.some((t) => r.printed(t, 'IS', 'CI'));
    // The part of the parent's owners is the whole less the part of the others, wherever the report gives that part.
    if (r.has(common) && minorities.some((m) => m !== 0 && close(common, all - m, 0.0005))) return yes(common, 'NetIncomeLossAvailableToCommonStockholdersBasic');
    const preferred = T.preferred.map(r.flow).find((v) => r.has(v) && v !== 0), part = T.minority.find((t) => r.has(r.flow(t)) && r.flow(t) !== 0);
    if (preferred && part && r.has(common) && close(common, all - r.flow(part) - Math.abs(preferred), 0.0005)) return yes(all - r.flow(part), 'ProfitLoss-' + part);
    // A share of the others below 1 % changes nothing; the figure for the common shares bounds it too.
    if (r.has(common) && close(common, all, 0.01)) return yes(all, 'ProfitLoss');
    if (minorities.length && minorities.every((m) => Math.abs(m) <= Math.abs(all) * 0.01)) return yes(all, 'ProfitLoss');
    // Without outside owners this is the net income the firm reports (Mastercard); with them only when the earnings per share say so.
    if (!minorities.length && !printed && !minoritiesMatter(r)) return yes(all, 'ProfitLoss');
    const eps = T.epsDiluted.map(r.flow).find(r.has), count = T.diluted.map(r.flow).find(r.has);
    if (r.has(eps) && count > 0 && Math.abs(eps) >= 0.5 && close(eps * count, all, 0.01)) return yes(all, 'ProfitLoss');
  }
  if (r.has(common) && !T.preferred.some((t) => r.has(r.flow(t)) && r.flow(t) !== 0)) return yes(common, 'NetIncomeLossAvailableToCommonStockholdersBasic');
  if (own === null) return no('two-values-in-one-filing');
  return no(r.has(all) ? 'only-with-the-share-of-minorities' : r.has(common) ? 'only-after-preferred-dividends' : 'not-reported');
}

function operatingCashFlow(r) {
  const all = 'NetCashProvidedByUsedInOperatingActivities', going = all + 'ContinuingOperations', ended = 'CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations';
  if (r.has(r.flow(all))) return yes(r.flow(all), all);
  if (r.has(r.flow(going))) return r.has(r.flow(ended)) ? yes(r.flow(going) + r.flow(ended), going + '+' + ended) : r.printed(ended, 'CF') ? no('discontinued-part-without-a-figure') : yes(r.flow(going), going);
  return no(r.flow(all) === null ? 'two-values-in-one-filing' : 'not-reported');
}

function capex(r) {
  const outflow = (tag) => (r.flow(tag) < 0 ? no('payment-with-a-minus') : yes(r.flow(tag), tag));
  const usable = (t) => r.has(r.flow(t));
  if (!r.known.CF) { const t = T.capex.find(usable); return t ? outflow(t) : no('not-reported'); }
  const sheet = r.rowsOn('CF'), labels = (t) => sheet.filter((x) => x.tag === t).map((x) => x.label), buys = (t) => labels(t).length > 0 && labels(t).every(BUYS), called = (t) => labels(t).some((l) => CALLED_CAPEX.test(l) && !NOT_CAPEX.test(l));
  const main = T.capex.filter((t) => r.printed(t, 'CF') && !buys(t)), rows = T.capexRow.filter((t) => r.printed(t, 'CF') && !buys(t)), named = rows.filter(called);
  if (main.some(usable)) {
    const best = main.filter(usable).find(called) || main.find(usable);
    return r.flow(best) === 0 && [...main, ...rows].some((t) => r.flow(t) > 0) ? no('may-be-one-part-of-the-capital-expenditures') : outflow(best);
  }
  if (main.length) return no(r.flow(main[0]) === null ? 'two-values-in-one-filing' : 'printed-row-without-a-figure');
  const listed = new Set([...T.capex, ...T.capexRow, ...T.capexNet]);
  const other = sheet.filter((x) => !listed.has(x.tag) && SAYS_CAPEX.test(x.label) && !/proceeds|sale|disposal|gain|loss|deprec|impair|accrued|non-?cash|payable|leas|\btax|loans?\b|receivable|intangib|financing|debt|mortgage/i.test(x.label));
  if (other.some((x) => x.own)) return no('own-tag-of-the-filer');
  // A row for other or remaining things is a part, also when it stands alone.
  const lone = named.length === 1 ? named[0] : !named.length && !other.length && rows.length === 1 ? rows[0] : null;
  if (lone && (labels(lone).some((l) => /\bother\b|\bexcluding\b/i.test(l) && !/capital expenditures and other/i.test(l)) || (lone === 'PaymentsToAcquireOtherProductiveAssets' && !called(lone) && !labels(lone).some((l) => SAYS_CAPEX.test(l))))) return no('may-be-one-part-of-the-capital-expenditures');
  if (lone) return usable(lone) ? outflow(lone) : no('printed-row-without-a-figure');
  if (other.length) return no('row-outside-the-known-tags');
  if (rows.length > 1) return no('several-rows-of-investment');
  if (T.capexNet.some((t) => r.printed(t, 'CF'))) return no('only-net-of-sales');
  if (T.capex.some((t) => r.printed(t, 'CF'))) return no('only-purchases-of-businesses-or-plants');
  return no(T.capex.some(usable) ? 'only-in-notes' : 'not-reported');
}

function depreciation(r) {
  const d = allDepreciation(r);
  return d.v < 0 ? no('amount-with-a-minus') : d;
}

function allDepreciation(r) {
  const total = firstOf(r, T.depreciation, r.flow, ['CF'], { notes: false });
  if (!total.reason) return total;
  const d = r.flow('Depreciation'), parts = T.amortization.filter((t) => r.printed(t, 'CF') && r.has(r.flow(t)));
  if (r.known.CF && r.printed('Depreciation', 'CF') && r.has(d)) return parts.length ? yes(parts.reduce((s, t) => s + r.flow(t), d), ['Depreciation', ...parts].join('+')) : yes(d, 'Depreciation');
  const note = firstOf(r, T.depreciation, r.flow, ['CF']);
  if (!note.reason) return note;
  return r.has(d) ? no('only-depreciation-in-notes') : total;
}

function interestExpense(r) {
  const gross = firstOf(r, T.interest, r.flow, ['IS', 'CI']);
  if (gross.v < 0) return no('expense-with-a-minus');
  if (!gross.reason || gross.reason === 'two-values-in-one-filing') return gross;
  const parts = T.interestPart.filter((t) => r.has(r.flow(t)));
  if (parts.length === 1 && parts[0] === 'InterestExpenseDebt') return yes(r.flow(parts[0]), parts[0]);
  return no(parts.length ? 'only-parts-of-the-interest' : T.interestNet.some((t) => r.has(r.flow(t))) ? 'only-net-of-interest-income' : gross.reason);
}

function pretaxIncome(r) {
  const p = firstOf(r, T.pretax, r.flow, ['IS', 'CI']);
  if (!p.reason) return p;
  const [home, abroad] = ['Domestic', 'Foreign'].map((k) => 'IncomeLossFromContinuingOperationsBeforeIncomeTaxes' + k), tax = r.flow('IncomeTaxExpenseBenefit');
  if (!r.has(r.flow(home)) && !r.has(r.flow(abroad))) return p;
  // Both halves are the whole only where they also give the net income after the tax of the same report.
  const sum = r.flow(home) + r.flow(abroad), after = ['ProfitLoss', 'NetIncomeLoss'].map(r.flow).filter(r.has);
  return Number.isFinite(sum) && r.has(r.flow(home)) && r.has(r.flow(abroad)) && r.has(tax) && after.some((n) => close(n + tax, sum, 0.003)) ? yes(sum, home + '+' + abroad) : no('only-by-domestic-and-foreign');
}

function equity(r) {
  if (r.has(r.at('StockholdersEquity'))) return yes(r.at('StockholdersEquity'), 'StockholdersEquity');
  const all = T.equityAll.find((t) => r.has(r.at(t))), minority = r.at('MinorityInterest');
  if (all && (minority === 0 || (minority === undefined && !r.printed('MinorityInterest', 'BS')))) return yes(r.at(all), all);
  if (all && r.has(minority)) return yes(r.at(all) - minority, all + '-MinorityInterest');
  const other = T.equityOther.filter((t) => r.has(r.at(t)) && (r.printed(t, 'BS') || !r.known.BS));
  if (other.length === 1) return yes(r.at(other[0]), other[0]);
  return no(r.at('StockholdersEquity') === null ? 'two-values-in-one-filing' : 'not-reported');
}

function cash(r) {
  const c = firstOf(r, T.cash, r.at, ['BS'], { notes: false });
  if (!c.reason) return c;
  // The figure itself is unmistakable, so the cash flow statement or a note may give it.
  if (r.has(r.at(T.cash[0]))) return yes(r.at(T.cash[0]), T.cash[0]);
  return no(T.cashMixed.some((t) => r.printed(t, 'BS') && r.has(r.at(t))) ? 'only-together-with-other-money' : c.reason);
}

/** Printed rows with a figure, without the ones that only repeat the sum of the rows above them. */
function withoutSubtotals(r, rows) {
  const kept = [];
  for (const x of rows) {
    const v = r.at(x.tag);
    let sum = 0, from = kept.length, hit = false;
    while (from > 0 && !hit) { sum += kept[--from].v; hit = kept.length - from > 1 && v !== 0 && close(sum, v, 0.0005); }
    if (hit) kept.length = from;
    kept.push({ tag: x.tag, v, line: x.line });
  }
  return kept;
}

function shortTermInvestments(r) {
  if (!r.known.BS) return firstOf(r, ['ShortTermInvestments', 'MarketableSecuritiesCurrent'], r.at, ['BS']);
  const cut = r.rowsOn('BS').find((x) => x.tag === 'AssetsCurrent')?.line ?? Infinity, seen = new Set();
  const rows = r.rowsOn('BS').filter((x) => T.securities.includes(x.tag) && x.line < cut && !seen.has(x.tag) && seen.add(x.tag)).sort((a, b) => a.line - b.line);
  if (!rows.length) return no('not-on-the-statement');
  if (rows.some((x) => !r.has(r.at(x.tag)))) return no('printed-row-without-a-figure');
  const kept = withoutSubtotals(r, rows);
  return yes(kept.reduce((s, x) => s + x.v, 0), kept.map((x) => x.tag).join('+'));
}

/** The debt fields of one filing: every borrowing the balance sheet prints is counted, or the total stays empty. */
function debt(r) {
  const sum = (rows) => yes(rows.reduce((s, x) => s + x.v, 0), rows.map((x) => x.tag).join('+'));
  const note = (tags) => { const t = tags.find((x) => r.has(r.at(x))); return t && yes(r.at(t), t); };
  const lacking = (tags, why) => note(tags) || no(why);
  if (!r.known.BS) {
    const current = note(DEBT.allCurrent);
    return { longTermDebt: lacking(['LongTermDebtNoncurrent'], 'not-reported'), currentDebt: current || lacking(['LongTermDebtCurrent'], 'not-reported'), shortTermBorrowings: lacking(DEBT.short.slice(0, 2), 'not-reported'), totalDebt: no('statement-rows-unknown') };
  }
  const sheet = r.rowsOn('BS').sort((a, b) => a.line - b.line), top = sheet.find((x) => x.tag === 'Assets')?.line ?? -1, currentEnd = sheet.find((x) => x.tag === 'LiabilitiesCurrent')?.line ?? null, seen = new Set();
  const below = sheet.filter((x) => x.line > top && !seen.has(x.tag) && seen.add(x.tag));
  const rows = below.filter((x) => DEBT_KIND.has(x.tag));
  const uncounted = below.filter((x) => !DEBT_KIND.has(x.tag) && !TAGS.has(x.tag) && SAYS_DEBT.test(x.label) && !NO_DEBT.test(x.label));
  const missing = rows.filter((x) => !r.has(r.at(x.tag)));
  const kept = withoutSubtotals(r, rows.filter((x) => r.has(r.at(x.tag))));
  const kind = (x) => { const k = DEBT_KIND.get(x.tag); return k !== 'any' ? k : currentEnd === null ? 'any' : x.line < currentEnd ? 'current' : 'noncurrent'; };
  const of = (...kinds) => kept.filter((x) => kinds.includes(kind(x)));
  const long = of('noncurrent'), allCurrent = of('allCurrent'), current = of('current'), short = of('short'), open = of('any');
  const out = {
    longTermDebt: long.length ? sum(long) : missing.some((x) => kind(x) === 'noncurrent') ? no('printed-row-without-a-figure') : lacking(['LongTermDebtNoncurrent'], open.length ? 'no-split-by-term' : 'not-on-the-statement'),
    // A total of a note that is smaller than the short-term debt on the sheet is another amount.
    currentDebt: allCurrent.length ? sum(allCurrent) : current.length ? sum(current) : lacking([...(r.at('DebtCurrent') >= short.reduce((s, x) => s + x.v, 0) ? ['DebtCurrent'] : []), 'LongTermDebtCurrent'], open.length ? 'no-split-by-term' : 'not-on-the-statement'),
    shortTermBorrowings: short.length ? sum(short) : lacking(DEBT.short.slice(0, 2), 'not-on-the-statement'),
  };
  // DebtCurrent holds commercial paper and current maturities. Where the sheet prints them too, they are its parts; where they do not fit into it, nothing is claimed.
  const parts = [...current, ...short], partSum = parts.reduce((s, x) => s + x.v, 0);
  let counted = kept;
  if (allCurrent.length && parts.length) counted = partSum <= allCurrent[0].v * 1.0005 && currentEnd !== null && parts.every((x) => x.line < allCurrent[0].line) ? kept.filter((x) => !parts.includes(x)) : null;
  const all = note(['DebtLongtermAndShorttermCombinedAmount', 'LongTermDebt', 'DebtInstrumentCarryingAmount']);
  if (missing.length) out.totalDebt = no('printed-row-without-a-figure');
  else if (uncounted.length) out.totalDebt = no('printed-debt-row-not-counted');
  else if (!kept.length) out.totalDebt = no('no-debt-on-the-statement');
  else if (!counted) out.totalDebt = no('current-debt-rows-overlap');
  else if (!open.length && !allCurrent.length && !parts.length) {
    // Only long-term debt is printed. The part due within a year may stand in another row, so the notes must close the gap.
    const due = r.at('LongTermDebtCurrent'), printed = sum(long);
    if (r.has(due)) out.totalDebt = yes(printed.v + due, printed.tag + '+LongTermDebtCurrent');
    else if (all && close(all.v, printed.v, 0.0005)) out.totalDebt = printed;
    else out.totalDebt = no('only-long-term-debt-on-the-statement');
  } else out.totalDebt = sum(counted);
  return out;
}

function financeLeases(r) {
  const total = LEASES.total.find((t) => r.has(r.at(t)));
  if (total) return yes(r.at(total), total);
  for (const [now, later] of LEASES.pairs) {
    if (r.has(r.at(now)) && r.has(r.at(later))) return yes(r.at(now) + r.at(later), now + '+' + later);
    if (r.has(r.at(now)) || r.has(r.at(later))) return no('only-one-part-of-the-leases');
  }
  return no('not-reported');
}

/** Weighted average shares; refused where net income over earnings per share shows another unit. */
function shares(r, tags, epsTags) {
  const s = firstOf(r, tags, r.flow, ['IS', 'CI']);
  if (s.reason) return s;
  if (!(s.v > 0)) return no('no-positive-count');
  const eps = epsTags.map(r.flow).find(r.has), income = ['NetIncomeLossAvailableToCommonStockholdersBasic', 'NetIncomeLoss', 'ProfitLoss'].map(r.flow).find(r.has);
  if (Math.abs(eps) >= 0.02 && income) {
    const off = Math.abs(income / eps) / s.v;
    if ([1e3, 1e6, 1e-3, 1e-6].some((k) => off / k > 0.6 && off / k < 1.6)) return no('count-in-another-unit');
  }
  return s;
}

/** Basic and diluted counts of one filing that cannot both be right: each stands only where the earnings per share confirm it. */
function sharePair(r) {
  const c = { dilutedShares: shares(r, T.diluted, T.epsDiluted), basicShares: shares(r, T.basic, T.epsBasic) }, { dilutedShares: d, basicShares: b } = c;
  if (d.reason || b.reason || (d.v >= b.v * 0.9 && d.v < b.v * 9)) return c;
  const incomes = ['NetIncomeLossAvailableToCommonStockholdersBasic', 'NetIncomeLoss', 'ProfitLoss'].map(r.flow).filter(r.has);
  for (const [field, tags] of [['dilutedShares', T.epsDiluted], ['basicShares', T.epsBasic]]) {
    const eps = tags.map(r.flow).find(r.has);
    if (!(Math.abs(eps) >= 0.1) || !incomes.some((i) => close(i / eps, c[field].v, 0.06))) c[field] = no('basic-and-diluted-counts-disagree');
  }
  return c;
}

/** Every field of one filing for one year. */
function readFiling(r) {
  const c = {
    revenue: revenue(r), operatingIncome: operatingIncome(r), netIncome: netIncome(r), operatingCashFlow: operatingCashFlow(r), capex: capex(r),
    assets: firstOf(r, ['Assets'], r.at, ['BS']), currentLiabilities: firstOf(r, ['LiabilitiesCurrent'], r.at, ['BS']), equity: equity(r), ...debt(r), financeLeases: financeLeases(r),
    cash: cash(r), shortTermInvestments: shortTermInvestments(r), goodwill: firstOf(r, ['Goodwill'], r.at, ['BS']), depreciation: depreciation(r),
    shareBasedCompensation: firstOf(r, ['ShareBasedCompensation', 'AllocatedShareBasedCompensationExpense'], r.flow, ['CF']),
    ...sharePair(r),
    pretaxIncome: pretaxIncome(r), incomeTax: firstOf(r, ['IncomeTaxExpenseBenefit'], r.flow, ['IS', 'CI']), interestExpense: interestExpense(r),
  };
  const { operatingCashFlow: o, capex: x } = c;
  c.freeCashFlow = o.reason ? no('operatingCashFlow:' + o.reason) : x.reason ? no('capex:' + x.reason) : yes(o.v - x.v, o.tag + '-' + x.tag);
  if (c.currentLiabilities.reason === 'not-reported' && r.known.BS) c.currentLiabilities = no('balance-sheet-without-current-items');
  return c;
}

const SCALES = [1e3, 1e6, 1e-3, 1e-6];
const SMALL_RATIOS = [1.02, 1.03, 1.04, 1.05, 1.06, 1.07, 1.08, 1.1, 1.15, 1.2, 1.25, 4 / 3, 1.5, 5 / 3, 2.5, 3.5, 7.5, 12.5];

/**
 * Factor of a stock split when a restated count can be nothing else: a whole number, its inverse, or a common small ratio.
 * @param {number} ratio Later count over the earlier count of the same period. @returns {number|null} New shares per old one.
 */
function splitFactor(ratio) {
  if (!(ratio > 0)) return null;
  const up = ratio >= 1 ? ratio : 1 / ratio;
  const best = [...SMALL_RATIOS, Math.round(up)].find((k) => k > 1 && Math.abs(up / k - 1) <= (k < 1.3 ? 0.002 : 0.006));
  return best ? (ratio >= 1 ? best : 1 / best) : null;
}

/** Every period whose share count two consecutive filings give: days of both, ratio, and what the earnings per share say. */
function restatements(gaap) {
  const rows = (tag, unit) => (gaap[tag]?.units?.[unit] || []).filter((f) => f.start && f.val && f.filed && PERIODIC.test(f.form || ''));
  const key = (tag, f) => [tag, f.accn, f.start, f.end].join('|'), eps = new Map(), count = new Map(), out = [];
  for (const t of [...T.epsDiluted, 'EarningsPerShareBasic']) for (const f of rows(t, 'USD/shares')) eps.set(key(t, f), f.val);
  const both = [T.diluted[0], T.basic[0]];
  for (const t of both) for (const f of rows(t, 'shares')) count.set(key(t, f), f.val);
  for (const tag of new Set([...T.diluted, ...T.basic])) {
    const names = tag === T.basic[0] ? ['EarningsPerShareBasic', 'EarningsPerShareBasicAndDiluted'] : T.epsDiluted, epsOf = (f) => names.map((t) => eps.get(key(t, f))).find((v) => v !== undefined);
    const periods = new Map(), other = both.find((t) => t !== tag);
    for (const f of rows(tag, 'shares')) { const k = f.start + '..' + f.end; if (!periods.has(k)) periods.set(k, []); periods.get(k).push(f); }
    for (const [period, list] of periods) {
      list.sort((a, b) => (a.filed < b.filed ? -1 : a.filed > b.filed ? 1 : 0));
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1], b = list[i], ratio = b.val / a.val, x = epsOf(a), y = epsOf(b);
        if (a.filed >= b.filed || !(ratio > 0)) continue;
        const e = { a: a.filed, b: b.filed, ratio, proof: 'none', period, tag, from: a.val, to: b.val, accns: [a.accn, b.accn] };
        if (close(ratio, 1, 0.01)) { out.push({ ...e, ratio: 1 }); continue; }
        // Basic and diluted count split together; where one stays, the other was corrected.
        const p = count.get(key(other, a)), q = count.get(key(other, b));
        if (both.includes(tag) && p && q && close(p, q, 0.01)) continue;
        // The later earnings per share times the factor must give the earlier ones within the half cent both are rounded to.
        if (x && y) e.proof = Math.abs(y * ratio - x) <= 0.0051 * (1 + ratio) + Math.abs(x) * 0.01 ? (Math.abs(x - y) > 0.011 ? 'eps' : 'none') : 'against';
        if (e.proof !== 'against' && (e.proof === 'eps' || !SCALES.some((k) => close(ratio, k, 0.02)))) out.push(e);
      }
    }
  }
  return out;
}

/** Subsets of a short list, the largest first. */
const subsets = (list) => Array.from({ length: 2 ** Math.min(list.length, 6) }, (_, n) => list.filter((_x, i) => n & (1 << i))).sort((a, b) => b.length - a.length);
const product = (list) => list.reduce((k, s) => k * s.factor, 1);

/**
 * Stock splits read from the filer's own restatements: the same period with another share count in a later filing.
 * Two filings a year apart can lie on both sides of several splits, so the smallest changes are read first and explain the larger ones. A split must be shown by earnings per
 * share that move the other way or by two different periods (three for a ratio under 1.2), and more restated periods must need it than contradict it.
 * @param {object} companyfacts SEC company facts of one CIK, annual and quarterly reports.
 * @returns {Array<{betweenFiled: string[], factor: number, evidence: string}>} Oldest first; the split took effect in the filings between the two days.
 */
function findSplits(companyfacts) {
  const all = restatements(companyfacts?.facts?.['us-gaap'] || {}), same = all.filter((e) => e.ratio === 1), size = (e) => Math.abs(Math.log(e.ratio));
  const changed = all.filter((e) => e.ratio !== 1).sort((p, q) => (Math.abs(size(p) - size(q)) > 0.01 ? size(p) - size(q) : days(p.a, p.b) - days(q.a, q.b)));
  let found = [];
  const narrow = (s, e) => { if (e.a > s.a) s.a = e.a; if (e.b < s.b) s.b = e.b; s.pairs.push(e); };
  for (const e of changed) {
    const near2 = found.filter((s) => s.a < e.b && e.a < s.b), must = near2.filter((s) => s.a >= e.a && s.b <= e.b), choices = subsets(near2).filter((c) => must.every((s) => c.includes(s)));
    const whole = choices.find((c) => c.length && close(product(c), e.ratio, 0.01));
    if (whole) { for (const s of whole) narrow(s, e); continue; }
    for (const c of choices.sort((p, q) => q.length - p.length)) {
      const factor = splitFactor(e.ratio / product(c));
      if (!factor) continue;
      for (const s of c) narrow(s, e);
      found.push({ a: e.a, b: e.b, factor, pairs: [e] });
      break;
    }
  }
  // A period two filings give alike proves that no split lies between them.
  for (const s of found) for (const e of same) { if (e.a <= s.a && e.b > s.a && e.b < s.b) s.a = e.b; else if (e.b >= s.b && e.a < s.b && e.a > s.a) s.b = e.a; }
  for (;;) {
    const votes = found.map((s) => {
      let score = 0;
      for (const e of all) {
        const near2 = found.filter((x) => x.a < e.b && e.a < x.b);
        if (!near2.includes(s) || !near2.every((x) => x.a >= e.a && x.b <= e.b)) continue;
        const want = product(near2);
        if (close(e.ratio, want, 0.015)) score++; else if (close(e.ratio, want / s.factor, 0.015)) score--;
      }
      return score;
    });
    const worst = votes.indexOf(Math.min(...votes));
    if (!found.length || votes[worst] > 0) break;
    found = found.filter((_, i) => i !== worst);
  }
  const shown = (s) => { const periods = new Set(s.pairs.map((e) => e.period)).size, small = Math.max(s.factor, 1 / s.factor) < 1.2; return small ? periods >= 3 : periods >= 2 || s.pairs.some((e) => e.proof === 'eps'); };
  return found.filter(shown).sort((x, y) => (x.b < y.b ? -1 : 1)).map((s) => {
    const e = s.pairs.find((x) => x.proof === 'eps') || s.pairs[0];
    return { betweenFiled: [s.a, s.b], factor: s.factor, evidence: `${e.period} ${e.tag} ${e.from} in ${e.accns[0]}, ${e.to} in ${e.accns[1]}${e.proof === 'eps' ? ', earnings per share restated to match' : ''}; ${s.pairs.length} restated counts` };
  });
}

/**
 * A share count on the basis of the newest report.
 * @param {number} value Count as filed. @param {string} filed Day of the filing it is from. @param {Array<{betweenFiled: string[], factor: number}>} splits Result of findSplits.
 * @returns {number|null} null when the filing lies inside the days between which a split took effect.
 */
function adjustForSplits(value, filed, splits) {
  let k = 1;
  for (const { betweenFiled: [a, b], factor } of splits) {
    if (filed <= a) k *= factor;
    else if (filed < b) return null;
  }
  return value * k;
}

/** Drops versions in another unit than the rest (thousands against units); null when neither side has the majority. */
function sameScale(versions) {
  const groups = [];
  for (const x of versions) {
    const g = groups.find((y) => !SCALES.some((k) => x.v && y[0].v && close(x.v / y[0].v, k, 0.05)));
    if (g) g.push(x); else groups.push([x]);
  }
  if (groups.length < 2) return versions;
  groups.sort((a, b) => b.length - a.length);
  return groups[0].length > groups[1].length ? groups[0] : null;
}

/** Longest run of years with the same count to the last share. */
function frozenYears(years) {
  let best = 0, run = 1;
  for (let i = 1; i < years.length; i++) {
    const a = years[i - 1].f.dilutedShares.v, b = years[i].f.dilutedShares.v;
    run = a !== null && a === b ? run + 1 : 1;
    if (run > 1 && run > best) best = run;
  }
  return best;
}

/**
 * The annual history of one filer.
 * @param {object} companyfacts SEC company facts of the CIK (or of two registrants of one firm, see joinFacts).
 * @param {{rows?: Object<string, Array<{statement: string, line: number, tag: string, own: boolean, label: string}>>, tickers?: string[], sic?: (string|null), predecessors?: object[], cikOf?: Object<string, string>}} [context]
 *   rows: the printed statement rows by accession number; a filing without any borrows those of the same firm's nearest filing. cikOf: accession -> CIK of a predecessor, marks the years it filed.
 * @returns {object|null} One row of the output file; null when no 10-K holds a full year.
 */
function annualHistory(companyfacts, { rows = {}, tickers = [], sic = null, predecessors = [], cikOf = {} } = {}) {
  const { filings, otherCurrency } = filingsOf(companyfacts);
  const { years, shorts } = yearsOf(filings);
  if (!years.length) return null;
  const read = filings.filter((f) => rows[f.accn]?.length);
  const sheetOf = (filing) => rows[filing.accn]?.length ? rows[filing.accn] : read.length ? rows[read.reduce((a, b) => (Math.abs(days(b.filed, filing.filed)) < Math.abs(days(a.filed, filing.filed)) ? b : a)).accn] : null;
  const splits = findSplits(companyfacts), gaps = [], out = [];
  for (const year of years) {
    const versions = filings.map((filing) => ({ filing, lag: Math.round(days(year.end, filing.end) / 365.25) })).filter((x) => x.lag >= 0 && days(year.end, x.filing.filed) > 0)
      .map((x) => ({ ...x, cells: readFiling(reader(x.filing, year, sheetOf(x.filing))) }));
    const f = {};
    for (const field of FIELDS) {
      const printing = versions.filter((x) => x.lag <= PRINTED_LAG[INSTANTS.has(field) ? 'instant' : 'flow']);
      const given = (list) => list.filter((x) => !x.cells[field].reason).map((x) => ({ v: x.cells[field].v, tag: x.cells[field].tag, filed: x.filing.filed, accn: x.filing.accn }));
      let cells = given(printing), reason = null;
      // A balance day two years back stands in a report only as an opening figure (cash, equity). It counts when no balance sheet of a report gives the day.
      if (!cells.length && !['totalDebt', 'currentDebt', 'longTermDebt', 'equity'].includes(field)) cells = given(versions);
      // A nought beside a figure for the same day is a cell without an amount, or a firm that restated a sold business away; the amount stands.
      if (cells.some((x) => x.v !== 0)) cells = cells.filter((x) => x.v !== 0);
      if (cells.length) { const kept = sameScale(cells); if (kept) cells = kept; else { cells = []; reason = 'filings-in-different-units'; } }
      if (!cells.length) {
        const newest = printing[printing.length - 1] || versions[versions.length - 1], why = printing.length ? printing.map((x) => x.cells[field].reason).reverse().find((x) => x !== 'not-reported') : 'day-on-no-balance-sheet';
        gaps.push({ field, end: year.end, reason: reason || (otherCurrency && newest?.cells.assets.reason ? 'not-in-us-dollars' : why || newest?.cells[field].reason || 'not-reported') });
        f[field] = { v: null, filed: null, v1: null, filed1: null, tag: null, ...(SHARE_FIELDS.has(field) && { adj: null }) };
        continue;
      }
      const first = cells[0], last = cells[cells.length - 1];
      f[field] = { v: last.v, filed: last.filed, v1: first.v, filed1: first.filed, tag: last.tag, ...(first.tag !== last.tag && { tag1: first.tag }) };
      if (SHARE_FIELDS.has(field)) {
        f[field].adj = adjustForSplits(last.v, last.filed, splits);
        if (f[field].adj === null) gaps.push({ field: field + '.adj', end: year.end, reason: 'filed-while-the-split-took-effect' });
      }
    }
    const owner = versions.find((x) => x.lag === 0) || versions[0], from = cikOf[owner?.filing.accn];
    out.push({ end: year.end, start: year.start, ...(from && { cik: from }), f });
  }
  // A count a thousand or a million times off both years beside it is in another unit, also where no earnings per share say so.
  for (const field of SHARE_FIELDS) {
    const counts = out.map((y) => y.f[field].adj);
    for (let i = 1; i < out.length - 1; i++) {
      if (!counts[i] || !SCALES.some((k) => [counts[i - 1], counts[i + 1]].every((n) => n && n / counts[i] / k > 0.5 && n / counts[i] / k < 2))) continue;
      out[i].f[field] = { v: null, filed: null, v1: null, filed1: null, tag: null, adj: null };
      gaps.push({ field, end: out[i].end, reason: 'count-in-another-unit' });
    }
  }
  for (let i = 1; i < years.length; i++) {
    const between = days(years[i].end, years[i - 1].end);
    if (between > YEAR_MAX + NEAR_DAYS) gaps.push({ field: '*', end: years[i].end, reason: (shorts.some((s) => s.end > years[i].end && s.end < years[i - 1].end) ? 'short-period-after-this-year' : 'no-annual-report-after-this-year') });
  }
  return { cik: String(companyfacts.cik ?? '').padStart(10, '0'), tickers, name: companyfacts.entityName || null, sic, years: out, splits, shortPeriods: shorts, ...(predecessors.length && { predecessors }), gaps, shareFrozenYears: frozenYears(out) };
}

/**
 * What identifies the figures of a filer when its registrant changes: total assets by balance day, and full-year figures by year end.
 * @param {object} companyfacts SEC company facts of one CIK.
 * @returns {{cik: string, firstReport: (string|null), firstYear: (string|null), assets: string[], flows: string[], accns: string[]}} Keys "end|value"; accns of the periodic reports that give total assets.
 */
function fingerprint(companyfacts) {
  const gaap = companyfacts?.facts?.['us-gaap'] || {}, rows = (t) => (gaap[t]?.units?.USD || []).filter((f) => PERIODIC.test(f.form || '') && f.val);
  const assets = rows('Assets'), flows = ['NetIncomeLoss', 'ProfitLoss', 'IncomeTaxExpenseBenefit', 'NetCashProvidedByUsedInOperatingActivities'].flatMap((t) => rows(t).filter(isYear).map((f) => t + '|' + f.end + '|' + f.val));
  const reports = [...assets, ...rows('NetIncomeLoss')];
  const annual = filingsOf(companyfacts).filings;
  return { cik: String(companyfacts?.cik ?? '').padStart(10, '0'), firstReport: reports.map((f) => f.filed).sort()[0] || null, firstYear: annual.map((f) => f.end).sort()[0] || null, assets: [...new Set(assets.filter((f) => Math.abs(f.val) >= 1e6).map((f) => f.end + '|' + f.val))], flows: [...new Set(flows)], accns: [...new Set(assets.map((f) => f.accn))] };
}

/**
 * Whether one registrant continues another: the newer one presents the older one's figures as its own.
 * Either a report of the newer one, which has no annual report yet, carries an accession number issued to the older one and repeats its total assets, or a report of the newer one repeats total assets and at least two full-year figures to the dollar.
 * @param {object} now Fingerprint of the newer registrant. @param {object} old Fingerprint of the older one.
 * @returns {string|null} The evidence in words, null without proof.
 */
function continues(now, old) {
  if (!now.firstReport || !old.firstYear || old.firstReport >= now.firstReport || (now.firstYear && old.firstYear >= now.firstYear)) return null;
  const assets = now.assets.filter((k) => old.assets.includes(k)), accn = now.accns.find((a) => a.startsWith(old.cik + '-'));
  if (!assets.length) return null;
  if (accn && !now.firstYear) return `report ${accn} of the newer registrant was filed by the older one, total assets ${assets[0].replace('|', ': ')}`;
  const flows = now.flows.filter((k) => old.flows.includes(k));
  return flows.length >= 2 ? `the newer registrant's reports repeat total assets ${assets[0].replace('|', ': ')} and ${flows.length} full-year figures` : null;
}

/**
 * Company facts of a filer with those its predecessor filed before the newer registrant's first report.
 * @param {object} now Company facts of today's registrant. @param {object} old Company facts of the predecessor. @param {string} until Day of the newer registrant's first report.
 * @returns {{facts: object, cikOf: Object<string, string>}} The joined facts under today's CIK, and the predecessor's CIK by accession number.
 */
function joinFacts(now, old, until) {
  const facts = {}, cikOf = {}, oldCik = String(old.cik).padStart(10, '0');
  const add = (source, passes, mark) => {
    for (const [tag, node] of Object.entries(source.facts?.['us-gaap'] || {})) for (const [unit, rows] of Object.entries(node.units || {})) for (const f of rows) {
      if (!passes(f)) continue;
      ((facts[tag] ||= { units: {} }).units[unit] ||= []).push(f);
      if (mark) cikOf[f.accn] = oldCik;
    }
  };
  add(old, (f) => f.filed < until, true);
  add(now, (f) => !cikOf[f.accn], false);
  return { facts: { cik: now.cik, entityName: now.entityName, facts: { 'us-gaap': facts } }, cikOf };
}

module.exports = { FIELDS, annualHistory, findSplits, splitFactor, adjustForSplits, isUsefulRow, fingerprint, continues, joinFacts };
