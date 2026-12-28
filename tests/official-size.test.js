'use strict';
// Read real frozen listing and SEC cover fixtures; write no files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { coversOf } = require('../lib/sec-official-shares.js');
const { sizeEvidence, sizeProof } = require('../lib/official-size.js');
const { proveClasses } = require('../lib/sec-cover-own-shares.js');

const AS_OF = '2026-12-19', FLOOR = 800e6;
const records = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/official-size/listings.json'), 'utf8'));
const byTicker = new Map(records.map((row) => [row.ticker, proveClasses(row)]));
const coverRows = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sec-official-shares/covers.json'), 'utf8'));
const decimalsByCount = new Map();
for (const covers of coversOf(coverRows).values()) for (const cover of covers) for (const row of cover.counts) decimalsByCount.set([cover.accn, row.class, row.asOf, row.value].join('|'), row.decimals);
const evidence = (ticker, extra = {}) => sizeEvidence(byTicker.get(ticker), { asOf: AS_OF, decimalsByCount, ...extra });
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (error) { failed++; console.error('FAIL ' + name + '\n  ' + error.message.split('\n').slice(0, 10).join('\n  ')); } };

test('a listed subset above the floor proves only at least the floor', () => {
  const result = evidence('ACN'), proof = sizeProof(result, { floorUsd: FLOOR });
  assert.equal(result.marketCap.value, null);
  assert.ok(result.marketCapLowerBound.value > FLOOR);
  assert.deepEqual([proof.status, proof.basis], ['proven-at-least-floor', 'lower-bound']);
  assert.equal(result.marketCapLowerBound.classes.length, 1);
  assert.equal(result.marketCapLowerBound.classes[0].count, 670964297);
  assert.equal(result.marketCapLowerBound.classes[0].roundingBasis, 'trailing-zeros-assumed');
  assert.equal(result.marketCapLowerBound.classes[0].countLow, 670964296.5);
});
test('a listed subset under the floor never proves below it', () => {
  const result = evidence('AMRC'), proof = sizeProof(result, { floorUsd: FLOOR });
  assert.ok(result.marketCapLowerBound.value < FLOOR);
  assert.deepEqual([proof.status, proof.basis], ['not-proven', 'lower-bound']);
  assert.equal(result.marketCap.value, null);
});
test('a later issue sign is retained with the count age and does not erase the bound', () => {
  const result = evidence('ANDG');
  assert.ok(result.marketCapLowerBound.value > FLOOR);
  assert.deepEqual(result.issueSigns, ['unregistered-sale']);
  assert.deepEqual([result.unverifiedSince, result.ageDays], ['2026-11-05', 44]);
});
test('a ceiling needs the full value unless the lower bound is already above it', () => {
  const low = evidence('AMRC'), high = evidence('ACN');
  assert.equal(sizeProof(low, { floorUsd: 300e6, ceilingUsd: 2e9 }).status, 'not-proven');
  assert.deepEqual(sizeProof(high, { floorUsd: 300e6, ceilingUsd: 2e9 }), { status: 'above-ceiling', basis: 'lower-bound', reason: 'lower-bound-above-ceiling' });
  assert.equal(sizeProof(evidence('A'), { floorUsd: 300e6, ceilingUsd: 2e9 }).status, 'above-ceiling');
  // The value of the listed classes is a part of all claims: under the floor it does not prove that the firm is too small (methode3 A8).
  assert.deepEqual(sizeProof(evidence('A'), { floorUsd: 100e9 }), { status: 'not-proven', basis: 'market-value', reason: 'listed-value-under-floor' });
  for (const [value, status] of [[799999999, 'not-proven'], [800e6, 'proven-at-least-floor'], [800000001, 'proven-at-least-floor']]) for (const e of [{ marketCap: { value } }, { marketCapLowerBound: { value } }]) assert.equal(sizeProof(e, { floorUsd: 800e6 }).status, status, value);
});
test('a changed own price changes the bound without changing official count or marketCap', () => {
  const before = evidence('ACN');
  const after = evidence('ACN', { prices: new Map([['ACN', { price: 223.15, currency: 'USD', day: '2026-12-18' }]]) });
  assert.equal(after.marketCapLowerBound.value - before.marketCapLowerBound.value, before.marketCapLowerBound.classes[0].countLow);
  assert.deepEqual(after.marketCap, before.marketCap);
  assert.deepEqual(after.issueSigns, before.issueSigns);
  assert.deepEqual(after.marketCapLowerBound.classes.map((part) => [part.count, part.countLow, part.countDay, part.sources]), before.marketCapLowerBound.classes.map((part) => [part.count, part.countLow, part.countDay, part.sources]));
});
test('provider company figures cannot change evidence or proof', () => {
  const original = byTicker.get('ACN'), changed = { ...original, today: 1, shares: 1, impliedShares: 1, price: 1 };
  const before = evidence('ACN'), after = sizeEvidence(changed, { asOf: AS_OF, decimalsByCount });
  assert.deepEqual(after, before);
  assert.deepEqual(sizeProof(after, { floorUsd: FLOOR }), sizeProof(before, { floorUsd: FLOOR }));
});
test('corporate action and missing quote provenance leave all amount fields empty', () => {
  const action = evidence('AAUC'), missingPriceDay = evidence('MBLY');
  const pricedButAction = sizeEvidence({ ...byTicker.get('ACN'), reason: 'corporate-action-after-count:split-in-8-K' }, { asOf: AS_OF, decimalsByCount });
  for (const result of [action, missingPriceDay, pricedButAction]) {
    assert.equal(result.marketCap.value, null);
    assert.equal(result.marketCapLowerBound, null);
    assert.equal(sizeProof(result, { floorUsd: FLOOR }).status, 'not-proven');
    assert.ok(!('ratio' in result) && !('band' in result) && !('sizeClass' in result));
  }
});
test('an old count does not become a bound merely because the quote is fresh', () => {
  const result = evidence('ACN', { asOf: '2027-08-01', prices: new Map([['ACN', { price: 222.15, currency: 'USD', day: '2027-07-30' }]]) });
  assert.equal(result.marketCapLowerBound, null);
  assert.equal(result.lowerBoundReason, 'count-too-old-or-undated');
});
test('filed rounded counts use the low end, not the printed middle', () => {
  const result = evidence('GOOG'), parts = result.marketCapLowerBound.classes;
  assert.equal(parts.length, 2);
  for (const part of parts) {
    assert.equal(part.decimals, -6);
    assert.equal(part.countLow, part.count - 500000);
    assert.equal(part.roundingBasis, 'filed');
  }
  assert.equal(result.marketCapLowerBound.value, parts.reduce((sum, part) => sum + part.countLow * part.price, 0));
});
test('two listings of one firm share evidence and each class counts once', () => {
  const a = evidence('GOOG'), b = evidence('GOOGL');
  assert.deepEqual(a, b);
  assert.equal(new Set(a.marketCapLowerBound.classes.map((part) => part.class)).size, a.marketCapLowerBound.classes.length);
  const duplicated = { ...byTicker.get('GOOG'), classes: [...byTicker.get('GOOG').classes, { ...byTicker.get('GOOG').classes[0] }] };
  assert.deepEqual(sizeEvidence(duplicated, { asOf: AS_OF, decimalsByCount }), a);
});
test('a full value never has a bound; a partial value never serializes a numeric marketCap', () => {
  const full = evidence('A'), partial = evidence('ACN');
  assert.equal(full.marketCap.value, byTicker.get('A').value);
  assert.equal(full.marketCapLowerBound, null);
  assert.equal(JSON.parse(JSON.stringify(partial)).marketCap.value, null);
  assert.equal(Object.keys(partial).filter((key) => /ratio|band|class/i.test(key)).length, 0);
});
test('a full value names its filing, the oldest count day and the oldest price day, and null for what is not known', () => {
  const row = (asOf, priceDay) => ({ class: asOf + priceDay, value: 1, price: 1, asOf, priceDay });
  const full = (classes, more) => sizeEvidence({ value: 5, accn: '0000000001-26-000001', form: '10-Q', asOf: '2026-10-31', classes, ...more }).marketCap;
  assert.deepEqual(full([row('2026-10-30', '2026-12-18'), row(undefined, '2026-12-17')]), { value: 5, currency: 'USD', source: 'SEC 10-Q, share count x own class prices',
    accn: '0000000001-26-000001', countDay: '2026-10-30', priceDay: '2026-12-17' });
  assert.equal(full([row('2026-10-30', '2026-12-18'), row('2026-10-30', undefined)]).priceDay, null);
  assert.deepEqual(full([], { accn: undefined, form: undefined }), { value: 5, currency: 'USD', source: null, accn: null, countDay: null, priceDay: null });
});

test('the evidence names the firm whose record was counted', () => {
  assert.equal(sizeEvidence({ cik: '0001096752', value: 5 }).cik, '0001096752');
  assert.equal(sizeEvidence({ value: null, reason: 'no-count-on-cover' }).cik, null);
});
test('unusable quotes leave every derived amount empty', () => {
  for (const quote of [{ price: 222.15, currency: 'EUR', day: '2026-12-18' }, { price: 222.15, currency: 'USD', day: '2026-12-10' }, { price: null, currency: 'USD', day: '2026-12-18' }]) {
    const result = evidence('ACN', { prices: new Map([['ACN', quote]]) });
    assert.equal(result.marketCap.value, null);
    assert.equal(result.marketCapLowerBound, null);
    assert.equal(sizeProof(result, { floorUsd: FLOOR }).status, 'not-proven');
  }
});

console.log('official-size: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
