'use strict';
/**
 * lib/official-record.js: how the scoring tells an official record from today's (W17 plan 4.2, 4.3 and 4.8).
 *
 * lib/official-snapshot.js stamps every record it builds; nothing else does. Two rules act on stamped records only: an empty newest
 * year is not answered by an older one, and a proven lower bound of the size stands in for a missing market value. A stamp that got
 * lost would bring the old behaviour back without a word, so a record that shows an official figure without the stamp, or the stamp
 * beside a statement figure of another source or of none, stops the run. Covered are the statement series the scoring reads through
 * norm(). A single figure outside them (market value, `metrics`) carries no mark and is not checked here; an unstamped record without
 * any mark looks like one of today's. A stamped year without its length in days was written before lib/official-snapshot.js noted it; it stops
 * the run too, as its growth would only go missing.
 */
const { sizeProof } = require('./official-size.js');
const { marketCapFloor } = require('./market-cap-guard.js');

const STAMP = 'lib/official-snapshot.js v1';
const BASIS = 'official-statement';

/**
 * Whether the loader built this record.
 * @param {?object} snapshot Any snapshot.
 * @returns {boolean} True only with the stamp; another value in its place throws.
 */
function isOfficialRecord(snapshot) {
  const stamp = snapshot?.officialRecord;
  if (stamp === undefined || stamp === null) return false;
  if (stamp !== STAMP) throw new Error(`official-record: ${snapshot.meta?.ticker || '?'} carries an unknown stamp "${stamp}"`);
  return true;
}

const isFigure = (row) => (row !== null && typeof row === 'object' ? ('value' in row ? Number.isFinite(row.value) : Object.values(row).some(Number.isFinite)) : Number.isFinite(row));

/**
 * isOfficialRecord() for the reader of one statement series; checks the stamp against the evidence of exactly this series. Under the
 * stamp every figure needs its mark (balance sheet: one mark per year for the whole row).
 * @param {?object} snapshot Any snapshot.
 * @param {string} field Series, e.g. `annualFCF`.
 * @returns {boolean} Whether the rules for official records hold for it.
 */
function officialSeries(snapshot, field) {
  const official = isOfficialRecord(snapshot), marks = snapshot?.meta?.statementPeriods?.[field];
  if (Array.isArray(marks)) for (const m of marks) {
    if (m && (m.basis === BASIS) !== official) throw new Error(`official-record: ${snapshot.meta?.ticker || '?'} ${field}: ${official ? 'a figure of another source under the official stamp' : 'an official figure in a record without the stamp'}`);
    if (m && official && m.duration === '12M' && !Number.isFinite(m.days)) throw new Error(`official-record: ${snapshot.meta?.ticker || '?'} ${field}: a year without its length in days; this record is older than the rule, write the records again`);
  }
  const rows = official && (snapshot.annual?.[field] ?? snapshot.timeseries?.[field]);
  if (Array.isArray(rows)) rows.forEach((row, i) => {
    if (isFigure(row) && !marks?.[i]) throw new Error(`official-record: ${snapshot.meta?.ticker || '?'} ${field}[${i}]: a figure without a mark of its source under the official stamp`);
  });
  return official;
}

/**
 * What the lower bound of a record without a market value proves. It is evidence for the floor alone: no amount leaves this function.
 * @param {?object} snapshot Any snapshot.
 * @param {number} [floorUsd] Size floor in USD, the one of the main boards by default.
 * @returns {'none'|'proven'|'not-proven'} `none`: there is no bound, or a market value makes it needless.
 */
function boundProof(snapshot, floorUsd = marketCapFloor()) {
  const bound = snapshot?.marketCapLowerBound;
  if (bound === undefined || bound === null) return 'none';
  if (!isOfficialRecord(snapshot)) throw new Error(`official-record: ${snapshot.meta?.ticker || '?'} has a lower bound of its size in a record without the stamp`);
  if (Number.isFinite(snapshot.marketCap?.value)) return 'none';
  return bound.currency === 'USD' && bound.value > 0 && sizeProof({ marketCapLowerBound: bound }, { floorUsd }).status === 'proven-at-least-floor' ? 'proven' : 'not-proven';
}

/**
 * The side of zero the free cash flow of the twelve months to the newest report is proven to lie on, whether its amount is known or not (method verdict of
 * 2026-12-24, point 3, and decisions of 2026-12-28: a fiscal year does not stand in for them, not even one whose amount is known).
 * It alone decides between the profitable and the unprofitable group of an official record, and nothing else: it is no amount and no margin.
 * @param {?object} snapshot Any snapshot.
 * @returns {'profitable'|'unprofitable'|null} null without a proven sign.
 */
