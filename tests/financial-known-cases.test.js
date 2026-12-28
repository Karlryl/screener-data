'use strict';

// Break-once targets memory-only modules/tables. Never target a writing test or live artifact.
const assert = require('assert/strict'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { Module, createRequire } = require('module');
const { applyFinancialCases, financialReasons, validateTable, table, MISSING_REASONS } = require('../lib/financial-known-cases.js');
const { applyZeroGuard, modeForReplay, policy, validatePolicy } = require('../lib/zero-financials-guard.js');
const { norm } = require('../src/scoring/snapshot.js');
const fixture = { ...require('./fixtures/financial-known-cases.json').snapshots,
  'PCO.WA': require('./fixtures/g31-review-fix.json').snapshots['PCO.WA'] };
// P168d's missing fixture: exact relevant cells from the frozen 10 October MFSL.BO packet.
Object.assign(fixture, require('./fixtures/hand-table-kmx.json').snapshots);
// Real packets of the 22 revenue series and two holds of 02.11.2026 (tests/hand-table-zahlen-20261102.test.js).
Object.assign(fixture, require('./fixtures/hand-table-zahlen-20261102.json').snapshots);
// Real packets of the 17 financial firms of 04.11.2026 (tests/hand-table-zahlen-20261104.test.js).
Object.assign(fixture, require('./fixtures/hand-table-zahlen-20261104.json').snapshots);
// Real packets of 07.11.2026 for the five new firms of tests/hand-table-sdhand4-20261107.test.js (360 ONE and Sundaram keep their packets of 04.11.2026).
for (const t of ['601211.SS', '6023.TWO', 'BURE.ST', 'CHENNPETRO.NS', 'SDE.TO']) fixture[t] = require('./fixtures/hand-table-sdhand4-20261107.json').snapshots[t];
// Rocket's real packet of 05.11.2026 as the vendor delivers it (held and corrected cells back to their vendor rows), for the September quarters.
const RKT_RAW = { RKT: (() => { const s = structuredClone(require('./fixtures/hand-table-rkt-20261105.json').snapshots.RKT); s.timeseries.revenueQ = s.timeseries.revenueQ.map(r => r?.financialMissing?.originalVendorRow || r?.financialCorrection?.originalVendorRow || r); return s; })() };
// Kioxia's real packet of 07.11.2026 (tests/hand-table-kioxia-20261107.test.js). Its September 2026 quarter is not in the vendor packet yet:
// those three cases fill the leading gap and are probed there, so the per-case loop below lists them instead of skipping them silently.
Object.assign(fixture, require('./fixtures/hand-table-kioxia-20261107.json').snapshots);
// Talen's real packet of 07.11.2026 (tests/hand-table-tln-20261107.test.js).
Object.assign(fixture, require('./fixtures/hand-table-tln-20261107.json').snapshots);
// Real packet of 07.11.2026 for the Gujarat Energy quarters (tests/hand-table-boardtiefe-20261107.test.js).
Object.assign(fixture, require('./fixtures/hand-table-boardtiefe-20261107.json').snapshots);
// W13 quality meter (19.12.2026): real packets of the daily run 50462063286 (ADANIGREEN.NS, GBM/O.MX, HACBY and aliases, SITM and alias).
Object.assign(fixture, require('./fixtures/hand-table-w13-20261219.json').snapshots);
// Wrong board revenues of 22.12.2026: real packets of the same run (UWMC, CG, TPG, THC with their Italian listings, VYLR).
Object.assign(fixture, require('./fixtures/hand-table-board-20261222.json').snapshots);
// RemeGen (22.12.2026): the vendor zero of the September quarter, real packet of the same run.
fixture['688331.SS'] = require('./fixtures/hand-table-notierungen-20261222.json').snapshots['688331.SS'];
// Operating income with a reversed sign (22.12.2026): real packets of the same run.
Object.assign(fixture, require('./fixtures/opinc-vorzeichen-20261222.json').snapshots);
// Vusion revenue and Covivio 2022 (25.12.2026): real packets of the daily run of that day.
Object.assign(fixture, require('./fixtures/hand-table-pruefung-20261225.json').snapshots);
// Compass and Denglin, year 2022 (25.12.2026): real packets of data day 19.12.2026, Denglin converted with its currency row.
Object.assign(fixture, require('./fixtures/hand-table-waehrung-20261225.json').snapshots);
// Three Korean firms, withheld quarters (26.12.2026): stored packets of that day.
Object.assign(fixture, require('./fixtures/hand-table-korea-20261226.json'));
const GAP_FILL = new Set(['285a.t-2026-09-30-revenueQ-20261107', '285a.t-2026-09-30-grossProfitQ-20261107', '285a.t-2026-09-30-opIncQ-20261107']);
// Series whose alias legs carry filed values (corrected, not missing): the revenue rows of 02.11.2026 and Delivery Hero since 04.11.2026.
const ZAHLEN_1102 = new Set(['688331.SS', 'VU.PA', 'AVAV', 'SUNB', 'CG', 'TPG', 'THC', 'NUVAMA.BO', 'AADHARHFC.BO', 'ABCAPITAL.NS', 'CGCL.BO', 'BAJAJHFL.NS', 'IIFL.BO', 'SBFC.BO', 'BAM', '360ONE.NS', 'ANGELONE.BO', 'CHOLAFIN.BO', 'CREDITACC.NS', 'HOMEFIRST.NS', 'IREDA.BO', 'LTF.BO', 'TVSHLTD.BO', 'DHER.DE']); // 04.11.2026 adds the filed series with listings: '360ONE.NS', 'ANGELONE.BO', 'CHOLAFIN.BO', 'CREDITACC.NS', 'HOMEFIRST.NS', 'IREDA.BO', 'LTF.BO', 'TVSHLTD.BO'
const annualFixture = { ...fixture, 'MFSL.BO': {
  meta: { ticker: 'MFSL.BO', reportingCurrency: 'USD', reportingCurrencyOriginal: 'INR',
    fxConverted: true, fxRateApplied: 0.010437869, opIncSource: 'computed-margin' },
  timeseries: {},
  annual: { annualRev: [1678409.3352, 4865958127.8139, 6077971.1187, 3255318744.6702003].map(value => ({ value })),
    annualRevEnds: ['2025-03-31', '2024-03-31', '2023-03-31', '2022-03-31'],
    annualOpInc: [19939.501223766667, 57807577.69247101, 72206.29081218489, 38673183.43136324].map(value => ({ value })),
    annualOpIncEnds: ['2025-03-31', '2024-03-31', '2023-03-31', '2022-03-31'] },
},
  // Period gate round 3 (30.10.2026): exact relevant cells of the snapshots of 30.10.2026.
  ...Object.fromEntries([
    ['ZEG.L', 'EUR', 1.1239743, { annualRev: [4077266228.1191998, 3388356528.2403] }, ['2026-03-31', '2025-03-31']],
    ['NESTLEIND.BO', 'INR', 0.01053075, { annualRev: [2127375779.7, 2568859571.175, 2014142837.25] }, ['2025-03-31', '2024-03-31', '2023-12-31']],
    ['EQB.TO', 'CAD', 0.70378923, { annualRev: [884565235.4070301, 889762718.8705801, 589971731.93517, 516162540.22815] }, ['2025-10-31', '2024-10-31', '2023-10-31', '2022-12-31']],
  ].map(([ticker, ccy, fx, series, ends]) => [ticker, { meta: { ticker, reportingCurrency: 'USD', reportingCurrencyOriginal: ccy, fxConverted: true, fxRateApplied: fx },
    timeseries: {}, annual: Object.fromEntries(Object.entries(series).flatMap(([k, v]) => [[k, v.map(value => ({ value }))], [k + 'Ends', ends]])) }])),
};
const clone = x => structuredClone(x), serial = JSON.stringify;
const value = row => typeof row === 'number' ? row : row?.value;
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const liveFiles = ['configs/financial-known-cases.json','configs/zero-financials-policy.json','lib/financial-known-cases.js',
  'lib/zero-financials-guard.js','lib/reload-history.js','lib/yahoo-q4-known-cases.js','src/scoring/score.js'];
const hashes = liveFiles.map(f => [f, sha(path.join(__dirname, '..', f))]);
let passed = 0, breaks = 0;
function test(name, fn) { fn(); passed++; console.log('ok ' + name); }
function moduleCopy(relative, transform, overrides = {}) {
  const file = path.resolve(__dirname, '..', relative), m = new Module(file, module), realRequire = createRequire(file);
  m.filename = file; m.paths = module.paths;
  m.require = id => Object.hasOwn(overrides, id) ? overrides[id] : realRequire(id);
  m._compile(transform(fs.readFileSync(file, 'utf8')), file);
  return m.exports;
}
function replaceLine(source, oldLine, newLine) {
  const lines = source.split(/\r?\n/);
  assert.equal(lines.filter(l => l === oldLine).length, 1, 'Exact whole-line mutation anchor');
  return lines.map(l => l === oldLine ? newLine : l).join('\n');
}

test('all 321 authorized cells (265 quarterly, 56 annual) and eleven held packets have auditable sources', () => {
  // G31 switch 18.10.2026 adds nine quarterly gross-profit holds (BLSH five, VCTR four): neither issuer reports a
  // gross profit, and the switch would otherwise show the vendor quarters as newest GP growth. P268 adds three
  // 000599.SZ holds: its stored Q2 2025 predates the restatement while Q1 2025 is restated.
  assert.equal(table.cases.length, 975); // 27.12.2026 (tests/hand-table-umsatznull-20261227.test.js) adds seven filed years of Fairvest and China Great Wall Securities. 28.12.2026 gives 2022 of CJ CheilJedang its own row. 26.12.2026 adds the held year 2023 of CJ CheilJedang. 26.12.2026 (tests/hand-table-korea-20261226.test.js) adds six withheld quarters of Hanmi Science, CJ CheilJedang and Daewoong. 25.12.2026 (tests/hand-table-waehrung-20261225.test.js) adds the held year 2022 of Compass (three listings), Denglin and Xinde. 22.12.2026 (tests/hand-table-notierungen-20261222.test.js) adds two RemeGen quarters. 22.12.2026 (tests/opinc-vorzeichen.test.js) adds 36 cells with a wrong operating income (two of them SUNB gross profit). 22.12.2026 (tests/hand-table-board-20261222.test.js) adds 40 cells of UWMC, CG, TPG and THC in place of one UWMC hold. 19.12.2026 (W13 quality meter) adds ten: five ADANIGREEN.NS quarters, one GBM/O.MX year (withheld), four HACBY years (tests/hand-table-w13-20261219.test.js). 07.11.2026 (Codex on #116) adds six Chennai gross-profit holds. 07.11.2026 (sd-hand-4 follow-up) adds five: the year-ago quarters 30.09.2025 of Guotai Haitong, 360 ONE and Chennai Petroleum (vendorGap) and two Chennai fiscal years (tests/hand-table-sdhand4b-20261107.test.js). 07.11.2026 (sd-hand-7, board check) adds three Gujarat Energy revenue quarters (tests/hand-table-boardtiefe-20261107.test.js). 07.11.2026 (Codex S13) adds four Talen quarters on Operating Revenues (tests/hand-table-tln-20261107.test.js). 07.11.2026 (sd-hand-7) adds four: the filed revenue 2022 to 2025 of Hammerson (tests/hand-table-hmso-20261107.test.js). 07.11.2026 (Codex P111) adds three UWMC fiscal years on the filed Total revenue (tests/hand-table-triage-20261024.test.js). Period gate round 3 (30.10.2026) adds 3 holds of periods the gate cannot see (ZEG.L, NESTLEIND.BO, EQB.TO). 07.11.2026 adds 18 Kioxia quarter cells (tests/hand-table-kioxia-20261107.test.js: six corrected, twelve confirmed). 07.11.2026 adds 28 (tests/hand-table-sdhand4-20261107.test.js): filed revenue of Chennai Petroleum five quarters, Yuanta Futures four quarters and two years, Spartan Delta four quarters, Guotai Haitong five quarters and two years, and six Bure Equity holds (five quarters, one year). 07.11.2026 adds one: the filed fiscal year 2024 of Shriram Finance (tests/hand-table-shriram-20261107.test.js). 05.11.2026 adds two: the filed September quarters of Rocket Companies (tests/hand-table-rkt-20261105.test.js). 04.11.2026 (PR 103) adds seven: five CarMax quarterly holds and two confirmed Delivery Hero quarters; its three holds of 01.11.2026 carry the filed values now. 04.11.2026 adds 114: 64 filed revenue quarters and 50 filed fiscal years of 16 financial firms. 02.11.2026 adds 66: 53 filed revenue quarters of 22 firms and 13 annual holds (Centurion twelve, Shanghai Huayi one). PR #49 adds Pepco and Jio two quarters. 01.11.2026 adds ten holds: CarMax four annual cells, Shenhua and Delivery Hero three quarterly cells each. The definition rows of 31.10.2026 add 19 (BRBI eight, GAU eleven), eight of them annual. The check of the data run of 31.10.2026 adds two annual gross-profit holds (3471.T, ALK.TO). Ranks 11 to 25 of 30.10.2026 add 24 (ENEL.VI 13, ACE.MI three, 301297.SZ four, GGP.L four). SEC comparison of the foreign filers 30.10.2026 adds 35 cells (tests/hand-table-sec-abgleich-ausland-20261030.test.js); // The board-top check of 30.10.2026 adds 35 (IOS.DE seven, JIOFIN.BO four, ALK.TO one, 3471.T one, 0097.KL three, ETERNAL.BO one, PASS3.SA one, PAYTM.BO one, 601456.SS four, 600292.SS ten, PARADEEP.NS two). SEC comparison 30.10.2026 adds 70 cells (tests/hand-table-sec-abgleich-20261030.test.js); // P168f adds three Viaplay confirmations and one MFSL annual hold; hand table 18.10.2026 adds 26 cells (BLSH, VCTR, CDR.WA, 000552.SZ); P276 adds 13 (TWE.AX operating income, Kinnevik revenue); 23.10.2026 adds five CIG-C operating-income quarters; 24.10.2026 adds 15 (2498.HK, 300277.SZ, 002379.SZ, EYDAP.AT, MIN.AX), 14 (603993.SS, INFRAC.SW) and two (INFRAC.SW operating income); the triage of 24.10.2026 adds 48 (UWMC one, MPHC.QA six, FRNM two, ESDS.NS two, ROB.WA one, 2855.TW 18, 6005.TW 18).
  assert.equal(table.cases.filter(c => c.periodType === '12M').length, 298); // 27.12.2026 adds four Fairvest and three China Great Wall Securities years. 28.12.2026 gives 2022 of CJ CheilJedang its own row. 26.12.2026 adds the held year 2023 of CJ CheilJedang (scope break in front of 2024). 25.12.2026 adds the five held years 2022 of Compass, Denglin and Xinde. 22.12.2026 adds two SUNB years 2023 and five operating-income years (GDYN, MWH, ATVK, two CMFC.AT). 22.12.2026 adds twelve: four CG, four TPG and four confirmed THC years. 19.12.2026 (W13) adds five: GBM/O.MX 2025 (withheld) and the four HACBY years. 07.11.2026 (Codex on #116) adds the Chennai annual gross-profit hold. 07.11.2026 (sd-hand-4 follow-up) adds two Chennai fiscal years. 07.11.2026 (sd-hand-7) adds the four Hammerson fiscal years. 07.11.2026 adds the three UWMC years. Period gate round 3 adds 3 annual holds. 07.11.2026 adds five annual cells (Yuanta two, Guotai two filed years, Bure one hold). 07.11.2026 adds the Shriram fiscal year 2024. 04.11.2026 adds 50 filed fiscal years. The 13 holds of 02.11.2026 are annual. The four CarMax holds of 01.11.2026 are annual. The definition rows of 31.10.2026 add 19 (BRBI eight, GAU eleven), eight of them annual. The check of the data run of 31.10.2026 adds two annual cells. Ranks 11 to 25 of 30.10.2026 add seven annual cells. SEC comparison of the foreign filers 30.10.2026 adds 30 annual cells; // The board-top check of 30.10.2026 adds 20 annual cells (JIOFIN.BO, 601456.SS, PARADEEP.NS revenue and gross-profit holds; ALK.TO, 3471.T, IOS.DE, 600292.SS revenue holds; 0097.KL, ETERNAL.BO, PASS3.SA, PAYTM.BO operating income). SEC comparison 30.10.2026 adds 34 annual cells; // P168f adds exactly four annual cases to P168e's 40; 18.10.2026 adds the BLSH and VCTR gross-profit holds and two CDR.WA 2023 holds; P276 four TWE.AX operating-income and four Kinnevik revenue years; 24.10.2026 the EYDAP.AT and MIN.AX revenue holds, the two corrected INFRAC.SW revenue years and the two corrected INFRAC.SW operating-income years; the triage of 24.10.2026 eight annual holds (MPHC.QA and ROB.WA revenue; 2855.TW and 6005.TW revenue, gross profit and operating income).
  // Triage 24.10.2026 appends MPHC.QA (equity-method holding, 402340.KS precedent; tests/hand-table-triage-20261024.test.js).
  assert.deepEqual(table.quarantines.map(q => q.ticker), ['BANPU.BK', 'KBDC', 'HOS', 'TYG', 'OLPX', 'HLX', '2670.HK', 'ENGI3.SA', 'Z98.DE', '2637.TW', '402340.KS', 'MPHC.QA', '5871.TW', '9941.TW', 'PRN.L', 'HUBG', 'VYLR', 'CTVA', 'CTVA.VI', '1CTVA.MI', '2X0.DE', 'DRVN', 'GSHD', 'EBO.AX', 'EBO.NZ', 'EBOSF', 'EBOSY', 'PSQL', 'XRO.AX']);
  assert.throws(() => validateTable({}), /Invalid/);
  const duplicate = clone(table); duplicate.cases.push(duplicate.cases[0]); assert.throws(() => validateTable(duplicate), /duplicate/);
  const undocumented = clone(table); undocumented.cases[0].sources[0].quote = ''; assert.throws(() => validateTable(undocumented), /Invalid/);
});

// M1: a series with any non-null value (replaced or confirmed) needs exactly one coverage entry.
test('coverage is mandatory for every series with a non-null value, unique, and absent for false-zero series except the MODEC hold', () => {
  const need = new Set(table.cases.filter(c => c.periodType === '3M' && c.replacementValue !== null && !c.cellOnly).map(c => c.ticker + '|' + c.field));
  assert.deepEqual([...need].sort(), [...['ARCC', 'BANPU.BK', 'BBDC', 'BXSL', 'CSWC', 'FSK', 'GBDC', 'HTGC', 'KBDC', 'MAIN', 'MSDL',
    'OBDC', 'OTF', 'OXLC', 'PSEC', 'TRIN', 'TSLX'].map(t => t + '|revenueQ'),
    ...['CARG', 'DCO', 'INFQ', 'PLUS', 'SLCE3.SA'].flatMap(t => [t + '|grossProfitQ', t + '|revenueQ']),
    ...['CARG', 'DCO', 'INFQ', 'PLUS', 'SLCE3.SA'].map(t => t + '|opIncQ'), '8020.T|revenueQ', 'DHER.DE|revenueQ', 'CIG-C|grossProfitQ',
    'BRBI|revenueQ', 'GAU|opIncQ', '000688.SZ|revenueQ', 'GRANULES.NS|revenueQ', 'GUJENERGY.NS|revenueQ', '688331.SS|revenueQ', 'VU.PA|revenueQ', 'ADANIGREEN.NS|revenueQ', 'UWMC|revenueQ', 'CG|revenueQ', 'TPG|revenueQ', 'THC|revenueQ', 'THC|grossProfitQ', 'BYLOT.AT|revenueQ', 'CDR.WA|revenueQ', '000552.SZ|revenueQ', 'CDR.WA|opIncQ', 'CDR.WA|grossProfitQ', 'CIG-C|opIncQ', '2498.HK|revenueQ', '300277.SZ|revenueQ', '600292.SS|revenueQ', '603993.SS|revenueQ', '2855.TW|revenueQ', '2855.TW|opIncQ', '6005.TW|revenueQ', 'EGY|revenueQ', 'FTW|revenueQ', 'SUNC|revenueQ', 'AHCO|revenueQ', 'JIOFIN.BO|revenueQ', 'NMR|revenueQ', ...['TSFINV.NS', 'NUVAMA.BO', 'SUNDARMFIN.NS', 'AADHARHFC.BO', 'ABCAPITAL.NS', 'CGCL.BO', 'SAMMAANCAP.NS', 'BAJAJHFL.NS', 'IIFL.BO', 'SBFC.BO', 'TVSHLTD.BO', '1941.T', 'ATLC', 'PFSI', 'RKT', 'FIGR', 'BAM', 'SII', 'XP', 'KRU.WA', 'MOL.MI', 'XTB.WA'].map(t => t + '|revenueQ'), ...['SHRIRAMFIN.NS', '360ONE.NS', 'ANGELONE.BO', 'CHOLAFIN.BO', 'CREDITACC.NS', 'HOMEFIRST.NS', 'IREDA.BO', 'LTF.BO', 'POONAWALLA.NS'].map(t => t + '|revenueQ'), ...['CHENNPETRO.NS', '6023.TWO', 'SDE.TO', '601211.SS'].map(t => t + '|revenueQ'), '285A.T|revenueQ', '285A.T|grossProfitQ', '285A.T|opIncQ', 'TLN|revenueQ'].sort()); // 07.11.2026 adds the three Kioxia series. 07.11.2026 adds four filed revenue series. 04.11.2026 adds nine more filed series. 02.11.2026 adds the 22 filed revenue series of tests/hand-table-zahlen-20261102.test.js. P177 adds the five verified BYLOT quarters and their coverage; 18.10.2026 adds CDR.WA (three series) and 000552.SZ. 23.10.2026 adds CIG-C opIncQ; 24.10.2026 the verified 2498.HK, 300277.SZ and 603993.SS revenue series; the triage of 24.10.2026 the fully verified 2855.TW revenue and operating-profit series and the 6005.TW revenue series.
  // P148 (22.10.2026): MODEC revenue is the only all-null series that carries coverage (tests/modec-followup.test.js), so the next vendor quarter stays empty.
  // 04.11.2026: CarMax operating income is the second all-null series with coverage (no operating line in its filings).
  // 07.11.2026: Bure Equity revenue is the third (an investment entity; its vendor revenue is dividends, every cell held).
  assert.deepEqual(table.coverage.map(v => v.ticker + '|' + v.field).sort(), [...need, '6269.T|revenueQ', 'KMX|opIncQ', 'BURE.ST|revenueQ'].sort());
  const noHtgc = clone(table); noHtgc.coverage = noHtgc.coverage.filter(v => v.ticker !== 'HTGC');
  assert.throws(() => validateTable(noHtgc), /Missing financial coverage: HTGC\|revenueQ/);
  const noKey = clone(table); delete noKey.coverage; assert.throws(() => validateTable(noKey), /Invalid financial hand table/);
  const notArray = clone(table); notArray.coverage = {}; assert.throws(() => validateTable(notArray), /Invalid financial hand table/);
  const dupCoverage = clone(table); dupCoverage.coverage.push(clone(dupCoverage.coverage[0]));
  assert.throws(() => validateTable(dupCoverage), /Invalid financial coverage \(bad or duplicate\): HTGC/);
  const dupId = clone(table); dupId.cases[1].caseId = dupId.cases[0].caseId; assert.throws(() => validateTable(dupId), /duplicate/);
  // Absence: false-zero series (null replacement) validate without coverage; the real table passes.
  assert.equal(validateTable(clone(table)).cases.length, 975); // 27.12.2026 (tests/hand-table-umsatznull-20261227.test.js) adds seven filed years of Fairvest and China Great Wall Securities. 28.12.2026 gives 2022 of CJ CheilJedang its own row. 26.12.2026 adds the held year 2023 of CJ CheilJedang. 26.12.2026 (tests/hand-table-korea-20261226.test.js) adds six withheld quarters. 22.12.2026 (tests/hand-table-notierungen-20261222.test.js) adds two RemeGen quarters. 22.12.2026 (tests/opinc-vorzeichen.test.js) adds 36 cells with a wrong operating income (two of them SUNB gross profit). 22.12.2026 (tests/hand-table-board-20261222.test.js) adds 40 cells of UWMC, CG, TPG and THC in place of one UWMC hold. 19.12.2026 (W13) adds ten cells. 07.11.2026 (Codex on #116) adds six holds. 07.11.2026 (sd-hand-4 follow-up) adds five cells. 07.11.2026 adds three Gujarat Energy quarters. 07.11.2026 adds four Talen quarters. 07.11.2026 (sd-hand-7) adds four Hammerson cells. 07.11.2026 adds three UWMC years. Period gate round 3 (30.10.2026) adds 3 holds. 07.11.2026 adds 18 Kioxia quarter cells. 07.11.2026 (sd-hand-4) adds 28 cells. 07.11.2026 adds one cell (Shriram 2024). 05.11.2026 adds two cells. 04.11.2026 (PR 103) adds seven cells. 04.11.2026 adds 114 cells. 02.11.2026 adds 66 cells. PR #49 adds Pepco and Jio two quarters. 01.11.2026 adds ten holds: CarMax four annual cells, Shenhua and Delivery Hero three quarterly cells each. The definition rows of 31.10.2026 add 19 (BRBI eight, GAU eleven), eight of them annual. The check of the data run of 31.10.2026 adds two cells. Ranks 11 to 25 of 30.10.2026 add 22 cells. SEC comparison of the foreign filers 30.10.2026 adds 35 cells; // The board-top check of 30.10.2026 adds 35 cells. SEC comparison 30.10.2026 adds 70 cells; // P168f adds exactly four source-backed annual cases; 18.10.2026 adds 26 cells; the G31 switch nine GP holds and three 000599.SZ holds; P276 13 cells; 23.10.2026 five CIG-C opIncQ cells; 24.10.2026 15 cells, 14 cells and two cells; the triage of 24.10.2026 48 cells.
  // Break-once in memory: without the coverage requirement the HTGC gap validates silently.
  const broken = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    "  for (const key of basisWrong) if (!covered.has(key)) throw new Error('Missing financial coverage: ' + key);", ''));
  assert.throws(() => assert.throws(() => broken.validateTable(noHtgc), /Missing/), assert.AssertionError); breaks++;
});
test('gap-fill quarter cases are exactly the listed ones and their period is absent from the real input', () => {
  for (const id of GAP_FILL) assert.ok(table.cases.some(c => c.caseId === id && c.periodType === '3M' && c.replacementValue !== null), id + ' is a quarter case with a value');
  // vendorGap rows (07.11.2026) name no vendor figure; they are probed in tests/hand-table-sdhand4b-20261107.test.js.
  for (const c of table.cases.filter(x => x.periodType === '3M' && x.replacementValue !== null && fixture[x.ticker] && !x.vendorGap)) {
    const has = p => [fixture[c.ticker], RKT_RAW[c.ticker]].some(x => x?.timeseries?.[c.field + 'Ends']?.includes(p));
    assert.equal(!has(c.period) && !(c.listingAliases || []).length, GAP_FILL.has(c.caseId), c.caseId);
  }
});
for (const c of table.cases.filter(x => x.periodType === '3M' && !GAP_FILL.has(x.caseId) && !x.vendorGap)) test(c.caseId + ' real cached input, absence, idempotency', () => {
  // A quarter only an alias listing carries (TVSHLTD.NS, March 2025, 04.11.2026) is probed on that listing's real packet.
  const leg = fixture[c.ticker]?.timeseries?.[c.field + 'Ends']?.includes(c.period) ? c.ticker : (c.listingAliases || []).find(t => fixture[t]?.timeseries?.[c.field + 'Ends']?.includes(c.period));
  // Rocket: the vendor moved its September 2025 quarter between the packets of 31.10. (1,468 Mio.) and 04.11.2026 (1,460 Mio.); a case probes the packet that carries its own vendor figure (05.11.2026).
  const carries = s => { const j = s?.timeseries?.[c.field + 'Ends']?.indexOf(c.period); return j >= 0 && value(s.timeseries[c.field][j]) === c.expectedBadValue * s.meta.fxRateApplied; };
  const input = clone(!RKT_RAW[c.ticker] || carries(fixture[leg]) ? fixture[leg] : RKT_RAW[c.ticker]), original = serial(input);
  const i = input.timeseries[c.field + 'Ends'].indexOf(c.period);
  const factor = input.meta.fxRateApplied;
  // A filled leading gap (Kioxia, 07.11.2026) shifts the series: read the output cell by its period end, not by the input position.
  const at = s => s.timeseries[c.field + 'Ends'].indexOf(c.period);
  assert.equal(value(input.timeseries[c.field][i]), c.expectedBadValue * factor);
  const result = applyFinancialCases(input).snapshot;
  assert.equal(norm(result, c.field)[at(result)], c.replacementValue === null ? null : c.replacementValue * factor);
  assert.equal(serial(input), original);
  assert.equal(serial(applyFinancialCases(result).snapshot), serial(result));
  // A confirmed cell (expectedBadValue === replacementValue) keeps the vendor row byte for byte: no marker, no visible reason.
  if (c.expectedBadValue === c.replacementValue) assert.equal(serial(result.timeseries[c.field][at(result)]), serial(input.timeseries[c.field][i]));
  else assert.ok(financialReasons(result).includes(c.reason));
  const other = clone(input); other.meta.ticker = 'UNLISTED';
  assert.equal(applyFinancialCases(other).snapshot, other);
  // Every authority entry is broken once independently, not just the first row.
  const broken = clone(table); broken.cases = broken.cases.filter(x => x.caseId !== c.caseId);
  // Coverage is mandatory (M1); keep it valid for the remaining cases. The dropped period then
  // arrives raw (false zeros) or withheld (basis-wrong series), never as the verified replacement.
  broken.coverage = broken.coverage.map(v => v.ticker !== c.ticker ? v : { ...v, coversThrough:
    broken.cases.filter(x => x.ticker === v.ticker && x.field === v.field).map(x => x.period).sort().at(-1) })
    .filter(v => v.coversThrough); // a series whose only case was dropped has no authority left
  // A dropped withheld case inside a covered series stays empty by the coverage rule, so the guard also pins the
  // case's own marker (its source and reason), not just the value.
  const guard = config => {
    const out = applyFinancialCases(input, { table: config }).snapshot;
    assert.equal(norm(out, c.field)[at(out)], c.replacementValue === null ? null : c.replacementValue * factor);
    if (c.expectedBadValue !== c.replacementValue) assert.equal(out.timeseries[c.field][at(out)].financialCorrection?.caseId, c.caseId);
  };
  assert.throws(() => guard(broken), assert.AssertionError); guard(table); breaks++;
});

