#!/usr/bin/env node
'use strict';
/**
 * scripts/kr-dart-shadow-report.js — read-only comparison of the OpenDART quarterly revenue store (kr.json) with
 * the revenue the board shows for Korean companies on one board day (W2, 19.12.2026). Writes nothing but --out.
 * When the statement store lies next to it (kr-statements.json), a second part counts per line and period how many board
 * listings and firms have a value and how many have which named gap, and compares gross profit with the board; it is
 * written next to --out (<name>-statements.json) after the revenue part.
 *
 * Fourth quarter: the revenue store cannot show whether year and nine months stand on the same scope, so its Q4 is no
 * official value. The statement store can: only a Q4 it confirms (and that is the same difference) is compared; every
 * other one is a cell 'q4-unconfirmed', in no rate. A quarter the statement store withholds is a gap here as well
 * ('statements:' + its gap).
 *
 * Board value: board-history/<day>/<board>.json, row.pit.revenueQ[i] (USD) for row.pit.revenueQEnds[i], converted
 * back to won with the rate the board itself applied (row.pit.fxRateApplied, KRW -> USD), so the comparison is in
 * the filing currency and independent of today's rate. DART value: lib/kr-dart-quarters.js singleQuarters().
 * A quarter agrees when |board - dart| <= tolerance x |dart| (default 1 %, W17 plan 4.1 "Beträge 1 % relativ").
 *
 * Level: firm (OpenDART corp_code), not ticker. A preferred share and its common share are one firm; the firm
 * agrees only when every compared quarter of every ticker agrees, and disagrees when any one disagrees.
 * A year whose filed year-to-date chain contradicts itself is outside the rate in both directions: its cells are
 * 'contradicted-year' (would agree) or 'contradicted-year-differs', both counted and named.
 * Coverage (decides whether the threshold is judged at all): compared firms / board firms, where firms without a
 * mapping and firms not fetched yet stay in the denominator. Only financials-board firms and firms known to have no
 * December fiscal year are outside it; both are named in the report.
 * Not in the rate (own categories, counted): firms without a mapping, without a December fiscal year, not fetched
 * yet, firms whose fiscal year end month changed (stored quarters stay as labelled; they stay in the coverage base),
 * firms on the financials board (banks, brokers, insurers file operating revenue 영업수익 with interest and
 * commission income, another concept than the board's revenue; the label alone cannot be the test, because
 * biotech and platform firms print 영업수익 for ordinary revenue, measured 19.12.2026 on 올릭스 and 카카오페이),
 * and firms where no quarter could be compared (only gaps or only one side).
 *
 * Usage: node scripts/kr-dart-shadow-report.js [--store=<kr.json>] [--board-dir=<board-history/day>] [--out=<file>]
 *        [--tolerance=0.01]
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const K = require(path.join(ROOT, 'lib/kr-dart-quarters.js'));
const { readStatements, unprovenIds, ASSUMPTIONS } = require(path.join(ROOT, 'lib/kr-dart-statements.js'));
const { LIVE_STORE, newestBoardDir, statementsFileOf } = require(path.join(ROOT, 'scripts/fetch-kr-dart-quarters.js'));
const { writeFileAtomic } = require(path.join(ROOT, 'lib/atomic-write.js'));
const { isMetadataSnapshot } = require(path.join(ROOT, 'lib/snapshot-fs.js'));

const THRESHOLD = 0.70;   // check threshold of the home sources (W2 decision 18.12., "Prüfschwelle 70 %")
// Builder's choice (19.12.2026), not a W2 decision: the threshold is only judged once at least 80 % of the board firms
// (without financials board and known non-December years) were compared; below that it stays open.
const MIN_COVERAGE = 0.80;
const FINANCIAL_BOARD = 'financials';

/**
 * Board rows of the Korean tickers of one board day: ticker -> {board, pit} (first board wins).
 * @param {string} dir board-history/<day>
 * @returns {Map<string, {board:string, pit:object}>}
 */
