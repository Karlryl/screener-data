'use strict';
// 18.11.2026: ONE FCF margin for every board (lib/fcf-ttm.js, scripts/fcf-ttm-overlay.js).
// (A) SEC TTM from companyfacts: fiscal year, YTD arithmetic, amendments win, capex lines, missing parts
//     give a reason and never a number. Oracles: ALAB and MU SEC figures of 18.11.2026 (plan 3, check D).
// (B) Yahoo trailing row: newest complete row, capex sign.
// (C) Choice: SEC first but cross-checked against a Yahoo row of the same period (month-end dates count
//     as the same period); a mismatch falls back to Yahoo with the reason (EOG capex, FIX/bank revenue);
//     a newer Yahoo period wins; stale rows are not used; beyond 200 % the other source is tried.
// (D) applyChoice keeps the replaced value once (outside metrics), drops it after its end date, and
//     empties instead of inventing.
// (E) apply end to end; a missing or unreadable store and a collapsed SEC path stop the run.
// (F) The board guard reads the metric's own source and period.
// Hermetic: temp dirs only, no network.
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fcf-ttm-'));
process.env.FCF_TTM_SEC_STORE = path.join(tmp, 'sec.json');
process.env.FCF_TTM_VENDOR_STORE = path.join(tmp, 'vendor.json');

const T = require('../lib/fcf-ttm.js');
const O = require('../scripts/fcf-ttm-overlay.js');

let ok = 0;
function check(name, fn) { fn(); ok++; console.log('  ok   ' + name); }

const fact = (start, end, val, filed, form = '10-Q') => ({ start, end, val, filed, form });
const facts = (concepts) => ({ facts: { 'us-gaap': Object.fromEntries(Object.entries(concepts)
  .map(([k, arr]) => [k, { units: { USD: arr } }])) } });

// ALAB-shaped quarter (USD m): FY2025 + 9M 2026 - 9M 2025.
const alabConcepts = {
  NetCashProvidedByUsedInOperatingActivities: [
    fact('2025-01-01', '2025-12-31', 319.306, '2026-02-20', '10-K'),
    fact('2026-01-01', '2026-09-30', 341.477, '2026-11-04'),
    fact('2025-01-01', '2025-09-30', 224.041, '2026-11-04'),
  ],
  PaymentsToAcquirePropertyPlantAndEquipment: [
    fact('2025-01-01', '2025-12-31', 37.544, '2026-02-20', '10-K'),
    fact('2026-01-01', '2026-09-30', 73.363, '2026-11-04'),
    fact('2025-01-01', '2025-09-30', 18.855, '2026-11-04'),
  ],
  RevenueFromContractWithCustomerExcludingAssessedTax: [
    fact('2025-01-01', '2025-12-31', 852.525, '2026-02-20', '10-K'),
    fact('2026-01-01', '2026-09-30', 1285.660, '2026-11-04'),
    fact('2025-01-01', '2025-09-30', 581.942, '2026-11-04'),
    fact('2026-07-01', '2026-09-30', 584.899, '2026-11-04'),
  ],
};
const alab = facts(alabConcepts);
const fy = (val) => [fact('2025-01-01', '2025-12-31', val, '2026-02-20', '10-K')];

check('A1 YTD arithmetic reproduces the SEC TTM of Astera Labs (22.1 %)', () => {
  const r = T.secTtmFromFacts(alab);
  assert.equal(r.ok, true);
  assert.equal(r.end, '2026-09-30');
  assert.ok(Math.abs(r.ocf - 436.742) < 1e-6 && Math.abs(r.capex - 92.052) < 1e-6 && Math.abs(r.revenue - 1556.243) < 1e-6);
  assert.equal(Math.round(r.margin * 10) / 10, 22.1);
});

check('A2 a fiscal year ending last is the TTM itself (Micron 44.3 %)', () => {
  const mu = facts({
    NetCashProvidedByUsedInOperatingActivities: [fact('2025-08-29', '2026-09-03', 89675, '2026-10-09', '10-K')],
    PaymentsToAcquirePropertyPlantAndEquipment: [fact('2025-08-29', '2026-09-03', 30712, '2026-10-09', '10-K')],
    RevenueFromContractWithCustomerExcludingAssessedTax: [fact('2025-08-29', '2026-09-03', 133188, '2026-10-09', '10-K')],
  });
  const r = T.secTtmFromFacts(mu);
  assert.equal(r.end, '2026-09-03');
  assert.equal(Math.round(r.margin * 10) / 10, 44.3);
});

check('A3 an amendment filed later replaces the original figure of the same period', () => {
  const f = facts({
    NetCashProvidedByUsedInOperatingActivities: [fact('2025-01-01', '2025-12-31', 100, '2026-02-01', '10-K'),
      fact('2025-01-01', '2025-12-31', 80, '2026-04-01', '10-K/A')],
    PaymentsToAcquirePropertyPlantAndEquipment: fy(10),
    Revenues: fy(200),
  });
  assert.equal(T.secTtmFromFacts(f).ocf, 80);
});

check('A4 capex lines: software added, oil-and-gas without PP&E, a lone "other PP&E" line is no capex', () => {
  const base = { NetCashProvidedByUsedInOperatingActivities: fy(100), Revenues: fy(400) };
  const soft = T.secTtmFromFacts(facts({ ...base, PaymentsToAcquirePropertyPlantAndEquipment: fy(10), PaymentsToDevelopSoftware: fy(15) }));
  assert.equal(soft.capex, 25);
  const oil = T.secTtmFromFacts(facts({ ...base, PaymentsToAcquireOilAndGasPropertyAndEquipment: fy(60) }));
  assert.equal(oil.capex, 60);
  assert.equal(T.secTtmFromFacts(facts({ ...base, PaymentsToAcquireOtherPropertyPlantAndEquipment: fy(5) })).reason, 'sec-no-capex');
  assert.equal(T.secTtmFromFacts(facts({ ...base, PaymentsToAcquirePropertyPlantAndEquipment: fy(-3) })).reason, 'sec-negative-capex');
});

check('A5 missing parts, IFRS-only, 20-F and a discrete quarter give a reason, never a number', () => {
  const noCapex = JSON.parse(JSON.stringify(alab));
  delete noCapex.facts['us-gaap'].PaymentsToAcquirePropertyPlantAndEquipment;
  assert.deepEqual(T.secTtmFromFacts(noCapex), { ok: false, reason: 'sec-no-capex' });
  const noPrior = JSON.parse(JSON.stringify(alab));
  noPrior.facts['us-gaap'].NetCashProvidedByUsedInOperatingActivities.units.USD.pop();
  assert.deepEqual(T.secTtmFromFacts(noPrior), { ok: false, reason: 'sec-no-ttm-ocf' });
  assert.deepEqual(T.secTtmFromFacts({ facts: { 'ifrs-full': {} } }), { ok: false, reason: 'sec-no-us-gaap' });
  assert.deepEqual(T.secTtmFromFacts(facts({ NetCashProvidedByUsedInOperatingActivities: [fact('2025-01-01', '2025-12-31', 5, '2026-03-01', '20-F')] })),
    { ok: false, reason: 'sec-no-ocf' });
  const discrete = facts({ NetCashProvidedByUsedInOperatingActivities: [...fy(100),
    fact('2026-04-01', '2026-06-30', 30, '2026-08-01'), fact('2025-04-01', '2025-06-30', 20, '2026-08-01')] });
  assert.equal(T.secTtmFromFacts(discrete).reason, 'sec-no-ttm-ocf');
});

check('B1 Yahoo trailing: newest complete row, capex is negative at Yahoo', () => {
  const r = T.vendorTtmFromRows([
    { date: 1751241600, operatingCashFlow: 7189, capitalExpenditure: -790, totalRevenue: 30000 },
    { date: 1790726400, operatingCashFlow: 9883, capitalExpenditure: -701, totalRevenue: 39387 },
    { date: 1782777600 },
  ]);
  assert.deepEqual([r.ok, r.end, r.fcf], [true, '2026-09-30', 9182]);
  assert.equal(T.vendorTtmFromRows([{ date: 1, operatingCashFlow: 5 }]).reason, 'vendor-no-ttm');
});

