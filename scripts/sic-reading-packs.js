'use strict';
/**
 * scripts/sic-reading-packs.js: one evidence pack per US firm that has to be read (W17 step 5c, shadow). The only network code.
 *
 * Firms whose SEC code is not released in configs/sic-code-release.json, or that have no code, get a pack from their newest
 * annual report: description, segment part, revenue splits. No vendor word and no board of today goes into a pack.
 * SEC only, at most 3 requests per second, stops on repeated 403/429 and on low disk. Raw filings are not stored.
 *
 *   node scripts/sic-reading-packs.js --sec <dir with subs/ and ciks.json> --universe <filter/universum.json> --out <dir outside the repo>
 *     [--before 2026-12-19] [--pilot N --seed S] [--only CIK,CIK] [--redo] [--detail]
 *
 * --detail is for a second reading of firms whose first excerpt did not carry the deciding fact: each pack also gets the revenue rows of
 * the income statement, tables that split sales by goods, and the note on the nature of the business. Use a new --out and --only; without
 * --detail a pack is the same as before.
 *
 * Output: <out>/<CIK>.json, <out>/index.json, <out>/log.jsonl. A firm with a pack is skipped on the next run unless --redo.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), crypto = require('node:crypto');
const P = require('../lib/sec-business-pack.js');
const { indexSicRelease, releaseFor, countRelease } = require('../lib/sic-release.js');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { inStartList } = require('../lib/us-start-list.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

const GAP_MS = 340, MIN_FREE_BYTES = 40e9, MAX_DOC_BYTES = 80e6;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0, refused = 0;

class Stop extends Error {}

/** One document from www.sec.gov; null when it is not there. */
async function get(urlPath) {
  const url = new URL(urlPath, 'https://www.sec.gov');
  if (url.host !== 'www.sec.gov' || url.protocol !== 'https:') throw new Error('not an SEC address');
  for (let attempt = 1; ; attempt++) {
    const wait = last + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    let res;
    try {
      res = await fetch(url, { headers: { 'User-Agent': assertSecContact() }, redirect: 'error', signal: AbortSignal.timeout(90000) });
      if (res.ok) {
        if (Number(res.headers.get('content-length')) > MAX_DOC_BYTES) throw new Error('document too large');
        const text = await res.text();
        refused = 0;
        return text;
      }
    } catch (e) { if (attempt >= 3) throw new Error('fetch failed: ' + e.name); await sleep(2000 * attempt); continue; }
    if (res.status === 404) return null;
    if (res.status === 403 || res.status === 429) { if (++refused >= 4) throw new Stop('SEC refused ' + refused + ' times in a row (HTTP ' + res.status + ')'); await sleep(30000 * refused); continue; }
    if (attempt >= 3) throw new Error('HTTP ' + res.status);
    await sleep(2000 * attempt);
  }
}

const folder = (cik, accn) => '/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/';

/** Description lines of one filing: the primary document, for a 40-F its annual information form exhibit. */
async function description(f, base, docs) {
  if (!f.form.startsWith('40-F')) {
    const html = f.doc ? await get(base + f.doc) : null;
    return { url: base + f.doc, section: html ? P.findSection(P.htmlToLines(html), f.form) : { state: 'document-not-found' }, detail: () => (html ? P.detail(P.htmlToLines(html, { wholeRows: true })) : { state: 'document-not-found' }) };
  }
  const exhibits = docs.filter((d) => /^EX-(99|1)(\.|$)/i.test(d.type) && /\.html?$/i.test(d.path))
    .sort((a, b) => Number(/annual information|\baif\b/i.test(b.description)) - Number(/annual information|\baif\b/i.test(a.description)));
  let state = 'no-annual-information-form-exhibit';
  for (const d of exhibits.slice(0, 4)) {
    const html = await get(d.path);
    if (!html) continue;
    const lines = P.htmlToLines(html);
    if (!/annual information form/i.test(lines.slice(0, 80).join(' '))) continue;
    const section = P.findSection(lines, f.form);
    if (section.state === 'ok') return { url: d.path, section };
    state = section.state;
  }
  return { url: base + f.doc, section: { state } };
}