// Annual withhold cells (01.10.): a false vendor year becomes missing (value null plus a marker with the reason,
// never 0). Undated series: position plus the exact vendor value; dated series: fiscal-year end.
const annualIndex = (s, c) => { const e = s.annual[c.field + 'Ends']; return Array.isArray(e) && e.some(Boolean) ? e.indexOf(c.period) : c.index; };
// Latent annual holds (P106): their period is not in the real vendor input yet, so they cannot be exercised on it here;
// tests/p106-nonadjacent-annual-withhold.test.js covers them. The next test pins this list so nothing is skipped silently.
const LATENT = new Set(['3391.t-2025-02-28-annualRev-shortyear']);
test('latent annual holds are exactly the listed ones and their periods are absent from the real input', () => {
  for (const c of table.cases.filter(x => x.periodType === '12M' && x.replacementValue === null)) {
    assert.equal(annualIndex(annualFixture[c.ticker], c) < 0, LATENT.has(c.caseId), c.caseId);
  }
});
for (const c of table.cases.filter(x => x.periodType === '12M' && x.replacementValue === null && !LATENT.has(x.caseId))) test(c.caseId + ' annual cell: withheld on real input, others untouched, idempotent', () => {
  const input = clone(annualFixture[c.ticker]), original = serial(input), i = annualIndex(input, c);
  assert.equal(value(input.annual[c.field][i]), c.expectedBadValue * (input.meta.fxRateApplied || 1));
  const r = applyFinancialCases(input), out = r.snapshot, row = out.annual[c.field][i];
  assert.equal(norm(out, c.field)[i], null); assert.equal(row.value, null);
  assert.equal(row.financialCorrection.caseId, c.caseId); assert.equal(row.financialCorrection.replacementNativeValue, null);
  assert.equal(serial(row.financialCorrection.originalVendorRow), serial(input.annual[c.field][i]));
  assert.ok(financialReasons(out).includes(c.reason));
  assert.ok(r.events.some(e => e.caseId === c.caseId && e.status === 'missing' && e.container === 'annual' && e.index === i));
  // Absence: every annual cell without its own case keeps the vendor row byte for byte, except a present cell older
  // than the newest withheld year, which the no-gap rule withholds too.
  const own = new Set(table.cases.filter(x => listedIn(x, c.ticker) && x.field === c.field).map(x => annualIndex(input, x)).filter(j => j >= 0));
  const newestOwn = Math.min(...own);
  input.annual[c.field].forEach((x, j) => {
    if (own.has(j)) return;
    if (j > newestOwn && value(x) != null) assert.equal(out.annual[c.field][j].financialMissing?.reasonCode, 'annual-older-than-withheld', 'cell ' + j);
    else assert.equal(serial(out.annual[c.field][j]), serial(x));
  });
  assert.equal(serial(input), original);
  assert.equal(serial(applyFinancialCases(out).snapshot), serial(out), 'idempotent: an already withheld cell stays withheld');
  const other = clone(annualFixture[c.ticker]); other.meta.ticker = 'UNLISTED'; assert.equal(applyFinancialCases(other).snapshot, other);
  // Fail closed: a changed vendor value withholds every present cell of the series (stale, reason visible, never 0).
  const moved = clone(annualFixture[c.ticker]); moved.annual[c.field][i].value += 1;
  const m = applyFinancialCases(moved);
  assert.ok(norm(m.snapshot, c.field).every(x => x === null));
  // A vendor gap (a literal null row, e.g. BLSH 2021) has nothing to withhold and stays exactly null.
  m.snapshot.annual[c.field].forEach((row, j) => moved.annual[c.field][j] === null ? assert.equal(row, null, 'gap ' + j)
    : assert.equal(row.financialMissing.reasonCode, 'annual-value-changed', 'cell ' + j));
  assert.ok(m.events.some(e => e.caseId === c.caseId && e.status === 'stale' && e.reasonCode === 'annual-value-changed'));
  assert.ok(financialReasons(m.snapshot).some(t => t.startsWith(MISSING_REASONS['annual-value-changed'])));
  const again = applyFinancialCases(m.snapshot);
  assert.equal(serial(again.snapshot), serial(m.snapshot), 'fail-closed pass is idempotent');
  assert.ok(again.events.some(e => e.status === 'stale' && e.reasonCode === 'annual-value-changed'), 'and keeps warning');
  // Break-once on test data: a table without this cell shows the false vendor value again, or (an older year
  // under a newer withheld one) loses the cell's own sourced reason.
  const broken = clone(table); broken.cases = broken.cases.filter(x => x.caseId !== c.caseId);
  const guard = config => {
    const out = applyFinancialCases(clone(annualFixture[c.ticker]), { table: config }).snapshot;
    assert.equal(norm(out, c.field)[i], null); assert.equal(out.annual[c.field][i].financialCorrection?.caseId, c.caseId);
  };
  assert.throws(() => guard(broken), assert.AssertionError); guard(table); breaks++;
});
const driftLine = '    const drift = hits.find(({ c, i }) => !env || env.currency !== c.currency || valueOf(rows[i]) !== c.expectedBadValue * env.factor);';
function listedIn(x, ticker) { return [x.ticker, ...(x.listingAliases || [])].includes(ticker); }

test('annual cells: dated by fiscal-year end, undated by position plus value, withhold only; no annual case touches nothing', () => {
  const t = clone(table); t.quarantines = t.quarantines.filter(q => q.ticker !== 'KBDC');
  const template = table.cases.find(c => c.caseId === 'otf-2024-12-31-annualRev');
  t.cases.push({ ...clone(template), caseId: 'test-kbdc-2024-annualRev', ticker: 'KBDC', period: '2024-12-31', index: 0, expectedBadValue: 123757000 });
  // Dated KBDC series: the fiscal-year end decides, not the (deliberately wrong) index 0; older years go too (no gaps).
  assert.deepEqual(norm(applyFinancialCases(clone(fixture.KBDC), { table: t }).snapshot, 'annualRev'), [102145000, null, null, null]);
  const rolled = clone(fixture.KBDC); rolled.annual.annualRev.unshift({ value: 1 }); rolled.annual.annualRevEnds.unshift('2026-12-31');
  assert.deepEqual(norm(applyFinancialCases(rolled, { table: t }).snapshot, 'annualRev'), [1, 102145000, null, null, null]);
  const gone = clone(fixture.KBDC); gone.annual.annualRevEnds[1] = '2024-06-30';
  assert.equal(serial(applyFinancialCases(gone, { table: t }).snapshot.annual), serial(gone.annual), 'year absent: nothing touched');
  // Undated rollover (vendor puts FY2025 in front): position plus value no longer match -> the whole series fails closed.
  const infq = clone(fixture.INFQ);
  for (const f of ['annualRev', 'annualGP']) { infq.annual[f].unshift({ value: f === 'annualRev' ? 31108000 : 11380000 }); infq.annual[f].pop(); }
  const ir = applyFinancialCases(infq);
  assert.deepEqual(norm(ir.snapshot, 'annualRev'), [null, null]); assert.deepEqual(norm(ir.snapshot, 'annualGP'), [null, null]);
  assert.equal(ir.events.filter(e => e.container === 'annual' && e.status === 'stale' && e.reasonCode === 'annual-value-changed').length, 4);
  // Absence: without annual cases no annual block of any fixture changes.
  const noAnnual = clone(table); noAnnual.cases = noAnnual.cases.filter(c => c.periodType === '3M'); noAnnual.statementScales = [];
  for (const [ticker, s] of Object.entries(fixture)) assert.equal(serial(applyFinancialCases(clone(s), { table: noAnnual }).snapshot.annual), serial(s.annual), ticker);
  // Withhold only: a value, a missing index, a quarterly period type or annual coverage are entry errors.
  const bad = mutate => { const x = clone(table); mutate(x.cases.find(c => c.caseId === 'infq-2024-12-31-annualRev'), x); return x; };
  assert.throws(() => validateTable(bad(c => { c.replacementValue = 28094000; c.reason = 'Umsatz korrigiert'; })), /Invalid annual replacement/);
  assert.throws(() => validateTable(bad(c => { delete c.index; })), /Invalid annual cell/);
  assert.throws(() => validateTable(bad(c => { c.periodType = '3M'; })), /Invalid or duplicate/);
  assert.throws(() => validateTable(bad((c, x) => { x.coverage.push({ ticker: 'INFQ', field: 'annualRev', coversThrough: '2024-12-31' }); })), /Invalid financial coverage/);
  // Break-once in memory (whole-line anchors): without the validation a replacement value would pass;
  // without the value check a changed vendor value would be blanked; without the match nothing is withheld.
  const lib = 'lib/financial-known-cases.js';
  const noValidation = moduleCopy(lib, s => replaceLine(s,
    '    if (annual.has(c.field) && (!Number.isInteger(c.index) || c.index < 0)) {', '    if (false) {'));
  assert.throws(() => assert.throws(() => noValidation.validateTable(bad(c => { delete c.index; })), /Invalid annual cell/), assert.AssertionError); breaks++;
  const noValueCheck = moduleCopy(lib, s => replaceLine(s, driftLine, '    const drift = hits.find(({ c, i }) => !env || env.currency !== c.currency);'));
  const changed = clone(fixture.INFQ); changed.annual.annualRev[0].value += 1;
  const failsClosed = fn => assert.equal(fn(clone(changed)).snapshot.annual.annualRev[0].financialMissing?.reasonCode, 'annual-value-changed');
  assert.throws(() => failsClosed(noValueCheck.applyFinancialCases), assert.AssertionError); failsClosed(applyFinancialCases); breaks++;
  const noMatch = moduleCopy(lib, s => replaceLine(s, '    for (const { c, i } of hits) {', '    for (const { c, i } of []) {'));
  const withheld = fn => assert.equal(norm(fn(clone(fixture.INFQ)).snapshot, 'annualRev')[0], null);
  assert.throws(() => withheld(noMatch.applyFinancialCases), assert.AssertionError); withheld(applyFinancialCases); breaks++;
});

// Review round 2 (M1, N1, N2): an annual series fails closed on drift, never has a gap in front or in the middle,
// and the currency, the FX factor, an unusable envelope and index -1 are each pinned by a test.
test('annual series fail closed on drift, withhold older years (no gaps), check currency, FX factor and index', () => {
  const lib = 'lib/financial-known-cases.js';
  const blank = (s, f) => norm(s, f).every(x => x === null);
  const closed = (r, f) => {
    assert.ok(blank(r.snapshot, f), f + ' all withheld');
    r.snapshot.annual[f].forEach(row => assert.equal(row.financialMissing?.reasonCode, 'annual-value-changed'));
    assert.ok(r.events.some(e => e.field === f && e.status === 'stale' && e.reasonCode === 'annual-value-changed'));
  };
  // Presence: new year in front (series grows), restated value, envelope null, wrong currency -> the whole series is withheld.
  const grown = clone(fixture.CARG); for (const f of ['annualRev', 'annualGP']) grown.annual[f].unshift({ value: 950000000 });
  for (const f of ['annualRev', 'annualGP']) closed(applyFinancialCases(grown), f);
  const restated = clone(fixture.CARG); restated.annual.annualGP[3].value = 664128530;
  const rr = applyFinancialCases(restated); closed(rr, 'annualGP');
  // Absence: the other series of the same company (annualRev still matches) keeps its verified cut.
  assert.deepEqual(norm(rr.snapshot, 'annualRev'), [906980000, 798044000, 698421000, null]);
  assert.equal(rr.snapshot.annual.annualRev[3].financialCorrection.caseId, 'carg-2022-12-31-annualRev');
  const noEnv = clone(fixture.OTF); noEnv.meta.fxConversionFailed = true;
  closed(applyFinancialCases(noEnv), 'annualRev');
  const eur = clone(fixture.INFQ); eur.meta.reportingCurrencyOriginal = 'EUR';
  for (const f of ['annualRev', 'annualGP']) closed(applyFinancialCases(eur), f);
  // Absence: the unchanged matching case withholds only its own cell, no stale event, newer years byte for byte.
  const ok = applyFinancialCases(clone(fixture.CARG));
  assert.deepEqual(norm(ok.snapshot, 'annualRev'), [906980000, 798044000, 698421000, null]);
  assert.equal(ok.events.filter(e => e.container === 'annual' && e.status === 'stale').length, 0);
  for (const j of [0, 1, 2]) assert.equal(serial(ok.snapshot.annual.annualGP[j]), serial(fixture.CARG.annual.annualGP[j]));
  // FX factor != 1: a converted packet matches expectedBadValue * fxRateApplied and is withheld by its case;
  // an unscaled native value in the same packet is drift and fails closed.
  const t = clone(table);
  for (const c of t.cases.filter(c => c.ticker === 'INFQ' && c.periodType === '12M')) c.currency = 'EUR';
  const fx = clone(fixture.INFQ); fx.meta.reportingCurrencyOriginal = 'EUR'; fx.meta.fxRateApplied = 1.25;
  for (const f of ['annualRev', 'annualGP']) for (const row of fx.annual[f]) row.value *= 1.25;
  const fxCut = fn => {
    const r = fn(clone(fx), { table: t });
    assert.ok(blank(r.snapshot, 'annualRev'));
    assert.equal(r.snapshot.annual.annualRev[0].financialCorrection?.caseId, 'infq-2024-12-31-annualRev');
    assert.equal(r.events.filter(e => e.status === 'stale' && e.container === 'annual').length, 0);
  };
  fxCut(applyFinancialCases);
  const unscaled = clone(fx); unscaled.annual.annualRev[0].value = 28836000;
  closed(applyFinancialCases(unscaled, { table: t }), 'annualRev');
  // No gaps: a withheld middle year withholds every older present year (same reason, status missing, not stale);
  // a withheld newest year withholds the whole series. Newer years stay byte for byte.
  const gaps = (index, period, bad) => { const x = clone(table); x.cases = x.cases.filter(c => c.ticker !== 'CARG' || c.periodType !== '12M');
    x.cases.push({ ...clone(table.cases.find(c => c.caseId === 'carg-2022-12-31-annualRev')), caseId: 'test-carg-annualRev-' + index, period, index, expectedBadValue: bad });
    return x; };
  const middle = gaps(1, '2024-12-31', 798044000), mr = applyFinancialCases(clone(fixture.CARG), { table: middle });
  assert.deepEqual(norm(mr.snapshot, 'annualRev'), [906980000, null, null, null]);
  assert.equal(serial(mr.snapshot.annual.annualRev[0]), serial(fixture.CARG.annual.annualRev[0]));
  for (const j of [2, 3]) {
    const row = mr.snapshot.annual.annualRev[j];
    assert.equal(row.financialMissing.reasonCode, 'annual-older-than-withheld'); assert.equal(row.financialMissing.reason, middle.cases.at(-1).reason);
  }
  assert.ok(mr.events.filter(e => e.reasonCode === 'annual-older-than-withheld').every(e => e.status === 'missing'));
  assert.equal(serial(applyFinancialCases(mr.snapshot, { table: middle }).snapshot), serial(mr.snapshot), 'idempotent');
  assert.ok(blank(applyFinancialCases(clone(fixture.CARG), { table: gaps(0, '2025-12-31', 906980000) }).snapshot, 'annualRev'));
  // A missing snapshot or annual block passes through untouched (callers probe with null).
  assert.equal(applyFinancialCases(null).snapshot, null);
  const noBlock = { meta: clone(fixture.INFQ.meta), annual: null }; assert.equal(applyFinancialCases(noBlock).snapshot, noBlock);
  // Index -1 (and a fraction) are entry errors.
  const badIndex = v => { const x = clone(table); x.cases.find(c => c.caseId === 'carg-2022-12-31-annualRev').index = v; return x; };
  for (const v of [-1, 1.5]) assert.throws(() => validateTable(badIndex(v)), /Invalid annual cell/);
  // Break-once in memory (whole-line anchors), one per new guard, each on test data only. Every mutant is built
  // BEFORE assert.throws, so a missed anchor fails the test instead of passing as a caught break.
  const mutant = (from, part, to) => {
    const line = part === null ? to : from.replace(part, to);
    assert.notEqual(line, from, 'mutation changes the line');
    return moduleCopy(lib, s => replaceLine(s, from, line)).applyFinancialCases;
  };
  const red = (check, fn, error = assert.AssertionError) => { assert.throws(() => check(fn), error); check(applyFinancialCases); breaks++; };
  red(fn => closed(fn(clone(grown)), 'annualRev'), mutant('    if (drift || heldOpen) {', null, '    if (false) {'));
  red(fn => assert.deepEqual(norm(fn(clone(fixture.CARG), { table: middle }).snapshot, 'annualRev'), [906980000, null, null, null]),
    mutant('    if (newest) rows.forEach((row, j) => {', 'if (newest)', 'if (false)'));
  red(fn => closed(fn(clone(eur)), 'annualRev'), mutant(driftLine, 'env.currency !== c.currency || ', ''));
  red(fxCut, mutant(driftLine, ' * env.factor', ''));
  // Without the envelope check the null envelope crashes (TypeError) instead of failing closed.
  red(fn => closed(fn(clone(noEnv)), 'annualRev'), mutant(driftLine, '!env || ', ''), TypeError);
  const validationLine = '    if (annual.has(c.field) && (!Number.isInteger(c.index) || c.index < 0)) {';
  const noNegative = moduleCopy(lib, s => replaceLine(s, validationLine, validationLine.replace(' || c.index < 0', '')));
  assert.throws(() => assert.throws(() => noNegative.validateTable(badIndex(-1)), /Invalid annual cell/), assert.AssertionError); breaks++;
});

