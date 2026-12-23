'use strict';
/**
 * lib/sec-business-exits.js: whether the newest report of a US firm still covers a business that has left it (W17).
 *
 * Corteva reported 2,458 million USD for the quarter to 2026-09-30, with the seed business it spun off one day later. The figure is right as
 * filed and does not describe the company one can buy. A firm reports a completed purchase or sale in an 8-K with item 2.01. A purchase stops
 * nothing (lib/sec-deal-direction.js reads which of the two it was); any other deal empties the firm, whether or not somebody has read it. The
 * block ends by itself with the first report whose period begins on or after that day, or that shows discontinued operations its predecessor
 * did not. configs/sec-business-exits.json holds what a reader found; a row can only lift a block earlier or name the day. Rules: docs/w17/letzte-meldung.md.
 */
const LEFT = 'business-left-after-the-report', DEAL_NOT_READ = 'deal-not-read-yet';
const KINDS = Object.freeze({ exit: true, discontinued: true, purchase: false, other: false }); // whether the row names the day something left
const FILING = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/(\d+)\/(\d{10})(\d{2})(\d{6})\/[\w.-]+$/;
const MAX_QUOTE = 250;
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const DISCONTINUED = /^(IncomeLossFromDiscontinuedOperations(NetOfTax|NetOfTaxAttributableToReportingEntity|BeforeIncomeTax)|DisposalGroupIncludingDiscontinuedOperationRevenue)$/;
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

/** The reports of a firm known on the data day, newest first, with the first day of their period: the day after the report before (after the year before for a 10-K). */
function reportsOf(known) {
  const list = known.filter((x) => /^10-[QK]T?$/.test(x.form) && x.end).sort((a, b) => (a.end < b.end ? 1 : -1));
  return list.map((x) => {
    const year = x.form === '10-K', [least, most, usual] = year ? [300, 380, 365] : [45, 125, 91], before = list.find((y) => apart(y.end, x.end) > least && (!year || y.form === '10-K'));
    return { ...x, start: before && apart(before.end, x.end) < most ? plus(before.end, 1) : plus(x.end, 1 - usual) };
  });
}

/**
 * Whether the figures of the newest report hold a business that has left, or may hold one, as known on the data day.
 * The day of an 8-K is the one on its cover, for a cover that lies more than 20 days back its filing day. A correction (8-K/A) of a listed 8-K with
 * the same cover day says nothing new. Only a report itself ends the block, not a correction: its cover can carry a wrong date.
 * @param {object} subs SEC submissions file of the CIK. @param {string} asOf Data day. @param {Map<string, object[]>} table Result of exitTable, with what the texts say (withTexts).
 * @returns {{reason: (string|null), unread: string[], since: (string|null)}} Why the firm stays empty, or null; unread: accession numbers of the 8-Ks a
 *   reader could lift the block with; since: the first day of the deals that block.
 */
function businessExit(subs, asOf, table) {
  const r = subs?.filings?.recent, rows = table.get(cikOf(subs)) || [], no = { reason: null, unread: [], since: null };
  if (!Array.isArray(r?.form)) return no;
  const known = r.form.map((form, i) => ({ form, filed: r.filingDate[i], end: r.reportDate[i], items: r.items?.[i] || '', accn: r.accessionNumber[i] })).filter((x) => x.filed <= asOf);
  const reports = reportsOf(known), covered = (day) => reports.some((x) => x.start >= day);
  if (!reports.length) return no;
  const left = rows.filter((x) => x.kind === 'exit' && x.left <= asOf && !covered(x.left)).map((x) => x.left).sort();
  if (left.length) return { reason: LEFT, unread: [], since: left[0] };
  const read = new Set(rows.map((x) => x.accn)), deals = known.filter((x) => x.form.startsWith('8-K') && /\b2\.01\b/.test(x.items)).map((x) => ({ ...x, day: x.end && x.end <= x.filed && apart(x.end, x.filed) <= 20 ? x.end : x.filed }));
  const open = deals.filter((x) => !read.has(x.accn) && !covered(x.day) && !(x.form === '8-K/A' && deals.some((y) => y.form === '8-K' && y.end === x.end)));
  return open.length ? { reason: DEAL_NOT_READ, unread: open.map((x) => x.accn), since: open.map((x) => x.day).sort()[0] } : no;
}

/**
 * Whether the newest report itself shows that the business is out of its figures: it was filed after the deal and names discontinued operations
 * for its period, and the last report before the deal named none. A firm that had some before stays blocked: they may belong to another business.
 * @param {object} subs SEC submissions file of the CIK. @param {object|null} facts companyfacts. @param {string} asOf Data day. @param {string|null} since First day of the deals that block.
 * @returns {boolean} false without facts.
 */
function shownAsDiscontinued(subs, facts, asOf, since) {
  const r = subs?.filings?.recent, own = new Set();
  if (!since || !Array.isArray(r?.form)) return false;
  const reports = reportsOf(r.form.map((form, i) => ({ form, filed: r.filingDate[i], end: r.reportDate[i], accn: r.accessionNumber[i] })).filter((x) => x.filed <= asOf));
  const now = reports[0], before = reports.find((x) => x.filed < since);
  if (!now || !before || now.filed < since) return false;
  for (const [name, node] of Object.entries(facts?.facts?.['us-gaap'] || {})) if (DISCONTINUED.test(name)) for (const u of Object.values(node.units || {}).flat()) if (u.val) for (const x of [now, before]) if (u.accn === x.accn && u.end === x.end) own.add(x.accn);
  return own.has(now.accn) && !own.has(before.accn);
}

/**
 * The table with the 8-Ks whose text settles that nothing left the firm (a purchase, or no deal at all); what a reader entered stands.
 * @param {Map<string, object[]>} table Result of exitTable. @param {string} cik Ten digits. @param {Object<string, string>} texts Result of dealKind by accession number.
 * @returns {Map<string, object[]>} The same table when there is nothing to add.
 */
function withTexts(table, cik, texts) {
  const rows = table.get(cik) || [], more = Object.keys(texts).filter((a) => ['purchase', 'no-deal'].includes(texts[a]) && !rows.some((x) => x.accn === a));
  return more.length ? new Map(table).set(cik, [...rows, ...more.map((accn) => ({ accn, kind: texts[accn] === 'purchase' ? 'purchase' : 'other', left: null }))]) : table;
}

/**
 * Short form of what the table says about a firm, kept beside its row: when it differs, the firm is looked at again in the next run.
 * @param {string} cik Ten digits. @param {Map<string, object[]>} table Result of exitTable. @returns {string|undefined} undefined when the table does not name the firm.
 */
function tableMark(cik, table) {
  return table.get(cik)?.map((x) => x.accn + ' ' + x.kind + (x.left ? ' ' + x.left : '')).join(', ');
}

module.exports = { exitTable, businessExit, shownAsDiscontinued, withTexts, tableMark, LEFT, DEAL_NOT_READ };
