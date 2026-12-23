'use strict';
/**
 * The all-time high rises from finished sessions only (23.12.2026), the display never stands above or below it wrongly,
 * and the one-time repair of the old highs is idempotent. Run: node tests/ath-finished-sessions.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../lib/price-history-store.js');
const upd = require('../scripts/update-ath-state.js');
const { seedEntry, fetchMax } = require('../scripts/backfill-prices-max.js');
const { exchangeLocalDate } = require('../pull-historical-prices.js');

const bar = (date, close) => ({ date, close });
const ENTRY = Object.freeze({ ath: 100, athDate: '2026-11-02', refDate: '2026-11-02', refClose: 100, lastClose: 99, lastDate: '2026-12-22',
  needsReseed: false, seededAt: '2026-11-23' });
const PAST = [bar('2026-11-02', 100), bar('2026-12-22', 99)];
const run = (entry, bars, runDay, fetched = true, laterBars = 0) => upd.advanceEntry(entry, [...PAST, ...bars], { runDay, fetched, laterBars });

test('an intraday spike is not a high: the next run reads the lower close', () => {
  const during = run(ENTRY, [bar('2026-12-23', 104)], '2026-12-23');
  assert.deepEqual([during.ath, during.athDate, during.lastClose], [100, '2026-11-02', 104]);
  assert.deepEqual(upd.displayFor(during), { distancePct: 0, athDate: '2026-12-23', monthsAgo: 0, lastDate: '2026-12-23' });
  const after = run(during, [bar('2026-12-23', 97)], '2026-12-24');
  assert.deepEqual([after.ath, after.athDate], [100, '2026-11-02']);
  assert.equal(upd.displayFor(after).distancePct, -3);
});

test('a real new high counts from the next run on, with its final close and day', () => {
  const during = run(ENTRY, [bar('2026-12-23', 104)], '2026-12-23');
  const after = run(during, [bar('2026-12-23', 103), bar('2026-12-24', 101)], '2026-12-24');
  assert.deepEqual([after.ath, after.athDate], [103, '2026-12-23']);
  assert.equal(upd.displayFor(after).distancePct, -1.9);
});

test('evening manual run, a second run on the same day and a skipped run day', () => {
  let e = run(ENTRY, [bar('2026-12-23', 104)], '2026-12-23');
  e = run(e, [bar('2026-12-23', 105)], '2026-12-23');
  assert.equal(e.ath, 100);
  // No run on the 24th and 25th: the Saturday run reads both finished days.
  e = run(e, [bar('2026-12-23', 103), bar('2026-12-24', 102)], '2026-12-26');
  assert.deepEqual([e.ath, e.athDate], [103, '2026-12-23']);
});

test('time zones: no bar counts before its session has ended', () => {
  // [exchange, UTC offset in hours, session end as UTC hour of the bar's own day]
  for (const [name, offset, open, end] of [['Auckland', 13, -3, 3.75], ['Tokyo', 9, 0, 6.5], ['Mumbai', 5.5, 3.75, 10], ['Frankfurt', 1, 8, 16.5],
    ['New York', -5, 14.5, 21], ['Santiago', -3, 12.5, 20], ['Sao Paulo', -3, 13, 21]]) {
    const midnight = Date.parse('2026-12-23T00:00:00Z');
    const date = exchangeLocalDate(new Date(midnight + open * 3600e3), offset * 3600);
    assert.equal(date, '2026-12-23', name);
    for (let h = Math.floor(open); h <= 30; h++) {
      const runDay = new Date(midnight + h * 3600e3).toISOString().slice(0, 10);
      const counted = upd.finishedBars([bar(date, 1)], { runDay, fetched: true }).length === 1;
      assert.ok(!counted || h >= end, `${name}: counted at UTC hour ${h}, session ends at ${end}`);
      if (h >= 24) assert.ok(counted, `${name}: the next run day reads the bar`);
    }
  }
  assert.throws(() => upd.finishedBars([bar('2026-12-23', 1)], { fetched: true }), /run day/);
});

test('a bar kept by a failed fetch stays out until a later bar proves a new fetch', () => {
  const stuck = run(ENTRY, [bar('2026-12-23', 104)], '2026-12-24', false);
  assert.equal(stuck.ath, 100);
  assert.equal(run(stuck, [bar('2026-12-23', 104)], '2027-02-01', false).ath, 100);
  assert.equal(run(stuck, [bar('2026-12-23', 103), bar('2026-12-24', 90)], '2026-12-24', false).ath, 103);
});

test('Santiago closes count only after five later bars', () => {
  const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08'].map((d, i) => bar(d, i ? 90 : 105));
  assert.equal(upd.finishedBars(days, { runDay: '2026-12-09', fetched: true, laterBars: upd.SANTIAGO_LATER_BARS }).length, 1);
  assert.equal(upd.finishedBars(days.slice(0, 5), { runDay: '2026-12-09', fetched: true, laterBars: upd.SANTIAGO_LATER_BARS }).length, 0);
});

test('the split watcher works as before and wins over a new high', () => {
  const e = upd.advanceEntry(ENTRY, [bar('2026-11-02', 50), bar('2026-12-22', 104)], { runDay: '2026-12-23', fetched: true });
  assert.deepEqual([e.needsReseed, e.ath], [true, 100]);
  assert.equal(upd.athReasonFor(e), 'reseed-needed');
});

test('unadjusted bars from before a split do not raise a high seeded after it', () => {
  const crwd = { ath: 278.86, athDate: '2026-10-06', needsReseed: false, seededAt: '2026-11-23' };
  const bars = [bar('2025-06-03', 488.76), bar('2025-06-06', 468.41), bar('2025-06-09', 116.1), bar('2026-10-06', 278.86), bar('2026-12-21', 256.12)];
  assert.equal(upd.advanceEntry(crwd, bars, { runDay: '2026-12-23', fetched: true }).ath, 278.86);
  // Without such a fall the store knows more than a short seed (ACCV), and a crash after the seed keeps the high before it.
  assert.equal(upd.advanceEntry({ ...crwd, ath: 16.72 }, [bar('2026-09-30', 17.95), bar('2026-12-21', 14.2)], { runDay: '2026-12-23', fetched: true }).ath, 17.95);
  assert.equal(run(ENTRY, [bar('2026-12-23', 120), bar('2026-12-24', 60)], '2026-12-28').ath, 120);
});

test('a price in the wrong unit empties the display instead of setting a high', () => {
  const price = run(ENTRY, [bar('2026-12-23', 1e9)], '2026-12-23');
  assert.deepEqual([price.needsReseed, price.ath, upd.displayFor(price)], [true, 100, null]);
  const close = run(ENTRY, [bar('2026-12-23', 1e9), bar('2026-12-24', 99)], '2026-12-25');
  assert.deepEqual([close.needsReseed, close.ath], [true, 100]);
});

test('the distance is never positive and the high never older than a higher price', () => {
  for (const last of [50, 99.96, 100, 100.04, 130]) {
    const d = upd.displayFor({ ...ENTRY, lastClose: last });
    assert.ok(d.distancePct <= 0);
    assert.equal(d.athDate, last > 100 ? '2026-12-22' : '2026-11-02');
    assert.equal(upd.athReasonFor({ ...ENTRY, lastClose: last }), null);
  }
});

const base = (entries) => ({ day: '2026-12-23', entries });
test('repair: wrong high back to the base, then finished closes only; the second run changes nothing', () => {
  const state = { entries: { A: { ...ENTRY, ath: 104, athDate: '2026-12-08' }, SPLIT: { ...ENTRY, ath: 104, needsReseed: true },
    NEWSEED: { ...ENTRY, ath: 104, seededAt: '2027-01-05' }, OTHER: { ...ENTRY, ath: 104 } } };
  const files = { b: base({ A: [100, '2026-11-02', '2026-11-23'], SPLIT: [100, '2026-11-02', '2026-11-23'], NEWSEED: [100, '2026-11-02', '2026-11-23'] }) };
  const history = { A: [...PAST, bar('2026-12-23', 101), bar('2026-12-24', 99)] };
  const once = (raw) => {
    let out = null;
    upd.runUpdateAthState('state.json', 'prices', { existsSync: () => true, readFileSync: () => raw, loadHistory: () => history,
      loadFetched: () => new Set(['A']), loadHighBase: () => files.b, writeFileAtomic: (f, c) => { out = c; }, today: () => '2026-12-25', log() {} });
    return out;
  };
  const first = once(JSON.stringify(state));
  const e = JSON.parse(first);
  assert.deepEqual([e.entries.A.ath, e.entries.A.athDate, e.highBase], [101, '2026-12-23', '2026-12-23']);
  assert.deepEqual([e.entries.SPLIT.ath, e.entries.NEWSEED.ath, e.entries.OTHER.ath], [104, 104, 104]);
  assert.equal(once(first), first);
  // After the mark a dividend lowers the stored closes; the high of the raise day stays.
  history.A = history.A.map((b) => bar(b.date, b.close * 0.98));
  assert.equal(JSON.parse(once(first)).entries.A.ath, 101);
  assert.throws(() => upd.applyHighBase({ entries: {} }, { entries: {} }), /malformed/);
});

test('a dividend-adjusted entry is not taken for a false high', () => {
  // High 100 set on its final close; a 3 % dividend later lowers the stored close of that day to 97.
  const e = upd.advanceEntry(ENTRY, [bar('2026-11-02', 97), bar('2026-12-22', 95)], { runDay: '2026-12-23', fetched: true });
  assert.deepEqual([e.ath, e.athDate, e.needsReseed], [100, '2026-11-02', false]);
});

test('the committed base: complete form, and KLAC, CRWD, YOU carry their checked highs', () => {
  const b = upd.loadHighBase();
  assert.equal(b.day, '2026-12-23');
  const list = Object.entries(b.entries);
  assert.equal(list.length, 2957);
  for (const [t, [ath, athDate, seededAt]] of list) {
    assert.ok(Number.isFinite(ath) && ath > 0 && /^\d{4}-\d\d-\d\d$/.test(athDate) && /^\d{4}-\d\d-\d\d$/.test(seededAt) && athDate < '2026-12-23', t);
  }
  assert.deepEqual(['KLAC', 'CRWD', 'YOU'].map((t) => [Math.round(b.entries[t][0] * 100) / 100, b.entries[t][1]]),
    [[301.71, '2026-06-30'], [278.86, '2026-10-06'], [62.18, '2026-05-26']]);
});

test('the runner takes the fetched tickers from the daily price file and the earlier frozen run day', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ath-day-'));
  const prices = path.join(dir, 'prices'), stateFile = path.join(dir, 'ath-state.json');
  store.saveAll(prices, { A: [...PAST, bar('2026-12-23', 103)], B: [...PAST, bar('2026-12-23', 103)], 'C.SN': [...PAST, bar('2026-12-23', 103)] });
  fs.writeFileSync(path.join(prices, '2026-12-24.json'), JSON.stringify({ A: { pulledOn: '2026-12-24' }, B: { pulledOn: '2026-12-23' }, 'C.SN': { pulledOn: '2026-12-24' } }));
  const athOf = (frozen) => {
    fs.writeFileSync(stateFile, JSON.stringify({ highBase: '2026-12-23', entries: { A: ENTRY, B: ENTRY, 'C.SN': ENTRY } }));
    const keep = process.env.RUN_DATE_UTC;
    if (frozen) process.env.RUN_DATE_UTC = frozen; else delete process.env.RUN_DATE_UTC;
    const logs = [];
    try { upd.runUpdateAthState(stateFile, prices, { today: () => '2026-12-24', log: (l) => logs.push(l) }); }
    finally { if (keep === undefined) delete process.env.RUN_DATE_UTC; else process.env.RUN_DATE_UTC = keep; }
    const { entries } = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    return { aths: ['A', 'B', 'C.SN'].map((t) => entries[t].ath), warned: logs.some((l) => l.startsWith('::warning::')) };
  };
  assert.deepEqual(athOf(null), { aths: [103, 100, 100], warned: false });
  assert.deepEqual(athOf('2026-12-23'), { aths: [100, 100, 100], warned: true }); // started before midnight, no file of that day here
  assert.deepEqual(athOf('2026-12-31'), { aths: [103, 100, 100], warned: false }); // a later value never moves the day forward
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the seed pull dates a running Sydney session with its own day, not the UTC day before', async () => {
  // 23.12.2026 10:00 in Sydney (UTC+11) is 22.12. 23:00 UTC.
  const client = { chart: async () => ({ meta: { gmtoffset: 11 * 3600 }, quotes: [{ date: new Date('2026-12-22T23:00:00Z'), adjclose: 5 }] }) };
  assert.deepEqual(await fetchMax('X.AX', client), [bar('2026-12-23', 5)]);
});

test('a seed takes no high from its own, possibly unfinished day', () => {
  const e = seedEntry([bar('2026-11-19', 90), bar('2026-11-20', 95), bar('2026-11-23', 99)], '2026-11-23');
  assert.deepEqual([e.ath, e.athDate, e.lastClose], [95, '2026-11-20', 99]);
  assert.equal(seedEntry([bar('2026-11-23', 99), bar('2026-11-24', 98)], '2026-11-23'), null);
});
