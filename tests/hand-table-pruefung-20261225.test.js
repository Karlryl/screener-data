'use strict';
// 25.12.2026: wrong figures found by reading company reports, each confirmed by a second reader. Ratios on wrong vendor earnings, revenue or share
// counts stay empty until the row in configs/financial-known-cases.json is removed; Vusion's year-ago quarter is set to the IFRS figure, and the
// 2022 revenue of Covivio, rents without hotels, is withheld. Break switch: --prove-red (table without these rows).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REV = ['2026-12-25-handtabelle2', '2026-12-25-evsales', '2026-12-26-vinhomes'];
const F = require('../lib/financial-known-cases.js');
if (process.argv.includes('--prove-red')) {
  for (const k of ['reviewHolds', 'cases']) F.table[k] = F.table[k].filter((x) => !REV.includes(x.revision));
  F.table.coverage = F.table.coverage.filter((x) => x.ticker !== 'VU.PA');
}
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { buildUniverse, validateUniverse } = require('../scripts/write-filter-universe.js');
const { g31Shadow } = require('../lib/g31-recency.js');

// A real snapshot (KB Home) under each listing's name.
const base = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'hand-table-zahlen-20261223.json'), 'utf8')).snapshots.KBH;
const row = (ticker) => {
  const s = structuredClone(base); s.meta.ticker = ticker; s.marketCap.regularMarketTime = new Date().toISOString();
  const feed = buildUniverse({ snapshots: [prepareSnapshot(s)], excluded: new Map([[ticker, ['dup-issuer']]]), athEntries: {}, generatedAt: '2026-12-25T10:27:00.000Z' });
  assert.deepEqual(validateUniverse(feed, 1000), []);
  return feed.rows[0];
};
const NO_PE = ['HNGE', 'MCX.BO', 'MCX.NS', '688428.SS', '285A.T'], NO_PS = ['PEXIP.OL', 'PXPHF'];

test('filter: the wrong ratio is empty with one German sentence, every other ratio stays', () => {
  const free = row('KBH');
  assert.ok(free.pe > 0 && free.ps > 0 && free.evs > 0);
  for (const t of NO_PE) {
    const r = row(t);
    assert.deepEqual([r.pe, r.peSt], [undefined, 'unbekannt'], t);
    // Kioxia has older rows of its own: they reject KB Home's figures under its name, so only the P/E is checked there.
    if (t !== '285A.T') assert.deepEqual([r.ps, r.evs], [free.ps, free.evs], t);
    assert.equal(r.aus.filter((a) => /^P\/E wird nicht gezeigt, weil Yahoo /.test(a)).length, 1, t);
  }
  for (const t of NO_PS) {
    const r = row(t);
    assert.deepEqual([r.ps, r.evs, r.pe], [undefined, undefined, free.pe], t);
    assert.equal(r.aus.filter((a) => /^P\/S und EV\/Sales werden nicht gezeigt, weil Yahoo /.test(a)).length, 1, t);
  }
});

// 26.12.2026: bonus shares of August 2026, missing in the vendor's sales ratios and counted twice in one quarter's earnings per share.
test('Vinhomes: both sales ratios, the P/E and the quarterly earnings per share are empty with one sentence', () => {
  const free = row('KBH'), r = row('VHM.VN');
  assert.deepEqual([r.ps, r.evs, r.pe, r.peSt], [undefined, undefined, undefined, 'unbekannt']);
  assert.deepEqual([r.mc, r.g, r.dy], [free.mc, free.g, free.dy]);
  assert.equal(r.aus.filter((a) => /^P\/S, EV\/Sales, P\/E und die Quartalsgewinne je Aktie werden nicht gezeigt, weil Yahoo /.test(a)).length, 1);
  assert.deepEqual(F.reviewHold('VHM.VN').metrics, ['priceSales', 'enterpriseToRevenue', 'pe', 'quarterlyEps']);
});

