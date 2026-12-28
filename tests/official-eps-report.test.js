'use strict';
// Run standalone: node tests/official-eps-report.test.js (exit 0 green, 1 red). The file scripts/official-eps-report.js writes for scripts/official-corpus.js.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { build } = require('../scripts/official-eps-report.js');
const { epsTwelveMonths, otherClaims, commonHolders, setRatios } = require('../lib/official-ratios.js');

const END = '2026-10-31', AS_OF = '2026-12-19', M = 1e6;
const year = (val) => ({ start: '2025-11-01', end: END, val, form: '10-K', filed: '2026-12-10', accn: 'a' }), day = (val) => ({ end: END, val, form: '10-K', filed: '2026-12-10', accn: 'a' });
const usd = (row) => ({ units: { USD: [row] } }), shares = (row) => ({ units: { shares: [row] } }), per = (row) => ({ units: { 'USD/shares': [row] } });
// A profit of the firm that preferred dividends turn into a loss of the common stock.
const FACTS = { facts: { 'us-gaap': {
  EarningsPerShareDiluted: per(year(-0.5)), EarningsPerShareBasic: per(year(-0.5)), NetIncomeLoss: usd(year(50 * M)), NetIncomeLossAvailableToCommonStockholdersBasic: usd(year(-50 * M)),
  WeightedAverageNumberOfDilutedSharesOutstanding: shares(year(100 * M)), WeightedAverageNumberOfSharesOutstandingBasic: shares(year(100 * M)),
  StockholdersEquity: usd(day(900 * M)), Liabilities: usd(day(100 * M)), LiabilitiesAndStockholdersEquity: usd(day(1000 * M)), PreferredStockSharesOutstanding: shares(day(0)) } } };
const snapshot = (ticker) => ({ meta: { ticker, mostRecentQuarter: END + 'T00:00:00.000Z', tradingCurrency: 'USD' }, price: { regularMarketPrice: 20, currencyUnit: 'USD' }, marketCap: { value: 2000 * M, asOf: '2026-12-18' }, metrics: { revenueTTM: { value: 500 * M } },
  annual: { annualNetIncome: [{ value: 50 * M }], annualNetIncomeEnds: [END], annualBalance: [{ totalEquity: 900 * M }], annualBalanceEnds: [END] } });

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eps-report-'));
  try {
    const facts = path.join(dir, 'facts'), records = path.join(dir, 'records.ndjson.gz'), bare = snapshot('NOEND'); delete bare.meta.mostRecentQuarter; fs.mkdirSync(facts);
    fs.writeFileSync(path.join(facts, '0000000001.json.gz'), zlib.gzipSync(JSON.stringify(FACTS)));
    const lines = [{ ticker: 'LOSS', cik: '0000000001', admitted: true, snapshot: snapshot('LOSS') }, { ticker: 'NOFACTS', cik: '0000000002', admitted: true, snapshot: snapshot('NOFACTS') }, { ticker: 'NOEND', cik: '0000000003', admitted: true, snapshot: bare }, { ticker: 'OUT', cik: '0000000001', admitted: false, snapshot: snapshot('OUT') }];
    fs.writeFileSync(records, zlib.gzipSync(lines.map((l) => JSON.stringify(l)).join('\n') + '\n'));
    const { firms } = JSON.parse(JSON.stringify(await build({ records, facts, asOf: AS_OF }))), at = { end: END, asOf: AS_OF };
    assert.deepEqual(Object.keys(firms), ['LOSS', 'NOFACTS', 'NOEND'], 'admitted firms only');
    // Every field of the earnings per share survives beside the other parts: an equal name would overwrite one, and a proven loss would lose its proof.
    for (const [key, value] of Object.entries(epsTwelveMonths(FACTS, at))) assert.deepEqual(firms.LOSS[key], value, key);
    assert.equal(firms.LOSS.common, -50 * M); assert.deepEqual(firms.LOSS.claims, otherClaims(FACTS, at)); assert.deepEqual(firms.LOSS.commonHolders, commonHolders(FACTS, snapshot('LOSS'), AS_OF));
    assert.deepEqual([firms.LOSS.commonHolders.profit.value, firms.LOSS.commonHolders.equity.value, firms.LOSS.averageShares, firms.LOSS.price], [-50 * M, 900 * M, 100 * M, 20]);
    // Without facts the parts are null, so that setRatios can tell a firm without facts from a file of an older builder.
    for (const t of ['NOFACTS', 'NOEND']) assert.deepEqual([firms[t].commonHolders, firms[t].averageShares], [null, null], t);
    for (const t of Object.keys(firms)) { const s = snapshot(t); setRatios(s, firms[t], null); assert.equal(s.metrics.pe.value, null, t); assert.equal(s.commonHolders.profit.value, t === 'LOSS' ? -50 * M : null, t); }
    console.log('official-eps-report: all green');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch((e) => { console.error('FAIL ' + e.message); process.exitCode = 1; });
