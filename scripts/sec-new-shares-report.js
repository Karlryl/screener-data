'use strict';
/**
 * scripts/sec-new-shares-report.js: which US share counts a later share issue may have overtaken (W17 b5, shadow).
 *
 *   node scripts/sec-new-shares-report.js --shares <dir with listings.json> --subs <dir with <cik>.json.gz> --as-of <day>
 *     --cache <file.ndjson> --out <dir> [--fetch yes]
 *
 * Reads the filing lists of the board firms, picks the firms and filings that can carry new shares, and judges the documents with
 * lib/sec-new-shares.js. Writes <out>/new-shares.json (per CIK) for scripts/official-size-report.js. A document that was not read
 * is named under `failed` and never counts as "no new shares". Without --fetch only the cache is used. At most two requests a
 * second to sec.gov; three failures in a row stop. The cache holds one line per filing and is only appended to.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), readline = require('node:readline');
const { classifyDocument, combineFirm, isBuyer } = require('../lib/sec-new-shares.js');
const { boundPossible } = require('../lib/official-size.js');
const { plainText, splitSentences, splitAfter } = require('../lib/sec-share-events.js');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { inStartList } = require('../lib/us-start-list.js');

const PAUSE_MS = 500, KEEP = 40000, MAX_DOCS = 4;
const EXHIBIT = /ex.?-?_?(99|1[-_.]?1|d99|101)/i;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const item = (filing, pattern) => /^8-K/.test(filing.form) && pattern.test(filing.items || '');

/**
 * Whether a filing alone makes a firm worth reading: a priced prospectus, an unregistered sale, or a closed acquisition, which can be
 * paid in registered shares without item 3.02.
 * @param {{form: string, items?: string}} filing Entry of the filing list.
 * @returns {boolean} True for a filing that can go with new shares.
 */
const isSign = (filing) => /^424B[1-57]$/.test(filing.form) || item(filing, /\b(?:3\.02|2\.01)\b/);

/**
 * Whether a filing of a chosen firm is read.
 * @param {{form: string, items?: string}} filing Entry of the filing list.
 * @returns {boolean} True for prospectuses, 6-K and the 8-K items in which issues are reported.
 */
const isRead = (filing) => /^424B[1-7]$/.test(filing.form) || filing.form === '6-K' || item(filing, /\b(?:1\.01|2\.01|3\.02|7\.01|8\.01)\b/);

/**
 * Whether a filing speaks of something that can lower the count or exchange the shares: an offer for shares, a merger, a change of the shares, of their
 * rights or of the charter, a change in control, the end of the listing. In its period nobody can say that a count is only too low.
 */
const isAgainst = (filing) => /^(?:SC TO-|SC 14D9|SC 13E-?3|[SF]-4(?:\/A|MEF)?$|DEFM14|PREM14|8-K12|25(?:-NSE)?(?:\/A)?$|15-|15F)/.test(filing.form) || item(filing, /\b(?:3\.01|3\.03|5\.01|5\.03)\b/);

/**
 * The firms to read, each with its filings from the day of the count to the data day, both included.
 * @param {object[]} listings Official-share results with board, cik, asOf, value, reason. @param {(cik: string) => object[]|null} filingsOf Filing list of a firm.
 * @param {string} asOf Data day.
 * @returns {{firms: object[], withoutList: string[]}} Chosen firms and the tickers without a filing list.
 */
