#!/usr/bin/env node
'use strict';
/**
 * scripts/official-corpus.js: the snapshot folder of a run that shows official company figures only (W17 switch, lib/official-only.js).
 *
 * Takes the records of scripts/official-snapshot-shadow.js and writes one file per ADMITTED listing. Nothing else gets into the folder,
 * so scoring and every export writer behind it cannot meet a vendor figure at all. Name, country and exchange have no official store yet;
 * they come from the stored snapshot, because they say who a firm is and nothing about its figures. So does the 52-week high, a price.
 *
 * node scripts/official-corpus.js --records <records.ndjson.gz> --raw <stored snapshots> --out <new folder> --day YYYY-MM-DD
 *   --as-of YYYY-MM-DD --store <store.json> --eps <eps.json of scripts/official-eps-report.js> --cash <official-cash-balance.json> [--max-age 5] [--min 1000] [--quarters 5]
 *   [--prices <price store of today> --new-reports <file of scripts/official-new-reports.js>], both needed when --day is not --as-of
 *
 * --quarters: how many quarters a record keeps. Acceleration and margin trajectory reach back as far as the series do, so 13 quarters are
 * another measure than the 5 the vendor delivers (measured on 2026-12-19: these two axes alone move the score). With 5 the switch
 * changes the source and not the method; more quarters are a change of the formula and need a decision of their own.
 *
 * A store of an earlier day: market values move to the price of the run day (toPriceOfDay), and a firm that has filed a report since then
 * carries `meta.reportNotRead`; it keeps its figures with their period and gets no rank (routeEntry of src/scoring/score.js).
 *
 * A report the store itself names as not read: store.json lists reports SEC has and the figures lack (`notInFacts`) and filings missing in the
 * list of the firm (`notListed`). A correction may replace figures of any earlier report, and nobody knows which. So a firm with a correction in
 * either list, or with a periodic report in the second, gets no record: it stays in the filter by name and price, with the sentence for firms without
 * official figures, as long as the store names the report (at most 400 days, then it is dropped unread). Original reports in `notInFacts` are only
 * counted: the store reads the newest one from the filing itself, older ones are mostly filed jointly with another registrant. Nobody has looked at
 * these firms one by one; an older quarter may be missing, or an older figure whose restatement stood only in that report.
 *
 * Fails (exit 1, no usable folder) when store.json is missing, of another kind or day or without its two lists, when the official figures
 * are older than --max-age days on the run day, when a record does not carry the stamp of the loader, or when fewer than --min firms are
 * left: the run then stops and yesterday's boards stay.
 */
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const zlib = require('node:zlib');
const { isOfficialRecord } = require('../lib/official-record.js');
const { setRatios, toPriceOfDay } = require('../lib/official-ratios.js');
const { storedHigh } = require('../lib/official-only.js');
const { safeSnapshotFilename, isMetadataSnapshot } = require('../lib/snapshot-fs.js');

const IDENTITY = ['name', 'country', 'exchange', 'exchangeName', 'fullExchangeName', 'quoteType'];
/** Cuts the quarterly series, newest first, to the same length. @param {object} snapshot Record, changed in place. @param {number} quarters Length. */
function keepQuarters(snapshot, quarters) {
  for (const box of [snapshot.timeseries, snapshot.growthRevenue]) for (const key of Object.keys(box || {})) if (/Q(?:Ends)?$/.test(key) && Array.isArray(box[key])) box[key] = box[key].slice(0, quarters);
}
const isCik = (s) => typeof s === 'string' && /^\d{10}$/.test(s), REPORT = /^(?:10-KT?|10-QT?|20-F|40-F)(?:\/A)?$/;

/**
 * Sorts the firms with a report nobody has read. scripts/official-store-build.js counts by the same rule each day.
 * @param {{notInFacts: object, notListed: object}} store Filings by CIK. @param {string} file Name for the messages.
 * @returns {{unread: Map<string, {form: string, accn: (string|null)}>, older: Set<string>}} unread: a correction, or a report the filing list never showed: the firm gets no
 *   figures. older: only a plain older report is missing: the firm keeps its figures (known limit).
 */
function sortUnread(store, file) {
  const unread = new Map(), older = new Set();
  for (const key of ['notInFacts', 'notListed']) {
    if (!store[key] || typeof store[key] !== 'object' || Array.isArray(store[key])) throw new Error(`${file} has no ${key}; nobody can say which reports are not read`);
    for (const [cik, filings] of Object.entries(store[key])) {
      if (!isCik(cik) || !Array.isArray(filings) || !filings.length || filings.some((f) => typeof f?.form !== 'string')) throw new Error(`${file}: ${key} of ${cik} cannot be read`);
      const hit = filings.find((f) => REPORT.test(f.form) && (key === 'notListed' || f.form.endsWith('/A')));
      if (hit) unread.set(cik, { form: hit.form, accn: hit.accn ?? null }); else if (key === 'notInFacts') older.add(cik);
    }
  }
  for (const cik of unread.keys()) older.delete(cik);
  return { unread, older };
}

