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
const { SOME_HOLDERS } = require('./sec-printed-lines.js');
const { namesOf } = require('./sec-profit-rows.js');
const { withdrawnStatements } = require('./sec-withdrawn-statements.js');
const { withInstances } = require('./sec-xbrl-instance.js');
const { isIndexDay } = require('./sec-daily-index.js');
const { effectiveDay } = require('./sec-single-quarters.js');
const { exitTable, businessExit } = require('./sec-business-exits.js');
const CLEARED = require('../configs/sec-registrant-cleared.json').entries, WITHDRAWN = require('../configs/sec-withdrawn-periods.json').entries, READINGS = require('../configs/sec-line-readings.json').entries;
/** What left which firm, by CIK (configs/sec-business-exits.json); a wrong row throws here, so no file is built or passes its check. */
const EXITS = exitTable(require('../configs/sec-business-exits.json').entries);

const SCHEMA = 'sec-latest-report/v1', NOT_READ = 'newest-report-not-read-yet';
const DAY = 86400000, NEAR = 20, SIGNED_DAYS = 400, OLD_DAYS = 270, MAX_LABEL = 200, MIN_SHARE = 0.5, MAX_INDEX_DAYS_BEHIND = 4;
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const dist = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
const has = (c) => !!c && Number.isFinite(c.value);
const cikOf = (subs) => String(subs?.cik || '').padStart(10, '0');

/** The 10-Q and 10-K filings SEC lists for a firm, known on the data day. */
function periodicFilings(subs, asOf) {
  const r = subs?.filings?.recent, out = [];
  if (Array.isArray(r?.form)) for (let i = 0; i < r.form.length; i++) if (/^10-[QK]/.test(r.form[i]) && r.filingDate[i] <= asOf && r.reportDate[i])
    out.push({ form: r.form[i], filed: r.filingDate[i], reportDate: r.reportDate[i], accn: r.accessionNumber[i], document: r.primaryDocument?.[i] || '', inline: !!r.isInlineXBRL?.[i], xbrl: !!(r.isXBRL?.[i] || r.isInlineXBRL?.[i]) });
  return out;
}

/**
 * Holds and rules that decide whether a firm's figures may be used.
 * @param {object} subs SEC submissions. @param {string} asOf Data day. @returns {{registrant: object, withdrawn: object}} As officialStatements takes them.
 */
function standing(subs, asOf) {
  return { registrant: registrantHistory(subs, { asOf, cleared: CLEARED }), withdrawn: withdrawnStatements(subs, { asOf, entries: WITHDRAWN }) };
}

/**
 * The filings that report the newest period: the report and its corrections. The report sets the period; a correction SEC lists under a later
 * date than the report (a wrong entry on its cover) counts as one of it.
 * @param {object} subs SEC submissions file of the CIK. @param {string} asOf Data day.
 * @returns {Array<{form: string, filed: string, reportDate: string, accn: string, document: string, inline: boolean, xbrl: boolean}>} As SEC lists them.
 */
function newestFilings(subs, asOf) {
  const list = periodicFilings(subs, asOf), own = list.filter((f) => !f.form.endsWith('/A')), end = (own.length ? own : list).map((f) => f.reportDate).sort().pop();
  return list.filter((f) => f.reportDate > end || dist(f.reportDate, end) <= NEAR);
}

/**
 * What a firm's row depends on. As long as it stays the same, the stored row stands and nothing else is fetched.
 * @param {object} subs SEC submissions file of the CIK. @param {string} asOf Data day. @param {Map<string, object[]>} [exits] What left which firm.
 * @returns {string} The reports and corrections of the last 400 days before the newest, any hold or withdrawal, and a business that left or a deal nobody has read.
 */
function signature(subs, asOf, exits = EXITS) {
  const { registrant, withdrawn } = standing(subs, asOf), list = periodicFilings(subs, asOf), last = list.map((f) => f.filed).sort().pop(), left = businessExit(subs, asOf, exits);
  return JSON.stringify([list.filter((f) => dist(f.filed, last) <= SIGNED_DAYS).map((f) => f.accn).sort(), registrant.unclear, withdrawn.hold, withdrawn.rules, ...(left.reason ? [left.reason, left.unread] : [])]);
}

/**
 * The statement reader counts a filing from the next trading day on, as a backtest must. A display shows it at once, so the reader is asked for that day.
 * @param {string} asOf Data day. @returns {string} Day to ask the reader for.
 */
const readerDay = (asOf) => effectiveDay(asOf);
/**
 * A name that belongs to another line than net income: SEC's page gives a few rows such a name (Denali "Total other income", DMC the minority share, IES
 * comprehensive income), and AdaptHealth's whole loss stood under "from continuing operations".
 * @param {string} label Printed row name. @returns {boolean} Whether it names another line than net income.
 */
