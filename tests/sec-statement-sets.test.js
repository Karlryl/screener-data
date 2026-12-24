'use strict';
// tests/sec-statement-sets.test.js: reads the printed statements out of an archive in the layout of SEC's data sets (W17, shadow).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { readSet } = require('../scripts/sec-statement-sets.js');

/** A zip archive with deflated files, as SEC publishes them. */
function zip(files, cut = 0) {
  const parts = [], dir = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), data = zlib.deflateRawSync(raw), n = Buffer.from(name), local = Buffer.alloc(30), d = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(n.length, 26);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(8, 10); d.writeUInt32LE(data.length, 20); d.writeUInt32LE(raw.length + cut, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(at, 42);
    parts.push(local, n, data); dir.push(d, n); at += 30 + n.length + data.length;
  }
  const list = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}
const table = (head, ...rows) => [head, ...rows].map((r) => r.join('\t')).join('\n') + '\n';
const files = {
  'sub.txt': table(['adsh', 'cik', 'form'], ['a-1', '320193', '10-Q'], ['a-2', '320193', '8-K'], ['b-1', '7', '10-K']),
  'pre.txt': table(['adsh', 'report', 'line', 'stmt', 'inpth', 'tag', 'version', 'plabel', 'negating'], ['a-1', '4', '2', 'CF', '0', 'PaymentsToAcquirePropertyPlantAndEquipment', 'us-gaap/2026', 'Capital expenditures', '1'], ['a-1', '4', '1', 'CF', '0', 'Own', 'a-1', 'Own line', '0'],
    ['a-1', '2', '1', 'IS', '0', 'Revenues', 'us-gaap/2026', 'Total revenue – net', '0'], ['a-1', '3', '1', 'IS', '1', 'Revenues', 'us-gaap/2026', 'In brackets', '0'], ['a-1', '5', '1', 'EQ', '0', 'Revenues', 'us-gaap/2026', 'Equity page', '0'], ['b-1', '2', '1', 'IS', '0', 'Revenues', 'us-gaap/2026', 'Other firm', '0']),
  'num.txt': table(['adsh', 'tag', 'version', 'ddate', 'qtrs', 'uom', 'segments', 'coreg', 'value'], ['a-1', 'Revenues', 'us-gaap/2026', '20260930', '1', 'USD', '', '', '500'], ['a-1', 'Revenues', 'us-gaap/2026', '20260930', '1', 'USD', 'Segment=A;', '', '300'], ['a-1', 'Revenues', 'us-gaap/2026', '20260930', '1', 'USD', '', 'Sub', '200'],
    ['a-1', 'Revenues', 'us-gaap/2026', '20250930', '1', 'USD', '', '', ''], ['a-1', 'PaymentsToAcquirePropertyPlantAndEquipment', 'us-gaap/2026', '20260930', '3', 'USD', '', '', '70'], ['a-1', 'Own', 'a-1', '20260930', '3', 'USD', '', '', '9'], ['a-1', 'Own', 'a-1', '20260930', '3', 'USD', '', '', '8']),
};
const inFile = async (bytes, use) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-sets-')), file = path.join(dir, '2026q3.zip'); try { fs.writeFileSync(file, bytes); return await use(file); } finally { fs.rmSync(dir, { recursive: true, force: true }); } };

test('statements of our filers in printed order and with the printed sign; no segment, co-registrant or parenthetical page', async () => {
  const firms = await inFile(zip(files), (f) => readSet(f, new Set([320193])));
  assert.deepEqual([...firms.keys()], ['0000320193']);
  assert.deepEqual(firms.get('0000320193'), { 'a-1': [
    { kind: 'income', report: 2, rows: [{ concept: 'us-gaap:Revenues', label: 'Total revenue – net', values: { '202609|3': 500 } }] },
    { kind: 'cash', report: 4, rows: [{ concept: 'own:Own', label: 'Own line', values: { '202609|9': null } }, { concept: 'us-gaap:PaymentsToAcquirePropertyPlantAndEquipment', label: 'Capital expenditures', values: { '202609|9': -70 } }] }] }, 'two figures for one row are no figure');
});
test('an archive that is cut short or lacks a file is an error, never a shorter list', async () => {
  await assert.rejects(inFile(zip(files, 5), (f) => readSet(f, new Set([320193]))), /cut short/);
  await assert.rejects(inFile(zip({ 'sub.txt': files['sub.txt'] }), (f) => readSet(f, new Set([320193]))), /pre\.txt missing/);
});
