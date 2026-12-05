'use strict';
/**
 * lib/exchange-quarter-store.js — pure helpers for the exchange-quarters store
 * (external-data/exchange-quarters/{cn,tw,br}.json, written by scripts/fetch-exchange-quarters.js).
 *
 * Read by lib/exchange-quarter-check.js (Tag 1403: pair guard and fill; Brazil since W7 04.12.2026) in the mode of
 * configs/exchange-quarter-policy.json (fill-only: an empty 2025-09-30 revenue cell can be filled).
 *
 * What lives here:
 *   - the period windows (which quarter ends / MOPS seasons a run fetches),
 *   - the China report seasons (daily fetch inside, weekly outside),
 *   - cumulative -> single quarter for China, with the report-type chain check,
 *   - MOPS season columns -> values for Taiwan (column order per season, YTD starts on 01-01,
 *     Q4 = FY - 9M, thousand TWD),
 *   - the append-only merge with confirmations and its guard, and the line-per-company serialiser.
 */
const { dekumuliere } = require('../scripts/build-cnannual.js');

const QUARTER_ENDS = ['03-31', '06-30', '09-30', '12-31'];
// Eastmoney GINCOME/SINCOME REPORT_TYPE per period end of a December fiscal year. Measured on
// 000958.SZ (PROBE-china 1.3): 一季报 = 3 months, 中报 = 6, 三季报 = 9, 年报 = 12, all year to date.
const CN_REPORT_TYPE = { '03-31': '一季报', '06-30': '中报', '09-30': '三季报', '12-31': '年报' };
const CN_REPORT_TYPES = new Set(Object.values(CN_REPORT_TYPE));
const CN_LINES = { total: 'total', operate: 'operate' };
// MOPS t164sb04 prints amounts in thousand TWD (新台幣仟元; PROBE-taiwan 2a: 6446 Q2-2026 6,855,431
// equals the vendor quarter / fx / 1000 and the filing's "$6,855,431").
const TW_UNIT = 1000;
const ROC_OFFSET = 1911;

const iso = (y, md) => y + '-' + md;

/** The n quarter ends strictly before `todayIso`, newest first.
 * @param {string} todayIso YYYY-MM-DD
 * @param {number} n how many quarter ends
 * @returns {string[]} YYYY-MM-DD, newest first */
function quarterEndsBefore(todayIso, n) {
  const out = [];
  let y = Number(todayIso.slice(0, 4));
  let i = QUARTER_ENDS.length - 1;
  while (out.length < n) {
    const d = iso(y, QUARTER_ENDS[i]);
    if (d < todayIso) out.push(d);
    i -= 1;
    if (i < 0) { i = QUARTER_ENDS.length - 1; y -= 1; }
  }
  return out;
}

/** China: the last 7 quarter ends before today plus the fiscal-year end before the oldest one
 *  (spec S2: on 02.10.2026 that is 2024-12-31 next to 2025-03-31 .. 2026-09-30). The FY end is
 *  needed for the annual-pair check of G2b and is fetched even when it is not one of the 7.
 * @param {string} todayIso YYYY-MM-DD
 * @returns {string[]} period ends, newest first */
function chinaPeriodWindow(todayIso) {
  const q = quarterEndsBefore(todayIso, 7);
  const fyBefore = iso(Number(q[q.length - 1].slice(0, 4)) - 1, '12-31');
  return q.includes(fyBefore) ? q : [...q, fyBefore];
}

/** Taiwan: the last 5 quarter ends before today as MOPS (ROC year, season) keys. On 02.10.2026:
 *  115Q3 (not filed yet, answers 406), 115Q2, 115Q1, 114Q4 (full year only), 114Q3. 114Q3 is
 *  needed twice: for Q3-2025/Q3-2024 and as the 9M operand of Q4-2025 = FY - 9M.
 * @param {string} todayIso YYYY-MM-DD
 * @returns {{key:string,rocYear:number,season:number,periodEnd:string}[]} newest first */
