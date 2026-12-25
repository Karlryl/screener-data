'use strict';
/**
 * The all-time high rises only from finished sessions that this run's fetch delivered, stands on today's price basis,
 * and is empty instead of guessed when its basis or its highest close is not proven (23.12.2026).
 * Run: node tests/ath-finished-sessions.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const store = require('../lib/price-history-store.js');
const rules = require('../lib/ath-closes.js');
const upd = require('../scripts/update-ath-state.js');
const { seedEntry, fetchMax, pendingTickers } = require('../scripts/backfill-prices-max.js');
const { exchangeLocalDate, fetchAndMergeSeries } = require('../pull-historical-prices.js');
const { mergeAusschnitte } = require('../scripts/merge-price-shards.js');

const bar = (date, close) => ({ date, close });
const ANCHORS = { '2026-11-02': 100, '2026-11-10': 95, '2026-12-01': 96, '2026-12-08': 97, '2026-12-15': 98 };
const ENTRY = Object.freeze({ ath: 100, athDate: '2026-11-02', anchors: ANCHORS, lastClose: 99, lastDate: '2026-12-22', needsReseed: false, seededAt: '2026-11-23' });
const past = (f = 1) => [...Object.entries(ANCHORS).map(([d, c]) => bar(d, c * f)), bar('2026-12-22', 99 * f)];
const FROM = '2025-11-18'; // a full fetch
const run = (entry, bars, runDay, opts = {}) => upd.advanceEntry(entry, [...past(), ...bars], { runDay, from: FROM, ...opts });
const quote = (iso, adjclose, close = adjclose) => ({ date: new Date(iso + 'T15:00:00Z'), adjclose, close });
const chart = (...quotes) => async () => ({ meta: { gmtoffset: 0, currency: 'USD' }, quotes });
const near = (a, b) => assert.ok(Math.abs(a / b - 1) < 1e-9, `${a} is not ${b}`);

test('an intraday spike is not a high: the next run reads the lower close', () => {
  const during = run(ENTRY, [bar('2026-12-23', 104)], '2026-12-23');
  assert.deepEqual([during.ath, during.athDate, during.lastClose], [100, '2026-11-02', 104]);
  assert.deepEqual(upd.displayFor(during), { distancePct: 0, athDate: '2026-12-23', monthsAgo: 0, lastDate: '2026-12-23', provisional: true });
  const after = run(during, [bar('2026-12-23', 97)], '2026-12-24');
  assert.deepEqual([after.ath, after.athDate], [100, '2026-11-02']);
  assert.deepEqual(upd.displayFor(after), { distancePct: -3, athDate: '2026-11-02', monthsAgo: 2, lastDate: '2026-12-23' });
});

test('a real new high counts from the next run on, with its final close and day', () => {
  const during = run(ENTRY, [bar('2026-12-23', 104)], '2026-12-23');
  const after = run(during, [bar('2026-12-23', 103), bar('2026-12-24', 101)], '2026-12-24');
  assert.deepEqual([after.ath, after.athDate], [103, '2026-12-23']);
  assert.equal(upd.displayFor(after).distancePct, -1.9);
  assert.equal('provisional' in upd.displayFor(run(during, [bar('2026-12-23', 103)], '2026-12-24')), false); // at the proven high
});

test('evening manual run, a second run on the same day and a skipped run day', () => {
  let e = run(ENTRY, [bar('2026-12-23', 104)], '2026-12-23');
  e = run(e, [bar('2026-12-23', 105)], '2026-12-23');
  assert.equal(e.ath, 100);
  // No run on the 24th and 25th: the Saturday run reads both finished days.
  e = run(e, [bar('2026-12-23', 103), bar('2026-12-24', 102)], '2026-12-26');
  assert.deepEqual([e.ath, e.athDate], [103, '2026-12-23']);
  assert.deepEqual(run(e, [bar('2026-12-23', 103), bar('2026-12-24', 102)], '2026-12-26'), e);
});

test('time zones: no bar counts before its session has ended', () => {
  // [exchange, UTC offset in hours, session open and end as UTC hour of the bar's own day]
  for (const [name, offset, open, end] of [['Auckland', 13, -3, 3.75], ['Tokyo', 9, 0, 6.5], ['Mumbai', 5.5, 3.75, 10], ['Frankfurt', 1, 8, 16.5],
    ['New York', -5, 14.5, 21], ['Santiago', -3, 12.5, 20], ['Sao Paulo', -3, 13, 21]]) {
    const midnight = Date.parse('2026-12-23T00:00:00Z');
    const date = exchangeLocalDate(new Date(midnight + open * 3600e3), offset * 3600);
    assert.equal(date, '2026-12-23', name);
    for (let h = Math.floor(open); h <= 30; h++) {
      const runDay = new Date(midnight + h * 3600e3).toISOString().slice(0, 10);
      const counted = rules.finishedBars([bar(date, 1)], runDay).length === 1;
      assert.ok(!counted || h >= end, `${name}: counted at UTC hour ${h}, session ends at ${end}`);
      if (h >= 24) assert.ok(counted, `${name}: the next run day reads the bar`);
    }
  }
  assert.throws(() => rules.finishedBars([bar('2026-12-23', 1)]), /run day/);
  assert.throws(() => upd.advanceEntry(ENTRY, past(), { from: FROM }), /run day/);
});

test('a bar after the run day is neither high nor price nor date', () => {
  const e = run(ENTRY, [bar('2026-12-23', 98), bar('2026-12-24', 150), bar('2027-01-15', 150)], '2026-12-23');
  assert.deepEqual([e.ath, e.lastClose, e.lastDate], [100, 98, '2026-12-23']);
  assert.equal(upd.displayFor(e).distancePct, -2);
});

test('the pull reports the first delivered day and the merge step keeps it', async () => {
  const merged = await fetchAndMergeSeries('X', [...past(), bar('2026-12-23', 140)], chart(quote('2026-12-24', 90)));
  assert.deepEqual(merged.basis, { fetchedFrom: '2026-12-24' });
  assert.equal(merged.arr.length, 8); // the older bars are carried over
  const daily = mergeAusschnitte({ 0: { A: { close: 90, pulledOn: '2026-12-24', ...merged.basis } }, 1: {} }).merged;
  assert.equal(daily.A.fetchedFrom, '2026-12-24');
});

test('a whole pull: every row of the daily file names the first delivered day, and the updater finds it', () => {
  // Without the key no ticker counts as fetched and every high stands still.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ath-pull-'));
  try {
    const prices = path.join(dir, 'prices'), root = path.join(__dirname, '..');
    // Fake Yahoo client. The first SPY call fails, so SPY takes the second way, the dedicated benchmark pull.
    fs.writeFileSync(path.join(dir, 'yahoo.js'), `
      const Module = require('node:module'), load = Module._load;
      let spy = 0;
      class Yahoo { async chart(symbol) {
        if (symbol === 'SPY' && spy++ === 0) throw new Error('first call fails');
        // AAA: a listed 2:1 split that the older closes lack.
        const last = symbol === 'AAA' ? 5 : 10;
        const quotes = [['2026-12-21', 10], ['2026-12-22', 10], ['2026-12-23', last]].map(([d, c]) => ({ date: new Date(d + 'T15:00:00Z'), open: c, high: c, low: c, close: c, adjclose: c, volume: 1 }));
        const splits = symbol === 'AAA' ? [{ date: new Date('2026-12-23T15:00:00Z'), numerator: 2, denominator: 1, splitRatio: '2:1' }] : [];
        return { meta: { gmtoffset: 0, currency: 'USD', symbol }, quotes, events: { splits } };
      } }
      Module._load = function (name, ...rest) { return name === 'yahoo-finance2' ? { default: Yahoo } : load.call(this, name, ...rest); };`);
    fs.writeFileSync(path.join(dir, 'watchlist.json'), JSON.stringify({ stocks: [{ ticker: 'AAA', yahoo_symbol: 'AAA' }, { ticker: 'BBB.L', yahoo_symbol: 'BBB.L' }] }));
    const node = (...args) => spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', env: { ...process.env, RUN_DATE_UTC: '2026-12-24' } });
    const pull = node('-r', path.join(dir, 'yahoo.js'), 'pull-historical-prices.js', '--watchlist', path.join(dir, 'watchlist.json'), '--out', prices, '--rate-limit', '0', '--shard', '0/1');
    assert.match(pull.stdout, /SPY dedicated pull: 3 history entries/, pull.stdout + pull.stderr);
    // The merge step writes the file and then exits 1 for so few tickers.
    node('scripts/merge-price-shards.js', '--prices', prices, '--date', '2026-12-24', '--expected-shards', '1');
    const want = ['AAA', 'BBB.L', 'IWM', 'QQQ', 'SPY'].map((t) => [t, { from: '2026-12-21', doubts: t === 'AAA' ? [['2026-12-23', 0.5]] : [] }]);
    assert.deepEqual([...upd.fetchedFrom(prices, '2026-12-24')].sort(), want);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('F1: a partial fetch proves nothing by carried-over bars', async () => {
  // The unfinished 140 of 23.12. stays in the store because this fetch only delivers 24.12.
  const day1 = run(ENTRY, [bar('2026-12-23', 140)], '2026-12-23');
  const part = await fetchAndMergeSeries('X', [...past(), bar('2026-12-23', 140)], chart(quote('2026-12-24', 90)));
  const e = upd.advanceEntry(day1, part.arr, { runDay: '2026-12-25', from: part.basis.fetchedFrom });
  assert.deepEqual([e.ath, e.needsReseed, e.hold, upd.displayFor(e), upd.athReasonFor(e)], [100, false, 'basis-unproven', null, 'basis-unproven']);
  // The next full fetch heals it without a reseed.
  const full = await fetchAndMergeSeries('X', part.arr, chart(...past().map((b) => quote(b.date, b.close)), quote('2026-12-23', 97), quote('2026-12-24', 90)));
  const healed = upd.advanceEntry(e, full.arr, { runDay: '2026-12-26', from: full.basis.fetchedFrom });
  assert.deepEqual([healed.ath, healed.hold, upd.displayFor(healed).distancePct], [100, undefined, -10]);
});

test('F1: a partial fetch after a split shows nothing, a full one asks for a reseed', async () => {
  const part = await fetchAndMergeSeries('X', past(), chart(quote('2026-12-22', 45), quote('2026-12-23', 45)));
  const e = upd.advanceEntry(ENTRY, part.arr, { runDay: '2026-12-24', from: part.basis.fetchedFrom });
  assert.deepEqual([e.needsReseed, e.hold, upd.displayFor(e)], [false, 'basis-unproven', null]);
  const full = upd.advanceEntry(e, [...past(0.5), bar('2026-12-23', 45)], { runDay: '2026-12-24', from: FROM });
  assert.deepEqual([full.needsReseed, full.ath, upd.athReasonFor(full)], [true, 100, 'reseed-needed']);
});

test('not fetched in this run: the entry stays exactly as it was', () => {
  const e = upd.advanceEntry(ENTRY, [...past(), bar('2026-12-23', 140), bar('2026-12-24', 90)], { runDay: '2026-12-25', from: null });
  assert.deepEqual(e, ENTRY);
});

test('F2: a later dividend moves the high with the price', () => {
  const e = upd.advanceEntry(ENTRY, [...past(0.97), bar('2026-12-23', 87.3)], { runDay: '2026-12-24', from: FROM });
  near(e.ath, 97);
  assert.deepEqual([e.athDate, e.needsReseed, upd.displayFor(e).distancePct], ['2026-11-02', false, -10]);
  // A high from before the window moves by the factor of the anchor days, and the anchors move along: no second time.
  const old = { ...ENTRY, ath: 200, athDate: '2021-03-01' };
  const once = upd.advanceEntry(old, past(0.97), { runDay: '2026-12-24', from: FROM });
  near(once.ath, 194);
  assert.deepEqual(upd.advanceEntry(once, past(0.97), { runDay: '2026-12-24', from: FROM }), once);
  near(upd.advanceEntry(once, past(0.97 * 0.97), { runDay: '2027-03-24', from: FROM }).ath, 200 * 0.97 * 0.97);
});

test('F2: a dividend can make a later, lower close the high', () => {
  // COST: 1,113.74 on 16.11., ex-dividend 30 USD on 24.11., 1,105.04 on 04.12.
  const e = upd.advanceEntry(ENTRY, [...past(0.97), bar('2026-12-21', 98), bar('2026-12-23', 90)].sort((a, b) => (a.date < b.date ? -1 : 1)), { runDay: '2026-12-24', from: FROM });
  assert.deepEqual([e.ath, e.athDate], [98, '2026-12-21']);
});

test('F2: one revised anchor day never scales the high, it empties the display', () => {
  const bars = past().map((b) => (b.date === '2026-11-10' ? bar(b.date, b.close * 0.96) : b));
  const e = upd.advanceEntry({ ...ENTRY, ath: 200, athDate: '2021-03-01' }, bars, { runDay: '2026-12-24', from: FROM });
  assert.deepEqual([e.ath, e.hold, upd.displayFor(e)], [200, 'basis-unproven', null]);
  // The same when the vendor changes only the day of the high.
  const own = upd.advanceEntry(ENTRY, [...past().slice(1), bar('2026-11-02', 98)], { runDay: '2026-12-24', from: FROM });
  assert.equal(own.hold, 'basis-unproven');
});

test('F2: a revised close of a new high falls back to the high before it', () => {
  const e = run(ENTRY, [bar('2026-12-23', 104)], '2026-12-24');
  assert.deepEqual([e.ath, e.before], [104, [100, '2026-11-02']]);
  const revised = run(e, [bar('2026-12-23', 103), bar('2026-12-24', 101)], '2026-12-25');
  assert.deepEqual([revised.ath, revised.athDate, revised.hold], [103, '2026-12-23', undefined]);
  assert.deepEqual([run(e, [bar('2026-12-23', 98), bar('2026-12-24', 97)], '2026-12-25')].map((x) => [x.ath, x.athDate, x.before])[0], [100, '2026-11-02', undefined]);
  // The remembered high moves with later dividends too.
  const paid = upd.advanceEntry(e, [...past(0.97), bar('2026-12-23', 90)], { runDay: '2026-12-29', from: FROM });
  near(paid.ath, 97);
});

test('F2: fewer than three delivered anchor days prove nothing, a gap in one does', () => {
  const left = (n) => upd.advanceEntry(ENTRY, past().slice(5 - n), { runDay: '2026-12-24', from: past()[5 - n].date });
  assert.equal(left(2).hold, 'basis-unproven');
  assert.equal(left(3).hold, undefined);
  assert.equal(Object.keys(left(3).anchors).some((d) => d < '2026-12-01'), false); // the lost ones are replaced
});

test('F2: the split limit is 5 % in one step, several dividends together may pass it', () => {
  assert.equal(upd.advanceEntry(ENTRY, past(0.949), { runDay: '2026-12-24', from: FROM }).needsReseed, true);
  let e = ENTRY;
  for (const f of [0.97, 0.94, 0.91]) e = upd.advanceEntry(e, past(f), { runDay: '2026-12-24', from: FROM });
  assert.equal(e.needsReseed, false);
  near(e.ath, 91);
});

const days = (n, end = '2026-12-22') => Array.from({ length: n }, (_, i) => new Date(Date.parse(end) - (n - 1 - i) * 86400e3).toISOString().slice(0, 10));
test('anchor days are renewed before they leave the window', () => {
  const all = days(700, '2027-12-22');
  const series = all.map((d, i) => bar(d, 50 + (i % 7)));
  let e = { ath: 200, athDate: '2020-01-02', anchors: rules.pickAnchors(series.slice(0, 275)), needsReseed: false, seededAt: '2026-10-01' };
  const seen = new Set();
  for (let end = 276; end <= 700; end++) {
    const window = series.slice(end - 275, end);
    e = upd.advanceEntry(e, window, { runDay: '2028-01-01', from: window[0].date });
    assert.equal(e.hold, undefined, 'day ' + end);
    assert.equal(Object.keys(e.anchors).length, 5);
    seen.add(JSON.stringify(e.anchors));
  }
  assert.ok(seen.size > 3 && seen.size < 20, `${seen.size} anchor sets in 425 days: renewed, but not every day`);
});

test('anchor days are weekdays: the daily pull drops weekend bars', () => {
  const riyadh = days(300).filter((d) => ![5, 6].includes(new Date(d).getUTCDay())).map((d) => bar(d, 10));
  const picked = Object.keys(rules.pickAnchors(riyadh));
  assert.equal(picked.length, 5);
  assert.ok(picked.every((d) => new Date(d).getUTCDay() !== 0));
});

test('F5: a bar from before the seed day counts as soon as a fetch delivers it, a leftover never does', () => {
  const e = { ...ENTRY, athDate: '2026-11-20', ath: 98 };
  const own = bar('2026-11-20', 98);
  const bars = [bar('2026-11-05', 120), own, ...past().map((b) => (b.date === '2026-11-02' ? bar(b.date, 97) : b))];
  const entry = { ...e, anchors: { ...ANCHORS, '2026-11-02': 97 } };
  assert.deepEqual([upd.advanceEntry(entry, bars, { runDay: '2026-12-24', from: '2026-11-01' })].map((x) => [x.ath, x.athDate])[0], [120, '2026-11-05']);
  // CRWD: 488.76 of June 2025 was never adjusted for the split, it lies before the first delivered day.
  const left = upd.advanceEntry(entry, [bar('2025-06-03', 180), own, ...past().map((b) => (b.date === '2026-11-02' ? bar(b.date, 97) : b))], { runDay: '2026-12-24', from: '2025-11-18' });
  assert.deepEqual([left.ath, left.athDate], [99, '2026-12-22']);
});

test('Santiago closes count only after five later bars, daily and in the seed', () => {
  const chile = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08'].map((d, i) => bar(d, i ? 90 : 105));
  assert.equal(rules.laterBarsFor('CHILE.SN'), 5);
  assert.equal(rules.laterBarsFor('AAPL'), 0);
  assert.equal(rules.finishedBars(chile, '2026-12-09', 5).length, 1);
  assert.equal(rules.finishedBars(chile.slice(0, 5), '2026-12-09', 5).length, 0);
  const closes = days(20).map((d, i) => bar(d, i === 15 ? 120 : 100));
  const seed = (ticker) => seedEntry(closes, '2026-12-23', () => {}, { ticker, refuted: {} });
  assert.deepEqual([seed('X').ath, seed('X.SN').ath], [120, 100]);
  const sn = (runDay, bars) => run(ENTRY, bars, runDay, { ticker: 'X.SN' }).ath;
  assert.equal(sn('2026-12-28', [bar('2026-12-23', 104), bar('2026-12-24', 99)]), 100);
});

test('the limit is three times the high, for a finished close and for the newest price; it ends with the data error', () => {
  for (const [close, hold] of [[148, undefined], [300.01, 'suspicious-close'], [1e9, 'suspicious-close']]) {
    const finished = run(ENTRY, [bar('2026-12-23', close), bar('2026-12-24', 99)], '2026-12-25');
    assert.deepEqual([finished.hold, finished.ath, finished.needsReseed], [hold, hold ? 100 : 148, false]);
    const price = run(ENTRY, [bar('2026-12-23', close)], '2026-12-23');
    assert.deepEqual([price.hold, price.ath, upd.displayFor(price) === null], [hold, 100, !!hold]);
    assert.equal(upd.displayFor(run(price, [bar('2026-12-23', 98)], '2026-12-24')).distancePct, -2);
  }
  // Where the spike rule sees a price level: four days in the wrong unit, and Santiago days that do not count yet.
  const four = ['2026-12-23', '2026-12-24', '2026-12-28', '2026-12-29'];
  assert.deepEqual([run(ENTRY, four.map((d) => bar(d, 400)), '2026-12-30')].map((e) => [e.hold, e.ath])[0], ['suspicious-close', 100]);
  assert.equal(run(ENTRY, four.map((d, i) => bar(d, [140, 200, 290, 310][i])), '2026-12-30', { ticker: 'X.SN' }).hold, 'suspicious-close');
  assert.equal(run(ENTRY, four.map((d, i) => bar(d, [140, 200, 280, 290][i])), '2026-12-30', { ticker: 'X.SN' }).hold, undefined);
});

test('F3: a suspicious close empties the display and is never replaced by the next lower high', () => {
  const spike = [bar('2026-12-23', 160), bar('2026-12-24', 101), bar('2026-12-28', 99)];
  const e = run(ENTRY, spike, '2026-12-29');
  assert.deepEqual([e.hold, e.holdDate, e.ath, upd.displayFor(e), upd.athReasonFor(e)], ['suspicious-close', '2026-12-23', 100, null, 'suspicious-close']);
  // A jump at the end of the series waits for a fourth bar on the new level.
  const jump = ['2026-12-23', '2026-12-24', '2026-12-28', '2026-12-29'].map((d) => bar(d, 160));
  assert.equal(run(ENTRY, jump.slice(0, 3), '2026-12-29').hold, 'suspicious-close');
  assert.deepEqual([run(e, jump, '2026-12-30').hold, run(e, jump, '2026-12-30').ath], [undefined, 160]);
  // The vendor corrects it: shown again. It leaves the window undecided: still empty.
  assert.equal(run(e, [bar('2026-12-23', 98)], '2026-12-29').hold, undefined);
  const gone = upd.advanceEntry({ ...e, holdDate: '2026-10-30' }, past(), { runDay: '2026-12-29', from: '2026-11-02' });
  assert.equal(gone.hold, 'suspicious-close');
  // Below the high it does not matter.
  assert.equal(run({ ...ENTRY, ath: 170, athDate: '2021-01-04' }, spike, '2026-12-29').hold, undefined);
});

test('F3: which closes are suspicious', () => {
  const at = (i, ...closes) => rules.isSuspicious(closes.map((c, k) => bar(days(closes.length)[k], c)), i);
  assert.equal(at(1, 100, 160, 100), true);
  assert.equal(at(2, 30.29, 30.41, 304.1, 304.1, 31.1), true); // RF.PA, two days at ten times
  assert.equal(at(3, 100, 160, 160, 160, 104), true);
  assert.equal(at(3, 100, 160, 160, 160, 160, 104), false); // four days are a price level
  assert.equal(at(1, 100, 149, 100), false);
  assert.equal(at(2, 11.9, 11.63, 36.5, 19.71, 12.25), false); // GRND, a real spike does not return to the level before
  assert.equal(at(1, 100, 160, 106), false);
  assert.equal(at(0, 101.17, 6.62, 7.29), true); // 300628.SZ, first trading day not adjusted
  assert.equal(at(0, 300, 100, 90), false);
});

const seedOf = (closes, opts = {}) => { const lines = []; const e = seedEntry(closes, '2026-12-23', (l) => lines.push(l), { ticker: 'X', refuted: {}, ...opts }); return { e, lines }; };
test('F3: the seed holds a suspicious high, and leaves out a refuted one in seed and daily update', () => {
  const closes = [...days(9, '2026-12-19').map((d, i) => bar(d, i === 4 ? 160 : 100 + i / 10)), bar('2026-12-21', 101), bar('2026-12-22', 100)];
  const spike = closes[4], before = closes[3];
  const open = seedOf(closes);
  assert.deepEqual([open.e.hold, open.e.holdDate, open.e.ath, upd.displayFor(open.e)], ['suspicious-close', spike.date, 101, null]);
  assert.ok(open.lines.some((l) => l.includes(`suspicious close ${spike.date} 160`)));
  const refuted = { X: [{ date: spike.date, close: 1600, before: { date: before.date, close: before.close * 10 }, source: 's' }] }; // another basis, same ratio
  const { e, lines } = seedOf(closes, { refuted });
  assert.deepEqual([e.hold, e.ath, e.athDate], [undefined, 101, '2026-12-21']);
  assert.deepEqual(lines, [`refuted close left out: ${spike.date} 160`]);
  const daily = (bars) => upd.advanceEntry(e, bars, { runDay: '2026-12-23', from: closes[0].date, ticker: 'X', refuted });
  assert.deepEqual([daily(closes).hold, daily(closes).ath], [undefined, 101]);
  // Corrected by the vendor: the close counts again.
  const fixed = closes.map((b) => (b === spike ? bar(b.date, 104) : b));
  assert.equal(daily(fixed).ath, 104);
  // As the newest price a refuted close shows nothing.
  assert.equal(upd.advanceEntry({ ...e, ath: closes[0].close, athDate: closes[0].date, anchors: { [closes[0].date]: closes[0].close, [closes[1].date]: closes[1].close } }, closes.slice(0, 5), { runDay: '2026-12-23', from: closes[0].date, ticker: 'X', refuted }).hold, 'suspicious-close');
  const cord = { X: [{ date: '2026-12-23', close: 122, before: { date: '2026-12-22', close: 99 }, source: 's' }] }; // too small a step for the spike rule
  assert.equal(run(ENTRY, [bar('2026-12-23', 122)], '2026-12-24', { ticker: 'X', refuted: cord }).hold, 'suspicious-close');
  assert.deepEqual([run(ENTRY, [bar('2026-12-23', 122), bar('2026-12-24', 99)], '2026-12-25', { ticker: 'X', refuted: cord })].map((x) => [x.hold, x.ath])[0], [undefined, 100]);
});

test('F3: no raw close inside an adjusted series, raw closes throughout in a series without adjusted ones', async () => {
  const q = (d, adjclose, close) => ({ date: new Date(d + 'T15:00:00Z'), adjclose, close });
  const mixed = { chart: chart(q('2026-01-05', 10, 100), q('2026-01-06', null, 100), q('2026-01-07', 20, 200), q('2026-01-08', 30, 300)) };
  assert.deepEqual((await fetchMax('X', mixed)).bars.map((b) => b.close), [10, 20, 30]);
  const raw = { chart: chart(q('2026-01-05', undefined, 100), q('2026-01-06', undefined, 90)) };
  assert.deepEqual((await fetchMax('X', raw)).bars.map((b) => b.close), [100, 90]);
  assert.equal((await fetchMax('X', raw)).lost, null);
});

test('F3: a day without a usable adjusted close that may be the high leaves the high unknown', async () => {
  const q = (d, adjclose, close) => ({ date: new Date(d + 'T15:00:00Z'), adjclose, close });
  const seedFrom = async (...quotes) => { const { bars, lost } = await fetchMax('X', { chart: chart(...quotes) }); return seedOf(bars, { lost }).e; };
  const rest = [q('2026-01-07', 20, 40), q('2026-01-08', 22, 44), q('2026-01-09', 21, 42)];
  // 8919.T: a negative adjusted close. 90 raw is 45 on the basis of the next usable day.
  const unknown = await seedFrom(q('2026-01-06', -3, 90), ...rest);
  assert.deepEqual([unknown.hold, unknown.holdDate, unknown.ath], ['suspicious-close', '2026-01-06', 22]);
  assert.equal((await seedFrom(q('2026-01-06', null, 43), ...rest)).hold, undefined); // 21.5, below the high
});

test('the seed pull dates a running Sydney session with its own day, not the UTC day before', async () => {
  // 23.12.2026 10:00 in Sydney (UTC+11) is 22.12. 23:00 UTC.
  const client = { chart: async () => ({ meta: { gmtoffset: 11 * 3600 }, quotes: [{ date: new Date('2026-12-22T23:00:00Z'), adjclose: 5 }] }) };
  assert.deepEqual((await fetchMax('X.AX', client)).bars, [bar('2026-12-23', 5)]);
});

test('a seed takes no high from its own, possibly unfinished day, and needs two finished ones', () => {
  const { e } = seedOf([bar('2026-12-21', 90), bar('2026-12-22', 95), bar('2026-12-23', 99)]);
  assert.deepEqual([e.ath, e.athDate, e.lastClose], [95, '2026-12-22', 99]);
  const none = seedOf([bar('2026-12-22', 95), bar('2026-12-23', 99)]);
  assert.deepEqual([none.e, none.lines], [null, ['seed refused: 1 finished bar(s) before the seed day 2026-12-23']]);
  // The daily update continues a two-day-old listing.
  assert.equal(upd.advanceEntry(e, [bar('2026-12-21', 90), bar('2026-12-22', 95), bar('2026-12-23', 97)], { runDay: '2026-12-24', from: '2026-12-21' }).ath, 97);
});

test('the distance is never positive and the high never older than a higher price', () => {
  for (const last of [50, 99.96, 100, 100.04, 130]) {
    const d = upd.displayFor({ ...ENTRY, lastClose: last });
    assert.ok(d.distancePct <= 0);
    assert.deepEqual([d.athDate, d.provisional], last > 100 ? ['2026-12-22', true] : ['2026-11-02', undefined]);
    assert.equal(upd.athReasonFor({ ...ENTRY, lastClose: last }), null);
  }
});

// Repair: entries of the old form (no anchors) start from the base file.
const { anchors: _none, ...OLD_FORM } = ENTRY;
const BASE = [100, '2026-11-02', '2026-11-23', ANCHORS];
test('F4: repair per entry, a later proven high survives, a failed fetch waits with an empty display', () => {
  const wrong = { ...OLD_FORM, ath: 104, athDate: '2026-12-08', refDate: '2026-11-02', refClose: 100 };
  const fixed = run(wrong, [bar('2026-12-23', 98)], '2026-12-24', { base: BASE });
  assert.deepEqual([fixed.ath, fixed.athDate, fixed.anchors, 'refDate' in fixed], [100, '2026-11-02', ANCHORS, false]);
  // One more night without this change raised the high to 110; this run did not fetch the ticker.
  const late = { ...OLD_FORM, ath: 110, athDate: '2026-12-24', lastClose: 110, lastDate: '2026-12-24' };
  const waits = upd.advanceEntry(late, past(), { runDay: '2026-12-25', from: null, base: BASE });
  assert.deepEqual([waits.ath, waits.hold, upd.displayFor(waits)], [110, 'basis-unproven', null]);
  const partial = upd.advanceEntry(waits, [...past(), bar('2026-12-24', 110)], { runDay: '2026-12-25', from: '2026-12-24', base: BASE });
  assert.deepEqual([partial.ath, partial.hold, 'anchors' in partial], [110, 'basis-unproven', false]);
  const done = run(partial, [bar('2026-12-24', 110), bar('2026-12-25', 105)], '2026-12-26', { base: BASE });
  assert.deepEqual([done.ath, done.athDate, done.hold], [110, '2026-12-24', undefined]);
  // Repaired entries never go back to the base, and the second run changes nothing.
  assert.deepEqual(run(done, [bar('2026-12-24', 110), bar('2026-12-25', 105)], '2026-12-26', { base: [130, '2021-01-04', '2026-11-23', ANCHORS] }), done);
  assert.deepEqual(run(done, [bar('2026-12-24', 110), bar('2026-12-25', 105)], '2026-12-26', { base: BASE }), done);
});

test('F4: a right old high stays visible without a fetch; no base or no value needs a reseed', () => {
  assert.deepEqual(upd.advanceEntry(OLD_FORM, past(), { runDay: '2026-12-25', from: null, base: BASE }), OLD_FORM);
  assert.equal(run(OLD_FORM, [], '2026-12-24').needsReseed, true);
  assert.equal(run(OLD_FORM, [], '2026-12-24', { base: [null, null, '2026-11-23'] }).needsReseed, true);
  assert.equal(run({ ...OLD_FORM, seededAt: '2027-01-05' }, [], '2027-01-06', { base: BASE }).needsReseed, true);
  assert.equal(run({ ...ENTRY, ath: 104, needsReseed: true }, [], '2026-12-24', { base: BASE }).ath, 104);
});

// Twenty quiet days, then the given closes; turnover counts the money traded, in multiples of a quiet day.
const quiet = (...steps) => {
  const day = (i) => new Date(Date.parse('2026-12-01T00:00:00Z') + i * 86400000).toISOString().slice(0, 10);
  return [...Array.from({ length: 20 }, (_, i) => ({ date: day(i), close: 90, volume: 10 })),
    ...steps.map(([close, turnover], i) => ({ date: day(20 + i), close, volume: turnover === null ? null : (turnover * 900) / close }))];
};

test('a step that fits a split is doubtful, a real fall is not', () => {
  const doubts = (steps, splits = []) => rules.splitDoubts(quiet(...steps), splits);
  for (const [close, k] of [[45, 0.5], [30, 1 / 3], [9, 0.1], [4.5, 0.05], [0.9, 0.01], [180, 2], [9000, 100]]) assert.deepEqual(doubts([[close, 1]]), [['2026-12-21', k]], String(close));
  assert.deepEqual(doubts([[45, null]]), [['2026-12-21', 0.5]]); // no volume: neither can be told
  assert.deepEqual(doubts([[45, 8]]), []); // half the price with eight times the money traded
  assert.deepEqual(doubts([[180, 20]]), []); // a takeover: ten times the shares
  assert.deepEqual(doubts([[450, 5]]), [['2026-12-21', 5]]); // five times the money only because the price is five times higher
  assert.deepEqual(doubts([[9000, 1000]]), [['2026-12-21', 100]]); // rand to cents (OPA.JO), whatever the volume
  assert.deepEqual(doubts([[36, 1]]), []); // 60 % down fits no split
  assert.deepEqual(doubts([[60, 1]]), []); // 3:2 only when Yahoo lists it
  const split = [{ date: '2026-12-23', ratio: 1.5 }];
  assert.deepEqual(doubts([[62, 9]], split), [['2026-12-21', 1 / 1.5]]); // listed: the turnover does not matter
  assert.deepEqual(doubts([[92, 1]], split), []); // listed and adjusted
  assert.deepEqual(doubts([[62, 1]], [{ date: '2026-10-01', ratio: 1.5 }]), []); // another time
  assert.deepEqual(doubts([[78, 1]], [{ date: '2026-12-21', ratio: 1.15 }]), []); // too small to tell from a normal day
});

test('a high across a doubtful step is not shown, a real crash is', () => {
  const at = (close, doubts, runDay = '2026-12-23') => run(ENTRY, [bar('2026-12-23', close)], runDay, { doubts });
  for (const [close, k] of [[9, 0.1], [45, 0.5], [0.9, 0.01]]) {
    const e = at(close, [['2026-12-23', k]]);
    assert.deepEqual([e.hold, e.ath, upd.displayFor(e), upd.athReasonFor(e)], ['split-basis-unproven', 100, null, 'split-basis-unproven']);
  }
  assert.equal(upd.displayFor(at(45, [])).distancePct, -55);
  // A reverse split that reached only the newest bars looks like a price at the high.
  assert.equal(at(130, [['2026-12-23', 1.5]], '2026-12-24').hold, 'split-basis-unproven');
  assert.equal(upd.displayFor(at(180, [['2026-12-23', 2]], '2026-12-24')), null); // the spike rule comes first
  // The doubt does not matter: one bar in another unit that came back, or a real new high after the step.
  assert.equal(run(ENTRY, [bar('2026-12-23', 0.9), bar('2026-12-24', 90)], '2026-12-28', { doubts: [['2026-12-23', 0.01], ['2026-12-24', 100]] }).hold, undefined);
  const later = run(ENTRY, [bar('2026-12-23', 50), bar('2026-12-24', 70), bar('2026-12-28', 101)], '2026-12-29', { doubts: [['2026-12-23', 0.5]] });
  assert.deepEqual([later.hold, later.ath], [undefined, 101]);
  // Yahoo adjusts the older closes: nothing doubtful, the split watcher asks for a reseed.
  const open = at(45, [['2026-12-23', 0.5]]);
  assert.equal(upd.advanceEntry(open, [...past(0.5), bar('2026-12-23', 45)], { runDay: '2026-12-24', from: FROM }).needsReseed, true);
  assert.equal(run(open, [bar('2026-12-23', 45)], '2026-12-24').hold, undefined); // proven real later
  // It stays when the day leaves the window, also over a run that proved nothing.
  const old = { ...open, holdDate: '2025-10-01' };
  assert.equal(run(old, [bar('2026-12-23', 45)], '2026-12-24').hold, 'split-basis-unproven');
  const part = upd.advanceEntry(old, [bar('2026-12-23', 45)], { runDay: '2026-12-24', from: '2026-12-23' });
  assert.deepEqual([part.hold, part.holdDate], ['basis-unproven', '2025-10-01']);
  assert.equal(upd.displayFor(run(part, [bar('2026-12-23', 45)], '2026-12-24')), null);
});

test('the full fetch finds a split that the older closes lack, also in the base file', async () => {
  const quotes = quiet([45, 1], [44, 1]).map((b) => ({ date: new Date(b.date + 'T15:00:00Z'), close: b.close, adjclose: b.close, volume: b.volume }));
  const { bars, lost, doubts } = await fetchMax('X', { chart: chart(...quotes) });
  assert.deepEqual(doubts, [['2026-12-21', 0.5]]);
  assert.deepEqual(Object.keys(bars[0]), ['date', 'close']);
  const { e } = seedOf(bars, { lost, doubts });
  assert.deepEqual([e.hold, e.holdDate, e.ath], ['split-basis-unproven', '2026-12-21', 90]);
  assert.equal(seedOf(bars, { lost }).e.hold, undefined);
  const { anchors, ...stored } = ENTRY;
  const based = (...more) => run(stored, [], '2026-12-23', { base: [100, '2026-11-02', '2026-11-23', ANCHORS, ...more] });
  assert.equal(based().hold, undefined);
  assert.deepEqual([based('2020-06-01').hold, based('2020-06-01').holdDate], ['split-basis-unproven', '2020-06-01']);
});

test('fields of older forms leave the state', () => {
  const old = { ...ENTRY, refDate: '2026-05-13', refClose: 5, beforeFilled: { day: '2026-12-22', ath: 90, athDate: '2026-11-02' } };
  const e = run(old, [], '2026-12-23');
  assert.deepEqual([e.ath, 'refDate' in e, 'refClose' in e, 'beforeFilled' in e], [100, false, false, false]);
});

test('a high whose day Yahoo no longer sends is not proven', () => {
  const raised = run(ENTRY, [bar('2026-12-23', 120)], '2026-12-24');
  assert.equal(raised.ath, 120);
  const lost = run(raised, [bar('2026-12-24', 90)], '2026-12-25');
  assert.deepEqual([lost.hold, lost.ath, upd.displayFor(lost)], ['basis-unproven', 120, null]); // not the lower high before it
  const back = run(lost, [bar('2026-12-23', 120), bar('2026-12-24', 90)], '2026-12-26');
  assert.deepEqual([back.hold, back.ath], [undefined, 120]); // it comes back
  near(upd.advanceEntry(raised, [...past(0.97), bar('2026-12-24', 90)], { runDay: '2026-12-25', from: FROM }).ath, 120 * 0.97); // a dividend moves it meanwhile
  const above = run(lost, [bar('2026-12-24', 121)], '2026-12-26');
  assert.deepEqual([above.hold, above.ath, above.athDate], [undefined, 121, '2026-12-24']); // a higher close ends the doubt
  assert.equal(run({ ...ENTRY, ath: 100, athDate: '2026-11-08' }, [], '2026-12-23').hold, undefined); // a Riyadh Sunday
});

test('F3: a row added to the table later takes a high back that the daily update had already raised', () => {
  const row = { X: [{ date: '2026-12-23', close: 122, before: { date: '2026-12-22', close: 99 }, source: 's' }] };
  const days = [bar('2026-12-23', 122), bar('2026-12-24', 101)];
  const raised = run(ENTRY, days, '2026-12-25', { ticker: 'X' });
  assert.deepEqual([raised.ath, raised.athDate], [122, '2026-12-23']);
  const back = run(raised, [...days, bar('2026-12-25', 97)], '2026-12-26', { ticker: 'X', refuted: row });
  assert.deepEqual([back.ath, back.athDate, back.hold], [101, '2026-12-24', undefined]);
  const absent = run(raised, [bar('2026-12-24', 99)], '2026-12-26', { ticker: 'X', refuted: row }); // refuted and no longer sent
  assert.deepEqual([absent.ath, absent.hold], [100, undefined]);
  // Nothing before it is known, or its day is no longer delivered: empty.
  const { before, ...alone } = raised;
  assert.equal(run(alone, days, '2026-12-26', { ticker: 'X', refuted: row }).hold, 'basis-unproven');
  const gone = { X: [{ ...row.X[0], date: '2021-01-04' }] };
  assert.equal(run({ ...ENTRY, athDate: '2021-01-04' }, days, '2026-12-26', { ticker: 'X', refuted: gone }).hold, 'basis-unproven');
});

test('the committed base: complete form and the highs of the known cases on the basis of 23.12.2026', () => {
  const { entries } = upd.loadHighBase();
  const list = Object.entries(entries);
  assert.equal(list.length, 2957);
  assert.deepEqual(list.filter(([, e]) => e[0] === null).map(([t]) => t).sort(), ['4722.T', '8919.T', 'NUVL']);
  for (const [t, [ath, athDate, , anchors]] of list) if (ath !== null) assert.ok(athDate < '2026-12-23' && Object.keys(anchors).length >= 2, t);
  // Highs across a step that looks like an unadjusted split (measured with volumes on 24.12.2026) start empty.
  const doubtful = list.filter(([, e]) => e[4]);
  assert.equal(doubtful.length, 28);
  for (const [t, day] of [['OPA.JO', '2026-05-18'], ['301031.SZ', '2026-06-01'], ['688625.SS', '2026-06-01'], ['300624.SZ', '2024-06-03'], ['688261.SS', '2024-07-01'],
    ['603005.SS', '2022-05-20'], ['300024.SZ', '2016-04-12'], ['002354.SZ', '2017-05-12']]) assert.equal(entries[t][4], day, t);
  const known = { '1209.HK': [47.7571, '2026-05-12'], YOU: [61.8003, '2026-05-26'], MLI: [69.806, '2026-05-08'], ADC: [79.6133, '2026-07-17'], KLAC: [300.9143, '2026-06-30'],
    CRWD: [278.86, '2026-10-06'], COST: [1105.04, '2026-12-04'], 'NST.AX': [31.0668, '2026-03-02'], 'KNEBV.HE': [62.1039, '2026-02-27'], 'CORD.L': [126.9763, '2026-09-25'],
    'OCI.L': [576, '2025-10-02'], 'RF.PA': [75.6988, '2024-05-15'], 'INDIAMART.NS': [4591.7549, '2021-02-05'], '300628.SZ': [56.2327, '2021-07-15'], ACCV: [17.95, '2026-09-30'] };
  for (const [t, want] of Object.entries(known)) assert.deepEqual([Math.round(entries[t][0] * 1e4) / 1e4, entries[t][1]], want, t);
  // Weekend dates are right only in Riyadh (Sunday) and on Mumbai's special Saturday; ten were the UTC day before (Sydney, Auckland).
  const weekend = list.filter(([, e]) => e[1] && [0, 6].includes(new Date(e[1]).getUTCDay())).map(([t]) => t).sort();
  assert.deepEqual(weekend, ['2250.SR', '4072.SR', '4165.SR', 'ZENSARTECH.NS']);
});

test('the committed table of refuted closes: form, source and effect', () => {
  const refuted = rules.loadRefuted();
  assert.deepEqual(Object.keys(refuted).sort(), ['300628.SZ', 'CORD.L', 'INDIAMART.NS', 'KNEBV.HE', 'OCI.L', 'RF.PA']);
  const kone = [bar('2025-07-28', 52.40317), bar('2025-07-29', 67.90488), bar('2025-07-30', 51.53)];
  assert.equal(rules.withoutRefuted('KNEBV.HE', kone, refuted).length, 2);
  assert.equal(rules.withoutRefuted('KNEBV.HE', kone.map((b) => bar(b.date, b.close * 0.9)), refuted).length, 2); // after a dividend
  assert.equal(rules.withoutRefuted('KNEBV.HE', [kone[0], bar('2025-07-29', 52.1), kone[2]], refuted).length, 3); // corrected
  assert.equal(rules.withoutRefuted('OTHER', kone, refuted).length, 3);
});

test('the runner takes the first delivered day from the daily price file and the earlier frozen run day', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ath-day-'));
  const prices = path.join(dir, 'prices'), stateFile = path.join(dir, 'ath-state.json');
  const all = ['A', 'B', 'C', 'D', 'E'];
  store.saveAll(prices, Object.fromEntries(all.map((t) => [t, [...past(), bar('2026-12-23', 103)]])));
  const daily = (pulledOn, from) => ({ pulledOn, ...(from && { fetchedFrom: from }) });
  fs.writeFileSync(path.join(prices, '2026-12-24.json'), JSON.stringify({ A: daily('2026-12-24', FROM), B: daily('2026-12-23', FROM), C: daily('2026-12-24'), D: daily('2026-12-24', '2026-12-23'), E: daily('2026-12-24', 'x') }));
  const runWith = (frozen) => {
    fs.writeFileSync(stateFile, JSON.stringify({ asOf: '2026-12-22', entries: Object.fromEntries(all.map((t) => [t, ENTRY])) }));
    const keep = process.env.RUN_DATE_UTC;
    if (frozen) process.env.RUN_DATE_UTC = frozen; else delete process.env.RUN_DATE_UTC;
    const logs = [];
    let failed = false;
    try { upd.runUpdateAthState(stateFile, prices, { today: () => '2026-12-24', log: (l) => logs.push(l) }); }
    catch (e) { failed = /no first delivered day/.test(e.message) && logs.some((l) => l.startsWith('::error::')); if (!failed) throw e; }
    finally { if (keep === undefined) delete process.env.RUN_DATE_UTC; else process.env.RUN_DATE_UTC = keep; }
    const { asOf, entries } = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    return { aths: all.map((t) => entries[t].ath), holds: all.map((t) => entries[t].hold || ''), asOf, failed };
  };
  const full = { aths: [103, 100, 100, 100, 100], holds: ['', '', '', 'basis-unproven', ''], asOf: '2026-12-24', failed: false };
  assert.deepEqual(runWith(null), full);
  assert.deepEqual(runWith('2026-12-23'), { aths: [100, 100, 100, 100, 100], holds: ['', '', '', '', ''], asOf: '2026-12-22', failed: true }); // started before midnight, no file of that day here
  assert.deepEqual(runWith('2026-12-31'), full); // a later value never moves the day forward
  fs.writeFileSync(path.join(prices, '2026-12-24.json'), JSON.stringify({ A: { ...daily('2026-12-24', FROM), splitDoubts: [['2026-12-23', 2]] }, B: daily('2026-12-24', FROM) }));
  assert.deepEqual(runWith(null).holds.slice(0, 2), ['split-basis-unproven', '']); // the doubts of the pull reach the entry
  // A pull that names no first delivered day in any row: nothing moves, the state keeps its old day, the step fails.
  fs.writeFileSync(path.join(prices, '2026-12-24.json'), JSON.stringify(Object.fromEntries(all.map((t) => [t, daily('2026-12-24')]))));
  assert.deepEqual(runWith(null), { aths: [100, 100, 100, 100, 100], holds: ['', '', '', '', ''], asOf: '2026-12-22', failed: true });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the local batch fetches held entries again', () => {
  const entries = { A: ENTRY, B: { ...ENTRY, hold: 'basis-unproven' }, C: { ...ENTRY, needsReseed: true } };
  const manifest = { done: { A: {}, B: {}, C: {} } };
  for (const opts of [{}, { onlyStale: true }]) assert.deepEqual(pendingTickers(['A', 'B', 'C', 'D'], manifest, { entries }, opts), opts.onlyStale ? ['B', 'C'] : ['B', 'C', 'D']);
});

test('every hold code is a reason code of the export', () => {
  for (const hold of ['basis-unproven', 'split-basis-unproven', 'suspicious-close']) {
    assert.ok(upd.ATH_REASON_CODES.includes(hold));
    assert.equal(upd.athReasonFor({ ...ENTRY, hold }), hold);
  }
});
