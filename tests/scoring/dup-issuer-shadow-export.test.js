'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const shadow = require('../../lib/dup-issuer-shadow-table.js');
const table = shadow.loadDupIssuerShadowTable();
const writerFile = path.join(__dirname, '..', '..', 'scripts', 'write-findash-export.js');
const writerSource = fs.readFileSync(writerFile, 'utf8');

// Execute the real mappers. Unrelated data helpers are inert; no snapshot, ATH,
// calibration or engine-output file is opened. The real shadow loader still runs.
function writer(apply = shadow.applyDupIssuerShadow, loader = shadow.loadDupIssuerShadowTable) {
  const module = { exports: {} };
  const context = {
    module, __dirname: path.dirname(writerFile), process: { env: {} }, console,
    require(id) {
      if (id === 'path') return path;
      if (id === 'fs') return { readFileSync() { throw new Error('Fixture has no external data'); } };
      if (id === '../lib/dup-issuer-shadow-table.js') return { ...shadow, applyDupIssuerShadow: apply, loadDupIssuerShadowTable: loader };
      if (id === '../lib/non-operating-classes.js') return require('../../lib/non-operating-classes.js'); // P89 shadow lookup, real module
      // This fixture has no snapshots, which the writer reads as a rejected row for a ticker with a market-cap case (GLXY, 1GLXY.MI since 01.11.2026). Stays inert here.
      if (id === '../lib/market-cap-guard.js') return { ...require('../../lib/market-cap-guard.js'), table: {}, holds: {} };
      // P184 is additive; isolate its helpers while exercising the real duplicate mapper.
      if (id === '../configs/g31-hinweise.json') return { definitionen: [] }; // Definition hints stay inert in this fixture.
      if (id === '../lib/g31-recency.js') return { g31Export: () => ({ g31Shadow: null, g31Overview: {} }), g31Variant: () => null, g31Last: row => row };
      if (id === '../lib/stale-period.js') return require('../../lib/stale-period.js'); // Stufe 4 label: the real module, no inert stub
      // Card data contract (23.11.2026): the pure helpers are real, the price store stays empty in this fixture.
      if (id === '../lib/official-only.js') return require('../../lib/official-only.js'); // W17 switch: the real module, off here
      if (id === '../lib/cycle-window.js') return require('../../lib/cycle-window.js'); // W17 measuring option: the real guard, off here
      if (id === '../lib/price12m.js') return require('../../lib/price12m.js');
      if (id === '../lib/fcf-ttm.js') return require('../../lib/fcf-ttm.js');
      if (id === '../lib/price-history-store.js') return { loadMeta: () => null, loadShard: () => ({}), shardOf: () => 0 };
      return { displayFor: () => null, athReasonFor: () => 'fixture', financialReasons: () => [], storeHeld: () => false, safeSnapshotFilename: (ticker) => ticker + '.json', overviewGrowthHold: () => null, sealedEraSnapshot: () => false }; // P186 hold stays inert in this fixture
    },
  };
  vm.runInNewContext(writerSource, context, { filename: writerFile });
  return module.exports;
}

function assertMarked(rows) {
  for (const entry of Object.values(table)) {
    for (const row of rows.filter((r) => entry.tickers.includes(r.ticker))) {
      const kept = shadow.markKeeps(entry); // codeKeeps, or the home listing where markFollowsHomeListing is set
      if (row.ticker === kept) assert.ok(!Object.hasOwn(row, 'dupIssuer'), `${row.ticker}: kept ticker must not be flagged`);
      else assert.equal(row.dupIssuer?.of, kept, `${row.ticker}: missing/wrong dupIssuer.of (expected ${kept})`);
    }
  }
}

const fixture = (tickers) => tickers.map((ticker, i) => ({
  ticker, name: `Original ${ticker}`, rank: i + 1, score: 90 - i,
  track: 'profitable', coverageAxes: '7/7', marketCap: null, revGrowthYoYPct: null,
  lamps: [], runwayQuarters: 12 - i,
}));
const unprocessed = fixture(['ELPC', 'CPLE3.SA']);

// Deliberate red run uses only an unprocessed in-memory fixture, never source mutation.
if (process.argv.includes('--prove-red')) {
  assertMarked(unprocessed);
  throw new Error('Guard failed to reject the unprocessed fixture');
}

test('guard detects the bypassed applicator on the unprocessed pair', () => {
  assert.throws(() => assertMarked(unprocessed), /ELPC: missing\/wrong dupIssuer\.of \(expected CPLE3\.SA\)/);
});

test('all three real mappers mark every listed secondary and change no other output', () => {
  const mapped = writer();
  const bypassed = writer((row) => row);
  for (const mapper of ['mapBoardRow', 'mapOverviewRow', 'mapSurvivalRow']) {
    for (const entry of Object.values(table)) {
      const input = fixture(entry.tickers);
      const inputBytes = JSON.stringify(input);
      const rows = input.map(mapped[mapper]);
      const baseline = input.map(bypassed[mapper]);
      assert.equal(rows.length, input.length);
      assertMarked(rows);
      for (const row of rows) {
        if (row.ticker !== shadow.markKeeps(entry)) assert.deepEqual(row.dupIssuer, {
          of: shadow.markKeeps(entry), issuer: entry.issuer, basis: 'hand-table:dup-issuer-shadow',
        });
      }
      const stripped = rows.map(({ dupIssuer, ...rest }) => rest);
      assert.equal(JSON.stringify(stripped), JSON.stringify(baseline), `${mapper}: unrelated output changed`);
      assert.equal(JSON.stringify(input), inputBytes, 'source rows were mutated');
    }
  }
});

test('secondary alone is still marked, including the short-list AVAV.SW case', () => {
  const rows = fixture(['AVAV.SW']).map(writer().mapBoardRow);
  assertMarked(rows);
  assert.equal(rows[0].dupIssuer.of, 'AVAV');
});

test('Galaxy, SpaceX and Lygend carry literal markers in all three mappers', () => {
  const mapped = writer();
  for (const mapper of ['mapBoardRow', 'mapOverviewRow', 'mapSurvivalRow']) {
    const rows = fixture(['0P0.DE', 'SPCX.WA', '001246.SZ']).map(mapped[mapper]);
    assert.deepEqual(rows.map(r => r.dupIssuer?.of), ['GLXY', 'SPCX', '2245.HK']);
  }
});

test('distinct issuers remain two rows, absent table issuers cause no flag or error', () => {
  const rows = fixture(['FBNC', 'FBP']).map(writer().mapBoardRow);
  assert.deepEqual(rows.map((row) => row.ticker), ['FBNC', 'FBP']);
  assert.ok(rows.every((row) => !Object.hasOwn(row, 'dupIssuer')));
  assertMarked(rows);
  assertMarked([]);
});

test('shared mapper loads once and never silently ignores a missing or malformed table', () => {
  let loads = 0;
  const mapped = writer(shadow.applyDupIssuerShadow, () => { loads++; return shadow.loadDupIssuerShadowTable(); });
  for (const mapper of ['mapBoardRow', 'mapOverviewRow', 'mapSurvivalRow']) fixture(['ELPC', 'CPLE3.SA']).map(mapped[mapper]);
  assert.equal(loads, 1);
  for (const message of ['ENOENT: missing table', 'malformed table']) {
    const broken = writer(shadow.applyDupIssuerShadow, () => { throw new Error(message); });
    assert.throws(() => broken.mapBoardRow(fixture(['ELPC'])[0], 0), { message });
    assert.throws(() => broken.build(), { message });
  }
});
