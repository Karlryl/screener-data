'use strict';
/**
 * lib/sec-annual-owners.js: fields of lib/sec-annual-history.js about outside owners, bought businesses, dividends and repurchased shares, read from the printed rows of one report.
 * Pure functions. Each gets a reader of one filing for one year and returns { v, tag } or { reason }. The reason `not-on-the-statement` says that the statement is known and no row of it, by
 * label or tag, could be the thing; every other reason says that the amount is not known. So a rule that leaves out a row has two ways: null for a row that is something else by definition, and
 * { alone: reason } for one that might be it: beside a counted row it is left out, alone it forbids to say "none".
 */
const no = (reason) => ({ reason }), yes = (v, tag) => ({ v, tag });
const NONE = 'not-on-the-statement', UNCLEAR = 'row-of-unclear-meaning', NO_FIGURE = 'printed-row-without-a-figure', DISAGREE = 'label-and-tag-disagree';
const alone = (reason) => ({ alone: reason });
/** A label without its pointer to the notes: "(Note 3)" is no note that was bought or paid. */
const bare = (label) => label.replace(/[\s,;-]*[([]\s*(see )?(also )?(foot)?notes? [a-z\d]{1,2}\b[^)\]]{0,30}[)\]]|[\s,;(-]+see (foot)?notes? [a-z\d]{1,2}\b(\W*(and|&|,)?\W*\d{1,2}\b)*\)?|\s*[,;-]\s*(foot)?notes? (\d{1,2}|[a-z])\s*$/gi, '');
const close = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b));

const OUTSIDE = /non-?\s?controlling|\bminority\b/i;
const OUTSIDE_TAG = /^(MinorityInterest(In\w+)?|RedeemableNoncontrollingInterest\w*|OtherMinorityInterests|NoncontrollingInterestIn\w+|NonredeemableNoncontrollingInterest|\w+AttributableToNoncontrollingInterests?)$/;
/** Rows about outside owners that are not their equity: totals, what is owed to them or by them, and the equity without them. */
const NOT_THEIR_EQUITY = /^\W*total\b(?!.*attributable to (the )?(non|minor)).*(equity|capital|deficit|liabilit)|\bobligations?\b|\bmandatorily\b|\bliabilit|payable|\bdue (to|from)\b|distributions?\b|receivable|\bloans?\b|investments? in\b|\bbefore\b|\bexclud|net of (non|minor)|and (stock|share)holders|\band (total )?equity\b/i;
/** Rows that name outside owners and are no part of what they own: totals, money lent or owed, and the equity of the others. */
const NOT_OF_THEIRS = /\btotal\b|payable|\bdue (to|from)\b|receivable|\bloans?\b|\bnotes?\b|\bbefore\b|\bexclud|\bacquire\b|(?<!non-?\s?)controlling (stock|share)holders?|distributions?\b|investments? in\b|including|and (stock|share)holders|\band (total )?equity\b/i;
const EQUITY_ALL = ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest', 'LimitedLiabilityCompanyLlcMembersEquityIncludingPortionAttributableToNoncontrollingInterest'];
const EQUITY_OWN = ['StockholdersEquity', 'PartnersCapital', 'MembersEquity'];

const FINANCING = /^NetCashProvidedByUsedInFinancingActivities/, INVESTING = /^NetCashProvidedByUsedInInvestingActivities/, OPERATING = /^NetCashProvidedByUsedInOperatingActivities/;

const ACQUIRES = /\bacqui(sitions?|s[it]{1,2}ons?|siions?|red?|res|ring)\b|\bpurchases? of (net )?assets(,| of an?) business(es)?\b|\b(purchases?|payments?|cash paid) (of|for) (\w+ ){0,3}(business(es)?|compan(y|ies)|subsidiar(y|ies)|entit(y|ies))\b|\bbusiness (combinations?|purchases?)\b|\bmergers?\b|\bearn-?outs?\b|\bcontingent consideration\b/i;
const ACQUIRES_TAG = ['PaymentsToAcquireBusinessesNetOfCashAcquired', 'PaymentsToAcquireBusinessesGross', 'PaymentsForPreviousAcquisition', 'CashAcquiredFromAcquisition', 'PaymentsToAcquireBusinessesAndInterestInAffiliates', 'CashAcquiredInExcessOfPaymentsToAcquireBusiness'];
/** Bought things that are no business, and movements that are no payment for one. */
const NO_BUSINESS = /propert|equipment|real estate|\bland\b|\bvessels?\b|aircraft|intangible|licen[sc]|patent|software|\bcontent\b|customer|contract|in-process|IPR|\bloans?\b|securities|\bnotes?\b|\bleas|\b(oil|gas|mineral|mining)\b|hotel|building|treasury|(common|preferred|capital) (stock|shares?)|\bshares\b|non-?\s?controlling|minority|non-?cash|foreclos|deposits?\b|\bcosts?\b|escrow|trusts?\b|\bfixed assets\b|capital assets|\basset acquisitions?\b|\bacquisitions? of assets?\b|premises|branch|policies|insurance|servicing|royalt|timber|crypto|digital|rental|facilit|plants?\b|water rights|portfolio|receivable|inventor|\brights? (to|of|in)\b|\bright to\b|project|products?\b|technolog|trademark|brand|franchise|investments?\b|affiliate|joint venture|equity method|interests?\b|store|clinic|film|music|catalog|expenses?\b|discontinued|pre-?acquisition|liabilit|\bassets?\b|\bbonds?\b|\bMSRs?\b|derivative|currency|capital expenditures|dispos|housing|\bhomes?\b|construction|exploration|research|goodwill|working capital|prior to|\badvances?\b/i;
/** A business named together with something else, or bought and sold businesses in one row. */
const WITH_OTHERS = /\b(business(es)?|companies|acquisitions?(?! of\b)( (of|net of) (business(es)?|companies|subsidiar(y|ies)|cash)\b)?)\b[^()]*(\band\b|&|,)\s*((other|related|purchases? of|payments? for|acquisitions? of|investments? in|net|increase in) )*(investments?|assets?|intangible|propert|equipment|affiliat|joint venture|interests?|equity|licen|real estate|securities|loans?|technolog|customer|goodwill)|\b(investments?|intangibles?|affiliates?|joint ventures?|capital expenditures|licen[sc]es)\b[^()]*(\band\b|&|,)\s*((?!propert|equip|real|land|oil|of\b)\w+ ){0,2}(acquisitions?|businesses|business)\b(?! of (propert|real|land|intangible))|\bacquisitions?\b.*\b(divestitures?|dispos(als?|itions?))|\b(divestitures?|dispos(als?|itions?))\b.*\bacquisitions?|\bproceeds\b.*\bacquisitions?\b.*\bnet\b|\b(acquisitions?|business(es)?|acquired)\b.*(\band|&|,) other( investing| activit| net|\W*$)/i;
const ONLY_PROPERTY = /^(?!.*\b(business(es)?|companies|subsidiar(y|ies)|net of cash)\b).*(\bacquisitions? of|\bacquired).*\b(propert(y|ies)|premises|equipment|real estate|fixed assets|intangibles?)\b/i;
const RECEIPT = /^\W*receipts? of (\w+ )?cash\b|^\W*(\w+ )?cash\b.{0,40}\b(acquired|received|assumed|obtained)\b|\bcash (acquired|received|assumed|obtained)\b/i, NET_OF_CASH = /\b(net|less|excluding|excess) (of )?.{0,12}cash\b|\bnet of .{0,40}\bcash\b|\bnet cash (paid|used)\b|\bpaid\b/i, CASH_FIRST = /^\W*((restricted|segregated|net|unrestricted) )?cash( and [\w ]{4,30})? (acquired|received|assumed|obtained)\b/i;
/** Bought things that stay things whoever sells them, and the parts of a firm that others own: a tag for businesses, or cash that came along, makes no business of them. */
const ONLY_THINGS = /\bpropert(y|ies)\b(?! and casualty)|\breal estate\b|\bminerals\b|\bapartments?\b|\bhotel assets?\b/i, OF_OTHERS = /\bunconsolidated\b|non-?\s?controlling|\bminority\b/i;
const THINGS_AND_FIRMS = /\b(propert(y|ies)(?! and casualty)|real estate|minerals)\b[^()]*(\band\b|\bor\b|&|,|\/) ?(\w+ )?(business(es)?|companies|subsidiaries)\b|\b(business(es)?|companies|subsidiaries|acquisitions(?! of\b))\b[^()]*(\band\b|\bor\b|&|,|\/) ?((\w+ ){0,3}real property|((purchases?|acquisitions?|additional) (of )?)?((non-?\s?controlling|minority)|(\w+ )?intangibles?))\b|\bconsolidated and unconsolidated\b/i;
/** A name with both directions: which of them the amount means does not show. */
const BOTH_WAYS = /\((paid|used|payments?|outflows?|received|provided|acquired)\b[^)]*\)/i;

