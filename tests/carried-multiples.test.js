'use strict';
// P/S and P/E of the filter feed on today's quote (lib/carried-multiples.js): formula, currency, split, share count, stale quote.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const store = require('../lib/price-history-store.js');
const { quotePe, splitStep, loadPullCloses, carriedPs: ps, carriedPe: pe, splitReason, priceReason, SHARES_REASON, EPS_REASON, NO_PE_REASON, HELD_PE } = require('../lib/carried-multiples.js');
const { build, buildUniverse, validateUniverse } = require('../scripts/write-filter-universe.js');
const { explained } = require('../scripts/feed-fill-guard.js');

const PULL = '2026-12-05T09:30:00.000Z', TODAY = '2026-12-25T09:40:00.000Z', Y = 'yahoo_quoteSummary';
const carriedPs = (s, value, closes = [100], last) => ps(s, value, { pull: closes, last });
const carriedPe = (s, value, closes = [100], last) => pe(s, value, { pull: closes, last });
const near = (a, b, m) => assert.ok(Math.abs(a / b - 1) < 1e-9, `${m || ''} ${a} instead of ${b}`);
// Market cap 1,000 m, price 100 and revenue 250 m (P/S 4) at the pull; today's cap is the argument, the price follows it.
function snap({ cap = 1000e6, source = 'yahoo_quote', listing = 'USD', reporting = 'USD', then = 1, now = 1, ps = 4, pe = 20, price = cap / 1e7, quote = quotePe(pe, price, TODAY), meta = {} } = {}) {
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
  const at = (cap, price, closes) => carriedPs(snap({ cap, price }), 4, closes), EMPTY = { value: null, reason: SHARES_REASON, at: null };
  assert.deepEqual(at(1290e6, 100), EMPTY, 'more shares at the same price (000905.SZ)');
  assert.deepEqual(at(1900e6, 86), EMPTY, 'CVNA, November 2026');
  assert.deepEqual(at(620e6, 99), EMPTY, 'UTZ, November 2026');
  near(at(1040e6, 50).value, 4.16, 'a split booked on both sides, closes not restated yet');
  near(at(1120e6, 56, [50]).value, 4.48, 'the same split with restated closes and 12 % since');
  assert.deepEqual(at(500e6, 50, [50]), EMPTY, 'restated closes, share count still old');
  near(at(1090e6, 100).value, 4.36, 'nine per cent stays under the gap');
  assert.equal(at(1110e6, 100).value, null, 'eleven per cent does not');
  near(at(1290e6, 129, [180, 100]).value, 5.16, 'one of the two closes around the pull fits');
  // Nothing to compare with: the pulled ratio stays, and no day of a daily quote is named.
  const kept = { value: 4, reason: null, at: null };
  for (const closes of [undefined, { pull: [] }]) assert.deepEqual(ps(snap({ cap: 450e6 }), 4, closes), kept);
  for (const quote of [null, quotePe(20, null, TODAY), quotePe(20, 45, PULL)]) assert.deepEqual(carriedPs(snap({ cap: 450e6, quote }), 4), kept, 'no price of the same quote as the market cap');
  assert.equal(at(1090e6, 100).at, '2026-12-25');
});

test('P/E is the one of today\'s quote; an older quote, a loss and a withheld ratio', () => {
  assert.deepEqual(carriedPe(snap({ quote: quotePe(12.5, 60, TODAY) }), 20), { value: 12.5, reason: null, at: '2026-12-25' });
  assert.deepEqual(carriedPe(snap({ quote: null }), 20), { value: 20, reason: null, at: null }, 'file from before this change');
  assert.deepEqual(carriedPe(snap({ quote: quotePe(12.5, 60, '2026-12-04T09:00:00.000Z') }), 20), { value: 20, reason: null, at: null });
  assert.deepEqual(carriedPe(snap({ quote: quotePe(undefined, 60, TODAY) }), 20), { value: null, reason: NO_PE_REASON, at: null });
  for (const pe of [null, -3]) assert.equal(carriedPe(snap({ quote: quotePe(12.5, 60, TODAY) }), pe).value, pe);
});

