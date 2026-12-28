'use strict';
/**
 * lib/report-dates.js: per report period three separate dates from a SEC submissions file (W17 step 2, shadow).
 *
 * earningsReleaseDate is the issuer's own results announcement (8-K item 2.02, its event date), regulatoryFilingDate the day
 * the 10-Q, 10-K, 20-F or 40-F reached the SEC, filingDeadline the statutory last day. None is ever filled from another:
 * what cannot be proven stays null with a reason. Pure: no file, no network, no clock.
 */
const { filingDeadline, rollForward } = require('./filing-deadlines.js');

const DAY = 86400000;
const utc = (s) => Date.parse(s + 'T00:00:00Z');
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const days = (a, b) => Math.round((utc(b) - utc(a)) / DAY);
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const PERIODIC = /^(10-Q|10-K|20-F|40-F|10-QT|10-KT)$/;
const SAME_PERIOD = 20;    // two period ends this close are one period (52/53 week years move by a week)
const EARLY_SHARE = 0.5;   // a release after less than half the firm's usual wait, with the report still far off, may be a pre-announcement
const EARLY_GAP = 14;      // "far off": more days than this between the release and the periodic filing

const link = (cik, accn, doc) => 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/' + (doc || accn + '-index.htm');

/** The recent filing list as rows, only what was filed up to the data day. */
function filings(submissions, asOf) {
  const r = submissions?.filings?.recent;
  if (!Array.isArray(r?.form) || !Array.isArray(r.filingDate) || !Array.isArray(r.reportDate) || !Array.isArray(r.items)) return null;
  return r.form.map((form, i) => ({ form, filed: r.filingDate[i], period: r.reportDate[i] || null, accn: r.accessionNumber[i],
    acceptedAt: r.acceptanceDateTime?.[i] || null, items: String(r.items[i] || '').split(',').map((x) => x.trim()), document: r.primaryDocument?.[i] || '' }))
    .filter((x) => isDay(x.filed) && x.filed <= asOf);
}

/** One entry per reported period: the first filing of it, later filings and amendments beside it. */
function periods(list) {
  const out = [];
  for (const f of list.filter((x) => PERIODIC.test(x.form) && isDay(x.period)).sort((a, b) => (a.filed < b.filed ? -1 : a.filed > b.filed ? 1 : 0))) {
    const same = out.find((p) => Math.abs(days(p.periodEnd, f.period)) <= SAME_PERIOD);
    if (same) same.later.push({ form: f.form, filed: f.filed, accn: f.accn });
    else out.push({ periodEnd: f.period, first: f, later: [], amendments: [] });
  }
  for (const a of list.filter((x) => x.form.endsWith('/A') && PERIODIC.test(x.form.slice(0, -2)) && isDay(x.period))) {
    const p = out.find((q) => Math.abs(days(q.periodEnd, a.period)) <= SAME_PERIOD);
    if (p) p.amendments.push({ form: a.form, filed: a.filed, accn: a.accn });
  }
  return out.sort((a, b) => (a.periodEnd > b.periodEnd ? -1 : 1));
}

/** The results announcement of a period, or why it is not proven. */
function release(list, p, cik) {
  const none = (reason, candidates) => ({ date: null, source: null, periodEnd: p.periodEnd, reason, ...(candidates && { candidates }) });
  if (p.first.form === '20-F' || p.first.form === '40-F') return none('foreign-issuer-6-K-does-not-prove-a-results-release');
  const found = list.filter((x) => x.form === '8-K' && x.items.includes('2.02') && isDay(x.period) && x.period > p.periodEnd && x.period <= p.first.filed);
  if (!found.length) return none('no-8-K-item-2.02-between-period-end-and-filing');
  const dates = [...new Set(found.map((x) => x.period))];
  if (dates.length > 1) return none('several-8-K-item-2.02', dates.sort());
  // The event date of an 8-K is that of its earliest event. It is the release day only if the filing followed at once, or if
  // nothing else in it could be older than the results (four business days are at most six calendar days).
  const only = found.find((x) => days(x.period, x.filed) <= 6 && x.items.every((i) => i === '2.02' || i === '9.01'));
  const f = found.find((x) => days(x.period, x.filed) <= 0) || only;
  if (!f) return none('event-date-not-provably-the-release-day', dates);
  return { date: f.period, periodEnd: p.periodEnd, reason: null,
    source: { form: '8-K', item: '2.02', accn: f.accn, filed: f.filed, url: link(cik, f.accn) } };
}

/**
 * A single announcement can still be a pre-announcement (preliminary figures weeks before the report). Without the text that
 * is not provable either way, so one that comes unusually early for this firm, with the report far off, is withheld.
 */
function withholdEarly(rows) {
  const lags = rows.map((r) => r.earningsReleaseDate.date && days(r.periodEnd, r.earningsReleaseDate.date)).filter(Number.isFinite).sort((a, b) => a - b);
  if (lags.length < 3) return;
  const usual = lags[Math.floor(lags.length / 2)];
  for (const r of rows) {
    const e = r.earningsReleaseDate;
    if (e.date && days(r.periodEnd, e.date) < usual * EARLY_SHARE && days(e.date, r.regulatoryFilingDate.date) > EARLY_GAP) {
      r.earningsReleaseDate = { date: null, source: null, periodEnd: r.periodEnd, reason: 'possible-pre-announcement', candidates: [e.date] };
    }
  }
}

