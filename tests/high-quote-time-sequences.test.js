'use strict';
// 28.12.2026: which 52-week high stays? Real pullAll over EVERY sequence of answers of Yahoo, against a plain oracle.
// Every round of review before this file found one more sequence; this one walks them all.
//   Oracle: a daily answer counts for the high when it has a price, a market cap and a usable high. It replaces the stored
//   high when that one's own message time is unknown, or when its own time is known and not older. Nothing else replaces it.
//   A full pull is a new record: it brings its own high (or none) with its own message time.
//   A full pull whose quarters fall behind the stored ones is held: the accounts stay and its price answer counts like a daily one.
//   A message time is known when it is valid and not in the future for the clock at which its answer ARRIVED. That verdict is final,
//   whatever the clock says later, in a later run or later in the same pull.
// The oracle keeps the true message time itself and never reads a stored time; the stored time is only compared with it afterwards.
// Three walks: up to four answers while the clock stands still, up to three where every answer comes a day later, so that a
// time in the future at its arrival is past at the next answer, and up to three where the clock also moves on by a minute INSIDE every
// full pull, between its price answer and its accounts, so that such a time is past before the same pull stores anything. pullAll decides only on the stored file, so
// files that differ in nothing but the amount of the high are walked once; that covers all sequences in seconds.
// Each walk is the full product of its kinds in every position. Virtual files, fake Yahoo, set clock.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, snapshot } = require('./stale-quarter-reload.test.js');
const { buildUniverse } = require('../scripts/write-filter-universe.js');
const source = fs.readFileSync(path.join(__dirname, '..', 'pull-yahoo.js'), 'utf8');

const PRICE = 120, CAP = 1e12, T = 'HIGH';
const NEVER = { missing: undefined, invalid: 'invalid', future: '2027-01-01T20:00:00.000Z' };
const STILL = { name: 'clock stands still', depth: 4, clock: () => '2026-09-29T02:17:00.000Z',
  times: { d24: '2026-09-24T20:00:00.000Z', d26: '2026-09-26T20:00:00.000Z', d28: '2026-09-28T20:00:00.000Z', ...NEVER } };
// Step 1 runs on 29.09. d29a and d29b lie ahead of it and behind step 2; d30 lies ahead of step 1 and is exactly the clock of step 2.
const MOVING = { name: 'clock moves a day per answer', depth: 3, short: true, clock: step => `2026-${step > 2 ? '10-0' + (step - 2) : '09-' + (28 + step)}T02:17:00.000Z`,
  times: { d28: '2026-09-28T20:00:00.000Z', d29a: '2026-09-29T19:00:00.000Z', d29b: '2026-09-29T20:00:00.000Z',
    d30: '2026-09-30T02:17:00.000Z', ...NEVER } };
// soon1 and soon2 are half a minute ahead when the answer of step 1 or 2 arrives and past when that pull ends; mid1 lies between.
const INSIDE = { name: 'clock moves inside a pull', depth: 3, short: true, inside: 60000, clock: MOVING.clock,
  times: { d28: '2026-09-28T20:00:00.000Z', mid1: '2026-09-29T02:17:15.000Z', soon1: '2026-09-29T02:17:30.000Z', soon2: '2026-09-30T02:17:30.000Z', missing: undefined } };
const known = (time, clock) => time !== undefined && time !== 'invalid' && time <= clock ? time : null;

function kindsOf({ times, short, inside }) {
  const kinds = [];
  for (const time of Object.keys(times)) for (const price of [true, false]) for (const high of ['ok', 'missing', 'invalid']) {
    if (short && (high === 'invalid' || (!price && high !== 'ok'))) continue; // an invalid high reads as a missing one, shown by the other walk
    kinds.push({ pull: 'daily', time, price, high, cap: true });
    // Without a market cap in both answers of the run nothing else of them is read, so one kind per time is enough.
    if (price && high === 'ok') kinds.push({ pull: 'daily', time, price, high, cap: false });
    if (high !== 'invalid') kinds.push({ pull: 'full', time, price, high, cap: true });
    if (inside && price) kinds.push({ pull: 'held', time, price, high, cap: true }); // without a price the hold refuses the answer
  }
  return kinds;
}
const label = k => `${k.pull}:${k.time}${k.price ? '' : ' no-price'}${k.high === 'ok' ? '' : ' high-' + k.high}${k.cap ? '' : ' no-cap'}`;

