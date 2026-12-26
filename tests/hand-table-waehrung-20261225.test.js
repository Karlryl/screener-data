'use strict';
// 25.12.2026: amounts read in the wrong currency, found by counting the vendor's currency marks.
// Six Hong Kong listings report in yuan, the vendor names no currency and the pull guessed the trading currency HKD (15 % too small).
// SMIC's statements are in USD, the vendor names CNY. Compass, Denglin and Xinde: only the year 2022 is wrong and withheld.
// Pasqal reports in EUR, the vendor's yearly statement is in USD and was read as EUR (growth 429.91 % instead of the printed 369 %).
// Fixture: stored packets of data day 19.12.2026. The packets go back to the vendor's amounts and through the real converter.
const test = require('node:test'), assert = require('node:assert/strict');
const { _convertSnapshotToUSD } = require('../pull-yahoo.js');
const { loadReportingCurrencyTable, reportingCurrencyFill, reportingRowPending, PROVENANCE } = require('../lib/reporting-currency-hand-table.js');
const { loadStatementCurrencyTable, statementRowPending } = require('../lib/statement-currency-hand-table.js');
const { applyFinancialCases, table } = require('../lib/financial-known-cases.js');
const { growth3, buildUniverse } = require('../scripts/write-filter-universe.js');
const score = require('../src/scoring/score.js'), formulas = require('../src/scoring/formulas/index.js');
const { pinFx, PINNED_RATES } = require('./fixtures/fx/pin-fx.js');
const { stored, snapshots } = require('./fixtures/hand-table-waehrung-20261225.json');
pinFx();

const v = x => (x && typeof x === 'object' ? x.value : x);
const near = (a, b, why) => assert.ok(Math.abs(a / b - 1) < 1e-6, `${why}: ${a} against ${b}`);
// Printed revenue 2025, in the currency of the filing.
const RMB = { '2065.HK': 406721e3, '9917.HK': 171292e3, '2681.HK': 11237576e3, '7672.HK': 1012159e3, '6935.HK': 702703e3, '9621.HK': 1867611e3 };

function vendorPacket(ticker) {
  const s = structuredClone(stored[ticker]), f = s.meta.fxRateApplied;
  const div = x => (x == null ? x : typeof x === 'number' ? x / f : 'value' in x ? { ...x, value: x.value == null ? x.value : x.value / f }
    : Object.fromEntries(Object.entries(x).map(([k, n]) => [k, typeof n === 'number' ? n / f : n])));
  for (const block of [s.annual, s.timeseries]) for (const k of Object.keys(block)) if (!k.endsWith('Ends')) block[k] = block[k].map(div);
  for (const k of ['revenueTTM', 'ebitda']) if (s.metrics[k]) s.metrics[k] = div(s.metrics[k]);
  s.marketCap = div(s.marketCap);
  s.meta.reportingCurrency = s.meta.reportingCurrencyOriginal; s.meta.tradingCurrency = s.meta.reportingCurrencyOriginal; s.meta.fxConverted = false;
  delete s.meta.reportingCurrencyOriginal; delete s.meta.fxRateApplied;
  return s;
}

test('six Hong Kong listings: the filed yuan are converted as yuan, the market cap stays in HKD', () => {
  const rows = loadReportingCurrencyTable();
  for (const [ticker, revenue] of Object.entries(RMB)) {
    assert.equal(stored[ticker].meta.ccyAmbiguous, true, ticker + ': the currency was guessed');
    assert.equal(stored[ticker].meta.reportingCurrencyOriginal, 'HKD');
    assert.equal(reportingRowPending(stored[ticker], rows), true, ticker + ': the stored packet is pulled again');
    const fill = reportingCurrencyFill(ticker, null, rows);
    assert.deepEqual(fill, { currency: 'CNY', source: PROVENANCE });
    const without = _convertSnapshotToUSD(vendorPacket(ticker));
    // The held year 2022 of Denglin and Xinde names yuan: under a guessed HKD the whole revenue series is withheld, never shown wrong.
    if (ticker === '9917.HK' || ticker === '7672.HK') assert.equal(v(without.annual.annualRev[0]), null);
    else near(v(without.annual.annualRev[0]), revenue * PINNED_RATES.HKD, ticker + ' without the row stays wrong');
    const packet = vendorPacket(ticker);
    Object.assign(packet.meta, { reportingCurrency: fill.currency, reportingCurrencySource: fill.source, ccyAmbiguous: false });
    const s = _convertSnapshotToUSD(packet);
    assert.equal(s.meta._reportingCcyHandTableConflict, undefined, ticker);
    near(v(s.annual.annualRev[0]), revenue * PINNED_RATES.CNY, ticker + ' revenue');
    near(v(s.marketCap), v(vendorPacket(ticker).marketCap) * PINNED_RATES.HKD, ticker + ' market cap');
    if (s.metrics.priceSales) near(v(s.metrics.priceSales), v(stored[ticker].metrics.priceSales) * PINNED_RATES.HKD / PINNED_RATES.CNY, ticker + ' P/S');
    assert.equal(reportingRowPending(s, rows), false, ticker + ': no second pull');
  }
});

