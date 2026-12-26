'use strict';
// W17 (22.12.2026): timeseries.netIncomeQ carries its own period ends (netIncomeQEnds). Before, its quarters were read by
// position against revenueQEnds, so a net income reported for other quarters than revenue would sit under a wrong quarter.
// Constructed data only. Run: node tests/quarter-ends.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const { netIncomeEnds } = require('../lib/quarter-ends.js');
const { preserveReloadHistory, cacheIsThinner } = require('../lib/reload-history.js');
const { holdStatementSeries } = require('../lib/statement-currency-hand-table.js');
const axis = ['2026-06-30', '2026-03-31', '2025-12-31'];
const cells = (...v) => v.map(value => (value == null ? null : { value }));
const old = (ni, extra = {}) => ({ revenueQ: cells(9, 8, 7), revenueQEnds: axis, netIncomeQ: ni, ...extra });
const dated = ends => ends.map(end => ({ end }));

test('own ends win, also when they differ from the revenue ends', () => {
  const own = ['2026-09-30', '2026-06-30', '2025-12-31'];
  assert.deepEqual(netIncomeEnds(old(cells(3, 2, 1), { netIncomeQEnds: own })), { ends: own, basis: 'own' });
});
test('own ends of another length date nothing and never fall back to the revenue ends', () => {
  const r = netIncomeEnds(old(cells(3, 2, 1), { netIncomeQEnds: axis.slice(0, 2) }));
  assert.deepEqual(r, { ends: [null, null, null], basis: 'undated' });
});
test('old snapshot, proven: same length, or only empty cells beyond the last revenue quarter', () => {
  assert.deepEqual(netIncomeEnds(old(cells(3, 2, 1)), dated(axis)), { ends: axis, basis: 'revenue' });
  assert.deepEqual(netIncomeEnds(old(cells(3, 2, 1, null)), [...dated(axis), null]), { ends: [...axis, null], basis: 'revenue' }, 'as the pull stored it');
  assert.equal(netIncomeEnds(old(cells(3, 2, 1))).basis, 'revenue', 'no stored statement periods');
});
test('old snapshot, unproven: undated, one unknown end per cell', () => {
  const unknown = n => ({ ends: Array(n).fill(null), basis: 'undated' });
  assert.deepEqual(netIncomeEnds(old(cells(4, 3, 2, 1))), unknown(4), 'a value beyond the last revenue quarter');
  assert.deepEqual(netIncomeEnds(old(cells(3, 2))), unknown(2), 'fewer cells than revenue');
  assert.deepEqual(netIncomeEnds(old(cells(3, 2, 1)), dated(['2026-06-30', '2025-12-31', '2025-09-30'])), unknown(3), 'stored periods differ');
  assert.deepEqual(netIncomeEnds(old(cells(3, 2, 1)), dated(axis.slice(0, 2))), unknown(3), 'stored periods of another length');
  assert.deepEqual(netIncomeEnds(old(cells(3, 2, 1, null)), dated([...axis, '2025-09-30'])), unknown(4), 'a stored period no revenue quarter confirms');
  assert.deepEqual(netIncomeEnds({ netIncomeQ: cells(1), revenueQ: [], revenueQEnds: [] }), unknown(1), 'no revenue quarters');
  assert.deepEqual(netIncomeEnds(null), { ends: [], basis: 'undated' });
});

// Reload history: a net income hole is refilled only from the same quarter of the net income series.
const info = end => ({ end, duration: '3M', currency: 'USD', unit: 'currency', basis: 'yahoo-statement', fetchedAt: '2026-09-01T00:00:00Z' });
const record = (ni, niEnds) => ({ annual: {}, meta: { reportingCurrency: 'USD', fetchedAt: '2026-09-01T00:00:00Z', statementPeriods: { netIncomeQ: niEnds.map(info), revenueQ: axis.map(info) } },
  timeseries: { ...old(ni), netIncomeQEnds: niEnds } });
test('reload: net income with other quarters than revenue is matched on its own ends', () => {
  const own = ['2026-03-31', '2025-12-31', '2025-09-30'];
  const next = record(cells(30, null, 10), own), previous = record(cells(30, 20, 10), own);
  assert.deepEqual(preserveReloadHistory(next, previous).timeseries.netIncomeQ, cells(30, 20, 10));
  assert.deepEqual(next.timeseries.netIncomeQEnds, own);
  assert.equal(next.meta.reloadHistoryRetained[0].end, '2025-12-31');
});
test('cache: a lost net income quarter is found on its own ends, an unproven older cache does not date it', () => {
  const pay = (ni, niEnds) => ({ ftsQuarterly: { revenueQ: cells(9, 8, 7), revenueQEnds: axis }, ftsQuarterlyNI: ni, ...(niEnds ? { ftsQuarterlyNIEnds: niEnds } : {}) });
  const own = ['2026-03-31', '2025-12-31', '2025-09-30'];
  assert.equal(cacheIsThinner(pay([3, null, 1], own), pay([3, 2, 1], own)), true);
  // Same position, other quarter: only the value of 2025-12-31 is compared, and it is still there.
  assert.equal(cacheIsThinner(pay([null, 3, 2], axis), pay([3, 2, 1], own)), false);
});
test('currency hold: the withheld net income cell names its own quarter, or none when unproven', () => {
  const own = ['2026-03-31', '2025-12-31', '2025-09-30'], periods = ts => { const s = { meta: {}, timeseries: ts }; holdStatementSeries(s, 'all'); return s.timeseries.netIncomeQ.map(c => c.financialMissing.period); };
  assert.deepEqual(periods(old(cells(3, 2, 1), { netIncomeQEnds: own })), own);
  assert.deepEqual(periods(old(cells(3, 2, 1))), axis, 'proven');
  assert.deepEqual(periods(old(cells(4, 3, 2, 1))), [null, null, null, null], 'unproven');
});