// EV/Sales on an enterprise value that the annual report refutes; the sister listings of the same firms keep theirs.
test('filter: eight listings with a refuted enterprise value show no EV/Sales, their sister lines do', () => {
  const free = row('KBH');
  for (const t of ['ABBNY', 'BP', 'GFI', 'MT', 'PUK', 'SNN', 'TS', '0013.HK']) {
    const r = row(t);
    assert.deepEqual([r.evs, r.ps, r.pe], [undefined, free.ps, free.pe], t);
    assert.equal(r.aus.filter((a) => /^EV\/Sales wird nicht gezeigt, weil Yahoo /.test(a)).length, 1, t);
  }
  // The field never comes back by itself; a clearly moved vendor value is reported in the log.
  const moved = (ticker, value) => { const s = structuredClone(base); s.meta.ticker = ticker; s.metrics.enterpriseToRevenue = { ...s.metrics.enterpriseToRevenue, value };
    const r = F.applyFinancialCases(s); assert.equal(r.snapshot.metrics.enterpriseToRevenue.value, null); return r.events.filter((e) => e.reasonCode === 'metric-value-changed').length; };
  assert.deepEqual([moved('BP', 2.14), moved('BP', 2.6), moved('BP', 0.7), moved('0013.HK', 2.2), moved('PEXIP.OL', 1)], [0, 0, 1, 1, 0]);
  for (const t of ['ABBN.SW', 'BP.L', 'GFI.JO', 'MT.AS', 'PRU.L', 'SN.L', 'TEN.MI', 'HCM']) assert.equal(row(t).evs, free.evs, t);
});

// Real packets of the daily run of 25.12.2026.
const packets = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'hand-table-pruefung-20261225.json'), 'utf8')).snapshots;
const raw = (ticker) => structuredClone(packets[ticker]);
const growth = (s) => { const g = g31Shadow(s).v1; return [g.periodEnd ?? null, Number.isFinite(g.pct) ? Math.round(g.pct * 10) / 10 : null]; };
const native = (s, box, field) => s[box][field].map((x) => (x?.value == null ? null : Math.round(x.value / s.meta.fxRateApplied / 1e5) / 10));

test('Vusion: growth compares IFRS with IFRS on both listings, and the missing first quarter is filled', () => {
  for (const t of ['VU.PA', 'SRBEF']) {
    assert.deepEqual(growth(raw(t)), ['2026-09-30', 21.8], t + ' as delivered');
    const s = prepareSnapshot(raw(t));
    assert.deepEqual(growth(s), ['2026-09-30', 24.4], t);
    assert.deepEqual(s.timeseries.revenueQEnds.slice(0, 5), ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30'], t);
    assert.deepEqual(native(s, 'timeseries', 'revenueQ').slice(0, 5), [432.6, 531.2, 288.6, 510, 347.8], t);
  }
  const other = raw('VU.PA'); other.meta.ticker = 'OTHER.PA';
  assert.deepEqual(growth(prepareSnapshot(other)), ['2026-09-30', 21.8], 'another firm keeps the vendor cells');
});

test('Vusion: a vendor value nobody has checked is withheld, not shown and not overwritten; so is the quarter after the coverage', () => {
  const moved = raw('VU.PA'), i = moved.timeseries.revenueQEnds.indexOf('2025-09-30');
  moved.timeseries.revenueQ[i] = { ...moved.timeseries.revenueQ[i], value: 350000000 * moved.meta.fxRateApplied };
  const s = prepareSnapshot(moved);
  assert.equal(native(s, 'timeseries', 'revenueQ')[s.timeseries.revenueQEnds.indexOf('2025-09-30')], null);
  const next = raw('VU.PA'), q = next.timeseries;
  q.revenueQ = [{ ...q.revenueQ[0], value: q.revenueQ[0].value * 2 }, ...q.revenueQ]; q.revenueQEnds = ['2026-12-31', ...q.revenueQEnds];
  const p = next.meta.statementPeriods.revenueQ; p.unshift({ ...p[0], end: '2026-12-31' });
  const n = prepareSnapshot(next);
  assert.equal(n.timeseries.revenueQ[n.timeseries.revenueQEnds.indexOf('2026-12-31')].financialMissing.reasonCode, 'period-after-coverage');
});

test('Covivio: 2022 is withheld on both listings, the later years stay', () => {
  for (const t of ['COV.PA', 'COVI.VI']) {
    const s = prepareSnapshot(raw(t));
    assert.deepEqual(native(s, 'annual', 'annualRev'), [1395.9, 1275.5, 1226.5, null], t);
    assert.match(s.annual.annualRev[3].financialCorrection.reason, /^Jahresumsatz fehlt: .*nur die Mieten/, t);
  }
});