function boardRows(dir) {
  const out = new Map();
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json') && !isMetadataSnapshot(n)).sort()) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const rows of Object.values((j && j.cohort) || {})) {
      for (const r of Array.isArray(rows) ? rows : []) {
        if (r && K.krxCode(r.ticker) && !out.has(r.ticker)) out.set(r.ticker, { board: f.replace(/\.json$/, ''), pit: r.pit || null });
      }
    }
  }
  return out;
}

/**
 * Cells of one ticker: one per board quarter end, plus the DART quarters newer than the board's newest.
 * @param {object|null} pit board row pit block
 * @param {Object<string, object>} quarters singleQuarters() of the firm
 * @param {number} tol relative tolerance
 * @param {string} [field] board series, compared over its own period ends
 * @returns {{cells:object[], boardNewest:string|null, dartNewest:string|null, boardError:string|null}}
 */
function compareTicker(pit, quarters, tol, field = 'revenueQ') {
  const cells = [];
  const values = pit && pit[field], ends = pit && pit[field + 'Ends'], fx = pit && pit.fxRateApplied;
  let boardError = null;
  if (!pit) boardError = 'board row without pit block';
  else if (pit.reportingCurrencyOriginal !== 'KRW') boardError = 'board currency is not KRW (' + pit.reportingCurrencyOriginal + ')';
  else if (!Number.isFinite(fx) || fx <= 0) boardError = 'board fxRateApplied missing or invalid';
  else if (!Array.isArray(values) || !Array.isArray(ends) || values.length !== ends.length) boardError = `board ${field} and ${field}Ends missing or of unequal length`;
  const dartEnds = Object.keys(quarters).filter((e) => quarters[e].value != null && !quarters[e].yearContradicted).sort();
  const dartNewest = dartEnds.length ? dartEnds[dartEnds.length - 1] : null;
  if (boardError) return { cells, boardNewest: null, dartNewest, boardError };
  const boardEnds = [];
  ends.forEach((rawEnd, i) => {
    const end = typeof rawEnd === 'string' ? rawEnd.slice(0, 10) : null;
    const v = values[i] && typeof values[i] === 'object' ? values[i].value : values[i];
    const boardKrw = Number.isFinite(v) ? v / fx : null;
    if (end && boardKrw != null) boardEnds.push(end);
    const d = end ? quarters[end] : undefined;
    const cell = { periodEnd: end, boardKrw: boardKrw == null ? null : Math.round(boardKrw), dartKrw: d && d.value != null ? d.value : null };
    if (!end) { cell.cat = 'unchecked'; cell.reason = 'board period end invalid'; }
    else if (!d) { cell.cat = boardKrw == null ? 'unchecked' : 'board-only'; cell.reason = 'no DART quarter stored'; }
    else if (d.gap) { cell.cat = d.computed === undefined ? 'dart-gap' : 'q4-unconfirmed'; cell.reason = d.gap; }
    else if (boardKrw == null) { cell.cat = 'dart-only'; cell.reason = 'board value missing'; }
    else {
      const rel = Math.abs(boardKrw - d.value) / Math.max(Math.abs(d.value), 1);
      cell.relativeDifference = Number(rel.toFixed(6));
      cell.cat = d.yearContradicted ? (rel > tol ? 'contradicted-year-differs' : 'contradicted-year') : rel > tol ? 'disagree' : 'agree';
      if (d.yearContradicted) cell.reason = 'the year-to-date chain of this year contradicts itself';
      if (d.derived) cell.derived = true;
    }
    cells.push(cell);
  });
  const boardNewest = boardEnds.length ? boardEnds.sort()[boardEnds.length - 1] : null;
  // DART quarters after the newest board value that the board has no cell for; a board without any value is older than all
  for (const end of dartEnds) {
    if (end > (boardNewest || '') && !cells.some((c) => c.periodEnd === end)) {
      cells.push({ periodEnd: end, boardKrw: null, dartKrw: quarters[end].value, cat: 'dart-only', reason: boardNewest ? 'newer than the newest board value' : 'the board has no value',
        ...(quarters[end].derived ? { derived: true } : {}) });
    }
  }
  return { cells, boardNewest, dartNewest, boardError: null };
}

