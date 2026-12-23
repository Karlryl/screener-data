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

test('bars from before the seed day never raise the high, the seed day itself and later ones do', () => {
  const seeded = { ath: 278.86, athDate: '2026-10-06', needsReseed: false, seededAt: '2026-11-23' };
  const high = (entry, ...bars) => upd.advanceEntry(entry, bars, { runDay: '2026-12-23', fetched: true }).ath;
  // CRWD: not adjusted for the split. 8955.T: not adjusted for later dividends. The day before the seed: read by the seed.
  assert.equal(high(seeded, bar('2025-06-03', 488.76), bar('2025-06-09', 116.1), bar('2026-10-06', 278.86), bar('2026-12-21', 256.12)), 278.86);
  assert.equal(high({ ...seeded, ath: 105987 }, bar('2026-01-16', 108400), bar('2026-12-21', 95000)), 105987);
  assert.equal(high(seeded, bar('2026-11-22', 279), bar('2026-12-21', 256.12)), 278.86);
  assert.equal(high(seeded, bar('2026-11-23', 279), bar('2026-12-21', 256.12)), 279);
  // A crash after the seed keeps the high before it. Without a seed day every bar counts.
  assert.equal(run(ENTRY, [bar('2026-12-23', 120), bar('2026-12-24', 60)], '2026-12-28').ath, 120);
  for (const seededAt of [undefined, null, 'x']) assert.equal(high({ ...seeded, seededAt }, bar('2026-11-20', 279), bar('2026-12-21', 256.12)), 279);
});

test('the limit is three times the high, for a finished close and for the newest price', () => {
  for (const [close, reseed] of [[300, false], [300.01, true]]) {
    const finished = run(ENTRY, [bar('2026-12-23', close), bar('2026-12-24', 99)], '2026-12-25');
    assert.deepEqual([finished.needsReseed, finished.ath], [reseed, reseed ? 100 : 300]);
    assert.equal(run(ENTRY, [bar('2026-12-23', close)], '2026-12-23').needsReseed, reseed);
  }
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
  for (const bad of [[0, '2026-11-02', '2026-11-23'], ['1', '2026-11-02', '2026-11-23'], [100, null, '2026-11-23']]) {
    assert.throws(() => upd.applyHighBase({ entries: { A: ENTRY } }, base({ A: bad })), /entry malformed: A/);
  }
});

test('repair: a high that cannot be proven waits for a reseed and shows nothing', () => {
  const state = { entries: { A: { ...ENTRY, ath: 791, athDate: '2026-12-21' } } };
  assert.equal(upd.applyHighBase(state, base({ A: [null, null, '2026-11-23'] })), 1);
  const e = run(state.entries.A, [bar('2026-12-23', 99)], '2026-12-24');
  assert.deepEqual([e.needsReseed, upd.displayFor(e), upd.athReasonFor(e)], [true, null, 'reseed-needed']);
});

test('the runner warns when the base file is missing, and only until the repair has run', () => {
  const logs = (highBase) => {
    const out = [];
    upd.runUpdateAthState('state.json', 'prices', { existsSync: () => true, readFileSync: () => JSON.stringify({ highBase, entries: { A: ENTRY } }),
      loadHistory: () => ({ A: PAST }), loadFetched: () => new Set(['A']), loadHighBase: () => null, writeFileAtomic() {}, today: () => '2026-12-25', log: (l) => out.push(l) });
    return out.filter((l) => l.startsWith('::warning::')).length;
  };
  assert.deepEqual([logs(undefined), logs('2026-12-23')], [1, 0]);
});

test('a dividend-adjusted entry is not taken for a false high', () => {
  // High 100 set on its final close; a 3 % dividend later lowers the stored close of that day to 97.
  const e = upd.advanceEntry(ENTRY, [bar('2026-11-02', 97), bar('2026-12-22', 95)], { runDay: '2026-12-23', fetched: true });
  assert.deepEqual([e.ath, e.athDate, e.needsReseed], [100, '2026-11-02', false]);
});

