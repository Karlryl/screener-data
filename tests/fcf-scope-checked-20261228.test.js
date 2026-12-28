'use strict';
// 28.12.2026: Myers, Middleby and Etsy sold a business in 2026. The rule of lib/fcf-ttm.js would empty their FCF margin, because it only knows
// the worst case; the notes of their reports name the sold business's own figures, and with them the shown margin is less than 2 % off, the usual
// distance between two sources. The check speaks for one period and one set of amounts only. Arcosa (about 3 %), Ziff Davis, Certara (4 to 5 %),
// Honeywell, Aptiv, Hecla, Resideo, Vistance and NeuroPace (11 % and more) were looked at the same way and are further off: no row for them.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fcf-checked-'));
process.env.FCF_TTM_SEC_STORE = path.join(tmp, 'sec.json');
process.env.FCF_TTM_VENDOR_STORE = path.join(tmp, 'vendor.json');
process.env.RUN_DATE_UTC = '2026-12-26';
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const T = require('../lib/fcf-ttm.js');
const O = require('../scripts/fcf-ttm-overlay.js');
const { cases } = require('../configs/fcf-scope-checked.json');

const K = 1000, r2 = (x) => Math.round(x * 100) / 100, by = Object.fromEntries(cases.map((c) => [c.ticker, c]));
const SHOWN = { MYE: 9.48, MIDD: 11.11, ETSY: 18.59 };
/** The SEC entry the row was worked out for, with changes. */
function entry(t, { scope = {}, ...o } = {}) {
  const s = by[t].shown, e = { tickers: [t], fetchedAt: '2026-12-26', ok: true, end: s.end, revenue: s.revenue * K, ocf: s.ocf * K, capex: s.capex * K, ...o };
  return { ...e, fcf: e.ocf - e.capex, margin: (e.ocf - e.capex) / e.revenue * 100, scope: { state: 'left', gap: s.gap * K, capexGap: s.capexGap * K, yearEnd: s.yearEnd, ...scope } };
}
const row = (e, o = {}) => { const v = { ok: true, end: '2026-09-30', ocf: e.ocf, capex: e.capex, revenue: e.revenue, ...o }; return { ...v, fcf: v.ocf - v.capex, margin: (v.ocf - v.capex) / v.revenue * 100 }; };
const packet = (t, name, revenue, quarter = '2026-09-30') => ({ meta: { ticker: t, name }, metrics: { revenueTTM: { value: revenue }, priceSales: { value: 1.5 }, enterpriseToRevenue: { value: 2 } },
  annual: {}, timeseries: { revenueQEnds: [quarter] } });
const dir = path.join(tmp, 'snaps');
function run(t, { e = entry(t), sibling = null, vendor = {}, quarter, store = {} } = {}) {
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
  fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify({ byCik: { [by[t].cik]: { ...e, ...store } } }));
  fs.writeFileSync(process.env.FCF_TTM_VENDOR_STORE, JSON.stringify({ byTicker: vendor }));
  const names = sibling ? [t, sibling] : [t], shown = by[t].shown.revenue * K;
  for (const x of names) fs.writeFileSync(path.join(dir, x + '.json'), JSON.stringify(packet(x, t + ' Inc.', shown, quarter)));
  const counts = O.apply([dir], null, '2026-12-26');
  return { counts, ...Object.fromEntries(names.map((x) => { const m = JSON.parse(fs.readFileSync(path.join(dir, x + '.json'), 'utf8')).metrics;
    return [x, { fcf: m.fcfMarginTTM.value === null ? null : r2(m.fcfMarginTTM.value), ps: m.priceSales.value, evs: m.enterpriseToRevenue.value, why: (m.fcfMarginTTM.financialMissing || {}).caseId }]; })) };
}
const EMPTY = { fcf: null, ps: null, evs: null, why: 'sec-mixed-scope' };

test('the table adds up: quarters, both prints of the prior year, and a right margin within 2 % of the shown one', () => {
  assert.deepEqual(cases.map((c) => c.ticker), ['MYE', 'MIDD', 'ETSY']);
  for (const c of cases) {
    const s = c.shown, sum = (k) => c.quarters.reduce((a, q) => a + q[k], 0);
    assert.deepEqual([c.quarters.length, sum('revenue'), sum('yearBefore')], [3, c.soldRevenue.months, s.gap], c.ticker);
    const right = (s.ocf - (s.capex - s.capexGap + c.soldCapex.year + c.soldCapex.months)) / (s.revenue - s.gap + c.soldRevenue.year + c.soldRevenue.months) * 100;
    const shown = (s.ocf - s.capex) / s.revenue * 100;
    assert.deepEqual([r2(right), r2(shown)], [c.rightMarginPct, SHOWN[c.ticker]], c.ticker);
    assert.ok(Math.abs(shown - right) <= 0.02 * right, c.ticker);
    for (const q of c.quarters) assert.match(q.filing, /^\d{10}-\d{2}-\d{6}$/); assert.ok(c.source && c.secondCheck);
  }
});