/**
 * Firm-level comparison of a kr.json store with one board day.
 * @param {object} store parsed kr.json
 * @param {Map<string, {board:string, pit:object}>} rows boardRows() result
 * @param {number} [tol] relative tolerance (default 0.01)
 * @param {object|null} [statements] parsed statement store: the only source of a confirmed Q4
 * @returns {{summary:object, firms:object[]}}
 */
function compare(store, rows, tol = 0.01, statements = null) {
  const firms = new Map();
  for (const [ticker, row] of rows) {
    const m = store.tickers && store.tickers[ticker];
    const id = m ? m.corpCode : 'ticker:' + ticker;
    if (!firms.has(id)) firms.set(id, { firm: id, corpCode: m ? m.corpCode : null, name: m ? m.name : null, tickers: [], category: null, reason: null, rows: [] });
    const f = firms.get(id);
    f.tickers.push({ ticker, board: row.board, mapping: m ? m.mapping : null });
    // the financials board is outside whether or not the firm is mapped or fetched
    const financial = row.board === FINANCIAL_BOARD;
    if (financial) { f.category = 'financials-board'; f.reason = 'financials board: operating revenue is another concept than board revenue'; }
    if (!m) { if (!financial) { f.category = 'unmatched'; f.reason = 'no OpenDART corp_code for this KRX code'; } continue; }
    const company = store.companies && store.companies[m.corpCode];
    if (!company) { if (f.category !== 'financials-board') { f.category = 'not-fetched'; f.reason = 'company not in kr.json yet'; } continue; }
    if (company.yearEnd) {
      if (f.category !== 'financials-board') {
        f.category = 'fiscal-year-end-changed';
        const seen = company.yearEnd.seen.map((s) => s.accMt), now = seen[seen.length - 1];
        f.reason = now === company.accMt ? `fiscal year end changed to ${seen.filter((m) => m !== now).pop()} and back to the stored month ${now}: check the store`
          : 'fiscal year end changed: stored month ' + company.accMt + ', OpenDART now says ' + now;
      }
      continue;
    }
    // company.json is read for every firm before the first report: an entry without any report was never asked
    const asked = Object.values(company.reports || {}).some((list) => Array.isArray(list) && list.length);
    if (company.accMt === '12' && !asked) { if (f.category !== 'financials-board') { f.category = 'not-fetched'; f.reason = 'no report in kr.json yet'; } continue; }
    if (company.accMt !== '12') { if (f.category !== 'financials-board') { f.category = 'non-december-fy'; f.reason = 'fiscal year ends in month ' + company.accMt; } continue; }
    const quarters = K.singleQuarters(company);
    for (const { end, revenue } of statements ? readStatements(statements.companies[m.corpCode], company).quarters : []) {
      const q = quarters[end];
      if (q && q.computed !== undefined && q.computed === revenue.value) quarters[end] = revenue;
      else if (q && q.value !== null && revenue.value === null) quarters[end] = { ...q, value: null, gap: 'statements:' + revenue.gap };
    }
    if (Object.values(quarters).some((q) => q.yearContradicted)) f.contradictedYear = true;
    const r = compareTicker(row.pit, quarters, tol);
    f.rows.push({ ticker, ...r });
  }
  const cellCount = {};
  let freshDart = 0;
  for (const f of firms.values()) {
    if (f.category) continue;
    const cells = f.rows.flatMap((r) => r.cells);
    for (const c of cells) cellCount[c.cat] = (cellCount[c.cat] || 0) + 1;
    const dis = cells.some((c) => c.cat === 'disagree');
    const agr = cells.some((c) => c.cat === 'agree');
    f.category = dis ? 'disagree' : agr ? 'agree' : 'not-compared';
    if (f.category === 'not-compared') {
      f.reason = cells.some((c) => String(c.cat).startsWith('contradicted-year')) ? 'only quarters of a year with a contradictory year-to-date chain'
        : f.rows.map((r) => r.boardError).filter(Boolean)[0] || 'no quarter with a value on both sides';
    }
    if (f.rows.some((r) => !r.boardError && r.dartNewest && r.dartNewest > (r.boardNewest || ''))) { f.dartNewer = true; freshDart += 1; }
  }
  const byCat = {};
  for (const f of firms.values()) byCat[f.category] = (byCat[f.category] || 0) + 1;
  const compared = (byCat.agree || 0) + (byCat.disagree || 0);
  const rate = (n, d) => (d ? Number((n / d).toFixed(4)) : null);
  const qCompared = (cellCount.agree || 0) + (cellCount.disagree || 0);
  const base = firms.size - (byCat['non-december-fy'] || 0) - (byCat['financials-board'] || 0);
  const coverage = rate(compared, base);
  const judged = compared > 0 && compared / base >= MIN_COVERAGE;
  const named = (cats) => Object.fromEntries(cats.map((c) => [c, [...firms.values()].filter((f) => f.category === c).map((f) => f.name || f.tickers[0].ticker)]));
  const summary = {
    level: 'firm (OpenDART corp_code); a preferred share counts with its common share',
    tolerance: tol,
    threshold: THRESHOLD,
    boardTickers: rows.size,
    boardFirms: firms.size,
    matchedFirms: [...firms.values()].filter((f) => f.corpCode).length,
    unmatchedFirms: [...firms.values()].filter((f) => !f.corpCode).length,
    categories: byCat,
    comparedFirms: compared,
    agreementRate: rate(byCat.agree || 0, compared),
    disagreementRate: rate(byCat.disagree || 0, compared),
    coverageBaseFirms: base,
    boardCoverage: coverage,
    namedOutside: named(['financials-board', 'non-december-fy']),
    namedNotCompared: named(['unmatched', 'not-fetched', 'not-compared', 'fiscal-year-end-changed']),
    firmsWithContradictedYear: [...firms.values()].filter((f) => f.contradictedYear).length,
    minCoverage: MIN_COVERAGE,
    // null = not judged yet (too few firms compared); true/false only from a covered comparison
    passesThreshold: judged ? (byCat.agree || 0) / compared >= THRESHOLD : null,
    notInRate: firms.size - compared,
    quarterLevel: 'board ticker and quarter end: a preferred and its common share are two cells',
    quarterCells: cellCount,
    quarterAgreementRate: rate(cellCount.agree || 0, qCompared),
    firmsWhereDartIsNewer: freshDart,
  };
  return { summary, firms: [...firms.values()] };
}

