'use strict';
/**
 * lib/official-ratios.js: the ratios with a price for the run on official company figures (W17 switch, lib/official-only.js).
 *
 * The market value of a record is the value of its listed common stock (every class on the cover x its own price), marketCap.label says so. What the whole
 * equity is worth, with other owners and preferred stock, is a field of its own, equityValue: empty with its reason until every claim is proven.
 * P/S = full value of the equity / revenue of twelve months, because the revenue is that of the whole group.
 * P/E = price / diluted earnings per share of twelve months as printed in the filings. Per share and not market value / net income, because
 * the printed figure already leaves out preferred dividends and the part of other owners. Twelve months are the year of the newest 10-K,
 * or year + months since - the same months a year before, which is the sum of the four quarters. That sum needs one share basis: a split
 * restates the months a year before but not the year. So the diluted shares printed beside each part are compared, and those behind the
 * market value with them.
 * EV/sales = (market value + net debt + the claims of other owners and of preferred stock on the balance sheet) / revenue of twelve months, a convention with a
 * name of its own (EV_NAME), because those claims stand in it at book value. So it needs the value of the listed stock and not the full value, and a balance
 * sheet that adds up with the rows found: a missing row is no zero (units verdict of 28.12.2026, A2 and A3). A firm with a class that has no price has no
 * market value, so neither ratio; the P/E stays where the listed shares are those behind the earnings per share.
 * Dividend yield = regular dividends declared per share in four quarters / price. Like the P/E it is a figure of one class and needs no value of the firm.
 * A figure that cannot be proven stays empty with a reason; nothing here reads a figure of the vendor.
 */
const { unitOf } = require('./sec-later-filings.js');
const CONTINUING = 'IncomeLossFromContinuingOperationsPerDilutedShare'; // the only per-share row of a firm that has nothing sold
const EPS = ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted', CONTINUING];
const NET = ['NetIncomeLossAvailableToCommonStockholdersDiluted', 'NetIncomeLossAvailableToCommonStockholdersBasic', 'NetIncomeLoss', 'ProfitLoss'];
const SHARES = ['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'];
const SOLD = ['IncomeLossFromDiscontinuedOperationsNetOfTax', 'IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity'];
const DAY = 86400000;
const NEAR = 4;             // days between two period ends that mean the same day
const OVERLAP_APART = 1.08; // the year and the months out of it: largest ratio between their share counts
const SINCE_APART = 1.4;    // the months since and the same months before: issues and buybacks may move them, a 3-for-2 split may not
const VALUE_APART = 1.25;   // largest ratio between the shares behind the market value and behind the earnings per share
const DIVIDEND_AGE = 200;   // days from the last of the four quarters to the price
const REBASED = 0.045;       // the price of the store day may be this far from its close in today's price series: dividends move that series back, a split by more
const PRICE_STEP = 1.4;     // largest step of a price between the day of the store and the day of the run
const SMALL_SPLITS = [4 / 5, 3 / 4], SPLIT_NEAR = 0.015; // a price that fell by exactly a 5-for-4 or 4-for-3 split while its series is not recalculated yet
const ROUNDING = 0.03;      // the earnings per share are printed to the cent; their rounding may move the sum by this share at most
const SOLD_SHARE = 0.05;    // a sold business may make up this share of the net income at most

const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const near = (a, b) => Math.abs(days(a, b)) <= NEAR;
const empty = (reason) => ({ value: null, reason });

/** Newest filed figure of a period. @param {object} facts companyfacts of SEC. @param {string[]} concepts In order of preference. @param {string} unit SEC unit. @param {string} start First day. @param {string} end Last day. @param {string} asOf Data day. @param {string} [accn] Only from this filing. @returns {?object} The fact with its concept, or null. */
function factOf(facts, concepts, unit, start, end, asOf, accn) {
  for (const concept of concepts) {
    const hits = (facts?.facts?.['us-gaap']?.[concept]?.units?.[unit] || []).filter((f) => f.start && f.filed <= asOf && near(f.start, start) && near(f.end, end) && Number.isFinite(f.val) && (!accn || f.accn === accn));
    if (hits.length) return { ...hits.sort((a, b) => (a.filed < b.filed ? 1 : -1))[0], concept };
  }
  return null;
}

/** The periods whose sum is twelve months up to a day: [{start, end, sign}], or null. */
function twelveMonths(facts, end, asOf) {
  const rows = EPS.flatMap((c) => facts?.facts?.['us-gaap']?.[c]?.units?.['USD/shares'] || []).filter((f) => f.start && f.filed <= asOf);
  const long = (f) => days(f.start, f.end) + 1, isYear = (f) => long(f) >= 350 && long(f) <= 380;
  const year = rows.find((f) => isYear(f) && near(f.end, end));
  if (year) return [{ start: year.start, end: year.end, sign: 1 }];
  const before = rows.filter((f) => isYear(f) && f.end < end && days(f.end, end) < 330).sort((a, b) => (a.end < b.end ? 1 : -1))[0];
  if (!before) return null;
  const since = rows.find((f) => near(f.end, end) && Math.abs(days(before.end, f.start) - 1) <= NEAR);
  if (!since) return null;
  const old = rows.find((f) => Math.abs(days(f.start, since.start) - 365) <= 8 && Math.abs(days(f.end, since.end) - 365) <= 8 && Math.abs(long(f) - long(since)) <= 8 && near(f.start, before.start));
  return old ? [{ start: before.start, end: before.end, sign: 1 }, { start: since.start, end: since.end, sign: 1 }, { start: old.start, end: old.end, sign: -1 }] : null;
}

