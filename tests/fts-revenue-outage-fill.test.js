'use strict';
// Watcher for the Yahoo totalRevenue outage of 08.12.2026: FTS serves operatingRevenue only. An answer
// without any totalRevenue keeps the stored revenue of every stored period and fills a new period from
// operatingRevenue only behind a same-series anchor (the two newest earlier stored periods within 0.5 %).
// Synthetic data only; the break-once runs use a copied production source in memory, never the live file.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { _storedRevenue, _resolveFTSRevenue, mapFTSToAnnual, mapFTSToQuarterly, REVENUE_FILL_SOURCE: SRC } = require('../pull-yahoo.js');
const { revenueCheck, REVENUE_OUTAGE_WARN_UNTIL } = require('./yahoo-schema-canary.js');
const { fixture, NOW } = require('./stale-quarter-reload.test.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'pull-yahoo.js'), 'utf8');
const period = (end, duration, currency) => ({ end, duration, currency, unit: 'currency', basis: 'yahoo-statement',
  fetchedAt: '2026-12-01T03:00:00.000Z' });
// Stored snapshot; series lists are [end, cell] latest first, cells as the pipeline stores them (after FX).
function snap({ annual = [], quarterly = [], fx = 1, currency = 'USD', conflicts = null, qDuration = '3M' } = {}) {
  return {
    meta: { ticker: 'T', fxConverted: true, fxRateApplied: fx, reportingCurrency: 'USD', reportingCurrencyOriginal: currency,
      statementPeriods: { annualRev: annual.map(([e]) => period(e, '12M', currency)), revenueQ: quarterly.map(([e]) => period(e, qDuration, currency)) },
      ...(conflicts ? { annualIncomeConflicts: conflicts } : {}) },
    annual: { annualRev: annual.map(([, c]) => c), annualRevEnds: annual.map(([e]) => e) },
    timeseries: { revenueQ: quarterly.map(([, c]) => c), revenueQEnds: quarterly.map(([e]) => e) },
  };
}
// FTS rows latest first, as the mappers see them after their reverse.
const rows = list => list.map(([date, f]) => ({ date, ...f }));
const resolve = (s, list, series = 'annual', currency = 'USD') =>
  _resolveFTSRevenue(rows(list), { stored: _storedRevenue(s, series), currency }, series === 'annual' ? '12M' : '3M');
const v = c => (c == null ? null : c.value);

let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log('PASS ' + name); }

