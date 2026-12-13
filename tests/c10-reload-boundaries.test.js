'use strict';
// Actual pullAll/mapper with virtual files and clock. No writing test is a mutation target.
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
if (process.env.C10_HISTORY_COPY) require.cache[require.resolve('../lib/reload-history.js')] = { exports: require(process.env.C10_HISTORY_COPY) };
const history = require('../lib/reload-history.js');
let coverage = require('../scripts/coverage-gate.js');
if (process.env.C10_COVERAGE_COPY) {
  const Module = require('module'), filename = path.join(root, 'scripts/coverage-gate.js');
  const copied = new Module(filename, module); copied.filename = filename; copied.paths = module.paths;
  copied._compile(fs.readFileSync(process.env.C10_COVERAGE_COPY, 'utf8'), filename); coverage = copied.exports;
}
const { fixture: makeFixture, snapshot, NOW } = require('./stale-quarter-reload.test.js');
const { baseline, rows } = require('./reload-keep-history.test.js');
const override = process.env.C10_PULL_COPY ? fs.readFileSync(process.env.C10_PULL_COPY, 'utf8') : null;
let makeFixtureOverride = null;
const fixture = opts => makeFixture({ ...opts, ...(makeFixtureOverride ? { pullSource: makeFixtureOverride } : override ? { pullSource: override } : {}) });
const cp = path.join(root, 'fundamentals-cache/OLD.json');
const vals = a => a.map(x => x?.value ?? x);
const clone = x => JSON.parse(JSON.stringify(x));
const cases = {};

