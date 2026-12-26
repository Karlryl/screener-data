'use strict';
// 25.12.2026: EBOS reports in AUD, the vendor's yearly statement is in NZD and was read as AUD (growth 24.2 % instead of 9.9 %).
// Fixture: stored snapshot of EBO.AX, data day 19.12.2026.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { applyFinancialCases, table } = require('../lib/financial-known-cases.js');
const score = require('../src/scoring/score.js'), formulas = require('../src/scoring/formulas/index.js');
const { buildUniverse } = require('../scripts/write-filter-universe.js');
const stored = require('./fixtures/hand-table-ebos-20261225.json');
const LISTINGS = ['EBO.AX', 'EBO.NZ', 'EBOSF', 'EBOSY'];
const packet = ticker => { const s = structuredClone(stored); s.meta.ticker = ticker; return s; };
const scored = (s, config) => score.scoreUniverse([applyFinancialCases(s, config).snapshot], formulas)[0];

test('the vendor year is not the printed one: the stored figures miss it by a factor that changes from year to year', () => {
  const fx = stored.meta.fxRateApplied, year = i => stored.annual.annualRev[i].value / fx / 1e6;
  assert.equal(stored.meta.reportingCurrencyOriginal, 'AUD');
  assert.ok(Math.abs(year(0) / 13486.684 - 1.2165) < 1e-3); assert.ok(Math.abs(year(1) / 12266.898 - 1.0768) < 1e-3); assert.ok(Math.abs(year(2) / 13189.1 - 1.0926) < 1e-3);
  assert.ok(Math.abs(stored.annual.annualNetIncome[0].value / fx / 1e6 / 225.187 - 1.2165) < 1e-3);
  assert.ok(Math.abs(stored.metrics.revenueTTM.value / fx / 1e6 / 13486.684 - 1) < 1e-3, 'the trailing revenue is right');
});

test('a packet of EBO.AX has no score under any EBOS ticker and names the reason; without the row it scores again', () => {
  for (const ticker of LISTINGS) {
    const q = table.quarantines.find(x => x.ticker === ticker), r = applyFinancialCases(packet(ticker));
    assert.equal(r.snapshot.meta.financialDataIssue.caseId, q.caseId);
    assert.ok(!r.events.some(e => e.status === 'stale'));
    const row = scored(packet(ticker));
    assert.equal(row.score, null); assert.equal(row.reason, 'data-suspect'); assert.equal(row.reasonText, q.reason);
  }
  const open = structuredClone(table); open.quarantines = open.quarantines.filter(q => !LISTINGS.includes(q.ticker));
  assert.ok(Number.isFinite(scored(packet('EBO.AX'), { table: open }).score), 'the guard is the row itself');
});

test('the filter shows no growth for EBOS but keeps the ratios that do not rest on the yearly statement', () => {
  const feed = s => buildUniverse({ snapshots: [s], excluded: new Map([['EBO.AX', ['data-suspect']]]), generatedAt: '2026-12-19T05:00:00.000Z' }).rows[0];
  const row = feed(applyFinancialCases(packet('EBO.AX')).snapshot);
  assert.equal(feed(packet('EBO.AX')).g, 24.22, 'without the hold the wrong growth shows');
  assert.equal(row.g, undefined); assert.equal(row.g3, undefined);
  assert.ok(row.aus.includes('data-suspect'));
  assert.equal(row.ps, 0.29);
});
