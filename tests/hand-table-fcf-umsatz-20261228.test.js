'use strict';
// 28.12.2026: four FCF margins stood on a trailing revenue the filings refute for the same twelve months, currency and definition:
// PARADEEP.NS (-34.1 % instead of -17.5), AAUC (+17.2 % instead of -16.1), JAN (15.2 % instead of 18.3) and HL (29.2 % on a sum that
// kept the sold mine's revenue of the whole year 2025; its P/S and EV/Sales divide by the same sum). They stay empty with one German
// sentence; no computed margin is entered. PARADEEP.NS and AAUC until a person removes the row (reviewHolds), JAN and HL while the period and the
// refuted sum are the same (configs/refuted-figures.json, applied by the overlay on the way into the packets).

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fcf-umsatz-'));
const main = path.join(tmp, 'main'), small = path.join(tmp, 'small');
for (const dir of [main, small]) fs.mkdirSync(dir);
process.env.RUN_DATE_UTC = '2026-12-26';
process.env.FINDASH_SNAPSHOTS_DIR = main;
process.env.FINDASH_SMALLCAP_SNAPSHOTS_DIR = small;
process.env.FCF_TTM_SEC_STORE = path.join(tmp, 'sec.json');
process.env.FCF_TTM_VENDOR_STORE = path.join(tmp, 'vendor.json');
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const H = require('../lib/financial-known-cases.js');
const R = require('../lib/refuted-figures.js');
const O = require('../scripts/fcf-ttm-overlay.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { overviewMetric } = require('../src/scoring/overview.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const F = require('../scripts/write-filter-universe.js');
const WRITER = require.resolve('../scripts/write-findash-export.js');
const fixture = require('./fixtures/hand-table-fcf-umsatz-20261228.json');

// shown before the hold: board margin, companion, filter fcf, r40, ps, evs; growth stays
const BEFORE = {
  'PARADEEP.NS': { aliases: ['PARADEEP.BO'], pct: -34.1, companion: 48.7, fcf: -34.1, r40: 1.89, ps: 0.61, evs: 1, g: 35.99 },
  AAUC: { aliases: ['AAUC.TO'], pct: 17.2, companion: 121.5, fcf: 17.18, r40: 62.55, ps: 1.97, evs: 1.91, g: 45.37 },
  JAN: { aliases: [], pct: 15.2, companion: 195.4, fcf: 15.24, r40: undefined, ps: 14.19, evs: 10.56, g: 78.32 },
  HL: { aliases: ['HL.SW', '1HL.MI', 'HCL.DE', 'HLMI.VI'], pct: 29.2, companion: 86.5, fcf: 29.16, r40: 54.11, ps: 4.32, evs: 3.89, g: 24.94 },
};
const TICKERS = Object.keys(BEFORE), RATIOS = new Set(['HL']); // only its P/S and EV/Sales rest on the refuted revenue
const TABLED = new Set(['JAN', 'HL']); // these two stand in the table of refuted revenues, the other two in reviewHolds
const holdOf = t => TABLED.has(t) ? R.rowsFor(t)[0] : H.reviewHold(t);
/** The packet as the daily run leaves it: for JAN and HL after the overlay, with the store row of that day. */
function packet(t, change = () => {}) {
  const s = structuredClone(fixture.snapshots[t]), row = structuredClone(fixture.rows[t]); change(s, row);
  if (!TABLED.has(t)) return s;
  fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify({ byCik: t === 'HL' ? { '0000719413': row } : {} }));
  fs.writeFileSync(process.env.FCF_TTM_VENDOR_STORE, JSON.stringify({ byTicker: t === 'HL' ? {} : { [t]: row } }));
  const dir = path.join(tmp, 'one'), file = path.join(dir, t + '.json'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(s)); O.apply([dir], null, '2026-12-26'); const out = JSON.parse(fs.readFileSync(file, 'utf8')); fs.rmSync(dir, { recursive: true }); return out;
}
function store(t) { for (const dir of [main, small]) fs.writeFileSync(path.join(dir, t + '.json'), JSON.stringify(packet(t))); }
TICKERS.forEach(store);

