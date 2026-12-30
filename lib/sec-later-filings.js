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
const OTHER_QUARTER = 'own-filing-gives-another-quarter', LATER = 'later-filing-gives-another-figure', TWO_BASES = 'parts-on-two-bases', SUM = 'later-filing-gives-another-sum';
const at = (d) => Date.parse(d) / DAY, close = (a, b) => Math.abs(at(a) - at(b)) <= NEAR, length = (x) => at(x.end) - at(x.start) + 1;
const dayBefore = (d) => new Date(Date.parse(d) - DAY).toISOString().slice(0, 10);
const dayAfter = (d) => new Date(Date.parse(d) + DAY).toISOString().slice(0, 10);
const same = (a, b) => close(a.start, b.start) && close(a.end, b.end);

/** Unit a filing gives its amounts in: the largest power of ten up to a million that divides all of them. */
function unitOf(values) {
  let step = 1;
  while (step < 1e6 && values.every((v) => Number.isInteger(v) && v % (step * 10) === 0)) step *= 10;
  return step;
}

/**
 * Rows a filing gives under a wrong date. It gives the same amount for a second period too, but that alone proves nothing: two quarters can both be corrected to
 * 90, and a half year can shrink to its second quarter because the first one was taken out. Such a row is set aside only where one single filing, this one or one
 * as new as it, says outright what the quarters here say: it gives the same period with that amount (Cimpress), or all the parts of it, or a longer period and
 * the whole rest of that. Amounts of filings of different days are never put together: each can come from another correction. Without such a filing the row
 * counts, and the quarter is emptied (Tractor Supply, NiSource: the year under the dates of its last quarter, the nine months only in other reports).
 * @param {object[]} rows Filed rows of one concept. @param {Map<string, string>} filed Day of each filing. @param {function(string): number} half Half the unit of a filing.
 * @param {object[]} cells Quarters read from the printed statements under this concept. @returns {Set<object>} The rows to set aside.
 */
function wrongDates(rows, filed, half, cells) {
  const twins = new Map(), out = new Set();
  for (const f of rows) if (f.val !== 0) { const l = rows.filter((x) => x.accn === f.accn && x.val === f.val && !same(x, f)); if (l.length) twins.set(f, l); }
  const parts = cells.flatMap((c) => c.parts || [{ ...c, val: c.value }]);
  const shown = (f, val, off) => parts.some((p) => same(p, f) && Math.abs(p.val - val) <= off) || tiles(cells, [], f.start, f.end).some((run) => Math.abs(run.reduce((sum, c) => sum + c.value, 0) - val) <= off + (run.length + 1) * half(f.accn));
  for (const [f, others] of twins) {
    const said = [...new Set(rows.map((x) => x.accn))].filter((accn) => filed.get(accn) >= filed.get(f.accn)).flatMap((accn) => {
      const given = rows.filter((x) => x.accn === accn && (!twins.has(x) || others.includes(x))), whole = given.filter((x) => at(x.start) <= at(f.start) + NEAR && at(x.end) >= at(f.end) - NEAR && !same(x, f));
      const says = (some, wholes) => [...sums(some, f.start, f.end), ...wholes.flatMap((x) => (close(x.start, f.start) ? sums(some, dayAfter(f.end), x.end) : close(x.end, f.end) ? sums(some, x.start, dayBefore(f.start)) : []).map(([v, n]) => [x.val - v, n + 1]))];
      // Of two rows with one amount either can be the wrong one. So the other one proves something only as a whole that the page prints (the year): a half year of 120
      // and a quarter of nothing beside nine months of 120 say as well that the half year is wrong.
      const sure = says(given.filter((x) => !others.includes(x)), whole.filter((x) => !others.includes(x) || parts.some((p) => p.accn === x.accn && same(p, x) && p.val === x.val))).map(([v]) => v);
      return says(given, whole).map(([v, n]) => [v, n * half(accn) + half(f.accn), sure.includes(v)]);
    });
    // Where a filing arrives at the amount of the row itself, the row stands under its right date.
    if (said.some((x) => x[2]) && said.every(([v, off]) => Math.abs(v - f.val) > off && shown(f, v, off))) out.add(f);
  }
  return out;
}

