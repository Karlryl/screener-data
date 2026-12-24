'use strict';
/**
 * scripts/sec-quarter-series-seed.js: the first kept series of scripts/sec-latest-report.js from raw SEC data on disk (W17 step 2c). Run by hand.
 *
 * Reads what the full reader reads (scripts/sec-official-report.js) and keeps of it what the daily step needs: the printed income statements behind
 * the newest eight quarters. A firm of which a report is not on disk is left waiting; the daily step fetches that report from SEC. No network here.
 *
 *   node scripts/sec-quarter-series-seed.js --sec <dir with facts/, subs/, face/> --print <output of scripts/sec-statement-sets.js> --instances <dir>
 *     --listings <listings.json of the full reader> --as-of YYYY-MM-DD --out external-data/sec-quarter-series-state.ndjson.gz [--only CIK,CIK]
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { loadFacts, printedSets } = require('./sec-official-report.js');
const { statementPages, readPage } = require('../lib/sec-statement-page.js');
const { fromPage } = require('../lib/sec-printed-lines.js');
const { signature } = require('../lib/sec-latest-report.js');
const { updateSeries } = require('../lib/sec-quarter-series.js');
const { seriesStateText, VERSION } = require('./sec-latest-report.js');

const text = (file) => zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');

/** companyfacts and submissions as SEC showed them on a day. */
function asOnDay(facts, subs, asOf) {
  const gaap = {};
  for (const [concept, node] of Object.entries(facts?.facts?.['us-gaap'] || {})) {
    const units = Object.fromEntries(Object.entries(node.units || {}).map(([u, rows]) => [u, rows.filter((f) => f.filed <= asOf)]).filter(([, rows]) => rows.length));
    if (Object.keys(units).length) gaap[concept] = { units };
  }
  const r = subs.filings.recent, at = r.form.map((_f, i) => i).filter((i) => r.filingDate[i] <= asOf);
  return { facts: facts && { ...facts, facts: { ...facts.facts, 'us-gaap': gaap } }, subs: { ...subs, filings: { ...subs.filings, recent: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Array.isArray(v) ? at.map((i) => v[i]) : v])) } } };
}

/**
 * The kept series of one firm on a day.
 * @param {string} cik Ten digits. @param {{sec: string, print: string, instances: string, asOf: string}} opt Folders and data day.
 * @returns {Promise<object>} Entry as updateSeries gives it.
 */
async function seedFirm(cik, opt) {
  const file = path.join(opt.sec, 'subs', cik + '.json.gz'), day = asOnDay(loadFacts(opt, cik), JSON.parse(text(file)), opt.asOf), sets = printedSets(opt.print, cik), dir = (accn) => path.join(opt.sec, 'face', cik, accn);
  const statements = async (accn) => {
    if (sets[accn]) return sets[accn];
    if (!fs.existsSync(dir(accn))) return null;
    const pages = statementPages(text(path.join(dir(accn), 'FilingSummary.xml.gz')));
    return pages.income.map((name) => fromPage(readPage(text(path.join(dir(accn), name + '.gz'))), 'income'));
  };
  // A correction that companyfacts does not carry is taken as one of the text alone, as the full reader does; a missing report is waited for.
  const form = (accn) => day.subs.filings.recent.form[day.subs.filings.recent.accessionNumber.indexOf(accn)];
  return updateSeries(undefined, { ...day, instances: [], prints: {}, asOf: opt.asOf, sig: signature(day.subs, opt.asOf), version: VERSION, seed: true }, { statements, instance: async (accn) => (form(accn).endsWith('/A') ? {} : null) });
}

async function main(argv) {
  const opt = {}, names = { '--sec': 'sec', '--print': 'print', '--instances': 'instances', '--listings': 'listings', '--as-of': 'asOf', '--out': 'out', '--only': 'only' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  const lacking = ['sec', 'print', 'instances', 'listings', 'asOf', 'out'].filter((k) => !opt[k]);
  if (lacking.length) { console.error('missing arguments: ' + lacking.join(', ')); return 2; }
  const only = opt.only && new Set(opt.only.split(',')), firms = {}, count = {};
  for (const cik of [...new Set(JSON.parse(fs.readFileSync(opt.listings, 'utf8')).map((r) => r.cik))].filter((c) => !only || only.has(c)).sort()) {
    firms[cik] = await seedFirm(cik, opt);
    const k = firms[cik].firm ? 'series' : firms[cik].reason; count[k] = (count[k] || 0) + 1;
  }
  const out = zlib.gzipSync(seriesStateText({ firms }), { level: 9 });
  writeFileAtomic(opt.out, out);
  console.log(JSON.stringify({ firms: Object.keys(firms).length, megabytes: Math.round(out.length / 1e5) / 10, ...count }));
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error('[sec-quarter-series-seed] ' + e.message); process.exitCode = 1; });
module.exports = { seedFirm, asOnDay };
