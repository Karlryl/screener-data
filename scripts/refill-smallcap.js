#!/usr/bin/env node
'use strict';
/**
 * scripts/refill-smallcap.js — tops watchlist-smallcap.json back up to its target size.
 * ======================================================================================
 * Why (04.12.2026): the reconcile only ever removes names (band exits upward, delisted,
 * non-operating vehicles) and nothing added any back. The list shrank from 494 (17.10.)
 * to 475 (28.11.), and from 02.12. on the collapse guard in scripts/reconcile-smallcap.js
 * refused the next ordinary band exits (475 -> 471 < 475) and the workflow turned red.
 * The guard stays as it is; this step restores the size it protects.
 *
 * Selection rule = the rule the list was built with (build-smallcap-universe.js):
 *   full US listing (NASDAQ-Trader nasdaqlisted+otherlisted, junk filter), Yahoo batch
 *   market cap inside the band [MIN_MCAP, MAX_MCAP] of src/scoring/smallcap-route.js,
 *   in the builder's order (market cap descending). The builder admitted every band name;
 *   only the free slots up to the target are open, so they are filled evenly spaced over
 *   that order (same spread as the build). Exclusions, all existing rules:
 *   - names already on the list;
 *   - a further share class of an issuer already on the list (issuerKeyLoose, as the board dedup);
 *   - names the reconcile would remove right away (classify() on their snapshot in the
 *     small-cap store), so a delisted or non-operating name removed earlier is not re-added;
 *     a known fund or shell stays out even when its file is older than the reconcile's age limit.
 *
 * Runs BEFORE the reconcile, so the collapse guard still measures the retained names.
 *
 * Run: node scripts/refill-smallcap.js [--watchlist watchlist-smallcap.json]
 *        [--snapshots snapshots-smallcap] [--target 500] [--dry-run] [--report <file.json>]
 * Exit 0 = refilled, nothing needed, fewer candidates than free slots, or a source failure
 *          (incomplete listing or any failed quote batch): then NOTHING is added, with ::warning::.
 * Exit 1 = the small-cap list itself is unreadable.
 *
 * Why a source failure stays green (review 04.12.): adding nothing leaves the list exactly as it
 * was, and the next daily run retries. A red exit here would also stop the reconcile in the same
 * workflow step (bash -e) and block that day's removals and hand-back for an outage that damaged
 * nothing. If the missing names matter, the reconcile's collapse guard goes red in the same step
 * with its own message; that guard is the alarm, not this step.
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');
const { fetchNasdaqAll, isJunkSecurity } = require('../discovery/nasdaq-all.js');
const { prefilterByMcap } = require('../discovery/mcap-prefilter.js');
const { MAX_MCAP, MIN_MCAP } = require('../src/scoring/smallcap-route.js');
const { classify, vehikelPruefung, tickersOf, TARGET_SIZE } = require('./reconcile-smallcap.js');
const { issuerKeyLoose } = require('../src/scoring/score.js');
const YahooFinance = require('yahoo-finance2').default;

const REPO = path.join(__dirname, '..');

function parseArgs(argv) {
  const a = {
    watchlist: path.join(REPO, 'watchlist-smallcap.json'),
    snapshots: path.join(REPO, 'snapshots-smallcap'),
    target: TARGET_SIZE,
    maxAgeDays: 60,
    dryRun: false,
    report: null,
  };
  for (let i = 2; i < argv.length; i++) {
    const v = argv[i + 1];
    if (argv[i] === '--watchlist' && v) a.watchlist = argv[++i];
    else if (argv[i] === '--snapshots' && v) a.snapshots = argv[++i];
    else if (argv[i] === '--target' && v) a.target = parseInt(argv[++i], 10);
    else if (argv[i] === '--report' && v) a.report = argv[++i];
    else if (argv[i] === '--dry-run') a.dryRun = true;
  }
  if (!Number.isInteger(a.target) || a.target < 1) throw new Error('--target must be a positive integer');
  return a;
}

/**
 * Picks the names that fill the free slots of the small-cap list (pure, no network, no disk).
 * @param {object} input
 * @param {string[]} input.members tickers already on the list
 * @param {string[]} [input.memberNames] listing names of the members (issuer check)
 * @param {Map<string, number>} input.marketCaps candidate ticker -> market cap in USD (prefilter result)
 * @param {Map<string, {name?: string}>} input.listing listing rows by ticker (for the name)
 * @param {(ticker: string) => object|null} input.snapshotOf store snapshot of a ticker, or null
 * @param {number} input.target target list size
 * @param {{maxAgeDays: number, now: number}} input.classifyOpts options passed to the reconcile classify()
 * @returns {{added: Array<{ticker: string, name: string, marketCapUsd: number}>, need: number,
 *   inBand: number, excluded: Array<{ticker: string, grund: string}>}}
 */
