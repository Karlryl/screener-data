'use strict';
// tests/sec-statement-page.test.js: a line is official only when the printed statement of the filing bears it out (W17, shadow).
// The pages are SEC's own renderings (R<n>.htm), cut after the statement table.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { statementPages, readPage, judgeStatement } = require('../lib/sec-statement-page.js');
const { officialStatements, filedStatements, newestReports } = require('../lib/sec-official-statements.js');
const raw = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-statement-page', n), 'utf8'), page = (n) => readPage(raw(n + '.htm'));
const judge = (name, filed) => judgeStatement({ income: [page(name)], cash: [] }, (c) => filed[c] || []);
const OI = 'OperatingIncomeLoss', GP = 'GrossProfit', NI = 'NetIncomeLoss';

test('the pages of a filing: one income statement and one cash flow statement, no parenthetical page, no balance sheet', () => {
  const p = statementPages(raw('aapl-10q-FilingSummary.xml'));
  assert.deepEqual([p.income, p.cash], [['R2.htm'], ['R7.htm']]);
  const list = (...names) => statementPages(names.map((n, i) => '<Report><HtmlFileName>R' + (i + 2) + '.htm</HtmlFileName><ShortName>' + n + '</ShortName><MenuCategory>Statements</MenuCategory></Report>').join('')).income;
  assert.deepEqual(list('Balance Sheets', 'Statements of Earnings', 'Statements of Comprehensive Income', 'Statements of Changes in Equity'), ['R3.htm']);
  assert.deepEqual(list('Consolidated Statements of Comprehensive Income (Loss)', 'Consolidated Balance Sheets'), ['R2.htm'], 'the only profit statement');
  assert.deepEqual(list('Statement of Comprehensive Income - Williams', 'Statement of Cash Flows - Williams', 'Statement of Net Income - Transco', 'Statement of Cash Flows - Transco'), ['R2.htm', 'R4.htm'], 'a joint filing');
  assert.deepEqual(list('Statements of Income (Parenthetical)', 'Statements of Net Income'), ['R3.htm']);
});
test('a page gives concept, printed label, amounts in its unit and whether a row belongs to a part of the firm', () => {
  const p = page('nee-10q-income'), rows = p.rows.filter((r) => r.concept === 'us-gaap:OperatingIncomeLoss');
  assert.deepEqual([p.unit, rows.map((r) => r.member)], [1e6, [false, true]]);
  assert.ok(rows[0].values.includes(2624) && rows[1].values.includes(2235), 'the group and its subsidiary');
  assert.ok(page('opy-10q-income').rows.some((r) => r.concept === 'us-gaap:NetIncomeLossAttributableToNoncontrollingInterest' && r.values.includes(-55)), 'brackets are negative');
  assert.throws(() => readPage('<html>Access denied</html>'), /no statement table/);
});
test('Parker Hannifin: the filed operating income of 1,411 is a segment total from the notes, the statement has no such line', () => {
  const v = judge('ph-10q-income', { [OI]: [1411e6], ProfitLoss: [884e6] });
  assert.deepEqual([v.operatingIncome.ok, v.operatingIncome.reason], [false, 'not-on-statement']);
});
test('Oppenheimer: the line is called pre-tax income; Monarch: gross profit is called income from operations', () => {
  const opy = judge('opy-10q-income', { [OI]: [8792e3], [NI]: [5459e3] }), mcri = judge('mcri-10q-income', { [GP]: [41275e3], [NI]: [32005e3] });
  assert.deepEqual([opy.operatingIncome.reason, opy.operatingIncome.label], ['label-names-another-line', 'Pre-tax income']);
  assert.deepEqual([mcri.grossProfit.reason, mcri.grossProfit.label], ['label-names-another-line', 'Income from operations']);
  assert.deepEqual([opy.netIncome.ok, mcri.netIncome.ok], [true, true]);
});
test('Galaxy Digital: 322.8 million is the profit before the noncontrolling interests, so it is not the parent\'s', () => {
  const v = judge('glxy-10q-income', { [NI]: [322772e3] }).netIncome;
  assert.deepEqual([v.ok, v.reason, v.label], [false, 'profit-before-minorities', 'Net income / (loss) for the period']);
});
test('only a row that prints a figure filed for the whole registrant answers: a subsidiary\'s value or another filing\'s does not', () => {
  assert.equal(judge('nee-10q-income', { [OI]: [2624e6] }).operatingIncome.ok, true);
  assert.equal(judge('nee-10q-income', { [OI]: [2235e6] }).operatingIncome.ok, false, 'printed for the subsidiary only');
  assert.equal(judge('nee-10q-income', { [OI]: [2600e6] }).operatingIncome.ok, false);
});
test('names that pass and names that do not', () => {
  const named = (concept, label) => judgeStatement({ income: [{ unit: 1, rows: [{ concept: 'us-gaap:' + concept, label, values: [7], member: false }] }], cash: [] }, () => [7])[concept === OI ? 'operatingIncome' : 'grossProfit'].ok;
  for (const l of ['Operating income', 'Income from operations', 'Loss from operations', 'Operating (loss) earnings', 'Income from construction operations', 'Operating income from continuing operations']) assert.equal(named(OI, l), true, l);
  for (const l of ['Pre-tax income', 'Earnings before interest and taxes', 'Income from continuing operations', 'Income from operations before income taxes', 'Income before other items', 'Segment operating profit']) assert.equal(named(OI, l), false, l);
  for (const l of ['Gross profit', 'Gross margin', 'Gross (loss) profit', 'Revenues less cost of revenues']) assert.equal(named(GP, l), true, l);
  for (const l of ['Net revenue', 'Revenues less transaction-based expenses', 'Income from operations', 'Gross revenue']) assert.equal(named(GP, l), false, l);
});
test('the unit stands behind the currency sign: whole dollars with shares in thousands are not thousands', () => {
  const unit = (t) => readPage('<tr><th class="tl">' + t + '</th></tr><tr><td onclick="\'defref_us-gaap_X\'">a</td><td>1</td></tr>').unit;
  assert.deepEqual(['Statements of Income - USD ($) shares in Thousands', 'S - USD ($) shares in Thousands, $ in Millions', 'S - USD ($) $ / shares in Units, $ in Thousands', 'S - USD ($)', 'S - EUR (€) € in Millions'].map(unit), [1, 1e6, 1e3, 1, 1e6]);
});
test('the parent\'s profit under another concept counts by its figure and its name', () => {
  const ni = (...rows) => judgeStatement({ income: [{ unit: 1, rows: rows.map(([concept, label, v]) => ({ concept, label, values: [v], member: false })) }], cash: [] }, (c) => (c === 'NetIncomeLoss' ? [90] : [])).netIncome;
  assert.equal(ni(['x:NetIncome', 'Net Income, Total', 90]).ok, true);
  assert.equal(ni(['x:NetIncome', 'Net Income, Total', 91]).ok, false);
  assert.equal(ni(['x:Tax', 'Income taxes', 90]).ok, false);
  assert.equal(ni(['us-gaap:ProfitLoss', 'Net income', 90], ['us-gaap:NetIncomeLossAttributableToNoncontrollingInterest', 'Minorities', 0], ['us-gaap:NetIncomeLossAvailableToCommonStockholdersBasic', 'Net income attributable to the company', 90]).label, 'Net income attributable to the company');
});
test('net income beside minorities: the parent\'s label or a different profit before minorities settles it', () => {
  const ni = (label, more = []) => judgeStatement({ income: [{ unit: 1, rows: [{ concept: 'us-gaap:NetIncomeLoss', label, values: [90], member: false }, ...more.map(([concept, l, v, member = false]) => ({ concept, label: l, values: [v], member }))] }], cash: [] }, () => [90]).netIncome.ok;
  const share = ['us-gaap:NetIncomeLossAttributableToNoncontrollingInterest', 'Less: noncontrolling interests', 10];
  assert.equal(ni('Net income'), true);
  assert.equal(ni('Net income', [share]), false);
  assert.equal(ni('Net income', [[share[0], share[1], 0]]), true, 'no minorities in this period');
  assert.equal(ni('Net income attributable to the company', [share]), true);
  assert.equal(ni('Net income', [share, ['us-gaap:ProfitLoss', 'Profit before minorities', 100]]), true);
  assert.equal(ni('Net income', [share, ['us-gaap:ProfitLoss', 'Profit before minorities', 90]]), false, 'both tags carry the same figure');
  assert.equal(ni('Net Earnings of Zimmer Biomet Holdings, Inc.', [share]), true);
  assert.equal(ni('Net income', [['orcl:NonoperatingIncomeExpenseIncludingEliminationOfNetIncomeLossAttributableToNoncontrollingInterests', 'Non-operating income, net', 10]]), true, 'taken off further up, inside another line');
  assert.equal(ni('Net income', [[share[0], share[1], 10, true]]), true, 'the minorities of a subsidiary shown beside the group');
  assert.equal(ni('Net Income – Linde plc', [share]), true);
  assert.equal(ni('Net Earnings', [share, ['us-gaap:IncomeLossFromContinuingOperationsIncludingPortionAttributableToNoncontrollingInterest', 'Net Earnings Including Noncontrolling Interests', 100]]), true, 'Post Holdings');
  assert.equal(ni('Net income', [share, ['us-gaap:IncomeLossFromContinuingOperationsIncludingPortionAttributableToNoncontrollingInterest', 'Income from continuing operations', 79]]), false, 'LKQ: the other 11 are discontinued operations');
  assert.equal(ni('Net loss', [['us-gaap:EquitySecuritiesFvNiGainLoss', 'Change in fair value of non-controlling equity investments', 10]]), true, 'Beam holds minorities of others, it has none');
  assert.equal(ni('Net income including noncontrolling interests', [share]), false);
});
test('purchases of software or intangible assets beside property: named, but not amortization, sales, acquisitions or financing', () => {
  const row = (concept, label, v = 5) => ({ concept, label, values: [v], member: false }), G = 'us-gaap:';
  const cash = (...rows) => judgeStatement({ income: [], cash: [{ unit: 1, rows: [row(G + 'AmortizationOfIntangibleAssets', 'Intangible amortization'), row(G + 'NetCashProvidedByUsedInOperatingActivities', 'Operating'), row(G + 'PaymentsToAcquirePropertyPlantAndEquipment', 'Property and software'), ...rows,
    row(G + 'NetCashProvidedByUsedInInvestingActivities', 'Investing'), row('x:PaidLater', 'Software financing payments')] }] }, () => [5]).capex;
  assert.deepEqual([cash().ok, cash().lines], [true, []]);
  assert.deepEqual([cash(row('x:CapitalizedSoftware', 'Capitalized software costs')).reason, cash(row('x:CapitalizedSoftware', 'Capitalized software costs')).lines.length], ['separate-software-or-intangibles-line', 1]);
  assert.equal(cash(row('x:CapitalizedSoftware', 'Capitalized software costs', null)).ok, true, 'an empty line');
  assert.equal(cash(row('x:Sale', 'Proceeds from sale of intangible assets')).ok, true);
  assert.equal(cash(row('x:Buy', 'Acquisition of businesses and intangible assets')).ok, true);
  assert.equal(cash(row('us-gaap:ProceedsFromSaleOfIntangibleAssets', 'Cash received for a contingent value right')).ok, true);
  const continuing = ['Operating', 'Investing'].map((k) => row(G + 'NetCashProvidedByUsedIn' + k + 'ActivitiesContinuingOperations', k));
  assert.equal(judgeStatement({ income: [], cash: [{ unit: 1, rows: continuing }] }, () => [5]).capex.ok, true, 'a statement split into continuing and discontinued operations');
  assert.equal(judgeStatement({ income: [], cash: [] }, () => []).capex.reason, 'cash-flow-statement-not-read');
});

