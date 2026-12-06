'use strict';
/**
 * lib/sec-avg-shares-fallback.js - SEC 10-K weighted-average shares for a NEW fiscal year during the
 * Yahoo average-share outage (since 05.12.2026 FTS serves no dilutedAverageShares/basicAverageShares).
 *
 * Stage 1, US 10-K filers only. Behind SEC_AVG_SHARES_FALLBACK=1 (default off). Only a year the
 * carry path left empty (no stored average for that period end, end newer than every stored average)
 * is filled, from us-gaap companyfacts of exactly that period: same end day, duration 350-380 days,
 * form 10-K or 10-K/A, unit "shares", the concept that matches the basis the series already carries.
 * Fail-closed anchor (review M1, 06.12.2026): the SAME 10-K must report the prior year (same concept,
 * end = newest stored end, 350-380 days) within 2 % of the stored prior-year average; this proves the
 * new year sits on the same share basis as the stored series (a split or class shift after the stored
 * values restates the prior year in the 10-K and is caught; a split already in the stored values is not).
 * Second guard: the value must lie within [0.5, 2] of the latest outstanding share count AND of the newest
 * stored average. Outside, the year stays a gap with the reason on the period (secFallbackRejected).
 * 20-F/40-F filers and non-US listings: no fill.
 */
const DAY_MS = 86400000;
const CONCEPT = Object.freeze({
  'diluted-average-shares': 'WeightedAverageNumberOfDilutedSharesOutstanding',
  'basic-average-shares': 'WeightedAverageNumberOfSharesOutstandingBasic',
});
const FORMS = new Set(['10-K', '10-K/A']);
const MIN_DAYS = 350, MAX_DAYS = 380;   // 52/53-week years included; 10-Q (≈90/180/270 days) and transition periods excluded
const isAnnual = r => { const d = (Date.parse(r.end) - Date.parse(r.start)) / DAY_MS; return d >= MIN_DAYS && d <= MAX_DAYS; };
// Bounds measured on the 04.12.2026 snapshots (pre-outage Yahoo averages of US tickers in the SEC map):
// average / latest outstanding inside [0.5, 2] for 94.9 % of 2,959 firms (97 % where the year ended
// within 200 days); year-over-year average change inside [0.5, 2] for 98.2 % of 2,941 firms. Outside are
// multi-class firms, ADS ratios >= 3, unit errors (MCD, CAMT) and Up-C structures (CVNA) - exactly the
// classes a wrong fill would come from. ponytail: one fixed band; calibrate per firm if the reject rate hurts.
const BOUND_LO = 0.5, BOUND_HI = 2;
// Anchor tolerance: on the 9 cached backtest firms the 10-K prior year met the stored value at ratio 1.000
// (AMCR included); 2 % leaves room for rounding in thousands, a split factor (>= 1.25 in practice) never fits.
const ANCHOR_TOL = 0.02;

/**
 * Feature flag. Off unless SEC_AVG_SHARES_FALLBACK is exactly "1".
 * @param {object} [env] Environment, default process.env.
 * @returns {boolean} True when the fallback may run.
 */
function enabled(env = process.env) {
  return env.SEC_AVG_SHARES_FALLBACK === '1';
}

/**
 * The 10-K annual weighted-average share count of one period end from a companyfacts body.
 * @param {object} facts Parsed companyfacts JSON (or a body reduced to facts['us-gaap']).
 * @param {string} end Period end YYYY-MM-DD; must equal the fact end exactly.
 * @param {string} basis 'diluted-average-shares' or 'basic-average-shares'.
 * @returns {{value:number, concept:string, accession:string, filed:string, form:string, start:string, end:string}|{reason:string}} The fact or the reason for no fill.
 */
