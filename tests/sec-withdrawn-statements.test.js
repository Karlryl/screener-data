'use strict';
// tests/sec-withdrawn-statements.test.js: periods an issuer withdrew with an 8-K of item 4.02 (W17, shadow).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { withdrawnStatements, withdrawnBy } = require('../lib/sec-withdrawn-statements.js');
const { officialStatements, filedStatements } = require('../lib/sec-official-statements.js');
const ENTRIES = require('../configs/sec-withdrawn-periods.json').entries;
const real = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-official-statements', name + '.json'), 'utf8'));
const aaon = real('aaon'), gshd = real('gshd'), NOTICE = '0000824142-26-000083', DAY = '2026-12-19';
const listOf = (s) => s.filings.recent.form.map((form, i) => ({ form, filed: s.filings.recent.filingDate[i], reportDate: s.filings.recent.reportDate[i], accn: s.filings.recent.accessionNumber[i] })).filter((x) => /^10-/.test(x.form));
const series = (firm, asOf, entries = ENTRIES) => filedStatements(firm.companyfacts, { asOf, filings: listOf(firm.submissions), withdrawn: withdrawnStatements(firm.submissions, { asOf, entries }) });
const at = (o, end) => o.quarters.find((q) => q.end === end);
const without = (submissions, test) => { const r = submissions.filings.recent, keep = r.form.map((_, i) => i).filter((i) => !test(i, r)); return { ...submissions, filings: { files: [], recent: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, keep.map((i) => v[i])])) } }; };
const known = (rows, cik = '7') => ({ cik, filings: { files: [], recent: { form: rows.map((x) => x[0]), filingDate: rows.map((x) => x[1]), reportDate: rows.map((x) => x[2]), items: rows.map((x) => x[3] || ''), accessionNumber: rows.map((x) => x[4]) } } });

