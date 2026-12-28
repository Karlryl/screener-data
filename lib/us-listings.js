'use strict';
// W17: which listings are looked at, one list for the official store (lib/official-store-inputs.js) and for scripts/sec-latest-report.js.
const { isCik } = require('./sec-names.js');

const pad = (cik) => String(cik).padStart(10, '0');
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * The US listings that are read at SEC, for the official store and for the newest reports alike: the tickers of the watch list without a foreign suffix that SEC names. The published list of the filter is
 * never asked, because it rests on figures of the vendor.
 * @param {Array<{ticker: string, name: string}>} watch Stocks of watchlist.json. @param {object} secTickers Content of company_tickers.json.
 * @returns {{ciks: object, rows: object[], unknown: string[], ambiguous: string[]}} CIK -> tickers, rows for the reports, US tickers SEC does not name, tickers with two firms.
 */
function listOf(watch, secTickers) {
  const bySymbol = new Map(), ambiguous = new Set(), ciks = {}, rows = [], unknown = [];
  for (const e of Object.values(secTickers)) { const cik = pad(e.cik_str); if (!isCik(cik)) throw new Error('[official-store] the ticker list of SEC has an unusable CIK for ' + JSON.stringify(e.ticker)); if (bySymbol.has(e.ticker) && bySymbol.get(e.ticker) !== cik) ambiguous.add(e.ticker); bySymbol.set(e.ticker, cik); }
  for (const { ticker, name } of [...new Map(watch.map((s) => [s.ticker, s])).values()].sort((a, b) => (a.ticker < b.ticker ? -1 : 1))) {
    if (typeof ticker !== 'string' || ticker.includes('.')) continue;
    if (!bySymbol.has(ticker) || ambiguous.has(ticker)) { unknown.push(ticker); continue; }
    (ciks[bySymbol.get(ticker)] ||= []).push(ticker);
    rows.push({ t: ticker, n: name || null, b: 'watch-list' });
  }
  return { ciks: sorted(ciks), rows, unknown, ambiguous: [...ambiguous].sort() };
}

module.exports = { listOf };
