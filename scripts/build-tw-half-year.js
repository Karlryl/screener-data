#!/usr/bin/env node
'use strict';
/**
 * scripts/build-tw-half-year.js: builds external-data/tw-openapi/half-year.json, the states of the Taiwan open data from before our own collecting began
 * (22.12.2026). Run once, by hand, from saved files; it never fetches. The exchanges serve only the newest state, the licence allows anybody to keep and pass
 * on older ones (Open Government Data License 1.0, sections 2.1 and 2.2). Where the files come from and how they were checked: docs/w17/taiwan-ansicht.md.
 *
 * Over the counter the full half-year file is archived. For listed firms the Internet Archive holds only the short one (t187ap14_L: revenue, operating income, profit
 * after tax before minorities). Gross profit and the parent's share of their half year stand in no official file anybody kept, so both stay empty until the first
 * quarter of 2027 (decided on 2026-12-25: official or empty). The short file does not say which form a firm reports on; our own newest state does (income.json).
 *
 *   node scripts/build-tw-half-year.js --raw <folder of the archived files> [--out <file>]
 */
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const T = require('../lib/tw-openapi.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

/** July and September give the third quarter; October is kept for the fourth, which needs only December beside it. */
const MONTHS = ['2026-07', '2026-09', '2026-10'];
const PERIOD = '2026Q2', AT = (stamp, address) => 'https://web.archive.org/web/' + stamp + '/' + address;
const TWSE = 'https://openapi.twse.com.tw/v1/opendata/', TPEX = 'https://www.tpex.org.tw/openapi/v1/';
const FILES = {
  'twse:short': ['twse_14_20260917.json', AT('20260917153011', TWSE + 't187ap14_L'), '8d6a04fa187576c8281363c084f06f3a4d0253f815f480842ad31dbc6911e4c7'],
  'tpex:income': ['tpex_06_ci_20260910.json', AT('20260910132821', TPEX + 'mopsfin_t187ap06_O_ci'), 'aaa8c55ab49f04f36d0a286f52694ab7b59febf37ee56f25306f8e5168d6f805'],
  'twse:2026-07': ['twse_05_20260827.json', AT('20260827004929', TWSE + 't187ap05_L'), '56076345ef920828d7e2cca0a1488833e5bebf5cac12f0a8809a47d8f6c2e36e'],
  'twse:2026-09': ['twse_05_20261025.json', AT('20261025051030', TWSE + 't187ap05_L'), 'a58c04b3bdc2b94632027018ca4f09f6ad053848addb7b9580b372626542fc17'],
  'twse:2026-10': ['twse_05_20261117.json', AT('20261117192512', TWSE + 't187ap05_L'), '813b1872b358fb3d6c1332fa5d1dbadf578cc00216ea918ce6dc3b38a0a66e4f'],
  'tpex:2026-07': ['tpex_05_20260815.json', AT('20260815025404', TPEX + 'mopsfin_t187ap05_O'), 'b61b11497ea627e94ecf020a924f12ed1488b509260cb6e61f0d5b62119398db'],
  'tpex:2026-09': ['tpex_05_20261107.json', AT('20261107133713', TPEX + 'mopsfin_t187ap05_O'), 'a27fea120daa8ef4543bcbf6e31426cad2e0201111ee8d97916fbb5fce2727a6'],
  'tpex:2026-10': ['tpex_05_20261117.json', AT('20261117091220', TPEX + 'mopsfin_t187ap05_O'), 'f82dba0024abefd90f4942d796ad25f375728dc09cb8584b885544ea7b7cbff0'],
};
/** Half years that no longer fit: operating income, the parent's profit or gross profit of nine months less this state is not the third quarter that the newest
 * report prints. All 1,927 firms with both states compared on 25.12.2026 with the prints in the same collection (its folder mops_income); no figure is taken
 * from there. 2067.TWO is here although its half year fits and its nine months do not: which of the two is right is not known. */
const RESTATED = new Set('1312.TW 2067.TWO 2392.TW 2608.TW 2756.TWO 2915.TW 3041.TW 3226.TWO 3587.TWO 3689.TWO 3711.TW 3712.TW 4535.TWO 4804.TWO 4952.TW 5386.TWO 6126.TWO 6208.TWO 6222.TWO 6485.TWO 6844.TWO 8068.TWO 8101.TW 8421.TWO'.split(' '));
/** Not among the firms compared with the prints: whether its half year still fits is not known, so it has none. */
const NOT_COMPARED = new Set(['6534.TW']);
const NOT_OFFICIAL = 'half year not in an official file';

/** The kept states. @param {function(string): object[]} read Rows of a file of FILES by its id. @param {function(string): (string|null)} formOf Form of a listed firm in our newest state, by ticker. @param {string} today @returns {{store: object, refused: string[]}} */
function buildArchive(read, formOf, today) {
  const companies = {}, refused = [], days = {}, of = (t) => companies[t] || (companies[t] = { periods: {}, months: {} });
  const keep = (ds, rows) => {
    const parsed = T.parseDataset({ id: ds, exchange: ds.slice(0, 4), group: 'income', form: 'ci' }, rows, today);
    refused.push(...parsed.rejected.map((r) => ds + ' ' + r));
    for (const { ticker, period, v, gaps, basis, start, end, form } of parsed.records) {
      if (period !== PERIOD) { refused.push(ticker + ' other period ' + period); continue; }
      of(ticker).periods[period] = { form, basis, start, end, v, ...(Object.keys(gaps).length ? { gaps } : {}), sourceDate: parsed.sourceDate, ...(RESTATED.has(ticker) && { restated: true }) };
    }
  };
  for (const r of read('twse:short')) {
    const ticker = r['公司代號'] + '.TW', v = { revenue: T.num(r['營業收入']), operatingIncome: T.num(r['營業利益']), netIncome: T.num(r['稅後淨利']) }, sourceDate = T.rocDate(r['出表日期']);
    if (formOf(ticker) !== 'ci') continue; // the other industry forms have other rows
    const why = Number(r['年度']) + 1911 + 'Q' + r['季別'] !== PERIOD ? 'other period' : NOT_COMPARED.has(ticker) ? 'not compared with the prints' : !sourceDate || !Object.values(v).every(Number.isFinite) ? 'an empty cell in the short file' : null;
    if (why) { refused.push(ticker + ' ' + why); continue; }
    of(ticker).periods[PERIOD] = { form: 'ci', basis: 'ytd', start: '2026-01-01', end: '2026-06-30', v, gaps: { grossProfit: NOT_OFFICIAL, netIncomeParent: NOT_OFFICIAL }, sourceDate, ...(RESTATED.has(ticker) && { restated: true }) };
  }
  keep('tpex:income', read('tpex:income'));
  for (const ex of ['twse', 'tpex']) for (const month of MONTHS) {
    const { records, rejected, sourceDate } = T.parseDataset({ id: ex + ':monthly', exchange: ex, group: 'monthly', form: null }, read(ex + ':' + month), today);
    refused.push(...rejected.map((r) => ex + ' ' + month + ' ' + r));
    days[ex + ':' + month] = sourceDate;
    for (const { ticker, period, v } of records) if (period === month) of(ticker).months[month] = [v.revenue, v.revenueYtd, v.revenueLastYear, v.revenueYtdLastYear].map((x) => x ?? null); else refused.push(ticker + ' other month ' + period);
  }
  return { refused, store: { schemaVersion: 1, group: 'half-year', compared: ['2026Q3'], unit: 'thousand TWD', attribution: T.attributionOf('half-year', today.slice(0, 4)), monthColumns: ['month', 'yearToDate', 'monthLastYear', 'yearToDateLastYear'],
    sources: Object.fromEntries(Object.entries(FILES).map(([id, [, url, sha256]]) => [id, { url, sha256, ...(days[id] && { sourceDate: days[id] }) }])), companies } };
}

function main(argv) {
  const arg = (n) => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; }, raw = arg('--raw'), folder = path.join(__dirname, '..', 'external-data', 'tw-openapi');
  if (!raw) { console.error('usage: --raw <folder> [--out <file>]'); return 2; }
  const read = (id) => {
    const [name, , sha] = FILES[id], bytes = fs.readFileSync(path.join(raw, name));
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== sha) throw new Error(name + ' is not the file that was checked');
    return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  };
  for (const id of Object.keys(FILES)) read(id);
  const income = JSON.parse(fs.readFileSync(path.join(folder, 'income.json'), 'utf8')).companies, formOf = (t) => income[t]?.[Object.keys(income[t]).sort().pop()].form || null;
  const { store, refused } = buildArchive(read, formOf, new Date().toISOString().slice(0, 10));
  writeFileAtomic(arg('--out') || path.join(folder, 'half-year.json'), T.serialiseStore(store));
  const all = Object.entries(store.companies), n = (f) => all.filter(f).length;
  console.log('[tw-half-year] firms with a half year: listed ' + n(([t, c]) => c.periods[PERIOD] && t.endsWith('.TW')) + ', over the counter ' + n(([t, c]) => c.periods[PERIOD] && t.endsWith('.TWO')) + '; with all months ' + n(([, c]) => Object.keys(c.months).length === MONTHS.length) + '; refused ' + refused.length);
  for (const r of refused.slice(0, 40)) console.log('  ' + r);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { buildArchive, main };