// Stored files: before this change (no own time; all packets in production), after it, and without a high. rootClock received the
// market cap. An old file's time is that of its market cap, judged by that clock, also when the high itself is older.
const D24 = '2026-09-24T20:00:00.000Z', D26 = '2026-09-26T20:00:00.000Z', D28 = '2026-09-28T20:00:00.000Z';
const roots = rootClock => [
  ...[D26, D28, ...Object.values(NEVER)].map(cap => ({ name: 'old file, cap time ' + cap, cap, state: { value: 150, time: known(cap, rootClock) } })),
  { name: 'old file, market cap refreshed after the high', cap: D26, highAsOf: '2026-09-10T02:17:00.000Z', state: { value: 150, time: D26 } },
  { name: 'own time beside a newer cap time', cap: D26, own: D24, state: { value: 150, time: D24 } },
  { name: 'own unknown time beside a cap time', cap: D26, own: null, state: { value: 150, time: null } },
  { name: 'no high', cap: D26, state: null },
];
// Each one starts as the file a real full pull writes; only the high and the two times are set.
function rootFile(r, full) {
  const s = structuredClone(full);
  s.marketCap = { ...s.marketCap, regularMarketTime: r.cap };
  if (r.state) {
    s.metrics.fiftyTwoWeekHigh = { ...s.metrics.fiftyTwoWeekHigh, value: r.state.value, ...(r.highAsOf && { asOf: r.highAsOf }) };
    if (r.own === undefined) delete s.metrics.fiftyTwoWeekHigh.regularMarketTime; else s.metrics.fiftyTwoWeekHigh.regularMarketTime = r.own;
  } else s.metrics.fiftyTwoWeekHigh = null;
  return JSON.parse(JSON.stringify(s));
}

function oracle(state, k, value, time) {
  if (k.pull === 'full') return k.high === 'ok' ? { value, time } : null;
  if (!k.price || !k.cap || k.high !== 'ok') return state;
  return !state || !state.time || (time && time >= state.time) ? { value, time } : state;
}

// One virtual store with one firm; send() runs the real pullAll on a stored file with one answer at one clock.
function harness(pullSource = source, inside = 0) {
  const quote = {}, summary = { financialData: { financialCurrency: 'USD' }, quoteType: { quoteType: 'EQUITY' }, summaryProfile: { sector: 'Technology', industry: 'Software' } };
  const quarterlyRows = [], annual = [{ date: '2025-12-31', totalRevenue: 400, grossProfit: 100, operatingIncome: 50, netIncome: 30,
    operatingCashFlow: 60, freeCashFlow: 40, totalAssets: 1000, currentAssets: 200, currentLiabilities: 100, totalDebt: 50 }];
  let later = 0, moved = 0; // the accounts are asked for after the price answer: that is where the clock moves on
  const annualResponses = { 'cash-flow': annual, 'balance-sheet': annual, get financials() { if (later) { moved++; f.setNow(later); } return annual; } };
  const f = fixture({ snapshots: [snapshot(T, '2026-06-30')], pullSource, quoteResponse: quote, summaryResponse: summary, env: { STALE_QUARTER_RELOAD: '0' },
    ...(inside && { quarterlyRows, annualResponses }) });
  if (inside) f.files.delete([...f.files.keys()].find(p => p.includes('fundamentals-cache'))); // else no accounts are asked for
  const file = path.resolve(f.out, T + '.json'), clean = new Map(f.files);
  const send = async (stored, k, value, time, clock) => {
    f.files.clear(); for (const [p, b] of clean) f.files.set(p, b);
    f.files.set(file, Buffer.from(JSON.stringify(stored)));
    f.calls.length = f.logs.length = f.reads.length = 0; f.setNow(Date.parse(clock));
    const base = { currency: 'USD', regularMarketPrice: k.price ? PRICE : undefined, regularMarketTime: time, marketCap: k.cap ? CAP : undefined };
    const high = k.high === 'ok' ? value : k.high === 'invalid' ? String(value) : undefined;
    Object.assign(quote, base, { fiftyTwoWeekHigh: high });
    summary.price = { ...base }; summary.summaryDetail = { marketCap: base.marketCap, fiftyTwoWeekHigh: high };
    const daily = k.pull === 'daily', ends = k.pull === 'held' ? ['2025-12-31', '2026-03-31'] : ['2026-03-31', '2026-06-30'];
    quarterlyRows.splice(0, Infinity, ...ends.map(date => ({ date, totalRevenue: 100, grossProfit: 40, operatingIncome: 20, netIncome: 10 })));
    later = daily ? 0 : inside && Date.parse(clock) + inside; moved = 0;
    f.Y.__manual(k.pull === 'full' ? [T] : []); // a pull asked for by hand is never held, one after a report day is
    if (k.pull === 'held') f.files.set(path.join(__dirname, '..', 'earnings-calendar.json'), Buffer.from(JSON.stringify({ [T]: { date: clock.slice(0, 10) } })));
    const result = await f.run(), status = result.results[0].status, out = f.stored(T);
    assert.equal(status, k.pull === 'full' ? 'ok' : k.cap ? 'price-only' : 'missing-market-cap', label(k) + ' must reach its own path');
    assert.equal(result.n_full_period_regression_blocked || 0, k.pull === 'held' ? 1 : 0, label(k) + ' must reach its own path');
    if (inside && !daily) assert.ok(moved > 0 && out.meta.asOf >= clock, 'the clock must move inside the pull');
    return out;
  };
  return { send, first: f.stored(T) };
}
const FULL = { pull: 'full', time: 'd24', price: true, high: 'ok', cap: true }, DAILY = { ...FULL, pull: 'daily' };
const d52Of = (stored, clock) => buildUniverse({ snapshots: [structuredClone(stored)], excluded: new Map([[T, ['test-row']]]), generatedAt: clock }).rows[0].d52;

