#!/usr/bin/env node
'use strict';
/**
 * scripts/fetch-kr-dart-quarters.js — append-only store of the revenue lines Korean board companies filed with
 * OpenDART (FSS), for the second-source check of W2 ("richtige und frische Zahlen", 19.12.2026).
 *   -> external-data/exchange-quarters/kr.json
 * and, from the same answers without an extra call, of the other statement lines the scores need
 *   -> external-data/exchange-quarters/kr-statements.json (lines, checks and reading: lib/kr-dart-statements.js)
 *
 * SHADOW: nothing reads kr.json or the statement store for a board number (guards: tests/kr-dart-quarters.test.js,
 * tests/kr-dart-statements.test.js). The comparison with the board is scripts/kr-dart-shadow-report.js.
 *
 * What one run does (workflow .github/workflows/kr-dart-quarters.yml, only when the secret OPENDART_API_KEY exists):
 *   1. Korean tickers of the newest board day (board-history/<date>/*.json, .KS and .KQ).
 *   2. Ticker -> corp_code from corpCode.xml (one download, only when a board ticker is unmapped and the last
 *      download is 7 days old or the ticker was never tried). A preferred share maps to its common share's company.
 *   3. company.json per company for the fiscal year end (acc_mt). Only December years get quarters. Asked again after
 *      90 days, at most 20 firms per run (the longest unasked first). The stored month is never overwritten: a different
 *      one is recorded next to it (company.yearEnd), no more reports are asked for that firm and the report puts it
 *      outside the rate, until someone corrects the store.
 *   4. fnlttSinglAcntAll per company and report (window: the last 6 quarter ends, first call 20 days after the
 *      quarter end), consolidated (CFS) first; a CFS answer 013 asks for the separate statements (OFS), and the
 *      observation keeps its basis. Capped queue (--cap, default 900 calls): never asked first, then 013 retries
 *      after 3 days, failed calls after 20 hours, re-reads of stored reports after 30 days. A report with an unreadable
 *      amount is asked again after 20 hours, three times, then under the 30 day rule (no failed call, named gap).
 *   5. Each observation is the raw revenue line (value = thstrm_amount, ytd = thstrm_add_amount, won) or a named
 *      gap; quarters are derived on reading (lib/kr-dart-quarters.js singleQuarters). Same numbers again add a
 *      confirmation (with the receipt number), different numbers a new observation. Nothing is ever removed
 *      (assertAppendOnly), the write is atomic.
 *
 * Failure behaviour: no key -> exit 0, nothing written. A key or access status (010, 011, 012, 101, 901) or a
 * request limit (020) stops asking; what was read before is written. 020 and 800 (maintenance) exit 0 with a
 * warning (the next run continues the queue), a key problem exits 1. A report that failed before is asked after all others.
 * One stored as consolidated that now answers 013 keeps the stored figures and is named in a warning. 10 failed calls in a row, or at least 5 that
 * are more than 20 % of the calls, stop the run with exit 1 after writing what passed. Failed company.json calls do not
 * count there: a firm without an answer must not keep the reports of all others from being asked. They are named in one
 * warning line; at least 10 that are more than 20 % of the firms asked end the asking for fiscal year ends, and the run
 * goes on with the reports and exits 1 (the endpoint is down). The workflow step has
 * continue-on-error, so no DART error can turn another job red.
 *
 * The key travels only in the request URL (OpenDART has no header auth). Every message from a request is passed
 * through redactKey before it is logged or thrown, and the store text is checked by assertNoKey before the write.
 *
 * Usage: node scripts/fetch-kr-dart-quarters.js [--store-out=<file>] [--board-dir=<dir>] [--cap=900] [--max-minutes=22] [--today=YYYY-MM-DD]
 *   --store-out  write the store there instead of the live file (offline tests, manual trials); the live file is still the base.
 *                the statement store goes next to it.
 * Env: OPENDART_API_KEY (OPENDART_KEY accepted, the name the older KR scripts use).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { fetchJson, fetchBuffer } = require(path.join(ROOT, 'lib/fetch-retry.js'));
const { writeFileAtomic } = require(path.join(ROOT, 'lib/atomic-write.js'));
const { unzipFirstEntry } = require(path.join(ROOT, 'discovery/opendart-kr.js'));
const S = require(path.join(ROOT, 'lib/exchange-quarter-store.js'));
const K = require(path.join(ROOT, 'lib/kr-dart-quarters.js'));
const { pickStatements, unprovenIds, ASSUMPTIONS } = require(path.join(ROOT, 'lib/kr-dart-statements.js'));
const { isMetadataSnapshot } = require(path.join(ROOT, 'lib/snapshot-fs.js'));

const LIVE_STORE = path.join(ROOT, 'external-data', 'exchange-quarters', 'kr.json');
const BOARD_HISTORY = path.join(ROOT, 'board-history');
const API = 'https://opendart.fss.or.kr/api/';
const USER_AGENT = 'screener-data opendart-quarters (github.com/Karlryl/screener-data)';
const PAUSE_MS = 500;
const DEFAULT_CAP = 900;
// 19.12.2026 CI dry run: about 2 s per call and 4 min for corpCode.xml, so 900 calls do not fit the 30-minute step.
// The run stops asking after --max-minutes (default 22) and writes; it also writes every CHECKPOINT_CALLS calls, so a
// killed step still leaves the work done so far in the store.
const DEFAULT_MAX_MINUTES = 22;
const CHECKPOINT_CALLS = 100;
// corpCode.xml listed 4,029 companies on 19.12.2026; fewer than this is a broken or cut download
const MIN_LISTED_CODES = 2000;
// --cap counts requests sent: fetch-retry runs with one attempt per call (see fetchOpts).
const WINDOW_QUARTERS = 6;
const LEAD_DAYS = 20;
const DAY_MS = 24 * 3600 * 1000;
const CORPCODE_EVERY_MS = 7 * DAY_MS;
const RETRY_NODATA_MS = 3 * DAY_MS;
const RETRY_FAIL_MS = 20 * 3600 * 1000;   // below a day: the daily start jitters, exactly 24 h would slip to the day after
const REREAD_MS = 30 * DAY_MS;
const UNREADABLE_RETRIES = 3;
const YEAR_END_REFRESH_MS = 90 * DAY_MS;
const YEAR_END_PER_RUN = 20;   // about 230 firms: all of them within 12 runs, a small part of the 900-call cap
const QUOTA_STATUS = new Set(['020', '800']);

function argValue(argv, name) {
  const hit = argv.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : null;
}

/**
 * Korean tickers of one board day, in file order, without duplicates.
 * @param {string} dir board-history/<date>
 * @returns {string[]} tickers ending in .KS or .KQ
 */
