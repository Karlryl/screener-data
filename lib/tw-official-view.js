'use strict';
/**
 * lib/tw-official-view.js: the list of Taiwan listings whose figures come from official open data only (W17, Taiwan). Pure, no network.
 *
 * The rule of the US list, whose rowOf and growthOf it calls, but for net income, which may be empty with a reason: revenue of the newest single quarter and of
 * the quarter a year before, both from official files; every other listing stands in `without` with its reason. The exchanges publish the statements as year-to-date figures and only the
 * newest state, so a single quarter is the newest state minus the kept state before it. No open statement holds the year before; its revenue comes from the
 * monthly revenue reports, and only where the same months of this year give the revenue of the statement. Rules and proof: docs/w17/taiwan-ansicht.md.
 */
const { singleQuarter, attributionOf } = require('./tw-openapi.js');
const { taiwanSeasonValues } = require('./exchange-quarter-store.js');
const { rowOf } = require('./sec-official-view.js');
const SCHEMA = 'country-official-view/v1', THOUSAND = 1000;
/** Monthly reports and statement may differ by this share of the quarter's revenue. Above it the monthly reports measure something else. */
const MOST_APART = 0.0005;
/** Amounts are printed in thousands; a difference of two is off by at most one thousand. */
const OFF = THOUSAND;
/** A quarter that ended longer ago is not the newest one any more: the latest due date is 31 March for the year, 182 days after the third quarter. */
const MOST_DAYS_OLD = 200;
/** Datasets behind the list, named in its attribution. */
const USED = '上市公司綜合損益表(一般業)、上櫃公司綜合損益表(一般業)、上市公司每月營業收入彙總表、上櫃公司每月營業收入彙總表、上市公司各產業EPS統計資訊、上市公司基本資料、上櫃公司基本資料'.split('、');
const LICENCE = { name: '政府資料開放授權條款-第1版 (Open Government Data License, version 1.0)', url: 'https://data.gov.tw/license' };
/** Revenue, operating income and total profit of the listed firms: the only official file of their half year 2026 that was kept. */
const SHORT = 'https://data.gov.tw/dataset/20756';
const SETS = {
  '.TW': { exchange: 'TWSE', income: 'https://data.gov.tw/dataset/91998', monthly: 'https://data.gov.tw/dataset/18420' },
  '.TWO': { exchange: 'TPEx', income: 'https://data.gov.tw/dataset/94853', monthly: 'https://data.gov.tw/dataset/56510' },
};
const FIELDS = { revenue: ['revenue', '營業收入'], grossProfit: ['grossProfit', '營業毛利（毛損）'], operatingIncome: ['operatingIncome', '營業利益（損失）'], netIncome: ['netIncomeParent', '淨利（淨損）歸屬於母公司業主'] };
const empty = (reason) => ({ value: null, reason }), suffixOf = (ticker) => ticker.slice(ticker.lastIndexOf('.'));
const isName = (s) => typeof s === 'string' && s.trim() !== '' && s.length <= 200 && !/[<>\u0000-\u001f]/.test(s);
const GAPS = { 'not printed': 'not-in-the-open-data', 'columns do not add up': 'columns-do-not-add-up', 'previous cumulative value not stored': 'no-earlier-state-kept', 'previous cumulative value missing': 'not-in-the-earlier-state',
  'statement form changed': 'statement-form-changed', 'only the minorities printed': 'only-the-minorities-printed', 'half year not in an official file': 'half-year-not-in-an-official-file', 'cumulative revenue shrank (restatement)': 'revenue-of-the-year-shrank' };

const NO_FILE = 'half-year-not-in-an-official-file';

/** First and last day of a quarter. @param {string} period e.g. "2026Q3". @returns {{start: string, end: string}} ISO days. */
function daysOf(period) {
  const y = period.slice(0, 4), q = +period[5];
  return { start: y + '-' + ['01-01', '04-01', '07-01', '10-01'][q - 1], end: y + '-' + ['03-31', '06-30', '09-30', '12-31'][q - 1] };
}

/**
 * Revenue of a quarter and of the same quarter a year before from the monthly reports, in thousand TWD: year to date at the quarter's last month
 * minus year to date before its first month. Every monthly report prints both years.
 * @param {Object<string, number[]>} months "2026-09" -> [month, year to date, month a year before, year to date a year before]. @param {string} period Quarter.
 * @returns {{now: number, before: number}|null} Null where a month is missing.
 */
function fromMonths(months, period) {
  const y = period.slice(0, 4), q = +period[5], key = (m) => y + '-' + String(m).padStart(2, '0');
  const last = months?.[key(3 * q)], first = months?.[key(3 * q - 2)];
  if (![last, first].every((r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite))) return null;
  return { now: last[1] - first[1] + first[0], before: last[3] - first[3] + first[2] };
}

