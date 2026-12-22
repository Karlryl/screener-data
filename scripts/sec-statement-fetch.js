'use strict';
/**
 * scripts/sec-statement-fetch.js: fetches the printed income and cash flow statements of each firm's newest 10-Q and newest 10-K (W17, shadow).
 *
 * Three small pages a filing (FilingSummary.xml and the statement pages it lists) into <sec>/face/<cik>/<accn>/, gzipped. Below three
 * requests a second, one attempt each; stops after three refusals in a row and before the size limit. A cached page is not fetched again.
 *
 *   node scripts/sec-statement-fetch.js --sec <dir with facts/ and subs/> --listings <listings.json> --as-of YYYY-MM-DD
 *     [--instances <dir>] [--only TICKER,TICKER] [--max-mb 400]
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { statementPages } = require('../lib/sec-statement-page.js');
const { newestReports } = require('../lib/sec-official-statements.js');
const { loadFacts } = require('./sec-official-report.js');

const SPACING_MS = 350;

async function main(argv) {
  const opt = { maxMb: '400' }, names = { '--sec': 'sec', '--listings': 'listings', '--as-of': 'asOf', '--instances': 'instances', '--only': 'only', '--max-mb': 'maxMb' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.sec || !opt.listings || !opt.asOf) { console.error('missing arguments: --sec, --listings and --as-of are required'); return 2; }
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
    if (!body) { failed.push(base + name + ' ' + status); if (++refused >= 3) throw new Error('three refusals in a row'); return null; }
    refused = 0; fetched++;
    const gz = zlib.gzipSync(body); bytes += gz.length;
    fs.mkdirSync(dir, { recursive: true }); writeFileAtomic(target, gz);
    return body.toString('utf8');
  };
  try {
    for (const [cik, ticker] of [...firms].sort()) {
      const reports = newestReports(loadFacts(opt, cik), { asOf: opt.asOf });
      for (const accn of new Set([reports.quarter, reports.year].filter(Boolean).map((r) => r.accn))) {
        const dir = path.join(opt.sec, 'face', cik, accn), base = 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/';
        filings++;
        const summary = await get(dir, base, 'FilingSummary.xml');
        if (!summary) continue;
        const pages = statementPages(summary);
        if (!pages.income.length || !pages.cash.length) noPage.push(ticker + ' ' + accn + (pages.income.length ? ' cash' : ' income'));
        for (const name of [...pages.income, ...pages.cash]) await get(dir, base, name);
      }
    }
  } catch (e) { console.error('stopped: ' + e.message + '; ' + failed.slice(-3).join('; ')); return 1; }
  console.log(JSON.stringify({ firms: firms.size, filings, fetched, cached, megabytes: Math.round(bytes / 1e5) / 10, noPage, failed }));
  return failed.length ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
module.exports = {};
