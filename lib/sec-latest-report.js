'use strict';
/**
 * lib/sec-latest-report.js: revenue and net income of the newest 10-Q or 10-K of a US firm, exactly as the filing prints them (W17).
 *
 * Feeds one box on findash's company page; no board, score or rank reads it. Nothing is calculated here: after an annual report the row
 * is the whole year, because no fourth quarter is printed. The statement reader takes revenue and net income only from one printed row
 * whose amount equals the filed one. Both figures come from the same filing and the same period, or the firm has no row and a reason. Format: docs/w17/letzte-meldung.md.
 */
const { officialStatements, newestReports } = require('./sec-official-statements.js');
const { registrantHistory } = require('./sec-registrant-history.js');
const { withdrawnStatements } = require('./sec-withdrawn-statements.js');
const { withInstances } = require('./sec-xbrl-instance.js');
const { isIndexDay } = require('./sec-daily-index.js');
const { effectiveDay } = require('./sec-single-quarters.js');
const CLEARED = require('../configs/sec-registrant-cleared.json').entries, WITHDRAWN = require('../configs/sec-withdrawn-periods.json').entries, READINGS = require('../configs/sec-line-readings.json').entries;

const SCHEMA = 'sec-latest-report/v1', NOT_READ = 'newest-report-not-read-yet';
const DAY = 86400000, NEAR = 20, MAX_LABEL = 200, MIN_SHARE = 0.5, MAX_INDEX_DAYS_BEHIND = 4;
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const dist = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
const has = (c) => !!c && Number.isFinite(c.value);
const cikOf = (subs) => String(subs?.cik || '').padStart(10, '0');

/** The 10-Q and 10-K filings SEC lists for a firm, known on the data day. */
function periodicFilings(subs, asOf) {
  const r = subs?.filings?.recent, out = [];
  if (Array.isArray(r?.form)) for (let i = 0; i < r.form.length; i++) if (/^10-[QK]/.test(r.form[i]) && r.filingDate[i] <= asOf && r.reportDate[i])
    out.push({ form: r.form[i], filed: r.filingDate[i], reportDate: r.reportDate[i], accn: r.accessionNumber[i], document: r.primaryDocument?.[i] || '', inline: !!r.isInlineXBRL?.[i] });
  return out;
}

/** Holds and rules that decide whether a firm's figures may be used. */
function standing(subs, asOf) {
  return { registrant: registrantHistory(subs, { asOf, cleared: CLEARED }), withdrawn: withdrawnStatements(subs, { asOf, entries: WITHDRAWN }) };
}

/**
 * The filings that report the newest period: the report and its corrections.
 * @param {object} subs SEC submissions file of the CIK. @param {string} asOf Data day.
 * @returns {Array<{form: string, filed: string, reportDate: string, accn: string, document: string, inline: boolean}>} As SEC lists them.
 */
function newestFilings(subs, asOf) {
  const list = periodicFilings(subs, asOf), end = list.map((f) => f.reportDate).sort().pop();
  return list.filter((f) => dist(f.reportDate, end) <= NEAR);
}

/**
 * What a firm's row depends on. As long as it stays the same, the stored row stands and nothing else is fetched.
 * @param {object} subs SEC submissions file of the CIK. @param {string} asOf Data day.
 * @returns {string} The filings of the newest period, and any hold or withdrawal.
 */
function signature(subs, asOf) {
  const { registrant, withdrawn } = standing(subs, asOf);
  return JSON.stringify([newestFilings(subs, asOf).map((f) => f.accn).sort(), registrant.unclear, withdrawn.hold, withdrawn.rules]);
}

/** The statement reader counts a filing from the next trading day on, as a backtest must. A display shows it at once, so the reader is asked for that day. */
const readerDay = (asOf) => effectiveDay(asOf);
/** Address of a filing's cover page at SEC. */
const filingUrl = (cik, accn) => 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/' + accn + '-index.htm';

