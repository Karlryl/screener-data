'use strict';
// Corporate actions after a share count (W17 step 5b). The sentences are cut from 8-K and 6-K documents of 2026.
const assert = require('node:assert/strict');
const { plainText, splitSentences, datesIn, splitAfter, actionsAfter } = require('../lib/sec-share-events.js');
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + e.message.split('\n').slice(0, 12).join('\n  ')); } };
const hit = (text, day) => splitAfter(splitSentences(text).sentences, day);

test('an announced split after the count is found', () => {
  assert.equal(hit('On October 29, 2026, Sandisk Corporation (the "Company") announced that its Board of Directors approved an eight-for-one forward stock split (the "Stock Split") of its common stock, par value $0.01 per share.', '2026-10-26').basis, 'date');
  assert.equal(hit('SiTime also announced a three-for-one forward stock split of SiTime\'s issued common stock to make stock ownership more accessible to employees and investors.', '2026-11-01').basis, 'no-date');
  assert.equal(hit('Proposal 1 : To approve a five-for-one forward stock split, with a proportional increase in the number of authorized shares of our Capital Stock.', '2026-10-23').basis, 'no-date');
});
test('a split before the count is not a sign', () => {
  assert.equal(hit('In October 2025, the Company effected a 1-for-15 reverse stock split (the "Reverse Stock Split") of its issued common stock.', '2026-11-05'), null);
  assert.equal(hit('(1) Share amounts have been adjusted to reflect the effect of the 3:1 share consolidation that took place on May 20, 2025, unless otherwise noted.', '2025-12-31'), null);
  assert.equal(hit('Shares are subject to a lock-up through December 23, 2026. \u2022 Effected a one-for-ten reverse stock split, effective October 29, 2026. \u2022 More', '2026-11-12'), null);
  assert.equal(hit("As previously announced, the Company's Board of Directors approved and declared a two-for-one stock split of its common stock. The stock dividend was issued on August 10, 2026, and trading at the split-adjusted price began on August 11, 2026.", '2026-10-30'), null);
});
test('a cash dividend on the common stock and contract boilerplate are not splits', () => {
  for (const text of ['The Board unanimously approved a common stock dividend in the amount of $0.24 per share to be paid on November 20, 2026, to Class A common stockholders of record on November 10, 2026.',
    "On October 28, 2026, FSK's board of directors declared a cash dividend on FSK's convertible preferred stock dividend for the period to December 31, 2026.",
    'The Warrants have an exercise price of $11.50 per share, subject to antidilutive adjustments (e.g., split-ups, reverse split, dividends), and will expire on April 10, 2030.',
    'The number of shares will be adjusted in the event of any stock split after December 1, 2026.']) assert.equal(hit(text, '2026-10-20'), null, text);
  assert.ok(hit('On October 19, 2026 the Board declared a one-time stock dividend of one share of the Company\'s non-voting Class C common stock for each share outstanding.', '2026-10-16'));
});
test('dates are read in the usual spellings', () => {
  assert.deepEqual(datesIn('On October 29, 2026, effective 3 November 2026, record date 12/1/2026, done in October 2025'), ['2026-10-29', '2026-11-03', '2026-12-01', '2025-10-28']);
});
test('text of a document: markup, entities and typographic marks', () => {
  assert.equal(plainText('<p>one&#8209;for&#x2D;two&nbsp;<b>stock&#160;split</b> &ldquo;now&rdquo;</p><script>x</script>'), 'one-for-two stock split "now"');
});
const input = (more) => ({ countDay: '2026-10-29', asOf: '2026-12-19', covers: [], documents: [], filings: [], ...more });
test('a merger paid in shares counts, one paid in cash does not', () => {
  const doc = (text, items = '2.01,9.01') => [{ filed: '2026-11-16', form: '8-K', accn: 'x', items, sentences: splitSentences(text).sentences }];
  const shares = 'At the Effective Time each share of common stock of NorthWestern was converted into the right to receive 0.98 validly issued, fully paid and non-assessable shares of common stock of Black Hills.';
  assert.deepEqual(actionsAfter(input({ documents: doc(shares) })).map((e) => e.kind), ['merger-completed-with-shares']);
  assert.deepEqual(actionsAfter(input({ documents: doc(shares, '7.01') })), [], 'without item 2.01 nothing is completed');
  assert.deepEqual(actionsAfter(input({ documents: doc('Each option was converted using an exchange ratio equal to the Merger Consideration divided by the average price.') })), [], 'conversion of awards');
  assert.deepEqual(actionsAfter(input({ documents: doc('Each share was converted into the right to receive $167.00 in cash per share, without interest (the "Merger Consideration").') })), []);
});
test('a split announced before the count and dated after it counts, one that only repeats an old one does not (invented, review round 1)', () => {
  const doc = (filed, text) => [{ filed, form: '8-K', accn: 'x', items: '8.01', sentences: splitSentences(text).sentences }], kinds = (documents) => actionsAfter(input({ documents })).map((e) => e.kind);
  assert.deepEqual(kinds(doc('2026-10-20', 'On October 20, 2026, the Company announced a two-for-one stock split effective November 10, 2026.')), ['split-in-8-K']);
  assert.deepEqual(kinds(doc('2026-10-20', 'On October 1, 2026, the Company effected a two-for-one stock split.')), [], 'the count contains it');
  assert.deepEqual(kinds(doc('2026-10-20', 'The Board approved a two-for-one stock split.')), [], 'without a day the count of ten days later is taken to contain it');
  assert.deepEqual(kinds(doc('2026-11-20', 'The Board approved a two-for-one stock split.')), ['split-in-8-K']);
  const paid = 'Each share was converted into the right to receive 0.98 validly issued shares of common stock of the buyer.';
  assert.deepEqual([actionsAfter(input({ documents: doc('2026-10-20', paid).map((d) => ({ ...d, items: '2.01' })) })), actionsAfter(input({ documents: doc('2026-11-20', paid).map((d) => ({ ...d, items: '2.01' })) })).length], [[], 1], 'a merger closed before the count is in it');
});
test('no sentence is left out, however many a document has (invented, review round 1)', () => {
  const text = Array.from({ length: 90 }, (_, i) => 'The instrument ' + i + ' will be adjusted in the event of any stock split.').join(' ') + ' On December 1, 2026, the Company effected a two-for-one stock split.';
  assert.equal(splitSentences(text).sentences.length, 91);
  assert.equal(hit(text, '2026-10-30').basis, 'date');
});
test('ratio in a report, successor and change in control; nothing before the count or after the data day', () => {
  const split = (day, value = 8, where = '') => [{ filed: '2026-11-05', accn: 'r', splits: [{ day, value, where }] }];
  assert.deepEqual(actionsAfter(input({ covers: split('2026-10-30') })).map((e) => e.kind), ['split-ratio-in-report']);
  for (const covers of [split('2026-10-29'), split('2026-10-30', 1), split('2026-10-30', 8, 'LegalEntity=Target;')]) assert.deepEqual(actionsAfter(input({ covers })), []);
  const filing = (filed, form, items) => [{ filed, form, items, accn: 'f' }];
  assert.deepEqual(actionsAfter(input({ filings: filing('2026-11-10', '8-K12B', '8.01') })).map((e) => e.kind), ['successor-registrant']);
  assert.deepEqual(actionsAfter(input({ filings: filing('2026-12-01', '8-K', '5.01,5.02') })).map((e) => e.kind), ['change-in-control']);
  assert.deepEqual(actionsAfter(input({ filings: filing('2026-12-15', '8-K', '1.01,2.01,3.02') })).map((e) => e.kind), ['merger-completed-with-shares']);
  for (const filings of [filing('2026-12-15', '8-K', '2.01,9.01'), filing('2026-12-15', '8-K', '3.02'), filing('2026-12-20', '8-K', '5.01'), filing('2026-10-28', '8-K', '5.01')]) assert.deepEqual(actionsAfter(input({ filings })), []);
});

