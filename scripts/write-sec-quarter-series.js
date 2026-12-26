'use strict';
/**
 * scripts/write-sec-quarter-series.js: writes v1/sec/quarters/, the newest eight official quarters of each US listing (W17 step 2c).
 *
 * write: from the store of scripts/sec-official-report.js (statements.ndjson.gz and listings.json) into the folder given. The daily files come
 * from the same functions through scripts/sec-latest-report.js. check: not 0 when the folder must not be published, 3 when an error speaks against its
 * content, 1 when nothing or too little arrived. Format: docs/w17/firmenreihen.md.
 *
 *   node scripts/write-sec-quarter-series.js write --store <dir> --facts <dir of companyfacts, CIK.json.gz> --out <folder> --as-of YYYY-MM-DD --indexed-through YYYY-MM-DD
 *   node scripts/write-sec-quarter-series.js check --out <folder> [--as-of YYYY-MM-DD]
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { guardTerms } = require('../lib/guard-terms.js');
const { firmSeries, buildFolder, folderErrors, speaksAgainst } = require('../lib/sec-quarter-series.js');

const FIRM_FILE = /^\d{10}-[A-Z0-9-]+\.json$/;

/** Everything in a folder by name; a subfolder counts as a file nobody can read, so that the check names it. */
function readFolder(dir) {
  return new Map(fs.readdirSync(dir, { withFileTypes: true }).map((e) => [e.name, e.isFile() ? fs.readFileSync(path.join(dir, e.name), 'utf8') : '']));
}

/**
 * Writes a folder: only files whose text changed, the index last, and no file of a listing that is gone.
 * @param {string} dir Target folder. @param {Map<string, string>} files Result of buildFolder.
 * @returns {{written: number, same: number, removed: number}} What was done with the firm files.
 */
function writeFolder(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  const old = readFolder(dir), done = { written: 0, same: 0, removed: 0 };
  for (const [name, text] of files) {
    if (name === 'index.json') continue;
    if (old.get(name) === text) { done.same++; continue; }
    writeFileAtomic(path.join(dir, name), text); done.written++;
  }
  for (const name of old.keys()) if (FIRM_FILE.test(name) && !files.has(name)) { fs.unlinkSync(path.join(dir, name)); done.removed++; }
  writeFileAtomic(path.join(dir, 'index.json'), files.get('index.json'));
  return done;
}

/** Listings and firms of a store of the full reader; the companyfacts it was read from give the filing days. */
function fromStore(dir, factsDir) {
  const tickers = {}, firms = {};
  for (const r of JSON.parse(fs.readFileSync(path.join(dir, 'listings.json'), 'utf8'))) tickers[r.ticker] = r.cik;
  for (const line of zlib.gunzipSync(fs.readFileSync(path.join(dir, 'statements.ndjson.gz'))).toString('utf8').split('\n')) if (line) {
    const record = JSON.parse(line), file = path.join(factsDir, record.cik + '.json.gz');
    firms[record.cik] = firmSeries(record, record.status === 'ok' && fs.existsSync(file) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')) : null);
  }
  return { tickers, firms };
}

/** A check that breaks off on a file it cannot read has not found it good: that speaks against the content, not for too little of it. */
const safely = (check) => { try { return check(); } catch (e) { return ['the check broke off: ' + e.message]; } };

/**
 * Errors of a folder on disk, with the guard over the public tree.
 * @param {string} dir Folder. @param {string} today Day of the run. @returns {string[]} Errors, empty when it may be published.
 */
function checkFolder(dir, today) {
  if (!fs.existsSync(dir)) return ['no folder'];
  if (!fs.existsSync(path.join(dir, 'index.json'))) return ['no index'];
  let files = [];
  const errors = safely(() => folderErrors((files = readFolder(dir)), today)), terms = guardTerms();
  // The guard over the whole export would stop the boards, so such a folder stays away (the term itself is never printed).
  for (const [name, text] of terms.length ? files : []) if (terms.some((t) => (name + text).toLowerCase().includes(t))) errors.push(name + ': a guarded term');
  return errors;
}

function main([command, ...argv]) {
  const opt = { asOf: new Date().toISOString().slice(0, 10) }, names = { '--store': 'store', '--facts': 'facts', '--out': 'out', '--as-of': 'asOf', '--indexed-through': 'through' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (command === 'write' && opt.store && opt.facts && opt.out && opt.through) {
    const files = buildFolder({ ...fromStore(opt.store, opt.facts), asOf: opt.asOf, generatedAt: new Date().toISOString(), indexedThrough: opt.through });
    console.log(JSON.stringify({ ...writeFolder(opt.out, files), ...JSON.parse(files.get('index.json')).counts }));
    return 0;
  }
  if (command !== 'check' || !opt.out) { console.error('usage: write --store --facts --out --as-of --indexed-through | check --out [--as-of]'); return 2; }
  const errors = checkFolder(opt.out, opt.asOf);
  for (const e of errors.slice(0, 20)) console.error('[sec-quarter-series] ' + e);
  if (errors.length > 20) console.error('[sec-quarter-series] and ' + (errors.length - 20) + ' more');
  if (!errors.length) console.log('[sec-quarter-series] folder is good');
  return speaksAgainst(errors) ? 3 : errors.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { writeFolder, checkFolder, safely, main };
