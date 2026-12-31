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
const { interimOf } = require('./sec-interim.js');
const { ownerFields, isOwnerRow, OWNER_TAGS, NONE } = require('./sec-annual-owners.js');
const DAY = 86400000;
const TEN_K = /^10-KT?(\/A)?$/;
const PERIODIC = /^10-[KQ]T?(\/A)?$/;
const NEAR_DAYS = 10;                    // the same balance day is tagged a few days apart (53-week years)
const YEAR_MIN = 350, YEAR_MAX = 380;    // days from start to end; a 52-week year has 363, a 53-week year 370
const PRINTED_LAG = { flow: 2, instant: 1 }; // years a 10-K prints beside its own: statements of three years, balance sheets of two

const days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const near = (a, b) => Math.abs(days(a, b)) <= NEAR_DAYS;
const close = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b));
const nearMonthEnd = (a, b) => Math.abs(days(a, b)) <= 16; // the statement sets round a day to the end of a month
const isYear = (f) => { const d = f.start ? days(f.start, f.end) : 0; return d >= YEAR_MIN && d <= YEAR_MAX; };

const FIELDS = ['revenue', 'operatingIncome', 'netIncome', 'operatingCashFlow', 'capex', 'freeCashFlow', 'assets', 'currentLiabilities', 'equity', 'longTermDebt', 'currentDebt',
  'shortTermBorrowings', 'financeLeases', 'totalDebt', 'cash', 'shortTermInvestments', 'goodwill', 'depreciation', 'shareBasedCompensation', 'dilutedShares', 'basicShares',
  'pretaxIncome', 'incomeTax', 'interestExpense', 'interestExpenseNet', 'netIncomeAll', 'minorityInterest', 'acquisitions', 'dividendsPaid', 'sharesRepurchased', 'amortizationOfIntangibles'];
