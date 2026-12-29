'use strict';
/**
 * lib/refuted-figures.js: the table of three-year revenue growths that the filings refute (configs/refuted-figures.json, 28.12.2026).
 *
 * Only a row a person has checked against the filings empties a figure, on its listed tickers alone.
 * `growth` rows empty the three-year revenue growth (scripts/write-filter-universe.js, 28.12.2026): vendor and filings keep the oldest year as first filed
 * while the newest three years are recast without a sold business. A row acts only while BOTH year ends and BOTH revenues agree, so an odd year in
 * between, a restated oldest year or the next annual report never meets it.
 * Pure functions, no network, no clock.
 */
const DAY = 86400000;
const SAME_PERIOD_DAYS = 20;   // Yahoo dates a period at month end, the filing at the last day of the fiscal week (lib/fcf-ttm.js)
const REVENUE_TOL = 0.005;     // sources round; every business that left weighs more than RIGHT_MIN
const RIGHT_MIN = 0.02;

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const isDay = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x + 'T00:00:00Z')) && new Date(x + 'T00:00:00Z').toISOString().slice(0, 10) === x;
const gap = (a, b) => (Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / DAY;
/** Two amounts within `tol` of the second. @param {number} a amount. @param {number} b amount compared with. @param {number} [tol] share. @returns {boolean} */
const near = (a, b, tol = REVENUE_TOL) => isNum(a) && isNum(b) && Math.abs(a - b) <= tol * Math.abs(b);
/** Two period ends of one period (SAME_PERIOD_DAYS). @param {string} a ISO day. @param {string} b ISO day. @returns {boolean} */
const samePeriod = (a, b) => isDay(a) && isDay(b) && Math.abs(gap(a, b)) <= SAME_PERIOD_DAYS;

/**
 * Refuse a table that does not carry its own proof: a wrong row would empty a right figure.
 * @param {{growth:object[], growthLooked:object[], growthReprinted:object[], growthWatch:object[]}} config parsed configs/refuted-figures.json.
 * @returns {object} the same table.
 */
function validate(config) {
  const seen = new Set(), ids = new Set();
  for (const r of config.growth) {
    const bad = (why) => { throw new Error(`refuted-figures ${r.caseId}: ${why}`); }, b = r.left, o = r.oldest, n = r.newest;
    if (!r.caseId || ids.has(r.caseId)) bad('caseId missing or twice'); ids.add(r.caseId);
    if (!r.firm || !/^\d{10}$/.test(r.cik) || !Array.isArray(r.listings) || !r.listings.length) bad('firm, cik or listings');
    if (!isDay(r.checkedOn) || !isDay(o.end) || !isDay(n.end) || Math.abs(gap(n.end, o.end) - 3 * 365) > 30 || !(o.revenue > 0) || !(n.revenue > 0)) bad('two years, three years apart');
    for (const t of r.listings) { const k = `${t}|growth|${n.end}`; if (seen.has(k)) bad(t + ' stands twice'); seen.add(k); }
    // The proof is a printed amount of the oldest year: the business that left, or the year itself on the new definition.
    if (!b === !r.recast) bad('exactly one proof');
    if (b && (!b.business || !['exact', 'segment', 'at least', 'named'].includes(b.covers) || (b.covers !== 'named' && (!(b.revenueInOldest / o.revenue > RIGHT_MIN) || !(b.revenueInOldest < o.revenue))))) bad('the business must be more than 2 % of the oldest year');
    // No filing prints its revenue in the oldest year: the report on that year names it as working (five sources), and the year printed twice shows the weight.
    if (b && b.covers === 'named') {
      const m = b.middleYear || {}, gone = m.firstFiled - m.nowFiled; // NaN without the year, refused below
      if ('revenueInOldest' in b || r.sources.length < 5 || !(gone / m.firstFiled > RIGHT_MIN) || !(gone / m.business > 0.8) || !(gone / m.business <= 1.001)) bad('a business without an amount needs five sources and its weight in a year printed twice');
    }
    if (b && b.covers === 'exact' && !(b.middleYear ? near(b.middleYear.firstFiled - b.middleYear.business, b.middleYear.nowFiled, 0.001) : near(o.revenue - b.revenueInOldest, b.oldestWithout, 0.001))) bad('an exact business must explain the difference of a year printed twice');
    if (r.recast && (!r.recast.basis || !(Math.abs(o.revenue / r.recast.oldestRevenue - 1) > RIGHT_MIN))) bad('recast');
    if (!/^Umsatzwachstum über drei Jahre wird nicht gezeigt, weil .+\.$/.test(r.reason || '') || /[–—]/.test(r.reason)) bad('sentence');
    if (!Array.isArray(r.sources) || r.sources.length < 2 || r.sources.some((s) => !s.report || !s.page || !/^https:\/\/www\.sec\.gov\//.test(s.url || '') || !s.quote)) bad('sources');
  }
  for (const l of config.growthLooked) if (!/^\d{10}$/.test(l.cik) || !isDay(l.end) || !l.result) throw new Error(`refuted-figures looked ${l.ticker}: incomplete`);
  // Read by the report alone; an incomplete entry would silently name nobody.
  for (const p of config.growthReprinted) if (!ids.has(p.caseId) || !p.years.length || p.years.some((y) => !isDay(y.end) || !(y.firstFiled > 0) || !(y.nowFiled > 0) || near(y.firstFiled, y.nowFiled))) throw new Error(`refuted-figures reprinted ${p.caseId}: incomplete`);
  for (const w of config.growthWatch) if (!w.firm || !Array.isArray(w.listings) || !w.listings.length || !isDay(w.yearEnd) || !w.why) throw new Error(`refuted-figures watch ${w.firm}: incomplete`);
  return config;
}
const TABLE = validate(require('../configs/refuted-figures.json'));

/**
 * Is a three-year growth refuted? Both years of the packet must be the two years of the row.
 * @param {string} ticker listing.
 * @param {{end:string, revenue:number}} newest newest year of the packet.
 * @param {{end:string, revenue:number}} oldest year three years earlier.
 * @param {object} [table] table.
 * @returns {object|null} the row, its `reason` is the sentence to show.
 */
function refutedGrowth(ticker, newest, oldest, table = TABLE) {
  const same = (a, b) => samePeriod(a.end, b.end) && near(a.revenue, b.revenue);
  return (table.growth || []).find((r) => r.listings.includes(ticker) && same(newest, r.newest) && same(oldest, r.oldest)) || null;
}

module.exports = { TABLE, SAME_PERIOD_DAYS, REVENUE_TOL, RIGHT_MIN, validate, refutedGrowth, samePeriod, near };
