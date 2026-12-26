'use strict';
/**
 * scripts/filed-precision-report.js: what the rule of lib/filed-precision.js changes in the official US statements (W17 b2, shadow).
 *
 * Reads  --statements <dir>  listings.json and statements.ndjson.gz (one line per firm with quarters and years)
 *        --precision <dir>   YYYY-MM.json.gz and YYYYqN.json.gz, cut from SEC's notes data sets (sub: filings, num: facts with dcml)
 *        --instances <dir>   optional: <CIK>/<accession number>.xml.gz as scripts/sec-instance-fetch.js writes them, for filings the sets do not hold yet
 * Writes --out <dir>         report.json, changes.csv and missing-filings.json (filings behind the statements since the first day of the data sets that are in neither
 *                             source; input of sec-instance-fetch.js --filings); default outputs/filed-precision
 *
 * Both rules are computed from the same statements: the old one from the step stored at each cell, the new one from the filed decimals.
 * The files are read one after another and only rows of the concepts behind the six lines are kept. No vendor figure is read.
 * Exit: 0 ok, 1 unreadable or inconsistent input, 2 wrong arguments.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const P = require('../lib/filed-precision.js');

const LINES = Object.freeze(['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'operatingCashFlow', 'capex']);
/** The two lines behind a calculated gross profit (rule 10 of the statements: revenue less the whole cost of revenue) with the sign each counts with; facts of their own, so the line revenue stays as it is. */
const TERM_LINES = Object.freeze([['grossProfit:revenue', 1], ['grossProfit:cost', -1]]);
const SET_LINES = Object.freeze(['revenue', 'operatingIncome', 'netIncome']);
const SET_QUARTERS = 8, MAX_GAP = 125, END_TOL = 3; // as the report of the official statements counts eight quarters
const OLD_SHARE = 0.01, OLD_SHARE_SUM = 0.005, OLD_YEAR_SHARE = 0.01;
const MIN_PERIOD_MATCH = 0.99; // below this the reading of the rounded dates is wrong and nothing may be concluded
const PERIOD_FILE = /^\d{4}(-\d{2}|q[1-4])\.json\.gz$/;
const ROUGH = 'rounding-uncertainty-too-large', NO_YEAR_SUM = 'quarters-do-not-add-up-to-the-year', WAYS_OPEN = 'two-ways-agreed-only-under-a-larger-unit', YEAR_OPEN = 'year-not-checkable';

const dayNo = (d) => Date.parse(d + 'T00:00:00Z') / 86400000;
const near = (a, b) => Math.abs(dayNo(a) - dayNo(b)) <= END_TOL;
const has = (cell) => !!cell && cell.value !== null && cell.value !== undefined;
const amount = (cell) => (has(cell) ? cell.value : cell?.derived ?? null);
const bump = (o, key, n = 1) => { o[key] = (o[key] || 0) + n; };
class InputError extends Error {}

/** The facts behind a cell: its parts, or the cell itself when it is printed. */
const factsOf = (cell) => (cell?.parts ? cell.parts : has(cell) && cell.accn ? [{ start: cell.start, end: cell.end, accn: cell.accn, val: cell.value, ...(cell.cik && { cik: cell.cik }) }] : []);
/** The filed facts behind a cell with their line, their sign and the concept the statements name for them: those of the cell, or of both terms of a calculated one, also when it is empty as too rough. */
const partsOf = (line, cell) => {
  const signed = (name, c, sign) => factsOf(c).map((p, i) => ({ line: name, p, sign: i ? -sign : sign, first: i === 0 && c }));
  if (!cell?.terms) return signed(line, cell, 1);
  if (cell.terms.length !== TERM_LINES.length) throw new InputError('a calculated figure without its two terms: ' + line + ' ' + cell.end);
  return cell.terms.flatMap((t, i) => signed(TERM_LINES[i][0], t, TERM_LINES[i][1]));
};
/** Whether a cell is a difference of periods; a calculated one is where its terms are. */
const isDifference = (cell) => !!(cell.parts || cell.terms?.some((t) => t.parts));
const factKey = (line, p) => [line, p.accn, p.start || '', p.end, p.val].join('|');

