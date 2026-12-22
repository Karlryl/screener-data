#!/usr/bin/env node
/**
 * Tag 220c (audit F-219c): Yahoo Schema Drift Canary.
 *
 * Why: The Tag 204 ADR-fix bug (Tag 219c F1 CRITICAL) is the textbook case
 * for needing this. A field that USED to exist — `price.financialCurrency` —
 * silently disappeared from Yahoo's API somewhere between Tag 204's commit
 * and 2026-05-17. NO test fired. For ~weeks, every ADR was getting the wrong
 * reporting currency, mis-FX-converting financials by ~30x. A daily canary
 * would have caught this within 24 hours.
 *
 * What this script does:
 *   For BOTH anchor tickers ('NVDA' and 'TSM'):
 *     1. Makes ONE call to yf.quoteSummary(ANCHOR, { modules: <all-modules> })
 *        and validates that critical quoteSummary fields are present with
 *        expected types (via getPath + checkType + SCHEMA_EXPECTATIONS).
 *     2. Makes TWO fundamentalsTimeSeries (FTS) calls (financials + cash-flow)
 *        and validates the LATEST period row carries the fields pull-yahoo
 *        depends on. FTS returns an ARRAY of period rows OLDEST-FIRST, so the
 *        latest is rows[rows.length-1]. FTS is NOT quoteSummary-shaped, so it
 *        does NOT use getPath (that would false-fire) — it uses _ftsValue, the
 *        verbatim helper from pull-yahoo.js, + Number.isFinite.
 *   Per-anchor, per-field alerting: ANY single (anchor, field) failure => exit(1).
 *   The two anchors do NOT have to agree (the financialCurrency-divergence bug
 *   is ADR-only and shows ONLY on TSM, whose financialCurrency is TWD != USD).
 *
 * Self-contained:
 *   No dependency on methods/, no dependency on pull-yahoo's internals.
 *   Only `yahoo-finance2` and the dated tolerances (lib/ausfall-fristen.js). Runs in ~10-15 seconds (2 anchors × ~3 calls each).
 *
 * Exit codes:
 *   0 = all invariants OK (or Yahoo unreachable after one retry — NON-FATAL).
 *   1 = genuine schema drift: a field is missing/wrong on an anchor.
 *   2 = NEVER the final exit code from a thrown call: a thrown yf call means
 *       "Yahoo unreachable"; the whole run is retried ONCE in-process, and if
 *       it still throws we emit a ::warning:: and exit 0 (Yahoo-down must not
 *       be treated as drift).
 *
 * Run:
 *   & "C:\Program Files\nodejs\node.exe" tests/yahoo-schema-canary.js
 */
'use strict';

const YF = require('yahoo-finance2').default;
const { AUSFAELLE, abbruchFristen } = require('../lib/ausfall-fristen.js');
const yf = new YF({
  suppressNotices: ['yahooSurvey'],
  validation: { logErrors: false, logOptionsErrors: false }
});

// Anchor tickers. NVDA is the best-covered name and stable across most modules.
// TSM is included specifically because its reporting currency is TWD (!= USD),
// which is the ONLY anchor that exercises the financialData.financialCurrency
// divergence bug (Tag 219c F1) — a USD-reporting anchor like NVDA would mask it.
const ANCHORS = ['NVDA', 'TSM'];

// All modules pull-yahoo.js currently uses. Keep in sync with MODULES in
// pull-yahoo.js line ~77. If pull-yahoo adds/removes modules, this list
// should follow.
const MODULES = [
  'summaryDetail',
  'financialData',
  'defaultKeyStatistics',
  'incomeStatementHistory',
  'balanceSheetHistory',
  'cashflowStatementHistory',
  'incomeStatementHistoryQuarterly',
  'price',
  'assetProfile',
  'insiderTransactions',
  'earningsTrend',
  'majorHoldersBreakdown',  // Tag 220c F6
  'earningsHistory'         // Tag 220c F7
];