const otherLine = (label) => /^less\b|\bother income\b|\bbefore\b|\bcontinuing operations\b/i.test(label) || (/comprehensive/i.test(label) && !/\bnet\b/i.test(label));
/**
 * Whether a net income is named after some of the holders although the reader did not prove that it stands before the claims of the preferred ones (Sunoco, SmartStop).
 * @param {{label: string, proof?: string}} cell Net income of the reader. @returns {boolean} Whether that proof is missing.
 */
const unprovenHolders = (cell) => SOME_HOLDERS.test(cell.label) && !cell.proof;
/**
 * Address of a filing's cover page at SEC.
 * @param {string} cik CIK. @param {string} accn Accession number with dashes. @returns {string} Address on sec.gov.
 */
const filingUrl = (cik, accn) => 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/' + accn + '-index.htm';

/**
 * The newest report of one firm.
 * @param {{subs: object, facts: (object|null), instances?: object[], prints: Object<string, object[]>, asOf: string, exits?: Map<string, object[]>}} input submissions, companyfacts, the
 *   read XBRL instances of filings companyfacts lacks, the printed statements of the newest filings by accn (fromPage), the data day and what left which firm.
 * @returns {{row: (object|null), reason: (string|null), unread?: string[]}} row in the published format, or the reason why there is none; unread: 8-Ks about a deal that somebody has to read.
 */
