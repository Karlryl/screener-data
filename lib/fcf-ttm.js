'use strict';
/**
 * lib/fcf-ttm.js — ONE definition of the FCF margin for every board (18.11.2026).
 *
 * FCF margin TTM = (operating cash flow - capital expenditure) / revenue, all three over the
 * same trailing twelve months, labelled with the period end (G31).
 *
 * Source order (Karl 18.11.: SEC first wherever the company files with the SEC):
 *   1. 'sec-ttm'        SEC companyfacts (10-K/10-Q, amendments win), TTM = last fiscal year +
 *                       current YTD - prior-year YTD, or the fiscal year itself when it ends last.
 *   2. 'yahoo-fts-ttm'  Yahoo fundamentals-timeseries trailing row (trailingOperatingCashFlow,
 *                       trailingCapitalExpenditure, trailingTotalRevenue of one TTM date), only
 *                       where SEC has no TTM for the company (foreign filers, IFRS, no CIK).
 *   3. none             the margin stays empty with a reason; never a substitute number (T2).
 * A source with a strictly newer period end wins over an older one (G31), so a stale store
 * never hides a newer filing.
 *
 * Replaced: Yahoo financialData.freeCashflow / totalRevenue (pull-yahoo.js). That field is not
 * OCF minus capex (MU 18.11.: 29.1 bn vs OCF 89.7 bn - capex 30.7 bn = 59.0 bn); it stays as
 * metrics.fcfMarginTTMOld for the visible comparison until OLD_COMPARISON_UNTIL.
 *
 * Pure functions, no network, no clock (callers pass dates). The one table read here is configs/fcf-scope-checked.json (checkedScope).
 */

const SCOPE_CHECKED = require('../configs/fcf-scope-checked.json').cases;

const DAY = 86400000;
const OLD_COMPARISON_UNTIL = '2026-12-16'; // at most four weeks of old next to new (formula path)
const SUPPRESS_ABS_PCT = 200;             // same bound as pull-yahoo.js Tag 206b, for every source
// A TTM whose period ends this many days before the newest reported quarter of the same company is
// stale (G31): measured 18.11. on Yahoo trailing rows of Shenzhen listings ending 30.06.2025 next to
// growth from 30.09.2026. One quarter plus filing slack.
const MAX_LAG_DAYS = 100;

const FORMS = /^(10-K|10-Q|10-KT)(\/A)?$/;
const OCF_CONCEPTS = ['NetCashProvidedByUsedInOperatingActivities',
  'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'];
// Capex = one primary payment line (first found, PP&E before oil-and-gas property) plus the disjoint
// add-on lines "other PP&E" and capitalized software. A lone add-on line is not capex. The combined
// "productive assets" line already holds intangibles and other PP&E, so it takes no add-ons.
// (EOG 18.11.: oil-and-gas 6,148 m + other PP&E 530 m; Codex review round 2.)
const CAPEX_MAIN = ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets',
  'PaymentsForCapitalImprovements', 'PaymentsToAcquireOilAndGasPropertyAndEquipment', 'PaymentsToAcquireOilAndGasProperty'];
const CAPEX_ADDONS = ['PaymentsToAcquireOtherPropertyPlantAndEquipment', 'PaymentsToDevelopSoftware', 'PaymentsForSoftware'];
// A fiscal year is 52 or 53 weeks (364 or 371 days, filings round by a few days); an eleven-month
// transition period (10-KT) is not twelve months (Codex review round 2).
const FY_MIN_DAYS = 355, FY_MAX_DAYS = 380;
// Revenue candidates in a fixed order; with a Yahoo row of the same period the candidate closest to it
// is taken (crossCheck), so neither "largest" nor "first" alone decides (banks, excise taxes).
const REVENUE_CONCEPTS = ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues',
  'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet'];
