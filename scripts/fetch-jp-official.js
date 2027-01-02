#!/usr/bin/env node
'use strict';
/**
 * scripts/fetch-jp-official.js: official figures of the Japanese board firms from EDINET (W17 Japan).
 *
 * SHADOW: writes only into --out and --state, never into the repository; nothing on a board reads it. Workflow: .github/workflows/jp-edinet-shadow.yml (started by hand).
 * Rules, open points and the check that must come before any use: docs/w17/japan-edinet.md.
 *
 * One run: 1. board tickers ending in .T of the newest board-history day; 2. official code list (no key) -> EDINET code by securities code; 3. the daily filing lists of the last 400 days,
 * today's first, because its presence says that the agency's nightly update of all older days is done (specification 3-1-3-3); 4. newest annual and half-year report per firm, corrections and
 * withdrawals applied; 5. their CSV form, read by lib/jp-official-reader.js; 6. index.json, readings.json, summary.md and, only when nothing is missing, official-view-draft.json.
 *
 * A weekday whose list is empty is named, and the list then carries the name official-view-to-be-checked.json. A day that fails is named, the run ends red and no list is written: a missing day may hold a newer report, a correction or a withdrawal. The state file continues a stopped run on the same
 * Japanese day (today's list and empty weekdays are always asked for again); on the next day every list is asked for again, because past lists change overnight. A state written by other code is not used either.
 *
 * Usage: node scripts/fetch-jp-official.js --out=<dir> [--state=<file>] [--sample=20 | --full] [--days=400] [--max-minutes=200] [--board-dir=<dir>]
 * Env: EDINET_KEY, the only place the key is read from. Exit 0 complete, 1 anything missing or refused.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const { fetchBuffer } = require(path.join(ROOT, 'lib/fetch-retry.js'));
const { writeFileAtomic } = require(path.join(ROOT, 'lib/atomic-write.js'));
const { isMetadataSnapshot } = require(path.join(ROOT, 'lib/snapshot-fs.js'));
const zip = require(path.join(ROOT, 'lib/zip-stream.js'));
const { createClient, redact, assertNoKey, keyFrom, KeyError, QuotaError, RequestError } = require(path.join(ROOT, 'lib/jp-edinet-client.js'));
const { parseCodeList, joinFirms, shorten, stateOf, chooseFilings, unassignedCorrections } = require(path.join(ROOT, 'lib/jp-edinet-index.js'));
const { readFiling, buildJapanView } = require(path.join(ROOT, 'lib/jp-official-reader.js'));

const CODE_LIST = 'https://disclosure2dl.edinet-fsa.go.jp/searchdocument/codelist/Edinetcode.zip';
const KNOWN = path.join(ROOT, 'external-data', 'jp-secannual.json');
const STATE_CODE = ['lib/jp-edinet-client.js', 'lib/jp-edinet-index.js', 'lib/jp-official-reader.js', 'scripts/build-jpannual.js', 'scripts/fetch-jp-official.js'];
const DAY = 86400000, SAVE_EVERY = 25, MOST_FAILURES_IN_A_ROW = 10, KNOWN_IN_SAMPLE = 5;
const MAX_CSV_BYTES = 200 * 1024 * 1024;

/** @param {string[]} argv Arguments. @returns {object} Options. @throws {Error} On an unknown or senseless one. */
function optionsOf(argv) {
  const o = { sample: 20, days: 400, maxMinutes: 200, out: null, state: null, boardDir: null };
  for (const a of argv) {
    const m = /^--(out|state|board-dir|sample|days|max-minutes)=(.+)$/.exec(a);
    if (a === '--full') { o.sample = null; continue; }
    if (!m) throw new Error('unknown argument: ' + a);
    const name = { 'board-dir': 'boardDir', 'max-minutes': 'maxMinutes' }[m[1]] || m[1];
    if (['sample', 'days', 'maxMinutes'].includes(name)) { if (!/^[1-9]\d{0,3}$/.test(m[2])) throw new Error('--' + m[1] + ' must be a whole number from 1 to 9999'); o[name] = Number(m[2]); } else o[name] = m[2];
  }
  if (!o.out) throw new Error('--out=<dir> is missing');
  return o;
}

