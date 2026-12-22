'use strict';
/**
 * scripts/filed-precision-report.js: what the rule of lib/filed-precision.js changes in the official US statements (W17 b2, shadow).
 *
 * Reads  --statements <dir>  listings.json and statements.ndjson.gz (one line per firm with quarters and years)
 *        --precision <dir>   YYYY-MM.json.gz and YYYYqN.json.gz, cut from SEC's notes data sets (sub: filings, num: facts with dcml)
 *        --instances <dir>   optional: <CIK>/<accession number>.xml.gz as scripts/sec-instance-fetch.js writes them, for filings the sets do not hold yet
 * Writes --out <dir>         report.json, changes.csv and missing-filings.json (filings behind the quarters; input of sec-instance-fetch.js --filings); default outputs/filed-precision
 *
 * Both rules are computed from the same statements: the old one from the step stored at each cell, the new one from the filed decimals.
 * The files are read one after another and only rows of the concepts behind the six lines are kept. No vendor figure is read.
 * Exit: 0 ok, 1 unreadable or inconsistent input, 2 wrong arguments.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const P = require('../lib/filed-precision.js');

const LINES = Object.freeze(['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'operatingCashFlow', 'capex']);
const SET_LINES = Object.freeze(['revenue', 'operatingIncome', 'netIncome']);
const SET_QUARTERS = 8, MAX_GAP = 125, END_TOL = 3; // as the report of the official statements counts eight quarters
const OLD_SHARE = 0.01, OLD_SHARE_SUM = 0.005, OLD_YEAR_SHARE = 0.01;
const MIN_PERIOD_MATCH = 0.99; // below this the reading of the rounded dates is wrong and nothing may be concluded
const PERIOD_FILE = /^\d{4}(-\d{2}|q[1-4])\.json\.gz$/;
const ROUGH = 'rounding-uncertainty-too-large', NO_YEAR_SUM = 'quarters-do-not-add-up-to-the-year', WAYS_OPEN = 'two-ways-agreed-only-under-a-larger-unit';

const dayNo = (d) => Date.parse(d + 'T00:00:00Z') / 86400000;
const near = (a, b) => Math.abs(dayNo(a) - dayNo(b)) <= END_TOL;
const has = (cell) => !!cell && cell.value !== null && cell.value !== undefined;
const amount = (cell) => (has(cell) ? cell.value : cell?.derived ?? null);
const bump = (o, key, n = 1) => { o[key] = (o[key] || 0) + n; };
class InputError extends Error {}

/** The facts behind a cell: its parts, or the cell itself when it is printed. */
const factsOf = (cell) => (cell?.parts ? cell.parts : has(cell) && cell.accn ? [{ start: cell.start, end: cell.end, accn: cell.accn, val: cell.value }] : []);
const factKey = (line, p) => [line, p.accn, p.start || '', p.end, p.val].join('|');

/**
 * Names the concept of every fact of a firm. The statements name one concept per cell, that of its first part; the other parts are named by
 * the cell whose first part they are, and otherwise any concept the firm uses for this line may answer, if the filing carries exactly
 * this amount for exactly this period under it.
 * @param {object} firm One line of statements.ndjson.
 * @returns {{facts: Map<string, object>, concepts: Object<string, Set<string>>}} Fact key -> fact with its named concept or null; line -> concepts of the firm.
 */
