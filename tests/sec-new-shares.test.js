'use strict';
// Real passages (fixtures, cut from filings read on 2026-12-22) against the new-shares reading; writes no files outside a temp folder.
const assert = require('node:assert/strict');
const { classifyDocument, combineFirm, applyNewShares, isBuyer } = require('../lib/sec-new-shares.js');
const { sizeEvidence } = require('../lib/official-size.js');

const passages = require('./fixtures/sec-new-shares/passages.json');
const passage = (key) => { const p = passages.find((x) => x.key === key); assert.ok(p, 'fixture ' + key); return p; };
const AS_OF = '2026-12-19';
const read = (key, change = {}) => { const p = { ...passage(key), ...change }; return classifyDocument(p, { asOf: change.asOf || AS_OF, name: p.name }); };
const is = (key, state, shares, date) => { const got = read(key); assert.deepEqual([got.state, got.shares, got.date], [state, shares, date], key); };
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (error) { failed++; console.error('FAIL ' + name + '\n  ' + error.message.split('\n').slice(0, 12).join('\n  ')); } };

test('PRME: a priced underwritten offering whose delivery date has passed is completed', () => {
  is('prme-final', 'completed', 35714286, '2026-11-12');
  const got = read('prme-final');
  assert.equal(got.includesOption, false);
  assert.ok(got.sentence.length <= 400 && got.accn && got.url);
});
test('the same offering before its delivery date is only announced', () => assert.equal(read('prme-final', { asOf: '2026-11-11' }).state, 'announced'));
test('a delivery on or before the count day is already in the count', () => assert.equal(read('prme-final', { countDay: '2026-11-13' }).state, 'announced'));
test('a preliminary prospectus without a price and an underwriting agreement without closing change nothing', () => {
  is('prme-preliminary', 'announced', null, null);
  is('prme-agreement', 'announced', null, null);
});
test('a pricing release with a passed expected closing under an underwritten offering', () => is('cldx-pricing', 'completed', 8950000, '2026-12-11'));
test('the closing names the option shares on top of the offering (KDP)', () => { is('kdp-closing', 'completed', 66666667, '2026-11-16'); assert.equal(read('kdp-closing').includesOption, true); });
test('"The Offering closed on" (Life Time)', () => is('lth-closed', 'completed', 8500000, '2026-12-09'));
test('an at-the-market programme is only announced', () => is('sfl-atm', 'announced', null, null));
test('shares sold under a programme whose period is not said are unclear', () => is('glue-atm-sold', 'unclear', 2955082, '2026-11-25'));
test('a sale by existing holders brings no new shares', () => { is('alh-resale', 'announced', null, null); is('trmd-secondary', 'none', null, null); });
test('a convertible note and a notes offering are no issue of shares', () => { is('rgen-convertible', 'none', null, null); is('dal-notes', 'none', null, null); });
test('best efforts by placement agents is unclear even after the expected delivery', () => is('usar-placement', 'unclear', 55350552, '2026-12-15'));
test('a purchase price paid in shares at closing is completed', () => is('ibp-merger', 'completed', 1381731, '2026-11-12'));

// Constructed wordings below (no filing quoted): one per guard.
const made = (text, extra = {}) => classifyDocument({ form: '8-K', filed: '2026-11-20', countDay: '2026-10-30', accn: 'x', text, ...extra }, { asOf: AS_OF, name: 'Acme Inc.' });
test('a closing before the count day is none, without a day of its own after it completed', () => {
  assert.equal(made('On October 1, 2026, the Company issued 2,000,000 shares of common stock.').state, 'none');
  assert.equal(made('The Company issued 2,000,000 shares of common stock to the sellers.').state, 'completed');
  assert.equal(made('The Company issued 2,000,000 shares of common stock to the sellers.', { filed: '2026-11-05' }).state, 'unclear');
});
test('plans, warrants, conversions and balances are no issue', () => {
  for (const text of [
    'On November 12, 2026, the Company issued 2,000,000 shares of common stock upon the exercise of warrants.',
    'On November 12, 2026, the Company issued 2,000,000 shares of common stock under its employee share scheme.',
    'On November 12, 2026, the Company sold warrants to acquire 2,000,000 shares of common stock in warrant transactions.',
    'On November 12, 2026, the Company confirms that its issued share capital consisted of 2,000,000 ordinary shares issued.',
    'On November 12, 2026, the Company issued a press release announcing the pricing of an offering of 2,000,000 shares of common stock.',
    'The Company will have issued 2,000,000 shares of common stock on December 1, 2026.',
  ]) assert.ok(['none', 'announced'].includes(made(text).state), text);
});
test('a maximum is no number, own shares of a subsidiary are no issue, a balance date is no event day', () => {
  assert.equal(made('On November 12, 2026, the Company completed its rights offering of rights to purchase up to 2,000,000 shares of common stock.').shares, null);
  assert.equal(made('On November 12, 2026, the Company issued 2,000,000 shares to a wholly owned subsidiary, classified as treasury shares.').state, 'none');
  assert.equal(made('Subsequent to September 30, 2026, we issued 2,000,000 shares of common stock, leaving 9,000,000 as of November 18, 2026.').state, 'unclear');
});
test('an offering counts only as final prospectus, delivered by the data day and taken on by underwriters', () => {
  const offer = (day, head = '', firm = 'The underwriters') => made(head + 'Acme is offering 2,000,000 shares of common stock at a public offering price of $5.00 per share. ' + firm + ' expect to deliver the shares on or about ' + day + '.', { form: '424B5' }).state;
  assert.equal(offer('November 12, 2026'), 'completed');
  assert.equal(offer('November 12, 2026', 'PRELIMINARY PROSPECTUS SUPPLEMENT, subject to completion. '), 'announced');
  assert.equal(offer('December 30, 2026'), 'announced');
  assert.equal(offer('November 12, 2026', '', 'The placement agents'), 'unclear');
});
test('wording about the future is no event', () => assert.equal(made('The 2,000,000 shares that would be issued and sold were described on November 12, 2026.').state, 'none'));
test('a document filed after the data day is not read', () => assert.equal(made('The Company issued 2,000,000 shares of common stock.', { filed: '2026-12-21' }).state, 'none'));
test('the whole document is asked for only when its beginning leaves the state open', () => {
  assert.equal(made('Acme is offering 2,000,000 shares of common stock at a public offering price of $5.00 per share.', { form: '424B5', chars: 90000 }).needsFull, true);
  assert.equal(made('Notes due 2031.', { form: '424B5', chars: 90000 }).needsFull, false);
});