/**
 * Diluted earnings per share of the twelve months up to the newest report.
 * @param {?object} facts companyfacts of SEC for the firm.
 * @param {{end: string, asOf: string}} at End of the newest report and data day.
 * @returns {{value: number|null, reason?: string, net?: number|null, profit?: number|null, most?: number, shares?: number, start?: string, end?: string, accns?: string[], derivation?: string}} The figure or why there is none.
 *   net: income behind the earnings per share, null when the parts print it under different concepts; profit: net income of the firm before the claims
 *   taken off for the common stock, null when no row of it stands in every part;
 *   common: income available to the common stock out of one row that stands in every part, or null;
 *   most: the largest twelve-month sum the printed rows can give, whatever name each part uses.
 */
function epsTwelveMonths(facts, { end, asOf }) {
  if (!facts) return empty('no-company-facts');
  const parts = twelveMonths(facts, end, asOf);
  if (!parts) return empty('no-twelve-months-of-earnings-per-share');
  let value = 0, sold = 0, net = 0, continuing = false;
  const counts = [], accns = new Set(), filed = [], concepts = new Set(), from = [], incomes = [];
  for (const p of parts) {
    const at = (concepts, unit) => factOf(facts, concepts, unit, p.start, p.end, asOf);
    const eps = at(EPS, 'USD/shares'), income = at(NET, 'USD'), shares = at(SHARES, 'shares');
    if (!eps || !income || !(shares?.val > 0)) return empty('a-part-of-the-twelve-months-is-missing');
    // Printed in thousands by mistake, or the row of one class of several: income, earnings per share and shares have to belong together.
    if (Math.abs(eps.val) >= 0.05 && !(Math.abs(Math.log(Math.abs(income.val / eps.val) / shares.val)) <= Math.log(VALUE_APART))) return empty('earnings-per-share-do-not-fit-income-and-shares');
    if (Math.abs(eps.val) >= 0.05 && Math.sign(eps.val) !== Math.sign(income.val)) return empty('earnings-per-share-and-net-income-disagree');
    counts.push(shares.val); continuing ||= eps.concept === CONTINUING;
    value += p.sign * eps.val; net += p.sign * income.val; sold += p.sign * (at(SOLD, 'USD')?.val ?? 0);
    accns.add(eps.accn); from.push(eps.accn); incomes.push(income.val); concepts.add(income.concept); filed.push(eps.filed);
  }
  const apart = (a, b) => Math.max(a, b) / Math.min(a, b), [year, since, before] = counts;
  if (counts.length === 3 && (apart(year, before) > OVERLAP_APART || apart(since, before) > SINCE_APART)) return empty('number-of-shares-moved');
  value = Math.round(value * 1e4) / 1e4;
  if (concepts.size > 1) net = null; // a sum of two concepts stands in no filing
  // Out of the filings of the earnings per share: a proxy statement repeats the net income of the year later, some in the wrong unit.
  const total = (concept) => parts.reduce((n, p, i) => { const f = n === null ? null : factOf(facts, [concept], 'USD', p.start, p.end, asOf, from[i]); return f ? n + p.sign * f.val : null; }, 0);
  const profit = total('NetIncomeLoss') ?? total('ProfitLoss'), common = total(NET[0]) ?? total(NET[1]);
  // Where no row stands in every part: the most any mix of the printed rows gives. Below zero it is a loss under every name.
  const rows = (p, i) => NET.map((c) => factOf(facts, [c], 'USD', p.start, p.end, asOf, from[i])?.val).concat(incomes[i]).filter(Number.isFinite);
  const most = parts.reduce((n, p, i) => n + (p.sign > 0 ? Math.max(...rows(p, i)) : -Math.min(...rows(p, i))), 0);
  if (Math.abs(sold) > (continuing ? 0 : SOLD_SHARE * Math.abs(net ?? profit ?? 0))) return empty('net-income-holds-a-sold-business');
  if (value > 0 && parts.length * 0.005 / value > ROUNDING) return empty('rounding-uncertainty-too-large');
  return { value, net, profit, common, most, shares: since ?? year, start: parts.length === 1 ? parts[0].start : parts[2].end, end, accns: [...accns], filed: filed.sort().at(-1), derivation: parts.length === 1 ? 'printed-year' : 'year-plus-months-since-less-months-before' };
}

// Claims on the firm beside its common stock and its debt. Of a group the first printed row counts; the rows of a group are totals of each other.
const OTHERS = ['MinorityInterest', 'NonredeemableNoncontrollingInterest', 'OtherMinorityInterests', 'MinorityInterestInJointVentures'];
const PREFERRED = ['PreferredStockValue', 'PreferredStockValueOutstanding', 'PreferredStockIncludingAdditionalPaidInCapitalNetOfDiscount', 'PreferredStockIncludingAdditionalPaidInCapital', 'PreferredUnitsPreferredPartnersCapitalAccounts'];
// Between debt and equity: one total, or the redeemable part of other owners (one row or its classes) and the owners' own redeemable stock.
const REDEEMABLE = 'TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests', REDEEMABLE_OWN = 'TemporaryEquityCarryingAmountAttributableToParent';
const REDEEMABLE_OTHERS = 'RedeemableNoncontrollingInterestEquityCarryingAmount', REDEEMABLE_CLASSES = ['Common', 'Preferred', 'Other'].map((c) => `RedeemableNoncontrollingInterestEquity${c}CarryingAmount`);
// The same claims at another value: a sign that they exist, no amount to count.
const REDEEMABLE_SIGN = /^(?:RedeemableNoncontrollingInterestEquity\w*(?:FairValue|RedemptionValue)|TemporaryEquity(?:LiquidationPreference|AggregateAmountOfRedemptionRequirement|RedemptionValue)|ConvertiblePreferredStockNonredeemableOrRedeemable\w*Value)$/;

