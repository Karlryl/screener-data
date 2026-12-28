'use strict';
// tests/sec-official-view.test.js: the list of firms with official figures only (W17 step 2d), on firm files in the shape of v1/sec/quarters/.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), zlib = require('node:zlib');
const V = require('../lib/sec-official-view.js'), { buildFolder, folderErrors, speaksAgainst } = require('../lib/sec-quarter-series.js'), W = require('../scripts/write-sec-official-view.js'), { update } = require('../scripts/sec-latest-report.js');
const DAY = '2026-12-19', CIK = (n) => String(n).padStart(10, '0'), url = (cik, accn) => 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/' + accn + '-index.htm';

/** A firm with five printed quarters: revenue 110, 109, 108, 107, 100 million. */
function firm(n, change = () => {}) {
  const cik = CIK(n), spans = [['2026-07-01', '2026-09-30'], ['2026-04-01', '2026-06-30'], ['2026-01-01', '2026-03-31'], ['2025-10-01', '2025-12-31'], ['2025-07-01', '2025-09-30']], filed = ['2026-10-30', '2026-07-30', '2026-04-30', '2026-02-20', '2025-10-30'];
  const accn = (i) => cik + '-26-00000' + i, cell = (value, label, i) => ({ value, unit: 'USD', label, derivation: 'reported-3M', form: '10-Q', filed: filed[i], accn: accn(i), url: url(cik, accn(i)) });
  const f = { cik, currency: 'USD', newestFiled: filed[0], newestUrl: url(cik, accn(0)), quarters: spans.map(([start, end], i) => ({ start, end,
    revenue: cell([110, 109, 108, 107, 100][i] * 1e6, 'Net sales', i), grossProfit: cell(50e6, 'Gross profit', i), operatingIncome: cell(20e6, 'Operating income', i), netIncome: cell(10000001, 'Net income', i) })) }; // the last unit says: printed to the dollar
  change(f);
  return f;
}
const empty = (reason) => ({ value: null, reason });
/** A folder of listings: ticker -> firm or a reason. */
function folder(list) {
  const tickers = {}, firms = {};
  Object.entries(list).forEach(([t, f], i) => { const cik = f.cik || CIK(900 + i); tickers[t] = cik; firms[cik] = typeof f === 'string' ? { firm: null, reason: f } : { firm: f, reason: null }; });
  return buildFolder({ asOf: DAY, generatedAt: DAY + 'T06:00:00.000Z', indexedThrough: '2026-12-18', tickers, firms });
}
const NAMES = { [CIK(1)]: 'Zeta Corp', [CIK(2)]: 'alpha Inc.', [CIK(3)]: 'Mid Co' };
const why = (change, day = DAY) => V.rowOf(firm(1, change), day);

test('a row carries the cells of the quarters unchanged, the growth of revenue and nothing else', () => {
  const f = firm(1), files = folder({ ZZZ: f }), view = V.buildView(files, NAMES), [r] = view.rows;
  assert.deepEqual(folderErrors(files, DAY).filter((e) => !/^only/.test(e)), [], 'the made-up folder is one the real check accepts');
  assert.deepEqual(Object.keys(r), ['ticker', 'name', 'file', 'cik', 'currency', 'start', 'end', 'startYearBefore', 'endYearBefore', 'newestFiled', 'newestUrl', 'revenue', 'revenueYearBefore', 'revenueGrowth', 'netIncome', 'operatingIncome', 'grossProfit']);
  assert.deepEqual([r.revenue, r.revenueYearBefore, r.netIncome, r.operatingIncome, r.grossProfit], [f.quarters[0].revenue, f.quarters[4].revenue, f.quarters[0].netIncome, f.quarters[0].operatingIncome, f.quarters[0].grossProfit]);
  assert.deepEqual([r.start, r.end, r.startYearBefore, r.endYearBefore, r.revenueGrowth], ['2026-07-01', '2026-09-30', '2025-07-01', '2025-09-30', { value: 10, unit: 'percent' }]);
});

