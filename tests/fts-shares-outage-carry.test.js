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
  return { m, out: next.stored('OLD'), logs: next.logs };
}

(async () => {
  await check('outage: stored averages kept per period end, no balance-sheet fallback', () => {
    const r = _resolveFTSAnnualShares(finRows(), bsRows(), periods(), _storedAverageShares(storedSnapshot([40, 30, 20, 10]), null));
    assert.deepEqual(r.ftsAnnualShares, [40, 30, 20, 10]);
    assert.equal(r.carried, 4);
    assert.deepEqual(r.sharesPeriods.map(p => p.basis), Array(4).fill('diluted-average-shares'));
    assert.deepEqual(r.sharesPeriods.map(p => p.carriedForward), Array(4).fill('snapshot'));
    assert.deepEqual(r.sharesPeriods.map(p => p.end), dates);
    assert.equal(r.sharesPeriods[0].fetchedAt, '2026-12-04T03:00:00.000Z', 'carried cell keeps its stored fetch time');
  });
  await check('no average history (none, or outstanding-share basis): Tag 219 mapping unchanged', () => {
    for (const stored of [new Map(), _storedAverageShares(storedSnapshot([1, 2, 3, 4], 'outstanding-shares'), null), undefined]) {
      const r = _resolveFTSAnnualShares(finRows(), bsRows(), periods(), stored);
      const { carried, ...rest } = r;
      assert.equal(carried, 0);
      assert.deepEqual(rest, legacy(finRows(), bsRows(), periods()));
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
  await check('a disagreeing shared year (split restatement) blocks the carry', () => {
    const fin = finRows([{}, {}, {}, { dilutedAverageShares: 80 }]);   // latest year doubled vs stored 40
    const r = _resolveFTSAnnualShares(fin, bsRows(), periods(), _storedAverageShares(storedSnapshot([40, 30, 20, 10]), null));
    const { carried, ...rest } = r;
    assert.equal(carried, 0);
    assert.deepEqual(rest, legacy(fin, bsRows(), periods()));
  });
  await check('a partial answer fills only its holes when shared years agree', () => {
    const fin = finRows([{}, {}, {}, { dilutedAverageShares: 40 }]);
    const r = _resolveFTSAnnualShares(fin, bsRows(), periods(), _storedAverageShares(storedSnapshot([40, 30, 20, 10]), null));
    assert.deepEqual(r.ftsAnnualShares, [40, 30, 20, 10]);
    assert.equal(r.carried, 3);
    assert.equal(r.sharesPeriods[0].carriedForward, undefined);
    assert.equal(r.sharesPeriods[1].carriedForward, 'snapshot');
  });
  await check('normal day with full averages is byte-identical to the Tag 219 mapping', () => {
    const fin = finRows([{ dilutedAverageShares: 9 }, { basicAverageShares: 8 }, { dilutedAverageShares: 7 }, { dilutedAverageShares: 6 }]);
    const r = _resolveFTSAnnualShares(fin, bsRows(), periods(), _storedAverageShares(storedSnapshot([1, 2, 3, 4]), null));
    const { carried, ...rest } = r;
    assert.equal(carried, 0);
    assert.equal(JSON.stringify(rest), JSON.stringify(legacy(fin, bsRows(), periods())));
  });
  await check('snapshot wins over cache; cache fills ends the snapshot lacks; object cells are ignored', () => {
    const snap = storedSnapshot([40, { value: 30, financialCorrection: {} }, null, null]);
    const cache = { ftsAnnualShares: [41, 31, 21, 11], ftsPeriods: { shares: dates.map(e => ({ ...period(e, 'basic-average-shares'), unit: 'shares' })) } };
    const m = _storedAverageShares(snap, cache);
    assert.deepEqual(dates.map(e => [m.get(e).value, m.get(e).from]), [[40, 'snapshot'], [31, 'fts-cache'], [21, 'fts-cache'], [11, 'fts-cache']]);
    assert.equal(_storedAverageShares(null, null).size, 0);
  });
  await check('pullAll: outage keeps snapshot averages end to end and counts the ticker', async () => {
    const { m, out, logs } = await outagePull();
    assert.deepEqual(out.annual.annualShares, [100, 100, 100, 100]);
    assert.deepEqual(out.meta.statementPeriods.annualShares.map(p => p.basis), Array(4).fill('diluted-average-shares'));
    assert.deepEqual(out.meta.statementPeriods.annualShares.map(p => p.carriedForward), Array(4).fill('snapshot'));
    assert.equal(m._silentErrors.sharesAverageCarried, 1);
    assert(logs.some(l => l.includes('Average shares missing in Yahoo FTS') && l.includes('OLD')));
  });
  await check('pullAll: without average history the balance-sheet fallback stays', async () => {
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
  });
  await check('break-once: without the stored-average source the watcher goes red', async () => {
    const call = '_storedAverageShares(_parsedSnapshot, cached && cached.payload)';
    assert.equal(source.split(call).length, 2, 'anchor must hit the one production call site');
    const broken = source.replace(call, 'new Map()');
    await assert.rejects(async () => {
      const { out } = await outagePull(broken);
      assert.deepEqual(out.annual.annualShares, [100, 100, 100, 100]);
    }, /Expected values to be strictly deep-equal/);
  });
  console.log(`\nFTS shares outage carry: ${passed} PASS`);
})().catch(e => { console.error('FAIL', e && e.stack || e); process.exit(1); });