test('stale values, wrong units/currency/source and duplicate dates become missing with a reason code', () => {
  for (const [code, change] of [
    ['vendor-value-changed', s => { s.timeseries.revenueQ[0].value++; }],
    ['context-changed', s => { s.timeseries.revenueQ[0].currency = 'EUR'; }],
    ['context-changed', s => { s.timeseries.revenueQ[0].multiplier = 1000; }],
    ['context-changed', s => { s.timeseries.revenueQ[0].periodType = '12M'; }],
    ['context-changed', s => { s.timeseries.revenueQ[0].source = 'SEC'; }],
    ['context-changed', s => { s.meta.reportingCurrencyOriginal = 'EUR'; }],
    ['context-changed', s => { s.timeseries.revenueQEnds[1] = s.timeseries.revenueQEnds[0]; }],
  ]) {
    const input = clone(fixture.HTGC); change(input);
    const original = serial(input);
    const r = applyFinancialCases(input);
    const row = r.snapshot.timeseries.revenueQ[0];
    assert.equal(value(row), null, 'Stale vendor value is withheld, never kept or zeroed');
    assert.equal(row.financialMissing.reasonCode, code);
    assert.equal(row.financialMissing.reason, MISSING_REASONS[code]);
    assert.ok(financialReasons(r.snapshot).some(t => t.startsWith(MISSING_REASONS[code])));
    assert.ok(r.events.some(e => e.status === 'stale' && e.reasonCode === code && e.index === 0));
    assert.equal(serial(input), original, 'Input is not mutated');
    const again = applyFinancialCases(r.snapshot);
    assert.equal(serial(again.snapshot), serial(r.snapshot), 'Idempotent');
    assert.ok(again.events.some(e => e.status === 'stale' && e.index === 0), 'Still counted on a later pass');
  }
  // Absence: an unchanged HTGC packet has no stale event at all.
  assert.ok(!applyFinancialCases(clone(fixture.HTGC)).events.some(e => e.status === 'stale'));
});

// HIGH-1: a vendor quarter newer than the last primary-source-verified period must not pass silently.
const nextQuarter = (s, v = 60e6) => {
  const ts = s.timeseries;
  ts.revenueQ = [{ value: v }, ...ts.revenueQ].slice(0, ts.revenueQ.length);
  ts.revenueQEnds = ['2026-09-30', ...ts.revenueQEnds].slice(0, ts.revenueQEnds.length);
  return s;
};
test('coversThrough: newer vendor quarter is missing and stale; covered quarters corrected; unrelated ticker untouched', () => {
  const revenueCovered = table.coverage.filter(v => v.field === 'revenueQ').map(v => v.ticker);
  assert.deepEqual(revenueCovered.slice().sort(), ['000552.SZ', '000688.SZ', '1941.T', '2498.HK', '2855.TW', '285A.T', '300277.SZ', '360ONE.NS', '600292.SS', '6005.TW', '601211.SS', '6023.TWO', '603993.SS', '6269.T', '688331.SS', '8020.T', 'AADHARHFC.BO', 'ABCAPITAL.NS', 'ADANIGREEN.NS', 'AHCO', 'ANGELONE.BO', 'ARCC', 'ATLC', 'BAJAJHFL.NS', 'BAM', 'BANPU.BK', 'BBDC', 'BRBI', 'BURE.ST', 'BXSL', 'BYLOT.AT', 'CARG', 'CDR.WA', 'CG', 'CGCL.BO', 'CHENNPETRO.NS', 'CHOLAFIN.BO', 'CREDITACC.NS', 'CSWC', 'DCO', 'DHER.DE', 'EGY', 'FIGR', 'FSK', 'FTW', 'GBDC', 'GRANULES.NS', 'GUJENERGY.NS', 'HOMEFIRST.NS', 'HTGC', 'IIFL.BO', 'INFQ', 'IREDA.BO', 'JIOFIN.BO', 'KBDC', 'KRU.WA', 'LTF.BO', 'MAIN', 'MOL.MI', 'MSDL', 'NMR', 'NUVAMA.BO', 'OBDC', 'OTF', 'OXLC', 'PFSI', 'PLUS', 'POONAWALLA.NS', 'PSEC', 'RKT', 'SAMMAANCAP.NS', 'SBFC.BO', 'SDE.TO', 'SHRIRAMFIN.NS', 'SII', 'SLCE3.SA', 'SUNC', 'SUNDARMFIN.NS', 'THC', 'TLN', 'TPG', 'TRIN', 'TSFINV.NS', 'TSLX', 'TVSHLTD.BO', 'UWMC', 'VU.PA', 'XP', 'XTB.WA']); // P177 adds verified BYLOT coverage; 18.10.2026 adds CDR.WA and 000552.SZ; 24.10.2026 2498.HK, 300277.SZ and 603993.SS; the triage of 24.10.2026 2855.TW and 6005.TW. 02.11.2026 adds the 22 revenue series of tests/hand-table-zahlen-20261102.test.js.
  // NMR is verified through 2026-09-30, the quarter nextQuarter() prepends: its next quarter (2026-12-31) is asserted in tests/hand-table-sec-abgleich-ausland-20261030.test.js.
  // CGCL.BO, IIFL.BO, SBFC.BO, TVSHLTD.BO and 1941.T already carry a 30.09.2026 vendor quarter; in ABCAPITAL.NS, BAJAJHFL.NS, SAMMAANCAP.NS,
  // NUVAMA.BO, SUNDARMFIN.NS and KRU.WA both filed quarters stay in the shifted window, so the filed pair rightly carries growth.
  // tests/hand-table-zahlen-20261102.test.js probes all of them.
  // DHER.DE (04.11.2026) is covered through 30.09.2026, the quarter nextQuarter() prepends; tests/hand-table-kmx-20261101.test.js probes 31.12.2026.
  // 285A.T (07.11.2026) is covered through 30.09.2026 too; tests/hand-table-kioxia-20261107.test.js probes 31.12.2026.
  // UWMC, CG, TPG and THC (22.12.2026) too; tests/hand-table-board-20261222.test.js probes 31.12.2026.
  // 688331.SS (RemeGen, 22.12.2026) too; tests/hand-table-notierungen-20261222.test.js probes 31.12.2026.
  // VU.PA (25.12.2026) too; tests/hand-table-pruefung-20261225.test.js probes 31.12.2026.
  // ADANIGREEN.NS (19.12.2026, W13) is covered through 30.09.2026 too; tests/hand-table-w13-20261219.test.js probes 31.12.2026.
  for (const ticker of revenueCovered.filter(t => !['688331.SS', 'VU.PA', '285A.T', 'DHER.DE', 'ADANIGREEN.NS', 'UWMC', 'CG', 'TPG', 'THC', 'BANPU.BK', 'NMR', 'CGCL.BO', 'IIFL.BO', 'SBFC.BO', 'TVSHLTD.BO', '1941.T', 'ABCAPITAL.NS', 'BAJAJHFL.NS', 'SAMMAANCAP.NS', 'NUVAMA.BO', 'SUNDARMFIN.NS', 'KRU.WA', 'SHRIRAMFIN.NS', '360ONE.NS', 'ANGELONE.BO', 'CHOLAFIN.BO', 'CREDITACC.NS', 'HOMEFIRST.NS', 'IREDA.BO', 'LTF.BO', 'POONAWALLA.NS', 'RKT', 'CHENNPETRO.NS', '6023.TWO', 'SDE.TO', '601211.SS', 'BURE.ST'].includes(t))) { // 07.11.2026: the four filed series of sd-hand-4 are probed in tests/hand-table-sdhand4-20261107.test.js. 05.11.2026: RKT is covered through 30.09.2026 too (tests/hand-table-rkt-20261105.test.js probes the next quarter) // 04.11.2026: these nine already carry a 30.09.2026 vendor quarter or a filed older pair; probed in tests/hand-table-zahlen-20261104.test.js
    const input = nextQuarter(clone(fixture[ticker])), original = serial(input);
    const r = applyFinancialCases(input);
    const row = r.snapshot.timeseries.revenueQ[0];
    assert.equal(value(row), null);
    assert.equal(row.financialMissing.reasonCode, 'period-after-coverage');
    assert.equal(row.financialMissing.originalVendorRow.value, 60e6);
    // A later unverified quarter is named, so the text never reads as the shown quarter.
    assert.ok(financialReasons(r.snapshot).includes(MISSING_REASONS['period-after-coverage'] + ' Das betrifft die Periode mit Ende 30.09.2026.'));
    // Each unverified vendor quarter of a covered series is one stale event (02.11.2026 series: every quarter not read twice).
    assert.equal(r.events.filter(e => e.status === 'stale').length, {'JIOFIN.BO': 4, 'TSFINV.NS': 4, 'NUVAMA.BO': 3, 'SUNDARMFIN.NS': 3, 'AADHARHFC.BO': 4, 'ABCAPITAL.NS': 1, 'SAMMAANCAP.NS': 1, 'BAJAJHFL.NS': 1, 'ATLC': 4, 'PFSI': 4, 'RKT': 4, 'FIGR': 4, 'BAM': 4, 'SII': 4, 'XP': 4, 'KRU.WA': 3, 'MOL.MI': 4, 'XTB.WA': 4, 'TLN': 2, 'GUJENERGY.NS': 3}[ticker] ?? 1); // GUJENERGY.NS (07.11.2026): the new quarter plus the two quarters its June report does not print // TLN: the prepended quarter and the unread December 2025 quarter
    assert.equal(r.events.find(e => e.status === 'stale').period, '2026-09-30');
    // Covered periods are still corrected (or withheld where the table withholds them).
    for (const c of table.cases.filter(c => c.ticker === ticker && c.field === 'revenueQ')) {
      const i = r.snapshot.timeseries.revenueQEnds.indexOf(c.period);
      if (i >= 0) assert.equal(value(r.snapshot.timeseries.revenueQ[i]), c.replacementValue === null ? null : c.replacementValue * input.meta.fxRateApplied);
    }
    assert.equal(serial(input), original);
    assert.equal(serial(applyFinancialCases(r.snapshot).snapshot), serial(r.snapshot));
    // Derived growth sees "missing": the quarterly leg drops, no fallback 0 enters the ratio.
    const axes = require('../src/scoring/axes.js');
    assert.equal(axes.revQuartalsYoY(r.snapshot), null);
    const g = axes.revGrowthLevel(r.snapshot);
    assert.ok(g === null || Math.abs(g / 100 - axes.revAnnualYoY(r.snapshot)) < 1e-12, 'Only the annual leg may carry growth');
  }
  // Unrelated ticker with the same new quarter: byte-identical, no event.
  const other = nextQuarter(clone(fixture.HTGC)); other.meta.ticker = 'UNLISTED';
  const u = applyFinancialCases(other);
  assert.equal(u.snapshot, other); assert.equal(u.events.length, 0);
  // Covered history without a new quarter: no stale event (presence and absence).
  assert.ok(!applyFinancialCases(clone(fixture.ARCC)).events.some(e => e.status === 'stale'));
  // coversThrough must equal the last verified period.
  const bad = clone(table); bad.coverage[0].coversThrough = '2026-09-30';
  assert.throws(() => validateTable(bad), /Invalid financial coverage/);
  // Break-once in memory: without the coverage guard the new quarter passes as raw vendor data.
  const broken = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    '  const fields = new Set([...config.coverage, ...config.cases].filter(x => listed(x, ticker)).map(x => x.field));',
    '  const fields = new Set();'));
  const guard = fn => assert.equal(value(fn(nextQuarter(clone(fixture.HTGC))).snapshot.timeseries.revenueQ[0]), null);
  assert.throws(() => guard(broken.applyFinancialCases), assert.AssertionError); guard(applyFinancialCases); breaks++;
});

// L1: a value without a usable period end never passes raw in a series with hand-table authority.
test('missing or short *Ends array and undated entries are withheld as period-not-verified', () => {
  const check = (ticker, field, change, indexes, code = 'period-not-verified') => {
    const input = clone(fixture[ticker]); change(input.timeseries);
    const original = serial(input), r = applyFinancialCases(input);
    for (const i of indexes) {
      const row = r.snapshot.timeseries[field][i];
      assert.equal(value(row), null, ticker + ' index ' + i);
      assert.equal(row.financialMissing.reasonCode, code);
      assert.ok(r.events.some(e => e.status === 'stale' && e.reasonCode === code && e.index === i));
    }
    assert.equal(serial(input), original);
    assert.equal(serial(applyFinancialCases(r.snapshot).snapshot), serial(r.snapshot), 'Idempotent');
    return r;
  };
  const n = fixture.HTGC.timeseries.revenueQ.length;
  // Covered series: whole Ends array gone, and one value row beyond a shortened Ends array.
  check('HTGC', 'revenueQ', ts => { delete ts.revenueQEnds; }, [...Array(n).keys()]);
  const short = check('HTGC', 'revenueQ', ts => { ts.revenueQEnds = ts.revenueQEnds.slice(0, n - 1); }, [n - 1]);
  assert.equal(value(short.snapshot.timeseries.revenueQ[0]), 149114000, 'Dated verified rows still corrected');
  // Case-only false-zero series: the known-wrong 0 without dates must not pass raw.
  const g = fixture['YSN.DE'].timeseries.grossProfitQ.length;
  // Single false-value series: own text, never the basis-wrong wording (R5).
  const ysn = check('YSN.DE', 'grossProfitQ', ts => { delete ts.grossProfitQEnds; }, [...Array(g).keys()].filter(i =>
    value(fixture['YSN.DE'].timeseries.grossProfitQ[i]) != null), 'period-undated');
  assert.deepEqual(financialReasons(ysn.snapshot), [MISSING_REASONS['period-undated']]);
  assert.ok(!financialReasons(ysn.snapshot).some(t => t.includes('falsche Basis')));
  // Absence: intact YSN.DE and an unrelated ticker without Ends are untouched.
  assert.ok(!applyFinancialCases(clone(fixture['YSN.DE'])).events.some(e => e.status === 'stale'));
  const other = clone(fixture.HTGC); other.meta.ticker = 'UNLISTED'; delete other.timeseries.revenueQEnds;
  assert.equal(applyFinancialCases(other).snapshot, other);
  // Break-once in memory: the old guard skipped a series whose Ends array is missing.
  const broken = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    '      const p = Array.isArray(ends) ? ends[i] : undefined;', '      if (!Array.isArray(ends)) return; const p = ends[i];'));
  const guard = fn => { const s = clone(fixture.HTGC); delete s.timeseries.revenueQEnds;
    assert.equal(value(fn(s).snapshot.timeseries.revenueQ[0]), null); };
  assert.throws(() => guard(broken.applyFinancialCases), assert.AssertionError); guard(applyFinancialCases); breaks++;
});

test('stale count raises a ::warning:: summary line; clean run has none', () => {
  // The summary is emitted on process exit, so it is observed in a child process (no files written).
  const summary = snap => {
    const r = require('child_process').spawnSync(process.execPath, ['-e',
      "require('./lib/yahoo-q4-known-cases.js').prepareSnapshot(JSON.parse(require('fs').readFileSync(0,'utf8')))"],
      { cwd: path.join(__dirname, '..'), input: serial(snap), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stderr.split(/\r?\n/).find(l => l.includes('[financial-hand-table-summary]'));
  };
  assert.ok(summary(nextQuarter(clone(fixture.HTGC))).startsWith('::warning::[financial-hand-table-summary]'));
  assert.ok(summary(clone(fixture.HTGC)).startsWith('[financial-hand-table-summary]'));
  // M2: a drifted quarantine fingerprint also raises the warning.
  const drift = clone(fixture['BANPU.BK']); drift.meta.sharesOutstanding *= 1.001;
  assert.ok(summary(drift).startsWith('::warning::[financial-hand-table-summary]'));
  assert.ok(summary(clone(fixture['BANPU.BK'])).startsWith('[financial-hand-table-summary]'));
});

test('BANPU hold is an exact three-anchor packet, not a ticker rule; raw mixed metrics are preserved', () => {
  const input = clone(fixture['BANPU.BK']);
  const exact = applyFinancialCases(input), result = exact.snapshot;
  assert.equal(result.meta.financialDataIssue.caseId, 'banpu-mixed-issuer-packet-20260929');
  assert.ok(!exact.events.some(e => e.status === 'stale'), 'Exact packet: hold without warning');
  assert.equal(serial(result.metrics), serial(input.metrics));
  assert.equal(serial(result.annual), serial(input.annual));
  const { isDataSuspect } = require('../src/scoring/score.js');
  assert.equal(isDataSuspect(result, [], 'route'), true);
  assert.equal(isDataSuspect(result, [], 'survival'), true);
  const scored = require('../src/scoring/score.js').scoreUniverse([result], require('../src/scoring/formulas/index.js'))[0];
  assert.equal(scored.score, null);
  assert.equal(scored.reason, 'data-suspect', 'Stable code: it is the excluded bucket key');
  assert.equal(scored.reasonText, result.meta.financialDataIssue.reason, 'Text rides in a separate field');
  // M2: a drifted anchor (e.g. shares +0.1 %) keeps the hold until a human re-verifies, and warns.
  const drifted = r => {
    assert.equal(r.snapshot.meta.financialDataIssue?.caseId, 'banpu-mixed-issuer-packet-20260929');
    assert.equal(require('../src/scoring/score.js').isDataSuspect(r.snapshot, [], 'route'), true);
    const stale = r.events.filter(e => e.status === 'stale');
    assert.equal(stale.length, 1);
    assert.equal(stale[0].reasonCode, 'quarantine-fingerprint-changed');
    assert.equal(stale[0].caseId, 'banpu-mixed-issuer-packet-20260929');
  };
  for (const anchor of table.quarantines[0].fingerprint) {
    const other = clone(input); const parent = anchor.path.slice(0,-1).reduce((v,k) => v[k], other);
    parent[anchor.path.at(-1)] *= 1.001;
    const r = applyFinancialCases(other); drifted(r);
    assert.equal(serial(applyFinancialCases(r.snapshot).snapshot), serial(r.snapshot), 'Idempotent');
    assert.ok(applyFinancialCases(r.snapshot).events.some(e => e.reasonCode === 'quarantine-fingerprint-changed'), 'Still warned later');
  }
  // Absence: another ticker with the same drifted packet and no quarantine is untouched.
  const unlisted = clone(input); unlisted.meta.ticker = 'UNLISTED'; unlisted.meta.sharesOutstanding *= 1.001;
  const u = applyFinancialCases(unlisted); assert.equal(u.snapshot, unlisted); assert.equal(u.events.length, 0);
  // Break-once in memory: the old silent release when the fingerprint no longer matches.
  const lapse = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    '    const matches = matchesQuarantine(snapshot, q);',
    '    const matches = matchesQuarantine(snapshot, q); if (!matches) continue;'));
  const sharesDrift = clone(input); sharesDrift.meta.sharesOutstanding *= 1.001;
  assert.throws(() => drifted(lapse.applyFinancialCases(sharesDrift)), assert.AssertionError); breaks++;
  const rollover = clone(input);
  for (const field of ['annualRev','annualGP']) {
    rollover.annual[field].unshift({value:null});
    rollover.annual[field+'Ends'].unshift(null);
  }
  // A year rollover is still the exact packet: hold without a fingerprint warning.
  const assertHold = fn => {
    const r = fn(rollover);
    assert.equal(require('../src/scoring/score.js').scoreUniverse([r.snapshot], require('../src/scoring/formulas/index.js'))[0].score, null);
    assert.ok(!r.events.some(e => e.status === 'stale'), 'Rollover matches the fingerprint');
  };
  assertHold(applyFinancialCases);
  const oldIndex = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    '    const matches = matchesQuarantine(snapshot, q);',
    '    const matches = q.fingerprint.every(a => a.path.reduce((v, k) => v?.[k], snapshot) === a.expected);'));
  assert.throws(() => assertHold(oldIndex.applyFinancialCases), assert.AssertionError); breaks++;
  const mismatch = clone(rollover); mismatch.annual.annualGP.unshift({value:null});
  drifted(applyFinancialCases(mismatch));
  const dated = clone(rollover);
  dated.annual.annualRevEnds[1] = dated.annual.annualGPEnds[1] = '2025-12-31';
  assert.ok(!applyFinancialCases(dated).events.some(e => e.status === 'stale'));
  dated.annual.annualGPEnds[1] = '2024-12-31';
  drifted(applyFinancialCases(dated));
  const broken = moduleCopy('src/scoring/score.js', s => replaceLine(s,
    '  if (s?.meta?.financialDataIssue) return true;', '  // Deliberately removed in-memory wrong-issuer guard.'));
  assert.throws(() => assert.equal(broken.isDataSuspect(result, [], 'route'), true), assert.AssertionError); breaks++;
});

