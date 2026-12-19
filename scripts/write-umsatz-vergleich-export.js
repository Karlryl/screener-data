#!/usr/bin/env node
'use strict';
/**
 * W7 (Karl 22.11.2026, built 19.12.2026): additive comparison list next to HyperGrowth,
 * "Top 20 je Branche nach Umsatzwachstum des jüngsten Quartals".
 *
 *   node scripts/write-umsatz-vergleich-export.js           # build v1/vergleich/umsatzwachstum.json
 *   node scripts/write-umsatz-vergleich-export.js --check   # rebuild in memory and validate the written file, exit 1 on breach
 *
 * READS only the FINISHED v1 export (after its contract gate): v1/index.json, v1/full/<branch>.json and, optional,
 * v1/waechter/plausibilitaet.json. WRITES only v1/vergleich/umsatzwachstum.json (atomic). It never touches a board
 * file, a score, a rank or any other export file: the list is a plain sort, not a score, and nothing reads it back.
 *
 * Method = SORT of the pre-registered backtest S8 (C:\Users\Anwender\.codex\reports\s8-maschinenzaehlung-2026-11-22,
 * vorregistrierung.md "Cells and eligibility" and code/auswertung.js buildPools/pickSort), as the Codex review of
 * 19.12.2026 asked for the live list: per board the full scored cohort of BOTH tracks merged; the row's growth leg is
 * the newest quarter against the year-ago quarter (revGrowthBasis 'quarter'); quarter end at most 183 days before the
 * data day; year-ago quarter end 365 +- 15 days earlier (display and source ends both); both revenues positive (the
 * engine requires the prior quarter > 0, so growth > -100 % means the current quarter is > 0 too); market cap at least
 * the board floor of 800 M USD; 20 places by growth descending; no 10/10 lane quota and no minimum growth; an empty
 * list with a note when fewer than 40 rows qualify.
 * Deviations from the checked backtest, named in the file itself (HINWEISE): the live board is global while the backtest
 * covered US 10-K/10-Q filers only; tie-break by ticker (the export carries no CIK); secondary listings of the same issuer
 * (rankGrund 'dupIssuer') are left out, which the CIK-keyed backtest did implicitly; half-year reporters have no
 * quarter leg and are not in the pool.
 */
const fs = require('node:fs');
const path = require('node:path');
const { writeJsonAtomic } = require('../lib/atomic-write.js');
const { dataDay } = require('../lib/annual-pairs.js');

const ROOT = path.resolve(__dirname, '..');
const V1_DIR = path.join(ROOT, 'outputs', 'findash-export', 'v1');
const REL_FILE = path.join('vergleich', 'umsatzwachstum.json');
const SCHEMA = 'findash-export/v1';
const KIND = 'vergleich-umsatzwachstum';
const LIST_SIZE = 20, MIN_POOL = 40, MAX_AGE_DAYS = 183, YEAR_DAYS = 365, PAIR_TOL_DAYS = 15;
const FLOOR_USD = require('../configs/market-cap-floors.json').mainUsd;
const MAX_BYTES = 1_000_000;
const DAY_MS = 864e5;
const TITEL = 'Top 20 je Branche nach Umsatzwachstum des jüngsten Quartals';
const BESCHREIBUNG = 'Diese Vergleichsliste sortiert je Branche alle bewerteten Firmen ab 800 Mio. USD Börsenwert nur nach dem Umsatzwachstum ihres jüngsten gemeldeten Quartals gegenüber dem gleichen Quartal des Vorjahres; sie ist kein Score und ändert nichts an HyperGrowth.';
const HINWEISE = [
  'Die rückwärts geprüfte Fassung (22.11.2026, von Codex am 19.12.2026 geprüft) umfasste nur US-Firmen mit 10-K/10-Q-Meldungen; das Board hier ist weltweit.',
  'Bei gleichem Wachstum entscheidet das Kürzel, in der geprüften Fassung die SEC-Nummer (CIK).',
  'Zweitnotierungen derselben Firma (Rang-Grund dupIssuer) zählen nicht mit; Firmen, die nur Halbjahre melden, haben kein Quartalswachstum und fehlen.',
  'Das Wachstum ist die Zahl des Boards; steht bei einer Zeile ein Hinweis, gilt er auch hier.',
];
// Watcher codes that speak about a number this list shows (growth) or about the same firm twice.
const WATCHER_CODES = new Set(['wachstum-extrem', 'doppelte-firma']);
const ROW_KEYS = ['platz', 'ticker', 'name', 'country', 'track', 'marketCap', 'marketCapCurrency', 'revGrowthYoYPct',
  'revGrowthPeriodEnd', 'revGrowthPriorPeriodEnd', 'zeitraum', 'hyperGrowthRang', 'hinweise'];
