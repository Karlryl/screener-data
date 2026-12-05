'use strict';
/** Read-only NSE/Yahoo comparison. Never attaches data to a vendor snapshot.
 * Usage: node scripts/nse-shadow-report.js --snapshots=<dir> --as-of=2026-11-11
 *        [--store=...] [--watchlist=...] [--cohort=...] [--json=<new-file>]
 */
const fs = require('node:fs');
const path = require('node:path');
const N = require('../lib/nse-quarters');
const { quarterEndsBefore } = require('../lib/exchange-quarter-store');
const { loadWatchlist } = require('../lib/watchlist-fs');
const { safeSnapshotFilename } = require('../lib/snapshot-fs');
const { loadStore, DEFAULT_OUT } = require('./fetch-nse-quarters');
const ROOT = path.resolve(__dirname, '..');
const CATEGORIES = ['agree', 'disagree', 'nse-only', 'yahoo-only', 'standalone-only', 'financial-template', 'unchecked'];
// R2 leave-one-out: a quarter counts only when at least this many other comparable quarters of the firm all agree.
const LOO_MIN_CONTROLS = 2;

/** Latest recorded reason why a fetched firm has no consolidated quarter, or null. */
function emptyReasonOf(store, ticker) {
  let best = null;
  for (const s of Object.values(store.sources || {})) {
    if (s.empty?.[ticker] && (!best || s.fetchedAt > best.at)) best = { at: s.fetchedAt, reason: s.empty[ticker] };
  }
  return best?.reason || null;
}

function yahooQuarters(snapshot) {
  const values = snapshot?.timeseries?.revenueQ, ends = snapshot?.timeseries?.revenueQEnds;
  const marks = snapshot?.meta?.statementPeriods?.revenueQ;
  if (!Array.isArray(values) || !Array.isArray(ends) || values.length !== ends.length) {
    return { error: 'Yahoo-Quartale oder Perioden fehlen', quarters: new Map() };
  }
  const quarters = new Map();
  for (let i = 0; i < ends.length; i++) {
    const end = typeof ends[i] === 'string' ? ends[i].slice(0, 10) : null;
    if (!N.validDate(end) || quarters.has(end)) return { error: 'Yahoo-Perioden ungueltig oder doppelt', quarters: new Map() };
    const value = typeof values[i] === 'object' && values[i] !== null ? values[i].value : values[i];
    const mark = marks?.[i];
    quarters.set(end, { value, error: mark?.end !== end || mark?.duration !== '3M' || mark?.currency !== 'INR'
      ? 'Yahoo-Periodenbeleg fehlt oder ist nicht 3M/INR' : null });
  }
  return { quarters };
}

function latestAvailable(observations, asOf) {
  const revisionTime = o => Math.max(0, ...[o.broadcastDate, o.creationDate, o.revisedDate]
    .map(t => N.timestamp(t)?.ms || 0));
  // Same filing read again (newer parser, new host): the later appended reading wins.
  return (observations || []).map((o, i) => ({ o, i })).filter(({ o }) => N.validDate(o.availableAfter) && o.availableAfter < asOf)
    .sort(({ o: a, i: ia }, { o: b, i: ib }) => b.availableAfter.localeCompare(a.availableAfter)
      || revisionTime(b) - revisionTime(a)
      || ((BigInt(b.filingId) > BigInt(a.filingId)) ? 1 : (b.filingId === a.filingId ? 0 : -1))
      || ib - ia)[0]?.o || null;
}

