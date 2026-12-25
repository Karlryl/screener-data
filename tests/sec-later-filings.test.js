'use strict';
// tests/sec-later-filings.test.js: a quarter that another filing of the same firm contradicts is emptied (W17 step 2j). The cases carry the real amounts of the firms named, in thousands or millions as printed.
const test = require('node:test'), assert = require('node:assert/strict');
const { withoutContradicted, OTHER_QUARTER, LATER, TWO_BASES, SUM } = require('../lib/sec-later-filings.js');
const DAYS = { q1: ['2025-01-01', '2025-03-31'], q2: ['2025-04-01', '2025-06-30'], q3: ['2025-07-01', '2025-09-30'], q4: ['2025-10-01', '2025-12-31'], h1: ['2025-01-01', '2025-06-30'], m9: ['2025-01-01', '2025-09-30'], year: ['2025-01-01', '2025-12-31'], n1: ['2026-01-01', '2026-03-31'], n2: ['2026-04-01', '2026-06-30'], n3: ['2026-07-01', '2026-09-30'], nh: ['2026-01-01', '2026-06-30'], n9: ['2026-01-01', '2026-09-30'] };
const REPORTS = [['a1', '2025-05-02'], ['a2', '2025-08-01'], ['a3', '2025-11-03'], ['k', '2026-02-20'], ['b1', '2026-05-04'], ['b2', '2026-08-03'], ['b3', '2026-11-02']].map(([accn, filed]) => ({ accn, filed }));
/** Facts from rows [concept, filing, period, amount]. */
const facts = (...rows) => { const gaap = {}; for (const [concept, accn, p, val] of rows) (((gaap[concept] ||= { units: { USD: [] } }).units.USD)).push({ accn, start: DAYS[p][0], end: DAYS[p][1], val }); return { facts: { 'us-gaap': gaap } }; };
const printed = (p, accn, value, concept = 'Revenues') => ({ value, start: DAYS[p][0], end: DAYS[p][1], accn, concept, derivation: 'reported-3M' });
const derived = (p, value, parts, uncertainty = 0, concept = 'Revenues') => ({ value, start: DAYS[p][0], end: DAYS[p][1], accn: parts[0][0], concept, derivation: 'year-minus-9M', uncertainty, parts: parts.map(([accn, q, val]) => ({ accn, start: DAYS[q][0], end: DAYS[q][1], val })) });
/** What becomes of the quarters: amounts and reasons, in the order given. */
const after = (cells, f, line = 'revenue') => withoutContradicted({ status: 'ok', currency: 'USD', quarters: cells.map((c) => ({ end: c.end, [line]: c })) }, f, REPORTS, [line]).quarters.map((q) => q[line].value ?? q[line].reason);
const M = 1e6, K = 1e3;

test('a fourth quarter from two versions of the books: the filing of the year gives other nine months (Green Brick 2025: 518.230 instead of 536.762)', () => {
  const q4 = derived('q4', 518230 * K, [['k', 'year', 2039994 * K], ['b3', 'm9', 1521764 * K]]);
  assert.deepEqual(after([q4], facts(['Revenues', 'k', 'year', 2039994 * K], ['Revenues', 'k', 'm9', 1503232 * K], ['Revenues', 'b3', 'm9', 1521764 * K])), [TWO_BASES]);
  assert.deepEqual(after([q4], facts(['Revenues', 'k', 'year', 2039994 * K], ['Revenues', 'b3', 'm9', 1521764 * K])), [518230 * K], 'nothing speaks against it');
  assert.deepEqual(after([q4], facts(['Revenues', 'k', 'year', 2039994 * K], ['Revenues', 'k', 'm9', 1521764 * K], ['Revenues', 'b3', 'm9', 1521764 * K])), [518230 * K], 'both filings agree');
});