function firmFacts(firm) {
  const facts = new Map(), concepts = Object.fromEntries(LINES.map((l) => [l, new Set()]));
  for (const table of ['quarters', 'years']) for (const row of firm[table] || []) for (const line of LINES) {
    const cell = row[line];
    factsOf(cell).forEach((p, i) => {
      const key = factKey(line, p), named = i === 0 && cell.concept && !cell.concept.startsWith('@') ? cell.concept : null;
      const f = facts.get(key) || facts.set(key, { line, accn: p.accn, start: p.start, end: p.end, value: p.val, unit: cell.unit, concept: null, tables: new Set() }).get(key);
      f.concept ||= named; f.tables.add(table);
      if (cell.parts) f.derives = true;
      if (named) concepts[line].add(named);
    });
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
  if (found.length) return { ...fact, ...found.reduce((a, b) => (b.precision.halfUnit > a.precision.halfUnit ? b : a)) };
  if (answers.some((a) => a.cause === 'decimals-not-stated')) return none('decimals-not-stated');
  return none(answers.some((a) => a.cause === 'rows-not-carried') ? 'rows-not-carried' : 'concept-of-the-part-not-carried');
}

/** The old rule for a derived quarter, from the stored step: 0.5 x smallest unit x parts (x printed rows). */
function oldQuarter(cell) {
  const plain = 0.5 * cell.step * cell.parts.length, rows = plain ? Math.max(1, Math.round(cell.uncertainty / plain)) : 1;
  return { stands: !(plain * rows > OLD_SHARE * Math.abs(amount(cell))), uncertainty: plain * rows };
}

/** The old rounding of a sum: half the largest step of the cells for every part left; parts of equal period and amount cancel whatever their filing. */
function oldSumUncertainty(cells) {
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
function twelveMonths(quarters, years, line, { sum, confirms }) {
  const rows = quarters.slice(0, 4);
  if (rows.length < 4) return { value: null, reason: 'fewer-than-four-quarters' };
  const bad = rows.findIndex((r) => amount(r[line]) === null);
  if (bad >= 0) return { value: null, reason: 'quarter-' + (bad + 1) + ':' + rows[bad][line].reason };
  const cells = rows.map((r) => r[line]);
  for (let i = 0; i < 3; i++) { const gap = dayNo(cells[i].start) - dayNo(cells[i + 1].end); if (gap < 0 || gap > END_TOL) return { value: null, reason: 'quarters-do-not-adjoin' }; }
  const total = sum(cells), year = years[0]?.[line];
  if (!has(year) || years[0].end !== quarters[0].end) return total;
  const answer = confirms(year, cells, total);
  return answer === 'does-not-fit' ? { value: null, reason: NO_YEAR_SUM } : { value: year.value, state: 'printed-year', unchecked: answer !== 'fits' };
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

/** The most telling cause of a figure whose precision is unknown: our own missing download first. */
const causeOf = (unstated) => { const c = (unstated || []).map((p) => p.cause); return c.includes('filing-not-in-input') ? 'filing-not-in-input' : c[0] || 'unknown'; };
const reasonOf = (cell) => cell.reason + (cell.unstated ? ':' + causeOf(cell.unstated) : '');

/**
 * Judges one firm under both rules.
 * @param {object} firm One line of statements.ndjson. @param {object} store Result of precisionStore.
 * @returns {{facts: object[], quarters: object[], years: object[], sums: object[], eight: object, inconsistent: string[]}} Old and new verdict of every
 *   derived quarter, year check and newest twelve-month sum; the first gap of each line in eight quarters; cells the old rule does not reproduce.
 */
function judgeFirm(firm, store) {
  const { facts, concepts } = firmFacts(firm), settled = new Map([...facts].map(([k, f]) => [k, settle(store, f, concepts[f.line])]));
  const factOf = (line, p) => settled.get(factKey(line, p));
  const out = { facts: [...settled.values()], quarters: [], years: [], sums: [], eight: {}, inconsistent: [] };
  const oldQ = (firm.quarters || []).map((q) => ({ ...q })), oldY = (firm.years || []).map((y) => ({ ...y }));
  const newQ = oldQ.map((q) => ({ ...q })), newY = oldY.map((y) => ({ ...y }));
  for (const row of newQ) for (const line of LINES) {
    const cell = row[line], parts = factsOf(cell).map((p) => factOf(line, p));
    if (!parts.length) continue;
    if (!cell.parts) { row[line] = { ...cell, ...P.printedFigure(parts[0]) }; continue; }
    const fresh = P.deriveFigure(parts[0], parts.slice(1)), before = oldQuarter(cell);
    if (before.stands !== has(cell) || (!has(cell) && cell.reason !== ROUGH)) out.inconsistent.push([firm.cik, row.end, line, cell.reason || 'filled'].join(' '));
    // The old rule settled two ways to this quarter with a unit it guessed; the ways are not in the input, but the guess can be held against the filed one.
    const settledWith = !cell.settledRounding ? null : parts.some((p) => !p.precision) ? 'unknown' : parts.some((p) => 2 * p.precision.halfUnit < cell.step) ? 'unit-was-too-large' : 'unit-confirmed';
    row[line] = { start: cell.start, end: cell.end, unit: cell.unit, ...(settledWith === 'unit-was-too-large' && has(fresh) ? { ...fresh, value: null, reason: WAYS_OPEN, derived: fresh.value } : fresh) };
    out.quarters.push({ line, end: row.end, amount: amount(cell), old: has(cell), oldReason: cell.reason || null, was: before.uncertainty, row, derivation: cell.derivation,
      settledWith, fresh });
  }
  // Year checks with the consequence the statements draw today: the four quarters are emptied, and the year too unless it was restated.
  newY.forEach((y, k) => LINES.forEach((line) => {
    const four = fourOf(oldY[k][line], y.end, oldQ, line);
    if (!four) return;
    const year = y[line], at = oldQ.indexOf(four[0]), mine = newQ.slice(at, at + 4);
    const total = four.reduce((a, q) => a + amount(q[line]), 0), size = Math.max(Math.abs(year.value), ...four.map((q) => Math.abs(amount(q[line]))));
    const old = Math.abs(total - year.value) <= Math.max(OLD_YEAR_SHARE * size, oldSumUncertainty(four.map((q) => q[line]))) ? 'fits' : 'does-not-fit';
    const check = P.yearCheck(P.printedFigure(factOf(line, factsOf(year)[0])), mine.map((q) => q[line]));
    out.years.push({ line, end: y.end, year: year.value, old, ...check, cause: check.reason === 'precision-not-stated' ? causeOf([year, ...four.map((q) => q[line])].flatMap((c) => factsOf(c).map((p) => factOf(line, p))).filter((p) => !p.precision)) : null });
    if (check.state !== 'does-not-fit') return;
    for (const q of mine) q[line] = { value: null, reason: NO_YEAR_SUM, byYear: y.end };
    if (!year.restated) y[line] = { value: null, reason: NO_YEAR_SUM };
  }));
  for (const q of out.quarters) { const now = q.row[q.line]; delete q.row; q.now = has(now); q.reason = q.now ? null : reasonOf(now); }
  const oldRule = { sum(cells) { const value = cells.reduce((a, c) => a + amount(c), 0), u = oldSumUncertainty(cells); return u > OLD_SHARE_SUM * Math.abs(value) ? { value: null, reason: ROUGH, derived: value } : { value }; },
    confirms: (year, cells) => (Math.abs(year.value - cells.reduce((a, c) => a + amount(c), 0)) <= Math.max(OLD_YEAR_SHARE * Math.abs(year.value), oldSumUncertainty(cells)) ? 'fits' : 'does-not-fit') };
  const newRule = (line) => ({ sum: P.sumFigures, confirms: (year, cells) => P.yearCheck(P.printedFigure(factOf(line, factsOf(year)[0])), cells).state });
  for (const line of LINES) {
    if (!oldQ.length) continue;
    const old = twelveMonths(oldQ, oldY, line, oldRule), now = twelveMonths(newQ, newY, line, newRule(line)), stored = firm.derived?.ttm?.[line];
    if (has(old) !== has(stored) || (has(old) && old.value !== stored.value)) out.inconsistent.push([firm.cik, 'twelve months', line, old.reason, stored?.reason].join(' '));
    out.sums.push({ line, end: oldQ[0].end, amount: amount(old) ?? amount(now), old: has(old), oldReason: old.reason || null, now: has(now), reason: has(now) ? null : reasonOf(now), unchecked: now.unchecked || false, parts: now.parts || [], uncertainty: now.uncertainty ?? null });
  }
  const noYearCheck = newQ.map((q, i) => Object.fromEntries([['end', q.end], ...LINES.map((l) => [l, q[l].byYear ? out.quarters.find((x) => x.line === l && x.end === q.end)?.fresh || oldQ[i][l] : q[l]])]));
  for (const line of SET_LINES) out.eight[line] = { old: gapInEight(firm, oldQ, line), now: gapInEight(firm, newQ, line) && gapReason(firm, newQ, line), beforeYearCheck: gapInEight(firm, noYearCheck, line) };
  return out;
}

/** The first gap in eight quarters with the cause of an unknown precision. */
function gapReason(firm, quarters, line) {
  const reason = gapInEight(firm, quarters, line), cell = quarters.slice(0, SET_QUARTERS).map((q) => q[line]).find((c) => !has(c));
  return cell && cell.reason === reason ? reasonOf(cell) : reason;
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
  for (const name of names) {
    const t = parse(read(path.join(dir, name)), name);
    if (!Array.isArray(t.sub) || !Array.isArray(t.num) || !t.sub.length || !t.num.length || !t.columns?.num || !t.columns?.sub) throw new InputError('unexpected form: ' + name);
    const accn = t.columns.sub.indexOf('adsh'), of = t.columns.num.indexOf('adsh'), tag = t.columns.num.indexOf('tag');
    if (accn < 0) throw new InputError('column adsh missing: ' + name);
    for (const s of t.sub) filings.add(s[accn]);
    const fact = P.factReader(t.columns.num);
    for (const r of t.num) if (wanted.get(r[of])?.has(r[tag])) { const f = fact(r); if (f) rows.push(f); }
  }
  let fromInstances = 0;
  for (const [accn, tags] of wanted) {
    const file = instances && path.join(instances, tags.cik, accn + '.xml.gz');
    if (!file || filings.has(accn) || !fs.existsSync(file)) continue;
    for (const f of P.instanceFacts(read(file), { cik: tags.cik, accn })) if (tags.has(f.concept.replace(/^[^:]*:/, ''))) rows.push(f);
    filings.add(accn); fromInstances++;
  }
  return { store: P.precisionStore(rows, { filings }), files: names, filings: filings.size, rows: rows.length, fromInstances, missing: [...wanted].filter(([accn, tags]) => tags.behindQuarters && !filings.has(accn)).map(([accn, tags]) => ({ cik: tags.cik, accn })) };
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
  const report = { derivedQuarters: {}, twelveMonths: {}, yearChecks: {}, eightQuarters: {}, factsWithoutPrecision: {}, settledRounding: {} }, changes = [], all = [...judged.values()];
  const ticker = new Map(listings.map((l) => [l.cik, l.ticker]));
  for (const line of LINES) {
    report.derivedQuarters[line] = compare(all.flatMap((f) => f.quarters.filter((q) => q.line === line)));
    const sums = all.flatMap((f) => f.sums.filter((q) => q.line === line));
    report.twelveMonths[line] = { ...compare(sums), printedYearNotCheckable: sums.filter((s) => s.now && s.unchecked).length };
    const years = all.flatMap((f) => f.years.filter((q) => q.line === line)), y = report.yearChecks[line] = { checked: years.length, old: {}, now: {}, holdsByConstruction: 0, notCheckable: {} };
    for (const c of years) { bump(y.old, c.old); bump(y.now, c.state); if (c.identity) y.holdsByConstruction++; if (c.state === 'not-checkable') bump(y.notCheckable, c.cause || c.reason); }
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
    for (const firm of firms) { const { facts, concepts } = firmFacts(firm); for (const f of facts.values()) { const tags = wanted.get(f.accn) || wanted.set(f.accn, Object.assign(new Set(), { cik: firm.cik })).get(f.accn); if (f.tables.has('quarters')) tags.behindQuarters = true; for (const c of concepts[f.line]) for (const one of c.split(' + ')) tags.add(one.replace(/^[^:]*:/, '')); } }
    const { store, files, filings, rows, fromInstances, missing } = readPrecision(opt.precision, wanted, opt.instances), judged = new Map(firms.map((f) => [f.cik, judgeFirm(f, store)]));
    const all = [...judged.values()], inconsistent = all.flatMap((f) => f.inconsistent), named = all.flatMap((f) => f.facts);
    if (inconsistent.length) throw new InputError('the old rule does not give what the statements hold, ' + inconsistent.length + ' cells, first: ' + inconsistent.slice(0, 3).join('; '));
    // The rounded dates of the data sets are read right only if nearly every filed amount is found under its printed period.
    const right = named.filter((f) => f.precision).length, off = named.filter((f) => f.cause === 'period-not-in-filing').length;
    if (!(right / (right + off) >= MIN_PERIOD_MATCH)) throw new InputError('periods do not match: ' + off + ' of ' + (right + off));
    const { report, changes } = summarise(listings, judged);
    const full = { input: { statements: path.basename(opt.statements), asOf: firms[0].asOf, firms: firms.length, precisionFiles: files, filings, fromInstances, rows, periodsFound: right, periodsNotFound: off }, ...report };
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
