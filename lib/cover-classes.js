'use strict';
/**
 * lib/cover-classes.js: the classes of common stock on the cover of the newest report, out of the share report (scripts/sec-official-shares-report.js).
 * Used by the cash and balance file for the number of shares, and by scripts/official-eps-report.js for the class behind a figure per share.
 */
const DAY = 86400000;
const MAX_COUNT_DAY_GAP = 200;         // days between the share count and the balance sheet
// The counts of all classes stand on the cover; only a price or a listing is missing. Every other reason casts doubt on the count itself.
const COUNT_STANDS = new Set(['class-not-listed', 'price-too-old', 'listing-of-class-unclear']);

const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/** Units of a partnership on the cover beside classes of shares (Restaurant Brands: they can be exchanged for shares and are none yet). */
const UNITS = /Units?(?=[;A-Z]|$)/;
const unitsBesideShares = (classes) => classes.some((c) => UNITS.test(c.class || '')) && !classes.every((c) => UNITS.test(c.class || ''));

/**
 * The classes on the cover without their total: some covers print the sum of all classes as a member of its own (Kiniksa, Zeta, GigaCloud).
 * Two equal members are one count only when one of them is the common stock as a whole; two classes of the same size do exist.
 */
function withoutTotal(classes) {
  const sum = classes.reduce((a, c) => a + c.value, 0), totals = classes.length > 1 ? classes.filter((c) => c.value * 2 === sum) : [];
  if (!totals.length) return { classes, total: null };
  const total = totals.length === 1 ? totals[0] : totals.find((c) => /(^|=)CommonStock;?$/.test(c.class || ''));
  return total ? { classes: classes.filter((c) => c !== total), total } : { doubt: 'two-members-with-the-same-count' };
}

/**
 * The classes of common stock on the cover of the newest report, without a printed total of them, or a reason. Whether a class is listed or priced does not matter here.
 * @param {?object} listing Entry of the share report. @param {string} cik Firm. @param {string} end Day of the newest balance sheet.
 * @returns {{classes: object[], total: ?object}|{reason: string}} Entries of the share report.
 */
function coverClasses(listing, cik, end) {
  if (!listing) return { reason: 'not-in-the-share-report' };
  if (listing.cik !== cik) return { reason: 'share-report-names-another-firm' };
  const members = listing.classes || [];
  if (!(Number.isFinite(listing.value) && listing.value > 0) && !COUNT_STANDS.has(listing.reason)) return { reason: listing.reason || 'no-reason-in-the-share-report' };
  if (!members.length || members.some((c) => !Number.isFinite(c.value) || c.value <= 0)) return { reason: 'class-without-a-count' };
  // A day far from the sheet is a typing error on the cover or a count of another year (Sonic Automotive).
  if (!(Math.abs(daysBetween(end, listing.asOf)) <= MAX_COUNT_DAY_GAP)) return { reason: 'count-day-far-from-the-balance-sheet' };
  const { classes, total, doubt } = withoutTotal(members);
  if (doubt) return { reason: doubt };
  return unitsBesideShares(classes) ? { reason: 'count-holds-partnership-units' } : { classes, total };
}

module.exports = { COUNT_STANDS, MAX_COUNT_DAY_GAP, coverClasses };
