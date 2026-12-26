'use strict';
/**
 * lib/jp-edinet-index.js: which EDINET filing holds the newest figures of a Japanese board firm. Pure, no network. W17 Japan, shadow.
 *
 * Firms are joined by the securities code of the official code list only, never by name. How the daily lists show a change (specification 3-1-5 to 3-1-7):
 *  - Withdrawn: the letter of withdrawal has withdrawalStatus "1" and names the withdrawn document as parentDocID, at once. From the next day on the
 *    withdrawn entry has "2" and every other field but docID and parentDocID is null; its corrections go the same way.
 *  - Entry edited by the agency: the original keeps its OLD values and gets docInfoEditStatus "2"; the new values stand in a second record with "1" and the same docID, in the list of the
 *    day of the edit.
 *  - Hidden: "2" on the entry, "1" (hidden) and "3" (shown again) as records of their own.
 * For annual AND half-year reports the list gives the FISCAL YEAR as the period (3-1-2-2, note 3); the half-year itself stands only in the filing.
 */

/** Ordinance on the disclosure of companies. The same firm may file annual reports for a fund under "030": those are not its own figures. */
const ORDINANCE = '010', FUNDS = '030';
const KINDS = { annual: { main: '120', correction: '130' }, 'half-year': { main: '160', correction: '170' } };
const CORRECTIONS = new Set(Object.values(KINDS).map((k) => k.correction));
const TYPES = new Set(Object.values(KINDS).flatMap((k) => [k.main, k.correction]));
/** Listed firms with a code on 26.12.2026: 3,817. Far fewer means a cut download or a changed layout. */
const MIN_CODES = 3000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** @param {string} line One line, fields in double quotes or bare. @returns {string[]} */
function fieldsOf(line) {
  const out = [];
  for (const m of line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^",]*))/g)) out.push(m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]);
  return out;
}

/**
 * The official code list. @param {string} text Decoded EdinetcodeDlInfo.csv: a line with the day, a header, the filers.
 * @returns {Map<string, {edinetCode: string, secCode: string, name: string, nameLocal: string, consolidated: string, industry: string}>} By 5-character securities code.
 * @throws {Error} On a missing column, a code given twice or a list that is too short.
 */
function parseCodeList(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()), head = fieldsOf(lines[1] || '');
  const at = Object.fromEntries(Object.entries({ edinetCode: 'ＥＤＩＮＥＴコード', secCode: '証券コード', name: '提出者名（英字）', nameLocal: '提出者名', consolidated: '連結の有無', industry: '提出者業種' }).map(([k, h]) => [k, head.indexOf(h)]));
  const missing = Object.keys(at).filter((k) => at[k] < 0);
  if (missing.length) throw new Error('code list: column missing: ' + missing.join(', '));
  const out = new Map();
  for (const l of lines.slice(2)) {
    const f = fieldsOf(l), r = Object.fromEntries(Object.entries(at).map(([k, i]) => [k, (f[i] || '').trim()]));
    if (!r.secCode) continue;
    if (f.length !== head.length || !/^[0-9A-Z]{5}$/.test(r.secCode) || !/^E\d{5}$/.test(r.edinetCode)) throw new Error('code list: line not understood: ' + l.slice(0, 60));
    if (out.has(r.secCode)) throw new Error('code list: securities code ' + r.secCode + ' stands twice');
    out.set(r.secCode, r);
  }
  if (out.size < MIN_CODES) throw new Error('code list: only ' + out.size + ' securities codes, expected at least ' + MIN_CODES);
  return out;
}

/**
 * Board tickers to filers. A ticker "7685.T" is the ordinary share with the code "76850".
 * @param {string[]} tickers Board tickers. @param {Map<string, object>} codes From parseCodeList.
 * @returns {{firms: object[], without: {ticker: string, reason: string}[]}} Joined firms with their ticker, and the rest with the reason.
 */
function joinFirms(tickers, codes) {
  const firms = [], without = [];
  for (const ticker of [...new Set(tickers)].sort()) {
    const m = /^([0-9A-Z]{4})\.T$/.exec(ticker), f = m && codes.get(m[1] + '0');
    if (f) firms.push({ ticker, ...f }); else without.push({ ticker, reason: m ? 'no-code-in-the-register' : 'not-a-tokyo-ticker' });
  }
  return { firms, without };
}

/**
 * Keeps what the choice needs from a day's list: our report types and every record that withdraws, edits or hides something.
 * @param {string} day Day of the list. @param {object[]} results Its records. @returns {object[]} Short records.
 */
function shorten(day, results) {
  return results.filter((r) => TYPES.has(r.docTypeCode) || r.withdrawalStatus !== '0' || r.docInfoEditStatus !== '0' || r.disclosureStatus !== '0').map((r) => ({
    day, seq: r.seqNumber, docID: r.docID, edinetCode: r.edinetCode, secCode: r.secCode, ordinance: r.ordinanceCode, type: r.docTypeCode, start: r.periodStart, end: r.periodEnd,
    submitted: r.submitDateTime, operated: r.opeDateTime, parent: r.parentDocID, withdrawal: r.withdrawalStatus, edit: r.docInfoEditStatus, disclosure: r.disclosureStatus, csv: r.csvFlag, legal: r.legalStatus }));
}

