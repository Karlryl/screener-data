'use strict';
/**
 * lib/exchange-quarter-check.js — Tag 1403 (G2b). Read-time cross-check of the vendor's quarterly
 * revenue against the exchange-fed store (external-data/exchange-quarters/{cn,tw,br}.json, Tag 1399; Brazil = CVM
 * ITR/DFP since W7 04.12.2026, revenue line 3.01, the company found through the store's ticker map).
 *
 * Mode (configs/exchange-quarter-policy.json, one setting):
 *   off     the step only removes its own markers (none exist on disk,
 *           the pull never runs it) and returns the input object unchanged.
 *   shadow  computes what it would do (`result`) and returns the snapshot unchanged; used only by
 *           scripts/exchange-check-report.js.
 *   fill-only applies only eligible fills; withholds only together with a fill (S1, policy.withholdThenFill; the committed mode).
 *   active  applies both fills and withholding; not enabled.
 * Every mode first removes the step's own markers and restores the original vendor cells, so a
 * mode change never leaves residue.
 *
 * Guard: for every date-matched year-over-year pair the scoring forms (jahresVergleichIdx), the
 * OLDER quarter is withheld when either quarter misses the exchange figure (0.1 %, statement
 * currency, one revenue line per company). The newest quarter is never withheld (j > i >= 0).
 * Securities firms are their own stratum: vendor and exchange lines differ by definition, so a
 * pair is mixed only when the vendor/exchange ratio of its two quarters differs by more than the
 * tolerance. Banks and insurers stay unchecked. When the level pair (newest quarter) is withheld,
 * the annual pair that growth falls back to is checked against the exchange full years; if it does
 * not agree (or cannot be checked) the growth figure is withheld entirely. A cell of a fill period (2025-09-30)
 * that the vendor delivered after the baseline vintage and that misses the exchange figure is withheld wherever it
 * sits (F5, general stratum); a cell the baseline already carried was on time and is only counted.
 * Fill: an EMPTY or ABSENT vendor cell of a fill period (2025-09-30) gets the exchange single quarter only
 * when every vendor quarter agrees with the store, the vendor's 2025 quarters are unchanged since
 * the board-history vintage before 2026-08-01 (a quarter that vintage does not carry is unproven), the store has no
 * restatement signal, and (once the Q3-2026 reports exist) the Q3-2025 observation was confirmed after the Q3-2026
 * notice date and (China) its first stored confirmation carries an UPDATE_DATE before that notice and equal to the
 * observation's own notice date (sd-quellen 12.11.2026: stored date fields as risk signals, no proof of a common
 * reporting basis of 9M and H1; Codex R-pr124 R3 P1).
 * K2 (policy.printedQ3Check): a China fill blocked only by the missing July row fills when the CNINFO Q3-2026 report
 * prints a comparable Q3-2025 quarter whose rounding band contains the filled Eastmoney value (printedCheck below).
 * K2-TW (policy.printedQ3CheckTw): the same for Taiwan when the MOPS Q3-2026 season prints the prior-year quarter
 * and it agrees with the filled MOPS single quarter (twPrintedCheck below).
 *
 * Brazil (W7): one revenue line (DRE 3.01, a filed three-month row or the year-to-date difference of two filings), store
 * age without the season limit (CVM rebuilds its files weekly, the pass runs every 6 days), and the November rule reads
 * the comparative the next-year Q3 filing prints for the fill quarter: it must equal the stored single quarter, else no
 * fill (a restated quarter is not paired with the new one). The listing index for other listings stays China/Taiwan.
 *
 * Nothing under src/scoring/ changes; readers see the result only through prepareSnapshot, and
 * only in fill-only or active mode.
 */
const fs = require('fs');
const path = require('path');
const policy = require('../configs/exchange-quarter-policy.json');
const S = require('./exchange-quarter-store.js');
const { jahresVergleichIdx, norm } = require('../src/scoring/snapshot.js');
const { revGrowthLeg: shownLeg } = require('./rev-growth-basis.js');
// sd-p2 (29.10.2026): the check judges the index-0 growth selection its level fallback and reason texts are written for;
// the G31 older-quarter-pair walk (lib/g31-recency.js) stays off inside it. Mode and categories are unchanged.
const revGrowthLeg = s => require('./g31-recency.js').withoutOlderPair(() => shownLeg(s));
const financialTable = require('../configs/financial-known-cases.json');
const q4Table = require('../configs/yahoo-q4-known-cases.json');

const ROOT = path.join(__dirname, '..');
const MODES = ['off', 'shadow', 'fill-only', 'active'];
const OWN_CODES = new Set(['exchange-pair-mismatch', 'exchange-annual-mismatch', 'exchange-quarter-mismatch']);
const valueOf = row => typeof row === 'number' ? row : row && typeof row === 'object' ? row.value : row;
const finite = Number.isFinite;
// Lazy: yahoo-q4-known-cases.js requires this file (prepareSnapshot), a top-level require would be circular.
const q4 = () => require('./yahoo-q4-known-cases.js');

/** Validate the policy; a malformed policy fails loudly. @param {object} p @returns {object} */
function validatePolicy(p) {
  if (p?.schemaVersion !== 1 || !MODES.includes(p.mode) || !(p.tolerance > 0 && p.tolerance < 0.01) ||
      (p.printedQ3Check !== undefined && typeof p.printedQ3Check !== 'boolean') ||
      (p.printedQ3CheckTw !== undefined && typeof p.printedQ3CheckTw !== 'boolean') ||
      (p.withholdThenFill !== undefined && typeof p.withholdThenFill !== 'boolean') ||
      !Array.isArray(p.fillPeriods) || !p.fillPeriods.every(d => /^\d{4}-09-30$/.test(d)) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(p.restatementBaselineBefore) ||
      !(p.maxStoreAgeDays > 0) || !(p.maxStoreAgeDaysInSeason > 0)) {
    throw new Error('Invalid exchange-quarter policy');
  }
  return p;
}
validatePolicy(policy);

// German reason texts the owner reads (financialDataReasons on the board).
const REASONS = {
  level: 'Quartalsvergleich ausgeblendet: Das Vorjahresquartal des Datenanbieters weicht von der Börsenmeldung ab (vermutlich berichtigte Vorjahreszahlen). Gezeigt wird der Jahreswert.',
  levelNoAnnual: 'Quartalsvergleich ausgeblendet: Das Vorjahresquartal des Datenanbieters weicht von der Börsenmeldung ab (vermutlich berichtigte Vorjahreszahlen). Ein Jahreswert liegt nicht vor, deshalb wird kein Umsatzwachstum gezeigt.',
  lateQuarter: 'Quartalsumsatz ausgeblendet: Der nachgelieferte Wert des Datenanbieters weicht von der Börsenmeldung ab. Das Quartal wird nicht verwendet.',
  acceleration: 'Vorjahresquartal ausgeblendet: Der Wert des Datenanbieters weicht von der Börsenmeldung ab (berichtigte Vorjahreszahlen oder ein Fehler des Anbieters). Er zählt nicht zur Beschleunigung des Umsatzwachstums.',
  growth: 'Umsatzwachstum ausgeblendet: Vorjahresquartal und Jahreswerte des Datenanbieters weichen von der Börsenmeldung ab oder sind nicht prüfbar (vermutlich berichtigte Vorjahreszahlen).',
};
/** German labels for unchecked exchange rows. @type {Object<string,string>} */
const UNCHECKED_TEXT = {
  'no-own-read': 'Börsenquelle hat diese Firma noch nie geliefert',
  'store-old': 'Der letzte Abruf der Börsenquelle für diese Firma ist älter als die Frist',
};
const day = iso => typeof iso === 'string' ? iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4) : null;
const fillReason = (period, source, date) =>
  `Umsatz ${Number(period.slice(5, 7)) / 3}. Quartal ${period.slice(0, 4)} fehlte beim Datenanbieter und stammt aus ${source === 'CVM'
    ? 'dem Quartalsbericht bei der Börsenaufsicht' : 'der Börsenmeldung'} (${source}, ${date}).`;

// ── Store and baseline loading ───────────────────────────────────────────────
/** Read the store files. A missing or unreadable file is a warning, never an exception.
 * @param {string} [dir] store directory (env seam EXCHANGE_QUARTERS_DIR)
 * @returns {{cn:object|null, tw:object|null, br:object|null, warnings:string[]}} */
