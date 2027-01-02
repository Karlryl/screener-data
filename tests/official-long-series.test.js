'use strict';
// tests/official-long-series.test.js: the pairs of fiscal years in the scoring snapshot (lib/official-snapshot.js, W17) and how far back the scoring reads them.
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
const { officialSnapshot } = require('../lib/official-snapshot.js');
const { officialStatements } = require('../lib/sec-official-statements.js');
const { yearPairs } = require('../lib/sec-long-years.js');
const { cycleYears, refuseMeasured, OPTION } = require('../lib/cycle-window.js');
const { comparedYears, cycleHold } = require('../src/scoring/score.js');
const { capitalEfficiency, roicStability } = require('../src/scoring/axes.js');
const load = (...at) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', ...at), 'utf8'));
const RAW = load('official-snapshot', 'raw.json').AIR, PARTS = load('official-snapshot', 'parts.json'), ASOF = '2026-12-19';
const fbin = (() => { const f = load('sec-long-years', 'fbin.json'), opt = { asOf: ASOF, sic: f.sic, filings: f.filings, prints: f.prints }, s = officialStatements(f.facts, opt);
  return { ...s, cik: f.cik, sic: f.sic, yearPairs: yearPairs(f.facts, s, opt) }; })();
const change = (fn) => { const c = structuredClone(fbin); fn(c); return c; };
const build = (statements, raw = RAW) => officialSnapshot(raw, { statements, fx: { rates: PARTS.usdPerUnit } });

test('changes and signs only, each with its filing; everything else in the record stays as it was', () => {
  const { snapshot, sources, empty } = build(fbin), box = snapshot.yearPairs, { yearPairs: gone, ...without } = fbin, plain = build(without);
  assert.deepEqual(Object.keys(box), ['ends', 'revenueChange', 'signNewer', 'signOlder', 'noOperatingIncome', 'withoutPair']);
  assert.deepEqual([box.noOperatingIncome.slice(0, 6), box.withoutPair], [Array(6).fill(false), []]);
  assert.ok(box.ends.length >= 7 && box.revenueChange.length === box.ends.length - 1);
  assert.deepEqual(box.revenueChange.slice(0, 6).map((x) => Math.round(x * 1000) / 1000), [0.968, 0.996, 0.98, 0.984, 1.326, 1.057]);
  assert.ok([...box.signNewer.slice(0, 6), ...box.signOlder.slice(0, 6)].every((x) => x === 1));
  assert.ok([...box.revenueChange, ...box.signNewer, ...box.signOlder].every((x) => x === null || Math.abs(x) < 20), 'an amount got into the record');
  const { yearPairs: block, ...rest } = snapshot;
  assert.deepEqual(rest, plain.snapshot);
  assert.deepEqual([sources['yearPairs.revenueChange[5]'].accns, sources['yearPairs.revenueChange[5]'].end, sources['yearPairs.signOlder[5]'].end], [['0000950170-22-002294'], '2020-12-31', '2019-12-31']);
  for (const k of Object.keys(box)) box[k].forEach((x, i) => assert.ok(x === null ? empty[`yearPairs.${k}[${i}]`] : sources[`yearPairs.${k}[${i}]`], `${k}[${i}] says neither where it is from nor why it is empty`));
});

test('an open pair is null with its reason; a pair with a flaw is refused, the others stay', () => {
  const at = (fn) => { const { snapshot, empty } = build(change((c) => fn(c.yearPairs.pairs))); return [snapshot.yearPairs.revenueChange[1], snapshot.yearPairs.signNewer[1], empty['yearPairs.revenueChange[1]'], empty['yearPairs.signOlder[1]'], snapshot.yearPairs.revenueChange[0] > 0]; };
  assert.deepEqual(at((p) => { delete p[1].revenue; p[1].open = { revenue: 'revenue-not-positive' }; }), [null, 1, 'statements:revenue-not-positive', undefined, true]);
  assert.deepEqual(at((p) => { p[1].revenue.older = 0; }), [null, 1, 'refused:value-is-no-number', undefined, true]);
  assert.deepEqual(at((p) => { p[1].revenue.unit = 'EUR'; p[1].operatingIncome.unit = 'EUR'; }), [null, null, 'refused:currency', 'refused:currency', true]);
  assert.deepEqual(at((p) => { delete p[1].accn; }), [null, null, 'refused:label-incomplete', 'refused:label-incomplete', true]);
});