/** Revenue split of one filing from its instance and labels. */
async function revenue(f, cik, docs) {
  const inst = docs.find((d) => d.type === 'EX-101.INS') || docs.find((d) => /XBRL INSTANCE/i.test(d.description));
  if (!inst) return { segment: { state: 'no-xbrl-instance' }, product: { state: 'no-xbrl-instance' }, consolidated: null };
  const xml = await get(inst.path);
  if (!xml) return { segment: { state: 'instance-not-found' }, product: { state: 'instance-not-found' }, consolidated: null };
  const lab = docs.find((d) => d.type === 'EX-101.LAB') || docs.find((d) => d.type === 'EX-101.SCH');
  const labels = P.parseLabels(lab ? await get(lab.path) : '');
  return P.revenueSplit(xml, { cik, periodEnd: f.period, labels });
}

/** The pack of one firm. Newest filing first; an amendment is used only if it carries the item. */
async function pack(firm, subs, before, titles, withDetail = false) {
  const base = { name: subs.name, cik: firm.cik, sic: firm.sic || null, sicTitle: titles[String(firm.sic || '').padStart(4, '0')]?.title || subs.sicDescription || null };
  const filings = P.annualFilings(subs, before);
  if (!filings.length) return { ...base, filing: { state: 'no-annual-report-before-' + before }, description: { state: 'no-filing' }, segmentPart: { state: 'no-filing' }, revenue: { segment: { state: 'no-filing' }, product: { state: 'no-filing' }, consolidated: null } };
  let chosen = null;
  for (const f of filings.slice(0, 4)) {
    const dir = folder(firm.cik, f.accn), index = await get(dir + f.accn + '-index.htm');
    const docs = index ? P.parseIndex(index) : [];
    const d = await description(f, dir, docs);
    if (!chosen) chosen = { f, d, docs };
    if (d.section.state === 'ok') { chosen = { f, d, docs }; break; }
    if (!f.form.endsWith('/A')) { chosen = { f, d, docs }; break; }
  }
  const { f, d, docs } = chosen;
  const text = d.section.state === 'ok' ? P.describe(d.section.lines) : { opening: { state: d.section.state }, segmentPart: { state: 'no-description' } };
  // The annual information form of a 40-F carries no financial statements, so it has no detail to give.
  const detail = withDetail ? { detail: d.detail ? d.detail() : { state: 'no-statements-in-this-document' } } : {};
  return P.fitPack({ ...base, filing: { state: 'ok', form: f.form, period: f.period, filed: f.filed, url: 'https://www.sec.gov' + d.url }, description: text.opening, segmentPart: text.segmentPart, revenue: await revenue(f, firm.cik, docs), ...detail }, withDetail ? 8000 : 5000);
}

/** Listings of the universe that go through the chain (on a board, or started), with CIK and SEC code. */
function listings(sec, universe) {
  const byTicker = new Map(), subs = new Map();
  for (const [cik, ts] of Object.entries(JSON.parse(fs.readFileSync(path.join(sec, 'ciks.json'), 'utf8')).ciks)) for (const t of ts) byTicker.set(t, cik);
  const rows = [];
  for (const u of JSON.parse(fs.readFileSync(universe, 'utf8')).rows) {
    const cik = inStartList(u) && byTicker.get(u.t);
    if (!cik) continue;
    const s = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(sec, 'subs', cik + '.json.gz'))));
    rows.push({ ticker: u.t, cik, sic: String(s.sic || '') });
    subs.set(cik, path.join(sec, 'subs', cik + '.json.gz'));
  }
  return { rows, subs };
}

function freeBytes(dir) { const s = fs.statfsSync(dir); return s.bavail * s.bsize; }

