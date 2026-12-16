'use strict';
// DL8 F-04 (PR #198): a report newer than the FTS cache forces a fresh FTS answer. When that answer is unusable
// (fetch failed, a series failed, a module empty, or a series empty that the pre-report cache still holds), the
// pull falls back to exactly the cache path main took before this PR. Only the fundamentals clocks stay old, so the
// next run tries again; after the 28-day cache TTL the cache, and with it this fallback, ends.
// Contract change in review round 3 (14.12.): the earlier price-only retention is gone, so these cases now end
// 'ok' as on main instead of 'price-only'. Each case is checked against a reference run that uses the same cache
// dated after the report, which takes main's path without any fetch: same statuses and counts, same snapshot and
// cache files, and the same values, except the four clock fields below.
const assert = require('node:assert/strict');
const path = require('node:path');
const { fixture, snapshot, root, NOW, source } = require('./dl23-pull-fixture.js');

const ticker = 'P165EARN';
const env = { STALE_QUARTER_RELOAD: '0' };
const CLOCKS = ['fetchedAt', 'fundamentalsAsOf', 'fundamentalsTimeseriesFetchedAt', 'fundamentalsTimeseriesClockSource'];
let failed = 0;
async function check(name, run) {
  try { await run(); console.log('PASS ' + name); }
  catch (error) { failed++; console.error('FAIL ' + name + ': ' + error.message); }
}
const cachePath = symbol => path.resolve(path.join(root, 'fundamentals-cache', symbol + '.json'));
async function runArm({ symbol, opts, setup, prepare, cachedAt, pullSource }) {
  const old = snapshot(symbol);
  setup(old);
  const f = fixture({ snapshots: [old], calendar: { [symbol]: { date: '2026-09-27' } }, env, ...opts, pullSource });
  const cache = JSON.parse(f.files.get(cachePath(symbol)));
  prepare(cache);
  if (cachedAt) cache.cachedAt = cachedAt;
  f.files.set(cachePath(symbol), Buffer.from(JSON.stringify(cache)));
  const m = await f.run();
  const snapPath = path.resolve(path.join(f.out, symbol + '.json'));
  const stored = f.files.has(snapPath) ? JSON.parse(String(f.files.get(snapPath))) : null;
  const cacheAfter = f.files.has(cachePath(symbol)) ? JSON.parse(String(f.files.get(cachePath(symbol)))) : null;
  return { old, f, m, stored, cacheAfter };
}
// _quality.computedAt is wall-clock time of the quality pass, not data.
const withoutClocks = s => s && { ...s, _quality: s._quality && { ...s._quality, computedAt: undefined },
  meta: Object.fromEntries(Object.entries(s.meta).filter(([k]) => !CLOCKS.includes(k))) };
const withoutCachedAt = c => c && { ...c, cachedAt: undefined };
function diffPaths(a, b, at = '', out = []) {
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffPaths(a[k], b[k], at + '.' + k, out);
  } else out.push(at + ': ' + JSON.stringify(a) + ' vs ' + JSON.stringify(b));
  return out;
}
const summary = m => JSON.stringify({ n_ok: m.n_ok, n_failed: m.n_failed, results: m.results, failures: m.failures });

// Runs the case on the pre-report cache and on the reference (same cache, dated after the report).
async function fallbackCase(spec, pullSource = source) {
  const { symbol = ticker, opts = {}, setup = () => {}, prepare = () => {}, reason } = spec;
  const head = await runArm({ symbol, opts, setup, prepare, pullSource });
  const ref = await runArm({ symbol, opts, setup, prepare, cachedAt: '2026-09-28T02:17:00Z', pullSource });
  assert.equal(ref.f.calls.filter(c => c[1].includes('/')).length, 0, 'reference must reuse the cache without a fetch');
  assert.equal(summary(head.m), summary(ref.m), 'statuses and counts as on main');
  assert.equal(!!head.stored, !!ref.stored, 'snapshot file as on main');
  assert.deepEqual(diffPaths(withoutCachedAt(head.cacheAfter), withoutCachedAt(ref.cacheAfter)), [], 'cache file as on main');
  assert.deepEqual(diffPaths(withoutClocks(head.stored), withoutClocks(ref.stored)), [], 'snapshot values as on main');
  if (head.stored) {
    for (const k of ['fetchedAt', 'fundamentalsAsOf', 'fundamentalsTimeseriesFetchedAt']) {
      assert.equal(head.stored.meta[k], head.old.meta[k], k + ' must stay at the pre-report value');
    }
  }
  if (reason) {
    assert.equal(head.f.logs.filter(l => l.includes('::warning::' + symbol + ' earnings refresh: ' + reason)).length, 1,
      'one warning line: ' + reason);
  }
  return head;
}

