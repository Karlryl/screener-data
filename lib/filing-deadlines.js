'use strict';
/**
 * lib/filing-deadlines.js: the statutory last day for a periodic report to the SEC (W17 step 2, shadow).
 *
 * Every rule below was read at the official text on 22.12.2026; sources and quotes are in docs/w17/fristen-quellen.md.
 * Where the law gives no date that can be computed from what we hold (40-F, first 10-Q of a new registrant, transition
 * report), the deadline is empty with a reason. No network, no clock; one table, configs/edgar-holidays.json.
 */
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const utc = (s) => Date.parse(s + 'T00:00:00Z');
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(utc(s)) && iso(utc(s)) === s;
const addDays = (s, n) => iso(utc(s) + n * DAY);
const weekday = (s) => new Date(utc(s)).getUTCDay(); // 0 Sunday, 6 Saturday

// Days EDGAR was closed beyond the holidays of 5 U.S.C. 6103, each announced by the SEC as a holiday for filing purposes. From 2026 on they come from the
// calendar that the daily index is read by, so a new closure is entered once (2026-12-24 stood there and not here).
const SEC_EXTRA_CLOSED = Object.freeze(['2024-12-24', '2025-01-09', '2025-12-24', '2025-12-26',
  ...Object.values(require('../configs/edgar-holidays.json').years).flat().map((d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`)]);
const RULES = Object.freeze({
  '10-Q': Object.freeze({ days: { large: 40, accelerated: 40, other: 45 }, extension: 5, source: 'Form 10-Q General Instruction A.1' }),
  '10-K': Object.freeze({ days: { large: 60, accelerated: 75, other: 90 }, extension: 15, source: 'Form 10-K General Instruction A(2)' }),
  '20-F': Object.freeze({ months: 4, extension: 15, source: 'Form 20-F General Instruction A(b)' }),
});

/** Fixed or n-th weekday holidays of 5 U.S.C. 6103 as observed, for one calendar year. */
function federalHolidays(year) {
  const d = (m, day) => iso(Date.UTC(year, m - 1, day));
  const nth = (m, wd, n) => { const first = new Date(Date.UTC(year, m - 1, 1)).getUTCDay(); return d(m, 1 + ((wd - first + 7) % 7) + (n - 1) * 7); };
  const last = (m, wd) => { const end = new Date(Date.UTC(year, m, 0)); return d(m, end.getUTCDate() - ((end.getUTCDay() - wd + 7) % 7)); };
  // A holiday on a Saturday is observed the Friday before, on a Sunday the Monday after.
  const observed = (s) => (weekday(s) === 6 ? addDays(s, -1) : weekday(s) === 0 ? addDays(s, 1) : s);
  return [observed(d(1, 1)), nth(1, 1, 3), nth(2, 1, 3), last(5, 1), observed(d(6, 19)), observed(d(7, 4)),
    nth(9, 1, 1), nth(10, 1, 2), observed(d(11, 11)), nth(11, 4, 4), observed(d(12, 25)),
    // New Year of the following year falls on 31 December when it is a Saturday.
    ...(new Date(Date.UTC(year + 1, 0, 1)).getUTCDay() === 6 ? [d(12, 31)] : [])];
}

/**
 * Whether the SEC accepts filings on that day.
 * @param {string} day YYYY-MM-DD. @returns {boolean} False on a weekend, a federal holiday or an announced EDGAR closure.
 */
function isBusinessDay(day) {
  if (!isDay(day)) throw new Error('[filing-deadlines] not a day: ' + day);
  const wd = weekday(day);
  return wd !== 0 && wd !== 6 && !SEC_EXTRA_CLOSED.includes(day) && !federalHolidays(Number(day.slice(0, 4))).includes(day);
}

/**
 * Rule 0-3 (17 CFR 240.0-3(a)): a last day on a weekend or holiday moves to the first business day after it.
 * @param {string} day YYYY-MM-DD. @returns {string} The day itself or the next business day.
 */
function rollForward(day) {
  let d = day;
  while (!isBusinessDay(d)) d = addDays(d, 1);
  return d;
}

/** The end of the n-th month after a period end; a period that ends inside a month keeps its day of month. */
function addMonths(day, n) {
  const d = new Date(utc(day)), y = d.getUTCFullYear(), m = d.getUTCMonth() + n;
  const monthEnd = d.getUTCDate() === new Date(Date.UTC(y, d.getUTCMonth() + 1, 0)).getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m, monthEnd ? last : Math.min(d.getUTCDate(), last)));
}

/**
 * Filer status from the `category` field of a submissions file. It is the status of today, not of a past period.
 * @param {string|null} category For example "Large accelerated filer" or "Non-accelerated filer<br>Smaller reporting company".
 * @returns {('large'|'accelerated'|'other'|null)} null when the field states no filer status.
 */
function filerCategory(category) {
  const parts = String(category || '').split(/<br\s*\/?>/i).map((x) => x.trim().toLowerCase());
  if (parts.includes('large accelerated filer')) return 'large';
  if (parts.includes('accelerated filer')) return 'accelerated';
  if (parts.includes('non-accelerated filer')) return 'other';
  return null;
}

/**
 * The statutory last day for a report.
 * @param {{form: string, periodEnd: string, category?: (string|null), firstReport?: boolean}} q form: 10-Q, 10-K, 20-F, 40-F,
 *   10-QT or 10-KT; category: the submissions field; firstReport: no periodic report was filed before this one.
 * @returns {{date: (string|null), extendedDate: (string|null), latestDate: (string|null), source: (string|null),
 *   basis: (string|null), reason: (string|null)}} extendedDate holds only if a Form 12b-25 was filed in time. latestDate is
 *   the last day any filer status would allow; only past it is a report late whatever the status was then.
 */
function filingDeadline({ form, periodEnd, category = null, firstReport = false } = {}) {
  if (!isDay(periodEnd)) throw new Error('[filing-deadlines] period end missing or invalid');
  const none = (reason) => ({ date: null, extendedDate: null, latestDate: null, source: null, basis: null, reason });
  if (form === '10-QT' || form === '10-KT') return none('transition-report');
  if (form === '40-F') return none('40-F-follows-the-canadian-deadline');
  const rule = RULES[form];
  if (!rule) return none('form-without-rule');
  if (form === '10-Q' && firstReport) return none('first-10-Q-follows-the-registration-date');
  const status = filerCategory(category);
  const day = (s) => rollForward(rule.months ? addMonths(periodEnd, rule.months) : addDays(periodEnd, rule.days[s]));
  const date = day(status || 'other');
  return {
    date, extendedDate: rollForward(addDays(date, rule.extension)), latestDate: day('other'), source: rule.source,
    basis: rule.months ? 'form' : status ? 'present-filer-status:' + status : 'status-unknown-latest-possible', reason: null,
  };
}

// Other markets: only what was read at an official source. The number is the statute's count from the period end; the home
// rules for a last day on a weekend or holiday were not read, so the date is never later than the true last day.
const HOME = Object.freeze({
  KR: { annual: { days: 90 }, half: { days: 45 }, quarter: { days: 45 }, source: 'Financial Investment Services and Capital Markets Act art. 159(1), 160(1)' },
  TW: { annual: { months: 3 }, half: { days: 45 }, quarter: { days: 45 }, source: 'Securities and Exchange Act art. 36(1)' },
  // Listed companies have 45 days for the half year, banks and insurers 60; which one a ticker is, we do not know here.
  JP: { annual: { months: 3 }, half: { days: 60 }, source: 'Financial Instruments and Exchange Act art. 24(1), 24-5(1)' },
  BR: { annual: { months: 3 }, half: { days: 45 }, quarter: { days: 45 }, source: 'Resolucao CVM 80 art. 30 II a, 31 II (domestic issuers)' },
  IN: { annual: { days: 60 }, half: { days: 45 }, quarter: { days: 45 }, source: 'SEBI LODR regulation 33(3)' },
  HK: { annual: { months: 3 }, half: { months: 2 }, source: 'HKEX Main Board Listing Rules 13.49(1), 13.49(6) (results announcement)' },
  CN: { annual: { months: 4 }, half: { months: 2 }, source: 'CSRC order 226 (2025) art. 13' },
});

/**
 * The statutory period of a home market other than the SEC.
 * @param {{market: string, kind: ('annual'|'half'|'quarter'), periodEnd: string}} q market: KR, TW, JP, BR, IN, HK or CN.
 * @returns {{date: (string|null), source: (string|null), shifted: boolean, reason: (string|null)}} shifted is always false:
 *   no weekend or holiday rule is applied. reason is set where no rule was verified at an official source.
 */
function homeMarketDeadline({ market, kind, periodEnd } = {}) {
  if (!isDay(periodEnd)) throw new Error('[filing-deadlines] period end missing or invalid');
  const m = Object.hasOwn(HOME, market) ? HOME[market] : null, rule = m && Object.hasOwn(m, kind) && kind !== 'source' ? m[kind] : null;
  if (!rule) return { date: null, source: null, shifted: false, reason: 'rule-not-verified' };
  return { date: rule.months ? addMonths(periodEnd, rule.months) : addDays(periodEnd, rule.days), source: m.source, shifted: false, reason: null };
}

module.exports = { isBusinessDay, rollForward, filerCategory, filingDeadline, homeMarketDeadline };
