'use strict';
// tests/sec-splits.test.js: one share basis per series across splits (W17 b6). The fixtures under fixtures/sec-splits are cut
// from real companyfacts of O'Reilly, Lucid, CrowdStrike, Capital One, Southern Copper and Madrigal; the split readings are those of configs/sec-splits.json.
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
const { filedStatements } = require('../lib/sec-official-statements.js');
const { openSplits } = require('../lib/sec-splits.js');
const ENTRIES = require('../configs/sec-splits.json').entries;

const real = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-splits', name + '.json'), 'utf8'));
const readings = (cik) => ENTRIES.filter((e) => e.cik === cik);
const ORLY = '0000898173', LCID = '0001811210', CRWD = '0001535527';
const run = (name, cik, more = {}) => filedStatements(real(name), { asOf: '2026-12-19', splits: readings(cik), ...more });
const mio = (c) => (c.value === null ? c.reason : Math.round(c.value / 1e5) / 10);
const q = (o, end) => o.quarters.find((r) => r.end === end).dilutedShares;
const y = (o, end) => o.years.find((r) => r.end === end).dilutedShares;

test("O'Reilly, real: a 15-for-1 split; restated quarters take the later value, one without a restatement is multiplied", () => {
  const o = run('orly', ORLY);
  assert.deepEqual([mio(q(o, '2026-09-30')), mio(q(o, '2025-03-31')), mio(q(o, '2024-06-30'))], [812.2, 864.3, 885.7]);
  assert.equal(q(o, '2024-06-30').splitRatio, undefined, 'the restated figure needs no arithmetic');
  assert.ok(q(o, '2024-06-30').restated);
  const old = q(o, '2024-03-31');
  assert.deepEqual([mio(old), old.filedValue, old.splitRatio, old.splits[0].effective, old.splits[0].accn], [891.8, 59454000, 15, '2025-06-10', readings(ORLY)[0].accn]);
  assert.deepEqual(o.quarters.filter((r) => r.dilutedShares.value !== null && r.dilutedShares.value < 2e8), [], 'no cell of the old basis is left');
});

test('Lucid, real: a 1-for-10 reverse split works the same way downwards', () => {
  const o = run('lcid', LCID);
  assert.deepEqual([mio(q(o, '2026-09-30')), mio(q(o, '2025-03-31')), mio(q(o, '2024-06-30'))], [394.6, 303.6, 231]);
  assert.deepEqual([q(o, '2024-06-30').filedValue, q(o, '2024-06-30').splitRatio], [2310360525, 0.1]);
});

test('CrowdStrike, real: the quarter filed between announcement and split, with no restated version, is multiplied by four', () => {
  const o = run('crwd', CRWD);
  const april = q(o, '2026-04-30');
  assert.deepEqual([mio(april), mio({ value: april.filedValue }), april.splitRatio, april.filed], [1031.5, 257.9, 4, '2026-06-04']);
  assert.deepEqual([mio(q(o, '2026-07-31')), mio(q(o, '2025-10-31')), mio(y(o, '2026-01-31'))], [1044.5, 1005.3, 1002.3]);
  assert.ok(Math.abs(o.derived.dilutedSharesYoY.value) < 10, 'growth compares one basis');
});

test('without a reading the split ratio tag alone never multiplies: what was filed before its first report is empty', () => {
  const o = filedStatements(real('crwd'), { asOf: '2026-12-19' });
  assert.deepEqual([mio(q(o, '2026-07-31')), q(o, '2026-04-30').reason, y(o, '2026-01-31').reason], [1044.5, 'split-basis-unknown', 'split-basis-unknown']);
  assert.deepEqual(q(o, '2026-04-30').other, [257881000]);
});

test('a reading whose ratio the restated periods contradict multiplies nothing', () => {
  const wrong = readings(CRWD).map((e) => ({ ...e, factor: 5 })), o = run('crwd', CRWD, { splits: wrong });
  assert.deepEqual([q(o, '2026-04-30').reason, q(o, '2026-04-30').why], ['split-basis-unknown', 'restated-periods-give-another-ratio']);
  assert.equal(mio(q(o, '2025-10-31')), 1005.3, 'a figure the firm restated itself stays');
});

test('a period restated with its earnings per share shows another basis even without a reading or a tag', () => {
  const facts = real('lcid');
  delete facts.facts['us-gaap'].StockholdersEquityNoteStockSplitConversionRatio1;
  const o = filedStatements(facts, { asOf: '2026-12-19' });
  assert.deepEqual([q(o, '2024-06-30').reason, q(o, '2024-06-30').why, mio(q(o, '2026-09-30'))], ['split-basis-unknown', 'restated-without-a-read-split', 394.6]);
});

