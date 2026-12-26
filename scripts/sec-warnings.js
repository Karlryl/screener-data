'use strict';
/**
 * scripts/sec-warnings.js: writes v1/warnzeichen/meldungen.json, the official warning signs of each US listing (rules: lib/sec-warnings.js).
 *
 * update: keeps one state per firm and fetches only what changed. SEC's daily index names the firms that filed; only their lists are read, and until
 * a list shows the filing the index names, nothing is said about that firm. Then the main document of each new 8-K item is read: does it speak of the item?
 * New listings follow, then the lists of all firms not looked at for a week, or since a day whose index SEC never gave: whoever has waited longest
 * comes first. At most four requests a second. Both commands compare with the published file: a new one that is broken, that lost far too many rows or
 * a confirmed sign is not written (the state is), and the exit code is 1. All days are UTC days and never lie ahead of the clock.
 *
 *   node scripts/sec-warnings.js update --universe <filter/universum.json> --state <file.json.gz> --out <file.json> --previous <published file>
 *     [--seed external-data/sec-warnings-state.json.gz] [--as-of YYYY-MM-DD] [--budget-min 40]
 *   node scripts/sec-warnings.js check --file <file.json> --previous <published file> [--as-of YYYY-MM-DD]
 *     in place of --previous: --first yes (nothing was published yet)
 *     after somebody looked at it: --accept-shrink yes, --accept-lost <accession,accession>
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { RATE_LIMIT_BACKOFF_MS } = require('../lib/sec-rate-limit.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { companyIndexUrl, isIndexDay, isDailyIndexText, parseFormIndex } = require('../lib/sec-daily-index.js');
const { guardTerms } = require('../lib/guard-terms.js');
const { readList, judge, itemSays, olderPages, windowStart, filingUrl, buildFile, fileErrors, lossErrors, KINDS } = require('../lib/sec-warnings.js');

/** Raise it when readList changes: every list is read again, and until that the firm counts as not checked. */
const READER = 2;
/** Raise it when itemSays changes: every text is read again. */
const TEXT_READER = 3;
const STATE = 'sec-warnings-state/v1', SPACING_MS = 250, DAY = 86400000, STOP_AFTER = 5;
const LOOK_DAYS = 7, GAP_LOOK_DAYS = 3, LATE_DAYS = 14, MIN_INDEX_ROWS = 200, REDIRECTS = 3, MAX_UNREAD = 0.02;
/** The signs themselves, the reports that follow a late one, and the end of a foreign firm's duty to report. */
const TRIGGER = /^(8-K|NT 10-[KQ]|NT 20-F|10-[KQ]|20-F|40-F|15F-)/;
const today = () => new Date().toISOString().slice(0, 10), plus = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10), age = (day, asOf) => (Date.parse(asOf) - Date.parse(day)) / DAY;

/** The contact in the User-Agent belongs to SEC alone, so a redirect is followed only inside sec.gov. */
async function ask(url, agent) {
  for (let hop = 0; hop <= REDIRECTS; hop++) {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:' || !/(^|\.)sec\.gov$/.test(hostname)) throw Object.assign(new Error('address outside sec.gov'), { name: 'redirect to ' + hostname });
    const res = await fetch(url, { headers: { 'User-Agent': agent }, redirect: 'manual', signal: AbortSignal.timeout(60000) }), to = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (!to) return { status: res.status, body: res.ok ? await res.text() : void (await res.arrayBuffer()) };
    await res.arrayBuffer();
    url = new URL(to, url).href;
  }
  return { status: 'too many redirects' };
}

/** One request at a time, each tried twice. Returns the body, null for "not there" (404), throws an error marked `network` on anything else. SEC refuses a busy caller with
 * 429, 503 or 403: then it waits before the second try. Only for a daily index 403 also means "not there" (`absent403`): that is SEC's answer for a day without one. */
function secFetcher(agent, spacing = SPACING_MS, pause = RATE_LIMIT_BACKOFF_MS) {
  let last = 0;
  return async function get(url, { absent403 = false } = {}) {
    for (let attempt = 1; ; attempt++) {
      const wait = last + spacing - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      last = Date.now();
      const { status, body } = await ask(url, agent).catch((e) => ({ status: e.name }));
      if (body !== undefined) return body;
      if (status === 404 || (status === 403 && absent403)) return null;
      if (attempt >= 2) throw Object.assign(new Error('SEC answered ' + status + ' for ' + url), { network: true });
      if (status === 429 || status === 503 || status === 403) await new Promise((r) => setTimeout(r, pause));
    }
  };
}

