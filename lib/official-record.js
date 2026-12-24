'use strict';
/**
 * lib/official-record.js: how the scoring tells an official record from today's (W17 plan 4.2, 4.3 and 4.8).
 *
 * lib/official-snapshot.js stamps every record it builds; nothing else does. Two rules act on stamped records only: an empty newest
 * year is not answered by an older one, and a proven lower bound of the size stands in for a missing market value. A stamp that got
 * lost would bring the old behaviour back without a word, so a record that shows an official figure without the stamp, or the stamp
 * beside a statement figure of another source or of none, stops the run. Covered are the statement series the scoring reads through
 * norm(). A single figure outside them (market value, `metrics`) carries no mark and is not checked here; an unstamped record without
 * any mark looks like one of today's.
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
 * The side of zero the free cash flow of the newest year lies on when its amount is unknown (method verdict of 2026-12-24, point 3).
 * It may decide between the profitable and the unprofitable group and nothing else: it is no amount and no margin.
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

module.exports = { STAMP, isOfficialRecord, officialSeries, boundProof, provenCashSide, cashFlowOfOtherScope };
