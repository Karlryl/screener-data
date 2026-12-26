'use strict';
/**
 * W17 Japan: official figures from EDINET (shadow). Run: node tests/jp-edinet-official.test.js. No network, no key.
 *
 * REAL rows: tests/fixtures/jp-edinet-{7685,6834,4373}.csv, shortened answers of the API (type 5) with unchanged values, already used by tests/jp-konzern-einzel.test.js.
 * CONSTRUCTED, and named so below: everything about half-year reports, US GAAP, banks, corrections and every daily list. No real CSV of these exists here yet; the constructed ones follow the
 * specification ESE140206 (June 2026) and the instance guide of the taxonomy 2026. They prove what the code does, not what EDINET sends.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createClient, redact, assertNoKey, keyFrom, KeyError, QuotaError, QUOTA_WAITS_MS } = require('../lib/jp-edinet-client.js');
const { parseCodeList, joinFirms, shorten, stateOf, chooseFilings, unassignedCorrections } = require('../lib/jp-edinet-index.js');
const { readFiling, rowFor, growthOf, yearApart, OPEN, REAL, ATTRIBUTION } = require('../lib/jp-official-reader.js');
const { main, optionsOf, sampleOf, againstKnown, entryOf } = require('../scripts/fetch-jp-official.js');

const ROOT = path.join(__dirname, '..');
// Characters that change under URL encoding, so a leak in either form is seen. Not a real key.
const FAKE_KEY = 'Fake+Key/For=Tests&0123456789';

// ── rows ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const HEAD = ['要素ID', '項目名', 'コンテキストID', '相対年度', '連結・個別', '期間・時点', 'ユニットID', '単位', '値'];
const csvOf = (rows, head = HEAD) => [head, ...rows].map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join('\t')).join('\n') + '\n';
const realText = (sec) => fs.readFileSync(path.join(__dirname, 'fixtures', `jp-edinet-${sec}.csv`)).toString('utf16le').replace(/^\uFEFF/, '');
const { leseZeilen } = require('../scripts/build-jpannual.js');
const realRows = (sec) => leseZeilen(realText(sec)).map((r) => r.slice());
const FIRM = {
  7685: { ticker: '7685.T', edinetCode: 'E35116', secCode: '76850' },
  6834: { ticker: '6834.T', edinetCode: 'E01717', secCode: '68340' },
  4373: { ticker: '4373.T', edinetCode: 'E36928', secCode: '43730' },
};
const annual = (over = {}) => ({ kind: 'annual', docID: 'S100AAAA', start: '2025-04-01', end: '2026-03-31', submitted: '2026-06-18 10:00', corrects: null, ...over });
const set = (rows, name, value) => { const r = rows.find((z) => z[0] === 'jpdei_cor:' + name); assert.ok(r, 'fixture has ' + name); r[8] = value; return rows; };
const NET_SALES = 'jpcrp_cor:NetSalesSummaryOfBusinessResults';
const at = (rows, element, context) => { const r = rows.find((z) => z[0] === element && z[2] === context); assert.ok(r, `fixture has ${element} ${context}`); return r; };
const reasonOf = (rows, sec = 6834, filing = annual()) => { const r = readFiling(csvOf(rows), FIRM[sec], filing); assert.equal(r.ok, false, 'must not be read'); return r.reason; };

/** CONSTRUCTED half-year report: cover, group rows and, unless told otherwise, some rows of the single company. */
function halfYear({ single = true, over = {}, extra = [] } = {}) {
  const dei = { EDINETCodeDEI: 'E99999', SecurityCodeDEI: '99990', AccountingStandardsDEI: 'Japan GAAP', WhetherConsolidatedFinancialStatementsArePreparedDEI: 'true',
    IndustryCodeWhenConsolidatedFinancialStatementsArePreparedInAccordanceWithIndustrySpecificRegulationsDEI: 'CTE', CurrentFiscalYearStartDateDEI: '2026-04-01', CurrentPeriodEndDateDEI: '2026-09-30', TypeOfCurrentPeriodDEI: 'HY',
    CurrentFiscalYearEndDateDEI: '2027-03-31', PreviousFiscalYearStartDateDEI: '2025-04-01', ComparativePeriodEndDateDEI: '2025-09-30', AmendmentFlagDEI: 'false', IdentificationOfDocumentSubjectToAmendmentDEI: '－', ...over };
  const m = (el, ctx, mark, v) => [el, el, ctx, '', mark, '期間', 'JPY', '円', v];
  const three = (el, mark, now, before, year) => [m(el, 'InterimDuration', mark, now), m(el, 'Prior1InterimDuration', mark, before), m(el, 'Prior1YearDuration', mark, year)];
  return [...Object.entries(dei).map(([k, v]) => ['jpdei_cor:' + k, k, 'FilingDateInstant', '', 'その他', '時点', '－', '－', v]),
    ...three(NET_SALES, 'その他', 120000000, 100000000, 210000000), ...three('jpcrp_cor:ProfitLossAttributableToOwnersOfParentSummaryOfBusinessResults', 'その他', 6000000, 5000000, 11000000),
    ...three('jppfs_cor:NetSales', '連結', 120000000, 100000000, 210000000).slice(0, 2), ...three('jppfs_cor:OperatingIncome', '連結', 9000000, 8000000, 0).slice(0, 2), ...three('jppfs_cor:GrossProfit', '連結', 40000000, 33000000, 0).slice(0, 2),
    ...(single ? Array.from({ length: 24 }, (_, i) => m('jppfs_cor:Row' + i, 'InterimDuration_NonConsolidatedMember', '個別', 1000 + i)) : []), ...extra];
}
const HALF_FIRM = { ticker: '9999.T', edinetCode: 'E99999', secCode: '99990' };
const HALF = { kind: 'half-year', docID: 'S100HHHH', start: '2026-04-01', end: '2027-03-31', submitted: '2026-11-13 15:00', corrects: null };

// ── reader, real rows ───────────────────────────────────────────────────────────────────────────────────────────────
test('real yearly reports: four figures and the year before, all of the group, with days, unit and document', () => {
  const want = {
    7685: { filing: annual({ start: '2025-01-01', end: '2025-12-31' }), standard: 'JGAAP', now: [100614584000, 9044311000, 5270087000, 53290650000], before: [59973669000, 4733796000, 2411292000, 31655735000] },
    6834: { filing: annual(), standard: 'JGAAP', now: [30087881000, 7733176000, 6210694000, 14051117000], before: [19982809000, 2817252000, 2225362000, 7288033000] },
    4373: { filing: annual(), standard: 'IFRS', now: [58682000000, 14420000000, 10538000000, 25623000000], before: [47394000000, 10804000000, 7781000000, 19638000000] },
  };
  for (const [sec, w] of Object.entries(want)) {
    const r = readFiling(realText(sec), FIRM[sec], w.filing), order = ['revenue', 'operatingIncome', 'netIncome', 'grossProfit'];
    assert.equal(r.ok, true, r.reason);
    assert.equal(r.standard, w.standard);
    assert.deepEqual(order.map((f) => r.now[f].value), w.now, sec);
    assert.deepEqual(order.map((f) => r.yearBefore[f].value), w.before, sec);
    assert.deepEqual([r.start, r.end], [w.filing.start, w.filing.end]);
    for (const c of [...Object.values(r.now), ...Object.values(r.yearBefore)]) { assert.equal(c.unit, 'JPY'); assert.equal(c.docID, 'S100AAAA'); assert.equal(c.proof, REAL); assert.ok(c.label && c.element); }
  }
});

