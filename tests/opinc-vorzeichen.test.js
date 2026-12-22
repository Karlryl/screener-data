'use strict';
// Operating income with a reversed sign (22.12.2026): the hand table replaces single cells, the pull withholds the rest.
const assert = require('node:assert/strict');
const F = require('../lib/financial-known-cases.js');
const P = require('../pull-yahoo.js');
const { preserveReloadHistory } = require('../lib/reload-history.js');

let pass = 0;
const check = (name, fn) => { fn(); pass++; console.log('  ok   ' + name); };
const clone = x => JSON.parse(JSON.stringify(x));
const cases = F.table.cases.filter(c => c.cellOnly);
const snap = (ticker, ts = {}, annual = {}) => ({ meta: { ticker, reportingCurrency: 'USD', fxRateApplied: 1, fetchedAt: '2026-12-22T03:00:00Z' }, annual, timeseries: ts });
const ENDS = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30'];
const ALH = () => snap('ALH', { opIncQ: [99775000, -105648000, 83806000, 63541000, 85492000].map(value => ({ value })), opIncQEnds: ENDS.slice() });
const row = (reported, own, gp, expenses, EBIT, date = '2026-06-30') => ({ date, totalRevenue: 500, totalOperatingIncomeAsReported: reported,
  operatingIncome: own, grossProfit: gp, operatingExpense: expenses, EBIT });

check('the delivered table validates and names single cells with a dated filing', () => {
  F.validateTable(F.table);
  assert.ok(cases.length >= 24);
});
const real = require('./fixtures/opinc-vorzeichen-20261222.json').snapshots;
check('every new cell on the real packets of 19.12.2026: filed value or empty, twice the same, all other cells untouched', () => {
  const own = F.table.cases.filter(c => c.revision === '2026-12-22-betriebsergebnis');
  assert.equal(own.length, 30);
  for (const [ticker, raw] of Object.entries(real)) {
    const once = F.applyFinancialCases(clone(raw)).snapshot, mine = own.filter(c => c.ticker === ticker), rate = raw.meta.fxRateApplied;
    assert.ok(mine.length, ticker);
    for (const [block, field] of [['timeseries', 'opIncQ'], ['annual', 'annualOpInc']]) (raw[block][field] || []).forEach((cell, i) => {
      const c = mine.find(x => x.field === field && x.period === raw[block][field + 'Ends'][i]);
      if (c) assert.equal(cell.value, c.expectedBadValue * rate, c.caseId);
      assert.equal(once[block][field][i]?.value ?? null, c ? (c.replacementValue === null ? null : c.replacementValue * rate) : cell?.value ?? null, `${ticker} ${field} ${i}`);
    });
    assert.deepEqual(F.applyFinancialCases(once).snapshot, once, ticker);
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
check('the pull marks an exact mirror only when the same statement contradicts the reported sign', () => {
  assert.equal(P._opIncSignConflict(row(-100, 100, 300, 200)), true);
  assert.equal(P._opIncSignConflict(row(-100903446, 100903447, 139271864, 38368417)), true, 'rounding of one unit');
  assert.equal(P._opIncSignConflict(row(-100, 100, null, null, 90)), true, 'EBIT decides without expenses');
  assert.equal(P._opIncSignConflict(row(-100, 100, null, null, null)), true, 'nothing decides: not shown');
  assert.equal(P._opIncSignConflict(row(-25, 25, null, 5374, -157)), false, 'Arkema: EBIT confirms the loss');
  assert.equal(P._opIncSignConflict(row(-122, 927, 1500, 573)), false, 'AGCO: a one-off loss is no mirror');
  assert.equal(P._opIncSignConflict(row(100, 100, 300, 200)), false);
  assert.equal(P._opIncSignConflict(row(null, 100, 300, 200)), false);
});
check('an unproven mirror ends empty with a reason; a cell of the hand table keeps the vendor value for the table', () => {
  for (const [ticker, value] of [['ZZZ', null], ['ALH', -105648000]]) {
    const q = P.mapFTSToQuarterly([row(-105648000, 105648000, 189896000, 84248000)]);
    const a = P.mapFTSToAnnual([row(-7, 7, 9, 2, 7, '2024-12-31')], []);
    const s = snap(ticker, { opIncQ: q.opIncQ, opIncQEnds: q.opIncQEnds }, { annualOpInc: a.annualOpInc, annualOpIncEnds: a.annualOpIncEnds || ['2024-12-31'] });
    const withheld = P._withholdOpIncSignConflicts(s, ticker);
    assert.equal(s.timeseries.opIncQ[0].value, value);
    assert.equal(s.annual.annualOpInc[0].value, null);
    assert.equal(withheld.length, value === null ? 2 : 1);
    assert.ok(!JSON.stringify(s).includes('signConflict":'), 'the mark never reaches the snapshot');
    if (value === null) {
      assert.match(s.timeseries.opIncQ[0].financialMissing.reason, /Plus und einmal mit Minus/);
      assert.equal(s.timeseries.opIncQ[0].financialMissing.originalVendorRow.value, -105648000);
    }
  }
});
check('the stored wrong value does not refill the withheld cell', () => {
  const info = [{ end: '2026-06-30', duration: '3M', currency: 'USD', unit: 'currency', basis: 'x', fetchedAt: '2026-12-01T00:00:00Z' }];
  const make = cell => { const s = snap('ZZZ', { opIncQ: [cell], opIncQEnds: ['2026-06-30'] }); s.meta.statementPeriods = { opIncQ: clone(info) }; return s; };
  const plain = preserveReloadHistory(make(null), make({ value: -5 }));
  assert.equal(plain.timeseries.opIncQ[0].value, -5, 'an unmarked hole is refilled, so the marker matters');
  const next = make({ value: -5, signConflict: true });
  P._withholdOpIncSignConflicts(next, 'ZZZ');
  assert.equal(preserveReloadHistory(next, make({ value: -5 })).timeseries.opIncQ[0].value, null);
});
console.log(`\n${pass} checks ok`);