async function walk(plan, pullSource = source, stopAtFirst = false) {
  const { clock, times, depth, inside } = plan, { send, first } = harness(pullSource, inside), kinds = kindsOf(plan), wrong = [], wrongTime = [], files = [];
  // Everything of the file and of the oracle except the amount and origin of the high and the real clock of the quality grade,
  // which no decision reads.
  const key = (stored, state) => {
    const s = structuredClone(stored), h = s.metrics.fiftyTwoWeekHigh;
    if (h) { h.value = h.value > 0; delete h.source; delete h.asOf; }
    if (s._quality) delete s._quality.computedAt;
    return JSON.stringify([s, state && state.time]);
  };
  const full = await send(first, FULL, 150, D24, clock(0)), starts = roots(clock(0));
  let level = starts.map(r => ({ stored: rootFile(r, full), state: r.state, trail: [r.name] })), runs = 0;
  const seen = new Set(level.map(n => key(n.stored, n.state)));
  for (let step = 1; step <= depth; step++) {
    const next = [], now = clock(step);
    for (const node of level) for (const k of kinds) {
      const value = 120 + step; // differs from every earlier high, so a kept and a new one cannot be confused
      const state = oracle(node.state, k, value, known(times[k.time], now)), stored = await send(node.stored, k, value, times[k.time], now);
      const trail = [...node.trail, label(k)], high = stored.metrics.fiftyTwoWeekHigh, shown = high?.value ?? null;
      runs++;
      // Every high that leaves a run says at once when its message was sent, or null: never a missing field, never a time still to be judged.
      if (state && shown === state.value && high.regularMarketTime !== state.time) wrongTime.push(`${trail.join(' > ')}: time ${high.regularMarketTime}, oracle ${state.time}`);
      if (shown !== (state ? state.value : null)) wrong.push(`${trail.join(' > ')}: high ${shown}, oracle ${state && state.value}`);
      if (stopAtFirst && wrong.length + wrongTime.length) return { wrong, wrongTime };
      if (shown !== (state ? state.value : null)) continue;
      const id = key(stored, state);
      if (!seen.has(id)) { seen.add(id); next.push({ stored, state, trail }); files.push([stored, state, now]); }
    }
    level = next;
  }
  const sequences = Array.from({ length: depth }, (_, i) => starts.length * kinds.length ** (i + 1)).reduce((a, b) => a + b);
  return { wrong, wrongTime, runs, states: seen.size, files, open: level.length, sequences, kinds: kinds.length, roots: starts.length };
}

