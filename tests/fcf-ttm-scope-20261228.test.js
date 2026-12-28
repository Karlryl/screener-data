'use strict';
// 28.12.2026: the trailing revenue (fiscal year + current months - prior-year months) mixes two scopes when a business left the company after
// the annual report. The rule decides by filed facts: prior-year months printed anew, assets of the sold business at year end that only later
// filings show, and none of them left at the period end. IFF and AdaptHealth are the standing counter-examples: a sale is announced, the
// business is still theirs, their figures stay. All figures below are filed ones (USD m), companyfacts of 28.12.2026.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fcf-scope-'));
process.env.FCF_TTM_SEC_STORE = path.join(tmp, 'sec.json');
process.env.FCF_TTM_VENDOR_STORE = path.join(tmp, 'vendor.json');
process.env.RUN_DATE_UTC = '2026-12-26';
process.env.FINDASH_SNAPSHOTS_DIR = path.join(tmp, 'main'); process.env.FINDASH_SMALLCAP_SNAPSHOTS_DIR = path.join(tmp, 'small');
for (const d of [process.env.FINDASH_SNAPSHOTS_DIR, process.env.FINDASH_SMALLCAP_SNAPSHOTS_DIR]) fs.mkdirSync(d);
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const T = require('../lib/fcf-ttm.js');
const O = require('../scripts/fcf-ttm-overlay.js');
const H = require('../lib/financial-known-cases.js');
const F = require('../scripts/write-filter-universe.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { overviewMetric } = require('../src/scoring/overview.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const WRITER = require.resolve('../scripts/write-findash-export.js');
const fixture = require('./fixtures/hand-table-fcf-hon-20261228.json');

const REV = 'RevenueFromContractWithCustomerExcludingAssessedTax', OCF = 'NetCashProvidedByUsedInOperatingActivities',
  CAPEX = 'PaymentsToAcquirePropertyPlantAndEquipment', CUR = 'AssetsOfDisposalGroupIncludingDiscontinuedOperationCurrent',
  NON = 'DisposalGroupIncludingDiscontinuedOperationAssetsNoncurrent';
// Per firm: day of the 10-K and the 10-Q; [prior months first printed, printed last, year, current months] per line; assets [day, value, filed].
const FIRMS = {
  HON: { k: '2026-02-17', q: '2026-10-22', rev: [30582, 14703, 37442, 15004], ocf: [5204, 5204, 6408, 743], capex: [928, 375, 986, 369],
    cur: [['2025-12-31', 0, '2026-02-17'], ['2025-12-31', 8232, '2026-10-22'], ['2026-09-30', 0, '2026-10-22']], non: [['2025-12-31', 11612, '2026-10-22']] },
  ETSY: { k: '2026-02-19', q: '2026-10-28', rev: [2001.865, 1865.488, 2883.501, 1992.059], ocf: [376.29, 376.29, 693.414, 280.986], capex: [45.428, 40.206, 54.664, 24.116],
    cur: [['2025-12-31', 53.822, '2026-10-28'], ['2026-06-30', 450.419, '2026-08-05'], ['2026-09-30', 0, '2026-10-28']], non: [['2025-12-31', 307.226, '2026-10-28']] },
  IFF: { k: '2026-02-27', q: '2026-11-03', rev: [8301, 5838, 10890, 5802], ocf: [532, 532, 850, 820], capex: [406, 406, 594, 449],
    cur: [['2025-12-31', 151, '2026-02-27'], ['2025-12-31', 1704, '2026-11-03'], ['2026-09-30', 5181, '2026-11-03']], non: [['2025-12-31', 3601, '2026-11-03']] },
  AHCO: { k: '2026-02-24', q: '2026-11-03', rev: [2398.568, 1974.014, 3244.857, 2165.828], ocf: [418.587, 418.587, 601.771, 395.613], capex: [278.492, 278.492, 382.388, 392.981],
    cur: [['2025-12-31', 0, '2026-02-24'], ['2025-12-31', 36.354, '2026-11-03'], ['2026-09-30', 177.131, '2026-11-03']], non: [['2025-12-31', 139.911, '2026-11-03']] },
  CALY: { k: '2026-02-27', q: '2026-11-05', rev: [3136.8, 1692.6, 2060.1, 1736.6], ocf: [270.1, 270.1, 334, 272.4], capex: [210.6, 22.9, 31.8, 29.5],
    cur: [['2025-12-31', 4170, '2026-02-27'], ['2025-12-31', 4170, '2026-11-05'], ['2026-09-30', 0, '2026-11-05']] },
};
const M = 1e6;
function facts(firm) {
  const line = ([old, now, year, cur]) => [['2025-01-01', '2025-09-30', old, '2025-10-23', '10-Q'], ['2025-01-01', '2025-09-30', now, firm.q, '10-Q'],
    ['2025-01-01', '2025-12-31', year, firm.k, '10-K'], ['2026-01-01', '2026-09-30', cur, firm.q, '10-Q']]
    .map(([start, end, val, filed, form]) => ({ start, end, val: Math.round(val * M), filed, form }));
  const stock = (rows) => (rows || []).map(([end, val, filed]) => ({ end, val: val * M, filed, form: filed === firm.k ? '10-K' : '10-Q' }));
  const g = { [REV]: line(firm.rev), [OCF]: line(firm.ocf), [CAPEX]: line(firm.capex), [CUR]: stock(firm.cur), [NON]: stock(firm.non) };
  return { facts: { 'us-gaap': Object.fromEntries(Object.entries(g).map(([k, a]) => [k, { units: { USD: a } }])) } };
}
const entry = (t, change = {}) => Object.assign({ tickers: [t], fetchedAt: '2026-12-26' }, T.secTtmFromFacts(facts({ ...FIRMS[t], ...change })));
const twin = (e, o = {}) => ({ ok: true, end: '2026-09-30', ocf: e.ocf, capex: e.capex, revenue: e.revenue, fcf: e.fcf, margin: e.margin, ...o });
const r2 = (x) => Math.round(x * 100) / 100;

test('the state follows from filed facts, not from the announcement of a sale', () => {
  assert.deepEqual(Object.keys(FIRMS).map((t) => { const s = entry(t).scope; return [t, s && s.state]; }),
    [['HON', 'left'], ['ETSY', 'left'], ['IFF', 'inside'], ['AHCO', 'inside'], ['CALY', null]]);
  const hon = entry('HON');
  assert.deepEqual([hon.revenue, hon.scope.gap, hon.scope.capexGap, hon.scope.year, hon.scope.yearEnd].map((x) => (typeof x === 'number' ? x / M : x)), [37743, 15879, 553, 37442, '2025-12-31']);
  assert.equal(entry('HON', { cur: [], non: [] }).scope.state, 'open', 'no assets of a sold business: a person looks, nothing is withheld');
  assert.equal(entry('HON', { rev: [14760, 14703, 37442, 15004] }).scope, null, 'less than 1 % is rounding');
});

test('Honeywell: the margin stays empty although the vendor has the same sum; another revenue does not help, only the next fiscal year ends the hold', () => {
  const hon = entry('HON'), pick = (vendor) => T.chooseFcfMargin({ sec: hon, vendor, newestQuarterEnd: '2026-09-30', today: '2026-12-26' });
  assert.equal(r2(hon.margin), 2.56);
  for (const v of [twin(hon), null, twin(hon, { end: '2026-06-30' }), twin(hon, { ok: false })]) assert.deepEqual([pick(v).value, pick(v).reason], [null, 'sec-mixed-scope']);
  // Yahoo with the revenue of the remaining company: its cash flow would still be the one with Aerospace.
  assert.deepEqual([pick(twin(hon, { revenue: 20246 * M, margin: 4.8 })).value, pick(twin(hon, { revenue: 20246 * M })).reason], [null, 'sec-mixed-scope']);
  assert.equal(pick(twin(hon, { end: '2026-12-31', margin: 11 })).value, null, 'not on the run day yet: a period end in the future is no figure');
  assert.equal(T.chooseFcfMargin({ sec: hon, vendor: twin(hon, { end: '2026-12-31', margin: 11 }), today: '2027-02-20' }).value, 11);
});

test('IFF and AdaptHealth keep every figure; the worst case of Etsy is 4.5 % off, more than two sources usually differ; CALY is not touched (its revenue is on one scope, nothing more is claimed)', () => {
  for (const [t, margin] of [['IFF', 4.62], ['AHCO', 2.38], ['CALY', 14.16]]) {
    const e = entry(t), c = T.chooseFcfMargin({ sec: e, vendor: twin(e), newestQuarterEnd: '2026-09-30', today: '2026-12-26' });
    assert.deepEqual([t, r2(c.value), c.source, T.scopeRefutesMargin(e)], [t, margin, 'sec-ttm', false]);
  }
  assert.equal(T.scopeRefutesMargin(entry('ETSY')), true, 'the rule alone; the checked row keeps it (test on Etsy below)');
});

const HON_CIK = '0000773840', dir = path.join(tmp, 'snaps');
function run(sec, snaps, vendor = {}, day = '2026-12-26') {
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
  fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify({ byCik: sec }));
  fs.writeFileSync(process.env.FCF_TTM_VENDOR_STORE, JSON.stringify({ byTicker: vendor }));
  for (const [t, s] of Object.entries(snaps)) fs.writeFileSync(path.join(dir, t + '.json'), JSON.stringify({ ...s, meta: { ...s.meta, ticker: t } }));
  const counts = O.apply([dir], null, day);
  return { counts, out: Object.fromEntries(Object.keys(snaps).map((t) => [t, JSON.parse(fs.readFileSync(path.join(dir, t + '.json'), 'utf8'))])) };
}
const ratios = (s) => ['fcfMarginTTM', 'priceSales', 'enterpriseToRevenue'].map((k) => (s.metrics[k] ? s.metrics[k].value : undefined));

