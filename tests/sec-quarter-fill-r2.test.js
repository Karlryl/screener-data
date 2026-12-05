'use strict';
// Codex R2 on PR 85 (12.11.2026): the counter-probes of the verdict as permanent tests. Every case must give the same answer
// in both input orders, and every contradiction must leave the period open (no fill) instead of choosing a figure.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const P = require('../lib/sec-pit.js'), X = require('../lib/exchange-quarter-check.js'), S = require('../lib/exchange-quarter-store.js');
const { main } = require('../scripts/fetch-exchange-quarters.js');

const f = (start, end, val, filed, form = '10-Q', accn = 'test') => ({ start, end, val, filed, form, accn });
const group = (qs) => Object.fromEntries(qs.map(({ end, ...q }) => [end, [{ ...q, confirmedBy: [] }]]));
const store = (qs) => ({ schemaVersion: 1, market: 'US', currency: 'USD', unit: 1, sources: {}, companies: { REVIEWX: { cik: '0000000001', Revenues: group(qs) } } });
const snapshot = (ends = ['2026-03-31', '2025-12-31'], vals = [100, 100], asOf = '2026-11-11') => ({
  meta: { ticker: 'REVIEWX', country: 'United States', reportingCurrency: 'USD', asOf: asOf + 'T09:00:00Z', fetchedAt: asOf + 'T09:00:00Z' },
  timeseries: { revenueQ: vals.map((value) => ({ value })), revenueQEnds: ends }, annual: {}, metrics: {}, marketCap: {} });
const run = (s, st) => X.applyExchangeCheck(s, { mode: 'fill-only', usFill: true, context: { stores: { us: st }, baseline: { rows: new Map() } } }).result || {};
const fillOf = (s, facts) => run(s, store(P.pitSingleQuarters(facts))).fill?.current ?? null;
const hist = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2025-10-01', '2025-12-31', 100, '2026-02-01', '10-K'), f('2025-04-01', '2025-06-30', 100, '2025-08-01')];
const direct = f('2026-04-01', '2026-06-30', 150, '2026-08-01');
const both = (xs) => [xs, [...xs].reverse()];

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

test('readerOrdering: the stored reader gives the same answer in both orders', () => {
  const obs = (val) => ({ ...direct, days: 90, derivation: 'reported-3M', val });
  const read = (vals) => X.secQuartersKnown({ Revenues: { '2026-06-30': vals.map(obs) } }, 'Revenues', '2026-11-11')[0];
  for (const pair of [[150, 150], [150, 250], [100, 100.501]]) {
    const [a, b] = both(pair).map(read);
    assert.equal(a.derivation, b.derivation, pair.join('/'));
  }
  assert.equal(read([150, 250]).derivation, 'restatement-conflict');
});

test('missingDataDay: a snapshot without asOf and fetchedAt never fills', () => {
  const undated = snapshot(); delete undated.meta.asOf; delete undated.meta.fetchedAt;
  const r = run(undated, store(P.pitSingleQuarters([...hist, { ...direct, filed: '2027-08-01' }])));
  assert.equal(r.fill ?? null, null);
});

test('after2027: a Friday filing of 14.01.2028 is unknown on Martin Luther King Jr. Day 17.01.2028 and known on 18.01.', () => {
  const facts = [f('2027-10-01', '2027-12-31', 200, '2028-01-14', '10-K'), f('2026-10-01', '2026-12-31', 100, '2027-02-01', '10-K'),
    f('2027-07-01', '2027-09-30', 100, '2027-11-01'), f('2027-04-01', '2027-06-30', 100, '2027-08-01')];
  assert.equal(fillOf(snapshot(['2027-09-30', '2027-06-30'], [100, 100], '2028-01-17'), facts), null);
  assert.equal(fillOf(snapshot(['2027-09-30', '2027-06-30'], [100, 100], '2028-01-18'), facts), 200);
  assert.equal(P.effectiveDay('2027-12-30'), '2027-12-31', 'New Year 2028 is a Saturday and is not moved to the Friday before');
});

