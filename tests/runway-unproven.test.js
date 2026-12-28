'use strict';
// 28.12.2026: a runway from bare cash is shown only where the stored balance proves its whole quarter; otherwise it is
// withheld as 'unproven' until a full pull stores the vendor's combined line.
const test = require('node:test'), assert = require('node:assert/strict');
const { overviewMetric } = require('../src/scoring/overview.js');
const { shortRunway } = require('../src/scoring/lamps.js');
const { produceRankings } = require('../src/scoring/score.js');
const W = require('../scripts/write-findash-export.js');
const snap = (fcf, ...rows) => ({ annual: { annualFCF: [].concat(fcf).map(value => (value === null ? null : { value })), annualBalance: rows } });
const runway = s => { const m = overviewMetric(s, { specialTrack: 'biotech' }); return [m.value, m.runwayBasis, m.runwayQuartersCashOnly]; };
const FUNDS = 'cash-and-short-term-investments';

test('withheld where the bounds differ, shown where they print as one quarter', () => {
  const at = currentAssets => runway(snap(-400, { totalCash: 510, currentAssets }));
  assert.deepEqual(at(549), [5.1, 'cash-only', 5.1]);
  assert.deepEqual(at(550), [null, 'unproven', 5.1]);
  assert.deepEqual(runway(snap(-400, { totalCash: 200, currentAssets: 700, accountsReceivable: 480 })), [2, 'cash-only', 2]);
  assert.deepEqual(runway(snap(-400, { totalCash: 900, currentAssets: 100 })), [9, 'cash-only', 9]);   // assets below cash
  for (const cash of [200, 900]) assert.deepEqual(runway(snap(-400, { totalCash: cash })), [null, 'unproven', cash / 100]);
});

test('the stored combined line heals it, also when it equals cash; an unusable line does not', () => {
  assert.deepEqual(runway(snap(-400, { totalCash: 510, liquidFunds: 2600, currentAssets: 3000 })), [26, FUNDS, 5.1]);
  assert.deepEqual(runway(snap(-400, { totalCash: 510, liquidFunds: 510, currentAssets: 3000 })), [5.1, FUNDS, 5.1]);
  assert.deepEqual(runway(snap(-400, { totalCash: 510, liquidFunds: 99, currentAssets: 3000 })), [null, 'unproven', 5.1]);
});

test('unproven names that one reason only: no outflow and missing inputs keep null', () => {
  assert.deepEqual(runway(snap(5, { totalCash: 10 })), [9999, null, 9999]);
  for (const s of [snap(5), snap(null, { totalCash: 10 }), snap(-400), snap(-400, { liquidFunds: 10, currentAssets: 10 }), { annual: {} }]) assert.deepEqual(runway(s), [null, null, null]);
});

test('the lamp follows the best line on the balance: bare cash as before, the combined line once stored', () => {
  const lamp = (cash, liquidFunds) => shortRunway(snap(-400, { totalCash: cash, currentAssets: 3000, ...(liquidFunds ? { liquidFunds } : {}) }));
  assert.deepEqual([lamp(510), lamp(799), lamp(800)], [true, true, false]);
  assert.deepEqual([lamp(510, 2600), lamp(510, 799), lamp(510, 99)], [false, true, true]);
  assert.deepEqual([shortRunway(snap(5)), shortRunway(snap(-400)), shortRunway(snap(null, { totalCash: 1 }))], [false, null, null]);
});

test('SURVIVAL: withheld rows stand behind every figure; a withheld figure can stand beside a proven lamp', () => {
  const s = { NOBURN: snap(5, { totalCash: 10 }), FUNDED: snap(-400, { totalCash: 510, liquidFunds: 2600 }), PROVEN: snap(-400, { totalCash: 200, currentAssets: 210 }),
    AOPEN: snap(-400, { totalCash: 200, currentAssets: 600 }), HOLLOW: snap(-400) };
  const rows = produceRankings(Object.entries(s).map(([ticker, x]) => ({ ticker, action: 'survival', overview: overviewMetric(x, { specialTrack: 'biotech' }), lamps: [] }))).survival;
  assert.deepEqual(rows.map(r => [r.ticker, r.runwayQuarters, r.runwayBasis]),
    [['NOBURN', 9999, null], ['FUNDED', 26, FUNDS], ['PROVEN', 2, 'cash-only'], ['AOPEN', null, 'unproven'], ['HOLLOW', null, null]]);
  assert.equal(shortRunway(s.AOPEN), true);
  const check = r => { const errs = []; W.validateSurvivalRow(r, 'x', errs); return errs; };
  rows.forEach((r, i) => {
    const out = W.mapSurvivalRow(r, i);
    assert.deepEqual(check(out), []);
    for (const [runwayQuarters, runwayBasis] of [[2, 'unproven'], [9999, 'unproven'], [null, 'cash-only'], [null, FUNDS], [null, 'x']])
      assert.equal(check({ ...out, runwayQuarters, runwayBasis }).length, 1, runwayQuarters + ' ' + runwayBasis);
  });
});
