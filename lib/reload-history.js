'use strict';

// P137: ordinary full pulls retain stored fundamentals when the newest reported period moves
// backwards (n_full_period_regression_blocked), replacing the two equal-count old=true contracts
// in reload-keep-history.test.js. Shorter windows without a period regression, equal periods and
// same-end restatements still pass. An explicit manual full pull (voll_pull_ticker) bypasses the guard.

// Only dated, comparable observations may fill a hole in the current window.
// Only explicitly dated observations may enter the bounded audit archive.
const DEFAULT_ARCHIVE_LIMIT = 200;
const INCOME = ['annualRev', 'annualOpInc', 'annualGP', 'annualNetIncome', 'annualCostOfRevenue'];
const INCOME_PEERS = [...INCOME, 'annualSGA', 'annualRnD', 'annualShares'];
const CASH = ['annualFCF', 'annualOCF', 'annualSBC', 'annualCapex', 'annualDepreciation',
  'annualRepurchase', 'annualDividendsPaid', 'annualNetCommonStockIssuance'];
const QUARTER = ['revenueQ', 'opIncQ', 'grossProfitQ', 'netIncomeQ'];
// Money series in the reporting currency (annualShares is a count and is not converted).
const MONEY = new Set([...INCOME, 'annualSGA', 'annualRnD', ...CASH, ...QUARTER]);
// Stored money cells are unrounded doubles (native x fxRateApplied, no rounding in _convertSnapshotToUSD), so the same
// native value at two rates differs only by float error (about 1e-15 relative). Any real revision is far above 1e-9:
// in the before/after of 23.11.2026, 462 of 472 refilled fields were within 1e-9, the other 10 differed by 1.4e-4 or more.
const NATIVE_NOISE = 1e-9;
const value = x => typeof x === 'number' ? x : x?.value;
const finite = x => Number.isFinite(value(x));
const count = series => (Array.isArray(series) ? series : []).filter(finite).length;
// A hand-table hole (verified Q4 gap, verified false value, or a withheld unverified cell)
// is an authoritative observation: reload must never refill it from an older snapshot.
const authoritativeGap = x => value(x) === null && (x?.yahooQ4Correction?.replacementNativeValue === null
  || x?.financialCorrection?.replacementNativeValue === null || x?.financialMissing != null);
const day = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x)
  && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0, 10) === x;
const copy = x => JSON.parse(JSON.stringify(x));

function ends(block, field) {
  if (Array.isArray(block[field + 'Ends'])) return block[field + 'Ends'];
  // These siblings are built from exactly the same statement rows.
  const anchor = INCOME.includes(field) ? 'annualRev' : QUARTER.includes(field) ? 'revenueQ' : null;
  return anchor && block[field]?.length === block[anchor]?.length ? block[anchor + 'Ends'] || [] : [];
}
// Ends as above, else the statement periods when they describe every cell (netIncomeQ has no own Ends; when its
// length differs from revenueQ only its statement periods date it, as in historyIsThinner).
function datedEnds(block, sp, field) {
  const e = ends(block, field);
  return e.length ? e : Array.isArray(sp?.[field]) && sp[field].length === block[field]?.length ? sp[field].map(p => p?.end) : [];
}

/** Fill only comparable holes; keep excluded observations outside scored arrays.
 * @param {object} next Accepted candidate snapshot (mutated).
 * @param {object} previous Last persisted snapshot (read only).
 * @param {object} [options] Optional archiveLimit (otherwise RELOAD_HISTORY_ARCHIVE_MAX/default 200) and
 *   keepSlidQuarters (default true; pull-yahoo passes true only for the stale-quarter reload).
 * @returns {object} The candidate with retention provenance and visible gaps.
 */