// Schema expectations: every field pull-yahoo silently depends on. If Yahoo
// moves or renames any of these (as they did with `financialCurrency`
// per Tag 219c F1), the canary fires within 24h instead of corrupting data
// for weeks.
//
// Kind one of: 'number', 'string', 'date', 'array', 'object'.
const SCHEMA_EXPECTATIONS = [
  // price module
  { path: 'price.currency',                          type: 'string' },
  { path: 'price.regularMarketPrice',                type: 'number' },
  { path: 'price.exchangeName',                      type: 'string' },
  // financialData — note: financialCurrency MOVED here from price (Tag 219c F1)
  { path: 'financialData.financialCurrency',         type: 'string' },
  { path: 'financialData.ebitda',                    type: 'number' },
  { path: 'financialData.freeCashflow',              type: 'number' },
  { path: 'financialData.totalRevenue',              type: 'number' },
  { path: 'financialData.revenueGrowth',             type: 'number' },  // pull-yahoo line 675
  { path: 'financialData.debtToEquity',              type: 'number' },  // Tag 220c F8
  { path: 'financialData.currentRatio',              type: 'number' },  // Tag 220c F8
  // summaryDetail
  { path: 'summaryDetail.marketCap',                 type: 'number' },
  { path: 'summaryDetail.priceToSalesTrailing12Months', type: 'number' },
  // defaultKeyStatistics
  { path: 'defaultKeyStatistics.sharesOutstanding',  type: 'number' },  // Tag 219 F5
  { path: 'defaultKeyStatistics.enterpriseValue',    type: 'number' },  // Tag 219 F3
  { path: 'defaultKeyStatistics.enterpriseToEbitda', type: 'number' },  // Tag 219 F3
  { path: 'defaultKeyStatistics.mostRecentQuarter',  type: 'date' },    // Tag 220c F9
  // assetProfile
  { path: 'assetProfile.sector',                     type: 'string' },
  { path: 'assetProfile.industry',                   type: 'string' },
  { path: 'assetProfile.country',                    type: 'string' },  // Tag 220c F11
  // earningsTrend
  { path: 'earningsTrend.trend',                     type: 'array' },
  // majorHoldersBreakdown (Tag 220c F6)
  { path: 'majorHoldersBreakdown.institutionsCount', type: 'number' },
  // earningsHistory (Tag 220c F7)
  { path: 'earningsHistory.history',                 type: 'array' }
];

function getPath(obj, dotPath) {
  return dotPath.split('.').reduce((cur, key) => {
    if (cur == null) return cur;
    return cur[key];
  }, obj);
}

// Verbatim copy of pull-yahoo.js _ftsValue (kept inline so the canary stays
// self-contained — only requires yahoo-finance2). fundamentalsTimeSeries rows
// are camelCase but Yahoo occasionally emits snake_case edge nodes, so we try
// both. Returns the first non-null hit, else null.
function _ftsValue(row, ...keys) {
  if (!row) return null;
  for (const k of keys) {
    if (row[k] != null) return row[k];
    const snake = k.replace(/[A-Z]/g, m => '_' + m.toLowerCase());
    if (snake !== k && row[snake] != null) return row[snake];
  }
  return null;
}

function checkType(value, kind) {
  if (value == null) return false;
  switch (kind) {
    case 'number':
      // Unwrap {raw, fmt} envelope occasionally returned by yahoo-finance2.
      if (typeof value === 'object' && 'raw' in value) value = value.raw;
      return Number.isFinite(value);
    case 'string':
      return typeof value === 'string' && value.length > 0;
    case 'date':
      if (value instanceof Date) return !Number.isNaN(value.getTime());
      if (typeof value === 'string') return !Number.isNaN(Date.parse(value));
      if (typeof value === 'number') return Number.isFinite(value) && value > 0;
      return false;
    case 'array':
      return Array.isArray(value) && value.length > 0;
    case 'object':
      return typeof value === 'object' && value !== null;
    default:
      return false;
  }
}