cases['ordinary-failures'] = async () => {
  for (const mode of ['manual', 'old', 'schema', 'currency']) for (const failure of ['annualFails', 'quarterFails']) {
    const s = await baseline();
    if (mode === 'old') s.meta.asOf = '2026-09-01T03:00:00Z';
    if (mode === 'schema') s.annual.annualBalance = [{}];
    if (mode === 'currency') { s.meta.reportingCurrency = 'EUR'; delete s.meta.reportingCurrencyOriginal; delete s.meta.fxConverted; }
    const f = fixture({ snapshots: [s], annualResponses: rows(), [failure]: failure === 'annualFails' ? 'balance-sheet' : true,
      manual: mode === 'manual' ? ['OLD'] : [] });
    f.files.delete(cp);
    const m = await f.run();
    // P137: ordinary full pull now protects against a lost reporting period
    // P137 round 2: a manual full pull (voll_pull_ticker) bypasses the period guard and writes as before.
    if (mode === 'manual') assert.equal(m.n_full_period_regression_blocked, 0, mode + '/' + failure);
    if (mode === 'old' && failure === 'quarterFails') {
      assert.equal(m.results[0].status, 'price-only', mode + '/' + failure);
      assert.deepEqual(f.stored('OLD').annual, s.annual); assert.deepEqual(f.stored('OLD').timeseries, s.timeseries);
      assert.equal(m.n_full_period_regression_blocked, 1);
      // The selected provider attempt keeps its existing diagnostics; this is not a reload fallback.
      for (const key of ['selected', 'pulled', 'fetch_failed']) assert.equal(m['n_stale_quarter_' + key], 1);
      for (const key of ['newer', 'still_old_yahoo']) assert.equal(m['n_stale_quarter_' + key], 0);
    } else assert.equal(m.results[0].status, 'ok', mode + '/' + failure);
    assert.equal(f.stored('OLD').meta.asOf, new Date(NOW).toISOString());
    assert.equal(m.n_stale_quarter_reload_failed, 0);
    assert(!f.logs.some(l => l.includes('stale-quarter-reload: reload-failed')));
  }
};
cases['window-slide'] = async () => {
  const s = await baseline();
  s.timeseries.revenueQ.push({ value: 1 }); s.timeseries.revenueQEnds.push('2025-03-31');
  const quarterlyRows = [
    { date: '2025-12-31', totalRevenue: 90, grossProfit: 30, operatingIncome: 15, netIncome: 8 },
    { date: '2026-03-31', totalRevenue: 100, grossProfit: 40, operatingIncome: 20, netIncome: 10 },
    { date: '2026-06-30', totalRevenue: 110, grossProfit: 45, operatingIncome: 25, netIncome: 12 },
  ];
  const f = fixture({ snapshots: [s], annualResponses: rows(), quarterlyRows });
  const before = f.files.get(cp).toString(), m = await f.run();
  // Class R (23.11.2026): this slide drops 2025-03-31, the year-ago quarter of the shown growth (Q1 2026), so the shown
  // growth would move back; the reload is retained ('shown growth period regressed'). Keeping such a quarter is branch A.
  assert.equal(m.results[0].status, 'reload-retained'); assert.equal(m.n_stale_quarter_reload_failed, 1);
  assert.equal(m.results[0].fundamentalsRetainedReason, 'shown growth period regressed');
  assert.deepEqual(vals(f.stored('OLD').timeseries.revenueQ), vals(s.timeseries.revenueQ));
  assert.equal(f.files.get(cp).toString(), before, 'a retained reload leaves the cache');
};
// Lane I finding 13.12.2026 (HAWK, EROC, ACCV): the same window slide on the ORDINARY 30-day full pull. The newest quarter
// does not regress, so the coarse P137 check passed and the shown growth fell back; the full pull now keeps the stored
// fundamentals (price only) and reports the shown periods.
cases['full-pull-window-slide'] = async () => {
  const s = await baseline();
  s.meta.asOf = '2026-09-01T03:00:00Z'; // older than the full-pull clock: an ordinary full pull, not a reload
  s.timeseries.revenueQ.push({ value: 1 }); s.timeseries.revenueQEnds.push('2025-03-31');
  const leg = x => require('../lib/rev-growth-basis.js').revGrowthLeg(require('../lib/yahoo-q4-known-cases.js').prepareSnapshot(x, { atPull: true }));
  const shownBefore = leg(s).periodEnd;
  const quarterlyRows = [
    { date: '2025-12-31', totalRevenue: 90, grossProfit: 30, operatingIncome: 15, netIncome: 8 },
    { date: '2026-03-31', totalRevenue: 100, grossProfit: 40, operatingIncome: 20, netIncome: 10 },
    { date: '2026-06-30', totalRevenue: 110, grossProfit: 45, operatingIncome: 25, netIncome: 12 },
  ];
  const f = fixture({ snapshots: [s], annualResponses: rows(), quarterlyRows });
  const m = await f.run();
  assert.equal(m.results[0].status, 'price-only', 'the full pull keeps the stored fundamentals');
  assert.equal(m.n_full_period_regression_blocked, 1);
  const event = m._fullPeriodRegressions[0];
  assert.equal(event.reason, 'period-regression-retained', 'the manifest reason the shard merge validates');
  assert.equal(event.previousShownEnd, shownBefore);
  assert.ok(!event.nextShownEnd || event.nextShownEnd < shownBefore, 'the shown period would have moved back');
  assert.deepEqual(vals(f.stored('OLD').timeseries.revenueQ), vals(s.timeseries.revenueQ));
  assert.equal(leg(f.stored('OLD')).periodEnd, shownBefore, 'the board keeps its shown growth period');
};
// Codex review of f6de63caed (P2): a fiscal-year change keeps every compared value; the growth may vanish legitimately
// (a six-month statement to 2026-06-30 beside fiscal 2025), so the full statement lands.
cases['full-pull-fiscal-year-change'] = async () => {
  const s = await baseline();
  s.meta.asOf = '2026-09-01T03:00:00Z';
  for (const f of ['revenueQ', 'grossProfitQ', 'opIncQ', 'netIncomeQ']) { s.timeseries[f] = []; if (f !== 'netIncomeQ') s.timeseries[f + 'Ends'] = []; }
  const a = rows();
  for (const k of Object.keys(a)) { a[k].shift(); a[k].push({ ...a[k].at(-1), date: '2026-06-30', totalRevenue: 60 }); }
  const f = fixture({ snapshots: [s], annualResponses: a, quarterlyRows: [] });
  f.files.delete(cp);
  const m = await f.run();
  assert.equal(m.results[0].status, 'ok'); assert.equal(m.n_full_period_regression_blocked, 0);
  assert.equal(f.stored('OLD').annual.annualRevEnds[0], '2026-06-30');
};
// Codex review of f6de63caed (P2): FTW was stored before its financial hand-table rows; the stored record is compared
// after the current hand tables, so the correction is not read as a regression.
cases['full-pull-hand-table-added-since'] = async () => {
  const s = await baseline(); s.meta.ticker = 'FTW'; s.meta.asOf = '2026-09-01T03:00:00Z';
  const dates = ['2026-03-31', '2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31'];
  s.timeseries.revenueQ = [15346000, 40000000, 42936000, 42623000, 51942000].map(value => ({ value })); s.timeseries.revenueQEnds = dates;
  for (const key of ['grossProfitQ', 'opIncQ', 'netIncomeQ']) { s.timeseries[key] = dates.map(() => ({ value: 2000000 })); if (key !== 'netIncomeQ') s.timeseries[key + 'Ends'] = dates; }
  for (const key of ['revenueQ', 'grossProfitQ', 'opIncQ', 'netIncomeQ']) s.meta.statementPeriods[key] = dates.map(end => ({ ...s.meta.statementPeriods[key][0], end }));
  const quarterlyRows = dates.map((date, i) => ({ date, totalRevenue: s.timeseries.revenueQ[i].value, grossProfit: 2000000, operatingIncome: 2000000, netIncome: 3000000 })).reverse();
  const f = fixture({ snapshots: [s], annualResponses: rows(), quarterlyRows, env: { STALE_QUARTER_RELOAD: '0' } });
  f.files.delete(path.join(root, 'fundamentals-cache/FTW.json'));
  const m = await f.run();
  assert.equal(m.results[0].status, 'ok'); assert.equal(m.n_full_period_regression_blocked, 0);
};
// Codex review of c914bc0c6c (P2): Yahoo corrects the newest statement from 3M to 6M with unchanged revenue. Every
// compared value is still there and no newer period is empty, so the correction lands (the 3M pair is no longer valid).
cases['full-pull-duration-correction'] = async () => {
  const s = await baseline(), dates = ['2026-03-31', '2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31'];
  s.meta.asOf = '2026-09-01T03:00:00Z';
  for (const field of ['revenueQ', 'grossProfitQ', 'opIncQ', 'netIncomeQ']) {
    s.timeseries[field] = dates.map((_, i) => ({ value: i === 0 ? 150 : 90 }));
    if (field !== 'netIncomeQ') s.timeseries[field + 'Ends'] = dates.slice();
    s.meta.statementPeriods[field] = dates.map(end => ({ ...s.meta.statementPeriods[field][0], end, duration: '3M' }));
  }
  const leg = x => require('../lib/rev-growth-basis.js').revGrowthLeg(require('../lib/yahoo-q4-known-cases.js').prepareSnapshot(x, { atPull: true }));
  assert.equal(leg(s).basis, 'quarter', 'fixture: the stored record shows quarter growth');
  const quarterlyRows = dates.map((date, i) => ({ date, periodType: i === 0 ? '6M' : '3M', totalRevenue: i === 0 ? 150 : 90,
    grossProfit: 40, operatingIncome: 20, netIncome: 10 })).reverse();
  const f = fixture({ snapshots: [s], annualResponses: rows(), quarterlyRows, env: { STALE_QUARTER_RELOAD: '0' } });
  f.files.delete(cp);
  const m = await f.run();
  assert.equal(m.results[0].status, 'ok', 'the duration correction lands'); assert.equal(m.n_full_period_regression_blocked, 0);
  assert.equal(f.stored('OLD').meta.statementPeriods.revenueQ[0].duration, '6M');
};
// Codex review of 8cf792ebdc (P2, two cases): a year-ago revenue corrected to a negative amount is a present value, and
// an empty newer quarter that the stored record already had is no new data loss; both corrections land.
const correctionCase = async ({ empty, negative }) => {
  const s = await baseline(), dates = ['2026-03-31', '2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31'];
  const all = empty ? ['2026-06-30', ...dates] : dates;
  const rev = end => end === '2026-06-30' ? null : end === '2026-03-31' ? 150 : 90;
  s.meta.asOf = '2026-09-01T03:00:00Z';
  for (const field of ['revenueQ', 'grossProfitQ', 'opIncQ', 'netIncomeQ']) {
    s.timeseries[field] = all.map(end => field === 'revenueQ' ? (rev(end) === null ? null : { value: rev(end) }) : { value: 10 });
    if (field !== 'netIncomeQ') s.timeseries[field + 'Ends'] = all.slice();
    s.meta.statementPeriods[field] = all.map(end => ({ ...s.meta.statementPeriods[field][0], end, duration: '3M' }));
  }
  const leg = x => require('../lib/rev-growth-basis.js').revGrowthLeg(require('../lib/yahoo-q4-known-cases.js').prepareSnapshot(x, { atPull: true }));
  assert.equal(leg(s).periodEnd, '2026-03-31', 'fixture: the stored record shows the first-quarter comparison');
  const quarterlyRows = all.map(date => ({ date, periodType: empty && date === '2026-03-31' ? '6M' : '3M',
    ...(rev(date) === null ? {} : { totalRevenue: negative && date === '2025-03-31' ? -10 : rev(date) }),
    grossProfit: 10, operatingIncome: 10, netIncome: 10 })).reverse();
  const f = fixture({ snapshots: [s], annualResponses: rows(), quarterlyRows, env: { STALE_QUARTER_RELOAD: '0' } });
  f.files.delete(cp);
  const m = await f.run();
  assert.equal(m.results[0].status, 'ok', 'the correction lands'); assert.equal(m.n_full_period_regression_blocked, 0);
  return f.stored('OLD');
};
cases['full-pull-negative-correction'] = async () => {
  const stored = await correctionCase({ negative: true });
  assert.equal(stored.timeseries.revenueQ[stored.timeseries.revenueQEnds.indexOf('2025-03-31')].value ?? stored.timeseries.revenueQ[stored.timeseries.revenueQEnds.indexOf('2025-03-31')], -10);
};
cases['full-pull-existing-gap-correction'] = async () => {
  const stored = await correctionCase({ empty: true });
  assert.equal(stored.meta.statementPeriods.revenueQ[stored.timeseries.revenueQEnds.indexOf('2026-03-31')].duration, '6M');
};
// Class R (23.11.2026, 006800.KS): the newest quarter arrives without revenue; the shown growth must not move back.
cases['shown-growth-regression'] = async () => {
  const s = await baseline(), dates = ['2026-03-31', '2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31'];
  for (const field of ['revenueQ', 'grossProfitQ', 'opIncQ', 'netIncomeQ']) {
    s.timeseries[field] = dates.map((_, i) => ({ value: 100 - i }));
    if (field !== 'netIncomeQ') s.timeseries[field + 'Ends'] = dates.slice();
    s.meta.statementPeriods[field] = dates.map(end => ({ ...s.meta.statementPeriods[field][0], end }));
  }
  const quarterlyRows = [{ date: '2026-06-30', grossProfit: 41, operatingIncome: 21, netIncome: 11 },
    ...dates.map((date, i) => ({ date, totalRevenue: 100 - i, grossProfit: 40, operatingIncome: 20, netIncome: 10 }))];
  const f = fixture({ snapshots: [s], annualResponses: rows(), quarterlyRows, quotePrice: 123, quoteMarketCap: 2e12 });
  const m = await f.run();
  const leg = x => require('../lib/rev-growth-basis.js').revGrowthLeg(require('../lib/yahoo-q4-known-cases.js').prepareSnapshot(x, { atPull: true }));
  const shown = leg(f.stored('OLD'));
  assert.ok(!(shown.periodEnd < leg(s).periodEnd), 'shown period not older: ' + shown.periodEnd + ' vs ' + leg(s).periodEnd);
  if (!makeFixtureOverride && !override) { assert.equal(m.results[0].status, 'reload-retained'); assert.equal(m.results[0].fundamentalsRetainedReason, 'shown growth period regressed'); }
};
cases['shown-growth-guard-break-once'] = async () => {
  // In memory only: without the guard line the same reload moves the shown growth back to fiscal 2025.
  const src = fs.readFileSync(path.join(root, 'pull-yahoo.js'), 'utf8'), lines = src.split(String.fromCharCode(10)).map(l => l.replace(/\r$/, ''));
  const line = '        if (priorShown && nextShown && nextShown < priorShown) {';
  assert.equal(lines.filter(l => l === line).length, 1, 'anchor');
  const mutated = lines.map(l => l === line ? '        if (false) {' : l).join(String.fromCharCode(10));
  await cases['shown-growth-regression']();
  await assert.rejects(() => runWith(mutated, cases['shown-growth-regression']), /shown period not older/);
};
// Codex review 04.12.2026 (P1): the shown-growth guard read the annual leg before its evidence (priorStored) was set, so a
// valid newer fiscal year from quoteSummary read as missing and the reload was rejected (Q1 2026 kept, 32.97 % instead of 33.76 %).
cases['annual-evidence-before-period-check'] = async () => {
  const ends = ['2022-06-30', '2023-06-30', '2024-06-30', '2025-06-30'], revenue = [67288383, 83268128, 136309155, 261655008];
  const annualResponses = {
    financials: ends.map((date, i) => ({ date, periodType: '12M', totalRevenue: revenue[i], operatingIncome: 1e6 + i, grossProfit: 10e6 + i, netIncome: 5e5 + i, costOfRevenue: 50e6 + i })),
    'cash-flow': ends.map((date, i) => ({ date, periodType: '12M', operatingCashFlow: 20e6 + i, freeCashFlow: 15e6 + i, stockBasedCompensation: 1e5 + i })),
    'balance-sheet': ends.map((date, i) => ({ date, periodType: 'instant', totalAssets: 1e9 + i, currentAssets: 2e8 + i, currentLiabilities: 1e8, totalDebt: 5e7 })),
  };
  const summary = rev => ({ price: { currency: 'USD', marketCap: 1e12, regularMarketPrice: 100 }, financialData: { financialCurrency: 'USD' }, quoteType: { quoteType: 'EQUITY' },
    incomeStatementHistory: { incomeStatementHistory: [['2026-06-30', rev], ['2025-06-30', 261655010], ['2024-06-30', 0], ['2022-06-30', 0]]
      .map(([endDate, totalRevenue]) => ({ endDate, totalRevenue, grossProfit: 0, netIncome: totalRevenue ? 9e6 : null })) } });
  const warm = fixture({ snapshots: [snapshot('OLD')], manual: ['OLD'], annualResponses, summaryResponse: summary(347927740), newer: false });
  warm.files.delete(cp);
  assert.equal((await warm.run()).results[0].status, 'ok');
  const prior = warm.stored('OLD');
  prior.meta.asOf = '2026-09-26T03:00:00Z';
  prior.meta.fundamentalsAsOf = prior.meta.fetchedAt = prior.meta.fundamentalsTimeseriesFetchedAt = '2026-09-20T02:17:00Z';
  for (const series of Object.values(prior.meta.statementPeriods)) for (const p of series) if (p) p.fetchedAt = prior.meta.fetchedAt;
  const f = fixture({ snapshots: [clone(prior)], annualResponses, summaryResponse: summary(350000000) });
  const m = await f.run(), out = f.stored('OLD');
  assert.equal(m.n_stale_quarter_selected, 1);
  assert.equal(m.results[0].status, 'ok', 'valid newer data accepted: ' + m.results[0].fundamentalsRetainedReason);
  assert.equal(out.timeseries.revenueQEnds[0], '2026-06-30');
  assert.equal(out.meta.annualRevNewerYear.priorStored, 261655008);
};
cases['annual-evidence-break-once'] = async () => {
  // In memory only: the evidence line moved back behind the checks (the reviewed order) rejects the same valid reload again.
  const src = fs.readFileSync(path.join(root, 'pull-yahoo.js'), 'utf8'), lines = src.split(String.fromCharCode(10)).map(l => l.replace(/\r$/, ''));
  const line = "        canonical.meta.annualRevNewerYear.priorStored = (r0 != null && typeof r0 === 'object' ? r0.value : r0) ?? null;";
  const after = '      // Retaining an old schema or FX envelope would defeat those forced repairs.';
  assert.equal(lines.filter(l => l === line).length, 1, 'anchor');
  assert.equal(lines.filter(l => l === after).length, 1, 'anchor after the checks');
  const mutated = lines.map(l => l === line ? '' : l === after ? "      if (canonical.meta.annualRevNewerYear) { const r0 = canonical.annual.annualRev?.[0];" + line.trim() + ' }\n' + l : l)
    .join(String.fromCharCode(10));
  await assert.rejects(() => runWith(mutated, cases['annual-evidence-before-period-check']), /valid newer data accepted/);
};
// Codex review 04.12.2026 (P1): the full pull path with a revenue line revised by 0.4 % and one old quarter empty. Before the
// fix the stored quarter filled the hole at the new rate and the board showed 100.8 % instead of 100.0 %; now the reload is retained.
cases['revised-series-no-refill'] = async () => {
  const annual = rows();
  for (const a of Object.values(annual)) for (const row of a) for (const k of Object.keys(row)) if (typeof row[k] === 'number') row[k] *= 1e7;
  const dates = ['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31', '2026-03-31'];
  const quarters = dates.map((date, i) => ({ date, totalRevenue: (100 + i * 10) * 1e6, grossProfit: 40e6, operatingIncome: 20e6, netIncome: 10e6 }));
  const summ = { price: { currency: 'USD', marketCap: 1e12, regularMarketPrice: 100 }, financialData: { financialCurrency: 'BRL' }, quoteType: { quoteType: 'EQUITY' } };
  const warm = fixture({ snapshots: [snapshot('OLD')], annualResponses: annual, summaryResponse: summ, quarterlyRows: quarters, manual: ['OLD'] });
  warm.files.delete(cp); warm.Y._FX_TO_USD.BRL = 0.18;
  assert.equal((await warm.run()).results[0].status, 'ok');
  const prior = warm.stored('OLD');
  prior.meta.asOf = '2026-09-26T03:00:00Z';
  prior.meta.fundamentalsAsOf = prior.meta.fetchedAt = prior.meta.fundamentalsTimeseriesFetchedAt = '2026-09-20T02:17:00Z';
  for (const series of Object.values(prior.meta.statementPeriods)) for (const p of series) if (p) p.fetchedAt = prior.meta.fetchedAt;
  const revised = quarters.map(row => ({ ...row, totalRevenue: row.totalRevenue * 1.004 }));
  delete revised[1].totalRevenue;
  revised.push({ date: '2026-06-30', totalRevenue: 220e6 * 1.004, grossProfit: 80e6, operatingIncome: 40e6, netIncome: 20e6 });
  const f = fixture({ snapshots: [clone(prior)], annualResponses: annual, summaryResponse: summ, quarterlyRows: revised }); f.Y._FX_TO_USD.BRL = 0.2;
  const m = await f.run(), out = f.stored('OLD');
  assert.equal(m.results[0].status, 'reload-retained');
  assert.equal(m.results[0].fundamentalsRetainedReason, 'shared-period fundamentals missing');
  assert.equal(out.timeseries.revenueQEnds[0], prior.timeseries.revenueQEnds[0], 'stored record kept');
  assert.ok(!(out.meta.reloadHistoryRetained || []).some(r => r.fxRescaled), 'no refill from the old basis');
};
async function runWith(pullSource, fn) {
  const real = makeFixtureOverride; makeFixtureOverride = pullSource;
  try { await fn(); } finally { makeFixtureOverride = real; }
}
cases['manual-shared-loss'] = async () => {
  const s = await baseline(), a = rows();
  a.financials[2].totalRevenue = 777; delete a.financials[2].operatingIncome;
  const f = fixture({ snapshots: [s], annualResponses: a, manual: ['OLD'] }); f.files.delete(cp);
  const m = await f.run(), out = f.stored('OLD');
  assert.equal(m.results[0].status, 'ok'); assert.equal(out.annual.annualRev[1].value, 777);
  assert.equal(out.annual.annualOpInc[1], null);
  assert(!f.logs.some(l => l.includes('stale-quarter-reload: reload-failed')));
};
cases['year-roll'] = async () => {
  const s = await baseline(), a = rows();
  for (const group of Object.values(a)) {
    group.shift(); group.push({ ...group.at(-1), date: '2026-12-31', totalRevenue: 104, operatingIncome: null });
  }
  // Use a reported fiscal year within the test clock, not a future-dated statement.
  for (const group of Object.values(a)) group.at(-1).date = '2026-06-30';
  const f = fixture({ snapshots: [s], annualResponses: a }), m = await f.run(), out = f.stored('OLD');
  assert.equal(m.results[0].status, 'ok'); assert.equal(out.annual.annualRev[0].value, 104);
  assert.equal(out.annual.annualRevEnds[0], '2026-06-30'); assert.equal(out.annual.annualOpInc[0], null);
  assert.equal(out.annual.annualOpInc.filter(x => x?.value != null).length, 3);
  assert.equal(out.meta.asOf, new Date(NOW).toISOString());
};
cases['shrink-with-new-values'] = async () => {
  const s = await baseline(), a = rows();
  a.financials.push({ ...a.financials.at(-1), date: '2026-06-30', totalRevenue: 200, operatingIncome: 30 });
  a['cash-flow'].shift();
  const f = fixture({ snapshots: [s], annualResponses: a });
  assert.equal((await f.run()).results[0].status, 'ok');
  assert.equal(f.stored('OLD').annual.annualRev.length, 5);
  assert.equal(f.stored('OLD').annual.annualFCF.length, 3);
  assert.equal(f.stored('OLD').annual.annualRev[0].value, 200);
};
for (const shape of ['newest-quarter-only', 'newest-year-only', 'middle-year-missing']) {
  cases[shape] = async () => {
    for (const manual of [false, true]) {
      const s = await baseline(), a = rows();
      const options = { snapshots: [s], annualResponses: a, manual: manual ? ['OLD'] : [], quotePrice: 123, quoteMarketCap: 2e12 };
      if (shape === 'newest-quarter-only') {
        const dates = ['2026-03-31', '2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31'];
        for (const field of ['revenueQ', 'grossProfitQ', 'opIncQ', 'netIncomeQ']) {
          s.timeseries[field] = dates.map((_, i) => ({ value: 100 - i }));
          if (field !== 'netIncomeQ') s.timeseries[field + 'Ends'] = dates.slice();
        }
        options.quarterlyRows = [{ date: '2026-06-30', totalRevenue: 120, grossProfit: 40, operatingIncome: 20, netIncome: 10 }];
      } else for (const key of Object.keys(a)) {
        if (shape === 'newest-year-only') a[key] = a[key].slice(-1);
        else a[key].splice(1, 1);
      }
      const f = fixture(options);
      if (manual) f.files.delete(cp); // Exercise the provider answer, not the ordinary warm-cache path.
      const cache = f.files.get(cp)?.toString(), m = await f.run(), out = f.stored('OLD');
      assert.equal(m.results[0].status, manual ? 'ok' : 'reload-retained');
      assert.equal(m.n_stale_quarter_reload_failed, manual ? 0 : 1);
      if (manual) {
        assert.equal(shape === 'newest-quarter-only' ? out.timeseries.revenueQ.length : out.annual.annualRev.length,
          shape === 'middle-year-missing' ? 3 : 1, 'Ordinary full pulls keep their existing behavior');
        assert(f.files.has(cp));
      } else {
        assert.deepEqual(out.annual, s.annual); assert.deepEqual(out.timeseries, s.timeseries);
        for (const key of ['fetchedAt', 'fundamentalsAsOf', 'fundamentalsTimeseriesFetchedAt']) assert.equal(out.meta[key], s.meta[key]);
        assert.equal(out.meta.reloadHistoryArchive, s.meta.reloadHistoryArchive);
        assert.equal(out.price.regularMarketPrice, 123); assert.equal(out.marketCap.value, 2e12);
        assert.equal(f.files.get(cp).toString(), cache);
      }
      assert.equal(out.meta.asOf, new Date(NOW).toISOString());
    }
  };
}
cases['shared-loss-price-refresh'] = async () => {
  const s = await baseline(), a = rows();
  a.financials[2].totalRevenue = 777; delete a.financials[2].operatingIncome;
  a.financials.push({ ...a.financials.at(-1), date: '2026-06-30', totalRevenue: 200, operatingIncome: 30 });
  const f = fixture({ snapshots: [s], annualResponses: a, quotePrice: 123, quoteMarketCap: 2e12 });
  const cache = f.files.get(cp).toString(), m = await f.run(), out = f.stored('OLD');
  assert.equal(m.results[0].status, 'reload-retained');
  assert.equal(m.n_stale_quarter_reload_failed, 1);
  assert.equal(m.results[0].fundamentalsRetainedReason, 'shared-period fundamentals missing');
  assert.deepEqual(out.annual, s.annual); assert.deepEqual(out.timeseries, s.timeseries);
  for (const k of ['fetchedAt', 'fundamentalsAsOf', 'fundamentalsTimeseriesFetchedAt']) assert.equal(out.meta[k], s.meta[k]);
  assert.equal(out.price?.regularMarketPrice, 123); assert.equal(out.marketCap.value, 2e12);
  assert.equal(out.meta.asOf, new Date(NOW).toISOString()); assert.equal(f.files.get(cp).toString(), cache);
  const full = JSON.parse(f.files.get(path.join(f.out, '_manifest-full.json')));
  assert.equal(full.results[0].quarterReload.cause, 'shared-period fundamentals missing');
  const slim = JSON.parse(f.files.get(path.join(f.out, '_manifest.json')));
  for (const manifest of [slim, require('../scripts/merge-shard-manifests.js').mergeManifests([slim], 1, 1)]) {
    assert.equal(manifest.n_retained, 1); assert.equal(manifest.n_priceonly, 0);
    assert.equal(manifest.n_full, 0); assert.equal(manifest.n_ok, 1);
    assert.equal(coverage.manifestNumbersSane(manifest, 1), true);
    const marker = coverage.buildMarker(coverage.classify(manifest, 1, 1), manifest);
    assert.equal(marker.n_retained, 1); assert.deepEqual(coverage.validateMarker(marker), []);
  }
};
cases['revenue-conflict'] = async () => {
  const f = fixture(), periods = ['2025-12-31', '2024-12-31', '2023-12-31', '2022-12-31'];
  const descriptor = end => ({ end, duration: '12M', currency: 'USD', unit: 'currency', basis: 'reported' });
  const qs = { annualRev: [2000, 1000, 800, 700], annualRevEnds: periods, annualOpInc: [], _periods: periods.map(descriptor) };
  for (const delta of [5, 5.01]) {
    const other = { ...qs, annualRev: [null, 1000 + delta, 800, 700], annualOpInc: [null, 10, 8, 7] };
    const winner = f.Y.mergeAnnualIncomeBundle(qs, other);
    if (delta === 5) assert.equal(winner.annualOpInc.filter(Number.isFinite).length, 3);
    else { assert.equal(winner, qs); assert.deepEqual(winner.annualRev, qs.annualRev); }
  }
};
cases['coverage-retained'] = async () => {
  const m = { n_total: 10000, n_ok: 9000, n_full: 400, n_priceonly: 8500, n_retained: 100, n_failed: 0, partial: false };
  assert.equal(coverage.manifestNumbersSane(m, 10000), true);
  const marker = coverage.buildMarker(coverage.classify(m, 10000, 9000), m);
  assert.equal(marker.n_retained, 100); assert.deepEqual(coverage.validateMarker(marker), []);
  for (const bad of [-1, 101, '100', Infinity]) {
    assert.equal(coverage.manifestNumbersSane({ ...m, n_retained: bad }, 10000), false);
    assert(coverage.validateMarker({ ...marker, n_retained: bad }).length > 0);
  }
  assert.equal(coverage.manifestNumbersSane({ ...m, n_priceonly: 8600, n_retained: undefined }), true);
  assert.equal(coverage.manifestNumbersSane({ n_total: 10000, n_ok: 9000, n_retained: 999999 }), false);
  assert(coverage.validateMarker({ ...marker, n_full: null, n_priceonly: null, n_retained: 999999 }).length > 0);
};
cases['annual-period-regression'] = async () => {
  const old = await baseline(), a = rows();
  for (const group of Object.values(a)) for (const r of group) r.date = String(Number(r.date.slice(0, 4)) - 1) + r.date.slice(4);
  const f = fixture({ snapshots: [old], annualResponses: a, quotePrice: 123 }), cache = f.files.get(cp).toString();
  assert.equal((await f.run()).results[0].status, 'reload-retained');
  assert.deepEqual(f.stored('OLD').annual.annualRevEnds, old.annual.annualRevEnds);
  assert.equal(f.stored('OLD').price?.regularMarketPrice, 123); assert.equal(f.files.get(cp).toString(), cache);
};
cases['trimmed-quarter-cache-ni'] = async () => {
  const old = await baseline();
  const quarterlyRows = [
    { date: '2025-12-31', totalRevenue: 90, grossProfit: 30, operatingIncome: 15, netIncome: 8 },
    { date: '2026-03-31', totalRevenue: 100, grossProfit: 40, operatingIncome: 20 },
    { date: '2026-06-30' },
  ];
  const f = fixture({ snapshots: [old], annualResponses: rows(), quarterlyRows }), before = f.files.get(cp).toString();
  assert.equal((await f.run()).results[0].status, 'ok');
  assert.deepEqual(vals(f.stored('OLD').timeseries.netIncomeQ), [10, 8]);
  assert.equal(f.files.get(cp).toString(), before, 'trimmed empty lead must not hide shared NI loss');
};
cases['empty-annual-scope'] = async () => {
  for (const manual of [false, true]) {
    const old = await baseline(), f = fixture({ snapshots: [old], annualEmpty: true, manual: manual ? ['OLD'] : [] }); f.files.delete(cp);
    const m = await f.run();
    // P137 round 2: a manual full pull (voll_pull_ticker) bypasses the period guard and writes as before.
    assert.equal(m.results[0].status, manual ? 'ok' : 'reload-retained');
    if (!manual) assert.deepEqual(f.stored('OLD').annual, old.annual);
    else { assert.deepEqual(f.stored('OLD').annual.annualRev, []); assert.equal(m.n_full_period_regression_blocked, 0); }
  }
};
cases['archive-bounded'] = async () => {
  const old = await baseline(), next = clone(old);
  old.annual.annualSGA.push(999); old.annual.annualSGAEnds.push('2010-12-31');
  old.meta.reloadHistoryArchive = [2008, 2009].map(y => ({ field: 'annualSGA', end: y + '-12-31', value: y }));
  history.preserveReloadHistory(next, old, { archiveLimit: 2 });
  assert.equal(next.meta.reloadHistoryArchive.length, 2);
  assert.equal(next.meta.reloadHistoryArchive.at(-1).value, 999);
  const zero = clone(old); history.preserveReloadHistory(zero, old, { archiveLimit: 0 }); assert.equal(zero.meta.reloadHistoryArchive, undefined);
};
cases['archive-no-noise'] = async () => {
  const old = await baseline(), next = clone(old);
  delete old.annual.annualSGAEnds; old.annual.annualSGA.push(999);
  old.annual.annualBalanceEnds = old.annual.annualBalanceEnds.map(end => '2010' + end.slice(4));
  history.preserveReloadHistory(next, old);
  assert.equal(next.meta.reloadHistoryArchive, undefined);
};
// Class R (23.11.2026): a new rate alone no longer blocks a refill (tests/reload-fx-refill.test.js); siblings that do not
// match in the original currency at the new rate still do (here the USD values stayed equal while the rate doubled).
cases['fx-rate-change-without-native-match'] = async () => {
  const old = await baseline(), next = clone(old);
  next.annual.annualSGA[1] = null; next.meta.fxRateApplied = 2;
  history.preserveReloadHistory(next, old);
  assert.equal(next.annual.annualSGA[1], null);
  // The series check sees annualSGA itself off in the original currency, so the new-rate path is not open.
  assert(next.meta.reloadHistoryGaps.some(g => g.field === 'annualSGA' && g.reason === 'statement-basis-unverified'));
};
cases['warn-only-unsafe'] = async () => {
  for (const unsafe of [false, true]) {
    const old = await baseline(), a = rows(); delete a.financials[1].sellingGeneralAndAdministration;
    if (unsafe) old.meta.statementPeriods.annualSGA[2].basis = 'other-statement';
    else old.annual.annualSGA[2] = null;
    const f = fixture({ snapshots: [old], annualResponses: a }); await f.run();
    assert.equal(f.logs.some(l => /\[WARN\].*Historische Werte/.test(l)), unsafe);
  }
};
cases['cache-shared-periods'] = async () => {
  const pack = (ends, values) => ({ ftsAnnual: { annualRev: values, annualRevEnds: ends } });
  const old = pack(['2025-12-31', '2024-12-31', '2023-12-31'], [3, 2, 1]);
  assert.equal(history.cacheIsThinner(pack(['2025-12-31', '2024-12-31'], [3, 2]), old), false);
  assert.equal(history.cacheIsThinner(pack(['2026-06-30', '2025-12-31', '2024-12-31'], [null, 3, 2]), old), false);
  assert.equal(history.cacheIsThinner(pack(['2026-06-30', '2025-12-31', '2024-12-31', '2023-12-31'], [4, null, 2, 1]), old), true);
  assert.equal(history.cacheIsThinner(pack([], []), { ftsAnnual: { annualRev: [1, 2, 3] } }), false);
  const oldSide = { ftsAnnualSGA: [3, 2, 1], ftsPeriods: { income: old.ftsAnnual.annualRevEnds.map(end => ({ end })) } };
  assert.equal(history.cacheIsThinner({ ftsAnnualSGA: [null, 2, 1], ftsPeriods: oldSide.ftsPeriods }, oldSide), true);
};

async function main() {
  let passed = 0;
  for (const [name, run] of Object.entries(cases)) {
    if (process.env.C10_CASE && process.env.C10_CASE !== name) continue;
    await run(); passed++; console.log('PASS ' + name);
  }
  assert(passed > 0); console.log(`c10-reload-boundaries.test.js: ${passed} passed, 0 failed`);
}
if (require.main === module) main().catch(e => { console.error(e.stack); process.exitCode = 1; });
module.exports = { cases, main };