const EXCLUSION_KEYS = ['zweitnotierung', 'keinQuartal', 'quartalZuAlt', 'vorjahrAbstand', 'umsatzNichtPositiv', 'unterBoersenwertGrenze'];

const isDay = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && new Date(Date.parse(v + 'T00:00:00Z')).toISOString().slice(0, 10) === v;
const days = (later, earlier) => Math.round((Date.parse(later + 'T00:00:00Z') - Date.parse(earlier + 'T00:00:00Z')) / DAY_MS);
const tag = d => d.split('-').reverse().join('.');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const pairOk = (end, prior) => isDay(end) && isDay(prior) && Math.abs(days(end, prior) - YEAR_DAYS) <= PAIR_TOL_DAYS;

/**
 * Why a cohort row is not in the pool, or null when it qualifies. Order = the order of EXCLUSION_KEYS.
 * @param {object} row Row of v1/full/<branch>.json.
 * @param {string} day Data day YYYY-MM-DD.
 * @returns {string|null} One of EXCLUSION_KEYS, or null.
 */
function exclusionOf(row, day) {
  if (row.rankGrund === 'dupIssuer') return 'zweitnotierung';
  if (row.revGrowthBasis !== 'quarter' || !Number.isFinite(row.revGrowthYoYPct)) return 'keinQuartal';
  if (!isDay(row.revGrowthPeriodEnd) || days(day, row.revGrowthPeriodEnd) > MAX_AGE_DAYS || days(day, row.revGrowthPeriodEnd) < 0) return 'quartalZuAlt';
  if (!pairOk(row.revGrowthPeriodEnd, row.revGrowthPriorPeriodEnd)
    || !pairOk(row.revGrowthSourcePeriodEnd, row.revGrowthSourcePriorPeriodEnd)) return 'vorjahrAbstand';
  if (!(row.revGrowthYoYPct > -100)) return 'umsatzNichtPositiv';
  if (!(Number.isFinite(row.marketCap) && row.marketCap >= FLOOR_USD)) return 'unterBoersenwertGrenze';
  return null;
}

/**
 * Caveats the board row already carries for the numbers shown here, copied verbatim, plus the plausibility watcher's
 * cases for the same board and ticker.
 * @param {object} row Board row.
 * @param {object[]} watcherCases Watcher cases of this board and ticker.
 * @returns {{quelle:string, text:string}[]} Notes, possibly empty.
 */
function hinweiseOf(row, watcherCases) {
  const out = [];
  if (row.g31Hinweis?.reason) out.push({ quelle: 'g31Hinweis', text: row.g31Hinweis.reason });
  if (row.newerPeriod?.hint) out.push({ quelle: 'newerPeriod', text: row.newerPeriod.hint });
  if (typeof row.revGrowthReason === 'string' && row.revGrowthReason) out.push({ quelle: 'revGrowthReason', text: row.revGrowthReason });
  const flags = Array.isArray(row.valueFlags) ? row.valueFlags.filter(f => f.field === 'revenueQ' || f.field === 'marketCap') : [];
  if (flags.length) {
    const first = flags.map(f => f.firstSeen).filter(isDay).sort()[0];
    if (first) out.push({ quelle: 'valueFlags', text: `Dieser Wert hat sich seit ${tag(first)} um mehr als das Dreifache verändert und wird noch geprüft.` });
  }
  for (const reason of Array.isArray(row.financialDataReasons) ? row.financialDataReasons : []) {
    if (typeof reason === 'string' && reason) out.push({ quelle: 'financialDataReasons', text: reason });
  }
  for (const c of watcherCases) out.push({ quelle: 'plausibilitaet:' + c.code, text: c.grund });
  return out;
}

