'use strict';
/**
 * lib/sec-interim.js: the figures of a filer since its newest annual report, from its quarterly reports in SEC company facts
 * (docs/sec-annual-history.md, "Interim"). Pure functions, no file and no network.
 *
 * A quarterly report prints the year to date beside the same months of the year before. Both are taken as printed; quarters are never added up.
 */

const DAY = 86400000;
const TEN_Q = /^10-QT?(\/A)?$/;
const NEAR_DAYS = 10;                    // 52/53-week years end on a weekday, so the same quarter ends up to a week apart
const MONTHS_12 = 365.25;
/** Totals whose newest balance day is the day a quarterly report is made up to. */
const BALANCE = ['Assets', 'LiabilitiesAndStockholdersEquity', 'StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'];
/** Said where a filer has given no quarterly report since the newest annual one. */
const NO_REPORT = 'no-interim-report', NOT_IN_FACTS = 'report-not-in-company-facts';
const OTHER_PERIOD = 'other-period-than-the-measure';
const ROUNDED_DAYS = 20;                 // the statement sets round a day to the end of a month

const days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const near = (a, b, shift = 0) => Math.abs(days(a, b) - shift) <= NEAR_DAYS;

/**
 * The quarterly reports of a filer with the day each is made up to.
 * @param {object} gaap The us-gaap node of SEC company facts.
 * @returns {Array<{accn: string, form: string, filed: string, end: string}>} Oldest day first, for one day in the order of filing.
 */
function quarterlyReports(gaap) {
  const reports = new Map();
  for (const tag of BALANCE) {
    for (const x of gaap[tag]?.units?.USD || []) {
      if (!TEN_Q.test(x.form || '') || x.start || x.end > x.filed) continue;
      const known = reports.get(x.accn);
      // The first total that a report gives decides; a later one of the list only stands in for it.
      if (!known) reports.set(x.accn, { accn: x.accn, form: x.form, filed: x.filed, end: x.end, by: tag });
      else if (known.by === tag && x.end > known.end) known.end = x.end;
    }
  }
  // Funds and other reports without any of these totals: the day that most figures of the report share, the newer one of two.
  const rest = new Map();
  for (const node of Object.values(gaap)) for (const unit of Object.values(node.units || {})) for (const x of unit) {
    if (!TEN_Q.test(x.form || '') || reports.has(x.accn) || x.end > x.filed) continue;
    if (!rest.has(x.accn)) rest.set(x.accn, { accn: x.accn, form: x.form, filed: x.filed, ends: new Map() });
    const { ends } = rest.get(x.accn);
    ends.set(x.end, (ends.get(x.end) || 0) + 1);
  }
  for (const { ends, ...r } of rest.values()) {
    const [end, count] = [...ends].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0];
    if (count > 1) reports.set(r.accn, { ...r, end });
  }
  return [...reports.values()].map(({ by, ...r }) => r).sort((a, b) => a.end.localeCompare(b.end) || a.filed.localeCompare(b.filed) || a.accn.localeCompare(b.accn));
}

/**
 * One amount of a report for a period, under the tag that the annual report uses for the field. A tag "A+B" is the sum of both.
 * @param {object} gaap The us-gaap node. @param {string} tag Tag of the annual cell. @param {string} accn Accession number of the report.
 * @param {(fact: object) => boolean} fits Whether a fact is of the wanted period.
 * @returns {{v: (number|null), start?: string, end?: string, reason?: string}} The amount with its period, or why there is none.
 */
function amount(gaap, tag, accn, fits) {
  let sum = null;
  for (const part of tag.split('+')) {
    if (!/^[A-Z]\w*$/.test(part)) return { v: null, reason: 'annual-figure-under-no-single-tag' };
    const found = (gaap[part]?.units?.USD || []).filter((x) => x.accn === accn && fits(x));
    if (!found.length) return { v: null, reason: 'not-reported' };
    if (new Set(found.map((x) => x.start + '|' + x.end + '|' + x.val)).size > 1) return { v: null, reason: 'two-values-in-one-filing' };
    if (sum && (found[0].start !== sum.start || found[0].end !== sum.end)) return { v: null, reason: 'parts-of-different-periods' };
    sum = { v: (sum ? sum.v : 0) + found[0].val, start: found[0].start, end: found[0].end };
  }
  return sum;
}