test('every company figure of a row has a filing or a reason', () => {
  const [r] = V.buildView(folder({ ZZZ: firm(1, (f) => { f.quarters[0].grossProfit = empty('not-on-statement'); }) }), NAMES).rows;
  for (const n of ['revenue', 'revenueYearBefore', 'netIncome', 'operatingIncome', 'grossProfit']) assert.ok(r[n].value === null ? r[n].reason : /^https:\/\/www\.sec\.gov\//.test(r[n].url), n);
  assert.deepEqual(r.grossProfit, empty('not-on-statement'), 'an empty gross profit keeps the firm in the view, with its reason');
});

test('a firm without one of the three needed figures is out, with the reason of the empty cell', () => {
  assert.deepEqual(why((f) => { f.quarters[0].revenue = empty('zero-revenue'); }), { reason: 'no-revenue-in-the-newest-quarter', detail: 'zero-revenue' });
  assert.deepEqual(why((f) => { f.quarters[0].netIncome = empty('label-names-another-line'); }), { reason: 'no-net-income-in-the-newest-quarter', detail: 'label-names-another-line' });
  assert.deepEqual(why((f) => { f.quarters[4].revenue = empty('not-on-statement'); }), { reason: 'no-revenue-a-year-before', detail: 'not-on-statement' });
  assert.deepEqual(why((f) => { f.quarters.pop(); }), { reason: 'no-quarter-a-year-before' }, 'the quarter nine months before is not taken instead');
  assert.deepEqual(why((f) => { f.quarters.splice(0, 1); }), { reason: 'no-quarter-a-year-before' }, 'nor one fifteen months before the newest');
  assert.deepEqual(why((f) => { Object.assign(f.quarters[4], { start: '2025-04-01', end: '2025-06-30' }); }), { reason: 'no-quarter-a-year-before' }, 'nor the one before that when the right one is missing');
});

test('two versions of the year before: the newest report\'s own comparison counts, and only there', () => {
  const two = (f) => { f.comparison = { start: '2025-07-01', end: '2025-09-30', revenue: { ...f.quarters[0].revenue, value: 88e6 } }; f.quarters[4].revenue = empty('restatement-conflict:two-versions-of-one-period'); };
  const f = firm(1, two), files = folder({ ZZZ: f }), [r] = V.buildView(files, NAMES).rows;
  assert.deepEqual(folderErrors(files, DAY).filter((e) => !/^only/.test(e)), []);
  assert.deepEqual([r.revenueYearBefore, r.startYearBefore, r.endYearBefore, r.revenueGrowth], [f.comparison.revenue, '2025-07-01', '2025-09-30', { value: 25, unit: 'percent' }]);
  assert.deepEqual(why((x) => { two(x); delete x.comparison; }), { reason: 'no-revenue-a-year-before', detail: 'restatement-conflict:two-versions-of-one-period' });
  assert.equal(why((x) => { const kept = x.quarters[4].revenue; two(x); x.quarters[4].revenue = kept; }).row.revenueYearBefore.value, 100e6, 'a figure of the series is never replaced');
});

test('the quarter a year before ends 357 to 378 days earlier; growth compares quarters up to three days apart and needs less than a point of rounding', () => {
  const row = (end) => why((f) => { f.quarters[4].end = end; f.quarters[4].start = new Date(Date.parse(end) - 91 * 864e5).toISOString().slice(0, 10); }).reason || 'row';
  assert.deepEqual([row('2025-10-08'), row('2025-10-09'), row('2025-09-17'), row('2025-09-16')], ['row', 'no-quarter-a-year-before', 'row', 'no-quarter-a-year-before']);
  const g = (days, offNow, offBefore) => V.growthOf({ start: '2026-07-01', end: '2026-09-30', revenue: { value: 150, uncertainty: offNow } }, { start: new Date(Date.parse('2025-09-30') - (days - 1) * 864e5).toISOString().slice(0, 10), end: '2025-09-30', revenue: { value: 100, uncertainty: offBefore } });
  assert.deepEqual([g(89, 0, 0).value, g(88, 0, 0).reason], [50, 'quarters-of-different-length']);
  assert.deepEqual([g(92, 0.99, 0).value, g(92, 1.01, 0).value, g(92, 0, 0.6).value, g(92, 0, 0.7).value], [50, null, 50, null], 'either side alone');
  // The comparison column of the newest report is a single amount: 40 million there does not mean that the page counts in tens of millions.
  const now = { start: '2026-07-01', end: '2026-09-30', revenue: { value: 44e6, accn: 'n' }, netIncome: { value: 1.234e6, accn: 'n' } }, then = { start: '2025-07-01', end: '2025-09-30', revenue: { value: 40e6, accn: 'n' } };
  assert.equal(V.growthOf(now, then).value, 10);
  assert.equal(V.growthOf({ ...now, revenue: { value: 40e6, accn: 'n' }, netIncome: undefined }, { ...then, revenue: { value: 32e6, accn: 'n' }, netIncome: { value: 1.234e6, accn: 'n' } }).value, 25, 'and the other way round');
  assert.equal(V.growthOf(now, { ...then, revenue: { value: 40e6, accn: 'o' } }).value, null, 'from another filing the unit is not known');
});

test('two listings of one firm are two rows and one firm; the filing day is that of the report, not of a cell', () => {
  const f = firm(1), files = buildFolder({ asOf: DAY, generatedAt: DAY + 'T06:00:00.000Z', indexedThrough: '2026-12-18', tickers: { AAA: f.cik, AAB: f.cik }, firms: { [f.cik]: { firm: f, reason: null } } }), view = V.buildView(files, NAMES);
  assert.deepEqual([view.counts.listings, view.counts.rows, view.counts.firms], [2, 2, 1]);
  const late = firm(1, (x) => { x.newestFiled = '2026-11-15'; });
  assert.equal(V.rowOf(late, DAY).row.newestFiled, '2026-11-15');
});

test('nobody is dropped silently: blocked, foreign, unnamed and incomplete firms stand in without', () => {
  const view = V.buildView(folder({ AAA: 'business-left-after-the-report', BBB: firm(2), CCC: firm(3, (f) => { f.quarters[0].revenue = empty('zero-revenue'); }), DDD: firm(4), EEE: 'files-20-F', ZZZ: firm(1) }), NAMES);
  assert.deepEqual(view.rows.map((r) => r.name), ['alpha Inc.', 'Zeta Corp'], 'by name, small letters are no group of their own');
  assert.deepEqual(view.without, [{ ticker: 'AAA', reason: 'business-left-after-the-report' }, { ticker: 'CCC', reason: 'no-revenue-in-the-newest-quarter', detail: 'zero-revenue' }, { ticker: 'DDD', reason: 'no-name-in-the-sec-list' }, { ticker: 'EEE', reason: 'files-20-F' }]);
  assert.deepEqual(view.counts, { listings: 6, rows: 2, firms: 2, withGrowth: 2, without: { 'business-left-after-the-report': 1, 'no-revenue-in-the-newest-quarter': 1, 'no-name-in-the-sec-list': 1, 'files-20-F': 1 } });
});

test('growth: one decimal, negative too; empty between 13 and 14 weeks and where rounding decides', () => {
  const g = (a, b, more = { off: 0 }) => V.growthOf({ start: '2026-07-01', end: '2026-09-30', revenue: { value: a, uncertainty: more.off } }, { start: more.start || '2025-07-01', end: more.end || '2025-09-30', revenue: { value: b, uncertainty: more.off } });
  assert.deepEqual([g(1234, 1000).value, g(900, 1000).value, g(1000.4, 1000).value], [23.4, -10, 0]);
  assert.deepEqual(g(110, 100, { off: 0, start: '2025-06-28', end: '2025-10-03' }), { value: null, reason: 'quarters-of-different-length' }, '92 against 98 days');
  assert.equal(g(110, 100, { off: 0, start: '2025-07-02', end: '2025-09-28' }).value, 10, 'three days are the calendar');
  assert.deepEqual(g(30, 20, { off: 1 }), { value: null, reason: 'rounding-uncertainty-too-large' });
  assert.deepEqual(g(3, 1, { off: 1 }), { value: null, reason: 'rounding-uncertainty-too-large' }, 'a base inside its own rounding');
  assert.equal(g(110000, 100000, { off: 1 }).value, 10);
  const longer = V.buildView(folder({ BBB: firm(2, (f) => { f.quarters[4].start = '2025-06-24'; }), ZZZ: firm(1) }), NAMES);
  assert.deepEqual([longer.counts.rows, longer.counts.withGrowth, longer.rows[0].revenueGrowth.reason], [2, 1, 'quarters-of-different-length'], 'such a firm stays, without a growth figure');
});

test('growth of printed amounts: half the unit of each filing counts, as for calculated ones (Aurora: 3 against 1 million)', () => {
  const quarter = (start, end, accn, revenue, ...others) => ({ start, end, revenue: { value: revenue, accn }, ...Object.fromEntries(others.map((v, i) => ['line' + i, { value: v, accn }])) });
  const g = (now, before) => V.growthOf(quarter('2026-07-01', '2026-09-30', 'a', ...now), quarter('2025-07-01', '2025-09-30', 'b', ...before));
  assert.deepEqual(g([3e6, -200e6], [1e6, -188e6]), { value: null, reason: 'rounding-uncertainty-too-large' });
  assert.equal(g([3e6, -200e6 + 1e3], [1e6, -188e6 + 1e3]).value, 200, 'another line of the filing shows that it prints thousands');
  assert.equal(g([300e6, -20e6], [200e6, 7e6]).value, 50, '0.4 points');
  assert.deepEqual(g([300e6, -20e6], [100e6, 7e6]), { value: null, reason: 'rounding-uncertainty-too-large' }, '2 points');
  const other = quarter('2026-07-01', '2026-09-30', 'a', 3e6); other.netIncome = { value: 1234, accn: 'c' };
  assert.equal(V.growthOf(other, quarter('2025-07-01', '2025-09-30', 'b', 2000001)).value, null, 'a line from another filing says nothing about the unit');
});

test('a report older than 200 days shows nothing, whatever the figures say (Super Micro 2024)', () => {
  assert.deepEqual([why(() => {}, '2027-04-18').row?.end, why(() => {}, '2027-04-19')], ['2026-09-30', { reason: 'report-too-old' }]);
  const files = folder({ ZZZ: firm(1) }), index = JSON.parse(files.get('index.json')); index.asOf = '2027-09-15'; files.set('index.json', JSON.stringify(index));
  assert.deepEqual(V.buildView(files, NAMES).without, [{ ticker: 'ZZZ', reason: 'report-too-old' }], 'the day of the folder counts');
});

test('the check refuses a view that differs from the quarters in any figure, reason or row', () => {
  const files = folder({ AAA: 'files-20-F', BBB: firm(2), CCC: firm(3), ZZZ: firm(1) }), good = V.buildView(files, NAMES), broken = (f) => { const v = structuredClone(good); f(v); return V.viewErrors(JSON.stringify(v), files); };
  assert.deepEqual(broken(() => {}), []);
  for (const f of [(v) => { v.rows[0].revenue.value += 1; }, (v) => { v.rows[0].revenueGrowth.value = 11; }, (v) => { v.rows[0].netIncome.url = v.rows[1].netIncome.url; }, (v) => { v.without = []; }, (v) => { v.rows.pop(); }, (v) => { v.rows[0].score = 80; },
    (v) => { v.asOf = '2026-12-18'; }, (v) => { v.counts.rows = 9; }, (v) => { v.rows.reverse(); }]) assert.deepEqual(broken(f), ['the view is not what the quarters give']);
  assert.match(broken((v) => { v.rows[0].name = '<b>x</b>'; })[0], /name/);
  assert.match(broken((v) => { v.rows[0].name = ' '; })[0], /name/);
  assert.deepEqual([V.viewErrors('{', files), V.viewErrors('{}', files)], [['no JSON'], ['schema']]);
  const mostly = folder({ AAA: 'files-20-F', BBB: 'files-20-F', ZZZ: firm(1) });
  assert.match(V.viewErrors(JSON.stringify(V.buildView(mostly, NAMES)), mostly).join(), /only 1 listings/);
  assert.match(V.viewErrors(JSON.stringify(V.buildView(files, { [CIK(1)]: 'Zeta Corp', [CIK(2)]: 'alpha Inc.' })), files).join(), /1 firms without a name/);
});

test('the script writes a file its own check accepts, and refuses it after a change', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'official-view-')), q = path.join(dir, 'quarters'), names = path.join(dir, 'names.json'), out = path.join(dir, 'official-view.json'), quiet = [console.log, console.error];
  console.log = console.error = () => {};
  try {
    fs.mkdirSync(q);
    for (const [n, t] of folder({ AAA: 'files-20-F', BBB: firm(2), ZZZ: firm(1) })) fs.writeFileSync(path.join(q, n), t);
    fs.writeFileSync(names, JSON.stringify(NAMES));
    assert.equal(W.main(['write', '--quarters', q, '--names', names, '--out', out]), 0);
    assert.equal(W.main(['check', '--quarters', q, '--file', out]), 0);
    fs.writeFileSync(out, fs.readFileSync(out, 'utf8').replace('"value":110000000', '"value":111000000'));
    assert.equal(W.main(['check', '--quarters', q, '--file', out]), 3);
    assert.equal(W.main(['check', '--quarters', q]), 2);
    fs.writeFileSync(path.join(dir, 'state'), zlib.gzipSync(JSON.stringify({ names: NAMES })));
    assert.equal(W.main(['write', '--quarters', q, '--state', path.join(dir, 'state'), '--out', out]), 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).rows.map((r) => r.name), ['alpha Inc.', 'Zeta Corp'], 'the names from the state of the box');
    assert.equal(W.main(['write', '--quarters', q, '--out', out]), 2);
    assert.equal(W.main(['write', '--quarters', q, '--names', names, '--state', path.join(dir, 'state'), '--out', out]), 2, 'one source of the names, not two');
    assert.equal(W.main(['check', '--quarters', path.join(dir, 'gone'), '--file', out]), 1, 'no list without the quarters');
    assert.equal(W.main(['check', '--quarters', q, '--file', path.join(dir, 'gone')]), 1);
  } finally { [console.log, console.error] = quiet; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a name nobody could print keeps its firm out of the rows, not the whole list away', () => {
  for (const bad of [null, '', ' ', '<b>x</b>', 'x'.repeat(201), 7]) assert.deepEqual(V.buildView(folder({ ZZZ: firm(1) }), { [CIK(1)]: bad }).without, [{ ticker: 'ZZZ', reason: 'no-name-in-the-sec-list' }]);
});

