'use strict';
/**
 * lib/tw-openapi.js — pure parsers and the append-only merge for the Taiwan open-data archive
 * (TWSE OpenAPI for listed firms, TPEx OpenAPI for over-the-counter firms). No network, no fs.
 * The services serve only the newest period, so what is not stored is lost. Shadow data: nothing
 * reads it for a board number (tests/tw-openapi.test.js guards that).
 *
 * Amounts are thousand TWD. Neither API description states a unit; the unit is established against
 * MOPS t164sb04 (單位：新台幣仟元) and re-checked on every fetch (checkShareCapitalUnit).
 * Income statement figures are cumulative from 1 January (basis "ytd"), never a single quarter:
 * the Q3 value equals the January to September sum of the monthly revenue filings.
 *
 * Column labels are not trusted on their own: a named value is stored only if the printed subtotals
 * of its row add up (share capital has no subtotal; it is checked against the register instead).
 * Industry forms other than the general one also keep their filled cells as received ("cells", not
 * verified), because the period cannot be fetched again once the source has moved on. Measured 22.12.2026: in the listed financial-holding and insurance forms the
 * labels are shifted against the values, so revenue there stays empty with a reason.
 */
const ROC_OFFSET = 1911;
const QUARTER_END = { 1: '03-31', 2: '06-30', 3: '09-30', 4: '12-31' };
const FORMS = ['ci', 'basi', 'fh', 'bd', 'ins', 'mim'];
const EXCHANGES = {
  twse: { suffix: '.TW', base: 'https://openapi.twse.com.tw/v1/opendata/', income: 't187ap06_L_', balance: 't187ap07_L_', monthly: 't187ap05_L', company: 't187ap03_L' },
  tpex: { suffix: '.TWO', base: 'https://www.tpex.org.tw/openapi/v1/', income: 'mopsfin_t187ap06_O_', balance: 'mopsfin_t187ap07_O_', monthly: 'mopsfin_t187ap05_O', company: 'mopsfin_t187ap03_O' },
};
// Names of the datasets: the five pages of data.gov.tw, the registers' pages, and for the industry forms and the
// balance sheets the API descriptions of both exchanges (read 25.12.2026).
const INDUSTRIES = ['一般業', '金融業', '金控業', '證券期貨業', '保險業', '異業'];
const both = (rest) => ['上市公司' + rest, '上櫃公司' + rest];
const TITLES = {
  income: ['上市公司', '上櫃公司'].flatMap((x) => INDUSTRIES.map((i) => x + '綜合損益表(' + i + ')')),
  balance: ['上市公司', '上櫃公司'].flatMap((x) => INDUSTRIES.map((i) => x + '資產負債表(' + i + ')')),
  monthly: both('每月營業收入彙總表'), company: both('基本資料'),
  'half-year': ['上市公司各產業EPS統計資訊', '上櫃公司綜合損益表(一般業)', ...both('每月營業收入彙總表')],
};
/** The naming of the source in the form the annex of the licence asks for: agency, year, datasets, the sentence, the address. Without it the licence never existed (3.2).
 * @param {string|string[]} group Group of datasetList(), "half-year", or the names themselves.
 * @param {string} year Year of the file.
 * @returns {string} The text to keep with the data and to print beside it. */
const attributionOf = (group, year) => '金融監督管理委員會證券期貨局 ' + year + ' ' + (Array.isArray(group) ? group : TITLES[group]).join('、') + '。'
  + '此開放資料依政府資料開放授權條款 (Open Government Data License) 進行公眾釋出，使用者於遵守本條款各項規定之前提下，得利用之。政府資料開放授權條款：https://data.gov.tw/license';
// Identity tolerance: every amount is rounded to a thousand on its own.
const TOL = 3;

/** Every dataset of one run.
 * @returns {{id: string, exchange: string, group: string, form: (string|null), url: string}[]} 28 datasets */
function datasetList() {
  const out = [];
  for (const [ex, c] of Object.entries(EXCHANGES)) {
    const add = (group, form, name) => out.push({ id: ex + ':' + group + (form ? ':' + form : ''), exchange: ex, group, form, url: c.base + name });
    for (const f of FORMS) { add('income', f, c.income + f); add('balance', f, c.balance + f); }
    add('monthly', null, c.monthly);
    add('company', null, c.company);
  }
  return out;
}

const pick = (row, names) => { for (const n of names) if (Object.prototype.hasOwnProperty.call(row, n)) return row[n]; return undefined; };
const CODE = ['公司代號', 'SecuritiesCompanyCode'];
const DATE = ['出表日期', 'Date'];
const str = (v) => String(v === undefined || v === null ? '' : v).trim();