function preserveReloadHistory(next, previous, options = {}) {
  if (!previous?.meta) return next;
  const nm = next.meta, pm = previous.meta;
  const configuredLimit = Number(options.archiveLimit ?? process.env.RELOAD_HISTORY_ARCHIVE_MAX ?? DEFAULT_ARCHIVE_LIMIT);
  const archiveLimit = Number.isSafeInteger(configuredLimit) && configuredLimit >= 0 ? configuredLimit : DEFAULT_ARCHIVE_LIMIT;
  const warnings = [], retained = [], archived = copy(pm.reloadHistoryArchive || []);
  const currency = m => m.reportingCurrencyOriginal || m.reportingCurrency;
  // Deliberately require the identical FX rate: stored values are already USD.
  // Copying a value converted at another rate would mix valuation bases within a row.
  // A packet held by the reporting-currency table proves no currency, and the old figures must not fill it (P316).
  const sameCurrency = !nm._reportingCcyHandTableConflict && currency(nm) && currency(nm) === currency(pm)
    && nm.reportingCurrency === pm.reportingCurrency;
  const fxPrior = pm.fxRateApplied || 1, fxNext = nm.fxRateApplied || 1;
  // Class R (23.11.2026): the stored value was converted at the old rate. A plain money cell of the same original
  // currency is restored from that currency at the new rate, so every period of one record uses one rate (T1).
  // Anything else (shares, balance rows, cells carrying hand-table or exchange markers) still needs the identical rate.
  // Review 23.11. (M1): records of the statement-currency hand table carry series at factor 1 while fxRateApplied holds
  // the quote rate; they keep the identical-rate rule.
  const statementTable = !!(pm.statementCurrencyOriginal || nm.statementCurrencyOriginal);
  const rescale = !statementTable && Number.isFinite(fxPrior) && Number.isFinite(fxNext) && fxPrior > 0 && fxNext > 0 ? fxNext / fxPrior : null;
  const compatible = sameCurrency && fxPrior === fxNext;
  // Series basis (review of the 23.11. before/after, LOG.MC): Yahoo may switch the revenue line (stored about 2.0 bn,
  // new 13.8 bn EUR) and leave one year empty. A cell is restored at the new rate only when every period this field
  // shares between both records agrees in the original currency and at least one is shared. Codex review 04.12.2026 (P1):
  // only floating-point noise counts as agreement (NATIVE_NOISE); a revision of 0.4 % passed the former 0.5 % and mixed
  // revised revenues with an old comparison base (100.8 % instead of 100.0 % growth).
  const basisOK = seriesBasisAgrees(next, previous, rescale);
  const rescalable = (field, v) => sameCurrency && fxPrior !== fxNext && rescale !== null && MONEY.has(field)
    && (typeof v === 'number' || (v && typeof v === 'object' && Object.keys(v).every(k => k === 'value'))) && basisOK(field);
  const atNewRate = v => typeof v === 'number' ? v * rescale : { value: v.value * rescale };
  const sameNative = (a, b) => Math.abs(a * rescale - b) <= NATIVE_NOISE * Math.max(Math.abs(a * rescale), Math.abs(b));
  for (const group of ['annual', 'timeseries']) {
    const old = previous[group] || {}, current = next[group] || {};
    for (const [field, values] of Object.entries(old)) {
      if (!Array.isArray(values) || /Ends$/.test(field)) continue;
      const priorEnds = ends(old, field);
      const currentEnds = ends(current, field).length ? ends(current, field)
        : (nm.statementPeriods?.[field] || []).map(p => p?.end || null);
      const peers = INCOME_PEERS.includes(field) ? INCOME_PEERS : CASH.includes(field) ? CASH
        : QUARTER.includes(field) ? QUARTER : [field];
      for (let i = 0; i < values.length; i++) {
        const v = values[i];
        if (!finite(v) && !(field === 'annualBalance' && v && Object.values(v).some(Number.isFinite))) continue;
        const end = priorEnds[i], j = day(end) ? currentEnds.indexOf(end) : -1;
        const priorInfo = pm.statementPeriods?.[field]?.[i];
        const nextInfo = nm.statementPeriods?.[field]?.[j];
        const oldStamp = (pm.reloadHistoryRetained || []).find(r => r.field === field && r.end === end)?.fetchedAt
          || priorInfo?.fetchedAt || pm.fundamentalsTimeseriesFetchedAt || pm.fundamentalsAsOf || pm.fetchedAt;
        const descriptorOK = (priorInfo && nextInfo &&
          ['duration', 'currency', 'unit', 'basis'].every(k => priorInfo[k] != null && priorInfo[k] === nextInfo[k]));
        const opBasisOK = !/OpInc|opInc/.test(field) || pm.opIncSource === nm.opIncSource;
        const conv = rescalable(field, v);
        const differs = (k, a, b) => fxPrior !== fxNext && rescale !== null && MONEY.has(k) ? !sameNative(a, b) : a !== b;
        const revised = j >= 0 && (field === 'annualBalance' ? Object.keys(v).some(k =>
          Number.isFinite(v[k]) && Number.isFinite(current[field]?.[j]?.[k]) && v[k] !== current[field][j][k]) : peers.some(k => {
          const oi = ends(old, k).indexOf(end), ni = ends(current, k).indexOf(end);
          return oi >= 0 && ni >= 0 && finite(old[k]?.[oi]) && finite(current[k]?.[ni])
            && differs(k, value(old[k][oi]), value(current[k][ni]));
        }));
        // A hand-table gap is an authoritative new observation, even when the
        // prior annual fingerprint is unavailable and its overlay cannot run.
        // Annual cells too (P99): a numeric annual hand-table case may withhold a year, and a refilled
        // older value (even an earlier corrected one) would then read as "already corrected".
        if (j >= 0 && (finite(current[field]?.[j]) || authoritativeGap(current[field]?.[j]))) continue;
        const reason = !day(end) ? 'period-unverified' : j < 0 ? 'outside-new-periods'
          : !(compatible || conv) || !descriptorOK || !opBasisOK ? 'statement-basis-unverified'
            : revised ? 'period-revised' : !Number.isFinite(Date.parse(oldStamp)) ? 'fetch-time-unverified' : null;
        if (!reason) {
          current[field] = (current[field] || []).slice();
          while (current[field].length < currentEnds.length) current[field].push(null);
          if (field !== 'netIncomeQ' || Array.isArray(current[field + 'Ends'])) current[field + 'Ends'] = currentEnds.slice();
          current[field][j] = field === 'annualBalance' ? { ...copy(v), ...Object.fromEntries(
            Object.entries(current[field][j] || {}).filter(([, n]) => n != null)) } : conv ? atNewRate(v) : copy(v);
          retained.push({ field, end, fetchedAt: oldStamp, ...(conv ? { fxRescaled: { from: fxPrior, to: fxNext } } : {}) });
          nm.statementPeriods[field][j] = { ...nextInfo, fetchedAt: oldStamp };
        } else {
          // No archive noise for undated legacy fields or unchanged index values.
          if (!Array.isArray(old[field + 'Ends']) || !day(end) ||
              (finite(v) && finite(current[field]?.[i]) && value(v) === value(current[field][i])) ||
              JSON.stringify(v) === JSON.stringify(current[field]?.[i])) continue;
          const entry = { field, end: day(end) ? end : null, index: i, value: v,
            fetchedAt: oldStamp || null, reason: reason || 'balance-row-unverified' };
          if (!archived.some(a => JSON.stringify(a) === JSON.stringify(entry))) archived.push(copy(entry));
          warnings.push({ field, end: entry.end, reason: entry.reason });
        }
      }
    }
  }
  if (options.keepSlidQuarters !== false) {
    // Fail closed: kept quarters are dropped again when they would make the record read thinner than without them.
    const was = { ts: structuredClone(next.timeseries || {}), sp: structuredClone(nm.statementPeriods), r: retained.length, w: [...warnings], a: [...archived] };
    keepSlidYearAgoQuarters(next, previous, { sameCurrency, fxPrior, fxNext, rescale, retained, warnings, archived, basisOK });
    if ((next.timeseries?.revenueQEnds || []).length !== (was.ts.revenueQEnds || []).length && historyIsThinner(next, previous)
      && !historyIsThinner({ ...next, timeseries: was.ts, meta: { ...nm, statementPeriods: was.sp } }, previous)) {
      next.timeseries = was.ts; nm.statementPeriods = was.sp; retained.length = was.r;
      warnings.splice(0, warnings.length, ...was.w); archived.splice(0, archived.length, ...was.a);
    }
  }
  for (const [group, fields] of [['annual', [...INCOME_PEERS, ...CASH]], ['timeseries', QUARTER]]) {
    for (const field of fields) {
      for (const [i, end] of ends(next[group] || {}, field).entries()) {
        if (day(end) && !finite(next[group]?.[field]?.[i]) &&
            !warnings.some(w => w.field === field && w.end === end)) {
          warnings.push({ field, end, reason: 'value-missing-in-comparable-statements' });
        }
      }
    }
  }
  if (retained.length) nm.reloadHistoryRetained = retained;
  if (archived.length && archiveLimit) nm.reloadHistoryArchive = archived.slice(-archiveLimit);
  else delete nm.reloadHistoryArchive;
  if (warnings.length) nm.reloadHistoryGaps = warnings;
  return next;
}

