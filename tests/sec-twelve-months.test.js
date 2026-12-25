'use strict';
// tests/sec-twelve-months.test.js: revenue and profit of the last twelve months from four official quarters (W17 step 2i). Invented firm; every number is one somebody can add up by hand.
const test = require('node:test'), assert = require('node:assert/strict');
const { twelveMonths, twelveMonthsOf, twelveMonthsError, soldBusiness } = require('../lib/sec-twelve-months.js'), { rowOf, withMargins } = require('../lib/sec-official-view.js'), { firmErrors } = require('../lib/sec-quarter-series.js');

const SPANS = [['2026-07-01', '2026-09-30'], ['2026-04-01', '2026-06-30'], ['2026-01-01', '2026-03-31'], ['2025-10-01', '2025-12-31'], ['2025-07-01', '2025-09-30'], ['2025-04-01', '2025-06-30'], ['2025-01-01', '2025-03-31'], ['2024-10-01', '2024-12-31']];
const SALES = [1100, 1090, 1080, 1070, 1000, 990, 980, 970], FILED = ['2026-10-30', '2026-07-30', '2026-04-30', '2026-02-20', '2025-10-30', '2025-07-30', '2025-04-30', '2025-02-20'], accn = (i) => '0000000001-26-00000' + i;
const DIV = { revenue: 1, grossProfit: 2, operatingIncome: 5, netIncome: 10 }, NAME = { revenue: 'Net sales', grossProfit: 'Gross profit', operatingIncome: 'Operating income', netIncome: 'Net income' };
const sum = (a, b) => SALES.slice(a, b).reduce((x, y) => x + y, 0);
/** Eight quarters; the fourth of each year is the year less nine months. */
function firm() {
  return { cik: '0000000001', currency: 'USD', newestFiled: FILED[0], quarters: SPANS.map(([start, end], i) => ({ start, end, ...Object.fromEntries(Object.keys(DIV).map((n) => [n,
    { value: SALES[i] / DIV[n], unit: 'USD', label: NAME[n], derivation: i % 4 === 3 ? 'FY-minus-9M' : 'reported-3M', form: i % 4 === 3 ? '10-K' : '10-Q', filed: FILED[i], accn: accn(i) }])) })) };
}
/** The printed statements: September 2026 (three and nine months, both years), the year 2025, September 2025. */
function prints(edit = () => {}) {
  const page = (cols) => [{ kind: 'income', tol: 0.5, rows: Object.keys(DIV).map((n) => ({ concept: 'us-gaap:' + n, label: NAME[n], values: Object.fromEntries(Object.entries(cols).map(([k, v]) => [k, v / DIV[n]])) })) }];
  const p = { [accn(0)]: page({ '202609|3': 1100, '202509|3': 1000, '202609|9': sum(0, 3), '202509|9': sum(4, 7) }), [accn(3)]: page({ '202512|12': sum(3, 7), '202412|12': 3700 }), [accn(4)]: page({ '202509|3': 1000, '202409|3': 900, '202509|9': sum(4, 7), '202409|9': 2730 }) };
  edit(p);
  return p;
}
const set = (p, i, name, key, value) => { p[accn(i)][0].rows.find((r) => r.label === NAME[name]).values[key] = value; };
const revenue = (f, p) => { const r = twelveMonthsOf(f.quarters, 'revenue', p); return r.value ?? r.reason; };
const changed = (edit, at) => { const f = firm(); edit(f.quarters); return revenue(f, prints(at)); };

test('four quarters that the newest report confirms are added up; margins come from the same twelve months', () => {
  const t = twelveMonths(firm(), prints());
  assert.deepEqual([t.start, t.end], ['2025-10-01', '2026-09-30']);
  assert.deepEqual(t.revenue, { value: 4340, unit: 'USD', derivation: 'four-quarters', uncertainty: 0 });
  assert.deepEqual([t.grossProfit.value, t.operatingIncome.value, t.netIncome.value], [2170, 868, 434]);
  assert.deepEqual(withMargins(t).margins, { gross: { value: 50, unit: 'percent' }, operating: { value: 20, unit: 'percent' }, net: { value: 10, unit: 'percent' } });
  assert.equal(twelveMonthsError(t, firm().quarters, 'USD'), null);
});