test('P/E: earnings that jump against the full pull need the last four quarters behind them', () => {
  // Market cap 1,000 m; four quarters of 5 m each make a P/E of 50.
  const at = (value, price, quarters, closes) => { const s = snap({ quote: quotePe(value, price, TODAY) }); s.timeseries = { netIncomeQ: quarters.map(v => ({ value: v })) }; return carriedPe(s, 50, closes); };
  const Q = [5e6, 5e6, 5e6, 5e6], EMPTY = { value: null, reason: EPS_REASON, at: null };
  assert.deepEqual(at(25, 50, Q, [50]), EMPTY, 'CHOICEIN.NS: 2:1, restated closes, old earnings per share');
  assert.deepEqual(at(100, 100, Q, [100]), EMPTY, 'earnings booked before the price');
  assert.deepEqual(at(40, 80, Q, [80]), EMPTY, '5:4');
  assert.equal(at(50, 50, Q, [100]).value, 50, 'booked on both sides, closes not restated yet');
  assert.equal(at(25, 100, [10e6, 10e6, 10e6, 10e6], [100]).value, 25, 'BP: new quarter, the four quarters agree');
  assert.equal(at(28, 100, [10e6, 10e6, 10e6, 10e6], [100]).value, 28, '12 % beside the quarters'); assert.deepEqual(at(29.5, 100, [10e6, 10e6, 10e6, 10e6], [100]), EMPTY, '18 % beside them');
  for (const quarters of [[], [13e6, 13e6, 14e6], [13e6, 13e6, 14e6, null], [-10e6, 1e6, 1e6, 1e6]]) assert.deepEqual(at(25, 100, quarters, [100]), EMPTY, 'no four quarters, no proof');
  assert.equal(at(43, 100, [], [100]).value, 43, 'earnings up 16 % need no proof'); for (const two of [[150, 100], [100, 150]]) assert.equal(at(50, 150, [], two).value, 50, 'one of the two closes fits');
  assert.equal(at(25, null, Q, [100]).value, 50, 'a quote without a price cannot be checked');
  const s = snap({ pe: 50, quote: quotePe(25, 50, TODAY) }); assert.deepEqual(pe(s, 50, undefined), { value: 50, reason: null, at: null }, 'without own closes the pulled value stays');
});

test('a quote far from the newest own close shows neither ratio, an old close proves nothing', () => {
  const last = (close, date = '2026-12-24') => ({ date, close }), s = () => snap({ cap: 1000e6, price: 400, quote: quotePe(20, 400, TODAY) });
  assert.deepEqual(carriedPs(s(), 4, [100], last(100)), { value: null, reason: priceReason('P/S'), at: null }, '6870.TWO: the price is the one before the split, also at the full pull');
  assert.deepEqual(carriedPe(s(), 20, [100], last(100)), { value: null, reason: priceReason('P/E'), at: null });
  assert.equal(carriedPs(s(), 4, [100], last(100, '2026-12-14')).value, 4); assert.equal(carriedPs(s(), 4, [100], last(310)).value, 4, 'a day of +29 %');
  assert.equal(carriedPe(s(), 20, [400], last(400)).value, 20);
});

test('a P/E the hand table withholds is withheld in the daily quote too', () => {
  const table = require('../configs/financial-known-cases.json'), hold = table.metricHolds.find(h => h.metric === 'pe' && h.band !== undefined);
  const s = snap({ pe: hold.expectedBadValue / 100, quote: quotePe(hold.expectedBadValue, 100, TODAY), meta: { ticker: hold.ticker || hold.tickers[0] } });
  s.timeseries = { netIncomeQ: Array(4).fill({ value: 1000e6 / hold.expectedBadValue / 4 }) };
  assert.deepEqual(carriedPe(s, hold.expectedBadValue / 100), { value: null, reason: HELD_PE, at: null });
  s.meta.ticker = 'AAA'; assert.equal(carriedPe(s, 20).value, hold.expectedBadValue, 'another listing is not held');
});