// Store entries as the refresh writes them.
const secE = (o) => Object.assign({ ok: true, end: '2026-09-30', ocf: 436.7, capex: 92.1, revenue: 1556.2,
  revenues: { RevenueFromContractWithCustomerExcludingAssessedTax: 1556.2 }, margin: 22.15 }, o);
const venE = (o) => Object.assign({ ok: true, end: '2026-09-30', ocf: 436.7, capex: 92.1, revenue: 1556.2, margin: 22.15 }, o);

check('C1 agreeing SEC and Yahoo of the same period: SEC; month-end Yahoo dates are the same period', () => {
  assert.equal(T.chooseFcfMargin({ sec: secE(), vendor: venE() }).source, 'sec-ttm');
  const aapl = T.chooseFcfMargin({ sec: secE({ end: '2026-09-26' }), vendor: venE({ end: '2026-09-30' }) });
  assert.deepEqual([aapl.source, aapl.periodEnd], ['sec-ttm', '2026-09-26']);
});

check('C2 SEC extraction disagreeing with Yahoo of the same period falls back to Yahoo with the reason', () => {
  // EOG: SEC capex 0.53 bn vs Yahoo 6.68 bn
  const eog = T.chooseFcfMargin({ sec: secE({ ocf: 10, capex: 0.53, revenue: 22, revenues: { Revenues: 22 }, margin: 43 }),
    vendor: venE({ ocf: 10.2, capex: 6.68, revenue: 22.4, margin: 15.7 }) });
  assert.deepEqual([eog.source, eog.reason], ['yahoo-fts-ttm', 'sec-yahoo-mismatch-capex']);
  // FIX / banks: no SEC revenue concept near Yahoo's total revenue
  const fix = T.chooseFcfMargin({ sec: secE({ revenue: 5.27, revenues: { Revenues: 5.27 }, ocf: 2.6, capex: 0.17 }),
    vendor: venE({ revenue: 12.5, ocf: 2.6, capex: 0.17, margin: 19.4 }) });
  assert.deepEqual([fix.source, fix.reason], ['yahoo-fts-ttm', 'sec-yahoo-mismatch-revenue']);
  // the SEC revenue concept closest to Yahoo is taken (excise tax: excluding vs including)
  const mo = T.chooseFcfMargin({ sec: secE({ ocf: 9, capex: 0.2, revenue: 20.4,
    revenues: { RevenueFromContractWithCustomerExcludingAssessedTax: 20.4, RevenueFromContractWithCustomerIncludingAssessedTax: 25.1 } }),
    vendor: venE({ ocf: 9, capex: 0.2, revenue: 20.5 }) });
  assert.deepEqual([mo.source, Math.round(mo.value * 10) / 10], ['sec-ttm', 43.1]);
});

check('C3 a Yahoo row more than 20 days newer wins (G31); an older one never replaces SEC', () => {
  const newer = T.chooseFcfMargin({ sec: secE({ end: '2026-06-30' }), vendor: venE({ end: '2026-09-30', margin: 30 }) });
  assert.deepEqual([newer.source, newer.reason], ['yahoo-fts-ttm', 'yahoo-newer']);
  const older = T.chooseFcfMargin({ sec: secE(), vendor: venE({ end: '2026-06-30', margin: 8 }) });
  assert.deepEqual([older.source, older.value], ['sec-ttm', 22.15]);
  assert.equal(T.chooseFcfMargin({ sec: { ok: false, reason: 'sec-no-capex' }, vendor: venE() }).source, 'yahoo-fts-ttm');
});

check('C4 stale rows are not used: 100 days behind the newest quarter or 450 days before the run day', () => {
  const old = venE({ end: '2025-06-30', margin: 41.7 });
  assert.deepEqual([T.chooseFcfMargin({ sec: null, vendor: old, newestQuarterEnd: '2026-09-30' }).reason], ['vendor-ttm-stale']);
  assert.equal(T.chooseFcfMargin({ sec: null, vendor: venE({ end: '2012-12-31' }), newestQuarterEnd: '2012-12-31', today: '2026-11-18' }).reason, 'vendor-ttm-stale');
  assert.equal(T.chooseFcfMargin({ sec: null, vendor: old, newestQuarterEnd: null, today: '2026-08-01' }).value, 41.7);
  const c2 = T.chooseFcfMargin({ sec: secE({ end: '2025-12-31' }), vendor: venE({ margin: 20 }), newestQuarterEnd: '2026-09-30' });
  assert.equal(c2.source, 'yahoo-fts-ttm');
  assert.equal(O.newestQuarterEnd({ timeseries: { revenueQEnds: [null, '2026-09-30', '2026-06-30'] } }), '2026-09-30');
});

check('C5 beyond 200 %: the other source is tried, else suppressed; nothing usable: empty with reasons', () => {
  const cpt = T.chooseFcfMargin({ sec: secE({ end: '2026-06-30', margin: 4726 }), vendor: null });
  assert.deepEqual([cpt.value, cpt.suppressed], [null, true]);
  assert.deepEqual(T.chooseFcfMargin({ sec: { ok: false, reason: 'sec-no-capex' }, vendor: { ok: false, reason: 'vendor-no-ttm' } }),
    { value: null, source: null, periodEnd: null, reason: 'sec-no-capex,vendor-no-ttm', suppressed: false });
});

check('D1 applyChoice keeps the replaced value once outside metrics, labels the period, asOf is the run day', () => {
  const s = { meta: { ticker: 'ALAB' }, metrics: { fcfMarginTTM: { value: 8.44, source: 'yahoo_quoteSummary', asOf: '2026-11-04' } } };
  const ch = { value: 22.1, source: 'sec-ttm', periodEnd: '2026-09-30', reason: null, suppressed: false };
  assert.equal(O.applyChoice(s, ch, '2026-11-18'), true);
  assert.deepEqual(s.metrics.fcfMarginTTM, { value: 22.1, source: 'sec-ttm', confidence: 0.95, asOf: '2026-11-18', periodEnd: '2026-09-30' });
  assert.equal('fcfMarginTTMOld' in s.metrics, false);
  assert.deepEqual([s.meta.fcfMarginTTMOld.value, s.meta.fcfMarginTTMOld.until], [8.44, T.OLD_COMPARISON_UNTIL]);
  assert.equal(O.applyChoice(s, ch, '2026-11-18'), false); // idempotent
  assert.equal(s.meta.fcfMarginTTMOld.value, 8.44);
});

check('D2 the comparison ends after its day; no source: the margin is removed (never 0)', () => {
  const s = { meta: { ticker: 'X' }, metrics: { fcfMarginTTM: { value: 12, source: 'yahoo_quoteSummary' } } };
  O.applyChoice(s, { value: null, source: null, periodEnd: null, reason: 'sec-no-capex,vendor-no-ttm', suppressed: false }, '2026-11-18');
  assert.equal('fcfMarginTTM' in s.metrics, false);
  assert.equal(s.meta.fcfMarginTTMReason, 'sec-no-capex,vendor-no-ttm');
  assert.equal(s.meta.fcfMarginTTMOld.value, 12);
  O.applyChoice(s, { value: null, source: null, periodEnd: null, reason: 'x', suppressed: false }, '2026-12-17');
  assert.equal('fcfMarginTTMOld' in s.meta, false);
});