test('the committed base: complete form, and the corrected highs of the known cases', () => {
  const b = upd.loadHighBase();
  assert.equal(b.day, '2026-12-23');
  const list = Object.entries(b.entries);
  assert.equal(list.length, 2957);
  assert.deepEqual(list.filter(([, e]) => e[0] === null).map(([t]) => t).sort(), ['CORD.L', 'OCI.L']);
  for (const [t, [ath, athDate, seededAt]] of list) {
    if (ath === null) continue;
    assert.ok(Number.isFinite(ath) && ath > 0 && /^\d{4}-\d\d-\d\d$/.test(athDate) && /^\d{4}-\d\d-\d\d$/.test(seededAt) && athDate < '2026-12-23', t);
  }
  const known = { KLAC: [301.71, '2026-06-30'], CRWD: [278.86, '2026-10-06'], YOU: [62.18, '2026-05-26'], 'RF.PA': [75.7, '2024-05-15'],
    '300628.SZ': [56.23, '2021-07-15'], 'INDIAMART.NS': [4591.75, '2021-02-05'], '8955.T': [105987.23, '2026-01-16'], ACCV: [17.95, '2026-09-30'],
    'KNEBV.HE': [62.1, '2026-02-27'] };
  for (const [t, want] of Object.entries(known)) assert.deepEqual([Math.round(b.entries[t][0] * 100) / 100, b.entries[t][1]], want, t);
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

test('a seed drops impossible closes, keeps real spikes and refuses an unadjusted first day', () => {
  const day = (i) => '2026-01-' + String(i + 1).padStart(2, '0');
  const seed = (...closes) => { const e = seedEntry(closes.map((c, i) => bar(day(i), c)), '2026-11-23', () => {}); return e && e.ath; };
  assert.equal(seed(30.29, 30.41, 304.1, 304.1, 31.1, 75.7, 50), 75.7); // RF.PA, two days at ten times
  assert.equal(seed(2327.9, 2344.8, 4675.6, 2281.3, 4591.8, 4400), 4591.8); // INDIAMART.NS, one Saturday at twice
  assert.equal(seed(490, 498, 791, 498, 576, 498), 576); // OCI.L
  assert.equal(seed(100, 160, 160, 160, 104), 104); // three days
  assert.equal(seed(100, 160, 160, 160, 160, 104), 160); // four days are a price level
  assert.equal(seed(100, 149, 100), 149); // below 1.5 times
  assert.equal(seed(100, 151, 100), 100);
  assert.equal(seed(11.9, 11.63, 36.5, 19.71, 12.25), 36.5); // GRND, a real spike does not return to the level before
  assert.equal(seed(100, 160, 106), 160);
  assert.equal(seed(101.17, 6.62, 7.29, 56.9), null); // 300628.SZ, first trading day not adjusted
  assert.equal(seed(300, 100, 90), 300); // up to three times is a first day like any other
});

test('the seeding guard reports every dropped close and every refusal with day, value and neighbours', () => {
  const lines = (...bars) => { const out = []; seedEntry(bars, '2026-11-23', (l) => out.push(l)); return out; };
  assert.deepEqual(lines(bar('2026-01-01', 30), bar('2026-01-02', 304), bar('2026-01-05', 305), bar('2026-01-06', 31), bar('2026-01-07', 32)), [
    'dropped impossible close 2026-01-02 close 304 (before 30 on 2026-01-01, after 31 on 2026-01-06)',
    'dropped impossible close 2026-01-05 close 305 (before 30 on 2026-01-01, after 31 on 2026-01-06)']);
  assert.deepEqual(lines(bar('2017-03-17', 101), bar('2017-03-20', 6.6)), ['seed refused: first day 2017-03-17 close 101, next 6.6 on 2017-03-20']);
  assert.deepEqual(lines(bar('2026-11-23', 99), bar('2026-11-24', 98)), ['seed refused: no bar before the seed day 2026-11-23']);
  assert.deepEqual(lines(bar('2026-11-20', 99)), ['seed refused: 1 usable bar(s)']);
  assert.deepEqual(lines(bar('2026-11-19', 99), bar('2026-11-20', 98)), []);
});