test('zero rule requires actual zero and date-aligned evidence or a nonzero neighbor', () => {
  const s = { meta:{ticker:'ZERO'}, timeseries:{
    revenueQ:[{value:100},{value:0},{value:120},{value:null}], revenueQEnds:['2026-06-30','2026-03-31','2025-12-31','2025-09-30'],
    grossProfitQ:[{value:0},{value:-2},{value:0},{value:null}], grossProfitQEnds:['2026-06-30','2026-03-31','2025-12-31','2025-09-30'] } };
  const before = serial(s), active = applyZeroGuard(s,{mode:'active'});
  assert.deepEqual(norm(active.snapshot,'revenueQ'),[100,null,120,null]);
  assert.deepEqual(norm(active.snapshot,'grossProfitQ'),[null,-2,null,null]);
  assert.equal(active.events.length,3); assert.equal(serial(s),before);
  assert.equal(serial(applyZeroGuard(active.snapshot,{mode:'active'}).snapshot),serial(active.snapshot));
  assert.equal(applyZeroGuard(s,{mode:'shadow'}).snapshot,s);
  const noEvidence={timeseries:{revenueQ:[{value:0}],grossProfitQ:[{value:0}]}};
  assert.equal(applyZeroGuard(noEvidence,{mode:'active'}).snapshot,noEvidence);
  const misaligned={timeseries:{revenueQ:[{value:100}],revenueQEnds:['2026-06-30'],grossProfitQ:[{value:0}],grossProfitQEnds:['2025-06-30']}};
  assert.equal(applyZeroGuard(misaligned,{mode:'active'}).snapshot,misaligned);
  const undated={annual:{annualRev:[{value:100}],annualGP:[{value:0}]}};
  assert.equal(applyZeroGuard(undated,{mode:'active'}).snapshot,undated);
  const genuine=clone(s); genuine.timeseries.grossProfitQ[0].reportedZeroEvidence={url:'https://issuer.example/filing',period:'2026-06-30'};
  assert.equal(norm(applyZeroGuard(genuine,{mode:'active'}).snapshot,'grossProfitQ')[0],0);
  const scalar={annual:{annualGP:[5,0,-4]}};
  assert.deepEqual(norm(applyZeroGuard(scalar,{mode:'active'}).snapshot,'annualGP'),[5,null,-4]);
  const cost={timeseries:{revenueQ:[{value:0}],revenueQEnds:['2026-06-30'],costOfRevenueQ:[{value:30}],costOfRevenueQEnds:['2026-06-30']}};
  assert.equal(norm(applyZeroGuard(cost,{mode:'active'}).snapshot,'revenueQ')[0],null);
  const broken=moduleCopy('lib/zero-financials-guard.js',s=>replaceLine(s,
    '        if (valueOf(row) !== 0) continue;', '        if (valueOf(row) !== 100) continue;'));
  assert.throws(()=>assert.deepEqual(norm(broken.applyZeroGuard(s,{mode:'active'}).snapshot,'revenueQ'),[100,null,120,null]),assert.AssertionError); breaks++;
});

test('more than 50 visible changes forces shadow; exactly 50 remains eligible', () => {
  assert.equal(modeForReplay(50),'active'); assert.equal(modeForReplay(51),'shadow');
  assert.equal(policy.mode,'shadow');
  assert.throws(()=>validatePolicy({...policy,mode:'guess'}),/Invalid/);
  assert.throws(()=>modeForReplay(NaN),/Invalid/);
  const broken=moduleCopy('lib/zero-financials-guard.js',s=>replaceLine(s,
    "  return visibleScoreChanges > policy.visibleScoreChangeLimit ? 'shadow' : 'active';",
    "  return visibleScoreChanges > 50000 ? 'shadow' : 'active';"));
  assert.throws(()=>assert.equal(broken.modeForReplay(51),'shadow'),assert.AssertionError); breaks++;
});

test('real native/USD producer, readers, PIT and exported reasons field use the same overlay', () => {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'financial-cases-test-'));
  const live=path.resolve(__dirname,'../snapshots');
  assert.notEqual(path.resolve(tmp),live); assert.ok(!path.resolve(tmp).startsWith(live+path.sep));
  // GBM/O.MX (19.12.2026): a slash cannot stand in a file name; the daily run stores that listing as GBM_O.MX.json.
  for(const [ticker,s] of Object.entries(fixture)) fs.writeFileSync(path.join(tmp,ticker.replace('/','_')+'.json'),serial(s));
  process.env.FINDASH_SNAPSHOTS_DIR=tmp;
  const { _convertSnapshotToUSD }=require('../pull-yahoo.js');
  const { readScoringSnapshot }=require('../src/scoring/run-screener.js');
  const before=sha(path.join(tmp,'BANPU.BK.json'));
  const c=clone(fixture['BANPU.BK']); _convertSnapshotToUSD(c);
  assert.ok(c.meta.financialDataIssue); assert.equal(c.timeseries.revenueQ[0].value,1340143000);
  const once=serial(c); _convertSnapshotToUSD(c); assert.equal(serial(c),once);
  const native=clone(fixture.HTGC); native.meta.fxConverted=false; _convertSnapshotToUSD(native);
  assert.equal(native.timeseries.revenueQ[0].value,149114000);
  assert.equal(readScoringSnapshot(path.join(tmp,'HTGC.json')).timeseries.revenueQ[0].value,149114000);
  assert.equal(sha(path.join(tmp,'BANPU.BK.json')),before);
  const exporter=require('../scripts/write-findash-export.js');
  for(const map of [exporter.mapBoardRow,exporter.mapOverviewRow,exporter.mapSurvivalRow]) {
    const row=map({ticker:'YSN.DE',lamps:['peakMargin'],score:50,track:'profitable'},0);
    assert.deepEqual(row.lamps,['peakMargin'],'lamps stay closed registry keys');
    assert.ok(row.financialDataReasons[0].startsWith('Bruttogewinn fehlt:'),'Reason rides in the additive field');
    const clean=map({ticker:'UNLISTED',lamps:[],score:50,track:'profitable'},0);
    assert.ok(!Object.hasOwn(clean,'financialDataReasons'),'Field absent when there is no reason');
  }
  const adapter=require('../lib/yahoo-q4-known-cases.js');
  const broken=moduleCopy('lib/yahoo-q4-known-cases.js',s=>s,{
    './financial-known-cases.js':{applyFinancialCases:s=>({snapshot:s,events:[]})},
  });
  const guard=fn=>assert.equal(fn(clone(fixture.HTGC)).timeseries.revenueQ[0].value,149114000);
  assert.throws(()=>guard(broken.prepareSnapshot),assert.AssertionError);guard(adapter.prepareSnapshot);breaks++;
});

// L2: a hand-table failure in the scoring loaders turns the run red instead of dropping the company.
test('scoring loaders rethrow hand-table failures; an ordinary broken file is still only counted', () => {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'financial-cases-loader-'));
  const live=path.resolve(__dirname,'../snapshots');
  assert.notEqual(path.resolve(tmp),live); assert.ok(!path.resolve(tmp).startsWith(live+path.sep));
  fs.writeFileSync(path.join(tmp,'HTGC.json'),serial(fixture.HTGC));
  const q4=require('../lib/yahoo-q4-known-cases.js');
  const failing={...q4,prepareSnapshot:()=>{const e=new Error('hand table broken');e.code=q4.FAILURE_CODE;throw e;}};
  const rs=moduleCopy('src/scoring/run-screener.js',s=>s,{'../../lib/yahoo-q4-known-cases.js':failing});
  assert.throws(()=>rs.loadSmallcapUniverse(tmp,path.join(tmp,'none.json')),/hand table broken/);
  assert.throws(()=>rs.loadUniverse(tmp,path.join(tmp,'none.json')),/hand table broken/);
  // Absence: a plain unreadable file is still counted as a parse failure, not thrown.
  const bad=fs.mkdtempSync(path.join(os.tmpdir(),'financial-cases-loader-bad-'));
  fs.writeFileSync(path.join(bad,'BROKEN.json'),'{');
  assert.equal(require('../src/scoring/run-screener.js').loadSmallcapUniverse(bad,path.join(bad,'none.json')),null);
  // Break-once in memory: the old swallowing catch drops the company silently.
  const old=moduleCopy('src/scoring/run-screener.js',s=>replaceLine(s,
    '    catch (e) { if (e.code === HAND_TABLE_FAILED) throw e; parseFail++; continue; }',
    '    catch (e) { parseFail++; continue; }'),{'../../lib/yahoo-q4-known-cases.js':failing});
  assert.throws(()=>assert.throws(()=>old.loadSmallcapUniverse(tmp,path.join(tmp,'none.json')),/hand table broken/),assert.AssertionError); breaks++;
});

// LOW-6: the daily pull's own converter (processOne -> _convertSnapshotToUSDGuarded), then disk,
// then the scoring job's reader. Temp dir only; never the live snapshot store.
test('end to end: pull converter -> disk -> scoring reader for HTGC, BANPU, secunet and a new HTGC quarter', () => {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'financial-cases-e2e-'));
  const live=path.resolve(__dirname,'../snapshots');
  assert.notEqual(path.resolve(tmp),live); assert.ok(!path.resolve(tmp).startsWith(live+path.sep));
  const { _convertSnapshotToUSDGuarded }=require('../pull-yahoo.js');
  const { readScoringSnapshot }=require('../src/scoring/run-screener.js');
  const through=(name,snap)=>{
    assert.equal(_convertSnapshotToUSDGuarded(snap),true);
    const file=path.join(tmp,name+'.json'); fs.writeFileSync(file,serial(snap));
    return readScoringSnapshot(file);
  };
  const htgc=clone(fixture.HTGC); htgc.meta.fxConverted=false; // native USD packet as pulled
  assert.deepEqual(norm(through('HTGC',htgc),'revenueQ'),[149114000,141536000,137430000,138093000,137459000]);
  const banpu=through('BANPU.BK',clone(fixture['BANPU.BK']));
  assert.equal(norm(banpu,'revenueQ')[0],1340143000); assert.ok(banpu.meta.financialDataIssue);
  const ysn=through('YSN.DE',clone(fixture['YSN.DE']));
  assert.deepEqual(norm(ysn,'grossProfitQ'),[null,null,null,null],'False zeros arrive as missing, not 0');
  assert.ok(ysn.timeseries.grossProfitQ.every(r=>r.financialCorrection?.replacementNativeValue===null));
  const next=nextQuarter(clone(fixture.HTGC)); next.meta.fxConverted=false;
  const n=through('HTGC-next',next);
  assert.equal(norm(n,'revenueQ')[0],null);
  assert.equal(n.timeseries.revenueQ[0].financialMissing.reasonCode,'period-after-coverage');
  assert.equal(norm(n,'revenueQ')[1],149114000);
  // Absence: an unrelated company goes through the same path unchanged.
  const other=clone(fixture.HTGC); other.meta.ticker='UNLISTED'; other.meta.fxConverted=false;
  assert.equal(norm(through('UNLISTED',other),'revenueQ')[0],158252000);
});

// R3b: the excluded-list row of a quarantined packet shows no value its own reason calls unreliable.
test('excluded list: a quarantined packet has null sector, industry, market cap and growth; the reason stays', () => {
  const { buildExcludedList } = require('../scripts/write-excluded-list.js');
  const banpu = applyFinancialCases(clone(fixture['BANPU.BK'])).snapshot;
  const other = clone(banpu); other.meta = { ...other.meta, ticker: 'UNLISTED', name: 'Unlisted Power Inc',
    industry: 'Utilities - Independent Power Producers' };
  delete other.meta.financialDataIssue;
  const result = (s, ticker) => ({ ticker, name: 'Test', action: 'exclude', reason: 'data-suspect', sector: 'Utilities',
    marketCap: 1334574183, revGrowthYoYPct: 4.4 });
  const build = fn => fn([result(banpu, 'BANPU.BK'), result(other, 'UNLISTED')], [banpu, other]).rows;
  const check = rows => {
    const b = rows.find(r => r.ticker === 'BANPU.BK'), u = rows.find(r => r.ticker === 'UNLISTED');
    for (const f of ['sector', 'industry', 'marketCap', 'revGrowthYoYPct']) assert.equal(b[f], null, 'BANPU ' + f);
    assert.equal(b.reason, 'data-suspect');
    assert.ok(b.financialDataReasons[0].startsWith('Score fehlt:'), 'Reason text kept');
    // Absence: the same values stay visible on a row without a quarantine.
    assert.deepEqual([u.sector, u.industry, u.marketCap, u.revGrowthYoYPct],
      ['Utilities', 'Utilities - Independent Power Producers', 1334574183, 4.4]);
  };
  check(build(buildExcludedList));
  // Break-once in memory: without the quarantine check the unreliable values reach the list.
  const broken = moduleCopy('scripts/write-excluded-list.js', s => replaceLine(s,
    '  const suspekt = !!(meta && meta.financialDataIssue);', '  const suspekt = false;'));
  assert.throws(() => check(build(broken.buildExcludedList)), assert.AssertionError); breaks++;
});

// R2: other listings of the same issuer carry the identical false cells (checked in the 29.09. archive).
test('listing aliases: YSNG.VI, PDN.TO, PALAF, MFSL.NS and ANE.MC are corrected like their primary; unrelated ticker untouched', () => {
  // P177 makes HL numeric; its full alias result is checked in the dedicated HL test below.
  const aliases = Object.fromEntries(table.cases.filter(c => c.listingAliases && (c.periodType !== '12M' || c.replacementValue === null)).map(c => [c.ticker, c.listingAliases]));
  assert.deepEqual(aliases, {'688331.SS': ['9995.HK', 'REGMF'], 'VU.PA': ['SRBEF'], 'COV.PA': ['COVI.VI'], 'AVAV': ['1AVAV.MI', 'AVAV.SW'], 'IE': ['IE.TO'], 'SUNB': ['SUNB.L'], 'CG': ['1CG.MI'], 'TPG': ['1TPG.MI'], 'THC': ['1THC.MI'], 'ZEG.L': ['ZEGLF'], 'NESTLEIND.BO': ['NESTLEIND.NS'], 'EQB.TO': ['EQGPF'], 'YSN.DE': ['YSNG.VI'], 'PDN.AX': ['PDN.TO', 'PALAF'], 'CIG-C': ['CIG', 'CMIG3.SA'], 'CMM.AX': ['CRNLF'], '1ANE.MI': ['ANE.MC'], 'MFSL.BO': ['MFSL.NS'], 'CDR.WA': ['OTGLF'], 'KINV-A.ST': ['KINV-B.ST', 'KNEVF', '1KINV.MI'], '603993.SS': ['3993.HK'], 'ESDS.NS': ['ESDS.BO'], 'GLXY': ['1GLXY.MI'], 'IOS.DE': ['IOS.VI', 'IOS.SW'], 'JIOFIN.BO': ['JIOFIN.NS'], '601456.SS': ['1456.HK'], 'PARADEEP.NS': ['PARADEEP.BO'], 'ENEL.VI': ['ENEL.MI', 'ENEL.SW', 'ENL.DE'], '1088.HK': ['601088.SS'], 'DHER.DE': ['DHER.SW', 'DHER.VI', '1DHER.MI'], 'NUVAMA.BO': ['NUVAMA.NS'], 'AADHARHFC.BO': ['AADHARHFC.NS'], 'ABCAPITAL.NS': ['ABCAPITAL.BO'], 'CGCL.BO': ['CGCL.NS'], 'BAJAJHFL.NS': ['BAJAJHFL.BO'], 'IIFL.BO': ['IIFL.NS'], 'SBFC.BO': ['SBFC.NS'], 'TVSHLTD.BO': ['TVSHLTD.NS'], 'BAM': ['BAM.TO'], '360ONE.NS': ['360ONE.BO'], 'ANGELONE.BO': ['ANGELONE.NS'], 'CHOLAFIN.BO': ['CHOLAFIN.NS'], 'CREDITACC.NS': ['CREDITACC.BO'], 'HOMEFIRST.NS': ['HOMEFIRST.BO'], 'IREDA.BO': ['IREDA.NS'], 'LTF.BO': ['LTF.NS'], '097950.KS': ['097955.KS'], AAUC: ['AAUC.TO']}); // 28.12.2026: AAUC.TO, real packet in hand-table-aauc-to-20261228.test.js. R3 pins every proven hold alias, the real listing packets are checked in g31-pr75-r3.test.js; P168d adds the MFSL listing, 14.10.2026 the ANE.MC listing, 18.10.2026 the OTGLF listing, P276 the KINV-B.ST and KNEVF listings (KNEVF on the quarterly holds only), the triage of 24.10.2026 the ESDS.BO listing; numeric P177/P168e aliases have dedicated tests.
  const leg = (primary, alias) => { const s = clone(annualFixture[primary]); s.meta.ticker = alias; return s; };
  for (const [primary, list] of Object.entries(aliases)) for (const alias of list) {
    const input = leg(primary, alias), original = serial(input), r = applyFinancialCases(input);
    const primaryOut = applyFinancialCases(clone(annualFixture[primary])).snapshot;
    // Coverage markers identify the listing; only that exact marker prefix may differ.
    assert.equal(serial(r.snapshot.timeseries).replaceAll('"' + alias + '-revenueQ-coverage"', '"' + primary + '-revenueQ-coverage"'), serial(primaryOut.timeseries), alias + ' corrected like ' + primary);
    // P276: KNEVF carries Kinnevik's vendor quarters but another annual series, so it is no alias of the annual holds:
    // its annual block must stay exactly the input, every other alias leg must equal the primary.
    const annualAlias = table.cases.filter(c => c.ticker === primary && c.periodType === '12M' && c.replacementValue === null)
      .every(c => (c.listingAliases || []).includes(alias));
    // The generated marker of an older year names the listing it was read for (caseId <ticker>-annualRev-period); nothing else may differ.
    assert.equal(serial(r.snapshot.annual).replaceAll('"' + alias + '-annual', '"' + primary + '-annual'), serial(annualAlias ? primaryOut.annual : input.annual), alias + ' annual like ' + (annualAlias ? primary : 'its input'));
    // False zeros remain withheld (missing).
    // The revenue series of 02.11.2026 carry filed values, no false zeros: their alias legs are corrected instead.
    assert.ok(r.events.some(e => e.status === (ZAHLEN_1102.has(primary) ? 'corrected' : 'missing') && e.ticker === alias));
    assert.equal(serial(input), original);
  }
  // Absence: an unrelated ticker with the identical packet stays raw.
  const other = leg('YSN.DE', 'YSN2.XX'); assert.equal(applyFinancialCases(other).snapshot, other);
  // Validation: an alias that is another case's primary ticker is rejected; so is a malformed alias list.
  const clash = clone(table); clash.cases.find(c => c.ticker === 'YSN.DE').listingAliases = ['HTGC'];
  assert.throws(() => validateTable(clash), /Invalid financial listing alias/);
  const notArray = clone(table); notArray.cases.find(c => c.ticker === 'YSN.DE').listingAliases = 'YSNG.VI';
  assert.throws(() => validateTable(notArray), /Invalid financial listing alias/);
  const dupKey = clone(table); dupKey.cases.find(c => c.ticker === 'PDN.AX').listingAliases = ['YSNG.VI'];
  const ysnPeriod = table.cases.find(c => c.ticker === 'YSN.DE').period;
  dupKey.cases.find(c => c.ticker === 'PDN.AX').period = ysnPeriod; dupKey.cases.find(c => c.ticker === 'PDN.AX').field = 'grossProfitQ';
  assert.throws(() => validateTable(dupKey), /duplicate/);
  // Break-once in memory: primary-ticker-only matching leaves the alias leg with its false zeros.
  const broken = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    'const listed = (x, ticker) => listings(x).includes(ticker);', 'const listed = (x, ticker) => x.ticker === ticker;'));
  const guard = fn => assert.equal(norm(fn(leg('YSN.DE', 'YSNG.VI')).snapshot, 'grossProfitQ')[0], null);
  assert.throws(() => guard(broken.applyFinancialCases), assert.AssertionError); guard(applyFinancialCases); breaks++;
});

// 14.10.2026: ANE.MC (Madrid home listing of Acciona Energias Renovables) carried the identical vendor packet as
// 1ANE.MI in the daily run 38529502608 (all timeseries/annual fields equal once the hold is unwrapped), but not the
// p129 hold, so the two legs differed at 2022-09-30 and the U3-Milan fingerprint failed.
test('listing alias ANE.MC withholds the stale 2022-09-30 quarter exactly like 1ANE.MI; red once without the alias', () => {
  const c = table.cases.find(x => x.caseId === '1ane.mi-2022-09-30-revenueQ-p129');
  assert.deepEqual(c.listingAliases, ['ANE.MC']);
  const alias = clone(fixture['1ANE.MI']); alias.meta.ticker = 'ANE.MC';
  const i = alias.timeseries.revenueQEnds.indexOf(c.period), original = serial(alias);
  assert.equal(value(alias.timeseries.revenueQ[i]), c.expectedBadValue * alias.meta.fxRateApplied, 'stale vendor value present before');
  const r = applyFinancialCases(alias), primaryOut = applyFinancialCases(clone(fixture['1ANE.MI'])).snapshot;
  assert.equal(value(r.snapshot.timeseries.revenueQ[i]), null);
  assert.equal(r.snapshot.timeseries.revenueQ[i].financialCorrection.caseId, c.caseId);
  assert.ok(r.events.some(e => e.ticker === 'ANE.MC' && e.caseId === c.caseId && e.status === 'missing'));
  assert.equal(serial(r.snapshot.timeseries), serial(primaryOut.timeseries), 'both legs identical after the hold');
  assert.equal(serial(alias), original, 'input not mutated');
  // Break-once in memory: the same table without the alias leaves ANE.MC with the stale vendor value.
  const noAlias = clone(table); delete noAlias.cases.find(x => x.caseId === c.caseId).listingAliases;
  const guard = config => assert.equal(value(applyFinancialCases(clone(alias), { table: config }).snapshot.timeseries.revenueQ[i]), null);
  assert.throws(() => guard(noAlias), assert.AssertionError); guard(table); breaks++;
});

