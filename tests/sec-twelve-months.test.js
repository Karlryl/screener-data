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
/** The printed statements: September, June and March 2026 (the quarter and the year to date, both years), the year 2025, September 2025. */
function prints(edit = () => {}) {
  const page = (cols) => [{ kind: 'income', rows: [...Object.keys(DIV).map((n) => ({ concept: 'us-gaap:' + n, label: NAME[n], values: Object.fromEntries(Object.entries(cols).map(([k, v]) => [k, v / DIV[n]])) })), { concept: 'us-gaap:InterestExpense', label: 'Interest', values: { '200001|3': 7 } }] }];
  const p = { [accn(0)]: page({ '202609|3': 1100, '202509|3': 1000, '202609|9': sum(0, 3), '202509|9': sum(4, 7) }), [accn(1)]: page({ '202606|3': 1090, '202506|3': 990, '202606|6': sum(1, 3), '202506|6': sum(5, 7) }), [accn(2)]: page({ '202603|3': 1080, '202503|3': 980 }), [accn(3)]: page({ '202512|12': sum(3, 7), '202412|12': 3700 }), [accn(4)]: page({ '202509|3': 1000, '202409|3': 900, '202509|9': sum(4, 7), '202409|9': 2730 }), [accn(5)]: page({ '202506|3': 990 }), [accn(6)]: page({ '202503|3': 980 }) };
  edit(p);
  return p;
}
const set = (p, i, name, key, value) => { p[accn(i)][0].rows.find((r) => r.label === NAME[name]).values[key] = value; };
const revenue = (f, p) => { const r = twelveMonthsOf(f.quarters, 'revenue', p); return r.value ?? r.reason; };
const changed = (edit, at) => { const f = firm(); edit(f.quarters); return revenue(f, prints(at)); };

test('four quarters that the newest report confirms are added up; margins come from the same twelve months', () => {
  const t = twelveMonths(firm(), prints());
  assert.deepEqual([t.start, t.end], ['2025-10-01', '2026-09-30']);
  assert.deepEqual(t.revenue, { value: 4340, unit: 'USD', derivation: 'four-quarters', uncertainty: 2 }, 'four printed quarters, each off by half a unit');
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
  f.quarters.slice(0, 4).forEach((q) => { delete q.revenue.uncertainty; });
  assert.deepEqual([4042, 4043].map((v) => { set(p, 3, 'revenue', '202512|12', v); return revenue(f, p); }), [4042, 'quarters-do-not-add-up-to-the-year'], 'four times half a unit');
  f.quarters[0].revenue.form = '10-K/A';
  set(p, 3, 'revenue', '202512|12', 4040);
  assert.deepEqual(twelveMonthsOf(f.quarters, 'revenue', p), { value: 4040, unit: 'USD', derivation: 'printed-year', uncertainty: 0 }, 'a corrected annual report is one');
  set(p, 3, 'revenue', '202512|12', null);
  assert.equal(revenue(f, p), 'year-not-printed-in-the-row');
});

test('a business that left: the newest report prints the old months anew, so old and new quarters are never added up (the reason for this rule)', () => {
  assert.equal(changed(() => {}, (p) => set(p, 0, 'revenue', '202509|9', 2700)), 'year-before-restated', '2,970 at the time, 2,700 without the business');
  assert.equal(changed(() => {}, (p) => set(p, 0, 'revenue', '202609|9', 3200)), 'quarters-of-this-year-restated');
  const near = twelveMonthsOf(firm().quarters, 'revenue', prints((p) => { set(p, 0, 'revenue', '202509|9', 2972); set(p, 0, 'revenue', '202609|9', 3272); }));
  assert.deepEqual([near.value, near.uncertainty], [4340, 6], 'rounded anew: a tenth of a percent at most, and it is named');
  assert.equal(changed(() => {}, (p) => set(p, 0, 'revenue', '202509|9', 2975)), 'year-before-restated');
  assert.equal(changed(() => {}, (p) => set(p, 0, 'revenue', '202609|9', 3275)), 'quarters-of-this-year-restated');
});

