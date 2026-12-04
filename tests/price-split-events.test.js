'use strict';
/**
 * Split events in the price store (04.12.2026): the sidecar splits-NN.json, the puller's event capture and the
 * price12m rule (event-matched jump adjusted, covered jump without event shown, unknown withheld).
 * Standalone runner: node tests/price-split-events.test.js (exit 0/1).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../lib/price-history-store.js');
const { price12mFor } = require('../lib/price12m.js');
const { fetchAndMergeSeries, splitInfoOf } = require('../pull-historical-prices.js');

let pass = 0, fail = 0;
const pending = [];
function test(name, fn) {
  const done = () => { pass++; console.log('  ok   ' + name); };
  const bad = (e) => { fail++; console.error('FAIL   ' + name + '\n       ' + (e.stack || e.message)); };
  try { const r = fn(); if (r && r.then) pending.push(r.then(done, bad)); else done(); } catch (e) { bad(e); }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'split-events-'));

// Weekday series 2025-11-10 .. 2026-11-20 at 100; from bar index `ab` on the close is `nach` (raw, unadjusted).
function reihe(ab, nach) {
  const out = [];
  for (let t = Date.parse('2025-11-10T00:00:00Z'), i = 0; t <= Date.parse('2026-11-20T00:00:00Z'); t += 86400000) {
    const w = new Date(t).getUTCDay();
    if (w === 0 || w === 6) continue;
    out.push({ date: new Date(t).toISOString().slice(0, 10), close: i++ < ab ? 100 : nach });
  }
  return out;
}
const R = reihe(130, 100 / 3); // 1:3 split (3 new shares per old one) on bar 130, then flat: the true change is 0 %
const JUMP_DAY = R[130].date;
const COVER = { from: '2025-11-03', to: '2026-11-20' };

test('event-matched jump is adjusted: closes before it scaled by the event ratio, the event rides along', () => {
  // Yahoo dates 8227.T's event one day after the jump bar (event 2026-02-19, jump bar 2026-02-18): +-1 trading day.
  const nextDay = R[131].date;
  const r = price12mFor(R, null, { ...COVER, splits: [{ date: nextDay, numerator: 3, denominator: 1 }] });
  assert.equal(r.price12mReason, null, JSON.stringify(r));
  assert.equal(r.price12m.changePct, 0);
  assert.equal(r.price12m.fromClose, 33.3333);
  assert.deepEqual(r.price12m.splits, [{ date: nextDay, numerator: 3, denominator: 1 }]);
  // A real move after a split on top: +20 % the year over, with the 1:3 split in between.
  const up = R.map((b, i) => (i === R.length - 1 ? { ...b, close: 40 } : b));
  assert.equal(price12mFor(up, null, { ...COVER, splits: [{ date: JUMP_DAY, numerator: 3, denominator: 1 }] }).price12m.changePct, 20);
  // A 3:2 split (not in the guard's ratio list) is adjusted the same way when Yahoo recorded it.
  const r32 = price12mFor(reihe(130, 100 / 1.5), null, { ...COVER, splits: [{ date: JUMP_DAY, numerator: 3, denominator: 2 }] });
  assert.equal(r32.price12m.changePct, 0);
});

test('an event far from the jump, or with another ratio, does not adjust it', () => {
  const weit = price12mFor(R, null, { ...COVER, splits: [{ date: R[140].date, numerator: 3, denominator: 1 }] });
  assert.equal(weit.price12m.changePct, -66.7, 'covered, unmatched: shown as the real move it then is');
  assert.equal(weit.price12m.splits, undefined);
  const anders = price12mFor(R, null, { ...COVER, splits: [{ date: JUMP_DAY, numerator: 2, denominator: 1 }] });
  assert.equal(anders.price12m.changePct, -66.7);
});

test('an event below factor 1.2 never adjusts (bonus issue of 0.7 %, spin-off booked as 1086:1000)', () => {
  const flat = reihe(130, 99); // an ordinary -1 % day on the event date
  const r = price12mFor(flat, null, { ...COVER, splits: [{ date: JUMP_DAY, numerator: 1.007321, denominator: 1 }] });
  assert.equal(r.price12m.changePct, -1);
  assert.equal(r.price12m.splits, undefined);
  const spin = reihe(130, 94.2);
  assert.equal(price12mFor(spin, null, { ...COVER, splits: [{ date: JUMP_DAY, numerator: 1086, denominator: 1000 }] }).price12m.changePct, -5.8);
  // 5:4 (factor 1.25) is adjusted: 558.SI on 2026-01-08/09.
  assert.equal(price12mFor(reihe(130, 80), null, { ...COVER, splits: [{ date: JUMP_DAY, numerator: 5, denominator: 4 }] }).price12m.changePct, 0);
});

test('real move with events known: a -50 % day on a covered fetch without events is shown', () => {
  const crash = reihe(130, 50);
  assert.equal(price12mFor(crash, null, { ...COVER, splits: [] }).price12m.changePct, -50);
  assert.equal(price12mFor(reihe(130, 200), null, { ...COVER, splits: [] }).price12m.changePct, 100, 'a doubling');
});

test('unknown keeps withholding: no entry, malformed entry, or a fetch that does not cover the jump day', () => {
  const crash = reihe(130, 50);
  assert.equal(price12mFor(crash).price12mReason, 'jump', 'no entry');
  assert.equal(price12mFor(crash, null, null).price12mReason, 'jump', 'null entry');
  assert.equal(price12mFor(crash, null, { ...COVER, splits: [{ date: 'x', numerator: 2, denominator: 1 }] }).price12mReason, 'jump', 'malformed event');
  assert.equal(price12mFor(crash, null, { from: COVER.from, to: COVER.to }).price12mReason, 'jump', 'no splits list');
  assert.equal(price12mFor(crash, null, { from: crash[131].date, to: COVER.to, splits: [] }).price12mReason, 'jump', 'fetch starts after the jump');
  assert.equal(price12mFor(crash, null, { from: COVER.from, to: crash[129].date, splits: [] }).price12mReason, 'jump', 'fetch ends before the jump');
  // A day beyond factor 3 that no event explains stays withheld even when events are known (glitch bar).
  assert.equal(price12mFor(reihe(130, 20), null, { ...COVER, splits: [] }).price12mReason, 'jump', '-80 % without event');
});

test('store: an old shard set without sidecars loads, sidecars roundtrip and never disturb loadAll', () => {
  const dir = path.join(tmp, 'old-store');
  const h = { AAA: [{ date: '2026-11-20', close: 1 }], BBB: [{ date: '2026-11-20', close: 2 }] };
  store.saveAll(dir, h);
  assert.deepEqual(store.loadAll(dir), h, 'old store loads');
  assert.deepEqual(store.loadSplitsShard(dir, store.shardOf('AAA')), {}, 'no sidecar = unknown, not an error');
  const ev = { AAA: { from: '2026-01-02', to: '2026-11-20', splits: [{ date: '2026-02-19', numerator: 3, denominator: 1 }] } };
  const wrote = store.saveSplitsDirty(dir, ev, ['AAA']);
  assert.deepEqual(wrote, [store.shardOf('AAA')]);
  assert.deepEqual(store.loadSplitsShard(dir, store.shardOf('AAA')), ev);
  assert.ok(fs.existsSync(store.splitsPath(dir, store.shardOf('AAA'))));
  assert.deepEqual(store.loadAll(dir), h, 'loadAll ignores the sidecar');
  fs.writeFileSync(store.splitsPath(dir, store.shardOf('AAA')), '[]');
  assert.throws(() => store.loadSplitsShard(dir, store.shardOf('AAA')), (e) => e.shardPath === store.splitsPath(dir, store.shardOf('AAA')));
  assert.deepEqual(store.loadAll(dir), h, 'a broken sidecar never breaks the series store');
});

test('puller: chart events become exchange-local split entries covering exactly the fetched days', async () => {
  const day = (s) => new Date(s);
  const chartFn = async () => ({
    meta: { gmtoffset: 32400, currency: 'JPY' },
    quotes: [
      { date: day('2026-02-17T00:00:00Z'), close: 11040, adjclose: 10806 },
      { date: day('2026-02-18T00:00:00Z'), close: 3713, adjclose: 3634 },
      { date: day('2026-02-19T00:00:00Z'), close: 3628, adjclose: 3585 },
    ],
    events: { splits: [{ date: day('2026-02-18T15:00:00Z'), numerator: 3, denominator: 1, splitRatio: '3:1' }] },
  });
  const m = await fetchAndMergeSeries('8227.T', [], chartFn);
  assert.deepEqual(m.splitInfo, { from: '2026-02-17', to: '2026-02-19', splits: [{ date: '2026-02-19', numerator: 3, denominator: 1 }] });
  const ohne = await fetchAndMergeSeries('X', [], async () => ({ meta: { gmtoffset: 0 }, quotes: [{ date: day('2026-02-17T14:30:00Z'), close: 5 }] }));
  assert.deepEqual(ohne.splitInfo, { from: '2026-02-17', to: '2026-02-17', splits: [] }, 'no events = fetched, none');
  assert.equal(splitInfoOf({ events: { splits: [{ date: day('2026-02-18'), numerator: 0, denominator: 1 }] } }, 0, 'a', 'b'), null, 'malformed event = unknown');
});

Promise.all(pending).then(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`price-split-events: ${pass} ok, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