const prme = () => combineFirm(['prme-preliminary', 'prme-final', 'prme-agreement'].map((key) => read(key)));
test('one issue from several documents counts once', () => {
  const firm = prme();
  assert.equal(firm.result, 'new-shares');
  assert.equal(firm.issues.length, 1);
  assert.equal(firm.issues[0].shares, 35714286);
  const twice = combineFirm([read('prme-final'), { ...read('prme-final'), accn: 'second' }]);
  assert.equal(twice.issues.length, 1);
  assert.equal(twice.issues[0].documents.length, 2);
});
test('results per firm: nothing, open, not read', () => {
  assert.equal(combineFirm([read('sfl-atm')]).result, 'no-new-shares');
  assert.equal(combineFirm([read('usar-placement')]).result, 'unclear');
  assert.equal(combineFirm([read('sfl-atm')], { failed: ['a'] }).result, 'fetch-failed');
});

const record = () => ({ value: 1000, asOf: '2026-10-31', accn: 'a', form: '10-Q', filed: '2026-11-05', classes: [{ class: '', value: 100000000, asOf: '2026-10-31', symbols: ['PRME'], price: 4, currency: 'USD', priceDay: '2026-12-18', decimals: 0 }], estimate: 5 });
const size = (r) => sizeEvidence(r, { asOf: '2026-12-19' });
test('a full value becomes empty, the old count stays a lower bound, the input is not modified', () => {
  const input = record(), before = JSON.stringify(input), out = applyNewShares(input, prme());
  assert.deepEqual([out.value, out.reason, out.estimate], [null, 'new-shares-after-count', undefined]);
  assert.equal(out.newShares.issues[0].shares, 35714286);
  assert.equal(JSON.stringify(input), before);
  const evidence = size(out);
  assert.equal(evidence.marketCap.value, null);
  assert.ok(evidence.marketCapLowerBound.value > 399999990 && evidence.marketCapLowerBound.value <= 400000000, 'old count only');
});
test('unclear and not read give no lower bound', () => {
  for (const [result, reason] of [['unclear', 'new-shares-unclear'], ['fetch-failed', 'new-shares-fetch-failed']]) {
    const out = applyNewShares(record(), { result, issues: [] });
    assert.deepEqual([out.value, out.reason], [null, reason]);
    assert.equal(size(out).marketCapLowerBound, null);
    const bounded = applyNewShares({ ...record(), value: null, reason: 'class-not-listed' }, { result, issues: [] });
    assert.equal(bounded.reason, reason);
    // The same for every reason that leaves a bound, a split after the count among them; a reason without a bound stays.
    for (const more of [{ reason: 'other-classes-not-excluded' }, { reason: 'count-with-a-second-axis' }, { reason: 'corporate-action-after-count:split-in-8-K', oldCountIsLow: true }]) assert.equal(applyNewShares({ ...record(), value: null, ...more }, { result, issues: [] }).reason, reason, more.reason);
    assert.equal(applyNewShares({ ...record(), value: null, reason: 'corporate-action-after-count:split-in-8-K' }, { result, issues: [] }).reason, 'corporate-action-after-count:split-in-8-K');
  }
});
test('a value already empty for a merger keeps that reason, no new shares keeps everything', () => {
  const merged = { ...record(), value: null, reason: 'corporate-action-after-count:merger-completed-with-shares' };
  assert.equal(applyNewShares(merged, combineFirm([read('ibp-merger')])).reason, merged.reason);
  assert.equal(applyNewShares({ ...record(), value: null, reason: 'class-not-listed' }, prme()).reason, 'class-not-listed');
  const input = record();
  assert.equal(applyNewShares(input, { result: 'no-new-shares', issues: [] }), input);
});