const newState = (asOf) => ({ schema: STATE, textReader: TEXT_READER, indexedThrough: plus(asOf, -1), gaps: [], pending: {}, asked: {}, tickers: {}, firms: {}, texts: {} });

/** The filing list of one firm with the older pages the look-back needs: what it says, and every accession number it shows. */
async function readFirm(cik, asOf, get) {
  const load = async (name) => { const text = await get('https://data.sec.gov/submissions/' + name); if (!text) throw new Error('no ' + name); return JSON.parse(text); };
  const subs = await load('CIK' + cik + '.json'), pages = {};
  if (Number(subs.cik) !== Number(cik)) throw new Error('the list of another firm');
  for (const name of olderPages(subs, asOf)) pages[name] = await load(name);
  return { list: readList(subs, { asOf, pages }), shown: new Set([subs.filings.recent, ...Object.values(pages)].flatMap((p) => p.accessionNumber)) };
}

/** The 8-K items of a firm inside the look-back whose text was not read yet, one entry per filing. */
function unreadTexts(firm, texts, asOf) {
  const open = new Map(), start = windowStart(asOf);
  for (const r of firm?.list.items || []) if (KINDS[r.kind].item && r.filed >= start && r.document && !texts[r.accn]?.[r.kind]) open.set(r.accn, { document: r.document, kinds: [...(open.get(r.accn)?.kinds || []), r.kind] });
  return open;
}

/**
 * Brings the state up to date.
 * @param {object|null} state Last state, changed in place. @param {{asOf: string, universe: (object[]|null), get: function(string): Promise<string|null>, late: function(): boolean, shrink?: boolean}} run
 *   Data day, rows of filter/universum.json (null: the listings of the last run), the fetcher, whether the time budget is used up, and whether somebody has looked at a shrunken universe.
 * @returns {Promise<{state: object, stats: object}>} The new state and what was done.
 */
