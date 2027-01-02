'use strict';
// tests/scoring/compared-years.test.js: the cycle deduction on year pairs (W17, method decision of 2026-12-28, points 5 and 6). Every change from
// year to year comes out of one filing; a pair nobody prints on one basis leaves the calculation open, and open is not zero.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { comparedYears, cycleSeriesPair, cycleSignal, cycleBounds, cycleHold, cycleDamperFactor, cycleDamperFactorLegacy, revMaxDrawdown } = require('../../src/scoring/score.js');
const STAMP = 'lib/official-snapshot.js v1';
/** A record from its pairs, newest first: [change of revenue, sign of the newer year, sign of the older one]; null where no filing shows it. */
const firm = (pairs, more = {}) => ({ officialRecord: STAMP, meta: { ticker: 'T' }, ...more,
  yearPairs: { ends: Array.from({ length: pairs.length + 1 }, (_, i) => `${2025 - i}-12-31`), revenueChange: pairs.map((p) => p[0]), signNewer: pairs.map((p) => p[1]), signOlder: pairs.map((p) => p[2]) } });
const steady = [1, 1, 1], near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} is not ${b}`);
const T = 0.2, MISSING = 'cycle-year-missing', NONE = 'cycle-no-operating-result';
const open = (s, t = T) => cycleHold(s, t)?.reason ?? null;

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

test('a missing pair is open: no fall across it, no sample for the threshold, and no factor at all, never a silent 1', () => {
  const s = firm([[1, 1, -1], [null, -1, 1], [1, 1, -1], [0.5, -1, 1]]), c = comparedYears(s);
  assert.deepEqual([c.years, c.flips, c.openRevenue, c.openSigns], [5, 4, 1, 0]);
  near(c.fall, 0.5);
  assert.deepEqual(cycleSeriesPair(firm([[1, 1, -1], [null, -1, 1], [0.99, 1, 1]])), { op: [], rev: [] });
  const gap = firm([[1, 1, -1], [null, -1, 1], [0.99, 1, 1]]);
  assert.equal(open(gap), MISSING);
  for (const f of [cycleSignal, cycleDamperFactor, cycleDamperFactorLegacy]) assert.throws(() => f(gap, T), /T: the cycle deduction is open/, f.name);
});

test('at least zero, a proven part and a proven zero are three things', () => {
  const hold = (pairs) => cycleHold(firm(pairs), T);
  assert.equal(hold([[1, 1, -1], [null, -1, 1], [0.99, 1, 1]]).cycleDeductionAtLeast, 0, 'at least zero');
  assert.equal(hold([[0.5, 1, -1], [1, -1, 1], [1, null, null]]).cycleDeductionAtLeast, 0.333, 'the proven part stays, the open sign may add to it');
  assert.equal(hold([[1, 1, -1], [1, -1, 1], [1, 1, 1]]), null, 'a whole series without a fall: proven zero');
  assert.equal(cycleDamperFactor(firm([[1, 1, -1], [1, -1, 1], [1, 1, 1]]), T), 1);
  assert.equal(cycleHold(firm([[0.5, 1, -1], [1, -1, 1], [null, 1, 1]]), T), null, 'the proven fall is full already: a further gap takes nothing from it');
  near(cycleDamperFactor(firm([[0.5, 1, -1], [1, -1, 1], [null, 1, 1]]), T), 1 / 1.5);
});

test('the bounds hold for every sequence of signs and every change the open pairs may hide, and both ends are reached', () => {
  const signs = [-1, 1], changes = [0.0001, 0.5, 0.9, 1, 2, 10000];
  const fills = (pairs) => pairs.reduce((all, p) => all.flatMap((head) => (p[0] === null ? changes : [p[0]]).flatMap((r) => (p[1] === null ? signs.flatMap((n) => signs.map((o) => [n, o])) : [[p[1], p[2]]]).map(([n, o]) => [...head, [r, n, o]]))), [[]]);
  let cases = 0, undecided = 0;
  const known = [[1, 1, 1], [0.7, 1, -1], [1.3, -1, 1], [0.8, -1, -1]], gaps = [[null, null, null], [1, null, null], [0.7, null, null], [null, 1, -1], [null, 1, 1]];
  for (const a of known) for (const b of known) for (const c of [...known, ...gaps]) for (const g of gaps) for (const order of [[a, g, b, c], [g, a, c, b], [a, b, c, g]]) {
    const [least, most] = cycleBounds(firm(order), T), all = fills(order).map((p) => cycleSignal(firm(p), T)), lo = Math.min(...all), hi = Math.max(...all);
    assert.ok(least <= lo + 1e-9 && most >= hi - 1e-9, JSON.stringify([order, least, most, lo, hi]));
    assert.ok(Math.abs(least - lo) < 1e-9 && Math.abs(most - hi) < 1e-9, 'wider than what is possible: ' + JSON.stringify([order, least, most, lo, hi]));
    cases++; if (least !== most) undecided++;
  }
  assert.ok(cases > 1000 && undecided > 100 && undecided < cases, `${undecided} of ${cases}`);
});

test('a year that no pair covers hides two links, and years before the chain count too', () => {
  const at = (ends, pairs, more = {}) => { const s = firm(pairs); s.yearPairs.ends = ends; Object.assign(s.yearPairs, more); return s; };
  // 2020 is printed in two parts after an insolvency (Chord, California Resources): profit, loss, profit is possible, and so is the fall.
  const gap = at(['2022-12-31', '2021-12-31', '2019-12-31', '2018-12-31'], [steady, [null, null, null], steady]);
  assert.deepEqual([comparedYears(gap).openRevenue, comparedYears(gap).openSigns, open(gap)], [1, 2, MISSING]);
  // Another end of the fiscal year: a part of a year is no fiscal year of its own.
  for (const older of ['2021-04-30', '2020-12-31']) assert.equal(open(at(['2023-06-30', '2022-06-30', older, '2019-12-31'], [steady, [null, null, null], steady])), null, older);
  assert.equal(open(at(['2025-12-31', '2023-12-31'], [[null, null, null]])), MISSING, 'three years, the middle one missing (TIC Solutions)');
  assert.equal(open(at(['2025-12-31'], [], { withoutPair: ['2024-12-31', '2023-12-31', '2022-12-31'] })), MISSING, 'one end and more years in the statements (Tanger)');
  assert.equal(open(at(['2025-12-31'], [], { withoutPair: ['2024-12-31'] })), null, 'two years in all are a short history');
  assert.deepEqual(cycleSeriesPair(at(['2025-12-31', '2024-12-31', '2023-12-31'], [steady, steady], { withoutPair: ['2022-12-31'] })), { op: [], rev: [] }, 'not whole: no sample');
  assert.equal(open(at(['2025-12-31', '2024-12-31', '2023-12-31'], [steady, steady], { withoutPair: ['2010-12-31', '2009-12-31'] })), null, 'outside the window');
  // OneSpaWorld: 2019 is printed in two parts, the chain goes on in 2018, and that end lies outside the window.
  const edge = at(['2025-12-31', '2024-12-31', '2023-12-31', '2022-12-31', '2021-12-31', '2020-12-31', '2018-12-31'], [steady, steady, steady, [1, 1, -1], [0.5, -1, -1], [null, null, null]], { withoutPair: ['2019-12-31'] });
  assert.deepEqual([comparedYears(edge).years, comparedYears(edge).links, open(edge)], [6, 6, MISSING]);
  assert.equal(comparedYears(at(['2025-12-31', '2023-12-31'], [[null, null, null]], { withoutPair: ['2024-12-31'] })).links, 2, 'a year between two ends counts once');
});

test('no operating result in any year is one reason, a missing year the other; a mixed history is a missing year', () => {
  const none = [0.5, null, null], of = (pairs, flags) => { const s = firm(pairs); s.yearPairs.noOperatingIncome = flags; return cycleHold(s, T); };
  assert.equal(of([none, none, none], [true, true, true]).reason, NONE);
  assert.equal(of([[null, null, null], none, none], [true, true, true]).reason, NONE, 'an open revenue beside it does not change that');
  assert.equal(of([none, none, none], [true, null, true]).reason, MISSING, 'one filing was not read');
  assert.equal(of([none, none, [1, 1, -1]], [true, true, false]).reason, MISSING, 'printed in an older year');
  assert.equal(of([none, none, none], undefined).reason, MISSING, 'nothing is known about the statements');
  assert.equal(of([steady, none.with(0, 1), none.with(0, 1)], [false, true, true]), null);
  const [a, b] = [of([none, none, none], [true, true, true]), of([none, none, none], [true, null, true])];
  for (const h of [a, b]) assert.match(h.reasonText, /^Rang offen, Zyklusabschlag nicht vollständig belegt\. [A-ZÄÖÜ].*\.$/);
  assert.notEqual(a.reasonText, b.reasonText);
});

test('open is said only where the missing pair can change the result', () => {
  assert.equal(open(firm([[null, 1, 1], steady, steady])), null, 'no change of sign in any pair: no deduction whatever revenue did');
  assert.equal(open(firm([[1, null, null], [1, 1, 1], steady])), null, 'revenue proven without a fall: no deduction whatever the signs did');
  assert.equal(open(firm([[0.5, null, null], [1, 1, 1], steady])), null, 'one open sign is at most one change, and one change is never a cycle');
  assert.equal(open(firm([[0.5, null, null], [1, 1, -1], steady])), MISSING);
  const deep = firm([[null, 1, -1], [0.5, -1, 1], steady]);
  assert.equal(open(deep), null, 'the proven part alone already gives the full deduction');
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
  assert.deepEqual([cycleDamperFactor(s, T), open(s), cycleSeriesPair(s).op.length], [1, null, 2]);
  const none = { officialRecord: STAMP, meta: { ticker: 'N' }, annual: { annualOpInc: [{ value: 1 }, { value: -1 }, { value: 1 }], annualRev: [{ value: 1 }, { value: 9 }, { value: 1 }] } };
  assert.deepEqual([cycleSeriesPair(none), open(none)], [{ op: [], rev: [] }, MISSING], 'three years and no pairs: no fallback to single values, and no factor either');
  assert.deepEqual([cycleDamperFactor({ officialRecord: STAMP, meta: { ticker: 'N' }, annual: {} }, T), cycleDamperFactor({ ...none, annual: { annualRev: [1, 2], annualOpInc: [1, 2] } }, T)], [1, 1], 'no annual report yet, or two years');
});

test('a record of today never reads pairs, and an official one never reads the series of today', () => {
  const plain = { meta: { ticker: 'P' }, annual: { annualOpInc: [{ value: 1 }, { value: 2 }, { value: 3 }], annualRev: [{ value: 5 }, { value: 4 }, { value: 3 }] }, yearPairs: firm([[0.1, 1, -1], [0.1, -1, 1]]).yearPairs };
  assert.deepEqual(cycleSeriesPair(plain), { op: [1, 2, 3], rev: [5, 4, 3] });
  assert.equal(comparedYears(plain), null);
  const both = firm([steady, steady], { secAnnual: { annualOpInc: [1, -1, 1, -1], annualRev: [1, 9, 1, 9] } });
  assert.equal(cycleDamperFactor(both, T), 1);
});

test('no threshold learned: an open chain stays open, so a store without pairs can not give every firm factor 1', () => {
  const none = { officialRecord: STAMP, meta: { ticker: 'T' }, annual: { annualRev: [4, 3, 2, 1] } }, signs = firm([[0.5, null, null], [1, 1, -1], [1.1, -1, 1]]);
  for (const s of [none, signs]) { assert.equal(open(s, null), MISSING); assert.throws(() => cycleSignal(s, null), /open/); }
  const whole = firm([[0.5, 1, -1], [1, -1, 1], [1.1, 1, 1]]);
  assert.deepEqual([cycleHold(whole, null), cycleSignal(whole, null)], [null, 0], 'whole chains without a threshold: no deduction, as today');
});
