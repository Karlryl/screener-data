'use strict';
/**
 * scripts/sec-statement-sets.js: cuts the printed statements of our filers out of SEC's quarterly Financial Statement Data Sets (W17, shadow).
 *
 * SEC publishes for every quarter one archive with the rows each filing prints (pre.txt) and their figures (num.txt). They hold every
 * 10-Q and 10-K up to the last closed quarter; the filings since then are read from their pages (scripts/sec-statement-fetch.js).
 * Kept are income statement, cash flow statement and balance sheet, without parenthetical pages, segments and co-registrants.
 *
 *   node scripts/sec-statement-sets.js --zips <dir with 2026q3.zip ...> --ciks <ciks.json> --out <dir>
 *
 * Output: <out>/<cik>/<2026q3>.json.gz, { accn: [{ kind, report, rows: [{ concept, label, values: { "202609|3": number } }] }] }. An archive that
 * was cut before is not read again.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { writeFileAtomic } = require('../lib/atomic-write.js');

const KINDS = { IS: 'income', CI: 'comprehensive', CF: 'cash', BS: 'balance' };

/** The files of a zip archive: name -> where its deflated bytes stand. */
function entries(file) {
  const fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size, tail = Buffer.alloc(Math.min(size, 65557)), out = new Map();
  try {
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    if (end < 0) throw new Error('[sec-sets] no zip directory in ' + path.basename(file));
    const dir = Buffer.alloc(tail.readUInt32LE(end + 12));
    fs.readSync(fd, dir, 0, dir.length, tail.readUInt32LE(end + 16));
    for (let p = 0; p + 46 <= dir.length && dir.readUInt32LE(p) === 0x02014b50;) {
      const n = dir.readUInt16LE(p + 28), at = dir.readUInt32LE(p + 42), local = Buffer.alloc(30);
      fs.readSync(fd, local, 0, 30, at);
      const from = at + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
      out.set(dir.toString('utf8', p + 46, p + 46 + n), { from, to: from + dir.readUInt32LE(p + 20) - 1, size: dir.readUInt32LE(p + 24), method: dir.readUInt16LE(p + 10) });
      p += 46 + n + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
    }
  } finally { fs.closeSync(fd); }
  return out;
}

/** Calls `row` with the cells of every line of a tab-separated file inside the archive; a cut file is an error. */
async function eachRow(file, name, row) {
  const e = entries(file).get(name);
  if (!e || e.method !== 8) throw new Error('[sec-sets] ' + name + ' missing in ' + path.basename(file));
  let rest = '', head = null, bytes = 0;
  const decoder = new (require('node:string_decoder').StringDecoder)('utf8');
  const take = (lines) => { for (const l of lines) { const c = (l.endsWith('\r') ? l.slice(0, -1) : l).split('\t'); if (!head) head = Object.fromEntries(c.map((n, i) => [n, i])); else if (l) row(c, head); } };
  for await (const chunk of fs.createReadStream(file, { start: e.from, end: e.to }).pipe(zlib.createInflateRaw())) {
    bytes += chunk.length;
    const lines = (rest + decoder.write(chunk)).split('\n');
    rest = lines.pop(); take(lines);
  }
  if (rest) take([rest]);
  if (bytes !== e.size) throw new Error('[sec-sets] ' + name + ' is cut short in ' + path.basename(file));
}

/**
 * The printed statements of one archive for the given filers.
 * @param {string} file Archive of one quarter. @param {Set<number>} ciks Filers to keep.
 * @returns {Promise<Map<string, Object<string, object[]>>>} CIK (ten digits) -> accn -> statements in printed order, figures with the printed sign.
 */
async function readSet(file, ciks) {
  const filings = new Map(), firms = new Map();
  await eachRow(file, 'sub.txt', (c, h) => { if (ciks.has(Number(c[h.cik])) && /^10-(Q|K|KT)(\/A)?$/.test(c[h.form])) filings.set(c[h.adsh], { cik: c[h.cik].padStart(10, '0'), reports: new Map(), tags: new Map() }); });
  await eachRow(file, 'pre.txt', (c, h) => {
    const f = filings.get(c[h.adsh]), kind = KINDS[c[h.stmt]];
    if (!f || !kind || c[h.inpth] === '1') return;
    const version = c[h.version], row = { line: Number(c[h.line]), concept: (version === c[h.adsh] ? 'own' : version.split('/')[0]) + ':' + c[h.tag], label: c[h.plabel], negating: c[h.negating] === '1', values: {} };
    const report = f.reports.get(c[h.report]) || f.reports.set(c[h.report], { kind, report: Number(c[h.report]), rows: [] }).get(c[h.report]);
    report.rows.push(row);
    const key = c[h.tag] + '|' + version; (f.tags.get(key) || f.tags.set(key, []).get(key)).push(row);
  });
  await eachRow(file, 'num.txt', (c, h) => {
    const f = filings.get(c[h.adsh]);
    if (!f || c[h.segments] || c[h.coreg] || !/^[A-Z]{3}$|^shares$|^[A-Z]{3}\/?shares$/i.test(c[h.uom])) return;
    const rows = f.tags.get(c[h.tag] + '|' + c[h.version]);
    if (!rows || c[h.value] === '') return;
    const key = c[h.ddate].slice(0, 6) + '|' + Number(c[h.qtrs]) * 3, v = Number(c[h.value]);
    for (const r of rows) { const p = r.negating ? -v : v; r.values[key] = key in r.values && r.values[key] !== p ? null : p; r.unit = c[h.uom]; }
  });
  for (const [accn, f] of filings) {
    const statements = [...f.reports.values()].sort((a, b) => a.report - b.report);
    for (const s of statements) s.rows = s.rows.sort((a, b) => a.line - b.line).map(({ concept, label, unit, values }) => ({ concept, label, ...(unit && unit !== 'USD' && { unit }), values }));
    if (statements.length) (firms.get(f.cik) || firms.set(f.cik, {}).get(f.cik))[accn] = statements;
  }
  return firms;
}

async function main(argv) {
  const opt = {}, names = { '--zips': 'zips', '--ciks': 'ciks', '--out': 'out' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.zips || !opt.ciks || !opt.out) { console.error('missing arguments: --zips, --ciks and --out are required'); return 2; }
  const list = JSON.parse(fs.readFileSync(opt.ciks, 'utf8')), ciks = new Set(Object.keys(list.ciks || list).filter((k) => /^\d+$/.test(k)).map(Number));
  if (!ciks.size) { console.error('no filers in ' + opt.ciks); return 2; }
  for (const zip of fs.readdirSync(opt.zips).filter((n) => /^\d{4}q[1-4]\.zip$/.test(n)).sort()) {
    const name = zip.slice(0, 6), done = path.join(opt.out, name + '.done');
    if (fs.existsSync(done)) continue;
    const firms = await readSet(path.join(opt.zips, zip), ciks);
    for (const [cik, filings] of firms) { fs.mkdirSync(path.join(opt.out, cik), { recursive: true }); writeFileAtomic(path.join(opt.out, cik, name + '.json.gz'), zlib.gzipSync(JSON.stringify(filings))); }
    const count = [...firms.values()].reduce((a, f) => a + Object.keys(f).length, 0);
    writeFileAtomic(done, JSON.stringify({ firms: firms.size, filings: count }) + '\n');
    console.log(name + ' firms ' + firms.size + ' filings ' + count);
  }
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { readSet, eachRow };