async function update(state, { asOf, universe, get, late, shrink = false }) {
  state = state || newState(asOf);
  if (state.schema !== STATE) throw new Error('state of another format');
  if (state.indexedThrough >= asOf) throw new Error('the state is ahead of the data day: ' + state.indexedThrough);
  if (state.textReader !== TEXT_READER) Object.assign(state, { textReader: TEXT_READER, texts: {} });
  const stats = { indexDays: 0, touched: 0, lists: 0, texts: 0, failed: [], left: 0 };
  const listed = await get('https://www.sec.gov/files/company_tickers.json');
  if (!listed) throw new Error('SEC ticker list not available');
  const ofSec = new Map(Object.values(JSON.parse(listed)).map((x) => [x.ticker, String(x.cik_str).padStart(10, '0')]));
  if (ofSec.size < 5000) throw new Error('SEC ticker list has only ' + ofSec.size + ' entries');
  // SEC's list loses a ticker now and then while the firm goes on. The number known before stays as long as the firm's own filing list names the ticker;
  // a ticker that belongs to nobody or to somebody else now is not in it.
  const tickers = {}, known = (t) => (state.firms[state.tickers[t]]?.list.names?.includes(t) ? state.tickers[t] : null);
  for (const r of universe || Object.keys(state.tickers).map((t) => ({ t }))) if (!r.t.includes('.')) tickers[r.t] = ofSec.get(r.t) || known(r.t);
  const count = Object.keys(tickers).length, before = Object.keys(state.tickers).length;
  if (!count) throw new Error('no US listing to read');
  if (!shrink && count < 0.8 * before) throw new Error('only ' + count + ' US listings after ' + before);
  state.tickers = tickers;
  const ours = new Set(Object.values(tickers).filter(Boolean)), { pending, firms, texts, asked } = state, touched = new Set();

  const readIndex = async (day) => {
    const text = await get(companyIndexUrl(day), { absent403: true });
    if (!isDailyIndexText(text)) return false;
    const rows = parseFormIndex(text).map((r) => ({ ...r, accn: (/(\d{10}-\d{2}-\d{6})\.txt$/.exec(r.fileName) || [])[1] })), lines = text.split(/\n(?=-{5,})/)[1].split('\n').filter((l) => l.trim()).length - 1;
    if (rows.length < MIN_INDEX_ROWS || rows.length < lines || rows.some((r) => !r.accn)) return false; // rows we cannot read could name a filing of ours
    for (const r of rows) if (ours.has(r.cik) && TRIGGER.test(r.form)) { touched.add(r.cik); (pending[r.cik] = pending[r.cik] || {})[r.accn] = day; }
    if (!/^[a-z]/.test(text.trimEnd().split('\n').pop())) return false; // names in small letters come last: without them the index breaks off, and only what it names counts
    stats.indexDays++;
    return true;
  };
  // A day without an index is a gap only once a later day has one (closed offices); until then the cursor waits for it.
  const gaps = [];
  for (const day of state.gaps) if (!(await readIndex(day))) gaps.push(day);
  let open = [];
  for (let day = plus(state.indexedThrough, 1); day < asOf; day = plus(day, 1)) {
    if (!isIndexDay(day)) { if (!open.length) state.indexedThrough = day; continue; }
    if (await readIndex(day)) { gaps.push(...open); open = []; state.indexedThrough = day; } else open.push(day);
  }
  state.gaps = gaps;
  stats.touched = touched.size;

  let failures = 0;
  const stop = () => late() || failures >= STOP_AFTER;
  const attempt = async (what, job) => { try { await job(); failures = 0; } catch (e) { stats.failed.push(what + ' ' + e.message); failures = e.network ? failures + 1 : 0; } };
  const readTexts = async (cik) => {
    for (const [accn, { document, kinds }] of unreadTexts(firms[cik], texts, asOf)) {
      if (stop()) return;
      await attempt(cik + ' ' + accn, async () => {
        const html = await get(filingUrl(cik, accn).replace(/[^/]+$/, document));
        // A document that breaks off must not look like one that says nothing of the item.
        if (!html || (/\.html?$/i.test(document) && !/<\/(?:html|body|document)\s*>/i.test(html.slice(-2000)))) throw new Error('main document missing or cut off');
        texts[accn] = { ...texts[accn], ...Object.fromEntries(kinds.map((k) => [k, itemSays(html, k)])) };
        stats.texts++;
      });
    }
  };
  // Texts left over from the last run first: they are few, and a week's look at all lists must not keep them waiting.
  for (const cik of ours) await readTexts(cik);

  const missed = gaps.filter((day) => age(day, asOf) >= GAP_LOOK_DAYS).pop() || '';
  // Firms nothing can be said about come first. Within a group the one asked longest ago is first, so a firm that fails every day keeps nobody else waiting.
  const rank = (cik) => { const f = firms[cik]; return pending[cik] ? 0 : !f || f.reader !== READER || !f.list.complete ? 1 : f.seen <= missed || age(f.seen, asOf) >= LOOK_DAYS ? 2 : 3; };
  const since = (cik) => asked[cik] || firms[cik]?.seen || '', work = [...ours].filter((c) => rank(c) < 3).sort((a, b) => rank(a) - rank(b) || (since(a) === since(b) ? (a < b ? -1 : 1) : since(a) < since(b) ? -1 : 1));
  for (const cik of work) {
    if (stop()) { stats.left++; continue; }
    asked[cik] = asOf;
    await attempt(cik, async () => {
      const { list, shown } = await readFirm(cik, asOf, get);
      firms[cik] = { list, reader: READER, seen: asOf };
      stats.lists++;
      delete asked[cik]; // `seen` takes over; what stays here failed
      // Only the firm's own list, or an answer that the filing itself is gone, ends the wait: SEC takes one back now and then, but time alone proves nothing.
      // A refusal (403) throws and the wait goes on; and "gone" (404) counts only while another filing of the firm can be fetched.
      const at = (accn) => get(filingUrl(cik, accn)), gone = async (accn) => shown.size > 0 && await at(accn) === null && !!await at([...shown][0]), waiting = [];
      for (const [accn, day] of Object.entries(pending[cik] || {})) if (!shown.has(accn) && !(age(day, asOf) > LATE_DAYS && await gone(accn))) waiting.push([accn, day]);
      if (waiting.length) pending[cik] = Object.fromEntries(waiting); else delete pending[cik];
    });
    await readTexts(cik);
  }
  for (const o of [firms, pending, asked]) for (const cik of Object.keys(o)) if (!ours.has(cik)) delete o[cik];
  const used = new Set(Object.values(firms).flatMap((f) => f.list.items.map((r) => r.accn)));
  for (const accn of Object.keys(texts)) if (!used.has(accn)) delete texts[accn];
  // A gap is closed by its index or once every firm's own list was read after that day. A few firms whose list SEC does not give must not hold the whole
  // file back for good: they were asked in this run without success, so they alone count as not read until their list comes.
  state.gaps = gaps.filter((day) => {
    const behind = [...ours].filter((cik) => !(firms[cik]?.seen > day));
    if (behind.length > MAX_UNREAD * ours.size || behind.some((cik) => asked[cik] !== asOf)) return true;
    for (const cik of behind) if (firms[cik]) firms[cik].reader = 0;
    return false;
  });
  stats.stopped = failures >= STOP_AFTER;
  return { state, stats };
}

