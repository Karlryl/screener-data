'use strict';
// Announced and completed changes of the share count (W17, decision on question 3), firm by firm: sentences, counts and tags are copied from the filings of 2026, shortened.
const assert = require('node:assert/strict');
const { splitSentences, actionsAfter } = require('../lib/sec-share-events.js');
const { officialMarketValue } = require('../lib/sec-official-shares.js');
const { sizeEvidence, sizeProof } = require('../lib/official-size.js');
const { proveClasses } = require('../lib/sec-cover-own-shares.js');
const NOT_CARRIED_OUT = require('../configs/share-events-not-carried-out.json').entries;
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + e.message.split('\n').slice(0, 14).join('\n  ')); } };

const ASOF = '2026-12-19';
const doc = (filed, text, accn = 'd-' + filed, form = '8-K') => ({ filed, form, accn, items: '', ...splitSentences(text) });
const cover = (day, value, splits = [], filed = day) => ({ accn: 'c-' + day, form: '10-Q', filed, coRegistrants: [], legalEntityCounts: 0, balance: [], securities: [{ class: '', symbols: ['ABC'], title: 'Common Stock', exchanges: ['NASDAQ'] }], counts: [{ class: '', value, asOf: day, decimals: 0 }], splits });
const events = (firm, more = {}) => actionsAfter({ countDay: firm.covers.at(-1).counts[0].asOf, asOf: ASOF, documents: [], filings: [], ...firm, ...more });
const kinds = (firm, more) => events(firm, more).map((e) => e.kind), low = (firm, more) => { const e = events(firm, more); return e.length > 0 && e.every((x) => x.oldCountIsLow); };
/** The same firm at a later count with an unchanged number of shares: a newer report alone ends nothing. */
const later = (firm, days) => { const last = firm.covers.at(-1).counts[0], day = new Date(Date.parse(last.asOf) + days * 864e5).toISOString().slice(0, 10); return { ...firm, asOf: '2027-06-30', covers: [...firm.covers, cover(day, last.value)] }; };