/**
 * Builds the comparison list from the finished v1 export. Pure: reads nothing but its arguments.
 * @param {object} input Parsed inputs.
 * @param {object} input.index Parsed v1/index.json.
 * @param {Object<string, object>} input.fullBoards Parsed v1/full/<branch>.json by branch id.
 * @param {object|null} input.watcher Parsed v1/waechter/plausibilitaet.json, or null.
 * @param {string} input.day Data day (RUN_DATE_UTC).
 * @param {string} input.generatedAt Timestamp of this build.
 * @returns {object} The feed written to v1/vergleich/umsatzwachstum.json.
 */
function buildFeed({ index, fullBoards, watcher, day, generatedAt }) {
  if (!isDay(day)) throw new Error('[umsatz-vergleich] no valid data day (RUN_DATE_UTC); nothing is written');
  if (!index || !Array.isArray(index.branches) || !index.branches.length) throw new Error('[umsatz-vergleich] v1/index.json has no branches');
  // The watcher must describe exactly this export, else its cases could belong to another day's rows.
  const watcherUsable = !!watcher && watcher.exportGeneratedAt === index.generated_at && Array.isArray(watcher.faelle)
    && !Object.keys(watcher.gekuerzt || {}).some(code => WATCHER_CODES.has(code));
  const cases = new Map();
  if (watcherUsable) for (const c of watcher.faelle) {
    if (!WATCHER_CODES.has(c.code) || typeof c.grund !== 'string') continue;
    const key = c.board + '|' + c.ticker;
    if (!cases.has(key)) cases.set(key, []);
    cases.get(key).push(c);
  }
  const boards = index.branches.map(branch => {
    const full = fullBoards[branch];
    if (!full || full.branch !== branch || !Array.isArray(full.profitable) || !Array.isArray(full.unprofitable)) {
      throw new Error(`[umsatz-vergleich] full/${branch}.json missing or malformed`);
    }
    if (full.generated_at && index.generated_at && full.generated_at.slice(0, 10) !== index.generated_at.slice(0, 10)) {
      throw new Error(`[umsatz-vergleich] full/${branch}.json is from another export run than index.json`);
    }
    const cohort = [...full.profitable, ...full.unprofitable];
    const ausgeschlossen = Object.fromEntries(EXCLUSION_KEYS.map(k => [k, 0]));
    const pool = [];
    for (const row of cohort) {
      const why = exclusionOf(row, day);
      if (why) ausgeschlossen[why]++; else pool.push(row);
    }
    const seen = new Set();
    for (const row of pool) {
      if (seen.has(row.ticker)) throw new Error(`[umsatz-vergleich] ${branch}: ticker ${row.ticker} twice in the cohort`);
      seen.add(row.ticker);
    }
    pool.sort((a, b) => b.revGrowthYoYPct - a.revGrowthYoYPct || (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0));
    const zuKlein = pool.length < MIN_POOL;
    const rows = zuKlein ? [] : pool.slice(0, LIST_SIZE).map((row, i) => ({
      platz: i + 1,
      ticker: row.ticker,
      name: row.name ?? null,
      country: row.country ?? null,
      track: row.track,
      marketCap: row.marketCap,
      marketCapCurrency: row.marketCapCurrency ?? 'USD',
      revGrowthYoYPct: row.revGrowthYoYPct,
      revGrowthPeriodEnd: row.revGrowthPeriodEnd,
      revGrowthPriorPeriodEnd: row.revGrowthPriorPeriodEnd,
      zeitraum: `Quartal bis ${tag(row.revGrowthPeriodEnd)} gegen Quartal bis ${tag(row.revGrowthPriorPeriodEnd)}`,
      hyperGrowthRang: Number.isInteger(row.rank) ? row.rank : null,
      hinweise: hinweiseOf(row, cases.get(branch + '|' + row.ticker) || []),
    }));
    return {
      branch,
      kohorteZeilen: cohort.length,
      poolZeilen: pool.length,
      ausgeschlossen,
      hinweis: zuKlein ? `Zu wenige Firmen für eine Vergleichsliste: ${pool.length} erfüllen die Regeln, nötig sind ${MIN_POOL}.` : null,
      rows,
    };
  });
  return {
    schema: SCHEMA,
    kind: KIND,
    generated_at: generatedAt,
    exportGeneratedAt: index.generated_at ?? null,
    datenstand: day,
    titel: TITEL,
    beschreibung: BESCHREIBUNG,
    hinweise: HINWEISE,
    regeln: { listenGroesse: LIST_SIZE, mindestPool: MIN_POOL, maxQuartalsAlterTage: MAX_AGE_DAYS,
      vorjahrAbstandTage: [YEAR_DAYS - PAIR_TOL_DAYS, YEAR_DAYS + PAIR_TOL_DAYS], boersenwertGrenzeUsd: FLOOR_USD,
      basis: 'quarter', gleichstand: 'ticker' },
    plausibilitaetGelesen: watcherUsable,
    boards,
  };
}

