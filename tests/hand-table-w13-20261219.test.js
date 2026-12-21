'use strict';
// Guard for the four quality-meter cases of 19.12.2026 (W13) in configs/financial-known-cases.json, on the real snapshots of the
// daily run 50462063286 (tests/fixtures/hand-table-w13-20261219.json):
// - ADANIGREEN.NS revenueQ, five quarters: the vendor counts Power Supply plus Sale of Goods and leaves out the line "Others" of
//   Revenue from Operations; growth 46.0 % -> 41.56 %. Every quarter of the series is cased, so the coverage rule empties none.
// - GBM/O.MX annualRev 2025: mixes two definitions (2025 without Otros, 2024 with it), 106.2 %; the year is withheld, the older
//   years follow (no comparison across the gap), growth and 3-year growth become empty.
// - HACBY (aliases HACBF, 8359.T) annualRev, four years: the vendor carries the bank's non-consolidated figure in 2025 and 2023;
//   consolidated ordinary income (経常収益) in all four, 3-year growth 23.05 % -> 15.54 %. All four years are cased because a
//   corrected annual series without a case per year is withheld whole.
// - SITM (alias 3HS.DE) ebitdaMargins: vendor 22.584 % against 16.49 % from operating income plus D&A (SEC XBRL); withheld.
// - HOG (aliases 1HOG.MI, HOG.VI) grossMargin, new hold type: vendor 19.677 %; the consolidated statement has no gross-profit
//   line, motorcycles alone give 22.9 %, total revenue minus motorcycle COGS 31.5 %; which consolidated margin is meant is open; withheld.
// - MFEB.MI (aliases MFEA.MI, MFEA.MC, MFE2.VI, T0J2.DE) ebitdaMargins: vendor 7.962 % against 19.4 % by the company definition;
//   how the vendor gets 7.962 % is unexplained (minus TV-rights amortisation it would be 8.5 %); withheld. T0J2.DE (Xetra, ISIN
//   NL0015001OI1, class A) carries the same exact vendor value and was added in round 2.
// Break-once: node tests/hand-table-w13-20261219.test.js --prove-red runs the same checks on the table without these entries and
// must exit 1.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

process.env.RUN_DATE_UTC = '2026-12-19';
const root = path.join(__dirname, '..');
const PROVE_RED = process.argv.includes('--prove-red');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex');
const LIVE = ['configs/financial-known-cases.json'];
const before = LIVE.map(sha);

const { applyFinancialCases, validateTable } = require('../lib/financial-known-cases.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const { growth3 } = require('../scripts/write-filter-universe.js');
const live = JSON.parse(fs.readFileSync(path.join(root, 'configs/financial-known-cases.json'), 'utf8'));
const W13 = (id) => /-w13$/.test(id);
const table = PROVE_RED
  ? { ...live, cases: live.cases.filter((c) => !W13(c.caseId)), metricHolds: live.metricHolds.filter((h) => !W13(h.caseId)),
    coverage: live.coverage.filter((v) => v.ticker !== 'ADANIGREEN.NS') }
  : live;
validateTable(structuredClone(table));
const fx = require('./fixtures/hand-table-w13-20261219.json').snapshots;
const v = (r) => (typeof r === 'number' ? r : r?.value ?? null);
const apply = (t) => applyFinancialCases(structuredClone(fx[t]), { table });
const shown = (t) => {
  const r = apply(t);
  // the board reads the overlay result; prepareSnapshot adds further masks that these four cases do not touch
  return { s: r.snapshot, events: r.events };
};

let passed = 0, failed = 0;
const check = (name, fn) => {
  try { fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message.split('\n')[0]); }
};
const byId = (id) => live.cases.find((c) => c.caseId === id);

// Issuer figures, INR crore (consolidated results PDFs of Adani Green, see the case sources): Power Supply, Sale of Goods, Others.
const ADANI = { '2026-09-30': [4019, 104, 135], '2026-06-30': [4280, 43, 108], '2026-03-31': [3094, 234, 174],
  '2025-12-31': [2420, 13, 185], '2025-09-30': [2776, 48, 184] };
// Consolidated 経常収益 (JPY million) per fiscal year, and the vendor figure of 19.12.2026.
const HACHI = [['2026-03-31', 305443, 305443], ['2025-03-31', 254193, 199313], ['2024-03-31', 212201, 212201], ['2023-03-31', 198009, 163932]];

