'use strict';
/**
 * scripts/annual-report-readings-input.js: the readings of the annual reports in configs/ as the input of the admission gate (W17 step 10).
 *
 * The gate refuses a reading of a firm that is not in its list, so readings of firms outside it are left out and named. Which readings have
 * lapsed because a newer report is there is decided by the gate, not here.
 *
 * All files of FILES are read together (mergeForGate says which reading counts where two hold the same firm). A file with readings in configs/
 * that is neither in FILES nor in NOT_READ stops the step: until 28.12.2026 the second file was there and nobody read it.
 *
 *   node scripts/annual-report-readings-input.js --dates <dates/listings.json> --out <file> [--readings <file>, in place of all files] [--configs configs]
 */
const fs = require('node:fs'), path = require('node:path');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { mergeForGate, parseReadings } = require('../lib/annual-report-readings.js');

/** The files of readings the store build uses. */
const FILES = Object.freeze(['annual-report-readings.json', 'annual-report-readings-s9.json']);
/** Files of readings that are not used on purpose: name and reason. */
const NOT_READ = Object.freeze({});

/** Files with readings in a folder that nobody has named. @param {string} dir Folder. @returns {string[]} Names; found by their content, not by their name. */
function unnamedFiles(dir) {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !FILES.includes(f) && !Object.hasOwn(NOT_READ, f) && /"schema"\s*:\s*"annual-report-readings\//.test(fs.readFileSync(path.join(dir, f), 'utf8'))).sort();
}

function main(argv) {
  const opt = { configs: path.join(__dirname, '..', 'configs') }, names = { '--dates': 'dates', '--readings': 'readings', '--configs': 'configs', '--out': 'out' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.dates || !opt.out) { console.error('missing arguments: --dates and --out are required'); return 2; }
  const unnamed = opt.readings ? [] : unnamedFiles(opt.configs);
  if (unnamed.length) throw new Error('readings that nobody uses: ' + unnamed.join(', ') + '; name them in FILES or, with the reason, in NOT_READ');
  const files = (opt.readings ? [opt.readings] : FILES.map((f) => path.join(opt.configs, f))).map((f) => [path.basename(f), parseReadings(fs.readFileSync(f, 'utf8'))]);
  const listed = new Set(JSON.parse(fs.readFileSync(opt.dates, 'utf8')).map((r) => r.cik)), { readings: all, replaced } = mergeForGate(files);
  const rows = Object.fromEntries(Object.entries(all).filter(([cik]) => listed.has(cik)));
  writeFileAtomic(opt.out, JSON.stringify(rows) + '\n');
  console.log(JSON.stringify({ files: files.map(([name]) => name), readings: Object.keys(all).length, replaced, ofListedFirms: Object.keys(rows).length, ofOtherFirms: Object.keys(all).filter((cik) => !listed.has(cik)) }));
  return 0;
}

if (require.main === module) { try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error('[readings-input] ' + e.message); process.exitCode = 1; } }
module.exports = { FILES, NOT_READ, unnamedFiles, main };
