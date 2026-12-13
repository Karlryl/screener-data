'use strict';
// W7 India shadow measurement: year-to-date reading, restatement signal (R3), financial templates (R1),
// leave-one-out by scope (R2) and the India fill staying off. Broken inputs stay in memory; nothing is written.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const N = require('../lib/nse-quarters');
const R = require('../scripts/nse-shadow-report');
const X = require('../lib/exchange-quarter-check');
const DIR = path.join(__dirname, 'fixtures/nse-quarters');
const ARCHIVE = 'https://nsearchives.nseindia.in/corporate/xbrl/';

// Original NSE archive files (sha256 equal to contentSha256 in external-data/exchange-quarters/in.json).
function parsed(file, symbol, periodEnd, url, filingId) {
  return N.parseQuarter(fs.readFileSync(path.join(DIR, file), 'utf8'), { symbol, periodEnd, url: ARCHIVE + url, filingId,
    consolidated: 'Consolidated', revision: 'Original', broadcastDate: null, creationDate: null, revisedDate: null,
    filed: periodEnd, filedDateSource: 'broadcast_Date', availableAfter: periodEnd });
}
const boschSep = () => parsed('BOSCHLTD-consolidated-original-211115-30Sep2026.xml', 'BOSCHLTD', '2026-09-30',
  'INTEGRATED_FILING_INDAS_1754607_06112026025523_WEB.xml', '211115');
const abbSep = () => parsed('ABB-consolidated-original-213645-30Sep2026.xml', 'ABB', '2026-09-30',
  'INTEGRATED_FILING_INDAS_1757594_13112026060337_WEB.xml', '213645');
const abbJun = () => parsed('ABB-consolidated-original-181263-30Jun2026.xml', 'ABB', '2026-06-30',
  'INTEGRATED_FILING_INDAS_1706219_31072026062228_WEB.xml', '181263');
const aptusSep = () => parsed('APTUS-consolidated-original-209706-30Sep2026.xml', 'APTUS', '2026-09-30',
  'INTEGRATED_FILING_NBFC_INDAS_1752989_04112026070448_WEB.xml', '209706');
// Stored as filed then (store in.json): Bosch Jun-2026 filing 184684, ABB Mar-2026 filing 156345.
const BOSCH_JUN_AS_FILED = 58419000000, ABB_MAR_AS_FILED = 31840600000;

test('parser 4 reads the year-to-date revenue of the same filing beside the quarter', () => {
  assert.equal(N.PARSER, 4);
  const b = boschSep();
  assert.equal(b.revenue, 76551000000); assert.equal(b.ytdRevenue, 148218000000);
  assert.equal(b.ytdStart, '2026-04-01'); assert.equal(b.ytdIssue, null); assert.equal(b.parser, 4);
  // ABB reports a calendar year: June is half a year from January, September nine months.
  assert.equal(abbJun().ytdStart, '2026-01-01'); assert.equal(abbJun().ytdRevenue, 67429300000);
  assert.equal(abbSep().ytdRevenue, 104810600000);
});

test('a contradicting year-to-date context leaves ytd empty and keeps the quarter', () => {
  const xml = fs.readFileSync(path.join(DIR, 'BOSCHLTD-consolidated-original-211115-30Sep2026.xml'), 'utf8');
  const filing = { symbol: 'BOSCHLTD', periodEnd: '2026-09-30', url: ARCHIVE + 'x.xml', filingId: '1', consolidated: 'Consolidated' };
  // Break: the YTD context claims another start than its reported date fact.
  const broken = xml.replace('<xbrli:startDate>2026-04-01</xbrli:startDate>', '<xbrli:startDate>2026-05-01</xbrli:startDate>');
  assert.notEqual(broken, xml);
  const o = N.parseQuarter(broken, filing);
  assert.equal(o.revenue, 76551000000); assert.equal(o.ytdRevenue, null);
  assert.equal(o.ytdIssue, 'Kontext und gemeldete Periode widersprechen sich');
});

