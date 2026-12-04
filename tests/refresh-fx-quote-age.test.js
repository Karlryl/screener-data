// refresh-fx.js must not count an old or undated Yahoo quote as a fresh success (Codex review of #160, P1):
// a stale quote would stamp lastSuccessAt with today and pull-yahoo's FX_STALE_DAYS gate would pass it.
// Run: node tests/refresh-fx-quote-age.test.js
'use strict';
const assert = require('node:assert/strict');
const { rateFromQuote, MAX_QUOTE_AGE_DAYS } = require('../scripts/refresh-fx.js');

const now = Date.parse('2026-12-04T12:00:00Z');
const day = 86400000;
assert.equal(rateFromQuote({ regularMarketPrice: 0.3875, regularMarketTime: new Date(now - day) }, now), 0.3875, 'fresh Date quote');
assert.equal(rateFromQuote({ regularMarketPrice: 0.3875, regularMarketTime: (now - day) / 1000 }, now), 0.3875, 'fresh epoch-seconds quote');
assert.equal(rateFromQuote({ regularMarketPrice: 0.3875, regularMarketTime: new Date(now - MAX_QUOTE_AGE_DAYS * day) }, now), 0.3875, 'exactly at the bound');
// The review case: a quote of 01.10.2026 fetched on 04.12.2026.
assert.equal(rateFromQuote({ regularMarketPrice: 0.3875, regularMarketTime: new Date('2026-10-01T00:00:00Z') }, now), null, 'stale quote');
assert.equal(rateFromQuote({ regularMarketPrice: 0.3875 }, now), null, 'undated quote');
assert.equal(rateFromQuote({ regularMarketPrice: 0.3875, regularMarketTime: 'gestern' }, now), null, 'unparseable time');
assert.equal(rateFromQuote({ regularMarketPrice: 0, regularMarketTime: new Date(now) }, now), null, 'no price');
assert.equal(rateFromQuote(null, now), null, 'no quote');
console.log('refresh-fx-quote-age: 8/8 passed');
