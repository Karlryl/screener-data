'use strict';
// A settled split through every step of the size chain on frozen Sandisk filings (10-Q 0001628280-26-068601, 8-K 0001628280-26-068243 and 0001628280-26-075127): events, value, cover, size report.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { events } = require('../scripts/sec-share-events-fetch.js');
const { load, firmValue, pricesAround } = require('../scripts/sec-official-shares-report.js');
const { readCover } = require('../scripts/sec-cover-text-fetch.js');
const { coverCheck, main } = require('../scripts/official-size-report.js');

const CIK = '0002023554', AS_OF = '2026-12-19', COUNT = 142289365, REPORT = '0001628280-26-068601', NOTICE = '0001628280-26-075127', PLANNED = '0001628280-26-068243';
const DONE = 'On November 19, 2026, Sandisk Corporation (the "Company") filed a Certificate of Amendment (the "Amendment") to its Amended and Restated Certificate of Incorporation with the Secretary of State of Delaware to effect the previously announced 8-for-1 forward stock split of the Company\'s common stock. The Amendment, which became effective at 4:01 p.m. Eastern Time on November 19, 2026, is filed as Exhibit 3.1. Trading is expected to commence on a split-adjusted basis at market open on Friday, November 20, 2026.';
const PLAN = 'On October 29, 2026, Sandisk Corporation announced that its Board of Directors approved an eight-for-one forward stock split (the "Stock Split") of its common stock. In connection with the Stock Split, each of the Company\'s stockholders of record as of the close of business on November 9, 2026 will receive seven additional shares for each share held, which will be issued after market close on Thursday, November 19, 2026.';
const COVER = '<p>As of the close of business on October 26, 2026, 142,289,365 shares of common stock, par value $0.01 per share, were outstanding.</p><p>SANDISK CORPORATION INDEX</p>';
const OWN = COVER.replace(' shares of common stock, par value $0.01 per share, were outstanding.', ' shares of common stock were outstanding, including 1,000,000 treasury shares.');
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + e.message.split('\n').slice(0, 12).join('\n  ')); } };
const gz = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, zlib.gzipSync(typeof data === 'string' ? data : JSON.stringify(data))); };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'split-chain-')), at = (...p) => path.join(dir, ...p), log = console.log;
  try {
    const all = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sec-official-shares/covers.json'), 'utf8')), rows = Object.fromEntries(['sub', 'num', 'txt', 'dim'].map((k) => [k, all[k]]));
    gz(at('cache', 'fsn', '2026-10.json.gz'), rows); gz(at('cache', 'search.json.gz'), { hits: [{ ciks: [CIK], accn: PLANNED, file: 'sndk-20261029.htm', filed: '2026-10-29', form: '8-K', type: '8-K' }] }); gz(at('cache', 'texts', PLANNED, 'sndk-20261029.htm.gz'), JSON.stringify(PLAN)); gz(at('cache', 'texts', NOTICE, 'sndk-20261119.htm.gz'), JSON.stringify(DONE));
    const list = [['8-K', '2026-11-19', NOTICE, '5.03,9.01', 'sndk-20261119.htm'], ['10-Q', '2026-10-30', REPORT, '', 'sndk-20261002.htm']];
    gz(at('subs', CIK + '.json.gz'), { cik: CIK, name: 'Sandisk Corp', formerNames: [], filings: { files: [], recent: Object.fromEntries(['form', 'filingDate', 'accessionNumber', 'items', 'primaryDocument'].map((k, i) => [k, list.map((r) => r[i])]).concat([['reportDate', ['', '']], ['isInlineXBRL', [1, 1]]])) } });
    fs.writeFileSync(at('cache', 'tickers.json'), JSON.stringify({ ciks: { [CIK]: ['SNDK'] } })); fs.writeFileSync(at('cache', 'receipts.json'), '{}');
    fs.writeFileSync(at('prices.json'), JSON.stringify({ SNDK: { close: 92.32, currency: 'USD', asOf: '2026-12-18' } }));
    console.log = () => {};
    await events({ cache: at('cache'), subs: at('subs'), asOf: AS_OF }, async (url) => { throw new Error('no request: ' + url); });
    console.log = log;
    const firm = firmValue(CIK, load({ cache: at('cache'), subs: at('subs'), prices: at('prices.json') }), AS_OF);

    await test('the events step stores what it read of the split', () => {
      const d = JSON.parse(zlib.gunzipSync(fs.readFileSync(at('cache', 'events.json.gz')))).documents.find((x) => x.accn === NOTICE);
      assert.deepEqual([d.accn, d.ratios, d.effective, d.trading], [NOTICE, [8], '2026-11-19', ['2026-11-20']]);
    });
    await test('the shares step hands the split over and multiplies once', () => assert.deepEqual([firm.reason, firm.classes[0].value, firm.classes[0].split.countBefore, firm.value], [null, COUNT * 8, COUNT, COUNT * 8 * 92.32]));

    await test('a document that was wanted and not loaded empties the size', () => {
      const cache = at('cache', 'events.json.gz'), whole = JSON.parse(zlib.gunzipSync(fs.readFileSync(cache))), ask = (e) => { gz(cache, e); return firmValue(CIK, load({ cache: at('cache'), subs: at('subs'), prices: at('prices.json') }), AS_OF); };
      const [plan] = whole.documents.filter((d) => d.accn === PLANNED), lost = ask({ ...whole, documents: whole.documents.filter((d) => d !== plan), missing: [{ cik: CIK, accn: PLANNED, filed: '2026-10-29' }] });
      const old = ask({ ...whole, missing: [{ cik: CIK, accn: 'x', filed: '2026-10-01' }] });
      assert.deepEqual([lost.value, lost.reason], [null, 'corporate-action-after-count:document-not-read']);
      assert.equal(old.value, firm.value, 'filed before the count');
      gz(cache, whole);
    });
    await test('the prices around the split come from the daily files, as they were noted then', () => {
      const day = (n, close, asOf, currency = 'USD') => fs.writeFileSync(at(n + '.json'), JSON.stringify({ SNDK: { close, currency, asOf } })), file = at('2026-12-19.json'), ask = () => pricesAround(file, 'SNDK', '2026-11-20');
      const value = () => firmValue(CIK, load({ cache: at('cache'), subs: at('subs'), prices: file }), AS_OF);
      day('2026-12-19', 92.32, '2026-12-18'); day('2026-12-20', 1, '2026-11-19');
      assert.deepEqual(ask(), { before: null, first: { price: 92.32, day: '2026-12-18' } }, 'a file after the data day is not read');
      day('2026-11-24', 97, '2026-11-23'); day('2026-11-21', 95, '2026-11-20'); day('2026-11-20', 700, '2026-11-19'); day('2026-11-19', 690, '2026-11-18');
      assert.deepEqual(ask(), { before: { price: 700, day: '2026-11-19' }, first: { price: 95, day: '2026-11-20' } });
      assert.deepEqual([value().value, value().classes[0].split.priceCheck.state], [firm.value, 'fell']);
      day('2026-11-20', 700, '2026-11-19', 'EUR'); assert.equal(ask().before.price, 690, 'only dollars');
      day('2026-11-21', 700, '2026-11-20'); assert.equal(value().reason, 'price-did-not-fall-with-the-split');
    });

    const size = async (html) => {
      const read = await readCover(new Response(html), firm.classes);
      fs.writeFileSync(at('cover.ndjson'), JSON.stringify({ cik: CIK, accn: REPORT, url: 'https://www.sec.gov/Archives/edgar/data/2023554/000162828026068601/sndk-20261002.htm', classes: read.passages }) + '\n');
      gz(at('shares', 'shares.ndjson.gz'), JSON.stringify(firm)); fs.writeFileSync(at('shares', 'report.json'), JSON.stringify({ asOf: AS_OF, board: { listings: 1 } }));
      fs.writeFileSync(at('shares', 'listings.json'), JSON.stringify([{ ticker: 'SNDK', board: 'tech-hardware', today: 1, ...firm }]));
      console.log = () => {};
      try { assert.equal(main(['--shares', at('shares'), '--fsn', at('cache', 'fsn'), '--as-of', AS_OF, '--floor', '800000000', '--cover', at('cover.ndjson'), '--out', at('size')]), 0); } finally { console.log = log; }
      return { read, listing: JSON.parse(fs.readFileSync(at('size', 'listings.json')))[0], report: JSON.parse(fs.readFileSync(at('size', 'report.json'))) };
    };
    await test('the cover is searched for the printed count, not for the multiplied one', async () => {
      const { read, listing, report } = await size(COVER);
      assert.equal(read.passages[0].value, COUNT); assert.match(read.passages[0].passage, /142,289,365 shares of common stock/);
      assert.deepEqual([listing.evidence.marketCap.value, listing.proof.status, report.cover.states], [COUNT * 8 * 92.32, 'proven-at-least-floor', { none: 1 }]);
    });
    await test('own shares are deducted in printed shares and named so', async () => {
      const { listing, report } = await size(OWN);
      assert.equal(listing.evidence.marketCap.value, (COUNT - 1000000) * 8 * 92.32);
      assert.deepEqual(report.cover.deductions[0].classes, [{ class: firm.classes[0].class, printedCount: COUNT, ownShares: 1000000, result: COUNT - 1000000 }]);
    });
    await test('a passage of another count or report proves nothing', () => {
      const state = (entry) => { fs.writeFileSync(at('one.ndjson'), JSON.stringify({ cik: CIK, accn: REPORT, classes: [{ class: firm.classes[0].class, value: COUNT, passage: '142,289,365 shares were outstanding.' }], ...entry }) + '\n'); return coverCheck(at('one.ndjson'), new Map([[CIK, firm]])).get(CIK).state; };
      assert.equal(state({}), 'none');
      assert.equal(state({ classes: [{ class: firm.classes[0].class, value: COUNT * 8, passage: '1,138,314,920 shares were outstanding.' }] }), 'not-found');
      assert.equal(state({ accn: '0001628280-26-000001' }), 'not-found');
    });
  } finally { console.log = log; fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('official-split-chain: ' + passed + ' passed, ' + failed + ' failed');
  process.exitCode = failed ? 1 : 0;
})();
