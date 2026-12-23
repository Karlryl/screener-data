'use strict';
// Watcher for the Yahoo average-share outage of 05.12.2026: FTS served no dilutedAverageShares /
// basicAverageShares for any ticker. A fresh answer without averages must keep the stored average
// of the same period end instead of switching to balance-sheet period-end counts; without stored
// average history the Tag 219 mapping stays unchanged. Synthetic data only; the break-once run uses
// a copied production source in memory, never the live file.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { _resolveFTSAnnualShares, _storedAverageShares, _mapFTSAnnualShares } = require('../pull-yahoo.js');
const { fixture, NOW } = require('./stale-quarter-reload.test.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'pull-yahoo.js'), 'utf8');
const dates = ['2025-12-31', '2024-12-31', '2023-12-31', '2022-12-31'];   // latest first
const period = (end, basis = 'yahoo-statement', fetchedAt = '2026-12-05T03:00:00.000Z') =>
  ({ end, duration: '12M', currency: 'USD', unit: 'currency', basis, fetchedAt });
// FTS rows come oldest first.
const finRows = (shares) => dates.slice().reverse().map((date, i) => ({ date, totalRevenue: 100 + i, ...(shares ? shares[i] : {}) }));
const bsRows = () => dates.slice().reverse().map((date, i) => ({ date, ordinarySharesNumber: 200 + i }));
const periods = (ends = dates) => ({ income: ends.map(e => period(e)), balance: ends.map(e => ({ ...period(e), duration: 'instant' })) });
const storedSnapshot = (values, basis = 'diluted-average-shares', ends = dates) => ({
  annual: { annualShares: values, annualSharesEnds: ends },
  meta: { statementPeriods: { annualShares: ends.map(e => ({ ...period(e, basis, '2026-12-04T03:00:00.000Z'), unit: 'shares' })) } },
});

// The Tag 219 mapping as it stood before 05.12.2026 (copied), the reference for "behaviour unchanged".
const _ftsValue = (row, ...keys) => { for (const k of keys) if (row && row[k] != null) return row[k]; return null; };
function legacy(annualFin, annualBs, p) {
  const { ftsAnnualShares, ftsAnnualSharesBasic } = _mapFTSAnnualShares(annualFin, annualBs);
  const fromIncome = (annualFin || []).some(r => _ftsValue(r, 'dilutedAverageShares', 'basicAverageShares') != null);
  const rows = (fromIncome ? annualFin : annualBs).slice().reverse();
  return { ftsAnnualShares, ftsAnnualSharesBasic, sharesPeriods: (fromIncome ? p.income : p.balance).map((x, i) => ({
    ...x, unit: 'shares', basis: fromIncome
      ? _ftsValue(rows[i], 'dilutedAverageShares') != null ? 'diluted-average-shares'
        : _ftsValue(rows[i], 'basicAverageShares') != null ? 'basic-average-shares' : 'shares-basis-unavailable'
      : 'outstanding-shares' })) };
}

let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log('PASS ' + name); }

// The shard manifest as pull-yahoo.js writes it to disk (what merge-shard-manifests.js reads in CI).
const shardManifest = f => JSON.parse(f.files.get(path.resolve(f.out, '_manifest.json')));

async function outagePull(pullSource = source) {
  const avg = finRows(); for (const r of avg) r.dilutedAverageShares = 100;
  const bs = bsRows();
  const first = fixture({ annualResponses: { financials: avg, 'cash-flow': finRows(), 'balance-sheet': bs } });
  await first.run(); const s = first.stored('OLD');
  s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
  const next = fixture({ snapshots: [s], annualResponses: { financials: finRows(), 'cash-flow': finRows(), 'balance-sheet': bs },
    manual: ['OLD'], now: NOW + 86400000, pullSource });
  // CI restores snapshots but no FTS cache: the snapshot is the only stored source.
  next.files.delete(path.join(__dirname, '..', 'fundamentals-cache/OLD.json'));
  const m = await next.run(); assert.equal(m.results[0].status, 'ok');
  return { m, out: next.stored('OLD'), logs: next.logs, shard: shardManifest(next) };
}

