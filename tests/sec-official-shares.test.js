'use strict';
// Official share counts and market value (W17 step 5b). Fixtures are cut from real SEC answers: rows of the monthly data sets of
// 2026 and one XBRL instance. Prices are the closes of 18.12.2026.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { symbolKey, titleKind, adrRatio, coversOf, coverRowsFromInstance, newestCover, officialMarketValue } = require('../lib/sec-official-shares.js');
const { actionsAfter, splitSentences } = require('../lib/sec-share-events.js');

const DIR = path.join(__dirname, 'fixtures', 'sec-official-shares'), AS_OF = '2026-12-19';
const rows = () => JSON.parse(fs.readFileSync(path.join(DIR, 'covers.json'), 'utf8'));
const covers = coversOf(rows());
const price = (list) => new Map(list.map(([s, p, currency = 'USD', day = '2026-12-18']) => [symbolKey(s), { price: p, currency, day }]));
const value = (cik, tickers, prices, more = {}) => officialMarketValue({ covers: covers.get(cik), tickers, prices: price(prices), asOf: AS_OF, ...more });
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + e.message.split('\n').slice(0, 12).join('\n  ')); } };

test('Berkshire: every class at its own price, A is not 1,500 B', () => {
  const r = value('0001067983', ['BRK-B', 'BRK-A'], [['BRK-A', 863237], ['BRK-B', 575]]);
  assert.equal(r.reason, null);
  assert.deepEqual(r.classes.map((c) => [c.value, c.symbols, c.asOf]), [[480476, ['BRKA'], '2026-10-28'], [1403805594, ['BRKB'], '2026-10-28']]);
  assert.equal(r.value, 480476 * 863237 + 1403805594 * 575);
  assert.deepEqual([r.asOf, r.unverifiedSince, r.ageDays, r.form], ['2026-10-28', '2026-10-28', 52, '10-Q']);
});
test('Alphabet: three counts, class B has no listing, so no value', () => {
  const r = value('0001652044', ['GOOGL', 'GOOG', 'GOOGN', 'GOOGM'], [['GOOG', 278.61], ['GOOGL', 280]]);
  assert.deepEqual([r.value, r.reason, r.unlisted], [null, 'class-not-listed', ['ClassOfStock=CommonClassB;']]);
  assert.deepEqual(r.classes.map((c) => c.value).sort((a, b) => a - b), [827000000, 5579000000, 5888000000]);
  assert.deepEqual(r.classes.map((c) => c.decimals), [-6, -6, -6]);
});
test('Meta: the listing is printed without a class member, its title names class A', () => {
  const r = value('0001326801', ['META', 'METAM'], [['META', 800]]);
  assert.equal(r.reason, 'class-not-listed');
  assert.deepEqual(r.classes.map((c) => [c.value, c.symbols]), [[2214472367, ['META']], [341768886, []]]);
  assert.deepEqual(r.classes.map((c) => c.decimals), [32767, 32767]);
});
test('Brown-Forman: both classes listed under symbols without a dash', () => {
  const r = value('0000014693', ['BF-B', 'BF-A'], [['BF-A', 28], ['BF-B', 27]]);
  assert.equal(r.value, 168480849 * 28 + 290383416 * 27);
});
test('Mobileye: class B stands only in the balance sheet, so the cover count is not the firm', () => {
  const r = value('0001910139', ['MBLY'], [['MBLY', 4.8]]);
  assert.deepEqual([r.value, r.reason], [null, 'class-missing-on-cover']);
});
test('Himax: receipts are registered although the cover names ordinary shares', () => {
  const cik = '0001342338', p = [['HIMX', 7.96]];
  assert.equal(value(cik, ['HIMX'], p, { receipts: true }).reason, 'receipts-registered');
  assert.equal(value(cik, ['HIMX'], p, { receipts: null }).reason, 'receipts-not-excluded');
});
test('PBT Land: 100 shares are the shell before the merger, not the trust', () => {
  assert.equal(officialMarketValue({ covers: [...covers.values()].flat().filter((c) => c.accn === '0001213900-26-122740'), tickers: ['PBT'], prices: price([['PBT', 27.32]]), asOf: AS_OF }).reason, 'count-of-a-shell');
});
test('a corporate action after the count empties the value, an included one does not', () => {
  const cik = [...covers].find(([, l]) => l[0].accn === '0001628280-26-068601')[0], event = { kind: 'split-ratio-in-report', day: '2026-11-19', accn: 'x' };
  assert.equal(value(cik, ['SNDK'], [['SNDK', 92.32]], { events: [event] }).reason, 'corporate-action-after-count:split-ratio-in-report');
  assert.ok(value(cik, ['SNDK'], [['SNDK', 92.32]], { events: [{ ...event, included: true }] }).value > 0);
});
test('price: other currency, too old, missing', () => {
  const both = (a, b) => value('0000014693', ['BF-B', 'BF-A'], [a, b]).reason;
  assert.equal(both(['BF-A', 28], ['BF-B', 27, 'EUR']), 'price-not-in-usd');
  assert.equal(both(['BF-A', 28], ['BF-B', 27, undefined, '2026-12-10']), 'price-too-old');
  assert.equal(both(['BF-A', 28], ['XX', 1]), 'no-price-for-a-class');
});

