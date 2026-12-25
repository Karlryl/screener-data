#!/usr/bin/env node
'use strict';
/** Taiwan open-data archive (lib/tw-openapi.js, scripts/fetch-tw-openapi.js). No network. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const T = require('../lib/tw-openapi.js');
const { run, taipeiDate } = require('../scripts/fetch-tw-openapi.js');
const { drawSample, vendorYtd, mopsYtd } = require('../scripts/tw-openapi-shadow-report.js');

const ROOT = path.join(__dirname, '..');
const FX = require('./fixtures/tw-openapi.json');
const TODAY = '2026-12-22';
const DS = new Map(T.datasetList().map((d) => [d.id, d]));
const clone = (x) => JSON.parse(JSON.stringify(x));
const parse = (id, rows = FX[id], today = TODAY) => T.parseDataset(DS.get(id), rows, today);
const one = (id, ticker) => parse(id).records.find((r) => r.ticker === ticker);

let pass = 0, fail = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('28 datasets, TWSE and TPEx', () => assert.strictEqual(DS.size, 28));

test('general form: cumulative from 1 January, thousand TWD, .TW suffix', () => {
  const r = one('twse:income:ci', '2330.TW');
  assert.deepStrictEqual([r.period, r.basis, r.start, r.end], ['2026Q3', 'ytd', '2026-01-01', '2026-09-30']);
  assert.deepStrictEqual(r.v, { revenue: 3898726974, netIncome: 2042923054, netIncomeParent: 2042106112, grossProfit: 2603984766, operatingIncome: 2302013957 });
});

test('a blank cost or tax line does not block a row whose subtotal still adds up', () => {
  const r = one('twse:income:ci', '6901.TW');
  assert.strictEqual(r.v.revenue, 2545239);
  assert.strictEqual(r.gaps.netIncomeParent, 'not printed');
});

test('TPEx keys and .TWO suffix', () => assert.strictEqual(one('tpex:income:ci', '1240.TWO').form, 'ci'));

test('a row whose columns do not add up stores no revenue', () => {
  const r = one('tpex:income:ci', '6643.TWO');
  assert.ok(r.v.revenue === 1311820, 'blank cost counts as zero');
  const rows = clone(FX['tpex:income:ci']);
  rows[0]['營業收入'] = '1.00';
  const bad = parse('tpex:income:ci', rows).records[0];
  assert.strictEqual(bad.v.revenue, undefined);
  assert.strictEqual(bad.gaps.revenue, 'columns do not add up');
});

test('bank revenue is the derived sum of both income lines', () => {
  const r = one('twse:income:basi', '2801.TW');
  assert.strictEqual(r.v.revenue, 23481667 + 15882278);
  assert.deepStrictEqual(r.derived, ['revenue']);
});

test('holding and insurance forms with shifted labels: no revenue, net income kept', () => {
  for (const [id, t, net] of [['twse:income:fh', '2880.TW', 26367296], ['twse:income:ins', '2816.TW', 2262236]]) {
    const r = one(id, t);
    assert.strictEqual(r.v.revenue, undefined, id);
    assert.strictEqual(r.gaps.revenue, 'columns do not add up', id);
    assert.strictEqual(r.v.netIncome, net, id);
  }
});

test('securities and other forms', () => {
  assert.strictEqual(one('twse:income:bd', '2855.TW').v.revenue, 25920959);
  assert.strictEqual(one('twse:income:mim', '1409.TW').v.revenue, 33537396);
});

test('balance sheet, monthly revenue, register', () => {
  const b = one('twse:balance:ci', '2330.TW');
  assert.strictEqual(b.v.totalAssets, 10052887514);
  const rows = clone(FX['twse:balance:ci']);
  rows[0]['負債總計'] = '1.00';
  assert.deepStrictEqual(parse('twse:balance:ci', rows).records[0].v, {});
  const m = one('twse:monthly', '2330.TW');
  assert.deepStrictEqual([m.period, m.end, m.v.revenue], ['2026-11', '2026-11-30', 561906541]);
  const c = one('twse:company', '2330.TW');
  assert.deepStrictEqual(c.v, { industryCode: '24', sharesIssued: 25932364970, paidInCapitalTwd: 259323649700 });
  assert.strictEqual(one('tpex:company', '1240.TWO').v.sharesIssued, 46443992);
});

test('register: names, addresses and mail never leave the parser', () => {
  const rows = clone(FX['twse:company']);
  Object.assign(rows[0], { 董事長: 'SECRETNAME', 電子郵件信箱: 'secret@example.invalid', 住址: 'SECRETSTREET' });
  assert.ok(!/SECRET|secret@/.test(JSON.stringify(parse('twse:company', rows))));
});

test('empty form placeholder is no firm', () => assert.strictEqual(parse('tpex:income:basi').records.length, 0));

test('missing column, unknown form and future period throw', () => {
  const rows = clone(FX['twse:income:ci']);
  delete rows[0]['營業收入'];
  assert.throws(() => parse('twse:income:ci', rows), /required column missing/);
  assert.throws(() => T.parseDataset({ id: 'x', exchange: 'twse', group: 'income', form: 'zz' }, [], TODAY), /unknown/);
  const future = clone(FX['twse:income:ci']);
  future[0]['季別'] = '4';
  assert.throws(() => parse('twse:income:ci', future), /future/);
});

test('garbage numbers are a gap, not zero', () => {
  assert.strictEqual(T.num(''), null);
  assert.ok(Number.isNaN(T.num('1,234')));
});

test('merge: append-only, a changed value becomes a dated revision', () => {
  const store = { companies: {} };
  const recs = parse('twse:income:ci').records;
  assert.strictEqual(T.mergeRecords(store, recs, TODAY).added, 2);
  assert.strictEqual(T.mergeRecords(store, recs, '2026-12-23').unchanged, 2);
  const changed = clone(recs);
  changed[0].v.revenue = 1;
  assert.strictEqual(T.mergeRecords(store, changed, '2026-12-24').revised, 1);
  const e = store.companies['2330.TW']['2026Q3'];
  assert.deepStrictEqual([e.v.revenue, e.firstSeen, e.revisions[0].v.revenue, e.revisions[0].replacedOn], [1, TODAY, 3898726974, '2026-12-24']);
  assert.deepStrictEqual(JSON.parse(T.serialiseStore({ schemaVersion: 1, ...store })).companies, store.companies);
});

test('single quarter only from two consistent stored cumulative values', () => {
  const e = (revenue, form = 'ci') => ({ form, v: { revenue } });
  assert.deepStrictEqual(T.singleQuarter({ '2026Q3': e(90), '2026Q2': e(50) }, '2026Q3', 'revenue'), { value: 40, derived: true });
  assert.deepStrictEqual(T.singleQuarter({ '2026Q1': e(20) }, '2026Q1', 'revenue'), { value: 20, derived: false });
  assert.ok(T.singleQuarter({ '2026Q3': e(90) }, '2026Q3', 'revenue').gap);
  assert.ok(T.singleQuarter({ '2026Q3': e(90), '2026Q2': e(50, 'mim') }, '2026Q3', 'revenue').gap);
  assert.ok(T.singleQuarter({ '2026Q3': e(40), '2026Q2': e(50) }, '2026Q3', 'revenue').gap);
  assert.ok(T.singleQuarter({ '2026Q3': e(90), '2026Q1': e(50) }, '2026Q3', 'revenue').gap);
});

test('shadow report: vendor sum only with all quarters and its own rate, MOPS cumulative column', () => {
  const p = (end) => ({ end, duration: '3M', currency: 'TWD' });
  const snap = { meta: { fxConverted: true, reportingCurrencyOriginal: 'TWD', fxRateApplied: 0.5,
    statementPeriods: { revenueQ: [p('2026-09-30'), p('2026-06-30'), p('2026-03-31')] } },
  timeseries: { revenueQ: [{ value: 500 }, { value: 500 }, { value: 500 }] } };
  assert.strictEqual(vendorYtd(snap, 'revenueQ', 2026, 3).value, 3);
  snap.meta.statementPeriods.revenueQ[1].end = '2025-06-30';
  assert.ok(vendorYtd(snap, 'revenueQ', 2026, 3).why);
  const mops = { seasons: { '115Q3': [{ columns: [['115年第3季', 1], ['115年01月01日至115年09月30日', 9]] }] } };
  assert.strictEqual(mopsYtd(mops, 2026, 3).value, 9);
  const all = Array.from({ length: 30 }, (_, i) => String(1000 + i) + (i % 3 ? '.TW' : '.TWO'));
  const s = drawSample(all, new Set(['1001.TW']), 20261222);
  assert.deepStrictEqual(s, drawSample([...all].reverse(), new Set(['1001.TW']), 20261222));
  assert.ok(s.length === 10 && s.includes('1001.TW') && s.filter((t) => t.endsWith('.TWO')).length >= 3);
});

test('today is the Taipei date, so an evening run in UTC does not reject fresh rows', () => {
  assert.strictEqual(taipeiDate(new Date('2026-12-21T17:00:00Z')), '2026-12-22');
  assert.strictEqual(taipeiDate(new Date('2026-12-21T15:00:00Z')), '2026-12-21');
});

test('industry forms keep their cells, the general form does not; unproven balance lines are dropped', () => {
  const fh = one('twse:income:fh', '2880.TW');
  assert.deepStrictEqual(fh.cells.find(([k]) => k === '利息以外淨收益'), ['利息以外淨收益', '61792379.00']);
  assert.ok(!fh.cells.some(([k]) => k === '公司名稱'));
  assert.strictEqual(one('twse:income:ci', '2330.TW').cells, undefined);
  for (const [col, field] of [['非流動資產', 'currentAssets'], ['非流動負債', 'currentLiabilities'], ['非控制權益', 'equityParent']]) {
    const rows = clone(FX['twse:balance:ci']);
    rows[0][col] = '5.00';
    const r = parse('twse:balance:ci', rows).records[0];
    assert.strictEqual(r.v[field], undefined, field);
    assert.strictEqual(r.gaps[field], 'columns do not add up', field);
    assert.strictEqual(r.v.totalAssets, 10052887514);
  }
});

test('two rows for one firm and period: neither is stored', () => {
  const rows = clone(FX['twse:income:ci']);
  rows.push({ ...rows[0], 營業收入: '1.00' });
  const p = parse('twse:income:ci', rows);
  assert.deepStrictEqual(p.records.map((r) => r.ticker), ['6901.TW']);
  assert.strictEqual(p.rejected.length, 2);
});

test('a corrected period label revises; the moving register date does not', () => {
  const store = { companies: {} };
  const inc = parse('twse:income:ci').records, reg = parse('twse:company').records;
  T.mergeRecords(store, [...inc, ...reg], TODAY);
  assert.strictEqual(T.mergeRecords(store, reg.map((r) => ({ ...r, end: '2027-01-01' })), TODAY).unchanged, 1);
  assert.strictEqual(T.mergeRecords(store, inc.map((r) => ({ ...r, start: '2026-04-01' })), TODAY).revised, 2);
});

// Fetcher: synthetic full-size answers built from the fixture rows.
const FAMILY = { income: 'twse:income:ci', balance: 'twse:balance:ci', monthly: 'twse:monthly', company: 'twse:company' };
function answers({ firms = 1000, override = {} } = {}) {
  return async (ds) => {
    if (override[ds.id]) return override[ds.id]();
    if (ds.form && ds.form !== 'ci') return [];
    const base = clone(FX[FAMILY[ds.group]][0]);
    if (ds.group === 'balance') base['股本'] = '259323650.00';
    if (ds.group === 'monthly') base['累計營業收入-當月累計營收'] = '4765000000';
    return Array.from({ length: firms }, (_, i) => ({ ...base, 公司代號: String(1000 + i) }));
  };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tw-openapi-'));
const snapshot = (dir) => fs.readdirSync(dir).sort().map((f) => f + fs.readFileSync(path.join(dir, f), 'utf8')).join();

test('fetcher: first run writes, a failed or shrunken source leaves the store untouched', async () => {
  const dir = tmp();
  try {
    const first = await run({ outDir: dir, today: TODAY, load: answers() });
    assert.strictEqual(first.income.added, 2000);
    const before = snapshot(dir);
    const shrunk = (await answers({ firms: 800 })({ id: '', group: 'income', form: 'ci' }));
    for (const [override, says] of [
      [{ 'tpex:company': () => { throw new Error('HTTP 500'); } }, /^Error: not written: company; kept: monthly twse, monthly tpex, income, balance\n {2}tpex:company: HTTP 500\n {2}newest stored table: company 2026-12-21$/],
      [{ 'twse:income:ci': () => shrunk }, /^Error: not written: income; kept: monthly twse, monthly tpex, balance, company\n {2}twse:income:ci: 2026Q3 shrank/],
      [{ 'twse:income:ci': () => [] }, /^Error: not written: income; kept/],
    ]) {
      await assert.rejects(run({ outDir: dir, today: '2026-12-23', load: answers({ override }) }), says);
      assert.strictEqual(snapshot(dir), before);
    }
    const again = await run({ outDir: dir, today: '2026-12-23', load: answers() });
    assert.ok(Object.values(again).every((g) => !g.written && !g.added && !g.revised));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: implausibly small first answer and a unit change are refused', async () => {
  const dir = tmp();
  try {
    await assert.rejects(run({ outDir: dir, today: TODAY, load: answers({ firms: 100 }) }), /only 100 firms/);
    const inTwd = answers();
    const load = async (ds) => (ds.group === 'balance' && ds.form === 'ci'
      ? (await inTwd(ds)).map((r) => ({ ...r, 股本: '259323649700.00' })) : inTwd(ds));
    assert.strictEqual(fs.readdirSync(dir).length, 0);
    await assert.rejects(run({ outDir: dir, today: TODAY, load }), /not written: balance, company; kept: monthly twse, monthly tpex, income[\s\S]*unit check/);
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['income.json', 'monthly.json'], 'either of the two compared tables may be the wrong one');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: a small form may be empty only once the season has rolled over', async () => {
  const dir = tmp();
  try {
    const bank = () => [clone(FX['twse:income:basi'][0])];
    await run({ outDir: dir, today: TODAY, load: answers({ override: { 'twse:income:basi': bank } }) });
    await assert.rejects(run({ outDir: dir, today: TODAY, load: answers() }), /empty, held rows before/);
    const next = async () => (await answers()({ id: '', group: 'income', form: 'ci' })).map((r) => ({ ...r, 出表日期: '1160515', 年度: '116', 季別: '1', 營業收入: '1299575658.00', 營業成本: '0.00', '營業毛利（毛損）': '1299575658.00' }));
    const r = await run({ outDir: dir, today: '2027-05-20', load: answers({ override: { 'twse:income:ci': next } }) });
    assert.strictEqual(r.income.added, 1000);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: after a failed download nothing more is asked, but the monthly reports, asked first, are kept', async () => {
  const dir = tmp(), december = async (ds) => (await answers()(ds)).map((r) => ({ ...r, 出表日期: '1160110', 資料年月: '11512' })), asked = [];
  const file = (g) => fs.readFileSync(path.join(dir, g + '.json'), 'utf8');
  try {
    await run({ outDir: dir, today: TODAY, load: answers() });
    const load = async (ds) => { asked.push(ds.id); if (ds.id === 'twse:income:ci') throw new Error('HTTP 403'); return ds.group === 'monthly' ? december(ds) : answers()(ds); };
    await assert.rejects(run({ outDir: dir, today: '2027-01-11', load }), /not written: income, balance, company; kept: monthly twse, monthly tpex\n {2}twse:income:ci: HTTP 403\n[\s\S]*not asked/);
    assert.deepStrictEqual(asked, ['twse:monthly', 'tpex:monthly', 'twse:income:ci']);
    assert.match(file('monthly'), /"2026-12"/);
    const inTwd = async (ds) => (ds.group === 'monthly' ? (await december(ds)).map((r) => ({ ...r, '累計營業收入-當月累計營收': '4765000000000' })) : load(ds)), before = snapshot(dir);
    await assert.rejects(run({ outDir: dir, today: '2027-01-11', load: inTwd }), /nothing written[\s\S]*twse:monthly: other unit[\s\S]*tpex:monthly: other unit/);
    assert.strictEqual(snapshot(dir), before);
    // One exchange out of reach: the report of the other one is kept, and nothing but the monthly reports is asked any more.
    for (const [down, kept] of [['tpex', 'twse'], ['twse', 'tpex']]) {
      const d = tmp(), seen = [];
      try {
        await run({ outDir: d, today: TODAY, load: answers() });
        await assert.rejects(run({ outDir: d, today: '2027-01-11', load: async (ds) => { seen.push(ds.id); if (ds.exchange === down) throw new Error('HTTP 503'); return december(ds); } }), new RegExp('kept: monthly ' + kept + '\\n'));
        assert.deepStrictEqual(seen, ['twse:monthly', 'tpex:monthly']);
        const c = JSON.parse(fs.readFileSync(path.join(d, 'monthly.json'), 'utf8')).companies;
        assert.deepStrictEqual(['1000.TW', '1000.TWO'].map((t) => !!c[t]['2026-12']), [kept === 'twse', kept === 'tpex']);
      } finally { fs.rmSync(d, { recursive: true, force: true }); }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: a table in another unit is refused though its partner is empty, blank or unreadable', async () => {
  const dir = tmp(), ci = (g) => answers()({ id: '', group: g, form: 'ci' }), map = (g, f) => async () => (await ci(g)).map((r) => ({ ...r, ...f(r) }));
  const none = async () => [], renamed = (g, col) => async () => (await ci(g)).map(({ [col]: x, ...r }) => r), blank = (g, ...cols) => map(g, () => Object.fromEntries(cols.map((c) => [c, ''])));
  const bigMonth = map('monthly', () => ({ '累計營業收入-當月累計營收': '4765000000000' })), bigCapital = map('balance', () => ({ 股本: '259323649700.00' }));
  const bigPaid = map('company', (r) => ({ 實收資本額: r.實收資本額 + '000' })), bigIncome = map('income', () => ({ 營業收入: '3898726975000.00', 營業成本: '0.00', '營業毛利（毛損）': '3898726975000.00' }));
  try {
    await run({ outDir: dir, today: TODAY, load: answers() });
    const before = snapshot(dir);
    for (const [name, override, kept] of [
      ['monthly, income empty', { 'twse:monthly': bigMonth, 'twse:income:ci': none }, 'monthly tpex, balance, company'],
      ['monthly, income blank', { 'twse:monthly': bigMonth, 'twse:income:ci': blank('income', '營業收入', '營業毛利（毛損）') }, 'monthly tpex, balance, company'],
      ['monthly, income unreadable', { 'twse:monthly': bigMonth, 'twse:income:ci': renamed('income', '營業收入') }, 'monthly tpex, balance, company'],
      ['income, monthly empty', { 'twse:income:ci': bigIncome, 'twse:monthly': none }, 'monthly tpex, balance, company'],
      ['register, balance empty', { 'twse:company': bigPaid, 'twse:balance:ci': none }, 'monthly twse, monthly tpex, income'],
      ['register, balance unreadable', { 'twse:company': bigPaid, 'twse:balance:ci': renamed('balance', '資產總計') }, 'monthly twse, monthly tpex, income'],
      ['balance, register empty', { 'twse:balance:ci': bigCapital, 'twse:company': none }, 'monthly twse, monthly tpex, income'],
      ['balance, register unreadable', { 'twse:balance:ci': bigCapital, 'twse:company': renamed('company', '實收資本額') }, 'monthly twse, monthly tpex, income'],
    ]) {
      await assert.rejects(run({ outDir: dir, today: TODAY, load: answers({ override }) }), new RegExp('kept: ' + kept + '\\n[\\s\\S]*(other unit|unit check)'), name);
      assert.strictEqual(snapshot(dir), before, name);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: the stored states that stand in are the newest ones of the same form', async () => {
  const dir = tmp(), sets = { id: '', group: 'monthly', form: null };
  try {
    await run({ outDir: dir, today: TODAY, load: answers() });
    const f = path.join(dir, 'income.json'), s = JSON.parse(fs.readFileSync(f, 'utf8'));
    // Everything that must not stand in is a hundred times too large.
    for (const [t, c] of Object.entries(s.companies)) { const big = { ...c['2026Q3'], v: { ...c['2026Q3'].v, revenue: c['2026Q3'].v.revenue * 100 } }; if (+t.slice(0, 4) < 1600) c['2026Q3'] = { ...big, form: 'fh' }; else c['2026Q1'] = big; }
    fs.writeFileSync(f, T.serialiseStore(s));
    const override = { 'twse:income:ci': async () => (await answers()({ ...sets, group: 'income', form: 'ci' })).map(({ 營業收入, ...r }) => r) };
    await assert.rejects(run({ outDir: dir, today: TODAY, load: answers({ override }) }), (e) => { assert.ok(!/twse: monthly revenue unit check/.test(e.message), e.message); return /required column missing/.test(e.message); });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: an unreadable main table and an empty small form are both named', async () => {
  const dir = tmp(), bank = () => [clone(FX['twse:income:basi'][0])], renamed = async () => (await answers()({ id: '', group: 'income', form: 'ci' })).map(({ 營業收入, ...r }) => r);
  try {
    await run({ outDir: dir, today: TODAY, load: answers({ override: { 'twse:income:basi': bank } }) });
    await assert.rejects(run({ outDir: dir, today: TODAY, load: answers({ override: { 'twse:income:ci': renamed } }) }), /not written: income;[\s\S]*required column missing[\s\S]*twse:income:basi: empty, held rows before/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('nothing stored is ever lost: every earlier state stands in the new store, current or replaced', () => {
  const e = (revenue, over = {}) => ({ form: 'ci', v: { revenue }, firstSeen: '2026-12-22', ...over }), old1 = { form: 'ci', v: { revenue: 1 }, replacedOn: '2026-12-23' };
  const store = (entry, more = {}) => ({ companies: { '1.TW': entry && { '2026Q3': entry }, ...more } }), lost = (before, after) => T.lostStates(store(before), store(after)).length;
  assert.strictEqual(lost(e(2, { revisions: [old1] }), e(3, { revisions: [old1, { form: 'ci', v: { revenue: 2 }, replacedOn: '2026-12-24' }] })), 0);
  assert.strictEqual(T.lostStates(store(e(2)), store(e(2), { '2.TW': { '2026Q3': e(5) } })).length, 0, 'more may come');
  for (const [name, after] of [['replaced without a trace', e(3)], ['replaced states gone', e(2)], ['order changed', e(3, { revisions: [{ form: 'ci', v: { revenue: 2 }, replacedOn: '2026-12-24' }, old1] })],
    ['an older state altered', e(3, { revisions: [{ form: 'ci', v: { revenue: 9 }, replacedOn: '2026-12-23' }, { form: 'ci', v: { revenue: 2 }, replacedOn: '2026-12-24' }] })],
    ['replaced by a state that was never there', e(2, { revisions: [old1, { form: 'ci', v: { revenue: 9 }, replacedOn: '2026-12-24' }] })],
    ['first day changed', e(2, { revisions: [old1], firstSeen: '2026-12-24' })], ['firm gone', undefined]]) assert.strictEqual(lost(e(2, { revisions: [old1] }), after), 1, name);
  assert.strictEqual(T.lostStates({ companies: { '1.TW': { current: { ...e(1), end: '2026-12-21' } } } }, { companies: { '1.TW': { current: { ...e(1), end: '2026-12-22' } } } }).length, 0, 'the register carries the day of the answer');
});

test('fetcher: a group that would lose a stored state is not written, the others are', async () => {
  const dir = tmp(), merge = T.mergeRecords, restated = async () => (await answers()({ id: '', group: 'monthly', form: null })).map((r) => ({ ...r, '營業收入-當月營收': '500000000' }));
  const more = async () => (await answers()({ id: '', group: 'balance', form: 'ci' })).map((r) => ({ ...r, 出表日期: '1160515', 年度: '116', 季別: '1' }));
  try {
    await run({ outDir: dir, today: TODAY, load: answers() });
    const file = (g) => fs.readFileSync(path.join(dir, g + '.json'), 'utf8'), before = file('monthly'), load = answers({ override: { 'twse:monthly': restated, 'twse:balance:ci': more } });
    T.mergeRecords = (store, records, day) => { const c = merge(store, records, day); for (const p of Object.values(store.companies)) for (const x of Object.values(p)) delete x.revisions; return c; };
    await assert.rejects(run({ outDir: dir, today: '2027-05-20', load }), /not written: monthly twse; kept: monthly tpex, income, balance, company\n {2}monthly: 1000 stored states would be lost, e\.g\. 1000\.TW 2026-11/);
    assert.deepStrictEqual(JSON.parse(file('monthly')).companies, JSON.parse(before).companies);
    assert.match(file('balance'), /"2027Q1"/);
    T.mergeRecords = merge;
    await run({ outDir: dir, today: '2027-05-20', load });
    assert.strictEqual(Object.values(JSON.parse(file('monthly')).companies).filter((c) => Object.values(c).some((x) => x.revisions?.length === 1)).length, 1000);
    await run({ outDir: dir, today: '2027-05-21', load: answers({ override: { 'twse:balance:ci': more } }) });
    assert.deepStrictEqual(JSON.parse(file('monthly')).companies['1000.TW']['2026-11'].revisions.map((x) => x.replacedOn), ['2027-05-20', '2027-05-21'], 'every replaced state stays');
  } finally { T.mergeRecords = merge; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: many unreadable rows refuse their group', async () => {
  const dir = tmp(), bad = async () => (await answers()({ id: '', group: 'monthly', form: null })).map((r, i) => (i < 11 ? { ...r, 資料年月: '11599' } : r));
  try { await assert.rejects(run({ outDir: dir, today: TODAY, load: answers({ override: { 'twse:monthly': bad } }) }), /not written: monthly twse;[\s\S]*11 rows rejected/); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a column the list needs that got another name stops the run, for every form', () => {
  const gone = { ci: ['淨利（淨損）歸屬於母公司業主', '淨利（淨損）歸屬於非控制權益', '營業毛利（毛損）', '營業利益（損失）'], bd: ['淨利（損）歸屬於母公司業主', '營業利益'] };
  for (const [form, cols] of Object.entries(gone)) for (const col of cols) {
    const rows = clone(FX['twse:income:' + form]).map((r) => { const { [col]: x, ...rest } = r; return { ...rest, [col + '（新）']: x }; });
    assert.throws(() => parse('twse:income:' + form, rows), /required column missing/, form + ' ' + col);
  }
  for (const col of ['營業收入-去年當月營收', '累計營業收入-去年累計營收']) {
    const rows = clone(FX['twse:monthly']).map((r) => { const { [col]: x, ...rest } = r; return rest; });
    assert.throws(() => parse('twse:monthly', rows), /required column missing/, col);
  }
});

test('only the minorities printed is its own gap; operating income needs its subtotal; gross profit is the row before unrealised sales', () => {
  const rows = (over) => [{ ...clone(FX['twse:income:ci'][0]), ...over }];
  assert.strictEqual(parse('twse:income:ci', rows({ '淨利（淨損）歸屬於母公司業主': '' })).records[0].gaps.netIncomeParent, 'only the minorities printed');
  const off = parse('twse:income:ci', rows({ '營業利益（損失）': '5.00' })).records[0];
  assert.deepStrictEqual([off.v.operatingIncome, off.gaps.operatingIncome], [undefined, 'columns do not add up']);
  assert.strictEqual(parse('twse:income:ci', rows({ '營業毛利（毛損）淨額': '7.00' })).records[0].v.grossProfit, 2603984766);
});

test('another order of the columns of an industry form is no revision', () => {
  const store = { companies: {} }, rows = clone(FX['twse:income:fh']);
  T.mergeRecords(store, parse('twse:income:fh', rows).records, TODAY);
  const turned = rows.map((r) => Object.fromEntries(Object.entries(r).reverse()));
  assert.strictEqual(T.mergeRecords(store, parse('twse:income:fh', turned).records, '2026-12-23').revised, 0);
});

test('fetcher: a line that goes blank for more than a tenth of the firms is refused, in the same quarter and in the next', async () => {
  const dir = tmp(), OWNERS = ['淨利（淨損）歸屬於母公司業主', '淨利（淨損）歸屬於共同控制下前手權益', '淨利（淨損）歸屬於非控制權益'];
  const income = (d) => fs.readFileSync(path.join(d, 'income.json'), 'utf8');
  const blank = (cols, share, over = {}) => async () => (await answers()({ id: '', group: 'income', form: 'ci' })).map((r, i) => ({ ...r, ...over, ...(i < share * 1000 ? Object.fromEntries(cols.map((c) => [c, ''])) : {}) }));
  try {
    await run({ outDir: dir, today: TODAY, load: answers() });
    const before = income(dir), next = { 出表日期: '1160515', 年度: '116', 季別: '1', 營業收入: '1299575658.00', 營業成本: '0.00', '營業毛利（毛損）': '1299575658.00' };
    for (const [cols, field, over, today, share] of [[OWNERS, 'netIncomeParent', {}, '2026-12-23', 0.11], [['營業利益（損失）'], 'operatingIncome', {}, '2026-12-23', 0.11], [OWNERS, 'netIncomeParent', next, '2027-05-20', 0.51]]) {
      await assert.rejects(run({ outDir: dir, today, load: answers({ override: { 'twse:income:ci': blank(cols, share, over) } }) }), new RegExp('not written: income;[\\s\\S]*twse:income:ci: ' + (over.年度 ? '2027Q1' : '2026Q3') + ' ' + field));
      assert.strictEqual(income(dir), before);
    }
    const r = await run({ outDir: dir, today: '2026-12-23', load: answers({ override: { 'twse:income:ci': blank(OWNERS, 0.09) } }) });
    assert.strictEqual(r.income.revised, 90);
    const early = await run({ outDir: dir, today: '2027-05-20', load: answers({ override: { 'twse:income:ci': blank(OWNERS, 0.45, next) } }) });
    assert.strictEqual(early.income.added, 1000, 'another mix of early filers is no fault');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('blank lines of a new quarter are measured against the quarter before it, form by form', () => {
  const ds = { exchange: 'twse', form: 'ci' }, store = { companies: {} };
  const put = (from, n, period, form, v) => { for (let i = from; i < from + n; i++) (store.companies[i + '.TW'] ||= {})[period] = { form, v }; };
  const now = (n, printed) => Array.from({ length: n }, (_, i) => ({ ticker: i + '.TW', period: '2027Q1', v: i < printed ? { revenue: 1, netIncomeParent: 1 } : { revenue: 1 } }));
  put(0, 1000, '2026Q3', 'ci', { revenue: 1 }); put(0, 1000, '2026Q4', 'ci', { revenue: 1, netIncomeParent: 1 });
  assert.deepStrictEqual(T.blankFields(store, ds, now(400, 199), 0.9), ['2027Q1 netIncomeParent printed by 199 firms, at least 200 expected']);
  assert.deepStrictEqual(T.blankFields(store, ds, now(400, 200), 0.9), []);
  assert.deepStrictEqual(T.blankFields(store, ds, now(99, 0), 0.9), [], 'too few firms to tell');
  const early = now(100, 60); assert.deepStrictEqual(T.blankFields(store, ds, early, 0.9), []); assert.strictEqual(T.blankFields(store, ds, now(100, 49), 0.9).length, 1, 'from 100 firms on');
  const kept = { companies: Object.fromEntries(Object.entries(store.companies).map(([t, c], i) => [t, { ...c, ...(i < 400 && { '2027Q1': { form: 'ci', v: { revenue: 1, netIncomeParent: 1 } } }) }])) };
  assert.deepStrictEqual(T.blankFields(kept, ds, now(400, 300), 0.9), ['2027Q1 netIncomeParent printed by 300 firms, at least 360 expected'], 'the number of the same quarter still counts');
  put(1000, 1000, '2026Q4', 'fh', { revenue: 1 }); put(2000, 1000, '2026Q3', 'fh', { revenue: 1 });
  assert.strictEqual(T.blankFields(store, ds, now(400, 199), 0.9).length, 1, 'firms of another form print other lines');
});

test('fetcher: tables that drift apart by less than the own-unit limit are still refused by the check between them', async () => {
  const dir = tmp(), four = (g, f) => async () => (await answers()({ id: '', group: g, form: g === 'monthly' || g === 'company' ? null : 'ci' })).map((r) => ({ ...r, ...f }));
  try {
    await run({ outDir: dir, today: TODAY, load: answers() });
    const before = snapshot(dir), say = (override, text) => assert.rejects(run({ outDir: dir, today: TODAY, load: answers({ override }) }), text);
    for (const ex of ['twse', 'tpex']) {
      const other = ex === 'twse' ? 'tpex' : 'twse';
      await say({ [ex + ':monthly']: four('monthly', { '累計營業收入-當月累計營收': '19060000000' }) }, new RegExp('not written: monthly ' + ex + '; kept: monthly ' + other + ', income, balance, company\\n {2}' + ex + ': monthly revenue unit check'));
      await say({ [ex + ':income:ci']: four('income', { 營業收入: '15594907900.00', 營業成本: '12990923134.00' }) }, new RegExp('not written: income; kept: monthly twse, monthly tpex, balance, company\\n {2}' + ex + ': monthly revenue unit check'));
      await say({ [ex + ':balance:ci']: four('balance', { 股本: '1037294600.00' }) }, new RegExp('not written: balance, company; kept: monthly twse, monthly tpex, income\\n {2}' + ex + ': share capital unit check'));
      assert.strictEqual(snapshot(dir), before);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: a season that begins with a few firms does not switch the check off', async () => {
  const dir = tmp(), OWNERS = ['淨利（淨損）歸屬於母公司業主', '淨利（淨損）歸屬於共同控制下前手權益', '淨利（淨損）歸屬於非控制權益'], none = Object.fromEntries(OWNERS.map((c) => [c, '']));
  const spring = (firms, over = {}) => ({ 'twse:income:ci': async () => (await answers()({ id: '', group: 'income', form: 'ci' })).slice(0, firms)
    .map((r) => ({ ...r, 出表日期: '1160503', 年度: '116', 季別: '1', 營業收入: '1299575658.00', 營業成本: '0.00', '營業毛利（毛損）': '1299575658.00', ...over })) });
  try {
    await run({ outDir: dir, today: TODAY, load: answers() });
    assert.strictEqual((await run({ outDir: dir, today: '2027-05-03', load: answers({ override: spring(60, none) }) })).income.added, 60);
    await assert.rejects(run({ outDir: dir, today: '2027-05-10', load: answers({ override: spring(400, none) }) }), /2027Q1 netIncomeParent printed by 0 firms, at least 200 expected/);
    assert.strictEqual((await run({ outDir: dir, today: '2027-05-10', load: answers({ override: spring(400) }) })).income.added, 340);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: a refused statement does not cost the monthly report, and the unit of the monthly report is still checked', async () => {
  const dir = tmp(), december = async (ds) => (await answers()(ds)).map((r) => ({ ...r, 出表日期: '1160110', 資料年月: '11512' })), sets = { exchange: 'twse', group: 'monthly', form: null, id: '' };
  const renamed = async () => (await answers()({ id: '', group: 'income', form: 'ci' })).map(({ '營業利益（損失）': x, ...r }) => ({ ...r, 營業利益: x }));
  try {
    await run({ outDir: dir, today: TODAY, load: answers() });
    const file = (g) => fs.readFileSync(path.join(dir, g + '.json'), 'utf8'), before = file('income');
    const inTwd = async () => (await december(sets)).map((r) => ({ ...r, '累計營業收入-當月累計營收': '4765000000000' }));
    await assert.rejects(run({ outDir: dir, today: '2027-01-11', load: answers({ override: { 'twse:income:ci': renamed, 'twse:monthly': inTwd } }) }), /not written: monthly twse, income; kept: monthly tpex, balance, company[\s\S]*twse:monthly: other unit[\s\S]*required column missing/);
    assert.ok(!/2026-12"/.test(file('monthly')));
    await assert.rejects(run({ outDir: dir, today: '2027-01-11', load: answers({ override: { 'twse:income:ci': renamed, 'twse:monthly': () => december(sets) } }) }), /not written: income; kept: monthly twse, monthly tpex, balance, company/);
    assert.strictEqual(file('income'), before);
    assert.strictEqual(Object.values(JSON.parse(file('monthly')).companies).filter((c) => c['2026-12']).length, 1000);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: monthly revenue in another unit is refused; a table that stands still for weeks is named', async () => {
  const dir = tmp(), log = console.log, said = [];
  try {
    const inTwd = async (ds) => (ds.group === 'monthly' ? (await answers()(ds)).map((r) => ({ ...r, '累計營業收入-當月累計營收': '4765000000000' })) : answers()(ds));
    const never = tmp();
    await assert.rejects(run({ outDir: never, today: TODAY, load: inTwd }), /not written: monthly twse, monthly tpex, income; kept: balance, company\n {2}twse: monthly revenue unit check[\s\S]*tpex: monthly revenue unit check/, 'the very first run');
    assert.deepStrictEqual(fs.readdirSync(never).sort(), ['balance.json', 'company.json']); fs.rmSync(never, { recursive: true, force: true });
    console.log = (x) => said.push(x);
    await run({ outDir: dir, today: '2027-02-05', load: answers() });
    assert.ok(said.some((x) => /::warning::.*twse:income:ci.*2026-12-2/.test(x)), said.join());
    said.length = 0;
    await run({ outDir: tmp(), today: '2027-01-02', load: answers() });
    assert.deepStrictEqual(said, []);
  } finally { console.log = log; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: a table in another unit than its own stored state is refused, also with its partner and in an industry form', async () => {
  const dir = tmp(), forms = ['basi', 'fh', 'bd', 'ins', 'mim'], real = async (ds) => (ds.form && ds.form !== 'ci' && FX['twse:' + ds.group + ':' + ds.form] ? clone(FX['twse:' + ds.group + ':' + ds.form]) : (await answers()(ds)).filter((r) => r.公司代號 !== '1409')); // the fixture's firm of the form mim
  const thousand = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, /^(公司代號|SecuritiesCompanyCode|出表日期|Date|年度|Year|季別|Season|資料年月|產業別)$/.test(k) || !/^-?\d+(\.\d+)?$/.test(v) ? v : String(Number(v) * 1000)])));
  try {
    await run({ outDir: dir, today: TODAY, load: real });
    const before = snapshot(dir), big = (...ids) => run({ outDir: dir, today: TODAY, load: async (ds) => (ids.includes(ds.id) ? thousand(await real(ds)) : real(ds)) });
    for (const ex of ['twse', 'tpex']) {
      await assert.rejects(big(ex + ':income:ci', ex + ':monthly'), new RegExp(ex + ':monthly: other unit[\\s\\S]*' + ex + ':income:ci: other unit'));
      await assert.rejects(big(ex + ':balance:ci', ex + ':company'), new RegExp(ex + ':balance:ci: other unit[\\s\\S]*' + ex + ':company: other unit'));
    }
    let tried = 0;
    for (const f of forms) for (const g of ['income', 'balance']) if (FX['twse:' + g + ':' + f]) { tried++; await assert.rejects(big('twse:' + g + ':' + f), new RegExp('twse:' + g + ':' + f + ': other unit')); }
    assert.ok(tried >= 5, 'forms tried: ' + tried);
    assert.strictEqual(snapshot(dir), before);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('own unit: per month of the period, field by field from 100 firms on, a line that is no amount in thousands says nothing', () => {
  const ds = { exchange: 'twse', group: 'income', form: 'ci' }, held = (v, period = '2026Q3') => ({ companies: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [i + '.TW', { '2025Q4': { form: 'ci', v: { revenue: 1 } }, [period]: { form: 'ci', v }, '2026Q4': { form: 'fh', v: { revenue: 1 } } }])) });
  const now = (v, n = 100) => Array.from({ length: n }, (_, i) => ({ ticker: i + '.TW', period: '2027Q1', v })), off = (a, b, n) => T.ownUnit(held(a), ds, now(b, n)).length;
  assert.strictEqual(off({ revenue: 900 }, { revenue: 300 }), 0, 'three months of nine');
  assert.strictEqual(off({ revenue: 900 }, { revenue: 62 }), 0); assert.strictEqual(off({ revenue: 900 }, { revenue: 58 }), 1, 'below a fifth');
  assert.strictEqual(off({ revenue: 900 }, { revenue: 1490 }), 0); assert.strictEqual(off({ revenue: 900 }, { revenue: 1510 }), 1, 'above five times');
  assert.strictEqual(off({ revenue: 900, netIncome: -900 }, { revenue: 300, netIncome: 300000 }), 1, 'one column alone');
  assert.strictEqual(off({ revenue: 900 }, { revenue: 300000 }, 4), 0, 'four amounts say nothing'); assert.strictEqual(off({ revenue: 900 }, { revenue: 300000 }, 5), 1);
  const month = { exchange: 'twse', group: 'monthly', form: null }, store = { companies: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [i + '.TW', { '2026-12': { v: { revenue: 100, revenueYtd: 1200 } } }])) };
  assert.deepStrictEqual(T.ownUnit(store, month, Array.from({ length: 100 }, (_, i) => ({ ticker: i + '.TW', period: '2027-01', v: { revenue: 100, revenueYtd: 100 } }))), [], 'January after December');
});

test('the remark of a monthly report is kept: it is where a firm says that it restated its totals', async () => {
  const rows = clone(FX['twse:monthly']); rows[0].備註 = ' 重編去年營收 ';
  const r = parse('twse:monthly', rows).records[0], store = { companies: {} };
  assert.strictEqual(r.remark, '重編去年營收');
  for (const none of ['', '-']) { rows[0].備註 = none; assert.ok(!('remark' in parse('twse:monthly', rows).records[0]), none); }
  T.mergeRecords(store, [r], TODAY); assert.strictEqual(T.mergeRecords(store, [r], TODAY).unchanged, 1);
  assert.strictEqual(T.mergeRecords(store, [{ ...r, remark: 'x' }], '2026-12-23').revised, 1, 'another remark is another state');
  const dir = tmp(), log = console.log, said = [];
  try {
    console.log = (x) => said.push(x);
    await run({ outDir: dir, today: TODAY, load: answers({ override: { 'tpex:monthly': async () => (await answers()({ id: '', group: 'monthly', form: null })).map(({ 備註, ...x }) => x) } }) });
    assert.deepStrictEqual(said, ['::warning::[tw-openapi] tpex:monthly has no column of remarks any more']);
  } finally { console.log = log; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: the run ends by itself at its time limit, with the monthly report written', async () => {
  const dir = tmp(), asked = [];
  try {
    await run({ outDir: dir, today: TODAY, load: answers() });
    const load = async (ds) => { asked.push(ds.id); if (ds.id === 'tpex:monthly') return new Promise(() => {}); return (await answers()(ds)).map((r) => (ds.group === 'monthly' ? { ...r, 出表日期: '1160110', 資料年月: '11512' } : r)); };
    await assert.rejects(run({ outDir: dir, today: '2027-01-11', load, limitMs: 1500 }), /kept: monthly twse\n {2}tpex:monthly: time limit of the run/);
    assert.deepStrictEqual(asked, ['twse:monthly', 'tpex:monthly']);
    assert.match(fs.readFileSync(path.join(dir, 'monthly.json'), 'utf8'), /"2026-12"/);
    asked.length = 0;
    await assert.rejects(run({ outDir: dir, today: '2027-01-11', load: (ds) => { asked.push(ds.id); return new Promise(() => {}); }, limitMs: 50 }), /nothing written/);
    assert.deepStrictEqual(asked, ['twse:monthly'], 'nothing is asked once the time is up');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fetcher: a store that is gone or damaged is named and costs only its own group', async () => {
  const dir = tmp(), file = path.join(dir, 'balance.json'), kept = /not written: balance; kept: monthly twse, monthly tpex, income, company\n {2}balance: /;
  try {
    await run({ outDir: dir, today: TODAY, load: answers() });
    const good = JSON.parse(fs.readFileSync(file, 'utf8')), first = Object.keys(good.companies)[0];
    fs.rmSync(file);
    await assert.rejects(run({ outDir: dir, today: TODAY, load: answers() }), kept); assert.ok(!fs.existsSync(file), 'no fresh store in its place');
    for (const [name, change] of [['no v', (e) => { delete e.v; }], ['revisions null', (e) => { e.revisions = null; }], ['revision without v', (e) => { e.revisions = [{ form: 'ci' }]; }]]) {
      const bad = clone(good); change(bad.companies[first]['2026Q3']); const text = JSON.stringify(bad); fs.writeFileSync(file, text);
      await assert.rejects(run({ outDir: dir, today: TODAY, load: answers() }), kept, name); assert.strictEqual(fs.readFileSync(file, 'utf8'), text, name);
    }
    for (const text of ['{"companies":', '{}']) { fs.writeFileSync(file, text); await assert.rejects(run({ outDir: dir, today: TODAY, load: answers() }), kept); assert.strictEqual(fs.readFileSync(file, 'utf8'), text); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the program ends with 1 when something was refused, and with 0 when all was read', async () => {
  const dir = tmp(), raw = tmp(), go = () => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'fetch-tw-openapi.js'), '--raw', raw, '--out', dir, '--today', TODAY], { encoding: 'utf8', windowsHide: true });
  try {
    const none = go(); assert.strictEqual(none.status, 1); assert.match(none.stderr, /^::error::\[tw-openapi\] nothing written/);
    for (const ds of T.datasetList()) fs.writeFileSync(path.join(raw, ds.id.replace(/:/g, '_') + '.json'), JSON.stringify(await answers()(ds)));
    const all = go(); assert.strictEqual(all.status, 0, all.stderr);
  } finally { for (const d of [dir, raw]) fs.rmSync(d, { recursive: true, force: true }); }
});

test('the register may lose firms over the years without being refused', () => {
  const ds = { exchange: 'twse', form: null }, store = { companies: Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [i + '.TW', { current: { v: { sharesIssued: 1 } } }])) };
  const now = (n, printed) => Array.from({ length: n }, (_, i) => ({ ticker: i + '.TW', period: 'current', v: i < printed ? { sharesIssued: 1 } : {} }));
  assert.deepStrictEqual(T.blankFields(store, ds, now(850, 850), 0.9), []);
  assert.strictEqual(T.blankFields(store, ds, now(850, 764), 0.9).length, 1);
});

test('every stored file names agency, year and datasets in the form the licence asks for', () => {
  for (const g of ['income', 'balance', 'monthly', 'company']) {
    assert.match(T.attributionOf(g, '2026'), /^金融監督管理委員會證券期貨局 2026 .*此開放資料依政府資料開放授權條款 \(Open Government Data License\) 進行公眾釋出.*https:\/\/data\.gov\.tw\/license$/);
  }
  assert.match(T.attributionOf('income', '2026'), /上市公司綜合損益表\(一般業\)、.*上櫃公司綜合損益表\(異業\)/);
  assert.match(T.attributionOf('company', '2026'), /上市公司基本資料、上櫃公司基本資料/);
});

test('fetcher: a store from before gets the full naming with its next change', async () => {
  const dir = tmp();
  try {
    await run({ outDir: dir, today: TODAY, load: answers() });
    const f = path.join(dir, 'income.json'), old = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert.strictEqual(old.attribution, T.attributionOf('income', '2026'));
    old.attribution = 'Data: short'; fs.writeFileSync(f, T.serialiseStore(old));
    await run({ outDir: dir, today: '2026-12-23', load: answers() });
    assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).attribution, T.attributionOf('income', '2026'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Shadow store: nothing outside its own files may read it, so it cannot reach a board number.
test('guard: no other code reads the new store', () => {
  const allowed = new Set(['lib/tw-openapi.js', 'scripts/fetch-tw-openapi.js', 'scripts/tw-openapi-shadow-report.js', 'tests/tw-openapi.test.js',
    'lib/tw-official-view.js', 'scripts/write-tw-official-view.js', 'scripts/build-tw-half-year.js',
    // W17: income.json only, as the witness that a stored MOPS report was not corrected (closedQuarterKept); no number of it is shown.
    'lib/exchange-quarter-check.js', 'configs/exchange-quarter-policy.json',
    '.github/workflows/exchange-quarters.yml']); // the daily fetch, not a reader
  const hits = [];
  let scanned = 0;
  const walk = (rel) => {
    for (const d of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const p = rel ? rel + '/' + d.name : d.name;
      if (d.isDirectory()) { if (['src', 'lib', 'scripts', '.github', 'config', 'configs', 'workflows'].includes(rel ? p.split('/')[0] : d.name)) walk(p); continue; }
      if (!/\.(js|cjs|mjs|json|ya?ml|py|ps1)$/.test(d.name) || allowed.has(p)) continue;
      scanned++;
      if (/tw-openapi/.test(fs.readFileSync(path.join(ROOT, p), 'utf8'))) hits.push(p);
    }
  };
  walk('');
  assert.ok(scanned > 100, 'scanned only ' + scanned);
  assert.deepStrictEqual(hits, []);
});

// W17 step 2: Taiwan Stock Exchange runs MOPS and forbids downloads by program; no workflow may call it again.
const EXCHANGE_CALL = /node scripts\/fetch-exchange-quarters\.js([^\n]*)/g;
const callsMops = (yml) => [...yml.matchAll(EXCHANGE_CALL)].filter((m) => {
  const markets = /--market=(\S+)/.exec(m[1]);
  return !markets || markets[1].split(',').includes('tw');
}).length;

test('no workflow fetches Taiwan from MOPS; the open data is fetched and committed instead', () => {
  assert.strictEqual(callsMops('node scripts/fetch-exchange-quarters.js\n'), 1); // all markets by default
  assert.strictEqual(callsMops('node scripts/fetch-exchange-quarters.js --market=cn,tw\n'), 1);
  assert.strictEqual(callsMops('node scripts/fetch-exchange-quarters.js --market=cn,br --dry-run\n'), 0);
  const dir = path.join(ROOT, '.github', 'workflows');
  let calls = 0;
  for (const f of fs.readdirSync(dir)) {
    const yml = fs.readFileSync(path.join(dir, f), 'utf8');
    calls += [...yml.matchAll(EXCHANGE_CALL)].length;
    assert.strictEqual(callsMops(yml), 0, f);
  }
  assert.ok(calls >= 2, 'calls seen: ' + calls);
  const yml = fs.readFileSync(path.join(dir, 'exchange-quarters.yml'), 'utf8');
  assert.match(yml, /\n\s+node scripts\/fetch-tw-openapi\.js\n/);
  assert.match(yml, /git add [^\n]*external-data\/tw-openapi\//);
  // Neither China nor Brazil may fall out with Taiwan, on main and in a branch run.
  assert.deepStrictEqual([...yml.matchAll(EXCHANGE_CALL)].map((m) => m[1].trim()), ['--market=cn,br', '--market=cn,br --dry-run --force-cn']);
  // The Taiwan step runs after a red step before it, turns the run red itself, and writes into the real store on main only.
  const step = /\n {6}- name: Fetch Taiwan open data\n([\s\S]*?)(?=\n {6}(?:- |#)|$)/.exec(yml)[1];
  assert.match(step, /^ {8}if: \$\{\{ !cancelled\(\) \}\}$/m);
  assert.doesNotMatch(step, /continue-on-error|\|\| true/);
  // A server that hangs may only cost this step: the time limit of the job cancels the commit step too, and with it what China and Brazil delivered.
  const limit = (text) => Number(/^ +timeout-minutes: (\d+)/m.exec(text)[1]);
  assert.ok(limit(step) <= 15 && limit(step) < limit(yml) / 2);
  assert.ok(yml.indexOf('- name: Fetch Taiwan open data') < yml.indexOf('- name: Commit store + push'), 'read before the commit');
  assert.match(yml, /- name: Commit store \+ push\n {8}if: \$\{\{ !cancelled\(\) \}\}\n/);
  assert.match(step, /= "true" \]; then\n\s+node scripts\/fetch-tw-openapi\.js\n\s+else\n\s+cp -r external-data\/tw-openapi "\$RUNNER_TEMP\/tw-openapi"\n\s+node scripts\/fetch-tw-openapi\.js --out "\$RUNNER_TEMP\/tw-openapi"\n/);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); pass++; } catch (e) { fail++; console.log('FAIL ' + name + ': ' + e.message); }
  }
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