function latestReport({ subs, facts, instances = [], prints, asOf, exits = EXITS }) {
  const none = (reason) => ({ row: null, reason }), cik = cikOf(subs), { registrant, withdrawn } = standing(subs, asOf), newest = newestFilings(subs, asOf);
  const report = newest.filter((f) => !f.form.endsWith('/A')).map((f) => f.reportDate).sort().pop(), filings = periodicFilings(subs, asOf).filter((f) => !report || f.reportDate <= report || !f.form.endsWith('/A'));
  const official = officialStatements(instances.length ? withInstances(facts, instances) : facts, { asOf: readerDay(asOf), sic: subs.sic, filings, registrant, withdrawn, prints, readings: READINGS.filter((x) => x.cik === cik), names: namesOf(subs) });
  if (official.status === 'no-companyfacts' && newest.length) return none(NOT_READ);
  if (official.status !== 'ok') return none(official.status);
  // Right as filed, but not the firm of today: a business it still covers has left, or an 8-K about a deal that nobody has read says that one may have.
  const left = businessExit(subs, asOf, exits);
  if (left.reason) return { ...none(left.reason), ...(left.unread.length && { unread: left.unread }) };
  // A changed fiscal year (10-QT, 10-KT) gives a period of odd length; the box waits for the next regular report.
  if (newest.some((f) => /^10-[QK]T/.test(f.form))) return none('transition-report');
  if (official.newest.missing) return none(official.newest.missing === 'withdrawn-by-issuer' ? 'withdrawn-by-issuer' : NOT_READ);
  const kind = /^10-K/.test(official.newest.form) ? 'year' : 'quarter', from = kind === 'year' ? official.years[0] : official.quarters[0], how = kind === 'year' ? 'reported-year' : 'reported-3M';
  const cells = [from?.revenue, from?.netIncome];
  if (cells.some((c) => c?.reason === 'withdrawn-by-issuer')) return none('withdrawn-by-issuer');
  // Second locks: with the pages of the newest period alone the reader gives no calculated, older or mixed figures. These lines keep it so if that ever changes.
  const clean = cells.map((c, i) => has(c) && c.derivation === how && dist(c.end, official.newest.end) <= NEAR && !(i === 1 && (otherLine(c.label) || unprovenHolders(c))));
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
 * @param {{asOf: string, indexedThrough: string, tickers: Object<string, (string|null)>, firms: Object<string, {row: (object|null), reason: (string|null)}>}} input
 *   Ticker -> CIK of the US listings (null: SEC's ticker list lacks it), and the state of each firm by CIK; a firm without a state counts as not read yet.
 * @returns {object} The file in the published format.
 */
function buildFile({ asOf, indexedThrough, tickers, firms }) {
  const rows = [], without = [], count = {};
  for (const ticker of Object.keys(tickers).sort()) {
    const f = firms[tickers[ticker]], row = f?.row && { ticker, ...f.row }, bad = row && rowError(row, { asOf });
    if (row && !bad && dist(row.end, asOf) <= OLD_DAYS) { rows.push(row); continue; }
    const reason = tickers[ticker] === null ? 'not-in-sec-ticker-list' : bad ? 'row-check-failed' : row ? 'report-too-old' : f?.reason || NOT_READ;
    without.push({ ticker, reason }); count[reason] = (count[reason] || 0) + 1;
  }
  return { schema: SCHEMA, asOf, indexedThrough, counts: { listings: rows.length + without.length, rows: rows.length, without: count }, rows, without };
}

const ROW_KEYS = 'cik,currency,end,filed,form,kind,netIncome,revenue,start,ticker,url', FILE_KEYS = 'asOf,counts,indexedThrough,rows,schema,without';
const TICKER = /^[A-Z][A-Z0-9]*(-[A-Z0-9]+)?$/, REASON = /^[a-z0-9]+([-:][a-zA-Z0-9]+)*$/;
const keys = (o) => Object.keys(o || {}).sort().join(',');

/** What is wrong with one row, or null. */
function rowError(r, file) {
  if (keys(r) !== ROW_KEYS) return 'fields';
  if (!TICKER.test(r.ticker)) return 'ticker';
  if (!/^\d{10}$/.test(r.cik) || !/^[A-Z]{3}$/.test(r.currency)) return 'cik or currency';
  if (![r.start, r.end, r.filed].every(isDay) || !(r.start < r.end && r.end < r.filed && r.filed <= file.asOf)) return 'days';
  const days = dist(r.start, r.end) + 1;
  if (r.kind === 'quarter' ? !(/^10-Q(\/A)?$/.test(r.form) && days >= 75 && days <= 125) : !(r.kind === 'year' && /^10-K(\/A)?$/.test(r.form) && days >= 340 && days <= 380)) return 'kind against form and length';
  if (r.url !== filingUrl(r.cik, (/(\d{10}-\d{2}-\d{6})-index\.htm$/.exec(r.url) || [])[1] || '')) return 'url';
  for (const c of [r.revenue, r.netIncome]) if (keys(c) !== 'label,value' || !Number.isFinite(c.value) || typeof c.label !== 'string' || !c.label || c.label.length > MAX_LABEL || /[<>\u0000-\u001f]/.test(c.label)) return 'amount or label';
  if (otherLine(r.netIncome.label)) return 'net income under the name of another line';
  return r.revenue.value > 0 ? null : 'revenue not above zero';
}

/**
 * Filing days of SEC between the last day known and today.
 * @param {string} indexedThrough Last filing day known. @param {string} today Day of the run. @returns {number} Days on which SEC publishes an index.
 */
function daysBehind(indexedThrough, today) {
  let behind = 0;
  for (let t = Date.parse(indexedThrough) + DAY; t < Date.parse(today); t += DAY) if (isIndexDay(new Date(t).toISOString().slice(0, 10))) behind++;
  return behind;
}

/**
 * Checks a finished file; nothing is published with an error.
 * @param {object} file The parsed file. @param {string} today The run's day; the file must be built on it.
 * @returns {string[]} Errors, empty when the file is good.
 */
function fileErrors(file, today) {
  const out = [], rows = file?.rows, without = file?.without;
  if (file?.schema !== SCHEMA || keys(file) !== FILE_KEYS || !Array.isArray(rows) || !Array.isArray(without)) return ['schema or fields'];
  if (file.asOf !== today) out.push('built for ' + file.asOf + ', not for ' + today);
  if (!isDay(file.indexedThrough) || file.indexedThrough > file.asOf) out.push('indexedThrough');
  else if (daysBehind(file.indexedThrough, today) > MAX_INDEX_DAYS_BEHIND) out.push(daysBehind(file.indexedThrough, today) + ' filing days behind SEC');
  for (const r of rows) { const e = rowError(r, file) || (dist(r.end, file.asOf) > OLD_DAYS && 'too old'); if (e) out.push(r?.ticker + ': ' + e); }
  for (const w of without) if (keys(w) !== 'reason,ticker' || !TICKER.test(w.ticker) || !REASON.test(w.reason)) out.push(w?.ticker + ': reason');
  const all = [...rows, ...without].map((x) => x?.ticker), sorted = (l) => l.every((x, i) => !i || l[i - 1]?.ticker < x?.ticker);
  if (new Set(all).size !== all.length || !sorted(rows) || !sorted(without)) out.push('a ticker twice or out of order');
  const count = {};
  for (const { reason } of without) count[reason] = (count[reason] || 0) + 1;
  const c = file.counts || {}, flat = (o) => JSON.stringify(Object.entries(o || {}).sort());
  if (c.rows !== rows.length || c.listings !== rows.length + without.length || flat(c.without) !== flat(count)) out.push('counts do not match the rows');
  if (rows.length < MIN_SHARE * (rows.length + without.length) || !rows.length) out.push('only ' + rows.length + ' of ' + (rows.length + without.length) + ' listings have a row');
  return out;
}

module.exports = { latestReport, filingsToRead, newestFilings, signature, buildFile, fileErrors, standing, readerDay, filingUrl, otherLine, unprovenHolders, daysBehind, READINGS, EXITS, NOT_READ };
