'use strict';
/**
 * scripts/annual-report-readings-input.js: the readings of the annual reports in configs/ as the input of the admission gate (W17 step 10).
 *
 * The gate refuses a reading of a firm that is not in its list, so readings of firms outside it are left out and named. Which readings have
 * lapsed because a newer report is there is decided by the gate, not here.
 *
 *   node scripts/annual-report-readings-input.js --dates <dates/listings.json> --out <file> [--readings configs/annual-report-readings.json]
 */
const fs = require('node:fs'), path = require('node:path');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { forAdmissionGate } = require('../lib/annual-report-readings.js');

function main(argv) {
  const opt = { readings: path.join(__dirname, '..', 'configs', 'annual-report-readings.json') }, names = { '--dates': 'dates', '--readings': 'readings', '--out': 'out' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.dates || !opt.out) { console.error('missing arguments: --dates and --out are required'); return 2; }
  const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), listed = new Set(read(opt.dates).map((r) => r.cik)), all = forAdmissionGate(read(opt.readings));
  const rows = Object.fromEntries(Object.entries(all).filter(([cik]) => listed.has(cik)));
  writeFileAtomic(opt.out, JSON.stringify(rows) + '\n');
  console.log(JSON.stringify({ readings: Object.keys(all).length, ofListedFirms: Object.keys(rows).length, ofOtherFirms: Object.keys(all).filter((cik) => !listed.has(cik)) }));
  return 0;
}

if (require.main === module) { try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error('[readings-input] ' + e.message); process.exitCode = 1; } }
module.exports = { main };
