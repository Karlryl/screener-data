'use strict';
/**
 * lib/sec-registrant-join.js: one series from two SEC registrants after a reorganisation (W17 s8, shadow).
 *
 * After a change of the parent company the new CIK starts without an annual report (Exxon Mobil, 1 July 2026; Expro, 13 July 2026). SEC's
 * files do not name the predecessor, so nothing is guessed: the pair must stand among the read changes (configs/registrant-changes.json)
 * with the old registrant as accounting predecessor, and total assets both have filed for one balance date must agree to the unit. The day
 * of the change decides which registrant a report belongs to, not the prefix of the accession number: 0000034088-26-000093 carries the
 * old number and is filed under both. Whatever is not proven leaves the two apart with a reason. Pure functions, no file and no clock.
 */
const REPORT = /^10-[KQ]T?(\/A)?$/;
/** Kinds of change after which the business and its accounting basis are the same; a merger or a fresh start is none of them. */
const SAME_FIRM = new Set(['redomiciliation']);
const cikOf = (x) => String(x ?? '').padStart(10, '0');
const apart = (change, reason, more) => ({ joined: false, cik: change.oldCik, change: change.accn, reason, ...more });

/**
 * The read change that gave a registrant its number, known on the data day.
 * @param {object[]} changes Result of checkedChanges (lib/official-registrant.js). @param {string} cik CIK of today's registrant. @param {string} asOf Data day.
 * @returns {{change: object, refused: (object|null)}|null} null without a read change; refused is the finding when the change itself forbids the join.
 */
function readChange(changes, cik, asOf) {
  const own = changes.filter((c) => c.newCik === cik && c.date <= asOf);
  if (!own.length) return null;
  const [change] = own;
  return { change, refused: own.length > 1 ? apart(change, 'several-predecessors') : change.accountingPredecessor !== change.oldCik ? apart(change, 'another-accounting-predecessor') : !SAME_FIRM.has(change.kind) ? apart(change, 'kind-of-change-not-joined') : null };
}

/** The rows of companyfacts that pass, in the same shape. */
function keepRows(companyfacts, passes) {
  const facts = {};
  for (const [tax, names] of Object.entries(companyfacts.facts || {})) for (const [name, node] of Object.entries(names)) for (const [unit, rows] of Object.entries(node.units || {})) {
    const kept = rows.filter(passes);
    if (kept.length) (((facts[tax] ||= {})[name] ||= { ...node, units: {} }).units[unit] = kept);
  }
  return { ...companyfacts, facts };
}

/**
 * Whether the old registrant reports on its own after the change: an amended annual report, a subsidiary that keeps filing. Such a report may correct or
 * contradict what the join takes over, and nobody reads it.
 * @param {object} change Entry of configs/registrant-changes.json. @param {object[]} old Reports of the old CIK {accn, form, filed}. @param {object[]} now Those of the new CIK.
 * @param {string} asOf Data day.
 * @returns {boolean} true when a periodic report filed after the change stands under the old CIK only.
 */
function reportsAlone(change, old, now, asOf) {
  const both = new Set(now.map((f) => f.accn));
  return old.some((f) => REPORT.test(f.form) && f.filed > change.date && f.filed <= asOf && !both.has(f.accn));
}

/** Every row of companyfacts. */
const allRows = (facts) => Object.values(facts.facts || {}).flatMap((names) => Object.values(names)).flatMap((node) => Object.values(node.units || {})).flat();

/** Total assets of the newest balance date that reports of both registrants carry. */
function commonAssets(old, now, asOf) {
  const rowsOf = (facts, unit) => (facts.facts['us-gaap']?.Assets?.units?.[unit] || []).filter((f) => REPORT.test(f.form) && f.filed <= asOf && f.val > 0);
  const units = Object.keys(old.facts['us-gaap']?.Assets?.units || {}), found = [];
  for (const unit of units) {
    const a = rowsOf(old, unit), b = rowsOf(now, unit), end = a.map((f) => f.end).filter((e) => b.some((f) => f.end === e)).sort().pop();
    if (end) found.push({ unit, end, before: a.filter((f) => f.end === end), after: b.filter((f) => f.end === end) });
  }
  return found.sort((x, y) => (x.end < y.end ? 1 : -1));
}