test('real yearly report becomes a row, until the half-year report is due; each kind has its own limit', () => {
  const r = readFiling(realText(6834), FIRM[6834], annual());
  const { row } = rowFor(r, '2026-11-20');
  assert.equal(row.revenueGrowth.value, 50.6);
  assert.deepEqual([row.revenue.derivation, row.revenue.url, row.revenue.sourceDate], ['printed-year', 'https://disclosure2.edinet-fsa.go.jp/', '2026-06-18']);
  assert.deepEqual([row.startYearBefore, row.endYearBefore, row.statement, row.periodKind], ['2024-04-01', '2025-03-31', 'consolidated', 'annual']);
  assert.ok(rowFor(r, '2026-11-26').row, 'day 240');
  assert.deepEqual(rowFor(r, '2026-11-27'), { reason: 'half-year-report-expected', detail: '2026-03-31' });
  const half = readFiling(csvOf(halfYear()), HALF_FIRM, HALF);
  assert.equal(rowFor(half, '2027-07-12').reason, OPEN, 'day 285');
  assert.equal(rowFor(half, '2027-07-13').reason, 'report-too-old');
});

// ── reader, fail closed (real rows, one thing changed) ──────────────────────────────────────────────────────────────
test('single-company figures only: nothing is read', () => {
  assert.equal(reasonOf(set(realRows(6834), 'WhetherConsolidatedFinancialStatementsArePreparedDEI', 'false')), 'single-company-figures-only');
  // The group row is gone, the one of the single company stays: it must not stand in for it.
  const rows = realRows(6834).filter((z) => !(/NetSales/.test(z[0]) && !/NonConsolidated/.test(z[2])));
  const r = readFiling(csvOf(rows), FIRM[6834], annual());
  assert.deepEqual(r.now.revenue, { value: null, reason: 'not-on-statement' });
  assert.equal(rowFor(r, '2026-11-20').reason, 'no-revenue-in-the-newest-period');
});

test('group and single company not separable: nothing is read', () => {
  const rows = realRows(6834);
  at(rows, 'jppfs_cor:NetSales', 'CurrentYearDuration')[4] = '個別';
  assert.equal(reasonOf(rows), 'group-and-single-company-not-separable');
  assert.equal(reasonOf(realRows(6834).filter((z) => z[4] !== '個別')), 'group-not-proven');
});

test('two different figures for one row: that figure is empty, the others stay', () => {
  const rows = realRows(6834), twin = at(rows, NET_SALES, 'CurrentYearDuration').slice();
  twin[8] = '30087881001';
  const r = readFiling(csvOf([...rows, twin]), FIRM[6834], annual());
  assert.equal(r.now.revenue.reason, 'two-figures-for-one-row');
  assert.equal(r.now.netIncome.value, 6210694000);
  assert.equal(rowFor(r, '2026-11-20').reason, 'no-revenue-in-the-newest-period');
});

test('summary and statement disagree: empty', () => {
  const rows = realRows(6834);
  for (const z of rows) if (z[0] === 'jppfs_cor:NetSales' && z[2] === 'CurrentYearDuration') z[8] = '30088881000';
  assert.equal(readFiling(csvOf(rows), FIRM[6834], annual()).now.revenue.reason, 'summary-and-statement-differ');
});

test('the year before is missing: no growth, no row, never the year before that', () => {
  const rows = realRows(6834).filter((z) => !(/NetSales/.test(z[0]) && /^Prior1Year/.test(z[2]))), r = readFiling(csvOf(rows), FIRM[6834], annual());
  assert.ok(rows.some((z) => z[0] === NET_SALES && z[2] === 'Prior2YearDuration'), 'the older year is there to be taken by mistake');
  assert.equal(r.yearBefore.revenue.reason, 'not-on-statement');
  assert.deepEqual(rowFor(r, '2026-11-20'), { reason: 'no-revenue-a-year-before', detail: 'not-on-statement' });
});

test('the year before has another length (change of the fiscal year): empty', () => {
  const r = readFiling(csvOf(set(realRows(6834), 'PreviousFiscalYearStartDateDEI', '2024-07-01')), FIRM[6834], annual());
  assert.equal(r.now.revenue.value, 30087881000);
  for (const c of Object.values(r.yearBefore)) assert.equal(c.reason, 'year-before-of-another-length');
  assert.equal(readFiling(csvOf(set(realRows(6834), 'ComparativePeriodEndDateDEI', '2024-12-31')), FIRM[6834], annual()).yearBefore.revenue.reason, 'year-before-of-another-length', 'its end counts too');
  const other = realRows(6834).filter((z) => !(/NetSales/.test(z[0]) && z[2] === 'Prior1YearDuration'));
  other.push(['jpcrp_cor:OperatingRevenue1SummaryOfBusinessResults', '営業収益', 'Prior1YearDuration', '', 'その他', '期間', 'JPY', '円', 19982809000]);
  assert.equal(readFiling(csvOf(other), FIRM[6834], annual()).yearBefore.revenue.reason, 'year-before-in-another-row');
  assert.ok(yearApart('2023-02-28', '2024-02-29') && yearApart('2024-02-29', '2025-02-28') && !yearApart('2024-03-01', '2025-04-01'));
});

test('wrong unit: empty, in the row itself and in its twin on the statement', () => {
  for (const element of [NET_SALES, 'jppfs_cor:NetSales']) {
    const rows = realRows(6834);
    for (const z of rows) if (z[0] === element && z[2] === 'CurrentYearDuration') z[6] = 'USD';
    assert.equal(readFiling(csvOf(rows), FIRM[6834], annual()).now.revenue.reason, 'unit-is-not-yen');
  }
});

test('the filing contradicts the list or the firm: nothing is read', () => {
  assert.equal(reasonOf(realRows(6834), 7685), 'filing-names-another-firm');
  assert.equal(reasonOf(realRows(6834), 6834, annual({ end: '2025-03-31' })), 'list-and-filing-give-other-days');
  assert.equal(reasonOf(set(realRows(6834), 'TypeOfCurrentPeriodDEI', 'HY')), 'period-is-of-another-kind');
  assert.equal(reasonOf(set(realRows(6834), 'CurrentPeriodEndDateDEI', '2025-12-31')), 'list-and-filing-give-other-days', 'a year that does not end with the fiscal year');
  assert.equal(reasonOf(set(realRows(6834), 'AccountingStandardsDEI', 'JMIS')), 'accounting-standard-not-read');
  assert.equal(reasonOf(set(realRows(6834), 'AccountingStandardsDEI', 'constructor')), 'accounting-standard-not-read');
  const twice = realRows(6834), flag = twice.find((z) => z[0] === 'jpdei_cor:AccountingStandardsDEI').slice();
  flag[8] = 'IFRS';
  assert.equal(reasonOf([...twice, flag]), 'cover-data-contradicts-itself');
  const swapped = HEAD.slice(); swapped[6] = '単位'; swapped[7] = 'ユニットID';
  assert.equal(readFiling(csvOf(realRows(6834), swapped), FIRM[6834], annual()).reason, 'csv-layout-not-read');
  assert.equal(reasonOf([...realRows(6834), ['jppfs_cor:NetSales', 'cut row', 'CurrentYearDuration']]), 'csv-layout-not-read');
});

test('a correction is read only when it names the report it corrects, and stays out of the list until proven', () => {
  const rows = () => set(set(realRows(6834), 'AmendmentFlagDEI', 'true'), 'IdentificationOfDocumentSubjectToAmendmentDEI', 'S100ORIG');
  const r = readFiling(csvOf(rows()), FIRM[6834], annual({ corrects: 'S100ORIG' }));
  assert.equal(r.ok, true); assert.equal(r.now.revenue.value, 30087881000); assert.equal(r.corrects, 'S100ORIG');
  assert.deepEqual(rowFor(r, '2026-11-20'), { reason: OPEN, detail: 'annual JGAAP correction' });
  assert.equal(reasonOf(rows(), 6834, annual({ corrects: 'S100OTHR' })), 'correction-names-another-report');
  assert.equal(reasonOf(rows(), 6834, annual()), 'correction-names-another-report', 'a correction that the list shows as a first report');
  assert.equal(reasonOf(realRows(6834), 6834, annual({ corrects: 'S100ORIG' })), 'correction-names-another-report', 'a first report that the list shows as a correction');
});