/** What a price is reduced by or includes; the words in it say nothing about what was bought ("net of cash acquired and working capital adjustments": Novanta). */
const QUALIFIER = /[\s,;:(-]*\b(net(?! assets)|less|excluding|exclusive|including|inclusive|excludes|includes|plus)\b[\s\S]*$/i;
const PRICE = /\b(cash|(net )?assets (acquired|purchased)|(intangibles?|intangible assets)( and |, )goodwill|goodwill( and (other )?intangibles?( assets)?)?|working capital|(debts?|liabilit(y|ies)|notes?|loans?|borrowings?)( (assumed|acquired))|(purchase price |other )?adjustments?|(contingent |deferred )?consideration|escrow(ed)?( (deposits?|funds?))?|holdbacks?( liabilit(y|ies))?|notes payable|shares (used|issued) in (the |an? )?acquisitions?|(in|for|of|from) (a |the )?branch acquisitions?|((equity|debt|stock) )?issuance costs?|(transaction|acquisition|closing|related|direct)( (transaction|acquisition|closing))? (costs?|expenses?)|deposits?( paid)?|non-?cash)\b/gi;
/** Words for a business as a whole, and the proof that one was bought: cash came with it. */
const A_BUSINESS = /\bbusiness(es)?\b|\bcompan(y|ies)\b|\bsubsidiar(y|ies)\b|\bentit(y|ies)\b|\bmergers?\b|\bearn-?outs?\b|\bcontingent (purchase )?(consideration|price)\b|\bpurchase price\b|\bagenc(y|ies)\b|\bdealerships?\b|\bpractices?\b/i;
const CASH_CAME = /\b(net|less|excluding|exclusive)\b.{0,30}(\bcash\b.{0,30}\b(acquired|received|assumed|obtained)|\bacquired cash)\b/i;
/** What can be a business or a part of one: shares and interests of a firm, its places of work, its products. With the cash that came along it is one. */
const PART_OF_FIRM = /\b(interests?|shares?|(common|capital) stock|stock|stores?|clinics?|branch(es)?|franchises?|facilit(y|ies)|plants?|products?|technolog(y|ies)|brands?|insurance|content|digital|customers?|contracts?|costs?)\b/gi;
/** Usual tags for the purchase of something else: a label that needs the cash that came along to be read as a business is not enough against them. */
const TAG_OF_THINGS = /RealEstate|JointVenture|Mineral|Property|OilAndGas|Assets|EquityMethod|Investments?\b|Investments[A-Z]|Software|Loans|Insurance/;
/** Those of them that name a certain thing: against them the bare word "acquisitions" is not enough either. */
const TAG_OF_ONE_THING = /RealEstate|OilAndGas|Mineral|Mining|Intangible|Property|Software|Loans|Leases|Insurance|EquityMethod|JointVenture/;
/** Those that are land and what lies in it. Whole owners of it are bought as well, with their cash, so "acquisitions, net of cash acquired" does not say whether a business or a property was bought (Welltower prints its purchases of buildings under these words). */
const TAG_OF_LAND = /RealEstate|OilAndGas|Mineral|Mining/;
/** Rows that name no business though a word of one stands in them. */
const NEVER_BUSINESS = /non-?\s?controlling|minority|affiliate|unconsolidated|joint venture|equity method|associated|investees?|treasury|company'?s? (own )?(common|stock|shares)|non-?cash|foreclos|\btrusts?\b|\bcapital expenditures|pre-?acquisition|\bdispos|discontinued|\bloans?\b|\bnotes?\b|receivable|policies|(marketable|debt|equity|investment) securities|\bsecurities\b|life insurance|investment compan|small business|company[- ](sponsored|owned)/i;
/** Rows whose label is plainly no purchase of a business, whatever the tag: they take nothing from a nought on the row that names bought businesses. Words for a business, or cash that came along, leave it open. */
const ELSE = /\b((un|non-?\s?)consolidated( (\w+ )?(affiliates?|entit(y|ies)|compan(y|ies)|subsidiar(y|ies)|equity investees?))?|equity method|(captive )?finance affiliates?|beneficial interests?|construction|other invested assets|long-term investments|cost method investments?|preferred stock|in-process research|(regulatory )?authorizations|know-?how|trade ?names|intellectual property|compensatory options|spin-?offs?|deconsolidation of|non-?\s?controlling interests?)\b/gi;
const plainlyElse = ({ label: printed }) => { const label = bare(printed), rest = label.replace(ELSE, ' '); return rest !== label && !(CASH_CAME.test(label) || RECEIPT.test(label)) && !A_BUSINESS.test(rest); };
/** Usual tags for the purchase of a business beside those that are counted whatever the label says. */
const MORE_BUSINESS_TAG = /^(PaymentsToAcquireBusiness|OtherPaymentsToAcquireBusiness|PaymentsForProceedsFromBusinesses|PaymentsForProceedsFromPreviousAcquisition|BusinessAcquisitionCostOfAcquiredEntity|BusinessCombinationConsiderationTransferred)/;

/** Usual tags of rows that are no payment, or of money that comes in. */
const NO_PAYMENT_TAG = /^(Proceeds|IncreaseDecrease|IncomeLoss|GainLoss|GainsLosses|Repayments|Depreciation|Impairment|StockIssued|Noncash|InterestPaid|IncomeTaxes)/;

const DIVIDEND = /\bdividends?\b|\bdistributions?\b/i;
const DIVIDEND_TAG = ['PaymentsOfDividendsCommonStock', 'PaymentsOfDividends', 'PaymentsOfOrdinaryDividends', 'PaymentsOfCapitalDistribution', 'DistributionMadeToLimitedPartnerCashDistributionsPaid', 'DistributionMadeToLimitedLiabilityCompanyLLCMemberCashDistributionsPaid'];
const NO_DIVIDEND_TAG = /Minority|Noncontrolling|EquityMethod|^Proceeds|^IncreaseDecrease|DividendsPayable|StockIssued|^IncomeLoss/;
/** Dividends to others than the common shareholders, and rows that pay none. */
const OTHER_DIVIDEND = /non-?\s?controlling|minority|\bsubsidiar|joint venture|operating partnership|\bOP units?\b|received|reinvest(ment|ed)? (plan|program|proceeds)|\bproceeds\b|payable|declared(?! and paid)|accrued(?! and paid)|\bnon-?cash\b|\bfrom\b|\bissu(ed|ance)\b|^(?!.*(dividends?|distributions?) (paid )?and\b).*\b(dividend|distribution) equivalents?\b|\btax distributions?\b|\bLLC (members?|unit)|spin-?off|split-?off|separation|\bdiscontinued\b|pre-?IPO|offering|compensation|\bappreciation\b|incentive distribution|\bin kind\b|(?<!(common|ordinary|capital) )\bstock dividends?\b(?! paid)/i;
const PREFERRED = /preferred|preference|\bpreferential\b|\bseries [a-z0-9]\b/i, COMMON = /\bcommon\b|ordinary|\bclass [ab]\b|shareholders|stockholders/i;

/** A plain name for what the shareholders got: with a tag for something else one of the two is wrong. */
const PLAIN_DIVIDEND = /^\W*((payments?|cash|of|for|total|common|stock|paid|quarterly|regular|special|on|shares?|to|our|the|company|parent|and|stockholders|shareholders|unit ?holders|members|partners)\W+)*(dividends?|distributions?)(\W+(payments?|cash|paid|to|on|our|the|and|common|stock|shares?|company|parent|stockholders|shareholders|unit ?holders|members|partners|dividends?|distributions?))*\W*$/i;
const NO_CLAIM_ON_DIVIDEND = /non-?\s?controlling|minority|\bsubsidiar|joint venture|operating partnership|\bOP units?\b|received|receipts?\b|\bproceeds\b|\bnon-?cash\b|compensation|\bappreciation\b|\bin kind\b|unconsolidated|equity (method|invest)|investees?|\bissu(ed|ance)\b(?! of (cash )?dividends?).*\bdividends?\b|preferred|preference|\bpreferential\b|^(?!.*\bcommon\b).*\bseries [a-z0-9]\b|^(?!.*\b(dividends?|distributions?)\b(?! equivalent)).*\bequivalents?\b|\bfrom (\w+ )?affiliat|\bfrom (the )?(sale|local|discontinued)\b|^(?!.*\bcash dividends?\b).*\bfractional\b/i;
/** Payments to the filer's own shareholders and to others in one row. */
const DIVIDEND_AND_MORE = /\b((stock|share|unit)\s?holders?|common (shares?|stock))\b(?!.*\bof (\w+ )?subsidiar).{0,3}(\band\b|&)|\b(dividends?|distributions?)( paid)? and (tax|subsidiar|non-?\s?controlling|minority|fractional)/i, OF_THE_LLC = /\btax distributions?\b|\bLLC (members?|unit)/i;

const REPURCHASE = /\brepurchas|\btreasury (stock|shares?|units?)\b|\bbuy-?backs?\b|\b(purchases?|acquisitions?|redemptions?|retirements?|reacquisition|reacquired|acquired|purchased|redeemed|retired) (and \w+ )?(of |for )?(\w+[ -]){0,5}(common|ordinary|class [a-c]|company'?s own|own|outstanding|capital) ?(stock|shares?|units?)\b|\b(common|ordinary) (stock|shares?|units?) (re)?(purchase[ds]?|acquired|redeemed|retired|redemptions?)\b|\bredemptions? of (\w+ )?(shares?|units?)\b|^\W*(shares?|units?) purchased\W*$|\bredeem (redeemable shares|common stock)\b|\bshares for treasury\b|\b(?<!\b(incentive|deferred|plan) (share )?)(shares?|units?|for stock) redemptions?\b|(?<!\bincentive )\b(shares?|units?) redeemed\b|\bredeemed (shares?|units?)\b|\bredemptions? of (([\d,]+|ordinary|common|limited|partner(ship)?s?'?|public|capital|redeemable) ){1,3}(shares?|units?)\b|(?<!non-?)\bredeeming (stock|share)holders\b|\bredemption payments? for\b.*\bshares\b|\bpurchases? and retirements? of \w+ stock\b|\bissuances? (and|\W*net of) purchases\b/i;
/** Tags for bought-back shares that belong to the statement of equity: with a label that says "purchase" they are read as well (Texas Pacific Land buys "Sub-share Certificates"). */
const boughtBack = (tag, label) => /^(StockRepurchased|TreasuryStockValueAcquired)/.test(tag) && /\bpurchase[sd]?\b/i.test(label);
const REPURCHASE_TAG = ['PaymentsForRepurchaseOfCommonStock', 'PaymentsForRepurchaseOfEquity', 'PaymentsForRepurchaseOfOtherEquity'];
const OTHER_REPURCHASE = /preferred|preference|warrants?\W*$|\boptions?\W*$|\bnotes?\b|debentures?|\bdebt\b|\bsenior\b|\bbonds?\b|\bloans?\b|non-?\s?controlling|minority|operating partnership|\bOP units?\b|\bsubsidiar|agreements? to repurchase|repurchase agreements?|(sold|purchased) under\b.*\brepurchase|\bsales?\b|\bproceeds\b|\bissu(ed|ances?)\b(?! (and|or) outstanding)|reissu|deposits?\b|mortgage|securities (sold|loaned)|\bassets\b|payable|accrued|\bunsettled\b|\bnon-?cash\b|discontinued|receivable|\bcosts?\b|convertible|\bstock options? (re)?(buy-?backs?|purchases?)|\bstock appreciation|\bgains?\b|\blosse?s?\b|\bcarrying value\b|\bbullion\b/i;
/** Redeemed units of partners: beside the shares of a filer those of the partnership below it, and a joint report does not show whose equity the sheet gives (Simon Property). */
const UNITS_REDEEMED = /\bredemptions? of (limited )?partner(ship)?s?'? units?\b|\bunit redemptions?\b/i;
/** Words around a repurchase that change nothing about it: its cost, the programme it belongs to, that the shares were issued once. */
const plainRepurchase = (label) => label.replace(/\bunder (the |our |a |its )?([\w'-]+ ){0,5}(plan|program|authori[sz]ation)s?\b/gi, ' ').replace(/\bre-?purchase (plan|program)s?\b/gi, 'repurchase').replace(/\bpreviously[- ]issued\b/gi, ' ').replace(/[\s,(-]*\b(at|including|inclusive of|includes|net of|and|plus|excluding)\s+((the|any|related|associated|transaction|direct|acquisition|brokerage|broker|commission) )*((re)?purchased )?(costs?|expenses|commissions)\b(?! of)( (thereon|of (the )?(re)?purchases?))?\)?/gi, ' ').replace(/[\s,(-]*\bnet of (the )?((changes?|increase|decrease) in )?(accrued |unsettled )?((share |unit )?(redemptions?|repurchases?) )?payables?\b\)?/gi, ' ').replace(/\bcosts? of (?=.*(repurchas|treasury|acqui|purchas|redeem))/i, ' ');
const TAXED = /\bwith-?h(e|o)ld|(?<!excise )\btax(es)?\b(?! on (share |stock )?(re|buy))/i, MERELY_WITHHELD = /\b(repurchase|purchase|acqui|redemption|retirement|treasury|buy-?back|cancell?ation|surrender|tendered)\w*\b.*\b(for|to (satisfy|cover|pay|settle|fund)|related to|relating to|in connection with|upon|from|due to|on)\b.*(\bwith-?h(e|o)ld|\btax)|\bwithh(e|o)ld\w*\b.*\b(repurchase|treasury|acquired)|\bnet (share )?settle/i;
/** Bought shares and withheld ones side by side: nothing between the purchase and the "and" says that it was made for the taxes (McKesson's "Share repurchases, including shares surrendered for tax withholding"). */
const BESIDE_WITHHELD = /\b(repurchase\w*|purchase\w*|acqui\w*|redemptions?|retire\w*|treasury|buy-?backs?)\b((?!\b(for|to|related|relating|connection|upon|from|due|on|under)\b)[\s\S])*?(\binclud\w*|\band\b|\bor\b|&|,|\/|;)[\s\S]*(\bwith-?h(e|o)ld|\btax)/i;
const TAXES_TOO = /(\binclud\w*|(\band\b|\bor\b|&|,|\/|;)(?=\W*(([\w-]+ ){0,4}(with-?held|surrendered|tendered|returned|delivered|exchanged?|repurchase\w*|purchase\w*)\b|(\w+ ){0,3}(tax|with-?h))))/i;
const besideWithheld = (label) => TAXES_TOO.test(label) && !/^[^,&]*?\b(restricted|(un)?vested|awards?|performance)\b[^,&]*?(,|&|\band\b|\bincluding\b)/i.test(label) && BESIDE_WITHHELD.test(label.replace(/\b(and|or) (immediate(ly)? )?(retire\w*|cancell?\w*)\b|\(.*?retire.*?\)/gi, ' ').replace(/^(\W*\w+) (and|or) (re)?purchases?\b/i, '$1'));
const ALSO_WITHHELD = /(\band\b|&|includ|,|\/).*(\bwith-?h(e|o)ld|\btax)|\btax.*\band\b.*repurchas/i;
// Net repurchases, without a word on what was taken off: shares issued, costs, or a deduction (National Fuel Gas 2024: 64,086 thousand under the plan, and a net row of 3,956 under the benefit plans).
const NET_BOUGHT = /^\W*net\b\W+(\w+\W+){0,3}?((re-?)?purchas|buy-?back)|((re-?)?purchas|buy-?back).*(,|\(|[-\u2013\u2014])\s*net\W*$/i;
const NET_OF_ISSUES = /\b(issu\w*|sales?|dispositions?|proceeds|exercises?)\b.*(\bnet of\b.*(purchas|buy-?back)|\((re)?purchas|\/ ?\(?(re)?purchas)|(purchas|buy-?back).*(\bnet of\b.*(issu|sales?|proceeds)|\((issu|sales?|proceeds)|\bissuances?\W+net\b|\) (issu|sales?|proceeds))|\bnet (issu\w*|sales?)\b.*purchas|\btreasury (stock|shares?) (activity|transactions)|\band (share |stock )?((re)?purchases|buy-?backs)\W*(net)?$/i;
const NO_REPURCHASE = /\bwarehouse\b|\brepurchase (program )?(borrowings|facilit(y|ies)|advances)|(?<!re-?)purchase (plan|agreements?|contracts?|rights?)|repurchase (agreements?|options?|contracts?|transactions?|obligations?)|agreements? to repurchase|securities to repurchase|issuance costs|excise tax(es)? on|^\W*(proceeds|issuances?)\b(?!.*(\bnet\b|\().*purchas)/i;

/**
 * Whether a printed row matters to the fields of this module.
 * @param {string} statement BS, IS, CI or CF. @param {string} tag Tag of the row. @param {boolean} own Whether it is a tag of the filer's own. @param {string} label Printed label.
 * @returns {boolean} true when the row must be handed on.
 */
function isOwnerRow(statement, tag, own, label) {
  if (statement === 'BS') return OUTSIDE.test(label) || (!own && OUTSIDE_TAG.test(tag)) || EQUITY_ALL.includes(tag) || EQUITY_OWN.includes(tag);
  if (statement !== 'CF') return false;
  return FINANCING.test(tag) || MORE_BUSINESS_TAG.test(tag) || mayBeOne({ tag, label: bare(label) }) || tag === 'ProceedsFromRepurchaseOfEquity' || (own && /Acquisitions?Of(Business|Subsidiar|Compan)|Acquire(Business|Subsidiar|Compan)|BusinessAcqui|BusinessCombination/.test(tag)) || [...ACQUIRES_TAG, ...DIVIDEND_TAG, ...REPURCHASE_TAG].includes(tag) || ACQUIRES.test(label) || DIVIDEND.test(label) || REPURCHASE.test(label) || boughtBack(tag, label);
}

/** The rows of the part of the cash flow statement that ends in a total, each tag once: from the total before it on; null where no such total is printed. */
function part(r, to) {
  const all = r.every('CF'), totals = all.filter((x) => [OPERATING, INVESTING, FINANCING].some((re) => re.test(x.tag)) && !/Discontinued/.test(x.tag)), seen = new Set();
  const end = Math.min(...totals.filter((x) => to.test(x.tag)).map((x) => x.line)), start = Math.max(...totals.filter((x) => x.line < end && !to.test(x.tag)).map((x) => x.line));
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return all.filter((x) => x.line > start && x.line < end && !seen.has(x.tag) && seen.add(x.tag) && !r.silent(x.tag));
}

/** Adds up the counted rows of a part. `kindOf` says of a row: 1 counts, -1 is a receipt, null is something else, a word is the reason that empties the field, { alone: word } the reason where no other row counts. `isElse` tells which of the last kind take nothing from a printed nought. */
function added(r, rows, kindOf, usual, isElse = () => false) {
  if (!r.known.CF) return no(usual.some((t) => r.has(r.flow(t))) ? 'statement-rows-unknown' : 'not-reported');
  // Without the total of its part a statement still shows that it has no such row.
  if (!rows && r.every('CF').some((x) => kindOf(x) !== null)) return no('part-of-the-statement-not-shown');
  // A tag called "proceeds (payments)" counts receipts as positive, whatever the label says; whether the filer keeps to that does not show.
  const found = (rows || []).map((x) => ({ ...x, kind: kindOf(x), v: r.flow(x.tag) })).filter((x) => x.kind !== null && !x.kind.alone).map((x) => (typeof x.kind === 'number' && /^Proceeds\w*Payment/.test(x.tag) ? { ...x, kind: 'direction-of-the-payment-not-shown' } : x));
  // Counted rows that are all noughts say no more than no row at all.
  if (!found.some((x) => x.v !== 0 && (r.has(x.v) || !r.dash(x.tag, false)))) {
    const nought = found.some((x) => x.kind === 1 && ACQUIRES.test(x.label));
    const maybe = (rows || []).map((x) => ({ why: kindOf(x), v: r.flow(x.tag), x })).find(({ why, v, x }) => why?.alone && !(nought && isElse(x)) && v !== 0 && (r.has(v) || !r.dash(x.tag, false)));
    if (maybe) return no(r.has(maybe.v) ? maybe.why.alone : NO_FIGURE);
    if (!found.length && r.every('CF').some((x) => r.foreign(x) && kindOf(x) !== null)) return no(NO_FIGURE);
  }
  if (!found.length) return no(usual.some((t) => r.has(r.flow(t)) && r.flow(t) !== 0 && !r.every('CF').some((x) => x.tag === t)) ? 'only-in-notes' : NONE);
  const given = found.filter((x) => r.has(x.v) || !r.dash(x.tag, false));
  // A mixed row matters only in a year in which it has an amount; that may stand under a second tag of the same row.
  const mixed = given.find((x) => typeof x.kind === 'string' && x.v !== 0);
  if (mixed) return no(r.has(mixed.v) || rows.some((x) => x.label === mixed.label && kindOf(x)?.alone === mixed.kind && r.flow(x.tag)) ? mixed.kind : 'printed-row-without-a-figure');
  const counted = given.filter((x) => typeof x.kind === 'number');
  if (counted.some((x) => x.v === null)) return no('two-values-in-one-filing');
  if (counted.some((x) => x.v === undefined)) return no('printed-row-without-a-figure');
  if (counted.some((x) => x.v < 0)) return no('payment-with-a-minus');
  if (!counted.length) return { ...yes(0, found[0].tag), dash: true };
  // A printed total holds the rows above it.
  const total = counted.length > 2 && counted.find((x) => x.v > 0 && close(counted.reduce((n, y) => n + y.kind * y.v, 0), 2 * x.kind * x.v, 0.0005));
  if (total) return yes(total.kind * total.v, total.tag);
  return yes(counted.reduce((n, x) => n + x.kind * x.v, 0), counted.map((x, i) => (x.kind < 0 ? '-' : i ? '+' : '') + x.tag).join(''));
}

/** Going concerns that are bought as a whole or as a mere place, and money put into a subsidiary: the label does not tell which it is (Charter's "Purchases of cable systems, net", Saga's "Acquisition of broadcast properties"). */
const GOING_CONCERN = /\b(acquisitions?|acquired|purchases?|purchased?) .*\b(stores?|clinics?|branch(es)?|franchise(s|es|es'|e's)|restaurants?|hospitals?|pharmac(y|ies)|(radio|television|tv) stations?|broadcast\w* (propert|stat|assets)\w*|cable systems?|imaging (centers?|facilit\w+)|dealerships?|practices?|funeral homes?|goodwill|\w+,? (inc|llc|ltd|corp|gmbh|plc))\b|\b(stores?|clinics?|branch|restaurants?|hospitals?|pharmac(y|ies)|stations?|practice) acquisitions?\b|\binvestments? in (a |the |our |its |new |other )?(consolidated )?(subsidiar(y|ies)|business(es)?)\b(?! ventures?)/i;
const NO_CONCERN = /equipment|construction|improvements?|fixtures|\bland\b|real estate|buildings?|securities|\bloans?\b|receivable|software|\bfrom\b|deposits?\b|unconsolidated|non-?\s?controlling|minority|\b(stock|shares)\b|\bcosts?\b|liabilit|\bnotes?\b|\bpolic(y|ies)\b|\bunits\b|agreements?|rights?\b|licen[sc]|inventor/i;
const LEGAL_FORM = /,? (inc|llc|l\.l\.c|ltd|corp|corporation|gmbh|plc|limited)\b/i;
const mayBeOne = ({ tag, label }) => (tag === 'PaymentsToAcquireInterestInSubsidiariesAndAffiliates' && !/unconsolidated|joint venture|equity method|associated|investees?|non-?\s?controlling|minority|partnership|contribut|advances|loans?\b|equity/i.test(label)) || GOING_CONCERN.test(label) && !NO_CONCERN.test(label) && !/RealEstate|Timber|^Proceeds|^Gain|^Impair|^Amort|^Depre|^Noncash|^StockIssued/.test(tag);

/** Whether a row pays for a business (1), is the cash that came with one (-1), names it together with other things, or is something else. */
function purchaseKind(row) {
  const kind = kindOfPurchase(row);
  // What came in cannot be told from what was paid where the tag speaks of proceeds and the label does not.
  return kind === 1 && /^Proceeds(?!To)/.test(row.tag) && !/Payment/.test(row.tag) ? 'direction-of-the-payment-not-shown' : kind;
}

function kindOfPurchase({ tag, own, label: printed }) {
  const label = bare(printed);
  const usual = ACQUIRES_TAG.includes(tag), bought = !usual && (MORE_BUSINESS_TAG.test(tag) || (own && /Acquisitions?Of(Business|Subsidiar|Compan)|Acquire(Business|Subsidiar|Compan)|BusinessAcqui|BusinessCombination/.test(tag)));
  const maybe = mayBeOne({ tag, label }) ? alone(UNCLEAR) : null;
  if (!usual && !bought && !ACQUIRES.test(label)) return maybe;
  // A row for a business under a tag for receipts, costs or debt: the label says a business, the tag another thing.
  if (!usual && !own && NO_PAYMENT_TAG.test(tag)) return (CASH_CAME.test(label) || !NO_BUSINESS.test(label.replace(QUALIFIER, ''))) && (A_BUSINESS.test(label) || CASH_CAME.test(label) || RECEIPT.test(label) || /^ProceedsFromPreviousAcquisition$/.test(tag)) && !/\b(sales?|gains?|loss(es)?|change|fair value|amorti[sz]\w*|adjustments?|fees?|dispos\w*|divest\w*|earn-?outs?|contingent|refunds?|returns?|borrowings?|debt|sold|related to|used (for|in))\b/i.test(label) ? alone(/^Proceeds/.test(tag) && (RECEIPT.test(label) || /proceeds|received/i.test(label)) ? 'direction-of-the-payment-not-shown' : DISAGREE) : null;
  if ((WITH_OTHERS.test(label) && !ONLY_PROPERTY.test(label)) || THINGS_AND_FIRMS.test(label.replace(QUALIFIER, ''))) return 'together-with-other-purchases';
  // What was bought stands before "net of ..."; what stands behind it must belong to the price.
  const plain = label.replace(QUALIFIER, ''), thing = /[a-z]{3}/i.test(plain) ? plain : label, behind = label.slice(thing.length).replace(PRICE, ' ');
  const other = NO_BUSINESS.test(thing) || (/\brights\W*$/i.test(thing) && !CASH_CAME.test(label)), firm = A_BUSINESS.test(thing) || CASH_CAME.test(label), partly = NO_BUSINESS.test(thing.replace(PART_OF_FIRM, ' '));
  if (!other && NO_BUSINESS.test(behind) && NO_BUSINESS.test(label)) return usual || bought || ACQUIRES.test(thing) ? 'together-with-other-purchases' : null;
  const received = CASH_FIRST.test(label) || (RECEIPT.test(label) && !NET_OF_CASH.test(label)), cameIn = received || /^CashAcquired/.test(tag);
  if ((usual || bought) && !cameIn && (!CASH_CAME.test(label) || /\binvestments? in\b/i.test(thing)) && OF_OTHERS.test(thing)) return tag === 'PaymentsToAcquireBusinessesAndInterestInAffiliates' ? null : alone(DISAGREE);
  if (!usual && /\bsales?\b|proceeds/i.test(label)) return ACQUIRES.test(thing) && !other && !/\bsales?\b/i.test(label) ? alone('direction-of-the-payment-not-shown') : null;
  if (!usual && other) {
    if (NEVER_BUSINESS.test(thing) && !/\b(compan(y|ies)|subsidiar(y|ies)|business(es)?)\b.*\band\b/i.test(thing)) return CASH_CAME.test(label) ? alone(UNCLEAR) : maybe;
    const joined = /\band\b|&|,|\//.test(thing), named = A_BUSINESS.test(thing);
    if (CASH_CAME.test(label) && !joined && (!partly || (named && !NO_BUSINESS.test(thing.replace(PART_OF_FIRM, ' ').replace(/\binvestments?\b/gi, ' ')))) && (own || !TAG_OF_THINGS.test(tag))) return received ? -1 : 1;
    return firm || bought ? alone(joined && named ? 'together-with-other-purchases' : UNCLEAR) : maybe;
  }
  if (/\bacquisition options?\b|\boptions? to acquire\b/i.test(thing)) return alone(UNCLEAR);
  // "Acquisition of Van's" under a tag for intangible assets: the name of a firm or of a thing, so the sum of the other rows may be too low. A legal form shows a firm, a small letter a thing.
  if (!usual && !own && TAG_OF_THINGS.test(tag) && !(A_BUSINESS.test(label) || CASH_CAME.test(label) || (LEGAL_FORM.test(label.replace(/\bfrom\b.*/i, '')) && !/EquityMethod|JointVenture/.test(tag)) || (/\bacquisitions?\W*(net\W*)?$/i.test(thing) && !TAG_OF_ONE_THING.test(tag)))) return other || NO_BUSINESS.test(label) || !/\bof (the )?[A-Z]/.test(label) ? alone(UNCLEAR) : UNCLEAR;
  if (!usual && !own && TAG_OF_LAND.test(tag) && !A_BUSINESS.test(label) && /\bacquisitions?\W*$/i.test(thing)) return alone(UNCLEAR);
  if ((usual || bought) && !cameIn && ONLY_THINGS.test(thing) && !A_BUSINESS.test(thing)) return usual ? DISAGREE : alone(DISAGREE);
  // "Net cash received in branch acquisition": what brings cash is a going concern. Cash received for shares, loans or an advance is none that came with a purchase.
  const brought = CASH_CAME.test(label) || (received && ACQUIRES.test(label) && !partly);
  if (usual && other && !brought && !/business|compan(y|ies)|subsidiar|\bcash\b.{0,20}\bacquired\b|entit(y|ies)|contingent consideration|earn-?out/i.test(label)) return DISAGREE;
  if (bought && !ACQUIRES.test(label)) return alone(DISAGREE);
  if (BOTH_WAYS.test(label)) return usual && !/^CashAcquired/.test(tag) ? 1 : 'direction-of-the-payment-not-shown';
  if (!own && /^CashAcquired/.test(tag) !== received && (received || !/^CashAcquired/.test(tag) || NET_OF_CASH.test(label))) return DISAGREE;
  return received || (!own && /^CashAcquired/.test(tag)) ? -1 : 1;
}

/** Cash paid for businesses in the investing part, less the cash that came with them. */
function acquisitions(r) {
  return added(r, part(r, INVESTING), purchaseKind, ACQUIRES_TAG, plainlyElse);
}

/** Whether the equity on the balance sheet is that of stockholders, not of partners or members. */
function hasStockholders(r) {
  const owners = r.every('BS').filter((x) => EQUITY_ALL.includes(x.tag) || EQUITY_OWN.includes(x.tag)).map((x) => x.label);
  return owners.some((l) => /\b(stock|share)holders?\b/i.test(l)) && !owners.some((l) => /\b(unit ?holders?|partners?|members?)\b/i.test(l));
}

/** Dividends paid to the common shareholders, or to the partners or members of a firm without shares. */
function dividendsPaid(r, minority) {
  const rows = part(r, FINANCING), preferredRow = (rows || []).some((x) => DIVIDEND.test(x.label) && PREFERRED.test(x.label) && !COMMON.test(x.label.replace(/preferred (stock|share)holders/i, '')) || /DividendsPreferred/.test(x.tag));
  const preferred = ['PaymentsOfDividendsPreferredStockAndPreferenceStock', 'DividendsPreferredStockCash', 'PreferredStockDividendsIncomeStatementImpact', 'DividendsPreferredStock'].some((t) => r.has(r.flow(t)) && r.flow(t) !== 0);
  const outsiders = minority.v ? true : !(minority.v === 0 || [NONE, 'not-reported'].includes(minority.reason));
  const shares = hasStockholders(r), ofMembers = (label) => /\b(members?|partners?|unit ?holders?)\b/i.test(label) && !/\b(stock|shares?|(stock|share)holders?)\b/i.test(label);
  const kind = ({ tag, own, label: printed }) => {
    const label = bare(printed), usual = DIVIDEND_TAG.includes(tag);
    if (!usual && !DIVIDEND.test(label)) return null;
    if (!usual && !own && (NO_DIVIDEND_TAG.test(tag) || NO_PAYMENT_TAG.test(tag))) return PLAIN_DIVIDEND.test(label) || (/^Proceeds/.test(tag) && /\bdistributions?\)? to\W+((the|former) )?parent\b/i.test(label)) ? alone(DISAGREE) : null;
    // "Net of what was reinvested" and "without what is accrued" leave the cash that was paid; equivalents on awards go with the dividends they are named beside.
    const paid = label.replace(/[\s,(]*\b(net of|less|excluding|exclusive of|not including)\b.*\b(reinvest\w*|accrued|payable|dividends?|distributions?)\b.*$/i, '').replace(/(\b(?:dividends?|distributions?)\b.{0,60}(?:\band\b|&|,) ?)(cash )?(dividend|distribution) equivalents?( rights?)?/i, '$1');
    if (OTHER_DIVIDEND.test(paid)) {
      if (DIVIDEND_AND_MORE.test(paid) || (usual && /non-?\s?controlling|minority/i.test(paid) && /\bcommon\b|\binclud/i.test(paid)) || /^\W*(payments? of )?(cash )?(dividends?|distributions?)( paid)?\W+includ/i.test(paid)) return alone('together-with-other-payments');
      return NO_CLAIM_ON_DIVIDEND.test(paid) || (shares && OF_THE_LLC.test(paid)) ? null : alone(UNCLEAR);
    }
    if (paid !== label && OTHER_DIVIDEND.test(label) && /\bdividends?\b.*\bdistributions?\b/i.test(paid)) return alone('together-with-other-payments');
    if (PREFERRED.test(label) && !/\bcommon\b|ordinary/i.test(label)) return null;
    if (REPURCHASE.test(label)) return 'together-with-repurchased-shares';
    if (/preferred|preference/i.test(label)) return 'together-with-preferred-dividends';
    // A tag for preferred dividends on a row that does not say so: of whom the shareholders are, only a row beside it tells.
    if (!own && /Preferred/.test(tag)) return (rows || []).some((x) => x.tag !== tag && DIVIDEND_TAG.includes(x.tag)) ? null : 'label-and-tag-disagree';
    if (/^Proceeds(?!To)/.test(tag) && !/Payment/.test(tag) && !PLAIN_DIVIDEND.test(label) && !/\b(dividends?|distributions?) (paid )?to\b/i.test(label)) return 'direction-of-the-payment-not-shown';
    if (/\bdebt\b|\bloans?\b|interest on|\btax(es)?\b(?!.*distribut)/i.test(label)) return 'together-with-other-payments';
    if (BOTH_WAYS.test(label) || /contributions?|increase|decrease/i.test(label)) return usual && /paid|payments?/i.test(label) && !/contribution/i.test(label) ? 1 : 'together-with-other-payments';
    // A firm with stockholders and outside owners: beside its dividends, members and partners are the outside owners; alone they may be the own ones of the years before.
    if (shares && outsiders && /\b(members?|partners?|unit ?holders?)\b/i.test(label) && !ofMembers(label)) return 'may-go-to-outside-owners';
    if (shares && outsiders && ofMembers(label)) return (rows || []).some((x) => x.tag !== tag && r.flow(x.tag) && DIVIDEND.test(x.label) && !ofMembers(x.label) && !OTHER_DIVIDEND.test(x.label) && !PREFERRED.test(x.label)) ? null : 'may-go-to-outside-owners';
    // Members and partners may be the outside owners of a firm that has them.
    if (outsiders && /\b(members?|partners?|unit ?holders?|affiliates?)\b/i.test(label) && !(rows || []).some((x) => DIVIDEND.test(x.label) && OUTSIDE.test(x.label))) return 'may-go-to-outside-owners';
    // "Dividends paid" of a filer with preferred dividends and no row for them may hold both.
    if (preferred && !preferredRow && tag !== 'PaymentsOfDividendsCommonStock' && !/\bcommon\b|ordinary/i.test(label)) return 'may-hold-preferred-dividends';
    return 1;
  };
  return added(r, rows, kind, DIVIDEND_TAG);
}

/** Cash paid for the filer's own common shares. */
function sharesRepurchased(r) {
  // Where the equity is that of stockholders, units are those of a partnership below the filer.
  const shares = hasStockholders(r), rows = part(r, FINANCING);
  let units = false;
  const kind = ({ tag, own, label: printed }) => {
    const label = bare(printed), usual = REPURCHASE_TAG.includes(tag), plain = plainRepurchase(label);
    if (tag === 'ProceedsFromRepurchaseOfEquity' && !REPURCHASE.test(label)) return /restricted|award|option|warrant|\btax|preferred|offering/i.test(label) ? null : alone('only-net-of-issues');
    if (!usual && !REPURCHASE.test(label) && !boughtBack(tag, label)) return null;
    if (!usual && ((!own && NO_PAYMENT_TAG.test(tag)) || /Withholding|Warrants|Preferred|Noncontrolling|Minority|Debt|Agreements/.test(tag))) {
      if (NET_OF_ISSUES.test(label) && !TAXED.test(label) && !/preferred|warrant|\bnotes?\b|\bdebt\b/i.test(label)) return alone('only-net-of-issues');
      if (TAXED.test(label) && /Withh/.test(tag) && besideWithheld(label) && !/option|proceeds/i.test(label)) return alone('together-with-withheld-taxes');
      return NO_REPURCHASE.test(plain) || TAXED.test(label) || OTHER_REPURCHASE.test(plain) || /option|warrant|award|exercise|\btax|vest|restricted|employee|compensation|borrowings|obligations/i.test(label) || !/\b(stock|shares?|treasury|units?|equity)\b/i.test(label) ? null : alone(DISAGREE);
    }
    if (NO_REPURCHASE.test(plain) || (own && /^Proceeds(From)?(Issu|Sale|Reissu)/.test(tag) && !NET_OF_ISSUES.test(label))) return null;
    if (TAXED.test(label) && MERELY_WITHHELD.test(label) && !/\brepurchases? (program|under)|\band (shares |stock |payments? |taxes )?(withh|tax)/i.test(label)) return !besideWithheld(label) ? null : usual ? 'together-with-withheld-taxes' : alone('together-with-withheld-taxes');
    if (TAXED.test(label)) return REPURCHASE.test(label) && ALSO_WITHHELD.test(label) ? 'together-with-withheld-taxes' : null;
    if (/\bcommon\b|ordinary|treasury/i.test(label) && /(\band\b|&|,|\/)\s*(\w+ )?(warrants?|preferred|options?|noncontrolling|units)\b|\b(warrants?|preferred( stock| shares)?|options?)\s*(\band\b|&|\/)/i.test(label)) return 'together-with-other-securities';
    if (NET_OF_ISSUES.test(label)) return usual || REPURCHASE.test(label) ? 'only-net-of-issues' : null;
    if (NET_BOUGHT.test(label)) return 'net-of-what-not-shown';
    // Shares of the filer that a subsidiary bought are its own; shares of a subsidiary are not.
    if (OTHER_REPURCHASE.test(plain)) return !/\bcosts?\b|\bby (a |the |its )?(\w+ )?subsidiar/i.test(plain) || OTHER_REPURCHASE.test(plain.replace(/\bcosts?\b|\bsubsidiar\w*/gi, ' ')) ? null : alone(UNCLEAR);
    if ((shares || UNITS_REDEEMED.test(label)) && /\bunits?\b/i.test(label) && !/\b(stock|shares?)\b/i.test(label)) { units ||= r.flow(tag) !== 0 && !r.dash(tag, false); return null; }
    return 1;
  };
  const out = added(r, rows, kind, REPURCHASE_TAG);
  // Alone they may still be the own ones of the years before the firm had stockholders.
  return units && out.reason === NONE ? no('only-units-of-a-partnership') : out;
}

/** Equity of outside owners on the balance sheet, also what can be redeemed; the tag says which rows were counted. */
function minorityInterest(r) {
  const at = (tags) => tags.map(r.at).find((v) => r.has(v)), all = at(EQUITY_ALL), own = at(EQUITY_OWN);
  if (!r.known.BS) return no(['MinorityInterest', 'RedeemableNoncontrollingInterestEquityCarryingAmount'].some((t) => r.at(t)) ? 'statement-rows-unknown' : 'not-reported');
  const sheet = r.every('BS').map((x) => ({ ...x, label: bare(x.label) })).sort((a, b) => a.line - b.line), top = sheet.find((x) => x.tag === 'Assets')?.line ?? -1, last = sheet.find((x) => x.tag === 'LiabilitiesAndStockholdersEquity' && x.line > top)?.line ?? Infinity, seen = new Set();
  const rows = sheet.filter((x) => x.line > top && x.line < last && !EQUITY_ALL.includes(x.tag) && !EQUITY_OWN.includes(x.tag) && !NOT_THEIR_EQUITY.test(x.label)
    && (OUTSIDE.test(x.label) || (!x.own && OUTSIDE_TAG.test(x.tag) && !/preferred (stock|shares?)|common (stock|shares?)/i.test(x.label))) && !r.silent(x.tag) && !seen.has(x.tag) && seen.add(x.tag));
  const apart = r.has(all) && r.has(own) ? all - own : null, differ = apart !== null && Math.abs(apart) > Math.abs(all) * 0.0005;
  if (!rows.length && !differ && !r.at('MinorityInterest')) {
    const seenToo = sheet.filter((x) => x.line > top && x.line < last && !EQUITY_ALL.includes(x.tag) && !EQUITY_OWN.includes(x.tag));
    // What the filer calls a liability to outside owners, and preferred shares of a subsidiary, are theirs in some way; which part is equity does not show.
    const maybe = seenToo.find((x) => ((OUTSIDE.test(x.label) && !NOT_OF_THEIRS.test(x.label)) || /\bpreferred (stock|shares?|securities|interests?) (of|in|issued by) (a |the |its |our )?(\w+ )?subsidiar|\bsubsidiar(y|ies)('s|s')? (\w+ )?preferred\b/i.test(x.label) || (!x.own && /^MinorityInterest/.test(x.tag) && !NOT_OF_THEIRS.test(x.label))) && !r.silent(x.tag) && r.at(x.tag) !== 0 && (r.has(r.at(x.tag)) || !r.dash(x.tag, true)));
    if (maybe) return no(r.has(r.at(maybe.tag)) ? UNCLEAR : NO_FIGURE);
    if (seenToo.some((x) => r.foreign(x) && !NOT_THEIR_EQUITY.test(x.label) && (OUTSIDE.test(x.label) || (!x.own && OUTSIDE_TAG.test(x.tag) && !/preferred (stock|shares?)|common (stock|shares?)/i.test(x.label))))) return no(NO_FIGURE);
  }
  if (!rows.length) return no(differ ? 'equity-totals-differ-without-a-row' : r.at('MinorityInterest') ? 'only-in-notes' : NONE);
  const given = rows.filter((x) => r.has(r.at(x.tag)) || !r.dash(x.tag, true));
  if (given.some((x) => r.at(x.tag) === null)) return no('two-values-in-one-filing');
  if (given.some((x) => r.at(x.tag) === undefined)) return no('printed-row-without-a-figure');
  if (!given.length) return differ ? no('rows-and-equity-totals-disagree') : { ...yes(0, rows[0].tag), dash: true };
  let counted = given.map((x) => ({ ...x, v: r.at(x.tag) }));
  // A total holds the rows right above it that add up to it; the last such total may hold them all.
  for (const t of [...counted]) {
    if (!counted.includes(t)) continue;
    const above = counted.slice(0, counted.indexOf(t));
    for (let from = above.length - 2, sum = above.length > 1 ? above[above.length - 1].v : 0; from >= 0; from--) { sum += above[from].v; if (t.v && close(sum, t.v, 0.0005)) { const held = above.slice(from); counted = counted.filter((x) => !held.includes(x)); break; } }
  }
  const total = counted.length > 2 && counted.find((x) => x.v && close(counted.reduce((n, y) => n + y.v, 0), 2 * x.v, 0.0005));
  if (total) counted = [total];
  // What stands inside the equity must be the difference of its two totals; what can be redeemed stands above them.
  const inside = counted.filter((x) => !/Redeemable|^TemporaryEquity/.test(x.tag) || /^Nonredeemable/.test(x.tag)).filter((x) => !/(?<!non-?)\bredeemable\b|mezzanine|temporary/i.test(x.label)), sum = (list) => list.reduce((n, x) => n + x.v, 0);
  const slack = apart === null ? 0 : Math.max(Math.abs(all) * 0.0005, 2);
  if (apart !== null && ![inside, counted].some((list) => Math.abs(sum(list) - apart) <= slack)) return no('rows-and-equity-totals-disagree');
  return yes(sum(counted), counted.map((x) => x.tag).join('+'));
}

/** Net income with the part of the outside owners. */
function netIncomeAll(r, minority) {
  const all = r.flow('ProfitLoss'), own = r.flow('NetIncomeLoss');
  if (r.has(all) && !(all === 0 && own)) return yes(all, 'ProfitLoss');
  if (all === null) return no('two-values-in-one-filing');
  if (!r.has(own)) return no(own === null ? 'two-values-in-one-filing' : 'not-reported');
  const theirs = ['NetIncomeLossAttributableToNoncontrollingInterest', 'NetIncomeLossAttributableToRedeemableNoncontrollingInterest', 'NetIncomeLossAttributableToNonredeemableNoncontrollingInterest', 'MinorityInterestInNetIncomeLossOfConsolidatedEntities'].map(r.flow);
  // Without outside owners anywhere in the report the two are one figure.
  if (theirs.every((v) => !v) && (minority.v === 0 || minority.reason === NONE)) return yes(own, 'NetIncomeLoss');
  return no('only-the-part-of-the-parent');
}

/**
 * All fields of this module for one filing and one year.
 * @param {object} r Reader of the filing for the year, as lib/sec-annual-history.js makes it.
 * @returns {Object<string, ({v: number, tag: string, dash?: boolean}|{reason: string})>} netIncomeAll, minorityInterest, acquisitions, dividendsPaid and sharesRepurchased.
 */
function ownerFields(r) {
  const minority = minorityInterest(r);
  return { netIncomeAll: netIncomeAll(r, minority), minorityInterest: minority, acquisitions: acquisitions(r), dividendsPaid: dividendsPaid(r, minority), sharesRepurchased: sharesRepurchased(r) };
}

const OWNER_TAGS = new Set([...ACQUIRES_TAG, ...DIVIDEND_TAG, ...REPURCHASE_TAG, ...EQUITY_ALL, ...EQUITY_OWN, 'MinorityInterest', 'RedeemableNoncontrollingInterestEquityCarryingAmount', 'PaymentsOfDividendsPreferredStockAndPreferenceStock', 'DividendsPreferredStockCash', 'AmortizationOfIntangibleAssets']);

module.exports = { ownerFields, isOwnerRow, OWNER_TAGS, NONE };
