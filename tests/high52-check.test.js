'use strict';
// lib/high52-check.js (28.12.2026): the filter shows no distance to a stored 52-week high that the own closes contradict, never says so
// untruly and loses no right value. Real rows of 26.12.2026, the cases of the Codex review of 28.12.2026, and random price series
// against an oracle that knows the true prices. Interim, removed together with the rule when PR #264 takes the high daily.
// Switches: --prove-red-rule (the writer without the rule, as before the change), --states=N (random states, default 20000).
// The run day of the fixtures, set before the first require: lib/market-cap-guard.js reads it once, else it takes the real clock.
process.env.RUN_DATE_UTC = '2026-12-26';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../lib/price-history-store.js');
const { highContradicted, loadContradictedHighs, HIGH_CONTRADICTED } = require('../lib/high52-check.js');
const { buildUniverse, validateUniverse, build } = require('../scripts/write-filter-universe.js');
const { explained } = require('../scripts/feed-fill-guard.js');
const { run: checkExpectations } = require('../scripts/tageslauf-erwartungen.js');
const { firms } = require('./fixtures/high52-closes-20261226.json');

const DATA_DAY = '2026-12-26', AT = '2026-12-26T10:07:12.109Z', DAY = 864e5;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'high52-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const closes = t => Array.from({ length: firms[t].bars.length / 2 }, (_, i) => ({ date: iso(Date.parse(firms[t].first) + firms[t].bars[2 * i] * DAY), close: firms[t].bars[2 * i + 1] }));
const snap = (ticker, f = firms[ticker]) => ({
  meta: { ticker, name: 'Firm ' + ticker, sector: 'Technology', industry: 'Software', reportingCurrency: 'USD', fxConverted: true, asOf: AT, ...f.meta },
  marketCap: { value: 1e9, asOf: AT, regularMarketTime: AT }, price: { regularMarketPrice: f.price, currencyUnit: 'USD' },
  metrics: { fiftyTwoWeekHigh: { value: f.high, asOf: f.asOf } }, annual: {}, timeseries: {} });
const distance = (price, high) => Math.min(0, (price / high - 1) * 100);
const HELD = ['CTY', '003013.SZ', 'MAHABANK.NS'];

// A plain listing: closes per weekday, price = last close, stored high in USD at the rate of the pull day.
const weekdays = (last, n) => { const out = []; for (let t = Date.parse(last); out.length < n; t -= DAY) if (![0, 6].includes(new Date(t).getUTCDay())) out.unshift(iso(t)); return out; };
const listing = ({ high, price, pulledOn = '2026-12-01', pull = 1, now = pull, currency = 'EUR', reporting = currency, stampedOn = pulledOn }) => snap('X', {
  price: price * now, high: high * pull, asOf: pulledOn + 'T12:00:00.000Z',
  meta: { tradingCurrency: currency, tradingCurrencyOriginal: currency, reportingCurrencyOriginal: reporting, tradingFxRateApplied: now, fxRateApplied: pull, fxRateSourceReporting: 'fx-rates.json @ ' + stampedOn + 'T09:00:00.000Z' } });
const DAYS = weekdays('2026-12-25', 40);
const bars = tops => DAYS.map(date => ({ date, close: tops[date] ?? 100 }));
const TWO = { '2026-12-08': 112, '2026-12-09': 110 };

test('real rows of 26.12.2026: held rows are far from the vendor high of the day, right rows stay', () => {
  for (const t of HELD) {
    assert.equal(highContradicted(closes(t), snap(t), DATA_DAY), true, t);
    assert.ok(Math.abs(firms[t].shown - distance(firms[t].price / firms[t].meta.tradingFxRateApplied, firms[t].vendorHigh)) > 4, t);
  }
  for (const t of ['HVPE.L', '000858.SZ']) assert.equal(highContradicted(closes(t), snap(t), DATA_DAY), false, t);
});

test('known limit: a split (TECHM.NS) and a high older than 52 weeks (KAYNES.NS) are not recognised', () => {
  for (const t of ['TECHM.NS', 'KAYNES.NS']) assert.equal(highContradicted(closes(t), snap(t), DATA_DAY), false, t);
});