test('Bosch Sep-2026 is flagged (+22.7 %); with a consistent June value it is not', () => {
  const company = { quarterly: { '2026-06-30': [{ revenue: BOSCH_JUN_AS_FILED }], '2026-09-30': [boschSep()] } };
  const s = N.restatementSignal(company);
  assert.equal(s.flag, true); assert.equal(s.period, '2026-09-30'); assert.equal(s.gap.toFixed(4), '0.2268');
  // Break on test data: June as H1 minus Q2 would have to be filed.
  company.quarterly['2026-06-30'] = [{ revenue: 148218000000 - 76551000000 }];
  assert.deepEqual(N.restatementSignal(company), { flag: false, gap: 0, period: '2026-09-30' });
});

test('a clean firm (ABB, nine months) is not flagged; a 0.5 % change of one quarter or a missing quarter is handled', () => {
  const company = () => ({ quarterly: { '2026-03-31': [{ revenue: ABB_MAR_AS_FILED }], '2026-06-30': [abbJun()], '2026-09-30': [abbSep()] } });
  assert.deepEqual(N.restatementSignal(company()), { flag: false, gap: 0, period: '2026-09-30' });
  const restated = company(); restated.quarterly['2026-03-31'] = [{ revenue: ABB_MAR_AS_FILED * 1.005 }];
  assert.equal(N.restatementSignal(restated).flag, true);
  const edge = company(); edge.quarterly['2026-03-31'] = [{ revenue: (104810600000 - 37381300000) / 1.001 - 35588700000 }];
  assert.equal(N.restatementSignal(edge).flag, false, 'exactly at 0.1 % is rounding, not a restatement');
  const missing = company(); delete missing.quarterly['2026-03-31'];
  assert.deepEqual(N.restatementSignal(missing), { flag: false, gap: null, period: '2026-09-30' });
  assert.deepEqual(N.restatementSignal({ quarterly: {} }), { flag: false, gap: null, period: null });
});

test('an APTUS-type NBFC filing is a financial template; an IndAS file name is not', () => {
  const a = aptusSep();
  assert.equal(a.revenue, 6235803000);
  assert.equal(N.financialTemplate({ quarterly: { '2026-09-30': [a] } }), true);
  assert.equal(N.financialTemplate({ quarterly: { '2026-09-30': [{ ...a, url: a.url.replace('NBFC_', '') }] } }), false);
  assert.equal(N.financialTemplate({ quarterly: { '2026-09-30': [boschSep()] } }), false);
});

// Synthetic store: exact leave-one-out counts per scope, R1 and R3 wired through buildReport.
const ENDS = ['2025-06-30', '2025-09-30', '2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30'];
function world() {
  // ticker -> {end: [nse, yahoo]}; null = no value on that side.
  const firms = {
    'A.NS': Object.fromEntries(ENDS.map(e => [e, [100, 100]])),
    'B.NS': { '2025-09-30': [100, 105], '2025-12-31': [100, 100], '2026-03-31': [100, 100], '2026-06-30': [100, 100] },
    'C.NS': { '2026-06-30': [100, 100], '2026-09-30': [100, 100] },
    'D.NS': { '2026-03-31': [100, 100], '2026-06-30': [100, 100], '2026-09-30': [100, 100] },
    'E.NS': Object.fromEntries(ENDS.slice(1).map(e => [e, [100, 100]])),
    'F.NS': { '2025-09-30': [100, null], '2026-03-31': [100, 100], '2026-06-30': [100, 100], '2026-09-30': [100, 100] },
    'G.NS': { '2025-09-30': [100, null], '2026-03-31': [100, 100], '2026-06-30': [100, 100], '2026-09-30': [100, 100] },
  };
  const store = { aliases: {}, sources: {}, companies: {} };
  for (const [t, q] of Object.entries(firms)) {
    store.aliases[t] = t;
    const family = t === 'D.NS' ? 'NBFC_INDAS' : 'INDAS';
    store.companies[t] = { quarterly: Object.fromEntries(Object.entries(q).filter(([, [n]]) => n != null).map(([e, [n]]) => [e, [{
      currency: 'INR', duration: '3M', consolidated: true, element: 'RevenueFromOperations', multiplier: 1, revenue: n,
      revenueNetOfExcise: null, availableAfter: '2026-11-20', filingId: '1',
      url: `${ARCHIVE}INTEGRATED_FILING_${family}_1_${e}_WEB.xml` }]])) };
  }
  // E and G restated their June quarter (YTD in September exceeds the stored June by 10 %).
  for (const t of ['E.NS', 'G.NS']) Object.assign(store.companies[t].quarterly['2026-09-30'][0], { ytdStart: '2026-04-01', ytdRevenue: 210 });
  // A and F are checked and clean (YTD = June + September); B is clean on a calendar half year.
  // C (too few quarters) and D (financial template) stay unchecked.
  for (const t of ['A.NS', 'F.NS']) Object.assign(store.companies[t].quarterly['2026-09-30'][0], { ytdStart: '2026-04-01', ytdRevenue: 200 });
  Object.assign(store.companies['B.NS'].quarterly['2026-06-30'][0], { ytdStart: '2026-01-01', ytdRevenue: 200 });
  const snapshots = Object.fromEntries(Object.entries(firms).map(([t, q]) => {
    const ends = Object.keys(q).filter(e => q[e][1] != null);
    return [t, { meta: { ticker: t, reportingCurrencyOriginal: 'INR', reportingCurrency: 'USD', fxRateApplied: 1,
      statementPeriods: { revenueQ: ends.map(end => ({ end, duration: '3M', currency: 'INR' })) } },
    timeseries: { revenueQ: ends.map(e => q[e][1]), revenueQEnds: ends } }];
  }));
  return { store, snapshots, stocks: Object.keys(firms).map(ticker => ({ ticker, name: ticker })) };
}
const report = w => R.buildReport({ store: w.store, stocks: w.stocks, snapshotFor: t => w.snapshots[t] || null,
  cohort: { dataDate: '2026-12-05', tickers: ['F.NS', 'G.NS'] }, asOf: '2026-12-05' });