// Average shares: a WARNING during the Yahoo outage of 05.12.2026 (no dilutedAverageShares /
// basicAverageShares for any ticker), a hard failure again after SHARES_OUTAGE_WARN_UNTIL.
// pull-yahoo does not corrupt silently meanwhile: _resolveFTSAnnualShares keeps the stored
// average of the same period end and counts the tickers (_silentErrors.sharesAverageCarried,
// sharesBalanceFallback). Intended warn state with owner and an expiry of at most 14 days
// (core rule); renewing it needs a new dated decision, never a silent extension.
// Decision 22.12.2026: renewed by 14 days, measured in docs/yahoo-ausfall-verlaengerung-2026-12-22.md (outage still total,
// carried averages unchanged; for revenue one gap found and closed there, a quoteSummary 0). Ends earlier by itself: a returning average is taken at once.
const SHARES_OUTAGE_WARN_UNTIL = AUSFAELLE.aktien.bis;
const SHARES_OUTAGE_OWNER = 'screener-master';
function berlinDay(now = new Date()) {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
}
/** Classify the latest average-share value of one anchor.
 * @param {string} anchor Anchor ticker.
 * @param {*} value dilutedAverageShares or basicAverageShares of the latest FTS row.
 * @param {string} day Berlin calendar day YYYY-MM-DD.
 * @returns {{level: string, message: string|null}} ok, warn (until the expiry day inclusive) or fail.
 */
function sharesCheck(anchor, value, day) {
  if (_finite(value)) return { level: 'ok', message: null };
  const what = anchor + '.FTS.financials.shares (dilutedAverageShares/basicAverageShares) missing, got ' + JSON.stringify(value);
  if (day <= SHARES_OUTAGE_WARN_UNTIL) {
    return { level: 'warn', message: what + ' — Yahoo average-share outage since 05.12.2026, warning until ' +
      SHARES_OUTAGE_WARN_UNTIL + ' (owner ' + SHARES_OUTAGE_OWNER + '): pull-yahoo keeps stored averages ' +
      '(_silentErrors.sharesAverageCarried); new fiscal years stay without share count until Yahoo serves them again' };
  }
  return { level: 'fail', message: 'ALARM an Karl: ' + what + ' — the Yahoo average-share outage of 05.12.2026 lasts past ' +
    SHARES_OUTAGE_WARN_UNTIL + ' (owner ' + SHARES_OUTAGE_OWNER + '); stored averages are aging and new fiscal years have no share count' };
}

// Revenue: a WARNING during the Yahoo outage of 08.12.2026 (FTS serves no totalRevenue for any ticker,
// operatingRevenue stays), a hard failure again after REVENUE_OUTAGE_WARN_UNTIL. Both fields missing is
// a hard failure at once. pull-yahoo meanwhile keeps the stored revenue of each period and fills a new
// period only from anchored operatingRevenue (_resolveFTSRevenue, WARN line "Yahoo FTS without totalRevenue").
// Same rule as the shares warn state: expiry of at most 14 days, a renewal needs a new dated decision.
// Decision 22.12.2026: renewed by 14 days, same measurement as for the shares above.
const REVENUE_OUTAGE_WARN_UNTIL = AUSFAELLE.umsatz.bis;
const REVENUE_OUTAGE_OWNER = 'screener-master';
/** Classify the latest revenue values of one anchor.
 * @param {string} anchor Anchor ticker.
 * @param {*} total totalRevenue of the latest FTS row.
 * @param {*} operating operatingRevenue of the same row.
 * @param {string} day Berlin calendar day YYYY-MM-DD.
 * @returns {{level: string, message: string|null}} ok, warn (total missing, operating present, until the expiry day inclusive) or fail.
 */
function revenueCheck(anchor, total, operating, day) {
  if (_finite(total)) return { level: 'ok', message: null };
  const what = anchor + '.FTS.financials.totalRevenue expected finite number, got ' + JSON.stringify(total);
  if (!_finite(operating)) return { level: 'fail', message: what + ', and operatingRevenue is missing too (' + JSON.stringify(operating) + ')' };
  if (day <= REVENUE_OUTAGE_WARN_UNTIL) {
    return { level: 'warn', message: what + ' — Yahoo totalRevenue outage since 08.12.2026, operatingRevenue present; warning until ' +
      REVENUE_OUTAGE_WARN_UNTIL + ' (owner ' + REVENUE_OUTAGE_OWNER + '): pull-yahoo keeps stored revenue per period and fills new ' +
      'periods only from anchored operatingRevenue; rejected periods stay empty' };
  }
  return { level: 'fail', message: 'ALARM an Karl: ' + what + ' — the Yahoo totalRevenue outage of 08.12.2026 lasts past ' +
    REVENUE_OUTAGE_WARN_UNTIL + ' (owner ' + REVENUE_OUTAGE_OWNER + '); new periods depend on operatingRevenue and the anchors age' };
}