/**
 * Names the concept of every fact of a firm. The statements name one concept per cell, that of its first part; the other parts are named by
 * the cell whose first part they are, and otherwise any concept the firm uses for this line may answer, if the filing carries exactly
 * this amount for exactly this period under it.
 * @param {object} firm One line of statements.ndjson.
 * @returns {{facts: Map<string, object>, concepts: Object<string, Set<string>>}} Fact key -> fact with its named concept or null, and the CIK it was filed under where two
 *   registrants were joined (lib/sec-registrant-join.js); line -> concepts of the firm.
 */
function firmFacts(firm) {
  const facts = new Map(), concepts = Object.fromEntries([...LINES, ...TERM_LINES.map(([l]) => l)].map((l) => [l, new Set()]));
  for (const table of ['quarters', 'years']) for (const row of firm[table] || []) for (const line of LINES) {
    const cell = row[line];
    for (const { line: own, p, first } of partsOf(line, cell)) {
      const key = factKey(own, p), named = first && first.concept && !first.concept.startsWith('@') ? first.concept : null;
      const f = facts.get(key) || facts.set(key, { line: own, accn: p.accn, start: p.start, end: p.end, value: p.val, unit: cell.unit, concept: null, filed: null, ...(p.cik && { cik: p.cik }), tables: new Set() }).get(key);
      f.concept ||= named; f.filed ||= (first && cell.accn === p.accn && cell.filed) || null; f.tables.add(table);
      if (isDifference(cell)) f.derives = true;
      if (named) concepts[own].add(named);
      if (named && own === 'revenue') concepts[TERM_LINES[0][0]].add(named); // the nine months behind a term can stand under a name that only the revenue itself shows
    }
  }
  return { facts, concepts };
}

/**
 * Settles the precision of one fact.
 * @param {object} store Result of precisionStore. @param {object} fact Entry of firmFacts. @param {Set<string>} concepts Concepts the firm uses for the line.
 * @returns {object} The fact with concept, precision and cause.
 */
function settle(store, fact, concepts) {
  const as = (concept) => ({ concept, ...P.lookUp(store, { ...fact, concept }) });
  if (fact.concept) return { ...fact, ...as(fact.concept) };
  const answers = [...concepts].sort().map(as), found = answers.filter((a) => a.precision);
  const none = (cause) => ({ ...fact, concept: '@' + fact.line, precision: null, cause });
  if (!store.filings.has(fact.accn)) return none('filing-not-in-input');
  if (answers.some((a) => a.cause === 'two-values-filed')) return none('two-values-filed');
  // An amount found as filed goes before one found only with the opposite sign; among several concepts the coarsest answer counts.
  const plain = found.filter((a) => !a.precision.turned);
  if (found.length) return { ...fact, ...(plain.length ? plain : found).reduce((a, b) => (b.precision.halfUnit > a.precision.halfUnit ? b : a)) };
  if (answers.some((a) => a.cause === 'decimals-not-stated')) return none('decimals-not-stated');
  return none(answers.some((a) => a.cause === 'rows-not-carried') ? 'rows-not-carried' : 'concept-of-the-part-not-carried');
}

/** The old rule for a derived quarter, from the stored step: 0.5 x smallest unit x parts (x printed rows); for a calculated one that of both terms added up. */
function oldQuarter(cell) {
  if (cell.terms) { const uncertainty = cell.terms.reduce((a, t) => a + 0.5 * t.step * (t.parts?.length || 1), 0); return { stands: !(uncertainty > OLD_SHARE * Math.abs(amount(cell))), uncertainty }; }
  const plain = 0.5 * cell.step * cell.parts.length, rows = plain ? Math.max(1, Math.round(cell.uncertainty / plain)) : 1;
  return { stands: !(plain * rows > OLD_SHARE * Math.abs(amount(cell))), uncertainty: plain * rows };
}

