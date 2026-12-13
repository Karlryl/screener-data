'use strict';
const assert = require('node:assert/strict');
const { _mergeQuarterBundle, _mergedQuarterPeriods } = require('../pull-yahoo.js');
const fs = require('fs');
const path = require('path');
const row = value => ({ value });
const qs = { revenueQ: [row(170), row(160), row(150), row(140)],
  revenueQEnds: ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31'],
  grossProfitQ: [row(80), row(75), row(70), row(65)],
  grossProfitQEnds: ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31'],
  opIncQ: [row(50), row(45), row(40), row(35)],
  opIncQEnds: ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31'],
  netIncomeQ: [row(30), row(25), row(20), row(15)] };
const fts = { revenueQ: [row(160), row(150), row(140), row(120)],
  revenueQEnds: ['2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30'],
  grossProfitQ: [row(75), row(70), row(65), row(55)],
  grossProfitQEnds: ['2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30'],
  opIncQ: [row(45), row(40), row(35), row(22)],
  opIncQEnds: ['2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30'],
  netIncomeQ: [row(25), row(20), row(15), row(12)] };
const out = _mergeQuarterBundle(qs, fts);
assert.equal(out._source, 'quoteSummary');
assert.deepEqual(out.revenueQEnds, [...qs.revenueQEnds, '2025-09-30']);
assert.deepEqual(out.revenueQ.map(x => x.value), [170, 160, 150, 140, 120]);
assert.deepEqual(out.grossProfitQEnds, out.revenueQEnds);
assert.equal(out.grossProfitQ[4].value, 55);
const nullGap = structuredClone(qs);
nullGap.grossProfitQ[1] = null;
const sparseFts = structuredClone(fts);
sparseFts.netIncomeQ[0] = null;
assert.equal(_mergeQuarterBundle(nullGap, sparseFts).grossProfitQ[1].value, 75,
  'a null shared gross-profit quarter is filled from the agreeing Yahoo source');
const conflict = structuredClone(fts);
conflict.revenueQ[0] = row(90);
assert.deepEqual(_mergeQuarterBundle(qs, conflict).revenueQEnds, qs.revenueQEnds,
  'a >2% shared-period conflict forbids the supplement');
const disjoint = structuredClone(fts);
disjoint.revenueQEnds = ['2025-08-31', '2025-05-31', '2025-02-28', '2024-11-30'];
for (const k of ['grossProfitQEnds', 'opIncQEnds']) disjoint[k] = disjoint.revenueQEnds.slice();
assert.deepEqual(_mergeQuarterBundle(qs, disjoint).revenueQEnds, qs.revenueQEnds,
  'without one agreeing shared quarter no supplement is taken');
// Codex review of 421dbffde1 (P2): the same fiscal quarter with a shifted end (FTS 2026-09-29 beside quoteSummary
// 2026-09-30) is not inserted as an extra quarter; only a quarter more than 15 days from every stored end is new.
const shifted = structuredClone(fts);
shifted.revenueQ.unshift(row(170)); shifted.revenueQEnds.unshift('2026-09-29');
for (const [k, v] of [['grossProfitQ', 80], ['opIncQ', 50], ['netIncomeQ', 30]]) shifted[k].unshift(row(v));
for (const k of ['grossProfitQEnds', 'opIncQEnds']) shifted[k] = shifted.revenueQEnds.slice();
const shiftedOut = _mergeQuarterBundle(qs, shifted);
assert.equal(shiftedOut.revenueQEnds.length, 5, 'no duplicate of the shifted quarter');
assert(shiftedOut.revenueQEnds.every((e, i) => i === 0 || (Date.parse(shiftedOut.revenueQEnds[i - 1]) - Date.parse(e)) / 86400000 > 15),
  'no two stored quarters within 15 days');
assert.deepEqual(shiftedOut.revenueQ.map(x => x.value), [170, 160, 150, 140, 120]);
// Review 13.12.2026: a sibling series is taken only with its own agreeing shared quarter; a 0 placeholder never.
const otherProfit = structuredClone(fts);
otherProfit.opIncQ = [row(20), row(18), row(15), row(9)]; // a different operating-income line than qs
otherProfit.grossProfitQ[3] = row(0); // quoteSummary-style placeholder for the restored quarter
const sib = _mergeQuarterBundle(qs, otherProfit);
assert.equal(sib.revenueQ[4].value, 120, 'revenue of the restored quarter still comes back');
assert.equal(sib.opIncQ[4], null, 'a disagreeing operating-income series is not mixed in');
assert.equal(sib.grossProfitQ[4], null, 'a 0 gross-profit placeholder stays a gap');
assert.equal(sib.netIncomeQ[4].value, 12, 'an agreeing net-income series is still taken');
console.log('pull-quarter-gap: dated loser quarter restored, conflicting source rejected');

// Codex review of 86271d17c8 (P1): a quarter supplemented from the other Yahoo source keeps that source's period
// metadata, so a 6M half year beside 3M quarters is no quarter pair (120 against 200 read as -40 %).
const halfYear = structuredClone(fts);
const supplemented = _mergeQuarterBundle(qs, halfYear);
const periods = _mergedQuarterPeriods(qs.revenueQEnds.map(end => ({ end, duration: '3M' })),
  halfYear.revenueQEnds.map(end => ({ end, duration: end === '2025-09-30' ? '6M' : '3M' })));
const byEnd = new Map(periods.map(p => [p.end, p.duration]));
assert.equal(byEnd.get('2025-09-30'), '6M', 'the supplemented end keeps the 6M duration of its source');
assert.equal(byEnd.get('2026-06-30'), '3M', 'a shared end keeps the winner period');
assert.ok(supplemented.revenueQEnds.every(e => byEnd.has(e)), 'every merged end has a period');
assert.equal(periods.filter(p => p.end === '2026-06-30').length, 1, 'no duplicate period for a shared end');
const src = fs.readFileSync(path.join(__dirname, '..', 'pull-yahoo.js'), 'utf8');
assert.ok(src.includes("? _mergedQuarterPeriods(ftsPeriods.quarter, qsPeriods.quarter) : _mergedQuarterPeriods(qsPeriods.quarter, ftsPeriods.quarter));"),
  'the quarter periods of the merged bundle come from both sources');