test('differentFirmAlias: another issuer seated abroad with three matching quarters does not take the US entry', () => {
  const s = snapshot(['2026-03-31', '2025-12-31', '2025-09-30'], [100, 110, 120]);
  s.meta = { ...s.meta, ticker: 'UNRELATED.TO', country: 'Canada', name: 'Unrelated Issuer' };
  const st = store(P.pitSingleQuarters([direct, f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2025-10-01', '2025-12-31', 110, '2026-02-01', '10-K'),
    f('2025-07-01', '2025-09-30', 120, '2025-11-01'), f('2025-04-01', '2025-06-30', 100, '2025-08-01')]));
  assert.equal(run(s, st).fill ?? null, null);
});

test('storedDerivedRevocation: a later amendment revokes a derived fourth quarter already in the append-only store', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-r2-')), snaps = path.join(dir, 'snaps');
  fs.mkdirSync(snaps);
  const s = snapshot(['2025-09-30', '2025-06-30', '2025-03-31', '2024-12-31', '2024-09-30'], [100, 100, 100, 100, 100], '2026-04-02');
  s.meta.mostRecentQuarter = '2025-12-31';
  fs.writeFileSync(path.join(snaps, 'REVIEWX.json'), JSON.stringify(s));
  const year = [f('2024-07-01', '2024-09-30', 100, '2024-11-01'), f('2024-10-01', '2024-12-31', 100, '2025-02-01', '10-K'), f('2025-01-01', '2025-03-31', 100, '2025-05-01'),
    f('2025-04-01', '2025-06-30', 100, '2025-08-01'), f('2025-07-01', '2025-09-30', 100, '2025-11-01'), f('2025-01-01', '2025-12-31', 400, '2026-02-01', '10-K')];
  // The store as an earlier run wrote it: Q4 = 400 - 3 x 100 derived, filed with the 10-K.
  const seed = store(P.pitSingleQuarters(year));
  assert.equal(seed.companies.REVIEWX.Revenues['2025-12-31'][0].derivation, 'year-minus-three-quarters');
  fs.writeFileSync(path.join(dir, 'us.json'), JSON.stringify(seed));
  assert.equal(run(s, seed).fill?.current, 100, 'before: the derived Q4 fills');
  const amended = [...year, f('2025-01-01', '2025-06-30', 200, '2025-08-01'), f('2025-01-01', '2025-06-30', 300, '2026-03-01', '10-Q/A')];
  const r = await main({ markets: ['us'], dir, tickers: [], priority: new Map(), usBoard: new Set(['REVIEWX']), snapshotDirs: [snaps], cikMap: {},
    secTickers: async () => ({ REVIEWX: { cik: '0000000001' } }), secFacts: async () => ({ facts: { 'us-gaap': { Revenues: { units: { USD: amended } } } } }),
    log: () => {}, now: () => new Date('2026-04-02T09:00:00Z') });
  assert.equal(r.exitCode, 0);
  const next = JSON.parse(fs.readFileSync(path.join(dir, 'us.json'), 'utf8'));
  S.assertAppendOnly(seed, next);
  assert.ok(next.companies.REVIEWX.Revenues['2025-12-31'].some((o) => o.derivation === 'restatement-conflict'), 'a conflict marker was appended');
  assert.equal(run(s, next).fill ?? null, null, 'after: the old derived Q4 no longer fills');
});

test('reserve: the off-board share goes to a firm SEC can be asked about, not to one without a CIK; the warning counts the real calls', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-r2q-')), snaps = path.join(dir, 'snaps');
  fs.mkdirSync(snaps);
  for (const t of ['BOARDA', 'BOARDB', 'ANOCIK', 'CALLME']) {
    const s = snapshot(['2026-06-30', '2026-03-31'], [100, 100], '2026-11-02'); s.meta.ticker = t; s.meta.mostRecentQuarter = '2026-06-30';
    fs.writeFileSync(path.join(snaps, t + '.json'), JSON.stringify(s));
  }
  const asked = [], lines = [];
  await main({ markets: ['us'], dir, tickers: [], priority: new Map(), usBoard: new Set(['BOARDA', 'BOARDB']), snapshotDirs: [snaps], cikMap: {}, secCap: 2,
    secTickers: async () => ({ BOARDA: { cik: '0000000011' }, BOARDB: { cik: '0000000012' }, CALLME: { cik: '0000000013' } }),
    secFacts: async (c) => { asked.push(c); return null; }, log: (m) => lines.push(m), now: () => new Date('2026-11-02T13:47:00Z') });
  assert.deepEqual(asked, ['0000000011', '0000000013'], 'one board call, the reserved call to CALLME (ANOCIK has no CIK)');
  assert.match(lines.join(' '), /1 of 2 calls went to firms off the boards/);
});

