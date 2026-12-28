'use strict';
// tests/scoring/compared-years.test.js: the cycle deduction on year pairs (W17, method decision of 2026-12-28, points 5 and 6). Every change from
// year to year comes out of one filing; a pair nobody prints on one basis leaves the calculation open, and open is not zero.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { comparedYears, cycleSeriesPair, cycleSignal, cycleOpen, cycleDamperFactor, revMaxDrawdown } = require('../../src/scoring/score.js');
const STAMP = 'lib/official-snapshot.js v1';
/** A record from its pairs, newest first: [change of revenue, sign of the newer year, sign of the older one]; null where no filing shows it. */
const firm = (pairs, more = {}) => ({ officialRecord: STAMP, meta: { ticker: 'T' }, ...more,
  yearPairs: { ends: Array.from({ length: pairs.length + 1 }, (_, i) => `${2025 - i}-12-31`), revenueChange: pairs.map((p) => p[0]), signNewer: pairs.map((p) => p[1]), signOlder: pairs.map((p) => p[2]) } });
const steady = [1, 1, 1], near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} is not ${b}`);
const T = 0.2;

test('a change of the basis is no fall: old 100, the comparison year newly 70, no further fall', () => {
  // The filing of the newer year prints 70 and 70 on the new basis, the one before 100 and 100 on the old one.
  const s = firm([[70 / 70, 1, 1], [100 / 100, 1, 1]]);
  assert.equal(comparedYears(s).fall, 0);
  assert.equal(revMaxDrawdown(cycleSeriesPair(s).rev), 0);
});

test('two proven falls of ten percent are 19 percent from the high, not ten', () => {
  const s = firm([[0.9, 1, 1], [0.9, 1, 1]]);
  near(comparedYears(s).fall, 0.19);
  near(revMaxDrawdown(cycleSeriesPair(s).rev), 0.19);
  // A recovery in between does not end the search for the earlier high.
  near(comparedYears(firm([[0.8, 1, 1], [1.05, 1, 1], [0.9, 1, 1]])).fall, 1 - 0.9 * 1.05 * 0.8);
  near(comparedYears(firm([[0.8, 1, 1], [1.5, 1, 1], [0.9, 1, 1]])).fall, 0.2);
});

test('a sign changes inside one filing only; the same year with another sign in a newer filing is no change', () => {
  assert.equal(comparedYears(firm([[1, -1, -1], [1, 1, 1]])).flips, 0, 'the middle year was restated from profit to loss');
  assert.equal(comparedYears(firm([[1, 1, -1], [1, -1, 1]])).flips, 2);
  assert.equal(comparedYears(firm([[1, 1, 0], [1, 0, -1]])).flips, 1, 'a year of exactly zero is passed over, as today');
  assert.equal(comparedYears(firm([[1, 1, 0], [1, -1, -1]])).flips, 0, 'a zero that only the newer filing knows joins nothing');
  assert.equal(comparedYears(firm([[1, 1, 0], [1, 0, 1]])).flips, 0);
});

test('a missing pair is open: no fall across it, no sample for the threshold, no deduction, and the row says so', () => {
  const s = firm([[1, 1, -1], [null, -1, 1], [1, 1, -1], [0.5, -1, 1]]), c = comparedYears(s);
  assert.deepEqual([c.years, c.flips, c.openRevenue, c.openSigns], [5, 4, 1, 0]);
  near(c.fall, 0.5);
  assert.deepEqual(cycleSeriesPair(firm([[1, 1, -1], [null, -1, 1], [0.99, 1, 1]])), { op: [], rev: [] });
  const open = firm([[1, 1, -1], [null, -1, 1], [0.99, 1, 1]]);
  assert.equal(cycleSignal(open, T), 0);
  assert.equal(cycleOpen(open, T), true);
  assert.equal(cycleDamperFactor(open, T), 1);
});

test('open is said only where the missing pair can change the result', () => {
  assert.equal(cycleOpen(firm([[null, 1, 1], steady, steady]), T), false, 'no change of sign in any pair: no deduction whatever revenue did');
  assert.equal(cycleOpen(firm([[1, null, null], [1, 1, 1], steady]), T), false, 'revenue proven without a fall: no deduction whatever the signs did');
  assert.equal(cycleOpen(firm([[0.5, null, null], [1, 1, 1], steady]), T), false, 'one open sign is at most one change, and one change is never a cycle');
  assert.equal(cycleOpen(firm([[0.5, null, null], [1, 1, -1], steady]), T), true);
  const deep = firm([[null, 1, -1], [0.5, -1, 1], steady]);
  assert.equal(cycleOpen(deep, T), false, 'the proven part alone already gives the full deduction');
  near(cycleDamperFactor(deep, T), 1 / 1.5);
});

test('the formula is the one of today: the same series as pairs and as a plain series give the same factor', () => {
  const op = [5, -5, 5, -5, 5], rev = [80, 75, 100, 90, 95], sign = Math.sign;
  const plain = { meta: { ticker: 'P' }, annual: { annualOpInc: op.map((value) => ({ value })), annualRev: rev.map((value) => ({ value })) } };
  const pairs = firm(rev.slice(1).map((r, i) => [rev[i] / r, sign(op[i]), sign(op[i + 1])]));
  for (const t of [0.15, 0.2, 0.24, 0.3, 0.4, 0, null]) near(cycleDamperFactor(pairs, t), cycleDamperFactor(plain, t));
  near(revMaxDrawdown(cycleSeriesPair(pairs).rev), revMaxDrawdown(rev));
  assert.equal(cycleSeriesPair(pairs).op.length, 5);
});

test('seven fiscal years by count and by days', () => {
  const at = (ends) => comparedYears({ ...firm(ends.slice(1).map(() => steady)), yearPairs: { ...firm(ends.slice(1).map(() => steady)).yearPairs, ends } }).years;
  assert.equal(at(Array.from({ length: 17 }, (_, i) => `${2025 - i}-12-31`)), 7);
  assert.equal(at(['2025-12-31', '2024-12-31', '2023-12-31', '2023-06-30', '2022-06-30', '2021-06-30', '2020-12-31', '2019-12-31']), 7, 'two changes of the fiscal year end: eight reports in six years');
  assert.equal(at(['2025-12-31', '2024-12-31', '2021-12-31', '2020-12-31', '2019-12-31', '2018-12-31', '2017-12-31']), 5, 'a gap does not reach further back');
});

test('fewer than three years give no deduction and no sample, as today', () => {
  const s = firm([[0.5, 1, -1]]);
  assert.deepEqual([cycleDamperFactor(s, T), cycleOpen(s, T), cycleSeriesPair(s).op.length], [1, false, 2]);
  const none = { officialRecord: STAMP, meta: { ticker: 'N' }, annual: { annualOpInc: [{ value: 1 }, { value: -1 }, { value: 1 }], annualRev: [{ value: 1 }, { value: 9 }, { value: 1 }] } };
  assert.deepEqual([cycleSeriesPair(none), cycleDamperFactor(none, T)], [{ op: [], rev: [] }, 1], 'an official record without pairs never falls back to single values');
});

test('a record of today never reads pairs, and an official one never reads the series of today', () => {
  const plain = { meta: { ticker: 'P' }, annual: { annualOpInc: [{ value: 1 }, { value: 2 }, { value: 3 }], annualRev: [{ value: 5 }, { value: 4 }, { value: 3 }] }, yearPairs: firm([[0.1, 1, -1], [0.1, -1, 1]]).yearPairs };
  assert.deepEqual(cycleSeriesPair(plain), { op: [1, 2, 3], rev: [5, 4, 3] });
  assert.equal(comparedYears(plain), null);
  const both = firm([steady, steady], { secAnnual: { annualOpInc: [1, -1, 1, -1], annualRev: [1, 9, 1, 9] } });
  assert.equal(cycleDamperFactor(both, T), 1);
});