function loadStores(dir = process.env.EXCHANGE_QUARTERS_DIR || path.join(ROOT, 'external-data', 'exchange-quarters')) {
  const out = { cn: null, tw: null, br: null, warnings: [] };
  for (const [key, market, currency] of [['cn', 'CN', 'CNY'], ['tw', 'TW', 'TWD'], ['br', 'BR', 'BRL']]) {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(dir, key + '.json'), 'utf8'));
      if (s?.schemaVersion !== 1 || s.market !== market || s.currency !== currency || !s.companies || !s.sources ||
          (market === 'BR' && (s.unit !== 1 || !s.tickers))) throw new Error('unexpected shape');
      out[key] = s;
    } catch (e) { out.warnings.push(`exchange store ${key}.json unreadable (${e.message}): every ${market} row unchecked`); }
  }
  return out;
}

/** Index of the newest board-history vintage dated before `before`: ticker -> pit block.
 * @param {string} [dir] board-history directory
 * @param {string} [before] ISO day (policy.restatementBaselineBefore)
 * @returns {{date:string|null, rows:Map<string,object>, warnings:string[]}} */
function loadBaseline(dir = path.join(ROOT, 'board-history'), before = policy.restatementBaselineBefore) {
  const res = { date: null, rows: new Map(), warnings: [] };
  let dates = [];
  try { dates = fs.readdirSync(dir).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < before).sort(); }
  catch (e) { res.warnings.push('board-history unreadable (' + e.message + '): no fill'); return res; }
  for (let k = dates.length - 1; k >= 0 && !res.date; k--) {
    const d = path.join(dir, dates[k]);
    for (const f of fs.readdirSync(d).filter(f => f.endsWith('.json')).sort()) {
      let j; try { j = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch (_) { continue; }
      for (const track of ['profitable', 'unprofitable']) for (const r of (j?.cohort?.[track] || [])) {
        if (r?.ticker && r.pit && Array.isArray(r.pit.revenueQ) && !res.rows.has(r.ticker)) res.rows.set(r.ticker, r.pit);
      }
    }
    if (res.rows.size) res.date = dates[k];
  }
  if (!res.date) res.warnings.push('no board-history vintage with pit blocks before ' + before + ': no fill');
  return res;
}

/** K2: the CNINFO printed-Q3 shadow store, read only for the printed-check fill (policy.printedQ3Check).
 * Kept out of loadStores so its key set and warnings stay those of cn, tw and br.
 * @param {string} [dir] store directory @returns {{store:object|null, warnings:string[]}} */
function loadPrinted(dir = process.env.EXCHANGE_QUARTERS_DIR || path.join(ROOT, 'external-data', 'exchange-quarters')) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'cn-printed.json'), 'utf8'));
    if (s?.schemaVersion !== 1 || s.market !== 'CN-PRINTED' || s.shadow !== true || !s.companies || !s.sources) throw new Error('unexpected shape');
    return { store: s, warnings: [] };
  } catch (e) { return { store: null, warnings: [`exchange store cn-printed.json unreadable (${e.message}): no printed-check fill`] }; }
}

let defaultCtx = null;
/** Process-wide context for prepareSnapshot (loaded once, only outside mode off). @returns {object} */
function defaultContext() {
  if (!defaultCtx) {
    const stores = loadStores(), baseline = loadBaseline();
    defaultCtx = { stores, baseline, warnings: [...stores.warnings, ...baseline.warnings] };
    if (policy.printedQ3Check) {
      const printed = loadPrinted();
      defaultCtx.printed = printed.store; defaultCtx.warnings.push(...printed.warnings);
    }
  }
  return defaultCtx;
}

// ── Exchange series of one company ───────────────────────────────────────────
const prevQuarterEnd = p => ({ '06-30': '03-31', '09-30': '06-30', '12-31': '09-30' })[p.slice(5)];
const lastObs = list => Array.isArray(list) && list.length ? list[list.length - 1] : null;
const lastConf = o => (o && Array.isArray(o.confirmedBy) && o.confirmedBy.length ? o.confirmedBy[o.confirmedBy.length - 1] : null);

function chinaSeries(store, ticker, c) {
  const latest = {}, tables = new Set();
  let restated = false;
  for (const [p, list] of Object.entries(c.ytd || {})) {
    const o = lastObs(list);
    if (!o) continue;
    latest[p] = o; tables.add(o.table);
    if (list.length > 1) restated = true;
  }
  if (tables.size !== 1) return { why: tables.size ? 'mixed-table' : 'no-store-entry' };
  const table = [...tables][0];
  const stratum = table === 'SINCOME' ? 'broker' : table === 'GINCOME' ? 'general' : null;
  if (!stratum) return { why: 'unknown-table' };
  const lines = stratum === 'broker' ? ['operate'] : ['total', 'operate'];
  const quarters = {}, fy = {};
  for (const line of lines) {
    const single = S.chinaSingleQuarters(latest, line);
    if (!single) return { why: 'fiscal-year-chain' };
    // One fetch vintage per derived quarter: both YTD operands last read by the same run.
    for (const p of Object.keys(single)) {
      const prev = prevQuarterEnd(p);
      if (prev && latest[p.slice(0, 5) + prev] &&
          S.lastConfirmedAt(store, ticker, p) !== S.lastConfirmedAt(store, ticker, p.slice(0, 5) + prev)) single[p] = null;
    }
    quarters[line] = single;
    fy[line] = Object.fromEntries(Object.entries(latest).filter(([p]) => p.endsWith('-12-31'))
      .map(([p, o]) => [p, finite(o[line]) ? o[line] : null]));
  }
  const provenance = p => {
    const o = latest[p], conf = lastConf(o);
    return o ? { period: p, reportType: o.reportType, noticeDate: o.noticeDate || null, src: conf?.src || null,
      fetchedAt: (conf && store.sources?.[conf.src]?.fetchedAt) || null } : null;
  };
  return { stratum, lines, quarters, fy, restated, floor: 0.005, source: 'Eastmoney RPT_F10_FINANCE_' + table,
    sourceLabel: 'Eastmoney', latest, provenance };
}

function taiwanSeries(store, c) {
  const latest = {}, lines = new Set();
  let restated = false;
  for (const [k, list] of Object.entries(c.seasons || {})) {
    const o = lastObs(list);
    if (!o) continue;
    latest[k] = o; lines.add(o.line);
    if (list.length > 1) restated = true;
  }
  if (lines.size !== 1) return { why: lines.size ? 'mixed-line' : 'no-store-entry' };
  const line = [...lines][0];
  const stratum = line === '營業收入合計' ? 'general' : line === '收益合計' ? 'broker' : null;
  if (!stratum) return { why: 'unknown-line' };
  const fy = {};
  // Oldest season first: a newer filing's comparative overwrites an older filing's value.
  for (const k of Object.keys(latest).sort()) {
    const m = /^(\d+)Q4$/.exec(k);
    const v = m && S.taiwanSeasonValues(latest[k], Number(m[1]), 4);
    if (!v) continue;
    const y = Number(m[1]) + S.ROC_OFFSET;
    if (finite(v.priorFy)) fy[(y - 1) + '-12-31'] = v.priorFy;
    if (finite(v.fy)) fy[y + '-12-31'] = v.fy;
  }
  const keyOf = p => (Number(p.slice(0, 4)) - S.ROC_OFFSET) + 'Q' + (Number(p.slice(5, 7)) / 3);
  const provenance = p => {
    const k = keyOf(p), o = latest[k], conf = lastConf(o);
    return o ? { period: p, season: k, noticeDate: null, src: conf?.src || null, fetchedAt: conf?.fetchedAt || null } : null;
  };
  return { stratum, lines: ['printed'], quarters: { printed: S.taiwanSingleQuarters(latest) }, fy: { printed: fy },
    restated, floor: 500, source: 'MOPS t164sb04', sourceLabel: 'MOPS', latest, keyOf, provenance };
}

