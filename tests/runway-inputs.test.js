'use strict';
// The judgement of the raw answer (lib/runway-inputs.js) against an independent oracle in whole numbers, and the reading
// side. Amounts are made up; dates are fixed, nothing here depends on today.
const test = require('node:test'), assert = require('node:assert/strict');
const { runwayInputs } = require('../lib/runway-inputs.js');
const { cashRunway, RUNWAY_BASIS } = require('../src/scoring/snapshot.js');
const { evaluateLamps } = require('../src/scoring/lamps.js');
const { overviewMetric } = require('../src/scoring/overview.js');
const D = '2025-12-31', OLD = '2024-12-31';
const read = { value: (row, ...keys) => { for (const k of keys) if (row?.[k] != null) return row[k]; return null; }, day: v => (typeof v === 'string' ? v.slice(0, 10) : null) };
const judge = o => runwayInputs({ income: [{ date: D }], currency: 'EUR', asOf: '2026-12-29T02:00:00Z', ...o }, read);
const view = (inputs, more = {}) => {
  const s = { meta: { runwayInputs: inputs, ...more.meta }, annual: { annualFCF: [{ value: -1 }], annualBalance: [{ totalCash: 1 }], ...more.annual } };
  const m = overviewMetric(s, { specialTrack: 'biotech' }), l = evaluateLamps(s);
  return [m.value, m.runwayBasis, l.flags.shortRunway, l.unjudged.length];
};
const OPEN = [null, 'unproven', null, 1];

test('amounts: a figure exactly where every part is usable and nothing contradicts, from the newest report', () => {
  const V = [undefined, null, NaN, '800', -1, 0, 199, 200, 201, 799, 800, 801], F = [undefined, -400, -399, -401, 0, 5, '5'];
  const num = x => typeof x === 'number' && x === x, given = x => x !== undefined && x !== null;
  let n = 0, figures = 0;
  for (const cash of V) for (const line of V) for (const assets of V) for (const rec of [undefined, 0, 1, 200, -1, 'x']) for (const fcf of F) {
    const inputs = judge({ cashFlow: [{ date: OLD, freeCashFlow: -7 }, { date: D, freeCashFlow: fcf }],
      balance: [{ date: OLD, cashAndCashEquivalents: 1, cashCashEquivalentsAndShortTermInvestments: 1 }, { date: D, cashAndCashEquivalents: cash, cashCashEquivalentsAndShortTermInvestments: line, currentAssets: assets, accountsReceivable: rec }] });
    // Oracle: whole-number comparisons only.
    const parts = [cash, line, assets, rec].filter(given);
    let want;
    if (!num(fcf)) want = null;
    else if (fcf >= 0) want = [9999, null];
    else if (!given(line) || parts.some(x => !num(x) || x < 0) || (given(cash) && line < cash) || (given(assets) && line + (given(rec) ? rec : 0) > assets)) want = null;
    else want = [4 * line, -fcf];
    const s = { meta: { runwayInputs: inputs }, annual: { annualFCF: [{ value: num(fcf) ? fcf : -1 }] } };
    const got = cashRunway(s), lit = evaluateLamps(s).flags.shortRunway;
    if (want === null) assert.deepEqual([got, lit], [{ quarters: null, basis: 'unproven', short: null }, null]);
    else if (want[1] === null) assert.deepEqual([got, lit], [null, false]); // the packet's own rows decide, as without the field
    else { figures++; assert.ok(Math.abs(got.quarters * want[1] - want[0]) < 1e-9); assert.equal(lit, want[0] < 8 * want[1]); assert.equal(got.basis, RUNWAY_BASIS); }
    n++;
  }
  const total = totalAssets => judge({ cashFlow: [{ date: D, freeCashFlow: -400 }], balance: [{ date: D, cashCashEquivalentsAndShortTermInvestments: 900, totalAssets }] });
  assert.deepEqual([total(899), total(900).liquidFunds], [{ reason: 'contradiction' }, 900]);
  assert.equal(n, 72576); assert.ok(figures > 500, String(figures));
});

