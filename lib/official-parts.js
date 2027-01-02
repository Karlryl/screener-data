'use strict';
/**
 * lib/official-parts.js: the small adapters between the finished official parts and the one loader lib/official-snapshot.js
 * (W17 step 6). SHADOW: only scripts/official-snapshot-shadow.js uses them.
 *
 * Nothing here finds a figure or a board of its own. Each function turns what one part delivers into the shape another takes.
 */
const { sectorRoute, structExcludeReason } = require('../src/scoring/router.js');
const { sicSector } = require('./sic-sector.js');
const { provenCashSide } = require('./official-record.js');

// The admission names a board, the scoring reads two words and works the board out again (sectorRoute). These pairs lead back to
// the board. An industry word stands only where the router needs it; the other text says that there is none.
const NO_WORD = 'Board from the admission';
const BOARD_WORDS = {
  semiconductors: ['Technology', 'Semiconductors'], 'tech-hardware': ['Technology', 'Computer Hardware'], 'it-services': ['Technology', 'Information Technology Services'],
  'software-comm-services': ['Technology', NO_WORD], 'health-care': ['Healthcare', NO_WORD], 'consumer-discretionary': ['Consumer Cyclical', NO_WORD],
  'consumer-staples': ['Consumer Defensive', NO_WORD], industrials: ['Industrials', NO_WORD], financials: ['Financial Services', NO_WORD], energy: ['Energy', NO_WORD],
  utilities: ['Utilities', NO_WORD], materials: ['Basic Materials', NO_WORD], 'real-estate': ['Real Estate', NO_WORD],
};

/**
 * The sector part of the loader for the board the admission decided on.
 * The words of the industry code are kept when they lead to the same board; the code may name another one than the annual report.
 * @param {{board: (string|null), basis: (string|null), sic: (string|null), source: (string|null)}} evidence `evidence.board` of an admission row.
 * @param {{version: string, byCode: Map<string, object>}} index Result of indexSicMap().
 * @returns {{sector: ?string, industry: ?string, industryExact: boolean, openExclusion: null, sic: ?string, mapVersion: string, state: string, reason: string}}
 *   The shape of sicSector(). Without a board the state is `ungeklaert` and both words are null.
 */
function boardSector(evidence, index) {
  const byCode = sicSector(evidence?.sic ?? null, index), board = evidence?.board ?? null, sic = byCode.sic;
  if (!board) return { sector: null, industry: null, industryExact: false, openExclusion: null, sic, mapVersion: index.version, state: 'ungeklaert', reason: 'no-official-board' };
  if (!Object.hasOwn(BOARD_WORDS, board)) throw new Error('official parts: unknown board ' + board);
  const words = { meta: { sector: byCode.sector, industry: byCode.industry } };
  // The open exclusion of a code is answered by the admission: it admits no board while the question is open.
  if (byCode.state === 'mapped' && sectorRoute(words) === board && !structExcludeReason(words)) return { ...byCode, openExclusion: null };
  const [sector, industry] = BOARD_WORDS[board];
  return { sector, industry, industryExact: false, openExclusion: null, sic, mapVersion: `${index.version}, board by ${evidence.basis}`, state: 'mapped', reason: evidence.source || 'admission' };
}

const TTM_WITH = { operatingCashFlow: ['freeCashFlow'], capex: ['freeCashFlow'] };
/**
 * Empties the figures the rounding rule (lib/filed-precision.js) does not let stand. The statement reader still uses its older rule.
 * A figure the new rule would add is not added: the list carries no evidence for it.
 * @param {object} statements One record of lib/sec-official-statements.js; it is not changed.
 * @param {Array<{line: string, kind: string, end: string, change: string, amount: string, why: string}>} changes Rows of changes.csv for this firm.
 * @returns {{statements: object, emptied: number, notAdded: number}} The same record without those figures.
 */
