'use strict';
// P/S and P/E of the filter feed on today's quote (lib/carried-multiples.js): formula, currency, split, share count, stale quote.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { quotePe, splitStep, carriedPs, carriedPe, splitReason, SHARES_REASON, NO_PE_REASON, HELD_PE } = require('../lib/carried-multiples.js');
const { buildUniverse, validateUniverse } = require('../scripts/write-filter-universe.js');
const { explained } = require('../scripts/feed-fill-guard.js');

const PULL = '2026-12-05T09:30:00.000Z', TODAY = '2026-12-25T09:40:00.000Z', Y = 'yahoo_quoteSummary';
const near = (a, b, m) => assert.ok(Math.abs(a / b - 1) < 1e-9, `${m || ''} ${a} instead of ${b}`);
// Market cap 1,000 m, price 100 and revenue 250 m (P/S 4) at the pull; today's cap is the argument, the price follows it.
function snap({ cap = 1000e6, source = 'yahoo_quote', listing = 'USD', reporting = 'USD', then = 1, now = 1, ps = 4, pe = 20, price = cap / 1e7, quote = quotePe(pe, price, TODAY, 100), meta = {} } = {}) {
  return {
    meta: { ticker: 'AAA', name: 'Fixture', country: 'United States', sector: 'Technology', industry: 'Software - Application', asOf: TODAY, fetchedAt: PULL, fundamentalsAsOf: PULL,
      tradingCurrency: listing, reportingCurrency: 'USD', tradingCurrencyOriginal: listing, reportingCurrencyOriginal: reporting, fxRateApplied: then, tradingFxRateApplied: now, fxConverted: true,
      ...(quote === null ? {} : { quotePe: quote }), ...meta },
    marketCap: { value: cap, source, asOf: TODAY },
    metrics: { priceSales: { value: ps, source: Y, asOf: PULL }, revenueTTM: { value: 250e6, source: Y, asOf: PULL }, pe: { value: pe, source: Y, asOf: PULL } },
  };
}

test('P/S is the market cap of today over the revenue of the pull; on the pull day nothing moves', () => {
  near(carriedPs(snap(), 4).value, 4);
  near(carriedPs(snap({ cap: 450e6 }), 4).value, 1.8);
});

test('currency: the exchange rate of a listing in its own currency is not in the ratio, pence count as pounds', () => {
  // Cap 1,000 m USD at 0.14; the yuan lost 10 %, the share did not move: 900 m USD today, P/S still 4.
  near(carriedPs(snap({ cap: 900e6, listing: 'CNY', reporting: 'CNY', then: 0.14, now: 0.126, price: 100 }), 4).value, 4);
  near(carriedPs(snap({ cap: 1100e6, listing: 'GBp', reporting: 'GBP', then: 1.3, now: 0.013 }), 4).value, 4.4);
  near(carriedPs(snap({ cap: 900e6, listing: 'ZAc', reporting: 'ZAR', then: 0.06, now: 0.00054, price: 100 }), 4).value, 4, 'cents count as rand');
  near(carriedPs(snap({ cap: 900e6, listing: 'ILA', reporting: 'ILS', then: 0.3, now: 0.0027, price: 100 }), 4).value, 4, 'agorot count as shekel');
  // Depositary receipt in USD on a firm reporting in TWD: both operands are USD already.
  near(carriedPs(snap({ cap: 1200e6, listing: 'USD', reporting: 'TWD', then: 0.031, now: 1 }), 4).value, 4.8);
  assert.equal(carriedPs(snap({ cap: 900e6, listing: 'CNY', reporting: 'CNY', then: 0.14, now: NaN }), 4).value, 4, 'no rate, no calculation');
});

test('only the pair Yahoo divides itself is used', () => {
  assert.equal(carriedPs(snap({ cap: 2000e6, source: 'class-sum' }), 4).value, 4);
  assert.equal(carriedPs(snap({ cap: null }), 4).value, 4, 'market cap withheld on a stale quote');
  const other = snap({ cap: 2000e6 }); other.metrics.revenueTTM.source = 'sec'; assert.equal(carriedPs(other, 4).value, 4);
  const later = snap({ cap: 2000e6 }); later.metrics.revenueTTM.asOf = TODAY; assert.equal(carriedPs(later, 4).value, 4);
  assert.equal(carriedPs(snap({ cap: 2000e6 }), null).value, null, 'a withheld ratio stays empty');
});

test('a market cap that leaves the price behind stands on another share count: empty with a reason', () => {
  const at = (cap, price) => carriedPs(snap({ cap, price }), 4);
  assert.deepEqual(at(1290e6, 100), { value: null, reason: SHARES_REASON }, 'more shares at the same price (000905.SZ)');
  assert.deepEqual(at(1900e6, 86), { value: null, reason: SHARES_REASON }, 'CVNA, November 2026');
  assert.deepEqual(at(620e6, 99), { value: null, reason: SHARES_REASON }, 'UTZ, November 2026');
  near(at(1040e6, 50).value, 4.16, 'a split booked on both sides leaves the ratio');
  near(at(1090e6, 100).value, 4.36, 'nine per cent stays under the gap');
  assert.equal(at(1110e6, 100).value, null, 'eleven per cent does not');
  // A file without the price of the full pull keeps the pulled ratio.
  for (const quote of [null, quotePe(20, 45, TODAY)]) assert.deepEqual(carriedPs(snap({ cap: 450e6, quote }), 4), { value: 4, reason: null });
});

