'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { applyFinancialCases, table, validateTable } = require('../lib/financial-known-cases.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
process.env.RUN_DATE_UTC = '2026-12-27';
const revision = '2026-12-27-umsatznull';
const cases = table.cases.filter(c => c.revision === revision);
// The FCF margin of 002939.SZ is held by its own row (tests/hand-table-fcf-marge-20261228.test.js); this file tests the annual rows alone.
const annualTable = { ...table, reviewHolds: table.reviewHolds.filter(h => h.revision !== '2026-12-28-fcfmarge') };
const old = { ...annualTable, cases: table.cases.filter(c => c.revision !== revision) };
const val = row => typeof row === 'number' ? row : row?.value;
const fairValues = [2577460000, 2179211000, 2034340000, 1920938000];
const chinaValues = [5195751651.24, 4020172277.70, 3991223756.79];
function packet(ticker, fx) {
  const fair = ticker !== '002939.SZ', currency = fair ? 'ZAR' : 'CNY';
  return { meta: { ticker, source: 'yahoo', reportingCurrency: 'USD', reportingCurrencyOriginal: currency,
    fxConverted: true, fxRateApplied: fx, fetchedAt: '2026-12-26T12:00:00Z' },
    annual: { annualRev: (fair ? [0, ...fairValues.slice(1)] : [0, 4020172280, 3991223760, 0]).map(value => ({ value: value * fx })),
      annualRevEnds: fair ? ['2026-09-30', '2025-09-30', '2024-09-30', '2023-09-30'] : ['2025-12-31', '2024-12-31', '2023-12-31', '2022-12-31'],
      annualShares: [42, 41] }, timeseries: {}, metrics: { revenueTTM: { value: 123 } } };
}
test('seven annual rows carry only the supplied source evidence and confirmed wording', () => {
  assert.equal(validateTable(table), table); assert.equal(cases.length, 7);
  assert.deepEqual(cases.map(c => c.replacementValue), [...fairValues, ...chinaValues]);
  assert.deepEqual(cases.map(c => c.sources[0].page), ['PDF p.20', 'PDF p.20', 'PDF p.19', 'PDF p.17', 'PDF p.113', 'PDF p.113', 'PDF p.14']);
  for (const c of cases) {
    assert.equal(c.field, 'annualRev'); assert.equal(c.periodType, '12M'); assert.equal(c.unit, 'currency');
    assert.equal(c.verifiedAt, '2026-12-27'); assert.equal(/bestätigt:/.test(c.reason), c.expectedBadValue === c.replacementValue);
    for (const src of c.sources) {
      assert.equal(src.value, c.replacementValue); assert.equal(src.end, c.period); assert.equal(src.currency, c.currency);
      assert.equal(src.verifiedAt, '2026-12-27');
    }
  }
  assert.equal(cases[4].sources.length, 2);
  assert.match(cases[4].sources[1].quote, /29\.24%/);
  assert.match(cases[5].reason, /rundet/); assert.match(cases[6].reason, /rundet/);
  assert.throws(() => assert.equal(old.cases.filter(c => c.revision === revision).length, 7), assert.AssertionError);
});
for (const [ticker, fx, expected, growth] of [
  ['FTA.JO', 0.057, fairValues, 18.3], ['FTB.JO', 0.061, fairValues, 18.3], ['002939.SZ', 0.14, [...chinaValues, null], 29.2],
]) test(ticker + ': exact replacements, own FX rate, growth, no gaps and old-table failure', () => {
  const s = packet(ticker, fx), before = structuredClone(s);
  const guard = config => {
    const result = applyFinancialCases(s, { table: config }).snapshot;
    assert.deepEqual(result.annual.annualRev.map(val), expected.map(v => v === null ? null : v * fx));
    assert.equal(Math.round(revGrowthLeg(result).pct * 10) / 10, growth);
    if (ticker === '002939.SZ') assert.equal(result.annual.annualRev[3].financialMissing.reasonCode, 'annual-older-than-cases');
    return result;
  };
  const corrected = guard(annualTable); assert.throws(() => guard(old), assert.AssertionError);
  assert.deepEqual(s, before); assert.deepEqual(corrected.metrics, s.metrics); assert.deepEqual(corrected.timeseries, s.timeseries);
  assert.deepEqual(corrected.annual.annualShares, s.annual.annualShares);
  assert.deepEqual(applyFinancialCases(corrected, { table: annualTable }).snapshot, corrected);
  const right = packet(ticker, fx);
  right.annual.annualRev = expected.map(v => ({ value: v === null ? null : v * fx }));
  assert.deepEqual(applyFinancialCases(right, { table: annualTable }).snapshot, right, 'a repaired vendor packet stays unchanged');
  const next = packet(ticker, fx);
  next.annual.annualRev.unshift({ value: 500 });
  next.annual.annualRevEnds.unshift(ticker === '002939.SZ' ? '2026-12-31' : '2027-09-30');
  const held = applyFinancialCases(next).snapshot;
  assert.ok(held.annual.annualRev.every(r => val(r) === null));
  assert.ok(!applyFinancialCases(next, { table: old }).snapshot.annual.annualRev.every(r => val(r) === null), 'old table does not protect the new year');
});
