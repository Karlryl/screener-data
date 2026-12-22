'use strict';
/**
 * lib/filed-precision.js: how precisely a filed US figure was reported, and what may be derived from it (W17 b2, shadow).
 *
 * Reads nothing and writes nothing: rows in, verdicts out. The only proof of a rounding is the decimals attribute the company filed
 * with the figure; the digits of a value are never looked at. A derived quarter, a sum of four quarters, a year check, a ratio or a
 * growth rate stands only when the half units of the filed figures behind it allow it. Otherwise its value is null with a reason and
 * the bare difference is kept as `derived`, because a later sum may cancel the part that is too rough or unknown.
 *
 * Fact:   { accn, concept, start, end, unit, value, precision } - one figure of one filing; precision is the answer of precisionOf.
 * Figure: { value, uncertainty, state, parts, reason?, derived? } - parts are facts with a sign (+1 or -1).
 */
const { readFrame } = require('./sec-xbrl-instance.js');

const DAY = 86400000;
const EXACT = 32767;               // decimals "INF" in the SEC data sets
const NOT_STATED = -32768;         // no decimals attribute
const QUARTER_DAYS = 91.25;        // the data sets give a length as quarters and the share of a quarter it is shorter
const MAX_SHARE_QUARTER = 0.01;    // most uncertainty of a derived quarter, as a share of the figure
const MAX_SHARE_SUM = 0.005;       // the same for a twelve-month sum
const STANDARD = new Set(['dei', 'srt', 'ifrs-full', 'ecd', 'cyd', 'country', 'currency', 'exch', 'invest', 'naics', 'sic', 'stpr']);

/**
 * One name per concept, whatever the source calls it: us-gaap bare, a company's own tag as "own:Tag" (its prefix differs by source).
 * @param {string} concept Concept as a statement or a data set names it.
 * @returns {string} The common name.
 */
function conceptName(concept) {
  const at = String(concept).indexOf(':');
  if (at < 0) return String(concept);
  const prefix = concept.slice(0, at), tag = concept.slice(at + 1);
  return prefix === 'us-gaap' ? tag : STANDARD.has(prefix) ? concept : 'own:' + tag;
}

/**
 * Reads the decimals attribute.
 * @param {string|number|null|undefined} dcml As filed: an integer, "INF" or 32767 for exact, empty or -32768 for not stated.
 * @returns {number|null} Decimals, Infinity for exact, null for not stated. Anything else throws: unreadable is not empty.
 */
function readDecimals(dcml) {
  if (dcml === null || dcml === undefined || dcml === '' || Number(dcml) === NOT_STATED) return null;
  if (dcml === 'INF' || dcml === Infinity || Number(dcml) === EXACT) return Infinity;
  const n = Number(dcml);
  if (!Number.isInteger(n) || Math.abs(n) > 30) throw new Error('[filed-precision] unreadable decimals: ' + dcml);
  return n;
}

/** Half of the last place that counts: 0.5 times ten to the minus decimals, 0 for an exact figure. */
const halfUnitOf = (decimals) => (decimals === Infinity ? 0 : 0.5 * 10 ** -decimals);
/** How far the true amount may lie from a filed one; NaN, which compares false, when nothing is stated. */
const reach = (f) => (f.decimals === null || f.decimals === undefined ? NaN : halfUnitOf(f.decimals));
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Builds the reader for rows of the num table of SEC's "financial statement and notes" data sets. The table rounds the end to a month
 * end; the printed end is ddate minus datp days. A length is qtrs quarters of 91.25 days plus one day, less durp of a quarter.
 * @param {string[]} columns Column names of the rows (adsh, tag, version, ddate, qtrs, uom, durp, datp, value, dcml).
 * @returns {function(string[]): (object|null)} Row -> fact with accn, concept, start (null for a balance date), end, unit, value, decimals; null for a
 *   row filed as nil. An unreadable row throws.
 */
