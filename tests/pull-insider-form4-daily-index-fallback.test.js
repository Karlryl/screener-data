'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadDaily } = require('./helpers/form4-daily-harness');

const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures/sec-daily-index', name), 'utf8');

const posted = ['20261201', '20261202', '20261203', '20261204'].map(d => `form.${d}.idx`);
const txn = () => [{ transactionDate: '2026-12-07', transactionCode: 'P',
  transactionShares: 1, transactionPricePerShare: 2, acquiredDisposed: 'A',
  reportingPersonName: 'Owner', periodOfReport: '2026-12-07', issuerTradingSymbol: 'AAA' }];
const indexRequests = r => r.requests.filter(u => /\/(?:form|company)\.\d{8}\.idx$/.test(u));

test('company-only SEC week is indexed, with filingDate from each index row', async () => {
  const days = ['20261207', '20261208', '20261209', '20261210', '20261211'];
  const r = await loadDaily({ now: '2026-12-12T17:00:00Z', cursor: '20261204',
    listed: [...posted, ...days.flatMap(d => [`form.${d}.idx`, `company.${d}.idx`])],
    responses: Object.fromEntries(days.map(d => [d, 403])),
    companyResponses: Object.fromEntries(days.map(d => [d, 200])), parse: txn }).run();
  assert.equal(r.exit, 0);
  assert.equal(r.cursor, '20261211');
  assert.equal(r.filingFetches, 5);
  assert.deepEqual(r.indexDates, days.flatMap(d => [d, d]));
  assert.ok(!r.logs.some(l => /TOTAL FAILURE/.test(l)));
  for (const d of days) assert.ok(r.logs.some(l => l.includes(`[${d}] index source=company`)));
  const rows = r.writes.at(-1).byTicker.AAA.transactions;
  assert.deepEqual(rows.map(t => t.filingDate).sort(), days.map(d => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`));
});

test('company-only listing skips the absent form URL', async () => {
  const r = await loadDaily({ now: '2026-12-08T17:00:00Z', cursor: '20261204',
    listed: [...posted, 'company.20261207.idx'],
    companyResponses: { '20261207': 200 }, parse: txn }).run();
  assert.equal(r.exit, 0);
  assert.deepEqual(indexRequests(r).map(u => /\/(form|company)\./.exec(u)[1]), ['company']);
  assert.equal(r.writes.at(-1).byTicker.AAA.transactions[0].filingDate, '2026-12-07');
});

test('company parser uses the header columns, never digits in company names', () => {
  const header = 'Company Name'.padEnd(62) + 'Form Type   CIK';
  const line = (name, form, cik, n) => name.padEnd(62) + form.padEnd(12) + cik.padEnd(10) +
    '20261207'.padEnd(12) + `edgar/data/${cik}/0001322076-26-${n}.txt`;
  const body = ['Description:           Daily Index of EDGAR Dissemination Feed by Company Name',
    'Last Data Received:    Dec 7, 2026', '', header, '      Date Filed  File Name',
    '-'.repeat(header.length),
    line('ACI WORLDWIDE, INC.', '4', '935036', '000011'),
    line('ACME 4', '8-K', '101', '000012'),
    line('S4 DIGITAL 88', '4/A', '202', '000013'),
    line('BRAVO 4', 'S-4', '303', '000014')].join('\n');
  const { api } = loadDaily();
  assert.deepEqual(Array.from(api.parseDailyCompanyForm4Rows(body), r =>
    [r.cik, r.dateFiled, r.accession, r.isAmendment]), [
    [935036, '20261207', '0001322076-26-000011', false],
    [202, '20261207', '0001322076-26-000013', true],
  ]);
});

test('real December 4 form and company fixtures yield identical 42 Form 4 filings', () => {
  const { api } = loadDaily();
  const form = api.parseDailyForm4Rows(fixture('form.20261204.sample.idx'));
  const company = api.parseDailyCompanyForm4Rows(fixture('company.20261204.sample.idx'));
  const key = row => [row.cik, row.accession, row.isAmendment].join('|');
  assert.equal(form.length, 42);
  assert.equal(company.length, 42);
  assert.deepEqual(Array.from(company, key).sort(), Array.from(form, key).sort());
});

test('real December 7 company fixture has 15 Form 4 filings including a numeric company name', () => {
  const { api } = loadDaily();
  const rows = api.parseDailyCompanyForm4Rows(fixture('company.20261207.sample.idx'));
  assert.equal(rows.length, 15);
  assert.ok(rows.some(row => row.isAmendment));
  assert.ok(rows.every(row => row.dateFiled === '20261207'));
  assert.ok(rows.some(row => row.cik === 1780312));
});

test('main indexes real two-line SEC fixtures from both sources with filingDate', async () => {
  for (const source of ['form', 'company']) {
    const body = fixture(`${source}.20261204.sample.idx`);
    const r = await loadDaily({ now: '2026-12-05T17:00:00Z', cursor: '20261203',
      listed: [...posted], responses: { '20261204': source === 'form' ? 200 : 403 },
      companyResponses: { '20261204': 200 },
      formBodies: source === 'form' ? { '20261204': body } : {},
      companyBodies: source === 'company' ? { '20261204': body } : {},
      watchlistCik: '0001555279', parse: txn }).run();
    assert.equal(r.exit, 0, source);
    assert.equal(r.cursor, '20261204', source);
    assert.ok(r.logs.some(line => line.includes(`[20261204] index source=${source}`)), source);
    assert.ok(r.writes.at(-1).byTicker.AAA.transactions.every(t => t.filingDate === '2026-12-04'), source);
  }
});

test('old HTTP 500 and invalid index bodies open gaps and allow later days', async () => {
  for (const failure of ['500', 'invalid']) {
    const r = await loadDaily({ now: '2026-12-10T17:00:00Z', cursor: '20261204',
      listed: [...posted, 'form.20261207.idx', 'form.20261208.idx', 'form.20261209.idx'],
      responses: failure === '500' ? { '20261207': 500 } : {},
      formBodies: failure === 'invalid' ? { '20261207': '<html>bad index</html>' } : {},
      parse: txn }).run();
    assert.equal(r.exit, 0, failure);
    assert.equal(r.cursor, '20261209', failure);
    assert.deepEqual(Array.from(r.writes.at(-1).indexGaps, g => g.date), ['20261207'], failure);
    assert.match(r.writes.at(-1).indexGaps[0].lastError, failure === '500' ? /HTTP 500/ : /invalid index/);
    assert.match(r.logs.join('\n'), /::warning::\[20261207\].*gap open/i, failure);
  }
});

test('unknown body in either index format is an error, never a valid empty day', async () => {
  for (const source of ['form', 'company']) {
    const r = await loadDaily({ now: '2026-12-08T17:00:00Z', cursor: '20261204',
      listed: [...posted, `${source}.20261207.idx`],
      formBodies: source === 'form' ? { '20261207': '<html>request blocked</html>' } : {},
      companyBodies: source === 'company' ? { '20261207': '<html>request blocked</html>' } : {},
      companyResponses: source === 'company' ? { '20261207': 200 } : {} }).run();
    assert.equal(r.exit, 1, source);
    assert.equal(r.cursor, '20261204', source);
    assert.match(r.logs.join('\n'), /index.*ERROR|invalid.*index/i, source);
    assert.match(r.logs.join('\n'), /TOTAL FAILURE/, source);
  }
});

test('old missing weekday becomes an open gap, later dates advance the cursor', async () => {
  const r = await loadDaily({ now: '2026-12-10T17:00:00Z', cursor: '20261204',
    listed: [...posted, 'form.20261208.idx', 'form.20261209.idx'], parse: txn }).run();
  assert.equal(r.exit, 0);
  assert.equal(r.cursor, '20261209');
  assert.deepEqual(r.writes.at(-1).indexGaps.map(g => g.date), ['20261207']);
  assert.match(r.logs.join('\n'), /::warning::\[20261207\].*gap/i);
  assert.ok(r.logs.some(l => l.includes('[20261208] index source=form')));
  assert.ok(r.writes.at(-1).byTicker.AAA.transactions.every(t =>
    ['2026-12-08', '2026-12-09'].includes(t.filingDate)));
});

test('next run retries and closes an open gap before new dates', async () => {
  const first = await loadDaily({ now: '2026-12-10T17:00:00Z', cursor: '20261204',
    listed: [...posted, 'form.20261208.idx', 'form.20261209.idx'], parse: txn }).run();
  const r = await loadDaily({ now: '2026-12-11T17:00:00Z', cursor: first.cursor,
    byTicker: first.writes.at(-1).byTicker, indexGaps: first.writes.at(-1).indexGaps,
    listed: [...posted, 'company.20261207.idx', 'form.20261210.idx'],
    companyResponses: { '20261207': 200 }, parse: txn }).run();
  assert.equal(r.exit, 0);
  assert.equal(r.cursor, '20261210');
  assert.equal(r.indexDates[0], '20261207');
  assert.deepEqual(r.writes.at(-1).indexGaps, []);
  assert.match(r.logs.join('\n'), /20261207.*gap.*closed/i);
  assert.ok(r.writes.at(-1).byTicker.AAA.transactions.some(t => t.filingDate === '2026-12-07'));
});

test('a ten-day unresolved gap becomes final once and remains recorded', async () => {
  const gap = { date: '20261207', firstSeen: '2026-12-01T00:00:00.000Z',
    attempts: 1, lastStatus: 'open', lastSource: 'none' };
  const first = await loadDaily({ now: '2026-12-12T17:00:00Z', cursor: '20261211',
    listed: posted, indexGaps: [gap] }).run();
  assert.equal(first.exit, 1);
  assert.match(first.logs.join('\n'), /::error::.*20261207.*Form 4 filings are missing/i);
  assert.equal(first.writes.at(-1).indexGaps[0].lastStatus, 'final');
  const quiet = await loadDaily({ now: '2026-12-13T17:00:00Z', cursor: first.cursor,
    listed: [...posted, 'form.20261211.idx'], indexGaps: first.writes.at(-1).indexGaps }).run();
  assert.equal(quiet.exit, 0, 'a final gap alarms once, later runs stay green');
  assert.ok(!indexRequests(quiet).some(u => u.includes('20261207')), 'no daily retry of a final gap');
  assert.equal(quiet.writes.at(-1).indexGaps[0].lastStatus, 'final');
});

test('DATE recovers a final gap: it fetches the day, closes the gap and writes the filings', async () => {
  const gap = { date: '20261207', firstSeen: '2026-12-01T00:00:00.000Z', attempts: 4,
    lastStatus: 'final', lastSource: 'none', lastAttemptAt: '2026-12-12T02:00:00.000Z' };
  const r = await loadDaily({ now: '2026-12-13T17:00:00Z', cursor: '20261211',
    env: { DATE: '20261207' }, indexGaps: [gap],
    listed: [...posted, 'company.20261207.idx'], companyResponses: { '20261207': 200 }, parse: txn }).run();
  assert.equal(r.exit, 0);
  assert.ok(indexRequests(r).some(u => u.includes('company.20261207.idx')));
  assert.deepEqual(r.writes.at(-1).indexGaps, []);
  assert.equal(r.cursor, '20261211', 'DATE never moves the cursor back');
  assert.ok(r.writes.at(-1).byTicker.AAA.transactions.some(t => t.filingDate === '2026-12-07'));
});

test('a final gap is retried once a week, quietly while it stays missing', async () => {
  const gap = (lastAttemptAt) => ({ date: '20261120', firstSeen: '2026-11-21T00:00:00.000Z', attempts: 5,
    lastStatus: 'final', lastSource: 'none', lastAttemptAt });
  const listed = [...posted, 'form.20261211.idx'];
  const recent = await loadDaily({ now: '2026-12-12T17:00:00Z', cursor: '20261210', listed,
    listings: { '2026/QTR4/': listed }, indexGaps: [gap('2026-12-08T02:00:00.000Z')], parse: txn }).run();
  assert.ok(!indexRequests(recent).some(u => u.includes('20261120')), 'retried 4 days ago: not yet');
  const stale = await loadDaily({ now: '2026-12-12T17:00:00Z', cursor: '20261210', listed,
    listings: { '2026/QTR4/': listed }, indexGaps: [gap('2026-12-04T02:00:00.000Z')], parse: txn }).run();
  assert.equal(stale.exit, 0, 'a failed weekly retry does not alarm again');
  assert.ok(!stale.logs.some(l => /::error::/.test(l)));
  const kept = stale.writes.at(-1).indexGaps.find(g => g.date === '20261120');
  assert.equal(kept.lastStatus, 'final');
  assert.equal(kept.attempts, 6);
  assert.equal(kept.lastAttemptAt, '2026-12-12T17:00:00.000Z');
  const back = await loadDaily({ now: '2026-12-12T17:00:00Z', cursor: '20261210',
    listed: [...listed, 'company.20261120.idx'], listings: { '2026/QTR4/': [...listed, 'company.20261120.idx'] },
    companyResponses: { '20261120': 200 }, indexGaps: [gap('2026-12-04T02:00:00.000Z')], parse: txn }).run();
  assert.equal(back.exit, 0);
  assert.deepEqual(back.writes.at(-1).indexGaps, [], 'a late-published final day is recovered');
});

test('a gap that turns final fails the run even when another day was indexed', async () => {
  const gap = { date: '20261207', firstSeen: '2026-12-01T00:00:00.000Z',
    attempts: 1, lastStatus: 'open', lastSource: 'none' };
  const r = await loadDaily({ now: '2026-12-12T17:00:00Z', cursor: '20261210',
    listed: [...posted, 'form.20261211.idx'], indexGaps: [gap], parse: txn }).run();
  assert.equal(r.cursor, '20261211');
  assert.ok(!r.logs.some(l => /TOTAL FAILURE/.test(l)), 'not the total-failure path');
  assert.equal(r.exit, 1);
  assert.match(r.logs.join('\n'), /::error::\[20261207\] index gap final/);
});

test('an open gap on a day later added as an EDGAR holiday is closed without a request', async () => {
  const gap = { date: '20261225', firstSeen: '2026-12-28T00:00:00.000Z',
    attempts: 1, lastStatus: 'open', lastSource: 'none' };
  const r = await loadDaily({ now: '2026-12-29T17:00:00Z', cursor: '20261228',
    listed: [], indexGaps: [gap] }).run();
  assert.ok(!indexRequests(r).some(u => u.includes('20261225')));
  assert.deepEqual(r.writes.at(-1).indexGaps, []);
  assert.match(r.logs.join('\n'), /\[20261225\] index gap closed: EDGAR holiday/);
});

test('the red run of 30.12.2026: the closed 24.12. is no gap, so an unpublished 29.12. alone is no failure', async () => {
  const gap = { date: '20261224', firstSeen: '2026-12-29T09:58:40.856Z',
    attempts: 1, lastStatus: 'open', lastSource: 'none', lastError: 'not listed' };
  const r = await loadDaily({ now: '2026-12-30T09:45:15Z', cursor: '20261228',
    listed: [], indexGaps: [gap] }).run();
  assert.equal(r.exit, 0, r.logs.join('\n'));
  assert.deepEqual(r.writes.at(-1).indexGaps, []);
  assert.equal(r.cursor, '20261228', 'the unpublished day stays open for the next run');
  assert.ok(!indexRequests(r).some(u => u.includes('20261224')));
  assert.match(r.logs.join('\n'), /\[20261229\] neither form nor company index is in the SEC quarter listing yet/);
});

test('an original or older 4/A caught up after a newer 4/A never undoes the amendment', async () => {
  const amended = () => [Object.assign(txn()[0], { transactionShares: 120 })];
  const first = await loadDaily({ now: '2026-12-10T17:00:00Z', cursor: '20261204', formType: '4/A',
    listed: [...posted, 'form.20261208.idx', 'form.20261209.idx'], parse: amended }).run();
  assert.deepEqual(first.writes.at(-1).indexGaps.map(g => g.date), ['20261207']);
  const before = first.writes.at(-1).byTicker.AAA.transactions;
  assert.ok(before.every(t => t.isAmendment === true && t.transactionShares === 120));
  for (const formType of ['4', '4/A']) {
    const r = await loadDaily({ now: '2026-12-11T17:00:00Z', cursor: first.cursor, formType,
      byTicker: first.writes.at(-1).byTicker, indexGaps: first.writes.at(-1).indexGaps,
      listed: [...posted, 'company.20261207.idx', 'form.20261210.idx'],
      companyResponses: { '20261207': 200 }, hits: { '20261210': 0 }, parse: txn }).run();
    assert.equal(r.exit, 0, formType);
    assert.deepEqual(r.writes.at(-1).indexGaps, [], formType);
    const rows = r.writes.at(-1).byTicker.AAA.transactions;
    assert.deepEqual(rows.map(t => t.transactionShares), before.map(t => t.transactionShares), formType);
    assert.ok(rows.every(t => t.filingDate !== '2026-12-07'), formType + ': the older filing is not merged');
    assert.match(r.logs.join('\n'), /skipped: a later 4\/A for period 2026-12-07/, formType);
  }
});

test('systemic 403 on both index sources is a total failure', async () => {
  const r = await loadDaily({ now: '2026-12-08T17:00:00Z', cursor: '20261204',
    listed: [...posted, 'form.20261207.idx', 'company.20261207.idx'],
    responses: { '20261207': 403 }, companyResponses: { '20261207': 403 } }).run();
  assert.equal(r.exit, 1);
  assert.equal(r.cursor, '20261204');
  assert.deepEqual(indexRequests(r).map(u => /\/(form|company)\./.exec(u)[1]), ['form', 'company']);
  assert.match(r.logs.join('\n'), /TOTAL FAILURE/);
});

test('an open-gap-only run is red; an indexed day keeps an open gap green', async () => {
  const gap = { date: '20261207', firstSeen: '2026-12-10T00:00:00.000Z',
    attempts: 1, lastStatus: 'open', lastSource: 'none' };
  const only = await loadDaily({ now: '2026-12-12T17:00:00Z', cursor: '20261211',
    listed: posted, indexGaps: [gap] }).run();
  assert.equal(only.exit, 1);
  assert.match(only.logs.join('\n'), /TOTAL FAILURE/);
  const withDay = await loadDaily({ now: '2026-12-12T17:00:00Z', cursor: '20261210',
    listed: [...posted, 'form.20261211.idx'], indexGaps: [gap] }).run();
  assert.equal(withDay.exit, 0);
  assert.equal(withDay.cursor, '20261211');
});

test('a capped catch-up starts with the oldest pending day', () => {
  const { api } = loadDaily({ now: '2026-12-12T17:00:00Z' });
  const days = Array.from(api.targetDates('20260801'));
  assert.equal(days.length, 60);
  assert.equal(days.at(-1), '20260803', 'no old filing is jumped over by the cap');
});
