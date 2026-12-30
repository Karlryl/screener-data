'use strict';
// tests/sec-later-filings.test.js: a quarter that another filing of the same firm contradicts is emptied (W17 step 2j). The cases carry the real amounts of the firms named, in thousands or millions as printed.
const test = require('node:test'), assert = require('node:assert/strict');
const { withoutContradicted, OTHER_QUARTER, LATER, TWO_BASES, SUM } = require('../lib/sec-later-filings.js');
const DAYS = { n23: ['2026-04-01', '2026-09-30'], q1: ['2025-01-01', '2025-03-31'], q2: ['2025-04-01', '2025-06-30'], q3: ['2025-07-01', '2025-09-30'], q4: ['2025-10-01', '2025-12-31'], h1: ['2025-01-01', '2025-06-30'], m9: ['2025-01-01', '2025-09-30'], year: ['2025-01-01', '2025-12-31'], n1: ['2026-01-01', '2026-03-31'], n2: ['2026-04-01', '2026-06-30'], n3: ['2026-07-01', '2026-09-30'], nh: ['2026-01-01', '2026-06-30'], n9: ['2026-01-01', '2026-09-30'] };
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

test('a quarter calculated from two figures carries the rounding of both beside that of the later figure', () => {
  const run = (later) => after([derived('q4', 198.6 * M, [['k', 'year', 1000.6 * M], ['a3', 'm9', 802 * M]], 0.1 * M)], facts(['Revenues', 'k', 'year', 1000.6 * M], ['Revenues', 'a3', 'm9', 802 * M], ['Revenues', 'b3', 'q4', later * M]))[0];
  assert.deepEqual([run(198), run(200)], [198.6 * M, LATER], '198.45 is 198 in whole millions, and 198.6 as the difference of two rounded figures');
});

test('an amount under a wrong date speaks against nothing only where one filing says so outright: the year under the dates of its last quarter (Tractor Supply)', () => {
  const q4 = derived('q4', 227 * M, [['k', 'year', 1096 * M], ['a3', 'm9', 869 * M]], M), run = (...rows) => after([q4], facts(['Revenues', 'k', 'year', 1096 * M], ['Revenues', 'a3', 'm9', 869 * M], ...rows))[0], wrong = ['Revenues', 'k', 'q4', 1096 * M];
  assert.deepEqual([run(wrong), run(wrong, ['Revenues', 'b3', 'm9', 869 * M])], [OTHER_QUARTER, OTHER_QUARTER], 'the nine months of another report prove nothing, neither from before it nor a year later: they can come from another correction');
  assert.deepEqual([run(wrong, ['Revenues', 'k', 'm9', 869 * M]), run(wrong, ['Revenues', 'b3', 'm9', 869 * M], ['Revenues', 'b3', 'year', 1096 * M]), run(wrong, ['Revenues', 'b3', 'q4', 227 * M])], [227 * M, 227 * M, 227 * M], 'the filing itself or one after it gives the year and the nine months together, or the quarter');
  assert.deepEqual([run(['Revenues', 'k', 'q4', 1095 * M], ['Revenues', 'k', 'm9', 869 * M]), run(wrong, ['Revenues', 'k', 'm9', 869 * M], ['Revenues', 'b3', 'm9', 0], ['Revenues', 'b3', 'year', 1096 * M])], [OTHER_QUARTER, OTHER_QUARTER], 'another amount than the year, or a filing after it that says something else');
  const three = [['q1', 179], ['q2', 430], ['q3', 260]];
  assert.deepEqual([run(wrong, ...three.map(([p, v]) => ['Revenues', 'k', p, v * M])), run(wrong, ...three.map(([p, v], i) => ['Revenues', ['b1', 'b2', 'b3'][i], p, v * M]))], [227 * M, OTHER_QUARTER], 'or its three quarters, all in one report');
  // Blind reading of 2026-12-28: the second quarter is corrected from 30 to 40, the first one to nothing and later to 10. Half a year of 40 less 10 only looks like the old 30.
  const rest = (one, two, fresh, last) => after([printed('q2', 'a2', two * M), printed('q1', 'a1', one * M)], facts(['Revenues', 'a1', 'q1', one * M], ['Revenues', 'a2', 'q2', two * M], ['Revenues', 'a3', 'q2', fresh * M], ['Revenues', 'a3', 'h1', fresh * M], ['Revenues', 'b2', 'h1', fresh * M], ['Revenues', 'b3', 'q1', last * M]));
  assert.deepEqual([rest(30, 30, 40, 10), rest(57, 47, 63, 16)], [[LATER, LATER], [LATER, LATER]]);
});