// ── reader, constructed filings ─────────────────────────────────────────────────────────────────────────────────────
test('constructed half-year report: right period, never the full year, and kept out of the list until proven', () => {
  for (const single of [true, false]) {
    const r = readFiling(csvOf(halfYear({ single })), HALF_FIRM, HALF);
    assert.equal(r.ok, true, r.reason);
    assert.deepEqual([r.start, r.end, r.startYearBefore, r.endYearBefore], ['2026-04-01', '2026-09-30', '2025-04-01', '2025-09-30']);
    assert.deepEqual([r.now.revenue.value, r.yearBefore.revenue.value], [120000000, 100000000]);
    for (const c of Object.values(r.now)) assert.equal(c.proof, OPEN);
    assert.deepEqual(rowFor(r, '2026-11-20'), { reason: OPEN, detail: 'half-year JGAAP' });
  }
  const noPrior = halfYear().filter((z) => z[2] !== 'Prior1InterimDuration');
  assert.equal(readFiling(csvOf(noPrior), HALF_FIRM, HALF).yearBefore.revenue.reason, 'not-on-statement', 'the full year must not stand in');
  const wrong = halfYear(); wrong.find((z) => z[2] === 'InterimDuration' && z[4] === '連結')[4] = '個別';
  assert.equal(readFiling(csvOf(wrong), HALF_FIRM, HALF).reason, 'group-and-single-company-not-separable');
});

test('constructed: a bank without a revenue row stays empty, further revenue rows are not proven, two of them are none', () => {
  const industry = 'IndustryCodeWhenConsolidatedFinancialStatementsArePreparedInAccordanceWithIndustrySpecificRegulationsDEI', noSales = (rows) => rows.filter((z) => !/NetSales/.test(z[0]));
  const bank = readFiling(csvOf(noSales(halfYear({ over: { [industry]: 'BNK' }, extra: [['jpcrp_cor:OrdinaryIncomeSummaryOfBusinessResults', '経常収益', 'InterimDuration', '', 'その他', '期間', 'JPY', '円', 5000000000]] }))), HALF_FIRM, HALF);
  assert.equal(bank.now.revenue.reason, 'industry-form-not-read');
  const other = (n) => ['CurrentYearDuration', 'Prior1YearDuration'].map((c) => [`jpcrp_cor:OperatingRevenue${n}SummaryOfBusinessResults`, '営業収益', c, '', 'その他', '期間', 'JPY', '円', 7000000000]);
  const one = readFiling(csvOf([...noSales(realRows(6834)), ...other(1)]), FIRM[6834], annual());
  assert.deepEqual([one.now.revenue.value, one.now.revenue.proof, rowFor(one, '2026-11-20').reason], [7000000000, OPEN, OPEN]);
  assert.equal(readFiling(csvOf([...realRows(6834), ...other(1)]), FIRM[6834], annual()).now.revenue.reason, 'several-rows-of-this-kind');
});

test('constructed: US GAAP rows are read but stay out of the list; rows of another standard are never taken', () => {
  const us = set(realRows(6834), 'AccountingStandardsDEI', 'US GAAP');
  assert.equal(readFiling(csvOf(us), FIRM[6834], annual()).now.revenue.reason, 'not-on-statement');
  for (const [c, v] of [['CurrentYearDuration', 9000000000], ['Prior1YearDuration', 8000000000]]) us.push(['jpcrp_cor:RevenuesUSGAAPSummaryOfBusinessResults', '売上高', c, '', 'その他', '期間', 'JPY', '円', v]);
  const r = readFiling(csvOf(us), FIRM[6834], annual());
  assert.equal(r.now.revenue.value, 9000000000);
  assert.equal(rowFor(r, '2026-11-20').reason, OPEN);
  assert.equal(readFiling(csvOf(set(realRows(6834), 'AccountingStandardsDEI', 'IFRS')), FIRM[6834], annual()).now.revenue.reason, 'not-on-statement');
});

test('proven are only classes seen on real filings: general industry, untouched entries, one sales row in the summary', () => {
  const industry = 'IndustryCodeWhenConsolidatedFinancialStatementsArePreparedInAccordanceWithIndustrySpecificRegulationsDEI';
  for (const code of ['CNS', 'BNK', 'INS', 'SEC', 'RWY', '－']) {
    const r = readFiling(csvOf(set(realRows(6834), industry, code)), FIRM[6834], annual());
    assert.equal(r.now.revenue.value, 30087881000);
    for (const c of [...Object.values(r.now), ...Object.values(r.yearBefore)]) assert.equal(c.proof, OPEN, code);
    assert.equal(rowFor(r, '2026-11-20').reason, OPEN);
  }
  const touched = readFiling(realText(6834), FIRM[6834], annual({ changedByAgency: true }));
  assert.equal(touched.now.revenue.value, 30087881000); assert.equal(rowFor(touched, '2026-11-20').reason, OPEN);
  // IFRS stands on one real filing. A second sales row of the group in the summary, whatever its name, was not in it.
  for (const name of ['jpcrp_cor:NetSalesSummaryOfBusinessResults', 'jpcrp030000-asr_E36928-000:OperatingRevenueIFRSSummaryOfBusinessResults']) {
    const r = readFiling(csvOf([...realRows(4373), [name, '売上高', 'Prior1YearDuration', '', 'その他', '期間', 'JPY', '円', 1]]), FIRM[4373], annual());
    assert.equal(r.now.revenue.proof, OPEN, name); assert.equal(rowFor(r, '2026-11-20').reason, OPEN);
  }
});

test('the statement row stands in only as unproven, and the cross-check holds for every pair of names', () => {
  const alone = readFiling(csvOf(realRows(6834).filter((z) => !(z[0] === NET_SALES && !/NonConsolidated/.test(z[2])))), FIRM[6834], annual());
  assert.deepEqual([alone.now.revenue.value, alone.now.revenue.proof, rowFor(alone, '2026-11-20').reason], [30087881000, OPEN, OPEN]);
  const pairs = [[6834, 'jppfs_cor:NetSales', 'revenue', 30087881000], [6834, 'jppfs_cor:ProfitLossAttributableToOwnersOfParent', 'netIncome', 6210694000], [4373, 'jpigp_cor:RevenueIFRS', 'revenue', 58682000000], [4373, 'jpigp_cor:ProfitLossAttributableToOwnersOfParentIFRS', 'netIncome', 10538000000]];
  for (const [sec, element, field, value] of pairs) {
    const step = value % 1000000 ? 1000 : 1000000, base = realRows(sec).filter((z) => z[0] !== element), row = (v) => [element, 'x', 'CurrentYearDuration', '', '連結', '期間', 'JPY', '円', v];
    assert.equal(readFiling(csvOf([...base, row(value)]), FIRM[sec], annual()).now[field].value, value);
    assert.equal(readFiling(csvOf([...base, row(value + step - 1)]), FIRM[sec], annual()).now[field].value, value, 'cut to thousands or millions');
    assert.equal(readFiling(csvOf([...base, row(value + step)]), FIRM[sec], annual()).now[field].reason, 'summary-and-statement-differ', element);
  }
});

test('growth stays empty where rounding could move it, and with nothing or a loss a year before', () => {
  const c = (value, uncertainty) => ({ value, uncertainty });
  assert.equal(growthOf(c(5000000, 1000000), c(4000000, 1000000)).reason, 'rounding-uncertainty-too-large');
  assert.equal(growthOf(c(5000000, 1), c(-4000000, 1)).reason, 'rounding-uncertainty-too-large');
  assert.equal(growthOf(c(120000000, 1000), c(100000000, 1000)).value, 20);
});

// ── code list and daily lists (constructed from the specification) ──────────────────────────────────────────────────
const CODE_HEAD = 'ＥＤＩＮＥＴコード,提出者種別,上場区分,連結の有無,資本金,決算日,提出者名,提出者名（英字）,提出者名（ヨミ）,所在地,提出者業種,証券コード,提出者法人番号';
const filler = Array.from({ length: 3000 }, (_, i) => `"E${10000 + i}","内国法人・組合","上場","有","1","3月31日","Ｘ","X","","","機械","${1000 + i}1",""`);
const codeText = (...lines) => ['ダウンロード実行日,2026年12月26日現在,件数,1件', CODE_HEAD, ...filler, ...lines].join('\r\n') + '\r\n';
const line = (e, s, name = 'X, Inc.') => `"${e}","内国法人・組合","上場","有","1","3月31日","Ｘ","${name}","","","機械","${s}",""`;