const INSTANTS = new Set(['assets', 'currentLiabilities', 'equity', 'longTermDebt', 'currentDebt', 'shortTermBorrowings', 'financeLeases', 'totalDebt', 'cash', 'shortTermInvestments', 'goodwill', 'minorityInterest']);
const SAY_NONE = new Set([NONE, 'no-debt-on-the-statement', 'no-such-line-on-the-statement']);
const DEBT_FIELDS = new Set(['longTermDebt', 'currentDebt', 'shortTermBorrowings', 'totalDebt']);
const SHARE_FIELDS = new Set(['dilutedShares', 'basicShares']);
const NO_DEBT_ROW = 'no-debt-on-the-statement', LESS_THAN_A_PART = 'less-than-a-part-of-it';
/** What speaks against "no debt" where the balance sheet has no row of it: an amount a note gives, or interest paid. */
const againstNoDebt = (parts, interest) => (parts.some((v) => v > 0) ? 'debt-only-in-notes' : interest.some((v) => v > 0) ? 'interest-without-a-row-of-debt' : null);
const DERIVED = 'dilutedSharesDerived', SOMETHING_BETWEEN = 'something-between-net-income-and-earnings-per-share';
const OF_THE_YEAR = new Set([SOMETHING_BETWEEN, 'convertible-debt-in-the-report', 'report-of-an-investment-company', 'earnings-per-share-differ-by-class', 'earnings-per-share-of-one-class-only', 'net-income-of-the-common-shares-not-shown', 'preferred-shares-outstanding', 'interests-of-others-that-can-be-redeemed']);
/** How far a derived count may stand from the next newer one and still be on its basis: less than the smallest usual split, 5 for 4. */
const SAME_BASIS = 1.2;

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
    'DebtSecuritiesAvailableForSaleExcludingAccruedInterestCurrent', 'DebtSecuritiesHeldToMaturityExcludingAccruedInterestAfterAllowanceForCreditLossCurrent', 'AvailableForSaleSecuritiesEquitySecuritiesCurrent', 'DebtSecuritiesCurrent', 'EquitySecuritiesFvNiCurrent', 'TradingSecuritiesCurrent', 'OtherShortTermInvestments', 'CertificatesOfDepositCurrent', 'CertificatesOfDepositAtCarryingValue', 'TimeDepositsAtCarryingValue', 'EquitySecuritiesFVNINoncurrentAndCurrent'],
  diluted: ['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'],
  basic: ['WeightedAverageNumberOfSharesOutstandingBasic', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'],
  epsDiluted: ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted'],
  epsBasic: ['EarningsPerShareBasic', 'EarningsPerShareBasicAndDiluted'],
};
/** Rows of borrowed money on a balance sheet, by what they hold. `any` states no term. */
const DEBT = {
  noncurrent: ['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations', 'LongTermNotesPayable', 'LongTermNotesAndLoans', 'ConvertibleLongTermNotesPayable', 'ConvertibleDebtNoncurrent', 'SeniorLongTermNotes', 'LongTermLineOfCredit', 'SecuredLongTermDebt',
    'UnsecuredLongTermDebt', 'OtherLongTermDebtNoncurrent', 'OtherLongTermDebt', 'LongTermLoansPayable', 'LongTermLoansFromBank', 'NotesPayableRelatedPartiesNoncurrent', 'OtherLoansPayableLongTerm', 'SubordinatedLongTermDebt', 'ConvertibleSubordinatedDebtNoncurrent',
    'OtherLongTermNotesPayable', 'LongTermCommercialPaperNoncurrent', 'MediumtermNotesNoncurrent', 'LongTermPollutionControlBond', 'LongTermConstructionLoan', 'JuniorSubordinatedLongTermNotes', 'SpecialAssessmentBondNoncurrent', 'NotesPayableToBankNoncurrent', 'CommercialPaperNoncurrent', 'LongtermFederalHomeLoanBankAdvancesNoncurrent', 'JuniorSubordinatedDebentureOwedToUnconsolidatedSubsidiaryTrustNoncurrent'],
  current: ['LongTermDebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent', 'ConvertibleNotesPayableCurrent', 'ConvertibleDebtCurrent', 'SecuredDebtCurrent', 'UnsecuredDebtCurrent', 'SeniorNotesCurrent', 'NotesPayableCurrent', 'LoansPayableCurrent',
    'NotesPayableRelatedPartiesClassifiedCurrent', 'NotesAndLoansPayableCurrent', 'OtherLongTermDebtCurrent', 'OtherNotesPayableCurrent', 'OtherLoansPayableCurrent', 'SubordinatedDebtCurrent', 'ConvertibleSubordinatedDebtCurrent', 'MediumtermNotesCurrent', 'OtherNotesPayableRelatedPartiesClassifiedCurrent', 'NotesPayableToBankCurrent', 'LoansPayableToBankCurrent'],
  short: ['ShortTermBorrowings', 'CommercialPaper', 'LinesOfCreditCurrent', 'OtherShortTermBorrowings', 'ShortTermBankLoansAndNotesPayable', 'BankOverdrafts', 'ShortTermNonBankLoansAndNotesPayable', 'BridgeLoan'],
  allCurrent: ['DebtCurrent'],
  any: ['LongTermDebt', 'DebtInstrumentCarryingAmount', 'NotesPayable', 'SecuredDebt', 'UnsecuredDebt', 'SeniorNotes', 'LineOfCredit', 'ConvertibleNotesPayable', 'ConvertibleDebt', 'LoansPayable', 'NotesAndLoansPayable', 'DebtAndCapitalLeaseObligations', 'LoansPayableToBank', 'NotesPayableToBank',
    'LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities', 'DebtLongtermAndShorttermCombinedAmount', 'OtherBorrowings', 'SubordinatedDebt', 'JuniorSubordinatedNotes', 'NotesPayableRelatedPartiesCurrentAndNoncurrent', 'OtherNotesPayable', 'MediumTermNotes', 'OtherLoansPayable', 'ConvertibleSubordinatedDebt',
    'NonRecourseDebt', 'WarehouseAgreementBorrowings', 'BankLoans', 'ConstructionLoan', 'BorrowedFunds', 'SurplusNotes', 'OtherSecuredFinancings', 'SecuredDebtOther', 'TransfersAccountedForAsSecuredBorrowingsAssociatedLiabilitiesCarryingAmount',
    'JuniorSubordinatedDebentureOwedToUnconsolidatedSubsidiaryTrust', 'FederalHomeLoanBankAdvancesLongTerm', 'AdvancesFromFederalHomeLoanBanks'],
};
const DEBT_KIND = new Map(Object.entries(DEBT).flatMap(([kind, tags]) => tags.map((t) => [t, kind])));
const LEASES = {
  total: ['FinanceLeaseLiability', 'CapitalLeaseObligations'],
  pairs: [['FinanceLeaseLiabilityCurrent', 'FinanceLeaseLiabilityNoncurrent'], ['CapitalLeaseObligationsCurrent', 'CapitalLeaseObligationsNoncurrent']],
};
/** A liability row that speaks of borrowed money, whatever its tag; receivables, interest, taxes and reserves are none. */
const SAYS_DEBT = /\b(debts?|borrowings?|notes?|loans?|commercial paper|line of credit|lines of credit|credit (facilit(y|ies)|agreements?)|(warehouse|liquidity|funding|refinancing|securiti[sz]ation) facilit(y|ies)|debentures?|bonds?|mortgages?|term loan|revolver|revolving|indebtedness|borrowed (funds|money)|(term|warehouse|secured|bank|securiti[sz]ation) financings|FHLB (\w+ )?advances?|advances? from (the )?FHLB)(?=\b|long|related)/i;
const NO_DEBT = /receivable|accrued|interest payable|deferred|\btax|held for sale|investment|securities|\bheld[- ]to|cash|warrant|derivative|\bstock\b|equity|allowance|accounts payable|issuance cost|\bsee note|\(note|^commitments|settlement|\breserves?\b|guarant|\bESOP\b|conversion|embedded|beneficial|escrow|contingen|\bloans? to\b|benefit|participation/i, FED = /\bfederal reserve\b/gi;
/** Labels that begin with the name of a borrowing, and those that name more than a borrowing or an amount taken off it. */
const NAMES_DEBT = /^\W*((total|current|portion|maturities|installments?|of|long-?term|short-?term|senior|convertible|secured|unsecured|subordinated|junior|mortgages?|term|revolving|bank|promissory|related|party|other|notes?|loans?|bonds?|debentures?|and|&)\W+)*(debts?|borrowings?|notes?|loans?|commercial paper|lines? of credit|credit (facilit(y|ies)|agreements?)|debentures?|bonds?|mortgages?|revolver|indebtedness|borrowed (funds|money))\b/i;
const MIXED_DEBT = /accounts?\b|\btrade\b|other (current |long-?term |non-?current )?liabilit|\bpayables\b|discount|premium|\binterest\b|^\W*less\b|\bfees?\b|bonus|subscription(?! (credit|loan|facilit|line))/i;
const OTHER_THAN_DEBT = /Insurance|Revenue|ContractWithCustomer|Tax(es)?(?!Exempt)|Investments?(Current|Noncurrent)?$|Pension|OperatingLease|AssetRetirement|Compensation|Dividends|CommonStock|PreferredStock|PropertyPlant/;
/** Labels of liabilities that are no borrowed money: they overrule the name of a tag that speaks of it. */
const OTHER_LIABILITY = /\bfees?\b|\btax(es)?\b(?! credit)|\bdividends?\b|\bpayroll\b(?! protection)|\bcompensation\b|\bsalar(y|ies)\b|\bwages\b|\baccounts payable\b|\b(shares?|stock) (to be issued|payable|subscriptions?)\b|\bsecurity deposits?\b|\bcontract liabilit|\bgovernment grants?\b|\bdonated capital\b|\bforgiveness of\b/i;
const FLOOR_PLAN = /\bfloor[- ]?plan(s|ning)?\b|\binventory financing\b/i, NO_FLOOR_PLAN = /receivable|\binterest\b|assistance|deposit|prepaid|\bcash\b|\bcosts?\b|\bassets?\b|\boffset|\bequity\b/i;
/** Money lent against securities, which totalDebt leaves out: named together with a borrowing, the row is both. */
const LENT_ON_SECURITIES = /\brepurchase\b|\bsecurities (sold|loaned|lending)\b/i, NAMES_BORROWING = /\b(borrowings?|borrowed|debt|FHLB|notes? payable|loans? payable|commercial paper|lines? of credit|credit|warehouse)\b/i;
/** Money borrowed from day to day or against securities: not counted, but a printed total may hold it. */
const LENT_BY_BANKS = /federal funds purchased|(agreements?|sold) .*\brepurchase|repurchase agreements?/i;
const OPERATING_LEASES = /\boperating leases?\b.*\b(liabilit|obligation)/i, ONLY_LEASES = /^\W*((total|current|non-?current|long-?term|short-?term|portion|maturities|due|of|net|less|finance|financing|capital|operating|and|under|obligations?|liabilit(y|ies))\W+)*leas(e|es|ing)\b/i;
const wordsOf = (tag) => tag.replace(/(Excluding|ExcludedFrom|OtherTh[ae]n|NetOf|Before(?=[A-Z])).*/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/Shortterm/g, 'Short term').replace(/Longterm/g, 'Long term').replace(/\b(Debt|Loans?|Notes?|Borrowings?)(and|or)\b/g, '$1 $2');
/** A label without what it was reduced by and without its reference to a note. */
const plainLabel = (label) => label.replace(/\W*\(?\b(see|refer to|includes?|including)\b.*$/i, '').replace(/[-(,.\s]*\bnotes?\s+([a-z]|\d{1,2})\b[\s\S]*$/i, '').replace(/(\w)\W+(less|net( of)?)\b.*$/i, '$1') || label;

/**
 * What a row below the assets is: a kind of DEBT, 'open' for a borrowing without a tag of the list, 'unclear' for a borrowing mixed with something else, null for anything else.
 * The label decides; the name of the filer's own tag speaks where the label is only a heading's item ("Financial Products").
 */
function debtKind(x) {
  // A usual tag of debt with leases on a row for leases alone (AtriCure's "Current lease liabilities").
  if (ONLY_LEASES.test(x.label) && !SAYS_DEBT.test(x.label)) return null;
  // Stock of goods bought on credit from a lender is borrowed money, also among the accounts payable (AutoNation, ePlus, Insight, Rush alike); named together with others the row is both.
  if (FLOOR_PLAN.test(x.label) && !NO_FLOOR_PLAN.test(x.label)) return FLOOR_PLAN.test(plainLabel(x.label)) && !/payables?\W*(and|&|,)\W|\bother\b/i.test(x.label) ? DEBT_KIND.get(x.tag) || 'open' : 'unclear';
  const label = plainLabel(x.label), other = OTHER_LIABILITY.test(label) && !SAYS_DEBT.test(label) && !/debt|floor ?plan|\bbank\b/i.test(label);
  if (other) return null;
  if (DEBT_KIND.has(x.tag)) return DEBT_KIND.get(x.tag);
  if (TAGS.has(x.tag) || /^TemporaryEquity|OfTheEquityComponent$|DisposalGroup|DebtEquity$/.test(x.tag)) return null;
  // The end of a tag that only repeats the label's reference to a note is no word of its own ("DonatedCapitalNote", "Donated Capital (Note 3)").
  const text = SAYS_DEBT.test(label) ? label : x.own && !/\blease/i.test(label) ? wordsOf(label === x.label ? x.tag : x.tag.replace(/Notes?[A-Z0-9]{0,3}$/, '')) : '';
  // Hedges of notes, warrants and derivatives cut out of notes are no borrowed money themselves.
  if (/\bnotes? hedges?\b|\bwarrants?\W*$/i.test(label) || (/\bderivatives?( (liabilit|instrument)|\W*$)/i.test(label) && !/\band\b|&|includ/i.test(label)) || /\b(forward|rate lock|sales?)\b.*\bcommitments?\b|\bmortgage funds?\b/i.test(label)) return null;
  if (/^\W*(less\W+)?(unamortized |deferred )?(debt|loan|notes?) (issuance|issue|financing|origination) (costs?|expenses?)\b/i.test(label)) return null;
  if (!SAYS_DEBT.test(text) || /receivable|\b(due|owed) from\b/i.test(text) || /Receivable$/.test(x.tag)) return null;
  if (/^LiabilitiesOtherThan/.test(x.tag)) return 'unclear';
  const bare = text.replace(FED, '').replace(/\b(trust preferred|capital|debt) securities\b|\bvariable interest entit(y|ies)\b/gi, '');
  if (NO_DEBT.test(bare)) return NAMES_DEBT.test(text) || (LENT_ON_SECURITIES.test(bare) && NAMES_BORROWING.test(bare) && !/receivable|resell|\bheld\b/i.test(bare)) ? 'unclear' : null;
  // A usual tag that names another thing than its label ("AccruedInsuranceNoncurrent", labelled long-term debt: Dycom): one of the two is wrong.
  return MIXED_DEBT.test(bare) || (/\brepurchase (agreements?|obligations?|facilit(y|ies)),? (and|&)|(\band|&|,) (master )?repurchase\b/i.test(bare) && NAMES_BORROWING.test(bare)) || (!x.own && OTHER_THAN_DEBT.test(x.tag)) ? 'unclear' : 'open';
}
/** A row of current assets that is an investment, whatever its tag. */
const SAYS_INVESTMENT = /\b(short-?term|marketable|current|temporary|financial)\b.{0,30}\b(investments?|securities)\b|^\W*(total )?investments?\W*$|\binvestment securities\b|\binvestments? in (marketable |debt |equity )?securities\b|\bavailable[- ]for[- ]sale\b|\bheld[- ]to[- ]maturity\b|\b(debt|equity|trading) securities\b|\btrading\b.*\bsecurities\b|certificates? of deposit|time deposits?|\btreasury (bills?|securities|notes?)|^\W*securities\W*$|\bmutual funds?\b/i;
const NO_INVESTMENT = /restrict|\bassets? (available|held)\b|receivable|\bcash\b|deferred|\btax|prepaid|pledged|collateral|\btrusts?\b|held[- ]for|affiliat|associated|joint venture|\bleas|real estate|property|related part|equity method|investee|customers?|security deposit|\bincome\b|\binterest\b|non-?marketable|liabilit|repurchase|resell|borrowed|inventor|long-?term/i;
/** The printed name of a total of revenue, not of one kind of it. */
const TOTAL_REVENUE = /^total\s+(net\s+)?(operating\s+)?(revenues?|sales)(,?\s*net\b.*|\s+and other( income)?)?\W*$/i;
/** Tags of revenue rows, without costs, gains and interest. */
const RENTS = new Set(['OperatingLeaseLeaseIncome', 'OperatingLeaseLeaseIncomeLeasePayments', 'LeaseIncome', 'OperatingLeasesIncomeStatementLeaseRevenue', 'OperatingLeasesIncomeStatementMinimumLeaseRevenue', 'CapitalLeasesIncomeStatementLeaseRevenue', 'CapitalLeasesIncomeStatementDirectFinancingLeaseRevenue']);
const SAYS_REVENUE = (tag) => RENTS.has(tag) || (/Revenue|Sales/.test(tag) && !/Cost|Expense|Interest|Marketing|Gain|Income|Tax/.test(tag));
const BANK_ROWS = new Set(['InterestIncomeExpenseNet', 'InterestExpenseOperating', 'InterestAndDividendIncomeOperating', 'InterestIncomeExpenseAfterProvisionForLoanLoss']);
/** A row the statement itself calls capital expenditures, and a row that buys a business, a plant or a stake whatever its tag. */
const CALLED_CAPEX = /\b(capital|construction)\b.{0,40}\b(expenditures?|spending)\b/i, NOT_CAPEX = /expenditures? for acquisitions?\b|discontinued|accrued|payable|proceeds|not yet paid|unpaid|non-?cash|(?<!net of )reimburse|financed|funded/i;
const BUYS = (label) => /expenditures? for acquisitions?\b|\bcash acquired\b/i.test(label) || (!CALLED_CAPEX.test(label) && /\bacquisitions?\b|\bacquired\b/i.test(label) && !/\bpropert|equip|\bplant\b|fixed|capital|premises|furniture|software|vehicle|vessel|building|machinery|computer|leasehold|tangible|long-?lived/i.test(label));
/** Usual tags for another payment: their row is no purchase of property, whatever its label says (Dycom's label and tag of two rows stand crosswise). */
const OTHER_THAN_CAPEX = /Business|Investments$|EquityMethod|Loans|Financing|Affiliates|LeaseReceivables|^NetCash/;
const BUILDING_WORK = /\b(improvements?|(re)?develop(ment|ing)|construction)\b/i, NO_BUILDING_WORK = /proceeds|sales?\b|reimburse|accrued|payable|loans?\b|software|research|receivable|unpaid|non-?cash|deposit|escrow|joint venture|unconsolidated|unproved|affiliate/i;
const SAYS_CAPEX = /capital (\w+ )?expenditure|property|properties|equipment|\bplants?\b|(fixed|capital) assets|construction|\badditions? to\b|expenditures? for/i;
const NO_PURCHASE = /proceeds|transfer|\bsales?\b|disposal|gain|loss|deprec|impair|accrued|non-?cash|payable|\bleas(e|es|ing)\b|\btax|loans?\b|receivable|^(?!.*(propert|equipment)).*intangib|financing|\bfinanced|debt|mortgage|reimburse|insurance|deposits?\b|principal|other investing/i;
/** A row that is the purchase of property and equipment by its name, whatever its tag. */
const NAMES_CAPEX = (label) => (CALLED_CAPEX.test(label) && !NOT_CAPEX.test(label)) || (/\b(purchases?|acquisitions?|additions?|expenditures?|payments?|investments?|invest(ed|ing)|spending|construction|acquire)\b/i.test(label) && /\b(propert(y|ies)|plants?|premises|buildings?)\b.{0,30}\bequipment\b|\b(fixed|capital) assets\b|\bplant construction\b/i.test(label));
/** A further row of property and equipment, by the name of what is bought or built, and the names that make such a row something else: equipment to let, bought businesses, prepayments, movements without a payment. */
const EQUIPMENT = /\bequipment\b|\bfurniture\b|\bfurnishings\b|\bfixtures\b|\bmachinery\b|\b(vehicles?|automobiles?|trucks?|aircraft|airplanes?|vessels?|tooling)\b|\b(leasehold|building) improvements?\b|\bcomputers?\b(?! software)|\bnew-?builds?\b|\b(fixed|capital) assets\b|\bconstruction[- ]in[- ](progress|process)\b/i;
const WELLS_AND_MINES = /^(?=.*(\badditions?\b|develop|drill|explor|\bexpenditures?\b|\binvestments? in\b|\bwells?\b.*\bcosts?\b)).*(\b(oil|gas|minerals?|mining|mines?|unproved|proved)\b.*\bpropert(y|ies)\b|\bmine development\b|\bdrilling\b.*\b(costs?|activities|completion)\b|\bwells?\b)|^\W*(crude |natural )?(oil|gas)\b[^,;]*\bpropert(y|ies)\W*$/i;
const NOT_MORE_CAPEX = /\b(re)?leased?\b|\brent(al|ed)?s?\b|held for|\bcustomers?\b|subscriber|third part|inventor|discontinued|\bchanges?\b|increase.*decrease|decrease.*increase|prepa(id|y)|\badvances?\b|pre-?deliver|down payment|deposit|refund|grant|receipt|rebate|\bfees?\b|\bO?REO\b|foreclosed|repossess|real estate owned|other real estate|remov|retire|abandon|reclamation|recover|business|dealership|intangible|revenue[- ]earning|purchase agreement|to be placed|return|credits?|and other investments|writ(e|ten)|amorti|expensed?s?\b|issued|book value|provision|\breserves?\b|restructuring|charges|investing activities|(vehicle|therapeutic|customer usage) programs?\b|inflow|divest|reclass|subsid(y|ies)\b|supplies|consigned|decontamination|liabilit|investment vehicles|asset acquisition|cash acquired|acquired in|acquisitions? of (and|real estate)|transactions|funding agreement|right to use|\bsold\b|escrow|for related part(y|ies)|investments? in (?!.*(propert|equipment|fixed))/i;
const MORE_CAPEX = (label) => !NOT_MORE_CAPEX.test(label) && !NOT_CAPEX.test(label) && !NO_PURCHASE.test(label) && !BUYS(label) && (EQUIPMENT.test(label) || WELLS_AND_MINES.test(label) || CALLED_CAPEX.test(label));
/** Oil, gas, mineral or other properties bought from others, beside the filer's own building and drilling. */
const BOUGHT_PROPERTY = (label) => /\bacquisitions?\b|\bacquired\b/i.test(label) && /\bpropert(y|ies)\b/i.test(label) && !/equipment|develop|explor|drill|addition|expenditure|construct|improve/i.test(label);
/** A name that leaves something out: the rest stands in another row. Leaving out bought businesses leaves out nothing. */
const PART_OF_CAPEX = (label) => /^\W*((purchases?|acquisitions?|additions?|expenditures?|payments?|investments?|capital|of|to|for|in)\W+)*(all )?other\b(?! (long|tangible))|\bnon-?(rental|vehicle|fleet)\b/i.test(label) || /\b(excluding|exclusive of|other than)\b(?!.*\b(acqui|business|discontinued|non-?cash|accru|afudc|(finance|capital) leases|allowance for|inventor))/i.test(label);
/** A name for one kind of capital expenditures ("Capital maintenance expenditures"): the whole only together with the rows beside it. */
const KIND_OF_CAPEX = (label) => /\bcapital (project|maintenance|growth|expansion|improvement)s? (expenditures?|spending)\b|\b(maintenance|growth|expansion|sustaining|development) capital (expenditures?|spending)\b/i.test(label);
/** A row that prints interest after interest income; one that mixes it with other things or only takes off capitalized interest is none. */
const NET_INTEREST = ({ label, tag }) => /\binterest\b/i.test(label) && (/\bnet\b|\((income|expense|revenue)\)/i.test(label) || (T.interestNet.includes(tag) && /^\W*interest\W*$/i.test(label))) && !/controlling|minority|capitali[sz]ed|\bother\b|\btax|partner|swap|dividend|investment income|provision|allowance|\bfees?\b|amorti|loss|gain|financing|related part|affiliat/i.test(label);
/** A row that nets interest together with something else ("Interest and other income (expense), net"); one that only takes off capitalized interest is gross. */
const MIXED_INTEREST = ({ label }) => /\binterest\b/i.test(label) && /\bnet\b|\((income|expense|revenue)s?\)|\bincome\b.*\bexpenses?\b|\bexpenses?\b.*\bincome\b/i.test(label) && !/controlling|minority|partner|\bbefore\b|\bafter\b|net (income|loss|earnings)|per share|comprehensive|attributable|\btax|provision|swap/i.test(label) && (!/capitali[sz]ed/i.test(label) || /\b(interest|investment|other) income\b/i.test(label));
/** A row called the result of the operations and nothing more, whatever its tag. */
const OPERATING_RESULT = ({ label, tag }) => /\boperat/i.test(label) && /income|loss|profit|earnings/i.test(label) && !/Discontinued|DisposalGroup/.test(tag) && /^\W*((total|net|consolidated|income|profits?|earnings|loss(es)?|gain|and|or|from|operating|operations)\W*)+$/i.test(label);
/** Rows between the operating result and the income before taxes. */
const BESIDE_INTEREST = /interest|other|non-?operating|foreign|currency|exchange|gain|loss|equity|investment|dividend|extinguish|pension|benefit|impairment|warrant|derivative|fair value|miscellaneous|restructuring|merger|litigation|settlement/i;
const SAYS_COST = /expens|\bcosts?\b|deprec|amorti|provision|compensation|salar|wages|\brents?\b|taxes|\bfees\b|purchased|\bfuel\b|maintenance|research|administrative|marketing|advertising|occupancy|professional|supplies|insurance|\blosses\b/i;
/** A row that adds to the income by the name of its tag, as filers mean it unless they turned the sign. */
const ADDS = (tag) => /Income|Gain|Revenue|Earnings|Sales/.test(tag) && !/^(Loss|Expense|Cost|Income.?Tax)|LossesAndAdjustment|InterestExpense/.test(tag);
const COSTS = ['SellingGeneralAndAdministrativeExpense', 'ResearchAndDevelopmentExpense'];

const INVESTING = ['NetCashProvidedByUsedInInvestingActivities', 'NetCashProvidedByUsedInInvestingActivitiesContinuingOperations'];
const TAGS = new Set([...Object.values(T).flat(), ...Object.values(DEBT).flat(), ...LEASES.total, ...LEASES.pairs.flat(), 'OperatingIncomeLoss', 'NetIncomeLoss', 'ProfitLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic',
  'NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations', 'CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations', ...INVESTING, 'PaymentsToAcquireRealEstate', 'Assets', 'LiabilitiesCurrent', 'LiabilitiesAndStockholdersEquity', 'StockholdersEquity', 'MinorityInterest',
  'RedeemableNoncontrollingInterestEquityCarryingAmount', 'Goodwill', 'Depreciation', 'ShareBasedCompensation', 'AllocatedShareBasedCompensationExpense', 'IncomeTaxExpenseBenefit', 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic',
  'IncomeLossFromContinuingOperationsBeforeIncomeTaxesForeign', 'GrossProfit', 'CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold', 'CostsAndExpenses', 'OperatingExpenses', 'InvestmentIncomeInterest', ...COSTS]);

/**
 * Whether a printed row matters to a rule of this module, so that a caller can drop the others.
 * @param {string} statement BS, IS, CI or CF. @param {string} tag Tag of the row. @param {boolean} own Whether it is a tag of the filer's own. @param {string} label Printed label.
 * @returns {boolean} true when the row must be handed to annualHistory.
 */
function isUsefulRow(statement, tag, own, label) {
  return isRowOfResults(statement, tag, own, label) || isOwnerRow(statement, tag, own, label);
}

/** The rows of every field but those of lib/sec-annual-owners.js, which are kept apart: a rule that looks at the rows beside one must not see them. */
function isRowOfResults(statement, tag, own, label) {
  if (TAGS.has(tag)) return true;
  if (statement === 'BS') return OPERATING_LEASES.test(label) || tag === 'Liabilities' || tag === 'AssetsCurrent' || LENT_BY_BANKS.test(label) || debtKind({ tag, own, label }) !== null || (SAYS_INVESTMENT.test(label) && !NO_INVESTMENT.test(label));
  if (statement === 'CF') return (WRITES_OFF.test(label) && !/^Accumulated/.test(tag)) || PAID_IN_SHARES.test(label) || IS_SOFTWARE({ tag, own, label }) || (SAYS_CAPEX.test(label) || BUILDING_WORK.test(label) || MORE_CAPEX(label)) && (own || /^Payments/.test(tag));
  return SAYS_REVENUE(tag) || BANK_ROWS.has(tag) || OPERATING_RESULT({ label, tag }) || ((BESIDE_INTEREST.test(label) || SAYS_COST.test(label)) && !/per share|comprehensive|before|attributable|controlling/i.test(label));
}

/** What a figure must be given in to be the thing its tag names: dollars, shares, or dollars per share, which the statement sets often write as plain dollars. */
const PER_SHARE = /^EarningsPerShare|Per([A-Z]\w+)?(Share|Unit)$/, COUNT = /^WeightedAverageNumber\w*Outstanding|Shares(Outstanding|Issued)$/;
const inItsUnit = (tag, unit) => (PER_SHARE.test(tag) && !/^DilutiveSecurities/.test(tag) ? unit === 'USD/shares' || unit === 'USD' : COUNT.test(tag) ? unit === 'shares' : unit === 'USD');

/** Amounts no field shows under that tag alone, that prove or rule out others. */
const PROOF = /^(Liabilities|PaymentsToDevelopSoftware|PaymentsForSoftware|PaymentsToAcquireSoftware|LiabilitiesSubjectToCompromise\w*|NetCashProvidedByUsedIn(Investing|Financing)Activities|EffectOfExchangeRate\w*|Cash\w*PeriodIncreaseDecrease\w*)$/;

/** The filings of a company-facts file: accn -> { accn, form, filed, facts: tag -> [{start, end, val}], odd: the same for figures in another unit than the tag asks for }, and the period each one reports. */
function filingsOf(companyfacts, printed = new Set()) {
  const out = new Map(), ends = new Map(), gaap = companyfacts?.facts?.['us-gaap'] || {};
  const odd = [];
  let otherCurrency = false;
  for (const [tag, node] of Object.entries(gaap)) for (const [unit, rows] of Object.entries(node.units || {})) {
    if (tag === 'Assets' && unit !== 'USD' && /^[A-Z]{3}$/.test(unit) && rows.some((f) => TEN_K.test(f.form || ''))) otherCurrency = true;
    // These tags are read as amounts; the others only show that something is there.
    const read = TAGS.has(tag) || OWNER_TAGS.has(tag) || SAYS_REVENUE(tag) || printed.has(tag), fits = !read || inItsUnit(tag, unit);
    if (!fits) for (const f of rows) if (TEN_K.test(f.form || '') && f.accn && f.end && Number.isFinite(f.val)) odd.push([tag, f]);
    if (unit !== 'USD' && unit !== 'shares' && unit !== 'USD/shares') continue;
    const wanted = read || PROOF.test(tag) || (BETWEEN.test(tag) && !NOT_BETWEEN.test(tag)) || PREFERRED.test(tag) || /^CommonStockShares(Outstanding|Issued)$/.test(tag) || tag === 'NetIncomeLossAvailableToCommonStockholdersDiluted' || DISCONTINUED.test(tag) || INVESTMENT_COMPANY.test(tag) || REDEEMABLE.test(tag) || MINORITY.test(tag) || (CONVERTIBLE.test(tag) && !NOT_CONVERTIBLE.test(tag));
    for (const f of rows) {
      if (!TEN_K.test(f.form || '') || !f.accn || !f.filed || !f.end || !Number.isFinite(f.val)) continue;
      let filing = out.get(f.accn);
      if (!filing) { out.set(f.accn, filing = { accn: f.accn, form: f.form, filed: f.filed, facts: new Map(), odd: new Map() }); ends.set(f.accn, new Map()); }
      if (f.end <= f.filed) { const e = ends.get(f.accn); e.set(f.end, (e.get(f.end) || 0) + 1); }
      if (wanted && fits) { const list = filing.facts.get(tag); if (list) list.push(f); else filing.facts.set(tag, [f]); }
    }
  }
  for (const [tag, f] of odd) { const filing = out.get(f.accn), list = filing?.odd.get(tag); if (list) list.push(f); else filing?.odd.set(tag, [f]); }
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

const NEAREST = ':of-the-nearest-report';
/** Amounts between the net income and what the earnings per share are computed from, and preferred shares, also where only a note gives them. */
const BETWEEN = /Participating|Preferred.*(Dividend|Redemption|Accretion|Premium|Discount|InducedConversion|DeemedDividend)|Dividends?.*Preferred|DeemedDividend|AccretionToRedemption|InterestOnConvertibleDebt|NetIncomeLossAttributableToParentDiluted|DilutiveSecurities|GeneralPartner|LimitedPartner/, NOT_BETWEEN = /Shares|(?<!EffectOnBasicEarnings)PerShare|PerUnit|Number|Loans|Policy|Policies|Rights|Payments|Proceeds|Payable/;
const PREFERRED = /^(Convertible)?PreferredStock(Value|SharesOutstanding|SharesIssued$|Including)|^TemporaryEquity(CarryingAmount|SharesOutstanding)/;
/** Tags that show what stands in the way of a derived count, also where only a note gives them. */
const DISCONTINUED = /^(IncomeLossFrom(Continuing|Discontinued)Operations.*|DiscontinuedOperation.*(IncomeLoss|GainLoss).*)$/;
const INVESTMENT_COMPANY = /^(InvestmentCompany|GrossInvestmentIncomeOperating$|InvestmentOwnedAt)/;
const REDEEMABLE = /Redeemable.*Noncontrolling|Noncontrolling.*Redeem|^TemporaryEquity(Carrying|Redemption|Accretion)/, REDEEMABLE_EQUITY = /^RedeemableNoncontrollingInterestEquity\w*(CarryingAmount|FairValue|RedemptionValue)$/;
const MINORITY = /MinorityInterest|Noncontrolling/, NOT_MINORITY = /BeforeIncomeTaxes|^IncomeLossFromContinuingOperations/;
const CONVERTIBLE = /Convertible|ConversionOf(Debt|Notes)/, NOT_CONVERTIBLE = /Preferred|PerShare|Rate|Ratio|Price|Percentage|Term|Days|Authorized/;
/** The smallest earnings per share a count is derived from: the rounding to the cent then moves the count by at most 0.5 %. */
const LEAST_EPS = 1;
const no = (reason) => ({ reason });
const yes = (v, tag) => ({ v, tag });
/** A nought read from a printed cell without an amount. */
const dashed = (tag) => ({ v: 0, tag, dash: true });

/**
 * One filing read for one year: values by tag, and where the report prints them.
 * `figures` are what the statement sets know and company facts do not: values of the filer's own tags, values by part (class of shares, line of business), and empty cells (val null).
 */
function reader(filing, year, { sheet = null, all = sheet, borrowed = false, from = null } = {}, figures = null, others = () => [], filer = {}) {
  const cache = new Map(), has = (v) => v !== undefined && v !== null;
  const ofPeriod = (tag, instant) => (figures || []).filter((f) => f.tag === tag && f.flow === !instant && nearMonthEnd(f.end, year.end));
  const fits = (f) => !has(f.val) || inItsUnit(f.tag, f.unit), figuresOf = (tag, instant) => ofPeriod(tag, instant).filter(fits);
  /** An amount of this row and period in another currency, or one that is no amount: the cell is neither empty nor a figure. */
  const inAnotherUnit = (tag, instant) => ofPeriod(tag, instant).some((f) => !fits(f)) || (filing.odd.get(tag) || []).some((f) => near(f.end, year.end) && (instant ? !f.start : isYear(f)));
  const figuresOfAnyUnit = (tag, instant) => { const parts = ofPeriod(tag, instant).filter((f) => has(f.val) && f.part.includes('=')); return parts.some((f) => !fits(f)) && parts.some(fits); };
  let met = false;
  const plain = (tag, instant) => {
    const fits = (filing.facts.get(tag) || []).filter((f) => near(f.end, year.end) && (instant ? !f.start : isYear(f)));
    const exact = fits.filter((f) => f.end === year.end), rows = exact.length ? exact : fits;
    let v = rows.length ? rows[0].val : undefined;
    // Two figures for one row and one period: the longer number where one is the other rounded, none where they differ.
    for (const f of rows) { if (v !== null && f.val !== v) v = close(f.val, v, 0.01) ? [v, f.val].sort((a, b) => String(b).replace(/0+$/, '').length - String(a).replace(/0+$/, '').length)[0] : null; }
    return v;
  };
  /** Values of a tag by the parts of one axis, e.g. by class of shares: axis -> part -> value. */
  const partsOf = (tag, instant) => {
    const out = new Map();
    for (const f of figuresOf(tag, instant)) if (has(f.val) && f.part.includes('=') && !/preferred/i.test(f.part)) { const [axis, part] = f.part.split('='); if (!out.has(axis)) out.set(axis, new Map()); out.get(axis).set(part, f.val); }
    return out;
  };
  const sumOf = (parts) => [...parts.values()].reduce((s, v) => s + v, 0);
  /** Which parts of an axis make up the whole of this report: those of a balance sheet row whose own total is their sum, on any day the report prints. Found once per report and axis. */
  const wholes = () => {
    if (filing.wholes) return filing.wholes;
    // An axis with amounts in other currencies lists one borrowing by its currency, drawn and refinanced alike, and is no split of a row (Edwards 0001047469-11-001550: 55.3 million of loans in euros and yen beside a printed dash).
    const out = [], days = new Map(), axisOf = (f) => f.part.split('=')[0], money = new Set((figures || []).filter((f) => !f.flow && has(f.val) && !fits(f) && f.part.includes('=')).map((f) => f.tag + '|' + axisOf(f)));
    for (const f of figures || []) if (!f.flow && has(f.val) && fits(f) && f.part.includes('=') && !money.has(f.tag + '|' + axisOf(f)) && sheet.some((x) => x.tag === f.tag && x.statement === 'BS')) { const key = [f.tag, f.end, f.part.split('=')[0]].join('|'); if (!days.has(key)) days.set(key, new Map()); days.get(key).set(f.part.split('=')[1], f.val); }
    for (const [key, parts] of days) {
      const [tag, end, axis] = key.split('|');
      if (parts.size > 1 && (filing.facts.get(tag) || []).some((f) => !f.start && nearMonthEnd(f.end, end) && f.val === sumOf(parts))) out.push({ axis, names: [...parts.keys()] });
    }
    return (filing.wholes = out);
  };
  /** The sum of the parts that make up the whole; none where a single part of another axis is larger: the tag then stands for more than one row; nor where the report also gives what is offset between the parts, or lists guarantors, whose equity stands in the parent's again. */
  const byParts = (tag, instant) => {
    const axes = borrowed || !sheet ? [] : partsOf(tag, instant);
    for (const [axis, parts] of axes) {
      const whole = wholes().find((w) => w.axis === axis && w.names.every((n) => parts.has(n)));
      // A part beyond them may only repeat one of them under another name.
      if (whole && [...parts].every(([n, v]) => whole.names.includes(n) || whole.names.some((m) => parts.get(m) === v))) {
        const sum = whole.names.reduce((s, n) => s + parts.get(n), 0);
        const offset = [...axes].some(([other, list]) => other !== axis && [...list].some(([n, v]) => v && /eliminat|offset/i.test(n))) || (tag !== 'Assets' && whole.names.some((n) => /guarantor/i.test(n)));
        return offset || [...axes].some(([other, list]) => other !== axis && !/^FairValue/.test(other) && [...list.values()].some((v) => v > sum && !close(v, sum, 0.01))) ? undefined : sum;
      }
    }
    return undefined;
  };
  const value = (tag, instant) => {
    const key = tag + (instant ? '|i' : '');
    if (cache.has(key)) { met ||= cache.get(key) === null && inAnotherUnit(tag, instant); return cache.get(key); }
    let v = plain(tag, instant);
    // An amount of a part in another currency belongs to the row too: what the other parts add up to is not its whole, whichever row shows them to be complete.
    if (v === undefined && figuresOfAnyUnit(tag, instant)) { v = null; met = true; }
    if (v === undefined) {
      const own = [...new Set(figuresOf(tag, instant).filter((f) => !f.part && has(f.val)).map((f) => f.val))];
      v = own.length > 1 ? null : own.length ? own[0] : instant ? byParts(tag, instant) : undefined;
      if (v === undefined && inAnotherUnit(tag, instant)) { v = null; met = true; }
    }
    cache.set(key, v);
    return v;
  };
  let used = false;
  const rowsIn = (list, statements) => { used = true; return (list || []).filter((r) => statements.includes(r.statement)); }, rowsOn = (...statements) => rowsIn(sheet, statements);
  const known = { IS: rowsOn('IS', 'CI').length > 0, BS: rowsOn('BS').length > 0, CF: rowsOn('CF').length > 0 };
  /** Whether a rule looked at the printed rows since the last call. */
  const usedRows = () => { const was = used; used = false; return was; };
  const amounts = (tag, instant) => [...(filing.facts.get(tag) || []).filter((f) => (instant ? !f.start : isYear(f))), ...(figures || []).filter((f) => f.tag === tag && f.flow === !instant && !f.part && has(f.val) && fits(f))];
  /**
   * A printed cell without an amount that a report shows to be a nought: SEC's set holds the empty cell, or another report gives the nought. An amount in the column beside it proves nothing.
   * Only in a column the report prints: it also gives total assets for that day, or income or cash flow for that year.
   * Not where the amount of this year stands under another tag of the same line, nor where the report gives this row for another span of days, nor where another report gives an
   * amount for this row and day.
   */
  const dash = (tag, instant) => {
    if (value(tag, instant) !== undefined || !(instant ? has(value('Assets', true)) : FLOW_AXIS.some((t) => has(value(t, false))))) return false;
    if (Math.round(days(year.end, filing.end) / 365.25) > PRINTED_LAG[instant ? 'instant' : 'flow']) return false;
    if (partsOf(tag, instant).size || figuresOf(tag, instant).some((f) => f.part === '~parts')) return false;
    if ((filing.facts.get(tag) || []).some((f) => near(f.end, year.end) && !f.start === instant)) return false;
    const around = (sheet || []).some((x) => x.tag === tag) ? sheet : all || [], row = !borrowed && around.find((x) => x.tag === tag);
    if (!row) return false;
    const name = (x) => x.label.toLowerCase().replace(/[^a-z]/g, ''), moved = (x) => x.tag !== tag && x.statement === row.statement && (name(x) === name(row) || Math.abs(x.line - row.line) === 1) && has(value(x.tag, instant)) && !amounts(x.tag, instant).some((f) => !nearMonthEnd(f.end, year.end));
    if (around.some(moved)) return false;
    const elsewhere = others(tag, instant, filing.accn);
    if (elsewhere.some((v) => v)) return false;
    if (figuresOf(tag, instant).some((f) => !f.part && f.val === null)) return true;
    return elsewhere.length > 0;
  };
  /** A printed row that shows nothing for this filer in any column: a heading, or a row of another registrant of a combined report. */
  const silent = (tag) => figures !== null && !borrowed && !(filing.facts.get(tag) || []).length && !filing.odd.has(tag) && !figures.some((f) => f.tag === tag && f.part !== '~other' && !(f.part === '~parts' && figures.some((g) => g.tag === tag && g.part === '~other')));
  /** A silent row on the first sheet of its statement whose figures the sets give to a part of the filer (Textron's debt by group): printed, and not readable. */
  const foreign = (row) => { const sheetOfRow = (x) => Math.floor(x.line / 1000), kin = (all || []).filter((x) => (x.statement === row.statement)); return silent(row.tag) && figures.some((f) => f.tag === row.tag && f.part === '~other') && sheetOfRow(row) === Math.min(...kin.map(sheetOfRow)); };
  /** Whether a figure in another unit was met since the last call. */
  const metAnotherUnit = () => { const was = met; met = false; return was; };
  return { filing, filer, borrowed, from, metAnotherUnit, figured: figures !== null, foreign, value, rowsOn, every: (...statements) => rowsIn(all, statements), usedRows, known, has, dash, silent, partsOf, end: year.end, printed: (tag, ...statements) => rowsOn(...statements).some((r) => r.tag === tag), flow: (t) => value(t, false), at: (t) => value(t, true) };
}

/** First tag with a value; rows printed on the statement go before figures that only a note gives, and a printed dash is a zero where nothing gives an amount. */
function firstOf(r, tags, get, statements, { notes = true, zero = true } = {}) {
  const on = tags.filter((t) => r.printed(t, ...statements)), order = [...on, ...(notes || !r.known[statements[0]] ? tags : [])];
  const hit = order.find((t) => r.has(get(t)));
  if (hit) return yes(get(hit), hit);
  if (tags.some((t) => get(t) === null)) return no('two-values-in-one-filing');
  const empty = zero && on.find((t) => r.dash(t, get === r.at));
  if (empty) return dashed(empty);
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
    // Without the statement a nought may belong to any row of a note (Triton's 10-K/A).
    if (v === 0) return no('statement-rows-unknown');
    return totals.every((t) => close(r.flow(t), v, 0.02)) || addsUp(r, v) ? yes(v, totals[0]) : no('revenue-tags-disagree');
  }
  const rows = r.rowsOn('IS', 'CI').filter((x) => T.revenue.includes(x.tag) || SAYS_REVENUE(x.tag)), tags = [...new Set(rows.map((x) => x.tag))];
  const totalled = [...new Set(rows.filter((x) => !x.own && TOTAL_REVENUE.test(x.label)).map((x) => x.tag))];
  if (totalled.length === 1 && r.has(r.flow(totalled[0]))) return yes(r.flow(totalled[0]), totalled[0]);
  const whole = ['Revenues', 'RevenuesNetOfInterestExpense'].find((t) => tags.includes(t));
  // A total cannot be much smaller than another row of revenue (Camden prints its rents beside its fees).
  const small = (v) => v >= 0 && tags.some((t) => r.flow(t) > 1.5 * v);
  if (whole && small(r.flow(whole))) return no('may-be-one-part-of-the-revenue');
  // A dash is no revenue only where no other row of revenue has an amount.
  const nothing = (t) => r.dash(t, false) && !tags.some((x) => r.flow(x)) && !totals.some((x) => r.flow(x));
  if (whole) return r.has(r.flow(whole)) ? yes(r.flow(whole), whole) : nothing(whole) ? dashed(whole) : no(r.flow(whole) === null ? 'two-values-in-one-filing' : 'printed-row-without-a-figure');
  const line = (tag) => Math.max(...rows.filter((x) => x.tag === tag).map((x) => x.line));
  let on = T.revenue.filter((t) => tags.includes(t));
  if (!on.length && tags.length === 1 && T.revenueRow.includes(tags[0])) on = tags;
  if (!on.length) return no(rows.length ? (rows.every((x) => x.own) ? 'own-tag-of-the-filer' : 'no-total-of-the-revenue-on-the-statement') : totals.length ? 'only-in-notes' : 'not-reported');
  const given = on.filter((t) => r.has(r.flow(t)));
  if (!given.length && on.some(nothing)) return dashed(on.find(nothing));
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
  // A row of that name under another tag may be the thing; whether it is, and which way its sign goes, does not show.
  const named = row || r.has(v) ? null : r.rowsOn('IS', 'CI').find((x) => OPERATING_RESULT(x) && r.flow(x.tag) !== 0 && (r.has(r.flow(x.tag)) || !r.silent(x.tag)));
  if (named) return no(named.own ? 'own-tag-of-the-filer' : 'label-and-tag-disagree');
  if (!row) return no(r.has(v) ? 'only-in-notes' : 'no-such-line-on-the-statement');
  if (/before.*tax|pre-?tax/i.test(row.label) && !/interest/i.test(row.label)) return no('line-is-the-pretax-income');
  return r.has(v) ? yes(v, 'OperatingIncomeLoss') : no(v === null ? 'two-values-in-one-filing' : 'printed-row-without-a-figure');
}

/** Whether outside owners hold a part of the equity at the beginning or the end of the year, or, where the report gives neither day, on any day it gives. */
function hasOutsideOwners(r) {
  const held = [...r.filing.facts, ...r.filing.odd].filter(([t]) => t === 'MinorityInterest' || REDEEMABLE_EQUITY.test(t)).flatMap(([, list]) => list.filter((f) => !f.start));
  const ofTheYear = held.filter((f) => days(f.end, r.end) >= -16 && days(f.end, r.end) <= YEAR_MAX + 16);
  return (ofTheYear.length ? ofTheYear : held).some((f) => f.val !== 0);
}

/** Whether every row under a tag for outside owners is named for other holders of the filer's own shares. */
const isOfOwnHolders = (r) => r.rowsOn('IS', 'CI').filter((x) => T.minority.includes(x.tag)).every((x) => /participating|unvested|preferred/i.test(x.label) && !/controlling|minorit|subsidiar/i.test(x.label));

/**
 * The profit of the outside owners: `amounts` it may be by the tags of the report, one where they are clear, several where a total does not hold the redeemable interests given beside it, none where a part
 * is missing; `printed`: whether the income statement shows it. null where the report gives none at all.
 */
function minorityProfit(r) {
  const [total, redeemable, rest, older] = T.minority.map(r.flow), shown = T.minority.filter((t) => r.printed(t, 'IS', 'CI')), printed = shown.length > 0;
  // The tag on a row for other holders of the filer's own shares (EPAM 2012: "Net income allocated to participating securities").
  if (printed && isOfOwnHolders(r)) return null;
  if ([total, redeemable, rest, older].includes(null)) return { amounts: [], printed };
  const parts = (redeemable || 0) + (rest || 0);
  if (r.has(total)) return { amounts: parts && parts !== total ? [total, total + (redeemable || 0)] : [total], printed };
  if (r.has(redeemable) && r.has(rest)) return { amounts: [parts], printed };
  if (r.has(redeemable) || r.has(rest)) return { amounts: shown.length === 1 && r.has(r.flow(shown[0])) ? [r.flow(shown[0])] : [], printed };
  if (r.has(older)) return { amounts: [older], printed };
  if (!printed) return null;
  return { amounts: shown.every((t) => r.dash(t, false)) ? [0] : [], printed };
}

/** Half of the last digit figures of one kind are given to in a report: half a million where all of them are whole millions. */
const halfUnit = (...list) => Math.min(...list.filter((v) => v).map((v) => ([1e6, 1e5, 1e4, 1e3, 1e2, 10, 1].find((u) => v % u === 0) || 0.01) / 2));
/**
 * Whether an income is the one the figure for the common shares or the earnings per share start from, each within its own rounding: true, false, or null where the report gives neither.
 */
function isParents(r, income, beside) {
  const common = r.flow('NetIncomeLossAvailableToCommonStockholdersBasic'), preferred = Math.abs(T.preferred.map(r.flow).find((v) => r.has(v) && v !== 0) || 0), half = halfUnit(income, beside, common, preferred);
  if (r.has(common)) return [0, preferred].some((p) => Math.abs(income - p - common) <= (p ? 3 : 1) * half);
  const each = [[T.epsDiluted, T.diluted], [T.epsBasic, T.basic]].map(([e, c]) => [e.map(r.flow).find(r.has), c.map(r.flow).find(r.has)]).filter(([e, n]) => r.has(e) && n > 0), count = halfUnit(...each.map(([, n]) => n));
  if (!each.length) return null;
  return each.every(([eps, n]) => {
    const of = [income - preferred - half, income - preferred + half].flatMap((v) => [n - count, n + count].map((k) => v / k));
    return Math.min(...of) <= eps + 0.005 && Math.max(...of) >= eps - 0.005;
  });
}

/** Whether the statement takes the part of the outside owners off above the net income, which then no longer holds it (Analog Devices 2007: "Minority interest" six rows above "Net income"). */
function takenOffAbove(r) {
  return ['IS', 'CI'].some((statement) => {
    const rows = r.rowsOn(statement), whole = rows.filter((x) => x.tag === 'ProfitLoss').map((x) => x.line), others = rows.filter((x) => T.minority.includes(x.tag) && r.flow(x.tag)).map((x) => x.line);
    return whole.length > 0 && others.length > 0 && Math.max(...others) < Math.min(...whole);
  });
}

/**
 * ProfitLoss with and without the profit of the outside owners, and which of the two the rest of the report speaks for: 'less', 'all', 'neither', or null where both would do or nothing speaks.
 * `less` is null where the tags leave more than one amount; null altogether where that profit is not known or nought.
 */
function wholeOrPart(r) {
  const all = r.flow('ProfitLoss'), others = r.has(all) ? minorityProfit(r) : null, amounts = [...new Set(others?.amounts)];
  if (!amounts.length || !amounts.some((m) => m)) return null;
  const without = amounts.map((m) => all - m), fits = without.map((v) => isParents(r, v, all)), whole = isParents(r, all, without[0]), less = without.length === 1 ? without[0] : null;
  return { less, printed: others.printed, both: fits.includes(true) && whole === true, says: fits.includes(true) ? (whole ? null : 'less') : whole ? 'all' : whole === false ? 'neither' : null };
}

/** A label that calls a net income the parent's or its shareholders'. */
const IS_PARENTS = /attributable|applicable|belonging|available/i;

/** A row of the income statement for dividends on preferred stock that outside owners hold in a subsidiary. */
const isPreferredOfOthers = (x) => /prefer/i.test(x.label + ' ' + x.tag) && /dividend|distribution/i.test(x.label + ' ' + x.tag) && /non-?controlling|minorit|subsidiar/i.test(x.label + ' ' + x.tag) && !T.minority.includes(x.tag) && !/^(NetIncome|ProfitLoss|IncomeLoss|Interest|Gain|Loss)/.test(x.tag);

/**
 * The parent's part of the net income. Dividends on preferred stock of a subsidiary go to outside owners as well; where the statement takes them off below the row a figure was read from, the figure still holds them
 * (Freeport 2015: 12,089 of loss, 106 for noncontrolling interests, 41 for preferred dividends of a subsidiary, 12,236 for the parent's shares). Then the figure for the common shares is the parent's part
 * if it is lower by just that amount; if not, there is none. A row called attributable to the parent speaks for itself.
 */
function netIncome(r) {
  const found = netIncomeBefore(r), from = found.tag?.split('-')[0];
  if (found.reason || !/^(NetIncomeLoss|ProfitLoss)$/.test(from)) return found;
  for (const statement of ['IS', 'CI']) {
    const rows = r.rowsOn(statement), start = rows.filter((x) => x.tag === from).sort((a, b) => a.line - b.line)[0];
    if (!start || (from === 'NetIncomeLoss' && IS_PARENTS.test(start.label))) continue;
    const taken = [...new Set(rows.filter((x) => x.line > start.line && isPreferredOfOthers(x)).map((x) => x.tag))].map(r.flow).filter((v) => v !== 0);
    if (!taken.length) continue;
    const common = r.flow('NetIncomeLossAvailableToCommonStockholdersBasic'), part = found.v - taken.reduce((a, v) => a + Math.abs(v), 0);
    return r.has(common) && taken.every(r.has) && Math.abs(common - part) <= (taken.length + 3) * halfUnit(common, found.v, ...taken) ? yes(common, 'NetIncomeLossAvailableToCommonStockholdersBasic') : no('only-with-the-share-of-minorities');
  }
  return found;
}

/**
 * A figure tagged as the parent's net income which the statement contradicts: the row stands above one of the outside owners and is not called the parent's, or it is as large as the net income of all owners although
 * the others have a part (Eversource 2020: 1,212,686 in both, 7,519 for noncontrolling interests, 1,205,167 for the common shares). The figure for the common shares or the earnings per share must tell which it is.
 */
function taggedAsParents(r, own) {
  const others = minorityProfit(r), amounts = [...new Set(others?.amounts)].filter((m) => m);
  if (!amounts.length || !others.printed) return yes(own, 'NetIncomeLoss');
  const above = ['IS', 'CI'].some((statement) => {
    const rows = r.rowsOn(statement), mine = rows.filter((x) => x.tag === 'NetIncomeLoss');
    return mine.length > 0 && !mine.some((x) => IS_PARENTS.test(x.label)) && rows.some((x) => T.minority.includes(x.tag) && r.flow(x.tag) && mine.every((m) => m.line < x.line));
  });
  if (!above && r.flow('ProfitLoss') !== own) return yes(own, 'NetIncomeLoss');
  const without = amounts.map((m) => own - m), fits = without.map((v) => isParents(r, v, own));
  if (isParents(r, own, without[0])) return fits.includes(true) ? no('only-with-the-share-of-minorities') : yes(own, 'NetIncomeLoss');
  return without.length === 1 && fits[0] ? yes(without[0], 'NetIncomeLoss-' + T.minority.filter((t) => r.has(r.flow(t))).join('-')) : no('only-with-the-share-of-minorities');
}

function netIncomeBefore(r) {
  const own = r.flow('NetIncomeLoss');
  if (r.has(own)) return taggedAsParents(r, own);
  const all = r.flow('ProfitLoss'), common = r.flow('NetIncomeLossAvailableToCommonStockholdersBasic'), preferred = T.preferred.some((t) => r.has(r.flow(t)) && r.flow(t) !== 0);
  if (r.has(all) && !(all === 0 && common)) {
    const others = minorityProfit(r), two = wholeOrPart(r);
    // Without outside owners this is the net income the firm reports; also where the figure for the common shares is the same. Preferred dividends between the two may be those of a subsidiary (PG&E).
    if ((others?.amounts.length === 1 && others.amounts[0] === 0) || (others === null && (!hasOutsideOwners(r) || (r.has(common) && Math.abs(all - common) <= halfUnit(all, common))))) return yes(all, 'ProfitLoss');
    // The part of the parent's owners is the whole less the part of the others. Where the income statement does not show that part, the tag may stand for another movement of their equity and the
    // whole be the parent's already (Mastercard 0001141391-26-000013: "Activity related to non-controlling interests", 21 million): then the figure for the common shares or the earnings per share
    // must tell, of this year or, where both would do, of the filer's other years.
    if (two) {
      const part = T.minority.filter((t) => r.has(r.flow(t))), tag = 'ProfitLoss-' + (part.includes(T.minority[0]) ? T.minority[0] : part.join('-'));
      if (two.less !== null && (two.says === 'less' || (two.says === null && two.printed && !takenOffAbove(r)))) return yes(two.less, tag);
      if (two.says === 'neither') return no('only-with-the-share-of-minorities');
      if (!two.printed && (two.says === 'all' || (two.both && r.filer.wholeIsParents))) return yes(all, 'ProfitLoss');
    }
  }
  // The figure for the common shares is the parent's profit only where nothing else lies between the two. Beside another net income of the firm the difference may be the part of the outside owners, preferred
  // dividends or the part of participating securities (RBB Bancorp 0001437749-22-006041: 39,209 of net income, 39,135 after 74 for them); there the income statement has to name it as the parent's and, if as that of the common shares, print none of the others.
  if (r.has(common) && !preferred) {
    const names = r.rowsOn('IS', 'CI').filter((x) => x.tag === 'NetIncomeLossAvailableToCommonStockholdersBasic').map((x) => x.label), between = r.rowsOn('IS', 'CI').some((x) => /prefer|participating|un-?vested|restricted/i.test(x.label));
    const named = names.length > 0 && (!between || !names.some((l) => /\b(common|ordinary|participating|units?|unitholders?)\b/i.test(l)));
    const shares = [...r.filing.facts.keys()].some((t) => /Participating/.test(t) && !NOT_BETWEEN.test(t) && r.flow(t) > 0);
    if (r.has(all) && all !== 0 ? named && names.some((l) => /attributable|applicable|belonging/i.test(l)) : named || !shares) return yes(common, 'NetIncomeLossAvailableToCommonStockholdersBasic');
    if (!r.has(all) || all === 0) return no('only-after-the-part-of-participating-securities');
  }
  if (own === null) return no('two-values-in-one-filing');
  return no(r.has(all) ? 'only-with-the-share-of-minorities' : r.has(common) ? 'only-after-preferred-dividends' : 'not-reported');
}

/** Whether an operating cash flow, those of investing and financing and the effect of exchange rates make up the change in cash the report gives, within `near`: true, false, or null where one of them is not given. */
function cashAdds(r, operating, near) {
  const [invest, finance] = ['Investing', 'Financing'].map((w) => r.flow('NetCashProvidedByUsedIn' + w + 'Activities')), of = (test) => [...r.filing.facts.keys()].filter((t) => test.test(t)).map(r.flow).filter((x) => r.has(x));
  const fx = of(/^EffectOfExchangeRate/)[0] || 0, change = of(/^Cash.*PeriodIncreaseDecrease/);
  return r.has(invest) && r.has(finance) && change.length ? change.some((d) => [0, fx].some((e) => Math.abs(operating + invest + finance + e - d) <= near)) : null;
}

function operatingCashFlow(r) {
  const all = 'NetCashProvidedByUsedInOperatingActivities', going = all + 'ContinuingOperations', ended = 'CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations';
  if (r.has(r.flow(all))) return yes(r.flow(all), all);
  if (r.has(r.flow(going))) {
    if (!r.has(r.flow(ended))) return r.printed(ended, 'CF') ? no('discontinued-part-without-a-figure') : yes(r.flow(going), going);
    const v = r.flow(going), both = v + r.flow(ended), sum = yes(both, going + '+' + ended);
    if (!r.flow(ended)) return sum;
    // The total may carry the tag of the continuing part (Encompass Health 2024: 1,002.8 with the 3.1 of the row above it taken off): the change in cash tells, else the place and the name of the row.
    const [alone, together] = [v, both].map((o) => cashAdds(r, o, 3 * halfUnit(v, r.flow(ended))));
    if (alone !== together && alone !== null) return alone ? yes(v, going) : sum;
    const rows = r.rowsOn('CF'), line = (tag) => rows.filter((x) => x.tag === tag).map((x) => x.line), says = rows.some((x) => x.tag === going && /continuing/i.test(x.label));
    if (says || !line(going).length || !line(ended).length || Math.min(...line(ended)) > Math.max(...line(going))) return sum;
    return no('total-or-continuing-part-of-the-cash-flow');
  }
  return no(r.flow(all) === null ? 'two-values-in-one-filing' : 'not-reported');
}

/** Payments for software, bought or developed, and rows that are none. */
const SOFTWARE = /\bsoftware\b|\binternal(ly)?[- ](use|developed)\b|\bweb-?sites?\b|\b(technology|platform) development\b/i, NO_SOFTWARE = /proceeds|\bsales? of\b|disposal|amorti|impair|writ(e|ten)|\bgain|\bloss|business|net of cash|accrued|payable|payables|non-?cash|financed|in-process|reimburse/i;
const IS_SOFTWARE = (x) => SOFTWARE.test(x.label + ' ' + x.tag.replace(/([a-z])([A-Z])/g, '$1 $2')) && !NO_SOFTWARE.test(x.label) && (x.own ? !/Proceeds|Amortization|Business|Non-?[Cc]ash/.test(x.tag) : /^Payments(?!ForProceeds)/.test(x.tag) && !OTHER_THAN_CAPEX.test(x.tag));

/** The payments for property and equipment and for software. Every row of software in the investing part that is not yet in the figure is added; one that cannot be read leaves the field empty (EVERTEC 2025: 23,336 and 68,165). */
function capex(r) {
  const found = capexOfProperty(r), tags = ['PaymentsToDevelopSoftware', 'PaymentsForSoftware', 'PaymentsToAcquireSoftware'];
  if (found.reason) return found;
  if (!r.known.CF) return tags.some((t) => r.flow(t)) ? no('software-beside-it-not-read') : found;
  const all = r.rowsOn('CF'), end = Math.min(...all.filter((x) => INVESTING.includes(x.tag)).map((x) => x.line)), start = Math.max(-1, ...all.filter((x) => /^NetCashProvidedByUsedInOperatingActivities/.test(x.tag) && x.line < end).map((x) => x.line));
  const held = found.tag.split('+'), mine = all.filter((x) => held.includes(x.tag) && x.line < end), total = Math.max(-1, ...mine.filter((x) => /^\W*total\b/i.test(x.label)).map((x) => x.line));
  const rows = all.filter((x) => IS_SOFTWARE(x) && x.line < end && x.line > total && !held.includes(x.tag) && !r.silent(x.tag) && !(r.borrowed && !x.own && !r.filing.facts.get(x.tag)) && !/^\W*(including|of which|portion)\b/i.test(x.label)), more = [...new Set(rows.filter((x) => x.line > start).map((x) => x.tag))];
  if (start < 0 && rows.length) return no('software-beside-it-not-read');
  if (more.some((t) => !r.has(r.flow(t)) || r.flow(t) < 0)) return no('software-beside-it-not-read');
  const paid = more.filter((t) => r.flow(t));
  return paid.length ? { ...yes(paid.reduce((s, t) => s + r.flow(t), found.v), [...held, ...paid].join('+')) } : found;
}

function capexOfProperty(r) {
  const outflow = (tag) => (r.flow(tag) < 0 ? no('payment-with-a-minus') : yes(r.flow(tag), tag));
  const usable = (t) => r.has(r.flow(t)), part = no('may-be-one-part-of-the-capital-expenditures');
  if (!r.known.CF) { const t = T.capex.find(usable); return t ? outflow(t) : no('not-reported'); }
  // The payments stand above the total of the investing part; what follows it repeats them, or lists purchases without a payment.
  const all = r.rowsOn('CF'), end = Math.min(...all.filter((x) => INVESTING.includes(x.tag)).map((x) => x.line)), above = all.filter((x) => x.line < end), sheet = above.some((x) => [...T.capex, ...T.capexRow, ...T.capexNet].includes(x.tag) || SAYS_CAPEX.test(x.label)) ? above : all;
  const on = (t) => sheet.some((x) => x.tag === t), labels = (t) => sheet.filter((x) => x.tag === t).map((x) => x.label), buys = (t) => labels(t).length > 0 && labels(t).every(BUYS), called = (t) => labels(t).some((l) => CALLED_CAPEX.test(l) && !NOT_CAPEX.test(l));
  const listed = new Set([...T.capex, ...T.capexRow, ...T.capexNet]);
  const main = T.capex.filter((t) => on(t) && !buys(t)), rows = T.capexRow.filter((t) => on(t) && !buys(t));
  const other = [...new Set(sheet.filter((x) => !listed.has(x.tag) && (x.own || !OTHER_THAN_CAPEX.test(x.tag)) && SAYS_CAPEX.test(x.label) && !NO_PURCHASE.test(x.label) && !BUYS(x.label) && !r.silent(x.tag)).map((x) => x.tag))], isOwn = (t) => sheet.some((x) => x.tag === t && x.own);
  // The investing part begins below the total of the operating one; above it equipment stands in adjustments.
  const start = Math.max(-1, ...all.filter((x) => /^NetCashProvidedByUsedInOperatingActivities/.test(x.tag) && x.line < end).map((x) => x.line));
  const more = new Set(start < 0 ? [] : sheet.filter((x) => x.line > start && (x.own ? !/Proceeds|Business|Non-?[Cc]ash|Afudc|CapitalizedInterest/i.test(x.tag) : /^Payments(?!ForProceeds)/.test(x.tag) && !OTHER_THAN_CAPEX.test(x.tag)) && MORE_CAPEX(x.label) && !r.silent(x.tag)).map((x) => x.tag));
  const every = [...main, ...rows, ...other], wide = [...new Set([...every, ...more])], named = [...rows, ...other].filter((t) => labels(t).some((l) => NAMES_CAPEX(l) && !NO_PURCHASE.test(l)));
  const together = (tags) => { const list = tags.filter((t) => !r.dash(t, false)); return list.every((t) => r.flow(t) >= 0) ? yes(list.reduce((s, t) => s + r.flow(t), 0), list.join('+')) : part; };
  // Development or improvements alone are a part where other rows of building work stand beside them (Highwoods).
  const forSome = (tag) => labels(tag).some((l) => /capital expenditures? (on|for)\b.*\b(propert|communit)/i.test(l));
  const amongBuildings = (tag) => (['PaymentsToDevelopRealEstateAssets', 'PaymentsForCapitalImprovements'].includes(tag) ? !called(tag) || forSome(tag) : isOwn(tag) && forSome(tag)) && all.some((x) => x.line < end && x.tag !== tag && (BUILDING_WORK.test(x.label) || CALLED_CAPEX.test(x.label)) && !NO_BUILDING_WORK.test(x.label) && r.flow(x.tag) !== 0 && !r.dash(x.tag, false));
  // Rights and intangible assets alone are no property and equipment, whatever the tag.
  const rightsOnly = (tag) => labels(tag).length > 0 && labels(tag).every((l) => /\bintangibles?\b|\bland use rights?\b/i.test(l) && !/propert|equipment|plant|fixed|capital|software/i.test(l));
  /** A row whose name leaves something out counts together with the other rows of property and equipment, or not at all. */
  const whole = (tag) => {
    if (amongBuildings(tag)) return no('several-rows-of-investment');
    if (rightsOnly(tag)) return part;
    // Software alone is no property and equipment either (Owens & Minor printed the two tags crosswise in one report).
    if (labels(tag).length && labels(tag).every((l) => /\bsoftware\b/i.test(l) && !SAYS_CAPEX.test(l) && !EQUIPMENT.test(l) && !/long-?lived|PP&E|hardware|capital/i.test(l))) return no('label-and-tag-disagree');
    // The filer's own tag may say what the label leaves out ("…ExcludingRealProperty": Camping World).
    if (!labels(tag).some(PART_OF_CAPEX) && !(isOwn(tag) && !called(tag) && PART_OF_CAPEX(tag.replace(/([a-z])([A-Z])/g, '$1 $2')))) {
      const kinds = labels(tag).some(KIND_OF_CAPEX);
      const lineOf = (t) => sheet.find((x) => x.tag === t).line, whole = labels(tag).some((l) => /^\W*total\b/i.test(l)), bought = labels(tag).every(BOUGHT_PROPERTY);
      // A printed total holds the rows above it. An acquisition beside capital expenditures is a bought asset.
      const rest = wide.filter((t) => t !== tag && !buys(t) && !(whole && lineOf(t) < lineOf(tag)) && !(!labels(tag).some((l) => /\bacquisitions?\b|\bacquire/i.test(l)) && labels(t).every((l) => /\bacquisitions? of (a |propert|plant|fixed|assets)/i.test(l) && !/\bother\b|develop/i.test(l))) && labels(t).some((l) => (kinds && KIND_OF_CAPEX(l)) || more.has(t) || /^\W*other (capital expenditures?|property|plant|purchases of property)\b|\bconstruction[- ]in[- ](progress|process)\b/i.test(l)));
      // A row that is the sum of the others is their total.
      const total = [tag, ...rest].filter((t, _, list) => r.flow(t) > 0 && list.length > 2 && close(list.reduce((s, q) => s + (r.flow(q) || 0), 0), 2 * r.flow(t), 0.0005));
      const named = rest.some((t) => called(t) || labels(t).some((l) => WELLS_AND_MINES.test(l) || NAMES_CAPEX(l)));
      if (bought && (named || rest.some((t) => r.flow(t)))) return named ? together(rest) : part;
      if (total.length) return outflow(total[0]);
      return rest.length ? together([tag, ...rest]) : outflow(tag);
    }
    const beside = wide.filter((t) => t !== tag && labels(t).some((l) => !/investment|securities|deferred|software|goodwill|customer|timber|studio|film|content|capitali[sz]ed/i.test(l)));
    // What the name leaves out may stand in a row of that very name ("excluding owned real estate projects", "Owned real estate projects": Workday).
    const without = labels(tag).map((l) => /\b(?:excluding|exclusive of|other than)\s+(\w.{5,}?)\W*$/i.exec(l)?.[1].toLowerCase()).find(Boolean), named = without && all.find((x) => x.line < end && x.tag !== tag && x.label.toLowerCase().startsWith(without));
    if (named) return together([tag, named.tag]);
    return beside.length ? together([tag, ...beside]) : part;
  };
  // A usual tag on a row for other assets gives way to the row that names the purchase of property and equipment (Microchip).
  const aside = main.filter(usable).every((t) => !labels(t).some((l) => SAYS_CAPEX.test(l))) && named.filter(usable).length === 1;
  if (main.some(usable) && !aside) {
    const best = main.filter(usable).find(called) || main.find(usable);
    return r.flow(best) === 0 && every.some((t) => r.flow(t) > 0) ? part : whole(best);
  }
  if (main.some((t) => r.flow(t) === null)) return no('two-values-in-one-filing');
  // Without an amount under the usual tags, the one row that is the purchase of property and equipment by its name.
  const priced = named.filter(usable), calledRows = priced.filter(called);
  const one = priced.length === 1 ? priced[0] : calledRows.length === 1 ? calledRows[0] : null;
  const unread = [...(aside ? [] : main), ...named].filter((t) => !usable(t) && !r.dash(t, false) && !r.silent(t));
  if (one && !unread.length) return r.flow(one) === 0 && every.some((t) => r.flow(t) > 0) ? part : whole(one);
  const nothing = [...main, ...named].find((t) => r.dash(t, false));
  if (nothing && !every.some((t) => r.flow(t))) return dashed(nothing);
  if (main.length) return no('printed-row-without-a-figure');
  if (unread.some(isOwn)) return no('own-tag-of-the-filer');
  if (priced.length > 1) return no('several-rows-of-investment');
  if (named.length) return no('printed-row-without-a-figure');
  if (other.some(isOwn)) return no('own-tag-of-the-filer');
  if (!other.length && rows.length === 1) {
    const [lone] = rows;
    if (rightsOnly(lone) || labels(lone).some(PART_OF_CAPEX) || (lone === 'PaymentsToAcquireOtherProductiveAssets' && !labels(lone).some((l) => SAYS_CAPEX.test(l)))) return part;
    if (amongBuildings(lone)) return no('several-rows-of-investment');
    return usable(lone) ? outflow(lone) : r.dash(lone, false) ? dashed(lone) : no('printed-row-without-a-figure');
  }
  if (other.length) return no('row-outside-the-known-tags');
  if (rows.length > 1) return no('several-rows-of-investment');
  if (T.capexNet.some(on)) return no('only-net-of-sales');
  if (T.capex.some(on)) return no('only-purchases-of-businesses-or-plants');
  if (sheet.some((x) => !x.own && OTHER_THAN_CAPEX.test(x.tag) && NAMES_CAPEX(x.label) && !NO_PURCHASE.test(x.label))) return no('label-and-tag-disagree');
  return no(T.capex.some(usable) ? 'only-in-notes' : 'not-reported');
}

/** Rows of the cash flow statement that write off property or intangible assets, and those that spread something else (costs of loans, discounts, stock pay, leases, contracts, programs). */
const WRITES_OFF = /amorti[sz]|deprec|deplet/i, SPREADS = /\b(debt|loans?|notes?|bonds?|borrowings?|discounts?|premiums?|financing|issuance|origination|deferred|stock|shares?|equity|warrants?|compensation|awards?|operating leases?|right-of-use|securities|investments?|contracts?|commissions?|contents?|films?|programs?|programming|prepaid|gains?|loss(es)?|pension|actuarial|prior service|interest|hedges?|swaps?|derivatives?|revenues?|grants?|servicing|mortgage|inventor(y|ies)|step-?up|accretion|swap|tax|benefit|premises held|acquisition costs)\b/i;
const OF_ASSETS = /\b(intangibles?|software|technolog(y|ies)|customer|acquired|patents?|licen[cs]es?|trademarks?|trade ?names?|finance leases?|finance lease right-of-use|capital leases?|leasehold|property|equipment|plant|goodwill|depreciation|deprec|depletion)\b/i;

function depreciation(r) {
  const d = allDepreciation(r);
  if (d.v < 0) return no('amount-with-a-minus');
  if (!d.v || !r.known.CF) return d;
  const held = d.tag.split('+'), rows = r.rowsOn('CF'), mine = rows.filter((x) => held.includes(x.tag)), end = Math.min(...rows.filter((x) => /^NetCashProvidedByUsedInOperatingActivities/.test(x.tag)).map((x) => x.line));
  // Only a row that names one of the two leaves the other out: "Depreciation and amortization" is the whole.
  if (!mine.length || mine.some((x) => /amorti[sz]/i.test(x.label) && /deprec/i.test(x.label)) || mine.some((x) => /^\W*total\b/i.test(x.label))) return d;
  const others = rows.filter((x) => x.line < end && !held.includes(x.tag) && !r.silent(x.tag) && WRITES_OFF.test(x.label) && (OF_ASSETS.test(x.label) || !SPREADS.test(x.label)) && !/accumulated|excess|impair|writ(e|ten)[- ]?(off|down)/i.test(x.label)), more = [...new Set(others.map((x) => x.tag))];
  if (!more.length) return d;
  // SiteOne 2018: 21.5 of depreciation, 30.8 of amortization of software and other intangibles.
  if (others.some((x) => SPREADS.test(x.label.replace(/finance lease right-of-use|right-of-use assets? and depreciation/i, ''))) || more.some((t) => !r.has(r.flow(t)) || r.flow(t) < 0)) return no('may-be-one-part-of-the-depreciation');
  return yes(more.reduce((s, t) => s + r.flow(t), d.v), [...held, ...more].join('+'));
}

/** Pay in shares. The amount of a note is not the whole where the statement prints shares issued for services under another name (0001493152-26-003989: 166,667 in the note, 1,207,490 printed). */
const PAID_IN_SHARES = /\b(stock|shares?|warrants?|options?|units|equity)\b.*\b(services?|compensation|employees?|directors?|consult(ing|ants?)|based)\b|\b(services?|compensation)\b.*\b(stock|shares?|warrants?|options?|units)\b/i;
function shareBasedCompensation(r) {
  const found = firstOf(r, ['ShareBasedCompensation', 'AllocatedShareBasedCompensationExpense'], r.flow, ['CF']);
  if (found.reason || !r.known.CF || r.printed(found.tag, 'CF')) return found;
  const end = Math.min(...r.rowsOn('CF').filter((x) => /^NetCashProvidedByUsedInOperatingActivities/.test(x.tag)).map((x) => x.line));
  const others = r.rowsOn('CF').filter((x) => x.line < end && PAID_IN_SHARES.test(x.label) && !/tax/i.test(x.label) && !r.silent(x.tag) && r.flow(x.tag) !== 0);
  return others.length && !others.some((x) => r.flow(x.tag) === found.v) ? no('only-in-notes-beside-another-printed-amount') : found;
}

/** What the label of a row must speak of for the tag of a field, and what it may not speak of instead: InterestExpense on "Total expenses" (0001753373-23-000006). A bare "Total" or "Other" says nothing. */
const SPEAKS_OF = { interestExpense: /interest|financ|debt|borrow|\bnotes?\b|loans?|bonds?|mortgage|credit/i, interestExpenseNet: /interest|financ|debt|borrow|\bnotes?\b|loans?|bonds?|mortgage|credit/i, incomeTax: /\btax/i, shareBasedCompensation: /stock|share|equity|compensat|option|warrant|award|\bunits?\b|incentive|\bE[SP][OP]P?\b|\bRSU|\bLTIP|\bservices?\b/i, depreciation: /deprec|amorti|deplet|\bDD?&A\b|accretion/i, amortizationOfIntangibles: /amorti|intangib|acqui/i };
const SPEAKS_OF_OTHERS = /\b(operating|administrative|professional|revenues?|sales|salar(y|ies)|wages|rent|gross|net (income|loss)|income|loss)\b|^\W*total\b.*\bexpenses?\b/i;
function dropMisnamed(r, c) {
  for (const [k, says] of Object.entries(SPEAKS_OF)) {
    if (c[k].v === undefined || c[k].tag.includes('+')) continue;
    const labels = r.rowsOn('IS', 'CI', 'CF').filter((x) => x.tag === c[k].tag).map((x) => x.label);
    if (labels.length && labels.every((l) => !says.test(l) && SPEAKS_OF_OTHERS.test(l))) c[k] = no('label-and-tag-disagree');
  }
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
  const found = firstOf(r, T.interest, r.flow, ['IS', 'CI']), parts = T.interestPart.filter((t) => r.has(r.flow(t)));
  // An empty row beside an amount in another row of interest is no nought.
  const gross = found.dash && parts.some((t) => r.flow(t)) ? no('printed-row-without-a-figure') : found;
  if (gross.v < 0) return no('expense-with-a-minus');
  if (!gross.reason) {
    // A row printed as net is the expense after interest income, whatever its tag, unless the income has a row of its own (then only capitalized interest is taken off).
    const rows = r.rowsOn('IS', 'CI'), named = rows.filter((x) => x.tag === gross.tag);
    const income = rows.some((x) => x.tag !== gross.tag && /\binterest\b.*\bincome\b|\binvestment income\b/i.test(x.label) && !/expense|before|controlling/i.test(x.label));
    return named.length && named.every((x) => NET_INTEREST(x)) && !income ? no('only-net-of-interest-income') : gross;
  }
  if (gross.reason === 'two-values-in-one-filing') return gross;
  if (parts.length === 1 && parts[0] === 'InterestExpenseDebt' && !r.rowsOn('IS', 'CI').some((x) => x.tag === parts[0] && NET_INTEREST(x))) return r.flow(parts[0]) < 0 ? no('expense-with-a-minus') : yes(r.flow(parts[0]), parts[0]);
  return no(parts.length ? 'only-parts-of-the-interest' : T.interestNet.some((t) => r.has(r.flow(t))) ? 'only-net-of-interest-income' : gross.reason);
}

/**
 * The printed interest after interest income: a net expense is positive, a net income negative.
 * Filers give the same row either sign, so the sign comes from the report's own arithmetic: only one direction leads from the operating result to the income before taxes,
 * or gross expense less interest income gives it.
 */
function interestExpenseNet(r) {
  if (!r.known.IS) return no('statement-rows-unknown');
  const sheet = r.rowsOn('IS', 'CI').sort((a, b) => a.line - b.line), seen = new Set();
  const rows = sheet.filter((x) => !seen.has(x.tag) && seen.add(x.tag)), found = rows.filter((x) => NET_INTEREST(x));
  if (!found.length) return no(rows.some((x) => MIXED_INTEREST(x) && r.flow(x.tag) !== 0 && (r.has(r.flow(x.tag)) || !r.silent(x.tag))) ? 'together-with-other-items' : 'no-such-line-on-the-statement');
  if (found.length > 1) return no('several-rows-of-net-interest');
  const [row] = found, v = r.flow(row.tag);
  if (!r.has(v)) return r.dash(row.tag, false) ? dashed(row.tag) : no('printed-row-without-a-figure');
  if (v === 0) return yes(0, row.tag);
  const size = Math.abs(v), signs = new Set(), pretax = rows.find((x) => T.pretax.includes(x.tag) && r.has(r.flow(x.tag)));
  const at = (tag) => rows.find((x) => x.tag === tag && r.has(r.flow(tag)));
  if (pretax) {
    const sales = T.revenue.map(at).find(Boolean), cost = ['CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold'].map(at).find(Boolean), gross = at('GrossProfit'), bases = [];
    const base = (...parts) => { if (parts.every(Boolean)) bases.push({ line: Math.max(...parts.map((x) => x.line)), v: parts.slice(1).reduce((s, x) => s - r.flow(x.tag), r.flow(parts[0].tag)) }); };
    base(at('OperatingIncomeLoss'));
    if (!bases.length) {
      base(gross, at('OperatingExpenses')); base(sales, at('CostsAndExpenses')); base(sales, at('OperatingExpenses'));
      const [selling, research] = COSTS.map(at);
      base(gross, selling); base(gross, selling, research); base(sales, cost, selling); base(sales, cost, selling, research);
    }
    for (const b of bases) if (row.line > b.line && row.line < pretax.line) signsOf(b.v, rows.filter((x) => x !== row && x.line > b.line && x.line < pretax.line && r.flow(x.tag)), true);
    // Without an operating result: from the sales through every single cost.
    if (!signs.size && sales && row.line > sales.line && row.line < pretax.line) signsOf(r.flow(sales.tag), rows.filter((x) => x !== row && x.line > sales.line && x.line < pretax.line && r.flow(x.tag) && !['GrossProfit', 'OperatingIncomeLoss', 'CostsAndExpenses'].includes(x.tag) && !/^\W*total\b/i.test(x.label)), false);
  }
  /**
   * The directions of the interest that lead from a result through the rows beside it to the income before taxes. First every row counts the way its tag says, then with one row
   * turned, then in every way, the last only where so many ways cannot meet the result by chance.
   */
  function signsOf(from, beside, turns) {
    const end = r.flow(pretax.tag), values = beside.map((x) => (ADDS(x.tag) ? 1 : -1) * r.flow(x.tag)), unit = [1e6, 1e5, 1e3].find((u) => [end, v, ...values].every((n) => n % u === 0)) || 1, slack = 1.5 * unit;
    if (size <= slack || beside.length > 40) return;
    const all = values.reduce((n, x) => n + x, from) - end, totals = beside.map((x, k) => (/^\W*(total|net)?\W*(other|non-?operating)/i.test(x.label) ? values[k] : 0)).filter(Boolean);
    const fits = (rest) => { for (const sign of [1, -1]) if (Math.abs(rest - sign * size) <= slack) signs.add(sign); };
    // A row for the sum of the others may stand among them, so each may also be left out.
    for (const rest of [all, ...totals.map((t) => all - t)]) fits(rest);
    const range = values.reduce((n, x) => n + Math.abs(x), 0) + size;
    if (!signs.size && values.length * (totals.length + 1) * 6 * slack <= 0.05 * range) for (const rest of [all, ...totals.map((t) => all - t)]) for (const x of values) fits(rest - 2 * x);
    if (signs.size || !turns || values.length > 8 || 2 ** values.length * 6 * slack > 0.05 * range) return;
    for (let n = 0; n < 2 ** values.length; n++) fits(values.reduce((m, x, k) => m - (n & (1 << k) ? 2 * x : 0), all));
  }
  const cost = T.interest.filter((t) => t !== row.tag).map(r.flow).find(r.has), income = ['InvestmentIncomeInterest', 'InterestAndDividendIncomeOperating'].filter((t) => t !== row.tag).map(r.flow).find(r.has);
  if (!signs.size && cost > 0 && income > 0 && close(Math.abs(cost - income), size, 0.005) && !close(cost, income, 0.01)) signs.add(cost > income ? 1 : -1);
  return signs.size === 1 ? { ...yes([...signs][0] * size, row.tag), raw: v } : { ...no('sign-of-the-net-interest-not-shown'), raw: signs.size ? null : v, row: row.tag };
}

/** Whether liabilities and equity make up the total assets of a report for a day (Crane NXT had 2,129.4 million of assets at the end of two years running). */
function sheetAdds(r) {
  const assets = r.at('Assets'), owed = r.at('Liabilities');
  return r.has(assets) && r.has(owed) && [...T.equityAll, 'StockholdersEquity'].map(r.at).some((e) => r.has(e) && Math.abs(assets - owed - e) <= 3 * halfUnit(assets, owed, e));
}

/**
 * A report can tag the column of one year with the days of another (R F Industries 0000740664: sales of 2023 under 2022). A figure of an earlier year that another report contradicts and that is, to the dollar, the
 * figure of the year beside it is not read. Where that happens to two fields of a report's column, nothing of the column is. What a report says of its own year is never taken for a slip.
 */
function dropOtherColumns(reads, readers) {
  const figure = (x, k) => (x.cells[k]?.v !== undefined && x.cells[k].v !== 0 && String(Math.abs(x.cells[k].v)).replace(/0+$/, '').length > 2 ? x.cells[k].v : undefined);
  const caught = reads.map((list, i) => list.filter((x) => x.lag > 0).map((x) => ({ x, fields: FIELDS.filter((k) => {
    const v = figure(x, k);
    if (v === undefined || SHARE_FIELDS.has(k) || !list.some((y) => y !== x && y.filing.filed <= x.filing.filed && y.cells[k].v !== undefined && !sameButRounded(y.cells[k].v, v))) return false;
    return [i - 1, i + 1].some((n) => (reads[n] || []).some((y) => (y.lag === 0 || y.filing.accn === x.filing.accn) && y.cells[k].v === v));
  }) })).filter(({ x, fields }) => fields.length && !(fields.join() === 'assets' && sheetAdds(readers[i].find((y) => y.filing === x.filing).r))));
  for (const { x, fields } of caught.flat()) for (const k of fields.length > 1 ? Object.keys(x.cells) : fields) x.cells[k] = no('column-of-another-year');
}

/**
 * After a merger under common control a newer report gives the results of the joined business for years whose balance sheet only the older reports print (EchoStar 2021: sales of 19,819 million beside assets of 6,045).
 * Two reports of a year that share none of at least three figures, the cash among them where both give it, are of two businesses. All that is shown of the year then comes from the newest one; what it does
 * not give, such as that balance sheet, stays empty.
 */
function dropOtherBusiness(reads, readers) {
  const CASH = [...T.cash, ...T.cashMixed], of = (x) => ['revenue', 'netIncome', 'netIncomeAll', 'pretaxIncome', 'incomeTax', 'operatingCashFlow', 'assets'].map((k) => x.cells[k].v);
  const compare = (i, a, b) => {
    const [ra, rb] = [a, b].map((x) => readers[i].find((y) => y.filing === x.filing).r), pairs = of(a).map((v, n) => [v, of(b)[n]]).filter(([v, w]) => v && w);
    const money = CASH.map((t) => [ra.at(t), rb.at(t)]).filter(([v, w]) => v && w);
    // The same cash under any of its tags and a net income within one percent: one business, restated (Cardinal Health 2022: 938 and 933 million of loss).
    const [ca, cb] = [ra, rb].map((r) => CASH.map(r.at).filter((v) => v)), incomes = [a, b].map((x) => x.cells.netIncome.v);
    if (ca.some((v) => cb.some((w) => sameButRounded(v, w))) && incomes[0] && incomes[1] && close(incomes[0], incomes[1], 0.01)) return false;
    return pairs.length + (money.length ? 1 : 0) >= 3 && ![...pairs, ...money].some(([v, w]) => sameButRounded(v, w));
  };
  for (const [i, list] of reads.entries()) {
    const newest = list.filter((x) => of(x).filter((v) => v).length >= 3).pop();
    if (!newest) continue;
    const other = list.filter((x) => x !== newest && compare(i, x, newest));
    for (const x of other) for (const k of Object.keys(x.cells)) x.cells[k] = no('another-business-than-in-the-newest-report');
  }
}

const SIGNED = ['netIncome', 'netIncomeAll', 'pretaxIncome', 'incomeTax', 'operatingIncome', 'operatingCashFlow', 'equity'];
const ONLY_LOSS = { income: (l) => /\bloss(es)?\b/i.test(l) && !/income|earnings|profit|gain|\(\W*loss|loss\W*\)/i.test(l), cash: (l) => /\bused\b/i.test(l) && !/provided|generated|from|\(\W*used|used[^)(]*\)/i.test(l), equity: (l) => /\bdefici(t|ency)\b/i.test(l) && !/\(\W*defici|defici\w*\W*\)|\bequity\b/i.test(l) };
/** Whether the other figures of a report bear out the sign of one: true, false, or null where they say nothing. */
function signProved(r, k, v, cells) {
  if (k === 'pretaxIncome' || k === 'incomeTax') {
    const after = ['ProfitLoss', 'NetIncomeLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic'].map(r.flow).filter((n) => r.has(n) && n !== 0), p = cells.pretaxIncome.v, t = cells.incomeTax.v;
    if (!p || t === undefined || !after.length) return null;
    const right = after.some((n) => close(p - t, n, 0.003)), turned = after.some((n) => (k === 'pretaxIncome' ? close(-v - t, n, 0.003) : close(p + v, n, 0.003)));
    return right === turned ? null : right;
  }
  if (k === 'netIncome' || k === 'netIncomeAll') {
    const eps = [...T.epsDiluted, ...T.epsBasic].map(r.flow).filter((e) => r.has(e) && e !== 0).map(Math.sign), p = cells.pretaxIncome.v, t = cells.incomeTax.v, says = new Set(eps.map((e) => e === Math.sign(v)));
    if (p && t !== undefined) { const right = close(p - t, v, 0.003), turned = close(p - t, -v, 0.003); if (right !== turned) says.add(right); }
    return says.size === 1 ? [...says][0] : null;
  }
  if (k === 'operatingCashFlow') {
    const [right, turned] = [v, -v].map((o) => cashAdds(r, o, 0.003 * Math.abs(v)));
    return right === turned ? null : right;
  }
  if (k === 'equity') {
    const [assets, owed] = ['Assets', 'Liabilities'].map(r.at);
    if (!r.has(assets) || !r.has(owed)) return null;
    const right = close(assets - owed, v, 0.003), turned = close(assets - owed, -v, 0.003);
    return right === turned ? null : right;
  }
  return null;
}

/** Two reports give one amount with two signs (Edgewell 2023: 216.1 million of operating cash flow, then -216.1). The one its own report bears out stands, if the other's does not; otherwise neither. */
function settleSigns(reads, readers) {
  for (const [i, list] of reads.entries()) for (const k of SIGNED) {
    // What one report contradicts itself about is no better in another that does not bear it out.
    const against = list.flatMap((x) => x.cells[k].against || []);
    for (const x of list) if (against.includes(x.cells[k].v) && signProved(readers[i].find((y) => y.filing === x.filing).r, k, x.cells[k].v, x.cells) !== true) x.cells[k] = no(SIGN);
    const given = list.filter((x) => x.cells[k].v), apart = given.some((x) => given.some((y) => Math.sign(x.cells[k].v) !== Math.sign(y.cells[k].v) && close(Math.abs(x.cells[k].v), Math.abs(y.cells[k].v), 0.01)));
    if (!apart) continue;
    const says = given.map((x) => ({ x, sign: Math.sign(x.cells[k].v), proof: signProved(readers[i].find((y) => y.filing === x.filing).r, k, x.cells[k].v, x.cells) }));
    const good = [1, -1].filter((s) => says.some((q) => q.sign === s && q.proof === true) && !says.some((q) => q.sign === s && q.proof === false) && !says.some((q) => q.sign !== s && q.proof === true));
    for (const q of says) if (good.length !== 1 || q.sign !== good[0]) q.x.cells[k] = no('reports-differ-by-the-sign');
    if (good.length !== 1) for (const x of list) if (x.cells[k].v !== undefined) x.cells[k] = no('reports-differ-by-the-sign');
  }
}

/** One report gives one row the same direction in every column, so a year whose own arithmetic shows it settles the other years of that report. */
function signFromOtherYears(reads) {
  const ways = new Map(), key = (x, tag) => x.filing.accn + '|' + tag, all = reads.flat().map((x) => ({ x, c: x.cells.interestExpenseNet })).filter(({ c }) => c.raw);
  for (const { x, c } of all) if (!c.reason) ways.set(key(x, c.tag), (ways.get(key(x, c.tag)) || new Set()).add(Math.sign(c.v / c.raw)));
  for (const { x, c } of all) { const way = c.reason && ways.get(key(x, c.row)); if (way?.size === 1) x.cells.interestExpenseNet = yes([...way][0] * c.raw, c.row); }
}

function pretaxIncome(r) {
  const p = firstOf(r, T.pretax, r.flow, ['IS', 'CI'], { zero: false });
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
  // The tag speaks of restricted cash, the printed row does not: what is printed as cash and cash equivalents is that (Procter & Gamble).
  const alone = r.rowsOn('BS').find((x) => /^CashCashEquivalentsRestricted/.test(x.tag) && /^\W*(total )?cash( (and|&) (cash )?equivalents?)?\W*$/i.test(plainLabel(x.label)) && r.has(r.at(x.tag)));
  if (alone) return yes(r.at(alone.tag), alone.tag);
  // The figure itself is unmistakable, so the cash flow statement or a note may give it.
  if (r.has(r.at(T.cash[0]))) return yes(r.at(T.cash[0]), T.cash[0]);
  return no(T.cashMixed.some((t) => r.printed(t, 'BS') && r.has(r.at(t))) ? 'only-together-with-other-money' : c.reason);
}

/** The words of a label that say more than "borrowing" or "investment". */
const ownWords = (label) => plainLabel(label).toLowerCase().match(/[a-z]+/g)?.filter((w) => !/^(total|non|current|long|short|term|portion|maturities|of|and|the|in|under|net|payables?|debts?|borrowings?|notes?|loans?|credit|facilit(y|ies)|lines?|obligations?|investments?|securities|marketable|bank)$/.test(w)) || [];

/** Printed rows with a figure, without the ones that only repeat the sum of the rows above them. `doubt` is a row that may be a sum of others or a row of its own. */
function withoutSubtotals(r, rows) {
  const kept = [];
  for (const x of rows) {
    const v = r.at(x.tag) ?? 0;
    let sum = 0, from = kept.length, hit = false;
    while (from > 0 && !hit) { sum += kept[--from].v; hit = kept.length - from > 1 && v !== 0 && close(sum, v, 0.0005); }
    if (hit) kept.length = from;
    kept.push({ ...x, v });
  }
  // A sum printed between its parts (Babcock & Wilcox's revolving debt): exact, of four digits or more, and named by what its parts share. NextEra's "Other short-term debt" of 2018
  // equals two other rows by chance: a row called "other", or by a word its parts do not have, is its own. A name without any such word leaves it open.
  const unit = [1e6, 1e5, 1e3, 1].find((u) => kept.every((x) => x.v % u === 0));
  const partsOf = (x) => subsets(kept.filter((y) => y !== x && y.v > 0 && y.v < x.v)).filter((c) => c.length > 1 && c.reduce((n, y) => n + y.v, 0) === x.v);
  const sums = kept.length > 2 && kept.length < 9 ? kept.filter((x) => x.v >= 1000 * unit && partsOf(x).length) : [];
  if (sums.length !== 1) return kept;
  const [x] = sums, words = ownWords(x.label), shared = partsOf(x).some((c) => words.every((w) => c.every((y) => ownWords(y.label).includes(w))));
  if (/\btotal\b/i.test(x.label) || (words.length && shared)) return kept.filter((y) => y !== x);
  return words.length ? kept : Object.assign(kept, { doubt: x });
}

function shortTermInvestments(r) {
  if (!r.known.BS) return firstOf(r, ['ShortTermInvestments', 'MarketableSecuritiesCurrent'], r.at, ['BS']);
  const sheet = r.rowsOn('BS').sort((a, b) => a.line - b.line), end = sheet.find((x) => x.tag === 'AssetsCurrent')?.line, last = sheet.find((x) => x.tag === 'LiabilitiesAndStockholdersEquity')?.line ?? Infinity, seen = new Set();
  // Current assets begin with cash; utilities print other investments above them. Between cash and the total the printed name decides, whatever the tag.
  const cashRow = sheet.find((x) => T.cash.includes(x.tag) || T.cashMixed.includes(x.tag))?.line ?? Infinity;
  const rows = sheet.filter((x) => (T.securities.includes(x.tag) ? x.line < (end ?? last) : end !== undefined && x.line > cashRow && x.line < end && SAYS_INVESTMENT.test(x.label) && !NO_INVESTMENT.test(x.label)) && !r.silent(x.tag) && !seen.has(x.tag) && seen.add(x.tag));
  if (!rows.length) return no(end === undefined ? 'balance-sheet-without-current-items' : sheet.some((x) => x.line < end && /\bcash\b.*\b(investments|securities)\b/i.test(x.label) && !/restrict/i.test(x.label)) ? 'only-together-with-cash' : 'not-on-the-statement');
  if (rows.some((x) => !r.has(r.at(x.tag)) && !r.dash(x.tag, true))) return no('printed-row-without-a-figure');
  const priced = rows.filter((x) => r.has(r.at(x.tag)));
  if (!priced.length) return dashed(rows[0].tag);
  const kept = withoutSubtotals(r, priced);
  if (kept.doubt) return no('may-be-a-sum-of-other-rows');
  return yes(kept.reduce((s, x) => s + x.v, 0), kept.map((x) => x.tag).join('+'));
}

/** The debt fields of one filing: every borrowing the balance sheet prints is counted, or the total stays empty. */
function debt(r) {
  const sum = (rows) => ({ ...yes(rows.reduce((s, x) => s + x.v, 0), rows.map((x) => x.tag).join('+')), dash: rows.every((x) => !x.v) && rows.some((x) => !r.has(r.at(x.tag))) });
  // An amount the sheet itself prints as another thing (leases alone, a fee) is no debt of a note either.
  const elsewhere = new Set(r.rowsOn('BS').filter((x) => DEBT_KIND.has(x.tag) && [null, 'unclear'].includes(debtKind(x))).map((x) => x.tag));
  const note = (tags) => { const t = tags.find((x) => r.has(r.at(x)) && !elsewhere.has(x)); return t && yes(r.at(t), t); };
  const lacking = (tags, why) => note(tags) || no(why);
  if (!r.known.BS) {
    const current = note(DEBT.allCurrent);
    return { longTermDebt: lacking(['LongTermDebtNoncurrent'], 'not-reported'), currentDebt: current || lacking(['LongTermDebtCurrent'], 'not-reported'), shortTermBorrowings: lacking(DEBT.short.slice(0, 2), 'not-reported'), totalDebt: no('statement-rows-unknown') };
  }
  const sheet = r.rowsOn('BS').sort((a, b) => a.line - b.line), top = sheet.find((x) => x.tag === 'Assets')?.line ?? -1, currentEnd = sheet.find((x) => x.tag === 'LiabilitiesCurrent')?.line ?? null, seen = new Set();
  // What stands after the last total repeats amounts of the sheet, e.g. those of a consolidated entity or of a bracket.
  const after = Math.max(...sheet.filter((x) => x.tag === 'Liabilities' || x.tag === 'LiabilitiesCurrent').map((x) => x.line)), last = sheet.find((x) => x.tag === 'LiabilitiesAndStockholdersEquity' && x.line > top && !(x.line < after))?.line ?? Infinity;
  const below = sheet.filter((x) => x.line > top && x.line < last && !seen.has(x.tag) && seen.add(x.tag)).map((x) => ({ ...x, kind: debtKind(x) })).filter((x) => x.kind && !r.silent(x.tag)).map((x) => (r.at(x.tag) < 0 ? { ...x, kind: 'unclear' } : x));
  // Utilities print equity and long-term debt first, above the current liabilities (American Water).
  const equityFirst = sheet.some((x) => /^StockholdersEquity/.test(x.tag) && x.line > top && x.line < currentEnd), early = equityFirst ? Math.max(-1, ...below.filter((x) => x.kind === 'noncurrent' && x.line < currentEnd).map((x) => x.line)) : -1;
  const isLong = (x) => x.line > currentEnd || ((x.line < early || /\blong-?term\b/i.test(x.label)) && !/current|portion|maturit|within|\bdue\b|short/i.test(x.label));
  const kind = (x) => (!['any', 'open', 'unclear'].includes(x.kind) ? x.kind : currentEnd === null ? 'any' : isLong(x) ? 'noncurrent' : x.kind === 'open' && /commercial paper|short-?term|revolv|lines? of credit|credit facilit|\bbanks?\b/i.test(x.label) && !/portion|maturit|long/i.test(x.label) ? 'short' : 'current');
  // Operating leases printed for one term only: "obligations" of the other term may hold the rest of them (Watsco: 69,421 with 68,199 of leases).
  const leased = new Set(sheet.filter((x) => x.line > top && x.line < last && OPERATING_LEASES.test(x.label)).map((x) => (currentEnd !== null && x.line > currentEnd ? 'noncurrent' : 'current')));
  if (leased.size === 1 && currentEnd !== null) for (const x of below) if (/Lease/.test(x.tag) && x.kind !== 'unclear' && !SAYS_DEBT.test(x.label) && !/^\W*total\b/i.test(x.label) && !leased.has(x.line > currentEnd ? 'noncurrent' : 'current')) x.kind = 'unclear';
  let rows = below;
  // "Principal", what is taken off it, and the net amount are three lines for one borrowing: the net one stands (W&T Offshore, Alico, FS Bancorp).
  for (const g of below.filter((x) => /^\W*principal( amount)?\b/i.test(x.label) && r.at(x.tag) > 0)) {
    const net = below.find((x) => x.line > g.line && x.line <= g.line + 4 && x.kind !== 'unclear' && !/^\W*principal/i.test(x.label) && r.at(x.tag) > r.at(g.tag) * 0.5 && r.at(x.tag) < r.at(g.tag) * 1.15);
    if (net) { rows = rows.filter((x) => x.line < g.line || x.line >= net.line); net.whole = true; }
  }
  // The same without the word: a borrowing, its costs, and "Net long-term debt" (Old Market Capital).
  for (const net of below.filter((x) => x.kind !== 'unclear' && /^\W*net\b/i.test(x.label) && r.at(x.tag) > 0)) {
    const above = rows.filter((x) => x.line < net.line && x.line >= net.line - 4 && kind(x) === kind(net) && r.at(x.tag) > 0), sum = above.reduce((n, x) => n + r.at(x.tag), 0);
    if (above.length && r.at(net.tag) <= sum && r.at(net.tag) > sum * 0.85) { rows = rows.filter((x) => !above.includes(x)); net.whole = true; }
  }
  // A printed total of the long-term debt stands for the rows above it, also for those without a figure or for an amount taken off. Where every row above it has a figure and the
  // total is more than their sum, it holds something else besides, such as operating leases (Watsco, Village Super Market): then the rows stand and the total is left out.
  for (const t of rows.filter((x) => x.kind !== 'unclear' && !x.whole && /^\W*total\b/i.test(x.label) && (kind(x) === 'noncurrent' || x.kind === 'open') && r.at(x.tag) > 0)) {
    const near = (x) => (kind(t) === 'any' ? true : kind(t) === 'noncurrent' ? kind(x) === 'noncurrent' : !['any', 'noncurrent'].includes(kind(x)));
    const above = rows.filter((x) => x !== t && x.line < t.line && near(x)), odd = above.some((x) => x.kind === 'unclear' || (!r.has(r.at(x.tag)) && !r.dash(x.tag, true)));
    const whole = r.at(t.tag), sum = above.reduce((n, x) => n + (x.kind === 'unclear' ? 0 : r.at(x.tag) || 0), 0);
    if (!above.length) { if (/OperatingLease|OperatingAnd/.test(t.tag) || (!SAYS_DEBT.test(t.label) && sheet.some((x) => x.line < t.line && x.line > currentEnd && OPERATING_LEASES.test(x.label)))) t.kind = 'unclear'; } else if (close(sum, whole, 0.0005) || (odd && sum < whole * 1.1)) rows = rows.filter((x) => !above.includes(x)); else if (sum > 0 && sum < whole) rows = rows.filter((x) => x !== t);
    // Less than the rows above it and not the sum of the last of them: what it sums is not shown.
    else if (t.kind === 'open' && sum > whole && !above.some((_, i) => close(above.slice(i).reduce((n, x) => n + (r.at(x.tag) || 0), 0), whole, 0.0005))) t.kind = 'unclear';
  }
  // A printed total of the short-term borrowings holds the rows above it, also where one of them is not counted (Southside Bancshares: 645,407 of advances and 2,429 of federal funds in 647,836).
  for (const t of rows.filter((x) => x.kind === 'short' && !x.whole && /^\W*total\b/i.test(x.label) && r.at(x.tag) > 0)) {
    const outside = sheet.filter((x) => x.line > top && x.line < t.line && x.line >= t.line - 6 && LENT_BY_BANKS.test(x.label) && r.at(x.tag) >= 0 && !rows.some((y) => y.tag === x.tag));
    const held = outside.length ? rows.filter((x) => x.line < t.line && x.line >= outside[0].line - 3 && !['noncurrent', 'unclear'].includes(kind(x)) && r.at(x.tag) > 0) : [];
    const lent = [...new Set(outside.map((x) => x.tag))].reduce((n, tag) => n + r.at(tag), 0);
    if (held.length && close(held.reduce((n, x) => n + r.at(x.tag), lent), r.at(t.tag), 0.0005)) rows = rows.filter((x) => !held.includes(x));
  }
  // A borrowing after the last total under the filer's own tag, or one that is more than all the rows above, may be a line of the sheet out of its place (PulteGroup's financial services debt).
  const above = rows.reduce((n, x) => n + (r.at(x.tag) || 0), 0);
  const uncounted = [...rows.filter((x) => x.kind === 'unclear'), ...sheet.filter((x) => x.line > last && (x.own || r.at(x.tag) > above) && r.at(x.tag) > 0 && !/variable|\bvies?\b|consolidated|fair ?value/i.test(x.label + ' ' + wordsOf(x.tag)) && debtKind(x))];
  rows = rows.filter((x) => x.kind !== 'unclear');
  // One printed line under two tags: the amount beside it is the line's.
  const twin = (x) => rows.some((y) => y !== x && y.label === x.label && Math.abs(y.line - x.line) === 1 && r.has(r.at(y.tag)));
  const missing = rows.filter((x) => !r.has(r.at(x.tag)) && !r.dash(x.tag, true) && !twin(x));
  const priced = withoutSubtotals(r, rows.filter((x) => r.has(r.at(x.tag)) || r.dash(x.tag, true))), kept = priced.filter((x) => x !== priced.doubt);
  if (priced.doubt) uncounted.push(priced.doubt);
  const of = (...kinds) => kept.filter((x) => kinds.includes(kind(x)));
  const long = of('noncurrent'), allCurrent = of('allCurrent'), current = of('current'), short = of('short'), open = of('any');
  const out = {
    longTermDebt: long.length ? sum(long) : missing.some((x) => kind(x) === 'noncurrent') ? no('printed-row-without-a-figure') : lacking(['LongTermDebtNoncurrent'], open.length ? 'no-split-by-term' : 'not-on-the-statement'),
    // A total of a note that is smaller than the short-term debt on the sheet is another amount.
    currentDebt: allCurrent.length ? sum(allCurrent) : current.length ? sum(current) : lacking([...(r.at('DebtCurrent') >= short.reduce((s, x) => s + x.v, 0) ? ['DebtCurrent'] : []), 'LongTermDebtCurrent'], open.length ? 'no-split-by-term' : 'not-on-the-statement'),
    shortTermBorrowings: short.length ? sum(short) : lacking(DEBT.short.slice(0, 2), 'not-on-the-statement'),
  };
  // A printed row of all short-term debt holds the commercial paper. A note that gives more of it means paper shown under long-term debt, or the size of the programme (NXP 0001413447-25-000019: 2,000 million, none outstanding).
  if (!short.length && allCurrent.length && allCurrent.every((x) => /short-?\s?term|notes? payable|commercial paper|borrowings?/i.test(x.label)) && out.currentDebt.v > 0 && out.shortTermBorrowings.v > out.currentDebt.v) out.shortTermBorrowings = no('more-than-the-printed-short-term-debt');
  // A row of the same term without a figure, or one that also holds something else, leaves the sum of the others a part of the whole.
  const term = (x) => (currentEnd === null ? null : isLong(x) ? 'longTermDebt' : 'currentDebt'), fieldOf = { noncurrent: 'longTermDebt', allCurrent: 'currentDebt', current: 'currentDebt', short: 'shortTermBorrowings' };
  const mayHoldMore = (c) => !c.reason || c.reason === 'not-on-the-statement';
  for (const x of uncounted) if (term(x) && x.line < last && mayHoldMore(out[term(x)])) out[term(x)] = no('printed-debt-row-not-counted');
  for (const x of missing) { const f = fieldOf[kind(x)]; if (f && mayHoldMore(out[f])) out[f] = no('printed-row-without-a-figure'); }
  // DebtCurrent holds commercial paper and current maturities. Where the sheet prints them too, they are its parts; where they do not fit into it, nothing is claimed.
  const parts = [...current, ...short], partSum = parts.reduce((s, x) => s + x.v, 0);
  let counted = kept;
  if (allCurrent.length && parts.length) counted = partSum <= allCurrent[0].v * 1.0005 && currentEnd !== null && parts.every((x) => x.line < allCurrent[0].line) ? kept.filter((x) => !parts.includes(x)) : null;
  const all = note(['DebtLongtermAndShorttermCombinedAmount', 'LongTermDebt', 'DebtInstrumentCarryingAmount']);
  if (missing.some((x) => x.kind !== 'open')) out.totalDebt = no('printed-row-without-a-figure');
  else if (uncounted.length || missing.length) out.totalDebt = no('printed-debt-row-not-counted');
  else if (!kept.length) out.totalDebt = no(sheet.some((x) => x.line > top && x.line < last && r.foreign(x) && debtKind(x)) ? 'printed-row-without-a-figure' : 'no-debt-on-the-statement');
  else if (!counted) out.totalDebt = no('current-debt-rows-overlap');
  else if (!open.length && !allCurrent.length && !parts.length) {
    // Only long-term debt is printed. The part due within a year may stand in another row, so the notes must close the gap.
    const due = elsewhere.has('LongTermDebtCurrent') ? undefined : r.at('LongTermDebtCurrent'), printed = sum(long);
    if (r.has(due)) out.totalDebt = yes(printed.v + due, printed.tag + '+LongTermDebtCurrent');
    // A nought under long-term debt and no other row of borrowed money: the statement shows no debt. An amount leaves open what is due within a year.
    else if (printed.v === 0 || (all && close(all.v, printed.v, 0.0005))) out.totalDebt = printed;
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

const incomesOf = (r) => ['NetIncomeLossAvailableToCommonStockholdersBasic', 'NetIncomeLoss', 'ProfitLoss'].map(r.flow).filter((v) => r.has(v) && v !== 0);

/**
 * Whether a figure without a class only repeats the count of one of several classes (Clearway tags its class A twice). It is the whole where it holds the other classes as converted, that is where
 * it reaches the basic counts of all classes together (Datadog, Meta), or where a named sum of classes repeats it (loanDepot).
 */
function repeatsOneClass(r, s) {
  const byClass = (tag) => [...r.partsOf(tag, false)].find(([axis]) => /Class/i.test(axis))?.[1] || new Map();
  const counts = [...byClass(s.tag).values()].filter((n) => n > 0);
  if (counts.length < 2 || !counts.includes(s.v)) return false;
  const basic = [...(T.basic.map(byClass).find((m) => m.size) || byClass(s.tag)).values()].filter((n) => n > 0), others = basic.filter((n) => n !== s.v), sum = others.reduce((a, n) => a + n, 0);
  return others.length === basic.length ? s.v < sum * 0.995 : others.length < 2 || !close(s.v, sum, 0.005);
}

/** Weighted average shares. Net income over earnings per share shows a count given in thousands or millions; it is put right only where both agree to the rounding of the earnings per share. */
function shares(r, tags, epsTags) {
  const s = firstOf(r, tags, r.flow, ['IS', 'CI'], { zero: false });
  if (s.reason) return sharesByClass(r, tags, epsTags) || s;
  if (!(s.v >= 1)) return no('no-positive-count');
  const eps = epsTags.map(r.flow).find(r.has), income = incomesOf(r)[0];
  if (repeatsOneClass(r, s) && !(Math.abs(eps) >= 0.1 && incomesOf(r).some((i) => close(i / eps, s.v, 0.06)))) return sharesByClass(r, tags, epsTags) || no('only-by-class-of-shares');
  if (Math.abs(eps) >= 0.02 && income) {
    const off = Math.abs(income / eps) / s.v;
    if (![1e3, 1e6, 1e-3, 1e-6].some((k) => off / k > 0.6 && off / k < 1.6)) return s;
    // The money of the report must be in dollars itself: the income stands in the usual proportion to the result before taxes or to the cash flow.
    const scale = [1e3, 1e6].find((k) => close(off, k, 0.006 / Math.abs(eps) + 0.01)), other = [...T.pretax, 'OperatingIncomeLoss', 'NetCashProvidedByUsedInOperatingActivities'].map(r.flow).filter((v) => r.has(v) && v !== 0);
    return scale && Math.abs(eps) >= 0.1 && other.some((v) => Math.abs(income / v) > 0.03 && Math.abs(income / v) < 30) ? yes(s.v * scale, s.tag + '*' + scale) : no('count-in-another-unit');
  }
  return s;
}

/**
 * The count of a filer that prints it by class of shares only. Counts of classes may contain each other (Visa's class A count holds the other classes as converted), so the
 * classes that make up the whole are those whose counts times their earnings per share give the net income; where several choices do, none is taken.
 */
function sharesByClass(r, tags, epsTags) {
  for (const tag of tags) for (const [axis, counts] of r.partsOf(tag, false)) {
    if (!/Class/i.test(axis) || counts.size > 6) continue;
    const each = epsTags.map(r.flow).find(r.has), byClass = epsTags.map((t) => r.partsOf(t, false).get(axis)).find(Boolean), list = [...counts].map(([name, n]) => ({ name, n, eps: byClass?.get(name) ?? each })).filter((x) => x.n > 0);
    if (!list.length || list.some((x) => !r.has(x.eps))) return no('only-by-class-of-shares');
    const fits = subsets(list).filter((c) => c.length && incomesOf(r).some((i) => Math.abs(c.reduce((s, x) => s + x.n * x.eps, 0) - i) <= c.reduce((s, x) => s + x.n, 0) * 0.0055 + Math.abs(i) * 0.0005));
    return fits.length === 1 && fits[0].every((x) => Math.abs(x.eps) >= 0.1) ? yes(fits[0].reduce((s, x) => s + x.n, 0), tag + '[' + fits[0].map((x) => x.name).join('+') + ']') : no('only-by-class-of-shares');
  }
  // Earnings per share by class and no count beside them: the count stands in a note, by class.
  if (epsTags.some((t) => !r.has(r.flow(t)) && [...r.partsOf(t, false).keys()].some((axis) => /Class/i.test(axis)))) return no('only-by-class-of-shares');
  return null;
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

/**
 * Weighted average diluted shares a report does not print as one count, from its own net income and diluted earnings per share. Only where one figure per share holds for every
 * class and nothing is seen between the net income and what that figure is computed from; the rounding of both gives the range the count lies in.
 */
function dilutedDerived(r) {
  if (r.borrowed || !r.known.IS || !r.figured) return no('statement-rows-unknown');
  const classesOf = (t) => new Map([...r.partsOf(t, false)].filter(([axis]) => /Class/i.test(axis)).flatMap(([, parts]) => [...parts])), tag = T.epsDiluted.find((t) => r.flow(t) !== undefined || classesOf(t).size);
  if (!tag) return no('no-diluted-earnings-per-share');
  const each = classesOf(tag), whole = r.flow(tag), values = [...each.values(), ...(whole === undefined ? [] : [whole])], eps = values[0];
  if (values.includes(null)) return no('two-values-in-one-filing');
  if (new Set(values).size > 1 || T.epsBasic.some((t) => new Set(classesOf(t).values()).size > 1)) return no('earnings-per-share-differ-by-class');
  // The figure of one class says nothing about the others.
  if (each.size === 1 && whole === undefined) return no('earnings-per-share-of-one-class-only');
  // Investment companies use this tag for net investment income per share as well (MSC Income Fund, Stone Point Credit).
  if ([...r.filing.facts].some(([t, list]) => INVESTMENT_COMPANY.test(t) && list.some((f) => f.val))) return no('report-of-an-investment-company');
  const n = netIncome(r), other = [...r.filing.facts].some(([t, list]) => MINORITY.test(t) && !NOT_MINORITY.test(t) && list.some((f) => f.val && days(r.end, f.end) > -380 && days(r.end, f.end) < 380));
  if (n.reason) return no('net-income:' + n.reason);
  if (!['NetIncomeLoss', 'ProfitLoss'].includes(n.tag) || (n.tag === 'ProfitLoss' && other)) return no('net-income-of-the-common-shares-not-shown');
  const amounts = (tags) => [...r.filing.facts].filter(([t]) => tags(t));
  if (['Basic', 'Diluted'].map((k) => r.flow('NetIncomeLossAvailableToCommonStockholders' + k)).some((v) => r.has(v) && v !== n.v) || amounts((t) => BETWEEN.test(t) && !NOT_BETWEEN.test(t)).some(([t]) => r.flow(t) !== undefined && r.flow(t) !== 0)) return no(SOMETHING_BETWEEN);
  if (amounts((t) => PREFERRED.test(t)).some(([, list]) => list.some((f) => !f.start && f.val > 0 && days(r.end, f.end) > -380))) return no('preferred-shares-outstanding');
  // The revaluation of interests the others can hand back goes against the common shareholders, not through net income (Generac, U.S. Physical Therapy).
  if (amounts((t) => REDEEMABLE.test(t)).some(([, list]) => list.some((f) => f.val && days(r.end, f.end) > -380 && days(r.end, f.end) < 380))) return no('interests-of-others-that-can-be-redeemed');
  if (!(n.v * eps > 0)) return no('net-income-and-earnings-per-share-of-different-signs-or-nought');
  const plain = T.epsBasic.map((t) => r.flow(t) ?? [...classesOf(t).values()][0]).find(r.has);
  // Dilution lowers a profit per share and leaves a loss per share as it is. Anything else means that another income stands above the diluted count.
  if (r.has(plain) && (eps > 0 ? eps > plain : eps !== plain)) return no(SOMETHING_BETWEEN);
  // Interest on convertible debt is added back to a profit before it is divided, and hardly any report tags that amount.
  if (eps > 0 && amounts((t) => CONVERTIBLE.test(t) && !NOT_CONVERTIBLE.test(t)).some(([, list]) => list.some((f) => f.val && days(r.end, f.end) > -380 && days(r.end, f.end) < 380))) return no('convertible-debt-in-the-report');
  // With discontinued operations the figure must be the one for the whole net income, not the continuing part under the same tag (Westwater).
  if (amounts((t) => /Discontinued/.test(t) && !PROOF.test(t) && !/PerShare|Per(Basic|Diluted)|PerOutstanding/.test(t)).some(([t]) => r.flow(t))) {
    const part = (list) => list.map((t) => r.flow(t) ?? [...classesOf(t).values()][0]).find(r.has), going = part(['IncomeLossFromContinuingOperationsPerDilutedShare', 'IncomeLossFromContinuingOperationsPerBasicAndDilutedShare']), gone = part(['IncomeLossFromDiscontinuedOperationsNetOfTaxPerDilutedShare', 'DiscontinuedOperationIncomeLossFromDiscontinuedOperationNetOfTaxPerDilutedShare', 'IncomeLossFromDiscontinuedOperationsNetOfTaxPerBasicAndDilutedShare']);
    if (going === undefined || Math.abs(going + (gone || 0) - eps) > 0.0151) return no('discontinued-operations-in-the-earnings-per-share');
  }
  if (Math.abs(eps) < LEAST_EPS) return no('earnings-per-share-too-small');
  const v = n.v / eps, places = (String(eps).split('.')[1] || '').length, cent = 0.5 / 10 ** Math.max(2, places), unit = ([1e6, 1e5, 1e3, 1].find((u) => n.v % u === 0) || 0.01) / 2, income = Math.abs(n.v), per = Math.abs(eps);
  // The balance sheet of the same report says whether the money, the figure per share and the count are given in one unit and on one basis.
  const issued = amounts((t) => /^CommonStockShares(Outstanding|Issued)$/.test(t)).flatMap(([, list]) => list).filter((f) => !f.start && f.val > 0).sort((a, b) => Math.abs(days(r.end, a.end)) - Math.abs(days(r.end, b.end)))[0];
  if (!each.size && !issued) return no('classes-of-shares-not-shown');
  if (issued && !each.size && (v / issued.val > 2 || v / issued.val < 0.5)) return no('far-from-the-shares-on-the-balance-sheet');
  return { v: Math.round(v), roundLow: Math.floor((income - unit) / (per + cent)), roundHigh: Math.ceil((income + unit) / (per - cent)), netIncome: n.v, eps, tag: n.tag + '/' + tag };
}

/**
 * Whether the amounts tagged as goodwill are no balance the filer carries on. No balance sheet names goodwill, one report gives an amount for the balance day before its own and none for its own,
 * and a later one gives an amount for its own day and none for the day before: a balance would stand at every day in between (Urban Outfitters tags what is left of written-down leases that way).
 */
function noRunningGoodwill(filings, rows) {
  if (Object.values(rows).some((list) => list.some((x) => x.statement === 'BS' && (x.tag === 'Goodwill' || /goodwill/i.test(x.label))))) return false;
  const shown = filings.filter((f) => rows[f.accn]?.length && f.facts.has('Goodwill')).map((f) => {
    const before = (f.facts.get('Assets') || []).map((x) => x.end).filter((end) => days(end, f.end) > YEAR_MIN - 10).sort().pop(), at = (day) => f.facts.get('Goodwill').find((x) => near(x.end, day))?.val;
    return before ? { end: f.end, own: at(f.end), before: at(before) } : null;
  }).filter(Boolean);
  return shown.some((a) => a.own === undefined && a.before > 0 && shown.some((b) => b.end > a.end && b.own > 0 && b.before === undefined));
}

/** Every field of one filing for one year. */
const EQUITY_WHOLE = new Set(T.equityAll), SIGN = 'sign-against-the-other-figures-of-the-report', MORE_THAN_OWED = 'more-than-all-liabilities';
/** Income before taxes, taxes and the income after them, and which of them has the wrong sign: only where turning one of them, and no other, makes the sum right. The earnings per share decide where there is no tax. */
function wrongSign(r, pretax, tax) {
  const after = ['ProfitLoss', 'NetIncomeLoss', 'IncomeLossFromContinuingOperations', 'IncomeLossFromContinuingOperationsIncludingPortionAttributableToNoncontrollingInterest'].map(r.flow).filter((v) => r.has(v) && v !== 0);
  if (!pretax || tax === undefined || !after.length) return [];
  const fits = (p, t, turn) => after.some((n) => close(p - t, turn * n, 0.003));
  if (fits(pretax, tax, 1)) return [];
  if (tax === 0) {
    if (!fits(-pretax, 0, 1)) return [];
    const eps = [...T.epsDiluted, ...T.epsBasic].map(r.flow).find((v) => r.has(v) && v !== 0);
    return eps === undefined ? ['pretaxIncome', 'after'] : [Math.sign(eps) === Math.sign(pretax) ? 'after' : 'pretaxIncome'];
  }
  const turned = [['pretaxIncome', fits(-pretax, tax, 1)], ['incomeTax', fits(pretax, -tax, 1)], ['after', fits(pretax, tax, -1)]].filter(([, x]) => x).map(([k]) => k);
  return turned;
}

/** Figures of one report that its other figures rule out. Nothing is turned or divided; what cannot be right is left empty. */
function contradictedInside(r, c) {
  const nonzero = (t) => r.has(r.at(t)) && r.at(t) !== 0;
  // Total assets of nought beside results are those of a shell or of a wrong column (Hillman 2019).
  if (r.at('Assets') === 0) for (const k of INSTANTS) if (!c[k].reason) c[k] = no('no-assets-on-the-balance-sheet');
  // In bankruptcy the borrowings stand among the liabilities subject to compromise (Valaris 2020, Noble 2020): what is left in the rows of debt is not the debt.
  // Only the total or the debt in it: Federal Signal tags an environmental reserve, Radiant Logistics the end of a contract with names of this family, and neither was bankrupt.
  if ([...r.filing.facts.keys()].some((t) => /^LiabilitiesSubjectToCompromise($|\w*(Debt|Notes|Borrowing|Loan))/.test(t) && nonzero(t))) for (const k of DEBT_FIELDS) c[k] = no('liabilities-subject-to-compromise');
  // The equity of all owners is the parent's only where no other owner shows (Plains GP 2025: 14,216 million, of it 1,345 the parent's).
  // Interests the others can hand back stand outside that total where the sheet adds up only with them (TE Connectivity 2025: 25,081 of assets, 12,351 owed, 145 of theirs, 12,585 of equity).
  const redeemable = r.at('RedeemableNoncontrollingInterestEquityCarryingAmount'), whole = r.at('Assets') - r.at('Liabilities') - redeemable;
  const outside = c.minorityInterest.v !== undefined && c.minorityInterest.v === redeemable && Math.abs(whole - c.equity.v) <= 3 * halfUnit(r.at('Assets'), r.at('Liabilities'), redeemable, c.equity.v);
  if (!outside && EQUITY_WHOLE.has(c.equity.tag) && ((c.minorityInterest.v ?? 0) !== 0 || (c.minorityInterest.v !== 0 && T.minority.some((t) => !/Redeemable/.test(t) && r.has(r.flow(t)) && r.flow(t) !== 0)))) c.equity = no('only-with-the-share-of-minorities');
  // No debt is larger than all that is owed (Essential Utilities 2022: 13,246 million of 10,341).
  const owed = [r.at('Liabilities'), r.has(r.at('Assets')) && c.equity.v !== undefined ? r.at('Assets') - c.equity.v : undefined].filter((v) => r.has(v) && v > 0), current = r.at('LiabilitiesCurrent');
  for (const k of DEBT_FIELDS) if (owed.some((v) => c[k].v > v * 1.0005) || ((k === 'currentDebt' || k === 'shortTermBorrowings') && r.has(current) && current > 0 && c[k].v > current * 1.0005)) c[k] = no(MORE_THAN_OWED);
  // Equity of outside owners under any name stands against taking the whole net income for the parent's, unless the report gives their profit or the figure for the common shares is the same.
  if (c.netIncome.tag === 'ProfitLoss' && c.minorityInterest.v && minorityProfit(r) === null && !(r.has(r.flow('NetIncomeLossAvailableToCommonStockholdersBasic')) && sameButRounded(r.flow('NetIncomeLossAvailableToCommonStockholdersBasic'), c.netIncome.v))) c.netIncome = no('only-with-the-share-of-minorities');
  const p = c.pretaxIncome.v, wrong = wrongSign(r, p, c.incomeTax.v);
  const against = (k, both = false) => { if (c[k].v) c[k] = { ...no(SIGN), against: both ? [c[k].v, -c[k].v] : [c[k].v] }; };
  for (const k of wrong) for (const f of k === 'after' ? ['netIncome', 'netIncomeAll'] : [k]) against(f);
  // One amount with both signs under the tags of the net income: which is meant does not show (0001753373-23-000006: 17,837 and -17,837).
  const named = ['ProfitLoss', 'NetIncomeLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic'].map(r.flow).filter((v) => v), two = named.find((v) => named.includes(-v));
  if (two) for (const k of ['netIncome', 'netIncomeAll', 'pretaxIncome']) if (Math.abs(c[k].v) === Math.abs(two) && signProved(r, k, c[k].v, c) !== true) against(k, true);
  // An income before taxes a thousand times another size than the income after them, by the same digits (Solitron 2022: 3,508 million, 3,508 thousand).
  const after = ['ProfitLoss', 'NetIncomeLoss'].map(r.flow).filter((v) => r.has(v) && v !== 0), tax = c.incomeTax.v ?? 0, assets = r.at('Assets');
  if (p && after.length && SCALES.some((k) => after.some((n) => close(p * k - tax, n, 0.003) || close((p - tax) * k, n, 0.003)))) {
    c.pretaxIncome = no('amount-in-another-unit');
    if (!(Math.abs(p) > assets)) for (const f of ['netIncome', 'netIncomeAll']) if (after.some((n) => Math.abs(n) > Math.abs(p)) ? after.some((n) => n && Math.abs(n) > assets) : true) c[f] = no('amount-in-another-unit');
  }
  dropMisnamed(r, c);
  // A row named only for a loss, a deficit or cash used holds no amount above nought in the report's own year, unless the other figures bear it out (0001753373-22-000003: "NET LOSS" of 17,837 without the
  // minus). The name follows the newest column: where that one is below nought, the older ones are what they say (Brinker's equity of 2014 beside the deficit of 2017).
  for (const k of SIGNED) {
    const v = c[k].v, labels = v > 0 ? r.rowsOn(...(k === 'equity' ? ['BS'] : k === 'operatingCashFlow' ? ['CF'] : ['IS', 'CI'])).filter((x) => x.tag === c[k].tag).map((x) => x.label.replace(/\bincome tax(es)?\b/gi, '')) : [];
    const own = labels.length && !r.borrowed ? (r.filing.facts.get(c[k].tag) || []).filter((f) => near(f.end, r.filing.end) && (k === 'equity' ? !f.start : isYear(f))) : [];
    if (k !== 'incomeTax' && own.length && own.every((f) => f.val > 0) && labels.every((l) => ONLY_LOSS[k === 'equity' ? 'equity' : k === 'operatingCashFlow' ? 'cash' : 'income'](l)) && signProved(r, k, v, c) !== true) against(k);
  }
  const o = c.operatingIncome.v;
  if (o && [p, ...after].some((v) => v && o === -v)) c.operatingIncome = no(SIGN);
}

function readFiling(r) {
  /** What a rule finds. Where it met a figure in another unit, a cell without a figure says so. */
  const by = (rule) => {
    r.metAnotherUnit(); r.usedRows();
    const cellsOf = (found) => ('reason' in found || 'v' in found ? { found } : { ...found });
    const cells = cellsOf(rule(r)), odd = r.metAnotherUnit();
    if (r.borrowed && r.usedRows()) for (const x of Object.values(cells)) if (!x.reason) x.layout = r.from;
    for (const [k, x] of Object.entries(cells)) if (odd && (x.reason === 'two-values-in-one-filing' || x.reason === 'printed-row-without-a-figure')) cells[k] = no(SHARE_FIELDS.has(k) ? 'count-in-another-unit' : 'not-in-us-dollars');
    return cells.found || cells;
  };
  const c = {
    revenue: by(revenue), operatingIncome: by(operatingIncome), netIncome: by(netIncome), operatingCashFlow: by(operatingCashFlow), capex: by(capex),
    assets: by(() => firstOf(r, ['Assets'], r.at, ['BS'], { zero: false })), currentLiabilities: by(() => firstOf(r, ['LiabilitiesCurrent'], r.at, ['BS'], { zero: false })), equity: by(equity), ...by(debt), financeLeases: by(financeLeases),
    cash: by(cash), shortTermInvestments: by(shortTermInvestments), goodwill: r.filing.brokenGoodwill ? no('only-in-notes-and-not-for-every-balance-sheet') : by(() => firstOf(r, ['Goodwill'], r.at, ['BS'])), depreciation: by(depreciation),
    shareBasedCompensation: by(shareBasedCompensation),
    ...by(sharePair), dilutedSharesDerived: by(dilutedDerived),
    pretaxIncome: by(pretaxIncome), incomeTax: by(() => firstOf(r, ['IncomeTaxExpenseBenefit'], r.flow, ['IS', 'CI'])), interestExpense: by(interestExpense), interestExpenseNet: by(interestExpenseNet),
    ...by(ownerFields), amortizationOfIntangibles: by(() => firstOf(r, ['AmortizationOfIntangibleAssets'], r.flow, ['IS', 'CI', 'CF'])),
  };
  // An expense smaller than the printed net expense is only a part of the interest, whatever its tag.
  if (c.interestExpenseNet.v > 0 && c.interestExpense.v < c.interestExpenseNet.v * 0.995) c.interestExpense = no('only-parts-of-the-interest');
  // None of these can be less than nothing: the sign or the tag is wrong, and which does not show.
  for (const k of ['cash', 'shortTermInvestments', 'goodwill', 'financeLeases', 'longTermDebt', 'currentDebt', 'shortTermBorrowings', 'totalDebt']) if (c[k].v < 0) c[k] = no('amount-with-a-minus');
  if (c.totalDebt.v !== undefined && lessThanAPart(c.totalDebt.v, DEBT_PARTS.map((k) => c[k].v))) c.totalDebt = no(LESS_THAN_A_PART);
  contradictedInside(r, c);
  if (c.totalDebt.reason === NO_DEBT_ROW) c.totalDebt = no(againstNoDebt(DEBT_PARTS.map((k) => c[k].v), [c.interestExpense.v, c.interestExpenseNet.v, ...[...T.interest, ...T.interestPart].map(r.flow)]) || NO_DEBT_ROW);
  if (c.currentLiabilities.reason === 'not-reported' && r.known.BS) c.currentLiabilities = no('balance-sheet-without-current-items');
  // Rows borrowed from the nearest report say what that one prints, not what this one does.
  if (r.borrowed) for (const [k, x] of Object.entries(c)) if (k !== DERIVED) if (/statement|printed-row|balance-sheet/.test(x.reason)) x.reason += NEAREST;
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
  // A count with decimals is a figure per share or a number of millions under the wrong tag (Stanley Black & Decker's 5.9 in 0000093556-22-000006).
  const counts = (tag) => rows(tag, 'shares').filter((f) => Number.isInteger(f.val) && f.val > 0);
  for (const t of both) for (const f of counts(t)) count.set(key(t, f), f.val);
  for (const tag of new Set([...T.diluted, ...T.basic])) {
    const names = tag === T.basic[0] ? ['EarningsPerShareBasic', 'EarningsPerShareBasicAndDiluted'] : T.epsDiluted, epsOf = (f) => names.map((t) => eps.get(key(t, f))).find((v) => v !== undefined);
    const periods = new Map(), other = both.find((t) => t !== tag);
    for (const f of counts(tag)) { const k = f.start + '..' + f.end; if (!periods.has(k)) periods.set(k, []); periods.get(k).push(f); }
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

/**
 * Splits of a filer whose weighted counts no two reports give for one period (Alphabet printed them by class, then as a whole): the earnings per share of a period restated by a
 * split-like factor while its net income stayed the same, confirmed by a second period or by the count of shares of one balance sheet day restated by the same factor.
 */
function splitsWithoutCounts(gaap) {
  const pairs = (tag, unit, flow) => {
    const by = new Map(), out = [];
    for (const f of gaap[tag]?.units?.[unit] || []) if (!f.start === !flow && f.val && f.filed && PERIODIC.test(f.form || '')) { const k = (f.start || '') + '..' + f.end; if (!by.has(k)) by.set(k, []); by.get(k).push(f); }
    for (const [period, list] of by) { list.sort((a, b) => (a.filed < b.filed ? -1 : a.filed > b.filed ? 1 : 0)); for (let i = 1; i < list.length; i++) if (list[i - 1].filed < list[i].filed) out.push({ period, p: list[i - 1], q: list[i] }); }
    return out;
  };
  const income = new Map();
  for (const tag of ['NetIncomeLoss', 'ProfitLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic']) for (const f of gaap[tag]?.units?.USD || []) if (f.start) { const k = [f.accn, f.start, f.end].join('|'); if (!income.has(k)) income.set(k, f.val); }
  const incomeOf = (f) => income.get([f.accn, f.start, f.end].join('|')), eps = [], alike = [];
  for (const tag of ['EarningsPerShareDiluted', 'EarningsPerShareBasic', 'EarningsPerShareBasicAndDiluted']) for (const { period, p, q } of pairs(tag, 'USD/shares', true)) {
    const e = { period, tag, a: p.filed, b: q.filed, from: p.val, to: q.val, accns: [p.accn, q.accn] };
    if (p.val === q.val) { alike.push(e); continue; }
    // Both are rounded to the cent; only where that leaves the factor clear. A thousand or a million is another unit.
    const slack = 0.005 / Math.abs(p.val) + 0.005 / Math.abs(q.val), round = (k) => [100, 50, 10, 5].map((m) => Math.round(k / m) * m).find((n) => k > 100 && Math.abs(n / k - 1) <= slack) || Math.round(k);
    const factor = p.val / q.val > 0 && slack <= 0.01 && incomeOf(p) !== undefined && incomeOf(p) === incomeOf(q) ? [round(p.val / q.val), 1 / round(q.val / p.val), 1.5].find((k) => Number.isFinite(k) && k > 0 && k !== 1 && !SCALES.some((u) => [1, ...SMALL_RATIOS].some((m) => m < 1.3 && ( close(k, u * m, 0.02) || close(k, u / m, 0.02)))) && close(p.val / q.val, k, 0.012)) : null;
    if (factor) eps.push({ ...e, factor });
  }
  const sheets = ['CommonStockSharesOutstanding', 'CommonStockSharesIssued'].flatMap((tag) => pairs(tag, 'shares', false).map(({ p, q }) => ({ a: p.filed, b: q.filed, ratio: q.val / p.val }))), out = [];
  for (const e of eps.sort((x, y) => days(x.a, x.b) - days(y.a, y.b))) {
    if (out.some((s) => s.betweenFiled[0] < e.b && e.a < s.betweenFiled[1])) continue;
    const meets = (x) => x.a < e.b && e.a < x.b, others = eps.filter((x) => meets(x) && x.factor === e.factor), counts = sheets.filter((x) => meets(x) && close(x.ratio, e.factor, 0.006));
    if (new Set(others.map((x) => x.period)).size < 2 && !counts.length) continue;
    const all = [...others, ...counts], a = all.map((x) => x.a).sort().pop(), b = all.map((x) => x.b).sort()[0];
    // A period with the same earnings per share on both sides says there was none.
    if (a >= b || alike.some((x) => x.a <= a && x.b >= b)) continue;
    out.push({ betweenFiled: [a, b], factor: e.factor, evidence: `${e.period} ${e.tag} ${e.from} in ${e.accns[0]}, ${e.to} in ${e.accns[1]}, net income unchanged; ${others.length} restated earnings per share, ${counts.length} restated counts of a balance sheet day` });
  }
  return out;
}

/**
 * A split moves every period two filings give by one factor. Where the periods restated across the splits found do not agree on it, the counts were corrected or replaced as well, and the factor
 * is not known (null); where most of them stayed as they were, there was no split. A factor a little under one is seldom a split (SL Green) and mostly a correction, so there every period must agree.
 */
function agreeing(found, all) {
  const groups = [];
  for (const s of [...found].sort((x, y) => (x.a < y.a ? -1 : 1))) { const g = groups.find((x) => x.b > s.a); if (g) { g.list.push(s); if (s.b > g.b) g.b = s.b; } else groups.push({ a: s.a, b: s.b, list: [s] }); }
  return groups.flatMap((g) => {
    const over = all.filter((e) => e.a <= g.a && e.b >= g.b).map((e) => ({ ...e, others: found.filter((x) => !g.list.includes(x) && x.a < e.b && e.a < x.b) })).filter((e) => e.others.every((x) => x.a >= e.a && x.b <= e.b)).map((e) => ({ ...e, left: e.ratio / product(e.others) }));
    const factor = product(g.list), agree = (e, k, by) => close(e.left, k, by + 1 / Math.min(e.from, e.to)), part = (k, by) => over.filter((e) => agree(e, k, by)).length / over.length;
    if (factor < 1 && factor > 0.8 ? over.length >= 10 && part(factor, 0.004) === 1 : part(factor, Math.min(0.06, Math.max(0.01, Math.abs(Math.log(factor)) * 0.1))) >= 0.5) return g.list;
    if (part(1, 0.01) > 0.5) return [];
    return [{ a: g.a, b: g.b, factor: null, pairs: over.filter((e) => !agree(e, 1, 0.01)).slice(0, 3) }];
  });
}

/** Subsets of a short list, the largest first. */
const subsets = (list) => Array.from({ length: 2 ** Math.min(list.length, 6) }, (_, n) => list.filter((_x, i) => n & (1 << i))).sort((a, b) => b.length - a.length);
const product = (list) => list.reduce((k, s) => k * s.factor, 1);

/**
 * Stock splits read from the filer's own restatements: the same period with another share count in a later filing.
 * Two filings a year apart can lie on both sides of several splits, so the smallest changes are read first and explain the larger ones. A split must be shown by earnings per
 * share that move the other way or by two different periods (three for a ratio under 1.2), and more restated periods must need it than contradict it.
 * @param {object} companyfacts SEC company facts of one CIK, annual and quarterly reports. @param {object[]} [byClass] The same counts for one class of shares each, in the shape of companyfacts.facts['us-gaap'].
 * @returns {Array<{betweenFiled: string[], factor: (number|null), evidence: string}>} Oldest first; the split took effect in the filings between the two days. The factor is null where the restated counts do not agree on one.
 */
function findSplits(companyfacts, byClass = []) {
  const all = [companyfacts?.facts?.['us-gaap'] || {}, ...byClass].flatMap(restatements), same = all.filter((e) => e.ratio === 1), size = (e) => Math.abs(Math.log(e.ratio));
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
  found = agreeing(found.filter(shown), all);
  const counted = found.map((s) => {
    const e = s.pairs.find((x) => x.proof === 'eps') || s.pairs[0];
    return { betweenFiled: [s.a, s.b], factor: s.factor, evidence: `${e.period} ${e.tag} ${e.from} in ${e.accns[0]}, ${e.to} in ${e.accns[1]}${e.proof === 'eps' ? ', earnings per share restated to match' : ''}; ${s.pairs.length} restated counts` };
  });
  const more = splitsWithoutCounts(companyfacts?.facts?.['us-gaap'] || {}).filter((s) => !counted.some((x) => x.betweenFiled[0] < s.betweenFiled[1] && s.betweenFiled[0] < x.betweenFiled[1]) && !same.some((e) => e.a <= s.betweenFiled[0] && e.b >= s.betweenFiled[1]));
  return [...counted, ...more].sort((x, y) => (x.betweenFiled[1] < y.betweenFiled[1] ? -1 : 1));
}

/**
 * A share count on the basis of the newest report.
 * @param {number} value Count as filed. @param {string} filed Day of the filing it is from. @param {Array<{betweenFiled: string[], factor: (number|null)}>} splits Result of findSplits.
 * @returns {number|null} null when the filing lies inside the days between which a split took effect, or before a change whose factor is not known.
 */
function adjustForSplits(value, filed, splits) {
  let k = 1;
  for (const { betweenFiled: [a, b], factor } of splits) {
    if (filed <= a && factor === null) return null;
    if (filed <= a) k *= factor;
    else if (filed < b) return null;
  }
  return value * k;
}

/** Why a count filed on a day has no figure on today's basis. */
const whyNoBasis = (filed, splits) => (splits.some((s) => s.factor !== null && filed > s.betweenFiled[0] && filed < s.betweenFiled[1]) || !splits.some((s) => s.factor === null && filed < s.betweenFiled[1]) ? 'filed-while-the-split-took-effect' : 'restated-counts-disagree');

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

/**
 * Share counts and earnings per share by class of shares, one table per class in the shape of company facts. The start of a year is not known here, only that it is one.
 * `counted` are the classes the total was read from: where there are any, the others say nothing about its splits (Visa split its class A in 2015, its class B and C kept their counts).
 */
function countsByClass(filings, figures, counted = new Set()) {
  const out = new Map(), tags = new Set([...T.diluted, ...T.basic, ...T.epsDiluted, ...T.epsBasic]);
  for (const filing of filings) for (const f of figures[filing.accn] || []) {
    if (!f.flow || !tags.has(f.tag) || !/Class/.test(f.part.split('=')[0]) || f.val === null || !inItsUnit(f.tag, f.unit) || (counted.size && !counted.has(f.part.split('=')[1]))) continue;
    if (!out.has(f.part)) out.set(f.part, {});
    const unit = PER_SHARE.test(f.tag) ? 'USD/shares' : 'shares';
    (((out.get(f.part)[f.tag] ||= { units: {} }).units[unit]) ||= []).push({ start: 'year', end: f.end, val: f.val, accn: filing.accn, form: filing.form, filed: filing.filed });
  }
  return [...out.values()];
}

/** One cell of the output from the first and the newest report that give it. `layout` names the report whose printed rows were used where that report's own are not published yet. */
const cellOf = (first, last) => ({ v: last.v, filed: last.filed, v1: first.v, filed1: first.filed, tag: last.tag, ...(first.tag !== last.tag && { tag1: first.tag }), ...(last.layout && { layout: last.layout }), ...(first.layout && { layout1: first.layout }) });
const EMPTY = { v: null, filed: null, v1: null, filed1: null, tag: null };

/**
 * Free cash flow from the two parts of one report: the newest report that gives both must give the very figures shown beside it, and the first value is that of the first report with both.
 * `kept`: by field, the reports whose figure the selection let stand.
 */
function freeCashFlowOf(versions, kept, f, gap, why) {
  const [cash, spent] = ['operatingCashFlow', 'capex'], lacking = [cash, spent].find((k) => f[k].v === null);
  if (lacking) { gap('freeCashFlow', lacking + ':' + why(lacking)); return { ...EMPTY }; }
  const both = versions.filter((x) => [cash, spent].every((k) => kept[k].has(x.filing.accn))).map(({ filing, cells: { [cash]: o, [spent]: x } }) => ({ v: o.v - x.v, o: o.v, x: x.v, tag: o.tag + '-' + x.tag, filed: filing.filed, layout: x.layout || o.layout }));
  const last = both.filter((c) => c.o === f[cash].v && c.x === f[spent].v).pop();
  if (!last) { gap('freeCashFlow', 'parts-from-different-reports'); return { ...EMPTY }; }
  return cellOf(both[0], last);
}

const DEBT_PARTS = ['longTermDebt', 'currentDebt', 'shortTermBorrowings'];
/** Whether a total of the debt is less than one of its parts, or than the long-term part together with what is due within a year. DebtCurrent holds the short-term borrowings, so of these two the larger one counts. */
const lessThanAPart = (total, [long, current, short]) => [long, current, short].some((v) => v > total) || (long || 0) + Math.max(current || 0, short || 0) > total * 1.0005;

/** A total of the debt that does not fit the parts shown beside it is no figure, whether they come from one report or from several; and "no debt" is not said beside a part or beside interest. */
function fitDebt(f, end, gaps) {
  const parts = (key) => DEBT_PARTS.map((k) => f[k][key]), total = f.totalDebt;
  if (total.v !== null && lessThanAPart(total.v, parts('v'))) { f.totalDebt = { ...EMPTY }; gaps.push({ field: 'totalDebt', end, reason: LESS_THAN_A_PART }); }
  else if (total.v !== null && total.v1 !== null && lessThanAPart(total.v1, parts('v1'))) { delete total.tag1; delete total.layout1; Object.assign(total, { v1: null, filed1: null }); gaps.push({ field: 'totalDebt.v1', end, reason: LESS_THAN_A_PART }); }
  const none = gaps.find((g) => g.field === 'totalDebt' && g.end === end && g.reason.split(':')[0] === NO_DEBT_ROW);
  if (none) none.reason = againstNoDebt(parts('v'), [f.interestExpense.v, f.interestExpenseNet.v]) || none.reason;
}

/** Basic and diluted counts of a year stand to each other as in a report that gives both. Where they do not after the splits, one of them was brought to another basis, and which does not show. */
function dropMixedBasis(out, reads, gaps) {
  for (const [i, y] of out.entries()) {
    const [d, b] = [y.f.dilutedShares, y.f.basicShares], held = reads[i].map((x) => x.cells).filter((c) => c.dilutedShares.v && c.basicShares.v).map((c) => c.dilutedShares.v / c.basicShares.v);
    if (!d.adj || !b.adj || !held.length || held.some((k) => d.adj / b.adj / k < SAME_BASIS && d.adj / b.adj / k > 1 / SAME_BASIS)) continue;
    for (const field of SHARE_FIELDS) { y.f[field].adj = null; gaps.push({ field: field + '.adj', end: y.end, reason: 'basis-of-the-shares-not-shown' }); }
  }
}

/** Incomes that prove one another. */
const INCOMES = ['pretaxIncome', 'incomeTax', 'netIncome', 'netIncomeAll'];

/** An amount above all assets and all sales of its year that is a thousand or a million times that of a year beside it, or a hundred times what another report gives for the year, is in another unit (NNN REIT 2021: 14,296 million of stock compensation). */
function dropOddAmounts(out, gaps) {
  for (const field of ['shareBasedCompensation', 'incomeTax', 'pretaxIncome', 'depreciation', 'interestExpense', 'interestExpenseNet', 'amortizationOfIntangibles', 'dividendsPaid', 'sharesRepurchased', 'acquisitions', 'capex', 'operatingIncome', 'netIncome', 'netIncomeAll', 'operatingCashFlow']) {
    const was = out.map((y) => Math.abs(y.f[field].v ?? 0));
    for (const [i, y] of out.entries()) {
      const c = y.f[field], v = was[i], size = Math.max(y.f.assets.v ?? Infinity, y.f.revenue.v ?? 0);
      if (!v || v <= size || (INCOMES.includes(field) && y.f.pretaxIncome.v && y.f.incomeTax.v !== null && [y.f.netIncomeAll.v, y.f.netIncome.v].some((n) => n && close(y.f.pretaxIncome.v - y.f.incomeTax.v, n, 0.003))) || !([was[i - 1], was[i + 1]].some((n) => n && aScaleApart(v, n)) || (c.v1 && v / Math.abs(c.v1) >= 100))) continue;
      for (const k of [field, ...(['capex', 'operatingCashFlow'].includes(field) && y.f.freeCashFlow.v !== null ? ['freeCashFlow'] : [])]) { y.f[k] = { ...EMPTY }; gaps.push({ field: k, end: y.end, reason: 'amount-in-another-unit' }); }
    }
  }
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

const NO_COUNT = /^(not-reported|only-by-class-of-shares|only-in-notes|printed-row-without-a-figure)(:|$)/;

/**
 * The derived count of one year from every report that shows it, in the shape of the other fields; { reason } where nothing can be derived or two reports contradict each other.
 * `shared`: some report of the filer gives an amount for participating securities, so a report that does not may only be silent about it (W.W. Grainger, Cintas).
 */
function derivedOf(versions, missing, splits, shared) {
  if (!NO_COUNT.test(missing)) return no('printed-count-in-doubt');
  const printing = versions.filter((x) => x.lag <= PRINTED_LAG.flow), cells = printing.filter((x) => !x.cells[DERIVED].reason).map((x) => ({ ...x.cells[DERIVED], filed: x.filing.filed }));
  if (!cells.length) return no(printing.map((x) => x.cells[DERIVED].reason).pop() || 'not-reported');
  // What one report shows about the year holds for every report of it; a later one only tags less.
  const told = versions.map((x) => x.cells[DERIVED].reason).find((x) => OF_THE_YEAR.has(x));
  if (shared || told) return no(told || SOMETHING_BETWEEN);
  const first = cells[0], last = cells[cells.length - 1], adj = adjustForSplits(last.v, last.filed, splits), today = cells.map((x) => ({ ...x, k: adjustForSplits(1, x.filed, splits) })).filter((x) => x.k !== null);
  // Two reports of one year, each brought to today's shares, give ranges that meet; if not, a split was missed or one of the figures is another one.
  if (today.some((x) => today.some((y) => x.roundLow * x.k > y.roundHigh * y.k * 1.005))) return no('derived-counts-of-two-reports-disagree');
  return { v: last.v, roundLow: last.roundLow, roundHigh: last.roundHigh, netIncome: last.netIncome, eps: last.eps, filed: last.filed, v1: first.v, roundLow1: first.roundLow, roundHigh1: first.roundHigh, netIncome1: first.netIncome, eps1: first.eps, filed1: first.filed, tag: last.tag, adj };
}

/** The newest number of shares outstanding any report gives, on its cover or its balance sheet. */
function newestOutstanding(companyfacts) {
  const rows = [['dei', 'EntityCommonStockSharesOutstanding'], ['us-gaap', 'CommonStockSharesOutstanding']].flatMap(([space, tag]) => companyfacts.facts?.[space]?.[tag]?.units?.shares || []).filter((f) => f.val > 0 && f.end && f.filed);
  return rows.reduce((a, b) => (!a || b.end > a.end || (b.end === a.end && b.filed > a.filed) ? b : a), null)?.val ?? null;
}

const UNIT_TOTALS = ['Assets', 'StockholdersEquity', 'CashAndCashEquivalentsAtCarryingValue', 'NetIncomeLoss', 'ProfitLoss', 'IncomeTaxExpenseBenefit', 'NetCashProvidedByUsedInOperatingActivities', 'Revenues', 'SalesRevenueNet'];

/**
 * The reports whose amounts are tagged in thousands or millions as if they were dollars (New Concept Energy's reports of 2011 to 2014: net income 168 where the next annual report gives 168,000 for the same year).
 * Read are the totals of the statements: a slip of single tags leaves them alone (Avnet's report of May 2018). The table of quarters in an annual report is left out: Ameresco's of 2012 is in thousands, its statements are not. Two reports are in the same unit where most of the totals they share, of at least two kinds, agree
 * to the dollar, and in different ones where most stand exactly a thousand or a million times apart.
 * How many reports share a unit proves nothing, the slip can be repeated. Dollars is the one unit in which a report's profit over its earnings per share has the size of the shares on its cover, which are not amounts
 * and do not share the slip. Where no unit has that proof, or two have, nothing is read from any of these reports.
 * @returns {Set<string>} Accession numbers.
 */
function reportsInAnotherUnit(companyfacts) {
  const pairs = new Map(), step = (a, b) => (a === b ? 0 : [3, 6].flatMap((n) => [n, -n]).find((n) => { const [s, l] = n > 0 ? [a, b] : [b, a], k = 10 ** Math.abs(n); return s / l > 0 && Math.abs(Math.abs(l) - Math.abs(s) * k) <= k / 2; }) ?? null);
  for (const tag of UNIT_TOTALS) {
    const by = new Map(), node = companyfacts.facts?.['us-gaap']?.[tag] || {};
    for (const f of node.units?.USD || []) if (f.val && f.accn && PERIODIC.test(f.form || '') && (!f.start || !TEN_K.test(f.form) || isYear(f))) { const key = (f.start || '') + f.end; if (!by.has(key)) by.set(key, new Map()); by.get(key).set(f.accn, f.val); }
    for (const list of by.values()) {
      const given = [...list].sort((a, b) => (a[0] < b[0] ? -1 : 1));
      for (let i = 0; i < given.length; i++) for (let j = i + 1; j < given.length; j++) {
        const key = given[i][0] + ' ' + given[j][0];
        if (!pairs.has(key)) pairs.set(key, new Map());
        const n = step(given[i][1], given[j][1]), count = pairs.get(key);
        if (!count.has(n)) count.set(n, { k: 0, tags: new Set() });
        count.get(n).k++; count.get(n).tags.add(tag);
      }
    }
  }
  const beside = new Map();
  let differ = false;
  for (const [key, count] of pairs) {
    const all = [...count.values()].reduce((a, x) => a + x.k, 0), most = [...count].find(([n, x]) => n !== null && x.tags.size > 1 && x.k > all / 2);
    if (!most) continue;
    if (most[0]) differ = true;
    const [a, b] = key.split(' ');
    for (const [x, y, n] of [[a, b, most[0]], [b, a, -most[0]]]) { if (!beside.has(x)) beside.set(x, []); beside.get(x).push([y, n]); }
  }
  const list = (space, tags, unit) => tags.flatMap((t) => companyfacts.facts?.[space]?.[t]?.units?.[unit] || []), incomes = list('us-gaap', ['NetIncomeLossAvailableToCommonStockholdersBasic', 'NetIncomeLoss', 'ProfitLoss'], 'USD'), per = list('us-gaap', [...T.epsDiluted, ...T.epsBasic], 'USD/shares'), covers = list('dei', ['EntityCommonStockSharesOutstanding'], 'shares');
  const inDollars = (accn) => {
    const of = (l) => l.filter((f) => f.accn === accn && f.val), shares = of(covers).map((f) => f.val), sizes = of(per).flatMap((e) => of(incomes).filter((i) => i.start === e.start && i.end === e.end && Math.abs(e.val) >= 0.05).flatMap((i) => shares.map((n) => Math.abs(i.val / e.val) / n)));
    const fits = sizes.map((k) => k > 0.03 && k < 30);
    return !fits.length || new Set(fits).size > 1 ? null : fits[0];
  };
  const odd = new Set(), level = new Map();
  if (differ) for (const root of beside.keys()) {
    if (level.has(root)) continue;
    const tied = [root];
    level.set(root, 0);
    for (const a of tied) for (const [b, n] of beside.get(a)) if (!level.has(b)) { level.set(b, level.get(a) + n); tied.push(b); }
    const levels = [...new Set(tied.map((a) => level.get(a)))];
    if (levels.length < 2) continue;
    const proven = levels.filter((n) => { const says = tied.filter((a) => level.get(a) === n).map(inDollars); return says.includes(true) && !says.includes(false); });
    for (const a of tied) if (proven.length !== 1 || level.get(a) !== proven[0]) odd.add(a);
  }
  return odd;
}

/** The balance day of an annual report the statement sets hold and company facts do not, if it is newer than the newest year shown (Clorox 0000021076-26-000034): the series would else look complete. */
function newerReport(filings, figures, newest, joint) {
  const known = new Set(filings.map((f) => f.accn)), days_ = Object.entries(figures || {}).filter(([accn]) => !known.has(accn)).map(([, list]) => {
    const count = new Map();
    for (const f of list) if (f.end) count.set(f.end, (count.get(f.end) || 0) + 1);
    const most = Math.max(...count.values());
    return [...count].filter(([, n]) => n >= most * 0.25).map(([end]) => end).sort().pop();
  });
  for (const j of joint) if (!known.has(j.accn)) days_.push(j.end);
  return days_.filter((end) => end && days(newest, end) > 300).sort().pop() || null;
}

/** Whether two amounts are the same, one of them rounded to fewer digits. */
const sameButRounded = (a, b) => a === b || [[a, b], [b, a]].some(([x, y]) => x !== 0 && Math.abs(x - y) <= halfUnit(x));

/** Whether any report shows outside owners in a year: a profit that is theirs, or equity they hold at its end. */
const showsOutsideOwners = (filings, year) => filings.some((f) => [...f.facts, ...f.odd].some(([t, list]) => list.some((x) => x.val && near(x.end, year.end) && (T.minority.includes(t) ? isYear(x) : (t === 'MinorityInterest' || REDEEMABLE_EQUITY.test(t)) && !x.start))));

/** The company facts without what some reports give. */
function withoutReports(companyfacts, accns) {
  if (!accns.size) return companyfacts;
  const map = (o, fn) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, fn(v)]));
  return { ...companyfacts, facts: map(companyfacts.facts, (space) => map(space, (node) => ({ ...node, units: map(node.units, (list) => list.filter((f) => !accns.has(f.accn))) }))) };
}

/** The shares outstanding a report gives on its cover, or, where it has none there, on its balance sheet, by the day it was filed. */
function coverCounts(companyfacts) {
  const of = (space, tag) => { const by = new Map(); for (const f of companyfacts.facts?.[space]?.[tag]?.units?.shares || []) if (f.val > 0 && f.filed) { if (!by.has(f.filed)) by.set(f.filed, []); by.get(f.filed).push(f.val); } return by; };
  return new Map([...of('us-gaap', 'CommonStockSharesOutstanding'), ...of('dei', 'EntityCommonStockSharesOutstanding')]);
}

/** Whether two counts are a thousand or a million times apart, with room for shares issued in between. */
const aScaleApart = (a, b) => SCALES.some((k) => a / b / k > 0.5 && a / b / k < 2), near2 = (a, b) => a / b > 0.5 && a / b < 2;
/** The same or more, against the cover of the same report: an average hundreds of times smaller than the shares outstanding weeks later is in another unit unless the report itself bears it out. */
const farApart = (a, b) => Math.max(a / b, b / a) >= Math.min(...SCALES.filter((k) => k > 1)) / 2;

/**
 * Whether the report a count is from proves its unit. The profit over the earnings per share gives the count's size; the shares outstanding on its balance sheet, have that size too; where it gives none there, the cover must not speak against the count;
 * and the amounts are in dollars: all of them full thousands, as a report printed in thousands gives them. In a report printed to the dollar the proof counts only where the cover is not itself about a thousand or a
 * million times the count, as it would be if count and amounts were both in thousands.
 */
function provesCount(filing, end, n, cover) {
  const at = (tags, year) => tags.flatMap((t) => filing.facts.get(t) || []).filter((x) => near(x.end, end) && (year ? isYear(x) : !x.start) && x.val).map((x) => x.val);
  const incomes = at(['NetIncomeLossAvailableToCommonStockholdersBasic', 'NetIncomeLoss', 'ProfitLoss'], true), per = at([...T.epsDiluted, ...T.epsBasic], true);
  const outstanding = at(['CommonStockSharesOutstanding', 'CommonStockSharesIssued'], false);
  if (!per.some((e) => incomes.some((i) => i / e / n > 0.6 && i / e / n < 1.6)) || outstanding.some((k) => farApart(n, k))) return false;
  const amounts = at(['Assets', 'Liabilities', 'StockholdersEquity', 'NetCashProvidedByUsedInOperatingActivities', 'NetIncomeLoss', 'ProfitLoss'], true).concat(at(['Assets', 'StockholdersEquity', 'CashAndCashEquivalentsAtCarryingValue'], false));
  if (!outstanding.length && cover.some((k) => farApart(n, k))) return false;
  return amounts.length > 1 && amounts.every((v) => v % 1000 === 0) ? true : outstanding.length > 0 && !cover.some((k) => aScaleApart(k, n));
}

/**
 * Empties the counts that are given in another unit than the shares themselves. The report a count is from says so on its cover; a count without such a witness is measured by the nearest one that has it,
 * over any number of years. Where no count of the filer has a witness, one between two that agree gives way to them; if counts a thousand times apart are left, nothing shows which are right, and none stands.
 * After reverse splits and new shares a true count can lie as far from its cover (Tron 2025: 9,296 against 1,616,081, after splits of 1:80, 1:10 and 1:10). `borneOut` are the counts their own report proves.
 * No count is ever converted.
 */
function dropOddUnits(out, field, covers, gaps, borneOut = () => false) {
  const why = 'count-in-another-unit', cells = out.map((y, i) => ({ i, end: y.end, c: y.f[field] })).filter((x) => x.c.v !== null);
  const witness = (n, filed) => { const list = covers.get(filed) || [], apart = list.filter((k) => farApart(n, k)).length; return !list.length || (apart && apart < list.length) ? null : apart ? 'odd' : 'plain'; };
  for (const x of cells) x.says = borneOut(x.i, x.c.filed, x.c.v) ? 'plain' : witness(x.c.v, x.c.filed);
  // The slip can be on the cover itself (ResMed 0000943819-21-000017: 145,681; Packaging Corp 2026: 89,213,394,000). Where the nearest counts of two other reports, each borne out by its own cover, have the size of this one, it is.
  const plain = cells.filter((x) => x.says === 'plain'), others = (x) => plain.toSorted((a, b) => Math.abs(a.i - x.i) - Math.abs(b.i - x.i)).filter((y, n, list) => list.findIndex((z) => z.c.filed === y.c.filed) === n).slice(0, 2);
  const slips = new Set(cells.filter((x) => x.says === 'odd' && others(x).length === 2 && others(x).every((y) => near2(x.c.adj ?? x.c.v, y.c.adj ?? y.c.v))).map((x) => x.c.filed));
  for (const x of cells) if (slips.has(x.c.filed)) x.says = null;
  const nearest = (x) => cells.filter((y) => y.says === 'plain').sort((a, b) => Math.abs(a.i - x.i) - Math.abs(b.i - x.i))[0], size = (x) => x.c.adj ?? x.c.v;
  const anyPlain = cells.some((x) => x.says === 'plain'), between = (x, n) => n && n < cells.length - 1 && [cells[n - 1], cells[n + 1]].every((y) => aScaleApart(size(y), size(x))) && !aScaleApart(size(cells[n - 1]), size(cells[n + 1]));
  if (!anyPlain) for (const x of cells.filter(between)) x.says = 'odd';
  const left = cells.filter((x) => x.says !== 'odd'), apart = !anyPlain && left.some((x, n) => n && aScaleApart(size(x), size(left[n - 1])));
  for (const x of cells) {
    const odd = x.says === 'odd' || (x.says === null && (anyPlain ? aScaleApart(size(x), size(nearest(x))) : apart));
    if (odd) {
      out[x.i].f[field] = { ...EMPTY, adj: null };
      for (let g = gaps.length - 1; g >= 0; g--) if (gaps[g].end === x.end && gaps[g].field === field + '.adj') gaps.splice(g, 1);
      gaps.push({ field, end: x.end, reason: why });
    } else if (x.c.v1 !== null && x.c.v1 !== x.c.v && ((!slips.has(x.c.filed1) && !borneOut(x.i, x.c.filed1, x.c.v1) && witness(x.c.v1, x.c.filed1) === 'odd') || aScaleApart(x.c.v1, x.c.v))) {
      Object.assign(x.c, { v1: null, filed1: null }); delete x.c.tag1; delete x.c.layout1;
      gaps.push({ field: field + '.v1', end: x.end, reason: why });
    }
  }
}

/**
 * Today's basis (`adj`) goes back only as far as the reports lead: from one count to the next older one, also over missing years, either a report gives both years in that proportion, or the step is less than
 * the smallest usual split. A larger step no report shows may hide a split that was not found; the counts before it stay, their basis does not.
 */
function keepShownBasis(out, field, reads, gaps) {
  let newer = null, broken = false;
  for (const [i, y] of out.entries()) {
    const c = y.f[field];
    if (!c.adj) continue;
    if (newer && !broken) {
      const step = newer.adj / c.adj, same = (k) => k < SAME_BASIS && k > 1 / SAME_BASIS;
      const shown = reads[newer.i].some((a) => a.cells[field].v > 0 && reads[i].some((b) => b.filing === a.filing && b.cells[field].v > 0 && same(step / (a.cells[field].v / b.cells[field].v))));
      broken = !shown && !same(step);
    }
    newer = { i, adj: c.adj };
    if (broken) { c.adj = null; gaps.push({ field: field + '.adj', end: y.end, reason: 'basis-of-the-shares-not-shown' }); }
  }
}

/**
 * Writes the derived counts and their gaps. A derived count shows no split of its own, so today's basis (`adj`) is given only where the counts lead there without a step a missed split could hide in:
 * the newest one from the shares outstanding, each older one from the next newer count, at most three years on.
 */
function placeDerived(out, gaps, derived, outstanding, splits) {
  let next = outstanding && { n: outstanding, i: 0 }, broken = false;
  for (const [i, y] of out.entries()) {
    const c = derived.get(y.end), n = c ? c.adj : y.f.dilutedShares.adj;
    if (!c && n) broken = false;
    if (c && !c.reason && n) {
      if (!next || i - next.i > 3 || n / next.n > SAME_BASIS || n / next.n < 1 / SAME_BASIS) broken = true;
      if (broken) c.adj = null;
    }
    if (n) next = { n, i };
    if (!c) continue;
    const reason = c.reason;
    y.f[DERIVED] = reason ? { v: null, roundLow: null, roundHigh: null, netIncome: null, eps: null, filed: null, v1: null, roundLow1: null, roundHigh1: null, netIncome1: null, eps1: null, filed1: null, tag: null, adj: null } : c;
    if (reason) gaps.push({ field: DERIVED, end: y.end, reason });
    else if (c.adj === null) gaps.push({ field: DERIVED + '.adj', end: y.end, reason: n ? 'basis-of-the-shares-not-shown' : whyNoBasis(c.filed, splits) });
  }
}

/**
 * The annual history of one filer.
 * @param {object} companyfacts SEC company facts of the CIK (or of two registrants of one firm, see joinFacts).
 * @param {{rows?: Object<string, Array<{statement: string, line: number, tag: string, own: boolean, label: string}>>, figures?: (Object<string, Array<{tag: string, end: string, flow: boolean, unit: string, part: string, val: (number|null)}>>|null), tickers?: string[], sic?: (string|null), predecessors?: object[], cikOf?: Object<string, string>, quarter?: ({end: string, filed: string, form: string}|null), joint?: Array<{accn: string, end: string}>}} [context]
 *   rows: the printed statement rows by accession number; a filing without any borrows those of the same firm's nearest filing. figures: by accession number, what the statement sets know beside company facts (values of the filer's own tags, values by part, empty cells); null when they were not read. cikOf: accession -> CIK of a predecessor, marks the years it filed. quarter: the newest quarterly report the statement sets know. joint: annual reports filed under another registrant's number for this one too.
 * @returns {object|null} One row of the output file; null when no 10-K holds a full year.
 */
function annualHistory(companyfacts, { rows = {}, figures = null, tickers = [], sic = null, predecessors = [], cikOf = {}, quarter = null, joint = [] } = {}) {
  const { filings, otherCurrency } = filingsOf(companyfacts, new Set(Object.values(rows).flatMap((list) => list.map((x) => x.tag))));
  const { years, shorts } = yearsOf(filings);
  if (!years.length) return null;
  const read = filings.filter((f) => rows[f.accn]?.length);
  const narrow = new Map(read.map((f) => [f.accn, rows[f.accn].filter((x) => !isOwnerRow(x.statement, x.tag, x.own, x.label) || isRowOfResults(x.statement, x.tag, x.own, x.label))])), sheets = (accn) => ({ sheet: narrow.get(accn), all: rows[accn] });
  /** The printed rows of a report; one without its own borrows those of the report filed nearest to it. */
  const sheetOf = (filing) => {
    if (rows[filing.accn]?.length || !read.length) return rows[filing.accn]?.length ? sheets(filing.accn) : {};
    const from = read.reduce((a, b) => (Math.abs(days(b.filed, filing.filed)) < Math.abs(days(a.filed, filing.filed)) ? b : a)).accn;
    return { ...sheets(from), borrowed: true, from };
  };
  if (noRunningGoodwill(filings, rows)) for (const f of filings) f.brokenGoodwill = true;
  const gaps = [], out = [];
  /** What the other reports give for a row and a year: amounts, and noughts for the empty cells SEC's sets hold. */
  const othersOf = (year) => (tag, instant, accn) => filings.filter((f) => f.accn !== accn).flatMap((f) => [
    ...(f.facts.get(tag) || []).filter((x) => near(x.end, year.end) && (instant ? !x.start : isYear(x))).map((x) => x.val),
    ...((figures || {})[f.accn] || []).filter((x) => x.tag === tag && x.flow === !instant && !x.part && nearMonthEnd(x.end, year.end)).map((x) => x.val || 0)]);
  /** What holds for every report of the filer. */
  const filer = {};
  const readers = years.map((year) => filings.map((filing) => ({ filing, lag: Math.round(days(year.end, filing.end) / 365.25) })).filter((x) => x.lag >= 0 && days(year.end, x.filing.filed) > 0)
      .map((x) => ({ ...x, r: reader(x.filing, year, sheetOf(x.filing), figures && (figures[x.filing.accn] || []), othersOf(year), filer) })));
  // A tag for the profit of outside owners that no income statement prints means the same in every report of the filer.
  const said = new Set(readers.flat().map((x) => wholeOrPart(x.r)).filter((x) => x && !x.printed).map((x) => x.says));
  filer.wholeIsParents = said.has('all') && !said.has('less');
  const reads = readers.map((list) => list.map(({ r, ...x }) => ({ ...x, cells: readFiling(r) })));
  // Nothing is read from a report in another unit; the other reports still give its years where they repeat them.
  const oddReports = reportsInAnotherUnit(companyfacts);
  for (const x of reads.flat()) if (oddReports.has(x.filing.accn)) for (const k of Object.keys(x.cells)) x.cells[k] = no('report-in-another-unit');
  signFromOtherYears(reads);
  dropOtherColumns(reads, readers);
  dropOtherBusiness(reads, readers);
  settleSigns(reads, readers);
  const counted = new Set(reads.flat().flatMap((x) => ['dilutedShares', 'basicShares'].flatMap((k) => (x.cells[k].tag || '').match(/\[(.+)\]$/)?.[1].split('+') || [])));
  const splits = findSplits(companyfacts, countsByClass(filings, figures || {}, counted));
  const derived = new Map(), shared = filings.some((x) => [...x.facts].some(([t, list]) => /Participating/.test(t) && !NOT_BETWEEN.test(t) && list.some((v) => isYear(v) && v.val !== 0)));
  for (const [index, year] of years.entries()) {
    const versions = reads[index], f = {}, kept = {};
    for (const field of FIELDS) {
      const printing = versions.filter((x) => x.lag <= PRINTED_LAG[INSTANTS.has(field) ? 'instant' : 'flow']);
      const given = (list) => list.filter((x) => !x.cells[field].reason).map((x) => ({ ...x.cells[field], filed: x.filing.filed, accn: x.filing.accn, amended: x.lag === 0 && x.filing.form.endsWith('/A') }));
      if (field === 'freeCashFlow') { f[field] = freeCashFlowOf(versions, kept, f, (key, why) => gaps.push({ field: key, end: year.end, reason: why }), (key) => gaps.find((g) => g.field === key && g.end === year.end)?.reason); continue; }
      let cells = given(printing), reason = null;
      // A balance day two years back stands in a report only as an opening figure (cash, equity). It counts when no balance sheet of a report gives the day.
      if (!cells.length && !DEBT_FIELDS.has(field) && field !== 'equity') {
        cells = given(versions);
        // Opening figures that differ are not of one thing, and no balance sheet says which is the firm's (Berkshire Hills 2009: 32,608 in one report, 13,858 of the parent company alone in the next).
        // One rounded further than the other is the same figure (Nike 2008: 2,133.9 and 2,134 million).
        if (INSTANTS.has(field) && cells.some((x) => cells.some((y) => !sameButRounded(x.v, y.v)))) { cells = []; reason = 'opening-figures-differ'; }
      }
      // A cell without an amount says nothing against an amount in another report. A nought a report gives as a figure is one of the filed values, the first or the newest like any other;
      // where it stands under another tag than the amount, the two may be different things and none is taken. A nought in one later report alone may also be a slip of its tagging (Kite Realty
      // 0001286043-19-000021 prints 174,564 for 2016 and tags 0): it is taken only from a corrected report of that year. Two later reports can repeat the slip (Newmark 2023: 124.8 million of stock compensation, then nought twice).
      if (cells.some((x) => x.v !== 0)) {
        cells = cells.filter((x) => !(x.dash && x.v === 0));
        const tagsOf = (nought) => new Set(cells.filter((x) => (x.v === 0) === nought).map((x) => x.tag)), amounts = tagsOf(false);
        const late = cells.slice(cells.findLastIndex((x) => x.v !== 0) + 1);
        if ([...tagsOf(true)].some((t) => !amounts.has(t)) || (late.length && !late.some((x) => x.amended))) { cells = []; reason = 'nought-against-an-amount-in-another-report'; }
      }
      // An empty cell gives way to an amount in any other report; for debt the older reports are no source, so nothing is claimed.
      else if (cells.some((x) => x.dash)) {
        const amounts = given(versions).filter((x) => x.v !== 0);
        if (amounts.length) { cells = DEBT_FIELDS.has(field) ? [] : amounts; reason = 'empty-cell-against-an-amount-in-another-report'; }
      }
      // An older report calls net income what a newer one gives as the whole with the part of outside owners, and the newer one does not show what the parent has of it (IFF 2018: 339,781, of it 337,302 for the
      // common shares): which of the two the older figure is stays open. A year in which no report shows outside owners knows no such difference (Gentex 2022: they came in 2025).
      if (field === 'netIncome' && cells.length && showsOutsideOwners(filings, year)) {
        const last = cells[cells.length - 1], all = (x) => x.cells.netIncomeAll.v === last.v && x.cells.netIncome.reason === 'only-with-the-share-of-minorities';
        if (printing.some((x) => x.filing.filed > last.filed && all(x))) { cells = []; reason = 'only-with-the-share-of-minorities'; }
      }
      // No revenue beside a report that prints rows of revenue: a statement of the parent company alone (Triton's 10-K/A).
      if (field === 'revenue' && cells.length && cells.every((x) => x.v === 0)) {
        const rowsOfRevenue = printing.map((x) => x.cells.revenue.reason).find((x) => x === 'may-be-one-part-of-the-revenue' || x === 'no-total-of-the-revenue-on-the-statement');
        if (rowsOfRevenue) { cells = []; reason = rowsOfRevenue; }
      }
      if (cells.length) { const same = sameScale(cells); if (same) cells = same; else { cells = []; reason = 'filings-in-different-units'; } }
      if (!cells.length) {
        const newest = printing[printing.length - 1] || versions[versions.length - 1], whys = printing.map((x) => x.cells[field].reason).filter((x) => x && x !== 'not-reported'), own = whys.filter((x) => !x.endsWith(NEAREST));
        // "None" is said only where every report that prints the year says so.
        const why = !printing.length ? 'day-on-no-balance-sheet' : (SAY_NONE.has(own[0]) && own.find((x) => !SAY_NONE.has(x))) || own[0] || whys[0];
        gaps.push({ field, end: year.end, reason: reason || (otherCurrency && newest?.cells.assets.reason ? 'not-in-us-dollars' : why || newest?.cells[field].reason || 'not-reported') });
        f[field] = { v: null, filed: null, v1: null, filed1: null, tag: null, ...(SHARE_FIELDS.has(field) && { adj: null }) };
        continue;
      }
      // "No debt" in one report does not stand against a borrowing any report gives for that day (PG&E 2019: 22,176 million in the first report, 0 in the next).
      if (field === 'totalDebt' && printing.some((x) => DEBT_PARTS.some((k) => x.cells[k].v > 0))) {
        cells = cells.filter((x) => x.v !== 0);
        if (!cells.length) { f[field] = { ...EMPTY }; gaps.push({ field, end: year.end, reason: LESS_THAN_A_PART }); continue; }
      }
      kept[field] = new Set(cells.map((x) => x.accn));
      const first = cells[0], last = cells[cells.length - 1];
      f[field] = cellOf(first, last);
      if (SHARE_FIELDS.has(field)) {
        f[field].adj = adjustForSplits(last.v, last.filed, splits);
        if (f[field].adj === null) gaps.push({ field: field + '.adj', end: year.end, reason: whyNoBasis(last.filed, splits) });
      }
    }
    fitDebt(f, year.end, gaps);
    if (f.interestExpenseNet.v > 0 && f.interestExpense.v !== null && f.interestExpense.v < f.interestExpenseNet.v * 0.995) {
      f.interestExpense = { v: null, filed: null, v1: null, filed1: null, tag: null };
      gaps.push({ field: 'interestExpense', end: year.end, reason: 'only-parts-of-the-interest' });
    }
    if (f.dilutedShares.v === null) derived.set(year.end, derivedOf(versions, gaps.find((g) => g.field === 'dilutedShares' && g.end === year.end).reason, splits, shared));
    const owner = versions.find((x) => x.lag === 0) || versions[0], from = cikOf[owner?.filing.accn];
    out.push({ end: year.end, start: year.start, ...(from && { cik: from }), f });
  }
  const covers = coverCounts(companyfacts);
  for (const field of SHARE_FIELDS) {
    dropOddUnits(out, field, covers, gaps, (i, filed, n) => reads[i].some((x) => x.filing.filed === filed && x.cells[field].v === n && provesCount(x.filing, out[i].end, n, covers.get(filed) || [])));
    keepShownBasis(out, field, reads, gaps);
  }
  dropMixedBasis(out, reads, gaps);
  dropOddAmounts(out, gaps);
  placeDerived(out, gaps, derived, newestOutstanding(companyfacts), splits);
  for (let i = 1; i < years.length; i++) {
    const between = days(years[i].end, years[i - 1].end);
    if (between > YEAR_MAX + NEAR_DAYS) gaps.push({ field: '*', end: years[i].end, reason: (shorts.some((s) => s.end > years[i].end && s.end < years[i - 1].end) ? 'short-period-after-this-year' : 'no-annual-report-after-this-year') });
  }
  const unread = newerReport(filings, figures, years[0].end, joint);
  if (unread) gaps.push({ field: '*', end: years[0].end, reason: 'newer-annual-report-not-in-company-facts:' + unread });
  return { cik: String(companyfacts.cik ?? '').padStart(10, '0'), tickers, name: companyfacts.entityName || null, sic, years: out, splits, shortPeriods: shorts, interim: interimOf(withoutReports(companyfacts, oddReports), out[0], gaps, [years[0].end, ...shorts.map((s) => s.end)].sort().pop(), quarter), ...(predecessors.length && { predecessors }), gaps, shareFrozenYears: frozenYears(out) };
}

/**
 * What identifies the figures of a filer when its registrant changes: total assets by balance day, and full-year figures by year end.
 * @param {object} companyfacts SEC company facts of one CIK.
 * @returns {{cik: string, firstReport: (string|null), firstYear: (string|null), first: Object<string, string>, assets: string[], flows: string[], accns: string[]}} Keys "end|value"; `first`: the day a key was first filed; accns of the periodic reports that give total assets.
 */
function fingerprint(companyfacts) {
  const gaap = companyfacts?.facts?.['us-gaap'] || {}, rows = (t) => (gaap[t]?.units?.USD || []).filter((f) => PERIODIC.test(f.form || '') && f.val);
  const first = {}, key = (k, f) => { if (!(first[k] <= f.filed)) first[k] = f.filed; return k; };
  const assets = rows('Assets'), flows = ['NetIncomeLoss', 'ProfitLoss', 'IncomeTaxExpenseBenefit', 'NetCashProvidedByUsedInOperatingActivities'].flatMap((t) => rows(t).filter(isYear).map((f) => key(t + '|' + f.end + '|' + f.val, f)));
  const reports = [...assets, ...rows('NetIncomeLoss')];
  const annual = filingsOf(companyfacts).filings;
  return { cik: String(companyfacts?.cik ?? '').padStart(10, '0'), firstReport: reports.map((f) => f.filed).sort()[0] || null, firstYear: annual.map((f) => f.end).sort()[0] || null, first, assets: [...new Set(assets.filter((f) => Math.abs(f.val) >= 1e6).map((f) => key(f.end + '|' + f.val, f)))], flows: [...new Set(flows)], accns: [...new Set(assets.map((f) => f.accn))] };
}

/**
 * Whether one registrant continues another: the newer one presents the older one's figures as its own.
 * Either a report of the newer one, which has no annual report yet, carries an accession number issued to the older one and repeats its total assets; or its reports repeat total assets and two full-year
 * figures to the dollar and the two series meet: of the last year the older one reported before the newer one's first report, the newer one gives at least two different amounts to the dollar. Figures of
 * later years alone prove nothing: after a merger both registrants of a group print the same ones, while the newer one's earlier years belong to another business (Swift before Knight-Swift).
 * @param {object} now Fingerprint of the newer registrant. @param {object} old Fingerprint of the older one.
 * @returns {string|null} The evidence in words, null without proof.
 */
function continues(now, old) {
  if (!now.firstReport || !old.firstYear || old.firstReport >= now.firstReport || (now.firstYear && old.firstYear >= now.firstYear)) return null;
  const assets = now.assets.filter((k) => old.assets.includes(k)), accn = now.accns.find((a) => a.startsWith(old.cik + '-'));
  if (!assets.length) return null;
  if (accn && !now.firstYear) return `report ${accn} of the newer registrant was filed by the older one, total assets ${assets[0].replace('|', ': ')}`;
  const flows = now.flows.filter((k) => old.flows.includes(k)), before = (k) => old.first[k] < now.firstReport, end = (k) => k.split('|').at(-2);
  const last = old.flows.filter(before).map(end).sort().pop();
  const seam = new Set([...assets, ...flows].filter((k) => end(k) === last && before(k)).map((k) => k.split('|').at(-1)));
  return flows.length >= 2 && seam.size >= 2 ? `the newer registrant's reports repeat total assets ${assets[0].replace('|', ': ')} and ${flows.length} full-year figures, of them ${seam.size} amounts of ${last}, the older one's last year before them` : null;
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
  return { facts: { cik: now.cik, entityName: now.entityName, facts: { ...(now.facts?.dei && { dei: now.facts.dei }), 'us-gaap': facts } }, cikOf };
}

module.exports = { FIELDS, annualHistory, findSplits, splitFactor, adjustForSplits, isUsefulRow, fingerprint, continues, joinFacts };
