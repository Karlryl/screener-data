#!/usr/bin/env node
'use strict';
/**
 * scripts/official-eps-report.js: diluted earnings per share of twelve months, the claims of other owners on the newest balance sheet, and the profit and equity of the common holders for
 * every admitted firm (lib/official-ratios.js), as one small file for scripts/official-corpus.js, with the price
 * the market value of the store rests on and the classes of common stock on the cover (share report). Reads the company facts of the SEC from disk and fetches nothing.
 *
 * node scripts/official-eps-report.js --records <records.ndjson.gz> --facts <dir with <cik>.json.gz> --shares <dir with listings.json> --as-of YYYY-MM-DD --out <eps.json>
 */
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const zlib = require('node:zlib');
const { epsTwelveMonths, otherClaims, commonHolders, averageShares } = require('../lib/official-ratios.js');
const { coverClasses } = require('../lib/cover-classes.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

/**
 * Builds the file.
 * @param {{records: string, facts: string, shares: string, asOf: string}} opt See the header.
 * @returns {Promise<{asOf: string, firms: object, counts: object}>} One entry per admitted listing, a figure or a reason.
 */
async function build({ records, facts, shares, asOf }) {
  const firms = {}, counts = {}, cache = new Map(), covers = new Map(JSON.parse(fs.readFileSync(path.join(shares, 'listings.json'), 'utf8')).map((l) => [l.ticker, l]));
  for await (const line of readline.createInterface({ input: fs.createReadStream(records).pipe(zlib.createGunzip()), crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    if (r.admitted !== true) continue;
    const file = path.join(facts, r.cik + '.json.gz'), end = r.snapshot.meta?.mostRecentQuarter?.slice(0, 10);
    if (!cache.has(r.cik)) {
      const sheet = end && fs.existsSync(file) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(file))) : null;
      cache.set(r.cik, !end ? { value: null, reason: 'no-newest-report', commonHolders: null, averageShares: null } : { ...epsTwelveMonths(sheet, { end, asOf }), claims: sheet && otherClaims(sheet, { end, asOf }), commonHolders: sheet && commonHolders(sheet, r.snapshot, asOf), averageShares: averageShares(sheet, { end, asOf }) });
    }
    // By listing, not by firm: the classes are held against the symbol of this one.
    const cover = end ? coverClasses(covers.get(r.ticker), r.cik, end) : { reason: 'no-newest-report' };
    const cell = firms[r.ticker] = { ...cache.get(r.cik), coverClasses: cover.reason ? cover : { classes: cover.classes.map((c) => ({ title: c.title || null, symbols: c.symbols || [] })) }, price: r.snapshot.price?.regularMarketPrice ?? null }, key = cell.reason || 'figure';
    counts[key] = (counts[key] || 0) + 1;
  }
  return { asOf, firms, counts };
}

/** Command line. @param {string[]} argv Arguments. @returns {Promise<number>} Exit code. */
async function main(argv) {
  const names = { '--records': 'records', '--facts': 'facts', '--shares': 'shares', '--as-of': 'asOf', '--out': 'out' }, opt = {};
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || !argv[i + 1]) { console.error('usage: see the head of scripts/official-eps-report.js'); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.records || !opt.facts || !opt.shares || !opt.out || !/^\d{4}-\d{2}-\d{2}$/.test(opt.asOf || '')) { console.error('usage: see the head of scripts/official-eps-report.js'); return 2; }
  const result = await build(opt);
  if (!result.counts.figure) { console.error('::error::[official-eps] no firm has earnings per share; are the company facts there?'); return 1; }
  fs.mkdirSync(path.dirname(path.resolve(opt.out)), { recursive: true });
  writeFileAtomic(path.resolve(opt.out), JSON.stringify(result) + '\n');
  console.log('[official-eps] ' + JSON.stringify(result.counts));
  return 0;
}

module.exports = { build, main };
if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