test('one, two and three quarters into the year: the sum takes the right part of both years', () => {
  const of = (k, edit) => { const f = firm(); f.quarters.splice(0, 3 - k); return revenue(f, prints(edit)); };
  assert.deepEqual([1, 2, 3].map((k) => of(k)), [4140, 4240, 4340]);
  for (const [k, i, now, then] of [[1, 2, '202603|3', '202503|3'], [2, 1, '202606|6', '202506|6']]) {
    assert.equal(of(k, (p) => set(p, i, 'revenue', then, p[accn(i)][0].rows[0].values[then] + 5)), 'year-before-restated', k + ' quarters');
    if (k > 1) assert.equal(of(k, (p) => set(p, i, 'revenue', now, p[accn(i)][0].rows[0].values[now] + 5)), 'quarters-of-this-year-restated');
  }
});

/** The same firm, every amount a thousand times as large, so that the borders can be hit to the unit. */
const large = (edit = () => {}) => { const f = firm(), p = prints(); for (const q of f.quarters) for (const n of Object.keys(DIV)) q[n].value *= 1000; for (const pages of Object.values(p)) for (const r of pages[0].rows) for (const k of Object.keys(r.values)) r.values[k] *= 1000; edit(p, f.quarters); return revenue(f, p); };
test('the borders: a tenth of a percent, or one last digit of the page, and a year of 357 to 378 days', () => {
  for (const [key, was, why] of [['202509|9', 2970000, 'year-before-restated'], ['202609|9', 3270000, 'quarters-of-this-year-restated']]) assert.deepEqual([4340, 4341].map((d) => large((p) => set(p, 0, 'revenue', key, was + d))), [4340000, why]);
  const coarse = (d) => (p) => { p[accn(0)][0].rows = p[accn(0)][0].rows.filter((r) => r.label === 'Net sales'); set(p, 0, 'revenue', '202509|9', 2970000 + d); };
  assert.deepEqual([10000, 20000].map((d) => large(coarse(d))), [4340000, 'year-before-restated'], 'a page in ten thousands: one last digit (American Airlines 520 and 521 million)');
  assert.deepEqual([['2025-10-09'], ['2025-10-10'], ['2025-09-18'], ['2025-09-17']].map(([d]) => changed((q) => { q[3].start = d; })), [4340, 'quarters-do-not-adjoin', 4340, 'quarters-do-not-adjoin']);
  assert.deepEqual(['2026-07-08', '2026-07-09', '2026-06-24', '2026-06-23'].map((d) => changed((q) => { q[0].start = d; })), [4340, 'quarters-do-not-adjoin', 4340, 'quarters-do-not-adjoin']);
});

test('a page read in millions gives amounts a hair beside the whole number, and a second row of the same name may be the right one', () => {
  assert.equal(changed(() => {}, (p) => { for (const pages of Object.values(p)) for (const r of pages[0].rows) for (const k of Object.keys(r.values)) r.values[k] -= 1e-7; }), 4340);
  const twin = (p) => p[accn(0)][0].rows.unshift({ concept: 'own:Other', label: 'Net sales', values: { '202609|3': 1100, '202509|3': 1000, '202609|9': 3000, '202509|9': 2970 } });
  assert.equal(changed(() => {}, twin), 4340, 'the first row does not fit, the second does (Ford, Owens Corning)');
  assert.equal(changed(() => {}, (p) => { twin(p); for (const r of p[accn(0)][0].rows) if (r.label === 'Net sales') r.values['202609|9'] = null; }), 'year-to-date-not-printed-in-the-row');
});