// W7: Brazil. br.json keys companies by CNPJ; the ticker map (FCA, rewritten by every pass) names the listing, so a
// mapped company was read by the newest pass. Values are BRL (ESCALA_MOEDA applied by the fetch).
function brazilSeries(store, ticker) {
  const m = store.tickers?.[ticker], c = m && store.companies[m.cnpj];
  if (!c) return { why: 'no-store-entry' };
  const latest = Object.fromEntries(Object.entries(c.docs || {}).map(([k, list]) => [k, lastObs(list)]).filter(([, o]) => o));
  if (Object.values(latest).some(o => S.BR_FINANCIAL.test(o.revenueLabel || ''))) return { why: 'bank-insurer' };
  if (!Object.values(latest).some(o => o.revenueLabel)) return { why: 'no-revenue-line' };
  const single = S.brSingleQuarters(c);
  const quarters = Object.fromEntries(Object.entries(single).map(([p, f]) => [p, finite(f.rev?.value) ? f.rev.value : null]));
  const fy = {};
  for (const [k, o] of Object.entries(latest)) {
    if (!k.startsWith('DFP ')) continue;
    for (const [acc, v] of Object.entries(o.values || {})) {
      const [code, ini] = acc.split(' ');
      if (code === '3.01' && S.monthsSpan(ini, k.slice(4)) === 12 && finite(v)) fy[k.slice(4)] = v;
    }
  }
  const docOf = p => latest['ITR ' + p] ? 'ITR ' + p : latest['DFP ' + p] ? 'DFP ' + p : null;
  const provenance = p => {
    const k = docOf(p), o = k && latest[k], conf = lastConf(o);
    return o ? { period: p, document: k, noticeDate: o.received || null, src: conf?.src || null, fetchedAt: conf?.fetchedAt || null } : null;
  };
  return { stratum: 'general', lines: ['rev'], quarters: { rev: quarters }, fy: { rev: fy },
    restated: Object.values(c.docs || {}).some(list => Array.isArray(list) && list.length > 1),
    floor: 500, source: 'CVM ITR/DFP', sourceLabel: 'CVM', latest, company: c, provenance };
}

function exchangeSeries(store, market, ticker) {
  if (market === 'BR') {
    try { return brazilSeries(store, ticker); } catch (e) { return { why: 'store-entry-invalid' }; }
  }
  const c = store.companies[ticker];
  if (!c) return { why: 'no-store-entry' };
  try { return market === 'CN' ? chinaSeries(store, ticker, c) : taiwanSeries(store, c); }
  catch (e) { return { why: 'store-entry-invalid' }; }
}

// ── Same figures on another listing (Codex R23, finding 2) ──────────────────
const SIBLING_MIN_AGREEING = 3;   // three quarters equal within the tolerance, more than are off: the same reported figures
const siblingIndexes = new WeakMap();
function siblingIndex(ctx) {
  let idx = siblingIndexes.get(ctx);
  if (idx) return idx;
  idx = [];
  for (const market of ['CN', 'TW']) {
    const store = ctx.stores?.[market.toLowerCase()];
    for (const ticker of Object.keys(store?.companies || {})) {
      const x = exchangeSeries(store, market, ticker);
      if (!x.why) idx.push({ ticker, currency: store.currency, floor: x.floor, lines: x.lines.map(l => x.quarters[l]) });
    }
  }
  siblingIndexes.set(ctx, idx);
  return idx;
}
/**
 * The CN/TW listings whose exchange figures this listing carries: in the store's currency, at least three vendor quarters
 * agree within the tolerance on one line, more than are off (a quarter that is off is what the gate itself judges). Data, never the Yahoo country or name, links the listings.
 * ponytail: a linear pass over about 3,750 store firms, built once per context; only listings that reach the older-pair walk ask.
 * @param {object} s snapshot without own markers @param {object} ctx context with stores @param {object} [opt] {tolerance}
 * @returns {string[]} tickers, empty when none or for a CN/TW listing itself
 */
function exchangeSiblings(s, ctx, opt = {}) {
  const t = s?.meta?.ticker || '';
  if (/\.(SS|SZ|TW|TWO)$/.test(t)) return [];
  const env = q4().envelope(s);
  const rows = s?.timeseries?.revenueQ, ends = s?.timeseries?.revenueQEnds;
  if (!env || !Array.isArray(rows) || !Array.isArray(ends) || rows.length !== ends.length) return [];
  const tol = opt.tolerance ?? policy.tolerance;
  const native = rows.map(r => finite(valueOf(r)) ? valueOf(r) / env.factor : null);
  const out = [];
  for (const e of siblingIndex(ctx)) {
    if (e.currency !== env.currency) continue;
    for (const xq of e.lines) {
      let agree = 0, off = 0;
      for (let i = 0; i < ends.length; i++) {
        const v = native[i], x = xq[ends[i]];
        if (!finite(v) || !finite(x) || !(x > 0)) continue;
        if (Math.abs(v - x) <= Math.max(tol * Math.abs(x), e.floor)) agree++; else off++;
      }
      if (agree >= SIBLING_MIN_AGREEING && agree > off) { out.push(e.ticker); break; }
    }
  }
  return out;
}

// ── Context checks ───────────────────────────────────────────────────────────
const listed = (x, t) => x.ticker === t || (x.listingAliases || []).includes(t);
const handTickers = new Set([
  ...[...financialTable.cases, ...financialTable.coverage, ...financialTable.quarantines].flatMap(x => [x.ticker, ...(x.listingAliases || [])]),
  ...q4Table.cases.flatMap(c => c.listingAliases),
]);
/** Hand tables keep authority: any listed case or any foreign marker on a revenue cell. */
function handTableAuthority(s) {
  if (handTickers.has(s.meta.ticker)) return true;
  for (const rows of [s.timeseries?.revenueQ, s.annual?.annualRev]) for (const r of Array.isArray(rows) ? rows : []) {
    if (r && typeof r === 'object' && (r.yahooQ4Correction || r.financialCorrection ||
        (r.financialMissing && !OWN_CODES.has(r.financialMissing.reasonCode)))) return true;
  }
  return false;
}
const bankOrInsurer = m => /^(Banks|Insurance)\b|Financial Conglomerates/.test(m.industry || '');

// fetchedAt of the newest run that read each company again, built once per store object. A run counts for a
// company only when it read one of the company's own keys (China: a listed period the company has and is not
// absent for; Taiwan: a 'ticker season' entry in the run's read list).
const readIndex = new WeakMap();
function companyReadAt(store, ticker) {
  let idx = readIndex.get(store);
  if (!idx) {
    idx = new Map();
    const up = (tk, at) => { if (at && !(idx.get(tk) >= at)) idx.set(tk, at); };
    for (const s of Object.values(store.sources || {})) {
      if (store.market === 'CN') {
        const absent = Object.fromEntries(Object.entries(s.absent || {}).map(([p, list]) => [p, new Set(list)]));
        for (const [tk, c] of Object.entries(store.companies || {})) {
          if ((s.periods || []).some(p => c.ytd?.[p] && !absent[p]?.has(tk))) up(tk, s.fetchedAt);
        }
      } else {
        for (const r of s.read || []) up(String(r).split(' ')[0], s.fetchedAt);
      }
    }
    readIndex.set(store, idx);
  }
  return idx.get(ticker) || null;
}

/** Identify global or company-level store age and companies never delivered by the source.
 * @param {object} store parsed China or Taiwan store
 * @param {object} m snapshot metadata with ticker and fetchedAt
 * @returns {false|'store-old'|'no-own-read'} false when fresh or the company has no store entry */
function storeTooOld(store, m) {
  const at = Date.parse(m.fetchedAt || '');
  const newest = Math.max(...Object.values(store.sources || {}).map(s => Date.parse(s.fetchedAt)).filter(finite));
  if (!finite(at) || !finite(newest)) return 'store-old';
  const md = new Date(at).toISOString().slice(5, 10);
  // ponytail: Brazil has no season limit, CVM rebuilds weekly; a BR-only limit in the policy when a daily source appears.
  const limit = store.market !== 'BR' && md >= '10-15' && md <= '11-20' ? policy.maxStoreAgeDaysInSeason : policy.maxStoreAgeDays;
  // Codex R-pr167 round 2 (P2-2): a Brazilian pass vouches only for the companies it read in full (sources[].read lists
  // their CNPJ, written by scripts/fetch-exchange-quarters.js); a pass that skipped a company's document, or a store
  // written before the list existed, leaves that company store-old.
  if (store.market === 'BR') {
    const cnpj = store.tickers?.[m.ticker]?.cnpj;
    if (!cnpj) return false; // no map entry: reported as no-store-entry further down
    const read = Math.max(...Object.values(store.sources || {}).filter(x => Array.isArray(x.read) && x.read.includes(cnpj))
      .map(x => Date.parse(x.fetchedAt)).filter(finite));
    return !finite(read) || (at - read) / 864e5 > limit ? 'store-old' : false;
  }
  if ((at - newest) / 864e5 > limit) return 'store-old';
  // The newest run of the market says nothing about a company it did not read (partial Taiwan passes).
  const c = store.companies?.[m.ticker];
  if (!c) return false; // no entry: reported as no-store-entry further down
  const readAt = companyReadAt(store, m.ticker);
  if (readAt === null && !Object.values((store.market === 'CN' ? c.ytd : c.seasons) || {})
      .some(list => Array.isArray(list) && list.length)) return 'no-own-read';
  const own = Date.parse(readAt || '');
  // Observations without a matching run read are inconsistent and conservatively stay store-old.
  return !finite(own) || (at - own) / 864e5 > limit ? 'store-old' : false;
}