/**
 * Joins the companyfacts of both registrants: from the old one what was filed up to the day of the change, from the new one what was filed later.
 * @param {object} change Entry of configs/registrant-changes.json. @param {object|null} old companyfacts of the old CIK. @param {object|null} now companyfacts of the new CIK.
 * @param {string} asOf Data day; a report filed later proves nothing.
 * @returns {{joined: boolean, cik: string, change: string, reason?: string, proof?: object, facts?: object}} facts only when joined. proof names line, balance
 *   date, unit, amount and the reports of both sides. Reasons: predecessor-not-on-disk, no-figures-of-the-new-registrant, no-common-balance-date,
 *   predecessor-figures-differ, predecessor-still-reports-alone.
 * @throws {Error} When a file belongs to another CIK than the change names.
 */
function joinFacts(change, old, now, asOf) {
  if (!old?.facts) return apart(change, 'predecessor-not-on-disk');
  if (!now?.facts) return apart(change, 'no-figures-of-the-new-registrant');
  for (const [file, cik] of [[old, change.oldCik], [now, change.newCik]]) if (cikOf(file.cik) !== cik) throw new Error('[sec-registrant-join] companyfacts of ' + cikOf(file.cik) + ' instead of ' + cik);
  if (reportsAlone(change, allRows(old), allRows(now), asOf)) return apart(change, 'predecessor-still-reports-alone');
  const before = keepRows(old, (f) => f.filed <= change.date), after = keepRows(now, (f) => f.filed > change.date);
  const common = commonAssets(before, after, asOf);
  if (!common.length) return apart(change, 'no-common-balance-date');
  const newest = common.filter((c) => c.end === common[0].end), reports = (rows) => [...new Set(rows.map((f) => f.accn))];
  const proofs = newest.map((c) => ({ line: 'Assets', end: c.end, unit: c.unit, before: [...new Set(c.before.map((f) => f.val))], after: [...new Set(c.after.map((f) => f.val))], accnsBefore: reports(c.before), accnsAfter: reports(c.after) }));
  const wrong = proofs.find((p) => p.before.length !== 1 || p.after.length !== 1 || p.before[0] !== p.after[0]);
  if (wrong) return apart(change, 'predecessor-figures-differ', { proof: wrong });
  const facts = structuredClone(after.facts);
  for (const [tax, names] of Object.entries(before.facts)) for (const [name, node] of Object.entries(names)) for (const [unit, rows] of Object.entries(node.units)) {
    const units = ((facts[tax] ||= {})[name] ||= { ...node, units: {} }).units;
    units[unit] = [...rows, ...(units[unit] || [])];
  }
  const { before: [value], after: _same, ...proof } = proofs[0];
  return { joined: true, cik: change.oldCik, change: change.accn, proof: { ...proof, value }, facts: { ...now, facts } };
}

/**
 * The filing lists of both registrants in one, cut on the day of the change like the figures.
 * @param {object} change Entry of configs/registrant-changes.json. @param {Array<{filed: string}>} old Filings of the old CIK. @param {Array<{filed: string}>} now Filings of the new CIK.
 * @returns {object[]} Filings; none stands there twice.
 */
const joinFilings = (change, old, now) => [...now.filter((f) => f.filed > change.date), ...old.filter((f) => f.filed <= change.date)];

/**
 * What withdrawnStatements found for both registrants, in one result.
 * @param {{hold: (string|null), rules: object[], notices: object[]}} now Result for the new CIK. @param {object} old Result for the old CIK, without a hold.
 * @returns {object} Their rules and notices together; a notice filed under both counts once.
 */
function joinWithdrawn(now, old) {
  const known = new Set(now.notices.map((n) => n.accn));
  return { hold: now.hold, rules: [...now.rules, ...old.rules.filter((r) => !known.has(r.notice))], notices: [...now.notices, ...old.notices.filter((n) => !known.has(n.accn))] };
}

/**
 * Writes beside every accession number of a result the CIK under which that report counts. The result is changed in place.
 * @param {object} node Result of officialStatements or a part of it. @param {Set<string>} oldReports Accession numbers of the old registrant's reports.
 * @param {{oldCik: string, newCik: string}} change The change.
 * @returns {object} The same node.
 */
function markRegistrant(node, oldReports, change) {
  if (!node || typeof node !== 'object') return node;
  const of = (accn) => (oldReports.has(accn) ? change.oldCik : change.newCik);
  for (const child of Object.values(node)) markRegistrant(child, oldReports, change);
  if (typeof node.accn === 'string') node.cik = of(node.accn);
  if (Array.isArray(node.accns) && node.accns.length) node.ciks = node.accns.map(of);
  return node;
}

module.exports = { readChange, reportsAlone, joinFacts, joinFilings, joinWithdrawn, markRegistrant };