test('free cash flow: the vendor\'s line, else operating cash flow plus capex; half a pair proves nothing', () => {
  const balance = [{ date: D, cashCashEquivalentsAndShortTermInvestments: 100 }], at = row => judge({ cashFlow: [{ date: D, ...row }], balance });
  assert.equal(at({ operatingCashFlow: -30, capitalExpenditure: -10 }).freeCashFlow, -40);
  assert.equal(at({ freeCashFlow: -50, operatingCashFlow: -30, capitalExpenditure: -10 }).freeCashFlow, -50);
  for (const row of [{}, { operatingCashFlow: -30 }, { capitalExpenditure: -10 }, { operatingCashFlow: '-30', capitalExpenditure: -10 }, { freeCashFlow: 'x', operatingCashFlow: -30, capitalExpenditure: -10 }]) assert.deepEqual(at(row), { reason: 'no-usable-cash-flow' });
});

test('dates: one report, dated rows, nothing newer known, not older than a year and a half', () => {
  const f = (date, v = -40) => ({ date, freeCashFlow: v }), b = date => ({ date, cashCashEquivalentsAndShortTermInvestments: 100 });
  const ok = { end: D, currency: 'EUR', liquidFunds: 100, freeCashFlow: -40 };
  const cases = [
    [{}, ok], [{ cashFlow: [f(D), f(OLD)], balance: [b(D), b(OLD)] }, ok],                       // the order of the rows does not matter
    [{ balance: [b('2025-12-30')] }, 'different-reports'], [{ balance: [b(D), b('2026-06-30')] }, 'different-reports'], [{ balance: [b(OLD)] }, 'different-reports'],
    [{ balance: [b(D), b(null)] }, 'unusable-date'], [{ balance: [b(D), b(D)] }, 'unusable-date'], [{ balance: [b(D), b('2027-12-31')] }, 'unusable-date'],
    [{ cashFlow: [f(D), f('2025-99-99')] }, 'unusable-date'], [{ cashFlow: [f(D), null] }, 'unusable-date'], [{ income: [{ date: D }, {}] }, 'unusable-date'],
    [{ cashFlow: [] }, 'no-cash-flow'], [{ cashFlow: undefined }, 'no-cash-flow'], [{ balance: [] }, 'no-balance'], [{ income: [] }, 'no-income-statement'], [{ currency: null }, 'no-currency'],
    [{ income: [{ date: '2026-06-30' }] }, 'newer-report-exists'], [{ otherEnds: [null, '2026-06-30'] }, 'newer-report-exists'], [{ otherEnds: ['2026-01-31'] }, ok], [{ otherEnds: ['2026-02-01'] }, 'newer-report-exists'],
    ...['annualRevEnds', 'annualNetIncomeEnds', 'annualFCFEnds', 'annualBalanceEnds'].map(k => [{ previous: { annual: { [k]: ['2026-06-30', null] } } }, 'newer-report-exists']),
    [{ previous: { annual: { annualRevEnds: ['2028-12-31', D] } } }, ok], [{ previous: {} }, ok],  // an end in the future is no report
    [{ asOf: '2027-07-04T00:00:00Z' }, ok], [{ asOf: '2027-07-05T00:00:00Z' }, 'report-too-old'],
  ];
  for (const [o, want] of cases) assert.deepEqual(judge({ cashFlow: [f(D)], balance: [b(D)], ...o }), typeof want === 'string' ? { reason: want } : want, JSON.stringify(o));
  // Without an outflow one readable, dated amount is enough: nothing else that is unusable or newer takes the information away.
  const none = { end: D, currency: 'EUR', freeCashFlow: 3 };
  for (const o of [{ balance: [] }, { balance: [b(null)] }, { balance: [b(OLD)] }, { income: [] }, { income: [{}] }, { income: [{ date: '2026-06-30' }] }, { otherEnds: ['2026-06-30'] }, { asOf: '2028-07-05T00:00:00Z' },
    { previous: { annual: { annualRevEnds: ['2026-06-30'] } } }]) assert.deepEqual(judge({ cashFlow: [f(OLD), f(D, 3)], balance: [b(D)], ...o }), none, JSON.stringify(o));
  assert.deepEqual(judge({ cashFlow: [f(D, 0)], currency: null }), { end: D, freeCashFlow: 0 });
  assert.deepEqual(judge({ cashFlow: [f(D, 3), f(null)] }), { reason: 'unusable-date' });
  assert.deepEqual(judge({ cashFlow: [f(OLD, 3), f(D, 'x')], balance: [] }), { reason: 'no-usable-cash-flow' });
});

