'use strict';
// One-time full pulls that bring liquidFunds to the listed SURVIVAL firms (configs/liquid-funds-pull.json).
// Real pullAll on virtual files, frozen clock and a fake Yahoo (fixture of tests/stale-quarter-reload.test.js).
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { fixture, snapshot } = require('./stale-quarter-reload.test.js');
const LFP = require('../lib/liquid-funds-pull.js');
const NOW = Date.parse('2026-12-29T09:00:00Z');
const LIST = { since: '2026-12-29', until: '2027-01-02', tickers: ['ELVN'] };

function packet(ticker = 'ELVN', change = () => {}) {
  const s = snapshot(ticker, '2026-09-30', '2026-12-22T09:00:00Z');
  Object.assign(s.meta, { asOf: '2026-12-26T09:00:00Z', fundamentalsAsOf: '2026-12-22T09:00:00Z', fetchedAt: '2026-12-22T09:00:00Z' });
  s.annual = { annualRev: [], annualFCF: [{ value: -70 }], annualFCFEnds: ['2025-12-31'],
    annualBalance: [{ totalCash: 99, currentAssets: 475 }], annualBalanceEnds: ['2025-12-31'] };
  s.timeseries = { revenueQ: [], grossProfitQ: [], opIncQ: [], netIncomeQ: [], revenueQEnds: [], grossProfitQEnds: [], opIncQEnds: [] };
  change(s);
  return s;
}
const answer = (balance = {}) => ({ financials: [{ date: '2025-12-31', operatingIncome: -80, netIncome: -75 }],
  'cash-flow': [{ date: '2025-12-31', freeCashFlow: -70, operatingCashFlow: -69 }],
  'balance-sheet': [{ date: '2025-12-31', cashAndCashEquivalents: 99, currentAssets: 475, totalAssets: 480, ...balance }] });
const LINE = { cashCashEquivalentsAndShortTermInvestments: 463 };
function make({ list = LIST, snap = packet(), now = NOW, ...rest } = {}) {
  const f = fixture({ snapshots: [snap], annualResponses: answer(LINE), quarterlyRows: [], now, env: { STALE_QUARTER_RELOAD: '0' }, ...rest });
  if (list !== undefined && list !== null) f.files.set(path.resolve(LFP.FILE), Buffer.from(typeof list === 'string' ? list : JSON.stringify(list)));
  return f;
}
const kinds = f => f.calls.filter(c => c[0] === 'ELVN').map(c => c[1]); // without the outage probe of the anchor firms

test('a listed firm gets its full pull past the clock and past a cached bundle, and the packet carries the line', async () => {
  const f = make(), m = await f.run();
  assert.deepEqual(kinds(f), ['quoteSummary', 'quote', 'annual/financials', 'quarterly/financials', 'annual/cash-flow', 'annual/balance-sheet']);
  assert.equal(m.results[0].status, 'ok');
  assert.equal(f.stored('ELVN').annual.annualBalance[0].liquidFunds, 463);
  assert.equal(f.stored('ELVN').annual.annualBalance[0].totalCash, 99);
  for (const k of ['selected', 'pulled', 'fetch_failed', 'reload_failed']) assert.equal(m['n_stale_quarter_' + k], 0, k);
});

test('one written pull settles the firm, with and without the vendor line', async () => {
  for (const line of [LINE, {}]) {
    const f = make({ annualResponses: answer(line) });
    await f.run();
    assert.equal('liquidFunds' in f.stored('ELVN').annual.annualBalance[0], line === LINE);
    f.calls.length = 0;
    await f.run();
    assert.deepEqual(kinds(f), ['quote'], 'the second run only asks for the price');
  }
});