/** The old rounding of a sum: half the largest step of the cells for every part left; parts of equal period and amount cancel whatever their filing. */
function oldSumUncertainty(all) {
  const cells = all.flatMap((c) => c.terms || [c]); // a calculated gross profit is rounded as its revenue and its cost are
  const left = new Map(), step = Math.max(0, ...cells.map((c) => c.step || 0));
  for (const c of cells) (c.parts || [{ start: c.start, end: c.end, val: c.value }]).forEach((p, i) => { const k = p.start + '|' + p.end + '|' + p.val; left.set(k, (left.get(k) || 0) + (i ? -1 : 1)); });
  return 0.5 * step * [...left.values()].reduce((a, k) => a + Math.abs(k), 0);
}

/** The quarters of a printed year where both rules can compare them, or null. */
function fourOf(year, end, quarters, line) {
  if (!has(year)) return null;
  const i = quarters.findIndex((q) => near(q.end, end)), four = i < 0 ? [] : quarters.slice(i, i + 4);
  if (four.length < 4 || four.some((q) => amount(q[line]) === null) || !near(four[3][line].start, year.start)) return null;
  return four;
}

/** The newest twelve months under one rule: the printed year where the newest quarter ends one, else the sum of four quarters. */
function twelveMonths(quarters, years, line, { sum, confirms, printed }) {
  const rows = quarters.slice(0, 4);
  if (rows.length < 4) return { value: null, reason: 'fewer-than-four-quarters' };
  const bad = rows.findIndex((r) => amount(r[line]) === null);
  if (bad >= 0) return { value: null, reason: 'quarter-' + (bad + 1) + ':' + rows[bad][line].reason };
  const cells = rows.map((r) => r[line]);
  for (let i = 0; i < 3; i++) { const gap = dayNo(cells[i].start) - dayNo(cells[i + 1].end); if (gap < 0 || gap > END_TOL) return { value: null, reason: 'quarters-do-not-adjoin' }; }
  // As in the statements: no sum joins a quarter of the newest filing with older ones it speaks against; a printed year of the same end stands for itself.
  const late = cells.findIndex((c, i) => i < 3 && c.settledByNewestFiling);
  if (late >= 0 && !(has(years[0]?.[line]) && years[0].end === quarters[0].end)) return { value: null, reason: 'quarter-' + (late + 2) + ':later-filing-gives-another-sum' };
  const total = sum(cells), year = years[0]?.[line];
  if (!has(year) || years[0].end !== quarters[0].end) return total;
  const answer = confirms(year, cells, total);
  return answer === 'does-not-fit' ? { value: null, reason: NO_YEAR_SUM } : { ...printed(year), ...(!year.terms && { state: 'printed-year' }), unchecked: answer !== 'fits' };
}

/** The first gap in eight quarters of a line, or null when all stand. */
function gapInEight(firm, quarters, line) {
  if (firm.status !== 'ok') return firm.status;
  for (let i = 0; i < SET_QUARTERS; i++) {
    if (!quarters[i]) return 'fewer-than-eight-quarters-filed';
    if (!has(quarters[i][line])) return quarters[i][line].reason;
    if (i && Math.abs(dayNo(quarters[i - 1].end) - dayNo(quarters[i].end)) > MAX_GAP) return 'quarters-do-not-adjoin';
  }
  return null;
}

/**
 * Growth, margins and one other ratio of a firm's quarters and newest twelve months, to count what the limits on their uncertainty empty.
 * @param {object[]} quarters Rows with figures, newest first. @param {Object<string, object>} sums Line -> newest twelve months as a figure.
 * @returns {object[]} kind, name, span, value and reason of each; growth is that of revenue, the ratio operating cash flow to net income.
 */