test('apply empties margin, P/S and EV/Sales of every listing of the firm, and of no stranger', () => {
  const hon = entry('HON'), base = fixture.snapshot, v = twin(hon);
  const stranger = structuredClone(base); stranger.meta.name = 'Another Company';
  const bare = structuredClone(base); bare.annual.annualRev = [null, null, null, null]; // HON2.VI: no annual series and no trailing row
  const { counts, out } = run({ [HON_CIK]: hon }, { HON: base, 'ALD0.DE': base, 'HON2.VI': bare, 'X.DE': stranger }, { HON: v, 'ALD0.DE': v, 'X.DE': v });
  assert.deepEqual(ratios(out.HON), [null, null, null]); for (const t of ['ALD0.DE', 'HON2.VI']) assert.deepEqual(ratios(out[t]), [null, null, null]);
  assert.equal(r2(out['X.DE'].metrics.fcfMarginTTM.value), 2.56); assert.equal(typeof out['X.DE'].metrics.priceSales.value, 'number');
  assert.deepEqual(counts.mixedScope.map((x) => x.split(':')[0]).sort(), ['ALD0.DE', 'HON', 'HON2.VI']);
  const reason = out.HON.metrics.priceSales.financialMissing.reason;
  assert.match(reason, /^FCF-Marge, P\/S und EV\/Sales werden nicht gezeigt, weil der Umsatz der zwölf Monate bis 30\.09\.2026 .*31\.12\.2025/); assert.doesNotMatch(reason, /[–—]/);
});

