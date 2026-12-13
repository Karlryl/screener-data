#!/usr/bin/env node
'use strict';
/** Count dated board quarters behind a confirmed free source, without changing a value.
 * @param {object[]} boardRows Rows {board,ticker,series:{revenueQ,grossProfitQ}}.
 * @param {Function} sources Returns period candidates {source,field,period} for a ticker.
 * @returns {object} Counts per board and source and the affected ticker list.
 */
function countQuarterLag(boardRows, sources) {
  const rows = [], byBoard = {}, bySource = {}, tickers = new Set();
  for (const row of boardRows) {
    const board = byBoard[row.board] ||= { tickers: new Set(), sources: {} };
    for (const candidate of sources(row.ticker, row.series)) {
      const cells = row.series[candidate.field] || [];
      const stored = cells.filter(x => Number.isFinite(x.value) && /^\d{4}-\d{2}-\d{2}$/.test(x.period || ''))
        .map(x => x.period).sort().at(-1) || null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate.period || '') ||
          (stored && (Date.parse(candidate.period) - Date.parse(stored)) / 86400000 <= 15)) continue;
      const key = `${row.ticker}|${candidate.field}|${candidate.source}`;
      if (rows.some(x => `${x.ticker}|${x.field}|${x.source}` === key)) continue;
      rows.push({ board: row.board, ticker: row.ticker, field: candidate.field, source: candidate.source,
        storedPeriod: stored, reportedPeriod: candidate.period });
      board.tickers.add(row.ticker); (board.sources[candidate.source] ||= new Set()).add(row.ticker);
      (bySource[candidate.source] ||= new Set()).add(row.ticker); tickers.add(row.ticker);
    }
  }
  return { tickerCount: tickers.size, fieldCount: rows.length,
    byBoard: Object.fromEntries(Object.entries(byBoard).map(([name, v]) => [name, { tickerCount: v.tickers.size,
      bySource: Object.fromEntries(Object.entries(v.sources).map(([s, t]) => [s, t.size])) }])),
    bySource: Object.fromEntries(Object.entries(bySource).map(([s, t]) => [s, t.size])),
    tickers: [...tickers].sort(), rows };
}

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { extractSecQuarters } = require('../merge-sec-xbrl.js');
const X = require('../lib/exchange-quarter-check.js');
const { brSingleQuarters } = require('../lib/exchange-quarter-store.js');
const Nse = require('../lib/nse-quarters.js');
const { latestAvailable: nseAvailable } = require('./nse-shadow-report.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');
const value = x => typeof x === 'number' ? x : x?.value;

function nextQuarter(end) {
  const d = new Date(end + 'T00:00:00Z');
  if (!Number.isFinite(d.getTime())) return null;
  const monthEnd = d.getUTCDate() === new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + 3;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, monthEnd ? last : Math.min(d.getUTCDate(), last))).toISOString().slice(0, 10);
}

