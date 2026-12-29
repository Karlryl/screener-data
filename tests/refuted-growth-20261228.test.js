'use strict';
// 28.12.2026: three-year growth between two years that are not on one basis. After a sale the filings and the vendor print the newest three years without
// the business, the fourth stays as first filed. Array Digital showed -66.06 % a year, without the sold wireless business in both years it is +20.6 %.
// Proven is the different scope of the two years; the size of the business in the oldest year is given where a filing prints it. Only such firms stand in `growth` of configs/refuted-figures.json; both year ends and both revenues are the key.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
process.env.RUN_DATE_UTC = '2026-12-30';

const R = require('../lib/refuted-figures.js');
const F = require('../scripts/write-filter-universe.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { report } = require('../scripts/refuted-figures-report.js');
const { table: hand, scopeBreakReason } = require('../lib/financial-known-cases.js');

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
  // One line of the statement on both sides: "Net sales" 28,257 as first filed against 23,156, not the revenue from customers (28,325).
  const oxy = of('OXY'), sales = oxy.sources.map((s) => s.quote).join(' '); for (const v of [oxy.left.middleYear.firstFiled, oxy.left.middleYear.nowFiled]) assert.ok(sales.includes((v / M).toLocaleString('en-US')), 'Occidental ' + v);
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

test('the revenues agree within 0.5 %, not more: 0.4 % is rounding, 0.6 % is another figure', () => {
  const r = of('IP'), at = (n, o) => line(packet('IP', { ...r.newest, revenue: r.newest.revenue * n }, { ...r.oldest, revenue: r.oldest.revenue * o }));
  for (const [n, o] of [[1.004, 1], [0.996, 1], [1, 1.004], [1, 0.996]]) assert.deepEqual(sentences(at(n, o)), [r.reason], `${n} ${o}`);
  for (const [n, o] of [[1.006, 1], [0.994, 1], [1, 1.006], [1, 0.994]]) { const f = at(n, o); assert.equal(f.g3, cagr(r.newest.revenue * n, r.oldest.revenue * o), `${n} ${o}`); assert.deepEqual(sentences(f), []); }
});

test('a damaged or missing table does not load: the check runs on loading, not only here', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refuted-')), lib = path.join(dir, 'lib', 'refuted-figures.js'), config = path.join(dir, 'configs', 'refuted-figures.json');
  fs.mkdirSync(path.dirname(lib)); fs.mkdirSync(path.dirname(config)); fs.copyFileSync(path.join(__dirname, '..', 'lib', 'refuted-figures.js'), lib);
  const load = (text) => () => { if (text === null) fs.rmSync(config, { force: true }); else fs.writeFileSync(config, text); for (const f of [lib, config]) delete require.cache[f]; return require(lib); };
  const changed = (change) => { const c = structuredClone(R.TABLE); change(c); return JSON.stringify(c); };
  try {
    assert.equal(load(changed(() => {}))().TABLE.growth.length, 35, 'the sound table loads from there');
    assert.throws(load(changed((c) => { c.growth.find((x) => x.listings.includes('HON')).left.middleYear.business += 100 * M; })), /refuted-figures hon-wachstum-20261228: .*printed twice/);
    assert.throws(load(changed((c) => { c.growth[0].reason = 'Wachstum fehlt.'; })), /sentence/);
    assert.throws(load('{}'), /iterable/); assert.throws(load(changed(() => {}).slice(0, 5000)), SyntaxError); assert.throws(load(null), /Cannot find module|ENOENT/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('one sentence only: a listing that also has a scopeBreak row in the hand table shows the sentence of its growth row alone', () => {
  const r = of('IP'), other = 'Umsatzwachstum über drei Jahre wird nicht gezeigt, weil eine Probezeile es sagt.';
  const probe = { caseId: 'probe', ticker: 'IP', field: 'annualRev', period: '2023-12-31', periodType: '12M', index: 2, scopeBreak: true, reason: other };
  const bare = prepareSnapshot(packet('IP', r.newest, r.oldest)), row = () => F.buildUniverse({ snapshots: [bare], excluded: new Map([['IP', ['test']]]), athEntries: {}, generatedAt: '2026-12-30T12:00:00Z' }).rows[0];
  hand.cases.push(probe);
  try {
    assert.equal(scopeBreakReason(bare), other, 'the hand table does have a sentence for this packet');
    assert.deepEqual(sentences(row()), [r.reason]);
  } finally { hand.cases.splice(hand.cases.indexOf(probe), 1); }
});

test('who is not proven keeps the figure and stands in growthLooked with the reason', () => {
  const left = R.TABLE.growthLooked.map((l) => l.ticker).sort(); assert.deepEqual(left, ['BKV', 'GRBK', 'LION', 'PAG']);
  for (const t of left) assert.equal(of(t), undefined, t);
  assert.equal(line(packet('PAG', { end: '2025-12-31', revenue: 31808.5 * M }, { end: '2022-12-31', revenue: 27814.8 * M })).g3, 4.57, 'growth by purchase is growth');
});

test('the report: active rows, rows that ended, and firms whose new annual report opens the same question', () => {
  const h = of('HON'), at = (snaps) => report({ snaps: new Map(snaps.map((s) => [s.meta.ticker, s])) }), state = (o) => o.growth.find((g) => g.firm === 'Honeywell').state;
  assert.equal(state(at([])), 'no packets read'); assert.equal(state(at(h.listings.map((t) => packet(t, h.newest, h.oldest)))), 'active');
  assert.equal(state(at(h.listings.map((t) => packet(t, { end: '2026-12-31', revenue: 20 * M }, { end: '2023-12-31', revenue: 33 * M })))), 'ended');
  const zd = (end, old) => packet('ZD', { end, revenue: 1200 * M }, { end: old, revenue: 1364 * M });
  assert.deepEqual(at([zd('2025-12-31', '2022-12-31')]).growthOpen, []);
  const open = at([zd('2026-12-31', '2023-12-31')]).growthOpen; assert.deepEqual(open.map((g) => [g.ticker, g.newest.end, g.oldest.revenue]), [['ZD', '2026-12-31', 1364 * M]]);
});

test('the report: without year ends a row has not ended, the filter just shows no growth; a watched firm without them is named', () => {
  const h = of('HON'), at = (snaps) => report({ snaps: new Map(snaps.map((s) => [s.meta.ticker, s])) }), state = (o) => o.growth.find((g) => g.firm === 'Honeywell').state, none = 'year ends missing, filter shows no growth';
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

test('the report names Markel when its next year arrives and the oldest year is still on the old definition; on the new definition it is silent', () => {
  const r = of('MKL'), at = (s) => report({ snaps: new Map([[s.meta.ticker, s]]) }), later = (oldest) => packet('MKL', { end: '2026-12-31', revenue: 16100 * M }, { end: '2023-12-31', revenue: oldest });
  assert.deepEqual(at(packet('MKL', r.newest, r.oldest)).growthOpen, [], 'today the row itself holds');
  const old = at(later(15803630000)); assert.equal(old.growth.find((g) => g.firm === 'Markel').state, 'ended');
  assert.deepEqual(old.growthOpen.map((g) => [g.firm, g.ticker, g.newest.end, g.oldest.revenue]), [['Markel', 'MKL', '2026-12-31', 15803630000]]); assert.match(old.growthOpen[0].why, /not on the new basis, the newest report prints 14279\.6/);
  assert.deepEqual(at(later(14279576000)).growthOpen, []);
  assert.equal(at(packet('MKL', { end: '2027-12-31', revenue: 16900 * M }, { end: '2024-12-31', revenue: 16620763000 })).growthOpen.length, 1, 'the year after, 2024 on the old definition');
  // It is a line for a person: the filter empties nothing new.
  process.env.RUN_DATE_UTC = '2027-03-01'; try { const f = line(later(15803630000), '2027-03-01T12:00:00Z'); assert.equal(f.g3, 0.62); assert.deepEqual(sentences(f), []); } finally { process.env.RUN_DATE_UTC = '2026-12-30'; }
  // The same check runs on every row with a year printed twice.
  const ip = of('IP').left.middleYear, next = (v) => at(packet('IP', { end: '2026-12-31', revenue: 24000 * M }, { end: ip.end, revenue: v })).growthOpen.length;
  assert.deepEqual([next(ip.firstFiled), next(ip.nowFiled)], [1, 0]);
});

test('the report says what it could not read, and its lists are complete', () => {
  const none = report({ snaps: new Map() }); assert.deepEqual(none.growthOpen, []); assert.equal(none.missing.length, new Set([...rows, ...R.TABLE.growthWatch].map((r) => r.firm)).size);
  const one = report({ snaps: new Map([['1HON.MI', packet('1HON.MI', of('HON').newest, of('HON').oldest)]]) }); assert.ok(!one.missing.includes('Honeywell')); assert.equal(one.growth.find((g) => g.firm === 'Dana').state, 'no packets read');
  const run = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'refuted-figures-report.js'), '--dirs=' + path.join(__dirname, 'no-such-folder')], { encoding: 'utf8' });
  assert.equal(run.status, 1); assert.match(run.stderr, /no packets found/);
  const broken = (change) => { const c = structuredClone(R.TABLE); change(c); return () => R.validate(c); };
  assert.throws(broken((c) => { c.growthReprinted[0].caseId = 'other'; }), /reprinted other: incomplete/); assert.throws(broken((c) => { c.growthReprinted[0].years[0].nowFiled = c.growthReprinted[0].years[0].firstFiled; }), /reprinted/);
  assert.throws(broken((c) => { delete c.growthWatch[0].yearEnd; }), /watch Aptiv: incomplete/); assert.throws(broken((c) => { delete c.growth; }), /iterable/);
});
