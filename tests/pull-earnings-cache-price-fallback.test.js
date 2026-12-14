'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { fixture, snapshot, root, NOW, source } = require('./dl23-pull-fixture.js');

const ticker = 'P165EARN';
const calendar = { [ticker]: { date: '2026-09-27' } };
const env = { STALE_QUARTER_RELOAD: '0' };
let failed = 0;
async function check(name, run) {
  try { await run(); console.log('PASS ' + name); }
  catch (error) { failed++; console.error('FAIL ' + name + ': ' + error.message); }
}
async function retainedCase(options, reason) {
  const old = snapshot(ticker);
  const f = fixture({ snapshots: [old], calendar, env, quotePrice: 123, quoteMarketCap: 1.1e12, summaryMarketCap: 1.1e12, ...options });
  const m = await f.run();
  assert.equal(m.n_failed, 0);
  assert.equal(m.n_ok, 1);
  assert.equal(m.results[0].status, 'price-only');
  assert.equal(m.results[0].fundamentalsRetainedReason, 'earnings refresh: ' + reason);
  const stored = f.stored(ticker);
  assert.equal(stored.meta.asOf, new Date(NOW).toISOString());
  assert.equal(stored.price.regularMarketPrice, 123);
  assert.equal(stored.marketCap.value, 1.1e12);
  assert.equal(stored.meta.fundamentalsAsOf, old.meta.fundamentalsAsOf);
  assert.equal(stored.meta.fundamentalsTimeseriesFetchedAt, old.meta.fundamentalsTimeseriesFetchedAt);
  assert.deepEqual(stored.annual.annualRev, old.annual.annualRev);
  assert.deepEqual(stored.timeseries.revenueQ, old.timeseries.revenueQ);
  assert.equal(f.logs.filter(line => line.includes('::warning::' + ticker + ' earnings refresh: ' + reason)).length, 1);
  return f;
}
const quoteCalls = f => f.calls.filter(c => c[1] === 'quote').length;

const repairGuard = 'const earningsRepairNeeded = staleSchema || staleCurrency || vollPullAngefordert || !!canonical.meta._reportingCcyHandTableConflict;';
assert.equal(source.split(repairGuard).length, 2, 'repair guard must occur once');
const repairCases = [
  {
    name: 'schema-stale', guard: 'staleSchema',
    setup(old) {
      delete old.annual.annualBalance[0].currentAssets;
    },
    repaired(stored) { assert.equal(stored.annual.annualBalance[0].currentAssets, 200); },
  },
  {
    name: 'currency-stale', guard: 'staleCurrency',
    setup(old) { old.meta.reportingCurrency = 'EUR'; },
    repaired(stored) {
      assert.equal(stored.meta.reportingCurrency, 'USD');
      assert.equal(stored.meta.reportingCurrencyOriginal, 'USD');
    },
  },
  {
    name: 'manual full pull', guard: 'vollPullAngefordert', options: { manual: [ticker] },
    setup() {},
    repaired(stored) { assert.equal(stored.meta.reportingCurrencyOriginal, 'USD'); },
  },
  {
    name: 'reporting hold', ticker: 'PSQL', guard: '!!canonical.meta._reportingCcyHandTableConflict',
    options: { summaryResponse: { price: { currency: 'USD', regularMarketPrice: 123, marketCap: 1.1e12 },
      financialData: { financialCurrency: 'USD' }, quoteType: { quoteType: 'EQUITY' } } },
    setup(old) {
      Object.assign(old.meta, { reportingCurrencyOriginal: 'EUR', fxConverted: true, fxRateApplied: 1.2 });
    },
    repaired(stored) { assert.match(stored.meta._reportingCcyHandTableConflict, /USD != row EUR/); },
  },
];

