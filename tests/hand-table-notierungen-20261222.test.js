'use strict';
// Three rows the check of the data run of 22.12.2026 (51046827236) found on the live boards:
// IOS.SW took the board place of IOS.DE because the holds of 30.10.2026 did not name the Swiss line (growth 314.88 % instead of 5.51 %),
// RemeGen showed -100 % because the vendor fills Q3 2026 with 0 (the printed quarter and its year-ago quarter are entered), and Anthropic held two ranks after the vendor renamed the Nasdaq line.
// Stored packets of 19.12.2026. --prove-red runs them under tickers without a row and must exit 1. No wall clock.
const test = require('node:test'), assert = require('node:assert/strict');
const packets = require('./fixtures/hand-table-notierungen-20261222.json').snapshots;
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { g31Shadow } = require('../lib/g31-recency.js');
const { newerPeriodFacts } = require('../lib/stale-period.js');
const { issuerDedupDecision } = require('../src/scoring/score.js');
const { loadDupIssuerShadowTable, secondaryIndex, applyDupIssuerShadow } = require('../lib/dup-issuer-shadow-table.js');
const table = require('../configs/financial-known-cases.json');
const red = process.argv.includes('--prove-red');
const raw = t => { const s = structuredClone(packets[t]); if (red) s.meta.ticker = 'NOROW'; return s; };
const prepared = t => { const r = prepareSnapshot(raw(t)); return r.snapshot || r; };
const growth = s => { const g = g31Shadow(s).v1; return [g.basis, g.periodEnd, Math.round(g.pct * 100) / 100]; };

test('IOS.SW: every hold of IOS.DE names the Swiss line too', () => {
  const rows = table.cases.filter(c => c.ticker === 'IOS.DE');
  assert.equal(rows.length, 7);
  for (const c of rows) assert.deepEqual(c.listingAliases, ['IOS.VI', 'IOS.SW'], c.caseId);
});
test('IOS.SW: the false 314.88 % gives way to the fiscal year, the same figure as Frankfurt', () => {
  assert.deepEqual(growth(packets['IOS.SW']), ['quarter', '2026-09-30', 314.88]);
  assert.deepEqual(growth(prepared('IOS.SW')), ['year', '2025-12-31', 5.51]);
  assert.deepEqual(growth(prepared('IOS.SW')), growth(prepared('IOS.DE')));
});
test('IONOS: with equal periods the home listing wins the issuer dedup', () => {
  const leg = t => ({ ticker: t, snapshot: prepared(t) });
  const d = issuerDedupDecision(leg('IOS.DE'), leg('IOS.SW'));
  assert.deepEqual([d.key, d.d < 0], ['heimat', true]);
});
for (const t of ['REGMF', '688331.SS']) test(t + ': Q3 2026 and its year-ago quarter carry the printed revenue, growth equals the 46.41 % the issuer prints', () => {
  assert.deepEqual(growth(packets[t]), ['quarter', '2026-09-30', -100]);
  const s = prepared(t), f = s.meta.fxRateApplied;
  assert.deepEqual([0, 3].map(i => [s.timeseries.revenueQEnds[i], s.timeseries.revenueQ[i].value]), [['2026-09-30', 910487645.29 * f], ['2025-09-30', 621879591.47 * f]]);
  assert.deepEqual(growth(s), ['quarter', '2026-09-30', 46.41]);
  // The table has authority over the series: the two quarters it has not checked stay empty with a reason, the vendor zero of March among them.
  assert.deepEqual([1, 2].map(i => [s.timeseries.revenueQ[i].value, s.timeseries.revenueQ[i].financialMissing.reasonCode]), Array(2).fill([null, 'period-not-verified']));
});
test('RemeGen: one row per quarter for all three lines, a changed vendor figure stays empty until it is read again', () => {
  const rows = table.cases.filter(x => x.revision === '2026-12-22-notierungen');
  assert.deepEqual(rows.map(c => [c.ticker, ...c.listingAliases, c.period]), ['2026-09-30', '2025-09-30'].map(p => ['688331.SS', '9995.HK', 'REGMF', p]));
  assert.match(rows[0].sources[0].quote, /910,487,645\.29 46\.41/); assert.match(rows[1].sources[0].quote, /621,879,591\.47/);
  const s = raw('REGMF'), first = s.timeseries.revenueQ[0], next = 910487650 * s.meta.fxRateApplied;
  s.timeseries.revenueQ[0] = first && typeof first === 'object' ? { ...first, value: next } : next;
  const r = prepareSnapshot(s), cell = (r.snapshot || r).timeseries.revenueQ[0];
  assert.deepEqual([cell.value, cell.financialMissing?.reasonCode], [null, 'vendor-value-changed']);
});
test('RemeGen: the next vendor quarter (31.12.2026) is not shown unchecked', () => {
  const s = raw('688331.SS'), t = s.timeseries;
  t.revenueQ = [{ value: 60e6 }, ...t.revenueQ].slice(0, t.revenueQ.length); t.revenueQEnds = ['2026-12-31', ...t.revenueQEnds].slice(0, t.revenueQEnds.length);
  const r = prepareSnapshot(s), cell = (r.snapshot || r).timeseries.revenueQ[0];
  assert.deepEqual([cell.value, cell.financialMissing?.reasonCode], [null, 'period-after-coverage']);
});
test('the reader is told that our check holds the figure back, not that the vendor has none', () => {
  const code = t => newerPeriodFacts(prepared(t), '2026-12-22').codes.revGrowth;
  assert.deepEqual(['IOS.DE', 'IOS.SW'].map(code), ['vorjahr-zurueckgehalten', 'vorjahr-zurueckgehalten']);
});
test('Anthropic: the other three lines point to the Nasdaq listing', () => {
  const index = secondaryIndex(loadDupIssuerShadowTable());
  for (const t of ['ANT.VI', 'ANT.SW', '1ANT.DE']) assert.equal(applyDupIssuerShadow({ ticker: red ? 'NOROW' : t }, index).dupIssuer?.of, 'ANT');
  assert.ok(!index.has('ANT'));
});
