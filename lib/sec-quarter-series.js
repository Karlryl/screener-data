'use strict';
/**
 * lib/sec-quarter-series.js: the newest eight quarters of a US firm for findash's company page, one small file per firm (W17 step 2c).
 *
 * Takes the record of the statement reader (lib/sec-official-statements.js) and only passes it on: no figure is read, calculated or repaired
 * here. A cell is a figure with its source or an empty one with a reason. The day of the run stands in the index alone, so a firm's file
 * stays byte for byte the same until the firm files again. Format and rules: docs/w17/firmenreihen.md.
 */
const { officialStatements, newestReports } = require('./sec-official-statements.js');
const { withInstances } = require('./sec-xbrl-instance.js');
const { businessExit } = require('./sec-business-exits.js');
const { withoutContradicted } = require('./sec-later-filings.js');
const { twelveMonthsError } = require('./sec-twelve-months.js');
const { newestFilings, standing, readerDay, filingUrl, otherLine, daysBehind, READINGS, EXITS, NOT_READ } = require('./sec-latest-report.js');

const SCHEMA = 'sec-quarter-series/v1', INDEX_SCHEMA = 'sec-quarter-series-index/v1';
const LINES = Object.freeze(['revenue', 'grossProfit', 'operatingIncome', 'netIncome']);
const PRINTED = 'reported-3M', CALCULATED = Object.freeze(['YTD-minus-YTD', 'year-minus-9M', 'year-minus-three-quarters']);
/**
 * Gross profit no filing prints: the reader's revenue less the whole cost of revenue. The published format knows no such figure, so the series says what is
 * true of the filing: the statement prints none. The figure stays in the statement store. A mark this file does not know still refuses the firm.
 */
const LESS_COST = 'revenue-less-cost-of-revenue';
const MAX_QUARTERS = 8, MAX_LABEL = 200, DAY = 86400000, MIN_SHARE = 0.5, MAX_INDEX_DAYS_BEHIND = 4;
/** Filings whose period ended up to this many days before the newest one stand behind the eight quarters: two years, the fiscal year the oldest quarter
 * belongs to, and the comparison period of that year. */
const WINDOW_DAYS = 1520;
/** Days between the ends of a quarter and the same one a year before: 52 or 53 weeks, or the same calendar day. */
const YEAR = Object.freeze([357, 378]);
/** Days by which a quarter may reach into the next one and still be the one before it: a fiscal week named a day apart, not another calendar. */
const TOUCH = 3;
/** Whether a quarter ends on the calendar of the newest one: whole quarters before it, give or take the drift of fiscal weeks. */
const sameCalendar = (end, newest) => { const quarter = 365.25 / 4, back = days(end, newest); return Math.abs(back - Math.round(back / quarter) * quarter) <= 15; };
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const nextDay = (d) => new Date(Date.parse(d) + DAY).toISOString().slice(0, 10);
const has = (c) => !!c && Number.isFinite(c.value);
const none = (reason) => ({ value: null, reason });

/**
 * Form and filing day of each filing by accession number: from the filed facts, and where those lack it from the printed cells of the record.
 * The day on a calculated cell of the reader is no filing day: it is the day the last of its parts was filed or confirmed, months after the report it names.
 */
function filingsKnown(record, facts) {
  const known = new Map(), add = (c) => { if (c && c.accn && c.form && c.filed && !known.has(c.accn)) known.set(c.accn, { form: c.form, filed: c.filed }); };
  for (const node of Object.values(facts?.facts?.['us-gaap'] || {})) for (const rows of Object.values(node.units || {})) rows.forEach(add);
  for (const table of [record.quarters, record.years, record.balance]) for (const row of table || []) for (const c of Object.values(row)) if (!CALCULATED.includes(c?.derivation)) add(c);
  return known;
}

/** The second filing behind a calculated quarter: only where there is exactly one and the record knows its form and day. */
function basisOf(cell, cik, known) {
  const others = [...new Set((cell.parts || []).map((p) => p.accn))].filter((a) => a !== cell.accn), f = others.length === 1 && known.get(others[0]);
  return f ? { form: f.form, filed: f.filed, accn: others[0], url: filingUrl(cik, others[0]) } : null;
}

/** The printed row name on one line; some firms print a whole sentence in brackets behind it. */
function nameOf(label) {
  const s = String(label).replace(/\s+/g, ' ').trim();
  return s.length > MAX_LABEL ? s.split(' (')[0].slice(0, MAX_LABEL) : s;
}

