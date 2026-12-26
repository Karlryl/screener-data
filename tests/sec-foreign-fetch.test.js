'use strict';
// tests/sec-foreign-fetch.test.js: statement pages of foreign filings, read from a cache without network (W17, shadow). Pages cut from Atour 0001104659-26-044551; the cover from the 6-K 0000929638-26-000965 of Descartes.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { foreignPages, readForeignPage, kindOf } = require('../lib/sec-foreign-page.js');
const { loader, readFiling } = require('../scripts/sec-foreign-fetch.js');
const { readForeignFiling, comparisonOf } = require('../lib/sec-foreign-statements.js');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-foreign', name), 'utf8').replace(/\r\n/g, '\n');
const PAGE = fixture('atat-0001104659-26-044551-R4.htm'), SUMMARY = fixture('atat-0001104659-26-044551-FilingSummary.xml'), COVER = fixture('cover-only-0000929638-26-000965-FilingSummary.xml');
const ATAT = { cik: '0001853717', accn: '0001104659-26-044551', form: '20-F', filed: '2026-04-17', period: '2025-12-31' };
const cellsOf = (html, concept) => readForeignPage(html).rows.find((r) => r.concept === concept).cells;
const REV = 'us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax';
const WHOLE = '<html><body>' + PAGE + '</body></html>';
const get = (files) => async (_f, name) => files[name] ?? null;

