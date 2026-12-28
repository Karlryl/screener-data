'use strict';
/**
 * scripts/sec-share-events-fetch.js: what the bulk months do not hold yet (W17 step 5b, shadow).
 *
 *   --step late    Cover pages of periodic reports filed after the newest bulk month, from each filing's XBRL instance.
 *   --step search  SEC full-text search: every 8-K and 6-K that names a split or a change of the receipt ratio, by month.
 *   --step tickers  SEC's own list of tickers by CIK; a firm's single listing is only proven against the whole list.
 *   --step lists   The filing lists of further firms (<cache>/more-ciks.json), into <cache>/subs.
 *   --step receipts  For 20-F and 40-F filers whose filing list is cut off: whether an older page of the list has a form F-6.
 *   --step events  The text of those hits, filed up to 120 days before the firm's share count or after it, of older hits whose text is cached
 *                  (`olderNotRead` counts the others), and of 8-Ks with item 2.01, 3.03, 5.01
 *                  or 5.03 filed on or after it or cached, for firms of the list. The text without markup is cached. `checked` names every firm and its day.
 *
 *   node scripts/sec-share-events-fetch.js --step <step> --cache <dir of sec-cover-fetch.js> --subs <dirs with <cik>.json.gz, by comma>
 *     --as-of YYYY-MM-DD
 *
 * At most two and a half requests a second; three failures in a row stop the run. What is cached is not fetched again.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { fetchBuffer } = require('../lib/fetch-retry.js');
const { isAccession, isFileName } = require('../lib/sec-names.js');
const { coverRowsFromInstance, coversOf, newestCover } = require('../lib/sec-official-shares.js');
const { ANNOUNCED_DAYS, plainText, splitSentences } = require('../lib/sec-share-events.js');

const PAUSE_MS = 400, PAGE = 100, PERIODIC = /^(10-K|10-Q|10-KT|10-QT|20-F|40-F)(\/A)?$/, READ_ITEMS = /\b(2\.01|3\.03|5\.01|5\.03)\b/;
const SEARCHES = [
  ['8-K', '"stock split" OR "share split" OR "reverse split" OR "share consolidation" OR "stock dividend" OR "forward split"', '2026-02-01'],
  ['6-K', '"stock split" OR "share split" OR "reverse split" OR "share consolidation" OR "share subdivision" OR "ADS ratio" OR "bonus issue"', '2025-10-01']];
const readGz = (file) => JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
const writeGz = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); writeFileAtomic(file, zlib.gzipSync(JSON.stringify(data))); };

/** Counts failures so that a source that refuses is left alone; 404 is an answer about one file and none of them. */
function getter(agent, load = fetchBuffer) {
  let failed = 0;
  return async (url) => {
    try { const r = await load(url, { headers: { 'User-Agent': agent }, pauseMs: PAUSE_MS, versuche: 3, timeoutMs: 90000 }); failed = 0; return r.body; } catch (e) { if (!/ HTTP 404 /.test(e.message) && ++failed >= 3) throw new Error('three failures in a row, stopped: ' + e.message); console.error(e.message); return null; }
  };
}
const months = (from, to) => { const out = []; for (let d = from.slice(0, 7); d <= to.slice(0, 7);) { const [y, m] = d.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); out.push([d + '-01', last < to ? last : to]); d = m === 12 ? (y + 1) + '-01' : y + '-' + String(m + 1).padStart(2, '0'); } return out; };
const documentUrl = (cik, accn, file) => 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/' + file;

/** Every cover page known so far, bulk months and late filings. */
function allCovers(cache) {
  const covers = new Map(), files = fs.readdirSync(path.join(cache, 'fsn')).filter((n) => n.endsWith('.json.gz')).map((n) => path.join(cache, 'fsn', n));
  const late = path.join(cache, 'late.json.gz');
  if (fs.existsSync(late)) files.push(late);
  for (const file of files) for (const [cik, list] of coversOf(readGz(file))) covers.set(cik, [...(covers.get(cik) || []), ...list]);
  return covers;
}
/** The cached filing lists of several folders (the lane's shared one and an own one), as [cik, file]. */
function filerFiles(dirs) { const out = new Map(); for (const dir of dirs.split(',')) for (const name of fs.readdirSync(dir)) if (/^\d{10}\.json\.gz$/.test(name) && !out.has(name.slice(0, 10))) out.set(name.slice(0, 10), path.join(dir, name)); return [...out]; }
const listOf = (subs) => { const r = subs.filings.recent; return r.form.map((form, i) => ({ form, filed: r.filingDate[i], accn: r.accessionNumber[i], items: r.items[i] || '', document: r.primaryDocument[i], reportDate: r.reportDate[i], inline: r.isInlineXBRL[i] })); };

