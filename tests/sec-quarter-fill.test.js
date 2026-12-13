'use strict';
const assert = require('node:assert/strict');
const { extractSecQuarters, fillSecQuarters } = require('../merge-sec-xbrl.js');
const { compactSecQuarters } = require('../lib/sec-quarter-store.js');
const { latestQuarterFiled } = require('../pull-sec-xbrl.js');
const fact = (start, end, val, form = '10-Q', filed = '2026-11-01', accn = '0000000000-26-000001', fy = 2026, fp = 'Q3') =>
  ({ start, end, val, form, filed, accn, fy, fp });
const cf = { cik: 123, facts: { 'us-gaap': {
  Revenues: { units: { USD: [
    fact('2026-07-01', '2026-09-30', 100),
    fact('2026-01-01', '2026-09-30', 290),
    fact('2026-07-01', '2026-09-30', 105, '10-Q/A', '2026-11-05', '0000000000-26-000002'),
    fact('2025-07-01', '2025-09-30', 80, '10-Q', '2025-11-01', '0000000000-25-000001', 2025),
    fact('2026-04-01', '2026-06-30', 90, '10-Q', '2026-08-01', '0000000000-26-000004', 2026, 'Q2'),
    fact('2026-01-01', '2026-12-31', 400, '10-K', '2027-02-01', '0000000000-27-000001', 2026, 'FY'),
  ] } },
  GrossProfit: { units: { USD: [fact('2026-07-01', '2026-09-30', 50),
    fact('2025-07-01', '2025-09-30', 40, '10-Q', '2025-11-01', '0000000000-25-000001', 2025)] } },
  OperatingIncomeLoss: { units: { USD: [fact('2026-07-01', '2026-09-30', 30)] } },
  NetIncomeLoss: { units: { USD: [fact('2026-07-01', '2026-09-30', 20)] } },
} } };
assert.equal(latestQuarterFiled({ facts: { 'us-gaap': { OtherFact: { units: { USD: [
  { form: '10-K', filed: '2026-03-01' }, { form: '10-Q', filed: '2026-11-05' },
] } } } } }), '2026-11-05', 'daily refresh ages from the latest US filing, even outside the revenue concepts');
const snap = (currency = 'USD') => ({ meta: { ticker: 'TEST', reportingCurrency: 'USD',
  reportingCurrencyOriginal: currency, fxRateApplied: currency === 'USD' ? 1 : 0.8,
  statementPeriods: { revenueQ: [{ end: '2026-06-30', duration: '3M' }, { end: '2025-09-30', duration: '3M' }] } },
timeseries: { revenueQ: [{ value: 90 }, null], revenueQEnds: ['2026-06-30', '2025-09-30'],
  grossProfitQ: [null, null], grossProfitQEnds: ['2026-06-30', '2025-09-30'],
  opIncQ: [null, null], opIncQEnds: ['2026-06-30', '2025-09-30'],
  netIncomeQ: [null, null] } });

cf.facts['us-gaap'].Revenues.units.USD[0].frame = 'CY2026Q3';
const q = extractSecQuarters(cf, '2026-12-12');
const compact = compactSecQuarters(cf, '2026-12-12T12:00:00Z');
assert.deepEqual(extractSecQuarters(compact, '2026-12-12'), q,
  'compact SEC facts preserve every extracted quarter and its provenance');
assert.equal(compact.facts['us-gaap'].Revenues.units.USD[0].frame, undefined,
  'SEC frame is excluded from the compact cache and is not a quarter decision input');
