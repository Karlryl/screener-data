'use strict';
// 28.12.2026 (second blind review of #302): the whole way of the runway, from the vendor's answer to the checked export row,
// against an oracle that is written from the rule alone: whole vendor amounts, BigInt, cross-multiplied, no code shared
// with the calculation. All amounts are made up, no file of the daily run is read.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const pull = require('../pull-yahoo.js');
const { pinFx, PINNED_RATES } = require('./fixtures/fx/pin-fx.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { scoreUniverse, produceRankings } = require('../src/scoring/score.js');
const formulas = require('../src/scoring/formulas/index.js');
const W = require('../scripts/write-findash-export.js');
pinFx();
// The real mappers, which the pull does not export: the same file, compiled once more with two extra exports.
const file = path.join(__dirname, '../pull-yahoo.js'), copy = new Module(file, module);
copy.filename = file; copy.paths = Module._nodeModulePaths(path.dirname(file));
copy._compile(fs.readFileSync(file, 'utf8') + '\nmodule.exports = { mapFTSToBalance, mapFTSToAnnual };', file);
const { mapFTSToBalance, mapFTSToAnnual } = copy.exports;

const LINE = 'cashCashEquivalentsAndShortTermInvestments';
const bs = (date, [cash, line, assets, receivables]) => ({ date, ...(cash === undefined ? {} : { cashAndCashEquivalents: cash }), ...(line === undefined ? {} : { [LINE]: line }),
  ...(assets === undefined ? {} : { currentAssets: assets }), ...(receivables === undefined ? {} : { accountsReceivable: receivables }), totalAssets: 9e15 });
/** Vendor answer (newest first) -> the runway fields of the exported SURVIVAL row, checked by the export's own validator. */
function chain(states) {
  const snaps = states.map(({ balances, flows, currency }, i) => {
    const annual = mapFTSToAnnual([], flows.map(f => ({ date: f.date, ...(f.fcf === undefined ? {} : { freeCashFlow: f.fcf }) })).reverse(), {});
    const s = { meta: { ticker: 'CHAIN' + i, name: 'Chain ' + i, sector: 'Healthcare', industry: 'Biotechnology', reportingCurrency: currency, currency, tradingCurrency: currency },
      metrics: {}, timeseries: {}, annual: { annualRev: [], annualFCF: annual.annualFCF, annualFCFEnds: annual.annualFCFEnds,
        annualBalance: mapFTSToBalance(balances.map(b => bs(b.date, b.parts)).reverse()), annualBalanceEnds: balances.map(b => pull._isoDay(b.date)) } };
    s.annual.annualBalanceEnds.length = s.annual.annualBalance.length;   // the pull aligns the dates with the stored rows
    return prepareSnapshot(JSON.parse(JSON.stringify(pull._convertSnapshotToUSD(s))));   // stored and read back
  });
  const out = new Map(produceRankings(scoreUniverse(snaps, formulas)).survival.map((r, i) => {
    const row = W.mapSurvivalRow(r, i), errors = [];
    W.validateSurvivalRow(row, 'row', errors);
    assert.deepEqual(errors.filter(e => /runway|lamp/i.test(e)), [], JSON.stringify(states[Number(row.ticker.slice(5))]));
    return [row.ticker, { quarters: row.runwayQuarters === null ? null : row.runwayQuarters === 9999 ? 'none' : Math.round(row.runwayQuarters),
      basis: row.runwayBasis, lamp: row.lamps.includes('shortRunway'), open: (row.lampsUnjudged || []).includes('shortRunway') }];
  }));
  return states.map((s, i) => { const r = out.get('CHAIN' + i); assert.ok(r, 'no SURVIVAL row for ' + JSON.stringify(s)); return r; });
}

const day = d => (d === undefined || Number.isNaN(Date.parse(d)) ? null : Date.parse(d) / 864e5);
/** The rule in whole vendor amounts. b = outflow of a year, so x lasts 4x/b quarters; b = null: nothing is known. */
function oracle({ balances, flows }) {
  const OPEN = { quarters: null, basis: 'unproven', lamp: false, open: true };
  const bad = x => x !== undefined && x !== null && !Number.isSafeInteger(x), big = x => (x === undefined || x === null ? null : BigInt(x));
  const flow = flows.find(f => f.fcf !== undefined && f.fcf !== null);
  if (!flow) return { quarters: null, basis: null, lamp: false, open: false };
  if (bad(flow.fcf)) return OPEN;
  const held = ([c, l]) => c ?? l;   // the vendor's line stands in for a missing cash
  const at = balances.findIndex(x => held(x.parts) !== undefined && !bad(held(x.parts))), passed = at < 0 ? balances : balances.slice(0, at);
  if (flow.fcf >= 0) return { quarters: at < 0 ? null : 'none', basis: null, lamp: false, open: false };
  const b = BigInt(-flow.fcf);
  const read = ({ parts }) => {
    if (parts.some(bad)) return {};
    let [c, l, a, r] = parts.map(big); if (c === null) c = l; r = r ?? 0n;
    if (c === null || c < 0n || r < 0n || (l !== null && l < c) || (a !== null && (a < 0n || (l ?? c) + r > a))) return {};
    const print = x => (8n * x + b) / (2n * b), short = x => 4n * x < 8n * b;
    if (l !== null) return { quarters: Number(print(l)), basis: 'cash-and-short-term-investments', short: short(l) };
    const top = a === null ? null : a - r;
    return { ...(top !== null && print(c) === print(top) ? { quarters: Number(print(c)), basis: 'cash-only' } : {}), short: !short(c) ? false : top !== null && short(top) ? true : undefined };
  };
  if (passed.some(x => x.parts.some(bad))) return OPEN;   // an older balance must not stand in for an unusable newer one
  if (at < 0) return { ...OPEN, basis: null };
  const own = read(balances[at]), days = [day(balances[at].date), day(flow.date)];
  if (days.includes(null)) return OPEN;
  let short = own.short;
  if (Math.abs(days[0] - days[1]) > 7) {
    const other = balances.find(x => day(x.date) !== null && Math.abs(day(x.date) - days[1]) <= 7);
    if (!other || read(other).short !== short) short = undefined;
  }
  return { quarters: own.quarters ?? null, basis: own.basis ?? 'unproven', lamp: short === true, open: short === undefined };
}
function compare(states) {
  const got = [];
  for (let i = 0; i < states.length; i += 2000) got.push(...chain(states.slice(i, i + 2000)));
  const seen = {};
  states.forEach((s, i) => {
    const want = oracle(s); assert.deepEqual(got[i], want, JSON.stringify(s, (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v)));
    const k = [want.basis ?? '', want.quarters === null ? '-' : 'figure', want.lamp ? 'lit' : want.open ? 'open' : 'off'].join(' '); seen[k] = (seen[k] || 0) + 1;
  });
  return seen;
}
// 400 a year is 100 a quarter: 800 is the limit of the lamp, 150 the edge between "1" and "2" quarters.
const CASH = [undefined, -50, 0, 150, 200, 799, 800, 900, NaN], FUNDS = [undefined, -50, 0, 100, 150, 800, 900, '800', Infinity];
const ASSETS = [undefined, -100, 0, 150, 155, 802, 1000, 1400, NaN], RECEIVABLES = [undefined, -5, 0, 2, 5, 200, 600, NaN];
const scaled = (parts, unit) => parts.map(x => (typeof x === 'number' && Number.isFinite(x) ? x * unit : x));
const D = '2025-12-31', UNITS = { USD: 1e6, JPY: 1234567, KRW: 1e9 };

test('one balance: every combination of the four amounts under three currencies equals the oracle', () => {
  const states = [];
  for (const [currency, unit] of Object.entries(UNITS)) for (const c of CASH) for (const l of FUNDS) for (const a of ASSETS) for (const r of RECEIVABLES)
    states.push({ balances: [{ date: D, parts: scaled([c, l, a, r], unit) }], flows: [{ date: D, fcf: -400 * unit }], currency });
  assert.equal(states.length, 3 * 9 * 9 * 9 * 8);
  const seen = compare(states);
  for (const k of ['unproven - open', 'unproven - lit', 'unproven - off', 'cash-only figure lit', 'cash-only figure off', 'cash-and-short-term-investments figure lit', 'cash-and-short-term-investments figure off', ' - open'])
    assert.ok(seen[k] > 0, k + ' never reached: ' + JSON.stringify(seen));
});

test('at the limits: growing receivables beside an upper bound of exactly eight quarters or exactly cash, under every pinned rate', () => {
  const states = [];
  for (const currency of Object.keys(PINNED_RATES).filter(c => /^[A-Z]{3}$/.test(c))) for (let i = 1; i < 400; i += 7)
    for (const [cash, top] of [[200, 800], [200, 799], [150, 150], [149, 150], [800, 800], [150, 249]])
      states.push({ balances: [{ date: D, parts: scaled([cash, undefined, top + i, i], 1e6) }], flows: [{ date: D, fcf: -400e6 }], currency });
  assert.ok(states.length > 5000);
  compare(states);
});

test('two balances and two cash flow years: dates together, apart, missing and unreadable equal the oracle', () => {
  const parts = [[undefined, undefined, 500], [200, undefined, 210], [200, undefined, 1000, 100], [900, undefined, 1000], [100, 300, 400], [100, 900, 1000], [200, 100, 210], [NaN, undefined, 210], [200, undefined, 100]];
  const dates = [['2026-06-30', '2025-06-30'], ['2025-12-31', '2024-12-31'], ['2026-06-24', '2025-07-07'], [undefined, '2025-06-30'], ['soon', '2025-06-30'], ['2026-06-30', 'soon']];
  const flows = [[-400], [undefined, -400], [NaN, -400], ['x', 100], [100], [0, -400], [undefined, undefined]], ends = [['2026-06-30', '2025-06-30'], ['2025-06-30', '2024-06-30'], ['soon', '2025-06-30']];
  const states = [];
  for (const p of parts) for (const q of parts) for (const d of dates) for (const f of flows) for (const e of ends)
    states.push({ balances: [{ date: d[0], parts: scaled(p, 1e6) }, { date: d[1], parts: scaled(q, 1e6) }], flows: f.map((x, i) => ({ date: e[i], fcf: typeof x === 'number' ? x * 1e6 : x })), currency: 'JPY' });
  assert.equal(states.length, 9 * 9 * 6 * 7 * 3);
  compare(states);
});

test('no named currency, a failed conversion and statements withheld for a doubtful currency: neither figure nor verdict', () => {
  const { overviewMetric } = require('../src/scoring/overview.js'), { evaluateLamps } = require('../src/scoring/lamps.js');
  const annual = { annualFCF: [{ value: -400 }], annualFCFEnds: [D], annualBalance: [{ totalCash: 200, currentAssets: 210 }], annualBalanceEnds: [D] };
  const read = (meta, a = annual) => { const s = { ...(meta ? { meta } : {}), annual: a }, m = overviewMetric(s, { specialTrack: 'biotech' }); return [m.value, m.runwayBasis, evaluateLamps(s).flags.shortRunway, evaluateLamps(s).unjudged]; };
  assert.deepEqual(read({ reportingCurrency: 'USD' }), [2, 'cash-only', true, []]);
  for (const meta of [undefined, {}, { reportingCurrency: null }, { reportingCurrency: 'USD', fxConversionFailed: true }, { reportingCurrency: 'USD', _reportingCcyHandTableConflict: 'vendor names another currency' }])
    assert.deepEqual(read(meta), [null, 'unproven', null, ['shortRunway']], JSON.stringify(meta));
  assert.deepEqual(read({ reportingCurrency: 'USD', _reportingCcyHandTableConflict: 'x' }, { annualFCF: [null], annualBalance: [null] }), [null, 'unproven', null, ['shortRunway']]);
});

test('older vendor answer (balanceSheetHistory): an unusable or contradictory line leaves the same trace', () => {
  const row = b => pull.mapYahooToCanonical({ balanceSheetHistory: { balanceSheetStatements: [{ endDate: new Date(D), totalAssets: 1000, ...b }] } }, { ticker: 'QS' }, D).annual.annualBalance[0];
  assert.equal(Object.hasOwn(row({ cash: 200 }), 'liquidFunds'), false);
  assert.equal(Object.hasOwn(row({ cash: 200, cashAndShortTermInvestments: 300 }), 'liquidFunds'), false);
  for (const b of [{ cash: 200, cashAndShortTermInvestments: 100 }, { cash: 200, cashAndShortTermInvestments: NaN }, { cash: '200' }]) assert.equal(row(b).liquidFunds, null, JSON.stringify(b));
});