function pickAnnualAverage(facts, end, basis) {
  const concept = CONCEPT[basis];
  if (!concept) return { reason: 'basis-unknown' };
  const units = facts?.facts?.['us-gaap']?.[concept]?.units;
  if (!units) return { reason: 'no-concept' };
  if (!Array.isArray(units.shares)) return { reason: 'unit-mismatch' };
  const atEnd = units.shares.filter(r => r && r.end === end);
  if (!atEnd.length) return { reason: 'no-fact-for-period' };
  const forms = atEnd.filter(r => FORMS.has(r.form));
  if (!forms.length) return { reason: 'form-not-10k' };
  const annual = forms.filter(isAnnual);
  if (!annual.length) return { reason: 'duration-out-of-range' };
  // Latest filing wins (split-adjusted like Yahoo); two different values on that filing day are ambiguous.
  const filed = annual.reduce((m, r) => (String(r.filed) > m ? String(r.filed) : m), '');
  const latest = annual.filter(r => String(r.filed) === filed);
  if (new Set(latest.map(r => r.val)).size > 1) return { reason: 'ambiguous' };
  const r = latest[0];
  if (typeof r.val !== 'number' || !Number.isFinite(r.val) || r.val <= 0) return { reason: 'non-positive-value' };
  return { value: r.val, concept: 'us-gaap:' + concept, accession: r.accn, filed: r.filed, form: r.form, start: r.start, end: r.end };
}

/**
 * Anchor check: the prior year reported in the same filing as the new value must match the stored prior-year average.
 * @param {object} facts Parsed companyfacts JSON.
 * @param {string} basis 'diluted-average-shares' or 'basic-average-shares'.
 * @param {string} accession Accession number of the filing that carries the new value.
 * @param {string} prevEnd Period end of the newest stored average.
 * @param {number} previous Newest stored average (same basis).
 * @returns {string|null} Reject reason ('no-comparative', 'ambiguous-comparative', 'comparative-mismatch'), or null.
 */
function comparativeMismatch(facts, basis, accession, prevEnd, previous) {
  const rows = facts?.facts?.['us-gaap']?.[CONCEPT[basis]]?.units?.shares || [];
  const prior = rows.filter(r => r && r.accn === accession && r.end === prevEnd && isAnnual(r));
  if (!prior.length) return 'no-comparative';
  if (new Set(prior.map(r => r.val)).size > 1) return 'ambiguous-comparative';
  if (!(typeof previous === 'number' && previous > 0 && typeof prior[0].val === 'number')) return 'no-comparative';
  return Math.abs(prior[0].val / previous - 1) <= ANCHOR_TOL ? null : 'comparative-mismatch';
}

/**
 * Fail-closed plausibility of a filled value.
 * @param {number} value SEC value.
 * @param {number} outstanding Latest outstanding share count of the firm (quote).
 * @param {number} previous Newest stored average of the same basis.
 * @returns {string|null} Reject reason, or null when inside both bounds.
 */
function implausible(value, outstanding, previous) {
  const inside = (a, b) => a / b >= BOUND_LO && a / b <= BOUND_HI;
  if (!(typeof outstanding === 'number' && outstanding > 0)) return 'no-outstanding-reference';
  if (!inside(value, outstanding)) return 'outside-outstanding-bound';
  if (!(typeof previous === 'number' && previous > 0)) return 'no-previous-reference';
  if (!inside(value, previous)) return 'outside-previous-year-bound';
  return null;
}

let _gate = Promise.resolve();
const _memo = new Map();   // cik -> Promise<us-gaap subset|null>; only the two concepts are kept (bodies are ~1 MB)

/**
 * Live companyfacts reader over the repo's SEC client (pull-sec-xbrl _get, SEC_CONTACT User-Agent).
 * Requests are serialised; the pause is RATE_DELAY_MS times SHARD_COUNT so all parallel shards together
 * stay at the single-client rate. One request per CIK and run.
 * @param {string} cik Ten-digit CIK.
 * @returns {Promise<object|null>} Reduced companyfacts ({facts:{'us-gaap':{...}}}) or null (404).
 */
