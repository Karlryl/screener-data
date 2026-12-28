'use strict';
/**
 * lib/official-admission.js: may a listing enter a board, from official evidence alone (W17 b3, shadow).
 *
 * Reads what the caller hands in and writes nothing; no file, no network, no clock. Six points in a fixed order, each judged on its
 * own, so that a refusal names everything that is missing. What is not proven is refused: a point whose evidence is absent never
 * passes. No vendor figure may be handed in; a price occurs only inside the size proof. Score axes are not counted here.
 */
const POINTS = Object.freeze(['identifier', 'period', 'revenue', 'size', 'board', 'withdrawn']);
/** The 13 boards; the same list stands in lib/sic-release.js of step 5c, which is not on this branch. */
const BOARDS = Object.freeze(['semiconductors', 'tech-hardware', 'software-comm-services', 'it-services', 'health-care', 'consumer-staples',
  'consumer-discretionary', 'industrials', 'financials', 'energy', 'utilities', 'materials', 'real-estate']);
const DAY = 86400000;
const QUARTER_DAYS = [60, 125];       // 12 to 17 weeks
const HALF_YEAR_DAYS = [150, 215];
const NEEDED_SPAN = 385;              // newest quarter, the three before it and the year-ago quarter (365 days and 20 of tolerance)
const WITHDRAWN = /withdrawn-by-issuer/;
const SETTLED_NOTICE = /^(read|earlier-filings-dropped)$/;   // the statement reader has applied these notices to every figure
const FOREIGN = /^(20-F|40-F|6-K)(\/A)?$/;    // these firms announce a withdrawal on 6-K, which no input lists
const amount = (c) => (typeof c?.value === 'number' && Number.isFinite(c.value) ? c.value : null);
const within = (n, [low, high]) => Number.isFinite(n) && n >= low && n <= high;

function identifierPoint(id = {}) {
  const linked = id.linked || {}, names = Object.keys(linked), reasons = [];
  if (!/^\d{10}$/.test(id.cik || '')) reasons.push('no-cik');
  else if (names.length < 2) reasons.push('cik-not-confirmed-by-a-second-input');
  for (const n of names) if (linked[n] !== id.cik) reasons.push((linked[n] ? 'cik-differs-in:' : 'cik-missing-in:') + n);
  if (!Array.isArray(id.registrantChange)) reasons.push('registrant-history-not-checked');
  else reasons.push(...id.registrantChange.map((x) => 'registrant-change-open:' + x));
  return { reasons, notes: [], evidence: { cik: id.cik || null, linked, registrantChange: id.registrantChange ?? null, source: id.source || null } };
}

function periodPoint(p = {}) {
  const reasons = p.state === 'read' && p.periodEnd && p.accn ? [] : [(p.state === 'read' ? 'unclear' : p.state || 'unclear') + ':' + (p.reason || 'period-or-accession-missing')];
  const due = p.due || {}, notes = [];
  if (due.overdue === true) notes.push({ code: 'overdue', lastDay: due.lastDay, periodEnd: due.periodEnd, form: due.form, notice: due.notice || null });
  else if (due.overdue !== false) notes.push({ code: 'overdue-not-known', reason: due.reason || 'not-checked' });
  for (const f of p.unreadAmendments || []) notes.push({ code: 'older-report-amended-not-read', ...f });
  if (p.announced?.length) notes.push({ code: 'newer-results-announced-not-filed', days: p.announced });
  return { reasons, notes, evidence: { state: p.state || null, periodEnd: p.periodEnd || null, form: p.form || null, filed: p.filed || null, accn: p.accn || null, due: p.due || null, source: p.source || null } };
}

