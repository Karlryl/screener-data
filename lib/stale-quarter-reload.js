'use strict';
// B6: a data-age retry, independent of board gate thresholds and scores.
const fs = require('fs');
const path = require('path');
const { safeSnapshotFilename } = require('./snapshot-fs.js');
const { prepareSnapshot } = require('./yahoo-q4-known-cases.js');
const { annualLegNewerYear } = require('../src/scoring/axes.js');
const { annualPeriodEnds } = require('./annual-pairs.js');
const { netIncomeEnds } = require('./quarter-ends.js');
const DAY = 86400000;
const REASON = 'stale-quarter-reload';
// Tag 1391: companies WITHOUT a quarterly series (half-year/annual reporters) were never
// candidates (`noQuarter`, 1,334 tickers on 30.09.2026) and refreshed only through the 30-day
// full pull and the 28-day FTS cache. They now qualify when their newest dated annual revenue
// (> 0) is older than this, or when no annual revenue is dated at all; at equal board rank they
// queue behind stale quarters (compareCandidates). 13 months = one 365-day
// fiscal year plus the ~30-day grace the quarterly limit grants a ~91-day quarter
// (configs/stale-quarter-reload.json maxQuarterAgeDays 120); diagnosis 30.09. "aelter als etwa
// 13 Monate". Same retry clock (retryDays) and the same global cap (maxPerRun) as quarters.
const MAX_ANNUAL_AGE_DAYS = 365 + 30;
const COUNTERS = ['eligible', 'selected', 'pulled', 'newer', 'still_old_yahoo',
  'skipped_cap', 'fetch_failed', 'reload_failed', 'legacy_clock', 'unknown_clock', 'no_quarter'].map(k => 'n_stale_quarter_' + k);

/** Validate positive integer age, retry and cap settings. @param {object} config Reload policy. */
function validateConfig(config) {
  for (const key of ['maxQuarterAgeDays', 'retryDays', 'maxPerRun']) {
    if (!config || !Number.isSafeInteger(config[key]) || config[key] <= 0) throw new Error('Invalid stale-quarter config: ' + key);
  }
  return config;
}
/** Bound standalone shard runs when no global plan is supplied.
 * @param {number} cap Run-wide limit. @param {?object} shard Zero-based index and count. */
function shardBudget(cap, shard) {
  if (!Number.isSafeInteger(cap) || cap <= 0) throw new Error('Invalid stale-quarter cap');
  if (!shard) return cap;
  if (!Number.isSafeInteger(shard.count) || shard.count <= 0 || !Number.isSafeInteger(shard.index)
    || shard.index < 0 || shard.index >= shard.count) throw new Error('Invalid stale-quarter shard');
  // Shards only own their snapshot cache. Fixed quotas cannot multiply the run cap.
  return Math.floor(cap / shard.count) + (shard.index < cap % shard.count ? 1 : 0);
}
function timestamp(value, now) {
  if (typeof value !== 'string') return null;
  const t = Date.parse(value);
  return Number.isFinite(t) && t <= now ? t : null;
}
/** Find the newest period with an actual reported quarterly value. Every series counts on its own period ends;
 * net income without proven ends (lib/quarter-ends.js) is undated and names no quarter.
 * @param {object} snapshot Canonical snapshot. @param {number} now UTC epoch milliseconds. */