test('at the end of a fiscal year the printed year counts, not the sum of the quarters', () => {
  const f = firm(), p = prints(); f.quarters.splice(0, 3);
  assert.deepEqual(twelveMonthsOf(f.quarters, 'revenue', p), { value: 4040, unit: 'USD', derivation: 'printed-year', uncertainty: 0 });
  set(p, 3, 'revenue', '202512|12', 4041);
  assert.equal(revenue(f, p), 4041, 'one unit is rounding');
  set(p, 3, 'revenue', '202512|12', 4043);
  assert.equal(revenue(f, p), 'quarters-do-not-add-up-to-the-year');
  f.quarters.slice(0, 4).forEach((q) => { q.revenue.uncertainty = 1; });
  assert.equal(revenue(f, p), 4043, 'within the rounding of the four quarters');
  set(p, 3, 'revenue', '202512|12', null);
  assert.equal(revenue(f, p), 'no-annual-report-among-the-four');
});

test('a business that left: the newest report prints the old months anew, so old and new quarters are never added up (the reason for this rule)', () => {
  assert.equal(changed(() => {}, (p) => set(p, 0, 'revenue', '202509|9', 2700)), 'year-before-restated', '2,970 at the time, 2,700 without the business');
  assert.equal(changed(() => {}, (p) => set(p, 0, 'revenue', '202609|9', 3200)), 'quarters-of-this-year-restated');
  const near = twelveMonthsOf(firm().quarters, 'revenue', prints((p) => { set(p, 0, 'revenue', '202509|9', 2972); set(p, 0, 'revenue', '202609|9', 3272); }));
  assert.deepEqual([near.value, near.uncertainty], [4340, 4], 'rounded anew: a tenth of a percent at most, and it is named');
  assert.equal(changed(() => {}, (p) => set(p, 0, 'revenue', '202509|9', 2975)), 'year-before-restated');
  assert.equal(changed(() => {}, (p) => set(p, 0, 'revenue', '202609|9', 3275)), 'quarters-of-this-year-restated');
});

test('the year before is compared with the report of that time where the kept quarters do not reach back or are empty', () => {
  const short = (q) => q.splice(5);
  assert.equal(changed(short), 4340);
  assert.equal(changed((q) => { q[5].revenue = { value: null, reason: 'x' }; }), 4340);
  assert.equal(changed(short, (p) => set(p, 4, 'revenue', '202509|9', 2700)), 'year-before-restated');
  assert.equal(changed(short, (p) => { delete p[accn(4)]; }), 'year-before-not-comparable');
  assert.equal(changed(short, (p) => { p[accn(4)][0].rows[0].concept = 'us-gaap:OtherRevenue'; }), 'year-before-not-comparable', 'another line is no witness');
  assert.equal(changed(short, (p) => { p[accn(5)] = [{ rows: [{ concept: 'us-gaap:revenue', label: 'Net sales', values: { '202509|9': 2800 } }] }]; }), 'year-before-not-comparable', 'two reports, two amounts');
  assert.equal(changed(short, (p) => { delete p[accn(4)]; p[accn(5)] = [{ rows: [{ concept: 'us-gaap:revenue', label: 'Net sales', values: { '202509|9': 2970, '202609|9': 3270 } }] }]; }), 'year-before-not-comparable', 'a correction of the newest report is no witness of the time');
});