test('the same double date in two years is no proof: both first quarters can have been corrected (H&R Block, first quarters of 2025 and 2026)', () => {
  const income = 'NetIncomeLoss', cells = [printed('n3', 'b3', -188 * M, income), printed('n1', 'b1', 848 * M, income), printed('q3', 'a3', -166 * M, income), printed('q1', 'a1', 722 * M, income)], own = cells.map((c) => [income, c.accn, Object.keys(DAYS).find((d) => DAYS[d][0] === c.start && DAYS[d][1] === c.end), c.value]);
  assert.deepEqual(after(cells, facts(...own, [income, 'b3', 'n1', -188 * M], [income, 'b3', 'q1', -166 * M], [income, 'b3', 'q3', -166 * M]), 'netIncome'), [-188 * M, LATER, -166 * M, LATER]);
});

test('two quarters corrected to the same amount are both contradicted: equal amounts alone prove no wrong date (reading of 2026-12-28)', () => {
  const cells = () => [printed('q2', 'a2', 80 * M), printed('q1', 'a1', 100 * M)], own = [['Revenues', 'a1', 'q1', 100 * M], ['Revenues', 'a2', 'q2', 80 * M], ['Revenues', 'a2', 'h1', 180 * M]];
  const later = (one, two, ...more) => after(cells(), facts(...own, ['Revenues', 'b2', 'q1', one * M], ['Revenues', 'b2', 'q2', two * M], ...more));
  assert.deepEqual([later(90, 91), later(90, 90), later(90, 90, ['Revenues', 'b2', 'h1', 180 * M])], [[LATER, LATER], [LATER, LATER], [LATER, LATER]]);
  assert.deepEqual(later(80, 80), [80 * M, LATER], 'one of them always was that amount: the other can still be a correction');
  assert.deepEqual(after(cells(), facts(...own, ['Revenues', 'b1', 'q1', 80 * M], ['Revenues', 'b1', 'q2', 80 * M], ['Revenues', 'b2', 'q1', 100 * M])), [80 * M, 100 * M], 'a filing after it gives the first amount again (Cimpress)');
});

