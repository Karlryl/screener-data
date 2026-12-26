'use strict';
// Tests of lib/sec-single-quarters.js, ported with the derivation from pull request 85 (tests/sec-quarter-fill.test.js and
// tests/sec-quarter-fill-r2.test.js there). Every test that judges the derivation alone is taken over word for word. Left out are
// those that need the vendor fill or its store (they belong to pull request 85). `fillOf` asked the vendor fill there; here it
// gives what the derivation itself says for the first quarter after the known ones: a figure, or null when that quarter is open.
const test = require('node:test'), assert = require('node:assert/strict');
const P = require('../lib/sec-single-quarters.js');
const { pitSingleQuarters } = P;

const f = (start, end, val, filed, form = '10-Q', accn = 'test') => ({ start, end, val, filed, form, accn });
const fact = (start, end, val, filed, form = '10-Q', accn = 'a') => ({ start, end, val, filed, form, accn });
const snapshot = (ends = ['2026-03-31'], _values, asOf = '2026-11-11') => ({ newest: ends[0], asOf });
const fillOf = (s, facts) => {
  const q = pitSingleQuarters(facts, { asOf: s.asOf }).filter((x) => x.end > s.newest).pop();
  return !q || q.derivation === 'restatement-conflict' ? null : q.val;
};
const hist = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2025-10-01', '2025-12-31', 100, '2026-02-01', '10-K'), f('2025-04-01', '2025-06-30', 100, '2025-08-01')];
const direct = f('2026-04-01', '2026-06-30', 150, '2026-08-01');
const both = (xs) => [xs, [...xs].reverse()];
const perms = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => perms(a.filter((_, j) => j !== i)).map((p) => [x, ...p])));
const d100 = f('2026-04-01', '2026-06-30', 100, '2026-08-01');
const fillsAll = (sets, s = snapshot()) => sets.map((xs) => fillOf(s, [...hist, ...xs]));
const shiftYear = [f('2024-10-01', '2024-12-31', 80, '2025-02-03', '10-K'), f('2025-01-01', '2025-03-31', 100, '2025-05-01'),
  f('2025-04-01', '2025-06-30', 100, '2025-08-01'), f('2025-07-01', '2025-09-30', 100, '2025-11-03'), f('2025-01-01', '2025-12-31', 400, '2026-02-02', '10-K')];
const q4Of = (facts, asOf) => P.pitSingleQuarters(facts, { asOf }).find((q) => q.end === '2025-12-31');

test('single quarters: reported three months win over a cumulative difference', () => {
  const q = pitSingleQuarters([fact('2026-01-01', '2026-06-30', 250, '2026-07-31'), fact('2026-04-01', '2026-06-30', 150, '2026-07-31'), fact('2026-01-01', '2026-03-31', 100, '2026-05-01')]);
  assert.deepEqual(q.map(x => [x.end, x.val, x.derivation]), [['2026-06-30', 150, 'reported-3M'], ['2026-03-31', 100, 'reported-3M']]);
  // Codex R2 on #85 (P1-1): when the cumulative difference contradicts the reported quarter (300 - 100 = 200, not 150) the end stays open.
  const bad = pitSingleQuarters([fact('2026-01-01', '2026-06-30', 300, '2026-07-31'), fact('2026-04-01', '2026-06-30', 150, '2026-07-31'), fact('2026-01-01', '2026-03-31', 100, '2026-05-01')]);
  assert.equal(bad.find(x => x.end === '2026-06-30').derivation, 'restatement-conflict');
});

test('single quarters: cumulative minus the earlier cumulative with the same start says so', () => {
  const q = pitSingleQuarters([fact('2026-01-01', '2026-06-30', 300, '2026-09-21'), fact('2026-01-01', '2026-03-31', 100, '2026-05-01')]);
  assert.deepEqual([q[0].end, q[0].val, q[0].derivation, q[0].filed], ['2026-06-30', 200, 'YTD-minus-YTD', '2026-09-21']);
});

test('single quarters: a cumulative fact with another start never pairs', () => {
  const q = pitSingleQuarters([fact('2026-01-01', '2026-06-30', 300, '2026-07-31'), fact('2025-10-01', '2026-03-31', 100, '2026-05-01')]);
  assert.equal(q.length, 0);
});

test('single quarters: year minus nine months, then year minus three quarters', () => {
  const nine = pitSingleQuarters([fact('2025-01-01', '2025-12-31', 400, '2026-02-20', '10-K'), fact('2025-01-01', '2025-09-30', 290, '2025-11-01')]);
  assert.deepEqual([nine[0].end, nine[0].val, nine[0].derivation], ['2025-12-31', 110, 'year-minus-9M']);
  const three = pitSingleQuarters([fact('2025-01-01', '2025-12-31', 400, '2026-02-20', '10-K'), fact('2025-01-01', '2025-03-31', 90, '2025-05-01'), fact('2025-04-01', '2025-06-30', 100, '2025-08-01'), fact('2025-07-01', '2025-09-30', 100, '2025-11-01')]);
  assert.deepEqual([three[0].end, three[0].val, three[0].derivation, three[0].filed], ['2025-12-31', 110, 'year-minus-three-quarters', '2026-02-20']);
});