const later = (a, b) => (String(a.operated || a.submitted) < String(b.operated || b.submitted) ? -1 : String(a.operated || a.submitted) > String(b.operated || b.submitted) ? 1 : a.day < b.day ? -1 : a.day > b.day ? 1 : a.seq - b.seq);

/**
 * One state per document out of all records of the window.
 * @param {object[]} records From shorten, any order. @returns {{docs: Map<string, object>, withdrawn: Set<string>, letters: number, lettersWithoutParent: string[]}}
 */
function stateOf(records) {
  const docs = new Map(), withdrawn = new Set(), lettersWithoutParent = [];
  let letters = 0;
  const at = (id) => { if (!docs.has(id)) docs.set(id, { docID: id, entries: [], edits: [], hides: [] }); return docs.get(id); };
  for (const r of [...records].sort(later)) {
    if (r.withdrawal === '1') { letters += 1; if (r.parent) withdrawn.add(r.parent); else lettersWithoutParent.push(r.docID); continue; }
    if (r.withdrawal === '2') withdrawn.add(r.docID);
    const d = at(r.docID);
    if (r.edit === '1') d.edits.push(r); else if (r.disclosure === '1' || r.disclosure === '3') d.hides.push(r); else d.entries.push(r);
  }
  const out = new Map();
  for (const d of docs.values()) {
    const entry = d.entries[d.entries.length - 1];
    if (!entry) continue; // filed before the window, only a later record is in it
    const edit = d.edits[d.edits.length - 1], last = d.hides[d.hides.length - 1];
    out.set(d.docID, { ...entry, ...(edit ? { ordinance: edit.ordinance, type: edit.type, start: edit.start, end: edit.end, submitted: edit.submitted, parent: edit.parent } : {}),
      hidden: entry.disclosure === '2' || last?.disclosure === '1' || entry.legal === '0', changedByAgency: d.edits.length + d.hides.length > 0, editMissing: entry.edit === '2' && !edit, twice: d.entries.length > 1 });
  }
  for (let grew = true; grew;) { // a correction of a withdrawn report is withdrawn with it
    grew = false;
    for (const d of out.values()) if (!withdrawn.has(d.docID) && d.parent && withdrawn.has(d.parent)) { withdrawn.add(d.docID); grew = true; }
  }
  return { docs: out, withdrawn, letters, lettersWithoutParent };
}

/** The report a correction goes back to, through corrections of corrections. @returns {string|null} Its number, known or not; null when none is named. */
function rootOf(d, docs) {
  const seen = new Set();
  let p = d.parent;
  while (p && !seen.has(p)) {
    seen.add(p);
    const q = docs.get(p);
    if (!q || !CORRECTIONS.has(q.type)) return p;
    p = q.parent;
  }
  return p || null;
}

/**
 * What a correction is to the newest report of a kind: "report" (corrects it), "other" (certainly not it) or "unclear" (some marks fit, others do not). Never a guess: the list names the
 * parent only when the filer typed it (4-1), and promises a period only for the reports themselves (3-1-2-2, note 3).
 */
function placeOf(c, report, kind, firm, docs) {
  const root = rootOf(c, docs), parent = root && docs.get(root), hit = root === report.docID, samePeriod = c.end === report.end;
  if (c.ordinance === FUNDS && !hit && !samePeriod) return 'other';
  if (c.ordinance !== ORDINANCE || c.type !== KINDS[kind].correction || c.edinetCode !== firm.edinetCode || (c.secCode && c.secCode !== firm.secCode)) return 'unclear';
  if (samePeriod && c.start && c.start !== report.start) return 'unclear';
  if (hit) return !c.end || samePeriod ? 'report' : 'unclear';
  // Neither parent nor period, filed after the report: read as its correction; the filing must then name the report itself, else the firm stays empty (reader).
  if (!root) return samePeriod ? 'report' : c.end ? (c.end < report.end ? 'other' : 'unclear') : c.submitted >= report.submitted ? 'report' : 'other';
  if (c.end && c.end >= report.end) return 'unclear';
  if (parent) return parent.type === KINDS[kind].main && parent.edinetCode === firm.edinetCode ? 'other' : 'unclear';
  return c.end ? 'other' : 'unclear'; // a parent from before the window, or a wrong number: only an older period settles it
}