// Outage pull with a stored snapshot whose period ends may differ from the answer's.
async function shiftedPull(storedYearShift, pullSource = source) {
  const shifted = dates.map(d => String(Number(d.slice(0, 4)) - storedYearShift) + d.slice(4));
  const avg = shifted.slice().reverse().map((date, i) => ({ date, totalRevenue: 100 + i, dilutedAverageShares: 100 }));
  const bsOld = shifted.slice().reverse().map((date, i) => ({ date, ordinarySharesNumber: 200 + i }));
  const first = fixture({ annualResponses: { financials: avg, 'cash-flow': avg.map(r => ({ date: r.date, operatingCashFlow: 1 })), 'balance-sheet': bsOld } });
  await first.run(); const s = first.stored('OLD');
  s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
  const bs = bsRows(); for (const r of bs) r.periodType = '12M';
  delete bs[1].ordinarySharesNumber;   // a balance-sheet hole (2023) stays a hole
  const next = fixture({ snapshots: [s], annualResponses: { financials: finRows(), 'cash-flow': finRows(), 'balance-sheet': bs },
    manual: ['OLD'], now: NOW + 86400000, pullSource });
  next.files.delete(path.join(__dirname, '..', 'fundamentals-cache/OLD.json'));
  const m = await next.run();
  return { m, s, out: next.stored('OLD'), logs: next.logs, shard: shardManifest(next), cache: next.files.get(path.join(__dirname, '..', 'fundamentals-cache/OLD.json')) };
}