assert.equal(compact.lastQuarterPeriod, '2026-12-31');
assert.equal(q.revenueQ.get('2026-09-30').val, 105, 'amendment beats original, YTD never beats quarter');
assert.equal(q.revenueQ.get('2026-09-30').accn, '0000000000-26-000002');
assert.equal(q.grossProfitQ.get('2026-09-30').val, 50);
assert.equal(q.opIncQ.get('2026-09-30').val, 30);
assert.equal(q.netIncomeQ.get('2026-09-30').val, 20);
assert.equal(q.revenueQ.has('2026-12-31'), false, 'Q4 without nine-month YTD on matching start stays empty');
const q4cf = structuredClone(cf);
q4cf.facts['us-gaap'].Revenues.units.USD.push(fact('2026-01-01', '2026-09-30', 290, '10-Q', '2026-11-01', '0000000000-26-000003'));
assert.equal(extractSecQuarters(q4cf, '2027-02-02').revenueQ.get('2026-12-31').val, 110);
assert.equal(extractSecQuarters(q4cf, '2026-12-12').revenueQ.has('2026-12-31'), false, 'future filing excluded');

const filled = fillSecQuarters(snap(), cf, '2026-12-12');
assert.equal(filled.snapshot.timeseries.revenueQEnds[0], '2026-09-30');
assert.equal(filled.snapshot.timeseries.grossProfitQEnds[0], '2026-09-30');
assert.equal(filled.snapshot.timeseries.opIncQEnds[0], '2026-09-30');
assert.equal(filled.snapshot.timeseries.revenueQ[0].value, 105);
assert.equal(filled.snapshot.timeseries.grossProfitQ[0].value, 50, 'gross profit follows the newly inserted revenue period');
assert.equal(filled.snapshot.timeseries.opIncQ[0].value, 30, 'operating income follows the same exact period');
assert.equal(filled.snapshot.timeseries.netIncomeQ[0].value, 20, 'net income follows the same exact period');
assert.equal(filled.snapshot.timeseries.netIncomeQEnds[0], '2026-09-30');
assert.equal(filled.snapshot.timeseries.grossProfitQ[2].value, 40, 'gross profit keeps its exact year-ago period');
assert.equal(filled.snapshot.timeseries.revenueQ[2].value, 80, 'missing year-ago partner filled');
assert.equal(filled.snapshot.timeseries.revenueQ[0].financialCorrection.source, 'sec-xbrl');
assert.equal(filled.snapshot.timeseries.revenueQ[0].financialCorrection.accn, '0000000000-26-000002');
assert.equal(filled.snapshot.timeseries.revenueQ[0].financialCorrection.filed, '2026-11-05');
assert.equal(filled.snapshot.timeseries.opIncQ[0].financialCorrection.source, 'sec-xbrl');
assert.equal(filled.snapshot.timeseries.netIncomeQ[0].financialCorrection.accn, '0000000000-26-000001');
assert.equal(filled.snapshot.meta.statementPeriods.revenueQ[0].end, '2026-09-30');
const exportRow = require('../lib/export-provenance.js').captureSnapshot(filled.snapshot);
assert.equal(exportRow.leg.periodEnd, '2026-09-30', 'board growth labels its SEC-filled quarter');
assert.equal(exportRow.inputs[0].sourceType, 'filing', 'export labels the SEC source');
assert.equal(exportRow.inputs[0].filingAccession, '0000000000-26-000002');
assert.equal(exportRow.inputs[0].periodEnd, '2026-09-30');
assert.equal(require('../src/scoring/overview.js').overviewShadow(filled.snapshot, 'gp').period.periodEnd, '2026-09-30',
  'gross-profit growth labels its SEC-filled period');
