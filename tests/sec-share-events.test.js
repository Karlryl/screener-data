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
  // Constructed: a dated issue of shares in the same report says nothing about the split without a date.
  assert.equal(hit('On August 3, 2026 the Company issued 1,000 additional shares to its officer for each milestone met. The Board approved a 2-for-1 forward split of the common stock.', '2026-10-26')?.basis, 'no-date');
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

const FILED = 'On November 19, 2026, Sandisk Corporation (the "Company") filed a Certificate of Amendment (the "Amendment") to its Amended and Restated Certificate of Incorporation with the Secretary of State of Delaware to effect the previously announced 8-for-1 forward stock split of the Company\'s common stock. The Amendment, which became effective at 4:01 p.m. Eastern Time on November 19, 2026, is filed as Exhibit 3.1.';
const kinds = (text, countDay = '2026-10-26', filed = '2026-11-19') => actionsAfter(input({ countDay, documents: [{ filed, form: '8-K', accn: 'b', items: '5.03', ...splitSentences(text) }] })).map((e) => e.kind);
test('a split told without the words "stock split" is a sign', () => {
  for (const text of ['The Board declared a two-for-one split of the common stock.', 'The Board declared a dividend of one additional share on every share held.', 'The Board approved a 100% common stock dividend.', 'The Board declared a stock dividend.', 'The Company paid a stock dividend.',
    'Holders will receive seven additional shares for each share held.', 'Upon effectiveness every eight shares of common stock will be exchanged for one new share.']) assert.deepEqual(kinds(text), ['split-in-8-K'], text);
  for (const text of ['The Board declared a dividend of $0.24 per share of common stock.', 'The Conversion Rate will be adjusted if the Company pays a stock dividend.', 'The Company issued 8,000 additional shares under the plan.']) assert.deepEqual(kinds(text), [], text);
});
test('the day on which a split is in force stands in another sentence', () => {
  const undated = FILED.replace('On November 19, 2026, ', '');
  assert.deepEqual([splitSentences(undated).inForce, kinds(undated)], [['2026-11-19'], ['split-in-8-K']]);
  for (const words of ['became effective as of November 19, 2026', 'will become effective on November 19, 2026', 'is effective as of 5:00 p.m. on November 19, 2026']) assert.deepEqual(kinds(undated.replace('became effective at 4:01 p.m. Eastern Time on November 19, 2026', words)), ['split-in-8-K'], words);
  assert.deepEqual(kinds(undated, '2026-11-20', '2026-11-21'), [], 'in force before the count');
  // Strategy, 8-K 0001193125-26-437776: terms of a preferred stock, which name splits only as a reason to adjust the conversion rate.
  assert.deepEqual(kinds('The Certificate of Designations is hereby amended. "Amendment and Restatement Effective Time" means January 1, 2027. If the Company effects a stock split of the Class A Common Stock without giving effect to such stock split, or decides not to effect such stock split, the rate changes.'), []);
  assert.deepEqual(kinds('The Company told holders of an 8-for-1 stock split. The Certificate of Amendment is effective as of November 19, 2026.'), ['split-in-8-K'], 'a ratio is enough');
  assert.deepEqual(kinds('Class B shares carry ten-for-one votes. The Certificate of Amendment is effective as of November 19, 2026.'), [], 'a ratio of votes');
  assert.deepEqual(kinds('The Certificate of Amendment, which became effective on November 19, 2026, declassifies the Board.'), [], 'an amendment without a split');
});
test('a split of the very day of the count: nobody knows on which side the count stands', () => {
  assert.deepEqual(kinds(FILED, '2026-11-19'), ['split-in-8-K']);
  assert.deepEqual(kinds('On November 19, 2026, the Company effected a 1-for-15 reverse stock split.', '2026-11-19'), ['split-in-8-K']);
  // Klarna, 6-K of 27.05.2026: the annual report names an old split beside the balance sheet day.
  assert.deepEqual(kinds('The Board also oversaw a twelve-for-one share split and amounts have been converted at the closing rate at November 19, 2026.', '2026-11-19'), []);
});

console.log('sec-share-events: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
