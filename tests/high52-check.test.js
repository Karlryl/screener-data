'use strict';
// lib/high52-check.js (28.12.2026): the filter shows no distance to the 52-week high that the project's own closes prove wrong, and
// loses no right one. Real rows of 26.12.2026. Interim, removed together with the rule when PR #264 takes the high daily.
// Break switch: --prove-red-rule (the writer without the rule, as before the change).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../lib/price-history-store.js');
const { highDoubt, loadHighDoubts, highDoubtReason, HIGH_DOUBT_START } = require('../lib/high52-check.js');
const { buildUniverse, validateUniverse, build } = require('../scripts/write-filter-universe.js');
const { explained } = require('../scripts/feed-fill-guard.js');
const { firms } = require('./fixtures/high52-closes-20261226.json');

const DATA_DAY = '2026-12-26', AT = '2026-12-26T10:07:12.109Z';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'high52-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));

const closes = f => {
  const out = [];
  for (let i = 0; i < f.bars.length; i += 2) out.push({ date: new Date(Date.parse(f.first) + f.bars[i] * 864e5).toISOString().slice(0, 10), close: f.bars[i + 1] });
  return out;
};
const snap = (ticker, change = {}) => {
  const f = { ...firms[ticker], ...change };
  return { meta: { ticker, name: 'Firm ' + ticker, sector: 'Technology', industry: 'Software', tradingCurrency: f.currency, reportingCurrency: 'USD',
    tradingFxRateApplied: f.fx, fxRateApplied: 1, fxConverted: true, sharesOutstanding: f.shares, asOf: AT },
  marketCap: { value: f.marketCap, asOf: AT, regularMarketTime: AT }, price: { regularMarketPrice: f.price, currencyUnit: 'USD' },
  metrics: { fiftyTwoWeekHigh: { value: f.high, asOf: f.pulled + 'T12:00:00.000Z' } }, annual: {}, timeseries: {} };
};
const kind = (ticker, change, series = closes(firms[ticker]), day = DATA_DAY) => highDoubt(series, snap(ticker, change), day)?.kind ?? null;
const WRONG = { CTY: 'exceeded', 'TECHM.NS': 'split', 'KAYNES.NS': 'aged-out' };
const RIGHT = ['HVPE.L', 'NOV.DE', '000858.SZ'];
const distance = (price, high) => Math.min(0, (price / high - 1) * 100);

test('real rows of 26.12.2026: the three proven causes are found, each far from the vendor high of the day', () => {
  for (const [t, k] of Object.entries(WRONG)) {
    const f = firms[t];
    assert.equal(kind(t), k, t);
    assert.ok(Math.abs(f.shown - distance(f.price / f.fx, f.vendorHigh)) > 10, t);
  }
});

test('right values stay: a wrong close of the vendor (HVPE.L), a high within one day (NOV.DE), a gap below the limit (000858.SZ)', () => {
  for (const t of RIGHT) assert.equal(kind(t), null, t);
  // HVPE.L: without the lone-close rule the net asset value of 21.12. would empty a right -4.52.
  const f = firms['HVPE.L'], bad = closes(f).find(b => b.date === '2026-12-21').close;
  assert.ok(f.shown - distance(f.price / f.fx, bad) > 20);
});

test('the value returns with a fresh high, from a full pull or taken daily beside the old share count (PR #264)', () => {
  for (const t of Object.keys(WRONG)) {
    const f = firms[t], high = f.vendorHigh * f.fx;
    assert.equal(kind(t, { high, pulled: DATA_DAY, shares: f.marketCap / f.price }), null, t + ' full pull');
    assert.equal(kind(t, { high, pulled: DATA_DAY }), null, t + ' daily high');
  }
});

test('no proof without comparable sides: stale or missing price, unknown rate, short or missing series, no high', () => {
  for (const change of [{ price: firms.CTY.price * 1.03 }, { price: null }, { high: null }, { high: 0 }, { fx: null, currency: 'EUR' }]) assert.equal(kind('CTY', change), null, JSON.stringify(change));
  assert.equal(kind('CTY', {}, []), null);
  assert.equal(highDoubt(undefined, snap('CTY'), DATA_DAY), null);
  assert.equal(kind('CTY', { fx: null }), 'exceeded', 'a USD listing needs no rate');
  assert.equal(kind('KAYNES.NS', {}, closes(firms['KAYNES.NS']).filter(b => b.date > '2026-06-01')), null, 'half a year of closes says nothing about 52 weeks');
  const shuffled = closes(firms.CTY).reverse();
  assert.equal(kind('CTY', {}, shuffled), 'exceeded', 'any order');
});