(async () => {
  const base = snap({ annual: [['2025-12-31', { value: 200 }], ['2024-12-31', { value: 180 }]] });

  await check('stored period keeps its stored value, never operatingRevenue', () => {
    const r = resolve(base, [['2025-12-31', { operatingRevenue: 190 }], ['2024-12-31', { operatingRevenue: 180 }]]);
    assert.deepEqual(r.cells, [{ value: 200 }, { value: 180 }]);
    assert.equal(r.fill.carried.size, 2);
    assert.deepEqual([r.fill.filled.length, r.fill.rejected.length], [0, 0]);
  });

  await check('new period filled when both anchors match within 0.5 %', () => {
    const r = resolve(base, [['2026-12-31', { operatingRevenue: 230 }], ['2025-12-31', { operatingRevenue: 200.9 }],
      ['2024-12-31', { operatingRevenue: 180 }]]);
    assert.deepEqual(r.cells[0], { value: 230, source: SRC });
    assert.deepEqual(r.cells.slice(1), [{ value: 200 }, { value: 180 }], 'anchors keep their stored values');
    assert.deepEqual(r.fill.filled[0].anchors.map(a => a.end), ['2025-12-31', '2024-12-31']);
    assert(Math.abs(r.fill.filled[0].anchors[0].delta - 0.0045) < 1e-9);
  });

  await check('CZR-like definition gap (-11 %) rejects the new period', () => {
    const czr = snap({ annual: [['2025-12-31', { value: 11486e6 }], ['2024-12-31', { value: 11245e6 }]] });
    const r = resolve(czr, [['2026-12-31', { operatingRevenue: 10.3e9 }], ['2025-12-31', { operatingRevenue: 11486e6 * 0.89 }],
      ['2024-12-31', { operatingRevenue: 11245e6 * 0.89 }]]);
    assert.equal(r.cells[0], null);
    assert.equal(r.fill.rejected.length, 1);
    assert(r.fill.rejected[0].anchors.every(a => Math.abs(a.delta + 0.11) < 1e-9));
  });

  await check('both anchors must pass: one match plus one 0.6 % miss rejects', () => {
    const r = resolve(base, [['2026-12-31', { operatingRevenue: 230 }], ['2025-12-31', { operatingRevenue: 200 }],
      ['2024-12-31', { operatingRevenue: 180 * 1.006 }]]);
    assert.equal(r.cells[0], null);
  });

  await check('a single earlier stored period decides alone; none at all rejects', () => {
    const one = snap({ annual: [['2025-12-31', { value: 200 }]] });
    assert.deepEqual(resolve(one, [['2026-12-31', { operatingRevenue: 230 }], ['2025-12-31', { operatingRevenue: 200 }]]).cells[0], { value: 230, source: SRC });
    assert.equal(resolve(one, [['2026-12-31', { operatingRevenue: 230 }], ['2025-12-31', { operatingRevenue: 210 }]]).cells[0], null);
    // No snapshot at all, and a period older than every stored one: nothing to anchor on.
    const none = resolve(null, [['2026-12-31', { operatingRevenue: 230 }], ['2025-12-31', { operatingRevenue: 200 }]]);
    assert.deepEqual(none.cells, [null, null]);
    assert.equal(none.fill.rejected.length, 2);
    assert.equal(resolve(base, [['2025-12-31', { operatingRevenue: 200 }], ['2023-12-31', { operatingRevenue: 150 }]]).cells[1], null);
  });

  await check('totalRevenue in any row: the whole series maps exactly as before', () => {
    const r = resolve(base, [['2026-12-31', { totalRevenue: 240, operatingRevenue: 230 }], ['2025-12-31', { operatingRevenue: 200 }],
      ['2024-12-31', { totalRevenue: 181, operatingRevenue: 180 }]]);
    assert.deepEqual(r.cells, [{ value: 240 }, null, { value: 181 }], 'no carry, no fill once totalRevenue is back');
    assert.equal(r.fill, null);
    // Normal-day mapper output is identical with and without stored context (no _revenueFill key).
    const fin = [{ date: '2024-12-31', totalRevenue: 180, operatingIncome: 20 }, { date: '2025-12-31', totalRevenue: 200, operatingIncome: 25 }];
    assert.equal(JSON.stringify(mapFTSToAnnual(fin, [], { stored: _storedRevenue(base, 'annual'), currency: 'USD' })),
      JSON.stringify(mapFTSToAnnual(fin, [])));
  });

  await check('null never becomes 0: missing or literal-0 operatingRevenue and plain stored gaps stay null', () => {
    const gap = snap({ annual: [['2025-12-31', { value: 200 }], ['2024-12-31', null], ['2023-12-31', { value: 170 }]] });
    const r = resolve(gap, [['2026-12-31', { operatingRevenue: 0 }], ['2025-12-31', { operatingRevenue: 200 }],
      ['2024-12-31', {}], ['2023-12-31', { operatingRevenue: 170 }]]);
    assert.deepEqual(r.cells, [null, { value: 200 }, null, { value: 170 }]);
    assert(!r.cells.some(c => c && c.value === 0));
  });

  await check('an earlier fill is kept with its source but never anchors', () => {
    const s = snap({ annual: [['2026-12-31', { value: 230, source: SRC }], ['2025-12-31', { value: 200 }], ['2024-12-31', { value: 180 }]] });
    const r = resolve(s, [['2027-12-31', { operatingRevenue: 260 }], ['2026-12-31', { operatingRevenue: 230 }],
      ['2025-12-31', { operatingRevenue: 200 }], ['2024-12-31', { operatingRevenue: 180 }]]);
    assert.deepEqual(r.cells[1], { value: 230, source: SRC });
    assert.deepEqual(r.fill.filled[0].anchors.map(a => a.end), ['2025-12-31', '2024-12-31']);
  });

  await check('FX: a stored USD value is carried and anchored in the native currency', () => {
    const fx = 0.006269003;
    const s = snap({ fx, currency: 'JPY', annual: [['2026-03-31', { value: 207023e6 * fx }], ['2025-03-31', { value: 168207e6 * fx }]] });
    const r = resolve(s, [['2027-03-31', { operatingRevenue: 250000e6 }], ['2026-03-31', { operatingRevenue: 207023e6 }],
      ['2025-03-31', { operatingRevenue: 168207e6 }]], 'annual', 'JPY');
    assert(Math.abs(r.cells[1].value / 207023e6 - 1) < 1e-12);
    assert.deepEqual(r.cells[0], { value: 250000e6, source: SRC });
    // Another statement identity (currency changed) is neither carried nor filled.
    const other = resolve(s, [['2027-03-31', { operatingRevenue: 250000e6 }], ['2026-03-31', { operatingRevenue: 207023e6 }]], 'annual', 'USD');
    assert.deepEqual(other.cells, [null, null]);
    assert.equal(other.fill.blocked, 1);
  });

  await check('hand-table cells carry the replaced vendor value; a conflict year carries the recorded FTS value', () => {
    const s = snap({ annual: [
      ['2025-12-31', { value: 90, financialCorrection: { originalNativeValue: 130, replacementNativeValue: 90 } }],
      ['2024-12-31', { value: null, financialMissing: { reasonCode: 'metric-held', originalVendorRow: { value: 120 } } }],
      ['2023-12-31', { value: 100 }]],
    conflicts: [{ end: '2023-12-31', quoteSummary: 100, fts: 110 }] });
    const r = resolve(s, [['2026-12-31', { operatingRevenue: 140 }], ['2025-12-31', { operatingRevenue: 130 }],
      ['2024-12-31', { operatingRevenue: 120 }], ['2023-12-31', { operatingRevenue: 110 }]]);
    assert.deepEqual(r.cells.slice(1).map(v), [130, 120, 110]);
    // Anchors compare against the stored BOARD value: corrected 90 vs 130 and held null both fail.
    assert.equal(r.cells[0], null);
  });

  await check('a stored period FTS did not answer stays null; a conflict year counts as answered', () => {
    const s = snap({ annual: [['2025-12-31', { value: 200 }], ['2024-12-31', { value: 180 }], ['2023-12-31', { value: 170 }]],
      conflicts: [{ end: '2024-12-31', quoteSummary: 180, fts: 175 }] });
    const r = resolve(s, [['2025-12-31', { operatingRevenue: 200 }], ['2024-12-31', {}], ['2023-12-31', { netIncome: 5 }]]);
    assert.deepEqual(r.cells, [{ value: 200 }, { value: 175 }, null], '2023 came from quoteSummary: not added to the FTS bundle');
    assert.deepEqual([r.fill.carried.size, r.fill.uncovered], [2, 1]);
  });

  await check('quarterly: placeholders stay, revenueQ and revenueQEnds stay index-aligned', () => {
    const s = snap({ quarterly: [['2026-06-30', { value: 30 }], ['2026-03-31', { value: 28 }], ['2025-12-31', { value: 27 }]] });
    // Oldest first, as Yahoo serves them. 2025-09-30 is an inner row without revenue; 2026-09-30 is new.
    const q = [{ date: '2025-09-30', operatingIncome: 5 }, { date: '2025-12-31', operatingRevenue: 27, operatingIncome: 5 },
      { date: '2026-03-31', operatingRevenue: 28, operatingIncome: 6 }, { date: '2026-06-30', operatingRevenue: 30, operatingIncome: 6 },
      { date: '2026-09-30', operatingRevenue: 31, operatingIncome: 7 }];
    const b = mapFTSToQuarterly(q, { stored: _storedRevenue(s, 'quarterly'), currency: 'USD' });
    assert.deepEqual(b.revenueQEnds, ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30']);
    assert.deepEqual(b.revenueQ, [{ value: 31, source: SRC }, { value: 30 }, { value: 28 }, { value: 27 }, null]);
    assert.equal(b.revenueQ.length, b.opIncQ.length);
    assert.deepEqual(b._revenueFill.filled[0].anchors.map(a => a.end), ['2026-06-30', '2026-03-31']);
    // A semi-annual stored series never anchors or fills a 3M answer.
    const half = snap({ qDuration: '6M', quarterly: [['2026-06-30', { value: 60 }], ['2025-12-31', { value: 55 }]] });
    const h = mapFTSToQuarterly(q, { stored: _storedRevenue(half, 'quarterly'), currency: 'USD' });
    assert(!h.revenueQ.some(c => c != null));
  });

  await check('canary: totalRevenue missing with operatingRevenue warns until ' + REVENUE_OUTAGE_WARN_UNTIL + ', then fails', () => {
    assert.equal(revenueCheck('NVDA', 1, null, '2026-12-08').level, 'ok');
    assert.equal(revenueCheck('NVDA', null, 96221e6, '2026-12-08').level, 'warn');
    assert.equal(revenueCheck('NVDA', null, 96221e6, REVENUE_OUTAGE_WARN_UNTIL).level, 'warn');
    const late = revenueCheck('NVDA', null, 96221e6, '2026-12-23');
    assert.equal(late.level, 'fail');
    assert.match(late.message, /^ALARM an Karl/);
    assert.equal(revenueCheck('NVDA', null, null, '2026-12-08').level, 'fail', 'both missing fails at once');
  });

  // End to end through the real pullAll (virtual files, fake Yahoo). quoteSummary reports a 10 % lower revenue
  // basis (a bank-like conflict); FTS wins on five years against four, so the snapshot holds the FTS values.
  const years = ['2025', '2024', '2023', '2022', '2021'];
  const ftsRev = { 2026: 1260, 2025: 1200, 2024: 1100, 2023: 1000, 2022: 900, 2021: 800 };
  const fin = (ys, withTotal) => ys.slice().reverse().map(y => ({ date: y + '-12-31', operatingRevenue: ftsRev[y],
    ...(withTotal ? { totalRevenue: ftsRev[y] } : {}), operatingIncome: ftsRev[y] / 10, grossProfit: ftsRev[y] / 2, netIncome: ftsRev[y] / 20 }));
  const qs = ys => ({ price: { currency: 'USD', regularMarketPrice: 100, marketCap: 1e12 }, financialData: { financialCurrency: 'USD' },
    quoteType: { quoteType: 'EQUITY' }, summaryProfile: { sector: 'Financial Services', industry: 'Banks' },
    incomeStatementHistory: { incomeStatementHistory: ys.map(y => ({ endDate: y + '-12-31', totalRevenue: ftsRev[y] * 0.9, operatingIncome: ftsRev[y] / 12 })) } });
  const cachePath = path.join(__dirname, '..', 'fundamentals-cache/OLD.json');
  async function outagePull(pullSource = source) {
    const first = fixture({ summaryResponse: qs(years.slice(0, 4)), annualResponses: { financials: fin(years, true), 'cash-flow': [], 'balance-sheet': [] } });
    await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const next = fixture({ snapshots: [s], summaryResponse: qs(['2026', ...years.slice(0, 3)]),
      annualResponses: { financials: fin(['2026', ...years], false), 'cash-flow': [], 'balance-sheet': [] },
      manual: ['OLD'], now: NOW + 86400000, pullSource });
    next.files.delete(cachePath);   // CI restores snapshots, never the FTS cache
    const m = await next.run(); assert.equal(m.results[0].status, 'ok');
    return { s, out: next.stored('OLD'), logs: next.logs, cache: next.files.get(path.resolve(cachePath)) };
  }

  await check('pullAll: stored years keep their FTS values, the new year is anchored, no basis switch to quoteSummary', async () => {
    const { s, out, logs, cache } = await outagePull();
    assert.deepEqual(s.annual.annualRev.map(v), [1200, 1100, 1000, 900, 800], 'precondition: FTS won on the normal day');
    assert(s.meta.annualIncomeConflicts.length >= 4, 'precondition: the conflict is recorded');
    assert.deepEqual(out.annual.annualRevEnds, ['2026-12-31', ...years.map(y => y + '-12-31')]);
    assert.deepEqual(out.annual.annualRev.map(v), [1260, 1200, 1100, 1000, 900, 800]);
    assert.equal(out.annual.annualRev[0].source, SRC);
    assert(out.annual.annualRev.slice(1).every(c => Object.keys(c).join() === 'value'), 'kept cells stay plain');
    assert.deepEqual(out.meta.statementPeriods.annualRev.map(p => p.carriedForward || null), [null, 'snapshot', 'snapshot', 'snapshot', 'snapshot', 'snapshot']);
    assert.equal(out.meta.statementPeriods.annualRev[1].fetchedAt, s.meta.statementPeriods.annualRev[0].fetchedAt);
    assert(out.meta.annualIncomeConflicts.length >= 4, 'the conflict stays visible');
    assert.equal(cache, undefined, 'an outage bundle is never cached');
    assert(logs.some(l => l.includes('Yahoo FTS without totalRevenue: 1 tickers; 5 stored periods kept, 1 new periods filled')));
  });

  await check('break-once: without the stored context the board switches to the quoteSummary basis and the watcher goes red', async () => {
    const call = "mapFTSToAnnual(fts.annualFin, fts.annualCash, revenueCtx('annual'))";
    assert.equal(source.split(call).length, 2, 'anchor must hit the one production call site');
    const broken = source.replace(call, 'mapFTSToAnnual(fts.annualFin, fts.annualCash, null)');
    const { out } = await outagePull(broken);
    assert.notDeepEqual(out.annual.annualRev.map(v), [1260, 1200, 1100, 1000, 900, 800]);
    assert.equal(out.annual.annualRev[0].value, 1260 * 0.9, 'quoteSummary basis wins without the fix');
  });

  // NBTX-like (pipeline replay 08.12.): FTS answered three years, quoteSummary four at a 10 % higher basis, so
  // quoteSummary won and the snapshot holds its values; the oldest FTS row has no revenue at all.
  const nb = { 2025: 1200, 2024: 1100, 2023: 1000, 2022: 900 };
  const nbFin = withTotal => ['2022', '2023', '2024', '2025'].map(y => (y === '2022' ? { date: '2022-12-31', netIncome: 5 }
    : { date: y + '-12-31', operatingRevenue: nb[y], ...(withTotal ? { totalRevenue: nb[y] } : {}),
      operatingIncome: nb[y] / 10, grossProfit: nb[y] / 2, netIncome: nb[y] / 20 }));
  const nbQs = { ...qs([]), incomeStatementHistory: { incomeStatementHistory: ['2025', '2024', '2023', '2022']
    .map(y => ({ endDate: y + '-12-31', totalRevenue: nb[y] * 1.1, operatingIncome: nb[y] / 12 })) } };
  async function uncoveredPull(pullSource = source) {
    const first = fixture({ summaryResponse: nbQs, annualResponses: { financials: nbFin(true), 'cash-flow': [], 'balance-sheet': [] } });
    await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const next = fixture({ snapshots: [s], summaryResponse: nbQs, annualResponses: { financials: nbFin(false), 'cash-flow': [], 'balance-sheet': [] },
      manual: ['OLD'], now: NOW + 86400000, pullSource });
    next.files.delete(cachePath);
    const m = await next.run(); assert.equal(m.results[0].status, 'ok');
    return { s, out: next.stored('OLD') };
  }

  await check('pullAll: a stored year FTS never answered stays out of the FTS bundle, quoteSummary keeps winning (NBTX-like)', async () => {
    const { s, out } = await uncoveredPull();
    assert.deepEqual(s.annual.annualRev.map(v), ['2025', '2024', '2023', '2022'].map(y => nb[y] * 1.1), 'precondition: quoteSummary won four years against three');
    assert.deepEqual(out.annual.annualRev.map(v), s.annual.annualRev.map(v), 'every stored year keeps its board value');
  });

  await check('break-once: carrying the year FTS never answered flips the winner and moves stored years', async () => {
    const line = 'if (!st[i].recorded && !op[i]) { fill.uncovered++; return null; }';
    assert.equal(source.split(line).length, 2, 'anchor must hit the one rule line');
    const { s, out } = await uncoveredPull(source.replace(line, ''));
    assert.notDeepEqual(out.annual.annualRev.map(v), s.annual.annualRev.map(v));
  });

  await check('break-once: staging the cache for an outage bundle goes red', async () => {
    const guard = 'if (!pendingRevenueTally.length && !ftsFailure.failedSeries';
    assert.equal(source.split(guard).length, 2, 'anchor must hit the one cache-staging site');
    const { cache } = await outagePull(source.replace(guard, 'if (!ftsFailure.failedSeries'));
    assert.notEqual(cache, undefined, 'the broken copy caches the outage bundle');
  });

  await check('break-once: a wide anchor tolerance would fill the CZR-like period', async () => {
    const line = 'const REVENUE_ANCHOR_TOLERANCE = 0.005;';
    assert.equal(source.split(line).length, 2, 'anchor must hit the whole line');
    const B = fixture({ pullSource: source.replace(line, 'const REVENUE_ANCHOR_TOLERANCE = 0.2;') }).Y;   // in-memory copy
    const czr = snap({ annual: [['2025-12-31', { value: 100 }], ['2024-12-31', { value: 100 }]] });
    const r = B._resolveFTSRevenue(rows([['2026-12-31', { operatingRevenue: 95 }], ['2025-12-31', { operatingRevenue: 89 }],
      ['2024-12-31', { operatingRevenue: 89 }]]), { stored: B._storedRevenue(czr, 'annual'), currency: 'USD' }, '12M');
    assert.notEqual(r.cells[0], null, 'the broken copy fills what the live code rejects');
  });

  console.log(`\n${passed} checks passed`);
})().catch(e => { console.error('FAIL', e && e.stack || e); process.exit(1); });
