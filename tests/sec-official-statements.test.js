'use strict';
// tests/sec-official-statements.test.js: official statement series from SEC companyfacts (W17 step 4/4a, shadow). The fixtures
// are cut from real companyfacts; the printed figures they are held against stand in docs/w17/s4-sec.md.
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
const { officialStatements, judgeRevenue } = require('../lib/sec-official-statements.js');
const DAY = '2026-12-19';
const real = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-official-statements', name + '.json'), 'utf8'));
const EX = 'RevenueFromContractWithCustomerExcludingAssessedTax', IN = 'RevenueFromContractWithCustomerIncludingAssessedTax';
const OCF = 'NetCashProvidedByUsedInOperatingActivities', CAPEX = 'PaymentsToAcquirePropertyPlantAndEquipment';
const mio = (c) => (c.value === null ? c.reason : Math.round(c.value / 1e5) / 10);
const row = (o, end) => o.quarters.find((q) => q.end === end);

// A made-up firm with calendar quarters; each filing carries its own comparison period, as real ones do.
const f = (start, end, val, filed, accn, form = '10-Q') => ({ start, end, val, filed, accn, form });
const firm = (gaap, unit = 'USD') => ({ cik: 1, entityName: 'Test', facts: { 'us-gaap': Object.fromEntries(Object.entries(gaap).map(([c, rows]) => [c, { units: { [unit]: rows } }])) } });
const YEAR = (scale = 1, priorRestated = 1) => [ // 2024 and 2025: nine months in the 10-Q, the year in the 10-K
  f('2024-01-01', '2024-03-31', 90e6 * scale, '2024-05-02', 'q124'), f('2024-01-01', '2024-09-30', 280e6 * scale, '2024-11-04', 'q324'), f('2024-01-01', '2024-12-31', 380e6 * scale, '2025-02-20', 'k24', '10-K'),
  f('2025-01-01', '2025-03-31', 100e6 * scale, '2025-05-02', 'q125'), f('2024-01-01', '2024-09-30', 280e6 * scale, '2025-11-04', 'q325'), f('2025-01-01', '2025-09-30', 310e6 * scale, '2025-11-04', 'q325'),
  f('2025-01-01', '2025-12-31', 420e6 * scale, '2026-02-20', 'k25', '10-K'), f('2024-01-01', '2024-12-31', 380e6 * scale * priorRestated, '2026-02-20', 'k25', '10-K')];

test('Apple, real: the fourth quarter is the year minus nine months, with its sources, and free cash flow from the same filings', () => {
  const o = officialStatements(real('aapl'), { asOf: DAY, sic: 3571 }), q = o.quarters[0];
  assert.deepEqual([o.status, o.currency, o.newest.end, o.newest.form], ['ok', 'USD', '2026-09-26', '10-K']);
  assert.deepEqual([mio(q.revenue), mio(q.grossProfit), mio(q.operatingIncome), mio(q.netIncome)], [114477, 54820, 35631, 30711]);
  assert.deepEqual([q.revenue.derivation, q.revenue.start, q.revenue.end, q.revenue.proof, q.revenue.concept, q.revenue.unit], ['year-minus-9M', '2026-06-28', '2026-09-26', 'gross-profit', EX, 'USD']);
  assert.deepEqual(q.revenue.parts.map((p) => [p.end, p.val / 1e6, p.accn]), [['2026-09-26', 478834, '0000320193-26-000026'], ['2026-06-27', 364357, '0000320193-26-000020']]);
  assert.deepEqual([mio(q.operatingCashFlow), mio(q.capex), mio(q.freeCashFlow)], [28101, 2242, 25859]);
  assert.deepEqual(q.freeCashFlow.pairs, ['0000320193-26-000026', '0000320193-26-000020'], 'one filing per cumulative state');
  assert.equal(q.dilutedShares.reason, 'fourth-quarter-average-not-reported', 'an average is never subtracted');
  const june = row(o, '2026-06-27');
  assert.deepEqual([june.dilutedShares.derivation, june.dilutedShares.unit], ['reported-3M', 'shares']);
});

test('Apple, real: twelve months, growth and margins from the quarters', () => {
  const d = officialStatements(real('aapl'), { asOf: DAY }).derived;
  assert.deepEqual([mio(d.ttm.revenue), mio(d.ttm.netIncome), mio(d.ttm.freeCashFlow), mio(d.ttm.ebitda)], [478834, 132175, 136056, 171486]);
  assert.equal(d.growthYoY.value.toFixed(2), '11.72');
  assert.equal(d.growthYoY.priorEnd, '2025-09-27');
  assert.equal(d.margins.gross.value.toFixed(2), '48.79');
});

