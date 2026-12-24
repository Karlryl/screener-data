'use strict';
const assert = require('node:assert/strict');
const { extractSecQuarters } = require('../merge-sec-xbrl.js');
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
// Review 13.12.2026: the derived fourth quarter (10-K year minus 10-Q nine months) carries both operands and
// its rule in the export; neither filing prints that number.
const q4 = extractSecQuarters(cf, '2027-03-01').revenueQ.get('2026-12-31');
assert.equal(q4.val, 110, '400 annual minus 290 nine months');
assert.deepEqual([q4.derivation.annual.value, q4.derivation.nineMonths.value], [400, 290]);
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
// With the restated nine months of the same filing year the restated fourth quarter is evidence only.
const evFacts = structuredClone(basisFacts);
evFacts.facts['us-gaap'].Revenues.units.USD.push(fact('2026-01-01', '2026-09-30', 270, '10-Q', '2027-11-01', '0000000000-27-000030', 2027, 'Q3'));
assert.deepEqual(extractSecQuarters(evFacts, '2028-03-01').restated.revenueQ, [{ end: '2026-12-31', value: 110, concept: 'Revenues' }]);
assert.equal(extractSecQuarters(evFacts, '2028-03-01').revenueQ.get('2026-12-31'), undefined, 'evidence is never filled');
const sameAgain = structuredClone(cf);
sameAgain.facts['us-gaap'].Revenues.units.USD.push(fact('2026-01-01', '2026-09-30', 290, '10-Q/A', '2027-04-01', '0000000000-27-000012'));
assert.equal(extractSecQuarters(sameAgain, '2027-05-01').revenueQ.get('2026-12-31').val, 110,
  'an amendment that repeats the same nine-month value still derives 400 - 290');
console.log('sec-quarter-extract: frame, amendment, derived Q4, restatement and filing-day cut green');