const EQUITY_ALL = ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest', 'LimitedLiabilityCompanyLlcMembersEquityIncludingPortionAttributableToNoncontrollingInterest'];
const EQUITY_OWN = ['StockholdersEquity', 'PartnersCapital', 'MembersEquity'];

/**
 * Part of other owners and preferred stock on a balance sheet.
 * @param {?object} facts companyfacts of SEC for the firm.
 * @param {{end: string, asOf: string}} at Day of the balance sheet and data day.
 * @returns {{value: number, gap: number, end: string, concepts: string[], closed: boolean, alone: boolean, open?: string}} Zero when the firm prints none; gap: claims the balance sheet shows without a row
 *   that says how large they are; closed: total, debt and equity are all printed and add up with the rows found, to one printed unit at most; alone: closed exactly with the equity of the firm's own holders,
 *   and no row of another claim holds an amount; open: a claim the sheet names without an amount (a key of WHY).
 */
function otherClaims(facts, { end, asOf }) {
  const at = (concept, unit = 'USD') => (facts?.facts?.['us-gaap']?.[concept]?.units?.[unit] || []).filter((f) => !f.start && f.end === end && f.filed <= asOf && Number.isFinite(f.val)).sort((a, b) => (a.filed < b.filed ? 1 : -1))[0];
  const first = (group) => group.map((concept) => ({ concept, fact: at(concept) })).find((r) => r.fact);
  const row = (concept) => { const fact = at(concept); return fact ? { concept, fact } : undefined; };
  const others = first(OTHERS), preferred = first(PREFERRED), all = first(EQUITY_ALL), own = first(EQUITY_OWN), sum = (list) => list.reduce((n, r) => n + r.fact.val, 0);
  let gap = all && own ? Math.abs(all.fact.val - own.fact.val - (others?.fact.val ?? 0)) : 0;
  const total = row(REDEEMABLE), part = row(REDEEMABLE_OTHERS), parts = part ? [part] : REDEEMABLE_CLASSES.map(row).filter(Boolean), mine = row(REDEEMABLE_OWN);
  // The own row beside the one of the others is either the same amount under two names or a second claim.
  const same = parts.length && mine && Math.abs(sum(parts) - mine.fact.val) <= 0.01 * Math.max(sum(parts), mine.fact.val);
  const halves = [at('LiabilitiesCurrent'), at('LiabilitiesNoncurrent')], between = total ? [total] : same ? parts : [...parts, mine].filter(Boolean), assets = at('LiabilitiesAndStockholdersEquity') ?? at('Assets');
  // Total liabilities, or their two printed parts; whether they are all of them shows in the sum.
  const debt = at('Liabilities') ?? (halves.every(Boolean) ? { val: halves[0].val + halves[1].val } : undefined), equity = all ? all.fact.val : own ? own.fact.val + (others?.fact.val ?? 0) : null;
  const left = assets && debt && equity !== null ? Math.abs(assets.val - debt.val - equity - sum(between)) : null, unit = left === null ? 0 : unitOf([assets.val, debt.val, equity]);
  // Two parts that do not add up are no total of the liabilities.
  const added = left !== null && (at('Liabilities') !== undefined || left <= unit);
  // What the sum of the balance sheet leaves between debt and equity has to be these rows.
  if (added) gap += left;
  else if (!(sum(between) > 0)) gap += Math.max(0, ...Object.keys(facts?.facts?.['us-gaap'] || {}).filter((c) => REDEEMABLE_SIGN.test(c)).map((c) => at(c)?.val ?? 0));
  else if (between.length > 1 && mine) gap += Math.min(sum(parts), mine.fact.val);
  const rows = [others, ...between, preferred].filter(Boolean);
  // Preferred shares are outstanding, but their row stands at zero, is missing, or holds the par value alone: Marvell carries 2.0 million of them at 0.0.
  const amount = preferred?.fact.val ?? 0, count = (at('PreferredStockSharesOutstanding', 'shares') ?? at('PreferredStockSharesIssued', 'shares'))?.val ?? 0, par = at('PreferredStockParOrStatedValuePerShare', 'USD/shares')?.val ?? 0;
  const open = count > 0 && (!(amount > 0) || (amount <= count * par * 1.01 && at('PreferredStockLiquidationPreferenceValue')?.val > amount * 1.01));
  return { value: sum(rows), gap, end, concepts: rows.map((r) => r.concept), closed: added && gap <= unit, alone: added && !!own && gap === 0 && !open && rows.every((r) => r.fact.val === 0), ...(open && { open: 'preferred-stock-without-an-amount' }) };
}