function compareTicker(ticker, snapshot, store, asOf, ends) {
  const canonical = store.aliases[ticker] || null;
  const observations = store.companies[canonical]?.quarterly || {};
  const parsed = yahooQuarters(snapshot);
  const meta = snapshot?.meta || {}, fx = meta.fxRateApplied;
  const baseError = !snapshot ? 'Snapshot fehlt' : meta.ticker !== ticker ? 'Snapshot-Ticker widerspricht Dateiname'
    : meta.reportingCurrencyOriginal !== 'INR' || meta.reportingCurrency !== 'USD' ? 'Yahoo-Waehrungsbasis ist nicht INR nach USD'
      : !Number.isFinite(fx) || fx <= 0 ? 'fxRateApplied fehlt oder ist ungueltig' : parsed.error;
  // Fetched, but the firm files standalone figures only (never used here): its own category.
  const standaloneOnly = canonical && !store.companies[canonical] && emptyReasonOf(store, canonical) === 'standalone-only';
  const rows = [];
  for (const end of ends) {
    const stored = observations[end] || [], nse = latestAvailable(stored, asOf), yahoo = parsed.quarters.get(end);
    const value = yahoo?.value;
    const hasYahoo = Number.isFinite(value) && value >= 0;
    const row = { ticker, canonical, periodEnd: end, category: 'unchecked', reason: null,
      nseINR: nse?.revenue ?? null, basis: null, yahooUSD: hasYahoo ? value : null, nseUSD: null, relativeDifference: null };
    if (standaloneOnly) { row.category = 'standalone-only'; row.reason = 'NSE: nur Einzelabschluss gemeldet'; }
    else if (baseError) row.reason = baseError;
    else if (!canonical) row.reason = 'Keine eindeutige NSE-Zuordnung';
    else if (stored.length && !nse) row.reason = 'Meldung erst ab folgendem NSE-Handelstag verwendbar';
    else if (yahoo?.error && hasYahoo) row.reason = yahoo.error;
    else if (value != null && !hasYahoo) row.reason = 'Yahoo-Umsatz ungueltig';
    else if (!nse && !hasYahoo) row.reason = 'Beide Quellen ohne Quartalswert';
    else if (!nse) row.category = 'yahoo-only';
    else if (nse.currency !== 'INR' || nse.duration !== '3M' || !nse.consolidated
        || nse.element !== 'RevenueFromOperations' || nse.multiplier !== 1 || !Number.isFinite(nse.revenue) || nse.revenue < 0) {
      row.reason = 'NSE-Beobachtung verletzt Einheit, Periode oder Umsatzbegriff';
    } else if (!hasYahoo) row.category = 'nse-only';
    else {
      row.basis = 'as-filed';
      row.net = nse.revenueNetOfExcise;
      row.nseUSD = nse.revenue * fx;
    }
    rows.push(row);
  }
  // Excise: the filing gives revenue with and without it; Yahoo uses one of the two per firm
  // (ABDL net, CHENNPETRO gross on 04.12.2026, net on 11.11.). ONE basis per firm, chosen by
  // the majority of its comparable quarters (tie: as filed), never quarter by quarter.
  const diff = (usd, y) => (y === 0 ? (usd === 0 ? 0 : null) : Math.abs(usd - y) / Math.abs(y));
  const ok = d => d != null && d <= 0.01 + 1e-12;
  const both = rows.filter(r => r.nseUSD != null && r.net != null);
  const netWins = both.filter(r => ok(diff(r.net * fx, r.yahooUSD))).length > both.filter(r => ok(diff(r.nseUSD, r.yahooUSD))).length;
  for (const row of rows) {
    if (row.nseUSD == null) { delete row.net; continue; }
    if (netWins && row.net != null) { row.basis = 'net-of-excise'; row.nseUSD = row.net * fx; }
    delete row.net;
    row.relativeDifference = diff(row.nseUSD, row.yahooUSD);
    row.category = ok(row.relativeDifference) ? 'agree' : 'disagree';
  }
  // R1: NBFC, bank and insurer templates define revenue differently from every vendor (e.g. income
  // net of interest). Their rows leave the rate; legacyCategory keeps the old comparison.
  if (canonical && N.financialTemplate(store.companies[canonical])) {
    for (const row of rows) if (['agree', 'disagree', 'nse-only'].includes(row.category)) {
      row.legacyCategory = row.category; row.category = 'financial-template';
    }
  }
  return rows;
}

function summarize(rows, legacy = false) {
  const cat = r => (legacy && r.legacyCategory) || r.category;
  const counts = Object.fromEntries(CATEGORIES.map(k => [k, rows.filter(r => cat(r) === k).length]));
  const comparable = counts.agree + counts.disagree;
  return { ...counts, comparable, agreeShare: comparable ? counts.agree / comparable : null,
    thresholdPassed: comparable > 0 && counts.agree / comparable >= 0.95 };
}

/** R2 leave-one-out per firm: hide one comparable quarter; it counts when at least LOO_MIN_CONTROLS other
 * comparable quarters of the firm all agree, and hits when the hidden one agrees too. Scopes: newest
 * (after the year-ago quarter) and yearAgo (the fill target); R3 drops restatement-flagged firms from
 * yearAgo, as pairStatus never fills them there. Each scope has its own 95 % gate. */