function selectFirms(listings, filingsOf, asOf) {
  const firms = new Map(), withoutList = [];
  for (const row of listings) {
    if (!inStartList(row) || !row.cik || !row.asOf) continue;
    if (firms.has(row.cik)) { firms.get(row.cik).tickers.push(row.ticker); continue; }
    const firm = { cik: row.cik, tickers: [row.ticker], name: row.name, countDay: row.asOf, value: row.value ?? null, reason: row.reason || null, ...(row.oldCountIsLow && { oldCountIsLow: true }), filings: null };
    const all = filingsOf(row.cik);
    if (!all) withoutList.push(row.ticker);
    else {
      const later = all.filter((f) => f.filed >= row.asOf && f.filed <= asOf);
      if (later.some(isSign) || row.issueSigns?.some((sign) => sign !== 'own-tender-offer')) Object.assign(firm, { filings: later.filter(isRead), mergers: later.filter((f) => f.form === '425'), against: later.filter(isAgainst).map((f) => [f.form, f.items].filter(Boolean).join(' ')) });
    }
    firms.set(row.cik, firm);
  }
  const atStake = (firm) => firm.value !== null || boundPossible(firm);
  return { firms: [...firms.values()].filter((firm) => firm.filings && atStake(firm)), withoutList };
}

/**
 * The result of one firm from its cached filings; a filing or whole text that is missing stands under `failed`.
 * @param {object} firm Entry of selectFirms. @param {Map<string, object>} filings Cache by accession number. @param {Map<string, string>} full Whole texts by URL.
 * @param {string} asOf Data day.
 * @returns {object} Result of combineFirm with tickers, count day, number of documents and the URLs whose whole text is still needed. `against` names what
 *   in the filings of the period forbids `onlyMore`.
 */
function judgeFirm(firm, filings, full, asOf) {
  const results = [], failed = [], need = [];
  for (const filing of firm.filings) {
    const cached = filings.get(filing.accn);
    if (!cached?.docs?.length) { failed.push(filing.accn); continue; }
    for (const doc of cached.docs) {
      const row = { ...filing, cik: firm.cik, ticker: firm.tickers[0], countDay: firm.countDay, ...doc };
      const result = classifyDocument(full.has(doc.url) ? { ...row, text: full.get(doc.url) } : row, { asOf, name: firm.name });
      if (result.needsFull && !full.has(doc.url)) { need.push(doc.url); if (!failed.includes(filing.accn)) failed.push(filing.accn); }
      results.push(result);
    }
  }
  const combined = combineFirm(results, { failed });
  if (combined.onlyMore) {
    const targets = firm.mergers.filter((f) => !isBuyer(filings.get(f.accn)?.docs?.[0]?.text, firm.name)).map((f) => f.form);
    const splits = firm.filings.filter((f) => filings.get(f.accn).docs.some((doc) => splitAfter(splitSentences(full.get(doc.url) || doc.text).sentences, firm.countDay, f.filed))).map((f) => 'split in ' + f.form);
    const against = [...new Set([...firm.against, ...targets, ...splits])];
    if (against.length) { delete combined.onlyMore; combined.against = against; }
  }
  return { out: { tickers: firm.tickers, countDay: firm.countDay, value: firm.value, reason: firm.reason, filings: firm.filings.length, documents: results.length, ...combined }, need };
}

const listOf = (subs) => { const f = subs.filings?.recent || subs.recent; return f.form.map((form, i) => ({ form, filed: f.filingDate[i], items: f.items[i] || '', accn: f.accessionNumber[i], primary: f.primaryDocument[i] })); };

async function readCache(file) {
  const filings = new Map(), full = new Map();
  if (!fs.existsSync(file)) return { filings, full };
  for await (const line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
    if (!line) continue;
    const row = JSON.parse(line);
    if (row.full) full.set(row.full, row.text); else filings.set(row.accn, row);
  }
  return { filings, full };
}