function factReader(columns) {
  const [adsh, tag, version, ddate, qtrs, uom, durp, datp, value, dcml] = ['adsh', 'tag', 'version', 'ddate', 'qtrs', 'uom', 'durp', 'datp', 'value', 'dcml'].map((name) => {
    const i = columns.indexOf(name);
    if (i < 0) throw new Error('[filed-precision] column missing: ' + name);
    return i;
  });
  return (row) => {
    if (row[value] === '') return null; // filed as nil: the company states that there is no amount
    const d = row[ddate], last = Date.parse(d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8)) - Number(row[datp]) * DAY;
    const quarters = Number(row[qtrs]), short = Number(row[durp]), amount = Number(row[value]);
    if (![last, quarters, short, amount].every(Number.isFinite)) throw new Error('[filed-precision] unreadable row: ' + row.join('|'));
    const instant = quarters === 0 && short === 0, days = Math.round(QUARTER_DAYS * (quarters - short) + 1);
    const [family] = row[version].split('/');
    return { accn: row[adsh], concept: conceptName(family === 'us-gaap' ? row[tag] : (row[version] === row[adsh] ? 'own' : family) + ':' + row[tag]),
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
 * @returns {{filings: Set<string>, facts: Map<string, object[]>}} The store for precisionOf.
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
 * Looks up the filed precision of one fact and says why there is none. A figure built from several printed rows needs those rows
 * (`rows`: concept and value of each): its half unit is the sum over them. A share count restated for a split (`filedValue`,
 * `splitRatio`) is looked up as it was filed; its half unit grows with the ratio.
 * @param {object} store Result of precisionStore.
 * @param {object} fact Fact with accn, concept, start, end, unit, value; optional rows, filedValue, splitRatio.
 * @returns {{precision: (object|null), cause: (string|null)}} cause is null or one of filing-not-in-input, rows-not-carried,
 *   rows-do-not-give-the-value, split-ratio-missing, concept-not-in-filing, period-not-in-filing, value-differs, two-values-filed, decimals-not-stated.
 */
function lookUp(store, fact) {
  const none = (cause) => ({ precision: null, cause });
  if (!store.filings.has(fact.accn)) return none('filing-not-in-input');
  const split = fact.filedValue !== undefined || fact.splitRatio !== undefined, ratio = split ? fact.splitRatio : 1;
  if (split && !(Number.isFinite(fact.filedValue) && ratio > 0 && Number.isFinite(ratio))) return none('split-ratio-missing');
  const value = split ? fact.filedValue : fact.value;
  if (fact.rows) {
    if (!fact.rows.length) return none('rows-not-carried');
    const each = fact.rows.map((r) => lookUp(store, { accn: fact.accn, start: fact.start, end: fact.end, unit: fact.unit, concept: r.concept, value: r.value }));
    const bad = each.find((r) => !r.precision);
    if (bad) return bad;
    const total = fact.rows.reduce((a, r) => a + r.value, 0);
    if (Math.abs(total - value) > noise([...fact.rows.map((r) => r.value), value])) return none('rows-do-not-give-the-value');
    return { cause: null, precision: { decimals: Math.min(...each.map((r) => r.precision.decimals)), halfUnit: ratio * each.reduce((a, r) => a + r.precision.halfUnit, 0),
      source: { accn: fact.accn, concept: fact.rows.map((r) => conceptName(r.concept)).join(' + ') }, ...(each.some((r) => r.precision.ambiguous) && { ambiguous: true }) } };
  }
  if (String(fact.concept).includes(' + ')) return none('rows-not-carried');
  const concept = conceptName(fact.concept), named = (store.facts.get(fact.accn + '|' + concept) || []).filter((f) => f.unit === fact.unit);
  if (!named.length) return none('concept-not-in-filing');
  const here = named.filter((f) => (f.start || null) === (fact.start || null) && f.end === fact.end);
  if (!here.length) return none('period-not-in-filing');
  if (!here.some((f) => f.value === value)) return none('value-differs');
  // The same period filed with two values, mostly once more rounded in a note. If they agree within their half units it is one amount and the
  // coarser precision counts; otherwise, or if one of them states no precision, nothing is settled.
  const twice = here.some((f) => f.value !== value);
  if (twice && !here.every((a) => here.every((b) => Math.abs(a.value - b.value) <= reach(a) + reach(b)))) return none('two-values-filed');
  const stated = [...new Set(here.map((f) => f.decimals).filter((d) => d !== null && d !== undefined))];
  if (!stated.length) return none('decimals-not-stated');
  const decimals = Math.min(...stated);
  return { cause: null, precision: { decimals, halfUnit: ratio * halfUnitOf(decimals), source: { accn: fact.accn, concept }, ...(stated.length > 1 && { ambiguous: true }) } };
}

/**
 * The precision a company filed with one figure.
 * @param {object} store Result of precisionStore.
 * @param {object} fact Fact with accn, concept, start, end, unit, value; optional rows, filedValue, splitRatio (see lookUp).
 * @returns {{decimals: number, halfUnit: number, source: {accn: string, concept: string}, ambiguous?: boolean}|null} decimals as filed (Infinity:
 *   exact; the coarser one, marked ambiguous, when the filing states two for the same amount), or null when none can be proven.
 */
function precisionOf(store, fact) {
  return lookUp(store, fact).precision;
}

/**
 * A figure that is printed as such. It stands whatever is known about its precision; without one its uncertainty is null.
 * @param {object} fact Fact with accn, concept, start, end, unit, value and precision.
 * @returns {object} Figure with state 'printed'.
 */
function printedFigure(fact) {
  return { value: fact.value, uncertainty: fact.precision ? fact.precision.halfUnit : null, state: 'printed', parts: [{ ...fact, sign: 1 }] };
}

/** What binary fractions alone can add up to in a sum of these amounts (cents have no exact binary form). */
const noise = (values) => 8 * Number.EPSILON * values.reduce((a, v) => a + Math.abs(v), 0);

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
  if (unstated.length) return no('unknown-precision', 'precision-not-stated', { derived: value, unstated });
  if (uncertainty === 0) return { value, uncertainty, state: 'exact', parts };
  if (uncertainty <= share * Math.abs(value)) return { value, uncertainty, state: 'usable', parts };
  return no('too-rough', 'rounding-uncertainty-too-large', { derived: value, uncertainty });
}

/**
 * A quarter as the difference of filed figures (year less nine months, cumulative less cumulative, year less three quarters).
 * @param {object} plus The longer period as a fact with its precision.
 * @param {object[]} minus The facts taken off, each with its own precision and filing.
 * @returns {{value: (number|null), uncertainty: (number|null), state: string, reason?: string, derived?: number, parts: object[]}} state is exact,
 *   usable (at most MAX_SHARE_QUARTER), too-rough or unknown-precision; in the last two value is null and derived holds the difference.
 */
function deriveFigure(plus, minus) {
  return judge([{ ...plus, sign: 1 }, ...minus.map((p) => ({ ...p, sign: -1 }))], MAX_SHARE_QUARTER);
}

/**
 * The sum of four quarters. A cumulative figure added in one quarter and taken off in the next cancels out, also when it is what made a
 * quarter too rough or unknown. That the quarters adjoin is the caller's check.
 * @param {object[]} cells Four figures from printedFigure or deriveFigure.
 * @returns {object} As deriveFigure, with MAX_SHARE_SUM as the limit.
 */
function sumFigures(cells) {
  if (cells.length !== 4 || cells.some((c) => !c?.parts)) return { value: null, uncertainty: null, state: 'unknown-precision', reason: 'not-four-quarters', parts: [] };
  return judge(cells.flatMap((c) => c.parts), MAX_SHARE_SUM);
}

/**
 * Whether a figure equals the sum of others within the half units of the filed figures behind both sides; no percentage. For two ways to
 * the same quarter pass the second one as the only other.
 * @param {object} figure Figure from printedFigure or deriveFigure. @param {object[]} others Figures that should add up to it.
 * @returns {{state: string, difference: (number|null), allowed: (number|null), reason?: string, identity?: boolean}} state is fits, does-not-fit or
 *   not-checkable; identity marks a sum that holds by construction (every fact cancels out) and so proves nothing.
 */
function agreement(figure, others) {
  const no = (reason) => ({ state: 'not-checkable', difference: null, allowed: null, reason });
  if (!others.length || [figure, ...others].some((c) => !c?.parts?.length)) return no('figure-missing');
  const parts = [...figure.parts, ...others.flatMap((c) => c.parts.map((p) => ({ ...p, sign: -p.sign })))];
  if (!parts.every((p) => Number.isFinite(p.value))) return no('amount-missing');
  if (parts.some((p) => p.unit !== parts[0].unit)) return no('units-differ');
  const { rest, value, uncertainty, unstated } = net(parts);
  if (unstated.length) return no('precision-not-stated');
  const fits = Math.abs(value) <= uncertainty + noise(rest.map((x) => x.times * x.part.value));
  return { state: fits ? 'fits' : 'does-not-fit', difference: value, allowed: uncertainty, ...(!rest.length && { identity: true }) };
}

/**
 * A printed year against its four quarters.
 * @param {object} year The year as a figure from printedFigure. @param {object[]} quarters Its four quarters as figures.
 * @returns {object} As agreement; fewer or more than four quarters are not-checkable.
 */
function yearCheck(year, quarters) {
  return quarters.length === 4 ? agreement(year, quarters) : { state: 'not-checkable', difference: null, allowed: null, reason: 'not-four-quarters' };
}

/** Why a figure cannot enter a quotient, or null. */
const unusable = (x) => (!x || !Number.isFinite(x.value) ? x?.reason || 'amount-missing' : !Number.isFinite(x.uncertainty) ? 'precision-not-stated' : null);
/** Whether a figure can be zero or change its sign within its uncertainty; an exact zero is certain. */
const mayTurn = (x) => x.uncertainty > 0 && Math.abs(x.value) <= x.uncertainty;

/**
 * One figure divided by another, as a plain quotient.
 * @param {object} numerator Figure with value and uncertainty. @param {object} denominator The same.
 * @param {{signMatters?: boolean}} [options] false when only the size of the quotient is used; default true.
 * @returns {{value: (number|null), uncertainty?: number, reason?: string}} null with sign-not-certain, denominator-near-zero, precision-not-stated or
 *   the reason of an empty figure; uncertainty is the most the rounding can move the quotient.
 */
function safeRatio(numerator, denominator, { signMatters = true } = {}) {
  const bad = unusable(denominator) || unusable(numerator);
  if (bad) return { value: null, reason: bad };
  if (denominator.value === 0 || mayTurn(denominator)) return { value: null, reason: 'denominator-near-zero' };
  if (signMatters && mayTurn(numerator)) return { value: null, reason: 'sign-not-certain' };
  const value = numerator.value / denominator.value + 0; // no minus zero
  return { value, uncertainty: (numerator.uncertainty + Math.abs(value) * denominator.uncertainty) / (Math.abs(denominator.value) - denominator.uncertainty) };
}

/**
 * Change against the year before in percent; only between figures that are certainly positive.
 * @param {object} now Figure of the period. @param {object} ago Figure of the period one year before.
 * @returns {{value: (number|null), uncertainty?: number, reason?: string}} As safeRatio, in percent; a certain zero or minus gives not-positive.
 */
function safeGrowth(now, ago) {
  const r = safeRatio(now, ago);
  if (r.value === null) return r;
  if (!(now.value > 0 && ago.value > 0)) return { value: null, reason: 'not-positive' };
  return { value: (r.value - 1) * 100, uncertainty: r.uncertainty * 100 };
}

module.exports = { precisionStore, precisionOf, lookUp, factReader, instanceFacts, readDecimals, conceptName, printedFigure, deriveFigure, sumFigures, agreement, yearCheck, safeRatio, safeGrowth, MAX_SHARE_QUARTER, MAX_SHARE_SUM };