function provenCashSide(snapshot) {
  const sign = snapshot?.freeCashFlowSign;
  if (sign === undefined || sign === null) return null;
  if (!isOfficialRecord(snapshot)) throw new Error(`official-record: ${snapshot.meta?.ticker || '?'} has a proven sign of its free cash flow in a record without the stamp`);
  return sign.value === 1 ? 'profitable' : sign.value === -1 ? 'unprofitable' : null;
}

/**
 * Whether the free cash flow of the newest year holds operations that its revenue leaves out, so that no margin may be built from the two.
 * @param {?object} snapshot Any snapshot.
 * @returns {boolean} Only an official record can say so.
 */
function cashFlowOfOtherScope(snapshot) {
  if (snapshot?.cashFlowScope === undefined || snapshot.cashFlowScope === null) return false;
  if (!isOfficialRecord(snapshot)) throw new Error(`official-record: ${snapshot.meta?.ticker || '?'} names the scope of its cash flow in a record without the stamp`);
  return true;
}

/**
 * Revenue a year before as the newest report prints it beside its own quarter, where the series leaves that quarter empty because two filings
 * give it differently. For the growth of the newest quarter alone; it belongs to no series and no sum.
 * @param {?object} snapshot Any snapshot.
 * @returns {{value: number, end: string, currentEnd: string, accn: string}|null} currentEnd is the end of the quarter it stands beside, accn the filing of both; null without a comparison.
 */
function printedComparison(snapshot) {
  const own = snapshot?.growthComparison;
  if (own === undefined || own === null) return null;
  const fault = !isOfficialRecord(snapshot) ? 'in a record without the stamp' : own.basis !== BASIS ? 'without a mark of its source' : null;
  if (fault) throw new Error(`official-record: ${snapshot.meta?.ticker || '?'} has a comparison quarter ${fault}`);
  return Number.isFinite(own.value) && own.value > 0 ? own : null;
}

/**
 * The evidence that the newest quarter of an official record stands in its report as it was taken over (lib/sec-quarter-proof.js), as long as the three
 * figures of the record are still those amounts, of the same quarter, and no newer one is known. The official source alone is no evidence.
 * @param {?object} snapshot Any snapshot.
 * @returns {{end: string, accn: string}|null} null without evidence that holds for these figures.
 */
function provenNewestQuarter(snapshot) {
  const own = snapshot?.newestQuarterProof, t = snapshot?.timeseries, marks = snapshot?.meta?.statementPeriods;
  if (own === undefined || own === null) return null;
  const fault = !isOfficialRecord(snapshot) ? 'in a record without the stamp' : own.basis !== BASIS ? 'without a mark of its source' : null;
  if (fault) throw new Error(`official-record: ${snapshot.meta?.ticker || '?'} has evidence for its newest quarter ${fault}`);
  const holds = [['revenueQ', 'revenue'], ['opIncQ', 'operatingIncome'], ['grossProfitQ', 'grossProfit']].every(([field, line]) => {
    const cell = t?.[field]?.[0], value = cell !== null && typeof cell === 'object' ? cell.value : cell, mark = marks?.[field]?.[0];
    return Number.isFinite(value) && value === own[line] && String(t[field + 'Ends']?.[0]).slice(0, 10) === own.end && mark?.duration === '3M' && mark.basis === BASIS && mark.unit === 'currency';
  });
  return holds && String(snapshot.meta.mostRecentQuarter).slice(0, 10) === own.end && !snapshot.meta.reportNotRead ? own : null;
}

const MAX_LENGTH_GAP = 10; // days: 52 against 53 weeks pass, also from a month end to a weekday (KBR, 371 against 363), eleven months do not (about 30)
/**
 * Whether two years of an official series do not cover the same length of time, so that no growth may be formed from them.
 * @param {?object} snapshot Any snapshot.
 * @param {string} field Annual series, e.g. `annualRev`.
 * @param {number} a Position of one year.
 * @param {number} b Position of the other year.
 * @returns {number[]|null} The two lengths in days (null for an empty year), or null when they agree or the record is not official.
 */
function yearsOfOtherLength(snapshot, field, a, b) {
  if (!officialSeries(snapshot, field)) return null;
  const marks = snapshot.meta?.statementPeriods?.[field], lengths = [a, b].map((i) => (Number.isFinite(marks?.[i]?.days) ? marks[i].days : null));
  return lengths.includes(null) || Math.abs(lengths[0] - lengths[1]) > MAX_LENGTH_GAP ? lengths : null;
}

module.exports = { STAMP, BASIS, isOfficialRecord, officialSeries, boundProof, provenCashSide, cashFlowOfOtherScope, printedComparison, provenNewestQuarter, yearsOfOtherLength };