/**
 * What a filer has reported since its newest annual report.
 * @param {object} companyfacts SEC company facts of one CIK (joined with those of a predecessor, if any).
 * @param {{end: string, start: string, f: object}} year The newest fiscal year of the annual history.
 * @param {Array<{field: string, end: string, reason: string}>} gaps Gaps of the annual history.
 * @param {string} [closed] The day the newest annual or transition report is made up to, if later than the newest year.
 * @param {{end: string, filed: string, form: string}} [known] The newest quarterly report of the filer in SEC's statement sets. Company facts lack some reports.
 * @returns {object} `{reason: 'no-interim-report'}`, or the newest quarterly report with the year to date and the same months of the year before; see the docs for each key.
 */
function interimOf(companyfacts, year, gaps, closed = year.end, known = null) {
  const gaap = companyfacts?.facts?.['us-gaap'] || {}, reports = quarterlyReports(gaap), since = reports.filter((r) => days(closed, r.end) > NEAR_DAYS);
  const newer = known && days(since.length ? since[since.length - 1].end : closed, known.end) > ROUNDED_DAYS ? known : null;
  if (!since.length) return newer ? { reason: NOT_IN_FACTS, end: newer.end, filed: newer.filed, form: newer.form } : { reason: NO_REPORT };
  // A report may be amended in part: the newest filing for the day that gives the figures counts, otherwise the newest one.
  const day = since[since.length - 1].end, same = since.filter((r) => near(r.end, day)).reverse();
  const made = same.map((r) => read(gaap, r, year, gaps, closed));
  const out = made.find((x) => x.operatingIncome !== null) || made.find((x) => x.revenue !== null || x.pretaxIncome != null) || made[0];
  const before = out.priorEnd && reports.find((r) => near(r.end, out.priorEnd));
  // The same months as the report of that year gave them. Under another tag it might be another figure, so it stays empty.
  for (const [field, tag] of [['operatingIncome', year.f.operatingIncome.tag], ['revenue', out.revenueTag]]) {
    const key = 'prior' + field[0].toUpperCase() + field.slice(1);
    out[key + 'First'] = null;
    if (out[key] === null) { out.gaps.push({ field: key + 'First', reason: out.gaps.find((g) => g.field === key).reason }); continue; }
    let first = before ? amount(gaap, tag, before.accn, (x) => near(x.start || '', out.priorStart) && near(x.end, out.priorEnd)) : { v: null, reason: 'no-report-of-that-quarter' };
    if (first.v !== null && (first.start !== out.priorStart || first.end !== out.priorEnd)) first = { v: null, reason: OTHER_PERIOD };
    out[key + 'First'] = first.v;
    if (first.v === null) out.gaps.push({ field: key + 'First', reason: first.reason });
  }
  if (before) out.priorFiled = before.filed;
  const { gaps: missing, ...rest } = out;
  return { ...rest, ...(newer && { newerReport: newer }), gaps: missing };
}

/** Whether the annual cell of a field has the sign of the filer's own fact (1) or the opposite one (-1); null where that does not show or contradicts the name of the tag. */
function direction(gaap, cell, year) {
  const ways = new Set((gaap[cell.tag]?.units?.USD || []).filter((x) => x.filed === cell.filed && near(x.end, year.end) && x.start && near(x.start, year.start) && x.val && Math.abs(x.val) === Math.abs(cell.v)).map((x) => Math.sign(cell.v / x.val)));
  return ways.size === 1 && ways.has(/Income|Revenue/.test(cell.tag) ? -1 : 1) ? [...ways][0] : null;
}

