'use strict';
// 28.12.2026: the lamp "short runway" lights only where the stored balance proves less than
// eight quarters, and a lamp that is dark without a proof is named in lampsUnjudged.
// Amounts as stored in the packets of data day 26.12.2026 (ELVN, JOBY, IONS, WOLF); the short rows are made up.
const test = require('node:test'), assert = require('node:assert/strict');
const { overviewMetric } = require('../src/scoring/overview.js');
const { shortRunway, evaluateLamps } = require('../src/scoring/lamps.js');
const { produceRankings, scoreUniverse } = require('../src/scoring/score.js');
const formulas = require('../src/scoring/formulas/index.js');
const W = require('../scripts/write-findash-export.js');
const snap = (fcf, ...rows) => ({ meta: { reportingCurrency: 'USD' }, annual: { annualFCF: [].concat(fcf).map(value => (value === null ? null : { value })), annualBalance: rows } });
const cashLamps = s => { const { active, unjudged } = evaluateLamps(s); return [active.filter(l => l === 'burning' || l === 'shortRunway'), unjudged]; };
const STORED = {
  ELVN: snap(-70459000, { totalCash: 98896000, currentAssets: 474878000, accountsReceivable: null }),
  JOBY: snap(-563811000, { totalCash: 240810000, currentAssets: 1445754000, accountsReceivable: 7139000 }),
  IONS: snap(-325667000, { totalCash: 372260000, currentAssets: 2990635000, accountsReceivable: 66059000 }),
};
const at = (cash, currentAssets) => snap(-400, { totalCash: cash, ...(currentAssets === undefined ? {} : { currentAssets }) });

test('room for money outside the cash line: lamp dark, named as unjudged, the cash outflow stays lit', () => {
  for (const [t, s] of Object.entries(STORED)) {
    assert.equal(shortRunway(s), null, t);
    assert.deepEqual(cashLamps(s), [['burning'], ['shortRunway']], t);
  }
  assert.deepEqual(cashLamps(at(200, 800)), [['burning'], ['shortRunway']]);
  assert.deepEqual(cashLamps(at(200)), [['burning'], ['shortRunway']]);   // no current assets: nothing bounds it
});

test('proven short stays lit, also beside a withheld figure; proven long stays dark; neither is unjudged', () => {
  const wolf = snap([null, -1748000000], { totalCash: 576300000, currentAssets: 1589400000, accountsReceivable: 96900000 }); // 1.3 to 3.4
  for (const s of [wolf, at(200, 799), at(200, 210)]) assert.deepEqual(cashLamps(s), [['burning', 'shortRunway'], []]);
  assert.deepEqual([overviewMetric(wolf, { specialTrack: 'biotech' }).value, overviewMetric(wolf, { specialTrack: 'biotech' }).runwayBasis], [null, 'unproven']);
  for (const s of [at(800, 9000), at(900)]) assert.deepEqual(cashLamps(s), [['burning'], []]);
});

test('outflow with cash missing as well is named; an unknown or no outflow is not', () => {
  for (const s of [snap(-400), snap(-400, { currentAssets: 10 })]) assert.deepEqual([shortRunway(s), ...cashLamps(s)], [null, ['burning'], ['shortRunway']]);
  for (const s of [snap(null, { totalCash: 10 }), { annual: {} }]) assert.deepEqual([shortRunway(s), evaluateLamps(s).unjudged], [null, []]);
  for (const fcf of [0, 5]) for (const s of [snap(fcf, { totalCash: 10 }), snap(fcf)]) assert.deepEqual([shortRunway(s), evaluateLamps(s).unjudged], [false, []]);
});

test('with the combined line stored the verdict is known; dates apart leave it open, named as well', () => {
  const both = (first, second, ends = ['2026-06-30', '2025-06-30']) => ({ meta: { reportingCurrency: 'USD' }, annual: { annualFCF: [{ value: -400 }], annualFCFEnds: ['2025-06-30'],
    annualBalance: [first, second], annualBalanceEnds: ends } });
  const row = (liquidFunds, currentAssets) => ({ totalCash: 100, ...(liquidFunds ? { liquidFunds } : {}), ...(currentAssets ? { currentAssets } : {}) });
  assert.deepEqual(cashLamps(snap(-400, row(2600))), [['burning'], []]);
  assert.deepEqual(cashLamps(snap(-400, row(300))), [['burning', 'shortRunway'], []]);
  assert.deepEqual(cashLamps(snap(-400, row(50, 900))), [['burning'], ['shortRunway']]);   // unusable line counts as none
  assert.deepEqual(cashLamps(both(row(900), row(300))), [['burning'], ['shortRunway']]);                 // both known, they disagree
  assert.deepEqual(cashLamps(both(row(300), row(300), ['2026-06-30', '2024-06-30'])), [['burning'], ['shortRunway']]); // no balance of that year
  assert.deepEqual(cashLamps(both(row(300), row(0, 900))), [['burning'], ['shortRunway']]); // the older balance lacks the line
  assert.deepEqual(cashLamps(both(row(0, 900), row(300))), [['burning'], ['shortRunway']]);
});