/**
 * Coverage of the statement store: per line and period end the board listings and firms with a value and, the reverse,
 * with which named gap and which firms (value + gaps = all board listings), and the board gross profit against the filed
 * one. A quarter of a year that contradicts itself is no value here: 'year-contradicted'.
 * @param {object} store parsed revenue store (ticker mapping, fiscal year end)
 * @param {object} statements parsed statement store
 * @param {Map<string, {board:string, pit:object}>} rows boardRows() result
 * @param {number} [tol] relative tolerance (default 0.01)
 * @returns {{listings:number, firms:number, lines:object, grossProfit:object}} lines[line][period end] = {value: {listings, firms}, gaps: {name: {listings, firms, names}}}
 */
function statementCoverage(store, statements, rows, tol = 0.01) {
  const read = [...rows].map(([ticker, { pit }]) => {
    const m = store.tickers[ticker];
    const r = m ? readStatements(statements.companies[m.corpCode], store.companies[m.corpCode]) : { status: 'unmatched', quarters: [], years: [], balance: [] };
    // a year stands beside the quarter that ends on the same day
    const periods = new Map([...r.quarters.map((q) => [q.end, q]), ...r.years.map((y) => ['FY ' + y.end, y]), ...r.balance.map((b) => ['at ' + b.end, b])]);
    return { ticker, firm: m ? m.corpCode : ticker, name: (m && m.name) || ticker, pit, status: r.status, periods };
  });
  const seen = {}; // line -> period -> true, from the firms that have a row
  for (const { periods } of read) for (const [p, row] of periods) for (const n of Object.keys(row)) if (n !== 'end') (seen[n] = seen[n] || {})[p] = true;
  const lines = {};
  for (const [n, periods] of Object.entries(seen)) {
    lines[n] = {};
    for (const p of Object.keys(periods).sort().reverse()) {
      const groups = {};
      for (const r of read) {
        const c = r.periods.get(p) && r.periods.get(p)[n];
        const g = c ? (c.value === null ? c.gap : c.yearContradicted ? 'year-contradicted' : 'value') : r.status === 'ok' ? 'report-not-stored' : r.status;
        groups[g] = groups[g] || { listings: 0, firms: new Map() };
        groups[g].listings += 1; groups[g].firms.set(r.firm, r.name);
      }
      const { value = { listings: 0, firms: 0 }, ...gaps } = Object.fromEntries(Object.entries(groups).map(([g, v]) => [g, { listings: v.listings, firms: v.firms.size, ...(g !== 'value' && { names: [...v.firms.values()].join(', ') }) }]));
      lines[n][p] = { value, gaps };
    }
  }
  const cells = {}, boardErrors = {}, disagree = [];
  for (const r of read) {
    const ours = Object.fromEntries([...r.periods].filter(([p]) => /^\d/.test(p)).map(([p, row]) => [p, row.grossProfit]));
    const c = compareTicker(r.pit, ours, tol, 'grossProfitQ');
    if (c.boardError) (boardErrors[c.boardError] = boardErrors[c.boardError] || []).push(r.ticker);
    for (const x of c.cells) {
      cells[x.cat] = (cells[x.cat] || 0) + 1;
      if (x.cat === 'disagree') disagree.push({ ticker: r.ticker, ...x });
    }
  }
  // year growth withheld because no term number could be read
  const termUnread = [...new Set(read.filter((r) => [...r.periods].some(([p, row]) => p.startsWith('FY') && Object.values(row).some((c) => c.growth && c.growth.gap === 'term-unread'))).map((r) => r.name))];
  return { assumptions: ASSUMPTIONS, unprovenIds: unprovenIds(), termUnread, listings: read.length, firms: new Set(read.map((r) => r.firm)).size, lines,
    grossProfit: { level: 'board listing and quarter end', tolerance: tol, cells, boardErrors, disagree } };
}

