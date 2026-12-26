'use strict';
// tests/sec-foreign-statements.test.js: what a printed income statement of a foreign filer proves (W17, shadow). The fixtures are cut from real filings
// (accession number in tests/fixtures/sec-foreign/statements.json); where a test changes a figure or a name it says "altered".
const test = require('node:test'), assert = require('node:assert/strict');
const { readForeignFiling, comparisonOf, revenueOf, monthOf } = require('../lib/sec-foreign-statements.js');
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
test('Yalla 0001193125-26-168267: the profit of all under the tag of the owners is not the owners\' profit', () => {
  assert.deepEqual([pair('YALA').now.netIncome.value, pair('YALA').before.netIncome.value], [149834991, 135684241]);
  const x = copy('YALA'); x.filing.statements[0].rows = rows(x).filter((r) => !/AvailableToCommon/.test(r.concept)); // altered: the owners' row is missing
  assert.equal(comparisonOf(read(x)).now.netIncome.reason, 'profit-before-minorities');
  const y = copy('YALA'); y.filing.statements[0].rows = rows(y).filter((r) => !/oncontrolling/.test(r.concept)); // altered: no minorities at all
  assert.equal(comparisonOf(read(y)).now.netIncome.value, 148139844);
});
test('minorities that stand only on another statement of the filing: the profit of all is not the owners\' (Cameco 0001193125-26-116229, Frontline 0001628280-26-021774)', () => {
  for (const [t, kind] of [['CCJ', 'unclassified'], ['FRO', 'balance']]) {
    assert.equal(pair(t).now.netIncome.reason, 'profit-before-minorities', t); assert.ok(REAL[t].filing.statements.some((s) => s.kind === kind));
    const x = copy(t); x.filing.statements.slice(1).forEach((s) => { s.kind = 'cash'; }); // altered: only payments to minorities are left
    assert.ok(comparisonOf(read(x)).now.netIncome.value > 0, t);
  }
});
test('Copel 0002070979-26-000155: the sum of the items below the gross profit is no operating income; Silvercorp 0001104659-26-079021 has a real one', () => {
  assert.equal(pair('ELPC').now.operatingIncome.reason, 'subtotal-below-the-gross-profit');
  const { now } = pair('SVM'); assert.equal(now.operatingIncome.value, 82071000);
  const at = (c) => row(REAL.SVM, c).cells.find((x) => x[0] === '2026-03-31')[3], own = (c) => at('own:' + c), ifrs = (c) => at('ifrs:' + c);
  assert.equal(ifrs('GrossProfit') - own('CorporateGeneralAndAdministrativeExpense') - own('PropertyEvaluationAndBusinessDevelopment') + rows(REAL.SVM).find((r) => /^Foreign exchange/.test(r.label)).cells.find((x) => x[0] === '2026-03-31')[3]
    + ifrs('GainsLossesOnDisposalsOfInvestments') - ifrs('LossesOnChangeInFairValueOfDerivatives') + rows(REAL.SVM).find((r) => /^Share of loss/.test(r.label)).cells.find((x) => x[0] === '2026-03-31')[3]
    + rows(REAL.SVM).find((r) => /^Dilution/.test(r.label)).cells.find((x) => x[0] === '2026-03-31')[3] - rows(REAL.SVM).find((r) => /^Loss on disposal/.test(r.label)).cells.find((x) => x[0] === '2026-03-31')[3] + ifrs('OtherOperatingIncomeExpense'), 82071000, 'the rows above add up to it');
  assert.equal(now.grossProfit.reason, 'label-names-another-line', '"Income from mine operations"');
});
test('a net row below: after commissions it is the revenue, after costs it is not, otherwise nothing is known', () => {
  assert.deepEqual([pair('SB').now.revenue.value, pair('SB').before.revenue.value, pair('SB').now.revenue.label], [252887000, 203169000, 'Net revenues'], 'Safe Bulkers 0001628280-26-075734');
  assert.deepEqual([pair('STN').now.revenue.value, pair('STN').now.revenue.label], [8144200000, 'Gross revenue'], 'Stantec 0001131383-26-000007: work passed on to subconsultants is a cost');
  const x = copy('SB'); row(x, 'own:Commissions').label = 'Adjustments'; // altered
  assert.deepEqual(comparisonOf(read(x)), blocked('net-revenue-below-for-an-unknown-reason'));
  assert.equal(pair('RLX').now.revenue.note, 'excise-printed-below-not-deducted', 'RLX 0001104659-26-047278'); assert.equal(pair('DEO').now.revenue.note, undefined);
});
test('Bullish 0001437749-26-007417, XP 0002070979-26-000182, eToro 0001213900-26-022034: more revenue beside the total, or income inside it', () => {
  assert.deepEqual(pair('BLSH'), blocked('further-revenue-beside-the-total')); assert.deepEqual(pair('XP'), blocked('further-revenue-beside-the-total')); assert.deepEqual(pair('ETOR'), blocked('total-includes-other-income'));
});
test('Embraer 0001628280-26-021824: "operating income before financial income" is another line', () => assert.equal(pair('EMBJ').now.operatingIncome.reason, 'label-names-another-line'));
test('altered: names, lengths and amounts that prove nothing', () => {
  const change = (f) => { const x = copy('ATAT'); f(x); return x; }, now = (f) => comparisonOf(read(change(f))).now;
  assert.equal(now((x) => { row(x, 'us-gaap:NetIncomeLoss').label = 'Net income from continuing operations'; }).netIncome.reason, 'label-names-another-line');
  assert.deepEqual(comparisonOf(read(change((x) => { rows(x)[0].cells.forEach((c) => { c[3] = 0; }); }))), blocked('revenue-zero-or-negative'));
  assert.equal(read(change((x) => { for (const r of rows(x)) for (const c of r.cells) c[1] = 15; })).reason, 'no-figures-of-a-whole-period', 'fifteen months');
  assert.deepEqual(comparisonOf(read(change((x) => { rows(x).splice(3, 0, { ...structuredClone(rows(x)[0]), concept: 'own:SalesOfTheGroup', label: 'Sales of the group' }); rows(x)[3].cells.forEach((c) => { c[3] *= 2; }); }))), blocked('larger-revenue-row-on-the-statement'));
  const heading = change((x) => { const list = rows(x); row(x, 'us-gaap:NetIncomeLoss').cells = []; list.filter((r) => /oncontrolling/i.test(r.concept + r.label)).forEach((r) => { r.cells = []; }); });
  assert.equal(comparisonOf(read(heading)).now.netIncome.reason, 'profit-before-minorities', 'minorities are named without an amount');
  const equity = copy('IAG'); rows(equity).find((r) => /AttributableToOrdinary/.test(r.concept)).concept = 'ifrs:ProfitLossAttributableToOwnersOfParent'; rows(equity).filter((r) => r.concept === 'ifrs:ProfitLoss').forEach((r) => r.cells.forEach((c) => { c[3] = -c[3]; }));
  assert.equal(comparisonOf(read(equity)).now.netIncome.reason, 'sign-not-proven', 'the owners gain what the firm loses');
});
test('altered: the first amount under an unknown name is the revenue only when no other sales stand on the statement', () => {
  const line = (concept, label, v) => ({ concept, label, cells: [['2025-12-31', 12, 'USD', v]] }), fees = line('us-gaap:Revenues', 'Fees', 100), goods = line('own:SalesOfGoods', 'Sales of goods', 60), at = { end: '2025-12-31', months: 12 };
  assert.equal(revenueOf([fees], at, 'USD').value, 100); assert.equal(revenueOf([fees, goods], at, 'USD').reason, 'no-total-of-the-revenue-rows');
});
test('altered: a gross profit whose cost row has no amount is not shown (as Hafnia 0001140361-26-034767)', () => {
  const x = copy('EMBJ'), cost = rows(x).find((r) => r.concept === 'ifrs:CostOfSales'); assert.ok(comparisonOf(read(x)).now.grossProfit.value > 0);
  cost.cells = []; assert.equal(comparisonOf(read(x)).now.grossProfit.reason, 'costs-without-an-amount');
});
test('altered: the income statement comes before the comprehensive one, whatever the order in the filing', () => {
  const x = copy('ATAT'), other = structuredClone(x.filing.statements[0]); other.kind = 'comprehensive'; other.report = 1; row({ filing: { statements: [other] } }, 'us-gaap:OperatingIncomeLoss').cells = [];
  assert.equal(readForeignFiling({ ...x.filing, statements: [other, ...x.filing.statements] }, x.accn).periods[0].operatingIncome.value, 2306677000);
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
