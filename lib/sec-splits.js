'use strict';
/**
 * lib/sec-splits.js: one share basis per series across stock splits, reverse splits and share dividends (W17 b6, shadow).
 *
 * A series shows the basis of the newest report known on the data day. A cell filed before a split takes the value a later filing
 * restates for the same period. Without one it is multiplied only where a reading of an official filing names ratio and effective
 * date (configs/sec-splits.json) and the cell's filing day lies clearly on one side of it (the effective day itself does not); otherwise it is empty as
 * 'split-basis-unknown'. A jump in a series is no split: only a reading, the firm's own split ratio in XBRL, or a period it
 * restates together with its earnings per share counts.
 */
const { effectiveDay } = require('./sec-single-quarters.js');

const DAY = 86400000;
const SHARES = ['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'];
const PER_SHARE = ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted'];
const TAG = /^StockholdersEquityNoteStockSplitConversionRatio/;
const MATCH = 0.05;       // a restated count over the old one must give the ratio within this
const JUMP = 1.45;        // smallest restated change (a 3-for-2 split) that shows another basis by itself
const SAME = 0.003;       // below JUMP a split changes every period of a report by one ratio; other restatements do not
const COVER_DAYS = 200;   // a ratio tag this close to a reading's date speaks of the same split

const days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const near = (a, b) => Math.abs(days(a, b)) <= 3;
const sameRatio = (a, b) => Math.abs(a / b - 1) <= 0.02;
/** The ratio of a usual small split or share dividend: 5 for 4, 6 for 5, 4 for 3, 5 percent, or the reverse. */
const usual = (k) => { const up = Math.max(k, 1 / k); return [20, 12].some((n) => Math.round(up * n) > n && Math.abs(up * n / Math.round(up * n) - 1) <= 0.001); };
const has = (c) => !!c && c.value !== null && c.value !== undefined;
const samePeriod = (a, b) => near(a.start, b.start) && near(a.end, b.end);

/**
 * The splits of one firm as known on the data day.
 * @param {{facts: Function, gaap: object, isKnown: Function}} open Facts of the firm. @param {{unit: string, docs: object[], asOf: string, entries: object[]}} input
 *   entries are the readings of this firm: factor (new shares per old one), from and to (effective date, a month as a range), accn and filed of the
 *   filing that states them; notASplit marks a ratio tag or restatement that was read and is none.
 * @returns {{prefer: Function, named: Function, apply: Function, later: object[]}} prefer drops an old-basis version of a period that a later
 *   filing restates, named records on the cell which figure that was; apply puts one cell of a series on the basis; later names the splits after the newest report.
 */
