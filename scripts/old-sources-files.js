#!/usr/bin/env node
'use strict';
/**
 * W17 (docs/w17/s7-schalter.md): the four files of a running measurement in findash, built from the sources it started with.
 * They are built in a copy of the checkout, so the scoring of the day finds its own folder, floors and logs untouched.
 *
 * node scripts/old-sources-files.js --prices <price store of today> --work <new folder> --out <folder named bisherige-quellen>
 * node scripts/old-sources-files.js --compare <folder bisherige-quellen> <outputs/findash-export/v1 of the same sources>
 *
 * Exit 0 done or equal, 1 failed or different, 2 usage. A failed build leaves no folder behind.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { SIDE, sideErrors } = require('./official-export-check.js');

const ROOT = path.resolve(__dirname, '..');
// The four files under their flat names and where the export writes them.
const FILES = { 'index.json': 'index.json', 'universum.json': 'filter/universum.json', 'bewertung.json': 'filter/bewertung.json', 'preisschritt.json': 'filter/preisschritt.json' };
const LEFT_OUT = new Set(['.git', '_ghp', '_public', 'outputs']);
// Read and never written by the steps below, together more than nine tenths of the checkout. Code is copied: Node would follow a link back to the checkout.
const LINKED = new Set(['node_modules', 'board-history', 'prices', 'price-shards-in', 'methods-history', 'picks-history', 'score-history', 'r40rx-history', 'druckenmiller-history', 'audit-reports', 'tests', 'docs']);
const SNAPSHOTS = new Set(['snapshots', 'snapshots-smallcap']); // a second name per file; only the floor of the scoring (_*.json) is written there

/** The steps of the daily run up to these files, in its order. The filter takes the store of the checkout for frozen closes and, by FINDASH_PRICES_DIR, today's
 * for the check of the 52-week high, as the daily run does; --prices-dir would name one store for both. @param {string} prices Price store of today. @returns {string[][]} Script and arguments. */
const steps = (prices) => [['src/scoring/run-screener.js'], ['scripts/write-findash-export.js'], ['scripts/write-excluded-list.js'], ['scripts/write-filter-universe.js'],
  ['scripts/write-bewertung-export.js'], ['scripts/write-preisschritt-export.js', '--prices-dir', prices]];

/** A copy of the checkout in which the steps can run. @param {string} root Checkout. @param {string} work New folder. @returns {void} */
function copyCheckout(root, work) {
  fs.mkdirSync(work, { recursive: true });
  if (fs.readdirSync(work).length) throw new Error(work + ' is not empty');
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    const from = path.join(root, e.name), to = path.join(work, e.name);
    if (LEFT_OUT.has(e.name)) continue;
    if (LINKED.has(e.name)) { fs.symlinkSync(from, to, 'junction'); continue; }
    if (!SNAPSHOTS.has(e.name)) { fs.cpSync(from, to, { recursive: true }); continue; }
    fs.mkdirSync(to);
    for (const f of fs.readdirSync(from)) if (f.startsWith('_')) fs.copyFileSync(path.join(from, f), path.join(to, f)); else fs.linkSync(path.join(from, f), path.join(to, f));
  }
}

/**
 * Build the folder; every failure throws and leaves none.
 * @param {{root?: string, prices: string, work: string, out: string}} options Folders.
 * @returns {string[]} The files written.
 */
function build({ root = ROOT, prices, work, out }) {
  if (path.basename(out) !== SIDE.name) throw new Error(`the folder has to be named ${SIDE.name}`);
  fs.rmSync(out, { recursive: true, force: true });
  copyCheckout(root, work);
  // The state of the day's pull, written before these steps; the index file repeats it.
  const state = path.join(root, 'outputs/coverage-status.json');
  if (fs.existsSync(state)) { fs.mkdirSync(path.join(work, 'outputs')); fs.copyFileSync(state, path.join(work, 'outputs/coverage-status.json')); }
  const env = { ...process.env, FINDASH_PRICES_DIR: prices };
  for (const k of ['W17_OFFICIAL_ONLY', 'W17_OFFICIAL_AS_OF', 'FINDASH_NAMES_DIR', 'FINDASH_SNAPSHOTS_DIR']) delete env[k];
  for (const [script, ...args] of steps(prices)) {
    const r = spawnSync(process.execPath, [path.join(work, script), ...args], { cwd: work, env, stdio: ['ignore', 'ignore', 'inherit'] });
    if (r.status !== 0) throw new Error(`${script} ended with ${r.status ?? r.signal}`);
  }
  const made = path.join(path.dirname(out), SIDE.name + '-neu'), v1 = path.join(work, 'outputs/findash-export/v1');
  fs.rmSync(made, { recursive: true, force: true }); fs.mkdirSync(made, { recursive: true });
  for (const [name, from] of Object.entries(FILES)) fs.copyFileSync(path.join(v1, from), path.join(made, name));
  fs.renameSync(made, out);
  const errors = sideErrors(out);
  if (errors.length) { fs.rmSync(out, { recursive: true, force: true }); throw new Error(errors.join('; ')); }
  return Object.keys(FILES);
}

/**
 * Field by field, everything but generated_at. Rows are matched by their ticker, so one more row is one difference.
 * @param {string} dir The folder. @param {string} v1 Export of the same sources.
 * @returns {{compared: number, differs: string[]}} Leaves compared, and each difference with both values.
 */
function compare(dir, v1) {
  const differs = []; let compared = 0;
  const keyed = (x) => (Array.isArray(x) && x.length && x.every((r) => typeof (r?.t ?? r?.ticker) === 'string') && new Set(x.map((r) => r.t ?? r.ticker)).size === x.length ? Object.fromEntries(x.map((r) => [r.t ?? r.ticker, r])) : x);
  const visit = (a, b, at) => {
    a = keyed(a); b = keyed(b);
    if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (k !== 'generated_at') visit(a[k], b[k], `${at}.${k}`); return; }
    compared++;
    if (!Object.is(a, b)) differs.push(`${at}: ${JSON.stringify(a)} against ${JSON.stringify(b)}`);
  };
  const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const [name, from] of Object.entries(FILES)) visit(read(path.join(dir, name)), read(path.join(v1, from)), name);
  return { compared, differs };
}

/** @param {string[]} argv Command line. @returns {number} Exit code. */
function main(argv) {
  const usage = () => { console.error('usage: see the head of scripts/old-sources-files.js'); return 2; };
  try {
    if (argv[0] === '--compare') {
      if (argv.length !== 3) return usage();
      const r = compare(argv[1], argv[2]);
      console.log(`${r.compared} fields compared, ${r.differs.length} differ`); for (const d of r.differs.slice(0, 50)) console.log('  ' + d.slice(0, 300));
      return r.differs.length ? 1 : 0;
    }
    const o = {};
    for (let i = 0; i < argv.length; i += 2) { const k = { '--prices': 'prices', '--work': 'work', '--out': 'out' }[argv[i]]; if (!k || !argv[i + 1]) return usage(); o[k] = path.resolve(argv[i + 1]); }
    if (!o.prices || !o.work || !o.out) return usage();
    console.log(`${SIDE.name}: ${build(o).join(', ')}`);
    return 0;
  } catch (e) { console.error('old-sources-files: ' + e.message); return 1; }
}

module.exports = { FILES, steps, copyCheckout, build, compare };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
