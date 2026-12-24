#!/usr/bin/env node
'use strict';
/**
 * Long Indian symbols pass the Yahoo discovery channel, long symbols of every other market stay out (23.12.2026).
 *
 * refresh-universe.js drops symbols that are too long to be a ticker (company names in the symbol field). The general limit
 * of 12 characters also dropped real Indian listings. As long as the list of the exchange was fetched, a pruned firm came
 * back through it; now Yahoo's exchange screener is the only way back.
 *
 * Run: node tests/symbol-laenge-indien.test.js   (exit 0/1)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { _vorGateVerworfen, istZweitlistung, inDiscoveryMcapBand, applyDeadRegistryAndCap, dedupKey } = require('../refresh-universe.js');
const { toUsd } = require('../discovery/mcap-prefilter.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');

const dropped = symbol => _vorGateVerworfen({ symbol, quoteType: 'EQUITY', longName: 'Example Limited' });

for (const s of ['EUREKAFORB.NS', 'BHARTIARTL.NS', 'BAJAJ-AUTO.NS', 'TCS.NS']) assert.equal(dropped(s), false, s + ' is a real listing');
for (const s of ['EUREKAFORBE.NS', 'RELIANCEINDUSTRIES.NS']) assert.equal(dropped(s), true, s + ' is longer than any symbol of the exchange');

// Every other market keeps the limit of 12: exactly 12 passes, 13 does not, whatever the suffix.
for (const suffix of ['', '.DE', '.L', '.MX', '.ST', '.KL', '.TO', '.SA', '.TWO']) {
  const fill = n => 'ABCDEFGHIJKLMN'.slice(0, n - suffix.length) + suffix;
  assert.equal(dropped(fill(12)), false, fill(12));
  assert.equal(dropped(fill(13)), true, fill(13));
}
for (const s of ['STMICROELECTRONICS', 'EUREKAFORBNS1', 'EUREKAFORB.NSX', 'X.NS.ABCDEFGHI']) assert.equal(dropped(s), true, s);

// A pruned long firm returns: Yahoo's row (invented figures, real symbol) passes the steps of the exchange loop in its order
// and is a new candidate, because the pruned row is no longer in the watchlist.
const quote = { symbol: 'EUREKAFORB.NS', quoteType: 'EQUITY', longName: 'Eureka Forbes Limited', exchange: 'NSI', currency: 'INR', marketCap: 100e9 };
const candidates = new Map(), watchlist = new Set(['TCS.NS']);
const usd = toUsd(quote.marketCap, quote.currency, { INR: 0.011 });
if (!_vorGateVerworfen(quote) && !istZweitlistung(quote) && inDiscoveryMcapBand(usd)) candidates.set(dedupKey(quote.symbol, quote.exchange, ''), { ticker: quote.symbol, marketCap: usd });
applyDeadRegistryAndCap(candidates, {}, 25000);
assert.deepEqual([...candidates.keys()].filter(t => !watchlist.has(t)), ['EUREKAFORB.NS'], 'the pruned firm is offered again');
assert.equal(safeSnapshotFilename('EUREKAFORB.NS'), 'EUREKAFORB.NS.json', 'its snapshot keeps the full name');

// Both intake loops use the one filter (no second length check beside it).
const src = fs.readFileSync(path.join(__dirname, '..', 'refresh-universe.js'), 'utf8');
assert.equal(src.split('if (_vorGateVerworfen(q)) {').length - 1, 2);
assert.ok(!/\bsym\.length > \d/.test(src), 'no other length limit on symbols');

console.log('symbol-laenge-indien: long .NS symbols pass, 9 other markets keep the limit of 12, a pruned firm returns');