test('pairs that do not belong to the fiscal years of the record give no history at all', () => {
  for (const fn of [(y) => y.ends.shift(), (y) => { y.pairs[2].older = '2021-12-31'; }, (y) => { y.ends = y.ends.slice(1); y.pairs = y.pairs.slice(1); }]) {
    const { snapshot, empty } = build(change((c) => fn(c.yearPairs)));
    assert.deepEqual([snapshot.yearPairs, empty['yearPairs.ends[0]']], [{ ends: [], revenueChange: [], signNewer: [], signOlder: [], noOperatingIncome: [], withoutPair: fbin.years.map((y) => y.end) }, 'refused:pairs-do-not-fit-the-fiscal-years']);
    assert.equal(cycleHold(snapshot, 0.2).reason, 'cycle-year-missing', 'a refused chain is no short history');
  }
});

test('the record says where a statement was read and prints no operating result, and which years no pair covers', () => {
  const flags = (fn) => { const { snapshot, empty } = build(change((c) => c.yearPairs.pairs.forEach((p, i) => { if (i < 6) fn(p, i); }))); return [snapshot.yearPairs.noOperatingIncome.slice(0, 6), empty['yearPairs.noOperatingIncome[2]'], cycleHold(snapshot, 0.01)?.reason ?? null]; };
  const without = (why, source = 'page') => (p) => { delete p.operatingIncome; p.open = { operatingIncome: why }; p.source = source; p.revenue.newer = p.revenue.older / 2; };
  assert.deepEqual(flags(without('not-on-statement')), [Array(6).fill(true), undefined, 'cycle-no-operating-result']);
  // Another reason is no proof: a row under another name, a filing nobody read, a figure of companyfacts without its page.
  for (const why of ['label-names-another-line', 'not-in-the-filing', 'withdrawn-by-issuer', 'no-filing-prints-both-years']) assert.deepEqual(flags(without(why)), [Array(6).fill(null), 'statements:' + why, 'cycle-year-missing'], why);
  assert.deepEqual(flags(without('not-on-statement', 'companyfacts')), [Array(6).fill(null), 'statements:not-on-statement', 'cycle-year-missing']);
  assert.deepEqual(flags((p, i) => without(i === 2 ? 'not-in-the-filing' : 'not-on-statement')(p)), [[true, true, null, true, true, true], 'statements:not-in-the-filing', 'cycle-year-missing'], 'a mixed history');
  // Tanger: seven years in the statements, one end in the chain. Healthcare Realty: the years before belong to another history and are no gap.
  const one = change((c) => { c.yearPairs.ends.length = 1; c.yearPairs.pairs = []; }), cut = structuredClone(one); cut.yearPairs.cut = { filed: '2026-01-01', year: '2024-12-31', why: 'other-figures-for-the-year-before' };
  assert.deepEqual([build(one).snapshot.yearPairs.withoutPair, cycleHold(build(one).snapshot, 0.2)?.reason], [fbin.years.slice(1).map((y) => y.end), 'cycle-year-missing']);
  assert.deepEqual([build(cut).snapshot.yearPairs.withoutPair, cycleHold(build(cut).snapshot, 0.2)], [[], null]);
});