/** Newest report of one kind and what to read for it. @returns {{end?: string, reason?: string, docID?: string, passed?: string[]}|null} Null when none was filed. */
function newestOf(kind, own, corrections, firm, docs) {
  const mains = own.filter((d) => d.type === KINDS[kind].main), report = mains.sort((a, b) => (a.end === b.end ? -later(a, b) : a.end < b.end ? 1 : -1))[0];
  const about = corrections.filter((c) => c.type === KINDS[kind].correction || (report && rootOf(c, docs) === report.docID)).sort(later);
  const bad = [...mains, ...about.filter((c) => c.ordinance !== FUNDS)].find((d) => d.editMissing || d.twice || (d.type === KINDS[kind].main && !(ISO.test(d.start || '') && ISO.test(d.end || ''))));
  // An entry nobody can date blocks its kind: '9999' keeps an older report from standing in for it.
  if (bad) return { kind, end: '9999-12-31', reason: bad.editMissing ? 'edited-entry-not-in-the-window' : bad.twice ? 'two-entries-for-one-document' : 'no-period-in-the-list', detail: bad.docID };
  if (!report) {
    const c = about.filter((x) => x.ordinance !== FUNDS).pop();
    return c ? { kind, end: c.end || c.submitted.slice(0, 10), reason: 'correction-of-an-unknown-report', detail: c.docID } : null;
  }
  if (mains[1]?.end === report.end) return { kind, end: report.end, reason: 'two-reports-for-one-period', detail: report.docID + ', ' + mains[1].docID };
  const placed = about.map((c) => ({ c, place: placeOf(c, report, kind, firm, docs) })), unclear = placed.find((p) => p.place === 'unclear')?.c;
  if (unclear) return { kind, end: unclear.end > report.end ? unclear.end : report.end, reason: 'correction-not-assigned-with-certainty', detail: unclear.docID };
  const fixes = placed.filter((p) => p.place === 'report').map((p) => p.c), read = fixes[fixes.length - 1] || report;
  const base = { kind, start: report.start, end: report.end, passed: placed.filter((p) => p.place === 'other').map((p) => p.c.docID) };
  if (report.hidden || read.hidden) return { ...base, reason: 'report-hidden', detail: read.docID };
  // An annual or half-year report is Inline XBRL as a whole, and its correction carries the whole corrected report (taxonomy overview 2-1-5). A correction without data
  // could have changed any figure, so the uncorrected report is not used instead.
  if (read.csv !== '1') return { ...base, reason: read === report ? 'report-not-machine-readable' : 'correction-not-machine-readable', detail: read.docID };
  return { ...base, docID: read.docID, submitted: read.submitted, corrects: read === report ? null : report.docID, corrections: fixes.length, changedByAgency: [report, ...fixes].some((d) => d.changedByAgency) };
}

/**
 * The filings to read for one firm. @param {object} firm From joinFirms. @param {{docs: Map<string, object>, withdrawn: Set<string>}} state From stateOf.
 * @returns {{annual: object|null, halfYear: object|null, newest: object|null, passedCorrections: string[], reason?: string, detail?: string}} The newest one is the half-year report when its
 *   fiscal year is younger than the annual one. passedCorrections: corrections of this filer that certainly belong to something else than the newest reports.
 */
function chooseFilings(firm, { docs, withdrawn }) {
  const ours = (d) => d.edinetCode === firm.edinetCode || d.secCode === firm.secCode, alive = [...docs.values()].filter((d) => !withdrawn.has(d.docID) && TYPES.has(d.type));
  const own = alive.filter((d) => d.ordinance === ORDINANCE && ours(d)), none = { annual: null, halfYear: null, newest: null, passedCorrections: [] };
  const other = own.find((d) => d.edinetCode !== firm.edinetCode || (d.secCode && d.secCode !== firm.secCode));
  if (other) return { ...none, reason: 'list-and-register-give-other-codes', detail: other.docID };
  // By code or by the report they name: an entry with a missing code or another ordinance must not slip through.
  const reports = new Set(own.filter((d) => !CORRECTIONS.has(d.type)).map((d) => d.docID)), corrections = alive.filter((d) => CORRECTIONS.has(d.type) && (ours(d) || reports.has(rootOf(d, docs))));
  const annual = newestOf('annual', own, corrections, firm, docs), halfYear = newestOf('half-year', own, corrections, firm, docs);
  const newest = halfYear && (!annual || halfYear.end > annual.end) ? halfYear : annual, passedCorrections = [...(annual?.passed || []), ...(halfYear?.passed || [])];
  return { annual, halfYear, newest, passedCorrections, ...(!newest ? { reason: 'no-report-in-the-window' } : newest.reason ? { reason: newest.reason, detail: newest.detail } : {}) };
}

/**
 * Corrections that name no filer and no report of the window: nobody can say whose they are, so they are listed.
 * @param {{docs: Map<string, object>, withdrawn: Set<string>}} state From stateOf. @returns {string[]} Document numbers.
 */
function unassignedCorrections({ docs, withdrawn }) {
  return [...docs.values()].filter((d) => CORRECTIONS.has(d.type) && !withdrawn.has(d.docID) && !d.edinetCode && !d.secCode && !docs.has(rootOf(d, docs))).map((d) => d.docID).sort();
}

module.exports = { parseCodeList, joinFirms, shorten, stateOf, chooseFilings, unassignedCorrections, KINDS, MIN_CODES };
