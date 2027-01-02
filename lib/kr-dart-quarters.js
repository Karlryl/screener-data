'use strict';
/**
 * lib/kr-dart-quarters.js — pure helpers for the OpenDART (Korea, FSS) quarterly revenue store
 * KR store under external-data/exchange-quarters (W2, 19.12.2026). Written by scripts/fetch-kr-dart-quarters.js,
 * compared with the board by scripts/kr-dart-shadow-report.js.
 *
 * SHADOW: no board reader loads kr.json (guard: tests/kr-dart-quarters.test.js). No board number moves.
 *
 * Source facts (OpenDART guide, fnlttSinglAcntAll, https://opendart.fss.or.kr/guide/detail.do?apiGrpCd=DS003&apiId=2019020,
 * read 19.12.2026; measured live on SK hynix the same day):
 *   - reprt_code 11013 = Q1 report, 11012 = half-year report, 11014 = Q3 report, 11011 = annual report; data from 2015.
 *   - fs_div CFS = consolidated, OFS = separate. CFS answers 013 (no data) for a company without consolidated statements.
 *   - thstrm_amount on an income statement row of a quarterly or half-year report is the three-month amount
 *     ("분/반기 보고서이면서 (포괄)손익계산서 일 경우 [3개월] 금액"); thstrm_add_amount is the year-to-date amount.
 *     SK hynix 2026: Q1 52,576,287 / H1 ytd 131,895,033 = Q1 + Q2 79,318,746 / 9M ytd 236,510,516 = H1 + Q3 104,615,483
 *     (million KRW, printed in won). In the annual report thstrm_amount is the full year and thstrm_add_amount is empty.
 *   - amounts are in won (currency field 'KRW'); SK hynix FY2025 revenue 97,146,675,000,000.
 *   - Q4 is not filed as a quarter: Q4 = FY (11011) minus the 9M year to date of the Q3 report (11014), same basis.
 *   - Status 000 ok, 013 no data; 010/011/012/901 key or access problems; 020 request limit (usually 20,000 requests).
 */

const REPORTS = {
  11013: { quarter: 1, md: '03-31' },
  11012: { quarter: 2, md: '06-30' },
  11014: { quarter: 3, md: '09-30' },
  11011: { quarter: 4, md: '12-31' },
};
const REPORT_OF_MD = { '03-31': '11013', '06-30': '11012', '09-30': '11014', '12-31': '11011' };
// Fixed rank of the revenue line, never chosen by the size of the value (W17 plan 4.1). The XBRL element first;
// only a statement without it falls back to the printed Korean label, in this order.
const REVENUE_ID = 'ifrs-full_Revenue';
const REVENUE_NAMES = ['매출액', '수익(매출액)', '매출', '영업수익'];
const INCOME_STATEMENTS = new Set(['IS', 'CIS']);
// Statuses that mean "this key or this account cannot work today": the run stops, nothing more is asked.
const FATAL_STATUS = new Set(['010', '011', '012', '020', '021', '101', '800', '901']);
// shape of an OpenDART key ("발급받은 인증키(40자리)")
const KEY_RE = /^[0-9A-Za-z]{40}$/;

/**
 * Printed OpenDART amount -> number. '' / null / '-' -> null; thousands separators are removed; anything else throws.
 * @param {*} raw thstrm_amount or thstrm_add_amount as delivered
 * @returns {number|null} the amount in won, null for an empty cell
 */
function parseAmount(raw) {
  if (raw == null) return null;
  const t = String(raw).replace(/,/g, '').trim();
  if (t === '' || t === '-') return null;
  if (!/^-?\d+$/.test(t)) throw new Error('OpenDART amount unparseable: ' + JSON.stringify(raw));
  const n = Number(t);
  if (!Number.isSafeInteger(n)) throw new Error('OpenDART amount outside the safe integer range: ' + JSON.stringify(raw));
  return n;
}