const SAME_PERIOD_DAYS = 20;   // Yahoo dates trailing rows at month end (AAPL 26.09. vs 30.09.)
const MAX_AGE_DAYS = 450;      // a TTM ending this long before the run day is stale whatever the quarter ends say
const TOL_REL = 0.10;          // SEC vs Yahoo, same period: revenue and OCF within 10 %
// How far a margin on a mixed revenue may lie from the right one and stay (28.12.2026). Not TOL_REL, which was made for another question: measured on 980
// US firms without a sold business whose Yahoo row has the same period, one revenue line and the same outlay, 95 % of the margins of the two sources lie
// within 1.93 % of each other, rounded up to 2.
const SCOPE_TOL_REL = 0.02;
const SCOPE_TOL = 0.01;        // prior-year months printed again within 1 % are rounding, not another scope
const YEAR_TOL = 0.01;         // the same bound for a fiscal year printed twice (mixedYears)
const SCOPE_LEFT = 0.25;       // at most a quarter of the assets held for sale at year end remains: the business has left the company
const DISPOSAL_ASSETS = ['AssetsOfDisposalGroupIncludingDiscontinuedOperation', 'AssetsOfDisposalGroupIncludingDiscontinuedOperationCurrent',
  'DisposalGroupIncludingDiscontinuedOperationAssetsNoncurrent'];
const CAPEX_MIN_SHARE = 0.5;   // SEC capex at least half of Yahoo's (BILL, BOX: software capex missing)

const ms = (iso) => Date.parse(iso + 'T00:00:00Z');
/**
 * True for a real calendar day written as YYYY-MM-DD (2026-99-99 and 2026-02-30 are not).
 * @param {unknown} x value to test.
 * @returns {boolean}
 */
function isCalendarDay(x) {
  // The whole string, not a prefix: "2012-12-31T00:00:00Z" or "2012-12-31garbage" are no period end (Codex round 3).
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const t = ms(x);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === x;
}
const days = (f) => Math.round((ms(f.end) - ms(f.start)) / DAY) + 1;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

/**
 * USD duration facts of one us-gaap concept from 10-K/10-Q filings, one per (start, end):
 * the latest filing wins (an amendment replaces the original once filed).
 * @param {object} facts companyfacts JSON (`facts['us-gaap']`).
 * @param {string} concept us-gaap concept name.
 * @returns {Array<{start:string,end:string,val:number,filed:string,form:string}>}
 */
function durationFacts(facts, concept) {
  const arr = facts && facts['us-gaap'] && facts['us-gaap'][concept]
    && facts['us-gaap'][concept].units && facts['us-gaap'][concept].units.USD;
  if (!Array.isArray(arr)) return [];
  const best = new Map();
  for (const f of arr) {
    if (!f || !f.start || !f.end || !isNum(f.val) || !FORMS.test(String(f.form || ''))) continue;
    const k = f.start + '|' + f.end;
    const old = best.get(k);
    if (!old || String(f.filed) > String(old.filed)) best.set(k, f);
  }
  return [...best.values()];
}

/**
 * TTM value of a flow concept ending exactly at `end`.
 * @param {Array} fs facts from durationFacts().
 * @param {string} end ISO period end.
 * @returns {{val:number, filed:string, form:string}|null}
 */
function flowTtm(fs, end) {
  const atEnd = fs.filter((f) => f.end === end);
  const isFy = (f) => days(f) >= FY_MIN_DAYS && days(f) <= FY_MAX_DAYS;
  const fy = atEnd.find(isFy);
  if (fy) return { val: fy.val, filed: fy.filed, form: fy.form };
  const ytds = atEnd.filter((f) => days(f) >= 80 && days(f) < FY_MIN_DAYS && !/^10-KT/.test(String(f.form)))
    .sort((a, b) => days(b) - days(a));
  for (const y of ytds) {
    const startMs = ms(y.start);
    const prevFy = fs.find((f) => isFy(f)
      && Math.abs(ms(f.end) + DAY - startMs) <= 7 * DAY);
    const prevYtd = fs.find((f) => Math.abs(days(f) - days(y)) <= 7
      && Math.abs(ms(f.end) - (ms(end) - 365 * DAY)) <= 10 * DAY
      && Math.abs(ms(f.start) - (startMs - 365 * DAY)) <= 10 * DAY);
    if (prevFy && prevYtd) return { val: prevFy.val + y.val - prevYtd.val, filed: y.filed, form: y.form, year: prevFy, prior: prevYtd };
  }
  return null;
}

function firstTtm(facts, concepts, end) {
  for (const c of concepts) {
    const t = flowTtm(durationFacts(facts, c), end);
    if (t) return Object.assign({ concept: c }, t);
  }
  return null;
}