test('the sold business is subtracted once: a year that left it out already must bring its own revenue back', () => {
  // Rest of the fiscal year after nine months, against an average quarter of those months. Middleby's year held no Residential Kitchen any more (0.35).
  const rest = (year, first) => (year - first) / (first / 3);
  for (const c of cases) {
    const { year, monthsFirstPrint: first } = c.yearCheck, whole = rest(year, first) >= 0.8;
    assert.equal(c.soldRevenue.year === 0, whole, c.ticker); assert.ok(rest(year + c.soldRevenue.year, first) >= 0.8, c.ticker);
    const recast = first - c.shown.gap; assert.ok(c.shown.revenue - year + recast > 0 && recast > 0, c.ticker);
  }
  assert.deepEqual(cases.map((c) => c.soldRevenue.year > 0), [false, true, false]);
});

test('row valid: the margin stays, P/S and EV/Sales are still withheld; without the row all three are empty', () => {
  for (const t of Object.keys(SHOWN)) {
    const e = entry(t), v = { [t]: row(e) }, got = run(t, { vendor: v });
    assert.deepEqual(got[t], { fcf: SHOWN[t], ps: null, evs: null, why: undefined }, t); assert.deepEqual(got.counts.scopeChecked, [t]);
    assert.equal(run(t)[t].fcf, SHOWN[t], t + ' without a trailing row');
    assert.equal(run(t, { vendor: { [t]: row(e, { end: '2026-06-30', revenue: e.revenue * 1.02 }) } })[t].fcf, SHOWN[t], t + ': an older row is not shown');
    assert.equal(T.scopeRefutesMargin(e), true, t + ': the rule alone');
  }
});

test('new quarter: the row is void by itself', () => {
  for (const t of Object.keys(SHOWN)) {
    const e = entry(t), next = entry(t, { end: '2026-12-31' });
    assert.equal(T.checkedScope(by[t].cik, next), null); assert.equal(T.checkedScope(by[t].cik, entry(t, { scope: { yearEnd: '2026-12-31' } })), null);
    assert.deepEqual(run(t, { e: next })[t], EMPTY, t);
    assert.deepEqual(run(t, { vendor: { [t]: row(e) }, quarter: '2026-12-31' })[t], EMPTY, t + ': the packet has a newer quarter, the SEC entry not yet');
  }
});

test('another revenue, cash flow or outlay, filed or in the trailing row: the row is void', () => {
  for (const t of Object.keys(SHOWN)) {
    const e = entry(t);
    for (const k of ['revenue', 'ocf', 'capex']) {
      assert.deepEqual(run(t, { e: entry(t, { [k]: e[k] + K }) })[t], EMPTY, `${t} filed ${k}`);
      assert.deepEqual(run(t, { vendor: { [t]: row(e, { [k]: e[k] * 1.01 }) } })[t], EMPTY, `${t} row ${k}`);
    }
    for (const k of ['gap', 'capexGap']) assert.equal(T.checkedScope(by[t].cik, entry(t, { scope: { [k]: e.scope[k] + K } })), null);
    assert.equal(T.checkedScope('0000773840', e), null, 'another company');
  }
});

test('a foreign listing keeps the margin only while its trailing row is the checked sum', () => {
  const e = entry('MIDD'), listing = (v) => run('MIDD', { sibling: 'MBY.DE', vendor: { MIDD: row(e), ...(v ? { 'MBY.DE': v } : {}) } })['MBY.DE'];
  assert.deepEqual(listing(row(e)), { fcf: 11.11, ps: null, evs: null, why: undefined });
  // Yahoo with the revenue of the remaining company would show 14.89 %: the cash flow of the whole one over a part of it.
  for (const v of [row(e, { revenue: 2500449 * K }), row(e, { end: '2026-06-30', revenue: 3700000 * K }), null]) assert.deepEqual(listing(v), EMPTY);
});

test('a row cannot keep a margin that is more than 2 % off', () => {
  // Certara by its reports: 12.09 shown, 12.67 right (Veristat until its sale, 20,332 in 2026).
  const cert = { ok: true, revenue: 425760 * K, ocf: 81229 * K, capex: 29748 * K, margin: 51481 / 4257.6, scope: { state: 'left', gap: 39848 * K, capexGap: 0 } };
  assert.equal(T.scopeRefutesMargin({ ...cert, scopeChecked: { soldRevenue: { year: 0, months: 20332 }, soldCapex: { year: 0, months: 0 } } }), true);
  const e = entry('MYE'), c = { ...by.MYE, soldRevenue: { year: 0, months: 0 } };
  assert.equal(T.scopeRefutesMargin({ ...e, scopeChecked: by.MYE }), false);
  assert.equal(T.scopeRefutesMargin({ ...e, scopeChecked: c }), true);
});
