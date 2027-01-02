'use strict';
/**
 * lib/sec-withdrawn-statements.js: periods whose filed statements the issuer has withdrawn (W17, shadow).
 *
 * An 8-K with item 4.02 says that statements already filed can no longer be relied on. From its filing day the periods it names are
 * empty until a later 10-K or 10-Q, amended or not, covers them; from then on only figures filed on or after that day count. SEC's
 * data carry the item but not the periods, so configs/sec-withdrawn-periods.json holds what a reader found in each notice. A notice
 * nobody has read, or one with an incomplete entry, holds back the whole firm. Notices from before HOLD_SINCE that are not in the
 * list have long been followed by new reports: there a figure filed before the notice is dropped, whatever its period, unless a
 * report since then prints the same period again. Two versions that differ stay two versions; an unread notice settles nothing.
 */
const DAY = 86400000, ISO = /^\d{4}-\d{2}-\d{2}$/;
const HOLD_SINCE = '2025-06-01';
const REPORT = /^10-[KQ]T?(\/A)?$/;
const TOL = 10;                                  // a fiscal period end wanders by some days between filings
const LENGTH = { quarter: 80, year: 355 };       // the shortest span a period of this kind surely covers
const day = (d) => Date.parse(d + 'T00:00:00Z') / DAY;
const isDay = (d) => ISO.test(d || '') && Number.isFinite(day(d));

/** Whether an entry can be used: it belongs to this notice, and each period has an end before the notice, a kind and a clearing filing or an explicit null. */
function complete(entry, notice, cik) {
  return !!entry && entry.cik === cik && entry.filed === notice.filed && Array.isArray(entry.periods) && entry.periods.length > 0
    && entry.periods.every((p) => isDay(p.end) && p.end < notice.filed && !!LENGTH[p.kind] && (p.clearedBy === null || /^\d{10}-\d{2}-\d{6}$/.test(p.clearedBy || ''))
      && (p.correctedTotals === undefined || (p.clearedBy !== null && typeof p.correctedTotals === 'string' && /restated|corrected|revised/i.test(p.correctedTotals))));
}

/**
 * Reads the notices of non-reliance of one filer, as known on the data day.
 * @param {object|null} submissions SEC submissions file of the CIK (filings.recent with items).
 * @param {{asOf: string, entries?: Object<string, object>}} options Data day and the entries of configs/sec-withdrawn-periods.json by accession of the notice.
 * @returns {{hold: string|null, rules: Array<object>, notices: Array<{accn: string, filed: string, state: string}>}} hold: why the whole
 *   firm stays empty, or null; rules: what withdrawnBy() reads, with `from` as the first filing day that counts again (null: none yet) and `totalsBy` as the
 *   filing whose printed totals of that day a person has read as the corrected ones although it prints the sheet only in part.
 */
function withdrawnStatements(submissions, { asOf, entries = {} } = {}) {
  if (!isDay(asOf)) throw new Error('[sec-withdrawn] data day missing or invalid');
  const r = submissions?.filings?.recent;
  if (!Array.isArray(r?.form) || !Array.isArray(r.items)) return { hold: 'no-filing-list', rules: [], notices: [] };
  const known = r.form.map((form, i) => ({ form, filed: r.filingDate[i], end: r.reportDate[i], items: r.items[i] || '', accn: r.accessionNumber[i] })).filter((x) => x.filed <= asOf);
  const cik = String(submissions.cik || '').padStart(10, '0'), rules = [], notices = [];
  for (const n of known.filter((x) => x.form.startsWith('8-K') && /\b4\.02\b/.test(x.items))) {
    const entry = entries[n.accn], note = (state) => notices.push({ accn: n.accn, filed: n.filed, state });
    if (!entry && n.filed < HOLD_SINCE) { rules.push({ notice: n.accn, from: n.filed }); note('earlier-filings-dropped'); continue; }
    if (!entry) { note('notice-not-read'); continue; }
    if (!complete(entry, n, cik)) { note('entry-incomplete'); continue; }
    for (const p of entry.periods) {
      const report = known.find((x) => x.accn === p.clearedBy && REPORT.test(x.form) && x.filed >= n.filed && day(x.end) >= day(p.end) - TOL);
      rules.push({ notice: n.accn, end: p.end, kind: p.kind, from: report ? report.filed : null, ...(report && p.correctedTotals && { totalsBy: p.clearedBy }) });
    }
    note(entry.hold ? 'correction-outstanding' : 'read');
  }
  const held = ['notice-not-read', 'entry-incomplete', 'correction-outstanding'].find((s) => notices.some((x) => x.state === s));
  return { hold: held || null, rules, notices };
}

/**
 * Whether a filed figure is withdrawn: filed before the correction, and its span shares days with a named period. A named fiscal
 * year takes the quarters inside it along, because the notice does not say which of them carry the error.
 * @param {{from: string|null, end?: string, kind?: string}} rule One rule of withdrawnStatements().
 * @param {{start?: string, end: string, filed: string}} fact A companyfacts row.
 * @param {Array<object>} [rows] All rows of the same concept, read only for a notice whose periods nobody has listed.
 * @returns {boolean} True when the figure must not be used.
 */
function withdrawnBy(rule, fact, rows = []) {
  if (rule.from !== null && fact.filed >= rule.from) return false;
  if (!rule.end) return !rows.some((f) => f.filed >= rule.from && f.start === fact.start && f.end === fact.end);
  const last = day(rule.end), first = last - LENGTH[rule.kind], end = day(fact.end);
  if (!fact.start) return end <= last + TOL && end > (rule.kind === 'year' ? first + TOL : last - TOL);
  return Math.min(end, last) - Math.max(day(fact.start), first) > TOL;
}

module.exports = { withdrawnStatements, withdrawnBy, HOLD_SINCE };
