'use strict';
/**
 * lib/refuted-figures.js: the ONE table of trailing revenues that the filings refute (configs/refuted-figures.json, 28.12.2026).
 *
 * Trailing revenue = last fiscal year + months of this year - same months of last year. When a business leaves after the annual report, or a firm
 * changes how it reports revenue, the newest report prints last year's months anew while the fiscal year still stands on the old basis. The sum then
 * belongs to no company, and every ratio that divides by it is wrong. Only a row a person has checked against the filings empties a figure; the
 * detection (lib/scope-detect.js) reports candidates to a person and is loaded by no program that writes a figure.
 *
 * A row acts on its listed tickers alone, and only when BOTH agree: the period end (SAME_PERIOD_DAYS) and the revenue (REVENUE_TOL). A new report or a
 * repaired sum therefore ends it without anybody removing it. Yahoo's packet names no period for its trailing revenue, and its quarter list can already be
 * one report ahead of it (Hecla on 06.08.2026). So a packet revenue that equals the refuted sum to the dollar (SAME_SUM_TOL) is that sum, whatever quarter
 * the packet names. Two additions, each only where a row names it:
 *   fits    [low, high]: the revenue that belongs to the reported cash flow. The cash flow of a firm that sold a business still holds it, so for the
 *           same period a margin on any other revenue is refuted as well (a vendor that repairs the revenue alone).
 *   yearLeg {end, revenue, until, offset}: the same fiscal year stays the first summand of the next sums (BILL: until the annual report of August 2027).
 *           While the SEC sum starts from it, it is refuted whatever its amount. `offset` is what it is too high by; only that repaired amount passes.
 *           A packet revenue of such a firm is shown only when a checked amount or a store proves it, also after `until`: no quarter end lets it pass.
 * `growth` rows empty the three-year revenue growth (scripts/write-filter-universe.js, 28.12.2026): vendor and filings keep the oldest year as first filed
 * while the newest three years are recast without a sold business. A row acts only while BOTH year ends and BOTH revenues agree, so an odd year in
 * between, a restated oldest year or the next annual report never meets it.
 * With the switch "official company figures only" on (lib/official-only.js) `rows` are empty: they judge the ratios of the packet and of the store behind
 * the vendor's margin, and the official twelve months have a rule of their own. `growth` rows go on acting: both revenues are filed amounts, the proof is a
 * printed one, and the official series holds the same two years (24 of the 35 firms on the data day 2026-12-19, each with exactly these amounts).
 * `margins` in a row proves an emptied gross margin from the filed amounts.
 * Pure functions, no network, no clock.
 */
const { vendorStore } = require('./official-only.js');