test('SMIC: statements in USD stay USD, the trailing revenue in CNY is converted', () => {
  const s = _convertSnapshotToUSD(vendorPacket('688981.SS'));
  near(v(s.annual.annualRev[0]), 9326799e3, 'revenue 2025 as printed');
  near(v(s.timeseries.revenueQ[0]), 3190038e3, 'third quarter 2026 as printed');
  near(v(s.metrics.revenueTTM), v(stored['688981.SS'].metrics.revenueTTM) / stored['688981.SS'].meta.fxRateApplied * PINNED_RATES.CNY, 'trailing revenue');
  const rows = loadStatementCurrencyTable();
  assert.equal(statementRowPending(stored['688981.SS'], rows), true); assert.equal(statementRowPending(s, rows), false);
  const other = vendorPacket('688981.SS'); other.meta.ticker = 'OTHER.SS';
  near(v(_convertSnapshotToUSD(other).annual.annualRev[0]), 9326799e3 * PINNED_RATES.CNY, 'without the row the amount is 6.7 times too small');
});

test('Compass, Denglin and Xinde: only 2022 is withheld, the newer years and the yearly growth stay', () => {
  for (const ticker of ['CPG.L', 'CMPGF', 'XGR2.DE', '9917.HK', '7672.HK']) {
    const raw = snapshots[ticker], s = applyFinancialCases(structuredClone(raw)).snapshot;
    assert.equal(v(s.annual.annualRev[3]), null, ticker); assert.equal(raw.annual.annualRevEnds[3].slice(0, 4), '2022');
    for (const i of [0, 1, 2]) assert.equal(v(s.annual.annualRev[i]), v(raw.annual.annualRev[i]), ticker + ' year ' + i);
    assert.equal(growth3(raw), { '9917.HK': -5.09, '7672.HK': 41.18 }[ticker] ?? 17.38, ticker + ': the wrong three-year growth'); assert.equal(growth3(s), null, ticker);
    assert.ok(table.cases.some(c => c.ticker === ticker && c.field === 'annualRev' && c.period === raw.annual.annualRevEnds[3].slice(0, 10)));
  }
  assert.ok(Math.abs(v(snapshots['CPG.L'].annual.annualRev[3]) / 25512e6 - 1.1167) < 1e-4, 'the vendor took the rate of 30.09.2022, not the average 1.28');
});

test('Pasqal has no score, no growth and no P/S; without the rows the wrong values show', () => {
  const raw = snapshots.PSQL, fx = raw.meta.fxRateApplied, q = table.quarantines.find(x => x.ticker === 'PSQL');
  assert.equal(raw.meta.reportingCurrencyOriginal, 'EUR');
  assert.ok(Math.abs(v(raw.annual.annualRev[0]) / fx / 16468e3 - 1.1746) < 1e-3); assert.ok(Math.abs(v(raw.annual.annualRev[1]) / fx / 3508e3 - 1.0406) < 1e-3);
  const without = { ...table, quarantines: table.quarantines.filter(x => x !== q), reviewHolds: table.reviewHolds.filter(x => x.ticker !== 'PSQL'), metricHolds: table.metricHolds.filter(x => x.ticker !== 'PSQL') };
  const scored = config => score.scoreUniverse([applyFinancialCases(structuredClone(raw), config).snapshot], formulas)[0];
  const feed = config => buildUniverse({ snapshots: [applyFinancialCases(structuredClone(raw), config).snapshot], excluded: new Map([['PSQL', ['data-suspect']]]), generatedAt: '2026-12-19T05:00:00.000Z' }).rows[0];
  assert.ok(Number.isFinite(scored({ table: without }).score), 'the guard is the row itself'); assert.equal(feed({ table: without }).g, 429.91); assert.equal(feed({ table: without }).ps, 31.23); assert.equal(feed({ table: without }).gm, 60.65);
  assert.equal(scored().score, null); assert.equal(scored().reason, 'data-suspect'); assert.equal(scored().reasonText, q.reason);
  for (const k of ['g', 'g3', 'ps', 'evs', 'gm']) assert.equal(feed()[k], undefined, k);
});