/**
 * The firms the store names a report for that it has not read (see the header).
 * @param {string} file store.json of scripts/official-store-pack.js. @param {string} asOf Day of the figures.
 * @returns {{unread: Map<string, object>, older: Set<string>}} CIK to its first such filing { form, accn }, and the firms that only lack original reports.
 */
function unreadReports(file, asOf) {
  const store = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (store?.schema !== 'official-store/v1') throw new Error(`${file} is no store this program knows: ${store?.schema}`);
  if (store.asOf !== asOf) throw new Error(`the store is of ${store.asOf}, not of ${asOf}`);
  return sortUnread(store, file);
}
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/** Closes of the last weeks per ticker, shard by shard. @param {string} dir Price store. @returns {Map<string, object[]>} Ticker to its newest rows { date, close }. */
function lastCloses(dir) {
  const out = new Map(), box = path.join(dir, 'history');
  for (const f of fs.readdirSync(box)) if (/^history-\d+\.json$/.test(f)) for (const [t, rows] of Object.entries(JSON.parse(fs.readFileSync(path.join(box, f), 'utf8')))) if (Array.isArray(rows)) out.set(t, rows.slice(-30).map((r) => ({ ...r })));
  if (!out.size) throw new Error(`${dir} holds no price`);
  return out;
}

