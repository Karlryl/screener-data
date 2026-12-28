'use strict';
/**
 * Offline: the three report dates on real SEC filing lists (tests/fixtures/report-dates, cut to the periodic reports, late
 * notices and 8-K item 2.02 from December 2024 to the data day 19.12.2026).
 */
const assert = require('node:assert/strict');
const { reportDates } = require('../lib/report-dates.js');
const fixture = (t) => require('./fixtures/report-dates/' + t + '.json');
const read = (t, asOf = '2026-12-19') => reportDates(fixture(t), { asOf });
const at = (r, end) => r.periods.find((p) => p.periodEnd === end);
const copy = (t) => JSON.parse(JSON.stringify(fixture(t)));
const add = (s, row) => { const r = s.filings.recent; for (const k of Object.keys(r)) r[k].unshift(row[k] ?? ''); return s; };
let fails = 0;
const test = (name, fn) => { try { fn(); console.log('ok   ' + name); } catch (e) { fails++; console.log('FAIL ' + name + ': ' + e.message); } };

test('three separate dates, each with its source and period', () => {
  const p = at(read('AEE'), '2025-12-31');
  assert.equal(p.earningsReleaseDate.date, '2026-02-11');
  assert.equal(p.earningsReleaseDate.source.accn, '0001002910-26-000005');
  assert.equal(p.regulatoryFilingDate.date, '2026-02-18');
  assert.equal(p.regulatoryFilingDate.source.form, '10-K');
  assert.ok(p.regulatoryFilingDate.source.acceptedAt);
  assert.equal(p.filingDeadline.date, '2026-03-02');
  for (const k of ['earningsReleaseDate', 'regulatoryFilingDate', 'filingDeadline']) assert.equal(p[k].periodEnd, '2025-12-31', k);
});
test('an event date older than the results is not taken as the release day', () => {
  // Deckers filed on 22 October one 8-K for the results and an officer change of 20 October.
  const e = at(read('DECK'), '2026-09-30').earningsReleaseDate;
  assert.equal(e.date, null);
  assert.equal(e.reason, 'event-date-not-provably-the-release-day');
  assert.equal(at(read('DECK'), '2026-09-30').regulatoryFilingDate.date, '2026-10-29', 'the filing day stays its own date');
});
test('two announcements between period end and filing: empty', () => {
  const e = at(read('DRVN'), '2025-12-27').earningsReleaseDate;
  assert.equal(e.date, null);
  assert.equal(e.reason, 'several-8-K-item-2.02');
});
test('a lone announcement far earlier than usual is withheld as a possible pre-announcement', () => {
  const s = copy('MSFT'), r = s.filings.recent, i = r.form.findIndex((f, k) => f === '8-K' && r.reportDate[k] === '2026-01-28');
  r.reportDate[i] = r.filingDate[i] = '2026-01-07';
  const e = at(reportDates(s, { asOf: '2026-12-19' }), '2025-12-31').earningsReleaseDate;
  assert.equal(e.date, null);
  assert.equal(e.reason, 'possible-pre-announcement');
});
test('no filing day is used as release day; an amendment does not move the first filing day', () => {
  const s = copy('AEE'), r = s.filings.recent;
  r.items = r.items.map((x) => x.replace('2.02', '7.01'));
  add(s, { form: '10-K/A', filingDate: '2026-06-01', reportDate: '2025-12-31', accessionNumber: '0000000000-26-000001' });
  const p = at(reportDates(s, { asOf: '2026-12-19' }), '2025-12-31');
  assert.equal(p.earningsReleaseDate.date, null);
  assert.equal(p.earningsReleaseDate.reason, 'no-8-K-item-2.02-between-period-end-and-filing');
  assert.equal(p.regulatoryFilingDate.date, '2026-02-18');
  assert.deepEqual(p.amendments.map((a) => a.filed), ['2026-06-01']);
});
test('nothing filed after the data day is seen', () => {
  assert.equal(read('AEE', '2026-02-12').periods[0].periodEnd, '2025-09-30');
});
test('a missing report past its extended deadline is overdue, with the notice', () => {
  const n = read('DRVN').next;
  assert.deepEqual([n.periodEnd, n.form, n.deadline.date, n.lastDay, n.overdue, n.notice.inTime], ['2026-09-26', '10-Q', '2026-11-05', '2026-11-10', true, true]);
  assert.equal(read('DRVN', '2026-11-10').next.overdue, false, 'on the last day it is not late');
});
test('a moved fiscal year does not make a firm overdue', () => {
  const n = read('FERG').next;
  assert.deepEqual([n.periodEnd, n.form, n.overdue], ['2026-12-31', '10-K', false]);
  assert.equal(at(read('FERG'), '2025-12-31').filingDeadline.reason, 'transition-report');
});
test('foreign annual filers: no release from a 6-K, four months for the 20-F', () => {
  const s = { cik: '1', category: '', filings: { recent: { form: ['6-K', '20-F'], filingDate: ['2026-02-10', '2026-03-20'], reportDate: ['2025-12-31', '2025-12-31'],
    items: ['', ''], accessionNumber: ['a-1', 'a-2'] } } };
  const p = reportDates(s, { asOf: '2026-12-19' }).periods[0];
  assert.equal(p.earningsReleaseDate.date, null);
  assert.equal(p.filingDeadline.date, '2026-04-30');
});
test('unreadable input and missing data day', () => {
  assert.equal(reportDates({}, { asOf: '2026-12-19' }).status, 'no-filing-list');
  assert.throws(() => reportDates(fixture('AEE'), {}));
});
process.exit(fails ? 1 : 0);
