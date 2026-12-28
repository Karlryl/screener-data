'use strict';
// 28.12.2026: which 52-week high stays? Real pullAll over EVERY sequence of up to four answers of Yahoo, against a plain oracle.
// Every round of review before this file found one more sequence; this one walks them all.
//   Oracle: a daily answer counts for the high when it has a price, a market cap and a usable high. It replaces the stored
//   high when that one's own message time is unknown, or when its own time is known and not older. Nothing else replaces it.
//   A full pull is a new record: it brings its own high (or none) with its own message time.
// The oracle keeps the true message time itself and never reads a stored time. pullAll decides only on the stored file, so
// files that differ in nothing but the amount of the high are walked once; that covers all sequences in a few seconds.
// The full product is every kind below in every position. Virtual files, fake Yahoo, frozen clock (29.09.2026 02:17 UTC).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, snapshot } = require('./stale-quarter-reload.test.js');
const { buildUniverse } = require('../scripts/write-filter-universe.js');
const source = fs.readFileSync(path.join(__dirname, '..', 'pull-yahoo.js'), 'utf8');

const DEPTH = 4, PRICE = 120, CAP = 1e12, T = 'HIGH';
const TIMES = { d24: '2026-09-24T20:00:00.000Z', d26: '2026-09-26T20:00:00.000Z', d28: '2026-09-28T20:00:00.000Z',
  missing: undefined, invalid: 'invalid', future: '2027-01-01T20:00:00.000Z' };
const known = name => /^d\d\d$/.test(name) ? TIMES[name] : null;

const kinds = [];
for (const time of Object.keys(TIMES)) for (const price of [true, false]) for (const high of ['ok', 'missing', 'invalid']) {
  kinds.push({ pull: 'daily', time, price, high, cap: true });
  // Without a market cap in both answers of the run nothing else of them is read, so one kind per time is enough.
  if (price && high === 'ok') kinds.push({ pull: 'daily', time, price, high, cap: false });
  if (high !== 'invalid') kinds.push({ pull: 'full', time, price, high, cap: true });
}
const label = k => `${k.pull}:${k.time}${k.price ? '' : ' no-price'}${k.high === 'ok' ? '' : ' high-' + k.high}${k.cap ? '' : ' no-cap'}`;

// Stored files: before this change (time only at the market cap, or nowhere usable), after it, and without a high.
const roots = [
  ...['d26', 'missing', 'invalid', 'future'].map(time => ({ name: 'old file, cap time ' + time, cap: TIMES[time], state: { value: 150, time: known(time) } })),
  { name: 'own time beside a newer cap time', cap: TIMES.d28, own: TIMES.d24, state: { value: 150, time: TIMES.d24 } },
  { name: 'no high', cap: TIMES.d26, state: null },
];
// Each one starts as the file a real full pull writes; only the high and the two times are set.
function rootFile(r, full) {
  const s = structuredClone(full);
  s.marketCap = { ...s.marketCap, regularMarketTime: r.cap };
  s.metrics.fiftyTwoWeekHigh = r.state && { ...s.metrics.fiftyTwoWeekHigh, value: r.state.value, ...(r.own && { regularMarketTime: r.own }) };
  return JSON.parse(JSON.stringify(s));
}

function oracle(state, k, value) {
  if (k.pull === 'full') return k.high === 'ok' ? { value, time: known(k.time) } : null;
  if (!k.price || !k.cap || k.high !== 'ok') return state;
  return !state || !state.time || (known(k.time) && known(k.time) >= state.time) ? { value, time: known(k.time) } : state;
}