/**
 * Margin in percent, or null when revenue is not positive.
 * @param {number} fcf free cash flow.
 * @param {number} revenue revenue of the same period.
 * @returns {number|null}
 */
function marginPct(fcf, revenue) {
  return isNum(fcf) && isNum(revenue) && revenue > 0 ? (fcf / revenue) * 100 : null;
}

const rawFacts = (facts, concept) => {
  const arr = facts['us-gaap'][concept] && facts['us-gaap'][concept].units && facts['us-gaap'][concept].units.USD;
  return Array.isArray(arr) ? arr.filter((f) => f && f.end && isNum(f.val) && FORMS.test(String(f.form || ''))) : [];
};
const latest = (arr) => arr.reduce((a, f) => (!a || String(f.filed) > String(a.filed) ? f : a), null);
/** Prior-year months as printed when the annual report was filed, minus the same months as printed last (0 without an older print). */
function priorGap(facts, t) {
  if (!t || !t.prior || !t.year) return 0;
  const old = latest(rawFacts(facts, t.concept).filter((f) => f.start === t.prior.start && f.end === t.prior.end && f.filed <= t.year.filed));
  return old ? old.val - t.prior.val : 0;
}
/** Assets held for sale on one day, from the filings `keep` accepts. */
function disposalAssets(facts, end, keep) {
  const v = DISPOSAL_ASSETS.map((c) => { const f = latest(rawFacts(facts, c).filter((x) => x.end === end && keep(x))); return f ? f.val : 0; });
  return Math.max(v[0], v[1] + v[2]);
}

/**
 * Does the trailing revenue mix two scopes (28.12.2026, Honeywell: 37,743 m USD against 20,246 m without the business spun off)?
 * TTM = last fiscal year + current months - prior-year months. When a business is sold after the annual report, the newest filing
 * prints the prior-year months without it while the fiscal year still holds it. The announcement of a sale proves nothing: the
 * business counts as gone only by the balance sheet. Three filed facts together are the proof:
 *   (1) the prior-year months are printed again more than SCOPE_TOL lower than when the annual report was filed,
 *   (2) assets held for sale at the end of that fiscal year appear, or grow, only in filings after the annual report
 *       (a report that already left the business out shows them itself: CALY, HLIT; the REVENUE is then on one scope),
 *   (3) at the period end at most SCOPE_LEFT of them remain. 'left', else 'inside' (IFF, AHCO: still owned, the sum stays usable).
 * Judged is the revenue only. Whether a cash flow with the business stands over a revenue without it in ALL months (CALY) is not tested here.
 * Without (2) the state is 'open' (BILL changed its revenue rule; or only the months were corrected): reported, nothing withheld.
 * @param {object} facts companyfacts `facts`.
 * @param {object} revenue firstTtm-like entry of the revenue concept with its `year` and `prior` months.
 * @param {number} capexGap prior-year outlay as first printed minus as printed last.
 * @param {string} end TTM period end.
 * @returns {{state:string, gap:number, capexGap:number, yearEnd:string, year:number}|null} null when the sum is on one scope.
 */
function scopeOf(facts, revenue, capexGap, end) {
  const gap = priorGap(facts, revenue);
  if (!gap || Math.abs(gap) <= SCOPE_TOL * Math.abs(revenue.prior.val + gap)) return null;
  const { end: yearEnd, filed, val: year } = revenue.year;
  const before = disposalAssets(facts, yearEnd, (f) => f.filed <= filed), after = disposalAssets(facts, yearEnd, (f) => f.filed > filed);
  let state = 'open';
  // A report that itself printed the year before anew and shows the same assets already left the business out: one scope.
  if (before > 0 && after <= 1.1 * before) return null;
  if (gap > 0 && after > 1.1 * before) state = disposalAssets(facts, end, () => true) <= SCOPE_LEFT * after ? 'left' : 'inside';
  return { state, gap, capexGap, yearEnd, year };
}

/**
 * Is the shown margin refuted by the mixed trailing revenue? The sold business earned between nothing and last year's amount in the
 * current months, so the revenue that belongs to the cash flow lies at most `gap` lower. A margin that stays within SCOPE_TOL_REL in that
 * worst case is kept; P/S and EV/Sales, which divide today's market value, are not covered by this.
 * Where a person has read the sold business's own figures in the notes (`scopeChecked`, see checkedScope), they replace the worst case.
 * @param {object} e SEC store entry.
 * @returns {boolean}
 */
