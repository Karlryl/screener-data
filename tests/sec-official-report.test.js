'use strict';
// tests/sec-official-report.test.js: the shadow report on two made-up listings and the counting rules (W17 step 4/4a).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { notRead, compare, compareYears, seriesDifference, vendorNewest, cutOver, summarise, drawSample, questions } = require('../scripts/sec-official-report.js');
const SCRIPT = path.join(__dirname, '..', 'scripts', 'sec-official-report.js');

test('the period is compared before the size', () => {
  const cell = { value: 100 };
  assert.equal(compare(cell, '2026-09-26', { value: 100.9, end: '2026-09-30' }).state, 'within');
  assert.equal(compare(cell, '2026-09-26', { value: 102, end: '2026-09-30' }).state, 'outside');
  assert.equal(compare(cell, '2026-09-26', { value: 100, end: '2026-06-30' }).state, 'official-newer');
  assert.equal(compare(cell, '2026-06-27', { value: 100, end: '2026-09-30' }).state, 'today-newer');
  assert.equal(compare(cell, '2026-06-27', { value: 100, end: null }).state, 'period-today-unknown');
  assert.equal(compare({ value: null, reason: 'x' }, '2026-06-27', { value: 100, end: '2026-06-30' }).state, 'official-empty');
  assert.equal(compare({ value: 0 }, '2026-06-27', { value: 5, end: '2026-06-30' }).state, 'outside', 'zero against a figure');
  assert.equal(vendorNewest({ revenueQ: [{ value: null }], revenueQEnds: ['2026-06-30'] }, 'revenueQ', 'revenueQEnds'), null);
});

