#!/usr/bin/env node
'use strict';
/**
 * scripts/official-poison-export.js: the poison test of the whole run on official company figures (W17 switch): from the stored snapshots
 * to the finished export. scripts/official-poison-run.js does the same for the records and the scoring only.
 *
 * `write` copies a folder of stored snapshots with every company figure of the vendor falsified (variant `mixed` of
 * official-poison-run.js: wrong sizes and signs, shifted dates, swapped texts, false verdicts; a number the mixture leaves as it is gets a
 * factor of its own, so no true one remains and no ratio of two survives). What a list may show of the vendor stays:
 * names, prices, price targets and estimates (namesOnly of lib/official-only.js, ALLOWED). Build records, folder, scoring and export once
 * from the true and once from the falsified folder; `compare` then has to find the same content in every file. A figure of the vendor
 * that reached the export, by whatever way, would differ.
 *
 * node scripts/official-poison-export.js write <stored snapshots> <new folder>
 * node scripts/official-poison-export.js compare <export, true> <export, falsified>
 * Exit 0 the same, 1 a difference, 2 wrong arguments.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { poison, mayStay } = require('./official-poison-run.js');
const { NAME_FIELDS, namesOnly } = require('../lib/official-only.js');
const { isMetadataSnapshot } = require('../lib/snapshot-fs.js');

/** A factor from 1.3 to 3.3, fixed for a place. */
const factor = (text) => 1.3 + 2 * (crypto.createHash('sha256').update(text).digest().readUInt32BE(0) / 0xffffffff);
/** Changes every number of `out` that is still the stored one. */
function rest(stored, out, ticker, at) {
  if (out === null || typeof out !== 'object' || stored === null || typeof stored !== 'object') return;
  for (const k of Object.keys(out)) {
    const path = Array.isArray(out) ? at + '[]' : at ? `${at}.${k}` : k;
    if (typeof out[k] === 'number') { if (out[k] === stored[k] && !mayStay(path)) out[k] = (out[k] || 1) * factor(ticker + path + k); } else rest(stored[k], out[k], ticker, path);
  }
}

/**
 * A falsified copy that keeps names and prices.
 * @param {object} stored Stored snapshot. @param {?object} donor Snapshot of another firm. @param {object} [reached] Counts the changed values per block.
 * @returns {object} The copy.
 */
function falsify(stored, donor, reached = {}) {
  const keep = namesOnly(stored), out = poison(stored, stored.meta.ticker, 'mixed', donor, reached);
  rest(stored, out, stored.meta.ticker, '');
  for (const k of NAME_FIELDS) delete out.meta[k]; // also where the store has no country: the list then takes the one of the exchange
  Object.assign(out.meta, keep.meta);
  out.price = keep.price;
  out.marketCap = { ...out.marketCap, ...(keep.marketCap.regularMarketTime === undefined ? {} : { regularMarketTime: keep.marketCap.regularMarketTime }) };
  out.metrics = { ...out.metrics, ...keep.metrics };
  return out;
}

/** Writes the falsified folder. @param {string} from Stored snapshots. @param {string} to New folder. @returns {{files: number, reached: object}} What was changed. */
function write(from, to) {
  if (fs.existsSync(to) && fs.readdirSync(to).length) throw new Error(`${to} is not empty`);
  fs.mkdirSync(to, { recursive: true });
  const reached = {};
  let files = 0, donor = null;
  for (const f of fs.readdirSync(from)) {
    if (!f.endsWith('.json')) continue;
    const text = fs.readFileSync(path.join(from, f), 'utf8');
    if (isMetadataSnapshot(f)) { fs.writeFileSync(path.join(to, f), text); continue; }
    const stored = JSON.parse(text);
    fs.writeFileSync(path.join(to, f), JSON.stringify(falsify(stored, donor, reached)));
    donor = stored; files++;
  }
  return { files, reached };
}

// Marks of the run itself: when, by which commit, under which number.
const RUN = new Set(['generated_at', 'generatedAt', 'exportGeneratedAt', 'computedAt', 'createdAt', 'run_id', 'runId', 'provenanceRunId', 'codeCommit', 'commit', 'gitCommit', 'id', 'creatorSessionId', 'provenanceManifestSha256', 'at']);
const content = (file) => {
  const text = fs.readFileSync(file, 'utf8');
  return file.endsWith('.json') ? JSON.stringify(JSON.parse(text), (k, v) => (RUN.has(k) || (typeof v === 'string' && /^e-[0-9a-f]{64}$/.test(v)) ? undefined : v)) : text;
};
const list = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath || e.path, e.name)).split(path.sep).join('/')).sort();

/**
 * Compares two exports file by file without the marks of the run.
 * @param {string} a Folder. @param {string} b Folder.
 * @returns {{files: number, bytes: number, differs: string[]}} differs: files that are not the same or stand on one side only.
 */
function compare(a, b) {
  const left = list(a), right = new Set(list(b)), differs = [...right].filter((f) => !left.includes(f));
  let bytes = 0;
  for (const f of left) { const one = content(path.join(a, f)); bytes += one.length; if (!right.has(f) || content(path.join(b, f)) !== one) differs.push(f); }
  return { files: left.length, bytes, differs };
}

/** Command line. @param {string[]} argv Arguments. @returns {number} Exit code. */
function main([mode, a, b, ...rest]) {
  if (!['write', 'compare'].includes(mode) || !a || !b || rest.length) { console.error('usage: see the head of scripts/official-poison-export.js'); return 2; }
  const r = mode === 'write' ? write(a, b) : compare(a, b);
  console.log(JSON.stringify(r));
  return mode === 'write' ? (r.files ? 0 : 1) : r.differs.length || !r.files ? 1 : 0;
}

module.exports = { falsify, write, compare, main };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
