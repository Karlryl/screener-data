'use strict';
// tests/sec-profit-rows.test.js: the first gate before a net income, the closed list of rows between the profit of all and earnings per share (lib/sec-profit-rows.js, W17 step 2l). What is on no list empties the field.
const test = require('node:test'), assert = require('node:assert/strict');
const { namesOf, rowReader, NOT_KNOWN, NO_SUM } = require('../lib/sec-profit-rows.js'), { printedLines } = require('../lib/sec-printed-lines.js');
const { latestReport } = require('../lib/sec-latest-report.js'), { readSeries } = require('../lib/sec-quarter-series.js');

const KEY = '202609|3', M = 1e6, ALL = 'us-gaap:ProfitLoss', NI = 'us-gaap:NetIncomeLoss', COMMON = 'us-gaap:NetIncomeLossAvailableToCommonStockholdersBasic', DILUTED = 'us-gaap:NetIncomeLossAvailableToCommonStockholdersDiluted', MIN = 'us-gaap:NetIncomeLossAttributableToNoncontrollingInterest', PREF = 'us-gaap:PreferredStockDividendsIncomeStatementImpact', TAX = 'us-gaap:IncomeTaxExpenseBenefit', PRETAX = 'us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest';
const table = (rows) => [['us-gaap:Revenues', 'Revenues', 9000], ...(rows.some(([c]) => c === TAX) ? [] : [[TAX, 'Income tax expense', 7]]), ...rows].map(([concept, label, v]) => ({ concept, label, values: v === null ? {} : { [KEY]: v * M } }));
/** The amount shown for such a page, or the reason of the empty field. */
const net = (rows, names = ['X Inc.']) => { const a = printedLines([{ kind: 'income', tol: 0.5 * M, rows: table(rows) }], [], undefined, names)('netIncome', KEY); return a.rows ? a.rows[0].values[KEY] / M : a.reason; };
const kinds = (names, rows) => rows.map(([concept, label]) => rowReader(names).kind({ concept: concept.includes(':') ? concept : 'us-gaap:' + concept, label }));