/** Row the revenue check classifies (review #189 r3 L2): the latest annual row, unless it carries totalRevenue and an
 * older annual row or any quarterly row still answers operatingRevenue without it. Such a row keeps pull-yahoo's
 * run-level probe in outage mode, so it carries the same dated warning and deadline.
 * @param {object[]} annual FTS annual financials rows, oldest first.
 * @param {object[]} quarterly FTS quarterly financials rows.
 * @returns {object} The row to pass to revenueCheck.
 */
function revenueRow(annual, quarterly) {
  const latest = annual[annual.length - 1];
  if (!_finite(_ftsValue(latest, 'totalRevenue', 'TotalRevenue'))) return latest;
  return [...annual, ...(quarterly || [])].find(r => !_finite(_ftsValue(r, 'totalRevenue', 'TotalRevenue')) &&
    _finite(_ftsValue(r, 'operatingRevenue', 'OperatingRevenue'))) || latest;
}

// Sentinel thrown by a yf call when Yahoo is unreachable. Distinguishes the
// exit(2) "retry the whole run" path from genuine drift (exit 1).
class YahooUnreachable extends Error {
  constructor(message) { super(message); this.name = 'YahooUnreachable'; }
}

// Number.isFinite after unwrapping the {raw, fmt} envelope yahoo-finance2
// sometimes returns. FTS rows are usually plain numbers, but stay defensive.
function _finite(v) {
  if (v != null && typeof v === 'object' && 'raw' in v) v = v.raw;
  return Number.isFinite(v);
}

