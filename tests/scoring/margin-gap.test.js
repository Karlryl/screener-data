'use strict';
// The rule for a missing trailing free cash flow margin (src/scoring/margin-gap.js). All firms here are invented.
process.env.RUN_DATE_UTC = '2026-12-19';
delete process.env.W17_MARGIN_GAP;
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { marginGapOn, yearMargin, marginState, growthRank } = require('../../src/scoring/margin-gap.js');
const { scoreUniverse, produceRankings, MIN_COHORT_N } = require('../../src/scoring/score.js');
const { buildCalibMatrix } = require('../../src/scoring/calibrate.js');
const { overviewMetric } = require('../../src/scoring/overview.js');
const formulas = require('../../src/scoring/formulas/index.js');

const V = (a) => a.map((v) => (v === null ? null : { value: v })), ENDS = ['2025-12-31', '2024-12-31', '2023-12-31', '2022-12-31'];
/** One chip maker: growth g in percent, free cash flow of the newest year as a share of revenue, trailing margin in percent or null. */
function firm(ticker, g, { ttm = 12, fcf = 0.1, ocf = 0.12, opm = 0.2, ends = ENDS, quarter = '2026-09-30', meta = {} } = {}) {
  const r0 = 100 * (1 + g / 100), at = (x) => (x === null ? null : r0 * x);
  return {
    meta: { sector: 'Technology', industry: 'Semiconductors', region: 'US', ticker, name: ticker + ' Corp', ...meta }, marketCap: { value: 5e9 },
    metrics: { revenueTTM: { value: r0 }, revenueGrowthYoY: { value: g }, ...(ttm !== null && { fcfMarginTTM: { value: ttm } }) },
    annual: { annualRev: V([r0, 100, 80, 65]), annualGP: V([r0 * 0.5, 50, 40, 33]), annualOpInc: V([r0 * opm, 90 * opm, 70 * opm, 50 * opm]),
      annualNetIncome: V([r0 * opm, 80 * opm, 60 * opm, 40 * opm]), annualFCF: V([at(fcf), 9, 7, 5]), annualOCF: V([at(ocf), 11, 9, 7]),
      ...(ends && { annualRevEnds: ends, annualFCFEnds: ends }) },
    timeseries: { revenueQ: V([r0 / 3.8, r0 / 4, 24, 23, 22, 21, 20, 19]), opIncQ: V([5, 4.8, 4.5, 4.3, 4.1, 3.9, 3.7, 3.5].map((x) => x * opm * 5)),
      grossProfitQ: V([r0 / 8, r0 / 8, 12, 11.5, 11, 10.5, 10, 9.5]), revenueQEnds: [quarter] },
  };
}
const kind = (o) => marginState(firm('X', 20, o)), why = (o) => kind({ ttm: null, ...o }).reason;
const universe = (n, ...more) => [...Array.from({ length: n }, (_, i) => firm('F' + i, 5 + i * 4, { ttm: 5 + ((i * 7) % 40), fcf: 0.1 })), ...more];
const axis = (rows, t) => rows.find((e) => e.ticker === t)._axes.find((a) => a.key === 'ruleOfX');
const score = (u, marginGap, more = {}) => scoreUniverse(structuredClone(u), formulas, { marginGap, ...more });

test('the margin of a firm: counts, proven negative, refused, year or gap', () => {
  assert.equal(kind({}).kind, 'counts');
  assert.equal(kind({ ttm: -5, fcf: -0.1 }).kind, 'negative');
  assert.equal(kind({ ttm: -5 }).kind, 'refused', 'the trailing margin contradicts the year: not a gap');
  assert.equal(kind({ ttm: null, fcf: -0.1 }).kind, 'negative');
  assert.equal(kind({ ttm: null, fcf: null, ocf: -0.1 }).kind, 'negative', 'investments only reduce it further');
  assert.equal(why({ fcf: null }), 'year-fcf-missing', 'older years with a figure prove nothing');
  const y = kind({ ttm: null });
  assert.deepEqual([y.kind, Math.round(y.margin * 10) / 10, y.periodEnd], ['year', 10, '2025-12-31']);
});

test('a fiscal year stands in only where it is proven, the newest one and not too old', () => {
  assert.equal(why({ ends: null }), 'year-fy-end-missing');
  assert.equal(why({ ends: ENDS.map((e) => (Number(e.slice(0, 4)) - 1) + e.slice(4)) }), 'year-too-old');
  assert.equal(why({ ends: ['2026-12-31', ...ENDS.slice(0, 3)] }), 'year-not-ended');
  assert.equal(why({ quarter: '2026-12-18' }), 'newer-year-without-figures');
  assert.equal(why({ fcf: 1.2, ocf: 1.3 }), 'year-margin-above-100-percent');
  assert.equal(why({ meta: { fcfMarginTTMSuppressed: true } }), 'trailing-margin-beyond-200-percent');
  const burn = firm('X', 20, { ttm: null });
  burn.annual.annualFCF = V([12, -90, 7, 5]); burn.annual.annualOCF = V([14, -80, 9, 7]);
  assert.equal(yearMargin(burn).reason, 'year-margin-fails-the-sign-guard', 'one good year after a burn: the guard of the trailing margin holds here too');
  const s = firm('X', 20, { ttm: null });
  s.annual.annualFCFEnds = ['2025-09-30', ...ENDS.slice(1)];
  assert.equal(yearMargin(s).reason, 'year-fy-end-mismatch', 'free cash flow and revenue of two different years');
});