test('each kind of row, by names firms really print', () => {
  const X = ['X Inc.'], of = (kind, rows) => assert.deepEqual(kinds(X, rows), rows.map(() => kind), kind);
  of('all', [[ALL, 'Net income'], [NI, 'NET (LOSS) EARNINGS'], [ALL, 'Net income including noncontrolling interests'], [ALL, 'Consolidated net income (Note 4)'], [ALL, 'Profit of consolidated and affiliated companies'], ['own:All', 'Net earnings before allocation to noncontrolling interests'], [NI, 'Net increase in net assets resulting from operations']]);
  of('parent', [[NI, 'Net income attributable to the Company'], [NI, 'Net loss attributable to controlling interests'], [NI, 'Net income / (loss) attributable to shareholders'], [ALL, 'Net income attributable to X Inc., net of tax'], ['us-gaap:IncomeLossAttributableToParent', 'Owners of the Company']]);
  of('common', [[COMMON, 'Net income available to common stockholders'], [NI, 'NET INCOME ATTRIBUTABLE TO COMMON UNITS AND IDRs'], [COMMON, 'Net earnings applicable to Class A common stock'], ['us-gaap:NetIncomeLossAllocatedToLimitedPartners', 'Limited Partner'], [COMMON, 'Basic']]);
  of('others', [[MIN, 'Less: Net (income) loss attributable to non-controlling interests'], ['own:Units', 'Noncontrolling interests in the Operating Partnership'], [NI, 'Net income / loss attributable to predecessor prior to IPO'], ['own:Before', 'Net income (loss) - pre-IPO'], [MIN, 'Minority interest in consolidated joint ventures']]);
  of('claim', [[PREF, 'Preferred stock dividends'], ['own:Partner', "General partner's interest"], ['own:D', 'Deemed dividend on induced conversion of Series A convertible preferred stock'], ['own:C', 'Deemed contribution related to preferred stock repurchases'], ['own:I', 'Impacts from preferred stock redemptions'], ['own:P', "Less: Preferred unitholder's interest in net income"], ['own:U', 'Earnings allocated to participating securities'], ['us-gaap:TemporaryEquityAccretionToRedemptionValue', 'Accretion of redeemable noncontrolling interests to redemption value']]);
  of('part', [['us-gaap:IncomeLossFromContinuingOperations', 'Net income from continuing operations attributable to the Company'], ['us-gaap:IncomeLossFromDiscontinuedOperationsNetOfTax', 'Loss from discontinued operations, net of income taxes']]);
  of('beside', [['us-gaap:ComprehensiveIncomeNetOfTax', 'Comprehensive income'], ['own:Cta', 'Change in cumulative translation adjustment'], ['own:Fx', 'Intra-entity foreign currency transactions gain (loss)'], ['us-gaap:OtherComprehensiveIncomeLossAvailableForSaleSecuritiesAdjustmentNetOfTax', 'Unrealized (loss) gain on restricted investments, net'], ['us-gaap:DerivativeGainLossOnDerivativeNet', 'Unrealized gain (loss) on interest rate swaps, net of taxes $(4) and $47 for the three months ended September 30, 2026 and 2025, respectively'], ['us-gaap:OtherComprehensiveIncomeLossCashFlowHedgeGainLossAfterReclassificationAndTax', 'Net (loss) gain on derivatives, net of tax'], ['us-gaap:RetainedEarningsAccumulatedDeficit', 'Balance at Beginning of Year']]);
  of('share', [['us-gaap:EarningsPerShareBasic', 'Basic (in dollars per share)'], ['us-gaap:WeightedAverageNumberOfSharesOutstandingBasic', 'Basic'], ['own:Eps', 'Net income per common share']]);
});

test('a word nobody has listed, words of two kinds, or a filed concept that says another thing: on no list', () => {
  const X = ['X Inc.'], strange = [
    ['own:Spin', 'Adjustment for expenses from pre-spin periods'], ['own:S', 'Distributions to Series A holders'], ['own:H', 'Amounts due to certain holders'], ['own:T', 'Net income attributable to tracking stock'], ['own:O', 'Net income attributable to Other Holdings LLC'],
    ['own:M', 'Noncontrolling interests and preferred unit distributions'], ['own:M', 'Dividends on preferred stock and redeemable noncontrolling interests'], ['own:M', 'Distributions to common and preferred stockholders'], ['own:M', 'Predecessor / noncontrolling interests'], ['own:Sub', 'Less: preferred dividends of subsidiaries'], ['own:Op', 'Preferred OP units'],
    ['own:P', 'Distributions to Series A holders ($0.50 per share)'], ['own:P', 'Dividends on outstanding shares of Series A'], ['own:N', 'Noncontrolling interests (note: including preferred dividends)'], ['own:C', 'Noncontrolling interests and common stockholders'], ['own:R', 'Net income attributable to other shareholders'],
    ['own:A', 'Adjustment attributable to redeemable noncontrolling interest'], ['own:A', 'Adjustments to net loss attributable to common stockholders'], [NI, 'Net income attributable to the Company / Partnership'],
    [PREF, 'Net income attributable to common stockholders'], [MIN, 'Net income'], [MIN, 'Net income attributable to common unit limited partners'], [MIN, 'Preferred units distributions'], ['own:B', 'Net income before transactions'], ['own:T', 'Pre-tax earnings'], [MIN, 'Less: earnings on preferred stock, after tax'],
  ];
  assert.deepEqual(kinds(X, strange), strange.map(() => null));
});

