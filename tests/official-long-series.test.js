'use strict';
// tests/official-long-series.test.js: the long series in the scoring snapshot (lib/official-snapshot.js, W17) and what the scoring makes of it.
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
const { officialSnapshot } = require('../lib/official-snapshot.js');
const { filedStatements } = require('../lib/sec-official-statements.js');
const { longYears } = require('../lib/sec-long-years.js');
const { cycleDamperFactor, cycleSeriesPair } = require('../src/scoring/score.js');
const { capitalEfficiency, roicStability } = require('../src/scoring/axes.js');
const load = (...at) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', ...at), 'utf8'));
const RAW = load('official-snapshot', 'raw.json').AIR, PARTS = load('official-snapshot', 'parts.json');
const FX = { rates: PARTS.usdPerUnit }, ASOF = '2026-12-19', M = 1e6;
// The facts of the 10-Ks stand in for the printed years here; the reader of the pages has tests of its own.
const nrg = (() => { const facts = load('sec-long-years', 'nrg.json'), opt = { asOf: ASOF, sic: 4911 }, s = filedStatements(facts, opt);
  Object.assign(s.years.find((y) => y.end === '2021-12-31').revenue, { value: 26989 * M, concept: 'Revenues' }); // as the page prints it; the facts alone give the contract part
  return { ...s, cik: '0001013871', sic: '4911', longYears: longYears(facts, s, opt) }; })();
const without = ({ longYears: gone, ...s }) => s;
const change = (fn) => { const c = JSON.parse(JSON.stringify(nrg)); fn(c); return c; };
const build = (statements, raw = RAW) => officialSnapshot(raw, { statements, fx: FX });
const amounts = (list) => list.map((x) => (x === null ? null : x.value / M));
const T = 0.2; // a threshold near the learned one of 27.12.2026 (0.193)

test('the printed years stay as they are; the long series begins with them and goes on with the older ones', () => {
  const { snapshot, sources, empty } = build(nrg), plain = build(without(nrg)), long = snapshot.secAnnual;
  assert.deepEqual(Object.keys(long).sort(), ['annualOpInc', 'annualRev', 'yearEnds']);
  assert.equal(snapshot.annual.annualRev.length, 7);
  assert.deepEqual(long.annualOpInc.slice(0, 7), snapshot.annual.annualOpInc);
  assert.deepEqual([long.yearEnds[7], ...amounts(long.annualOpInc).slice(7, 12)], ['2018-12-31', 982, -741, 33, -4051, 1271]);
  assert.deepEqual(amounts(long.annualRev).slice(7, 12), [9478, 9074, 8915, 12328, 15868]);
  for (const k of Object.keys(long)) assert.equal(long[k].length, long.yearEnds.length, k + ': one place per year in every series');
  // Everything outside the block is what it was, and each figure names its filing.
  const { secAnnual, ...rest } = snapshot;
  assert.deepEqual(rest, plain.snapshot);
  assert.deepEqual([sources['secAnnual.annualOpInc[10].value'].accns, sources['secAnnual.annualOpInc[10].value'].end], [['0001013871-18-000011'], '2015-12-31']);
  for (const k of ['annualOpInc', 'annualRev']) long[k].forEach((x, i) => assert.ok(x === null ? empty[`secAnnual.${k}[${i}]`] : sources[`secAnnual.${k}[${i}].value`], `${k}[${i}] has a source or a reason`));
});

test('the cycle deduction of NRG comes back with the older years, and only with them', () => {
  assert.equal(cycleDamperFactor(build(without(nrg)).snapshot, T), 1);
  assert.equal(cycleDamperFactor(build(nrg).snapshot, T), 0.4);
  const pair = cycleSeriesPair(build(nrg).snapshot);
  assert.ok(pair.op.length > 7 && pair.rev.length > 7);
});

