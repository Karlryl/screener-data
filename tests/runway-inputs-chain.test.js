'use strict';
// meta.runwayInputs through the real steps between the vendor's answer and the SURVIVAL row: the real pullAll (offline
// fixture, fixed clock), then every later step that writes a stored packet. All amounts are made up.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { fixture } = require('./dl23-pull-fixture.js');
const { runwayInputs } = require('../lib/runway-inputs.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { evaluateLamps } = require('../src/scoring/lamps.js');
const { overviewMetric } = require('../src/scoring/overview.js');
const { scoreUniverse, produceRankings } = require('../src/scoring/score.js');
const formulas = require('../src/scoring/formulas/index.js');
const W = require('../scripts/write-findash-export.js');

const NOW = Date.parse('2026-12-29T02:17:00Z'), T = 'RUNW', D = '2025-12-31', OLD = '2024-12-31';
const flow = (date, freeCashFlow, more) => ({ date, operatingCashFlow: freeCashFlow, freeCashFlow, ...more });
const sheet = (date, cash, line, assets, more) => ({ date, cashAndCashEquivalents: cash, cashCashEquivalentsAndShortTermInvestments: line, currentAssets: assets, totalAssets: 2e9, ...more });
const profit = (date, more) => ({ date, netIncome: -90e6, operatingIncome: -95e6, ...more });
const answer = (o = {}) => ({ summary: { price: { currency: 'USD', regularMarketPrice: 10, marketCap: 5e9 }, summaryDetail: { marketCap: 5e9 },
  financialData: { financialCurrency: o.currency || 'USD' }, quoteType: { quoteType: 'EQUITY' }, assetProfile: { sector: 'Healthcare', industry: 'Biotechnology', country: 'United States' }, ...o.summary },
financials: o.income || [profit(OLD), profit(D)], 'cash-flow': o.flows || [flow(OLD, -300e6), flow(D, -400e6)],
'balance-sheet': o.sheets || [sheet(OLD, 100e6, 700e6, 800e6), sheet(D, 200e6, 900e6, 1000e6)], quarters: o.quarters || [{ date: '2026-09-30', netIncome: -20e6 }] });
/** One full pull; stored = packet already on disk. Returns the packet as written. */
async function pull(o = {}, stored = null, more = {}) {
  const seed = stored || { meta: { ticker: T }, annual: {}, timeseries: {}, metrics: {} };
  const f = fixture({ now: NOW, snapshots: [seed], manual: [T], providersByTicker: { [T]: answer(o) }, ...more });
  for (const k of [...f.files.keys()]) if (k.includes('fundamentals-cache')) {
    if (!more.cached) f.files.delete(k);
    else f.files.set(k, Buffer.from(JSON.stringify({ ...JSON.parse(f.files.get(k)), cachedAt: new Date(NOW).toISOString() })));
  }
  if (!stored) for (const k of [...f.files.keys()]) if (k.endsWith(path.join('snapshots', T + '.json'))) f.files.delete(k);
  await f.run();
  return { packet: f.stored(T), f };
}
const read = packet => {
  const s = prepareSnapshot(structuredClone(packet)), l = evaluateLamps(s), m = overviewMetric(s, { specialTrack: 'biotech' });
  const rows = produceRankings(scoreUniverse([s], formulas)).survival;
  assert.equal(rows.length, 1, 'the firm stands on SURVIVAL');
  const row = W.mapSurvivalRow(rows[0], 0), errs = [];
  W.validateSurvivalRow(row, T, errs); assert.deepEqual(errs, []);
  assert.deepEqual([row.runwayQuarters, row.runwayBasis, row.lamps.includes('shortRunway')], [m.value, m.runwayBasis, l.flags.shortRunway === true]);
  return [row.runwayQuarters, row.lamps.includes('shortRunway') ? 'lit' : row.lampsUnjudged ? 'open' : 'dark'];
};
const OPEN = [null, 'open'], reasonOf = p => p.meta.runwayInputs.reason;

test('a complete answer gives the figure of the newest report, whatever the currency', async () => {
  const { packet } = await pull();
  assert.deepEqual(packet.meta.runwayInputs, { end: D, currency: 'USD', cash: 200e6, liquidFunds: 900e6, freeCashFlow: -400e6 });
  assert.deepEqual(read(packet), [9, 'dark']);
  assert.deepEqual(read((await pull({ sheets: [sheet(D, 200e6, 300e6, 400e6)] })).packet), [3, 'lit']);
  // Exactly eight quarters is not short, and the currency factor never touches the amounts.
  const fxRates = { fetchedAt: '2026-12-28T00:00:00Z', rates: { XDL: 0.0061965934 }, currencyMeta: { XDL: { lastSuccessAt: '2026-12-28T00:00:00Z' } }, failed: [] };
  const eight = (await pull({ currency: 'XDL', sheets: [sheet(D, 200e6, 800e6, 802e6)] }, null, { fxRates })).packet;
  assert.equal(eight.annual.annualBalance[0].totalCash, 200e6 * 0.0061965934);
  assert.deepEqual([eight.meta.runwayInputs.liquidFunds, eight.meta.runwayInputs.currency, ...read(eight)], [800e6, 'XDL', 8, 'dark']);
  assert.deepEqual(read((await pull({ flows: [flow(D, 5e6)] })).packet), [9999, 'dark']);
  // Without an outflow nothing unusable in the balance or the income statement takes the 9999 away.
  for (const o of [{ sheets: [sheet(D, 200e6, 100e6, 50e6)] }, { sheets: [sheet(OLD, 200e6, 900e6, 1000e6), sheet(null, 1, 2, 3)] }, { income: [profit(OLD), profit(D), profit('2026-06-30')] }]) {
    const s = (await pull({ flows: [flow(OLD, -300e6), flow(D, 5e6)], ...o })).packet;
    assert.deepEqual([s.meta.runwayInputs, evaluateLamps(prepareSnapshot(s)).unjudged], [{ end: D, currency: 'USD', freeCashFlow: 5e6 }, []]);
  }
  // The vendor's library hands over seconds or, after its schema check, Date objects; the other tests write the same days as text.
  // Date objects go through the exported mapper, because the fixture replaces the clock and with it the Date class.
  const { _isoDay } = require('../pull-yahoo.js'), rows = {  income: [profit(OLD), profit(D)], flows: [flow(OLD, -300e6), flow(D, -400e6)], sheets: [sheet(OLD, 100e6, 700e6, 800e6), sheet(D, 200e6, 900e6, 1000e6)] };
  const shaped = f => Object.fromEntries(Object.entries(rows).map(([k, list]) => [k, list.map(r => ({ ...r, date: f(r.date) }))]));
  assert.deepEqual((await pull(shaped(d => Date.parse(d) / 1000))).packet.meta.runwayInputs, packet.meta.runwayInputs);
  const d = shaped(x => new Date(x + 'T00:00:00.000Z'));
  assert.deepEqual(runwayInputs({ cashFlow: d.flows, balance: d.sheets, income: d.income, currency: 'USD', asOf: new Date(NOW) },
    { value: (row, ...keys) => { for (const k of keys) if (row[k] != null) return row[k]; return null; }, day: _isoDay }), packet.meta.runwayInputs);
  // The export check ties the money basis to a finite figure, in both directions.
  const row = W.mapSurvivalRow(produceRankings(scoreUniverse([prepareSnapshot(packet)], formulas)).survival[0], 0);
  for (const bad of [{ runwayBasis: null }, { runwayQuarters: null }, { runwayQuarters: 9999 }, { runwayBasis: 'cash-only' }]) { const e = []; W.validateSurvivalRow({ ...row, ...bad }, T, e); assert.equal(e.length, 1, JSON.stringify(bad)); }
});

test('reload history: a stored older value never replaces an unusable new one (first fault of the third review)', async () => {
  const before = (await pull({ sheets: [sheet(D, 200e6, 205e6, 210e6)] })).packet;
  assert.deepEqual(read(before), [2.05, 'lit']);
  for (const [sheets, reason] of [[[sheet(D, 200e6, '800000000', 210e6)], 'unusable-amount'], [[sheet(D, 200e6, undefined, 210e6)], 'no-combined-line'],
    [[sheet(D, 200e6, 200e6, 210e6, { cashAndShortTermInvestments: 900e6 })], 'contradiction']]) {
    const { packet } = await pull({ sheets }, before);
    assert.ok(packet.meta.reloadHistoryRetained.some(x => x.field === 'annualBalance' && x.end === D), 'the real refill ran on this row');
    assert.deepEqual([reasonOf(packet), read(packet)], [reason, OPEN]);
  }
});

test('period join: a newer report or an undated row that the join drops leaves no older figure (second fault)', async () => {
  // Two income answers, each with the operating result of one year only: the real merge joins them by date.
  const day = x => ({ raw: Date.parse(x) / 1000 });
  const qs = { incomeStatementHistory: { incomeStatementHistory: [{ endDate: day(D), totalRevenue: { raw: 1e6 }, netIncome: { raw: -9e7 }, operatingIncome: { raw: -95e6 } }, { endDate: day(OLD), totalRevenue: { raw: 1e6 }, netIncome: { raw: -9e7 } }] } };
  const income = [profit(OLD, { totalRevenue: 1e6 }), { date: D, totalRevenue: 1e6, netIncome: -9e7 }];
  const good = sheet(D, 200e6, 300e6, 400e6);
  const newer = '2026-06-30';
  for (const [o, reason] of [
    [{ sheets: [good, sheet(newer, 200e6, 900e6, 1000e6)] }, 'different-reports'],
    [{ sheets: [good, sheet(null, 200e6, 900e6, 1000e6)] }, 'unusable-date'], [{ sheets: [good, sheet('soon', 200e6, 900e6, 1000e6)] }, 'unusable-date'],
    [{ sheets: [good], flows: [flow(D, -400e6), flow('soon', -800e6)] }, 'unusable-date'], [{ sheets: [good], flows: [flow(D, -400e6), flow(newer, -800e6)] }, 'different-reports']]) {
    const { packet } = await pull({ summary: qs, income, ...o });
    assert.deepEqual(packet.annual.annualBalanceEnds, [D, OLD], 'the real join ran: only income dates are left');
    assert.deepEqual([reasonOf(packet), packet.meta.runwayInputs.liquidFunds], [reason, undefined]);
    assert.deepEqual([overviewMetric(prepareSnapshot(packet), { specialTrack: 'biotech' }).value, evaluateLamps(prepareSnapshot(packet)).unjudged], [null, ['shortRunway']]);
  }
});

test('a newer balance without cash or with a negative part is not skipped (third fault), nor is a newer report that arrives empty', async () => {
  const old = [flow(OLD, -400e6)], older = sheet(OLD, 200e6, 300e6, 400e6);
  for (const [o, reason] of [
    [{ sheets: [sheet(OLD, 1, 2, 3), { date: D, currentAssets: -10e6 }] }, 'no-combined-line'], [{ sheets: [sheet(D, 200e6, 900e6, -10e6)] }, 'unusable-amount'],
    [{ flows: old, sheets: [older] }, 'newer-report-exists'],                               // only the income statement shows the newer year
    [{ flows: old, sheets: [older], income: [profit(OLD)] }, 'report-too-old'],             // nothing in the answer shows it
    [{ flows: old, sheets: [older], income: [profit(OLD)], summary: { balanceSheetHistory: { balanceSheetStatements: [{ endDate: { raw: Date.parse(D) / 1000 } }] } } }, 'newer-report-exists'],
    [{ flows: [flow(OLD, -300e6), { date: D }] }, 'no-usable-cash-flow'], [{ sheets: [] }, 'no-balance'], [{ income: [] }, 'no-income-statement']]) {
    const { packet } = await pull(o);
    assert.equal(reasonOf(packet), reason);
    assert.deepEqual([read(packet)[0], evaluateLamps(prepareSnapshot(packet)).unjudged], [null, ['shortRunway']], reason);
  }
  // The stored packet alone shows a newer year than today's thinner answer.
  const stored = (await pull()).packet;
  const { packet } = await pull({ flows: [flow('2025-06-30', -400e6)], sheets: [sheet('2025-06-30', 1e6, 2e6, 3e6)], income: [profit('2025-06-30')] }, stored);
  assert.equal(reasonOf(packet), 'newer-report-exists');
});

test('the field stays with its packet: price-only, a refused reload and a cached answer', async () => {
  const { packet } = await pull(), want = structuredClone(packet.meta.runwayInputs);
  const young = fixture({ now: NOW + 86400000, snapshots: [packet], quotePrice: 11, providersByTicker: { [T]: answer({ sheets: [sheet(D, 1, 2, 3)] }) } });
  await young.run();
  assert.ok(!young.calls.some(c => c[1].includes('/')), 'price-only');
  assert.deepEqual(young.stored(T).meta.runwayInputs, want);
  // A full pull whose newest year is gone is refused by the period guard: the old packet and its field stay together.
  const cut = structuredClone(packet);
  cut.annual.annualRev = [{ value: 5e6 }]; cut.annual.annualRevEnds = [D];
  const thin = fixture({ now: NOW + 40 * 86400000, snapshots: [cut], providersByTicker: { [T]: answer({ income: [profit(OLD, { totalRevenue: 4e6 })], flows: [flow(OLD, -9e6)], sheets: [sheet(OLD, 1, 2, 3)] }) } });
  await thin.run();
  assert.match(thin.stored(T).meta.fundamentalsRetainedReason, /./);
  assert.deepEqual(thin.stored(T).meta.runwayInputs, want);
  // A cached answer was judged on another day: the new packet has no field and reads as a packet from before it.
  const cached = await pull({}, packet, { cached: true });
  assert.ok(!cached.f.calls.some(c => c[1].includes('/')), 'answered from the cache');
  assert.equal(Object.hasOwn(cached.packet.meta, 'runwayInputs'), false);
  assert.equal(evaluateLamps(prepareSnapshot(cached.packet)).flags.shortRunway, null);
});

test('every later step that writes a packet carries the field unchanged', async t => {
  const { packet, f } = await pull();
  // The rows the reader compares the field with (sign, markers) must not move under it either.
  const state = s => JSON.stringify([s.meta.runwayInputs, ...['annualFCF', 'annualBalance', 'annualFCFEnds', 'annualBalanceEnds', 'annualRevEnds', 'annualNetIncomeEnds'].map(k => s.annual[k])]);
  const want = state(packet), keep = (s, name) => assert.equal(state(s), want, name);
  assert.ok(packet.meta.runwayInputs.liquidFunds > 0 && packet.annual.annualFCF.length > 0 && packet.annual.annualBalance.length > 0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runway-inputs-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sub = n => { const d = path.join(dir, n); fs.mkdirSync(d); return d; }, put = (d, s) => fs.writeFileSync(path.join(d, T + '.json'), JSON.stringify(s)), get = d => JSON.parse(fs.readFileSync(path.join(d, T + '.json'), 'utf8'));
  const quiet = fn => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };
  const Y = require('../pull-yahoo.js');
  const incoming = sub('incoming'), store = sub('store'); put(incoming, packet);
  Y.mergeSmallcapSnapshots(incoming, store); keep(get(store), 'small-cap merge, new firm');
  const old = structuredClone(packet); delete old.meta.runwayInputs; put(store, old);
  Y.mergeSmallcapSnapshots(incoming, store); keep(get(store), 'small-cap merge replaces the packet as a whole');
  put(incoming, { meta: { ticker: T }, marketCap: { value: null, missing: true, asOf: '2026-12-29T00:00:00Z', source: 'x' } });
  Y.mergeSmallcapSnapshots(incoming, store); keep(get(store), 'small-cap merge, missing market cap');
  // The nightly merge of the shard packets, as its own process like in the workflow.
  const wl = path.join(dir, 'watchlist.json'), nav = path.join(dir, 'nav.json'), into = path.join(dir, 'merged');
  fs.writeFileSync(wl, JSON.stringify({ stocks: [{ ticker: T, name: 'Runway Test' }] })); fs.writeFileSync(nav, '[]'); put(store, packet);
  const empty = path.join(dir, 'register.json'); fs.writeFileSync(empty, JSON.stringify({ eintraege: [] })); // never the live registers
  const merge = require('node:child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'filter-snapshot-merge.js'), '--eingang', store, '--ziel', into, '--watchlist', wl, '--nav-register', nav, '--quarantaene', empty, '--identitaets-register', empty], { encoding: 'utf8' });
  assert.equal(merge.status, 0, String(merge.stderr).slice(-400)); keep(get(into), 'nightly merge');
  const sec = structuredClone(packet);
  require('../scripts/opinc-source-migrate.js').migrateSnapshot(sec, { annualRev: [1e6, 1e6], annualOpInc: [-9e7, -9e7] }); keep(sec, 'operating income source');
  require('../scripts/fcf-ttm-overlay.js').applyChoice(sec, { value: -12, source: 'sec-ttm', suppressed: false, reason: null, periodEnd: D }, '2026-12-29'); keep(sec, 'cash flow margin overlay');
  quiet(() => require('../lib/mcap-class-sum.js').writeFirm({ [T]: sec }, { classes: [{ ticker: T, class: 'A', shares: 1e8, asOf: '2026-09-30' }] }, { value: null, reason: 'x', date: '2026-12-28', legs: [] }, '2026-12-28T00:00:00Z')); keep(sec, 'market cap of share classes');
  const deep = path.join(dir, 'sec.json'); fs.writeFileSync(deep, JSON.stringify({ [T]: { annualOpInc: [-9e7, -8e7], annualRev: [1e6, 1e6], endDates: [D, OLD] } }));
  quiet(() => require('../src/scoring/run-screener.js').mergeSecIntoUniverse([sec], [deep])); keep(sec, 'filed annual series at scoring time');
  keep(prepareSnapshot(sec), 'hand tables at reading time');
  keep(prepareSnapshot(sec, { atPull: true }), 'hand tables at the pull');
  assert.deepEqual(read(f.stored(T)), [9, 'dark']);
});

test('one writer and one reader: no other code names the field', () => {
  const root = path.join(__dirname, '..'), hits = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name.startsWith('_scratch') || /^(tests|docs|snapshots|board-history|prices|external-data|outputs)/.test(path.relative(root, path.join(d, e.name)))) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|mjs|cjs|py|ya?ml)$/.test(e.name)) {
        const n = fs.readFileSync(p, 'utf8').split('\n').filter(l => /runwayInputs/.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l));
        if (n.length) hits.push([path.relative(root, p).replace(/\\/g, '/'), n.length]);
      }
    }
  })(root);
  // lib/runway-inputs.js: function, read, export. pull-yahoo.js: import and the one assignment.
  assert.deepEqual(hits.sort(), [['lib/runway-inputs.js', 3], ['pull-yahoo.js', 2]]);
  const pull = fs.readFileSync(path.join(root, 'pull-yahoo.js'), 'utf8');
  assert.equal(pull.match(/meta\.runwayInputs\b/g).length, 1);
  // The calculation stays in the sealed snapshot.js: it is the only user of the reader.
  const users = fs.readdirSync(path.join(root, 'src', 'scoring')).filter(f => f.endsWith('.js') && fs.readFileSync(path.join(root, 'src', 'scoring', f), 'utf8').includes('readRunwayInputs'));
  assert.deepEqual(users, ['snapshot.js']);
});