function boardTickers(dir) {
  const out = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json') && !isMetadataSnapshot(n)).sort()) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { throw new Error('board file unreadable: ' + f + ' (' + e.message + ')'); }
    for (const rows of Object.values((j && j.cohort) || {})) {
      for (const r of Array.isArray(rows) ? rows : []) {
        if (r && K.krxCode(r.ticker) && !out.includes(r.ticker)) out.push(r.ticker);
      }
    }
  }
  return out;
}

/**
 * Newest board day folder under board-history/ (YYYY-MM-DD).
 * @param {string} root board-history folder
 * @returns {string} absolute path of the newest day
 */
function newestBoardDir(root) {
  const days = fs.readdirSync(root).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (!days.length) throw new Error('no board day under ' + root);
  return path.join(root, days[days.length - 1]);
}

function loadStore(file) {
  if (!fs.existsSync(file)) return null;
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (s.market !== 'KR' || !s.companies || !s.sources) throw new Error(file + ' is not a kr.json store');
  return s;
}

/**
 * The statement store next to a revenue store (kr.json -> kr-statements.json), so a trial run never touches the live one.
 * @param {string} revenueFile path of the revenue store
 * @returns {string} path of the statement store
 */
function statementsFileOf(revenueFile) {
  return revenueFile.replace(/\.json$/, '') + '-statements.json';
}

