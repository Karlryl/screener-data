'use strict';
// tests/sec-foreign-sets.test.js: reads the statements of foreign filers out of an archive in the layout of SEC's data sets (W17, shadow).
// Figures of Atour 0001104659-26-044551; the rows of the archive are written here in SEC's columns, with rows added that must not come through.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { readForeignSet } = require('../scripts/sec-foreign-sets.js');

/** A zip archive with deflated files, as SEC publishes them. */
function zip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), data = zlib.deflateRawSync(raw), n = Buffer.from(name), local = Buffer.alloc(30), d = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(n.length, 26);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(8, 10); d.writeUInt32LE(data.length, 20); d.writeUInt32LE(raw.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(at, 42);
    parts.push(local, n, data); dir.push(d, n); at += 30 + n.length + data.length;
  }
  const list = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}
const table = (head, ...rows) => [head, ...rows].map((r) => r.join('\t')).join('\n') + '\n';
const A = '0001104659-26-044551', REV = 'RevenueFromContractWithCustomerExcludingAssessedTax', G = 'us-gaap/2025';
const files = {
  'sub.txt': table(['adsh', 'cik', 'form', 'filed', 'period', 'fye'], [A, '1853717', '20-F', '20260417', '20251231', '1231'], ['a-2', '1853717', '10-K', '20260417', '20251231', '1231'], ['b-1', '7', '20-F', '20260417', '20251231', '1231']),
  'pre.txt': table(['adsh', 'report', 'line', 'stmt', 'inpth', 'tag', 'version', 'plabel', 'negating'], [A, '4', '9', 'IS', '0', 'NetIncomeLoss', G, 'Net income attributable to the Company', '0'], [A, '4', '2', 'IS', '0', REV, G, 'Net revenues', '0'],
    [A, '4', '5', 'IS', '0', 'CostsAndExpenses', G, 'Total operating costs and expenses', '1'], [A, '4', '6', 'IS', '0', 'OwnLine', A, 'Own line', '0'], [A, '5', '1', 'IS', '1', REV, G, 'In brackets', '0'], [A, '6', '1', 'EQ', '0', REV, G, 'Equity page', '0'],
    [A, '7', '1', 'UN', '0', REV, G, 'Not classified', '0'], ['a-2', '4', '1', 'IS', '0', REV, G, 'US form', '0'], ['b-1', '4', '1', 'IS', '0', REV, G, 'Other firm', '0']),
  'num.txt': table(['adsh', 'tag', 'version', 'ddate', 'qtrs', 'uom', 'segments', 'coreg', 'value'], [A, REV, G, '20251231', '4', 'CNY', '', '', '9790159000'], [A, REV, G, '20251231', '4', 'USD', '', '', '1399974000'], [A, REV, G, '20241231', '4', 'CNY', '', '', '7247932000'],
    [A, REV, G, '20251231', '4', 'CNY', 'ProductOrService=Hotels;', '', '5'], [A, REV, G, '20251231', '4', 'CNY', '', 'Sub', '6'], [A, REV, G, '20231231', '4', 'CNY', '', '', ''], [A, REV, G, '20251231', '4', 'shares', '', '', '7'],
    [A, 'CostsAndExpenses', G, '20251231', '4', 'CNY', '', '', '7667571000'], [A, 'OwnLine', A, '20251231', '2', 'CNY', '', '', '1'], [A, 'OwnLine', A, '20251231', '0', 'CNY', '', '', '2'], [A, 'NetIncomeLoss', G, '20251231', '4', 'CNY', '', '', '1620992000'], [A, 'NetIncomeLoss', G, '20251231', '4', 'CNY', '', '', '1620992001']),
};

test('each figure keeps its currency, length and filed sign; no part of the firm, page in brackets, US form or other filer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-foreign-')), file = path.join(dir, '2026q2.zip');
  let got; try { fs.writeFileSync(file, zip(files)); got = await readForeignSet(file, new Set([1853717])); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const revenue = [['2025-12-31', 12, 'CNY', 9790159000], ['2025-12-31', 12, 'USD', 1399974000], ['2024-12-31', 12, 'CNY', 7247932000]];
  assert.deepEqual(got, { '0001853717': { [A]: { form: '20-F', filed: '2026-04-17', period: '2025-12-31', fye: '1231', statements: [
    { kind: 'income', report: 4, rows: [{ concept: 'us-gaap:' + REV, label: 'Net revenues', cells: revenue },
      { concept: 'us-gaap:CostsAndExpenses', label: 'Total operating costs and expenses', cells: [['2025-12-31', 12, 'CNY', 7667571000]] },
      { concept: 'own:OwnLine', label: 'Own line', cells: [['2025-12-31', 6, 'CNY', 1], ['2025-12-31', 0, 'CNY', 2]] },
      { concept: 'us-gaap:NetIncomeLoss', label: 'Net income attributable to the Company', cells: [['2025-12-31', 12, 'CNY', 1620992000], ['2025-12-31', 12, 'CNY', 1620992001]] }] },
    { kind: 'unclassified', report: 7, rows: [{ concept: 'us-gaap:' + REV, label: 'Not classified', cells: revenue }] }] } } });
});