// Seven firms of 2026-12-19: issued or offered, but not said how many after the count.
const SEVEN = { 'ahr-forwards-settled': 589179, 'air-pipe': 2215791, 'dlr-atm-year-to-date': 15900000, 'glue-atm-sold': 2955082, 'gme-atm-sold': 140000000, 'trno-atm-period': 6403736, 'usar-placement': 55350552 };
for (const [key, shares] of Object.entries(SEVEN)) test(key + ': only more shares are possible, so the old count is a lower bound and the full value stays empty', () => {
  const firm = combineFirm([read(key)]);
  assert.deepEqual([firm.result, firm.onlyMore, firm.issues.map((i) => i.shares)], ['unclear', true, [shares]]);
  const out = applyNewShares(record(), firm), evidence = size(out);
  assert.deepEqual([out.value, out.reason, out.estimate, evidence.marketCap.value], [null, 'new-shares-not-settled', undefined, null]);
  assert.ok(evidence.marketCapLowerBound.value > 399999990 && evidence.marketCapLowerBound.value <= 400000000, 'old count only');
});
test('an open statement with another meaning, without a number or beside an unread filing gives no bound', () => {
  const plain = 'As of December 1, 2026, the Company sold an aggregate of 2,000,000 shares of common stock pursuant to the Sales Agreement';
  const firm = (text, more) => combineFirm([made(text, { filed: '2026-12-03' })], more);
  assert.deepEqual([firm(plain + '.').result, firm(plain + '.').onlyMore], ['unclear', true]);
  for (const words of ['net of 9,000,000 repurchased shares', 'before the reverse stock split', 'and cancelled 3,000,000 shares', 'after 3,000,000 shares were tendered', 'before the merger with Beta Corp', 'to holders who converted Class B common stock', 'and redeemed its units'])
    assert.deepEqual([firm(plain + ' ' + words + '.').result, firm(plain + ' ' + words + '.').onlyMore], ['unclear', undefined], words);
  const swapped = passage('usar-placement').text.replace('shares of our common stock, par value', 'shares of our common stock in exchange for Class B common stock, par value');
  assert.deepEqual([read('usar-placement', { text: swapped }).state, combineFirm([read('usar-placement', { text: swapped })]).onlyMore], ['unclear', undefined], 'an offer in exchange');
  assert.equal(firm(plain + '.', { failed: ['a1'] }).onlyMore, undefined, 'an unread filing can say anything');
  const good = firm(plain + '.').issues[0], other = { ...made(plain + '.', { filed: '2026-12-03' }) };
  assert.ok(good);
  assert.equal(combineFirm([{ ...other, events: [{ ...other.events[0], shares: null }] }]).onlyMore, undefined, 'no number');
  assert.equal(combineFirm([other, { ...other, accn: 'b', events: [{ ...other.events[0], adds: false }] }]).onlyMore, undefined, 'the same issue told in two ways');
  assert.equal(combineFirm([other, { ...other, accn: 'b', events: [{ ...other.events[0], shares: 7e6, adds: false }] }]).onlyMore, undefined, 'one of two issues is open');
});
test('the bound is only for a firm that had a full value; other gaps and firms with completed issues stay as they were', () => {
  const more = { result: 'unclear', onlyMore: true, issues: [] };
  for (const open of [{ reason: 'other-classes-not-excluded' }, { reason: 'corporate-action-after-count:split-in-8-K', oldCountIsLow: true }]) {
    const out = applyNewShares({ ...record(), value: null, ...open }, more);
    assert.deepEqual([out.reason, size(out).marketCapLowerBound], ['new-shares-unclear', null], open.reason);
  }
  assert.equal(combineFirm([read('prme-final')]).onlyMore, undefined);
  assert.equal(applyNewShares(record(), { result: 'fetch-failed', onlyMore: true, issues: [] }).reason, 'new-shares-fetch-failed');
});
test('form 425: the firm is the buyer only where it filed about another company (GameStop about eBay)', () => {
  const { text, name } = passage('gme-425');
  assert.equal(isBuyer(text, name), true);
  assert.equal(isBuyer(text.replace('Subject Company: eBay Inc.', 'Subject Company: GameStop Corp.'), name), false, 'the firm is the target');
  assert.equal(isBuyer(text.replace('Filed by: GameStop Corp.', 'Filed by: eBay Inc.'), name), false, 'somebody else filed');
  assert.equal(isBuyer(text.replace('Subject Company: eBay Inc.', 'Subject Companies: eBay Inc. and others'), name), false, 'more than one');
  assert.equal(isBuyer('A letter to the employees.', name), false);
  assert.equal(isBuyer(text.replace('GameStop Corp.', 'US Steel Corp.'), 'US Foods Holding Corp.'), false, 'a first word too short to tell apart');
});

console.log(passed + ' passed, ' + failed + ' failed');
process.exitCode = failed ? 1 : 0;
