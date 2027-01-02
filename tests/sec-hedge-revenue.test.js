'use strict';
// tests/sec-hedge-revenue.test.js: revenue of oil and gas producers before price hedges (lib/sec-hedge-revenue.js) and the growth that reads
// it (lib/growth-revenue.js). Amounts marked "printed" stand in the named filing.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { isProducer, hedgingInside, beforeHedging, withRevenueBeforeHedging } = require('../lib/sec-hedge-revenue.js');
const { growthView, HEDGING_NOT_PROVEN } = require('../lib/growth-revenue.js');
const { readPage } = require('../lib/sec-statement-page.js');
const { officialSnapshot } = require('../lib/official-snapshot.js');
const axes = require('../src/scoring/axes.js');
const { g31Shadow, g31Hinweis, withG31Variant } = require('../lib/g31-recency.js');

const K = '202609|3', plain = (label, value, concept = 'x:Row') => ({ label, concept, values: [value], member: false });
const part = (axis, name, value, concept = 'us-gaap:Revenues') => ({ label: 'Total', concept, values: [value], member: true, axis, part: name });
const page = (rows, more = {}) => ({ title: 'Operations', unit: 1000, currency: 'USD', columns: [K], rows, ...more });
const inside = (rows, revenue, more) => hedgingInside(page(rows, more), K, revenue);

test('the printed rows add up to the revenue: the hedging row is what growth leaves out', () => {
  // EQT, third quarter of 2026, printed: sales, gain on derivatives, pipeline and other, total.
  const rows = [plain('Revenues:', null), plain('Sales of natural gas, NGLs and oil', 1470000), plain('Gain on derivatives', 100000), plain('Pipeline and other', 200000), plain('Total operating revenues', 1770000, 'us-gaap:Revenues'), plain('Production', 100000)];
  assert.deepEqual(inside(rows, 1770e6), { hedging: 100e6, rows: [{ label: 'Gain on derivatives', value: 100e6 }], proof: 'printed-rows-add-up' });
  const loss = [plain('Sales', 1000), plain('Realized loss on commodity derivatives', -300), plain('Unrealized gain on commodity derivatives', 50), plain('Total revenues', 750)];
  assert.equal(inside(loss, 750e3).hedging, -250e3);
});

test('rows below a heading count with the plain rows above the total', () => {
  // EOG tags every product, also the hedges, by product: the page prints them below headings after the statement.
  const rows = [plain('Gains on Asset Dispositions, Net', 242), plain('Total', 8549, 'us-gaap:Revenues'), plain('Lease and Well', 400), part('srt_Product', 'Crude Oil', 6000), part('srt_Product', 'Gains on Mark-to-Market Financial Commodity Derivative Contracts, Net', 105), part('srt_Product', 'Natural Gas', 2202), part('srt_Product', 'Crude Oil', 400, 'us-gaap:CostOfRevenue')];
  assert.deepEqual(inside(rows, 8549e3).hedging, 105e3);
  // Kimbell, year 2024, printed: the hedge below its heading is not named revenue. Outside revenue the same row changes nothing.
  const kimbell = (total) => inside([plain('Total revenues', total, 'us-gaap:Revenues'), part('srt_Product', 'Oil, natural gas and NGL revenues', 304606), part('srt_Product', 'Lease bonus and other income', 6046), part('srt_Product', '(Loss) gain on commodity derivative instruments, net', -1345, 'us-gaap:UnrealizedGainLossOnCommodityContracts')], total * 1e3);
  assert.deepEqual([kimbell(309307).hedging, kimbell(310652).hedging], [-1345e3, 0]);
  // Two headings are two views of the same total, never one sum.
  assert.equal(inside([plain('Total', 100), part('a', 'Oil', 60), part('b', 'Hedging gain', 40)], 100e3).reason, 'revenue-rows-do-not-add-up');
});

test('without proof there is no amount', () => {
  assert.equal(inside([plain('Net sales', 6936, 'us-gaap:Revenues'), plain('Interest', 153)], 6936e3).reason, 'revenue-rows-do-not-add-up');
  assert.equal(inside([plain('Sales', 1), plain('Total', 5)], 9e3).reason, 'revenue-not-on-the-page');
  assert.equal(hedgingInside(page([plain('Total', 5)]), '202509|3', 5e3).reason, 'period-not-on-the-page');
  assert.equal(inside([plain('Oil sales, net of derivative losses', 80), plain('Other', 20), plain('Total', 100)], 100e3).reason, 'sales-and-hedges-in-one-row');
  assert.equal(inside([plain('Oil and gas revenue including hedging gains', 100, 'us-gaap:Revenues')], 100e3).reason, 'sales-and-hedges-in-one-row');
  assert.equal(inside([plain('Total', 100, 'us-gaap:Revenues'), part('a', 'Oil', 60), part('a', 'Hedging gain', 40), part('b', 'North', 70), part('b', 'South', 30)], 100e3).reason, 'two-breakdowns-disagree');
});