/** The stored snapshot of a listing, or null. Windows cannot hold CON.json; a copy unpacked there has a line in front of the name. */
function storedSnapshot(dir, ticker) {
  const name = safeSnapshotFilename(ticker);
  const file = [name, '_' + name].map((n) => path.join(dir, n)).find((f) => fs.existsSync(f));
  return file ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

/**
 * Writes the folder.
 * @param {{records: string, raw: string, out: string, store: string, eps: string, cash: string, day: string, asOf: string, prices: string, newReports: string, maxAge: number, min: number, quarters: number}} opt See the header.
 * @returns {Promise<object>} The manifest that was written.
 */
async function writeCorpus({ records, raw, out, store, eps, cash, day, asOf, prices, newReports, maxAge = 5, min = 1000, quarters = 5 }) {
  const age = daysBetween(asOf, day);
  if (age < 0) throw new Error(`the official figures are of ${asOf}, after the run day ${day}`);
  if (age > maxAge) throw new Error(`the official figures are of ${asOf}, ${age} days before the run day ${day} (at most ${maxAge})`);
  const { unread, older } = unreadReports(store, asOf);
  if (fs.existsSync(out) && fs.readdirSync(out).length) throw new Error(`${out} is not empty; a file left there would be scored`);
  if (fs.readdirSync(raw).filter((f) => f.endsWith('.json') && !isMetadataSnapshot(f)).length === 0) throw new Error(`${raw} holds no snapshot`);
  fs.mkdirSync(out, { recursive: true });
  const earnings = JSON.parse(fs.readFileSync(eps, 'utf8'));
  if (earnings.asOf !== asOf) throw new Error(`the earnings per share are of ${earnings.asOf}, the other figures of ${asOf}`);
  const balance = JSON.parse(fs.readFileSync(cash, 'utf8'));
  if (balance.asOf !== asOf) throw new Error(`cash and balance sheets are of ${balance.asOf}, the other figures of ${asOf}`);
  const later = day !== asOf;
  if (later && (!prices || !newReports)) throw new Error('a store of an earlier day needs the price store of today and the list of new reports');
  const filed = later ? JSON.parse(fs.readFileSync(newReports, 'utf8')) : null, closes = later ? lastCloses(prices) : null;
  if (later && (filed.asOf !== asOf || filed.day !== day)) throw new Error(`the list of new reports is of ${filed.asOf} to ${filed.day}, not of ${asOf} to ${day}`);
  const cashOf = new Map(balance.rows.map((r) => [r.ticker, r]));
  const seen = new Set(), withoutIdentity = [], notRead = [], reportMissing = [], splitOrNoClose = [], ratios = { ps: 0, pe: 0, evs: 0, dy: 0 };
  let read = 0;
  for await (const line of readline.createInterface({ input: fs.createReadStream(records).pipe(zlib.createGunzip()), crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    read++;
    if (r.admitted !== true) continue;
    if (!isOfficialRecord(r.snapshot)) throw new Error(`${r.ticker}: admitted without the stamp of the official loader`);
    if (r.snapshot.meta?.ticker !== r.ticker) throw new Error(`${r.ticker}: the record holds ${r.snapshot.meta?.ticker}`);
    if (seen.has(r.ticker)) throw new Error(`${r.ticker}: twice in the records`);
    if (!isCik(r.cik)) throw new Error(`${r.ticker}: the record names no CIK of ten digits: ${r.cik}`);
    if (unread.has(r.cik)) { reportMissing.push({ ticker: r.ticker, ...unread.get(r.cik) }); continue; }
    const stored = storedSnapshot(raw, r.ticker);
    for (const key of IDENTITY) r.snapshot.meta[key] ??= stored?.meta?.[key] ?? null;
    if (stored?.metrics?.fiftyTwoWeekHigh) r.snapshot.metrics.fiftyTwoWeekHigh = storedHigh(stored.metrics.fiftyTwoWeekHigh); // a price
    if (!r.snapshot.meta.name) withoutIdentity.push(r.ticker);
    // The export knows two names for the source of this margin; the loader's names are the forms it took it from.
    const margin = r.snapshot.metrics?.fcfMarginTTM;
    if (margin && Number.isFinite(margin.value)) {
      if (!/^SEC 10-[KQ]/.test(margin.source || '')) throw new Error(`${r.ticker}: free cash flow margin from "${margin.source}"`);
      margin.source = 'sec-ttm';
    }
    keepQuarters(r.snapshot, quarters);
    if (later) {
      const had = r.snapshot.marketCap?.value > 0, then = String((!had && r.snapshot.listedSharesValue?.priceDay) || r.snapshot.marketCap?.asOf).slice(0, 10);
      toPriceOfDay(r.snapshot, earnings.firms[r.ticker]?.price ?? null, (r.snapshot.marketCap?.regularMarketTime || day).slice(0, 10), closes.get(r.ticker)?.find((c) => c.date === then)?.close ?? null);
      if (had && r.snapshot.marketCap.value === null) splitOrNoClose.push(r.ticker);
      const report = filed.reports[r.cik];
      if (report) { r.snapshot.meta.reportNotRead = { form: report.form, filed: report.filed }; notRead.push(r.ticker); }
    }
    const row = cashOf.get(r.ticker) ?? null;
    if (row && row.cik !== r.cik) throw new Error(`${r.ticker}: cash and balance sheet of CIK ${row.cik}, the record of ${r.cik}`);
    for (const [key, cell] of Object.entries(setRatios(r.snapshot, earnings.firms[r.ticker], row))) ratios[key] += cell.value !== null;
    fs.writeFileSync(path.join(out, safeSnapshotFilename(r.ticker)), JSON.stringify(r.snapshot));
    seen.add(r.ticker);
  }
  if (seen.size < min) throw new Error(`only ${seen.size} admitted firms of ${read} records (at least ${min})`);
  const manifest = { basis: 'official-statements', asOf, day, quarters, n_eingang_snapshots: seen.size, records: read, ratios, withoutIdentity, reportMissing, olderReportsNotInFacts: older.size, ...(later && { reportsReadThrough: filed.through, daysWithoutIndex: filed.withoutIndex, notRead, marketValueWithheld: splitOrNoClose }) };
  // Last, so that a folder without it is an unfinished one.
  fs.writeFileSync(path.join(out, '_manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
  return manifest;
}

/** Command line. @param {string[]} argv Arguments. @returns {Promise<number>} Exit code. */
async function main(argv) {
  const names = { '--records': 'records', '--raw': 'raw', '--out': 'out', '--store': 'store', '--eps': 'eps', '--cash': 'cash', '--day': 'day', '--as-of': 'asOf', '--max-age': 'maxAge', '--min': 'min', '--quarters': 'quarters', '--prices': 'prices', '--new-reports': 'newReports' }, opt = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = names[argv[i]], value = argv[i + 1];
    if (!key || !value || value.startsWith('--')) { console.error('usage: see the head of scripts/official-corpus.js'); return 2; }
    opt[key] = ['maxAge', 'min', 'quarters'].includes(key) ? Number(value) : value;
  }
  if (!opt.records || !opt.raw || !opt.out || !opt.store || !opt.eps || !opt.cash || !isDay(opt.day) || !isDay(opt.asOf) || [opt.maxAge, opt.min, opt.quarters].some((n) => n !== undefined && !(Number.isInteger(n) && n >= 0))) {
    console.error('usage: see the head of scripts/official-corpus.js'); return 2;
  }
  try {
    const m = await writeCorpus(opt);
    console.log(`[official-corpus] ${m.n_eingang_snapshots} admitted firms of ${m.records} records, official figures of ${m.asOf}; P/S ${m.ratios.ps}, P/E ${m.ratios.pe}, EV/sales ${m.ratios.evs}, dividend yield ${m.ratios.dy}; ${m.withoutIdentity.length} without a name; ${m.reportMissing.length} left out for a report the store has not read, ${m.olderReportsNotInFacts} firms with an unread original report kept${m.notRead ? `; ${m.notRead.length} with a report we have not read, ${m.marketValueWithheld.length} market values withheld` : ''}`);
    if (m.reportMissing.length) console.log('::warning::[official-corpus] no official figures because of a report the store has not read: ' + m.reportMissing.map((x) => `${x.ticker} ${x.form}`).join(', '));
    return 0;
  } catch (e) { console.error('::error::[official-corpus] ' + e.message); return 1; }
}

module.exports = { writeCorpus, sortUnread, unreadReports, main };
if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
