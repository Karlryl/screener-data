#!/usr/bin/env node
'use strict';
/**
 * Scoring job: score with the watchlist the merge job of the same run left behind.
 *
 * FINDING (05.12.2026, run 47534897135): discovery added CPAC and IFS to watchlist.json in prep,
 * the pull fetched their snapshots, but the scoring job checks out github.sha (the run-start
 * commit) and run-screener.js filters the snapshots by that older watchlist ("35 nicht (mehr) in
 * watchlist.json uebersprungen"). New firms reached the boards one run later.
 *
 * The merge job copies its watchlist.json (prep refresh, prune, rebase on main, dedup; the state it
 * pushed) to outputs/merge-watchlist.json in the merge-handoff artifact. This script replaces the
 * checkout's watchlist.json with it, so every reader in the scoring job (run-screener.js,
 * write-excluded-list.js, write-filter-universe.js, write-bewertung-export.js) admits the same set.
 *
 * Fail closed: a missing, unreadable or implausibly small file (< 200 rows, the prep size gate)
 * keeps the checkout's watchlist (the behaviour before this change) with a ::warning:: naming the
 * reason. The swap is one atomic rename, never a half-written file. Exit 0 in both cases; exit 1
 * only on a bad command line.
 *
 *   node scripts/adopt-merge-watchlist.js --from <merge-watchlist.json> [--to watchlist.json]
 *
 * Waechter: tests/adopt-merge-watchlist.test.js
 */
const fs = require('fs');
const path = require('path');
const { loadWatchlist } = require('../lib/watchlist-fs.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

const MIN_ROWS = 200;

/**
 * Replace `to` with `from` when `from` is a plausible watchlist; otherwise leave `to` untouched.
 * @param {{from: string, to: string, log?: (line: string) => void}} opts paths and line sink
 * @returns {{adopted: boolean, reason?: string, added?: string[], removed?: string[]}} outcome
 */
function adopt({ from, to, log = console.log }) {
  const keep = (reason) => {
    log(`::warning::Scoring uses the run-start watchlist (${to}), not the merge job's: ${reason}. Firms discovered in this run reach the boards one run later.`);
    return { adopted: false, reason };
  };
  if (!fs.existsSync(from)) return keep(`${from} is missing (merge-handoff not downloaded or written by an older merge job)`);
  const neu = loadWatchlist(from);
  if (neu.error) return keep(`${from} is not a readable watchlist: ${neu.error}`);
  if (neu.stocks.length < MIN_ROWS) return keep(`${from} has ${neu.stocks.length} rows (< ${MIN_ROWS})`);
  const alt = loadWatchlist(to);
  const tickers = (wl) => new Set((wl.error ? [] : wl.stocks).map((s) => s && s.ticker).filter(Boolean));
  const vorher = tickers(alt), nachher = tickers(neu);
  const added = [...nachher].filter((t) => !vorher.has(t)).sort();
  const removed = [...vorher].filter((t) => !nachher.has(t)).sort();
  writeFileAtomic(to, fs.readFileSync(from));
  log(`Scoring watchlist = merge job's watchlist: ${neu.stocks.length} rows (checkout ${alt.error ? 'unreadable' : alt.stocks.length}); `
    + `${added.length} added${added.length ? ' (' + added.slice(0, 50).join(', ') + (added.length > 50 ? ', ...' : '') + ')' : ''}, `
    + `${removed.length} removed.`);
  return { adopted: true, added, removed };
}

/** @param {string[]} argv CLI args. @returns {number} exit code */
function main(argv) {
  const get = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
  const from = get('--from');
  if (!from) { console.error('usage: adopt-merge-watchlist.js --from <file> [--to watchlist.json]'); return 1; }
  adopt({ from, to: get('--to') || path.join(__dirname, '..', 'watchlist.json') });
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { adopt, main, MIN_ROWS };