const normName = (s) => String(s || '').replace(/\s+/g, '');

/**
 * The revenue line of one fnlttSinglAcntAll answer (income statement rows only, IS or CIS).
 * Several rows with the same values (the same line in IS and CIS) count once; different values on the
 * same rank are ambiguous and give a named gap, never a guess.
 * @param {object[]} list the `list` of a status-000 answer
 * @returns {{account:string, sjDiv:string, value:number|null, ytd:number|null}|{gap:string, detail?:string}}
 */
function pickRevenue(list) {
  const rows = (Array.isArray(list) ? list : []).filter((r) => INCOME_STATEMENTS.has(r && r.sj_div));
  let hits = rows.filter((r) => r.account_id === REVENUE_ID);
  let account = REVENUE_ID;
  if (!hits.length) {
    for (const name of REVENUE_NAMES) {
      hits = rows.filter((r) => normName(r.account_nm) === name);
      if (hits.length) { account = name; break; }
    }
  }
  if (!hits.length) return { gap: 'no-revenue-line' };
  const currencies = new Set(hits.map((r) => r.currency || ''));
  if (currencies.has('')) return { gap: 'currency-missing' };
  if (currencies.size !== 1 || !currencies.has('KRW')) return { gap: 'currency-not-krw', detail: [...currencies].join(',') };
  const parsed = hits.map((r) => ({ sjDiv: r.sj_div, value: parseAmount(r.thstrm_amount), ytd: parseAmount(r.thstrm_add_amount) }));
  const distinct = new Set(parsed.map((p) => p.value + '|' + p.ytd));
  if (distinct.size > 1) return { gap: 'ambiguous-revenue-line', detail: account + ' x' + hits.length };
  return { account, sjDiv: parsed[0].sjDiv, value: parsed[0].value, ytd: parsed[0].ytd };
}

/**
 * Report keys ('2026-11014') a run may ask for: the reports of the last `n` quarter ends before today whose
 * quarter ended at least `leadDays` ago, plus the Q3, half-year and Q1 report of every fiscal year whose annual
 * report is in the window (the 9M year to date is the second operand of Q4, and Q4 needs the whole chain).
 * @param {string} todayIso YYYY-MM-DD
 * @param {number} n quarter ends
 * @param {number} leadDays days after the quarter end before the first call
 * @returns {string[]} keys, newest first
 */
function reportWindow(todayIso, n, leadDays) {
  const ends = [];
  let y = Number(todayIso.slice(0, 4));
  let i = 3;
  const mds = ['03-31', '06-30', '09-30', '12-31'];
  while (ends.length < n) {
    const d = y + '-' + mds[i];
    if (d < todayIso) ends.push(d);
    i -= 1;
    if (i < 0) { i = 3; y -= 1; }
  }
  const due = (end) => (Date.parse(todayIso + 'T00:00:00Z') - Date.parse(end + 'T00:00:00Z')) / 86400000 >= leadDays;
  const keys = [];
  for (const end of ends.filter(due)) {
    const key = end.slice(0, 4) + '-' + REPORT_OF_MD[end.slice(5)];
    if (!keys.includes(key)) keys.push(key);
    if (end.endsWith('12-31')) {
      for (const code of ['11014', '11012', '11013']) {
        const k = end.slice(0, 4) + '-' + code;
        if (!keys.includes(k)) keys.push(k);
      }
    }
  }
  return keys;
}

/**
 * Period end of a report key ('2026-11014' -> '2026-09-30'); December fiscal years only.
 * @param {string} key YYYY-reprt_code
 * @returns {string} YYYY-MM-DD
 */
function periodEndOf(key) {
  const [y, code] = key.split('-');
  if (!REPORTS[code]) throw new Error('unknown OpenDART report key ' + JSON.stringify(key));
  return y + '-' + REPORTS[code].md;
}

const latest = (list) => (Array.isArray(list) && list.length ? list[list.length - 1] : null);

