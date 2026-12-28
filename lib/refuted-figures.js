'use strict';
/**
 * lib/refuted-figures.js: the ONE table of trailing revenues that the filings refute (configs/refuted-figures.json, 28.12.2026).
 *
 * Trailing revenue = last fiscal year + months of this year - same months of last year. When a business leaves after the annual report, or a firm
 * changes how it reports revenue, the newest report prints last year's months anew while the fiscal year still stands on the old basis. The sum then
 * belongs to no company, and every ratio that divides by it is wrong. Only a row a person has checked against the filings empties a figure; the
 * detection (lib/scope-detect.js) reports candidates and never changes one.
 *
 * A row acts on its listed tickers alone, and only when BOTH agree: the period end (SAME_PERIOD_DAYS) and the revenue (REVENUE_TOL). A new report or a
 * repaired sum therefore ends it without anybody removing it. Two additions, each only where a row names it:
 *   fits    [low, high]: the revenue that belongs to the reported cash flow. The cash flow of a firm that sold a business still holds it, so for the
 *           same period a margin on any other revenue is refuted as well (a vendor that repairs the revenue alone).
 *   yearLeg {end, revenue, until, offset}: the same fiscal year stays the first summand of the next sums (BILL: until the annual report of August 2027).
 *           While the SEC sum starts from it, it is refuted whatever its amount. `offset` is what it is too high by; only that repaired amount passes.
 * Pure functions, no network, no clock.
 */
const DAY = 86400000;
const SAME_PERIOD_DAYS = 20;   // Yahoo dates a period at month end, the filing at the last day of the fiscal week (lib/fcf-ttm.js)
const REVENUE_TOL = 0.005;     // sources round; every right revenue of the table lies more than RIGHT_MIN away
const RIGHT_MIN = 0.02;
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
    const y = r.yearLeg;
    if (y && (!r.cik || y.end !== r.yearEnd || y.revenue !== p.year || !(gap(y.until, y.end) > 300) || !(y.offset > 0))) bad('yearLeg');
    if (!r.why && !r.reason) bad('no sentence');
    if (/[–—]/.test((r.why || '') + (r.reason || ''))) bad('dash in a sentence');
    if (!Array.isArray(r.sources) || r.sources.length < 2 || r.sources.some((s) => !s.report || !s.page || !/^https:\/\//.test(s.url || '') || !s.quote)) bad('sources');
  }
  for (const l of config.looked || []) if (!/^\d{10}$/.test(l.cik) || !isDay(l.end) || !l.result) throw new Error(`refuted-figures looked ${l.ticker}: incomplete`);
  return config;
}
const TABLE = validate(require('../configs/refuted-figures.json'));

/** Rows of a ticker. @param {string} ticker listing. @param {object} [table] table. @returns {object[]} */
const rowsFor = (ticker, table = TABLE) => table.rows.filter((r) => r.listings.includes(ticker));
const inWindow = (r, end) => !!r.yearLeg && isDay(end) && gap(end, r.end) > SAME_PERIOD_DAYS && gap(r.yearLeg.until, end) > SAME_PERIOD_DAYS;

/**
 * Does the SEC sum start from the refuted fiscal year? An entry that does not say which year it starts from proves nothing: refuted.
 * @param {object} r row with a yearLeg.
 * @param {object|null} sec SEC store entry of the firm.
 * @returns {boolean}
 */
const startsFromYear = (r, sec) => !sec.year || !isNum(sec.year.revenue) || near(sec.year.revenue, r.yearLeg.revenue);
/** Inside the window: is a revenue of another source refuted? Only the SEC sum less the offset, or a SEC sum on a new year, lets it pass. */
function refutedInWindow(r, sec, end, revenue) {
  if (!sec || !sec.ok || !samePeriod(sec.end, end)) return true; // the filing is not read yet: nothing proves the figure
  return startsFromYear(r, sec) ? !near(revenue, sec.revenue - r.yearLeg.offset) : false;
}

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
 * The ratios of the packet that divide by a refuted revenue. Judged by the packet's own trailing revenue and newest quarter; a packet that does not
 * name its quarter is not judged (scripts/refuted-figures-report.js names it).
 * @param {object} snap snapshot.
 * @param {object|null} firmSec SEC entry of the firm.
 * @param {string|null} end newest quarter end of the packet.
 * @param {object} [table] table.
 * @returns {{row:object, end:string, kind:string, fields:string[]}|null}
 */
function judgePacket(snap, firmSec, end, table = TABLE) {
  const m = snap.metrics || {}, rev = m.revenueTTM && typeof m.revenueTTM === 'object' ? m.revenueTTM.value : m.revenueTTM;
  if (!isDay(end) || !isNum(rev)) return null;
  for (const r of rowsFor(snap.meta && snap.meta.ticker, table)) {
    const kind = samePeriod(end, r.end) ? (near(rev, r.revenue) ? 'mixed' : null) : inWindow(r, end) && refutedInWindow(r, firmSec, end, rev) ? 'open' : null;
    if (kind) return { row: r, end: kind === 'mixed' ? r.end : end, kind, fields: r.fields.filter((f) => f !== 'fcfMarginTTM') };
  }
  return null;
}

const list = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' und ' + a[a.length - 1] + ' werden' : a[0] + ' wird');
/** The German sentence of a hold. @param {{row:object, end:string, kind:string}} hit verdict. @param {string[]} fields emptied metrics. @returns {string} */
function reasonOf({ row, end, kind }, fields) {
  if (kind === 'mixed' && row.reason) return row.reason;
  const head = list(fields.map((f) => NAMES[f])) + ' nicht gezeigt, weil ', period = `der zwölf Monate bis ${german(end)}`;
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

module.exports = { TABLE, NAMES, MARK, SAME_PERIOD_DAYS, REVENUE_TOL, RIGHT_MIN, validate, rowsFor, judgeMargin, judgePacket, reasonOf, release, hold, samePeriod, near };