// R5: a corrected cell that later becomes withheld drops its old correction marker and reason.
test('withheld cell drops an older financialCorrection; reasons prefer the missing text', () => {
  const corrected = applyFinancialCases(clone(fixture.HTGC)).snapshot;
  assert.ok(corrected.timeseries.revenueQ[0].financialCorrection);
  const changed = clone(corrected); changed.timeseries.revenueQ[0].currency = 'EUR';
  const r = applyFinancialCases(changed).snapshot, row = r.timeseries.revenueQ[0];
  assert.equal(value(row), null); assert.equal(row.financialMissing.reasonCode, 'context-changed');
  assert.ok(!Object.hasOwn(row, 'financialCorrection'), 'Old correction marker dropped');
  assert.ok(row.financialMissing.originalVendorRow.financialCorrection, 'Audit trail keeps the prior row');
  assert.equal(serial(applyFinancialCases(r).snapshot), serial(r), 'Idempotent');
  // Absence: an untouched corrected row keeps its marker.
  assert.ok(r.timeseries.revenueQ[1].financialCorrection);
  // Reader order: a hand-made row with both markers shows the missing reason.
  const both = { timeseries: { revenueQ: [{ value: null, financialCorrection: { reason: 'alt' }, financialMissing: { reason: 'neu' } }] } };
  assert.deepEqual(financialReasons(both), ['neu']);
  const broken = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    '      write(event.field, event.index, { ...rest, value: null,',
    '      write(event.field, event.index, { ...rest, financialCorrection, value: null,'));
  assert.throws(() => assert.ok(!Object.hasOwn(broken.applyFinancialCases(changed).snapshot.timeseries.revenueQ[0], 'financialCorrection')),
    assert.AssertionError); breaks++;
});

// R1: the daily pull runs preserveReloadHistory between conversion and disk. A hand-table hole
// (verified false value or withheld cell) is authoritative and must never be refilled from the prior disk.
test('end to end with reload history: withheld cells stay withheld on disk and at the scoring reader', () => {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'financial-cases-reload-'));
  const live=path.resolve(__dirname,'../snapshots');
  assert.notEqual(path.resolve(tmp),live); assert.ok(!path.resolve(tmp).startsWith(live+path.sep));
  const { _convertSnapshotToUSDGuarded }=require('../pull-yahoo.js');
  const { readScoringSnapshot }=require('../src/scoring/run-screener.js');
  const yahooQ4=require('../lib/yahoo-q4-known-cases.js');
  const Q=['revenueQ','opIncQ','grossProfitQ','netIncomeQ'];
  // The full pull stamps comparable statement periods (setPeriods); without them nothing is retained.
  const periods=(s,at)=>{ const ccy=s.meta.reportingCurrencyOriginal||s.meta.reportingCurrency; s.meta.statementPeriods={};
    for(const f of Q){ const e=s.timeseries[f+'Ends']||s.timeseries.revenueQEnds||[];
      s.meta.statementPeriods[f]=(s.timeseries[f]||[]).map((_,i)=>e[i]?{end:e[i],duration:'3M',currency:ccy,unit:'currency',basis:'yahoo-statement',fetchedAt:at}:null); }
    return s; };
  const native=(t,at)=>{ const s=periods(clone(fixture[t]),at); if(s.meta.reportingCurrencyOriginal==='USD') s.meta.fxConverted=false; return s; };
  // pull-yahoo.js order: convert -> preserveReloadHistory(prior disk with Q4 overlay) -> disk -> scoring reader.
  const pull=(preserve,name,priorDisk,next)=>{
    assert.equal(_convertSnapshotToUSDGuarded(next),true);
    preserve(next,yahooQ4.applyKnownCases(priorDisk).snapshot);
    const file=path.join(tmp,name+'.json'); fs.writeFileSync(file,serial(next));
    return { disk:JSON.parse(fs.readFileSync(file,'utf8')), scored:readScoringSnapshot(file), retained:next.meta.reloadHistoryRetained||[] };
  };
  const day1=preserve=>pull(preserve,'HTGC-d1',periods(clone(fixture.HTGC),'2026-09-29T09:00:00.000Z'),native('HTGC','2026-09-30T09:00:00.000Z'));
  const day2=(preserve,priorDisk)=>{ const n=native('HTGC','2026-10-01T09:00:00.000Z'); n.timeseries.revenueQ[0].value++;
    return pull(preserve,'HTGC-d2',priorDisk,n); };
  const withheld=(r,field,i,code)=>{
    assert.equal(value(r.disk.timeseries[field][i]),null,'disk '+field+'['+i+']');
    assert.equal(norm(r.scored,field)[i],null,'reader '+field+'['+i+']');
    if(code) assert.equal(r.disk.timeseries[field][i].financialMissing.reasonCode,code);
    assert.ok(!r.retained.some(x=>x.field===field&&x.end===r.disk.timeseries[field+'Ends'][i]),'not retained');
  };
  const { preserveReloadHistory }=require('../lib/reload-history.js');
  // Prior disk raw (main era): verified false zeros stay missing, never refilled with the stored 0.
  const ysn=pull(preserveReloadHistory,'YSN.DE',periods(clone(fixture['YSN.DE']),'2026-09-29T09:00:00.000Z'),native('YSN.DE','2026-09-30T09:00:00.000Z'));
  for(const i of [0,1,2,3]) withheld(ysn,'grossProfitQ',i);
  // Prior disk raw, vendor restated the verified cell today: withheld, not the raw prior value.
  const raw=day2(preserveReloadHistory,periods(clone(fixture.HTGC),'2026-09-29T09:00:00.000Z'));
  withheld(raw,'revenueQ',0,'vendor-value-changed');
  // Prior disk corrected (day 1 output), vendor restated on day 2: withheld, not the old correction.
  const d1=day1(preserveReloadHistory);
  assert.equal(norm(d1.disk,'revenueQ')[0],149114000);
  const d2=day2(preserveReloadHistory,d1.disk);
  withheld(d2,'revenueQ',0,'vendor-value-changed');
  assert.ok(!d2.disk.timeseries.revenueQ[0].financialCorrection,'No stale correction marker');
  assert.deepEqual(norm(d2.scored,'revenueQ').slice(1),[141536000,137430000,138093000,137459000]);
  // Absence: an ordinary hole in an unrelated company is still refilled from the prior disk.
  const prior=periods(clone(fixture.HTGC),'2026-09-29T09:00:00.000Z'); prior.meta.ticker='UNLISTED';
  const hole=native('HTGC','2026-09-30T09:00:00.000Z'); hole.meta.ticker='UNLISTED'; hole.timeseries.revenueQ[1]={value:null};
  const u=pull(preserveReloadHistory,'UNLISTED',prior,hole);
  assert.equal(norm(u.disk,'revenueQ')[1],value(fixture.HTGC.timeseries.revenueQ[1]));
  assert.ok(u.retained.some(x=>x.field==='revenueQ'));
  // Break-once in memory: the old Q4-only gap test writes the old correction back on day 2.
  const old=moduleCopy('lib/reload-history.js',s=>replaceLine(s,
    '  || x?.financialCorrection?.replacementNativeValue === null || x?.financialMissing != null);','  );'));
  assert.throws(()=>withheld(day2(old.preserveReloadHistory,day1(old.preserveReloadHistory).disk),'revenueQ',0),assert.AssertionError); breaks++;
});

// BDC flag 1: KBDC's packet has no vendor financialCurrency (ccyAmbiguous) on a NYSE USD/USD listing.
// The verified USD cases apply there (covered series only); a genuinely ambiguous packet stays withheld.
test('ccyAmbiguous: US-exchange USD listing takes its USD cases in a covered series; LSE, OTC, assumed, non-USD or uncovered stay withheld', () => {
  const axes = require('../src/scoring/axes.js');
  const kbdc = table.cases.filter(c => c.ticker === 'KBDC');
  assert.equal(kbdc.length, 5); assert.equal(fixture.KBDC.meta.ccyAmbiguous, true);
  assert.deepEqual([fixture.KBDC.meta.exchangeName, fixture.KBDC.meta.tradingCurrency, fixture.KBDC.meta.reportingCurrencyOriginal], ['NYSE', 'USD', 'USD']);
  const cells = s => kbdc.map(c => value(s.timeseries.revenueQ[s.timeseries.revenueQEnds.indexOf(c.period)]));
  const corrected = fn => {
    const r = fn(clone(fixture.KBDC));
    assert.deepEqual(cells(r.snapshot), kbdc.map(c => c.replacementValue));
    assert.ok(!r.events.some(e => e.status === 'stale'));
    assert.equal(axes.revGrowthLevel(r.snapshot).toFixed(1), '-2.8', 'SEC quarters: 55.703 vs 57.298 million');
  };
  corrected(applyFinancialCases);
  // Presence at pull time: native packet (not yet converted, no reportingCurrencyOriginal) through the pull's converter.
  const pulled = clone(fixture.KBDC); pulled.meta.fxConverted = false;
  delete pulled.meta.reportingCurrencyOriginal; delete pulled.meta.fxRateApplied;
  assert.equal(require('../pull-yahoo.js')._convertSnapshotToUSDGuarded(pulled), true);
  assert.deepEqual(cells(pulled), kbdc.map(c => c.replacementValue));
  // Absence: each genuinely ambiguous variant withholds all five cells (context-changed), never the case value.
  const withheld = (change, fn = applyFinancialCases) => {
    const input = clone(fixture.KBDC); change(input.meta);
    const r = fn(input), rows = r.snapshot.timeseries.revenueQ;
    assert.deepEqual(rows.map(value), [null, null, null, null, null]);
    assert.ok(rows.every(row => row.financialMissing.reasonCode === 'context-changed'));
    assert.equal(r.events.filter(e => e.status === 'stale').length, 5);
  };
  const tradingEur = m => { m.tradingCurrency = 'EUR'; };
  for (const change of [m => { m.exchangeName = 'LSE'; }, m => { m.exchangeName = 'OTC Markets OTCPK'; },
    m => { m.tradingCurrencyAssumed = true; }, m => { delete m.tradingCurrencyAssumed; }, m => { m._ccyMissingCompletely = true; },
    tradingEur, m => { m.tradingCurrency = 'EUR'; m.reportingCurrencyOriginal = 'EUR'; }, m => { m.country = 'United Kingdom'; },
    m => { delete m.country; }]) withheld(change);
  // A non-USD case never applies on the resolved USD packet.
  const eur = clone(table); for (const c of eur.cases) if (c.ticker === 'KBDC') c.currency = 'EUR';
  assert.ok(applyFinancialCases(clone(fixture.KBDC), { table: eur }).snapshot.timeseries.revenueQ.every(row => value(row) === null));
  // Absence: an ambiguous packet in a series without coverage (VCTR gross profit, one withheld false value on a
  // US/USD listing) stays context-changed; with a vendor currency the case applies (withheld as a known false value).
  const vi = fixture.VCTR.timeseries.grossProfitQEnds.indexOf('2025-12-31');
  const ambiguousVctr = clone(fixture.VCTR); ambiguousVctr.meta.ccyAmbiguous = true;
  const uncovered = fn => {
    const row = fn(ambiguousVctr).snapshot.timeseries.grossProfitQ[vi];
    assert.equal(value(row), null);
    assert.equal(row.financialMissing?.reasonCode, 'context-changed');
  };
  uncovered(applyFinancialCases);
  const plainVctr = applyFinancialCases(clone(fixture.VCTR)).snapshot.timeseries.grossProfitQ[vi];
  assert.equal(value(plainVctr), null); assert.equal(plainVctr.financialCorrection.replacementNativeValue, null);
  // Presence: OXLC is now a covered series, so even an ambiguous OXLC packet takes its verified USD values.
  const ambiguousOxlc = clone(fixture.OXLC); ambiguousOxlc.meta.ccyAmbiguous = true;
  assert.deepEqual(norm(applyFinancialCases(ambiguousOxlc).snapshot, 'revenueQ'), [94000000, 124000000, 121161000, null]);
  assert.equal(value(applyFinancialCases(clone(fixture.OXLC)).snapshot.timeseries.revenueQ[0]), 94000000);
  // Unchanged rule for a packet with a vendor currency: same correction.
  const known = clone(fixture.KBDC); known.meta.ccyAmbiguous = false;
  assert.equal(value(applyFinancialCases(known).snapshot.timeseries.revenueQ[0]), 55703000);
  // Break-once in memory (presence): the old blanket ccyAmbiguous rule withholds KBDC's verified cells.
  const old = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    "  if (!m || m.fxConversionFailed || (m.ccyAmbiguous && !usdListing(m)) || (m.source && !/^yahoo/i.test(m.source))) return null;",
    "  if (!m || m.fxConversionFailed || m.ccyAmbiguous || (m.source && !/^yahoo/i.test(m.source))) return null;"));
  assert.throws(() => corrected(old.applyFinancialCases), assert.AssertionError); breaks++;
  // Break-once in memory (absence): without the exchange check an LSE USD packet would take the cases.
  const loose = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    "  /^(NYSE|NYSE American|NYSEArca|NasdaqGS|NasdaqGM|NasdaqCM|Cboe US)$/.test(m.exchangeName || '');", '  true;'));
  assert.throws(() => withheld(m => { m.exchangeName = 'LSE'; }, loose.applyFinancialCases), assert.AssertionError); breaks++;
  // Break-once in memory (absence): without the trading-currency check a EUR-traded packet would take USD cases.
  const anyCcy = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    "const usdListing = m => m.tradingCurrency === 'USD' && m.tradingCurrencyAssumed === false && m._ccyMissingCompletely !== true &&",
    'const usdListing = m => m.tradingCurrencyAssumed === false && m._ccyMissingCompletely !== true &&'));
  assert.throws(() => withheld(tradingEur, anyCcy.applyFinancialCases), assert.AssertionError); breaks++;
  // Break-once in memory (absence): without the coverage gate the uncovered ambiguous packet takes its case.
  const ungated = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    '    if (!env || ambiguousUncovered || env.currency !== c.currency || matches.length !== 1 || !unitOk) {',
    '    if (!env || env.currency !== c.currency || matches.length !== 1 || !unitOk) {'));
  assert.throws(() => uncovered(ungated.applyFinancialCases), assert.AssertionError); breaks++;
  // Break-once in memory (absence): without the country check a USD listing of a foreign company would take USD cases.
  const anyCountry = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s, "  m.country === 'United States' &&", '  true &&'));
  assert.throws(() => withheld(m => { m.country = 'United Kingdom'; }, anyCountry.applyFinancialCases), assert.AssertionError); breaks++;
  // Absence (review round 2): the coverage gate is per field. Covered revenueQ does not open an uncovered
  // flagged grossProfitQ case on the same ambiguous packet.
  const gpPacket = clone(fixture.KBDC);
  gpPacket.timeseries.grossProfitQ = [{ value: 1e6 }, ...gpPacket.timeseries.grossProfitQ.slice(1)];
  gpPacket.timeseries.grossProfitQEnds = gpPacket.timeseries.revenueQEnds.slice();
  const gpTable = clone(table);
  // A withheld false value needs no coverage, so the grossProfitQ series stays uncovered while revenueQ is covered.
  gpTable.cases.push({ ...clone(kbdc[0]), caseId: 'test-kbdc-gp', field: 'grossProfitQ', period: gpPacket.timeseries.revenueQEnds[0],
    expectedBadValue: 1e6, replacementValue: null });
  const gpWithheld = fn => {
    const row = fn(clone(gpPacket), { table: gpTable }).snapshot.timeseries.grossProfitQ[0];
    assert.equal(value(row), null); assert.equal(row.financialMissing?.reasonCode, 'context-changed');
  };
  gpWithheld(applyFinancialCases);
  const fieldBlind = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    '    const ambiguousUncovered = snapshot.meta?.ccyAmbiguous && !config.coverage.some(v => listed(v, ticker) && v.field === c.field);',
    '    const ambiguousUncovered = snapshot.meta?.ccyAmbiguous && !config.coverage.some(v => listed(v, ticker));'));
  assert.throws(() => gpWithheld(fieldBlind.applyFinancialCases), assert.AssertionError); breaks++;
});

// Confirmed cells (expectedBadValue === replacementValue) replace the removed singleFalseValue opt-out (deleted
// together with its tests): OXLC now has coverage through its last verified quarter, so a new false vendor zero is
// withheld instead of showing -100 % growth.
test('confirmed cells: OXLC today unchanged; a next vendor quarter (also 0) is withheld; a moved confirmed cell is withheld', () => {
  const axes = require('../src/scoring/axes.js');
  const oxlc = table.cases.filter(x => x.ticker === 'OXLC');
  assert.deepEqual(oxlc.map(c => [c.period, c.expectedBadValue, c.replacementValue]), [['2026-03-31', 0, 94000000], ['2024-09-30', 0, null],
    ['2025-06-30', 124000000, 124000000], ['2025-03-31', 121161000, 121161000]]);
  assert.ok(!table.cases.some(c => Object.hasOwn(c, 'singleFalseValue')), 'The single-cell flag is gone');
  const rounded = oxlc.find(c => c.period === '2026-03-31');
  assert.ok(/gerundet/.test(rounded.reason) && /issuer-rounded/.test(rounded.sources[0].unit), 'Rounding is recorded in the entry');
  // Entry guard: a vendor value copied under a "korrigiert" reason, or a "bestätigt" reason on a changed value, is rejected.
  const copied = clone(table); copied.cases.find(c => c.caseId === 'carg-2025-12-31-revenueQ').replacementValue = 209093000;
  const mislabelled = clone(table); mislabelled.cases.find(c => c.caseId === 'carg-2026-06-30-revenueQ').replacementValue = 250971001;
  const entryGuard = lib => {
    assert.throws(() => lib.validateTable(copied), /Invalid confirmed cell .*CARG\|revenueQ\|2025-12-31/);
    assert.throws(() => lib.validateTable(mislabelled), /Invalid confirmed cell .*CARG\|revenueQ\|2026-06-30/);
  };
  entryGuard({ validateTable });
  const unguarded = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    "    if ((c.expectedBadValue === c.replacementValue) !== /bestätigt:/.test(c.reason)) throw new Error('Invalid confirmed cell (value and reason disagree): ' + key);", ''));
  assert.throws(() => entryGuard(unguarded), assert.AssertionError); breaks++;
  assert.deepEqual(table.coverage.filter(v => v.ticker === 'OXLC'), [{ ticker: 'OXLC', field: 'revenueQ', coversThrough: '2026-03-31' }]);
  const today = fn => {
    const input = clone(fixture.OXLC), r = fn(input);
    assert.deepEqual(norm(r.snapshot, 'revenueQ'), [94000000, 124000000, 121161000, null]);
    assert.ok(!r.events.some(e => e.status === 'stale'));
    // Confirmed rows stay byte-identical to the vendor rows: no marker, no visible reason.
    for (const i of [1, 2]) assert.equal(serial(r.snapshot.timeseries.revenueQ[i]), serial(input.timeseries.revenueQ[i]));
    assert.ok(!r.events.some(e => [1, 2].includes(e.index)), 'No event for a confirmed cell');
    assert.equal(axes.revGrowthLevel(r.snapshot).toFixed(1), '-22.4', '94.0 vs 121.161 million');
  };
  today(applyFinancialCases);
  // A next vendor quarter is not verified: withheld (period-after-coverage), whether it is a false 0 or a plausible value.
  const withheldNext = (fn, v, config) => {
    const r = fn(nextQuarter(clone(fixture.OXLC), v), config ? { table: config } : undefined), row = r.snapshot.timeseries.revenueQ[0];
    assert.equal(value(row), null);
    assert.equal(row.financialMissing?.reasonCode, 'period-after-coverage');
    assert.ok(r.events.some(e => e.status === 'stale' && e.period === '2026-09-30'));
    assert.notEqual(axes.revGrowthLevel(r.snapshot), -100, 'never the old -100 %');
  };
  withheldNext(applyFinancialCases, 0); withheldNext(applyFinancialCases, 95e6);
  // Absence: a vendor change of a confirmed cell, or the known false zero on a shifted end date, is withheld.
  const moved = clone(fixture.OXLC); moved.timeseries.revenueQ[1].value = 125e6;
  const m = applyFinancialCases(moved).snapshot.timeseries.revenueQ[1];
  assert.equal(value(m), null); assert.equal(m.financialMissing.reasonCode, 'vendor-value-changed');
  const shifted = clone(fixture.OXLC); shifted.timeseries.revenueQEnds[0] = '2026-03-30';
  const sh = applyFinancialCases(shifted).snapshot.timeseries.revenueQ[0];
  assert.equal(value(sh), null); assert.equal(sh.financialMissing.reasonCode, 'period-not-verified');
  // A confirmed cell gives the table authority over its series, so coverage is required.
  const noCoverage = clone(table); noCoverage.coverage = noCoverage.coverage.filter(v => v.ticker !== 'OXLC');
  assert.throws(() => validateTable(noCoverage), /Missing financial coverage: OXLC\|revenueQ/);
  const confirmedOnly = clone(noCoverage);
  confirmedOnly.cases = confirmedOnly.cases.filter(c => c.ticker !== 'OXLC' || c.expectedBadValue === c.replacementValue);
  const needsCoverage = lib => assert.throws(() => lib.validateTable(confirmedOnly), /Missing financial coverage: OXLC\|revenueQ/);
  needsCoverage({ validateTable });
  const exempt = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    '    if (allowed.has(c.field) && c.replacementValue !== null && !c.cellOnly) for (const t of listings(c)) basisWrong.add(`${t}|${c.field}`);',
    '    if (allowed.has(c.field) && c.replacementValue !== null && !c.cellOnly && c.expectedBadValue !== c.replacementValue) for (const t of listings(c)) basisWrong.add(`${t}|${c.field}`);'));
  assert.throws(() => needsCoverage(exempt), assert.AssertionError); breaks++;
  // Break-once in memory (presence): if confirmed periods do not count as verified, today's true quarters are withheld.
  const unconfirmed = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    '    const verified = new Set(config.cases.filter(c => listed(c, ticker) && c.field === field).map(c => c.period));',
    '    const verified = new Set(config.cases.filter(c => listed(c, ticker) && c.field === field && c.expectedBadValue !== c.replacementValue).map(c => c.period));'));
  assert.throws(() => today(unconfirmed.applyFinancialCases), assert.AssertionError); breaks++;
  // Break-once in memory (presence): without the unchanged-cell exit a confirmed row gains a correction marker.
  const marked = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s, '    if (old === replacement) continue;', ''));
  assert.throws(() => today(marked.applyFinancialCases), assert.AssertionError); breaks++;
  // Break-once on test data (absence): the former shape (OXLC without coverage) lets the next vendor zero through.
  const oldShape = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s,
    "  for (const key of basisWrong) if (!covered.has(key)) throw new Error('Missing financial coverage: ' + key);", ''));
  assert.throws(() => withheldNext(oldShape.applyFinancialCases, 0, noCoverage), assert.AssertionError); breaks++;
});

