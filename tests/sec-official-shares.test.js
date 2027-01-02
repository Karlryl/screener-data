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
// Listings called "Class A" beside one count without a class: real cover pages of 2026 with the common stock lines of their balance sheets.
const lone = JSON.parse(fs.readFileSync(path.join(DIR, 'only-class.json'), 'utf8')), loneCovers = coversOf(lone), loneSheets = new Map(Object.entries(lone.sheets));
const alone = (cik, ticker, more = {}) => officialMarketValue({ covers: loneCovers.get(cik), tickers: [ticker], prices: price([[ticker, 100]]), sheets: loneSheets, asOf: AS_OF, ...more });
const OPEN = 'other-classes-not-excluded';
test('CrowdStrike: class B is counted as zero beside class A, so the count is the firm', () => {
  const r = alone('0001535527', 'CRWD', { sheets: new Map() });
  assert.deepEqual([r.reason, r.value], [null, 1030596521 * 100]);
  assert.deepEqual(r.onlyClass, { by: 'other-class-counted-as-zero', accn: '0001535527-26-000038', form: '10-Q', day: '2026-10-31', count: 1030513000, zero: ['B'] });
});
test('Amphenol: the 10-Q prints "Common stock", the 10-K one line that names class A', () => {
  const r = alone('0000820313', 'APH');
  assert.deepEqual([r.reason, r.value], [null, 2469261188 * 100], 'the count of the 10-K is from before the split and is compared with its own cover');
  assert.deepEqual([r.onlyClass.by, r.onlyClass.accn, r.onlyClass.count], ['only-class-on-balance-sheet', '0001104659-26-013549', 1226600000]);
  assert.equal(alone('0000820313', 'APH', { sheets: new Map() }).reason, OPEN);
  assert.equal(alone('0000820313', 'APH', { covers: loneCovers.get('0000820313').filter((c) => c.form === '10-Q') }).reason, OPEN);
});
test('Shift4: classes B and C with zero shares do not block, their older counts without a newer zero do', () => {
  const list = loneCovers.get('0001794669'), r = alone('0001794669', 'FOUR');
  assert.deepEqual([r.value, r.onlyClass.zero.slice().sort()], [74943944 * 100, ['B', 'C']]);
  const silent = list.map((c) => (c.form === '10-Q' ? { ...c, balance: c.balance.filter((b) => b.value > 0) } : c));
  assert.equal(alone('0001794669', 'FOUR', { covers: silent }).reason, OPEN);
  const noC = list.map((c) => (c.form === '10-Q' ? { ...c, balance: c.balance.filter((b) => !/CommonClassC/.test(b.class)) } : c));
  assert.equal(alone('0001794669', 'FOUR', { covers: noC }).reason, OPEN, 'a zero for class B says nothing about class C');
});
test('Hess Midstream and Plains GP: class B stands outside the balance sheet, so both stay empty', () => {
  assert.equal(alone('0001789832', 'HESM').reason, OPEN);
  assert.equal(alone('0001581990', 'PAGP').reason, OPEN);
  const fitting = loneCovers.get('0001581990').map((c) => ({ ...c, balance: [{ class: '', value: 198101249, day: '2026-09-30' }] }));
  assert.equal(alone('0001581990', 'PAGP', { covers: fitting }).reason, OPEN, '"Class A shareholders (198,101,249 shares outstanding)" is a line of the partners\' capital');
});
test('Inter & Co: the only common count stands under a neutral name and is class B', () => {
  assert.equal(alone('0001864163', 'INTR').reason, OPEN);
  const zero = loneCovers.get('0001864163').map((c) => ({ ...c, balance: [{ class: 'ClassOfStock=CommonClassA;', value: 117037105, day: '2025-12-31' }, { class: 'ClassOfStock=CommonClassC;', value: 0, day: '2025-12-31' }] }));
  assert.equal(alone('0001864163', 'INTR', { covers: zero }).reason, OPEN);
});
test('Sonic Automotive: a balance sheet that tags class A alone does not exclude class B', () => {
  const cut = loneCovers.get('0001043509').map((c) => ({ ...c, counts: c.counts.filter((n) => /ClassA/.test(n.class)).map((n) => ({ ...n, class: '' })) }));
  assert.deepEqual([...new Set(cut[0].balance.map((b) => b.class))], ['ClassOfStock=CommonClassA;'], 'the filing leaves out its 12,029,375 class B shares');
  for (const sheets of [loneSheets, new Map()]) assert.equal(alone('0001043509', 'SAH', { covers: cut, sheets }).reason, OPEN);
});
test('Crescent Energy: class B is zero, but the cover counts 28 % more than the balance sheet', () => {
  assert.equal(alone('0001866175', 'CRGY').reason, OPEN);
});
test('Accel: "Class A-1" has a sibling that stands in the notes only', () => {
  assert.equal(alone('0001698991', 'ACEL').reason, OPEN);
});
const titled = (more = {}) => cover({ securities: [{ class: '', symbols: ['ABC'], title: 'Class A common stock' }], balance: [{ class: '', value: 49e6, day: '2026-09-30' }], ...more });
const line = (label, values = [1, 1]) => ({ concept: 'us-gaap:CommonStockValue', label, values }), sheet = (...rows) => ({ sheets: new Map([['a', rows]]) });
test('the wording of the balance sheet: one line that names the listed class, and no other', () => {
  const ok = one([titled()], sheet(line('Class A common stock, 49,000,000 shares outstanding'), { concept: 'us-gaap:PreferredStockValue', label: 'Series B preferred stock', values: [0, 0] }));
  assert.deepEqual([ok.value, ok.onlyClass.by], [5e8, 'only-class-on-balance-sheet']);
  for (const [name, rows] of [['no class named', [line('Common stock')]], ['class B without a count', [line('Class A and B common stock; 49,000,000 Class A shares outstanding')]], ['two lines', [line('Class A common stock'), line('Class A common stock')]],
    ['class B in another row', [line('Class A common stock'), { concept: 'x:Other', label: 'Class B common stock', values: [0, 0] }]], ['line of a class in the data sets', [line('Class A common stock', {})]], ['another class', [line('Class B common stock')]]]) assert.equal(one([titled()], sheet(...rows)).reason, OPEN, name);
  assert.equal(one([titled({ balance: [] })], sheet(line('Class A common stock'))).reason, OPEN, 'no share count');
  assert.equal(one([titled({ balance: [{ class: '', value: 40e6, day: '2026-09-30' }] })], sheet(line('Class A common stock'))).reason, OPEN, 'the count does not fit');
});
test('a count under any member is not the count of the listed class', () => {
  const balance = [{ class: 'ClassOfStock=CommonClassA;', value: 49e6, day: '2026-09-30' }, { class: 'ClassOfStock=CommonClassB;', value: 0, day: '2026-09-30' }], under = (where) => one([titled({ balance, counts: [{ class: where, value: 5e7, asOf: '2026-10-30' }] })]);
  assert.deepEqual([under('').value, under('EquityComponents=CommonStock;').reason], [5e8, OPEN]);
});
test('a second class with shares blocks, whatever else its row carries', () => {
  const both = (value) => one([titled({ balance: [{ class: 'ClassOfStock=CommonClassA;', value: 49e6, day: '2026-09-30' }, { class: 'ClassOfStock=CommonClassB;EquityComponents=CommonStock;', value, day: '2026-09-30' }] })]);
  assert.deepEqual([both(0).value, both(3e6).reason], [5e8, 'class-missing-on-cover']);
});
test('class B never takes the listing of class A, not from the cover and not from the ticker list (invented, review round 1)', () => {
  const A = 'ClassOfStock=CommonClassA;', B = 'ClassOfStock=CommonClassB;', only = (where, security) => one([cover({ counts: [{ class: where, value: 5e7, asOf: '2026-10-30' }], securities: [{ symbols: ['ABC'], ...security }] })]);
  for (const s of [{ class: A, title: 'Class A common stock' }, { class: '', title: 'Class A common stock' }, { class: A, title: 'Common stock' }]) assert.deepEqual([only(B, s).value, only(B, s).reason], [null, 'listing-of-class-unclear'], JSON.stringify(s));
  assert.equal(only(B, { class: '', title: 'Common stock' }).value, 5e8, 'a listing that names no class contradicts nothing');
  assert.equal(only(A, { class: A, title: 'Class A common stock' }).value, 5e8);
});
test('a second axis neither hides a class nor counts one twice (invented, review round 1)', () => {
  const A = 'ClassOfStock=CommonClassA;', PLAIN = 'EquityComponents=CommonStock;', at = (where, value = 5e7) => ({ class: where, value, asOf: '2026-10-30' }), held = (where, value) => ({ class: where, value, day: '2026-09-30' });
  const run = (counts, balance = []) => { const r = one([cover({ counts, balance, securities: [{ class: A, symbols: ['ABC'], title: 'Class A common stock' }] })]); return r.value ?? r.reason; };
  assert.equal(run([at(A), at(A + PLAIN)]), 5e8, 'the same count twice is one count');
  assert.equal(run([at(A), at(A + PLAIN, 4e7)]), 'contradicting-counts');
  assert.equal(run([at(A), at(A + 'Holder=Founder;', 1e7)]), 'count-with-a-second-axis');
  assert.equal(run([at(A), at('ClassOfStock=ClassAOrdinaryShares;')]), 'class-counted-under-two-names');
  for (const extra of ['', PLAIN, 'RelatedParty=Founder;']) assert.equal(run([at(A)], [held(A, 5e7), held('ClassOfStock=CommonClassB;' + extra, 2e7)]), 'class-missing-on-cover', extra);
  assert.equal(run([at(A)], [held(A, 5e7), held('ClassOfStock=CommonClassB;LegalEntity=Target;', 2e7)]), 5e8, 'the class B of another firm');
});
test('where the sum of the classes is open, the listed one keeps count and price, and what speaks against the count goes with it', () => {
  const A = 'ClassOfStock=CommonClassA;', at = (where, value) => ({ class: where, value, asOf: '2026-10-30' }), security = [{ class: '', symbols: ['ABC'], title: 'Class A common stock' }];
  const cme = [cover({ counts: [at(A, 5e7), at('ClassOfStock=ClassBCommonStockClassB1;', 625), at('ClassOfStock=ClassBCommonStockClassB2;', 813)], securities: security })];
  const ee = [cover({ counts: [at(A + 'Ownership=Firm;', 5e7), at('ClassOfStock=CommonClassB;Ownership=Firm;', 8e7)], securities: security })];
  for (const [list, reason] of [[cme, 'class-counted-under-two-names'], [ee, 'count-with-a-second-axis']]) {
    const r = one(list);
    assert.deepEqual([r.value, r.reason, r.against], [null, reason, undefined]);
    assert.deepEqual(r.classes.filter((c) => c.symbols.length).map((c) => [c.value, c.price, c.priceDay]), [[5e7, 10, '2026-12-18']]);
    assert.equal(one(list, { events: [{ kind: 'split-in-8-K' }] }).against, 'corporate-action-after-count:split-in-8-K');
    assert.equal(one(list, { unread: [{ what: 'text', accn: 'x' }] }).against, 'later-filing-not-read');
  }
  const doubled = one([cover({ counts: [at(A, 5e7), at('ClassOfStock=ClassAOrdinaryShares;', 5e7)], securities: security })]);
  assert.deepEqual([doubled.reason, doubled.classes.filter((c) => c.symbols.length).length], ['class-counted-under-two-names', 0], 'the listed class itself stands there twice');
  const mbly = value('0001910139', ['MBLY'], [['MBLY', 4.8]], { events: [{ kind: 'split-in-8-K' }] });
  assert.deepEqual([mbly.reason, mbly.against, mbly.classes[0].price], ['class-missing-on-cover', 'corporate-action-after-count:split-in-8-K', 4.8]);
  const open = one([titled({ counts: [at('', 5e7)], balance: [{ class: '', value: 4e7, day: '2026-09-30' }] })]);
  assert.deepEqual([open.reason, open.against], [OPEN, 'count-contradicts-balance-sheet']);
});
test('receipts and preferred shares stay first, whatever the counts look like', () => {
  const at = (where, value) => ({ class: where, value, asOf: '2026-10-30' }), counts = [at('ClassOfStock=CommonClassA;Ownership=Firm;', 5e7), at('ClassOfStock=CommonClassB;', 1)];
  assert.equal(one([cover({ counts, securities: [{ class: '', symbols: ['ABC'], title: 'American Depositary Shares, each representing two Class A ordinary shares' }] })]).reason, 'receipts-ratio-not-proven');
  assert.equal(one([cover({ counts, securities: [{ class: '', symbols: ['ABC'], title: '6 % Series A Preferred Stock' }] })]).reason, 'listing-is-not-common-stock');
});
test('a second title is seen, also one without a symbol', () => {
  const list = (more) => one([cover({ securities: [{ class: '', symbols: ['ABC'], title: 'Common Stock' }, ...more] })]).classes[0].onlyTitle;
  assert.deepEqual([list([]), list([{ class: 'ClassOfStock=CommonClassB;', symbols: [], title: 'Class B Common Stock' }]), list([{ class: '', symbols: ['ABCW'], title: 'Warrants to purchase common stock' }])], [true, undefined, true]);
});
test('what could change the count and was not read empties the value (invented, review round 1)', () => {
  const r = one([cover()], { unread: [{ what: 'text', accn: 'x' }], events: [{ kind: 'split-in-8-K' }] });
  assert.deepEqual([r.value, r.reason, r.unread.length], [null, 'later-filing-not-read', 1]);
});
test('the annual report answers only for a silent quarterly report', () => {
  const zero = (day) => [{ class: 'ClassOfStock=CommonClassA;', value: 49e6, day }, { class: 'ClassOfStock=CommonClassB;', value: 0, day }];
  const year = titled({ accn: 'y', form: '10-K', filed: '2026-02-20', counts: [{ class: '', value: 49e6, asOf: '2026-02-10' }], balance: zero('2025-12-31') });
  assert.equal(one([titled({ balance: [] }), year]).value, 5e8);
  assert.equal(one([titled({ balance: [] }), { ...year, filed: '2025-02-20' }]).reason, OPEN, 'too old');
  assert.equal(one([titled({ balance: [{ class: '', value: 40e6, day: '2026-09-30' }] }), year]).reason, OPEN, 'the quarterly count does not fit');
  assert.equal(one([titled({ balance: [] }), year], sheet(line('Common stock'), line('Common stock'))).reason, OPEN, 'Amneal: the quarterly report prints two lines');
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