async function late(opt, get) {
  const target = path.join(opt.cache, 'late.json.gz'), known = new Set(), files = fs.readdirSync(path.join(opt.cache, 'fsn')).sort(), newest = files.at(-1).slice(0, 7), rows = fs.existsSync(target) ? readGz(target) : { sub: [], num: [], txt: [], dim: [], withoutInstance: [] };
  for (const file of files) for (const list of coversOf(readGz(path.join(opt.cache, 'fsn', file))).values()) for (const c of list) known.add(c.accn);
  // A filing that a bulk month holds by now goes; one that could not be read is asked for again, one without an instance is not.
  const read = new Set(rows.sub.map((s) => s.adsh).filter((accn) => !known.has(accn)));
  rows.withoutInstance = rows.withoutInstance.filter((x) => !x.failed && x.filed.slice(0, 7) > newest);
  const done = new Set(rows.withoutInstance.map((x) => x.accn)), byFiling = (a, b) => ((a.adsh || '') < (b.adsh || '') ? -1 : (a.adsh || '') > (b.adsh || '') ? 1 : 0);
  const keep = () => { for (const k of ['sub', 'num', 'txt']) rows[k] = rows[k].filter((r) => read.has(r.adsh)).sort(byFiling); const used = new Set([...rows.num, ...rows.txt].map((r) => r.dimh)); rows.dim = [...new Map(rows.dim.filter((d) => used.has(d.dimhash)).map((d) => [d.dimhash, d])).values()].sort((a, b) => (a.dimhash < b.dimhash ? -1 : 1)); rows.withoutInstance.sort((a, b) => (a.accn < b.accn ? -1 : 1)); writeGz(target, rows); };
  let fresh = 0;
  for (const [cik, file] of filerFiles(opt.subs)) {
    const subs = readGz(file);
    for (const f of listOf(subs)) {
      if (!PERIODIC.test(f.form) || f.filed.slice(0, 7) <= newest || f.filed > opt.asOf || known.has(f.accn) || read.has(f.accn) || done.has(f.accn)) continue;
      const usable = isAccession(f.accn) && (!f.inline || isFileName(f.document));
      if (!usable) console.error(cik + ' unusable name in the filing list: ' + JSON.stringify([f.accn, f.document]));
      const body = f.inline && usable ? await get(documentUrl(cik, f.accn, f.document.replace(/\.htm$/, '_htm.xml'))) : null;
      let found = null;
      try { found = body && coverRowsFromInstance(body.toString('utf8'), { cik, accn: f.accn, form: f.form, filed: f.filed, period: f.reportDate, name: subs.name }); } catch (e) { console.error(e.message); }
      if (!found) { done.add(f.accn); rows.withoutInstance.push({ cik, accn: f.accn, form: f.form, filed: f.filed, ...((f.inline || !usable) && { failed: true }) }); continue; }
      for (const k of ['sub', 'num', 'txt', 'dim']) rows[k].push(...found[k]);
      read.add(f.accn);
      if (++fresh % 50 === 0) keep();   // so that an interrupted run goes on from here
    }
  }
  keep();
  console.log(JSON.stringify({ lateFilings: rows.sub.length, withoutInstance: rows.withoutInstance.length, failed: rows.withoutInstance.filter((x) => x.failed).length }));
}

