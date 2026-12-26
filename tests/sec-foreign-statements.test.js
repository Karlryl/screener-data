'use strict';
// tests/sec-foreign-statements.test.js: what a printed income statement of a foreign filer proves (W17, shadow). The fixtures are cut from real filings
// (accession number in tests/fixtures/sec-foreign/statements.json); where a test changes a figure or a name it says "altered".
const test = require('node:test'), assert = require('node:assert/strict');
const { readForeignFiling, comparisonOf, monthOf } = require('../lib/sec-foreign-statements.js');
const REAL = require('./fixtures/sec-foreign/statements.json');

const copy = (t) => structuredClone(REAL[t]), read = (x) => readForeignFiling(x.filing, x.accn), pair = (t) => comparisonOf(read(REAL[t]));
const rows = (x) => x.filing.statements[0].rows, row = (x, concept) => rows(x).find((r) => r.concept === concept);
const values = (p) => ['revenue', 'netIncome', 'operatingIncome', 'grossProfit'].map((k) => p[k].value ?? p[k].reason);
const blocked = (detail) => ({ reason: 'no-revenue-in-the-newest-period', detail });

test('Atour 0001104659-26-044551: the column in US dollars for convenience is not the currency of the report', () => {
  const r = read(REAL.ATAT), { now, before } = comparisonOf(r);
  assert.equal(r.currency, 'CNY'); assert.deepEqual(r.convenience, ['USD']);
  assert.deepEqual([now.end, now.months, before.end, before.months], ['2025-12-31', 12, '2024-12-31', 12]);
  assert.deepEqual(values(now), [9790159000, 1620992000, 2306677000, 'not-on-statement'], 'the owners\' share, not the profit of all'); assert.equal(before.revenue.value, 7247932000);
});
test('altered: a second currency that stands only in one row, in as many columns as the first, is no second currency', () => {
  const x = copy('ATAT');
  for (const r of rows(x)) r.cells = r.cells.filter((c) => c[2] === 'CNY');
  rows(x)[0].cells.push(['2025-12-31', 12, 'USD', 1], ['2024-12-31', 12, 'USD', 1]);
  assert.equal(read(x).currency, 'CNY'); assert.equal(comparisonOf(read(x)).now.revenue.value, 9790159000);
});
test('altered: two currencies that fill the same columns prove neither', () => {
  const x = copy('ATAT');
  for (const r of rows(x)) r.cells = r.cells.flatMap((c) => (c[2] === 'CNY' ? [c, [c[0], c[1], 'USD', Math.round(c[3] / 7)]] : []));
  assert.equal(read(x).reason, 'several-currencies');
});
test('Diageo 0001628280-26-057529: sales after excise duties; altered: without the duty row nothing proves the lower figure', () => {
  const { now, before } = pair('DEO');
  assert.deepEqual([now.revenue.label, now.revenue.value, before.revenue.value], ['Net sales', 19643000000, 20245000000]);
  assert.deepEqual(values(now).slice(1), [1737000000, 3156000000, 11681000000]);
  const x = copy('DEO'); x.filing.statements[0].rows = rows(x).filter((r) => r.concept !== 'own:ExciseDuties');
  assert.notEqual(comparisonOf(read(x)).now?.revenue.value, 19643000000);
});
test('Suncor 0001104659-26-020411: gross revenue before royalties is no revenue', () => assert.deepEqual(pair('SU'), blocked('gross-before-deductions')));
test('BP 0000313807-26-000016 and Kaspi 0001985487-26-000008: a total that holds other income or gains is no revenue', () => {
  assert.deepEqual(pair('BP'), blocked('total-includes-other-income')); assert.deepEqual(pair('KSPI'), blocked('total-includes-other-income'));
});
test('Volaris 0001292814-26-002559: other income below the total does not touch it', () => {
  assert.equal(pair('VLRS').now.revenue.value, 3037516000);
});
test('Buenaventura 0001104659-26-053101: a total with another name counts when the rows of sales above it add up to it', () => {
  const { now } = pair('BVN');
  assert.deepEqual([now.revenue.label, now.revenue.value, now.netIncome.value], ['Total operating income', 1731639000, 782145000]);
  const x = copy('BVN'); row(x, 'ifrs:RevenueFromSaleOfGoods').cells.forEach((c) => { c[3] += 1e6; }); // altered: they no longer add up
  assert.notEqual(comparisonOf(read(x)).now?.revenue.value, 1731639000);
});
test('Novartis 0001114448-26-000012: two rows of sales are the revenue only when the gross profit proves it; the quarter comes before the half-year', () => {
  const { now } = pair('NVS');
  assert.deepEqual([now.months, now.revenue.value, now.revenue.derivation, now.netIncome.value], [3, 14951000000, 'sum-of-the-rows-proven-by-the-gross-profit', 3264000000]);
  const x = copy('NVS'); row(x, 'ifrs:GrossProfit').cells.forEach((c) => { c[3] += 5e8; }); // altered
  assert.deepEqual(comparisonOf(read(x)), blocked('further-revenue-beside-the-total'));
});
test('ATRenew 0001193125-26-146260: a revenue row that is filled only for parts of the firm', () => assert.deepEqual(pair('RERE'), blocked('revenue-printed-only-for-parts-of-the-firm')));
test('profit of the owners: under another tag when it and the minorities add up, else empty', () => {
  assert.deepEqual([pair('IAG').now.netIncome.value, pair('IAG').now.netIncome.label], [664400000, 'Equity holders'], 'IAMGOLD 0001628280-26-008683');
  const x = copy('IAG'); rows(x).find((r) => /AttributableToOrdinary/.test(r.concept)).cells.forEach((c) => { c[3] += 1e6; }); // altered
  assert.equal(comparisonOf(read(x)).now.netIncome.reason, 'profit-before-minorities');
  assert.equal(pair('BBUC').now.netIncome.reason, 'profit-before-minorities', 'Brookfield Business 0001628280-26-053467, read from an unclassified statement');
  assert.equal(pair('FTS').now.netIncome.reason, 'profit-before-minorities', 'Fortis 0001666175-26-000031');
  assert.equal(pair('BEP').now.netIncome.reason, 'profit-of-one-class-of-owners', 'Brookfield Renewable 0001533232-26-000026');
});
test('Descartes 0001104659-26-106807: quarter and half-year in one 6-K stay apart', () => {
  const r = read(REAL.DSGX), { now, before } = comparisonOf(r);
  assert.deepEqual([now.months, before.months, now.revenue.value, before.revenue.value], [3, 3, 201108000, 179815000]);
  assert.equal(r.periods.find((p) => p.months === 6 && p.end === '2026-07-31').revenue.value, 394729000);
  const x = copy('DSGX'); for (const y of rows(x)) y.cells = y.cells.filter((c) => !(c[1] === 3 && c[0] === '2025-07-31')); // altered: the quarter lost its year before
  assert.deepEqual([comparisonOf(read(x)).now.months, comparisonOf(read(x)).before.months], [6, 6], 'never a quarter against a half-year');
});
test('Maase 0001213900-26-070850: no revenue a year before, no comparison', () => {
  assert.deepEqual(pair('MAAS'), { reason: 'no-revenue-a-year-before', detail: 'no-revenue-row' });
  const x = copy('ATAT'); for (const r of rows(x)) r.cells = r.cells.filter((c) => c[0] === '2025-12-31' && c[2] === 'CNY'); // altered
  assert.deepEqual(comparisonOf(read(x)), { reason: 'no-revenue-a-year-before', detail: 'not-in-this-filing' });
});
test('altered: the period two years before is not the year before', () => {
  const x = copy('ATAT'); for (const r of rows(x)) for (const c of r.cells) if (c[0] === '2024-12-31') c[0] = '2023-12-31';
  assert.deepEqual(comparisonOf(read(x)), { reason: 'no-revenue-a-year-before', detail: 'not-in-this-filing' });
});
test('altered: the row of the revenue changes its name between the two years', () => {
  const x = copy('ATAT'), r = rows(x)[0], old = { ...r, label: 'Total revenues', cells: r.cells.filter((c) => c[0] === '2024-12-31') };
  r.cells = r.cells.filter((c) => c[0] !== '2024-12-31'); rows(x).splice(1, 0, old);
  assert.equal(comparisonOf(read(x)).reason, 'revenue-row-changed-within-the-filing');
});
test('altered: two figures for one row and period are no figure', () => {
  const x = copy('ATAT'); rows(x)[0].cells.push(['2025-12-31', 12, 'CNY', 1]);
  row(x, 'us-gaap:OperatingIncomeLoss').cells.push(['2025-12-31', 12, 'CNY', 1]);
  assert.deepEqual(comparisonOf(read(x)), blocked('two-figures-for-one-row'));
  assert.equal(read(x).periods[0].operatingIncome.reason, 'two-figures-for-one-row');
});
test('altered: a name that says only loss, or turns the sign, proves no positive figure', () => {
  const named = (label) => { const x = copy('ATAT'); row(x, 'us-gaap:NetIncomeLoss').label = label; return comparisonOf(read(x)).now.netIncome; };
  assert.equal(named('Net loss attributable to the Company').reason, 'sign-not-proven');
  assert.equal(named('Net (income) loss attributable to the Company').reason, 'sign-not-proven');
  assert.equal(named('Net income (loss) attributable to the Company').value, 1620992000);
});
test('altered: two income statements that give one period two revenues', () => {
  const x = copy('ATAT'), other = structuredClone(x.filing.statements[0]); other.report++; other.rows[0].cells.forEach((c) => { c[3] *= 2; });
  assert.equal(readForeignFiling({ ...x.filing, statements: [...x.filing.statements, other] }, x.accn).reason, 'two-income-statements-with-different-revenue');
});
test('a filing without a statement gives its reason, not a figure', () => {
  assert.equal(readForeignFiling({ form: '6-K', filed: '2026-10-01', statements: [] }, 'x').reason, 'no-income-statement-in-the-structured-data');
  assert.equal(readForeignFiling({ form: '6-K', filed: '2026-10-01', reason: 'only-the-cover-is-structured', statements: [] }, 'x').reason, 'only-the-cover-is-structured');
});
test('the month of an exact day: up to the 15th it is the month before, across the turn of the year too', () => {
  assert.deepEqual(['2026-06-30', '2026-07-04', '2026-01-03', '2026-08-31'].map(monthOf), ['2026-06', '2026-06', '2025-12', '2026-08']);
});