const MARGIN_POINTS = 2;       // a gross or EBITDA margin is emptied when the filed one is further away than this
const DAY = 86400000;
const SAME_PERIOD_DAYS = 20;   // Yahoo dates a period at month end, the filing at the last day of the fiscal week (lib/fcf-ttm.js)
const REVENUE_TOL = 0.005;     // sources round; every right revenue of the table lies more than RIGHT_MIN away
const RIGHT_MIN = 0.02;
// Yahoo stores the trailing revenue with single precision: on 27.12.2026 the 18 listings lay at most 3.3e-8 from the filed sum. Of 10,503 listings none moved
// its own trailing revenue by less than 1e-6 from one quarter to the next (two by less than 1e-5), so a later, right revenue is not caught.
const SAME_SUM_TOL = 1e-6;
const NAMES = { fcfMarginTTM: 'FCF-Marge', priceSales: 'P/S', enterpriseToRevenue: 'EV/Sales', grossMargin: 'Bruttomarge', ebitdaMargins: 'EBITDA-Marge' };
const MARK = 'refuted-revenue';

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const isDay = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x + 'T00:00:00Z')) && new Date(x + 'T00:00:00Z').toISOString().slice(0, 10) === x;
const gap = (a, b) => (Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / DAY;
/** Two amounts within `tol` of the second. @param {number} a amount. @param {number} b amount compared with. @param {number} [tol] share. @returns {boolean} */
const near = (a, b, tol = REVENUE_TOL) => isNum(a) && isNum(b) && Math.abs(a - b) <= tol * Math.abs(b);
/** Two period ends of one period (SAME_PERIOD_DAYS). @param {string} a ISO day. @param {string} b ISO day. @returns {boolean} */
const samePeriod = (a, b) => isDay(a) && isDay(b) && Math.abs(gap(a, b)) <= SAME_PERIOD_DAYS;
const german = (d) => d.split('-').reverse().join('.');

/** The margin of the filings in percent, from its terms. @param {{revenue:object[], profit:object[]}} x entry of `margins`. @returns {number} */
const filedMargin = (x) => { const sum = (terms) => terms.reduce((a, t) => a + t.amount, 0); return sum(x.profit) / sum(x.revenue) * 100; };

/**
 * Refuse a table that does not carry its own proof: a wrong row would empty a right figure.
 * @param {{rows:object[]}} config parsed configs/refuted-figures.json.
 * @returns {object} the same table.
 */
function validate(config) {
  const seen = new Set(), ids = new Set();
  for (const r of config.rows) {
    const bad = (why) => { throw new Error(`refuted-figures ${r.caseId}: ${why}`); };
    if (!r.caseId || ids.has(r.caseId)) bad('caseId missing or twice'); ids.add(r.caseId);
    if (!r.firm || !Array.isArray(r.listings) || !r.listings.length) bad('firm or listings missing');
    for (const t of r.listings) { const k = t + '|' + r.end + '|' + r.revenue; if (seen.has(k)) bad(t + ' stands twice'); seen.add(k); }
    if (!isDay(r.end) || !isDay(r.yearEnd) || !isDay(r.checkedOn) || !(gap(r.end, r.yearEnd) > 0)) bad('days');
    if (!Array.isArray(r.fields) || !r.fields.length || r.fields.some((f) => !NAMES[f])) bad('fields');
    if (!isNum(r.revenue) || !Array.isArray(r.right) || !r.right.length) bad('revenue');
    for (const x of r.right) if (!x.basis || !isNum(x.revenue) || Math.abs(r.revenue / x.revenue - 1) <= RIGHT_MIN) bad('a right revenue within 2 % refutes nothing');
    const p = r.parts; // the refuted sum must follow from the filed figures
    if (!p || p.year - p.prior + p.months !== r.revenue) bad('year - prior months + months is not the refuted revenue');
    if (r.fields.includes('fcfMarginTTM') !== Array.isArray(r.fits)) bad('fits belongs to a row that empties the margin');
    if (r.fits && (r.fits.length !== 2 || !(r.fits[0] <= r.fits[1]) || (r.revenue >= r.fits[0] * (1 - RIGHT_MIN) && r.revenue <= r.fits[1] * (1 + RIGHT_MIN)))) bad('fits');
    for (const f of ['grossMargin', 'ebitdaMargins']) { // a firm that changed its revenue rule (yearLeg) divides by the wrong revenue there too; for a sold business the filings must show it
      const x = (r.margins || []).find((g) => g.metric === f);
      if (!x) { if (r.fields.includes(f) && !r.yearLeg) bad('no proof for ' + f); continue; }
      if (!r.fields.includes(f) || !isNum(x.seen) || !(Math.abs(filedMargin(x) - x.seen) > MARGIN_POINTS)) bad(f + ' is not proven more than 2 points wrong');
    }
    const y = r.yearLeg;
    if (y && (!r.cik || y.end !== r.yearEnd || y.revenue !== p.year || !(gap(y.until, y.end) > 300) || !(y.offset > 0))) bad('yearLeg');
    if (!r.why && !r.reason) bad('no sentence');
    if (/[–—]/.test((r.why || '') + (r.reason || ''))) bad('dash in a sentence');
    if (!Array.isArray(r.sources) || r.sources.length < 2 || r.sources.some((s) => !s.report || !s.page || !/^https:\/\//.test(s.url || '') || !s.quote)) bad('sources');
  }
  for (const r of config.growth || []) {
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
    if (r.recast && (!r.recast.basis || !(Math.abs(o.revenue / r.recast.oldestRevenue - 1) > RIGHT_MIN) || (r.recast.middleYears || []).some((y) => !isDay(y.end) || !(Math.abs(y.firstFiled / y.nowFiled - 1) > RIGHT_MIN)))) bad('recast');
    if (!/^Umsatzwachstum über drei Jahre wird nicht gezeigt, weil .+\.$/.test(r.reason || '') || /[–—]/.test(r.reason)) bad('sentence');
    if (!Array.isArray(r.sources) || r.sources.length < 2 || r.sources.some((s) => !s.report || !s.page || !/^https:\/\/www\.sec\.gov\//.test(s.url || '') || !s.quote)) bad('sources');
  }
  for (const l of [...(config.looked || []), ...(config.growthLooked || [])]) if (!/^\d{10}$/.test(l.cik) || !isDay(l.end) || !l.result) throw new Error(`refuted-figures looked ${l.ticker}: incomplete`);
  return config;
}
/** The checked table; `rows` are empty while the switch "official company figures only" is on, `growth` never. */
const FILED = validate(require('../configs/refuted-figures.json'));
const TABLE = { ...FILED, rows: vendorStore(FILED.rows, []) };

/** Rows of a ticker. @param {string} ticker listing. @param {object} [table] table. @returns {object[]} */
const rowsFor = (ticker, table = TABLE) => table.rows.filter((r) => r.listings.includes(ticker));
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
const inWindow = (r, end) => !!r.yearLeg && isDay(end) && gap(end, r.end) > SAME_PERIOD_DAYS && gap(r.yearLeg.until, end) > SAME_PERIOD_DAYS;

/**
 * Does the SEC sum start from the refuted fiscal year? An entry inside the window that does not say which year it starts from
 * proves nothing: refuted. From the next annual report on, the sum is that year itself or starts from a later one.
 * @param {object} r row with a yearLeg.
 * @param {object|null} sec SEC store entry of the firm.
 * @returns {boolean}
 */
const startsFromYear = (r, sec) => gap(r.yearLeg.until, sec.end) > SAME_PERIOD_DAYS && (!sec.year || !isNum(sec.year.revenue) || near(sec.year.revenue, r.yearLeg.revenue));
/** Does the SEC sum prove a revenue of another source? Less the offset while it starts from the refuted year, as it stands once it starts from a new one. */
const provedBySec = (r, sec, revenue) => !!sec && !!sec.ok && near(revenue, startsFromYear(r, sec) ? sec.revenue - r.yearLeg.offset : sec.revenue);
/** Inside the window: is the Yahoo row refuted? As long as the filing of that period is not read, nothing proves the figure; then its sum has to. */
const refutedInWindow = (r, sec, end, revenue) => !sec || !sec.ok || !samePeriod(sec.end, end) || !provedBySec(r, sec, revenue);
/** Does the Yahoo row prove a revenue? Only for a period from the next annual report on, and not with a sum the filing shows to start from the refuted year. */
const provedByVendor = (r, sec, vendor, revenue) => !!vendor && !!vendor.ok && isDay(vendor.end) && gap(r.yearLeg.until, vendor.end) <= SAME_PERIOD_DAYS && near(revenue, vendor.revenue)
  && !(sec && sec.ok && startsFromYear(r, sec) && near(revenue, sec.revenue));

/**
 * Take the refuted entries out of the choice of the FCF margin (lib/fcf-ttm.js chooseFcfMargin). An older period never fills the gap (G31).
 * @param {string} ticker listing.
 * @param {{sec:object|null, vendor:object|null, firmSec:object|null}} e own SEC entry, Yahoo row, SEC entry of the firm (for foreign listings).
 * @param {object} [table] table.
 * @returns {{sec:object|null, vendor:object|null, hit:{row:object, end:string, kind:string}|null}}
 */
function judgeMargin(ticker, { sec, vendor, firmSec }, table = TABLE) {
  let hit = null;
  const out = { sec, vendor };
  for (const r of rowsFor(ticker, table)) {
    if (!r.fields.includes('fcfMarginTTM')) continue;
    for (const k of ['sec', 'vendor']) {
      const e = { sec, vendor }[k];
      if (!e || !e.ok || !isNum(e.revenue)) continue;
      let kind = null;
      if (samePeriod(e.end, r.end)) kind = near(e.revenue, r.revenue) ? 'mixed' : (e.revenue < r.fits[0] * (1 - RIGHT_MIN) || e.revenue > r.fits[1] * (1 + RIGHT_MIN)) ? 'unfit' : null;
      else if (inWindow(r, e.end) && (k === 'sec' ? startsFromYear(r, e) : refutedInWindow(r, firmSec, e.end, e.revenue))) kind = 'open';
      if (!kind) continue;
      out[k] = { ok: false, reason: MARK };
      if (!hit || e.end > hit.end) hit = { row: r, end: samePeriod(e.end, r.end) ? r.end : e.end, kind };
    }
  }
  if (hit) for (const k of ['sec', 'vendor']) if (out[k] && out[k].ok && isDay(out[k].end) && gap(hit.end, out[k].end) > SAME_PERIOD_DAYS) out[k] = { ok: false, reason: MARK + '-older' };
  return { ...out, hit };
}

/**
 * The ratios of the packet that divide by a refuted revenue. The refuted sum itself is known by its amount, whatever quarter the packet names (also none);
 * the sentence then keeps the period of the row. A revenue that is only near it needs the same quarter. For a row with a yearLeg no quarter end lets a revenue
 * pass, because the quarter list can be ahead of it or behind: it is shown when it is a checked right one, when the SEC sum proves it, or when the Yahoo row
 * of the next annual report or a later one does. The sentence names a period only while packet, SEC entry and Yahoo row agree on it.
 * @param {object} snap snapshot.
 * @param {object|null} firmSec SEC entry of the firm.
 * @param {string|null} end newest quarter end of the packet.
 * @param {object|null} [vendor] Yahoo row of the listing.
 * @param {object} [table] table.
 * @returns {{row:object, end:string, kind:string, fields:string[]}|null}
 */
function judgePacket(snap, firmSec, end, vendor = null, table = TABLE) {
  const m = snap.metrics || {}, rev = m.revenueTTM && typeof m.revenueTTM === 'object' ? m.revenueTTM.value : m.revenueTTM;
  if (!isNum(rev)) return null;
  const stores = [firmSec, vendor].filter((e) => e && e.ok && isDay(e.end)), ends = [end, ...stores.map((e) => e.end)].filter(isDay);
  for (const r of rowsFor(snap.meta && snap.meta.ticker, table)) {
    const shown = () => r.right.some((x) => near(rev, x.revenue)) || provedBySec(r, firmSec, rev) || provedByVendor(r, firmSec, vendor, rev)
      || (samePeriod(end, r.yearLeg.end) && near(rev, r.yearLeg.revenue) && !ends.some((e) => inWindow(r, e))); // the last: the fiscal year itself
    const agreed = () => stores.some((e) => near(rev, e.revenue)) && stores.every((e) => samePeriod(e.end, end));
    const kind = near(rev, r.revenue, SAME_SUM_TOL) || (samePeriod(end, r.end) && near(rev, r.revenue)) ? 'mixed'
      : !r.yearLeg || shown() ? null : agreed() ? 'open' : 'unproven';
    if (!kind) continue;
    // A vendor that repairs the margin but not the revenue keeps its margin: within MARGIN_POINTS of the filings nothing is refuted.
    const repaired = (f) => { const x = (r.margins || []).find((g) => g.metric === f); return !!x && !!m[f] && isNum(m[f].value) && Math.abs(m[f].value - filedMargin(x)) <= MARGIN_POINTS; };
    return { row: r, end: kind === 'mixed' ? r.end : end, kind, fields: r.fields.filter((f) => f !== 'fcfMarginTTM' && !repaired(f)) };
  }
  return null;
}

const list = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' und ' + a[a.length - 1] + ' werden' : a[0] + ' wird');
/** The German sentence of a hold. @param {{row:object, end:string, kind:string}} hit verdict. @param {string[]} fields emptied metrics. @returns {string} */
function reasonOf({ row, end, kind }, fields) {
  if (kind === 'mixed' && row.reason) return row.reason;
  const head = list(fields.map((f) => NAMES[f])) + ' nicht gezeigt, weil ';
  if (kind === 'unproven') return `${head}der verwendete Zwölfmonatsumsatz nicht auf einheitlicher Grundlage belegt ist. ${row.why}`;
  const period = `der zwölf Monate bis ${german(end)}`;
  if (kind === 'unfit') return `${head}Umsatz und Geldfluss ${period} nicht auf derselben Grundlage berichtet sind.`;
  return `${head}der verwendete Umsatz ${period} ${kind === 'open' ? 'nicht auf einheitlicher Grundlage belegt ist' : 'zwei Abgrenzungen mischt'}. ${row.why}`;
}

/** Undo the holds of an earlier pass, so that applying twice equals applying once. @param {object} snap snapshot, changed in place. */
function release(snap) {
  const m = snap.metrics || {};
  for (const f of Object.keys(NAMES)) {
    const h = m[f] && m[f].financialMissing;
    if (!h || h.table !== MARK) continue;
    if (h.originalVendorRow) m[f] = h.originalVendorRow; else delete m[f];
  }
}
/**
 * Empty the judged metrics in the shape of the hand table's holds, so that every reader treats them as missing and prints the sentence.
 * @param {object} snap snapshot after release() and applyChoice, changed in place.
 * @param {object|null} margin hit of judgeMargin, or null.
 * @param {object|null} packet verdict of judgePacket.
 * @param {boolean} noMargin whether applyChoice left no margin (a repaired source keeps it).
 * @returns {string[]} emptied metrics.
 */
function hold(snap, margin, packet, noMargin) {
  // A listing without any twelve-month row (HON2.VI) has no margin either; the packet's revenue names the reason.
  if (!noMargin) margin = null; else if (!margin && packet && packet.row.fields.includes('fcfMarginTTM')) margin = packet;
  const m = snap.metrics || (snap.metrics = {});
  const ratios = packet ? packet.fields.filter((f) => m[f] && isNum(m[f].value)) : [];
  const byRow = margin && packet && margin.row === packet.row && margin.kind === packet.kind ? [[margin, ['fcfMarginTTM', ...ratios]]]
    : [...(margin ? [[margin, ['fcfMarginTTM']]] : []), ...(ratios.length ? [[packet, ratios]] : [])];
  for (const [hit, fields] of byRow) {
    const reason = reasonOf(hit, fields);
    for (const f of fields) {
      const row = m[f] || null;
      m[f] = { ...(row || {}), value: null, financialMissing: { reasonCode: 'metric-held', table: MARK, reason, caseId: hit.row.caseId, originalVendorRow: row } };
    }
  }
  return byRow.flatMap(([, fields]) => fields);
}

module.exports = { TABLE, NAMES, MARK, SAME_PERIOD_DAYS, REVENUE_TOL, SAME_SUM_TOL, RIGHT_MIN, validate, filedMargin, rowsFor, refutedGrowth, judgeMargin, judgePacket, reasonOf, release, hold, samePeriod, near };