/**
 * Checks a feed against its own rules: shape, quarter basis, age against the data day, year-ago distance, positive
 * revenues, floor, sort order, list size, labels, the empty-with-note case, and the byte limit.
 * @param {object} feed Parsed feed.
 * @param {number} bytes Serialized size.
 * @returns {string[]} Problems, empty when valid.
 */
function validate(feed, bytes) {
  const errs = [];
  const err = m => errs.push(m);
  if (!feed || feed.schema !== SCHEMA || feed.kind !== KIND) return ['schema/kind wrong'];
  if (bytes > MAX_BYTES) err(`file has ${bytes} bytes, limit ${MAX_BYTES}`);
  if (!isDay(feed.datenstand)) err('datenstand is not a day');
  if (feed.titel !== TITEL || feed.beschreibung !== BESCHREIBUNG) err('title or description changed');
  if (!Array.isArray(feed.boards) || !feed.boards.length) return [...errs, 'no boards'];
  for (const b of feed.boards) {
    const at = 'board ' + b.branch;
    if (!Array.isArray(b.rows)) { err(at + ': rows missing'); continue; }
    if (!Number.isInteger(b.poolZeilen) || !Number.isInteger(b.kohorteZeilen) || b.poolZeilen > b.kohorteZeilen) err(at + ': pool counts wrong');
    const excl = EXCLUSION_KEYS.reduce((s, k) => s + (Number.isInteger(b.ausgeschlossen?.[k]) ? b.ausgeschlossen[k] : NaN), 0);
    if (excl + b.poolZeilen !== b.kohorteZeilen) err(at + ': cohort = pool + exclusions does not hold');
    if (b.poolZeilen < MIN_POOL) {
      if (b.rows.length || typeof b.hinweis !== 'string' || !b.hinweis) err(at + ': pool below minimum needs an empty list with a note');
      continue;
    }
    if (b.hinweis !== null) err(at + ': note on a full list');
    if (b.rows.length !== Math.min(LIST_SIZE, b.poolZeilen)) err(at + `: ${b.rows.length} rows, expected ${Math.min(LIST_SIZE, b.poolZeilen)}`);
    const tickers = new Set();
    b.rows.forEach((r, i) => {
      const w = `${at} row ${i + 1} ${r?.ticker}`;
      const keys = Object.keys(r || {});
      if (keys.join() !== ROW_KEYS.join()) err(w + ': keys ' + keys.join());
      if (r.platz !== i + 1) err(w + ': platz');
      if (tickers.has(r.ticker)) err(w + ': duplicate ticker');
      tickers.add(r.ticker);
      if (!['profitable', 'unprofitable'].includes(r.track)) err(w + ': track');
      if (!(Number.isFinite(r.revGrowthYoYPct) && r.revGrowthYoYPct > -100)) err(w + ': growth not finite or revenue not positive');
      if (!(Number.isFinite(r.marketCap) && r.marketCap >= FLOOR_USD)) err(w + ': market cap below floor');
      if (r.marketCapCurrency !== 'USD') err(w + ': market cap not in USD');
      if (!isDay(r.revGrowthPeriodEnd) || !isDay(feed.datenstand) || days(feed.datenstand, r.revGrowthPeriodEnd) > MAX_AGE_DAYS
        || days(feed.datenstand, r.revGrowthPeriodEnd) < 0) err(w + ': quarter older than ' + MAX_AGE_DAYS + ' days or undated');
      if (!pairOk(r.revGrowthPeriodEnd, r.revGrowthPriorPeriodEnd)) err(w + ': year-ago quarter not 365 +- 15 days earlier');
      if (isDay(r.revGrowthPeriodEnd) && isDay(r.revGrowthPriorPeriodEnd)
        && r.zeitraum !== `Quartal bis ${tag(r.revGrowthPeriodEnd)} gegen Quartal bis ${tag(r.revGrowthPriorPeriodEnd)}`) err(w + ': period label');
      if (r.hyperGrowthRang !== null && !Number.isInteger(r.hyperGrowthRang)) err(w + ': hyperGrowthRang');
      if (!Array.isArray(r.hinweise) || r.hinweise.some(h => typeof h?.quelle !== 'string' || typeof h?.text !== 'string' || !h.text)) err(w + ': hinweise');
      const prev = b.rows[i - 1];
      if (prev && (prev.revGrowthYoYPct < r.revGrowthYoYPct || (prev.revGrowthYoYPct === r.revGrowthYoYPct && prev.ticker > r.ticker))) err(w + ': not sorted');
    });
  }
  return errs;
}

