'use strict';
// Corporate actions after a share count (W17 step 5b). The sentences are cut from 8-K and 6-K documents of 2026.
const assert = require('node:assert/strict');
const { plainText, splitSentences, datesIn, splitAfter, actionsAfter, splitFacts, settledSplit } = require('../lib/sec-share-events.js');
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

// Sandisk, 8-K of 29.10.2026 (0001628280-26-068243) and of 19.11.2026 (0001628280-26-075127); SiTime, 8-K of 4.12.2026 (0001193125-26-488538).
const PLAN = 'On October 29, 2026, Sandisk Corporation (the "Company") announced that its Board of Directors approved an eight-for-one forward stock split (the "Stock Split") of its common stock. In connection with the Stock Split, each of the Company\'s stockholders of record as of the close of business on November 9, 2026 will receive seven additional shares for each share held, which will be issued after market close on Thursday, November 19, 2026.';
const DONE = 'On November 19, 2026 , Sandisk Corporation (the "Company") filed a Certificate of Amendment (the "Amendment") to its Amended and Restated Certificate of Incorporation with the Secretary of State of Delaware to effect the previously announced 8-for-1 forward stock split of the Company\'s common stock. The Amendment, which became effective at 4:01 p.m. Eastern Time on November 19, 2026 , is filed as Exhibit 3.1 to this Current Report on Form 8-K. Trading is expected to commence on a split-adjusted basis at market open on Friday, November 20, 2026.';
const SITIME = 'On November 4, 2026, SiTime Corporation announced a three-for-one forward stock split (the "Stock Split") of the Company\'s issued common stock. The Company filed the Amendment to effect the Stock Split and proportionately increase the number of shares. The Amendment, which became effective at 4:01 p.m. Eastern Time on December 4, 2026, is filed as Exhibit 3.1. Trading is expected to commence on a split-adjusted basis at market open on December 7, 2026.';
const NAME = 'Sandisk Corp', facts = (more) => ({ ratios: [], added: [], reverse: false, others: false, second: false, named: true, inForce: [], effective: null, trading: [], distributed: [], ...more });
test('a document names the ratio, the added shares, the day in force and the days of trading; a plan is not in force', () => {
  assert.deepEqual(splitFacts(PLAN, NAME), facts({ ratios: [8], added: [7], distributed: ['2026-11-19'] }));
  assert.deepEqual(splitFacts(DONE, NAME), facts({ ratios: [8], inForce: ['2026-11-19'], effective: '2026-11-19', trading: ['2026-11-20'] }));
  assert.deepEqual(splitFacts(SITIME, 'SITIME Corp'), facts({ ratios: [3], inForce: ['2026-12-04'], effective: '2026-12-04', trading: ['2026-12-07'] }));
  assert.deepEqual([splitFacts(DONE.replace('which became effective', 'which will become effective'), NAME)].map((x) => [x.effective, x.inForce]), [[null, []]]);
  assert.deepEqual([splitFacts(DONE + ' The Amendment became effective on November 20, 2026.', NAME)].map((x) => [x.effective, x.inForce]), [[null, ['2026-11-19', '2026-11-20']]], 'two days');
  assert.deepEqual(splitFacts('The Amendment, which became effective on November 19, 2026, declassifies the Board.'), facts({ named: false }), 'a change of the charter without a split');
});
test('a ratio is read whole or not at all', () => {
  const ratio = (words) => splitFacts('The Board approved a ' + words + ' forward stock split.').ratios;
  for (const [words, k] of [['thirty-five-for-one', 35], ['1,500-for-1', 1500], ['one hundred fifty-for-one', 150], ['three-for-two', 1.5], ['eight (8)-for-one (1)', 8], ['two for one', 2], ['4:1', 4], ['20-to-1', 20], ['three hundred and five-for-one', 305]]) assert.deepEqual(ratio(words), [k], words);
  assert.deepEqual(ratio('eight (9)-for-one'), [null], 'words and digits differ');
  assert.deepEqual(ratio('five three-for-one'), [null], 'not one number');
  assert.deepEqual(splitFacts('The stock split was approved at a ratio of 5-for-1.').ratios, [5], 'the ratio behind the words');
  assert.deepEqual(splitFacts('The stock split took effect at 12:01 a.m. and raised the authorized shares from 450,000,000 to 3,600,000,000.').ratios, []);
  assert.deepEqual(splitFacts('Holders will receive thirty-four additional shares for each share held.').added, [34]);
});
test('a split is settled only by one filed ratio, a day in force after the count, and nothing else open', () => {
  const doc = (text, filed, accn, form = '8-K') => ({ form, filed, accn, items: '5.03', ...splitSentences(text), ...splitFacts(text, NAME) });
  const cover = { asOf: '2026-10-26', filed: '2026-10-30' }, tags = [{ value: 8, day: '2026-10-29', where: '' }, { value: 7, day: '2026-11-19', where: '' }];
  const ask = ({ documents = [doc(PLAN, '2026-10-29', 'a'), doc(DONE, '2026-11-19', 'b')], splits = tags, filings = [], asOf = '2026-12-19', count = cover } = {}) => {
    const covers = [{ ...count, accn: 'r', splits }]; return settledSplit({ cover: count, asOf, covers, documents, events: actionsAfter({ countDay: count.asOf, asOf, covers, documents, filings }) });
  };
  assert.deepEqual(ask(), { factor: 8, effective: '2026-11-19', priceFrom: '2026-11-20', accn: 'b', filed: '2026-11-19' });
  assert.equal(ask({ documents: [doc(PLAN, '2026-10-29', 'a')] }), null, 'only announced');
  assert.equal(ask({ asOf: '2026-11-18' }), null, 'not yet in force on the data day');
  assert.equal(ask({ count: { ...cover, filed: '2026-11-20' } }), null, 'the report with the count came after the split and may contain it');
  assert.equal(ask({ splits: [{ value: 4, day: '2026-10-29', where: '' }] }), null, 'the tag of the report gives another ratio');
  assert.equal(ask({ documents: [doc(DONE, '2026-11-19', 'b')] }), null, 'a tag of 7 that no text explains as added shares');
  assert.equal(ask({ documents: [doc(PLAN, '2026-10-29', 'a'), doc(DONE, '2026-11-19', 'b'), doc('The Board approved a two-for-one forward stock split.', '2026-12-10', 'c')] }), null, 'a second split');
  assert.equal(ask({ documents: [doc(DONE.replace('8-for-1 forward', '1-for-8 reverse'), '2026-11-19', 'b')], splits: [] }), null, 'a reverse split pays out fractions');
  assert.equal(ask({ filings: [{ filed: '2026-12-01', form: '8-K', items: '5.01', accn: 'x' }] }), null, 'a change in control stays open');
  assert.equal(ask({ documents: [doc(PLAN, '2026-10-29', 'a', '6-K'), doc(DONE, '2026-11-19', 'b', '6-K')] }), null, 'no 8-K');
  assert.deepEqual(actionsAfter(input({ countDay: '2026-10-26', documents: [doc(DONE, '2026-11-19', 'b')] })).map((e) => e.kind), ['split-in-8-K'], 'the report that it is in force is a sign by itself');
  assert.equal(settledSplit({ cover, asOf: '2026-12-19', covers: [], documents: [doc(DONE, '2026-11-19', 'b')], events: [] }), null);
});


