'use strict';
/**
 * Before/after for the Yahoo average-share outage of 05.12.2026 (docs/yahoo-shares-outage-vorher-nachher-2026-12-05.md).
 *
 *   node --max-old-space-size=8192 scripts/yahoo-shares-outage-before-after.js <snapshot dir> [out.json]
 *
 * For every real snapshot whose annualShares carry an average basis, the FTS answer is rebuilt from the
 * snapshot itself (one income row per stored period end, average field per stored basis, balance rows with
 * an outstanding count) and fed through the production resolver twice:
 *   without outage  - rows keep their averages (must reproduce the stored series exactly),
 *   with outage     - rows lose every average; stored = the snapshot (the FTS cache is never a source).
 * The rebuilt answer labels income periods 12M (as pull-yahoo does for annual rows); a stored average with
 * another or missing period length is therefore blocked (marked gap), and counted as blockedYears.
 * The outage series replaces annual.annualShares/annualSharesEnds and meta.statementPeriods.annualShares,
 * then the hypergrowth, quality and small-cap boards (lamp B included) are scored on both universes (same data day, same calibration
 * run, same firm list) and compared per ticker and per ranked row. Old code (Tag 219 mapping) is counted
 * on the series level only: real period-end counts are not stored in the snapshot. A third universe is a
 * sensitivity probe for the comparator, not a forecast: old code with meta.sharesOutstanding standing in
 * for every balance-sheet year.
 */