test('proven to hold none is an answer of its own', () => {
  assert.deepEqual(inside([plain('Oil sales', 60), plain('Gas sales', 40), plain('Total', 100)], 100e3), { hedging: 0, rows: [], proof: 'printed-rows-add-up' });
  assert.deepEqual(inside([plain('Revenues', 100, 'us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax')], 100e3), { hedging: 0, rows: [], proof: 'revenue-from-contracts-only' });
  assert.deepEqual(inside([plain('Oil sales', 100), plain('Gain on derivatives', 0), plain('Total', 100)], 100e3), { hedging: 0, rows: [], proof: 'printed-rows-add-up' });
  assert.equal(inside([plain('Oil sales', 100), plain('Realized gain on derivatives', 30), plain('Unrealized loss on derivatives', -30), plain('Total', 100)], 100e3).hedging, 0);
  // Costs and operating income add up to revenue too; that proves nothing about hedges.
  assert.equal(inside([plain('Revenue, net', 100), plain('Total costs', 70), plain('Operating income', 30)], 100e3).reason, 'revenue-rows-do-not-add-up');
  assert.equal(inside([plain('Revenue, net', 100), plain('Total costs', 70), plain('Operating income', 30), plain('Revenue of the segment', 100)], 100e3).reason, 'revenue-rows-do-not-add-up');
  // One row with the whole amount is the same figure again, no breakdown.
  assert.equal(inside([plain('Total', 100, 'us-gaap:Revenues'), part('a', 'Energy', 100)], 100e3).reason, 'revenue-rows-do-not-add-up');
  assert.equal(inside([plain('Other', 5), plain('Total costs', 70), plain('Operating income', 30)], 100e3).reason, 'revenue-not-on-the-page');
});

const CELL = { value: 60e3, start: '2025-10-01', end: '2025-12-31', unit: 'USD', concept: 'Revenues', accn: 'Y', form: '10-K', derivation: 'year-minus-9M', hedging: [{ label: 'whole year', value: 50e3 }], proof: 'printed-total',
  parts: [{ start: '2025-01-01', end: '2025-12-31', accn: 'Y', val: 200e3 }, { start: '2025-01-01', end: '2025-09-30', accn: 'N', val: 140e3 }] };
const PAGES = { Y: [page([plain('Sales', 150), plain('Gain on derivatives', 50), plain('Total', 200)], { columns: ['202512|12'] })], N: [page([plain('Sales', 110), plain('Gain on derivatives', 30), plain('Total', 140)], { columns: ['202509|9'] })] };
const from = (pages) => (accn) => pages[accn] || [];

test('a calculated quarter takes the hedging of its parts, not the one of the whole year', () => {
  const cell = beforeHedging(CELL, from(PAGES));
  assert.deepEqual([cell.value, cell.hedging, cell.line, cell.derivation, cell.accn], [40e3, 20e3, '@revenueBeforeHedging', 'year-minus-9M', 'Y']);
  assert.deepEqual(cell.rows.map((r) => [r.accn, r.value, !!r.subtracted]), [['Y', 50e3, false], ['N', 30e3, true]]);
  assert.equal(cell.proof, undefined);
});

test('each missing piece empties the cell with its reason', () => {
  const why = (cell, pages) => beforeHedging(cell, from(pages)).reason;
  assert.equal(why(CELL, { Y: PAGES.Y }), 'hedging:statement-page-not-read');
  assert.equal(why({ value: null, reason: 'total-includes-other-income' }, PAGES), 'total-includes-other-income');
  assert.equal(why(CELL, { ...PAGES, N: [{ ...PAGES.N[0], currency: 'CAD' }] }), 'hedging:page-in-another-currency');
  assert.equal(why(CELL, { ...PAGES, N: [PAGES.N[0], page([plain('Sales', 100), plain('Gain on derivatives', 40), plain('Total', 140)], { columns: ['202509|9'] })] }), 'hedging:two-pages-disagree');
  assert.equal(why({ ...CELL, value: 20e3 }, PAGES), 'hedging:nothing-left-of-revenue');
  assert.equal(why(CELL, { ...PAGES, N: [page([plain('x', 1)], { columns: ['202412|12'] }), page([plain('Net sales', 140)], { columns: ['202509|9'] })] }), 'hedging:revenue-rows-do-not-add-up');
  // A page without the period beside the right one changes nothing.
  assert.equal(beforeHedging(CELL, from({ ...PAGES, Y: [page([plain('x', 1)], { columns: ['202412|12'] }), ...PAGES.Y] })).value, 40e3);
});

