'use strict';
// A split after the count through every step of the size chain on frozen Sandisk filings (10-Q 0001628280-26-068601, 8-K 0001628280-26-068243 and 0001628280-26-075127): the size stays empty.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { events } = require('../scripts/sec-share-events-fetch.js');
const { load, firmValue } = require('../scripts/sec-official-shares-report.js');

const CIK = '0002023554', AS_OF = '2026-12-19', REPORT = '0001628280-26-068601', NOTICE = '0001628280-26-075127', PLANNED = '0001628280-26-068243';
const DONE = 'On November 19, 2026, Sandisk Corporation (the "Company") filed a Certificate of Amendment (the "Amendment") to its Amended and Restated Certificate of Incorporation with the Secretary of State of Delaware to effect the previously announced 8-for-1 forward stock split of the Company\'s common stock. The Amendment, which became effective at 4:01 p.m. Eastern Time on November 19, 2026, is filed as Exhibit 3.1. Trading is expected to commence on a split-adjusted basis at market open on Friday, November 20, 2026.';
const PLAN = 'On October 29, 2026, Sandisk Corporation announced that its Board of Directors approved an eight-for-one forward stock split (the "Stock Split") of its common stock. In connection with the Stock Split, each of the Company\'s stockholders of record as of the close of business on November 9, 2026 will receive seven additional shares for each share held, which will be issued after market close on Thursday, November 19, 2026.';
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + e.message.split('\n').slice(0, 12).join('\n  ')); } };
const gz = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, zlib.gzipSync(typeof data === 'string' ? data : JSON.stringify(data))); };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'split-chain-')), at = (...p) => path.join(dir, ...p), log = console.log;
  try {
    const all = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sec-official-shares/covers.json'), 'utf8')), rows = Object.fromEntries(['sub', 'num', 'txt', 'dim'].map((k) => [k, all[k]]));
    gz(at('cache', 'fsn', '2026-10.json.gz'), rows); gz(at('cache', 'search.json.gz'), { asOf: AS_OF, complete: true, hits: [{ ciks: [CIK], accn: PLANNED, file: 'sndk-20261029.htm', filed: '2026-10-29', form: '8-K', type: '8-K' }] }); gz(at('cache', 'texts', PLANNED, 'sndk-20261029.htm.gz'), JSON.stringify(PLAN)); gz(at('cache', 'texts', NOTICE, 'sndk-20261119.htm.gz'), JSON.stringify(DONE));
    const list = [['8-K', '2026-11-19', NOTICE, '5.03,9.01', 'sndk-20261119.htm'], ['10-Q', '2026-10-30', REPORT, '', 'sndk-20261002.htm']];
    gz(at('subs', CIK + '.json.gz'), { cik: CIK, name: 'Sandisk Corp', formerNames: [], filings: { files: [], recent: Object.fromEntries(['form', 'filingDate', 'accessionNumber', 'items', 'primaryDocument'].map((k, i) => [k, list.map((r) => r[i])]).concat([['reportDate', ['', '']], ['isInlineXBRL', [1, 1]]])) } });
    fs.writeFileSync(at('cache', 'tickers.json'), JSON.stringify({ ciks: { [CIK]: ['SNDK'] } })); fs.writeFileSync(at('cache', 'receipts.json'), '{}');
    fs.writeFileSync(at('prices.json'), JSON.stringify({ SNDK: { close: 92.32, currency: 'USD', asOf: '2026-12-18' } }));
    console.log = () => {};
    await events({ cache: at('cache'), subs: at('subs'), asOf: AS_OF }, async (url) => { throw new Error('no request: ' + url); });
    console.log = log;
    const firm = firmValue(CIK, load({ cache: at('cache'), subs: at('subs'), prices: at('prices.json'), asOf: AS_OF }), AS_OF);

    await test('the events step stores the day in force', () => {
      const d = JSON.parse(zlib.gunzipSync(fs.readFileSync(at('cache', 'events.json.gz')))).documents.find((x) => x.accn === NOTICE);
      assert.deepEqual(d.inForce, ['2026-11-19']);
    });
    const ask = (change) => { const cache = at('cache', 'events.json.gz'), whole = JSON.parse(zlib.gunzipSync(fs.readFileSync(cache))); gz(cache, change(whole)); try { const { value, reason, events: open = [], unread = [] } = firmValue(CIK, load({ cache: at('cache'), subs: at('subs'), prices: at('prices.json'), asOf: AS_OF }), AS_OF); return [value, reason, [...open.map((e) => e.kind + ' ' + e.accn), ...unread.map((u) => u.what + ' ' + u.accn)]]; } finally { gz(cache, whole); } };
    await test('the size stays empty, with the report of the plan, of the split in force, or both', () => {
      const tag = 'corporate-action-after-count:split-ratio-in-report', ratio = 'split-ratio-in-report ' + REPORT;
      assert.deepEqual([firm.value, firm.reason], [null, tag]);
      for (const accn of [PLANNED, NOTICE]) assert.deepEqual(ask((e) => ({ ...e, documents: e.documents.filter((d) => d.accn === accn) })), [null, tag, [ratio, 'split-in-8-K ' + accn, 'split-ratio-not-in-count ' + accn]], accn);
    });
    await test('an announcement that was read stays read when newer reports move the day of the count; one that never was is counted, not hidden', async () => {
      const early = '0001628280-26-000001', lost = '0001628280-26-000002', seen = '0001628280-26-000003', search = at('cache', 'search.json.gz'), before = fs.readFileSync(search), store = at('cache', 'events.json.gz'), kept = fs.readFileSync(store), subs = at('subs', CIK + '.json.gz'), filings = fs.readFileSync(subs);
      const hit = (accn) => ({ ciks: [CIK], accn, file: 'a.htm', filed: '2026-03-02', form: '8-K', type: '8-K' });
      gz(search, { asOf: AS_OF, complete: true, hits: [hit(early), hit(lost)] });
      for (const accn of [early, seen]) gz(at('cache', 'texts', accn, 'a.htm.gz'), JSON.stringify('The Board of Directors approved a two-for-one stock split of the common stock.'));
      const firmList = JSON.parse(zlib.gunzipSync(filings)), recent = firmList.filings.recent;
      for (const [key, value] of Object.entries({ form: '8-K', filingDate: '2026-03-03', accessionNumber: seen, items: '5.03', primaryDocument: 'a.htm', reportDate: '', isInlineXBRL: 0 })) recent[key].push(value);
      gz(subs, firmList);
      try {
        console.log = () => {};
        await events({ cache: at('cache'), subs: at('subs'), asOf: AS_OF }, async (url) => { throw new Error('no request: ' + url); });
        console.log = log;
        const after = JSON.parse(zlib.gunzipSync(fs.readFileSync(store)));
        assert.deepEqual([after.documents.map((d) => d.accn).filter((a) => a < '0001628280-26-000009').sort(), after.olderNotRead], [[early, seen], 1]);
        assert.ok(firmValue(CIK, load({ cache: at('cache'), subs: at('subs'), prices: at('prices.json'), asOf: AS_OF }), AS_OF).events.some((e) => e.accn === early), 'and it still holds the value');
      } finally { console.log = log; fs.writeFileSync(search, before); fs.writeFileSync(store, kept); fs.writeFileSync(subs, filings); }
    });
    await test('a document that was wanted and not loaded empties the size', () => {
      const lost = (filed) => ask((e) => ({ ...e, documents: [], missing: [{ cik: CIK, accn: PLANNED, filed }] }));
      // Also one filed before the count: it can announce a split that takes effect after it, so the events step wants the 120 days before as well.
      for (const filed of ['2026-10-29', '2026-10-01']) assert.deepEqual(lost(filed), [null, 'later-filing-not-read', ['text ' + PLANNED]], filed);
      assert.deepEqual(lost('2026-12-20')[2], ['split-ratio-in-report ' + REPORT], 'filed after the data day');
    });
  } finally { console.log = log; fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('official-split-chain: ' + passed + ' passed, ' + failed + ' failed');
  process.exitCode = failed ? 1 : 0;
})();
