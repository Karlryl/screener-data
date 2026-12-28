'use strict';
// Which class does a printed share count belong to? (W17, size proof by a proven subset). The passages are cut from cover pages of 2026.
const assert = require('node:assert/strict');
const { classBeside, proveClasses } = require('../lib/sec-cover-own-shares.js');
const { sizeEvidence, sizeProof } = require('../lib/official-size.js');
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + e.message.split('\n').slice(0, 12).join('\n  ')); } };
const PASSAGES = {
  MBLY: ['Yes ☐ No ☒ There were 252,403,844 shares of Class A common stock, $0.01 par value, outstanding at October 21, 2026. Table of Contents', 252403844],
  RXRX: ["As of October 26, 2026, there were 622,759,259 of the registrant's Class A common stock outstanding. Table of Contents", 622759259],
  APH: ["Yes ☐ No ☒ As of October 27, 2026, the total number of shares outstanding of the Registrant's Class A Common Stock was 2,469,261,188 . Table of Contents", 2469261188],
  COMP: ["As of November 3, 2026, there were 766,884,741 shares of the registrant's common stock outstanding. Table of Contents Compass, Inc.", 766884741],
  NUVB: ['As of October 30, 2026, the registrant had 353,017,638 shares of Common Stock, $0.0001 par value per share, outstanding. FORWARD-LOOKING STATEMENTS', 353017638],
  PENN: ["As of October 29, 2026, the number of shares of the registrant's common stock outstanding was 134,253,794 (including 98,920 shares of a subsidiary of registrant which are exchangeable into registrant's common stock). PENN", 134253794],
  QBTS: ["As of November 13, 2026, there were 376,886,897 outstanding shares of the registrant's common stock, par value $0.0001 per share. In addition, there were 3,176,096 exchangeable shares outstanding as of November 13, 2026, which are convertible", 376886897],
  CME: ["The number of shares outstanding of each of the registrant's classes of common stock as of October 14, 2026 was as follows: 357,930,746 shares of Class A common stock, $0.01 par value; 625 shares of Class B-1 common stock, $0.01 par value; 813 shares of Class B-2 common stock, $0.01 par value;", 357930746],
  EE: ["As of October 30, 2026, there were 30,799,405 shares of Excelerate Energy, Inc.'s Class A Common Stock, $0.001 par value per share, and 82,021,389 shares of Excelerate Energy, Inc.'s Class B Common Stock, par value $0.001 per share, outstanding. TABLE", 30799405],
  CHYM: ["As of November 2, 2026, the numbers of shares of the issuer's Class A and Class B common stock outstanding were 345,000,000 and 30,359,341 and no shares of Class C common stock were outstanding. Table", 30359341],
  AFRM: ["As of November 3, 2026, the number of shares of the registrant's Class A common stock outstanding was 290,000,000, and the number of shares of the registrant's Class B common stock outstanding was 40,111,222. Table", 40111222],
  KNTK: ["Yes ☐ No ☒ Number of shares of registrant's Class A Common Stock, par value $0.0001 per share issued and outstanding as of October 30, 2026 82,464,974 Number of shares of registrant's Class C Common Stock, par value $0.0001 per share issued and outstanding as of October 30, 2026 79,936,866 Table of Contents", 82464974],
  LAMR: ["Yes ☐ No ☒ The number of shares of Lamar Advertising Company's Class A common stock outstanding as of October 30, 2026: 87,160,261 The number of shares of the Lamar Advertising Company's Class B common stock outstanding as of October 30, 2026: 14,420,085 The number of shares of Lamar Media Corp. common stock outstanding as of October 30, 2026: 100 This combined", 87160261],
  MWH: ["Yes ☐ No ☑ Number of shares of the Registrant's Class A Common Stock as of November 9, 2026: 131,444,011 shares Number of shares of the Registrant's Class B Common Stock as of November 9, 2026: 71,265,259 shares Table of Contents", 131444011],
  CWST: ["The number of shares outstanding of each of the registrant's classes of common stock, as of October 15, 2026: Class A common stock, $0.01 par value per share: 62,655,943 Class B common stock, $0.01 par value per share: 988,200 PART I.", 62655943],
  EVR: ["The number of shares of the registrant's Class A common stock, par value $0.01 per share, outstanding as of October 22, 2026 was 37,980,760. The number of shares of the registrant's Class B common stock, par value $0.01 per share, outstanding as of October 22, 2026 was 46 (excluding 54 shares of Class B common stock held by a subsidiary of the registrant).", 37980760],
  EXPE: ["Yes ☐ No ☒ As of October 23, 2026, the following shares of the registrant's common stock were outstanding: Common stock, $0.0001 par value per share 113,050,852 shares Class B common stock, $0.0001 par value per share 5,523,452 shares Table of Contents", 113050852],
  VICR: ["Yes ☐ No ☑ The number of shares outstanding of each of the issuer's classes of Common Stock as of October 19, 2026 was: Common Stock, $.01 par value 34,430,882 Class B Common Stock, $.01 par value 11,717,718 Table of Contents", 34430882],
  AKTS: ["Yes ☐ No ☒ The number of shares of Registrant's Common Stock and Class A common stock outstanding as of October 30, 2026 was 53,925,016 and 1,872,829, respectively. Table of Contents", 53925016],
  XNDU: ['As of April 2, 2026, the issuer had 255,226,928 Class A Multiple Voting Shares, without par value, issued and outstanding, and 43,284,436 Class B Subordinate Voting Shares, without par value, issued and outstanding. Indicate', 43284436],
  BB: ['Yes ☐ No x The registrant had 584,022,080 common shares issued and outstanding as of December 15, 2026. 2 BLACKBERRY LIMITED', 584022080],
};
const read = (name) => classBeside(...PASSAGES[name]).named;