const noSummaryPrice = { price: { regularMarketPrice: null, currency: 'USD', marketCap: 1e12 },
  financialData: { financialCurrency: 'USD' }, quoteType: { quoteType: 'EQUITY' } };
const undated = s => { for (const k of Object.keys(s.timeseries)) if (k.endsWith('Ends')) delete s.timeseries[k]; };
const quarterOnlyNI = s => {
  for (const k of ['revenueQ', 'opIncQ', 'grossProfitQ', 'revenueQEnds', 'opIncQEnds', 'grossProfitQEnds']) s.timeseries[k] = [];
};
const cases = [
  { name: 'fetch failed', opts: { ftsFails: true }, reason: 'FTS fetch failed; using pre-report FTS cache' },
  { name: 'cash-flow series failed', opts: { annualFails: 'cash-flow' }, reason: 'FTS series failed; using pre-report FTS cache' },
  { name: 'quarterly series failed', opts: { quarterFails: true }, reason: 'FTS series failed; using pre-report FTS cache' },
  { name: 'all empty with a schema repair', opts: { annualEmpty: true, quarterEmpty: true },
    // Keeps the cache's SGA/depreciation rows: without them main bypasses the cache for a schema repair (Tag 211l).
    setup: s => { delete s.annual.annualBalance[0].currentAssets; }, prepare: () => {}, reason: 'FTS series failed' },
  { name: 'all empty with a currency repair', opts: { annualEmpty: true, quarterEmpty: true },
    setup: s => { s.meta.reportingCurrency = 'EUR'; }, reason: 'FTS series failed' },
  { name: 'all empty on an undated snapshot', opts: { annualEmpty: true, quarterEmpty: true }, setup: undated, reason: 'FTS series failed' },
  { name: 'all empty with a manual full pull', opts: { annualEmpty: true, quarterEmpty: true, manual: [ticker] }, reason: 'FTS series failed' },
  { name: 'cash flow empty', opts: { annualEmpty: 'cash-flow' },
    setup: s => { s.annual.annualFCF = [{ value: 40 }]; s.annual.annualOCF = [{ value: 60 }]; }, reason: 'FTS series failed' },
  { name: 'cash flow empty with a manual full pull', opts: { annualEmpty: 'cash-flow', manual: [ticker] },
    setup: s => { s.annual.annualFCF = [{ value: 40 }]; }, reason: 'FTS series failed' },
  // Review round 2 (14.12.) P1: one series empty in an otherwise answered module.
  { name: 'only gross profit in the cache, income empty', opts: { annualEmpty: 'financials' },
    setup: s => { s.annual.annualRev = []; s.annual.annualGP = [{ value: 100 }]; }, reason: 'FTS series failed' },
  { name: 'only SGA in the cache, income empty', opts: { annualEmpty: 'financials' },
    setup: s => { s.annual.annualRev = []; s.annual.annualSGA = [30]; }, reason: 'FTS series failed' },
  { name: 'only depreciation in the cache, cash flow empty', opts: { annualEmpty: 'cash-flow' },
    setup: s => { s.annual.annualDepreciation = [10]; }, reason: 'FTS series failed' },
  { name: 'only quarterly NI in the cache, quarters empty, manual', opts: { quarterEmpty: true, manual: [ticker] },
    setup: quarterOnlyNI, reason: 'FTS series failed' },
  { name: 'SGA and depreciation missing from an answered module', reason: 'FTS answer empty where the pre-report cache has rows (ftsAnnualSGA, ftsAnnualDepreciation)' },
  // Review round 1 (14.12.) P2 and round 2 P2: size floor, quote endpoint and ADS hand table decide as on main.
  { name: 'failed FTS, both quotes below the size floor', opts: { ftsFails: true, quoteMarketCap: 1e8, summaryMarketCap: 1e8 } },
  { name: 'failed FTS, quote endpoint without a quote, summary below the floor', opts: { ftsFails: true, quoteMissing: true, summaryMarketCap: 1e8 } },
  { name: 'failed FTS, quote endpoint disagreeing, summary below the floor', opts: { ftsFails: true, quoteMarketCap: 1e12, summaryMarketCap: 1e8 } },
  { name: 'failed FTS without a usable summary price', opts: { ftsFails: true, quoteMissing: true, summaryResponse: noSummaryPrice },
    reason: 'FTS fetch failed; using pre-report FTS cache' },
  { name: 'failed series without a usable summary price', opts: { annualFails: 'cash-flow', quoteMissing: true, summaryResponse: noSummaryPrice } },
  { name: 'failed series without a usable summary price, quote below the floor',
    opts: { annualFails: 'cash-flow', quoteMarketCap: 1e8, summaryResponse: noSummaryPrice } },
  { name: 'ADS hand table with stale stored shares', symbol: 'HSAI', opts: { ftsFails: true,
    summaryResponse: { price: { currency: 'USD', regularMarketPrice: 5, marketCap: 6285688440 }, financialData: { financialCurrency: 'USD' },
      defaultKeyStatistics: { sharesOutstanding: 1257137688 }, quoteType: { quoteType: 'EQUITY' } } },
    setup: s => { s.meta.sharesOutstanding = 1e9; } },
];
// The fixture's default cache holds placeholder SGA/depreciation rows that its fresh answer never carries.
const completeAnswerCache = cache => { cache.payload.ftsAnnualSGA = []; cache.payload.ftsAnnualDepreciation = []; };