test('join by securities code only; a cut or changed code list stops', () => {
  const codes = parseCodeList(codeText(line('E01717', '68340', 'SEIKOH GIKEN Co., Ltd.'), line('E00436', '25935', 'preferred share'), line('E77777', '', 'no code')));
  assert.equal(codes.get('68340').name, 'SEIKOH GIKEN Co., Ltd.');
  const { firms, without } = joinFirms(['6834.T', '2593.T', '8951.T', 'SAP.DE'], codes);
  assert.deepEqual(firms.map((f) => [f.ticker, f.edinetCode]), [['6834.T', 'E01717']]);
  assert.deepEqual(without, [{ ticker: '2593.T', reason: 'no-code-in-the-register' }, { ticker: '8951.T', reason: 'no-code-in-the-register' }, { ticker: 'SAP.DE', reason: 'not-a-tokyo-ticker' }]);
  assert.throws(() => parseCodeList(['x', CODE_HEAD, line('E01717', '68340')].join('\n')), /only 1 securities codes/);
  assert.throws(() => parseCodeList(codeText().replace('証券コード', 'コード')), /column missing: secCode/);
  assert.throws(() => parseCodeList(codeText(line('E01717', '68340'), line('E01718', '68340'))), /stands twice/);
});

let seq = 0;
const NONE = { edinetCode: null, secCode: null, JCN: null, filerName: null, fundCode: null, ordinanceCode: null, formCode: null, docTypeCode: null, periodStart: null, periodEnd: null, submitDateTime: null, docDescription: null, parentDocID: null, opeDateTime: null,
  withdrawalStatus: '0', docInfoEditStatus: '0', disclosureStatus: '0', xbrlFlag: '0', csvFlag: '0', legalStatus: '0' };
/** CONSTRUCTED list record in the form of the specification's samples. */
const record = (docID, type, over = {}) => ({ seqNumber: ++seq, docID, ...NONE, edinetCode: 'E01717', secCode: '68340', ordinanceCode: '010', docTypeCode: type, periodStart: '2025-04-01', periodEnd: '2026-03-31', submitDateTime: '2026-06-18 10:00', xbrlFlag: '1', csvFlag: '1', legalStatus: '1', ...over });
const gone = (docID, parent = null) => ({ seqNumber: ++seq, docID, ...NONE, parentDocID: parent, withdrawalStatus: '2' });
const letter = (docID, parent, when) => ({ seqNumber: ++seq, docID, ...NONE, parentDocID: parent, withdrawalStatus: '1', submitDateTime: when });
const choose = (days, firm = FIRM[6834]) => chooseFilings(firm, stateOf(Object.entries(days).flatMap(([d, r]) => shorten(d, r))));
const YEAR = () => record('S100YEAR', '120'), LAST = () => record('S100LAST', '120', { periodStart: '2024-04-01', periodEnd: '2025-03-31', submitDateTime: '2025-12-20 10:00' });
const FIX = (over = {}) => record('S100FIX1', '130', { parentDocID: 'S100YEAR', submitDateTime: '2026-07-10 09:00', periodStart: null, periodEnd: null, ...over });

test('list: newest yearly report, and the half-year report only when its fiscal year is younger', () => {
  const half = (over) => record('S100HALF', '160', { submitDateTime: '2026-11-13 15:00', periodStart: '2026-04-01', periodEnd: '2027-03-31', ...over });
  assert.equal(choose({ '2025-12-20': [LAST()], '2026-06-18': [YEAR()] }).newest.docID, 'S100YEAR');
  assert.equal(choose({ '2026-06-18': [YEAR()], '2026-11-13': [half()] }).newest.docID, 'S100HALF');
  assert.equal(choose({ '2026-06-18': [YEAR()], '2025-11-13': [half({ periodStart: '2025-04-01', periodEnd: '2026-03-31', submitDateTime: '2025-11-13 15:00' })] }).newest.docID, 'S100YEAR');
  const broken = choose({ '2026-06-18': [YEAR()], '2026-11-13': [half({ csvFlag: '0' })] });
  assert.equal(broken.reason, 'report-not-machine-readable', 'an older report is not shown as the newest');
  assert.equal(choose({}).reason, 'no-report-in-the-window');
});

test('list: a fund report of the same filer and a report under other codes are not the firm', () => {
  assert.equal(choose({ '2026-06-18': [YEAR()], '2026-08-01': [record('S100FUND', '120', { ordinanceCode: '030', periodStart: '2025-05-01', periodEnd: '2026-04-30' })] }).newest.docID, 'S100YEAR');
  assert.equal(choose({ '2026-06-18': [record('S100YEAR', '120', { edinetCode: 'E55555' })] }).reason, 'list-and-register-give-other-codes');
});

test('list: a correction replaces its report; one that cannot be read or placed stops the firm', () => {
  const at0 = { '2026-06-18': [YEAR()] };
  const c = choose({ ...at0, '2026-07-10': [FIX()] }).newest;
  assert.deepEqual([c.docID, c.corrects, c.end], ['S100FIX1', 'S100YEAR', '2026-03-31']);
  assert.equal(choose({ ...at0, '2026-07-10': [FIX()], '2026-08-10': [FIX({ docID: 'S100FIX2', parentDocID: 'S100FIX1', submitDateTime: '2026-08-10 09:00' })] }).newest.docID, 'S100FIX2');
  assert.equal(choose({ ...at0, '2026-07-10': [FIX({ csvFlag: '0', xbrlFlag: '0' })] }).reason, 'correction-not-machine-readable');
  assert.equal(choose({ ...at0, '2026-07-10': [FIX({ parentDocID: null })] }).newest.corrects, 'S100YEAR', 'without a parent the filing itself must name the report');
  assert.equal(choose({ '2026-07-10': [FIX()] }).reason, 'correction-of-an-unknown-report');
  assert.equal(choose({ ...at0, '2026-06-20': [record('S100AGAN', '120', { submitDateTime: '2026-06-20 10:00' })] }).reason, 'two-reports-for-one-period');
});

test('list: a correction that may concern the firm but fits only in part never vanishes', () => {
  const at0 = { '2025-12-20': [LAST()], '2026-06-18': [YEAR()] }, PERIOD = { periodStart: '2025-04-01', periodEnd: '2026-03-31' }, OLD = { periodStart: '2023-04-01', periodEnd: '2024-03-31' };
  const stops = {
    'parent typed wrong, same period': FIX({ parentDocID: 'S100TYPO', ...PERIOD }),
    'parent typed wrong, no period': FIX({ parentDocID: 'S100TYPO' }),
    'our report, codes missing': FIX({ edinetCode: null, secCode: null }),
    'our report, codes of another firm': FIX({ edinetCode: 'E55555', secCode: '55550' }),
    'our report, other ordinance': FIX({ ordinanceCode: '015' }),
    'our filer, other ordinance, no parent': FIX({ parentDocID: null, ordinanceCode: null }),
    'fund ordinance, but our report': FIX({ ordinanceCode: '030' }),
    'fund ordinance, but our period': FIX({ ordinanceCode: '030', parentDocID: null, ...PERIOD }),
    'our report, other period': FIX({ ...OLD }),
    'older report, but our period': FIX({ parentDocID: 'S100LAST', ...PERIOD }),
    'later period than any report': FIX({ parentDocID: null, periodStart: '2026-04-01', periodEnd: '2027-03-31' }),
  };
  for (const [name, c] of Object.entries(stops)) {
    const r = choose({ ...at0, '2026-07-10': [c] });
    assert.equal(r.reason, 'correction-not-assigned-with-certainty', name); assert.equal(r.detail, 'S100FIX1', name);
  }
  const passes = { 'of the older report': FIX({ parentDocID: 'S100LAST' }), 'of a year before the window': FIX({ parentDocID: 'S100OLDR', ...OLD }), 'an older year, no parent': FIX({ parentDocID: null, ...OLD }), 'a fund': FIX({ ordinanceCode: '030', parentDocID: 'S100FUND' }) };
  for (const [name, c] of Object.entries(passes)) {
    const r = choose({ ...at0, '2026-07-10': [c] });
    assert.deepEqual([r.newest.docID, r.reason, r.passedCorrections], ['S100YEAR', undefined, ['S100FIX1']], name + ': passes, but is named');
  }
  const half = choose({ ...at0, '2026-07-10': [FIX({ parentDocID: 'S100TYPO', ...PERIOD })], '2026-11-13': [record('S100HALF', '160', { submitDateTime: '2026-11-13 15:00', periodStart: '2026-04-01', periodEnd: '2027-03-31' })] });
  assert.equal(half.newest.docID, 'S100HALF', 'a yearly correction does not touch the newer half-year report');
  // No firm can be named at all: listed. One that names another filer is the business of that filer.
  const s = stateOf(Object.entries({ ...at0, '2026-07-10': [FIX({ docID: 'S100NOBO', parentDocID: 'S100TYPO', edinetCode: null, secCode: null }), FIX({ docID: 'S100OTHR', parentDocID: null, edinetCode: 'E55555', secCode: '55550' })] }).flatMap(([d, r]) => shorten(d, r)));
  assert.deepEqual(unassignedCorrections(s), ['S100NOBO']);
});