const EV_NAME = 'EV/Umsatz mit Fremd- und Vorzugsanteilen zu Bilanzwerten', LISTED = 'Börsenwert der notierten Stammaktien', WHOLE = 'Vollständiger Eigenkapital-Vergleichswert';
// Which result of claimsProof() proves that the listed stock is the whole equity. None: that no other claim is named proves nothing, and whether a balance
// sheet that adds up with the holders' own equity alone does ('sheet-adds-up') is an open question of method (28.12.2026).
const PROVES_ALL = new Set();

/**
 * What a balance sheet says about claims beside the common stock.
 * @param {?object} claims Result of otherClaims.
 * @returns {string} 'other-claims-shown', 'sheet-adds-up' or 'not-proven'.
 */
function claimsProof(claims) {
  if (claims?.alone === true) return 'sheet-adds-up';
  return claims?.open || (claims?.concepts?.length && claims.value !== 0) ? 'other-claims-shown' : 'not-proven';
}

/**
 * The full value of the equity: every claim on the group behind its revenue, without debt.
 * @param {object} snapshot Official record. @param {?object} claims Result of otherClaims for the newest balance sheet.
 * @returns {{value: number|null, reason?: string}} The value of the listed stock where nothing else is proven to exist, else empty with a key of WHY.
 */
function equityValue(snapshot, claims) {
  const value = snapshot.marketCap?.value;
  if (!(value > 0)) return empty(noValue(snapshot));
  const proof = claims?.end === snapshot.meta?.mostRecentQuarter?.slice(0, 10) ? claimsProof(claims) : 'not-proven';
  return PROVES_ALL.has(proof) ? { value } : empty(proof === 'other-claims-shown' ? proof : 'claims-not-proven');
}

/**
 * Enterprise value / sales of a record.
 * @param {object} snapshot Official record. @param {?object} cash Row of the official cash and balance file. @param {?object} claims Result of otherClaims for the same day.
 * @returns {{value: number|null, reason?: string}}
 */
function evSales(snapshot, cash, claims) {
  const none = noBase(snapshot), debt = cash?.netDebt, value = snapshot.marketCap?.value;
  if (none) return none;
  if (!cash) return empty('no-net-debt');
  if (cash.shares?.everyClassPriced !== true) return empty(cash.shares?.everyClassPriced === false ? 'a-class-without-a-price' : 'number-of-shares-unproven');
  if (!Number.isFinite(debt?.value) || debt.unit !== 'USD') return empty('no-net-debt');
  if (!claims || claims.end !== debt.end || snapshot.meta?.mostRecentQuarter?.slice(0, 10) !== debt.end) return empty('net-debt-of-another-day');
  // A missing row is no zero: without the whole sum nobody knows what else stands between debt and the owners' equity.
  if (claims.open) return empty(claims.open);
  if (!claims.closed) return empty(claims.gap > 0 ? 'other-owners-unproven' : 'balance-sheet-does-not-close');
  const ev = value + debt.value + claims.value;
  // Units that count in the value by their right of exchange can be the other owners of the balance sheet: together they would count twice.
  if (claims.value > 0 && /right of exchange/.test(snapshot.marketCap.source)) return empty('other-owners-unproven');
  return ev > 0 ? { value: ev / snapshot.metrics.revenueTTM.value } : empty('enterprise-value-not-positive');
}

/**
 * Dividend yield of a record in percent. No declared dividend in the filings is no proof that the firm pays none.
 * @param {object} snapshot Official record. @param {?object} cash Row of the official cash and balance file. @param {?object} eps Result of epsTwelveMonths, for the share count.
 * @returns {{value: number|null, reason?: string}}
 */
function dividendYield(snapshot, cash, eps) {
  const row = cash?.dividends?.regularTtm, price = snapshot.price?.regularMarketPrice, value = snapshot.marketCap?.value;
  if (!(row?.value > 0) || row.unit !== 'USD/shares') return empty('no-declared-dividend');
  if (!(price > 0) || snapshot.price?.currencyUnit !== 'USD' || snapshot.meta?.tradingCurrency !== 'USD') return empty('no-price-in-the-currency-of-the-report');
  if (!(days(row.end, snapshot.marketCap?.asOf ?? '') <= DIVIDEND_AGE)) return empty('dividend-too-old');
  // Dividend and price of one class. Without a value of that class a split can be open; a split inside the four quarters is refused where the dividend is made.
  const doubt = classDoubt(snapshot, cash), printed = eps?.shares > 0 ? eps.shares : eps?.averageShares;
  if (doubt === 'not-read') return empty('cover-classes-not-read');
  if (doubt || !(value > 0) || !(printed > 0)) return empty('dividend-share-base-unproven');
  // Earnings per share are no part of the yield, a printed average number of shares is its check: it shows a split or a receipt for several shares.
  const apart = value / price / printed;
  if (apart > VALUE_APART || apart < 1 / VALUE_APART) return empty('dividend-share-base-unproven');
  return { value: row.value / price * 100, end: row.end };
}

/**
 * Brings the market value of a store of an earlier day to the price of the run day: value x price now / price then. The share count is
 * the one of the store; of several classes all move with the listing's own price, for the few days a store may be old. A split since then
 * is not in that share count. It shows in the price series, whose older closes are recalculated after a split: when the close of the
 * store day no longer fits the price of that day, or is missing, or the step is large or that of a small split, the value is withheld and
 * `heldFor` says why; an honest fall of a fifth or a quarter in these days is withheld with it.
 * @param {object} snapshot Official record with the price of the run day, changed in place.
 * @param {?number} then Price the market value rests on.
 * @param {string} day Day of the price now.
 * @param {?number} closeThen Close of the day of `then` in the price series of today.
 * @returns {void}
 */