function writer() { delete require.cache[WRITER]; return require(WRITER); } // fresh each time: it caches what it read of a snapshot
function withoutRow(t, run) {
  const [place, key] = TABLED.has(t) ? [R.TABLE, 'rows'] : [H.table, 'reviewHolds'], rows = place[key], hold = holdOf(t); place[key] = rows.filter(h => h !== hold); store(t);
  try { return run(); } finally { place[key] = rows; store(t); }
}
function boardRow(W, t, flat) {
  const s = prepareSnapshot(packet(t)), leg = revGrowthLeg(s), ov = overviewMetric(s);
  const row = { ticker: t, name: s.meta.name, score: 60, track: 'profitable', lamps: [], revGrowthYoYPct: leg.pct, marketCap: null,
    ...(flat ? { overviewKind: ov.kind, overviewValue: ov.value, overviewCompanion: ov.companion, overviewPeriod: ov.period } : { overview: ov }) };
  return W[flat ? 'mapOverviewRow' : 'mapBoardRow'](row, 0, 'main');
}
const companion = (r, flat) => flat ? r.overviewCompanion : r.overview.companion;
const filterRow = t => F.buildUniverse({ snapshots: [prepareSnapshot(packet(t))], excluded: new Map([[t, ['test']]]), athEntries: {},
  generatedAt: '2026-12-26T12:00:00Z' }).rows[0];
const round = (x, n) => Math.round(x * 10 ** n) / 10 ** n;
function check(t, reason) {
  const W = writer(), b = BEFORE[t];
  for (const flat of [false, true]) {
    const r = boardRow(W, t, flat);
    assert.equal(companion(r, flat), null); assert.equal(r.fcfMarginPct, undefined);
    if (!flat) assert.equal(r.fcfMarginReason, 'implausible');
    assert.equal(r.financialDataReasons.filter(x => x === reason).length, 1, t + ': the sentence stands once');
    assert.equal(round(r.revGrowthYoYPct, 2), b.g, t + ': growth stays');
  }
  const f = filterRow(t), held = RATIOS.has(t);
  assert.deepEqual([f.fcf, f.fp, f.r40, f.ps, f.evs], [undefined, undefined, undefined, held ? undefined : b.ps, held ? undefined : b.evs]);
  assert.equal(f.aus.filter(x => x === reason).length, 1); assert.equal(f.g, b.g);
}

