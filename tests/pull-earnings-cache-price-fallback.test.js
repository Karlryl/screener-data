'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { fixture, snapshot, root, NOW } = require('./dl23-pull-fixture.js');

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
  const f = fixture({ snapshots: [old], calendar, env, quotePrice: 123, quoteMarketCap: 1.1e12, ...options });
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
}

(async () => {
  await check('pre-report cache with failed FTS keeps fundamentals and updates price',
    () => retainedCase({ ftsFails: true }, 'FTS fetch failed'));
  await check('pre-report cache with failed cash-flow series keeps the old clock',
    () => retainedCase({ annualFails: 'cash-flow' }, 'FTS series failed'));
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
  process.exitCode = failed ? 1 : 0;
})().catch(error => { console.error(error); process.exitCode = 1; });
