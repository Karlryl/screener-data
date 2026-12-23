'use strict';
/**
 * lib/sec-business-exits.js: whether the newest report of a US firm still covers a business that has left it (W17).
 *
 * Corteva reported 2,458 million USD for the quarter to 2026-09-30, with the seed business it spun off one day later. The figure is right as
 * filed and does not describe the company one can buy. A firm reports a completed purchase or sale in an 8-K with item 2.01; the item does not
 * say which of the two it was, so configs/sec-business-exits.json holds what a reader found in each. A deal nobody has read empties the firm too.
 * Both end by themselves with the first report whose period ends on or after that day. Rules and gaps: docs/w17/letzte-meldung.md.
 */
const LEFT = 'business-left-after-the-report', DEAL_NOT_READ = 'deal-not-read-yet';
const KINDS = Object.freeze({ exit: true, discontinued: true, purchase: false, other: false }); // whether the row names the day something left
const FILING = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/(\d+)\/(\d{10})(\d{2})(\d{6})\/[\w.-]+$/;
const MAX_QUOTE = 250;
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const isText = (s, max) => typeof s === 'string' && s.trim() !== '' && s.length <= max;

/** What is wrong with one row of the table, or null. */
function rowError(r, cik) {
  const link = FILING.exec(r?.filing || '');
  if (!Object.hasOwn(KINDS, r?.kind || '')) return 'kind';
  if (!link || Number(link[1]) !== Number(cik)) return 'filing: no address of an 8-K of this CIK at sec.gov';
  if (!isText(r.what, 200) || !isText(r.quote, MAX_QUOTE) || !isText(r.reader, 60)) return 'what, quote or reader';
  if (!isDay(r.read)) return 'read: no day YYYY-MM-DD';
  // Only what has left is entered, so the day lies before the reading.
  if (KINDS[r.kind] ? !isDay(r.left) || r.left > r.read : r.left !== undefined) return 'left: a day YYYY-MM-DD up to the day of reading for exit and discontinued, none for the others';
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
 * Whether the newest report of a firm still covers a business that has left, as known on the data day.
 * An 8-K counts by its filing day: the day on its cover can lie before the end of the quarter (Corteva: 2026-09-29, the seed business left on 10-01).
 * Only a report itself ends the block, not a correction: its cover can carry a wrong date.
 * @param {object} subs SEC submissions file of the CIK. @param {string} asOf Data day. @param {Map<string, object[]>} table Result of exitTable.
 * @returns {{reason: (string|null), unread: string[]}} Why the firm stays empty, or null; unread: accession numbers of the 8-Ks somebody has to read.
 */
function businessExit(subs, asOf, table) {
  const r = subs?.filings?.recent, rows = table.get(String(subs?.cik || '').padStart(10, '0')) || [], no = { reason: null, unread: [] };
  if (!Array.isArray(r?.form)) return no;
  const known = r.form.map((form, i) => ({ form, filed: r.filingDate[i], end: r.reportDate[i], items: r.items?.[i] || '', accn: r.accessionNumber[i] })).filter((x) => x.filed <= asOf);
  const end = known.filter((x) => /^10-[QK]T?$/.test(x.form) && x.end).map((x) => x.end).sort().pop();
  if (!end) return no;
  if (rows.some((x) => x.kind === 'exit' && x.left > end && x.left <= asOf)) return { reason: LEFT, unread: [] };
  const read = new Set(rows.map((x) => x.accn)), unread = known.filter((x) => x.form.startsWith('8-K') && /\b2\.01\b/.test(x.items) && x.filed > end && !read.has(x.accn)).map((x) => x.accn);
  return unread.length ? { reason: DEAL_NOT_READ, unread } : no;
}

/**
 * Short form of what the table says about a firm, kept beside its row: when it differs, the firm is looked at again in the next run.
 * @param {string} cik Ten digits. @param {Map<string, object[]>} table Result of exitTable. @returns {string|undefined} undefined when the table does not name the firm.
 */
function tableMark(cik, table) {
  return table.get(cik)?.map((x) => x.accn + ' ' + x.kind + (x.left ? ' ' + x.left : '')).join(', ');
}

module.exports = { exitTable, businessExit, tableMark, LEFT, DEAL_NOT_READ };