/**
 * Per field: do the stored and the new record agree, in the original currency, at every shared dated period with a value
 * in both (within NATIVE_NOISE), with at least one such period? Evaluated on the records as they are before any refill.
 * @param {object} next Candidate snapshot. @param {object} previous Stored snapshot. @param {?number} rescale new/old FX rate.
 * @returns {function(string): boolean} memoised per field.
 */
function seriesBasisAgrees(next, previous, rescale) {
  const memo = new Map(), r = rescale ?? 1;
  const snap = { annual: copy(next.annual || {}), timeseries: copy(next.timeseries || {}), sp: copy(next.meta?.statementPeriods || {}) };
  return field => {
    if (memo.has(field)) return memo.get(field);
    const group = QUARTER.includes(field) ? 'timeseries' : 'annual', o = previous[group] || {}, n = snap[group];
    const oe = datedEnds(o, previous.meta?.statementPeriods, field), ne = datedEnds(n, snap.sp, field);
    let shared = 0, ok = true;
    (o[field] || []).forEach((x, i) => {
      const j = day(oe[i]) ? ne.indexOf(oe[i]) : -1;
      if (j < 0 || !finite(x) || !finite(n[field]?.[j])) return;
      shared++;
      const a = value(x) * r, b = value(n[field][j]);
      if (Math.abs(a - b) > NATIVE_NOISE * Math.max(Math.abs(a), Math.abs(b))) ok = false;
    });
    memo.set(field, ok && shared > 0);
    return memo.get(field);
  };
}