function scopeRefutesMargin(e) {
  if (!e || !e.ok || !e.scope || e.scope.state !== 'left') return false;
  const c = e.scopeChecked, sum = (x) => (c ? c[x].year + c[x].months : 0) * 1000;
  const worst = marginPct(e.ocf - e.capex + Math.max(0, e.scope.capexGap || 0) - sum('soldCapex'), e.revenue - e.scope.gap + sum('soldRevenue'));
  return worst === null || Math.abs(worst - e.margin) > SCOPE_TOL_REL * Math.abs(worst);
}
/**
 * The row of configs/fcf-scope-checked.json that was worked out for exactly these figures, or null. Any other period end, revenue, cash flow,
 * outlay or difference between the two prints is another case: the row is void and the worst case decides again.
 * @param {string} cik ten-digit CIK of the entry.
 * @param {object} e SEC store entry (or the refuted sum kept in it).
 * @param {object[]} [cases] rows of the table.
 * @returns {object|null}
 */
function checkedScope(cik, e, cases = SCOPE_CHECKED) {
  if (!e || !e.scope || e.scope.state !== 'left') return null;
  return cases.find(({ cik: c, shown: s }) => c === cik && s.end === e.end && s.yearEnd === e.scope.yearEnd
    && ['revenue', 'ocf', 'capex'].every((k) => s[k] * 1000 === e[k]) && ['gap', 'capexGap'].every((k) => s[k] * 1000 === e.scope[k])) || null;
}
/**
 * Is this revenue the mixed sum of the entry (nearer to it than half the missing months)?
 * @param {object} e SEC store entry with a scope.
 * @param {number} revenue another source's trailing revenue, USD.
 * @returns {boolean}
 */
const isMixedSum = (e, revenue) => isNum(revenue) && Math.abs(revenue - e.revenue) < Math.abs(e.scope.gap) / 2;

/**
 * Annual revenue series whose oldest year is reported on another basis than the newest (28.12.2026, Honeywell and Middleby: growth over three
 * years). An annual report prints two earlier years. When it prints the year before last apart from the report that holds the oldest of the
 * four years, that oldest year was never printed on the new basis, and the growth between the ends mixes both. The cause does not matter: a
 * business sold (35 of 39 firms), one taken over within the group (PAG, BKV), an error corrected (GRBK), another presentation (MKL).
 * YEAR_TOL keeps out rounding and small reclassifications: a year moved by d moves the growth by about d/3, so about a third of a point
 * stays unmarked at ordinary growth rates. Of 1,434 firms with a shown growth 1,357 printed the year unchanged, 28 moved it by at most 0.65 %, the next one by 1.48 %.
 * @param {object} companyfacts parsed companyfacts document.
 * @returns {Array<{newest:number, oldest:number, newestEnd:string, midEnd:string, oldestEnd:string}>} one entry per revenue concept concerned.
 */
function mixedYears(companyfacts) {
  const facts = companyfacts && companyfacts.facts, out = [];
  if (!facts || !facts['us-gaap']) return out;
  for (const c of REVENUE_CONCEPTS) {
    const years = rawFacts(facts, c).filter((f) => f.start && /^10-K/.test(f.form) && days(f) >= FY_MIN_DAYS && days(f) <= FY_MAX_DAYS);
    const end = years.map((f) => f.end).sort().pop();
    const at = (back) => years.filter((f) => Math.abs(ms(end) - back * 365 * DAY - ms(f.end)) <= 10 * DAY);
    const newest = latest(at(0).filter((f) => at(2).some((g) => g.accn === f.accn))), oldest = latest(at(3));
    if (!newest || !oldest || at(3).some((f) => f.accn === newest.accn)) continue;
    const now = at(2).find((f) => f.accn === newest.accn), then = at(2).find((f) => f.accn === oldest.accn);
    if (then && Math.abs(now.val - then.val) > YEAR_TOL * Math.abs(then.val)) out.push({ newest: newest.val, oldest: oldest.val, newestEnd: newest.end, midEnd: now.end, oldestEnd: oldest.end });
  }
  return out;
}