test('a period inside another one with the same amount: a wrong date only where one filing says so (second blind reading of 2026-12-28)', () => {
  const run = (first, ...rows) => { const cells = [printed('q2', 'a2', 25 * M), printed('q1', 'a1', first)]; return after(cells, facts(['Revenues', 'a2', 'q2', 25 * M], ['Revenues', 'a1', 'q1', first], ...rows)); };
  const b2 = [['Revenues', 'b2', 'q2', 25 * M], ['Revenues', 'b2', 'h1', 25 * M]], again = (first, second = 25) => [['Revenues', 'b3', 'q1', first * M], ['Revenues', 'b3', 'q2', second * M]];
  assert.deepEqual(run(15 * M, ...b2), [25 * M, SUM], 'the first quarter can have been taken out: its own old 15 are no proof');
  assert.deepEqual([run(15 * M, ...b2, ...again(15)), run(15 * M, ...b2, ...again(0)), run(15 * M, ...b2, ...again(5))], [[25 * M, 15 * M], [25 * M, LATER], [25 * M, LATER]], 'the next filing gives both quarters, so the second one stands under its right date');
  assert.deepEqual(run(15 * M, ...b2, ['Revenues', 'b3', 'q1', 15 * M]), [SUM, SUM], 'the second quarter can be 10: only its own old page speaks for the 25');
  assert.deepEqual(run(15 * M, ['Revenues', 'b2', 'q2', 20 * M], ['Revenues', 'b2', 'h1', 20 * M]), [LATER, SUM], 'no filing bears one of the two out');
  assert.deepEqual(run(0, ...b2), [25 * M, 0], 'nothing before the listing');
  // The second row with the amount is no proof as a part: nine months of 100 beside a half year of 100 and a third quarter of 70 can mean that the second quarter went to nothing.
  const half = (...rows) => after([printed('q3', 'a3', 70 * M), printed('q2', 'a2', 60 * M), printed('q1', 'a1', 40 * M)], facts(['Revenues', 'b3', 'm9', 100 * M], ['Revenues', 'b3', 'h1', 100 * M], ['Revenues', 'b3', 'q3', 70 * M], ...rows));
  assert.deepEqual([half(), half(['Revenues', 'b3', 'q1', 40 * M], ['Revenues', 'b3', 'q2', 60 * M])], [[70 * M, SUM, SUM], [70 * M, 60 * M, 40 * M]]);
  // Nor as a whole no page prints: a half year of 60 beside quarters of 50 and 60 can be the second quarter under a wrong date.
  assert.deepEqual(after([printed('q2', 'a2', 10 * M), printed('q1', 'a1', 50 * M)], facts(['Revenues', 'k', 'q1', 50 * M], ['Revenues', 'k', 'q2', 60 * M], ['Revenues', 'k', 'h1', 60 * M])), [LATER, SUM]);
  // What a filing says has to be the quarter shown: nine months of 100 leave 22, not 25. And the whole has to stand on the page of the filing itself, not only on that of another one.
  const three = [printed('q3', 'a3', 48 * M), printed('q2', 'a2', 25 * M), printed('q1', 'a1', 30 * M)], since = [['Revenues', 'b3', 'q1', 30 * M], ['Revenues', 'b3', 'q3', 48 * M], ['Revenues', 'b3', 'm9', 103 * M], ['Revenues', 'b3', 'h1', 55 * M]];
  assert.equal(after(three, facts(['Revenues', 'b2', 'q2', 20 * M], ['Revenues', 'b2', 'h1', 20 * M], ['Revenues', 'b2', 'q1', 30 * M], ['Revenues', 'b2', 'q3', 48 * M], ['Revenues', 'b2', 'm9', 100 * M], ...since))[1], LATER);
  assert.equal(after([derived('q4', 227 * M, [['k', 'year', 1096 * M], ['a3', 'm9', 869 * M]], M), printed('q3', 'a3', 300 * M)], facts(['Revenues', 'b3', 'm9', 869 * M], ['Revenues', 'b3', 'q3', 869 * M], ['Revenues', 'b3', 'h1', 569 * M]))[1], LATER);
  // Nine months of 40 that their own three quarters bear out stand under their right date, although the first quarter was 40 too: the fourth, worked out from nine months of 0, goes.
  const four = derived('q4', 20 * M, [['k', 'year', 20 * M], ['a3', 'm9', 0]], M);
  assert.equal(after([four, printed('q3', 'a3', -40 * M), printed('q2', 'a2', 40 * M), printed('q1', 'a1', 40 * M)], facts(['Revenues', 'k', 'year', 20 * M], ['Revenues', 'k', 'm9', 40 * M], ['Revenues', 'k', 'q1', 40 * M], ['Revenues', 'k', 'q2', 40 * M], ['Revenues', 'k', 'q3', -40 * M]))[0], TWO_BASES);
  // A half year and a last quarter with the same amount: neither holds the other.
  const loss = [printed('q4', 'k', 25 * M), printed('q3', 'a3', -25 * M), printed('q2', 'a2', 25 * M), printed('q1', 'a1', 15 * M)];
  assert.deepEqual(after(loss, facts(['Revenues', 'k', 'q4', 25 * M], ['Revenues', 'k', 'h1', 25 * M], ['Revenues', 'b3', 'm9', 15 * M])).slice(2), [SUM, SUM]);
  // LandBridge 2025: nine months under the amount of their last quarter. The half year a year later is another filing. One that gives it with the third quarter proves no date either: it says as well that the half year is the wrong one.
  const cells = [printed('q3', 'a3', 2656 * K), printed('q2', 'a2', -57653 * K), printed('q1', 'a1', 10776 * K)], land = (...rows) => after(cells, facts(['Revenues', 'a1', 'q1', 10776 * K], ['Revenues', 'a2', 'q2', -57653 * K], ['Revenues', 'a3', 'q3', 2656 * K], ['Revenues', 'a3', 'm9', 2656 * K], ...rows));
  assert.deepEqual([land(), land(['Revenues', 'b2', 'h1', -46877 * K]), land(['Revenues', 'a3', 'h1', -46877 * K])], [[2656 * K, SUM, SUM], [2656 * K, SUM, SUM], [2656 * K, SUM, SUM]]);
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

test('only the last word on a quarter counts: a still newer filing gives the amount shown again (UFP Technologies 2025: 43.543, 43.544, 43.543)', () => {
  const q = printed('q2', 'a2', 43543 * K), own = ['Revenues', 'a2', 'q2', 43543 * K], between = ['Revenues', 'k', 'q2', 43544 * K], last = (...rows) => after([q], facts(own, between, ...rows))[0];
  assert.deepEqual([last(), last(['Revenues', 'b2', 'q2', 43543 * K])], [LATER, 43543 * K]);
  assert.equal(last(['Revenues', 'a3', 'q2', 43543 * K]), LATER, 'an older filing settles nothing');
  assert.equal(last(['Revenues', 'b2', 'q2', 43543 * K], ['Revenues', 'b2', 'h1', 43543 * K]), LATER, 'nor does one that gives the amount for two periods');
  assert.equal(last(['Revenues', 'b2', 'q2', -43543 * K]), LATER, 'nor the amount with the other sign');
  assert.equal(last(['Revenues', 'b2', 'q2', 43543 * K], ['Revenues', 'b3', 'q2', 43544 * K]), LATER, 'the newest filing has it');
  // Nine months behind a fourth quarter: the same; the year's own filing with other nine months stays another version of the books.
  const q4 = () => derived('q4', 227 * M, [['k', 'year', 1096 * M], ['a3', 'm9', 869 * M]], M), nine = (...rows) => after([q4()], facts(['Revenues', 'k', 'year', 1096 * M], ['Revenues', 'a3', 'm9', 869 * M], ...rows))[0];
  assert.deepEqual([nine(['Revenues', 'b2', 'm9', 850 * M]), nine(['Revenues', 'b2', 'm9', 850 * M], ['Revenues', 'b3', 'm9', 869 * M]), nine(['Revenues', 'k', 'm9', 850 * M], ['Revenues', 'b3', 'm9', 869 * M])], [LATER, 227 * M, TWO_BASES]);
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
  assert.deepEqual(after([n3, n1], facts(...own, ['Revenues', 'b3', 'n9', 2490 * M])), [1000 * M, SUM], 'an empty quarter between them is added with its filed amount');
  assert.deepEqual(after([n3, n1], facts(...own, ['Revenues', 'b3', 'n9', 4893 * M])), [1000 * M, 1912 * M], 'and they add up');
  assert.deepEqual(after([n3, n1], facts(own[1], own[2], ['Revenues', 'b3', 'n9', 2490 * M])), [1000 * M, 1912 * M], 'no filing gives an amount for the empty quarter and nothing else speaks against the first');
});

test('an empty quarter does not end the check of a sum (OPKO 2026: -51.017 stood beside an empty quarter of -6.972, the later half year is -50.033)', () => {
  const op = 'OperatingIncomeLoss', cells = [printed('n3', 'b3', -31409 * K, op), printed('n1', 'b1', -51017 * K, op)], own = [[op, 'b1', 'n1', -51017 * K], [op, 'b2', 'nh', -57987 * K], [op, 'b2', 'n2', -6972 * K], [op, 'b3', 'n3', -31409 * K]];
  const at = (n9, ...more) => after(cells, facts(...own, [op, 'b3', 'n9', n9 * K], ...more), 'operatingIncome');
  assert.deepEqual(at(-81442), [-31409 * K, SUM]);
  assert.deepEqual(at(-89398), [-31409 * K, -51017 * K], 'they add up');
  assert.deepEqual(at(-81442, [op, 'b3', 'n2', 984 * K]), [-31409 * K, -51017 * K], 'the newer amount of the empty quarter explains the sum');
  assert.deepEqual(at(-75454), [-31409 * K, -51017 * K], 'so does its sign');
});

test('an empty quarter is also tried with the half year less the newest quarter of one report: the amount filed for it directly can be outdated (Kinetik 2024)', () => {
  const at = (...more) => after([printed('n2', 'b2', 37192 * K)], facts(['Revenues', 'b2', 'n2', 37192 * K], ['Revenues', 'b1', 'n1', 233559 * K], ['Revenues', 'b3', 'nh', 48742 * K], ...more));
  assert.deepEqual([at(['Revenues', 'b3', 'n2', 37192 * K]), at()], [[37192 * K], [SUM]], 'not given again: it may be the one that moved');
  // The nine months of a report after that one, which itself repeats neither.
  const nine = [printed('n3', 'b3', 25763 * K), printed('n2', 'b2', 37192 * K)], sums = [['Revenues', 'b1', 'n1', 233559 * K], ['Revenues', 'b2', 'n2', 37192 * K], ['Revenues', 'b3', 'n3', 25763 * K], ['Revenues', 'b3', 'n9', 74505 * K]];
  const half = (nh, by = 'b2') => after(nine, facts(...sums, ['Revenues', by, 'nh', nh * K]));
  assert.deepEqual([half(48742), after(nine, facts(...sums)), half(48742, 'a3'), half(58742)], [[25763 * K, 37192 * K], [25763 * K, SUM], [25763 * K, SUM], [25763 * K, SUM]], 'only from one and the same report, and only when it fits');
  assert.deepEqual(after([printed('n3', 'b3', 100 * M), printed('n1', 'b1', 200 * M)], facts(['Revenues', 'b1', 'n1', 200 * M], ['Revenues', 'b2', 'n2', 300 * M], ['Revenues', 'b3', 'n3', 100 * M], ['Revenues', 'b3', 'n9', 500 * M])), [100 * M, SUM], 'a half year is no quarter: it would always fit');
  assert.deepEqual(after([printed('n2', 'b2', 300 * M)], facts(['Revenues', 'b2', 'n2', 300 * M], ['Revenues', 'b2', 'nh', 500 * M], ['Revenues', 'b3', 'nh', 550 * M])), [300 * M], 'it takes a contradiction back and never makes one: either quarter may have moved');
  // Without an empty quarter among them nobody can say which one moved.
  const two = [printed('n2', 'b2', 37192 * K), printed('n1', 'b1', 233559 * K)], own = [['Revenues', 'b2', 'n2', 37192 * K], ['Revenues', 'b1', 'n1', 233559 * K], ['Revenues', 'b3', 'nh', 48742 * K], ['Revenues', 'b3', 'n2', 37192 * K]];
  assert.deepEqual([after(two, facts(...own)), after(two, facts(...own, ['Revenues', 'b3', 'n1', 233559 * K]))], [[37192 * K, SUM], [SUM, SUM]]);
});

test('no filing gives the empty quarter: the report of the quarter repeats an amount of the year before that a later filing contradicts (AnaptysBio 2026)', () => {
  const op = 'OperatingIncomeLoss', cells = [printed('n1', 'b1', -34637 * K, op), printed('q1', 'a1', -27539 * K, op)];
  const own = [[op, 'b1', 'n1', -34637 * K], [op, 'a1', 'q1', -27539 * K], [op, 'a2', 'q2', -26170 * K], [op, 'b3', 'nh', 32322 * K]], again = [op, 'b1', 'q1', -27539 * K], anew = [op, 'b3', 'h1', 43469 * K];
  const at = (...more) => after(cells, facts(...own, ...more), 'operatingIncome');
  assert.deepEqual(at(again, anew), [SUM, SUM]);
  assert.deepEqual(at(again, [op, 'b3', 'h1', -53709 * K]), [-34637 * K, -27539 * K], 'the year before still adds up');
  assert.deepEqual(at(anew), [-34637 * K, SUM], 'its own report does not repeat the old amount');
  assert.deepEqual(at([op, 'b1', 'q1', -20 * M], anew), [-34637 * K, LATER], 'its own report already stands on the new books');
  assert.deepEqual(at(again, [op, 'b1', 'h1', 43469 * K]), [-34637 * K, SUM], 'its own report gives the new half year as well');
  assert.deepEqual(after(cells, facts(...own.slice(1), again, [op, 'b1', 'h1', 43469 * K]), 'operatingIncome'), [-34637 * K, SUM], 'also where its quarter is only printed');
  const winter = after([cells[0], printed('q4', 'k', 9000 * K, op)], facts(...own, [op, 'k', 'q4', 9000 * K], [op, 'b1', 'q4', 9000 * K], [op, 'a3', 'q3', 1000 * K], [op, 'b3', 'year', 70000 * K]), 'operatingIncome');
  assert.deepEqual(winter, [-34637 * K, SUM], 'only the quarter a year before says on which books the report stands');
  assert.deepEqual(at(again, anew, [op, 'b3', 'n1', -34637 * K]), [-34637 * K, SUM], 'a filing since then repeats the quarter (BitMine)');
  assert.deepEqual(at(again, anew, [op, 'b2', 'n2', 66959 * K]), [-34637 * K, SUM], 'with an amount for the empty quarter the sum itself decides, and it fits');
});

test('a filing that repeats the amount under another concept of the same line disputes nothing (Ensign, Bel Fuse)', () => {
  const fee = 'RevenueFromContractWithCustomerExcludingAssessedTax', q = printed('q1', 'a1', 1173041 * K, fee), own = [fee, 'a1', 'q1', 1173041 * K], later = [fee, 'b1', 'q1', 1167040 * K];
  const rev = (...more) => after([q], facts(own, later, ...more));
  assert.deepEqual([rev(['Revenues', 'b1', 'q1', 1173041 * K]), rev(), rev(['Revenues', 'b2', 'q1', 1173041 * K]), rev(['Revenues', 'b1', 'q1', 1174041 * K]), rev(['CostOfRevenue', 'b1', 'q1', 1173041 * K])], [[1173041 * K], [LATER], [LATER], [LATER], [LATER]]);
  const q4 = derived('q4', 1132252 * K, [['k', 'year', 4260485 * K], ['a3', 'm9', 3128233 * K]], 0, fee), parts = [[fee, 'k', 'year', 4260485 * K], [fee, 'a3', 'm9', 3128233 * K], [fee, 'b1', 'year', 4237525 * K]];
  assert.deepEqual([after([q4], facts(...parts, ['Revenues', 'b1', 'year', 4260485 * K])), after([q4], facts(...parts))], [[1132252 * K], [LATER]]);
  const half = [own, [fee, 'a2', 'h1', 2388454 * K], [fee, 'a2', 'q2', 1221414 * K]], sum = (h1, q2 = 1227769) => after([q], facts(...half, ['Revenues', 'a2', 'h1', h1 * K], ['Revenues', 'a2', 'q2', q2 * K]));
  assert.deepEqual([sum(2400810), sum(2411810), sum(2400810, 1221414), after([q], facts(...half))], [[1173041 * K], [SUM], [SUM], [SUM]], 'the half year less its last quarter repeats it');
  assert.deepEqual([after([q4], facts(...parts.slice(0, 2), [fee, 'a1', 'q1', 1010172 * K], [fee, 'a2', 'q2', 1036285 * K], [fee, 'a3', 'q3', 1081776 * K], [fee, 'b1', 'q4', 1126474 * K], ['Revenues', 'b1', 'year', 4260485 * K]))], [[LATER]], 'a new amount for the quarter itself still counts');
  const common = 'NetIncomeLossAvailableToCommonStockholdersBasic', p = printed('q1', 'a1', 17874 * K, common), f = [[common, 'a1', 'q1', 17874 * K], [common, 'b2', 'h1', 45115 * K], [common, 'b2', 'q2', 26793 * K]];
  const net = (...more) => after([p], facts(...f, ...more), 'netIncome');
  assert.deepEqual([net(['NetIncomeLoss', 'b2', 'q1', 17874 * K]), net(), net(['ProfitLoss', 'b2', 'q1', 17874 * K])], [[17874 * K], [SUM], [SUM]], 'the profit of all holders is another line');
});

test('only the last filing on a period counts: older quarters fit to the corrected nine months (AeroVironment)', () => {
  const cells = [printed('n2', 'b2', -30 * M), printed('n1', 'b1', -69 * M)], own = [['Revenues', 'b1', 'n1', -69 * M], ['Revenues', 'b2', 'n2', -30 * M], ['Revenues', 'a3', 'nh', -190 * M]], first = REPORTS.concat({ accn: 'c', filed: '2026-12-01' });
  assert.deepEqual([after(cells, facts(...own, ['Revenues', 'b3', 'nh', -150 * M])), withoutContradicted({ status: 'ok', currency: 'USD', quarters: cells.map((c) => ({ end: c.end, revenue: c })) }, facts(...own, ['Revenues', 'b3', 'nh', -150 * M], ['Revenues', 'c', 'nh', -99 * M]), first, ['revenue']).quarters.map((q) => q.revenue.value)], [[SUM, SUM], [-30 * M, -69 * M]]);
});

test('what does not count against a quarter: half the rougher unit, one filing with a period twice, an outdated sum, a sum with a hole; a newer version of a part does', () => {
  const own = ['Revenues', 'b1', 'n1', 1000123 * K], again = (v) => after([printed('n1', 'b1', 1000123 * K)], facts(own, ['Revenues', 'b3', 'n1', v]))[0];
  assert.deepEqual([again(1000 * M), again(1001 * M), again(1000124 * K), again(1000523 * K)], [1000123 * K, LATER, LATER, LATER], 'in whole millions the same; in thousands the smallest correction counts, however small its share is');
  const q4 = derived('q4', 227 * M, [['k', 'year', 1096 * M], ['a3', 'm9', 869 * M]], M), parts = [['Revenues', 'k', 'year', 1096 * M], ['Revenues', 'a3', 'm9', 869 * M]];
  assert.deepEqual(after([q4], facts(...parts, ['Revenues', 'a3', 'm9', 850 * M])), [227 * M], 'its own second version of the period');
  assert.deepEqual(after([q4], facts(...parts, ['Revenues', 'b3', 'm9', 850 * M])), [LATER], 'a newer filing gives the nine months anew');
  assert.deepEqual(after([printed('n2', 'b3', 250 * M), printed('n1', 'b3', 150 * M)], facts(['Revenues', 'b3', 'n2', 250 * M], ['Revenues', 'b3', 'n1', 150 * M], ['Revenues', 'b2', 'nh', 500 * M])), [250 * M, 150 * M], 'the half year is older than both quarters');
  const three = [['Revenues', 'b1', 'n1', 200 * M], ['Revenues', 'b2', 'n2', 300 * M], ['Revenues', 'b3', 'n3', 100 * M], ['Revenues', 'b3', 'n9', 600 * M]];
  assert.deepEqual(after([printed('n3', 'b3', 100 * M), printed('n2', 'b2', 300 * M)], facts(...three)), [100 * M, 300 * M], 'the first quarter is missing');
  assert.deepEqual(after([printed('n1', 'b1', 200 * M)], facts(...three, ['Revenues', 'b3', 'n2', 300 * M])), [200 * M], 'only the newest quarter is taken off the nine months, not the second');
  assert.deepEqual(after([printed('q3', 'a3', 100 * M), printed('q2', 'a2', 300 * M), printed('q1', 'a1', 200 * M)], facts(['Revenues', 'a1', 'q1', 200 * M], ['Revenues', 'a2', 'q2', 300 * M], ['Revenues', 'a3', 'q3', 100 * M], ['Revenues', 'a3', 'm9', 600 * M], ['Revenues', 'b3', 'q3', 50 * M])), [LATER, 300 * M, 200 * M], 'and only as the same filing gives it');
});

test('a whole year is looked at too: four quarters against the year of the annual report, which disputes no figure of its own (Honeywell)', () => {
  const four = [['q4', 'k', 400], ['q3', 'a3', 300], ['q2', 'a2', 200], ['q1', 'a1', 100]], cells = () => four.map(([p, accn, v]) => printed(p, accn, v * M)), own = four.map(([p, accn, v]) => ['Revenues', accn, p, v * M]);
  const at = (accn, year) => after(cells(), facts(...own, ['Revenues', accn, 'year', year * M]));
  assert.deepEqual([at('b1', 1000), at('b1', 900)], [[400 * M, 300 * M, 200 * M, 100 * M], [SUM, SUM, SUM, SUM]]);
  assert.deepEqual(at('k', 900), [400 * M, SUM, SUM, SUM], 'the quarter of the annual report itself stands');
  assert.deepEqual(after(cells(), facts(...own.slice(1), ['Revenues', 'k', 'year', 900 * M])), [400 * M, SUM, SUM, SUM], 'also where it is only printed');
});

test('dates up to three days apart are one quarter; a zero under two periods is no slip of a date; a filing of the same day is no later one', () => {
  const q = printed('n1', 'b1', 848 * M), own = ['Revenues', 'b1', 'n1', 848 * M], shifted = (end) => { const f = facts(own, ['Revenues', 'b3', 'n1', 188 * M]); f.facts['us-gaap'].Revenues.units.USD[1].end = end; return after([q], f); };
  assert.deepEqual(['2026-03-28', '2026-03-27'].map(shifted), [[LATER], [848 * M]]);
  assert.deepEqual(after([q], facts(own, ['Revenues', 'b3', 'n1', 0], ['Revenues', 'b3', 'n3', 0])), [LATER]);
  const day = (filed) => withoutContradicted({ status: 'ok', currency: 'USD', quarters: [{ end: q.end, revenue: q }] }, facts(own, ['Revenues', 'x', 'n1', 188 * M]), [...REPORTS, { accn: 'x', filed }], ['revenue']).quarters[0].revenue;
  assert.deepEqual([day('2026-05-04').value, day('2026-05-05').reason], [848 * M, LATER]);
});

test('a sum that misses by more than the rounding of its parts is a correction, however small its share is (SSR Mining 2026: 300.381 and 191.676, the half year is 492.131)', () => {
  const at = (nh) => after([printed('n2', 'b2', 191676 * K), printed('n1', 'b1', 300381 * K)], facts(['Revenues', 'b2', 'n2', 191676 * K], ['Revenues', 'b1', 'n1', 300381 * K], ['Revenues', 'b3', 'nh', nh * K]));
  assert.deepEqual([at(492057), at(492060), at(492131)], [[191676 * K, 300381 * K], [191676 * K, 300381 * K], [SUM, SUM]]);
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

test('a figure its own statement does not prove still counts in the sums of its neighbours (BXP 2025: 61.177, 88.977 and -121.712 make 28.442, the nine months are 28.450)', () => {
  const NI = 'NetIncomeLoss', shown = [['q1', 'a1', 61177], ['q2', 'a2', 88977], ['q3', 'a3', -121712]].map(([p, accn, v]) => printed(p, accn, v * K, NI)), why = 'end-of-costs-not-on-statement';
  const filed = facts([NI, 'a1', 'q1', 61177 * K], [NI, 'a2', 'q2', 88977 * K], [NI, 'a2', 'h1', 150161 * K], [NI, 'a3', 'q3', -121712 * K], [NI, 'a3', 'm9', 28450 * K], [NI, 'b1', 'q1', 61177 * K], [NI, 'b2', 'q2', 88977 * K], [NI, 'b2', 'h1', 150161 * K], [NI, 'b3', 'q3', -121712 * K], [NI, 'b3', 'm9', 28450 * K]);
  const refused = (i) => shown.map((c, j) => (i === j ? { value: null, reason: why, end: c.end, held: c } : c));
  assert.deepEqual(after(shown, filed, 'netIncome'), [SUM, SUM, -121712 * K], 'the third quarter is filed again unchanged a year later');
  assert.deepEqual([0, 1, 2].map((i) => after(refused(i), filed, 'netIncome')), [[why, SUM, -121712 * K], [SUM, why, -121712 * K], [SUM, SUM, why]], 'left out, its place is filled with 61.184, the half year less the newest quarter, and the neighbour would stand');
});

test('a record without figures, without quarters or without a contradiction is given back as it is', () => {
  for (const r of [{ status: 'files-20-F' }, { status: 'ok', quarters: [] }, { status: 'ok', currency: 'USD', quarters: [{ end: '2026-06-30', revenue: { value: null, reason: 'x' } }] }]) assert.equal(withoutContradicted(r, null, REPORTS, ['revenue']), r);
});