/** Strict amount: blank is null (not zero), anything that is not a plain number is NaN.
 * @param {string} v raw cell
 * @returns {number|null} number, null for blank, NaN for garbage and for a number too large to hold */
function num(v) {
  const t = str(v);
  if (t === '') return null;
  return /^-?\d+(\.\d+)?$/.test(t) && Number.isFinite(Number(t)) ? Number(t) : NaN;
}

/** Republic of China date YYYMMDD -> ISO, or null.
 * @param {string} v e.g. "1151221"
 * @returns {string|null} YYYY-MM-DD */
function rocDate(v) {
  const m = /^(\d{3})(\d{2})(\d{2})$/.exec(str(v));
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return null;
  return (+m[1] + ROC_OFFSET) + '-' + m[2] + '-' + m[3];
}

// Inside a proof a blank term is zero (the source leaves zero lines such as tax or cost blank); the
// printed subtotal it is compared with must still be there. A blank is never stored as zero.
const sum = (row, plus, minus = []) => {
  let s = 0;
  for (const [names, sign] of [[plus, 1], [minus, -1]]) for (const n of names) {
    const x = num(row[n]);
    if (Number.isNaN(x)) return null;
    s += sign * (x || 0);
  }
  return s;
};
const agrees = (a, b) => a !== null && b !== null && !Number.isNaN(b) && Math.abs(a - b) <= TOL;

const NET_COLS = ['本期淨利（淨損）', '本期稅後淨利（淨損）'];
const PARENT_COLS = ['淨利（淨損）歸屬於母公司業主', '淨利（損）歸屬於母公司業主'];
const OWNER_COLS = [PARENT_COLS, ['淨利（淨損）歸屬於共同控制下前手權益', '淨利（損）歸屬於共同控制下前手權益'],
  ['淨利（淨損）歸屬於非控制權益', '淨利（損）歸屬於非控制權益']];

// Per form: revenue {value, ok} and the subtotals that prove net income ([pretax, tax, continuing]).
const INCOME_FORMS = {
  ci: {
    revenueCol: '營業收入',
    revenue: (r) => agrees(sum(r, ['營業收入', '原始認列生物資產及農產品之利益（損失）', '生物資產當期公允價值減出售成本之變動利益（損失）'], ['營業成本']), num(r['營業毛利（毛損）'])) ? num(r['營業收入']) : null,
    profit: ['稅前淨利（淨損）', '所得稅費用（利益）', '繼續營業單位本期淨利（淨損）'],
  },
  basi: {
    // Banks print no total: revenue is the sum of both income lines, proven by the pre-tax subtotal.
    revenueCol: '利息淨收益', derived: true,
    revenue: (r) => {
      if (str(r['利息淨收益']) === '' || str(r['利息以外淨損益']) === '') return null;
      const rev = sum(r, ['利息淨收益', '利息以外淨損益']);
      const pre = sum(r, ['利息淨收益', '利息以外淨損益'], ['呆帳費用、承諾及保證責任準備提存', '營業費用']);
      return agrees(pre, num(r['繼續營業單位稅前淨利（淨損）'])) ? rev : null;
    },
    profit: ['繼續營業單位稅前淨利（淨損）', '所得稅費用（利益）', '繼續營業單位本期淨利（淨損）'],
    profitAlt: ['繼續營業單位稅前淨利（淨損）', '所得稅費用（利益）', '繼續營業單位本期稅後淨利（淨損）'],
  },
  fh: {
    revenueCol: '淨收益',
    revenue: (r) => agrees(sum(r, ['利息淨收益', '利息以外淨收益']), num(r['淨收益'])) ? num(r['淨收益']) : null,
    profit: ['繼續營業單位稅前損益', '所得稅（費用）利益', '繼續營業單位本期淨利（淨損）'],
  },
  bd: {
    revenueCol: '收益',
    revenue: (r) => agrees(sum(r, ['收益'], ['支出及費用']), num(r['營業利益'])) ? num(r['收益']) : null,
    profit: ['稅前淨利（淨損）', '所得稅費用（利益）', '繼續營業單位本期淨利（淨損）'],
  },
  ins: {
    revenueCol: '營業收入',
    revenue: (r) => agrees(sum(r, ['營業收入'], ['營業成本', '營業費用']), num(r['營業利益（損失）'])) ? num(r['營業收入']) : null,
    profit: ['繼續營業單位稅前純益（純損）', '所得稅費用（利益）', '繼續營業單位本期純益（純損）'],
  },
  mim: {
    revenueCol: '收入',
    revenue: (r) => agrees(sum(r, ['收入'], ['支出']), num(r['繼續營業單位稅前淨利（淨損）'])) ? num(r['收入']) : null,
    profit: ['繼續營業單位稅前淨利（淨損）', '所得稅費用（利益）', '繼續營業單位本期淨利（淨損）'],
  },
};

