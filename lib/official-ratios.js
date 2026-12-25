'use strict';
/**
 * lib/official-ratios.js: the ratios with a price for the run on official company figures (W17 switch, lib/official-only.js).
 *
 * P/S = market value of the record / its revenue of twelve months.
 * P/E = price / diluted earnings per share of twelve months as printed in the filings. Per share and not market value / net income, because
 * the printed figure already leaves out preferred dividends and the part of other owners. Twelve months are the year of the newest 10-K,
 * or year + months since - the same months a year before, which is the sum of the four quarters. That sum needs one share basis: a split
 * restates the months a year before but not the year. So the diluted shares printed beside each part are compared, and those behind the
 * market value with them.
 * A figure that cannot be proven stays empty with a reason; nothing here reads a figure of the vendor.
 */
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
const ROUNDING = 0.03;      // the earnings per share are printed to the cent; their rounding may move the sum by this share at most
const SOLD_SHARE = 0.05;    // a sold business may make up this share of the net income at most

const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const near = (a, b) => Math.abs(days(a, b)) <= NEAR;
const empty = (reason) => ({ value: null, reason });

/** Newest filed figure of a period. @param {object} facts companyfacts of SEC. @param {string[]} concepts In order of preference. @param {string} unit SEC unit. @param {string} start First day. @param {string} end Last day. @param {string} asOf Data day. @returns {?object} The fact with its concept, or null. */
function factOf(facts, concepts, unit, start, end, asOf) {
  for (const concept of concepts) {
    const hits = (facts?.facts?.['us-gaap']?.[concept]?.units?.[unit] || []).filter((f) => f.start && f.filed <= asOf && near(f.start, start) && near(f.end, end) && Number.isFinite(f.val));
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
 * @returns {{value: number|null, reason?: string, shares?: number, start?: string, end?: string, accns?: string[], derivation?: string}} The figure or why there is none.
 */
function epsTwelveMonths(facts, { end, asOf }) {
  if (!facts) return empty('no-company-facts');
  const parts = twelveMonths(facts, end, asOf);
  if (!parts) return empty('no-twelve-months-of-earnings-per-share');
  let value = 0, sold = 0, net = 0, continuing = false;
  const counts = [], accns = new Set(), filed = [];
  for (const p of parts) {
    const at = (concepts, unit) => factOf(facts, concepts, unit, p.start, p.end, asOf);
    const eps = at(EPS, 'USD/shares'), income = at(NET, 'USD'), shares = at(SHARES, 'shares');
    if (!eps || !income || !(shares?.val > 0)) return empty('a-part-of-the-twelve-months-is-missing');
    // Printed in thousands by mistake, or the row of one class of several: income, earnings per share and shares have to belong together.
    if (Math.abs(eps.val) >= 0.05 && !(Math.abs(Math.log(Math.abs(income.val / eps.val) / shares.val)) <= Math.log(VALUE_APART))) return empty('earnings-per-share-do-not-fit-income-and-shares');
    if (Math.abs(eps.val) >= 0.05 && Math.sign(eps.val) !== Math.sign(income.val)) return empty('earnings-per-share-and-net-income-disagree');
    counts.push(shares.val); continuing ||= eps.concept === CONTINUING;
    value += p.sign * eps.val; net += p.sign * income.val; sold += p.sign * (at(SOLD, 'USD')?.val ?? 0);
    accns.add(eps.accn); filed.push(eps.filed);
  }
  const apart = (a, b) => Math.max(a, b) / Math.min(a, b), [year, since, before] = counts;
  if (counts.length === 3 && (apart(year, before) > OVERLAP_APART || apart(since, before) > SINCE_APART)) return empty('number-of-shares-moved');
  value = Math.round(value * 1e4) / 1e4;
  if (Math.abs(sold) > (continuing ? 0 : SOLD_SHARE * Math.abs(net))) return empty('net-income-holds-a-sold-business');
  if (value > 0 && parts.length * 0.005 / value > ROUNDING) return empty('rounding-uncertainty-too-large');
  return { value, shares: since ?? year, start: parts.length === 1 ? parts[0].start : parts[2].end, end, accns: [...accns], filed: filed.sort().at(-1), derivation: parts.length === 1 ? 'printed-year' : 'year-plus-months-since-less-months-before' };
}

/** Price / sales of a record. @param {object} snapshot Official record. @returns {{value: number|null, reason?: string}} */
function priceSales(snapshot) {
  const value = snapshot.marketCap?.value, revenue = snapshot.metrics?.revenueTTM?.value;
  if (!(value > 0)) return empty('no-market-value');
  if (!Number.isFinite(revenue)) return empty('no-revenue-of-twelve-months');
  if (!(revenue > 0)) return empty('revenue-not-positive');
  return { value: value / revenue };
}

/**
 * Price / earnings of a record.
 * @param {object} snapshot Official record. @param {object} eps Result of epsTwelveMonths.
 * @returns {{value: number|null, reason?: string}} A loss gives no ratio.
 */
function priceEarnings(snapshot, eps) {
  if (!Number.isFinite(eps?.value)) return empty(eps?.reason || 'no-earnings-per-share');
  const price = snapshot.price?.regularMarketPrice, currency = snapshot.price?.currencyUnit, value = snapshot.marketCap?.value;
  if (!(price > 0) || currency !== 'USD' || snapshot.meta?.tradingCurrency !== 'USD') return empty('no-price-in-the-currency-of-the-report');
  if (!(eps.value > 0)) return empty('loss');
  if (!(value > 0)) return empty('no-market-value');
  const apart = value / price / eps.shares;
  // The listing may be another class or a receipt for several shares, and a split may lie between the report and the price.
  if (apart > VALUE_APART || apart < 1 / VALUE_APART) return empty('price-and-earnings-per-share-of-different-shares');
  return { value: price / eps.value };
}

// Why a ratio is empty, as the reader of the filter sees it. A loss needs no sentence: the filter has a state of its own for it.
const NOT_FOUR = 'in den Berichten der Firma der Gewinn je Aktie für vier volle Quartale fehlt', OTHER_SHARES = 'Kurs, Gewinn je Aktie und Aktienzahl in den Berichten nicht zusammenpassen';
const WHY = {
  'no-market-value': 'die heutige Aktienzahl der Firma nicht aus ihren Berichten belegt ist', 'no-revenue-of-twelve-months': 'der Umsatz der letzten vier Quartale nicht vollständig in den Berichten steht',
  'revenue-not-positive': 'der Umsatz der letzten vier Quartale nicht über null liegt', 'no-company-facts': NOT_FOUR, 'no-newest-report': NOT_FOUR, 'no-earnings-per-share': NOT_FOUR,
  'no-twelve-months-of-earnings-per-share': NOT_FOUR, 'a-part-of-the-twelve-months-is-missing': NOT_FOUR, 'earnings-per-share-do-not-fit-income-and-shares': OTHER_SHARES,
  'earnings-per-share-and-net-income-disagree': OTHER_SHARES, 'price-and-earnings-per-share-of-different-shares': OTHER_SHARES,
  'number-of-shares-moved': 'sich die Aktienzahl in den letzten vier Quartalen zu stark geändert hat', 'net-income-holds-a-sold-business': 'der Gewinn der letzten vier Quartale einen verkauften Geschäftsteil enthält',
  'rounding-uncertainty-too-large': 'der Gewinn je Aktie so klein ist, dass schon die Rundung auf ganze Cent das Ergebnis verfälscht', 'no-price-in-the-currency-of-the-report': 'Kurs und Gewinn je Aktie nicht in derselben Währung vorliegen',
};

/**
 * Writes both ratios into an official record. An empty one carries its reason in the form the filter already shows.
 * @param {object} snapshot Official record, changed in place. @param {object} [eps] Entry of scripts/official-eps-report.js.
 * @returns {{ps: object, pe: object}} The two results.
 */
function setRatios(snapshot, eps) {
  const ps = priceSales(snapshot), pe = priceEarnings(snapshot, eps), asOf = snapshot.marketCap?.asOf ?? null;
  const put = (field, label, source, cell) => {
    if (cell.reason && cell.reason !== 'loss' && !WHY[cell.reason]) throw new Error(`official-ratios: no sentence for "${cell.reason}"`);
    snapshot.metrics[field] = cell.value !== null ? { value: cell.value, source, confidence: null, asOf }
      : cell.reason === 'loss' ? { value: null, source: null, confidence: null, asOf: null }
        : { value: null, source: null, confidence: null, asOf: null, financialMissing: { reasonCode: 'metric-held', reason: `${label} wird nicht gezeigt, weil ${WHY[cell.reason]}.`, caseId: 'official:' + cell.reason, originalVendorRow: null, revision: null } };
  };
  put('priceSales', 'P/S', 'SEC reports: market value / revenue of twelve months', ps);
  put('pe', 'P/E', 'SEC reports: price / diluted earnings per share of twelve months', pe);
  return { ps, pe };
}

module.exports = { epsTwelveMonths, priceSales, priceEarnings, setRatios };