/** The period end that follows the newest filed one, taken from the same step a year before (16-week quarters included). */
function nextPeriodEnd(ends) {
  const newest = ends[0], monthEnd = (s) => iso(utc(s) + DAY).slice(8) === '01';
  const before = ends.filter((e) => days(e, newest) > 0 && days(e, newest) <= 345).pop(); // oldest end inside the last year but one step
  const yearOn = before && (monthEnd(before) ? iso(Date.UTC(Number(before.slice(0, 4)) + 1, Number(before.slice(5, 7)), 0)) : iso(utc(before) + 364 * DAY));
  // Less than 60 days on is no quarter: the firm has moved its fiscal year since.
  if (yearOn && days(newest, yearOn) >= 60 && days(newest, yearOn) <= 140) return yearOn;
  return monthEnd(newest) ? iso(Date.UTC(Number(newest.slice(0, 4)), Number(newest.slice(5, 7)) + 3, 0)) : iso(utc(newest) + 91 * DAY);
}

/**
 * The next report that is due: its expected period end, its form and its deadline, and whether that day has passed.
 * The period end is derived, not filed, so it is marked as expected.
 */
function nextDue(list, all, category, asOf) {
  const domestic = all.filter((p) => /^10-[QK]T?$/.test(p.first.form));
  const newest = all[0];
  if (!newest) return null;
  const annual = all.find((p) => /^(10-KT?|20-F|40-F)$/.test(p.first.form)); // a transition report ends a fiscal year too
  let periodEnd, form;
  if (/^(20-F|40-F)$/.test(newest.first.form)) {
    form = newest.first.form; periodEnd = iso(Date.UTC(Number(newest.periodEnd.slice(0, 4)) + 1, Number(newest.periodEnd.slice(5, 7)), 0));
  } else {
    if (!domestic.length || newest.first.form === '10-QT') return { periodEnd: null, form: null, deadline: null, overdue: null, reason: 'transition-report' };
    periodEnd = nextPeriodEnd(domestic.map((p) => p.periodEnd));
    const toYearEnd = annual ? days(annual.periodEnd, periodEnd) % 365 : null;
    form = annual && (toYearEnd <= SAME_PERIOD || toYearEnd >= 365 - SAME_PERIOD) && days(annual.periodEnd, periodEnd) > SAME_PERIOD ? '10-K' : '10-Q';
  }
  const deadline = filingDeadline({ form, periodEnd, category });
  const nt = list.filter((x) => x.form === 'NT ' + form && (isDay(x.period) ? Math.abs(days(x.period, periodEnd)) <= SAME_PERIOD : x.filed > periodEnd))
    .sort((a, b) => (a.filed < b.filed ? -1 : 1))[0] || null;
  // Form 12b-25 is due one business day after the deadline; only then does the extension hold.
  const inTime = !!(nt && deadline.date && nt.filed <= rollForward(iso(utc(deadline.date) + DAY)));
  const lastDay = inTime ? deadline.extendedDate : deadline.date;
  return { periodEnd, expected: true, form, deadline, notice: nt && { form: nt.form, filed: nt.filed, accn: nt.accn, inTime },
    overdue: lastDay ? lastDay < asOf : null, lastDay, reason: deadline.reason };
}

/**
 * The three dates of every reported period of one registrant, newest first, and the next report due.
 * @param {object} submissions SEC submissions file (cik, category, filings.recent).
 * @param {{asOf: string}} options Data day; nothing filed later is seen.
 * @returns {{status: string, category: (string|null), periods: object[], next: (object|null), deregistration: (object|null),
 *   unmatchedResults: string[]}} status 'ok', 'no-filing-list' or 'no-periodic-report'. unmatchedResults: event dates of
 *   results announcements after the newest report was filed; their period has no filed report yet.
 */
function reportDates(submissions, { asOf } = {}) {
  if (!isDay(asOf)) throw new Error('[report-dates] data day missing or invalid');
  const list = filings(submissions, asOf), category = submissions?.category || null;
  const empty = (status) => ({ status, category, periods: [], next: null, deregistration: null, unmatchedResults: [] });
  if (!list) return empty('no-filing-list');
  const all = periods(list);
  if (!all.length) return empty('no-periodic-report');
  const complete = !submissions.filings.files?.length;
  const rows = all.map((p, i) => {
    const f = p.first, firstReport = complete && i === all.length - 1;
    const d = filingDeadline({ form: f.form, periodEnd: p.periodEnd, category, firstReport });
    return {
      periodEnd: p.periodEnd,
      earningsReleaseDate: release(list, p, submissions.cik),
      regulatoryFilingDate: { date: f.filed, periodEnd: p.periodEnd, reason: null,
        source: { form: f.form, accn: f.accn, acceptedAt: f.acceptedAt, url: link(submissions.cik, f.accn) } },
      filingDeadline: { date: d.date, extendedDate: d.extendedDate, latestDate: d.latestDate, periodEnd: p.periodEnd, source: d.source, basis: d.basis, reason: d.reason },
      laterFilings: p.later, amendments: p.amendments,
    };
  });
  withholdEarly(rows);
  const newestFiled = rows[0].regulatoryFilingDate.date;
  // A Form 15 (end of registration) after the newest report means no further report may be due.
  const gone = list.filter((x) => /^15(-12[BG]|-15D|F)/.test(x.form) && x.filed > newestFiled).sort((a, b) => (a.filed < b.filed ? -1 : 1))[0];
  return { status: 'ok', category, periods: rows, next: nextDue(list, all, category, asOf),
    deregistration: gone ? { form: gone.form, filed: gone.filed, accn: gone.accn } : null,
    unmatchedResults: [...new Set(list.filter((x) => x.form === '8-K' && x.items.includes('2.02') && isDay(x.period) && x.period > newestFiled).map((x) => x.period))].sort() };
}

module.exports = { reportDates };