test('single quarters: later filing wins, a filing after asOf is unknown, other forms are ignored', () => {
  // Codex R2 on #85: no latest-filing-wins any more; a 10-Q/A with another figure (151 against 150) opens the period.
  const rows = [fact('2026-04-01', '2026-06-30', 150, '2026-07-31'), fact('2026-04-01', '2026-06-30', 150.02, '2026-09-01', '10-Q/A'), fact('2026-04-01', '2026-06-30', 999, '2026-09-02', '8-K')];
  assert.deepEqual([pitSingleQuarters(rows)[0].val, pitSingleQuarters(rows)[0].derivation, pitSingleQuarters(rows)[0].filed], [150, 'reported-3M', '2026-07-31'], 'an amendment within 0.02 % (master 12.11.) is the same figure, dated by its first filing');
  assert.equal(pitSingleQuarters([...rows, fact('2026-04-01', '2026-06-30', 151, '2026-09-03', '10-Q/A')])[0].derivation, 'restatement-conflict');
  // Codex R1 on #85 (3): filed Friday 31.07.2026, known from Monday 03.08. (the first trading day after filing).
  assert.equal(pitSingleQuarters(rows, { asOf: '2026-08-03' })[0].val, 150);
  assert.deepEqual(pitSingleQuarters(rows, { asOf: '2026-08-01' }), [], 'a Saturday after a Friday filing');
});

test('Codex R1 (1) a later amendment of any part of a derivation opens the period, also against a reported fourth quarter', () => {
  // amendedAnnual: Q1 to Q4 reported at 100, then a 10-K/A puts the year at 550 instead of 400.
  const year = [fact('2025-01-01', '2025-03-31', 100, '2025-05-01'), fact('2025-04-01', '2025-06-30', 100, '2025-08-01'), fact('2025-07-01', '2025-09-30', 100, '2025-11-01'),
    fact('2025-10-01', '2025-12-31', 100, '2026-02-20', '10-K'), fact('2025-01-01', '2025-12-31', 400, '2026-02-20', '10-K')];
  const q4 = rows => pitSingleQuarters(rows).find(x => x.end === '2025-12-31');
  assert.equal(q4(year).derivation, 'reported-3M', 'consistent year: the reported quarter stays');
  const amended = q4([...year, fact('2025-01-01', '2025-12-31', 550, '2026-04-01', '10-K/A')]);
  assert.equal(amended.derivation, 'restatement-conflict');
  // amendedShorterOperand: a 10-Q/A raises Q1 from 100 to 200; H1 250 and Q2 reported at 150 are older.
  const half = [fact('2026-01-01', '2026-03-31', 100, '2026-05-01'), fact('2026-04-01', '2026-06-30', 150, '2026-08-01'), fact('2026-01-01', '2026-06-30', 250, '2026-08-01')];
  const q2 = rows => pitSingleQuarters(rows).find(x => x.end === '2026-06-30');
  assert.equal(q2(half).derivation, 'reported-3M');
  assert.equal(q2([...half, fact('2026-01-01', '2026-03-31', 200, '2026-09-01', '10-Q/A')]).derivation, 'restatement-conflict');
});

test('single quarters: a year with only two known quarters forms no fourth', () => {
  const y = fact('2025-01-01', '2025-12-31', 400, '2026-02-20', '10-K');
  const q1 = fact('2025-01-01', '2025-03-31', 90, '2025-05-01'), q2 = fact('2025-04-01', '2025-06-30', 100, '2025-08-01'), q3 = fact('2025-07-01', '2025-09-30', 100, '2025-11-01');
  assert.equal(pitSingleQuarters([y, q1, q2]).some(x => x.end === '2025-12-31'), false);
  assert.equal(pitSingleQuarters([y, q1, q2, q3]).some(x => x.end === '2025-12-31'), true);
});

test('R21-2 single quarters: three overlapping periods up to June form no fourth quarter of 184 days', () => {
  const q = pitSingleQuarters([fact('2025-01-01', '2025-12-31', 400, '2026-02-01', '10-K'), fact('2025-01-01', '2025-03-31', 90, '2025-05-01'),
    fact('2025-02-01', '2025-04-30', 100, '2025-06-01'), fact('2025-04-01', '2025-06-30', 110, '2025-08-01')]);
  assert.equal(q.find(x => x.end === '2025-12-31'), undefined);
});

test('blind review N1: three quarters with a gap of eleven days do not tile the nine months, no fourth quarter', () => {
  const q = pitSingleQuarters([fact('2025-01-01', '2025-12-31', 400, '2026-02-01', '10-K'), fact('2025-01-01', '2025-03-31', 90, '2025-05-01'),
    fact('2025-04-11', '2025-06-30', 100, '2025-08-01'), fact('2025-07-01', '2025-09-30', 110, '2025-11-01')]);
  assert.equal(q.find(x => x.end === '2025-12-31'), undefined);
});

