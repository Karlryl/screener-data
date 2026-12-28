'use strict';
/**
 * Read an official-share result and its own class prices; write no files.
 * A partial sum is labelled as a lower bound and never becomes marketCap.value.
 */
const DAY = 86400000;
const MAX_COUNT_AGE = 200;
const MAX_PRICE_AGE = 5;
// Reasons that leave open what else belongs to the firm, not what the listed class is worth. Newly issued shares only raise the count (lib/sec-new-shares.js).
const BOUND_REASONS = new Set(['class-not-listed', 'class-missing-on-cover', 'other-classes-not-excluded', 'class-counted-under-two-names', 'count-with-a-second-axis', 'units-beside-the-cover', 'count-below-the-average', 'new-shares-after-count', 'new-shares-not-settled']);
/** Whether a record without a full value can still have a lower bound: its listed class then needs the printed cover too. @param {object} record officialMarketValue result. @returns {boolean} True for such a reason. */
const boundPossible = (record) => BOUND_REASONS.has(record?.reason) || (!!record?.oldCountIsLow && /^corporate-action-after-count:/.test(record.reason));
const validDay = (day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day));
const age = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

function countLow(count, decimals) {
  if (!Number.isFinite(count) || count <= 0) return null;
  if (decimals === 32767) return { value: count, roundingBasis: 'filed' };
  if (decimals !== null && decimals !== undefined && (!Number.isInteger(decimals) || decimals < -15 || decimals > 15)) return null;
  let unit;
  if (decimals === null || decimals === undefined) {
    unit = 1;
    while (unit < 1e6 && Number.isInteger(count / (unit * 10))) unit *= 10;
  } else unit = 10 ** -decimals;
  return { value: Math.max(0, count - unit / 2), roundingBasis: decimals == null ? 'trailing-zeros-assumed' : 'filed' };
}

function quoteFor(row, quotes) {
  const symbols = [...new Set((row.symbols || []).filter(Boolean))];
  const supplied = symbols.map((symbol) => quotes?.get(symbol)).filter(Boolean);
  if (supplied.length > 1 && supplied.some((q) => q.price !== supplied[0].price || q.currency !== supplied[0].currency || q.day !== supplied[0].day)) return { reason: 'conflicting-class-prices' };
  const quote = supplied[0] || { price: row.price, currency: row.currency, day: row.priceDay };
  if (!Number.isFinite(quote.price) || quote.price <= 0) return { reason: 'no-price-for-a-class' };
  if (quote.currency !== 'USD') return { reason: 'price-not-in-usd' };
  return { price: quote.price, day: quote.day };
}

/** Where a full value comes from: the filing with the counts, the oldest count day and the oldest price day behind it; null what is not known. */
function originOf(record) {
  const rows = record.classes || [], oldest = (days) => (days.length && days.every(validDay) ? [...days].sort()[0] : null);
  return { source: record.form ? 'SEC ' + record.form + ', share count x own class prices' : null, accn: record.accn || null,
    countDay: oldest(rows.map((row) => row.asOf || record.asOf)), priceDay: oldest(rows.map((row) => row.priceDay)) };
}

/**
 * Keep a full official market value separate from a cautiously priced subset of listed economic classes.
 * @param {object} record One listing's prior officialMarketValue result, with issueSigns when known.
 * @param {{asOf: string, prices?: Map<string, {price: number, currency: string, day: string}>, decimalsByCount?: Map<string, number|null>}} options Data day and optional official count precision/own class quotes.
 * @returns {object} The CIK of the record, so that a reader sees a mix-up of two firms; market cap with source, accession number, count day and price day, or null with reason; optional lower bound, and non-amount uncertainty metadata.
 */
