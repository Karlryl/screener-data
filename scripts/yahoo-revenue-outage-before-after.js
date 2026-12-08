'use strict';
/**
 * Before/after for the Yahoo totalRevenue outage of 08.12.2026 (docs/yahoo-revenue-outage-vorher-nachher-2026-12-08.md).
 *
 *   node scripts/yahoo-revenue-outage-before-after.js <recording.json> <snapshot dir> <sample.json> [out.json]
 *
 * recording.json: ONE live Yahoo pull of the sample, every answer saved ({calls: {'fts|T|annual|financials': {ok}}},
 * dates encoded as {__date}); both sides of the comparison read the same file. snapshot dir: the stored history
 * (snapshots of the last good run, 05.12.). sample.json: the seeded firm sample ([{ticker, file}]).
 * Before = the stored revenue of each period; after = mapFTSToAnnual / mapFTSToQuarterly of this branch on the
 * recorded answer with the stored context the pipeline builds (_storedRevenue of the same snapshot, quoteSummary
 * revenue of the same answer through mapYahooToCanonical). Counted per series: stored periods in the answer (kept /
 * changed / blocked), new periods (filled / rejected by reason / no operatingRevenue), and the largest fills with
 * their anchors. Values are native (reporting currency); "usd" is native x meta.fxRateApplied of the snapshot, for
 * ranking only. "kept" here is near-certain by construction (the bundle carries the stored value) and cannot see a
 * merge winner flip; only the pipeline replay (pullAll on the same recording) measures the board.
 */
const fs = require('fs');
const path = require('path');
const Y = require('../pull-yahoo.js');

const [recPath, dir, samplePath, outPath] = process.argv.slice(2);
if (!recPath || !dir || !samplePath) { console.error('usage: <recording.json> <snapshot dir> <sample.json> [out.json]'); process.exit(2); }
const decode = text => JSON.parse(text, (k, v) => (v && typeof v === 'object' && typeof v.__date === 'string' && Object.keys(v).length === 1) ? new Date(v.__date) : v);
const calls = JSON.parse(fs.readFileSync(recPath, 'utf8')).calls;
// The recording is keyed by the symbol pull-yahoo sent (normalizeYahooSymbol: BOLSA/A.MX -> BOLSAA.MX); a TSX class probe
// (VITL.TO -> VITL-UN.TO) is not reproduced here, such a firm counts as unanswered.
const sym = t => (calls['fts|' + t + '|annual|financials'] ? t : Y.normalizeYahooSymbol(t));
const answer = (t, type, module) => { const c = calls['fts|' + sym(t) + '|' + type + '|' + module]; return c && c.ok !== undefined ? decode(c.ok) : null; };
const qsAnswer = t => {
  const k = Object.keys(calls).find(x => x.startsWith('qs|' + sym(t) + '|'));
  const c = k && calls[k];
  return c ? (c.ok !== undefined ? decode(c.ok) : c.result !== undefined ? decode(c.result) : null) : null;   // a validator reject keeps its coerced result
};
// quoteSummary revenue by period end (native), as processOne hands it to the resolver (review r1 M2).
const qsRevenue = (cells, ends) => new Map((ends || []).map((end, i) => [end, cells && cells[i] != null && typeof cells[i] === 'object' ? cells[i].value : cells && cells[i]])
  .filter(([end, v]) => typeof end === 'string' && Number.isFinite(v)));
const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
const same = (a, b) => a === b || (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)));
// kept: carried with the stored native value; keptVendorValue: of those, a hand-table or conflict cell whose carried vendor value
// differs from the board value (the tables re-apply downstream); nullNotCarried: stored period left empty (blocked identity, or a
// marked cell without vendor value, or a period FTS did not answer); blocked / uncovered: the resolver's counts of the
// identity case and of stored periods whose row has no operatingRevenue and no conflict record (left to quoteSummary).
const newSeries = () => ({ storedInAnswer: 0, kept: 0, keptVendorValue: 0, changed: [], nullNotCarried: 0, blocked: 0, uncovered: 0, storedNotInAnswer: 0,
  newPeriods: 0, filled: 0, rejectedNoAnchor: 0, rejectedAnchorFailed: 0, rejectedQuoteSummary: 0, noOperatingRevenue: 0, normalMode: 0 });
const res = { firms: sample.length, withSnapshot: 0, answered: 0, outageFirms: 0, firmsWithFill: 0, firmsWithReject: 0,
  annual: newSeries(), quarterly: newSeries(), fills: [], rejects: [], totalRevenueRows: 0 };