test('HVPE.L: the wrong close of 21.12.2026 proves nothing, not when repeated and not when its currency is comparable', () => {
  const f = firms['HVPE.L'], own = closes('HVPE.L'), bad = own.find(b => b.date === '2026-12-21');
  const rate = f.meta.tradingFxRateApplied, comparable = { ...f, meta: { ...f.meta, reportingCurrencyOriginal: 'GBp', fxRateApplied: rate, fxRateSourceReporting: 'fx-rates.json @ 2026-12-15T09:00:00.000Z' } };
  assert.ok(f.shown - distance(f.price / rate, bad.close) > 20, 'taken alone it would empty a right -4.52');
  for (const series of [own, [...own, { ...bad }], own.map(b => (b.date === '2026-12-22' ? { ...b, close: bad.close } : b))]) {
    for (const firm of [f, comparable]) assert.equal(highContradicted(series, snap('HVPE.L', firm), DATA_DAY), false);
  }
});

test('confirmation: two neighbouring days with different closes, both after the pull', () => {
  const run = (tops, change) => highContradicted(bars(tops), listing({ high: 100, price: 100, ...change }), DATA_DAY);
  assert.equal(run(TWO), true);
  assert.equal(run({ '2026-12-08': 112 }), false, 'one day');
  assert.equal(run({ '2026-12-08': 112, '2026-12-09': 112 }), false, 'a repeated close counts once');
  assert.equal(run({ '2026-12-08': 112, '2026-12-15': 110 }), false, 'two single days that no neighbour supports');
  assert.equal(run(TWO, { pulledOn: '2026-12-08' }), false, 'only one of the days lies after the pull');
  assert.equal(run({ '2026-12-08': 102.9, '2026-12-09': 102.8 }), false, 'below 3 points');
  assert.equal(run({ '2026-12-08': 150, '2026-12-09': 148 }), false, 'a step of more than 25 percent');
  assert.equal(highContradicted([...bars(TWO), { date: '2026-12-08', close: 90 }], listing({ high: 100, price: 100 }), DATA_DAY), false, 'two closes for one day');
  assert.equal(highContradicted(bars(TWO).reverse(), listing({ high: 100, price: 100 }), DATA_DAY), true, 'any order');
});

test('currency: a move of the rate is no higher price; without the rate of the pull day the rule is silent', () => {
  const run = change => highContradicted(bars({ ...TWO, '2026-12-25': 90 }), listing({ high: 112, price: 90, ...change }), DATA_DAY);
  for (const now of [0.8, 0.95, 1, 1.05, 1.1, 1.3]) assert.equal(run({ now }), false, 'high 112 was never exceeded, rate ' + now);
  const held = change => highContradicted(bars(TWO), listing({ high: 100, price: 100, pull: 1.1, ...change }), DATA_DAY);
  assert.equal(held({}), true);
  assert.equal(held({ reporting: 'USD' }), false);
  assert.equal(held({ stampedOn: '2026-11-30' }), false);
  const s = listing({ high: 100, price: 100 }); s.meta.fxRateSourceReporting = 'hardcoded-fallback';
  assert.equal(highContradicted(bars(TWO), s, DATA_DAY), false);
  assert.equal(held({ now: 1.02 }), false, 'the rate already hides the gap in the shown value');
});