// SEC double check 01.10. (CARG, PLUS, DCO, INFQ) and SLC Agricola: both series covered; every stored quarter is an
// issuer value (replaced or confirmed). The board's growth pair stays formable with issuer values.
test('covered company series: growth pair formable with issuer values; next quarter withheld per field; VCTR false value withheld', () => {
  const axes = require('../src/scoring/axes.js');
  const pairs = { CARG: [250971, 221998], PLUS: [649113, 642775], DCO: [224492, 200803], INFQ: [13538, 5277], 'SLCE3.SA': [2175612, 1862135] };
  const growth = fn => {
    for (const [ticker, [now, ago]] of Object.entries(pairs)) {
      const r = fn(clone(fixture[ticker]));
      assert.ok(!r.events.some(e => e.status === 'stale'), ticker + ' no stale');
      assert.ok(Math.abs(axes.revQuartalsYoY(r.snapshot) - (now / ago - 1)) < 1e-12, ticker + ' quarterly leg from issuer values');
      for (const field of ['revenueQ', 'grossProfitQ']) assert.ok(norm(r.snapshot, field).every(Number.isFinite), ticker + ' ' + field + ' complete');
    }
  };
  growth(applyFinancialCases);
  // A next vendor quarter of gross profit is withheld as well (coverage is per field), revenue untouched.
  for (const ticker of Object.keys(pairs)) {
    const s = clone(fixture[ticker]), ts = s.timeseries;
    ts.grossProfitQ = [{ value: 1e6 }, ...ts.grossProfitQ].slice(0, ts.grossProfitQ.length);
    ts.grossProfitQEnds = ['2026-09-30', ...ts.grossProfitQEnds].slice(0, ts.grossProfitQEnds.length);
    const r = applyFinancialCases(s);
    assert.equal(r.snapshot.timeseries.grossProfitQ[0].financialMissing?.reasonCode, 'period-after-coverage', ticker);
    assert.equal(r.events.filter(e => e.status === 'stale').length, 1, ticker);
  }
  // VCTR (impossible Q4 2025 gross profit, no gross-profit line filed) and Celesc (2Q25 gross profit matches no filed line):
  // the one false value is withheld, never estimated; the other quarters and revenue stay as stored.
  // G31 switch (18.10.2026): VCTR reports no gross profit at all, so its other vendor quarters are withheld as well
  // (nine holds BLSH/VCTR, otherwise the newest-period overview would show them); Celesc keeps the one-cell hold.
  for (const [ticker, period] of [['VCTR', '2025-12-31'], ['CLSC3.SA', '2025-06-30']]) {
    const v = applyFinancialCases(clone(fixture[ticker])).snapshot, vi = fixture[ticker].timeseries.grossProfitQEnds.indexOf(period);
    assert.deepEqual(norm(v, 'grossProfitQ'), norm(fixture[ticker], 'grossProfitQ').map((x, i) => i === vi || ticker === 'VCTR' ? null : x), ticker);
    assert.equal(serial(v.timeseries.revenueQ), serial(fixture[ticker].timeseries.revenueQ));
    assert.ok(!table.coverage.some(x => x.ticker === ticker), 'A withheld value alone needs no coverage');
  }
  // Break-once on test data: without the verified SLC year-ago quarter the partner is withheld and the pair is gone.
  const broken = clone(table); broken.cases = broken.cases.filter(c => c.caseId !== 'slce3.sa-2025-06-30-revenueQ');
  assert.throws(() => growth(s => applyFinancialCases(s, { table: broken })), assert.AssertionError); breaks++;
});

// 01.10. (annual cells): every reader of the annual series treats a withheld year as missing, through the real code.
test('annual readers: INFQ badge, gross-profit growth and annual fallback empty; CARG without 2022; OTF back on the board', () => {
  const axes = require('../src/scoring/axes.js'), { overviewMetric } = require('../src/scoring/overview.js');
  const score = require('../src/scoring/score.js'), formulas = require('../src/scoring/formulas/index.js');
  const noAnnual = clone(table); noAnnual.cases = noAnnual.cases.filter(c => c.periodType === '3M'); noAnnual.statementScales = [];
  const infq = cfg => applyFinancialCases(clone(fixture.INFQ), cfg && { table: cfg }).snapshot;
  const { withG31Variant } = require('../lib/g31-recency.js'), { overviewShadow } = require('../src/scoring/overview.js');
  const readersInfq = s => {
    // G31 switch (18.10.2026): the annual GP reader stays empty (legacy arm); the live overview shows the newer
    // dated GP quarter pair instead and never the withheld annual years.
    assert.equal(withG31Variant('legacy', () => overviewMetric(s, {})).value, null, 'badge empty');
    assert.notEqual(overviewShadow(s, 'gp').period.basis, 'year');
    assert.equal(axes.gpGrowth(s), null); assert.equal(axes.revAnnualLegYoY(s), null); assert.equal(axes.dilution(s), null);
    // The next vendor quarter is withheld (period-after-coverage): growth is empty, not the FY2024/FY2023 pair (+163.3 %).
    assert.equal(axes.revGrowthLevel(applyFinancialCases(nextQuarter(clone(fixture.INFQ))).snapshot), null);
    assert.ok(financialReasons(s).some(r => r.startsWith('Jahreszahlen fehlen:')));
  };
  readersInfq(infq());
  assert.equal(axes.revGrowthLevel(require('./helpers/dated-series.js').withEnds(applyFinancialCases(nextQuarter(clone(fixture.INFQ)), { table: noAnnual }).snapshot)).toFixed(2), '163.34');
  assert.throws(() => readersInfq(infq(noAnnual)), assert.AssertionError); breaks++;
  // CARG: 2025/2024 badge and growth unchanged; the margin path starts in 2023 (same basis), not in 2022 with CarOffer.
  const { withEnds } = require('./helpers/dated-series.js');
  const carg = withEnds(applyFinancialCases(clone(fixture.CARG)).snapshot), cargOld = withEnds(applyFinancialCases(clone(fixture.CARG), { table: noAnnual }).snapshot);
  assert.equal(overviewMetric(carg, {}).value, overviewMetric(cargOld, {}).value);
  assert.equal(axes.revAnnualLegYoY(carg), axes.revAnnualLegYoY(cargOld));
  assert.equal(axes.gpGrowth(carg).toFixed(6), (841513 / 727697 - 1 + 841513 / 906980 - 636611 / 698421).toFixed(6));
  assert.equal(axes.gpGrowth(cargOld).toFixed(6), (841513 / 727697 - 1 + 841513 / 906980 - 657553 / 1655035).toFixed(6));
  // OTF: scored again with the verified quarters; the revenue badge is empty and the reason is visible.
  const otf = applyFinancialCases(clone(fixture.OTF)).snapshot;
  assert.equal(otf.meta.financialDataIssue, undefined);
  const scored = score.scoreUniverse([otf], formulas)[0];
  assert.notEqual(scored.reason, 'data-suspect'); assert.equal(scored.formulaId, 'financials');
  // G31 switch (18.10.2026): the revenue badge uses the revenue-column candidate (the verified quarter pair);
  // the annual badge of the legacy arm stays empty because the false annual cells are withheld.
  assert.equal(overviewMetric(otf, { gpClass: 'degenerate' }).value * 100, axes.revGrowthLevel(otf));
  assert.equal(withG31Variant('legacy', () => overviewMetric(otf, { gpClass: 'degenerate' })).value, null);
  assert.equal(axes.revAnnualLegYoY(otf), null);
  assert.equal((axes.revQuartalsYoY(otf) * 100).toFixed(2), (338032 / 319467 * 100 - 100).toFixed(2));
  assert.ok(financialReasons(otf).some(r => r.startsWith('Jahresumsatz fehlt:')));
});

// Review round 2: KBDC carries a vendor ANNUAL revenue series that contradicts its SEC filings. It stays held off
// the boards with a visible reason: withholding its annual cells would put it back with a false profit streak
// ("0 Jahre, letzter Verlust 2025" from the SEC bulk operating income, which is the negated net expenses).
// OTF was held the same way until 01.10.; its four false annual cells are now withheld instead (test above).
// 01.10.: HOS (packet of a former company under a reused ticker), TYG (statements end 2017; re-checked 22.10.: the FY2025
// packet's revenue equals no N-CSR line, fixture refreshed), OLPX (delisted, all
// gross profits 0) are held the same way. 02.10.: HLX (retired ticker, price and market cap frozen since 01.09.).
// 02.10. review round 2: 2670.HK (pre-split price), ENGI3.SA (one class price x all classes), Z98.DE (JBS wrong count on
// a non-USD leg): wrong market caps the share-count table cannot carry; held until a price- or class-aware fix exists.
// E4 (02.10.): 2637.TW (Wisdom Marine reports in USD; the vendor packet is in TWD under a USD label).
// E5 (02.10.): 402340.KS (vendor revenue = issuer revenue plus equity-method gains; quarters before Q4 2025 not yet
// filed on the post-Dreamus basis, so no series on one basis exists today).
test('holds KBDC, HOS, TYG, OLPX, HLX, 2670.HK, ENGI3.SA, Z98.DE, 2637.TW, 402340.KS: off the boards with the reason; cases still apply; drift keeps the hold and warns', () => {
  const score = require('../src/scoring/score.js'), formulas = require('../src/scoring/formulas/index.js');
  for (const ticker of ['KBDC', 'HOS', 'TYG', 'OLPX', 'HLX', '2670.HK', 'ENGI3.SA', 'Z98.DE', '2637.TW', '402340.KS']) {
    const q = table.quarantines.find(x => x.ticker === ticker);
    const held = (fn, input = clone(fixture[ticker])) => {
      const r = fn(input);
      assert.equal(r.snapshot.meta.financialDataIssue?.caseId, q.caseId, ticker + ' held');
      assert.equal(score.isDataSuspect(r.snapshot, [], 'route'), true);
      const scored = score.scoreUniverse([r.snapshot], formulas)[0];
      assert.equal(scored.score, null);
      // TYG (22.10.2026): on the FY2025 packet the router already excludes the closed-end fund; the hold keeps its reason.
      if (ticker === 'TYG') assert.equal(scored.reason, 'non-operating-rev');
      else { assert.equal(scored.reason, 'data-suspect'); assert.equal(scored.reasonText, q.reason); }
      assert.ok(financialReasons(r.snapshot).includes(q.reason));
      return r;
    };
    const exact = held(applyFinancialCases);
    assert.ok(!exact.events.some(e => e.status === 'stale'), ticker + ': exact packet holds without warning');
    // Cases and hold together: every verified quarter is still the issuer value.
    for (const c of table.cases.filter(x => x.ticker === ticker)) {
      const i = exact.snapshot.timeseries[c.field + 'Ends'].indexOf(c.period), fx = fixture[ticker].meta.fxRateApplied;
      assert.equal(value(exact.snapshot.timeseries[c.field][i]), c.replacementValue === null ? null : c.replacementValue * fx);
    }
    // A drifted anchor never releases the hold; it warns until a human re-verifies.
    for (const anchor of q.fingerprint) {
      const other = clone(fixture[ticker]); const parent = anchor.path.slice(0, -1).reduce((x, k) => x[k], other);
      const key = anchor.path.at(-1);
      parent[key] = parent[key] === 0 ? 1 : parent[key] * 1.001; // a zero anchor (OLPX gross profit) drifts to 1
      const r = held(applyFinancialCases, other);
      assert.ok(r.events.some(e => e.status === 'stale' && e.reasonCode === 'quarantine-fingerprint-changed' && e.caseId === q.caseId));
    }
    // A new fiscal year in front of the vendor series is still the same packet: hold without warning.
    const rollover = clone(fixture[ticker]);
    for (const f of ['annualRev', 'annualNetIncome']) {
      rollover.annual[f].unshift({ value: null });
      if (Array.isArray(rollover.annual[f + 'Ends'])) rollover.annual[f + 'Ends'].unshift(null);
    }
    assert.ok(!held(applyFinancialCases, rollover).events.some(e => e.status === 'stale'));
    // Absence: the same packet under another ticker is not held.
    const unlisted = clone(fixture[ticker]); unlisted.meta.ticker = 'UNLISTED';
    assert.equal(applyFinancialCases(unlisted).snapshot.meta.financialDataIssue, undefined);
    // Break-once on test data: a table without this hold lets the row score again.
    const noHold = clone(table); noHold.quarantines = noHold.quarantines.filter(x => x.ticker !== ticker);
    assert.throws(() => held(s => applyFinancialCases(s, { table: noHold })), assert.AssertionError); breaks++;
  }
});

// E4 (02.10.): a replacement must trace to its own sources: equal to one numeric source value, the non-zero difference
// of two (longer period minus the shorter one it contains, e.g. year minus nine months), or within the explicit
// roundingStep of an issuer-rounded source. Cases without any numeric
// source value are exempt (legacy). validateTable runs at module load (a throw would stop every snapshot reader),
// so the rule is counted here against the real table: first every case that existed before E4, then all.
const e4Case = c => c.field === 'opIncQ' || ['HL', '002128.SZ'].includes(c.ticker);
// E5 (02.10.) companies are counted in their own tests.
const e5Case = c => ['402340.KS', '8020.T', 'CIG-C', '6269.T'].includes(c.ticker);
const traceKind = c => {
  const src = c.sources.filter(s => Number.isFinite(s.value)), r = c.replacementValue;
  if (r === null) return 'null';
  if (!src.length) return 'exempt';
  if (src.some(s => s.value === r)) return 'single';
  // Longer period minus the shorter period it contains (same start or same end); never a source minus itself.
  if (r !== 0 && src.some(a => src.some(b => a.start <= b.start && a.end >= b.end && a.start + a.end !== b.start + b.end &&
    a.value - b.value === r))) return 'difference';
  return src.some(s => s.roundingStep && Math.abs(r - s.value) <= s.roundingStep / 2) ? 'rounded' : 'none';
};
const TRACE_LINE = "    if (!traceable(c)) throw new Error('Replacement matches no source value: ' + key);";
test('replacement values trace to their sources: the whole real table passes, a typo throws at validation', () => {
  const count = cases => cases.reduce((m, c) => { const k = traceKind(c); m[k] = (m[k] || 0) + 1; return m; }, {});
  // The 162 cases of revision 2026-10-01c plus four annual P106 withholds:
  // 16 derived quarters (BDC Q4 cells, ARCC, INFQ, PSEC) and one issuer-rounded confirmation
  // (OXLC 2025-03-31, "$121.2 million") pass; none fails.
  assert.deepEqual(count(table.cases.filter(c => !e4Case(c) && !e5Case(c))), { single: 544, difference: 53, rounded: 4, exempt: 10, null: 217 }); // 27.12.2026 adds seven single-source years (Fairvest, China Great Wall Securities). 28.12.2026 gives 2022 of CJ CheilJedang its own row. 26.12.2026 adds the held year 2023 of CJ CheilJedang. 26.12.2026 adds six withheld quarters (korea). 22.12.2026 adds two single-source RemeGen quarters. 22.12.2026 (operating income) adds seven single-source years and one gross-profit quarter (SUNB). 22.12.2026 adds 32 single-source cells and five differences (fourth quarters 2025) of UWMC, CG, TPG and THC; one UWMC hold became a value. 19.12.2026 (W13) adds nine single-source cells (five Adani Green quarters, four Hachijuni years) and the GBM withhold. 07.11.2026 (Codex on #116): six Chennai gross-profit holds. 07.11.2026 adds three single-source Gujarat Energy quarters. 07.11.2026 (Talen) adds three single-source quarters and one half year minus Q2. 07.11.2026 (sd-hand-7) adds four single-source Hammerson years. Period gate round 3 adds 3 holds. 07.11.2026 (Kioxia) adds ten single-source revenue and gross-profit quarters and two year-minus-nine-months quarters. 07.11.2026 (sd-hand-4) adds 28: 16 single-source filed cells, six differences (Yuanta and Spartan half year minus second quarter, Guotai half year minus first quarter and year minus nine months) and six Bure holds. 07.11.2026: the Shriram fiscal year 2024 traces to one printed source value. 05.11.2026: the two Rocket September quarters trace to one printed source value each. 04.11.2026 (PR 103): the three Delivery Hero holds become filed values and two quarters are confirmed. 04.11.2026 adds 114 single-source filed quarters and years. 02.11.2026 adds 53 single-source filed quarters and 13 annual holds. PR #49 adds Pepco and Jio two quarters; The check of the data run of 31.10.2026 adds two holds. The definition rows of 31.10.2026 add twelve single-source values (BRBI seven, GAU five years) and one year minus nine months; the six GAU quarters count in the next line. SEC comparison of the foreign filers 30.10.2026 adds 29 single-source and 6 withheld cells. // The board-top check of 30.10.2026 adds 15 single-source values, two differences (600292.SS) and 14 holds. SEC comparison 30.10.2026 adds 36 single-source, 4 derived and 23 withheld cells. // Triage 24.10.2026 adds six single-source revenue corrections and four differences (2855.TW and 6005.TW: Q2 2026, Q3 2025, Q2 2025 single; Q1 2026 half year minus Q2, Q4 2025 year minus nine months) and 28 holds (UWMC one, MPHC.QA six, FRNM two, ESDS.NS two, ROB.WA one, 2855.TW and 6005.TW five gross-profit quarters and three annual lines each; the 6005.TW opIncQ holds and the 2855.TW opIncQ corrections count under E4). 24.10.2026 (lane 3) adds two single-source INFRAC.SW operating-income years (EBIT, annual report 2025). 24.10.2026 (lane 2) adds two single-source INFRAC.SW revenue years, one difference (603993.SS Q2 2026), three issuer-rounded 603993.SS confirmations and six holds (603993.SS gross profit four, INFRAC.SW revenue two; its two opIncQ holds count under E4). 24.10.2026 adds six single-source confirmations or corrections (2498.HK four, 300277.SZ two), two differences (300277.SZ Q2 2026 and restated Q2 2025) and six holds (300277.SZ revenue and gross profit, 002379.SZ two, EYDAP.AT, MIN.AX; the 300277.SZ opIncQ hold is counted under E4); P276 adds four single-source TWE.AX operating-income years and nine Kinnevik revenue holds; G31 switch adds nine quarterly GP holds (BLSH, VCTR) and two non-opIncQ 000599.SZ holds; P168f adds three direct-source confirmations and one null hold; 18.10.2026 adds 7 single-source and 6 derived revenue/gross-profit cells and 7 holds (four annual, three quarterly).
  // E4 operating income: 22 single-source, 3 derived; the two Dian Tou opIncQ cells are withheld (null).
  assert.deepEqual(count(table.cases.filter(c => c.field === 'opIncQ')), { single: 60, difference: 14, null: 40 }); // 22.12.2026 (reversed signs) adds 22 single-source quarters, three differences (AVAV, LB, WS) and three holds (IE, two of 4565.T). 22.12.2026 withholds three Tenet quarters (one-off termination revenue). 07.11.2026: Kioxia adds five single-source operating-profit quarters and one year minus nine months. 04.11.2026 (Galiano): the two GAU Q1 cells are half year minus Q2 of the newer report. 04.11.2026 (PR 103) withholds five CarMax quarters (no operating line in the filings). 01.11.2026 withholds the mixed June quarter of 1088.HK. The definition rows of 31.10.2026 put six GAU quarters on the filed line. The board-top check of 30.10.2026 withholds four operating-income quarters (IOS.DE two, 600292.SS two). SEC comparison 30.10.2026 withholds seven operating-income quarters. // Triage 24.10.2026: 2855.TW five operating-profit quarters (three single-source, two differences), 6005.TW five quarters withheld. 24.10.2026: INFRAC.SW Q1 2026 and Q1 2025 withheld (lane 2); 24.10.2026: 300277.SZ Q2 2025 withheld (pre-merger basis). 18.10.2026: CDR.WA five cells (Q4 2025 withheld), 000552.SZ Q2 2025 withheld; P268: 000599.SZ Q2 2025 withheld. 23.10.2026: CIG-C Q2 2026 and Q2 2025 single-source, Q1 2026 six months minus Q2, Q3/Q4 2025 withheld.
  assert.equal(count(table.cases).none, undefined);
  assert.equal(validateTable(clone(table)).cases.length, table.cases.length);
  // Presence: a typo in a single-source, a derived and an issuer-rounded case each rejects the whole table.
  const typo = (id, mutate) => { const x = clone(table); mutate(x.cases.find(c => c.caseId === id)); return x; };
  const bad = [typo('slce3.sa-2026-06-30-opIncQ', c => { c.replacementValue -= 1000; }),
    typo('slce3.sa-2025-12-31-opIncQ', c => { c.replacementValue -= 1000; }),
    typo('oxlc-2025-03-31-revenueQ', c => { c.replacementValue = c.expectedBadValue = 121100000; }),
    // Round 2 (review of b7c8abf): 0 is no difference of two sources (a source minus itself), a derived quarter
    // is the longer period minus the shorter one (nine months minus year is the sign-flipped value), and a
    // rounded source needs an explicit roundingStep (no tolerance read from trailing zeros).
    typo('slce3.sa-2026-06-30-opIncQ', c => { c.replacementValue = 0; }),
    typo('arcc-2025-12-31-revenueQ', c => { c.replacementValue = 0; }),
    // Without periods on the sources only the zero guard stops a source minus itself.
    typo('slce3.sa-2026-06-30-opIncQ', c => { c.replacementValue = 0; c.sources.forEach(s => { delete s.start; delete s.end; }); }),
    typo('slce3.sa-2025-12-31-opIncQ', c => { c.replacementValue = -209162000; }),
    typo('oxlc-2025-03-31-revenueQ', c => { c.replacementValue = c.expectedBadValue = 121150000; delete c.sources[0].roundingStep; })];
  // Round 2 (review 7ed68f1, finding 4): a traced value must be for the case's own quarter. Swapping the periods of
  // two cases (values and sources kept) throws: a single source and a same-start difference (year minus nine months)
  // for Kanematsu, a single source and a same-end difference (six months minus Q2) for Cemig. The 52/53-week
  // quarters of DCO (source ends up to 4 days off the calendar quarter) pass with the whole real table above.
  const swap = (a, b) => { const x = clone(table), [p, q] = [a, b].map(id => x.cases.find(c => c.caseId === id)); [p.period, q.period] = [q.period, p.period]; return x; };
  bad.push(swap('8020.t-2026-06-30-revenueQ', '8020.t-2026-03-31-revenueQ'), swap('cig-c-2026-06-30-grossProfitQ', 'cig-c-2026-03-31-grossProfitQ'));
  // Absence: within the issuer's rounding (121.15 vs "121.2 million") and an exempt legacy case (no source value) pass.
  const ok = [typo('oxlc-2025-03-31-revenueQ', c => { c.replacementValue = c.expectedBadValue = 121150000; }),
    typo('htgc-2026-06-30-revenueQ', c => { c.replacementValue += 1; })];
  const guard = lib => { for (const x of bad) assert.throws(() => lib.validateTable(x), /Replacement matches no source value/); for (const x of ok) lib.validateTable(x); };
  guard({ validateTable });
  // Break-once in memory (whole-line anchor): without the rule every typo validates silently.
  const unguarded = moduleCopy('lib/financial-known-cases.js', s => replaceLine(s, TRACE_LINE, ''));
  assert.throws(() => guard(unguarded), assert.AssertionError); breaks++;
});