const nums = q => (q.match(/\(?[\d,]*\d(\.\d+)?\)?/g) || []).filter(x => /\d,\d/.test(x) || /\d\.\d\d/.test(x) || /^\d{7,}$/.test(x) || /^\(\d/.test(x))
  .map(x => Number(x.replace(/[(),]/g, '')) * (x.startsWith('(') ? -1 : 1));
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} against ${b}`);

// Every sentence of a reason is a dated finding, a figure of the reports, or a consequence of the hold itself; none speaks of what the vendor or our
// store holds at the moment of reading, because that may have changed since.
function onlyDated(reason) {
  const [first, ...rest] = reason.replace(/(Mio|Mrd)\. /g, '$1.\u00a0').split(/(?<=\.) (?=[A-ZÄÖÜ])/);
  assert.match(first, /nicht gezeigt, weil .*von Hand geprüft werden (muss|müssen)\.$/, 'the lasting reason is the open check');
  for (const s of rest) assert.match(s, /20\d\d|^Die Berichte |^Rule of X .*bleib(t|en) deshalb auch leer\.$/, 'undated: ' + s);
  assert.doesNotMatch(reason, /(^|[^a-zäöüß])(mischt|mischen|stammt|beruht|steckt|steht|liefert|verwendet|nutzt|sonst|hier|weiterhin|derzeit)([^a-zäöüß]|$)/i);
}

test('the quoted filings give another revenue for the same twelve months, and show how the refuted sum arose', () => {
  const q = t => holdOf(t).sources.slice(t === 'HL' ? 1 : 0).map(s => nums(s.quote)), v = fixture.rows;
  for (const t of TICKERS) assert.equal(v[t].end, '2026-09-30');
  { const [rev, ocf6, capex6, ocfY, capexY] = q('PARADEEP.NS'), [, , , h27, h26, y26] = rev, r = v['PARADEEP.NS'], C = 1e7;
    near((y26 - h26 + h27) * C, 239389.5e6, 1e5, 'revenue'); near((ocfY[0] - ocf6[1] + ocf6[0]) * C, r.ocf, 1e5, 'cash flow agrees');
    near(-(capexY[0] - capex6[1] + capex6[0]) * C, r.capex, 1e5, 'outlay agrees'); assert.ok(r.revenue / ((y26 - h26 + h27) * C) < 0.52);
    near((r.ocf - r.capex) / ((y26 - h26 + h27) * C) * 100, -17.5, 0.05, 'margin of the reports'); }
  { const [revY, capexY, ocfY, rev9, capex9, ocf9] = q('AAUC'), r = v.AAUC, ttm = (y, n) => y - n[3] + n[2];
    assert.equal(ttm(revY[0], rev9), 1546300); assert.equal(ttm(revY[1], rev9) * 1000, r.revenue, 'the vendor starts from 2024');
    assert.equal(ttm(ocfY[0], ocf9) * 1000, r.ocf); assert.equal(-ttm(capexY[0], capex9), 438556); assert.equal(r.capex, 28033000);
    near((ttm(ocfY[0], ocf9) + ttm(capexY[0], capex9)) / 1546300 * 100, -16.1, 0.06, 'margin of the reports'); }
  { const [revY, rev9, ocf9, capex9, ocfY, capexY, revTag] = q('JAN'), r = v.JAN; assert.equal(revTag[0], revY[1] * 1000, 'the tagged data has the same reported year');
    assert.equal(revY[1] - rev9[1] + rev9[0], 840850); assert.equal((revY[0] - rev9[1] + rev9[0]) * 1000, r.revenue, 'the vendor starts from pro forma');
    assert.equal(ocfY[0] + (ocf9[0] - ocf9[1]) * 1000, r.ocf); assert.equal(capexY[0] - (capex9[0] - capex9[1]) * 1000, r.capex);
    near((r.ocf - r.capex) / 840850000 * 100, 18.3, 0.05, 'margin of the filings'); }
  { const [first, recast, , cont, fcf] = q('HL'), r = v.HL;
    assert.equal((first[2] - recast[3] + recast[2]) * 1000, r.revenue, 'first filed year, recast nine months'); assert.equal(cont[3] + cont[5], 1503682);
    const mine = first[2] - cont[3] - cont[6]; assert.equal(mine, 319117, 'the mine in the whole year 2025');
    assert.ok(holdOf('HL').reason.includes(`der Umsatz der Mine aus dem ganzen Jahr 2025 (${Math.round(mine / 1000)} Mio. USD)`));
    near((fcf[3] + fcf[5]) / 1503682 * 100, 35.3, 0.05, 'margin of the continuing business');
    near(fixture.snapshots.HL.metrics.revenueTTM.value, r.revenue, 1000, 'P/S and EV/Sales divide by the same sum'); }
  for (const t of ['PARADEEP.NS', 'AAUC', 'JAN']) { // here the quote data is right, so the two ratios are not held
    const s = fixture.snapshots[t], filed = { 'PARADEEP.NS': 239389.5e6, AAUC: 1546300000, JAN: 840850000 }[t];
    near(s.metrics.revenueTTM.value / (s.meta.fxRateApplied || 1) / filed, 1, 0.001, t);
  }
});

test('each reason is one dated sentence form, names no field it does not hold, and is a row of its own', () => {
  for (const t of TICKERS) {
    const h = holdOf(t);
    assert.deepEqual(TABLED.has(t) ? h.fields : h.metrics, RATIOS.has(t) ? ['fcfMarginTTM', 'priceSales', 'enterpriseToRevenue'] : ['fcfMarginTTM']);
    assert.match(h.reason, RATIOS.has(t) ? /^FCF-Marge, P\/S und EV\/Sales werden nicht gezeigt, weil / : /^FCF-Marge wird nicht gezeigt, weil /);
    assert.match(h.reason, /von Hand geprüft werden (muss|müssen)\..*Abrufe?n? (vom|im) .*2026/); assert.doesNotMatch(h.reason, /[–—]/);
    if (TABLED.has(t)) { assert.deepEqual(h.listings, [t, ...BEFORE[t].aliases]); assert.ok(!H.reviewHold(t), 'one place, not two'); continue; }
    assert.deepEqual(h.listingAliases, BEFORE[t].aliases); for (const a of BEFORE[t].aliases) assert.equal(holdOf(a), h);
  }
});

for (const t of TICKERS) test(`${t}: empty with the sentence; red without the row`, () => {
  const { reason } = holdOf(t), b = BEFORE[t]; check(t, reason);
  withoutRow(t, () => {
    const r = boardRow(writer(), t, false), f = filterRow(t);
    assert.deepEqual([r.fcfMarginPct, round(r.overview.companion, 1), f.fcf, f.r40, f.ps, f.evs], [b.pct, b.companion, b.fcf, b.r40, b.ps, b.evs]);
    assert.throws(() => check(t, reason), assert.AssertionError);
  });
  const once = prepareSnapshot(packet(t)); assert.deepEqual(prepareSnapshot(once), once);
});

test('the vendor delivers other figures tomorrow: the fields wait for the check, and no reason speaks of the present', () => {
  const right = { 'PARADEEP.NS': -17.5, AAUC: -16.1 };
  for (const t of TICKERS.filter(x => !TABLED.has(x))) {
    const s = packet(t), m = s.metrics; m.fcfMarginTTM = { ...m.fcfMarginTTM, value: right[t] }; s.meta.fetchedAt = '2027-03-01T10:00:00Z';
    const row = () => F.buildUniverse({ snapshots: [prepareSnapshot(structuredClone(s))], excluded: new Map([[t, ['test']]]), athEntries: {}, generatedAt: '2026-12-29T12:00:00Z' }).rows[0];
    withoutRow(t, () => { const f = row(); assert.equal(prepareSnapshot(structuredClone(s)).metrics.fcfMarginTTM.value, right[t], t + ': the new value has arrived'); });
    const f = row(); assert.equal(f.fcf, undefined, t);
    assert.equal(f.aus.filter(x => x === holdOf(t).reason).length, 1, t); onlyDated(holdOf(t).reason);
  }
});

test('JAN and HL tomorrow: a repaired sum shows the right margin, the refuted sum stays empty', () => {
  const at = (t, revenue, ocf, capex) => F.buildUniverse({ snapshots: [prepareSnapshot(packet(t, (s, row) => { const m = s.metrics; Object.assign(row, { revenue, ocf, capex, fcf: ocf - capex, margin: (ocf - capex) / revenue * 100 });
    if (t === 'HL') { m.revenueTTM = { ...m.revenueTTM, value: revenue }; m.priceSales = { ...m.priceSales, value: 5.2 }; m.enterpriseToRevenue = { ...m.enterpriseToRevenue, value: 4.7 }; } }))],
    excluded: new Map([[t, ['test']]]), athEntries: {}, generatedAt: '2026-12-29T12:00:00Z' }).rows[0];
  const j = fixture.rows.JAN; assert.equal(at('JAN', 840850000, j.ocf, j.capex).fcf, 18.27); assert.equal(at('JAN', 1008026000, j.ocf, j.capex).fcf, undefined);
  let f = at('HL', 1503682000, 530651000, 0); assert.deepEqual([f.fcf, f.ps, f.evs], [35.29, 5.2, 4.7]);
  f = at('HL', 1822799000, 789171000, 257571000); assert.deepEqual([f.fcf, f.ps, f.evs], [undefined, undefined, undefined]);
  for (const t of TABLED) onlyDated(holdOf(t).reason);
});