check('ADANIGREEN.NS: each case is the issuer sum; the vendor value is the sum without Others and matches the stored cell exactly', () => {
  const s = fx['ADANIGREEN.NS'], f = s.meta.fxRateApplied;
  for (const [p, [power, goods, others]] of Object.entries(ADANI)) {
    const c = byId(`adanigreen-${p}-revenueQ-w13`);
    assert.ok(c, p);
    assert.equal(c.replacementValue, (power + goods + others) * 1e7, p);
    assert.equal(c.expectedBadValue, (power + goods) * 1e7, p);
    const i = s.timeseries.revenueQEnds.indexOf(p);
    assert.equal(v(s.timeseries.revenueQ[i]), c.expectedBadValue * f, p + ': exact stored vendor value');
  }
  assert.ok(live.coverage.some((x) => x.ticker === 'ADANIGREEN.NS' && x.field === 'revenueQ' && x.coversThrough === '2026-09-30'));
});

check('ADANIGREEN.NS: all five quarters corrected, none withheld; growth 46.0 % -> 41.56 % (4,258 / 3,008 crore)', () => {
  const { s, events } = shown('ADANIGREEN.NS');
  assert.equal(events.filter((e) => e.status === 'corrected').length, 5);
  assert.equal(events.filter((e) => e.status === 'missing' || e.status === 'stale').length, 0);
  const g = revGrowthLeg(s);
  assert.equal(g.basis, 'quarter');
  assert.ok(Math.abs(g.pct - (4258 / 3008 - 1) * 100) < 1e-9, String(g.pct));
  assert.ok(Math.abs(revGrowthLeg(fx['ADANIGREEN.NS']).pct - 45.9986) < 1e-3, 'vendor growth before');
});

check('ADANIGREEN.NS: a newer vendor quarter (31.12.2026) is not covered and stays empty', () => {
  const next = structuredClone(fx['ADANIGREEN.NS']), ts = next.timeseries;
  ts.revenueQ = [{ value: 5e8 }, ...ts.revenueQ].slice(0, ts.revenueQ.length);
  ts.revenueQEnds = ['2026-12-31', ...ts.revenueQEnds].slice(0, ts.revenueQEnds.length);
  const r = applyFinancialCases(next, { table });
  assert.equal(v(r.snapshot.timeseries.revenueQ[0]), null);
  assert.equal(r.snapshot.timeseries.revenueQ[0].financialMissing.reasonCode, 'period-after-coverage');
});

check('GBM/O.MX: 2025 withheld with the German reason, older years follow, growth and 3-year growth empty', () => {
  const c = byId('gbm-2025-12-31-annualRev-w13');
  assert.equal(c.replacementValue, null);
  const raw = fx['GBM/O.MX'];
  assert.equal(v(raw.annual.annualRev[0]), c.expectedBadValue * raw.meta.fxRateApplied, 'exact stored vendor value');
  assert.equal(c.expectedBadValue, (1805 + 1969) * 1e6);
  assert.equal(v(raw.annual.annualRev[1]) / raw.meta.fxRateApplied, (1256 + 460 + 114) * 1e6, '2024 includes Otros');
  const { s } = shown('GBM/O.MX');
  assert.deepEqual(s.annual.annualRev.map(v), [null, null, null, null]);
  assert.match(s.annual.annualRev[0].financialCorrection.reason, /mischt zwei Definitionen/);
  assert.equal(s.annual.annualRev[0].financialCorrection.replacementNativeValue, null);
  assert.equal(revGrowthLeg(s).pct, null);
  assert.equal(growth3(s), null);
  assert.ok(Math.abs(revGrowthLeg(raw).pct - 106.2295) < 1e-3, 'vendor growth before');
});

check('HACBY, HACBF, 8359.T: consolidated 経常収益 in all four years; 3-year growth 23.05 % -> 15.54 %', () => {
  for (const t of ['HACBY', 'HACBF', '8359.T']) {
    const raw = fx[t], f = raw.meta.fxRateApplied;
    HACHI.forEach(([p, issuer, vendor], i) => {
      const c = byId(`hacby-${p}-annualRev-w13`);
      assert.equal(c.index, i);
      assert.equal(c.replacementValue, issuer * 1e6, p);
      assert.equal(c.expectedBadValue, vendor * 1e6, p);
      assert.equal(v(raw.annual.annualRev[i]), vendor * 1e6 * f, t + ' ' + p + ': exact stored vendor value');
      assert.equal(/^bestätigt:/.test(c.reason), issuer === vendor, p);
    });
    const { s, events } = shown(t);
    assert.deepEqual(s.annual.annualRev.map((r) => Math.round(v(r) / f / 1e6)), HACHI.map((h) => h[1]), t);
    assert.equal(events.filter((e) => e.status === 'missing' || e.status === 'stale').length, 0, t);
    assert.equal(growth3(s), Math.round((Math.cbrt(305443 / 198009) - 1) * 10000) / 100, t);
    assert.equal(growth3(raw), 23.05, t + ' before');
  }
});