/** The published view of a state. A list read by an older reader counts as not read; its signs stay. The file is only as new as the day before its oldest gap. */
function publish(state, asOf) {
  const firms = {};
  for (const cik of new Set(Object.values(state.tickers).filter(Boolean))) {
    const f = state.firms[cik], r = judge(f?.list || null, { asOf, cik, texts: state.texts, pending: !!state.pending[cik] });
    firms[cik] = f && f.reader !== READER ? { ...r, check: 'none', reason: 'list-not-read', from: null } : r;
  }
  return buildFile({ asOf, indexedThrough: [state.indexedThrough, ...state.gaps.map((day) => plus(day, -1))].sort()[0], tickers: state.tickers, firms });
}

/** The first state that can be read: the last run's, else the seed. */
function readState(...files) {
  for (const file of files) if (file && fs.existsSync(file)) {
    try {
      const state = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
      if (state.schema !== STATE) throw new Error('another format');
      return state;
    } catch (e) { console.log('::warning::[sec-warnings] ' + path.basename(file) + ' not usable (' + e.message + ')'); }
  }
  return null;
}

/** Writes a state so that a broken write never replaces a good one. */
function writeState(file, state) { writeFileAtomic(file, zlib.gzipSync(JSON.stringify(state))); }

/** Why a file must not replace the published one: `opt` as given on the command line. */
function refusals(file, opt) {
  const errors = fileErrors(file, opt.asOf);
  if (guardTerms().some((t) => JSON.stringify(file).toLowerCase().includes(t))) errors.push('a guarded term'); // the guard over the whole export would stop the boards
  if (errors.length || opt.first === 'yes') return errors;
  let previous = null;
  try { previous = JSON.parse(fs.readFileSync(opt.previous, 'utf8')); } catch { /* lossErrors names it */ }
  return lossErrors(file, previous, { shrink: opt.shrink === 'yes', lost: (opt.lost || '').split(',') });
}

async function main([command, ...argv]) {
  const opt = { asOf: today(), budget: '40' }, names = { '--universe': 'universe', '--state': 'state', '--seed': 'seed', '--out': 'out', '--as-of': 'asOf', '--budget-min': 'budget', '--file': 'file', '--previous': 'previous', '--first': 'first', '--accept-shrink': 'shrink', '--accept-lost': 'lost' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!(opt.asOf <= today())) { console.error('--as-of lies ahead of the clock (UTC)'); return 2; }
  const compared = opt.previous || opt.first === 'yes';
  if (command === 'check' && opt.file && compared) {
    const errors = refusals(JSON.parse(fs.readFileSync(opt.file, 'utf8')), opt);
    for (const e of errors.slice(0, 20)) console.error('[sec-warnings] ' + e);
    if (!errors.length) console.log('[sec-warnings] file is good');
    return errors.length ? 1 : 0;
  }
  if (command !== 'update' || !opt.universe || !opt.state || !opt.out || !compared || !(Number(opt.budget) > 0)) { console.error('usage: update --universe --state --out | check --file, each with --previous <published file> or --first yes'); return 2; }
  const universe = fs.existsSync(opt.universe) ? JSON.parse(fs.readFileSync(opt.universe, 'utf8')).rows : null, end = Date.now() + Number(opt.budget) * 60000;
  const { state, stats } = await update(readState(opt.state, opt.seed), { asOf: opt.asOf, universe, shrink: opt.shrink === 'yes', get: secFetcher(assertSecContact()), late: () => Date.now() > end });
  for (const f of [opt.state, opt.out]) fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true });
  writeState(opt.state, state);
  const file = publish(state, opt.asOf), errors = refusals(file, opt);
  if (!errors.length) writeFileAtomic(opt.out, JSON.stringify(file) + '\n');
  console.log(JSON.stringify({ indexedThrough: file.indexedThrough, gaps: state.gaps, ...file.counts, ...stats, failed: stats.failed.length }));
  for (const f of stats.failed.slice(0, 10)) console.log('::warning::[sec-warnings] ' + f);
  if (stats.stopped) console.log('::warning::[sec-warnings] SEC refused ' + STOP_AFTER + ' requests in a row, the run stopped there; what was read is kept');
  if (stats.left) console.log('::warning::[sec-warnings] ' + stats.left + ' firms not read in this run');
  for (const e of errors.slice(0, 20)) console.log('::error::[sec-warnings] NOT PUBLISHED, the published file stays: ' + e);
  return errors.length ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error('[sec-warnings] ' + e.message); process.exitCode = 1; });
module.exports = { update, publish, refusals, newState, secFetcher, readState, writeState, main, READER };
