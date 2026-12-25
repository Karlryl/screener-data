'use strict';
/**
 * lib/sec-later-filings.js: which quarters of a US firm another of its own filings contradicts (W17 step 2j). Pure, no network, no vendor figure.
 *
 * The reader takes a quarter from the printed income statements. A later report can change it without printing it there: the statement of equity gives the
 * older quarters anew, or only the nine months are printed again and the older quarters no longer add up to them (a sold business, a corrected error). And a
 * calculated quarter can take its year from one version of the books and its nine months from another. The filed facts show all of this. A contradicted quarter
 * is emptied, never replaced: which of the two bases belongs beside its neighbours is not decided here. Rules: docs/w17/firmenreihen.md.
 */
const DAY = 86400000, NEAR = 3;
/** Smallest difference that counts, as a share of the quarter: below it a report only rounds anew. */
const ROUNDED_ANEW = 0.001;
const OTHER_QUARTER = 'own-filing-gives-another-quarter', LATER = 'later-filing-gives-another-figure', TWO_BASES = 'parts-on-two-bases', SUM = 'later-filing-gives-another-sum';
const at = (d) => Date.parse(d) / DAY, close = (a, b) => Math.abs(at(a) - at(b)) <= NEAR, length = (x) => at(x.end) - at(x.start) + 1;
const same = (a, b) => close(a.start, b.start) && close(a.end, b.end);

/** Unit a filing gives its amounts in: the largest power of ten up to a million that divides all of them. */
function unitOf(values) {
  let step = 1;
  while (step < 1e6 && values.every((v) => Number.isInteger(v) && v % (step * 10) === 0)) step *= 10;
  return step;
}

/**
 * One amount under two periods of one filing: one of the two dates is a mistake, so neither row speaks against anything. Annual reports file the year again under
 * the dates of its last quarter (Tractor Supply, NiSource), quarterly ones the new quarter under those of an old one (H&R Block).
 */
const underTwoPeriods = (f, rows) => f.val !== 0 && rows.some((x) => x.accn === f.accn && x.val === f.val && !same(x, f));

/** Filed facts of one concept in the reports that carry statements, and half the unit each filing gives it in (Republic Services: this line in millions, others in thousands). */
function reader(facts, currency, reports) {
  const filed = new Map(reports.map((d) => [d.accn, d.filed])), gaap = facts?.facts?.['us-gaap'] || {}, byConcept = new Map();
  return {
    filed,
    of: (concept) => {
      if (!byConcept.has(concept)) {
        const rows = (gaap[concept]?.units?.[currency] || []).filter((f) => f.start && filed.has(f.accn));
        const units = new Map(), half = (accn) => { if (!units.has(accn)) units.set(accn, 0.5 * unitOf(rows.filter((f) => f.accn === accn).map((f) => f.val))); return units.get(accn); };
        byConcept.set(concept, { filed, half, rows: rows.filter((f) => !underTwoPeriods(f, rows)) });
      }
      return byConcept.get(concept);
    },
  };
}

/** Why a filing contradicts one quarter by itself or by a period it was calculated from, or null. */
function byItself(cell, { rows, filed, half }) {
  const parts = cell.parts || [cell], own = new Set(parts.map((p) => p.accn)), last = parts.map((p) => filed.get(p.accn) || '').sort().pop();
  // A turned sign alone disputes nothing: some filers enter a loss without its minus.
  const differ = (f, v, off) => Math.abs(Math.abs(f.val) - Math.abs(v)) > Math.max(half(f.accn) + off, ROUNDED_ANEW * Math.abs(cell.value));
  const quarter = rows.filter((f) => same(f, cell) && (own.has(f.accn) || filed.get(f.accn) > last) && differ(f, cell.value, cell.uncertainty || half(cell.accn)));
  if (quarter.length) return quarter.some((f) => own.has(f.accn)) ? OTHER_QUARTER : LATER;
  if (!cell.parts) return null;
  for (const p of parts) for (const f of rows) {
    if (f.accn === p.accn || !same(f, p) || !(own.has(f.accn) || filed.get(f.accn) > filed.get(p.accn)) || !differ(f, p.val, half(p.accn))) continue;
    return own.has(f.accn) ? TWO_BASES : LATER;
  }
  return null;
}

/**
 * Whether a net income was calculated from a year before and nine months after the share of others: the year is filed equal to the profit of all, the shorter period is not
 * (Sunoco 2025: 527 less 426 gives 101 million, on one basis it is 97).
 */