/** Why a figure cannot stand for the judged period, or null. */
function cellGap(cell, period, lengths, derivations, currency) {
  if (!cell || amount(cell) === null) return cell?.reason || 'not-in-our-data';
  if (cell.reason) return 'value-with-a-reason-against-it:' + cell.reason;
  if (cell.end !== period.periodEnd || cell.accn !== period.accn) return 'figure-of-another-report';
  if (!within(cell.days, lengths)) return 'length-of-the-period-does-not-fit';
  if (!(Math.abs((Date.parse(cell.end) - Date.parse(cell.start)) / DAY - cell.days) <= 1)) return 'length-of-the-period-contradicts-its-dates';
  if (!derivations.includes(cell.derivation)) return 'derivation-not-allowed:' + cell.derivation;
  if (cell.derivation === 'year-minus-9M' && !/^10-K/.test(cell.form || '')) return 'fourth-quarter-without-an-annual-report';
  if (!cell.unit || cell.unit !== currency) return 'currency-differs';
  return null;
}

/** Proof that the firm had no revenue although no line says zero: the whole income statement was read and holds no such line. */
function noRevenueLine(quarter, r, period) {
  if (quarter?.revenue?.reason !== 'not-on-statement') return null;
  const gap = (c) => cellGap(c, period, QUARTER_DAYS, ['reported-3M'], r.currency), oi = quarter.operatingIncome, ni = quarter.netIncome;
  if (gap(oi) || gap(ni)) return null;
  // The statement reader only says that no line has a name it knows. Xencor shows that this is no proof: an operating profit and "no revenue".
  const f = r.noRevenueLine;
  if (oi.value > 0) return { reason: 'no-revenue-line-but-an-operating-profit' };
  if (f?.complete !== true || f.accn !== period.accn || f.periodEnd !== period.periodEnd || !f.source) return { reason: 'no-revenue-line-not-proven' };
  return { proof: { operatingIncome: oi, netIncome: ni, statement: f } };
}

function revenuePoint(r = {}, period = {}) {
  const at = (list) => (Array.isArray(list) ? list.filter((x) => x.end === period.periodEnd) : []);
  const quarters = at(r.quarters), halves = at(r.halfYears), reasons = [], notes = [];
  let kind = null, proof = null;
  if (!period.periodEnd) reasons.push('no-judged-period');
  else if (r.status !== 'ok') reasons.push('no-figures:' + (r.status || 'no-statement-data'));
  else if (quarters.length > 1 || halves.length > 1) reasons.push('two-rows-for-one-period');
  else if (!quarters.length && halves.length && FOREIGN.test(period.form || '')) {
    const cell = halves[0].revenue, gap = cellGap(cell, period, HALF_YEAR_DAYS, ['reported-6M'], r.currency);
    if (gap) reasons.push(gap); else { kind = 'half-year'; proof = cell; }
  } else {
    const cell = quarters[0]?.revenue, gap = quarters.length ? cellGap(cell, period, QUARTER_DAYS, ['reported-3M', 'year-minus-9M'], r.currency) : 'judged-period-not-in-our-data';
    const none = noRevenueLine(quarters[0], r, period);
    if (!gap) { kind = 'quarter'; proof = cell; }
    else if (none?.proof) { kind = 'no-revenue-line'; proof = none.proof; }
    else {
      if (amount(cell) === null && at(r.years).some((y) => amount(y.revenue) !== null)) reasons.push('annual-revenue-alone');
      reasons.push(gap);
      if (none) reasons.push(none.reason);
    }
  }
  if (kind && proof.value < 0) { reasons.push('negative-revenue'); kind = null; }
  if (kind && proof.value === 0) {
    if (proof.derivation.startsWith('reported-')) kind = 'filed-zero'; else { reasons.push('zero-is-derived-not-filed'); kind = null; }
  }
  if (kind === 'filed-zero' || kind === 'no-revenue-line') notes.push({ code: 'no-revenue', proof: kind });
  if (kind === 'half-year' || (kind === 'filed-zero' && halves.length && !quarters.length)) notes.push({ code: 'quarterly-axes-empty', reason: 'half-year-reporter' });
  const ago = r.yearAgo;
  if (kind && ago?.status !== 'present') {
    const code = { 'did-not-report': 'year-ago-period-does-not-exist', 'not-loaded': 'year-ago-period-missing-in-our-data', empty: 'year-ago-revenue-not-usable' }[ago?.status] || 'year-ago-period-not-known';
    notes.push({ code, growth: null, reason: ago?.reason || 'not-checked', target: ago?.target || null, periodEnd: ago?.periodEnd || null, accn: ago?.accn || null });
  }
  return { reasons, notes, evidence: { kind, proof: kind ? proof : null, source: r.source || null } };
}