const counts = s => [s.checked, s.agree];

test('leave-one-out counts exactly per scope; financial templates leave the rate; the old rate stays labelled', () => {
  const r = report(world());
  // A 6/6 (newest 4, year-ago 1); B hides only its disagreeing year-ago quarter (1/0); C has one control;
  // D is a financial template; E 5/5 but flagged, so not in year-ago; F and G 3/3 newest.
  assert.deepEqual(counts(r.leaveOneOut.all), [18, 17]);
  assert.deepEqual(counts(r.leaveOneOut.newest), [14, 14]);
  assert.deepEqual(counts(r.leaveOneOut.yearAgo), [2, 1]);
  assert.deepEqual(r.leaveOneOut.yearAgo.misses, ['B.NS 2025-09-30']);
  assert.equal(r.leaveOneOut.newest.thresholdPassed, true); assert.equal(r.leaveOneOut.yearAgo.thresholdPassed, false);
  assert.equal(r.companySummary['financial-template'], 3);
  assert.deepEqual([r.companySummary.agree, r.companySummary.disagree], [22, 1]);
  assert.deepEqual([r.legacyCompanySummary.agree, r.legacyCompanySummary.disagree], [25, 1]);
  assert.deepEqual(r.restatement.flagged, ['E.NS', 'G.NS']);
  assert.deepEqual([r.restatement.checked, r.restatement.unchecked, r.restatement.ytdIssue], [5, 2, 0]);
  // Break on test data: one disagreeing A quarter removes A's other five hidden quarters from the pool.
  const w = world(); w.snapshots['A.NS'].timeseries.revenueQ[3] = 90;
  const broken = report(w);
  assert.deepEqual(counts(broken.leaveOneOut.all), [13, 11]);
  assert.deepEqual(counts(broken.leaveOneOut.newest), [11, 10]);
});