test('nothing of the vendor passes: neither its long series nor a block of this name', () => {
  const raw = { ...RAW, secAnnual: { annualOpInc: [9e9, -8e9, 7e9], annualRev: [{ value: 9e10 }] }, yearPairs: { ends: ['2025-12-27'], revenueChange: [0.1], signNewer: [-1], signOlder: [1] } };
  const { snapshot } = build(fbin, raw), { yearPairs: gone, ...without } = fbin, bare = build(without, raw);
  assert.deepEqual(['secAnnual' in snapshot, snapshot.yearPairs.revenueChange[0] > 0.9], [false, true]);
  assert.deepEqual(['secAnnual' in bare.snapshot, 'yearPairs' in bare.snapshot], [false, false]);
  assert.equal(bare.empty['yearPairs.revenueChange[0]'], 'no-official-row');
});

test('the return on capital reads the seven printed years, with the pairs in the record or without', () => {
  const { snapshot } = build(fbin), { yearPairs: gone, ...rest } = snapshot;
  for (const f of [capitalEfficiency, roicStability]) assert.deepEqual(f(snapshot), f(rest));
});

/** Runs with other variables in the environment and puts the old ones back. */
const within = (vars, fn) => { const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]])); const set = (o) => { for (const [k, v] of Object.entries(o)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }; set(vars); try { return fn(); } finally { set(old); } };
const local = (n) => ({ CI: undefined, GITHUB_ACTIONS: undefined, [OPTION]: n });

test('the scoring compares seven fiscal years; a local measurement may compare up to seventeen', () => {
  const ends = Array.from({ length: 17 }, (_, i) => `${2025 - i}-12-31`), of = (list) => ({ officialRecord: 'lib/official-snapshot.js v1', yearPairs: { ends: list, revenueChange: list.slice(1).map((_, i) => (i === 9 ? 0.5 : 1)), signNewer: list.slice(1).map(() => 1), signOlder: list.slice(1).map(() => 1) } });
  assert.deepEqual([comparedYears(of(ends)).years, comparedYears(of(ends)).fall, comparedYears(of(ends)).openRevenue], [7, 0, 0]);
  within(local('17'), () => assert.deepEqual([comparedYears(of(ends)).years, comparedYears(of(ends)).fall], [17, 0.5]));
  // Over a gap the days count, not the number of rows: seven fiscal years end six years before the newest one, whatever is missing between.
  const gap = ends.filter((e) => !/^202[34]/.test(e));
  assert.deepEqual([comparedYears(of(gap)).years, within(local('17'), () => comparedYears(of(gap)).years)], [5, 15]);
});

test('the measuring option: a whole number from 7 to 17, never on GitHub, and nothing of it can be published', () => {
  assert.equal(cycleYears({}), 7);
  assert.deepEqual([cycleYears({ [OPTION]: '17' }), cycleYears({ [OPTION]: '' })], [17, 7]);
  for (const bad of ['6', '18', '7.5', '-9', 'all', '017', ' 9']) assert.throws(() => cycleYears({ [OPTION]: bad }), /7 to 17/, bad);
  for (const run of [{ GITHUB_ACTIONS: 'true' }, { CI: '1' }]) assert.throws(() => cycleYears({ ...run, [OPTION]: '17' }), /never for a run that publishes/);
  for (const run of [{ GITHUB_ACTIONS: 'true' }, { CI: '1' }]) assert.equal(cycleYears(run), 7);
  assert.throws(() => refuseMeasured({ ticker: 'X' }, { [OPTION]: '17' }), /not published/);
  assert.throws(() => refuseMeasured({ ticker: 'X', cycleYears: 7, measuredCycleYears: 17 }, {}), /not published/);
  assert.doesNotThrow(() => refuseMeasured({ ticker: 'X', cycleYears: 7 }, {}));
  const flows = path.join(__dirname, '..', '.github', 'workflows');
  for (const f of fs.readdirSync(flows)) assert.ok(!fs.readFileSync(path.join(flows, f), 'utf8').includes(OPTION), f + ' sets the measuring option');
});
