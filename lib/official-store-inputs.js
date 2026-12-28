'use strict';
/**
 * lib/official-store-inputs.js: keeps the complete input folder of the official store (W17 step 10).
 *
 * One way for the first reading of all firms and for every later day: read what is not there, then read again every firm that SEC's daily
 * index names after the day the firm was last complete. The calculation later runs over all firms from this folder; only the fetching is a
 * difference. manifest.json says per firm what was read, from which report, on which day, with its sha256, and which steps are finished for
 * the data day. A run that ends early leaves the rest open; the next one goes on. Only a finished folder may be packed (unfinished()).
 *
 * A firm whose filing stands in the index but not yet in its facts, its filing list or its printed pages is put on the open list, stays
 * there across runs and is left out of the store alone.
 *
 * Folder: ciks.json, universe.json, official-fx.json, manifest.json, sec/{ciks.json,facts,subs,face,breakdown}, print, instances, precision,
 * precision-instances, shares, cover, new-shares. Network and scripts come from the caller (get, run), so that a test needs neither.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), crypto = require('node:crypto');
const { writeFileAtomic } = require('./atomic-write.js');
const { companyIndexUrl, isIndexDay, isDailyIndexText, parseFormIndex } = require('./sec-daily-index.js');
const { NetStop, EXIT_BUDGET } = require('./official-store-net.js');
const zip = require('./zip-stream.js');
const { isAccession, isCik } = require('./sec-names.js');
const { statementPages } = require('./sec-statement-page.js');
const { heldReports } = require('./sec-xbrl-instance.js');
const { LOOKBACK_DAYS } = require('./sec-official-statements.js');

const SCHEMA = 'official-store-inputs/v1', DAY = 86400000;
const FACTS_ZIP = 'https://www.sec.gov/Archives/edgar/daily-index/xbrl/companyfacts.zip', SUBS_ZIP = 'https://www.sec.gov/Archives/edgar/daily-index/bulkdata/submissions.zip';
const TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json', SETS_BASE = 'https://www.sec.gov/files/dera/data/financial-statement-data-sets/', NOTES_BASE = 'https://www.sec.gov/files/dera/data/financial-statement-notes-data-sets/';
/** First quarter of the printed statements and of the filed precision: thirteen quarters and five years back from today's reader. */
const FIRST_SET = '2022q1', FIRST_PRECISION = '2023q3', COVER_MONTHS = 12;
/** EDGAR takes filings until 22:00 New York time and publishes the index of the day after that. */
const DAY_IS_OVER_MS = DAY + 5 * 3600000;
/** companyfacts normally follows within a day; a report still missing after that many days is read from its own XBRL file. */
const FACTS_LAG_DAYS = 3;
/** A report or correction the facts lack is asked for until so many days after its filing, and named in the store so far back. */
const ASK_DAYS = 30, NAME_DAYS = 400;
/** So long a day without an index is looked at again: SEC may publish one after that of the next day. */
const LATE_INDEX_DAYS = 10;
/** An index with fewer rows is not whole, whatever its head says (the floor of scripts/official-new-reports.js); a full one has thousands. */
const MIN_INDEX_ROWS = 100;
const PERIODIC = /^(10-[QK]|10-[QK]T|20-F|40-F)$/, CORRECTION = /^(10-[QK]T?|20-F|40-F)\/A$/;
/** Forms without effect on facts; the filing list is read again for them too. */
const NO_FACTS = /^(3|4|5|144|SC 13|SCHEDULE 13|13F|CORRESP|UPLOAD|DRSLTR|D)\b/;
const GAP = 256 * 1024, BLOCK = 16 * 1024 * 1024;

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const pad = (cik) => String(cik).padStart(10, '0');
const addDays = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8')), readGz = (file) => JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
const put = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); writeFileAtomic(file, data); };
const names = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * Whether EDGAR has closed a day and may have published its index.
 * @param {string} asOf Data day. @param {number} now Milliseconds.
 * @returns {boolean} False for today and every later day.
 */
const dayIsOver = (asOf, now) => now >= Date.parse(asOf + 'T00:00:00Z') + DAY_IS_OVER_MS;

/**
 * The listings the store can hold: the tickers of the watch list without a foreign suffix that SEC names. The published list of the filter is
 * never asked, because it rests on figures of the vendor.
 * @param {Array<{ticker: string, name: string}>} watch Stocks of watchlist.json. @param {object} secTickers Content of company_tickers.json.
 * @returns {{ciks: object, rows: object[], unknown: string[], ambiguous: string[]}} CIK -> tickers, rows for the reports, US tickers SEC does not name, tickers with two firms.
 */
function listOf(watch, secTickers) {
  const bySymbol = new Map(), ambiguous = new Set(), ciks = {}, rows = [], unknown = [];
  for (const e of Object.values(secTickers)) { const cik = pad(e.cik_str); if (!isCik(cik)) throw new Error('[official-store] the ticker list of SEC has an unusable CIK for ' + JSON.stringify(e.ticker)); if (bySymbol.has(e.ticker) && bySymbol.get(e.ticker) !== cik) ambiguous.add(e.ticker); bySymbol.set(e.ticker, cik); }
  for (const { ticker, name } of [...new Map(watch.map((s) => [s.ticker, s])).values()].sort((a, b) => (a.ticker < b.ticker ? -1 : 1))) {
    if (typeof ticker !== 'string' || ticker.includes('.')) continue;
    if (!bySymbol.has(ticker) || ambiguous.has(ticker)) { unknown.push(ticker); continue; }
    (ciks[bySymbol.get(ticker)] ||= []).push(ticker);
    rows.push({ t: ticker, n: name || null, b: 'watch-list' });
  }
  return { ciks: sorted(ciks), rows, unknown, ambiguous: [...ambiguous].sort() };
}