function ratesOf(quarters, sums) {
  const out = [], add = (kind, name, span, r) => out.push({ kind, name, span, value: r.value, reason: r.reason || null, derived: r.derived, uncertainty: r.uncertainty });
  const rows = [...quarters.map((q) => ['quarter', q]), ['twelve-months', sums]];
  for (const [span, row] of rows) {
    for (const line of ['grossProfit', 'operatingIncome', 'netIncome']) add('margin', line, span, P.safeRatio(row[line], row.revenue, { kind: 'margin' }));
    add('ratio', 'operatingCashFlow/netIncome', span, P.safeRatio(row.operatingCashFlow, row.netIncome, { kind: 'ratio' }));
  }
  for (const q of quarters) { const ago = quarters.find((x) => Math.abs(dayNo(q.end) - dayNo(x.end) - 365) <= 10); if (ago) add('growth', 'revenue', 'quarter', P.safeGrowth(q.revenue, ago.revenue)); }
  return out;
}

/**
 * Judges one firm under both rules.
 * @param {object} firm One line of statements.ndjson. @param {object} store Result of precisionStore.
 * @returns {{facts: object[], quarters: object[], years: object[], sums: object[], rates: object[], eight: object, inconsistent: string[]}} Old and new verdict of every
 *   derived quarter, year check and newest twelve-month sum; the first gap of each line in eight quarters; cells the old rule does not reproduce.
 */