/**
 * SEC TTM FCF margin from a companyfacts document.
 * @param {object} companyfacts parsed https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json
 * @returns {{ok:true,end:string,filed:string,form:string,ocf:number,capex:number,revenue:number,fcf:number,margin:number,concepts:object}|{ok:false,reason:string}}
 */
function secTtmFromFacts(companyfacts) {
  const facts = companyfacts && companyfacts.facts;
  if (!facts || !facts['us-gaap']) return { ok: false, reason: 'sec-no-us-gaap' };
  // The newest period across all supported OCF concepts (a firm can switch concepts; older history in
  // the first concept must not hide a newer series in the second).
  const ocfFacts = OCF_CONCEPTS.flatMap((c) => durationFacts(facts, c));
  const ends = [...new Set(ocfFacts.filter((f) => days(f) >= 80).map((f) => f.end))].sort().reverse();
  if (!ends.length) return { ok: false, reason: 'sec-no-ocf' };
  const end = ends[0]; // newest filed period; an older TTM would break G31, so no fallback to it
  const ocf = firstTtm(facts, OCF_CONCEPTS, end);
  if (!ocf) return { ok: false, reason: 'sec-no-ttm-ocf' };
  const main = firstTtm(facts, CAPEX_MAIN, end);
  if (!main) return { ok: false, reason: 'sec-no-capex' };
  const parts = { [main.concept]: main.val };
  let capexGap = priorGap(facts, main);
  if (main.concept !== 'PaymentsToAcquireProductiveAssets') { // that line already holds the add-ons
    for (const c of CAPEX_ADDONS) { const t = flowTtm(durationFacts(facts, c), end); if (t) { parts[c] = t.val; capexGap += priorGap(facts, Object.assign({ concept: c }, t)); } }
  }
  const capex = Object.values(parts).reduce((x, y) => x + y, 0);
  if (!(capex >= 0)) return { ok: false, reason: 'sec-negative-capex' };
  const revenues = {}, ttms = {};
  for (const c of REVENUE_CONCEPTS) { const t = flowTtm(durationFacts(facts, c), end); if (t && t.val > 0) { revenues[c] = t.val; ttms[c] = Object.assign({ concept: c }, t); } }
  const first = REVENUE_CONCEPTS.find((c) => revenues[c] !== undefined);
  if (!first) return { ok: false, reason: 'sec-no-revenue' };
  const fcf = ocf.val - capex; // capex is reported as a positive payment
  return { ok: true, end, filed: ocf.filed, form: ocf.form, ocf: ocf.val, capex, revenue: revenues[first],
    revenues, fcf, margin: marginPct(fcf, revenues[first]),
    concepts: { ocf: ocf.concept, capex: Object.keys(parts), revenue: first },
    scope: scopeOf(facts, ttms[first], capexGap, end) }; // null = one scope; an entry without the key was read before 28.12.2026
}

/**
 * Newest complete Yahoo trailing row (fundamentalsTimeSeries type 'trailing', module 'all').
 * Yahoo reports capex as a negative number.
 * @param {Array<object>} rows yahoo-finance2 FTS rows.
 * @returns {{ok:true,end:string,ocf:number,capex:number,revenue:number,fcf:number,margin:number}|{ok:false,reason:string}}
 */
function vendorTtmFromRows(rows) {
  const ok = (Array.isArray(rows) ? rows : []).filter((r) => r && isNum(r.operatingCashFlow)
    && isNum(r.totalRevenue) && (isNum(r.capitalExpenditure) || isNum(r.freeCashFlow)));
  if (!ok.length) return { ok: false, reason: 'vendor-no-ttm' };
  const toIso = (d) => new Date(typeof d === 'number' ? d * 1000 : d).toISOString().slice(0, 10);
  const r = ok.sort((a, b) => toIso(b.date).localeCompare(toIso(a.date)))[0];
  const capex = isNum(r.capitalExpenditure) ? -r.capitalExpenditure : r.operatingCashFlow - r.freeCashFlow;
  const fcf = r.operatingCashFlow - capex;
  if (!(r.totalRevenue > 0)) return { ok: false, reason: 'vendor-no-revenue' };
  // Negative capex (a payment booked as inflow) cannot be verified and would lift FCF above OCF
  // (VET 18.11.: -504.7 m stored, 60.8 % shown instead of about 10 %; Codex review round 2).
  if (!(capex >= 0)) return { ok: false, reason: 'vendor-negative-capex' };
  return { ok: true, end: toIso(r.date), ocf: r.operatingCashFlow, capex, revenue: r.totalRevenue,
    fcf, margin: marginPct(fcf, r.totalRevenue) };
}