const dir = path.join(tmp, 'snaps');
fs.mkdirSync(dir);
const writeSnaps = () => {
  fs.writeFileSync(path.join(dir, 'MU.json'), JSON.stringify({ meta: { ticker: 'MU' }, metrics: { fcfMarginTTM: { value: 21.9, source: 'yahoo_quoteSummary' } } }));
  fs.writeFileSync(path.join(dir, 'SAP.DE.json'), JSON.stringify({ meta: { ticker: 'SAP.DE' }, metrics: { fcfMarginTTM: { value: 20, source: 'yahoo_quoteSummary' } } }));
  fs.writeFileSync(path.join(dir, '_manifest.json'), JSON.stringify({ meta: { ticker: 'NOT-A-SNAPSHOT' } }));
};
const writeStores = () => {
  fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify({ byCik: { '0000723125': secE({ end: '2026-09-03', ocf: 89675, capex: 30712,
    revenue: 133188, revenues: { RevenueFromContractWithCustomerExcludingAssessedTax: 133188 }, margin: 44.27 }) } }));
  fs.writeFileSync(process.env.FCF_TTM_VENDOR_STORE, JSON.stringify({ byTicker: { 'SAP.DE': venE({ margin: 23.3 }),
    MU: venE({ end: '2026-08-31', ocf: 89675, capex: 30712, revenue: 133188, margin: 44.27 }) } }));
};

check('E1 apply end to end: US listing from SEC, foreign listing from Yahoo, metadata files skipped', () => {
  writeSnaps(); writeStores();
  const c = O.apply([dir], null, '2026-11-18');
  assert.deepEqual([c['sec-ttm'], c['yahoo-fts-ttm'], c.total], [1, 1, 2]);
  const mu = JSON.parse(fs.readFileSync(path.join(dir, 'MU.json'), 'utf8'));
  assert.deepEqual([Math.round(mu.metrics.fcfMarginTTM.value * 100) / 100, mu.metrics.fcfMarginTTM.source, mu.meta.fcfMarginTTMOld.value], [44.27, 'sec-ttm', 21.9]);
});

check('E2 a missing store, an unreadable store and a collapsed SEC path stop the run before writing', () => {
  writeSnaps();
  fs.rmSync(process.env.FCF_TTM_SEC_STORE);
  assert.throws(() => O.apply([dir], null, '2026-11-18'), /missing/);
  fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, '{"broken":');
  assert.throws(() => O.apply([dir], null, '2026-11-18'));
  // 1,000 US listings and not one SEC margin: the floor guard stops before any snapshot is written
  writeStores();
  fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify({ byCik: {} }));
  const map = require('../external-data/sec-ticker-cik-map.json').byTicker;
  const big = path.join(tmp, 'big'); fs.mkdirSync(big);
  const tickers = Object.keys(map).filter((t) => !t.includes('.')).slice(0, 1000);
  for (const t of tickers) fs.writeFileSync(path.join(big, t.replace(/[^A-Za-z0-9-]/g, '_') + '.json'), JSON.stringify({ meta: { ticker: t }, metrics: {} }));
  const before = fs.readFileSync(path.join(big, fs.readdirSync(big)[0]), 'utf8');
  assert.throws(() => O.apply([big], null, '2026-11-18'), /floor/);
  assert.equal(fs.readFileSync(path.join(big, fs.readdirSync(big)[0]), 'utf8'), before);
});

check('E3 re-reads are spread over 14 days by CIK', () => {
  const days = new Set(['0000723125', '0001736297', '0001321655', '0002023554', '0000320193'].map(O.recheckDays));
  assert.ok(days.size > 1 && [...days].every((d) => d >= 23 && d <= 36));
});

// (G) Codex review round 2 regressions.
check('G1 EOG: oil-and-gas line plus "other PP&E" are both capex (6,148 + 530)', () => {
  const r = T.secTtmFromFacts(facts({ NetCashProvidedByUsedInOperatingActivities: fy(14060),
    PaymentsToAcquireOilAndGasPropertyAndEquipment: fy(6148), PaymentsToAcquireOtherPropertyPlantAndEquipment: fy(530), Revenues: fy(29728) }));
  assert.equal(r.capex, 6678);
  assert.equal(Math.round(r.margin * 10) / 10, 24.8);
  // the combined productive-assets line takes no add-ons (no double count)
  const pa = T.secTtmFromFacts(facts({ NetCashProvidedByUsedInOperatingActivities: fy(100),
    PaymentsToAcquireProductiveAssets: fy(30), PaymentsToAcquireOtherPropertyPlantAndEquipment: fy(5), Revenues: fy(400) }));
  assert.equal(pa.capex, 30);
});
check('G2 VET: negative Yahoo capex is rejected with a reason, also for stored entries', () => {
  assert.equal(T.vendorTtmFromRows([{ date: 1790726400, operatingCashFlow: 600, capitalExpenditure: 504.7, totalRevenue: 1820 }]).reason, 'vendor-negative-capex');
  const c = T.chooseFcfMargin({ sec: null, vendor: venE({ capex: -504.7, margin: 60.8 }) });
  assert.deepEqual([c.value, c.reason], [null, 'vendor-invalid-entry']);
});
check('G3 an eleven-month 10-KT is not twelve months; 52- and 53-week years are', () => {
  const kt = facts({ NetCashProvidedByUsedInOperatingActivities: [fact('2025-12-01', '2026-10-31', 120, '2026-12-20', '10-KT')],
    PaymentsToAcquirePropertyPlantAndEquipment: [fact('2025-12-01', '2026-10-31', 20, '2026-12-20', '10-KT')],
    Revenues: [fact('2025-12-01', '2026-10-31', 400, '2026-12-20', '10-KT')] });
  assert.equal(T.secTtmFromFacts(kt).ok, false);
  const w53 = facts({ NetCashProvidedByUsedInOperatingActivities: [fact('2025-08-29', '2026-09-03', 100, '2026-10-09', '10-K')],
    PaymentsToAcquirePropertyPlantAndEquipment: [fact('2025-08-29', '2026-09-03', 10, '2026-10-09', '10-K')],
    Revenues: [fact('2025-08-29', '2026-09-03', 400, '2026-10-09', '10-K')] });
  assert.equal(T.secTtmFromFacts(w53).ok, true); // 371 days
});
check('G4 the newest period across both OCF concepts wins (concept switch)', () => {
  const f = facts({
    NetCashProvidedByUsedInOperatingActivities: fy(100),
    NetCashProvidedByUsedInOperatingActivitiesContinuingOperations: [...fy(100),
      fact('2026-01-01', '2026-09-30', 90, '2026-11-05'), fact('2025-01-01', '2025-09-30', 60, '2026-11-05')],
    PaymentsToAcquirePropertyPlantAndEquipment: [...fy(10), fact('2026-01-01', '2026-09-30', 9, '2026-11-05'), fact('2025-01-01', '2025-09-30', 7, '2026-11-05')],
    Revenues: [...fy(480), fact('2026-01-01', '2026-09-30', 380, '2026-11-05'), fact('2025-01-01', '2025-09-30', 340, '2026-11-05')],
  });
  const r = T.secTtmFromFacts(f);
  // (100 + 90 - 60) - (10 + 9 - 7) = 118 over 480 + 380 - 340 = 520
  assert.deepEqual([r.end, Math.round(r.margin * 10000) / 10000], ['2026-09-30', 22.6923]);
});
check('G5 impossible or future period ends are unusable; the export guard also rejects them', () => {
  assert.equal(T.isCalendarDay('2026-99-99'), false);
  assert.equal(T.isCalendarDay('2026-02-30'), false);
  assert.equal(T.chooseFcfMargin({ sec: secE({ end: '2026-99-99' }), vendor: null, today: '2026-11-18' }).reason, 'sec-invalid-entry');
  assert.equal(T.chooseFcfMargin({ sec: secE({ end: '2099-09-30' }), vendor: null, today: '2026-11-18' }).reason, 'sec-invalid-entry');
  // round 3: the whole string is the date, no prefix match
  assert.equal(T.isCalendarDay('2012-12-31T00:00:00Z'), false);
  assert.equal(T.isCalendarDay('2026-09-30garbage'), false);
  assert.equal(T.chooseFcfMargin({ sec: secE({ end: '2026-09-30garbage' }), vendor: null, today: '2026-11-18' }).reason, 'sec-invalid-entry');
});
check('G6 Yahoo retries: a failed read is retried after a day, a good one only after a newer full pull', () => {
  const now = Date.parse('2026-11-19T10:00:00Z');
  const good = { ok: true, fetchedAt: '2026-11-10T00:00:00Z' };
  assert.equal(O.vendorDue(good, '2026-11-05T00:00:00Z', now), false);
  assert.equal(O.vendorDue(good, '2026-11-18T00:00:00Z', now), true);
  assert.equal(O.vendorDue({ ...good, lastAttemptAt: '2026-11-19T08:00:00Z' }, '2026-11-18T00:00:00Z', now), false);
  assert.equal(O.vendorDue({ ...good, lastAttemptAt: '2026-11-18T08:00:00Z' }, '2026-11-18T00:00:00Z', now), true);
  assert.equal(O.vendorDue({ ok: false, reason: 'vendor-not-found', fetchedAt: '2026-11-18T08:00:00Z' }, null, now), true);
  assert.equal(O.vendorDue({ ok: false, reason: 'vendor-not-found', fetchedAt: '2026-11-19T08:00:00Z' }, null, now), false);
});
check('G7 a suppressed margin whose period moves is written again (change detection)', () => {
  const s = { meta: { ticker: 'S' }, metrics: {} };
  O.applyChoice(s, { value: null, source: null, periodEnd: '2026-06-30', reason: 'abs-margin-over-200', suppressed: true }, '2026-11-18');
  assert.equal(O.applyChoice(s, { value: null, source: null, periodEnd: '2026-09-30', reason: 'abs-margin-over-200', suppressed: true }, '2026-11-18'), true);
  assert.equal(s.meta.fcfMarginTTMPeriodEnd, '2026-09-30');
});