for (const s of sample) {
  const file = path.join(dir, s.file);
  if (!fs.existsSync(file)) continue;
  res.withSnapshot++;
  const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
  const annualRows = answer(s.ticker, 'annual', 'financials');
  if (!annualRows) continue;
  res.answered++;
  const qs = qsAnswer(s.ticker);
  const currency = (qs && qs.financialData && qs.financialData.financialCurrency) || snap.meta.reportingCurrencyOriginal || snap.meta.reportingCurrency;
  let canon = null;
  try { canon = qs ? Y.mapYahooToCanonical(qs, { ticker: s.ticker }, new Date().toISOString()) : null; } catch (e) { canon = null; }
  const fx = Number.isFinite(snap.meta.fxRateApplied) && snap.meta.fxRateApplied > 0 ? snap.meta.fxRateApplied : 1;
  let outage = false, anyFill = false, anyReject = false;
  for (const series of ['annual', 'quarterly']) {
    const rows = series === 'annual' ? annualRows : (answer(s.ticker, 'quarterly', 'financials') || []);
    res.totalRevenueRows += rows.filter(r => r && r.totalRevenue != null).length;
    const stored = Y._storedRevenue(snap, series);
    const quoteSummary = !canon ? new Map() : series === 'annual' ? qsRevenue(canon.annual && canon.annual.annualRev, canon.annual && canon.annual.annualRevEnds)
      : qsRevenue(canon.timeseries && canon.timeseries.revenueQ, canon.timeseries && canon.timeseries.revenueQEnds);
    // outage: the run-level state of pull-yahoo (_revenueOutageRunState); the recording is an outage day.
    const mapped = series === 'annual' ? Y.mapFTSToAnnual(rows, answer(s.ticker, 'annual', 'cash-flow') || [], { outage: true, stored, currency, quoteSummary })
      : Y.mapFTSToQuarterly(rows, { outage: true, stored, currency, quoteSummary });
    const values = series === 'annual' ? mapped.annualRev : mapped.revenueQ;
    const ends = series === 'annual' ? mapped.annualRevEnds : mapped.revenueQEnds;
    const fill = mapped._revenueFill, st = res[series];
    if (!rows.length) continue;
    if (!fill) { st.normalMode++; continue; }
    outage = true;
    const seen = new Set();
    let newHere = 0;
    values.forEach((cell, i) => {
      const end = ends[i]; seen.add(end);
      const v = cell == null ? null : cell.value;
      const before = stored.get(end);
      if (before) {
        st.storedInAnswer++;
        if (![...fill.carried.keys()].includes(cell)) { if (cell == null) st.nullNotCarried++; else st.changed.push({ ticker: s.ticker, end, before: before.carry, after: v }); return; }
        if (same(v, before.carry)) { st.kept++; if (!same(before.carry, before.board)) st.keptVendorValue++; }
        else st.changed.push({ ticker: s.ticker, end, before: before.carry, after: v });
        return;
      }
      st.newPeriods++; newHere++;
    });
    for (const end of stored.keys()) if (!seen.has(end)) st.storedNotInAnswer++;
    st.blocked += fill.blocked; st.uncovered += fill.uncovered;
    for (const f of fill.filled) {
      st.filled++; anyFill = true;
      res.fills.push({ ticker: s.ticker, series, end: f.end, value: f.value, currency, usd: f.value * fx, quoteSummary: f.quoteSummary,
        anchors: f.anchors.map(a => ({ end: a.end, delta: +(a.delta * 100).toFixed(3) })) });
    }
    for (const f of fill.rejected) {
      anyReject = true;
      st[{ 'no-anchor': 'rejectedNoAnchor', 'anchor-mismatch': 'rejectedAnchorFailed', 'quotesummary-mismatch': 'rejectedQuoteSummary' }[f.reason]]++;
      res.rejects.push({ ticker: s.ticker, series, end: f.end, value: f.value, currency, usd: f.value * fx, reason: f.reason, quoteSummary: f.quoteSummary,
        anchors: f.anchors.map(a => ({ end: a.end, delta: a.delta == null ? null : +(a.delta * 100).toFixed(3) })) });
    }
    st.noOperatingRevenue += newHere - fill.filled.length - fill.rejected.length;   // new period without operatingRevenue (or a literal 0)
  }
  if (outage) res.outageFirms++;
  if (anyFill) res.firmsWithFill++;
  if (anyReject) res.firmsWithReject++;
}
res.fills.sort((a, b) => Math.abs(b.usd) - Math.abs(a.usd));
res.rejects.sort((a, b) => Math.abs(b.usd) - Math.abs(a.usd));
const brief = x => ({ ...x, changed: x.changed.length });
console.log(JSON.stringify({ firms: res.firms, withSnapshot: res.withSnapshot, answered: res.answered, outageFirms: res.outageFirms,
  totalRevenueRows: res.totalRevenueRows, firmsWithFill: res.firmsWithFill, firmsWithReject: res.firmsWithReject,
  annual: brief(res.annual), quarterly: brief(res.quarterly) }, null, 1));
console.log('largest fills:');
for (const f of res.fills.slice(0, 20)) console.log(' ', f.ticker, f.series, f.end, f.value, f.currency, f.anchors.map(a => a.end + ' ' + a.delta + '%').join(', '));
if (outPath) fs.writeFileSync(outPath, JSON.stringify(res, null, 1));
process.exitCode = res.annual.changed.length + res.quarterly.changed.length ? 1 : 0;
