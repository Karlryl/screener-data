'use strict';
// tests/sec-business-pack.test.js: the evidence pack read from one annual report (W17 step 5c, shadow). No network.
// Fixtures are cut from Equinix's 10-K for 2025 (instance, labels, index page) and Acuity's 10-K for fiscal 2026 (item 1).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const P = require('../lib/sec-business-pack.js');
const fix = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', 'sic-packs', f), 'utf8');
const xml = fix('instance.xml'), labels = P.parseLabels(fix('labels.xml'));
const split = (x = xml, over = {}) => P.revenueSplit(x, { cik: '0001101239', periodEnd: '2025-12-31', labels, ...over });

test('segments and products as printed in the filing, subtotal taken out, shares of the consolidated figure', () => {
  const r = split();
  assert.equal(r.consolidated.value, 9217e6);
  assert.equal(r.segment.state, 'ok');
  assert.deepEqual(r.segment.rows.map((x) => x.value), [4111e6, 3130e6, 1976e6]);
  assert.equal(r.segment.rows[0].label, 'Americas Segment');
  assert.equal(r.product.state, 'ok');
  assert.equal(r.product.subtotalLeftOut, 'Recurring Revenues');
  assert.deepEqual(r.product.rows.map((x) => x.value), [6475e6, 1655e6, 478e6, 466e6, 143e6]);
  assert.equal(r.product.rows[0].share, 0.703);
});

test('a split that does not add up says so and keeps its rows', () => {
  const r = split(xml.replace(/>6475000000</, '>6000000000<'));
  assert.equal(r.product.state, 'does-not-add-up');
  assert.equal(r.product.subtotalLeftOut, undefined);
});

test('another year, another filer and a two dimensional fact give nothing', () => {
  assert.equal(split(xml, { periodEnd: '2023-12-31' }).segment.state, 'no-annual-revenue-fact');
  assert.equal(split(xml, { cik: '1' }).segment.state, 'no-annual-revenue-fact');
  const two = xml.replace(/<\/xbrldi:explicitMember>/g, '</xbrldi:explicitMember><xbrldi:explicitMember dimension="srt:MajorCustomersAxis">a:B</xbrldi:explicitMember>');
  assert.equal(split(two).product.state, 'no-fact-with-this-axis-alone'); // only the totals are left
  assert.equal(P.revenueSplit('<html></html>', { cik: '1', periodEnd: '2025-12-31' }).product.state, 'no-xbrl-instance');
});

test('the item is taken from its heading in the text, never from the table of contents', () => {
  const lines = P.htmlToLines(fix('item1.htm')), s = P.findSection(lines, '10-K');
  assert.equal(s.state, 'ok');
  assert.match(s.lines.slice(0, 3).join(' '), /industrial technology company/);
  const d = P.describe(s.lines, { opening: 700 });
  assert.equal(d.opening.state, 'ok');
  assert.ok(d.opening.text.length <= 700);
  assert.match(d.opening.text, /[.!?]$/);
  assert.match(d.segmentPart.text || d.opening.text, /segment/i);
  assert.equal(P.findSection(lines.slice(0, 2), '10-K').state, 'item-too-short');
  assert.equal(P.findSection(['Nothing here'], '10-K').state, 'item-heading-not-found');
});

test('forward-looking boilerplate is skipped', () => {
  const d = P.describe(['This report contains forward-looking statements about the future.', 'We make pumps. '.repeat(30)]);
  assert.doesNotMatch(d.opening.text, /forward-looking/);
  assert.match(d.opening.text, /^We make pumps/);
});

test('a list of sub-headings at the start of the item is not the description', () => {
  const d = P.describe(['Our strategy', 'Operations', 'Uranium', 'Fuel services', 'Other investments', 'We mine ore. '.repeat(30)]);
  assert.match(d.opening.text, /^We mine ore/);
});

test('the newest annual filing before the day counts, later ones and other forms do not', () => {
  const subs = { filings: { recent: { form: ['10-K', '8-K', '10-K', '10-K/A'], filingDate: ['2026-12-19', '2026-05-01', '2025-02-01', '2026-03-01'],
    reportDate: ['2026-10-31', '', '2024-12-31', '2025-12-31'], accessionNumber: ['d', 'x', 'b', 'c'], primaryDocument: ['', '', '', ''] } } };
  assert.deepEqual(P.annualFilings(subs, '2026-12-19').map((f) => f.accn), ['c', 'b']);
});