/**
 * Reads the manifest of an input folder.
 * @param {string} dir Input folder.
 * @returns {object} The manifest; an empty one for a new folder.
 */
function loadManifest(dir) {
  const file = path.join(dir, 'manifest.json');
  if (!fs.existsSync(file)) return { schema: SCHEMA, asOf: null, list: null, firms: {}, open: {}, steps: {}, shared: {}, notes: {} };
  const m = readJson(file);
  if (m.schema !== SCHEMA) throw new Error('[official-store] manifest of another kind: ' + m.schema);
  return m;
}

/**
 * What the share report reads beside its cache: the printed balance sheets say which class a listing is, the older counts prove a split. The reading
 * and the build have to pass the same, else covers and issues of a firm that gets its value only by them would never be read.
 * @param {string} dir Input folder. @returns {string[]} Arguments of scripts/sec-official-shares-report.js.
 */
const shareEvidence = (dir) => ['--print', path.join(dir, 'print'), '--faces', path.join(dir, 'sec', 'face'), '--facts', path.join(dir, 'sec', 'facts')];

/** The steps of a data day in their order; every one has to be finished before the folder may be packed. */
const STEPS = ['list', 'firms', 'fx', 'sets', 'precision', 'covers', 'instances', 'pages', 'breakdowns', 'late', 'search', 'receipts', 'events', 'statements', 'rounding', 'cover-texts', 'new-shares'];

/**
 * What an input folder still lacks for a data day.
 * @param {object} m Manifest. @param {string} asOf Data day.
 * @returns {string[]} Names of the open steps and the number of firms not read; empty when the folder is complete.
 */
function unfinished(m, asOf) {
  const out = m.asOf === asOf ? [] : ['folder is of ' + m.asOf];
  for (const step of STEPS) if (m.steps[step] !== asOf) out.push(step);
  const late = Object.keys(m.list?.ciks || {}).filter((cik) => m.firms[cik]?.through !== asOf).length;
  if (!m.list || late) out.push('firms not read: ' + (m.list ? late : 'no list'));
  return out;
}

/**
 * The rows of the list whose firms are not on the open list.
 * @param {object} m Manifest.
 * @returns {object[]} Rows { t, n, b }.
 */
function usableRows(m) { const cikOf = new Map(Object.entries(m.list.ciks).flatMap(([cik, ts]) => ts.map((t) => [t, cik]))); return m.list.rows.filter((r) => !m.open[cikOf.get(r.t)]); }

/** The folders of printed pages and the statements each of them keeps (scripts/sec-statement-fetch.js). */
const PAGES = { face: ['income', 'cash', 'balance'], breakdown: ['income'] };
/**
 * The filings of a firm whose printed pages are stored in part: the list of pages is missing or unreadable, or a page it names is. The loader
 * stops at such a filing; of the breakdowns it would take the pages that are there without a word.
 * @param {string} dir Input folder. @param {string} cik Firm.
 * @returns {Array<[string, string]>} Folder and accession number.
 */
function halfStored(dir, cik) {
  const out = [];
  for (const [folder, kinds] of Object.entries(PAGES)) for (const accn of names(path.join(dir, 'sec', folder, cik))) {
    const at = path.join(dir, 'sec', folder, cik, accn), there = new Set(names(at));
    let pages = null;
    try { pages = there.has('FilingSummary.xml.gz') ? statementPages(zlib.gunzipSync(fs.readFileSync(path.join(at, 'FilingSummary.xml.gz'))).toString('utf8')) : null; } catch (e) { console.error('[official-store] list of pages of ' + accn + ' not readable: ' + e.message); }
    if (!pages || kinds.some((k) => pages[k].some((n) => !there.has(n + '.gz')))) out.push([folder, accn]);
  }
  return out;
}

/**
 * Compares the files of the firms with the manifest, and the printed pages with the list of each filing.
 * @param {string} dir Input folder. @param {object} m Manifest. @param {string[]} ciks Firms.
 * @returns {string[]} Files that are gone or have another content, and filings stored in part.
 */
function changedFiles(dir, m, ciks) {
  const out = [];
  for (const cik of ciks) for (const kind of ['facts', 'subs']) {
    const entry = m.firms[cik]?.[kind], file = path.join(dir, 'sec', kind, cik + '.json.gz'), there = fs.existsSync(file);
    if (!entry || there !== !!entry.sha256 || (there && sha(fs.readFileSync(file)) !== entry.sha256)) out.push(kind + '/' + cik);
  }
  for (const cik of ciks) for (const [folder, accn] of halfStored(dir, cik)) out.push(folder + '/' + cik + '/' + accn);
  return out;
}

/**
 * Whether the facts hold a filing: a 10-Q or 10-K as a report (heldReports), another form by its number, because its figures stand under IFRS.
 * @param {string|null} text companyfacts of a firm. @param {object|null} facts The same, parsed.
 * @returns {function(object, number): boolean} Filing list and place in it.
 */
function inFacts(text, facts) {
  const held = heldReports(facts);
  return (r, i) => (/^10-/.test(r.form[i]) ? held({ accn: r.accessionNumber[i], reportDate: r.reportDate[i], filed: r.filingDate[i] }) : !!text && text.includes('"' + r.accessionNumber[i] + '"'));
}

/** The newest original 10-Q, 10-K, 20-F or 40-F filed by the data day, and whether companyfacts holds it. */
function newestPeriodic(subs, holds, asOf) {
  const r = subs.filings.recent;
  let best = null;
  for (let i = 0; i < r.form.length; i++) if (PERIODIC.test(r.form[i]) && r.filingDate[i] <= asOf && (!best || r.filingDate[i] > best.filed)) best = { at: i, accn: r.accessionNumber[i], form: r.form[i], filed: r.filingDate[i], xbrl: !!(r.isXBRL?.[i] || r.isInlineXBRL?.[i]) };
  if (!best) return null;
  const { at, ...newest } = best;
  return { ...newest, inFacts: holds(r, at) };
}