test('split: booked on both sides it is no step, booked on one side it is; the mark lapses after a week', () => {
  const cell = (value, source = 'yahoo_quote') => ({ value, source }), D = '2026-12-25';
  const step = (cap, before, pe, peBefore, marked) => splitStep({ cap: cell(cap), capBefore: cell(before), pe, peBefore, marked });
  const old = quotePe(20, 100, TODAY), q = (pe, price) => quotePe(pe, price, TODAY);
  assert.equal(step(1010e6, 1000e6, q(20.2, 50.5), old), undefined, '2:1, count and earnings follow');
  assert.equal(step(1010e6, 1000e6, q(null, 50.5), quotePe(null, 100, TODAY)), undefined, 'the same with a loss');
  assert.equal(step(505e6, 1000e6, q(10.1, 50.5), old), D, 'new price, old share count and earnings');
  assert.equal(step(505e6, 1000e6, q(20.2, 50.5), old), D, 'new price and earnings, old share count');
  assert.equal(step(505e6, 1000e6, q(null, 50.5), quotePe(null, 100, TODAY)), D, 'old share count with a loss');
  assert.equal(step(1010e6, 1000e6, q(10.1, 50.5), old), D, 'cap right, earnings per share still old');
  assert.equal(step(482e6, 1000e6, q(9.65, 48.2), old), D, 'the price moved 3.5 % on the split day');
  assert.equal(step(680e6, 1000e6, q(13.6, 68), old), D, '3:2');
  assert.equal(step(1290e6, 1000e6, q(25.8, 129), old), undefined, 'a day of +29 %');
  assert.equal(step(780e6, 1000e6, q(15.6, 78), old), undefined, 'a day of -22 %');
  const line = (pe, capBefore = cell(1000e6, 'class-sum')) => splitStep({ cap: cell(300e6), capBefore, pe, peBefore: old });
  assert.equal(line(old), undefined, 'a class sum is not compared with one line');
  assert.equal(line(q(20, 50)), undefined, 'without a pair of caps the earnings decide'); assert.equal(line(q(10, 50)), D);
  assert.equal(splitStep({ cap: cell(1e9), capBefore: undefined, pe: old, peBefore: undefined }), undefined, 'first run');
  assert.equal(step(1000e6, 1000e6, old, old, '2026-12-18'), '2026-12-18', 'seven days later'); assert.equal(step(1000e6, 1000e6, old, old, '2026-12-17'), undefined, 'eight days later');
  assert.equal(step(505e6, 1000e6, q(10.1, 50.5), old, '2026-12-20'), D, 'a new step counts from its own day');
});

test('closes around the full pull: the day itself and the one before, no older ones, only listings with a ratio', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-closes-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const c = (date, close) => ({ date, close });
  store.saveAll(dir, { AAA: [c('2026-12-02', 97), c('2026-12-03', 98), c('2026-12-04', 99), c('2026-12-05', 100), c('2026-12-07', 200)], SAT: [c('2026-12-03', 98), c('2026-12-04', 99), c('2026-12-07', 200)],
    OLD: [c('2026-11-20', 5), c('2026-12-07', 6)], NEW: [c('2026-12-07', 6)], NONE: [c('2026-12-04', 7)], PEONLY: [c('2026-12-04', 7)] });
  const s = ticker => { const x = snap({ meta: { ticker } }); if (ticker === 'NONE' || ticker === 'PEONLY') x.metrics.priceSales.value = null; if (ticker === 'NONE') x.metrics.pe.value = null; return x; };
  assert.deepEqual([...loadPullCloses(dir, ['AAA', 'SAT', 'OLD', 'NEW', 'NONE', 'NOSERIES', 'PEONLY'].map(s))], [['AAA', { pull: [99, 100], last: c('2026-12-07', 200) }], ['SAT', { pull: [99], last: c('2026-12-07', 200) }], ['PEONLY', { pull: [7], last: c('2026-12-04', 7) }]]);
});