async function repairCase(spec, pullSource = source, extra = {}) {
  const symbol = spec.ticker || ticker;
  const old = snapshot(symbol);
  spec.setup(old);
  const f = fixture({ snapshots: [old], calendar: { [symbol]: { date: '2026-09-27' } }, env,
    quotePrice: 123, quoteMarketCap: 1.1e12, ftsFails: true, ...spec.options, ...extra, pullSource });
  // The cache comes from the original stored packet; the schema repair has a newer field in the cache.
  if (spec.name === 'schema-stale') {
    const cachePath = path.join(root, 'fundamentals-cache', symbol + '.json');
    const cache = JSON.parse(f.files.get(cachePath));
    cache.payload.ftsBalance[0].currentAssets = 200;
    f.files.set(cachePath, Buffer.from(JSON.stringify(cache)));
  }
  const m = await f.run();
  assert.equal(m.n_failed, 0, JSON.stringify(m.results));
  assert.equal(m.n_ok, 1, JSON.stringify(m.results));
  assert.equal(m.results[0].status, 'ok');
  const stored = f.stored(symbol);
  assert.equal(stored._pullMode, undefined);
  assert.equal(stored.meta.fundamentalsAsOf, old.meta.fundamentalsAsOf);
  assert.equal(stored.meta.fundamentalsTimeseriesFetchedAt, old.meta.fundamentalsTimeseriesFetchedAt);
  assert.equal(stored.meta.fetchedAt, old.meta.fetchedAt);
  spec.repaired(stored);
  const reason = extra.ftsFails === false ? 'FTS series failed' : 'FTS fetch failed';
  assert.equal(f.logs.filter(line => line.includes('::warning::' + symbol + ' earnings refresh: ' + reason + '; using pre-report FTS cache')).length, 1);
}