/**
 * Single quarters (won) of one kr.json company from the newest observation of each report.
 * Q1 to Q3 are the printed three-month amounts. Q4 = FY - 9M year to date of the same year's Q3 report,
 * derived:true. A company whose fiscal year does not end in December gets no quarters at all (its report codes
 * would map to other period ends), nor does one marked with a changed fiscal year end (company.yearEnd).
 * Year-to-date chain, per year, Q1 -> half-year -> Q3. A link is checked only between two reports without a gap,
 * of the same basis and account, with the amounts it needs: previous year to date + three months = this year to
 * date, within 0.1 % (Q1: three months = year to date; a Q1 without a year to date stands for itself).
 *   - A contradiction (a checked link that does not add up, or a half-year or Q3 report without a checkable link
 *     whose "three months" equal its year to date) withholds that quarter ('ytd-chain-differs' or
 *     'three-month-equals-ytd'), every later quarter of the year ('earlier-' + that name) and Q4. Which filing is
 *     wrong is not decidable here. Every cell of such a year carries yearContradicted:true, the earlier quarters
 *     keep their printed value but must not be counted as confirmed.
 *   - A half-year or Q3 report without a year to date is a gap ('no-year-to-date').
 *   - A link that cannot be checked is no contradiction: the printed quarters stay. Q4 is derived only when both
 *     links were checked. A missing Q1 is not waived, although the Q3 year to date is then still confirmed by the
 *     half year: a half-year report that contradicts Q1 (seen in 2026) could not be noticed.
 * An annual figure below the nine months (same basis and account) is a contradiction as well: the year is marked.
 * Q4 is also a named gap when a leg is missing, when annual and Q3 report differ in basis or account, or when the
 * result is negative.
 * Even then the amount is no value here: the store holds no comparison columns, so nothing shows whether the annual
 * report still covers the same businesses as the nine months (CJ CheilJedang 2025). Q4 is value null with the gap
 * 'scope-unconfirmed' and the difference in `computed`, unless the caller checks the scope itself (scopeChecked).
 * @param {object} company kr.json company ({accMt, reports: {key: [obs...]}})
 * @param {{signed?:boolean, step?:function(number[]):number, scopeChecked?:boolean}} [options] only for the statement lines, revenue uses the
 *   defaults: signed = the line may be negative, so a negative Q4 is no contradiction; step = unit the amounts were printed in
 *   (smallest tolerance of the chain, one won by default); scopeChecked = the caller checks the scope of Q4 and gets it as value
 * @returns {Object<string, {value:number|null, derived:boolean, basis:string|null, gap?:string, computed?:number, yearContradicted?:boolean, reports:string[]}>}
 */
