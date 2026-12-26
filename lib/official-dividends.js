'use strict';
/**
 * lib/official-dividends.js: dividend per common share of the last four fiscal quarters from SEC companyfacts (W17 step 7). SHADOW.
 *
 * A quarter is the figure a report prints for its three months, or the difference of two cumulative figures that adjoin. All four are needed;
 * a missing quarter is unknown, never 0. Declared and paid are two different figures and are never mixed.
 * companyfacts names no special dividend. A regular dividend is therefore given only when the special ones are marked in the SEC data sets,
 * or when the four quarters leave no room for one: no amount is followed by a lower one, and a rise in the newest quarter is small and comes from
 * a firm whose dividend never fell in the quarters read.
 * Pure functions: no file, no network, no clock.
 */
const DAY = 86400000;
const CONCEPTS = { declared: 'CommonStockDividendsPerShareDeclared', paid: 'CommonStockDividendsPerShareCashPaid' };
const FORMS = /^10-[KQ]T?(\/A)?$/;
const EDGE_DAYS = 6;            // a report may name the first day of a fiscal quarter a few days off
const MIN_OF_NEIGHBOURS = 0.5;  // a difference below half of the quarter before and of the quarter after it: the year does not fit its quarters
const SINGLE_DAYS = 125;        // a quarter has 12 to 17 weeks
const MAX_SHARE_JUMP = 1.18;    // average shares of neighbouring quarters; the smallest usual split is 6 for 5
const MAX_LAST_STEP = 1.25;     // a rise in the newest quarter that no later quarter confirms yet
const MIN_REMAINDER = 0.05;     // a difference far below the other quarters is a leftover of two wrong or differently rounded sums
const SAME = 0.0051;            // two printed amounts per share: half a cent on either side

const has = (c) => typeof c?.value === 'number' && Number.isFinite(c.value);
const empty = (reason) => ({ value: null, reason });
const clean = (x) => Math.round(x * 1e6) / 1e6;
const gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/** One amount per period, from the reports known on the data day. Two amounts for one period (a split, a correction) stay as a conflict. */
function periodsOf(facts, concept, unit, asOf) {
  const out = new Map();
  for (const r of facts?.facts?.['us-gaap']?.[concept]?.units?.[unit] || []) {
    if (!r.start || !r.end || r.filed > asOf || !FORMS.test(r.form || '') || !Number.isFinite(r.val)) continue;
    const key = r.start + '|' + r.end, old = out.get(key);
    if (!old) out.set(key, { start: r.start, end: r.end, val: r.val, accn: r.accn, filed: r.filed, conflict: false });
    else { if (Math.abs(old.val - r.val) > 1e-9) old.conflict = true; if (r.filed > old.filed) Object.assign(old, { val: r.val, accn: r.accn, filed: r.filed }); }
  }
  // Some firms attach the rate of one quarter to the cumulative period as well. Such a figure is no sum and is left out.
  const all = [...out.values()], single = (p) => gap(p.start, p.end) <= SINGLE_DAYS;
  return all.filter((p) => single(p) || p.val === 0 || !all.some((s) => single(s) && s.end === p.end && s.val === p.val));
}

/** A cumulative figure that did not grow: a quarter without a dividend only if it already held more than one payment, or none at all. */
function realZero(periods, { whole, before }) {
  if (whole.val === 0) return true;
  const singles = periods.filter((p) => gap(p.start, p.end) <= SINGLE_DAYS && p.start >= whole.start && p.end <= whole.end).map((p) => p.val);
  return singles.length > 0 && before.reduce((s, p) => s + p.val, 0) > Math.max(...singles) + 1e-9;
}

/** The amount of one quarter, or why there is none. */
function quarterOf(periods, start, end) {
  const upTo = periods.filter((p) => p.end === end), own = upTo.find((p) => Math.abs(gap(p.start, start)) <= EDGE_DAYS);
  const differences = [];
  for (const whole of upTo) {
    if (gap(whole.start, start) <= EDGE_DAYS) continue;
    // What lies before the quarter: one cumulative figure, or single figures that adjoin without a gap.
    for (const before of coverings(periods, whole.start, start)) differences.push({ whole, before, val: clean(whole.val - before.reduce((s, p) => s + p.val, 0)) });
  }
  const used = own ? [own] : differences.length ? [differences[0].whole, ...differences[0].before] : null;
  if (!used) return empty('quarter-missing');
  if (used.some((p) => p.conflict)) return empty('two-amounts-for-one-period');
  const value = own ? own.val : differences[0].val;
  if (differences.some((d) => ![d.whole, ...d.before].some((p) => p.conflict) && Math.abs(d.val - value) > SAME * (1 + d.before.length))) return empty('quarters-do-not-add-up');
  if (value < 0) return empty('negative');
  if (!own && value === 0 && !differences.some((d) => d.val === 0 && realZero(periods, d))) return empty('cumulative-figure-did-not-grow');
  return { value, start, end, derivation: own ? 'reported-3M' : 'cumulative-difference', accns: [...new Set(used.map((p) => p.accn))] };
}