const FIRMS = {
  META: { covers: [cover('2026-10-16', 2214472367)], notCarriedOut: NOT_CARRIED_OUT.filter((e) => e.name === 'META'), documents: [doc('2026-10-21', 'If the Additional Dividend Date has in fact occurred, the Company shall pay an Additional Dividend of one (1) share of Class C Common Stock for each share. After the payment date of the stock dividend, we expect the market price for our Class A common stock to reflect the effect of a two-for-one stock split.', '0001628280-26-066700'),
    // The certificate of the new preferred stock and the filing of the proof speak of the same dividend.
    doc('2026-10-29', 'Notwithstanding the foregoing, following the occurrence of the Class C Trigger Event, all references to "Class A Common Stock" in this definition shall be deemed to be references to "Class C Common Stock." "Declared Class C Dividend" means the dividend of one share of Class C Common Stock for each outstanding share of Class A Common Stock and Class B Common Stock declared by the Board of Directors on October 19, 2026, contingent on the filing and effectiveness of the Restated Charter.', '0001193125-26-438017'),
    doc('2026-11-23', 'Zuckerberg, that the dividend of Class C common stock previously declared by the Company\'s Board of Directors (the "Stock Dividend") be paid by no later than the fifth business day following the effectiveness of the Company\'s amended and restated certificate of incorporation. Such waiver will expire on the earlier of (i) the Company\'s failure to pay the Stock Dividend within a reasonable period following resolution of the Shareholder Litigation that does not prohibit or enjoin the payment of the Stock Dividend; (ii) a final, non-appealable resolution of the Shareholder Litigation that prohibits or enjoins the payment of the Stock Dividend; and (iii) June 30, 2027, if the Stock Dividend has not been paid on or prior to such date.', '0001628280-26-075541')] },
  SNDK: { covers: [cover('2026-08-07', 146419001), cover('2026-10-26', 142289365, [{ where: 'SubsequentEventType=SubsequentEvent;', value: 8, day: '2026-10-29' }, { where: 'Scenario=ScenarioForecast;', value: 7, day: '2026-11-19' }])], documents: [
    doc('2026-10-29', 'On October 29, 2026, Sandisk Corporation (the "Company") announced that its Board of Directors approved an eight-for-one forward stock split (the "Stock Split") of its common stock, par value $0.01 per share ("Common Stock"). In connection with the Stock Split, each of the Company\'s stockholders of record as of the close of business on November 9, 2026 will receive seven additional shares for each share held, which will be issued after market close on Thursday, November 19, 2026.'),
    doc('2026-11-19', 'On November 19, 2026, Sandisk Corporation (the "Company") filed a Certificate of Amendment (the "Amendment") to its Amended and Restated Certificate of Incorporation with the Secretary of State of Delaware to effect the previously announced 8-for-1 forward stock split of the Company\'s common stock and to proportionately increase the number of shares of the Company\'s authorized common stock from 450,000,000 to 3,600,000,000.')] },
  SITM: { covers: [cover('2026-08-01', 30071036), cover('2026-11-01', 30209731, [{ where: 'SubsequentEventType=SubsequentEvent;', value: 3, day: '2026-11-04' }])], documents: [
    doc('2026-11-04', 'SiTime also announced a three-for-one forward stock split of SiTime\'s issued common stock to make stock ownership more accessible to employees and investors.'),
    doc('2026-12-04', 'On November 4, 2026, SiTime Corporation (the "Company") announced a three-for-one forward stock split (the "Stock Split") of the Company\'s issued common stock to be effected through the filing of an amendment to the Company\'s Amended and Restated Certificate of Incorporation.')] },
  SENEA: { covers: [cover('2026-07-24', 5221238), cover('2026-10-23', 5203777)], documents: [doc('2026-11-04', 'Proposal 1 : To approve a five-for-one forward stock split, with a proportional increase in the number of authorized shares of our Capital Stock. The Company\'s shareholders approved of the proposed five-for-one stock split.')] },
  SEZL: { covers: [cover('2026-08-04', 33675014), cover('2026-11-02', 33783402)], documents: [doc('2026-11-10', 'Mar 2025 Jun 2026 Oct 2026 Launch of WebBank Partnership & On - Demand Announced 6 - for - 1 Stock Split Launch of SezzleCash 5 Launch of Canada Anywhere Subscription Jul 2019')] },
  APH: { covers: [cover('2026-07-28', 1232983457), cover('2026-10-27', 2469261188, [{ where: '', value: 2, day: '2026-09-02' }])], documents: [
    doc('2026-08-06', 'On August 6, 2026, Amphenol Corporation (the "Company") announced the approval of a two-for-one stock split of the Company\'s Class A Common Stock in the form of a stock dividend to be distributed on September 2, 2026, to holders of record of the Company\'s Class A Common stock at the close of business on August 17, 2026.'),
    doc('2026-09-04', 'The two-for-one stock split referenced above has now been effected. In light of the stock split, the dividend to be paid on October 14, 2026 to shareholders of record as of September 22, 2026 will now be $0.125 per share.'),
    doc('2026-10-28', 'On October 27, 2026, the Company announced the approval of an increase to the Company\'s quarterly dividend on its Common Stock from $0.125 per share to $0.15 per share, which is effective with dividends declared in the fourth quarter of 2026 and reflects the impact of the recent stock split in September 2026.')] },
  KLAC: { covers: [cover('2026-04-27', 130627521), cover('2026-08-03', 1306546783), cover('2026-10-26', 1302962435, [{ where: '', value: 10, day: '2026-06-11' }])], documents: [doc('2026-10-28', 'All per share amounts referenced herein have been retroactively adjusted to reflect the ten-for-one stock split effective June 11, 2026.')] },
  VOYG: { covers: [cover('2026-07-31', 55270494), cover('2026-10-30', 56339819, [{ where: '', value: 1.5, day: '2025-06-02' }])], documents: [doc('2026-08-14', 'Common Stock Split On June 2, 2025, the Company effected a 1.5-for-1 forward split of its common stock and a proportionate increase in the number of authorized shares.')] },
  AMCR: { covers: [cover('2026-08-12', 462345690), cover('2026-11-03', 462345690)], documents: [doc('2026-11-04', 'All prior periods have been retroactively adjusted to reflect the 1 for 5 reverse stock split effected on January 14, 2026. Reverse Stock Split On January 14, 2026, the Company filed an amendment to its memorandum of association to effect a 1-for-5 reverse stock split (the "Reverse Split") of the Company\'s ordinary shares. The Reverse Split became effective on January 14, 2026 and reduced the number of authorized ordinary shares to 1,800,000,000 and increased the par value of the ordinary shares to $0.05 per share.')] },
  FRVO: { covers: [cover('2026-11-05', 286859562, [{ where: 'SubsequentEventType=SubsequentEvent;', value: 0.7194, day: '2026-05-14' }])], documents: [doc('2026-11-09', '(1) Shares for periods presented have been retroactively adjusted to reflect the 0.7194 -for-1 reverse stock split effected on May 14, 2026 in connection with the Company\'s IPO.')] },
  SCCO: { covers: [cover('2026-07-30', 834331706), cover('2026-10-29', 844343266)], documents: [doc('2026-10-21', 'In this press release, SCC reported that on October 15, 2026, the Board of Directors authorized a quarterly cash dividend of $1.30 per share of common stock and a stock dividend of 0.0106 shares of common stock per share of common stock payable on November 19, 2026, to shareholders of record at the close of business on November 3, 2026.')] },
  COCO: { covers: [cover('2026-10-20', 57063861)], documents: [doc('2026-07-22', '"Registrable Securities" means the Closing Common Stock and any Common Stock issued or issuable with respect to the foregoing as a result of any stock split or subdivision, stock dividend, recapitalization, exchange or similar event.')] },
  TOP: { covers: [cover('2026-07-06', 33553455), cover('2026-10-28', 121706506)], documents: [
    doc('2026-07-31', 'TOP Financial Group Limited today announced that its board of directors has approved a share consolidation of the Company\'s issued and unissued Class A ordinary shares and Class B ordinary shares at a ratio of 1-for-5 (the "Share Consolidation"), effective August 3, 2026. The Share Consolidation will reduce the number of issued and outstanding Class A ordinary shares from approximately 608,527,305 to approximately 121,705,461 and the number of issued and outstanding Class B ordinary shares from 10,000,000 to approximately 2,000,000.', 'top'),
    doc('2026-07-31', 'On July 20, 2026, the board of directors approved a share consolidation of the Company\'s issued and unissued Class A ordinary shares and Class B ordinary shares at a ratio of 1-for-5 (the "Share Consolidation"). The Share Consolidation will become effective on August 3, 2026.', 'top')] },
  BB: { covers: [cover('2026-12-15', 584022080)], documents: [] },
  KRSA: { covers: [cover('2026-08-04', 4681351), cover('2026-11-02', 45541358)], documents: [
    doc('2026-08-27', 'Following this approval, the Cyclerion Board approved the reverse stock split of Cyclerion\'s issued and outstanding common stock at a final ratio, agreed to by Korsana, of 1-for-7 shares of Cyclerion common stock (the "Reverse Stock Split").'),
    doc('2026-09-11', 'Immediately prior to the consummation of the Merger, Cyclerion effected a 1-for-7 reverse stock split of Cyclerion common stock, which became legally effective on September 8, 2026 (the " Reverse Stock Split "). "Effective as of September 8, 2026, at 9:00 a.m., Eastern time (the "Second Split Effective Time"), every 7 shares of Common Stock of the Corporation issued and outstanding immediately before the Second Split Effective Time shall automatically be reclassified, combined, converted and changed into 1 fully paid and nonassessable share of Common Stock (the "Second Reverse Stock Split").')] },
  MFIC: { covers: [cover('2026-08-05', 82372628), cover('2026-11-04', 82372628, [{ where: '', value: 0.33, day: '2018-10-30' }])], documents: [doc('2026-11-05', '* Share figures have been adjusted for the 1-for-3 reverse stock split which was completed after market close on November 30, 2018.')] },
  NFLX: { covers: [cover('2026-06-30', 4163939676), cover('2026-09-30', 4106325903, [{ where: '', value: 10, day: '2025-11-14' }])], documents: [doc('2026-10-20', '* Share and per share amounts have been retroactively adjusted to reflect the ten-for-one forward stock split which was effected on November 14, 2025. 9 Netflix, Inc.')] },
  NOW: { covers: [cover('2026-06-30', 1034000000), cover('2026-09-30', 1038000000, [{ where: '', value: 5, day: '2025-12-05' }])], documents: [doc('2026-10-28', '(2) Prior period results have been retroactively adjusted to reflect the effects of the five-for-one stock split, which was effective December 17, 2025.')] },
};