test('the return on capital keeps the printed years: the older balance sheets are in the store, not in the snapshot', () => {
  assert.ok(nrg.longYears.years[0].assets.value > 0 && nrg.longYears.years[0].currentLiabilities.value > 0);
  const long = build(nrg).snapshot, short = build(without(nrg)).snapshot;
  assert.deepEqual([capitalEfficiency(long), roicStability(long)], [capitalEfficiency(short), roicStability(short)]);
  assert.ok(Number.isFinite(roicStability(long)), 'the seven printed years are enough for its six');
});

test('the newest year decides as before: empty on the page, the pair stays empty', () => {
  const s = change((c) => { c.years[0].revenue = { value: null, reason: 'two-revenue-totals-on-the-statement' }; });
  const { snapshot, empty } = build(s);
  assert.equal(snapshot.secAnnual.annualRev[0], null);
  assert.match(empty['secAnnual.annualRev[0]'], /two-revenue-totals-on-the-statement/);
  assert.deepEqual(cycleSeriesPair(snapshot), { op: [], rev: [] });
});

test('a printed year without a page is answered by the older ones, a refused one is not', () => {
  const cell = nrg.years[6].revenue, end = nrg.years[6].end;
  const page = build(change((c) => { c.years[6].revenue = { value: null, reason: 'statement-not-read' }; c.longYears.years.unshift({ end, revenue: cell }); })).snapshot;
  assert.deepEqual([page.annual.annualRev[6], page.secAnnual.annualRev[6].value / M], [null, 9821]);
  const refused = build(change((c) => { c.years[6].revenue = { value: null, reason: 'several-revenue-rows-without-a-total' }; }));
  assert.equal(refused.snapshot.secAnnual.annualRev[6], null);
});

test('no older years, a gap before them or a figure in another unit: no block at all', () => {
  assert.equal('secAnnual' in build(without(nrg)).snapshot, false);
  assert.equal('secAnnual' in build(change((c) => { c.longYears.years.splice(0, 1); })).snapshot, false, 'the year after the last printed one is missing');
  assert.equal('secAnnual' in build(change((c) => { c.longYears.years[3].revenue.unit = 'EUR'; })).snapshot, false);
  const gap = build(change((c) => { c.longYears.years.splice(3, 1); })).snapshot.secAnnual;
  assert.equal(gap.yearEnds.length, 10, 'a gap further back ends the series there');
  const nameless = build(change((c) => { delete c.longYears.years[1].revenue.accn; }));
  assert.deepEqual([nameless.snapshot.secAnnual.annualRev[8], nameless.empty['secAnnual.annualRev[8]']], [null, 'refused:label-incomplete:accn']);
});

test('a series the vendor snapshot carries never passes', () => {
  const raw = { ...RAW, secAnnual: { annualOpInc: [9e9, -8e9, 7e9], annualRev: [{ value: 9e10 }], annualAssets: [], annualShares: [1] } };
  assert.deepEqual(build(nrg, raw).snapshot, build(nrg).snapshot);
  const { snapshot, empty } = build(without(nrg), raw);
  assert.equal('secAnnual' in snapshot, false);
  assert.deepEqual([empty['secAnnual.annualOpInc[1]'], empty['secAnnual.annualRev[0].value']], ['no-official-row', 'no-official-row']);
});

test('the older years are turned into US dollars once, with the rate of the record', () => {
  const cad = change((c) => { c.currency = 'CAD'; for (const list of [c.years, c.balance, c.quarters, c.longYears.years]) for (const row of list) for (const x of Object.values(row)) if (x && x.unit === 'USD') x.unit = 'CAD'; });
  const { snapshot, sources } = build(cad), rate = FX.rates.CAD.usdPerUnit ?? FX.rates.CAD.rate;
  if (!snapshot.secAnnual) assert.fail('no block for a firm that reports in Canadian dollars');
  assert.ok(Math.abs(snapshot.secAnnual.annualOpInc[7].value / (982 * M) - snapshot.secAnnual.annualRev[7].value / (9478 * M)) < 1e-12 && snapshot.secAnnual.annualOpInc[7].value < 982 * M, String(rate));
  assert.equal(sources['secAnnual.annualRev[7].value'].originalValue, 9478 * M);
});
