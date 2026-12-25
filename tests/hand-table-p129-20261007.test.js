'use strict';
// P129: real frozen 06.10 packets, independent expected cells, and one missing-row mutation per entry.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { applyFinancialCases, financialReasons, validateTable, table } = require('../lib/financial-known-cases.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const fixtures = require('./fixtures/financial-known-cases.json').snapshots;
const root = path.resolve(__dirname, '..');
const value = row => typeof row === 'number' ? row : row?.value;
const hash = x => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const live = ['configs/financial-known-cases.json', 'tests/fixtures/financial-known-cases.json', 'lib/financial-known-cases.js'];
const liveHashes = () => live.map(f => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex'));
const beforeHashes = liveHashes();
const cells = [
  ['MAD.AX', '2023-06-30', 0, 172844000, null],
  ['AJBU.SI', '2021-03-31', 0, 67570000, null],
  ['1ANE.MI', '2022-09-30', 0, 1133660000, null],
  ['AIAI', '2025-12-31', 0, 271996000, null, 'annualRev'],
  ['AIAI', '2024-12-31', 1, 23616400000, null, 'annualRev'],
  ['6269.T', '2026-06-30', 0, 225152000000, null],
  ['6269.T', '2026-03-31', 1, 172224000000, null],
  ['6269.T', '2025-12-31', 2, 218333000000, null],
  ['6269.T', '2025-09-30', 3, 197686707200, null],
];
const idFor = ([t, period, , , , field = 'revenueQ']) => `${t.toLowerCase()}-${period}-${field}-p129`;
function without(id) {
  const copy = structuredClone(table);
  copy.cases = copy.cases.filter(c => c.caseId !== id);
  copy.coverage = copy.coverage.map(c => ({ ...c, coversThrough: copy.cases
    .filter(r => r.ticker === c.ticker && r.field === c.field).map(r => r.period).sort().at(-1) })).filter(c => c.coversThrough);
  return validateTable(copy);
}
function guard(cell, config) {
  const [ticker, , index, old, replacement, field = 'revenueQ'] = cell;
  const raw = fixtures[ticker], container = field === 'annualRev' ? 'annual' : 'timeseries';
  const out = applyFinancialCases(raw, { table: config }).snapshot;
  const row = out[container][field][index], expected = replacement === null ? null : replacement * raw.meta.fxRateApplied;
  assert.equal(value(row), expected, idFor(cell) + ': corrected cell');
  if (old !== replacement) {
    const c = config.cases.find(c => c.caseId === idFor(cell));
    assert.equal(row.financialCorrection?.caseId, idFor(cell), idFor(cell) + ': own evidence marker');
    assert.equal(row.financialCorrection.reason, c.reason, idFor(cell) + ': own reason');
    assert.ok(financialReasons(out).includes(c.reason));
  }
}

// Explicit CLI proof: P129_RED_CASE selects a memory-only missing-row fault, never a writing test.
if (process.env.P129_RED_CASE) {
  const cell = cells.find(c => idFor(c) === process.env.P129_RED_CASE);
  assert.ok(cell, 'known red-once case');
  try { guard(cell, without(idFor(cell))); } finally { assert.deepEqual(liveHashes(), beforeHashes); }
}

test('P129 manifest pins every cell and preserves all original authority and fixture hashes', () => {
  assert.deepEqual(table.cases.slice(216, 225).map(c => c.caseId), cells.map(idFor));
  for (const [key, count, digest] of [
    ['cases', 216, 'b9e241918e1e8a6f0f62306028abb4fa69f851620f4ffa7a0b3e1eb1dcb4afc7'], // R3 adds only proven CIG-C and CMM.AX alias keys in this prefix.
    ['coverage', 34, '4b09e114c6ef9419097874c60e7e37aa27566bb59fd4c3d4127257b722a2f843'], // R3 adds the same CIG-C aliases to gross-profit coverage.
    ['quarantines', 11, '609406b7d3e5bfd3096867a5c88dae0b937623a70fbc1e5d76e2e4cce9967065'], // 22.10.2026: reasonDate on every hold; TYG re-checked on the FY2025 packet.
    ['periodLabels', 16, '57bb38710653f7db4cfb98a1e1820372f2c628ef22ff4fb5da0637fe44667445'],
  ]) assert.equal(hash(table[key].slice(0, count)), digest, key + ' untouched');
  assert.equal(hash(Object.fromEntries(Object.entries(fixtures).slice(0, 45))),
    '777598d8ca370d980a7c1110c711bc25c40f92ee5dd32cb98c55b73d014c75e0'); // P177 refreshes HL period ends and two CIG-C cells; 22.10.2026 refreshes only TYG (FY2025 packet); 23.10.2026 only the CIG-C opIncQ[0]/[4] fingerprints (with the 1780151ed7 CIG-C packet the prefix hashes to d21d098a...); the full prefix stays pinned.
  assert.equal(table.coverage.length, 109, 'no coverage expansion without a fully verified quarterly series'); // 25.12.2026 adds revenueQ of VU.PA (Vusion on IFRS sales). 22.12.2026 adds revenueQ of 688331.SS (RemeGen: the September pair printed, the two unread quarters of 2026 withheld, tests/hand-table-notierungen-20261222.test.js). 22.12.2026 adds revenueQ of UWMC, CG, TPG and THC and grossProfitQ of THC (tests/hand-table-board-20261222.test.js). 19.12.2026 (W13) adds ADANIGREEN.NS revenueQ through 30.09.2026 (all five vendor quarters cased, tests/hand-table-w13-20261219.test.js). 07.11.2026 adds GUJENERGY.NS revenueQ through 30.06.2026 (two unprinted quarters withheld). 07.11.2026 adds the Talen revenue series (two quarters filed, the March quarter as half year minus Q2, the unread December quarter withheld). 07.11.2026 adds the three Kioxia series, every stored quarter filed or confirmed. 07.11.2026 adds the all-null Bure revenue series (blind review of #112: the next vendor quarter stays held) and four filed revenue series (CHENNPETRO.NS and 601211.SS: every stored quarter filed; 6023.TWO and SDE.TO: the unread 31.12.2025 quarter withheld, tests/hand-table-sdhand4-20261107.test.js). 04.11.2026 (PR 103) adds Delivery Hero (every stored quarter filed or confirmed) and CarMax operating income (all null). 04.11.2026 adds 9 revenue series read twice against the filings (tests/hand-table-zahlen-20261104.test.js); 02.11.2026 adds 22 revenue series, each covered through its last quarter read twice against the filing (tests/hand-table-zahlen-20261102.test.js); P177 adds the verified BYLOT quarterly series; 18.10.2026 the fully verified CDR.WA (three) and 000552.SZ series; P148 (22.10.2026) the all-null MODEC revenue hold, the only series covered without a verified value. 23.10.2026 appends the verified CIG-C opIncQ series as row 43; 24.10.2026 the fully verified 2498.HK and 300277.SZ revenue series as rows 44 and 45, then 603993.SS as row 46; the triage of 24.10.2026 the fully verified 2855.TW revenue and operating-profit series and the 6005.TW revenue series as rows 47 to 49.
  assert.deepEqual(table.coverage[41], { ticker: '6269.T', field: 'revenueQ', coversThrough: '2026-06-30' }, 'P148: MODEC alone carries all-null series authority');
  // CarMax prints no operating line, so the vendor's operating income has no basis there: every later quarter waits for its own row.
  assert.deepEqual(table.coverage.filter(v => table.cases.filter(c => c.ticker === v.ticker && c.field === v.field).every(c => c.replacementValue === null)).map(v => `${v.ticker}|${v.field}`), ['6269.T|revenueQ', 'KMX|opIncQ', 'BURE.ST|revenueQ']); // 07.11.2026: Bure Equity, an investment entity without revenue (tests/hand-table-sdhand4-20261107.test.js)
  assert.equal(table.periodLabels.length, 16, 'GRGD labels stay open; no ineffective live row');
  assert.equal(Object.keys(fixtures).length, 114); // The definition rows of 31.10.2026 append BRBI and GAU; The foreign SEC comparison 30.10.2026 appends AAUC, SGML and NMR; // SEC comparison 30.10.2026 appends eleven real packets; // P177 appends the real frozen BYLOT packet for its five new quarterly cases; 18.10.2026 appends BLSH, CDR.WA, OTGLF and 000552.SZ; the G31 switch appends 000599.SZ (P268); P276 appends KINV-A.ST; 24.10.2026 appends 2498.HK, 300277.SZ, 002379.SZ, EYDAP.AT and MIN.AX, then 603993.SS and INFRAC.SW, then the seven triage packets (UWMC, MPHC.QA, FRNM, ESDS.NS, ROB.WA, 2855.TW, 6005.TW).
  assert.equal(table.cases.slice(216, 225).filter(c => c.periodType === '12M').every(c => c.ticker === 'AIAI' && c.replacementValue === null), true,
    'no annual replacement from the #431 waiting list');
});

for (const cell of cells) test(idFor(cell) + ': source value, reason, fingerprint and independent red-once proof', () => {
  const [ticker, period, index, old, replacement, field = 'revenueQ'] = cell;
  const c = table.cases.find(c => c.caseId === idFor(cell));
  assert.ok(c);
  assert.deepEqual([c.ticker, c.period, c.index, c.expectedBadValue, c.replacementValue, c.field],
    [ticker, period, index, old, replacement, field]);
  const s = fixtures[ticker], container = field === 'annualRev' ? 'annual' : 'timeseries';
  assert.equal(value(s[container][field][index]), old * s.meta.fxRateApplied, 'exact stored fingerprint');
  if (field === 'revenueQ') assert.equal(s.timeseries.revenueQEnds[index], period);
  assert.equal(c.currency, s.meta.reportingCurrencyOriginal);
  assert.match(c.reason, /(?:bestätigt|korrigiert|zurückgehalten): /);
  assert.ok(!/[–—]/.test(c.reason), 'German full sentences without dash punctuation');
  assert.ok(c.sources.every(s => s.url.startsWith('https://') && s.page && s.quote && s.unit));
  const bytes = JSON.stringify(s);
  guard(cell, table);
  assert.throws(() => guard(cell, without(idFor(cell))), assert.AssertionError, 'deleting this row must fail');
  assert.equal(JSON.stringify(s), bytes, 'real fixture is immutable');
});

test('retained withholds select source-verified annual pairs or an empty growth', () => {
  for (const [ticker, growth, basis] of [
    ['MAD.AX', 14.783043377566196, 'year'],
    ['AJBU.SI', 42.243149084557196, 'year'], ['1ANE.MI', -4.035433070866146, 'year'],
  ]) {
    const after = revGrowthLeg(applyFinancialCases(fixtures[ticker]).snapshot);
    assert.equal(after.basis, basis, ticker);
    assert.ok(Math.abs(after.pct - growth) < 1e-10, ticker + ' actual fallback or P69 target');
  }
  assert.equal(revGrowthLeg(applyFinancialCases(fixtures.AIAI).snapshot).pct, null);
  const modec = applyFinancialCases(fixtures['6269.T']).snapshot;
  assert.ok(modec.timeseries.revenueQ.every(r => value(r) === null));
  assert.deepEqual(modec.annual, fixtures['6269.T'].annual, 'council F5 retains the USD annual series');
  assert.deepEqual(revGrowthLeg(modec), revGrowthLeg(fixtures['6269.T']));
});

test('P129 authorizes only named withholds; MODEC (P148) and CarMax (04.11.2026) carry the only all-null coverage', () => {
  const additions = table.cases.slice(216, 225);
  assert.ok(additions.every(row => row.replacementValue === null));
  assert.deepEqual([...new Set(additions.map(row => row.ticker))].sort(), ['1ANE.MI', '6269.T', 'AIAI', 'AJBU.SI', 'MAD.AX']);
  assert.equal(table.coverage.length, 109); // 25.12.2026 adds VU.PA revenue. 22.12.2026 adds RemeGen revenue. 22.12.2026 adds five series (UWMC, CG, TPG, THC). 19.12.2026 (W13) adds ADANIGREEN.NS revenueQ. 07.11.2026 adds GUJENERGY.NS revenueQ. 07.11.2026 adds TLN revenue (Operating Revenues, tests/hand-table-tln-20261107.test.js). 07.11.2026 adds the three Kioxia quarter series (tests/hand-table-kioxia-20261107.test.js). 07.11.2026 adds BURE.ST (all null), CHENNPETRO.NS, 6023.TWO, SDE.TO and 601211.SS revenue. 04.11.2026 (PR 103) adds Delivery Hero and CarMax. 04.11.2026 adds 9 revenue series read twice against the filings; 02.11.2026 adds 22 revenue series read twice against the filings; Jio two quarters add JIOFIN.BO revenue; The definition rows of 31.10.2026 add the fully verified BRBI revenue and GAU operating income series; The foreign SEC comparison 30.10.2026 adds the fully verified NMR series; // The board-top check of 30.10.2026 adds the verified 600292.SS revenue series. SEC comparison 30.10.2026 adds four fully verified revenue series (EGY, FTW, SUNC, AHCO); // P177 adds verified BYLOT coverage without changing any P129 withhold; 18.10.2026 adds CDR.WA (three) and 000552.SZ; P148 adds the all-null MODEC hold as coverage row 42. 23.10.2026 appends the verified CIG-C opIncQ series as row 43; 24.10.2026 2498.HK and 300277.SZ as rows 44 and 45, then 603993.SS as row 46; the triage of 24.10.2026 2855.TW (two) and 6005.TW as rows 47 to 49.
  for (const [ticker, current, prior, currency] of [
    ['AJBU.SI', 441362000, 310287000, 'SGD'], ['1ANE.MI', 2925000000, 3048000000, 'EUR'],
  ]) {
    // Issuer annual reports FY2025: Keppel DC REIT printed 108; Acciona Energia PDF 12 / printed 5.
    const raw = fixtures[ticker], after = applyFinancialCases(raw).snapshot;
    assert.equal(raw.meta.reportingCurrencyOriginal, currency);
    assert.deepEqual(raw.annual.annualRevEnds.slice(0, 2), ['2025-12-31', '2024-12-31']);
    assert.equal(value(raw.annual.annualRev[0]), current * raw.meta.fxRateApplied);
    assert.equal(value(raw.annual.annualRev[1]), prior * raw.meta.fxRateApplied);
    assert.deepEqual(after.annual, raw.annual, ticker + ' verified annual pair is unchanged');
    assert.deepEqual([revGrowthLeg(after).periodEnd, revGrowthLeg(after).priorPeriodEnd], ['2025-12-31', '2024-12-31']);
    assert.ok(Math.abs(revGrowthLeg(after).pct - (current / prior - 1) * 100) < 1e-10);
  }
});

test('missing MAGN/AJBU periods and FX-blocked GRGD label authority stay explicit rather than fabricated', () => {
  for (const [ticker, periods] of [['MAGN', ['2026-06-27', '2025-06-28']], ['AJBU.SI', ['2026-06-30', '2025-06-30']]]) {
    for (const period of periods) assert.equal(fixtures[ticker].timeseries.revenueQEnds.includes(period), false);
  }
  const raw = fixtures['GRGD.TO'], copy = structuredClone(table);
  for (const [period, reportedPeriodEnd, verifiedValue] of [
    ['2026-07-31', '2026-08-01', 423638000], ['2025-07-31', '2025-08-02', 326425000],
  ]) copy.periodLabels.push({ caseId: `grgd.to-${period}-revenueQ-period-label-probe`, ticker: 'GRGD.TO',
    field: 'revenueQ', periodType: '3M', period, reportedPeriodEnd, currency: 'CAD', verifiedValue,
    reason: `Periodenende laut Originalbericht ${reportedPeriodEnd}; Umsatzwert unverändert.`,
    sources: [{ url: 'https://investisseurs.groupedynamite.com/image/GDI-Q2-2026-Financial-Statements-FR_FINAL.pdf',
      page: 'PDF page 2', quote: reportedPeriodEnd === '2026-08-01' ? '1er août 2026' : '2 août 2025',
      unit: 'CAD thousands', value: verifiedValue, end: reportedPeriodEnd }] });
  assert.equal(raw.meta.fxRateApplied, 0.72103256);
  assert.equal(applyFinancialCases(raw, { table: validateTable(copy) }).snapshot, raw,
    'applyFinancialCases periodLabels requires factor 1; a CAD row cannot annotate this USD-converted packet');
  assert.deepEqual(liveHashes(), beforeHashes, 'all red-once mutations remain in memory');
});