// (F) The board guard: write-rule40-export.js --check rejects a row whose margin did not go through
//     the TTM switch (source of the replaced Yahoo financialData field, or no period end).
const R40 = require('../scripts/write-rule40-export.js');
const { snapshot, boardZeile, baueExport } = require('./rule40-fixture.js');
function r40Fehler(snapOver) {
  const f = baueExport([{ row: boardZeile({ ticker: 'AAA', revGrowthYoYPct: 60 }), snap: snapshot(Object.assign({ fcfMarginTTM: 30 }, snapOver)) }]);
  try {
    R40.build({ v1Dir: f.v1Dir, snapshotsDir: f.snapshotsDir, outDir: f.outDir });
    return R40.check({ v1Dir: f.v1Dir, outDir: f.outDir }).errors || [];
  } finally { f.aufraeumen(); }
}
check('F1 guard green on a TTM row, red on the replaced source and on a missing period end', () => {
  const tag = (errs) => errs.filter((e) => /TTM-Quelle|fcfMarginPeriodEnd/.test(e));
  assert.deepEqual(tag(r40Fehler({})), []);
  assert.equal(tag(r40Fehler({ fcfMarginTTMSource: 'yahoo_quoteSummary' })).length, 1);
  assert.equal(tag(r40Fehler({ fcfMarginTTMPeriodEnd: null })).length, 1);
});

// G10 (Codex round 3, item 8): the filter tab gets period, source, comparison and the reason for an empty margin.
check('G10 filter rows: fp/fq with a shown margin, a reason code without one', () => {
  const W = require('../scripts/write-filter-universe.js');
  const shown = { meta: { ticker: 'ALAB', fcfMarginTTMOld: { value: 8.44, until: '2026-12-16' } },
    metrics: { fcfMarginTTM: { value: 22.1, source: 'sec-ttm', periodEnd: '2026-09-30' } },
    annual: { annualFCF: [{ value: 300 }, { value: 200 }], annualOCF: [{ value: 400 }, { value: 300 }] } };
  assert.deepEqual(W.fcfLabel(shown), { fp: '2026-09-30', fq: 's' });
  const yahoo = JSON.parse(JSON.stringify(shown)); yahoo.metrics.fcfMarginTTM.source = 'yahoo-fts-ttm';
  assert.deepEqual(W.fcfLabel(yahoo), { fp: '2026-09-30', fq: null });
  for (const k of ['fp', 'fq']) assert.ok(W.ROW_KEYS.includes(k));
  assert.equal(W.ROW_KEYS.includes('fcf0'), false); // no filterable comparison number in the filter tab
  const empty = (reason, suppressed = false) => W.fcfLeerGrund({ meta: { fcfMarginTTMReason: reason, fcfMarginTTMSuppressed: suppressed }, metrics: {} });
  assert.equal(empty('vendor-ttm-stale'), 'fcf-alt');
  assert.equal(empty('sec-no-capex,vendor-no-ttm'), 'fcf-leer');
  assert.equal(empty('abs-margin-over-200', true), 'fcf-unplausibel');
  assert.equal(W.fcfLeerGrund(shown), null);
});

// G8 (async, stubbed network): a filer found in the daily index but not read this run (max=1) stays
// pending and is read the next day, although the cursor moved past its index day.
async function g8() {
  const snaps = path.join(tmp, 'g8'); fs.mkdirSync(snaps);
  for (const t of ['MU', 'ALAB']) fs.writeFileSync(path.join(snaps, t + '.json'), JSON.stringify({ meta: { ticker: t }, metrics: {} }));
  // both read on 10.11., before their filing of 13.11.; one of them already read again (16.11.) must not re-enter
  const prior = { '0000723125': secE({ fetchedAt: '2026-11-10' }), '0001736297': secE({ fetchedAt: '2026-11-10' }) };
  fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify({ byCik: prior, lastIndexDate: '2026-11-12' }));
  const realFetch = global.fetch, realDate = process.env.RUN_DATE_UTC, realContact = process.env.SEC_CONTACT;
  const reads = [];
  global.fetch = async (url) => {
    const u = String(url);
    // company.*.idx since 07.12.2026 (the run got 403 for form.*.idx then; 200 again on 19.12.); header as in the real file, row columns fixed width.
    if (u.includes('company.20261113.idx')) {
      const line = (name, cik) => name.padEnd(62) + '10-Q'.padEnd(17) + cik.padEnd(12) + '20261113    edgar/data/' + cik + '/x.txt';
      const body = ['Company Name'.padEnd(62) + 'Form Type   CIK', '      Date Filed  File Name', '-'.repeat(60),
        line('MICRON', '723125'), line('ASTERA', '1736297')].join('\n') + '\n';
      return { status: 200, ok: true, text: async () => body };
    }
    if (u.includes('/daily-index/')) return { status: 404, ok: false };
    reads.push(u.match(/CIK(\d+)/)[1]);
    return { status: 200, ok: true, json: async () => alab };
  };
  try {
    process.env.SEC_CONTACT = 'test admin@example.org';
    process.env.RUN_DATE_UTC = '2026-11-18';
    await O.refreshSec([snaps], 1, 1);
    let st = JSON.parse(fs.readFileSync(process.env.FCF_TTM_SEC_STORE, 'utf8'));
    assert.equal(reads.length, 1);
    assert.equal(st.pendingCiks.length, 1);
    assert.equal(st.lastIndexDate, '2026-11-13');
    process.env.RUN_DATE_UTC = '2026-11-19';
    await O.refreshSec([snaps], 1, 1);
    st = JSON.parse(fs.readFileSync(process.env.FCF_TTM_SEC_STORE, 'utf8'));
    assert.equal(reads.length, 2);
    assert.notEqual(reads[0], reads[1]);
    assert.deepEqual(st.pendingCiks, []);
  } finally {
    global.fetch = realFetch;
    if (realDate === undefined) delete process.env.RUN_DATE_UTC; else process.env.RUN_DATE_UTC = realDate;
    if (realContact === undefined) delete process.env.SEC_CONTACT; else process.env.SEC_CONTACT = realContact;
  }
  ok++; console.log('  ok   G8 a filer not read this run stays pending and is read the next day');
}

