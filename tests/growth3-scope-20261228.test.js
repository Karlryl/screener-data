'use strict';
// 28.12.2026: growth over three years compares the newest with the oldest of four annual revenues. An annual report prints two earlier years, so
// after a new basis of reporting the oldest year stays on the old one (Honeywell 1.82 %, Middleby -7.41 %). Such a growth stays empty with a reason.
// Decided by the year both reports print: Honeywell's 2023 was 36,662 beside 2022 and is 33,009 beside 2025. All figures as filed (USD m).

const assert = require('node:assert/strict');
const { test } = require('node:test');
const T = require('../lib/fcf-ttm.js');
const O = require('../scripts/fcf-ttm-overlay.js');
const F = require('../scripts/write-filter-universe.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const fixture = require('./fixtures/hand-table-fcf-hon-20261228.json');

const M = 1e6, REV = 'RevenueFromContractWithCustomerExcludingAssessedTax';
const report = (year, values) => values.map((val, i) => ({ start: `${year - i}-01-01`, end: `${year - i}-12-31`, val: val * M, filed: `${year + 1}-02-17`, form: '10-K', accn: 'k' + year }));
const doc = (...reports) => ({ facts: { 'us-gaap': { [REV]: { units: { USD: reports.flat() } } } } });
const hon = doc(report(2024, [38498, 36662, 35466]), report(2025, [37442, 34717, 33009]));

test('the year printed by both reports decides', () => {
  assert.deepEqual(T.mixedYears(hon), [{ newest: 37442 * M, oldest: 35466 * M, newestEnd: '2025-12-31', midEnd: '2023-12-31', oldestEnd: '2022-12-31' }]);
  assert.deepEqual(T.mixedYears(doc(report(2024, [38498, 33100, 35466]), report(2025, [37442, 34717, 33009]))), [], 'less than 1 % is rounding');
  assert.deepEqual(T.mixedYears(doc(report(2024, [38498, 36662, 35466]), report(2025, [37442, 34717, 33009, 31000]))), [], 'the newest report prints the fourth year itself');
  assert.deepEqual(T.mixedYears(doc(report(2025, [37442, 34717, 33009]))), []); assert.deepEqual(T.mixedYears(null), []);
});

test('the cause does not matter, the size only keeps out rounding: smallest marked and largest unmarked firm of 28.12.2026', () => {
  // Green Brick: error in the presentation corrected in the 10-K/A of 11.05.2026, 2023 printed 1.6 % lower. Zions: 0.65 %, stays.
  const grbk = doc(report(2024, [2098.943, 1777.71, 1757.793]), report(2025, [2039.994, 2061.475, 1749.31]));
  assert.deepEqual(T.mixedYears(grbk).map((m) => [m.newest, m.oldest, m.midEnd]), [[2039.994 * M, 1757.793 * M, '2023-12-31']]);
  assert.deepEqual(T.mixedYears(doc(report(2024, [100, 100, 90]), report(2025, [110, 100, 99.35]))), []);
  const s = structuredClone(fixture.snapshot); O.markMixedYears(s, T.mixedYears(hon));
  assert.doesNotMatch(s.meta.growth3Hold, /verkauf|abgespalten|abgegrenzt|gehört/i, 'no cause is claimed');
});

test('filter: the growth over three years is empty with one sentence, the growth of the newest quarter stays', () => {
  const row = (mixed) => { const s = structuredClone(fixture.snapshot); O.markMixedYears(s, mixed);
    return F.buildUniverse({ snapshots: [prepareSnapshot(s)], excluded: new Map([['HON', ['test']]]), athEntries: {}, generatedAt: '2026-12-26T12:00:00Z' }).rows[0]; };
  const old = row([]), now = row(T.mixedYears(hon)), sentence = /^Umsatzwachstum über drei Jahre wird nicht gezeigt, weil das erste und das letzte .*31\.12\.2023 .*31\.12\.2025 .*31\.12\.2022 stammt\.$/;
  assert.deepEqual([old.g3, now.g3, old.g, now.g], [1.82, undefined, 1.32, 1.32]);
  assert.deepEqual([old, now].map((r) => r.aus.filter((x) => sentence.test(x)).length), [0, 1]);
  assert.equal(O.markMixedYears(structuredClone(fixture.snapshot), [{ newest: 37442 * M, oldest: 31000 * M, newestEnd: '2025-12-31', oldestEnd: '2022-12-31' }]), false, 'a repaired series is not marked');
  const s = structuredClone(fixture.snapshot); O.markMixedYears(s, T.mixedYears(hon)); assert.ok(s.meta.growth3Hold); O.markMixedYears(s, []); assert.ok(!('growth3Hold' in s.meta), 'the mark goes with its proof');
});

test('the next annual report does not bring the old growth back while packets still carry the old four years', () => {
  const next = doc(report(2024, [38498, 36662, 35466]), report(2025, [37442, 34717, 33009]), report(2026, [20300, 19945, 19100])), found = T.mixedYears(next);
  assert.ok(!found.some((m) => m.oldest === 35466 * M), 'the newest report speaks of other years');
  const kept = O.keepYears({ mixedYears: T.mixedYears(hon) }, found, '2027-02-18T12:00:00Z'), s = structuredClone(fixture.snapshot);
  assert.equal(O.markMixedYears(s, found), false); assert.equal(O.markMixedYears(s, kept), true);
  assert.deepEqual(O.keepYears({ mixedYears: kept }, found, '2027-02-19T12:00:00Z'), kept, 'no doubles'); assert.deepEqual(O.keepYears(undefined, found, '2027-02-18T12:00:00Z'), found);
  assert.deepEqual(O.keepYears({ mixedYears: T.mixedYears(hon) }, [], '2028-02-18T12:00:00Z'), []);
});
