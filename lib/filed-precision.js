'use strict';
/**
 * lib/filed-precision.js: how precisely a filed US figure was reported, and what may be derived from it (W17 b2, shadow).
 *
 * Reads nothing and writes nothing: rows in, verdicts out. The only proof of a rounding is the decimals attribute the company filed
 * with the figure; the digits of a value are never looked at. A derived quarter, a sum of four quarters, a year check, a ratio or a
 * growth rate stands only when the half units of the filed figures behind it allow it. Otherwise its value is null with a reason and
 * the bare difference is kept as `derived`, because a later sum may cancel the part that is too rough or unknown.
 *
 * Fact:   { accn, concept, start, end, unit, value, precision, cause } - one figure of one filing with the answer of lookUp spread into it.
 * Figure: { value, uncertainty, state, parts, reason?, derived? } - parts are facts with a sign (+1 or -1).
 *         state: printed, exact, usable; without a value too-rough, unknown-precision (both may cancel out in a sum) and refused (never may).
 */
const { readFrame } = require('./sec-xbrl-instance.js');

const DAY = 86400000;
const EXACT = 32767;               // decimals "INF" in the SEC data sets
const NOT_STATED = -32768;         // no decimals attribute
const NO_DIMENSION = '0x00000000'; // dimh of a figure for the whole company
const QUARTER_DAYS = 91.25;        // the data sets give a length as quarters and the share of a quarter it is shorter
const MAX_SHARE_QUARTER = 0.01;    // most uncertainty of a derived quarter, as a share of the figure
const MAX_SHARE_SUM = 0.005;       // the same for a twelve-month sum
const MAX_SHARE_YEAR_UNKNOWN = 0.01; // a year check with a part of unknown precision: beyond this no usual rounding explains the difference
const MAX_POINTS_GROWTH = 5;       // most a growth rate may move by rounding: the smallest difference between two firms that still means something; above 100 % as a share of the rate
const MAX_POINTS_MARGIN = 1;       // the same for a margin: margins are read and compared in whole points, those beyond 100 % in whole hundredths of themselves
const MAX_SHARE_RATIO = 0.05;      // the same for any other ratio, as a share of its value: such ratios are read with two digits
const STANDARD = new Set(['dei', 'srt', 'ifrs-full', 'ecd', 'cyd', 'country', 'currency', 'exch', 'invest', 'naics', 'sic', 'stpr']);

/**
 * One name per concept, whatever the source calls it: us-gaap bare, a company's own tag as "own:Tag" (its prefix differs by source), IFRS as
 * "ifrs-full:Tag" (the data sets write the version ifrs/2025, an instance the prefix ifrs-full).
 * @param {string} concept Concept as a statement or a data set names it.
 * @returns {string} The common name.
 */
function conceptName(concept) {
  const at = String(concept).indexOf(':');
  if (at < 0) return String(concept);
  const prefix = concept.slice(0, at), tag = concept.slice(at + 1);
  return prefix === 'us-gaap' ? tag : prefix === 'ifrs' ? 'ifrs-full:' + tag : STANDARD.has(prefix) ? concept : 'own:' + tag;
}

/** A number, or a text that is one; NaN for anything else, also for a blank, which Number() takes for zero. */
const numberOf = (x) => (typeof x === 'number' || (typeof x === 'string' && x.trim() !== '') ? Number(x) : NaN);

/**
 * Reads the decimals attribute.
 * @param {string|number|null|undefined} dcml As filed: an integer, "INF" or 32767 for exact, blank or -32768 for not stated.
 * @returns {number|null} Decimals, Infinity for exact, null for not stated. Anything else throws: unreadable is not empty.
 */
function readDecimals(dcml) {
  const n = numberOf(dcml);
  if (dcml === null || dcml === undefined || (typeof dcml === 'string' && dcml.trim() === '') || n === NOT_STATED) return null;
  if (dcml === 'INF' || dcml === Infinity || n === EXACT) return Infinity;
  if (!Number.isInteger(n) || Math.abs(n) > 30) throw new Error('[filed-precision] unreadable decimals: ' + dcml);
  return n;
}