function sizePoint(s = {}) {
  const reasons = [], proven = s.status === 'proven-at-least-floor';
  if (!proven) reasons.push((s.status || 'not-proven') + ':' + (s.reason || 'no-size-evidence'));
  else if (!['market-value', 'lower-bound'].includes(s.basis)) reasons.push('not-proven:basis-unknown');
  else if (!(amount(s) >= s.floorUsd) || !(s.floorUsd > 0) || s.currency !== 'USD') reasons.push('not-proven:proof-contradicts-its-value');
  return { reasons, notes: proven && s.basis === 'lower-bound' ? [{ code: 'size-is-a-lower-bound', atLeast: amount(s) }] : [],
    evidence: { status: s.status || null, basis: s.basis || null, value: amount(s), currency: s.currency || null, floorUsd: s.floorUsd ?? null, reason: s.reason || null, detail: s.detail || null, source: s.source || null } };
}

function boardPoint(b = {}) {
  const boards = Array.isArray(b.boards) ? b.boards : [], reasons = [...(b.reasons || [])];
  if (boards.length > 1) reasons.push('several-boards');
  if (!boards.length && !reasons.length) reasons.push('no-board-evidence');
  for (const x of boards) if (!BOARDS.includes(x)) reasons.push('unknown-board:' + x);
  if (b.openExclusion === undefined) reasons.push('exclusions-not-checked');
  else if (b.openExclusion !== null) reasons.push('open-exclusion:' + b.openExclusion);
  return { reasons, notes: [], evidence: { board: !reasons.length ? boards[0] : null, boards, basis: b.basis || null, sic: b.sic || null, detail: b.detail || null, source: b.source || null } };
}

/** Names of all figures under o that are empty because of a withdrawal, as "period:line". */
function withdrawnCells(name, o) {
  if (!o || typeof o !== 'object') return [];
  if ('value' in o || 'reason' in o) return WITHDRAWN.test(o.reason || '') ? [name] : [];
  return Object.entries(o).flatMap(([k, v]) => withdrawnCells(name + ':' + k, v));
}

function withdrawnPoint(w = {}, period = {}) {
  const reasons = [], notices = w.notices || [], rows = w.needed || [];
  const cells = Object.entries(w.figures || {}).flatMap(([name, o]) => withdrawnCells(name, o)), open = notices.filter((n) => !SETTLED_NOTICE.test(n.state));
  if (w.checked !== true) reasons.push('withdrawals-not-checked');
  if (FOREIGN.test(period.form || '')) reasons.push('withdrawals-on-6-K-are-no-input');
  if (w.hold) reasons.push('withdrawn-by-issuer:' + w.hold);
  else if (open.length) reasons.push('withdrawal-notice-open:' + open.map((n) => n.state).join('+'));
  if (w.status !== 'ok' && !w.hold) reasons.push('no-figures-to-check:' + (w.status || 'no-statement-data'));
  else if (!rows.length) reasons.push('no-period-to-check');
  if (cells.length) reasons.push('withdrawn-figure-in-a-needed-period:' + cells.join('+'));
  // Not a refusal: the reader has read the notice and found these figures outside the periods it names (plan 7a, j).
  const first = rows.map((q) => q.end).sort()[0];
  const recent = notices.filter((n) => n.state === 'read' && first && n.filed > first);
  const notes = recent.map((n) => ({ code: 'withdrawal-notice-settled', accn: n.accn, filed: n.filed, olderFigures: rows.filter((q) => amount(q.revenue) !== null && q.revenue.filed < n.filed).map((q) => q.end) }));
  return { reasons, notes, evidence: { hold: w.hold || null, notices, periods: rows.map((q) => q.end), judged: period.periodEnd || null, source: w.source || null } };
}