// Carried out before the day of the count, or no event at all: the count is taken as it is.
for (const name of ['APH', 'KLAC', 'VOYG', 'AMCR', 'FRVO', 'COCO', 'TOP', 'BB', 'KRSA', 'MFIC', 'NFLX', 'NOW']) test(name + ': nothing is open', () => assert.deepEqual(events(FIRMS[name]), []));
// Open, and the old count can only be too low.
for (const name of ['META', 'SNDK', 'SITM', 'SENEA', 'SEZL', 'SCCO']) test(name + ': open, with the old count as a lower bound, and still open at a newer count of the same height', () => {
  assert.ok(kinds(FIRMS[name]).length > 0);
  assert.equal(low(FIRMS[name]), true);
  for (const days of [30, 150]) assert.ok(kinds(later(FIRMS[name], days)).length > 0, days + ' days later');
});

/** From the filings to the size: the value of the firm, the lower bound and whether the floor is proven. */
const size = (firm, price, { more = {}, day = '2026-12-18', issueSigns = [] } = {}) => {
  const found = events(firm, more), last = firm.covers.at(-1).counts[0];
  const record = officialMarketValue({ covers: firm.covers, tickers: ['ABC'], prices: new Map([['ABC', { price, currency: 'USD', day }]]), events: found, asOf: ASOF });
  const read = proveClasses(record, [{ class: '', value: last.value, passage: 'As of the date below, the registrant had ' + last.value.toLocaleString('en-US') + ' shares of common stock outstanding.' }]);
  const evidence = sizeEvidence({ ...read, issueSigns }, { asOf: ASOF });
  return { value: evidence.marketCap.value, low: evidence.marketCapLowerBound ? Math.round(evidence.marketCapLowerBound.value / 1e6) : null, why: evidence.lowerBoundReason || null, proof: sizeProof(evidence, { floorUsd: 800e6 }).status };
};
test('an open split into more shares: no value, but the floor is proven by the old count', () => {
  assert.deepEqual(size(FIRMS.SNDK, 92.32), { value: null, low: 13136, why: null, proof: 'proven-at-least-floor' });
  assert.deepEqual(size(FIRMS.SITM, 175.15), { value: null, low: 5291, why: null, proof: 'proven-at-least-floor' });
  assert.deepEqual(size(FIRMS.SCCO, 142.08), { value: null, low: 119964, why: null, proof: 'proven-at-least-floor' });
  assert.equal(size(FIRMS.SENEA, 30).proof, 'not-proven', 'under the floor the bound proves nothing');
});
test('a split carried out before the count is not multiplied again', () => {
  assert.equal(size(FIRMS.KLAC, 100).value, 1302962435 * 100);
  assert.equal(size(FIRMS.APH, 100).value, 2469261188 * 100);
});
test('the bound needs a price from after the count and no offer of the firm for its own shares', () => {
  assert.deepEqual([size(FIRMS.SNDK, 92.32, { day: '2026-12-18', issueSigns: ['own-tender-offer'] }).low, size(FIRMS.SNDK, 92.32, { issueSigns: ['own-tender-offer'] }).why], [null, 'count-can-have-fallen']);
  const sameDay = { ...FIRMS.SEZL, covers: [cover('2026-12-15', 33783402)], documents: [doc('2026-12-16', 'The Board of Directors approved a six-for-one stock split of the common stock.')] };
  assert.deepEqual([size(sameDay, 160, { day: '2026-12-15' }).why, size(sameDay, 160, { day: '2026-12-16' }).low], ['price-basis-open', 5405]);
});