const cover = (more = {}) => ({ cik: '1', accn: 'a', form: '10-Q', filed: '2026-11-05', counts: [{ class: '', value: 5e7, asOf: '2026-10-30' }], legalEntityCounts: 0, securities: [{ class: '', symbols: ['ABC'], title: 'Common Stock' }], balance: [], splits: [], splitText: [], ...more });
const one = (list, more = {}) => officialMarketValue({ covers: list, tickers: ['ABC'], prices: price([['ABC', 10]]), asOf: AS_OF, ...more });
test('the newest count wins, an amendment beats its original, a late 10-K/A does not beat a newer 10-Q', () => {
  const amended = cover({ accn: 'b', form: '10-Q/A', filed: '2026-11-20', counts: [{ class: '', value: 6e7, asOf: '2026-10-30' }] }), lateYear = cover({ accn: 'c', form: '10-K/A', filed: '2026-12-01', counts: [{ class: '', value: 1, asOf: '2026-02-01' }] });
  assert.equal(newestCover([cover(), lateYear, amended], AS_OF).accn, 'b');
  assert.equal(newestCover([cover(), { ...amended, filed: '2026-12-20' }], AS_OF).accn, 'a', 'a filing after the data day is not known yet');
});
test('a newer report without a readable count is not skipped in silence', () => {
  assert.equal(one([cover({ filed: '2026-08-05', counts: [{ class: '', value: 5e7, asOf: '2026-08-01' }] }), cover({ accn: 'n', counts: [] })]).reason, 'no-count-on-cover');
});
test('counts that contradict each other or the balance sheet stay empty', () => {
  assert.equal(one([cover({ counts: [{ class: '', value: 5e7, asOf: '2026-10-30' }, { class: '', value: 4e7, asOf: '2026-10-30' }] })]).reason, 'contradicting-counts');
  assert.equal(one([cover({ counts: [{ class: '', value: 5e4, asOf: '2026-10-30' }], balance: [{ class: '', value: 5e7, day: '2026-09-30' }] })]).reason, 'count-contradicts-balance-sheet');
  assert.equal(one([cover({ counts: [{ class: '', value: 5e7, asOf: '2026-10-30' }, { class: 'ClassOfStock=CommonClassA;', value: 1e7, asOf: '2026-10-30' }] })]).reason, 'count-with-and-without-class');
  assert.equal(one([cover({ counts: [], legalEntityCounts: 2 })]).reason, 'count-only-by-legal-entity');
});
test('a count older than 200 days gives an estimate, never a value', () => {
  const old = { filed: '2026-03-01', counts: [{ class: '', value: 5e7, asOf: '2026-02-20' }] };
  for (const form of ['10-Q', '20-F', '40-F']) { const r = one([cover({ ...old, form })]); assert.deepEqual([r.value, r.reason, r.estimate], [null, 'count-too-old', 5e8], form); }
});
test('a count above the balance sheet of the same filing stays empty, one below issued shares does not', () => {
  const against = (balance) => one([cover({ balance: [{ class: '', value: balance, day: '2026-09-30' }] })]);
  assert.equal(against(41e6).reason, 'count-contradicts-balance-sheet', 'PG&E: 477,743,590 shares lie with its own subsidiary');
  assert.equal(against(120e6).value, 5e8, 'treasury stock: the balance sheet tags issued shares');
});
test('one neutral class beside a listing of class A is not the firm (Inter & Co)', () => {
  assert.equal(one([cover({ securities: [{ class: '', symbols: ['ABC'], title: 'Class A common shares' }] })]).reason, 'other-classes-not-excluded');
});
test('preferred shares on the cover are not part of the value', () => {
  const r = one([cover({ counts: [{ class: 'ClassOfStock=CommonStock;', value: 5e7, asOf: '2026-10-30' }, { class: 'ClassOfStock=SeriesAPreferredStock;', value: 9e6, asOf: '2026-10-30' }] })]);
  assert.deepEqual([r.value, r.notCommon.length], [5e8, 1]);
});
test('a listing under a new symbol counts only if SEC names no second ticker', () => {
  const renamed = [cover({ securities: [{ class: '', symbols: ['OLD'], title: 'Common Stock' }] })];
  assert.deepEqual([one(renamed).value, one(renamed).classes[0].symbolOnCover], [5e8, 'OLD']);
  assert.equal(one(renamed, { tickers: ['ABC', 'ABCP'] }).reason, 'no-price-for-a-class');
  const preferred = [cover({ securities: [{ class: '', symbols: ['ABC'], title: '6 % Series A Preferred Stock' }] })];
  assert.equal(one(preferred).reason, 'listing-is-not-common-stock');
});
test('notes under the symbol of the stock do not hide the stock (Microsoft)', () => {
  assert.equal(one([cover({ securities: [{ class: 'ClassOfStock=NotesDue2033;', symbols: ['ABC'], title: '2.625% Notes due 2033' }, { class: 'ClassOfStock=CommonStock;', symbols: ['ABC'], title: 'Common stock' }] })]).value, 5e8);
});
test('the instance of a filing gives the same cover page as the monthly file', () => {
  const xml = fs.readFileSync(path.join(DIR, 'bfb-instance.xml'), 'utf8'), bulk = covers.get('0000014693')[0];
  const read = coversOf(coverRowsFromInstance(xml, { cik: '0000014693', accn: bulk.accn, form: '10-Q', filed: bulk.filed, period: bulk.period })).get('0000014693')[0];
  assert.deepEqual(read.counts, bulk.counts);
  const common = (c) => c.securities.filter((s) => titleKind(s.title) === 'common').map((s) => [s.class, s.symbols, s.title]).sort();
  assert.deepEqual(common(read), common(bulk));
  assert.throws(() => coverRowsFromInstance('<html>blocked</html>', { accn: 'x' }), /no XBRL instance/);
});
test('titles: the first telling word decides', () => {
  for (const [title, kind] of [['Class A Common Stock, par value $0.01', 'common'], ['Common Units Representing Limited Partner Interests', 'common'], ['Common Shares of Beneficial Interest, no par value', 'common'], ['Warrants to purchase Common Stock', 'other'], ['Preferred Stock Purchase Rights', 'preferred'],
    ['Depositary Shares, each representing a 1/1,000th interest in a share of 5% Preferred Stock', 'preferred'], ['American Depositary Shares, each representing eight ordinary shares', 'adr'], ['Preferred Shares, no par value per share, each represented by American Depositary Shares', 'adr'],
    ['Units, each consisting of one share of Class A common stock and one-half of one warrant', 'other'], ['5.500% Senior Notes Due 2036', 'other'], ['7.375% Corporate Units', 'other'], ['6.75% Tangible Equity Units', 'other'], ['Depositary Units Representing Limited Partner Interests', 'common'], ['Series ES Operating Partnership Units', 'other'], ['Common Stock, including preferred stock purchase rights', 'common'], ['', 'unknown']]) assert.equal(titleKind(title), kind, title);
});
test('printed receipt ratio is read only when it is plain', () => {
  assert.equal(adrRatio('American Depositary Shares, each representing eight Class B ordinary shares'), 8);
  assert.equal(adrRatio('American Depositary Shares, each representing 10 Ordinary Shares, par value 1p'), 10);
  assert.equal(adrRatio('American Depositary Shares, each representing one-half of one ordinary share'), 0.5);
  assert.equal(adrRatio('American Depositary Shares (evidenced by American Depositary Receipts)'), null);
});
test('a split after the count empties the size, whatever the filings say of it', () => {
  const PLAN = 'On October 29, 2026, Sandisk Corporation (the "Company") announced that its Board of Directors approved an eight-for-one forward stock split (the "Stock Split") of its common stock.';
  const FILED = 'On November 19, 2026, Sandisk Corporation (the "Company") filed a Certificate of Amendment (the "Amendment") to its Amended and Restated Certificate of Incorporation with the Secretary of State of Delaware to effect the previously announced 8-for-1 forward stock split of the Company\'s common stock. The Amendment, which became effective at 4:01 p.m. Eastern Time on November 19, 2026, is filed as Exhibit 3.1.';
  const covers = [{ accn: 'r', form: '10-Q', filed: '2026-10-30', asOf: '2026-10-26', counts: [{ class: '', value: 142289365, asOf: '2026-10-26', decimals: 0 }], legalEntityCounts: 0, securities: [{ class: '', symbols: ['SNDK'], title: 'Common Stock' }], balance: [], splits: [], splitText: [] }];
  const ask = (texts) => { const events = actionsAfter({ countDay: '2026-10-26', asOf: '2026-12-19', covers, filings: [], documents: texts.map((t, i) => ({ filed: '2026-11-19', form: '8-K', accn: 'd' + i, items: '5.03', ...splitSentences(t) })) }); return officialMarketValue({ covers, tickers: ['SNDK'], prices: new Map([['SNDK', { price: 92.32, currency: 'USD', day: '2026-12-18' }]]), events, asOf: '2026-12-19' }); };
  assert.equal(ask([]).value, 142289365 * 92.32);
  for (const texts of [[PLAN], [FILED], [PLAN, FILED], [FILED.replace('Sandisk Corporation', 'Sandisk, Inc.')], [FILED.replace('8-for-1 forward', '1-for-8 reverse')], [FILED.replace('became effective at 4:01 p.m. Eastern Time on', 'became effective as of')]]) { const r = ask(texts); assert.deepEqual([r.value, r.reason], [null, 'corporate-action-after-count:split-in-8-K'], texts[0].slice(0, 80)); }
});

console.log('sec-official-shares: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