function incomeValues(form, row) {
  const f = INCOME_FORMS[form];
  const v = {}, gaps = {};
  const revenue = f.revenue(row);
  if (revenue === null || Number.isNaN(revenue)) gaps.revenue = str(row[f.revenueCol]) === '' ? 'not printed' : 'columns do not add up';
  else v.revenue = revenue;

  const net = num(pick(row, NET_COLS));
  const owners = OWNER_COLS.map((names) => num(pick(row, names)));
  const ownerSum = owners.every((x) => x === null) ? null : owners.reduce((a, x) => a + (x || 0), 0);
  let taxProof = false;
  for (const [pre, tax, cont] of [f.profit, f.profitAlt || f.profit]) {
    const c = num(row[cont]);
    // The tax column of the holding form is printed as income (negative) in one exchange's labels.
    const diff = sum(row, [pre], [tax]);
    const stopped = num(row['停業單位損益']) || 0;
    if (c !== null && (agrees(diff, c) || (form === 'fh' && agrees(sum(row, [pre, tax]), c))) && agrees(c + stopped, net)) taxProof = true;
  }
  const ownerProof = ownerSum !== null && agrees(ownerSum, net);
  if (net === null || Number.isNaN(net)) gaps.netIncome = net === null ? 'not printed' : 'not a number';
  else if ((ownerSum !== null && !ownerProof) || (!ownerProof && !taxProof)) gaps.netIncome = 'columns do not add up';
  else v.netIncome = net;

  const parent = owners[0];
  if (parent === null) gaps.netIncomeParent = ownerSum === null ? 'not printed' : 'only the minorities printed';
  else if (ownerProof && v.netIncome !== undefined) v.netIncomeParent = parent;
  else gaps.netIncomeParent = 'columns do not add up';
  // Further lines, each only with its own subtotal proof.
  const more = form === 'ci' ? [
    ['grossProfit', '營業毛利（毛損）', v.revenue !== undefined],
    ['operatingIncome', '營業利益（損失）', agrees(sum(row, ['營業毛利（毛損）淨額', '其他收益及費損淨額'], ['營業費用']), num(row['營業利益（損失）']))],
  ] : form === 'bd' ? [['operatingIncome', '營業利益', v.revenue !== undefined]] : [];
  for (const [field, col, proven] of more) {
    const x = num(row[col]);
    if (x === null) gaps[field] = 'not printed';
    else if (Number.isNaN(x) || !proven) gaps[field] = 'columns do not add up';
    else v[field] = x;
  }
  return { v, gaps, derived: f.derived && v.revenue !== undefined ? ['revenue'] : undefined };
}

const BALANCE_COLS = {
  totalAssets: ['資產總計', '資產總額'], totalLiabilities: ['負債總計', '負債總額'], totalEquity: ['權益總計', '權益總額'],
  equityParent: ['歸屬於母公司業主之權益合計', '歸屬於母公司業主之權益'], shareCapital: ['股本'],
  currentAssets: ['流動資產'], currentLiabilities: ['流動負債'],
};
const EQUITY_PARTS = [['共同控制下前手權益'], ['合併前非屬共同控制股權'], ['非控制權益']];
const BALANCE_CORE = ['totalAssets', 'totalLiabilities', 'totalEquity'];

function balanceValues(row) {
  const v = {}, gaps = {};
  for (const [field, names] of Object.entries(BALANCE_COLS)) {
    const raw = pick(row, names);
    if (raw === undefined) continue; // the form has no such line
    const x = num(raw);
    if (x === null) gaps[field] = 'not printed';
    else if (Number.isNaN(x)) gaps[field] = 'not a number';
    else v[field] = x;
  }
  const [a, l, e] = BALANCE_CORE.map((k) => v[k]);
  if (![a, l, e].every(Number.isFinite) || Math.abs(a - l - e) > TOL) {
    for (const k of Object.keys(v)) { delete v[k]; gaps[k] = 'columns do not add up'; }
  }
  const drop = (field) => { if (v[field] !== undefined) { delete v[field]; gaps[field] = 'columns do not add up'; } };
  if (v.currentAssets !== undefined && !agrees(sum(row, ['流動資產', '非流動資產']), v.totalAssets ?? null)) drop('currentAssets');
  if (v.currentLiabilities !== undefined && !agrees(sum(row, ['流動負債', '非流動負債']), v.totalLiabilities ?? null)) drop('currentLiabilities');
  const parts = EQUITY_PARTS.reduce((s, names) => s + (num(pick(row, names)) || 0), 0);
  if (v.equityParent !== undefined && !agrees(v.equityParent + parts, v.totalEquity ?? null)) drop('equityParent');
  return { v, gaps };
}

