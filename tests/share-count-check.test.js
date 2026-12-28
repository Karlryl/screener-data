'use strict';
// Rule of lib/share-count-check.js on figures of real filings (DraftKings, Brown-Forman) and on small made-up counts; writes no files.
const test = require('node:test');
const assert = require('node:assert/strict');
const { averageShares, shareCountGap, applyShareCountGap } = require('../lib/share-count-check.js');
const { sizeEvidence } = require('../lib/official-size.js');
const PROOFS = require('../configs/share-count-gaps.json').firms;

const AS_OF = '2026-12-19', A = 'ClassOfStock=CommonClassA;', B = 'ClassOfStock=CommonClassB;';
const fact = (start, end, val, filed, form = '10-Q') => ({ start, end, val, filed, form, accn: 'x-' + filed });
const facts = (average, sheet) => ({ facts: { 'us-gaap': { WeightedAverageNumberOfDilutedSharesOutstanding: { units: { shares: average } }, ...(sheet && { CommonStockSharesOutstanding: { units: { shares: sheet } } }) } } });
const row = (name, value, symbol) => ({ class: name, value, asOf: '2026-11-04', symbols: symbol ? [symbol] : [], ...(symbol && { classProof: 'invented' }), price: symbol ? 10 : null, currency: symbol ? 'USD' : null, priceDay: symbol ? '2026-12-18' : null, decimals: 0 });
const record = (classes, extra = {}) => ({ cik: '1', accn: 'q3', form: '10-Q', asOf: '2026-11-04', classes, value: classes.reduce((n, c) => n + c.value * (c.price || 0), 0), reason: null, ...extra });
const avg = (value, onSheet = null) => ({ value, end: '2026-09-30', onSheet });

// DraftKings, 10-Q for 2026-09-30: cover counts and averages as filed.
const DKNG = { ...record([{ ...row(A, 498291090, 'DKNG'), price: 17.05 }, row(B, 393013951)]), cik: '0001883685', value: null, reason: 'class-not-listed' };
const DKNG_FACTS = facts([fact('2026-01-01', '2026-06-30', 495234000, '2026-08-07'), fact('2026-01-01', '2026-09-30', 495812000, '2026-11-06'), fact('2026-07-01', '2026-09-30', 496932000, '2026-11-06')]);

