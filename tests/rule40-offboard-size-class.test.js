'use strict';
/**
 * Rule of 40 rows without a full-board row (onBoard:false) carry the same two size fields as board rows:
 * mcapKlasse from mcapKlasseOf(marketCap) (score.js, absolute USD thresholds) and mcapBand from mcapBandOf
 * with the universe quintile bounds the full boards publish (mcapBounds). Before 19.12.2026 the off-board
 * branch left both null, so on 18.12. YO9.DE (1.82 bn USD) showed no size class (W21 before/after, point 7).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const W = require('../scripts/write-rule40-export.js');
const { snapshot, boardZeile, baueExport, setzeWachstum, laeufer } = require('./rule40-fixture.js');

const { test, bilanz } = laeufer();

function lauf(offBoard, mutate) {
  const f = baueExport([
    { row: boardZeile({ ticker: 'AAA', revGrowthYoYPct: 60, marketCap: 5e9 }), snap: snapshot({ fcfMarginTTM: 30 }) },
    { row: boardZeile({ ticker: 'BBB', name: 'Beta Corp', revGrowthYoYPct: 50, marketCap: 3e9 }), branch: 'industrials',
      snap: snapshot({ fcfMarginTTM: 25, ticker: 'BBB', name: 'Beta Corp' }) },
  ]);
  const snap = snapshot({ fcfMarginTTM: 28, ticker: 'OFFX', name: 'Off Board Inc', marketCap: offBoard.marketCap });
  snap.meta.tradingCurrency = offBoard.currency;
  snap.meta.reportingCurrency = offBoard.currency;
  setzeWachstum(snap, 55);
  snap.meta.ticker = 'OFFX';
  fs.writeFileSync(path.join(f.snapshotsDir, 'OFFX.json'), JSON.stringify(snap));
  if (mutate) mutate(f);
  try {
    W.build({ v1Dir: f.v1Dir, snapshotsDir: f.snapshotsDir, outDir: f.outDir });
    const overview = JSON.parse(fs.readFileSync(path.join(f.outDir, 'overview.json'), 'utf8'));
    return { rows: overview.rows, row: overview.rows.find((r) => r.ticker === 'OFFX') };
  } finally {
    f.aufraeumen();
  }
}

test('off-board USD row: mcapKlasse from the absolute thresholds, mcapBand from the published bounds', () => {
  const { row, rows } = lauf({ marketCap: 6e9, currency: 'USD' });
  assert.ok(row, 'the off-board row must be on the board');
  assert.equal(row.onBoard, false);
  assert.equal(row.marketCap, 6e9);
  assert.equal(row.mcapKlasse, 'mid', '6 bn USD is mid (2 to 10 bn)');
  assert.equal(row.mcapBand, 'large', 'fixture bounds [1, 2, 5, 10] bn: 6 bn lies in the fourth quintile');
  const aaa = rows.find((r) => r.ticker === 'AAA');
  assert.equal(aaa.mcapKlasse, 'large', 'board rows keep their own fields');
  assert.equal(aaa.mcapBand, 'large');
});

test('off-board row without a proven USD market cap keeps both size fields null', () => {
  const { row } = lauf({ marketCap: 6e9, currency: 'EUR' });
  assert.ok(row);
  assert.equal(row.marketCap, null);
  assert.equal(row.mcapKlasse, null);
  assert.equal(row.mcapBand, null);
});

test('boards that disagree on mcapBounds give no band, the absolute class stays', () => {
  const { row } = lauf({ marketCap: 6e9, currency: 'USD' }, (f) => {
    const p = path.join(f.v1Dir, 'full', 'industrials.json');
    const b = JSON.parse(fs.readFileSync(p, 'utf8'));
    b.mcapBounds = [1e9, 2e9, 7e9, 1e10];
    fs.writeFileSync(p, JSON.stringify(b));
  });
  assert.equal(row.mcapKlasse, 'mid');
  assert.equal(row.mcapBand, null, 'two different bound sets: no guessed band');
});

test('a full board from another run (one day older) does not lend its bounds', () => {
  // Codex review of #215 (P2): all boards agreeing is not enough when they come from an older run.
  const { row } = lauf({ marketCap: 6e9, currency: 'USD' }, (f) => {
    for (const name of fs.readdirSync(path.join(f.v1Dir, 'full'))) {
      const p = path.join(f.v1Dir, 'full', name);
      const b = JSON.parse(fs.readFileSync(p, 'utf8'));
      b.generated_at = new Date(Date.parse(b.generated_at) - 86400000).toISOString();
      b.mcapBounds = [1e9, 2e9, 7e9, 1e10];
      fs.writeFileSync(p, JSON.stringify(b));
    }
  });
  assert.equal(row.mcapKlasse, 'mid');
  assert.equal(row.mcapBand, null, 'stale bounds would give "mid"; a band from another run is not shown');
});

test('boards written seconds after the index (as on gh-pages 19.12.: 09:32:26 index, 09:32:29 boards) keep the band', () => {
  const { row } = lauf({ marketCap: 6e9, currency: 'USD' }, (f) => {
    for (const name of fs.readdirSync(path.join(f.v1Dir, 'full'))) {
      const p = path.join(f.v1Dir, 'full', name);
      const b = JSON.parse(fs.readFileSync(p, 'utf8'));
      b.generated_at = new Date(Date.parse(b.generated_at) + 3000).toISOString();
      fs.writeFileSync(p, JSON.stringify(b));
    }
  });
  assert.equal(row.mcapBand, 'large');
});

test('boards without usable mcapBounds give no band', () => {
  const { row } = lauf({ marketCap: 6e9, currency: 'USD' }, (f) => {
    for (const name of fs.readdirSync(path.join(f.v1Dir, 'full'))) {
      const p = path.join(f.v1Dir, 'full', name);
      const b = JSON.parse(fs.readFileSync(p, 'utf8'));
      b.mcapBounds = null;
      fs.writeFileSync(p, JSON.stringify(b));
    }
  });
  assert.equal(row.mcapKlasse, 'mid');
  assert.equal(row.mcapBand, null);
});

test('--check rejects a wrong or missing size label on an off-board row (Codex review r2 of #215)', () => {
  const f = baueExport([
    { row: boardZeile({ ticker: 'AAA', revGrowthYoYPct: 60, marketCap: 5e9 }), snap: snapshot({ fcfMarginTTM: 30 }) },
  ]);
  try {
    const snap = snapshot({ fcfMarginTTM: 28, ticker: 'OFFX', name: 'Off Board Inc', marketCap: 6e9 });
    snap.meta.tradingCurrency = 'USD';
    setzeWachstum(snap, 55);
    snap.meta.ticker = 'OFFX';
    fs.writeFileSync(path.join(f.snapshotsDir, 'OFFX.json'), JSON.stringify(snap));
    W.build({ v1Dir: f.v1Dir, snapshotsDir: f.snapshotsDir, outDir: f.outDir });
    const p = path.join(f.outDir, 'overview.json');
    const original = fs.readFileSync(p, 'utf8');
    const sizeErrors = () => W.check({ v1Dir: f.v1Dir, outDir: f.outDir }).errors.filter((e) => /mcapKlasse|mcapBand/.test(e));
    assert.deepEqual(sizeErrors(), [], 'the written state passes');
    for (const [field, value] of [['mcapKlasse', 'large'], ['mcapKlasse', null], ['mcapBand', 'mid'], ['mcapBand', null]]) {
      const o = JSON.parse(original);
      o.rows.find((r) => r.ticker === 'OFFX')[field] = value;
      fs.writeFileSync(p, JSON.stringify(o));
      assert.equal(sizeErrors().length, 1, field + ' = ' + JSON.stringify(value) + ' must fail the check');
    }
  } finally {
    f.aufraeumen();
  }
});

bilanz('tests/rule40-offboard-size-class.test.js');