// ── Evaluation ───────────────────────────────────────────────────────────────
/**
 * What the step would do with one prepared snapshot (no change to the input).
 * @param {object} s snapshot after the hand tables, own markers removed
 * @param {object} ctx {stores, baseline}
 * @param {object} [opt] {tolerance}
 * @returns {object|null} null outside the China/Taiwan/Brazil cohorts; else {ticker, market, category, why,
 *   stratum, line, pairs, withhold, fill, growth, ...}. category: agree | would-withhold |
 *   would-withhold-growth | would-fill | unchecked
 */
function evaluate(s, ctx, opt = {}) {
  const m = s?.meta || {}, t = m.ticker;
  const market = /\.(SS|SZ)$/.test(t || '') ? 'CN' : /\.(TW|TWO)$/.test(t || '') ? 'TW' : /\.SA$/.test(t || '') ? 'BR' : null;
  if (!market) return null;
  const tol = opt.tolerance ?? policy.tolerance;
  const res = { ticker: t, market, category: 'unchecked', why: null, stratum: null, line: null, pairs: [],
    withhold: [], fill: null, growth: null, outsideDisagree: [], fillPeriodVendorDisagrees: false };
  const store = ctx.stores?.[market.toLowerCase()];
  const un = why => {
    res.why = why;
    if (UNCHECKED_TEXT[why]) res.whyText = UNCHECKED_TEXT[why];
    if (why === 'no-own-read') res.noDataCodes = [...new Set(Object.values(store.companies[t].noData || {})
      .map(d => d?.code).filter(Boolean))].sort();
    return res;
  };
  if (!store) return un('store-missing');
  const age = storeTooOld(store, m);
  if (age) return un(age);
  if (bankOrInsurer(m)) return un('bank-insurer');
  const env = q4().envelope(s);
  if (!env) return un('envelope');
  if (env.currency !== store.currency) return un('currency');
  if (handTableAuthority(s)) return un('hand-table');
  const rows = Array.isArray(s.timeseries?.revenueQ) ? s.timeseries.revenueQ : [];
  const ends = Array.isArray(s.timeseries?.revenueQEnds) ? s.timeseries.revenueQEnds : [];
  if (!rows.length || ends.length !== rows.length) return un('vendor-series');
  if (!rows.every(r => q4().validUnit(r, env.storedCurrency))) return un('unit');
  const x = exchangeSeries(store, market, t);
  if (x.why) return un(x.why);
  res.stratum = x.stratum;
  res.source = x.source;
  const native = rows.map(r => finite(valueOf(r)) ? valueOf(r) / env.factor : null);
  const agree = (v, e) => finite(v) && finite(e) && Math.abs(v - e) <= Math.max(tol * Math.abs(e), x.floor);
  // One line per company: the one that matches the newest vendor quarter, TOTAL on a tie.
  let line = x.lines[0];
  if (x.lines.length > 1) {
    const i0 = native.findIndex((v, i) => v !== null && finite(x.quarters[x.lines[0]][ends[i]]));
    if (i0 >= 0 && !agree(native[i0], x.quarters[line][ends[i0]]) && agree(native[i0], x.quarters[x.lines[1]][ends[i0]])) line = x.lines[1];
  }
  res.line = line;
  const xq = x.quarters[line];
  const ex = ends.map(e => finite(xq[e]) ? xq[e] : null);
  const ratioAgree = (a, b) => a.every(finite) && b.every(finite) && b[0] > 0 && b[1] > 0 &&
    Math.abs((a[0] / b[0]) / (a[1] / b[1]) - 1) <= tol;
  const pairAgree = (v, e) => x.stratum === 'broker' ? ratioAgree(v, e) : agree(v[0], e[0]) && agree(v[1], e[1]);

  for (let i = 0; i < rows.length; i++) {
    const v = jahresVergleichIdx(s, 'revenueQ', i);
    if (!v || v.quelle !== 'datum' || v.idx >= rows.length) continue;
    const j = v.idx;
    if (native[i] === null || native[j] === null) continue;
    const p = { i, j, end: ends[i], priorEnd: ends[j], level: i === 0, vendor: [native[i], native[j]], exchange: [ex[i], ex[j]] };
    p.status = ex[i] === null || ex[j] === null ? 'unchecked' : pairAgree(p.vendor, p.exchange) ? 'agree' : 'mixed';
    if (x.stratum === 'broker' && p.status !== 'unchecked') p.ratio = [native[i] / ex[i], native[j] / ex[j]];
    res.pairs.push(p);
  }
  const mixed = res.pairs.filter(p => p.status === 'mixed');
  res.withhold = [...new Set(mixed.map(p => p.j))].sort((a, b) => a - b).map(j => ({
    index: j, period: ends[j], level: mixed.some(p => p.j === j && p.level),
    vendorNative: native[j], exchangeNative: ex[j] }));
  if (x.stratum === 'general') {
    const inPair = new Set(res.pairs.flatMap(p => [p.i, p.j]));
    res.outsideDisagree = native.map((v, i) => v !== null && ex[i] !== null && !agree(v, ex[i]) && !inPair.has(i) ? ends[i] : null).filter(Boolean);
  }
  // F5: a fill-period quarter the vendor delivered AFTER the baseline vintage (the company is in the vintage, the
  // quarter is absent or null there) is withheld when it misses the exchange figure, wherever it sits (general
  // stratum only: a broker's level gap is definition). A cell the baseline already carried was on time: outside a
  // pair it stays (G1) and is only counted. The newest quarter is never withheld (G1).
  for (const P of x.stratum === 'general' ? policy.fillPeriods : []) {
    const k = ends.indexOf(P);
    if (k > 0 && native[k] !== null && ex[k] !== null && !agree(native[k], ex[k])) {
      res.fillPeriodVendorDisagrees = true;
      if (deliveredAfterBaseline(s, P, env, ctx) && !res.withhold.some(w => w.index === k)) {
        res.withhold.push({ index: k, period: P, level: false, fillPeriod: true, vendorNative: native[k], exchangeNative: ex[k] });
      }
    }
  }
  res.withhold.sort((a, b) => a.index - b.index);

  // S1 (policy.withholdThenFill): when only acceleration legs disagree (no level pair, no fill period), those cells
  // are withheld and the fill check runs on the withheld state under every existing guard. Only a fill makes the
  // withhold apply in fill-only mode (category would-fill with a non-empty withhold); otherwise nothing changes.
  // One level deep: the withheld cells are null, so the inner run cannot find another mixed pair.
  // Review R1 13.12. (P2-1): a mixed pair withholds its older leg even when only the newer leg is off, so S1 also needs
  // every cell it would withhold to miss the exchange figure by itself; otherwise nothing is withheld or filled.
  // China and Taiwan only: the printed proof below exists for CNINFO and MOPS; Brazil (W7) proves a fill with the
  // ITR comparative instead, so a Brazilian withhold stays a plain withhold (combined #147 + #167, lane I 13.12.).
  if (policy.withholdThenFill && market !== 'BR' && res.withhold.length &&
      !res.withhold.some(w => w.level || w.fillPeriod || policy.fillPeriods.includes(w.period))) {
    const inner = res.withhold.some(w => agree(w.vendorNative, w.exchangeNative)) ? null : evaluate(withholdQuarters(s, res), ctx, opt);
    // Review R1 13.12. (P2-2): every way S1 stops leaves its reason on the result (inner why, category or blocked fill).
    if (!inner) res.withholdThenFillBlocked = 'withheld-cell-agrees';
    else if (inner.category !== 'would-fill') {
      res.withholdThenFillBlocked = 'inner-' + (inner.fill?.blocked || inner.why || inner.category);
    }
    if (inner?.category === 'would-fill') {
      // Review 23.11. (M1): the withheld cell is the one the July baseline would otherwise vouch for, so the fill
      // also needs the printed proof of the Q3 report of the next year (CNINFO for China, MOPS for Taiwan).
      const P = inner.fill.period, nextYear = (Number(P.slice(0, 4)) + 1) + P.slice(4);
      // Review 05.12. (N-b): S1 hangs evenly on the K2 switch of its market (cn: printedQ3Check, tw: printedQ3CheckTw).
      const k2On = market === 'CN' ? policy.printedQ3Check : policy.printedQ3CheckTw;
      const proof = inner.fill.printedCheck?.agree ? inner.fill.printedCheck
        : !k2On ? null
        : market === 'CN' ? printedCheck(s, ctx, nextYear, inner.fill.nativeValue)
        : twPrintedCheck(s, x, nextYear, inner.fill.nativeValue, agree);
      if (proof?.agree) {
        res.fill = { ...inner.fill, printedCheck: proof, afterWithhold: res.withhold.map(w => w.period),
          derivation: market === 'CN' ? 'printed-check' : inner.fill.derivation,
          reason: inner.fill.printedCheck ? inner.fill.reason
            : inner.fill.reason + ' ' + (proof.source === 'MOPS' ? twPrintedReason : printedReason)(proof, nextYear) };
        res.category = 'would-fill';
        return res;
      }
      res.withholdThenFillBlocked = proof?.status || (k2On ? 'no-printed-proof' : 'printed-switch-off');
    }
  }

  if (res.withhold.length) {
    res.category = 'would-withhold';
    // G4: the annual leg is checked when the guard moves growth onto it: always for the level pair, and for a
    // withheld fill-period cell only when it took the quarterly leg away (gap rule), not when growth was annual anyway.
    const level = res.withhold.some(w => w.level);
    if (level || res.withhold.some(w => w.fillPeriod)) {
      const guarded = withholdQuarters(s, res);
      const interim = b => b === 'quarter' || b === 'halfYear'; // P267: a half-year pair is an interim leg too
      if (level || (interim(revGrowthLeg(s).basis) && !interim(revGrowthLeg(guarded).basis))) {
        res.growth = annualCheck(guarded, env, x, line, tol, agree);
        if (!['agree', 'none', 'quarter'].includes(res.growth.status)) res.category = 'would-withhold-growth';
      }
    }
    return res;
  }
  res.fill = fillCheck(s, res, x, ends, native, ex, xq, agree, env, ctx);
  if (res.fill && !res.fill.blocked) res.category = 'would-fill';
  else if (res.pairs.some(p => p.status === 'agree')) res.category = 'agree';
  else res.why = 'no-checkable-pair';
  return res;
}