async function search(opt, get) {
  const hits = [], totals = [];
  for (const [form, query, from] of SEARCHES) for (const [start, end] of months(from, opt.asOf)) {
    let round = 0, total = null, found = null;
    // The order of the hits can change between two pages: one then comes twice and another not at all. A round counts only if it is
    // complete by itself under one announced total; what an earlier round found may be gone by now and would hide what is missing.
    do for (let at = (total = null, found = new Map(), 0); at < (total ?? 1) && at < 10000; at += PAGE) {
      const url = 'https://efts.sec.gov/LATEST/search-index?q=' + encodeURIComponent(query) + '&dateRange=custom&startdt=' + start + '&enddt=' + end + '&forms=' + form + (at ? '&from=' + at : '');
      const body = await get(url);
      if (!body) throw new Error('search incomplete: ' + form + ' ' + start);
      const r = JSON.parse(body.toString('utf8')).hits;
      if (total !== null && total !== r.total.value) { found.clear(); break; }
      total = r.total.value;
      if (r.total.relation !== 'eq') throw new Error('search total not exact: ' + form + ' ' + start);
      for (const h of r.hits) found.set(h._id, { ciks: h._source.ciks, accn: h._source.adsh, file: h._id.split(':')[1], filed: h._source.file_date, form: h._source.form, type: h._source.file_type });
    } while (found.size !== total && ++round < 3);
    // SEC gives at most 10,000 hits of one search. What is missing here would later count as looked through.
    totals.push([form, start, total]);
    if (found.size !== total) throw new Error('search incomplete: ' + form + ' ' + start + ', ' + found.size + ' of ' + total);
    hits.push(...found.values());
  }
  const sum = totals.reduce((s, t) => s + t[2], 0);
  writeGz(path.join(opt.cache, 'search.json.gz'), { asOf: opt.asOf, complete: true, totals, hits });
  console.log(JSON.stringify({ expected: sum, received: hits.length, documents: new Set(hits.map((h) => h.accn + h.file)).size }));
}

/** Whether a filer ever registered depositary receipts: true, false, or null when its filing list is cut off before the answer. */
function receiptsOf(subs) { return subs.filings.recent.form.some((f) => f.startsWith('F-6')) ? true : subs.filings.files?.length ? null : false; }

/** Filing lists of further firms, named by CIK in <cache>/more-ciks.json; the bulk archive is too large for a few hundred. */
async function lists(opt, get) {
  const dir = path.join(opt.cache, 'subs'), wanted = JSON.parse(fs.readFileSync(path.join(opt.cache, 'more-ciks.json'), 'utf8')), missing = [];
  for (const cik of wanted) {
    const file = path.join(dir, cik + '.json.gz');
    if (fs.existsSync(file)) continue;
    const body = await get('https://data.sec.gov/submissions/CIK' + cik + '.json');
    if (body) writeGz(file, JSON.parse(body.toString('utf8'))); else missing.push(cik);
  }
  console.log(JSON.stringify({ wanted: wanted.length, missing }));
}

async function tickers(opt, get) {
  const body = await get('https://www.sec.gov/files/company_tickers.json'), out = {};
  if (!body) throw new Error('ticker list not loaded');
  for (const e of Object.values(JSON.parse(body.toString('utf8')))) (out[String(e.cik_str).padStart(10, '0')] ||= []).push(e.ticker);
  if (Object.keys(out).length < 5000) throw new Error('ticker list too short: ' + Object.keys(out).length);
  writeFileAtomic(path.join(opt.cache, 'tickers.json'), JSON.stringify({ fetchedAt: new Date().toISOString(), ciks: out }) + '\n');
  console.log(JSON.stringify({ firms: Object.keys(out).length, tickers: Object.values(out).flat().length }));
}

async function receipts(opt, get) {
  const covers = allCovers(opt.cache), found = {};
  for (const [cik, file] of filerFiles(opt.subs)) {
    const cover = newestCover(covers.get(cik), opt.asOf);
    if (!cover || !/^(20-F|40-F)/.test(cover.form)) continue;
    const subs = readGz(file);
    if (receiptsOf(subs) !== null) continue;
    found[cik] = false;
    for (const page of subs.filings.files) { const usable = /^CIK\d{10}-submissions-\d+\.json$/.test(page.name); if (!usable) console.error(cik + ' unusable name of a page of the filing list: ' + JSON.stringify(page.name)); const body = usable ? await get('https://data.sec.gov/submissions/' + page.name) : null; if (!body) { found[cik] = null; break; } if (JSON.parse(body.toString('utf8')).form.some((f) => f.startsWith('F-6'))) { found[cik] = true; break; } }
  }
  writeFileAtomic(path.join(opt.cache, 'receipts.json'), JSON.stringify(found, null, 1) + '\n');
  console.log(JSON.stringify({ checked: Object.keys(found).length, withReceipts: Object.values(found).filter(Boolean).length }));
}