function singleQuarters(company, { signed = false, step = () => 1, scopeChecked = false } = {}) {
  if (!company || company.accMt !== '12' || company.yearEnd) return {};
  const reports = company.reports || {};
  const years = new Set(Object.keys(reports).map((k) => k.slice(0, 4)));
  const out = {};
  const tolerant = (a, b, amounts) => Math.abs(a - b) <= Math.max(step(amounts), Math.abs(b) * 0.001);
  for (const y of years) {
    const ob = (code) => latest(reports[y + '-' + code]);
    const q1 = ob('11013'), h1 = ob('11012'), q3 = ob('11014'), fy = ob('11011');
    const checked = { '11012': false, '11014': false };
    const cells = [];
    let broken = null;
    for (const [o, code, prev] of [[q1, '11013', null], [h1, '11012', q1], [q3, '11014', h1]]) {
      if (!o) continue;
      const end = periodEndOf(y + '-' + code);
      if (o.gap) { out[end] = { value: null, derived: false, basis: o.basis || null, gap: o.gap, reports: [y + '-' + code] }; cells.push(out[end]); continue; }
      const cell = { value: o.value, derived: false, basis: o.basis, account: o.account, reports: [y + '-' + code] };
      const withhold = (why) => { cell.gap = why; cell.value = null; };
      // the previous report is a usable link only with the same basis and account (Codex review 19.12.2026, P1-3:
      // a separate Q1 is no operand for a consolidated half year)
      const linkable = prev && !prev.gap && prev.basis === o.basis && prev.account === o.account;
      // only a first quarter without a year to date stands in with its three months
      const prevYtd = code === '11013' ? 0 : !linkable ? null : code === '11012' && prev.ytd == null ? prev.value : prev.ytd;
      let contradiction = null;
      if (o.value != null && o.ytd != null && prevYtd != null) {
        if (!tolerant(prevYtd + o.value, o.ytd, [prevYtd, o.value, o.ytd])) contradiction = 'ytd-chain-differs';
        else if (code !== '11013') checked[code] = true;
      // without a usable link: a half-year or Q3 report whose "three months" equal its year to date printed the
      // cumulative amount (a chain that holds, e.g. after a zero first quarter, never gets here: review P1-2)
      } else if (o.value != null && code !== '11013' && o.ytd != null && o.value === o.ytd && o.value !== 0) contradiction = 'three-month-equals-ytd';
      if (broken) withhold('earlier-' + broken);
      else if (o.value == null) withhold('empty-quarter-amount');
      else if (code !== '11013' && o.ytd == null) withhold('no-year-to-date'); // three months or the sum so far: nothing shows which
      else if (contradiction) withhold(contradiction);
      broken = broken || contradiction;
      out[end] = cell;
      cells.push(cell);
    }
    if (fy) {
      const end = y + '-12-31';
      const keys = [y + '-11011', y + '-11014'];
      const gap = (why) => { out[end] = { value: null, derived: true, basis: fy.basis || null, gap: why, reports: keys }; };
      const q3Gap = q3 && out[periodEndOf(y + '-11014')].gap;
      if (fy.gap) gap(fy.gap);
      else if (!q3) gap('no-q3-report');
      else if (q3.gap) gap(q3.gap);
      else if (broken) gap(q3Gap === broken ? 'q3-' + broken : 'year-chain-contradiction');
      else if (q3Gap) gap('q3-' + q3Gap);
      else if (fy.basis !== q3.basis) gap('basis-mixed');
      else if (fy.account !== q3.account) gap('account-mixed');
      else if (fy.value == null || q3.ytd == null) gap('missing-leg');
      else if (!signed && fy.value - q3.ytd < 0) { gap('negative-derived-q4'); broken = 'annual-below-nine-months'; }
      else if (!h1) gap('no-half-year-report');
      else if (!q1) gap('no-q1-report');
      else if (!checked['11012']) gap('q1-h1-chain-unchecked');
      else if (!checked['11014']) gap('h1-q3-chain-unchecked');
      else out[end] = { ...(scopeChecked ? { value: fy.value - q3.ytd } : { value: null, gap: 'scope-unconfirmed', computed: fy.value - q3.ytd }), derived: true, basis: fy.basis, account: fy.account, reports: keys };
      cells.push(out[end]);
    }
    if (broken) for (const cell of cells) cell.yearContradicted = true;
  }
  return out;
}

/**
 * Board ticker -> 6-character KRX code, or null for anything that is not a Korean listing.
 * KRX codes are six characters; new listings since 2024 carry letters (0009K0.KS), so letters are allowed.
 * @param {string} ticker Yahoo ticker
 * @returns {string|null}
 */
function krxCode(ticker) {
  const m = /^([0-9A-Z]{6})\.(KS|KQ)$/.exec(String(ticker || ''));
  return m ? m[1] : null;
}

/**
 * corpCode.xml text -> Map(stock_code -> {corpCode, name}). Only six-character stock codes (listed companies).
 * Throws when the document holds no <list> record or a stock code appears twice (an unclear mapping is no mapping).
 * @param {string} xml CORPCODE.xml text
 * @returns {Map<string, {corpCode:string, name:string}>}
 */