test('a class is read only where the cover ties it to the number', () => {
  for (const name of ['MBLY', 'RXRX', 'APH', 'CME', 'EE', 'KNTK', 'LAMR', 'MWH', 'CWST', 'EVR']) assert.equal(read(name), 'A', name);
  for (const name of ['AFRM', 'XNDU']) assert.equal(read(name), 'B', name);
});
test('a count of the common stock as a whole names no class', () => { for (const name of ['COMP', 'NUVB', 'QBTS', 'BB', 'EXPE', 'VICR']) assert.equal(read(name), '', name); });
test('two classes, a number inside the number or a count that is not there stay open', () => {
  for (const name of ['PENN', 'CHYM', 'AKTS']) assert.equal(read(name), null, name);
  assert.equal(classBeside(PASSAGES.MBLY[0], 1234567).named, null);
  assert.equal(classBeside(null, 5).named, null);
  // Constructed: a class behind the number after another one before it, receipts, treasury shares, the sum of two classes.
  for (const text of ['4,000,000 Class A common stock 5,000,000 Class B common stock', '5,000,000 American depositary shares, each representing two Class A ordinary shares, were outstanding',
    'There were 5,000,000 shares of Class A common stock outstanding, including treasury shares.', 'There were 5,000,000 shares of Class A and Class B common stock outstanding.']) assert.equal(classBeside(text, 5000000).named, null, text);
});

const listed = (more) => ({ class: '', value: 252403844, symbols: ['X'], title: 'Class A Common Stock, par value $0.01 per share', listingProof: 'only-class-and-only-listing', onlyTitle: true, price: 20, currency: 'USD', priceDay: '2026-12-18', asOf: '2026-10-21', decimals: 32767, ...more });
const record = (rows, more) => ({ cik: '0000000001', value: null, reason: 'other-classes-not-excluded', accn: '0000000001-26-000001', form: '10-Q', filed: '2026-10-23', asOf: '2026-10-21', classes: rows, ...more });
const bound = (rec, passages = {}) => sizeEvidence(proveClasses(rec, rec.classes.map((c) => ({ class: c.class, value: c.value, passage: passages[c.class] ?? null }))), { asOf: '2026-12-19' });
const printed = (n, words) => 'As of October 21, 2026, there were ' + n.toLocaleString('en-US') + ' ' + words + ' outstanding. Table of Contents';