/** Second part of the report: prints and writes the coverage of the statement store. */
function reportStatements(statements, store, rows, tol, out, say, key) {
  const res = statementCoverage(store, statements, rows, tol);
  say(`[kr-dart-report] statements: ${res.listings} board listings, ${res.firms} firms; listings/firms with a value, newest three periods, then the most frequent gap`);
  for (const [n, periods] of Object.entries(res.lines)) {
    say(`[kr-dart-report]   ${n}: ` + Object.entries(periods).filter(([p]) => !p.startsWith('FY')).slice(0, 3).map(([p, c]) => {
      const top = Object.entries(c.gaps).sort((a, b) => b[1].listings - a[1].listings)[0];
      return `${p} ${c.value.listings}/${c.value.firms}` + (top ? ` (${top[0]} ${top[1].listings}/${top[1].firms})` : '');
    }).join(', '));
  }
  say(`[kr-dart-report] no term number, so no growth of the year: ${res.termUnread.length} firms ${res.termUnread.join(', ')}`);
  say('[kr-dart-report] assumed: ' + res.assumptions.join('; '));
  say('[kr-dart-report] account ids not yet seen in a recorded real answer: ' + JSON.stringify(res.unprovenIds));
  const g = res.grossProfit;
  say(`[kr-dart-report] board gross profit, quarters of board listings: ${JSON.stringify(g.cells)}; board not comparable ${JSON.stringify(g.boardErrors)}; `
    + `disagree: ${g.disagree.map((d) => d.ticker + ' ' + d.periodEnd).join(', ') || 'none'}`);
  if (out) {
    writeFileAtomic(statementsFileOf(out), K.redactKey(JSON.stringify({ generatedAt: new Date().toISOString(), ...res }, null, 1) + '\n', key));
    say('[kr-dart-report] written ' + statementsFileOf(out));
  }
  return res;
}