test('writer: both cells, the reasons, the status and the guard; metrics stay as pulled', () => {
  const CLOSES = new Map([['AAA', { pull: [100] }]]);
  const row = s => { const before = JSON.stringify(s), feed = buildUniverse({ snapshots: [s], excluded: new Map([['AAA', ['dup-issuer']]]), pullCloses: CLOSES, generatedAt: TODAY });
    assert.equal(JSON.stringify(s), before, 'snapshot untouched'); assert.deepEqual(validateUniverse(feed, 100), []); return feed.rows[0]; };
  const moved = row(snap({ cap: 450e6, quote: quotePe(9.123, 45, TODAY) }));
  assert.equal(moved.ps, 1.8); assert.equal(moved.pe, 9.12); assert.equal(moved.peSt, 'vorhanden'); assert.equal(moved.asOf, '2026-12-05');
  assert.equal(moved.psAt, '2026-12-25'); assert.equal(moved.peAt, '2026-12-25');
  const pulled = row(snap({ cap: 450e6, quote: null })); assert.equal(pulled.ps, 4); assert.ok(!('psAt' in pulled) && !('peAt' in pulled), 'no day beside a pulled value');
  const split = row(snap({ cap: 500e6, quote: quotePe(10, 50, TODAY), meta: { splitStep: '2026-12-24' } }));
  assert.equal(split.ps, undefined); assert.equal(split.pe, undefined); assert.equal(split.peSt, 'unbekannt'); assert.ok(!('psAt' in split) && !('peAt' in split), 'no day beside an empty value');
  for (const label of ['P/S', 'P/E']) assert.ok(split.aus.includes(splitReason(label)), label);
  assert.equal(explained(split, 'pe'), false, 'counts as a gap, not as a stale quote');
  const loss = row(snap({ quote: quotePe(null, 100, TODAY) })); assert.ok(loss.aus.includes(NO_PE_REASON)); assert.equal(loss.ps, 4);
  const red = snap({ cap: 500e6, meta: { splitStep: '2026-12-24' } }); red.annual = { annualNetIncome: [{ value: -5e6, period: '2025-12-31' }] };
  assert.equal(row(red).peSt, 'unbekannt', 'a withheld P/E is no loss');
});

test('a frozen close empties value and day together, and the check refuses a day without its value', () => {
  const make = frozen => buildUniverse({ snapshots: [snap({ cap: 1090e6 })], excluded: new Map([['AAA', ['dup-issuer']]]), pullCloses: new Map([['AAA', { pull: [100] }]]), frozenCloses: frozen, generatedAt: TODAY });
  const free = make(new Map()), held = make(new Map([['AAA', { since: '2026-11-02', days: 39 }]]));
  assert.equal(free.rows[0].psAt, '2026-12-25'); assert.deepEqual(['ps', 'pe', 'psAt', 'peAt'].filter(k => k in held.rows[0]), []); assert.deepEqual(validateUniverse(held, 100), []);
  for (const key of ['ps', 'pe']) { const bad = structuredClone(held); bad.rows[0][key + 'At'] = '2026-12-25'; assert.ok(validateUniverse(bad, 100).some(e => e.includes('day of an empty ' + key)), key); }
  free.rows[0].psAt = '2026-12-25T09:40'; assert.ok(validateUniverse(free, 100).some(e => e.includes('invalid psAt')));
  for (const d of ['2026-12-04', '2026-12-26']) { free.rows[0].psAt = d; assert.ok(validateUniverse(free, 100).some(e => e.includes('psAt outside')), d); }
});

test('the written file compares with the closes of the price store', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carried-build-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, value) => { const p = path.join(dir, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(value)); };
  const header = { schema: 'findash-export/v1', generated_at: TODAY, generatedFromSnapshots: 1 };
  write('v1/index.json', { ...header, branches: ['software-comm-services'] }); write('v1/full/software-comm-services.json', { ...header, profitable: [], unprofitable: [] });
  write('v1/excluded.json', { ...header, rows: [{ beine: [{ ticker: 'AAA', reason: 'dup-issuer' }] }] }); write('watchlist.json', { stocks: [{ ticker: 'AAA', yahoo_symbol: 'AAA' }] }); write('ath.json', { entries: {} });
  const run = (cap, price) => { write('snapshots/AAA.json', snap({ cap, price })); return build({ snapshotsDir: path.join(dir, 'snapshots'), v1Dir: path.join(dir, 'v1'), athFile: path.join(dir, 'ath.json'), watchlistFile: path.join(dir, 'watchlist.json'), pricesDir: path.join(dir, 'prices') }).feed.rows[0]; };
  store.saveAll(path.join(dir, 'prices'), { AAA: [{ date: '2026-12-04', close: 100 }, { date: '2026-12-24', close: 109 }] });
  const fits = run(1090e6, 109); assert.equal(fits.ps, 4.36); assert.equal(fits.psAt, '2026-12-25');
  const apart = run(1500e6, 109); assert.ok(!('ps' in apart) && !('psAt' in apart)); assert.ok(apart.aus.includes(SHARES_REASON));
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