test('AAON: the corrected first quarter of 2026 counts, 36.5 million and not 39.8', () => {
  const now = series(aaon, DAY);
  assert.deepEqual([now.status, Math.round(at(now, '2026-03-31').netIncome.value / 1e5) / 10, at(now, '2026-03-31').netIncome.accn], ['ok', 36.5, '0000824142-26-000086']);
  assert.equal(Math.round(at(now, '2026-06-30').netIncome.value / 1e5) / 10, 67.1);
  assert.ok(now.derived.ttm.netIncome.value !== null, 'four quarters stand');
});
test('AAON before the notice: the figures as first filed; nothing is withdrawn that nobody had withdrawn yet', () => {
  const before = series(aaon, '2026-11-08');
  assert.deepEqual([before.status, Math.round(at(before, '2026-03-31').netIncome.value / 1e5) / 10], ['ok', 39.8]);
  assert.deepEqual(withdrawnStatements(aaon.submissions, { asOf: '2026-11-08', entries: ENTRIES }), { hold: null, rules: [], notices: [] });
});
test('between the notice and the correction the named periods are empty with the reason, the others stand', () => {
  const late = structuredClone(aaon); // as if the three reports of the day of the notice were still to come
  late.submissions = without(late.submissions, (i, r) => r.filingDate[i] >= '2026-11-09' && r.form[i].startsWith('10-'));
  for (const n of Object.values(late.companyfacts.facts['us-gaap'])) n.units.USD = n.units.USD.filter((f) => f.filed < '2026-11-09');
  const o = series(late, '2026-11-20');
  for (const end of ['2026-03-31', '2026-06-30']) for (const line of ['revenue', 'grossProfit', 'netIncome', 'operatingCashFlow']) assert.equal(at(o, end)[line].reason, 'withdrawn-by-issuer', end + ' ' + line);
  assert.equal(o.balance.find((b) => b.end === '2026-06-30').assets.reason, 'withdrawn-by-issuer');
  assert.deepEqual([o.status, o.newest.end, o.newest.missing], ['ok', '2026-06-30', 'withdrawn-by-issuer']);
  assert.ok(at(o, '2025-09-30').netIncome.value > 0);
  assert.equal(o.derived.ttm.netIncome.value, null);
});
test('Goosehead: every shown year and quarter is withdrawn and not corrected, so the whole firm is empty', () => {
  const w = withdrawnStatements(gshd.submissions, { asOf: DAY, entries: ENTRIES });
  assert.equal(w.hold, 'correction-outstanding');
  const o = officialStatements(gshd.companyfacts, { asOf: DAY, withdrawn: w });
  assert.deepEqual([o.status, o.quarters, o.years, o.balance, o.derived], ['withdrawn-by-issuer', [], [], [], {}]);
  assert.equal(series(gshd, '2026-11-08').status, 'ok');
  // Without the hold the periods alone would keep every figure of them out as well.
  const { hold, ...entry } = ENTRIES['0001726978-26-000072'];
  assert.ok(hold);
  const bare = series(gshd, DAY, { '0001726978-26-000072': entry });
  assert.deepEqual([bare.status, bare.quarters], ['withdrawn-by-issuer', []]);
});
test('a notice nobody has read, or an incomplete entry, holds the firm by itself', () => {
  const hold = (entries) => withdrawnStatements(aaon.submissions, { asOf: DAY, entries }).hold, good = ENTRIES[NOTICE], p = good.periods[0];
  assert.equal(hold({}), 'notice-not-read');
  assert.equal(hold({ [NOTICE]: good }), null);
  assert.deepEqual([series(aaon, DAY, {}).status, series(aaon, DAY, {}).quarters], ['withdrawn-by-issuer', []], 'and no figure of it is left');
  for (const bad of [{ cik: '0000000001' }, { filed: '2026-11-10' }, { periods: [] }, { periods: undefined }, { periods: [{ ...p, end: '2026-13-31' }] }, { periods: [{ ...p, end: '2026-12-31' }] }, { periods: [{ ...p, kind: 'month' }] }, { periods: [{ ...p, correctedTotals: true }] }, { periods: [{ ...p, correctedTotals: 'As Previously Reported' }] }, { periods: [{ ...p, clearedBy: null, correctedTotals: 'As Restated' }] }, { periods: [{ ...p, clearedBy: undefined }] }, { periods: [{ ...p, clearedBy: 'later' }] }])
    assert.equal(hold({ [NOTICE]: { ...good, ...bad } }), 'entry-incomplete', JSON.stringify(bad));
  assert.equal(withdrawnStatements(known([['8-K/A', '2026-12-01', '2026-11-30', '4.02,9.01', 'n']]), { asOf: DAY }).hold, 'notice-not-read', 'an amended notice counts too');
  assert.equal(withdrawnStatements(known([['8-K', '2026-12-01', '2026-11-30', '4.01,9.01', 'n']]), { asOf: DAY }).hold, null, 'a change of auditor is no notice');
  assert.equal(withdrawnStatements(null, { asOf: DAY }).hold, 'no-filing-list');
  assert.throws(() => withdrawnStatements(aaon.submissions, {}), /data day/);
});
test('only a 10-K or 10-Q filed since the notice that reaches the period clears it', () => {
  const A = '0000000007-26-000002', entry = { n: { cik: '0000000007', filed: '2026-05-01', periods: [{ end: '2026-03-31', kind: 'quarter', clearedBy: A }] } };
  const from = (form, filed, end) => withdrawnStatements(known([['8-K', '2026-05-01', '2026-04-30', '4.02', 'n'], [form, filed, end, '', A]]), { asOf: DAY, entries: entry }).rules[0].from;
  assert.equal(from('10-Q/A', '2026-05-01', '2026-03-31'), '2026-05-01', 'the same day counts');
  assert.equal(from('10-K', '2026-08-01', '2026-06-30'), '2026-08-01');
  assert.equal(from('10-Q', '2026-04-30', '2026-03-31'), null, 'filed before the notice');
  assert.equal(from('8-K', '2026-05-02', '2026-03-31'), null, 'no periodic report');
  assert.equal(from('10-K/A', '2026-05-02', '2025-12-31'), null, 'a report of an earlier period');
  assert.equal(from('10-Q/A', '2026-12-20', '2026-03-31'), null, 'not filed yet');
});
test('which figures a named period takes along', () => {
  const F = (start, end, filed = '2026-02-01') => ({ start, end, filed });
  const quarter = { from: '2026-05-01', end: '2025-06-30', kind: 'quarter' }, year = { ...quarter, end: '2025-12-31', kind: 'year' };
  const cut = (rule, ...facts) => facts.map((x) => withdrawnBy(rule, x));
  assert.deepEqual(cut(quarter, F('2025-04-01', '2025-06-30'), F('2025-01-01', '2025-06-30'), F('2025-01-01', '2025-09-30'), F(undefined, '2025-06-28')), [true, true, true, true]);
  assert.deepEqual(cut(quarter, F('2025-01-01', '2025-03-31'), F('2025-07-01', '2025-09-30'), F(undefined, '2025-03-31'), F(undefined, '2025-09-30'), F('2025-04-01', '2025-06-30', '2026-05-01')), [false, false, false, false, false]);
  assert.deepEqual(cut(year, F('2025-01-01', '2025-12-31'), F('2025-01-01', '2025-03-31'), F(undefined, '2025-06-30'), F(undefined, '2025-12-31')), [true, true, true, true]);
  assert.deepEqual(cut(year, F('2024-01-01', '2024-12-31'), F('2026-01-01', '2026-03-31'), F(undefined, '2024-12-31')), [false, false, false]);
  assert.equal(withdrawnBy({ ...quarter, from: null }, F('2025-04-01', '2025-06-30', '2026-12-01')), true, 'no correction yet: no filing counts');
});
test('a notice from before June 2025 that is not in the list drops only what no later report prints again', () => {
  const w = withdrawnStatements(known([['8-K', '2021-05-12', '2021-05-11', '4.02', 'n']]), { asOf: DAY }), old = { start: '2020-01-01', end: '2020-12-31', filed: '2021-03-01' };
  assert.deepEqual([w.hold, w.rules], [null, [{ notice: 'n', from: '2021-05-12' }]]);
  assert.equal(withdrawnBy(w.rules[0], old, [old]), true);
  assert.equal(withdrawnBy(w.rules[0], old, [old, { ...old, filed: '2022-03-01' }]), false, 'both versions stay and are compared as elsewhere');
  assert.equal(withdrawnBy(w.rules[0], { ...old, filed: '2021-05-12' }, []), false);
});
test('the committed list: complete entries, each period once, and a hold wherever a correction is missing', () => {
  assert.ok(Object.keys(ENTRIES).length >= 19);
  for (const [accn, e] of Object.entries(ENTRIES)) {
    const w = withdrawnStatements(known([['8-K', e.filed, e.filed, '4.02', accn]], e.cik), { asOf: DAY, entries: ENTRIES });
    assert.equal(w.notices[0].state, e.hold ? 'correction-outstanding' : 'read', accn);
    assert.equal(new Set(e.periods.map((p) => p.end + p.kind)).size, e.periods.length, accn);
    if (e.periods.some((p) => p.clearedBy === null)) assert.ok(e.hold, accn);
  }
});
