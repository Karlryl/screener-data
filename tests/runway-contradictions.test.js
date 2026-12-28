'use strict';
// 28.12.2026 (blind review of #302): a balance row whose parts contradict each other proves nothing. The figure is withheld
// as 'unproven', the lamp is open and named, and no bound is moved to make the parts agree. All amounts are made up.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { overviewMetric } = require('../src/scoring/overview.js');
const { evaluateLamps } = require('../src/scoring/lamps.js');
const W = require('../scripts/write-findash-export.js');
const R40 = require('../scripts/write-rule40-export.js');
const F = require('./rule40-fixture.js');
const USD = { reportingCurrency: 'USD' };
const read = (row, meta, more = {}) => {
  const s = { annual: { annualFCF: [{ value: -400 }], annualBalance: [].concat(row), ...more }, meta: meta || USD };
  const m = overviewMetric(s, { specialTrack: 'biotech' }), l = evaluateLamps(s);
  return [m.value, m.runwayBasis, l.flags.shortRunway, l.unjudged];
};
const OPEN = [null, 'unproven', null, ['shortRunway']];
const row = (totalCash, currentAssets, accountsReceivable, liquidFunds) => ({ totalCash, currentAssets, accountsReceivable, ...(liquidFunds === undefined ? {} : { liquidFunds }) });

test('parts that contradict each other: no figure, lamp open and named', () => {
  for (const [name, r, meta] of [
    ['receivables above current assets', row(200, 1000, 1200)],
    ['receivables above current assets, cash covers eight quarters', row(900, 1000, 1200)],
    ['cash above current assets', row(200, 100, null)],
    ['cash above current assets, both print as one quarter', row(210, 200, null)],
    ['cash above current assets, cash covers eight quarters', row(900, 100, 0)],
    ['cash and receivables together above current assets', row(200, 1000, 900)],
    ['negative cash', row(-200, 100, null)],
    ['negative cash beside a negative line', row(-10, 100, null, -5)],
    ['negative current assets', row(0, -100, null)],
    ['negative receivables would raise the bound', row(200, 210, -5)],
    ['combined line below cash', row(200, 210, null, 99)],
    ['combined line above current assets', row(200, 1000, null, 5000)],
    ['combined line and receivables above current assets', row(200, 1000, 600, 500)],
    ['no currency named', row(200, 210, null), { reportingCurrency: null }],
    ['conversion failed', row(200, 210, null), { ...USD, fxConversionFailed: true }],
    ['conversion failed, line stored', row(200, 1000, null, 900), { ...USD, fxConversionFailed: true }],
  ]) assert.deepEqual(read(r, meta), OPEN, name);
});

test('parts that fit keep their figure and verdict, also at the edge and with the rounding of a currency factor', () => {
  assert.deepEqual(read(row(200, 210, null), USD), [2, 'cash-only', true, []]);
  assert.deepEqual(read(row(200, 200, null)), [2, 'cash-only', true, []]);
  assert.deepEqual(read(row(200, 1100, 900)), [2, 'cash-only', true, []]);
  assert.deepEqual(read(row(0, 0, 0)), [0, 'cash-only', true, []]);
  assert.deepEqual(read(row(200, 1000, 100, 900)), [9, 'cash-and-short-term-investments', false, []]);
  assert.deepEqual(read(row(200, null, 5000, 900)), [9, 'cash-and-short-term-investments', false, []]);   // nothing to compare with
  const f = 0.1373;   // 0.1 + 0.2 style rounding: the sum is a hair above the converted total
  for (let i = 1; i < 500; i++) assert.equal(read(row(200 * f, (200 + i) * f, i * f))[1], 'cash-only', String(i));
});

test('no outflow and missing inputs stay what they were', () => {
  const s = { meta: USD, annual: { annualFCF: [{ value: 5 }], annualBalance: [row(200, 100, 900)] } };
  assert.deepEqual([overviewMetric(s, { specialTrack: 'biotech' }).value, evaluateLamps(s).flags.shortRunway, evaluateLamps(s).unjudged], [9999, false, []]);
  assert.deepEqual(read(row(null, 100, null)), [null, null, null, ['shortRunway']]);
  assert.deepEqual(read(row(null, 100, null, 500)), [null, null, null, ['shortRunway']]);   // the line contradicts the assets
});

test('dates apart: a contradiction in the balance of the cash flow year opens the lamp, the figure of the newest row stays', () => {
  const ends = { annualBalanceEnds: ['2026-06-30', '2025-06-30'], annualFCFEnds: ['2025-06-30'] };
  assert.deepEqual(read([row(200, 210, null), row(200, 210, null)], null, ends), [2, 'cash-only', true, []]);
  assert.deepEqual(read([row(200, 210, null), row(200, 1000, 1200)], null, ends), [2, 'cash-only', null, ['shortRunway']]);
  assert.deepEqual(read([row(200, 1000, null, 900), row(200, 1000, null, 5000)], null, ends), [9, 'cash-and-short-term-investments', null, ['shortRunway']]);
});

test('Rule of 40: a firm outside the full boards names the open verdict, and the check refuses the same lamp in both lists', () => {
  const build = assets => {
    const f = F.baueExport([{ row: F.boardZeile({ ticker: 'AAA', revGrowthYoYPct: 60 }), snap: F.snapshot() }]);
    const off = F.snapshot({ ticker: 'OFFX', name: 'Off Board Inc', fcfMarginTTM: -20, annualFCF: [-50e6, -60e6, -70e6], annualOCF: [-40e6, -50e6, -60e6] });
    Object.assign(off.meta, { tradingCurrency: 'USD', reportingCurrency: 'USD' });
    off.annual.annualBalance = [{ totalCash: 50e6, currentAssets: assets }];
    F.setzeWachstum(off, 80);
    fs.writeFileSync(path.join(f.snapshotsDir, 'OFFX.json'), JSON.stringify(off));
    R40.build({ v1Dir: f.v1Dir, snapshotsDir: f.snapshotsDir, outDir: f.outDir });
    const file = path.join(f.outDir, 'overview.json'), out = JSON.parse(fs.readFileSync(file, 'utf8'));
    const errors = () => { fs.writeFileSync(file, JSON.stringify(out)); return R40.check({ v1Dir: f.v1Dir, outDir: f.outDir }).errors.filter(e => e.includes('lampsUnjudged')); };
    return { row: out.rows.find(r => r.ticker === 'OFFX'), errors };
  };
  const open = build(500e6), proven = build(55e6);
  assert.deepEqual([open.row.onBoard, open.row.lamps, open.row.lampsUnjudged], [false, [], ['shortRunway']]);
  assert.equal(Object.keys(open.row)[Object.keys(open.row).indexOf('lamps') + 1], 'lampsUnjudged');
  assert.deepEqual([proven.row.onBoard, Object.hasOwn(proven.row, 'lampsUnjudged')], [false, false]);
  assert.deepEqual([open.errors(), proven.errors()], [[], []]);
  open.row.lamps = ['shortRunway'];
  assert.equal(open.errors().length, 1);
  open.row.lamps = []; open.row.lampsUnjudged = [];
  assert.equal(open.errors().length, 1);
  for (const check of [W.validateBoardRow, W.validateOverviewRow, W.validateSurvivalRow]) {
    const errs = []; check({ lamps: ['shortRunway'], lampsUnjudged: ['shortRunway'] }, 'x', errs);
    assert.equal(errs.filter(e => e.includes('lampsUnjudged')).length, 1);
  }
});
