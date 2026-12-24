'use strict';
/**
 * scripts/sec-instance-fetch.js: fetches the XBRL instances of the 10-Q and 10-K filings that companyfacts leaves out (W17, shadow).
 *
 * Only for firms whose newest report is missing there (read from the listings of the last official report), only filings of the
 * last `--from` day on, at most four requests a second, one attempt each; it stops after three refusals in a row and before the
 * cache passes its size limit. A cached filing is not fetched again.
 *
 *   node scripts/sec-instance-fetch.js --sec <dir with facts/ and subs/> --listings <listings.json> --out <cache dir>
 *     [--from 2022-06-01] [--as-of YYYY-MM-DD] [--only TICKER,TICKER] [--max-mb 150]
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

const readGz = (file) => JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));

/**
 * The 10-Q and 10-K filings of a firm that companyfacts does not carry.
 * @param {object} facts companyfacts. @param {object} subs submissions. @param {string} from First report day. @param {string} asOf Last filing day.
 * @returns {Array<{accn: string, form: string, filed: string, reportDate: string, document: string}>} Newest first.
 */
function missingFilings(facts, subs, from, asOf) {
  const known = new Set(), r = subs.filings.recent, out = [];
  for (const node of Object.values(facts?.facts?.['us-gaap'] || {})) for (const rows of Object.values(node.units)) for (const f of rows) known.add(f.accn);
  for (let i = 0; i < r.form.length; i++) if (/^10-[QK](\/A)?$/.test(r.form[i]) && r.reportDate[i] >= from && r.filingDate[i] <= asOf && r.isInlineXBRL[i] && !known.has(r.accessionNumber[i]))
    out.push({ accn: r.accessionNumber[i], form: r.form[i], filed: r.filingDate[i], reportDate: r.reportDate[i], document: r.primaryDocument[i] });
  return out;
}

async function main(argv) {
  const opt = { from: '2022-06-01', maxMb: '150', asOf: new Date().toISOString().slice(0, 10) }, names = { '--sec': 'sec', '--listings': 'listings', '--out': 'out', '--from': 'from', '--as-of': 'asOf', '--only': 'only', '--max-mb': 'maxMb' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.sec || !opt.listings || !opt.out) { console.error('missing arguments: --sec, --listings and --out are required'); return 2; }
  const agent = assertSecContact(), only = opt.only ? new Set(opt.only.split(',')) : null;
  const firms = new Map(JSON.parse(fs.readFileSync(opt.listings, 'utf8')).filter((r) => (r.missingAtSource || r.fields.revenue.reason === 'filing-not-in-companyfacts') && (!only || only.has(r.ticker))).map((r) => [r.cik, r.ticker]));
  let bytes = 0, fetched = 0, refused = 0, cached = 0;
  const failed = [];
  for (const [cik, ticker] of [...firms].sort()) {
    const file = (d) => path.join(opt.sec, d, cik + '.json.gz');
    for (const f of missingFilings(fs.existsSync(file('facts')) ? readGz(file('facts')) : null, readGz(file('subs')), opt.from, opt.asOf)) {
      const target = path.join(opt.out, cik, f.accn + '.xml.gz');
      if (fs.existsSync(target)) { cached++; bytes += fs.statSync(target).size; continue; }
      if (bytes > Number(opt.maxMb) * 1e6) { console.error('size limit reached before ' + ticker + ' ' + f.accn); return 1; }
      const url = 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + f.accn.replace(/-/g, '') + '/' + f.document.replace(/\.htm$/, '_htm.xml');
      await new Promise((resolve) => setTimeout(resolve, 260));
      let status = 0, body = null;
      try { const res = await fetch(url, { headers: { 'User-Agent': agent } }); status = res.status; if (res.ok) body = Buffer.from(await res.arrayBuffer()); } catch (e) { status = e.name; }
      if (!body) { failed.push(ticker + ' ' + f.accn + ' ' + status); if (++refused >= 3) { console.error('three refusals in a row, stopped: ' + failed.join('; ')); return 1; } continue; }
      refused = 0; fetched++;
      const gz = zlib.gzipSync(body); bytes += gz.length;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      writeFileAtomic(target, gz);
      writeFileAtomic(target.replace(/\.xml\.gz$/, '.json'), JSON.stringify({ cik, ...f }) + '\n');
    }
  }
  console.log(JSON.stringify({ firms: firms.size, fetched, cached, megabytes: Math.round(bytes / 1e5) / 10, failed }));
  return failed.length ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { missingFilings };