(async () => {
  await check('pre-report cache with failed FTS keeps fundamentals and updates price',
    () => retainedCase({ ftsFails: true }, 'FTS fetch failed'));
  await check('pre-report cache with failed cash-flow series keeps the old clock',
    () => retainedCase({ annualFails: 'cash-flow' }, 'FTS series failed'));
  // Review 14.12. round 1 (P2): below the size floor the full-pull path decides as on main (skipped-mcap, snapshot
  // and cache removed), whatever the quote endpoint answers; the retention never returns before it.
  for (const [name, opts] of [
    ['both quotes below the floor', { quoteMarketCap: 1e8, summaryMarketCap: 1e8 }],
    ['quote endpoint without a quote', { quoteMissing: true, summaryMarketCap: 1e8 }],
    ['quote endpoint disagreeing', { quoteMarketCap: 1e12, summaryMarketCap: 1e8 }],
  ]) {
    await check('pre-report cache, failed FTS, summary below the size floor (' + name + ') exits as skipped-mcap', async () => {
      const f = fixture({ snapshots: [snapshot(ticker)], calendar, env, ftsFails: true, ...opts });
      const m = await f.run();
      assert.equal(m.n_failed, 0, JSON.stringify(m.failures));
      assert.equal(m.n_ok, 0);
      assert.equal(JSON.stringify(m.results.map(r => r.status)), '["skipped-mcap"]');
      assert.equal(f.files.has(path.resolve(path.join(f.out, ticker + '.json'))), false);
      assert.equal(f.files.has(path.resolve(path.join(root, 'fundamentals-cache', ticker + '.json'))), false);
    });
  }
  // Review 14.12. round 1 (P1): an empty answer under a cache bypass is unusable; values and clocks stay.
  const emptyCase = async (name, opts, setup, expectStatus, extra = () => {}) => {
    await check(name, async () => {
      const old = snapshot(ticker);
      setup(old);
      const f = fixture({ snapshots: [old], calendar, env, quotePrice: 123, quoteMarketCap: 1.1e12, summaryMarketCap: 1.1e12, ...opts });
      const m = await f.run();
      assert.equal(m.n_failed, 0, JSON.stringify(m.failures));
      assert.equal(m.n_ok, 1);
      assert.equal(m.results[0].status, expectStatus);
      const stored = f.stored(ticker);
      assert.deepEqual(stored.annual.annualRev, old.annual.annualRev);
      assert.deepEqual(stored.timeseries.revenueQ, old.timeseries.revenueQ);
      assert.equal(stored.meta.fundamentalsAsOf, old.meta.fundamentalsAsOf);
      assert.equal(stored.meta.fundamentalsTimeseriesFetchedAt, old.meta.fundamentalsTimeseriesFetchedAt);
      assert.equal(stored.meta.fundamentalsIncomplete, old.meta.fundamentalsIncomplete);
      extra(stored, old, f);
    });
  };
  await emptyCase('all-empty FTS answer with a schema repair keeps values and clocks', { annualEmpty: true, quarterEmpty: true },
    old => { delete old.annual.annualBalance[0].currentAssets; }, 'ok');
  await emptyCase('all-empty FTS answer with a currency repair keeps values and clocks and repairs the currency',
    { annualEmpty: true, quarterEmpty: true }, old => { old.meta.reportingCurrency = 'EUR'; }, 'ok',
    stored => { assert.equal(stored.meta.reportingCurrency, 'USD'); });
  await emptyCase('all-empty FTS answer on an undated earnings-only snapshot keeps values and clocks',
    { annualEmpty: true, quarterEmpty: true },
    old => { delete old.timeseries.revenueQEnds; delete old.timeseries.grossProfitQEnds; delete old.timeseries.opIncQEnds; }, 'price-only');
  await emptyCase('empty cash-flow answer where the cache has cash flow keeps annual FCF', { annualEmpty: 'cash-flow' },
    old => { old.annual.annualFCF = [{ value: 40 }]; old.annual.annualOCF = [{ value: 60 }]; }, 'price-only',
    (stored, old, f) => {
      assert.deepEqual(stored.annual.annualFCF, [{ value: 40 }]);
      assert.equal(f.logs.filter(l => l.includes('::warning::' + ticker + ' earnings refresh: fresh FTS answer empty where the pre-report cache has rows (annualCash)')).length, 1);
    });
  // Review round 3 (13.12.), P3 second quote: the loaded quoteSummary already carries price and market cap.
  await check('retention reuses the loaded quoteSummary and survives a failing second quote', async () => {
    const f = await retainedCase({ ftsFails: true, quoteMissing: true }, 'FTS fetch failed');
    // The one quote call left is the IPO-date lookup of the full pull (Tag 106), not the retention.
    assert.equal(quoteCalls(f), 1);
    assert.equal(f.stored(ticker).marketCap.source, 'yahoo_quoteSummary');
  });
  await check('failed FTS without a usable summary price continues on the pre-report cache with the old clock', async () => {
    const old = snapshot(ticker);
    const f = fixture({ snapshots: [old], calendar, env, ftsFails: true, summaryResponse: { price: { regularMarketPrice: null,
      currency: 'USD', marketCap: 1e12 }, financialData: { financialCurrency: 'USD' }, quoteType: { quoteType: 'EQUITY' } } });
    const m = await f.run();
    assert.equal(m.n_failed, 0, JSON.stringify(m.failures));
    assert.equal(m.results[0].status, 'ok');
    const stored = f.stored(ticker);
    assert.deepEqual(stored.annual.annualRev, old.annual.annualRev);
    assert.equal(stored.meta.fundamentalsAsOf, old.meta.fundamentalsAsOf);
    assert.equal(stored.meta.fundamentalsTimeseriesFetchedAt, old.meta.fundamentalsTimeseriesFetchedAt);
    assert.equal(f.logs.filter(l => l.includes('::warning::' + ticker + ' earnings refresh: FTS fetch failed; using pre-report FTS cache, retaining fundamentals clock')).length, 1);
  });
  await check('existing period guard still handles a failed quarterly series', async () => {
    const old = snapshot(ticker);
    const f = fixture({ snapshots: [old], calendar, env, quarterFails: true, quotePrice: 123 });
    const m = await f.run();
    assert.equal(m.n_failed, 0);
    assert.equal(m.results[0].status, 'price-only');
    assert.notEqual(m.results[0].fundamentalsRetainedReason, 'earnings refresh: FTS series failed');
    assert.equal(f.stored(ticker).meta.fundamentalsAsOf, old.meta.fundamentalsAsOf);
    assert.equal(f.stored(ticker).meta.fundamentalsTimeseriesFetchedAt, old.meta.fundamentalsTimeseriesFetchedAt);
  });
  await check('no prior snapshot still fails', async () => {
    const f = fixture({ snapshots: [snapshot(ticker)], calendar, env, ftsFails: true });
    f.files.delete(path.join(f.out, ticker + '.json'));
    f.files.delete(path.join(root, 'fundamentals-cache', ticker + '.json'));
    const m = await f.run();
    assert.equal(m.n_failed, 1);
    assert.equal(m.n_ok, 0);
    assert.equal(m.results.length, 0);
  });
  for (const spec of repairCases) {
    await check(spec.name + ' repair survives failed FTS and keeps the old clock', () => repairCase(spec));
    await check(spec.name + ' guard breaks red on copied source', async () => {
      const brokenSource = source.replace(repairGuard, repairGuard.replace(spec.guard, 'false'));
      assert.notEqual(brokenSource, source, 'guard mutation must apply');
      await assert.rejects(() => repairCase(spec, brokenSource), { code: 'ERR_ASSERTION' });
      console.log('RED CONFIRMED ' + spec.name + ' guard removed');
    });
  }
  await check('manual repair uses old cache after partial FTS response', () =>
    repairCase(repairCases[2], source, { ftsFails: false, annualFails: 'cash-flow' }));
  process.exitCode = failed ? 1 : 0;
})().catch(error => { console.error(error); process.exitCode = 1; });
