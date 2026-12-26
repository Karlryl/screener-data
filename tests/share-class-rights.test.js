'use strict';
// Rule of lib/share-class-rights.js on cover counts of real filings (Mastercard, DraftKings, Restaurant Brands) and made-up edges; writes no files.
const test = require('node:test');
const assert = require('node:assert/strict');
const { valueByRights } = require('../lib/share-class-rights.js');
const { shareCountGap } = require('../lib/share-count-check.js');
const { sizeEvidence } = require('../lib/official-size.js');
const { officialMarketValue } = require('../lib/sec-official-shares.js');

const AS_OF = '2026-12-19', ANNUAL = '0000000001-26-000001', Q3 = '0000000001-26-000009';
const A = 'ClassOfStock=CommonClassA;', B = 'ClassOfStock=CommonClassB;', C = 'ClassOfStock=CommonClassC;';
const row = (name, value, symbol, price = 10) => ({ class: name, value, asOf: '2026-10-20', symbols: symbol ? [symbol] : [], price: symbol ? price : null, currency: symbol ? 'USD' : null, priceDay: symbol ? '2026-12-18' : null, decimals: 0 });
const record = (classes, extra = {}) => ({ cik: '1', accn: Q3, form: '10-Q', filed: '2026-10-29', asOf: '2026-10-20', value: null, reason: 'class-not-listed', classes, ...extra });
const proof = (classes) => ({ accn: ANNUAL, period: '2025-12-31', classes });
const same = { result: 'count-fixed', into: A, per: 1, claim: 'same' }, unit = { ...same, claim: 'unit' };
const value = (r, p, day = AS_OF) => valueByRights(r, p, day);