async function walk(pullSource = source, stopAtFirst = false) {
  const quote = {}, summary = { financialData: { financialCurrency: 'USD' }, quoteType: { quoteType: 'EQUITY' }, summaryProfile: { sector: 'Technology', industry: 'Software' } };
  const f = fixture({ snapshots: [snapshot(T, '2026-06-30')], pullSource, quoteResponse: quote, summaryResponse: summary, env: { STALE_QUARTER_RELOAD: '0', RUN_DATE_UTC: '2026-09-29' } });
  const file = path.resolve(f.out, T + '.json'), clean = new Map(f.files), wrong = [], d52 = [];
  const send = async (stored, k, value) => {
    f.files.clear(); for (const [p, b] of clean) f.files.set(p, b);
    f.files.set(file, Buffer.from(JSON.stringify(stored)));
    f.calls.length = f.logs.length = f.reads.length = 0;
    const base = { currency: 'USD', regularMarketPrice: k.price ? PRICE : undefined, regularMarketTime: TIMES[k.time], marketCap: k.cap ? CAP : undefined };
    const high = k.high === 'ok' ? value : k.high === 'invalid' ? String(value) : undefined;
    Object.assign(quote, base, { fiftyTwoWeekHigh: high });
    summary.price = { ...base }; summary.summaryDetail = { marketCap: base.marketCap, fiftyTwoWeekHigh: high };
    f.Y.__manual(k.pull === 'full' ? [T] : []);
    const status = (await f.run()).results[0].status;
    assert.equal(status, k.pull === 'full' ? 'ok' : k.cap ? 'price-only' : 'missing-market-cap', label(k) + ' must reach its own path');
    return f.stored(T);
  };
  // Everything of the file and of the oracle except the amount and origin of the high and the real clock of the quality grade,
  // which no decision reads.
  const key = (stored, state) => {
    const s = structuredClone(stored), h = s.metrics.fiftyTwoWeekHigh;
    if (h) { h.value = h.value > 0; delete h.source; delete h.asOf; }
    if (s._quality) delete s._quality.computedAt;
    return JSON.stringify([s, state && state.time]);
  };
  const full = await send(f.stored(T), kinds.find(k => k.pull === 'full' && k.time === 'd26'), 150);
  let level = roots.map(r => ({ stored: rootFile(r, full), state: r.state, trail: [r.name] })), runs = 0;
  const seen = new Set(level.map(n => key(n.stored, n.state)));
  for (let step = 1; step <= DEPTH; step++) {
    const next = [];
    for (const node of level) for (const k of kinds) {
      const value = 120 + step; // differs from every earlier high, so a kept and a new one cannot be confused
      const state = oracle(node.state, k, value), stored = await send(node.stored, k, value), trail = [...node.trail, label(k)];
      runs++;
      const shown = stored.metrics.fiftyTwoWeekHigh?.value ?? null;
      if (shown !== (state ? state.value : null)) {
        wrong.push(`${trail.join(' > ')}: high ${shown}, oracle ${state && state.value}`);
        if (stopAtFirst) return { wrong, runs, states: seen.size };
        continue;
      }
      const id = key(stored, state);
      if (!seen.has(id)) { seen.add(id); next.push({ stored, state, trail }); d52.push([stored, state]); }
    }
    level = next;
  }
  return { wrong, runs, states: seen.size, d52, open: level.length };
}

(async () => {
  const started = Date.now(), { wrong, runs, states, d52, open } = await walk();
  assert.deepEqual(wrong.slice(0, 10), [], wrong.length + ' sequences keep the wrong high');
  // The distance the filter shows follows from exactly this high.
  for (const [stored, state] of d52) {
    if (!(stored.marketCap.value > 0) || !(stored.price?.regularMarketPrice > 0)) continue;
    const row = buildUniverse({ snapshots: [structuredClone(stored)], excluded: new Map([[T, ['test-row']]]), generatedAt: '2026-09-29T02:17:00.000Z' }).rows[0];
    if (row.d52 !== undefined) assert.equal(row.d52, Math.round((PRICE / state.value - 1) * 1e4) / 100);
  }
  const sequences = [1, 2, 3, 4].reduce((n, d) => n + roots.length * kinds.length ** d, 0);
  console.log(`PASS 52-week high: ${sequences} sequences of up to ${DEPTH} answers (${kinds.length} kinds, ${roots.length} stored files) through ${states} different files in ${runs} runs of pullAll, ${open} new at the last step, ${Date.now() - started} ms`);

  // Break once, in memory only: each of the secured places and the lasting "unknown" must turn the walk red.
  const cut = (from, to) => { assert.equal(source.split(from).length, 2, 'anchor: ' + from); return source.replace(from, () => to); };
  for (const [name, mutant] of [
    ['daily run does not secure the time', cut('const heldAt = _secureHighTime(existing, newAsOf);', "const heldAt = q.regularMarketPrice != null ? _secureHighTime(existing, newAsOf) : null;")],
    ['answer without a market cap drops the time', cut('  _secureHighTime(snapshot, observedAt);\n', '')],
    ['unknown time does not last', cut('return high.regularMarketTime = iso && iso <= now ? iso : null;', 'if (iso && iso <= now) return high.regularMarketTime = iso; return null;')],
    ['undated answer replaces a dated high', cut('heldAt && !(sentAt >= heldAt)', 'heldAt && sentAt && sentAt < heldAt')],
  ]) {
    const r = await walk(mutant, true);
    assert.equal(r.wrong.length, 1, name + ' must be found');
    console.log('PASS break-once: ' + name + ' -> ' + r.wrong[0]);
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