/** Revenue of the year before as the newest report prints it beside the quarter (fourth quarter: year less nine months), in TWD; only ever used to empty a cell. @param {object} [company] Entry of tw.json. @param {string} period Quarter. @returns {number|null} Null where no print is stored. */
function printedBefore(company, period) {
  const roc = +period.slice(0, 4) - 1911, season = +period[5], of = (s) => { const seen = company?.seasons?.[roc + 'Q' + s]; return seen?.length ? taiwanSeasonValues(seen[seen.length - 1], roc, s) : null; };
  if (season < 4) return of(season)?.priorQuarter ?? null;
  const year = of(4)?.priorFy, nine = of(3)?.priorYtd;
  return Number.isFinite(year) && Number.isFinite(nine) ? year - nine : null;
}

/** The same revenue as last year's own report printed it: known once that report is out, but blind for a restatement made since. Stored for the quarters up to September 2026, so it reaches until the year before is a quarter
 * our own collecting holds. @param {object} [company] Entry of tw.json. @param {string} period Quarter. @returns {number|null} */
function firstPrintedBefore(company, period) {
  const roc = +period.slice(0, 4) - 1912, season = +period[5], of = (s) => { const seen = company?.seasons?.[roc + 'Q' + s]; return seen?.length ? taiwanSeasonValues(seen[seen.length - 1], roc, s) : null; };
  if (season < 4) return of(season)?.quarter ?? null;
  const year = of(4)?.fy, nine = of(3)?.ytd;
  return Number.isFinite(year) && Number.isFinite(nine) ? year - nine : null;
}

/**
 * One listing. @param {string} ticker e.g. "2330.TW".
 * @param {{periods: object, months: object, name: object, printed: object, sourceDates: object, monthDate: (string|null), asOf: string, compared: string[]}} d Kept year-to-date states by period, monthly reports, register names, entry of tw.json, day of each state and of the monthly report, day of the list, quarters whose earlier states were compared with the prints.
 * @returns {{row: object}|{reason: string, detail?: string}} Its row, or why it has none.
 */
function listingOf(ticker, { periods, months, name, printed, sourceDates, monthDate = null, asOf, compared = [] }) {
  const set = SETS[suffixOf(ticker)], newest = Object.keys(periods || {}).sort().pop();
  if (!newest) return { reason: 'not-in-the-open-data' };
  if (periods[newest].form !== 'ci') return { reason: 'industry-form-not-read', detail: periods[newest].form };
  const span = daysOf(newest), yearBefore = daysOf(newest.slice(0, 4) - 1 + newest.slice(4)), first = newest[5] === '1', before = first ? null : newest.slice(0, 5) + (newest[5] - 1);
  if ((Date.parse(asOf) - Date.parse(span.end)) / 86400000 > MOST_DAYS_OLD) return { reason: 'newest-report-too-old', detail: newest };
  const cell = ([field, label]) => {
    // A later report shows that the kept state was restated since: the difference of the two would be no quarter.
    if (before && periods[before]?.restated) return empty('earlier-state-restated-since');
    // Whether it was, only a comparison of all firms with the prints tells (docs). The fourth quarter is always the year less nine months.
    if (before && newest[5] !== '4' && !compared.includes(newest)) return empty('earlier-state-not-compared');
    const q = singleQuarter(periods, newest, field);
    if (q.gap) return empty(GAPS[q.gap === 'previous cumulative value missing' && GAPS[periods[before].gaps?.[field]] === NO_FILE ? periods[before].gaps[field] : q.gap] || 'not-in-the-open-data');
    const basis = [newest, before].filter(Boolean).map((p) => ({ period: p, value: periods[p].v[field] * THOUSAND, sourceDate: sourceDates[p], url: GAPS[periods[p].gaps?.grossProfit] === NO_FILE ? SHORT : set.income }));
    return { value: q.value * THOUSAND, unit: 'TWD', label, derivation: first ? 'reported-3M' : 'difference-of-year-to-date', sourceDate: sourceDates[newest], url: set.income, ...(first ? {} : { uncertainty: OFF, basis }) };
  };
  // A firm without minorities prints no split of its profit at all ('not printed'; a row with the minorities alone has its own gap): the total is the parent's.
  // A half year of which only the total was kept counts too: nine months without any split hold no minorities in their first six either.
  const whole = (p) => { const gap = GAPS[periods[p]?.gaps?.netIncomeParent]; return gap === GAPS['not printed'] || (p === before && gap === NO_FILE); };
  const undivided = [newest, before].filter(Boolean).every(whole);
  // A firm that printed a split in any state we ever kept has other owners: if the split is gone now, the source lost it, and the total is not the parent's.
  const split = undivided && Object.values(periods).flatMap((p) => [p, ...(p.revisions || [])]).some((p) => Number.isFinite(p.v?.netIncomeParent) || p.gaps?.netIncomeParent === 'only the minorities printed');
  const fields = undivided ? { ...FIELDS, netIncome: ['netIncome', '本期淨利（淨損）'] } : FIELDS;
  const now = { ...span, ...Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, cell(f)])) };
  if (split) now.netIncome = empty('split-of-the-profit-missing');
  const m = fromMonths(months, newest), fresh = printedBefore(printed, newest), said = fresh ?? firstPrintedBefore(printed, newest), regrouped = periods[newest].regrouped?.length > 0, apart = (a, b) => Math.abs(a - b) > Math.max(MOST_APART * Math.abs(b), 2 * OFF);
  const revenue = !m ? empty('no-monthly-report') : now.revenue.value === null ? empty('no-revenue-to-compare') : apart(m.now * THOUSAND, now.revenue.value) ? empty('monthly-reports-differ-from-the-statement')
    : said === null ? empty('year-before-not-checked')
      // Last year's report shows the group as it was then. Where parts left or joined since, only the newest report has the year before on today's basis.
      : fresh === null && regrouped ? empty('group-changed-year-before-not-checked') : apart(m.before * THOUSAND, said) ? empty('year-before-differs-from-the-report')
      // The newest report may print it differently by as much as the guard lets pass.
      : { value: m.before * THOUSAND, unit: 'TWD', label: '去年當月營收（三個月合計）', derivation: 'sum-of-monthly-reports', sourceDate: monthDate, url: set.monthly, uncertainty: Math.max(2 * OFF, Math.ceil(MOST_APART * m.before) * THOUSAND), checkedAgainst: fresh === null ? 'report-of-the-year-before' : 'newest-report' };
  // rowOf asks for a net income; here an empty one stays in the row with its reason.
  const r = rowOf({ currency: 'TWD', quarters: [{ ...now, netIncome: { value: 0 } }, { ...yearBefore, revenue }] }, asOf);
  if (!r.row) return r;
  if (!isName(name?.en) && !isName(name?.local)) return { reason: 'no-name-in-the-register' };
  const { cik, newestFiled, newestUrl, ...row } = r.row; // fields of an SEC filing
  row.netIncome = now.netIncome;
  // The growth stands or falls with the year before: whoever shows it must be able to say what that was checked against.
  if (Number.isFinite(row.revenueGrowth.value)) row.revenueGrowth = { ...row.revenueGrowth, checkedAgainst: revenue.checkedAgainst };
  return { row: { code: ticker.split('.')[0], exchange: set.exchange, sourceDate: sourceDates[newest], ...row } };
}

