'use strict';
/**
 * lib/official-period.js: was the newest filed report read, is the next one overdue, does a year-ago period exist (W17 b3, shadow).
 *
 * Reads what the caller hands in: one listing of scripts/report-dates-report.js (SEC filing list) and one firm of the official
 * statement reader. Writes nothing; no file, no network, no clock. "Overdue", "our fetch failed" and "a newer report lies there
 * unread" are three different answers and never replace each other.
 */
const DAY = 86400000;
const SAME_PERIOD = 20;       // two period ends this close are one period, as in lib/report-dates.js
const PERIODIC = /^(10-Q|10-K|20-F|40-F|10-QT|10-KT)$/;
const FOREIGN = /^(20-F|40-F)(\/A)?$/;
const ANNUAL = /^(10-K|10-KT|20-F|40-F)(\/A)?$/;
const WITHHELD = /^(withdrawn-by-issuer|several-currencies-in-one-filing)$/;   // the reader saw the report and gives no figure
const FIRST_REPORT = 'first-10-Q-follows-the-registration-date';               // set by lib/report-dates.js only on a complete filing list
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toJSON()?.slice(0, 10) === s;
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const near = (a, b) => isDay(a) && isDay(b) && Math.abs(days(a, b)) <= SAME_PERIOD;

/** Why the filing list cannot speak for the data day, or null. */
function fetchGap(dates, fetchedAt, asOf) {
  if (!dates || dates.status === 'no-filing-list') return 'no-filing-list';
  const day = typeof fetchedAt === 'string' ? fetchedAt.slice(0, 10) : null;
  if (!isDay(day)) return 'fetch-day-unknown';
  return day < asOf ? 'filing-list-older-than-data-day' : null;
}

/** Whether the next report is late. True only if the list was fetched after the last legal day and reaches the data day. */
function dueState(dates, gap, asOf) {
  const next = dates?.next || null;
  const due = { overdue: null, lastDay: next?.lastDay || null, periodEnd: next?.periodEnd || null, form: next?.form || null,
    notice: next?.notice || null, reason: null };
  if (gap) due.reason = gap;
  else if (dates.deregistration !== null) due.reason = dates.deregistration ? 'registration-ended' : 'deregistration-not-checked';
  else if (!next) due.reason = 'next-report-unknown';
  else if (!isDay(next.lastDay)) due.reason = next.reason || 'deadline-not-proven';
  else due.overdue = asOf > next.lastDay;
  return due;
}

/** Every version of the reports in the list, amendments included, or null when a row cannot be read. */
function versions(dates) {
  const out = [];
  for (const p of dates.periods) {
    const first = p.regulatoryFilingDate, own = { form: first?.source?.form, filed: first?.date, accn: first?.source?.accn };
    if (!isDay(p.periodEnd) || !PERIODIC.test(own.form || '')) return null;
    for (const f of [own, ...(p.laterFilings || []), ...(p.amendments || [])]) {
      if (!isDay(f.filed) || !f.accn || !f.form) return null;
      out.push({ periodEnd: p.periodEnd, form: f.form, filed: f.filed, accn: f.accn });
    }
  }
  // 6-K half-year reports, once a piece supplies them; the SEC filing list does not mark which 6-K is one.
  for (const f of dates.interims?.reports || []) {
    if (!isDay(f.periodEnd) || !isDay(f.filed) || !f.accn || f.form !== '6-K') return null;
    out.push({ periodEnd: f.periodEnd, form: f.form, filed: f.filed, accn: f.accn });
  }
  return out;
}