/** A row name that is not the parent's net income: the rule of the box (DMC, Denali, Pentair), and a sum with or share of the minority holders (CCC). */
const notTheParents = (label) => otherLine(label) || /\b(including|attributable to)\b.*\b(non-?controlling|minority)\b/i.test(label);

/** One cell of the reader in the published shape. */
function publishedCell(name, cell, period, { cik, currency, known }) {
  if (!has(cell)) return none(cell?.reason || 'line-not-built');
  if (cell.start !== period.start || cell.end !== period.end) return none('period-differs-from-the-quarter');
  if (cell.unit !== currency) return none('currency-differs-from-the-newest-report');
  const source = known.get(cell.accn);
  if (!cell.label || !source) return none('source-incomplete');
  if (name === 'netIncome' && notTheParents(cell.label)) return none('label-names-another-line');
  const calculated = cell.derivation !== PRINTED, basis = calculated && basisOf(cell, cik, known);
  return { value: cell.value, unit: cell.unit, label: nameOf(cell.label), derivation: cell.derivation, form: source.form, filed: source.filed, accn: cell.accn, url: filingUrl(cik, cell.accn),
    ...(calculated && { uncertainty: cell.uncertainty ?? 0 }), ...(basis && { basis }) };
}

/** A quarter without the gross profit the reader calculated; emptied first, so that it decides neither the period of the row nor the known filings. */
const asPrinted = (row) => (has(row.grossProfit) && row.grossProfit.derivation === LESS_COST ? { ...row, grossProfit: none('not-on-statement') } : row);

/** The period most cells of a row carry; at a tie the first in the order of the lines (revenue). */
function periodOf(row) {
  const count = new Map();
  for (const n of LINES) if (has(row[n])) { const k = row[n].start + '|' + row[n].end; count.set(k, (count.get(k) || 0) + 1); }
  const top = [...count].sort((a, b) => b[1] - a[1])[0];
  return top ? { start: top[0].slice(0, 10), end: top[0].slice(11) } : null;
}

/**
 * First day of a quarter without any figure: from another line of the row, else the day after the quarter before it where exactly one
 * quarter (13 weeks, or a fiscal quarter of 16 or 17 weeks) lies between the two ends. null: not known.
 */
function startOfEmpty(row, before) {
  const other = Object.values(row).find((c) => has(c) && c.start && c.end === row.end);
  if (other) return other.start;
  const gap = before ? days(before.end, row.end) : 0;
  return (gap >= 78 && gap <= 100) || gap === 112 || gap === 119 ? nextDay(before.end) : null;
}

/**
 * The published object of one firm.
 * @param {object} record Result of officialStatements with the cik beside it (one line of statements.ndjson.gz).
 * @param {object|null} [facts] The companyfacts it was read from: they know the filing day of every report behind a calculated quarter.
 * @returns {{firm: (object|null), reason: (string|null)}} firm without schema and ticker, or the reason why the whole firm stays empty.
 */
function firmSeries(record, facts = null) {
  const no = (reason) => ({ firm: null, reason });
  if (record.status !== 'ok') return no(record.status);
  if (!record.newest) return no('no-periodic-report');
  // The newest report exists but gave no figures: older quarters must not stand as the newest ones.
  if (record.newest.missing) return no(record.newest.missing === 'withdrawn-by-issuer' ? 'withdrawn-by-issuer' : NOT_READ);
  const rows = (record.quarters || []).map(asPrinted), quarters = [], cik = record.cik, context = { cik, currency: record.currency, known: filingsKnown({ ...record, quarters: rows }, facts) };
  for (let i = 0; i < rows.length && quarters.length < MAX_QUARTERS; i++) {
    const row = rows[i], own = periodOf(row), period = own || { start: startOfEmpty(row, rows[i + 1]), end: row.end };
    // A day that is no quarter of the firm, only named by an older column or a balance sheet: it is missing, and the distance of the ends shows it.
    if (!period.start && i) continue;
    // A firm that moved its fiscal calendar gives the old quarters beside the new ones (Greif, Ferguson): months must not count twice. Of two that overlap, the one on the calendar of the newest quarter stays, for it is the quarter a year before (Ferguson: July to September), else the newer one.
    // Two days that touch are the same calendar named a day apart (YETI: one quarter to 3 January, the next from 3 January).
    const last = quarters[quarters.length - 1];
    if (last && days(last.start, period.end) > TOUCH) { if (sameCalendar(last.end, quarters[0].end) || !sameCalendar(period.end, quarters[0].end)) continue; quarters.pop(); }
    quarters.push({ start: period.start, end: period.end, ...Object.fromEntries(LINES.map((n) => [n, publishedCell(n, row[n], period, context)])) });
  }
  if (!quarters.some((q) => LINES.some((n) => has(q[n])))) return no('no-figure-in-any-quarter');
  return { firm: { cik, currency: record.currency, newestFiled: record.newest.filed, newestUrl: filingUrl(cik, record.newest.accn), quarters }, reason: null };
}