// Run ALL checks (quoteSummary modules + 2 FTS calls) for one anchor.
// Pushes one human-readable string per FAILED (anchor, field) into `failures`.
// Throws YahooUnreachable if any yf call throws (Yahoo down — caller retries).
async function checkAnchor(anchor, failures, warnings) {
  // ── 1. quoteSummary ───────────────────────────────────────────────────
  console.log('[canary] ' + anchor + ': quoteSummary with ' + MODULES.length + ' modules...');
  let payload;
  try {
    payload = await yf.quoteSummary(anchor, { modules: MODULES });
  } catch (e) {
    throw new YahooUnreachable('quoteSummary(' + anchor + ') threw: ' + e.message);
  }
  if (!payload || typeof payload !== 'object') {
    // A non-object payload is not "Yahoo down" — it's a genuine schema break.
    failures.push(anchor + ': quoteSummary returned a non-object payload (' + typeof payload + ')');
    return;
  }

  for (const { path: p, type } of SCHEMA_EXPECTATIONS) {
    const v = getPath(payload, p);
    if (checkType(v, type)) {
      console.log('  OK   ' + (anchor + '.' + p).padEnd(56) + ' (' + type + ')');
    } else {
      let preview;
      try { preview = JSON.stringify(v); } catch (_) { preview = String(v); }
      if (preview && preview.length > 80) preview = preview.slice(0, 77) + '...';
      failures.push(anchor + '.' + p + ' expected ' + type + ', got ' + (typeof v) + '=' + preview);
    }
  }

  // TSM-only: financialCurrency must be a non-empty string (HARD — already
  // covered by SCHEMA_EXPECTATIONS, but assert explicitly here so the TSM
  // currency-divergence invariant is self-documenting at the anchor level),
  // and as a WARNING-only secondary, financialCurrency !== price.currency
  // (TSM reports in TWD but trades as a USD ADR — the Tag 219c F1 divergence).
  if (anchor === 'TSM') {
    const finCur = getPath(payload, 'financialData.financialCurrency');
    const priceCur = getPath(payload, 'price.currency');
    if (!(typeof finCur === 'string' && finCur.length > 0)) {
      failures.push(anchor + '.financialData.financialCurrency expected non-empty string, got ' +
        (typeof finCur) + '=' + JSON.stringify(finCur));
    } else if (finCur === priceCur) {
      // WARNING-only: does NOT contribute to exit 1.
      warnings.push(anchor + ': financialData.financialCurrency (' + finCur +
        ') === price.currency (' + priceCur + ') — expected divergence (TWD != USD) is GONE; ' +
        'either Yahoo changed TSM\'s ADR mapping or the financialCurrency field moved again');
    } else {
      console.log('  OK   ' + (anchor + ' financialCurrency=' + finCur + ' != price.currency=' + priceCur).padEnd(56) +
        ' (divergence intact)');
    }
  }

  // ── 2. fundamentalsTimeSeries (NOT quoteSummary-shaped → no getPath) ─────
  // FTS returns an ARRAY of period rows OLDEST-FIRST; use the LATEST row.
  const period1 = new Date(Date.now() - 5 * 365 * 86400 * 1000);
  const period2 = new Date();

  // 2a. financials module: totalRevenue, shares, SGA.
  let finRows;
  try {
    finRows = await yf.fundamentalsTimeSeries(anchor, { period1, period2, type: 'annual', module: 'financials' });
  } catch (e) {
    throw new YahooUnreachable('fundamentalsTimeSeries(' + anchor + ', financials) threw: ' + e.message);
  }
  if (!Array.isArray(finRows) || finRows.length === 0) {
    failures.push(anchor + ': fundamentalsTimeSeries(financials) returned an empty array (rows.length===0) — drift');
  } else {
    const r = finRows[finRows.length - 1];  // latest = oldest-first array's last
    const shares = sharesCheck(anchor, _ftsValue(r, 'dilutedAverageShares', 'basicAverageShares'), berlinDay());
    if (shares.level === 'ok') console.log('  OK   ' + (anchor + '.FTS.financials.shares').padEnd(56) + ' (finite)');
    else (shares.level === 'warn' ? warnings : failures).push(shares.message);
    let qRows;
    try {
      qRows = await yf.fundamentalsTimeSeries(anchor, { period1, period2, type: 'quarterly', module: 'financials' });
    } catch (e) {
      throw new YahooUnreachable('fundamentalsTimeSeries(' + anchor + ', quarterly financials) threw: ' + e.message);
    }
    const rr = revenueRow(finRows, Array.isArray(qRows) ? qRows : []);
    const revenue = revenueCheck(rr === r ? anchor : anchor + ' (older or quarterly row)', _ftsValue(rr, 'totalRevenue', 'TotalRevenue'),
      _ftsValue(rr, 'operatingRevenue', 'OperatingRevenue'), berlinDay());
    if (revenue.level === 'ok') console.log('  OK   ' + (anchor + '.FTS.financials.totalRevenue').padEnd(56) + ' (finite)');
    else (revenue.level === 'warn' ? warnings : failures).push(revenue.message);
    const fields = [
      ['SGA',          _ftsValue(r, 'sellingGeneralAndAdministration', 'SellingGeneralAndAdministration')]
    ];
    for (const [name, val] of fields) {
      if (_finite(val)) {
        console.log('  OK   ' + (anchor + '.FTS.financials.' + name).padEnd(56) + ' (finite)');
      } else {
        let preview;
        try { preview = JSON.stringify(val); } catch (_) { preview = String(val); }
        failures.push(anchor + '.FTS.financials.' + name + ' expected finite number, got ' +
          (typeof val) + '=' + preview);
      }
    }
  }

  // 2b. cash-flow module: operatingCashFlow, FCF (with op+capex fallback), depreciation.
  let cashRows;
  try {
    cashRows = await yf.fundamentalsTimeSeries(anchor, { period1, period2, type: 'annual', module: 'cash-flow' });
  } catch (e) {
    throw new YahooUnreachable('fundamentalsTimeSeries(' + anchor + ', cash-flow) threw: ' + e.message);
  }
  if (!Array.isArray(cashRows) || cashRows.length === 0) {
    failures.push(anchor + ': fundamentalsTimeSeries(cash-flow) returned an empty array (rows.length===0) — drift');
  } else {
    const r = cashRows[cashRows.length - 1];  // latest = oldest-first array's last
    const ocf = _ftsValue(r, 'operatingCashFlow', 'OperatingCashFlow');
    const fcfDirect = _ftsValue(r, 'freeCashFlow', 'FreeCashFlow');
    const capex = _ftsValue(r, 'capitalExpenditure', 'CapitalExpenditure');
    const dep = _ftsValue(r, 'depreciationAndAmortization', 'depreciationAmortizationDepletion', 'DepreciationAndAmortization');

    // operatingCashFlow must be finite.
    if (_finite(ocf)) {
      console.log('  OK   ' + (anchor + '.FTS.cash-flow.operatingCashFlow').padEnd(56) + ' (finite)');
    } else {
      failures.push(anchor + '.FTS.cash-flow.operatingCashFlow expected finite number, got ' +
        (typeof ocf) + '=' + JSON.stringify(ocf));
    }

    // FCF present = freeCashFlow finite OR (op finite AND capex finite).
    // Mirrors pull-yahoo's op+capex FCF fallback so a legitimately-absent
    // freeCashFlow does NOT false-fire.
    const fcfPresent = _finite(fcfDirect) || (_finite(ocf) && _finite(capex));
    if (fcfPresent) {
      const via = _finite(fcfDirect) ? 'direct' : 'op+capex fallback';
      console.log('  OK   ' + (anchor + '.FTS.cash-flow.FCF (' + via + ')').padEnd(56) + ' (finite)');
    } else {
      failures.push(anchor + '.FTS.cash-flow.FCF absent: freeCashFlow=' + JSON.stringify(fcfDirect) +
        ' not finite AND op+capex fallback unavailable (op=' + JSON.stringify(ocf) +
        ', capex=' + JSON.stringify(capex) + ')');
    }

    // depreciation must be finite.
    if (_finite(dep)) {
      console.log('  OK   ' + (anchor + '.FTS.cash-flow.depreciation').padEnd(56) + ' (finite)');
    } else {
      failures.push(anchor + '.FTS.cash-flow.depreciation expected finite number, got ' +
        (typeof dep) + '=' + JSON.stringify(dep));
    }
  }
}