function leaveOneOut(byFirm, yearAgo, flagged) {
  const scopes = { all: [], newest: [], yearAgo: [] };
  for (const [ticker, rows] of byFirm) {
    const comparable = rows.filter(r => r.category === 'agree' || r.category === 'disagree');
    for (const hidden of comparable) {
      const others = comparable.filter(r => r !== hidden);
      if (others.length < LOO_MIN_CONTROLS || !others.every(r => r.category === 'agree')) continue;
      const hit = { ticker, periodEnd: hidden.periodEnd, agree: hidden.category === 'agree' };
      scopes.all.push(hit);
      if (hidden.periodEnd > yearAgo) scopes.newest.push(hit);
      if (hidden.periodEnd === yearAgo && !flagged.has(ticker)) scopes.yearAgo.push(hit);
    }
  }
  const rate = list => {
    const agree = list.filter(h => h.agree).length;
    return { checked: list.length, agree, share: list.length ? agree / list.length : null,
      thresholdPassed: list.length > 0 && agree / list.length >= 0.95,
      misses: list.filter(h => !h.agree).map(h => h.ticker + ' ' + h.periodEnd) };
  };
  return Object.fromEntries(Object.entries(scopes).map(([k, list]) => [k, rate(list)]));
}

/** Restatement signal on the observations usable on asOf only (T7).
 * @param {object} store NSE store @param {string|null} canonical @param {string} asOf */
function restatementAt(store, canonical, asOf) {
  const quarterly = {};
  for (const [end, list] of Object.entries(store.companies[canonical]?.quarterly || {})) {
    const o = latestAvailable(list, asOf);
    if (o) quarterly[end] = [o];
  }
  const ytdIssues = Object.values(quarterly).filter(([o]) => o.ytdIssue != null).length;
  return { ...N.restatementSignal({ quarterly }), ytdIssues };
}

/** Three states of the restatement signal: only a computed gap without flag is clean.
 * restatementSignal returns {flag: false, gap: null} when it cannot run; that is unchecked, never clean.
 * @param {object} r restatementSignal result */
const restatementState = r => r?.flag === true ? 'restated' : Number.isFinite(r?.gap) ? 'clean' : 'unchecked';

function pairStatus(rows, current, yearAgo, restatement = { flag: false }) {
  const a = rows.find(r => r.periodEnd === current), b = rows.find(r => r.periodEnd === yearAgo);
  const available = r => r && ['agree', 'nse-only', 'yahoo-only'].includes(r.category);
  const holes = [a, b].filter(r => r?.category === 'nse-only').length;
  // Every existing vendor quarter in the window must have a matching NSE control.
  // Empty on both sides is not a control, but it is also not a stored quarter.
  const controls = rows.filter(r => ![current, yearAgo].includes(r.periodEnd) && (r.nseINR != null || r.yahooUSD != null));
  const pairedControls = [a, b].filter(r => r && r.category !== 'nse-only');
  const guards = controls.concat(pairedControls);
  // R2: at least LOO_MIN_CONTROLS agreeing controls, as in the leave-one-out measure.
  const gate = guards.length >= LOO_MIN_CONTROLS && guards.every(r => r.category === 'agree');
  const holePeriod = holes === 1 ? [a, b].find(r => r?.category === 'nse-only').periodEnd : null;
  // R3: only a firm checked and clean fills its year-ago quarter; restated or unchecked never does.
  const state = restatementState(restatement);
  const restated = holePeriod === yearAgo && state !== 'clean';
  return { pairAvailable: available(a) && available(b), emptyQuarterCount: holes, holePeriod,
    restatementFlag: restatement.flag === true, restatementState: state, restatementGap: restatement.gap ?? null,
    companyGatePassed: gate,
    wouldFillBeforeGlobalGate: available(a) && available(b) && holes === 1 && gate && !restated };
}

