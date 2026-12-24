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

test('income statement: rows up to the first cost, group headings kept, footnote marks are no amounts (American Express, Morgan Stanley 2025)', () => {
  const html = '<p>Consolidated Statements of Income</p><p>92</p><h2>CONSOLIDATED STATEMENTS OF INCOME</h2>' + table(['Year Ended December 31 (Millions, except per share amounts)'], ['2025', '2024', '2023'],
    ['Discount revenue', '$', '37,401', '$', '35,192', null], ['Interest income'], ['Interest on loans1', '23,234', '21,095'], ['Deposits with banks', '901', '86'],
    ['Interest expense'], ['Deposits', '5,425', '5,695'], ['Total revenues net of interest expense', '72,229', '65,949'], ['Provisions for credit losses', '5,000', '4,000'], ['Net income', '10,000', '9,000']);
  assert.deepEqual(P.incomeRows(lines(html)), { state: 'ok', rows: ['Discount revenue 37,401 | 35,192', '[Interest income] Interest on loans 23,234 | 21,095', 'Deposits with banks 901 | 86',
    '[Interest expense] Deposits 5,425 | 5,695', 'Total revenues net of interest expense 72,229 | 65,949'] });
});

test('income statement: a table of corrections, comprehensive income and a table of contents are not it (CrowdStrike 2026)', () => {
  const wrong = '<p>Consolidated Statements of Operations</p>' + table(['As previously reported', 'Adjustments', 'As revised'], ['Subscription cost of revenue', '242,374', '(1,014)', '241,360'])
    + '<p>Consolidated Statements of Comprehensive Income</p>' + table(['Net income', '1,010', '900'], ['Fees and other', '12', '13']);
  assert.equal(P.incomeRows(lines(wrong)).state, 'no-revenue-rows-found');
  const right = wrong + '<p>Consolidated Statements of Operations</p>' + table(['Revenue'], ['Subscription', '4,564,683', '3,761,480'], ['Total revenue', '4,812,005', '3,953,624'], ['Cost of revenue'], ['Subscription', '1,015,915', '834,578']);
  assert.deepEqual(P.incomeRows(lines(right)).rows, ['[Revenue] Subscription 4,564,683 | 3,761,480', 'Total revenue 4,812,005 | 3,953,624']);
});

test('a cell with paragraphs stays in its row; an empty <td/> does not swallow the next one', () => {
  const html = '<p>before</p>' + table(['Other revenue', null, '647', '423']) + '<p>after</p>';
  assert.deepEqual(lines(html), ['before', 'Other revenue\u2003647\u2003423', 'after']);
  assert.ok(!P.htmlToLines(html).some((l) => /647/.test(l))); // why the option exists: read as a page number and lost
});

test('a dash keeps its year, the mark of a note is no amount, and a row with an empty cell says that its years are not clear (invented, review round 1)', () => {
  const rows = (...r) => P.incomeRows(lines('<h2>CONSOLIDATED STATEMENTS OF INCOME</h2>' + table(['', '2025', '2024', '2023'], ...r, ['Total revenues', '1,200', '1,100', '1,000']))).rows;
  assert.deepEqual(rows(['Fees', '100', '—', '90'], ['Premiums', '—', '100', '90'], ['Interest income', '$', '(', '5', ')', '$', '7', '8']), ['Fees 100 | —', 'Premiums — | 100', 'Interest income 5 | 7', 'Total revenues 1,200 | 1,100']);
  assert.deepEqual(rows(['Fees (1)', '200', '100', '50'], ['Other fees', '(1)', '300', '200', '100'], ['Sales2', '4', '900', '800', '—'], ['Loss on sales', '(1,014', ')', '(20)', '3']), ['Fees 200 | 100', 'Other fees 300 | 200', 'Sales 900 | 800', 'Loss on sales (1,014) | (20)', 'Total revenues 1,200 | 1,100']);
  assert.deepEqual(rows(['Fees', '(1)', '2', '3', '4'], ['Premiums', '90', null, '80']), ['Fees (1) | 2 | 3 | 4 [years not clear]', 'Premiums 90 | 80 [years not clear]', 'Total revenues 1,200 | 1,100 | 1,000 [years not clear]']);
});

test('goods groups: the title next to the table counts, regions and tax tables do not (Walmart fiscal 2026)', () => {
  const html = '<p>Disaggregated Revenues</p><p>The following tables show our net sales by merchandise category.</p>' + table(['Walmart U.S. net sales by merchandise category', '2026', '2025'], ['Grocery', '$285,482', '$276,003'], ['General merchandise', '115,060', '113,921'], ['Health and wellness', '69,547', '62,092'], ['Total', '$482,975', '$462,415'])
    + '<p>Net sales by geographic region and product</p>' + table(['Europe', '1,000', '900'], ['Asia', '1,000', '900'], ['Total', '2,000', '1,800'])
    + '<p>Taxes on sales by type</p>' + table(['Federal', '1,000', '900'], ['State', '1,000', '900'], ['Total', '2,000', '1,800']);
  const r = P.salesTables(lines(html));
  assert.equal(r.tables.length, 1);
  assert.match(r.tables[0].title, /^Walmart U\.S\. net sales by merchandise category/);
  assert.deepEqual(r.tables[0].rows, ['Grocery 285,482 | 276,003', 'General merchandise 115,060 | 113,921', 'Health and wellness 69,547 | 62,092', 'Total 482,975 | 462,415']);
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