test('premise: the plain case still fills (150 against 100)', () => assert.equal(fillOf(snapshot(), [...hist, direct]), 150));

test('sameDayYtdWithDirect: two half-year figures of one day (250, 350) next to a reported Q2 never fill, in either order', () => {
  for (const day of ['2026-08-01', '2026-09-01']) {
    for (const ys of both([f('2026-01-01', '2026-06-30', 250, day), f('2026-01-01', '2026-06-30', 350, day, '10-Q/A')])) {
      assert.equal(fillOf(snapshot(), [...hist, direct, ...ys]), null, day);
    }
  }
});

test('sameDayAnnualWithDirect and earlyQuarterAmendment: contradicting annual sums or an amended first quarter open the fourth quarter', () => {
  const yr = [f('2024-07-01', '2024-09-30', 100, '2024-11-01'), f('2024-10-01', '2024-12-31', 100, '2025-02-01', '10-K'), f('2025-01-01', '2025-03-31', 100, '2025-05-01'),
    f('2025-04-01', '2025-06-30', 100, '2025-08-01'), f('2025-07-01', '2025-09-30', 100, '2025-11-01'),
    f('2025-10-01', '2025-12-31', 100, '2026-02-01', '10-K'), f('2025-01-01', '2025-12-31', 400, '2026-02-01', '10-K')];
  const sy = snapshot(['2025-09-30', '2024-09-30'], [100, 100], '2026-04-02');
  assert.equal(fillOf(sy, yr), 100, 'consistent year fills');
  for (const ya of both([f('2025-01-01', '2025-12-31', 400, '2026-03-01', '10-K/A'), f('2025-01-01', '2025-12-31', 550, '2026-03-01', '10-K/A')])) {
    assert.equal(fillOf(sy, [...yr, ...ya]), null);
  }
  assert.equal(fillOf(sy, [...yr, f('2025-01-01', '2025-06-30', 200, '2025-08-01'), f('2025-01-01', '2025-03-31', 200, '2026-03-01', '10-Q/A')]), null);
});

test('sameEndDifferentStart and sameDayNearThreshold: the verdict does not depend on the order', () => {
  for (const facts of both([direct, { ...direct, start: '2026-04-02', val: 250 }])) assert.equal(fillOf(snapshot(), [...hist, ...facts]), null);
  const near = both([{ ...direct, val: 100 }, { ...direct, val: 100.501 }]).map((facts) => fillOf(snapshot(), [...hist, ...facts]));
  assert.equal(near[0], near[1]);
});

test('after2027: a Friday filing of 14.01.2028 is unknown on Martin Luther King Jr. Day 17.01.2028 and known on 18.01.', () => {
  const facts = [f('2027-10-01', '2027-12-31', 200, '2028-01-14', '10-K'), f('2026-10-01', '2026-12-31', 100, '2027-02-01', '10-K'),
    f('2027-07-01', '2027-09-30', 100, '2027-11-01'), f('2027-04-01', '2027-06-30', 100, '2027-08-01')];
  assert.equal(fillOf(snapshot(['2027-09-30', '2027-06-30'], [100, 100], '2028-01-17'), facts), null);
  assert.equal(fillOf(snapshot(['2027-09-30', '2027-06-30'], [100, 100], '2028-01-18'), facts), 200);
  assert.equal(P.effectiveDay('2027-12-30'), '2027-12-31', 'New Year 2028 is a Saturday and is not moved to the Friday before');
});

test('samePeriodThreeFigures: 100, 99.6 and 100.4 of one period (99.6 to 100.4 is 0.8 %) never fill, in all six orders', () => {
  assert.deepEqual(fillsAll(perms([{ ...d100, accn: 'a' }, { ...d100, accn: 'b', val: 99.6 }, { ...d100, accn: 'c', val: 100.4 }])), Array(6).fill(null));
});

test('sameEndThreeStarts and sameEndNearThreshold: start days up to three apart are one period; every order gives the same answer', () => {
  assert.deepEqual(fillsAll(perms([d100, { ...d100, start: '2026-04-02', val: 99.6 }, { ...d100, start: '2026-04-03', val: 100.4 }])), Array(6).fill(null));
  const near = fillsAll(perms([d100, { ...d100, start: '2026-04-02', val: 100.501 }]));
  assert.equal(new Set(near.map(String)).size, 1, near.join('/'));
});

test('openOperandPropagation: a first quarter in conflict (100 and 200) is no operand of the half year either, in both orders', () => {
  const facts = [...hist, f('2025-07-01', '2025-09-30', 100, '2025-11-01'), f('2026-01-02', '2026-03-31', 200, '2026-05-01'), f('2026-01-01', '2026-06-30', 250, '2026-08-01')];
  const s = snapshot(['2026-03-31', '2025-12-31', '2025-09-30'], [100, 100, 100]);
  for (const xs of both(facts)) {
    assert.equal(P.pitSingleQuarters(xs).find((q) => q.end === '2026-06-30')?.derivation ?? 'restatement-conflict', 'restatement-conflict');
    assert.equal(fillOf(s, xs), null);
  }
});