test("the firm's own name, as its rows shorten it; another name is somebody else", () => {
  const to = (name) => [[NI, 'Net income attributable to ' + name]], is = (name, ...names) => kinds(names, to(name))[0];
  assert.deepEqual([is('OpenText', 'OPEN TEXT CORP'), is('JCI', 'Johnson Controls International plc'), is('VirBio shareholders', 'Vir Biotechnology, Inc.'), is('H.B. Fuller', 'FULLER H B CO'), is('Holdings', 'Solaris Holdings Inc.'), is('Alphabet Inc.', 'Google Inc.', 'Alphabet Inc.')], Array(6).fill('parent'));
  assert.deepEqual([is('LP', 'LOUISIANA-PACIFIC CORP'), is('Hess Midstream LP', 'Hess Midstream LP'), is('X, L.P.', 'X Inc.'), is('X LLC', 'X Inc.')], ['parent', 'parent', null, null], 'the partnership of the same name below a corporation is somebody else');
  assert.deepEqual([is('OpenText', 'X Inc.'), is('Opco LLC', 'X Inc.'), is('X Inc. and Y Corp.', 'X Inc.')], [null, null, null]);
  assert.deepEqual(namesOf({ name: 'Alphabet Inc.', formerNames: [{ name: 'Google Inc.' }], tickers: ['GOOGL', 'GOOG'] }), ['Alphabet Inc.', 'Google Inc.', 'GOOGL', 'GOOG']);
  assert.deepEqual(namesOf(null), []);
});

test('a row on no list empties the field, wherever it stands between the last cost and earnings per share', () => {
  const page = (row, at) => { const rows = [[ALL, 'Net income', 100], [MIN, 'Less: net income attributable to noncontrolling interests', 10], [NI, 'Net income attributable to the Company', 90], [COMMON, 'Net income available to common stockholders', 90], ['us-gaap:EarningsPerShareBasic', 'Basic', 0.5]]; rows.splice(at, 0, row); return rows; }, strange = ['own:H', 'Amounts due to certain holders', 3];
  assert.equal(net(page([MIN, 'Noncontrolling interests', 0], 1)), 90, 'the page itself is right');
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((at) => net(page(strange, at))), [...Array(5).fill(NOT_KNOWN), 90], 'below the earnings per share stands another table');
  assert.equal(net(page([...strange.slice(0, 2), 0], 2)), 90, 'a row of nothing takes nothing');
  assert.equal(net(page([...strange.slice(0, 2), null], 2)), 90, 'nor does a heading');
  // Without a profit of all, whatever stands between the last cost and the figure has to be a known cost.
  const after = (label, name) => net([[PRETAX, 'Income before income taxes', 92], [TAX, 'Income tax expense', 7], ['own:G', label, 5], [NI, name, 90]]);
  for (const name of ['Net income', 'Net income attributable to the Company']) assert.deepEqual(['Gain on sale of business', 'Release of the reserve', 'Reserve for members'].map((l) => after(l, name)), [90, NOT_KNOWN, NOT_KNOWN], name);
  // Millrose, first quarter of 2025, and Codex's third reading: units of its own together with the minorities, a slash that is no second owner.
  assert.equal(net([[NI, 'Net income (loss)', 39.806], ['own:AdjustmentForExpensesFromPreSpinPeriods', 'Adjustment for expenses from pre-spin periods', 24.96], [COMMON, 'Net income attributable to Millrose Properties, Inc. common shareholders', 64.766]], ['Millrose Properties, Inc.']), NOT_KNOWN);
  assert.deepEqual([net([[ALL, 'Net income', 137], ['own:Both', 'Noncontrolling interests and preferred unit distributions', 30], [NI, 'Net income attributable to the Company', 107]]), typeof net([[ALL, 'Net income', 150], [NI, 'Net income / loss attributable to predecessor prior to IPO', 110]])], [NOT_KNOWN, 'string']);
});