/**
 * The list. @param {{tickers: string[], income: object, monthly: object, archive: object, company: object, printed: object, asOf: string, generatedAt: string}} o
 *   Board listings; stores of lib/tw-openapi.js; states kept from before the store began (scripts/build-tw-half-year.js); tw.json.
 * @returns {object} The published object; rows by name, without by ticker.
 */
function buildTaiwanView({ tickers, income, monthly, company, archive, printed, asOf, generatedAt }) {
  const rows = [], without = [], order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  for (const ticker of [...new Set(tickers)].sort(order)) {
    const old = archive.companies[ticker] || {}, ex = suffixOf(ticker) === '.TW' ? 'twse' : 'tpex';
    const periods = { ...old.periods, ...income.companies[ticker] }, reg = company.companies[ticker]?.current?.v, name = reg && { en: reg.nameEn, local: reg.nameLocal };
    const months = { ...old.months, ...Object.fromEntries(Object.entries(monthly.companies[ticker] || {}).map(([k, { v }]) => [k, [v.revenue, v.revenueYtd, v.revenueLastYear, v.revenueYtdLastYear]])) };
    // The day a state was served: the date of the archived table, else the day our own collecting first read exactly this state.
    const dayOf = (e) => e.sourceDate || e.revisions?.[e.revisions.length - 1]?.replacedOn || e.firstSeen || null, sourceDates = Object.fromEntries(Object.entries(periods).map(([p, e]) => [p, dayOf(e)]));
    const last = Object.keys(periods).sort().pop(), month = last && daysOf(last).end.slice(0, 7), kept = monthly.companies[ticker]?.[month], monthDate = kept ? dayOf(kept) : archive.sources?.[ex + ':' + month]?.sourceDate || null;
    const r = listingOf(ticker, { periods, months, name, printed: printed?.companies?.[ticker], sourceDates, monthDate, asOf, compared: archive.compared });
    if (r.row) rows.push({ ticker, name: isName(name.en) ? name.en : name.local, nameLocal: isName(name.local) ? name.local : null, ...r.row }); else without.push({ ticker, ...(isName(name?.en) ? { name: name.en } : {}), ...r });
  }
  rows.sort((a, b) => order(a.name.toLowerCase(), b.name.toLowerCase()) || order(a.ticker, b.ticker));
  const count = {};
  for (const { reason } of without) count[reason] = (count[reason] || 0) + 1;
  return { schema: SCHEMA, country: 'tw', asOf, generatedAt, currency: 'TWD', attribution: attributionOf(USED, asOf.slice(0, 4)), licence: LICENCE, allowedHosts: ['data.gov.tw'],
    counts: { listings: rows.length + without.length, rows: rows.length, withGrowth: rows.filter((r) => Number.isFinite(r.revenueGrowth.value)).length, without: count }, rows, without };
}

module.exports = { buildTaiwanView, listingOf, fromMonths, printedBefore, firstPrintedBefore, daysOf, MOST_APART, MOST_DAYS_OLD, SCHEMA };