test('the average is the one of the newest quarter, not of the months since the year began', () => {
  assert.equal(averageShares(DKNG_FACTS, AS_OF).value, 496932000);
  assert.equal(averageShares(DKNG_FACTS, '2026-09-01'), null); // half a year in a 10-Q is no quarter
  assert.equal(averageShares(null, AS_OF), null);
  assert.equal(averageShares(facts([fact('2025-11-01', '2026-10-31', 141166000, '2026-12-17', '10-K')]), AS_OF).value, 141166000);
});
test('DraftKings: the unlisted voting class gives no value and leaves the bound of class A', () => {
  const gap = shareCountGap(DKNG, averageShares(DKNG_FACTS, AS_OF));
  assert.ok(gap.ratio > 1.79 && gap.ratio < 1.8);
  const size = sizeEvidence(applyShareCountGap(DKNG, gap), { asOf: AS_OF });
  assert.equal(size.marketCap.value, null);
  assert.equal(size.marketCap.reason, 'class-not-listed');
  assert.ok(Math.abs(size.marketCapLowerBound.value - 498291090 * 17.05) < 100);
});
test('two listed classes that share the profit keep their value (Brown-Forman)', () => {
  const r = record([row(A, 168480849, 'BFA'), row(B, 290383416, 'BFB')]), gap = shareCountGap(r, avg(459609000));
  assert.equal(gap.state, 'fits');
  assert.equal(applyShareCountGap(r, gap), r);
});
test('an unexplained gap empties the value in both directions, up to 1.2 it stays', () => {
  const r = record([row('', 120, 'X')]);
  for (const a of [101, 143]) assert.equal(shareCountGap(r, avg(a)).state, 'fits');
  for (const [a, reason] of [[99, 'count-gap-unexplained'], [145, 'count-below-the-average']]) {
    const gap = shareCountGap(r, avg(a)), out = applyShareCountGap(r, gap);
    assert.deepEqual([gap.state, out.value, out.reason], ['count-gap-unexplained', null, reason]);
  }
  assert.equal(r.value, 1200);
});
test('a count below the average may prove the floor, one above it may be too high and proves nothing', () => {
  const r = record([row('', 120, 'X')]), size = (a) => sizeEvidence(applyShareCountGap(r, shareCountGap(r, avg(a))), { asOf: AS_OF });
  assert.ok(size(145).marketCapLowerBound.value > 1190 && size(145).marketCapLowerBound.value <= 1200); assert.equal(size(145).marketCap.value, null);
  assert.deepEqual([size(99).marketCapLowerBound, size(99).lowerBoundReason], [null, 'count-gap-unexplained']);
});
// The filings of the quarter to 2026-09-30 (Nutanix: 2026-10-31, Post: the year): cover count, average, net income and earnings per share as tagged.
const filing = (start, end, tags) => ({ facts: { 'us-gaap': Object.fromEntries(Object.entries(tags).map(([c, v]) => [c, { units: { [/^Earnings/.test(c) ? 'USD/shares' : /^NetIncome/.test(c) ? 'USD' : 'shares']: [fact(start, end, v, '2026-11-19', '10-K')] } }])) } });
const DIL = 'WeightedAverageNumberOfDilutedSharesOutstanding', EPS = 'EarningsPerShareDiluted', NET = 'NetIncomeLoss', NOTES = 'IncrementalCommonSharesAttributableToConversionOfDebtSecurities', Q = ['2026-07-01', '2026-09-30'];
test('an average printed in thousands or millions and tagged as shares is no evidence against the cover, and the state says so (McDonald\'s, Cytokinetics, Nutanix)', () => {
  const state = (count, start, end, tags) => shareCountGap(record([row('', count, 'X')]), averageShares(filing(start, end, tags), AS_OF));
  for (const [count, unit, start, end, tags] of [[705784744, 1e6, ...Q, { [DIL]: 708.3, [NET]: 2486e6, [EPS]: 3.51 }], [139303351, 1e3, ...Q, { [DIL]: 139045, [NET]: -190069e3, [EPS]: -1.37 }], [272590654, 1e3, '2026-08-01', '2026-10-31', { [DIL]: 294602, [NET]: 143649e3, [EPS]: 0.49 }]]) {
    const gap = state(count, start, end, tags); assert.deepEqual(gap, { state: 'average-in-another-unit', ratio: count / tags[DIL] }, 'the ratio stays that of the filed figure');
    const r = record([row('', count, 'X')]); assert.equal(applyShareCountGap(r, gap), r);
    // Only the income and the earnings per share of the same filing prove the unit: a count a thousand times too high looks the same.
    for (const other of [{ [NET]: undefined }, { [EPS]: undefined }, { [NET]: tags[NET] / unit }, { [NET]: tags[NET] * 2 }]) assert.equal(state(count, start, end, Object.fromEntries(Object.entries({ ...tags, ...other }).filter(([, v]) => v !== undefined))).state, 'count-gap-unexplained');
    const mixed = filing(start, end, tags); for (const c of [NET, EPS]) Object.values(mixed.facts['us-gaap'][c].units)[0][0].accn = 'another';
    assert.equal(shareCountGap(record([row('', count, 'X')]), averageShares(mixed, AS_OF)).state, 'count-gap-unexplained', 'income and earnings per share of another filing');
    // A gap that is not about the unit alone stays a gap.
    assert.equal(state(count * 1.5, start, end, tags).state, 'count-gap-unexplained');
  }
});
test('shares that convertible notes would become are debt and stand on no cover (Euronet, ProPetro, Post)', () => {
  for (const [count, start, tags] of [[36737747, Q[0], { [DIL]: 45761882, [NOTES]: 8047923 }], [122862337, Q[0], { [DIL]: 154654000, [NOTES]: 29782000 }], [43005958, '2025-10-01', { [DIL]: 53800000, [NOTES]: 5400000 }]]) {
    const state = (more, n = count) => shareCountGap(record([row('', n, 'X')]), averageShares(filing(start, Q[1], { ...tags, ...more }), AS_OF)).state;
    assert.equal(state({}), 'fits-without-convertible-notes');
    assert.equal(state({ [NOTES]: 1 }), 'count-gap-unexplained'); assert.equal(state({}, count * 0.7), 'count-gap-unexplained');
    assert.equal(state({}, tags[DIL] * 1.3), 'count-gap-unexplained', 'above the average they explain nothing');
  }
});
test('one class whose count stands on the balance sheet: the average only lags', () => {
  assert.equal(shareCountGap(record([row('', 150, 'X')]), avg(100, 148)).state, 'issue-in-the-quarter');
  assert.equal(shareCountGap(record([row('', 150, 'X')]), avg(100, 130)).state, 'count-gap-unexplained');
  // With several classes the sheet counts the voting class as well and proves nothing.
  assert.equal(shareCountGap(record([row(A, 100, 'X'), row(B, 50, 'Y')]), avg(100, 150)).state, 'count-gap-unexplained');
});
test('a proof explains the count of its own filing only', () => {
  const r = record([row(A, 100, 'X'), row(B, 50, 'Y')]), proof = [{ kind: 'exchangeable', countAccn: 'q3' }];
  assert.equal(shareCountGap(r, avg(100), proof).state, 'proven-exchangeable');
  assert.equal(shareCountGap({ ...r, accn: 'q4' }, avg(100), proof).state, 'count-gap-unexplained');
  assert.equal(shareCountGap(r, avg(100), [{ kind: 'guess', countAccn: 'q3' }]).state, 'count-gap-unexplained');
});
test('without an average nothing is compared and nothing changes', () => {
  const r = record([row('', 100, 'X')]);
  for (const a of [null, { ...avg(100), end: '2026-01-31' }]) { const gap = shareCountGap(r, a); assert.equal(gap.state, 'not-compared'); assert.equal(applyShareCountGap(r, gap), r); }
});
test('every proof names its filing, its place and a quote', () => {
  const check = (table) => { for (const [cik, list] of Object.entries(table)) for (const p of list) {
    assert.match(cik, /^\d{10}$/); assert.match(p.accn, /^\d{10}-\d{2}-\d{6}$/); assert.ok(p.quote && p.section);
    assert.ok(p.url.startsWith('https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + p.accn.replace(/-/g, '') + '/'));
    assert.ok(['exchangeable', 'issue', 'split'].includes(p.kind) && p.countAccn);
  } };
  check(PROOFS);
  // The table is empty today, so the check itself is shown on a made-up entry.
  const good = { kind: 'issue', countAccn: 'q3', accn: '0000000001-26-000009', quote: 'q', section: 's', url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000009/R1.htm' };
  check({ '0000000001': [good] });
  for (const bad of [{ kind: 'guess' }, { accn: 'x' }, { quote: '' }, { countAccn: undefined }, { url: good.url.replace('data/1/', 'data/2/') }]) assert.throws(() => check({ '0000000001': [{ ...good, ...bad }] }), assert.AssertionError);
});