/** Reasons that say: two filings give this quarter differently. */
const TWO_WAYS = /^(restatement-conflict:|later-filing-|own-filing-gives-another-quarter$|parts-on-two-bases$)/;

/** The quarter a year before the newest one. @param {object[]} quarters Quarters, newest first. @returns {object|undefined} */
const yearBefore = (quarters) => quarters.find((q) => days(q.end, quarters[0].end) >= YEAR[0] && days(q.end, quarters[0].end) <= YEAR[1]);

/**
 * Revenue a year before as the newest report prints it beside its own quarter. Needed only where the series leaves that quarter empty because two filings
 * give it differently: one filing alone never mixes two versions, and its two columns are what the firm itself compares. The same reader runs over that filing alone.
 * A quarterly or annual report or a correction received since then may have changed that quarter again: then there is no comparison.
 * @param {object} firm Published firm. @param {function(string): {firm: (object|null)}} readAlone The series of one filing by its accession number.
 * @param {Array<{accn: string, filed: string}>} [reports] All quarterly and annual reports of the firm with their corrections.
 * @returns {object|null} The cell with its first and last day, or null.
 */
function comparisonOf(firm, readAlone, reports = []) {
  const now = firm.quarters[0], before = yearBefore(firm.quarters);
  if (now.revenue.derivation !== PRINTED || !before || !TWO_WAYS.test(before.revenue.reason || '')) return null;
  if (reports.some((r) => r.accn !== now.revenue.accn && r.filed >= now.revenue.filed)) return null;
  const alone = readAlone(now.revenue.accn).firm, own = alone?.quarters[0], ago = own && yearBefore(alone.quarters);
  const same = own && own.start === now.start && own.end === now.end && own.revenue.value === now.revenue.value && own.revenue.label === now.revenue.label;
  return same && ago && ago.end === before.end && ago.revenue.derivation === PRINTED && ago.revenue.accn === now.revenue.accn && ago.revenue.label === now.revenue.label ? { start: ago.start, end: ago.end, revenue: ago.revenue } : null;
}

/** What the reader needs of one filing alone: its facts, its own XBRL, its page and its line in the filing list. @param {string} accn Accession number. @param {object} input Input of readSeries. @returns {object} The same for this filing only. */
function onlyFiling(accn, { subs, facts, instances = [], prints, ...rest }) {
  const gaap = {}, r = subs.filings.recent, at = r.accessionNumber.map((a, i) => i).filter((i) => r.accessionNumber[i] === accn);
  for (const [concept, node] of Object.entries(facts?.facts?.['us-gaap'] || {})) {
    const units = Object.fromEntries(Object.entries(node.units || {}).map(([u, rows]) => [u, rows.filter((f) => f.accn === accn)]).filter(([, rows]) => rows.length));
    if (Object.keys(units).length) gaap[concept] = { ...node, units };
  }
  const recent = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Array.isArray(v) ? at.map((i) => v[i]) : v]));
  return { ...rest, subs: { ...subs, filings: { ...subs.filings, recent } }, facts: facts && { ...facts, facts: { ...facts.facts, 'us-gaap': gaap } }, instances: instances.filter((x) => x.accn === accn), prints: { [accn]: prints[accn] } };
}

/**
 * File name of a firm: CIK and ticker, because Windows knows no file named CON or PRN.
 * @param {string} cik Ten digits. @param {string} ticker As on the boards. @returns {string} Name inside the folder.
 */
const fileName = (cik, ticker) => cik + '-' + ticker + '.json';

/**
 * Text of one firm's file. Nothing in it depends on the day of the run.
 * @param {string} ticker As on the boards. @param {object} firm Result of firmSeries. @returns {string} JSON with a line end.
 */