/**
 * The newest report of one firm.
 * @param {{subs: object, facts: (object|null), instances?: object[], prints: Object<string, object[]>, asOf: string}} input submissions, companyfacts, the
 *   read XBRL instances of filings companyfacts lacks, the printed statements of the newest filings by accn (fromPage) and the data day.
 * @returns {{row: (object|null), reason: (string|null)}} row in the published format, or the reason why there is none.
 */
function latestReport({ subs, facts, instances = [], prints, asOf }) {
  const none = (reason) => ({ row: null, reason }), cik = cikOf(subs), { registrant, withdrawn } = standing(subs, asOf);
  const official = officialStatements(instances.length ? withInstances(facts, instances) : facts, { asOf: readerDay(asOf), sic: subs.sic, filings: periodicFilings(subs, asOf), registrant, withdrawn, prints, readings: READINGS.filter((x) => x.cik === cik) });
  if (official.status === 'no-companyfacts' && newestFilings(subs, asOf).length) return none(NOT_READ);
  if (official.status !== 'ok') return none(official.status);
  if (official.newest.missing) return none(official.newest.missing === 'withdrawn-by-issuer' ? 'withdrawn-by-issuer' : NOT_READ);
  const kind = /^10-K/.test(official.newest.form) ? 'year' : 'quarter', from = kind === 'year' ? official.years[0] : official.quarters[0], how = kind === 'year' ? 'reported-year' : 'reported-3M';
  const cells = [from?.revenue, from?.netIncome];
  if (cells.some((c) => c?.reason === 'withdrawn-by-issuer')) return none('withdrawn-by-issuer');
  // With the pages of the newest period alone the reader cannot calculate a quarter; `how` keeps it so if that ever changes.
  const clean = cells.map((c) => has(c) && c.derivation === how && dist(c.end, official.newest.end) <= NEAR);
  if (!clean[0] || !clean[1]) return none(!clean[0] && !clean[1] ? 'both-not-clean' : clean[0] ? 'net-income-not-clean' : 'revenue-not-clean');
  const [a, b] = cells;
  if (a.accn !== b.accn || a.start !== b.start || a.end !== b.end || a.unit !== b.unit) return none('both-not-clean');
  // Some firms print a whole sentence in brackets behind the name (Lucid, Medpace); an overlong name stands without it.
  const named = (label) => { const s = label.replace(/\s+/g, ' ').trim(); return s.length > MAX_LABEL ? s.split(' (')[0] : s; }, amount = (c) => ({ value: c.value, label: named(c.label) });
  return { row: { cik, kind, start: a.start, end: a.end, form: a.form, filed: a.filed, url: filingUrl(cik, a.accn), currency: a.unit, revenue: amount(a), netIncome: amount(b) }, reason: null };
}

/**
 * The filings whose pages must be read for the newest period.
 * @param {{subs: object, facts: (object|null), instances?: object[], asOf: string}} input As latestReport.
 * @returns {string[]} Accession numbers.
 */
function filingsToRead({ subs, facts, instances = [], asOf }) {
  const all = newestReports(instances.length ? withInstances(facts, instances) : facts, { asOf: readerDay(asOf), withdrawn: standing(subs, asOf).withdrawn }).all;
  return all.filter((d) => dist(d.end, all[0].end) <= NEAR).map((d) => d.accn);
}

/**
 * The published file.
 * @param {{asOf: string, indexedThrough: string, tickers: Object<string, string>, firms: Object<string, {row: (object|null), reason: (string|null)}>}} input
 *   Ticker -> CIK of the US listings, and the state of each firm by CIK; a firm without a state counts as not read yet.
 * @returns {object} The file in the published format.
 */
