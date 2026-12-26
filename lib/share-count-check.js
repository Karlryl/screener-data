'use strict';
/**
 * lib/share-count-check.js: is the share count behind a market value the number of shares that take part in the profit? (W17, shadow)
 *
 * A cover page names every class, also one that only votes (DraftKings class B). So the shares behind a full value are compared with the firm's own
 * average of the newest quarter. The rights of a class without a price are the subject of lib/share-class-rights.js.
 * A gap needs a proof out of a filing; without one the market value stays empty, and with it every ratio built on it.
 */
const MAX_APART = 1.2;       // largest ratio between the count and the average, in both directions
const SAME = 0.05;           // the count and the balance sheet name the same shares
const QUARTER = 125, MAX_AGE = 200; // days
const DILUTED = ['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'];
const ON_SHEET = ['CommonStockSharesOutstanding', 'SharesOutstanding'];
const EXPLAINS = new Set(['exchangeable', 'issue', 'split']);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const rows = (facts, concept, asOf) => (facts?.facts?.['us-gaap']?.[concept]?.units?.shares || []).filter((f) => f.filed <= asOf && Number.isFinite(f.val) && f.val > 0);

/**
 * The firm's own weighted average of diluted shares: of the newest quarter, of the year only when a newer 10-K prints no quarter.
 * @param {?object} facts companyfacts of SEC for the firm. @param {string} asOf Data day.
 * @returns {?{value: number, start: string, end: string, accn: string, concept: string, onSheet: ?number}} onSheet: shares outstanding on the balance sheet of that day; null without an average.
 */
function averageShares(facts, asOf) {
  const all = DILUTED.flatMap((concept) => rows(facts, concept, asOf).filter((f) => f.start).map((f) => ({ ...f, concept })));
  const end = all.map((f) => f.end).sort().at(-1);
  // One day, several periods and filings: the shortest period, then the newest filing.
  const f = all.filter((r) => r.end === end).sort((a, b) => days(a.start, a.end) - days(b.start, b.end) || (a.filed < b.filed ? 1 : -1))[0];
  if (!f || (days(f.start, f.end) > QUARTER && !/^(10-K|20-F|40-F)/.test(f.form || ''))) return null;
  const sheet = ON_SHEET.flatMap((concept) => rows(facts, concept, asOf)).filter((r) => !r.start && r.end === end).sort((a, b) => (a.filed < b.filed ? 1 : -1))[0];
  return { value: f.val, start: f.start, end: f.end, accn: f.accn, concept: f.concept, onSheet: sheet?.val ?? null };
}

/**
 * Compares the count behind a market value with that average.
 * @param {object} record officialMarketValue result. @param {?object} average Result of averageShares. @param {object[]} [proofs] Entries of configs/share-count-gaps.json for the firm.
 * @returns {{state: string, ratio: ?number, proof?: object}} `fits`, `fits-without-units`, `not-compared`, `issue-in-the-quarter`, `proven-<kind>` or `count-gap-unexplained`.
 */
function shareCountGap(record, average, proofs = []) {
  const classes = record.classes || [], rights = record.byRight?.classes;
  const sum = (rights || classes.map((c) => ({ shares: c.value }))).reduce((n, c) => n + c.shares, 0);
  const near = average && sum > 0 && record.asOf && Math.abs(days(average.end, record.asOf)) <= MAX_AGE, ratio = near ? sum / average.value : null;
  if (ratio === null) return { state: 'not-compared', ratio };
  const fits = (n) => n / average.value <= MAX_APART && n / average.value >= 1 / MAX_APART;
  if (fits(sum)) return { state: 'fits', ratio };
  // Units that can be exchanged for shares stand outside the average until they are exchanged.
  if (rights?.some((c) => c.unit) && fits(rights.reduce((n, c) => n + (c.unit ? 0 : c.shares), 0))) return { state: 'fits-without-units', ratio };
  // One class only: the average lags behind shares issued or bought back within the quarter, the balance sheet at its end does not.
  if (classes.length === 1 && average.onSheet && Math.abs(sum / average.onSheet - 1) <= SAME) return { state: 'issue-in-the-quarter', ratio };
  // A gap is proven for the count of one filing; the next count needs its own proof.
  const proof = proofs.find((p) => EXPLAINS.has(p.kind) && p.countAccn === record.accn);
  return proof ? { state: 'proven-' + proof.kind, ratio, proof } : { state: 'count-gap-unexplained', ratio };
}

/**
 * A new official-share record without a value when its count is not proven to be the shares that take part in the profit; the input is not modified.
 * A record that is already empty keeps its reason and its lower bound.
 * @param {object} record officialMarketValue result. @param {{state: string, ratio: ?number}} gap Result of shareCountGap.
 * @returns {object} Record for sizeEvidence.
 */
function applyShareCountGap(record, gap) {
  return Number.isFinite(record.value) && gap.state === 'count-gap-unexplained' ? { ...record, value: null, reason: gap.state, estimate: undefined } : record;
}

module.exports = { averageShares, shareCountGap, applyShareCountGap };