/** The figures of one quarterly report. */
function read(gaap, report, year, gaps, closed) {
  const out = { start: null, end: report.end, filed: report.filed, form: report.form, measure: null, tag: null, priorStart: null, priorEnd: null };
  const missing = [], opened = new Date(Date.parse(closed) + DAY).toISOString().slice(0, 10), toDate = (x) => x.start && near(closed, x.start, 1) && near(x.end, report.end);
  // The year to date may be missing where only the quarter itself is given, or where the annual report before it is not in company facts.
  const figure = (tag, fits) => {
    const got = amount(gaap, tag, report.accn, fits);
    return got.reason === 'not-reported' && tag.split('+').some((t) => (gaap[t]?.units?.USD || []).some((x) => x.accn === report.accn && x.start && near(x.end, report.end))) ? { v: null, reason: 'no-figure-for-the-year-to-date' } : got;
  };
  // An expense shown with a minus is an income or an error; which of them does not show.
  const signed = (field, x) => (field === 'interestExpense' && x.v < 0 ? { v: null, reason: 'expense-with-a-minus' } : x);
  // Rows of a quarterly report are not known. A tag of revenue from contracts beside a larger total of all revenues has become one row of several.
  const whole = (field, tag, x, fits) => (field === 'revenue' && x.v !== null && tag !== 'Revenues' && amount(gaap, 'Revenues', report.accn, fits).v > x.v ? { v: null, reason: 'revenue-tags-disagree' } : x);
  // Filers print net interest with either sign. The annual cell has it turned to that of an expense, so the quarterly figure is turned the same way.
  const turned = (field, tag, x) => {
    if (field !== 'interestExpenseNet' || !x.v) return x;
    const way = direction(gaap, year.f[field], year);
    return way ? { ...x, v: way * x.v } : { v: null, reason: 'sign-of-the-net-interest-not-shown' };
  };
  const checked = (field, tag, fits) => turned(field, tag, whole(field, tag, signed(field, figure(tag, fits)), fits));
  /** Both columns of a field, each still with its own period. */
  const columns = (field) => {
    const cell = year.f[field], none = cell.v === null && { v: null, reason: gaps.find((g) => g.field === field && g.end === year.end)?.reason || 'not-reported' };
    const now = none || checked(field, cell.tag, toDate), from = now.start || opened, to = now.end || report.end;
    return { field, tag: none ? null : cell.tag, now, then: none || checked(field, cell.tag, (x) => x.start && near(x.start, from, MONTHS_12) && near(x.end, to, MONTHS_12)) };
  };
  const [revenue, operating, pretax, gross, net] = ['revenue', 'operatingIncome', 'pretaxIncome', 'interestExpense', 'interestExpenseNet'].map(columns);
  const measure = [operating, pretax].find((x) => x.now.v !== null);
  // One period holds for the whole row, that of the measure: every other figure that is given for another one stays empty. Only then is anything written.
  const order = [measure, operating, pretax, revenue, gross, net].filter(Boolean), periodOf = (when) => order.map((x) => x[when]).find((x) => x.v !== null);
  const now = periodOf('now'), then = periodOf('then');
  if (now) Object.assign(out, { start: now.start, end: now.end });
  if (then) Object.assign(out, { priorStart: then.start, priorEnd: then.end });
  for (const x of [revenue, operating, pretax, gross, net]) {
    for (const [key, cell, period] of [[x.field, x.now, now], ['prior' + x.field[0].toUpperCase() + x.field.slice(1), x.then, then]]) {
      const same = cell.v === null || (cell.start === period.start && cell.end === period.end);
      out[key] = same ? cell.v : null;
      if (out[key] === null) missing.push({ field: key, reason: same ? cell.reason : OTHER_PERIOD });
    }
    if (x === revenue) out.revenueTag = x.tag;
  }
  if (!measure || measure === pretax) out.reason = operating.now.reason;
  if (measure) out.measure = measure.field;
  out.tag = (measure === operating ? operating : pretax).tag;
  out.interestTag = gross.tag;
  out.interestNetTag = net.tag;
  // As in the annual history: an expense smaller than the net expense is only a part of it.
  for (const [field, net] of [['interestExpense', 'interestExpenseNet'], ['priorInterestExpense', 'priorInterestExpenseNet']]) {
    if (out[field] === null || !(out[net] > 0) || out[field] >= out[net] * 0.995) continue;
    out[field] = null; missing.push({ field, reason: 'only-parts-of-the-interest' });
  }
  if (closed === year.end) {
    const assets = year.f.assets.v === null ? { v: null, reason: 'not-reported' } : amount(gaap, 'Assets', report.accn, (x) => !x.start && near(x.end, year.end));
    out.assetsAtYearEnd = assets.v; out.assetsAtYearEndFirst = year.f.assets.v1;
    if (assets.v === null) missing.push({ field: 'assetsAtYearEnd', reason: assets.reason });
  }
  out.gaps = missing;
  return out;
}

module.exports = { interimOf, quarterlyReports };