test('nothing is added up where a quarter, a column or a proof is missing', () => {
  assert.equal(changed((q) => q.splice(3)), 'fewer-than-four-quarters');
  assert.equal(changed((q) => { q[2].revenue = { value: null, reason: 'x' }; }), 'a-quarter-is-empty');
  assert.equal(changed((q) => q.splice(2, 1)), 'quarters-do-not-adjoin');
  assert.equal(changed((q) => { q[3].start = '2025-09-01'; q[3].end = '2025-12-20'; }), 'quarters-do-not-adjoin', 'too long and a hole');
  assert.equal(changed((q) => { q[1].start = '2026-04-20'; }), 'quarters-do-not-adjoin', 'a hole between two quarters');
  assert.deepEqual(['2025-10-20', '2025-09-10'].map((d) => changed((q) => { q[3].start = d; })), Array(2).fill('quarters-do-not-adjoin'), 'three weeks short of a year, three weeks more');
  assert.equal(changed((q) => { q[1].revenue.unit = 'CAD'; }), 'several-currencies');
  assert.equal(changed((q) => { q[3].revenue.form = '10-Q'; }), 'no-annual-report-among-the-four');
  assert.equal(changed((q) => { q[0].revenue.derivation = 'YTD-minus-YTD'; }), 'year-to-date-not-printed-in-the-row');
  assert.equal(changed(() => {}, (p) => { p[accn(0)][0].rows[0].values = { '202609|3': 1100, '202609|9': 3270 }; }), 'year-to-date-not-printed-in-the-row');
  assert.equal(changed(() => {}, (p) => { p[accn(0)][0].rows[0].label = 'Sales to others'; }), 'year-to-date-not-printed-in-the-row');
  assert.equal(changed(() => {}, (p) => set(p, 0, 'revenue', '202609|3', 1099)), 'year-to-date-not-printed-in-the-row', 'another row of the same name');
  assert.equal(revenue(firm(), {}), 'no-annual-report-among-the-four');
});

test('a fiscal year that ends in the month before, a name cut at 200 letters or freed from its brackets', () => {
  // 52 weeks: the quarters end on 3 October 2026 and 27 September 2025, and both stand in the column of September.
  const weeks = [['2026-06-28', '2026-10-03'], ['2026-03-29', '2026-06-27'], ['2025-12-28', '2026-03-28'], ['2025-09-28', '2025-12-27'], ['2025-06-29', '2025-09-27'], ['2025-03-30', '2025-06-28'], ['2024-12-29', '2025-03-29'], ['2024-09-29', '2024-12-28']];
  assert.equal(changed((q) => q.forEach((x, i) => { [x.start, x.end] = weeks[i]; })), 4340);
  assert.equal(changed((q) => { q[0].end = '2026-10-31'; q[0].start = '2026-08-01'; }), 'quarters-do-not-adjoin');
  assert.equal(changed(() => {}, (p) => { p[accn(0)][0].rows[0].label = 'Net sales (Note 2)'; }), 4340);
  assert.equal(changed(() => {}, (p) => { p[accn(0)][0].rows[0].label = 'Net sales to affiliates'; }), 'year-to-date-not-printed-in-the-row');
});

test('a sold business inside net income is named, and then there is no net margin (Teleflex)', () => {
  const sold = (i, concept, values, label = 'Income from discontinued operations') => prints((p) => { p[accn(i)][0].rows.push({ concept, label, values }); }), D = 'us-gaap:IncomeLossFromDiscontinuedOperationsNetOfTax', of = (p) => Object.values(soldBusiness(firm().quarters, p));
  assert.deepEqual(of(prints()), [false, false]);
  assert.deepEqual(of(sold(0, D, { '202609|3': 7 })), [true, true]);
  assert.deepEqual(of(sold(0, D, { '202609|3': 0, '202609|9': 7 })), [false, true], 'earlier in the same year');
  assert.deepEqual(of(sold(3, D, { '202512|12': 7 })), [false, true], 'in the annual report behind the oldest quarter');
  assert.deepEqual(of(sold(0, D, { '202509|3': 7, '202509|9': 7 })), [false, false], 'only a year before');
  assert.deepEqual(of(sold(0, D, { '202609|3': null })), [false, false]);
  for (const c of [D + 'AttributableToReportingEntity', 'us-gaap:DiscontinuedOperationIncomeLossFromDiscontinuedOperationNetOfTax', 'us-gaap:DiscontinuedOperationGainLossOnDisposalOfDiscontinuedOperationNetOfTax', 'own:Sold']) assert.deepEqual(of(sold(0, c, { '202609|3': 7 })), [true, true], c);
  for (const c of [D + 'PerBasicShare', D + 'PerDilutedShare', D + 'AttributableToNoncontrollingInterest', 'us-gaap:DiscontinuedOperationTaxEffectOfDiscontinuedOperation', 'us-gaap:DisposalGroupNotDiscontinuedOperationGainLossOnDisposal', 'us-gaap:IncomeLossFromContinuingOperations']) assert.deepEqual(of(sold(0, c, { '202609|3': 7 })), [false, false], c);
  assert.deepEqual(of(sold(0, 'own:X', { '202609|3': 7 }, 'Income before discontinued operations')), [false, false]);
  const late = firm(); late.quarters[0].netIncome.derivation = 'YTD-minus-YTD';
  assert.deepEqual(Object.values(soldBusiness(late.quarters, sold(0, D, { '202609|9': 7 }))), [true, true], 'a calculated quarter prints no column of its own: in doubt it is named');
  const t = twelveMonths(firm(), sold(0, D, { '202609|3': 7 }));
  assert.deepEqual([t.netIncome.value, t.netIncomeHoldsSoldBusiness], [434, { newestQuarter: true, twelveMonths: true }]);
  assert.deepEqual(withMargins(t).margins, { gross: { value: 50, unit: 'percent' }, operating: { value: 20, unit: 'percent' }, net: { value: null, reason: 'net-income-holds-a-sold-business' } });
});