/**
 * Class R (A) and diagnosis 5a (23.11.2026): when Yahoo's quarterly window slides forward, it drops the oldest stored
 * quarters, often exactly the year-ago quarters of the window (Q3 2026 in, Q2 and Q1 2025 out). Such a stored quarter is
 * kept as a dated value with its own fetch time, appended after the window's oldest quarter on every positional sibling,
 * so the growth pair survives and historyIsThinner sees no dropped period. Only year-ago partners of a quarter in the
 * new window are kept (bounded: at most one per window quarter); nothing newer than the window's oldest quarter is
 * touched. A money cell at a new FX rate is restored from its original currency (as above). A quarter with any stored value
 * that cannot be restored is not kept at all (fail closed), so the reload is judged exactly as without this step.
 * Runs for the stale-quarter reload only (pull-yahoo passes keepSlidQuarters: reloadOnly).
 * ponytail: quarterly bundle only; a slid annual year (1 of 20 reproduced cases) still rejects.
 * @param {object} next Candidate snapshot (mutated). @param {object} previous Stored snapshot. @param {object} c Shared state.
 */
function keepSlidYearAgoQuarters(next, previous, c) {
  const nts = next.timeseries, pts = previous.timeseries, nm = next.meta, pm = previous.meta;
  if (!c.sameCurrency || !nts || !pts || !Array.isArray(nts.revenueQEnds) || !Array.isArray(pts.revenueQEnds)) return;
  const newEnds = nts.revenueQEnds;
  if (!newEnds.length || !newEnds.every(day) || newEnds.some((e, i) => i > 0 && e >= newEnds[i - 1])) return;
  if (!Array.isArray(nts.revenueQ) || nts.revenueQ.length !== newEnds.length) return;
  const sameRate = c.fxPrior === c.fxNext;
  if (!sameRate && c.rescale === null) return;
  // Positional siblings: own Ends equal to revenueQEnds, or (no own Ends, netIncomeQ) as long as revenueQ, or longer when
  // every cell past the window is an undated statement row: Yahoo's income rows often reach one or two quarters further
  // than revenue (04.12.2026: 57 of 109 reload candidates). Such a row is the slot of the next older quarter; shorter
  // arrays stay as they are.
  const undatedTail = f => { const sp = nm.statementPeriods?.[f];
    return Array.isArray(sp) && sp.length === nts[f].length && sp.slice(newEnds.length).every(p => !p?.end); };
  const aligned = QUARTER.filter(f => Array.isArray(nts[f]) && (Array.isArray(nts[f + 'Ends'])
    ? nts[f + 'Ends'].length === nts[f].length && nts[f + 'Ends'].every((e, i) => e === newEnds[i])
    : nts[f].length === newEnds.length || (nts[f].length > newEnds.length && undatedTail(f))));
  if (!aligned.includes('revenueQ')) return;
  const extraEnds = ['reportedRevenueQEnds'].filter(k => Array.isArray(nts[k]));
  if (extraEnds.some(k => nts[k].length !== newEnds.length)) return;
  const yearAgo = e => { const d = new Date(Date.UTC(Number(e.slice(0, 4)) - 1, Number(e.slice(5, 7)), 0)); return d.toISOString().slice(0, 10); };
  const partners = new Set(newEnds.map(yearAgo)), oldest = newEnds[newEnds.length - 1];
  const slid = [...new Set(pts.revenueQEnds.filter(e => day(e) && e < oldest && partners.has(e)))].sort().reverse();
  const same = (a, b) => Math.abs(a - b) <= NATIVE_NOISE * Math.max(Math.abs(a), Math.abs(b));
  for (const end of slid) {
    const pi = pm.statementPeriods?.revenueQ?.[pts.revenueQEnds.indexOf(end)];
    if (pi && (pi.duration !== '3M' || (pi.currency && pi.currency !== (nm.reportingCurrencyOriginal || nm.reportingCurrency)))) continue;
    // Same series basis as for the new-rate refill: a revenue line Yahoo switched keeps nothing (LOG.MC, 23.11.2026).
    if (!c.basisOK('revenueQ')) continue;
    const len = nts.revenueQEnds.length;
    // Live run 04.12.2026 (ELO.OL): any other sibling without own Ends is dated by revenueQEnds as soon as its length
    // equals revenueQ's; one more quarter would re-date it (an empty cell then read as a lost value). Stop instead.
    if (QUARTER.some(f => !aligned.includes(f) && Array.isArray(nts[f]) && !Array.isArray(nts[f + 'Ends'])
      && nts[f].length === len + 1)) break;
    // A stored value that cannot be restored (series basis changed or unknown) would be appended as an empty cell and
    // read as a lost value (23.11.: 66 of 73 extra rejections). Such a quarter is not kept at all.
    const rows = aligned.map(field => {
      const oi = datedEnds(pts, pm.statementPeriods, field).indexOf(end), v = oi >= 0 ? pts[field]?.[oi] : null;
      const plain = typeof v === 'number' || (v && typeof v === 'object' && Object.keys(v).every(k => k === 'value'));
      const cell = !finite(v) || !c.basisOK(field) ? null : sameRate ? copy(v) : plain ? (typeof v === 'number' ? v * c.rescale : { value: v.value * c.rescale }) : null;
      const slot = nts[field].length > len ? nts[field][len] : undefined;
      // A filled undated slot proves this quarter only when it equals the stored value (float noise only).
      return { field, oi, cell, slot, lost: finite(v) && cell === null, foreign: finite(slot) && !(finite(cell) && same(value(slot), value(cell))) };
    });
    if (rows.some(r => r.foreign)) break;
    if (rows.some(r => r.lost)) continue;
    for (const { field, oi, cell, slot } of rows) {
      const stamp = pm.statementPeriods?.[field]?.[oi]?.fetchedAt || pm.fundamentalsTimeseriesFetchedAt || pm.fundamentalsAsOf || pm.fetchedAt || null;
      const info = { ...(pm.statementPeriods?.[field]?.[oi] || { duration: '3M' }), end, fetchedAt: stamp };
      if (slot !== undefined) {
        // Date the slot; an empty one takes the stored value, a filled one keeps Yahoo's own (equal) value.
        nts[field] = nts[field].slice(); nm.statementPeriods[field] = nm.statementPeriods[field].slice();
        if (finite(slot)) nm.statementPeriods[field][len] = { ...nm.statementPeriods[field][len], end };
        else { nts[field][len] = cell; nm.statementPeriods[field][len] = info; }
      } else {
        nts[field] = [...nts[field], cell];
        if (Array.isArray(nts[field + 'Ends'])) nts[field + 'Ends'] = [...nts[field + 'Ends'], end];
        const sp = nm.statementPeriods?.[field];
        if (Array.isArray(sp) && sp.length === nts[field].length - 1) nm.statementPeriods[field] = [...sp, info];
      }
      if (cell !== null && !finite(slot)) c.retained.push({ field, end, fetchedAt: stamp, outsideNewWindow: true, ...(sameRate ? {} : { fxRescaled: { from: c.fxPrior, to: c.fxNext } }) });
    }
    if (!Array.isArray(nts.revenueQEnds) || nts.revenueQEnds.at(-1) !== end) nts.revenueQEnds = [...nts.revenueQEnds, end];
    for (const k of extraEnds) nts[k] = [...nts[k], end];
    // The value is back in the series, so its 'outside-new-periods' gap and archive entry no longer apply.
    for (const list of [c.warnings, c.archived]) {
      for (let i = list.length - 1; i >= 0; i--) if (list[i].end === end && list[i].reason === 'outside-new-periods' && aligned.includes(list[i].field)) list.splice(i, 1);
    }
  }
}

