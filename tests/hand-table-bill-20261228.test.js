'use strict';
// 28.12.2026: BILL Holdings deducts card rewards from revenue since 01.07.2026 and prints the prior-year quarter the same way; its fiscal year to
// 30.06.2026 still counts them as selling expense. The trailing revenue of our SEC row and of the vendor took the year on the old rule and the quarters
// on the new one: 1,692 instead of 1,345 m USD, FCF margin 21.0 instead of 26.4 %. No business was sold, so the rule of lib/fcf-ttm.js only warns, and
// every ratio on that revenue stays empty with one German sentence until a person removes the row. Growth compares equal rules and stays.

const assert = require('node:assert/strict');
const { test } = require('node:test');
process.env.RUN_DATE_UTC = '2026-12-26';
const H = require('../lib/financial-known-cases.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const F = require('../scripts/write-filter-universe.js');
const { overviewMetric } = require('../src/scoring/overview.js');
const fixture = require('./fixtures/hand-table-bill-20261228.json');

const SHOWN = { // filter before the row
  BILL: { fcf: 20.99, r40: 33.5, ps: 3.14, evs: 3.3, gm: 84.14 },
  '0M5.DE': { fcf: 20.99, r40: 33.5, ps: 3.15, evs: 3.31, gm: 84.14 },
  '1BILL.MI': { fcf: 20.99, r40: undefined, ps: undefined, evs: undefined, gm: 84.14 },
};
const hold = H.reviewHold('BILL'), pick = (r) => ({ fcf: r.fcf, r40: r.r40, ps: r.ps, evs: r.evs, gm: r.gm });
const packet = (t) => structuredClone(fixture.snapshots[t]);
const row = (s) => F.buildUniverse({ snapshots: [prepareSnapshot(s)], excluded: new Map([[s.meta.ticker, ['test']]]), athEntries: {}, generatedAt: '2026-12-26T12:00:00Z' }).rows[0];
function withoutRow(run) { const rows = H.table.reviewHolds; H.table.reviewHolds = rows.filter((h) => h !== hold); try { return run(); } finally { H.table.reviewHolds = rows; } }
const nums = (i) => hold.sources[i].quote.split(';').map((x) => Number(x.replace(/[$(),\s]/g, '')) * (x.includes('(') ? -1 : 1));

test('the quoted filings give the shown sum when the rules are mixed, and another revenue on one rule', () => {
  const [q1, q2, q3, q4] = nums(0), [now, prior] = nums(2), [first, change, adjusted] = nums(3), e = fixture.sec;
  assert.deepEqual([prior, first + change], [q1, adjusted]); assert.equal(adjusted, q1);
  assert.equal(e.scope.year / 1000 - q1 + now, e.revenue / 1000, 'year as first filed, quarters as adjusted'); assert.equal(-change * 1000, e.scope.gap); assert.equal(e.scope.state, 'open');
  const right = q2 + q3 + q4 + now; assert.equal(right, 1344880);
  const [ocfY, propY, softY] = nums(7), [ocf, ocfP, prop, propP, soft, softP] = nums(8);
  assert.equal((ocfY + ocf - ocfP) * 1000, e.ocf); assert.equal(-(propY + softY + prop + soft - propP - softP) * 1000, e.capex);
  assert.equal(Math.round(e.fcf / right), 264, 'margin of the reports 26.4 %'); assert.equal(Math.round(e.margin * 10), 210);
  const m = fixture.snapshots.BILL.metrics; // the vendor divides by the same sum
  assert.ok(Math.abs(m.revenueTTM.value - e.revenue) < 1000); assert.ok(Math.abs(m.ebitda.value / e.revenue * 100 - m.ebitdaMargins.value) < 0.001);
  const gp = nums(1).reduce((a, b) => a + b) + packet('BILL').timeseries.grossProfitQ[0].value / 1000; assert.equal(Math.round(gp / right * 1000), 762);
  assert.ok(hold.reason.includes('1.692 Mio. USD') && hold.reason.includes('1.345 Mio. USD')); assert.doesNotMatch(hold.reason, /[–—]|verkauft|abgespalten/);
});

for (const t of Object.keys(SHOWN)) test(`${t}: every ratio on the mixed revenue is empty with one sentence, growth stays; red without the row`, () => {
  const r = row(packet(t)), old = withoutRow(() => row(packet(t)));
  assert.deepEqual(pick(old), SHOWN[t]); assert.deepEqual(pick(r), { fcf: undefined, r40: undefined, ps: undefined, evs: undefined, gm: undefined });
  assert.deepEqual([r.g, r.g3], [12.51, 16.02]); assert.deepEqual([old.g, old.g3], [12.51, 16.02]);
  assert.equal(r.aus.filter((x) => x === hold.reason).length, 1); assert.ok(!old.aus.includes(hold.reason));
  const s = prepareSnapshot(packet(t)); assert.equal(s.metrics.ebitdaMargins.value, null); assert.equal(Math.round(overviewMetric(s).companion * 10), 288, 'Rule of X counts growth alone, as for every firm without a margin');
  assert.deepEqual(prepareSnapshot(structuredClone(s)), s, 'a second pass changes nothing');
});

test('the February report still mixes both rules: the row holds whatever the vendor sends, and Billerud (BILL.ST) is another company', () => {
  const s = packet('BILL'); Object.assign(s.metrics, { fcfMarginTTM: { ...s.metrics.fcfMarginTTM, value: 23 }, grossMargin: { ...s.metrics.grossMargin, value: 82 } });
  assert.deepEqual([row(s).fcf, row(structuredClone(s)).gm], [undefined, undefined]);
  assert.deepEqual([H.reviewHold('0M5.DE'), H.reviewHold('1BILL.MI'), H.reviewHold('BILL.ST')], [hold, hold, null]);
});
