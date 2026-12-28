'use strict';
// Tests for scripts/sec-new-shares-report.js: which firms and filings are read, and that an unread filing never counts as "no new shares".
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { isSign, isRead, selectFirms, judgeFirm } = require('../scripts/sec-new-shares-report.js');

let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (error) { failed++; console.error('FAIL ' + name + '\n  ' + error.message.split('\n').slice(0, 12).join('\n  ')); } };
const AS_OF = '2026-12-19';
const filing = (form, filed, items = '', accn = form + filed) => ({ form, filed, items, accn, primary: 'main.htm' });
const listing = (over = {}) => ({ ticker: 'AAA', name: 'Alpha Corp.', board: 'industrials', cik: '0000000001', asOf: '2026-11-13', value: 9e8, reason: null, ...over });
const pick = (rows, filings) => selectFirms(rows, () => filings, AS_OF);
const issue = 'On December 3, 2026, Alpha Corp. issued and sold 27,600,000 shares of its common stock, par value $0.01 per share, in an underwritten public offering, and the offering closed on December 3, 2026.';
const cacheOf = (text, accn) => new Map([[accn, { accn, docs: [{ doc: 'main.htm', url: 'https://www.sec.gov/x/' + accn, chars: text.length, text }] }]]);

test('a closed acquisition without item 3.02 is a sign and is read', () => {
  const merger = filing('8-K', '2026-11-20', '2.01,9.01');
  assert.equal(isSign(merger), true); assert.equal(isRead(merger), true);
  assert.equal(pick([listing()], [merger]).firms.length, 1);
});
test('results and personnel items alone choose no firm', () => {
  const plain = filing('8-K', '2026-11-20', '2.02,9.01');
  assert.equal(isSign(plain), false); assert.equal(isRead(plain), false);
  assert.equal(pick([listing()], [plain]).firms.length, 0);
});
test('a filing of the count day itself is read, one after the data day is not', () => {
  const firm = pick([listing()], [filing('424B5', '2026-11-13'), filing('424B5', '2026-12-20'), filing('424B5', '2026-11-12')]).firms[0];
  assert.deepEqual(firm.filings.map((f) => f.filed), ['2026-11-13']);
});
test('a firm whose record leaves only a lower bound is read like one with a value; without a bound it is not', () => {
  const chosen = (more) => pick([{ ...listing(), value: null, ...more }], [filing('424B5', '2026-11-20')]).firms.length, split = 'corporate-action-after-count:split-in-8-K';
  for (const more of [{ reason: 'class-not-listed' }, { reason: 'other-classes-not-excluded' }, { reason: 'count-with-a-second-axis' }, { reason: split, oldCountIsLow: true }]) assert.equal(chosen(more), 1, more.reason);
  for (const more of [{ reason: split }, { reason: 'cover-too-old' }]) assert.equal(chosen(more), 0, more.reason);
});
test('a firm without a filing list is named, not dropped silently', () => {
  assert.deepEqual(selectFirms([listing()], () => null, AS_OF), { firms: [], withoutList: ['AAA'] });
});
test('a started listing without a board is read like a board listing, one that was not started is not', () => {
  const filings = [filing('424B5', '2026-11-20')];
  assert.equal(pick([listing({ board: null, start: true })], filings).firms.length, 1);
  assert.equal(pick([listing({ board: null })], filings).firms.length, 0);
});
test('two listings of a firm are one firm; an empty value without a possible bound is not read', () => {
  const filings = [filing('424B5', '2026-11-20')];
  assert.deepEqual(pick([listing(), listing({ ticker: 'AAB' })], filings).firms.map((f) => f.tickers), [['AAA', 'AAB']]);
  assert.equal(pick([listing({ value: null, reason: 'count-too-old' })], filings).firms.length, 0);
  assert.equal(pick([listing({ value: null, reason: 'class-not-listed' })], filings).firms.length, 1);
});
test('an unread filing gives fetch-failed, a read one its result', () => {
  const firm = pick([listing()], [filing('8-K', '2026-12-03', '3.02', 'a1')]).firms[0];
  const none = judgeFirm(firm, new Map(), new Map(), AS_OF).out;
  assert.equal(none.result, 'fetch-failed'); assert.deepEqual(none.failed, ['a1']);
  assert.equal(judgeFirm(firm, new Map([['a1', { accn: 'a1', docs: [] }]]), new Map(), AS_OF).out.result, 'fetch-failed');
  const read = judgeFirm(firm, cacheOf(issue, 'a1'), new Map(), AS_OF).out;
  assert.equal(read.result, 'new-shares'); assert.equal(read.issues[0].shares, 27600000);
  assert.equal(judgeFirm(firm, cacheOf('Alpha Corp. announced a new factory.', 'a1'), new Map(), AS_OF).out.result, 'no-new-shares');
});
const sold = 'Prior to the date hereof, Alpha Corp. has sold an aggregate of 14,000,000 shares of its common stock pursuant to the Sales Agreement.';
const judged = (filings, texts = {}) => {
  const all = [filing('8-K', '2026-12-10', '8.01,9.01', 'a1'), filing('424B5', '2026-12-10', '', 'a2'), ...filings], firm = pick([listing()], all).firms[0];
  return judgeFirm(firm, new Map(Object.entries({ a1: sold, a2: 'Alpha Corp. common stock.', ...texts }).flatMap(([accn, text]) => [...cacheOf(text, accn)])), new Map(), AS_OF).out;
};
test('shares sold without a period leave a bound only where no filing of the period speaks against it', () => {
  const plain = judged([filing('10-Q', '2026-12-08'), filing('8-K', '2026-12-08', '2.02,9.01')]);
  assert.deepEqual([plain.result, plain.onlyMore, plain.against], ['unclear', true, undefined]);
  for (const [form, items] of [['SC TO-I'], ['SC TO-T'], ['SC 14D9'], ['SC 13E3'], ['S-4'], ['F-4/A'], ['DEFM14A'], ['PREM14A'], ['25-NSE'], ['25'], ['15-12G'], ['8-K12B'], ['425'], ['8-K', '3.01,9.01'], ['8-K', '3.03,9.01'], ['8-K', '5.01'], ['8-K', '5.03,9.01'], ['8-K/A', '3.03']]) {
    const out = judged([filing(form, '2026-12-01', items, 'c1')]);
    assert.deepEqual([out.result, out.onlyMore, out.against], ['unclear', undefined, [form + (items ? ' ' + items : '')]], form + ' ' + items);
  }
  assert.equal(judged([filing('SC TO-I', '2026-11-12')]).onlyMore, true, 'before the count');
  assert.equal(judged([filing('SC TO-I', '2026-11-13')]).onlyMore, undefined, 'on the day of the count');
});
test('a form 425 that the firm filed as the buyer does not speak against it; an unread one does', () => {
  const head = (by, about) => '425 1 a.htm Filed by: ' + by + ' (Commission File No.: 001-1) Pursuant to Rule 425 under the Securities Act of 1933 Subject Company: ' + about + ' Commission File No.: 001-2';
  const run = (text) => judged([filing('425', '2026-12-07', '', 'd1')], text && { d1: text }).onlyMore;
  assert.deepEqual([run(head('Alpha Corp.', 'Beta Inc.')), run(head('Beta Inc.', 'Alpha Corp.')), run(null)], [true, undefined, undefined]);
});
test('a split told in a document that was read speaks against the bound, also in a prospectus', () => {
  const out = judged([], { a2: 'On December 9, 2026, Alpha Corp. effected a one-for-ten reverse stock split of its common stock.' });
  assert.deepEqual([out.result, out.onlyMore, out.against], ['unclear', undefined, ['split in 424B5']]);
});
test('the program ends red while a filing is unread and green when all are read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'new-shares-'));
  try {
    fs.mkdirSync(path.join(dir, 'subs'));
    fs.writeFileSync(path.join(dir, 'listings.json'), JSON.stringify([listing()]));
    fs.writeFileSync(path.join(dir, 'subs', '0000000001.json.gz'), zlib.gzipSync(JSON.stringify({ filings: { recent: { form: ['8-K'], filingDate: ['2026-12-03'], items: ['3.02'], accessionNumber: ['a1'], primaryDocument: ['main.htm'] } } })));
    const run = () => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'sec-new-shares-report.js'), '--shares', dir, '--subs', path.join(dir, 'subs'), '--as-of', AS_OF, '--cache', path.join(dir, 'cache.ndjson'), '--out', dir], { encoding: 'utf8', windowsHide: true });
    assert.equal(run().status, 1);
    fs.writeFileSync(path.join(dir, 'cache.ndjson'), JSON.stringify([...cacheOf(issue, 'a1').values()][0]) + '\n');
    assert.equal(run().status, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'new-shares.json'), 'utf8'))['0000000001'].result, 'new-shares');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
console.log(passed + ' passed, ' + failed + ' failed');
process.exitCode = failed ? 1 : 0;