/**
 * Periodic reports and their corrections with XBRL that companyfacts does not hold. A correction may replace figures of any earlier report, so
 * it counts whether or not it is the newest one.
 * @param {object} subs SEC submissions of one CIK. @param {function(object, number): boolean} holds Answer of inFacts for one filing.
 * @param {string} asOf Data day. @returns {{form: string, accn: string, filed: string}[]} The reports, in the order of the submissions.
 */
function notInFacts(subs, holds, asOf) {
  const r = subs.filings.recent, out = [], from = addDays(asOf, -NAME_DAYS);
  for (let i = 0; i < r.form.length; i++) if ((PERIODIC.test(r.form[i]) || CORRECTION.test(r.form[i])) && r.filingDate[i] > from && r.filingDate[i] <= asOf && (r.isXBRL?.[i] || r.isInlineXBRL?.[i]) && !holds(r, i)) out.push({ form: r.form[i], accn: r.accessionNumber[i], filed: r.filingDate[i] });
  return out;
}

/** Reads single files of one of SEC's nightly archives by byte range and hands them on in blocks. */
async function fromArchive(get, url, wanted, onBlock) {
  const probe = await get(url, { range: [0, 0] }), size = Number(/\/(\d+)$/.exec(probe.headers['content-range'] || '')?.[1]), built = Date.parse(probe.headers['last-modified'] || '');
  if (!size || !Number.isFinite(built)) throw new Error('[official-store] size or day missing: ' + url);
  const tail = (await get(url, { range: [Math.max(0, size - zip.EOCD_MAX_SUCHE), size - 1] })).body, at = zip.leseVerzeichnisZeiger(tail, size);
  const entries = new Map(zip.leseVerzeichnis((await get(url, { range: [at.cdOffset, at.cdOffset + at.cdGroesse - 1] })).body, at.anzahl).map((e) => [e.name, e]));
  // The archive holds the filings up to the day before it was built.
  const through = addDays(new Date(built).toISOString().slice(0, 10), -1), blocks = [], absent = wanted.filter((cik) => !entries.has('CIK' + cik + '.json'));
  for (const cik of wanted.filter((c) => entries.has('CIK' + c + '.json')).sort((a, b) => entries.get('CIK' + a + '.json').lfhOffset - entries.get('CIK' + b + '.json').lfhOffset)) {
    const e = entries.get('CIK' + cik + '.json'), end = Math.min(size, e.lfhOffset + zip.bytesFuer(e)) - 1, last = blocks.at(-1);
    if (last && e.lfhOffset - last.end <= GAP && end - last.from < BLOCK) { last.end = Math.max(last.end, end); last.firms.push([cik, e]); } else blocks.push({ from: e.lfhOffset, end, firms: [[cik, e]] });
  }
  onBlock(absent.map((cik) => [cik, null]), through);
  for (const b of blocks) { const { body } = await get(url, { range: [b.from, b.end] }); onBlock(b.firms.map(([cik, e]) => [cik, zip.entpackeEintrag(body.subarray(e.lfhOffset - b.from), e)]), through); }
}

/**
 * Brings an input folder to a data day, as far as the budget reaches.
 * @param {object} opt dir, work (scratch folder), asOf, now(), watch (stocks of the watch list), get (reader of lib/official-store-net.js), run(script, args)
 *   -> { code, out, err }, snapshots, prices, fx (file to start the exchange rates from), bulkFrom (from how many missing firms the archives are read), log.
 * @returns {Promise<{complete: boolean, missing: string[], open: object, stopped: string|null}>} What is still open; `stopped` names an empty budget.
 */
