'use strict';
/**
 * scripts/write-sec-official-view.js: writes v1/sec/official-view.json, the list behind findash's view of firms with official figures only (W17 step 2d).
 *
 * write: from a checked folder v1/sec/quarters/ and SEC's names by CIK. check: exit 1 when the file must not be published. Rules: docs/w17/amtliche-ansicht.md.
 *
 *   node scripts/write-sec-official-view.js write --quarters <folder> --names <file.json, CIK -> name> --out <file.json>
 *   node scripts/write-sec-official-view.js check --quarters <folder> --file <file.json>
 */
const fs = require('node:fs'), path = require('node:path');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { guardTerms } = require('../lib/guard-terms.js');
const { buildView, viewErrors } = require('../lib/sec-official-view.js');

const readFolder = (dir) => new Map(fs.readdirSync(dir).map((n) => [n, fs.readFileSync(path.join(dir, n), 'utf8')]));

function main([command, ...argv]) {
  const opt = {}, names = { '--quarters': 'quarters', '--names': 'names', '--out': 'out', '--file': 'file' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (command === 'write' && opt.quarters && opt.names && opt.out) {
    const view = buildView(readFolder(opt.quarters), JSON.parse(fs.readFileSync(opt.names, 'utf8')));
    writeFileAtomic(opt.out, JSON.stringify(view) + '\n');
    console.log(JSON.stringify(view.counts));
    return 0;
  }
  if (command !== 'check' || !opt.quarters || !opt.file) { console.error('usage: write --quarters --names --out | check --quarters --file'); return 2; }
  const text = fs.readFileSync(opt.file, 'utf8'), errors = viewErrors(text, readFolder(opt.quarters));
  if (guardTerms().some((t) => text.toLowerCase().includes(t))) errors.push('a guarded term'); // the guard over the whole export would stop the boards
  for (const e of errors.slice(0, 20)) console.error('[sec-official-view] ' + e);
  if (!errors.length) console.log('[sec-official-view] file is good');
  return errors.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main };