const NOT_CELLS = ['公司代號', 'SecuritiesCompanyCode', '公司名稱', 'CompanyName', '出表日期', 'Date', '年度', 'Year', '季別', 'Season'];
// The filled cells of an industry form under the source's own labels, in the source's order.
const rawCells = (row) => Object.entries(row).filter(([k, x]) => !NOT_CELLS.includes(k) && str(x) !== '').map(([k, x]) => [k, str(x)]);

const REMARK = '備註';
function monthlyValues(row) {
  const v = {}, gaps = {};
  for (const [field, col] of [['revenue', '營業收入-當月營收'], ['revenueYtd', '累計營業收入-當月累計營收'],
    ['revenueLastYear', '營業收入-去年當月營收'], ['revenueYtdLastYear', '累計營業收入-去年累計營收']]) {
    const x = num(row[col]);
    if (x === null || Number.isNaN(x)) gaps[field] = x === null ? 'not printed' : 'not a number';
    else v[field] = x;
  }
  return { v, gaps };
}

// Only these cells leave the company register: it also holds names of persons, mail addresses and phones.
function companyValues(row) {
  const v = {}, gaps = {};
  const industry = str(pick(row, ['產業別', 'SecuritiesIndustryCode']));
  if (industry) v.industryCode = industry; else gaps.industryCode = 'not printed';
  for (const [field, names] of [['sharesIssued', ['已發行普通股數或TDR原股發行股數', 'IssueShares']], ['paidInCapitalTwd', ['實收資本額', 'Paidin.Capital.NTDollars']]]) {
    const x = num(pick(row, names));
    if (x === null || !(x > 0)) gaps[field] = Number.isNaN(x) ? 'not a number' : 'not printed';
    else v[field] = x;
  }
  for (const [field, names] of [['nameEn', ['英文簡稱', 'Symbol']], ['nameLocal', ['公司簡稱', 'CompanyAbbreviation']]]) {
    const x = str(pick(row, names));
    if (x) v[field] = x; else gaps[field] = 'not printed';
  }
  return { v, gaps };
}

const REQUIRED = {
  // Every line that is stored under a name of its own. A renamed one would otherwise read as "not printed", and without the owners' lines a group's total could pass for the parent's share.
  income: (form) => [CODE, ['年度', 'Year'], ['季別', 'Season'], [INCOME_FORMS[form].revenueCol], NET_COLS, ...OWNER_COLS,
    ...(form === 'ci' ? [['營業毛利（毛損）'], ['營業利益（損失）']] : form === 'bd' ? [['營業利益']] : [])],
  balance: () => [CODE, ['年度', 'Year'], ['季別', 'Season'], ...BALANCE_CORE.map((k) => BALANCE_COLS[k])],
  monthly: () => [CODE, ['資料年月'], ['營業收入-當月營收'], ['累計營業收入-當月累計營收'], ['營業收入-去年當月營收'], ['累計營業收入-去年累計營收']],
  company: () => [CODE, ['產業別', 'SecuritiesIndustryCode'], ['已發行普通股數或TDR原股發行股數', 'IssueShares'], ['實收資本額', 'Paidin.Capital.NTDollars']],
};

/** Parse one dataset answer.
 * @param {{id: string, exchange: string, group: string, form: (string|null)}} ds entry of datasetList()
 * @param {object[]} rows the API answer
 * @param {string} today YYYY-MM-DD
 * @param {string|null} [since] print day of the stored table: a row printed before it is marked "before", so that it replaces nothing (mergeRecords)
 * @returns {{records: object[], rejected: string[], sourceDate: (string|null), noRemarks: (boolean|undefined)}} records {ticker, period, start, end, form, v, gaps, remark}
 * @throws {Error} unknown form, not a list, missing column or a period in the future: the run must not write */