test('silent on an old series, a foreign price, missing or broken input', () => {
  const s = listing({ high: 100, price: 100 }), old = weekdays('2026-12-18', 40).map(date => ({ date, close: TWO[date] ?? 100 }));
  assert.equal(highContradicted(old, s, DATA_DAY), false, 'newest close 8 days old');
  assert.equal(highContradicted([...bars(TWO), { date: '2026-12-28', close: 100 }], s, DATA_DAY), false, 'a close after the data day');
  const foreign = listing({ high: 100, price: 103 }); foreign.marketCap.regularMarketTime = '2026-12-25T21:00:00.000Z';
  assert.equal(highContradicted(bars(TWO), foreign, DATA_DAY), false, 'a quote of the same day must be the newest close');
  for (const series of [undefined, null, [], [null, {}, { date: 'x', close: 1 }, { date: '2026-12-08', close: NaN }]]) assert.equal(highContradicted(series, s, DATA_DAY), false);
  for (const broken of [undefined, {}, { metrics: {} }, { ...s, metrics: { fiftyTwoWeekHigh: { value: 100 } } }, { ...s, price: null }, { ...s, meta: undefined }]) assert.equal(highContradicted(bars(TWO), broken, DATA_DAY), false);
  assert.equal(highContradicted(bars(TWO), listing({ high: 112, price: 100, pulledOn: '2026-12-26' }), DATA_DAY), false, 'a high of the day, as PR #264 writes it');
});

test('quote one day ahead of the newest close (CTY on 23.12.2026): a rise does not silence the rule, every doubt about the scale does', () => {
  const all = closes('CTY'), upTo = day => all.filter(b => b.date <= day), price = all.find(b => b.date === '2026-12-22').close, last = upTo('2026-12-21').at(-1).close;
  const run = ({ p = price, time = '2026-12-22T21:00:00.000Z', by = 1 } = {}) => {
    const s = snap('CTY', { ...firms.CTY, price: p }); s.marketCap.regularMarketTime = time;
    return highContradicted(upTo('2026-12-21').map(b => ({ ...b, close: b.close * by })), s, '2026-12-23');
  };
  assert.ok(price / last > 1.04 && price / last < 1.05, 'the real step, more than PRICE_REL');
  assert.equal(distance(price, firms.CTY.high), 0, 'shown on 23.12.2026');
  assert.ok(distance(price, Math.max(...all.filter(b => b.date <= '2026-12-22').map(b => b.close))) < -15, 'right by the own closes');
  assert.equal(run(), true);
  for (const time of [null, '2026-12-21T21:00:00.000Z', '2026-12-18T21:00:00.000Z', '2026-12-24T21:00:00.000Z']) assert.equal(run({ time }), false, 'quote time ' + time);
  for (const by of [1.1, 1.2, 1.25, 1.5, 2, 100]) assert.equal(run({ by }), false, 'closes in a unit ' + by + ' times too large');
  for (const by of [0.01, 0.1, 0.5, 2 / 3]) assert.equal(run({ by }), false, 'closes in a unit ' + by + ' times too small');
  for (const cut of [1.05, 1.1, 1.2, 1.5, 2]) assert.equal(run({ p: last / cut }), false, 'a price below the newest close, as after a bonus issue');
});