test('the known rows have to add up', () => {
  const min = (v) => [MIN, 'Less: net income attributable to noncontrolling interests', v], pref = (v) => [PREF, 'Preferred stock dividends', v], co = (v, c = NI) => [c, 'Net income attributable to the Company', v], common = (v, c = COMMON) => [c, 'Net income available to common stockholders', v], all = (v, c = ALL) => [c, 'Net income', v];
  assert.deepEqual([net([all(100), min(10), co(90)]), net([all(100), min(-10), co(90)]), net([all(100), min(10), co(80)])], [90, 90, NO_SUM], 'a share is printed with either sign, but it closes or not');
  // Several shares and their sum; the sum of one is no sum.
  assert.deepEqual([net([all(100), min(4), ['own:B', 'Net income attributable to redeemable noncontrolling interests', 6], [MIN, 'Total net income attributable to noncontrolling interests', 10], co(90)]), net([all(100), min(10), ['own:B', 'Net income attributable to redeemable noncontrolling interests', 30], co(90)])], [90, NO_SUM]);
  // AECOM: the share of others by business and as a whole.
  assert.equal(net([all(100), ['us-gaap:IncomeLossFromContinuingOperationsAttributableToNoncontrollingEntity', 'Net income attributable to noncontrolling interests from continuing operations', 10], [MIN, 'Net income attributable to noncontrolling interests', 10], co(90)]), 90);
  // What the common holders get is less, and no row says why (State Street, Synchrony): it could be the share of others. Nor does the name of the parent say it, as long as no row prints what all holders earned.
  assert.deepEqual([net([all(1090, NI), common(1030)]), net([all(1090, NI), pref(60), common(1030)]), net([co(1090), common(1030)])], [NO_SUM, 1090, NO_SUM]);
  // Nucor, some quarters: the parent's profit below that of all, and no row for the difference.
  assert.deepEqual([net([all(100), co(90)]), net([all(100), co(90), pref(5), common(85)])], [NO_SUM, NO_SUM]);
  // Business given up is nobody's share, but the total of both parts is only proven from the profit before tax (CRH and RTX print none of all holders).
  const parts = [['us-gaap:IncomeLossFromContinuingOperations', 'Net income from continuing operations', 100], ['us-gaap:IncomeLossFromDiscontinuedOperationsNetOfTax', 'Loss from discontinued operations, net of tax', -5], common(95, NI)];
  assert.deepEqual([net([[PRETAX, 'Income before income taxes', 107], [TAX, 'Income tax expense', 7], ...parts]), net(parts)], [95, NO_SUM]);
  // A claim above the figure that leads to it as well as the minorities do.
  assert.equal(net([all(100), min(10), ['own:R', 'Earnings allocated to restricted stock', 10], co(90)]), NO_SUM);
  // Minorities whose interest is raised to its redemption value, and no row for what they earn.
  assert.deepEqual(['Net income', 'Net income attributable to the Company'].map((l) => net([[PRETAX, 'Income before income taxes', 107], [TAX, 'Income tax expense', 7], [NI, l, 100], ['own:R', 'Accretion of redeemable noncontrolling interests', 10], common(90)])), ['profit-before-minorities', 100]);
  // Two claims, and a rest one of them does not explain.
  assert.deepEqual([net([all(100, NI), pref(5), common(95)]), net([all(100, NI), pref(5), common(80)])], [100, NO_SUM]);
  // A higher profit beside a claim: then the figure is the rest after it, whatever its name.
  assert.equal(net([all(35), min(2), co(32), co(37, COMMON), pref(5), co(32)]), NO_SUM);
  assert.equal(net([all(100), min(20), common(80, NI), co(100, 'own:P'), pref(20)]), NO_SUM, 'as large as the profit of all, and named after the parent');
  // The same figure above and below a claim.
  assert.equal(net([all(65), min(5), co(60), pref(10), co(60)]), NO_SUM);
  assert.equal(net([all(65), min(5), co(60), pref(10), common(50), co(60)]), 60, 'the way from it to the rest, and the figure once more');
  // A profit of all of nothing is one too.
  assert.equal(typeof net([[ALL, 'Net income', 0], ['own:Pre', 'Net income (loss) - pre-IPO', -6], min(3), ['own:O', 'Owners of the Company', -9], co(-12)]), 'string');
  // Coinbase: the diluted amount adds back what a conversion saves; without a basic one beside it, it is a profit like the others.
  assert.deepEqual([net([all(718.697, NI), [COMMON, 'Basic', 718.697], [DILUTED, 'Diluted', 721.534]]), net([all(718.697, NI), [DILUTED, 'Diluted', 721.534]])], [718.697, NO_SUM]);
});

