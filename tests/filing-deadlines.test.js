'use strict';
/** Offline: statutory last days, with dates that can be checked against the calendar and the rule texts in docs/w17. */
const assert = require('node:assert/strict');
const { isBusinessDay, rollForward, filerCategory, filingDeadline, homeMarketDeadline } = require('../lib/filing-deadlines.js');
let fails = 0;
const test = (name, fn) => { try { fn(); console.log('ok   ' + name); } catch (e) { fails++; console.log('FAIL ' + name + ': ' + e.message); } };
const d = (form, periodEnd, category) => filingDeadline({ form, periodEnd, category });

test('10-Q: 40 days for large and accelerated, 45 for the rest', () => {
  assert.equal(d('10-Q', '2026-06-30', 'Large accelerated filer').date, '2026-08-10'); // 9 August is a Sunday
  assert.equal(d('10-Q', '2026-06-30', 'Accelerated filer<br>Smaller reporting company').date, '2026-08-10');
  assert.equal(d('10-Q', '2026-06-30', 'Non-accelerated filer').date, '2026-08-14');
});
test('10-K: 60, 75, 90 days; 20-F four months', () => {
  assert.equal(d('10-K', '2025-12-31', 'Large accelerated filer').date, '2026-03-02'); // 1 March is a Sunday
  assert.equal(d('10-K', '2025-12-31', 'Accelerated filer').date, '2026-03-16');
  assert.equal(d('10-K', '2025-12-31', 'Non-accelerated filer').date, '2026-03-31');
  assert.equal(d('20-F', '2025-12-31').date, '2026-04-30');
});
test('unknown status gets the latest possible day and says so', () => {
  for (const c of [null, '', 'Smaller reporting company', 'Emerging growth company']) assert.equal(filerCategory(c), null, String(c));
  const x = d('10-Q', '2026-06-30', 'Smaller reporting company');
  assert.equal(x.date, '2026-08-14');
  assert.equal(x.basis, 'status-unknown-latest-possible');
  assert.equal(d('10-Q', '2026-06-30', 'Large accelerated filer').latestDate, '2026-08-14');
});
test('weekend, holiday and announced EDGAR closures move the day (Rule 0-3)', () => {
  assert.equal(isBusinessDay('2026-07-03'), false); // Independence Day observed
  for (const day of ['2024-12-24', '2025-01-09', '2025-12-24', '2025-12-26', '2021-12-31', '2025-01-20', '2026-11-26']) assert.equal(isBusinessDay(day), false, day);
  assert.equal(isBusinessDay('2026-12-31'), true);
  assert.equal(rollForward('2025-12-24'), '2025-12-29');
  assert.equal(rollForward('2026-11-11'), '2026-11-12');
});
test('extension: 5 calendar days for a 10-Q, 15 for a 10-K, rolled again', () => {
  assert.equal(d('10-Q', '2026-09-30', 'Large accelerated filer').extendedDate, '2026-11-16'); // due 9 November, +5 is a Saturday
  assert.equal(d('10-K', '2025-12-31', 'Large accelerated filer').extendedDate, '2026-03-17');
});
test('no date where the rule gives none', () => {
  assert.equal(d('40-F', '2025-12-31').date, null);
  assert.equal(d('10-KT', '2025-12-31').reason, 'transition-report');
  assert.equal(filingDeadline({ form: '10-Q', periodEnd: '2026-06-30', firstReport: true }).date, null);
  assert.equal(d('6-K', '2025-12-31').date, null);
  assert.throws(() => d('10-Q', 'June'));
});
test('home markets: verified rules only, no holiday shift', () => {
  assert.equal(homeMarketDeadline({ market: 'KR', kind: 'annual', periodEnd: '2025-12-31' }).date, '2026-03-31');
  assert.equal(homeMarketDeadline({ market: 'TW', kind: 'quarter', periodEnd: '2026-09-30' }).date, '2026-11-14'); // a Saturday, unshifted
  assert.equal(homeMarketDeadline({ market: 'IN', kind: 'annual', periodEnd: '2026-03-31' }).date, '2026-05-30');
  assert.equal(homeMarketDeadline({ market: 'HK', kind: 'half', periodEnd: '2026-06-30' }).date, '2026-08-31');
  assert.equal(homeMarketDeadline({ market: 'CN', kind: 'annual', periodEnd: '2025-12-31' }).date, '2026-04-30');
  for (const q of [{ market: 'CN', kind: 'quarter' }, { market: 'JP', kind: 'quarter' }, { market: 'HK', kind: 'quarter' }, { market: 'DE', kind: 'annual' }, { market: 'KR', kind: 'source' }]) {
    assert.equal(homeMarketDeadline({ ...q, periodEnd: '2026-03-31' }).reason, 'rule-not-verified', q.market + ' ' + q.kind);
  }
});
process.exit(fails ? 1 : 0);