const YEAR = weekdays('2026-12-25', 300);
// Random states. The generator knows the true path in today's share units; the oracle below uses only that truth and the raw stored
// rows, no code and no constant of the rule. Two neighbouring wrong days and splits smaller than 3:2 are outside what closes can show.
function randomState(rnd) {
  const pick = list => list[Math.floor(rnd() * list.length)], days = YEAR, n = days.length;
  const vol = pick([0.004, 0.012, 0.025, 0.045]), path_ = [], high = [];
  let c = 50 + rnd() * 100;
  for (let i = 0; i < n; i++) { c *= Math.exp(vol * (rnd() + rnd() + rnd() - 1.5) * 2 + (rnd() < 0.004 ? (rnd() - 0.5) * 0.6 : 0)); path_.push(c); high.push(c * (1 + vol * rnd() * 1.5)); }
  const at = n - 2 - Math.floor(rnd() * 45), pulledOn = days[at];
  const splitAt = rnd() < 0.35 ? pick([at - 1 - Math.floor(rnd() * 100), at + 1 + Math.floor(rnd() * (n - at - 1))]) : null;
  const factor = splitAt === null ? 1 : pick([1.5, 2, 3, 10, 0.5, 0.1]), restated = rnd() < 0.5;
  const unitAtPull = splitAt !== null && splitAt > at ? factor : 1;
  const lastYear = (from, to) => { let m = 0; for (let i = 0; i <= to; i++) if (days[i] >= from) m = Math.max(m, high[i]); return m; };
  // The quote can be a day or two ahead of the closes, sometimes over a small bonus issue on its own day that no close shows yet.
  const lag = rnd() < 0.3 ? 1 + Math.floor(rnd() * 2) : 0, bonus = lag && rnd() < 0.3 ? pick([1.1, 1.2, 1.25]) : 1;
  const ex = path_[n - 1] / path_[n - 1 - lag] < Math.sqrt(bonus) ? bonus : 1; // a rise that hides most of a bonus issue is outside what closes can show
  const trueHigh = Math.max(lastYear('2025-12-26', n - 2) / ex, high[n - 1]), highAtPull = lastYear(iso(Date.parse(pulledOn) - 365 * DAY), at) * unitAtPull;
  let rows = path_.map((close, i) => ({ date: days[i], close: close * (!restated && splitAt !== null && i < splitAt ? factor : 1) }));
  const did = new Set([splitAt === null ? 'no split' : splitAt > at ? 'split after the pull' : 'split before the pull']);
  if (lag) { rows = rows.slice(0, n - lag); did.add('quote ahead'); } if (ex > 1) did.add('bonus issue on the quote day');
  for (let k = Math.floor(rnd() * 4), i = at + 1; k > 0 && i < n - 1 - lag; k--) { // wrong single days, some carried to the next day or doubled
    i += Math.floor(rnd() * 8); if (i >= n - 1 - lag) break;
    rows[i].close *= Math.exp((rnd() - 0.4) * pick([0.1, 0.4, 1.4])); did.add('wrong day');
    if (rnd() < 0.3 && i + 1 < n - 1 - lag) { rows[i + 1].close = rows[i].close; did.add('wrong day carried'); i++; }
    i += 2;
  }
  if (rnd() < 0.3) { for (let k = 0; k < 5; k++) rows.push({ ...pick(rows) }); did.add('doubled rows'); }
  if (rnd() < 0.05) { rows.push({ date: pick(days), close: path_[n - 1] * (0.5 + rnd()) }); did.add('two closes for one day'); }
  if (rnd() < 0.15) { const cut = days[n - 1 - Math.floor(rnd() * 25)]; rows = rows.filter(b => b.date <= cut); did.add('series ends early'); }
  if (rnd() < 0.3) { rows.sort(() => rnd() - 0.5); did.add('shuffled'); }
  const pull = Math.exp((rnd() - 0.5) * 6), now = rnd() < 0.6 ? pull * (1 + (rnd() - 0.5) * 0.3) : pull;
  if (now !== pull) did.add('rate moved');
  const kind = rnd(), change = kind < 0.1 ? { reporting: 'USD' } : kind < 0.2 ? { stampedOn: '2026-01-05' } : kind < 0.4 ? { currency: 'USD', pull: 1, now: 1 } : {};
  const price = path_[n - 1] / ex * (1 + (rnd() - 0.5) * 0.004);
  const s = listing({ high: highAtPull, price, pulledOn, pull, now, ...change }), rate = change.now ?? now;
  return { rows, s, pulledOn, highAtPull, did, shown: distance(price * rate, highAtPull * (change.pull ?? pull)), truth: distance(price, trueHigh) };
}
const seeded = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** What must hold for a withheld value: the sentence is true of the stored rows, and the value really was wrong. */
function oracle(state) {
  const above = new Set(state.rows.filter(b => b.date > state.pulledOn && b.close > state.highAtPull).map(b => b.date));
  if (above.size < 2) return 'untrue sentence';
  return Math.abs(state.shown - state.truth) < 2.99 ? 'right value emptied' : null;
}
function sweep(rule, states) {
  const rnd = seeded(20261228), faults = {}, seen = {}; let held = 0;
  for (let i = 0; i < states; i++) {
    const state = randomState(rnd);
    if (!rule(state)) continue;
    held++; for (const d of state.did) seen[d] = (seen[d] || 0) + 1;
    const fault = oracle(state); if (fault) faults[fault] = (faults[fault] || 0) + 1;
  }
  return { held, seen, faults };
}
test('random price series against the oracle: never an untrue sentence, never a right value emptied', () => {
  const states = Number(process.argv.find(a => a.startsWith('--states='))?.slice(9) || 20000);
  const result = sweep(state => highContradicted(state.rows, state.s, DATA_DAY), states);
  console.log(states + ' states: ' + JSON.stringify(result));
  assert.deepEqual(result.faults, {});
  assert.ok(result.held > states / 200, 'the rule is not silent everywhere');
  for (const d of ['no split', 'split after the pull', 'split before the pull', 'wrong day', 'wrong day carried', 'doubled rows', 'series ends early', 'shuffled', 'rate moved', 'quote ahead']) assert.ok(result.seen[d] > 0, 'held at least once with: ' + d);
  // The oracle itself must be able to fail: the first version's idea, one higher close in the mixed currency, breaks both promises.
  const naive = sweep(state => state.rows.some(b => b.date > state.pulledOn && b.close > 1.03 * state.s.metrics.fiftyTwoWeekHigh.value / state.s.meta.tradingFxRateApplied), 3000);
  assert.ok(naive.faults['untrue sentence'] > 0 && naive.faults['right value emptied'] > 0);
});