function judgeFirm(firm, store) {
  const { facts, concepts } = firmFacts(firm), settled = new Map([...facts].map(([k, f]) => [k, settle(store, f, concepts[f.line])]));
  const signedOf = (line, cell) => partsOf(line, cell).map(({ line: own, p, sign }) => ({ ...settled.get(factKey(own, p)), sign }));
  /** A figure the statements give for itself: printed, or calculated from the printed figures of one period. */
  const ownFigure = (line, cell) => { const parts = signedOf(line, cell); return cell.terms ? P.calculatedFigure(parts) : P.printedFigure(parts[0]); };
  /** The year check needs the amount also where the year itself is too rough to be shown. */
  const forCheck = (figure) => ({ ...figure, value: amount(figure) });
  const out = { facts: [...settled.values()], quarters: [], years: [], sums: [], rates: [], eight: {}, inconsistent: [] };
  const oldQ = (firm.quarters || []).map((q) => ({ ...q })), oldY = firm.years || [];
  const newQ = oldQ.map((q) => ({ ...q }));
  for (const row of newQ) for (const line of LINES) {
    const cell = row[line], parts = signedOf(line, cell);
    if (!parts.length) continue;
    if (!cell.parts && !cell.terms) { row[line] = { ...cell, ...P.printedFigure(parts[0]) }; continue; }
    const fresh = cell.terms ? P.calculatedFigure(parts) : P.deriveFigure(parts[0], parts.slice(1)), before = oldQuarter(cell);
    if (before.stands !== has(cell) || (!has(cell) && cell.reason !== ROUGH)) out.inconsistent.push([firm.cik, row.end, line, cell.reason || 'filled'].join(' '));
    // The old rule settled two ways to this quarter with a unit it guessed; the ways are not in the input, but the guess can be held against the filed one.
    const settledWith = !cell.settledRounding ? null : parts.some((p) => !p.precision) ? 'unknown' : parts.some((p) => 2 * p.precision.halfUnit < cell.step) ? 'unit-was-too-large' : 'unit-confirmed';
    row[line] = { start: cell.start, end: cell.end, unit: cell.unit, ...(cell.settledByNewestFiling && { settledByNewestFiling: true }), ...(settledWith === 'unit-was-too-large' && has(fresh) ? P.refuseFigure(fresh, WAYS_OPEN) : fresh) };
    out.quarters.push({ line, end: row.end, amount: amount(cell), old: has(cell), oldReason: cell.reason || null, was: before.uncertainty, row, derivation: cell.derivation,
      settledWith, fresh });
  }
  // Year checks with the consequence the statements draw today: the four quarters are emptied. Where a precision is
  // unknown and the year therefore proves nothing, only the derived ones go.
  oldY.forEach((y) => LINES.forEach((line) => {
    const four = fourOf(y[line], y.end, oldQ, line);
    if (!four) return;
    const year = y[line], at = oldQ.indexOf(four[0]), mine = newQ.slice(at, at + 4);
    const total = four.reduce((a, q) => a + amount(q[line]), 0), size = Math.max(Math.abs(year.value), ...four.map((q) => Math.abs(amount(q[line]))));
    const old = Math.abs(total - year.value) <= Math.max(OLD_YEAR_SHARE * size, oldSumUncertainty(four.map((q) => q[line]))) ? 'fits' : 'does-not-fit';
    const check = P.yearCheck(forCheck(ownFigure(line, year)), mine.map((q) => q[line]));
    out.years.push({ line, end: y.end, year: year.value, old, ...check });
    if (check.state === 'not-checkable') mine.forEach((q, i) => { if (isDifference(four[i][line])) q[line] = { ...P.refuseFigure(q[line], YEAR_OPEN), byYear: y.end }; });
    if (check.state !== 'does-not-fit') return;
    for (const q of mine) q[line] = { value: null, reason: NO_YEAR_SUM, byYear: y.end };
  }));
  for (const q of out.quarters) { const now = q.row[q.line]; delete q.row; q.now = has(now); q.reason = q.now ? null : now.reason; }
  const oldRule = { sum(cells) { const value = cells.reduce((a, c) => a + amount(c), 0), u = oldSumUncertainty(cells); return u > OLD_SHARE_SUM * Math.abs(value) ? { value: null, reason: ROUGH, derived: value } : { value }; },
    confirms: (year, cells) => (Math.abs(year.value - cells.reduce((a, c) => a + amount(c), 0)) <= Math.max(OLD_YEAR_SHARE * Math.abs(year.value), oldSumUncertainty(cells)) ? 'fits' : 'does-not-fit'), printed: ({ value }) => ({ value }) };
  const newRule = (line) => { const printed = (year) => ownFigure(line, year); return { sum: P.sumFigures, printed, confirms: (year, cells) => P.yearCheck(forCheck(printed(year)), cells).state }; };
  const newest = {};
  for (const line of LINES) {
    if (!oldQ.length) continue;
    const old = twelveMonths(oldQ, oldY, line, oldRule), now = twelveMonths(newQ, oldY, line, newRule(line)), stored = firm.derived?.ttm?.[line];
    newest[line] = now;
    if (has(old) !== has(stored) || (has(old) && old.value !== stored.value)) out.inconsistent.push([firm.cik, 'twelve months', line, old.reason, stored?.reason].join(' '));
    out.sums.push({ line, end: oldQ[0].end, amount: amount(old) ?? amount(now), old: has(old), oldReason: old.reason || null, now: has(now), reason: has(now) ? null : now.reason, unchecked: now.unchecked || false, parts: now.parts || [], uncertainty: now.uncertainty ?? null });
  }
  if (oldQ.length) out.rates = ratesOf(newQ, newest);
  const noYearCheck = newQ.map((q, i) => Object.fromEntries([['end', q.end], ...LINES.map((l) => [l, q[l].byYear ? out.quarters.find((x) => x.line === l && x.end === q.end)?.fresh || oldQ[i][l] : q[l]])]));
  for (const line of SET_LINES) out.eight[line] = { old: gapInEight(firm, oldQ, line), now: gapInEight(firm, newQ, line), beforeYearCheck: gapInEight(firm, noYearCheck, line) };
  return out;
}

/** Reads a file that must be there and whole. */
function read(file) {
  try { const raw = fs.readFileSync(file); return (file.endsWith('.gz') ? zlib.gunzipSync(raw) : raw).toString('utf8'); } catch (e) { throw new InputError('cannot read ' + file + ': ' + e.message); }
}
/** Parses JSON or names the file that is broken. */
function parse(text, name) {
  try { return JSON.parse(text); } catch (e) { throw new InputError('not valid JSON: ' + name + ': ' + e.message); }
}