function parseDataset(ds, rows, today, since = null) {
  const ex = EXCHANGES[ds.exchange];
  if (!ex || !REQUIRED[ds.group] || (['income', 'balance'].includes(ds.group) && !FORMS.includes(ds.form))) throw new Error(ds.id + ': unknown dataset or form');
  if (!Array.isArray(rows)) throw new Error(ds.id + ': answer is not a list');
  // An empty form arrives as one row with every cell but the date blank.
  const filled = rows.filter((r) => Object.entries(r).some(([k, v]) => !DATE.includes(k) && str(v) !== ''));
  const records = [], rejected = [];
  let sourceDate = null;
  const noRemarks = ds.group === 'monthly' && filled.length > 0 && !filled.some((r) => REMARK in r);
  if (!filled.length) return { records, rejected, sourceDate };
  for (const names of REQUIRED[ds.group](ds.form)) {
    if (pick(filled[0], names) === undefined) throw new Error(ds.id + ': required column missing: ' + names[0]);
  }
  const times = new Map();
  const keyOf = (row) => [CODE, ['年度', 'Year'], ['季別', 'Season'], ['資料年月']].map((n) => str(pick(row, n))).join('|');
  for (const row of filled) times.set(keyOf(row), (times.get(keyOf(row)) || 0) + 1);
  for (const row of filled) {
    const code = str(pick(row, CODE));
    const date = rocDate(pick(row, DATE));
    if (!/^\d{4,6}[A-Z]?$/.test(code)) { rejected.push('bad company code ' + JSON.stringify(code)); continue; }
    if (!date || date > today) { rejected.push(code + ': bad source date'); continue; }
    if (!sourceDate || date > sourceDate) sourceDate = date;
    let period, start, end;
    if (ds.group === 'income' || ds.group === 'balance') {
      const y = str(pick(row, ['年度', 'Year'])), q = str(pick(row, ['季別', 'Season']));
      if (!/^\d{3}$/.test(y) || !QUARTER_END[q]) { rejected.push(code + ': bad year or quarter'); continue; }
      const year = +y + ROC_OFFSET;
      period = year + 'Q' + q; end = year + '-' + QUARTER_END[q];
      if (ds.group === 'income') start = year + '-01-01';
    } else if (ds.group === 'monthly') {
      const m = /^(\d{3})(0[1-9]|1[0-2])$/.exec(str(row['資料年月']));
      if (!m) { rejected.push(code + ': bad month'); continue; }
      const year = +m[1] + ROC_OFFSET;
      period = year + '-' + m[2];
      start = period + '-01';
      end = new Date(Date.UTC(year, +m[2], 0)).toISOString().slice(0, 10);
    } else { period = 'current'; end = date; }
    if (end > today || end > date) throw new Error(ds.id + ': period in the future: ' + code + ' ' + end);
    const ticker = code + ex.suffix;
    // Two rows for one firm and period: neither can be preferred, so neither is stored.
    if (times.get(keyOf(row)) > 1) { rejected.push(code + ': listed twice for ' + period); continue; }
    const values = ds.group === 'income' ? incomeValues(ds.form, row)
      : ds.group === 'balance' ? balanceValues(row)
        : ds.group === 'monthly' ? monthlyValues(row) : companyValues(row);
    const rec = { ticker, period, form: ds.form || undefined, v: values.v, gaps: values.gaps };
    if (ds.group === 'income') Object.assign(rec, { basis: 'ytd', start, end, derived: values.derived });
    if (ds.group === 'balance') Object.assign(rec, { basis: 'point', end });
    if (ds.group === 'monthly') {
      Object.assign(rec, { basis: 'month', start, end });
      // The firm's own words, among them that it restated last year or the total of the year. "-" is the source's sign for none.
      const remark = str(row[REMARK]);
      if (remark && remark !== '-') rec.remark = remark;
    }
    if (ds.form && ds.form !== 'ci') rec.cells = rawCells(row);
    if (since && date < since) rec.before = true;
    records.push(rec);
  }
  return { records, rejected, sourceDate, noRemarks };
}

/** Share of listed share capital that matches the register's paid-in capital (TWD) when read as
 * thousand TWD. A unit change in the source drops it to about zero.
 * @param {object[]} balance balance records
 * @param {object[]} company company records
 * @returns {{compared: number, within5pct: number}} counts */