test('list: a withdrawn report is gone at once, on the next day too, and its corrections with it', () => {
  const sameDay = { '2025-12-20': [LAST()], '2026-06-18': [YEAR()], '2026-07-10': [FIX()], '2026-07-20': [letter('S100LETR', 'S100YEAR', '2026-07-20 09:30')] };
  assert.equal(choose(sameDay).newest.docID, 'S100LAST');
  assert.equal(choose({ '2025-12-20': [LAST()], '2026-06-18': [gone('S100YEAR')], '2026-07-10': [gone('S100FIX1', 'S100YEAR')], '2026-07-20': [letter('S100LETR', 'S100YEAR', '2026-07-20 09:30')] }).newest.docID, 'S100LAST');
  assert.equal(choose({ '2026-06-18': [YEAR()], '2026-07-10': [FIX()], '2026-07-20': [letter('S100LETR', 'S100FIX1', '2026-07-20 09:30')] }).newest.docID, 'S100YEAR', 'only the correction was withdrawn');
  const { '2025-12-20': _, ...only } = sameDay;
  assert.equal(choose(only).reason, 'no-report-in-the-window', 'the correction of a withdrawn report is no trace of another report');
  // Edited by the agency first, withdrawn later: the record of the edit must not bring the report back.
  const news = record('S100YEAR', '120', { docInfoEditStatus: '1', opeDateTime: '2026-06-19 09:30' });
  assert.equal(choose({ '2025-12-20': [LAST()], '2026-06-18': [gone('S100YEAR')], '2026-06-19': [news] }).newest.docID, 'S100LAST');
  assert.ok(stateOf(shorten('2026-06-18', [gone('S100YEAR')])).withdrawn.has('S100YEAR'), 'the emptied entry alone says it, without the letter');
});

test('list: an entry edited by the agency counts with its new values, a hidden one not at all', () => {
  const edited = { '2026-06-18': [record('S100YEAR', '120', { periodEnd: '2025-03-31', docInfoEditStatus: '2' })] }, news = record('S100YEAR', '120', { docInfoEditStatus: '1', opeDateTime: '2026-06-19 09:30' });
  const c = choose({ ...edited, '2026-06-19': [news] }).newest;
  assert.deepEqual([c.end, c.changedByAgency], ['2026-03-31', true]);
  assert.equal(choose({ '2026-06-18': [YEAR()] }).newest.changedByAgency, false);
  assert.equal(choose(edited).reason, 'edited-entry-not-in-the-window');
  const event = (s, when) => record('S100YEAR', '120', { disclosureStatus: s, opeDateTime: when });
  assert.equal(choose({ '2026-06-18': [YEAR()], '2026-07-01': [event('1', '2026-07-01 19:30')] }).reason, 'report-hidden');
  assert.equal(choose({ '2026-06-18': [record('S100YEAR', '120', { disclosureStatus: '2' })] }).reason, 'report-hidden');
  assert.equal(choose({ '2026-06-18': [YEAR()], '2026-07-01': [event('1', '2026-07-01 19:30')], '2026-08-01': [event('3', '2026-08-01 17:30')] }).newest.docID, 'S100YEAR');
  assert.equal(choose({ '2026-06-18': [YEAR()], '2026-07-10': [FIX({ disclosureStatus: '2' })] }).reason, 'report-hidden', 'a hidden correction');
  assert.equal(choose({ '2026-06-18': [YEAR()], '2026-06-19': [YEAR()] }).reason, 'two-entries-for-one-document');
});

// ── requests ────────────────────────────────────────────────────────────────────────────────────────────────────────
const json = (o) => ({ code: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, body: Buffer.from(JSON.stringify(o)) });
const listAnswer = (day, results) => json({ metadata: { title: 'x', parameter: { date: day, type: '2' }, resultset: { count: results.length }, processDateTime: day + ' 23:59', status: '200', message: 'OK' }, results });
const TOO_MANY = json({ StatusCode: 429, message: 'Too Many Requests' });

test('requests: the key goes where the specification wants it, errors inside a 200 are errors', async () => {
  const urls = [], waits = [];
  let answers = [];
  const client = createClient({ key: FAKE_KEY, pauseMs: 0, sleep: async (ms) => { waits.push(ms); }, fetch: async (u) => { urls.push(u); const a = answers.shift(); if (a instanceof Error) throw a; return a; } });
  answers = [listAnswer('2026-06-18', [])];
  assert.deepEqual((await client.list('2026-06-18')).results, []);
  const u = new URL(urls[0]);
  assert.equal(u.origin + u.pathname, 'https://api.edinet-fsa.go.jp/api/v2/documents.json');
  assert.deepEqual(Object.fromEntries(u.searchParams), { date: '2026-06-18', type: '2', 'Subscription-Key': FAKE_KEY });

  answers = [json({ metadata: { title: 'x', status: '404', message: 'Not Found' } })];
  await assert.rejects(client.list('2026-06-18'), /status 404/);
  answers = [listAnswer('2026-06-17', [])];
  const many = () => Array.from({ length: 4 }, () => answers[0]);
  answers = many(); await assert.rejects(client.list('2026-06-18'), /another day/);
  const cut = listAnswer('2026-06-18', []); cut.body = Buffer.from(cut.body.toString().replace('"count":0', '"count":7'));
  answers = [cut, cut, cut, cut]; await assert.rejects(client.list('2026-06-18'), /announces 7 records and holds 0/);
  answers = [json({ StatusCode: 401, message: 'Access denied due to invalid subscription key.' })];
  await assert.rejects(client.list('2026-06-18'), KeyError);

  waits.length = 0; answers = [TOO_MANY, listAnswer('2026-06-18', [])];
  await client.list('2026-06-18'); assert.deepEqual(waits, [QUOTA_WAITS_MS[0]]);
  answers = Array(4).fill(TOO_MANY); await assert.rejects(client.list('2026-06-18'), QuotaError);
  answers = [json({ metadata: { status: '404' } })]; await assert.rejects(client.document('S100AAAA'), /status 404/);
  answers = [{ code: 200, headers: { 'content-type': 'application/pdf' }, body: Buffer.from('%PDF') }]; await assert.rejects(client.document('S100AAAA'), /hidden/);
  assert.throws(() => client.document('../x'), /not a document number/);
  answers = Array(4).fill({ code: 200, headers: { 'content-type': 'x'.repeat(33) + FAKE_KEY }, body: Buffer.alloc(30) });
  await assert.rejects(client.document('S100AAAA'), (e) => !e.message.includes(FAKE_KEY.slice(0, 4)));
});