test('a refused figure still takes part in every comparison of filings, and no other version gets into its place', () => {
  const day = ['2026-08-03', '2026-11-02'], accn = ['0000000009-26-000002', '0000000009-26-000003'], span = [['2026-04-01', '2026-06-30'], ['2026-07-01', '2026-09-30']];
  const subs = { cik: 9, name: 'X Inc.', sic: '3571', formerNames: [], filings: { files: [], recent: { form: ['10-Q', '10-Q'], filingDate: [...day].reverse(), reportDate: ['2026-09-30', '2026-06-30'], accessionNumber: [...accn].reverse(), items: ['', ''], primaryDocument: ['b.htm', 'a.htm'] } } };
  // The newer report prints the quarter before once more, under the same concept and beside a row nobody knows; the older one prints it alone.
  const fact = (i, p, val) => ({ start: span[p][0], end: span[p][1], accn: accn[i], filed: day[i], form: '10-Q', fy: 2026, fp: 'Q' + (i + 2), val: val * M }), key = ['202606|3', '202609|3'];
  const given = (strange) => ({ subs, asOf: '2026-11-03', instances: [], facts: { cik: 9, entityName: 'X Inc.', facts: { 'us-gaap': { Revenues: { units: { USD: [fact(0, 0, 900), fact(1, 0, 900), fact(1, 1, 950)] } }, NetIncomeLoss: { units: { USD: [fact(0, 0, 80), fact(1, 0, 90), fact(1, 1, 100)] } } } } },
    prints: Object.fromEntries([[80], [90, 100]].map((v, i) => [accn[i], [{ kind: 'income', tol: 0.5 * M, rows: [['us-gaap:Revenues', 'Revenues', [900, 950]], [TAX, 'Income tax expense', [7, 8]], [NI, 'Net income', v], ...(strange && i ? [['own:H', 'Amounts due to certain holders', [3, 3]]] : [])].map(([concept, label, l]) => ({ concept, label, values: Object.fromEntries(l.slice(0, i + 1).map((x, k) => [key[k], x * M])) })) }]])) });
  const cells = (strange) => { const s = readSeries(given(strange)); return s.firm.quarters.slice(0, 2).map((q) => q.netIncome.value ?? q.netIncome.reason); };
  const two = 'restatement-conflict:two-versions-of-one-period';
  assert.deepEqual(cells(false), [100 * M, two]);
  assert.deepEqual(cells(true), [NOT_KNOWN, two], 'the 80 of the older report must not answer for the newer one');
  assert.deepEqual(latestReport(given(true)), { row: null, reason: 'net-income-not-clean' });
  // The names of the firm reach the reader on both ways.
  const named = (name) => { const g = given(false); g.subs = { ...subs, name }; for (const [{ rows }] of Object.values(g.prints)) { rows.at(-1).label = 'Net income attributable to OpenText'; rows.splice(-1, 0, { concept: ALL, label: 'Net income', values: { [KEY]: 101 * M } }, { concept: MIN, label: 'Noncontrolling interests', values: { [KEY]: M } }); } return g; }, both = (g) => [readSeries(g).firm?.quarters[0].netIncome.value ?? null, latestReport(g).row?.netIncome.value ?? null];
  assert.deepEqual([both(named('OPEN TEXT CORP')), both(named('X Inc.'))], [[100 * M, 100 * M], [null, null]]);
});
