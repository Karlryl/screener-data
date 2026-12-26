'use strict';
/**
 * scripts/sec-foreign-sets.js: cuts the printed statements of foreign filers (20-F, 40-F, 6-K) out of SEC's quarterly Financial Statement Data Sets (W17, shadow).
 *
 * The counterpart of scripts/sec-statement-sets.js, which keeps 10-Q and 10-K in US dollars only. Foreign filers report in many currencies and often
 * print one more column in US dollars for the reader's convenience, so every figure here keeps its currency. companyfacts is no substitute: on
 * 22.12.2026 it lacked the 2025 annual report of about 60 firms (Femsa, Petrobras, SQM) that these archives hold, and nearly all half-year reports.
 *
 *   node scripts/sec-foreign-sets.js --zips <dir with 2026q3.zip ...> --ciks <ciks.json> --out <dir> [--only 2026q3]
 *
 * Output: <out>/<2026q3>.json.gz, { cik: { accn: { form, filed, period, fye, statements: [{ kind, report, rows: [{ concept, label, cells: [[end, months, unit, value]] }] }] } } }.
 * end is the last day of the month the archive names: SEC rounds the day to the nearest month end. Values carry the sign of the filed fact, not of the print.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { eachRow } = require('./sec-statement-sets.js');

// UN: SEC could not tell which statement it is. Among 297 firms that was the income statement of three (Global-E, Brookfield Business).
const KINDS = { IS: 'income', CI: 'comprehensive', CF: 'cash', BS: 'balance', UN: 'unclassified' };
const FORM = /^(20-F|40-F|6-K)(\/A)?$/;
const day = (d) => d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8);

/**
 * The printed statements of one archive for the given filers.
 * @param {string} file Archive of one quarter. @param {Set<number>} ciks Filers to keep.
 * @returns {Promise<Object<string, Object<string, object>>>} CIK (ten digits) -> accn -> filing with its statements in printed order.
 */
async function readForeignSet(file, ciks) {
  const filings = new Map(), out = {};
  await eachRow(file, 'sub.txt', (c, h) => {
    if (!ciks.has(Number(c[h.cik])) || !FORM.test(c[h.form])) return;
    filings.set(c[h.adsh], { cik: c[h.cik].padStart(10, '0'), head: { form: c[h.form], filed: day(c[h.filed]), period: day(c[h.period]), fye: c[h.fye] || null }, reports: new Map(), tags: new Map() });
  });
  await eachRow(file, 'pre.txt', (c, h) => {
    const f = filings.get(c[h.adsh]), kind = KINDS[c[h.stmt]];
    if (!f || !kind || c[h.inpth] === '1') return;
    const version = c[h.version], row = { line: Number(c[h.line]), concept: (version === c[h.adsh] ? 'own' : version.split('/')[0]) + ':' + c[h.tag], label: c[h.plabel], cells: [] };
    const report = f.reports.get(c[h.report]) || f.reports.set(c[h.report], { kind, report: Number(c[h.report]), rows: [] }).get(c[h.report]);
    report.rows.push(row);
    const key = c[h.tag] + '|' + version;
    (f.tags.get(key) || f.tags.set(key, []).get(key)).push(row);
  });
  await eachRow(file, 'num.txt', (c, h) => {
    const f = filings.get(c[h.adsh]);
    if (!f || c[h.segments] || c[h.coreg] || !/^[A-Z]{3}$/.test(c[h.uom]) || c[h.value] === '') return;
    for (const r of f.tags.get(c[h.tag] + '|' + c[h.version]) || []) r.cells.push([day(c[h.ddate]), Number(c[h.qtrs]) * 3, c[h.uom], Number(c[h.value])]);
  });
  for (const [accn, f] of filings) {
    const statements = [...f.reports.values()].sort((a, b) => a.report - b.report).map((s) => ({ ...s, rows: s.rows.sort((a, b) => a.line - b.line).map(({ concept, label, cells }) => ({ concept, label, cells })) }));
    if (statements.length) (out[f.cik] ||= {})[accn] = { ...f.head, statements };
  }
  return out;
}

async function main(argv) {
  const opt = {}, names = { '--zips': 'zips', '--ciks': 'ciks', '--out': 'out', '--only': 'only' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.zips || !opt.ciks || !opt.out) { console.error('missing arguments: --zips, --ciks and --out are required'); return 2; }
  const list = JSON.parse(fs.readFileSync(opt.ciks, 'utf8')), ciks = new Set(Object.keys(list.ciks || list).filter((k) => /^\d+$/.test(k)).map(Number));
  if (!ciks.size) { console.error('no filers in ' + opt.ciks); return 2; }
  fs.mkdirSync(opt.out, { recursive: true });
  for (const zip of fs.readdirSync(opt.zips).filter((n) => /^\d{4}q[1-4]\.zip$/.test(n) && (!opt.only || n.startsWith(opt.only))).sort()) {
    const to = path.join(opt.out, zip.slice(0, 6) + '.json.gz');
    if (fs.existsSync(to)) continue;
    const firms = await readForeignSet(path.join(opt.zips, zip), ciks);
    writeFileAtomic(to, zlib.gzipSync(JSON.stringify(firms)));
    console.log(zip.slice(0, 6) + ' firms ' + Object.keys(firms).length + ' filings ' + Object.values(firms).reduce((a, f) => a + Object.keys(f).length, 0));
  }
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { readForeignSet };