/**
 * Judge whether the newest report filed by the data day is the one that was read, and separately whether the next one is overdue.
 * @param {object|null} dates One entry of dates/listings.json (status, periods, next, deregistration); optional
 *   interims { complete: boolean, reports: [{ periodEnd, filed, form: '6-K', accn }] } for foreign filers.
 * @param {object|null} statements The firm in statements.ndjson.gz (status, asOf, newest { end, form, filed, accn }).
 * @param {{asOf: string, fetchedAt: (string|null)}} options Data day and the day the filing list was fetched.
 * @returns {{state: ('read'|'newer-report-unread'|'fetch-failed'|'no-report'|'unclear'), periodEnd: (string|null), accn: (string|null),
 *   form: (string|null), filed: (string|null), reason: (string|null), due: {overdue: (boolean|null), lastDay: (string|null),
 *   periodEnd: (string|null), form: (string|null), notice: (object|null), reason: (string|null)}}} The report judged is the newest
 *   filed one, read or not.
 */
function periodState(dates, statements, { asOf, fetchedAt } = {}) {
  if (!isDay(asOf)) throw new Error('[official-period] data day missing or invalid');
  const gap = fetchGap(dates, fetchedAt, asOf), due = dueState(dates, gap, asOf);
  const result = (state, reason, f = null) => ({ state, periodEnd: f?.periodEnd || null, accn: f?.accn || null, form: f?.form || null,
    filed: f?.filed || null, reason, due });
  if (gap) return result('fetch-failed', gap);
  if (dates.status === 'changed-registrant') return result('unclear', 'registrant-history-unclear');
  if (dates.status === 'no-periodic-report') return result('no-report', 'no-periodic-report');
  if (dates.status !== 'ok' || !Array.isArray(dates.periods)) return result('unclear', 'filing-list-status:' + dates.status);
  const all = versions(dates);
  if (!all) return result('unclear', 'filing-list-row-not-readable');
  // The last version filed counts; of two filed on one day the one listed later, which is the amendment.
  const newest = all.filter((f) => f.filed <= asOf).reduce((a, f) => (!a || f.periodEnd > a.periodEnd || (f.periodEnd === a.periodEnd && f.filed >= a.filed) ? f : a), null);
  if (!newest) return result('no-report', 'no-report-filed-by-the-data-day');

  if (!statements) return result('newer-report-unread', 'newest-report-not-read:no-statement-data', newest);
  if (statements.asOf !== asOf) return result('unclear', 'statements-of-another-data-day', newest);
  if (statements.status === 'registrant-history-unclear') return result('unclear', 'registrant-history-unclear', newest);
  if (WITHHELD.test(statements.status)) return result('unclear', 'statements-withheld:' + statements.status, newest);
  const read = statements.newest;
  if (statements.status !== 'ok' || !read?.accn) return result('newer-report-unread', 'newest-report-not-read:' + statements.status, newest);
  if (read.accn !== newest.accn) {
    const amended = newest.form.endsWith('/A') && near(read.end, newest.periodEnd);
    return result('newer-report-unread', (amended ? 'amendment-not-read:' : 'newer-report-filed:') + newest.form, newest);
  }
  if (!near(read.end, newest.periodEnd) || read.filed !== newest.filed) return result('unclear', 'read-report-contradicts-filing-list', newest);
  if (FOREIGN.test(newest.form) && dates.interims?.complete !== true) return result('unclear', 'half-year-reports-on-6-K-not-listed', newest);
  // The end stands in the statements; the list repeats the cover, which can be some days off (Aecom: 2 October for a year to 30 September).
  return result('read', null, { ...newest, periodEnd: read.end });
}

/**
 * Whether the period a year before the judged one is there, was never reported, or is only missing in our data.
 * @param {object} dates One entry of dates/listings.json.
 * @param {object|null} statements The firm in statements.ndjson.gz (quarters, optional halfYears).
 * @param {{periodEnd: (string|null)}} period Result of periodState().
 * @returns {{status: ('present'|'did-not-report'|'not-loaded'|'empty'|'unclear'), reason: (string|null), target: (string|null),
 *   periodEnd: (string|null), accn: (string|null)}} did-not-report only if the filing list proves it.
 */