function buildReport({ store, stocks, snapshotFor, cohort, asOf, current = '2026-09-30' }) {
  if (!N.validDate(asOf) || !N.validDate(current)) throw new Error('Berichtsdatum ungueltig');
  const tomorrow = new Date(Date.parse(asOf) + 86400000).toISOString().slice(0, 10);
  const ends = quarterEndsBefore(tomorrow, 8);
  if (!ends.includes(current)) throw new Error('Zielquartal liegt ausserhalb der letzten acht Quartale');
  const yearAgo = String(Number(current.slice(0, 4)) - 1) + current.slice(4);
  const tickers = [...new Set(stocks.filter(s => /\.(NS|BO)$/.test(s.ticker)).map(s => s.ticker))].sort();
  const allTickers = [...new Set([...tickers, ...cohort.tickers])];
  const byTicker = new Map(allTickers.map(t => [t, compareTicker(t, snapshotFor(t), store, asOf, ends)]));
  const watchlistRows = tickers.flatMap(t => byTicker.get(t));
  const cohortRows = cohort.tickers.flatMap(t => byTicker.get(t));
  // One denominator per company/quarter. Prefer its native NSE listing, never count
  // the same filing twice merely because both .NS and .BO occur in the watchlist.
  const canonicalTickers = tickers.filter(t => store.aliases[t] === t);
  const canonicalRows = canonicalTickers.flatMap(t => byTicker.get(t));
  const companySummary = summarize(canonicalRows);
  const restatement = new Map(canonicalTickers.map(t => [t, restatementAt(store, t, asOf)]));
  const flagged = new Set([...restatement].filter(([, r]) => r.flag).map(([t]) => t));
  // Year-ago scope holds checked-and-clean firms only, as pairStatus fills nothing else there.
  const notClean = new Set([...restatement].filter(([, r]) => restatementState(r) !== 'clean').map(([t]) => t));
  const leave = leaveOneOut(new Map(canonicalTickers.map(t => [t, byTicker.get(t)])), yearAgo, notClean);
  const pairs = cohort.tickers.map(ticker => ({ ticker,
    ...pairStatus(byTicker.get(ticker), current, yearAgo,
      restatement.get(store.aliases[ticker]) || restatementAt(store, store.aliases[ticker], asOf)) }));
  // Each fill is gated by the leave-one-out rate of its own scope (year-ago vs newest quarters).
  const scopePassed = p => (p.holePeriod === yearAgo ? leave.yearAgo : leave.newest).thresholdPassed;
  return { mode: 'shadow', asOf, current, yearAgo, cohortDataDate: cohort.dataDate,
    cohortTickers: cohort.tickers.length, watchlistTickers: tickers.length, canonicalCompanies: canonicalTickers.length,
    watchlistSummary: summarize(watchlistRows), companySummary, cohortSummary: summarize(cohortRows),
    // Old global rate (all firms incl. financial templates, every comparable quarter), for comparison only.
    legacyCompanySummary: summarize(canonicalRows, true),
    leaveOneOut: leave,
    restatement: { checked: [...restatement.values()].filter(r => restatementState(r) !== 'unchecked').length, flagged: [...flagged].sort(),
      unchecked: [...restatement.values()].filter(r => restatementState(r) === 'unchecked').length,
      ytdIssue: [...restatement.values()].filter(r => r.ytdIssues > 0).length },
    pairAvailable: pairs.filter(p => p.pairAvailable).length,
    wouldFillBeforeGlobalGate: pairs.filter(p => p.wouldFillBeforeGlobalGate).length,
    wouldFill: pairs.filter(p => p.wouldFillBeforeGlobalGate && scopePassed(p)).length,
    restatementUnchecked: pairs.filter(p => p.restatementState === 'unchecked').length,
    step3Enabled: false, pairs, cohortRows, watchlistRows };
}