test('a name with a control character is no name; a guarded term keeps the file away', () => {
  assert.equal(V.buildView(folder({ ZZZ: firm(1) }), { [CIK(1)]: 'Zeta\u0007Corp' }).without[0].reason, 'no-name-in-the-sec-list');
  assert.match(fs.readFileSync(require.resolve('../scripts/write-sec-official-view.js'), 'utf8'), /if \(guardTerms\(\)\.some\(\(t\) => text\.toLowerCase\(\)\.includes\(t\)\)\) errors\.push/);
});

test('update keeps the names of our firms from the ticker list of SEC', async () => {
  const list = Object.fromEntries([['AAA', 1, 'Alpha Corp'], ['BBB', 2, 'Beta Inc'], ['AAA', 1, 'Alpha Corp'], ...Array.from({ length: 5000 }, (_, i) => ['X' + i, 1000 + i, 'Other'])].map(([ticker, cik_str, title], i) => [i, { ticker, cik_str, title }]));
  const { state } = await update(null, { asOf: DAY, universe: [{ t: 'AAA', b: 'x' }, { t: 'NEW', b: 'x' }], late: () => true, get: async (url) => (url.endsWith('company_tickers.json') ? JSON.stringify(list) : null) });
  assert.deepEqual([state.tickers, state.names], [{ AAA: CIK(1), NEW: null }, { [CIK(1)]: 'Alpha Corp' }]);
});