test('only producers get the second revenue', () => {
  assert.deepEqual([isProducer('1311'), isProducer(1311), isProducer('2911'), isProducer('6211'), isProducer(null)], [true, true, false, false, false]);
  const firm = { status: 'ok', quarters: [{ end: '2025-12-31', revenue: CELL }], years: [] };
  assert.equal(withRevenueBeforeHedging(firm, '2911', from(PAGES)), firm);
  const held = { ...firm, status: 'withdrawn-by-issuer' };
  assert.equal(withRevenueBeforeHedging(held, '1311', from(PAGES)), held);
  assert.equal(withRevenueBeforeHedging(firm, '1311', from(PAGES)).quarters[0].revenueBeforeHedging.value, 40e3);
  assert.equal(withRevenueBeforeHedging(firm, '1311', from(PAGES)).quarters[0].revenue, CELL);
});

test('the page reader names the heading a row stands below', () => {
  const td = (c, t) => `<td class="${c}">${t}</td>`, html = `<table class="report"><tr><th class="tl"><strong>OPERATIONS - USD ($)<br> $ in Millions</strong></th><th class="th" colspan="1">3 Months Ended</th></tr><tr><th class="th"><div>Sep. 30, 2026</div></th></tr>
<tr>${td('pl', '<a onclick="Show.showAR( this, \'defref_us-gaap_Revenues\', window );">Total</a>')}${td('nump', '100')}</tr>
<tr>${td('pl', '<a onclick="Show.showAR( this, \'defref_srt_ProductAxis=x_HedgeMember\', window );">Hedging gains</a>')}${td('text', '')}</tr>
<tr>${td('pl', '<a onclick="Show.showAR( this, \'defref_us-gaap_Revenues\', window );">Total</a>')}${td('nump', '40')}</tr></table>`;
  const rows = readPage(html).rows;
  assert.deepEqual(rows.map((r) => [r.member, r.part]), [[false, undefined], [true, 'Hedging gains']]);
});

const load = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'official-snapshot', name + '.json'), 'utf8'));
/** A real store record turned into a producer; `hedge` gives the share of hedging in the revenue per row. */
function producer(hedge, sic = '1311') {
  const s = load('statements').air, add = (rows, h) => rows.forEach((r, i) => { r.revenueBeforeHedging = h(i) === null ? { value: null, reason: 'hedging:revenue-rows-do-not-add-up' } : { ...r.revenue, value: r.revenue.value * (1 - h(i)) }; });
  for (const q of s.quarters) for (const l of ['revenue', 'operatingIncome']) q[l].yearAgo = 'unchanged'; // the stored record is older than this mark
  s.sic = sic; if (hedge) { add(s.quarters, hedge); add(s.years, hedge); }
  return officialSnapshot(load('raw').AIR, { statements: s });
}
const BASE = producer(null, '2911').snapshot, close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' against ' + b);

test('growth reads the revenue before price hedges, everything else the reported one', () => {
  const { snapshot, sources, empty } = producer((i) => (i === 0 ? 0.2 : 0)), rq = BASE.timeseries.revenueQ.map((x) => x.value);
  assert.deepEqual(snapshot.timeseries.revenueQ, BASE.timeseries.revenueQ);
  assert.deepEqual(snapshot.metrics, BASE.metrics);
  assert.ok(sources['growthRevenue.revenueQ[0].value'] && !Object.keys(empty).some((p) => p.startsWith('growthRevenue')));
  const yoy = (rq[0] * 0.8) / rq[4] - 1;
  close(axes.revGrowthLevel(snapshot), yoy * 100); close(axes.revQuartalsYoY(snapshot), yoy);
  assert.equal(g31Shadow(snapshot).v1.reason, null);
  close(axes.ruleOfX(snapshot, 2, false), 2 * yoy * 100);
  close(axes.revYoYComponents(snapshot).at(-1), yoy);
  close(axes.revAnnualYoY(snapshot), (BASE.annual.annualRev[0].value * 0.8) / BASE.annual.annualRev[1].value - 1);
  assert.notEqual(axes.revAcceleration(snapshot), axes.revAcceleration(BASE));
  assert.equal(axes.gpGrowth(snapshot), axes.gpGrowth(BASE)); assert.ok(Number.isFinite(axes.marginTrajectory(BASE))); assert.equal(axes.marginTrajectory(snapshot), axes.marginTrajectory(BASE));
  withG31Variant('legacy', () => close(axes.revGrowthLevel(snapshot), yoy * 100));
});

