'use strict';
// 25.12.2026: Xero reports in NZD, the vendor's yearly statement is in AUD and was read as NZD (growth 20.15 % instead of 30.9 %).
// Fixture: stored snapshot of XRO.AX, data day 19.12.2026.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { applyFinancialCases, table } = require('../lib/financial-known-cases.js');
const score = require('../src/scoring/score.js'), formulas = require('../src/scoring/formulas/index.js');
const { buildUniverse } = require('../scripts/write-filter-universe.js');
const stored = require('./fixtures/hand-table-xero-20261225.json');
const packet = () => structuredClone(stored);
const scored = (s, config) => score.scoreUniverse([applyFinancialCases(s, config).snapshot], formulas)[0];

test('the vendor year is not the printed one: revenue and profit miss it by the same factor, which changes from year to year', () => {
  const fx = stored.meta.fxRateApplied, year = (series, i) => stored.annual[series][i].value / fx / 1e6;
  assert.equal(stored.meta.reportingCurrencyOriginal, 'NZD');
  assert.ok(Math.abs(year('annualRev', 0) / 2753.081 - 0.8339) < 1e-3); assert.ok(Math.abs(year('annualRev', 1) / 2102.652 - 0.9088) < 1e-3); assert.ok(Math.abs(year('annualRev', 2) / 1713.767 - 0.9173) < 1e-3);
  assert.ok(Math.abs(year('annualNetIncome', 0) / 167.42 - 0.8339) < 1e-3); assert.ok(Math.abs(year('annualNetIncome', 1) / 227.817 - 0.9088) < 1e-3);
});

test('XRO.AX has no score and names the reason; without the row it scores again', () => {
  const q = table.quarantines.find(x => x.ticker === 'XRO.AX'), r = applyFinancialCases(packet());
  assert.equal(r.snapshot.meta.financialDataIssue.caseId, q.caseId);
  assert.ok(!r.events.some(e => e.status === 'stale'));
  const row = scored(packet());
  assert.equal(row.score, null); assert.equal(row.reason, 'data-suspect'); assert.equal(row.reasonText, q.reason);
  const open = structuredClone(table); open.quarantines = open.quarantines.filter(x => x.ticker !== 'XRO.AX');
  assert.ok(Number.isFinite(scored(packet(), { table: open }).score), 'the guard is the row itself');
});

test('the filter shows no growth for Xero but keeps the ratios of the trailing twelve months', () => {
  const feed = s => buildUniverse({ snapshots: [s], excluded: new Map([['XRO.AX', ['data-suspect']]]), generatedAt: '2026-12-19T05:00:00.000Z' }).rows[0];
  const open = feed(packet()), row = feed(applyFinancialCases(packet()).snapshot);
  assert.equal(open.g, 20.15, 'without the hold the wrong growth shows');
  assert.equal(row.g, undefined); assert.equal(row.g3, undefined);
  assert.ok(row.aus.includes('data-suspect'));
  for (const k of ['ps', 'evs', 'gm', 'roe']) assert.equal(row[k], open[k], k);
  assert.equal(row.ps, 5.22);
});