function checkShareCapitalUnit(balance, company) {
  const paid = new Map(company.map((r) => [r.ticker, r.v.paidInCapitalTwd]));
  let compared = 0, within5pct = 0;
  for (const r of balance) {
    const p = paid.get(r.ticker), s = r.v.shareCapital;
    if (!p || !(s > 0)) continue;
    compared++;
    if (Math.abs(s * 1000 / p - 1) <= 0.05) within5pct++;
  }
  return { compared, within5pct };
}

/** Median of (monthly cumulative revenue per month) / (statement revenue per month); far from 1
 * means one of the two datasets changed its unit.
 * @param {object[]} income income records
 * @param {object[]} monthly monthly records
 * @returns {{compared: number, median: (number|null)}} ratio */
function checkMonthlyUnit(income, monthly) {
  const st = new Map(income.filter((r) => r.v.revenue > 0).map((r) => [r.ticker, r]));
  const ratios = [];
  for (const m of monthly) {
    const s = st.get(m.ticker);
    if (!s || !(m.v.revenueYtd > 0)) continue;
    ratios.push((m.v.revenueYtd / +m.period.slice(5)) / (s.v.revenue / (3 * +s.period.slice(5))));
  }
  ratios.sort((a, b) => a - b);
  return { compared: ratios.length, median: ratios.length ? ratios[Math.floor(ratios.length / 2)] : null };
}

/** Firms that left a period for a newer one: held under it in the same dataset, and today's table shows them under a newer period only.
 * When a season changes, the first filers stand in the new quarter while the others still carry the old one.
 * @param {{companies: object}} store the group store
 * @param {{form: (string|null)}} ds dataset
 * @param {object[]} records its parsed rows
 * @returns {Object<string, Set<string>>} tickers per period left */
function movedOn(store, ds, records) {
  const today = {}, out = {};
  for (const r of records) (today[r.ticker] ||= []).push(r.period);
  for (const [ticker, shown] of Object.entries(today)) for (const [period, e] of Object.entries(store.companies[ticker] || {})) {
    if (e.form === (ds.form || undefined) && !shown.includes(period) && shown.some((p) => p > period)) (out[period] ||= new Set()).add(ticker);
  }
  return out;
}

/** Fields of one dataset that went blank for too many firms, against what the store holds of the same dataset: in number against the same period, and from 100 firms on in share against the period before, there only below half of it
 * (who files first is another mix of firms). Both count: a season begins with a few firms, and their number alone would let everything pass later. A blank cell has a gap, not an error, so nothing else would notice.
 * @param {{companies: object}} store the group store
 * @param {{exchange: string, form: (string|null)}} ds dataset
 * @param {object[]} records its parsed rows
 * @param {number} floor smallest accepted part of the stored number, e.g. 0.9
 * @returns {string[]} one sentence per field and period */
function blankFields(store, ds, records, floor) {
  const suffix = EXCHANGES[ds.exchange].suffix, form = ds.form || undefined, held = {}, stay = {}, now = {}, moved = movedOn(store, ds, records);
  const count = (into, period, v) => {
    const c = into[period] || (into[period] = { firms: 0, fields: {} });
    c.firms++;
    for (const k of Object.keys(v)) c.fields[k] = (c.fields[k] || 0) + 1;
  };
  for (const [ticker, periods] of Object.entries(store.companies)) if (ticker.endsWith(suffix)) for (const [p, e] of Object.entries(periods)) if (e.form === form) { count(held, p, e.v); if (!moved[p]?.has(ticker)) count(stay, p, e.v); }
  for (const r of records) count(now, r.period, r.v);
  const out = [];
  for (const [period, c] of Object.entries(now)) {
    const same = stay[period], last = c.firms >= 100 && held[Object.keys(held).filter((p) => p < period).sort().pop()], least = {};
    // The register holds every firm that ever stood there under "current", so it is measured in share; how many firms must come is checked apart.
    for (const [field, n] of Object.entries(same?.fields || {})) least[field] = Math.floor(floor * n * (period === 'current' ? Math.min(1, c.firms / same.firms) : 1));
    for (const [field, n] of Object.entries(last?.fields || {})) least[field] = Math.max(least[field] || 0, Math.floor(0.5 * n / last.firms * c.firms));
    for (const [field, n] of Object.entries(least)) {
      const has = c.fields[field] || 0;
      if (has < n) out.push(period + ' ' + field + ' printed by ' + has + ' firms, at least ' + n + ' expected');
    }
  }
  return out;
}

