'use strict';
// Watcher for the Yahoo totalRevenue outage of 08.12.2026: FTS serves operatingRevenue only. A row without
// totalRevenue keeps the stored revenue of its period and fills a new period from operatingRevenue only behind
// a same-series anchor (the two newest earlier stored periods within 0.5 %) that quoteSummary does not contradict;
// the board check retains the ticker when a stored period would still move (merge winner flip, review r1 S1).
// Outage mode is a run-level state (review r2 M2): outside it every firm maps as before the outage.
// Synthetic data only; the break-once runs use a copied production source in memory, never the live file.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { _storedRevenue, _resolveFTSRevenue, mapFTSToAnnual, mapFTSToQuarterly, REVENUE_FILL_SOURCE: SRC } = require('../pull-yahoo.js');
const { revenueCheck, revenueRow, REVENUE_OUTAGE_WARN_UNTIL, yf: canaryYf, checkAnchor } = require('./yahoo-schema-canary.js');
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
  _resolveFTSRevenue(rows(list), { outage: true, stored: _storedRevenue(s, series), currency }, series === 'annual' ? '12M' : '3M');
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

  await check('per row (review r1 M1): a row with totalRevenue takes it, a row without it keeps the stored value', () => {
    const r = resolve(base, [['2026-12-31', { totalRevenue: 240, operatingRevenue: 230 }], ['2025-12-31', { operatingRevenue: 200 }],
      ['2024-12-31', { totalRevenue: 181, operatingRevenue: 180 }]]);
    assert.deepEqual(r.cells, [{ value: 240 }, { value: 200 }, { value: 181 }], 'partial return: the returned rows win, the rest is carried');
    assert.equal(r.fill.carried.size, 1);
    // Rows without totalRevenue that answer no operatingRevenue either are no outage evidence: mapped as before.
    const plain = resolve(base, [['2026-12-31', { totalRevenue: 240 }], ['2025-12-31', { netIncome: 5 }]]);
    assert.deepEqual(plain.cells, [{ value: 240 }, null]);
    assert.equal(plain.fill, null);
    // A series with totalRevenue in every row maps as without context, even in an outage run (no _revenueFill key).
    const fin = [{ date: '2024-12-31', totalRevenue: 180, operatingIncome: 20 }, { date: '2025-12-31', totalRevenue: 200, operatingIncome: 25 }];
    assert.equal(JSON.stringify(mapFTSToAnnual(fin, [], { outage: true, stored: _storedRevenue(base, 'annual'), currency: 'USD' })),
      JSON.stringify(mapFTSToAnnual(fin, [])));
  });

  await check('quoteSummary (review r1 M2): a fill it contradicts by more than 0.5 % is rejected; rejections carry their reason', () => {
    const list = op => [['2026-12-31', { operatingRevenue: op }], ['2025-12-31', { operatingRevenue: 200 }], ['2024-12-31', { operatingRevenue: 180 }]];
    const withQs = (s, l, q) => _resolveFTSRevenue(rows(l), { outage: true, stored: _storedRevenue(s, 'annual'), currency: 'USD',
      quoteSummary: new Map([['2026-12-31', q]]) }, '12M');
    assert.deepEqual(withQs(base, list(230), 230 * 1.004).cells[0], { value: 230, source: SRC }, 'within 0.5 %: filled');
    const off = withQs(base, list(230), 230 * 1.006);
    assert.equal(off.cells[0], null);
    assert.deepEqual([off.fill.rejected[0].reason, off.fill.rejected[0].quoteSummary], ['quotesummary-mismatch', 230 * 1.006]);
    assert.equal(withQs(base, list(230), 0).cells[0].value, 230, 'a quoteSummary 0 is no evidence');
    assert.equal(withQs(snap(), list(230), 230).fill.rejected[0].reason, 'no-anchor');
    assert.equal(resolve(base, [['2026-12-31', { operatingRevenue: 230 }], ['2025-12-31', { operatingRevenue: 210 }]]).fill.rejected[0].reason, 'anchor-mismatch');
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
    // A held cell without the vendor value it replaced stays empty and is counted.
    const held = snap({ annual: [['2025-12-31', { value: null, financialMissing: { reasonCode: 'metric-held' } }]] });
    assert.equal(resolve(held, [['2025-12-31', { operatingRevenue: 120 }]]).fill.carryNull, 1);
  });

  await check('stored context: statement-currency FX, Q4 vendor value, duplicate ends and holds (review r1 L1)', () => {
    const sc = snap({ annual: [['2025-12-31', { value: 100 }]] });
    Object.assign(sc.meta, { statementCurrencyOriginal: 'JPY', statementFxRateApplied: 0.5 });
    assert.equal(_storedRevenue(sc, 'annual').get('2025-12-31').board, 200, 'the statement-currency table rate, not fxRateApplied');
    assert.equal(_storedRevenue(snap({ quarterly: [['2025-12-31', { value: 30, yahooQ4Correction: { originalVendorNativeValue: 40 } }]] }), 'quarterly').get('2025-12-31').carry, 40);
    assert.equal(_storedRevenue(snap({ annual: [['2025-12-31', { value: 1 }], ['2025-12-31', { value: 2 }]] }), 'annual').size, 0, 'an end stored twice is ambiguous');
    assert.equal(_storedRevenue({ ...base, meta: { ...base.meta, _reportingCcyHold: true } }, 'annual').size, 0, 'a held record proves no native value');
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
    const b = mapFTSToQuarterly(q, { outage: true, stored: _storedRevenue(s, 'quarterly'), currency: 'USD' });
    assert.deepEqual(b.revenueQEnds, ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30']);
    assert.deepEqual(b.revenueQ, [{ value: 31, source: SRC }, { value: 30 }, { value: 28 }, { value: 27 }, null]);
    assert.equal(b.revenueQ.length, b.opIncQ.length);
    assert.deepEqual(b._revenueFill.filled[0].anchors.map(a => a.end), ['2026-06-30', '2026-03-31']);
    // A semi-annual stored series never anchors or fills a 3M answer.
    const half = snap({ qDuration: '6M', quarterly: [['2026-06-30', { value: 60 }], ['2025-12-31', { value: 55 }]] });
    const h = mapFTSToQuarterly(q, { outage: true, stored: _storedRevenue(half, 'quarterly'), currency: 'USD' });
    assert(!h.revenueQ.some(c => c != null));
  });

  await check('canary (review r3 L2): an older or quarterly row without totalRevenue keeps the dated warning and deadline', () => {
    const row = (date, total, op) => ({ date, totalRevenue: total, operatingRevenue: op });
    const annual = [row('2024-12-31', null, 90), row('2025-12-31', 110, 110)];   // oldest first; newest row is back
    assert.equal(revenueRow(annual, []).date, '2024-12-31');
    assert.equal(revenueRow([row('2024-12-31', 90, 90), row('2025-12-31', 110, 110)], [row('2026-09-30', null, 30)]).date, '2026-09-30');
    assert.equal(revenueRow([row('2024-12-31', 90, 90), row('2025-12-31', 110, 110)], []).date, '2025-12-31', 'all back: the latest row, ok');
    assert.equal(revenueRow([row('2024-12-31', null, 90), row('2025-12-31', null, null)], []).date, '2025-12-31', 'latest row without both: fails as before');
    assert.equal(revenueRow([{ date: '2021-12-31' }, row('2024-12-31', null, null), row('2025-12-31', 110, 110)], [{ date: '2025-06-30' }]).date,
      '2025-12-31', 'a row with neither revenue field is never picked (review #190 L1: TSM 2021-12-31 and 2025-06-30 live)');
    const r = revenueRow(annual, []);
    assert.equal(revenueCheck('NVDA', r.totalRevenue, r.operatingRevenue, '2027-01-06').level, 'fail', 'the deadline fires on a partial return');
  });

  await check('canary (review r3 L2): checkAnchor classifies a quarterly row without totalRevenue (stubbed Yahoo, no network)', async () => {
    const saved = { quoteSummary: canaryYf.quoteSummary, fundamentalsTimeSeries: canaryYf.fundamentalsTimeSeries };
    const row = { date: '2025-12-31', totalRevenue: 110, operatingRevenue: 110, dilutedAverageShares: 10, sellingGeneralAndAdministration: 5 };
    canaryYf.quoteSummary = async () => ({});
    canaryYf.fundamentalsTimeSeries = async (s, o) => o.module !== 'financials' ? []
      : o.type === 'annual' ? [row] : [{ date: '2026-09-30', operatingRevenue: 30 }];
    const failures = [], warnings = [];
    try { await checkAnchor('NVDA', failures, warnings); } finally { Object.assign(canaryYf, saved); }
    const hits = [...failures, ...warnings].filter(m => m.includes('.FTS.financials.totalRevenue'));   // {} payload: quoteSummary paths fail separately
    assert.equal(hits.length, 1, 'one revenue message');
    assert.ok(hits[0].replace(/^ALARM an Karl: /, '').startsWith('NVDA (older or quarterly row).FTS.financials.totalRevenue'), hits[0]);
  });

  await check('canary: totalRevenue missing with operatingRevenue warns until ' + REVENUE_OUTAGE_WARN_UNTIL + ', then fails', () => {
    assert.equal(revenueCheck('NVDA', 1, null, '2026-12-08').level, 'ok');
    assert.equal(revenueCheck('NVDA', null, 96221e6, '2026-12-08').level, 'warn');
    assert.equal(REVENUE_OUTAGE_WARN_UNTIL, '2027-01-05');
    assert.equal(revenueCheck('NVDA', null, 96221e6, REVENUE_OUTAGE_WARN_UNTIL).level, 'warn');
    const late = revenueCheck('NVDA', null, 96221e6, '2027-01-06');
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
  const qs = ys => ({ price: { currency: 'USD', regularMarketPrice: 100, marketCap: 1e12 }, summaryDetail: { fiftyTwoWeekHigh: 130 }, financialData: { financialCurrency: 'USD' },
    quoteType: { quoteType: 'EQUITY' }, summaryProfile: { sector: 'Financial Services', industry: 'Banks' },
    incomeStatementHistory: { incomeStatementHistory: ys.map(y => ({ endDate: y + '-12-31', totalRevenue: ftsRev[y] * 0.9, operatingIncome: ftsRev[y] / 12 })) } });
  const cachePath = path.join(__dirname, '..', 'fundamentals-cache/OLD.json');
  // The fixture's quarters (2025-12-31: 90, 2026-06-30: 100) come back with operatingRevenue only on the outage day.
  const opQuarters = [{ date: '2025-12-31', operatingRevenue: 90, grossProfit: 30, operatingIncome: 15, netIncome: 8 },
    { date: '2026-06-30', operatingRevenue: 100, grossProfit: 40, operatingIncome: 20, netIncome: 10 }];
  // Normal day, then outage day; quoteSummary of the outage day without 2026 unless qsOutage says otherwise.
  async function outagePull(pullSource = source, qsOutage = qs(years.slice(0, 4)), truncate = false) {
    const first = fixture({ summaryResponse: qs(years.slice(0, 4)), annualResponses: { financials: fin(years, true), 'cash-flow': [], 'balance-sheet': [] } });
    await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const next = fixture({ snapshots: [s], summaryResponse: qsOutage, quarterlyRows: opQuarters,
      annualResponses: { financials: fin(['2026', ...years], false), 'cash-flow': [], 'balance-sheet': [] },
      manual: ['OLD'], now: NOW + 86400000, pullSource });
    next.files.delete(cachePath);   // CI restores snapshots, never the FTS cache
    const snapPath = [...next.files.keys()].find(k => k.includes('b6-virtual') && k.endsWith('OLD.json'));
    if (truncate) next.files.set(snapPath, next.files.get(snapPath).subarray(0, 900));
    const m = await next.run();
    let out = null; try { out = next.stored('OLD'); } catch (e) { /* still truncated */ }
    return { s, m, status: (m.results[0] || {}).status, out, logs: next.logs, cache: next.files.get(path.resolve(cachePath)) };
  }

  await check('pullAll: stored years keep their FTS values, the new year is anchored, no basis switch to quoteSummary', async () => {
    const { s, m, status, out, logs, cache } = await outagePull();
    assert.equal(status, 'ok');
    assert.deepEqual(s.annual.annualRev.map(v), [1200, 1100, 1000, 900, 800], 'precondition: FTS won on the normal day');
    assert(s.meta.annualIncomeConflicts.length >= 4, 'precondition: the conflict is recorded');
    assert.deepEqual(out.annual.annualRevEnds, ['2026-12-31', ...years.map(y => y + '-12-31')]);
    assert.deepEqual(out.annual.annualRev.map(v), [1260, 1200, 1100, 1000, 900, 800]);
    assert.equal(out.annual.annualRev[0].source, SRC);
    assert(out.annual.annualRev.slice(1).every(c => Object.keys(c).join() === 'value'), 'kept cells stay plain');
    assert.deepEqual(out.meta.statementPeriods.annualRev.map(p => p.carriedForward || null), [null, 'snapshot', 'snapshot', 'snapshot', 'snapshot', 'snapshot']);
    assert.equal(out.meta.statementPeriods.annualRev[1].fetchedAt, s.meta.statementPeriods.annualRev[0].fetchedAt);
    assert.deepEqual(out.meta.statementPeriods.revenueQ.map(p => p.carriedForward || null), ['snapshot', 'snapshot'], 'quarters are stamped too');
    assert(out.meta.annualIncomeConflicts.length >= 4, 'the conflict stays visible');
    assert.equal(cache, undefined, 'an outage bundle is never cached');
    assert(logs.some(l => l.includes('Yahoo FTS without totalRevenue: 1 tickers; on the board 7 stored periods unchanged, 1 new periods filled')));
    assert.deepEqual([m._silentErrors.revenueOutageTickers, m._silentErrors.revenueOutageKept, m._silentErrors.revenueOutageFilled,
      m._silentErrors.revenueOutageGuardRetained], [1, 7, 1, 0], 'board counters in the manifest');
  });

  await check('break-once: without the stored context the guard has to retain the ticker, the new year is lost', async () => {
    const call = "mapFTSToAnnual(fts.annualFin, fts.annualCash, revenueCtx('annual'))";
    assert.equal(source.split(call).length, 2, 'anchor must hit the one production call site');
    const { status, out, m } = await outagePull(source.replace(call, 'mapFTSToAnnual(fts.annualFin, fts.annualCash, null)'));
    assert.equal(status, 'price-only', 'the quoteSummary basis would have won; the board check keeps the stored values');
    assert.deepEqual(out.annual.annualRev.map(v), [1200, 1100, 1000, 900, 800]);
    assert.equal(m._silentErrors.revenueOutageGuardRetained, 1);
  });

  await check('pullAll (review r1 M2): quoteSummary 10 % off the new year rejects its fill; stored years stay', async () => {
    const { status, out, m } = await outagePull(source, qs(['2026', ...years.slice(0, 3)]));
    assert.equal(status, 'ok');
    assert.deepEqual(out.annual.annualRev.map(v).filter(x => x != null), [1200, 1100, 1000, 900, 800], 'no 2026 value, nothing moved');
    assert.equal(m._silentErrors.revenueOutageQuoteSummaryMismatch, 1);
    const ctx = "quoteSummary: series === 'annual' ? qsRevenue(";
    assert.equal(source.split(ctx).length, 2, 'anchor must hit the one context site');
    const broken = await outagePull(source.replace(ctx, "quoteSummary: null && series === 'annual' ? qsRevenue("), qs(['2026', ...years.slice(0, 3)]));
    assert.equal(broken.out.annual.annualRev[0].value, 1260, 'break-once: without the quoteSummary context the contradicted fill lands');
  });

  // Review r1 S1: the merge picks its winner by revenue period count, and the outage can move that count either way.
  // (a) the oldest stored FTS year comes back without any field: FTS 4 against quoteSummary 4 at a 10 % lower basis.
  // (b) quoteSummary won (denser) and holds a conflict year; a filled new year makes FTS win 5:4.
  const flipRev = { 2026: 1300, 2025: 1200, 2024: 1100, 2023: 1000, 2022: 900, 2021: 800 };
  const flipQs = (ys, f, sector = 'Financial Services') => ({ ...qs([]), summaryProfile: { sector, industry: 'X' },
    incomeStatementHistory: { incomeStatementHistory: ys.map(y => ({ endDate: y + '-12-31', totalRevenue: flipRev[y] * f(y),
      operatingIncome: flipRev[y] / 10, grossProfit: flipRev[y] / 2, netIncome: flipRev[y] / 20 })) } });
  const flipRow = (y, total, bare) => (bare ? { date: y + '-12-31' } : { date: y + '-12-31', operatingRevenue: flipRev[y],
    ...(total ? { totalRevenue: flipRev[y] } : {}), operatingIncome: flipRev[y] / 10, grossProfit: flipRev[y] / 2, netIncome: flipRev[y] / 20 });
  const flipCases = {
    a: { qs: flipQs(['2025', '2024', '2023', '2022'], () => 0.9), normal: ['2021', '2022', '2023', '2024', '2025'].map(y => flipRow(y, true)),
      outage: ['2021', '2022', '2023', '2024', '2025'].map(y => flipRow(y, false, y === '2021')), moved: [1080, 990, 900, 810] },
    b: { qs: flipQs(['2025', '2024', '2023', '2022'], y => (y === '2022' ? 1.1 : 1), 'Technology'),
      normal: ['2022', '2023', '2024', '2025'].map(y => ({ date: y + '-12-31', operatingRevenue: flipRev[y], totalRevenue: flipRev[y], netIncome: flipRev[y] / 20 })),
      outage: ['2022', '2023', '2024', '2025', '2026'].map(y => ({ date: y + '-12-31', operatingRevenue: flipRev[y], netIncome: flipRev[y] / 20 })), moved: [1300, 1200, 1100, 1000, 900] },
    n: { qs: flipQs(['2025', '2024', '2023', '2022'], () => 0.9), qsOutage: flipQs(['2026', '2025', '2024', '2023'], () => 0.9),
      normal: ['2021', '2022', '2023', '2024', '2025'].map(y => flipRow(y, true)), outage: ['2022', '2023', '2024', '2025', '2026'].map(y => flipRow(y, false)) },
  };
  async function flipPull(kind, pullSource = source) {
    const c = flipCases[kind];
    const first = fixture({ summaryResponse: c.qs, annualResponses: { financials: c.normal, 'cash-flow': [], 'balance-sheet': [] } });
    await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    s.metrics.fiftyTwoWeekHigh.value = 99; // the answer of the day says 130
    const next = fixture({ snapshots: [s], summaryResponse: c.qsOutage || c.qs, annualResponses: { financials: c.outage, 'cash-flow': [], 'balance-sheet': [] },
      manual: ['OLD'], now: NOW + 86400000, pullSource });
    next.files.delete(cachePath);
    const m = await next.run();
    return { s, m, status: m.results[0].status, out: next.stored('OLD'), logs: next.logs };
  }
  const guardLine = '} else if (check.moved.length) {';
  // review r3 L1: a row without totalRevenue is evidence on its own, but only at a stored period (review #190 M1)
  const storedLine = ' && storedEnds.has(_isoDay(r.date))';
  const evidenceLine = 'rows.some(r => _revenueOutageRow(r)' + storedLine + ')';
  for (const kind of ['a', 'b']) {
    await check(`pullAll (review r1 S1 ${kind}): a merge winner flip is caught, the stored revenue stays, price only`, async () => {
      const { s, m, status, out, logs } = await flipPull(kind);
      if (kind === 'a') assert.deepEqual(s.annual.annualRev.map(v), [1200, 1100, 1000, 900, 800], 'precondition: FTS won on the normal day');
      else assert(Math.abs(s.annual.annualRev[3].value / 990 - 1) < 1e-9 && s.meta.annualIncomeConflicts.length === 1, 'precondition: quoteSummary won with one conflict year');
      assert.equal(status, 'price-only');
      assert.deepEqual(out.annual.annualRev.map(v), s.annual.annualRev.map(v));
      assert.equal(out.meta.fundamentalsRetainedReason, m.results[0].fundamentalsRetainedReason);
      assert.match(out.meta.fundamentalsRetainedReason, /totalRevenue/); assert.deepEqual(out.metrics.fiftyTwoWeekHigh, { value: 130, source: 'yahoo_quoteSummary', confidence: 0.9, asOf: out.meta.asOf, regularMarketTime: null });
      assert.equal(m._silentErrors.revenueOutageGuardRetained, 1);
      assert(logs.some(l => l.includes('1 tickers retained by the revenue guard')));
    });
    await check(`break-once (review r1 S1 ${kind}): without the board check the stored revenue moves`, async () => {
      assert.equal(source.split(guardLine).length, 2, 'anchor must hit the one guard branch');
      const { status, out } = await flipPull(kind, source.replace(guardLine, '} else if (false) {'));
      assert.equal(status, 'ok');
      assert.deepEqual(out.annual.annualRev.map(v), flipCases[kind].moved);
    });
  }

  // Review 28.12.2026: the accounts arrive after the price answer. A message time ahead of the clock on arrival is unknown, also when it
  // is past before this path stores the high; else the next valid message (15 s older) could not replace that high.
  async function highOverHold(pullSource = source) {
    const c = flipCases.a, plus = s => new Date(NOW + 86400000 + s * 1000).toISOString();
    const first = fixture({ summaryResponse: c.qs, annualResponses: { financials: c.normal, 'cash-flow': [], 'balance-sheet': [] } });
    await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const answer = structuredClone(c.qs); answer.price.regularMarketPrice = 120;
    let end = 0; const accounts = { 'cash-flow': [], 'balance-sheet': [], get financials() { next.setNow(end); return c.outage; } };
    const next = fixture({ snapshots: [s], summaryResponse: answer, annualResponses: accounts, manual: ['OLD'], now: NOW + 86400000, pullSource });
    next.files.delete(cachePath);
    const pull = async (high, sent, from, to) => {
      answer.summaryDetail.fiftyTwoWeekHigh = high; answer.price.regularMarketTime = sent; next.setNow(Date.parse(from)); end = Date.parse(to);
      const m = await next.run(), out = next.stored('OLD');
      assert.equal(m.results[0].status, 'price-only'); assert.equal(m._silentErrors.revenueOutageGuardRetained, 1);
      assert.equal(out.meta.asOf, to, 'the clock moved inside the pull');
      return [out.metrics.fiftyTwoWeekHigh.value, out.metrics.fiftyTwoWeekHigh.regularMarketTime, out.marketCap.regularMarketTime];
    };
    return [await pull(125, plus(30), plus(0), plus(60)), await pull(150, plus(15), plus(120), plus(180))];
  }
  await check('pullAll (review 28.12.): a price answer kept by the revenue guard is judged by the clock at which it arrived', async () => {
    const at = s => new Date(NOW + 86400000 + s * 1000).toISOString();
    assert.deepEqual(await highOverHold(), [[125, null, at(30)], [150, at(15), at(15)]]);
    const line = '0.9, newAsOf, q.quoteTimes);';
    assert.equal(source.split(line).length, 2, 'anchor must hit the one writer');
    const again = await highOverHold(source.replace(line, '0.9, newAsOf, { high: _usableQuoteTime(q.quoteTimes?.marketCap, newAsOf) });'));
    assert.deepEqual(again.map(r => r.slice(0, 2)), [[125, at(30)], [125, at(30)]], 'break-once: a second verdict keeps the lower high');
  });

  // Review r1 M1: totalRevenue returns for the newest year only; the older rows still answer operatingRevenue only.
  async function partialPull(pullSource = source) {
    const first = fixture({ summaryResponse: flipQs(['2025', '2024', '2023', '2022'], () => 0.9),
      annualResponses: { financials: ['2021', '2022', '2023', '2024', '2025'].map(y => flipRow(y, true)), 'cash-flow': [], 'balance-sheet': [] } });
    await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const next = fixture({ snapshots: [s], summaryResponse: flipQs(['2026', '2025', '2024', '2023'], () => 0.9),
      annualResponses: { financials: ['2022', '2023', '2024', '2025', '2026'].map(y => flipRow(y, y === '2026')), 'cash-flow': [], 'balance-sheet': [] },
      manual: ['OLD'], now: NOW + 86400000, pullSource });
    next.files.delete(cachePath);
    const m = await next.run();
    return { s, m, status: m.results[0].status, out: next.stored('OLD'), logs: next.logs };
  }
  await check('pullAll (review r1 M1): a partial return of totalRevenue keeps the stored years and takes the returned year', async () => {
    const { s, status, out, logs } = await partialPull();
    assert.deepEqual(s.annual.annualRev.map(v), [1200, 1100, 1000, 900, 800], 'precondition');
    assert.equal(status, 'ok');
    assert.deepEqual(out.annual.annualRev.map(v), [1300, 1200, 1100, 1000, 900], 'FY2021 leaves at the old end only');
    assert(logs.some(l => l.includes('Yahoo FTS without totalRevenue: 1 tickers')), 'the outage stays visible in the run log');
  });
  await check('break-once (review r1 M1): deciding per series lets the partial return switch the basis', async () => {
    const rule = 'total.every(v => v == null) || total.some((v, i) => v == null && op[i] != null)';
    assert.equal(source.split(rule).length, 2, 'anchor must hit the one outage rule');
    const { status, out } = await partialPull(source.replace(rule, 'total.every(v => v == null)').replace(evidenceLine, 'false').replace(guardLine, '} else if (false) {'));
    assert.equal(status, 'ok');
    assert.deepEqual(out.annual.annualRev.map(v), [1170, 1080, 990, 900], 'quoteSummary basis, -10 %');
  });

  // Review r2 M1: a truncated snapshot counts as no snapshot and self-heals with a full pull, outage or not.
  const m1Line = 'if (pendingRevenueTally.length && !reportingHold && _parsedSnapshot) {';
  await check('pullAll (review r2 M1): a truncated snapshot self-heals on an outage day', async () => {
    const { status, out } = await outagePull(source, undefined, true);
    assert.equal(status, 'ok');
    assert(out && out.annual, 'the snapshot is rewritten and parses');
    assert.equal(source.split(m1Line).length, 2, 'anchor must hit the one guard condition');
    const broken = await outagePull(source.replace(m1Line, 'if (pendingRevenueTally.length && !reportingHold && _priorSnapshotText) {'), undefined, true);
    assert.deepEqual([broken.m.results.length, broken.out], [0, null], 'break-once: reading the unparsed text fails the ticker every day');
  });

  // Review r2 M2: outage mode is decided once per run. A normal day maps like main even for a firm whose quarterly
  // rows never carry revenue (BRVE/SMMT-like): FY2025 restated 1200 -> 1230 and the new FY2026 reach the board.
  const runLine = '&& await _revenueOutageRunState();';
  async function normalDay(pullSource = source) {
    const row = (y, r) => ({ date: y + '-12-31', totalRevenue: r, operatingRevenue: r, operatingIncome: r / 10, grossProfit: r / 2, netIncome: r / 20 });
    const bare = ['2025-09-30', '2025-12-31', '2026-03-31', '2026-06-30'].map(date => ({ date, netIncome: -5, operatingIncome: -6 }));
    const fin = list => ({ financials: list, 'cash-flow': [], 'balance-sheet': [] });
    const first = fixture({ manual: ['OLD'], env: {}, quarterlyRows: bare, annualResponses: fin([row(2022, 900), row(2023, 1000), row(2024, 1100), row(2025, 1200)]) });
    first.files.delete(cachePath); await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const next = fixture({ snapshots: [s], quarterlyRows: bare, annualResponses: fin([row(2023, 1000), row(2024, 1100), row(2025, 1230), row(2026, 1300)]),
      manual: ['OLD'], env: {}, now: NOW + 86400000, pullSource });
    next.files.delete(cachePath);
    const m = await next.run();
    return { m, status: m.results[0].status, out: next.stored('OLD'), logs: next.logs };
  }
  await check('pullAll (review r2 M2): a normal day maps like main although one series never carries totalRevenue', async () => {
    const { m, status, out, logs } = await normalDay();
    assert.equal(status, 'ok');
    assert.deepEqual(out.annual.annualRev.map(v), [1300, 1230, 1100, 1000]);
    assert.equal(m._silentErrors.revenueOutageTickers, 0);
    assert(logs.some(l => l.includes('Yahoo revenue outage: off for this run')));
    assert.equal(source.split(runLine).length, 2, 'anchor must hit the one run-state call');
    assert.equal((await normalDay(source.replace(runLine, '&& true;'))).status, 'price-only', 'break-once: deciding per series holds the firm');
    assert.equal(source.split(evidenceLine).length, 2, 'anchor must hit the one evidence rule');
    assert.equal((await normalDay(source.replace(evidenceLine, 'rows.some(() => _revenueOutageShape(rows))'))).status, 'price-only',
      'break-once: a series without any revenue field as evidence of its own holds the firm (review r2 M2)');
  });
  // Review #190 M1: a normal day (probe off) where OLD has one sparse quarterly row with operatingRevenue only at a
  // period never stored (ALA.TO 2025-09-30 was empty before the outage). Not evidence: FY2025 1200 -> 1230 and the new
  // FY2026 reach the board as on main.
  async function sparseNormalDay(pullSource = source) {
    const row = (y, r) => ({ date: y + '-12-31', totalRevenue: r, operatingRevenue: r, operatingIncome: r / 10, grossProfit: r / 2, netIncome: r / 20 });
    const day1 = [row('2022', 900), row('2023', 1000), row('2024', 1100), row('2025', 1200)];
    const day2 = [row('2023', 1000), row('2024', 1100), row('2025', 1230), row('2026', 1300)];
    const qsOf = list => ({ price: { currency: 'USD', regularMarketPrice: 100, marketCap: 1e12 }, financialData: { financialCurrency: 'USD' },
      quoteType: { quoteType: 'EQUITY' }, summaryProfile: { sector: 'Health Care', industry: 'Biotechnology' },
      incomeStatementHistory: { incomeStatementHistory: list.slice().reverse().map(r => ({ endDate: r.date, totalRevenue: r.totalRevenue,
        operatingIncome: r.operatingIncome, grossProfit: r.grossProfit, netIncome: r.netIncome })) } });
    const full = ['2025-12-31', '2026-03-31', '2026-06-30'].map((date, i) => ({ date, totalRevenue: 300 + 10 * i, operatingRevenue: 300 + 10 * i, netIncome: 15, operatingIncome: 30 }));
    const quarters = [{ date: '2025-09-30', operatingRevenue: 290 }, ...full];
    const anchor = { summary: qsOf(day1), financials: day1, 'cash-flow': [], 'balance-sheet': [], quarters: full };
    const providers = fin => ({ NVDA: anchor, TSM: anchor, OLD: { summary: qsOf(fin), financials: fin, 'cash-flow': [], 'balance-sheet': [], quarters } });
    const first = fixture({ providersByTicker: providers(day1), manual: ['OLD'], env: {} });
    first.files.delete(cachePath); await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const next = fixture({ snapshots: [s], providersByTicker: providers(day2), manual: ['OLD'], env: {}, now: NOW + 86400000, pullSource });
    next.files.delete(cachePath);
    const m = await next.run();
    return { m, status: m.results[0].status, out: next.stored('OLD'), logs: next.logs };
  }
  await check('pullAll (review #190 M1): a sparse operatingRevenue-only row at a never-stored period is no evidence on a normal day', async () => {
    const { m, status, out, logs } = await sparseNormalDay();
    assert(logs.some(l => l.includes('Yahoo revenue outage: off for this run')), 'precondition: the probe says off');
    assert.equal(status, 'ok');
    assert.deepEqual(out.annual.annualRev.map(v), [1300, 1230, 1100, 1000]);
    assert.equal(m._silentErrors.revenueOutageTickers, 0);
    assert.equal(source.split(storedLine).length, 2, 'anchor must hit the one stored-period condition');
    assert.equal((await sparseNormalDay(source.replace(storedLine, ''))).status, 'price-only', 'break-once: any such row as evidence holds the firm');
  });
  await check('pullAll (review r2 M2): the run where totalRevenue returns updates a held firm', async () => {
    const held = await flipPull('a');
    assert.equal(held.status, 'price-only', 'precondition: held on the outage day');
    const back = fixture({ snapshots: [held.out], summaryResponse: flipCases.a.qs, manual: ['OLD'], now: NOW + 2 * 86400000,
      annualResponses: { financials: ['2022', '2023', '2024', '2025', '2026'].map(y => flipRow(y, true)), 'cash-flow': [], 'balance-sheet': [] } });
    back.files.delete(cachePath);
    const m = await back.run();
    assert.equal(m.results[0].status, 'ok');
    assert.deepEqual(back.stored('OLD').annual.annualRev.map(v), [1300, 1200, 1100, 1000, 900]);
    assert.equal(m._silentErrors.revenueOutageTickers, 0);
  });
  await check('pullAll (review r2 M2): a quarterly-only outage puts the run in outage too', async () => {
    const annual = () => ({ financials: fin(years, true), 'cash-flow': [], 'balance-sheet': [] });
    const first = fixture({ summaryResponse: qs(years.slice(0, 4)), annualResponses: annual() });
    await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const next = fixture({ snapshots: [s], summaryResponse: qs(years.slice(0, 4)), quarterlyRows: opQuarters, annualResponses: annual(),
      manual: ['OLD'], now: NOW + 86400000 });
    next.files.delete(cachePath);
    await next.run();
    assert(next.logs.some(l => l.includes('Yahoo revenue outage: on for this run (NVDA quarterly')));
    assert.deepEqual(next.stored('OLD').meta.statementPeriods.revenueQ.map(p => p.carriedForward || null), ['snapshot', 'snapshot']);
  });
  // Review r3 L1: Yahoo returns the anchors first. The probe says off, OLD still answers operatingRevenue only: its
  // rows are evidence of their own, so the outage path holds the stored revenue as on a full outage day.
  async function anchorsBackPull(pullSource = source) {
    const first = fixture({ summaryResponse: qs(years.slice(0, 4)), annualResponses: { financials: fin(years, true), 'cash-flow': [], 'balance-sheet': [] } });
    await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const back = { financials: fin(years, true), quarters: [{ date: '2026-06-30', totalRevenue: 100, operatingRevenue: 100 }] };
    const next = fixture({ snapshots: [s], manual: ['OLD'], now: NOW + 86400000, pullSource, providersByTicker: { NVDA: back, TSM: back,
      OLD: { summary: qs(years.slice(0, 4)), financials: fin(['2026', ...years], false), 'cash-flow': [], 'balance-sheet': [], quarters: opQuarters } } });
    next.files.delete(cachePath);
    const m = await next.run();
    return { m, status: m.results[0].status, out: next.stored('OLD'), logs: next.logs };
  }
  await check('pullAll (review r3 L1): anchors back first, the other firms keep their stored revenue', async () => {
    const { m, status, out, logs } = await anchorsBackPull();
    assert(logs.some(l => l.includes('Yahoo revenue outage: off for this run')), 'precondition: the probe says off');
    assert.equal(status, 'ok');
    assert.deepEqual(out.annual.annualRev.map(v), [1260, 1200, 1100, 1000, 900, 800], 'as on a full outage day');
    assert.equal(m._silentErrors.revenueOutageTickers, 1);
    assert.equal(source.split(evidenceLine).length, 2, 'anchor must hit the one evidence rule');
    const broken = await anchorsBackPull(source.replace(evidenceLine, 'false'));
    assert.notDeepEqual(broken.out.annual.annualRev.map(v), [1260, 1200, 1100, 1000, 900, 800], 'break-once: without the evidence rule the run maps as main');
  });
  await check('pullAll (review r2 M2): no probe answer keeps the outage handling on', async () => {
    const { s } = await flipPull('a');
    const c = flipCases.a;
    const next = fixture({ snapshots: [s], manual: ['OLD'], now: NOW + 86400000,
      providersByTicker: { OLD: { summary: c.qs, financials: c.outage, 'cash-flow': [], 'balance-sheet': [], quarters: opQuarters } } });
    next.files.delete(cachePath);
    const m = await next.run();
    assert.equal(m.results[0].status, 'price-only');
    assert(next.logs.some(l => l.includes('no probe answer, outage handling stays on')));
  });

  // Review r2 M3: the new year's fill is rejected (quoteSummary 10 % apart), the oldest stored year leaves the FTS
  // window; nothing stored moves, so the ticker is written with an empty 2026.
  const shiftLine = "const endsAfter = ends.filter(e => typeof e === 'string' && _isoDay(e) === e).sort()";
  await check('pullAll (review r2 M3): an empty new period still shifts the window, the ticker is written', async () => {
    const { s, status, out } = await flipPull('n');
    assert.deepEqual(s.annual.annualRev.map(v), [1200, 1100, 1000, 900, 800], 'precondition');
    assert.equal(status, 'ok');
    assert.deepEqual(out.annual.annualRevEnds.slice(0, 1).concat(out.annual.annualRev.map(v)), ['2026-12-31', null, 1200, 1100, 1000, 900]);
    assert.equal(source.split(shiftLine).length, 2, 'anchor must hit the one window line');
    assert.equal((await flipPull('n', source.replace(shiftLine, 'const endsAfter = [...after.keys()].sort()'))).status, 'price-only',
      'break-once: counting only valued ends holds the ticker');
  });
  await check('board check (review r2 L1): a lost period without a newer one and a 1 % move both count as moved', () => {
    const { _revenueBoardCheck } = require('../pull-yahoo.js');
    const prior = snap({ annual: [['2025-12-31', { value: 1200 }], ['2024-12-31', { value: 1100 }], ['2023-12-31', { value: 1000 }]] });
    assert.deepEqual(_revenueBoardCheck(prior, snap({ annual: [['2025-12-31', { value: 1200 }], ['2024-12-31', { value: 1100 }]] })).moved.map(x => x.end), ['2023-12-31']);
    assert.deepEqual(_revenueBoardCheck(prior, snap({ annual: [['2025-12-31', { value: 1212 }], ['2024-12-31', { value: 1100 }], ['2023-12-31', { value: 1000 }]] })).moved.map(x => x.end), ['2025-12-31']);
  });

  // Review r2 L1: a forced currency repair (stale currency envelope) is written even when stored revenue moves.
  await check('pullAll (review r2 L1): the board check stands aside for a forced currency repair', async () => {
    const probe = '? _existingSnapshotMissingCurrencyNormalization(_parsedSnapshot)';
    assert.equal(source.split(probe).length, 2, 'anchor must hit the one probe call');
    const { status, out, logs } = await flipPull('a', source.replace(probe, '? true'));
    assert.equal(status, 'ok');
    assert.deepEqual(out.annual.annualRev.map(v), flipCases.a.moved);
    assert(logs.some(l => l.includes('revenue outage guard skipped for a forced currency repair')));
  });

  // Review r2 L1: the quarterly quoteSummary cross-check. A new quarter 2026-09-30 anchored on both stored quarters,
  // quoteSummary 10 % apart: rejected; without the quarterly quoteSummary map it would land.
  await check('pullAll (review r2 L1): quoteSummary 10 % off a new quarter rejects its fill', async () => {
    const q3 = { date: '2026-09-30', operatingRevenue: 110, grossProfit: 44, operatingIncome: 22, netIncome: 11 };
    const qsQ = { ...qs(years.slice(0, 4)), incomeStatementHistoryQuarterly: { incomeStatementHistory: [{ endDate: '2026-09-30', totalRevenue: 121, operatingIncome: 22 }] } };
    const run = async pullSource => {
      const first = fixture({ summaryResponse: qs(years.slice(0, 4)), annualResponses: { financials: fin(years, true), 'cash-flow': [], 'balance-sheet': [] } });
      await first.run(); const s = first.stored('OLD');
      s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
      const next = fixture({ snapshots: [s], summaryResponse: qsQ, quarterlyRows: [...opQuarters, q3], pullSource,
        annualResponses: { financials: fin(years, false), 'cash-flow': [], 'balance-sheet': [] }, manual: ['OLD'], now: NOW + 86400000 });
      next.files.delete(cachePath);
      const m = await next.run(), out = next.stored('OLD');
      return { m, q: out.timeseries.revenueQEnds.map((e, i) => [e, v(out.timeseries.revenueQ[i])]) };
    };
    const { m, q } = await run(source);
    assert.equal(m._silentErrors.revenueOutageQuoteSummaryMismatch, 1);
    assert(!q.some(([e, x]) => e === '2026-09-30' && x === 110), 'the contradicted fill stays out');
    const map = ': qsRevenue(canonical.timeseries.revenueQ, canonical.timeseries.revenueQEnds) });';
    assert.equal(source.split(map).length, 2, 'anchor must hit the quarterly map');
    const broken = await run(source.replace(map, ': new Map() });'));
    assert(broken.q.some(([e, x]) => e === '2026-09-30' && x === 110), 'break-once: without the quarterly map the fill lands');
  });

  // Review of #232, 6672.TW: quoteSummary answers 0 for a quarter in which operatingRevenue is 100. Without a stored
  // snapshot nothing anchors the quarter and no guard runs; with the 0 already stored, the guard would keep it.
  const zeroQs = (newest, y2025) => ({ ...qs(years.slice(0, 4)), incomeStatementHistory: { incomeStatementHistory: [
    { endDate: '2025-12-31', totalRevenue: y2025, operatingIncome: 0 }, { endDate: '2024-12-31', totalRevenue: 990, operatingIncome: 90 }] },
    incomeStatementHistoryQuarterly: { incomeStatementHistory: [{ endDate: '2026-06-30', totalRevenue: newest, operatingIncome: 0 },
      { endDate: '2025-12-31', totalRevenue: 90, operatingIncome: 0 }, { endDate: '2025-09-30', totalRevenue: 80, operatingIncome: 0 }] } });
  const quarters = out => Object.fromEntries(out.timeseries.revenueQEnds.map((e, i) => [e, v(out.timeseries.revenueQ[i])]));
  async function zeroPull({ pullSource = source, stored = null, rows = opQuarters, annual = fin(['2024', '2025'].reverse(), false), summary = zeroQs(0, 0) } = {}) {
    const next = fixture({ snapshots: [stored || { meta: { ticker: 'OLD' }, annual: {}, timeseries: {} }], summaryResponse: summary, quarterlyRows: rows, pullSource,
      annualResponses: { financials: annual, 'cash-flow': [], 'balance-sheet': [] }, manual: ['OLD'], now: NOW + 86400000 });
    if (!stored) for (const k of [...next.files.keys()]) if (k.includes('b6-virtual') && k.endsWith('OLD.json')) next.files.delete(k);
    next.files.delete(path.resolve(cachePath)); next.files.delete(cachePath);
    const m = await next.run();
    return { m, status: (m.results[0] || {}).status, out: next.stored('OLD'), logs: next.logs };
  }
  const emptyLine = 'if (revenueZeroRule) {\n          for (const [block, field', baselineLine = 'if (baseline !== _parsedSnapshot) {';
  assert.equal(source.split(baselineLine).length, 2, 'anchor must hit the one baseline swap');
  await check('pullAll (review #232): without a snapshot a quoteSummary 0 against non-zero operatingRevenue is emptied, not shown', async () => {
    const { m, out, logs } = await zeroPull();
    assert.equal(quarters(out)['2026-06-30'], null, 'no revenue of 0 on the board');
    assert.equal(quarters(out)['2025-12-31'], 90);
    assert.equal(v(out.annual.annualRev[out.annual.annualRevEnds.indexOf('2025-12-31')]), null, 'the year too');
    assert.equal(m._silentErrors.revenueOutageDisprovedZero, 2);
    assert(logs.some(l => l.includes('quoteSummary revenue 0 against non-zero operatingRevenue in 2 period(s)')));
    assert.equal(source.split(emptyLine).length, 2, 'anchor must hit the one call site');
    const broken = await zeroPull({ pullSource: source.replace(emptyLine, 'if (false) {\n          for (const [block, field') });
    assert.equal(quarters(broken.out)['2026-06-30'], 0, 'break-once: the 0 lands (6672.TW, growth -100 %)');
  });
  await check('pullAll (review #232): a 0 that operatingRevenue does not contradict stays', async () => {
    for (const op of [0, null]) {
      const rows = [opQuarters[0], { ...opQuarters[1], operatingRevenue: op }];
      const { m, out } = await zeroPull({ rows, summary: zeroQs(0, 1080) });
      assert.equal(quarters(out)['2026-06-30'], 0, 'operatingRevenue ' + op);
      assert.equal(m._silentErrors.revenueOutageDisprovedZero, 0);
    }
  });
  await check('pullAll (re-check #232): the probe anchors have totalRevenue back, a firm without it and without a snapshot still shows no 0', async () => {
    // The probe asks NVDA and TSM through the same fake Yahoo; a source in which the probe answers "off" stands for that day.
    const probe = 'const _revenueOutageRunState = () => (_revenueOutageRun = _revenueOutageRun || _revenueOutageProbe());';
    assert.equal(source.split(probe).length, 2, 'anchor must hit the run state');
    const off = source.replace(probe, 'const _revenueOutageRunState = async () => false;');
    const { m, out } = await zeroPull({ pullSource: off });
    assert.deepEqual([quarters(out)['2026-06-30'], m._silentErrors.revenueOutageDisprovedZero], [null, 2]);
    const rule = 'revenueZeroRule = [';
    assert.equal(source.split(rule).length, 2, 'anchor must hit the rule');
    const broken = await zeroPull({ pullSource: off.replace(rule, 'revenueZeroRule = outageRun && [') });
    assert.equal(quarters(broken.out)['2026-06-30'], 0, 'break-once: bound to the outage run the 0 lands');
  });
  await check('pullAll (review #232): a stored disproved 0 leaves the board and the quarter is filled behind its anchor', async () => {
    const s = (await zeroPull({ pullSource: source.replace(emptyLine, 'if (false) {\n          for (const [block, field') })).out;
    assert.equal(quarters(s)['2026-06-30'], 0, 'precondition: the 0 is stored');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const rows = [{ date: '2025-09-30', operatingRevenue: 80, netIncome: 7 }, ...opQuarters];
    const { m, status, out } = await zeroPull({ stored: s, rows });
    assert.equal(status, 'ok');
    assert.deepEqual([quarters(out)['2026-06-30'], quarters(out)['2025-12-31']], [100, 90]);
    assert.equal(out.timeseries.revenueQ[out.timeseries.revenueQEnds.indexOf('2026-06-30')].source, SRC);
    assert.equal(m._silentErrors.revenueOutageGuardRetained, 0);
    assert.equal(m._silentErrors.revenueOutageFilled, 1, 'a fill in place of the stored 0 counts');
    const held = await zeroPull({ stored: s, rows, pullSource: source.replace(baselineLine, 'if (false) {') });
    assert.deepEqual([held.status, quarters(held.out)['2026-06-30']], ['price-only', 0], 'break-once: the guard keeps the wrong 0');
  });
  await check('pullAll (review #232): the history refill does not put a disproved 0 back when no anchor fills the quarter (RAYMOND.NS)', async () => {
    const s = (await zeroPull({ pullSource: source.replace(emptyLine, 'if (false) {\n          for (const [block, field') })).out;
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const rows = [{ ...opQuarters[0], operatingRevenue: 70 }, opQuarters[1]];   // anchor 70 against stored 90: no fill
    const { status, out } = await zeroPull({ stored: s, rows });
    assert.deepEqual([status, quarters(out)['2026-06-30'], quarters(out)['2025-12-31']], ['ok', null, 90]);
    const y2025 = o => v(o.annual.annualRev[o.annual.annualRevEnds.indexOf('2025-12-31')]);
    assert.deepEqual([y2025(s), y2025(out)], [0, null], 'the stored year of 0 is not refilled either');
    const broken = await zeroPull({ stored: s, rows, pullSource: source.replace(baselineLine, 'if (false) {') });
    assert.equal(quarters(broken.out)['2026-06-30'], 0, 'break-once: with the stored 0 in the baseline it comes back');
  });
  // Codex on #232 (22.12.2026): the three combinations its probes found.
  const storedZero = async (options = {}) => {
    const s = (await zeroPull({ ...options, pullSource: source.replace(emptyLine, 'if (false) {\n          for (const [block, field') })).out;
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    return s;
  };
  await check('pullAll (Codex #232, 1): the only outage row sits on a disproved 0, the anchors are back; other stored revenue stays guarded', async () => {
    const s = await storedZero({ summary: zeroQs(0, 1080) }), summary = zeroQs(0, 1080);
    summary.incomeStatementHistoryQuarterly.incomeStatementHistory[1].totalRevenue = 900;   // stored 90
    const annual = [['2024-12-31', 990], ['2025-12-31', 1080]].map(([date, x]) => ({ date, totalRevenue: x, operatingRevenue: x }));
    const off = source.replace('const _revenueOutageRunState = () => (_revenueOutageRun = _revenueOutageRun || _revenueOutageProbe());', 'const _revenueOutageRunState = async () => false;');
    assert.notEqual(off, source);
    const { m, status, out } = await zeroPull({ stored: s, summary, annual, rows: [opQuarters[1]], pullSource: off });
    assert.deepEqual([status, m._silentErrors.revenueOutageGuardRetained], ['price-only', 1]);
    assert.deepEqual([quarters(out)['2026-06-30'], quarters(out)['2025-12-31'], quarters(out)['2025-09-30']], [null, 90, 80]);
    const evidence = 'storedEnds: new Set([...storedRevenue[series].keys(), ..._disprovedZeroEnds(_parsedSnapshot, series)]),';
    assert.equal(off.split(evidence).length, 2, 'anchor must hit the evidence map');
    const broken = await zeroPull({ stored: s, summary, annual, rows: [opQuarters[1]], pullSource: off.replace(evidence, '') });
    assert.equal(quarters(broken.out)['2025-12-31'], 900, 'break-once: without the evidence the stored 90 moves');
    // Re-check of Tag 1649: the emptied period is still evidence in the following runs.
    assert.deepEqual(out.meta.revenueZeroDisproved, { quarterly: ['2026-06-30'] });
    let again = out;
    for (const day of [2, 3]) {
      const next = await zeroPull({ stored: JSON.parse(JSON.stringify(again)), summary, annual, rows: [opQuarters[1]], pullSource: off });
      assert.deepEqual([next.status, quarters(next.out)['2026-06-30'], quarters(next.out)['2025-12-31']], ['price-only', null, 90], 'run ' + day);
      again = next.out;
    }
    const forgot = JSON.parse(JSON.stringify(out)); delete forgot.meta.revenueZeroDisproved;
    assert.equal(quarters((await zeroPull({ stored: forgot, summary, annual, rows: [opQuarters[1]], pullSource: off })).out)['2025-12-31'], 900, 'break-once: without the note the 90 moves in run 2');
  });
  await check('pullAll (Codex #232, 2): fundamentals retained for another revenue change still lose the disproved 0', async () => {
    const s = await storedZero(), summary = zeroQs(0, 0);
    summary.incomeStatementHistory.incomeStatementHistory[1].totalRevenue = 980;   // stored 990
    const annual = fin(['2024', '2025'].reverse(), false).map(x => (x.date === '2024-12-31' ? { ...x, totalRevenue: 980 } : x));
    const run = pullSource => zeroPull({ stored: s, summary, annual, rows: [{ ...opQuarters[0], operatingRevenue: 70 }, opQuarters[1]], pullSource });
    const { status, out } = await run(source);
    assert.deepEqual([status, quarters(out)['2026-06-30'], quarters(out)['2025-12-31']], ['price-only', null, 90]);
    assert.equal(v(out.annual.annualRev[out.annual.annualRevEnds.indexOf('2024-12-31')]), 990, 'the other change is still held back');
    assert.equal(quarters((await run(source.replace(baselineLine, 'if (false) {'))).out)['2026-06-30'], 0, 'break-once');
  });
  await check('pullAll (Codex #232, 2): a stale-quarter reload loses the newest annual 0 as well', async () => {
    const summary = zeroQs(0, 0), rows = [opQuarters[0], { ...opQuarters[1], date: '2026-03-31' }];
    summary.incomeStatementHistoryQuarterly.incomeStatementHistory[0].endDate = '2026-03-31';
    const s = await storedZero({ summary, rows });
    s.annual.annualBalance = [{ currentAssets: 100 }]; s.meta.fundamentalsAsOf = '2026-09-28T02:17:00Z';
    const f = fixture({ snapshots: [s], summaryResponse: summary, quarterlyRows: rows, now: NOW + 86400000,
      annualResponses: { financials: fin(['2024', '2025'].reverse(), false), 'cash-flow': [], 'balance-sheet': [] } });
    f.files.delete(path.resolve(cachePath)); f.files.delete(cachePath);
    const m = await f.run(), out = f.stored('OLD');
    assert.equal(m.n_stale_quarter_selected, 1, 'precondition: the reload path');
    assert.deepEqual([v(s.annual.annualRev[0]), v(out.annual.annualRev[0]) ?? null, quarters(out)['2026-03-31'] ?? null], [0, null, null]);
  });
  await check('pullAll (Codex #232, 3): a stored 0 written as a plain number is emptied too', async () => {
    const summary = zeroQs(0, 0);
    summary.incomeStatementHistoryQuarterly.incomeStatementHistory[2].endDate = '2025-06-30';
    const s = await storedZero({ summary });
    s.timeseries.revenueQ[s.timeseries.revenueQEnds.indexOf('2026-06-30')] = 0;
    const { out } = await zeroPull({ stored: s, summary, rows: [{ ...opQuarters[0], operatingRevenue: 70 }, opQuarters[1]] });
    assert.equal(quarters(out)['2026-06-30'] ?? null, null);
    assert.notEqual(require('../lib/rev-growth-basis.js').revGrowthLeg(out).pct, -100);
  });
  await check('pullAll (re-check of Tag 1649): an emptied newest period does not open the window for the oldest stored one', async () => {
    const s = await storedZero(), summary = zeroQs(0, 0), rows = [{ ...opQuarters[0], operatingRevenue: 70 }, opQuarters[1]];
    summary.incomeStatementHistoryQuarterly.incomeStatementHistory.pop();   // 2025-09-30 (80) is gone, no newer quarter came
    const { m, status, out } = await zeroPull({ stored: s, summary, rows });
    assert.deepEqual([status, m._silentErrors.revenueOutageGuardRetained], ['price-only', 1]);
    assert.deepEqual([quarters(out)['2026-06-30'], quarters(out)['2025-12-31'], quarters(out)['2025-09-30']], [null, 90, 80]);
    const window = ', ..._disprovedZeroEnds(prior, series)].sort()';
    assert.equal(source.split(window).length, 2, 'anchor must hit the window');
    const broken = await zeroPull({ stored: s, summary, rows, pullSource: source.replace(window, '].sort()') });
    assert.equal(quarters(broken.out)['2025-09-30'] ?? null, null, 'break-once: the 80 leaves');
  });
  await check('pullAll: a noted period stays empty without a fundamentals answer, and the note goes when a value arrives', async () => {
    const noted = (await zeroPull()).out;
    assert.deepEqual(noted.meta.revenueZeroDisproved, { annual: ['2025-12-31'], quarterly: ['2026-06-30'] });
    noted.meta.fundamentalsTimeseriesFetchedAt = noted.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const silent = await zeroPull({ stored: noted, rows: [], annual: [] });
    assert.equal(quarters(silent.out)['2026-06-30'] ?? null, null, 'the 0 of quoteSummary does not come back');
    const init = 'new Set(_disprovedZeroEnds(_parsedSnapshot, series).filter(end => !tabled.has(end)))';
    assert.equal(source.split(init).length, 2, 'anchor must hit the start of the full pull');
    const broken = await zeroPull({ stored: noted, rows: [], annual: [], pullSource: source.replace(init, 'new Set()') });
    assert.equal(quarters(broken.out)['2026-06-30'], 0, 'break-once: without the note it does');
    // A run in which quoteSummary leaves the period out does not end the note (re-check of Tag 1650).
    const shorter = zeroQs(0, 0); shorter.incomeStatementHistoryQuarterly.incomeStatementHistory.shift();
    const gap = await zeroPull({ stored: noted, summary: shorter, rows: [], annual: [] });
    assert.equal(quarters(gap.out)['2026-06-30'], undefined, 'precondition: the period is not in the series');
    assert.deepEqual(gap.out.meta.revenueZeroDisproved, noted.meta.revenueZeroDisproved);
    const total = { ...opQuarters[1], totalRevenue: 100 };
    const back = await zeroPull({ stored: noted, summary: zeroQs(100, 1080), rows: [{ date: '2025-09-30', totalRevenue: 80, operatingRevenue: 80 }, { ...opQuarters[0], totalRevenue: 90 }, total],
      annual: [['2024-12-31', 990], ['2025-12-31', 1080]].map(([date, x]) => ({ date, totalRevenue: x, operatingRevenue: x })) });
    assert.equal(quarters(back.out)['2026-06-30'], 100);
    assert.equal(back.out.meta.revenueZeroDisproved, undefined);
  });
  await check('pullAll (re-check of Tag 1649): the emptied baseline comes from the stored text, not from an object a failed price-only attempt changed', async () => {
    const s = await storedZero();
    s.annual.annualBalance = [{ currentAssets: 100 }]; s.meta.asOf = s.meta.fundamentalsAsOf = s.meta.fundamentalsTimeseriesFetchedAt = '2026-09-28T02:17:00Z';
    s.marketCap.regularMarketTime = '2026-06-01T15:00:00.000Z';
    const hold = async pullSource => {
      const f = fixture({ snapshots: [JSON.parse(JSON.stringify(s))], summaryResponse: zeroQs(0, 0), quarterlyRows: opQuarters, pullSource, now: NOW + 86400000, quoteMarketCap: 1e8,
        annualResponses: { financials: fin(['2024', '2025'].reverse(), false), 'cash-flow': [], 'balance-sheet': [] }, env: { STALE_QUARTER_RELOAD: '0' } });
      f.files.delete(path.resolve(cachePath)); f.files.delete(cachePath);
      await f.run(); return f.stored('OLD').meta.stalePriceHold;
    };
    assert.equal((await hold(source) || {}).priceDay, '2026-06-01');
    const text = '_snapshotWithoutDisprovedZeros(JSON.parse(_priorSnapshotText), revenueNonZeroEnds)';
    assert.equal(source.split(text).length, 2, 'anchor must hit the text');
    assert.equal(await hold(source.replace(text, 'baseline')), undefined, 'break-once: the old price day is lost');
  });
  await check('a 0 the hand table names as the vendor value is left for the table', () => {
    const zero = require('../configs/financial-known-cases.json').cases.find(c => c.field === 'revenueQ' && c.expectedBadValue === 0 && c.replacementValue);
    const rows = [{ date: zero.period, operatingRevenue: 5 }, { date: '2001-03-31', operatingRevenue: 5 }];
    assert.deepEqual([...require('../pull-yahoo.js')._nonZeroOperatingRevenueEnds(rows, zero.ticker, 'revenueQ')], ['2001-03-31']);
    assert.equal(require('../pull-yahoo.js')._nonZeroOperatingRevenueEnds(rows, 'ZZZ', 'revenueQ').size, 2);
    const all = require('../configs/financial-known-cases.json').cases, left = (c, t = c.ticker, f = c.field) =>
      !require('../pull-yahoo.js')._nonZeroOperatingRevenueEnds([{ date: c.period, operatingRevenue: 5 }], t, f).size;
    assert.equal(left(zero, zero.ticker, 'annualRev'), false, 'only the series the case names');
    const alias = all.find(c => c.field === 'revenueQ' && c.expectedBadValue === 0 && (c.listingAliases || []).length);
    if (alias) assert.equal(left(alias, alias.listingAliases[0]), true, 'an alias listing as well');
    const other = all.find(c => c.field === 'revenueQ' && c.expectedBadValue > 0);
    assert.equal(left(other), false, 'a case about another vendor value does not keep a 0');
    for (const call of ["fts.annualFin : [], stock.ticker, 'annualRev')", "fts.quarterlyFin : [], stock.ticker, 'revenueQ')"]) assert.equal(source.split(call).length, 2, call);
  });

  await check('manifest: every revenue outage counter is in _silentErrors and merged across shards', () => {
    const { REVENUE_OUTAGE_COUNTERS } = require('../scripts/merge-shard-manifests.js');
    const keys = Object.keys(require('../pull-yahoo.js')._silentErrorCounts()).filter(k => k.startsWith('revenueOutage'));
    assert.deepEqual(keys.sort(), REVENUE_OUTAGE_COUNTERS.slice().sort());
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
    const m = await next.run();
    return { s, status: m.results[0].status, out: next.stored('OLD') };
  }

  await check('pullAll: a stored year FTS never answered stays out of the FTS bundle, quoteSummary keeps winning (NBTX-like)', async () => {
    const { s, status, out } = await uncoveredPull();
    assert.deepEqual(s.annual.annualRev.map(v), ['2025', '2024', '2023', '2022'].map(y => nb[y] * 1.1), 'precondition: quoteSummary won four years against three');
    assert.equal(status, 'ok', 'written, not merely retained by the board check');
    assert.deepEqual(out.annual.annualRev.map(v), s.annual.annualRev.map(v), 'every stored year keeps its board value');
  });

  await check('break-once: carrying the year FTS never answered flips the winner; the board check catches it, without it stored years move', async () => {
    const line = 'if (!st[i].recorded && !op[i]) { fill.uncovered++; return null; }';
    assert.equal(source.split(line).length, 2, 'anchor must hit the one rule line');
    const { s, status } = await uncoveredPull(source.replace(line, ''));
    assert.equal(status, 'price-only', 'second line of defence: the board check retains the ticker');
    const { out } = await uncoveredPull(source.replace(line, '').replace(guardLine, '} else if (false) {'));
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
      ['2024-12-31', { operatingRevenue: 89 }]]), { outage: true, stored: B._storedRevenue(czr, 'annual'), currency: 'USD' }, '12M');
    assert.notEqual(r.cells[0], null, 'the broken copy fills what the live code rejects');
  });

  console.log(`\n${passed} checks passed`);
})().catch(e => { console.error('FAIL', e && e.stack || e); process.exit(1); });