function annualCheck(g, env, x, line, tol, agree) {
  const leg = revGrowthLeg(g);
  const out = { basisAfter: leg.basis, periodEnd: leg.periodEnd, priorPeriodEnd: leg.priorPeriodEnd, vendor: null, exchange: null, status: null };
  if (leg.basis === 'none' || leg.basis === 'quarter' || leg.basis === 'halfYear') { out.status = leg.basis; return out; }
  let vendor, endsUsed;
  if (leg.basis === 'yearNewerRecord') {
    const n = g.meta.annualRevNewerYear; // revenues in the native statement currency (src/scoring/axes.js:108-109)
    vendor = [n.revenue, n.priorRevenue]; endsUsed = [leg.periodEnd, leg.priorPeriodEnd];
  } else {
    const ar = norm(g, 'annualRev');
    vendor = [ar[0] / env.factor, ar[1] / env.factor];
    // Undated vendor years: compared by value with the two newest exchange full years (a match proves the pair).
    const fyEnds = Object.keys(x.fy[line]).filter(p => finite(x.fy[line][p])).sort().reverse();
    endsUsed = leg.periodEnd && leg.priorPeriodEnd ? [leg.periodEnd, leg.priorPeriodEnd] : fyEnds.slice(0, 2);
  }
  out.vendor = vendor; out.periodsChecked = endsUsed;
  out.exchange = (endsUsed || []).map(p => finite(x.fy[line][p]) ? x.fy[line][p] : null);
  if (out.exchange.length !== 2 || out.exchange.some(v => v === null) || !vendor.every(finite)) { out.status = 'not-checkable'; return out; }
  const ok = x.stratum === 'broker'
    ? out.exchange.every(v => v > 0) && Math.abs((vendor[0] / out.exchange[0]) / (vendor[1] / out.exchange[1]) - 1) <= tol
    : agree(vendor[0], out.exchange[0]) && agree(vendor[1], out.exchange[1]);
  out.status = ok ? 'agree' : 'mixed';
  return out;
}

// True only when the baseline vintage has the company (same currency) but not this quarter: a proven late delivery.
// No baseline row proves nothing, so nothing is withheld on that ground.
function deliveredAfterBaseline(s, period, env, ctx) {
  const pit = ctx.baseline?.rows?.get(s.meta.ticker);
  if (!pit || (pit.reportingCurrencyOriginal && pit.reportingCurrencyOriginal !== env.currency)) return false;
  const k = (pit.revenueQEnds || []).indexOf(period);
  return !(k >= 0 && finite(pit.revenueQ[k]));
}

function baselineCheck(s, ends, native, env, ctx, year) {
  const pit = ctx.baseline?.rows?.get(s.meta.ticker);
  if (!pit || (pit.reportingCurrencyOriginal && pit.reportingCurrencyOriginal !== env.currency)) return 'no-baseline';
  const f = finite(pit.fxRateApplied) && pit.fxRateApplied > 0 ? pit.fxRateApplied : 1;
  let overlap = 0, missing = 0;
  for (let i = 0; i < ends.length; i++) {
    if (native[i] === null || !String(ends[i]).startsWith(year + '-')) continue;
    const k = (pit.revenueQEnds || []).indexOf(ends[i]);
    const b = k >= 0 ? pit.revenueQ[k] : null;
    if (!finite(b)) { missing++; continue; } // absent or null in the vintage: unproven, not unchanged
    overlap++;
    if (Math.abs(native[i] - b / f) > 1e-9 * Math.max(Math.abs(native[i]), Math.abs(b / f)) + 1e-6) return 'vendor-2025-changed';
  }
  return !overlap ? 'no-baseline' : missing ? 'baseline-quarter-missing' : null;
}

/** A real calendar day YYYY-MM-DD (Codex R-pr124 R2 P2-1: '0000-00-00' and '2026-02-30' compare as strings). */
const isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d + 'T00:00:00Z'))
  && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d && d >= '1990-01-01';