/**
 * Check a SEC TTM against a Yahoo row of the same period and pick the SEC revenue concept closest to
 * Yahoo's. Returns the SEC entry with that revenue, or the reason why the SEC extraction is not trusted.
 * @param {object} s SEC store entry (ok).
 * @param {object} v vendor store entry (ok, same period).
 * @returns {{ok:true, entry:object}|{ok:false, reason:string}}
 */
function crossCheck(s, v) {
  const near = (a, b) => isNum(a) && isNum(b) && Math.abs(a - b) <= TOL_REL * Math.abs(b);
  const revs = s.revenues && typeof s.revenues === 'object' ? Object.entries(s.revenues) : [['revenue', s.revenue]];
  const best = revs.filter(([, x]) => isNum(x)).sort((a, b) => Math.abs(a[1] - v.revenue) - Math.abs(b[1] - v.revenue))[0];
  if (!best || !near(best[1], v.revenue)) return { ok: false, reason: 'sec-yahoo-mismatch-revenue' };
  if (!near(s.ocf, v.ocf)) return { ok: false, reason: 'sec-yahoo-mismatch-ocf' };
  if (v.capex > 0.01 * v.revenue && s.capex < CAPEX_MIN_SHARE * v.capex) return { ok: false, reason: 'sec-yahoo-mismatch-capex' };
  const fcf = s.ocf - s.capex;
  return { ok: true, entry: Object.assign({}, s, { revenue: best[1], fcf, margin: marginPct(fcf, best[1]) }) };
}

/**
 * True when the hand table (lib/financial-known-cases.js) replaced this cell by a filed figure more than `tol` away from the
 * vendor's. With a tolerance a vendor zero does not count: it is a gap in its quarters, not a wrong trailing sum (2498.HK).
 */
const corrected = (r, tol = 0) => { const c = r && r.financialCorrection; return !!c && isNum(c.replacementNativeValue) && isNum(c.originalNativeValue)
  && (!tol || c.originalNativeValue !== 0) && Math.abs(c.replacementNativeValue - c.originalNativeValue) > tol * Math.abs(c.replacementNativeValue); };

/**
 * A Yahoo row computed on a trailing revenue the filings refute is not usable: its margin has the wrong denominator, and as
 * cross-check it would reject the right SEC figure (UWM Holdings and Carlyle, 22.12.2026). Judged only for listings with a
 * quarter corrected by the hand table. With the four quarters of the row's own period at hand, their sum decides (TOL_REL). When
 * one of them is missing or withheld (new quarter not read yet, vendor revised a cell), nothing proves the row right, so
 * one of them known to be more than TOL_REL off makes it unusable: an empty field, never the refuted figure back. When none of
 * the four is read yet, any such quarter of the stored series counts. A correction outside a partly read year does not (CDR.WA).
 * @param {object|null} vendor vendor store entry.
 * @param {object} snap snapshot after the hand table.
 * @returns {object|null} the entry, or an unusable one with the reason.
 */
function vendorUnlessCorrected(vendor, snap) {
  if (!vendor || !vendor.ok || !isNum(vendor.revenue) || !isCalendarDay(vendor.end)) return vendor;
  const ts = (snap && snap.timeseries) || {}, rows = Array.isArray(ts.revenueQ) ? ts.revenueQ : [], ends = Array.isArray(ts.revenueQEnds) ? ts.revenueQEnds : [];
  if (!rows.some((r) => corrected(r))) return vendor;
  const day = (e) => (isCalendarDay(e) ? ms(e.slice(0, 10)) / DAY : NaN), end = day(vendor.end);
  const i = ends.findIndex((e) => Math.abs(day(e) - end) <= SAME_PERIOD_DAYS);
  const cells = i < 0 ? [] : rows.slice(i, i + 4), span = i < 0 ? NaN : day(ends[i]) - day(ends[i + 3]);
  const num = (r) => (r && typeof r === 'object' ? r.value : r);
  let wrong;
  if (cells.length === 4 && cells.every((r) => isNum(num(r))) && span >= 255 && span <= 290) { // four consecutive quarters
    const fx = snap.meta && snap.meta.fxRateApplied, filed = cells.reduce((sum, r) => sum + num(r), 0) / (isNum(fx) && fx > 0 ? fx : 1);
    wrong = cells.some((r) => corrected(r)) && Math.abs(vendor.revenue - filed) > TOL_REL * Math.abs(filed);
  } else wrong = (cells.some((r) => isNum(num(r))) ? cells : rows).some((r) => corrected(r, TOL_REL));
  return wrong ? { ok: false, reason: 'vendor-invalid-revenue' } : vendor;
}