(async () => {
  const strip = ({ carried, blocked, noAverage, ...rest }) => rest;
  await check('outage: stored averages kept per period end, no balance-sheet fallback', () => {
    const r = _resolveFTSAnnualShares(finRows(), bsRows(), periods(), _storedAverageShares(storedSnapshot([40, 30, 20, 10]), null));
    assert.deepEqual(r.ftsAnnualShares, [40, 30, 20, 10]);
    assert.equal(r.carried, 4); assert.equal(r.noAverage, true);
    assert.deepEqual(r.sharesPeriods.map(p => p.basis), Array(4).fill('diluted-average-shares'));
    assert.deepEqual(r.sharesPeriods.map(p => p.carriedForward), Array(4).fill('snapshot'));
    assert.deepEqual(r.sharesPeriods.map(p => p.end), dates);
    assert.equal(r.sharesPeriods[0].fetchedAt, '2026-12-04T03:00:00.000Z', 'carried cell keeps its stored fetch time');
  });
  await check('no average history (none, or outstanding-share basis): Tag 219 mapping unchanged', () => {
    for (const stored of [new Map(), _storedAverageShares(storedSnapshot([1, 2, 3, 4], 'outstanding-shares'), null), undefined]) {
      const r = _resolveFTSAnnualShares(finRows(), bsRows(), periods(), stored);
      assert.equal(r.carried, 0); assert.equal(r.noAverage, true);
      assert.deepEqual(strip(r), legacy(finRows(), bsRows(), periods()));
      assert.deepEqual(r.ftsAnnualShares, [203, 202, 201, 200]);
    }
  });
  await check('a year without stored average is never invented', () => {
    const newer = ['2026-12-31', ...dates.slice(0, 3)];
    const fin = newer.slice().reverse().map((date, i) => ({ date, totalRevenue: 1 + i }));
    const r = _resolveFTSAnnualShares(fin, bsRows(), periods(newer), _storedAverageShares(storedSnapshot([40, 30, 20, 10]), null));
    assert.deepEqual(r.ftsAnnualShares, [null, 40, 30, 20]);
    assert.equal(r.sharesPeriods[0].basis, 'shares-basis-unavailable');
    assert.equal(r.sharesPeriods[0].carriedForward, undefined);
    assert.equal(r.carried, 3);
  });
  await check('an answer with any average is never touched (normal days byte-identical, split-safe)', () => {
    const stored = _storedAverageShares(storedSnapshot([40, 30, 20, 10]), null);
    for (const fin of [
      finRows([{}, {}, {}, { dilutedAverageShares: 80 }]),          // partial, disagreeing (split)
      finRows([{}, {}, {}, { dilutedAverageShares: 40 }]),          // partial, agreeing: hole stays a hole
      finRows([{ dilutedAverageShares: 9 }, { basicAverageShares: 8 }, { dilutedAverageShares: 7 }, { dilutedAverageShares: 6 }]),
    ]) {
      const r = _resolveFTSAnnualShares(fin, bsRows(), periods(), stored);
      assert.equal(r.carried, 0); assert.equal(r.noAverage, false);
      assert.equal(JSON.stringify(strip(r)), JSON.stringify(legacy(fin, bsRows(), periods())));
    }
  });
  await check('only the snapshot is a source; object cells, gaps and non-average bases stay out', () => {
    const snap = storedSnapshot([40, { value: 30, financialCorrection: {} }, null], 'diluted-average-shares', dates.slice(0, 3));
    const m = _storedAverageShares(snap, { ftsAnnualShares: [41, 31, 21, 11], ftsPeriods: { shares: dates.map(e => ({ ...period(e, 'basic-average-shares'), unit: 'shares' })) } });
    assert.deepEqual([...m.keys()], [dates[0]]);
    assert.equal(m.get(dates[0]).value, 40);
    assert.equal(_storedAverageShares(null).size, 0, 'no snapshot, no stored source (the FTS cache is never read)');
  });
  await check('a stored average of another period length is a marked gap, never relabelled', () => {
    const p6 = periods(); for (const p of p6.income) p.duration = '6M';
    const r = _resolveFTSAnnualShares(finRows(), bsRows(), p6, _storedAverageShares(storedSnapshot([40, 30, 20, 10]), null));
    assert.deepEqual(r.ftsAnnualShares, [null, null, null, null]);
    assert.equal(r.carried, 0); assert.equal(r.blocked, 4);
    assert(r.sharesPeriods.every(p => p.basis === 'shares-basis-unavailable' && p.carryBlocked === 'period-duration-mismatch'));
    const noDuration = periods(); delete noDuration.income[1].duration;
    const r2 = _resolveFTSAnnualShares(finRows(), bsRows(), noDuration, _storedAverageShares(storedSnapshot([40, 30, 20, 10]), null));
    assert.deepEqual(r2.ftsAnnualShares, [40, null, 20, 10], 'missing duration evidence blocks that year');
    assert.equal(r2.blocked, 1);
  });
  await check('pullAll: outage keeps snapshot averages end to end and counts the ticker', async () => {
    const { m, out, logs } = await outagePull();
    assert.deepEqual(out.annual.annualShares, [100, 100, 100, 100]);
    assert.deepEqual(out.meta.statementPeriods.annualShares.map(p => p.basis), Array(4).fill('diluted-average-shares'));
    assert.deepEqual(out.meta.statementPeriods.annualShares.map(p => p.carriedForward), Array(4).fill('snapshot'));
    assert.equal(m._silentErrors.sharesAverageCarried, 1);
    assert.equal(m._silentErrors.sharesBalanceFallback, 0);
    assert(logs.some(l => l.includes('tickers kept the stored average share count') && l.includes('OLD')));
    assert(logs.some(l => l.includes('sharesAverageCarried=1 sharesBalanceFallback=0')));
  });
  await check('pullAll: without average history the balance-sheet fallback stays and is not counted', async () => {
    const first = fixture({ annualResponses: { financials: finRows(), 'cash-flow': finRows(), 'balance-sheet': bsRows() } });
    await first.run(); const s = first.stored('OLD');
    assert.deepEqual(s.meta.statementPeriods.annualShares.map(p => p.basis), Array(4).fill('outstanding-shares'));
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const bs = bsRows(); for (const r of bs) r.ordinarySharesNumber += 1000;
    const next = fixture({ snapshots: [s], annualResponses: { financials: finRows(), 'cash-flow': finRows(), 'balance-sheet': bs },
      manual: ['OLD'], now: NOW + 86400000 });
    next.files.delete(path.join(__dirname, '..', 'fundamentals-cache/OLD.json'));
    const m = await next.run();
    assert.deepEqual(next.stored('OLD').annual.annualShares, [1203, 1202, 1201, 1200]);
    assert.equal(m._silentErrors.sharesAverageCarried, 0);
    assert.equal(m._silentErrors.sharesBalanceFallback, 0);
  });
  await check('pullAll: no matching stored period end blocks the carry; balance-sheet fallback counted and loud', async () => {
    const { m, s, out, logs } = await shiftedPull(5);
    assert(s.meta.statementPeriods.annualShares.every(p => p.basis === 'diluted-average-shares'));
    assert.deepEqual(out.annual.annualShares, [203, 202, null, 200], 'balance-sheet hole stays a hole');
    assert(out.meta.statementPeriods.annualShares.every(p => p.basis === 'outstanding-shares'));
    assert.equal(m._silentErrors.sharesAverageCarried, 0);
    assert.equal(m._silentErrors.sharesBalanceFallback, 1);
    assert(logs.some(l => l.includes('fell back to balance-sheet period-end counts') && l.includes('OLD')));
  });
  await check('canary: shares warn until 2027-01-05 (owner named), hard ALARM afterwards, finite always ok', () => {
    const { sharesCheck, SHARES_OUTAGE_WARN_UNTIL, SHARES_OUTAGE_OWNER, berlinDay } = require('./yahoo-schema-canary.js');
    assert.equal(SHARES_OUTAGE_WARN_UNTIL, '2027-01-05'); assert.equal(SHARES_OUTAGE_OWNER, 'screener-master');
    assert.equal(sharesCheck('NVDA', 24e9, '2027-02-01').level, 'ok');
    for (const day of ['2026-12-05', '2026-12-22', '2027-01-05']) {
      const w = sharesCheck('NVDA', null, day);
      assert.equal(w.level, 'warn'); assert.match(w.message, /until 2027-01-05 \(owner screener-master\)/);
    }
    const f = sharesCheck('TSM', null, '2027-01-06');
    assert.equal(f.level, 'fail'); assert.match(f.message, /^ALARM an Karl: TSM\.FTS\.financials\.shares/);
    // Berlin calendar day, not UTC: 23:30 UTC on the 5th is already the 6th in Berlin.
    assert.equal(berlinDay(new Date('2027-01-05T23:30:00Z')), '2027-01-06');
    assert.equal(sharesCheck('NVDA', null, berlinDay(new Date('2027-01-05T23:30:00Z'))).level, 'fail');
  });
  // Codex review 05.12.2026 (P2-1): three pulls around a 3:2 split; an older FTS cache must never
  // top up the post-split snapshot with a pre-split year.
  const splitResponse = (ends, avg, sparse = false) => ({
    financials: ends.slice().reverse().map((date, i) => ({ date, totalRevenue: Number(date.slice(0, 4)) - 1900,
      ...(sparse ? {} : { grossProfit: 30 }), ...(avg ? { dilutedAverageShares: avg[ends.length - 1 - i] } : {}) })),
    'cash-flow': ends.slice().reverse().map(date => ({ date, operatingCashFlow: 10, freeCashFlow: 8 })),
    'balance-sheet': ends.slice().reverse().map(date => ({ date, currentAssets: 5, totalAssets: 50, ordinarySharesNumber: 150 })),
  });
  async function splitSequence(pullSource = source) {
    const cp = path.join(__dirname, '..', 'fundamentals-cache/OLD.json'), three = dates.slice(0, 3);
    const run = async (snapshots, cache, annualResponses, now) => {
      const f = fixture({ ...(snapshots ? { snapshots } : {}), annualResponses, manual: ['OLD'], now, env: { STALE_QUARTER_RELOAD: '' }, pullSource });
      if (cache) f.files.set(cp, cache); else f.files.delete(cp);
      const m = await f.run(); assert.equal(m.results[0].status, 'ok');
      return { m, snap: f.stored('OLD'), cache: f.files.get(cp) };
    };
    const first = await run(null, null, splitResponse(three, [110, 100, 90]), NOW);
    const middle = await run([first.snap], first.cache, splitResponse(three.slice(0, 2), [165, 150], true), NOW + 29 * 86400000);
    assert.deepEqual(middle.snap.annual.annualShares, [165, 150]);
    assert.deepEqual(JSON.parse(middle.cache).payload.ftsAnnualShares, [110, 100, 90], 'precondition: the pre-split cache survives');
    return run([middle.snap], middle.cache, splitResponse(three, null), NOW + 30 * 86400000);
  }
  await check('pullAll: 3:2 split, then outage: no pre-split cache year is mixed in (P2-1)', async () => {
    const { m, snap } = await splitSequence();
    assert.deepEqual(snap.annual.annualShares, [165, 150, null]);
    assert.deepEqual(snap.meta.statementPeriods.annualShares.map(p => p.carriedForward || null), ['snapshot', 'snapshot', null]);
    assert.equal(m._silentErrors.sharesAverageCarried, 1);
    const { shareGrowthRate } = require('../src/scoring/lamps.js');
    assert(Math.abs(shareGrowthRate(snap) - 0.1) < 1e-12, 'growth on one share basis (10 %, not 38 %)');
  });
  await check('break-once (P2-1): with the cache as a top-up source the split sequence goes red', async () => {
    const def = 'function _storedAverageShares(snapshot) {\n  const out = new Map();';
    assert.equal(source.split(def).length, 2, 'anchor must hit the definition');
    const broken = source.replace(def, def).replace('  return out;\n}\n\n/** Annual share series',
      "  const c = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'fundamentals-cache', safeSnapshotFilename(snapshot.meta.ticker)), 'utf8')).payload; } catch { return null; } })();\n" +
      "  (c?.ftsAnnualShares || []).forEach((v, i) => { const p = c.ftsPeriods?.shares?.[i]; if (typeof v === 'number' && p?.end && !out.has(p.end)) out.set(p.end, { value: v, period: p }); });\n" +
      '  return out;\n}\n\n/** Annual share series');
    assert.notEqual(broken, source, 'break must apply');
    await assert.rejects(async () => {
      const { snap } = await splitSequence(broken);
      assert.deepEqual(snap.annual.annualShares, [165, 150, null]);
    }, /Expected values to be strictly deep-equal/);
  });
  async function durationChange(pullSource = source) {
    const avg = finRows(); for (const r of avg) r.dilutedAverageShares = 100;
    const first = fixture({ annualResponses: { financials: avg, 'cash-flow': finRows(), 'balance-sheet': bsRows() } });
    await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const fin6 = finRows(); for (const r of fin6) r.periodType = '6M';
    const next = fixture({ snapshots: [s], annualResponses: { financials: fin6, 'cash-flow': finRows(), 'balance-sheet': bsRows() },
      manual: ['OLD'], now: NOW + 86400000, pullSource });
    next.files.delete(path.join(__dirname, '..', 'fundamentals-cache/OLD.json'));
    const m = await next.run(); const out = next.stored('OLD');
    return { m, out, logs: next.logs, cache: next.files.get(path.join(__dirname, '..', 'fundamentals-cache/OLD.json')) };
  }
  await check('pullAll: a 12M stored average never comes out as a 6M average (P2-2)', async () => {
    const { m, out, logs } = await durationChange();
    assert(!(out.annual.annualShares || []).some(v => v != null), 'no share value under a 6M label');
    assert(out.meta.statementPeriods.annualShares.every(p => p.duration === '6M' && p.basis === 'shares-basis-unavailable' && p.carryBlocked === 'period-duration-mismatch'));
    assert.equal(m._silentErrors.sharesCarryBlocked, 1);
    assert.equal(m._silentErrors.sharesAverageCarried, 0);
    assert(logs.some(l => l.includes('kept as marked gaps (carryBlocked)') && l.includes('OLD')));
  });
  await check('break-once (P2-2): without the period-length check the 12M average is relabelled and the watcher goes red', async () => {
    const line = "const sameDuration = (s, p) => typeof p.duration === 'string' && p.duration === s.period.duration;";
    assert.equal(source.split(line).length, 2, 'anchor must hit the whole line');
    const broken = source.replace(line, 'const sameDuration = () => true;');
    const { out } = await durationChange(broken);
    assert(out.annual.annualShares.some(v => v != null), 'broken source relabels the stored 12M value');
  });
  await check('break-once: without the stored-average source the watcher goes red', async () => {
    const call = '_storedAverageShares(_parsedSnapshot)';
    assert.equal(source.split(call).length, 2, 'anchor must hit the one production call site');
    const broken = source.replace(call, 'new Map()');
    await assert.rejects(async () => {
      const { out } = await outagePull(broken);
      assert.deepEqual(out.annual.annualShares, [100, 100, 100, 100]);
    }, /Expected values to be strictly deep-equal/);
  });
  // Opus review of #172 (P3-4): count only tickers whose snapshot was accepted and written.
  async function smallCapOutagePull(pullSource = source) {
    const avg = finRows(); for (const r of avg) r.dilutedAverageShares = 100;
    const first = fixture({ annualResponses: { financials: avg, 'cash-flow': finRows(), 'balance-sheet': bsRows() } });
    await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const next = fixture({ snapshots: [s], annualResponses: { financials: finRows(), 'cash-flow': finRows(), 'balance-sheet': bsRows() },
      manual: ['OLD'], now: NOW + 86400000, pullSource, summaryMarketCap: 1e6, quoteMarketCap: 1e6 });
    next.files.delete(path.join(__dirname, '..', 'fundamentals-cache/OLD.json'));
    const m = await next.run();
    return m;
  }
  await check('pullAll: a ticker dropped by the market-cap filter is not counted as carried (P3-4)', async () => {
    const m = await smallCapOutagePull();
    assert.equal(m.results[0].status, 'skipped-mcap');
    assert.deepEqual([m._silentErrors.sharesAverageCarried, m._silentErrors.sharesBalanceFallback, m._silentErrors.sharesCarryBlocked], [0, 0, 0]);
  });
  await check('break-once (P3-4): counting before the snapshot is accepted goes red', async () => {
    const anchor = '        pendingSharesTally = {';
    assert.equal(source.split(anchor).length, 2, 'anchor must hit the one staging site');
    const broken = source.replace(anchor, '        _sharesAverageCarriedTickers.add(stock.ticker);\n' + anchor);
    await assert.rejects(async () => {
      const m = await smallCapOutagePull(broken);
      assert.equal(m._silentErrors.sharesAverageCarried, 0);
    }, /Expected values to be strictly equal/);
  });
  await check('day-2 case (documented): a firm that fell back to the balance sheet on day 1 is not counted on day 2', async () => {
    const day1 = await shiftedPull(5);
    assert.equal(day1.m._silentErrors.sharesBalanceFallback, 1);
    const bs = bsRows(); for (const r of bs) r.periodType = '12M';
    const next = fixture({ snapshots: [day1.out], annualResponses: { financials: finRows(), 'cash-flow': finRows(), 'balance-sheet': bs },
      manual: ['OLD'], now: NOW + 2 * 86400000 });
    next.files.delete(path.join(__dirname, '..', 'fundamentals-cache/OLD.json'));
    const m = await next.run();
    assert.equal(m.results[0].status, 'ok');
    assert.deepEqual([m._silentErrors.sharesAverageCarried, m._silentErrors.sharesBalanceFallback, m._silentErrors.sharesCarryBlocked], [0, 0, 0]);
  });
  // Opus review of #172 (P3-5): a carried series must not enter the local FTS cache.
  const cacheKey = path.resolve(__dirname, '..', 'fundamentals-cache/OLD.json');
  async function cacheAfter(outage, pullSource = source) {
    const avg = finRows(); for (const r of avg) r.dilutedAverageShares = 100;
    const first = fixture({ annualResponses: { financials: avg, 'cash-flow': finRows(), 'balance-sheet': bsRows() } });
    await first.run(); const s = first.stored('OLD');
    s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const next = fixture({ snapshots: [s], annualResponses: { financials: outage ? finRows() : avg, 'cash-flow': finRows(), 'balance-sheet': bsRows() },
      manual: ['OLD'], now: NOW + 86400000, pullSource });
    next.files.delete(cacheKey);
    const m = await next.run(); assert.equal(m.results[0].status, 'ok');
    return { m, cache: next.files.get(cacheKey) };
  }
  await check('pullAll: a carried outage series is not written to the local FTS cache; a normal day still is (P3-5)', async () => {
    const out = await cacheAfter(true);
    assert.equal(out.m._silentErrors.sharesAverageCarried, 1);
    assert.equal(out.cache, undefined, 'no cache entry with carried values');
    const normal = await cacheAfter(false);
    assert.equal(normal.m._silentErrors.sharesAverageCarried, 0);
    assert.deepEqual(JSON.parse(normal.cache).payload.ftsAnnualShares, [100, 100, 100, 100], 'positive control: normal day writes the cache');
  });
  await check('break-once (P3-5): staging the cache for a carried series goes red', async () => {
    const anchor = ' && !sharesOutageSeries) pendingFTSCache =';
    assert.equal(source.split(anchor).length, 2, 'anchor must hit the one cache-staging site');
    const broken = source.replace(anchor, ') pendingFTSCache =');
    await assert.rejects(async () => {
      const out = await cacheAfter(true, broken);
      assert.equal(out.cache, undefined);
    }, /Expected values to be strictly equal/);
  });
  // Review of #178 (P3): blocked and balance-sheet-fallback series must skip the local FTS cache too.
  await check('pullAll: a blocked (carryBlocked) series is not written to the local FTS cache (P3-5b)', async () => {
    const { m, cache } = await durationChange();
    assert.equal(m._silentErrors.sharesCarryBlocked, 1);
    assert.equal(cache, undefined, 'no cache entry for a blocked series');
  });
  await check('pullAll: a balance-sheet-fallback series is not written to the local FTS cache (P3-5b)', async () => {
    const { m, cache } = await shiftedPull(5);
    assert.equal(m._silentErrors.sharesBalanceFallback, 1);
    assert.equal(cache, undefined, 'no cache entry for a fallback series');
  });
  await check('break-once (P3-5b): the old carried-only condition lets blocked and fallback series into the cache', async () => {
    const anchor = 'const sharesOutageSeries = pendingSharesTally.carried || pendingSharesTally.blocked || pendingSharesTally.balanceFallback;';
    assert.equal(source.split(anchor).length, 2, 'anchor must hit the one definition');
    const broken = source.replace(anchor, 'const sharesOutageSeries = pendingSharesTally.carried;');
    await assert.rejects(async () => assert.equal((await durationChange(broken)).cache, undefined), /Expected values to be strictly equal/);
    await assert.rejects(async () => assert.equal((await shiftedPull(5, broken)).cache, undefined), /Expected values to be strictly equal/);
  });
  // Review of #178 (P3): a ticker processed twice in one run (retry) counts once per counter. kind picks the counter:
  // carried (outage, stored averages kept), blocked (stored 12M average vs a 6M answer), fallback (balance-sheet counts).
  async function twicePull(pullSource = source, kind = 'carried') {
    let stored, annualResponses;
    if (kind === 'fallback') {
      const shifted = dates.map(d => String(Number(d.slice(0, 4)) - 5) + d.slice(4));
      const avg = shifted.slice().reverse().map((date, i) => ({ date, totalRevenue: 100 + i, dilutedAverageShares: 100 }));
      const bsOld = shifted.slice().reverse().map((date, i) => ({ date, ordinarySharesNumber: 200 + i }));
      const first = fixture({ annualResponses: { financials: avg, 'cash-flow': avg.map(r => ({ date: r.date, operatingCashFlow: 1 })), 'balance-sheet': bsOld } });
      await first.run(); stored = first.stored('OLD');
      const bs = bsRows(); for (const r of bs) r.periodType = '12M';
      delete bs[1].ordinarySharesNumber;
      annualResponses = { financials: finRows(), 'cash-flow': finRows(), 'balance-sheet': bs };
    } else {
      const avg = finRows(); for (const r of avg) r.dilutedAverageShares = 100;
      const first = fixture({ annualResponses: { financials: avg, 'cash-flow': finRows(), 'balance-sheet': bsRows() } });
      await first.run(); stored = first.stored('OLD');
      const fin = finRows(); if (kind === 'blocked') for (const r of fin) r.periodType = '6M';
      annualResponses = { financials: fin, 'cash-flow': finRows(), 'balance-sheet': bsRows() };
    }
    stored.meta.fundamentalsTimeseriesFetchedAt = stored.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
    const next = fixture({ snapshots: [stored], annualResponses, manual: ['OLD'], now: NOW + 86400000, pullSource });
    next.files.delete(path.join(__dirname, '..', 'fundamentals-cache/OLD.json'));
    const row = { ticker: 'OLD', yahoo_symbol: 'OLD', name: 'OLD' };
    const m = await next.Y.pullAll({ stocks: [row, row], _pullShard: null, _meta: { version: 'b6-fixture' } }, next.out, 0);
    return { m, logs: next.logs };
  }
  const counters = m => [m._silentErrors.sharesAverageCarried, m._silentErrors.sharesBalanceFallback, m._silentErrors.sharesCarryBlocked];
  for (const [kind, expected, set] of [['carried', [1, 0, 0], '_sharesAverageCarriedTickers'], ['fallback', [0, 1, 0], '_sharesBalanceFallbackTickers'], ['blocked', [0, 0, 1], '_sharesCarryBlockedTickers']]) {
    await check('pullAll: the same ticker pulled twice counts once per counter, ' + kind + ' (P3-6)', async () => {
      const { m, logs } = await twicePull(source, kind);
      assert.equal(m.results.length, 2, 'precondition: both rows were processed');
      assert.deepEqual(counters(m), expected);
      if (kind === 'carried') assert(logs.some(l => l.includes('sharesAverageCarried=1 ')));
    });
    // A retry does not recount a blocked or fallback series (the first visit already wrote the marked snapshot), so only the
    // carried counter can double on a retry; for the other two the break is the lost counter: the test must see each of the three.
    await check('break-once (P3-6): without the ' + kind + ' counter the watcher goes red', async () => {
      const anchor = set + '.add(stock.ticker)';
      assert.equal(source.split(anchor).length, 2, 'anchor must hit the one counting site');
      const broken = source.replace(anchor, 'void 0');
      await assert.rejects(async () => assert.deepEqual(counters((await twicePull(broken, kind)).m), expected), /Expected values to be strictly deep-equal/);
    });
  }
  await check('break-once (P3-6): counting carried with a per-visit key instead of a Set goes red', async () => {
    const anchor = '_sharesAverageCarriedTickers.add(stock.ticker)';
    const broken = source.replace(anchor, '(_sharesAverageCarriedTickers.add(stock.ticker + "#" + _sharesAverageCarriedTickers.size))');
    await assert.rejects(async () => assert.deepEqual(counters((await twicePull(broken, 'carried')).m), [1, 0, 0]), /Expected values to be strictly deep-equal/);
  });
  // Opus review of #172 (P3-2): the shard counters reach the merged manifest (real shard manifest from pullAll).
  await check('merge-shard-manifests sums the three share counters; older shards without them add 0 (P3-2)', async () => {
    const carried = (await outagePull()).shard;
    const fallback = (await shiftedPull(5)).shard;
    assert.equal(carried._silentErrors.sharesAverageCarried, 1);
    const { mergeManifests } = require('../scripts/merge-shard-manifests.js');
    const old = { ...carried }; delete old._silentErrors;
    const merged = mergeManifests([carried, carried, fallback, old], 4, 4);
    assert.equal(merged.n_shards_valid, 4, 'real pullAll manifests are valid shards');
    const { sharesAverageCarried, sharesBalanceFallback, sharesCarryBlocked } = merged._silentErrors;   // revenue outage counters sit beside them
    assert.deepEqual({ sharesAverageCarried, sharesBalanceFallback, sharesCarryBlocked }, { sharesAverageCarried: 2, sharesBalanceFallback: 1, sharesCarryBlocked: 0 });
  });
  await check('break-once (P3-2): a merge script that drops the counters goes red', async () => {
    const scriptPath = path.join(__dirname, '..', 'scripts', 'merge-shard-manifests.js');
    const mergeSource = fs.readFileSync(scriptPath, 'utf8');
    const anchor = "    _silentErrors: Object.fromEntries(SILENT_ERROR_COUNTERS.map(key => [key, sum(key, '_silentErrors')])),\n";
    assert.equal(mergeSource.split(anchor).length, 2, 'anchor must hit the whole line');
    const Module = require('module'), broken = new Module(scriptPath, module);
    broken.filename = scriptPath; broken.paths = Module._nodeModulePaths(path.dirname(scriptPath));
    broken._compile(mergeSource.replace(anchor, ''), scriptPath);
    const carried = (await outagePull()).shard;
    await assert.rejects(async () => {
      assert.equal(broken.exports.mergeManifests([carried], 1, 1)._silentErrors.sharesAverageCarried, 1);
    }, /TypeError|Cannot read/);
  });
  console.log(`\nFTS shares outage carry: ${passed} PASS`);
})().catch(e => { console.error('FAIL', e && e.stack || e); process.exit(1); });