// Codex R3 on PR 85: all permutations, whole-set comparison, open operands in every derivation, impossible data days.
const perms = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => perms(a.filter((_, j) => j !== i)).map((p) => [x, ...p])));
const d100 = f('2026-04-01', '2026-06-30', 100, '2026-08-01');
const fillsAll = (sets, s = snapshot()) => sets.map((xs) => fillOf(s, [...hist, ...xs]));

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
test('invalidDataDays: an impossible data day (2026-99-99, 2026-02-30) holds like a missing one', () => {
  for (const day of ['2026-99-99', '2026-02-30']) {
    const s = snapshot(); s.meta.asOf = day; s.meta.fetchedAt = day;
    assert.equal(run(s, store(P.pitSingleQuarters([...hist, d100]))).fill ?? null, null, day);
  }
});
test('a different CIK: no link to a listing that names another CIK', () => {
  const st = store(P.pitSingleQuarters([...hist, d100]));
  const other = snapshot(['2026-03-31', '2025-12-31', '2025-06-30'], [100, 100, 100]);
  other.meta = { ...other.meta, ticker: 'UNRELATED.TO', cik: '0000000999' };
  assert.equal(X.evaluateUs(other, st), null);
  const same = snapshot(); same.meta.cik = '1';
  assert.equal(X.evaluateUs(same, st)?.category, 'sec-fill', 'the same CIK, written without leading zeros, still fills');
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

test('Codex R4 P1-A: a later amendment of an operand dates the marker, so a stored derived quarter turns open from then on (not before)', async () => {
  const facts = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2026-01-01', '2026-03-31', 100, '2026-09-01', '10-Q', 'repeat-q1'),
    f('2026-01-01', '2026-06-30', 250, '2026-08-01'), f('2025-10-01', '2025-12-31', 100, '2026-02-01', '10-K'),
    f('2025-07-01', '2025-09-30', 100, '2025-11-01'), f('2025-04-01', '2025-06-30', 100, '2025-08-01')];
  const amendment = f('2026-01-10', '2026-03-31', 200, '2026-09-15', '10-Q/A', 'late-q1');
  const fresh = P.pitSingleQuarters([...facts, amendment]).find((q) => q.end === '2026-06-30');
  assert.deepEqual([fresh.derivation, fresh.filed], ['restatement-conflict', '2026-09-15']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-r4-')), snaps = path.join(dir, 'snaps');
  fs.mkdirSync(snaps);
  const s = snapshot(['2026-03-31', '2025-12-31', '2025-09-30'], [100, 100, 100]);
  s.meta.mostRecentQuarter = '2026-06-30';
  fs.writeFileSync(path.join(snaps, 'REVIEWX.json'), JSON.stringify(s));
  // The store as an earlier run wrote it before the amendment: Q2 = 250 - 100, filed 01.08.
  const seed = store(P.pitSingleQuarters(facts));
  assert.equal(run(s, seed).fill?.current, 150, 'before: the derived Q2 fills');
  fs.writeFileSync(path.join(dir, 'us.json'), JSON.stringify(seed));
  let prev = seed;
  for (const day of ['2026-11-11', '2026-11-12']) {
    const r = await main({ markets: ['us'], dir, tickers: [], priority: new Map(), usBoard: new Set(['REVIEWX']), snapshotDirs: [snaps], cikMap: {},
      secTickers: async () => ({ REVIEWX: { cik: '0000000001' } }), secFacts: async () => ({ facts: { 'us-gaap': { Revenues: { units: { USD: [...facts, amendment] } } } } }),
      log: () => {}, now: () => new Date(day + 'T09:00:00Z') });
    assert.equal(r.exitCode, 0);
    const next = JSON.parse(fs.readFileSync(path.join(dir, 'us.json'), 'utf8'));
    S.assertAppendOnly(prev, next); prev = next;
    assert.equal(run(s, next).fill ?? null, null, day + ': the amended operand keeps Q2 open');
  }
  const before = X.secQuartersKnown(prev.companies.REVIEWX, 'Revenues', '2026-09-14').find((q) => q.end === '2026-06-30');
  assert.equal(before?.val, 150, 'a reader before the amendment still sees the figure known then');
});

test('Codex R4 P1-B: alternative cumulative figures are compared after subtraction (250/251 minus 100; a year 400/400.8/401.6), in every order', () => {
  const h1 = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2026-01-02', '2026-03-31', 100, '2026-05-01'), f('2026-01-01', '2026-06-30', 250, '2026-08-01'), f('2026-01-02', '2026-06-30', 251, '2026-08-01')];
  for (const xs of perms(h1)) assert.equal(P.pitSingleQuarters(xs).find((q) => q.end === '2026-06-30').derivation, 'restatement-conflict');
  const quarters = [f('2025-01-01', '2025-03-31', 100, '2025-05-01'), f('2025-04-01', '2025-06-30', 100, '2025-08-01'), f('2025-07-01', '2025-09-30', 100, '2025-11-01')];
  const years = [400, 400.8, 401.6].map((v, i) => f('2025-01-0' + (1 + i), '2025-12-31', v, '2026-02-01', '10-K', 'y' + i));
  for (const xs of perms([...quarters, ...years])) assert.equal(P.pitSingleQuarters(xs).find((q) => q.end === '2025-12-31').derivation, 'restatement-conflict');
});

test('Codex R4 P2-D: a data day that is no plain day string (an array, a day with trailing text) holds; the derivation knows nothing on such a day', () => {
  for (const day of [['2026-11-11'], '2026-11-11garbage', 20261111, '2026-11-11Tgarbage', '2026-11-11T99:99:99Z', '2026-11-11T']) {
    const s = snapshot(); s.meta.asOf = day; s.meta.fetchedAt = day;
    assert.equal(run(s, store(P.pitSingleQuarters([...hist, direct]))).fill ?? null, null, JSON.stringify(day));
    assert.deepEqual(P.pitSingleQuarters([...hist, direct], { asOf: day }), [], JSON.stringify(day));
  }
  assert.equal(P.pitSingleQuarters([...hist, direct], { asOf: '2026-11-11' }).length > 0, true);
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

test('blind delta check F4: two figures of one filing day count as the same only within 0.02 % when the store is read', () => {
  const obs = (val, accn) => ({ start: '2026-04-01', val, filed: '2026-08-01', form: '10-Q', accn, days: 90, derivation: 'reported-3M', confirmedBy: [] });
  const company = (v2) => ({ cik: '0000000001', Revenues: { '2026-06-30': [obs(150, 'a'), obs(v2, 'b')] } });
  const read = (v2) => X.secQuartersKnown(company(v2), 'Revenues', '2026-11-11').find((q) => q.end === '2026-06-30');
  assert.deepEqual([read(150.029).derivation, read(150.029).val], ['reported-3M', 150], '0.0193 % apart: one figure');
  assert.equal(read(150.031).derivation, 'restatement-conflict', '0.0207 % apart: the day is split, the period stays open');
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

test('Codex R5b: a conflict known since 15.09. stays open on a later data day although the same figure is filed again on 11.11.', async () => {
  const seedFacts = [f('2026-01-01', '2026-03-31', 100, '2026-05-01'), f('2026-01-01', '2026-03-31', 100, '2026-09-01', '10-Q', 'repeat-q1'), f('2026-01-01', '2026-06-30', 250, '2026-08-01'),
    f('2025-10-01', '2025-12-31', 100, '2026-02-01', '10-K'), f('2025-07-01', '2025-09-30', 100, '2025-11-01'), f('2025-04-01', '2025-06-30', 100, '2025-08-01')];
  const facts = [...seedFacts, f('2026-01-02', '2026-06-30', 251, '2026-09-15', '10-Q/A', 'g1'), f('2026-01-02', '2026-06-30', 251, '2026-11-11', '10-Q', 'g2')];
  for (const xs of perms(facts.slice(-3))) {
    const q2 = P.pitSingleQuarters([...facts.slice(0, -3), ...xs]).find((q) => q.end === '2026-06-30');
    assert.deepEqual([q2.derivation, q2.filed], ['restatement-conflict', '2026-09-15']);
  }
  // An older run stored Q2 = 250 - 100 filed 01.09.; the writer runs on 12.11.
  const seed = store([{ end: '2026-06-30', start: '2026-03-31', val: 150, filed: '2026-09-01', form: '10-Q', accn: 'old', days: 91, derivation: 'YTD-minus-YTD' },
    ...P.pitSingleQuarters(seedFacts).filter((q) => q.end !== '2026-06-30')]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-r5b-')), snaps = path.join(dir, 'snaps');
  fs.mkdirSync(snaps);
  const s = snapshot(['2026-03-31', '2025-12-31', '2025-09-30'], [100, 100, 100]);
  s.meta.mostRecentQuarter = '2026-06-30';
  fs.writeFileSync(path.join(snaps, 'REVIEWX.json'), JSON.stringify(s));
  fs.writeFileSync(path.join(dir, 'us.json'), JSON.stringify(seed));
  const r = await main({ markets: ['us'], dir, tickers: [], priority: new Map(), usBoard: new Set(['REVIEWX']), snapshotDirs: [snaps], cikMap: {},
    secTickers: async () => ({ REVIEWX: { cik: '0000000001' } }), secFacts: async () => ({ facts: { 'us-gaap': { Revenues: { units: { USD: facts } } } } }),
    log: () => {}, now: () => new Date('2026-11-12T09:00:00Z') });
  assert.equal(r.exitCode, 0);
  const next = JSON.parse(fs.readFileSync(path.join(dir, 'us.json'), 'utf8'));
  S.assertAppendOnly(seed, next);
  const at = (day) => run(snapshot(['2026-03-31', '2025-12-31', '2025-09-30'], [100, 100, 100], day), next).fill?.current ?? null;
  assert.equal(at('2026-09-14'), 150, 'before the amendment the stored figure stands');
  assert.equal(at('2026-09-16'), null, 'from the first trading day after 15.09. the quarter is open');
  assert.equal(at('2026-11-11'), null, 'the repeat of 11.11. is not yet known, the September conflict is');
  const later = { ...next.companies.REVIEWX, Revenues: { ...next.companies.REVIEWX.Revenues, '2026-06-30': [...next.companies.REVIEWX.Revenues['2026-06-30'], { start: '2026-03-31', val: 150, filed: '2026-12-01', form: '10-Q', accn: 'newer', days: 91, derivation: 'YTD-minus-YTD', confirmedBy: [] }] } };
  assert.equal(X.secQuartersKnown(later, 'Revenues', '2026-12-10').find((q) => q.end === '2026-06-30').derivation, 'restatement-conflict', 'a newer stored figure never revives a known conflict');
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

test('Codex R6: an hour 24 timestamp is no data day', () => {
  const s = snapshot(); s.meta.asOf = '2026-11-11T24:00:00Z'; s.meta.fetchedAt = s.meta.asOf;
  assert.equal(run(s, store(P.pitSingleQuarters([...hist, direct]))).fill ?? null, null);
});

// Codex R1 on #85 of 05.12.2026 (P1): an amendment that moves a quarter end by a day (30.06. to 29.06.) is the same quarter.
const shiftYear = [f('2024-10-01', '2024-12-31', 80, '2025-02-03', '10-K'), f('2025-01-01', '2025-03-31', 100, '2025-05-01'),
  f('2025-04-01', '2025-06-30', 100, '2025-08-01'), f('2025-07-01', '2025-09-30', 100, '2025-11-03'), f('2025-01-01', '2025-12-31', 400, '2026-02-02', '10-K')];
const shiftSnap = (asOf) => { const s = snapshot(['2025-09-30', '2025-06-30', '2025-03-31', '2024-12-31'], [100, 100, 100, 80], asOf); s.meta.mostRecentQuarter = '2025-12-31'; return s; };
const q4Of = (facts, asOf) => P.pitSingleQuarters(facts, { asOf }).find((q) => q.end === '2025-12-31');

test('Codex R1 05.12. P1: a second-quarter amendment moved to 29.06. with another figure revokes the stored derived fourth quarter from its effective day on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-r7-')), snaps = path.join(dir, 'snaps');
  fs.mkdirSync(snaps);
  fs.writeFileSync(path.join(snaps, 'REVIEWX.json'), JSON.stringify(shiftSnap('2026-03-03')));
  const seed = store(P.pitSingleQuarters(shiftYear, { asOf: '2026-02-03' }));
  assert.equal(seed.companies.REVIEWX.Revenues['2025-12-31'][0].derivation, 'year-minus-three-quarters');
  fs.writeFileSync(path.join(dir, 'us.json'), JSON.stringify(seed));
  const amended = [...shiftYear, f('2025-04-01', '2025-06-29', 110, '2026-03-02', '10-Q/A')];
  for (const xs of both(amended)) {
    const m = q4Of(xs, '2026-03-03');
    assert.equal(m?.derivation, 'restatement-conflict', 'the fourth quarter is open');
    assert.equal(m.filed, '2026-03-02', 'dated by the amendment');
  }
  const r = await main({ markets: ['us'], dir, tickers: [], priority: new Map(), usBoard: new Set(['REVIEWX']), snapshotDirs: [snaps], cikMap: {},
    secTickers: async () => ({ REVIEWX: { cik: '0000000001' } }), secFacts: async () => ({ facts: { 'us-gaap': { Revenues: { units: { USD: amended } } } } }),
    log: () => {}, now: () => new Date('2026-03-03T09:00:00Z') });
  assert.equal(r.exitCode, 0);
  const next = JSON.parse(fs.readFileSync(path.join(dir, 'us.json'), 'utf8'));
  S.assertAppendOnly(seed, next);
  assert.ok(next.companies.REVIEWX.Revenues['2025-12-31'].some((o) => o.derivation === 'restatement-conflict' && o.filed === '2026-03-02'), 'a dated marker was appended');
  assert.equal(run(shiftSnap('2026-03-02'), next).fill?.current, 100, 'before the effective day (03.03.) the derived Q4 still counts');
  assert.equal(run(shiftSnap('2026-03-03'), next).fill ?? null, null, 'from the effective day on the old Q4 no longer fills');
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

// Codex R1 on #85 of 05.12.2026 (P2): a 53-week quarter pair (18.09.2026 against 12.09.2025, 371 days) whose end lies within
// 15 days of the vendor's fiscal year end (30.09.) stays a valid pair; the year end only decides that the quarter is not older.
test('Codex R1 05.12. P2: a 53-week quarter pair 371 days apart next to the fiscal year end 30.09. shows the quarter (32 %), not the year (10 %)', () => {
  const R = require('../lib/rev-growth-basis.js');
  const obs = (start, end, val, filed) => ({ start, val, filed, form: '10-K', days: (Date.parse(end) - Date.parse(start)) / 864e5, derivation: 'reported-3M', confirmedBy: [] });
  const st = { schemaVersion: 1, market: 'US', currency: 'USD', unit: 1, sources: {}, companies: { REVIEWX: { cik: '0000000001', Revenues: {
    '2026-09-18': [obs('2026-06-12', '2026-09-18', 132, '2026-11-02')], '2025-09-12': [obs('2025-06-13', '2025-09-12', 100, '2025-11-03')],
    '2026-06-12': [obs('2026-03-13', '2026-06-12', 90, '2026-08-03')], '2026-03-13': [obs('2025-12-12', '2026-03-13', 80, '2026-05-04')] } } } };
  const s = snapshot(['2026-06-12', '2026-03-13', '2025-09-12'], [90, 80, 100], '2026-11-04');
  s.annual = { annualRev: [440, 400], annualRevEnds: ['2026-09-30', '2025-09-30'] };
  const out = X.applyExchangeCheck(s, { mode: 'fill-only', usFill: true, context: { stores: { us: st }, baseline: { rows: new Map() } } });
  assert.equal(out.result.fill.sourceEnd, '2026-09-30');
  const leg = R.revGrowthLeg(out.snapshot);
  assert.equal(leg.basis, 'quarter');
  assert.equal(Math.round(leg.pct), 32);
  assert.equal(leg.periodEnd, '2026-09-18');
  assert.equal(leg.priorPeriodEnd, '2025-09-12');
  assert.equal(leg.sourcePeriodEnd, '2026-09-30', 'the fiscal year end still decides the selection');
});

// Opus pre-review of #85, 05.12.2026 (P3-1): a second quarter 2025 reported as 100 to 30.06. and derived as 110 to 28.06. from a
// later half year (starts 01.04. and 31.03. are no clash of one span) is one quarter with two figures; both ends turn open from the
// half year's filing on, and the reader takes neither as the year-ago quarter of Q2 2026 (121 against 110 gave 10 % instead of 21 %).
test('Opus 05.12. P3-1: twin ends 28.06./30.06. with 110 and 100 both turn open; no fill takes either as the year-ago quarter, in both orders', () => {
  const facts = [f('2025-01-01', '2025-03-31', 100, '2025-05-01'), f('2025-04-01', '2025-06-30', 100, '2025-08-01'), f('2025-07-01', '2025-09-30', 100, '2025-11-03'),
    f('2025-01-01', '2025-12-31', 400, '2026-02-02', '10-K'), f('2026-01-01', '2026-03-31', 110, '2026-05-01'), f('2026-03-29', '2026-06-27', 121, '2026-08-03')];
  const h1 = f('2025-01-01', '2025-06-28', 210, '2026-08-03');
  const s = snapshot(['2026-03-31', '2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31'], [110, 100, 100, 100, 100], '2026-08-05');
  assert.equal(run(s, store(P.pitSingleQuarters(facts, { asOf: '2026-08-05' }))).fill?.current, 121, 'premise: without the half year it fills');
  for (const xs of both([...facts, h1])) {
    const at = (asOf) => new Map(P.pitSingleQuarters(xs, { asOf }).map((q) => [q.end, q]));
    assert.equal(at('2026-08-03').get('2025-06-30').derivation, 'reported-3M', 'not known yet on the filing day');
    const qs = at('2026-08-05'), a = qs.get('2025-06-30'), b = qs.get('2025-06-28');
    assert.equal(a.derivation, 'restatement-conflict');
    assert.equal(b.derivation, 'restatement-conflict');
    assert.equal(a.filed, '2026-08-03', 'dated by the half year');
    assert.equal(a.conflictsWith.val, 110);
    assert.equal(b.conflictsWith.val, 100);
    assert.equal(run(s, store(P.pitSingleQuarters(xs, { asOf: '2026-08-05' }))).fill ?? null, null);
  }
});

// P3-2 (a): figures that disagree in one quarter slot keep the year-minus-three-quarters way, so they reach the fourth quarter.
// Dropping that way left the year minus the nine months to 28.09. (400 - 310 = 90) as the only way, against 100 over 30.09.
test('Opus 05.12. P3-2a: third-quarter twins 28.09./30.09. (110, 100) next to a nine-month figure leave the fourth quarter open, not 90, in both orders', () => {
  const facts = [f('2025-01-01', '2025-03-31', 100, '2025-05-01'), f('2025-04-01', '2025-06-30', 100, '2025-08-01'), f('2025-01-01', '2025-06-30', 200, '2025-08-01'),
    f('2025-07-01', '2025-09-30', 100, '2025-11-03'), f('2025-01-01', '2025-09-28', 310, '2025-11-03'), f('2025-01-01', '2025-12-31', 400, '2026-02-02', '10-K')];
  for (const xs of both(facts)) {
    const q = q4Of(xs, '2026-02-04');
    assert.equal(q?.derivation, 'restatement-conflict');
    assert.equal(q.conflictsWith.val, 100);
  }
});

// P3-2 (b): a slot head with a figure (Q2 100 to 29.06.) and a twin marker with the same figure (Q2 to 30.06. from a contested
// half year 200/220 minus Q1 100): the marker takes the slot, so the fourth quarter is open instead of 400 - 300 = 100.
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

// P3-5: a fill whose sourceEnd is no valid day keeps the quarter's own end as its source end (it was null, so the year could
// never be judged newer).
test('Opus 05.12. P3-5: an invalid sourceEnd of a fill falls back to the quarter end, not to null', () => {
  const { quarterCandidate } = require('../lib/g31-recency.js');
  const fill = { current: 121, prior: 100, end: '2026-09-30', priorEnd: '2025-09-30' };
  for (const sourceEnd of ['2026-99-99', null, 'kaputt']) {
    const q = quarterCandidate({ meta: { secQuarterFill: { ...fill, sourceEnd } } });
    assert.equal(Math.round(q.pct), 21, String(sourceEnd));
    assert.equal(q.sourcePeriodEnd, '2026-09-30', String(sourceEnd));
  }
  assert.equal(quarterCandidate({ meta: { secQuarterFill: { ...fill, sourceEnd: '2026-10-03' } } }).sourcePeriodEnd, '2026-10-03');
});