/**
 * Pick the margin that feeds every board. SEC first: with a Yahoo row of the same period (ends within
 * SAME_PERIOD_DAYS) the SEC figures must agree with it (crossCheck), otherwise the Yahoo row is used and
 * the reason recorded; a Yahoo row more than SAME_PERIOD_DAYS newer wins (G31). A candidate ending more
 * than MAX_LAG_DAYS before the newest reported quarter, or MAX_AGE_DAYS before the run day, is stale.
 * Beyond |200 %| the other source is tried, else the margin is suppressed.
 * A SEC sum refuted by its scope (scopeRefutesMargin) leaves the margin empty: the Yahoo row of the same period is the same sum, and one with
 * the revenue of the remaining company would still carry the cash flow of the whole one. Only a row that ends with the next fiscal year is used.
 * @param {{sec:(object|null), vendor:(object|null), newestQuarterEnd:(string|null|undefined), today:(string|undefined)}} inp store entries, newest quarter end of the snapshot, run day (ISO).
 * @returns {{value:(number|null), source:(string|null), periodEnd:(string|null), reason:(string|null), suppressed:boolean}}
 */
function chooseFcfMargin({ sec, vendor, newestQuarterEnd, today }) {
  if (scopeRefutesMargin(sec)) {
    const nextYear = vendor && vendor.ok && isCalendarDay(vendor.end) && ms(vendor.end) - ms(sec.scope.yearEnd) >= (365 - SAME_PERIOD_DAYS) * DAY;
    if (!nextYear) return { value: null, source: null, periodEnd: sec.end, reason: 'sec-mixed-scope', suppressed: false };
    sec = { ok: false, reason: 'sec-mixed-scope' };
  }
  const iso = (x) => (isCalendarDay(x) ? ms(x.slice(0, 10)) : null);
  const nq = iso(newestQuarterEnd), td = iso(today);
  const stale = (e) => (nq !== null && ms(e.end) < nq - MAX_LAG_DAYS * DAY) || (td !== null && ms(e.end) < td - MAX_AGE_DAYS * DAY);
  const usable = (e) => e && e.ok && isNum(e.margin);
  // Entry invariants (Codex review round 2): a real calendar day not after the run day, finite parts,
  // positive revenue, non-negative capex. Anything else is unusable with a reason, never ranked.
  const valid = (e) => isCalendarDay(e.end) && !(td !== null && ms(e.end) > td)
    && isNum(e.ocf) && isNum(e.capex) && e.capex >= 0 && isNum(e.revenue) && e.revenue > 0;
  if (usable(sec) && !valid(sec)) sec = { ok: false, reason: 'sec-invalid-entry' };
  if (usable(vendor) && !valid(vendor)) vendor = { ok: false, reason: 'vendor-invalid-entry' };
  if (usable(sec) && stale(sec)) sec = { ok: false, reason: 'sec-ttm-stale' };
  if (usable(vendor) && stale(vendor)) vendor = { ok: false, reason: 'vendor-ttm-stale' };
  let s = usable(sec) ? sec : null;
  const v = usable(vendor) ? vendor : null;
  const notes = [];
  if (s && v) {
    const gap = (ms(v.end) - ms(s.end)) / DAY;
    if (gap > SAME_PERIOD_DAYS) { notes.push('yahoo-newer'); s = null; }
    else if (gap >= -SAME_PERIOD_DAYS) {
      const c = crossCheck(s, v);
      if (c.ok) s = c.entry; else { notes.push(c.reason); s = null; }
    }
  }
  const cands = [];
  if (s) cands.push([s, 'sec-ttm']);
  // An older Yahoo row never replaces a newer SEC TTM (it only backs up a SEC margin beyond 200 % of the same period).
  if (v && !(s && ms(v.end) < ms(s.end) - SAME_PERIOD_DAYS * DAY)) cands.push([v, 'yahoo-fts-ttm']);
  for (const [e, source] of cands) {
    if (Math.abs(e.margin) <= SUPPRESS_ABS_PCT) {
      return { value: e.margin, source, periodEnd: e.end, reason: notes.length ? notes.join(',') : null, suppressed: false };
    }
    notes.push(source + '-over-200');
  }
  if (cands.length) return { value: null, source: null, periodEnd: cands[0][0].end, reason: 'abs-margin-over-200', suppressed: true };
  const reason = [sec && sec.reason, vendor && vendor.reason, ...notes].filter(Boolean).join(',') || 'no-ttm-source';
  return { value: null, source: null, periodEnd: null, reason, suppressed: false };
}