function main(argv = process.argv.slice(2), log = (m) => console.log(m)) {
  const key = process.env.OPENDART_API_KEY || process.env.OPENDART_KEY || '';
  const say = (m) => log(K.redactKey(m, key));
  const arg = (n) => { const h = argv.find((a) => a.startsWith('--' + n + '=')); return h ? h.slice(n.length + 3) : null; };
  const storeFile = arg('store') || LIVE_STORE;
  const boardDir = arg('board-dir') || newestBoardDir(path.join(ROOT, 'board-history'));
  const tol = arg('tolerance') ? Number(arg('tolerance')) : 0.01;
  if (!(tol > 0 && tol < 1)) throw new Error('--tolerance must be between 0 and 1');
  if (!fs.existsSync(storeFile)) { say('[kr-dart-report] no store at ' + storeFile + ': nothing to compare'); return null; }
  const store = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
  const rows = boardRows(boardDir);
  const statementsFile = statementsFileOf(storeFile);
  const statements = fs.existsSync(statementsFile) ? JSON.parse(fs.readFileSync(statementsFile, 'utf8')) : null;
  const res = compare(store, rows, tol, statements);
  res.summary.boardDay = path.basename(boardDir);
  res.summary.storeSources = Object.keys(store.sources || {}).length;
  const s = res.summary;
  say(`[kr-dart-report] board day ${s.boardDay}: ${s.boardFirms} Korean board firms (${s.boardTickers} tickers), matched ${s.matchedFirms}, unmatched ${s.unmatchedFirms}; `
    + `compared ${s.comparedFirms}: agree ${s.categories.agree || 0} (${s.agreementRate}), disagree ${s.categories.disagree || 0} (${s.disagreementRate}), `
    + `not in rate ${s.notInRate} ${JSON.stringify(s.categories)}; threshold ${s.threshold} ${s.passesThreshold === null ? `not judged (compared ${s.comparedFirms} of ${s.coverageBaseFirms} board firms, needs ${s.minCoverage})` : s.passesThreshold ? 'passed' : 'not passed'}; `
    + `quarters ${JSON.stringify(s.quarterCells)}; DART newer than board for ${s.firmsWhereDartIsNewer} firms; `
    + `board coverage ${s.boardCoverage}; firms with a contradicted year ${s.firmsWithContradictedYear}; `
    + `outside coverage: ${JSON.stringify(s.namedOutside)}`
    + (s.categories['fiscal-year-end-changed'] ? `; fiscal year end changed: ${JSON.stringify(s.namedNotCompared['fiscal-year-end-changed'])}` : ''));
  const out = arg('out');
  if (out) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    writeFileAtomic(out, K.redactKey(JSON.stringify({ generatedAt: new Date().toISOString(), ...res }, null, 1) + '\n', key));
    say('[kr-dart-report] written ' + out);
  }
  if (statements) reportStatements(statements, store, rows, tol, out, say, key);
  else say('::warning::kr-dart-report: no statement store at ' + statementsFile);
  return res;
}

if (require.main === module) {
  try { main(); } catch (e) { console.error('::error::kr-dart-shadow-report: ' + K.redactKey(e && e.message, process.env.OPENDART_API_KEY || process.env.OPENDART_KEY || '')); process.exitCode = 1; }
}

module.exports = { compare, compareTicker, statementCoverage, boardRows, main, THRESHOLD, MIN_COVERAGE };
