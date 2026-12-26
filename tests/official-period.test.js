'use strict';
// Run standalone: node tests/official-period.test.js
// Reads the cut official inputs in tests/fixtures/official-admission/listings.json; writes nothing. Every edit of a real case is
// made in the test that needs it and says what it invents.
const assert = require('node:assert/strict');
const { periodState, yearAgoState, newestAnnualReport } = require('../lib/official-period.js');
const { cases } = require('./fixtures/official-admission/listings.json');

const AS_OF = '2026-12-19', FETCHED = '2026-12-22';
const real = (t) => structuredClone(cases[t]);
const judge = (x, fetchedAt = FETCHED, asOf = AS_OF) => periodState(x.dates, x.statement, { asOf, fetchedAt });
let failed = 0;
const test = (name, fn) => { try { fn(); console.log('ok ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); } };

test('the newest filed 10-Q or 10-K is the one that was read', () => {
  const q = judge(real('ADBE')), k = judge(real('AAPL'));
  assert.deepEqual([q.state, q.reason, q.form, q.due.overdue], ['read', null, '10-Q', false]);
  assert.equal(q.accn, cases.ADBE.statement.newest.accn);
  assert.deepEqual([k.state, k.form], ['read', '10-K']);
});

test('a newer 10-Q filed but not read is its own answer and names that report', () => {
  const p = judge(real('AZO'));
  assert.deepEqual([p.state, p.reason, p.periodEnd, p.filed], ['newer-report-unread', 'newer-report-filed:10-Q', '2026-11-21', '2026-12-18']);
});

test('a newer report filed after the data day is not seen', () => {
  const x = real('AZO');
  x.statement.asOf = '2026-12-17';
  assert.equal(judge(x, FETCHED, '2026-12-17').state, 'read');
});

test('an amendment of the newest report that was not read is unread, and read once it is the one read', () => {
  const x = real('BETA');
  assert.deepEqual([judge(x).state, judge(x).reason], ['newer-report-unread', 'amendment-not-read:10-Q/A']);
  const a = x.dates.periods[0].amendments[0];                       // invented: the reader has read the amendment
  x.statement.newest = { end: x.statement.newest.end, form: a.form, filed: a.filed, accn: a.accn };
  assert.equal(judge(x).state, 'read');
});

test('overdue only after the last legal day with the timely extension, the last day itself is still in time', () => {
  for (const [t, last] of [['DRVN', '2026-11-10'], ['GSHD', '2026-11-16']]) {
    const x = real(t), due = judge(x).due;
    assert.deepEqual([due.overdue, due.lastDay, due.notice.inTime], [true, last, true], t);
    assert.equal(judge(x, last, last).due.overdue, false, t + ' on the last day');
  }
});

test('a list fetched before the last legal day, or before the data day, never proves overdue', () => {
  for (const fetched of ['2026-11-09', '2026-11-12']) {
    const p = judge(real('DRVN'), fetched);
    assert.deepEqual([p.state, p.due.overdue, p.due.reason], ['fetch-failed', null, 'filing-list-older-than-data-day'], fetched);
  }
});

test('a failed fetch, an unknown fetch day and a missing list are fetch-failed, not "no report"', () => {
  const x = real('DRVN');
  assert.deepEqual([judge(x, null).state, judge(x, null).due.overdue, judge(x, null).reason], ['fetch-failed', null, 'fetch-day-unknown']);
  x.dates.status = 'no-filing-list';                                // the state lib/report-dates.js gives for an unreadable file
  assert.deepEqual([judge(x).state, judge(x).due.overdue], ['fetch-failed', null]);
  assert.equal(periodState(null, null, { asOf: AS_OF, fetchedAt: FETCHED }).state, 'fetch-failed');
});

test('no periodic report, open registrant change and withheld statements each have their own answer', () => {
  const none = real('ADBE');
  Object.assign(none.dates, { status: 'no-periodic-report', periods: [], next: null });   // as the 21 real rows of this status
  assert.equal(judge(none).state, 'no-report');
  assert.deepEqual([judge(real('SUPN')).state, judge(real('SUPN')).reason], ['unclear', 'registrant-history-unclear']);
  assert.deepEqual([judge(real('CECO')).state, judge(real('CECO')).reason], ['unclear', 'statements-withheld:several-currencies-in-one-filing']);
});

test('the period end comes from the statements read; a list that is weeks off stays unclear', () => {
  assert.equal(cases.ACM.dates.periods[0].periodEnd, '2026-10-02');
  assert.deepEqual([judge(real('ACM')).state, judge(real('ACM')).periodEnd], ['read', '2026-09-30']);
  assert.deepEqual([judge(real('SAH')).state, judge(real('SAH')).reason], ['unclear', 'read-report-contradicts-filing-list']);
});

test('an unreadable row of the filing list does not let an older report pass as the newest', () => {
  const x = real('ADBE');
  x.dates.periods.unshift({ ...structuredClone(x.dates.periods[0]), periodEnd: '2026-11-30', regulatoryFilingDate: { date: null, source: null } });
  assert.deepEqual([judge(x).state, judge(x).reason], ['unclear', 'filing-list-row-not-readable']);
});

test('statements of another data day are not compared', () => {
  const x = real('ADBE');
  x.statement.asOf = '2026-12-20';
  assert.equal(judge(x).state, 'unclear');
});

test('a foreign annual report is read only when the half-year reports on 6-K are listed too', () => {
  const x = real('AEM'), first = x.dates.periods[0].regulatoryFilingDate;
  assert.match(judge(x).reason, /^newest-report-not-read:files-/);
  assert.deepEqual([judge(x).due.overdue, judge(x).due.reason], [null, '40-F-follows-the-canadian-deadline']);
  // Invented: the statement reader has read the annual report.
  Object.assign(x.statement, { status: 'ok', newest: { end: x.dates.periods[0].periodEnd, form: first.source.form, filed: first.date, accn: first.source.accn } });
  assert.deepEqual([judge(x).state, judge(x).reason], ['unclear', 'half-year-reports-on-6-K-not-listed']);
  // Invented: the amendment of that annual report was filed and read; a foreign firm stays one.
  const amended = structuredClone(x), a = { form: first.source.form + '/A', filed: '2026-12-01', accn: '0000000000-26-000002' };
  amended.dates.periods[0].amendments = [a];
  amended.statement.newest = { end: x.dates.periods[0].periodEnd, ...a };
  assert.deepEqual([judge(amended).state, judge(amended).reason], ['unclear', 'half-year-reports-on-6-K-not-listed']);
  x.dates.interims = { complete: true, reports: [] };
  assert.equal(judge(x).state, 'read');
  x.dates.interims.reports.push({ periodEnd: '2026-06-30', filed: '2026-08-10', form: '6-K', accn: '0000000000-26-000001' });
  assert.deepEqual([judge(x).state, judge(x).reason], ['newer-report-unread', 'newer-report-filed:6-K']);
});

test('the end of the registration leaves overdue unknown', () => {
  assert.deepEqual([judge(real('BBUC')).due.overdue, judge(real('BBUC')).due.reason], [null, 'registration-ended']);
});

test('year-ago period: there, never reported, missing only in our data, refused by the reader', () => {
  const ago = (t, edit) => { const x = real(t); edit?.(x); return yearAgoState(x.dates, x.statement, judge(x)); };
  assert.equal(ago('ADBE').status, 'present');
  assert.deepEqual([ago('PBLS').status, ago('PBLS').reason], ['did-not-report', 'first-report-is-later-than-the-year-ago-period']);
  assert.deepEqual([ago('AEHR').status, ago('AEHR').reason], ['did-not-report', 'filing-list-has-no-report-for-the-year-ago-period']);
  assert.deepEqual([ago('PURR').status, ago('PURR').accn], ['not-loaded', '0001193125-25-311400']);
  const drop = (x) => { const end = x.statement.quarters[4].end; x.statement.quarters = x.statement.quarters.filter((q) => q.end !== end); };
  assert.equal(ago('ADBE', drop).status, 'not-loaded', 'a row that is only missing here');
  assert.deepEqual([ago('XNCR').status, ago('XNCR').reason], ['empty', 'not-on-statement']);
  // Without the mark of a complete list a short list proves nothing.
  assert.equal(ago('PBLS', (x) => { x.dates.periods.at(-1).filingDeadline.reason = null; }).status, 'unclear');
});

test('each state of the filing list and each contradiction has its own reason', () => {
  const rows = [
    ['ADBE', 'registrant-history-unclear', (x) => { x.dates.status = 'changed-registrant'; }],
    ['ADBE', 'filing-list-status:x', (x) => { x.dates.status = 'x'; }],
    ['ADBE', 'filing-list-status:ok', (x) => { delete x.dates.periods; }],
    ['ADBE', 'read-report-contradicts-filing-list', (x) => { x.statement.newest.filed = '2026-09-23'; }],
    ['ADBE', 'no-report-filed-by-the-data-day', (x) => { for (const p of x.dates.periods) p.regulatoryFilingDate.date = '2026-12-20'; }],
    ['ADBE', 'newest-report-not-read:no-statement-data', (x) => { x.statement = null; }],
    // An amendment filed on the day of the report itself is the version that counts.
    ['ADBE', 'amendment-not-read:10-Q/A', (x) => { const p = x.dates.periods[0]; p.amendments = [{ form: '10-Q/A', filed: p.regulatoryFilingDate.date, accn: '0000796343-26-000999' }]; }],
  ];
  for (const [t, reason, edit] of rows) { const x = real(t); edit(x); assert.equal(judge(x).reason, reason, reason); }
  const x = real('ADBE');
  delete x.dates.deregistration;
  assert.deepEqual([judge(x).due.overdue, judge(x).due.reason], [null, 'deregistration-not-checked']);
});

test('a half-year whose year-ago half-year may stand on an unlisted 6-K is not called missing or never reported', () => {
  const x = real('ADBE'), q = x.statement.quarters[0];                // invented: the firm reports half-years
  Object.assign(x.statement, { quarters: [], halfYears: [q] });
  x.dates.periods = x.dates.periods.slice(0, 1);
  const period = { periodEnd: q.end };
  assert.deepEqual([yearAgoState(x.dates, x.statement, period).status, yearAgoState(x.dates, x.statement, period).reason], ['unclear', 'half-year-reports-on-6-K-not-listed']);
  x.dates.interims = { complete: true, reports: [{ periodEnd: '2025-08-29', filed: '2025-09-20', form: '6-K', accn: '0000000000-25-000001' }] };
  assert.deepEqual([yearAgoState(x.dates, x.statement, period).status, yearAgoState(x.dates, x.statement, period).accn], ['not-loaded', '0000000000-25-000001']);
});

test('the newest annual report, with its amendments, as of the data day', () => {
  const x = real('IESC').dates, first = x.periods[0];
  assert.deepEqual(newestAnnualReport(x, AS_OF), [first.regulatoryFilingDate.source.accn, first.amendments[0].accn]);
  assert.deepEqual(newestAnnualReport(x, first.regulatoryFilingDate.date), [first.regulatoryFilingDate.source.accn], 'the amendment came later');
  assert.deepEqual(newestAnnualReport(real('ADBE').dates, AS_OF), ['0000796343-26-000003'], 'behind three 10-Q');
  assert.deepEqual(newestAnnualReport(real('BBUC').dates, AS_OF).length, 1, 'a 20-F or 40-F');
  assert.deepEqual([newestAnnualReport({}, AS_OF), newestAnnualReport({ periods: [{}] }, AS_OF)], [[], []]);
});

process.exitCode = failed ? 1 : 0;