// Compare values at shared periods; snapshot window loss is checked separately.
function sharedSeriesLoss(next, prior, nextEnds, priorEnds, allowQ4Gaps = false) {
  return (priorEnds || []).some((end, i) => {
    if (!day(end)) return false;
    const j = (nextEnds || []).indexOf(end);
    if (j < 0) return false; // Window slides and new fiscal years are not missing values.
    if (allowQ4Gaps && authoritativeGap(next?.[j])) return false;
    if (finite(prior?.[i])) return !finite(next?.[j]);
    return prior?.[i] && typeof prior[i] === 'object' && Object.keys(prior[i]).some(k =>
      Number.isFinite(prior[i][k]) && !Number.isFinite(next?.[j]?.[k]));
  });
}

/** Detect lost shared values and windows that drop more periods than they add.
 * @param {object} next Candidate snapshot.
 * @param {object} prior Stored snapshot.
 * @returns {boolean} Whether the reload would discard stored history.
 */
function historyIsThinner(next, prior) {
  const gp = prior.annual?.annualGP || [], gpEnds = prior.annual?.annualGPEnds || [];
  // P186: dating a legacy GP window must not erase its undated values; dated revisions still pass.
  if (gp.some((v, i) => finite(v) && !day(gpEnds[i])) && count(next.annual?.annualGP) < count(gp)) return true;
  const periods = (snapshot, group, field) => {
    const dates = ends(snapshot[group] || {}, field);
    return dates.length ? dates : (snapshot.meta?.statementPeriods?.[field] || []).map(p => p?.end);
  };
  return [['annual', ['annualRev', 'annualOpInc', 'annualNetIncome', 'annualFCF']], ['timeseries', QUARTER]].some(([group, fields]) => {
    const dated = (snapshot, series) => [...new Set(series.flatMap(field => periods(snapshot, group, field)).filter(day))];
    return fields.some(field => {
      const oldEnds = dated(prior, [field]), newEnds = dated(next, [field]);
      // Tag 1407 (Codex after-the-fact review of #401, P1): stored values without a period end
      // have no date to compare, so count them; an answer with fewer values (an empty one
      // included) would overwrite raw data (G24). The stored snapshot stays.
      const stored = count(prior[group]?.[field]);
      if (oldEnds.length < stored && count(next[group]?.[field]) < stored) return true;
      // Annual income and cash can advance separately. Count each new fiscal
      // period once across both families, including a new year's empty field.
      const family = group === 'annual' ? fields : [field];
      const oldWindow = dated(prior, family).sort(), newest = oldWindow.at(-1);
      const added = newest ? dated(next, family).filter(end => end > newest).length : 0;
      const dropped = oldEnds.filter(end => !newEnds.includes(end)).length;
      return dropped > added || sharedSeriesLoss(next[group]?.[field], prior[group]?.[field],
        periods(next, group, field), periods(prior, group, field), true);
    });
  });
}