test('switched off, nothing changes and nothing is added', () => {
  const u = universe(20, firm('GAP', 45, { ttm: null, fcf: null }), firm('YEAR', 45, { ttm: null }));
  const off = scoreUniverse(structuredClone(u), formulas), out = JSON.stringify([off, off.calibration, produceRankings(off)]);
  assert.equal(marginGapOn({}), false);
  assert.equal(marginGapOn({ W17_MARGIN_GAP: '1' }), true);
  assert.doesNotMatch(out, /standIn|settledGrowth|companionNote|CompanionNote/);
  assert.equal(JSON.stringify(score(u, false)), JSON.stringify(off));
  process.env.W17_MARGIN_GAP = '1';
  try { assert.match(JSON.stringify(scoreUniverse(structuredClone(u), formulas)), /standIn/, 'the switch is read where no option is given'); } finally { delete process.env.W17_MARGIN_GAP; }
});

test('a gap takes the growth rank among firms with a settled margin, and nobody is ranked against it', () => {
  const u = universe(20, firm('GAP', 47, { ttm: null, fcf: null })), on = score(u, true), a = axis(on, 'GAP');
  assert.deepEqual(a.note, { standIn: 'growth-rank', reason: 'year-fcf-missing', reference: 'track', firms: 20 });
  assert.equal(Math.round(a.pct), 55, 'growth of 47 percent: above 11 of the 20 (5, 9, ... 45)');
  const alone = score(universe(20), true);
  for (let i = 0; i < 20; i++) assert.equal(axis(on, 'F' + i).pct, axis(alone, 'F' + i).pct, 'F' + i + ' is ranked as if the gap did not exist');
  assert.ok(axis(score(u, false), 'GAP').pct < a.pct, 'before, the missing margin counted as zero');
});

test('a proven negative margin is a settled one, a year margin is not', () => {
  const burn = (i, opm) => firm('N' + i, 6 + i * 4, { ttm: -8, fcf: -0.1, ocf: 0.05, opm });
  const gap = firm('GAP', 47, { ttm: null, fcf: null });
  assert.equal(axis(score([...universe(16), firm('REFUSED', 60, { ttm: -5 }), gap], true), 'GAP').note.firms, 16, 'a margin that contradicts the years is not settled');
  for (const [opm, reference] of [[0.2, 'track'], [-0.2, 'industry']]) {
    const mixed = axis(score([...universe(8), ...Array.from({ length: 8 }, (_, i) => burn(i, opm)), gap], true), 'GAP');
    assert.deepEqual([mixed.note.reference, mixed.note.firms], [reference, 16]);
  }
  const years = score([...universe(8), ...Array.from({ length: 12 }, (_, i) => firm('Y' + i, 6 + i * 4, { ttm: null })), gap], true), a = axis(years, 'GAP');
  assert.deepEqual([a.pct, a.note], [null, { standIn: null, reason: 'too-few-firms-with-a-settled-margin' }]);
});

test(`fewer than ${MIN_COHORT_N} settled firms: the axis is empty, its weight goes to the others`, () => {
  const gap = firm('GAP', 47, { ttm: null, fcf: null });
  assert.equal(axis(score(universe(MIN_COHORT_N, gap), true), 'GAP').pct !== null, true);
  const rows = score(universe(MIN_COHORT_N - 1, gap), true), row = rows.find((e) => e.ticker === 'GAP');
  assert.equal(axis(rows, 'GAP').pct, null);
  assert.ok(Number.isFinite(row.score) && row.coverageWeight < 1);
  assert.deepEqual(growthRank(5, [1, 9], [1, 9, 7, 3], 3), { pct: 50, firms: 4, reference: 'industry' });
});

test('the margin of the year is added to the growth and named with its end', () => {
  const u = universe(20, firm('YEAR', 45, { ttm: null, fcf: 0.2 }), firm('TTM', 45, { ttm: 20, fcf: 0.2 })), on = score(u, true);
  assert.deepEqual(axis(on, 'YEAR').note, { standIn: 'year-margin', periodEnd: '2025-12-31' });
  assert.equal(axis(on, 'YEAR').pct, axis(on, 'TTM').pct, 'the same margin, once of the year and once trailing');
  assert.equal(axis(on, 'TTM').note, undefined);
  const row = produceRankings(on).full.semiconductors.profitable.find((r) => r.ticker === 'YEAR');
  assert.deepEqual(row.axisBreakdown.find((a) => a.key === 'ruleOfX').note, { standIn: 'year-margin', periodEnd: '2025-12-31' });
});