test('margins: empty with the reason of the missing line, a loss is negative, large rounding shows none', () => {
  const t = twelveMonths(firm(), prints());
  const of = (change) => { const x = structuredClone(t); change(x); const m = withMargins(x).margins; return Object.values(m).map((c) => c.value ?? c.reason); };
  assert.deepEqual(of((x) => { x.grossProfit = { value: null, reason: 'a-quarter-is-empty' }; x.netIncome.value = -434; }), ['a-quarter-is-empty', 20, -10]);
  assert.deepEqual(of((x) => { x.revenue = { value: null, reason: 'year-before-restated' }; }), Array(3).fill('year-before-restated'));
  assert.deepEqual(of((x) => { x.netIncome.uncertainty = 43; }), [50, 20, 10]);
  assert.deepEqual(of((x) => { x.netIncome.uncertainty = 44; }), [50, 20, 'rounding-uncertainty-too-large']);
  assert.deepEqual(of((x) => { x.revenue.uncertainty = 87; }), ['rounding-uncertainty-too-large', 20, 10], 'the larger the share, the more the rounding of revenue moves it');
});

test('the check of the file refuses a block that the quarters beside it do not give', () => {
  const q = firm().quarters, bad = (change) => { const t = twelveMonths(firm(), prints()); change(t); return twelveMonthsError(t, q, 'USD'); };
  assert.equal(bad(() => {}), null);
  for (const change of [(t) => { t.revenue.value++; }, (t) => { t.end = '2026-06-30'; }, (t) => { t.start = null; }, (t) => { delete t.netIncome; }, (t) => { t.extra = 1; }, (t) => { delete t.netIncomeHoldsSoldBusiness; }, (t) => { t.netIncomeHoldsSoldBusiness.newestQuarter = true; }, (t) => { t.netIncomeHoldsSoldBusiness.twelveMonths = 1; }, (t) => { t.revenue.unit = 'CAD'; }, (t) => { t.revenue.derivation = 'guess'; }, (t) => { t.revenue.uncertainty = -1; }, (t) => { t.revenue.note = 'x'; },
    (t) => { t.revenue = { value: null }; }, (t) => { t.revenue = { value: null, reason: 'Not good' }; }, (t) => { t.revenue.derivation = 'printed-year'; t.revenue.value = 4345; }]) assert.notEqual(bad(change), null, String(change));
  const all = (change) => { const f = { schema: 'sec-quarter-series/v1', ticker: 'AAA', cik: '0000000001', currency: 'USD', newestFiled: FILED[0], newestUrl: 'x', quarters: firm().quarters, twelveMonths: twelveMonths(firm(), prints()) }; change(f); return firmErrors(f).filter((e) => /twelve months|schema/.test(e)); };
  assert.deepEqual([all(() => {}), all((f) => { delete f.twelveMonths; }), all((f) => { f.quarters[1].revenue.value++; })], [[], [], ['twelve months: revenue: not the four quarters']], 'the check of the folder uses it');
});

test('a row of the view carries the block with its margins, and none where the firm file has none', () => {
  const f = { ...firm(), twelveMonths: twelveMonths(firm(), prints()) };
  assert.deepEqual(rowOf(f).row.twelveMonths, withMargins(f.twelveMonths));
  assert.equal('twelveMonths' in rowOf(firm()).row, false);
});
