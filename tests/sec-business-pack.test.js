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

test('a pack carries no vendor word: the script reads only the SEC title of the code map', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'sic-reading-packs.js'), 'utf8');
  assert.doesNotMatch(src, /snapshot|meta\.(sector|industry)|\bu\.(s|b)\b(?! &&)/);
  assert.match(src, /titles\[[^\]]*\]\?\.title/);
});