function selectRefill({ members, memberNames = [], marketCaps, listing, snapshotOf, target, classifyOpts }) {
  const have = new Set(members);
  const need = Math.max(0, target - have.size);
  const excluded = [];
  const band = [...marketCaps.entries()]
    .filter(([sym, usd]) => !have.has(sym) && Number.isFinite(usd) && usd >= MIN_MCAP && usd <= MAX_MCAP)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  // One firm, one leg (ticker is not firm): a second share class of an issuer already on the
  // list, or of a better-capitalised candidate, would only swap rows on the board (measured
  // 04.12.: KELYB pushed KELYA off smallcap-industrials via 'dup-issuer').
  const issuers = new Set(memberNames.map(issuerOfListingName).filter(Boolean));
  const eligible = [];
  for (const [ticker, usd] of band) {
    const name = (listing.get(ticker) || {}).name || '';
    const issuer = issuerOfListingName(name);
    if (issuer && issuers.has(issuer)) { excluded.push({ ticker, grund: 'gleicher-emittent' }); continue; }
    const snap = snapshotOf(ticker);
    if (snap) {
      // classify() keeps an EXISTING member whose file is older than maxAgeDays before it looks at
      // the industry; for a NEW admission that age protection would re-admit a removed fund or shell
      // (review 04.12.: TACO after 60 days). So the known vehicle status counts at any age here.
      const urteil = classify(snap, classifyOpts);
      const grund = urteil.entscheidung === 'entfernen' ? urteil.grund
        : (vehikelPruefung(snap).vehikel ? 'nicht-operativ' : null);
      if (grund) { excluded.push({ ticker, grund }); continue; }
    }
    if (issuer) issuers.add(issuer);
    eligible.push({ ticker, name, marketCapUsd: Math.round(usd) });
  }
  // The builder admitted the WHOLE band. With only `need` slots, an evenly spaced pick over the
  // builder's order keeps that spread. ponytail: taking the top of the order instead was measured
  // on 04.12. and rejected: all 25 picks lay between 769 and 800 Mio. USD, right under the upper
  // limit, where every small rise is a band exit that the weekly reconcile removes again.
  const added = [];
  const take = Math.min(need, eligible.length);
  for (let i = 0; i < take; i++) added.push(eligible[Math.floor(((i + 0.5) * eligible.length) / take)]);
  return { added, need, inBand: band.length, excluded };
}

/**
 * Issuer key of a NASDAQ-Trader security name ("Kelly Services, Inc. - Class A Common Stock"),
 * via the scoring's own issuerKeyLoose so admission and board dedup group alike.
 * @param {string} name listing security name
 * @returns {string|null} issuer key, or null without a usable name
 */
function issuerOfListingName(name) {
  const stem = String(name || '').split(' - ')[0]
    .replace(/\s+(?:class|series)\s+[a-z0-9]\b.*$/i, '')
    .replace(/\s+(?:common stock|common shares?|ordinary shares?|american depositary shares?)\b.*$/i, '')
    .trim();
  return stem ? issuerKeyLoose({ meta: { name: stem } }) : null;
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return null; }
}

/**
 * CLI entry: refills the list from the live listing and Yahoo batch quotes.
 * @param {{fetchListing?: Function, quote?: Function, now?: number}} [deps] test seams (no network)
 * @returns {Promise<number>} exit code
 */