test('requests through the real lib/fetch-retry.js, only its socket replaced: shapes, statuses and texts fit together', async () => {
  const { fetchBuffer } = require('../lib/fetch-retry.js');
  const through = (answer) => createClient({ key: FAKE_KEY, pauseMs: 0, sleep: async () => {}, fetch: (u, o) => fetchBuffer(u, { ...o, _get: async (...a) => answer(...a), _schlaf: async () => {} }) });
  const http = (code) => () => ({ code, headers: { 'content-type': 'application/json' }, body: Buffer.from('{}') });
  let seen;
  assert.deepEqual((await through((u, headers) => { seen = { u, headers }; return listAnswer('2026-06-18', []); }).list('2026-06-18')).results, []);
  assert.ok(seen.u.includes(encodeURIComponent(FAKE_KEY)) && /screener-data/.test(seen.headers['User-Agent']));
  assert.equal((await through(() => DOCS.S100YEAR()).document('S100YEAR')).readUInt32LE(0), 0x04034b50);
  const cases = [[http(401), KeyError, /refuses the key/], [http(429), QuotaError, /too many requests/], [http(404), Error, /HTTP 404/], [http(503), Error, /HTTP 503/], [() => { throw new Error('getaddrinfo ENOTFOUND'); }, Error, /ENOTFOUND/]];
  for (const [answer, type, text] of cases) await assert.rejects(through(answer).list('2026-06-18'), (e) => {
    assert.ok(e instanceof type, e.constructor.name); assert.match(e.message, text);
    const all = [e.message, e.stack, String(e.cause || '')].join(' ');
    assert.equal(redact(all, FAKE_KEY), all, 'no key and no keyed address in the error'); return true;
  });
});

test('known answers: the three real filings against the yearly series stored on 26.12.2026 (frozen: the live file changes)', () => {
  const known = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'jp-secannual-known-20261226.json'), 'utf8'));
  const readings = [7685, 6834, 4373].map((sec) => readFiling(realText(sec), FIRM[sec], annual({ docID: known[sec + '.T'].docID, ...(sec === 7685 ? { start: '2025-01-01', end: '2025-12-31' } : {}) })));
  assert.deepEqual(againstKnown(readings, known), { compared: 24, differ: [] });
  readings[0].now.revenue.value += 1;
  assert.equal(againstKnown(readings, known).differ.length, 1);
});

test('the key: only from the environment, and never in a text', () => {
  assert.throws(() => keyFrom({}), /EDINET_KEY is not set/);
  assert.throws(() => keyFrom({ EDINET_KEY: 'has a blank in the middle' }), /does not look like a key/);
  for (const form of [FAKE_KEY, encodeURIComponent(FAKE_KEY), new URLSearchParams({ a: FAKE_KEY }).toString().slice(2)]) {
    assert.equal(redact('before ' + form + ' after', FAKE_KEY), 'before REDACTED after');
    assert.throws(() => assertNoKey('x' + form, FAKE_KEY), /output refused/);
  }
  assert.equal(redact('https://h/x?type=5&Subscription-Key=abc&z=1'), 'https://h/x?type=5&Subscription-Key=REDACTED&z=1');
  for (const f of ['lib/jp-edinet-client.js', 'lib/jp-edinet-index.js', 'lib/jp-official-reader.js', 'scripts/fetch-jp-official.js']) {
    const code = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\.env['"`]|ladeSchluessel|holeCsv/, f + ' must not reach a key file or the older fetch');
  }
});

// ── the whole run, offline ──────────────────────────────────────────────────────────────────────────────────────────
/** ZIP with stored entries; the reader checks no checksum. */
function zipOf(files) {
  const parts = [], dir = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    parts.push(h, n, data); dir.push(c, n); offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(dir), e = Buffer.alloc(22), count = Object.keys(files).length;
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(count, 8); e.writeUInt16LE(count, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, e]);
}
function shiftJis(text) { // Node only decodes Shift_JIS: build the way back from its own decoder
  const back = new Map(), dec = new TextDecoder('shift_jis');
  for (let a = 0x81; a <= 0xfc; a++) { if (a > 0x9f && a < 0xe0) continue; for (let b = 0x40; b <= 0xfc; b++) { const s = dec.decode(Uint8Array.of(a, b)); if (s.length === 1 && s !== '\ufffd' && !back.has(s)) back.set(s, [a, b]); } }
  return Buffer.from([...text].flatMap((c) => (c.charCodeAt(0) < 0x80 ? [c.charCodeAt(0)] : back.get(c) || assert.fail('no Shift_JIS for ' + c))));
}
const CODE_ZIP = zipOf({ 'EdinetcodeDlInfo.csv': shiftJis(codeText(line('E01717', '68340'), line('E36928', '43730'), line('E99999', '99990'))) });
const reportZip = (text, kind) => ({ code: 200, headers: { 'content-type': 'application/octet-stream' }, body: zipOf({ 'XBRL_TO_CSV/jpaud-aar-cn-001.csv': Buffer.from('x'), [`XBRL_TO_CSV/jpcrp030000-${kind}-001_E01717-000.csv`]: Buffer.from('\ufeff' + text, 'utf16le') }) });
const NOW = Date.parse('2026-11-20T03:00:00Z');
const LISTS = {
  '2026-06-18': () => [record('S100YEAR', '120'), record('S100SIMP', '120', { edinetCode: 'E36928', secCode: '43730' })],
  '2026-11-13': () => [record('S100HHHH', '160', { edinetCode: 'E99999', secCode: '99990', periodStart: '2026-04-01', periodEnd: '2027-03-31', submitDateTime: '2026-11-13 15:00' })],
};
const DOCS = { S100YEAR: () => reportZip(realText(6834), 'asr'), S100SIMP: () => reportZip(realText(4373), 'asr'), S100HHHH: () => reportZip(csvOf(halfYear()), 'ssr') };

/** Runs main in a folder of its own. @param {Function} [answer] (url) => answer or undefined for the normal one. */
async function run({ answer = () => undefined, argv = [], env = { EDINET_KEY: FAKE_KEY }, dir, known = {}, now = () => NOW } = {}) {
  const base = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'jp-edinet-')), out = path.join(base, 'out'), board = path.join(base, 'board'), state = path.join(base, 'state.json'), logs = [], urls = [];
  fs.mkdirSync(board, { recursive: true });
  fs.writeFileSync(path.join(board, 'x.json'), JSON.stringify({ cohort: { profitable: ['6834.T', '4373.T', '9999.T', '8951.T', 'AAPL'].map((ticker) => ({ ticker })) } }));
  const fetch = async (u) => {
    urls.push(u);
    const special = answer(u, urls);
    if (special) { if (special instanceof Error) throw special; return special; }
    if (u.includes('/codelist/')) return { code: 200, headers: {}, body: CODE_ZIP };
    const { pathname, searchParams } = new URL(u);
    if (pathname.endsWith('/documents.json')) { const d = searchParams.get('date'); return listAnswer(d, LISTS[d] ? LISTS[d]() : [0, 6].includes(new Date(d).getUTCDay()) ? [] : [record('S100ANYO', '180', { edinetCode: 'E55555', secCode: null })]); }
    return DOCS[pathname.split('/').pop()]();
  };
  const r = await main({ argv: ['--out=' + out, '--state=' + state, '--board-dir=' + board, '--full', '--days=200', ...argv], env, log: (m) => logs.push(m), now, fetch, sleep: async () => {}, pauseMs: 0, known });
  const files = Object.fromEntries((fs.existsSync(out) ? fs.readdirSync(out) : []).map((f) => [f, fs.readFileSync(path.join(out, f), 'utf8')]));
  return { ...r, base, logs, urls, files, state: fs.existsSync(state) ? fs.readFileSync(state, 'utf8') : '' };
}
const clean = (...rs) => { for (const r of rs) fs.rmSync(r.base, { recursive: true, force: true }); };