const firmText = (ticker, firm) => JSON.stringify({ schema: SCHEMA, ticker, ...firm }) + '\n';

/** Whether the newest four quarters carry a line without a gap, as the margins on the page need it. */
const newestFour = (firm, names) => firm.quarters.length >= 4 && firm.quarters.slice(0, 4).every((q, i, l) => names.every((n) => has(q[n])) && (!i || (days(q.end, l[i - 1].end) >= 78 && days(q.end, l[i - 1].end) <= 100)));

/** Counts of the index, each with its reverse. */
function countsOf(list, without) {
  const count = {}, four = {}, all = list.length + without.length;
  for (const { reason } of without) count[reason] = (count[reason] || 0) + 1;
  for (const [key, names] of [...LINES.map((n) => [n, [n]]), ['revenueAndNetIncome', ['revenue', 'netIncome']]]) { const complete = list.filter((x) => newestFour(x.firm, names)).length; four[key] = { complete, incomplete: all - complete }; }
  return { listings: all, rows: list.length, without: count, newestFourQuarters: four };
}

/** A firm that did not pass its own check has no file; the others stay. */
const CHECK_FAILED = 'series-check-failed';
/**
 * Whether only firms that did not pass their own check keep a list below its smallest size: then the content is wrong, not too little of it there.
 * @param {object[]} without Entries with a reason. @param {number} rows Listings in the list. @param {number} needed Smallest size. @returns {number} How many did not pass, 0 when they are not the cause.
 */
function failedBelow(without, rows, needed) {
  const failed = without.filter((w) => w?.reason === CHECK_FAILED).length;
  return rows < needed && rows + failed >= needed ? failed : 0;
}

/**
 * The whole folder: the text of every file by name.
 * @param {{asOf: string, generatedAt: string, indexedThrough: string, tickers: Object<string, (string|null)>, firms: Object<string, {firm: (object|null), reason: (string|null)}>}} input
 *   Ticker -> CIK of the listings (null: SEC's ticker list lacks it) and the result of firmSeries by CIK; a firm without one counts as not read yet.
 * @returns {Map<string, string>} File name -> text, index.json last.
 */
function buildFolder({ asOf, generatedAt, indexedThrough, tickers, firms }) {
  const files = new Map(), list = [], without = [];
  for (const ticker of Object.keys(tickers).sort()) {
    const cik = tickers[ticker], f = cik === null ? { firm: null, reason: 'not-in-sec-ticker-list' } : firms[cik] || { firm: null, reason: NOT_READ };
    const wrong = f.firm && firmErrors({ schema: SCHEMA, ticker, ...f.firm });
    if (!f.firm || wrong.length) { without.push({ ticker, reason: f.firm ? CHECK_FAILED : f.reason }); continue; }
    list.push({ ticker, firm: f.firm });
    files.set(fileName(cik, ticker), firmText(ticker, f.firm));
  }
  const rows = list.map(({ ticker, firm }) => ({ ticker, file: fileName(firm.cik, ticker), newestFiled: firm.newestFiled }));
  files.set('index.json', JSON.stringify({ schema: INDEX_SCHEMA, asOf, generatedAt, indexedThrough, counts: countsOf(list, without), rows, without }) + '\n');
  return files;
}

const TICKER = /^[A-Z][A-Z0-9]*(-[A-Z0-9]+)?$/, REASON = /^[a-z0-9]+([-:][a-zA-Z0-9]+)*$/, ACCN = /^\d{10}-\d{2}-\d{6}$/, FORM = /^10-(Q|K|KT)(\/A)?$/;
const keys = (o) => Object.keys(o || {}).join(',');
const CELL_KEYS = 'value,unit,label,derivation,form,filed,accn,url';

/** What is wrong with a filing named as a source, or null. */
function sourceError(s, cik, end, newestFiled) {
  if (!FORM.test(s.form || '') || !ACCN.test(s.accn || '') || !isDay(s.filed)) return 'source';
  if (s.url !== filingUrl(cik, s.accn)) return 'url';
  return s.filed > end && s.filed <= newestFiled ? null : 'filing day';
}

