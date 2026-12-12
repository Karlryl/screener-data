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
const { fetchAndMergeSeries, splitInfoOf, saveSplitsSafe } = require('../pull-historical-prices.js');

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

test('a partly adjusted base is withheld, never adjusted twice (558.SI: adjusted up to 31.12., raw 02.-07.01., event 09.01.)', () => {
  // Unchanged price: 80 adjusted before, 100 raw for a few days, 80 after the 5:4 event. True change 0 %, the old rule showed +25 %.
  const mixed = R.map((b, i) => ({ date: b.date, close: i < 125 ? 80 : i < 130 ? 100 : 80 }));
  const ev = { ...COVER, splits: [{ date: JUMP_DAY, numerator: 5, denominator: 4 }] };
  const r = price12mFor(mixed, null, ev);
  assert.equal(r.price12m, null, 'shows ' + JSON.stringify(r.price12m));
  assert.equal(r.price12mReason, 'jump');
  // The same series with the raw stretch reaching back past the window start is consistent: adjusted to 0 %.
  assert.equal(price12mFor(R.map((b, i) => ({ date: b.date, close: i < 130 ? 100 : 80 })), null, ev).price12m.changePct, 0);
  // Codex round 2: adjusted 100, raw from a boundary day on at 130 (= 1.25 x 104), event jump to 104. The boundary
  // day (+30 %) misses the inverse-ratio band, so only a uniform-basis proof catches it: withheld, never +30 %.
  const r2 = R.map((b, i) => ({ date: b.date, close: i < 125 ? 100 : i < 130 ? 130 : 104 }));
  const w2 = price12mFor(r2, null, ev);
  assert.equal(w2.price12m, null, 'shows ' + JSON.stringify(w2.price12m));
  assert.equal(w2.price12mReason, 'jump');
  // A pre-event day of half the event's log size or more is no proof of one basis, in either direction.
  const down = R.map((b, i) => ({ date: b.date, close: i < 125 ? 100 : i < 130 ? 88 : 70.4 }));
  assert.equal(price12mFor(down, null, ev).price12mReason, 'jump', '-12 % day before a 5:4 jump');
  // Ordinary days before the jump (+-5 %) are a uniform basis: adjusted.
  const calm = R.map((b, i) => ({ date: b.date, close: i < 130 ? (i === 60 || i === 61 ? 105 : 100) : 80 }));
  assert.equal(price12mFor(calm, null, ev).price12m.changePct, 0);
  // Two jumps that both fit one event (+-1 day) are no consistent base either.
  const zwei = R.map((b, i) => ({ date: b.date, close: i < 130 ? 100 : i < 131 ? 50 : 25 }));
  assert.equal(price12mFor(zwei, null, { ...COVER, splits: [{ date: R[130].date, numerator: 2, denominator: 1 }] }).price12mReason, 'jump');
});

test('events count only from the fetch that wrote the newest bar: an older sidecar is unknown', () => {
  const crash = reihe(130, 50);
  const alt = { from: COVER.from, to: crash[crash.length - 2].date, splits: [] }; // yesterday's fetch, series moved on
  assert.equal(price12mFor(crash, null, alt).price12mReason, 'jump', 'stale "no events" must not show -50 %');
  assert.equal(price12mFor(crash, null, { ...alt, to: crash[crash.length - 1].date }).price12m.changePct, -50, 'same fetch: real move');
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

test('store: a broken sidecar entry (date "bad") is unknown with a warning, valid neighbours stay', () => {
  const dir = path.join(tmp, 'broken-entry');
  const n = store.shardOf('AAA');
  const gut = { from: '2026-01-02', to: '2026-11-20', splits: [] };
  fs.mkdirSync(path.join(dir, 'history'), { recursive: true });
  fs.writeFileSync(store.splitsPath(dir, n), JSON.stringify({ AAA: { ...gut, splits: [{ date: 'bad', numerator: 2, denominator: 1 }] }, ZZZ: gut }));
  const logs = []; const orig = console.log; console.log = (m) => logs.push(String(m));
  let got; try { got = store.loadSplitsShard(dir, n); } finally { console.log = orig; }
  assert.deepEqual(Object.keys(got), ['ZZZ']);
  assert.ok(logs.some((l) => /::warning::.*1 broken split entry.*AAA/.test(l)), logs.join(' | '));
  assert.equal(store.isValidSplitEntry({ ...gut, from: '2026-12-01' }), false, 'from after to');
  assert.equal(store.isValidSplitEntry({ ...gut, splits: [{ date: '2026-02-30', numerator: 2, denominator: 1 }] }), false, 'no calendar day');
});

test('puller: a sidecar write error warns and does not throw (price pull and shard proof go on)', () => {
  const dir = path.join(tmp, 'write-error');
  fs.mkdirSync(store.splitsPath(dir, store.shardOf('AAA')), { recursive: true }); // a directory where the file goes
  const logs = []; const orig = console.log; console.log = (m) => logs.push(String(m));
  let r; try { r = saveSplitsSafe(dir, { AAA: { from: '2026-01-02', to: '2026-11-20', splits: [] } }, ['AAA']); } finally { console.log = orig; }
  assert.equal(r, null);
  assert.ok(logs.some((l) => l.startsWith('::warning::split events not written')), logs.join(' | '));
});

test('workflow collect step: a directory at a sidecar path is skipped with a warning, prices are still carried', () => {
  const { spawnSync } = require('node:child_process');
  const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'daily-pull.yml'), 'utf8');
  const step = yml.slice(yml.indexOf('- name: Eigene Store-Dateien einsammeln'));
  const m = /node -e "\n([\s\S]*?)\n\s*"\n/.exec(step);
  assert.ok(m, 'collect script found');
  const script = m[1].replace("require('./lib/price-history-store.js')", 'require(' + JSON.stringify(path.join(__dirname, '..', 'lib', 'price-history-store.js')) + ')');
  const cwd = path.join(tmp, 'collect');
  const own = Object.fromEntries(['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'].map((t) => [t, [{ date: '2026-11-20', close: 1 }]]));
  store.saveAll(path.join(cwd, 'prices'), own);
  fs.mkdirSync(store.splitsPath(path.join(cwd, 'prices'), 0), { recursive: true }); // directory where shard 0's sidecar goes
  const good = Object.keys(own).find((t) => store.shardOf(t) % 4 === 0 && store.shardOf(t) !== 0);
  if (good) store.saveSplitsDirty(path.join(cwd, 'prices'), { [good]: { from: '2026-01-02', to: '2026-11-20', splits: [] } }, [good]);
  fs.mkdirSync(path.join(cwd, 'price-shard-out', 'history'), { recursive: true });
  const r = spawnSync(process.execPath, ['-e', script], { cwd, env: { ...process.env, SHARD_IDX: '0', PRICE_SHARDS: '4' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /::warning::split sidecar .*splits-00\.json not carried/);
  const out = fs.readdirSync(path.join(cwd, 'price-shard-out', 'history'));
  assert.equal(out.filter((f) => /^history-\d+\.json$/.test(f)).length, 8, 'all 8 own price shards carried: ' + out.join(','));
  if (good) assert.ok(out.includes(store.splitsFilename(store.shardOf(good))), 'a regular sidecar is carried');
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