test('the companion figure shows a proven margin or stays empty, never a stand-in', () => {
  const read = (o) => { const m = overviewMetric(firm('X', 20, o), { marginGap: true }); return [m.companion === null ? null : Math.round(m.companion), m.companionNote]; };
  const growth = Math.round(overviewMetric(firm('X', 20, { ttm: null }), { marginGap: false }).companion);
  assert.deepEqual(read({}), [growth + 12, { margin: 'trailing' }]);
  assert.deepEqual(read({ ttm: null }), [growth + 10, { margin: 'year', periodEnd: '2025-12-31' }]);
  assert.deepEqual(read({ ttm: null, fcf: -0.1 }), [growth, { margin: 'negative-left-out' }]);
  assert.deepEqual(read({ ttm: null, fcf: null }), [null, { margin: null, reason: 'year-fcf-missing' }]);
  assert.deepEqual(read({ ttm: -5 }), [null, { margin: null, reason: 'trailing-margin-contradicts-the-years' }]);
  const none = firm('X', 20, { ttm: null });
  none.annual.annualRev = V([120, null, null, null]); none.timeseries.revenueQ = V([30]);
  assert.deepEqual([overviewMetric(none, { marginGap: true })].map((m) => [m.companion, m.companionNote.reason]), [[null, 'no-comparable-growth']]);
  const out = produceRankings(score(universe(20, firm('GAP', 47, { ttm: null, fcf: null })), true)), flat = out.overview.find((r) => r.ticker === 'GAP');
  assert.deepEqual([flat.overviewCompanion, flat.overviewCompanionNote.margin], [null, null]);
  const nested = out.full.semiconductors.profitable.find((r) => r.ticker === 'GAP').overview;
  assert.deepEqual([nested.companion, nested.companionNote.reason], [null, 'year-fcf-missing']);
  const bio = firm('BIO', 20, { ttm: null, fcf: null });
  assert.equal(overviewMetric(bio, { marginGap: true, specialTrack: 'biotech' }).companionNote.reason, 'year-fcf-missing', 'every kind carries it');
  Object.assign(bio.meta, { sector: 'Healthcare', industry: 'Biotechnology' }); bio.metrics = {}; bio.annual.annualRev = V([0, 0, 0, 0]); bio.timeseries.revenueQ = V([0, 0, 0, 0, 0, 0, 0, 0]);
  const waits = score(universe(20, bio), true).find((e) => e.ticker === 'BIO');
  assert.deepEqual([waits.action, waits.overview.kind, waits.overview.companionNote.reason], ['survival', 'runway-badge', 'no-comparable-growth'], 'also without a score');
});

test('the calibration matrix ranks as the production does', () => {
  const u = universe(20, firm('GAP', 47, { ttm: null, fcf: null }), firm('YEAR', 33, { ttm: null }), ...[0, 1, 2].map((i) => firm('N' + i, 9 + i * 9, { ttm: -8, fcf: -0.1, ocf: 0.05 })), firm('NG', 12, { ttm: null, fcf: null, ocf: 0.05, opm: -0.2 }));
  const on = score(u, true), matrix = buildCalibMatrix(structuredClone(u), formulas, { marginGap: true });
  let n = 0;
  for (const m of Object.values(matrix)) for (const r of m.rows) { assert.equal(r.pct.ruleOfX, axis(on, r.ticker).pct, r.ticker); n++; }
  assert.equal(n, u.length);
});

test('a frozen calibration keeps the reference of its day; one made without the rule stops the run', () => {
  const u = universe(20, firm('GAP', 47, { ttm: null, fcf: null })), first = score(u, true), frozen = JSON.parse(JSON.stringify(first.calibration));
  const grown = score([...u, ...Array.from({ length: 9 }, (_, i) => firm('NEW' + i, 150 + i, { ttm: 30 }))], true, { refCalibration: frozen });
  assert.equal(axis(grown, 'GAP').pct, axis(first, 'GAP').pct);
  const old = JSON.parse(JSON.stringify(score(u, false).calibration));
  assert.throws(() => score(u, true, { refCalibration: old }), /settledGrowth/);
  assert.doesNotThrow(() => score(u, false, { refCalibration: old }));
});

test('the small-cap boards take the rule with their calibration, not by the switch', () => {
  const { scoreSmallcapUniverse } = require('../../src/scoring/run-screener.js'), smallcap = require('../../src/scoring/formulas/smallcap/index.js'), { smallcapRoute } = require('../../src/scoring/smallcap-route.js');
  const small = (s) => ({ ...s, marketCap: { value: 5e8 } }), u = universe(20, firm('GAP', 47, { ttm: null, fcf: null })).map(small);
  const freeze = (marginGap) => ({ calibration: JSON.parse(JSON.stringify(scoreUniverse(structuredClone(u), smallcap, { classify: smallcapRoute, growthBoost: false, marginGap }).calibration)) });
  const note = (reference) => axis(scoreSmallcapUniverse(structuredClone(u), reference), 'GAP').note;
  process.env.W17_MARGIN_GAP = '1';
  try { assert.equal(note(freeze(false)), undefined); } finally { delete process.env.W17_MARGIN_GAP; }
  assert.equal(note(freeze(true)).standIn, 'growth-rank');
});