test('normal cases still fill: the same figure again in the 10-K, and the same figure with a start one day later', () => {
  assert.equal(fillOf(snapshot(), [...hist, d100, { ...d100, filed: '2027-02-10', form: '10-K' }]), 100);
  assert.equal(fillOf(snapshot(), [...hist, d100, { ...d100, start: '2026-04-02', filed: '2026-11-05', form: '10-K' }]), 100);
});

test('isolated: a half year reported twice with start days one apart (250 and 350) opens Q2 even though no first-quarter start matches the second', () => {
  // Only the grouping of close start days into one period catches this: H1 from 02.01. pairs with no quarter, so without it
  // the two remaining ways (reported 150, 250 - 100) agree and 150 would fill against the contradicting 350.
  const facts = [...hist, d100, { ...d100, val: 150 }].filter((x) => x.val !== 100 || x.end !== '2026-06-30');
  const xs = [...hist, { ...d100, val: 150 }, f('2026-01-01', '2026-06-30', 250, '2026-08-01'), f('2026-01-02', '2026-06-30', 350, '2026-08-01')];
  for (const order of both(xs)) assert.equal(fillOf(snapshot(), order), null);
  assert.ok(facts.length > 0);
});

test('isolated: a first quarter open because two quarter-long reports disagree (start 01.01. 100, start 10.01. 200) is no operand of the half year', () => {
  // Starts nine days apart are two periods, neither contested on its own; only the open end of the quarter stops 250 - 100.
  const xs = [...hist.filter((x) => x.end !== '2026-03-31'), f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2026-01-10', '2026-03-31', 200, '2026-05-01'),
    f('2026-01-01', '2026-06-30', 250, '2026-08-01')];
  for (const order of both(xs)) {
    assert.equal(fillOf(snapshot(), order), null);
    assert.equal(P.pitSingleQuarters(order).find((q) => q.end === '2026-06-30').derivation, 'restatement-conflict', 'Q2 itself is open, not just unused');
  }
});

test('blind delta check M1: a third agreeing half year from 29.12. does not hide the contradicting 350 (no fill, any order)', () => {
  const xs = [...hist, { ...d100, val: 150 }, f('2026-01-01', '2026-06-30', 250, '2026-08-01'), f('2026-01-02', '2026-06-30', 350, '2026-08-01'),
    f('2025-12-29', '2026-06-30', 250, '2026-08-01')];
  assert.deepEqual([...new Set(perms(xs.slice(-4)).map((t) => String(fillOf(snapshot(), [...hist, ...t]))))], ['null']);
});

test('blind delta check M2: the same quarter with end days one apart (29.06. 150, 30.06. 200) leaves both open, in both orders', () => {
  const xs = [f('2026-04-01', '2026-06-29', 150, '2026-08-01'), f('2026-04-01', '2026-06-30', 200, '2026-08-01')];
  for (const order of both(xs)) {
    const q = P.pitSingleQuarters([...hist, ...order]);
    assert.deepEqual(['2026-06-29', '2026-06-30'].map((e) => q.find((x) => x.end === e)?.derivation), ['restatement-conflict', 'restatement-conflict']);
    assert.equal(fillOf(snapshot(), [...hist, ...order]), null);
  }
});

test('blind delta check N1 (master 12.11.): a year restated by 0.47 % opens the derived fourth quarter; a gap that moves Q4 by 0.01 % is the same figure', () => {
  const year = (val, filed = '2026-02-01') => f('2025-01-01', '2025-12-31', val, filed, '10-K');
  const qs = [f('2025-01-01', '2025-03-31', 100, '2025-05-01'), f('2025-04-01', '2025-06-30', 100, '2025-08-01'), f('2025-07-01', '2025-09-30', 100, '2025-11-01')];
  const q4 = (xs) => P.pitSingleQuarters(xs).find((q) => q.end === '2025-12-31');
  assert.deepEqual([q4([...qs, year(400)]).val, q4([...qs, year(400)]).derivation], [100, 'year-minus-three-quarters']);
  assert.equal(q4([...qs, year(400), year(401.9, '2026-03-01')]).derivation, 'restatement-conflict', '0.47 % was equal under 0.5 % and moved Q4 by 1.9 %');
  assert.equal(q4([...qs, year(400), year(400.01, '2026-03-01')]).derivation, 'year-minus-three-quarters', 'Q4 100 or 100.01 (0.01 %) stays the same figure');
  assert.equal(q4([...qs, year(400), year(400.05, '2026-03-01')]).derivation, 'restatement-conflict', 'the year 0.0125 % apart moves Q4 by 0.05 %: open (Codex R5 P1-B)');
});

