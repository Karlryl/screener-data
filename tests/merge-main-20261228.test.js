'use strict';
// Merge of main (#307) into the W17 draft (#275) on 2026-12-28: at four places both sides changed the same lines. Each check needs both
// halves at once, so a side that gets lost in a later merge turns it red. All amounts made up.
const test = require('node:test'), assert = require('node:assert/strict');
const { produceRankings } = require('../src/scoring/score.js');
const { overviewMetric } = require('../src/scoring/overview.js');
const { profitStreak, officialProfitStreak } = require('../src/scoring/profit-streak.js');
const W = require('../scripts/write-findash-export.js');

const bound = { value: 4e8, currency: 'USD', priceDay: '2026-12-18', countDay: '2026-10-30' };
const burning = { annual: { annualFCF: [{ value: -400 }], annualBalance: [{ totalCash: 900 }] } };

test('one row names the open lamp of main and the proven lower bound of the branch', () => {
  const [row] = produceRankings([{ ticker: 'BOTH', action: 'survival', overview: overviewMetric(burning, { specialTrack: 'biotech' }), lamps: ['burning'], lampsUnjudged: ['shortRunway'], marketCapLowerBound: bound }]).survival;
  assert.deepEqual([row.runwayQuarters, row.runwayBasis, row.lampsUnjudged, row.marketCapLowerBound], [null, 'unproven', ['shortRunway'], bound]);
});

test('the companion note of the branch stands beside the withheld runway of main', () => {
  const m = overviewMetric(burning, { specialTrack: 'biotech', marginGap: true });
  assert.deepEqual([m.kind, m.value, m.runwayBasis, m.companionNote], ['runway-badge', null, 'unproven', { margin: null, reason: 'no-comparable-growth' }]);
});

test('the published overview row carries both markers, the lamp marker right behind the lamps', () => {
  const row = W.mapOverviewRow({ ticker: 'BOTH', track: 'unprofitable', score: 50, lamps: ['burning'], lampsUnjudged: ['shortRunway'], overviewCompanion: null, overviewCompanionNote: { margin: null, reason: 'year-fcf-missing' }, marketCap: 1e9 }, 0);
  assert.deepEqual([row.lampsUnjudged, row.overviewCompanionNote.reason], [['shortRunway'], 'year-fcf-missing']);
  assert.equal(Object.keys(row)[Object.keys(row).indexOf('lamps') + 1], 'lampsUnjudged');
});

test('the streak of the store stops at a missing report, that of an official record counts its own years', () => {
  const v = (list) => list.map((value) => ({ value }));
  assert.equal(profitStreak('X', { _fys: [2025, 2023], annualOpInc: v([2, 1]) }).jahre, 1);
  assert.equal(profitStreak('X', { _fys: [2025, 2024], annualFiled: ['2025-01-31', '2024-01-31'], annualOpInc: v([2, 1]) }, '2026-12-28'), null, 'the newest report is older than 480 days');
  const own = officialProfitStreak({ annual: { annualOpInc: v([3, 2, -1]), annualOpIncEnds: ['2025-12-31', '2024-12-31', '2023-12-31'], annualNetIncome: [] } });
  assert.deepEqual([own.jahre, own.letzterVerlust], [2, 2023]);
});