/** What is wrong with one cell, or null. */
function cellError(c, name, { firm, quarter }) {
  if (!c || typeof c !== 'object') return 'cell missing';
  if (c.value === null) return keys(c) === 'value,reason' && REASON.test(c.reason) ? null : 'empty without a reason';
  const calculated = CALCULATED.includes(c.derivation), k = CELL_KEYS + (calculated ? ',uncertainty' : '') + (calculated && c.basis ? ',basis' : '');
  if (keys(c) !== k || (!calculated && c.derivation !== PRINTED)) return 'fields';
  if (!Number.isFinite(c.value) || (name === 'revenue' && !(c.value > 0))) return 'value';
  if (c.unit !== firm.currency) return 'unit';
  if (typeof c.label !== 'string' || !c.label || c.label.length > MAX_LABEL || /[<>\u0000-\u001f]/.test(c.label)) return 'label';
  if (name === 'netIncome' && notTheParents(c.label)) return 'net income under the name of another line';
  if (calculated && !(Number.isFinite(c.uncertainty) && c.uncertainty >= 0 && c.uncertainty <= 0.01 * Math.abs(c.value))) return 'uncertainty';
  if (c.basis && (keys(c.basis) !== 'form,filed,accn,url' || c.basis.accn === c.accn)) return 'basis';
  // The second filing of a calculated quarter reports the months before it, so it may be filed before the quarter ended.
  return sourceError(c, firm.cik, quarter.end, '9999-12-31') || (c.basis && sourceError(c.basis, firm.cik, '0000-00-00', '9999-12-31'));
}

/**
 * Checks one firm's file.
 * @param {object} firm The parsed file. @returns {string[]} Errors, empty when it is good.
 */
function firmErrors(firm) {
  if (firm?.schema !== SCHEMA || keys(firm) !== 'schema,ticker,cik,currency,newestFiled,newestUrl,quarters' + (firm.comparison ? ',comparison' : '') + (firm.twelveMonths ? ',twelveMonths' : '') || !Array.isArray(firm.quarters)) return ['schema or fields'];
  const out = [], q = firm.quarters;
  if (!TICKER.test(firm.ticker)) out.push('ticker');
  if (!/^\d{10}$/.test(firm.cik) || !/^[A-Z]{3}$/.test(firm.currency)) out.push('cik or currency');
  if (!isDay(firm.newestFiled) || firm.newestUrl !== filingUrl(firm.cik, (/(\d{10}-\d{2}-\d{6})-index\.htm$/.exec(firm.newestUrl) || [])[1] || '')) out.push('newest filing');
  if (!q.length || q.length > MAX_QUARTERS) out.push(q.length + ' quarters');
  q.forEach((x, i) => {
    if (keys(x) !== 'start,end,' + LINES.join(',')) { out.push('quarter ' + i + ': fields'); return; }
    const empty = LINES.every((n) => x[n]?.value === null), length = x.start === null ? null : days(x.start, x.end) + 1;
    // Only the newest quarter may lack its first day, and only while it has no figure at all.
    if (!isDay(x.end) || (x.start === null ? i > 0 || !empty : !isDay(x.start) || length < 75 || length > 125)) out.push(x.end + ': period');
    if (i && !(x.end < q[i - 1].end)) out.push(x.end + ': order');
    if (i && q[i - 1].start && days(q[i - 1].start, x.end) > TOUCH) out.push(x.end + ': overlaps the quarter behind it');
    for (const n of LINES) { const e = cellError(x[n], n, { firm, quarter: x }); if (e) out.push(x.end + ' ' + n + ': ' + e); }
  });
  if (!q.some((x) => LINES.some((n) => has(x[n])))) out.push('no figure at all');
  const c = firm.comparison, ago = c && q.length && yearBefore(q);
  if (c && (keys(c) !== 'start,end,revenue' || !ago || ago.end !== c.end || !isDay(c.start) || Math.abs(days(c.start, ago.start)) > TOUCH || days(c.start, c.end) < 74 || days(c.start, c.end) > 124)) out.push('comparison: period');
  else if (c) {
    const e = cellError(c.revenue, 'revenue', { firm, quarter: c });
    if (e || !has(c.revenue) || c.revenue.accn !== q[0].revenue?.accn || c.revenue.label !== q[0].revenue.label || c.revenue.derivation !== PRINTED || c.revenue.filed !== firm.newestFiled || !TWO_WAYS.test(ago.revenue?.reason || '')) out.push('comparison: ' + (e || 'not the other column of the newest quarter'));
  }
  if (firm.twelveMonths) { const e = twelveMonthsError(firm.twelveMonths, q, firm.currency); if (e) out.push('twelve months: ' + e); }
  const filed = new Map();
  for (const x of c ? [...q, c] : q) for (const n of LINES) for (const c of [x[n], x[n]?.basis]) if (c?.accn) { if (filed.has(c.accn) && filed.get(c.accn) !== c.form + c.filed) out.push(x.end + ' ' + n + ': ' + c.accn + ' with two filing days'); else filed.set(c.accn, c.form + c.filed); }
  return out;
}