test('whole run: draft list in the common format, marked as a shadow; unproven and unjoined firms are named', async () => {
  const r = await run();
  assert.equal(r.exitCode, 0, r.logs.join('\n'));
  const v = JSON.parse(r.files['official-view-draft.json']);
  assert.deepEqual([v.schema, v.shadow, v.country, v.currency, v.asOf], ['country-official-view/v1', true, 'jp', 'JPY', '2026-11-20']);
  assert.deepEqual(v.rows.map((x) => [x.ticker, x.revenue.value, x.revenueYearBefore.value]), [['4373.T', 58682000000, 47394000000], ['6834.T', 30087881000, 19982809000]]);
  assert.deepEqual(v.without.map((x) => [x.ticker, x.reason]), [['8951.T', 'no-code-in-the-register'], ['9999.T', OPEN]]);
  assert.equal(v.counts.listings, 4);
  assert.equal(v.attribution, ATTRIBUTION);
  assert.match(ATTRIBUTION, /^出典：EDINET閲覧（提出）サイト（https:\/\/disclosure2\.edinet-fsa\.go\.jp\/）、PDL1\.0（https:\/\/www\.digital\.go\.jp\//);
  assert.ok(r.urls.filter((u) => u.includes('documents.json'))[0].includes('date=2026-11-20'), "today's list first");
  assert.equal(JSON.parse(r.files['readings.json']).readings.length, 3);
  // A second start on the same day asks again for the code list and for today, whose list still grows.
  const again = await run({ dir: r.base });
  assert.equal(again.exitCode, 0); assert.equal(again.urls.length, 2); assert.ok(again.urls[1].includes('date=2026-11-20'));
  // A state of other code or of another day is not used.
  for (const over of [{ code: 'other' }, { day: '2026-12-25' }]) {
    fs.writeFileSync(path.join(r.base, 'state.json'), JSON.stringify({ ...JSON.parse(again.state), ...over }));
    assert.equal((await run({ dir: r.base })).urls.length, 1 + 200 + 3);
  }
  clean(r);
});

test('whole run: a day that fails is named, the run is red, no list is written and an old one is removed; the next start goes on', async () => {
  const good = await run(), bad = await run({ dir: good.base, answer: (u) => (u.includes('date=2026-09-01') ? json({ metadata: { status: '500', message: 'Internal Server Error' } }) : undefined), argv: ['--days=201'] });
  assert.equal(bad.exitCode, 0, 'the day was already there');
  clean(good);
  const r = await run({ answer: (u) => (u.includes('date=2026-09-01') ? json({ metadata: { status: '500', message: 'Internal Server Error' } }) : undefined) });
  assert.equal(r.exitCode, 1);
  assert.deepEqual(JSON.parse(r.files['index.json']).failedDays.map((d) => d.day), ['2026-09-01']);
  assert.ok(!('official-view-draft.json' in r.files) && /2026-09-01/.test(r.files['summary.md']) && /Incomplete/.test(r.files['summary.md']));
  fs.writeFileSync(path.join(r.base, 'out', 'official-view-draft.json'), '{}');
  const still = await run({ dir: r.base, answer: (u) => (u.includes('date=2026-09-01') ? json({ metadata: { status: '404' } }) : undefined) });
  assert.ok(!('official-view-draft.json' in still.files), 'the list of an earlier run must not stay');
  const next = await run({ dir: r.base });
  assert.equal(next.exitCode, 0); assert.equal(next.urls.filter((u) => u.includes('documents.json')).length, 2);
  clean(r);
});

test("whole run: too many requests stops with the state saved; without today's list nothing older is asked", async () => {
  let n = 0;
  const r = await run({ answer: (u) => (u.includes('documents.json') && ++n > 30 ? TOO_MANY : undefined) });
  assert.equal(r.exitCode, 1);
  assert.equal(Object.keys(JSON.parse(r.state).lists).length, 30);
  assert.equal(n, 30 + 1 + QUOTA_WAITS_MS.length, 'no further day is tried after the stop');
  const t = await run({ answer: (u) => (u.includes('date=2026-11-20') ? json({ metadata: { status: '404' } }) : undefined) });
  assert.equal(t.exitCode, 1); assert.equal(t.urls.filter((u) => u.includes('documents.json')).length, 1);
  assert.match(t.files['summary.md'], /nightly update/);
  clean(r, t);
});

const EMPTY = (d) => (u) => (u.includes('documents.json') && (!d || u.includes('date=' + d)) ? listAnswer(new URL(u).searchParams.get('date'), []) : undefined);
test('whole run: an empty list of a working day is named and the draft list does not get its usual name; nothing at all is red', async () => {
  const one = await run({ answer: EMPTY('2026-11-13') });
  assert.equal(one.exitCode, 0);
  assert.deepEqual(JSON.parse(one.files['index.json']).emptyWeekdays, ['2026-11-13']);
  assert.match(one.files['summary.md'], /2026-11-13/); assert.match(one.files['summary.md'], /To be checked/); assert.doesNotMatch(one.files['summary.md'], /^Complete/m);
  assert.ok(!('official-view-draft.json' in one.files));
  assert.deepEqual(JSON.parse(one.files['official-view-to-be-checked.json']).toBeChecked, { emptyWeekdays: ['2026-11-13'] });
  const then = await run({ dir: one.base });
  assert.ok('official-view-draft.json' in then.files && !('official-view-to-be-checked.json' in then.files), 'an empty weekday is asked for again on the next start');
  const none = await run({ answer: EMPTY() });
  assert.equal(none.exitCode, 1); assert.match(none.files['summary.md'], /every daily list is empty/); assert.doesNotMatch(none.files['summary.md'], /^Complete/m);
  const refused = await run({ answer: (u) => (u.includes('/documents/') ? reportZip(csvOf([]), u.includes('S100HHHH') ? 'ssr' : 'asr') : undefined) });
  assert.equal(refused.exitCode, 1); assert.match(refused.files['summary.md'], /every filing was refused/);
  const nothing = await run({ answer: (u) => (u.includes('documents.json') ? listAnswer(new URL(u).searchParams.get('date'), [record('S100ANYO', '180', { edinetCode: 'E55555' })]) : undefined) });
  assert.equal(nothing.exitCode, 1); assert.match(nothing.files['summary.md'], /no report of any firm/);
  clean(one, none, refused, nothing);
});

test('whole run: what the evening adds to today counts on a second start; a letter without a name and a correction of nobody are listed', async () => {
  const first = await run(), today = (...r) => (u) => (u.includes('date=2026-11-20') ? listAnswer('2026-11-20', r) : undefined);
  assert.ok(JSON.parse(first.files['official-view-draft.json']).rows.some((x) => x.ticker === '6834.T'));
  const second = await run({ dir: first.base, answer: today(letter('S100LETR', 'S100YEAR', '2026-11-20 17:00'), letter('S100LET2', null, '2026-11-20 17:01'), FIX({ docID: 'S100NOBO', parentDocID: 'S100TYPO', edinetCode: null, secCode: null, submitDateTime: '2026-11-20 17:02' })) });
  assert.equal(second.exitCode, 0, second.logs.join('\n'));
  assert.ok(!JSON.parse(second.files['official-view-draft.json']).rows.some((x) => x.ticker === '6834.T'), 'withdrawn in the evening');
  assert.match(second.files['summary.md'], /S100LET2/); assert.match(second.files['summary.md'], /S100NOBO/);
  // The agency edits the entry: the stored reading was made without that and is not used.
  const third = await run({ dir: first.base, answer: today(record('S100YEAR', '120', { docInfoEditStatus: '1', opeDateTime: '2026-11-20 18:00' })) });
  assert.equal(JSON.parse(third.files['official-view-draft.json']).without.find((x) => x.ticker === '6834.T').reason, OPEN);
  assert.equal(third.urls.filter((u) => u.includes('/documents/')).length, 1);
  clean(first);
});

test('whole run: nothing with the key is written, and the time limit stops it', async () => {
  const k = await run({ answer: (u) => { if (!u.includes('date=2026-11-19')) return undefined; const a = JSON.parse(listAnswer('2026-11-19', []).body); a.metadata.processDateTime = FAKE_KEY; return json(a); } });
  assert.equal(k.exitCode, 1); assert.match(k.logs.join('\n'), /output refused/); assert.ok(!(k.state + Object.values(k.files).join('')).includes(FAKE_KEY));
  let ms = 0;
  const slow = await run({ argv: ['--max-minutes=1'], now: () => NOW + (ms += 1000) });
  assert.equal(slow.exitCode, 1); assert.match(slow.files['summary.md'], /time is up/); assert.ok(slow.urls.length < 100);
  clean(k, slow);
});

test('a ZIP that unpacks to more or less than it says is refused', () => {
  const zlib = require('node:zlib'), data = Buffer.alloc(300000, 65), packed = zlib.deflateRawSync(data);
  const said = (size) => { const z = zipOf({ 'a.csv': packed }), cd = z.readUInt32LE(z.length - 6); z.writeUInt16LE(8, 8); z.writeUInt16LE(8, cd + 10); z.writeUInt32LE(size, cd + 24); return z; };
  assert.equal(entryOf(said(300000), /csv$/).length, 300000);
  assert.throws(() => entryOf(said(100), /csv$/), { code: 'ERR_BUFFER_TOO_LARGE' }, 'stops while unpacking, not after'); assert.throws(() => entryOf(said(300001), /csv$/)); assert.throws(() => entryOf(said(300 * 1024 * 1024), /csv$/), /too large/);
});

test('whole run: a document that cannot be had, or a figure other than the stored one of the same document, holds the list back', async () => {
  const r = await run({ answer: (u) => (u.includes('S100SIMP') ? json({ metadata: { status: '404' } }) : undefined) });
  assert.equal(r.exitCode, 1); assert.deepEqual(JSON.parse(r.files['readings.json']).notRead, ['4373.T S100SIMP']); assert.ok(!('official-view-draft.json' in r.files));
  const series = (...v) => v.map((value) => ({ value })), known = (rev) => ({ '6834.T': { docID: 'S100YEAR', annualRev: series(rev, 19982809000), annualOpInc: series(7733176000, 2817252000), annualNetIncome: series(6210694000, 2225362000), annualGrossProfit: series(14051117000, 7288033000) } });
  const same = await run({ known: known(30087881000) }), other = await run({ known: known(1) });
  assert.deepEqual(JSON.parse(same.files['readings.json']).knownAnswers, { compared: 8, differ: [] });
  assert.equal(other.exitCode, 1); assert.match(other.files['summary.md'], /6834\.T revenue: 30087881000 against 1/);
  assert.equal(againstKnown([], {}).compared, 0);
  clean(r, same, other);
});

test('whole run: no key leaves in any log, error, state or output, on every way it can fail', async () => {
  const withUrl = (text) => (u) => (u.includes('codelist') ? undefined : new Error(u + ' -> ' + text)); // what lib/fetch-retry.js throws
  const ways = { ok: () => undefined, refused: withUrl('HTTP 401 (nicht wiederholbar)'), gone: withUrl('HTTP 404 (nicht wiederholbar)'), broken: withUrl('nach 1 Versuchen aufgegeben: HTTP 503'), quota: withUrl('nach 1 Versuchen aufgegeben: HTTP 429'),
    network: withUrl('nach 1 Versuchen aufgegeben: getaddrinfo ENOTFOUND'), echo: (u) => (u.includes('codelist') ? undefined : { code: 200, headers: {}, body: Buffer.from('<html>' + u) }),
    documents: (u) => (u.includes('/documents/') ? new Error(u + ' -> HTTP 404 (nicht wiederholbar)') : undefined), badZip: (u) => (u.includes('/documents/') ? { code: 200, headers: { 'content-type': 'application/octet-stream' }, body: Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(40)]) } : undefined) };
  const real = { log: console.log, warn: console.warn, error: console.error }, leaked = [];
  for (const k of Object.keys(real)) console[k] = (...a) => { leaked.push(a.join(' ')); real[k](...a); };
  try {
    for (const [name, answer] of Object.entries(ways)) {
      leaked.length = 0;
      const r = await run({ answer });
      assert.equal(r.exitCode, name === 'ok' ? 0 : 1, name);
      assert.ok(r.urls.some((u) => u.includes(encodeURIComponent(FAKE_KEY))), name + ': the key was in play');
      const all = [...r.logs, ...leaked, ...Object.values(r.files), r.state].join('\n');
      for (const form of [FAKE_KEY, encodeURIComponent(FAKE_KEY), JSON.stringify(FAKE_KEY).slice(1, -1)]) assert.ok(!all.includes(form), name + ': key found');
      assert.doesNotMatch(all, /Subscription-Key=(?!REDACTED)/, name);
      clean(r);
    }
  } finally { Object.assign(console, real); }
  const none = await run({ env: {} });
  assert.equal(none.exitCode, 1); assert.equal(none.urls.length, 0); assert.match(none.logs.join('\n'), /EDINET_KEY is not set/);
  clean(none);
});