function toPriceOfDay(snapshot, then, day, closeThen) {
  const whole = snapshot.marketCap?.value > 0, cap = whole ? snapshot.marketCap : snapshot.listedSharesValue, now = snapshot.price?.regularMarketPrice;
  if (!(cap?.value > 0)) return;
  const hold = (why) => { if (whole) cap.value = null; else delete snapshot.listedSharesValue; snapshot.marketCap.heldFor = why; };
  if (!(then > 0) || !(closeThen > 0) || !(now > 0)) { hold('no-price-of-both-days'); return; }
  if (Math.abs(Math.log(then / closeThen)) > REBASED) { hold('price-moved-like-a-split'); return; }
  if (now === then) return;
  const step = now / then;
  if (step > PRICE_STEP || step < 1 / PRICE_STEP || SMALL_SPLITS.some((r) => Math.abs(step / r - 1) <= SPLIT_NEAR)) { hold('price-moved-like-a-split'); return; }
  cap.value *= step; cap[whole ? 'asOf' : 'priceDay'] = day;
}

/** Why a record has no market value. @param {object} snapshot Official record. @returns {string} A key of WHY. */
const noValue = (snapshot) => snapshot.marketCap?.heldFor || (snapshot.listedSharesValue ? 'units-beside-the-cover' : 'no-market-value');

/** What P/S and EV/sales both need: a value of the listed stock and revenue. @param {object} snapshot Official record. @returns {?{value: null, reason: string}} What is missing, or null. */
function noBase(snapshot) {
  const revenue = snapshot.metrics?.revenueTTM?.value;
  if (!(snapshot.marketCap?.value > 0)) return empty(noValue(snapshot));
  if (!Number.isFinite(revenue)) return empty('no-revenue-of-twelve-months');
  return revenue > 0 ? null : empty('revenue-not-positive');
}