test('before the deploy: a refused list is withdrawn, one that never came is missing, a good one stays (findash empties its copy only at a withdrawal)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-settle-')), at = (...n) => path.join(dir, ...n), log = console.log, err = console.error, out = [];
  const files = folder({ AAA: firm(1), BBB: firm(2), CCC: firm(3) }), good = JSON.stringify(V.buildView(files, NAMES)) + '\n', gone = 'withdrawn', kept = JSON.stringify({ schema: 'sec-official-view/v1', withdrawn: true, asOf: DAY, generatedAt: DAY + 'T05:00:00.000Z' }) + '\n', began = new Date().toISOString();
  const run = ({ list, quarters = files, refused = false, asOf = DAY, before }) => {
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    if (quarters) { fs.mkdirSync(at('quarters')); for (const [n, t] of quarters) fs.writeFileSync(at('quarters', n), t); }
    if (list !== undefined) fs.writeFileSync(at('list'), list);
    if (refused) fs.writeFileSync(at('mark'), '');
    if (before !== undefined) fs.writeFileSync(at('before'), before);
    const code = W.main(['settle', '--quarters', at('quarters'), '--file', at('list'), '--as-of', asOf, '--refused', at('mark'), '--published', at('before')]);
    if (!fs.existsSync(at('list'))) return [code, null];
    const text = fs.readFileSync(at('list'), 'utf8'), v = JSON.parse(text), fresh = v.withdrawn && v.generatedAt >= began && v.generatedAt <= new Date().toISOString();
    return [code, fresh && text === JSON.stringify({ schema: 'sec-official-view/v1', withdrawn: true, asOf, generatedAt: v.generatedAt }) + '\n' ? gone : text];
  };
  const named = (name, change) => { const m = new Map(files), x = JSON.parse(m.get(name)); change(x); return m.set(name, JSON.stringify(x)); }, one = [...files.keys()].find((n) => /AAA/.test(n));
  try {
    console.log = (x) => out.push(x); console.error = () => {};
    assert.deepEqual(run({ list: good }), [0, good]);
    assert.ok(!out.some((x) => /::warning::/.test(x)));
    for (const list of [good.replace('"rows"', '"rowz"'), 'cut off {', '']) assert.deepEqual(run({ list }), [0, gone], list.slice(0, 20));
    assert.match(out.at(-1), /^::warning::.*withdrawn/);
    // In sec-latest the refused folder still lies there and no list was written.
    const wrong = named(one, (f) => { f.quarters[0].revenue.unit = 'EUR'; });
    assert.deepEqual([run({ quarters: wrong }), run({ quarters: wrong, list: good }), run({ quarters: new Map([...files].filter(([n]) => n !== one)) })], Array(3).fill([0, gone]), 'an error against a figure or a file');
    assert.deepEqual(run({ quarters: wrong, list: JSON.stringify(V.buildView(wrong, NAMES)) + '\n' }), [0, gone], 'the list repeats the refused folder faithfully');
    // In scoring it is gone and has left a mark, or the withdrawal of sec-latest arrives.
    assert.deepEqual([run({ list: good, quarters: null, refused: true }), run({ quarters: null, refused: true })], Array(2).fill([0, gone]));
    assert.deepEqual([run({ list: kept, quarters: null }), run({ list: kept })], Array(2).fill([0, kept]), 'it keeps its own time');
    for (const odd of [kept.replace(DAY + '"', '2026-12-18"'), kept.replace(DAY + 'T05', 'x'), kept.replace('true', 'false'), kept.replace('/v1', '/v2'), kept.replace('}', ',"rows":[]}'), 'null']) assert.deepEqual(run({ list: odd }), [0, gone], odd);
    assert.deepEqual([run({ list: good, quarters: null }), run({}), run({ quarters: null }), run({ list: good, quarters: new Map() })], Array(4).fill([0, null]), 'something never came: nothing is said about the figures');
    // The day after: a withdrawal stands until a good list replaces it, a list published before is no reason to publish anything.
    const past = kept.replaceAll(DAY, '2026-12-15');
    assert.deepEqual([run({ quarters: null, before: past }), run({ before: past }), run({ quarters: null, before: kept })], [[0, past], [0, past], [0, kept]], 'unchanged, with its own day and time');
    assert.match(out.at(-1), /^::warning::.*stays withdrawn/);
    // The whole job sec-latest failed: the check of the box has removed the folder the list belongs in.
    for (const [mark, is] of [[false, past], [true, gone]]) {
      run({ before: past, quarters: null, refused: mark });
      const deep = at('v1', 'sec', 'official-view.json');
      assert.equal(W.main(['settle', '--quarters', at('v1', 'sec', 'quarters'), '--file', deep, '--as-of', DAY, '--refused', at('mark'), '--published', at('before')]), 0);
      const text = fs.readFileSync(deep, 'utf8');
      assert.equal(is === gone ? JSON.parse(text).asOf : text, is === gone ? DAY : past);
    }
    // A firm file that is there and cannot be read (here a folder in its place) speaks against the content.
    run({ list: good });
    fs.rmSync(at('quarters', one)); fs.mkdirSync(at('quarters', one));
    assert.equal(W.main(['settle', '--quarters', at('quarters'), '--file', at('list'), '--as-of', DAY]), 0);
    assert.equal(JSON.parse(fs.readFileSync(at('list'), 'utf8')).withdrawn, true);
    assert.deepEqual([run({ list: good, before: past }), run({ list: '{}', before: past }), run({ list: past, before: past })], [[0, good], [0, gone], [0, gone]], 'a good list ends it, a new refusal is a new withdrawal');
    for (const other of [good, '', 'cut off {', kept.replaceAll(DAY, '2026-12-20'), kept.replace('true', 'false'), kept.replaceAll(DAY, 'soon'), kept.replace('"' + DAY + '"', '"2026"')]) assert.deepEqual(run({ quarters: null, before: other }), [0, null], other.slice(0, 80));
    // A check that breaks off has not found the file good (null quarter, a number instead of a list).
    assert.deepEqual([run({ quarters: named(one, (f) => { f.quarters[1] = null; }) }), run({ list: good.replace(/"without":\[.*\]/, '"without":7') })], Array(2).fill([0, gone]));
    // Too little or too old, with the real messages of the check.
    const list = Object.fromEntries(['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF', 'GGG'].map((t, i) => [t, i ? 'older-report-not-read-yet' : firm(1)])), small = folder(list);
    const blank = folder({ AAA: firm(1, (f) => { f.quarters[0].revenue = empty('not-reported'); f.quarters[0].netIncome = empty('not-reported'); }) });
    for (const [quarters, asOf, message] of [[small, DAY, /^only 1 of 7 listings/], [blank, DAY, /^only 0 of 1 firms have/], [files, '2027-02-01', /filing days behind SEC$/], [files, '2026-12-20', /^index built for/]]) {
      assert.ok(folderErrors(quarters, asOf).some((e) => message.test(e)), String(message));
      assert.deepEqual(run({ quarters, asOf }), [0, null], String(message));
    }
    // Many firms that do not pass their own check: the program is wrong, and the list before may be too. One such firm is only left out.
    const bad = (n) => firm(n, (f) => { f.quarters[0].revenue.unit = 'EUR'; }), all = { [CIK(1)]: 'A', [CIK(2)]: 'B', [CIK(3)]: 'C' }, listOf = (q) => JSON.stringify(V.buildView(q, all)) + '\n';
    const lone = folder({ AAA: firm(1), BBB: firm(2), CCC: bad(3) }), many = folder({ AAA: firm(1), BBB: bad(2), CCC: bad(3) });
    assert.deepEqual(JSON.parse(lone.get('index.json')).without, [{ ticker: 'CCC', reason: 'series-check-failed' }]);
    assert.deepEqual([run({ quarters: lone, list: listOf(lone) }), run({ quarters: many }), run({ quarters: many, list: listOf(many) })], [[0, listOf(lone)], [0, gone], [0, gone]]);
    // Half of the folder still stands, but not half of the list.
    const half = folder({ AAA: firm(1), BBB: firm(2, (f) => { f.quarters[4].revenue = empty('not-reported'); }), CCC: bad(3) });
    assert.deepEqual([folderErrors(half, DAY), V.viewErrors(listOf(half), half), run({ quarters: half, list: listOf(half) })], [[], ['1 listings did not pass their own check', 'only 1 listings in the view'], [0, gone]]);
    const waiting = folder({ AAA: firm(1), BBB: 'older-report-not-read-yet', CCC: 'older-report-not-read-yet', DDD: 'older-report-not-read-yet', EEE: bad(2) });
    assert.deepEqual(run({ quarters: waiting }), [0, null], 'it would be too small without the one that failed as well');
    // Exactly half is enough, and only a whole message counts as too little.
    assert.deepEqual(folderErrors(folder({ AAA: firm(1), BBB: 'older-report-not-read-yet' }), DAY), []);
    assert.deepEqual(['only 1 of 7 listings have a series', 'x only 1 of 7 listings have a series', 'only 1 of 7 listings have a series, and AAA: unit', 'AAA: no index'].map((e) => speaksAgainst([e])), [false, true, true, true]);
    const thin = folder({ AAA: firm(1), BBB: firm(2, (f) => { f.quarters[4].revenue = empty('not-reported'); }), CCC: firm(3, (f) => { f.quarters[4].revenue = empty('not-reported'); }) });
    for (const [quarters, names, message] of [[thin, NAMES, /^only 1 listings in the view$/], [files, { [CIK(1)]: 'Zeta Corp', [CIK(2)]: 'alpha Inc.' }, /^1 firms without a name$/]]) {
      const list = JSON.stringify(V.buildView(quarters, names)) + '\n', errors = V.viewErrors(list, quarters);
      assert.ok(errors.length === 1 && message.test(errors[0]), errors.join());
      assert.deepEqual(run({ quarters, list }), [0, null], errors[0]);
    }
    assert.match(out.at(-1), /^::warning::.*too small or too old/);
    assert.equal(run({ list: good, asOf: '' })[0], 2);
  } finally { console.log = log; console.error = err; fs.rmSync(dir, { recursive: true, force: true }); }
});