test('a whole run: every board listing is counted once, linked, unlinked or empty with a reason; the store holds the firm', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-official-')), p = (...x) => path.join(dir, ...x);
  try {
    for (const d of ['sec/facts', 'sec/subs', 'sec/print', 'snaps']) fs.mkdirSync(p(d), { recursive: true });
    const aapl = fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-official-statements', 'aapl.json'));
    fs.writeFileSync(p('sec/facts/0000320193.json.gz'), zlib.gzipSync(aapl));
    const filings = { files: [], recent: { form: ['8-K'], filingDate: ['2026-06-10'], reportDate: ['2026-06-10'], items: ['2.01'], accessionNumber: ['a'] } }, subs = (cik, formerNames) => fs.writeFileSync(p('sec/subs/' + cik + '.json.gz'), zlib.gzipSync(JSON.stringify({ cik, formerNames, filings })));
    subs('0000320193', []); subs('0000000002', []);
    // Printed statements of the newest 10-Q and 10-K, as scripts/sec-statement-fetch.js stores them.
    const face = (accn, income, cash) => { const d = p('sec/face/0000320193', accn), page = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-statement-page', n + '.htm')); fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'FilingSummary.xml.gz'), zlib.gzipSync(['Statements of Operations', 'Statements of Cash Flows', 'Balance Sheets'].map((n, i) => '<Report><HtmlFileName>R' + (i + 2) + '.htm</HtmlFileName><ShortName>' + n + '</ShortName><MenuCategory>Statements</MenuCategory></Report>').join('')));
      fs.writeFileSync(path.join(d, 'R2.htm.gz'), zlib.gzipSync(page(income))); fs.writeFileSync(path.join(d, 'R3.htm.gz'), zlib.gzipSync(page(cash)));
      fs.writeFileSync(path.join(d, 'R4.htm.gz'), zlib.gzipSync('<table><tr><th class="tl">Balance Sheets - USD ($) $ in Millions</th><th class="th">Sep. 26, 2026</th></tr>' + ['AssetsCurrent', 'AssetsNoncurrent', 'Assets'].map((c, i) => '<tr><td onclick="\'defref_us-gaap_' + c + '\'">' + c + '</td><td class="nump">' + [1, 1, 2][i] + '</td></tr>').join('') + '</table>')); };
    face('0000320193-26-000020', 'aapl-10q-income', 'aapl-10q-cash'); face('0000320193-26-000026', 'aapl-10k-income', 'aapl-10k-cash');
    fs.writeFileSync(p('sec/ciks.json'), JSON.stringify({ ciks: { '0000320193': ['AAPL'], '0000000002': ['NOFACTS'] } }));
    fs.writeFileSync(p('u.json'), JSON.stringify({ rows: [{ t: 'AAPL', b: 'tech' }, { t: 'NOFACTS', b: 'tech' }, { t: 'APC.DE', b: 'tech' }, { t: 'UNKNOWN', b: 'tech' }, { t: 'OFF' }] }));
    fs.writeFileSync(p('snaps/AAPL.json'), JSON.stringify({ meta: { reportingCurrency: 'USD' }, timeseries: { revenueQ: [{ value: 114477e6 }, { value: 1e6 }, { value: 1e6 }], revenueQEnds: ['2026-09-30', '2026-06-30', '2025-09-30'], netIncomeQ: [{ value: 30e9 }] } }));
    const args = [SCRIPT, '--sec', p('sec'), '--universe', p('u.json'), '--snapshots', p('snaps'), '--as-of', '2026-12-19', '--print', p('sec/print'), '--out', p('out'), '--workers', '2'];
    const run = spawnSync(process.execPath, args, { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const r = JSON.parse(fs.readFileSync(p('out/report.json'), 'utf8'));
    assert.deepEqual([r.boardListings, r.listings, r.notLinked], [4, 2, { withSuffix: 1, withoutCik: ['UNKNOWN'] }]);
    assert.deepEqual([r.fields.revenue.official, r.fields.revenue.empty, r.fields.revenue.emptyReasons], [1, 1, { 'no-companyfacts': 1 }]);
    assert.deepEqual(r.strongDifference.strong, ['AAPL']);
    assert.deepEqual([r.fields.revenue.state.within, r.fields.netIncome.state.outside], [1, 1]);
    const store = zlib.gunzipSync(fs.readFileSync(p('out/statements.ndjson.gz'))).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(store.map((s) => [s.cik, s.status]), [['0000000002', 'no-companyfacts'], ['0000320193', 'ok']]);
    assert.deepEqual([Object.keys(r.statementCheck.changes).filter((k) => /^(quarter|year) .*(emptied|other value)/.test(k)), r.statementCheck.verdicts['year operatingIncome']], [[], { ok: 1 }], 'the two reports print every line of quarter and year');
    // A page that the filing lists and nobody fetched turns the run red; it must not look like a missing line.
    fs.renameSync(p('sec/face/0000320193/0000320193-26-000020/R3.htm.gz'), p('sec/kept'));
    const torn = spawnSync(process.execPath, args, { encoding: 'utf8' });
    assert.deepEqual([torn.status, /page missing: 0000320193-26-000020 R3\.htm/.test(JSON.stringify(JSON.parse(fs.readFileSync(p('out/report.json'), 'utf8')).errors))], [1, true]);
    fs.renameSync(p('sec/kept'), p('sec/face/0000320193/0000320193-26-000020/R3.htm.gz'));
    // Without the printed 10-K its lines and the quarter taken from it are empty, the report names the firm and the run is red.
    fs.renameSync(p('sec/face/0000320193/0000320193-26-000026'), p('sec/kept'));
    const unread = spawnSync(process.execPath, args, { encoding: 'utf8' }), u = JSON.parse(fs.readFileSync(p('out/report.json'), 'utf8'));
    assert.deepEqual([unread.status, u.newestNotRead, u.errors], [1, [{ cik: '0000320193', accn: '0000320193-26-000026', lacks: ['income', 'cash', 'balance'] }], []], 'a download that brought nothing is not a finished run');
    assert.deepEqual([u.fields.revenue.official, u.fields.netIncome.official, u.statementCheck.changes['year netIncome: emptied, statement-not-read']], [0, 0, ['AAPL']]);
    fs.renameSync(p('sec/kept'), p('sec/face/0000320193/0000320193-26-000026'));
    // Also red: a newest report of which only one statement is printed, and one that SEC lists while its figures are nowhere.
    const red = () => { const x = spawnSync(process.execPath, args, { encoding: 'utf8' }), o = JSON.parse(fs.readFileSync(p('out/report.json'), 'utf8')); return [x.status, o.newestNotRead.map((n) => [n.accn, ...n.lacks]), o.errors]; };
    const list = p('sec/face/0000320193/0000320193-26-000026/FilingSummary.xml.gz'), full = fs.readFileSync(list);
    fs.writeFileSync(list, zlib.gzipSync('<Report><HtmlFileName>R3.htm</HtmlFileName><ShortName>Statements of Cash Flows</ShortName><MenuCategory>Statements</MenuCategory></Report>'));
    assert.deepEqual(red(), [1, [['0000320193-26-000026', 'income', 'balance']], []]);
    fs.writeFileSync(list, full);
    // Third review of 2026-12-23: an income statement without its column of the report's own period, or with its tax row alone, is not read either.
    const sheet = p('sec/face/0000320193/0000320193-26-000026/R2.htm.gz'), page = fs.readFileSync(sheet), html = zlib.gunzipSync(page).toString('utf8');
    const without = (drop) => html.replace(/<tr[^>]*>(?:(?!<\/tr>)[\s\S])*?defref_([\w-]+)(?:(?!<\/tr>)[\s\S])*<\/tr>/g, (tr, concept) => (drop(concept.replace('us-gaap_', '')) ? '' : tr));
    const cuts = [html.replaceAll('Sep. 26, 2026', 'Sep. 26, 2020'), without((c) => c !== 'IncomeTaxExpenseBenefit'), without((c) => c === 'NetIncomeLoss'), without((c) => !/^(NetIncomeLoss|EarningsPerShare|WeightedAverage)/.test(c)),
      // Fourth review: tax, profit and earnings per share are no income statement, and nine months are no year.
      without((c) => !/^(IncomeTaxExpenseBenefit|NetIncomeLoss|EarningsPerShareBasic)$/.test(c)), html.replaceAll('12 Months Ended', '9 Months Ended')];
    for (const cut of cuts) {
      assert.notEqual(cut, html);
      fs.writeFileSync(sheet, zlib.gzipSync(cut));
      assert.deepEqual(red(), [1, [['0000320193-26-000026', 'income']], []]);
    }
    // Fifth review: the page of nine months is the whole year of a firm whose own figures say so; only its cash flow statement still prints twelve.
    const factsFile = p('sec/facts/0000320193.json.gz'), filed = fs.readFileSync(factsFile), short = JSON.parse(zlib.gunzipSync(filed));
    for (const x of Object.values(short.facts)) for (const node of Object.values(x)) for (const rows of Object.values(node.units)) for (const f of rows) if (f.accn === '0000320193-26-000026' && f.start && f.end === '2026-09-26') f.start = '2025-12-28';
    fs.writeFileSync(factsFile, zlib.gzipSync(JSON.stringify(short)));
    assert.deepEqual(red(), [1, [['0000320193-26-000026', 'cash']], []]);
    fs.writeFileSync(factsFile, filed);
    fs.writeFileSync(sheet, page);
    fs.writeFileSync(p('sec/subs/0000320193.json.gz'), zlib.gzipSync(JSON.stringify({ cik: '0000320193', formerNames: [], filings: { files: [], recent: { form: ['10-Q'], filingDate: ['2026-12-14'], reportDate: ['2026-12-05'], items: [''], accessionNumber: ['0000320193-26-000099'], primaryDocument: ['q1.htm'] } } })));
    assert.deepEqual(red(), [1, [['0000320193-26-000099', 'figures']], []]);
    // The same firm after a change of name next to an acquisition: every figure is out, and the report says what is lost.
    subs('0000320193', [{ name: 'Old', to: '2026-06-01T00:00:00.000Z' }]);
    assert.equal(spawnSync(process.execPath, args, { encoding: 'utf8' }).status, 0);
    const h = JSON.parse(fs.readFileSync(p('out/report.json'), 'utf8'));
    assert.deepEqual([h.fields.revenue.official, h.registrant.heldBack, h.completeSets.quarters.missesOnly['registrant-history-unclear']], [0, ['AAPL'], 1]);
    assert.deepEqual(h.strongDifference.heldBackAnyway, ['AAPL'], 'the second net looks at the figures that are held back');
    // A notice of item 4.02 that nobody has read holds the firm by itself and is counted apart from firms without reports.
    subs('0000320193', []);
    fs.writeFileSync(p('sec/subs/0000320193.json.gz'), zlib.gzipSync(JSON.stringify({ cik: '0000320193', formerNames: [], filings: { files: [], recent: { ...filings.recent, items: ['2.02,4.02'] } } })));
    assert.equal(spawnSync(process.execPath, args, { encoding: 'utf8' }).status, 0);
    const w = JSON.parse(fs.readFileSync(p('out/report.json'), 'utf8'));
    assert.deepEqual([w.status['withdrawn-by-issuer'], w.fields.revenue.official, w.withdrawn.heldBack, w.completeSets.quarters.missesOnly['withdrawn-by-issuer']], [1, 0, { 'notice-not-read': ['AAPL'] }, 1]);
    // A firm that cannot be read turns the run red and is named; it is never counted as merely empty.
    fs.writeFileSync(p('sec/facts/0000000002.json.gz'), 'broken');
    const bad = spawnSync(process.execPath, args, { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(p('out/report.json'), 'utf8')).errors.map((e) => e.cik), ['0000000002']);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--as-of', '2026-12-19']).status, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const row = (i, over = {}) => ({ ticker: 'T' + String(i).padStart(3, '0'), cik: String(i), board: ['a', 'b', 'c', 'd'][i % 4], status: 'ok', fields: { revenue: {} },
  figures: { revenue: { end: '2026-09-30', derivation: i % 10 ? 'reported-3M' : 'year-minus-9M' }, operatingCashFlow: { end: i % 7 ? '2025-12-31' : '2026-06-30', restated: i % 9 === 0 } }, ...over });
test('the sample is drawn by its seed alone: the same thirty firms in any input order, every board and every group in it', () => {
  const rows = Array.from({ length: 200 }, (_, i) => row(i)), a = drawSample(rows), b = drawSample([...rows].reverse());
  assert.deepEqual(a.map((r) => r.ticker), b.map((r) => r.ticker));
  assert.deepEqual([a.length, new Set(a.map((r) => r.cik)).size], [30, 30]);
  const groups = a.reduce((o, r) => ({ ...o, [r.group]: (o[r.group] || 0) + 1 }), {});
  assert.deepEqual(groups, { 'fiscal year not in December': 3, 'derived newest quarter': 3, 'restated or changed concept': 3, random: 21 });
  const boards = Object.values(a.reduce((o, r) => ({ ...o, [r.board]: (o[r.board] || 0) + 1 }), {}));
  assert.ok(Math.max(...boards) - Math.min(...boards) <= 1, 'spread over the boards: ' + boards);
  assert.equal(drawSample(rows.map((r) => ({ ...r, status: 'files-20-F' }))).length, 0);
});

const cell = (value) => (value === null ? { value, reason: 'not-in-filing' } : { value });
const ends = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31', '2024-12-31'];
const firm = (gap) => ({ status: 'ok', quarters: ends.map((end, i) => ({ end, revenue: cell(gap === i ? null : 100), operatingIncome: cell(10), netIncome: cell(5), grossProfit: cell(40), dilutedShares: cell(7) })),
  years: [2025, 2024, 2023, 2022, 2021].map((y) => ({ end: y + '-12-31', revenue: cell(400), operatingIncome: cell(40), netIncome: cell(20), grossProfit: cell(160), freeCashFlow: cell(30), shareBasedCompensation: cell(1), dilutedShares: cell(7) })),
  balance: [{ end: ends[0], cash: cell(1), assets: cell(9), equity: cell(4), currentAssets: cell(3), currentLiabilities: cell(2), liabilities: cell(5) }],
  derived: { ttm: { revenue: cell(400), netIncome: cell(20), freeCashFlow: cell(30) }, growthYoY: cell(3) } });
test('a complete set needs eight adjoining quarters; one gap names its place and its reason, and is counted once', () => {
  const full = cutOver(firm(null)), gap = cutOver(firm(6)), short = cutOver({ ...firm(null), quarters: firm(null).quarters.filter((_, i) => i !== 3) });
  assert.deepEqual([full.revenue8Q, full.revenue5Y, full.balance, full.dilutedSharesNewest, full.freeCashFlowYear], [null, null, null, null, null]);
  assert.deepEqual([gap.revenue8Q, gap.operatingIncome8Q], ['other-quarter:not-in-filing', null]);
  assert.equal(short.revenue8Q, 'quarters-do-not-adjoin');
  assert.equal(cutOver({ status: 'files-20-F', quarters: [] }).revenue8Q, 'files-20-F');
  const listing = (set, i, status = 'ok') => ({ ticker: 'X' + i, cik: String(i), board: 'a', sic: '3571', status, newest: ends[0], todayEnd: null, set, questions: {},
    fields: Object.fromEntries(['revenue', 'grossProfit', 'operatingIncome', 'netIncome'].map((k) => [k, { value: 1, state: 'within' }])) });
  const r = summarise([listing(full, 1), listing(gap, 2), listing(cutOver({ status: 'files-20-F', quarters: [] }), 3, 'files-20-F')]).completeSets.quarters;
  assert.deepEqual([r.complete, r.incomplete, r.missesOnly, r.boards.a.complete], [1, 2, { 'no-10-Q-or-10-K': 1, revenue8Q: 1 }, 1]);
});
test('a gain line counts as part of the total only where contract revenue plus the line gives it', () => {
  const span = { start: '2026-07-01', end: '2026-09-30', accn: 'q' }, facts = (o) => ({ facts: { 'us-gaap': Object.fromEntries(Object.entries(o).map(([c, val]) => [c, { units: { USD: [{ ...span, val }] } }])) } });
  const official = { currency: 'USD', newest: { accn: 'q' }, quarters: [{ revenue: { ...span, value: 842, concept: 'Revenues' }, grossProfit: { value: null, reason: 'not-in-filing' }, netIncome: { value: 1 } }], derived: {} };
  const EX = 'RevenueFromContractWithCustomerExcludingAssessedTax', G = 'DerivativeGainLossOnDerivativeNet';
  assert.equal(questions(facts({ [EX]: 784, [G]: 58 }), official).gains.clean, 'contract-revenue-plus-line-is-the-total');
  assert.equal(questions(facts({ [EX]: 700, [G]: 58 }), official).gains.clean, 'contract-revenue-filed-but-other-parts-beside');
  assert.equal(questions(facts({ [G]: -58, CostOfRevenue: 5 }), official).gains.clean, 'only-total-minus-line-membership-not-shown');
  assert.equal(questions(facts({ [G]: 40 }), official).gains, undefined, 'below 5 %');
  assert.equal(questions(facts({ CostOfRevenue: 5 }), official).grossProfit, 'cost-line-filed:CostOfRevenue');
});

test('years meet today\'s figures by fiscal year end, never by position; payments are compared without the vendor\'s sign', () => {
  const y = (end, revenue, capex) => ({ end, revenue: { value: revenue }, capex: { value: capex } });
  const official = { status: 'ok', years: [y('2025-12-31', 400, 30), y('2024-12-31', 300, 20)], balance: [{ end: '2025-12-31', assets: { value: 900 } }] };
  const c = compareYears(official, { annualRev: [{ value: 300 }, { value: 250 }], annualRevEnds: ['2024-12-31', '2023-12-31'], annualCapex: [-30, -25], annualCapexEnds: ['2025-12-31', '2024-12-31'], annualBalance: [{ totalAssets: 900 }], annualBalanceEnds: ['2025-12-31'] });
  assert.deepEqual([c['year:revenue'].state, c['year:revenue'].within, c['year:revenue'].outside], ['no-value-today', 1, 0]);
  assert.deepEqual([c['year:capex'].state, c['year:capex'].within, c['year:capex'].outside], ['within', 1, 1]);
  assert.deepEqual([c['balance:assets'].state, c['balance:assets'].within], ['within', 1]);
  assert.deepEqual([compareYears({ status: 'ok', years: [] }, null)['year:revenue'].reason, compareYears({ status: 'files-20-F' }, null)['year:revenue'].reason], ['no-annual-report-yet', 'files-20-F']);
});

test('the second net lists a firm when at least two older quarters, and half of those that meet, lie far apart; the newest quarter does not count', () => {
  const series = (values) => ({ revenueQ: values.map((value) => ({ value })), revenueQEnds: ends.slice(0, values.length), netIncomeQ: [] });
  const strong = (values, fx) => seriesDifference(firm(null), series(values), !!fx);
  assert.deepEqual([strong([100, 60, 60, 100, 100]).strong, strong([100, 60, 60, 100, 100]).far], [true, 2]);
  assert.equal(strong([100, 60, 60, 100, 100, 100]).strong, false, 'two of five');
  assert.equal(strong([50, 60, 100, 100]).strong, false, 'the newest quarter is left out');
  assert.equal(strong([100, 60, 100]).strong, false, 'one far quarter is not enough');
  assert.equal(strong([100, 76, 76, 76]).strong, false, 'below a quarter apart');
  assert.deepEqual([strong([100, 60]), strong([100, 60, 60], true), seriesDifference(firm(null), null, false)], [null, null, null]);
});

// Fifth review of 2026-12-23: whatever stands in the place of sales and costs counts, and a firm's short first year is its year.
test('the newest report counts as read with the rows and the length the firm itself prints', () => {
  const sheets = (key, concepts) => ({ x: [
    { kind: 'income', tol: 0.5, rows: [...concepts, 'IncomeTaxExpenseBenefit', 'NetIncomeLoss', 'EarningsPerShareBasic'].map((c, i) => ({ concept: 'us-gaap:' + c, label: c, values: { [key]: 100 - i } })) },
    { kind: 'cash', tol: 0.5, rows: ['Operating', 'Investing', 'Financing'].map((c) => ({ concept: 'us-gaap:NetCashProvidedByUsedIn' + c + 'Activities', label: 'Net cash, ' + c, values: { [key]: 9 } })) },
    { kind: 'balance', tol: 0.5, rows: ['Assets', 'Liabilities', 'StockholdersEquity'].map((c) => ({ concept: 'us-gaap:' + c, label: c, values: { '202609|0': 500 } })) }] });
  const doc = { accn: 'x', form: '10-K', end: '2026-09-30' }, lacks = (key, concepts, facts, form = '10-K') => notRead({}, { ...doc, form }, sheets(key, concepts), facts).flatMap((u) => u.lacks);
  const facts = (...starts) => ({ facts: { 'us-gaap': { Revenues: { units: { USD: [...starts.map((start) => ({ accn: 'x', start, end: '2026-09-30', val: 1 })), { accn: 'x', start: '2024-10-01', end: '2025-09-30', val: 1 }, { accn: 'older', start: '2025-10-01', end: '2026-09-30', val: 1 }] } } } } });
  assert.deepEqual(lacks('202609|12', ['OperatingLeaseLeaseIncome', 'DepreciationDepletionAndAmortization']), []);
  assert.deepEqual(lacks('202609|12', ['IncomeLossFromEquityMethodInvestments']), []);
  assert.deepEqual(lacks('202609|12', ['DividendIncomeOperating']), []);
  assert.deepEqual(lacks('202609|12', ['ProfitLoss', 'WeightedAverageNumberOfSharesOutstandingBasic', 'IncomeLossFromContinuingOperations', 'IncomeLossFromDiscontinuedOperationsNetOfTax', 'NetIncomeLossAttributableToNoncontrollingInterest']), ['income']);
  assert.deepEqual(lacks('202609|6', ['Revenues'], facts('2026-04-01', '2026-07-01')), [], 'a first year of six months');
  assert.deepEqual(lacks('202609|3', ['Revenues'], facts('2026-04-01', '2026-07-01')), ['income', 'cash'], 'its last quarter is not that year');
  assert.deepEqual(lacks('202609|6', ['Revenues'], facts('2025-10-01', '2026-04-01')), ['income', 'cash'], 'a full year was filed');
  assert.deepEqual(lacks('202609|12', ['Revenues'], facts('2025-10-01', '2023-10-01')), [], 'figures since the founding stand beside the year');
  assert.deepEqual(lacks('202609|3', ['Revenues'], undefined, '10-Q'), []);
  assert.deepEqual(lacks('202609|9', ['Revenues'], undefined, '10-Q'), ['income']);
});