test('reading: refused, broken or contradicting fields judge nothing; a packet without the field is the interim state', () => {
  const good = { end: D, currency: 'EUR', liquidFunds: 100, freeCashFlow: -40 };
  assert.deepEqual(view(good), [10, RUNWAY_BASIS, false, 0]);
  assert.deepEqual(view({ ...good, liquidFunds: 79 }), [7.9, RUNWAY_BASIS, true, 0]);
  assert.deepEqual(view({ ...good, liquidFunds: 80 }), [8, RUNWAY_BASIS, false, 0]);
  for (const bad of [null, {}, 'x', [], { reason: 'contradiction' }, { ...good, reason: 'x' }, { ...good, end: null }, { ...good, currency: '' }, { ...good, liquidFunds: null }, { ...good, liquidFunds: '100' }, { ...good, liquidFunds: -1 }, { ...good, freeCashFlow: null }, { ...good, liquidFunds: 1e9 }]) assert.deepEqual(view(bad), OPEN, JSON.stringify(bad));
  for (const more of [{ meta: { _reportingCcyHandTableConflict: { reason: 'x' } } }, { meta: { financialStatementScale: { factor: 10 } } }, { annual: { annualFCF: [{ value: -1, financialCorrection: {} }] } }, { annual: { annualBalance: [{ totalCash: 1 }, { totalCash: null, financialMissing: {} }] } }]) assert.deepEqual(view(good, more), OPEN, JSON.stringify(more));
  const inflow = { annual: { annualFCF: [{ value: 5 }] } };
  // No outflow: exactly the packet without the field, whatever the balance, a hold or a correction looks like.
  for (const field of [{ end: D, currency: 'EUR', freeCashFlow: 5 }, { end: D, freeCashFlow: 0 }]) for (const more of [inflow, { annual: { annualFCF: [{ value: 5 }], annualBalance: [] } }, { annual: { annualFCF: [] } }, {},
    { annual: { annualFCF: [{ value: 5 }], annualBalance: [{ totalCash: 1, financialMissing: {} }] }, meta: { _reportingCcyHandTableConflict: { reason: 'x' }, financialStatementScale: { factor: 10 } } }]) assert.deepEqual(view(field, more), view(undefined, more), JSON.stringify([field, more]));
  assert.deepEqual(view({ end: D, freeCashFlow: 5 }, inflow), [9999, null, false, 0]);
  assert.deepEqual(view(good, inflow), OPEN, 'the shown cash flow says the opposite');
  assert.deepEqual(view({ reason: 'unusable-date' }, inflow), OPEN, 'an older inflow does not stand in for an unusable newer year');
  assert.deepEqual(view({ reason: 'no-cash-flow' }, { annual: { annualFCF: [] } }), [null, null, null, 0]);
  assert.deepEqual(view({ reason: 'no-cash-flow' }), OPEN, 'a refilled older outflow is not judged');
  assert.deepEqual(view({ reason: 'no-cash-flow' }, inflow), [9999, null, false, 0], 'a failed request does not take a known inflow away');
  assert.deepEqual(view(undefined), OPEN);
  assert.deepEqual(view(undefined, inflow), [9999, null, false, 0]);
});