(async () => {
  for (const spec of cases) {
    const prepare = spec.name.startsWith('SGA and depreciation missing') ? () => {} : spec.prepare || completeAnswerCache;
    await check('fallback as on main: ' + spec.name, () => fallbackCase({ ...spec, prepare }));
  }
  await check('a complete fresh answer after the report advances both clocks', async () => {
    const { f, m, stored } = await runArm({ symbol: ticker, opts: {}, setup: () => {}, prepare: completeAnswerCache, pullSource: source });
    assert.equal(m.n_ok, 1);
    assert.equal(m.results[0].status, 'ok');
    assert.equal(f.calls.filter(c => c[1].includes('/')).length, 4);
    assert.equal(stored.meta.fundamentalsTimeseriesFetchedAt, new Date(NOW).toISOString());
    assert.equal(stored.meta.fundamentalsAsOf, new Date(NOW).toISOString());
    assert.equal(f.logs.filter(l => l.includes('earnings refresh:')).length, 0);
  });
  await check('no prior snapshot and no cache still fails', async () => {
    const f = fixture({ snapshots: [snapshot(ticker)], calendar: { [ticker]: { date: '2026-09-27' } }, env, ftsFails: true });
    f.files.delete(path.join(f.out, ticker + '.json'));
    f.files.delete(path.join(root, 'fundamentals-cache', ticker + '.json'));
    const m = await f.run();
    assert.equal(m.n_failed, 1);
    assert.equal(m.n_ok, 0);
    assert.equal(m.results.length, 0);
  });
  // Each guard is load-bearing: removing it on a copied source turns its case red.
  const mutations = [
    ['early fallback', "if (earningsCacheFallback) useRepairFTSCache('FTS fetch failed');", "if (false) useRepairFTSCache('FTS fetch failed');", cases[0]],
    ['empty module', "const earningsFtsPartialFailure = ftsFailure.failedSeries > 0 || !fts._quarterlySucceeded || emptyModule;",
      "const earningsFtsPartialFailure = ftsFailure.failedSeries > 0 || !fts._quarterlySucceeded;", cases[7]],
    ['emptied series', 'if (emptiedVsCache.length) {', 'if (false) {', cases[13]],
  ];
  for (const [name, from, to, spec] of mutations) {
    await check('guard "' + name + '" breaks red on copied source', async () => {
      assert.equal(source.split(from).length, 2, 'guard text must occur once: ' + name);
      const broken = source.replace(from, to);
      const prepare = spec.name.startsWith('SGA and depreciation missing') ? () => {} : completeAnswerCache;
      await assert.rejects(() => fallbackCase({ ...spec, prepare }, broken), { code: 'ERR_ASSERTION' });
      console.log('RED CONFIRMED ' + name);
    });
  }
  process.exitCode = failed ? 1 : 0;
})().catch(error => { console.error(error); process.exitCode = 1; });