/**
 * Upper bound of a shown FCF margin in percent: free cash flow ABOVE revenue is a balance-sheet or
 * unit artefact, not an operating margin (rule40 board since 2026-08-29; score-board rows since
 * 23.11.2026). Rows above it get no margin, never a clamped one.
 */
const MAX_FCF_MARGIN_PCT = 100;
const istZahl = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Datenvertrauens-Tore der FCF-Marge: G0-G2 von fcfMarginValid (engine.js:106-131),
 * BEWUSST OHNE G3.
 *
 * G0 (Marge fehlt/nicht endlich), G1 (weder FCF- noch OCF-Reihe vorhanden) und G2 (Vorzeichen
 * der TTM-Marge widerspricht dem juengsten present FCF-Jahr) sind Aussagen ueber die DATEN:
 * fallen sie, ist die Zahl nicht vertrauenswuerdig. G3 (Summe der zwei juengsten Jahre >= 0)
 * ist dagegen ein WIRTSCHAFTLICHES Urteil — es wirft profitable-Track-Kandidaten mit
 * juengstem Cash-Burn heraus. Genau die will dieses Brett zeigen: hohes Wachstum bei
 * negativer Marge ist ein voellig regulaerer Rule-of-40-Fall, und ihn stillschweigend
 * wegzufiltern waere eine Meinung, keine Datenpruefung.
 *
 * Moved here from scripts/write-rule40-export.js (23.11.2026) so the score-board export can use
 * the same gate without a require cycle; rule40 re-exports it. The copy of engine.js stays held by
 * tests/rule40-universe.test.js: jede von der Engine
 * akzeptierte Zeile muss auch hier akzeptiert sein, und die Differenz ist exakt G3.
 * @param {number|null} fcfMarginTTM TTM FCF margin in percent.
 * @param {Array<number|null>} normFCF Annual free cash flow series, newest first (snapshot norm()).
 * @param {Array<number|null>} normOCF Annual operating cash flow series, newest first.
 * @returns {boolean} true when the margin passes G0 to G2.
 */
function fcfMargeVertrauenswuerdig(fcfMarginTTM, normFCF, normOCF) {
  if (!istZahl(fcfMarginTTM)) return false;                                   // G0
  const present = (a) => Array.isArray(a) && a.some((v) => istZahl(v));
  const ersterPresent = (a) => (Array.isArray(a) ? a.find((v) => istZahl(v)) : undefined);
  if (!present(normFCF) && !present(normOCF)) return false;                   // G1
  if (!present(normFCF)) return false;                                        // G2 braucht ein FCF-Jahr
  const vz = (x) => (x > 0 ? 1 : (x < 0 ? -1 : 0));
  if (vz(fcfMarginTTM) !== vz(ersterPresent(normFCF))) return false;          // G2
  return true;
}

module.exports = { checkedScope, scopeRefutesMargin, isMixedSum, mixedYears, secTtmFromFacts, vendorTtmFromRows, chooseFcfMargin, vendorUnlessCorrected, crossCheck, flowTtm, durationFacts, marginPct, isCalendarDay,
  OLD_COMPARISON_UNTIL, SUPPRESS_ABS_PCT, MAX_LAG_DAYS, SAME_PERIOD_DAYS, MAX_AGE_DAYS, MAX_FCF_MARGIN_PCT, fcfMargeVertrauenswuerdig };