test('expectations: every improvement passes, 0 and any newly pulled value included; only the refuted value fails', async () => {
  const file = path.join(__dirname, '..', 'data-health', 'erwartungen', 'pr-d52-1228.json'), dir = path.join(temp, 'erwartung');
  const old = {}; for (const e of JSON.parse(fs.readFileSync(file, 'utf8'))) if (e.muster) old[e.ticker] = { asOf: /\d{4}-\d\d-\d\d/.exec(e.muster)[0], d52: Number('-' + /standen bei \S+ ([\d,]+) Prozent/.exec(e.grund)[1].replace(',', '.')), right: Number('-' + /waren es ([\d,]+) Prozent/.exec(e.grund)[1].replace(',', '.')) };
  assert.equal(Object.keys(old).length, 3);
  fs.mkdirSync(path.join(dir, 'filter'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ generated_at: '2026-12-29T10:00:00.000Z', branches: ['energy'] }));
  const failed = async value => {
    const rows = [{ t: 'OTHER', d52: -5, asOf: '2026-12-29', aus: [] }, ...Object.entries(old).map(([t, o]) => ({ t, asOf: o.asOf, aus: [], ...value(o) }))];
    fs.writeFileSync(path.join(dir, 'filter', 'universum.json'), JSON.stringify({ rows }));
    return (await checkExpectations({ exportBase: dir, erwartungen: file })).report.ergebnisse.filter(e => e.urteil !== 'erfüllt').length;
  };
  assert.equal(await failed(() => ({ aus: [HIGH_CONTRADICTED] })), 0, 'withheld');
  assert.equal(await failed(() => ({ d52: 0 })), 0, 'exactly at the high');
  assert.equal(await failed(o => ({ d52: o.right })), 0, 'the right value of 25.12.');
  for (const d52 of [0, -0.01, -3, -12.8, -26.57, -52.32, -80]) assert.equal(await failed(() => ({ d52, asOf: '2026-12-28' })), 0, 'newly pulled ' + d52);
  assert.equal(await failed(o => ({ d52: o.d52 })), 3, 'the refuted value');
});

test('a failed or damaged price read silences the rule and is logged, the caller goes on', t => {
  const s = snap('CTY'), warned = [];
  t.mock.method(console, 'warn', line => warned.push(line));
  let read = () => { throw new Error('injected read failure'); };
  t.mock.method(store, 'loadShard', () => read()); // one mock: stacked ones are not undone in order
  assert.equal(loadContradictedHighs(temp, [s], DATA_DAY).size, 0);
  assert.equal(warned.length, 1);
  assert.match(warned[0], /^::warning::\[high52-check\] rule skipped.*injected read failure/);
  for (const shard of [null, { CTY: 7 }, { CTY: [null] }]) { read = () => shard; assert.equal(loadContradictedHighs(temp, [s], DATA_DAY).size, 0); }
});