function fillCheck(s, res, x, ends, native, ex, xq, agree, env, ctx) {
  for (const P of policy.fillPeriods) {
    let k = ends.indexOf(P);
    if (k >= 0 && native[k] !== null) continue; // the vendor delivered
    const inserted = k < 0;
    if (inserted) {
      // Evaluate the same guards against a virtual empty row; only applyResult writes it.
      k = ends.findIndex(end => end < P);
      if (k < 0) k = ends.length;
      ends = [...ends.slice(0, k), P, ...ends.slice(k)];
      native = [...native.slice(0, k), null, ...native.slice(k)];
      ex = [...ex.slice(0, k), finite(xq[P]) ? xq[P] : null, ...ex.slice(k)];
    }
    const fill = { period: P, index: k, blocked: null, nativeValue: null, ...(inserted ? { inserted: true } : {}) };
    const nextYear = (Number(P.slice(0, 4)) + 1) + P.slice(4);
    const block = why => { fill.blocked = why; return fill; };
    if (x.stratum !== 'general') return block('not-general');
    if (k === 0 || native[0] === null || !(ends[0] > P)) return block('newest-cell');
    if (new Set(ends).size !== ends.length) return block('duplicate-quarter-end');   // Codex R-pr124 R2 P2-2
    if (x.restated) return block('restatement-signal');
    // No stored baseline blocks the fill; the shadow report still learns whether it was the only obstacle.
    const base = baselineCheck(s, ends, native, env, ctx, P.slice(0, 4));
    if (base && base !== 'no-baseline') return block(base);
    if (ends.some(e => !finite(xq[e]))) return block('store-period-missing');
    if (native.some((v, i) => v !== null && !agree(v, ex[i]))) return block('neighbour-disagrees');
    if (!(xq[P] > 0)) return block('exchange-quarter-not-positive');
    // November rule: once the next-year quarter is reported, Q3 of the fill year must be on that report's basis.
    if (res.market === 'CN' && x.latest[nextYear]) {
      const notice = x.latest[nextYear].noticeDate;
      if (!isDay(notice) || !(x.latest[P].confirmedBy || []).some(c => isDay(c.updateDate) && c.updateDate >= notice)) return block('november-not-confirmed');
      // sd-quellen 12.11.2026 (Codex R-pr124 R1-R3): Q3 = 9M - H1 needs both operands on one reporting basis, and no
      // date check proves that (an unchanged 9M only gives dH1 + dQ3 = 0, Codex R3 P1). The two guards below compare
      // stored date fields only and block risk signals, nothing more: the first stored confirmation's UPDATE_DATE is not
      // before the next-year notice (the row may already carry that report's restatement; the notice is a Beijing day),
      // or it differs from the 9M observation's own notice date (Eastmoney had rewritten the row). The fetch time is not
      // checked, and an equal date does not prove that no new version appeared on that day. Measured 07.11.: 13 of 1,099
      // July-path fills blocked by the second. From Eastmoney's single-quarter table RPT_F10_FINANCE_GINCOMEQC no
      // independent evidence of the common basis was obtained: it equals 9M - H1 within one cent for 3,149 of 3,150
      // general A-shares on 12.11. (exception 600880.SH, its Q3-2026 row is missing in the store, mechanism unexplained).
      const firstUpdate = x.latest[P].confirmedBy?.[0]?.updateDate || '';
      if (!(isDay(firstUpdate) && firstUpdate < notice)) return block('november-read-late');
      const o = x.latest[P];
      if (!(isDay(o.noticeDate) && firstUpdate === o.noticeDate)) return block('rewritten-before-first-read');
    }
    if (res.market === 'TW' && x.latest[x.keyOf(nextYear)]) {
      const [roc, season] = x.keyOf(nextYear).split('Q').map(Number);
      const v = S.taiwanSeasonValues(x.latest[x.keyOf(nextYear)], roc, season);
      if (!v || !finite(v.priorQuarter)) return block('november-not-confirmed');
    }
    // W7 Brazil: the next-year Q3 filing prints the fill quarter as its comparative (three months from 1 July); it must be
    // stored from exactly the filing the store uses (document id, version, receipt: Codex R-pr167 P2-2), on the basis of
    // the stored quarter's own filing, and equal to it to the real after scaling: two CVM filings of one company print
    // the same number, so any difference is a restatement, not noise (no 0.1 % vendor tolerance, R-pr167 P2-1).
    // Codex R-pr167 round 2 (P2-1): for Brazil the rule is a must; before the next-year Q3 filing exists, no fill.
    if (res.market === 'BR') {
      if (!x.latest['ITR ' + nextYear]) return block('november-no-filing');
      const list = x.company.comparatives?.['ITR ' + nextYear], c = lastObs(list), own = x.latest['ITR ' + P], doc = x.latest['ITR ' + nextYear];
      const v = c?.values?.['3.01 ' + P.slice(0, 5) + '07-01'];
      if (!c || !own || c.basis !== own.basis || !finite(v)) return block('november-not-confirmed');
      if (c.idDoc !== doc.idDoc || c.version !== doc.version || c.received !== doc.received || c.basis !== doc.basis) return block('november-other-filing');
      if (list.length > 1 || v !== xq[P]) return block('november-restated');
    }
    if (inserted && !insertQuarter(s, P, k, null)) return block('vendor-series');
    fill.nativeValue = xq[P];
    // sd-quellen 12.11.2026: a fill without a July row (vendor agreement as the only proof) was built and withdrawn:
    // no available source proves the common reporting basis of 9M and H1 (Codex R-pr124 R3 P1). It needs the
    // comparable Q3-2025 single quarter printed in the Q3-2026 report itself.
    // K2 (policy.printedQ3Check): that print is now read. Without a July row, the comparable Q3-2025 quarter of the
    // CNINFO Q3-2026 report must contain the Eastmoney 9M - H1 value that is filled (rounding band of the shadow
    // report). The filled number stays the Eastmoney value; the print only proves the common basis. Every block
    // above still applies; printed-only, mixed-basis and unparsed reports keep 'no-baseline'.
    // K2-TW (policy.printedQ3CheckTw): the Taiwan counterpart; the MOPS Q3-2026 season must print the prior-year
    // quarter, and the filled MOPS single quarter must agree with that print (twPrintedCheck).
    if (base) {
      const printed = base !== 'no-baseline' ? null
        : res.market === 'CN' && policy.printedQ3Check ? printedCheck(s, ctx, nextYear, xq[P])
        : res.market === 'TW' && policy.printedQ3CheckTw ? twPrintedCheck(s, x, nextYear, xq[P], agree) : null;
      if (!printed?.agree) {
        fill.otherwiseFillable = true;
        if (printed) fill.printedCheck = printed;
        return block(base);
      }
      fill.printedCheck = printed;
    }
    fill.derivation = res.market === 'CN' ? (fill.printedCheck ? 'printed-check' : '9M-H1') : res.market === 'BR' ? 'filed-quarter' : 'printed-quarter';
    fill.operands = res.market === 'CN' ? [x.provenance(P), x.provenance(P.slice(0, 5) + '06-30')]
      : res.market === 'BR' ? [x.provenance(P), ...(x.latest['ITR ' + nextYear] ? [x.provenance(nextYear)] : [])]
        : [x.provenance(x.latest[x.keyOf(nextYear)] ? nextYear : P)];
    const op = fill.operands[0];
    fill.source = x.source;
    fill.dataDate = op?.noticeDate || null;
    fill.fetchedAt = op?.fetchedAt || null;
    fill.sourceId = op?.src || null;
    fill.reason = fillReason(P, x.sourceLabel, op?.noticeDate ? 'veröffentlicht ' + day(op.noticeDate) : 'abgerufen ' + day(op?.fetchedAt)) +
      (fill.printedCheck ? ' ' + (fill.printedCheck.source === 'MOPS' ? twPrintedReason : printedReason)(fill.printedCheck, nextYear) : '');
    return fill;
  }
  return null;
}

// German percent with the printed precision and an explicit sign: '64.38%' -> '+64,38 %', '-1,234.5' -> '-1.234,5 %'.
const germanPct = raw => {
  const t = String(raw).replace(/%$/, '').replace(/,/g, ''), neg = t.startsWith('-'), [int, frac] = t.replace(/^-/, '').split('.');
  const sign = neg ? '-' : Number(t) === 0 ? '' : '+';
  return sign + int.replace(/\B(?=(\d{3})+$)/g, '.') + (frac === undefined ? '' : ',' + frac) + ' %';
};
/** K2 reason sentence, by the method that proved the basis (only inverted-printed-growth has no printed prior quarter). */
function printedReason(pc, period) {
  const report = `CNINFO-Bericht zum ${Number(period.slice(5, 7)) / 3}. Quartal ${period.slice(0, 4)} (veröffentlicht ${day(pc.noticeDate)})`;
  return pc.method === 'inverted-printed-growth'
    ? `Der Wert passt zu der Veränderung gegenüber dem Vorjahresquartal (${germanPct(pc.growth)}), die die Firma im ${report} selbst angibt.`
    : `Der Wert entspricht dem im ${report} gedruckten Vorjahresquartal.`;
}

let warnedPrintedMissing = false;
/**
 * K2: does the CNINFO report of `period` (Q3 of the next year) print a comparable prior quarter that contains `value`?
 * Same evidence as scripts/cn-printed-shadow-report.js (latest observation, current Eastmoney anchors unchanged,
 * agree with Eastmoney's prior 9M - H1), plus the filled value itself inside the band and a notice before the
 * snapshot day.
 * @param {object} s Snapshot being checked (meta.ticker, meta.asOf or meta.fetchedAt).
 * @param {object} ctx Exchange context with stores.cn and printed (loadPrinted).
 * @param {string} period End of the Q3 report of the next year, YYYY-09-30.
 * @param {number} value The Eastmoney 9M - H1 value that would be filled.
 * @returns {{agree:boolean, status:string, ...}}
 */
