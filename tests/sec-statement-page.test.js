'use strict';
// tests/sec-statement-page.test.js: a line is official only when the printed statement of the filing bears it out (W17, shadow).
// The pages are SEC's own renderings (R<n>.htm), cut after the statement table.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { statementPages, ownConcepts, readPage, judgeStatement } = require('../lib/sec-statement-page.js');
const { fromPage } = require('../lib/sec-printed-lines.js');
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
  assert.deepEqual([p.unit, rows.map((r) => r.member), typeof rows[0].axis, /Axis$/.test(rows[1].axis)], [1e6, [false, true], 'undefined', true]);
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
test('the currency comes from the column headings, else from the title; two of them on one page are mixed', () => {
  const currency = (title, ...heads) => readPage('<table><tr><th class="tl" colspan="1" rowspan="2">' + title + '</th><th class="th" colspan="2">12 Months Ended</th></tr><tr>' + heads.map((h) => '<th class="th"><div>' + h[0] + '</div><div>' + (h[1] || '') + '</div></th>').join('') + '</tr><tr><td onclick="\'defref_us-gaap_X\'">a</td><td>1</td><td>2</td></tr></table>').currency;
  const A = 'Dec. 31, 2025', B = 'Dec. 31, 2024';
  assert.deepEqual([currency('S - USD ($) $ in Millions', [A], [B]), currency('S - CAD ($) $ in Millions', [A], [B]), currency('S $ in Millions', [A, 'CAD ($)'], [B, 'CAD ($)']), currency('S $ in Millions', [A, 'USD ($)'], [B, 'EUR (€)']), currency('S $ in Millions', [A], [B])], ['USD', 'CAD', 'CAD', 'mixed', null]);
  assert.equal(currency('STATEMENTS OF NET (LOSS) INCOME - USD ($) $ in Thousands', [A], [B]), 'USD', 'NCR Voyix');
  const column = (c, title = 'S - USD ($)') => currency(title, [A, c], [B, c]);
  assert.deepEqual(['CAD $', 'CAD', 'CAD$', 'CAD / shares', 'C$', '€', 'USD ($) EUR (€)'].map((c) => column(c)), ['CAD', 'CAD', 'CAD', 'CAD', 'unnamed', 'unnamed', 'mixed'], 'a column that names a currency never takes that of the title');
  assert.deepEqual(['USD ($)', 'USD ($) $ / shares', 'US$', 'shares', ''].map((c) => column(c)), Array(5).fill('USD'));
  assert.equal(column('USD ($)', 'S € in Millions, $ in Millions'), 'USD', 'Ecolab: a euro amount in the page heading, dollars in every column');
  assert.deepEqual([currency('S € in Millions, $ in Millions', [A], [B]), currency('TAX ($) AND NET $ - USD ($)', [A], [B]), currency('S - CAD $ in Millions', [A], [B])], ['unnamed', 'USD', 'CAD']);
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
const reports = newestReports(facts, DAY), YEAR = reports.year.accn, QUARTER = reports.quarter.accn, printed = (q) => ['income', 'cash'].map((kind) => fromPage(page('aapl-' + q + '-' + kind), kind));
const apple = { [QUARTER]: printed('10q'), [YEAR]: printed('10k') };
/** The same statements with each row of a concept replaced by the rows a function gives for it. */
const change = (accn, concept, by) => ({ ...apple, [accn]: apple[accn].map((s) => ({ ...s, rows: s.rows.flatMap((r) => (r.concept === 'us-gaap:' + concept ? by(r) : [r])) })) });
const relabel = (accn, concept, label) => change(accn, concept, (r) => [{ ...r, label }]);
test('a column keeps its period, also behind a heading of note marks; the pages of the balance sheet are found', () => {
  assert.deepEqual(page('aapl-10q-income').columns, ['202606|3', '202506|3', '202606|9', '202506|9']);
  assert.deepEqual(statementPages(raw('aapl-10q-FilingSummary.xml')).balance, ['R4.htm']);
  const titled = (n) => statementPages('<Report><HtmlFileName>R5.htm</HtmlFileName><ShortName>' + n + '</ShortName><MenuCategory>Statements</MenuCategory></Report>').balance;
  assert.deepEqual([titled('CONSOLIDATED STATEMENT OF CONDITION'), titled('Consolidated Statement of Changes in Condition')], [['R5.htm'], []], 'State Street');
  const p = readPage('<table><tr><th class="tl" colspan="1" rowspan="2">S - USD ($) $ in Millions</th><th class="th" colspan="3">3 Months Ended</th></tr><tr><th class="th" colspan="2">Sep. 30, 2026</th><th class="th">Sep. 30, 2025</th></tr><tr><td class="pl"><a onclick="top.Show.showAR( this, \'defref_us-gaap_Revenues\', window );">Revenue</a></td><td class="nump">5</td><td class="fn"><sup>[1]</sup></td><td class="nump">4</td></tr></table>');
  assert.deepEqual([p.columns, p.rows[0].values], [['202609|3', '202509|3'], [5, 4]]);
  const sheet = (heads) => readPage('<table><tr><th class="tl" rowspan="2">B - USD ($)</th>' + heads.map(([months]) => '<th class="th" colspan="1">' + months + '</th>').join('') + '</tr><tr>' + heads.map(([, day]) => '<th class="th">' + day + '</th>').join('') + '</tr><tr><td class="pl"><a onclick="\'defref_us-gaap_Assets\'">Assets</a></td>' + heads.map((_h, i) => '<td class="nump">' + (i + 5) + '</td>').join('') + '</tr></table>');
  const values = (kind, ...heads) => fromPage(sheet(heads), kind).rows[0].values, now = 'Sep. 30, 2026', last = 'Dec. 31, 2025';
  assert.deepEqual([values('balance', ['9 Months Ended', now], ['12 Months Ended', last]), values('balance', ['9 Months Ended', now], ['', last])], [{ '202609|0': 5, '202512|0': 6 }, { '202609|0': 5, '202512|0': 6 }], 'Clarivate, nVent: a balance sheet shows days');
  assert.deepEqual(values('income', ['9 Months Ended', now], ['', last]), { '202609|9': 5, '202512|0': 6 });
  assert.deepEqual(values('income', ['3 Months Ended', now + ' USD ($) Casino_Property $ / shares shares'], ['3 Months Ended', 'Sep. 30, 2025 Las Vegas Operations']), { '202609|3': 5 }, 'Red Rock Resorts: a unit of the filer is no part of the firm');
});
test('Apple stays as it is wherever its two newest reports print the period, and is empty elsewhere', () => {
  const before = filedStatements(facts, DAY), after = officialStatements(facts, { ...DAY, prints: apple });
  let same = 0;
  for (const k of ['quarters', 'years']) after[k].forEach((row, i) => { for (const [name, c] of Object.entries(row)) if (c && typeof c === 'object' && c.value !== null && before[k][i][name] && before[k][i][name].value !== null) { assert.equal(c.value, before[k][i][name].value, row.end + ' ' + name); same++; } });
  assert.ok(same >= 50, 'values compared: ' + same);
  const y = after.years[0], q = after.quarters;
  assert.deepEqual([y.revenue.value, y.researchDevelopment.value, y.repurchases.value, y.dividendsPaid.value, y.freeCashFlow.value], [478834e6, 45765e6, 86390e6, 15721e6, 136056e6]);
  assert.deepEqual([q[0].revenue.value, q[0].freeCashFlow.value, q[2].revenue.reason, q[2].dilutedShares.reason], [114477e6, 25859e6, 'statement-not-read', 'statement-not-read']);
});
test('without the printed statements every line is empty, revenue and the balance sheet too', () => {
  const o = officialStatements(facts, { ...DAY, prints: {} }), cells = [...o.quarters, ...o.years, ...o.balance].flatMap((row) => Object.values(row).filter((c) => c && typeof c === 'object' && 'value' in c));
  assert.ok(cells.length > 100 && cells.every((c) => c.value === null));
  assert.deepEqual([o.quarters[0].revenue.reason, o.years[0].depreciationAmortization.reason, o.balance[0].longTermDebtTotal.reason], Array(3).fill('statement-not-read'));
});
test('a refused line falls in every period its filing prints, and a quarter taken from the year falls with the year', () => {
  const byYear = officialStatements(facts, { ...DAY, prints: relabel(YEAR, OI, 'Pre-tax income') });
  assert.deepEqual([byYear.quarters[0].operatingIncome.reason, byYear.quarters[1].operatingIncome.value, byYear.years.map((y) => y.operatingIncome.reason)], ['label-names-another-line', 35695e6, Array(3).fill('label-names-another-line')], 'the newest quarter is year minus nine months');
  const byQuarter = officialStatements(facts, { ...DAY, prints: relabel(QUARTER, OI, 'Pre-tax income') });
  assert.deepEqual([byQuarter.quarters.every((q) => q.operatingIncome.value === null), byQuarter.years[0].operatingIncome.value], [true, 158063e6]);
});
test('a filed figure that is not the printed one is refused, also within 0.1 percent', () => {
  const o = officialStatements(facts, { ...DAY, prints: change(YEAR, 'RevenueFromContractWithCustomerExcludingAssessedTax', (r) => [{ ...r, values: Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, v + 100e6])) }]) });
  assert.deepEqual([o.years[0].revenue.value, o.years[0].revenue.reason], [null, 'printed-and-filed-figure-differ']);
});
test('a firm that files in Canadian dollars is proven by statements in Canadian dollars alone', () => {
  const cad = JSON.parse(JSON.stringify(facts).replaceAll('"USD"', '"CAD"').replaceAll('"USD/shares"', '"CAD/shares"')), put = (unit) => Object.fromEntries(Object.entries(apple).map(([k, list]) => [k, list.map((s) => ({ ...s, rows: s.rows.map((r) => ({ ...r, unit })) }))]));
  const revenue = (prints) => { const o = officialStatements(cad, { ...DAY, prints }), c = o.years[0].revenue; return [o.currency, c.value ?? c.reason]; };
  assert.deepEqual([revenue(put('CAD')), revenue(apple)], [['CAD', 478834e6], ['CAD', 'printed-in-another-currency']]);
});
test('a quarter that a later filing prints with another amount in a row nobody may take is disputed; the same amount or a turned sign is not', () => {
  // The 10-Q of a year ago as its own filing: the columns the newest 10-Q repeats, under its number.
  const old = facts.facts['us-gaap'][OI].units.USD.find((f) => f.form === '10-Q' && f.end === '2025-06-28' && f.filed < '2025-12-31').accn, was = (s) => ({ ...s, rows: s.rows.map((r) => ({ ...r, values: Object.fromEntries(Object.entries(r.values).filter(([k]) => k.startsWith('202506'))) })) });
  const quarter = (by, from = QUARTER) => {
    const base = { ...apple, [old]: apple[QUARTER].map(was) }, turned = base[from].map((s) => ({ ...s, rows: s.rows.map((r) => (r.concept === 'us-gaap:' + OI ? { ...r, label: 'Income from continuing operations', values: { ...r.values, '202506|3': by(r.values['202506|3']) } } : r)) }));
    const c = officialStatements(facts, { ...DAY, prints: { ...base, [from]: turned } }).quarters.find((q) => q.end === '2025-06-28').operatingIncome;
    return c.value ?? [c.reason, c.other[0], c.accn];
  };
  assert.deepEqual([quarter((v) => v), quarter((v) => -v), quarter((v) => v + 5e9)], [28202e6, 28202e6, ['later-filing-prints-another-figure', 33202e6, QUARTER]], 'CarGurus');
  assert.deepEqual([quarter((v) => v + 5e6), quarter((v) => v + 1e6), quarter((v) => v + 4e5)], [['later-filing-prints-another-figure', 28207e6, QUARTER], ['later-filing-prints-another-figure', 28203e6, QUARTER], 28202e6], 'two figures printed in one unit are equal or differ; half the rougher unit is rounding');
  assert.equal(quarter((v) => v + 5e9, old), 28202e6, 'an older filing never disputes a newer one');
});
test('a quarter printed in millions with a decimal: a correction by a decimal is seen; an amount filed finer than printed is none', () => {
  const old = facts.facts['us-gaap'][OI].units.USD.find((f) => f.form === '10-Q' && f.end === '2025-06-28' && f.filed < '2025-12-31').accn;
  const quarter = (all, one, filed = 0) => {
    const fine = JSON.parse(JSON.stringify(facts)), shift = (s, by) => ({ ...s, rows: s.rows.map((r) => ({ ...r, values: Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, v && !/Share/.test(r.concept) ? v + by : v])) })) });
    for (const f of fine.facts['us-gaap'][OI].units.USD) if (f.end === '2025-06-28' && f.val === 28202e6) f.val += filed;
    const before = apple[QUARTER].map((s) => ({ ...s, rows: s.rows.map((r) => ({ ...r, values: Object.fromEntries(Object.entries(r.values).filter(([k]) => k.startsWith('202506'))) })) })).map((s) => shift(s, all));
    // Without the total of the operating expenses nothing proves the changed name, so the later row is not taken.
    const later = apple[QUARTER].map((s) => shift(s, all)).map((s) => ({ ...s, rows: s.rows.filter((r) => r.label !== 'Total operating expenses').map((r) => (r.concept === 'us-gaap:' + OI ? { ...r, label: 'Income from continuing operations', values: { ...r.values, '202506|3': 28202e6 + one } } : r)) }));
    const c = officialStatements(fine, { ...DAY, prints: { ...apple, [old]: before, [QUARTER]: later } }).quarters.find((q) => q.end === '2025-06-28').operatingIncome;
    return c.value ?? c.reason;
  };
  const other = 'later-filing-prints-another-figure';
  assert.deepEqual([quarter(0, 0), quarter(3e5, 0), quarter(3e5, 4e5)], [28202e6, 28202e6, other]);
  assert.deepEqual([quarter(0, 0, 4e5), quarter(0, 1e6, 4e5)], [28202.4e6, other], 'filed 28,202.4, printed 28,202 twice; then 28,203');
});
test('for a quarter calculated from the year and nine months the roundings add up, for the nine months themselves they do not', () => {
  const M = 1e6, SALES = 'Revenues', FILED = [['q3', '10-Q', '2025-11-04', '2025-01-01', '2025-09-30', '202509|9', 310], ['k', '10-K', '2026-02-20', '2025-01-01', '2025-12-31', '202512|12', 420], ['b1', '10-Q', '2026-05-04', '2026-01-01', '2026-03-31', '202603|3', 90]];
  const gaap = Object.fromEntries([[SALES, 10], [OI, 1], [NI, 5]].map(([c, by]) => [c, { units: { USD: FILED.map(([accn, form, filed, start, end, , v]) => ({ accn, form, filed, start, end, val: v * by * M })) } }]));
  const fourth = (later) => {
    const prints = Object.fromEntries(FILED.map(([accn, , , , , key, v]) => { const last = accn === 'b1', of = (by) => Object.fromEntries(Object.entries({ [key]: v, ...(last && later) }).map(([k, x]) => [k, x * by * M])); return [accn, [{ kind: 'income', tol: 0.5 * M, rows: [{ concept: 'us-gaap:' + SALES, label: 'Total revenues', values: of(10) }, { concept: 'us-gaap:' + OI, label: last ? 'Income from continuing operations' : 'Operating income', values: of(1) }, { concept: 'us-gaap:' + NI, label: 'Net income', values: of(5) }] }]]; }));
    const c = officialStatements({ facts: { 'us-gaap': gaap } }, { asOf: '2026-12-19', prints }).quarters.find((q) => q.end === '2025-12-31').operatingIncome;
    return c.value === null ? c.reason : c.value / M;
  };
  assert.deepEqual([fourth({}), fourth({ '202512|3': 111.4 }), fourth({ '202512|3': 112 }), fourth({ '202509|9': 311 })], [110, 110, 'later-filing-prints-another-figure', 'later-filing-prints-another-figure']);
});
test('a name that a person read in the filing is the line, for that name only', () => {
  const prints = relabel(YEAR, OI, 'Income from continuing operations'), readings = [{ line: 'operatingIncome', concept: 'us-gaap:' + OI, label: 'Income from continuing operations', accn: YEAR }];
  // With the printed total of the operating expenses the rows prove the name themselves (rule 8); without it only the reading does.
  assert.equal(officialStatements(facts, { ...DAY, prints }).years[0].operatingIncome.proof, 'gross-profit-less-operating-expenses');
  const short = { ...prints, [YEAR]: prints[YEAR].map((s) => ({ ...s, rows: s.rows.filter((r) => r.label !== 'Total operating expenses') })) };
  assert.notEqual(short[YEAR][0].rows.length, prints[YEAR][0].rows.length);
  assert.deepEqual([officialStatements(facts, { ...DAY, prints: short }).years[0].operatingIncome.value, officialStatements(facts, { ...DAY, prints: short, readings }).years[0].operatingIncome.value], [null, 158063e6]);
});
test('the reason of a cash flow line comes from the column that carries the cash flow, not from the few figures of the three months', () => {
  const key = reports.quarter.end.slice(0, 7).replace('-', '') + '|3', odd = apple[QUARTER].map((s) => (s.kind !== 'cash' ? s : { ...s, rows: s.rows.flatMap((r) => (/^us-gaap:NetCashProvidedByUsedIn/.test(r.concept) ? [{ ...r, values: { ...r.values, [key]: 1e6 } }] : r.concept === 'us-gaap:PaymentsToAcquirePropertyPlantAndEquipment' ? [{ ...r, label: 'Aircraft purchases' }] : [r])) }));
  const cell = (k) => officialStatements(facts, { ...DAY, prints: { ...apple, [QUARTER]: odd } }).quarters.find((q) => q.end === reports.quarter.end)[k];
  assert.equal(cell('capex').reason, 'only-aircraft-rental-or-real-estate-purchases-on-statement', 'Riot, Evertec, NiSource: the three months print no such row, the nine months do');
});
test('gross profit that equals operating income is not gross profit', () => {
  const twin = JSON.parse(JSON.stringify(facts)); twin.facts['us-gaap'].GrossProfit = JSON.parse(JSON.stringify(twin.facts['us-gaap'].OperatingIncomeLoss));
  assert.equal(filedStatements(twin, DAY).years[0].grossProfit.value, 158063e6);
  const oi = apple[YEAR][0].rows.find((r) => r.concept === 'us-gaap:' + OI).values, o = officialStatements(twin, { ...DAY, prints: change(YEAR, GP, (r) => [{ ...r, values: oi }]) });
  assert.deepEqual([o.years[0].grossProfit.reason, o.years[0].operatingIncome.value], ['equals-operating-income', 158063e6]);
});
test('gross profit larger than revenue is refused, in quarters and years', () => {
  const big = JSON.parse(JSON.stringify(facts)); for (const r of big.facts['us-gaap'].GrossProfit.units.USD) r.val *= 3;
  const triple = (accn) => change(accn, GP, (r) => [{ ...r, values: Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, 3 * v])) }])[accn], o = officialStatements(big, { ...DAY, prints: { [YEAR]: triple(YEAR), [QUARTER]: triple(QUARTER) } });
  assert.deepEqual([o.quarters[1].grossProfit.reason, o.years[0].grossProfit.reason, o.years[0].revenue.value], ['gross-profit-larger-than-revenue', 'gross-profit-larger-than-revenue', 478834e6]);
});
const beside = (concept, label, value) => change(YEAR, 'PaymentsToAcquirePropertyPlantAndEquipment', (r) => [r, { concept, label, values: Object.fromEntries(Object.keys(r.values).map((k) => [k, value])) }]);
test('software paid apart is taken off free cash flow once and named, capex stays the plant (plan 7a, c)', () => {
  const y = officialStatements(facts, { ...DAY, prints: beside('aapl:Software', 'Purchases of software', -5e6) }).years[0];
  assert.deepEqual([y.capex.value, y.investment.value, y.freeCashFlow.value, /Purchases of software/.test(y.investment.label)], [9041e6, 9046e6, 136051e6, true]);
});
test('rental equipment beside plant reduces free cash flow, capex stays the plant; finished properties reduce it too and have a line of their own (rules 2 and 3)', () => {
  const y = officialStatements(facts, { ...DAY, prints: beside('us-gaap:PaymentsToAcquireEquipmentOnLease', 'Purchases of rental equipment', -5e6) }).years[0];
  assert.deepEqual([y.freeCashFlow.value, y.investment.value, y.investment.proof, y.capex.value, 'propertyPurchases' in y], [136051e6, 9046e6, 'with-aircraft-rental-equipment-or-building-work', 9041e6, false]);
  const house = officialStatements(facts, { ...DAY, prints: beside('us-gaap:PaymentsToAcquireRealEstate', 'Acquisitions of real estate', -7e6) }).years[0];
  assert.deepEqual([house.freeCashFlow.value, house.propertyPurchases.value, house.propertyPurchases.label], [136049e6, 7e6, 'Acquisitions of real estate']);
  // Building work beside the plant: capital expenditures alone would be a part, free cash flow subtracts both.
  const work = officialStatements(facts, { ...DAY, prints: beside('us-gaap:PaymentsToDevelopRealEstateAssets', 'Real estate development', -5e6) }).years[0];
  assert.deepEqual([work.capex.reason, work.freeCashFlow.value], ['part-of-the-purchases', 136051e6]);
  const lender = officialStatements(facts, { ...DAY, sic: 7510, prints: apple }).years[0];
  assert.deepEqual([lender.freeCashFlow.reason, lender.capex.value], ['capex:purchases-of-vehicles-for-rent-undecided', 9041e6], 'U-Haul names its fleet just property, plant and equipment');
  assert.equal(officialStatements(facts, { ...DAY, sic: 7359, prints: apple }).years[0].freeCashFlow.value, 136056e6, 'a lender of equipment');
});
test('a 10-K/A with pay tables only is no annual report, and none of its figures replaces one (Newmark, BGC, Devon)', () => {
  const amended = JSON.parse(JSON.stringify(facts)), y = filedStatements(facts, DAY).years[0];
  amended.facts['us-gaap'].NetIncomeLoss.units.USD.push({ start: y.netIncome.start, end: y.end, val: 1e6, accn: '0000320193-26-999999', form: '10-K/A', filed: '2026-12-01', fy: 2026, fp: 'FY' });
  assert.equal(newestReports(amended, DAY).year.accn, YEAR);
  const read = filedStatements(amended, DAY);
  assert.deepEqual([read.years[0].revenue.value, read.years[0].netIncome.value, read.quarters[0].netIncome.value], [478834e6, 132175e6, 30711e6]);
});
test("a firm's own prefix becomes own:, only when the filing has exactly one", () => {
  const names = (...c) => ownConcepts([{ rows: c.map((concept) => ({ concept })) }])[0].rows.map((r) => r.concept);
  assert.deepEqual(names('us-gaap:Assets', 'apmd:ContingentAssets', 'srt:X', 'us-gaap-supplement:Y'), ['us-gaap:Assets', 'own:ContingentAssets', 'srt:X', 'us-gaap-supplement:Y']);
  assert.deepEqual(names('apmd:A', 'other:B'), ['apmd:A', 'other:B'], 'two: nobody can say which is the own one');
  const two = ownConcepts([{ rows: [{ concept: 'apmd:A' }] }, { rows: [{ concept: 'other:B' }] }]);
  assert.deepEqual(two.map((s) => s.rows[0].concept), ['apmd:A', 'other:B'], 'also when they stand on two pages');
});
