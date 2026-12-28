'use strict';
/**
 * scripts/sec-precision-fetch.js: the filed precision of every whole-registrant figure of our firms, from SEC's notes data sets (W17 step 10).
 *
 * The input of scripts/filed-precision-report.js. One archive a month, after about a year one a quarter; only the filings and the facts
 * without dimension and co-registrant are kept, streamed by byte range. An archive already there is not fetched again.
 *
 *   node scripts/sec-precision-fetch.js --out <dir> --archives 2025q3,2025-10,... --ciks <ciks.json>
 *
 * Output per archive: <out>/<name>.json.gz { month, source, columns, lines, sub, num } with rows as arrays. Exit 1 when one is not complete.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { openArchive, FORMS } = require('./sec-cover-fetch.js');

const SUB = ['adsh', 'cik', 'form', 'period', 'filed'], NUM = ['adsh', 'tag', 'version', 'ddate', 'qtrs', 'uom', 'dimh', 'coreg', 'durp', 'datp', 'value', 'dcml', 'iprx'];
const NO_DIMENSION = '0x00000000';

async function main(argv) {
  const opt = {}, names = { '--out': 'out', '--archives': 'archives', '--ciks': 'ciks' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  const archives = (opt.archives || '').split(',').filter(Boolean);
  if (!opt.out || !opt.ciks || !archives.length || archives.some((a) => !/^\d{4}(-\d{2}|q[1-4])$/.test(a))) { console.error('missing arguments: --out, --archives YYYY-MM|YYYYqN,... and --ciks are required'); return 2; }
  const agent = assertSecContact(), ours = new Set(Object.keys(JSON.parse(fs.readFileSync(opt.ciks, 'utf8')).ciks).map(Number)), cells = (columns) => (row) => columns.map((c) => row[c]);
  if (!ours.size) throw new Error('no firm in ' + opt.ciks);
  fs.mkdirSync(opt.out, { recursive: true });
  for (const name of archives) {
    const target = path.join(opt.out, name + '.json.gz');
    if (fs.existsSync(target)) { console.log(name + ' cached'); continue; }
    const { url, table } = await openArchive(name, agent);
    const sub = await table('sub', SUB, (r) => FORMS.test(r.form) && ours.has(Number(r.cik))), known = new Set(sub.rows.map((r) => r.adsh));
    const num = await table('num', NUM, (r) => known.has(r.adsh) && r.dimh === NO_DIMENSION && !r.coreg, (line) => line.includes(NO_DIMENSION));
    writeFileAtomic(target, zlib.gzipSync(JSON.stringify({ month: name, source: url, columns: { sub: SUB, num: NUM }, lines: { sub: sub.lines, num: num.lines }, sub: sub.rows.map(cells(SUB)), num: num.rows.map(cells(NUM)) })));
    console.log(JSON.stringify({ archive: name, filings: sub.rows.length, facts: num.rows.length }));
  }
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { main };