async function main(deps = {}) {
  const args = parseArgs(process.argv);
  const now = deps.now || Date.now();
  const wl = readJson(args.watchlist);
  if (!wl || !Array.isArray(wl.stocks)) {
    console.error('::error::Small-cap list unreadable or not {stocks:[...]}: ' + args.watchlist);
    return 1;
  }
  const members = tickersOf(wl);
  const report = { erzeugt: new Date(now).toISOString(), vorher: members.length, ziel: args.target,
    dryRun: args.dryRun, hinzugefuegt: [], geschrieben: false };
  const writeReport = () => { if (args.report) writeFileAtomic(args.report, JSON.stringify(report, null, 2)); };

  if (members.length >= args.target) {
    console.log(`Small-cap refill: ${members.length} >= target ${args.target}, nothing to do.`);
    writeReport();
    return 0;
  }

  // A partial source would not show which band names are missing, and the evenly spaced pick
  // would shift onto a different subset. So: complete sources or nothing.
  const quelleFehlt = (fehler, text) => {
    console.log('::warning::Small-cap refill: ' + text + ' Nothing added; the next run retries.');
    report.fehler = fehler;
    writeReport();
    return 0;
  };
  const listing = await (deps.fetchListing || fetchNasdaqAll)();
  if (!listing || listing.size === 0) return quelleFehlt('listing-leer', 'the US listing source delivered no rows.');
  if (listing.partial) return quelleFehlt('listing-unvollstaendig', 'the US listing is incomplete (nasdaqlisted or otherlisted failed).');
  const have = new Set(members);
  const symbols = [...listing.keys()].filter((s) => !have.has(s) && !isJunkSecurity(s, (listing.get(s) || {}).name || ''));
  // validateResult off, as in discovery/aufnahme-tor.js: one odd row otherwise fails its whole batch
  // (4 of 30 batches on 04.12., every run); prefilterByMcap reads only symbol, quoteType,
  // currency and marketCap and checks each itself.
  let yf = null;
  const quote = deps.quote || ((batch) => (yf || (yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] })))
    .quote(batch, {}, { validateResult: false }));
  const { kept, errors } = await prefilterByMcap(symbols, { minUsd: MIN_MCAP, quote });
  if (errors > 0) return quelleFehlt('quote-batch-fehler', errors + ' Yahoo quote batch(es) failed.');

  const sel = selectRefill({
    members, memberNames: wl.stocks.map((e) => (e && e.name) || ''), marketCaps: kept, listing, target: args.target,
    snapshotOf: (t) => readJson(path.join(args.snapshots, safeSnapshotFilename(t))),
    classifyOpts: { maxAgeDays: args.maxAgeDays, now },
  });
  const at = new Date(now).toISOString();
  const rows = sel.added.map((x) => ({
    ticker: x.ticker, yahoo_symbol: x.ticker, name: x.name, marketCapUsd: x.marketCapUsd,
    added_via: 'smallcap-refill', added_at: at,
  }));
  Object.assign(report, { frei: sel.need, imBand: sel.inBand, hinzugefuegt: rows.map((r) => ({ ticker: r.ticker, marketCapUsd: r.marketCapUsd })),
    ausgeschlossen: sel.excluded, listingTeilweise: !!listing.partial });

  console.log(`Small-cap refill: ${members.length} on the list, ${sel.need} free slots, ${sel.inBand} candidates in the band, `
    + `${rows.length} added${sel.excluded.length ? ', ' + sel.excluded.length + ' skipped (reconcile would remove them)' : ''}.`);
  for (const r of rows) console.log(`    + ${r.ticker} (${Math.round(r.marketCapUsd / 1e6)} Mio. USD)`);
  if (rows.length < sel.need) {
    console.log(`::warning::Small-cap refill found only ${rows.length} of ${sel.need} names (listing partial: ${!!listing.partial}).`);
  }

  if (!args.dryRun && rows.length) {
    const out = Object.assign({}, wl, { stocks: wl.stocks.concat(rows) });
    if (out._meta && typeof out._meta === 'object' && 'count' in out._meta) {
      out._meta = Object.assign({}, out._meta, { count: out.stocks.length });
    }
    out.lastRefill = at;
    out.lastRefillAdded = rows.map((r) => r.ticker);
    writeFileAtomic(args.watchlist, JSON.stringify(out, null, 2));
    report.geschrieben = true;
    console.log('  Written: ' + args.watchlist);
  } else if (args.dryRun) {
    console.log('  (dry-run, nothing written)');
  }
  report.nachher = report.geschrieben ? members.length + rows.length : members.length;
  writeReport();
  return 0;
}

if (require.main === module) {
  main().then((code) => process.exit(code), (e) => {
    console.error('::error::Small-cap refill failed: ' + (e && e.message));
    process.exit(1);
  });
}

module.exports = { selectRefill, issuerOfListingName, parseArgs, main };