test('a smaller restatement empties what was filed before it when all periods change by one ratio and the earnings per share move against it', () => {
  // Southern Copper pays dividends in shares: the report of 30 October 2026 restates the third quarter and the nine months of 2025 by 1.8 percent.
  const o = filedStatements(real('scco'), { asOf: '2026-12-19' });
  assert.deepEqual(['2026-09-30', '2026-06-30', '2026-03-31'].map((e) => mio(q(o, e))), [838.1, 'split-basis-unknown', 'split-basis-unknown']);
  assert.deepEqual([q(o, '2026-06-30').why, q(o, '2026-06-30').splitRatio], ['restated-without-a-read-split', undefined]);
  // Madrigal counts prefunded warrants since May 2026: every period changes by another ratio, so it is no split.
  assert.deepEqual(['2024-09-30', '2024-06-30'].map((e) => mio(q(filedStatements(real('mdgl'), { asOf: '2026-12-19' }), e))), [21.7, 21.4]);
});
test('one restated period alone shows another basis only with the ratio of a usual split', () => {
  const f = (year, val, filed, accn) => ({ start: year + '-01-01', end: year + '-03-31', val, filed, accn, form: '10-Q' });
  const basis = (shares, eps, more = []) => {
    const facts = { WeightedAverageNumberOfDilutedSharesOutstanding: { units: { shares: [f(2024, 80, '2024-05-01', 'O'), f(2025, 100, '2025-05-01', 'A'), f(2025, shares, '2026-05-01', 'B'), ...more] } }, EarningsPerShareDiluted: { units: { 'USD/shares': [f(2025, 2, '2025-05-01', 'A'), f(2025, eps, '2026-05-01', 'B')] } } };
    const s = openSplits({ facts: (name, unit) => facts[name]?.units[unit] || [], gaap: facts, isKnown: () => true }, { unit: 'USD', docs: [{ filed: '2026-05-01' }], asOf: '2026-12-19' });
    return s.apply({ value: 80, ...f(2024, 80, '2024-05-01', 'O') }).why || 80;
  };
  assert.deepEqual([basis(125, 1.6), basis(80, 2.5), basis(110, 1.82)], Array(3).fill('restated-without-a-read-split'), '5 for 4, 4 for 5, 11 for 10');
  assert.deepEqual([basis(125, 2), basis(125, 2.5), basis(123, 1.63), basis(100.4, 1.99)], Array(4).fill(80), 'earnings per share unchanged or with it, no usual ratio, rounding');
  assert.equal(basis(125, 1.6, [{ ...f(2024, 90, '2026-05-01', 'B') }]), 80, 'another period of the same report changes by another ratio');
});
test('data day: a split known only later changes nothing before it', () => {
  const o = run('crwd', CRWD, { asOf: '2026-08-01' });
  assert.deepEqual([mio(q(o, '2026-04-30')), mio(q(o, '2025-10-31')), o.splitAfterNewestReport], [257.9, 251.3, undefined]);
  assert.equal(q(o, '2026-04-30').splitRatio, undefined);
});

test('a split after the newest report leaves the series on the old basis and marks it', () => {
  // The same reading as if a filing had stated it on 8 July, before the next quarterly report.
  const early = readings(CRWD).map((e) => ({ ...e, filed: '2026-07-08' })), o = run('crwd', CRWD, { asOf: '2026-07-20', splits: early });
  assert.deepEqual([mio(q(o, '2026-04-30')), q(o, '2026-04-30').splitRatio], [257.9, undefined]);
  assert.deepEqual(o.splitAfterNewestReport.map((s) => [s.factor, s.effective]), [[4, '2026-07-01']]);
  assert.deepEqual(q(o, '2026-04-30').splitAfterNewestReport, o.splitAfterNewestReport);
});

test('Capital One, real: the shares issued for Discover are no split and nothing changes', () => {
  const o = filedStatements(real('cof'), { asOf: '2026-12-19', splits: [] });
  assert.deepEqual([mio(q(o, '2026-09-30')), mio(q(o, '2025-06-30')), mio(q(o, '2025-03-31')), mio(y(o, '2024-12-31'))], [609.5, 505.6, 384, 383.6]);
  assert.deepEqual(o.quarters.filter((r) => r.dilutedShares.reason === 'split-basis-unknown'), []);
});

test('a report filed on the effective day itself has no certain basis', () => {
  const onTheDay = readings(CRWD).map((e) => ({ ...e, from: '2026-06-04', to: '2026-06-04' })), o = run('crwd', CRWD, { splits: onTheDay });
  assert.equal(q(o, '2026-04-30').why, 'filed-around-the-effective-date');
});

test('every reading names the filing that states it, a ratio and an effective date', () => {
  for (const e of ENTRIES.filter((x) => !x.notASplit)) {
    assert.ok(e.factor > 0 && e.factor !== 1, e.name);
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(e.from) && e.from <= e.to, e.name);
    assert.ok(/^\d{10}-\d{2}-\d{6}$/.test(e.accn) && e.filed && e.quote, e.name);
  }
});

test('an effective date known only as a range: a filing inside it has no certain basis', () => {
  const range = (from, to) => readings(CRWD).map((e) => ({ ...e, from, to }));
  const inside = run('crwd', CRWD, { splits: range('2026-06-01', '2026-07-31') });
  assert.deepEqual([q(inside, '2026-04-30').reason, q(inside, '2026-04-30').why, mio(q(inside, '2026-07-31'))], ['split-basis-unknown', 'filed-around-the-effective-date', 1044.5]);
  // The newest report itself (27 August) lies in the range: the basis of the series is not settled, so nothing older is multiplied.
  const open = run('crwd', CRWD, { asOf: '2026-09-15', splits: range('2026-07-01', '2026-08-31').map((e) => ({ ...e, filed: '2026-08-27' })) });
  assert.equal(q(open, '2026-04-30').why, 'newest-report-around-the-effective-date');
});