test('Mastercard: class B at one to one', () => {
  const r = record([row(A, 1000, 'MA'), row(B, 8)]), out = value(r, proof({ [B]: same }));
  assert.equal(out.value, 10080); assert.equal(out.reason, null); assert.equal(r.value, null);
  const size = sizeEvidence(out, { asOf: AS_OF });
  assert.equal(size.marketCap.value, 10080); assert.equal(size.marketCap.priceDay, '2026-12-18'); assert.equal(size.marketCapLowerBound, null);
  assert.match(size.marketCap.source, /right of exchange/);
});
test('DraftKings: a class without a claim adds nothing', () => {
  const out = value(record([row(A, 498291090, 'DKNG', 17.05), row(B, 393013951)]), proof({ [B]: { result: 'no-claim' } }));
  assert.ok(Math.abs(out.value - 498291090 * 17.05) < 1);
});
test('Sunoco: a class that lies wholly with own subsidiaries adds nothing, and does not prove its neighbour', () => {
  const own = { result: 'held-by-firm' }, r = record([row(A, 1000, 'X'), row(C, 160)]);
  assert.equal(value(r, proof({ [C]: own })).value, 10000);
  assert.equal(value(record([...r.classes, row(B, 510)]), proof({ [C]: own, [B]: { result: 'same-claim-not-convertible' } })).rightsReason, 'class-right-not-proven');
});
test('one class without a proof leaves the value empty and the lower bound as it was', () => {
  const r = record([row(A, 1000, 'X'), row(B, 100), row(C, 100)]);
  for (const [classes, why] of [[{ [B]: same }, 'class-not-in-the-proof'], [{ [B]: same, [C]: { result: 'not-proven' } }, 'class-right-not-proven'], [{ [B]: same, [C]: { result: 'same-claim-not-convertible' } }, 'class-right-not-proven']]) {
    const out = value(r, proof(classes));
    assert.deepEqual([out.value, out.reason, out.rightsReason], [null, 'class-not-listed', why]);
    assert.equal(sizeEvidence(out, { asOf: AS_OF }).marketCapLowerBound.value, sizeEvidence(r, { asOf: AS_OF }).marketCapLowerBound.value);
  }
  assert.equal(value(r, undefined).rightsReason, 'class-rights-not-read');
});
test('a rate other than one, and a rate that moves', () => {
  const r = record([row(A, 1000, 'X'), row(B, 100)]), moving = { ...same, result: 'count-published', per: 1.5, rateAccn: Q3 };
  assert.equal(value(r, proof({ [B]: { ...same, per: 0.8 } })).value, 10800);
  assert.equal(value(r, proof({ [B]: moving })).value, 11500);
  assert.equal(value({ ...r, accn: '0000000001-26-000010' }, proof({ [B]: moving })).rightsReason, 'published-rate-of-another-report');
});
test('the price is the one of the class it can be exchanged into', () => {
  const r = record([row(A, 1000, 'XA', 10), row(C, 1000, 'XC', 20), row(B, 100)]);
  assert.equal(value(r, proof({ [B]: { ...same, into: C } })).value, 32000);
  assert.equal(value(r, proof({ [B]: { ...same, into: 'ClassOfStock=CommonClassD;' } })).rightsReason, 'target-class-not-listed');
});
test('the proof ends with the next annual report', () => {
  const p = proof({ [B]: same }), classes = [row(A, 1000, 'X'), row(B, 100)];
  assert.equal(value(record(classes, { form: '10-K', accn: ANNUAL, asOf: '2026-10-01' }), p).value, 11000);
  assert.equal(value(record(classes, { form: '10-K', asOf: '2026-10-01' }), p).rightsReason, 'class-rights-of-an-older-report');
  assert.equal(value(record(classes, { asOf: '2027-01-15' }), p, '2027-01-20').rightsReason, 'class-rights-of-an-older-report');
});
test('shares issued after the count, an old price and an old count give no value', () => {
  const p = proof({ [B]: same }), classes = [row(A, 1000, 'X'), row(B, 100)];
  assert.equal(value(record(classes, { newShares: { result: 'new-shares' } }), p).rightsReason, 'new-shares-after-count');
  assert.equal(value(record(classes, { newShares: { result: 'no-new-shares' } }), p).value, 11000);
  assert.equal(value(record([{ ...classes[0], priceDay: '2026-12-01' }, classes[1]]), p).rightsReason, 'price-too-old');
  assert.equal(value(record([{ ...classes[0], currency: 'EUR' }, classes[1]]), p).rightsReason, 'no-usd-price-of-the-listed-class');
  assert.equal(value(record(classes, { asOf: '2026-05-01' }), p).rightsReason, 'count-too-old');
});
test('any other record passes unchanged', () => {
  for (const r of [record([row(A, 1, 'X')], { value: 10, reason: null }), record([row(A, 1, 'X')], { reason: 'own-shares-unclear' })]) assert.equal(value(r, proof({})), r);
});
test('units stand outside the average of the shares; the gap rule knows it', () => {
  const r = value(record([row(A, 1000, 'X'), row(B, 900)]), proof({ [B]: unit })), avg = { value: 1000, end: '2026-09-30', onSheet: null };
  assert.equal(shareCountGap(r, avg).state, 'fits-without-units');
  const voting = value(record([row(A, 1000, 'X'), row(B, 900)]), proof({ [B]: same }));
  assert.equal(shareCountGap(voting, avg).state, 'count-gap-unexplained');
});
test('Restaurant Brands: the listing belongs to the common shares, not to the units of the partnership', () => {
  const units = 'ClassOfStock=PartnershipsExchangeableUnits;', count = (name, v) => ({ class: name, value: v, asOf: '2026-10-23', decimals: 0 });
  const cover = { accn: '0001618756-26-000056', form: '10-Q', filed: '2026-10-29', period: '2026-09-30', asOf: '2026-10-23', counts: [count(A, 348350731), count(units, 102926279)], balance: [], securities: [{ class: '', title: 'Common Shares, without par value', symbols: ['QSR'] }] };
  const out = officialMarketValue({ covers: [cover], tickers: ['QSR'], prices: new Map([['QSR', { price: 78.68, currency: 'USD', day: '2026-12-18' }]]), asOf: AS_OF });
  assert.equal(out.reason, 'class-not-listed'); assert.deepEqual(out.unlisted, [units]);
  assert.deepEqual(out.classes.map((c) => c.symbols), [['QSR'], []]);
  assert.ok(Math.abs(sizeEvidence(out, { asOf: AS_OF }).marketCapLowerBound.value - 348350730.5 * 78.68) < 1);
});
test('Kiniksa: the total of the classes on the cover is no class of its own', () => {
  const T = 'ClassOfStock=CommonStock;', p = proof({ [B]: same, [T]: { result: 'sum-of-classes' } });
  assert.equal(value(record([row(A, 1000, 'X'), row(B, 8), row(T, 1008)]), p).value, 10080);
  const off = value(record([row(A, 1000, 'X'), row(B, 8), row(T, 1009)]), p);
  assert.equal(off.value, null); assert.equal(off.rightsReason, 'total-is-not-the-sum-of-the-classes');
});
test('Newmark: units that no share on the cover stands for leave the value empty', () => {
  const r = record([row(A, 1000, 'X'), row(B, 8)]), out = value(r, { ...proof({ [B]: same }), unitsBeside: { what: 'limited partnership units' } });
  assert.equal(out.value, null); assert.equal(out.reason, 'class-not-listed'); assert.equal(out.byRight, undefined);
  assert.equal(out.rightsReason, 'units-outside-the-cover-page');
});
test('proof table: every entry names its filing, its sentence and a target that can be valued', () => {
  const { firms } = require('../configs/share-class-rights.json'), ACCN = /^\d{10}-\d{2}-\d{6}$/;
  const RESULTS = ['count-fixed', 'count-published', 'no-claim', 'held-by-firm', 'sum-of-classes', 'same-claim-not-convertible', 'not-proven'];
  assert.ok(Object.keys(firms).length > 0);
  for (const [cik, firm] of Object.entries(firms)) {
    assert.match(cik, /^\d{10}$/); assert.match(firm.accn, ACCN, firm.symbol); assert.match(firm.period, /^\d{4}-\d{2}-\d{2}$/, firm.symbol);
    assert.ok(Object.keys(firm.classes).length > 0, firm.symbol);
    if ('unitsBeside' in firm) { const u = firm.unitsBeside; assert.ok(u.what && u.quote.length > 20 && u.section && u.url.includes('/' + u.accn.replace(/-/g, '') + '/'), firm.symbol); }
    for (const [name, right] of Object.entries(firm.classes)) {
      const at = `${firm.symbol} ${name}`;
      assert.match(name, /^ClassOfStock=\w*;$/, at); assert.ok(RESULTS.includes(right.result), at); assert.ok(right.why, at);
      if (['same-claim-not-convertible', 'not-proven'].includes(right.result)) { assert.equal(right.per, undefined, at); continue; }
      assert.ok(right.proof.length > 0, at);
      for (const p of right.proof) {
        assert.ok(p.quote.length > 20 && p.section, at); assert.match(p.accn, ACCN, at);
        // The address belongs to the filing that is named (a joint report can lie with a subsidiary, as at Simon Property).
        assert.match(p.url, /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d{18}\//, at); assert.equal(p.url.split('/')[7], p.accn.replace(/-/g, ''), at);
      }
      if (!right.result.startsWith('count')) { assert.equal(right.per, undefined, at); continue; }
      assert.ok(right.per > 0 && right.per < 1e6, at); assert.ok(right.into && right.into !== name && !firm.classes[right.into], at);
      if (right.result === 'count-published') assert.match(right.rateAccn, ACCN, at);
    }
  }
});