/**
 * Decide the six points of the admission rule (plan 4.1). An overdue report and a missing year-ago period are notes, no refusal.
 * @param {object} input One object per point, each with `source`, the name of the official input it stands on.
 *   identifier { cik, linked: { input: cik }, registrantChange: string[], every open change, empty if none };
 *   period: result of periodState(), plus announced: string[] (results announced after the newest filed report) and unreadAmendments;
 *   revenue { status, currency, quarters, years, halfYears, yearAgo: result of yearAgoState(), noRevenueLine: { complete, accn, periodEnd, source } };
 *   size { status, basis, value, currency, floorUsd, reason, detail };
 *   board: result of boardEvidence();
 *   withdrawn { checked, status, hold, notices, needed: rows of neededPeriods(), figures: result of neededFigures() }.
 * @returns {{admitted: boolean, failedPoints: Array<{point: string, reasons: string[]}>, notes: object[], evidence: object}} Every
 *   failed point in the order of POINTS with every reason; notes carry a code and their point; evidence has one entry per point.
 */
function admission(input) {
  const x = input || {}, period = x.period || {};
  const results = { identifier: identifierPoint(x.identifier), period: periodPoint(period), revenue: revenuePoint(x.revenue, period),
    size: sizePoint(x.size), board: boardPoint(x.board), withdrawn: withdrawnPoint(x.withdrawn, period) };
  const failedPoints = [], notes = [], evidence = {};
  for (const point of POINTS) {
    const r = results[point];
    if (!r.reasons.length && !r.evidence.source) r.reasons.push('no-source-named');
    if (r.reasons.length) failedPoints.push({ point, reasons: r.reasons });
    notes.push(...r.notes.map((n) => ({ point, ...n })));
    evidence[point] = r.evidence;
  }
  return { admitted: !failedPoints.length, failedPoints, notes, evidence };
}

/**
 * The rows the board figures rest on: the judged period, the quarters of its twelve months and the year-ago period.
 * @param {object|null} statements The firm in statements.ndjson.gz.
 * @param {string|null} periodEnd End of the judged period.
 * @returns {object[]} Rows of quarters and halfYears that end within that span.
 */
function neededPeriods(statements, periodEnd) {
  if (!periodEnd) return [];
  const span = (end) => (Date.parse(periodEnd) - Date.parse(end)) / DAY;
  return [...(statements?.quarters || []), ...(statements?.halfYears || [])].filter((q) => span(q.end) >= 0 && span(q.end) <= NEEDED_SPAN);
}

/**
 * All figures the board figures of the judged period rest on, for the withdrawal point: the needed quarters and half-years, the newest
 * year and the year before, the newest balance and everything the reader derived. Purchases of finished properties are only named beside
 * the free cash flow; no board figure rests on them (Monolithic Power, 2024: such a row withdrawn, everything else in order).
 * @param {object|null} statements The firm in statements.ndjson.gz.
 * @param {string|null} periodEnd End of the judged period.
 * @returns {Object<string, object>} Cells by the name of their row.
 */
function neededFigures(statements, periodEnd) {
  const newest = (rows, n) => (periodEnd ? (rows || []).filter((x) => x.end <= periodEnd).sort((a, b) => (a.end < b.end ? 1 : -1)).slice(0, n) : []);
  const out = { derived: statements?.derived }, put = (name, { propertyPurchases, ...row }) => { out[name] = { ...out[name], ...row }; };
  for (const q of neededPeriods(statements, periodEnd)) put(q.end, q);
  for (const y of newest(statements?.years, 2)) put('year ' + y.end, y);
  for (const b of newest(statements?.balance, 1)) put('balance ' + b.end, b);
  return out;
}

const isExclusion = (x) => x === null || (typeof x === 'string' && x.trim() !== '');