function loadInputs(v1Dir) {
  const index = readJson(path.join(v1Dir, 'index.json'));
  const fullBoards = Object.fromEntries((index.branches || []).map(id => [id, readJson(path.join(v1Dir, 'full', id + '.json'))]));
  const watcherFile = path.join(v1Dir, 'waechter', 'plausibilitaet.json');
  let watcher = null;
  if (fs.existsSync(watcherFile)) {
    try { watcher = readJson(watcherFile); } catch (e) { console.warn('::warning::[umsatz-vergleich] plausibilitaet.json unreadable, rows carry no watcher notes: ' + e.message); }
  }
  return { index, fullBoards, watcher };
}

/**
 * Writes v1/vergleich/umsatzwachstum.json from the finished export in v1Dir.
 * @param {object} [opts] Options.
 * @param {string} [opts.v1Dir] Export directory (default outputs/findash-export/v1).
 * @param {string|null} [opts.day] Data day (default RUN_DATE_UTC).
 * @param {string} [opts.generatedAt] Timestamp (default now).
 * @returns {{file:string, feed:object}} Written path and feed.
 */
function build({ v1Dir = V1_DIR, day = dataDay(), generatedAt = new Date().toISOString() } = {}) {
  if (!isDay(day)) throw new Error('[umsatz-vergleich] no valid data day (RUN_DATE_UTC); nothing is written');
  const feed = buildFeed({ ...loadInputs(v1Dir), day, generatedAt });
  const problems = validate(feed, Buffer.byteLength(JSON.stringify(feed)));
  if (problems.length) throw new Error('[umsatz-vergleich] built feed invalid: ' + problems.slice(0, 5).join('; '));
  const file = path.join(v1Dir, REL_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJsonAtomic(file, feed, { assertFinite: true });
  return { file, feed };
}

/**
 * Validates the written file and checks that a rebuild from the same export gives the same lists.
 * @param {object} [opts] Options.
 * @param {string} [opts.v1Dir] Export directory.
 * @returns {string[]} Problems, empty when valid.
 */
function check({ v1Dir = V1_DIR } = {}) {
  const file = path.join(v1Dir, REL_FILE);
  if (!fs.existsSync(file)) return ['file missing: ' + REL_FILE];
  const bytes = fs.statSync(file).size;
  let feed;
  try { feed = readJson(file); } catch (e) { return ['file does not parse: ' + e.message]; }
  const errs = validate(feed, bytes);
  if (errs.length) return errs;
  const again = buildFeed({ ...loadInputs(v1Dir), day: feed.datenstand, generatedAt: feed.generated_at });
  if (JSON.stringify(again) !== JSON.stringify(feed)) errs.push('file differs from a rebuild from the same export (stale or edited)');
  return errs;
}

function main(argv) {
  if (argv.includes('--check')) {
    const errs = check();
    if (errs.length) { console.error('[umsatz-vergleich] --check FAILED:\n  ' + errs.slice(0, 20).join('\n  ')); return 1; }
    console.log('[umsatz-vergleich] --check OK');
    return 0;
  }
  const { file, feed } = build();
  console.log(`[umsatz-vergleich] ${path.relative(ROOT, file)}: ` + feed.boards.map(b => `${b.branch} ${b.rows.length}/${b.poolZeilen}`).join(', '));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { buildFeed, validate, build, check, exclusionOf, hinweiseOf, REL_FILE, ROW_KEYS, EXCLUSION_KEYS, LIST_SIZE, MIN_POOL, MAX_AGE_DAYS };
