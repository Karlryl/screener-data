'use strict';
// W17 step 7: dividend per share of four quarters. Reads the config, writes nothing.
const assert = require('node:assert/strict');
const { dividendsOf, noRoomForSpecial } = require('../lib/official-dividends.js');
const MARKS = require('../configs/official-special-dividends.json');

let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (error) { failed++; console.error('FAIL ' + name + '\n  ' + error.message.split('\n').slice(0, 8).join('\n  ')); } };

// Fiscal year = calendar year; newest quarter 2026-Q3.
const Q = { a: ['2025-10-01', '2025-12-31'], b: ['2026-01-01', '2026-03-31'], c: ['2026-04-01', '2026-06-30'], d: ['2026-07-01', '2026-09-30'], a1: ['2025-01-01', '2025-03-31'], a2: ['2025-04-01', '2025-06-30'], a3: ['2025-07-01', '2025-09-30'], nine25: ['2025-01-01', '2025-09-30'], year25: ['2025-01-01', '2025-12-31'], half26: ['2026-01-01', '2026-06-30'], nine26: ['2026-01-01', '2026-09-30'] };
const quarters = ['d', 'c', 'b', 'a', 'a3'].map((k) => ({ end: Q[k][1], revenue: { start: Q[k][0], end: Q[k][1], value: 1 }, dilutedShares: { value: 100 } }));
const fact = (k, val, more) => ({ start: Q[k][0], end: Q[k][1], val, form: k === 'year25' ? '10-K' : '10-Q', filed: k.includes('25') || /^a/.test(k) ? '2026-02-20' : '2026-11-01', accn: 'acc-' + k, ...more });
const facts = (rows, concept = 'CommonStockDividendsPerShareDeclared', unit = 'USD/shares') => ({ facts: { 'us-gaap': { [concept]: { units: { [unit]: rows } } } } });
const plain = () => [fact('year25', 1), fact('nine25', 0.75), fact('b', 0.26), fact('c', 0.26), fact('d', 0.26), fact('nine26', 0.78)];
const run = (rows, more) => dividendsOf({ facts: facts(rows), quarters, currency: 'USD', listing: {}, asOf: '2026-12-19', ...more });
const reason = (cell, code) => { assert.equal(cell.value, null); assert.equal(cell.reason, code); };