function main(argv = process.argv) {
  const historyAt = argv.indexOf('--history');
  const historyDay = historyAt >= 0 ? argv[historyAt + 1] : null;
  const dataDay = historyDay || process.env.RUN_DATE_UTC || new Date().toISOString().slice(0, 10);
  const boardDir = historyDay ? path.join(ROOT, 'board-history', historyDay) : path.join(ROOT, 'outputs', 'hypergrowth', 'full');
  const snapshotDir = process.env.FINDASH_SNAPSHOTS_DIR || path.join(ROOT, 'snapshots');
  const secDir = process.env.SEC_QUARTERS_CACHE_DIR || path.join(ROOT, 'external-data', 'sec-quarters');
  const manifest = JSON.parse(fs.readFileSync(path.join(secDir, '_manifest.json'), 'utf8'));
  const cikByTicker = new Map(Object.entries(manifest.entries).map(([cik, e]) => [e.ticker, cik]));
  const stagedCalendar = process.env.SEC_EARNINGS_CALENDAR_PATH;
  const calendarPath = stagedCalendar && fs.existsSync(stagedCalendar) ? stagedCalendar : path.join(ROOT, 'earnings-calendar.json');
  const sec = new Map(), prepared = new Map(), calendar = JSON.parse(fs.readFileSync(calendarPath, 'utf8'));
  const stores = X.loadStores();
  const conflicts = [], seenConflict = new Set();
  let br = null;
  try {
    br = JSON.parse(fs.readFileSync(path.join(ROOT, 'external-data', 'exchange-quarters', 'br.json'), 'utf8'));
    if (br.schemaVersion !== 1 || br.market !== 'BR' || !br.tickers || !br.companies) br = null;
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  let india = null;
  try {
    india = JSON.parse(fs.readFileSync(path.join(ROOT, 'external-data', 'exchange-quarters', 'in.json'), 'utf8'));
    if (india.version !== 1 || india.market !== 'IN' || !india.aliases || !india.companies) india = null;
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const boardRows = [];
  for (const file of fs.readdirSync(boardDir).filter(x => x.endsWith('.json') && x !== 'calibration.json' && x !== 'regime.json')) {
    const doc = JSON.parse(fs.readFileSync(path.join(boardDir, file), 'utf8'));
    const board = file.slice(0, -5);
    for (const row of [...(doc.cohort?.profitable || doc.profitable || []), ...(doc.cohort?.unprofitable || doc.unprofitable || [])]) {
      let series;
      if (historyDay) series = Object.fromEntries(['revenueQ', 'grossProfitQ'].map(field => [field,
        (row.pit?.[field + 'Ends'] || []).map((period, i) => ({ period, value: row.pit?.[field]?.[i] }))]));
      else {
        if (!prepared.has(row.ticker)) {
          let s = null;
          try { s = prepareSnapshot(JSON.parse(fs.readFileSync(path.join(snapshotDir, safeSnapshotFilename(row.ticker)), 'utf8')), { asOf: dataDay }); }
          catch (e) { if (e.code !== 'ENOENT') throw e; }
          prepared.set(row.ticker, s);
        }
        const s = prepared.get(row.ticker);
        for (const conflict of s?.meta?.secQuarterConflicts || []) {
          const key = row.ticker + '|' + conflict.field + '|' + conflict.period;
          if (!seenConflict.has(key)) { seenConflict.add(key); conflicts.push({ ticker: row.ticker, ...conflict }); }
        }
        series = Object.fromEntries(['revenueQ', 'grossProfitQ'].map(field => [field,
          (s?.timeseries?.[field + 'Ends'] || []).map((period, i) => ({ period, value: value(s.timeseries[field]?.[i]) }))]));
      }
      boardRows.push({ board, ticker: row.ticker, series });
    }
  }
  const sourcePeriods = (ticker, series) => {
    const out = [], cik = cikByTicker.get(ticker);
    if (cik && !sec.has(cik)) {
      let q = null;
      try { q = extractSecQuarters(JSON.parse(fs.readFileSync(path.join(secDir, cik + '.json'), 'utf8')), dataDay); }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
      sec.set(cik, q);
    }
    for (const field of ['revenueQ', 'grossProfitQ']) {
      const q = sec.get(cik)?.[field];
      if (q?.size) out.push({ source: 'sec-xbrl', field, period: [...q.keys()].sort().at(-1) });
    }
    const market = /\.(SS|SZ)$/.test(ticker) ? 'CN' : /\.(TW|TWO)$/.test(ticker) ? 'TW' : null;
    if (market) {
      const store = stores[market.toLowerCase()];
      const x = store && X.exchangeSeries(store, market, ticker);
      if (x && !x.why) {
        const periods = x.lines.flatMap(line => Object.entries(x.quarters[line] || {}))
          .filter(([period, v]) => {
            const p = x.provenance(period), knownAt = p?.noticeDate || p?.fetchedAt?.slice(0, 10);
            return Number.isFinite(v) && knownAt && knownAt <= dataDay;
          })
          .map(([period]) => period).sort();
        if (periods.length) out.push({ source: 'exchange', field: 'revenueQ', period: periods.at(-1) });
      }
    }
    const brKey = br?.tickers?.[ticker]?.cnpj;
    if (brKey && br.companies[brKey]) {
      const quarters = brSingleQuarters(br.companies[brKey]);
      for (const [field, line] of [['revenueQ', 'rev'], ['grossProfitQ', 'gp']]) {
        const periods = Object.entries(quarters).filter(([, cells]) =>
          Number.isFinite(cells[line]?.value) && cells[line]?.received <= dataDay).map(([period]) => period).sort();
        if (periods.length) out.push({ source: 'exchange', field, period: periods.at(-1) });
      }
    }
    const inCompany = india?.companies?.[india?.aliases?.[ticker]];
    if (inCompany && !Nse.financialTemplate(inCompany)) {
      const periods = Object.entries(inCompany.quarterly || {}).filter(([, observations]) => {
        const o = nseAvailable(observations, dataDay);
        return o?.duration === '3M' && o.consolidated === true && o.currency === 'INR' && o.multiplier === 1 &&
          o.element === 'RevenueFromOperations' && Number.isFinite(o.revenue);
      }).map(([period]) => period).sort();
      if (periods.length) out.push({ source: 'exchange', field: 'revenueQ', period: periods.at(-1) });
    }
    const earnings = calendar[ticker]?.date;
    const latest = (series.revenueQ || []).filter(x => Number.isFinite(x.value)).map(x => x.period).sort().at(-1);
    const expected = latest && nextQuarter(latest);
    if (earnings && earnings <= new Date(Date.parse(dataDay) - 10 * 86400000).toISOString().slice(0, 10) &&
        expected && expected < earnings) for (const field of ['revenueQ', 'grossProfitQ'])
      out.push({ source: 'earnings-calendar', field, period: expected });
    return out;
  };
  const report = { dataDay, boardRows: boardRows.length, ...countQuarterLag(boardRows, sourcePeriods),
    conflictCount: conflicts.length, secYahooConflicts: conflicts };
  const dest = path.join(ROOT, 'data-health', 'board-quarter-lag.json');
  fs.writeFileSync(dest, JSON.stringify(report, null, 2) + '\n');
  console.log(`[board-quarter-lag] ${report.tickerCount} tickers behind a known reported quarter; SEC=${report.bySource['sec-xbrl'] || 0}, exchange=${report.bySource.exchange || 0}, calendar=${report.bySource['earnings-calendar'] || 0}`);
  if (report.tickerCount) console.log(`::warning::${report.tickerCount} board tickers have a newer reported quarter than the stored revenue or gross-profit series.`);
  return report;
}
if (require.main === module) main();
module.exports = { countQuarterLag, nextQuarter, main };
