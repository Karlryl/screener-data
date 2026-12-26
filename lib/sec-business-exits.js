'use strict';
/**
 * lib/sec-business-exits.js: whether the newest report of a US firm still covers a business that has left it (W17).
 *
 * Corteva reported 2,458 million USD for the quarter to 2026-09-30, with the seed business it spun off one day later. The figure is right as
 * filed and does not describe the company one can buy. A firm reports a completed purchase or sale in an 8-K with item 2.01, the same for both.
 * So each of them empties the firm until somebody has read it; no rule reads the text (three reviews found sentences that got past one). The
 * block ends by itself with the first report whose period is known to begin on or after that day, and comes back with an annual report whose year
 * began before it: only the newest report counts. That a report shows discontinued operations
 * does not end it: they may belong to another business. configs/sec-business-exits.json holds what a reader found, with the day it left. Rules: docs/w17/letzte-meldung.md.
 */
const LEFT = 'business-left-after-the-report', DEAL_NOT_READ = 'deal-not-read-yet', BOUGHT = 'company-was-bought';
const KINDS = Object.freeze({ exit: true, discontinued: true, bought: true, purchase: false, other: false }); // whether the row names the day something left
const FILING = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/(\d+)\/(\d{10})(\d{2})(\d{6})\/[\w.-]+$/;
const MAX_QUOTE = 250;
/** Days no fiscal year exceeds. */
const LONGEST = 380;
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const DAY = 86400000, plus = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10), apart = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const cikOf = (subs) => String(subs?.cik || '').padStart(10, '0');
const isText = (s, max) => typeof s === 'string' && s.trim() !== '' && s.length <= max;

/** What is wrong with one row of the table, or null. */
function rowError(r, cik) {
  const link = FILING.exec(r?.filing || '');
  if (!Object.hasOwn(KINDS, r?.kind || '')) return 'kind';
  if (!link || Number(link[1]) !== Number(cik)) return 'filing: no address of an 8-K of this CIK at sec.gov';
  if (!isText(r.what, 200) || !isText(r.quote, MAX_QUOTE) || !isText(r.reader, 60)) return 'what, quote or reader';
  if (!isDay(r.read)) return 'read: no day YYYY-MM-DD';
  // Only what has left is entered, so the day lies before the reading.
  if (KINDS[r.kind] ? !isDay(r.left) || r.left > r.read : r.left !== undefined) return 'left: a day YYYY-MM-DD up to the day of reading for exit, discontinued and bought, none for the others';
  return null;
}

/**
 * Checks the hand table and makes it ready for use. A wrong row throws: skipped, it would show a figure it was entered to stop.
 * @param {Object<string, object[]>} entries `entries` of configs/sec-business-exits.json.
 * @returns {Map<string, Array<{accn: string, kind: string, left: (string|null)}>>} Rows by CIK.
 */
function exitTable(entries) {
  const table = new Map(), seen = new Set();
  for (const [cik, rows] of Object.entries(entries)) {
    if (!/^\d{10}$/.test(cik)) throw new Error('[sec-business-exits] ' + cik + ': a CIK has ten digits');
    if (!Array.isArray(rows) || !rows.length) throw new Error('[sec-business-exits] ' + cik + ': no rows');
    table.set(cik, rows.map((r, i) => {
      const wrong = rowError(r, cik), accn = !wrong && FILING.exec(r.filing).slice(2).join('-');
      if (wrong || seen.has(accn)) throw new Error('[sec-business-exits] ' + cik + ' row ' + (i + 1) + ': ' + (wrong || 'the same 8-K twice'));
      seen.add(accn);
      return { accn, kind: r.kind, left: r.left || null };
    }));
  }
  return table;
}

/**
 * The reports of a firm known on the data day, newest first, with the first day of their period: the day after the report before (after the year
 * before for a 10-K). Without that report, and for a changed fiscal year, the day is not known (null); a closer guess could end a block too early.
 */
function reportsOf(known) {
  const list = known.filter((x) => /^10-[QK]T?$/.test(x.form) && x.end).sort((a, b) => (a.end < b.end ? 1 : -1));
  return list.map((x) => {
    const year = x.form === '10-K', [least, most] = year ? [300, LONGEST] : [45, 125], before = list.find((y) => apart(y.end, x.end) > least && (!year || y.form === '10-K'));
    return { ...x, start: !x.form.endsWith('T') && before && apart(before.end, x.end) < most ? plus(before.end, 1) : null };
  });
}

/**
 * Whether the figures of the newest report hold a business that has left, or may hold one, as known on the data day.
 * An 8-K nobody has read counts from its filing day: the day on its cover is that of the earliest event it reports, which may lie before the deal.
 * A correction (8-K/A) is read like any other: it can add a sale to a purchase that was read before. Only a report itself ends the block, not a correction: its cover can carry a wrong date.
 * @param {object} subs SEC submissions file of the CIK. @param {string} asOf Data day. @param {Map<string, object[]>} table Result of exitTable.
 * @returns {{reason: (string|null), unread: string[]}} Why the firm stays empty, or null; unread: accession numbers of the 8-Ks somebody has to read, also beside a known exit.
 */
function businessExit(subs, asOf, table) {
  const r = subs?.filings?.recent, rows = table.get(cikOf(subs)) || [], no = { reason: null, unread: [] };
  if (!Array.isArray(r?.form)) return no;
  const known = r.form.map((form, i) => ({ form, filed: r.filingDate[i], end: r.reportDate[i], items: r.items?.[i] || '', accn: r.accessionNumber[i] })).filter((x) => x.filed <= asOf);
  const reports = reportsOf(known);
  if (!reports.length) return no;
  // Where the first day of the newest period is not known, it lies at most a long year before its end (Greif changed its fiscal year; its unread deals are of 2019).
  const from = reports[0].start || plus(reports[0].end, -LONGEST), covered = (day) => from >= day;
  // The firm itself was bought and its share is gone: no report ends that, only the table does (Organon still stands in SEC's ticker list).
  if (rows.some((x) => x.kind === 'bought' && x.left <= asOf)) return { reason: BOUGHT, unread: [] };
  const read = new Set(rows.map((x) => x.accn));
  const open = known.filter((x) => x.form.startsWith('8-K') && /\b2\.01\b/.test(x.items) && !read.has(x.accn) && !covered(x.filed));
  const gone = rows.some((x) => x.kind === 'exit' && x.left <= asOf && !covered(x.left));
  return gone || open.length ? { reason: gone ? LEFT : DEAL_NOT_READ, unread: open.map((x) => x.accn) } : no;
}

/**
 * Short form of what the table says about a firm, kept beside its row: when it differs, the firm is looked at again in the next run.
 * @param {string} cik Ten digits. @param {Map<string, object[]>} table Result of exitTable. @returns {string|undefined} undefined when the table does not name the firm.
 */
function tableMark(cik, table) {
  return table.get(cik)?.map((x) => x.accn + ' ' + x.kind + (x.left ? ' ' + x.left : '')).join(', ');
}

module.exports = { exitTable, businessExit, tableMark, LEFT, DEAL_NOT_READ, BOUGHT };