test('each column carries its currency and the unit of the heading; below an axis heading stand parts of the firm', () => {
  const { rows, days } = readForeignPage(PAGE);
  assert.deepEqual(rows[0], { concept: REV, label: 'Net revenues', cells: [['2025-12-31', 12, 'CNY', 9790159000], ['2025-12-31', 12, 'USD', 1399974000], ['2024-12-31', 12, 'CNY', 7247932000], ['2023-12-31', 12, 'CNY', 4665967000]] });
  assert.equal(days['2025-12-31|12'], '2025-12-31');
  assert.deepEqual(cellsOf(PAGE, 'us-gaap:EarningsPerShareBasic').slice(0, 2), [['2025-12-31', 12, 'CNY', 3.9], ['2025-12-31', 12, 'USD', 0.56]], 'an amount per share has no unit of thousands');
  assert.deepEqual(cellsOf(PAGE, 'us-gaap:WeightedAverageNumberOfSharesOutstandingBasic'), [], 'a number of shares is no amount');
  assert.equal(cellsOf(PAGE, 'us-gaap:CostsAndExpenses')[0][3], -7667571000, 'brackets are a minus, as printed');
  assert.ok(PAGE.includes('defref_us-gaap_CostOfGoodsAndServicesSold')); assert.ok(!rows.some((r) => r.concept === 'us-gaap:CostOfGoodsAndServicesSold'));
});
test('altered headings: another unit for the second currency, an unknown unit, an exact day in the next month, a column too few', () => {
  assert.deepEqual(cellsOf(PAGE.replace('$ in Thousands', '$ in Millions'), REV).slice(0, 2).map((c) => c[3]), [9790159000, 1399974000000]);
  assert.equal(readForeignPage(PAGE.replace('&#165; in Thousands, $ in Thousands', '&#8364; in Thousands')).reason, 'unit-not-certain');
  assert.equal(readForeignPage(PAGE.replace('$ in Thousands', '&#165; in Millions')).reason, 'unit-not-certain');
  const early = readForeignPage(PAGE.replaceAll('Dec. 31, 2025', 'Jan. 03, 2026'));
  assert.equal(early.rows[0].cells[0][0], '2025-12-31'); assert.equal(early.days['2025-12-31|12'], '2026-01-03');
  assert.equal(readForeignPage(PAGE.replace(/<td class="nump">\$ 1,399,974<span><\/span>\n<\/td>/, '')).reason, 'columns-do-not-fit-the-heading');
  assert.ok(!readForeignPage(PAGE.replace('defref_srt_ProductOrServiceAxis=atat_HotelsMember', 'defref_')).rows.some((r) => r.concept === 'us-gaap:CostOfGoodsAndServicesSold'), 'an axis heading without a readable name');
  assert.ok(readForeignPage(PAGE.replace('<div>Dec. 31, 2024 </div>', '<div>Dec. 31, 2024 Predecessor</div>')).rows[0].cells.every((c) => c[0] !== '2024-12-31'), 'a column with an unknown word is dropped');
  assert.ok(readForeignPage(PAGE.replace(/(Dec\. 31, 2024 <\/div>\s*<div>CNY \(&#165;\))/, '$1 USD ($$)')).rows[0].cells.every((c) => c[0] !== '2024-12-31'), 'a column with two currencies is dropped');
  assert.equal(readForeignPage('<html></html>').reason, 'no-statement-table');
});
test('the pages of a filing: statements only, without the pages in brackets and the changes in equity', () => {
  assert.deepEqual(foreignPages(SUMMARY).map((p) => [p.file, p.kind]), [['R2.htm', 'balance'], ['R4.htm', 'comprehensive'], ['R7.htm', 'cash']]);
  assert.deepEqual(['Consolidated Income Statement', 'STATEMENT OF PROFIT OR LOSS', 'Results'].map(kindOf), ['income', 'income', 'unclassified']);
});
test('a filing in the shape of the data sets; a filing with only a cover and one with a missing page say so', async () => {
  const only = SUMMARY.replace(/<Report\b[^>]*>(?:(?!<\/Report>)[\s\S])*R[27]\.htm[\s\S]*?<\/Report>/g, '');
  const { filing } = await readFiling(ATAT, get({ 'FilingSummary.xml': only, 'R4.htm': PAGE })), { now } = comparisonOf(readForeignFiling(filing, ATAT.accn));
  assert.deepEqual([filing.source, now.revenue.value, now.netIncome.value, now.day], ['page', 9790159000, 1620992000, '2025-12-31']);
  assert.deepEqual(await readFiling(ATAT, get({ 'FilingSummary.xml': COVER })), { reason: 'only-the-cover-is-structured' });
  assert.deepEqual(await readFiling(ATAT, get({ 'FilingSummary.xml': SUMMARY, 'R4.htm': PAGE })), { reason: 'page-missing', detail: 'R2.htm' });
  const unread = (await readFiling(ATAT, get({ 'FilingSummary.xml': only, 'R4.htm': PAGE.replace('$ in Thousands', '&#165; in Millions') }))).filing;
  assert.deepEqual([unread.problems, readForeignFiling(unread, ATAT.accn).reason], [['R4.htm:unit-not-certain'], 'statement-page-not-readable']);
  assert.deepEqual(await readFiling(ATAT, get({})), { reason: 'no-filing-summary' });
});
test('without --fetch only the cache is read; names that are no file of a filing are refused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-foreign-pages-')), real = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('network'); };
  try {
    const at = path.join(dir, ATAT.cik, ATAT.accn); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, 'R4.htm.gz'), zlib.gzipSync(WHOLE)); fs.writeFileSync(path.join(at, 'R7.htm.gz'), zlib.gzipSync(PAGE));
    const { get: load, stats } = loader({ pages: dir, fetch: false, max: 5 });
    assert.equal(await load(ATAT, 'R4.htm'), WHOLE); assert.equal(await load(ATAT, 'R5.htm'), null); assert.equal(await load(ATAT, 'R7.htm'), null, 'a cut-off file in the cache');
    assert.deepEqual([stats.cached, stats.fetched, stats.failed.length], [1, 0, 2]);
    await assert.rejects(load(ATAT, '../x.htm'), /not a file of a filing/); await assert.rejects(load({ ...ATAT, cik: '1' }, 'R4.htm'), /not a file of a filing/);
  } finally { globalThis.fetch = real; fs.rmSync(dir, { recursive: true, force: true }); }
});
test('an answer with status 200 that is not the whole file fails and is never kept; three failures in a row or the limit stop the run', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-foreign-pages-')), real = globalThis.fetch, contact = process.env.SEC_CONTACT;
  let answer; globalThis.fetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => Buffer.from(answer) }); process.env.SEC_CONTACT = 'test@example.com';
  try {
    const kept = (n) => fs.existsSync(path.join(dir, ATAT.cik, ATAT.accn, n + '.gz')), { get: load, stats } = loader({ pages: dir, fetch: true, max: 5 });
    answer = '<html>Request Rate Threshold Exceeded</html>'; assert.equal(await load(ATAT, 'FilingSummary.xml'), null);
    answer = SUMMARY.slice(0, 900); assert.equal(await load(ATAT, 'FilingSummary.xml'), null); assert.ok(!kept('FilingSummary.xml'));
    answer = SUMMARY; assert.equal(await load(ATAT, 'FilingSummary.xml'), SUMMARY); assert.ok(kept('FilingSummary.xml'));
    answer = PAGE; assert.equal(await load(ATAT, 'R4.htm'), null, 'the end of the page is missing'); assert.equal(await load(ATAT, 'R4.htm'), null); assert.ok(!kept('R4.htm'));
    await assert.rejects(load(ATAT, 'R4.htm'), /limit of requests/); assert.equal(stats.fetched, 5);
    const second = loader({ pages: dir, fetch: true, max: 50 }); await second.get(ATAT, 'R4.htm'); await second.get(ATAT, 'R4.htm'); await assert.rejects(second.get(ATAT, 'R4.htm'), /three refusals/);
  } finally { globalThis.fetch = real; if (contact === undefined) delete process.env.SEC_CONTACT; else process.env.SEC_CONTACT = contact; fs.rmSync(dir, { recursive: true, force: true }); }
});
