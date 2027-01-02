'use strict';
// Rule of lib/share-class-rights.js on cover counts of real filings (Mastercard, DraftKings, Restaurant Brands) and made-up edges; the report test writes to a temporary folder only.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { valueByRights, sumByRights, labelByRights } = require('../lib/share-class-rights.js');
const { shareCountGap } = require('../lib/share-count-check.js');
const { sizeEvidence } = require('../lib/official-size.js');
const { proveClasses } = require('../lib/sec-cover-own-shares.js');
const { officialMarketValue } = require('../lib/sec-official-shares.js');

const AS_OF = '2026-12-19', ANNUAL = '0000000001-26-000001', Q3 = '0000000001-26-000009';
const A = 'ClassOfStock=CommonClassA;', B = 'ClassOfStock=CommonClassB;', C = 'ClassOfStock=CommonClassC;';
const row = (name, value, symbol, price = 10) => ({ class: name, value, asOf: '2026-10-20', symbols: symbol ? [symbol] : [], ...(symbol && { classProof: 'invented' }), price: symbol ? price : null, currency: symbol ? 'USD' : null, priceDay: symbol ? '2026-12-18' : null, decimals: 0 });
const record = (classes, extra = {}) => ({ cik: '1', accn: Q3, form: '10-Q', filed: '2026-10-29', asOf: '2026-10-20', value: null, reason: 'class-not-listed', classes, ...extra });
const proof = (classes) => ({ accn: ANNUAL, form: '10-K', period: '2025-12-31', classes });
const same = { result: 'count-fixed', into: A, per: 1, claim: 'same' }, unit = { ...same, claim: 'unit' };
const value = (r, p, day = AS_OF) => sumByRights(r, p, day);