function openSplits(open, { unit, docs, asOf, entries = [] }) {
  const newest = docs.reduce((a, d) => (d.filed > a ? d.filed : a), '');
  const read = entries.filter((e) => !e.filed || effectiveDay(e.filed) <= asOf);
  const splits = read.filter((e) => !e.notASplit && e.from <= asOf);
  const before = splits.filter((s) => s.from <= newest); // on or before the newest report: the series is on their new basis
  const later = splits.filter((s) => s.from > newest).map(({ factor, from, accn }) => ({ factor, effective: from, accn }));
  const dismissed = (k) => read.some((e) => e.notASplit && (sameRatio(e.factor, k) || sameRatio(e.factor, 1 / k)));

  // Every version of every period's share count, with the earnings per share of the same filing.
  const periods = [];
  for (const concept of SHARES) for (const f of open.facts(concept, 'shares')) {
    if (!f.start || !(f.val > 0)) continue;
    let p = periods.find((x) => x.concept === concept && samePeriod(x, f));
    if (!p) periods.push(p = { concept, start: f.start, end: f.end, versions: [] });
    p.versions.push(f);
  }
  const eps = (f) => PER_SHARE.flatMap((c) => open.facts(c, unit + '/shares')).find((x) => x.accn === f.accn && x.start === f.start && x.end === f.end)?.val;

  const doubted = new Set(), walls = [], small = []; // splits whose ratio a restated period does not give; days before which the basis is unknown; restatements below JUMP
  for (const { versions } of periods) {
    const sorted = [...versions].sort((a, b) => (a.filed < b.filed ? -1 : a.filed > b.filed ? 1 : 0));
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1], b = sorted[i];
      if (before.some((s) => [a, b].some((v) => v.filed >= s.from && v.filed <= s.to))) continue;
      const between = before.filter((s) => a.filed < s.from && b.filed > s.to), expected = between.reduce((x, s) => x * s.factor, 1), seen = b.val / a.val;
      if (between.length) { if (Math.abs(seen / expected - 1) > MATCH) for (const s of between) doubted.add(s); continue; }
      const x = eps(a), y = eps(b);
      if (seen < JUMP && seen > 1 / JUMP) {
        // The earnings per share, printed in cents, moved against the shares: by the ratio, and by more than rounding explains.
        const cents = 0.005 * (1 + 1 / seen) + 1e-6, shown = Math.abs(y - x / seen) <= cents && Math.abs(x - x / seen) > 2 * cents;
        if (a.accn !== b.accn) small.push({ a: a.filed, b, seen, shown });
        continue;
      }
      // The firm prints the same period with more shares and, to match, less per share: another basis, though no reading names it.
      if (Math.abs(x) >= 0.05 && Number.isFinite(y) && Math.abs((y * b.val) / (x * a.val) - 1) <= MATCH && !dismissed(seen)) walls.push({ day: b.filed, why: 'restated-without-a-read-split' });
    }
  }

  // A smaller change has other causes too (what counts as dilution, prefunded warrants); those change each period by another ratio.
  for (const r of small.filter((o) => o.shown && !dismissed(o.seen))) {
    const others = small.filter((o) => o !== r && o.b.accn === r.b.accn && !(o.a > r.a && Math.abs(o.seen - 1) <= SAME));
    const ratios = [r, ...others].map((o) => o.seen), spread = Math.max(...ratios) / Math.min(...ratios) - 1;
    if (others.length ? spread <= SAME : usual(r.seen)) walls.push({ day: r.b.filed, why: 'restated-without-a-read-split' });
  }

  const tags = new Map();
  for (const [concept, node] of Object.entries(open.gaap)) if (TAG.test(concept)) for (const f of node.units?.pure || []) {
    if (!(f.val > 0) || f.val === 1 || !f.filed || !f.end || !open.isKnown(f.filed)) continue;
    const t = tags.get(f.val) || tags.set(f.val, { val: f.val, first: f.filed, ends: [] }).get(f.val);
    if (f.filed < t.first) t.first = f.filed;
    t.ends.push(f.end);
  }
  for (const t of tags.values()) {
    const covered = read.some((e) => {
      const ratio = sameRatio(e.factor, t.val) || sameRatio(e.factor, 1 / t.val);
      if (e.notASplit) return ratio;
      return t.ends.every((end) => Math.abs(days(e.from, end)) <= COVER_DAYS) || (ratio && days(t.first, e.from) <= COVER_DAYS && days(e.from, t.first) <= 800);
    });
    // The report that first names the ratio has the new basis; what was filed before it may not.
    if (!covered) walls.push({ day: t.first, why: 'ratio-tag-without-a-read-split' });
  }

  /** Of one period, a version filed before a split gives way to one filed after it. */
  const prefer = (rows) => rows.filter((r) => !before.some((s) => r.filed <= s.to && rows.some((o) => o.filed > s.to && samePeriod(o, r))));

  /** Names the figure a restated quarter replaced (years carry it from the newest version already). */
  function named(cell, all) {
    const was = has(cell) && all.find((r) => samePeriod(r, cell) && r.filed < cell.filed && before.some((s) => r.filed <= s.to && cell.filed > s.to));
    return was ? { ...cell, restated: { from: was.val, accn: was.accn, filed: was.filed } } : cell;
  }

  function apply(cell) {
    if (!has(cell)) return cell;
    const unknown = (why) => ({ value: null, reason: 'split-basis-unknown', why, concept: cell.concept, other: [cell.value], accn: cell.accn, filed: cell.filed });
    const wall = walls.find((w) => cell.filed < w.day);
    if (wall) return unknown(wall.why);
    if (before.some((s) => cell.filed >= s.from && cell.filed <= s.to)) return unknown('filed-around-the-effective-date');
    const due = before.filter((s) => cell.filed < s.from);
    // Where the newest report itself lies inside an effective range, the basis of the series is not settled.
    if (due.some((s) => newest <= s.to)) return unknown('newest-report-around-the-effective-date');
    if (due.some((s) => doubted.has(s))) return unknown('restated-periods-give-another-ratio');
    const mark = later.length ? { splitAfterNewestReport: later } : {};
    if (!due.length) return { ...cell, ...mark };
    const factor = due.reduce((x, s) => x * s.factor, 1);
    return { ...cell, value: cell.value * factor, filedValue: cell.value, splitRatio: factor, splits: due.map((s) => ({ factor: s.factor, effective: s.from, accn: s.accn })), ...mark };
  }
  return { prefer, named, apply, later };
}

module.exports = { openSplits };
