'use strict';
/**
 * scripts/us-start-list.js: the start list of the official chain, a shadow step before all others (W17).
 *
 * The chain used to begin with the listings on a board today, so a listing the vendor kept off could never be judged by official evidence.
 * This writes the universe file once more, with `start: true` on every US listing without a board that lib/us-start-list.js starts; the other
 * scripts of the chain take that file as --universe. No network, nothing live reads it. The vendor's reason is joined after all decisions.
 *
 *   node scripts/us-start-list.js --sec <dir with subs/, facts/ and ciks.json> --universe <filter/universum.json> --as-of YYYY-MM-DD
 *     [--earlier-map external-data/sec-ticker-cik-map.json] [--code-map configs/sic-board-map.json] [--code-release configs/sic-code-release.json] [--out outputs/us-start-list]
 *
 * Output: <out>/universum.json (same shape), <out>/start-list.json (started and out, with reason and evidence), <out>/report.json.
 * Exit 0, 1 when an input is missing or unreadable (nothing is written then), 2 on wrong arguments.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { startList, revenueInFacts } = require('../lib/us-start-list.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

const inRepo = (...p) => path.join(__dirname, '..', ...p);
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const readGz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));
const tally = (rows, key) => { const o = {}; for (const r of rows) { const k = key(r); o[k] = (o[k] || 0) + 1; } return Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))); };

function main(argv) {
  const opt = { out: path.join('outputs', 'us-start-list'), earlierMap: inRepo('external-data', 'sec-ticker-cik-map.json'), codeMap: inRepo('configs', 'sic-board-map.json'), codeRelease: inRepo('configs', 'sic-code-release.json') };
  const names = { '--sec': 'sec', '--universe': 'universe', '--as-of': 'asOf', '--earlier-map': 'earlierMap', '--code-map': 'codeMap', '--code-release': 'codeRelease', '--out': 'out' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.sec || !opt.universe || !/^\d{4}-\d{2}-\d{2}$/.test(opt.asOf || '')) { console.error('missing arguments: --sec --universe --as-of YYYY-MM-DD'); return 2; }

  const universe = readJson(opt.universe), list = readJson(path.join(opt.sec, 'ciks.json')), earlier = readJson(opt.earlierMap), codeMap = readJson(opt.codeMap), codeRelease = readJson(opt.codeRelease);
  // An older or empty list would answer every newer ticker with "left"; that is no proof.
  if (!((list.fetchedAt || '').slice(0, 10) >= opt.asOf) || !Array.isArray(list.noCik) || !Object.keys(list.ciks || {}).length) throw new Error('ciks.json is empty, without noCik or fetched before the data day: ' + list.fetchedAt);
  const subsOf = (cik) => readGz(path.join(opt.sec, 'subs', cik + '.json.gz'));
  const { started, out } = startList({ rows: universe.rows, ciks: list.ciks, noCik: list.noCik, subsOf, earlier: earlier.byTicker, codeMap, codeRelease, asOf: opt.asOf });
  for (const s of started) {
    const file = path.join(opt.sec, 'facts', s.cik + '.json.gz');
    if (!fs.existsSync(file)) { s.notes.push('no-companyfacts-file'); continue; }   // not the same as "no revenue"
    const found = revenueInFacts(readGz(file), subsOf(s.cik), opt.asOf);
    if (found === null) s.notes.push('no-figures-for-the-newest-quarters'); else if (!found) s.noRevenueInFacts = true;
  }
  const starts = new Map(started.map((s) => [s.ticker, s])), open = universe.rows.filter((r) => r.c === 'United States' && !/\.[A-Z]+$/.test(r.t) && !r.b);
  if (open.length !== started.length + out.length || new Set([...started, ...out].map((x) => x.ticker)).size !== open.length) throw new Error('started and out do not add up to the listings without a board');
  const rows = universe.rows.map(({ start, alsoOnBoard, ...r }) => (starts.has(r.t) ? { ...r, start: true, ...(starts.get(r.t).alsoOnBoard && { alsoOnBoard: starts.get(r.t).alsoOnBoard }) } : r));

  // The vendor's reason is read only here, to describe the difference.
  const known = new Set(Object.values(list.ciks).flat()), vendor = new Map(open.map((r) => [r.t, r.aus?.[0] || 'none'])), answer = (x) => (x.start ? 'start' : x.reason);
  const report = { asOf: opt.asOf, tickerListFetchedAt: list.fetchedAt || null, earlierMapFetchedAt: earlier.fetchedAt || null, codeMap: codeMap.mapVersion, codeRelease: codeRelease.releaseVersion,
    listingsWithoutBoard: open.length, started: started.length, startedFirms: new Set(started.map((s) => s.cik)).size, out: out.length, outByReason: tally(out, (x) => x.reason),
    alsoOnBoardAbroad: started.filter((s) => s.alsoOnBoard).map((s) => s.ticker + ': ' + s.alsoOnBoard.map((x) => x.ticker + ' on ' + x.board).join(', ')),
    // Asked for are US listings only; the vendor's country may be wrong or the firm may sit abroad and still file with the SEC.
    notAskedOtherCountryWithCik: universe.rows.filter((r) => r.c !== 'United States' && !r.b && !r.t.includes('.') && known.has(r.t)).length,
    startedWithoutRevenueInFacts: started.filter((s) => s.noRevenueInFacts).map((s) => s.ticker), startedWithNotes: started.filter((s) => s.notes.length).map((s) => s.ticker + ': ' + s.notes.join(', ')),
    byVendorReason: tally([...started, ...out], (x) => vendor.get(x.ticker) + ' -> ' + answer(x)), startedTickers: started.map((s) => s.ticker) };
  fs.mkdirSync(opt.out, { recursive: true });
  writeFileAtomic(path.join(opt.out, 'universum.json'), JSON.stringify({ ...universe, rows }));
  writeFileAtomic(path.join(opt.out, 'start-list.json'), JSON.stringify({ asOf: opt.asOf, started, out }, null, 1) + '\n');
  writeFileAtomic(path.join(opt.out, 'report.json'), JSON.stringify(report, null, 1) + '\n');
  console.log(JSON.stringify(report, null, 1));
  return 0;
}

if (require.main === module) { try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error('[us-start-list] ' + e.message); process.exitCode = 1; } }
module.exports = { main };
