'use strict';
// Packets without meta.runwayInputs (pulled before it existed, or from the statement cache): the store has no line for short-term
// investments, so with a cash outflow the runway is empty (runwayBasis 'unproven') and the lamp "short runway" is never lit
// but named in lampsUnjudged. With the field: tests/runway-inputs.test.js. All amounts made up.
const test = require('node:test'), assert = require('node:assert/strict');
const { overviewMetric } = require('../src/scoring/overview.js');
const { evaluateLamps } = require('../src/scoring/lamps.js');
const { produceRankings, scoreUniverse } = require('../src/scoring/score.js');
const formulas = require('../src/scoring/formulas/index.js');
const W = require('../scripts/write-findash-export.js');
const VALUES = [undefined, null, NaN, -50, 0, 150, 200, 800, 900, 1e9];
const snap = (fcf, ...balance) => ({ annual: { annualFCF: [].concat(fcf).map(value => (value === null ? null : { value })), annualBalance: balance } });
const read = s => { const m = overviewMetric(s, { specialTrack: 'biotech' }), l = evaluateLamps(s); return [m.value, m.runwayBasis, l.flags.shortRunway, l.unjudged]; };

test('cash outflow: no figure and no verdict for any balance, also where the balance would settle it; the reason and the marker stand', () => {
  let n = 0;
  for (const cash of VALUES) for (const assets of VALUES) for (const rec of VALUES) for (const factor of [1, 0.0061965934]) {
    const x = v => (typeof v === 'number' ? v * factor : v);
    const s = snap(-400 * factor, { totalCash: x(cash), currentAssets: x(assets), accountsReceivable: x(rec) });
    assert.deepEqual(read(s), [null, Number.isFinite(cash) ? 'unproven' : null, null, ['shortRunway']]); n++;
  }
  assert.equal(n, 2000);
  assert.deepEqual(read(snap([null, -400], null, { totalCash: 900 })), [null, 'unproven', null, ['shortRunway']]);
});

test('no outflow and an unknown cash flow stay as they were', () => {
  for (const fcf of [0, 5]) {
    assert.deepEqual(read(snap(fcf, { totalCash: 10 })), [9999, null, false, []]);
    assert.deepEqual(read(snap(fcf)), [null, null, false, []]);
  }
  for (const s of [snap(null, { totalCash: 10 }), { annual: {} }]) assert.deepEqual(read(s), [null, null, null, []]);
});

test('SURVIVAL: 9999 first, then the empty rows by ticker; every row passes the export check', () => {
  const s = { NOBURN: snap(5, { totalCash: 10 }), ZBURN: snap(-400, { totalCash: 900 }), HOLLOW: snap(-400), BURN: snap(-400, { totalCash: 200 }) };
  const rows = produceRankings(Object.entries(s).map(([ticker, x]) => ({ ticker, action: 'survival', overview: overviewMetric(x, { specialTrack: 'biotech' }), lamps: evaluateLamps(x).active, lampsUnjudged: evaluateLamps(x).unjudged }))).survival;
  assert.deepEqual(rows.map(r => [r.ticker, r.runwayQuarters, r.runwayBasis]), [['NOBURN', 9999, null], ['BURN', null, 'unproven'], ['HOLLOW', null, null], ['ZBURN', null, 'unproven']]);
  rows.forEach((r, i) => {
    const out = W.mapSurvivalRow({ ...r, ticker: 'ROW' + i }, i), errs = [];
    W.validateSurvivalRow(out, 'x', errs); assert.deepEqual(errs, []);
    assert.deepEqual([out.runwayBasis, out.lampsUnjudged], [r.runwayBasis, i ? ['shortRunway'] : undefined]);
    for (const bad of [{ runwayQuarters: 2, runwayBasis: 'unproven' }, { runwayQuarters: 9999, runwayBasis: 'unproven' }, { runwayQuarters: null, runwayBasis: 'cash-only' }]) {
      const e = []; W.validateSurvivalRow({ ...out, ...bad }, 'x', e); assert.equal(e.length, 1, JSON.stringify(bad));
    }
  });
  const { runwayBasis, ...old } = W.mapSurvivalRow(rows[1], 1), errs = []; W.validateSurvivalRow(old, 'old', errs); assert.deepEqual(errs, []);   // older exports stay readable
});

test('board and overview rows carry the marker, omit it without an outflow and pass the check; score and place do not move', () => {
  const crdo = require('./scoring/fixtures/CRDO.json');
  const scored = fcf => { const s = structuredClone(crdo); s.annual.annualFCF[0] = { value: fcf }; return scoreUniverse([s], formulas); };
  const board = r => Object.values(produceRankings(r).branches).flatMap(b => [...(b.profitable || []), ...(b.unprofitable || [])])[0];
  const burn = scored(-1e12), none = scored(1e6);
  for (const [map, check, a0, b0] of [[W.mapBoardRow, W.validateBoardRow, board(burn), board(none)], [W.mapOverviewRow, W.validateOverviewRow, produceRankings(burn).overview[0], produceRankings(none).overview[0]]]) {
    const own = row => { const e = []; check(row, 'x', e); return e.filter(m => m.includes('lampsUnjudged')).length; };
    const a = map(a0, 0), b = map(b0, 0);
    assert.deepEqual([a.lampsUnjudged, a.lamps.includes('shortRunway'), a.lamps.includes('burning'), Object.hasOwn(b, 'lampsUnjudged')], [['shortRunway'], false, true, false]);
    assert.equal(Object.keys(a)[Object.keys(a).indexOf('lamps') + 1], 'lampsUnjudged');
    assert.deepEqual([own(a), own(b)], [0, 0]);
    for (const bad of [[], ['x'], 'shortRunway', null]) assert.equal(own({ ...a, lampsUnjudged: bad }), 1);
    assert.equal(own({ ...a, lamps: ['shortRunway'] }), 1, 'lit and unjudged at once');
  }
});

test('Rule of 40: a firm outside the full boards names the open verdict and passes the check', () => {
  const fs = require('node:fs'), path = require('node:path'), F = require('./rule40-fixture.js'), R40 = require('../scripts/write-rule40-export.js');
  const f = F.baueExport([{ row: F.boardZeile({ ticker: 'AAA', revGrowthYoYPct: 60 }), snap: F.snapshot() }]);
  const off = F.snapshot({ ticker: 'OFFX', name: 'Off Board Inc', fcfMarginTTM: -20, annualFCF: [-50e6, -60e6, -70e6], annualOCF: [-40e6, -50e6, -60e6] });
  Object.assign(off.meta, { tradingCurrency: 'USD', reportingCurrency: 'USD' }); off.annual.annualBalance = [{ totalCash: 50e6 }]; F.setzeWachstum(off, 80);
  fs.writeFileSync(path.join(f.snapshotsDir, 'OFFX.json'), JSON.stringify(off));
  R40.build({ v1Dir: f.v1Dir, snapshotsDir: f.snapshotsDir, outDir: f.outDir });
  const row = JSON.parse(fs.readFileSync(path.join(f.outDir, 'overview.json'), 'utf8')).rows.find(r => r.ticker === 'OFFX');
  assert.deepEqual([row.onBoard, row.lamps, row.lampsUnjudged], [false, [], ['shortRunway']]);
  assert.deepEqual(R40.check({ v1Dir: f.v1Dir, outDir: f.outDir }).errors.filter(e => e.includes('lampsUnjudged')), []);
});