function printedCheck(s, ctx, period, value) {
  if (!ctx.printed && policy.printedQ3Check && !warnedPrintedMissing) {
    warnedPrintedMissing = true; // once per process: a context built without loadPrinted() must not fail silently
    console.warn('[exchange-check] printedQ3Check is on but the context has no cn-printed store (loadPrinted): no printed-check fill');
  }
  if (!ctx.printed || !ctx.stores?.cn) return { agree: false, status: 'printed-store-missing' };
  const Parser = require('../scripts/cn-printed-parser.js');
  const { obs, comparison } = require('../scripts/cn-printed-shadow-report.js')
    .printedEvidence(ctx.printed, ctx.stores.cn, s.meta.ticker, Number(period.slice(0, 4)));
  const out = { agree: false, status: comparison.status, reason: comparison.reason || null, source: 'CNINFO',
    announcementId: obs.announcementId || null, url: obs.url || null, noticeDate: obs.noticeDate || null };
  if (comparison.status !== 'agree') return out;
  const snapshotDay = String(s.meta.asOf || s.meta.fetchedAt || '').slice(0, 10);
  if (!isDay(obs.noticeDate) || !isDay(snapshotDay) || !(obs.noticeDate < snapshotDay)) return { ...out, status: 'notice-not-before-snapshot' };
  if (Parser.compare(obs, { current: value }).status !== 'agree') return { ...out, status: 'fill-value-outside-printed-band' };
  const c = comparison.comparable;
  return { ...out, agree: true, method: c.method, lower: c.lower, upper: c.upper, layout: obs.layout, parserVersion: obs.parserVersion,
    ...(c.method === 'inverted-printed-growth' ? { growth: obs.growth.printed } : {}) };
}

/**
 * K2-TW: does the MOPS season of `period` (Q3 of the next year) print the prior-year quarter, and does it agree with
 * `value`? The print proves that the filled quarter and the current quarter share one reporting basis, as the
 * July baseline row does otherwise. Also requires the season to have been read on or before the snapshot day.
 * ponytail: while taiwanSingleQuarters prefers the newer filing's comparative, `value` is that print and the
 * agreement holds by construction; the check keeps the fill closed if the derivation ever changes.
 * @param {object} s Snapshot being checked (meta.asOf or meta.fetchedAt).
 * @param {object} x Taiwan exchange series (taiwanSeries: latest, keyOf).
 * @param {string} period End of the Q3 report of the next year, YYYY-09-30.
 * @param {number} value The MOPS single quarter in TWD that would be filled.
 * @param {function(number, number): boolean} agree The fill's agreement test (tolerance and 500 TWD floor).
 * @returns {{agree:boolean, status:string, source:'MOPS', season:string, ...}}
 */
function twPrintedCheck(s, x, period, value, agree) {
  const season = x.keyOf(period), o = x.latest[season];
  const out = { agree: false, status: 'no-printed-report', source: 'MOPS', season };
  if (!o) return out;
  const [roc, q] = season.split('Q').map(Number);
  const v = S.taiwanSeasonValues(o, roc, q);
  // Seasons 2 and 3 print [quarter, prior-year quarter, YTD, prior YTD]; fillPeriods are Q3 ends (validatePolicy).
  if (!v || !finite(v.priorQuarter)) return { ...out, status: 'prior-quarter-not-printed' };
  const firstRead = String(o.confirmedBy?.[0]?.fetchedAt || '').slice(0, 10);
  const snapshotDay = String(s.meta.asOf || s.meta.fetchedAt || '').slice(0, 10);
  const evidence = { ...out, line: o.line, column: o.columns[1][0], printed: o.columns[1][1], printedPriorQuarter: v.priorQuarter,
    printedQuarter: v.quarter, firstReadAt: o.confirmedBy?.[0]?.fetchedAt || null };
  if (!isDay(firstRead) || !isDay(snapshotDay) || firstRead > snapshotDay) return { ...evidence, status: 'read-after-snapshot' };
  if (!agree(value, v.priorQuarter)) return { ...evidence, status: 'fill-value-differs-from-print' };
  return { ...evidence, agree: true, status: 'agree' };
}
/** K2-TW reason sentence: names the MOPS season, line, column and the printed figure as it appears in the filing. */
function twPrintedReason(pc, period) {
  const [int, frac] = String(pc.printed).split('.');
  const printed = int.replace(/\B(?=(\d{3})+$)/g, ',') + (frac === undefined ? '' : '.' + frac);
  // Review 23.11. (M2): the figure stays as MOPS prints it (findable with Ctrl+F), followed by its German reading.
  const twd = Number(pc.printed) * 1000, big = Math.abs(twd) >= 1e9;
  const reading = Number.isFinite(twd) ? String(Math.round(twd / (big ? 1e8 : 1e5)) / 10).replace('.', ',') + (big ? ' Mrd.' : ' Mio.') + ' TWD' : null;
  const roc = Number(String(pc.season).split('Q')[0]);
  return `Die Firma druckt diesen Wert selbst als Vorjahresquartal im MOPS-Bericht zum ${Number(period.slice(5, 7)) / 3}. Quartal ` +
    `${period.slice(0, 4)} (Saison ${pc.season}, Jahr ${roc} der taiwanischen Zählung = ${roc + 1911}), Zeile ${pc.line}, Spalte ${pc.column} ` +
    `(gedruckt „${printed}“ in Tausend TWD${reading ? ', also rund ' + reading : ''}).`;
}

// Positional readers zip the quarterly bundle. Insert only into demonstrably aligned axes,
// carrying a null for every missing sibling value; keep a sibling already on the new axis.
// The saved arrays are only the fields this overlay changes, so stripping it preserves unrelated fields.
function insertQuarter(s, period, index, row) {
  const ts0 = s.timeseries, ends = ts0.revenueQEnds, n = ends.length;
  const date = end => typeof end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(end) &&
    Number.isFinite(Date.parse(end)) && new Date(end).toISOString().slice(0, 10) === end;
  if (!ends.every(date) || ends.some((end, i) => i > 0 && end >= ends[i - 1])) return null;
  const splice = (list, item) => [...list.slice(0, index), item, ...list.slice(index)];
  const nextEnds = splice(ends, period), ts = { ...ts0 }, originals = {}, periodOriginals = {};
  const periods0 = s.meta?.statementPeriods;
  let periods = periods0;
  const save = (field, next) => { originals[field] = ts0[field]; ts[field] = next; };
  const movePeriods = (field, length, item) => {
    const list = periods0?.[field];
    if (!Array.isArray(list) || !list.length) return true;
    if (list.length !== length) return false;
    if (periods === periods0) periods = { ...periods0 };
    periodOriginals[field] = list; periods[field] = splice(list, item);
    return true;
  };
  save('revenueQ', splice(ts0.revenueQ, row)); save('revenueQEnds', nextEnds);
  if (!movePeriods('revenueQ', n, { end: period, duration: '3M', currency: q4().envelope(s).currency,
    unit: 'currency', basis: 'exchange-fill' })) return null;
  if (Array.isArray(ts0.reportedRevenueQEnds)) {
    if (ts0.reportedRevenueQEnds.length !== n) return null;
    save('reportedRevenueQEnds', splice(ts0.reportedRevenueQEnds, period));
  }
  const prefix = (list, axis) => list.length <= axis.length && list.every((end, i) => end === axis[i]);
  for (const field of ['opIncQ', 'grossProfitQ', 'netIncomeQ']) {
    const values = ts0[field];
    if (!Array.isArray(values) || !values.length) continue;
    const key = field + 'Ends', ownEnds = ts0[key];
    if (Array.isArray(ownEnds)) {
      if (ownEnds.length !== values.length) return null;
      if (ownEnds.includes(period) && prefix(ownEnds, nextEnds)) continue;
      if (!prefix(ownEnds, ends)) return null;
    }
    // Undated siblings use the vendor bundle's positional contract, including netIncomeQ.
    // A shorter array ending before the insertion has no older value to move.
    if (index > values.length) continue;
    save(field, splice(values, null));
    if (Array.isArray(ownEnds)) save(key, splice(ownEnds, period));
    if (!movePeriods(field, values.length, null)) return null;
  }
  return { snapshot: { ...s, timeseries: ts, ...(periods !== periods0 ? { meta: { ...s.meta, statementPeriods: periods } } : {}) },
    originalAligned: { timeseries: originals, statementPeriods: periodOriginals } };
}

// ── Copy-on-write application ────────────────────────────────────────────────
function writer(snapshot) {
  let out = snapshot;
  const put = (container, field, i, row) => {
    if (out === snapshot) out = { ...snapshot };
    if (out[container] === snapshot[container]) out[container] = { ...snapshot[container] };
    if (out[container][field] === snapshot[container][field]) out[container][field] = snapshot[container][field].slice();
    out[container][field][i] = row;
  };
  const meta = m => { if (out === snapshot) out = { ...snapshot }; out.meta = m; };
  return { put, meta, get: () => out };
}

/** Review 23.11. (M2): the acceleration text names its quarter, so it is not read as the filled Q3 next to it.
 * @param {string} period Quarter end YYYY-MM-DD of the withheld cell. @returns {string} German reason. */