/** Half of the last place that counts: 0.5 times ten to the minus decimals, 0 for an exact figure. */
const halfUnitOf = (decimals) => (decimals === Infinity ? 0 : 0.5 * 10 ** -decimals);
/** How far the true amount may lie from a filed one; NaN, which compares false, when nothing is stated. */
const reach = (f) => (f.decimals === null || f.decimals === undefined ? NaN : halfUnitOf(f.decimals));
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

/** What binary fractions alone can add up to in a sum of these amounts (cents have no exact binary form). */
const noise = (values) => 8 * Number.EPSILON * values.reduce((a, v) => a + Math.abs(v), 0);
const MIXED = 'parts-with-different-signs';
/**
 * Whether a line uses an amount against its filed sign and also holds a minus. An outlay filed with a minus and used as a plus is one a company printed in
 * brackets, and stands beside others filed as a plus; once an amount is turned, a minus in the same line is either a mixture or one no filing has.
 */
const mixedSigns = (parts) => parts.some((a) => a.precision?.turned && parts.some((b) => a.line === b.line && b.value < 0));

/**
 * Builds the reader for rows of the num table of SEC's "financial statement and notes" data sets. The table rounds the end to a month
 * end; the printed end is ddate minus datp days. A length is qtrs quarters of 91.25 days plus one day, less durp of a quarter.
 * @param {string[]} columns Column names of the rows (adsh, tag, version, ddate, qtrs, uom, dimh, coreg, durp, datp, value, dcml).
 * @returns {function(string[]): (object|null)} Row -> fact with accn, concept, start (null for a balance date), end, unit, value, decimals; null for a
 *   row filed as nil and for one that is not the filer's own total (a segment or a co-registrant). An unreadable row throws.
 */
function factReader(columns) {
  const [adsh, tag, version, ddate, qtrs, uom, dimh, coreg, durp, datp, value, dcml] = ['adsh', 'tag', 'version', 'ddate', 'qtrs', 'uom', 'dimh', 'coreg', 'durp', 'datp', 'value', 'dcml'].map((name) => {
    const i = columns.indexOf(name);
    if (i < 0) throw new Error('[filed-precision] column missing: ' + name);
    return i;
  });
  return (row) => {
    if (row[value] === '') return null; // filed as nil: the company states that there is no amount
    if (row[dimh] !== NO_DIMENSION || row[coreg] !== '') return null;
    const d = row[ddate], last = Date.parse(d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8)) - numberOf(row[datp]) * DAY;
    const quarters = numberOf(row[qtrs]), short = numberOf(row[durp]), amount = numberOf(row[value]);
    if (![last, quarters, short, amount].every(Number.isFinite)) throw new Error('[filed-precision] unreadable row: ' + row.join('|'));
    const instant = quarters === 0 && short === 0, days = Math.round(QUARTER_DAYS * (quarters - short) + 1);
    const [family] = row[version].split('/');
    return { accn: row[adsh], concept: conceptName(family + ':' + row[tag]),
      start: instant ? null : iso(last - (days - 1) * DAY), end: iso(last), unit: row[uom], value: amount, decimals: readDecimals(row[dcml]) };
  };
}

/**
 * The facts of one filing with their decimals, read from its XBRL instance. The data sets of a month appear only after it has ended; until then
 * the instance in the filing's folder is the source.
 * @param {string} xml Text of the instance. @param {{cik: string, accn: string}} filing The filing it belongs to.
 * @returns {object[]} Facts of the filer itself without a dimension, shaped as those of factReader. None at all throws, as does an unreadable decimals.
 */