/** The firms and the ticker of each. */
function readStatements(dir) {
  const listings = parse(read(path.join(dir, 'listings.json')), 'listings.json');
  const firms = read(path.join(dir, 'statements.ndjson.gz')).split('\n').filter(Boolean).map((l, i) => parse(l, 'statements line ' + (i + 1)));
  if (!Array.isArray(listings) || !listings.length || !firms.length) throw new InputError('no listings or no statements in ' + dir);
  const byCik = new Map(firms.map((f) => [f.cik, f]));
  for (const l of listings) if (!byCik.has(l.cik)) throw new InputError('listing without statements: ' + l.ticker);
  return { listings: listings.map(({ ticker, cik }) => ({ ticker, cik })), firms };
}

/** Reads the precision files one after another and keeps the rows of wanted concepts; filings they lack come from the instances. */
function readPrecision(dir, wanted, instances) {
  let names;
  try { names = fs.readdirSync(dir).filter((n) => PERIOD_FILE.test(n)).sort(); } catch (e) { throw new InputError('cannot read ' + dir + ': ' + e.message); }
  if (!names.length) throw new InputError('no precision files in ' + dir);
  const filings = new Set(), rows = [];
  let firstDay = '99999999', carried = 0, fromInstances = 0;
  if (instances && !fs.existsSync(instances)) throw new InputError('no such folder: ' + instances);
  for (const name of names) {
    const t = parse(read(path.join(dir, name)), name);
    if (!Array.isArray(t.sub) || !Array.isArray(t.num) || !t.sub.length || !t.num.length || !t.columns?.num || !t.columns?.sub) throw new InputError('unexpected form: ' + name);
    const accn = t.columns.sub.indexOf('adsh'), filed = t.columns.sub.indexOf('filed'), of = t.columns.num.indexOf('adsh'), tag = t.columns.num.indexOf('tag');
    if (accn < 0 || filed < 0) throw new InputError('column adsh or filed missing: ' + name);
    for (const s of t.sub) { filings.add(s[accn]); if (s[filed] < firstDay) firstDay = s[filed]; }
    const fact = P.factReader(t.columns.num);
    for (const r of t.num) if (wanted.get(r[of])?.has(r[tag])) { const f = fact(r); if (f) rows.push(f); }
  }
  for (const [accn, tags] of wanted) {
    const file = instances && path.join(instances, tags.cik, accn + '.xml.gz');
    if (!file || !fs.existsSync(file)) continue;
    carried++;
    if (filings.has(accn)) continue;
    for (const f of P.instanceFacts(read(file), { cik: tags.cik, accn })) if (tags.has(f.concept.replace(/^[^:]*:/, ''))) rows.push(f);
    filings.add(accn); fromInstances++;
  }
  if (instances && !carried) throw new InputError('none of the wanted filings in ' + instances);
  // A filing whose day no cell names is listed too: that it is older than the sets is then not proven.
  const missing = [...wanted].filter(([accn, tags]) => !filings.has(accn) && !(tags.filed && tags.filed.replace(/-/g, '') < firstDay)).map(([accn, tags]) => ({ cik: tags.cik, accn }));
  return { store: P.precisionStore(rows, { filings }), files: names, filings: filings.size, rows: rows.length, fromInstances, firstDay, missing };
}

/** Old against new for a list of verdicts, with the reasons of every change. */
function compare(list) {
  const out = { checked: list.length, old: 0, now: 0, kept: 0, filledToEmpty: 0, emptyToFilled: 0, whyEmptied: {}, whyFilled: {} };
  for (const x of list) {
    if (x.old) out.old++;
    if (x.now) out.now++;
    if (x.old && x.now) out.kept++;
    if (x.old && !x.now) { out.filledToEmpty++; bump(out.whyEmptied, x.reason); }
    if (!x.old && x.now) { out.emptyToFilled++; bump(out.whyFilled, 'was:' + x.oldReason); }
  }
  return out;
}

/**
 * Counts the verdicts of all firms.
 * @param {Array<{ticker: string, cik: string}>} listings Listings. @param {Map<string, object>} judged CIK -> result of judgeFirm.
 * @returns {{report: object, changes: object[]}} Report without the input block, and every changed figure, largest first.
 */