test('pairStatus: a restatement flag never fills the year-ago quarter; each fill waits for its own scope gate', () => {
  const r = report(world());
  const f = r.pairs.find(p => p.ticker === 'F.NS'), g = r.pairs.find(p => p.ticker === 'G.NS');
  assert.equal(f.holePeriod, '2025-09-30'); assert.equal(f.wouldFillBeforeGlobalGate, true);
  assert.equal(g.restatementFlag, true); assert.equal(g.wouldFillBeforeGlobalGate, false);
  assert.equal(r.wouldFillBeforeGlobalGate, 1);
  assert.equal(r.wouldFill, 0, 'year-ago scope is below 95 %');
  assert.equal(f.restatementState, 'clean'); assert.equal(g.restatementState, 'restated');
  // Break on test data: with a clean restatement check, G fills like F.
  const w = world(); w.store.companies['G.NS'].quarterly['2026-09-30'][0].ytdRevenue = 200;
  assert.equal(report(w).wouldFillBeforeGlobalGate, 2);
  // Fewer than two agreeing controls never fill (R2).
  const thin = world(); delete thin.store.companies['F.NS'].quarterly['2026-03-31'];
  thin.snapshots['F.NS'].timeseries.revenueQ.splice(0, 1); thin.snapshots['F.NS'].timeseries.revenueQEnds.splice(0, 1);
  thin.snapshots['F.NS'].meta.statementPeriods.revenueQ.splice(0, 1);
  assert.equal(report(thin).pairs.find(p => p.ticker === 'F.NS').wouldFillBeforeGlobalGate, true, 'two controls suffice');
  delete thin.store.companies['F.NS'].quarterly['2026-06-30'];
  thin.snapshots['F.NS'].timeseries.revenueQ.splice(0, 1); thin.snapshots['F.NS'].timeseries.revenueQEnds.splice(0, 1);
  thin.snapshots['F.NS'].meta.statementPeriods.revenueQ.splice(0, 1);
  assert.equal(report(thin).pairs.find(p => p.ticker === 'F.NS').wouldFillBeforeGlobalGate, false, 'one control is too few');
});

test('R3 three states: an unchecked firm (no year-to-date value) is neither filled nor in the year-ago scope', () => {
  // restatementSignal cannot run without YTD and returns {flag: false, gap: null}; that is not clean.
  const w = world(); delete w.store.companies['G.NS'].quarterly['2026-09-30'][0].ytdRevenue;
  w.store.companies['G.NS'].quarterly['2026-09-30'][0].ytdIssue = 'no YTD context';
  const r = report(w), g = r.pairs.find(p => p.ticker === 'G.NS');
  assert.equal(g.restatementState, 'unchecked'); assert.equal(g.wouldFillBeforeGlobalGate, false);
  assert.equal(r.wouldFillBeforeGlobalGate, 1); assert.equal(r.restatementUnchecked, 1);
  assert.deepEqual([r.restatement.unchecked, r.restatement.ytdIssue], [3, 1]);
  assert.match(R.render(r), /3 ungeprueft \(fuellen nie\), 1 mit unlesbarem Jahreswert/);
  // An unchecked A leaves the year-ago scope; only B's clean year-ago quarter remains.
  const a = world(); delete a.store.companies['A.NS'].quarterly['2026-09-30'][0].ytdRevenue;
  assert.deepEqual(counts(report(a).leaveOneOut.yearAgo), [1, 0]);
  assert.deepEqual([R.restatementState({ flag: false, gap: null }), R.restatementState({ flag: false, gap: 0 }),
    R.restatementState({ flag: true, gap: 0.1 })], ['unchecked', 'clean', 'restated']);
});

test('the India fill stays off: the exchange-quarter step returns no result for NSE or BSE rows in any mode', () => {
  assert.ok(!Object.keys(X.policy).some(k => /india|^nse|^in$/i.test(k)), 'no India switch in exchange-quarter-policy.json');
  assert.equal(report(world()).step3Enabled, false);
  const snap = ticker => ({ meta: { ticker }, timeseries: { revenueQ: [1], revenueQEnds: ['2026-09-30'] } });
  for (const ticker of ['BOSCHLTD.NS', 'BOSCHLTD.BO']) {
    assert.equal(X.evaluate(snap(ticker), { stores: {} }), null);
    for (const mode of ['fill-only', 'active']) {
      const out = X.applyExchangeCheck(snap(ticker), { mode, context: { stores: {} } });
      assert.equal(out.result, null); assert.deepEqual(out.snapshot, snap(ticker));
    }
  }
  // Break on test data: a Shanghai ticker does enter the step, so the null above is not vacuous.
  assert.notEqual(X.evaluate(snap('600000.SS'), { stores: {} }), null);
});
