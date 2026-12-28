'use strict';
/**
 * scripts/sec-statement-fetch.js: fetches the printed statements of the filings that SEC's data sets do not hold yet (W17, shadow).
 *
 * The data sets (scripts/sec-statement-sets.js) end with the last closed quarter. For every later filing, and for the newest 10-Q and 10-K
 * where a set lacks them: FilingSummary.xml and the pages it lists for income, cash flow and balance sheet into <sec>/face/<cik>/<accn>/, gzipped. Below three
 * requests a second, one attempt each; stops after three refusals in a row and before the size limit. A cached page is not fetched again.
 *
 *   node scripts/sec-statement-fetch.js --sec <dir with facts/ and subs/> --listings <listings.json> --as-of YYYY-MM-DD
 *     --print <output of sec-statement-sets.js> [--breakdowns yes] [--since YYYY-MM-DD] [--instances <dir>] [--only TICKER,TICKER] [--max-mb 400]
 *
 * --breakdowns yes: only the oil and gas producers (lib/sec-hedge-revenue.js) and only the income statement of every report of the last
 * BREAKDOWN_DAYS, into <sec>/breakdown/<cik>/<accn>/. The data sets leave out the rows a filer tags by product; the page prints them.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { isAccession } = require('../lib/sec-names.js');
const { statementPages } = require('../lib/sec-statement-page.js');
const { newestReports } = require('../lib/sec-official-statements.js');
const { isProducer } = require('../lib/sec-hedge-revenue.js');
const { loadFacts, printedSets } = require('./sec-official-report.js');

const SPACING_MS = 350;
/** Thirteen quarters and the filing before them, which a fourth quarter may be calculated from. */
const BREAKDOWN_DAYS = 1500;

async function main(argv) {
  const opt = { maxMb: '400', since: '0000' }, names = { '--sec': 'sec', '--listings': 'listings', '--as-of': 'asOf', '--print': 'print', '--since': 'since', '--instances': 'instances', '--only': 'only', '--max-mb': 'maxMb', '--breakdowns': 'breakdowns' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.sec || !opt.listings || !opt.asOf || !opt.print) { console.error('missing arguments: --sec, --listings, --as-of and --print are required'); return 2; }
  const agent = assertSecContact(), only = opt.only ? new Set(opt.only.split(',')) : null, firms = new Map();
  for (const r of JSON.parse(fs.readFileSync(opt.listings, 'utf8'))) if (/^(ok|registrant-history-unclear|withdrawn-by-issuer)$/.test(r.status) && (!only || only.has(r.ticker))) firms.set(r.cik, r.ticker);
  let last = 0, bytes = 0, fetched = 0, cached = 0, refused = 0, filings = 0;
  const failed = [], noPage = [];
  const get = async (dir, base, name) => {
    const target = path.join(dir, name + '.gz');
    if (fs.existsSync(target)) { cached++; const gz = fs.readFileSync(target); bytes += gz.length; return zlib.gunzipSync(gz).toString('utf8'); }
    if (bytes > Number(opt.maxMb) * 1e6) throw new Error('size limit reached at ' + base);
    const wait = last + SPACING_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    last = Date.now();
    let status = 0, body = null;
    try { const res = await fetch(base + name, { headers: { 'User-Agent': agent }, signal: AbortSignal.timeout(60000) }); status = res.status; if (res.ok) body = Buffer.from(await res.arrayBuffer()); } catch (e) { status = e.name; }
    if (!body) { failed.push(base + name + ' ' + status); if (status !== 404 && ++refused >= 3) throw new Error('three refusals in a row'); return null; }
    refused = 0; fetched++;
    const gz = zlib.gzipSync(body); bytes += gz.length;
    fs.mkdirSync(dir, { recursive: true }); writeFileAtomic(target, gz);
    return body.toString('utf8');
  };
  try {
    for (const [cik, ticker] of [...firms].sort()) {
      const file = path.join(opt.sec, 'subs', cik + '.json.gz');
      if (opt.breakdowns && !(fs.existsSync(file) && isProducer(JSON.parse(zlib.gunzipSync(fs.readFileSync(file))).sic))) continue;
      let facts;
      // An own XBRL file without its note: this firm is named, the others go on.
      try { facts = loadFacts(opt, cik); } catch (e) { failed.push('https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/ ' + e.message); continue; }
      const reports = newestReports(facts, { asOf: opt.asOf });
      const held = new Set(opt.breakdowns ? [] : Object.keys(printedSets(opt.print, cik)));
      const old = opt.breakdowns ? new Date(Date.parse(opt.asOf) - BREAKDOWN_DAYS * 864e5).toISOString().slice(0, 10) : '0000';
      for (const { accn } of reports.all.filter((r) => r.filed >= opt.since && r.filed >= old && !held.has(r.accn))) {
        if (!isAccession(accn)) { failed.push('https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/ unusable accession number ' + JSON.stringify(accn)); continue; }
        const dir = path.join(opt.sec, opt.breakdowns ? 'breakdown' : 'face', cik, accn), base = 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/';
        filings++;
        const summary = await get(dir, base, 'FilingSummary.xml');
        if (!summary) continue;
        const pages = statementPages(summary);
        const kinds = opt.breakdowns ? ['income'] : ['income', 'cash', 'balance'];
        for (const kind of kinds) if (!pages[kind].length) noPage.push(ticker + ' ' + accn + ' ' + kind);
        for (const name of kinds.flatMap((kind) => pages[kind])) await get(dir, base, name);
      }
    }
  } catch (e) { console.error('stopped: ' + e.message + '; ' + failed.slice(-3).join('; ')); return 1; }
  console.log(JSON.stringify({ firms: firms.size, filings, fetched, cached, megabytes: Math.round(bytes / 1e5) / 10, noPage, failed }));
  return failed.length ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
module.exports = {};
