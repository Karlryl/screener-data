'use strict';
// tests/sec-registrant-history.test.js: a CIK whose past figures may belong to another business (W17, shadow).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { registrantHistory } = require('../lib/sec-registrant-history.js');
const { officialStatements, filedStatements } = require('../lib/sec-official-statements.js');
// Supernus, Inc. files under the CIK of the former Indivior; the filing for 30 September 2026 names Supernus Pharmaceuticals as accounting acquirer.
const supn = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-official-statements', 'supn.json'), 'utf8'));
const DAY = { asOf: '2026-12-19' }, CIK = '0001625297';
const ENTRY = { filing: 'https://www.sec.gov/Archives/edgar/data/1625297/000162828026068013/indv-20260930.htm', accountingAcquirer: 'A firm', registrantHistoryIsAcquirers: true, through: '2026-11-02' };
const firm = (over = {}, eight = [['2026-06-10', '2.01,9.01']]) => ({ cik: '7', formerNames: [{ name: 'Old Corp', from: '2010-01-01T00:00:00.000Z', to: '2026-06-01T00:00:00.000Z' }],
  filings: { files: [], recent: { form: eight.map(() => '8-K'), filingDate: eight.map((e) => e[0]), reportDate: eight.map((e) => e[0]), items: eight.map((e) => e[1]), accessionNumber: eight.map(() => 'a') } }, ...over });

test('Supernus: without the rule the store would show the quarter of the former Indivior; with it the whole firm is empty', () => {
  const h = registrantHistory(supn.submissions, DAY);
  assert.deepEqual([h.unclear, h.reason, h.changes.map((c) => c.until)], [true, 'name-change-with-acquisition-or-change-in-control', ['2026-11-02', '2026-01-08']]);
  assert.equal(filedStatements(supn.companyfacts, DAY).quarters[0].revenue.value, 356e6, 'the figure this rule keeps out');
  const held = officialStatements(supn.companyfacts, { ...DAY, registrant: h });
  assert.deepEqual([held.status, held.quarters, held.years, held.balance, held.derived], ['registrant-history-unclear', [], [], [], {}]);
});
test('only a complete entry lifts it: filing link, accounting acquirer, the history is the acquirer\'s, and it reaches the last change', () => {
  const unclear = (entry) => registrantHistory(supn.submissions, { ...DAY, cleared: { [CIK]: entry } }).unclear;
  assert.equal(unclear(ENTRY), false);
  for (const bad of [{ filing: '' }, { filing: 'https://example.com/x' }, { accountingAcquirer: ' ' }, { registrantHistoryIsAcquirers: false }, { registrantHistoryIsAcquirers: undefined }, { through: '2026-11-01' }, { through: undefined }]) assert.equal(unclear({ ...ENTRY, ...bad }), true, JSON.stringify(bad));
  assert.equal(registrantHistory(supn.submissions, { ...DAY, cleared: { '0000000001': ENTRY } }).unclear, true, 'an entry counts for its own CIK only');
});
test('a change of name counts with item 2.01 or 5.01 within 45 days, since October 2024, and only once it is known', () => {
  assert.equal(registrantHistory(firm(), DAY).unclear, true);
  assert.equal(registrantHistory(firm({}, [['2026-07-16', '5.01']]), DAY).unclear, true, '45 days');
  assert.equal(registrantHistory(firm({}, [['2026-07-17', '5.01']]), DAY).unclear, false, '46 days');
  assert.equal(registrantHistory(firm({}, [['2026-06-10', '5.02,5.03,9.01']]), DAY).unclear, false, 'a change of name alone');
  assert.equal(registrantHistory(firm({ formerNames: [] }), DAY).unclear, false);
  assert.equal(registrantHistory(firm(), { asOf: '2026-06-09' }).unclear, false, 'the event is not filed yet');
  assert.equal(registrantHistory(firm({ formerNames: [{ name: 'Old', to: '2024-09-30T00:00:00.000Z' }] }, [['2024-10-02', '2.01']]), DAY).unclear, false);
});
test('a successor registrant whose only report is from before it took over is held back; with a later report of its own it is not', () => {
  // PBT Land & Minerals, Inc.: 10-Q for 30 September 2026 of the empty shell, 8-K12B of 1 December 2026 (event of 24 November) after the trust was taken over.
  const pbt = (form, day, filed) => ({ cik: '2142855', formerNames: [], filings: { files: [], recent: { form: ['8-K12B', form], filingDate: ['2026-12-01', filed], reportDate: ['2026-11-24', day], items: ['1.01,2.01,5.01', ''], accessionNumber: ['a', 'b'] } } });
  assert.deepEqual([registrantHistory(pbt('10-Q', '2026-09-30', '2026-11-20'), DAY).unclear, registrantHistory(pbt('10-Q', '2026-09-30', '2026-11-20'), DAY).reason], [true, 'successor-whose-reports-are-the-shells']);
  assert.equal(registrantHistory(pbt('10-Q', '2026-11-30', '2026-12-10'), DAY).unclear, false);
  assert.equal(registrantHistory(pbt('10-K', '2023-12-31', '2024-02-20'), DAY).unclear, false, 'a registrant that already reported');
});
test('what cannot be checked is not clear: no filing list, or one that starts after the change', () => {
  assert.deepEqual([registrantHistory(null, DAY).unclear, registrantHistory(null, DAY).reason], [true, 'no-filing-list']);
  const cut = firm({}, [['2026-06-20', '5.02']]); cut.filings.files = [{}];
  assert.deepEqual([registrantHistory(cut, DAY).unclear, registrantHistory(cut, DAY).reason], [true, 'filing-list-too-short']);
  assert.throws(() => registrantHistory(firm(), {}), /data day/);
});
test('the committed list of cleared filers holds only complete entries', () => {
  for (const [cik, e] of Object.entries(require('../configs/sec-registrant-cleared.json').entries)) {
    assert.match(cik, /^\d{10}$/);
    assert.equal(registrantHistory({ ...firm(), cik }, { asOf: '2026-12-19', cleared: { [cik]: { ...e, through: '2026-06-01' } } }).unclear, false, cik + ' is incomplete');
  }
});