test('data day: a filing counts from the first trading day after its filing day, not before', () => {
  const at = (asOf) => officialStatements(real('aapl'), { asOf }).newest.end;
  assert.deepEqual([at('2026-11-03'), at('2026-11-04')], ['2026-06-27', '2026-09-26']); // 10-K filed Tuesday 03.11.2026
  assert.throws(() => officialStatements(real('aapl'), {}), /data day/);
  assert.throws(() => officialStatements(real('aapl'), { asOf: 'yesterday' }), /data day/);
});

test('Benchmark Electronics, real: contract revenue (834.1) above the sales line (810.9): the sum of the filing decides, not size or order', () => {
  const r = officialStatements(real('bhe'), { asOf: DAY, sic: 3672 }).quarters[0].revenue;
  assert.deepEqual([mio(r), r.concept, r.proof], [810.9, 'Revenues', 'gross-profit']);
});

test('Devon, real: contract revenue and total revenue differ and no sum settles it: empty, both named', () => {
  const r = officialStatements(real('dvn'), { asOf: DAY, sic: 1311 }).quarters[0].revenue;
  assert.equal(r.value, null);
  assert.match(r.reason, /^no-proven-total:unproven:/);
  assert.deepEqual(r.rejected.map((x) => x.concept), [EX, 'Revenues']);
});

test('Tenet, real: the only total of the filing counts and says that no sum proves it; ProfitLoss never stands in for net income', () => {
  const q = officialStatements(real('thc'), { asOf: DAY, sic: 8062 }).quarters[0];
  assert.deepEqual([mio(q.revenue), q.revenue.proof], [5631, 'sole-total']);
  assert.deepEqual([q.netIncome.value, q.netIncome.reason], [null, 'only-other-concept:ProfitLoss']);
});

test('General Electric, real: a rounding gap of one million stays an open quarter and is only counted; another capex line is named, not used', () => {
  const q = officialStatements(real('ge'), { asOf: DAY, sic: 3600 }).quarters[0];
  assert.deepEqual([q.netIncome.value, q.netIncome.reason, q.netIncome.onlyRounding], [null, 'restatement-conflict', true]);
  assert.equal(q.capex.reason, 'only-other-concept:PaymentsToAcquireProductiveAssets');
  assert.equal(q.freeCashFlow.value, null);
});

test('basis change: a 10-K that recasts the prior year empties the fourth quarter derived with the older nine months', () => {
  const q4 = (prior) => row(officialStatements(firm({ Revenues: YEAR(1, prior) }), { asOf: DAY }), '2025-12-31').revenue;
  assert.deepEqual([mio(q4(1)), q4(1).derivation], [110, 'year-minus-9M']);
  assert.equal(q4(0.9).reason, 'basis-changed-between-filings', '2024 moved from 380 to 342, the nine months to September had not');
  assert.equal(mio(q4(1.0005)), 110, 'a shift of 0.2 % of the quarter is no other basis');
});

test('free cash flow: both cumulative states need cash flow and capex from one filing', () => {
  const cap = YEAR(0.1);
  const fcf = (rows) => row(officialStatements(firm({ Revenues: YEAR(), [OCF]: YEAR(), [CAPEX]: rows }), { asOf: DAY }), '2025-12-31').freeCashFlow;
  assert.equal(mio(fcf(cap)), 99);
  const moved = cap.map((x) => (x.accn === 'q325' && x.end === '2025-09-30' ? { ...x, accn: 'other' } : x));
  assert.equal(fcf(moved).reason, 'cash-flow-and-capex-from-different-filings');
  assert.equal(fcf(cap.filter((x) => !(x.end === '2025-09-30'))).reason, 'capex:quarter-not-derivable');
});

test('a report SEC lists but companyfacts lacks is the newest one: empty, the older quarter does not move up', () => {
  const filings = [{ form: '10-Q', filed: '2026-05-04', reportDate: '2026-03-31', accn: 'q126' }];
  const o = officialStatements(firm({ Revenues: YEAR() }), { asOf: DAY, filings });
  assert.deepEqual([o.newest.end, o.newest.missing], ['2026-03-31', 'filing-not-in-companyfacts']);
  assert.deepEqual([o.quarters[0].end, o.quarters[0].revenue.reason, o.derived.growthYoY.reason], ['2026-03-31', 'filing-not-in-companyfacts', 'current:filing-not-in-companyfacts']);
  const early = officialStatements(firm({ Revenues: YEAR() }), { asOf: '2026-05-04', filings });
  assert.equal(early.newest.end, '2025-12-31', 'not known on its filing day');
});