test('Mastercard: class B at one to one', () => {
  const r = record([row(A, 1000, 'MA'), row(B, 8)]), out = value(r, proof({ [B]: same }));
  assert.equal(out.value, 10080); assert.equal(out.reason, null); assert.equal(r.value, null);
  const plain = sizeEvidence(out, { asOf: AS_OF }), size = labelByRights(plain, out);
  assert.equal(labelByRights(plain, r), plain, 'a record without rights keeps its label');
  assert.equal(size.marketCap.value, 10080); assert.equal(size.marketCap.priceDay, '2026-12-18'); assert.equal(size.marketCapLowerBound, null);
  assert.match(size.marketCap.source, /right of exchange/);
});
test('a sum that is no amount gives no value', () => {
  // No share counted, and a rate that is no number of shares: both would be printed as the size of the firm.
  assert.equal(value(record([row(A, 0, 'X'), row(B, 0)]), proof({ [B]: same })).rightsReason, 'no-finite-value');
  assert.equal(value(record([row(A, 1000, 'X'), row(B, 8)]), proof({ [B]: { ...same, per: Infinity } })).rightsReason, 'no-finite-value');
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
test('a proof read in a 10-Q ends with the first annual report and does not come back with the 10-Q after it', () => {
  const p = { accn: Q3, form: '10-Q', period: '2026-09-30', classes: { [B]: same } }, classes = [row(A, 1000, 'X'), row(B, 100)], at = (asOf, day, extra) => value(record(classes.map((c) => ({ ...c, priceDay: c.priceDay && day })), { asOf, ...extra }), p, day);
  assert.equal(at('2026-10-20', '2026-12-19').value, 11000);
  assert.equal(at('2027-02-20', '2027-03-10', { form: '10-K', accn: '0000000001-27-000001' }).rightsReason, 'class-rights-of-an-older-report');
  for (const count of ['2027-04-01', '2027-05-05', '2027-08-05']) assert.equal(at(count, '2027-08-10', { accn: '0000000001-27-000002' }).rightsReason, 'class-rights-of-an-older-report');
});
test('shares issued after the count, an old price and an old count give no value', () => {
  const p = proof({ [B]: same }), classes = [row(A, 1000, 'X'), row(B, 100)];
  assert.equal(value(record(classes, { newShares: { result: 'new-shares' } }), p).rightsReason, 'new-shares-after-count');
  assert.equal(value(record(classes, { newShares: { result: 'no-new-shares' } }), p).value, 11000);
  for (const result of ['not-checked', 'fetch-failed']) assert.equal(value(record(classes, { newShares: { result } }), p).rightsReason, 'new-shares-not-checked');
  assert.equal(value(record([{ ...classes[0], priceDay: '2026-12-01' }, classes[1]]), p).rightsReason, 'price-too-old');
  assert.equal(value(record([{ ...classes[0], currency: 'EUR' }, classes[1]]), p).rightsReason, 'no-usd-price-of-the-listed-class');
  assert.equal(value(record(classes, { asOf: '2026-05-01' }), p).rightsReason, 'count-too-old');
});
test('a class named twice and a cover without a listed class give no value', () => {
  assert.equal(value(record([row(A, 1000, 'X'), row(B, 100), row(B, 100)]), proof({ [B]: same })).rightsReason, 'one-class-twice');
  assert.equal(value(record([row(A, 1000), row(B, 100)]), proof({ [B]: same })).rightsReason, 'no-listed-class');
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
  // The bound needs the printed cover: "common shares of the Registrant" beside this number, no class.
  const passage = 'As of October 23, 2026, there were 348,350,731 common shares of the Registrant outstanding. In addition, as of October 23, 2026, there were 102,926,279 Class B exchangeable limited partnership units of Restaurant Brands International Limited Partnership which are exchangeable, on a one for one basis, into common shares of the Registrant.';
  const read = proveClasses(out, [{ class: A, value: 348350731, passage }]);
  assert.ok(Math.abs(sizeEvidence(read, { asOf: AS_OF }).marketCapLowerBound.value - 348350730.5 * 78.68) < 1);
  assert.equal(sizeEvidence(proveClasses(out), { asOf: AS_OF }).lowerBoundReason, 'class-assignment-not-proven');
});
test('Kiniksa: the total of the classes on the cover is no class of its own', () => {
  const T = 'ClassOfStock=CommonStock;', p = proof({ [B]: same, [T]: { result: 'sum-of-classes' } });
  assert.equal(value(record([row(A, 1000, 'X'), row(B, 8), row(T, 1008)]), p).value, 10080);
  const off = value(record([row(A, 1000, 'X'), row(B, 8), row(T, 1009)]), p);
  assert.equal(off.value, null); assert.equal(off.rightsReason, 'total-is-not-the-sum-of-the-classes');
});
test('Legence: more than 5 % apart from the other source without a cause gives no value', () => {
  const r = record([row(A, 1000, 'X'), row(B, 100)]), p = proof({ [B]: same }), at = (other, apart) => valueByRights(r, apart === undefined ? p : { ...p, apart: { deviation: apart } }, AS_OF, other);
  for (const other of [11000, 11500, 10500]) assert.equal(at(other).value, 11000);
  for (const other of [15700, 10000]) {
    const out = at(other);
    assert.deepEqual([out.value, out.reason, out.rightsReason, out.byRight], [null, 'class-not-listed', 'apart-from-the-other-source-without-a-cause', undefined]);
    assert.equal(sizeEvidence(out, { asOf: AS_OF }).marketCapLowerBound.value, sizeEvidence(r, { asOf: AS_OF }).marketCapLowerBound.value);
  }
  // A cause holds for the deviation it was found for; it does no harm when the other source has corrected itself.
  assert.equal(at(10000, 0.1).value, 11000); assert.equal(at(11000, 0.1).value, 11000);
  assert.equal(at(8000, 0.1).rightsReason, 'apart-from-the-other-source-without-a-cause'); assert.equal(at(12500, 0.1).value, null);
  for (const other of [undefined, null, 0, NaN]) assert.equal(at(other).rightsReason, 'no-other-value-to-compare');
  assert.equal(valueByRights(r, undefined, AS_OF, 11000).rightsReason, 'class-rights-not-read');
  // Several listings: each value of the other source has to fit, and one that is missing decides nothing.
  assert.equal(at([11000, 11300, null]).value, 11000); assert.equal(at([11000, 10000]).rightsReason, 'apart-from-the-other-source-without-a-cause');
  assert.equal(at([null, undefined]).rightsReason, 'no-other-value-to-compare');
});
test('the report: one answer per firm, a reason beside every empty value, and no run without the checks it builds on', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'class-rights-report-'));
  try {
    const [shares, fsn, facts, none] = ['shares', 'fsn', 'facts', 'none'].map((name) => { fs.mkdirSync(path.join(dir, name)); return path.join(dir, name); });
    const two = (ticker, cik, today, classes = [row(A, 1000, ticker), row(B, 100)]) => ({ ...record(classes, { cik }), ticker, name: ticker, board: 'b', today });
    const plain = (ticker, cik) => ({ ...record([row('', 1000, ticker)], { cik }), value: 10000, reason: null, ticker, name: ticker, board: 'b', today: 10000 });
    const series = [row(A, 1000, 'SERA'), row(B, 100)];
    const rows = [two('FITS', '1', 11000), two('APART', '2', 15700), two('ALONE', '3', null), two('UNCHECKED', '4', 11000), two('SERB', '5', 99000, series), two('SERA', '5', 11000, series),
      two('ODD', '6', 11000), plain('GAP', '7'), plain('NOFACTS', '8'), plain('KEEPS', '9')];
    const firms = [...new Map(rows.map((r) => [r.cik, r])).values()], write = (name, text) => { fs.writeFileSync(path.join(dir, name), text); return path.join(dir, name); };
    write('shares/listings.json', JSON.stringify(rows)); write('shares/report.json', JSON.stringify({ asOf: AS_OF, board: { listings: rows.length } }));
    write('shares/shares.ndjson.gz', zlib.gzipSync(firms.map((r) => JSON.stringify(r)).join('\n'))); write('fsn/2026-11.json.gz', zlib.gzipSync(JSON.stringify({ sub: [], num: [], txt: [], dim: [] })));
    const average = (cik, val) => write(`facts/${cik}.json.gz`, zlib.gzipSync(JSON.stringify({ facts: { 'us-gaap': { WeightedAverageNumberOfDilutedSharesOutstanding: { units: { shares: [{ start: '2026-07-01', end: '2026-09-30', val, filed: '2026-10-29', form: '10-Q', accn: Q3 }] } } } } })));
    for (const cik of ['1', '2', '3', '4', '5']) average(cik, 1100); average('6', 500); average('7', 500); average('9', 1000);
    const rights = write('rights.json', JSON.stringify({ firms: Object.fromEntries(['1', '2', '3', '4', '5', '6'].map((cik) => [cik, proof({ [B]: same })])) }));
    const cover = write('cover.ndjson', firms.map((r) => JSON.stringify({ cik: r.cik, accn: r.accn, url: 'u', classes: r.classes.map((c) => ({ class: c.class, value: c.value, passage: `There were ${c.value.toLocaleString('en-US')} shares outstanding.` })) })).join('\n'));
    const issued = write('issued.json', JSON.stringify(Object.fromEntries(firms.filter((r) => r.cik !== '4').map((r) => [r.cik, { result: 'no-new-shares', issues: [] }]))));
    const run = (out, ...more) => { const r = spawnSync(process.execPath, [path.join(__dirname, '../scripts/official-size-report.js'), '--shares', shares, '--fsn', fsn, '--as-of', AS_OF, '--floor', '1', '--out', path.join(dir, out), ...more], { encoding: 'utf8' }); const read = (name) => JSON.parse(fs.readFileSync(path.join(dir, out, name), 'utf8')); return { status: r.status, stderr: r.stderr, read }; };
    const all = ['--cover', cover, '--new-shares', issued, '--class-rights', rights], full = run('full', ...all, '--facts', facts);
    assert.equal(full.status, 0, full.stderr);
    const caps = Object.fromEntries(full.read('listings.json').map((l) => [l.ticker, l.evidence.marketCap])), report = full.read('report.json');
    assert.deepEqual(Object.entries(caps).map(([t, m]) => [t, m.value]), [['FITS', 11000], ['APART', null], ['ALONE', null], ['UNCHECKED', null], ['SERB', 11000], ['SERA', 11000], ['ODD', null], ['GAP', null], ['NOFACTS', 10000], ['KEEPS', 10000]]);
    const whys = { APART: 'apart-from-the-other-source-without-a-cause', ALONE: 'no-other-value-to-compare', UNCHECKED: 'new-shares-not-checked', ODD: 'count-gap-unexplained' };
    for (const [t, why] of Object.entries(whys)) assert.deepEqual([caps[t].reason, caps[t].rightsReason], ['class-not-listed', why], t);
    assert.equal(caps.GAP.reason, 'count-gap-unexplained'); assert.equal(caps.FITS.rightsReason, undefined);
    assert.deepEqual(report.classRights.withoutValue, Object.entries(whys).map(([ticker, reason]) => ({ ticker, reason })));
    assert.deepEqual([report.shareCountCheck.held.map((r) => r.ticker), report.shareCountCheck.notCompared], [['GAP'], [{ ticker: 'NOFACTS', state: 'no-facts-file' }]]);
    // Without the switches: the values of before and no word on rights.
    const off = run('off'); assert.equal(off.status, 0, off.stderr);
    assert.deepEqual(off.read('listings.json').filter((l) => l.evidence.marketCap.value !== null).map((l) => l.ticker), ['GAP', 'NOFACTS', 'KEEPS']);
    assert.doesNotMatch(JSON.stringify(off.read('listings.json')), /rightsReason|byRight/);
    for (const args of [['--class-rights', rights], ['--class-rights', rights, '--cover', cover], ['--class-rights', rights, '--new-shares', issued]]) assert.equal(run('stop', ...args).status, 2);
    for (const args of [['--facts', none], ['--facts', path.join(dir, 'missing')], [...all.slice(0, 5), write('empty.json', '{"entries":{}}')]]) assert.equal(run('stop', ...args).status, 1, args.at(-1));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('Newmark: units that no share on the cover stands for leave the value empty', () => {
  const r = record([row(A, 1000, 'X'), row(B, 8)]), out = value(r, { ...proof({ [B]: same }), unitsBeside: { what: 'limited partnership units' } });
  assert.equal(out.value, null); assert.equal(out.reason, 'class-not-listed'); assert.equal(out.byRight, undefined);
  assert.equal(out.rightsReason, 'units-outside-the-cover-page');
});
test('claims beside the cover: the value of the listed stock stays, and beside a class without a price it stands under a name of its own', () => {
  const { listedOnly, listedSharesOf } = require('../lib/share-class-rights.js'), { sizeEvidence } = require('../lib/official-size.js');
  const beside = { unitsBeside: { what: 'partnership units' } }, tied = (more = {}) => ({ ...row('', 1000, 'X'), classProof: 'one-title-and-no-class-printed', ...more });
  const full = { ...record([tied()]), value: 10000, reason: null }, of = (r) => listedSharesOf(sizeEvidence(r, { asOf: AS_OF }), r), known = listedOnly(full, beside);
  // The market value is that of the listed common stock (settled 28.12.2026), so units beside it take nothing from it; the full value of the equity is a field of lib/official-ratios.js.
  assert.deepEqual([known.value, known.unitsBeside, of(known).marketCap.value, of(known).listedSharesValue], [10000, true, 10000, undefined]);
  const held = listedOnly({ ...full, value: null, reason: 'class-not-listed' }, beside);
  assert.equal(of(held).marketCap.value, null); assert.ok(of(held).marketCapLowerBound.value > 9900);
  assert.deepEqual(of(held).listedSharesValue, { value: 10000, currency: 'USD', label: 'Wert der notierten Aktien', shares: 1000, priceDay: full.classes[0].priceDay, countDay: full.asOf });
  // Its own gap stays the reason where there is one, and a firm that is not in the table is left alone.
  assert.equal(listedOnly({ ...full, value: null, reason: 'class-not-listed' }, beside).reason, 'class-not-listed');
  for (const proofOf of [undefined, { classes: {} }]) { assert.equal(listedOnly(full, proofOf), full); assert.equal(of(full).listedSharesValue, undefined); }
  // A class without a price and no known claims beside the cover: a lower bound, and no value of that name.
  const gap = of({ ...record([tied({ class: A }), row(B, 100)]) }); assert.ok(gap.marketCapLowerBound); assert.equal(gap.listedSharesValue, undefined);
  // Two listed classes beside one without a price: one value, but no single number of shares for the earnings per share.
  const two = listedOnly({ ...record([tied({ class: A, symbols: ['X'] }), tied({ class: B, value: 100, price: 20, symbols: ['Y'] })]), value: null, reason: 'class-not-listed' }, beside);
  assert.deepEqual([of(two).listedSharesValue.value, of(two).listedSharesValue.shares], [12000, null]);
  // A count that is known to be too low is a lower bound and no value of the listed shares; without a bound there is none either.
  for (const r of [{ ...held, oldCountIsLow: true, reason: 'corporate-action-after-count:split-in-8-K' }, { ...held, reason: 'new-shares-after-count' }, { ...held, reason: 'class-not-listed', newShares: { result: 'new-shares', issues: [] } }, { ...held, reason: 'new-shares-not-settled', newShares: { result: 'unclear', onlyMore: true, issues: [] } }]) { assert.ok(of(r).marketCapLowerBound); assert.equal(of(r).listedSharesValue, undefined); }
  assert.equal(of(listedOnly({ ...full, classes: [tied({ classProof: null })] }, beside)).listedSharesValue, undefined, 'the class is not tied to its count');
});
test('Blackstone and the 16 others stand in the table that the report always reads', () => {
  const { firms } = require('../configs/share-class-rights.json');
  assert.deepEqual(Object.values(firms).filter((f) => f.unitsBeside).map((f) => f.symbol).sort(), ['ACN', 'AMH', 'BROS', 'BX', 'CVNA', 'ESRT', 'EVR', 'HLNE', 'LAMR', 'MC', 'MDLN', 'NMRK', 'OWL', 'PBF', 'PJT', 'RYAN', 'SPG']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'units-report-'));
  try {
    const [shares, fsn] = ['shares', 'fsn'].map((name) => { fs.mkdirSync(path.join(dir, name)); return path.join(dir, name); }), write = (name, text) => { fs.writeFileSync(path.join(dir, name), text); return path.join(dir, name); };
    const firm = (ticker, cik) => ({ ...record([row('', 1000, ticker)], { cik }), value: 10000, reason: null, ticker, name: ticker, board: 'b', today: 10000 }), rows = [firm('BX', '0001393818'), firm('KEEPS', '0000000009')];
    const none = { ...record([row(A, 1000, 'NOPRICE'), row(B, 100)], { cik: '0000000008' }), ticker: 'NOPRICE', name: 'NOPRICE', board: 'b', today: 99000 }; rows.push(none);
    write('shares/listings.json', JSON.stringify(rows)); write('shares/report.json', JSON.stringify({ asOf: AS_OF, board: { listings: rows.length } }));
    write('shares/shares.ndjson.gz', zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join('\n'))); write('fsn/2026-11.json.gz', zlib.gzipSync(JSON.stringify({ sub: [], num: [], txt: [], dim: [] })));
    const cover = write('cover.ndjson', rows.map((r) => JSON.stringify({ cik: r.cik, accn: r.accn, url: 'u', classes: r.classes.map((c) => ({ class: c.class, value: c.value, passage: `There were ${c.value.toLocaleString('en-US')} shares of ${c.class === A ? 'Class A ' : c.class === B ? 'Class B ' : ''}common stock outstanding.` })) })).join('\n'));
    const r = spawnSync(process.execPath, [path.join(__dirname, '../scripts/official-size-report.js'), '--shares', shares, '--fsn', fsn, '--as-of', AS_OF, '--floor', '5000', '--out', path.join(dir, 'out'), '--cover', cover], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const by = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir, 'out', 'listings.json'), 'utf8')).map((l) => [l.ticker, l])), report = JSON.parse(fs.readFileSync(path.join(dir, 'out', 'report.json'), 'utf8'));
    assert.deepEqual([by.BX.evidence.marketCap.value, by.BX.evidence.listedSharesValue, by.BX.proof.status, by.BX.proof.basis], [10000, undefined, 'proven-at-least-floor', 'market-value']);
    assert.deepEqual([by.KEEPS.evidence.marketCap.value, by.KEEPS.evidence.listedSharesValue], [10000, undefined]);
    // --class-rights is off: a class without a price leaves the full value empty, and the listed class alone carries the floor.
    assert.deepEqual([by.NOPRICE.evidence.marketCap.value, by.NOPRICE.evidence.marketCap.reason, by.NOPRICE.proof.status, by.NOPRICE.proof.basis, by.NOPRICE.evidence.marketCapLowerBound.classes.map((c) => c.class)], [null, 'class-not-listed', 'proven-at-least-floor', 'lower-bound', [A]]);
    assert.deepEqual(report.unitsBeside, [{ ticker: 'BX', listedSharesValue: 10000 }]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('proof table: every entry names its filing, its sentence and a target that can be valued', () => {
  const { firms } = require('../configs/share-class-rights.json'), ACCN = /^\d{10}-\d{2}-\d{6}$/;
  const RESULTS = ['count-fixed', 'count-published', 'no-claim', 'held-by-firm', 'sum-of-classes', 'same-claim-not-convertible', 'not-proven'];
  // The claim beside an exchange at will may be unknown or another one; these firms stand on the list of questions of method, and no other joins them by itself.
  const NOT_SAME = ['AOS', 'ATRO', 'BATRA', 'CLOV', 'COKE', 'CRCL', 'DOCS', 'ERIE', 'EVER', 'FRVO', 'FWONK', 'HSY', 'IMKTA', 'RBLX', 'TSN'], notSame = [];
  assert.ok(Object.keys(firms).length > 0);
  for (const [cik, firm] of Object.entries(firms)) {
    assert.match(cik, /^\d{10}$/); assert.match(firm.accn, ACCN, firm.symbol); assert.match(firm.form, /^(10-K|10-Q)$/, firm.symbol); assert.match(firm.period, /^\d{4}-\d{2}-\d{2}$/, firm.symbol);
    assert.ok(Object.keys(firm.classes).length > 0 || firm.unitsBeside, firm.symbol);
    if ('unitsBeside' in firm) { const u = firm.unitsBeside; assert.ok(u.what && u.quote.length > 20 && u.section && u.url.includes('/' + u.accn.replace(/-/g, '') + '/'), firm.symbol); }
    if ('apart' in firm) { const { deviation, cause, proof: seen } = firm.apart; assert.ok(Math.abs(deviation) > 0.05 && cause && seen.length && seen.every((q) => q.quote && q.section && q.url.includes('/' + q.accn.replace(/-/g, '') + '/')), firm.symbol); }
    for (const [name, right] of Object.entries(firm.classes)) {
      const at = `${firm.symbol} ${name}`;
      assert.match(name, /^ClassOfStock=[\w=]*;$/, at); assert.ok(RESULTS.includes(right.result), at); assert.ok(right.why, at);
      if (['same-claim-not-convertible', 'not-proven'].includes(right.result)) { assert.equal(right.per, undefined, at); continue; }
      assert.ok(right.proof.length > 0, at);
      for (const p of right.proof) {
        assert.ok(p.quote.length > 20 && p.section, at); assert.match(p.accn, ACCN, at);
        // The address belongs to the filing that is named (a joint report can lie with a subsidiary, as at Simon Property).
        assert.match(p.url, /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d{18}\//, at); assert.equal(p.url.split('/')[7], p.accn.replace(/-/g, ''), at);
      }
      if (!right.result.startsWith('count')) { assert.equal(right.per, undefined, at); continue; }
      assert.ok(['same', 'unit', 'open', 'different'].includes(right.claim), at); if (['open', 'different'].includes(right.claim)) notSame.push(firm.symbol);
      assert.ok(right.per > 0 && right.per < 1e6, at); assert.ok(right.into && right.into !== name && !firm.classes[right.into], at);
      if (right.result === 'count-published') assert.match(right.rateAccn, ACCN, at);
    }
  }
  assert.deepEqual(notSame.sort(), NOT_SAME);
});
