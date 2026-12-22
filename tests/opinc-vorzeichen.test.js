'use strict';
// Operating income with a reversed sign (22.12.2026): the hand table replaces single cells.
const assert = require('node:assert/strict');
const F = require('../lib/financial-known-cases.js');

let pass = 0;
const check = (name, fn) => { fn(); pass++; console.log('  ok   ' + name); };
const clone = x => JSON.parse(JSON.stringify(x));
const cases = F.table.cases.filter(c => c.cellOnly);
const snap = (ticker, ts = {}, annual = {}) => ({ meta: { ticker, reportingCurrency: 'USD', fxRateApplied: 1, fetchedAt: '2026-12-22T03:00:00Z' }, annual, timeseries: ts });
const ENDS = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30'];
const ALH = () => snap('ALH', { opIncQ: [99775000, -105648000, 83806000, 63541000, 85492000].map(value => ({ value })), opIncQEnds: ENDS.slice() });

check('the delivered table validates and names single cells with a dated filing', () => {
  F.validateTable(F.table);
  assert.ok(cases.length >= 24);
});
const real = require('./fixtures/opinc-vorzeichen-20261222.json').snapshots;
check('every new cell on the real packets of 19.12.2026: filed value or empty, twice the same, all other cells untouched', () => {
  const own = F.table.cases.filter(c => c.revision === '2026-12-22-betriebsergebnis');
  assert.equal(own.length, 36);
  for (const [ticker, raw] of Object.entries(real)) {
    const once = F.applyFinancialCases(clone(raw)).snapshot, mine = own.filter(c => c.ticker === ticker), rate = raw.meta.fxRateApplied;
    assert.ok(mine.length, ticker);
    for (const [block, field] of [['timeseries', 'opIncQ'], ['timeseries', 'grossProfitQ'], ['annual', 'annualOpInc'], ['annual', 'annualGP']]) (raw[block][field] || []).forEach((cell, i) => {
      const c = mine.find(x => x.field === field && x.period === raw[block][field + 'Ends'][i]);
      if (c) assert.equal(cell.value, c.expectedBadValue * rate, c.caseId);
      assert.equal(once[block][field][i]?.value ?? null, c ? (c.replacementValue === null ? null : c.replacementValue * rate) : cell?.value ?? null, `${ticker} ${field} ${i}`);
    });
    assert.deepEqual(F.applyFinancialCases(once).snapshot, once, ticker);
  }
});
check('a second listing of the same company gets the same cells', () => {
  for (const [main, others] of [['SUNB', ['SUNB.L']], ['IE', ['IE.TO']], ['AVAV', ['AVAV.SW', '1AVAV.MI']]]) for (const other of others) {
    const s = clone(real[main]); s.meta.ticker = other;
    const own = F.applyFinancialCases(clone(real[main])).snapshot, second = F.applyFinancialCases(s).snapshot;
    for (const field of ['opIncQ', 'grossProfitQ']) assert.deepEqual(second.timeseries[field].map(x => x?.value ?? null), own.timeseries[field].map(x => x?.value ?? null), other);
    for (const field of ['annualOpInc', 'annualGP']) assert.deepEqual(second.annual[field].map(x => x?.value ?? null), own.annual[field].map(x => x?.value ?? null), other);
    assert.notDeepEqual(second.timeseries.opIncQ.map(x => x?.value ?? null), real[main].timeseries.opIncQ.map(x => x?.value ?? null), other);
  }
});
check('one cell is replaced, its neighbours and a later quarter stay as delivered', () => {
  const s = ALH();
  s.timeseries.opIncQ.unshift({ value: 1000 }); s.timeseries.opIncQEnds.unshift('2026-12-31');
  const once = F.applyFinancialCases(s).snapshot;
  assert.deepEqual(once.timeseries.opIncQ.map(x => x.value), [1000, 99775000, 105648000, 83806000, 63541000, 85492000]);
  assert.deepEqual(F.applyFinancialCases(once).snapshot.timeseries.opIncQ, once.timeseries.opIncQ);
});
check('the vendor corrects itself: value kept; the vendor sends something else: cell empty', () => {
  const good = ALH(); good.timeseries.opIncQ[1].value = 105648000;
  assert.equal(F.applyFinancialCases(good).snapshot.timeseries.opIncQ[1].value, 105648000);
  const other = ALH(); other.timeseries.opIncQ[1].value = 7;
  const cell = F.applyFinancialCases(other).snapshot.timeseries.opIncQ[1];
  assert.equal(cell.value, null); assert.equal(cell.financialMissing.reasonCode, 'vendor-value-changed');
});
check('an annual cell is replaced without blanking the years beside it', () => {
  const s = snap('GDYN', {}, { annualOpInc: [-1895000, -2105000, -5580000, 21008000].map(value => ({ value })),
    annualOpIncEnds: ['2025-12-31', '2024-12-31', '2023-12-31', '2022-12-31'] });
  assert.deepEqual(F.applyFinancialCases(s).snapshot.annual.annualOpInc.map(x => x.value), [-1895000, -2105000, -5580000, -21008000]);
});
check('cellOnly is refused on another field, without a dated filing, misspelt, and beside coverage', () => {
  const i = F.table.cases.findIndex(c => c.caseId.startsWith('alh-'));
  const broken = change => { const t = clone(F.table); change(t.cases[i], t); return () => F.validateTable(t); };
  assert.doesNotThrow(broken(() => {}));
  assert.throws(broken(c => { c.field = 'revenueQ'; }), /cellOnly/);
  assert.throws(broken(c => { c.sources.forEach(s => delete s.filed); }), /cellOnly/);
  assert.throws(broken(c => { c.cellOnly = 'yes'; }), /cellOnly/);
  assert.throws(broken(c => { delete c.cellOnly; }), /Missing financial coverage/);
  assert.throws(broken((c, t) => t.coverage.push({ ticker: 'ALH', field: 'opIncQ', coversThrough: '2026-06-30' })), /cellOnly/);
});
console.log(`\n${pass} checks ok`);
