'use strict';
// 26.12.2026: three Korean firms whose stored quarters are not the filed ones (DART). Hanmi Science: three quarters of revenue carry the
// share of profit of associates and one gross profit is larger than the filed revenue (growth 0.22 % on a wrong base). CJ CheilJedang:
// the fourth quarter 2025 is the year minus nine months before their restatement. Daewoong: the second quarter 2026 is the parent company alone.
// Fixture: stored packets of data day 26.12.2026, cut to the cells the tests read.
const test = require('node:test'), assert = require('node:assert/strict');
const { applyFinancialCases, financialReasons, table } = require('../lib/financial-known-cases.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const { preserveReloadHistory } = require('../lib/reload-history.js');
const { buildUniverse } = require('../scripts/write-filter-universe.js');
const { fixture, NOW } = require('./stale-quarter-reload.test.js');
const stored = require('./fixtures/hand-table-korea-20261226.json');

const REVISION = '2026-12-26-korea', FIELDS = ['revenueQ', 'grossProfitQ', 'opIncQ', 'netIncomeQ'];
const HELD = { '008930.KS': ['revenueQ 2025-09-30', 'revenueQ 2025-12-31', 'revenueQ 2026-03-31', 'grossProfitQ 2025-09-30'],
  '097950.KS': ['revenueQ 2025-12-31'], '069620.KS': ['revenueQ 2026-06-30'] };
const ROWS = table.cases.filter(c => c.revision === REVISION);
const without = { ...table, cases: table.cases.filter(c => c.revision !== REVISION) };
const v = x => (x && typeof x === 'object' ? x.value : x);
const packet = ticker => structuredClone(stored[ticker]);
const held = (s, options) => applyFinancialCases(s, options).snapshot;
const feed = s => buildUniverse({ snapshots: [s], excluded: new Map([[s.meta.ticker, ['dup-issuer']]]), generatedAt: '2026-12-26T12:00:00.000Z' }).rows[0];
const native = (s, field, end) => Math.round(v(s.timeseries[field][s.timeseries.revenueQEnds.indexOf(end)]) / s.meta.fxRateApplied);

test('the named cells are empty with their reason, every other cell stays; without the rows the wrong values show', () => {
  assert.equal(ROWS.length, 6);
  assert.ok(ROWS.every(c => c.replacementValue === null && c.currency === 'KRW' && c.sources.every(s => s.url.startsWith('https://dart.fss.or.kr/'))));
  for (const [ticker, cells] of Object.entries(HELD)) {
    const raw = packet(ticker), s = held(packet(ticker)), open = held(packet(ticker), { table: without }), empty = [];
    for (const f of FIELDS) raw.timeseries[f].forEach((cell, i) => {
      const end = raw.timeseries.revenueQEnds[i], now = v(s.timeseries[f][i]);
      assert.equal(v(open.timeseries[f][i]) ?? null, v(cell) ?? null, `${ticker} ${f} ${end}: the guard is the row itself`);
      if (now == null && v(cell) != null) empty.push(`${f} ${end}`); else assert.equal(now ?? null, v(cell) ?? null, `${ticker} ${f} ${end}`);
    });
    assert.deepEqual(empty.sort(), cells.slice().sort(), ticker);
    assert.deepEqual(s.annual, raw.annual, ticker + ': the years stay');
    for (const c of ROWS.filter(x => x.ticker === ticker)) {
      assert.equal(native(raw, c.field, c.period), c.expectedBadValue, c.caseId);
      assert.ok(financialReasons(s).includes(c.reason), c.caseId);
      assert.ok(c.reason.includes(c.period.split('-').reverse().join('.')), 'the text names its own quarter');
    }
  }
});

test('the wrong values are explained by the filed figures', () => {
  const bad = (t, f, p) => ROWS.find(c => c.ticker === t && c.field === f && c.period === p).expectedBadValue;
  const near = (a, b) => assert.ok(Math.abs(a - b) < 10, `${a} against ${b}`);
  near(bad('008930.KS', 'revenueQ', '2025-09-30'), 342511980369 + 19585684450);
  near(bad('008930.KS', 'revenueQ', '2026-03-31'), 353702972178 + 21918309750);
  near(bad('008930.KS', 'revenueQ', '2025-12-31'), 1356957532846 - 1012931165519 - 58355943810);
  assert.ok(bad('008930.KS', 'grossProfitQ', '2025-09-30') > 342511980369, 'gross profit above the filed revenue');
  assert.equal(bad('097950.KS', 'revenueQ', '2025-12-31'), (27342589100 - 21885146934) * 1000);
  assert.equal(Math.round(400195393558 / 1e6) * 1e6, bad('069620.KS', 'revenueQ', '2026-06-30'));
});

test('Hanmi grows by the filed years, 5.73 instead of 0.22 percent; CJ and Daewoong keep what they showed', () => {
  assert.equal(feed(held(packet('008930.KS'), { table: without })).g, 0.22);
  assert.equal(feed(held(packet('008930.KS'))).g, 5.73);
  const leg = revGrowthLeg(held(packet('008930.KS')));
  assert.deepEqual([leg.periodEnd, leg.priorPeriodEnd], ['2025-12-31', '2024-12-31']);
  for (const [ticker, g] of [['097950.KS', 7.01], ['069620.KS', undefined]]) for (const options of [undefined, { table: without }]) {
    assert.equal(feed(held(packet(ticker), options)).g, g, ticker);
  }
});

test('the preferred share of CJ carries the same packet and the same hold', () => {
  const s = packet('097950.KS'); s.meta.ticker = '097955.KS';
  assert.equal(v(held(s).timeseries.revenueQ[3]), null);
});

test('no pull path puts a held value back: history refill, then two full pulls with the wrong value still delivered', async () => {
  for (const [ticker, cells] of Object.entries(HELD)) {
    const next = held(packet(ticker));
    preserveReloadHistory(next, packet(ticker));
    for (const c of cells) { const [f, end] = c.split(' '); assert.equal(v(next.timeseries[f][next.timeseries.revenueQEnds.indexOf(end)]), null, `${ticker} ${c}`); }
  }
  const TICKER = '069620.KS', raw = packet(TICKER), fx = raw.meta.fxRateApplied, q = raw.timeseries, n = x => (v(x) == null ? null : Math.round(v(x) / fx));
  const quarterlyRows = [...q.revenueQEnds.map((date, i) => ({ date, totalRevenue: n(q.revenueQ[i]), operatingRevenue: n(q.revenueQ[i]), netIncome: n(q.netIncomeQ[i]) })).reverse(),
    { date: '2026-12-31', totalRevenue: 450e9, operatingRevenue: 450e9, netIncome: 2e10 }];
  const annual = [2024, 2025].map(y => ({ date: y + '-12-31', totalRevenue: 1.5e12, operatingRevenue: 1.5e12, grossProfit: 8e11, operatingIncome: 1.9e11, netIncome: 1.9e11 }));
  let s = raw;
  for (const day of [0, 1]) {
    const f = fixture({ snapshots: [s], manual: [TICKER], now: NOW + 144 * 864e5 + day * 864e5, quarterlyRows, annualResponses: { financials: annual, 'cash-flow': [], 'balance-sheet': [] },
      summaryResponse: { price: { currency: 'KRW', regularMarketPrice: 150000, marketCap: 1.7e12 }, financialData: { financialCurrency: 'KRW' }, quoteType: { quoteType: 'EQUITY' },
        summaryProfile: { sector: 'Healthcare', industry: 'Drug Manufacturers' } } });
    await f.run(); s = f.stored(TICKER);
    assert.deepEqual(s.timeseries.revenueQEnds, ['2026-12-31', '2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31'], 'the new quarter arrives');
    assert.deepEqual(s.timeseries.revenueQ.map(x => v(x) == null), [false, false, true, false, false]);
  }
});