const CHECK_STEP = [
  'name: Check list of official figures (additive, fail-soft)',
  '        run: |',
  '          node scripts/write-sec-official-view.js settle --quarters outputs/findash-export/v1/sec/quarters --file outputs/findash-export/v1/sec/official-view.json --as-of "$RUN_DATE_UTC" --refused "$RUNNER_TEMP/sec-quarters-refused" --published "$RUNNER_TEMP/sec-official-view-before.json" ||',
  '            { rm -f outputs/findash-export/v1/sec/official-view.json; echo "::warning::sec/official-view.json could not be checked and is left out; the daily boards are deployed anyway."; }',
].join('\n');
test('the data run: the list comes after the quarters, passes only when checked, and is checked again beside the published folder', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'daily-pull.yml'), 'utf8').replace(/\r\n/g, '\n'), jobs = Object.fromEntries(yml.slice(yml.indexOf('\njobs:\n') + 6).split(/\n {2}(?=[\w-]+:\n)/).slice(1).map((j) => [j.split(':')[0], j]));
  const stepsOf = (job) => Object.fromEntries(jobs[job].split(/\n {6}- /).slice(1).map((s) => [s.split('\n')[0].replace('name: ', ''), s])), a = stepsOf('sec-latest'), b = stepsOf('scoring'), before = (s, ...names) => { const at = names.map((n) => Object.keys(s).indexOf(n)); return at.every((x, i) => x > (i ? at[i - 1] : -1)); };
  const write = a['Write list of official figures (fail-soft)'], up = a['Upload list of official figures'], down = b['Download list of official figures (fail-soft)'], check = b['Check list of official figures (additive, fail-soft)'];
  assert.ok(before(a, 'Upload official SEC quarters', 'Write list of official figures (fail-soft)', 'Upload list of official figures') && before(b, 'Check official SEC quarters (additive, fail-soft)', 'Download list of official figures (fail-soft)', 'Check list of official figures (additive, fail-soft)'));
  assert.ok(write.includes("if: steps.folder.outcome == 'success'") && up.includes("if: steps.view.outcome == 'success' || steps.withdrawal.outcome == 'success'\n"));
  // The same check refuses the folder first in sec-latest: without this step a refused list would only be missing, and findash would keep the one before.
  const back = a['Withdraw list of official figures when its content was refused (fail-soft)'];
  assert.ok(before(a, 'Write list of official figures (fail-soft)', 'Withdraw list of official figures when its content was refused (fail-soft)', 'Upload list of official figures'));
  assert.match(back, /\n {8}id: withdrawal\n {8}if: steps\.quarters\.outcome == 'success' && steps\.view\.outcome != 'success'\n {8}continue-on-error: true\n {8}run: node scripts\/write-sec-official-view\.js settle --quarters outputs\/sec-latest\/quarters --file outputs\/sec-latest\/official-view\.json --as-of "\$RUN_DATE_UTC"$/);
  assert.ok(write.indexOf('view.js write --quarters outputs/sec-latest/quarters --state outputs/sec-latest/state.json.gz') > 0 && write.indexOf('view.js check --quarters outputs/sec-latest/quarters') > write.indexOf('view.js write'));
  for (const s of [write, up, down]) assert.match(s, /\n {8}continue-on-error: true\n/);
  for (const s of [up, down]) assert.deepEqual(s.match(/\n {10}(name|pattern|run-id): .*/g), ['\n          name: sec-official-view-${{ github.run_attempt }}'], 'never the list of an earlier attempt');
  assert.ok(down.includes('path: outputs/findash-export/v1/sec'));
  assert.ok(b['Check official SEC quarters (additive, fail-soft)'].includes('{ [ $? -ne 3 ] || touch "$RUNNER_TEMP/sec-quarters-refused"; rm -rf outputs/findash-export/v1/sec/quarters;'), 'quarters that came and were refused leave a mark, before they are removed');
  const past = b['Fetch the list of official figures published before (fail-soft)'];
  assert.ok(before(b, 'Fetch the list of official figures published before (fail-soft)', 'Check list of official figures (additive, fail-soft)') && /\n {8}continue-on-error: true\n {8}timeout-minutes: 1\n {8}run: \|\n {10}curl -fsSL --retry 2 --max-time 15 --retry-max-time 40 -o/.test(past), 'no condition, and never the time of the boards');
  assert.ok(past.includes('-o "$RUNNER_TEMP/sec-official-view-before.json" "https://raw.githubusercontent.com/${{ github.repository }}/gh-pages/outputs/findash-export/v1/sec/official-view.json" ||') && past.includes('{ rm -f "$RUNNER_TEMP/sec-official-view-before.json";'));
  // The whole step, word for word: a condition, an early exit or a swallowed result would let an unchecked list into the export.
  assert.equal(check.split('\n\n')[0], CHECK_STEP);
  assert.doesNotMatch(write, /\|\| true|exit 0/);
  assert.ok(jobs.scoring.indexOf('view.js settle') < jobs.scoring.lastIndexOf('kein-signal-im-oeffentlichen-baum.test.js\n'), 'before the guard over the export');
});