// G9 (Codex round 3, R3-A): a pending filer whose companyfacts keep answering 404 stays pending
// with backoff (never dropped after 14 days) and keeps its good entry.
async function g9() {
  const snaps = path.join(tmp, 'g9'); fs.mkdirSync(snaps);
  fs.writeFileSync(path.join(snaps, 'MU.json'), JSON.stringify({ meta: { ticker: 'MU' }, metrics: {} }));
  fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify({ byCik: { '0000723125': secE({ fetchedAt: '2026-11-17' }) },
    lastIndexDate: '2026-11-17', pendingCiks: ['0000723125'], pendingSince: { '0000723125': '2026-11-18' } }));
  const realFetch = global.fetch, realDate = process.env.RUN_DATE_UTC, realContact = process.env.SEC_CONTACT;
  let reads = 0;
  global.fetch = async (url) => { if (String(url).includes('companyfacts')) reads++; return { status: 404, ok: false }; };
  try {
    process.env.SEC_CONTACT = 'test admin@example.org';
    for (const day of ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-22', '2026-12-04', '2026-12-11']) {
      process.env.RUN_DATE_UTC = day;
      await O.refreshSec([snaps], 5, 1);
    }
    const st = JSON.parse(fs.readFileSync(process.env.FCF_TTM_SEC_STORE, 'utf8'));
    assert.deepEqual(st.pendingCiks, ['0000723125']);
    assert.equal(st.byCik['0000723125'].ok, true);           // the good entry is kept
    assert.ok(reads >= 4 && reads <= 6, 'reads with backoff: ' + reads);
  } finally {
    global.fetch = realFetch;
    if (realDate === undefined) delete process.env.RUN_DATE_UTC; else process.env.RUN_DATE_UTC = realDate;
    if (realContact === undefined) delete process.env.SEC_CONTACT; else process.env.SEC_CONTACT = realContact;
  }
  ok++; console.log('  ok   G9 a pending filer answering 404 stays pending with backoff and keeps its good entry');
}

// G11 (Codex R4-B): facts that answer without a complete TTM (capex not yet tagged) keep the filer
// pending; once the facts are complete the filing is consumed and the new period is stored.
async function g11() {
  const snaps = path.join(tmp, 'g11'); fs.mkdirSync(snaps);
  fs.writeFileSync(path.join(snaps, 'ALAB.json'), JSON.stringify({ meta: { ticker: 'ALAB' }, metrics: {} }));
  fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify({ byCik: { '0001736297': secE({ end: '2026-06-30', fetchedAt: '2026-11-01' }) },
    lastIndexDate: '2026-11-17', pendingCiks: ['0001736297'], pendingSince: { '0001736297': '2026-11-18' } }));
  const noCapex = JSON.parse(JSON.stringify(alab)); delete noCapex.facts['us-gaap'].PaymentsToAcquirePropertyPlantAndEquipment;
  let complete = false, reads = 0;
  const realFetch = global.fetch, realDate = process.env.RUN_DATE_UTC, realContact = process.env.SEC_CONTACT;
  global.fetch = async (url) => {
    if (!String(url).includes('companyfacts')) return { status: 404, ok: false };
    reads++; return { status: 200, ok: true, json: async () => (complete ? alab : noCapex) };
  };
  try {
    process.env.SEC_CONTACT = 'test admin@example.org';
    process.env.RUN_DATE_UTC = '2026-11-18';
    await O.refreshSec([snaps], 5, 1);
    let st = JSON.parse(fs.readFileSync(process.env.FCF_TTM_SEC_STORE, 'utf8'));
    assert.deepEqual([st.pendingCiks, st.byCik['0001736297'].end], [['0001736297'], '2026-06-30']);
    complete = true;
    process.env.RUN_DATE_UTC = '2026-11-23';
    await O.refreshSec([snaps], 5, 1);
    st = JSON.parse(fs.readFileSync(process.env.FCF_TTM_SEC_STORE, 'utf8'));
    assert.deepEqual([st.pendingCiks, st.byCik['0001736297'].end], [[], '2026-09-30']);
    assert.equal(reads, 2);
  } finally {
    global.fetch = realFetch;
    if (realDate === undefined) delete process.env.RUN_DATE_UTC; else process.env.RUN_DATE_UTC = realDate;
    if (realContact === undefined) delete process.env.SEC_CONTACT; else process.env.SEC_CONTACT = realContact;
  }
  ok++; console.log('  ok   G11 facts without a complete TTM keep the filer pending until extraction succeeds');
}