function applyRounding(statements, changes) {
  let emptied = 0, notAdded = 0;
  if (!changes?.length) return { statements, emptied, notAdded };
  const out = structuredClone(statements);
  for (const c of changes) {
    if (c.change === 'filled') { notAdded++; continue; }
    const at = `${c.line} ${c.kind} ${c.end}`;
    if (c.change !== 'emptied') throw new Error(`rounding list: unknown change ${c.change} at ${at}`);
    const box = c.kind === 'quarter' ? out.quarters?.find((q) => q.end === c.end) : c.kind === 'twelve-months' ? out.derived?.ttm : null;
    // The list was made from exactly these statements; another amount means that it belongs to another run.
    if (!box?.[c.line] || box[c.line].value !== Number(c.amount) || (c.kind !== 'quarter' && box[c.line].end !== c.end)) throw new Error(`rounding list does not fit the statements: ${at}`);
    const reason = 'rounding:' + c.why;
    // The amount stays as `derived`, as the reader itself marks a quarter withheld for its rounding: in a sum it may cancel out.
    box[c.line] = { ...box[c.line], value: null, derived: box[c.line].value, reason };
    emptied++;
    if (c.kind === 'twelve-months') for (const line of TTM_WITH[c.line] || []) if (Number.isFinite(box[line]?.value)) box[line] = { ...box[line], value: null, reason: `${reason} (${c.line})` };
  }
  return { statements: out, emptied, notAdded };
}

/**
 * The rounding list by firm. The list names a firm by one of its listings only; what it empties holds for every listing of that firm.
 * @param {Map<string, object[]>} rounding Rows of changes.csv by the name they stand under: a listing, or the CIK of a firm without one.
 * @param {(ticker: string) => (string|null|undefined)} cikOf CIK of a listing.
 * @returns {Map<string, object[]>} The same rows by CIK. A name that belongs to no firm, or a firm under two names, is an error: its corrections would be lost.
 */
function roundingByFirm(rounding, cikOf) {
  const out = new Map();
  for (const [name, rows] of rounding) {
    const cik = /^\d{10}$/.test(name) ? name : cikOf(name);
    if (!cik) throw new Error('rounding list: no firm is known for ' + name);
    if (out.has(cik)) throw new Error('rounding list: the firm ' + cik + ' stands there under two names, one is ' + name);
    out.set(cik, rows);
  }
  return out;
}

const isEmpty = (v) => !Number.isFinite(v !== null && typeof v === 'object' ? v.value : v);
/** Yearly and quarterly series of a snapshot as [path, whether each position is empty]. */
function seriesOf(snapshot) {
  const out = [];
  for (const box of ['annual', 'timeseries']) for (const [field, rows] of Object.entries(snapshot[box] || {})) {
    if (!Array.isArray(rows) || !rows.length || /Ends$/.test(field)) continue;
    if (field !== 'annualBalance') { out.push([`${box}.${field}`, rows.map(isEmpty)]); continue; }
    for (const key of Object.keys(rows[0] || {})) out.push([`${box}.${field}.${key}`, rows.map((r) => isEmpty(r?.[key]))]);
  }
  return out;
}
/**
 * Series whose newest period is empty while an older one has a figure: a reader that takes the first figure present takes an old year.
 * @param {object} snapshot Result of the loader.
 * @returns {string[]} Paths such as `annual.annualFCF` or `annual.annualBalance.totalCash`.
 */
function newestEmpty(snapshot) {
  return seriesOf(snapshot).filter(([, empty]) => empty[0] && empty.includes(false)).map(([path]) => path);
}

/**
 * On what the scoring's split into profitable and unprofitable (score.js trackOf) rests for this firm, and where it is undecided, what
 * the record has instead of the newest figure. Counts for the report only; the decision itself is made in src/scoring.
 * @param {object} snapshot Result of the loader.
 * @param {string} split `splitMetric` of the formula: FCF, OpInc or none.
 * @returns {string} `newest`, `net-income` or `not-used`; undecided are `only-the-year` (a free cash flow of the newest year, no proven sign of the twelve months
 *   to the newest report), `only-an-older-year`, `only-operating-cash-flow`, `zero-operating-income` (exactly 0 decides nothing, and no net income) and `no-figure`.
 */
function trackBasis(snapshot, split) {
  const a = snapshot.annual || {}, now = (f) => !!a[f]?.length && !isEmpty(a[f][0]), any = (f) => !!a[f]?.some((v) => !isEmpty(v));
  if (split === 'FCF') return provenCashSide(snapshot) ? 'newest' : now('annualFCF') ? 'only-the-year' : any('annualFCF') ? 'only-an-older-year' : any('annualOCF') ? 'only-operating-cash-flow' : 'no-figure';
  const zero = now('annualOpInc') && a.annualOpInc[0].value === 0;
  if (split === 'OpInc') return now('annualOpInc') && !zero ? 'newest' : now('annualNetIncome') ? 'net-income' : zero ? 'zero-operating-income' : any('annualNetIncome') || any('annualOpInc') ? 'only-an-older-year' : 'no-figure';
  return 'not-used';
}

module.exports = { BOARD_WORDS, boardSector, applyRounding, roundingByFirm, newestEmpty, trackBasis };