async function main(argv) {
  const opt = { before: '2026-12-19', seed: '20261222-packs' }, names = { '--sec': 'sec', '--universe': 'universe', '--out': 'out', '--before': 'before', '--pilot': 'pilot', '--seed': 'seed', '--only': 'only' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--redo') { opt.redo = true; continue; }
    if (argv[i] === '--detail') { opt.detail = true; continue; }
    if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; }
    opt[names[argv[i]]] = argv[++i];
  }
  if (!opt.sec || !opt.universe || !opt.out) { console.error('missing --sec, --universe or --out'); return 2; }
  assertSecContact();
  const release = indexSicRelease(require('../configs/sic-code-release.json')), titles = require('../configs/sic-board-map.json').codes;
  const { rows, subs } = listings(opt.sec, opt.universe);
  // A wrong universe file matches no firm; without this stop it would replace the index of all packs by an empty one.
  if (!rows.length) { console.error('no firm of the universe has a CIK, nothing written'); return 1; }
  console.log('release ' + release.version + ': ' + JSON.stringify(countRelease(rows, release)));
  const firms = [...new Map(rows.filter((r) => releaseFor(r.sic, release).state === 'read').map((r) => [r.cik, r])).values()];
  const rank = (cik) => crypto.createHash('sha256').update(opt.seed + ':' + cik).digest('hex');
  let todo = opt.only ? firms.filter((f) => opt.only.split(',').includes(f.cik)) : opt.pilot ? [...firms].sort((a, b) => (rank(a.cik) < rank(b.cik) ? -1 : 1)).slice(0, Number(opt.pilot)) : firms;
  fs.mkdirSync(opt.out, { recursive: true });
  const file = (cik) => path.join(opt.out, cik + '.json');
  if (!opt.redo) todo = todo.filter((f) => !fs.existsSync(file(f.cik)));
  console.log('firms to read ' + firms.length + ', in this run ' + todo.length);
  const log = (o) => fs.appendFileSync(path.join(opt.out, 'log.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...o }) + '\n');
  let done = 0, failed = 0, stopped = null;
  for (const firm of todo) {
    if (freeBytes(opt.out) < MIN_FREE_BYTES) { stopped = 'free disk below 40 GB'; break; }
    try {
      const p = await pack(firm, JSON.parse(zlib.gunzipSync(fs.readFileSync(subs.get(firm.cik)))), opt.before, titles, opt.detail);
      writeFileAtomic(file(firm.cik), JSON.stringify(p) + '\n');
      done++;
      log({ cik: firm.cik, result: 'pack' });
    } catch (e) {
      // A failed firm gets no pack, so the next run tries it again.
      log({ cik: firm.cik, result: 'failed', error: e.message });
      if (e instanceof Stop) { stopped = e.message; break; }
      failed++;
    }
    if ((done + failed) % 100 === 0) console.log('... ' + done + ' packs, ' + failed + ' failed');
  }
  const index = firms.filter((f) => fs.existsSync(file(f.cik))).map((f) => {
    const p = JSON.parse(fs.readFileSync(file(f.cik), 'utf8'));
    return { cik: f.cik, name: p.name, form: p.filing.form || null, chars: JSON.stringify(p).length, filing: p.filing.state, description: p.description.state, segmentPart: p.segmentPart.state, segment: p.revenue.segment.state, product: p.revenue.product.state };
  });
  writeFileAtomic(path.join(opt.out, 'index.json'), JSON.stringify({ release: release.version, before: opt.before, firmsToRead: firms.length, packs: index.length, withoutPack: firms.length - index.length, firms: index }) + '\n');
  const tally = (k) => index.reduce((o, r) => ((o[r[k]] = (o[r[k]] || 0) + 1), o), {});
  console.log(JSON.stringify({ packsThisRun: done, failed, stopped, packs: index.length, withoutPack: firms.length - index.length, overLimit: index.filter((r) => r.chars > (opt.detail ? 8000 : 5000)).length,
    description: tally('description'), segmentPart: tally('segmentPart'), segment: tally('segment'), product: tally('product'), form: tally('form') }, null, 1));
  return stopped || failed ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { listings };