// G12 (Codex review of #208, P1-A, P1-B, P3-A): an unread weekday index day is never dropped silently. A weekday 404, a 403 and
// an HTTP-200 error page ("<html>Access Denied</html>") keep the day in retryIndexDays, it does not count as read, and the next run
// reads it. Even after 40 days it stays until a successful index fetch, with an overdue warning.
// Break-once on test data: with isDailyIndexText stubbed to true in memory the error page counts as read and G12 is red.
async function g12() {
  const snaps = path.join(tmp, 'g12'); fs.mkdirSync(snaps);
  fs.writeFileSync(path.join(snaps, 'MU.json'), JSON.stringify({ meta: { ticker: 'MU' }, metrics: {} }));
  const head = ['Company Name'.padEnd(62) + 'Form Type   CIK', '      Date Filed  File Name', '-'.repeat(60)];
  const index = (day, rows = []) => head.concat(rows.map((cik) => 'MICRON'.padEnd(62) + '10-Q'.padEnd(17) + cik.padEnd(12)
    + day + '    edgar/data/' + cik + '/x.txt')).join('\n') + '\n';
  // 10.12. (404), 18.11. (403, 31 days old on 19.12.), 18.12. (error page), 05.11. (403, 44 days old): unreadable on the first run.
  let broken = true;
  const asked = [];
  const realFetch = global.fetch, realDate = process.env.RUN_DATE_UTC, realContact = process.env.SEC_CONTACT, realWarn = console.warn;
  const warnings = [];
  global.fetch = async (url) => {
    const u = String(url), m = u.match(/company\.(\d{8})\.idx/);
    if (!m) return { status: 404, ok: false }; // companyfacts: not part of this check
    asked.push(m[1]);
    const wd = new Date(`${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6)}T00:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6) return { status: 403, ok: false }; // no index on weekends, as at SEC
    if (broken && m[1] === '20261210') return { status: 404, ok: false };
    if (broken && (m[1] === '20261118' || m[1] === '20261105')) return { status: 403, ok: false };
    if (broken && m[1] === '20261218') return { status: 200, ok: true, text: async () => '<html>Access Denied</html>' };
    return { status: 200, ok: true, text: async () => index(m[1], m[1] === '20261210' ? ['723125'] : []) };
  };
  fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify({ byCik: { '0000723125': secE({ fetchedAt: '2026-12-01' }) },
    lastIndexDate: '2026-12-17', retryIndexDays: ['2026-11-05', '2026-11-18', '2026-12-10'] }));
  try {
    process.env.SEC_CONTACT = 'test admin@example.org';
    console.warn = (...a) => warnings.push(a.join(' '));
    process.env.RUN_DATE_UTC = '2026-12-19';
    await O.refreshSec([snaps], 0, 1);
    let st = JSON.parse(fs.readFileSync(process.env.FCF_TTM_SEC_STORE, 'utf8'));
    assert.deepEqual(st.retryIndexDays, ['2026-11-05', '2026-11-18', '2026-12-10', '2026-12-18'], 'all unread weekdays stay, including 05.11.');
    assert.equal(st.lastIndexDate, '2026-12-17', 'the error page of 18.12. does not move the cursor');
    assert.ok(warnings.some((w) => w.includes('2026-11-05') && w.includes('overdue') && w.includes('0000723125')), 'the old day is flagged overdue with a wanted CIK');
    assert.ok(!warnings.some((w) => w.includes('2026-11-18') && w.includes('overdue')), 'a younger day is not overdue');
    assert.ok(!warnings.some((w) => w.includes('no longer retried')), 'no automatic-drop message');
    assert.deepEqual(st.pendingCiks, [], 'nothing found yet');
    broken = false; asked.length = 0;
    process.env.RUN_DATE_UTC = '2026-12-20';
    await O.refreshSec([snaps], 0, 1);
    st = JSON.parse(fs.readFileSync(process.env.FCF_TTM_SEC_STORE, 'utf8'));
    for (const d of ['20261105', '20261118', '20261210', '20261218']) assert.ok(asked.includes(d), d + ' asked again');
    assert.deepEqual(st.retryIndexDays, []);
    assert.equal(st.lastIndexDate, '2026-12-18');
    assert.deepEqual(st.pendingCiks, ['0000723125'], 'the filing of 10.12. found after the 404 is pending');
  } finally {
    global.fetch = realFetch; console.warn = realWarn;
    if (realDate === undefined) delete process.env.RUN_DATE_UTC; else process.env.RUN_DATE_UTC = realDate;
    if (realContact === undefined) delete process.env.SEC_CONTACT; else process.env.SEC_CONTACT = realContact;
  }
  ok++; console.log('  ok   G12 an unread index day (404, 403, error page) stays until a successful index fetch');
}

// G13: a failed index day stays regardless of company entries, successful company reads, or age.
// An old day is warned once per run; a younger day is not overdue.
async function g13() {
  const snaps = path.join(tmp, 'g13'); fs.mkdirSync(snaps);
  fs.writeFileSync(path.join(snaps, 'MU.json'), JSON.stringify({ meta: { ticker: 'MU' }, metrics: {} }));
  const head = ['Company Name'.padEnd(62) + 'Form Type   CIK', '      Date Filed  File Name', '-'.repeat(60)].join('\n') + '\n';
  const realFetch = global.fetch, realDate = process.env.RUN_DATE_UTC, realContact = process.env.SEC_CONTACT, realWarn = console.warn;
  const realNow = Date.now;
  const warnings = [];
  let facts = 0, factsOk = false, slow = false, shift = 0;
  global.fetch = async (url) => {
    const u = String(url), m = u.match(/company\.(\d{8})\.idx/);
    if (!m) { facts++; return factsOk ? { status: 200, ok: true, json: async () => alab } : { status: 404, ok: false }; }
    if (slow) { shift += 30000; return { status: 403, ok: false }; }
    if (m[1] === '20261105' || m[1] === '20261210') return { status: 404, ok: false };
    const wd = new Date(`${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6)}T00:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6) return { status: 403, ok: false };
    return { status: 200, ok: true, text: async () => head };
  };
  const store = (retry, byCik = {}) => fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify({
    byCik, lastIndexDate: '2026-12-17', retryIndexDays: retry }));
  const read = () => JSON.parse(fs.readFileSync(process.env.FCF_TTM_SEC_STORE, 'utf8'));
  try {
    process.env.SEC_CONTACT = 'test admin@example.org';
    console.warn = (...a) => warnings.push(a.join(' '));
    process.env.RUN_DATE_UTC = '2026-12-19';
    // (a) MU has no stored entry; both index and companyfacts answer 404.
    store(['2026-11-05']);
    await O.refreshSec([snaps], 1500, 5);
    let st = read();
    assert.ok(facts >= 1, 'MU was due and asked');
    assert.equal(st.byCik['0000723125'].ok, false, '404 creates only a failed entry');
    assert.deepEqual(st.retryIndexDays.filter((d) => d === '2026-11-05'), ['2026-11-05'], '(a) the day stays once with no previous MU entry');
    assert.equal(warnings.filter((w) => w.includes('index day 2026-11-05 overdue') && w.includes('0000723125')).length, 1, '(a) one overdue warning names day and CIK');
    assert.ok(!warnings.some((w) => w.includes('no longer retried')), '(a) no false all-clear');
    // (b) slow failing index days: they use up their share only, the company is still read (Codex round 4, P2-A)
    const late = ['2026-11-05', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'];
    store(late, { '0000723125': secE({ fetchedAt: '2026-11-04', end: '2026-09-03' }) }); facts = 0; warnings.length = 0; slow = true; shift = 0;
    Date.now = () => realNow() + shift;
    await O.refreshSec([snaps], 1500, 5);
    Date.now = realNow; slow = false;
    st = read();
    assert.equal(facts, 1, '(b) the company is read although every index day is slow');
    assert.ok(st.retryIndexDays.includes('2026-11-05'), '(b) the day stays');
    assert.ok(!warnings.some((w) => w.includes('no longer retried')), '(b) no false all-clear');
    // (c) Even a successful companyfacts read cannot remove a failed index day.
    store(['2026-11-05']); warnings.length = 0; factsOk = true;
    process.env.RUN_DATE_UTC = '2026-12-20';
    await O.refreshSec([snaps], 1500, 5);
    st = read();
    assert.equal(st.byCik['0000723125'].fetchedAt, '2026-12-20');
    assert.ok(st.retryIndexDays.includes('2026-11-05'), '(c) the failed index day stays after MU was read');
    assert.equal(warnings.filter((w) => w.includes('index day 2026-11-05 overdue') && w.includes('0000723125')).length, 1, '(c) one overdue warning uses the first wanted CIK');
    assert.ok(!warnings.some((w) => w.includes('no longer retried')), '(c) no automatic-drop message');
    // (d) A younger failed index day stays without an overdue warning.
    store(['2026-12-10']); warnings.length = 0; factsOk = false;
    process.env.RUN_DATE_UTC = '2026-12-19';
    await O.refreshSec([snaps], 0, 5);
    st = read();
    assert.ok(st.retryIndexDays.includes('2026-12-10'), '(d) the younger day stays');
    assert.ok(!warnings.some((w) => w.includes('index day 2026-12-10 overdue')), '(d) the younger day has no overdue warning');
  } finally {
    global.fetch = realFetch; console.warn = realWarn; Date.now = realNow;
    if (realDate === undefined) delete process.env.RUN_DATE_UTC; else process.env.RUN_DATE_UTC = realDate;
    if (realContact === undefined) delete process.env.SEC_CONTACT; else process.env.SEC_CONTACT = realContact;
  }
  ok++; console.log('  ok   G13 failed index days stay with or without SEC entries and overdue warnings follow age');
}

// Shared set-up of G14 and G15: a fake clock (every index request may cost time), RUN_DATE_UTC and the store.
async function withSec(fetchOf, body) {
  const realFetch = global.fetch, realDate = process.env.RUN_DATE_UTC, realContact = process.env.SEC_CONTACT, realWarn = console.warn, realNow = Date.now;
  const clock = { shift: 0 }, warnings = [];
  global.fetch = fetchOf(clock);
  Date.now = () => realNow() + clock.shift;
  console.warn = (...a) => warnings.push(a.join(' '));
  process.env.SEC_CONTACT = 'test admin@example.org';
  try {
    await body({ warnings, read: () => JSON.parse(fs.readFileSync(process.env.FCF_TTM_SEC_STORE, 'utf8')),
      write: (st) => fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify(st)) });
  } finally {
    global.fetch = realFetch; console.warn = realWarn; Date.now = realNow;
    if (realDate === undefined) delete process.env.RUN_DATE_UTC; else process.env.RUN_DATE_UTC = realDate;
    if (realContact === undefined) delete process.env.SEC_CONTACT; else process.env.SEC_CONTACT = realContact;
  }
}
const INDEX_HEAD = ['Company Name'.padEnd(62) + 'Form Type   CIK', '      Date Filed  File Name', '-'.repeat(60)].join('\n') + '\n';
const indexRow = (day, cik, form = '10-Q') => 'MICRON'.padEnd(62) + form.padEnd(17) + cik.padEnd(12) + day + '    edgar/data/' + cik + '/x.txt\n';
const factsUrl = (u) => u.includes('companyfacts');