check('SITM, 3HS.DE: the vendor EBITDA margin 22.584 % is withheld; 16.49 % from the SEC figures', () => {
  const ttm = { revenue: 326660 + 569670 - 213375, opInc: -66978 + 4210 + 68742, da: 40189 + 95188 - 28758 };
  assert.ok(Math.abs((ttm.opInc + ttm.da) / ttm.revenue * 100 - 16.486) < 0.001);
  const h = live.metricHolds.find((x) => x.caseId === 'sitm-ebitdaMargins-w13');
  assert.deepEqual([h.ticker, h.listingAliases, h.metric, h.expectedBadValue], ['SITM', ['3HS.DE'], 'ebitdaMargins', 22.584]);
  for (const t of ['SITM', '3HS.DE']) {
    assert.equal(fx[t].metrics.ebitdaMargins.value, 22.584, t + ' vendor value');
    const { s } = shown(t);
    assert.equal(s.metrics.ebitdaMargins.value, null, t);
    assert.match(s.metrics.ebitdaMargins.financialMissing.reason, /16,5 %/, t);
  }
  // a different vendor value is shown again (the hold names one exact value)
  const moved = structuredClone(fx.SITM); moved.metrics.ebitdaMargins.value = 20.1;
  assert.equal(applyFinancialCases(moved, { table }).snapshot.metrics.ebitdaMargins.value, 20.1);
});

check('HOG, 1HOG.MI, HOG.VI: the vendor gross margin 19.677 % is withheld; 22.9 % from the SEC figures (motorcycles only)', () => {
  assert.ok(Math.abs(((3603979 + 3145861 - 3213431) - (2741821 + 2304903 - 2320261)) / (3603979 + 3145861 - 3213431) * 100 - 22.90) < 0.005);
  const h = live.metricHolds.find((x) => x.caseId === 'hog-grossMargin-w13');
  assert.deepEqual([h.ticker, h.listingAliases, h.metric, h.expectedBadValue], ['HOG', ['1HOG.MI', 'HOG.VI'], 'grossMargin', 19.677]);
  for (const t of ['HOG', '1HOG.MI', 'HOG.VI']) {
    assert.equal(fx[t].metrics.grossMargin.value, 19.677, t + ' vendor value');
    const { s } = shown(t);
    assert.equal(s.metrics.grossMargin.value, null, t);
    assert.match(s.metrics.grossMargin.financialMissing.reason, /22,9 %/, t);
    assert.equal(require('../src/scoring/router.js').gpClass(s), 'real', t + ': routing rests on annualGP, unchanged');
  }
  const moved = structuredClone(fx.HOG); moved.metrics.grossMargin.value = 21.0;
  assert.equal(applyFinancialCases(moved, { table }).snapshot.metrics.grossMargin.value, 21.0);
  // the gate itself: a metric outside METRIC_HOLDS is refused at validation
  const bad = structuredClone(live); bad.metricHolds = [...bad.metricHolds, { ...h, caseId: 'x-w13-gate', ticker: 'ZZZ', listingAliases: [], metric: 'operatingMargin' }];
  assert.throws(() => validateTable(bad), /Invalid metric hold/);
});

check('MFEB.MI and aliases: the vendor EBITDA margin 7.962 % is withheld; 19.4 % by the company definition', () => {
  assert.ok(Math.abs((866.9 + 716.8 - 374.1) / (4031.1 + 4136.4 - 1939.1) * 100 - 19.42) < 0.005);
  const h = live.metricHolds.find((x) => x.caseId === 'mfe-ebitdaMargins-w13');
  assert.deepEqual([h.ticker, h.listingAliases, h.metric], ['MFEB.MI', ['MFEA.MI', 'MFEA.MC', 'MFE2.VI', 'T0J2.DE'], 'ebitdaMargins']);
  for (const t of ['MFEB.MI', 'MFEA.MI', 'MFEA.MC', 'MFE2.VI', 'T0J2.DE']) {
    assert.equal(fx[t].metrics.ebitdaMargins.value, h.expectedBadValue, t + ' exact stored vendor value');
    const { s } = shown(t);
    assert.equal(s.metrics.ebitdaMargins.value, null, t);
    assert.match(s.metrics.ebitdaMargins.financialMissing.reason, /19,4 %/, t);
  }
});

check('only these issuers: an unrelated snapshot is unchanged by the four entries', () => {
  for (const t of ['SITM', 'ADANIGREEN.NS']) {
    const other = structuredClone(fx[t]); other.meta = { ...other.meta, ticker: 'OTHER.X' };
    assert.equal(JSON.stringify(applyFinancialCases(other, { table }).snapshot), JSON.stringify(other));
  }
});

check('live files unchanged', () => assert.deepEqual(LIVE.map(sha), before));

console.log(`hand-table-w13-20261219: ${passed} passed, ${failed} failed${PROVE_RED ? ' (prove-red: table without the W13 entries)' : ''}`);
process.exitCode = failed ? 1 : 0;