function fetchCompanyfacts(cik) {
  if (_memo.has(cik)) return _memo.get(cik);
  const { _get } = require('../pull-sec-xbrl.js');
  const { RATE_DELAY_MS } = require('./sec-rate-limit.js');
  const { assertSecContact } = require('./sec-user-agent.js');
  const pause = RATE_DELAY_MS * Math.max(1, parseInt(process.env.SHARD_COUNT, 10) || 1);
  const p = _gate.then(async () => {
    assertSecContact();
    const res = await _get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`);
    if (res.notFound) return null;
    const gaap = JSON.parse(res.body)?.facts?.['us-gaap'] || {};
    return { facts: { 'us-gaap': Object.fromEntries(Object.values(CONCEPT).filter(c => gaap[c]).map(c => [c, gaap[c]])) } };
  });
  _gate = p.catch(() => {}).then(() => new Promise(r => setTimeout(r, pause)));
  _memo.set(cik, p);
  return p;
}

let _cikMap = null;
/**
 * CIK of a US listing from the repo's SEC ticker map (rule of scripts/fcf-ttm-overlay.js cikFor).
 * @param {string} ticker Yahoo ticker.
 * @returns {string|null} Ten-digit CIK or null (suffix listing or not in the map).
 */
function cikOf(ticker) {
  const { cikFor } = require('../scripts/fcf-ttm-overlay.js');
  if (!_cikMap) _cikMap = require('../external-data/sec-ticker-cik-map.json').byTicker || {};
  return cikFor(ticker, _cikMap);
}

/**
 * Fill the empty new fiscal years of a carried (outage) share series from SEC 10-K facts.
 * Returns the input unchanged when it is not a carried series or has no such year.
 * @param {{ftsAnnualShares:Array, sharesPeriods:object[], carried:number, noAverage:boolean}} resolved Output of _resolveFTSAnnualShares.
 * @param {{ticker:string, stored:Map, outstanding:number, now?:string, getFacts?:Function, cik?:Function}} ctx Ticker, stored averages, latest outstanding count; getFacts/cik injectable for tests.
 * @returns {Promise<{resolved:object, filled:number, rejected:string[]}>} New series and the reasons of unfilled candidate years.
 */
async function fillFromSec(resolved, ctx) {
  const out = { resolved, filled: 0, rejected: [] };
  if (!resolved || !resolved.noAverage || !resolved.carried || !ctx.stored || !ctx.stored.size) return out;   // no instanceof: the test pull runs in a vm realm
  const newest = [...ctx.stored.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))[0];
  const basis = newest[1].period.basis, previous = newest[1].value;
  const cand = resolved.sharesPeriods.map((p, i) => (resolved.ftsAnnualShares[i] == null && p && p.end > newest[0]
    && p.duration === '12M' && p.basis === 'shares-basis-unavailable' && !p.carryBlocked ? i : -1)).filter(i => i >= 0);
  if (!cand.length) return out;
  const values = resolved.ftsAnnualShares.slice(), periods = resolved.sharesPeriods.slice();
  const reject = (i, reason) => { periods[i] = { ...periods[i], secFallbackRejected: reason }; out.rejected.push(reason); };
  const cik = (ctx.cik || module.exports.cikOf)(ctx.ticker);   // exports lookup: tests stub the live reader
  let facts = null, fetchErr = null;
  if (cik) { try { facts = await (ctx.getFacts || module.exports.fetchCompanyfacts)(cik); } catch (e) { fetchErr = e; } }
  for (const i of cand) {
    if (!cik) { reject(i, 'not-us-sec-listing'); continue; }
    if (fetchErr) { reject(i, 'fetch-failed'); continue; }
    if (!facts) { reject(i, 'no-companyfacts'); continue; }
    const hit = pickAnnualAverage(facts, periods[i].end, basis);
    if (hit.reason) { reject(i, hit.reason); continue; }
    const anchor = comparativeMismatch(facts, basis, hit.accession, newest[0], previous);
    if (anchor) { reject(i, anchor); continue; }
    const why = implausible(hit.value, ctx.outstanding, previous);
    if (why) { reject(i, why); continue; }
    values[i] = hit.value;
    periods[i] = { ...periods[i], basis, fetchedAt: ctx.now || new Date().toISOString(), carriedForward: 'sec-companyfacts',
      secSource: { concept: hit.concept, accession: hit.accession, filed: hit.filed, form: hit.form, start: hit.start, end: hit.end } };
    out.filled++;
  }
  out.resolved = { ...resolved, ftsAnnualShares: values, sharesPeriods: periods };
  return out;
}

module.exports = { enabled, pickAnnualAverage, comparativeMismatch, implausible, fillFromSec, fetchCompanyfacts, cikOf, CONCEPT, BOUND_LO, BOUND_HI, ANCHOR_TOL, MIN_DAYS, MAX_DAYS };