/**
 * Checks the folder before it is published.
 * @param {Map<string, string>} files File name -> text of everything in the folder. @param {string} today Day of the run.
 * @returns {string[]} Errors, empty when the folder may be published.
 */
function folderErrors(files, today) {
  const parse = (name) => { try { return JSON.parse(files.get(name)); } catch { return null; } }, index = parse('index.json');
  if (index?.schema !== INDEX_SCHEMA || keys(index) !== 'schema,asOf,generatedAt,indexedThrough,counts,rows,without' || !Array.isArray(index.rows) || !Array.isArray(index.without)) return ['index: schema or fields'];
  const out = [], { rows, without } = index, list = [];
  if (index.asOf !== today) out.push('index built for ' + index.asOf + ', not for ' + today);
  if (!Number.isFinite(Date.parse(index.generatedAt))) out.push('index: generatedAt');
  if (!isDay(index.indexedThrough) || index.indexedThrough > index.asOf) out.push('index: indexedThrough');
  else if (daysBehind(index.indexedThrough, today) > MAX_INDEX_DAYS_BEHIND) out.push(daysBehind(index.indexedThrough, today) + ' filing days behind SEC');
  for (const r of rows) {
    const firm = parse(r?.file);
    if (keys(r) !== 'ticker,file,newestFiled' || !firm) { out.push(r?.ticker + ': no readable file'); continue; }
    if (firm.ticker !== r.ticker || firm.newestFiled !== r.newestFiled || r.file !== fileName(firm.cik, r.ticker)) out.push(r.ticker + ': index and file differ');
    if (firm.newestFiled > today) out.push(r.ticker + ': filed after the day of the run');
    const errors = firmErrors(firm);
    out.push(...errors.map((e) => r.ticker + ': ' + e));
    if (!errors.length) list.push({ ticker: r.ticker, firm });
  }
  for (const w of without) if (keys(w) !== 'ticker,reason' || !TICKER.test(w.ticker) || !REASON.test(w.reason)) out.push(w?.ticker + ': reason');
  const all = [...rows, ...without].map((x) => x?.ticker), sorted = (l) => l.every((x, i) => !i || l[i - 1]?.ticker < x?.ticker);
  if (new Set(all).size !== all.length || !sorted(rows) || !sorted(without)) out.push('a ticker twice or out of order');
  const named = new Set(['index.json', ...rows.map((r) => r?.file)]);
  for (const name of files.keys()) if (!named.has(name)) out.push(name + ': file of no listing in the index');
  if (!out.length && JSON.stringify(index.counts) !== JSON.stringify(countsOf(list, without))) out.push('counts do not match the files');
  const failed = failedBelow(without, rows.length, MIN_SHARE * all.length);
  if (failed) out.push(failed + ' listings did not pass their own check');
  if (!rows.length || rows.length < MIN_SHARE * all.length) out.push('only ' + rows.length + ' of ' + all.length + ' listings have a series');
  // A reader that stops understanding the pages gives empty cells, not an error: most firms must keep figures in their newest quarter.
  const filled = list.filter(({ firm }) => has(firm.quarters[0].revenue) || has(firm.quarters[0].netIncome)).length;
  if (list.length && filled < 0.8 * list.length) out.push('only ' + filled + ' of ' + list.length + ' firms have revenue or net income in the newest quarter');
  // The same for the twelve months: one firm may go without them, a calculation that fails for everybody must not pass as good. On 2026-12-18 every file had them, nine of ten with revenue.
  const year = list.filter(({ firm }) => firm.twelveMonths).length, sums = list.filter(({ firm }) => has(firm.twelveMonths?.revenue)).length;
  if (list.length >= 100 && (year < 0.9 * list.length || sums < 0.6 * list.length)) out.push('only ' + year + ' of ' + list.length + ' firms have twelve months, ' + sums + ' with revenue');
  return out;
}