test('one untagged count beside a title with a class: only the printed class proves it, and the full value stays empty', () => {
  const good = bound(record([listed()]), { '': PASSAGES.MBLY[0] });
  assert.equal(good.marketCap.value, null);
  assert.equal(good.marketCapLowerBound.value, 252403844 * 20);
  assert.equal(good.marketCapLowerBound.classes[0].classProof, 'class-printed-beside-the-count');
  assert.equal(sizeProof(good, { floorUsd: 800e6 }).status, 'proven-at-least-floor');
  for (const words of ['shares of common stock', 'shares of Class B common stock']) {
    const bad = bound(record([listed()]), { '': printed(252403844, words) });
    assert.deepEqual([bad.marketCapLowerBound, bad.lowerBoundReason], [null, 'class-assignment-not-proven'], words);
  }
  assert.equal(bound(record([listed()])).lowerBoundReason, 'class-assignment-not-proven', 'without the printed passage nothing is proven');
});
test('Inter & Co: a count under a neutral name beside the listing of class A is no proof', () => {
  const row = listed({ class: 'ClassesOfShareCapital=OrdinaryShares;', value: 117037105, title: 'Class A common shares, par value of US$0.0000025 per share' });
  assert.equal(bound(record([row])).lowerBoundReason, 'class-assignment-not-proven');
  assert.equal(bound(record([row]), { [row.class]: printed(117037105, 'Class B common shares') }).lowerBoundReason, 'class-assignment-not-proven');
});
test('DLocal, Compass, Nuvation, Brookfield Business: one count of all classes is not the count of class A', () => {
  for (const [title, value, words] of [['Class A common shares, par value US$0.002 per share', 294931956, 'common shares'], ['Class A Common Stock, $0.00001 par value per share', 766884741, "shares of the registrant's common stock"],
    ['Class A Subordinate Voting Shares', 87720678, 'shares']]) assert.equal(bound(record([listed({ title, value })]), { '': printed(value, words) }).lowerBoundReason, 'class-assignment-not-proven', title);
});
test('a tag of the class proves it, unless the cover prints another class beside the number', () => {
  const row = listed({ class: 'ClassOfStock=CommonClassA;', listingProof: 'class-letter-in-title', value: 345678901 }), other = { class: 'ClassOfStock=CommonClassB;', value: 5, symbols: [], asOf: '2026-10-21' };
  const rec = record([row, other], { reason: 'class-not-listed' });
  assert.equal(bound(rec).marketCapLowerBound.classes[0].classProof, 'class-tagged-with-the-count');
  assert.equal(bound(rec, { [row.class]: printed(345678901, 'shares of Class B common stock') }).lowerBoundReason, 'class-assignment-not-proven');
  assert.equal(bound(record([{ ...row, class: 'ClassOfStock=CommonClassB;' }])).lowerBoundReason, 'class-assignment-not-proven', 'title A, tag B');
});
test('the common stock tagged beside a tagged class B is the listed one; a total of the classes is not (Expedia, Aktis Oncology, Kiniksa)', () => {
  const N = 'ClassOfStock=CommonStock;', row = (value) => listed({ class: N, value, title: 'Common stock, $0.0001 par value', listingProof: 'only-class-without-letter' }), other = (letter, value) => ({ class: 'ClassOfStock=CommonClass' + letter + ';', value, symbols: [], asOf: '2026-10-21' });
  const run = (rows, passage) => { const r = bound(record(rows, { reason: 'class-not-listed' }), { [N]: passage }); return r.marketCapLowerBound?.classes[0].classProof ?? r.lowerBoundReason; };
  assert.equal(run([row(113050852), other('B', 5523452)], PASSAGES.EXPE[0]), 'one-title-and-no-class-printed');
  assert.equal(run([row(53925016), other('A', 1872829)], PASSAGES.AKTS[0]), 'class-tagged-with-the-count');
  const total = 'The number of Class A, Class B and all common shares outstanding was 40,000,000, 13,925,016 and 53,925,016, respectively.';
  assert.equal(run([row(53925016), other('A', 40000000), other('B', 13925016)], total), 'class-assignment-not-proven');
  assert.equal(run([row(53925016), other('A', 1872829)], null), 'class-assignment-not-proven', 'without the cover');
});
test('a title without a class needs to be the only one, beside a count that names none', () => {
  const row = listed({ title: 'Common Stock, par value $0.01 per share' }), plain = { '': printed(252403844, 'shares of common stock') };
  assert.equal(bound(record([row], { reason: 'class-missing-on-cover', hidden: ['ClassOfStock=CommonStockIssued;'] }), plain).marketCapLowerBound.classes[0].classProof, 'one-title-and-no-class-printed');
  assert.equal(bound(record([{ ...row, onlyTitle: undefined }]), plain).lowerBoundReason, 'class-assignment-not-proven', 'a second title');
  assert.equal(bound(record([{ ...row, title: null }]), plain).lowerBoundReason, 'class-assignment-not-proven', 'no title');
  assert.equal(bound(record([row], { reason: 'class-missing-on-cover', hidden: ['ClassOfStock=CommonClassB;'] }), plain).lowerBoundReason, 'class-assignment-not-proven', 'the balance sheet counts a class B that the cover does not mention');
  assert.equal(bound(record([row]), { '': PASSAGES.PENN[0].replace('134,253,794', '252,403,844') }).lowerBoundReason, 'class-assignment-not-proven', 'shares of a subsidiary inside the number');
});
test('a class counted twice or one listing for two classes gives no sum', () => {
  const a = listed({ class: 'ClassOfStock=CommonClassA;' }), twice = { ...a, class: 'ClassOfStock=CommonClassA;Ownership=X;' };
  assert.equal(bound(record([a, twice], { reason: 'class-counted-under-two-names' })).lowerBoundReason, 'one-listing-for-two-classes');
});
test('what else speaks against the count also stops the bound', () => {
  const rec = record([listed()], { against: 'count-contradicts-balance-sheet' });
  assert.deepEqual([bound(rec, { '': PASSAGES.MBLY[0] }).marketCapLowerBound, bound(rec, { '': PASSAGES.MBLY[0] }).lowerBoundReason], [null, 'count-contradicts-balance-sheet']);
});

console.log('share-class-proof: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