function taiwanSeasonWindow(todayIso) {
  return quarterEndsBefore(todayIso, 5).map((periodEnd) => {
    const year = Number(periodEnd.slice(0, 4));
    const season = QUARTER_ENDS.indexOf(periodEnd.slice(5)) + 1;
    const rocYear = year - ROC_OFFSET;
    return { key: rocYear + 'Q' + season, rocYear, season, periodEnd };
  });
}

/** A-share report seasons (spec S3): 15.03.-05.05., 15.07.-05.09., 15.10.-20.11., inclusive.
 * @param {string} todayIso YYYY-MM-DD
 * @returns {boolean} true inside a season */
function inChinaReportSeason(todayIso) {
  const md = todayIso.slice(5);
  return (md >= '03-15' && md <= '05-05') || (md >= '07-15' && md <= '09-05') || (md >= '10-15' && md <= '11-20');
}

/**
 * China cumulative (year to date) -> single quarters.
 * @param {Object<string,{reportType:string,total?:number,operate?:number}>} ytd period end -> observation
 * @param {'total'|'operate'} line TOTAL_OPERATE_INCOME or OPERATE_INCOME
 * @returns {Object<string,number|null>|null} null when the chain is not 一季报 -> 中报 -> 三季报 -> 年报 at
 *   03-31/06-30/09-30/12-31 (e.g. a non-December fiscal year): then the company is unchecked.
 */
function chinaSingleQuarters(ytd, line) {
  if (!CN_LINES[line]) throw new Error('chinaSingleQuarters: unknown line ' + JSON.stringify(line));
  const years = new Map();
  for (const [period, o] of Object.entries(ytd)) {
    const md = period.slice(5);
    if (!o || CN_REPORT_TYPE[md] !== o.reportType) return null;
    const y = period.slice(0, 4);
    if (!years.has(y)) years.set(y, [null, null, null, null]);
    const v = o[line];
    years.get(y)[QUARTER_ENDS.indexOf(md)] = Number.isFinite(v) ? v : null;
  }
  const out = {};
  for (const [y, arr] of years) {
    const single = dekumuliere(arr);
    for (let i = 0; i < 4; i += 1) {
      const period = iso(y, QUARTER_ENDS[i]);
      if (period in ytd) out[period] = Number.isFinite(single[i]) ? single[i] : null;
    }
  }
  return out;
}

/** "3,893,772" -> 3893772; "" -> null; anything else throws (no silent NaN).
 * @param {string} s amount as printed by MOPS
 * @returns {number|null} the number, null for an empty cell */
function parseMopsNumber(s) {
  const t = String(s == null ? '' : s).trim();
  if (t === '') return null;
  if (!/^-?\d{1,3}(,\d{3})*$/.test(t)) throw new Error('MOPS number unparseable: ' + JSON.stringify(s));
  return Number(t.replace(/,/g, ''));
}

const pad2 = (n) => String(n).padStart(2, '0');
const qLabel = (roc, s) => roc + '年第' + s + '季';
const ytdLabel = (roc, s) => {
  const md = QUARTER_ENDS[s - 1];
  return roc + '年01月01日至' + roc + '年' + md.slice(0, 2) + '月' + md.slice(3) + '日';
};
const fyLabel = (roc) => roc + '年度';

/**
 * Values of one MOPS season answer, checked against the column titles printed by MOPS.
 * Season 1: [YTD, quarter, prior YTD, prior quarter] or [YTD, prior YTD]; seasons 2/3: [quarter,
 * prior quarter, YTD, prior YTD]; season 4: [FY, prior FY] (PROBE-taiwan 2a, verified on 6446; the
 * two-column season 1 seen on the first full run). The YTD title must
 * start on 01-01; any other title (another fiscal year, another order) -> null = unchecked.
 * @param {{columns:Array<[string, number|null]>}} obs stored MOPS observation (titles and printed values)
 * @param {number} rocYear ROC year of the season (114 = 2025)
 * @param {number} season 1..4
 * @returns {{quarter,priorQuarter,ytd,priorYtd}|{fy,priorFy}|null} amounts in TWD
 */