test('Codex R4 P1-B: alternative cumulative figures are compared after subtraction (250/251 minus 100; a year 400/400.8/401.6), in every order', () => {
  const h1 = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2026-01-02', '2026-03-31', 100, '2026-05-01'), f('2026-01-01', '2026-06-30', 250, '2026-08-01'), f('2026-01-02', '2026-06-30', 251, '2026-08-01')];
  for (const xs of perms(h1)) assert.equal(P.pitSingleQuarters(xs).find((q) => q.end === '2026-06-30').derivation, 'restatement-conflict');
  const quarters = [f('2025-01-01', '2025-03-31', 100, '2025-05-01'), f('2025-04-01', '2025-06-30', 100, '2025-08-01'), f('2025-07-01', '2025-09-30', 100, '2025-11-01')];
  const years = [400, 400.8, 401.6].map((v, i) => f('2025-01-0' + (1 + i), '2025-12-31', v, '2026-02-01', '10-K', 'y' + i));
  for (const xs of perms([...quarters, ...years])) assert.equal(P.pitSingleQuarters(xs).find((q) => q.end === '2025-12-31').derivation, 'restatement-conflict');
});

test('blind delta check F1 (12.11. evening): marker day and conflictsWith are the same in every input order', () => {
  const a = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2026-01-01', '2026-06-30', 250, '2026-08-01'),
    f('2026-01-02', '2026-06-30', 251, '2026-09-15', '10-Q/A', 'g1'), f('2026-01-02', '2026-06-30', 251, '2027-08-01', '10-Q', 'g2')];
  const resA = new Set(perms(a).map((xs) => JSON.stringify(P.pitSingleQuarters(xs).find((q) => q.end === '2026-06-30'))));
  assert.equal(resA.size, 1, [...resA].join('\n'));
  const b = [f('2026-04-01', '2026-06-30', 150, '2026-08-01'), f('2026-04-01', '2026-06-30', 151, '2026-09-15', '10-Q/A', 'b1')];
  const resB = perms(b).map((xs) => P.pitSingleQuarters(xs)[0]);
  assert.equal(new Set(resB.map((x) => JSON.stringify(x))).size, 1);
  assert.deepEqual([resB[0].derivation, resB[0].val, resB[0].filed, resB[0].conflictsWith.val], ['restatement-conflict', 150, '2026-09-15', 151], 'conflictsWith names the other figure');
});

test('Codex R5 P1-B: within 0.02 % on the year but 7 % on a small remainder (133 x 3, year 400 or 400.07) stays open, in every order', () => {
  const q3 = [f('2025-01-01', '2025-03-31', 133, '2025-05-01'), f('2025-04-01', '2025-06-30', 133, '2025-08-01'), f('2025-07-01', '2025-09-30', 133, '2025-11-01')];
  const years = [f('2025-01-01', '2025-12-31', 400, '2026-02-01', '10-K', 'y1'), f('2025-01-01', '2025-12-31', 400.07, '2026-05-01', '10-K', 'y2')];
  for (const xs of perms([...q3, ...years])) assert.equal(P.pitSingleQuarters(xs).find((q) => q.end === '2025-12-31').derivation, 'restatement-conflict');
  const h1 = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2026-01-01', '2026-06-30', 101, '2026-08-01'), f('2026-01-01', '2026-06-30', 101.02, '2026-09-01', '10-Q/A', 'h2')];
  for (const xs of perms(h1)) assert.equal(P.pitSingleQuarters(xs).find((q) => q.end === '2026-06-30').derivation, 'restatement-conflict', 'half year minus Q1: 1 or 1.02');
});

test('Codex R5 P1-A rest: three contradicting half years and a nine-month figure filed twice: the marker is dated by the first day Q3 was open (15.10.), in every order', () => {
  const hist = [f('2025-07-01', '2025-09-30', 100, '2025-11-01'), f('2025-10-01', '2025-12-31', 100, '2026-02-01'), f('2026-01-01', '2026-03-31', 100, '2026-05-01')];
  const a = f('2026-01-01', '2026-06-30', 250, '2026-08-01'), b = f('2026-01-02', '2026-06-29', 251, '2026-08-04'), c = f('2026-01-03', '2026-07-01', 252, '2026-11-02');
  const y = f('2026-01-01', '2026-09-30', 400, '2026-10-15'), again = { ...y, filed: '2026-10-26', accn: 'repeat-ytd' };
  const seen = new Set(perms([a, b, c, y, again]).map((xs) => { const q = P.pitSingleQuarters([...hist, ...xs]).find((x) => x.end === '2026-09-30'); return q.derivation + '@' + q.filed; }));
  assert.deepEqual([...seen], ['restatement-conflict@2026-10-15'], 'on 15.10. the nine months give 400 - 250 or 400 - 251 already');
});

test('blind delta check 12.11. evening (M1, N2): conflictsWith names another figure for the end with the own filing of that figure, in every order', () => {
  const m1 = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2026-04-01', '2026-06-30', 130, '2026-08-01'), f('2026-04-01', '2026-06-30', 131, '2026-09-15', '10-Q/A', 'q2a'),
    f('2026-07-01', '2026-09-30', 120, '2026-11-01'), f('2026-01-01', '2026-12-31', 480, '2027-02-01', '10-K', 'y'), f('2026-10-01', '2026-12-31', 130, '2027-02-01', '10-K', 'q4')];
  const r1 = new Set(perms(m1).map((xs) => JSON.stringify(P.pitSingleQuarters(xs).find((q) => q.end === '2026-12-31'))));
  assert.equal(r1.size, 1);
  const q4 = JSON.parse([...r1][0]);
  assert.deepEqual([q4.derivation, q4.val, q4.conflictsWith.val], ['restatement-conflict', 130, 129], 'Q4 is 130 or 480 - 351 = 129, not its own 130');
  const n2 = [f('2026-04-01', '2026-06-30', 150, '2026-08-01', '10-Q', 'A'), f('2026-04-01', '2026-06-30', 151, '2026-09-01', '10-Q/A', 'B'), f('2026-04-01', '2026-06-30', 150, '2026-10-01', '10-Q', 'C')];
  for (const xs of perms(n2)) assert.deepEqual(P.pitSingleQuarters(xs)[0].conflictsWith, { val: 151, filed: '2026-09-01', accn: 'B' });
});