test('printed quarters and the fourth quarter as year minus nine months', () => {
  const d = run(plain());
  assert.deepEqual([d.declaredTtm.value, d.declaredTtm.start, d.declaredTtm.end, d.regularTtm.value], [1.03, '2025-10-01', '2026-09-30', 1.03]);
  assert.deepEqual(d.declaredTtm.quarters.map((q) => q.derivation), ['reported-3M', 'reported-3M', 'reported-3M', 'cumulative-difference']);
  reason(d.specialTtm, 'none-marked-and-quarters-even');
  reason(d.paidTtm, 'not-in-companyfacts');
});
test('the fourth quarter also comes from the year minus three single quarters', () => assert.equal(run([...plain().filter((r) => r.accn !== 'acc-nine25'), fact('a1', 0.25), fact('a2', 0.25), fact('a3', 0.25)]).declaredTtm.value, 1.03));
test('a missing quarter leaves the sum empty, never smaller', () => {
  reason(run(plain().filter((r) => !['acc-c', 'acc-nine26'].includes(r.accn))).declaredTtm, 'quarter-2:quarter-missing');
  reason(run(plain().filter((r) => r.accn !== 'acc-year25')).declaredTtm, 'quarter-4:quarter-missing');
  reason(run(plain().filter((r) => r.accn !== 'acc-year25')).regularTtm, 'declared:quarter-4:quarter-missing');
  reason(run([]).declaredTtm, 'not-in-companyfacts');
});
test('two amounts for one period, and quarters that do not add up, are empty', () => {
  reason(run([...plain(), fact('c', 0.13, { filed: '2026-11-02' })]).declaredTtm, 'quarter-2:two-amounts-for-one-period');
  reason(run(plain().map((r) => (r.accn === 'acc-nine26' ? { ...r, val: 0.9 } : r))).declaredTtm, 'quarter-1:quarters-do-not-add-up');
  reason(run(plain().map((r) => (r.accn === 'acc-nine25' ? { ...r, val: 1.2 } : r))).declaredTtm, 'quarter-4:negative');
  reason(run(plain().map((r) => (r.accn === 'acc-nine25' ? { ...r, val: 0.9996 } : r))).declaredTtm, 'quarter-4:remainder-too-small');
});
test('a cumulative period that only repeats the rate of one quarter is not read as a sum', () => {
  // Helmerich & Payne: 0.25 for three, six, nine and twelve months. That is not one payment and three quarters of zero.
  const h = [fact('year25', 0.25), fact('nine25', 0.25), fact('b', 0.25), fact('half26', 0.25), fact('nine26', 0.25)];
  reason(run(h).declaredTtm, 'quarter-1:cumulative-figure-did-not-grow');
  // Granite: single quarters are printed as well, the nine months repeat the last one; the year is a sum.
  const g = [fact('year25', 0.52), fact('nine25', 0.13), fact('a1', 0.13), fact('a2', 0.13), fact('a3', 0.13), fact('b', 0.13), fact('c', 0.13), fact('half26', 0.13), fact('d', 0.13), fact('nine26', 0.13)];
  assert.equal(run(g).declaredTtm.value, 0.52);
  // Without the first quarters of the year before, the fourth one is unknown and not 0.39.
  reason(run(g.filter((r) => r.accn !== 'acc-a1')).declaredTtm, 'quarter-4:quarter-missing');
});
test('a remainder far below the quarters on both sides of it is not trusted', () => {
  // La-Z-Boy: the tagged year holds less than its quarters, the remainder is 0.08 between two quarters of 0.24.
  const l = [fact('year25', 0.76), fact('nine25', 0.68), fact('a3', 0.24), fact('b', 0.24), fact('c', 0.24), fact('d', 0.24)];
  reason(run(l).declaredTtm, 'quarter-4:remainder-below-both-neighbours');
  // A firm that raised its dividend from 0.08 has a low quarter before it as well.
  assert.equal(run(l.map((r) => (r.accn === 'acc-a3' ? { ...r, val: 0.08 } : r))).declaredTtm.value, 0.8);
});
test('a quarter without a dividend is 0 when it is printed, or when the sum before it is more than one payment', () => {
  const n = [fact('year25', 1.12), fact('nine25', 1.12), fact('a3', 0.28), fact('b', 0.6), fact('c', 0.3), fact('d', 0.3), fact('nine26', 1.2)];
  assert.deepEqual([run(n).declaredTtm.value, run(n).declaredTtm.quarters[3].value], [1.2, 0]);
  assert.equal(run([fact('year25', 0), fact('nine25', 0), fact('b', 0), fact('c', 0), fact('d', 0)]).declaredTtm.value, 0);
});
test('a report filed after the data day, another form and another currency are not used', () => {
  reason(run(plain().map((r) => (/-(d|nine26)$/.test(r.accn) ? { ...r, filed: '2026-12-20' } : r))).declaredTtm, 'quarter-1:quarter-missing');
  reason(run(plain().map((r) => ({ ...r, form: '8-K' }))).declaredTtm, 'not-in-companyfacts');
  reason(run(plain(), { currency: 'CAD' }).declaredTtm, 'not-in-companyfacts');
});
test('a rise that no later quarter confirms is not regular in a firm whose dividend fell before', () => {
  // Apple Hospitality and Lamar pay a special at the end of the year: it is followed by a lower amount.
  const older = [['2025-07-01', '2025-09-30'], ['2025-04-01', '2025-06-30'], ['2025-01-01', '2025-03-31'], ['2024-10-01', '2024-12-31'], ['2024-07-01', '2024-09-30']];
  const long = [...quarters.slice(0, 4), ...older.map(([start, end]) => ({ end, revenue: { start, end, value: 1 }, dilutedShares: { value: 100 } }))];
  const paid = (amounts) => [...['d', 'c', 'b', 'a'].map((k) => Q[k]), ...older].map(([start, end], i) => ({ start, end, val: amounts[i], form: '10-Q', filed: '2026-11-01', accn: 'q' + i })).filter((r) => r.val !== undefined);
  const regular = (amounts) => run(paid(amounts), { quarters: long }).regularTtm;
  reason(regular([0.29, 0.24, 0.24, 0.24, 0.24, 0.24, 0.24, 0.29]), 'special-not-excluded');
  reason(regular([0.29, 0.24, 0.24, 0.24, 0.24, 0.24, 0.29, 0.24, 0.24]), 'special-not-excluded');
  assert.equal(regular([0.29, 0.24, 0.24, 0.24, 0.24, 0.24, 0.23, 0.23, 0.23]).value, 1.01);
  assert.equal(regular([0.24, 0.24, 0.24, 0.24, 0.24, 0.24, 0.29, 0.24, 0.24]).value, 0.96);
  // A quarter in between that is unknown is not a fall, and does not hide one.
  assert.equal(regular([0.29, 0.24, 0.24, 0.24, undefined, 0.24, 0.24, 0.24, 0.24]).value, 1.01);
  reason(regular([0.29, 0.24, 0.24, 0.24, undefined, 0.3, 0.24, 0.24, 0.24]), 'special-not-excluded');
});
test('bounds: a period 19 days off, a small remainder, a sum off by three cents, a last step of 30 percent, a split of 3 for 2', () => {
  reason(run([...plain().filter((r) => !/-(d|nine26)$/.test(r.accn)), fact('d', 0.26, { start: '2026-07-20' })]).declaredTtm, 'quarter-1:quarter-missing');
  reason(run(plain().map((r) => (r.accn === 'acc-nine25' ? { ...r, val: 0.99 } : r))).declaredTtm, 'quarter-4:remainder-too-small');
  reason(run(plain().map((r) => (r.accn === 'acc-nine26' ? { ...r, val: 0.81 } : r))).declaredTtm, 'quarter-1:quarters-do-not-add-up');
  assert.equal(noRoomForSpecial([1.3, 1, 1, 1]), false); assert.equal(noRoomForSpecial([1.25, 1, 1, 1]), true);
  reason(run(plain(), { quarters: quarters.map((q, i) => ({ ...q, dilutedShares: { value: i < 2 ? 150 : 100 } })) }).declaredTtm, 'shares-split-or-count-jumped');
});
test('the same amount in two filings names the newer one', () => {
  for (const rows of [[fact('c', 0.26), fact('c', 0.26, { filed: '2026-11-02', accn: 'newer' })], [fact('c', 0.26, { filed: '2026-11-02', accn: 'newer' }), fact('c', 0.26)]])
    assert.deepEqual(run([...plain().filter((r) => r.accn !== 'acc-c'), ...rows]).declaredTtm.quarters[1].accns, ['newer']);
});
test('a split in or after the four quarters empties everything', () => {
  const split = quarters.map((q, i) => ({ ...q, dilutedShares: { value: i < 2 ? 200 : 100 } }));
  reason(run(plain(), { quarters: split }).declaredTtm, 'shares-split-or-count-jumped');
  reason(run(plain(), { listing: { reason: 'corporate-action-after-count:split-in-8-K' } }).regularTtm, 'declared:shares-split-or-count-jumped');
});
test('a quarter without figures begins after the one before it; a gap stops the sum', () => {
  const bare = quarters.map((q, i) => (i === 1 ? { end: q.end } : q));
  assert.equal(run(plain(), { quarters: bare }).declaredTtm.value, 1.03);
  reason(run(plain(), { quarters: [quarters[0], quarters[2], quarters[3], quarters[4]] }).declaredTtm, 'quarters-do-not-adjoin');
  reason(run(plain(), { quarters: quarters.slice(0, 3) }).declaredTtm, 'fewer-than-four-quarters');
});
test('a yearly rate on every quarter is no paid dividend (AAON), a special beside even quarters is one', () => {
  const paid = (amounts, declared = 0.1) => { const rows = (values) => ['d', 'c', 'b', 'a'].map((k, i) => ({ start: Q[k][0], end: Q[k][1], val: values[i], form: '10-Q', filed: '2026-11-01', accn: 'q' + i })); return dividendsOf({ facts: { facts: { 'us-gaap': { CommonStockDividendsPerShareDeclared: { units: { 'USD/shares': rows(Array(4).fill(declared)) } }, CommonStockDividendsPerShareCashPaid: { units: { 'USD/shares': rows(amounts) } } } } }, quarters, currency: 'USD', listing: {}, asOf: '2026-12-19' }); };
  reason(paid([0.4, 0.4, 0.4, 0.4]).paidTtm, 'each-quarter-shows-the-declared-year'); assert.equal(paid([0.4, 0.4, 0.4, 0.4]).regularTtm.value, 0.4);
  reason(paid([0.4, 0, 0.4, 0]).paidTtm, 'each-quarter-shows-the-declared-year');
  assert.equal(paid([0.4, 0.1, 0.1, 0.1]).paidTtm.value, 0.7); assert.equal(paid([0.4, 0, 0, 0]).paidTtm.value, 0.4); assert.equal(paid([0.1, 0.1, 0.1, 0.1]).paidTtm.value, 0.4);
  // Small amounts: a cent a year is not a quarter of a cent.
  assert.equal(paid([0.001, 0.001, 0.001, 0.001], 0.001).paidTtm.value, 0.004);
});
test('a jump of the share count by 5 for 4 is a split, and it empties the paid dividend too', () => {
  const split = quarters.map((q, i) => ({ ...q, dilutedShares: { value: i < 2 ? 125 : 100 } }));
  reason(run(plain(), { quarters: split }).declaredTtm, 'shares-split-or-count-jumped');
  reason(run([], { quarters: split, facts: facts(plain(), 'CommonStockDividendsPerShareCashPaid') }).paidTtm, 'shares-split-or-count-jumped');
});
test('paid is its own figure and never stands in for declared', () => {
  const d = run([], { facts: facts(plain(), 'CommonStockDividendsPerShareCashPaid') });
  assert.equal(d.paidTtm.value, 1.03);
  reason(d.declaredTtm, 'not-in-companyfacts'); reason(d.regularTtm, 'declared:not-in-companyfacts');
});
test('amounts that leave room for a special dividend', () => {
  for (const even of [[1, 1, 1, 1], [1.1, 1, 1, 1], [4, 4, 3, 3], [0.9, 0.8, 0.7, 0.6].map((x) => x + 1), [0.5, 1, 1, 1], [0, 0, 0, 0]]) assert.equal(noRoomForSpecial(even), true, even.join());
  // newest far higher; peak in the middle; oldest higher; fall after a rise; a quarter without a dividend
  for (const odd of [[1.4, 1, 1, 1], [1, 1, 5, 1], [1, 1, 1, 5], [1, 1.5, 1, 1], [1, 0, 1, 0], [0, 0, 1, 0]]) assert.equal(noRoomForSpecial(odd), false, odd.join());
});
test('uneven quarters keep the total and leave the regular dividend empty', () => {
  const d = run(plain().map((r) => (r.accn === 'acc-b' ? { ...r, val: 2.06 } : r.accn === 'acc-nine26' ? { ...r, val: 2.58 } : r)));
  assert.equal(d.declaredTtm.value, 2.83); reason(d.regularTtm, 'special-not-excluded'); reason(d.specialTtm, 'special-not-excluded');
  const mark = { amount: 1.8, declaredBy: '2026-03-31', accn: 'acc-b' };
  const m = run(plain().map((r) => (r.accn === 'acc-b' ? { ...r, val: 2.06 } : r.accn === 'acc-nine26' ? { ...r, val: 2.58 } : r)), { marks: [mark] });
  assert.deepEqual([m.specialTtm.value, m.regularTtm.value], [1.8, 1.03]);
  reason(run(plain(), { marks: [{ ...mark, amount: 0.26 }] }).regularTtm, 'mark-does-not-fit-the-quarters');
  reason(run(plain(), { marks: [{ ...mark, amount: 5 }] }).regularTtm, 'mark-does-not-fit-the-quarters');
  assert.equal(run(plain(), { marks: [{ ...mark, declaredBy: '2025-06-30' }] }).regularTtm.value, 1.03);
});
test('a firm whose whole dividend is marked as special is not trusted', () => reason(run(plain(), { marks: ['2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30'].map((declaredBy, i) => ({ amount: i ? 0.26 : 0.25, declaredBy, accn: 'x' })) }).regularTtm, 'mark-does-not-fit-the-quarters'));
test('the list of marked special dividends is complete and dated, and its amounts are those read in the filings', () => {
  const all = Object.values(MARKS.entries).flat();
  assert.deepEqual(all.filter((m) => m.variable).map((m) => [m.ticker, m.amount]), [['FCX', undefined]]);
  assert.deepEqual(all.filter((m) => !m.variable).map((m) => [m.ticker, m.amount, m.declaredBy, m.accn]), [['IBP', 1.8, '2026-03-31', '0001580905-26-000028']]);
  for (const [cik, list] of Object.entries(MARKS.entries)) for (const m of list) { assert.match(cik, /^\d{10}$/); assert.ok(m.source, cik); if (!m.variable) assert.ok(m.amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(m.declaredBy) && /^\d{10}-\d{2}-\d{6}$/.test(m.accn), cik); }
});

console.log(`official-dividends: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