function taiwanSeasonValues(obs, rocYear, season) {
  if (!obs || !Array.isArray(obs.columns)) return null;
  const p = rocYear - 1;
  // Season 1 also comes as [YTD, prior YTD] only (33 of 150 answers on 02.10.2026, e.g. 3081.TWO,
  // 6023.TWO): YTD 01-01..03-31 is the first quarter itself.
  if (season === 1 && obs.columns.length === 2) {
    return taiwanSeasonValues({ columns: [obs.columns[0], [qLabel(rocYear, 1), obs.columns[0][1]], obs.columns[1], [qLabel(p, 1), obs.columns[1][1]]] }, rocYear, 1);
  }
  const expected = {
    1: [['ytd', ytdLabel(rocYear, 1)], ['quarter', qLabel(rocYear, 1)], ['priorYtd', ytdLabel(p, 1)], ['priorQuarter', qLabel(p, 1)]],
    2: [['quarter', qLabel(rocYear, 2)], ['priorQuarter', qLabel(p, 2)], ['ytd', ytdLabel(rocYear, 2)], ['priorYtd', ytdLabel(p, 2)]],
    3: [['quarter', qLabel(rocYear, 3)], ['priorQuarter', qLabel(p, 3)], ['ytd', ytdLabel(rocYear, 3)], ['priorYtd', ytdLabel(p, 3)]],
    4: [['fy', fyLabel(rocYear)], ['priorFy', fyLabel(p)]],
  }[season];
  if (!expected || obs.columns.length !== expected.length) return null;
  const out = {};
  for (let i = 0; i < expected.length; i += 1) {
    const [label, value] = obs.columns[i];
    if (label !== expected[i][1]) return null;
    out[expected[i][0]] = Number.isFinite(value) ? value * TW_UNIT : null;
  }
  return out;
}

const periodEndOf = (rocYear, season) => iso(rocYear + ROC_OFFSET, QUARTER_ENDS[season - 1]);

/**
 * Taiwan single quarters (TWD) from the latest observation per season key ('114Q3' -> obs).
 * Seasons 1-3 give the printed quarter and prior-year quarter; Q4 = FY - 9M of the same year
 * (6446: 15,634,777 - 10,753,539 = 4,881,238). A newer filing's comparative wins over an older one.
 * @param {Object<string,{columns:Array<[string, number|null]>}>} seasons season key -> observation
 * @returns {Object<string,number>} period end -> single quarter in TWD
 */
function taiwanSingleQuarters(seasons) {
  const vals = {};
  for (const [key, obs] of Object.entries(seasons)) {
    const m = /^(\d+)Q([1-4])$/.exec(key);
    if (!m) continue;
    const v = taiwanSeasonValues(obs, Number(m[1]), Number(m[2]));
    if (v) vals[key] = { roc: Number(m[1]), season: Number(m[2]), v };
  }
  const out = {};
  const put = (period, value, rank) => {
    if (!Number.isFinite(value)) return;
    if (!out[period] || out[period].rank < rank) out[period] = { value, rank };
  };
  for (const { roc, season, v } of Object.values(vals)) {
    const rank = roc * 10 + season;
    if (season <= 3) {
      put(periodEndOf(roc, season), v.quarter, rank);
      put(periodEndOf(roc - 1, season), v.priorQuarter, rank);
    } else {
      const nine = vals[roc + 'Q3'];
      if (nine && Number.isFinite(v.fy) && Number.isFinite(nine.v.ytd)) put(periodEndOf(roc, 4), v.fy - nine.v.ytd, rank);
      if (nine && Number.isFinite(v.priorFy) && Number.isFinite(nine.v.priorYtd)) put(periodEndOf(roc - 1, 4), v.priorFy - nine.v.priorYtd, rank);
    }
  }
  return Object.fromEntries(Object.entries(out).map(([k, o]) => [k, o.value]));
}

// ── Brazil (CVM ITR/DFP open data) ───────────────────────────────────────────
// CVM accounts kept in br.json (fixed codes of the standard chart, ST_CONTA_FIXA = S):
// DRE 3.01 revenue, 3.03 gross profit, 3.05 result before financial result and taxes (EBIT),
// 3.11 consolidated net income, 3.11.01 its part attributable to the parent's owners; DFC 6.01 operating cash flow. Capex has no fixed code (6.02.xx differs
// per company) and is not kept.
const BR_FIELDS = { '3.01': 'rev', '3.03': 'gp', '3.05': 'ebit', '3.11': 'ni', '3.11.01': 'niParent', '6.01': 'cfo' };
// Banks and insurers file another DRE scheme under the same codes (3.05 = result before taxes or other operating
// items, 3.11 = continued operations, bank net income on 3.09; review PR #115 M3). Recognised by the 3.01 label;
// such documents give no single quarters at all.
const BR_FINANCIAL = /intermedia|segur|prêmio|previd/i;

