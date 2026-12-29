'use strict';
/**
 * lib/sec-annual-owners.js: fields of lib/sec-annual-history.js about outside owners, bought businesses, dividends and repurchased shares, read from the printed rows of one report.
 * Pure functions. Each gets a reader of one filing for one year and returns { v, tag } or { reason }. The reason `not-on-the-statement` says that the statement is known and has no such
 * row; every other reason says that the amount is not known.
 */
const no = (reason) => ({ reason }), yes = (v, tag) => ({ v, tag });
const NONE = 'not-on-the-statement';
const close = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b));

const OUTSIDE = /non-?\s?controlling|\bminority\b/i;
const OUTSIDE_TAG = /^(MinorityInterest(In\w+)?|RedeemableNoncontrollingInterest\w*|OtherMinorityInterests|NoncontrollingInterestIn\w+|NonredeemableNoncontrollingInterest|\w+AttributableToNoncontrollingInterests?)$/;
/** Rows about outside owners that are not their equity: totals, what is owed to them or by them, and the equity without them. */
const NOT_THEIR_EQUITY = /^\W*total\b(?!.*attributable to (the )?(non|minor)).*(equity|capital|deficit|liabilit)|\bobligations?\b|\bmandatorily\b|\bliabilit|payable|\bdue (to|from)\b|distributions?\b|receivable|\bloans?\b|investments? in\b|\bbefore\b|\bexclud|net of (non|minor)|and (stock|share)holders|\band (total )?equity\b/i;
const EQUITY_ALL = ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest', 'LimitedLiabilityCompanyLlcMembersEquityIncludingPortionAttributableToNoncontrollingInterest'];
const EQUITY_OWN = ['StockholdersEquity', 'PartnersCapital', 'MembersEquity'];

const FINANCING = /^NetCashProvidedByUsedInFinancingActivities/, INVESTING = /^NetCashProvidedByUsedInInvestingActivities/, OPERATING = /^NetCashProvidedByUsedInOperatingActivities/;