/** Ways to cover the days from `from` up to the day before `to` with reported periods, longest first. */
function coverings(periods, from, to, depth = 0) {
  if (depth > 3) return [];
  const out = [];
  for (const p of periods.filter((x) => Math.abs(gap(from, x.start)) <= EDGE_DAYS && gap(x.end, to) >= 1 - EDGE_DAYS && gap(x.start, x.end) > 60).sort((a, b) => (a.end < b.end ? 1 : -1))) {
    if (Math.abs(gap(p.end, to) - 1) <= EDGE_DAYS) out.push([p]);
    else for (const rest of coverings(periods, new Date(Date.parse(p.end) + DAY).toISOString().slice(0, 10), to, depth + 1)) out.push([p, ...rest]);
  }
  return out;
}

/** Whether shares were split somewhere in the four quarters or after them: then the amounts per share do not belong together. */
function splitDoubt(quarters, listing) {
  if (/split/.test(listing?.reason || '')) return true;
  const counts = quarters.slice(0, 5).map((q) => q.dilutedShares).filter((c) => has(c) && c.value > 0).map((c) => c.value);
  return counts.some((c, i) => i && Math.max(c / counts[i - 1], counts[i - 1] / c) > MAX_SHARE_JUMP);
}

/** First and last day of the newest quarters; the record gives the first day only in its figures. */
function quarterDays(quarters) {
  return (quarters || []).map((q, i, all) => {
    const named = Object.values(q).find((c) => c?.start && c.end === q.end)?.start, before = all[i + 1]?.end;
    // A quarter of 16 or 17 weeks can stand without figures; it begins after the quarter before it.
    const next = before ? new Date(Date.parse(before) + DAY).toISOString().slice(0, 10) : null;
    return { end: q.end, dilutedShares: q.dilutedShares, start: named || (next && gap(next, q.end) >= 76 && gap(next, q.end) <= 125 ? next : null) };
  });
}

/** Sum of the last four quarters of one concept. */
function fourQuarters(facts, concept, quarters, unit, asOf) {
  const periods = periodsOf(facts, concept, unit, asOf);
  if (!periods.length) return empty('not-in-companyfacts');
  const four = quarters.slice(0, 4);
  if (four.length < 4) return empty('fewer-than-four-quarters');
  if (four.some((q) => !q.start)) return empty('quarter-without-a-first-day');
  if (four.some((q, i) => i && Math.abs(gap(q.end, four[i - 1].start) - 1) > EDGE_DAYS)) return empty('quarters-do-not-adjoin');
  const cells = four.map((q) => quarterOf(periods, q.start, q.end)), largest = Math.max(0, ...cells.filter(has).map((c) => c.value));
  cells.forEach((c, i) => { if (has(c) && c.derivation === 'cumulative-difference' && c.value > 0 && c.value < MIN_REMAINDER * largest) cells[i] = empty('remainder-too-small'); });
  const older = quarters[4]?.start ? quarterOf(periods, quarters[4].start, quarters[4].end) : null, row = [...cells, older];
  cells.forEach((c, i) => { if (i && has(c) && c.derivation === 'cumulative-difference' && c.value > 0 && [row[i - 1], row[i + 1]].every((x) => has(x) && c.value < MIN_OF_NEIGHBOURS * x.value)) cells[i] = empty('remainder-below-both-neighbours'); });
  const bad = cells.findIndex((c) => !has(c));
  if (bad >= 0) return empty(`quarter-${bad + 1}:${cells[bad].reason}`);
  return { value: clean(cells.reduce((s, c) => s + c.value, 0)), unit, start: four[3].start, end: four[0].end, derivation: 'four-quarters', quarters: cells, accns: [...new Set(cells.flatMap((c) => c.accns))] };
}

/**
 * True when the amounts leave no room for a special dividend.
 * @param {number[]} amounts dividend per share of the four quarters, newest first
 * @returns {boolean} whether the row can be taken as the regular dividend
 */
function noRoomForSpecial(amounts) {
  const [newest, ...before] = amounts;
  if (amounts.some((v) => v <= 0)) return amounts.every((v) => v === 0);
  // A special dividend is followed by a lower amount. So no quarter but the newest may be followed by one, and the newest may only fall
  // from three equal quarters; its own rise is not confirmed yet and has to be small.
  if (before.some((v, i) => i && v > before[i - 1])) return false;
  if (newest < before[0]) return new Set(before).size === 1;
  return newest / before[0] <= MAX_LAST_STEP;
}