/** CVM CSV (latin1 already decoded, ';' separated, no quoting) -> array of row objects.
 * A row whose field count differs from the header throws: the files carry no quoting, so a
 * mismatch means a format change, and guessing columns would put numbers in the wrong field.
 * @param {string} text file text
 * @param {string} name file name for the error message
 * @returns {object[]} rows keyed by the header names */
function parseCvmCsv(text, name) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.length);
  if (!lines.length) return [];
  const head = lines[0].split(';');
  return lines.slice(1).map((l, i) => {
    const f = l.split(';');
    if (f.length !== head.length) throw new Error(name + ' line ' + (i + 2) + ': ' + f.length + ' fields, header has ' + head.length);
    const o = {};
    head.forEach((h, j) => { o[h] = f[j]; });
    return o;
  });
}

const monthIndex = (iso) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
const lastDay = (y, m0) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
/** Months covered by [ini, end] when ini is a month's first day and end a month's last day, else null.
 * @param {string} ini YYYY-MM-DD
 * @param {string} end YYYY-MM-DD
 * @returns {number|null} month count */
function monthsSpan(ini, end) {
  if (!/^\d{4}-\d{2}-01$/.test(ini) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;
  if (Number(end.slice(8)) !== lastDay(Number(end.slice(0, 4)), Number(end.slice(5, 7)) - 1)) return null;
  return monthIndex(end) - monthIndex(ini) + 1;
}
/** Last day of the month three months before `end`'s month.
 * @param {string} end YYYY-MM-DD (a month's last day)
 * @returns {string} YYYY-MM-DD */
function quarterBefore(end) {
  const mi = monthIndex(end) - 3;
  const y = Math.floor(mi / 12), m0 = mi % 12;
  return y + '-' + String(m0 + 1).padStart(2, '0') + '-' + String(lastDay(y, m0)).padStart(2, '0');
}

/**
 * Single quarters of one br.json company from the newest observation of every document.
 * Only the document's own period is stored (DT_FIM_EXERC = DT_REFER, ORDEM_EXERC = ÚLTIMO), so every
 * value is the one the company filed for that period at that time (no later restated comparative).
 * A three-month row is taken as it stands; a longer year-to-date row becomes a quarter as YTD minus
 * the YTD three months earlier with the same start (Q4 = DFP year minus the Q3 nine months, cash flow
 * always). A derived quarter carries derived:true and the later of the two receipt dates.
 * Zeros are not values where they cannot be (review PR #115 H2): 3.11.01 (niParent) = 0 while 3.11 of the
 * same row is not 0 is a placeholder (CVM files 0 when the company does not split the result), and no
 * quarter is derived when exactly one of the two legs is 0 (a gap instead of the whole year as a quarter).
 * Both are named gaps, {value: null, gap: 'placeholder-zero' | 'one-zero-leg'}, so a reader neither drops the
 * quarter silently nor puts another line in its place (Codex R-pr115 F1). A filed gap beats a derived value.
 * A company with the financial scheme (BR_FINANCIAL on a 3.01 label of any document) gives no quarters.
 * @param {object} company br.json company ({docs: {'ITR 2026-06-30': [obs...]}})
 * @returns {Object<string, Object<string, {value:number, received:string, derived:boolean, basis:string}>>}
 *   quarter end -> field (rev 3.01, gp 3.03, ebit 3.05, ni 3.11, niParent 3.11.01, cfo 6.01) -> value
 */
function brSingleQuarters(company) {
  const lists = Object.entries((company && company.docs) || {});
  if (lists.some(([, list]) => BR_FINANCIAL.test(list[list.length - 1].revenueLabel || ''))) return {};
  const rows = new Map();   // 'acc ini end' -> {v, received, basis, placeholder}
  for (const [key, list] of lists) {
    const end = key.slice(4);
    const obs = list[list.length - 1];
    const vals = obs.values || {};
    for (const [k, v] of Object.entries(vals)) {
      const [acc, ini] = k.split(' ');
      // a filed 0 owner profit next to a real 3.11: a placeholder, and no YTD difference may stand in for it (review R2-1, Intelbras Q2 2026)
      const placeholder = acc === '3.11.01' && v === 0 && !!vals['3.11 ' + ini];
      rows.set(acc + ' ' + ini + ' ' + end, { v, received: obs.received, basis: obs.basis, placeholder });
    }
  }
  const out = {};
  const put = (end, acc, cell) => {
    const f = BR_FIELDS[acc];
    if (!f) return;
    const q = out[end] || (out[end] = {});
    // a filed three-month row (value or gap) beats a derived one; between derived cells a gap wins (no guessing)
    if (!q[f] || (q[f].derived && (!cell.derived || cell.value === null))) q[f] = cell;
  };
  const gap = (why, r, derived) => ({ value: null, gap: why, received: r.received, derived, basis: r.basis });
  for (const [k, r] of rows) {
    const [acc, ini, end] = k.split(' ');
    const m = monthsSpan(ini, end);
    if (m === 3) { put(end, acc, r.placeholder ? gap('placeholder-zero', r, false) : { value: r.v, received: r.received, derived: false, basis: r.basis }); continue; }
    if (!(m > 3) || m % 3) continue;
    const prev = rows.get(acc + ' ' + ini + ' ' + quarterBefore(end));
    if (!prev || prev.basis !== r.basis) continue;   // no earlier YTD of the same start, or consolidated vs individual mixed
    const received = r.received > prev.received ? r.received : prev.received;
    if (r.placeholder || prev.placeholder) { put(end, acc, gap('placeholder-zero', { ...r, received }, true)); continue; }
    if ((prev.v === 0) !== (r.v === 0)) { put(end, acc, gap('one-zero-leg', { ...r, received }, true)); continue; }   // one leg 0, the other not
    put(end, acc, { value: r.v - prev.v, received, derived: true, basis: r.basis });
  }
  return out;
}

// ── Append-only merge ────────────────────────────────────────────────────────
const META = new Set(['confirmedBy']);
const identity = (o) => JSON.stringify(Object.keys(o).filter((k) => !META.has(k)).sort().map((k) => [k, o[k]]));

/**
 * Merge one fresh reading into an observation list (mutates `list`).
 * Same numbers as the last observation: no new observation; a confirmation {src, fetchedAt,
 * updateDate} is appended only when updateDate differs from the last confirmation. Every other
 * re-reading is recorded once per run in the source entry (China: `periods` minus `absent`,
 * Taiwan: `read`), see lastConfirmedAt(). Spec S1 asked for one confirmation per fetch; measured
 * on the first China pass that would rewrite every company line on every run (about 2.2 MB more
 * per run on an 8 MB file and a full-file git delta each day), so the plain re-readings live in
 * the run log instead. Different numbers: a new observation is appended (restatement signal).
 * Nothing is ever removed.
 * @param {object[]} list observation list of one key (mutated)
 * @param {object} fresh the new reading without confirmations
 * @param {{src:string,fetchedAt:string,updateDate:string|null}} conf this fetch
 * @returns {'new'|'confirmed'|'changed'}
 */
function mergeObservation(list, fresh, conf) {
  const last = list[list.length - 1];
  if (last && identity(last) === identity(fresh)) {
    const lc = last.confirmedBy[last.confirmedBy.length - 1];
    if (!lc || lc.updateDate !== conf.updateDate) last.confirmedBy.push({ ...conf });
    return 'confirmed';
  }
  list.push({ ...fresh, confirmedBy: [{ ...conf }] });
  return last ? 'changed' : 'new';
}

/**
 * fetchedAt of the newest run that read the latest observation of (ticker, key) again.
 * China key = period end: a run covers it when `periods` lists it and `absent[key]` does not list
 * the ticker. Taiwan key = season ('115Q2'): the run's `read` list holds 'ticker key'.
 * @param {object} store parsed cn.json or tw.json
 * @param {string} tk Yahoo ticker
 * @param {string} key period end (China) or season key (Taiwan)
 * @returns {string|null}
 */
function lastConfirmedAt(store, tk, key) {
  let best = null;
  for (const s of Object.values(store.sources || {})) {
    const hit = store.market === 'CN'
      ? (s.periods || []).includes(key) && !((s.absent || {})[key] || []).includes(tk)
      : (s.read || []).includes(tk + ' ' + key);
    if (hit && (!best || s.fetchedAt > best)) best = s.fetchedAt;
  }
  return best;
}

const stable = (v) => JSON.stringify(v);
function fail(path, why) {
  throw new Error('append-only violated at ' + path + ': ' + why + '. Nothing is written.');
}

/**
 * Throws when `next` loses or changes anything of `prev`: a source, a company, a period, an
 * observation or a confirmation. Mutable bookkeeping outside
 * observations (Taiwan `noData`) is not part of the guarantee.
 * @param {object|null} prev the store as committed (null for a first run)
 * @param {object} next the store about to be written
 * @returns {void} throws on any violation
 */
function assertAppendOnly(prev, next) {
  if (!prev) return;
  for (const s of Object.keys(prev.sources || {})) {
    if (!next.sources || stable(next.sources[s]) !== stable(prev.sources[s])) fail('sources.' + s, 'source entry removed or changed');
  }
  for (const [tk, pc] of Object.entries(prev.companies || {})) {
    const nc = next.companies && next.companies[tk];
    if (!nc) fail(tk, 'company removed');
    for (const group of Object.keys(pc)) {
      const pg = pc[group];
      if (!pg || typeof pg !== 'object' || Array.isArray(pg)) {
        if (group !== 'noData' && stable(nc[group]) !== stable(pg)) fail(tk + '.' + group, 'company field changed');
        continue;
      }
      if (group === 'noData') continue;
      for (const [period, plist] of Object.entries(pg)) {
        const nlist = nc[group] && nc[group][period];
        if (!Array.isArray(nlist)) fail(tk + '.' + group + '.' + period, 'period removed');
        if (nlist.length < plist.length) fail(tk + '.' + group + '.' + period, 'observation removed');
        plist.forEach((po, i) => {
          const no = nlist[i];
          const where = tk + '.' + group + '.' + period + '[' + i + ']';
          if (identity(no) !== identity(po)) fail(where, 'observation changed');
          if (no.confirmedBy.length < po.confirmedBy.length
            || stable(no.confirmedBy.slice(0, po.confirmedBy.length)) !== stable(po.confirmedBy)) fail(where, 'confirmation removed or changed');
        });
      }
    }
  }
}

/** JSON with one source and one company per line (readable diffs), keys sorted. Ends with \n.
 * @param {object} store the store object
 * @returns {string} file text */
function serialiseStore(store) {
  const head = Object.keys(store).filter((k) => k !== 'sources' && k !== 'companies');
  const block = (obj) => Object.keys(obj).sort().map((k) => JSON.stringify(k) + ':' + JSON.stringify(obj[k])).join(',\n');
  const parts = head.map((k) => JSON.stringify(k) + ':' + JSON.stringify(store[k]));
  parts.push('"sources":{\n' + block(store.sources || {}) + '\n}');
  parts.push('"companies":{\n' + block(store.companies || {}) + '\n}');
  return '{' + parts.join(',\n') + '}\n';
}

module.exports = {
  QUARTER_ENDS, CN_REPORT_TYPE, CN_REPORT_TYPES, TW_UNIT, ROC_OFFSET,
  quarterEndsBefore, chinaPeriodWindow, taiwanSeasonWindow, inChinaReportSeason,
  chinaSingleQuarters, parseMopsNumber, taiwanSeasonValues, taiwanSingleQuarters,
  mergeObservation, lastConfirmedAt, assertAppendOnly, serialiseStore,
  BR_FIELDS, BR_FINANCIAL, parseCvmCsv, monthsSpan, quarterBefore, brSingleQuarters,
};