function parseCorpCodes(xml) {
  const out = new Map();
  // split on the closing tag and read fields with indexOf: no backtracking regex over server data (security review L4)
  const field = (b, tag) => {
    const open = '<' + tag + '>', close = '</' + tag + '>';
    const i = b.indexOf(open);
    if (i < 0) return '';
    const j = b.indexOf(close, i + open.length);
    if (j < 0) return '';
    let v = b.slice(i + open.length, j).trim();
    if (v.startsWith('<![CDATA[') && v.endsWith(']]>')) v = v.slice(9, -3).trim();
    return v;
  };
  let records = 0;
  const dup = new Set();
  for (const part of String(xml).split('</list>')) {
    const at = part.lastIndexOf('<list>');
    if (at < 0) continue;
    const b = part.slice(at + 6);
    records += 1;
    const stock = field(b, 'stock_code');
    if (!/^[0-9A-Z]{6}$/.test(stock)) continue;
    const corpCode = field(b, 'corp_code');
    if (!/^\d{8}$/.test(corpCode)) continue;
    if (out.has(stock) && out.get(stock).corpCode !== corpCode) dup.add(stock);
    out.set(stock, { corpCode, name: field(b, 'corp_name') });
  }
  if (!records) throw new Error('corpCode.xml holds no <list> record');
  for (const d of dup) out.delete(d);
  return out;
}

/**
 * Board ticker -> corp mapping. A direct stock-code hit maps the ticker. A preferred share (KRX code with the
 * same first five characters as a listed common code ending in 0, last character 5 to 9) maps to the common
 * share's company, marked 'preferred-via-common', because OpenDART lists only the common stock code.
 * @param {string} ticker Yahoo ticker
 * @param {Map<string, {corpCode:string, name:string}>} codes parseCorpCodes() result
 * @returns {{corpCode:string, name:string, mapping:string}|null}
 */
function mapTicker(ticker, codes) {
  const code = krxCode(ticker);
  if (!code) return null;
  const direct = codes.get(code);
  if (direct) return { corpCode: direct.corpCode, name: direct.name, mapping: 'direct' };
  if (/[5-9]$/.test(code)) {
    const common = codes.get(code.slice(0, 5) + '0');
    if (common) return { corpCode: common.corpCode, name: common.name, mapping: 'preferred-via-common' };
  }
  return null;
}

/**
 * Replace every occurrence of the key in a text (error messages carry the full request URL).
 * @param {*} text any message
 * @param {string} key the OpenDART key
 * @returns {string} the text without the key
 */
function redactKey(text, key) {
  let s = String(text);
  s = s.replace(/([?&])crtfc_key=[^\s&"'<>]*(&?)/gi, (_, sep, next) => next ? sep : '');
  s = s.replace(/\bcrtfc_key=[^\s&"'<>]*/gi, '<OPENDART_API_KEY>');
  if (key) for (const form of new Set([key, encodeURIComponent(key)])) s = s.split(form).join('<OPENDART_API_KEY>');
  return s;
}

/**
 * Watcher: throws when the key is in a text that is about to be written or logged (store, report, log line).
 * @param {string} text text to be written
 * @param {string} key the OpenDART key
 * @param {string} where name of the target for the message
 * @returns {void}
 */
function assertNoKey(text, key, where) {
  if (key && (String(text).includes(key) || String(text).includes(encodeURIComponent(key)))) throw new Error('OpenDART key found in ' + where + ': nothing is written');
}

module.exports = {
  REPORTS, REPORT_OF_MD, REVENUE_ID, REVENUE_NAMES, FATAL_STATUS, KEY_RE,
  parseAmount, pickRevenue, reportWindow, periodEndOf, singleQuarters,
  krxCode, parseCorpCodes, mapTicker, redactKey, assertNoKey,
};
