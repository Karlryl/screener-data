#!/usr/bin/env node
'use strict';
/**
 * scripts/build-sec-annual-history.js: long annual history per US filer from SEC company facts (docs/sec-annual-history.md).
 *
 * Reads three free SEC sources and writes one JSON row per filer, gzipped:
 *   companyfacts.zip                      every figure of every filer (range reads of scripts/fetch-secbulk.js, or a local copy)
 *   Financial Statement Data Sets         which rows each 10-K prints on its statements, the figures of its own tags and by class of shares, and the industry code
 *   company_tickers.json                  the filers with a ticker today
 *
 *   node scripts/build-sec-annual-history.js [--zip <companyfacts.zip>] [--tickers <company_tickers.json>] [--cache <dir>] [--out <file>] [--all-filers <file>]
 *     [--limit <n>] [--workers <n>] [--newest-quarter <2026q3>] [--accept-loss "<reason>"]
 *
 * --newest-quarter names the last statement set to read, so that a run on a stored archive gives the same file on any later day; without it every closed quarter is asked for,
 * and a set SEC has not published yet (HTTP 404, the newest two only) is named and left out. --cache keeps the cut statement rows per quarter; closed quarters are never read twice. --all-filers also writes the filers without a ticker today
 * (they are read in any case: a changed registrant is found among them). At most four requests a second. SEC_CONTACT must be set.
 * An unreadable entry refuses the output, like the bulk file. So does a result that holds less than the file it would replace (a filer or a period is gone, or a filer
 * ends on an older day): a readable part or an old archive is no error of its own. --accept-loss names the reason and lets it pass.
 */
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { Worker, isMainThread, parentPort } = require('node:worker_threads');
const { createInterface } = require('node:readline');
const zip = require('../lib/zip-stream.js');
const { annualHistory, isUsefulRow, fingerprint, continues, joinFacts } = require('../lib/sec-annual-history.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'external-data', 'sec-annual-history.jsonl.gz');
const TICKERS = 'https://www.sec.gov/files/company_tickers.json';
const SETS = 'https://www.sec.gov/files/dera/data/financial-statement-data-sets/';
const FIRST_YEAR = 2009;      // the first statements in XBRL
const PAUSE_MS = 260;         // below four requests a second
const TEN_K = /^10-KT?(\/A)?$/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Command line options; an unknown one or a missing value is an error. */
function parseArgs(argv) {
  const o = { out: OUT, cache: path.join(os.tmpdir(), 'sec-annual-history'), workers: Math.max(1, Math.min(6, os.cpus().length - 2)), limit: Infinity, zip: null, tickers: null, allFilers: null, acceptLoss: null, newestQuarter: null };
  const names = { '--out': 'out', '--cache': 'cache', '--workers': 'workers', '--limit': 'limit', '--zip': 'zip', '--tickers': 'tickers', '--all-filers': 'allFilers', '--accept-loss': 'acceptLoss', '--newest-quarter': 'newestQuarter' };
  for (let i = 0; i < argv.length; i += 2) {
    const key = names[argv[i]], value = argv[i + 1];
    if (!key || value === undefined || value.startsWith('--')) throw new Error('unknown option or missing value: ' + argv[i]);
    o[key] = key === 'workers' || key === 'limit' ? Number(value) : key === 'acceptLoss' || key === 'newestQuarter' ? value.trim() : path.resolve(value);
    if (key === 'newestQuarter' && !/^\d{4}q[1-4]$/.test(o[key])) throw new Error('--newest-quarter must look like 2026q3');
    if (key === 'acceptLoss' && !o[key]) throw new Error('--accept-loss needs a reason');
    if ((key === 'workers' || key === 'limit') && !(Number.isSafeInteger(o[key]) && o[key] > 0)) throw new Error(argv[i] + ' must be a positive integer');
  }
  if (Number.isFinite(o.limit) && o.out === OUT) throw new Error('--limit needs its own --out: a part never replaces the full file');
  return o;
}

let last = 0;
async function pace() { await sleep(Math.max(0, last + PAUSE_MS - Date.now())); last = Date.now(); }

/** A zip archive at SEC or on disk: its size and a function that reads a range. */
async function openArchive(place) {
  if (/^https:/.test(place)) {
    const { groesse, holeMitWiederholung } = require('./fetch-secbulk.js');
    await pace();
    return { size: await groesse(place), read: async (from, to) => { await pace(); return holeMitWiederholung(place, [from, to]); }, close() {} };
  }
  const fd = fs.openSync(place, 'r');
  const read = async (from, to) => {
    const b = Buffer.alloc(to - from + 1);
    for (let n = 0; n < b.length;) { const k = fs.readSync(fd, b, n, b.length - n, from + n); if (!k) throw new Error('archive ends early'); n += k; }
    return b;
  };
  return { size: fs.fstatSync(fd).size, read, close: () => fs.closeSync(fd) };
}

async function directory(archive) {
  const from = Math.max(0, archive.size - zip.EOCD_MAX_SUCHE), z = zip.leseVerzeichnisZeiger(await archive.read(from, archive.size - 1), archive.size);
  return zip.leseVerzeichnis(await archive.read(z.cdOffset, z.cdOffset + z.cdGroesse - 1), z.anzahl);
}
const readEntry = (archive, e) => archive.read(e.lfhOffset, Math.min(archive.size - 1, e.lfhOffset + zip.bytesFuer(e) - 1));

/** Calls `each` with the cells of every line of a tab-separated file, the first line being its head. */
function table(buffer, each) {
  let head = null;
  for (let pos = 0; pos < buffer.length;) {
    let end = buffer.indexOf(10, pos);
    if (end < 0) end = buffer.length;
    const line = buffer.toString('utf8', pos, end).replace(/\r$/, '');
    pos = end + 1;
    if (!line) continue;
    const cells = line.split('\t');
    if (head) each(cells, head); else head = Object.fromEntries(cells.map((n, i) => [n, i]));
  }
}

const isoDay = (d) => d.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');

/**
 * Cuts one quarterly statement set down to what the history needs.
 * @param {Buffer} sub sub.txt. @param {Buffer} pre pre.txt. @param {Buffer} num num.txt.
 * @returns {string} Lines "I cik sic" (newest filing of a filer), "Q cik end filed form" (its newest quarterly report), "R cik accn statement line own tag label" (useful rows of every 10-K), "J cik accn end" (a 10-K filed under another number for this registrant too) and "V cik accn tag end year unit part value":
 *   what company facts do not hold about those rows, i.e. values of the filer's own tags, values by the parts of one axis, and empty cells. The part "~parts" marks a row
 *   given by several axes at once, "~other" one of another registrant in the same report.
 */
function cutSet(sub, pre, num) {
  const useful = new Map(), marked = new Set();
  const out = [], tens = new Map(), industry = new Map(), quarters = new Map();
  table(sub, (c, h) => {
    const cik = c[h.cik].padStart(10, '0'), old = industry.get(cik);
    if (c[h.sic] && (!old || old.filed <= c[h.filed])) industry.set(cik, { sic: c[h.sic], filed: c[h.filed] });
    if (TEN_K.test(c[h.form])) {
      tens.set(c[h.adsh], cik);
      if (c[h.period]) for (const other of (c[h.aciks] || '').split(/\s+/).filter(Boolean)) out.push(['J', other.padStart(10, '0'), c[h.adsh], isoDay(c[h.period])].join('\t'));
    }
    else if (/^10-QT?(\/A)?$/.test(c[h.form]) && c[h.period] && !(quarters.get(cik)?.period >= c[h.period])) quarters.set(cik, { period: c[h.period], filed: c[h.filed], form: c[h.form] });
  });
  for (const [cik, x] of industry) out.push(['I', cik, x.sic].join('\t'));
  for (const [cik, x] of quarters) out.push(['Q', cik, isoDay(x.period), isoDay(x.filed), x.form].join('\t'));
  table(pre, (c, h) => {
    const cik = tens.get(c[h.adsh]);
    if (!cik || c[h.inpth] === '1' || !['BS', 'IS', 'CI', 'CF'].includes(c[h.stmt])) return;
    const own = !/^us-gaap/.test(c[h.version]);
    if (!isUsefulRow(c[h.stmt], c[h.tag], own, c[h.plabel])) return;
    useful.set(c[h.adsh] + '|' + c[h.tag], own || useful.get(c[h.adsh] + '|' + c[h.tag]) || false);
    out.push(['R', cik, c[h.adsh], c[h.stmt], Number(c[h.report]) * 1000 + Number(c[h.line]), own ? 1 : 0, c[h.tag], c[h.plabel]].join('\t'));
  });
  table(num, (c, h) => {
    const key = c[h.adsh] + '|' + c[h.tag], own = useful.get(key), parts = c[h.segments].split(';').filter(Boolean);
    if (own === undefined || (c[h.qtrs] !== '0' && c[h.qtrs] !== '4') || c[h.segments].startsWith('EquityComponents=')) return;
    const mark = c[h.coreg] ? '~other' : parts.length > 1 ? '~parts' : null;
    if (mark ? marked.has(key + mark) : !parts.length && !own && c[h.value] !== '') return;
    if (mark) marked.add(key + mark);
    out.push(['V', tens.get(c[h.adsh]), c[h.adsh], c[h.tag], isoDay(c[h.ddate]), c[h.qtrs] === '4' ? 1 : 0, c[h.uom], mark || parts[0] || '', mark || c[h.value] === '' ? '' : Number(c[h.value])].join('\t'));
  });
  return out.join('\n');
}

/**
 * SEC's ticker list by filer, in the order of the list.
 * @param {Object<string, {cik_str: (number|string), ticker: string}>} list Content of company_tickers.json.
 * @returns {Map<string, string[]>} CIK (ten digits) -> tickers.
 */
function tickersByCik(list) {
  const out = new Map();
  for (const { cik_str: number, ticker } of Object.values(list)) {
    if (!number || !ticker) continue;
    const cik = String(number).padStart(10, '0');
    if (!out.has(cik)) out.set(cik, []);
    out.get(cik).push(ticker);
  }
  return out;
}

/** Ending of the cut sets. It changes with the rows isUsefulRow keeps: a set cut by an older rule lacks rows without saying so. */
const CUT = '.cut-2.gz';

/**
 * The cut sets of every closed quarter; only the newest two may still be missing at SEC.
 * @param {string} cache Directory of the cut sets; missing ones are read from SEC and cut.
 * @param {Date} today
 * @param {string|null} newest The last set to read; it has to be there. null: every closed quarter, as far as SEC has published it.
 * @returns {Promise<{rows: Map<string, Buffer[]>, industry: Map<string, string>, quarters: Map<string, {end: string, filed: string, form: string}>}>} By CIK (ten digits): the "R", "V" and "J" lines in pieces, the industry code, the newest quarterly report.
 */
async function statementRows(cache, today, newest = null) {
  fs.mkdirSync(cache, { recursive: true });
  const year = today.getUTCFullYear(), quarter = Math.floor(today.getUTCMonth() / 3) + 1, rows = new Map(), industry = new Map(), quarters = new Map(), names = [];
  for (let y = FIRST_YEAR; y <= year; y++) for (let q = 1; q <= 4; q++) if (y < year || q < quarter) names.push(y + 'q' + q);
  if (newest) {
    if (!names.includes(newest)) throw new Error('--newest-quarter ' + newest + ' is no closed quarter since ' + FIRST_YEAR);
    names.length = names.indexOf(newest) + 1;
  }
  for (const [i, name] of names.entries()) {
    const file = path.join(cache, name + CUT);
    if (!fs.existsSync(file)) {
      let archive;
      try { archive = await openArchive(SETS + name + '.zip'); }
      catch (e) { if (newest || i < names.length - 2 || !/HTTP 404/.test(e.message)) throw e; console.log('statement set ' + name + ' not published yet'); continue; }
      const parts = {};
      for (const e of await directory(archive)) if (e.name === 'sub.txt' || e.name === 'pre.txt' || e.name === 'num.txt') parts[e.name] = zip.entpackeEintrag(await readEntry(archive, e), e);
      if (!parts['sub.txt'] || !parts['pre.txt'] || !parts['num.txt']) throw new Error('statement set ' + name + ' without sub.txt, pre.txt or num.txt');
      fs.writeFileSync(file + '.part', zlib.gzipSync(cutSet(parts['sub.txt'], parts['pre.txt'], parts['num.txt'])));
      fs.renameSync(file + '.part', file);
      console.log('statement set ' + name + ' read');
    }
    // Kept as bytes, neighbouring lines of a filer in one piece: as strings the sets would not fit into the memory of a run.
    const bytes = zlib.gunzipSync(fs.readFileSync(file)), text = bytes.toString('latin1');
    let from = 0, owner = null;
    const keep = (to) => { if (owner) { const piece = bytes.subarray(from, to), list = rows.get(owner); if (list) list.push(piece); else rows.set(owner, [piece]); } };
    for (let at = 0, next; at < text.length; at = next + 1) {
      next = text.indexOf('\n', at);
      if (next < 0) next = text.length;
      const kind = text[at], cik = text.slice(at + 2, at + 12), of = kind === 'R' || kind === 'V' || kind === 'J' ? cik : null;
      if (of !== owner) { keep(at - 1); from = at; owner = of; }
      if (of || !kind) continue;
      const [, , more, filed, form] = text.slice(at, next).split('\t');
      if (kind === 'I') industry.set(cik, more);
      else if (kind === 'Q' && !(quarters.get(cik)?.end > more)) quarters.set(cik, { end: more, filed, form });
    }
    keep(text.endsWith('\n') ? text.length - 1 : text.length);
  }
  return { rows, industry, quarters };
}

/**
 * The cut lines of a filer by accession number.
 * @param {string[]} lines "R", "V" and "J" lines of cutSet.
 * @returns {{rows: Object<string, object[]>, figures: Object<string, object[]>, joint: object[]}} Input `rows`, `figures` and `joint` of annualHistory.
 */
function rowsByFiling(lines) {
  const rows = {}, figures = {}, joint = [];
  for (const l of lines) {
    const c = l.split('\t');
    if (c[0] === 'R') (rows[c[2]] ||= []).push({ statement: c[3], line: Number(c[4]), own: c[5] === '1', tag: c[6], label: c[7] });
    else if (c[0] === 'J') joint.push({ accn: c[2], end: c[3] });
    else (figures[c[2]] ||= []).push({ tag: c[3], end: c[4], flow: c[5] === '1', unit: c[6], part: c[7], val: c[8] === '' ? null : Number(c[8]) });
  }
  return { rows, figures, joint };
}

const unpack = ({ cik, block, entry }) => Object.assign(JSON.parse(zip.entpackeEintrag(Buffer.from(block.buffer, block.byteOffset, block.length), entry).toString('utf8')), { cik });

/** Fields whose loss or older source stops a replacement: what every reader of the file needs of a year. */
const HELD = ['revenue', 'netIncome', 'operatingCashFlow', 'assets', 'equity', 'dilutedShares'];
/** What a row holds, for the comparison with the file it would replace: the days its periods end on, the newest day it knows anything about, and by year and field the day the figure was filed. */
function contentOf(row) {
  const periods = [...row.years, ...row.shortPeriods].map((x) => x.end).sort();
  return { periods, newest: [...periods, row.interim?.end || ''].sort().pop(), held: Object.fromEntries(row.years.map((y) => [y.end, Object.fromEntries(HELD.filter((k) => y.f[k] && y.f[k].v !== null).map((k) => [k, y.f[k].filed]))])) };
}

/** The content of every filer of an output file; null when there is no file yet. */
async function contentsOf(file) {
  if (!fs.existsSync(file)) return null;
  const out = new Map(), source = fs.createReadStream(file), text = zlib.createGunzip();
  source.on('error', (e) => text.destroy(e));
  source.pipe(text);
  // An error of the archive ends the lines without a word, so it is kept and thrown afterwards.
  let broken = null;
  text.on('error', (e) => { broken = e; });
  for await (const line of createInterface({ input: text, crlfDelay: Infinity })) if (line) { const row = JSON.parse(line); out.set(row.cik, contentOf(row)); }
  if (broken) throw broken;
  return out;
}

/**
 * What a reader would lose if the new rows replaced the old ones.
 * @param {Map<string, {periods: string[], newest: string}>} old Content of the present file by CIK. @param {Map<string, {periods: string[], newest: string}>} now That of the new rows.
 * @returns {string[]} One line per loss: a filer that is gone, a newest day that went back, fewer periods up to the old newest one (a new year does not make up for a lost one), a period that is gone, and by filer the figures of a year that are gone or come from an older report.
 */
function lossesOf(old, now) {
  const out = [];
  for (const [cik, a] of old) {
    const b = now.get(cik), upTo = a.periods[a.periods.length - 1];
    if (!b) { out.push(cik + ' is gone'); continue; }
    if (b.newest < a.newest) out.push(cik + ' ends on ' + b.newest + ' instead of ' + a.newest);
    // A year end can move by a few days when a later report settles it.
    const kept = b.periods.filter((end) => Date.parse(end) - Date.parse(upTo) <= 10 * 86400000).length;
    if (kept < a.periods.length) out.push(cik + ' has ' + kept + ' periods up to ' + upTo + ' instead of ' + a.periods.length);
    const same = (list, end) => list.find((x) => Math.abs(Date.parse(x) - Date.parse(end)) <= 10 * 86400000), gone = a.periods.filter((end) => !same(b.periods, end));
    if (gone.length && kept >= a.periods.length) out.push(cik + ' has no period that ends on ' + gone.join(', '));
    const cells = Object.entries(a.held || {}).flatMap(([end, was]) => { const is = b.held?.[same(Object.keys(b.held || {}), end)]; return is ? Object.entries(was).filter(([k, filed]) => !is[k] || is[k] < filed).map(([k]) => end + ' ' + k + (is[k] ? ' older' : ' empty')) : []; });
    if (cells.length) out.push(cik + ' has ' + cells.length + ' figures that are gone or from an older report: ' + cells.slice(0, 3).join(', '));
  }
  return out;
}

/** Refuses to replace a file by one that holds less, unless a reason is given. */
async function guardReplacement(file, now, reason) {
  let old;
  try { old = await contentsOf(file); }
  catch (e) { if (!reason) throw new Error('the present file cannot be read, so nothing is compared and nothing written (' + e.message + '): ' + file); console.log('present file unreadable, replaced because: ' + reason); return; }
  if (!old) return;
  const lost = lossesOf(old, now);
  if (!lost.length) return;
  const text = lost.length + ' losses against the present file of ' + old.size + ' filers (' + path.basename(file) + '): ' + lost.slice(0, 20).join(' | ');
  if (!reason) throw new Error(text + '. Nothing written; --accept-loss "<reason>" lets it pass.');
  console.log(text + '. Accepted because: ' + reason);
}

/** The work of one thread: a filer alone, or a filer with the registrants it continues (`filers` newest first). */
function work({ filers, lines, tickers, sic, quarter, evidence }) {
  if (!evidence) {
    const facts = unpack(filers[0]), row = annualHistory(facts, { ...rowsByFiling(lines), tickers, sic, quarter });
    return { print: fingerprint(facts), row: row && zlib.gzipSync(JSON.stringify(row)), content: row && contentOf(row) };
  }
  const all = filers.map(unpack);
  let joined = all.pop(), cikOf = {};
  while (all.length) { const now = all.pop(), step = joinFacts(now, joined, fingerprint(now).firstReport); cikOf = { ...step.cikOf, ...cikOf }; joined = step.facts; }
  const row = annualHistory(joined, { ...rowsByFiling(lines), tickers, sic, quarter, predecessors: evidence, cikOf });
  return { row: row && zlib.gzipSync(JSON.stringify(row)), content: row && contentOf(row) };
}

if (!isMainThread) parentPort.on('message', (job) => { try { parentPort.postMessage({ id: job.id, ...work(job) }); } catch (e) { parentPort.postMessage({ id: job.id, error: e.message }); } });

/** A few threads; submit() waits while all of them are busy, so at most one filer per thread is in memory. */
function pool(size) {
  const idle = [], open = new Map(), waiting = [];
  let id = 0;
  const release = (w) => { const next = waiting.shift(); if (next) next(w); else idle.push(w); };
  const workers = Array.from({ length: size }, () => {
    const w = new Worker(__filename);
    w.on('message', (m) => { const done = open.get(m.id); open.delete(m.id); release(w); done(m); });
    w.on('error', (e) => { console.error('::error::' + e.message); process.exit(1); });
    idle.push(w);
    return w;
  });
  return {
    async submit(job, done) { const w = idle.pop() || await new Promise((r) => waiting.push(r)); job.id = id++; open.set(job.id, done); w.postMessage(job); },
    async drain() { while (open.size) await sleep(20); },
    close: () => Promise.all(workers.map((w) => w.terminate())),
  };
}

/** Writes the rows as gzip members of a few hundred rows, so that no string of the whole file is ever built. */
function write(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(file + '.tmp', 'w'), feed = Buffer.from('\n');
  let part = [];
  const flush = () => { if (part.length) fs.writeSync(fd, zlib.gzipSync(Buffer.concat(part), { level: 9 })); part = []; };
  for (const r of rows) { part.push(r, feed); if (part.length >= 800) flush(); }
  flush();
  fs.closeSync(fd);
  fs.renameSync(file + '.tmp', file);
}

async function run() {
  const o = parseArgs(process.argv.slice(2));
  require('../lib/sec-user-agent.js').assertSecContact();
  const { baueBloecke, BULK_URL } = require('./fetch-secbulk.js');
  if (!o.tickers) await pace();
  const tickersOf = tickersByCik(JSON.parse((o.tickers ? fs.readFileSync(o.tickers) : await require('./fetch-secbulk.js').hole(TICKERS)).toString('utf8')));
  if (tickersOf.size < 5000) throw new Error('ticker list incomplete: ' + tickersOf.size);
  const { rows, industry, quarters } = await statementRows(o.cache, new Date(), o.newestQuarter);
  console.log('filers with a ticker: ' + tickersOf.size + ', filers with printed rows: ' + rows.size);

  const archive = await openArchive(o.zip || BULK_URL);
  let entries = (await directory(archive)).map((e) => ({ ...e, cik: e.name.match(/CIK(\d{10})\.json$/)?.[1] })).filter((e) => e.cik);
  if (Number.isFinite(o.limit)) entries = entries.filter((e) => tickersOf.has(e.cik)).slice(0, o.limit);
  const threads = pool(o.workers), done = new Map(), broken = [];
  const send = (job, cik) => threads.submit(job, (m) => { if (m.error) broken.push(cik + ': ' + m.error); else done.set(cik, { print: m.print || done.get(cik)?.print, row: m.row && Buffer.from(m.row), content: m.content }); });
  const context = (ciks) => ({ lines: ciks.flatMap((c) => rows.get(c) || []).flatMap((piece) => piece.toString('utf8').split('\n')), tickers: tickersOf.get(ciks[0]) || [], sic: ciks.map((c) => industry.get(c)).find(Boolean) || null, quarter: ciks.map((c) => quarters.get(c)).filter(Boolean).sort((a, b) => a.end.localeCompare(b.end)).pop() || null });
  const blocks = baueBloecke(entries);
  for (const [i, b] of blocks.entries()) {
    const block = await archive.read(b.von, Math.min(b.bis, archive.size - 1));
    for (const e of b.eintraege) await send({ filers: [{ cik: e.cik, entry: e, block: Uint8Array.from(block.subarray(e.lfhOffset - b.von, e.lfhOffset - b.von + zip.bytesFuer(e))) }], ...context([e.cik]) }, e.cik);
    if (i % 10 === 0) console.log('block ' + (i + 1) + '/' + blocks.length + ', filers ' + done.size);
  }
  await threads.drain();
  if (broken.length) throw new Error(broken.length + ' filers unreadable, nothing written: ' + broken.slice(0, 3).join(' | '));

  // A changed registrant: today's filer, and one without a ticker whose figures it repeats as its own.
  const byAssets = new Map(), entryOf = new Map(entries.map((e) => [e.cik, e])), chains = new Map(), unclear = [];
  for (const [cik, d] of done) if (!tickersOf.has(cik) && d.row) for (const k of d.print.assets) { if (!byAssets.has(k)) byAssets.set(k, new Set()); byAssets.get(k).add(cik); }
  const predecessorOf = (cik) => {
    const now = done.get(cik).print, found = [];
    for (const old of new Set(now.assets.flatMap((k) => [...(byAssets.get(k) || [])]))) { const evidence = old !== cik && continues(now, done.get(old).print); if (evidence) found.push({ cik: old, evidence }); }
    if (found.length > 1) unclear.push(cik + ' <- ' + found.map((f) => f.cik).join(', '));
    return found.length === 1 ? found[0] : null;
  };
  for (const cik of tickersOf.keys()) {
    if (!done.has(cik)) continue;
    const chain = [];
    for (let at = cik, p; chain.length < 4 && (p = predecessorOf(at)) && !chain.some((c) => c.cik === p.cik); at = p.cik) chain.push(p);
    if (chain.length) chains.set(cik, chain);
  }
  const continuedBy = new Map();
  for (const [cik, chain] of chains) {
    const ciks = [cik, ...chain.map((c) => c.cik)], filers = [];
    for (const c of ciks) filers.push({ cik: c, entry: entryOf.get(c), block: Uint8Array.from(await readEntry(archive, entryOf.get(c))) });
    await send({ filers, ...context(ciks), evidence: chain }, cik);
    for (const c of chain) continuedBy.set(c.cik, cik);
  }
  await threads.drain();
  await threads.close();
  archive.close();
  if (broken.length) throw new Error(broken.length + ' joined filers unreadable, nothing written: ' + broken.slice(0, 3).join(' | '));

  const ciks = [...done.keys()].filter((c) => done.get(c).row).sort(), current = ciks.filter((c) => tickersOf.has(c)), text = (c) => zlib.gunzipSync(done.get(c).row);
  if (!current.length) throw new Error('no filer with a ticker, nothing written');
  const contents = (list) => new Map(list.map((c) => [c, done.get(c).content]));
  await guardReplacement(o.out, contents(current), o.acceptLoss);
  if (o.allFilers) await guardReplacement(o.allFilers, contents(ciks), o.acceptLoss);
  write(o.out, function* () { for (const c of current) yield text(c); }());
  if (o.allFilers) write(o.allFilers, function* () { for (const c of ciks) yield continuedBy.has(c) ? Buffer.from(JSON.stringify({ ...JSON.parse(text(c)), continuedBy: continuedBy.get(c) })) : text(c); }());
  console.log('written: ' + current.length + ' filers with a ticker' + (o.allFilers ? ', ' + ciks.length + ' filers in all' : '') + ', joined registrants ' + chains.size + ', left apart ' + unclear.length);
  for (const u of unclear) console.log('several possible predecessors: ' + u);
}

module.exports = { parseArgs, CUT, cutSet, statementRows, rowsByFiling, tickersByCik, contentsOf, lossesOf };

if (isMainThread && require.main === module) run().catch((e) => { console.error('::error::' + e.message); process.exit(1); });