test('net income: a consolidated profit in the parent line is refused when the filing shows minorities', () => {
  const nci = (ni) => firm({ NetIncomeLoss: YEAR(ni), ProfitLoss: YEAR(), NetIncomeLossAttributableToNoncontrollingInterest: YEAR(0.1) });
  assert.equal(row(officialStatements(nci(1), { asOf: DAY }), '2025-12-31').netIncome.reason, 'net-income-includes-minorities');
  assert.equal(mio(row(officialStatements(nci(0.9), { asOf: DAY }), '2025-12-31').netIncome), 99);
});

test('two currencies in one filing and foreign annual reports: no figure, a named status', () => {
  const two = firm({ Revenues: YEAR() }); two.facts['us-gaap'].Assets = { units: { CAD: [{ end: '2025-12-31', val: 1, filed: '2026-02-20', accn: 'k25', form: '10-K' }] } };
  assert.equal(officialStatements(two, { asOf: DAY }).status, 'several-currencies-in-one-filing');
  assert.equal(officialStatements(firm({ Revenues: YEAR().map((x) => ({ ...x, form: '20-F' })) }), { asOf: DAY }).status, 'files-20-F');
  assert.equal(officialStatements(null, { asOf: DAY }).status, 'no-companyfacts');
  const cad = officialStatements(firm({ Revenues: YEAR() }, 'CAD'), { asOf: DAY });
  assert.deepEqual([cad.currency, cad.quarters[0].revenue.unit], ['CAD', 'CAD'], 'another currency is kept as reported');
});

const judge = (concept, o, sic = 3000) => { const v = judgeRevenue(concept, new Map([['s', o]]), sic); return v.state + ':' + (v.why || v.proof); };
test('total or part: the sums of the filing come first', () => {
  assert.equal(judge(EX, { [EX]: 100e6, Revenues: 130e6 }), 'part:larger-total:Revenues');
  assert.equal(judge('Revenues', { [EX]: 100e6, Revenues: 130e6 }), 'total:null');
  assert.equal(judge(EX, { [EX]: 100e6, Revenues: 130e6, OperatingIncomeLoss: 20e6, CostsAndExpenses: 110e6 }), 'part:other-total-proven:Revenues');
  assert.equal(judge(EX, { [EX]: 100e6, Revenues: 130e6, OperatingIncomeLoss: 20e6, CostsAndExpenses: 110e6, GrossProfit: 40e6, CostOfRevenue: 60e6 }), 'unproven:two-proven-totals:Revenues');
  assert.equal(judge(EX, { [EX]: 100e6, GrossProfit: 40e6, CostOfRevenue: 60e6 }), 'total:gross-profit');
  assert.equal(judge(EX, { [EX]: 100e6, GrossProfit: 40e6, CostOfRevenue: 90e6 }), 'part:gross-profit-implies-larger-total');
  assert.equal(judge(EX, { [EX]: 100e6, [IN]: 112e6, ExciseAndSalesTaxes: 12e6 }), 'total:null', 'net and gross of excise');
  assert.equal(judge(EX, { [EX]: 100e6, Revenues: 100e6 }), 'total:second-total-agrees');
});
test('total or part: revenue outside contracts, financial firms, gains, zero and negative figures', () => {
  assert.equal(judge(EX, { [EX]: 100e6, OperatingLeaseLeaseIncome: 5e6 }), 'unproven:other-revenue-beside:OperatingLeaseLeaseIncome');
  assert.equal(judge(EX, { [EX]: 100e6 }, 6022), 'unproven:contract-revenue-of-a-financial-firm');
  assert.equal(judge('Revenues', { Revenues: 100e6, RevenuesNetOfInterestExpense: 70e6 }, 6022), 'unproven:gross-and-net-total:RevenuesNetOfInterestExpense');
  assert.equal(judge('Revenues', { Revenues: 100e6, OperatingIncomeLoss: 120e6 }), 'total:null', 'property gains above the revenue line');
  assert.equal(judge(EX, { [EX]: 100e6, OperatingIncomeLoss: 120e6 }), 'unproven:operating-income-larger-than-revenue');
  assert.equal(judge(EX, { [EX]: 0, GrossProfit: 0, CostOfRevenue: 0 }), 'total:null', 'zero proves nothing');
  assert.equal(judge(EX, { [EX]: -5 }), 'part:negative-revenue');
});