function sizeEvidence(record, options = {}) {
  const marketCap = Number.isFinite(record?.value) && record.value >= 0
    ? { value: record.value, currency: 'USD', ...originOf(record) }
    : { value: null, reason: record?.reason || 'no-official-market-value' };
  const evidence = { cik: record?.cik || null, marketCap, marketCapLowerBound: null, issueSigns: [...(record?.issueSigns || [])], unverifiedSince: record?.unverifiedSince || null, ageDays: record?.ageDays ?? null };
  if (marketCap.value !== null) return evidence;
  if (!boundPossible(record)) { evidence.lowerBoundReason = record?.reason || 'no-official-market-value'; return evidence; }
  if (record.against) { evidence.lowerBoundReason = record.against; return evidence; }
  // An offer of the firm for its own shares after the count: more shares by the split, fewer by the offer.
  if (record.oldCountIsLow && record.issueSigns?.includes('own-tender-offer')) { evidence.lowerBoundReason = 'count-can-have-fallen'; return evidence; }
  if (!validDay(options.asOf)) { evidence.lowerBoundReason = 'invalid-data-day'; return evidence; }
  // A firm with new shares had a full value before: all its classes are counted and listed. Everywhere else the filing has to tie the count to the listed class (lib/sec-cover-own-shares.js).
  const tied = /^new-shares-(?:after-count|not-settled)$/.test(record.reason), all = record.classes || [], withListing = all.filter((row) => row.symbols?.length), listed = withListing.filter((row) => tied || row.classProof);
  if (!listed.length) { evidence.lowerBoundReason = withListing.length ? 'class-assignment-not-proven' : 'no-listed-class'; return evidence; }
  const classOf = new Map();
  for (const row of withListing) for (const symbol of row.symbols) if ((classOf.get(symbol) ?? row.class) !== row.class) { evidence.lowerBoundReason = 'one-listing-for-two-classes'; return evidence; } else classOf.set(symbol, row.class);
  const seen = new Map(), priced = [];
  for (const row of listed) {
    const key = row.class;
    if (seen.has(key)) {
      const prior = seen.get(key);
      if (prior.value !== row.value || prior.asOf !== row.asOf || prior.price !== row.price) { evidence.lowerBoundReason = 'duplicate-class-conflict'; return evidence; }
      continue;
    }
    seen.set(key, row);
    const countDay = row.asOf || record.asOf, countAge = validDay(countDay) ? age(countDay, options.asOf) : NaN;
    if (!Number.isFinite(countAge) || countAge < 0 || countAge > MAX_COUNT_AGE) { evidence.lowerBoundReason = 'count-too-old-or-undated'; return evidence; }
    const quote = quoteFor(row, options.prices);
    if (quote.reason) { evidence.lowerBoundReason = quote.reason; return evidence; }
    const priceAge = validDay(quote.day) ? age(quote.day, options.asOf) : NaN;
    if (!Number.isFinite(priceAge) || priceAge < 0 || priceAge > MAX_PRICE_AGE) { evidence.lowerBoundReason = 'price-too-old-or-undated'; return evidence; }
    // A price from before the count says nothing about the split after it: the two could stand on different bases.
    if (record.oldCountIsLow && quote.day <= countDay) { evidence.lowerBoundReason = 'price-basis-open'; return evidence; }
    // Own shares named on the cover (applyOwnShares): the filed precision belongs to the printed count, the deduction comes off after it.
    const printed = row.printedCount ?? row.value;
    const countKey = [record.accn, row.class, countDay, printed].join('|');
    const decimals = options.decimalsByCount?.has(countKey) ? options.decimalsByCount.get(countKey) : row.decimals ?? null;
    const low = countLow(printed, decimals);
    if (!low) { evidence.lowerBoundReason = 'invalid-count-or-decimals'; return evidence; }
    priced.push({ class: key, ...(row.classProof && { classProof: row.classProof }), count: row.value, ...(row.ownShares && { printedCount: printed, ownShares: row.ownShares }), countLow: low.value - (row.ownShares || 0), decimals, roundingBasis: low.roundingBasis, price: quote.price, symbols: [...new Set(row.symbols)], countDay, priceDay: quote.day, sources: { accn: record.accn, form: record.form, filed: record.filed } });
  }
  const value = priced.reduce((sum, row) => sum + row.countLow * row.price, 0);
  if (!Number.isFinite(value)) { evidence.lowerBoundReason = 'non-finite-bound'; return evidence; }
  evidence.marketCapLowerBound = { value, currency: 'USD', priceDay: priced.map((row) => row.priceDay).sort()[0], countDay: priced.map((row) => row.countDay).sort()[0], classes: priced };
  return evidence;
}

/**
 * Decide only what a full value or a one-sided lower bound proves against size limits.
 * @param {object} evidence Result of sizeEvidence.
 * @param {{floorUsd: number, ceilingUsd?: number}} limits Size thresholds in USD.
 * @returns {{status: string, basis: ('market-value'|'lower-bound'|null), reason: string}} Proven relation or not-proven.
 */
function sizeProof(evidence, limits) {
  const floor = limits?.floorUsd, ceiling = limits?.ceilingUsd;
  if (!Number.isFinite(floor) || floor < 0 || (ceiling !== undefined && (!Number.isFinite(ceiling) || ceiling < floor))) return { status: 'not-proven', basis: null, reason: 'invalid-limits' };
  const full = evidence?.marketCap?.value;
  if (Number.isFinite(full) && full >= 0) {
    // The value is that of every listed class, not of every claim: under the floor nothing proves that the firm is too small (methode3 A8).
    if (full < floor) return { status: 'not-proven', basis: 'market-value', reason: 'listed-value-under-floor' };
    if (ceiling !== undefined && full > ceiling) return { status: 'above-ceiling', basis: 'market-value', reason: 'full-value-above-ceiling' };
    return { status: 'proven-at-least-floor', basis: 'market-value', reason: 'full-value-within-limits' };
  }
  const low = evidence?.marketCapLowerBound?.value;
  if (Number.isFinite(low) && low >= 0) {
    if (ceiling !== undefined && low > ceiling) return { status: 'above-ceiling', basis: 'lower-bound', reason: 'lower-bound-above-ceiling' };
    if (low < floor) return { status: 'not-proven', basis: 'lower-bound', reason: 'lower-bound-under-floor' };
    if (ceiling !== undefined) return { status: 'not-proven', basis: 'lower-bound', reason: 'lower-bound-cannot-prove-ceiling' };
    return { status: 'proven-at-least-floor', basis: 'lower-bound', reason: 'lower-bound-at-or-above-floor' };
  }
  return { status: 'not-proven', basis: null, reason: evidence?.lowerBoundReason || evidence?.marketCap?.reason || 'no-evidence' };
}

module.exports = { boundPossible, sizeEvidence, sizeProof };
