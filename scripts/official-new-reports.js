#!/usr/bin/env node
'use strict';
/**
 * scripts/official-new-reports.js: which firms have filed a report since the day the official store was built for (W17 switch).
 *
 * A store may be some days old. Without this list a green run would rank a firm on its last but one report. Reads the daily company
 * index of the SEC from the store day on, one file per day, and writes the newest annual or quarterly report of every firm in it.
 * scripts/official-corpus.js marks these firms, and they get no rank until the store has read the report.
 *
 * node scripts/official-new-reports.js --as-of YYYY-MM-DD --day YYYY-MM-DD --out <file>
 *
 * The as-of day of a store has to be over when the store is built, so its own reports are in it. The index of that day (or the last one before
 * it) is read all the same: it is surely there, so a refusal by the SEC (403 for a missing file and for a blocked reader alike) cannot pass as "nothing new".
 * Only the last day before the run may still be missing, because the SEC writes it at night; `through` names the last day read.
 * NOT seen: a notice that old figures can no longer be relied on (8-K item 4.02) and reports on form 6-K; the index names no items.
 * Exit 0 ok, 1 the index could not be read in full (the run then stops), 2 wrong arguments.
 */
const { companyIndexUrl, isIndexDay, isDailyIndexText, parseFormIndex } = require('../lib/sec-daily-index.js');
const { RATE_DELAY_MS, RATE_LIMIT_BACKOFF_MS } = require('../lib/sec-rate-limit.js');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

const REPORT = /^(?:10-K|10-KT|10-Q|10-QT|20-F|40-F)(?:\/A)?$/;
const MIN_ROWS = 100; // a full index of a day has thousands of rows
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const nextDay = (d) => new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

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
 * @param {{asOf: string, day: string, read?: function(string): Promise<string|null>}} opt Store day, run day and, in a test, the reader.
 * @returns {Promise<{asOf: string, day: string, through: string, reports: object}>} Per CIK the newest report { form, filed, accn }.
 */
async function newReports({ asOf, day, read = get }) {
  const reports = {}, days = [];
  let known = asOf;
  while (!isIndexDay(known)) known = new Date(Date.parse(known) - 86400000).toISOString().slice(0, 10);
  for (let d = known; d < day; d = nextDay(d)) if (isIndexDay(d)) days.push(d);
  let through = asOf;
  for (const d of days) {
    const text = await read(companyIndexUrl(d));
    if (text === null && d === days.at(-1) && d > asOf) break;
    const rows = isDailyIndexText(text) ? parseFormIndex(text) : [];
    if (rows.length < MIN_ROWS) throw new Error(`the index of ${d} was not read in full (${text === null ? 'not there' : rows.length + ' rows'})`);
    through = d;
    if (d <= asOf) continue;
    for (const r of rows) if (REPORT.test(r.form)) reports[r.cik] = { form: r.form, filed: d, accn: (/(\d{10}-\d{2}-\d{6})\.txt$/.exec(r.fileName) || [])[1] ?? null };
  }
  return { asOf, day, through, reports };
}

/** Command line. @param {string[]} argv Arguments. @returns {Promise<number>} Exit code. */
async function main(argv) {
  const names = { '--as-of': 'asOf', '--day': 'day', '--out': 'out' }, opt = {};
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || !argv[i + 1]) { console.error('usage: see the head of scripts/official-new-reports.js'); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!isDay(opt.asOf) || !isDay(opt.day) || !opt.out) { console.error('usage: see the head of scripts/official-new-reports.js'); return 2; }
  try {
    const found = await newReports(opt);
    writeFileAtomic(opt.out, JSON.stringify(found) + '\n');
    console.log(`[official-new-reports] ${Object.keys(found.reports).length} firms with a report after ${opt.asOf}, read through ${found.through}`);
    return 0;
  } catch (e) { console.error('::error::[official-new-reports] ' + e.message); return 1; }
}

module.exports = { newReports, main };
if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