test('what the blind review found: each case leaves the split open', () => {
  const doc = (text, filed, accn, form = '8-K') => ({ form, filed, accn, items: '5.03', ...splitSentences(text), ...splitFacts(text, NAME) });
  const cover = { asOf: '2026-10-26', filed: '2026-10-30' };
  const ask = (...documents) => settledSplit({ cover, asOf: '2026-12-19', covers: [], documents, events: actionsAfter({ countDay: cover.asOf, asOf: '2026-12-19', covers: [], documents, filings: [] }) });
  const one = (text, filed = '2026-11-19') => ask(doc(text, filed, 'b')), told = doc(PLAN, '2026-10-29', 'a');
  assert.equal(one(DONE).factor, 8, 'the unchanged document settles it');
  assert.equal(one(DONE.replace('8-for-1 forward', '10-for-1 reverse')), null, 'a reverse split written with the large number first');
  assert.equal(ask(doc(DONE, '2026-11-19', 'b'), doc('The Company effected a share consolidation.', '2026-12-01', 'c')), null, 'a consolidation beside it');
  for (const words of ['3-for-2', '5-for-2']) assert.equal(one(DONE.replace('8-for-1', words)), null, words + ' pays out fractions');
  assert.equal(ask(doc(DONE, '2026-11-19', 'b'), doc('Our subsidiary completed an 8-for-1 stock split.', '2026-12-01', 'c')), null, 'the same ratio of a subsidiary beside it');
  assert.equal(one(DONE.replace("of the Company's common stock", "of the Company's Series A preferred stock")), null, 'a split of preferred stock');
  assert.equal(one(DONE.replace("of the Company's common stock", 'of the common stock of its subsidiary')), null, 'a split of a subsidiary');
  assert.equal(one(DONE.replace("of the Company's common stock", 'of the common stock of Acme')), null, 'a split of another firm');
  const authorised = "On November 19, 2026, the Company filed an amendment to increase its authorized shares. The Amendment, which became effective on November 19, 2026, is Exhibit 3.1. The Company intends to file a further amendment to effect an 8-for-1 stock split of the Company's common stock in January. Trading is expected to begin on a split-adjusted basis on January 5, 2027.";
  assert.equal(one(authorised), null, 'more authorised shares now, the split later');
  assert.equal(ask(doc(authorised, '2026-11-19', 'b'))?.factor, undefined);
  assert.equal(one(DONE.replace('filed a Certificate', 'will file a Certificate')), null, 'the filing itself is planned');
  assert.equal(one(DONE.replace('filed a Certificate', 'filed a proxy statement on a proposed Certificate')), null, 'a proposal was filed, not the amendment');
  assert.equal(splitFacts(DONE).effective, null, 'without the name of the filer nobody knows whose amendment it is');
  assert.equal(one(DONE, '2026-11-18'), null, 'the day in force lies after the filing that names it');
  assert.equal(ask(told, doc(DONE, '2026-11-19', 'b'), doc(DONE.replaceAll('November 19', 'November 23'), '2026-11-24', 'c')), null, 'two 8-K with two days');
  assert.equal(ask(doc(DONE.replace('eight-for-one', '').replace('8-for-1 forward ', ''), '2026-11-19', 'b'), { ...told, trading: ['2026-11-20'] }), null, 'the proof names no ratio');
  assert.equal(ask(told, doc(DONE, '2026-11-19', 'b'), doc('Holders will receive two additional shares for each share held.', '2026-11-20', 'c')), null, 'other added shares');
});
test('what the second blind review found: only the plain split is taken', () => {
  const doc = (text, filed, accn, form = '8-K') => ({ form, filed, accn, items: '5.03', ...splitSentences(text), ...splitFacts(text, NAME) });
  const cover = { asOf: '2026-10-26', filed: '2026-10-30' }, trade = ' Trading is expected to commence on a split-adjusted basis at market open on Friday, November 20, 2026.', bare = DONE.replace(trade, '');
  const signs = (documents) => actionsAfter({ countDay: cover.asOf, asOf: '2026-12-19', covers: [], documents, filings: [] }), ask = (...documents) => settledSplit({ cover, asOf: '2026-12-19', covers: [], documents, events: signs(documents) });
  const from = (text) => ask(doc(text, '2026-11-19', 'b'))?.priceFrom ?? null, later = (text) => ask(doc(DONE, '2026-11-19', 'b'), doc(text, '2026-12-10', 'c'));
  // The day belongs to the trading, not to the announcement.
  assert.equal(from(bare + ' On November 19, 2026, the Company announced that its shares will begin trading on a split-adjusted basis on the next trading day.'), null);
  assert.equal(from(bare + ' On November 19, 2026, the Company announced that its shares will begin trading on a split-adjusted basis on November 20, 2026.'), '2026-11-20');
  assert.equal(from(bare + ' The shares trade on a split-adjusted basis at the open of trading on November 20, 2026.'), '2026-11-20');
  assert.equal(from(bare + ' The shares begin trading on a split-adjusted basis on November 20, 2026, and at the open of trading on November 23, 2026 in Frankfurt.'), null, 'two days in one sentence');
  assert.equal(from(bare + ' The shares will not begin trading on a split-adjusted basis on November 20, 2026.'), null);
  // The further shares are handed out, not a press release or cash.
  assert.equal(from(bare + ' A copy of the press release announcing the stock split, issued on November 19, 2026, is attached.'), null);
  assert.equal(from(bare + ' The quarterly cash dividend paid on November 24, 2026 will not be adjusted for the stock split.'), null);
  assert.equal(from(bare + ' Holders will receive the new shares on December 10, 2026.'), '2026-12-11');
  assert.equal(from(bare + ' Holders will receive the new shares on or about December 10, 2026.'), null);
  // The stock is the filer's own, and the filer is the subject.
  const acme = (head) => ask(doc(DONE.replace('Sandisk Corporation (the "Company")', head).replace("of the Company's common stock", 'of its common stock'), '2026-11-19', 'b'));
  assert.equal(acme('Sandisk Corporation (the "Company")').factor, 8);
  assert.equal(acme('the Company').factor, 8);
  for (const head of ['Acme Corp., in which the Company holds 30%,', 'Target Inc.', 'Acme Corporation (the "Company")', 'the largest customer of the Company', 'Acme']) assert.equal(acme(head), null, head);
  assert.equal(ask(doc(DONE + ' Acme completed an 8-for-1 split of its common stock.', '2026-11-19', 'b')), null, 'its, but not of the filer');
  assert.equal(ask(doc(PLAN + ' Acme Corporation announced an 8-for-1 stock split.', '2026-10-29', 'a'), doc(DONE, '2026-11-19', 'b')), null, 'another firm by name');
  assert.equal(ask(doc(PLAN, '2026-10-29', 'a'), doc(DONE, '2026-11-19', 'b')).factor, 8);
  assert.equal(later('Acme Corporation completed an 8-for-1 stock split of its common stock.'), null);
  assert.equal(ask(doc(DONE.replace("the Company's common stock", "the Company's Class A common stock"), '2026-11-19', 'b')), null, 'one class of several');
  // Fewer shares, also without the word reverse.
  for (const more of [' The outstanding shares were combined.', ' As a result, every twenty shares of common stock were combined into one share.', ' Every twenty shares become fewer shares.', ' The Company also considers a reverse transaction.', ' Twenty shares were converted into one share.']) assert.equal(ask(doc(DONE + more, '2026-11-19', 'b')), null, more);
  // A second action, or a word on a split after the proof that is not proven itself.
  for (const text of ["On December 10, 2026, the second 8-for-1 stock split of the Company's common stock became effective.", 'On December 10, 2026, the Company completed an 8-for-1 split of its common stock.', 'The Board declared a stock dividend.']) assert.equal(later(text), null, text);
  for (const more of [' The Board also plans a further stock split.', ' The Board declared a dividend of 0.05 shares per share.', ' The dividend is payable in shares.']) assert.equal(ask(doc(DONE + more, '2026-11-19', 'b')), null, more);
  assert.equal(later('The Company opened a plant.').factor, 8, 'a document without a word on a split changes nothing');
  assert.equal(ask(doc(DONE, '2026-11-19', 'b'), doc('The Certificate of Amendment to effect the stock split became effective on November 18, 2026.', '2026-11-19', 'c')), null, 'another day in force, told without a proof');
});
test('a split or a dividend in shares is a sign in every wording; cash and the terms of a contract are none', () => {
  const kinds = (text) => { const d = { form: '8-K', filed: '2026-11-05', accn: 'x', items: '8.01', ...splitSentences(text), ...splitFacts(text, NAME) }; return actionsAfter({ countDay: '2026-10-26', asOf: '2026-12-19', covers: [], documents: [d], filings: [] }).map((e) => e.kind); };
  for (const what of ['a two-for-one split of its common stock', 'a 3-for-1 split', 'a dividend of one additional share of common stock for each share outstanding', 'a dividend of 0.0106 shares per share', 'a 100% common stock dividend', 'a stock dividend', 'one additional share for every share held'])
    for (const when of [', payable December 1, 2026', '']) assert.deepEqual(kinds('The Board declared ' + what + when + '.'), ['split-in-8-K'], what + when);
  for (const text of ['The Board declared a quarterly common stock dividend of $0.45 per share.', 'The common stock dividend was increased by 10% on December 1, 2026.', 'Shares distributed pursuant to a stock dividend will be retained by the Agent.', 'If the Company, while this Warrant is outstanding, pays a stock dividend on its Common Stock, the price changes.', 'The Board declared a dividend of one preferred share purchase right.']) assert.deepEqual(kinds(text), [], text);
});
test('the price counts from the day of split-adjusted trading, else from the day after the shares were handed out', () => {
  const doc = (text, filed, accn) => ({ form: '8-K', filed, accn, items: '5.03', ...splitSentences(text), ...splitFacts(text, NAME) });
  const cover = { asOf: '2026-10-26', filed: '2026-10-30' }, trade = ' Trading is expected to commence on a split-adjusted basis at market open on Friday, November 20, 2026.', bare = DONE.replace(trade, '');
  const from = (...texts) => { const documents = texts.map((t, n) => doc(t, '2026-11-19', String(n))); return settledSplit({ cover, asOf: '2026-12-19', covers: [], documents, events: actionsAfter({ countDay: cover.asOf, asOf: '2026-12-19', covers: [], documents, filings: [] }) })?.priceFrom ?? null; };
  assert.notEqual(bare, DONE);
  assert.equal(from(DONE), '2026-11-20');
  assert.equal(from(DONE.replace('November 20, 2026', 'December 22, 2026')), '2026-12-22', 'trading starts a month after the day in force');
  assert.equal(from(DONE.replaceAll('at 4:01 p.m. Eastern Time on November 19', 'at 12:01 a.m. Eastern Time on November 19').replace('November 20', 'November 19')), '2026-11-19', 'in force just after midnight, traded adjusted the same day');
  assert.equal(from(bare), null, 'no day of trading and none of distribution');
  assert.equal(from(bare + ' The record date of the stock split is November 9, 2026.'), null, 'a record day alone does not say when the price changes');
  assert.equal(from(bare + ' The additional shares of the stock split will be distributed on December 21, 2026.'), '2026-12-22', 'the day after the distribution');
  assert.equal(from(DONE + ' The additional shares of the stock split will be distributed on December 21, 2026.'), null, 'handed out after the trading day: they contradict each other');
  assert.equal(from(DONE, 'Trading will begin on a split-adjusted basis on November 24, 2026.'), null, 'two days of trading');
  for (const vague of ['on or about November 20, 2026', 'after the close of business on November 20, 2026', 'soon']) assert.equal(from(bare + ' Trading is expected to commence on a split-adjusted basis ' + vague + '.'), null, vague);
  assert.equal(from(DONE.replace('November 20, 2026', 'November 18, 2026')), null, 'adjusted trading before the day in force');
});

console.log('sec-share-events: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