/** A reader for sec.gov with a pause between requests and one retry; three failures in a row end the run, a 404 is none of them. */
function secReader(agent) {
  let last = 0, failures = 0;
  return async (url) => {
    let problem = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      await sleep(Math.max(0, last + PAUSE_MS - Date.now())); last = Date.now();
      try {
        const response = await fetch(url, { headers: { 'User-Agent': agent }, signal: AbortSignal.timeout(90000) });
        if (response.ok) { const text = await response.text(); failures = 0; return text; }
        problem = 'HTTP ' + response.status; await response.body?.cancel();
        if (response.status === 404) break;
        await sleep(15000);
      } catch (error) { problem = error.name + ': ' + (error.cause?.code || error.message); await sleep(3000); }
    }
    if (problem !== 'HTTP 404' && ++failures >= 3) throw Object.assign(new Error('three failures in a row, last ' + problem), { fatal: true });
    throw new Error(problem);
  };
}

async function fetchFiling(firm, filing, get) {
  const base = 'https://www.sec.gov/Archives/edgar/data/' + Number(firm.cik) + '/' + filing.accn.replace(/-/g, '') + '/';
  const names = [filing.primary];
  if (/^(?:8-K|6-K)/.test(filing.form)) {
    const index = JSON.parse(await get(base + 'index.json'));
    if (!Array.isArray(index.directory?.item)) throw new Error('filing index without files');
    for (const { name } of index.directory.item) if (names.length < MAX_DOCS && EXHIBIT.test(name) && /\.htm$/i.test(name) && !names.includes(name)) names.push(name);
  }
  const docs = [];
  for (const doc of names) { const text = plainText(await get(base + doc)); docs.push({ doc, url: base + doc, chars: text.length, text: text.slice(0, KEEP) }); }
  return { accn: filing.accn, cik: firm.cik, docs };
}

async function main(argv) {
  const opt = {}, names = { '--shares': 'shares', '--subs': 'subs', '--as-of': 'asOf', '--cache': 'cache', '--out': 'out', '--fetch': 'fetch' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.shares || !opt.subs || !opt.cache || !opt.out || !/^\d{4}-\d{2}-\d{2}$/.test(opt.asOf || '') || ![undefined, 'yes'].includes(opt.fetch)) { console.error('Required: --shares --subs --as-of --cache --out, optional --fetch yes'); return 2; }
  const filingsOf = (cik) => { const file = path.join(opt.subs, cik + '.json.gz'); return fs.existsSync(file) ? listOf(JSON.parse(zlib.gunzipSync(fs.readFileSync(file)))) : null; };
  const { firms, withoutList } = selectFirms(JSON.parse(fs.readFileSync(path.join(opt.shares, 'listings.json'), 'utf8')), filingsOf, opt.asOf);
  const cache = await readCache(opt.cache), out = {}, unread = [];
  if (opt.fetch) {
    const get = secReader(assertSecContact());
    const keep = (row) => fs.appendFileSync(opt.cache, JSON.stringify(row) + '\n');
    const attempt = async (what, work) => { try { await work(); } catch (error) { if (error.fatal) throw error; console.error(what + ' ' + error.message); } };
    for (const firm of firms) {
      for (const filing of [...firm.filings, ...firm.mergers]) if (!cache.filings.has(filing.accn)) await attempt(filing.accn, async () => { const row = await fetchFiling(firm, filing, get); cache.filings.set(row.accn, row); keep(row); });
      for (const url of judgeFirm(firm, cache.filings, cache.full, opt.asOf).need) await attempt(url, async () => { const text = plainText(await get(url)); cache.full.set(url, text); keep({ full: url, text }); });
    }
  }
  for (const firm of firms) { const judged = judgeFirm(firm, cache.filings, cache.full, opt.asOf); out[firm.cik] = judged.out; unread.push(...judged.out.failed); }
  fs.mkdirSync(opt.out, { recursive: true });
  fs.writeFileSync(path.join(opt.out, 'new-shares.json'), JSON.stringify(out, null, 1) + '\n');
  const states = {}; for (const row of Object.values(out)) states[row.result] = (states[row.result] || 0) + 1;
  console.log(JSON.stringify({ firms: firms.length, states, unread: unread.length, withoutList }));
  return unread.length || withoutList.length ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { isSign, isRead, selectFirms, judgeFirm };
