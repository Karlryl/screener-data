'use strict';
/**
 * lib/sec-registrant-history.js: whether the past figures under a CIK can belong to another business (W17, shadow).
 *
 * In a reverse acquisition the registrant takes the name of the firm that took it over in accounting terms, while its filed
 * quarters are still those of the old business (Supernus, Inc., CIK 1625297, was Indivior until 2 November 2026). SEC's own lists
 * show the pattern: a change of name with an 8-K of item 2.01 (acquisition completed) or 5.01 (change in control) close to it.
 * The same holds for a successor registrant whose only reports are from before it took over (PBT Land & Minerals, CIK 2142855).
 * Such a firm stays out of the official figures until someone has read the filing that names the accounting acquirer.
 */
const DAY = 86400000;
const SINCE = '2024-10-01';   // the eight quarters shown on the data day reach back no further
const NEAR_DAYS = 45;
const EVENT = /\b(2\.01|5\.01)\b/;
const FILING = /^https:\/\/www\.sec\.gov\/(Archives\/edgar\/data|ix\?doc=\/Archives\/edgar\/data)\/\S+$/;
const dist = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;

/** Whether an entry lifts a change: it must name the filing and the accounting acquirer, say whose figures the CIK carries, and reach the change. */
function lifts(entry, change) {
  return !!entry && FILING.test(entry.filing || '') && typeof entry.accountingAcquirer === 'string' && entry.accountingAcquirer.trim() !== ''
    && entry.registrantHistoryIsAcquirers === true && /^\d{4}-\d{2}-\d{2}$/.test(entry.through || '') && change.until <= entry.through;
}

/**
 * Reads the changes of name of one filer and the events next to them, as known on the data day.
 * @param {object|null} submissions SEC submissions file of the CIK (formerNames, filings.recent).
 * @param {{asOf: string, cleared?: Object<string, object>}} options Data day and the entries of configs/sec-registrant-cleared.json by CIK.
 * @returns {{unclear: boolean, reason: (string|null), changes: object[]}} unclear: keep every figure of this CIK out.
 */
function registrantHistory(submissions, { asOf, cleared = {} } = {}) {
  if (typeof asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error('[sec-registrant] data day missing or invalid');
  const r = submissions?.filings?.recent;
  if (!Array.isArray(r?.form) || !Array.isArray(r.items) || !Array.isArray(submissions.formerNames)) return { unclear: true, reason: 'no-filing-list', changes: [] };
  const known = r.form.map((form, i) => ({ form, filed: r.filingDate[i], day: r.reportDate[i] || r.filingDate[i], items: r.items[i] || '', accn: r.accessionNumber[i], document: r.primaryDocument?.[i] || '' })).filter((x) => x.filed <= asOf);
  const reaches = submissions.filings.files?.length ? known.map((x) => x.filed).sort()[0] || asOf : '0000-00-00';
  const changes = [];
  for (const n of submissions.formerNames) {
    const until = (n.to || '').slice(0, 10);
    if (!until || until < SINCE || until > asOf) continue;
    const events = known.filter((x) => x.form.startsWith('8-K') && EVENT.test(x.items) && dist(x.day, until) <= NEAR_DAYS).map(({ day, items, accn, document }) => ({ day, items, accn, document }));
    const listTooShort = dist(reaches, '1970-01-01') > 0 && reaches > new Date(Date.parse(until) - NEAR_DAYS * DAY).toISOString().slice(0, 10);
    if (events.length || listTooShort) changes.push({ from: n.name, until, events, ...(listTooShort && { listTooShort }) });
  }
  // A new registrant that took over an older one (8-K12B) but whose own reports all end before that day: they are those of the empty shell.
  const periodic = known.filter((x) => /^10-[QK]/.test(x.form)), taken = known.find((x) => x.form.startsWith('8-K12') && EVENT.test(x.items) && x.day >= SINCE);
  if (taken && !submissions.filings.files?.length && periodic.length && periodic.every((x) => x.filed >= SINCE && x.day < taken.day)) changes.push({ from: null, until: taken.day, events: [{ day: taken.day, items: taken.items, accn: taken.accn, document: taken.document }], shell: true });
  const entry = cleared[String(submissions.cik || '').padStart(10, '0')], open = changes.filter((c) => !lifts(entry, c));
  return { unclear: open.length > 0, reason: open.length ? (open.every((c) => c.shell) ? 'successor-whose-reports-are-the-shells' : open.some((c) => c.events.length) ? 'name-change-with-acquisition-or-change-in-control' : 'filing-list-too-short') : null, changes };
}

module.exports = { registrantHistory };