// ── T576: zweiter Kanarienvogel — der POST-Exchange-Screener ─────────────────────
// WARUM HIER UND NICHT ALS EIGENE DATEI: dieser Kanarienvogel haengt schon im prep-Job
// (Schritt "Schema-Drift Canary") mit genau der Ausgangs-Semantik, die gebraucht wird —
// exit 1 = Drift blockt hart, exit 2 / Yahoo-unerreichbar = Warnung. Eine zweite Datei
// haette dieselbe Verdrahtung noch einmal gebraucht, und eine Verdrahtung, die es zweimal
// gibt, driftet auseinander.
//
// WAS ER SCHUETZT: refresh-universe.js liest aus der Antwort genau vier Dinge —
// finance.result[0].total (Paginierungs-Ende + der "total>0 aber 0 Zeilen"-Alarm) und je
// Zeile symbol, marketCap, currency (Mcap-Gate). Faellt eines davon weg, schrumpft das
// Universum STILL: der Kanal meldet weiter Zeilen, sie fallen nur alle am Gate durch.
// Genau die Bugklasse, gegen die dieser ganze Kanarienvogel gebaut ist (Tag 219c F1).
//
// ANKER NMS: US-Boerse, Notierung in USD — der Formcheck braucht damit keine FX-Datei und
// bleibt so eigenstaendig wie der Rest dieser Datei (nur yahoo-finance2).
const SCREENER_ANKER = 'NMS';
const SCREENER_FELDER = ['symbol', 'marketCap', 'currency'];