test('blind delta check 12.11. evening (range M1): a marker the range sets off is dated by the later near-equal figure, not by the first', () => {
  const q3 = [f('2025-01-01', '2025-03-31', 133, '2025-05-01'), f('2025-04-01', '2025-06-30', 133, '2025-08-01'), f('2025-07-01', '2025-09-30', 133, '2025-11-01')];
  const years = [f('2025-01-01', '2025-12-31', 400, '2026-02-02', '10-K', 'y1'), f('2025-01-01', '2025-12-31', 400.07, '2026-05-01', '10-K', 'y2')];
  for (const xs of perms([...q3, ...years])) {
    const q4 = P.pitSingleQuarters(xs).find((q) => q.end === '2025-12-31');
    assert.deepEqual([q4.derivation, q4.filed, q4.accn], ['restatement-conflict', '2026-05-01', 'y2']);
  }
  assert.equal(P.pitSingleQuarters([...q3, ...years], { asOf: '2026-04-15' }).find((q) => q.end === '2025-12-31').val, 1, 'before 01.05. only 400 is known: Q4 = 1');
  const h1 = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2026-01-01', '2026-06-30', 200, '2026-08-01'), f('2026-01-01', '2026-06-30', 200.03, '2026-09-01', '10-Q/A', 'h2')];
  for (const xs of perms(h1)) assert.equal(P.pitSingleQuarters(xs).find((q) => q.end === '2026-06-30').filed, '2026-09-01');
});

test('Codex R6 P1-R6-B: a cumulative difference carries every accepted way to its quarter operand (Q1 100 or 100.01, half year 101), in every order', () => {
  const viaYtd = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2025-10-01', '2026-03-31', 300.01, '2026-05-01', '10-Q', 'six'), f('2025-10-01', '2025-12-31', 200, '2026-02-01', '10-K'),
    f('2026-01-01', '2026-06-30', 101, '2026-08-01')];
  for (const xs of perms(viaYtd)) {
    const qs = P.pitSingleQuarters(xs);
    assert.equal(qs.find((q) => q.end === '2026-03-31').val, 100, 'Q1 itself is 100 (100.01 is within 0.02 %)');
    assert.equal(qs.find((q) => q.end === '2026-06-30').derivation, 'restatement-conflict', 'Q2 is 101 - 100 or 101 - 100.01');
  }
  const twoStarts = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2026-01-05', '2026-03-31', 100.01, '2026-05-01', '10-Q', 'b'), f('2026-01-01', '2026-06-30', 101, '2026-08-01')];
  for (const xs of perms(twoStarts)) assert.equal(P.pitSingleQuarters(xs).find((q) => q.end === '2026-06-30').derivation, 'restatement-conflict');
});

test('Codex R1 05.12. P1 control: the same second-quarter figure filed again with the end 29.06. is one quarter, the fourth quarter stays 100', () => {
  for (const xs of both([...shiftYear, f('2025-04-01', '2025-06-29', 100, '2026-03-02', '10-Q/A')])) {
    const q = q4Of(xs, '2026-03-03');
    assert.equal(q.derivation, 'year-minus-three-quarters');
    assert.equal(q.val, 100);
  }
});

test('Codex R1 05.12. P1 withdrawal: a fourth quarter a later filing leaves without any derivation gets a marker dated by that filing, naming the withdrawn figure', () => {
  // Two second quarters with ends one day apart and starts six days apart are no clash of one period, but they disagree, so no
  // three quarters tile the year any more; the fourth quarter of 100 derived on 02.02. is withdrawn on 02.03.
  const amended = [...shiftYear, f('2025-03-26', '2025-06-29', 110, '2026-03-02', '10-Q/A')];
  for (const xs of both(amended)) {
    assert.equal(q4Of(xs, '2026-03-02').val, 100, 'not known yet on the filing day');
    assert.equal(q4Of(xs, '2026-03-02').derivation, 'year-minus-three-quarters');
    const m = q4Of(xs, '2026-03-03');
    assert.equal(m?.derivation, 'restatement-conflict');
    assert.equal(m.filed, '2026-03-02');
    assert.deepEqual(m.conflictsWith, { val: 100, filed: '2026-02-02', accn: 'test' });
  }
});