test('no lit lamp of the old rule goes dark without a marker while the packet has no combined line', () => {
  const values = [null, 0, 100, 300, 700, 799, 800, 5000], ends = [null, ['2025-12-31', '2024-12-31']], flows = [null, ['2025-12-31'], ['2024-12-31'], ['2023-12-31']];
  let lit = 0, dark = 0;
  for (const c0 of values) for (const c1 of values) for (const a0 of values) for (const a1 of [null, 300, 5000]) for (const r of [null, 200]) for (const be of ends) for (const fe of flows) {
    const s = { meta: { reportingCurrency: 'USD' }, annual: { annualFCF: [{ value: -400 }], ...(fe ? { annualFCFEnds: fe } : {}), ...(be ? { annualBalanceEnds: be } : {}),
      annualBalance: [{ totalCash: c0, currentAssets: a0, accountsReceivable: r }, { totalCash: c1, currentAssets: a1, accountsReceivable: r }] } };
    const cash = c0 ?? c1;
    if (cash === null || cash / 100 >= 8) continue;   // main: newest cash over a quarter's outflow, below eight
    lit++;
    const { flags, unjudged } = evaluateLamps(s);
    if (flags.shortRunway === true) { assert.deepEqual(unjudged, []); continue; }
    dark++;
    assert.deepEqual(unjudged, ['shortRunway'], JSON.stringify(s));
  }
  assert.ok(lit > dark && dark > 100);
});

test('cash missing for the year of the cash flow (NGS, stored amounts of 26.12.2026): dark and named', () => {
  const ngs = { meta: { reportingCurrency: 'USD' }, annual: { annualFCF: [{ value: -58560000 }], annualFCFEnds: ['2025-12-31'], annualBalanceEnds: ['2025-12-31', '2024-12-31'],
    annualBalance: [{ totalCash: null, currentAssets: 57123000, accountsReceivable: 18497000 }, { totalCash: 2142000, currentAssets: 48176000, accountsReceivable: 15626000 }] } };
  assert.deepEqual(cashLamps(ngs), [['burning'], ['shortRunway']]);
  ngs.annual.annualBalance[0].liquidFunds = 9000000;   // the line does not help while the cash beside it is missing
  ngs.annual.annualBalance[1].liquidFunds = 9000000;
  assert.deepEqual(cashLamps(ngs), [['burning'], ['shortRunway']]);
});

test('SURVIVAL, board and overview rows carry the marker, omit it when empty and pass the export check', () => {
  const crdo = require('./scoring/fixtures/CRDO.json');
  const scored = assets => {
    const s = structuredClone(crdo);
    s.annual.annualFCF[0] = { value: -4 * s.annual.annualBalance[0].totalCash };   // one quarter of cash
    s.annual.annualBalance[0].accountsReceivable = null;
    s.annual.annualBalance[0].currentAssets = assets * s.annual.annualBalance[0].totalCash;
    return scoreUniverse([s], formulas);
  };
  const lit = scored(1), open = scored(20);
  assert.equal(open[0].score, lit[0].score);
  assert.deepEqual(open[0].lamps, lit[0].lamps.filter(l => l !== 'shortRunway'));
  const survival = produceRankings(Object.entries({ ELVN: STORED.ELVN, SHORT: at(200, 210) }).map(([ticker, x]) => {
    const { active, unjudged } = evaluateLamps(x);
    return { ticker, action: 'survival', overview: overviewMetric(x, { specialTrack: 'biotech' }), lamps: active, ...(unjudged.length ? { lampsUnjudged: unjudged } : {}) };
  })).survival;
  const board = r => Object.values(produceRankings(r).branches).flatMap(b => [...(b.profitable || []), ...(b.unprofitable || [])])[0];
  for (const [map, check, marked, plain] of [
    [W.mapSurvivalRow, W.validateSurvivalRow, survival.find(r => r.ticker === 'ELVN'), survival.find(r => r.ticker === 'SHORT')],
    [W.mapBoardRow, W.validateBoardRow, board(open), board(lit)],
    [W.mapOverviewRow, W.validateOverviewRow, produceRankings(open).overview[0], produceRankings(lit).overview[0]]]) {
    const own = row => { const errs = []; check(row, 'x', errs); return errs.filter(e => e.includes('lampsUnjudged')); };
    const a = map(marked, 0), b = map(plain, 0);
    assert.deepEqual(a.lampsUnjudged, ['shortRunway']); assert.equal(a.lamps.includes('shortRunway'), false);
    assert.equal(Object.hasOwn(b, 'lampsUnjudged'), false); assert.equal(b.lamps.includes('shortRunway'), true);
    assert.deepEqual([own(a), own(b)], [[], []]);
    assert.equal(Object.keys(a)[Object.keys(a).indexOf('lamps') + 1], 'lampsUnjudged');
    for (const bad of [[], ['x'], 'shortRunway', null, ['shortRunway', 'shortRunway']]) assert.equal(own({ ...a, lampsUnjudged: bad }).length, 1, JSON.stringify(bad));
    assert.equal(own({ ...b, lampsUnjudged: ['shortRunway'] }).length, 1, 'lit and unjudged at once');
  }
});