function mixedIncome(cell, own, all) {
  const [big, ...small] = cell.parts || [], less = (p) => { const a = own.find((f) => f.accn === p.accn && same(f, p)), b = all.find((f) => f.accn === p.accn && same(f, p)); return a && b ? b.val - a.val : null; };
  return !!big && less(big) === 0 && small.some((p) => Math.abs(less(p)) > (cell.uncertainty || 0)); // a share of others within the rounding (Astec, Owens Corning) moves nothing
}

/** The quarters before a day back to another, newest first, when they fill the time between without a gap; else null. */
function tiles(cells, start, end) {
  const out = [];
  for (let to = end; ;) {
    const c = cells.find((x) => close(x.end, to));
    if (!c) return null;
    out.push(c);
    if (close(c.start, start)) return out;
    if (out.length === 4 || c.start < start) return null;
    to = new Date(Date.parse(c.start) - DAY).toISOString().slice(0, 10);
  }
}

/** Quarters that no longer add up to what a later filing gives for several of them together. */
function bySum(cells, { rows, filed, half }) {
  const out = new Set(), day = (c) => (c.parts || [c]).map((p) => filed.get(p.accn) || '').sort().pop();
  for (const f of rows) {
    if (length(f) < 150 || length(f) > 380) continue;
    // Only the last word on a period counts (AeroVironment corrected its nine months, and the older quarters fit to the correction).
    if (rows.some((x) => same(x, f) && x.val !== f.val && filed.get(x.accn) > filed.get(f.accn))) continue;
    // The whole period, and the period without the newest quarter as the same filing prints it.
    const goals = [{ start: f.start, end: f.end, val: f.val, off: half(f.accn) }];
    for (const q of rows) if (q.accn === f.accn && close(q.end, f.end) && length(q) >= 75 && length(q) <= 125) goals.push({ start: f.start, end: new Date(Date.parse(q.start) - DAY).toISOString().slice(0, 10), val: f.val - q.val, turned: f.val + q.val, off: 2 * half(f.accn) });
    for (const g of goals) {
      const run = tiles(cells, g.start, g.end), older = (run || []).filter((c) => day(c) < filed.get(f.accn));
      if (!older.length) continue;
      const sum = run.reduce((s, c) => s + c.value, 0), gap = Math.min(Math.abs(g.val - sum), Math.abs((g.turned ?? g.val) - sum)), off = 2 * (g.off + run.reduce((s, c) => s + (c.uncertainty || half(c.accn)), 0)); // twice: Crescent's own columns miss each other by more than their rounding
      if (gap <= Math.max(off, ROUNDED_ANEW * Math.max(...run.map((c) => Math.abs(c.value))))) continue;
      // A quarter the later filing gives again with the same amount is not the one that moved.
      const open = older.filter((c) => !rows.some((x) => filed.get(x.accn) >= filed.get(f.accn) && same(x, c) && Math.abs(x.val - c.value) <= half(x.accn) + (c.uncertainty || half(c.accn))));
      (open.length ? open : older).forEach((c) => out.add(c));
    }
  }
  return out;
}

/**
 * The record with every contradicted quarter emptied.
 * @param {object} record Result of officialStatements. @param {object|null} facts The companyfacts it was read from, with the instances put in.
 * @param {Array<{accn: string, filed: string}>} reports Filings that carry statements, as known on the data day. @param {string[]} lines Lines to look at.
 * @returns {object} The same record, or a copy whose quarters differ only in emptied cells: { value: null, reason }.
 */
function withoutContradicted(record, facts, reports, lines) {
  if (record.status !== 'ok' || !record.quarters?.length) return record;
  const known = reader(facts, record.currency, reports), gone = new Map();
  for (const name of lines) {
    const cells = record.quarters.map((q) => q[name]).filter((c) => c && Number.isFinite(c.value) && c.start && c.concept);
    for (const concept of new Set(cells.map((c) => c.concept))) {
      const about = known.of(concept), mine = cells.filter((c) => c.concept === concept);
      const all = concept === 'NetIncomeLoss' ? known.of('ProfitLoss').rows : [];
      for (const c of mine) { const why = byItself(c, about) || (mixedIncome(c, about.rows, all) ? TWO_BASES : null); if (why) gone.set(c, why); }
      for (const c of bySum(mine.filter((x) => !gone.has(x)), about)) gone.set(c, SUM);
    }
  }
  if (!gone.size) return record;
  return { ...record, quarters: record.quarters.map((q) => Object.fromEntries(Object.entries(q).map(([n, c]) => [n, gone.has(c) ? { value: null, reason: gone.get(c) } : c]))) };
}

module.exports = { withoutContradicted, OTHER_QUARTER, LATER, TWO_BASES, SUM };