/** Amounts of one dataset against the newest stored state of the same firm and form, per month of the period. A table that changed its unit moves all of them at once, also when its partner table changed with it. Between
 * neighbouring periods the median of the market moved from 0.99 to 1.24 (May to November 2026), so 0.2 to 5 leaves room.
 * @param {{companies: object}} store the group store
 * @param {{exchange: string, group: string, form: (string|null)}} ds dataset
 * @param {object[]} records its parsed rows
 * @returns {string[]} one sentence per line (from 100 firms on) or for the rest of the lines together (from 5 amounts on) */
function ownUnit(store, ds, records) {
  const form = ds.form || undefined, ratios = {};
  const months = (field, period) => (ds.group === 'income' ? 3 * +period.slice(5) : field.startsWith('revenueYtd') ? +period.slice(5) : 1);
  const amounts = (e) => Object.entries(e.cells ? Object.fromEntries(e.cells.map(([k, x]) => [k, num(x)])) : e.v).filter(([, x]) => Number.isFinite(x) && x !== 0);
  for (const r of records) {
    const held = store.companies[r.ticker] || {}, last = Object.keys(held).filter((p) => held[p].form === form).sort().pop();
    if (!last) continue;
    const was = new Map(amounts(held[last]));
    for (const [k, x] of amounts(r)) if (was.has(k)) (ratios[k] ||= []).push(Math.abs(x / months(k, r.period) / (was.get(k) / months(k, last))));
  }
  const sets = Object.entries(ratios).filter(([, a]) => a.length >= 100), rest = Object.values(ratios).filter((a) => a.length < 100).flat();
  if (rest.length >= 5) sets.push(['amounts', rest]);
  return sets.map(([k, a]) => [k, a.sort((x, y) => x - y)[Math.floor(a.length / 2)]]).filter(([, m]) => !(m >= 0.2 && m <= 5))
    .map(([k, m]) => 'other unit than the stored state: ' + k + ', median ratio ' + m);
}

/** A group store without a firm.
 * @param {string} group group of datasetList()
 * @returns {object} head and empty lists */
const emptyStore = (group) => ({ schemaVersion: 1, group, unit: group === 'company' ? 'shares; paidInCapitalTwd in TWD' : 'thousand TWD', datasets: {}, companies: {} });

/** What makes a stored group unusable, so that it is neither read nor overwritten.
 * @param {object} store parsed file
 * @param {string} group the group it must be
 * @returns {string|null} null when it is sound */
function storeFault(store, group) {
  const object = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  if (!object(store) || !object(store.companies) || !object(store.datasets)) return 'no companies or datasets';
  const head = emptyStore(group), sets = new Map(datasetList().filter((ds) => ds.group === group).map((ds) => [ds.id, ds]));
  for (const k of ['schemaVersion', 'group', 'unit']) if (store[k] !== head[k]) return k + ' is ' + JSON.stringify(store[k]);
  for (const [id, d] of Object.entries(store.datasets)) {
    if (!sets.has(id)) return 'unknown dataset ' + id;
    const counts = object(d) && object(d.periods) && Object.keys(d.periods).every((p) => /^(\d{4}(Q[1-4]|-\d{2})|current)$/.test(p)) ? Object.values(d.periods) : null;
    // Without its print day a table could no longer be told from an older one.
    if (!counts || !counts.every((n) => Number.isInteger(n) && n > 0) || !(d.sourceDate === null ? !counts.length : /^\d{4}-\d{2}-\d{2}$/.test(d.sourceDate))) return 'damaged dataset ' + id;
  }
  const sound = (e) => object(e) && object(e.v);
  for (const [ticker, periods] of Object.entries(store.companies)) {
    if (!object(periods)) return 'damaged entry ' + ticker;
    const ex = Object.keys(EXCHANGES).find((x) => ticker.endsWith(EXCHANGES[x].suffix));
    for (const [period, e] of Object.entries(periods)) {
      if (!sound(e) || !(e.revisions === undefined || (Array.isArray(e.revisions) && e.revisions.every(sound)))) return 'damaged entry ' + ticker + ' ' + period;
      // The counts are the yardstick for a shrunken table; a firm they do not know means that they are lost.
      if (!store.datasets[ex + ':' + group + (e.form ? ':' + e.form : '')]?.periods[period]) return ticker + ' ' + period + ' is not counted in datasets';
    }
  }
  return null;
}

const stable = (o) => JSON.stringify(o, (k, v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map((x) => [x, v[x]])) : v));
const content = (e) => stable({ form: e.form, basis: e.basis, start: e.start, end: e.end, derived: e.derived, v: e.v, gaps: e.gaps || {}, remark: e.remark,
  cells: e.cells && [...e.cells].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) }); // the order of the source's columns says nothing
