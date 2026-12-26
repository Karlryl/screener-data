'use strict';
// 26.12.2026: a new row of the reporting-currency table forces a full pull. While Yahoo sends no totalRevenue, that pull lost the whole
// stored revenue (six Hong Kong firms without growth and score): it was stored under the guessed HKD, the new answer runs under the
// filed yuan. The amounts are the vendor's own, so they stay and only the guessed label changes.
// Real pullAll through the virtual files and the fake Yahoo of stale-quarter-reload.test.js. No live reads, writes or network.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { fixture, NOW } = require('./stale-quarter-reload.test.js');
const { relabelGuessedCurrency, loadReportingCurrencyTable } = require('../lib/reporting-currency-hand-table.js');
const source = fs.readFileSync(path.join(__dirname, '..', 'pull-yahoo.js'), 'utf8');
const TICKER = '2065.HK', REVENUE = { 2025: 406721e3, 2024: 285803e3, 2023: 205960e3 };   // printed, thousand yuan, prospectus page 338
const v = x => (x && typeof x === 'object' ? x.value : x);
const fin = total => Object.entries(REVENUE).map(([y, n]) => ({ date: y + '-12-31', operatingRevenue: n, ...(total ? { totalRevenue: n } : {}),
  operatingIncome: n / 10, grossProfit: n / 4, netIncome: n / 20 }));
const summary = financialCurrency => ({ price: { currency: 'HKD', regularMarketPrice: 100, marketCap: 1e10 }, financialData: financialCurrency ? { financialCurrency } : {},
  quoteType: { quoteType: 'EQUITY' }, summaryProfile: { sector: 'Technology', industry: 'Semiconductors' } });
const answers = total => ({ financials: fin(total), 'cash-flow': [], 'balance-sheet': [] });

/** Normal day without a row (the pull guesses HKD), then the day the row is there and Yahoo sends no totalRevenue. */
async function pull({ pullSource = source, vendorCurrency = null } = {}) {
  const first = fixture({ summaryResponse: summary(null), annualResponses: answers(true), quarterEmpty: true, manual: ['OLD'] });
  await first.run();
  const before = first.stored('OLD');
  assert.equal(before.meta.ccyAmbiguous, true); assert.equal(before.meta.reportingCurrencyOriginal, 'HKD');
  assert.deepEqual(before.annual.annualRev.map(c => Math.round(v(c) / before.meta.fxRateApplied)), Object.values(REVENUE).reverse());
  before.meta.ticker = TICKER;
  const next = fixture({ snapshots: [before], summaryResponse: summary(vendorCurrency), annualResponses: answers(false), quarterEmpty: true, now: NOW + 86400000, pullSource });
  await next.run();
  return { out: next.stored(TICKER), logs: next.logs };
}

test('the forced pull keeps every stored year and converts it as yuan', async () => {
  for (const vendorCurrency of [null, 'CNY']) {
    const { out, logs } = await pull({ vendorCurrency });
    assert.equal(out.meta.reportingCurrencyOriginal, 'CNY');
    assert.deepEqual(out.annual.annualRev.map(c => Math.round(v(c) / out.meta.fxRateApplied)), Object.values(REVENUE).reverse());
    assert.deepEqual(out.meta.statementPeriods.annualRev.map(p => p.currency), ['CNY', 'CNY', 'CNY']);
    assert.ok(!logs.some(l => l.includes('revenue outage guard skipped')), 'no stored period moves');
  }
});

test('break-once: with the guessed label the forced pull empties the revenue', async () => {
  const call = 'relabelGuessedCurrency(_storedRevenue(_parsedSnapshot, series), _parsedSnapshot && _parsedSnapshot.meta,';
  assert.equal(source.split(call).length, 2, 'anchor must hit the one call');
  const { out, logs } = await pull({ pullSource: source.replace(call, '((stored) => stored)(_storedRevenue(_parsedSnapshot, series), null,') });
  assert.deepEqual(out.annual.annualRev.map(v), [null, null, null]);
  assert.ok(logs.some(l => l.includes('revenue outage guard skipped')));
});

test('only a guessed label changes: named currency, missing row, other answer and other stored label stay', () => {
  const rows = loadReportingCurrencyTable(), stored = new Map([['2025-12-31', { carry: 1, period: { currency: 'HKD', end: '2025-12-31' } }]]);
  const meta = { ticker: TICKER, ccyAmbiguous: true, reportingCurrencyOriginal: 'HKD' };
  const label = (m, currency = 'CNY') => [...relabelGuessedCurrency(stored, m, currency, rows).values()].map(x => x.period.currency)[0];
  assert.equal(label(meta), 'CNY');
  assert.equal(stored.get('2025-12-31').period.currency, 'HKD', 'the input is not mutated');
  for (const m of [{ ...meta, ccyAmbiguous: false }, { ...meta, ticker: '0700.HK' }, { ...meta, reportingCurrencyOriginal: 'USD' }, null]) assert.equal(label(m), 'HKD');
  assert.equal(label(meta, 'HKD'), 'HKD', 'a vendor that names HKD contradicts the row: the hold decides');
});