test('the filing of the year files the quarter itself with another amount (Post 2026: 198.0 calculated, 205.1 filed)', () => {
  const q4 = derived('n3', 198.0 * M, [['b3', 'n9', 637.6 * M], ['b2', 'nh', 439.6 * M]], 0.1 * M, 'OperatingIncomeLoss');
  assert.deepEqual(after([q4], facts(['OperatingIncomeLoss', 'b3', 'n3', 205.1 * M], ['OperatingIncomeLoss', 'b3', 'n9', 637.6 * M]), 'operatingIncome'), [OTHER_QUARTER]);
  assert.deepEqual(after([q4], facts(['OperatingIncomeLoss', 'b3', 'n3', 198.1 * M], ['OperatingIncomeLoss', 'b3', 'n9', 637.6 * M]), 'operatingIncome'), [198.0 * M], 'one printed unit is rounding');
});

test('one amount under two periods of one filing speaks against nothing: the year under the dates of the last quarter (Tractor Supply), the new quarter under those of an old one (H&R Block)', () => {
  const q4 = derived('q4', 227 * M, [['k', 'year', 1096 * M], ['a3', 'm9', 869 * M]], M), f = [['Revenues', 'k', 'year', 1096 * M], ['Revenues', 'a3', 'm9', 869 * M]];
  assert.deepEqual([after([q4], facts(...f, ['Revenues', 'k', 'q4', 1096 * M])), after([q4], facts(...f, ['Revenues', 'k', 'q4', 1095 * M]))], [[227 * M], [OTHER_QUARTER]]);
  const q = printed('n1', 'b1', 848 * M), own = ['Revenues', 'b1', 'n1', 848 * M];
  assert.deepEqual([after([q], facts(own, ['Revenues', 'b3', 'n1', 188 * M], ['Revenues', 'b3', 'n3', 188 * M])), after([q], facts(own, ['Revenues', 'b3', 'n1', 188 * M]))], [[848 * M], [LATER]]);
});

test('a loss entered without its minus disputes nothing, neither the quarter nor a sum (U-Haul 2025)', () => {
  const cells = () => [printed('q2', 'a2', 105550 * K, 'NetIncomeLoss'), printed('q1', 'a1', 142331 * K, 'NetIncomeLoss')], own = [['NetIncomeLoss', 'a1', 'q1', 142331 * K], ['NetIncomeLoss', 'a2', 'q2', 105550 * K], ['NetIncomeLoss', 'a3', 'm9', 210913 * K]];
  assert.deepEqual([after(cells(), facts(...own, ['NetIncomeLoss', 'a3', 'q3', 36968 * K]), 'netIncome'), after(cells(), facts(...own, ['NetIncomeLoss', 'a3', 'q3', 46968 * K]), 'netIncome')], [[105550 * K, 142331 * K], [SUM, SUM]]);
  assert.deepEqual(after([printed('n2', 'b2', -11329 * K, 'NetIncomeLoss')], facts(['NetIncomeLoss', 'b2', 'n2', -11329 * K], ['NetIncomeLoss', 'b3', 'n2', 11329 * K]), 'netIncome'), [-11329 * K]);
});

test('the unit counts per line: this one in millions, others of the same filing to the dollar (Republic Services)', () => {
  const at = (last) => after([printed('q3', 'a3', 836 * M), printed('q2', 'a2', 861 * M), printed('q1', 'a1', 804 * M)], facts(['Revenues', 'a1', 'q1', 804 * M], ['Revenues', 'a2', 'q2', 861 * M], ['Revenues', 'a3', 'q3', 836 * M], ['Revenues', 'b3', 'm9', last], ['IncomeTaxExpenseBenefit', 'b3', 'm9', 1234567]));
  assert.deepEqual([at(2505 * M), at(2506 * M), at(2505 * M + 1)], [[836 * M, 861 * M, 804 * M], [SUM, SUM, SUM], [SUM, SUM, SUM]]);
});

test('a later filing gives the quarter anew where the page does not print it (Digital Turbine 2026: -11.329, now -13.264)', () => {
  const q = printed('n2', 'b2', -11329 * K, 'NetIncomeLoss'), own = ['NetIncomeLoss', 'b2', 'n2', -11329 * K];
  assert.deepEqual(after([q], facts(own, ['NetIncomeLoss', 'b3', 'n2', -13264 * K]), 'netIncome'), [LATER]);
  assert.deepEqual(after([q], facts(own, ['NetIncomeLoss', 'b1', 'n2', -13264 * K]), 'netIncome'), [-11329 * K], 'an older filing contradicts nothing');
  assert.deepEqual(after([q], facts(own, ['NetIncomeLoss', 'b3', 'n2', -11 * M]), 'netIncome'), [-11329 * K], 'the same amount in whole millions');
  assert.deepEqual(after([q], facts(own, ['NetIncomeLoss', 'unknown', 'n2', -13264 * K]), 'netIncome'), [-11329 * K], 'a filing without statements does not count');
  assert.deepEqual(after([q], facts(own, ['ProfitLoss', 'b3', 'n2', -13264 * K]), 'netIncome'), [-11329 * K], 'another concept does not count');
});