// G14 (Codex round 4 of #208, P2-A): eleven old index days that each hang for 30 seconds may not stop the company reads or
// the current index days, stay in the store, and take turns, so no old day is locked out by the ones before it.
async function g14() {
  const snaps = path.join(tmp, 'g14'); fs.mkdirSync(snaps);
  fs.writeFileSync(path.join(snaps, 'MU.json'), JSON.stringify({ meta: { ticker: 'MU' }, metrics: {} }));
  const slowDays = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-11-02'];
  let asked = [], facts = 0;
  await withSec((clock) => async (url) => {
    const u = String(url);
    if (factsUrl(u)) { facts++; return { status: 200, ok: true, json: async () => alab }; }
    const d = /company\.(\d{4})(\d{2})(\d{2})\.idx/.exec(u).slice(1).join('-');
    asked.push(d);
    if (slowDays.includes(d)) { clock.shift += 30000; throw new Error('timeout'); }
    const wd = new Date(d + 'T00:00:00Z').getUTCDay();
    if (wd === 0 || wd === 6) return { status: 403, ok: false };
    return { status: 200, ok: true, text: async () => INDEX_HEAD };
  }, async ({ read, write }) => {
    write({ byCik: { '0000723125': secE({ fetchedAt: '2026-10-01' }) }, lastIndexDate: '2026-12-17', retryIndexDays: slowDays });
    const oldAsked = new Set();
    for (const day of ['2026-12-19', '2026-12-22', '2026-12-23']) {
      process.env.RUN_DATE_UTC = day; asked = []; facts = 0;
      if (day !== '2026-12-19') { const st = read(); st.byCik['0000723125'].fetchedAt = '2026-10-01'; write(st); }
      await O.refreshSec([snaps], 1500, 5);
      const st = read();
      assert.equal(facts, 1, day + ': the due company is read');
      assert.deepEqual(st.retryIndexDays.filter((d) => slowDays.includes(d)), slowDays, day + ': no unread old day is lost');
      // Overlap days the share did not reach are kept like failed days and come before the slow ones next time.
      assert.deepEqual(st.retryIndexDays.filter((d) => !slowDays.includes(d) && d < '2026-12-14'), [], day + ': no other day is kept');
      const old = asked.filter((d) => slowDays.includes(d));
      assert.ok(old.length >= 1 && old.length <= 5, day + ': the old days get their share only, asked ' + old.length);
      const newDay = { '2026-12-19': '2026-12-18', '2026-12-22': '2026-12-21', '2026-12-23': '2026-12-22' }[day]; // the run day itself is asked last
      assert.ok(asked.includes(newDay) && asked.indexOf(old[0]) > asked.indexOf(newDay), day + ': new days come first');
      assert.equal(st.lastIndexDate, newDay, day + ': the cursor moves');
      old.forEach((d) => oldAsked.add(d));
    }
    assert.deepEqual([...oldAsked].sort(), slowDays, 'after three runs every old day had its turn');
  });
  ok++; console.log('  ok   G14 slow old index days neither stop company reads nor current days, and take turns');
}

// G15 (Codex round 4 of #208, P2-B): a failed first read of a company is no answer. When the index day with its filing is
// read later, the company is queued although the failed read is dated after the filing. An answered read is not queued again.
async function g15() {
  const snaps = path.join(tmp, 'g15'); fs.mkdirSync(snaps);
  fs.writeFileSync(path.join(snaps, 'MU.json'), JSON.stringify({ meta: { ticker: 'MU' }, metrics: {} }));
  let up = false, facts = 0;
  const answer = () => async (url) => {
    const u = String(url);
    if (factsUrl(u)) { facts++; return up ? { status: 200, ok: true, json: async () => alab } : { status: 404, ok: false }; }
    const day = /company\.(\d{8})\.idx/.exec(u)[1];
    if (day === '20261105') return up ? { status: 200, ok: true, text: async () => INDEX_HEAD + indexRow(day, '723125') } : { status: 404, ok: false };
    const wd = new Date(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T00:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6) return { status: 403, ok: false };
    return { status: 200, ok: true, text: async () => INDEX_HEAD };
  };
  await withSec(answer, async ({ read, write }) => {
    write({ byCik: {}, lastIndexDate: '2026-12-17', retryIndexDays: ['2026-11-05'] });
    process.env.RUN_DATE_UTC = '2026-12-19';
    await O.refreshSec([snaps], 1500, 5);
    assert.equal(read().byCik['0000723125'].ok, false);
    up = true; facts = 0; process.env.RUN_DATE_UTC = '2026-12-20';
    await O.refreshSec([snaps], 0, 5);
    assert.deepEqual(read().pendingCiks, ['0000723125'], 'the filing of 05.11. queues the company');
    await O.refreshSec([snaps], 1500, 5);
    const st = read();
    assert.deepEqual([facts, st.byCik['0000723125'].ok, st.pendingCiks], [1, true, []]);
    // Counter-checks: answered after the filing (with or without figures) is consumed, answered before it is not.
    for (const [e, want] of [[secE({ fetchedAt: '2026-12-18' }), []], [{ ok: false, reason: 'sec-no-capex', fetchedAt: '2026-12-18' }, []],
      [{ ok: false, reason: 'sec-read-failed', fetchedAt: '2026-12-18' }, ['0000723125']], [secE({ fetchedAt: '2026-11-04' }), ['0000723125']]]) {
      write({ byCik: { '0000723125': e }, lastIndexDate: '2026-12-17', retryIndexDays: ['2026-11-05'] });
      await O.refreshSec([snaps], 0, 5);
      assert.deepEqual(read().pendingCiks, want, JSON.stringify([e.reason, e.fetchedAt]));
    }
    // A company SEC has no facts for waits a week from its last attempt, not from its first one.
    for (const [last, reads] of [['2026-12-19', 0], ['2026-12-13', 1]]) {
      facts = 0;
      write({ byCik: { '0000723125': { ok: false, reason: 'sec-no-companyfacts', fetchedAt: '2026-11-18', lastAttemptAt: last } }, lastIndexDate: '2026-12-17' });
      await O.refreshSec([snaps], 1500, 5);
      assert.equal(facts, reads, 'last attempt ' + last);
      // A broken first read is asked again as soon as the week since the first attempt is over.
      facts = 0;
      write({ byCik: { '0000723125': { ok: false, reason: 'sec-read-failed', fetchedAt: '2026-12-10', lastAttemptAt: last, lastAttemptReason: 'sec-read-failed' } }, lastIndexDate: '2026-12-17' });
      await O.refreshSec([snaps], 1500, 5);
      assert.equal(facts, 1, 'broken read, last attempt ' + last);
    }
  });
  // A weekend is never kept for a retry, a weekday always is, a listed holiday until SEC answered 403 or 404 (round 5, P2-A).
  await withSec(() => async () => { throw new Error('network'); }, async () => {
    const r = await O.filedCiks(['2026-11-26', '2026-11-28', '2026-11-27'], Infinity);
    assert.deepEqual(r.failedDays, ['2026-11-26', '2026-11-27']);
    assert.deepEqual((await O.filedCiks(['2026-11-26', '2026-11-28', '2026-11-27'], 0)).failedDays, ['2026-11-26', '2026-11-27']);
    global.fetch = async () => ({ status: 403, ok: false });
    assert.deepEqual((await O.filedCiks(['2026-11-26', '2026-11-28', '2026-11-27'], Infinity)).failedDays, ['2026-11-27']);
  });
  ok++; console.log('  ok   G15 a failed first read never counts as an answer to a filing');
}