/** Compare cache observations only at shared, verified period ends.
 * @param {object} next Newly fetched FTS payload.
 * @param {object} old Prior accepted payload.
 * @returns {boolean} Whether a shared-period observation is now missing.
 */
function cacheIsThinner(next, old) {
  if (!old) return false;
  const periods = (payload, group, field) => {
    const dates = ends(payload[group] || {}, field);
    const family = group === 'ftsQuarterly' ? 'quarter' : CASH.includes(field) ? 'cash' : field === 'annualBalance' ? 'balance' : 'income';
    return dates.length ? dates : (payload.ftsPeriods?.[family] || []).map(p => p?.end);
  };
  for (const group of ['ftsAnnual', 'ftsQuarterly']) {
    for (const [field, series] of Object.entries(old[group] || {})) {
      if (Array.isArray(series) && !/Ends$/.test(field) && sharedSeriesLoss(next[group]?.[field], series,
        periods(next, group, field), periods(old, group, field))) return true;
    }
  }
  const cacheEnds = (payload, key) => {
    const field = key === 'ftsBalance' ? 'annualBalance' : key === 'ftsQuarterlyNI' ? 'netIncomeQ' : key.replace(/^ftsAnnual/, 'annual');
    const block = key === 'ftsQuarterlyNI' ? payload.ftsQuarterly : payload.ftsAnnual;
    // Quarterly NI is trimmed together with the revenue bundle; raw row metadata
    // can still include the dropped empty leading quarter.
    const direct = key === 'ftsQuarterlyNI' ? block?.revenueQEnds || [] : ends(block || {}, field);
    const family = key === 'ftsBalance' ? 'balance' : key === 'ftsQuarterlyNI' ? 'quarter'
      : key === 'ftsAnnualShares' || key === 'ftsAnnualSharesBasic' ? 'shares'
        : ['ftsAnnualSGA', 'ftsAnnualRnD'].includes(key) ? 'income' : 'cash';
    const dates = direct.length ? direct : (payload.ftsPeriods?.[family] || []).map(p => p?.end);
    return !payload[key]?.length || dates.length === payload[key].length ? dates : [];
  };
  return Object.entries(old).some(([key, series]) => Array.isArray(series) && !/Ends$/.test(key) &&
    sharedSeriesLoss(next[key], series, cacheEnds(next, key), cacheEnds(old, key)));
}

module.exports = { preserveReloadHistory, cacheIsThinner, historyIsThinner, DEFAULT_ARCHIVE_LIMIT };