test('quarters that no longer add up to the nine months of a newer filing: a business was taken out (Honeywell, Resideo)', () => {
  const [n3, n2, n1] = [printed('n3', 'b3', 1000 * M), printed('n2', 'b2', 1981 * M), printed('n1', 'b1', 1912 * M)], own = [['Revenues', 'b2', 'n2', 1981 * M], ['Revenues', 'b1', 'n1', 1912 * M], ['Revenues', 'b3', 'n3', 1000 * M]];
  assert.deepEqual(after([n3, n2, n1], facts(...own, ['Revenues', 'b3', 'n9', 2490 * M])), [1000 * M, SUM, SUM], 'the newest quarter is that of the filing itself and stands');
  assert.deepEqual(after([n3, n2, n1], facts(...own, ['Revenues', 'b3', 'n9', 4893 * M])), [1000 * M, 1981 * M, 1912 * M], 'they add up');
  assert.deepEqual(after([n3, n2, n1], facts(...own, ['Revenues', 'b3', 'n9', 4895 * M])), [1000 * M, 1981 * M, 1912 * M], 'the rounding of four amounts');
  assert.deepEqual(after([n2, n1], facts(...own, ['Revenues', 'b3', 'n9', 2490 * M])), [SUM, SUM], 'also when the newest quarter itself is empty');
  assert.deepEqual(after([n3, n1], facts(...own, ['Revenues', 'b3', 'n9', 2490 * M])), [1000 * M, 1912 * M], 'with a hole between them nothing can be added up');
});

test('only the last filing on a period counts: older quarters fit to the corrected nine months (AeroVironment)', () => {
  const cells = [printed('n2', 'b2', -30 * M), printed('n1', 'b1', -69 * M)], own = [['Revenues', 'b1', 'n1', -69 * M], ['Revenues', 'b2', 'n2', -30 * M], ['Revenues', 'a3', 'nh', -190 * M]], first = REPORTS.concat({ accn: 'c', filed: '2026-12-01' });
  assert.deepEqual([after(cells, facts(...own, ['Revenues', 'b3', 'nh', -150 * M])), withoutContradicted({ status: 'ok', currency: 'USD', quarters: cells.map((c) => ({ end: c.end, revenue: c })) }, facts(...own, ['Revenues', 'b3', 'nh', -150 * M], ['Revenues', 'c', 'nh', -99 * M]), first, ['revenue']).quarters.map((q) => q.revenue.value)], [[SUM, SUM], [-30 * M, -69 * M]]);
});