const ACQUIRES = /\bacqui(sitions?|red?|res|ring)\b|\b(purchases?|payments?|cash paid) (of|for) (\w+ ){0,3}(business(es)?|compan(y|ies)|subsidiar(y|ies)|entit(y|ies))\b|\bbusiness (combinations?|purchases?)\b|\bmergers?\b|\bearn-?outs?\b|\bcontingent consideration\b/i;
const ACQUIRES_TAG = ['PaymentsToAcquireBusinessesNetOfCashAcquired', 'PaymentsToAcquireBusinessesGross', 'PaymentsForPreviousAcquisition', 'CashAcquiredFromAcquisition', 'PaymentsToAcquireBusinessesAndInterestInAffiliates', 'CashAcquiredInExcessOfPaymentsToAcquireBusiness'];
/** Bought things that are no business, and movements that are no payment for one. */
const NO_BUSINESS = /propert|equipment|real estate|\bland\b|\bvessels?\b|aircraft|intangible|licen[sc]|patent|software|\bcontent\b|customer|contract|in-process|IPR|\bloans?\b|securities|\bnotes?\b|\bleas|\b(oil|gas|mineral|mining)\b|hotel|building|treasury|(common|preferred|capital) (stock|shares?)|\bshares\b|non-?\s?controlling|minority|non-?cash|foreclos|deposits?\b|\bcosts?\b|escrow|trusts?\b|\bfixed assets\b|capital assets|\basset acquisitions?\b|\bacquisitions? of assets?\b|premises|branch|policies|insurance|servicing|royalt|timber|crypto|digital|rental|facilit|plants?\b|water rights|portfolio|receivable|inventor|products?\b|technolog|trademark|brand|franchise|investments?\b|affiliate|joint venture|equity method|interests?\b|store|clinic|film|music|catalog|expenses?\b|discontinued|pre-?acquisition|liabilit|\bassets?\b|\bbonds?\b|\bMSRs?\b|derivative|currency|capital expenditures|dispos|housing|\bhomes?\b|construction|exploration|research|goodwill|working capital|prior to|\badvances?\b/i;
/** A business named together with something else, or bought and sold businesses in one row. */
const WITH_OTHERS = /\b(business(es)?|companies|acquisitions?(?! of\b)( (of|net of) (business(es)?|companies|subsidiar(y|ies)|cash)\b)?)\b[^()]*(\band\b|&|,)\s*((other|related|purchases? of|payments? for|acquisitions? of|investments? in|net|increase in) )*(investments?|assets?|intangible|propert|equipment|affiliat|joint venture|interests?|equity|licen|real estate|securities|loans?|technolog|customer|goodwill)|\b(investments?|intangibles?|affiliates?|joint ventures?|capital expenditures|licen[sc]es)\b[^()]*(\band\b|&|,)\s*((?!propert|equip|real|land|oil|of\b)\w+ ){0,2}(acquisitions?|businesses|business)\b(?! of (propert|real|land|intangible))|\bacquisitions?\b.*\b(divestitures?|dispos(als?|itions?))|\b(divestitures?|dispos(als?|itions?))\b.*\bacquisitions?|\bproceeds\b.*\bacquisitions?\b.*\bnet\b|\b(acquisitions?|business(es)?|acquired)\b.*(\band|&|,) other( investing| activit| net|\W*$)/i;
const ONLY_PROPERTY = /^(?!.*\b(business(es)?|companies|subsidiar(y|ies)|net of cash)\b).*(\bacquisitions? of|\bacquired).*\b(propert(y|ies)|premises|equipment|real estate|fixed assets|intangibles?)\b/i;
const RECEIPT = /^\W*(\w+ )?cash\b.{0,40}\b(acquired|received|assumed|obtained)\b|\bcash (acquired|received|assumed|obtained)\b/i, NET_OF_CASH = /\b(net|less|excluding|excess) (of )?.{0,12}cash\b|\bnet cash (paid|used)\b|\bpaid\b/i, CASH_FIRST = /^\W*((restricted|segregated|net|unrestricted) )?cash( and [\w ]{4,30})? (acquired|received|assumed|obtained)\b/i;
/** A name with both directions: which of them the amount means does not show. */
const BOTH_WAYS = /\((paid|used|payments?|outflows?|received|provided|acquired)\b[^)]*\)/i;

/** Usual tags of rows that are no payment, or of money that comes in. */
const NO_PAYMENT_TAG = /^(Proceeds|IncreaseDecrease|IncomeLoss|GainLoss|GainsLosses|Repayments|Depreciation|Impairment|StockIssued|Noncash|InterestPaid|IncomeTaxes)/;

const DIVIDEND = /\bdividends?\b|\bdistributions?\b/i;
const DIVIDEND_TAG = ['PaymentsOfDividendsCommonStock', 'PaymentsOfDividends', 'PaymentsOfOrdinaryDividends', 'PaymentsOfCapitalDistribution', 'DistributionMadeToLimitedPartnerCashDistributionsPaid', 'DistributionMadeToLimitedLiabilityCompanyLLCMemberCashDistributionsPaid'];
const NO_DIVIDEND_TAG = /Minority|Noncontrolling|EquityMethod|^Proceeds|^IncreaseDecrease|DividendsPayable|StockIssued|^IncomeLoss/;
/** Dividends to others than the common shareholders, and rows that pay none. */
const OTHER_DIVIDEND = /non-?\s?controlling|minority|\bsubsidiar|joint venture|operating partnership|\bOP units?\b|received|reinvest(ment|ed)? (plan|program|proceeds)|\bproceeds\b|payable|declared(?! and paid)|accrued(?! and paid)|\bnon-?cash\b|\bfrom\b|\bissu(ed|ance)\b|^(?!.*(dividends?|distributions?) (paid )?and\b).*\b(dividend|distribution) equivalents?\b|\btax distributions?\b|\bLLC (members?|unit)|spin-?off|split-?off|separation|\bdiscontinued\b|pre-?IPO|offering|compensation|\bappreciation\b|incentive distribution|\bin kind\b|(?<!(common|ordinary|capital) )\bstock dividends?\b(?! paid)/i;
const PREFERRED = /preferred|preference|\bpreferential\b|\bseries [a-z0-9]\b/i, COMMON = /\bcommon\b|ordinary|\bclass [ab]\b|shareholders|stockholders/i;

