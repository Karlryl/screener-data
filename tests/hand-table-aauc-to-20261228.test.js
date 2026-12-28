'use strict';
// 28.12.2026: the rows of 30.10.2026 for the swapped years 2025 and 2024 of Allied Gold named only AAUC. AAUC.TO carries the same vendor
// packet, so the filter showed 2.94 % yearly growth over three years instead of 25.76 %. The rows now cover both listings.
// The second half pins what a passed recheck date of the five margin holds of this day does: it warns, the fields stay empty.

const assert = require('node:assert/strict');
const { test } = require('node:test');
process.env.RUN_DATE_UTC = '2026-12-26';
const H = require('../lib/financial-known-cases.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { fristen } = require('../lib/handtabellen-fristen.js');
const F = require('../scripts/write-filter-universe.js');
const packet = () => structuredClone(require('./fixtures/hand-table-aauc-to-20261228.json').snapshot);
const four = require('./fixtures/hand-table-fcf-umsatz-20261228.json').snapshots;
const ROWS = H.table.cases.filter(c => c.ticker === 'AAUC');
const values = (s, f) => s.annual[f].map(x => x.value);
const row = s => F.buildUniverse({ snapshots: [s], excluded: new Map([[s.meta.ticker, ['test']]]), athEntries: {}, generatedAt: '2026-12-26T12:00:00Z' }).rows[0];

test('AAUC.TO gets the filed years of AAUC; its three-year growth is 25.76, red without the alias', () => {
  assert.equal(ROWS.length, 14); for (const c of ROWS) assert.deepEqual(c.listingAliases, ['AAUC.TO'], c.caseId);
  const s = prepareSnapshot(packet());
  assert.deepEqual(values(s, 'annualRev'), [1331824000, 730382000, 655691000, 669551000]);
  assert.deepEqual(values(s, 'annualGP').slice(0, 2), [506542000, 220234000]);
  assert.deepEqual(values(s, 'annualNetIncome').slice(0, 2), [-51847000, -115632000]);
  assert.deepEqual(values(s, 'annualOpInc').slice(0, 2), [null, null]);
  assert.equal(row(s).g3, 25.76); assert.ok(Math.abs(((1331824 / 669551) ** (1 / 3) - 1) * 100 - 25.76) < 0.005);
  assert.equal(row(s).fcf, undefined);
  for (const c of ROWS) delete c.listingAliases;
  try { assert.equal(row(prepareSnapshot(packet())).g3, 2.94, 'the swapped years without the alias'); } finally { for (const c of ROWS) c.listingAliases = ['AAUC.TO']; }
  assert.equal(row(prepareSnapshot(packet())).g3, 25.76);
});

test('a passed recheck date only warns: the held fields stay empty and the deadline report names the firm', () => {
  const holds = H.table.reviewHolds.filter(h => ['601456.SS', 'PARADEEP.NS', 'AAUC', 'JAN', 'HL'].includes(h.ticker) && h.revision === '2026-12-28-fcfmarge');
  assert.equal(holds.length, 5);
  for (const [day, late] of [['2026-12-29', false], ['2027-04-30', false], ['2027-06-01', true], ['2028-01-01', true]]) {
    process.env.RUN_DATE_UTC = day;
    for (const h of holds) {
      const line = fristen({ tabelle: {}, universum: [], datum: day, sourcedAnnualTable: { records: [] }, reviewHolds: [h] }).zeilen;
      if (late) { assert.equal(line.length, 1); assert.match(line[0], /überschritten\): .*bleiben auch danach leer/); assert.ok(line[0].includes(h.ticker)); }
      if (!four[h.ticker]) continue; // 601456.SS has its own packet test
      const r = H.applyFinancialCases(structuredClone(four[h.ticker]));
      assert.equal(r.snapshot.metrics.fcfMarginTTM?.value ?? null, null, h.ticker + ' ' + day);
      const due = r.events.filter(e => e.reasonCode === 'metric-recheck-due' && e.caseId === h.caseId);
      assert.deepEqual(due.map(e => e.status), late ? ['stale'] : [], h.ticker + ' ' + day);
    }
  }
  process.env.RUN_DATE_UTC = '2026-12-26';
});
