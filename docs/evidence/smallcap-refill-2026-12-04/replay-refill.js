#!/usr/bin/env node
'use strict';
// Evidence helper for docs/smallcap-refill-vorher-nachher-2026-12-04.md: runs the real
// scripts/refill-smallcap.js main() and either records its two network inputs (--capture) or
// feeds them back from this folder (--replay), so the selection can be re-run offline.
// Recorded: the listing rows and Yahoo quote rows of every symbol quoted between 250 Mio. and 1 Mrd.
// (all USD on 04.12.); the others cannot reach the band [300, 800 Mio.], so leaving them out does not change the pick.
// Usage: node replay-refill.js --capture|--replay <refill args: --watchlist ... --snapshots ... --report ...>
const fs = require('fs');
const path = require('path');
const refill = require('../../../scripts/refill-smallcap.js');
const { fetchNasdaqAll } = require('../../../discovery/nasdaq-all.js');
const YahooFinance = require('yahoo-finance2').default;

const HERE = __dirname;
const INPUT = path.join(HERE, 'refill-input.json');
const mode = process.argv[2];
process.argv.splice(2, 1); // the refill's own parseArgs reads the rest

async function capture() {
  const rows = new Map();
  let listing = null;
  const yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });
  const now = Date.now();
  const code = await refill.main({
    now,
    fetchListing: async () => (listing = await fetchNasdaqAll()),
    quote: async (batch) => {
      const res = await yf.quote(batch, {}, { validateResult: false });
      for (const q of res || []) {
        if (q && Number.isFinite(q.marketCap) && q.marketCap >= 2.5e8 && q.marketCap <= 1e9) {
          rows.set(q.symbol, { symbol: q.symbol, quoteType: q.quoteType, currency: q.currency, marketCap: q.marketCap });
        }
      }
      return res;
    },
  });
  const quotes = [...rows.values()].sort((a, b) => (a.symbol < b.symbol ? -1 : 1));
  const lines = (a) => '[\n' + a.map((x) => JSON.stringify(x)).join(',\n') + '\n]';
  fs.writeFileSync(INPUT, '{"now": ' + JSON.stringify(new Date(now).toISOString()) + ', "listingPartial": ' + !!listing.partial
    + ', "listingRows": ' + listing.size + ',\n"listing": ' + lines(quotes.filter((q) => listing.has(q.symbol)).map((q) => listing.get(q.symbol)))
    + ',\n"quotes": ' + lines(quotes) + '}\n');
  return code;
}

async function replay() {
  const inp = JSON.parse(fs.readFileSync(INPUT, 'utf8'));
  const bySym = new Map(inp.quotes.map((q) => [q.symbol, q]));
  return refill.main({
    now: Date.parse(inp.now),
    fetchListing: async () => new Map(inp.listing.map((r) => [r.ticker, r])),
    quote: async (batch) => batch.map((s) => bySym.get(s)).filter(Boolean),
  });
}

if (mode !== '--capture' && mode !== '--replay') {
  console.error('usage: node replay-refill.js --capture|--replay [refill args]');
  process.exit(2);
}
(mode === '--capture' ? capture() : replay()).then((c) => process.exit(c), (e) => { console.error(e); process.exit(1); });