test('apply again changes nothing; a lifted verdict leaves no sentence behind', () => {
  const hon = entry('HON'), v = { HON: twin(hon) }, first = run({ [HON_CIK]: hon }, { HON: fixture.snapshot }, v).out.HON;
  assert.deepEqual(run({ [HON_CIK]: hon }, { HON: first }, v).out.HON, first);
  const lifted = run({ [HON_CIK]: { ...hon, scope: null } }, { HON: first }, v).out.HON;
  assert.ok(!JSON.stringify(lifted).includes('sec-mixed-scope')); assert.deepEqual(ratios(lifted).slice(1), [undefined, undefined]);
});

test('February: the SEC entry is repaired first, old packets and trailing rows still carry the refuted sum and stay withheld', () => {
  const hon = entry('HON'), YEAR = 20300 * M; // an annual report on one scope, invented
  const next = { ...hon, end: '2026-12-31', revenue: YEAR, ocf: 3000 * M, capex: 500 * M, fcf: 2500 * M, margin: 2500 / 203, scope: null, fetchedAt: '2027-02-18' };
  const refuted = O.refutedSum(hon, next), store = { [HON_CIK]: { ...next, refuted } };
  assert.deepEqual([refuted.revenue, refuted.scope.state], [37743 * M, 'left']);
  assert.equal(O.refutedSum({ ...next, refuted }, next), refuted, 'later reads keep it'); assert.equal(O.refutedSum(entry('IFF'), next), undefined); assert.equal(O.refutedSum(undefined, next), undefined);
  const sib = structuredClone(fixture.snapshot); sib.meta.ticker = 'ALD0.DE';
  const old = run(store, { HON: fixture.snapshot, 'ALD0.DE': sib }, { 'ALD0.DE': twin(hon) }).out;
  assert.deepEqual(ratios(old.HON).slice(1), [null, null]); assert.deepEqual(ratios(old['ALD0.DE']), [null, null, null]);
  // Fresh quote data: the ratios return; the sibling's margin waits while its trailing row is the old sum.
  const fresh = (s) => { const x = structuredClone(s); x.metrics.revenueTTM.value = YEAR; x.metrics.priceSales.value = 3.7; x.metrics.enterpriseToRevenue.value = 4.1; return x; };
  const now = run(store, { HON: fresh(fixture.snapshot), 'ALD0.DE': fresh(sib) }, { 'ALD0.DE': twin(hon) }).out;
  assert.deepEqual(ratios(now.HON).slice(1), [3.7, 4.1]); assert.deepEqual(ratios(now['ALD0.DE']), [null, 3.7, 4.1]);
  assert.ok(now['ALD0.DE'].metrics.fcfMarginTTM.financialMissing.reason.startsWith('FCF-Marge wird nicht gezeigt, weil der Umsatz der zwölf Monate bis 30.09.2026 '));
  // The hold follows the old sum, not the firm: a new revenue close to it keeps its ratios, and after two reports the memory ends.
  const near = { [HON_CIK]: { ...next, revenue: 37000 * M, refuted } }, grown = structuredClone(fixture.snapshot); grown.metrics.revenueTTM.value = 37000 * M;
  assert.equal(typeof ratios(run(near, { HON: grown }).out.HON)[1], 'number'); assert.equal(ratios(run(near, { HON: fixture.snapshot }).out.HON)[1], null);
  assert.equal(typeof ratios(run(store, { HON: fixture.snapshot }, {}, '2027-07-01').out.HON)[1], 'number');
});