/** Tokyo tickers of the newest board day. @param {string|null} dir One day's folder; null for the newest under board-history. @returns {{day: string, tickers: string[]}} */
function boardTickers(dir) {
  const root = path.join(ROOT, 'board-history'), folder = dir || path.join(root, fs.readdirSync(root).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop());
  const out = new Set();
  for (const f of fs.readdirSync(folder).filter((n) => n.endsWith('.json') && !isMetadataSnapshot(n))) {
    for (const rows of Object.values(JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')).cohort || {})) for (const r of Array.isArray(rows) ? rows : []) if (/\.T$/.test(r?.ticker || '')) out.add(r.ticker);
  }
  if (!out.size) throw new Error('no Tokyo ticker in ' + folder);
  return { day: path.basename(folder), tickers: [...out].sort() };
}

/** The single entry of a ZIP whose name passes. @param {Buffer} buf ZIP. @param {RegExp} name Pattern. @returns {Buffer|null} Null when there is none or more than one. */
function entryOf(buf, name) {
  const p = zip.leseVerzeichnisZeiger(buf.subarray(Math.max(0, buf.length - zip.EOCD_MAX_SUCHE)), buf.length);
  const hits = zip.leseVerzeichnis(buf.subarray(p.cdOffset, p.cdOffset + p.cdGroesse), p.anzahl).filter((e) => name.test(e.name));
  if (hits.length !== 1) return null;
  if (hits[0].uncompressedSize > MAX_CSV_BYTES) throw new Error('entry too large: ' + hits[0].uncompressedSize);
  // The packed bytes first, then unpacked here with a limit: the size a ZIP announces is only a claim.
  const packed = zip.entpackeEintrag(buf.subarray(hits[0].lfhOffset, hits[0].lfhOffset + zip.bytesFuer(hits[0])), { ...hits[0], methode: 0 });
  if (![0, 8].includes(hits[0].methode)) throw new Error('unknown packing method ' + hits[0].methode);
  const data = hits[0].methode ? zlib.inflateRawSync(packed, { maxOutputLength: Math.max(1, hits[0].uncompressedSize) }) : packed;
  if (data.length !== hits[0].uncompressedSize) throw new Error('entry has ' + data.length + ' bytes, announced ' + hits[0].uncompressedSize);
  return data;
}

/** Every k-th firm, and up to five whose yearly figures are already stored from the same source, as a known answer. @param {object[]} firms All. @param {number} n Size. @param {string[]} known Tickers. @returns {object[]} */
function sampleOf(firms, n, known) {
  if (n >= firms.length) return firms;
  const picked = new Set(firms.filter((f) => known.includes(f.ticker)).slice(0, Math.min(KNOWN_IN_SAMPLE, n)).map((f) => f.ticker));
  const rest = firms.filter((f) => !picked.has(f.ticker)), missing = n - picked.size;
  for (let i = 0; i < missing; i++) picked.add(rest[Math.floor((i * rest.length) / missing)].ticker);
  return firms.filter((f) => picked.has(f.ticker));
}

/** Compares yearly readings with the stored yearly series of the same document. @param {object[]} readings Readings. @param {object} known jp-secannual.json. @returns {{compared: number, differ: string[]}} */
function againstKnown(readings, known) {
  const fields = { revenue: 'annualRev', operatingIncome: 'annualOpInc', netIncome: 'annualNetIncome', grossProfit: 'annualGrossProfit' }, differ = [];
  let compared = 0;
  for (const r of readings) {
    const k = known[r.ticker];
    if (!r.ok || !k || k.docID !== r.docID) continue;
    for (const [f, old] of Object.entries(fields)) for (const [i, cell] of [r.now[f], r.yearBefore[f]].entries()) {
      const said = k[old]?.[i]?.value ?? null;
      compared += 1;
      if (cell.value !== said) differ.push(r.ticker + ' ' + f + (i ? ' year before' : '') + ': ' + cell.value + ' against ' + said);
    }
  }
  return { compared, differ };
}

/**
 * The run. @param {{argv?: string[], env?: object, log?: Function, now?: Function, fetch?: Function, sleep?: Function, pauseMs?: number, known?: object}} [opts] Seams for the tests.
 * @returns {Promise<{exitCode: number, complete?: boolean}>}
 */
async function main(opts = {}) {
  const env = opts.env || process.env, print = opts.log || console.log;
  let key = '';
  const say = (m) => print(redact(m, key).replace(/[\r\n]+/g, ' ')); // one line per message: a text from outside must not start a workflow command
  try {
    const o = optionsOf(opts.argv || process.argv.slice(2));
    key = keyFrom(env);
    const clock = opts.now || Date.now, started = clock(), fetch = opts.fetch || fetchBuffer, client = createClient({ key, fetch, log: say, ...(opts.sleep ? { sleep: opts.sleep } : {}), ...(opts.pauseMs === undefined ? {} : { pauseMs: opts.pauseMs }) });
    const inTime = () => clock() - started < o.maxMinutes * 60000;
    const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); writeFileAtomic(file, assertNoKey(typeof value === 'string' ? value : JSON.stringify(value, null, 1) + '\n', key)); };
    const today = new Date(started + 9 * 3600000).toISOString().slice(0, 10), generatedAt = new Date(started).toISOString(); // Japan has no summer time
    const code = crypto.createHash('sha256').update(STATE_CODE.map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n')).join('\0')).digest('hex');

    // An older list must not stay beside the outcome of this run, however it ends.
    const viewFile = path.join(o.out, 'official-view-draft.json'), checkFile = path.join(o.out, 'official-view-to-be-checked.json');
    for (const f of [viewFile, checkFile]) if (fs.existsSync(f)) fs.rmSync(f);

    const board = boardTickers(o.boardDir);
    const list = await fetch(CODE_LIST, { headers: { 'User-Agent': 'screener-data edinet-official (github.com/Karlryl/screener-data)', Referer: 'https://disclosure2.edinet-fsa.go.jp/' } });
    const csv = entryOf(list.body, /\.csv$/i);
    if (!csv) throw new Error('code list: no single CSV in the ZIP');
    const { firms: joined, without: unjoined } = joinFirms(board.tickers, parseCodeList(new TextDecoder('shift_jis').decode(csv)));
    const known = opts.known || JSON.parse(fs.readFileSync(KNOWN, 'utf8'));
    const firms = o.sample ? sampleOf(joined, o.sample, Object.keys(known)) : joined;
    say(`board day ${board.day}: ${board.tickers.length} Tokyo tickers, ${joined.length} with an EDINET code, ${unjoined.length} without; reading ${firms.length}${o.sample ? ' (sample)' : ''}`);

    // No calendar of Japanese holidays here: a weekday without any record is a holiday or a fault, and nobody knows which. It is asked for again on every start, like today, which still grows.
    const emptyWeekday = (day, l) => l.count === 0 && ![0, 6].includes(new Date(day).getUTCDay());
    let state = { day: today, code, lists: {}, readings: {} };
    if (o.state && fs.existsSync(o.state)) {
      const old = JSON.parse(fs.readFileSync(o.state, 'utf8'));
      if (old.day === today && old.code === code) { state = { ...state, lists: Object.fromEntries(Object.entries(old.lists).filter(([d, l]) => d !== today && !emptyWeekday(d, l))), readings: old.readings }; say(`continuing: ${Object.keys(state.lists).length} days and ${Object.keys(state.readings).length} filings of today are there`); }
    }
    const save = () => { if (o.state) write(o.state, JSON.stringify(state)); };

    // Lists, today first. A second pass over the failed days, then they are named.
    const window = Array.from({ length: o.days }, (_, i) => new Date(Date.parse(today) - i * DAY).toISOString().slice(0, 10));
    let failed = [], stopped = null, fresh = 0;
    const readDays = async (days) => {
      const bad = [];
      for (const day of days) {
        if (state.lists[day]) continue;
        if (stopped || !inTime()) { stopped = stopped || 'time is up'; bad.push({ day, why: stopped }); continue; }
        try {
          const l = await client.list(day);
          state.lists[day] = { updated: l.processDateTime, count: l.results.length, records: shorten(day, l.results) };
          if (++fresh % SAVE_EVERY === 0) save();
        } catch (e) {
          if (e instanceof KeyError) throw e;
          if (e instanceof QuotaError) stopped = redact(e.message, key); else if (!(e instanceof RequestError)) throw e;
          bad.push({ day, why: redact(e.message, key) });
          if (day === today) stopped = "today's list is not there, so the nightly update of the older days may not be finished: " + redact(e.message, key);
        }
      }
      return bad;
    };
    failed = await readDays(window);
    if (failed.length && !stopped) failed = await readDays(failed.map((f) => f.day));
    save();
    const index = { shadow: true, generatedAt, boardDay: board.day, japaneseDay: today, window: { from: window[window.length - 1], to: today, days: window.length, read: window.length - failed.length }, failedDays: failed, unjoined, firms: {} };
    const summary = [`### EDINET shadow run, ${today} (Japanese day)`, '', `- Tokyo tickers on the board of ${board.day}: ${board.tickers.length}; with an EDINET code: ${joined.length}; without: ${unjoined.length}`, `- Firms in this run: ${firms.length}${o.sample ? ' (sample)' : ''}`, `- Daily lists read: ${index.window.read} of ${window.length}`];
    const finish = (complete, more = [], check = false) => {
      write(path.join(o.out, 'index.json'), index);
      write(path.join(o.out, 'summary.md'), [...summary, ...more, '', check ? '**To be checked: the empty weekdays above must be Japanese holidays. Until somebody has looked, the list is official-view-to-be-checked.json. Shadow only: no board reads this.**' : complete ? 'Complete. Shadow only: no board reads this.' : '**Incomplete: no list was written. A new start on the same Japanese day goes on where this one stopped.**', ''].join('\n'));
      return { exitCode: complete ? 0 : 1, complete };
    };
    if (failed.length) {
      for (const f of failed.slice(0, 20)) say(`[failed day] ${f.day}: ${f.why}`);
      return finish(false, [`- Days not read (${failed.length}): ${failed.slice(0, 40).map((f) => f.day).join(', ')}${failed.length > 40 ? ' and more, all in index.json' : ''}`, `- Reason of the first: ${failed[0].why}`, ...(stopped ? [`- Why it stopped: ${stopped}`] : [])]);
    }

    const emptyWeekdays = window.filter((d) => emptyWeekday(d, state.lists[d]));
    index.emptyWeekdays = emptyWeekdays;
    if (emptyWeekdays.length) summary.push(`- Weekdays without any record (${emptyWeekdays.length}), holiday or fault: ${emptyWeekdays.join(', ')}`);
    if (window.every((d) => state.lists[d].count === 0)) return finish(false, ['- every daily list is empty']);

    const filings = stateOf(Object.values(state.lists).flatMap((l) => l.records)), choices = {}, queue = [], unassigned = unassignedCorrections(filings);
    index.withdrawals = { letters: filings.letters, withoutParent: filings.lettersWithoutParent };
    index.unassignedCorrections = unassigned;
    if (filings.lettersWithoutParent.length) summary.push(`- Letters of withdrawal that name no document: ${filings.lettersWithoutParent.join(', ')}`);
    if (unassigned.length) summary.push(`- Corrections that name neither a filer nor a known report: ${unassigned.join(', ')}`);
    for (const f of firms) {
      const c = chooseFilings(f, filings);
      choices[f.ticker] = c;
      index.firms[f.ticker] = { edinetCode: f.edinetCode, registerSaysConsolidated: f.consolidated, ...c };
      for (const x of [c.annual, c.halfYear]) if (x?.docID) queue.push({ firm: f, filing: x, newest: x === c.newest });
    }
    const passed = firms.flatMap((f) => choices[f.ticker].passedCorrections.map((d) => f.ticker + ' ' + d));
    if (passed.length) summary.push(`- Corrections of these firms that belong to an older report or a fund (${passed.length}): ${passed.join(', ')}`);
    if (!queue.length) return finish(false, ['- no report of any firm can be read']);
    queue.sort((a, b) => b.newest - a.newest); // the newest report of every firm before the second one of any
    const readings = [], notRead = [];
    let inARow = 0;
    for (const { firm, filing } of queue) {
      const as = JSON.stringify([firm.edinetCode, firm.secCode, filing]), stored = state.readings[filing.docID]; // read again when the list now says something else about it
      let r = stored?.as === as ? stored.reading : null;
      if (!r) {
        if (stopped || !inTime()) { stopped = stopped || 'time is up'; notRead.push(firm.ticker + ' ' + filing.docID); continue; }
        try {
          const report = entryOf(await client.document(filing.docID), filing.kind === 'annual' ? /(^|\/)jpcrp\d+-asr-[^/]*\.csv$/i : /(^|\/)jpcrp\d+-ssr-[^/]*\.csv$/i);
          r = report ? readFiling(report.toString('utf16le').replace(/^\uFEFF/, ''), firm, filing) : { ok: false, ticker: firm.ticker, kind: filing.kind, docID: filing.docID, submitted: filing.submitted, reason: 'no-single-report-in-the-zip' };
          state.readings[filing.docID] = { as, reading: r };
          inARow = 0;
          if (++fresh % SAVE_EVERY === 0) save();
        } catch (e) {
          if (e instanceof KeyError) { save(); throw e; }
          say(`${firm.ticker} ${filing.docID}: ${e.message}`);
          notRead.push(firm.ticker + ' ' + filing.docID);
          if (e instanceof QuotaError) stopped = redact(e.message, key); else if (++inARow >= MOST_FAILURES_IN_A_ROW) stopped = inARow + ' documents in a row failed';
          continue;
        }
      }
      readings.push(r);
    }
    save();
    const check = againstKnown(readings, known), refused = readings.length > 0 && readings.every((r) => !r.ok), complete = !notRead.length && !check.differ.length && !refused;
    write(path.join(o.out, 'readings.json'), { shadow: true, generatedAt, complete, notRead, knownAnswers: check, readings });
    const reasons = {};
    for (const r of readings) { const k = r.kind + ': ' + (r.ok ? 'read' : r.reason); reasons[k] = (reasons[k] || 0) + 1; }
    const more = [`- Filings read: ${readings.length} of ${queue.length}`, ...Object.entries(reasons).sort().map(([k, n]) => `  - ${k}: ${n}`), `- Compared with stored yearly figures of the same document: ${check.compared}, different: ${check.differ.length}`, ...check.differ.map((d) => '  - ' + d), ...(notRead.length ? [`- Not read (${notRead.length}): ${notRead.slice(0, 30).join(', ')}`, `- Why it stopped: ${stopped || 'single failures'}`] : [])];
    if (complete) {
      const readingOf = Object.fromEntries(readings.filter((r) => choices[r.ticker].newest?.docID === r.docID).map((r) => [r.ticker, r]));
      const view = buildJapanView({ firms, unjoined: o.sample ? [] : unjoined, choices, readings: readingOf, asOf: today, generatedAt });
      const open = emptyWeekdays.length > 0;
      write(open ? checkFile : viewFile, { ...view, sample: !!o.sample, ...(open ? { toBeChecked: { emptyWeekdays } } : {}) });
      more.push(`- Draft list: ${view.counts.rows} rows of ${view.counts.listings}`, ...Object.entries(view.counts.without).sort((a, b) => b[1] - a[1]).map(([k, n]) => `  - without, ${k}: ${n}`));
    }
    if (refused) more.push('- every filing was refused');
    return finish(complete, more, complete && emptyWeekdays.length > 0);
  } catch (e) {
    say('[jp-edinet] stopped: ' + (e && e.message ? e.message : e));
    return { exitCode: 1 };
  }
}

if (require.main === module) main().then((r) => { process.exitCode = r.exitCode; });

module.exports = { main, optionsOf, boardTickers, sampleOf, againstKnown, entryOf };