test('the last printed digit is read off the amounts of money, not off shares and earnings per share', () => {
  const of = (rows, by = 1e6) => twelveMonthsOf(firm().quarters.map((q) => ({ ...q, revenue: { ...q.revenue, value: q.revenue.value * by } })), 'revenue', prints((p) => { for (const [page] of Object.values(p)) { for (const r of page.rows) for (const k of Object.keys(r.values)) r.values[k] *= by; page.rows.push(...rows); } })).uncertainty;
  const row = (concept, label, v) => ({ concept, label, values: { '202609|3': v } });
  assert.equal(of([]), 2e6, 'four quarters in whole millions');
  assert.equal(of([row('us-gaap:EarningsPerShareBasic', 'Basic', 2.51), row('us-gaap:WeightedAverageNumberOfSharesOutstandingBasic', 'Basic', 40123456), row('own:X', 'Dividends per share', 351234), row('us-gaap:Other', 'Other', 0), row('us-gaap:Other', 'Other', null)]), 2e6);
  assert.equal(of([row('us-gaap:Other', 'Other', 16399999.999999998)]), 2e5, 'one amount in tenths of a million');
  assert.equal(of([row('us-gaap:Other', 'Other', 1234000)]), 2e3);
  assert.equal(of([], 1e9), 2e6, 'nobody prints less than millions');
  const few = prints((p) => { p[accn(1)] = [{ kind: 'income', rows: [{ concept: 'us-gaap:revenue', label: 'Net sales', values: { '202606|3': 1090 } }] }]; });
  assert.equal(twelveMonthsOf(firm().quarters, 'revenue', few).uncertainty, 2, 'one amount that ends in a zero says nothing about the page');
});

test('a row name cut at 200 letters is found by its beginning, a short one only as a whole', () => {
  const long = 'N'.repeat(200), named = (label, printed) => { const f = firm(); for (const q of f.quarters) q.revenue.label = label; return revenue(f, prints((p) => { for (const [page] of Object.values(p)) page.rows[0].label = printed; })); };
  assert.deepEqual([named(long, long + ' and more'), named('Net sales', 'Net sales and more'), named('Net sales', 'Net sales (Note 2)')], [4340, 'year-not-printed-in-the-row', 4340]);
});

test('older quarters that come from later reports are no witness: the printed year has to give the sum too', () => {
  // The newest report prints both years without a business; the kept quarters a year ago already come from such reports, the year does not.
  assert.equal(changed(() => {}, (p) => set(p, 3, 'revenue', '202512|12', 4300)), 'quarters-do-not-add-up-to-the-year');
  assert.deepEqual([6, 7].map((d) => changed(() => {}, (p) => set(p, 3, 'revenue', '202512|12', 4040 + d))), [4340, 'quarters-do-not-add-up-to-the-year'], 'the share and the rounding of the quarters together');
});