test('filter row: only d52 and one sentence change; the guard counts it as explained, the validator rejects both together', () => {
  const tickers = Object.keys(firms), snapshots = tickers.map(t => snap(t)), excluded = new Map(tickers.map(t => [t, ['non-us']]));
  store.saveAll(temp, Object.fromEntries(tickers.map(t => [t, closes(t)])));
  const contradictedHighs = process.argv.includes('--prove-red-rule') ? new Set() : loadContradictedHighs(temp, snapshots, DATA_DAY);
  const before = buildUniverse({ snapshots, excluded, generatedAt: AT }).rows, feed = buildUniverse({ snapshots, excluded, contradictedHighs, generatedAt: AT });
  assert.deepEqual(validateUniverse(feed, 1000), []);
  for (const [i, row] of feed.rows.entries()) {
    const old = before[i];
    assert.ok(Math.abs(old.d52 - firms[row.t].shown) <= 0.011, row.t);
    if (!HELD.includes(row.t)) { assert.deepEqual(row, old); continue; }
    const { d52, aus, ...rest } = old, { aus: ausNow, ...now } = row;
    assert.equal(row.d52, undefined, row.t);
    assert.deepEqual(now, rest); assert.deepEqual(ausNow, [...aus, HIGH_CONTRADICTED]);
    assert.equal(explained(row, 'd52'), true); assert.equal(explained(row, 'ath'), false);
    const both = structuredClone(feed); both.rows[i].d52 = d52;
    assert.ok(validateUniverse(both, 1000).some(e => e.includes('d52 beside a contradicted 52-week high')));
  }
});

test('one sentence that names the field first, without a cause, a time or a promise', () => {
  assert.equal(HIGH_CONTRADICTED, 'Abstand zum 52-Wochen-Hoch wird nicht gezeigt, weil das gespeicherte Hoch nicht zu unseren gespeicherten Schlusskursen passt.');
  assert.equal(HIGH_CONTRADICTED.match(/\./g).length, 1);
});

test('the writer itself reads the closes, withholds the value, and survives a failure of that read', t => {
  const dir = path.join(temp, 'run'), snapshotsDir = path.join(dir, 'snapshots'), v1Dir = path.join(dir, 'v1'), tickers = ['CTY', 'HVPE.L'];
  fs.mkdirSync(snapshotsDir, { recursive: true }); fs.mkdirSync(path.join(v1Dir, 'full'), { recursive: true });
  const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
  for (const ticker of tickers) write(path.join(snapshotsDir, ticker + '.json'), snap(ticker));
  write(path.join(dir, 'watchlist.json'), tickers.map(ticker => ({ ticker })));
  const header = { schema: 'findash-export/v1', generated_at: AT, generatedFromSnapshots: 2 };
  write(path.join(v1Dir, 'index.json'), { ...header, branches: ['energy'] });
  write(path.join(v1Dir, 'full', 'energy.json'), { ...header, profitable: [], unprofitable: [] });
  write(path.join(v1Dir, 'excluded.json'), { ...header, rows: [{ beine: tickers.map(ticker => ({ ticker, reason: 'non-us' })) }] });
  store.saveAll(dir, Object.fromEntries(tickers.map(ticker => [ticker, closes(ticker)])));
  const run = () => build({ snapshotsDir, v1Dir, watchlistFile: path.join(dir, 'watchlist.json'), athFile: path.join(dir, 'none.json'), pricesDir: dir }).feed.rows.map(r => [r.t, r.d52]);
  assert.deepEqual(run(), [['CTY', undefined], ['HVPE.L', firms['HVPE.L'].shown]]);
  const read = store.loadShard; let calls = 0;
  t.mock.method(store, 'loadShard', (...args) => { if (new Error().stack.includes('loadContradictedHighs')) { calls++; throw new Error('injected'); } return read(...args); });
  t.mock.method(console, 'warn', () => {});
  assert.deepEqual(run(), [['CTY', firms.CTY.shown], ['HVPE.L', firms['HVPE.L'].shown]]);
  assert.equal(calls, 1);
});