// Review 13.12.2026: the derived fourth quarter (10-K year minus 10-Q nine months) carries both operands and
// its rule in the export; neither filing prints that number.
const q4 = extractSecQuarters(cf, '2027-03-01').revenueQ.get('2026-12-31');
assert.equal(q4.val, 110, '400 annual minus 290 nine months');
assert.deepEqual([q4.derivation.annual.value, q4.derivation.nineMonths.value], [400, 290]);
const q4Snap = snap();
const q4Ends = ['2026-09-30', '2026-06-30', '2025-12-31']; // 2025-12-31 is the year-ago partner of the derived quarter
q4Snap.timeseries.revenueQ = [{ value: 105 }, { value: 90 }, { value: 85 }];
q4Snap.timeseries.revenueQEnds = q4Ends.slice();
for (const k of ['grossProfitQ', 'opIncQ', 'netIncomeQ']) q4Snap.timeseries[k] = [null, null, null];
q4Snap.timeseries.grossProfitQEnds = q4Ends.slice(); q4Snap.timeseries.opIncQEnds = q4Ends.slice();
q4Snap.meta.statementPeriods.revenueQ = q4Ends.map(end => ({ end, duration: '3M' }));
const q4Fill = fillSecQuarters(q4Snap, cf, '2027-03-01').snapshot;
assert.equal(q4Fill.timeseries.revenueQEnds[0], '2026-12-31');
const q4Input = require('../lib/export-provenance.js').captureSnapshot(q4Fill).inputs
  .find(x => x.periodEnd === '2026-12-31');