test('Etsy: only P/S and EV/Sales are withheld, its margin is checked by hand; IFF loses nothing', () => {
  const at = (t, cik) => { const e = entry(t), s = structuredClone(fixture.snapshot); s.metrics.revenueTTM.value = e.revenue; s.annual.annualRev[0].value = FIRMS[t].rev[2] * M; return run({ [cik]: e }, { [t]: s }, { [t]: twin(e) }); };
  const etsy = at('ETSY', '0001370637').out.ETSY, iff = at('IFF', '0000051253');
  assert.deepEqual([r2(ratios(etsy)[0]), ...ratios(etsy).slice(1)], [18.59, null, null]);
  assert.match(etsy.metrics.priceSales.financialMissing.reason, /^P\/S und EV\/Sales werden nicht gezeigt, weil /);
  assert.deepEqual([r2(ratios(iff.out.IFF)[0]), ...ratios(iff.out.IFF).slice(1)], [4.62, fixture.snapshot.metrics.priceSales.value, fixture.snapshot.metrics.enterpriseToRevenue.value]);
  assert.deepEqual([iff.counts.mixedScope, iff.counts.stillInside], [[], ['IFF']]);
});

test('board, filter, Rule of 40 and Rule of X follow the emptied margin; no old value is kept in the snapshot', () => {
  const rows = H.table.reviewHolds; H.table.reviewHolds = rows.filter((h) => h.ticker !== 'HON'); // the rule alone, without the hand row
  try {
    const hon = entry('HON');
    const show = (sec) => {
      const out = run({ [HON_CIK]: sec }, { HON: fixture.snapshot }, { HON: twin(hon) }).out.HON;
      for (const d of [process.env.FINDASH_SNAPSHOTS_DIR, process.env.FINDASH_SMALLCAP_SNAPSHOTS_DIR]) fs.writeFileSync(path.join(d, 'HON.json'), JSON.stringify(out));
      delete require.cache[WRITER]; const W = require(WRITER), s = prepareSnapshot(out);
      return { f: F.buildUniverse({ snapshots: [s], excluded: new Map([['HON', ['test']]]), athEntries: {}, generatedAt: '2026-12-26T12:00:00Z' }).rows[0], out,
        b: W.mapBoardRow({ ticker: 'HON', name: 'Honeywell', score: 60, track: 'profitable', lamps: [], revGrowthYoYPct: revGrowthLeg(s).pct, marketCap: null, overview: overviewMetric(s) }, 0, 'main') };
    };
    const old = show({ ...hon, scope: null }), now = show(hon), sentence = /^FCF-Marge, P\/S und EV\/Sales werden nicht gezeigt, weil der Umsatz der zwölf Monate/;
    assert.deepEqual([old.f.fcf, old.f.r40, old.f.ps, old.f.evs, old.b.fcfMarginPct, Math.round(old.b.overview.companion * 10) / 10], [2.56, 3.88, 1.97, 2.22, 2.6, 5.6]);
    assert.deepEqual([now.f.fcf, now.f.fp, now.f.fq, now.f.r40, now.f.ps, now.f.evs, now.b.fcfMarginPct, now.b.overview.companion], [...Array(7).fill(undefined), null]);
    assert.equal(now.f.g, old.f.g); assert.equal(now.f.aus.filter((x) => sentence.test(x)).length, 1); assert.equal(now.b.financialDataReasons.filter((x) => sentence.test(x)).length, 1);
    const { fcfMarginTTM, priceSales, enterpriseToRevenue } = now.out.metrics;
    assert.doesNotMatch(JSON.stringify([fcfMarginTTM, priceSales, enterpriseToRevenue, now.out.meta.fcfMarginTTMOld ?? null]), /2\.56|1\.96|2\.21/);
  } finally { H.table.reviewHolds = rows; }
});