// G16 (pre-review of #208, B1): every index request takes 22 seconds and the run day's index is not published yet, as in
// production. Yesterday's index must still be read on the next run, before old days and rereads.
async function g16() {
  const snaps = path.join(tmp, 'g16'); fs.mkdirSync(snaps);
  fs.writeFileSync(path.join(snaps, 'MU.json'), JSON.stringify({ meta: { ticker: 'MU' }, metrics: {} }));
  let asked = [];
  let clock, holidayFiler = false;
  await withSec((c) => (clock = c, async (url) => {
    const u = String(url);
    if (factsUrl(u)) return { status: 200, ok: true, json: async () => alab };
    const d = /company\.(\d{4})(\d{2})(\d{2})\.idx/.exec(u).slice(1).join('-');
    asked.push(d); clock.shift += 22000;
    if (d >= process.env.RUN_DATE_UTC) return { status: 403, ok: false }; // not published yet
    return { status: 200, ok: true, text: async () => INDEX_HEAD + (d === '2026-11-10' || (holidayFiler && d === '2026-11-11') ? indexRow(d.replace(/-/g, ''), '723125') : '') };
  }), async ({ read, write }) => {
    write({ byCik: { '0000723125': secE({ fetchedAt: '2026-11-01' }) }, lastIndexDate: '2026-10-29', retryIndexDays: ['2026-10-30'] });
    const runs = ['2026-10-31', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-10', '2026-11-11', '2026-11-12'];
    for (const day of runs) {
      process.env.RUN_DATE_UTC = day; asked = [];
      await O.refreshSec([snaps], 1500, 5);
      const st = read();
      const before = new Date(Date.parse(day + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
      const wd = new Date(before + 'T00:00:00Z').getUTCDay();
      if (wd !== 0 && wd !== 6 && before !== '2026-11-11') assert.equal(st.lastIndexDate, before, day + ': yesterday is read');
      assert.ok(!asked.some((d) => [0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay())), day + ': no weekend is asked');
      assert.deepEqual(Object.keys(st.retryIndexAttempts).filter((d) => !st.retryIndexDays.includes(d)), [], day + ': no attempt kept for a day that is done');
      if (day === '2026-11-11') assert.equal(st.byCik['0000723125'].fetchedAt, day, 'MU is read the day after its filing');
    }
    // Days that ran out of time wait from the day before the run, so they come before the days asked in it.
    write({ byCik: {}, lastIndexDate: '2026-11-11', retryIndexDays: ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-13', '2026-10-14'] });
    process.env.RUN_DATE_UTC = '2026-11-12'; asked = [];
    await O.refreshSec([snaps], 0, 1); // 40 % of one minute: two requests of 22 seconds
    assert.deepEqual(asked, ['2026-10-05', '2026-10-06']);
        assert.deepEqual([[...new Set(Object.values(read().retryIndexAttempts))], Object.keys(read().retryIndexAttempts), read().retryIndexDays.includes('2026-10-07')],
      [['2026-11-11'], read().retryIndexDays, true], 'the days that ran out of time stay and are not recorded as asked');
    // The share is taken from the time left after loading the snapshots: 30 of 60 seconds are gone, 12 remain for the index.
    write({ byCik: {}, lastIndexDate: '2026-11-11', retryIndexDays: ['2026-10-05', '2026-10-06', '2026-10-07'] });
    const readdir = fs.readdirSync; asked = [];
    fs.readdirSync = (...a) => { if (a[0] === snaps) clock.shift += 30000; return readdir(...a); };
    try { await O.refreshSec([snaps], 0, 1); } finally { fs.readdirSync = readdir; }
    assert.deepEqual(asked, ['2026-10-05'], 'loading time counts');
    // A listed holiday is asked last, and once answered it is not kept; if it does have an index, its filer is found.
    write({ byCik: { '0000723125': secE({ fetchedAt: '2026-11-01' }) }, lastIndexDate: '2026-11-10', retryIndexDays: [] });
    asked = []; holidayFiler = true;
    await O.refreshSec([snaps], 0, 5);
    assert.deepEqual(asked.slice(-2), ['2026-11-11', '2026-11-12']);
    assert.deepEqual([read().pendingCiks, read().retryIndexDays], [['0000723125'], ['2026-11-12']], 'Veterans Day with an index: the filer is queued');
  });
  // Order alone: new days in turn with failed old days (longest waiting first), overlap, then Thanksgiving (26.11.) and the run day; no weekend.
  assert.deepEqual(O.indexDayOrder(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-30'],
    ['2026-11-27', '2026-11-05', '2026-11-04', '2026-11-24'], { '2026-11-27': '2026-11-27', '2026-11-04': '2026-11-27', '2026-11-05': '2026-11-20', '2026-11-24': '2026-11-27' }, '2026-11-25', '2026-11-30'),
  ['2026-11-27', '2026-11-05', '2026-11-04', '2026-11-24', '2026-11-23', '2026-11-25', '2026-11-26', '2026-11-30']);
  ok++; console.log('  ok   G16 slow index answers: yesterday is read before old days and rereads, weekends are not asked');
}

// G17 (Codex round 5 of #208, P2-A, P2-B): with the production budget of five minutes, (a) a filing on a day wrongly listed as an
// EDGAR holiday is read although hanging old days use up the first runs, and (b) four hanging days after the cursor do not
// lock out a readable failed day before it. The filing is a 10-Q/A: amendments count like the reports themselves.
async function g17() {
  const snaps = path.join(tmp, 'g17'); fs.mkdirSync(snaps);
  fs.writeFileSync(path.join(snaps, 'MU.json'), JSON.stringify({ meta: { ticker: 'MU' }, metrics: {} }));
  for (const [name, hanging, filedOn, okMs, start, runs] of [
    ['holiday', ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22'], '2026-11-11', 22000,
      { lastIndexDate: '2026-11-10', retryIndexDays: ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22'] }, ['2026-11-12', '2026-11-13', '2026-11-14', '2026-11-17', '2026-11-18']],
    ['hanging new days', ['2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17'], '2026-11-09', 0,
      { lastIndexDate: '2026-11-10', retryIndexDays: ['2026-11-09'] }, ['2026-11-18']],
    // The old day hangs in the first run only: the four reread days of a Thursday cursor may not jump the queue every run.
    ['queue', ['2026-11-06', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'], '2026-10-27', 22000,
      { lastIndexDate: '2026-11-05', retryIndexDays: ['2026-10-27'] }, ['2026-11-12', '2026-11-13', '2026-11-14', '2026-11-17', '2026-11-18', '2026-11-19']],
  ]) await withSec((clock) => async (url) => {
    const u = String(url);
    if (factsUrl(u)) return { status: 200, ok: true, json: async () => alab };
    const d = /company\.(\d{4})(\d{2})(\d{2})\.idx/.exec(u).slice(1).join('-');
    if (hanging.includes(d) || (name === 'queue' && d === filedOn && process.env.RUN_DATE_UTC === runs[0])) { clock.shift += 30000; throw new Error('timeout'); }
    clock.shift += okMs;
    if (d >= process.env.RUN_DATE_UTC) return { status: 403, ok: false };
    return { status: 200, ok: true, text: async () => INDEX_HEAD + (d === filedOn ? indexRow(d.replace(/-/g, ''), '723125', '10-Q/A') : '') };
  }, async ({ read, write }) => {
    write({ byCik: { '0000723125': secE({ fetchedAt: filedOn < '2026-11-01' ? '2026-10-27' : filedOn < '2026-11-10' ? '2026-11-08' : '2026-11-10', end: '2026-07-31' }) }, ...start });
    for (const day of runs) { process.env.RUN_DATE_UTC = day; await O.refreshSec([snaps], 1500, 5); }
    const st = read();
    assert.equal(st.byCik['0000723125'].end, '2026-09-30', name + ': the newer quarter is read');
    assert.ok(!st.retryIndexDays.includes(filedOn), name + ': the day is done');
    const seen = hanging.filter((d) => d < runs.at(-1));
    assert.deepEqual(st.retryIndexDays.filter((d) => seen.includes(d)), seen, name + ': hanging days stay');
  });
  ok++; console.log('  ok   G17 a wrongly listed holiday and an old failed day are read while other days hang');
}

g8().then(g9).then(g11).then(g12).then(g13).then(g14).then(g15).then(g16).then(g17).then(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`fcf-ttm: ${ok} checks passed`);
}).catch((e) => { console.error(e); process.exitCode = 1; });