function summarise(listings, judged) {
  const report = { derivedQuarters: {}, twelveMonths: {}, yearChecks: {}, uncertaintyLimits: {}, eightQuarters: {}, factsWithoutPrecision: {}, settledRounding: {} }, changes = [], all = [...judged.values()];
  const ticker = new Map(listings.map((l) => [l.cik, l.ticker]));
  for (const line of LINES) {
    report.derivedQuarters[line] = compare(all.flatMap((f) => f.quarters.filter((q) => q.line === line)));
    const sums = all.flatMap((f) => f.sums.filter((q) => q.line === line));
    report.twelveMonths[line] = { ...compare(sums), printedYearNotCheckable: sums.filter((s) => s.now && s.unchecked).length };
    const years = all.flatMap((f) => f.years.filter((q) => q.line === line)), y = report.yearChecks[line] = { checked: years.length, old: {}, now: {}, holdsByConstruction: 0, notCheckable: {} };
    for (const c of years) { bump(y.old, c.old); bump(y.now, c.state); if (c.identity) y.holdsByConstruction++; if (c.state === 'not-checkable') bump(y.notCheckable, c.reason); if (c.state === 'does-not-fit' && c.reason) y.misfitOfUnknownPrecision = (y.misfitOfUnknownPrecision || 0) + 1; }
  }
  for (const r of all.flatMap((f) => f.rates)) {
    const c = (report.uncertaintyLimits[r.kind + ' ' + r.name + ' ' + r.span] ||= { stand: 0, emptiedByLimit: 0, emptyForOtherReasons: 0 });
    c[r.value !== null ? 'stand' : r.reason === 'uncertainty-too-large' ? 'emptiedByLimit' : 'emptyForOtherReasons']++;
  }
  for (const [cik, f] of judged) for (const [kind, list] of [['quarter', f.quarters], ['twelve-months', f.sums]]) for (const x of list) if (x.old !== x.now) {
    changes.push({ ticker: ticker.get(cik) || cik, line: x.line, kind, end: x.end, change: x.now ? 'filled' : 'emptied', amount: x.amount, why: x.now ? 'was:' + x.oldReason : x.reason,
      uncertaintyOld: x.was ?? null, uncertaintyNew: (x.fresh || x).uncertainty ?? null, parts: ((x.fresh || x).parts || []).map((p) => ({ sign: p.sign, accn: p.accn, start: p.start, end: p.end, value: p.value, halfUnit: p.precision?.halfUnit ?? null, cause: p.cause || null })) });
  }
  changes.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || (a.ticker < b.ticker ? -1 : 1));
  report.largestChanges = changes.slice(0, 10);
  report.largestChangesWithoutMissingDownload = changes.filter((c) => !c.why.endsWith('filing-not-in-input')).slice(0, 10);
  const eight = report.eightQuarters = { listings: listings.length, old: 0, now: 0, nowWithoutYearCheck: 0, lost: 0, gained: 0, firstReasonOfLoss: {}, byLine: {} };
  for (const l of listings) {
    const e = judged.get(l.cik).eight, first = (k) => SET_LINES.map((n) => e[n][k]).find(Boolean) || null;
    if (!first('old')) eight.old++;
    if (!first('now')) eight.now++;
    if (!first('beforeYearCheck')) eight.nowWithoutYearCheck++;
    if (!first('old') && first('now')) { eight.lost++; bump(eight.firstReasonOfLoss, first('now')); }
    if (first('old') && !first('now')) eight.gained++;
    for (const n of SET_LINES) { const b = eight.byLine[n] ||= { old: 0, now: 0 }; if (!e[n].old) b.old++; if (!e[n].now) b.now++; }
  }
  const facts = all.flatMap((f) => f.facts), count = (list) => { const o = { facts: list.length, stated: 0, ambiguous: 0, exact: 0, without: 0, cause: {}, filingsNotInInput: 0 }, gone = new Set(); for (const f of list) { if (f.precision) { o.stated++; if (f.precision.ambiguous) o.ambiguous++; if (f.precision.halfUnit === 0) o.exact++; } else { o.without++; bump(o.cause, f.cause); if (f.cause === 'filing-not-in-input') gone.add(f.accn); } } o.filingsNotInInput = gone.size; return o; };
  report.factsWithoutPrecision = { all: count(facts), ofTheQuarters: count(facts.filter((f) => f.tables.has('quarters'))), behindDerivedQuarters: count(facts.filter((f) => f.derives)), onlyInYears: count(facts.filter((f) => !f.tables.has('quarters'))) };
  for (const q of all.flatMap((f) => f.quarters)) if (q.settledWith) bump(report.settledRounding, q.settledWith);
  return { report, changes };
}

