'use strict';
// 25.12.2026: Yahoo leaves the year-ago quarter out of its series (2,819 rows on that day). It is taken as fiscal year minus the three
// other quarters, and shown only when Yahoo's own growth for the same newest quarter says the same. Cells: ETERNAL.NS, run of 25.12.2026.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Module, createRequire } = require('node:module');
const G = require('../lib/g31-recency.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const { captureSnapshot } = require('../lib/export-provenance.js');
const axes = require('../src/scoring/axes.js');

const c = value => ({ value, currency: 'USD', source: 'yahoo_fts', confidence: 0.9 });
const snap = (change = () => {}) => {
  const s = {
    meta: { ticker: 'ETERNAL.NS', sector: 'Consumer Cyclical', reportingCurrency: 'USD', mostRecentQuarter: '2026-09-30T00:00:00.000Z',
      fetchedAt: '2026-12-22T00:00:00.000Z', asOf: '2026-12-22T00:00:00.000Z', statementPeriods: {} },
    metrics: { revenueGrowthYoY: { value: 77.6, source: 'yahoo_quoteSummary' } },
    timeseries: { revenueQ: [2609795732.4, 2185209277.8, 1869607581.6, 1763974537, 774894606.6].map(c),
      revenueQEnds: ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-06-30'] },
    annual: { annualRev: [5877824807.2, 2188669111.4].map(c), annualRevEnds: ['2026-03-31', '2025-03-31'] },
  };
  change(s); return s;
};
const leg = (change, g = G) => { const v = g.g31Shadow(snap(change)).v1; return [v.basis, v.periodEnd, v.source ?? null]; };
const DERIVED = ['quarter', '2026-09-30', 'derived-year-ago'], OLDER = ['quarter', '2026-06-30', null];
const gapCell = value => s => { s.timeseries.revenueQ.splice(4, 0, value); s.timeseries.revenueQEnds.splice(4, 0, '2025-09-30'); };
// [name, change, expected]; every refusal must leave the older pair in place.
const CASES = [
  ['the missing quarter is computed', undefined, DERIVED],
  ['an empty stored cell is the same gap', gapCell(null), DERIVED],
  ['a zero of the vendor is not a gap', gapCell(c(0)), OLDER],
  ['a cell held by our own check is not a gap', gapCell({ value: null, financialMissing: { reasonCode: 'zero' } }), ['year', '2026-03-31', null]],
  ['Yahoo says something else', s => { s.metrics.revenueGrowthYoY.value = 77.8; }, OLDER],
  ['Yahoo says nothing', s => { delete s.metrics.revenueGrowthYoY; }, OLDER],
  ['Yahoo speaks of another quarter', s => { s.meta.mostRecentQuarter = '2026-06-30'; }, OLDER],
  ['one of the three quarters is missing', s => { s.timeseries.revenueQ[3] = null; }, OLDER],
  ['a corrected fiscal year', s => { s.annual.annualRev[0].financialCorrection = { caseId: 'x' }; }, OLDER],
  ['a half year among the quarters', s => { s.meta.statementPeriods.revenueQ = s.timeseries.revenueQEnds.map((end, i) => ({ end, duration: i === 3 ? '6M' : '3M' })); }, OLDER],
  ['another currency in the fiscal year', s => { s.annual.annualRev[0].currency = 'INR'; }, OLDER],
  ['a lender', s => { s.meta.sector = 'Financial Services'; }, ['year', '2026-03-31', null]],
];
const run = g => CASES.filter(([, change, want]) => JSON.stringify(leg(change, g)) !== JSON.stringify(want)).map(x => x[0]);

test('every case as written', () => { for (const [name, change, want] of CASES) assert.deepEqual(leg(change), want, name); });

test('ETERNAL.NS: 77.6 % to 30.09.2026 instead of 182 % to 30.06.2026, on the score axis too', () => {
  const s = snap(), l = revGrowthLeg(s);
  assert.equal(l.pct.toFixed(1), '77.6');
  assert.deepEqual([l.priorPeriodEnd, l.sourcePeriodEnd, l.sourcePriorPeriodEnd], ['2025-09-30', '2026-09-30', '2025-09-30']);
  assert.equal(axes.revGrowthLevel(s), l.pct);
  const hint = G.g31Hinweis(s);
  assert.equal(hint.code, 'bilanzierungswechsel', 'the checked accounting warning stays in front'); assert.match(hint.reason, /30\.09\.2025 fehlt.*31\.03\.2026 minus die drei anderen Quartale/);
  assert.equal(G.withG31Variant('legacy', () => revGrowthLeg(s).basis), 'year', 'the comparison arm keeps the old formula');
});

test('the evidence cites the five stored cells and its formula gives the shown figure', () => {
  for (const change of [undefined, gapCell(null)]) {
    const e = captureSnapshot(snap(change)), input = e.inputs.map(x => x.normalizedValue);
    assert.equal(e.inputs.length, 5);
    assert.deepEqual(e.inputs.map(x => x.periodEnd), ['2026-09-30', '2026-03-31', '2026-03-31', '2025-12-31', '2025-06-30']);
    assert.equal(new Function('input', 'return ' + e.growthExpression)(input), e.leg.pct);
  }
});

const FILE = path.resolve(__dirname, '../lib/g31-recency.js');
function broken(from, to, check = run) {
  const source = fs.readFileSync(FILE, 'utf8');
  assert.equal(source.split(from).length, 2, 'anchor must hit once: ' + from);
  const m = new Module(FILE, module); m.filename = FILE; m.paths = module.paths; m.require = createRequire(FILE);
  m._compile(source.replace(from, to), FILE);
  return check(m.exports);
}
test('each guard, broken once, turns its case red', () => {
  assert.deepEqual(run(G), []);
  for (const [from, to, name] of [
    ['if (derived) return derived;', '', 'the missing quarter is computed'],
    ['e && Number.isFinite(values[i]) && Math.abs(days(years[y], e)', 'e && values[i] && Math.abs(days(years[y], e)', 'a zero of the vendor is not a gap'],
    ['<= 45 && ownMark(rows[i]))) return null;', '<= 45 && false)) return null;', 'a cell held by our own check is not a gap'],
    ['const DERIVED_TOLERANCE_POINTS = 0.1;', 'const DERIVED_TOLERANCE_POINTS = 1;', 'Yahoo says something else'],
    ['!vendorEnd || Math.abs(days(vendorEnd, end)) > QUARTER_SLACK_DAYS', '!vendorEnd', 'Yahoo speaks of another quarter'],
    ['annualRows[y]].some(ownMark)) return null;', 'annualRows[y]].some(() => false)) return null;', 'a corrected fiscal year'],
    ["if ([0, ...others].some(i => ![null, '3M'].includes(periodDuration(s, 'revenueQ', i, ends[i])))) return null;", '', 'a half year among the quarters'],
    ['if (new Set(marks).size > 1) return null;', '', 'another currency in the fiscal year'],
    ["|| s?.meta?.sector === 'Financial Services') return null;\n  const vendorEnd", ') return null;\n  const vendorEnd', 'a lender'],
  ]) assert.ok(broken(from, to).includes(name), 'stays green without its guard: ' + name);
});

// The other gap: Yahoo's own totals already hold a quarter its series does not have yet (Dell to 30.10.2026).
// Quarters of 100, 110, 120, 130 and a year-ago quarter of 80; the missing one is 460 - 110 - 120 - 130 = 100, growth 25 %.
const late = (change = () => {}) => {
  const s = {
    meta: { ticker: 'TEST', sector: 'Technology', reportingCurrency: 'USD', mostRecentQuarter: '2026-10-30T00:00:00.000Z',
      fetchedAt: '2026-12-22T00:00:00.000Z', asOf: '2026-12-22T00:00:00.000Z', statementPeriods: {} },
    metrics: { revenueGrowthYoY: { value: 25, source: 'yahoo_quoteSummary', asOf: 'a' }, revenueTTM: { value: 460, source: 'yahoo_quoteSummary', asOf: 'a' } },
    timeseries: { revenueQ: [130, 120, 110, 80, 100].map(c), revenueQEnds: ['2026-07-31', '2026-04-30', '2026-01-31', '2025-10-31', '2025-07-31'] },
    annual: { annualRev: [410, 380].map(c), annualRevEnds: ['2026-01-31', '2025-01-31'] },
  };
  change(s); return s;
};
const NEWEST = ['quarter', '2026-10-30', 'derived-newest'], STORED = ['quarter', '2026-07-31', null];
const LATE = [
  ['the newest quarter is computed', undefined, NEWEST],
  ['an empty stored newest cell is the same gap', s => { s.timeseries.revenueQ.unshift(null); s.timeseries.revenueQEnds.unshift('2026-10-31'); }, NEWEST],
  ['a stored newest quarter wins', s => { s.timeseries.revenueQ.unshift(c(96)); s.timeseries.revenueQEnds.unshift('2026-10-31'); }, ['quarter', '2026-10-31', null]],
  ['the newest cell is held by our own check', s => { s.timeseries.revenueQ.unshift({ value: null, financialMissing: { reasonCode: 'zero' } }); s.timeseries.revenueQEnds.unshift('2026-10-31'); }, ['year', '2026-01-31', null]],
  ['Yahoo says something else', s => { s.metrics.revenueGrowthYoY.value = 25.2; }, STORED],
  ['the totals are corrected or computed by us', s => { s.metrics.revenueTTM.source = 'sec'; }, STORED],
  ['growth and totals come from two pulls', s => { s.metrics.revenueTTM.asOf = 'b'; }, STORED],
  ['two quarters are missing', s => { s.meta.mostRecentQuarter = '2027-01-31'; }, STORED],
  ['the year-ago quarter is corrected', s => { s.timeseries.revenueQ[3].financialCorrection = { caseId: 'x' }; }, STORED],
  ['a half year among the quarters', s => { s.meta.statementPeriods.revenueQ = s.timeseries.revenueQEnds.map((end, i) => ({ end, duration: i === 1 ? '6M' : '3M' })); }, STORED],
  ['another currency in one quarter', s => { s.timeseries.revenueQ[1].currency = 'EUR'; }, STORED],
  ['a lender', s => { s.meta.sector = 'Financial Services'; }, STORED],
];
const lateLeg = (change, g = G) => { const x = g.g31Shadow(late(change)).v1; return [x.basis, x.periodEnd, x.source ?? null]; };

test('the newest quarter from the vendor totals: every case as written', () => {
  for (const [name, change, want] of LATE) assert.deepEqual(lateLeg(change), want, name);
  const s = late(), e = captureSnapshot(s);
  assert.equal(revGrowthLeg(s).pct, 25); assert.equal(axes.revGrowthLevel(s), 25);
  assert.equal(G.g31Hinweis(s).code, 'quartal-errechnet'); assert.match(G.g31Hinweis(s).reason, /30\.10\.2026 fehlt.*zwölf Monate minus die drei Quartale/);
  assert.deepEqual(e.inputs.map(x => [x.fieldPath, x.periodType, x.normalizedValue]), [['timeseries.revenueQ.3', 'quarter', 80], ['metrics.revenueTTM', 'ttm', 460],
    ['timeseries.revenueQ.0', 'quarter', 130], ['timeseries.revenueQ.1', 'quarter', 120], ['timeseries.revenueQ.2', 'quarter', 110]]);
  assert.equal(new Function('input', 'return ' + e.growthExpression)(e.inputs.map(x => x.normalizedValue)), 25);
});

test('the newest quarter from the vendor totals: each guard, broken once, turns its case red', () => {
  const red = (from, to) => broken(from, to, g => LATE.filter(([, change, want]) => JSON.stringify(lateLeg(change, g)) !== JSON.stringify(want)).map(x => x[0]));
  for (const [from, to, name] of [
    ['if (newest) return newest;', '', 'the newest quarter is computed'],
    ['Number.isFinite(values[i]) || ownMark(rows[i]))) return null;', 'ownMark(rows[i]))) return null;', 'a stored newest quarter wins'],
    ['Number.isFinite(values[i]) || ownMark(rows[i]))) return null;', 'Number.isFinite(values[i]))) return null;', 'the newest cell is held by our own check'],
    ['const DERIVED_TOLERANCE_POINTS = 0.1;', 'const DERIVED_TOLERANCE_POINTS = 1;', 'Yahoo says something else'],
    ["ttm.source !== 'yahoo_quoteSummary' || ", '', 'the totals are corrected or computed by us'],
    ['vendor.asOf !== ttm.asOf', 'false', 'growth and totals come from two pulls'],
    ['slots.some(i => ownMark(rows[i]) || ', 'slots.some(i => ', 'the year-ago quarter is corrected'],
    ["slots.some(i => ownMark(rows[i]) || ![null, '3M'].includes(periodDuration(s, 'revenueQ', i, ends[i])))", 'slots.some(i => ownMark(rows[i]))', 'a half year among the quarters'],
    ["if (!currenciesMatch(s, 'timeseries', 'revenueQ', slots)) return null;", '', 'another currency in one quarter'],
    ["|| s?.meta?.sector === 'Financial Services') return null;\n  const near", ') return null;\n  const near', 'a lender'],
  ]) assert.ok(red(from, to).includes(name), 'stays green without its guard: ' + name);
});