async function collect(opt) {
  const { dir, work, asOf, get, run, snapshots, prices, bulkFrom = 200, log = () => {} } = opt, today = () => new Date(opt.now()).toISOString().slice(0, 10);
  if (!dayIsOver(asOf, opt.now())) throw new Error('[official-store] the data day ' + asOf + ' is not over');
  const m = loadManifest(dir), at = (...x) => path.join(dir, ...x), scratch = (...x) => path.join(work, ...x);
  if (m.asOf && asOf < m.asOf) throw new Error('[official-store] the folder is of ' + m.asOf + ' and does not go back to ' + asOf);
  const save = () => put(at('manifest.json'), JSON.stringify({ ...m, firms: sorted(m.firms), open: sorted(m.open) }) + '\n');
  if (m.asOf !== asOf) { m.asOf = asOf; m.steps = {}; }
  fs.mkdirSync(work, { recursive: true });
  const openSince = new Map(Object.entries(m.open).map(([cik, o]) => [cik, o.since]));

  /** Replaces what one step has against single firms; a firm without any objection leaves the open list. */
  const object = (step, found, judged = null) => {
    for (const [cik, o] of Object.entries(m.open)) if (o.reasons[step] && (!judged || judged.has(cik))) { delete o.reasons[step]; if (!Object.keys(o.reasons).length) delete m.open[cik]; }
    for (const [cik, why] of found) { const o = m.open[cik] ||= { since: openSince.get(cik) || asOf, reasons: {} }; o.reasons[step] = why; }
  };
  const script = async (name, args) => {
    const r = await run(name, args);
    if (r.code === EXIT_BUDGET) throw new NetStop('budget', name + ' ended with the budget');
    return r;
  };
  const must = async (name, args) => { const r = await script(name, args); if (r.code) throw new Error('[official-store] ' + name + ' failed, exit ' + r.code + ': ' + String(r.err || '').trim().slice(-600)); return r; };
  /** The last line of a fetch script names what it could not read; without that line it stopped, and red without a named reason is no answer either. */
  const lastLine = (r, name, named) => {
    let state;
    try { state = JSON.parse(String(r.out).trim().split('\n').at(-1)); } catch { throw new Error('[official-store] ' + name + ' stopped: ' + String(r.err || '').trim().slice(-600)); }
    if (r.code && !named(state)) throw new Error('[official-store] ' + name + ' ended with ' + r.code + ' and names no reason: ' + String(r.err || '').trim().slice(-600));
    return state;
  };
  const firmOf = (cik, line) => { if (!m.list.ciks[cik]) throw new Error('[official-store] a failure names no firm of the list: ' + line); return cik; };
  const step = async (name, work_) => { const again = Object.values(m.open).some((o) => o.reasons[name]); if (m.steps[name] === asOf && !again) return; log('step ' + name); await work_(); m.steps[name] = asOf; save(); };
  const ours = () => Object.keys(m.list.ciks);
  const universe = (file = scratch('universe.json')) => { put(file, JSON.stringify({ rows: usableRows(m) })); return file; };

  const exists = async (url) => (await get(url, { range: [0, 0] })).status !== 404;
  const setsKey = () => names(at('print')).filter((n) => n.endsWith('.done')).join();

  const store = (kind, cik, text, source) => {
    const file = at('sec', kind, cik + '.json.gz'), entry = m.firms[cik] ||= {};
    if (text === null) { fs.rmSync(file, { force: true }); entry[kind] = { sha256: null, day: today(), source }; return; }
    JSON.parse(text);   // half a file must never replace a whole one
    const packed = zlib.gzipSync(text);
    put(file, packed); entry[kind] = { sha256: sha(packed), day: today(), source };
  };
  const textOf = (kind, cik) => { const file = at('sec', kind, cik + '.json.gz'); return fs.existsSync(file) ? zlib.gunzipSync(fs.readFileSync(file)).toString('utf8') : null; };
  const judge = (cik) => {
    const subs = JSON.parse(textOf('subs', cik)), bad = subs.filings.recent.accessionNumber.filter((x) => !isAccession(x));   // they become names of folders
    object('names', bad.length ? [[cik, 'unusable accession numbers in the filing list: ' + JSON.stringify(bad.slice(0, 3))]] : [], new Set([cik]));
    const text = textOf('facts', cik), facts = JSON.parse(text || 'null'), holds = inFacts(text, facts), absent = bad.length ? [] : notInFacts(subs, holds, asOf);
    m.firms[cik].newest = bad.length ? null : newestPeriodic(subs, holds, asOf);
    if (absent.length) m.firms[cik].notInFacts = absent; else delete m.firms[cik].notInFacts;
    // Every original and correction of the period the store calculates with, whatever the state of the newest report is.
    const { missingFilings } = require('../scripts/sec-instance-fetch.js');
    m.firms[cik].ownFiles = bad.length ? [] : missingFilings(facts, subs, addDays(asOf, -LOOKBACK_DAYS), asOf).map(({ accn, filed }) => ({ accn, filed }));
  };
  const absentSince = (cik, days) => (m.firms[cik].notInFacts || []).filter((x) => x.filed > addDays(asOf, -days));
  const lacksFacts = (cik) => { const n = m.firms[cik].newest; return !!n && n.xbrl && !n.inFacts; };

  const readList = async () => {
    const r = await get(TICKERS_URL), table = r.status === 200 ? JSON.parse(r.body.toString('utf8')) : null;
    if (!table || Object.keys(table).length < (opt.minTickers ?? 5000)) throw new Error('[official-store] SEC ticker list not complete');
    m.list = listOf(opt.watch, table);
    if (!m.list.rows.length) throw new Error('[official-store] no listing of the watch list is known to SEC');
    // The day says up to when the folder is complete, not when the list was read: the same inputs give the same bytes.
    const ciks = JSON.stringify({ fetchedAt: asOf + 'T23:59:59.000Z', note: 'fetchedAt is the data day the folder is complete for', source: TICKERS_URL, ciks: m.list.ciks }) + '\n';
    put(at('ciks.json'), ciks); put(at('sec', 'ciks.json'), ciks); put(at('universe.json'), JSON.stringify({ rows: m.list.rows }) + '\n');
    const all = {}; for (const e of Object.values(table)) (all[pad(e.cik_str)] ||= []).push(e.ticker);
    put(at('shares', 'tickers.json'), JSON.stringify({ fetchedAt: asOf + 'T23:59:59.000Z', ciks: sorted(all) }) + '\n');
    for (const cik of Object.keys(m.open)) if (!m.list.ciks[cik]) delete m.open[cik];
  };

  /**
   * The filings of our firms after `from`, from SEC's daily index. A day without an index is only believed when a later one is there, and is
   * looked at again on the next days; `late` marks the filings of an index that came after the firms had passed its day.
   */
  const indexRows = async (from) => {
    const without = m.notes.daysWithoutIndex || [], came = [], rows = [], mine = new Set(ours()), listed = new Map(), days = without.filter((day) => day <= from && day >= addDays(asOf, -LATE_INDEX_DAYS));
    for (let day = addDays(from, 1); day <= asOf; day = addDays(day, 1)) if (isIndexDay(day)) days.push(day);
    const folder = async (day) => { const url = companyIndexUrl(day).replace(/[^/]+$/, 'index.json'); if (!listed.has(url)) { const r = await get(url); if (r.status !== 200) throw new Error('[official-store] list of the daily indexes not readable: ' + r.status); listed.set(url, new Set(JSON.parse(r.body.toString('utf8')).directory.item.map((i) => i.name))); } return listed.get(url); };
    for (const day of days) {
      const name = path.posix.basename(companyIndexUrl(day)), there = await folder(day);
      let index = null;
      if (there.has(name)) {
        const r = await get(companyIndexUrl(day)), text = r.body.toString('latin1');
        if (r.status !== 200 || !isDailyIndexText(text)) throw new Error('[official-store] index of ' + day + ' not readable');
        index = parseFormIndex(text);
      }
      if (!index || index.length < (opt.minIndexRows ?? MIN_INDEX_ROWS)) {   // a stub counts like no index: never as read
        const what = index ? 'the index of ' + day + ' has only ' + index.length + ' rows' : 'the index of ' + day + ' is not published yet';
        log(what);
        if (without.includes(day)) continue;
        const later = [...there, ...(await folder(today()))].some((n) => /^company\.\d{8}\.idx$/.test(n) && n > name);
        if (!later) throw new NetStop('budget', what);
        m.notes.daysWithoutIndex = [...new Set([...(m.notes.daysWithoutIndex || []), day])].sort();
        continue;
      }
      for (const row of index) if (mine.has(row.cik)) rows.push({ day, late: without.includes(day), cik: row.cik, form: row.form, accn: /(\d{10}-\d{2}-\d{6})/.exec(row.fileName)?.[1] || null });
      if (without.includes(day)) came.push(day);
    }
    return { rows, came };
  };

  const readFirms = async () => {
    const lacking = (kind) => ours().filter((cik) => !m.firms[cik]?.[kind]);
    for (const [kind, url] of [['facts', FACTS_ZIP], ['subs', SUBS_ZIP]]) {
      const wanted = lacking(kind);
      if (wanted.length <= bulkFrom) continue;
      await fromArchive(get, url, wanted, (firms, through) => {
        for (const [cik, data] of firms) { if (data === null && kind === 'subs') continue; store(kind, cik, data && data.toString('utf8'), 'archive'); m.firms[cik][kind].through = through; }
        save();
      });
    }
    // SEC writes the archives one after the other: a firm is complete up to the older of the two.
    for (const cik of ours()) { const f = m.firms[cik]; if (f?.facts && f.subs && !f.through) { f.through = [f.facts.through, f.subs.through].sort()[0]; judge(cik); } }
    save();
    const known = ours().filter((cik) => m.firms[cik]?.through && m.firms[cik].through < asOf).map((cik) => m.firms[cik].through).sort(), due = new Map(), index = known.length ? await indexRows(known[0]) : { rows: [], came: [] };
    for (const row of index.rows) (due.get(row.cik) || due.set(row.cik, []).get(row.cik)).push(row);
    const todo = [];
    for (const cik of ours()) {
      const f = m.firms[cik], rows = (due.get(cik) || []).filter((r) => f?.through && (r.late || r.day > f.through)), waiting = m.open[cik]?.waiting || [];
      if (!f?.through) todo.push([cik, waiting, true]);
      else if (rows.length || m.open[cik]?.reasons.firms || m.open[cik]?.reasons.names || lacksFacts(cik) || absentSince(cik, ASK_DAYS).length) todo.push([cik, [...waiting, ...rows.filter((r) => !waiting.some((w) => w.accn === r.accn))], lacksFacts(cik) || absentSince(cik, ASK_DAYS).length > 0 || [...waiting, ...rows].some((r) => !NO_FACTS.test(r.form))]);
      else f.through = asOf;
    }
    log('firms to read again: ' + todo.length);
    let next = 0;
    const one = async ([cik, rows, withFacts]) => {
      const subs = await get('https://data.sec.gov/submissions/CIK' + cik + '.json'), facts = withFacts ? await get('https://data.sec.gov/api/xbrl/companyfacts/CIK' + cik + '.json') : null;
      if (subs.status !== 200) { m.firms[cik] ||= {}; m.firms[cik].through = asOf; object('firms', [[cik, 'no filing list: status ' + subs.status]], new Set([cik])); m.open[cik].waiting = rows; return; }   // never read as "no filing"
      if (facts && ![200, 404].includes(facts.status)) throw new Error('[official-store] facts of ' + cik + ': status ' + facts.status);
      store('subs', cik, subs.body.toString('utf8'), 'firm');
      if (facts) store('facts', cik, facts.status === 404 ? null : facts.body.toString('utf8'), 'firm');
      judge(cik);
      const list = new Set(JSON.parse(subs.body.toString('utf8')).filings.recent.accessionNumber);
      // A filing the list never shows (deleted, or older than the part of the list that is read) holds the firm for a time only; then it is named.
      const known = m.firms[cik].notListed || [], unlisted = [...known, ...rows.filter((r) => !NO_FACTS.test(r.form) && !known.some((x) => x.accn === r.accn)).map(({ form, accn, day }) => ({ form, accn, day }))].filter((r) => !list.has(r.accn) && r.day > addDays(asOf, -NAME_DAYS));
      const waiting = unlisted.filter((r) => r.day > addDays(asOf, -ASK_DAYS)), named = unlisted.filter((r) => !waiting.includes(r));
      if (named.length) m.firms[cik].notListed = named; else delete m.firms[cik].notListed;
      const why = [...waiting.map((r) => r.form + ' ' + r.accn + ' not in the filing list'), ...absentSince(cik, FACTS_LAG_DAYS).map((x) => x.form + ' ' + x.accn + ' not in the facts')];
      object('firms', why.length ? [[cik, why.join('; ')]] : [], new Set([cik]));
      if (waiting.length) m.open[cik].waiting = waiting; else if (m.open[cik]) delete m.open[cik].waiting;
      m.firms[cik].through = asOf;
    };
    const lane = async () => { while (next < todo.length) { const i = next++; await one(todo[i]); if (i % 25 === 24) save(); } };
    const ends = await Promise.allSettled(Array.from({ length: 4 }, () => lane().catch((e) => { next = todo.length; throw e; })));
    if (todo.length) for (const name of STEPS.slice(STEPS.indexOf('instances'))) delete m.steps[name];   // what was read from the old state is read again
    save();
    const broken = ends.filter((e) => e.status === 'rejected').map((e) => e.reason);
    if (broken.length) throw broken.find((e) => !(e instanceof NetStop)) || broken[0];
    // A day SEC never publishes is named for NAME_DAYS: by then every firm has filed its next annual report, and its whole filing list was read again.
    if (m.notes.daysWithoutIndex) { m.notes.daysWithoutIndex = m.notes.daysWithoutIndex.filter((day) => !index.came.includes(day) && day > addDays(asOf, -NAME_DAYS)); save(); }
  };

  const quarters = (from) => { const out = []; for (let [y, q] = from.split('q').map(Number); ; [y, q] = q === 4 ? [y + 1, 1] : [y, q + 1]) { const end = new Date(Date.UTC(y, q * 3, 0)).toISOString().slice(0, 10); if (end >= asOf) return out; out.push(y + 'q' + q); } };
  const monthsOf = (quarter) => [2, 1, 0].map((k) => quarter.slice(0, 4) + '-' + String(Number(quarter[5]) * 3 - k).padStart(2, '0'));
  const book = (folder, pattern) => { for (const k of Object.keys(m.shared)) if (k.startsWith(folder + '/')) delete m.shared[k]; for (const n of names(at(folder)).filter((x) => pattern.test(x))) m.shared[folder + '/' + n] = sha(fs.readFileSync(at(folder, n))); m.shared = sorted(m.shared); };

  const readSets = async () => {
    const before = setsKey();
    fs.mkdirSync(at('print'), { recursive: true });
    for (const q of quarters(FIRST_SET)) {
      if (fs.existsSync(at('print', q + '.done'))) continue;
      const r = await get(SETS_BASE + q + '.zip');
      if (r.status === 404) { if (q !== quarters(FIRST_SET).at(-1)) throw new Error('[official-store] the data set of ' + q + ' is gone'); continue; }
      fs.rmSync(scratch('sets'), { recursive: true, force: true }); put(scratch('sets', q + '.zip'), r.body);
      await must('sec-statement-sets.js', ['--zips', scratch('sets'), '--ciks', at('ciks.json'), '--out', at('print')]);
      fs.rmSync(scratch('sets'), { recursive: true, force: true });
    }
    // A filing that a set holds by now is no longer read from its pages, as in a folder read from new.
    if (before !== setsKey()) for (const cik of names(at('sec', 'face'))) { const held = new Set(names(at('print', cik)).filter((n) => n.endsWith('.json.gz')).flatMap((n) => Object.keys(readGz(at('print', cik, n))))); for (const accn of names(at('sec', 'face', cik))) if (held.has(accn)) fs.rmSync(at('sec', 'face', cik, accn), { recursive: true, force: true }); }
  };
  const readPrecision = async () => {
    const have = new Set(names(at('precision')).map((n) => n.replace('.json.gz', ''))), wanted = [], gone = [];
    for (const q of [...quarters(FIRST_PRECISION), null]) {
      if (q === null) { const y = asOf.slice(0, 4), k = Math.ceil(Number(asOf.slice(5, 7)) / 3); for (const month of monthsOf(y + 'q' + k)) if (month < asOf.slice(0, 7) && !have.has(month) && (await exists(NOTES_BASE + month.replace('-', '_') + '_notes.zip'))) wanted.push(month); continue; }
      if (!have.has(q)) { if (await exists(NOTES_BASE + q + '_notes.zip')) wanted.push(q); else { for (const month of monthsOf(q)) if (!have.has(month)) { if (await exists(NOTES_BASE + month.replace('-', '_') + '_notes.zip')) wanted.push(month); else gone.push(month); } continue; } }
      for (const month of monthsOf(q)) if (have.has(month)) fs.rmSync(at('precision', month + '.json.gz'));
    }
    m.notes.precisionMonthsNotPublished = gone;
    for (const name of wanted) await must('sec-precision-fetch.js', ['--out', at('precision'), '--archives', name, '--ciks', at('ciks.json')]);
    book('precision', /\.json\.gz$/);
  };
  const readCovers = async () => {
    const [y, mo] = asOf.split('-').map(Number), window = Array.from({ length: COVER_MONTHS }, (_, i) => new Date(Date.UTC(y, mo - 1 - COVER_MONTHS + i, 1)).toISOString().slice(0, 7));
    for (const month of window) {
      if (fs.existsSync(at('shares', 'fsn', month + '.json.gz'))) continue;
      if (!(await exists(NOTES_BASE + month.replace('-', '_') + '_notes.zip'))) { if (month < window.at(-2)) throw new Error('[official-store] no cover pages of ' + month); continue; }
      await must('sec-cover-fetch.js', ['--out', at('shares'), '--months', month]);
    }
    for (const n of names(at('shares', 'fsn'))) if (!window.includes(n.slice(0, 7))) fs.rmSync(at('shares', 'fsn', n));
    book('shares/fsn', /\.json\.gz$/);
  };

  const digest = (cik) => { const f = m.firms[cik], reports = {}; for (const [kind, folder] of [['page', at('sec', 'face', cik)], ['breakdown', at('sec', 'breakdown', cik)]]) for (const accn of names(folder)) reports[kind + ' ' + accn] = f.reports?.[kind + ' ' + accn] || { day: today(), sha256: sha(names(path.join(folder, accn)).map((n) => n + ' ' + sha(fs.readFileSync(path.join(folder, accn, n)))).join('\n')) }; for (const kind of ['instances', 'precision-instances']) for (const n of names(at(kind, cik)).filter((x) => x.endsWith('.xml.gz'))) reports[kind + ' ' + n.slice(0, -7)] = f.reports?.[kind + ' ' + n.slice(0, -7)] || { day: today(), sha256: sha(fs.readFileSync(at(kind, cik, n))) }; if (Object.keys(reports).length) f.reports = reports; else delete f.reports; };

  const instancesFor = async (folder, filings) => {
    if (!filings.length) return { failed: [] };
    put(scratch(folder + '.json'), JSON.stringify(filings));
    return lastLine(await script('sec-instance-fetch.js', ['--sec', at('sec'), '--filings', scratch(folder + '.json'), '--out', at(folder), '--max-mb', '2000']), 'sec-instance-fetch.js', (s) => s.failed.length);
  };
  const failedFirms = (filings, failed, what) => failed.map((line) => [firmOf(filings.find((f) => line.includes(f.accn))?.cik, line), what + ': ' + line]);
  /**
   * Reads the own XBRL file of every filing the facts do not hold. SEC gets three days for the facts first; the firm waits on the open list meanwhile and
   * goes back there when its file does not come. A file that was read stays: the reader leaves it aside once the facts hold the report.
   */
  const readInstances = async () => {
    const wanted = [];
    for (const cik of ours()) {
      if (!m.firms[cik].ownFiles) judge(cik);   // a folder of an earlier state does not know the list yet
      wanted.push(...m.firms[cik].ownFiles.filter((f) => f.filed <= addDays(asOf, -FACTS_LAG_DAYS)).map((f) => ({ cik, accn: f.accn })));
    }
    fs.mkdirSync(at('instances'), { recursive: true });
    const r = await instancesFor('instances', wanted);
    object('instances', failedFirms(wanted, r.failed, 'own XBRL file not read'));
  };
  const readPages = (name, extra) => async () => {
    const key = (cik) => [m.firms[cik].facts?.sha256, names(at('instances', cik)).join(), setsKey()].join('|'), mark = name + 'Of', firms = ours().filter((cik) => (m.firms[cik].facts?.sha256 || names(at('instances', cik)).length) && (m.firms[cik][mark] !== sha(key(cik)) || m.open[cik]?.reasons[name] || m.open[cik]?.reasons.statements));
    if (!firms.length) return;
    // A newest report that could not be read in full is fetched once more, because SEC adds pages later.
    if (name === 'pages') for (const cik of firms) if (m.open[cik]?.reasons.statements && m.firms[cik].newest) fs.rmSync(at('sec', 'face', cik, m.firms[cik].newest.accn), { recursive: true, force: true });
    fs.mkdirSync(at('print'), { recursive: true });
    put(scratch(name + '.json'), JSON.stringify(firms.map((cik) => ({ ticker: m.list.ciks[cik][0], cik, status: 'ok' }))));
    const r = lastLine(await script('sec-statement-fetch.js', ['--sec', at('sec'), '--listings', scratch(name + '.json'), '--as-of', asOf, '--print', at('print'), '--instances', at('instances'), '--max-mb', '8000', ...extra]), 'sec-statement-fetch.js', (s) => s.failed.length);
    const bad = new Map(r.failed.map((line) => [firmOf(pad(/\/data\/(\d+)\//.exec(line)?.[1] || ''), line), 'printed page not read: ' + line]));
    for (const cik of firms) for (const [folder, accn] of bad.has(cik) ? [] : halfStored(dir, cik)) if (folder === (name === 'pages' ? 'face' : 'breakdown')) bad.set(cik, 'printed pages stored in part: ' + accn);
    object(name, [...bad]);
    for (const cik of firms) { digest(cik); if (!bad.has(cik)) m.firms[cik][mark] = sha(key(cik)); }
  };
  /** A filing stored in part goes and is asked for again as a whole; until then the folder is not complete. */
  const dropHalf = () => {
    for (const cik of ours()) for (const [folder, accn] of halfStored(dir, cik)) {
      log('printed pages stored in part, read again: ' + cik + ' ' + accn);
      fs.rmSync(at('sec', folder, cik, accn), { recursive: true, force: true }); delete m.firms[cik][folder === 'face' ? 'pagesOf' : 'breakdownsOf'];
      for (const s of STEPS.slice(STEPS.indexOf('pages'))) delete m.steps[s];
    }
    save();
  };
  const shareStep = (name) => async () => {
    await must('sec-share-events-fetch.js', ['--step', name, '--cache', at('shares'), '--subs', at('sec', 'subs'), '--as-of', asOf]);
    if (name === 'late') object(name, readGz(at('shares', 'late.json.gz')).withoutInstance.filter((x) => x.failed).map((x) => [x.cik, 'cover of ' + x.accn + ' not read']).filter(([cik]) => m.list.ciks[cik]));
    if (name === 'events') { const { missing } = readGz(at('shares', 'events.json.gz')); object(name, missing.map((x) => [x.cik, 'report on shares not read: ' + x.accn]).filter(([cik]) => m.list.ciks[cik])); }
  };

  /** The reader of the statements says itself which newest reports it could not read in full. */
  const probeStatements = async () => {
    const args = ['--sec', at('sec'), '--universe', universe(), '--snapshots', snapshots, '--as-of', asOf, '--print', at('print'), '--instances', at('instances'), '--out', scratch('statements')];
    fs.rmSync(scratch('statements'), { recursive: true, force: true });
    const r = await script('sec-official-report.js', args), file = scratch('statements', 'report.json');
    if (!fs.existsSync(file)) throw new Error('[official-store] sec-official-report.js wrote no report, exit ' + r.code + ': ' + String(r.err).trim().slice(-600));
    const report = readJson(file);
    object('statements', [...report.newestNotRead.map((x) => [x.cik, 'newest report ' + x.accn + ' lacks ' + x.lacks.join(', ')]), ...report.errors.map((x) => [x.cik, String(x.error)])]);
    if (r.code && !report.newestNotRead.length && !report.errors.length) throw new Error('[official-store] sec-official-report.js is red for another reason than single firms: ' + String(r.err).trim().slice(-600));
  };
  const probeRounding = async () => {
    const args = ['--statements', scratch('statements'), '--precision', at('precision'), ...(names(at('precision-instances')).length ? ['--instances', at('precision-instances')] : []), '--out', scratch('rounding')];
    await must('filed-precision-report.js', args);
    const { namedFilings } = require('../scripts/sec-instance-fetch.js'), missing = readJson(scratch('rounding', 'missing-filings.json')), { notListed } = namedFilings(missing, (cik) => JSON.parse(textOf('subs', cik)));
    // A filing without an inline XBRL file has no filed precision to read; its figures stay empty by the rule of the report.
    m.notes.precisionWithoutFile = notListed.sort();
    const wanted = missing.filter((x) => !notListed.includes(x.accn)), r = await instancesFor('precision-instances', wanted);
    object('rounding', failedFirms(wanted, r.failed, 'filed precision not read'));
    for (const cik of new Set(wanted.map((x) => x.cik))) digest(cik);
  };
  const shares = async () => { await must('sec-official-shares-report.js', ['--cache', at('shares'), '--subs', at('sec', 'subs'), '--universe', universe(), '--snapshots', snapshots, '--prices', prices, ...shareEvidence(dir), '--as-of', asOf, '--out', scratch('shares')]); return scratch('shares'); };
  const readCoverTexts = async () => {
    const r = await script('sec-cover-text-fetch.js', ['--shares', await shares(), '--out', at('cover')]);
    const { errors } = lastLine(r, 'sec-cover-text-fetch.js', (s) => s.errors), named = [...String(r.err || '').matchAll(/^(\d{10}) (\S+) (.+)$/gm)];
    if (named.length !== errors) throw new Error('[official-store] ' + errors + ' cover texts not read, ' + named.length + ' named: ' + String(r.err || '').trim().slice(-600));
    object('cover-texts', named.map((x) => [firmOf(x[1], x[0]), 'cover text of ' + x[2] + ' not read: ' + x[3]]));
    const file = at('cover', 'cover.ndjson');   // one line per firm, the newest, in a fixed order
    if (fs.existsSync(file)) put(file, [...new Map(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => [JSON.parse(l).cik, l])).entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, l]) => l + '\n').join(''));
  };
  const readNewShares = async () => {
    fs.mkdirSync(at('new-shares'), { recursive: true });
    const r = await script('sec-new-shares-report.js', ['--shares', await shares(), '--subs', at('sec', 'subs'), '--as-of', asOf, '--cache', at('new-shares', 'cache.ndjson'), '--out', scratch('new-shares'), '--fetch', 'yes']), state = lastLine(r, 'sec-new-shares-report.js', (s) => s.unread || s.withoutList.length);
    if (state.withoutList.length) throw new Error('[official-store] firms without a filing list: ' + state.withoutList.join(', '));
    object('new-shares', Object.entries(readJson(scratch('new-shares', 'new-shares.json'))).filter(([, x]) => x.failed.length).map(([cik, x]) => [cik, 'filings on new shares not read: ' + x.failed.join(', ')]));
  };

  /**
   * The four steps that need a calculation over the firms not on the open list run together: one that was left out and has come back, or that a
   * step could not read, is looked at by all of them again. Their own objections go first, because a firm on the list is not asked for.
   */
  const calculate = async () => {
    const own = ['statements', 'rounding', 'cover-texts', 'new-shares'];
    if (own.every((s) => m.steps[s] === asOf) && !Object.values(m.open).some((o) => own.some((s) => o.reasons[s])) && m.notes.leftOut.every((cik) => m.open[cik])) return;
    for (const s of own) { delete m.steps[s]; object(s, []); }
    m.notes.leftOut = Object.keys(m.open).sort(); save();
    await step('statements', probeStatements); await step('rounding', probeRounding); await step('cover-texts', readCoverTexts); await step('new-shares', readNewShares);
  };

  let stopped = null;
  try {
    await step('list', readList);
    if (unfinished(m, asOf).some((x) => x === 'firms' || x.startsWith('firms not read')) || Object.values(m.open).some((o) => o.reasons.firms || o.reasons.names)) { await readFirms(); m.steps.firms = asOf; save(); }
    await step('fx', async () => { if (!fs.existsSync(at('official-fx.json')) && opt.fx) put(at('official-fx.json'), fs.readFileSync(opt.fx)); await must('fetch-official-fx.js', ['--out', at('official-fx.json')]); });
    await step('sets', readSets); await step('precision', readPrecision); await step('covers', readCovers);
    await step('instances', readInstances); dropHalf(); await step('pages', readPages('pages', [])); await step('breakdowns', readPages('breakdowns', ['--breakdowns', 'yes']));
    for (const name of ['late', 'search', 'receipts', 'events']) await step(name, shareStep(name));
    await calculate();
  } catch (e) {
    if (!(e instanceof NetStop) || e.why !== 'budget') { save(); throw e; }
    stopped = e.message;
  }
  save();
  const missing = unfinished(m, asOf);
  return { complete: !missing.length, missing, open: m.open, stopped };
}

module.exports = { SCHEMA, STEPS, collect, listOf, loadManifest, unfinished, usableRows, changedFiles, halfStored, dayIsOver, inFacts, notInFacts, shareEvidence };