test('the index page names instance and labels; a pack keeps its size', () => {
  const docs = P.parseIndex(fix('index.htm'));
  assert.ok(docs.some((d) => d.type === 'EX-101.LAB' && d.path.startsWith('/Archives/')));
  assert.ok(docs.some((d) => /XBRL INSTANCE/i.test(d.description) || d.type === 'EX-101.INS'));
  const rows = Array.from({ length: 60 }, (_, i) => ({ label: 'Line of business number ' + i, value: 1e9, share: 0.01 }));
  const fit = P.fitPack({ description: { text: 'We sell. '.repeat(400) }, segmentPart: { text: 'A segment. '.repeat(120) }, revenue: { segment: { rows: [...rows] }, product: { rows: [...rows] } } });
  assert.ok(JSON.stringify(fit).length <= 5000);
  assert.ok(fit.revenue.product.rowsLeftOut > 0);
});

// --- Detail of a second reading. Figures as printed in the annual reports named in each test, USD million. ---
const table = (...rows) => '<table>' + rows.map((r) => '<tr>' + r.map((c) => (c === null ? '<td/>' : '<td><div>' + c + '</div></td>')).join('') + '</tr>').join('') + '</table>';
const lines = (html) => P.htmlToLines(html, { wholeRows: true });

test('income statement: rows up to the first cost, every line with its years and group headings (American Express 2025)', () => {
  const html = '<p>Consolidated Statements of Income</p><p>92</p><h2>CONSOLIDATED STATEMENTS OF INCOME</h2>' + table(['Year Ended December 31 (Millions, except per share amounts)'], [null, '2025', '2024', '2023'],
    ['Discount revenue', '$37,401', '$35,192', null], ['Interest income'], ['Interest on loans<sup>1</sup>', '23,234', '21,095'], ['Deposits with banks', '901', '86'],
    ['Interest expense'], ['Deposits', '5,425', '5,695'], ['Long-term debt and other', '2,809', '2,557'], ['Total revenues net of interest expense', '72,229', '65,949'], ['Provisions for credit losses', '5,000', '4,000'], ['Net income', '10,000', '9,000']);
  assert.deepEqual(P.incomeRows(lines(html)), { state: 'ok', end: 'first-cost', rows: ['Year Ended December 31 (Millions, except per share amounts)', '· | 2025 | 2024 | 2023', 'Discount revenue | $37,401 | $35,192 | ·', 'Interest income', 'Interest on loans [note 1] | 23,234 | 21,095 | ·',
    'Deposits with banks | 901 | 86 | ·', 'Interest expense', 'Deposits | 5,425 | 5,695 | ·', 'Long-term debt and other | 2,809 | 2,557 | ·', 'Total revenues net of interest expense | 72,229 | 65,949 | ·'] });
});

test('income statement: a table of corrections, comprehensive income and a table of contents are not it (CrowdStrike 2026)', () => {
  const wrong = '<p>Consolidated Statements of Operations</p>' + table(['As previously reported', 'Adjustments', 'As revised'], ['Subscription cost of revenue', '242,374', '(1,014)', '241,360'])
    + '<p>Consolidated Statements of Comprehensive Income</p>' + table(['Net income', '1,010', '900'], ['Fees and other', '12', '13']);
  assert.equal(P.incomeRows(lines(wrong)).state, 'no-revenue-rows-found');
  const right = wrong + '<p>Consolidated Statements of Operations</p>' + table(['Revenue'], ['Subscription', '4,564,683', '3,761,480'], ['Total revenue', '4,812,005', '3,953,624'], ['Cost of revenue'], ['Subscription', '1,015,915', '834,578']);
  assert.deepEqual(P.incomeRows(lines(right)).rows, ['Revenue', 'Subscription | 4,564,683 | 3,761,480', 'Total revenue | 4,812,005 | 3,953,624']);
});

test('a cell with paragraphs stays in its row; an empty <td/> does not swallow the next one', () => {
  const html = '<p>before</p>' + table(['Other revenue', null, '647', '423']) + '<p>after</p>';
  assert.deepEqual(lines(html), ['before', '\uE7A0', 'Other revenue\u2003647\u2003423', '\uE7A1', 'after'], 'with a border line before and behind the table');
  assert.ok(!P.htmlToLines(html).some((l) => /647/.test(l))); // why the option exists: read as a page number and lost
});