/** Whether one of the quarters read had a higher dividend than the known one after it: such a firm has paid specials, or it cut. Newest first; an unknown quarter says nothing. */
function fellBefore(amounts) {
  const known = amounts.filter((v) => v !== null);
  return known.some((v, i) => i && v > known[i - 1]);
}

/**
 * The paid dividend, emptied where the firm tags its yearly rate on every quarter (AAON): each quarter with a payment then shows the whole declared year.
 * A special dividend does not look like that, because it makes one quarter larger than the others.
 */
function yearlyRate(paid, declared) {
  if (!has(paid) || !has(declared) || !(declared.value > 0)) return paid;
  const filled = paid.quarters.filter((q) => q.value > 0);
  return filled.length > 1 && filled.every((q) => Math.abs(q.value - declared.value) <= Math.min(SAME, 0.05 * declared.value)) ? empty('each-quarter-shows-the-declared-year') : paid;
}

/**
 * Dividend block of one listing.
 * @param {{facts: object|null, quarters: object[], currency: string, listing: object|undefined, marks: Array<{amount: number, declaredBy: string, accn: string}|{variable: true}>, asOf: string}} parts
 *   quarters: single quarters of the statement record, newest first. marks: special dividends per share marked in SEC data sets, by quarter end;
 *   or a firm that pays a variable part beside its base dividend, which equal quarters hide (Freeport-McMoRan).
 */
function dividendsOf({ facts, quarters, currency, listing, marks = [], asOf }) {
  const unit = currency + '/shares', all = (reason) => ({ declaredTtm: empty(reason), paidTtm: empty(reason), specialTtm: empty(reason), regularTtm: empty(reason) });
  if (!facts) return all('no-companyfacts');
  const days = quarterDays(quarters), split = splitDoubt(days, listing);
  const take = (concept) => { const sum = fourQuarters(facts, concept, days, unit, asOf); return has(sum) && sum.value > 0 && split ? empty('shares-split-or-count-jumped') : sum; };
  const declared = take(CONCEPTS.declared), paid = yearlyRate(take(CONCEPTS.paid), declared);
  const out = { declaredTtm: declared, paidTtm: paid };
  if (!has(declared)) return { ...out, specialTtm: empty('declared:' + declared.reason), regularTtm: empty('declared:' + declared.reason) };
  if (marks.some((m) => m.variable)) return { ...out, specialTtm: empty('part-of-the-dividend-is-variable'), regularTtm: empty('part-of-the-dividend-is-variable') };
  const amounts = declared.quarters.map((q) => q.value), within = marks.filter((m) => m.declaredBy >= declared.start && m.declaredBy <= declared.end);
  if (within.length) {
    const special = clean(within.reduce((s, m) => s + m.amount, 0)), rest = declared.quarters.map((q) => clean(q.value - within.filter((m) => m.declaredBy >= q.start && m.declaredBy <= q.end).reduce((s, m) => s + m.amount, 0)));
    // The mark has to explain the row: what is left must be a plain regular dividend, otherwise the total did not hold the special one.
    if (rest.every((v) => v > 0) && noRoomForSpecial(rest)) return { ...out, specialTtm: { value: special, unit, start: declared.start, end: declared.end, derivation: 'marked-in-the-filing', accns: [...new Set(within.map((m) => m.accn))] }, regularTtm: { value: clean(declared.value - special), unit, start: declared.start, end: declared.end, derivation: 'declared-minus-special', accns: declared.accns } };
    return { ...out, specialTtm: empty('mark-does-not-fit-the-quarters'), regularTtm: empty('mark-does-not-fit-the-quarters') };
  }
  // A rise in the newest quarter that no later one confirms is a year-end special in firms that paid one before (Apple Hospitality, Lamar).
  const periods = periodsOf(facts, CONCEPTS.declared, unit, asOf), history = days.map((q) => (q.start ? quarterOf(periods, q.start, q.end).value : null));
  if (!noRoomForSpecial(amounts) || (amounts[0] > amounts[1] && fellBefore(history))) return { ...out, specialTtm: empty('special-not-excluded'), regularTtm: empty('special-not-excluded') };
  return { ...out, specialTtm: empty('none-marked-and-quarters-even'), regularTtm: { value: declared.value, unit, start: declared.start, end: declared.end, derivation: 'declared-quarters-even', accns: declared.accns } };
}

module.exports = { dividendsOf, noRoomForSpecial };