/** What the rows of one filing give for the time between two days, one row or up to four in a line: amounts, each with the number of its rows. */
function sums(given, start, end, left = 4) {
  return given.filter((x) => close(x.start, start) && at(x.end) <= at(end) + NEAR).flatMap((x) => (close(x.end, end) ? [[x.val, 1]] : left > 1 ? sums(given, dayAfter(x.end), end, left - 1).map(([v, n]) => [x.val + v, n + 1]) : []));
}

/** Filed facts of one concept in the reports that carry statements, and half the unit each filing gives it in (Republic Services: this line in millions, others in thousands). */
function reader(facts, currency, reports, cells) {
  const filed = new Map(reports.map((d) => [d.accn, d.filed])), gaap = facts?.facts?.['us-gaap'] || {}, byConcept = new Map();
  return {
    filed,
    of: (concept) => {
      if (!byConcept.has(concept)) {
        const rows = (gaap[concept]?.units?.[currency] || []).filter((f) => f.start && filed.has(f.accn));
        const units = new Map(), half = (accn) => { if (!units.has(accn)) units.set(accn, 0.5 * unitOf(rows.filter((f) => f.accn === accn).map((f) => f.val))); return units.get(accn); };
        const wrong = wrongDates(rows, filed, half, cells.filter((c) => c.concept === concept));
        byConcept.set(concept, { filed, half, rows: rows.filter((f) => !wrong.has(f)) });
      }
      return byConcept.get(concept);
    },
  };
}

/** Concepts a firm moves one printed line between. The profit of all holders is none of them: it is another line. */
const ONE_LINE = [['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax'], ['NetIncomeLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic']];
/** What the filings give under the other concepts of the line. */
const beside = (known, concept) => (ONE_LINE.find((l) => l.includes(concept)) || []).filter((c) => c !== concept).map((c) => known.of(c));
/**
 * Whether a filing gives an amount again for the same period under another concept of the same line. Then it moved the concept to another row and disputes nothing
 * (Ensign: 1,173.041 total revenue, later under Revenues, the old concept on "Service revenue"; Bel Fuse: the parent's profit).
 */
const movedConcept = (others) => (accn, p, value) => others.some((o) => o.rows.some((x) => x.accn === accn && same(x, p) && Math.abs(x.val - value) <= o.half(accn)));