test('gap limits: 3 points on the closes since the pull, 8 points and 95 percent for a high that left the 52 weeks', () => {
  const flat = (from, n, close) => Array.from({ length: n }, (_, i) => ({ date: new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10), close }));
  const run = (bars, high, pulled) => highDoubt(bars, snap('CTY', { price: 100, high, pulled, fx: 1, shares: 1, marketCap: 100 }), DATA_DAY)?.kind ?? null;
  const since = top => [...flat('2026-12-01', 5, 100), ...flat('2026-12-06', 2, top), ...flat('2026-12-08', 17, 100)];
  assert.equal(run(since(103.0), 100, '2026-12-01'), null); // 2.9 points
  assert.equal(run(since(103.2), 100, '2026-12-01'), 'exceeded'); // 3.1 points
  assert.equal(run(since(103.2), 100, '2026-12-10'), null, 'closes before the pull are in the high already');
  assert.equal(run([...flat('2026-12-01', 5, 100), ...flat('2026-12-06', 1, 130), ...flat('2026-12-07', 18, 100)], 100, '2026-12-01'), null, 'one lone close');
  const year = old => [...flat('2025-12-01', 10, old), ...flat('2025-12-22', 368, 100)];
  assert.equal(run(year(125), 125, '2026-12-01'), 'aged-out');
  assert.equal(run(year(117), 125, '2026-12-01'), null, 'no old close near the stored high');
  assert.equal(run(year(108), 108, '2026-12-01'), null, '7.4 points');
  assert.equal(run(year(125), 125, '2026-12-20'), null, 'the pull no longer saw that close');
});

test('filter row: only d52 and one sentence change; the guard counts it as explained, the validator rejects both together', () => {
  const tickers = Object.keys(firms), snapshots = tickers.map(t => snap(t)), excluded = new Map(tickers.map(t => [t, ['non-us']]));
  store.saveAll(temp, Object.fromEntries(tickers.map(t => [t, closes(firms[t])])));
  const highDoubts = process.argv.includes('--prove-red-rule') ? new Map() : loadHighDoubts(temp, snapshots, DATA_DAY);
  const before = buildUniverse({ snapshots, excluded, generatedAt: AT }).rows, feed = buildUniverse({ snapshots, excluded, highDoubts, generatedAt: AT });
  assert.deepEqual(validateUniverse(feed, 1000), []);
  for (const [i, row] of feed.rows.entries()) {
    const old = before[i], says = row.aus.filter(a => a.startsWith(HIGH_DOUBT_START));
    assert.ok(Math.abs(old.d52 - firms[row.t].shown) <= 0.011, row.t);
    if (!WRONG[row.t]) { assert.deepEqual(row, old); continue; }
    assert.equal(row.d52, undefined, row.t);
    assert.deepEqual(says, [highDoubtReason({ kind: WRONG[row.t], pulledOn: firms[row.t].pulled })]);
    assert.equal(explained(row, 'd52'), true); assert.equal(explained(row, 'ath'), false);
    const { d52, aus, ...rest } = old, { aus: ausNow, ...now } = row;
    assert.deepEqual(now, rest); assert.deepEqual(ausNow.filter(a => a !== says[0]), aus);
    const both = structuredClone(feed); both.rows[i].d52 = d52;
    assert.ok(validateUniverse(both, 1000).some(e => e.includes('d52 beside a disproved 52-week high')));
  }
});

test('the sentence is one findash can read: field name first, no ": " that would cut it, day in German', () => {
  assert.equal(highDoubtReason({ kind: 'exceeded', pulledOn: '2026-11-26' }),
    'Abstand zum 52-Wochen-Hoch wird nicht gezeigt, weil das gespeicherte Hoch am 26.11.2026 abgerufen wurde und die Aktie seitdem schon höher geschlossen hat.');
  for (const k of Object.values(WRONG)) assert.doesNotMatch(highDoubtReason({ kind: k, pulledOn: '2026-11-26' }), /: |undefined|[–—]/);
});

test('the writer itself reads the closes and withholds the value', () => {
  const dir = path.join(temp, 'run'), snapshotsDir = path.join(dir, 'snapshots'), v1Dir = path.join(dir, 'v1');
  fs.mkdirSync(snapshotsDir, { recursive: true }); fs.mkdirSync(v1Dir, { recursive: true });
  const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value)), tickers = ['CTY', 'HVPE.L'];
  for (const t of tickers) write(path.join(snapshotsDir, t + '.json'), snap(t));
  write(path.join(dir, 'watchlist.json'), tickers.map(ticker => ({ ticker })));
  const header = { schema: 'findash-export/v1', generated_at: AT, generatedFromSnapshots: 2 };
  write(path.join(v1Dir, 'index.json'), { ...header, branches: ['energy'] });
  fs.mkdirSync(path.join(v1Dir, 'full')); write(path.join(v1Dir, 'full', 'energy.json'), { ...header, profitable: [], unprofitable: [] });
  write(path.join(v1Dir, 'excluded.json'), { ...header, rows: [{ beine: tickers.map(ticker => ({ ticker, reason: 'non-us' })) }] });
  store.saveAll(dir, Object.fromEntries(tickers.map(t => [t, closes(firms[t])])));
  const { feed } = build({ snapshotsDir, v1Dir, watchlistFile: path.join(dir, 'watchlist.json'), athFile: path.join(dir, 'none.json'), pricesDir: dir });
  assert.deepEqual(feed.rows.map(r => [r.t, r.d52]), [['CTY', undefined], ['HVPE.L', firms['HVPE.L'].shown]]);
});