test('options and sample', () => {
  assert.equal(optionsOf(['--out=x']).sample, 20); assert.equal(optionsOf(['--out=x', '--full']).sample, null);
  for (const bad of [['--out=x', '--sample=20; rm'], ['--out=x', '--sample=0'], ['--out=x', '--key=1'], []]) assert.throws(() => optionsOf(bad));
  const firms = Array.from({ length: 700 }, (_, i) => ({ ticker: String(1000 + i) + '.T' })), s = sampleOf(firms, 20, ['1003.T', '1500.T']);
  assert.equal(s.length, 20); assert.ok(s.some((f) => f.ticker === '1003.T') && s.some((f) => f.ticker === '1500.T'));
});

test('workflow: by hand only, read only, the key in one step, nothing committed', () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'jp-edinet-shadow.yml'), 'utf8').replace(/\r\n/g, '\n'), code = wf.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.deepEqual([...code.matchAll(/^ {2}(schedule|push|pull_request\w*|workflow_\w+):/gm)].map((m) => m[1]), ['workflow_dispatch']);
  assert.match(code, /^permissions:\n {2}contents: read\n\n/m);
  assert.equal((code.match(/permissions:/g) || []).length, 1);
  assert.equal((code.match(/\$\{\{ secrets\.EDINET_KEY \}\}/g) || []).length, 1);
  assert.equal((code.match(/secrets\./g) || []).length, 2); // the second one only asks whether it exists
  assert.match(code, /HAS_KEY: \$\{\{ secrets\.EDINET_KEY != '' \}\}/);
  assert.match(code, /EDINET_KEY is missing[^\n]*exit 1/);
  assert.match(code, /ON_MAIN: \$\{\{ github\.ref == 'refs\/heads\/main' \}\}/);
  assert.match(code, /if \[ "\$ON_MAIN" != "true" \]; then [^\n]*exit 1; fi/);
  assert.ok(code.indexOf('$ON_MAIN') < code.indexOf('secrets.EDINET_KEY }}'), 'the guard stands before the key');
  assert.deepEqual([...code.matchAll(/^ +path: (.+)$/gm)].map((m) => m[1]), ['${{ runner.temp }}/jp-edinet-state', '${{ runner.temp }}/jp-edinet-state', '${{ runner.temp }}/jp-edinet/']);
  assert.doesNotMatch(code, /git (add|commit|push)|contents: write/);
  for (const block of code.split(/run: /).slice(1)) assert.doesNotMatch(block.split(/\n {6}- /)[0], /\$\{\{/, 'no expression inside a script');
  for (const u of code.matchAll(/uses: (\S+)/g)) assert.match(u[1], /@[0-9a-f]{40}$/);
});

test('shadow: no other file of the repository reads the new modules', () => {
  const own = new Set(['lib/jp-edinet-client.js', 'lib/jp-edinet-index.js', 'lib/jp-official-reader.js', 'scripts/fetch-jp-official.js']), hits = [];
  for (const dir of ['.', 'lib', 'scripts', 'src/scoring', 'src/scoring/formulas']) for (const f of fs.readdirSync(path.join(ROOT, dir)).filter((n) => n.endsWith('.js'))) {
    const p = path.posix.join(dir, f);
    if (!own.has(p) && /jp-edinet-client|jp-edinet-index\.js(?!on)|jp-official-reader|fetch-jp-official/.test(fs.readFileSync(path.join(ROOT, p), 'utf8'))) hits.push(p);
  }
  assert.deepEqual(hits, []);
});