/** Why a filing contradicts one quarter by itself or by a period it was calculated from, or null. */
function byItself(cell, { rows, filed, half }, moved) {
  const parts = cell.parts || [cell], own = new Set(parts.map((p) => p.accn)), last = parts.map((p) => filed.get(p.accn) || '').sort().pop();
  // A turned sign alone disputes nothing: some filers enter a loss without its minus.
  // Half the rougher unit is rounding, so two amounts in one unit have to be equal; only for a quarter calculated from two periods the roundings add up.
  const differ = (f, v, off, calculated) => Math.abs(Math.abs(f.val) - Math.abs(v)) > (calculated ? half(f.accn) + off : Math.max(half(f.accn), off));
  // Only the last word on a period counts: a still newer filing that gives the amount shown again, and gives it for no second period, settles it (UFP Technologies 2025: 43.543, then 43.544, then 43.543).
  // Not so against the filings behind the quarter themselves: two versions of the books in one calculation stay two.
  const settled = (f, p, ...amount) => !own.has(f.accn) && rows.some((x) => filed.get(x.accn) > filed.get(f.accn) && same(x, p) && x.val * amount[0] > 0 && !differ(x, ...amount) && !rows.some((y) => y.accn === x.accn && y.val === x.val && !same(y, x)));
  const now = [cell.value, cell.uncertainty || half(cell.accn), !!cell.parts];
  const quarter = rows.filter((f) => same(f, cell) && (own.has(f.accn) || filed.get(f.accn) > last) && differ(f, ...now) && !settled(f, cell, ...now) && !moved(f.accn, cell, cell.value));
  if (quarter.length) return quarter.some((f) => own.has(f.accn)) ? OTHER_QUARTER : LATER;
  if (!cell.parts) return null;
  for (const p of parts) for (const f of rows) {
    if (f.accn === p.accn || !same(f, p) || !(own.has(f.accn) || filed.get(f.accn) > filed.get(p.accn)) || !differ(f, p.val, half(p.accn)) || settled(f, p, p.val, half(p.accn)) || moved(f.accn, p, p.val)) continue;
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

const isQuarter = (x) => length(x) >= 75 && length(x) <= 125;

/**
 * Every way to fill the time between two days with at most four quarters, newest first. An empty quarter is filled with each amount any filing gives for it, so
 * a hole does not end the check, with either sign, as a loss may lack its minus (OPKO 2026: second quarter empty, -51.017 and -6.972 filed, the later half year is -50.033).
 */
function tiles(cells, rows, start, end, left = 4) {
  if (!left) return [];
  const own = cells.filter((x) => close(x.end, end));
  const here = own.length ? own : rows.filter((x) => isQuarter(x) && close(x.end, end)).flatMap((x) => [x.val, -x.val].map((value) => ({ start: x.start, end: x.end, value, accn: x.accn, hole: true })));
  return here.flatMap((c) => close(c.start, start) ? [[c]] : c.start < start ? [] : tiles(cells, rows, start, dayBefore(c.start), left - 1).map((run) => [c, ...run]));
}

/** The whole period of a filed sum, and the period without the newest quarter as the same filing gives it. */
function goalsOf(f, rows, half) {
  const goals = [{ start: f.start, end: f.end, val: f.val, off: half(f.accn) }];
  for (const q of rows) if (q.accn === f.accn && close(q.end, f.end) && isQuarter(q)) goals.push({ start: f.start, end: dayBefore(q.start), val: f.val - q.val, turned: f.val + q.val, off: 2 * half(f.accn) });
  return goals;
}

/**
 * Quarters a filing gives only as its half year less the newest quarter. An empty quarter is tried with them too before a sum counts as contradicted: the only
 * amount filed for it directly can be outdated (Kinetik, first quarter of 2024: 233.559 on the old books, 48.742 less 37.192 in the report a year later).
 */
const lessNewest = (rows) => rows.flatMap((f) => rows.filter((q) => q.accn === f.accn && close(q.end, f.end) && isQuarter(q)).map((q) => ({ start: f.start, end: dayBefore(q.start), val: f.val - q.val, accn: f.accn })));

/** Whether a row of quarters gives a sum within the rounding of all its parts. */
function fits(run, g, half) {
  const sum = run.reduce((s, c) => s + c.value, 0), gap = Math.min(Math.abs(g.val - sum), Math.abs((g.turned ?? g.val) - sum)), off = 2 * (g.off + run.reduce((s, c) => s + (c.uncertainty || half(c.accn)), 0)); // twice: Crescent's own columns miss each other by more than their rounding
  return gap <= off;
}

/** Quarters that no longer add up to what a later filing gives for several of them together. */
function bySum(cells, { rows, filed, half }, others, moved) {
  // Whether a filing of that day or later gives the quarter again with the same amount: then it is not the one that moved.
  const repeated = (c, from) => rows.some((x) => filed.get(x.accn) >= from && same(x, c) && Math.abs(x.val - c.value) <= half(x.accn) + (c.uncertainty || half(c.accn)));
  const wider = [...rows, ...lessNewest(rows)], out = new Map(), unknown = new Set(), day = (c) => (c.parts || [c]).map((p) => filed.get(p.accn) || '').sort().pop();
  for (const f of rows) {
    if (length(f) < 150 || length(f) > 380) continue;
    // Only the last word on a period counts (AeroVironment corrected its nine months, and the older quarters fit to the correction).
    if (rows.some((x) => same(x, f) && x.val !== f.val && filed.get(x.accn) > filed.get(f.accn))) continue;
    // The same sum under another concept of the line, with the empty quarters filled from there.
    const again = others.flatMap((o) => o.rows.filter((x) => x.accn === f.accn && same(x, f)).flatMap((x) => goalsOf(x, o.rows, o.half).map((g) => ({ g, o }))));
    for (const g of goalsOf(f, rows, half)) {
      const runs = tiles(cells, rows, g.start, g.end);
      const earlier = (c) => day(c) < filed.get(f.accn) && ![{ ...c, val: c.value }, ...(c.parts || [])].some((p) => moved(f.accn, p, p.val));
      if (!runs.length) for (const c of cells) if (at(c.start) >= at(g.start) - NEAR && at(c.end) <= at(g.end) + NEAR && earlier(c)) unknown.add(c);
      const older = [...new Set(runs.flat())].filter((c) => !c.hole && earlier(c));
      if (!older.length || [...runs, ...tiles(cells, wider, g.start, g.end)].some((run) => fits(run, g, half)) || again.some((x) => same(x.g, g) && tiles(cells, x.o.rows, g.start, g.end).some((run) => fits(run, x.g, x.o.half)))) continue;
      const open = older.filter((c) => !repeated(c, filed.get(f.accn)));
      (open.length ? open : older).forEach((c) => { if (!(out.get(c) > filed.get(f.accn))) out.set(c, filed.get(f.accn)); });
    }
  }
  // A quarter beside an empty one no filing gives an amount for: its own report repeats, as the quarter a year before, an amount a later filing has just contradicted.
  // So that report stands on the old books (AnaptysBio 2026: -34.637 beside -27.539, the later half years are +32.322 and +43.469). Not so where a filing
  // since then repeats the quarter (BitMine, November 2024: -884 thousand in both).
  for (const c of unknown) for (const [y, when] of [...out]) if (when > day(c) && !repeated(c, when) && Math.abs(at(c.end) - at(y.end) - 365) <= 10 && rows.some((x) => x.accn === c.accn && same(x, y))) out.set(c, when);
  return new Set(out.keys());
}

/**
 * The record with every contradicted quarter emptied.
 * @param {object} record Result of officialStatements. @param {object|null} facts The companyfacts it was read from, with the instances put in.
 * @param {Array<{accn: string, filed: string}>} reports Filings that carry statements, as known on the data day. @param {string[]} lines Lines to look at.
 * @returns {object} The same record, or a copy whose quarters differ only in emptied cells: { value: null, reason }.
 */
function withoutContradicted(record, facts, reports, lines) {
  if (record.status !== 'ok' || !record.quarters?.length) return record;
  // A figure held back for its statement takes part like a shown one: without it the sums of its neighbours have a hole, and a contradicted one of them would stand (BXP, nine months of 2026).
  const cellsOf = (name) => record.quarters.map((q) => q[name]?.held || q[name]).filter((c) => c && Number.isFinite(c.value) && c.start && c.concept);
  const known = reader(facts, record.currency, reports, lines.flatMap(cellsOf)), gone = new Map();
  for (const name of lines) {
    const cells = cellsOf(name);
    for (const concept of new Set(cells.map((c) => c.concept))) {
      const about = known.of(concept), others = beside(known, concept), moved = movedConcept(others), mine = cells.filter((c) => c.concept === concept);
      const all = concept === 'NetIncomeLoss' ? known.of('ProfitLoss').rows : [];
      for (const c of mine) { const why = byItself(c, about, moved) || (mixedIncome(c, about.rows, all) ? TWO_BASES : null); if (why) gone.set(c, why); }
      for (const c of bySum(mine.filter((x) => !gone.has(x)), about, others, moved)) gone.set(c, SUM);
    }
  }
  if (!gone.size) return record;
  return { ...record, quarters: record.quarters.map((q) => Object.fromEntries(Object.entries(q).map(([n, c]) => [n, gone.has(c) ? { value: null, reason: gone.get(c) } : c]))) };
}

module.exports = { withoutContradicted, OTHER_QUARTER, LATER, TWO_BASES, SUM };