function instanceFacts(xml, { cik, accn }) {
  const root = typeof xml === 'string' ? /<(?:[\w.-]+:)?xbrl\s[^>]*>/.exec(xml)?.[0] : null;
  if (!root) throw new Error('[filed-precision] no XBRL instance: ' + accn);
  // A report filed under a successor's number can still name the predecessor inside (Exxon Mobil 2026): a lone entity is the filer, as in the data sets.
  const entities = new Set([...xml.matchAll(/<(?:[\w.-]+:)?identifier[^>]*>\s*(\d+)\s*</g)].map((m) => Number(m[1]))), filer = entities.size === 1 ? [...entities][0] : cik;
  const gaap = /xmlns:([\w.-]+)\s*=\s*["']https?:\/\/fasb\.org\/us-gaap\/[^"']+["']/.exec(root)?.[1], { contexts, units } = readFrame(xml, filer), facts = [];
  const attr = (tag, name) => new RegExp('\\s' + name + '\\s*=\\s*["\']([^"\']*)["\']').exec(tag)?.[1];
  for (const [, prefix, tag, attrs, text] of xml.matchAll(/<([\w.-]+):([\w.-]+)(\s[^>]*?)>([^<]*)</g)) {
    const period = contexts.get(attr(attrs, 'contextRef')), unit = units.get(attr(attrs, 'unitRef')), amount = text.trim();
    if (!period || !unit || !/^[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?$/.test(amount)) continue;
    facts.push({ accn, concept: conceptName((prefix === gaap ? 'us-gaap' : prefix) + ':' + tag), start: period.start || null, end: period.end, unit, value: Number(amount), decimals: readDecimals(attr(attrs, 'decimals')) });
  }
  if (!facts.length) throw new Error('[filed-precision] no fact of CIK ' + Number(cik) + ' without a dimension: ' + accn);
  return facts;
}

/**
 * Indexes filed facts by filing and concept.
 * @param {Iterable<object>} rows Facts with accn, concept, start, end, unit, value and decimals (null: not stated), as factReader gives them.
 * @param {{filings?: Iterable<string>}} [options] Every filing the source holds, also those without a wanted row; default: the filings of the rows.
 *   A filing that is not among them is our missing download, not a company that states no precision.
 * @returns {{filings: Set<string>, facts: Map<string, object[]>}} The store for lookUp.
 */
function precisionStore(rows, { filings } = {}) {
  const store = { filings: new Set(filings || []), facts: new Map() };
  for (const f of rows) {
    if (!filings) store.filings.add(f.accn);
    const key = f.accn + '|' + conceptName(f.concept);
    (store.facts.get(key) || store.facts.set(key, []).get(key)).push(f);
  }
  return store;
}

/**
 * Looks up the filed precision of one fact and says why there is none. Spread the answer into the fact: { ...fact, ...lookUp(store, fact) }.
 * A figure built from several printed rows needs those rows (`rows`: concept and value of each): its half unit is the sum over them. A share
 * count restated for a split (`filedValue`, `splitRatio`) is looked up as it was filed; its half unit grows with the ratio.
 * @param {object} store Result of precisionStore.
 * @param {object} fact Fact with accn, concept, start, end, unit, value; optional rows, filedValue, splitRatio.
 * @returns {{precision: ({decimals: number, halfUnit: number, source: {accn: string, concept: string}, ambiguous?: boolean, turned?: boolean}|null), cause: (string|null)}}
 *   decimals as filed (Infinity: exact), the finest filed with exactly this amount; ambiguous: the filing states others too; turned: the amount
 *   was filed with the opposite sign. cause is null or one of filing-not-in-input, rows-not-carried, rows-do-not-give-the-value, split-ratio-missing,
 *   split-does-not-give-the-value, concept-not-in-filing, period-not-in-filing, value-differs, two-values-filed, decimals-not-stated, parts-with-different-signs.
 */
function lookUp(store, fact) {
  const none = (cause) => ({ precision: null, cause });
  if (!store.filings.has(fact.accn)) return none('filing-not-in-input');
  const split = fact.filedValue !== undefined || fact.splitRatio !== undefined, ratio = split ? fact.splitRatio : 1;
  if (split && !(Number.isFinite(fact.filedValue) && ratio > 0 && Number.isFinite(ratio))) return none('split-ratio-missing');
  const value = split ? fact.filedValue : fact.value;
  if (split && !(Math.abs(value * ratio - fact.value) <= noise([fact.value]))) return none('split-does-not-give-the-value');
  if (fact.rows) {
    if (!fact.rows.length) return none('rows-not-carried');
    const each = fact.rows.map((r) => lookUp(store, { accn: fact.accn, start: fact.start, end: fact.end, unit: fact.unit, concept: r.concept, value: r.value }));
    const bad = each.find((r) => !r.precision);
    if (bad) return bad;
    if (mixedSigns(fact.rows.map((r, i) => ({ ...r, ...each[i] })))) return none(MIXED);
    const total = fact.rows.reduce((a, r) => a + r.value, 0);
    if (Math.abs(total - value) > noise([...fact.rows.map((r) => r.value), value])) return none('rows-do-not-give-the-value');
    return { cause: null, precision: { decimals: Math.min(...each.map((r) => r.precision.decimals)), halfUnit: ratio * each.reduce((a, r) => a + r.precision.halfUnit, 0),
      source: { accn: fact.accn, concept: fact.rows.map((r) => conceptName(r.concept)).join(' + ') }, ...(each.some((r) => r.precision.ambiguous) && { ambiguous: true }), ...(each.some((r) => r.precision.turned) && { turned: true }) } };
  }
  if (String(fact.concept).includes(' + ')) return none('rows-not-carried');
  const concept = conceptName(fact.concept), named = (store.facts.get(fact.accn + '|' + concept) || []).filter((f) => f.unit === fact.unit);
  if (!named.length) return none('concept-not-in-filing');
  const here = named.filter((f) => (f.start || null) === (fact.start || null) && f.end === fact.end);
  if (!here.length) return none('period-not-in-filing');
  const same = (a, b) => Math.abs(a - b) <= noise([b]);
  const turned = !here.some((f) => same(f.value, value)), own = here.filter((f) => same(f.value, turned ? -value : value));
  if (!own.length) return none('value-differs');
  // The same period filed with two amounts, mostly once more rounded in a note. If all agree within their half units it is one amount, and the coarser
  // repetition says nothing against the decimals filed with this one; otherwise, or if one of them states no precision, nothing is settled.
  if (here.some((f) => f.value !== own[0].value) && !here.every((a) => here.every((b) => Math.abs(a.value - b.value) <= reach(a) + reach(b)))) return none('two-values-filed');
  const stated = (list) => list.map((f) => f.decimals).filter((d) => d !== null && d !== undefined);
  if (!stated(own).length) return none('decimals-not-stated');
  const decimals = Math.max(...stated(own));
  return { cause: null, precision: { decimals, halfUnit: ratio * halfUnitOf(decimals), source: { accn: fact.accn, concept }, ...(new Set(stated(here)).size > 1 && { ambiguous: true }), ...(turned && { turned: true }) } };
}

/**
 * A figure that is printed as such. It stands whatever is known about its precision; without one its uncertainty is null.
 * @param {object} fact Fact with accn, concept, start, end, unit, value, precision and cause.
 * @returns {object} Figure with state 'printed'.
 */
function printedFigure(fact) {
  return { value: fact.value, uncertainty: fact.precision ? fact.precision.halfUnit : null, state: 'printed', parts: [{ ...fact, sign: 1 }] };
}

/**
 * A figure that must not be used, whatever its rounding: open ways, a year that cannot be checked. Unlike one that is only too rough, no sum may
 * bring it back by cancelling.
 * @param {object} figure Figure from printedFigure or deriveFigure. @param {string} reason Why; a figure that is empty already keeps its own reason.
 * @returns {object} Figure with state 'refused' and value null; the amount stays as derived.
 */
function refuseFigure(figure, reason) {
  const empty = figure.value === null;
  return { ...figure, value: null, uncertainty: null, state: 'refused', reason: empty ? figure.reason : reason, derived: empty ? figure.derived : figure.value };
}

/** Why the precision of a figure is unknown; our own missing download is named before anything else. */
function unknownReason(facts) {
  const causes = (facts || []).filter((f) => !f.precision && f.cause).map((f) => f.cause), first = causes.includes('filing-not-in-input') ? 'filing-not-in-input' : causes[0];
  return 'precision-unknown' + (first ? ':' + first : '');
}

/**
 * Adds signed parts. Only the same fact of the same filing cancels out: accession number, concept, start and end (and amount).
 * Equal amounts of two filings are two roundings and stay.
 */
function net(parts) {
  const left = new Map();
  for (const p of parts) {
    const key = [p.accn, conceptName(p.concept), p.start || '', p.end, p.value].join('|');
    const at = left.get(key) || left.set(key, { part: p, times: 0 }).get(key);
    at.times += p.sign;
    if (!at.part.precision && p.precision) at.part = p;
  }
  const rest = [...left.values()].filter((x) => x.times !== 0);
  return { rest, value: rest.reduce((a, x) => a + x.times * x.part.value, 0), unstated: rest.filter((x) => !x.part.precision).map((x) => x.part),
    uncertainty: rest.reduce((a, x) => a + Math.abs(x.times) * (x.part.precision?.halfUnit ?? 0), 0) };
}

/** A figure from signed parts, kept only up to a share of uncertainty. */
function judge(parts, share) {
  const no = (state, reason, more) => ({ value: null, uncertainty: null, state, reason, ...more, parts });
  if (!parts.length || !parts.every((p) => Number.isFinite(p.value))) return no('unknown-precision', 'amount-missing');
  if (parts.some((p) => p.unit !== parts[0].unit)) return no('unknown-precision', 'units-differ');
  const { value, uncertainty, unstated } = net(parts);
  if (mixedSigns(parts)) return no('refused', MIXED, { derived: value });
  if (unstated.length) return no('unknown-precision', unknownReason(unstated), { derived: value, unstated });
  if (uncertainty === 0) return { value, uncertainty, state: 'exact', parts };
  if (uncertainty <= share * Math.abs(value)) return { value, uncertainty, state: 'usable', parts };
  return no('too-rough', 'rounding-uncertainty-too-large', { derived: value, uncertainty });
}

/**
 * A quarter as the difference of filed figures (year less nine months, cumulative less cumulative, year less three quarters).
 * @param {object} plus The longer period as a fact with its precision.
 * @param {object[]} minus The facts taken off, each with its own precision and filing.
 * @returns {{value: (number|null), uncertainty: (number|null), state: string, reason?: string, derived?: number, parts: object[]}} state is exact,
 *   usable (at most MAX_SHARE_QUARTER), too-rough, unknown-precision or refused (parts-with-different-signs: an amount is used against its
 *   filed sign and the line holds a minus); in the last three value is null and derived holds the difference.
 */
function deriveFigure(plus, minus) {
  return judge([{ ...plus, sign: 1 }, ...minus.map((p) => ({ ...p, sign: -1 }))], MAX_SHARE_QUARTER);
}

/**
 * A figure calculated from several lines, such as a gross profit as revenue less cost of revenue: every filed fact behind it counts with its own sign,
 * concept, filing and precision. Facts of different lines name them in `line`, so that a cost filed with a minus is no mixture with the revenue.
 * @param {object[]} parts Facts with sign (+1 or -1), line, precision and cause.
 * @returns {object} As deriveFigure, with the same limit.
 */
function calculatedFigure(parts) {
  return judge(parts, MAX_SHARE_QUARTER);
}

/**
 * The sum of four quarters. A cumulative figure added in one quarter and taken off in the next cancels out, also when it is what made a
 * quarter too rough or unknown; a refused quarter refuses the sum. That the quarters adjoin is the caller's check.
 * @param {object[]} cells Four figures from printedFigure or deriveFigure.
 * @returns {object} As deriveFigure, with MAX_SHARE_SUM as the limit.
 */
function sumFigures(cells) {
  if (cells.length !== 4 || cells.some((c) => !c?.parts)) return { value: null, uncertainty: null, state: 'unknown-precision', reason: 'not-four-quarters', parts: [] };
  const sum = judge(cells.flatMap((c) => c.parts), MAX_SHARE_SUM), barred = cells.find((c) => c.state === 'refused');
  return barred ? refuseFigure({ ...sum, value: sum.value ?? sum.derived }, barred.reason) : sum;
}

/**
 * Free cash flow of one period from the parts of its two lines, so that four of them can go into sumFigures. That both lines cover the same
 * period and come from the same filings, and which outlays count, stays the caller's check.
 * @param {object} cashFlow Operating cash flow as a figure. @param {object} investment The outlays taken off, as a figure.
 * @returns {object} As deriveFigure; a refused line refuses the result.
 */
function freeCashFlowFigure(cashFlow, investment) {
  const lines = [cashFlow, investment], barred = lines.find((c) => c?.state === 'refused');
  if (lines.some((c) => !c?.parts?.length)) return { value: null, uncertainty: null, state: 'unknown-precision', reason: 'figure-missing', parts: [] };
  const flow = judge([...cashFlow.parts.map((p) => ({ ...p, line: 'cash-flow' })), ...investment.parts.map((p) => ({ ...p, line: 'investment', sign: -p.sign }))], MAX_SHARE_QUARTER);
  return barred ? refuseFigure({ ...flow, value: flow.value ?? flow.derived }, barred.reason) : flow;
}

/**
 * Whether a figure equals the sum of others within the half units of the filed figures behind both sides; no percentage. For two ways to
 * the same quarter pass the second one as the only other.
 * @param {object} figure Figure from printedFigure or deriveFigure. @param {object[]} others Figures that should add up to it.
 * @returns {{state: string, difference: (number|null), allowed: (number|null), reason?: string, identity?: boolean}} state is fits, does-not-fit or
 *   not-checkable (difference is then still given if only a precision is unknown); identity marks a sum that holds by construction (every fact cancels out) and so proves nothing.
 */
function agreement(figure, others) {
  const no = (reason) => ({ state: 'not-checkable', difference: null, allowed: null, reason });
  if (!others.length || [figure, ...others].some((c) => !c?.parts?.length)) return no('figure-missing');
  const parts = [...figure.parts, ...others.flatMap((c) => c.parts.map((p) => ({ ...p, sign: -p.sign })))];
  if (!parts.every((p) => Number.isFinite(p.value))) return no('amount-missing');
  if (parts.some((p) => p.unit !== parts[0].unit)) return no('units-differ');
  const { rest, value, uncertainty, unstated } = net(parts);
  if (unstated.length) return { ...no(unknownReason(unstated)), difference: value };
  const fits = Math.abs(value) <= uncertainty + noise(rest.map((x) => x.times * x.part.value));
  return { state: fits ? 'fits' : 'does-not-fit', difference: value, allowed: uncertainty, ...(!rest.length && { identity: true }) };
}

/**
 * A printed year against its four quarters.
 * @param {object} year The year as a figure from printedFigure. @param {object[]} quarters Its four quarters as figures.
 * @returns {object} As agreement; fewer or more than four quarters are not-checkable. With a part of unknown precision a difference beyond
 *   MAX_SHARE_YEAR_UNKNOWN of the year does not fit, a smaller one is not-checkable: the caller then refuses the derived quarters of the year.
 */
function yearCheck(year, quarters) {
  if (quarters.length !== 4) return { state: 'not-checkable', difference: null, allowed: null, reason: 'not-four-quarters' };
  const check = agreement(year, quarters);
  return check.state === 'not-checkable' && Math.abs(check.difference) > MAX_SHARE_YEAR_UNKNOWN * Math.abs(year.value) ? { ...check, state: 'does-not-fit' } : check;
}

/** Why a figure cannot enter a quotient, or null. */
const unusable = (x) => (!x || !Number.isFinite(x.value) ? x?.reason || 'amount-missing' : !Number.isFinite(x.uncertainty) ? unknownReason(x.parts) : null);
/** Whether a figure can be zero or change its sign within its uncertainty; an exact zero is certain. */
const mayTurn = (x) => x.uncertainty > 0 && Math.abs(x.value) <= x.uncertainty;

/** One figure divided by another with the most the rounding can move the result, or the reason why there is none. */
function quotient(numerator, denominator, signMatters) {
  const bad = unusable(denominator) || unusable(numerator);
  if (bad) return { value: null, reason: bad };
  if (denominator.value === 0 || mayTurn(denominator)) return { value: null, reason: 'denominator-near-zero' };
  if (signMatters && mayTurn(numerator)) return { value: null, reason: 'sign-not-certain' };
  const value = numerator.value / denominator.value + 0; // no minus zero
  return { value, uncertainty: (numerator.uncertainty + Math.abs(value) * denominator.uncertainty) / (Math.abs(denominator.value) - denominator.uncertainty) };
}
/** Empties a quotient that rounding can move by more than `most`; the bare result is kept as derived. */
const within = (r, most) => (r.value === null || r.uncertainty <= most ? r : { value: null, reason: 'uncertainty-too-large', derived: r.value, uncertainty: r.uncertainty });

/**
 * One figure divided by another, as a plain quotient (a margin of 12 % is 0.12).
 * @param {object} numerator Figure with value and uncertainty. @param {object} denominator The same.
 * @param {{kind: string, signMatters?: boolean}} options kind: 'margin' (a share of revenue, at most MAX_POINTS_MARGIN of uncertainty, beyond 100 % that share of the margin) or 'ratio' (any
 *   other, at most MAX_SHARE_RATIO of its value); anything else throws. signMatters: false when only the size of the quotient is used; default true.
 * @returns {{value: (number|null), uncertainty?: number, reason?: string, derived?: number}} null with revenue-not-positive (margin only),
 *   denominator-near-zero, sign-not-certain, uncertainty-too-large, precision-unknown or the reason of an empty figure; uncertainty is the most
 *   the rounding can move the quotient.
 */
function safeRatio(numerator, denominator, { kind, signMatters = true } = {}) {
  if (kind !== 'margin' && kind !== 'ratio') throw new Error('[filed-precision] kind of ratio not named: ' + kind);
  if (kind === 'margin' && !unusable(denominator) && !mayTurn(denominator) && denominator.value <= 0) return { value: null, reason: 'revenue-not-positive' };
  const r = quotient(numerator, denominator, signMatters);
  return within(r, kind === 'margin' ? MAX_POINTS_MARGIN / 100 * Math.max(1, Math.abs(r.value)) : MAX_SHARE_RATIO * Math.abs(r.value));
}

/**
 * Change against the year before in percent; only between figures that are certainly positive.
 * @param {object} now Figure of the period. @param {object} ago Figure of the period one year before.
 * @returns {{value: (number|null), uncertainty?: number, reason?: string, derived?: number}} As safeRatio, in percent, with at most MAX_POINTS_GROWTH
 *   points of uncertainty, above 100 % that share of the rate; a certain zero or minus gives not-positive.
 */
function safeGrowth(now, ago) {
  const r = quotient(now, ago, true);
  if (r.value === null) return r;
  if (!(now.value > 0 && ago.value > 0)) return { value: null, reason: 'not-positive' };
  return within({ value: (r.value - 1) * 100, uncertainty: r.uncertainty * 100 }, MAX_POINTS_GROWTH * Math.max(1, Math.abs(r.value - 1)));
}

module.exports = { precisionStore, lookUp, factReader, instanceFacts, readDecimals, conceptName, printedFigure, deriveFigure, calculatedFigure, refuseFigure, sumFigures, freeCashFlowFigure, agreement, yearCheck, safeRatio, safeGrowth, MAX_SHARE_QUARTER, MAX_SHARE_SUM, MAX_SHARE_YEAR_UNKNOWN, MAX_POINTS_GROWTH, MAX_POINTS_MARGIN, MAX_SHARE_RATIO };
