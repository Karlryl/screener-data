'use strict';
// 28.12.2026: three-year growth between two years that are not on one basis. After a sale the filings and the vendor print the newest three years without
// the business, the fourth stays as first filed. Array Digital showed -66.06 % a year, without the sold wireless business in both years it is +20.6 %.
// Proven is the different scope of the two years; the size of the business in the oldest year is given where a filing prints it. Only such firms stand in `growth` of configs/refuted-figures.json; both year ends and both revenues are the key.

const assert = require('node:assert/strict');
const { test } = require('node:test');
process.env.RUN_DATE_UTC = '2026-12-30';

const R = require('../lib/refuted-figures.js');
const F = require('../scripts/write-filter-universe.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { report } = require('../scripts/refuted-figures-report.js');

const M = 1e6, rows = R.TABLE.growth, of = (t) => rows.find((r) => r.listings.includes(t));
const cagr = (a, b) => Math.round((Math.cbrt(a / b) - 1) * 10000) / 100;
/** A packet with four fiscal years, newest first; the two middle years are free. */
const packet = (ticker, newest, oldest, middle = [null, null]) => {
  const y = Number(newest.end.slice(0, 4)), end = (n) => (n === 0 ? newest.end : n === 3 ? oldest.end : `${y - n}${newest.end.slice(4)}`);
  return { meta: { ticker, name: ticker, fetchedAt: '2026-12-26T00:00:00Z' }, metrics: {}, timeseries: {},
    annual: { annualRev: [newest.revenue, ...middle, oldest.revenue].map((value) => ({ value })), annualRevEnds: [0, 1, 2, 3].map(end) } };
};
const line = (s, day = '2026-12-30T12:00:00Z') => F.buildUniverse({ snapshots: [prepareSnapshot(s)], excluded: new Map([[s.meta.ticker, ['test']]]), athEntries: {}, generatedAt: day }).rows[0];
const sentences = (f) => f.aus.filter((x) => /über drei Jahre/.test(x));

test('every row empties the growth of all its listings with its one dated sentence; red without the row', () => {
  for (const r of rows) for (const t of r.listings) {
    const s = packet(t, r.newest, r.oldest, [r.newest.revenue, r.newest.revenue]), f = line(s);
    assert.equal(f.g3, undefined, t); assert.deepEqual(sentences(f), [r.reason], t);
    const all = R.TABLE.growth; R.TABLE.growth = all.filter((x) => x !== r);
    try { const g = line(s); assert.equal(g.g3, cagr(r.newest.revenue, r.oldest.revenue), t); assert.deepEqual(sentences(g), [], t); } finally { R.TABLE.growth = all; }
  }
  assert.equal(rows.length, 35); assert.equal(rows.flatMap((r) => r.listings).length, 63);
});

test('the filings prove it: the sold business stands in the oldest year, and a year printed twice differs by exactly that business', () => {
  assert.doesNotThrow(() => R.validate(R.TABLE));
  for (const r of rows) {
    const digits = (x) => String(x).replace(/\D/g, ''), quotes = digits(r.sources.map((s) => s.quote).join(' ')), printed = (v) => [1, 1e3, 1e5, 1e6].some((u) => quotes.includes(String(v / u)));
    if (r.recast) { assert.ok(quotes.includes('13271')); continue; }
    if (r.left.covers === 'named') continue; // its own test below
    if (!['DD', 'TFX'].includes(r.listings[0]) && !['DD', 'TFX'].some((t) => r.listings.includes(t))) assert.ok(printed(r.left.revenueInOldest), r.firm + ': the amount of the business stands in a quote');
    if (r.left.middleYear && r.left.covers === 'exact') assert.ok(R.near(r.left.middleYear.firstFiled - r.left.middleYear.business, r.left.middleYear.nowFiled, 0.001), r.firm);
    if (r.left.covers === 'segment') { const m = r.left.middleYear, gone = (m.firstFiled - m.nowFiled) / m.business; assert.ok(gone > 0.8 && gone <= 1, `${r.firm}: at least four fifths of the segment left (${gone})`); }
  }
  const dd = of('DD').left, tfx = of('TFX').left; assert.equal(dd.revenueInOldest, (2239 + 2045) * M); assert.equal(tfx.revenueInOldest, 272624000 + 322832000);
  const broken = (t, change) => { const c = structuredClone(R.TABLE), r = c.growth.find((x) => x.listings.includes(t)); change(r, c); return () => R.validate(c); };
  assert.throws(broken('PLUS', (r) => { r.left.revenueInOldest = 0.015 * r.oldest.revenue; }), /more than 2 %/);
  assert.throws(broken('HON', (r) => { r.left.middleYear.business += 100 * M; }), /printed twice/); assert.throws(broken('HON', (r) => { delete r.left; }), /exactly one proof/);
  assert.throws(broken('HON', (r) => { r.oldest.end = '2023-12-31'; }), /three years apart/); assert.throws(broken('HON', (r) => { r.listings.push('IP'); }), /twice/);
  assert.throws(broken('MKL', (r) => { r.recast.oldestRevenue = r.oldest.revenue * 1.01; }), /recast/); assert.throws(broken('LKQ', (r) => { r.reason = 'Wachstum fehlt.'; }), /sentence/);
});

test('different scopes without an amount for the oldest year (Martin Marietta, Ingevity, Owens Corning): five sources, the weight of 2023, no invented figure', () => {
  const named = rows.filter((r) => r.left && r.left.covers === 'named'); assert.deepEqual(named.map((r) => r.listings[0]), ['MLM', 'NGVT', 'OC']);
  for (const r of named) {
    const m = r.left.middleYear, page = (x) => r.sources.find((s) => s.page.includes(x)), de = (v) => (v / M).toLocaleString('de-DE', { minimumFractionDigits: 1 }), en = (v) => (v / M).toLocaleString('en-US');
    for (const x of ['the business left', 'newest year without it', 'oldest year with it, working', 'oldest year as first filed', 'its revenue in 2023']) assert.ok(page(x), `${r.firm}: ${x}`);
    for (const x of ['oldest year with it', 'as first filed']) assert.match(page(x).report, /filed 2023-/, r.firm + ': the report on 2022 itself');
    const first = Number(page('as first filed').quote.match(/[\d,]+\d(\.\d)?/)[0].replace(/,/g, '')); assert.ok(R.near(first * M, r.oldest.revenue, 0.0001), r.firm);
    assert.ok(page('its revenue in 2023').quote.endsWith(en(m.business)), r.firm);
    assert.ok(!('revenueInOldest' in r.left)); assert.match(r.reason, /Für 2022 liegt uns der Umsatz dieses Geschäfts nicht vor, 2023 waren es /);
    assert.deepEqual(r.reason.match(/[\d.]+,\d(?= Mio)/g), [r.oldest.revenue, r.newest.revenue, m.business].map(de), r.firm + ': only the three amounts the filings print');
  }
  const broken = (change) => { const c = structuredClone(R.TABLE); change(c.growth.find((x) => x.listings.includes('NGVT'))); return () => R.validate(c); }, why = /needs five sources and its weight/;
  assert.throws(broken((r) => { r.sources.pop(); }), why); assert.throws(broken((r) => { delete r.left.middleYear; }), why); assert.throws(broken((r) => { r.left.revenueInOldest = 633.8 * M; }), why);
  assert.throws(broken((r) => { r.left.middleYear.nowFiled = r.left.middleYear.firstFiled * 0.99; }), why); assert.throws(broken((r) => { r.left.middleYear.business *= 2; }), why);
});

test('an odd year in between is no reason: growth compares the two ends (Green Brick 2023 corrected, 2022 and 2025 untouched)', () => {
  const f = line(packet('GRBK', { end: '2025-12-31', revenue: 2039994000 }, { end: '2022-12-31', revenue: 1757793000 }, [2061.5 * M, 1749.3 * M]));
  assert.equal(f.g3, 5.09); assert.deepEqual(sentences(f), []);
});

test('both amounts and both years are the key: a restated year, the next annual report and another firm keep their growth', () => {
  const r = of('IP'), later = { end: '2026-12-31', revenue: r.newest.revenue }, day = '2027-02-26T12:00:00Z';
  assert.equal(line(packet('IP', r.newest, { end: r.oldest.end, revenue: 17942 * M })).g3, cagr(r.newest.revenue, 17942 * M), 'the oldest year printed anew without the business');
  assert.equal(line(packet('IP', { end: r.newest.end, revenue: 26000 * M }, r.oldest)).g3, cagr(26000, 21161), 'another newest amount');
  process.env.RUN_DATE_UTC = '2027-02-26';
  try { assert.equal(line(packet('IP', later, { end: '2023-12-31', revenue: r.oldest.revenue }), day).g3, cagr(r.newest.revenue, r.oldest.revenue), 'the very same amounts one year later'); } finally { process.env.RUN_DATE_UTC = '2026-12-30'; }
  assert.equal(line(packet('MAR', r.newest, r.oldest)).g3, 3.75, 'another firm with the same two revenues');
  // CPRI: the filing ends on 28.03.2026, the vendor says 31.03.2026.
  const c = of('CPRI'); assert.equal(line(packet('CPRI', { ...c.newest, end: '2026-03-31' }, { ...c.oldest, end: '2023-03-31' })).g3, undefined);
});

test('who is not proven keeps the figure and stands in growthLooked with the reason', () => {
  const left = R.TABLE.growthLooked.map((l) => l.ticker).sort(); assert.deepEqual(left, ['BKV', 'GRBK', 'LION', 'PAG']);
  for (const t of left) assert.equal(of(t), undefined, t);
  assert.equal(line(packet('PAG', { end: '2025-12-31', revenue: 31808.5 * M }, { end: '2022-12-31', revenue: 27814.8 * M })).g3, 4.57, 'growth by purchase is growth');
});

test('the report: active rows, rows that ended, and firms whose new annual report opens the same question', () => {
  const h = of('HON'), at = (snaps) => report({ sec: {}, vendor: {}, snaps: new Map(snaps.map((s) => [s.meta.ticker, s])), day: '2027-03-01' }), state = (o) => o.growth.find((g) => g.firm === 'Honeywell').state;
  assert.equal(state(at([])), 'no packets read'); assert.equal(state(at(h.listings.map((t) => packet(t, h.newest, h.oldest)))), 'active');
  assert.equal(state(at(h.listings.map((t) => packet(t, { end: '2026-12-31', revenue: 20 * M }, { end: '2023-12-31', revenue: 33 * M })))), 'ended');
  const zd = (end, old) => packet('ZD', { end, revenue: 1200 * M }, { end: old, revenue: 1364 * M });
  assert.deepEqual(at([zd('2025-12-31', '2022-12-31')]).growthOpen, []);
  const open = at([zd('2026-12-31', '2023-12-31')]).growthOpen; assert.deepEqual(open.map((g) => [g.ticker, g.newest.end, g.oldest.revenue]), [['ZD', '2026-12-31', 1364 * M]]);
});

test('Markel: the report names a firm whose oldest year still stands as first filed when the newest year moves on; no figure is emptied for it', () => {
  const at = (ticker, newest, oldest) => report({ sec: {}, vendor: {}, snaps: new Map([[ticker, packet(ticker, newest, oldest)]]), day: '2027-03-01' }).growthOpen, next = { end: '2026-12-31', revenue: 16200 * M };
  const [g, ...more] = at('MKL', next, { end: '2023-12-31', revenue: 15803630000 }); assert.deepEqual([g.firm, g.ticker, g.oldBasis, more.length], ['Markel', 'MKL', true, 0]);
  assert.deepEqual(at('MKL', next, { end: '2023-12-31', revenue: 14279576000 }), [], 'the oldest year is printed anew'); assert.deepEqual(at('MKL', of('MKL').newest, of('MKL').oldest), [], 'the year of the row');
  assert.equal(at('MKL', { end: '2027-12-31', revenue: 17000 * M }, { end: '2024-12-31', revenue: 16620763000 }).length, 1, 'the second year in between');
  assert.equal(at('KMB', next, { end: '2023-12-31', revenue: 20431 * M }).length, 1); assert.deepEqual(at('KMB', next, { end: '2023-12-31', revenue: 17146 * M }), []);
  assert.deepEqual(at('CALY', next, { end: '2023-12-31', revenue: 2133 * M }).map((x) => x.oldBasis), [false], 'no amounts in the row: named as well');
  assert.equal(line(packet('MKL', next, { end: '2023-12-31', revenue: 15803630000 }), '2027-03-01T12:00:00Z').g3 !== null, true);
});

test('the report: without year ends a row has not ended, the filter just shows no growth; a watched firm without them is named', () => {
  const h = of('HON'), at = (snaps) => report({ sec: {}, vendor: {}, day: '2027-03-01', snaps: new Map(snaps.map((s) => [s.meta.ticker, s])) }), state = (o) => o.growth.find((g) => g.firm === 'Honeywell').state, none = 'year ends missing, filter shows no growth';
  const cut = (s, change) => { change(s.annual); return s; }, noList = (a) => { delete a.annualRevEnds; }, noOldest = (a) => { a.annualRevEnds[3] = null; };
  for (const change of [noList, noOldest]) {
    const packets = h.listings.map((t) => cut(packet(t, h.newest, h.oldest), change)); assert.equal(state(at(packets)), none);
    const f = line(packets[0]); assert.equal(f.g3, undefined); assert.ok(!sentences(f).includes(h.reason), 'the filter shows neither the growth nor the sentence of the row');
  }
  const [first, ...rest] = h.listings; assert.ok(rest.length);
  assert.equal(state(at([cut(packet(first, h.newest, h.oldest), noList), ...rest.map((t) => packet(t, h.newest, h.oldest))])), `active for ${rest.join(', ')} only; ${first}: ${none}`);
  const zd = packet('ZD', { end: '2026-12-31', revenue: 1200 * M }, { end: '2023-12-31', revenue: 1364 * M }); assert.ok(!at([zd]).missing.includes('Ziff Davis'));
  const open = at([cut(structuredClone(zd), noList)]); assert.deepEqual(open.growthOpen, []); assert.ok(open.missing.includes('Ziff Davis'), open.missing.join(', '));
});