const facts = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-official-statements', 'aapl.json'), 'utf8')), DAY = { asOf: '2026-12-19', sic: 3571 };
const reports = newestReports(facts, DAY), apple = { [reports.quarter.accn]: { income: [page('aapl-10q-income')], cash: [page('aapl-10q-cash')] }, [reports.year.accn]: { income: [page('aapl-10k-income')], cash: [page('aapl-10k-cash')] } };
const relabel = (accn, concept, label) => ({ ...apple, [accn]: { ...apple[accn], income: apple[accn].income.map((p) => ({ ...p, rows: p.rows.map((r) => (r.concept === 'us-gaap:' + concept ? { ...r, label } : r)) })) } });
const at = (o, name) => [o.quarters[0][name].value, o.quarters[1][name].value, o.years[0][name].value];
test('Apple stays exactly as it is: every line is on the statement', () => {
  const before = filedStatements(facts, DAY), after = officialStatements(facts, { ...DAY, pages: apple });
  for (const name of ['operatingIncome', 'grossProfit', 'netIncome', 'freeCashFlow']) assert.deepEqual([after.quarters.map((q) => q[name].value), after.years.map((y) => y[name].value)], [before.quarters.map((q) => q[name].value), before.years.map((y) => y[name].value)], name);
  assert.deepEqual([after.years[0].operatingIncome.value, after.years[0].operatingIncome.proof], [158063e6, 'statement-line']);
  assert.deepEqual(after.derived.margins, before.derived.margins);
});
test('without the printed pages the lines that need them stay empty; revenue does not need them', () => {
  const o = officialStatements(facts, DAY);
  assert.deepEqual([at(o, 'operatingIncome'), at(o, 'grossProfit'), at(o, 'netIncome')], [[null, null, null], [null, null, null], [null, null, null]]);
  assert.deepEqual([o.quarters[0].operatingIncome.reason, o.quarters[0].freeCashFlow.reason, o.quarters[0].revenue.value], ['statement-page-not-read', 'cash-flow-statement-not-read', 114477e6]);
});
test('a refused line falls with its older periods, and a quarter taken from the year falls with the year', () => {
  const byYear = officialStatements(facts, { ...DAY, pages: relabel(reports.year.accn, OI, 'Pre-tax income') });
  assert.deepEqual([byYear.quarters[0].operatingIncome.reason, byYear.quarters[1].operatingIncome.value, byYear.years.every((y) => y.operatingIncome.value === null)], ['label-names-another-line', 35695e6, true], 'the newest quarter is year minus nine months');
  const byQuarter = officialStatements(facts, { ...DAY, pages: relabel(reports.quarter.accn, OI, 'Pre-tax income') });
  assert.deepEqual([byQuarter.quarters.every((q) => q.operatingIncome.value === null), byQuarter.years[0].operatingIncome.value, byQuarter.derived.ttm.operatingIncome.reason !== undefined || byQuarter.derived.ttm.operatingIncome.value === 158063e6], [true, 158063e6, true]);
});
test('gross profit that equals operating income is not gross profit', () => {
  const twin = JSON.parse(JSON.stringify(facts)); twin.facts['us-gaap'].GrossProfit = JSON.parse(JSON.stringify(twin.facts['us-gaap'].OperatingIncomeLoss));
  assert.equal(filedStatements(twin, DAY).years[0].grossProfit.value, 158063e6);
  const same = { ...apple[reports.year.accn], income: [{ ...page('aapl-10k-income') }] }; same.income[0].rows = same.income[0].rows.map((r) => (r.concept === 'us-gaap:GrossProfit' ? { ...r, values: same.income[0].rows.find((x) => x.concept === 'us-gaap:OperatingIncomeLoss').values } : r));
  const o = officialStatements(twin, { ...DAY, pages: { ...apple, [reports.year.accn]: same } });
  assert.deepEqual([o.years[0].grossProfit.reason, o.years[0].operatingIncome.value], ['equals-operating-income', 158063e6]);
});
test('a separate line for software empties free cash flow of every period, not capex', () => {
  const p = apple[reports.year.accn], cash = p.cash.map((c) => { const i = c.rows.findIndex((r) => r.concept === 'us-gaap:PaymentsToAcquirePropertyPlantAndEquipment'); return { ...c, rows: [...c.rows.slice(0, i + 1), { concept: 'aapl:Software', label: 'Purchases of software', values: [-5], member: false }, ...c.rows.slice(i + 1)] }; });
  const o = officialStatements(facts, { ...DAY, pages: { ...apple, [reports.year.accn]: { ...p, cash } } });
  assert.deepEqual([o.years[0].freeCashFlow.reason, o.years[0].freeCashFlow.lines[0].label, o.years[0].capex.value, o.quarters[1].freeCashFlow.value, o.derived.ttm.freeCashFlow.value], ['separate-software-or-intangibles-line', 'Purchases of software', 9041e6, null, null]);
});
test('a 10-K/A that only repeats net income in the pay tables does not take the place of the annual report (Genco, Criteo)', () => {
  const amended = JSON.parse(JSON.stringify(facts)), y = filedStatements(facts, DAY).years[0];
  amended.facts['us-gaap'].NetIncomeLoss.units.USD.push({ start: y.start, end: y.end, val: 132175e6, accn: '0000320193-26-999999', form: '10-K/A', filed: '2026-12-01', fy: 2026, fp: 'FY' });
  assert.equal(newestReports(amended, DAY).year.accn, reports.year.accn);
  assert.equal(filedStatements(amended, DAY).years[0].revenue.value, 478834e6);
});