test('price only without a list, outside its window, off the list, without outflow, or once the line is stored', async () => {
  for (const [name, o] of Object.entries({
    'no list': { list: null }, broken: { list: '{' }, 'no tickers': { list: { ...LIST, tickers: undefined } }, 'too long': { list: { ...LIST, tickers: Array(151).fill('ELVN') } },
    before: { list: { ...LIST, since: '2026-12-30' } }, after: { list: { ...LIST, since: '2026-12-01', until: '2026-12-28' } },
    'other firm': { list: { ...LIST, tickers: ['JOBY'] } },
    'no outflow': { snap: packet('ELVN', s => { s.annual.annualFCF = [{ value: 5 }]; }) },
    stored: { snap: packet('ELVN', s => { s.annual.annualBalance[0].liquidFunds = 463; }) } })) {
    const f = make(o), m = await f.run();
    assert.deepEqual(kinds(f), ['quote'], name);
    assert.equal(m.results[0].status, 'price-only', name);
    assert.equal(f.logs.some(l => l.includes('list unusable')), ['broken', 'no tickers', 'too long'].includes(name), name);
  }
});

test('an empty list and a missing file both switch the pulls off: same requests, packet and counters, no warning', async () => {
  const run = async list => { const f = make({ list }), m = await f.run(); return { calls: f.calls, stored: f.stored('ELVN'), status: m.results[0].status,
    counts: Object.entries(m).filter(([k, v]) => k.startsWith('n_') && typeof v === 'number'), warned: f.logs.filter(l => l.includes(LFP.REASON)) }; };
  const empty = await run({ ...LIST, tickers: [] }), missing = await run(null);
  assert.deepEqual(empty, missing);
  for (const off of [empty, missing]) assert.deepEqual([off.status, off.warned], ['price-only', []]);
});

test('any failed or partial answer keeps the stored figures, updates the price, and the firm is tried again', async () => {
  for (const [name, o] of Object.entries({ summary: { summaryFails: true }, fts: { ftsFails: true }, balance: { annualFails: 'balance-sheet' },
    cash: { annualFails: 'cash-flow' }, quarters: { quarterFails: true }, 'cash flow gone': { annualEmpty: 'cash-flow' } })) {
    const snap = packet(), f = make({ snap, ...o }), m = await f.run();
    assert.equal(m.results[0].status, 'reload-retained', name);
    assert.equal(m.n_ok, 1, name); assert.equal(m.n_failed, 0, name);
    for (const k of ['fetch_failed', 'reload_failed', 'selected']) assert.equal(m['n_stale_quarter_' + k], 0, name + ': not counted as a quarter reload, ' + k);
    const s = f.stored('ELVN');
    assert.deepEqual(s.annual, snap.annual, name); assert.deepEqual(s.timeseries, snap.timeseries, name);
    assert.equal(s.meta.asOf, new Date(NOW).toISOString(), name); assert.equal(s.meta.fundamentalsAsOf, snap.meta.fundamentalsAsOf, name);
    f.calls.length = 0; await f.run();
    assert.equal(kinds(f)[0], 'quoteSummary', name);
  }
});

test('a listed ticker that left the universe is ignored; the others get their pull', async () => {
  const f = make({ list: { ...LIST, tickers: ['GONE', 'ELVN'] } }), m = await f.run();
  assert.deepEqual(Array.from(m.results, r => [r.ticker, r.status]), [['ELVN', 'ok']]);
  assert.equal(f.calls.some(c => c[0] === 'GONE'), false);
  assert.equal([...f.files.keys()].some(k => k.includes('GONE')), false);
  assert.equal(f.logs.some(l => l.includes('list unusable') || l.includes('GONE')), false);
});

// No membership check against watchlist.json: the daily run removes firms from it, and a red test would stop that run.
test('the committed list, while it exists: readable, a short window, no ticker twice', () => {
  if (!fs.existsSync(LFP.FILE)) return;
  const committed = JSON.parse(fs.readFileSync(LFP.FILE, 'utf8')), plan = LFP.loadPlan(fs, committed.since, assert.fail);
  assert.equal(plan.tickers.size, committed.tickers.length);
  assert.ok(Date.parse(committed.until) - Date.parse(committed.since) <= 7 * 86400000);
});