test('what does not count against a quarter: rounding below a thousandth, one filing with a period twice, an outdated sum, a sum with a hole; a newer version of a part does', () => {
  const own = ['Revenues', 'b1', 'n1', 1000123 * K];
  assert.deepEqual(after([printed('n1', 'b1', 1000123 * K)], facts(own, ['Revenues', 'b3', 'n1', 1000523 * K])), [1000123 * K]);
  const q4 = derived('q4', 227 * M, [['k', 'year', 1096 * M], ['a3', 'm9', 869 * M]], M), parts = [['Revenues', 'k', 'year', 1096 * M], ['Revenues', 'a3', 'm9', 869 * M]];
  assert.deepEqual(after([q4], facts(...parts, ['Revenues', 'a3', 'm9', 850 * M])), [227 * M], 'its own second version of the period');
  assert.deepEqual(after([q4], facts(...parts, ['Revenues', 'b3', 'm9', 850 * M])), [LATER], 'a newer filing gives the nine months anew');
  assert.deepEqual(after([printed('n2', 'b3', 250 * M), printed('n1', 'b3', 150 * M)], facts(['Revenues', 'b3', 'n2', 250 * M], ['Revenues', 'b3', 'n1', 150 * M], ['Revenues', 'b2', 'nh', 500 * M])), [250 * M, 150 * M], 'the half year is older than both quarters');
  const three = [['Revenues', 'b1', 'n1', 200 * M], ['Revenues', 'b2', 'n2', 300 * M], ['Revenues', 'b3', 'n3', 100 * M], ['Revenues', 'b3', 'n9', 600 * M]];
  assert.deepEqual(after([printed('n3', 'b3', 100 * M), printed('n2', 'b2', 300 * M)], facts(...three)), [100 * M, 300 * M], 'the first quarter is missing');
  assert.deepEqual(after([printed('n1', 'b1', 200 * M)], facts(...three, ['Revenues', 'b3', 'n2', 300 * M])), [200 * M], 'only the newest quarter is taken off the nine months, not the second');
  assert.deepEqual(after([printed('q3', 'a3', 100 * M), printed('q2', 'a2', 300 * M), printed('q1', 'a1', 200 * M)], facts(['Revenues', 'a1', 'q1', 200 * M], ['Revenues', 'a2', 'q2', 300 * M], ['Revenues', 'a3', 'q3', 100 * M], ['Revenues', 'a3', 'm9', 600 * M], ['Revenues', 'b3', 'q3', 50 * M])), [LATER, 300 * M, 200 * M], 'and only as the same filing gives it');
});

test('a quarter the newer filing gives again unchanged is not the one that moved', () => {
  const [q2, q1] = [printed('n2', 'b2', 300 * M), printed('n1', 'b1', 200 * M)], f = [['Revenues', 'b2', 'n2', 300 * M], ['Revenues', 'b1', 'n1', 200 * M], ['Revenues', 'b3', 'n3', 100 * M], ['Revenues', 'b3', 'n9', 550 * M]];
  assert.deepEqual(after([q2, q1], facts(...f, ['Revenues', 'b3', 'n1', 200 * M])), [SUM, 200 * M]);
  assert.deepEqual(after([q2, q1], facts(...f, ['Revenues', 'b3', 'n1', 200 * M], ['Revenues', 'b3', 'n2', 300 * M])), [SUM, SUM], 'both repeated and still no sum: nobody can say which');
});

test('a fourth quarter from the profit of all less nine months of the shareholders (Sunoco 2025: 101, on one basis 97)', () => {
  const q4 = derived('q4', 101 * M, [['k', 'year', 527 * M], ['a3', 'm9', 426 * M]], 1 * M, 'NetIncomeLoss'), own = [['NetIncomeLoss', 'k', 'year', 527 * M], ['NetIncomeLoss', 'a3', 'm9', 426 * M]];
  assert.deepEqual(after([q4], facts(...own, ['ProfitLoss', 'k', 'year', 527 * M], ['ProfitLoss', 'a3', 'm9', 430 * M]), 'netIncome'), [TWO_BASES]);
  assert.deepEqual(after([q4], facts(...own, ['ProfitLoss', 'k', 'year', 532 * M], ['ProfitLoss', 'a3', 'm9', 430 * M]), 'netIncome'), [101 * M], 'both after the share of others');
  assert.deepEqual(after([q4], facts(...own, ['ProfitLoss', 'k', 'year', 527 * M], ['ProfitLoss', 'a3', 'm9', 426 * M]), 'netIncome'), [101 * M], 'nobody else holds a share');
  assert.deepEqual(after([q4], facts(...own, ['ProfitLoss', 'k', 'year', 527 * M], ['ProfitLoss', 'a3', 'm9', 427 * M]), 'netIncome'), [101 * M], 'a share within the rounding (Astec, Owens Corning)');
});

test('a record without figures, without quarters or without a contradiction is given back as it is', () => {
  for (const r of [{ status: 'files-20-F' }, { status: 'ok', quarters: [] }, { status: 'ok', currency: 'USD', quarters: [{ end: '2026-06-30', revenue: { value: null, reason: 'x' } }] }]) assert.equal(withoutContradicted(r, null, REPORTS, ['revenue']), r);
});