const REPURCHASE = /\brepurchas|\btreasury (stock|shares?|units?)\b|\bbuy-?backs?\b|\b(purchases?|acquisitions?|redemptions?|retirements?|reacquisition|reacquired|acquired|purchased|redeemed|retired) (and \w+ )?(of |for )?(\w+[ -]){0,5}(common|ordinary|class [a-c]|company'?s own|own|outstanding|capital) ?(stock|shares?|units?)\b|\b(common|ordinary) (stock|shares?|units?) (re)?(purchase[ds]?|acquired|redeemed|retired|redemptions?)\b/i;
const REPURCHASE_TAG = ['PaymentsForRepurchaseOfCommonStock', 'PaymentsForRepurchaseOfEquity', 'PaymentsForRepurchaseOfOtherEquity'];
const OTHER_REPURCHASE = /preferred|preference|warrants?\W*$|\boptions?\W*$|\bnotes?\b|debentures?|\bdebt\b|\bsenior\b|\bbonds?\b|\bloans?\b|non-?\s?controlling|minority|operating partnership|\bOP units?\b|\bsubsidiar|agreements? to repurchase|repurchase agreements?|under repurchase|\bsales?\b|\bproceeds\b|\bissu(ed|ances?)\b(?! (and|or) outstanding)|reissu|deposits?\b|mortgage|securities (sold|loaned)|\bassets\b|payable|accrued|\bunsettled\b|\bnon-?cash\b|discontinued|receivable|\bcosts?\b|convertible|\bstock appreciation/i;
const TAXED = /\bwith-?h(e|o)ld|(?<!excise )\btax(es)?\b(?! on (share |stock )?(re|buy))/i, MERELY_WITHHELD = /\b(repurchase|purchase|acqui|redemption|retirement|treasury|buy-?back|cancell?ation|surrender|tendered)\w*\b.*\b(for|to (satisfy|cover|pay|settle|fund)|related to|relating to|in connection with|upon|from|due to|on)\b.*(\bwith-?h(e|o)ld|\btax)|\bwithh(e|o)ld\w*\b.*\b(repurchase|treasury|acquired)|\bnet (share )?settle/i;
const ALSO_WITHHELD = /(\band\b|&|includ|,|\/).*(\bwith-?h(e|o)ld|\btax)|\btax.*\band\b.*repurchas/i;
const NET_OF_ISSUES = /\b(issu\w*|sales?|proceeds|exercises?)\b.*(\bnet of\b.*(purchas|buy-?back)|\((re)?purchas|\/ ?\(?(re)?purchas)|(purchas|buy-?back).*(\bnet of\b.*(issu|sales?|proceeds)|\((issu|sales?|proceeds)|\bissuances?\W+net\b|\) (issu|sales?|proceeds))|\bnet (issu\w*|sales?)\b.*purchas|\btreasury (stock|shares?) (activity|transactions)|\band (share |stock )?(repurchases|buy-?backs)\W*(net)?$/i;
const NO_REPURCHASE = /purchase (plan|agreements?|contracts?|rights?)|repurchase (agreements?|options?|contracts?|transactions?|obligations?)|agreements? to repurchase|securities to repurchase|issuance costs|excise tax(es)? on|^\W*(proceeds|issuances?)\b(?!.*(\bnet\b|\().*purchas)/i;

/**
 * Whether a printed row matters to the fields of this module.
 * @param {string} statement BS, IS, CI or CF. @param {string} tag Tag of the row. @param {boolean} own Whether it is a tag of the filer's own. @param {string} label Printed label.
 * @returns {boolean} true when the row must be handed on.
 */
function isOwnerRow(statement, tag, own, label) {
  if (statement === 'BS') return OUTSIDE.test(label) || (!own && OUTSIDE_TAG.test(tag)) || EQUITY_ALL.includes(tag) || EQUITY_OWN.includes(tag);
  if (statement !== 'CF') return false;
  return FINANCING.test(tag) || [...ACQUIRES_TAG, ...DIVIDEND_TAG, ...REPURCHASE_TAG].includes(tag) || ACQUIRES.test(label) || DIVIDEND.test(label) || REPURCHASE.test(label);
}

/** The rows of the part of the cash flow statement that ends in a total, each tag once: from the total before it on; null where no such total is printed. */
function part(r, to) {
  const all = r.every('CF'), totals = all.filter((x) => [OPERATING, INVESTING, FINANCING].some((re) => re.test(x.tag)) && !/Discontinued/.test(x.tag)), seen = new Set();
  const end = Math.min(...totals.filter((x) => to.test(x.tag)).map((x) => x.line)), start = Math.max(...totals.filter((x) => x.line < end && !to.test(x.tag)).map((x) => x.line));
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return all.filter((x) => x.line > start && x.line < end && !seen.has(x.tag) && seen.add(x.tag) && !r.silent(x.tag));
}

/** Adds up the counted rows of a part. `kindOf` says of a row: 1 counts, -1 is a receipt, null has nothing to do with the field, a word is the reason that empties it. */
function added(r, rows, kindOf, usual) {
  if (!r.known.CF) return no(usual.some((t) => r.has(r.flow(t))) ? 'statement-rows-unknown' : 'not-reported');
  // Without the total of its part a statement still shows that it has no such row.
  if (!rows && r.every('CF').some((x) => kindOf(x) !== null)) return no('part-of-the-statement-not-shown');
  // A tag called "proceeds (payments)" counts receipts as positive, whatever the label says; whether the filer keeps to that does not show.
  const found = (rows || []).map((x) => ({ ...x, kind: kindOf(x), v: r.flow(x.tag) })).filter((x) => x.kind !== null).map((x) => (typeof x.kind === 'number' && /^Proceeds\w*Payment/.test(x.tag) ? { ...x, kind: 'direction-of-the-payment-not-shown' } : x));
  if (!found.length) return no(usual.some((t) => r.has(r.flow(t)) && r.flow(t) !== 0 && !r.every('CF').some((x) => x.tag === t)) ? 'only-in-notes' : NONE);
  const given = found.filter((x) => r.has(x.v) || !r.dash(x.tag, false, true));
  // A mixed row matters only in a year in which it has an amount.
  const mixed = given.find((x) => typeof x.kind === 'string' && x.v !== 0);
  if (mixed) return no(r.has(mixed.v) ? mixed.kind : 'printed-row-without-a-figure');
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

/** Cash paid for businesses in the investing part, less the cash that came with them. */
function acquisitions(r) {
  const kind = ({ tag, own, label }) => {
    const usual = ACQUIRES_TAG.includes(tag);
    if (!usual && !ACQUIRES.test(label)) return null;
    if (!usual && !own && NO_PAYMENT_TAG.test(tag)) return null;
    if (WITH_OTHERS.test(label) && !ONLY_PROPERTY.test(label)) return 'together-with-other-purchases';
    const received = CASH_FIRST.test(label) || (RECEIPT.test(label) && !NET_OF_CASH.test(label));
    if (!usual && (NO_BUSINESS.test(label) || /\bsales?\b|proceeds/i.test(label))) return null;
    if (usual && NO_BUSINESS.test(label) && !/business|compan(y|ies)|subsidiar|\bcash\b.{0,20}\bacquired\b|entit(y|ies)|contingent consideration|earn-?out/i.test(label)) return 'label-and-tag-disagree';
    if (BOTH_WAYS.test(label)) return usual && !/^CashAcquired/.test(tag) ? 1 : 'direction-of-the-payment-not-shown';
    if (!own && /^CashAcquired/.test(tag) !== received && (received || !/^CashAcquired/.test(tag) || NET_OF_CASH.test(label))) return 'label-and-tag-disagree';
    return received || (!own && /^CashAcquired/.test(tag)) ? -1 : 1;
  };
  return added(r, part(r, INVESTING), kind, ACQUIRES_TAG);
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
  const kind = ({ tag, own, label }) => {
    const usual = DIVIDEND_TAG.includes(tag);
    if (!usual && (!DIVIDEND.test(label) || (!own && (NO_DIVIDEND_TAG.test(tag) || NO_PAYMENT_TAG.test(tag))))) return null;
    if (OTHER_DIVIDEND.test(label)) return null;
    if (REPURCHASE.test(label)) return 'together-with-repurchased-shares';
    if (PREFERRED.test(label) && !/\bcommon\b|ordinary/i.test(label)) return null;
    if (/preferred|preference/i.test(label)) return 'together-with-preferred-dividends';
    // A tag for preferred dividends on a row that does not say so: of whom the shareholders are, only a row beside it tells.
    if (!own && /Preferred/.test(tag)) return (rows || []).some((x) => x.tag !== tag && DIVIDEND_TAG.includes(x.tag)) ? null : 'label-and-tag-disagree';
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
  const kind = ({ tag, own, label }) => {
    const usual = REPURCHASE_TAG.includes(tag);
    if (!usual && (!REPURCHASE.test(label) || (!own && NO_PAYMENT_TAG.test(tag)) || /Withholding|Warrants|Preferred|Noncontrolling|Minority|Debt|Agreements/.test(tag))) return null;
    if (NO_REPURCHASE.test(label)) return null;
    if (TAXED.test(label) && MERELY_WITHHELD.test(label) && !/\brepurchases? (program|under)|\band (shares |stock |payments? |taxes )?(withh|tax)/i.test(label)) return null;
    if (TAXED.test(label)) return REPURCHASE.test(label) && ALSO_WITHHELD.test(label) ? 'together-with-withheld-taxes' : null;
    if (/\bcommon\b|ordinary|treasury/i.test(label) && /(\band\b|&|,|\/)\s*(\w+ )?(warrants?|preferred|options?|noncontrolling|units)\b|\b(warrants?|preferred( stock| shares)?|options?)\s*(\band\b|&|\/)/i.test(label)) return 'together-with-other-securities';
    if (NET_OF_ISSUES.test(label)) return usual || REPURCHASE.test(label) ? 'only-net-of-issues' : null;
    if (OTHER_REPURCHASE.test(label)) return null;
    if (shares && /\bunits?\b/i.test(label) && !/\b(stock|shares?)\b/i.test(label)) { units ||= r.flow(tag) !== 0 && !r.dash(tag, false, true); return null; }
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
  const sheet = r.every('BS').sort((a, b) => a.line - b.line), top = sheet.find((x) => x.tag === 'Assets')?.line ?? -1, last = sheet.find((x) => x.tag === 'LiabilitiesAndStockholdersEquity' && x.line > top)?.line ?? Infinity, seen = new Set();
  const rows = sheet.filter((x) => x.line > top && x.line < last && !EQUITY_ALL.includes(x.tag) && !EQUITY_OWN.includes(x.tag) && !NOT_THEIR_EQUITY.test(x.label)
    && (OUTSIDE.test(x.label) || (!x.own && OUTSIDE_TAG.test(x.tag) && !/preferred (stock|shares?)|common (stock|shares?)/i.test(x.label))) && !r.silent(x.tag) && !seen.has(x.tag) && seen.add(x.tag));
  const apart = r.has(all) && r.has(own) ? all - own : null, differ = apart !== null && Math.abs(apart) > Math.abs(all) * 0.0005;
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
