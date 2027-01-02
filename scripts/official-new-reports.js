#!/usr/bin/env node
'use strict';
/**
 * scripts/official-new-reports.js: which firms have filed a report since the day the official store was built for (W17 switch).
 *
 * A store may be some days old. Without this list a green run would rank a firm on its last but one report. Reads the daily company
 * index of the SEC from the store day on, one file per day, and writes the newest annual or quarterly report of every firm in it.
 * scripts/official-corpus.js marks these firms, and they get no rank until the store has read the report.
 *
 * node scripts/official-new-reports.js --as-of YYYY-MM-DD --day YYYY-MM-DD --store <store.json> --out <file>
 *
 * The as-of day of a store has to be over when the store is built, so its own reports are in it. The index of that day (or the last one before
 * it) is read all the same: it is surely there, so a refusal by the SEC (403 for a missing file and for a blocked reader alike) cannot pass as "nothing new".
 * Only the last day before the run may still be missing, because the SEC writes it at night; `through` names the last day read.
 * store.json names the days up to the store day whose index SEC had not published when the store was built (`daysWithoutIndex`). They are asked
 * for here again, and a firm with a report on such a day is marked like one with a later report, unless the statements of the store hold that report
 * or one filed after it. For a correction only the first counts: nobody can say whether the store has read it. A day whose index cannot be read, or
 * holds a stub, is named in the file and as a warning; a missing index of such a day does not stop the run, because SEC may never publish it.
 * NOT seen: a notice that old figures can no longer be relied on (8-K item 4.02) and reports on form 6-K; the index names no items.
 * Exit 0 ok, 1 the index could not be read in full (the run then stops), 2 wrong arguments.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { companyIndexUrl, isIndexDay, isDailyIndexText, parseFormIndex } = require('../lib/sec-daily-index.js');
const { RATE_DELAY_MS, RATE_LIMIT_BACKOFF_MS } = require('../lib/sec-rate-limit.js');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

const REPORT = /^(?:10-K|10-KT|10-Q|10-QT|20-F|40-F)(?:\/A)?$/;
const MIN_ROWS = 100; // a full index of a day has thousands of rows
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const nextDay = (d) => new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The days the store names as read without an index. @param {string} file store.json. @param {string} asOf Its day. @returns {string[]} Days up to the store day. */
function lateDays(file, asOf) {
  const store = JSON.parse(fs.readFileSync(file, 'utf8')), days = store?.daysWithoutIndex;
  if (store?.schema !== 'official-store/v1' || store.asOf !== asOf) throw new Error(`${file} is no store of ${asOf}`);
  if (!Array.isArray(days) || !days.every((d) => isDay(d) && d <= asOf)) throw new Error(`${file} does not say which days had no index`);
  return [...days].sort();
}

/** The newest report the store has read, per firm. @param {string} file store.json; the statements lie beside it. @returns {Map<string, {accn: string, filed: string}>} By CIK. */
function readReports(file) {
  const out = new Map();
  for (const line of zlib.gunzipSync(fs.readFileSync(path.join(path.dirname(file), 'statements', 'statements.ndjson.gz'))).toString('utf8').split('\n')) {
    if (!line) continue;
    const { cik, status, newest } = JSON.parse(line); // `missing`: the report is known and its figures are not
    if (status === 'ok' && newest?.accn && isDay(newest.filed) && !newest.missing) out.set(cik, newest);
  }
  return out;
}

/** Text of an address, or null when the SEC says it is not there. @param {string} url Address. @returns {Promise<string|null>} Body. */
async function get(url) {
  for (let turn = 1; ; turn++) {
    await sleep(turn === 1 ? RATE_DELAY_MS : RATE_LIMIT_BACKOFF_MS);
    let failed;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': assertSecContact() }, signal: AbortSignal.timeout(60000) });
      if (res.ok) return await res.text();
      if (res.status === 403 || res.status === 404) return null;
      failed = 'HTTP ' + res.status;
    } catch (e) { failed = e.message; }
    if (turn === 3) throw new Error(`${url}: ${failed}`);
  }
}

/**
 * Reads the days.
 * @param {{asOf: string, day: string, late: string[], known?: Map<string, object>, read?: function(string): Promise<string|null>}} opt Store day, run day, the days of lateDays(), the reports of readReports() and, in a test, the reader.
 * @returns {Promise<{asOf: string, day: string, through: string, withoutIndex: string[], reports: object}>} Per CIK the newest report { form, filed, accn }, and the days still without an index.
 */
async function newReports({ asOf, day, late, known = new Map(), read = get }) {
  const reports = {}, days = [], withoutIndex = [], rowsOf = (text) => (isDailyIndexText(text) ? parseFormIndex(text) : []);
  const isRead = (r, has) => has && (has.accn === r.accn || (has.filed > r.filed && !r.form.endsWith('/A')));
  const take = (rows, d) => {
    for (const r of rows) {
      const report = { form: r.form, filed: d, accn: (/(\d{10}-\d{2}-\d{6})\.txt$/.exec(r.fileName) || [])[1] ?? null };
      if (REPORT.test(r.form) && !isRead(report, known.get(r.cik))) reports[r.cik] = report; // a read one never takes the place of an unread one
    }
  };
  // First, so that a report of a later day stands in the list.
  for (const d of late) { const text = await read(companyIndexUrl(d)), rows = text === null ? [] : rowsOf(text); if (rows.length < MIN_ROWS) withoutIndex.push(d); else take(rows, d); }
  let first = asOf;
  while (!isIndexDay(first) || late.includes(first)) first = new Date(Date.parse(first) - 86400000).toISOString().slice(0, 10);
  for (let d = first; d < day; d = nextDay(d)) if (isIndexDay(d) && !late.includes(d)) days.push(d);
  let through = asOf;
  for (const d of days) {
    const text = await read(companyIndexUrl(d));
    if (text === null && d === days.at(-1) && d > asOf) break;
    const rows = rowsOf(text);
    if (rows.length < MIN_ROWS) throw new Error(`the index of ${d} was not read in full (${text === null ? 'not there' : rows.length + ' rows'})`);
    through = d;
    if (d > asOf) take(rows, d);
  }
  return { asOf, day, through, withoutIndex, reports };
}

/** Command line. @param {string[]} argv Arguments. @returns {Promise<number>} Exit code. */
async function main(argv) {
  const names = { '--as-of': 'asOf', '--day': 'day', '--store': 'store', '--out': 'out' }, opt = {};
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || !argv[i + 1]) { console.error('usage: see the head of scripts/official-new-reports.js'); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!isDay(opt.asOf) || !isDay(opt.day) || !opt.store || !opt.out) { console.error('usage: see the head of scripts/official-new-reports.js'); return 2; }
  try {
    const late = lateDays(opt.store, opt.asOf), found = await newReports({ ...opt, late, known: late.length ? readReports(opt.store) : new Map() });
    writeFileAtomic(opt.out, JSON.stringify(found) + '\n');
    console.log(`[official-new-reports] ${Object.keys(found.reports).length} firms with a report the store has not read, read through ${found.through}`);
    if (found.withoutIndex.length) console.log(`::warning::[official-new-reports] no index could be read for ${found.withoutIndex.join(', ')}; a report filed there is not seen`);
    return 0;
  } catch (e) { console.error('::error::[official-new-reports] ' + e.message); return 1; }
}

module.exports = { newReports, lateDays, readReports, main };
if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