function latestReportedQuarter(snapshot, now = Date.now()) {
  snapshot = prepareSnapshot(snapshot, { atPull: true }); // P286: the planner asks what the vendor delivered, so never the masked view
  const ts = snapshot && snapshot.timeseries || {};
  let latest = null;
  for (const [values, ends] of [['revenueQ', 'revenueQEnds'], ['grossProfitQ', 'grossProfitQEnds'],
    ['opIncQ', 'opIncQEnds'], ['netIncomeQ', 'netIncomeQEnds']]) {
    const dates = values === 'netIncomeQ' ? netIncomeEnds(ts, snapshot?.meta?.statementPeriods?.netIncomeQ).ends : ts[ends];
    if (!Array.isArray(ts[values]) || !Array.isArray(dates)) continue;
    dates.forEach((end, i) => {
      if (typeof end !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return;
      const t = timestamp(end, now), raw = ts[values][i], v = raw && typeof raw === 'object' ? raw.value : raw;
      // A hand-table fill (vendor-gap-filled: no original vendor row) is no vendor delivery. The reload keeps seeing the
      // vendor's own newest quarter, as before the fill; the raw reload bundle it is compared with never carries fills.
      if (raw?.financialCorrection?.originalVendorRow === null) return;
      if (t != null && new Date(t).toISOString().slice(0, 10) === end && Number.isFinite(v)) latest = Math.max(latest ?? -Infinity, t);
    });
  }
  return latest == null ? null : new Date(latest).toISOString().slice(0, 10);
}
// Annual revenue > 0: a literal 0 is vendor padding, never a reported year (T2).
const annualRevenue = (a, i) => { const raw = (a.annualRev || [])[i], v = raw && typeof raw === 'object' ? raw.value : raw; return v > 0; };
/** Newest dated fiscal-year end with a reported annual revenue > 0 (null if none is dated). A valid
 * newer-year record (axes.annualLegNewerYear, the year the annual growth leg reports) counts too.
 * The hand-table cases correct quarterly cells and zeros are skipped here directly, so the raw
 * annual block is read (one prepareSnapshot per snapshot stays in latestReportedQuarter).
 * @param {object} snapshot Canonical snapshot. @param {number} now UTC epoch milliseconds. */
function latestReportedAnnual(snapshot, now = Date.now()) {
  const a = snapshot && snapshot.annual || {};
  let latest = null;
  (Array.isArray(a.annualRevEnds) ? a.annualRevEnds : []).forEach((end, i) => {
    if (typeof end !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return;
    const t = timestamp(end, now);
    if (t != null && new Date(t).toISOString().slice(0, 10) === end && annualRevenue(a, i)) latest = Math.max(latest ?? -Infinity, t);
  });
  const newer = snapshot ? annualLegNewerYear(snapshot) : null;
  const tn = newer && /^\d{4}-\d{2}-\d{2}$/.test(newer.end) ? timestamp(newer.end, now) : null;
  if (tn != null) latest = Math.max(latest ?? -Infinity, tn);
  return latest == null ? null : new Date(latest).toISOString().slice(0, 10);
}
/** Confirm a suspected ordinary full-pull annual regression after the pull-time hand tables.
 * @param {object} snapshot Stored canonical snapshot, before hand tables.
 * @param {number} now UTC epoch milliseconds.
 * @returns {?string} Newest valid past annual revenue end with a finite value > 0, excluding newer-year records.
 */
function latestPreparedAnnualRevenueEnd(snapshot, now = Date.now()) {
  const annual = prepareSnapshot(snapshot, { atPull: true })?.annual || {};
  let latest = null;
  (Array.isArray(annual.annualRevEnds) ? annual.annualRevEnds : []).forEach((end, i) => {
    if (typeof end !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return;
    const t = timestamp(end, now), raw = annual.annualRev?.[i], value = raw && typeof raw === 'object' ? raw.value : raw;
    if (t != null && new Date(t).toISOString().slice(0, 10) === end && Number.isFinite(value) && value > 0) {
      if (!latest || end > latest) latest = end;
    }
  });
  return latest;
}
/** Prefer measured FTS success; label the conservative legacy full-pull proxy explicitly.
 * @param {object} snapshot Canonical snapshot. @param {?object} cache FTS cache envelope.
 * @param {number} now UTC epoch milliseconds; future timestamps are rejected. */
function fetchClock(snapshot, cache, now) {
  const meta = snapshot && snapshot.meta || {};
  const payload = cache && cache.payload || {};
  const known = [[meta.fundamentalsTimeseriesFetchedAt, meta.fundamentalsTimeseriesClockSource || 'fts'],
    [payload.quarterlyFetchedAt, payload.quarterlyClockSource || 'fts'],
    [cache && cache._cacheVersion === 2 && cache._ftsPartial === false ? cache.cachedAt : null, 'fts']]
    .map(([at, source]) => ({ at: timestamp(at, now), source })).filter(x => x.at != null).sort((a, b) => b.at - a.at);
  if (known.length) return { at: new Date(known[0].at).toISOString(), source: known[0].source };
  if (meta.fundamentalsTimeseriesClockSource === 'unknown') return { at: null, source: 'unknown' };
  // Migration only: old snapshots did not distinguish full pulls from FTS cache hits.
  // This conservative proxy can defer a legacy row, never reuse the daily price clock.
  for (const field of ['fundamentalsAsOf', 'fetchedAt']) {
    const t = timestamp(meta[field], now);
    if (t != null) return { at: new Date(t).toISOString(), source: 'legacy-full-proxy' };
  }
  return { at: null, source: 'unknown' };
}
/** Measure calendar-day age, independent of the run's time of day.
 * @param {string} end YYYY-MM-DD quarter end. @param {number} now UTC epoch milliseconds. */
function quarterAgeDays(end, now) {
  return (Date.parse(new Date(now).toISOString().slice(0, 10)) - Date.parse(end)) / DAY;
}
/** Order by best board rank, calendar evidence, oldest fetch, period and ticker.
 * @param {object} a Candidate. @param {object} b Candidate; serialized null rank means unranked. */
function compareCandidates(a, b) {
  // Tag 1391: at equal rank and calendar evidence a stale quarter goes before an annual-only row.
  return (a.rank ?? Infinity) - (b.rank ?? Infinity) || Number(b.reported) - Number(a.reported)
    || Number(a.basis === 'annual') - Number(b.basis === 'annual')
    || Date.parse(a.clock.at) - Date.parse(b.clock.at) || (a.end || '').localeCompare(b.end || '') || a.ticker.localeCompare(b.ticker);
}
/** Detect missing dates in a stored GP statement window, including partial date arrays.
 * @param {object} snapshot Canonical snapshot.
 * @returns {boolean} Whether a nonempty GP window needs period metadata refreshed.
 */
function missingAnnualPeriodEnds(snapshot) {
  return annualPeriodEnds(snapshot, 'annualGP').some(end => end === null);
}
/** Share the existing cap equally, undated oldest first, with spare slots used by either queue.
 * @param {object[]} candidates Eligible reloads; the input is not mutated.
 * @param {number} cap Existing run or shard budget, including zero.
 * @returns {object[]} Selected reloads in execution order, without duplicates.
 */
function selectReloadCandidates(candidates, cap) {
  if (!Number.isSafeInteger(cap) || cap < 0) throw new Error('Invalid reload selection cap');
  const undated = candidates.filter(r => r.undated).sort((a, b) =>
    (Date.parse(a.clock.at) || 0) - (Date.parse(b.clock.at) || 0) || a.ticker.localeCompare(b.ticker));
  const ordinary = candidates.filter(r => !r.undated).sort(compareCandidates);
  const selected = [];
  let u = 0, o = 0;
  while (selected.length < cap && (u < undated.length || o < ordinary.length)) {
    if (u < undated.length) selected.push(undated[u++]);
    if (selected.length < cap && o < ordinary.length) selected.push(ordinary[o++]);
  }
  return selected;
}
/** Reject stale, oversized, duplicate or foreign-shard-count global plans.
 * @param {object} selection Global plan. @param {object} config Reload policy.
 * @param {?object} shard Shard coordinates. @param {number} now UTC epoch milliseconds.
 * @param {string} runDate Frozen workflow date, including pulls that start after midnight. */
function validateSelection(selection, config, shard, now, runDate = new Date(now).toISOString().slice(0, 10)) {
  if (!Array.isArray(selection.selected) || selection.selected.some(t => typeof t !== 'string' || !t)
    || new Set(selection.selected).size !== selection.selected.length
    || selection.selected.length > config.maxPerRun || selection.maxPerRun !== config.maxPerRun
    || selection.shardCount !== (shard ? shard.count : 1)
    || selection.date !== runDate) throw new Error('Invalid stale-quarter global selection');
  return new Map(selection.selected.map((t, i) => [t, i]));
}
/** Read eligibility without modifying snapshots; recheck global choices against local data.
 * @param {object[]} stocks Watchlist rows. @param {object} options Paths, ranks, clock, policy, optional global plan and filesystem. */
function planReload(stocks, { snapshotDir, cacheDir, ranks = {}, calendar = {}, now = Date.now(), runDate, config, shard, selection, io = fs }) {
  validateConfig(config);
  let cap = shardBudget(config.maxPerRun, shard);
  const candidates = [], observations = new Map();
  const globalOrder = selection ? validateSelection(selection, config, shard, now, runDate) : null;
  const read = file => { if (!io.existsSync(file)) return null; return JSON.parse(io.readFileSync(file, 'utf8')); };
  let readErrors = 0, unknownClock = 0, noQuarter = 0;
  for (const ticker of new Set(stocks.map(s => s && s.ticker).filter(Boolean))) {
    let snapshot, cache;
    try { snapshot = read(path.join(snapshotDir, safeSnapshotFilename(ticker))); } catch (_) { readErrors++; continue; }
    try { cache = cacheDir ? read(path.join(cacheDir, safeSnapshotFilename(ticker))) : null; } catch (_) { readErrors++; }
    const quarter = latestReportedQuarter(snapshot, now), clock = fetchClock(snapshot, cache, now);
    observations.set(ticker, { end: quarter, clock });
    const undated = missingAnnualPeriodEnds(snapshot);
    let end = quarter, basis = 'quarter';
    if (!quarter) {
      if (!snapshot) continue;
      noQuarter++;
      // Annual-only reporter (MAX_ANNUAL_AGE_DAYS). Without any annual revenue there is no
      // fiscal year to refresh; a fresh or merely dated-and-young year waits like a fresh quarter.
      const annual = latestReportedAnnual(snapshot, now);
      const hasRevenue = (Array.isArray(snapshot.annual?.annualRev) ? snapshot.annual.annualRev : [])
        .some((_, i) => annualRevenue(snapshot.annual, i));
      if (!undated && (!hasRevenue || (annual && quarterAgeDays(annual, now) <= MAX_ANNUAL_AGE_DAYS))) continue;
      end = annual; basis = 'annual';
    } else if (!undated && quarterAgeDays(quarter, now) <= config.maxQuarterAgeDays) continue;
    if (!clock.at) { unknownClock++; if (!undated) continue; }
    if (clock.at && now - Date.parse(clock.at) < config.retryDays * DAY) continue;
    const rank = Number.isInteger(ranks[ticker]) && ranks[ticker] > 0 ? ranks[ticker] : Infinity;
    const event = timestamp(calendar[ticker] && calendar[ticker].date, now);
    candidates.push({ ticker, end, basis, clock, rank, reported: event != null && event > Date.parse(clock.at),
      ...(undated ? { undated: true } : {}) });
  }
  candidates.sort(compareCandidates);
  const selected = globalOrder ? candidates.filter(r => globalOrder.has(r.ticker))
    .sort((a, b) => globalOrder.get(a.ticker) - globalOrder.get(b.ticker)) : selectReloadCandidates(candidates, cap);
  if (globalOrder) cap = stocks.filter(s => globalOrder.has(s.ticker)).length;
  return { cap, candidates, selected, observations, readErrors, unknownClock, noQuarter };
}
module.exports = { REASON, COUNTERS, MAX_ANNUAL_AGE_DAYS, validateConfig, shardBudget, latestReportedQuarter, latestReportedAnnual,
  latestPreparedAnnualRevenueEnd, fetchClock, quarterAgeDays, compareCandidates, validateSelection, planReload,
  missingAnnualPeriodEnds, selectReloadCandidates };