/** Errors that say too little arrived or it is too old, and nothing against a figure. Every other error speaks against the content. */
const TOO_LITTLE = /^(?:no folder|no index|only \d+ of \d+ (?:listings have a series|firms have revenue or net income in the newest quarter)|only \d+ listings in the view|\d+ firms without a name|\d+ filing days behind SEC|index built for \S+, not for \S+)$/;
/**
 * Whether a check refused the content, so that the state published before must go too.
 * @param {string[]} errors Result of folderErrors, checkFolder or viewErrors. @returns {boolean} False when nothing or too little arrived.
 */
const speaksAgainst = (errors) => errors.some((e) => !TOO_LITTLE.test(e));

/**
 * The printed income statements of a filing as the four lines need them; the page of comprehensive income only stands in where no income statement has figures.
 * @param {object[]} statements Printed statements of one filing. @returns {object[]} The ones to keep.
 */
function incomeOnly(statements) {
  const of = (kind) => statements.filter((s) => s.kind === kind && s.rows.some((r) => Object.values(r.values).some((v) => v !== null)));
  return (of('income').length ? of('income') : of('comprehensive')).map((s) => ({ kind: s.kind, rows: s.rows, ...(s.tol !== undefined && { tol: s.tol }) }));
}

/**
 * The filings behind the eight quarters.
 * @param {{subs: object, facts: (object|null), instances?: object[], asOf: string}} input SEC submissions, companyfacts, read instances and the data day.
 * @returns {string[]} Accession numbers whose income statement the reader needs, newest first.
 */
function filingsBehind({ subs, facts, instances = [], asOf }) {
  const all = newestReports(instances.length ? withInstances(facts, instances) : facts, { asOf: readerDay(asOf), withdrawn: standing(subs, asOf).withdrawn }).all;
  return all.filter((d) => days(d.end, all[0].end) <= WINDOW_DAYS).map((d) => d.accn);
}

/**
 * The series of one firm by the full reader: same code, same rules, with the income statements of the filings behind the eight quarters.
 * @param {{subs: object, facts: (object|null), instances?: object[], prints: Object<string, object[]>, asOf: string, exits?: Map<string, object[]>, alone?: boolean}} input As filingsBehind, the printed statements by accession number, and what left which firm; alone: the filing list holds one filing, no comparison is looked for.
 * @returns {{firm: (object|null), reason: (string|null)}} As firmSeries; no series while the newest report still covers a business that has left, as in the box.
 */
function readSeries({ subs, facts, instances = [], prints, asOf, exits = EXITS, alone = false, whole = subs }) {
  const cik = String(subs.cik).padStart(10, '0'), r = subs.filings?.recent, filings = [];
  if (Array.isArray(r?.form)) for (let i = 0; i < r.form.length; i++) if (/^10-[QK]/.test(r.form[i])) filings.push({ form: r.form[i], filed: r.filingDate[i], reportDate: r.reportDate[i], accn: r.accessionNumber[i] });
  const all = instances.length ? withInstances(facts, instances) : facts;
  // One filing read alone: whether a registrant took over from another one, only the whole list of its filings can tell.
  const known = standing(whole, asOf), record = officialStatements(all, { asOf: readerDay(asOf), sic: subs.sic, filings, ...known, prints, readings: READINGS.filter((x) => x.cik === cik) }), left = businessExit(subs, asOf, exits).reason;
  if (record.status === 'ok' && left) return { firm: null, reason: left };
  const series = firmSeries({ cik, ...withoutContradicted(record, all, newestReports(all, { asOf: readerDay(asOf), withdrawn: known.withdrawn }).all, LINES) }, all);
  if (!series.firm || alone) return series;
  const comparison = comparisonOf(series.firm, (accn) => readSeries({ ...onlyFiling(accn, { subs, facts, instances, prints, asOf, exits }), alone: true, whole: subs }), filings.filter((f) => f.filed <= asOf));
  return comparison ? { firm: { ...series.firm, comparison }, reason: null } : series;
}

const STATE = 'sec-quarter-series-state/v1';
/** Raise it when this file changes what a cell says; the reader's own version is counted in scripts/sec-latest-report.js. */
const SERIES = 1;
/** Why a firm waits: a report behind its eight quarters could not be read, so nothing is shown rather than a series with a hole nobody named. */
const OLDER_NOT_READ = 'older-report-not-read-yet';

/**
 * The own XBRL of a filing without what the four lines never use: balance dates count only where they tell the day of the filing.
 * @param {object} concepts Concept -> unit -> facts, as readInstance gives them. @returns {object} The same shape, smaller.
 */