// E4 Part A (02.10.): quarterly operating income (opIncQ) in the hand table, same semantics as revenue and gross
// profit: exact vendor value per period, coverage through the last verified quarter, withheld on drift.
// Round 2 (review of b7c8abf): HIVE is not in the table. Its "(Loss) income from operations" is the line after
// investment and derivative fair-value changes, other income and finance expense, directly before tax expense; its
// XBRL tags it pre-tax and has no OperatingIncomeLoss fact. No issuer operating line, no entry: vendor stays.
const OPINC = ['SLCE3.SA', 'INFQ', 'CARG', 'PLUS', 'DCO'];
const ALLOWED_LINE = "const allowed = new Set(['revenueQ', 'grossProfitQ', 'opIncQ']);";
test('opIncQ: five companies x five covered quarters, none unverified; readers on the fixed day; drift withheld', () => {
  const axes = require('../src/scoring/axes.js'), { profitTierOf } = require('../src/scoring/profit-tier.js');
  const { newestQtrSuspect } = require('../src/scoring/lamps.js');
  const score = require('../src/scoring/score.js'), formulas = require('../src/scoring/formulas/index.js');
  const cal = require('../board-history/2026-10-01/calibration.json');
  const bounds = cal.winsorBounds.opMargin;
  const op = table.cases.filter(c => c.field === 'opIncQ' && OPINC.includes(c.ticker));
  assert.deepEqual(OPINC.map(t => op.filter(c => c.ticker === t).length), [5, 5, 5, 5, 5]);
  assert.equal(op.length, 25);
  assert.equal(table.cases.filter(c => c.field === 'opIncQ').length, 114, 'plus 28 quarters with a wrong operating income of 22.12.2026, plus three withheld Tenet quarters of 22.12.2026, plus six Kioxia quarters of 07.11.2026, plus five CarMax quarters of 04.11.2026, plus the mixed June quarter of 1088.HK of 01.11.2026, plus the six GAU quarters of 31.10.2026, plus the two holds of ranks 11 to 25 of 30.10.2026, the four holds of the board-top check 30.10.2026, the seven withheld cells of the SEC comparison 30.10.2026, the two withheld Dian Tou cells, the six 18.10.2026 cells (CDR.WA five, 000552.SZ one), the P268 000599.SZ hold, the five 23.10.2026 CIG-C cells, the 24.10.2026 300277.SZ hold, the two INFRAC.SW holds and the ten triage cells (2855.TW five corrected, 6005.TW five withheld)');
  assert.deepEqual(table.coverage.filter(v => v.field === 'opIncQ').map(v => v.ticker + '|' + v.coversThrough).sort(),
    [...[...OPINC, 'CDR.WA', 'CIG-C', '2855.TW', 'GAU'].map(t => t + '|2026-06-30'), 'KMX|2026-08-31', '285A.T|2026-09-30'].sort()); // 07.11.2026: Kioxia operating profit, every stored quarter filed or confirmed (tests/hand-table-kioxia-20261107.test.js). 04.11.2026: KMX opIncQ, all null (tests/hand-table-kmx-20261101.test.js); 18.10.2026: CDR.WA opIncQ (tests/hand-table-20261018.test.js); 23.10.2026: CIG-C opIncQ (CIG-C test below); triage 24.10.2026: 2855.TW opIncQ (tests/hand-table-triage-20261024.test.js)
  const noOp = clone(table); noOp.cases = noOp.cases.filter(c => c.field !== 'opIncQ'); noOp.coverage = noOp.coverage.filter(v => v.field !== 'opIncQ');
  const readers = s => ({ trajectory: axes.marginTrajectory(s, bounds), tier: profitTierOf(s), lamp: newestQtrSuspect(s) });
  // Raw marginTrajectory (newest minus oldest present margin) before -> after; the other three companies are
  // corrected only in middle cells, so all three readers stay unchanged until November.
  const moved = { 'SLCE3.SA': [0, 0.067951], INFQ: [-1.357418, -1.377674] };
  for (const t of OPINC) {
    const r = applyFinancialCases(clone(fixture[t])), fx = fixture[t].meta.fxRateApplied;
    assert.ok(!r.events.some(e => e.field === 'opIncQ' && e.status === 'stale'), t + ' no opIncQ withheld');
    assert.ok(!r.events.some(e => e.reasonCode === 'period-not-verified'), t + ' zero period-not-verified');
    assert.deepEqual(norm(r.snapshot, 'opIncQ'), r.snapshot.timeseries.opIncQEnds.map(p =>
      op.find(c => c.ticker === t && c.period === p).replacementValue * fx), t + ' every quarter is an issuer value');
    const before = readers(applyFinancialCases(clone(fixture[t]), { table: noOp }).snapshot), after = readers(r.snapshot);
    if (moved[t]) assert.deepEqual([before.trajectory, after.trajectory].map(x => +x.toFixed(6)), moved[t], t);
    else assert.deepEqual(after, before, t + ' readers unchanged');
    assert.equal(after.tier, before.tier); assert.equal(after.lamp, before.lamp);
  }
  // CARG, PLUS, DCO: the scored row is byte-identical on the fixed day (stored calibration of 01.10.).
  for (const t of ['CARG', 'PLUS', 'DCO']) {
    const row = cfg => score.scoreUniverse([applyFinancialCases(clone(fixture[t]), cfg && { table: cfg }).snapshot], formulas, { refCalibration: cal })[0];
    assert.equal(serial(row()), serial(row(noOp)), t + ' scored row byte-identical');
  }
  // A new vendor quarter is withheld until it is verified (empty trajectory, never the vendor value or 0).
  const next = clone(fixture.INFQ), ts = next.timeseries;
  ts.opIncQ = [{ value: -1e6 }, ...ts.opIncQ].slice(0, 5); ts.opIncQEnds = ['2026-09-30', ...ts.opIncQEnds].slice(0, 5);
  const nq = applyFinancialCases(next);
  assert.equal(nq.snapshot.timeseries.opIncQ[0].financialMissing?.reasonCode, 'period-after-coverage');
  assert.equal(nq.events.filter(e => e.status === 'stale').length, 1);
  assert.equal(axes.marginTrajectory(nq.snapshot, bounds), null);
  // A changed vendor value and a changed currency are withheld (vendor-value-changed, context-changed).
  const restated = clone(fixture.INFQ); restated.timeseries.opIncQ[2].value += 1;
  assert.equal(applyFinancialCases(restated).snapshot.timeseries.opIncQ[2].financialMissing?.reasonCode, 'vendor-value-changed');
  const eur = clone(fixture['SLCE3.SA']); eur.meta.reportingCurrencyOriginal = 'EUR';
  assert.ok(applyFinancialCases(eur).snapshot.timeseries.opIncQ.every(row => row.financialMissing?.reasonCode === 'context-changed'));
  // Absence: the identical packet under another ticker stays byte for byte.
  const other = clone(fixture.INFQ); other.meta.ticker = 'UNLISTED';
  assert.equal(applyFinancialCases(other).snapshot, other);
  // Absence: HIVE and HIVE.TO keep the vendor packet byte for byte (no case, no coverage, no event).
  for (const t of ['HIVE', 'HIVE.TO']) {
    const hive = clone(fixture.HIVE); hive.meta.ticker = t;
    const hr = applyFinancialCases(hive);
    assert.equal(hr.snapshot, hive); assert.equal(hr.events.length, 0, t + ' untouched');
  }
  // Break-once in memory (whole-line anchor): without opIncQ in the field list the table is rejected at load.
  const guard = lib => assert.equal(lib.validateTable(clone(table)).cases.length, table.cases.length);
  guard({ validateTable });
  assert.throws(() => guard(moduleCopy('lib/financial-known-cases.js', s => replaceLine(s, ALLOWED_LINE,
    "const allowed = new Set(['revenueQ', 'grossProfitQ']);"))), /Invalid or duplicate financial case: CARG\|opIncQ/); breaks++;
});

// P177 replaces the old gross-profit hold with nine sourced recast values; FY2022 stays unverified and missing.
test('HL: recast annual values and readers, older gaps, drift, undated input and HL.SW remain guarded', () => {
  const axes = require('../src/scoring/axes.js'), { overviewMetric } = require('../src/scoring/overview.js');
  const noHl = clone(table); noHl.cases = noHl.cases.filter(c => c.ticker !== 'HL');
  const r = applyFinancialCases(clone(fixture.HL)), hl = r.snapshot, old = applyFinancialCases(clone(fixture.HL), { table: noHl }).snapshot;
  assert.deepEqual(norm(old, 'annualGP'), [622203000, 198210000, 112949000, 116156000]);
  assert.deepEqual(norm(hl, 'annualGP'), [509805000, 183184000, 101271000, null]); // P177 restores the three verified recast gross profits.
  assert.deepEqual(norm(hl, 'annualRev'), [1103902000, 720246000, 542549000, null]);
  assert.deepEqual(norm(hl, 'annualOpInc'), [396409000, 123762000, 12009000, null]);
  assert.deepEqual([0, 1, 2].map(i => hl.annual.annualGP[i].financialCorrection.caseId), ['hl-2025-12-31-annualGP', 'hl-2024-12-31-annualGP', 'hl-2023-12-31-annualGP']);
  for (const field of ['annualRev', 'annualGP', 'annualOpInc']) {
    assert.equal(hl.annual[field][3].financialMissing.reasonCode, 'annual-older-than-cases', 'FY2022 lacks a recast source');
  }
  assert.ok(!r.events.some(e => e.status === 'stale'));
  // P177 changes revenue and operating income; unsupported net income and every quarter stay byte for byte.
  assert.equal(serial(hl.annual.annualNetIncome), serial(fixture.HL.annual.annualNetIncome));
  assert.equal(serial(hl.timeseries), serial(fixture.HL.timeseries));
  // P177 restores the recast badge and gross-profit growth and changes the annual revenue-based axes.
  // G31 switch (18.10.2026): the annual GP badge is the legacy arm; the live overview shows the newer dated GP
  // quarter pair, which P177 does not touch (every quarter stays byte for byte).
  const { withG31Variant } = require('../lib/g31-recency.js');
  assert.equal(withG31Variant('legacy', () => overviewMetric(old, {})).value.toFixed(3), '2.139');
  assert.equal(withG31Variant('legacy', () => overviewMetric(hl, {})).value.toFixed(3), '1.783');
  assert.equal(overviewMetric(hl, {}).value, overviewMetric(old, {}).value);
  assert.equal(overviewMetric(hl, {}).value.toFixed(3), '1.108');
  assert.equal(axes.gpGrowth(old).toFixed(6), '2.414778'); assert.equal(axes.gpGrowth(hl).toFixed(6), '2.058185');
  for (const f of ['revGrowthLevel', 'marginTrajectory']) assert.equal(axes[f](hl), axes[f](old), f);
  for (const [f, before, after] of [['revAcceleration', '0.239095937', '0.205151068'],
    ['dilution', '-0.006982122', '-0.007619628'], ['capitalEfficiency', '0.072783059', '0.046983776']]) {
    assert.deepEqual([axes[f](old).toFixed(9), axes[f](hl).toFixed(9)], [before, after], f);
  }
  assert.ok(financialReasons(hl).some(t => t.startsWith('Jahresbruttogewinn korrigiert:')));
  // Drift: a new year in front (or a restated value) withholds the whole series and warns; never the old values.
  const grown = clone(fixture.HL); grown.annual.annualGP.unshift({ value: 700e6 });
  grown.annual.annualGPEnds.unshift('2026-12-31'); // P177 numeric replacements require dated years; retain the new-year drift probe.
  const g = applyFinancialCases(grown);
  assert.ok(norm(g.snapshot, 'annualGP').every(x => x === null));
  assert.ok(g.events.some(e => e.status === 'stale' && e.reasonCode === 'annual-value-changed'));
  const restated = clone(fixture.HL); restated.annual.annualGP[0].value++;
  assert.ok(norm(applyFinancialCases(restated).snapshot, 'annualGP').every(x => x === null));
  const undated = clone(fixture.HL);
  for (const field of ['annualRev', 'annualGP', 'annualOpInc']) undated.annual[field + 'Ends'].fill(null);
  for (const field of ['annualRev', 'annualGP', 'annualOpInc']) assert.ok(norm(applyFinancialCases(undated).snapshot, field).every(x => x === null));
  // Absence: an unrelated ticker is untouched; the existing HL.SW alias receives the same sourced annual values.
  const other = clone(fixture.HL); other.meta.ticker = 'UNLISTED'; assert.equal(applyFinancialCases(other).snapshot, other);
  const alias = clone(fixture.HL); alias.meta.ticker = 'HL.SW';
  const aliasAnnual = clone(hl.annual);
  // P177's unverified older-year marker is keyed to the listing, while every amount and source stays identical.
  for (const field of ['annualRev', 'annualGP', 'annualOpInc']) aliasAnnual[field][3].financialMissing.caseId = `HL.SW-${field}-period`;
  assert.deepEqual(applyFinancialCases(alias).snapshot.annual, aliasAnnual);
  // P177 changes the expected badge from missing to +178.3%; removing its authority still makes the guard red.
  // G31 switch: the annual badge is read in the legacy arm (the live overview shows the GP quarter pair).
  const guard = cfg => assert.equal(withG31Variant('legacy', () => overviewMetric(applyFinancialCases(clone(fixture.HL), cfg && { table: cfg }).snapshot, {})).value.toFixed(3), '1.783');
  assert.throws(() => guard(noHl), assert.AssertionError); guard(); breaks++;
});

// E4 Part C (02.10.): the Wisdom Marine hold is fingerprinted on the EXACT stored annual floats and is position-free:
// on the fixed day it holds without a warning, also when a new quarter arrives; a rounded fingerprint would warn.
test('2637.TW hold: exact annual floats, no fingerprint warning on the fixed day or with a new quarter; rounded anchors would warn', () => {
  const q = table.quarantines.find(x => x.ticker === '2637.TW');
  assert.deepEqual(q.fingerprint.map(a => [a.path.join('.'), a.expected]),
    [['annual.annualRev.0.value', 16948954566.336], ['annual.annualNetIncome.0.value', 3948354422.1056]]);
  const warned = (r) => r.events.some(e => e.reasonCode === 'quarantine-fingerprint-changed');
  const held = fn => {
    const r = fn(clone(fixture['2637.TW']));
    assert.equal(r.snapshot.meta.financialDataIssue?.caseId, q.caseId); assert.ok(!warned(r));
    const next = clone(fixture['2637.TW']), ts = next.timeseries;
    for (const f of ['revenueQ', 'grossProfitQ', 'opIncQ']) { ts[f] = [{ value: 1 }, ...ts[f]]; ts[f + 'Ends'] = ['2026-09-30', ...ts[f + 'Ends']]; }
    assert.ok(!warned(fn(next)), 'a new quarter is still the same packet');
  };
  held(applyFinancialCases);
  // Break-once on test data: the plan's rounded values (16,948,954,566) never match exactly and warn from the first run.
  const rounded = clone(table); rounded.quarantines.find(x => x.ticker === '2637.TW').fingerprint[0].expected = 16948954566;
  assert.throws(() => held(s => applyFinancialCases(s, { table: rounded })), assert.AssertionError); breaks++;
});

// E4 Part D (02.10.): Dian Tou (002128.SZ). The vendor quarter 2026-06-30 is half year 2026 (restated after a purchase
// under common control) minus Q1 2026 (old basis), the year-ago quarter is on the old basis, and Q3/Q4 2025 are
// misallocated (sum preserved). Null cases only, no coverage, no hold: growth falls back to the annual leg.
test('002128.SZ: mixed-basis and misallocated quarters withheld, growth from the annual leg (+0.86 %), row stays on the board', () => {
  const axes = require('../src/scoring/axes.js'), { revGrowthLeg } = require('../lib/rev-growth-basis.js');
  const score = require('../src/scoring/score.js'), formulas = require('../src/scoring/formulas/index.js');
  const noDt = clone(table); noDt.cases = noDt.cases.filter(c => c.ticker !== '002128.SZ');
  const r = applyFinancialCases(clone(fixture['002128.SZ'])), dt = r.snapshot;
  const old = applyFinancialCases(clone(fixture['002128.SZ']), { table: noDt }).snapshot;
  assert.deepEqual(norm(dt, 'revenueQ').map(x => x === null), [true, false, true, true, true]);
  assert.deepEqual(norm(dt, 'grossProfitQ').map(x => x === null), [false, false, true, true, false]);
  assert.deepEqual(norm(dt, 'opIncQ').map(x => x === null), [false, false, true, true, false]);
  assert.ok(!r.events.some(e => e.status === 'stale'));
  assert.ok(!table.coverage.some(v => v.ticker === '002128.SZ'), 'withheld false values need no coverage');
  // Absence: Q1 2026, the annual block and every other cell stay byte for byte.
  assert.equal(serial(dt.annual), serial(fixture['002128.SZ'].annual));
  assert.equal(serial(dt.timeseries.revenueQ[1]), serial(fixture['002128.SZ'].timeseries.revenueQ[1]));
  // Growth: +123.93 % (mixed quarters) -> +0.86 % from the annual leg, labelled "year".
  assert.equal((axes.revGrowthLevel(old)).toFixed(2), '123.93');
  assert.equal(axes.revQuartalsYoY(dt), null);
  const datedDt = require('./helpers/dated-series.js').withEnds(clone(dt)); // period gate round 2: the annual pair needs its ends
  assert.equal(revGrowthLeg(datedDt).basis, 'year');
  assert.equal(axes.revGrowthLevel(datedDt).toFixed(2), (axes.revAnnualYoY(datedDt) * 100).toFixed(2));
  assert.equal(axes.revGrowthLevel(datedDt).toFixed(2), '0.86');
  // Not held: the row is still scored (a hold would remove it instead of showing it with empty fields).
  assert.equal(dt.meta.financialDataIssue, undefined);
  assert.notEqual(score.scoreUniverse([dt], formulas)[0].reason, 'data-suspect');
  assert.ok(financialReasons(dt).some(t => t.startsWith('Quartalsumsatz fehlt:')));
  // The quarterly leg needs every quarter between the pair (axes.js revQuartalsYoY), so each of the two withheld
  // groups alone already drops it: without the misallocated Q3/Q4 cells the mixed pair stays empty, and without the
  // pair the withheld Q3/Q4 break the chain. Break-once on test data: without any Dian Tou case the +123.9 % is back.
  const only = ids => { const x = clone(noDt); x.cases.push(...table.cases.filter(c => ids.includes(c.caseId))); return x; };
  const guard = cfg => assert.equal(axes.revQuartalsYoY(applyFinancialCases(clone(fixture['002128.SZ']), cfg && { table: cfg }).snapshot), null);
  guard(only(['002128.sz-2026-06-30-revenueQ', '002128.sz-2025-06-30-revenueQ']));
  guard(only(['002128.sz-2025-09-30-revenueQ', '002128.sz-2025-12-31-revenueQ']));
  assert.throws(() => guard(noDt), assert.AssertionError); guard(); breaks++;
});

// E5 Part 1 (02.10.): SK Square (402340.KS). The vendor revenue of every stored quarter is the issuer's revenue plus
// equity-method gains (DART half-year report 2026: 328,549 + 19,281,225 = 19,609,774 million KRW). One basis would need
// Q3 and Q4 2025 restated for the Dreamus sale, which the issuer has not filed yet, so the row is held, not mixed.
// The issuer reports by nature of expense: every stored gross-profit quarter is withheld.
test('402340.KS: held off the boards (no revenue series on one basis today), gross profit withheld, a new quarter warns', () => {
  const axes = require('../src/scoring/axes.js'), score = require('../src/scoring/score.js'), formulas = require('../src/scoring/formulas/index.js');
  const raw = fixture['402340.KS'], fx = raw.meta.fxRateApplied, krw = x => Math.round(value(x) / fx / 1e6);
  const q = table.quarantines.find(x => x.ticker === '402340.KS');
  // The vendor packet on the fixed day: revenue = 매출액 + 지분법이익 (million KRW), as quoted in the hold's sources.
  assert.equal(krw(raw.timeseries.revenueQ[0]), 328549 + 19281225);
  assert.equal(krw(raw.timeseries.revenueQ[4]), 355695 + 1481739);
  assert.ok(q.sources.some(s => s.quote.startsWith('지분법이익 19,281,225 27,612,290 1,481,739')));
  // Without the hold the board shows +967.2 %; on one basis (both from the half-year report 2026) it is -7.6 %.
  const noHold = clone(table); noHold.quarantines = noHold.quarantines.filter(x => x.ticker !== '402340.KS');
  const open = applyFinancialCases(clone(raw), { table: noHold }).snapshot;
  assert.equal(axes.revGrowthLevel(open).toFixed(1), '967.2');
  assert.equal(((328549 / 355695 - 1) * 100).toFixed(1), '-7.6');
  const r = applyFinancialCases(clone(raw)), sk = r.snapshot;
  assert.equal(sk.meta.financialDataIssue.caseId, q.caseId);
  assert.equal(score.scoreUniverse([sk], formulas)[0].reason, 'data-suspect');
  assert.ok(!r.events.some(e => e.status === 'stale'), 'exact packet: no warning');
  // Production passes (review 7ed68f1, finding 1): the pull applies the table to the native KRW packet before its FX
  // pass and stores the withheld cells; every later read applies it again. While the quarter is the same, no pass warns.
  const quiet = (res, label) => {
    assert.equal(res.snapshot.meta.financialDataIssue?.caseId, q.caseId, label + ': hold kept');
    assert.ok(!res.events.some(e => e.status === 'stale'), label + ': no warning');
  };
  quiet(applyFinancialCases(clone(sk)), 'second pass');
  const pulled = clone(raw), gpNative = new Map(table.cases.filter(c => c.ticker === '402340.KS').map(c => [c.period, c.expectedBadValue]));
  for (const f of ['revenueQ', 'grossProfitQ', 'opIncQ']) pulled.timeseries[f] = pulled.timeseries[f].map((row, i) =>
    ({ ...row, value: f === 'grossProfitQ' ? gpNative.get(pulled.timeseries[f + 'Ends'][i]) : value(row) / fx }));
  Object.assign(pulled.meta, { reportingCurrency: 'KRW', fxConverted: false });
  delete pulled.meta.reportingCurrencyOriginal; delete pulled.meta.fxRateApplied;
  quiet(applyFinancialCases(clone(pulled)), 'pull time (native KRW)');
  assert.equal(require('../pull-yahoo.js')._convertSnapshotToUSDGuarded(pulled), true);
  assert.deepEqual(norm(pulled, 'grossProfitQ'), [null, null, null, null, null]);
  quiet(applyFinancialCases(pulled), 'read after pull');
  // Gross profit: all five quarters withheld with the reason; revenue and operating income stay the vendor rows.
  assert.deepEqual(norm(sk, 'grossProfitQ'), [null, null, null, null, null]);
  assert.ok(financialReasons(sk).some(t => t.startsWith('Bruttogewinn fehlt: SK Square weist keinen Bruttogewinn aus')));
  for (const f of ['revenueQ', 'opIncQ']) assert.equal(serial(sk.timeseries[f]), serial(raw.timeseries[f]), f);
  assert.equal(serial(sk.annual), serial(raw.annual));
  // The next vendor quarter (3Q 2026, the first report that can restate Q3 2025) keeps the hold and warns.
  const next = clone(raw), ts = next.timeseries;
  for (const f of ['revenueQ', 'grossProfitQ', 'opIncQ']) { ts[f] = [{ value: 1 }, ...ts[f]].slice(0, 5); ts[f + 'Ends'] = ['2026-09-30', ...ts[f + 'Ends']].slice(0, 5); }
  const n = applyFinancialCases(next);
  assert.equal(n.snapshot.meta.financialDataIssue.caseId, q.caseId);
  assert.ok(n.events.some(e => e.reasonCode === 'quarantine-fingerprint-changed'));
  // Break-once on test data: without the hold the row scores again with +967.2 %.
  const guard = cfg => assert.equal(score.scoreUniverse([applyFinancialCases(clone(raw), cfg && { table: cfg }).snapshot], formulas)[0].reason, 'data-suspect');
  assert.throws(() => guard(noHold), assert.AssertionError); guard(); breaks++;
});