(async () => {
  for (const plan of [INSIDE, MOVING, STILL]) {
    const started = Date.now(), { wrong, wrongTime, runs, states, files, open, sequences, kinds, roots: n } = await walk(plan);
    assert.deepEqual(wrong.slice(0, 10), [], `${plan.name}: ${wrong.length} sequences keep the wrong high (and ${wrongTime.length} the wrong time)`);
    assert.deepEqual(wrongTime.slice(0, 10), [], `${plan.name}: ${wrongTime.length} sequences store the wrong time of the high`);
    // The distance the filter shows follows from exactly this high.
    let shown = 0;
    for (const [stored, state, now] of files) {
      if (!state || !(stored.marketCap.value > 0) || !(stored.price?.regularMarketPrice > 0)) continue;
      const d52 = d52Of(stored, now);
      if (d52 !== undefined) { shown++; assert.equal(d52, Math.round((PRICE / state.value - 1) * 1e4) / 100); }
    }
    assert.ok(shown > 0, 'the distance must be shown for some files');
    console.log(`PASS 52-week high, ${plan.name}: ${sequences} sequences of up to ${plan.depth} answers (${kinds} kinds, ${n} stored files) through ${states} different files in ${runs} runs of pullAll, ${open} new at the last step, ${shown} distances, ${Date.now() - started} ms`);
  }

  // The finding of the review of 28.12.2026, by name: high 125 with a time ahead of the clock, a day later high 150 with a valid earlier time.
  const { send, first } = harness(), [day1, day2] = [MOVING.clock(1), MOVING.clock(2)], { d28, d29a, d29b } = MOVING.times;
  const full = await send(first, FULL, 150, D24, MOVING.clock(0)), file = (cap, own) => rootFile({ cap, own, state: { value: 150 } }, full);
  for (const k of [DAILY, FULL]) {
    const one = await send(file(D26, null), k, 125, d29b, day1);
    assert.equal(one.metrics.fiftyTwoWeekHigh.value, 125);
    assert.equal(one.metrics.fiftyTwoWeekHigh.regularMarketTime, null, k.pull + ': a time ahead of the clock is stored as null at once');
    const two = await send(one, DAILY, 150, d29a, day2);
    assert.deepEqual([two.metrics.fiftyTwoWeekHigh.value, two.metrics.fiftyTwoWeekHigh.regularMarketTime, d52Of(two, day2)], [150, d29a, -20], k.pull);
  }
  console.log('PASS a time ahead of the clock never becomes a known one, after a daily answer and after a full pull');
  // A file as in production today (no own time): its market cap's time counts, whatever day the file is first touched.
  for (const [cap, sent, want, why] of [[D26, D24, 150, 'older message'], [D26, D26, 125, 'same message'], [D26, d28, 125, 'newer message'], [D26, undefined, 150, 'undated message'],
    [D26, NEVER.future, 150, 'message ahead of the clock'], [undefined, D24, 125, 'no known time'], [D28, D26, 125, 'cap time was ahead of the clock that received it']]) for (const clock of [day1, day2]) {
    const old = file(cap); assert.equal('regularMarketTime' in old.metrics.fiftyTwoWeekHigh, false);
    assert.equal((await send(old, DAILY, 125, sent, clock)).metrics.fiftyTwoWeekHigh.value, want, 'old file, ' + why);
  }
  console.log('PASS a stored file without the field keeps its meaning on any day');

  // The finding of the review of 28.12.2026, 11:03, by name: the same, but the time is past before the held full pull stores anything.
  {
    const { send, first } = harness(source, INSIDE.inside), { mid1, soon1 } = INSIDE.times;
    const full = await send(first, FULL, 150, D24, MOVING.clock(0));
    for (const pull of ['full', 'held']) {
      const one = await send(rootFile({ cap: D26, own: null, state: { value: 150 } }, full), { ...FULL, pull }, 125, soon1, day1);
      assert.deepEqual([one.metrics.fiftyTwoWeekHigh.value, one.metrics.fiftyTwoWeekHigh.regularMarketTime], [125, null], pull + ': the verdict on arrival is stored');
      assert.equal(one.marketCap.regularMarketTime, soon1, pull + ': the market cap keeps the stamp as sent');
      const two = await send(one, DAILY, 150, mid1, day2);
      assert.deepEqual([two.metrics.fiftyTwoWeekHigh.value, two.metrics.fiftyTwoWeekHigh.regularMarketTime, d52Of(two, day2)], [150, mid1, -20], pull);
    }
  }
  console.log('PASS a time ahead of the clock on arrival stays unknown when the clock moves on inside the pull');

  // One verdict per message, read from the source: only the arrival and the first touch of an old file compare a time with a clock,
  // nothing outside the arrival reads the raw time of an answer, and the stamp as sent goes to the market cap and its carrier only.
  const lines = source.split('\n').map(l => l.replace(/\/\/.*$/, '')), where = re => lines.filter(l => re.test(l)).map(l => l.trim());
  assert.deepEqual(where(/_usableQuoteTime\(/).length, 3, 'definition, arrival, old file: ' + where(/_usableQuoteTime\(/).join(' | '));
  assert.deepEqual(where(/(?:\bq|\bquote|\bpr|yahoo\.price|answer)\??\.regularMarketTime|_y\([^)]*'regularMarketTime'|\{ regularMarketTime,/), ['const { regularMarketTime, ...rest } = answer;']);
  assert.equal(where(/_receiveAnswer\(/).length, 4, 'definition, daily quote, full pull, mapper called directly');
  assert.equal(where(/quoteTimes\??\.high/).length, 2, 'the comparison and the builder of the high');
  assert.ok(where(/quoteTimes\??\.marketCap/).every(l => /marketCap\.regularMarketTime = |^if \(m && |\{ time: /.test(l)), where(/quoteTimes\??\.marketCap/).join(' | '));
  console.log('PASS the time of a message is judged in one place only');

  // Break once, in memory only: each of the secured places and the lasting "unknown" must turn a walk red.
  const cut = (from, to) => { assert.equal(source.split(from).length, 2, 'anchor: ' + from); return source.replace(from, () => to); };
  for (const [name, plan, mutant] of [
    ['daily run does not secure the time', STILL, cut('const heldAt = _secureHighTime(existing, newAsOf);', 'const heldAt = q.regularMarketPrice != null ? _secureHighTime(existing, newAsOf) : null;')],
    ['answer without a market cap drops the time', STILL, cut('  _secureHighTime(snapshot, observedAt);\n', '')],
    ['undated answer replaces a dated high', STILL, cut('heldAt && !(sentAt >= heldAt)', 'heldAt && sentAt && sentAt < heldAt')],
    ['unknown time is left out instead of null', MOVING, cut('return high && { ...high, regularMarketTime: quoteTimes?.high ?? null };', 'const t = quoteTimes?.high; return high && { ...high, ...(t && { regularMarketTime: t }) };')],
    ['unknown time of an old file does not last', MOVING, cut('_quoteTime(cap?.asOf) ?? now);', '_quoteTime(cap?.asOf) ?? now) ?? undefined;')],
    ['full pull writes no own time', MOVING, cut("fiftyTwoWeekHigh: _highMetric(Number", "fiftyTwoWeekHigh: _metric(Number")],
    ['time of an old file is judged by the clock of this run', MOVING, cut('_quoteTime(cap?.asOf) ?? now', 'now')],
    ['time ahead of the clock counts', MOVING, cut('iso && received && iso <= received ? iso : null', 'iso && received ? iso : null')],
    ['time equal to the clock does not count', MOVING, cut('iso <= received ? iso', 'iso < received ? iso')],
    ['a held pull judges the stored time again', INSIDE, cut("0.9, newAsOf, q.quoteTimes);", "0.9, newAsOf, { high: _usableQuoteTime(q.quoteTimes?.marketCap, newAsOf) });")],
    ['a held pull judges the time again before it compares', INSIDE, cut('const sentAt = q.quoteTimes?.high ?? null;', 'const sentAt = _usableQuoteTime(q.quoteTimes?.marketCap, newAsOf);')],
  ]) {
    const r = await walk(plan, mutant, true);
    assert.equal(r.wrong.length + r.wrongTime.length, 1, name + ' must be found');
    console.log('PASS break-once: ' + name + ' -> ' + [...r.wrong, ...r.wrongTime][0]);
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
