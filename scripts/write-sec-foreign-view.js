'use strict';
/**
 * scripts/write-sec-foreign-view.js: writes and checks the list of lib/sec-foreign-view.js (W17, shadow; no board, export or workflow reads it).
 *
 *   node scripts/write-sec-foreign-view.js --listings <listings.json> --sets <dir> [--pages <file.json.gz>] --as-of YYYY-MM-DD [--out outputs/sec-foreign/official-view.json]
 *
 * listings.json: [{ ticker, name, cik, index: [[form, filed, period, accn, structured]] }] of the board firms that file 20-F, 40-F or 6-K, index from SEC's submissions.
 * sets: output of scripts/sec-foreign-sets.js; the five closed quarters before the data day are read, enough for the last annual report, and each has to be there. pages: output of scripts/sec-foreign-fetch.js. A set wins over a page: it gives the sign of the filed fact.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { buildView, viewErrors } = require('../lib/sec-foreign-view.js');

const QUARTERS = 5;
const quarterNo = (name) => Number(name.slice(0, 4)) * 4 + Number(name[5]) - 1;

/**
 * The filings of the newest sets and of the loaded pages.
 * @param {{sets: string, pages: string|undefined, asOf: string}} opt Folder of the sets, file of the pages, data day.
 * @returns {Object<string, Object<string, object>>} cik -> accn -> filing.
 */
function readFilings({ sets, pages, asOf }) {
  const now = Number(asOf.slice(0, 4)) * 4 + Math.floor((Number(asOf.slice(5, 7)) - 1) / 3), out = {};
  const files = fs.readdirSync(sets).filter((n) => /^\d{4}q[1-4]\.json\.gz$/.test(n) && quarterNo(n) <= now && quarterNo(n) >= now - QUARTERS).sort().map((n) => path.join(sets, n));
  for (let q = now - QUARTERS; q < now; q++) if (!files.some((f) => quarterNo(path.basename(f)) === q)) throw new Error('set missing: ' + Math.floor(q / 4) + 'q' + (q % 4 + 1) + ' in ' + sets);
  for (const file of [...files, ...(pages ? [pages] : [])]) for (const [cik, filings] of Object.entries(JSON.parse(zlib.gunzipSync(fs.readFileSync(file))))) for (const [accn, f] of Object.entries(filings)) (out[cik] ||= {})[accn] ||= f;
  return out;
}

function main(argv) {
  const opt = { out: 'outputs/sec-foreign/official-view.json' }, names = { '--listings': 'listings', '--sets': 'sets', '--pages': 'pages', '--as-of': 'asOf', '--out': 'out' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.listings || !opt.sets || !/^\d{4}-\d{2}-\d{2}$/.test(opt.asOf || '')) { console.error('missing arguments: --listings, --sets and --as-of are required'); return 2; }
  const input = { listings: JSON.parse(fs.readFileSync(opt.listings, 'utf8')).map(({ ticker, name, cik, index }) => ({ ticker, name, cik, index })), filings: readFilings(opt) };
  if (input.listings.some((l) => !Array.isArray(l.index) || !l.index.length)) { console.error('not written: a listing has no index of its filings'); return 1; }
  const view = buildView({ ...input, asOf: opt.asOf, generatedAt: new Date().toISOString() }), text = JSON.stringify(view) + '\n', errors = viewErrors(text, input);
  if (errors.length) { console.error('not written: ' + errors.slice(0, 10).join('; ')); return 1; }
  fs.mkdirSync(path.dirname(opt.out), { recursive: true });
  writeFileAtomic(opt.out, text);
  console.log(JSON.stringify(view.counts));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { readFilings, main };