// Die Formpruefung als REINE Funktion (Antwort rein, Mangelliste raus), damit sie ohne Netz
// pruefbar ist — tests/refresh-universe.test.js faehrt beide Richtungen.
function pruefeScreenerForm(antwort) {
  const maengel = [];
  const r = antwort && antwort.finance && antwort.finance.result && antwort.finance.result[0];
  if (!r) {
    maengel.push('screener: finance.result[0] fehlt in der Antwort');
    return maengel;
  }
  if (!Number.isFinite(r.total)) {
    maengel.push('screener: finance.result[0].total ist keine endliche Zahl (' + typeof r.total +
      '=' + JSON.stringify(r.total) + ') — refresh-universe.js braucht sie fuer das ' +
      'Paginierungs-Ende und fuer den "total>0 aber 0 Zeilen"-Alarm');
  }
  if (!Array.isArray(r.quotes)) {
    maengel.push('screener: finance.result[0].quotes ist kein Array (' + typeof r.quotes + ')');
    return maengel;
  }
  if (r.quotes.length === 0) {
    maengel.push('screener: finance.result[0].quotes ist leer — der Anker ' + SCREENER_ANKER +
      ' hat immer Hunderte Zeilen; leer heisst Filter- oder Formwechsel, nicht "keine Treffer"');
    return maengel;
  }
  const q = r.quotes[0];
  for (const feld of SCREENER_FELDER) {
    const v = q[feld];
    const ok = feld === 'marketCap' ? checkType(v, 'number') : checkType(v, 'string');
    if (!ok) {
      maengel.push('screener: quotes[0].' + feld + ' fehlt oder hat den falschen Typ (' +
        typeof v + '=' + JSON.stringify(v) + ') — ohne dieses Feld verwirft das Mcap-Gate ' +
        'in refresh-universe.js JEDE Zeile, und das Universum schrumpft still');
    }
  }
  // financialCurrency und market sind der Zweitlistungs-Filter (T576). Ihr Fehlen ist KEIN
  // Drift-Fehler — der Filter ist bewusst fail-open gebaut —, aber es ist meldenswert:
  // ohne sie laesst er wieder alle Hinterlegungsscheine durch.
  return maengel;
}
function screenerHinweise(antwort) {
  const r = antwort && antwort.finance && antwort.finance.result && antwort.finance.result[0];
  const q = r && Array.isArray(r.quotes) && r.quotes[0];
  if (!q) return [];
  const fehlt = ['financialCurrency', 'market'].filter((f) => q[f] == null);
  if (fehlt.length === 0) return [];
  return ['screener: die Zweitlistungs-Felder ' + fehlt.join('/') + ' fehlen in der Antwort. ' +
    'istZweitlistung() ist fail-open gebaut, verwirft dann also nichts mehr — Frankfurt & Co. ' +
    'kaemen wieder ungefiltert in den 25.000er-Cap, falls sie je in EXCHANGE_KANAELE zurueckkehren.'];
}

async function checkScreener(failures, warnings) {
  console.log('[canary] Exchange-Screener (POST, ' + SCREENER_ANKER + ')...');
  let antwort;
  try {
    // Crumb-Vorlauf ueber einen normalen Aufruf — sonst reicht die Bibliothek die
    // POST-fetchOptions an getCrumb weiter und der Cookie-Vorlauf scheitert.
    // (Gemessen in der CI-Probe 30868439516: 20/20 Aufrufe tot ohne diesen Vorlauf.)
    await yf.quote('AAPL');
    antwort = await yf._fetch(
      'https://${YF_QUERY_HOST}/v1/finance/screener',
      { lang: 'en-US', region: 'US', formatted: 'false' },
      { fetchOptions: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          size: 25, offset: 0, sortField: 'intradaymarketcap', sortType: 'DESC', quoteType: 'EQUITY',
          query: { operator: 'AND', operands: [
            { operator: 'btwn', operands: ['intradaymarketcap', 800e6, 500e9] },
            { operator: 'eq', operands: ['exchange', SCREENER_ANKER] }
          ] },
          userId: '', userIdType: 'guid'
        })
      } },
      'json', true);
  } catch (e) {
    // Ein Wurf heisst hier "Yahoo unerreichbar oder drosselt" — dieselbe Einstufung wie bei
    // den quoteSummary-Ankern. Ein VERTRAGSbruch (400/403) faellt im Tageslauf ueber den
    // Fatal-Zweig in refresh-universe.js auf, nicht ueber diesen Kanarienvogel.
    throw new YahooUnreachable('screener(' + SCREENER_ANKER + ') threw: ' + e.message);
  }
  const maengel = pruefeScreenerForm(antwort);
  for (const m of maengel) failures.push(m);
  for (const h of screenerHinweise(antwort)) warnings.push(h);
  if (maengel.length === 0) {
    const r = antwort.finance.result[0];
    console.log('  OK   ' + ('screener.' + SCREENER_ANKER + ' total=' + r.total +
      ' quotes=' + r.quotes.length).padEnd(56) + ' (Form intakt)');
  }
}