test('P/E is the one of today\'s quote; an older quote, a loss and a withheld ratio', () => {
  assert.deepEqual(carriedPe(snap({ quote: quotePe(12.5, 60, TODAY) }), 20), { value: 12.5, reason: null });
  assert.deepEqual(carriedPe(snap({ quote: null }), 20), { value: 20, reason: null }, 'file from before this change');
  assert.deepEqual(carriedPe(snap({ quote: quotePe(12.5, 60, '2026-12-04T09:00:00.000Z') }), 20), { value: 20, reason: null });
  assert.deepEqual(carriedPe(snap({ quote: quotePe(undefined, 60, TODAY) }), 20), { value: null, reason: NO_PE_REASON });
  for (const pe of [null, -3]) assert.equal(carriedPe(snap({ quote: quotePe(12.5, 60, TODAY) }), pe).value, pe);
});

test('a P/E the hand table withholds is withheld in the daily quote too', () => {
  const table = require('../configs/financial-known-cases.json'), hold = table.metricHolds.find(h => h.metric === 'pe' && h.band !== undefined);
  const s = snap({ pe: hold.expectedBadValue / 100, quote: quotePe(hold.expectedBadValue, 100, TODAY, 100), meta: { ticker: hold.ticker || hold.tickers[0] } });
  assert.deepEqual(carriedPe(s, hold.expectedBadValue / 100), { value: null, reason: HELD_PE });
  s.meta.ticker = 'AAA'; assert.equal(carriedPe(s, 20).value, hold.expectedBadValue, 'another listing is not held');
});

test('split: booked on both sides it is no step, booked on one side it is', () => {
  const cell = (value, source = 'yahoo_quote') => ({ value, source });
  const step = (cap, before, pe, peBefore, marked) => splitStep({ cap: cell(cap), capBefore: cell(before), pe, peBefore, marked });
  const old = quotePe(20, 100, TODAY);
  assert.equal(step(1010e6, 1000e6, quotePe(20.2, 50.5, TODAY), old), false, '2:1, count and earnings follow');
  assert.equal(step(505e6, 1000e6, quotePe(10.1, 50.5, TODAY), old), true, 'new price, old share count');
  assert.equal(step(18.79e9, 1e9, old, old), true, 'old price, new share count (Bosch)');
  assert.equal(step(1010e6, 1000e6, quotePe(10.1, 50.5, TODAY), old), true, 'cap right, earnings per share still old');
  assert.equal(step(482e6, 1000e6, quotePe(9.65, 48.2, TODAY), old), true, 'the price moved 3.5 % on the split day');
  assert.equal(step(680e6, 1000e6, quotePe(13.6, 68, TODAY), old), true, '3:2');
  assert.equal(step(1000e6, 1000e6, quotePe(13.6, 68, TODAY), old), true, '3:2 booked in the price only');
  assert.equal(step(1290e6, 1000e6, quotePe(25.8, 129, TODAY), old), false, 'a day of +29 %');
  assert.equal(step(780e6, 1000e6, quotePe(15.6, 78, TODAY), old), false, 'a day of -22 %');
  assert.equal(step(1000e6, 1000e6, old, old, true), true, 'the mark stays until the full pull');
  assert.equal(splitStep({ cap: cell(300e6), capBefore: cell(1000e6, 'class-sum'), pe: old, peBefore: old }), false, 'a class sum is not compared with one line');
});

test('writer: both cells, the reasons, the status and the guard; metrics stay as pulled', () => {
  const row = s => { const before = JSON.stringify(s), feed = buildUniverse({ snapshots: [s], excluded: new Map([['AAA', ['dup-issuer']]]), generatedAt: TODAY });
    assert.equal(JSON.stringify(s), before, 'snapshot untouched'); assert.deepEqual(validateUniverse(feed, 100), []); return feed.rows[0]; };
  const moved = row(snap({ cap: 450e6, quote: quotePe(9.123, 45, TODAY, 100) }));
  assert.equal(moved.ps, 1.8); assert.equal(moved.pe, 9.12); assert.equal(moved.peSt, 'vorhanden'); assert.equal(moved.asOf, '2026-12-05');
  const split = row(snap({ cap: 500e6, quote: quotePe(10, 50, TODAY), meta: { splitStep: true } }));
  assert.equal(split.ps, undefined); assert.equal(split.pe, undefined); assert.equal(split.peSt, 'unbekannt');
  for (const label of ['P/S', 'P/E']) assert.ok(split.aus.includes(splitReason(label)), label);
  assert.equal(explained(split, 'pe'), false, 'counts as a gap, not as a stale quote');
  const loss = row(snap({ quote: quotePe(null, 100, TODAY, 100) })); assert.ok(loss.aus.includes(NO_PE_REASON)); assert.equal(loss.ps, 4);
  const red = snap({ cap: 500e6, meta: { splitStep: true } }); red.annual = { annualNetIncome: [{ value: -5e6, period: '2025-12-31' }] };
  assert.equal(row(red).peSt, 'unbekannt', 'a withheld P/E is no loss');
});

test('display only: no score, board, history or valuation file reads the new fields', () => {
  const root = path.join(__dirname, '..'), readers = [];
  const walk = dir => { for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const p = dir + '/' + e.name;
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (/\.c?js$/.test(e.name) && /require\([^)]*carried-multiples|quotePe|splitStep/.test(fs.readFileSync(path.join(root, p), 'utf8'))) readers.push(p);
  } };
  for (const dir of ['lib', 'methods', 'scripts', 'src']) if (fs.existsSync(path.join(root, dir))) walk(dir);
  assert.deepEqual(readers.sort(), ['lib/carried-multiples.js', 'scripts/tagesdifferenz.js', 'scripts/write-filter-universe.js'], 'tagesdifferenz.js only files them under market fields');
});