function yearAgoState(dates, statements, period) {
  const end = period?.periodEnd, target = isDay(end) ? new Date(Date.parse(end) - 365 * DAY).toJSON().slice(0, 10) : null;
  const say = (status, reason, x) => ({ status, reason, target, periodEnd: x?.periodEnd || x?.end || null, accn: x?.accn || null });
  if (!target) return say('unclear', 'no-judged-period');
  const half = !statements?.quarters?.some((q) => q.end === end) && statements?.halfYears?.some((h) => h.end === end);
  const row = (half ? statements.halfYears : statements?.quarters || []).find((q) => near(q.end, target));
  if (Number.isFinite(row?.revenue?.value)) return say('present', null, { end: row.end, accn: row.revenue.accn });
  const interims = (dates?.interims?.reports || []).map((f) => ({ periodEnd: f.periodEnd, regulatoryFilingDate: { source: { accn: f.accn } } }));
  const listed = [...(Array.isArray(dates?.periods) ? dates.periods : []), ...interims].filter((p) => isDay(p.periodEnd)).sort((a, b) => (a.periodEnd < b.periodEnd ? -1 : 1));
  const filed = listed.find((p) => near(p.periodEnd, target));
  // The reader saw the period and refuses its figure: neither missing nor never reported.
  if (row && !/^(no-filing-for-this-quarter|filing-not-in-companyfacts|statement-not-read)$/.test(row.revenue?.reason || 'statement-not-read')) {
    return say('empty', row.revenue.reason, row);
  }
  if (filed) return say('not-loaded', 'year-ago-report-filed-but-not-in-our-data', { periodEnd: filed.periodEnd, accn: filed.regulatoryFilingDate?.source?.accn });
  // Half-year reports stand on 6-K, which the plain filing list does not show: their absence there proves nothing.
  if (half && dates.interims?.complete !== true) return say('unclear', 'half-year-reports-on-6-K-not-listed');
  const oldest = listed[0];
  if (oldest && oldest.periodEnd < target) return say('did-not-report', 'filing-list-has-no-report-for-the-year-ago-period');
  if (oldest?.filingDeadline?.reason === FIRST_REPORT) return say('did-not-report', 'first-report-is-later-than-the-year-ago-period', { periodEnd: oldest.periodEnd, accn: oldest.regulatoryFilingDate?.source?.accn });
  return say('unclear', 'filing-list-does-not-reach-the-year-ago-period');
}

/**
 * Accession numbers of the newest annual report filed by the data day, its later versions and amendments included.
 * @param {object} dates One entry of dates/listings.json.
 * @param {string} asOf Data day.
 * @returns {string[]} Empty when the list holds no annual report or cannot be read.
 */
function newestAnnualReport(dates, asOf) {
  const all = (Array.isArray(dates?.periods) && versions(dates) || []).filter((f) => ANNUAL.test(f.form) && f.filed <= asOf);
  const end = all.reduce((a, f) => (f.periodEnd > a ? f.periodEnd : a), '');
  return all.filter((f) => f.periodEnd === end).map((f) => f.accn);
}

/**
 * Amendments of older needed quarters that no figure of the quarter comes from. The judged period itself is decided by periodState().
 * @param {object} dates One entry of dates/listings.json.
 * @param {object[]} rows Rows of neededPeriods().
 * @param {{periodEnd: (string|null)}} period Result of periodState().
 * @param {string} asOf Data day.
 * @returns {Array<{periodEnd: string, form: string, filed: string, accn: string}>} periodEnd is the end in the filing list.
 */
function unreadAmendments(dates, rows, period, asOf) {
  const all = Array.isArray(dates?.periods) && versions(dates) || [];
  return all.filter((f) => f.form.endsWith('/A') && f.filed <= asOf && !near(f.periodEnd, period.periodEnd)
    && rows.some((q) => near(q.end, f.periodEnd) && !JSON.stringify(q).includes(f.accn)));
}

module.exports = { periodState, yearAgoState, newestAnnualReport, unreadAmendments };