test('a business bought after the months a year ago and given up since: neither compared part holds it, so the sum stays empty', () => {
  const D = 'us-gaap:IncomeLossFromDiscontinuedOperationsNetOfTax', sold = (i, values) => (p) => p[accn(i)][0].rows.push({ concept: D, label: 'Loss from discontinued operations', values }), of = (...edits) => twelveMonths(firm(), prints((p) => edits.forEach((e) => e(p))));
  const t = of(sold(0, { '202609|9': -7 }));
  assert.deepEqual(['revenue', 'grossProfit', 'operatingIncome'].map((n) => t[n].reason), Array(3).fill('business-left-since-the-annual-report'));
  assert.equal(t.netIncome.value, 434, 'net income holds it in every quarter');
  assert.equal(of(sold(0, { '202609|9': -7 }), sold(3, { '202512|12': -5 })).revenue.value, 4340, 'the annual report had taken it out already');
  assert.equal(of(sold(0, { '202609|9': 0, '202509|9': 9 })).revenue.value, 4340, 'sold a year ago');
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
  assert.equal(changed((q) => { q[0].revenue.derivation = 'YTD-minus-YTD'; }), 4340, 'a calculated newest quarter that the row prints as well (Alliant)');
  assert.equal(changed((q) => { q[0].revenue.derivation = 'YTD-minus-YTD'; }, (p) => set(p, 0, 'revenue', '202609|3', null)), 'year-to-date-not-printed-in-the-row');
  assert.equal(changed(() => {}, (p) => { p[accn(0)][0].rows[0].values = { '202609|3': 1100, '202609|9': 3270 }; }), 'year-to-date-not-printed-in-the-row');
  assert.equal(changed(() => {}, (p) => { p[accn(0)][0].rows[0].label = 'Sales to others'; }), 'year-to-date-not-printed-in-the-row');
  assert.equal(changed(() => {}, (p) => set(p, 0, 'revenue', '202609|3', 1099)), 'year-to-date-not-printed-in-the-row', 'another row of the same name');
  assert.equal(revenue(firm(), {}), 'statement-not-kept');
  for (const i of [1, 3]) { const t = twelveMonths(firm(), prints((p) => { delete p[accn(i)]; })); assert.deepEqual([t.revenue.reason, t.netIncome.reason], ['statement-not-kept', 'statement-not-kept'], 'then nobody knows whether a business was sold either'); }
  assert.equal(changed(() => {}, (p) => set(p, 3, 'revenue', '202512|12', null)), 'year-not-printed-in-the-row', 'nine and three months after a fresh start (Wolfspeed)');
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
  { const f = firm(); f.quarters[0].grossProfit.accn = accn(9); assert.deepEqual(Object.values(soldBusiness(f.quarters, { ...prints(), [accn(9)]: sold(0, D, { '202609|3': 7 })[accn(0)] })), [true, true], 'the pages of all four lines count, not only that of net income'); }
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

test('the row of the shareholders is found by the name it has in the older quarters, where the newest one carries the name of the profit of all (Ford, Olin)', () => {
  const own = 'Net income attributable to the company', f = firm(), p = prints(); for (const i of [1, 2, 3, 4, 5, 6]) f.quarters[i].netIncome.label = own;
  for (const i of [0, 1, 2, 3, 4, 5, 6]) { const page = p[accn(i)][0], r = page.rows.find((x) => x.label === NAME.netIncome); page.rows.push({ ...r, label: own, values: { ...r.values } }); if (!i) { r.values['202609|9'] += 8; r.values['202509|9'] += 9; } }
  const net = () => { const c = twelveMonthsOf(f.quarters, 'netIncome', p); return c.value ?? c.reason; };
  assert.equal(net(), 434);
  p[accn(0)][0].rows.at(-1).label = 'Net (loss) income attributable to the company';
  assert.equal(net(), 434, 'the sign in the name differs from report to report');
  p[accn(0)][0].rows.pop();
  assert.equal(net(), 'quarters-of-this-year-restated', 'the row of all holders alone does not fit');
});

test('a sold business under rarer names, and one that lies whole before the twelve months (Hawaiian Electric, Louisiana-Pacific; ITT, Bunge)', () => {
  const D = 'us-gaap:IncomeLossFromDiscontinuedOperationsNetOfTax', row = (i, concept, label, values) => (p) => p[accn(i)][0].rows.push({ concept, label, values }), marks = (...edits) => Object.values(soldBusiness(firm().quarters, prints((p) => edits.forEach((e) => e(p)))));
  const now = { '202609|3': 7, '202609|9': 7 };
  for (const [c, l] of [['us-gaap:NetIncomeLossFromDiscontinuedOperationsAvailableToCommonShareholdersBasic', 'x'], ['us-gaap:ClosedBlockOperationsIncomeLossFromDiscontinuedOperationsNetOfTax', 'x'], ['own:X', 'Discontinued operations, net of tax'], ['own:X', 'Results of businesses held for sale, net of tax'], ['own:X', 'Result of discontinued operations'], ['us-gaap:DiscontinuedOperationProvisionForLossGainOnDisposalNetOfTax', 'Impairment, net of tax']]) {
    assert.deepEqual(marks(row(0, c, l, now)), [true, true], c + ' ' + l);
    assert.equal(revenue(firm(), prints(row(0, c, l, now))), 'business-left-since-the-annual-report', c + ' ' + l);
  }
  for (const l of ['Loss on assets held for sale', 'Income from continuing and discontinued operations', 'Assets of discontinued operations']) assert.deepEqual(marks(row(0, 'own:X', l, now)), [false, false], l);
  assert.deepEqual(marks(row(0, 'gel:AccumulatedDistributionsAttributableToClassAPreferredUnitholders', 'NET INCOME (LOSS) FROM DISCONTINUED OPERATIONS', now)), [false, false], 'Genesis Energy: the name belongs to the row above');
  const year = row(3, D, 'x', { '202512|12': 9 });
  assert.deepEqual(marks(year), [false, true]);
  assert.deepEqual(marks(year, row(0, D, 'x', { '202509|9': 9 })), [false, false], 'the first nine months of that year hold all of it');
  assert.deepEqual(marks(year, row(0, D, 'x', { '202509|9': 8 })), [false, true], 'a part of it came later');
  assert.deepEqual(marks(year, row(0, 'us-gaap:InterestIncome', 'Interest income', { '202509|9': 9 })), [false, true], 'another row says nothing');
});

test('the uncertainty names the largest of the differences, and the outstanding unit of a partnership is no money (ResMed, Sunoco)', () => {
  const f = firm(), p = prints((x) => { set(x, 3, 'revenue', '202512|12', 4043); });
  assert.deepEqual(twelveMonthsOf(f.quarters, 'revenue', p), { value: 4340, unit: 'USD', derivation: 'four-quarters', uncertainty: 5 }, 'half a unit four times, and three by the other way round');
  const g = firm(), M = (x) => Object.values(x).forEach(([page]) => { page.rows.forEach((r) => { for (const k in r.values) r.values[k] = Math.round(r.values[k]) * 1e6; }); page.rows.push({ concept: 'us-gaap:NetIncomeLossPerOutstandingLimitedPartnershipUnitBasicNetOfTax', label: 'Basic', values: { '200001|3': 1.35 } }); });
  for (const q of g.quarters) q.revenue.value *= 1e6;
  assert.equal(twelveMonthsOf(g.quarters, 'revenue', prints(M)).uncertainty, 2e6);
});

test('a short year (10-KT) at the end ends a sum like a quarterly report; a printed year is off by two last digits at most (Sphere)', () => {
  const f = firm(), t = twelveMonths(f, prints()), at = (form) => { f.quarters[0].revenue.form = form; return twelveMonthsError(t, f.quarters, 'USD'); };
  assert.deepEqual(['10-Q', '10-KT', '10-KT/A', '10-K', '10-K/A'].map(at), [null, null, null, 'revenue: a printed year only from an annual report', 'revenue: a printed year only from an annual report']);
  const y = firm(); y.quarters.splice(0, 3); const year = twelveMonths(y, prints()), off = (by, unit = 1) => { const c = JSON.parse(JSON.stringify(year)), q = JSON.parse(JSON.stringify(y.quarters)); for (const x of q) x.revenue.value *= unit; c.revenue.value = (c.revenue.value + by) * unit; return twelveMonthsError(c, q, 'USD'); };
  assert.deepEqual([off(20), off(21), off(2, 1e6), off(3, 1e6)], [null, 'revenue: not the four quarters', null, 'revenue: not the four quarters'], 'the quarters are printed in tens, or in millions');
  year.revenue.uncertainty = 1; assert.equal(off(0), 'revenue: not the four quarters', 'a printed year has none');
});

test('the net margin asks all twelve months, and rounding counts for a loss too', () => {
  const t = twelveMonths(firm(), prints()); t.netIncomeHoldsSoldBusiness = { newestQuarter: false, twelveMonths: true };
  assert.equal(withMargins(t).margins.net.reason, 'net-income-holds-a-sold-business');
  const loss = { ...t, operatingIncome: { ...t.operatingIncome, value: -40000 }, revenue: { ...t.revenue, uncertainty: 5 } };
  assert.equal(withMargins(loss).margins.operating.reason, 'rounding-uncertainty-too-large');
});

test('the check of the file refuses a block that the quarters beside it do not give', () => {
  const q = firm().quarters, bad = (change) => { const t = twelveMonths(firm(), prints()); change(t); return twelveMonthsError(t, q, 'USD'); };
  assert.equal(bad(() => {}), null);
  for (const change of [(t) => { t.revenue.value++; }, (t) => { t.end = '2026-06-30'; }, (t) => { t.start = null; }, (t) => { delete t.netIncome; }, (t) => { t.extra = 1; }, (t) => { delete t.netIncomeHoldsSoldBusiness; }, (t) => { t.netIncomeHoldsSoldBusiness.newestQuarter = true; }, (t) => { t.netIncomeHoldsSoldBusiness.twelveMonths = 1; }, (t) => { t.revenue.unit = 'CAD'; }, (t) => { t.revenue.derivation = 'guess'; }, (t) => { t.revenue.uncertainty = -1; }, (t) => { t.revenue.uncertainty = Infinity; }, (t) => { t.revenue.uncertainty = 5e6; }, (t) => { t.revenue.derivation = 'printed-year'; t.revenue.uncertainty = 0; }, (t) => { t.revenue = { value: null, reason: 'not-a-known-reason' }; }, (t) => { t.revenue.note = 'x'; },
    (t) => { t.revenue = { value: null }; }, (t) => { t.revenue = { value: null, reason: 'Not good' }; }, (t) => { t.revenue.derivation = 'printed-year'; t.revenue.value = 4345; }]) assert.notEqual(bad(change), null, String(change));
  { const t = twelveMonths(firm(), prints()), x = firm().quarters; t.revenue.value += 0.5; x[0].revenue.value += 0.5; assert.equal(twelveMonthsError(t, x, 'USD'), 'revenue: fields', 'whole units only'); }
  { const f = firm(), p = prints(); f.quarters.splice(0, 3); f.quarters[0].revenue.form = '10-K/A'; assert.equal(twelveMonthsError({ ...twelveMonths(f, p) }, f.quarters, 'USD'), null, 'a corrected annual report'); }
  const wrongYear = (change) => { const t = twelveMonths(firm(), prints()), x = firm().quarters; change(x, t); return twelveMonthsError(t, x, 'USD'); };
  assert.equal(wrongYear((x) => { x[1].end = '2026-05-31'; }), 'revenue: no year', 'a hole between two quarters');
  assert.equal(wrongYear((x, t) => { x[3].start = t.start = '2025-08-20'; }), 'revenue: no year', '407 days');
  assert.equal(wrongYear((x) => { x[3].revenue.uncertainty = 5; }), 'revenue: uncertainty');
  assert.equal(wrongYear((x) => { x[0].revenue.form = '10-K'; }), 'revenue: a printed year only from an annual report');
  const all = (change) => { const f = { schema: 'sec-quarter-series/v1', ticker: 'AAA', cik: '0000000001', currency: 'USD', newestFiled: FILED[0], newestUrl: 'x', quarters: firm().quarters, twelveMonths: twelveMonths(firm(), prints()) }; change(f); return firmErrors(f).filter((e) => /twelve months|schema/.test(e)); };
  assert.deepEqual([all(() => {}), all((f) => { delete f.twelveMonths; }), all((f) => { f.quarters[1].revenue.value++; })], [[], [], ['twelve months: revenue: not the four quarters']], 'the check of the folder uses it');
});

test('a row of the view carries the block with its margins, and none where the firm file has none', () => {
  const f = { ...firm(), twelveMonths: twelveMonths(firm(), prints()) };
  assert.deepEqual(rowOf(f).row.twelveMonths, withMargins(f.twelveMonths));
  assert.equal('twelveMonths' in rowOf(firm()).row, false);
});