// Everything a filer printed stays where it was printed; nothing is guessed, joined to another column or dropped (invented, review rounds 1 and 2).
const HEAD = '<h2>CONSOLIDATED STATEMENTS OF INCOME</h2>', income = (...r) => P.incomeRows(lines(HEAD + table(...r))).rows;
test('empty cells, dashes, percent columns and shared cells keep their column', () => {
  assert.deepEqual(income([null, '2025', '2024', '2023'], ['Fees', null, '100', '90'], ['Premiums', '—', '100', '90'], ['Interest income', '5', '200', '100'], ['Total revenues', null, '300', '270']),
    ['· | 2025 | 2024 | 2023', 'Fees | · | 100 | 90', 'Premiums | — | 100 | 90', 'Interest income | 5 | 200 | 100', 'Total revenues | · | 300 | 270']);
  assert.deepEqual(income([null, '2025', '%', '2024', '%'], ['Fees', '100', '25%', '90', '30%'], ['Total revenues', '400', '100%', '300', '100%'])[0], '· | 2025 | % | 2024 | %');
  assert.deepEqual(income([null, '2025', '%', '2024', '%'], ['Fees', '100', '25%', '90', '30%'])[1], 'Fees | 100 | 25% | 90 | 30%');
  // As filers build it: a year over three cells, "$" and ")" beside the amount, a total whose amount takes two of them, a label over two rows.
  const cell = (text, span = 1, more = '') => '<td colspan="' + span + '"' + more + '>' + text + '</td>', tr = (...c) => '<tr>' + c.join('') + '</tr>';
  const html = HEAD + '<table>' + tr(cell(''), cell('Year ended', 6)) + tr(cell(''), cell('2025', 3), cell('2024', 3)) + tr(cell('Fees'), cell('$'), cell('100'), cell(''), cell('$'), cell('(90'), cell(')'))
    + tr(cell('Premiums'), cell('70', 2), cell(''), cell(''), cell('60'), cell('')) + tr(cell('Sales', 1, ' rowspan="2"'), cell(''), cell('1'), cell(''), cell(''), cell('2'), cell('')) + tr(cell(''), cell('3'), cell(''), cell(''), cell('4'), cell('')) + '</table>';
  assert.deepEqual(P.incomeRows(lines(html)).rows, ['· | Year ended | ″', '· | 2025 | 2024', 'Fees | $100 | $(90)', 'Premiums | 70 | 60', 'Sales | 1 | 2', '^ | 3 | 4']);
});
test('raised marks, signs of their own cell and small amounts are not changed into other amounts', () => {
  assert.deepEqual(income(['Fees', '100<sup>1</sup>', '90'], ['Net sales', '(', '100', ')', '90'], ['Interest income', '100<span style="font-family:\'Arial\';position:relative;top:-2.8pt;vertical-align:baseline">(2)</span>', '7'], ['2<sup>nd</sup> brand', '1', '2']),
    ['Fees | 100 [note 1] | 90 | ·', 'Net sales | · | (100) | 90', 'Interest income | 100 [note 2] | 7 | ·', '2nd brand | 1 | 2 | ·']);
  assert.deepEqual(income(['Sales'], ['Fees', '5', '200', '100'], ['Other', '(1)', '300', '200']), ['Sales', 'Fees | 5 | 200 | 100', 'Other | (1) | 300 | 200']);
});
test('no row is passed over in silence', () => {
  assert.deepEqual(income(['1', 'Fees', '100', '90'], ['Level', '1', 'fees', '100', '90'], ['Fees', '2025', '2024'], ['Other fees', '100', 'n/a', '90'], ['Total revenues', '100', '.5', '8']),
    ['1 | Fees | 100 | 90 | ·', 'Level | 1 | fees | 100 | 90', 'Fees | 2025 | 2024 | · | ·', 'Other fees | 100 | n/a | 90 | ·', 'Total revenues | 100 | .5 | 8 | ·']);
  const long = income(['Fees', '100', '90'], ['Sales ' + 'of many goods '.repeat(40), '100', '90'], ['Total revenues', '200', '180']);
  assert.match(long[1], /^\[a row of \d+ characters left out: Sales of many goods/);
  assert.equal(long.length, 3);
  const many = income(['Total revenues', '1', '2'], ...Array.from({ length: 40 }, (_, i) => ['Fees ' + String.fromCharCode(65 + i % 26) + i, '100', '90']));
  assert.deepEqual([many.length, many.at(-1)], [31, '[more rows left out]']);
  assert.equal(P.incomeRows(lines(HEAD + table(['Revenue recognition', '72'], ['Fees', '73']))).state, 'no-revenue-rows-found', 'one number is a page of the contents');
  assert.equal(P.incomeRows(lines(HEAD + table(['15', 'Revenue recognition', '72'], ['16', 'Fees', '73']))).state, 'no-revenue-rows-found', 'a number of the note and a page');
  assert.deepEqual(income(['Total revenues', '100', '90'], ['Of which fees', 'n/a', 'n/a']), ['Total revenues | 100 | 90', 'Of which fees | n/a | n/a'], 'a last row without a number');
  assert.deepEqual(P.incomeRows(lines(table(['CONSOLIDATED STATEMENTS OF INCOME', '2025', '2024'], ['Total revenues', '100', '90']))).rows, ['CONSOLIDATED STATEMENTS OF INCOME | 2025 | 2024', 'Total revenues | 100 | 90'], 'the years beside the heading');
});
test('a table of goods ends at its total, needs three rows and says when it is cut', () => {
  const goods = (...r) => P.salesTables(lines('<p>Net sales by product category</p>' + table([null, '2025', '2024'], ...r))).tables;
  assert.deepEqual(goods(['Hardware', '60', '50'], ['Software', '40', '50'], ['Total', '100', '100'], ['Hardware income', '6', '5'], ['Software income', '4', '5'])[0].rows, ['· | 2025 | 2024', 'Hardware | 60 | 50', 'Software | 40 | 50', 'Total | 100 | 100', '[more rows left out]'], 'what follows the total is named');
  assert.equal(goods(['Hardware', '60', '50'], ['Total', '100', '100']), undefined);
  assert.equal(goods(['Hardware', '60'], ['Software', '40'], ['Total', '100']), undefined, 'a single number without a percent sign can be a page');
  assert.equal(goods(['Hardware', '60%'], ['Software', '40%'], ['Total', '100%'])[0].rows.length, 4);
  assert.equal(goods(...Array.from({ length: 20 }, (_, i) => ['Goods ' + i + 'x', '10', '9']))[0].rows.at(-1), '[more rows left out]');
});
test('the pack says what its marks mean', () => { for (const sign of ['· ', '″ ', '^ ', '¦ ', '[note 1] ', '[raised] ', '[next table] ', '[… left out] ']) assert.ok(P.detail(['Nothing here']).marks.includes(sign), sign); });

// Review round 3 (invented but for Walmart): each way in which an amount could change, vanish or lose its place.
test('a raised mark is recognised however the page writes it, and an amount is never taken for one', () => {
  const fees = (cell, more = '') => P.incomeRows(lines(more + HEAD + '<table><tr><td>Fees</td><td>' + cell + '</td><td>90</td></tr></table>')).rows[0];
  for (const cell of ["100<span style='vertical-align:super'>1</span>", '100<span style="vertical-align : super">1</span>', '100<font style="position:relative; top: -3px">(1)</font>', '100<span style="position:relative;bottom:3pt">1</span>', '100<a href="#n" style="vertical-align:4pt">1</a>', '<span>100<span style="vertical-align:text-top"><span>1</span></span></span>', '100<sup><a href="#n">1</a></sup>'])
    assert.equal(fees(cell), 'Fees | 100 [note 1] | 90', cell);
  assert.equal(fees('100<span class="a up">1</span>', '<style>.a{color:red} p.x, span.up { vertical-align: super }</style>'), 'Fees | 100 [note 1] | 90', 'by a class');
  assert.equal(fees('100<sup>(1)(2)</sup>'), 'Fees | 100 [note 1,2] | 90');
  assert.equal(fees('100<span class="small">1</span>'), 'Fees | 100¦1 | 90', 'nothing says that it is a note, so the two pieces stay apart');
  for (const cell of ['<span style="position:relative;top:-1pt">1,000</span>', '<span style="vertical-align:super">100</span>', '<span style="padding-bottom:2pt;position:relative;border-bottom:1pt solid">12</span>', '<span style="margin-top:-2pt">12</span>', '<span style="vertical-align:0pt">12</span>', '<span style="bottom:3pt">12</span>'])
    assert.ok(!/note/.test(fees(cell)), cell);
  assert.equal(lines(table(['Fees<sup>as restated</sup>', '100']))[1], 'Feesas restated\u2003100', 'words are no mark');
});
// Review round 4 (all invented).
test('two pieces stay two when the page writes their digits as character references', () => {
  const fees = (cell) => P.incomeRows(lines(HEAD + '<table><tr><td>Fees</td><td>' + cell + '</td><td>90</td></tr></table>')).rows[0];
  for (const cell of ['100<span>&#49;</span>', '10&#48;<span>1</span>', '10&#x30;<b><i>&#x31;</i></b>']) assert.equal(fees(cell), 'Fees | 100¦1 | 90', cell);
  assert.equal(fees('1&#48;0'), 'Fees | 100 | 90', 'one piece');
});
test('nothing of a table before its first row of amounts gets into the next one but its words, and the change is named', () => {
  const next = table([null, '2025', '2024'], ['Sales', '100', '90'], ['Total revenues', '100', '90']), rows = ['· | 2025 | 2024', 'Sales | 100 | 90', 'Total revenues | 100 | 90'], after = (first) => P.incomeRows(lines(HEAD + first + next)).rows;
  assert.deepEqual(after(table(['Fees', '80'])), ['[next table]', ...rows]);
  assert.deepEqual(after(table([null, '2023', '2022'])), ['[next table]', ...rows], 'years of another table');
  assert.deepEqual(after(table(['80'])), ['[next table]', ...rows], 'an amount without a column');
  assert.deepEqual(after(table(['(In millions)']) + table(['Unaudited'])), ['(In millions)', '[next table]', 'Unaudited', '[next table]', ...rows]);
  assert.deepEqual(after(table(['Statements of Operations', 'Some Company'], ['(In thousands)', 'and Subsidiaries'], ['Fees', '—'])), ['Statements of Operations | Some Company', '(In thousands) | and Subsidiaries', '[next table]', ...rows], 'words in two columns, as SEI prints them');
  assert.deepEqual(after(table(['Years ended December 31, 2023'], ['Restated', 'Dec 31, 2023'])), ['Years ended December 31, 2023', '[next table]', ...rows], 'a sentence with a year stays, a year in a column does not');
  assert.deepEqual(after('<p>(In millions)</p>'), ['(In millions)', ...rows], 'a paragraph is no table');
  const inside = P.incomeRows(lines(table(['CONSOLIDATED STATEMENTS OF INCOME'], ['Fees', '80']) + next)).rows;
  assert.deepEqual(inside, ['CONSOLIDATED STATEMENTS OF INCOME', '[next table]', ...rows], 'the heading in a table of its own');
});
test('a cell reaches down as far as the page says, and never out of its group of rows', () => {
  const tr = (...c) => '<tr>' + c.join('') + '</tr>', td = (t, more = '') => '<td' + more + '>' + t + '</td>', rows = (body) => P.incomeRows(lines(HEAD + '<table>' + tr(td(''), td('2025'), td('2024')) + body + '</table>')).rows.slice(1);
  const fees = (n) => tr(td('Fees'), td('100', ' rowspan="' + n + '"'), td('90')), service = tr(td('Service'), td('80')), sales = tr(td('Sales'), td('50'), td('40'));
  assert.deepEqual(rows('<tbody>' + fees(0) + service + '</tbody><tbody>' + sales + '</tbody>'), ['Fees | 100 | 90', 'Service | ^ | 80', 'Sales | 50 | 40'], 'to the end of the group');
  assert.deepEqual(rows('<tbody>' + fees(3) + service + '</tbody><tbody>' + sales + '</tbody>'), ['Fees | 100 | 90', 'Service | ^ | 80', 'Sales | 50 | 40'], 'not into the next group');
  assert.deepEqual(rows(fees('x') + sales), ['Fees | 100 | 90', 'Sales | 50 | 40']);
  const long = lines('<table>' + fees(120) + service.repeat(119) + sales + '</table>');
  assert.deepEqual([long[119], long[120], long[121]], ['Service\u2003^\u200380', 'Service\u2003^\u200380', 'Sales\u200350\u200340'], 'more than a hundred rows');
});
test('a mark counts as raised only where the page leaves no doubt', () => {
  const fees = (cell, css = '') => P.incomeRows(lines('<style>' + css + '</style>' + HEAD + '<table><tr><td>Fees</td><td>' + cell + '</td><td>90</td></tr></table>')).rows[0], up = 'vertical-align:super', base = 'vertical-align:baseline';
  assert.equal(fees('<span class="n">12</span>', '.n{' + up + '}.n{' + base + '}'), 'Fees | 12 | 90', 'two rules that differ');
  assert.equal(fees('100<span class="n m">1</span>', '.n{' + up + '}.m{' + base + '}'), 'Fees | 100¦1 | 90', 'kept apart all the same');
  assert.equal(fees('100<span style="bottom:3pt">1</span>'), 'Fees | 100¦1 | 90', 'without a position the page does not move it');
  assert.equal(fees('<span class="n" style="' + base + '">12</span>', '.n{' + up + '}'), 'Fees | 12 | 90', 'its own style decides');
  assert.equal(fees('100<span class="n" style="' + base + ';' + up + '">1</span>', '.n{' + base + '}'), 'Fees | 100 [note 1] | 90', 'the last word of its own style');
  for (const cell of ['<span style="position:relative;top:-1pt">12</span>', '$<sup>12</sup>', '(<sup>12</sup>)']) assert.match(fees(cell), /^Fees \| [$(]*12 \[raised\]\)? \| 90$/, cell);
  assert.equal(lines(table(['Fees', '<sup>(1)</sup>', '90']))[1], 'Fees\u2003[note 1]\u200390', 'in brackets it is a note');
});
test('a table inside a table: a frame is looked into, beside amounts of its own it is left out and named', () => {
  const inner = '<table><tr><td>Fees</td><td>100</td><td>90</td></tr><tr><td>Total revenues</td><td>300</td><td>270</td></tr></table>', frame = (more) => lines(HEAD + '<table><tr><td>' + inner + '</td>' + more + '</tr></table><p>after</p>');
  assert.deepEqual(P.incomeRows(frame('<td>In millions</td>')).rows, ['Fees | 100 | 90', 'Total revenues | 300 | 270']);
  assert.deepEqual(frame('<td>90</td>').slice(1), ['[a table left out: it could not be copied whole]', 'after']);
  assert.deepEqual(lines('<table><tr><td>Fees</td><td><table><tr><td>100</td></tr></table></td><td>90</td></tr></table>'), ['[a table left out: it could not be copied whole]']);
});
test('a table whose digits do not all arrive is left out and named; one that is never closed gives no rows', () => {
  assert.deepEqual(lines('<table><td>Fees</td><td>5</td><tr><td>Sales</td><td>100</td></tr></table>'), ['[a table left out: it could not be copied whole]'], 'cells before the first row');
  assert.deepEqual(lines('<table><caption>In millions of 2025</caption><tr><td>Sales</td><td>100</td></tr></table>'), ['[a table left out: it could not be copied whole]']);
  assert.equal(P.incomeRows(lines(HEAD + '<table><tr><td>Fees</td><td>100</td><td>90</td></tr>')).state, 'no-revenue-rows-found');
});
test('a row with one amount and an amount over two rows keep their place', () => {
  const td = (text, more = '') => '<td' + more + '>' + text + '</td>', tr = (...c) => '<tr>' + c.join('') + '</tr>', years = tr(td(''), td('2025'), td('2024')), rows = (...r) => P.incomeRows(lines(HEAD + '<table>' + years + r.join('') + '</table>')).rows;
  assert.deepEqual(rows(tr(td('Fees', ' rowspan="2"'), td('100'), td('90')), tr(td(''), td('80')), tr(td('Total revenues'), td('100'), td('170'))), ['· | 2025 | 2024', 'Fees | 100 | 90', '^ | · | 80', 'Total revenues | 100 | 170']);
  assert.deepEqual(rows(tr(td('Fees'), td(''), td('80')), tr(td(''), td(''), td('7')), tr(td('Sales'), td('1'), td('2'))).slice(1), ['Fees | · | 80', '· | · | 7', 'Sales | 1 | 2']);
  assert.deepEqual(rows(tr(td('Fees'), td('100', " rowspan='2'"), td('90')), tr(td('Service'), td('80'))), ['· | 2025 | 2024', 'Fees | 100 | 90', 'Service | ^ | 80']);
  assert.deepEqual(rows(tr(td('Fees'), td('100', ' rowspan="2" colspan="2"')), tr(td('Service')), tr(td('Sales'), td('1'), td('2'))).slice(1), ['Fees | 100 | ″', 'Service | ^ | ″', 'Sales | 1 | 2']);
});
test('an empty cell over two rows is empty, a table of single numbers keeps them, one open table does not spoil the next', () => {
  assert.deepEqual(lines('<table><tr><td>Fees</td><td rowspan="2"></td><td>90</td><td>80</td></tr><tr><td>Sales</td><td>7</td><td>6</td></tr><tr><td>Other</td><td>5</td><td>4</td><td>3</td></tr></table>').slice(1, 3), ['Fees\u2003·\u200390\u200380', 'Sales\u2003·\u20037\u20036']);
  assert.deepEqual(lines('<p>7</p>' + table(['100'], ['90']) + '<p>8</p>'), ['\uE7A0', '100', '90', '\uE7A1'], 'page numbers go, amounts stay');
  assert.deepEqual(lines('<table><tr><td>open</td></tr>' + table(['Fees', '100', '90'])).slice(1), ['\uE7A0', 'Fees\u2003100\u200390', '\uE7A1']);
});
test('a heading reaches only to the table right below it, and a table is read to its end', () => {
  const text = (n) => Array.from({ length: n }, (_, i) => '<p>Some words ' + 'x'.repeat(i + 1) + '</p>').join(''), t = table(['Total revenues', '300', '270'], ...Array.from({ length: 9 }, (_, i) => ['Group ' + 'x'.repeat(i + 1)]), ['Fees', '100', '90']);
  assert.equal(P.incomeRows(lines(HEAD + text(9) + t)).state, 'no-revenue-rows-found');
  assert.equal(P.incomeRows(lines(HEAD + t)).rows.length, 11);
  assert.deepEqual(P.incomeRows(lines(HEAD + '<p>' + 'Long words before the table. '.repeat(8) + '</p><p>In millions</p>' + table(['Total revenues', '300', '270']))).rows, ['In millions', 'Total revenues | 300 | 270']);
  const goods = '<p>Net sales by product category</p>' + table(['Hardware', '60', '50'], ['Software', '30', '40'], ['Total', '90', '90']);
  assert.equal(P.salesTables(lines(goods + goods)).tables.length, 1, 'printed twice, given once');
  const says = 'The Company sells goods and services to customers in many countries and has done so for a long time.';
  assert.equal(P.natureOfBusiness(['NATURE OF BUSINESS', '\uE7A0', says, '\uE7A1', 'Consolidation']).text, says);
});
test('text without a closing tag before a table does not hide its border; a combined statement and a long title are found (Entegris, GE Vernova, Suburban Propane)', () => {
  const years = ['In millions', 'Year ended December 31, 2025 and other words that make this line a long one', 'Year ended December 31, 2024 and other words'], t = table(['CONSOLIDATED STATEMENTS OF OPERATIONS'], years, ['Net sales', '3,196.6', '3,241.2'], ['Cost of sales', '1', '2']);
  assert.deepEqual(P.incomeRows(lines('<div><span>See the notes.</span>' + t + '</div>')).rows, ['CONSOLIDATED STATEMENTS OF OPERATIONS', years.join(' | '), 'Net sales | 3,196.6 | 3,241.2']);
  assert.equal(P.incomeRows(lines('<h2>CONSOLIDATED AND COMBINED STATEMENT OF INCOME (LOSS)</h2>' + table(['Total revenues', '38,068', '34,935']))).state, 'ok');
  const long = '<p>The following table disaggregates revenue for each customer type. ' + 'It says more about the segments of the firm. '.repeat(10) + '</p>', goods = table(['Residential', '761', '766'], ['Commercial', '395', '404'], ['Total revenues', '1,156', '1,170']);
  assert.deepEqual([P.salesTables(lines(long + goods)).state, P.salesTables(lines(long + '<p>Other words.</p>' + goods)).state], ['ok', 'no-table-by-goods-found']);
});
test('rows never come from two tables, and the end says why it is one', () => {
  const T1 = table([null, '2025', '2024'], ['Fees', '100', '90'], ['Total revenues', '300', '270']), T2 = '<p>Balance sheet</p>' + table(['Cash', '5', '6'], ['Fees receivable', '7', '8']), read = P.incomeRows(lines(HEAD + T1 + T2));
  assert.deepEqual([read.end, read.rows.at(-1)], ['end-of-table', 'Total revenues | 300 | 270']);
  const goods = P.salesTables(lines('<p>Net sales by product category</p>' + table([null, '2025', '2024'], ['Hardware', '60', '50'], ['Software', '30', '40'], ['Accessories', '10', '10'], ['Other businesses'], ['Additional services'], ['Insurance', '900', '900'], ['Total', '1,000', '1,000']))).tables[0];
  assert.deepEqual([goods.end, goods.rows.slice(-3)], ['end-of-table', ['Additional services', 'Insurance | 900 | 900', 'Total | 1,000 | 1,000']]);
  const cut = P.salesTables(lines('<p>Net sales by product category</p>' + table(['Hardware', '60', '50'], ['Software', '30', '40'], ['Accessories', '10', '10'], ['Net sales by service type'], ['Insurance', '900', '900']))).tables[0];
  assert.deepEqual([cut.end, cut.rows.at(-1)], ['more-rows-left-out', '[more rows left out]']);
});
test('the unit above the title inside a table belongs to its rows (Walmart fiscal 2026)', () => {
  const goods = ['Grocery', '$64,706', '$61,253', '$57,565'], more = [['Fuel and other', '11,570', '12,960', '13,707'], ['General merchandise', '11,549', '11,215', '10,947'], ['Health and wellness', '5,190', '4,810', '3,960'], ['Total', '$93,015', '$90,238', '$86,179']];
  const t = P.salesTables(lines(table(['(Amounts in millions)', 'Fiscal Years Ended January 31,'], ["Sam's Club U.S. net sales by merchandise category", '2026', '2025', '2024'], goods, ...more))).tables[0];
  assert.deepEqual(t.rows.slice(0, 3), ['(Amounts in millions) | Fiscal Years Ended January 31, | · | ·', "Sam's Club U.S. net sales by merchandise category | 2026 | 2025 | 2024", 'Grocery | $64,706 | $61,253 | $57,565']);
  assert.match(t.title, /^Sam's Club/);
});

test('goods groups: the title next to the table counts, regions and tax tables do not (Walmart fiscal 2026)', () => {
  const html = '<p>Disaggregated Revenues</p><p>The following tables show our net sales by merchandise category.</p>' + table(['Walmart U.S. net sales by merchandise category', '2026', '2025'], ['Grocery', '$285,482', '$276,003'], ['General merchandise', '115,060', '113,921'], ['Health and wellness', '69,547', '62,092'], ['Total', '$482,975', '$462,415'])
    + '<p>Net sales by geographic region and product</p>' + table(['Europe', '1,000', '900'], ['Asia', '1,000', '900'], ['Total', '2,000', '1,800'])
    + '<p>Taxes on sales by type</p>' + table(['Federal', '1,000', '900'], ['State', '1,000', '900'], ['Total', '2,000', '1,800']);
  const r = P.salesTables(lines(html));
  assert.equal(r.tables.length, 1);
  assert.match(r.tables[0].title, /^Walmart U\.S\. net sales by merchandise category/);
  assert.deepEqual(r.tables[0].rows, ['Walmart U.S. net sales by merchandise category | 2026 | 2025', 'Grocery | $285,482 | $276,003', 'General merchandise | 115,060 | 113,921', 'Health and wellness | 69,547 | 62,092', 'Total | $482,975 | $462,415']);
  assert.equal(P.salesTables(['Nothing here']).state, 'no-table-by-goods-found');
});

test('nature of the business: what the company is or does, never how a section is to be read (McDonald\'s, Intel 2025)', () => {
  const says = 'The Company franchises and operates McDonald’s restaurants in the global restaurant industry. All restaurants are either owned and operated by the Company or by franchisees.';
  assert.deepEqual(P.natureOfBusiness(['NATURE OF BUSINESS', says, 'Consolidation']), { state: 'ok', text: says });
  assert.match(P.natureOfBusiness(['Overview', 'We are a global designer and manufacturer of semiconductor products. The CPUs that we design are used in computing.']).text, /^We are a global designer/);
  for (const other of ['This discussion should be read in conjunction with our Consolidated Financial Statements and the accompanying notes that we provide.', 'Throughout this Item 7, we discuss segment operating income, comparable store sales and other measures that we use.',
    'The Company competes primarily on the basis of technology innovation, product quality, price, customer service and delivery time.']) assert.equal(P.natureOfBusiness(['Overview', other, 'Next']).state, 'no-such-heading-found', other);
});

test('the detail is an option: without it the script asks for the same pack and the same size as before', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'sic-reading-packs.js'), 'utf8');
  assert.match(src, /withDetail \? \{ detail: /);
  assert.match(src, /withDetail \? 8000 : 5000/);
  const fit = P.fitPack({ description: { text: 'We sell. '.repeat(900) }, detail: { income: { state: 'ok', rows: ['Net sales 1 | 2'] } } }, 3000);
  assert.deepEqual(fit.detail.income.rows, ['Net sales 1 | 2']);
  assert.equal(fit.description.cut, true);
});

test('a pack carries no vendor word: the script reads only the SEC title of the code map', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'sic-reading-packs.js'), 'utf8');
  assert.doesNotMatch(src, /snapshot|meta\.(sector|industry)|\bu\.(s|b)\b(?! &&)/);
  assert.match(src, /titles\[[^\]]*\]\?\.title/);
});