test('a constant share of hedging changes no growth rate', () => {
  const { snapshot } = producer(() => 0.1);
  close(axes.revGrowthLevel(snapshot), axes.revGrowthLevel(BASE));
});

test('the row says that hedges are left out and what the reported revenue gives', () => {
  const hint = g31Hinweis(producer((i) => (i === 0 ? 0.2 : 0)).snapshot), pct = (Math.round(axes.revGrowthLevel(BASE) * 10) / 10).toLocaleString('de-DE', { maximumFractionDigits: 1 });
  assert.deepEqual(hint, { code: 'ohne-preisabsicherung', reason: `Das Umsatzwachstum ist ohne das Ergebnis der Preisabsicherung gerechnet, das diese Firma im Umsatz mitzählt. Mit diesem Ergebnis wären es ${pct} %.` });
  // Nothing to say where no hedge is in either period, where no growth is shown, and for every other record.
  assert.deepEqual([g31Hinweis(producer(() => 0).snapshot), g31Hinweis(producer(null).snapshot), g31Hinweis(BASE)], [null, null, null]);
  // The newest quarter is unproven: the year stands in, and the reported rate of the quarter is not named beside it.
  const { snapshot } = producer((i) => (i === 0 ? null : 0.1)); snapshot.growthRevenue.annualRev = snapshot.annual.annualRev;
  assert.equal(g31Shadow(snapshot).v1.basis, 'year');
  assert.match(g31Hinweis(snapshot).reason, /ohne das Ergebnis der Preisabsicherung/); assert.doesNotMatch(g31Hinweis(snapshot).reason, /wären es/);
});

test('unproven hedging empties growth and says why; the reported figure never steps in', () => {
  for (const s of [producer(() => null), producer(null)]) {
    assert.deepEqual([axes.revGrowthLevel(s.snapshot), axes.revAcceleration(s.snapshot), axes.ruleOfX(s.snapshot), axes.revYoYComponents(s.snapshot)], [null, null, null, []]);
    assert.equal(g31Shadow(s.snapshot).v1.reason, HEDGING_NOT_PROVEN);
    assert.ok(s.empty['growthRevenue.revenueQ[0]'].startsWith('statements:'));
  }
  assert.ok(Number.isFinite(axes.revGrowthLevel(BASE)));
});

test('the second revenue never knows a period the reported line does not', () => {
  const s = load('statements').air; s.sic = '1311';
  for (const r of [...s.quarters, ...s.years]) r.revenueBeforeHedging = { ...r.revenue };
  s.quarters[0].revenue = { value: null, reason: 'not-in-filing' };
  const { snapshot, empty } = officialSnapshot(load('raw').AIR, { statements: s });
  assert.deepEqual([snapshot.growthRevenue.revenueQ[0], empty['growthRevenue.revenueQ[0]']], [null, 'reported-revenue-is-empty']);
});

test('another reporting currency is converted like the reported line, and a series without a row has its reason', () => {
  const s = load('statements').cp; s.sic = '1311';
  for (const r of [...s.quarters, ...s.years]) r.revenueBeforeHedging = { ...r.revenue };
  const cad = officialSnapshot(load('raw').AIR, { statements: s, fx: { rates: load('parts').usdPerUnit } }).snapshot;
  assert.ok(cad.timeseries.revenueQ[0].value > 0); assert.deepEqual(cad.growthRevenue.revenueQ, cad.timeseries.revenueQ);
  const none = load('statements').air; none.sic = '1311'; none.quarters = [];
  const got = officialSnapshot(load('raw').AIR, { statements: none });
  assert.deepEqual(got.snapshot.growthRevenue.revenueQ, []); assert.ok(got.empty['growthRevenue.revenueQ[]']);
});

test('a record without the second revenue is returned itself, and a torn one stops the run', () => {
  assert.equal(growthView(BASE), BASE); assert.equal(growthView(null), null); assert.equal(BASE.growthRevenue, undefined);
  const { snapshot } = producer(() => 0.1), before = JSON.stringify(snapshot), view = growthView(snapshot);
  assert.equal(growthView(snapshot), view); assert.equal(growthView(view), view); assert.equal(JSON.stringify(snapshot), before);
  assert.throws(() => growthView({ ...snapshot, growthRevenue: { ...snapshot.growthRevenue, revenueQ: [] } }), /does not stand beside/);
  // The vendor's snapshot cannot bring the field along.
  assert.equal(officialSnapshot({ ...load('raw').AIR, growthRevenue: { revenueQ: [1], annualRev: [1] } }, { statements: load('statements').air }).snapshot.growthRevenue, undefined);
});