function buildFile({ asOf, indexedThrough, tickers, firms }) {
  const rows = {}, without = {}, count = {};
  for (const t of Object.keys(tickers).sort()) {
    const f = firms[tickers[t]], bad = f?.row && rowError(f.row, { asOf });
    if (f?.row && !bad) { rows[t] = f.row; continue; }
    without[t] = bad ? 'row-check-failed' : f?.reason || NOT_READ; count[without[t]] = (count[without[t]] || 0) + 1;
  }
  return { schema: SCHEMA, asOf, indexedThrough, counts: { listings: Object.keys(tickers).length, rows: Object.keys(rows).length, without: count }, rows, without };
}

const ROW_KEYS = 'cik,currency,end,filed,form,kind,netIncome,revenue,start,url', FILE_KEYS = 'asOf,counts,indexedThrough,rows,schema,without';
const keys = (o) => Object.keys(o || {}).sort().join(',');

/** What is wrong with one row, or null. */
function rowError(r, file) {
  if (keys(r) !== ROW_KEYS) return 'fields';
  if (!/^\d{10}$/.test(r.cik) || !/^[A-Z]{3}$/.test(r.currency)) return 'cik or currency';
  if (![r.start, r.end, r.filed].every(isDay) || !(r.start < r.end && r.end < r.filed && r.filed <= file.asOf)) return 'days';
  const days = dist(r.start, r.end) + 1;
  if (r.kind === 'quarter' ? !(/^10-Q/.test(r.form) && days >= 75 && days <= 125) : !(r.kind === 'year' && /^10-K/.test(r.form) && days >= 340 && days <= 380)) return 'kind against form and length';
  if (!r.url.startsWith('https://www.sec.gov/Archives/edgar/data/' + Number(r.cik) + '/') || !/\/\d{10}-\d{2}-\d{6}-index\.htm$/.test(r.url)) return 'url';
  for (const c of [r.revenue, r.netIncome]) if (keys(c) !== 'label,value' || !Number.isFinite(c.value) || typeof c.label !== 'string' || !c.label || c.label.length > MAX_LABEL || /[<>\u0000-\u001f]/.test(c.label)) return 'amount or label';
  return r.revenue.value > 0 ? null : 'revenue not above zero';
}

/**
 * Checks a finished file; nothing is published with an error.
 * @param {object} file The parsed file. @param {string} today The run's day; the file must be built on it.
 * @returns {string[]} Errors, empty when the file is good.
 */
function fileErrors(file, today) {
  const out = [], rows = Object.entries(file?.rows || {}), without = Object.entries(file?.without || {});
  if (file?.schema !== SCHEMA || keys(file) !== FILE_KEYS) return ['schema or fields'];
  if (file.asOf !== today) out.push('built for ' + file.asOf + ', not for ' + today);
  if (!isDay(file.indexedThrough) || file.indexedThrough > file.asOf) out.push('indexedThrough');
  else {
    let behind = 0;
    for (let t = Date.parse(file.indexedThrough) + DAY; t < Date.parse(today); t += DAY) if (isIndexDay(new Date(t).toISOString().slice(0, 10))) behind++;
    if (behind > MAX_INDEX_DAYS_BEHIND) out.push(behind + ' filing days behind SEC');
  }
  for (const [t, r] of rows) { const e = rowError(r, file); if (e) out.push(t + ': ' + e); if (t in file.without) out.push(t + ': row and reason'); }
  const count = {};
  for (const [, reason] of without) count[reason] = (count[reason] || 0) + 1;
  const c = file.counts || {}, flat = (o) => JSON.stringify(Object.entries(o || {}).sort());
  if (c.rows !== rows.length || c.listings !== rows.length + without.length || flat(c.without) !== flat(count)) out.push('counts do not match the rows');
  if (rows.length < MIN_SHARE * (rows.length + without.length) || !rows.length) out.push('only ' + rows.length + ' of ' + (rows.length + without.length) + ' listings have a row');
  return out;
}

module.exports = { latestReport, filingsToRead, newestFilings, signature, buildFile, fileErrors, NOT_READ };