const plain = (text, filed = '2026-11-10') => ({ covers: [cover('2026-08-03', 50e6), cover('2026-11-02', 50e6)], documents: [doc(filed, text)] });
test('no ratio, a reverse split, another unit or another class: held, and no lower bound (invented)', () => {
  for (const text of ['The Board of Directors declared a stock dividend on the common stock.', 'The Board of Directors approved a 1-for-10 reverse stock split of the common stock.', 'The Board of Directors approved a 1-for-10 stock split of the common stock.', 'The Board of Directors approved a share consolidation of the common stock at a ratio of 10-for-1.',
    'The Company announced a change of its ADS ratio and a two-for-one stock split.', 'The Board declared a dividend of one share of new Class C common stock for each share outstanding.', 'The Board of Directors approved a two-for-one stock split; the stockholders approved a 1-for-5 reverse stock split.']) {
    assert.ok(kinds(plain(text)).length > 0, text);
    assert.equal(low(plain(text)), false, text);
    assert.equal(size(plain(text), 100).low, null, text);
  }
});
test('a tag of the report that no text explains: no lower bound (SiTime with another tag, invented)', () => {
  const [before, last] = FIRMS.SITM.covers;
  assert.equal(low({ ...FIRMS.SITM, covers: [before, { ...last, splits: [{ where: '', value: 5, day: '2026-11-04' }] }] }), false);
});
test('a class that is missing on the cover beside an open reverse split: the reason of the cover does not open the bound', () => {
  const hidden = (text) => { const firm = plain(text), last = firm.covers.at(-1); return { ...firm, covers: [firm.covers[0], { ...last, balance: [{ class: 'ClassOfStock=CommonStock;', value: 50e6, day: '2026-09-30' }, { class: 'ClassOfStock=CommonStockVoting;', value: 9e6, day: '2026-09-30' }] }] }; };
  assert.equal(size(hidden('The Board of Directors approved a 1-for-10 reverse stock split of the common stock.'), 100).low, null);
  assert.deepEqual([size(hidden('The Board of Directors approved a two-for-one stock split of the common stock.'), 100).value, size(hidden('The Board of Directors approved a two-for-one stock split of the common stock.'), 100).low], [null, 5000]);
});
test('a split of the preferred stock leaves the common count alone (Willis Lease); one of both does not', () => {
  assert.deepEqual(events(plain('The Series B Certificate of Designations First Amendment effected the three-for-one forward stock split of the Series B Preferred Stock by increasing the total number of authorized and issued shares of the Series B Preferred Stock from 1,750,000 to 5,250,000.')), []);
  assert.ok(kinds(plain('The Board approved a three-for-one split of the common stock and a three-for-one split of the Series B Preferred Stock.')).length > 0);
});
test('a merger paid in shares beside a split: no lower bound from the split alone', () => {
  const both = { ...FIRMS.SITM, filings: [{ filed: '2026-12-10', form: '8-K', items: '2.01,3.02', accn: 'm' }] };
  assert.ok(kinds(both).includes('merger-completed-with-shares'));
  assert.equal(low(both), false);
});
test('an event on the day of the count needs the order: held without a bound (invented)', () => {
  const day = plain('On November 2, 2026 the Company effected a two-for-one stock split of its common stock.');
  assert.ok(kinds(day).length > 0);
  assert.equal(low(day), false);
  assert.deepEqual(events(plain('On November 1, 2026 the Company effected a two-for-one stock split of its common stock.').documents[0] && { covers: [cover('2026-08-03', 25e6), cover('2026-11-02', 50e6)], documents: [doc('2026-11-10', 'On November 1, 2026 the Company effected a two-for-one stock split of its common stock.')] }), [], 'the day before');
});
test('told as carried out, but the count has not moved: one of the two is wrong, so it stays held (invented)', () => {
  assert.ok(kinds(plain('On October 1, 2026 the Company effected a two-for-one stock split of its common stock.')).length > 0);
  assert.ok(kinds(plain('The Board of Directors approved a two-for-one stock split of the common stock. On October 1, 2026 the Company effected the stock split.')).length > 0, 'the ratio in one sentence, the day in the next');
});
test('only a filing that calls the split off, or one that tells of it as done, ends the hold', () => {
  const firm = (...documents) => ({ covers: [cover('2026-08-03', 50e6), cover('2026-11-02', 50e6)], documents: [doc('2026-10-05', 'The Board of Directors approved the Proposed Reverse Split of the common stock at a ratio of 1-for-20.'), ...documents] });
  assert.ok(kinds(firm()).length > 0);
  // Real words of 0001654954-26-009305.
  assert.deepEqual(events(firm(doc('2026-10-28', 'Lucky as sole director, rescinded any approval of the Proposed Reverse Split, whether given by written consent or at a meeting, and directed that it not be effected.'))), []);
  for (const text of ['The Board may, in its discretion, abandon the reverse stock split at any time.', 'Until the reverse stock split has been abandoned or effected, its ratio remains open.', 'On November 9, 2026 the Company filed its quarterly report.'])
    assert.ok(kinds(firm(doc('2026-11-10', text))).length > 0, text);
  // Called off once, decided again: the later decision counts.
  assert.ok(kinds(firm(doc('2026-10-28', 'The Board rescinded the Proposed Reverse Split.'), doc('2026-11-12', 'The Board of Directors approved a reverse stock split of the common stock at a ratio of 1-for-20.'))).length > 0);
});
test('the number printed for the time after the change has to be that of the count (TOP Financial)', () => {
  assert.ok(kinds({ ...FIRMS.TOP, covers: [FIRMS.TOP.covers[0], cover('2026-10-28', 125000000)] }).length > 0);
});
test('Strategy: a table of cash dividends on the preferred stock STRC is no dividend in shares', () => {
  const told = 'STRC Stock Dividend: Since the start of FY 2026, the Company has declared and paid, or will pay, the following dividends on its STRC Stock: Record Date Annualized STRC Rate Dividend (USD/Share) Payment Date Monthly STRC Dividends January 15, 2026 11.00% $0.92 January 31, 2026 February 15, 2026 11.25% $0.94 February 28, 2026 October 31, 2026 12.00% $0.50 November 15, 2026.';
  const firm = (text) => ({ covers: [cover('2026-10-25', 402714357)], documents: [doc('2026-10-29', text)] });
  assert.deepEqual(kinds(firm(told)), []);
  // Without the money per share, or on another heading, the words mean what they say; a dividend in shares beside the table stays open.
  for (const text of [told.replace(' (USD/Share)', ''), told.replace('dividends on its STRC Stock', 'dividends'), told.replace('$0.50 November 15, 2026.', '$0.50 November 15, 2026 and a stock dividend of 0.05 shares of common stock per share of common stock payable on November 30, 2026.')]) assert.ok(kinds(firm(text)).length > 0, text.slice(-90));
});
test('Meta: open as long as the entry stands, a lower bound only as long as the proof speaks', () => {
  const firm = FIRMS.META, quiet = { ...firm, documents: [] };
  assert.ok(kinds(quiet).length > 0, 'open also when the text is no longer read');
  assert.deepEqual([low(firm), low(quiet)], [true, true]);
  assert.equal(low(firm, { asOf: '2026-11-20' }), false, 'before the proof was filed');
  for (const asOf of ['2027-04-18', '2027-04-19']) assert.equal(low(firm, { asOf }), asOf < '2027-04-19', asOf);
  assert.ok(kinds(firm, { asOf: '2027-04-19' }).length > 0);
  // Only the filings that were read as telling of this dividend are part of it.
  const [first, ...told] = firm.documents; for (const d of told) assert.equal(low({ ...firm, documents: [first, { ...d, accn: 'another' }] }), false);
  // Another split of the firm is judged by itself.
  assert.equal(low({ ...firm, documents: [...firm.documents, doc('2026-12-01', 'The Board of Directors approved a 1-for-10 reverse stock split of the common stock.')] }), false);
  // The same words without the entry: a dividend in another class proves no bound.
  assert.equal(low({ ...firm, notCarriedOut: [] }), false);
});
test('every entry of the hand table names its event, its proof and the last day for which that speaks', () => {
  for (const e of NOT_CARRIED_OUT) {
    for (const id of [e.accn, e.proof.accn, ...(e.toldIn || [])]) assert.match(id, /^\d{10}-\d{2}-\d{6}$/);
    for (const day of [e.filed, e.proof.filed, e.until]) assert.match(day, /^20\d\d-\d\d-\d\d$/);
    assert.match(e.cik, /^\d{10}$/); assert.ok(e.proof.filed > e.filed && e.until > e.proof.filed && e.what && e.proof.quote.length > 40);
    assert.ok(e.proof.url.startsWith('https://www.sec.gov/Archives/edgar/data/' + Number(e.cik) + '/' + e.proof.accn.replace(/-/g, '') + '/'));
  }
  assert.equal(new Set(NOT_CARRIED_OUT.map((e) => e.cik + e.accn)).size, NOT_CARRIED_OUT.length);
});

console.log('share-events-firms: ' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