function render(report) {
  const percent = n => n == null ? 'nicht messbar' : (n * 100).toFixed(2).replace('.', ',') + ' %';
  const lines = ['# NSE-Schattenvergleich', '', `Stand ${report.asOf}; Zielquartal ${report.current}; keine Board-Aenderung.`, '',
    `| Auswahl | ${CATEGORIES.join(' | ')} | Anteil agree |`,
    `| --- | ${CATEGORIES.map(() => '---:').join(' | ')} | ---: |`];
  for (const [label, s] of [['Firmen, je Quartal einmal', report.companySummary],
    ['Alte Gesamtquote (mit Finanzvorlagen, nur zum Vergleich)', report.legacyCompanySummary],
    [`Beobachtungsliste (${report.watchlistTickers} Notierungen)`, report.watchlistSummary],
    [`Befund (${report.cohortTickers} Zeilen)`, report.cohortSummary]]) {
    lines.push(`| ${label} | ${CATEGORIES.map(k => s[k]).join(' | ')} | ${percent(s.agreeShare)} |`);
  }
  const loo = report.leaveOneOut;
  lines.push('', '| Auslassprobe (mindestens 2 uebrige Quartale der Firma passen) | geprueft | agree | Anteil | 95-%-Tor |',
    '| --- | ---: | ---: | ---: | --- |');
  for (const [label, s] of [[`Neueste Quartale (nach ${report.yearAgo})`, loo.newest],
    [`Vorjahresquartal ${report.yearAgo} (ohne Firmen mit Anpassungssignal)`, loo.yearAgo], ['Alle Quartale', loo.all]]) {
    lines.push(`| ${label} | ${s.checked} | ${s.agree} | ${percent(s.share)} | ${s.thresholdPassed ? 'bestanden' : 'nicht bestanden'} |`);
  }
  lines.push('', `Anpassungssignal (Jahreswert minus Quartal gegen gespeicherte Vorquartale, 0,1 %): ${report.restatement.checked} Firmen pruefbar, `
    + `${report.restatement.flagged.length} markiert: ${report.restatement.flagged.join(', ') || 'keine'}, `
    + `${report.restatement.unchecked} ungeprueft (fuellen nie), ${report.restatement.ytdIssue} mit unlesbarem Jahreswert.`,
  `Septemberpaar vorhanden: ${report.pairAvailable}/${report.cohortTickers}.`,
    `Mit allen Firmenkontrollen fuellbar: ${report.wouldFillBeforeGlobalGate}/${report.cohortTickers}; nach dem 95-%-Tor des eigenen Zeitraums: ${report.wouldFill}/${report.cohortTickers}; ohne pruefbares Anpassungssignal: ${report.restatementUnchecked}.`,
    'Der Anteil misst nur vergleichbare Firmenquartale. Fehlende Gegenwerte stehen getrennt in nse-only und yahoo-only; unchecked nennt den Grund.',
    'T7: Kein Wert am Meldetag. availableAfter beruecksichtigt Revisionen; der spaetere Leser muss den NSE-Handelskalender beachten.',
    'Schritt 3 ist nicht aktiviert. Ein kleiner Ausschnitt ersetzt keinen vollstaendigen Quellenlauf.', '');
  for (const [title, rows] of [['Befundzeilen', report.cohortRows], ['Gesamte indische Beobachtungsliste', report.watchlistRows]]) {
    lines.push('## ' + title, '', '| Ticker | Quartal | Kategorie | Abweichung | Grund |', '| --- | --- | --- | ---: | --- |');
    for (const row of rows) lines.push(`| ${row.ticker} | ${row.periodEnd} | ${row.category} | ${percent(row.relativeDifference)} | ${row.reason || ''} |`);
    lines.push('');
  }
  return lines.join('\n');
}

function main(opts = {}) {
  const store = loadStore(opts.store || DEFAULT_OUT);
  if (!store) throw new Error('NSE-Speicher fehlt');
  const wl = loadWatchlist(opts.watchlist || path.join(ROOT, 'watchlist.json'));
  if (wl.error || wl.shape === 'invalid') throw new Error('Beobachtungsliste unlesbar');
  const cohort = JSON.parse(fs.readFileSync(opts.cohort || path.join(ROOT, 'tests/fixtures/nse-quarters/cohort-2026-11-11.json'), 'utf8'));
  if (!Array.isArray(cohort.tickers) || new Set(cohort.tickers).size !== cohort.tickers.length) throw new Error('Befundliste ungueltig');
  const snapshots = opts.snapshots || path.join(ROOT, 'snapshots');
  const snapshotFor = ticker => {
    try { return JSON.parse(fs.readFileSync(path.join(snapshots, safeSnapshotFilename(ticker)), 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  };
  const report = buildReport({ store, stocks: wl.stocks, snapshotFor, cohort,
    asOf: opts.asOf || new Date().toISOString().slice(0, 10), current: opts.current });
  // Reports are evidence: never overwrite an earlier run.
  if (opts.json) fs.writeFileSync(opts.json, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  (opts.log || console.log)(render(report));
  return report;
}

if (require.main === module) {
  try {
    const opts = {}, allowed = new Set(['store', 'watchlist', 'cohort', 'snapshots', 'as-of', 'current', 'json']);
    for (const arg of process.argv.slice(2)) {
      const m = /^--([^=]+)=(.+)$/.exec(arg);
      if (!m || !allowed.has(m[1])) throw new Error('Unbekanntes Argument: ' + arg);
      opts[m[1] === 'as-of' ? 'asOf' : m[1]] = m[2];
    }
    main(opts);
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
module.exports = { emptyReasonOf, yahooQuarters, latestAvailable, compareTicker, summarize, leaveOneOut, restatementAt, restatementState, pairStatus, buildReport, render, main };