test('Opus 05.12. P3-2a: third-quarter twins 28.09./30.09. (110, 100) next to a nine-month figure leave the fourth quarter open, not 90, in both orders', () => {
  const facts = [f('2025-01-01', '2025-03-31', 100, '2025-05-01'), f('2025-04-01', '2025-06-30', 100, '2025-08-01'), f('2025-01-01', '2025-06-30', 200, '2025-08-01'),
    f('2025-07-01', '2025-09-30', 100, '2025-11-03'), f('2025-01-01', '2025-09-28', 310, '2025-11-03'), f('2025-01-01', '2025-12-31', 400, '2026-02-02', '10-K')];
  for (const xs of both(facts)) {
    const q = q4Of(xs, '2026-02-04');
    assert.equal(q?.derivation, 'restatement-conflict');
    assert.equal(q.conflictsWith.val, 100);
  }
});

test('Opus 05.12. P3-2b: a quarter head with a figure and a twin marker with the same figure open the fourth quarter, in both orders', () => {
  const facts = [f('2025-01-01', '2025-03-31', 100, '2025-05-01'), f('2025-04-01', '2025-06-29', 100, '2025-08-01'), f('2025-01-01', '2025-06-30', 200, '2025-08-01'),
    f('2025-01-01', '2025-06-30', 220, '2025-08-01', '10-Q/A'), f('2025-07-01', '2025-09-30', 100, '2025-11-03'), f('2025-01-01', '2025-12-31', 400, '2026-02-02', '10-K')];
  for (const xs of both(facts)) {
    const qs = new Map(P.pitSingleQuarters(xs, { asOf: '2026-02-04' }).map((q) => [q.end, q]));
    assert.equal(qs.get('2025-06-29').derivation, 'reported-3M', 'premise: the head keeps its figure');
    assert.equal(qs.get('2025-06-30').derivation, 'restatement-conflict', 'premise: the twin is a marker');
    assert.equal(qs.get('2025-06-30').val, 100, 'premise: with the same figure');
    assert.equal(qs.get('2025-12-31').derivation, 'restatement-conflict');
  }
});

test('port: every quarter names the filed facts behind it, a derived one all of them', () => {
  const q = pitSingleQuarters([f('2025-01-01', '2025-12-31', 400, '2026-02-20', '10-K', 'k'), f('2025-01-01', '2025-09-30', 290, '2025-11-01', '10-Q', 'q3')])[0];
  assert.deepEqual(q.parts.map((p) => [p.start, p.end, p.val, p.accn]), [['2025-01-01', '2025-12-31', 400, 'k'], ['2025-01-01', '2025-09-30', 290, 'q3']]);
  const three = pitSingleQuarters([shiftYear[1], shiftYear[2], shiftYear[3], shiftYear[4]]).find((x) => x.end === '2025-12-31');
  assert.deepEqual(three.parts.map((p) => p.val), [400, 100, 100, 100]);
});

test('port: the repeated 80 and 110 day bounds are those of lib/sec-pit.js', () => {
  const { isQuarterlyPoint } = require('../lib/sec-pit.js');
  const day = (n) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
  assert.deepEqual([79, 80, 110, 111].map((n) => isQuarterlyPoint({ start: day(0), end: day(n) })), [false, true, true, false]);
  // The same bounds decide the length of a derived rest: 80 and 110 days give a quarter, 79 and 111 none.
  const rest = (n) => pitSingleQuarters([f(day(0), day(100), 10, '2026-06-01'), f(day(0), day(100 + n), 25, '2026-09-01')], { asOf: '2027-01-04' }).some((q) => q.derivation === 'YTD-minus-YTD');
  assert.deepEqual([79, 80, 110, 111].map(rest), [false, true, true, false]);
});

