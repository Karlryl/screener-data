'use strict';
/**
 * scripts/dedup-watchlist.js — one row per yahoo_symbol in watchlist.json, at push time.
 *
 * Two workflows write watchlist.json: daily-pull.yml (discovery, inserts rows in ticker
 * order) and smallcap-pull.yml (Saturday hand-back, appends rows at the end). Each integrates
 * the other's push with `git rebase origin/main`; the two inserts sit in different hunks, so
 * git merges both cleanly and the same symbol ends up twice (CBIO, IBEX, NVCT on 05.12.2026).
 * Both push loops run this script right after a successful rebase, on the integrated content,
 * and commit a change as a separate "chore: dedup watchlist.json" commit (never --amend: the
 * rebase may have dropped the run's own commit, and HEAD is then another writer's). The merge rule is refresh-universe.js
 * kollabiereYahooDubletten (R1-SK-010).
 *
 * Usage: node scripts/dedup-watchlist.js [--watchlist watchlist.json]
 * Exit 0 = unchanged or rewritten, 1 = file missing or not a watchlist.
 * Waechter: tests/watchlist-push-race.test.js
 */
const fs = require('node:fs');
const path = require('node:path');
const { kollabiereYahooDubletten } = require('../refresh-universe.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

/**
 * Collapse duplicate yahoo_symbol rows in a watchlist file and rewrite it if needed.
 * @param {string[]} argv command-line arguments (optional --watchlist path, default ./watchlist.json)
 * @returns {number} exit code (0 ok, 1 file missing or invalid)
 */
function main(argv) {
  const i = argv.indexOf('--watchlist');
  const file = path.resolve(i >= 0 && argv[i + 1] ? argv[i + 1] : 'watchlist.json');
  let wl;
  try { wl = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { console.error('::error::dedup-watchlist: ' + file + ' not readable: ' + e.message); return 1; }
  const stocks = Array.isArray(wl) ? wl : wl && wl.stocks;
  if (!Array.isArray(stocks)) { console.error('::error::dedup-watchlist: ' + file + ' has no stocks array'); return 1; }
  const r = kollabiereYahooDubletten(stocks);
  if (!r.dropped) { console.log('dedup-watchlist: no duplicate yahoo_symbol (' + stocks.length + ' rows)'); return 0; }
  const out = Array.isArray(wl) ? r.stocks : Object.assign(wl, { stocks: r.stocks });
  writeFileAtomic(file, JSON.stringify(out, null, 2));
  console.log('::warning::dedup-watchlist: ' + r.dropped + ' duplicate row(s) merged in ' + path.basename(file)
    + ' (two writers added the same symbol): ' + r.merged.join(', '));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { main };