/** Runs the report; returns the exit code. */
function main(argv) {
  const opt = { out: 'outputs/filed-precision' }, usage = 'usage: node scripts/filed-precision-report.js --statements <dir> --precision <dir> [--instances <dir>] [--out <dir>]';
  for (let i = 0; i < argv.length; i += 2) {
    const name = /^--(statements|precision|instances|out)$/.exec(argv[i])?.[1];
    if (!name || !argv[i + 1] || argv[i + 1].startsWith('--')) { console.error(usage); return 2; }
    opt[name] = argv[i + 1];
  }
  if (!opt.statements || !opt.precision) { console.error(usage); return 2; }
  try {
    const { listings, firms } = readStatements(opt.statements), wanted = new Map();
    for (const firm of firms) { const { facts, concepts } = firmFacts(firm); for (const f of facts.values()) { const tags = wanted.get(f.accn) || wanted.set(f.accn, Object.assign(new Set(), { cik: f.cik || firm.cik })).get(f.accn); tags.filed ||= f.filed; for (const c of concepts[f.line]) for (const one of c.split(' + ')) tags.add(one.replace(/^[^:]*:/, '')); } }
    const { store, files, filings, rows, fromInstances, firstDay, missing } = readPrecision(opt.precision, wanted, opt.instances), judged = new Map(firms.map((f) => [f.cik, judgeFirm(f, store)]));
    const all = [...judged.values()], inconsistent = all.flatMap((f) => f.inconsistent), named = all.flatMap((f) => f.facts);
    if (inconsistent.length) throw new InputError('the old rule does not give what the statements hold, ' + inconsistent.length + ' cells, first: ' + inconsistent.slice(0, 3).join('; '));
    // The rounded dates of the data sets are read right only if nearly every filed amount is found under its printed period.
    const right = named.filter((f) => f.precision).length, off = named.filter((f) => f.cause === 'period-not-in-filing').length;
    if (!(right / (right + off) >= MIN_PERIOD_MATCH)) throw new InputError('periods do not match: ' + off + ' of ' + (right + off));
    const { report, changes } = summarise(listings, judged);
    const full = { input: { statements: path.basename(opt.statements), asOf: firms[0].asOf, firms: firms.length, precisionFiles: files, filings, firstDay, fromInstances, missingFilings: missing.length, rows, periodsFound: right, periodsNotFound: off }, ...report };
    fs.mkdirSync(opt.out, { recursive: true });
    fs.writeFileSync(path.join(opt.out, 'report.json'), JSON.stringify(full, null, 2) + '\n');
    fs.writeFileSync(path.join(opt.out, 'missing-filings.json'), JSON.stringify(missing) + '\n');
    const cell = (v) => (/[",\n]/.test(String(v ?? '')) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v ?? ''));
    const columns = ['ticker', 'line', 'kind', 'end', 'change', 'amount', 'why', 'uncertaintyOld', 'uncertaintyNew'];
    fs.writeFileSync(path.join(opt.out, 'changes.csv'), [columns.join(','), ...changes.map((c) => columns.map((k) => cell(c[k])).join(','))].join('\n') + '\n');
    console.log(JSON.stringify(full, null, 1));
    return 0;
  } catch (e) {
    if (e instanceof InputError || /^\[filed-precision\]/.test(e.message)) { console.error('[filed-precision-report] ' + e.message); return 1; }
    throw e;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { firmFacts, judgeFirm, summarise, main };
