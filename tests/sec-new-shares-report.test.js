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