// Preferred dividends of a year under the two names filers use.
const PREFERRED_DIVIDENDS = ['PreferredStockDividendsIncomeStatementImpact', 'PreferredStockDividendsAndOtherAdjustments'];
const BASIC = ['EarningsPerShareBasic', 'EarningsPerShareBasicAndDiluted'], BASIC_SHARES = ['WeightedAverageNumberOfSharesOutstandingBasic', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'];
const ROUNDING_PART = 0.01; // of the net income: more rounding (half a cent per share, half a printed unit) could hide preferred dividends

/**
 * What of the profit and of the equity of the last fiscal year belongs to the common stock: the figures behind earnings yield and book value to price, which
 * are divided by the value of that stock. Derived from the units verdict (A2: every figure over its own claims), to be confirmed by the method.
 * The profit is the printed row of the income available to the common stock, or the net income (less the printed preferred dividends) that the basic
 * earnings per share give again. The equity is that of the firm's own holders less the preferred stock at its liquidation value; that there is none has to
 * be printed (a count of zero), or no count is printed and the equity rows add up without any.
 * @param {?object} facts Company facts of the SEC. @param {object} snapshot Official record. @param {string} asOf Nothing filed later counts.
 * @returns {{profit: object, equity: object}} Each {value, end} or {value: null, end, reason}.
 */
function commonHolders(facts, snapshot, asOf) {
  const g = facts?.facts?.['us-gaap'] || {}, a = snapshot.annual || {}, plain = (x) => (x && typeof x === 'object' ? x.value : x), dayOf = (x) => (typeof x === 'string' ? x.slice(0, 10) : null);
  const newest = (concepts, unit, fits) => { for (const c of concepts) { const hit = (g[c]?.units?.[unit] || []).filter((f) => fits(f) && f.filed <= asOf && /^10-[KQ]/.test(f.form || '') && Number.isFinite(f.val)).sort((p, q) => (p.filed < q.filed ? 1 : -1))[0]; if (hit) return hit.val; } return undefined; };
  const profitEnd = dayOf(a.annualNetIncomeEnds?.[0]), sheetEnd = dayOf(a.annualBalanceEnds?.[0]), net = plain(a.annualNetIncome?.[0]), own = a.annualBalance?.[0]?.totalEquity;
  const year = (concepts, unit = 'USD') => newest(concepts, unit, (f) => f.start && f.end === profitEnd && days(f.start, f.end) > 340 && days(f.start, f.end) < 380), at = (concepts, unit = 'USD') => newest(concepts, unit, (f) => !f.start && f.end === sheetEnd);
  const outside = () => [REDEEMABLE, REDEEMABLE_OWN, ...REDEEMABLE_CLASSES].some((c) => at([c]) > 0);
  const profit = () => {
    const printed = year(NET.slice(1, 2)), per = year(BASIC, 'USD/shares'), shares = year(BASIC_SHARES, 'shares'), dividends = year(PREFERRED_DIVIDENDS);
    if (printed !== undefined) return printed;
    if (!Number.isFinite(net) || !per || !(shares > 0)) return null;
    const rounding = 0.005 * shares + 0.5 * unitOf([net]) + 0.5 * unitOf([shares]) * Math.abs(per), near = (x) => Math.abs(x - per * shares) <= rounding, ties = (x) => rounding <= ROUNDING_PART * Math.abs(net) && near(x);
    // Coarse cents are enough where the sheet of that day shows that there is no preferred and no redeemable stock to take anything off for.
    if (near(net) && sheetEnd === profitEnd && equity() === own && !outside()) return net;
    return ties(net) ? net : dividends > 0 && ties(net - dividends) ? net - dividends : null;
  };
  const equity = () => {
    const count = at(['PreferredStockSharesOutstanding', 'PreferredStockSharesIssued'], 'shares'), row = at(PREFERRED), none = 'equity-of-the-common-holders-unproven', open = 'preferred-stock-without-a-liquidation-value';
    if (!Number.isFinite(own) || at(EQUITY_OWN) !== own) return none;
    if (count > 0 || row > 0) {
      const per = at(['PreferredStockLiquidationPreference'], 'USD/shares'), right = at(['PreferredStockLiquidationPreferenceValue']) ?? (count > 0 && per > 0 ? count * per : undefined);
      // Redeemable preferred stock stands outside of this equity. With no amount in its own row nobody can say which of the two it is.
      return !(right > 0) || right < 0.99 * (row ?? 0) || (!(row > 0) && outside()) ? open : own - right;
    }
    if (count === 0) return own;
    const paid = at(['AdditionalPaidInCapital', 'AdditionalPaidInCapitalCommonStock']), stock = at(['CommonStockValue', 'CommonStockValueOutstanding']), both = at(['CommonStocksIncludingAdditionalPaidInCapital']), kept = at(['RetainedEarningsAccumulatedDeficit']);
    const sum = (both ?? 0) + (stock ?? 0) + (paid ?? 0) + (kept ?? 0) + (at(['AccumulatedOtherComprehensiveIncomeLossNetOfTax']) ?? 0) - (at(['TreasuryStockValue', 'TreasuryStockCommonValue']) ?? 0);
    return kept !== undefined && (stock ?? both) !== undefined && Math.abs(sum - own) <= unitOf([own]) ? own : none;
  };
  const cell = (found, end, why) => (typeof found === 'number' ? { value: found, end } : { value: null, end, reason: found ?? why });
  return { profit: cell(profit(), profitEnd, 'profit-of-the-common-holders-unproven'), equity: cell(equity(), sheetEnd, 'equity-of-the-common-holders-unproven') };
}

/**
 * Newest printed average number of shares, for a firm whose earnings per share give no figure: it shows a split or a receipt for several shares as well.
 * @param {?object} facts Company facts of the SEC. @param {{end: string, asOf: string}} at End of the newest report and data day.
 * @returns {number|null} Diluted, else basic; the shortest period that ends with the report.
 */
function averageShares(facts, { end, asOf }) {
  for (const concept of [...SHARES, ...BASIC_SHARES]) {
    const hits = (facts?.facts?.['us-gaap']?.[concept]?.units?.shares || []).filter((f) => f.start && f.filed <= asOf && near(f.end, end) && f.val > 0);
    if (hits.length) return hits.sort((a, b) => days(a.start, a.end) - days(b.start, b.end) || (a.filed < b.filed ? 1 : -1))[0].val;
  }
  return null;
}

/** Price / sales of a record: the full value of the equity over the revenue. @param {object} snapshot Official record with `equityValue`. @returns {{value: number|null, reason?: string}} */
function priceSales(snapshot) {
  const none = noBase(snapshot), whole = snapshot.equityValue;
  if (none) return none;
  return whole?.value > 0 ? { value: whole.value / snapshot.metrics.revenueTTM.value } : empty(whole?.reason || 'claims-not-proven');
}

/**
 * Why negative earnings per share give no ratio. Only a net loss of the firm itself is called a loss: claims of others are taken off before the
 * earnings per share, and the diluted figure may be a loss where the net income is none. One row of the income available to the common stock that is
 * negative over all parts proves the loss per share. Without one row for all parts it is a loss only when every printed row says so.
 * @param {object} eps Result of epsTwelveMonths.
 * @returns {string} 'loss' or a key of WHY.
 */
function lossReason({ net, profit, common, most }) {
  // An entry of an older builder: nobody can say whether the firm made a loss.
  if ([net, profit, common, most].includes(undefined)) throw new Error('official-ratios: negative earnings per share without the income behind them; build eps.json again');
  if (profit < 0 || (profit === null && most < 0)) return 'loss';
  if (net > 0) return 'loss-per-share-beside-a-profit';
  if (!(common < 0) && (net === null || profit === null)) return 'income-under-different-names';
  return profit > 0 ? 'loss-per-share-after-deductions' : 'loss';
}

/**
 * Why a figure per share of the reports is not proven to be one of the share with this price. The proof: the cover names one class of common stock, and this
 * listing is it. A firm with several classes prints figures that no row assigns to a class, and near share counts do not assign them either.
 * @param {object} snapshot Official record. @param {?object} cash Row of the official cash and balance file, with the classes of the cover.
 * @returns {?('not-read'|'unproven')} Null with the proof; 'not-read' where nobody has the classes of the cover, which says nothing about the firm.
 */
function classDoubt(snapshot, cash) {
  const classes = cash?.shares?.classes, bare = (x) => String(x || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (!classes?.length) return 'not-read';
  return classes.length === 1 && (!classes[0].symbols?.length || classes[0].symbols.some((x) => bare(x) === bare(snapshot.meta?.ticker))) ? null : 'unproven';
}

/**
 * Price / earnings of a record: price and diluted earnings per share of one class. The full value of the equity is no part of it.
 * @param {object} snapshot Official record. @param {object} eps Result of epsTwelveMonths. @param {?object} cash Row of the official cash and balance file.
 * @returns {{value: number|null, reason?: string}} A loss gives no ratio.
 */
function priceEarnings(snapshot, eps, cash) {
  if (!Number.isFinite(eps?.value)) return empty(eps?.reason || 'no-earnings-per-share');
  const price = snapshot.price?.regularMarketPrice, currency = snapshot.price?.currencyUnit, value = snapshot.marketCap?.value, shares = value > 0 ? value / price : snapshot.listedSharesValue?.shares;
  if (!(price > 0) || currency !== 'USD' || snapshot.meta?.tradingCurrency !== 'USD') return empty('no-price-in-the-currency-of-the-report');
  if (eps.end !== snapshot.meta?.mostRecentQuarter?.slice(0, 10)) return empty('earnings-end-on-another-day');
  if (eps.value === 0) return empty('rounding-uncertainty-too-large');
  if (eps.value < 0) return empty(lossReason(eps));
  if (!(shares > 0)) return empty(noValue(snapshot));
  const doubt = classDoubt(snapshot, cash);
  if (doubt) return empty(doubt === 'not-read' ? 'cover-classes-not-read' : 'earnings-class-unproven');
  const apart = shares / eps.shares;
  // Not a proof, but a contradiction: a receipt for several shares, or a split between the report and the price.
  if (apart > VALUE_APART || apart < 1 / VALUE_APART) return empty('price-and-earnings-per-share-of-different-shares');
  return { value: price / eps.value };
}

// Why a ratio is empty, as the reader of the filter sees it. A loss needs no sentence: the filter has a state of its own for it.
const NOT_FOUR = 'in den Berichten der Firma der Gewinn je Aktie für vier volle Quartale fehlt', OTHER_SHARES = 'Kurs, Gewinn je Aktie und Aktienzahl in den Berichten nicht zusammenpassen';
const WHY = {
  'units-beside-the-cover': 'es neben den notierten Aktien der Firma weitere Anteile ohne Börsenkurs gibt und ihr ganzer Wert deshalb nicht belegt ist',
  'claims-not-proven': 'nicht belegt ist, dass der Börsenwert der notierten Stammaktien alle Anteile an der Firma umfasst. Der Umsatz gehört zur ganzen Firma',
  'other-claims-shown': 'laut Bilanz neben den notierten Stammaktien noch andere Anteile bestehen, zum Beispiel Vorzugsaktien oder Miteigentümer von Tochterfirmen, und ihr heutiger Wert nicht belegt ist',
  'no-market-value': 'die heutige Aktienzahl der Firma nicht aus ihren Berichten belegt ist', 'number-of-shares-unproven': 'die Aktienzahl der Firma aus ihren Berichten nicht eindeutig hervorgeht',
  'price-moved-like-a-split': 'der Kurs in den letzten Tagen so gesprungen ist, wie es auch ein Aktiensplit tut, und die neue Aktienzahl noch nicht belegt ist',
  'no-price-of-both-days': 'der Kurs für den Tag der letzten Auslesung oder für heute fehlt', 'a-class-without-a-price': 'es nicht für jede Aktienart der Firma einen Börsenkurs gibt',
  'loss-per-share-beside-a-profit': 'auf die Aktionäre ein Verlust je Aktie entfällt, obwohl die Firma in den letzten vier Quartalen insgesamt einen Gewinn ausweist',
  'income-under-different-names': 'die Berichte der Firma den Gewinn der letzten vier Quartale unterschiedlich abgrenzen und deshalb nicht sicher ist, ob je Aktie ein Gewinn oder ein Verlust bleibt',
  'loss-per-share-after-deductions': 'nach Abzügen, zum Beispiel für Vorzugsaktien oder andere Miteigentümer, ein Verlust je Aktie bleibt, obwohl die Firma in den letzten vier Quartalen einen Gewinn ausweist', 'no-revenue-of-twelve-months': 'der Umsatz der letzten vier Quartale nicht vollständig in den Berichten steht',
  'revenue-not-positive': 'der Umsatz der letzten vier Quartale nicht über null liegt', 'no-company-facts': NOT_FOUR, 'no-newest-report': NOT_FOUR, 'no-earnings-per-share': NOT_FOUR,
  'no-twelve-months-of-earnings-per-share': NOT_FOUR, 'a-part-of-the-twelve-months-is-missing': NOT_FOUR, 'earnings-per-share-do-not-fit-income-and-shares': OTHER_SHARES,
  'earnings-per-share-and-net-income-disagree': OTHER_SHARES, 'price-and-earnings-per-share-of-different-shares': OTHER_SHARES,
  'cover-classes-not-read': 'wir auf dem Deckblatt des neuesten Berichts nicht eindeutig gefunden haben, welche Aktienarten die Firma hat',
  'earnings-class-unproven': 'nicht belegt ist, dass Gewinn je Aktie und Kurs zu derselben Aktienart gehören',
  'earnings-end-on-another-day': 'der Gewinn je Aktie nicht bis zum selben Tag reicht wie der neueste Bericht',
  'number-of-shares-moved': 'sich die Aktienzahl in den letzten vier Quartalen zu stark geändert hat', 'net-income-holds-a-sold-business': 'der Gewinn der letzten vier Quartale einen verkauften Geschäftsteil enthält',
  'rounding-uncertainty-too-large': 'der Gewinn je Aktie so klein ist, dass schon die Rundung auf ganze Cent das Ergebnis verfälscht', 'no-price-in-the-currency-of-the-report': 'der Kurs nicht in der Währung der Berichte vorliegt',
  'no-net-debt': 'die Schulden oder das Geld der Firma nicht vollständig aus ihrem Bericht belegt sind', 'net-debt-of-another-day': 'die Schulden nicht vom selben Tag stammen wie der neueste Bericht',
  'other-owners-unproven': 'der Anteil anderer Eigentümer an der Firma in ihrem Bericht nicht eindeutig ist',
  'balance-sheet-does-not-close': 'in der Bilanz der Firma Schulden, Eigenkapital und Anteile anderer Eigentümer nicht vollständig als Summen stehen',
  'preferred-stock-without-an-amount': 'die Firma Vorzugsaktien ausgegeben hat, deren Betrag in der Bilanz nicht steht',
  'enterprise-value-not-positive': 'die Firma mehr Geld hat, als ihre Aktien und Schulden zusammen wert sind', 'no-declared-dividend': 'wir in den Berichten keine Dividende für vier volle Quartale gefunden haben. Ob die Firma eine zahlt, ist damit offen',
  'dividend-too-old': 'die letzte Dividende in den Berichten zu lange her ist', 'dividend-share-base-unproven': 'nicht belegt ist, dass Dividende und Kurs zu derselben Aktie gehören',
};

/**
 * Writes the name of the market value, the full value of the equity and the ratios into an official record. An empty ratio carries its reason in the form the filter already shows.
 * @param {object} snapshot Official record, changed in place. @param {?object} [entry] Entry of scripts/official-eps-report.js, with `claims`, `commonHolders` and `averageShares`. @param {?object} [cash] Row of the official cash and balance file.
 * @returns {{ps: object, pe: object, evs: object, dy: object}} The results.
 */
function setRatios(snapshot, entry, cash) {
  // An entry of an older builder: "not proven" would be said of figures nobody has looked for.
  if (entry && (entry.commonHolders === undefined || entry.averageShares === undefined)) throw new Error('official-ratios: an entry without the part of the common holders or the average number of shares; build eps.json again');
  if (snapshot.marketCap?.value > 0) snapshot.marketCap.label = LISTED;
  const whole = equityValue(snapshot, entry?.claims);
  snapshot.equityValue = { value: whole.value, currency: 'USD', label: WHOLE, reason: whole.reason ?? null };
  const part = (cell, why) => ({ value: cell?.value ?? null, end: cell?.end ?? null, reason: Number.isFinite(cell?.value) ? null : cell?.reason ?? why });
  snapshot.commonHolders = { profit: part(entry?.commonHolders?.profit, 'profit-of-the-common-holders-unproven'), equity: part(entry?.commonHolders?.equity, 'equity-of-the-common-holders-unproven') };
  const found = { ps: priceSales(snapshot), pe: priceEarnings(snapshot, entry, cash), evs: evSales(snapshot, cash, entry?.claims), dy: dividendYield(snapshot, cash, entry) };
  // The twelve months of revenue, margins and earnings end with the newest report; lib/official-snapshot.js refuses any other end.
  const asOf = (snapshot.marketCap?.value > 0 ? null : snapshot.listedSharesValue?.priceDay) ?? snapshot.marketCap?.asOf ?? null, newest = snapshot.meta?.mostRecentQuarter?.slice(0, 10) ?? null;
  const put = (field, label, source, cell) => {
    if (cell.reason && cell.reason !== 'loss' && !WHY[cell.reason]) throw new Error(`official-ratios: no sentence for "${cell.reason}"`);
    snapshot.metrics[field] = cell.value !== null ? { value: cell.value, source, confidence: null, asOf, periodEnd: cell.end ?? newest }
      : cell.reason === 'loss' ? { value: null, source: null, confidence: null, asOf: null, loss: true, periodEnd: newest }
        : { value: null, source: null, confidence: null, asOf: null, financialMissing: { reasonCode: 'metric-held', reason: `${label} wird nicht gezeigt, weil ${WHY[cell.reason]}.`, caseId: 'official:' + cell.reason, originalVendorRow: null, revision: null } };
  };
  put('priceSales', 'P/S', 'SEC reports: full value of the equity / revenue of twelve months', found.ps);
  put('pe', 'P/E', 'SEC reports: price / diluted earnings per share of twelve months', found.pe);
  put('enterpriseToRevenue', 'EV/Sales', 'SEC reports: enterprise value / revenue of twelve months', found.evs);
  if (found.evs.value !== null) snapshot.metrics.enterpriseToRevenue.label = EV_NAME;
  put('dividendYield', 'Dividendenrendite', 'SEC reports: regular dividends declared in four quarters / price', found.dy);
  return found;
}

module.exports = { epsTwelveMonths, otherClaims, claimsProof, equityValue, commonHolders, averageShares, toPriceOfDay, priceSales, priceEarnings, evSales, dividendYield, setRatios };