const accelerationReason = period => /^\d{4}-(03-31|06-30|09-30|12-31)$/.test(period || '')
  ? REASONS.acceleration.replace('Vorjahresquartal ausgeblendet', `Vorjahresquartal ${Number(period.slice(5, 7)) / 3}. Quartal ${period.slice(0, 4)} ausgeblendet`)
  : REASONS.acceleration;
function withholdQuarters(s, res) {
  const w = writer(s), rows = s.timeseries.revenueQ;
  const growthOff = res.growth && !['agree', 'none', 'quarter'].includes(res.growth.status);
  const levelText = growthOff ? REASONS.growth : res.growth?.status === 'none' ? REASONS.levelNoAnnual : REASONS.level;
  for (const h of res.withhold) {
    const row = rows[h.index];
    w.put('timeseries', 'revenueQ', h.index, { ...(row && typeof row === 'object' ? row : {}), value: null,
      financialMissing: { reasonCode: h.fillPeriod ? 'exchange-quarter-mismatch' : 'exchange-pair-mismatch',
        reason: h.fillPeriod ? REASONS.lateQuarter : h.level ? levelText : accelerationReason(h.period),
        period: h.period, originalVendorRow: row,
        exchange: { nativeValue: h.exchangeNative, line: res.line, source: res.source, stratum: res.stratum } } });
  }
  return w.get();
}

/** Apply a result (active mode). @param {object} s stripped snapshot @param {object} res evaluate() result @returns {object} */
function applyResult(s, res) {
  if (!res) return s;
  const input = s;
  if (res.withhold.length && res.category === 'would-fill') s = withholdQuarters(s, res); // S1: withhold, then fill
  else if (res.withhold.length) {
    let out = withholdQuarters(s, res);
    if (res.category === 'would-withhold-growth') {
      const w = writer(out), rows = out.annual?.annualRev;
      // Every annual revenue cell older than the newest is withheld, so no reader pairs other years instead.
      (Array.isArray(rows) ? rows : []).forEach((row, i) => {
        if (i === 0 || !finite(valueOf(row))) return;
        w.put('annual', 'annualRev', i, { ...(row && typeof row === 'object' ? row : {}), value: null,
          financialMissing: { reasonCode: 'exchange-annual-mismatch', reason: REASONS.growth,
            period: out.annual.annualRevEnds?.[i] ?? null, originalVendorRow: row } });
      });
      out = w.get();
      if (out.meta?.annualRevNewerYear) {
        // Kept in place as null (key order unchanged); the original lives in meta.exchangeCheck.
        w.meta({ ...out.meta, annualRevNewerYear: null, exchangeCheck: { withheldAnnualRevNewerYear: out.meta.annualRevNewerYear } });
        out = w.get();
      }
    }
    return out;
  }
  if (res.category === 'would-fill') {
    const f = res.fill, row = f.inserted ? null : s.timeseries.revenueQ[f.index], env = q4().envelope(s);
    const w = writer(s);
    const cell = { ...(row && typeof row === 'object' ? row : {}), value: f.nativeValue * env.factor,
      exchangeFill: { period: f.period, nativeValue: f.nativeValue, nativeCurrency: env.currency, line: res.line,
        derivation: f.derivation, operands: f.operands, source: f.source, sourceId: f.sourceId, dataDate: f.dataDate,
        fetchedAt: f.fetchedAt, reason: f.reason, ...(f.printedCheck ? { printedCheck: f.printedCheck } : {}), originalVendorRow: row } };
    if (f.inserted) {
      const insertion = insertQuarter(s, f.period, f.index, cell);
      if (!insertion) return input; // review 23.11. (N1): no fill, so no S1 withhold either
      cell.exchangeFill.insertedRow = true;
      cell.exchangeFill.originalAligned = insertion.originalAligned;
      return insertion.snapshot;
    }
    w.put('timeseries', 'revenueQ', f.index, cell);
    return w.get();
  }
  return s;
}

/** Remove the step's own markers and restore the original vendor cells.
 * @param {object} s snapshot
 * @returns {object} the same object when there is no marker, else a copy with the vendor cells restored */
function stripOwn(s) {
  if (!s || typeof s !== 'object') return s;
  const timeseries = Object.getOwnPropertyDescriptor(s, 'timeseries')?.value;
  const revenue = timeseries && Object.getOwnPropertyDescriptor(timeseries, 'revenueQ')?.value;
  for (const row of Array.isArray(revenue) ? revenue : []) {
    const saved = row?.exchangeFill?.insertedRow && row.exchangeFill.originalAligned;
    if (!saved) continue;
    s = { ...s, timeseries: { ...s.timeseries, ...saved.timeseries } };
    if (Object.keys(saved.statementPeriods || {}).length) s.meta = { ...s.meta,
      statementPeriods: { ...s.meta.statementPeriods, ...saved.statementPeriods } };
  }
  const w = writer(s);
  for (const [container, field] of [['timeseries', 'revenueQ'], ['annual', 'annualRev']]) {
    // Snapshots are JSON data: never execute an accessor here (same rule as lib/zero-financials-guard.js).
    const bundle = Object.getOwnPropertyDescriptor(s, container)?.value;
    const rows = bundle && Object.getOwnPropertyDescriptor(bundle, field)?.value;
    if (!Array.isArray(rows)) continue;
    rows.forEach((row, i) => {
      if (!row || typeof row !== 'object') return;
      if (row.exchangeFill) w.put(container, field, i, row.exchangeFill.originalVendorRow);
      else if (OWN_CODES.has(row.financialMissing?.reasonCode)) w.put(container, field, i, row.financialMissing.originalVendorRow);
    });
  }
  const m = Object.getOwnPropertyDescriptor(w.get(), 'meta')?.value;
  if (m && typeof m === 'object' && Object.hasOwn(m, 'exchangeCheck')) {
    const { exchangeCheck, ...rest } = m;
    if (exchangeCheck && Object.hasOwn(exchangeCheck, 'withheldAnnualRevNewerYear')) rest.annualRevNewerYear = exchangeCheck.withheldAnnualRevNewerYear;
    w.meta(rest);
  }
  return w.get();
}

/**
 * The step. Mode off: own markers removed, nothing else (the identical object when there are none).
 * @param {object} snapshot snapshot after the hand tables
 * @param {object} [options] {mode, context: {stores, baseline}, tolerance}
 * @returns {{snapshot:object, mode:string, result:object|null}}
 */
function applyExchangeCheck(snapshot, options = {}) {
  const mode = options.mode ?? policy.mode;
  if (!MODES.includes(mode)) throw new Error('Invalid exchange-quarter mode: ' + mode);
  const base = stripOwn(snapshot);
  if (mode === 'off' || !base?.meta?.ticker) return { snapshot: base, mode, result: null };
  const result = evaluate(base, options.context || defaultContext(), options);
  const apply = mode === 'active' || (mode === 'fill-only' && result?.category === 'would-fill');
  return { snapshot: apply ? applyResult(base, result) : base, mode, result };
}

/** Additive board-history record of exchange-sourced or withheld cells (null when none).
 * @param {object} snapshot prepared snapshot @returns {object|null} */
function exchangeRecord(snapshot) {
  const filled = [], withheld = [];
  for (const [container, field] of [['timeseries', 'revenueQ'], ['annual', 'annualRev']]) {
    for (const row of Array.isArray(snapshot?.[container]?.[field]) ? snapshot[container][field] : []) {
      if (row?.exchangeFill) filled.push({ field, period: row.exchangeFill.period, nativeValue: row.exchangeFill.nativeValue,
        source: row.exchangeFill.source, dataDate: row.exchangeFill.dataDate, originalVendorValue: valueOf(row.exchangeFill.originalVendorRow) ?? null });
      else if (OWN_CODES.has(row?.financialMissing?.reasonCode)) withheld.push({ field, period: row.financialMissing.period,
        reasonCode: row.financialMissing.reasonCode, originalVendorValue: valueOf(row.financialMissing.originalVendorRow) ?? null });
    }
  }
  return filled.length || withheld.length ? { filled, withheld } : null;
}

module.exports = { applyExchangeCheck, evaluate, exchangeSiblings, applyResult, stripOwn, exchangeRecord, loadStores, loadPrinted, printedCheck, twPrintedCheck, loadBaseline, accelerationReason,
  defaultContext, validatePolicy, policy, REASONS, UNCHECKED_TEXT, OWN_CODES, MODES };
