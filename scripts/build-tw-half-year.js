#!/usr/bin/env node
'use strict';
/**
 * scripts/build-tw-half-year.js: builds external-data/tw-openapi/half-year.json, the states of the Taiwan open data from before our own collecting began
 * (22.12.2026). Run once, by hand, from saved files; it never fetches. The exchanges serve only the newest state, the licence allows anybody to keep and pass
 * on older ones (Open Government Data License 1.0, sections 2.1 and 2.2). Where the files come from and how they were checked: docs/w17/taiwan-ansicht.md.
 *
 * Listed firms: the Internet Archive holds the short half-year file (t187ap14_L: revenue, profit after tax), not the full one. The full rows come from a public
 * collection of the same open data (sources.copy) and count only if revenue, operating income and profit equal the archived file; gross profit and the
 * parent's share stand in no archived official file and carry `copy: true`. Over-the-counter firms: the full file is archived.
 *
 *   node scripts/build-tw-half-year.js --raw <folder of the archived files> --copy <folder with one file per listed firm> [--out <file>]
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
/** sha256 over the half-year rows of the copy, one JSON line per firm in the order of the codes: another state of the copy is not the one that was checked. */
const COPY_SHA = '20a6599be15964ac60cd01d8ab1fe720d659ecfd4f82ecee514880453dc917e6';
const COPY = 'https://github.com/user01ju/tw-financial-report/tree/e2c6b5a8d8b49e2dec730ea73de3eb565187dae6/data/income_statement';

/** The kept states. @param {function(string): object[]} read Rows of a file of FILES by its id. @param {function(string): (object|null)} copyOf Full half-year row of a listed firm by code. @param {string} today @returns {{store: object, refused: string[]}} */
function buildArchive(read, copyOf, today) {
  const companies = {}, refused = [], days = {}, of = (t) => companies[t] || (companies[t] = { periods: {}, months: {} });
  const keep = (ds, rows, confirm) => {
    const parsed = T.parseDataset({ id: ds, exchange: ds.slice(0, 4), group: 'income', form: 'ci' }, rows, today);
    refused.push(...parsed.rejected.map((r) => ds + ' ' + r));
    for (const { ticker, period, v, gaps, basis, start, end, form } of parsed.records) {
      const why = period !== PERIOD ? 'other period ' + period : confirm(ticker, v);
      if (why) { refused.push(ticker + ' ' + why); continue; }
      of(ticker).periods[period] = { form, basis, start, end, v, ...(Object.keys(gaps).length ? { gaps } : {}), sourceDate: parsed.sourceDate, ...(ds === 'twse:income' && { copy: true }), ...(RESTATED.has(ticker) && { restated: true }) };
    }
  };
  const short = new Map(read('twse:short').map((r) => [r['公司代號'], r])), full = [];
  for (const [code, r] of short) {
    const row = copyOf(code);
    if (row && Object.prototype.hasOwnProperty.call(row, '營業毛利（毛損）')) full.push({ ...row, 出表日期: r['出表日期'] }); // the rows of the other industry forms have other columns
  }
  keep('twse:income', full, (ticker, v) => {
    const s = short.get(ticker.split('.')[0]), same = Number(s['年度']) + 1911 + 'Q' + s['季別'] === PERIOD && [['營業收入', v.revenue], ['營業利益', v.operatingIncome], ['稅後淨利', v.netIncome]].every(([k, x]) => T.num(s[k]) === x);
    return same ? null : 'copy differs from the archived file';
  });
  keep('tpex:income', read('tpex:income'), () => null);
  for (const ex of ['twse', 'tpex']) for (const month of MONTHS) {
    const { records, rejected, sourceDate } = T.parseDataset({ id: ex + ':monthly', exchange: ex, group: 'monthly', form: null }, read(ex + ':' + month), today);
    refused.push(...rejected.map((r) => ex + ' ' + month + ' ' + r));
    days[ex + ':' + month] = sourceDate;
    for (const { ticker, period, v } of records) if (period === month) of(ticker).months[month] = [v.revenue, v.revenueYtd, v.revenueLastYear, v.revenueYtdLastYear].map((x) => x ?? null); else refused.push(ticker + ' other month ' + period);
  }
  return { refused, store: { schemaVersion: 1, group: 'half-year', compared: ['2026Q3'], unit: 'thousand TWD', attribution: T.ATTRIBUTION, monthColumns: ['month', 'yearToDate', 'monthLastYear', 'yearToDateLastYear'],
    sources: { ...Object.fromEntries(Object.entries(FILES).map(([id, [, url, sha256]]) => [id, { url, sha256, ...(days[id] && { sourceDate: days[id] }) }])), copy: { url: COPY, sha256: COPY_SHA, confirmedBy: 'twse:short', confirmed: ['revenue', 'operatingIncome', 'netIncome'] } }, companies } };
}

/** Reader of the copied half-year rows. @param {string} copy Folder with one file per listed firm. @returns {function(string): (object|null)} Row by code. @throws {Error} When the folder is not the one that was checked. */
function checkedCopy(copy) {
  const copyOf = (code) => { const f = path.join(copy, code + '.json'); return /^\w+$/.test(code) && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8'))[PERIOD] || null : null; };
  const lines = fs.readdirSync(copy).filter((f) => /^\w+\.json$/.test(f)).sort().map((f) => f + JSON.stringify(copyOf(f.slice(0, -5))) + '\n').join('');
  const sum = crypto.createHash('sha256').update(lines).digest('hex');
  if (sum !== COPY_SHA) throw new Error('the copy is not the one that was checked: ' + sum);
  return copyOf;
}

function main(argv) {
  const arg = (n) => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; }, raw = arg('--raw'), copy = arg('--copy');
  if (!raw || !copy) { console.error('usage: --raw <folder> --copy <folder> [--out <file>]'); return 2; }
  const read = (id) => {
    const [name, , sha] = FILES[id], bytes = fs.readFileSync(path.join(raw, name));
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== sha) throw new Error(name + ' is not the file that was checked');
    return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  };
  for (const id of Object.keys(FILES)) read(id);
  const copyOf = checkedCopy(copy);
  const { store, refused } = buildArchive(read, copyOf, new Date().toISOString().slice(0, 10));
  writeFileAtomic(arg('--out') || path.join(__dirname, '..', 'external-data', 'tw-openapi', 'half-year.json'), T.serialiseStore(store));
  const all = Object.entries(store.companies), n = (f) => all.filter(f).length;
  console.log('[tw-half-year] firms with a half year: listed ' + n(([t, c]) => c.periods[PERIOD] && t.endsWith('.TW')) + ', over the counter ' + n(([t, c]) => c.periods[PERIOD] && t.endsWith('.TWO')) + '; with all months ' + n(([, c]) => Object.keys(c.months).length === MONTHS.length) + '; refused ' + refused.length);
  for (const r of refused.slice(0, 40)) console.log('  ' + r);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { buildArchive, checkedCopy, main };