// One full pass over all anchors. Returns { failures, warnings }.
// Re-throws YahooUnreachable so run() can decide whether to retry.
async function runOnce() {
  const failures = [];
  const warnings = [];
  for (const anchor of ANCHORS) {
    await checkAnchor(anchor, failures, warnings);
  }
  await checkScreener(failures, warnings);
  return { failures, warnings };
}

// Core rule 33 (22.12.2026): a dated tolerance never stops the run by surprise; named in the run status from three days before on.
// Printed before the probes, so an unreachable Yahoo or a drift does not hide it.
function meldeFristen(day = berlinDay()) {
  let zeilen;
  // A typo in a date must not end in the workflow's exit-2 branch ("Yahoo unreachable"), which would skip the schema check.
  try { zeilen = abbruchFristen(day).nah; } catch (e) { zeilen = ['Abbruchfristen nicht prüfbar (' + e.message + '); das ist keine Entwarnung.']; }
  for (const z of zeilen) console.warn('::warning title=Frist Yahoo-Ausfall::' + z);
}

async function run() {
  meldeFristen();
  let result;
  try {
    result = await runOnce();
  } catch (e) {
    if (e instanceof YahooUnreachable) {
      // exit(2)-class: a yf call THREW (Yahoo unreachable). Retry the whole
      // run ONCE in-process before deciding it's down.
      console.error('[canary] Yahoo unreachable on first pass (' + e.message + ') — retrying once...');
      try {
        result = await runOnce();
      } catch (e2) {
        if (e2 instanceof YahooUnreachable) {
          console.warn('::warning::SCHEMA-CANARY: Yahoo unreachable on both attempts (' + e2.message +
            '). Treating as Yahoo-down (NON-FATAL), NOT schema drift. Exit 0.');
          process.exit(0);
        }
        throw e2;  // unexpected error type — let the top-level guard exit(2)
      }
    } else {
      throw e;  // unexpected error type — let the top-level guard exit(2)
    }
  }

  const { failures, warnings } = result;

  // WARNING-only diagnostics (do NOT affect exit code).
  for (const w of warnings) {
    console.warn('::warning::SCHEMA-CANARY: ' + w);
  }

  console.log('');
  if (failures.length === 0) {
    console.log('[canary] PASS — all invariants OK across ' + ANCHORS.join(', ') + '.');
    process.exit(0);
  }

  // Genuine drift: emit one ::error:: per failed (anchor, field), then exit 1.
  for (const f of failures) {
    console.error('::error::SCHEMA-DRIFT ' + f);
  }
  console.error('::error::' + failures.length + ' Yahoo schema invariant(s) failed across ' +
    ANCHORS.join(', ') + ' — pull-yahoo extraction may be silently corrupted.');
  process.exit(1);
}

if (require.main === module) {
  run().catch(e => {
    // Anything reaching here is an unexpected (non-Yahoo-down, non-drift)
    // crash — treat as exit(2)-class (unreachable / infrastructural), NOT drift.
    console.error('::error::CANARY UNCAUGHT: ' + (e.stack || e.message));
    process.exit(2);
  });
}

module.exports = {
  SCHEMA_EXPECTATIONS, MODULES, ANCHORS, getPath, checkType, _ftsValue,
  // Outage 05.12.2026: dated warn state of the average-share check, testable without network.
  sharesCheck, berlinDay, SHARES_OUTAGE_WARN_UNTIL, SHARES_OUTAGE_OWNER,
  // Outage 08.12.2026: dated warn state of the revenue check.
  revenueCheck, revenueRow, REVENUE_OUTAGE_WARN_UNTIL, REVENUE_OUTAGE_OWNER,
  // Review #189 r3 L2: checkAnchor with a stubbed client, so the row choice is tested through its wiring.
  yf, checkAnchor, meldeFristen,
  // T576: der Screener-Kanarienvogel — Formpruefung netzfrei pruefbar.
  SCREENER_ANKER, SCREENER_FELDER, pruefeScreenerForm, screenerHinweise
};