test('a long sentence is read to its end, and only what stands near the split words speaks against it', () => {
  const words = (n) => 'after the completion of the customary settlement procedures '.repeat(n), split = 'On October 20, 2026 the Board approved a two-for-one stock split ';
  const late = hit(split + words(8) + 'which will become effective on November 10, 2026.', '2026-10-30');
  assert.deepEqual([late.basis, late.sentence.length <= 540], ['date', true]);
  assert.equal(hit(split + words(8) + 'which became effective on October 25, 2026.', '2026-10-30'), null);
  assert.equal(hit(split + words(8) + 'which will become effective on November 10, 2026, in the event of a delay later.', '2026-10-30').basis, 'date');
  assert.equal(hit(split + words(8) + 'which will become effective for all holders of common stock, including those of record on October 28, 2026 and owners holding through brokers, banks or other nominees, at the close of business on November 10, 2026.', '2026-10-30').basis, 'date', 'no distance and no date between speaks against it');
  assert.equal(hit(split + words(8) + 'with notes that become payable on August 15, 2031.', '2026-10-30'), null, 'years later (Akamai, November 2026)');
  assert.equal(hit(split + words(8) + 'at a tax rate of 21 % ' + words(3) + 'and at June 30, 2026 as before, with trading to begin on 9 November 2026.', '2026-10-30').basis, 'date');
  assert.equal(hit('The Board approved a two-for-one stock split effective January 5, 2028.', '2026-10-30').basis, 'date', 'near the split words any later date counts');
  for (const day of ['Nov. 10, 2026', 'Nov 10, 2026', 'NOV. 10, 2026', '10 Nov. 2026', 'the 10th day of November, 2026', 'November 10', 'Jan. 5', '11/10/26', '10.11.2026', '2026-11-10', 'November 2026', '31 Oct. 2026', '10 November'])
    assert.equal(hit('On October 20, 2026, the Company announced a two-for-one stock split effective ' + day + '.', '2026-10-30')?.basis, 'date', day);
  for (const text of ['The shares will be distributed on Nov. 10, 2026.', 'It covers all holders. Trading on a split-adjusted basis will begin on November 10, 2026.'])
    assert.equal(hit('On October 20, 2026 the Board approved a two-for-one stock split. ' + text, '2026-10-30')?.basis, 'date', text);
  for (const text of ['A conference call takes place on November 10, 2026.', 'It covers all holders. It is final. The shares will be distributed on November 10, 2026.', 'The shares were distributed on October 25, 2026.'])
    assert.equal(hit('On October 20, 2026 the Board approved a two-for-one stock split. ' + text, '2026-10-30'), null, text);
  for (const text of ['The stock split: November 10, 2026.', 'A two-for-one split is due on November 10, 2026.', 'The split of its common shares is due on November 10, 2026.'])
    assert.equal(hit(text, '2026-10-30')?.basis, 'date', text);
  assert.equal(hit('On October 20, 2025 the Board approved a two-for-one stock split effective 10 Nov. 2025.', '2026-10-30'), null, 'a day with its year is no day of this year');
  for (const text of ['The Board will discuss a stock split.', 'Press release: two-for-one stock split.']) assert.equal(hit(text, '2026-10-30'), null, 'without a date it takes a ratio and something that is done: ' + text);
  const undated = 'The Board approved a two-for-one stock split ' + words(8), basis = (text) => hit(text, '2026-10-30')?.basis;
  assert.deepEqual([basis(undated + 'as planned on January 5, 2024.'), basis(undated + 'as restated.'), basis('Holders of the stock split shares ' + words(8) + 'as of October 25, 2026. The Board approved a two-for-one stock split.')], ['no-date', 'no-date', 'no-date']);
  const paid = [{ filed: '2026-11-16', form: '8-K', accn: 'x', items: '2.01', sentences: splitSentences('The Company issued 5,000,000 shares to the sellers ' + words(8) + 'and adopted a new award plan.').sentences }];
  assert.deepEqual(actionsAfter(input({ documents: paid })).map((e) => e.kind), ['merger-completed-with-shares']);
});
console.log('sec-share-events: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
