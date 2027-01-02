'use strict';
/**
 * scripts/sec-foreign-fetch.js: the printed statements of single foreign filings (20-F, 40-F, 6-K) that SEC's quarterly data sets do not hold yet (W17, shadow).
 *
 * The data sets end with the last closed quarter. For every filing on the list: FilingSummary.xml and the statement pages it names, gzipped into
 * <pages>/<cik>/<accn>/, at most five requests a second, one attempt each; stops after three refusals in a row. A cached page is never fetched again, so a
 * second run without --fetch only reads. The result has the shape of scripts/sec-foreign-sets.js, so that lib/sec-foreign-statements.js reads both.
 *
 *   node scripts/sec-foreign-fetch.js --list <filings.json> --pages <dir> --out <file.json.gz> [--fetch yes] [--max 1500]
 *
 * filings.json: [{ cik, accn, form, filed, period }]. The contact for SEC comes only from the environment setting SEC_CONTACT.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { foreignPages, readForeignPage } = require('../lib/sec-foreign-page.js');

const SPACING_MS = 200; // five requests a second
/** A whole file, not a refusal page or a cut-off answer: SEC can send both with status 200. */
const whole = (name, body) => (name === 'FilingSummary.xml' ? /<FilingSummary[\s>]/.test(body) && /<\/FilingSummary>\s*$/.test(body) : /class="report"/.test(body) && /<\/html>/i.test(body));
const FILE = /^(FilingSummary\.xml|R\d+\.htm)$/;

/**
 * Loads one file of a filing, from the cache or, when asked to, from SEC.
 * @param {{pages: string, fetch: boolean, max: number}} opt Folder of the cache, whether to fetch, and the limit of requests.
 * @returns {{get: function(object, string): Promise<string|null>, stats: object}} get gives the text or null; stats counts what happened.
 */
function loader(opt) {
  const stats = { fetched: 0, cached: 0, failed: [] }, agent = opt.fetch ? assertSecContact() : null;
  let last = 0, refused = 0;
  const get = async (filing, name) => {
    if (!FILE.test(name) || !/^\d{10}$/.test(filing.cik) || !/^\d{10}-\d{2}-\d{6}$/.test(filing.accn)) throw new Error('not a file of a filing: ' + filing.accn + ' ' + name);
    const dir = path.join(opt.pages, filing.cik, filing.accn), target = path.join(dir, name + '.gz');
    if (fs.existsSync(target)) {
      const text = zlib.gunzipSync(fs.readFileSync(target)).toString('utf8');
      if (!whole(name, text)) { stats.failed.push(filing.accn + ' ' + name + ' cached-file-not-whole'); return null; }
      stats.cached++; return text;
    }
    if (!opt.fetch) { stats.failed.push(filing.accn + ' ' + name + ' not-in-the-cache'); return null; }
    if (stats.fetched >= opt.max) throw new Error('limit of requests reached');
    const wait = last + SPACING_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    last = Date.now(); stats.fetched++;
    let status = 0, body = null;
    try {
      const res = await fetch('https://www.sec.gov/Archives/edgar/data/' + Number(filing.cik) + '/' + filing.accn.replace(/-/g, '') + '/' + name, { headers: { 'User-Agent': agent }, signal: AbortSignal.timeout(60000) });
      status = res.status; if (res.ok) body = Buffer.from(await res.arrayBuffer());
      if (body && !whole(name, body.toString('utf8'))) { body = null; status = 'not-the-file'; }
    } catch (e) { status = e.name; }
    if (!body) { stats.failed.push(filing.accn + ' ' + name + ' ' + status); if (++refused >= 3) throw new Error('three refusals in a row'); return null; }
    refused = 0; fs.mkdirSync(dir, { recursive: true }); writeFileAtomic(target, zlib.gzipSync(body));
    return body.toString('utf8');
  };
  return { get, stats };
}

/**
 * One filing in the shape of the data sets.
 * @param {object} filing Entry of the list. @param {function(object, string): Promise<string|null>} get Loader of its files.
 * @returns {Promise<{filing: object}|{reason: string}>} The filing with its statements, or why it has none.
 */
async function readFiling(filing, get) {
  const summary = await get(filing, 'FilingSummary.xml');
  if (!summary) return { reason: 'no-filing-summary' };
  const pages = foreignPages(summary), statements = [], problems = [];
  // Many 6-K and some 40-F tag only their cover; the statements hang on them as plain documents.
  if (!pages.length) return { reason: 'only-the-cover-is-structured' };
  for (const page of pages) {
    const html = await get(filing, page.file);
    if (!html) return { reason: 'page-missing', detail: page.file }; // half a filing is no filing: another page could be the total
    const read = readForeignPage(html);
    if (read.reason) problems.push(page.file + ':' + read.reason); else statements.push({ kind: page.kind, report: page.report, rows: read.rows, days: read.days });
  }
  return { filing: { form: filing.form, filed: filing.filed, period: filing.period, fye: null, source: 'page', ...(problems.length ? { problems } : {}), statements } };
}

async function main(argv) {
  const opt = { max: '1500' }, names = { '--list': 'list', '--pages': 'pages', '--out': 'out', '--fetch': 'fetch', '--max': 'max' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.list || !opt.pages || !opt.out) { console.error('missing arguments: --list, --pages and --out are required'); return 2; }
  const { get, stats } = loader({ pages: opt.pages, fetch: opt.fetch === 'yes', max: Number(opt.max) }), out = {}, without = [];
  try {
    for (const f of JSON.parse(fs.readFileSync(opt.list, 'utf8'))) {
      const r = await readFiling(f, get);
      (out[f.cik] ||= {})[f.accn] = r.filing || { form: f.form, filed: f.filed, period: f.period, fye: null, source: 'page', reason: r.reason, statements: [] };
      if (!r.filing) without.push({ cik: f.cik, accn: f.accn, ...r });
    }
  } catch (e) { console.error('stopped: ' + e.message + '; ' + stats.failed.slice(-3).join('; ')); return 1; }
  writeFileAtomic(opt.out, zlib.gzipSync(JSON.stringify(out)));
  console.log(JSON.stringify({ filings: Object.values(out).reduce((a, f) => a + Object.keys(f).length, 0), without, ...stats }));
  return stats.failed.length ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { loader, readFiling };