assert.equal(q4Input.filingForm, '10-K');
assert.equal(q4Input.derivation.methodId, 'secQ4AnnualMinusNineMonths', 'a derived quarter is labelled as derived');
assert.match(q4Input.derivation.expression, /^400 \(10-K .*\) - 290 \(10-Q /);
// PR 197 reviews 13.12.: after a restatement of the year or of the nine months no fourth quarter is derived,
// whatever the order of the amendments (an empty quarter, never two reporting bases mixed).
const restated = structuredClone(cf);
restated.facts['us-gaap'].Revenues.units.USD.push(fact('2026-01-01', '2026-09-30', 240, '10-Q/A', '2027-04-01', '0000000000-27-000009'));
assert.equal(extractSecQuarters(restated, '2027-05-01').revenueQ.get('2026-12-31'), undefined,
  'nine months restated after the 10-K: no 400 - 240');
const restatedBoth = structuredClone(cf);
restatedBoth.facts['us-gaap'].Revenues.units.USD.push(
  fact('2026-01-01', '2026-12-31', 380, '10-K/A', '2027-05-01', '0000000000-27-000010', 2026, 'FY'),
  fact('2026-01-01', '2026-09-30', 275, '10-Q/A', '2027-05-04', '0000000000-27-000011'));
assert.equal(extractSecQuarters(restatedBoth, '2027-06-01').revenueQ.get('2026-12-31'), undefined,
  '10-K/A before 10-Q/A: no 380 - 290');
assert.equal(extractSecQuarters(restatedBoth, '2027-05-02').revenueQ.get('2026-12-31'), undefined,
  'between the two amendments: no 380 - 290 either');
// Codex 13.12.: the restated year withheld under RevenueFromContract... is not replaced by the old figure of
// the lower-ranked Revenues tag (400 - 290 = 110).
const twoTags = structuredClone(cf);
twoTags.facts['us-gaap'].RevenueFromContractWithCustomerExcludingAssessedTax = { units: { USD: [
  fact('2026-01-01', '2026-09-30', 290), fact('2026-01-01', '2026-12-31', 400, '10-K', '2027-02-01', '0000000000-27-000001', 2026, 'FY'),
  fact('2026-01-01', '2026-12-31', 380, '10-K/A', '2027-05-01', '0000000000-27-000010', 2026, 'FY')] } };
assert.equal(extractSecQuarters(twoTags, '2027-06-01').revenueQ.get('2026-12-31'), undefined,
  'no fall-back to the unrestated figure of another revenue concept');
// Codex review of 421dbffde1 (P1): the restated year arrives as the comparative in the next year's 10-K, under
// fy=2027; the same start/end with another value is a restatement whatever the filing year (no 400 - 290 = 110).
const crossYear = structuredClone(cf);
crossYear.facts['us-gaap'].Revenues.units.USD.push(
  fact('2026-01-01', '2026-12-31', 380, '10-K', '2028-02-01', '0000000000-28-000001', 2027, 'FY'));
assert.equal(extractSecQuarters(crossYear, '2028-03-01').revenueQ.get('2026-12-31'), undefined,
  'a year restated in a later filing year withholds the derived fourth quarter');
const crossYearSame = structuredClone(cf);
crossYearSame.facts['us-gaap'].Revenues.units.USD.push(
  fact('2026-01-01', '2026-12-31', 400, '10-K', '2028-02-01', '0000000000-28-000001', 2027, 'FY'));
assert.equal(extractSecQuarters(crossYearSame, '2028-03-01').revenueQ.get('2026-12-31').val, 110,
  'an unchanged comparative in a later filing year still derives 400 - 290');
// Codex review 13.12., BDX on the data day 11.12.: once the year is restated, a vendor quarter at that year end has an
// unknown basis; a newer SEC quarter is not filled next to it (the withheld SEC fourth quarter no longer shows the gap).
assert.deepEqual(extractSecQuarters(crossYear, '2028-03-01').restated.revenueQ, [{ end: '2026-12-31', value: null, concept: null }],
  'restated year end listed; the latest year has no nine months of its filing year, so no evidence (not the old 400 - 290)');
const basisFacts = structuredClone(crossYear);
basisFacts.facts['us-gaap'].Revenues.units.USD.push(fact('2027-01-01', '2027-03-31', 120, '10-Q', '2027-05-01', '0000000000-27-000020', 2027, 'Q1'));
const basisSnap = snap();
basisSnap.timeseries.revenueQ = [{ value: 110 }, { value: 105 }];
for (const k of ['revenueQEnds', 'grossProfitQEnds', 'opIncQEnds']) basisSnap.timeseries[k] = ['2026-12-31', '2026-09-30'];
basisSnap.meta.statementPeriods.revenueQ = [{ end: '2026-12-31', duration: '3M' }, { end: '2026-09-30', duration: '3M' }];
const basisFill = fillSecQuarters(basisSnap, basisFacts, '2028-03-01');
assert.equal(basisFill.snapshot.timeseries.revenueQEnds[0], '2026-12-31', 'no newer SEC quarter beside a vendor quarter of a restated year');
assert.ok(basisFill.gated.some(g => g.field === 'revenueQ' && g.reason === 'restated'), 'gate reason restated recorded');
// With the restated nine months of the same filing year the restated fourth quarter is evidence: a vendor quarter
// on the new basis lets the newer quarter in, one on the old basis is a conflict.
const evFacts = structuredClone(basisFacts);
evFacts.facts['us-gaap'].Revenues.units.USD.push(fact('2026-01-01', '2026-09-30', 270, '10-Q', '2027-11-01', '0000000000-27-000030', 2027, 'Q3'));
assert.deepEqual(extractSecQuarters(evFacts, '2028-03-01').restated.revenueQ, [{ end: '2026-12-31', value: 110, concept: 'Revenues' }]);
assert.equal(extractSecQuarters(evFacts, '2028-03-01').revenueQ.get('2026-12-31'), undefined, 'evidence is never filled');
assert.equal(fillSecQuarters(structuredClone(basisSnap), evFacts, '2028-03-01').snapshot.timeseries.revenueQEnds[0], '2027-03-31',
  'vendor quarter agrees with the restated evidence: newer quarter filled');
const oldBasis = structuredClone(basisSnap); oldBasis.timeseries.revenueQ[0] = { value: 150 };
const oldBasisFill = fillSecQuarters(oldBasis, evFacts, '2028-03-01');
assert.equal(oldBasisFill.snapshot.timeseries.revenueQEnds[0], '2026-12-31', 'vendor quarter on the old basis: nothing filled');
assert.ok(oldBasisFill.conflicts.some(c => c.period === '2026-12-31' && c.restated), 'restated conflict recorded');
const plainFacts = structuredClone(crossYearSame);
plainFacts.facts['us-gaap'].Revenues.units.USD.push(fact('2027-01-01', '2027-03-31', 120, '10-Q', '2027-05-01', '0000000000-27-000020', 2027, 'Q1'));
assert.equal(fillSecQuarters(structuredClone(basisSnap), plainFacts, '2028-03-01').snapshot.timeseries.revenueQEnds[0], '2027-03-31',
  'control: without a restatement the newer quarter is filled');
// Codex review of 421dbffde1 (P1): a newer SEC gross profit without a filled revenue for that quarter is not
// appended on its own; gross profit and revenue stay on one quarter axis (index 0 is the same period in both).
const gpOnly = structuredClone(cf);
gpOnly.facts['us-gaap'].Revenues.units.USD = gpOnly.facts['us-gaap'].Revenues.units.USD.filter(x => x.end !== '2026-09-30' && x.end !== '2026-12-31');
const gpFill = fillSecQuarters(snap(), gpOnly, '2026-12-12').snapshot.timeseries;
assert.equal(gpFill.revenueQEnds[0], '2026-06-30', 'no SEC revenue for Q3: the revenue axis keeps Q2 as newest');
assert.equal(gpFill.grossProfitQEnds[0], gpFill.revenueQEnds[0], 'gross profit stays on the revenue axis');
assert.equal(gpFill.grossProfitQ.length, gpFill.revenueQ.length, 'no gross-profit-only quarter appended');
const sameAgain = structuredClone(cf);
sameAgain.facts['us-gaap'].Revenues.units.USD.push(fact('2026-01-01', '2026-09-30', 290, '10-Q/A', '2027-04-01', '0000000000-27-000012'));
assert.equal(extractSecQuarters(sameAgain, '2027-05-01').revenueQ.get('2026-12-31').val, 110,
  'an amendment that repeats the same nine-month value still derives 400 - 290');
// Codex cross-review 13.12.: netIncomeQ may carry one extra older, undated cell (netIncomeExtra); the shared
// leading cells are still compared on the revenue axis and an agreeing series gets the new SEC quarter.
const extraNet = structuredClone(cf);
extraNet.facts['us-gaap'].NetIncomeLoss.units.USD.push(fact('2026-04-01', '2026-06-30', 18, '10-Q', '2026-08-01', '0000000000-26-000004', 2026, 'Q2'));
const extraSnap = snap();
extraSnap.timeseries.netIncomeQ = [{ value: 18 }, { value: 15 }, { value: 12 }];
const extraFill = fillSecQuarters(extraSnap, extraNet, '2026-12-12');
assert.equal(extraFill.snapshot.timeseries.netIncomeQ[0]?.value, 20, 'agreeing net income with an extra older cell is filled');
assert.ok(!(extraFill.gated || []).some(g => g.field === 'netIncomeQ'), 'the extra cell does not gate the series');
// Review 13.12.: a year-ago quarter inserted at the old end of the revenue axis drops the undated extra net
// income cell instead of pushing it one period too far back next to the SEC value of the same quarter.
const oldEnd = { cik: 9, facts: { 'us-gaap': {
  Revenues: { units: { USD: [fact('2026-07-01', '2026-09-30', 100), fact('2025-07-01', '2025-09-30', 80, '10-Q', '2025-11-01', '0000000000-25-000001', 2025)] } },
  NetIncomeLoss: { units: { USD: [fact('2026-07-01', '2026-09-30', 20), fact('2025-07-01', '2025-09-30', 7, '10-Q', '2025-11-01', '0000000000-25-000001', 2025)] } } } } };
const oldEndSnap = { meta: { ticker: 'T', reportingCurrency: 'USD', reportingCurrencyOriginal: 'USD', fxRateApplied: 1, statementPeriods: {} },
  timeseries: { revenueQ: [{ value: 100 }, { value: 95 }, { value: 90 }, { value: 85 }],
    revenueQEnds: ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31'],
    netIncomeQ: [{ value: 20 }, { value: 18 }, { value: 16 }, { value: 9 }, { value: 6 }] } }; // 6: undated vendor cell, SEC says 7
const oldEndTs = fillSecQuarters(oldEndSnap, oldEnd, '2026-12-12').snapshot.timeseries;
assert.equal(oldEndTs.revenueQEnds.at(-1), '2025-09-30');
assert.deepEqual(oldEndTs.netIncomeQ.map(c => c?.value ?? null), [20, 18, 16, 9, 7],
  'one value per revenue period, no undated duplicate behind the SEC year-ago quarter');
assert.equal(oldEndTs.netIncomeQ[4].financialCorrection?.source, 'sec-xbrl',
  'the inserted year-ago quarter carries the SEC value, the undated vendor cell is not taken as that quarter')
const conflict = snap();
conflict.timeseries.revenueQ.unshift({ value: 90 }); conflict.timeseries.revenueQEnds.unshift('2026-09-30');
conflict.timeseries.grossProfitQ.unshift(null); conflict.timeseries.grossProfitQEnds.unshift('2026-09-30');
conflict.timeseries.opIncQ.unshift(null); conflict.timeseries.opIncQEnds.unshift('2026-09-30');
conflict.timeseries.netIncomeQ.unshift(null);
conflict.meta.statementPeriods.revenueQ.unshift({ end: '2026-09-30', duration: '3M' });
const kept = fillSecQuarters(conflict, cf, '2026-12-12');
assert.equal(kept.snapshot.timeseries.revenueQ[0].value, 90, 'Yahoo value kept');
assert.equal(kept.conflicts.length, 1, 'over 2% conflict recorded');
assert.equal(fillSecQuarters(snap('EUR'), cf).skipped, 'currency-or-unit');
const wrongUnit = snap();
wrongUnit.timeseries.revenueQ[0].multiplier = 1000000;
assert.equal(fillSecQuarters(wrongUnit, cf).snapshot.timeseries.revenueQEnds[0], '2026-06-30',
  'an unconvertible vendor unit is not mixed with SEC full USD');
const shifted = snap();
shifted.timeseries.revenueQEnds[0] = '2026-09-29';
shifted.timeseries.grossProfitQEnds[0] = '2026-09-29';
shifted.timeseries.opIncQEnds[0] = '2026-09-29';
shifted.timeseries.revenueQ[0] = { value: 105 };
assert.equal(fillSecQuarters(shifted, cf).snapshot.timeseries.revenueQEnds.includes('2026-09-30'), false,
  'a shifted vendor quarter is not duplicated as a new SEC quarter');
const axes = require('../src/scoring/axes.js');
const noOpFacts = structuredClone(cf);
delete noOpFacts.facts['us-gaap'].OperatingIncomeLoss;
const commonPeriod = snap();
commonPeriod.timeseries.opIncQ = [{ value: 10 }, { value: 4 }];
commonPeriod.timeseries.revenueQ[1] = { value: 80 };
const oldMargin = axes.marginTrajectory(commonPeriod);
const noOpFill = fillSecQuarters(commonPeriod, noOpFacts, '2026-12-12').snapshot;
assert.equal(noOpFill.timeseries.opIncQ[0], null, 'no OperatingIncomeLoss means no guessed new value');
assert.ok(Number.isFinite(oldMargin), 'the vendor snapshot had a margin trajectory before the fill');
// The existing BH-080 rule drops the axis when the newest quarter has no operating income (renorm-on-drop);
// a newer SEC revenue quarter without SEC operating income must not make a stale margin look current.
assert.equal(axes.marginTrajectory(noOpFill), null,
  'an axis lacking SEC operating income for the newest quarter is dropped, not filled from an older period');
const wrongStartFacts = structuredClone(cf);
wrongStartFacts.facts['us-gaap'].OperatingIncomeLoss.units.USD[0].start = '2026-07-02';
assert.equal(fillSecQuarters(commonPeriod, wrongStartFacts, '2026-12-12').snapshot.timeseries.opIncQ[0], null,
  'an income fact with a different quarter start cannot pair with SEC revenue');
// Concept gate (review 12.12.2026): a vendor series that disagrees with SEC on a shared period,
// or shares no period with SEC at all, gets no SEC quarter (no mixed-concept growth pair).
const grossVsNet = snap();
grossVsNet.timeseries.revenueQ[0] = { value: 45 }; // SEC shows 90 for 2026-06-30: a different revenue line
const gated = fillSecQuarters(grossVsNet, cf, '2026-12-12');
assert.equal(gated.filled.length, 0, 'conflicting revenue line: nothing filled');
assert.equal(gated.snapshot.timeseries.revenueQEnds[0], '2026-06-30', 'stored newest quarter kept');
assert.equal(gated.snapshot.timeseries, grossVsNet.timeseries, 'series untouched when gated');
assert.equal(gated.gated[0].reason, 'conflict');
assert.equal(gated.snapshot.meta.secQuarterConflicts.length, 1, 'conflict noted for the watcher');
// Review 13.12.2026 (PR 197): an SEC operating-income quarter is not placed next to a vendor operating-income
// line that disagrees with GAAP on a shared quarter (vendor 20 vs SEC 4); an agreeing line is filled.
const incomeFacts = structuredClone(cf);
incomeFacts.facts['us-gaap'].OperatingIncomeLoss.units.USD.push(fact('2026-04-01', '2026-06-30', 4, '10-Q', '2026-08-01', '0000000000-26-000004', 2026, 'Q2'));
const otherLine = snap();
otherLine.timeseries.opIncQ = [{ value: 20 }, { value: 17 }];
const otherFill = fillSecQuarters(otherLine, incomeFacts, '2026-12-12');
assert.equal(otherFill.snapshot.timeseries.revenueQEnds[0], '2026-09-30', 'revenue still gets the newer quarter');
assert.equal(otherFill.snapshot.timeseries.opIncQ[0], null, 'disagreeing operating-income line: no SEC quarter mixed in');
assert.ok(otherFill.gated.some(g => g.field === 'opIncQ' && g.reason === 'conflict'), 'the income conflict is recorded');
const sameLine = snap();
sameLine.timeseries.opIncQ = [{ value: 4 }, { value: 3 }];
assert.equal(fillSecQuarters(sameLine, incomeFacts, '2026-12-12').snapshot.timeseries.opIncQ[0].value, 30,
  'an agreeing operating-income line gets the SEC quarter');
const noShared = snap();
noShared.timeseries.revenueQEnds = ['2026-05-31', '2025-08-31'];
noShared.timeseries.grossProfitQEnds = ['2026-05-31', '2025-08-31'];
noShared.timeseries.opIncQEnds = ['2026-05-31', '2025-08-31'];
noShared.meta.statementPeriods.revenueQ = [{ end: '2026-05-31', duration: '3M' }, { end: '2025-08-31', duration: '3M' }];
const unshared = fillSecQuarters(noShared, cf, '2026-12-12');
assert.equal(unshared.filled.length, 0, 'no shared period proves the same line: nothing filled');
assert.equal(unshared.gated[0].reason, 'no-shared-period');
// A newer quarter under a concept that never met the vendor line is not filled (tag switch).
const switched = structuredClone(cf);
const rev = switched.facts['us-gaap'].Revenues.units.USD;
switched.facts['us-gaap'].RevenueFromContractWithCustomerExcludingAssessedTax = { units: { USD: rev.filter(x => x.end === '2026-09-30') } };
switched.facts['us-gaap'].Revenues.units.USD = rev.filter(x => x.end !== '2026-09-30');
const switchedFill = fillSecQuarters(snap(), switched, '2026-12-12');
assert.equal(switchedFill.snapshot.timeseries.revenueQEnds[0], '2026-06-30', 'unproven concept: newer quarter not filled');
assert.ok(switchedFill.gated.some(g => g.reason === 'concept-not-proven'), 'gate reason recorded');
console.log('sec-quarter-fill: frame, amendment, Q4, conflict, currency, provenance and insertion green');