/** What two independent readings of the annual report say: { board } or { reasons }. */
function readingResult(reading, reports) {
  const readers = Array.isArray(reading.readers) ? reading.readers : [], names = new Set(readers.map((r) => r.reader));
  if (names.size !== readers.length || readers.length < 2 || names.has(undefined) || names.has('')) return { reasons: ['reading-needs-two-readers'] };
  if (readers.some((r) => !r.accn || !r.passage || r.board === undefined)) return { reasons: ['reading-without-document-or-passage'] };
  if (readers.some((r) => !reports.includes(r.accn))) return { reasons: ['reading-of-another-report'] };
  // One reader who finds an exclusion is enough: a majority may settle a board, not a ban.
  const excluded = [...new Set(readers.map((r) => r.exclusion ?? null))].filter((x) => x !== null);
  if (excluded.length) return { reasons: excluded.map((x) => 'excluded:' + x) };
  const votes = new Map();
  for (const r of readers) votes.set(r.board, (votes.get(r.board) || 0) + 1);
  const [vote, n] = [...votes].sort((a, b) => b[1] - a[1])[0];
  if (n < 2 || n * 2 <= readers.length) return { reasons: ['readers-disagree'] };
  return vote ? { board: vote } : { reasons: ['read-no-board-fits'] };
}

/**
 * The official board of a firm: from its industry code where the code decides alone, otherwise from readings of its annual report.
 * @param {{sic: (string|null), release: object, openExclusion?: (string|null), reading?: (object|null), annualReports?: string[]}} input sic: SEC code;
 *   release: content of configs/sic-code-release.json (step 5c); openExclusion: open exclusion question of the code; reading:
 *   { openExclusion: string|null, readers: [{ reader, board: string|null, exclusion?: string, accn, passage }] };
 *   annualReports: result of newestAnnualReport(), the only documents a reading may come from.
 * @returns {{boards: string[], reasons: string[], openExclusion: (string|null|undefined), basis: (string|null), sic: (string|null),
 *   detail: (object|null)}} Reasons keep apart: annual-report-not-read, read-no-board-fits, readers-disagree, excluded:<kind>.
 * @throws {Error} When the code release is broken or an exclusion is neither null nor a name.
 */
function boardEvidence({ sic, release, openExclusion, reading = null, annualReports = [] }) {
  if (!release?.releaseVersion || !release.codes) throw new Error('[official-admission] code release has no version or no codes');
  const code = /^\d{1,4}$/.test(String(sic ?? '').trim()) ? String(sic).trim().padStart(4, '0') : null;
  const entry = code && Object.hasOwn(release.codes, code) ? release.codes[code] : null;
  if (entry && !(entry.state === 'read' && entry.board === null) && !(entry.state === 'alone' && BOARDS.includes(entry.board) && entry.url && entry.reason)) {
    throw new Error('[official-admission] code release, code ' + code + ': entry not usable');
  }
  const alone = entry?.state === 'alone' ? entry.board : null, out = { boards: [], reasons: [], openExclusion, basis: null, sic: code, detail: null };
  if (alone) Object.assign(out, { boards: [alone], basis: 'industry-code', detail: { releaseVersion: release.releaseVersion, reason: entry.reason, url: entry.url } });
  if (!reading) {
    if (!alone) out.reasons.push('annual-report-not-read:' + (!code ? 'no-industry-code' : entry ? 'code-does-not-decide-alone' : 'code-not-listed'));
    return out;
  }
  for (const x of [reading.openExclusion, ...(reading.readers || []).map((r) => r.exclusion)]) if (x !== undefined && !isExclusion(x)) throw new Error('[official-admission] a reading has an exclusion without a name');
  const read = readingResult(reading, annualReports);
  // A finished reading answers the exclusion question the bare code leaves open; it must say so itself.
  out.openExclusion = reading.openExclusion;
  if (read.reasons) return { ...out, boards: [], reasons: read.reasons, basis: 'annual-report', detail: reading };
  // One known counterexample makes a code ambiguous (plan 7a, g).
  if (alone && alone !== read.board) return { ...out, boards: [], reasons: ['industry-code-and-reading-differ'], detail: reading };
  return { ...out, boards: [read.board], basis: 'annual-report', detail: reading };
}

module.exports = { admission, neededPeriods, neededFigures, boardEvidence, POINTS, BOARDS };