// From tests that also checked the store or the vendor fill: their part about the derivation.
test('Codex R1 (3) effective day: the filing day itself, a weekend and a holiday do not count, the first trading day after does', () => {
  assert.deepEqual(['2026-07-31', '2026-11-10', '2026-11-25', '2026-07-02', '2026-12-24'].map(P.effectiveDay),
    ['2026-08-03', '2026-11-11', '2026-11-27', '2026-07-06', '2026-12-28']);
  const rows = [fact('2026-04-01', '2026-06-30', 150, '2026-11-25')];
  assert.deepEqual(['2026-11-25', '2026-11-26', '2026-11-27'].map((asOf) => pitSingleQuarters(rows, { asOf }).length), [0, 0, 1], 'Thanksgiving 26.11.2026');
});
test('Codex R1 (2) two figures filed on the same day leave the period open in any order; identical figures merge', () => {
  const a = fact('2026-04-01', '2026-06-30', 150, '2026-08-01'), b = fact('2026-04-01', '2026-06-30', 250, '2026-08-01', '10-Q/A');
  for (const rows of [[a, b], [b, a]]) assert.equal(pitSingleQuarters(rows)[0].derivation, 'restatement-conflict');
  assert.equal(pitSingleQuarters([a, { ...a, accn: 'b' }])[0].derivation, 'reported-3M');
});
test('Codex R4 P1-A: a later amendment of an operand opens the quarter derived from it and dates the marker', () => {
  const facts = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2026-01-01', '2026-03-31', 100, '2026-09-01', '10-Q', 'repeat-q1'), f('2026-01-01', '2026-06-30', 250, '2026-08-01')];
  assert.equal(pitSingleQuarters(facts).find((q) => q.end === '2026-06-30').val, 150);
  const q = pitSingleQuarters([...facts, f('2026-01-10', '2026-03-31', 200, '2026-09-15', '10-Q/A', 'late-q1')]).find((x) => x.end === '2026-06-30');
  assert.deepEqual([q.derivation, q.filed], ['restatement-conflict', '2026-09-15']);
});
test('Codex R4 P2-D: the derivation knows nothing on a data day that is no plain calendar day', () => {
  for (const asOf of [['2026-11-11'], '2026-11-11garbage', 20261111, '2026-11-11T', '2026-99-99', '2026-02-30']) assert.deepEqual(pitSingleQuarters([...hist, direct], { asOf }), [], JSON.stringify(asOf));
  assert.equal(pitSingleQuarters([...hist, direct], { asOf: '2026-11-11' }).length > 0, true);
});
test('Codex R5b: a conflict known since 15.09. keeps its date although the same figure is filed again on 11.11., in every order', () => {
  const base = [f('2026-01-01', '2026-03-31', 100, '2026-05-01')];
  for (const xs of perms([f('2026-01-01', '2026-06-30', 250, '2026-08-01'), f('2026-01-02', '2026-06-30', 251, '2026-09-15', '10-Q/A', 'g1'), f('2026-01-02', '2026-06-30', 251, '2026-11-11', '10-Q', 'g2')])) {
    const q = pitSingleQuarters([...base, ...xs]).find((x) => x.end === '2026-06-30');
    assert.deepEqual([q.derivation, q.filed], ['restatement-conflict', '2026-09-15']);
  }
});
test('Codex R1 05.12. P1: a second-quarter amendment moved to 29.06. with another figure opens the fourth quarter from its effective day on', () => {
  for (const xs of both([...shiftYear, f('2025-04-01', '2025-06-29', 110, '2026-03-02', '10-Q/A')])) {
    assert.equal(q4Of(xs, '2026-03-02').val, 100);
    assert.deepEqual([q4Of(xs, '2026-03-03').derivation, q4Of(xs, '2026-03-03').filed], ['restatement-conflict', '2026-03-02']);
  }
});
test('Opus 05.12. P3-1: twin ends 28.06./30.06. with 110 and 100 both turn open, each naming the other, in both orders', () => {
  const facts = [f('2025-01-01', '2025-03-31', 100, '2025-05-01'), f('2025-04-01', '2025-06-30', 100, '2025-08-01'), f('2025-01-01', '2025-06-28', 210, '2026-08-03')];
  for (const xs of both(facts)) {
    const at = (asOf) => new Map(pitSingleQuarters(xs, { asOf }).map((q) => [q.end, q]));
    assert.equal(at('2026-08-03').get('2025-06-30').derivation, 'reported-3M', 'not known yet on the filing day');
    const a = at('2026-08-05').get('2025-06-30'), b = at('2026-08-05').get('2025-06-28');
    assert.deepEqual([a.derivation, a.filed, a.conflictsWith.val], ['restatement-conflict', '2026-08-03', 110]);
    assert.deepEqual([b.derivation, b.conflictsWith.val], ['restatement-conflict', 100]);
  }
});
test('R21-2 a later 10-Q/A cumulative figure that contradicts the reported quarter leaves the period open', () => {
  const rows = [fact('2026-01-01', '2026-03-31', 100, '2026-05-01'), fact('2026-04-01', '2026-06-30', 150, '2026-08-01'),
    fact('2026-01-01', '2026-06-30', 250, '2026-08-01'), fact('2026-01-01', '2026-06-30', 350, '2026-09-15', '10-Q/A')];
  assert.equal(pitSingleQuarters(rows).find((x) => x.end === '2026-06-30').derivation, 'restatement-conflict');
  assert.equal(pitSingleQuarters(rows.slice(0, 3)).find((x) => x.end === '2026-06-30').derivation, 'reported-3M', 'a consistent cumulative changes nothing');
});
test('blind review N1: a reported quarter in open restatement is no operand of a fourth quarter', () => {
  const q = pitSingleQuarters([fact('2025-01-01', '2025-12-31', 400, '2026-02-01', '10-K'), fact('2025-01-01', '2025-03-31', 90, '2025-05-01'),
    fact('2025-04-01', '2025-06-30', 100, '2025-08-01'), fact('2025-01-01', '2025-06-30', 190, '2025-08-01'), fact('2025-01-01', '2025-06-30', 230, '2025-09-20', '10-Q/A'),
    fact('2025-07-01', '2025-09-30', 110, '2025-11-01')]);
  assert.equal(q.find((x) => x.end === '2025-06-30').derivation, 'restatement-conflict');
  assert.deepEqual([q.find((x) => x.end === '2025-12-31').derivation, q.find((x) => x.end === '2025-12-31').filed], ['restatement-conflict', '2026-02-01']);
});