function freshStatements() {
  return {
    schemaVersion: 1,
    market: 'KR',
    currency: 'KRW',
    unit: 'won',
    source: 'OpenDART (Financial Supervisory Service, Korea), fnlttSinglAcntAll; statement lines as filed, signs as filed (purchases, dividends and repurchases come with either sign)',
    columns: 'a = account id or printed label, v = thstrm_amount, y = thstrm_add_amount, p = frmtrm_amount, pq = frmtrm_q_amount, py = frmtrm_add_amount; read with lib/kr-dart-statements.js',
    assumptions: ASSUMPTIONS,
    unprovenIds: unprovenIds(),
    sources: {},
    companies: {},
  };
}

function freshStore() {
  return {
    schemaVersion: 1,
    market: 'KR',
    currency: 'KRW',
    unit: 'won',
    source: 'OpenDART (Financial Supervisory Service, Korea), fnlttSinglAcntAll; amounts as filed, revenue line only',
    tickers: {},
    fetchState: {},
    sources: {},
    companies: {},
  };
}

async function main(opts = {}) {
  const argv = opts.argv || process.argv.slice(2);
  const log = opts.log || ((m) => console.log(m));
  const rawKey = opts.key !== undefined ? opts.key : (process.env.OPENDART_API_KEY || process.env.OPENDART_KEY || '');
  const key = String(rawKey || '').trim();
  // one line per message (an API text starting with '::' on its own line would be a workflow command), key removed
  const say = (m) => log(K.redactKey(m, key).replace(/[\r\n]+/g, ' '));
  if (!key) { say('[kr-dart] no OPENDART_API_KEY: skipped, nothing written'); return { exitCode: 0, skipped: true }; }
  // OpenDART keys are 40 letters and digits (guide: "발급받은 인증키(40자리)"). Anything else would travel URL-encoded
  // and slip past the redaction (security review 19.12.2026, L1): refuse before the first call.
  if (!K.KEY_RE.test(key)) { say('[kr-dart] OPENDART_API_KEY is not 40 letters or digits: no call made, fix the secret'); return { exitCode: 1, badKey: true }; }
  const now = (opts.now || (() => new Date()))();
  const today = argValue(argv, 'today') || now.toISOString().slice(0, 10);
  const nowIso = now.toISOString();
  const nowMs = now.getTime();
  const liveFile = opts.liveStore || LIVE_STORE;
  const outFile = opts.storeOut || argValue(argv, 'store-out') || liveFile;
  const cap = Number(argValue(argv, 'cap') || opts.cap || DEFAULT_CAP);
  if (!Number.isInteger(cap) || cap < 1) throw new Error('--cap must be a positive integer');
  const maxMinutes = Number(argValue(argv, 'max-minutes') || opts.maxMinutes || DEFAULT_MAX_MINUTES);
  if (!(maxMinutes > 0)) throw new Error('--max-minutes must be a positive number');
  const clock = opts.clock || (() => Date.now());
  const deadline = clock() + maxMinutes * 60000;
  let timeUp = false;
  const outOfTime = () => { if (!timeUp && clock() >= deadline) timeUp = true; return timeUp; };
  const boardDir = opts.boardDir || argValue(argv, 'board-dir') || newestBoardDir(opts.boardHistory || BOARD_HISTORY);

  // one transport request per counted call (versuche 1): --cap is a hard limit on requests sent to OpenDART; a failed
  // request is retried by the queue a day later (Codex review round 2, P2-3)
  const fetchOpts = { headers: { 'User-Agent': USER_AGENT }, pauseMs: opts.pauseMs !== undefined ? opts.pauseMs : PAUSE_MS, versuche: 1 };
  const getJson = opts.getJson || ((u) => fetchJson(u, fetchOpts));
  const getBuffer = opts.getBuffer || ((u) => fetchBuffer(u, { ...fetchOpts, timeoutMs: 120000 }).then((a) => a.body));
  // corpCode.xml was 3.6 MB zipped on 19.08.2026; anything far larger is not the code list (security review L3)
  const MAX_ZIP_BYTES = 50 * 1024 * 1024;
  const url = (endpoint, params) => API + endpoint + '?crtfc_key=' + encodeURIComponent(key)
    + Object.entries(params).map(([k, v]) => '&' + k + '=' + encodeURIComponent(v)).join('');
  // every request error passes through here: fetch-retry puts the full URL (with the key) into its messages
  const safe = async (fn) => {
    try { return { ok: true, v: await fn() }; } catch (e) { return { ok: false, err: K.redactKey(e && e.message, key) }; }
  };

  const prev = loadStore(liveFile);
  const store = prev ? JSON.parse(JSON.stringify(prev)) : freshStore();
  const statementsFile = statementsFileOf(outFile);
  const prevStatements = loadStore(statementsFileOf(liveFile));
  const statements = prevStatements ? { ...freshStatements(), sources: { ...prevStatements.sources }, companies: JSON.parse(JSON.stringify(prevStatements.companies)) } : freshStatements(); // the header is always the current one
  const statementStats = { new: 0, changed: 0, confirmed: 0 }, unusable = {}; // gap of a printed line -> how often in this run
  store.tickers = store.tickers || {};
  store.fetchState = store.fetchState || {};
  const fsr = store.fetchState;
  fsr.reports = fsr.reports || {};
  const tickers = boardTickers(boardDir);
  say(`[kr-dart] board day ${path.basename(boardDir)}: ${tickers.length} Korean tickers`);

  let calls = 0, failures = 0, failStreak = 0, stop = null, corpCodeFailed = false;
  const stats = { asked: 0, new: 0, changed: 0, confirmed: 0, gaps: 0, nodata: 0 };
  let sid = 'opendart ' + nowIso;
  for (let n = 2; store.sources[sid] || statements.sources[sid]; n += 1) sid = 'opendart ' + nowIso + ' #' + n;
  // the one write path (checkpoint and final): append-only against the store read at the start, key check, atomic.
  // Both stores are checked before either is written. The statements go first: fetchState in kr.json is the memory of
  // the queue, so a run killed between the two writes asks the report again instead of missing its statements.
  const persist = (checkpoint) => {
    store.sources[sid] = { fetchedAt: nowIso, boardDay: path.basename(boardDir), calls, failures, ...stats,
      ...(stop ? { stopped: stop.reason } : {}), ...(timeUp ? { stopped: 'time budget' } : {}), ...(checkpoint ? { checkpoint: true } : {}) };
    statements.sources[sid] = { fetchedAt: nowIso, ...statementStats };
    S.assertAppendOnly(prev, store);
    S.assertAppendOnly(prevStatements, statements);
    const text = S.serialiseStore(store);
    const statementsText = S.serialiseStore(statements);
    K.assertNoKey(text, key, path.basename(outFile));
    K.assertNoKey(statementsText, key, path.basename(statementsFile));
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    writeFileAtomic(statementsFile, statementsText);
    writeFileAtomic(outFile, text);
  };
  const fail = (what, err) => {
    failures += 1; failStreak += 1;
    say(`[kr-dart] ${what}: ${err}`);
    if (failStreak >= 10 || (failures >= 5 && failures > calls * 0.2)) stop = stop || { reason: 'too many failed calls', exitCode: 1 };
  };
  const statusStop = (status, message, what) => {
    if (QUOTA_STATUS.has(status)) stop = { reason: `OpenDART status ${status} at ${what} (${K.redactKey(message || '', key)}): continue next run`, exitCode: 0 };
    else stop = { reason: `OpenDART status ${status} at ${what} (${K.redactKey(message || '', key)}): key or access problem`, exitCode: 1 };
  };
  const api = async (endpoint, params, what, failed = fail) => {
    calls += 1;
    const r = await safe(() => getJson(url(endpoint, params)));
    if (!r.ok) { failed(what, r.err); return null; }
    const j = r.v;
    if (!j || typeof j !== 'object') { failed(what, 'answer is not a JSON object'); return null; }
    if (K.FATAL_STATUS.has(String(j.status))) { statusStop(String(j.status), j.message, what); return null; }
    // failStreak is reset only by a caller that used the answer (Codex review P2-2)
    return j;
  };

  // 2. mapping
  const unmapped = tickers.filter((t) => !store.tickers[t]);
  const tried = new Set(fsr.unmapped || []);
  const lastCorpCode = fsr.corpCodeAt ? Date.parse(fsr.corpCodeAt) : 0;
  if (unmapped.length && (nowMs - lastCorpCode >= CORPCODE_EVERY_MS || unmapped.some((t) => !tried.has(t)))) {
    calls += 1;
    const r = await safe(() => getBuffer(url('corpCode.xml', {})));
    let codes = null;
    // OpenDART answers corpCode.xml with an XML status instead of the ZIP on a limit or key problem (round 2, P2-2)
    const head = r.ok && Buffer.isBuffer(r.v) ? r.v.subarray(0, 2).toString('latin1') : 'PK';
    if (r.ok && head !== 'PK') {
      const text = r.v.subarray(0, 2000).toString('utf8');
      const st = (/<status>\s*(\d{3})\s*<\/status>/.exec(text) || [])[1] || '';
      const msg = (/<message>([^<]{0,200})<\/message>/.exec(text) || [])[1] || '';
      if (K.FATAL_STATUS.has(st)) statusStop(st, msg, 'corpCode.xml');
      else fail('corpCode.xml', 'answer is not a ZIP' + (st ? ' (status ' + st + ')' : ''));
    } else if (r.ok) {
      const parsed = await safe(async () => {
        if (r.v.length > MAX_ZIP_BYTES) throw new Error('corpCode.xml download of ' + r.v.length + ' bytes is above ' + MAX_ZIP_BYTES);
        return K.parseCorpCodes(unzipFirstEntry(r.v).toString('utf8'));
      });
      if (parsed.ok) codes = parsed.v; else fail('corpCode.xml', parsed.err);
    } else fail('corpCode.xml', r.err);
    // 4,029 listed codes on 19.12.2026: a list far smaller is a broken download, not the market (review P2-1)
    const minCodes = opts.minListedCodes || MIN_LISTED_CODES;
    if (codes && codes.size < minCodes) { fail('corpCode.xml', 'only ' + codes.size + ' listed codes (expected at least ' + minCodes + ')'); codes = null; }
    if (!codes) corpCodeFailed = true;
    if (codes) {
      const found = unmapped.map((t) => [t, K.mapTicker(t, codes)]).filter(([, m]) => m);
      // a list that holds fewer than half of five or more unmapped board tickers is not trusted: nothing is mapped
      // from it and the download is not remembered, so the next run asks again (round 2, P2-1)
      if (unmapped.length >= 5 && found.length < unmapped.length / 2) {
        fail('corpCode.xml', `maps only ${found.length} of ${unmapped.length} unmapped board tickers: list not used`);
        codes = null; corpCodeFailed = true;
      }
    }
    if (codes) {
      for (const [t, m] of unmapped.map((t) => [t, K.mapTicker(t, codes)]).filter(([, m]) => m)) {
        store.tickers[t] = { corpCode: m.corpCode, name: m.name, mapping: m.mapping, mappedAt: nowIso };
      }
      fsr.unmapped = tickers.filter((t) => !store.tickers[t]);
      // The list may be truncated even when it has thousands of codes. Only a list that maps every board ticker
      // earns the seven-day cache; unresolved tickers make the next run recheck the source.
      if (!fsr.unmapped.length) fsr.corpCodeAt = nowIso;
      else delete fsr.corpCodeAt;
      say(`[kr-dart] corpCode.xml: ${codes.size} listed codes, ${unmapped.length - fsr.unmapped.length} tickers mapped now, unmapped: ${fsr.unmapped.join(' ') || 'none'}`);
    }
  }

  const corps = [];
  for (const t of tickers) {
    const m = store.tickers[t];
    if (m && !corps.includes(m.corpCode)) corps.push(m.corpCode);
  }

  let lastCheckpoint = 0;
  const checkpoint = () => {
    if (calls - lastCheckpoint < (opts.checkpointCalls || CHECKPOINT_CALLS)) return;
    persist(true);
    lastCheckpoint = calls;
    say(`[kr-dart] checkpoint: ${calls} calls, asked ${stats.asked}, new ${stats.new}, failures ${failures}, written`);
  };
  // 3. fiscal year end: new companies first. Failures are counted here, not in `fail` (see the header), per loop: new
  // firms that never answer must not use up the patience for the stored ones.
  fsr.yearEnd = fsr.yearEnd || {};
  let yearEndFailures = 0, yearEndDown = false, round = null;
  const newRound = () => { round = { asked: 0, failed: 0, down: false }; };
  const yearEndFailed = (what, err) => {
    yearEndFailures += 1; round.failed += 1;
    say(`[kr-dart] ${what}: ${err}`);
    if (round.failed >= 10 && round.failed > round.asked * 0.2) round.down = yearEndDown = true;
  };
  const askYearEnd = async (corp) => {
    round.asked += 1;
    const j = await api('company.json', { corp_code: corp }, 'company.json ' + corp, yearEndFailed);
    if (j && j.status === '000' && /^(0[1-9]|1[0-2])$/.test(String(j.acc_mt || ''))) {
      failStreak = 0;
      fsr.yearEnd[corp] = { at: nowIso };
      return String(j.acc_mt);
    }
    if (j) yearEndFailed('company.json ' + corp, 'status ' + j.status + ', acc_mt ' + JSON.stringify(j.acc_mt));
    // a key or quota status says nothing about this firm
    if (!stop) fsr.yearEnd[corp] = { ...fsr.yearEnd[corp], tried: nowIso };
    return null;
  };
  // a firm that failed before goes to the back
  const lastAsked = (corp) => { const s = fsr.yearEnd[corp] || {}; return Date.parse(s.tried || s.at || 0) || 0; };
  const longestUnasked = (a, b) => lastAsked(a) - lastAsked(b);
  newRound();
  for (const corp of corps.filter((c) => !(store.companies[c] && store.companies[c].accMt)).sort(longestUnasked)) {
    if (stop || round.down || calls >= cap || outOfTime()) break;
    const accMt = await askYearEnd(corp);
    if (accMt) store.companies[corp] = { accMt, reports: {} };
    checkpoint();
  }
  // then the stored ones that are due again, before any report of theirs is read
  const due = corps.filter((corp) => {
    const s = fsr.yearEnd[corp] || {};
    return store.companies[corp] && nowMs - (Date.parse(s.at || 0) || 0) >= YEAR_END_REFRESH_MS
      && (!s.tried || nowMs - Date.parse(s.tried) >= RETRY_FAIL_MS);
  }).sort(longestUnasked).slice(0, YEAR_END_PER_RUN);
  newRound();
  for (const corp of due) {
    if (stop || round.down || calls >= cap || outOfTime()) break;
    const accMt = await askYearEnd(corp);
    const c = store.companies[corp];
    if (accMt && (accMt !== c.accMt || c.yearEnd)) {
      // append-only next to accMt, which stays: the stored quarters keep their period ends
      c.yearEnd = c.yearEnd || { seen: [] };
      S.mergeObservation(c.yearEnd.seen, { accMt }, { src: 'opendart', fetchedAt: nowIso, updateDate: null });
      const other = c.yearEnd.seen.map((s) => s.accMt).filter((m) => m !== c.accMt).pop();
      say(`::warning::kr-dart company.json ${corp}: ` + (accMt === c.accMt
        ? `fiscal year end month changed to ${other} and back to the stored ${c.accMt}: firm stays marked, no reports asked, check the store`
        : `fiscal year end month is ${accMt}, stored ${c.accMt}: firm marked, no reports asked`));
    }
    checkpoint();
  }
  const unconfirmed = corps.filter((corp) => (fsr.yearEnd[corp] || {}).tried);
  if (unconfirmed.length) {
    const nameOf = (corp) => corp + ' ' + (Object.values(store.tickers).find((m) => m.corpCode === corp) || {}).name;
    say(`::warning::kr-dart company.json gives no fiscal year end for ${unconfirmed.length} firm(s), asked again next run: `
      + unconfirmed.slice(0, 30).map(nameOf).join(', ') + (unconfirmed.length > 30 ? ' and more' : ''));
  }
  if (yearEndDown) say('::warning::kr-dart company.json fails for most firms (endpoint down?): no more fiscal year ends asked this run, the run ends with exit 1');

  // 4. report queue
  const keys = K.reportWindow(today, WINDOW_QUARTERS, LEAD_DAYS);
  const queue = [], vanished = [];
  for (const corp of corps) {
    const c = store.companies[corp];
    if (!c || c.accMt !== '12' || c.yearEnd) continue;
    const st = fsr.reports[corp] || {};
    keys.forEach((k, i) => {
      const s = st[k];
      const stored = !!(c.reports[k] && c.reports[k].length);
      const age = s ? nowMs - Date.parse(s.at) : Infinity;
      let rank = null;
      if (!s && !stored) rank = 0;
      else if (s && s.status === '013' && age >= RETRY_NODATA_MS) rank = 1;
      // a report that failed before waits for all others, the longest unasked first: a few broken ones must not use up the
      // patience of `fail` before the rest was asked
      else if (s && s.status === 'fail') rank = age >= RETRY_FAIL_MS ? 3 : null;
      else if (s && s.status === 'unreadable' && s.tries <= UNREADABLE_RETRIES && age >= RETRY_FAIL_MS) rank = 1;
      else if (stored && (age >= REREAD_MS || !((statements.companies[corp] || {}).reports || {})[k])) rank = 2; // or its statements are not there
      if (rank !== null) queue.push({ corp, key: k, rank, order: rank === 3 ? -age : i });
    });
  }
  queue.sort((a, b) => a.rank - b.rank || a.order - b.order);
  // tries = unreadable reads in a row; a failed request in between neither adds one nor starts over
  const mark = (corp, k, status) => {
    const per = (fsr.reports[corp] = fsr.reports[corp] || {});
    const before = (per[k] && per[k].tries) || 0;
    const tries = status === 'unreadable' ? before + 1 : status === 'fail' ? before : 0;
    per[k] = { at: nowIso, status, ...(tries ? { tries } : {}) };
  };

  for (const item of queue) {
    if (stop || calls >= cap || outOfTime()) break;
    checkpoint();
    const [year, reprt] = item.key.split('-');
    const what = `fnlttSinglAcntAll ${item.corp} ${item.key}`;
    stats.asked += 1;
    let basis = 'CFS';
    let j = await api('fnlttSinglAcntAll.json', { corp_code: item.corp, bsns_year: year, reprt_code: reprt, fs_div: 'CFS' }, what + ' CFS');
    if (j && j.status === '013') {
      const known = (store.companies[item.corp].reports[item.key] || []).at(-1);
      if (known && known.basis === 'CFS') { // consolidated before: the separate statements are another figure, no newer one
        vanished.push(item.corp + ' ' + item.key); stats.nodata += 1; failStreak = 0; mark(item.corp, item.key, '013'); continue;
      }
      if (stop || calls >= cap) break;
      basis = 'OFS';
      j = await api('fnlttSinglAcntAll.json', { corp_code: item.corp, bsns_year: year, reprt_code: reprt, fs_div: 'OFS' }, what + ' OFS');
    }
    if (!j) { if (!stop) mark(item.corp, item.key, 'fail'); continue; }
    if (j.status === '013') { stats.nodata += 1; failStreak = 0; mark(item.corp, item.key, '013'); continue; }
    if (j.status !== '000' || !Array.isArray(j.list)) { fail(what, 'status ' + j.status + ' ' + K.redactKey(j.message || '', key)); mark(item.corp, item.key, 'fail'); continue; }
    if (!j.list.length) { fail(what, 'status 000 with an empty list'); mark(item.corp, item.key, 'fail'); continue; }
    // the answer must be the report that was asked for (review P2-3): every row names company, year and report
    const foreign = j.list.find((r) => !r || String(r.corp_code) !== item.corp || String(r.bsns_year) !== year || String(r.reprt_code) !== reprt);
    if (foreign) { fail(what, 'answer row for ' + [foreign && foreign.corp_code, foreign && foreign.bsns_year, foreign && foreign.reprt_code].join(' ') + ' is not the report asked for'); mark(item.corp, item.key, 'fail'); continue; }
    let pick;
    // an amount that cannot be read is stored as a gap and is no failed call, otherwise a few such reports would stop every
    // run and keep corrected filings from being read; the queue asks it again (UNREADABLE_RETRIES, then 30 days)
    try { pick = K.pickRevenue(j.list); } catch (e) {
      stats.unreadable = (stats.unreadable || 0) + 1;
      say(`::warning::kr-dart ${what}: ${K.redactKey(e.message, key)}`);
      pick = { gap: 'amount-unreadable' };
    }
    const rcept = [...new Set(j.list.map((r) => r && r.rcept_no).filter(Boolean))];
    const fresh = pick.gap
      ? { basis, gap: pick.gap, ...(pick.detail ? { detail: pick.detail } : {}) }
      : { basis, account: pick.account, sjDiv: pick.sjDiv, value: pick.value, ytd: pick.ytd };
    if (pick.gap) stats.gaps += 1;
    const list = (store.companies[item.corp].reports[item.key] = store.companies[item.corp].reports[item.key] || []);
    const conf = { src: 'opendart', fetchedAt: nowIso, updateDate: rcept.length === 1 ? rcept[0] : rcept.join(',') || null };
    const res = S.mergeObservation(list, fresh, conf);
    stats[res === 'new' ? 'new' : res === 'changed' ? 'changed' : 'confirmed'] += 1;
    const firm = (statements.companies[item.corp] = statements.companies[item.corp] || { reports: {} });
    firm.reports[item.key] = firm.reports[item.key] || [];
    const picked = pickStatements(j.list, basis);
    for (const { gap } of Object.values(picked.lines)) if (gap && gap !== 'missing') unusable[gap] = (unusable[gap] || 0) + 1;
    statementStats[S.mergeObservation(firm.reports[item.key], picked, conf)] += 1;
    failStreak = 0;
    mark(item.corp, item.key, pick.gap === 'amount-unreadable' ? 'unreadable' : '000');
  }

  // 5. write
  const changedSomething = calls > 0;
  if (changedSomething) persist(false);
  say(`[kr-dart] ${calls} calls (cap ${cap}), queue ${queue.length}, asked ${stats.asked}: new ${stats.new}, changed ${stats.changed}, `
    + `confirmed ${stats.confirmed}, gaps ${stats.gaps}, no data yet ${stats.nodata}, failures ${failures}`
    + (yearEndFailures ? `, company.json failures ${yearEndFailures}` : '') + (stop ? `; stopped: ${stop.reason}` : '') + (timeUp ? `; time budget of ${maxMinutes} min used up, the rest follows next run` : '') + (changedSomething ? `; written ${outFile}` : '; nothing written'));
  if (changedSomething) say(`[kr-dart] statements: new ${statementStats.new}, changed ${statementStats.changed}, confirmed ${statementStats.confirmed}; written ${statementsFile}`);
  if (Object.keys(unusable).length) say(`::warning::kr-dart statements: printed lines without a usable amount in this run: ${JSON.stringify(unusable)}`);
  if (vanished.length) say(`::warning::kr-dart: consolidated statements stored before are answered with 013 now, the stored ones stay: ${vanished.join(', ')}`);
  if (failures) say(`::warning::kr-dart: ${failures} of ${calls} calls failed, see the lines above`);
  // a failed corpCode.xml leaves board tickers unmapped: loud, even when nothing else failed
  const exitCode = yearEndDown ? 1 : stop ? stop.exitCode : corpCodeFailed ? 1 : 0;
  if (corpCodeFailed && !stop) say('[kr-dart] corpCode.xml failed: unmapped board tickers stay unmapped this run');
  // a limit or maintenance stop exits 0 (the next run continues) but must still be seen in the run (round 2, P3-1)
  if (stop && stop.exitCode === 0) say('::warning::kr-dart stopped early: ' + stop.reason);
  return { exitCode, calls, failures, yearEndFailures, stats, stop, outFile, timeUp };
}

if (require.main === module) {
  main().then((r) => { process.exitCode = r.exitCode; }).catch((e) => {
    const key = process.env.OPENDART_API_KEY || process.env.OPENDART_KEY || '';
    console.error('::error::fetch-kr-dart-quarters: ' + K.redactKey(e && e.stack ? e.stack : e, key));
    process.exitCode = 1;
  });
}

module.exports = { main, boardTickers, newestBoardDir, loadStore, statementsFileOf, LIVE_STORE };