const fs = require('fs');
const path = require('path');
const { _resolveFTSAnnualShares, _storedAverageShares, _mapFTSAnnualShares } = require('../pull-yahoo.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { isMetadataSnapshot } = require('../lib/snapshot-fs.js');
const { scoreUniverse, produceRankings } = require('../src/scoring/score.js');
const formulas = require('../src/scoring/formulas/index.js');
const { qualityRoute } = require('../src/scoring/quality-route.js');
const qcFormulas = require('../src/scoring/formulas/quality/index.js');
const { shareGrowthRate } = require('../src/scoring/lamps.js');
const { scoreSmallcapUniverse, loadSmallcapReference, lampeBNachruesten } = require('../src/scoring/run-screener.js');
const smallcapReference = loadSmallcapReference();

const dir = process.argv[2];
if (!dir || !fs.existsSync(dir)) { console.error('usage: <snapshot dir> [out.json]'); process.exit(2); }
const AVERAGE = new Set(['diluted-average-shares', 'basic-average-shares']);
const files = fs.readdirSync(dir).filter(f => f.endsWith('.json') && !isMetadataSnapshot(f)).sort();

function rebuild(s, outage, outstanding = 1) {
  const sp = s.meta.statementPeriods.annualShares;
  const latestFirst = s.annual.annualShares.map((v, i) => {
    const p = sp[i] || {};
    const row = { date: p.end || null, totalRevenue: 1 };
    if (!outage && typeof v === 'number') row[p.basis === 'basic-average-shares' ? 'basicAverageShares' : 'dilutedAverageShares'] = v;
    return row;
  });
  const periodOf = (p, duration) => ({ end: (p && p.end) || null, duration, currency: (p && p.currency) || 'USD',
    unit: 'currency', basis: 'yahoo-statement', fetchedAt: '2026-12-05T10:40:00.000Z' });
  return {
    annualFin: latestFirst.slice().reverse(),
    annualBs: latestFirst.map(r => ({ date: r.date, ordinarySharesNumber: outstanding })).reverse(),
    periods: { income: sp.map(p => periodOf(p, '12M')), balance: sp.map(p => periodOf(p, 'instant')) },
  };
}

const series = { files: files.length, averageBasis: 0, reproduced: 0, notReproduced: [], newChangedValues: 0, newChangedTickers: [],
  newChangedEnds: 0, carriedYears: 0, blockedYears: 0, blockedTickers: [], storedDurations: {}, legacySwitchedTickers: 0 };
const replaced = new Map(), probe = new Map();
for (const f of files) {
  const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const a = s.annual && s.annual.annualShares, sp = s.meta && s.meta.statementPeriods && s.meta.statementPeriods.annualShares;
  if (!Array.isArray(a) || !Array.isArray(sp) || sp.length !== a.length || !sp.some(p => p && AVERAGE.has(p.basis))) continue;
  series.averageBasis++;
  const stored = _storedAverageShares(s);
  for (const p of sp) if (p && AVERAGE.has(p.basis)) series.storedDurations[p.duration ?? 'missing'] = (series.storedDurations[p.duration ?? 'missing'] || 0) + 1;
  const before = rebuild(s, false), during = rebuild(s, true);
  const noOutage = _resolveFTSAnnualShares(before.annualFin, before.annualBs, before.periods, stored);
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  if (same(noOutage.ftsAnnualShares, a.map(v => (typeof v === 'number' ? v : null)))) series.reproduced++;
  else series.notReproduced.push(s.meta.ticker);
  const outage = _resolveFTSAnnualShares(during.annualFin, during.annualBs, during.periods, stored);
  series.carriedYears += outage.carried; series.blockedYears += outage.blocked;
  if (outage.blocked) series.blockedTickers.push(s.meta.ticker);
  const changed = outage.ftsAnnualShares.filter((v, i) => v !== noOutage.ftsAnnualShares[i]).length;
  const endsChanged = outage.sharesPeriods.filter((p, i) => p.end !== (sp[i] && sp[i].end)).length;
  series.newChangedValues += changed; series.newChangedEnds += endsChanged;
  if (changed || endsChanged) series.newChangedTickers.push(s.meta.ticker);
  const legacy = _mapFTSAnnualShares(during.annualFin, during.annualBs).ftsAnnualShares;
  if (!same(legacy, noOutage.ftsAnnualShares)) series.legacySwitchedTickers++;
  const so = s.meta.sharesOutstanding && (s.meta.sharesOutstanding.value ?? s.meta.sharesOutstanding);
  const old = rebuild(s, true, Number.isFinite(so) ? so : null);
  const oldMap = _mapFTSAnnualShares(old.annualFin, old.annualBs).ftsAnnualShares;
  probe.set(f, { annualShares: oldMap, ends: old.periods.balance.map(p => p.end),
    periods: old.periods.balance.map(p => ({ ...p, unit: 'shares', basis: 'outstanding-shares' })) });
  replaced.set(f, { annualShares: outage.ftsAnnualShares, ends: outage.sharesPeriods.map(p => p.end), periods: outage.sharesPeriods });
}

function universe(map) {
  return files.map(f => {
    const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const r = map && map.get(f);
    if (r) {
      s.annual.annualShares = r.annualShares;
      s.annual.annualSharesEnds = r.ends;
      s.meta.statementPeriods.annualShares = r.periods;
    }
    return prepareSnapshot(s);
  });
}
function boards(map) {
  const u = universe(map);
  const perTicker = new Map();
  // The series reader itself (small-cap dilution lamp and findash shareDilution read this rate).
  for (const s of u) perTicker.set('shareGrowthRate:' + s.meta.ticker, JSON.stringify(shareGrowthRate(s)));
  const hg = scoreUniverse(u, formulas), qc = scoreUniverse(u, qcFormulas, { classify: qualityRoute, growthBoost: false });
  // Small-cap pass on this corpus (its fallback when snapshots-smallcap is absent), lamp B included.
  const sc = scoreSmallcapUniverse(u, smallcapReference); lampeBNachruesten(sc, u);
  for (const [name, res] of [['hg', hg], ['qc', qc], ['sc', sc]]) for (const e of res) perTicker.set(name + ':' + e.ticker, JSON.stringify(e));
  const lampB = sc.filter(e => (e.lamps || []).includes('shareCountDilution')).length;
  const scored = r => r.filter(e => e.action === 'route' && e.score !== null).length;
  const counts = { shareGrowthRate: u.length, hg: hg.length, hgScored: scored(hg), qc: qc.length, qcScored: scored(qc), sc: sc.length, scScored: scored(sc) };
  return { perTicker, lampB, counts, ranked: JSON.stringify([produceRankings(hg, { topN: 100 }), produceRankings(qc, { topN: 100 }), produceRankings(sc, { topN: 100 })]) };
}
const A = boards(null);
const C = boards(replaced);
const B = boards(probe);
const diff = X => [...A.perTicker.keys()].filter(k => A.perTicker.get(k) !== X.perTicker.get(k));
const changedRows = diff(C), probeRows = diff(B);
const byBoard = rows => rows.reduce((o, k) => { const b = k.split(':')[0]; o[b] = (o[b] || 0) + 1; return o; }, {});
const result = { series: { ...series, notReproduced: series.notReproduced.slice(0, 20), notReproducedCount: series.notReproduced.length,
  newChangedTickers: series.newChangedTickers.slice(0, 20), blockedTickerCount: series.blockedTickers.length, blockedTickers: series.blockedTickers.slice(0, 20) },
  boards: { rowsByKind: A.counts, comparedRows: A.perTicker.size, changedRows: changedRows.length, changedByBoard: byBoard(changedRows), changedExamples: changedRows.slice(0, 20),
    rankingsIdentical: A.ranked === C.ranked, lampB: { withoutOutage: A.lampB, outageNewCode: C.lampB, probe: B.lampB },
    sensitivityProbe: { changedRows: probeRows.length, changedByBoard: byBoard(probeRows), examples: probeRows.filter(k => !k.startsWith('shareGrowthRate:')).slice(0, 10), rankingsIdentical: A.ranked === B.ranked } } };
console.log(JSON.stringify(result, null, 1));
if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(result, null, 1));