// E5 Part 2 (02.10.): Kanematsu (8020.T). The vendor stores 0 for Apr-Jun 2026 and Jul-Sep 2025; its two other
// quarters are 36 million JPY off the tanshin differences. Every stored quarter is now the issuer figure (single quarter
// or longer period minus the shorter one it contains, tanshin amounts truncated to whole millions), coverage 2026-06-30.
test('8020.T: four revenue quarters from the tanshin (two stored zeros replaced), none unverified; next quarter withheld', () => {
  const raw = fixture['8020.T'], fx = raw.meta.fxRateApplied;
  const noKan = clone(table); noKan.cases = noKan.cases.filter(c => c.ticker !== '8020.T'); noKan.coverage = noKan.coverage.filter(v => v.ticker !== '8020.T');
  const jpy = s => norm(s, 'revenueQ').map(x => x === null ? null : Math.round(x / fx / 1e6));
  assert.deepEqual(raw.timeseries.revenueQEnds, ['2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30']);
  assert.deepEqual(jpy(applyFinancialCases(clone(raw), { table: noKan }).snapshot), [0, 279965, 274205, 0]);
  const r = applyFinancialCases(clone(raw));
  assert.deepEqual(jpy(r.snapshot), [272167, 280001, 274169, 262379]);
  assert.ok(!r.events.some(e => e.status === 'stale' || e.reasonCode === 'period-not-verified'));
  // Absence: gross profit (vendor zeros, not part of this repair), operating income and the annual block stay byte for byte.
  for (const f of ['grossProfitQ', 'opIncQ']) assert.equal(serial(r.snapshot.timeseries[f]), serial(raw.timeseries[f]), f);
  assert.equal(serial(r.snapshot.annual), serial(raw.annual));
  // The next vendor quarter is withheld until it is verified (never the vendor value, never 0).
  const next = clone(raw), ts = next.timeseries;
  ts.revenueQ = [{ value: 0 }, ...ts.revenueQ]; ts.revenueQEnds = ['2026-09-30', ...ts.revenueQEnds];
  const n = applyFinancialCases(next);
  assert.equal(n.snapshot.timeseries.revenueQ[0].financialMissing?.reasonCode, 'period-after-coverage');
  assert.deepEqual(jpy(n.snapshot).slice(1), [272167, 280001, 274169, 262379]);
  // Drift (review 7ed68f1, finding 2): a moved vendor cell, or a stored zero the vendor fills, is withheld as
  // vendor-value-changed, never shown as the vendor value and never replaced with the now stale issuer value.
  for (const i of [0, 1]) {
    const moved = clone(raw); moved.timeseries.revenueQ[i] = { value: value(moved.timeseries.revenueQ[i]) + 1e6 * fx };
    const d = applyFinancialCases(moved).snapshot.timeseries.revenueQ;
    assert.equal(d[i].financialMissing?.reasonCode, 'vendor-value-changed', 'index ' + i);
    assert.deepEqual(jpy({ ...moved, timeseries: { ...moved.timeseries, revenueQ: d } }).filter((_, j) => j !== i), [272167, 280001, 274169, 262379].filter((_, j) => j !== i));
  }
  // Break-once on test data: without the Kanematsu cases the stored zero is back in the newest quarter.
  const guard = cfg => assert.equal(jpy(applyFinancialCases(clone(raw), cfg && { table: cfg }).snapshot)[0], 272167);
  assert.throws(() => guard(noKan), assert.AssertionError); guard(); breaks++;
});

// E5 Part 3 (02.10.): Cemig (CIG-C). The vendor gross profit is its revenue (without the indemnifiable-asset update
// line) minus the filed cost, 5 to 8 % off. The 2Q26 ITR reclassified costs (note 2.4) and restated Q2 2025; Q1 2026 on
// that basis is the six months minus Q2. Q3 and Q4 2025 exist only on the old basis: withheld, never mixed.
test('CIG-C: restated gross profit, Q3/Q4 2025 withheld; proven aliases follow and unrelated listings stay raw', () => {
  const raw = fixture['CIG-C'], fx = raw.meta.fxRateApplied;
  const noCig = clone(table); noCig.cases = noCig.cases.filter(c => c.ticker !== 'CIG-C'); noCig.coverage = noCig.coverage.filter(v => v.ticker !== 'CIG-C');
  const brl = s => norm(s, 'grossProfitQ').map(x => x === null ? null : Math.round(x / fx / 1e3));
  assert.deepEqual(brl(applyFinancialCases(clone(raw), { table: noCig }).snapshot), [1804259, 1591911, 1737632, 1508569, 2081436]); // P177 rechecks only the two changed vendor fingerprints.
  const r = applyFinancialCases(clone(raw));
  assert.deepEqual(brl(r.snapshot), [1952136, 1768103, null, null, 2199760]);
  assert.ok(!r.events.some(e => e.status === 'stale' || e.reasonCode === 'period-not-verified'));
  assert.ok(financialReasons(r.snapshot).some(t => t.startsWith('Bruttogewinn fehlt: Cemig hat die Kosten')));
  // 23.10.2026: operating income (CVM account 3.05) on the same restated basis; Q3/Q4 2025 withheld as for gross profit.
  const brlOp = s => norm(s, 'opIncQ').map(x => x === null ? null : Math.round(x / fx / 1e3));
  assert.deepEqual(brlOp(applyFinancialCases(clone(raw), { table: noCig }).snapshot), [1899238, 1309543, 2387937, 1023883, 2019295]);
  assert.deepEqual(brlOp(r.snapshot), [1829246, 1443005, null, null, 1690677]);
  assert.ok(financialReasons(r.snapshot).some(t => t.startsWith('Betriebsergebnis fehlt: Cemig hat die Kosten')));
  // Revenue and the annual block stay byte for byte. The 30.10.2026 packets prove these two aliases.
  for (const f of ['revenueQ']) assert.equal(serial(r.snapshot.timeseries[f]), serial(raw.timeseries[f]), f);
  assert.equal(serial(r.snapshot.annual), serial(raw.annual));
  for (const t of ['CMIG3.SA', 'CIG']) {
    const o = clone(raw); o.meta.ticker = t;
    const applied = applyFinancialCases(o).snapshot;
    assert.deepEqual(applied.timeseries, r.snapshot.timeseries, t + ': the proven series follows the primary');
    assert.deepEqual(applied.annual, o.annual, t + ': annual data is outside this correction');
  }
  const unrelated = clone(raw); unrelated.meta.ticker = 'CIG-UNLISTED';
  assert.equal(applyFinancialCases(unrelated).snapshot, unrelated, 'an unproven listing stays raw');
  // Drift (review 7ed68f1, finding 2): a moved vendor cell is withheld as vendor-value-changed, never replaced with
  // the now stale issuer value; the other covered quarters stay the issuer figures.
  const moved = clone(raw); moved.timeseries.grossProfitQ[0] = { value: value(moved.timeseries.grossProfitQ[0]) + 1e3 * fx };
  const d = applyFinancialCases(moved).snapshot;
  assert.equal(d.timeseries.grossProfitQ[0].financialMissing?.reasonCode, 'vendor-value-changed');
  assert.deepEqual(brl(d), [null, 1768103, null, null, 2199760]);
  // Break-once on test data: without the Cemig cases the vendor value is back in the newest quarter.
  const guard = cfg => assert.equal(brl(applyFinancialCases(clone(raw), cfg && { table: cfg }).snapshot)[0], 1952136);
  assert.throws(() => guard(noCig), assert.AssertionError); guard(); breaks++;
});

test('period labels keep the 212/11/34 authority prefix and 42 fixture results pinned at the documented P177 state', () => {
  const digest = x => crypto.createHash('sha256').update(serial(x)).digest('hex');
  // P106 adds four annual withholds; the pin stays on the frozen rows and fixtures.
  const added = new Set(['obm.ax-2024-06-30-annualRev-nonadjacent', 'cmm.ax-2024-06-30-annualRev-nonadjacent', '3391.t-2024-05-31-annualRev-nonadjacent',
    '3391.t-2025-02-28-annualRev-shortyear']);
  assert.equal(added.size, 4, 'exactly four P106 cases are new');
  for (const id of added) assert.ok(table.cases.some(c => c.caseId === id), id);
  // P177 refreshes the full digest for its documented HL/CIG-C changes; period labels and coverage remain pinned.
  const legacy = key => key === 'cases' ? table.cases.slice(0, 216).filter(c => !added.has(c.caseId)) : key === 'coverage' ? table.coverage.slice(0, 34) : key === 'quarantines' ? table.quarantines.slice(0, 11) : table[key]; // P138: +2 appended coverage rows; the triage of 24.10.2026 appends the MPHC.QA hold as quarantine row 12 (pinned in tests/hand-table-triage-20261024.test.js)
  assert.equal(table.cases.length - legacy('cases').length, added.size + 27 + 4 + 11 + 1 + 2 + 4 + 26 + 12 + 13 + 5 + 15 + 14 + 2 + 48 + 70 + 35 + 35 + 24 + 2 + 19 + 10 + 1 + 2 + 66 + 114 + 7 + 3 + 2 + 1 + 28 + 18 + 3 + 4 + 4 + 3 + 11 + 10 + 39 + 2 + 36 + 6 + 5 + 6 + 7 + 2, 'every added case exists'); // +7: filed years of Fairvest and China Great Wall Securities (27.12.2026). +2: the held years 2023 (26.12.2026) and 2022 (28.12.2026) of CJ CheilJedang. +6: withheld quarters of Hanmi, CJ and Daewoong (26.12.2026). +5: the held years 2022 of Compass, Denglin and Xinde (25.12.2026). +36: operating income with a reversed sign (22.12.2026). +35: 36 cells of 22.12.2026 in place of one UWMC hold. +10 W13 cells (19.12.2026). +11 September pairs, Chennai fiscal years and gross-profit holds (sd-hand-4 follow-up, #116). +3 Gujarat Energy quarters (sd-hand-7). +4 Talen quarters (S13). +4 Hammerson years (sd-hand-7). +3 UWMC years (P111). Period gate round 3 (30.10.2026) inserts three annual holds before the Rocket rows. 07.11.2026: +18 Kioxia quarters. 07.11.2026: +28 cells of sd-hand-4. 07.11.2026: +1 Shriram fiscal year 2024. 05.11.2026: +2 Rocket September quarters. P168f appends exactly four annual cases; 18.10.2026 appends 26, the G31 switch twelve holds, P276 13 cells, 23.10.2026 five CIG-C opIncQ cells, 24.10.2026 15, 14 and two cells, the triage of 24.10.2026 48 cells; the legacy prefix is unchanged.
  const legacyFixture = Object.fromEntries(Object.entries(fixture).slice(0, 42));
  for (const [key, count, hash] of [
    ['cases', 212, '6f996e6c3f1ef894f84627b103cbbddaf9730bb780f43c5dcf8d90e974c315e9'], // R3 adds only the two proven CIG-C aliases to five gross-profit cases in this prefix.
    ['quarantines', 11, '609406b7d3e5bfd3096867a5c88dae0b937623a70fbc1e5d76e2e4cce9967065'], // 22.10.2026: reasonDate on every hold; TYG re-checked on the FY2025 packet.
    ['coverage', 34, '4b09e114c6ef9419097874c60e7e37aa27566bb59fd4c3d4127257b722a2f843'], // R3 adds the same CIG-C aliases to gross-profit coverage; every other key stays pinned.
  ]) { assert.equal(legacy(key).length, count); assert.equal(digest(legacy(key)), hash, key); }
  assert.equal(Object.keys(legacyFixture).length, 42);
  const results = cfg => Object.entries(legacyFixture).map(([ticker, s]) => [ticker, applyFinancialCases(clone(s), cfg && { table: cfg }),
    financialReasons(applyFinancialCases(clone(s), cfg && { table: cfg }).snapshot)]);
  // The table without the 18.10.2026 and 23.10.2026 rows still yields the P177/P168d state byte for byte.
  const earlier = clone(table); earlier.cases = earlier.cases.filter(c => !['2026-10-18-sdhand', '2026-10-18-sdg31', '2026-10-23-sdcigc', '2026-10-24-sdumsatz', '2026-10-24-sdumsatz2', '2026-10-24-sdumsatz3', '2026-10-24-sdtriage', '2026-10-30-sdz1', '2026-10-30-sdz2', '2026-10-31-sdabgr', '2026-10-30-jio-quarter-r4'].includes(c.revision));
  earlier.coverage = earlier.coverage.filter(v => !['CDR.WA', '000552.SZ', '2498.HK', '300277.SZ', '603993.SS', '2855.TW', '6005.TW', '600292.SS', 'BRBI', 'GAU', 'JIOFIN.BO'].includes(v.ticker) && !(v.ticker === 'CIG-C' && v.field === 'opIncQ'));
  earlier.metricHolds = []; // 24.10.2026: none of the 42 fixtures is IONQ; the pins below are unchanged.
  // 28.12.2026: the review hold of HL (FCF margin, P/S, EV/Sales) changes only HL; the older pins stay on the table without that row.
  const withoutHl = clone(table); withoutHl.reviewHolds = withoutHl.reviewHolds.filter(h => h.caseId !== 'hl-fcf-umsatz-20261228');
  assert.equal(withoutHl.reviewHolds.length, table.reviewHolds.length - 1); earlier.reviewHolds = clone(withoutHl.reviewHolds);
  // P148 (22.10.2026) bumps the table revision; the two legacy pins below are reproduced under the revision label they were taken with.
  // 23.10.2026: the CIG-C fixture carries the refreshed opIncQ[0]/[4] vendor fingerprints, so the three digests below move
  // in CIG-C only (all other 41 results byte-identical to 1780151ed7, checked with the HEAD table and fixture).
  const P168D = '2026-10-11-p168d';
  // 23.10.2026 (PLUS hint): a generic missing text names its period end; of the 42 results only the HL reason text moves
  // ("... Das betrifft die Periode mit Ende 31.12.2022."), every applied snapshot is byte-identical to the previous lib.
  assert.equal(digest(results(validateTable({ ...earlier, revision: P168D }))), 'd1a2932283e08c9071489437ce278fb49d071ba90cfa50771b355234397c3c0b', // P168d changed only revision annotations in these 42 fixtures; 22.10.2026 changes only TYG (FY2025 packet, re-checked hold); 23.10.2026 only the CIG-C fixture opIncQ fingerprints.
    'P177 results with P168d revision annotations, including events and reader-facing reasons');
  // 18.10.2026 withholds the four VCTR annual gross-profit years; 23.10.2026 corrects the CIG-C operating income; only these two of the 42 results change.
  const now = results(), before = results(validateTable(withoutHl)), old = results(validateTable(earlier));
  assert.deepEqual(now.filter((r, i) => serial(r) !== serial(before[i])).map(r => r[0]), ['HL']);
  assert.deepEqual(before.filter((r, i) => serial(r) !== serial(old[i])).map(r => r[0]), ['VCTR', 'CIG-C']);
  // G31 switch (18.10.2026): the four VCTR quarterly GP holds change only VCTR again (asserted above); new pin.
  // 22.10.2026: the refreshed TYG packet and its re-checked hold change only TYG (checked against origin/main on all 69 fixtures).
  // 23.10.2026 (PLUS hint): moves only by the dated HL missing text (see the first pin above).
  assert.equal(digest(results(validateTable({ ...withoutHl, revision: P168D }))), '3c0b288537946a9c5a8005f5f45b6a29a555bd2814b1d04168d98273ae9266ba',
    'the pre-P148 results (with the TYG refresh and the 23.10.2026 CIG-C rows) are unchanged (the revision bump alters annotations only)');
  // P148 + TYG + 23.10.2026 CIG-C: current results with the current revision label; differs from 1780151ed7 (23f4b479...) only in CIG-C.
  // 23.10.2026 (PLUS hint): moves only by the dated HL missing text.
  assert.equal(digest(before), 'ff1fd40ae7baf0163ed26754f0c2ba06e85cf4b358d0815f49707d333188e07f', 'results before the HL review hold pinned');
  assert.equal(digest(now), '3ad15432f26568d4da059c7eb475d5092ff47838692e5002cdcd37d5604e3e39', 'current results pinned'); // 28.12.2026: with the HL review hold
});

test('period-label validation rejects malformed dates, evidence, duplicate authority and contradictory values', () => {
  const base = { schemaVersion: 1, cases: [], coverage: [], quarantines: [], periodLabels: [clone(table.periodLabels[0])] };
  assert.equal(validateTable(clone(base)).periodLabels.length, 1);
  for (const edit of [
    t => { t.periodLabels = {}; }, t => { t.periodLabels[0] = null; },
    t => { t.periodLabels[0].ticker = ''; }, t => { t.periodLabels[0].field = 'grossProfitQ'; },
    t => { t.periodLabels[0].periodType = '12M'; }, t => { t.periodLabels[0].period = '2026-02-30'; },
    t => { t.periodLabels[0].reportedPeriodEnd = '2026-08-32'; },
    t => { t.periodLabels[0].reportedPeriodEnd = '2026-08-08'; },
    t => { t.periodLabels[0].currency = ''; }, t => { t.periodLabels[0].verifiedValue = NaN; },
    t => { t.periodLabels[0].verifiedValue++; }, t => { t.periodLabels[0].reason = ''; },
    t => { t.periodLabels[0].sources = []; }, t => { t.periodLabels[0].sources[0].quote = ''; },
    t => { t.periodLabels[0].sources[0].url = 'file:///x'; },
    t => { t.periodLabels[0].sources[0].value = NaN; },
    t => { t.periodLabels[0].sources[0].start = '2026-02-30'; },
    t => { t.periodLabels[0].sources[0].start = '2026-08-02'; },
    t => { t.periodLabels[0].sources.push({ ...t.periodLabels[0].sources[0], end: '2026-02-30' }); },
    t => { t.periodLabels[0].expectedBadValue = 0; },
    t => { t.periodLabels.push(clone(t.periodLabels[0])); },
    t => { t.periodLabels.push({ ...clone(t.periodLabels[0]), caseId: 'other' }); },
    t => { t.periodLabels[0].listingAliases = [t.periodLabels[0].ticker]; },
    t => { t.periodLabels[0].listingAliases = ['ALIAS', 'ALIAS']; },
    t => { const other = clone(t.periodLabels[0]); other.caseId = 'other'; other.reportedPeriodEnd = '2026-08-02';
      other.sources[0].end = other.reportedPeriodEnd; t.periodLabels.push(other); },
  ]) { const bad = clone(base); edit(bad); assert.throws(() => validateTable(bad), /period label/i); }
  const contradiction = clone(base), c = contradiction.periodLabels[0];
  contradiction.cases.push({ ...table.cases[0], caseId: 'conflicting-value', ticker: c.ticker,
    period: c.period, field: c.field, currency: c.currency, expectedBadValue: c.verifiedValue, replacementValue: null });
  assert.throws(() => validateTable(contradiction), /Contradictory period label/);
  const reversed = clone(base);
  reversed.periodLabels = [clone(table.periodLabels.find(c => c.sources.length === 2))];
  reversed.periodLabels[0].sources[1].end = '2025-01-31';
  assert.throws(() => validateTable(reversed), /Invalid period label/);
});

test('period metadata is exact-match only, aligned, idempotent, alias-aware and removed on drift', () => {
  const c = table.periodLabels[0], config = { schemaVersion: 1, cases: [], coverage: [], quarantines: [],
    periodLabels: [{ ...clone(c), listingAliases: ['LABEL-ALIAS'] }] };
  const input = { meta: { ticker: c.ticker, reportingCurrency: c.currency, source: 'yahoo' }, timeseries: {
    revenueQ: [{ value: c.verifiedValue }, { value: 0 }], revenueQEnds: [c.period, '2024-12-31'],
  } };
  const bytes = serial(input), out = applyFinancialCases(input, { table: config });
  assert.equal(serial(input), bytes);
  assert.deepEqual(out.snapshot.timeseries.reportedRevenueQEnds, [c.reportedPeriodEnd, null]);
  assert.deepEqual(out.events, []);
  assert.deepEqual(financialReasons(out.snapshot), []);
  assert.equal(serial(out.snapshot.timeseries.revenueQ), serial(input.timeseries.revenueQ));
  assert.deepEqual(applyFinancialCases(out.snapshot, { table: config }), out);
  const alias = clone(input); alias.meta.ticker = 'LABEL-ALIAS';
  assert.deepEqual(applyFinancialCases(alias, { table: config }).snapshot.timeseries.reportedRevenueQEnds, [c.reportedPeriodEnd, null]);
  for (const mutate of [
    s => { s.meta.ticker = 'UNKNOWN'; }, s => { s.meta.reportingCurrency = 'EUR'; },
    s => { s.meta.source = 'sec'; }, s => { s.meta.ccyAmbiguous = true; },
    s => { s.meta.fxConversionFailed = true; },
    s => { s.timeseries.revenueQ[0].value++; }, s => { s.timeseries.revenueQ[0].value = null; },
    s => { s.timeseries.revenueQ[0].currency = 'EUR'; }, s => { s.timeseries.revenueQ[0].unit = 'shares'; },
    s => { s.timeseries.revenueQ[0].multiplier = 1000; }, s => { s.timeseries.revenueQ[0].periodType = '12M'; },
    s => { s.timeseries.revenueQEnds[0] = '2026-07-30'; },
    s => { s.timeseries.revenueQEnds[1] = c.period; }, s => { s.timeseries.revenueQEnds.pop(); },
    s => { s.timeseries.revenueQEnds.reverse(); },
  ]) {
    const raw = clone(input); mutate(raw);
    assert.deepEqual(applyFinancialCases(raw, { table: config }), { snapshot: raw, events: [] });
    const annotated = clone(raw); annotated.timeseries.reportedRevenueQEnds = [c.reportedPeriodEnd, null];
    assert.deepEqual(applyFinancialCases(annotated, { table: config }), { snapshot: raw, events: [] }, 'stale annotation removed');
  }
});

for(const [file,before] of hashes) assert.equal(sha(path.join(__dirname,'..',file)),before,'Live artifact unchanged: '+file);
console.log(`financial-known-cases: ${passed} passed; ${breaks} break-once canaries fired; live hashes unchanged`);