async function events(opt, get) {
  const textFile = (accn, name) => path.join(opt.cache, 'texts', accn, name.replace(/[^\w.-]/g, '_') + '.gz');
  let olderNotRead = 0;
  const target = path.join(opt.cache, 'events.json.gz'), covers = allCovers(opt.cache), { asOf: searched, complete, hits: found } = readGz(path.join(opt.cache, 'search.json.gz')), byCik = new Map(), wanted = [], checked = {};
  if (searched !== opt.asOf) throw new Error('the search ends on ' + searched + ', not on ' + opt.asOf);
  if (!complete) throw new Error('the search is from before its hits were counted: run the search step again');
  for (const h of found) for (const cik of h.ciks) (byCik.get(cik) || byCik.set(cik, []).get(cik)).push(h);
  for (const [cik, file] of filerFiles(opt.subs)) {
    const cover = newestCover(covers.get(cik), opt.asOf);
    if (!cover?.asOf) continue;
    const seen = new Set(), from = new Date(Date.parse(cover.asOf) - ANNOUNCED_DAYS * 86400000).toISOString().slice(0, 10);
    checked[cik] = cover.asOf;
    for (const h of byCik.get(cik) || []) {
      if (seen.has(h.accn + h.file)) continue;
      // What was read once stays: an announcement must not drop out because a newer report moves the day of the count (lib/sec-share-events.js decides whether it is settled).
      if (h.filed < from && !fs.existsSync(textFile(h.accn, h.file))) { olderNotRead++; continue; }
      seen.add(h.accn + h.file); wanted.push({ cik, accn: h.accn, file: h.file, filed: h.filed, form: h.form, type: h.type, items: null });
    }
    for (const f of listOf(readGz(file))) if (f.form.startsWith('8-K') && READ_ITEMS.test(f.items) && f.document && (f.filed >= cover.asOf || fs.existsSync(textFile(f.accn, f.document))) && f.filed <= opt.asOf && !seen.has(f.accn + f.document)) { seen.add(f.accn + f.document); wanted.push({ cik, accn: f.accn, file: f.document, filed: f.filed, form: f.form, type: f.form, items: f.items }); }
  }
  const documents = [], missing = [];
  for (const w of wanted) {
    if (!isAccession(w.accn) || !isFileName(w.file)) { console.error(w.cik + ' unusable name of a report: ' + JSON.stringify([w.accn, w.file])); missing.push(w); continue; }
    const file = textFile(w.accn, w.file);
    if (!fs.existsSync(file)) {
      const body = await get(documentUrl(w.cik, w.accn, w.file));
      if (!body) { missing.push(w); continue; }
      writeGz(file, plainText(body.toString('utf8')));
    }
    documents.push({ ...w, ...splitSentences(readGz(file)) });
    if (documents.length % 100 === 0) console.log(documents.length + ' of ' + wanted.length);
  }
  writeGz(target, { asOf: opt.asOf, following: true, olderNotRead, checked, documents, missing: missing.map((w) => ({ cik: w.cik, accn: w.accn, form: w.form, filed: w.filed })) });
  console.log(JSON.stringify({ wanted: wanted.length, read: documents.length, missing: missing.length, olderNotRead }));
}

async function main(argv) {
  const opt = {}, names = { '--step': 'step', '--cache': 'cache', '--subs': 'subs', '--as-of': 'asOf' }, steps = { late, search, tickers, lists, receipts, events };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!steps[opt.step] || !opt.cache || !opt.subs || !/^\d{4}-\d{2}-\d{2}$/.test(opt.asOf || '')) { console.error('missing arguments: --step late|search|tickers|lists|receipts|events, --cache, --subs and --as-of are required'); return 2; }
  await steps[opt.step](opt, getter(assertSecContact()));
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { PERIODIC, getter, late, search, events, allCovers, months, receiptsOf, filerFiles, listOf };