test('an entry read before the rule is read once more; until then the count says so', async () => {
  const old = entry('HON'); delete old.scope; old.fetchedAt = '2026-12-25';
  const { counts } = run({ [HON_CIK]: old }, { HON: fixture.snapshot }, { HON: twin(old) });
  assert.deepEqual([counts.scopeUnread, counts.mixedScope], [1, []]);
  const real = global.fetch, contact = process.env.SEC_CONTACT, reads = [];
  global.fetch = async (url) => { if (String(url).includes('/daily-index/')) return { status: 404, ok: false }; reads.push(url); return { status: 200, ok: true, json: async () => facts(FIRMS.HON) }; };
  try {
    process.env.SEC_CONTACT = 'test admin@example.org';
    await O.refreshSec([dir], 5, 1); await O.refreshSec([dir], 5, 1);
    assert.equal(reads.length, 1, 'once, not every day');
    const c = O.apply([dir], null, '2026-12-26');
    assert.deepEqual([c.scopeUnread, c.mixedScope], [0, ['HON: fcfMarginTTM, priceSales, enterpriseToRevenue']]);
    // A later filing on one scope: the read keeps the refuted sum beside the new entry.
    const store = JSON.parse(fs.readFileSync(process.env.FCF_TTM_SEC_STORE, 'utf8')); store.byCik[HON_CIK].fetchedAt = '2026-10-01';
    fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify(store));
    global.fetch = async (url) => (String(url).includes('/daily-index/') ? { status: 404, ok: false } : { status: 200, ok: true, json: async () => facts({ ...FIRMS.HON, rev: [14703, 14703, 19945, 15004] }) });
    await O.refreshSec([dir], 5, 1);
    const e = JSON.parse(fs.readFileSync(process.env.FCF_TTM_SEC_STORE, 'utf8')).byCik[HON_CIK];
    assert.deepEqual([e.scope, e.revenue / M, e.refuted.revenue / M], [null, 20246, 37743]);
  } finally { global.fetch = real; if (contact === undefined) delete process.env.SEC_CONTACT; else process.env.SEC_CONTACT = contact; }
});