function flowsOnly(concepts) {
  const out = {};
  for (const [concept, units] of Object.entries(concepts)) for (const [unit, rows] of Object.entries(units)) {
    const kept = rows.filter((f) => f.start || concept === 'Assets' || concept === 'StockholdersEquity');
    if (kept.length) (out[concept] = out[concept] || {})[unit] = kept;
  }
  return out;
}

/**
 * Brings the kept series of one firm up to its newest filing. The new filing was just read for the box of the newest report; of the older ones
 * only the printed income statements are kept, everything else comes fresh from companyfacts. Then the full reader runs over all of it.
 * @param {object|undefined} kept Last entry of the firm. @param {{subs: object, facts: (object|null), instances: object[], prints: Object<string, object[]>, asOf: string, sig: string, version: string, seed?: boolean, exits?: Map<string, object[]>}} read
 *   What was just read (as latestReport), the signature of the filing list, the version of the reader and what left which firm; seed: nothing was read before, everything comes through fill.
 * @param {null|{instance: function(string): Promise<({concepts?: object}|null)>, statements: function(string): Promise<(object[]|null)>}} fill Fetches what is missing of
 *   older filings (instance without concepts: the filing carries no figures); null: not now, the firm waits without figures.
 * @returns {Promise<object>} The new entry: { sig, version, prints, inst, bare (filings without figures), firm | reason, retry? }.
 */
async function updateSeries(kept, { subs, facts, instances, prints, asOf, sig, version, seed = false, exits }, fill) {
  const known = new Set(), inst = { ...(kept?.inst || {}) }, pages = { ...(kept?.prints || {}) }, bare = new Set(kept?.bare || []);
  const entry = (more) => ({ sig, version, prints: pages, inst, bare: [...bare].sort(), ...more }), waiting = () => entry({ reason: OLDER_NOT_READ, retry: true });
  for (const node of Object.values(facts?.facts?.['us-gaap'] || {})) for (const rows of Object.values(node.units || {})) for (const f of rows) known.add(f.accn);
  for (const { accn, concepts } of instances) inst[accn] = flowsOnly(concepts);
  for (const accn of Object.keys(inst)) if (known.has(accn)) delete inst[accn];
  const r = subs.filings.recent, ends = r.form.map((f, i) => (/^10-[QK]/.test(f) ? r.reportDate[i] : '')).filter(Boolean).sort(), newest = ends[ends.length - 1];
  // The daily caller has read every filing of the newest period; one without own figures is a correction of the text alone.
  if (!seed) for (const f of newestFilings(subs, asOf)) if (!known.has(f.accn) && !inst[f.accn]) bare.add(f.accn);
  // An older report that SEC leaves out of companyfacts must be read from its own XBRL; without it the figures around it would look unchallenged.
  for (let i = 0; i < r.form.length; i++) {
    const accn = r.accessionNumber[i];
    if (!/^10-[QK](\/A)?$/.test(r.form[i]) || r.filingDate[i] > asOf || !r.isInlineXBRL?.[i] || !r.reportDate[i] || days(r.reportDate[i], newest) > WINDOW_DAYS || known.has(accn) || inst[accn] || bare.has(accn)) continue;
    const own = fill && await fill.instance(accn);
    if (!own) return waiting();
    if (own.concepts) inst[accn] = flowsOnly(own.concepts); else bare.add(accn);
  }
  const own = Object.entries(inst).map(([accn, concepts]) => ({ accn, concepts })), behind = filingsBehind({ subs, facts, instances: own, asOf });
  for (const accn of behind) {
    if (pages[accn]) continue;
    const statements = prints[accn] || (fill && await fill.statements(accn));
    if (!statements) return waiting();
    pages[accn] = incomeOnly(statements);
  }
  for (const accn of Object.keys(pages)) if (!behind.includes(accn)) delete pages[accn];
  const { firm, reason } = readSeries({ subs, facts, instances: own, prints: pages, asOf, exits });
  return entry(firm ? { firm } : { reason });
}

module.exports = { yearBefore, comparisonOf, onlyFiling, firmSeries, readSeries, updateSeries, filingsBehind, incomeOnly, flowsOnly, buildFolder, firmErrors, folderErrors, speaksAgainst, failedBelow, CHECK_FAILED, fileName, firmText, LINES, STATE, SERIES, OLDER_NOT_READ };