// The register's "period" end is only the date of the answer and moves every day.
const comparable = (e, period) => content(period === 'current' ? { ...e, end: undefined } : e);

/** Merge records into a group store (mutates it). Nothing is removed: a changed value moves the
 * old one into the dated `revisions` list of that firm and period. A row printed before the stored day changes nothing that is held.
 * @param {{companies: object}} store the group store
 * @param {object[]} records from parseDataset
 * @param {string} today YYYY-MM-DD
 * @returns {{added: number, revised: number, unchanged: number, kept: string[]}} counts, and the other states that were not taken */
function mergeRecords(store, records, today) {
  const counts = { added: 0, revised: 0, unchanged: 0, kept: [] };
  for (const { ticker, period, before, ...rec } of records) {
    const periods = store.companies[ticker] || (store.companies[ticker] = {});
    const next = JSON.parse(JSON.stringify({ ...rec, gaps: Object.keys(rec.gaps).length ? rec.gaps : undefined }));
    const old = periods[period];
    if (!old) { periods[period] = { ...next, firstSeen: today }; counts.added++; continue; }
    if (comparable(old, period) === comparable(next, period)) { counts.unchanged++; continue; }
    if (before) { counts.kept.push(ticker + ' ' + period + ': another state printed before the stored day, not taken'); continue; }
    const { revisions = [], firstSeen, ...was } = old;
    periods[period] = { ...next, firstSeen, revisions: [...revisions, { ...was, replacedOn: today }] };
    counts.revised++;
  }
  return counts;
}

/** Stored states that a new store no longer holds: every earlier one must stand there, as the current state or in the list of replaced ones, with its days.
 * @param {{companies: object}} before the store as it was read
 * @param {{companies: object}} after the store about to be written
 * @returns {string[]} "ticker period" of every loss */
function lostStates(before, after) {
  const out = [];
  for (const [ticker, periods] of Object.entries(before.companies)) for (const [period, was] of Object.entries(periods)) {
    const now = after.companies[ticker]?.[period], old = was.revisions || [], replaced = now?.revisions || [];
    const kept = now && now.firstSeen === was.firstSeen && stable(replaced.slice(0, old.length)) === stable(old)
      && [replaced[old.length], replaced.length === old.length && now].some((e) => e && comparable(e, period) === comparable(was, period));
    if (!kept) out.push(ticker + ' ' + period);
  }
  return out;
}

/** One line per firm, so a daily run makes a small git diff.
 * @param {object} store group store
 * @returns {string} JSON text */
function serialiseStore(store) {
  const { companies, ...head } = store;
  const parts = Object.keys(head).map((k) => JSON.stringify(k) + ':' + JSON.stringify(head[k]));
  parts.push('"companies":{\n' + Object.keys(companies).sort().map((k) => JSON.stringify(k) + ':' + JSON.stringify(companies[k])).join(',\n') + '\n}');
  return '{' + parts.join(',\n') + '}\n';
}

/** A single quarter from two stored cumulative values, or a named gap.
 * @param {object} periods store.companies[ticker] of the income group
 * @param {string} period e.g. "2026Q3"
 * @param {string} field revenue | netIncome | netIncomeParent
 * @returns {{value: number, derived: boolean}|{gap: string}} result */
function singleQuarter(periods, period, field) {
  const m = /^(\d{4})Q([1-4])$/.exec(period);
  const cur = m && periods && periods[period];
  if (!cur) return { gap: 'period not stored' };
  if (!Number.isFinite(cur.v[field])) return { gap: (cur.gaps && cur.gaps[field]) || 'not stored' };
  if (m[2] === '1') return { value: cur.v[field], derived: false };
  const prev = periods[m[1] + 'Q' + (+m[2] - 1)];
  if (!prev) return { gap: 'previous cumulative value not stored' };
  if (!Number.isFinite(prev.v[field])) return { gap: 'previous cumulative value missing' };
  if (prev.form !== cur.form) return { gap: 'statement form changed' };
  if (field === 'revenue' && cur.form === 'ci' && cur.v[field] < prev.v[field]) return { gap: 'cumulative revenue shrank (restatement)' };
  return { value: cur.v[field] - prev.v[field], derived: true };
}

module.exports = {
  attributionOf, FORMS, datasetList, num, rocDate, parseDataset, checkShareCapitalUnit, checkMonthlyUnit,
  movedOn, blankFields, ownUnit, emptyStore, storeFault, mergeRecords, lostStates, serialiseStore, singleQuarter,
};
