'use strict';
// tests/sec-official-statements.test.js: official statement series from SEC companyfacts (W17 step 4/4a, shadow). The fixtures
// are cut from real companyfacts; the printed figures they are held against stand in docs/w17/s4-sec.md.
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
const { officialStatements, filedStatements, judgeRevenue, quartersNearYear } = require('../lib/sec-official-statements.js');
const DAY = '2026-12-19';
const real = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-official-statements', name + '.json'), 'utf8'));
const EX = 'RevenueFromContractWithCustomerExcludingAssessedTax', IN = 'RevenueFromContractWithCustomerIncludingAssessedTax';
const OCF = 'NetCashProvidedByUsedInOperatingActivities', CAPEX = 'PaymentsToAcquirePropertyPlantAndEquipment';
const mio = (c) => (c.value === null ? c.reason : Math.round(c.value / 1e5) / 10);
const row = (o, end) => o.quarters.find((q) => q.end === end);

// A made-up firm with calendar quarters; each filing carries its own comparison period, as real ones do.
const f = (start, end, val, filed, accn, form = '10-Q') => ({ start, end, val, filed, accn, form });
// Every filing also carries total assets to the last unit, so its figures count as exact; the rounding tests print in millions.
const firm = (gaap, unit = 'USD', assets = 1e9 + 1) => {
  const last = new Map();
  for (const x of Object.values(gaap).flat()) if (!last.has(x.accn) || last.get(x.accn).end < x.end) last.set(x.accn, x);
  const all = { Assets: [...last.values()].map(({ end, filed, accn, form }) => ({ end, val: assets, filed, accn, form })), ...gaap };
  return { cik: 1, entityName: 'Test', facts: { 'us-gaap': Object.fromEntries(Object.entries(all).map(([c, rows]) => [c, { units: { [unit]: rows } }])) } };
};
const YEAR = (scale = 1, priorRestated = 1) => [ // 2024 and 2025: nine months in the 10-Q, the year in the 10-K
  f('2024-01-01', '2024-03-31', 90e6 * scale, '2024-05-02', 'q124'), f('2024-01-01', '2024-09-30', 280e6 * scale, '2024-11-04', 'q324'), f('2024-01-01', '2024-12-31', 380e6 * scale, '2025-02-20', 'k24', '10-K'),
  f('2025-01-01', '2025-03-31', 100e6 * scale, '2025-05-02', 'q125'), f('2024-01-01', '2024-09-30', 280e6 * scale, '2025-11-04', 'q325'), f('2025-01-01', '2025-09-30', 310e6 * scale, '2025-11-04', 'q325'),
  f('2025-01-01', '2025-12-31', 420e6 * scale, '2026-02-20', 'k25', '10-K'), f('2024-01-01', '2024-12-31', 380e6 * scale * priorRestated, '2026-02-20', 'k25', '10-K')];

test('Apple, real: the fourth quarter is the year minus nine months, with its sources, and free cash flow from the same filings', () => {
  const o = filedStatements(real('aapl'), { asOf: DAY, sic: 3571 }), q = o.quarters[0];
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
  const d = filedStatements(real('aapl'), { asOf: DAY }).derived;
  assert.deepEqual([mio(d.ttm.revenue), mio(d.ttm.netIncome), mio(d.ttm.freeCashFlow), mio(d.ttm.ebitda)], [478834, 132175, 136056, 171486]);
  assert.equal(d.growthYoY.value.toFixed(2), '11.72');
  assert.equal(d.growthYoY.priorEnd, '2025-09-27');
  assert.equal(d.margins.gross.value.toFixed(2), '48.79');
});

test('data day: a filing counts from the first trading day after its filing day, not before', () => {
  const at = (asOf) => filedStatements(real('aapl'), { asOf }).newest.end;
  assert.deepEqual([at('2026-11-03'), at('2026-11-04')], ['2026-06-27', '2026-09-26']); // 10-K filed Tuesday 03.11.2026
  assert.throws(() => filedStatements(real('aapl'), {}), /data day/);
  assert.throws(() => filedStatements(real('aapl'), { asOf: 'yesterday' }), /data day/);
});

test('Benchmark Electronics, real: contract revenue (834.1) above the sales line (810.9): the sum of the filing decides, not size or order', () => {
  const r = filedStatements(real('bhe'), { asOf: DAY, sic: 3672 }).quarters[0].revenue;
  assert.deepEqual([mio(r), r.concept, r.proof], [810.9, 'Revenues', 'gross-profit']);
});

test('Devon, real: contract revenue and total revenue differ and no sum settles it: empty, both named', () => {
  const r = filedStatements(real('dvn'), { asOf: DAY, sic: 1311 }).quarters[0].revenue;
  assert.equal(r.value, null);
  assert.match(r.reason, /^no-proven-total:unproven:/);
  assert.deepEqual(r.rejected.map((x) => x.concept), [EX, 'Revenues']);
});

test('Tenet, real: the only total of the filing counts and says that no sum proves it; ProfitLoss never stands in for net income', () => {
  const q = filedStatements(real('thc'), { asOf: DAY, sic: 8062 }).quarters[0];
  assert.deepEqual([mio(q.revenue), q.revenue.proof], [5631, 'sole-total']);
  assert.deepEqual([q.netIncome.value, q.netIncome.reason], [null, 'only-other-concept:ProfitLoss']);
});

test('General Electric, real: a rounding gap of one million between the printed quarter and the difference gives the printed quarter', () => {
  const q = filedStatements(real('ge'), { asOf: DAY, sic: 3600 }).quarters[0];
  assert.deepEqual([mio(q.netIncome), q.netIncome.derivation, q.netIncome.settledRounding], [2288, 'reported-3M', true]);
  assert.equal(q.capex.reason, 'only-other-concept:PaymentsToAcquireProductiveAssets');
  assert.equal(q.freeCashFlow.value, null);
});

test('basis change: a 10-K that recasts the prior year empties the fourth quarter derived with the older nine months', () => {
  const q4 = (prior) => row(filedStatements(firm({ Revenues: YEAR(1, prior) }), { asOf: DAY }), '2025-12-31').revenue;
  assert.deepEqual([mio(q4(1)), q4(1).derivation], [110, 'year-minus-9M']);
  assert.equal(q4(0.9).reason, 'basis-changed-between-filings', '2024 moved from 380 to 342, the nine months to September had not');
  assert.equal(mio(q4(1.0005)), 110, 'a shift of 0.2 % of the quarter is no other basis');
});

test('free cash flow: both cumulative states need cash flow and capex from one filing', () => {
  const cap = YEAR(0.1);
  const fcf = (rows) => row(filedStatements(firm({ Revenues: YEAR(), [OCF]: YEAR(), [CAPEX]: rows }), { asOf: DAY }), '2025-12-31').freeCashFlow;
  assert.equal(mio(fcf(cap)), 99);
  const moved = cap.map((x) => (x.accn === 'q325' && x.end === '2025-09-30' ? { ...x, accn: 'other' } : x));
  assert.equal(fcf(moved).reason, 'cash-flow-and-capex-from-different-filings');
  assert.equal(fcf(cap.filter((x) => !(x.end === '2025-09-30'))).reason, 'capex:quarter-not-derivable');
});

test('a report SEC lists but companyfacts lacks is the newest one: empty, the older quarter does not move up', () => {
  const filings = [{ form: '10-Q', filed: '2026-05-04', reportDate: '2026-03-31', accn: 'q126' }];
  const o = filedStatements(firm({ Revenues: YEAR() }), { asOf: DAY, filings });
  assert.deepEqual([o.newest.end, o.newest.missing], ['2026-03-31', 'filing-not-in-companyfacts']);
  assert.deepEqual([o.quarters[0].end, o.quarters[0].revenue.reason, o.derived.growthYoY.reason], ['2026-03-31', 'filing-not-in-companyfacts', 'current:filing-not-in-companyfacts']);
  const early = filedStatements(firm({ Revenues: YEAR() }), { asOf: '2026-05-04', filings });
  assert.equal(early.newest.end, '2025-12-31', 'not known on its filing day');
});

test('net income: a consolidated profit in the parent line is refused when the filing shows minorities', () => {
  const nci = (ni) => firm({ NetIncomeLoss: YEAR(ni), ProfitLoss: YEAR(), NetIncomeLossAttributableToNoncontrollingInterest: YEAR(0.1) });
  assert.equal(row(filedStatements(nci(1), { asOf: DAY }), '2025-12-31').netIncome.reason, 'net-income-includes-minorities');
  assert.equal(mio(row(filedStatements(nci(0.9), { asOf: DAY }), '2025-12-31').netIncome), 99);
});
test('net income: proven on the page by the share of others, though the filing files the profit of all as the parent\'s (NextDecade 2023)', () => {
  const y = { start: '2025-01-01', end: '2025-12-31', accn: 'k25', form: '10-K', filed: '2026-02-20' }, gaap = {}, at = '202512|12';
  const rows = [['Revenues', 'Total revenues', 500], ['ProfitLoss', 'Net (loss) income', -221.64], ['NetIncomeLossAttributableToNoncontrollingInterest', 'Less: net (loss) income attributable to non-controlling interest', -59.379], ['DividendsPreferredStock', 'Less: preferred stock dividends', 20.484], ['NetIncomeLossAvailableToCommonStockholdersBasic', 'Net loss attributable to common stockholders', -182.745]];
  for (const [c, , v] of [...rows, ['NetIncomeLoss', '', -221.64]]) gaap[c] = { units: { USD: [{ ...y, val: Math.round(v * 1e6) }] } };
  const o = officialStatements({ facts: { 'us-gaap': gaap } }, { asOf: DAY, prints: { k25: [{ kind: 'income', tol: 0.01, rows: rows.map(([c, label, v]) => ({ concept: 'us-gaap:' + c, label, values: { [at]: Math.round(v * 1e6) } })) }] } });
  assert.deepEqual([o.years[0].netIncome.value, o.years[0].netIncome.proof], [-162261000, 'profit-less-the-share-of-others'], '0001612720-26-000009');
});

test('two currencies in one filing and foreign annual reports: no figure, a named status', () => {
  const two = firm({ Revenues: YEAR() }); two.facts['us-gaap'].Assets = { units: { CAD: [{ end: '2025-12-31', val: 1, filed: '2026-02-20', accn: 'k25', form: '10-K' }] } };
  assert.equal(filedStatements(two, { asOf: DAY }).status, 'several-currencies-in-one-filing');
  assert.equal(filedStatements(firm({ Revenues: YEAR().map((x) => ({ ...x, form: '20-F' })) }), { asOf: DAY }).status, 'files-20-F');
  assert.equal(filedStatements(null, { asOf: DAY }).status, 'no-companyfacts');
  const cad = filedStatements(firm({ Revenues: YEAR() }, 'CAD'), { asOf: DAY });
  assert.deepEqual([cad.currency, cad.quarters[0].revenue.unit], ['CAD', 'CAD'], 'another currency is kept as reported');
});

test('CECO, real: 750 million euros filed as revenue in a note do not hide the statements, which stand in dollars', () => {
  const { facts, prints } = real('ceco'), NEW = '0001193125-26-453470', read = (p, g = facts) => officialStatements({ facts: g }, { asOf: DAY, sic: 3564, prints: p });
  assert.deepEqual(facts['us-gaap'].Revenues.units.EUR.map((x) => x.val), [750e6, 750e6], 'one fact in euros in each report');
  const o = read(prints), q = o.quarters[0];
  assert.deepEqual([o.status, o.currency, q.end, mio(q.revenue), mio(q.operatingIncome), mio(q.netIncome)], ['ok', 'USD', '2026-09-30', 404.4, 10.5, -2]);
  assert.equal(mio(row(o, '2025-09-30').revenue), 197.6);
  const changed = (fn) => { const p = structuredClone(prints); p[NEW] = fn(p[NEW]) || p[NEW]; return read(p).status; }, NO = 'several-currencies-in-one-filing';
  assert.equal(filedStatements({ facts }, { asOf: DAY }).status, NO, 'without the statements nothing settles it');
  for (const kind of ['income', 'cash', 'balance']) assert.equal(changed((s) => s.filter((x) => x.kind !== kind)), NO, kind + ' not read');
  assert.equal(changed((s) => { s[2].rows[0].unit = 'EUR'; }), NO, 'a statement with a row in euros');
  assert.equal(changed((s) => { for (const x of s) for (const r of x.rows) r.unit = 'CHF'; }), NO, 'printed in a currency the filing files nothing in');
  const old = structuredClone(facts); for (const n of Object.values(old['us-gaap'])) for (const x of n.units.USD || []) if (x.accn === NEW && x.end === '2026-09-30') x.end = '2026-06-30';
  assert.equal(read(prints, old).status, NO, 'the dollars are of an older period than the euros');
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
  assert.equal(judge(EX, { [EX]: 0, OperatingIncomeLoss: -5e6, CostsAndExpenses: 5e6 }), 'total:null', 'zero proves nothing');
  assert.equal(judge(EX, { [EX]: -5 }), 'part:negative-revenue');
});

// Rounding: figures printed in millions, first quarter 100, half year H, second quarter printed as Q (or not printed).
const M = 1e6;
const second = (half, printed, extra = []) => {
  const rows = [f('2025-01-01', '2025-03-31', 100 * M, '2025-05-02', 'q1'), f('2025-01-01', '2025-06-30', half, '2025-08-01', 'q2'), ...(printed === null ? [] : [f('2025-04-01', '2025-06-30', printed, '2025-08-01', 'q2')]), ...extra];
  return row(filedStatements(firm({ NetIncomeLoss: rows }, 'USD', 1e9), { asOf: DAY }), '2025-06-30').netIncome;
};
test('rounding: a printed quarter beside a difference of three printed figures may be off by one and a half units, not two', () => {
  // All of them in one filing: then nothing but rounding can explain a difference.
  const one = (half) => row(filedStatements(firm({ NetIncomeLoss: [f('2025-01-01', '2025-03-31', 100 * M, '2025-08-01', 'q2'), f('2025-01-01', '2025-06-30', half, '2025-08-01', 'q2'), f('2025-04-01', '2025-06-30', 150 * M, '2025-08-01', 'q2')] }, 'USD', 1e9), { asOf: DAY }), '2025-06-30').netIncome;
  const inside = one(251 * M), outside = one(252 * M);
  assert.deepEqual([mio(inside), inside.derivation, inside.settledRounding], [150, 'reported-3M', true], 'the printed 150 stands, not 151');
  assert.equal(outside.reason, 'restatement-conflict:more-than-rounding');
  assert.equal(one(251 * M + 1).reason, 'restatement-conflict:more-than-rounding', 'a filing that prints to the last unit has no rounding to explain it');
});
test('the newest filing prints the quarter: older filings that do not fit to it are the disputed ones (Digital Turbine, Ameresco)', () => {
  const q = second(170 * M, 150 * M), way = 'the first quarter became 20 in the half year of the newer filing, which does not touch the printed second';
  assert.deepEqual([mio(q), q.derivation, q.accn, q.settledByNewestFiling, q.settledRounding], [150, 'reported-3M', 'q2', true, undefined], way);
  const later = second(170 * M, 150 * M, [f('2025-01-01', '2025-03-31', 90 * M, '2025-11-03', 'q3')]);
  assert.equal(later.reason, 'restatement-conflict:two-versions-of-one-period', 'a still newer filing speaks against the first quarter');
  const both = row(filedStatements(firm({ NetIncomeLoss: [f('2025-01-01', '2025-03-31', 100 * M, '2025-05-02', 'q1'), f('2025-01-01', '2025-06-30', 170 * M, '2025-08-01', 'q2'), f('2025-04-01', '2025-06-30', 150 * M, '2025-08-01', 'q2'), f('2025-07-01', '2025-09-30', 5 * M, '2025-11-03', 'q3')] }, 'USD', 1e9), { asOf: DAY }), '2025-06-30').netIncome;
  assert.equal(mio(both), 150, 'a newer filing that says nothing about this half year changes nothing');
});
test('twelve months never join a quarter of the newest filing with older quarters it speaks against (Digital Turbine, Compass Diversified)', () => {
  // The first quarter was 100; the half year of the newer filing leaves `half` less 150 for it.
  const rows = (half, by = 1) => [f('2024-07-01', '2024-09-30', 90 * M * by, '2024-11-04', 'q324'), f('2024-01-01', '2024-09-30', 280 * M * by, '2024-11-04', 'q324'), f('2024-01-01', '2024-12-31', 380 * M * by, '2025-02-20', 'k24', '10-K'),
    f('2025-01-01', '2025-03-31', 100 * M * by, '2025-05-02', 'q1'), f('2025-01-01', '2025-06-30', half * M * by, '2025-08-01', 'q2'), f('2025-04-01', '2025-06-30', 150 * M * by, '2025-08-01', 'q2')];
  const ttm = (gaap) => filedStatements(firm(gaap), { asOf: DAY }).derived.ttm;
  assert.equal(mio(ttm({ NetIncomeLoss: rows(250) }).netIncome), 440);
  assert.equal(ttm({ NetIncomeLoss: rows(170) }).netIncome.reason, 'quarter-2:later-filing-gives-another-sum');
  const third = f('2025-07-01', '2025-09-30', 5 * M, '2025-11-03', 'q3'), fourth = f('2025-10-01', '2025-12-31', 6 * M, '2026-02-20', 'k25', '10-K'), first = f('2026-01-01', '2026-03-31', 7 * M, '2026-05-02', 'q126');
  assert.equal(ttm({ NetIncomeLoss: [...rows(170), third] }).netIncome.reason, 'quarter-3:later-filing-gives-another-sum', 'one quarter further back');
  assert.equal(ttm({ NetIncomeLoss: [...rows(170), third, fourth] }).netIncome.reason, 'quarter-4:later-filing-gives-another-sum');
  assert.equal(mio(ttm({ NetIncomeLoss: [...rows(170), third, fourth, first] }).netIncome), 168, 'the quarters it speaks against are no longer in the sum');
  // At the fiscal year end the printed year joins nothing: it stands if the four quarters fit to it, and only then.
  const ending = (year) => ttm({ NetIncomeLoss: [f('2025-01-01', '2025-03-31', 100 * M, '2025-05-02', 'q1'), f('2025-01-01', '2025-06-30', 220 * M, '2025-08-01', 'q2'), f('2025-01-01', '2025-09-30', 330 * M, '2025-11-03', 'q3'), f('2025-10-01', '2025-12-31', 133 * M, '2026-02-20', 'k25', '10-K'), f('2025-01-01', '2025-12-31', year * M, '2026-02-20', 'k25', '10-K')] }).netIncome;
  assert.deepEqual([mio(ending(460)), ending(460).derivation], [460, 'printed-year'], 'three million between the year and its quarters');
  assert.equal(ending(500).value, null);
  // The cash flow left for the firm takes its mark from either part.
  const flows = (a, b) => ttm({ [OCF]: rows(a), [CAPEX]: rows(b, 0.1) }).freeCashFlow;
  assert.equal(mio(flows(250, 250)), 396);
  assert.equal(flows(170, 250).reason, 'quarter-2:later-filing-gives-another-sum');
  assert.equal(flows(250, 170).reason, 'quarter-2:later-filing-gives-another-sum');
});
test('a fiscal year that ends with the newest report is the twelve months: its free cash flow stands where only a quarter cannot be told (Analog Devices, EZCORP)', () => {
  const Y = [['2025-01-01', '2025-03-31', '2025-05-02', 'q1'], ['2025-01-01', '2025-06-30', '2025-08-01', 'q2'], ['2025-01-01', '2025-09-30', '2025-11-03', 'q3'], ['2025-01-01', '2025-12-31', '2026-02-20', 'k25', '10-K']];
  const flows = (paid, more = {}) => ({ [OCF]: Y.map(([a, b, d, n, form], i) => f(a, b, (i + 1) * 100 * M, d, n, form)), [CAPEX]: Y.flatMap(([a, b, d, n, form], i) => (paid[i] === null ? [] : [f(a, b, paid[i] * M, d, n, form)])), ...more });
  const ttm = (...args) => filedStatements(firm(flows(...args)), { asOf: DAY }).derived.ttm, whole = ttm([10, 20, 30, 40]).freeCashFlow, open = ttm([10, null, 30, 40]);
  assert.deepEqual([mio(whole), whole.derivation], [360, 'printed-year']);
  assert.deepEqual([mio(open.freeCashFlow), open.freeCashFlow.derivation, open.freeCashFlow.end, open.freeCashFlow.form, open.freeCashFlow.accns], [360, 'printed-year', '2025-12-31', '10-K', ['k25']], 'the figure of the annual report itself');
  assert.equal(open.capex.reason, 'quarter-2:quarter-not-derivable', 'the other lines keep their gap');
  const later = flows([10, null, 30, 40]);
  later[OCF].push(f('2026-01-01', '2026-03-31', 100 * M, '2026-05-02', 'q126')); later[CAPEX].push(f('2026-01-01', '2026-03-31', 10 * M, '2026-05-02', 'q126'));
  assert.equal(filedStatements(firm(later), { asOf: DAY }).derived.ttm.freeCashFlow.reason, 'quarter-3:capex:quarter-not-derivable', 'a year that ended before the newest report never stands in');
  const filedOnly = filedStatements(firm(flows([10, null, 30, 40])), { asOf: '2026-06-01', filings: [{ form: '10-Q', filed: '2026-05-02', reportDate: '2026-03-31', accn: 'q126' }] });
  assert.deepEqual([filedOnly.quarters[0].end, filedOnly.derived.ttm.freeCashFlow.value], ['2026-03-31', null], 'a newer quarter that is filed and not yet in the data ends the year as well');
  assert.equal(ttm([10, null, 30, null]).freeCashFlow.value, null, 'no amount in the year either');
  assert.match(String(ttm([10, 20, 45, 40]).freeCashFlow.reason), /^quarter-1:capex.*negative/, 'nine months above the year contradict it');
  const against = flows([10, 20, 30, 40]); against[CAPEX].push(f('2025-04-01', '2025-06-30', 90 * M, '2025-08-01', 'q2'));
  assert.equal(filedStatements(firm(against), { asOf: DAY }).derived.ttm.freeCashFlow.reason, 'quarter-1:capex:quarters-do-not-add-up-to-the-year', 'two versions of one quarter are a contradiction, not a gap');
});
test('twelve months never reach over a missing quarter', () => {
  const months = [['2024-04-01', '2024-06-30'], ['2024-07-01', '2024-09-30'], ['2025-01-01', '2025-03-31'], ['2025-04-01', '2025-06-30']].map(([a, b], i) => f(a, b, (100 + i) * M, b.slice(0, 8).replace(/-(\d\d)-$/, (x, m) => '-' + String(Number(m) + 2).padStart(2, '0') + '-') + '04', 'q' + i));
  assert.equal(filedStatements(firm({ NetIncomeLoss: months }), { asOf: DAY }).derived.ttm.netIncome.reason, 'quarters-do-not-adjoin');
});
test('without a printed quarter of the newest filing nothing decides between two ways', () => {
  const q1 = f('2025-01-01', '2025-03-31', 100 * M, '2025-05-02', 'q1'), at = (end, ...rows) => row(filedStatements(firm({ NetIncomeLoss: rows }, 'USD', 1e9), { asOf: DAY }), end).netIncome.reason;
  const months = [q1, f('2025-04-01', '2025-06-30', 100 * M, '2025-08-01', 'q2'), f('2025-07-01', '2025-09-30', 90 * M, '2025-11-03', 'q3'), f('2025-01-01', '2025-09-30', 300 * M, '2025-11-03', 'q3'), f('2025-01-01', '2025-12-31', 400 * M, '2026-02-20', 'k', '10-K')];
  assert.equal(at('2025-12-31', ...months), 'restatement-conflict:more-than-rounding', 'the year less nine months gives 100, less three quarters 110');
  assert.equal(second(170 * M, 150 * M, [f('2025-01-01', '2025-03-31', 100 * M, '2025-11-03', 'q3')]).reason, 'restatement-conflict:more-than-rounding', 'a newer filing repeats the first quarter: the printed second is no longer the last word');
});
test('a derived quarter carries half the unit of each of its filings (CoreWeave: the year in millions, nine months in thousands)', () => {
  const rows = [f('2025-01-01', '2025-03-31', 100123e3, '2025-05-02', 'q1'), f('2025-01-01', '2025-06-30', 900 * M, '2025-08-01', 'q2')];
  assert.equal(row(filedStatements(firm({ NetIncomeLoss: rows }, 'USD', 1e9), { asOf: DAY }), '2025-06-30').netIncome.uncertainty, 0.5 * M + 500);
});
test('a firm without 10-Q and 10-K is named after the foreign form it filed last (Agnico Eagle)', () => {
  const by = (...forms) => filedStatements(firm({ Revenues: forms.map(([form, filed]) => ({ ...YEAR()[0], form, filed })) }), { asOf: DAY }).status;
  assert.deepEqual([by(['20-F', '2015-03-01'], ['40-F', '2026-03-01']), by(['40-F', '2015-03-01'], ['20-F', '2026-03-01']), by(['40-F/A', '2026-03-01']), by(['40-F', '2010-03-01'], ['20-F', '2015-03-01'], ['40-F', '2026-03-01'])], ['files-40-F', 'files-20-F', 'files-40-F', 'files-40-F']);
});
test('rounding: two printed versions of one period are a restatement, also when they lie one unit apart; the newest is only counted', () => {
  const q = second(251 * M, 150 * M, [f('2025-04-01', '2025-06-30', 151 * M, '2025-11-03', 'q3')]);
  assert.equal(q.reason, 'restatement-conflict:two-versions-of-one-period');
  assert.deepEqual(q.newestPrinted, { value: 151 * M, accn: 'q3', filed: '2025-11-03' });
});
test('rounding: a derived quarter stands up to 1 % uncertainty and is empty above, its difference kept for sums', () => {
  const at = second(200 * M, null), above = second(199 * M, null);
  assert.deepEqual([mio(at), at.derivation, at.uncertainty], [100, 'YTD-minus-YTD', M]);
  assert.deepEqual([above.value, above.reason, above.derived, above.uncertainty], [null, 'rounding-uncertainty-too-large', 99 * M, M]);
});

test('years: the newest 10-K version wins and names what it replaced; two figures of one filing day contradict', () => {
  const y = (extra) => filedStatements(firm({ Revenues: [...YEAR(1, 0.9), ...extra] }), { asOf: DAY }).years;
  const [y25, y24] = y([]);
  assert.deepEqual([y25.end, mio(y25.revenue), y25.revenue.restated, mio(y24.revenue), y24.revenue.restated?.from, y24.revenue.accn], ['2025-12-31', 420, undefined, 342, 380e6, 'k25']);
  assert.equal(y([f('2025-01-01', '2025-12-31', 430e6, '2026-02-20', 'k25b', '10-K/A')])[0].revenue.reason, 'two-figures-on-one-filing-day');
  assert.equal(mio(y([f('2025-01-01', '2025-12-31', 430e6, '2026-03-20', 'k25b', '10-K/A')])[0].revenue), 430);
});
test('years: a value that one later filing turns into its exact opposite is empty; more filings with the new sign keep it', () => {
  const y = (...vals) => filedStatements(firm({ Revenues: YEAR(), [OCF]: [...YEAR(), ...vals.map((v, i) => f('2022-10-01', '2023-09-30', v, `202${3 + i}-11-20`, 'x' + i, '10-K'))] }), { asOf: DAY }).years.find((x) => x.end === '2023-09-30').operatingCashFlow;
  assert.deepEqual([y(216.1e6, 216.1e6, -216.1e6).value, y(216.1e6, 216.1e6, -216.1e6).reason], [null, 'sign-differs-between-filings'], 'Edgewell 2023');
  assert.equal(y(216.1e6, -216.1e6).reason, 'sign-differs-between-filings', 'one against one settles nothing');
  assert.equal(y(168.4e6, -168.4e6, -168.4e6).value, -168.4e6, 'Forestar 2020: the first filing had it wrong');
  assert.equal(y(231e6, -231e6, 231e6).value, 231e6, 'Edgewell 2024: corrected by the next report');
  assert.equal(y(216.1e6, -200e6).value, -200e6, 'another amount is a restatement');
  const paid = (...vals) => filedStatements(firm({ Revenues: YEAR(), PaymentsForRepurchaseOfCommonStock: vals.map((v, i) => f('2025-01-01', '2025-12-31', v, `2026-0${3 + i}-01`, 'p' + i, '10-K')) }), { asOf: DAY }).years[0].repurchases;
  assert.deepEqual([paid(-69.725e6, 69.725e6).value, paid(69.725e6, -69.725e6).reason], [69.725e6, 'negative'], 'Insperity 2021: a payment is positive');
});
test('years: only 10-K filings and whole years count; a 10-K companyfacts lacks stays on top as an empty year', () => {
  const o = filedStatements(firm({ Revenues: [...YEAR(), f('2025-04-01', '2026-03-31', 999e6, '2026-05-04', 'q126')] }), { asOf: DAY });
  assert.deepEqual(o.years.map((x) => x.end), ['2025-12-31', '2024-12-31'], 'twelve months in a 10-Q are no fiscal year');
  const late = filedStatements(firm({ Revenues: YEAR() }), { asOf: '2027-03-01', filings: [{ form: '10-K', filed: '2027-02-19', reportDate: '2026-12-31', accn: 'k26' }] });
  assert.deepEqual([late.years[0].end, late.years[0].revenue.reason, late.derived.year.revenueGrowth.reason], ['2026-12-31', 'filing-not-in-companyfacts', 'current:filing-not-in-companyfacts']);
});
test('years: revenue of the newest filing decides; an older total never answers for a year the newer filing shows otherwise', () => {
  const later = f('2024-01-01', '2024-12-31', 300e6, '2026-02-20', 'k25', '10-K'), base = YEAR().filter((x) => !(x.accn === 'k25' && x.end === '2024-12-31'));
  const y24 = filedStatements(firm({ Revenues: base, [EX]: [later], RevenuesNetOfInterestExpense: [{ ...later, val: 380e6 }] }), { asOf: DAY }).years[1];
  assert.equal(y24.revenue.reason, 'no-proven-total:part:larger-total:RevenuesNetOfInterestExpense');
});
test('Apple, real: fiscal years with free cash flow, EBITDA and growth, and twelve months equal to the printed year', () => {
  const o = filedStatements(real('aapl'), { asOf: DAY }), y = o.years[0];
  assert.deepEqual([y.end, mio(y.revenue), mio(y.netIncome), mio(y.operatingCashFlow), mio(y.capex), mio(y.freeCashFlow), mio(y.ebitda)], ['2026-09-26', 478834, 132175, 145097, 9041, 136056, 171486]);
  assert.deepEqual([o.derived.ttm.revenue.derivation, o.derived.year.margins.net.value.toFixed(2), y.revenue.quarters], ['printed-year', '27.60', 'add-up']);
});
test('years: selling and administrative cost is the printed line, or the sum of its two printed parts; negative payments are refused', () => {
  const y = (gaap) => filedStatements(firm({ Revenues: YEAR(), ...gaap }), { asOf: DAY }).years[0], two = { SellingAndMarketingExpense: YEAR(0.2), GeneralAndAdministrativeExpense: YEAR(0.1) };
  assert.deepEqual([mio(y(two).sellingGeneralAdministrative), y(two).sellingGeneralAdministrative.derivation], [126, 'sum-of-two-lines']);
  assert.equal(y({ GeneralAndAdministrativeExpense: YEAR(0.1) }).sellingGeneralAdministrative.reason, 'only-other-concept:GeneralAndAdministrativeExpense');
  assert.equal(y({ PaymentsForRepurchaseOfCommonStock: YEAR(-0.1) }).repurchases.reason, 'negative');
});
test('years: a share count that misses the printed earnings per share by a thousand is empty', () => {
  const o = (shares) => { const c = firm({ Revenues: YEAR(), NetIncomeLoss: YEAR(0.1) }), g = c.facts['us-gaap']; // 42 million a year, 0.42 per share
    g.WeightedAverageNumberOfDilutedSharesOutstanding = { units: { shares: [f('2025-01-01', '2025-12-31', shares, '2026-02-20', 'k25', '10-K')] } };
    g.EarningsPerShareDiluted = { units: { 'USD/shares': [f('2025-01-01', '2025-12-31', 0.42, '2026-02-20', 'k25', '10-K')] } };
    return filedStatements(c, { asOf: DAY }).years[0].dilutedShares; };
  assert.equal(o(100e6).value, 100e6);
  assert.equal(o(100e3).reason, 'shares-do-not-fit-earnings-per-share');
});
test('quarters against the year: 1 % apart is accepted, more empties the older basis, or both when the year is no restatement', () => {
  const { checkYearSums } = require('../lib/sec-official-statements.js');
  const ends = ['2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31'], starts = ['2025-10-01', '2025-07-01', '2025-04-01', '2025-01-01'];
  const run = (value, restated) => { const quarters = ends.map((end, i) => ({ end, revenue: { value: 100, start: starts[i], end, concept: 'Revenues' } })), years = [{ end: '2025-12-31', revenue: { value, start: '2025-01-01', end: '2025-12-31', concept: 'Revenues', ...(restated && { restated }) } }];
    return { failed: checkYearSums(years, quarters).length, year: years[0].revenue, q: quarters[3].revenue }; };
  assert.deepEqual([run(404).failed, run(404).year.quarters], [0, 'add-up']);
  assert.deepEqual([run(405).failed, run(405).year.reason, run(405).q.reason], [1, 'quarters-do-not-add-up-to-the-year', 'quarters-do-not-add-up-to-the-year']);
  assert.deepEqual([run(405, { from: 400 }).year.value, run(405, { from: 400 }).q.reason], [405, 'year-restated-after-the-quarters']);
});
test('a quarter as large as a year: listed, and refused where only an annual report without a year figure prints it (L3Harris)', () => {
  const cell = (value, form, derivation = 'reported-3M', accn = 'k') => ({ value, form, derivation, accn, concept: 'Revenues' }), none = { value: null, reason: 'not-on-statement' };
  const run = (form, year, derivation, printsYear) => {
    const quarters = [{ end: '2025-12-31', revenue: cell(21865, form, derivation), netIncome: cell(1606, form, derivation), operatingCashFlow: cell(900, '10-K', 'year-minus-9M') }, { end: '2025-09-30', revenue: cell(5659, '10-Q', 'reported-3M', 'q') }];
    const list = quartersNearYear(quarters, [{ end: '2025-12-31', revenue: year }, { end: '2024-12-31', revenue: { value: 21325 } }], printsYear);
    return [list.length, list[0]?.refused, ...['revenue', 'netIncome', 'operatingCashFlow'].map((k) => quarters[0][k].value ?? quarters[0][k].reason), quarters[1].revenue.value];
  };
  const why = 'quarter-as-large-as-a-year';
  assert.deepEqual(run('10-K', none), [1, true, why, why, 900, 5659]);
  assert.deepEqual([run('10-Q', none), run('10-K', { value: 23000 }), run('10-K', { value: 60000 })], [[1, false, 21865, 1606, 900, 5659], [1, false, 21865, 1606, 900, 5659], [0, undefined, 21865, 1606, 900, 5659]], 'a jump in a quarterly report or beside a known year is only listed');
  assert.deepEqual(run('10-K', { value: null, reason: 'printed-and-filed-figure-differ' }, undefined, (c) => c.accn === 'k'), [1, false, 21865, 1606, 900, 5659], 'third review of 2026-12-23: a year that is printed but could not be taken says nothing against the quarter');
});
test('a quarter near the year before stays when its own annual report prints a year that cannot be taken', () => {
  const K = { accn: 'k25', form: '10-K', filed: '2026-02-02' }, P = { accn: 'k24', form: '10-K', filed: '2025-02-02' }, gaap = { Assets: { units: { USD: [{ ...K, end: '2025-12-31', val: 1001 }, { ...P, end: '2024-12-31', val: 1001 }] } } }, now = [], before = [];
  for (const [concept, label, quarter, year, last, printed] of [['Revenues', 'Revenue', 90, 200, 100, 201], ['CostsAndExpenses', 'Costs and expenses', 70, 150, 80, 150], ['NetIncomeLoss', 'Net income', 20, 50, 20, 50]]) {
    gaap[concept] = { units: { USD: [{ ...K, start: '2025-10-01', end: '2025-12-31', val: quarter }, { ...K, start: '2025-01-01', end: '2025-12-31', val: year }, { ...P, start: '2024-01-01', end: '2024-12-31', val: last }] } };
    now.push({ concept: 'us-gaap:' + concept, label, values: { '202512|3': quarter, '202512|12': printed } }); before.push({ concept: 'us-gaap:' + concept, label, values: { '202412|12': last } });
  }
  const read = (rows) => { const o = officialStatements({ facts: { 'us-gaap': gaap } }, { asOf: DAY, prints: { k25: [{ kind: 'income', tol: 0.01, rows }], k24: [{ kind: 'income', tol: 0.01, rows: before }] } }); return [o.quarters[0].revenue.value ?? o.quarters[0].revenue.reason, o.years[0].revenue.value ?? o.years[0].revenue.reason, o.quartersNearYear.map((x) => x.refused)]; };
  assert.deepEqual(read(now), [90, 'printed-and-filed-figure-differ', [false]]);
  assert.deepEqual(read(now.map((r, i) => (i ? r : { ...r, values: { '202512|3': 90 } })))[0], 'quarter-as-large-as-a-year');
});
/** A firm with statements as printed: per filing its day, form and rows [concept, label, { period: amount }]; everything printed is filed too, unless a row says otherwise. */
const withPages = (filings, more = {}) => {
  const gaap = {}, prints = {}, days = { 3: 91, 9: 272, 12: 364 };
  for (const [accn, { filed, form = '10-Q', end, rows }] of Object.entries(filings)) {
    (((gaap.Assets ||= { units: { USD: [] } }).units.USD)).push({ accn, form, filed, end, val: 1001 });
    prints[accn] = [{ kind: 'income', tol: 0.01, rows: rows.map(([concept, label, values]) => ({ concept: 'us-gaap:' + concept, label, values })) }];
    for (const [concept, , values, file = true] of rows) if (file) for (const [key, val] of Object.entries(values)) {
      const [ym, n] = key.split('|'), to = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(4), 0)), from = new Date(to - days[n] * 864e5);
      (((gaap[concept] ||= { units: { USD: [] } }).units.USD)).push({ accn, form, filed, start: from.toISOString().slice(0, 10), end: to.toISOString().slice(0, 10), val });
    }
  }
  for (const [concept, rows] of Object.entries(more)) (((gaap[concept] ||= { units: { USD: [] } }).units.USD)).push(...rows);
  return officialStatements({ facts: { 'us-gaap': gaap } }, { asOf: DAY, prints });
};
test('a parents profit proven on the page stands, although the filing gives the profit of all as the parents for the nine months (Curbline)', () => {
  const at = (q, y) => ({ '202509|3': q, '202509|9': y }), rows = [['Revenues', 'Revenue', at(900, 2700)], ['CostsAndExpenses', 'Costs and expenses', at(800, 2400)], ['ProfitLoss', 'Net income', at(100, 300)], ['NetIncomeLossAttributableToNoncontrollingInterest', 'Less: noncontrolling interests', at(8, 24)], ['NetIncomeLossAvailableToCommonStockholdersBasic', 'Net income attributable to the company', at(92, 276)]];
  const read = (more) => { const c = row(withPages({ q: { filed: '2025-11-03', end: '2025-09-30', rows } }, more), '2025-09-30').netIncome; return c.value ?? c.reason; };
  assert.deepEqual([read({}), read({ NetIncomeLoss: [{ accn: 'q', form: '10-Q', filed: '2025-11-03', start: '2025-01-01', end: '2025-09-30', val: 300 }] })], [92, 92]);
});
test('the printed line is compared with the year before under any filed name', () => {
  const now = '202609|3', before = '202509|3', page = (name, values, costs, net) => [[name, 'Sales', values], ['CostsAndExpenses', 'Costs', costs], ['NetIncomeLoss', 'Net income', net]];
  const read = (again) => { const o = withPages({ q25: { filed: '2025-11-03', end: '2025-09-30', rows: page('RevenueFromContractWithCustomerExcludingAssessedTax', { [before]: 700 }, { [before]: 600 }, { [before]: 100 }) },
    q26: { filed: '2026-11-03', end: '2026-09-30', rows: page('Revenues', { [now]: 880, [before]: again }, { [now]: 780, [before]: again - 100 }, { [now]: 100, [before]: 100 }) } }); return [row(o, '2026-09-30').revenue, row(o, '2025-09-30').revenue]; };
  const [newer, older] = read(700);
  assert.deepEqual([newer.value, older.value, newer.yearAgo, newer.line, older.line, newer.concept === older.concept], [880, 700, 'unchanged', '@revenue', '@revenue', false]);
  assert.equal(read(620)[0].yearAgo, 'moved');
});
test('a quarter no filing on disk ends with: the row beside the next year says why it is empty (Exxon Mobil)', () => {
  const now = '202609|3', before = '202509|3', page = (sales) => ({ q: { filed: '2026-11-03', end: '2026-09-30', rows: [['RevenueFromContractWithCustomerExcludingAssessedTax', sales, { [now]: 880, [before]: 700 }], ['IncomeLossFromEquityMethodInvestments', 'Income from equity affiliates', { [now]: 20, [before]: 30 }], ['Revenues', 'Total revenues and other income', { [now]: 900, [before]: 730 }], ['CostsAndExpenses', 'Costs and expenses', { [now]: 700, [before]: 600 }], ['NetIncomeLoss', 'Net income', { [now]: 100, [before]: 90 }]] } });
  const both = (sales) => { const o = withPages(page(sales), { NetIncomeLoss: [] }); return ['2026-09-30', '2025-09-30'].map((d) => row(o, d)?.revenue).map((c) => c?.value ?? c?.reason); };
  assert.deepEqual(both('Sales and other operating income'), ['total-includes-other-income', 'total-includes-other-income']);
  assert.deepEqual(both('Sales'), [880, 700], 'the printed sales row speaks for itself (rule 7)');
});
test('a quarter of sixteen weeks is named as such, not as missing from the filed facts (Kroger)', () => {
  const rows = (start) => { const at = '202505|3'; return withPages({ q: { filed: '2025-06-20', end: '2025-05-24', rows: [['Revenues', 'Sales', { [at]: 45118 }, false], ['CostsAndExpenses', 'Costs', { [at]: 44000 }, false], ['NetIncomeLoss', 'Net income', { [at]: 866 }, false]] } }, Object.fromEntries([['Revenues', 45118], ['CostsAndExpenses', 44000], ['NetIncomeLoss', 866]].map(([c, val]) => [c, [{ accn: 'q', form: '10-Q', filed: '2025-06-20', start, end: '2025-05-24', val }]]))); };
  assert.deepEqual([row(rows('2025-02-02'), '2025-05-24').revenue.reason, row(rows('2025-03-02'), '2025-05-24').revenue.value], ['quarter-of-sixteen-weeks', 45118]);
});
test('balance: assets against liabilities and equity, with minorities and temporary equity; a rest empties both', () => {
  const at = (concept, val) => [concept, [{ end: '2025-12-31', val, filed: '2026-02-20', accn: 'k25', form: '10-K' }]];
  const b = (...lines) => filedStatements(firm({ Revenues: YEAR(), ...Object.fromEntries(lines) }), { asOf: DAY }).balance[0];
  const base = [at('Assets', 1000e6), at('Liabilities', 600e6), at('LiabilitiesAndStockholdersEquity', 1000e6)];
  assert.deepEqual([b(...base, at('StockholdersEquity', 400e6)).check, b(...base, at('StockholdersEquity', 400e6)).yearEnd], ['adds-up', true]);
  assert.equal(mio(b(...base, at('StockholdersEquity', 350e6), at('MinorityInterest', 30e6), at('RedeemableNoncontrollingInterestEquityCarryingAmount', 20e6)).equity), 350);
  const off = b(...base, at('StockholdersEquity', 350e6));
  assert.deepEqual([off.check, off.liabilities.reason, off.equity.value, mio(off.assets)], ['liabilities-and-equity-do-not-add-up', 'assets-differ-from-liabilities-and-equity', null, 1000]);
  const wrong = b(at('Assets', 1000e6), at('LiabilitiesAndStockholdersEquity', 900e6), at('StockholdersEquity', 400e6));
  assert.deepEqual([wrong.assets.reason, wrong.equity.reason], ['assets-differ-from-the-other-side', 'assets-differ-from-the-other-side']);
  const only = b(at('Assets', 1000e6), at('LiabilitiesAndStockholdersEquity', 1000e6), at('StockholdersEquity', 400e6), at('CashAndCashEquivalentsAtCarryingValue', 1200e6));
  assert.deepEqual([only.liabilities.reason, only.cash.reason, only.netPPE.reason], ['only-other-concept:LiabilitiesAndStockholdersEquity', 'larger-than-assets', 'not-in-filing']);
});

test('operating income: a segment total under the same concept is refused, a figure the filing\'s own sums give stays, a real estate firm needs such a sum', () => {
  const PRE = 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest';
  const year = (o, sic) => filedStatements(firm(Object.fromEntries(Object.entries({ NetIncomeLoss: 5e9 + 1e6, ...o }).map(([c, v]) => [c, [f('2025-01-01', '2025-12-31', v, '2026-02-20', 'k25', '10-K')]])), 'USD', 90001e6), { asOf: '2026-12-19', sic }).years[0].operatingIncome;
  // Walt Disney's fiscal 2026: 19,728 is the total of its segments; revenue less costs gives 16,497, before tax 14,212 are left.
  const disney = { Revenues: 102344e6, OperatingIncomeLoss: 19728e6, CostsAndExpenses: 85847e6, [PRE]: 14212e6, InterestExpense: 1906e6 };
  assert.deepEqual([year(disney).value, year(disney).reason], [null, 'own-sums-give-another-operating-income']);
  assert.deepEqual([year({ ...disney, OperatingIncomeLoss: 16497e6 }).value, year({ ...disney, OperatingIncomeLoss: 16497e6 }).proof], [16497e6, 'revenue-less-total-costs']);
  assert.equal(year({ ...disney, OperatingIncomeLoss: 16497e6 + 1906e6 }).proof, 'own-sum-before-interest', 'total costs that include the interest');
  assert.equal(year({ Revenues: 900e6, OperatingIncomeLoss: 100e6, [PRE]: 90e6, InterestExpense: 14e6, OtherNonoperatingIncomeExpense: 4e6 }).proof, 'pre-tax-before-interest');
  const bare = { Revenues: 900e6, OperatingIncomeLoss: 600e6 };
  assert.deepEqual([year(bare, 3571).value, year(bare, 3571).proof], [600e6, 'none']);
  assert.deepEqual([year(bare, 6798).value, year(bare, 6798).reason], [null, 'unproven-operating-income-of-a-financial-firm']);
});
// Five guards that the review of 2026-12-22 could remove without a red test.
test('capex filed as a negative amount gives no free cash flow', () => {
  const o = filedStatements(firm({ Revenues: YEAR(), [OCF]: YEAR(), [CAPEX]: YEAR(-0.1) }), { asOf: DAY });
  assert.deepEqual([o.quarters[0].freeCashFlow.reason, mio(filedStatements(firm({ Revenues: YEAR(), [OCF]: YEAR(), [CAPEX]: YEAR(0.1) }), { asOf: DAY }).quarters[0].freeCashFlow)], ['capex-negative', 99]);
});
test('quarters: a share count that misses the printed earnings per share by a thousand is empty', () => {
  const o = (shares) => { const c = firm({ Revenues: YEAR(), NetIncomeLoss: YEAR(0.1) }), g = c.facts['us-gaap'], at = (val) => [f('2025-01-01', '2025-03-31', val, '2025-05-02', 'q125')]; // 10 million, 0.10 per share
    g.WeightedAverageNumberOfDilutedSharesOutstanding = { units: { shares: at(shares) } }; g.EarningsPerShareDiluted = { units: { 'USD/shares': at(0.1) } };
    return row(filedStatements(c, { asOf: DAY }), '2025-03-31').dilutedShares; };
  assert.deepEqual([o(100e6).value, o(100e3).reason], [100e6, 'shares-do-not-fit-earnings-per-share']);
});
test('growth: a period of another length is not compared', () => {
  const rows = (start) => [f(start, '2024-12-31', 340e6, '2025-02-20', 'k24', '10-K'), f('2025-01-01', '2025-12-31', 420e6, '2026-02-20', 'k25', '10-K')];
  const growth = (start) => filedStatements(firm({ Revenues: rows(start) }), { asOf: DAY }).derived.year.revenueGrowth;
  assert.deepEqual([Math.round(growth('2024-01-01').value * 10) / 10, growth('2024-01-16').reason], [23.5, 'durations-differ']);
});
test('revenue: the split of the pre-tax profit by country is no pre-tax profit (Sonoco, Hilton Grand Vacations)', () => {
  const PRE = 'IncomeLossFromContinuingOperationsBeforeIncomeTaxes';
  const proof = (end) => judge('Revenues', { Revenues: 100, CostsAndExpenses: 60, [PRE + end]: 40 });
  assert.deepEqual([proof('ExtraordinaryItemsNoncontrollingInterest'), /pre-tax/.test(proof('Domestic')), /pre-tax/.test(proof('Foreign'))], ['total:pre-tax-income', false, false]);
});
test('a wrong report date in SEC\'s list makes no empty quarter where the filing was read (Sonic Automotive)', () => {
  const filings = (reportDate, accn, filed = '2025-11-04') => [{ form: '10-Q', filed, reportDate, accn }], o = (x) => filedStatements(firm({ Revenues: YEAR().filter((r) => r.form === '10-Q') }), { asOf: '2026-02-18', filings: x });
  const read = o(filings('2025-11-01', 'q325')), other = o(filings('2025-12-31', 'zz', '2026-02-10'));
  assert.deepEqual([read.newest.end, read.quarters[0].end, read.quarters.filter((q) => q.end > '2025-09-30').length], ['2025-09-30', '2025-09-30', 0]);
  assert.equal(other.newest.missing, 'filing-not-in-companyfacts', 'a filing that was not read stays the newest');
});

// Growth against the year before out of the newest report's own two columns (W17 s8). The fixture is cut from real companyfacts and printed income
// statements of Hecla, CoreWeave and Martin Marietta: revenue, profit and assets of the filings since 2025.
{
  const { ownComparison, onlyFiling } = require('../lib/sec-official-statements.js');
  const { withRevenueBeforeHedging } = require('../lib/sec-hedge-revenue.js');
  const TEXT = fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-official-statements', 'own-comparison.json'), 'utf8');
  const HL = '0001193125-26-445748', HL25 = '0001193125-25-267093', NOW = '202609|3', AGO = '202509|3';
  /** The reader over one firm of the fixture; change may alter facts, printed rows and the list of filings before. */
  const read = (ticker, change = () => {}, more = {}) => {
    const { facts, prints, filings, sic, cik } = JSON.parse(TEXT)[ticker], x = { facts, prints, filings };
    change(x);
    return officialStatements({ cik, facts: x.facts }, { asOf: DAY, sic, filings: x.filings, prints: x.prints, ...more });
  };
  const sales = (prints, accn) => prints[accn].flatMap((p) => p.rows).filter((r) => /Revenue/.test(r.concept));
  const facts = (x) => Object.entries(x.facts['us-gaap']).filter(([c]) => /Revenue/.test(c)).flatMap(([, n]) => n.units.USD);
  /** Another report or correction with the rows of an older one. */
  const file = (of, accn, form, filed) => (x) => {
    for (const n of Object.values(x.facts['us-gaap'])) n.units.USD.push(...n.units.USD.filter((f) => f.accn === of).map((f) => ({ ...f, accn, form, filed })));
    x.prints[accn] = structuredClone(x.prints[of]);
    x.filings.push({ ...x.filings.find((f) => f.accn === of), accn, form, filed });
  };

  test('two versions of the quarter a year before: growth comes from the two columns of the newest report (Hecla, CoreWeave, Martin Marietta)', () => {
    // Hecla 10-Q of 2025-11-05 prints 409.542 for that quarter, the one of 2026-11-04 prints 315.998; CoreWeave 1,364.676 and 1,365; Martin Marietta 1,846 twice, only other quarters changed.
    for (const [ticker, accn, now, ago, percent] of [['HL', HL, 394820e3, 315998e3, 24.9], ['CRWV', '0001769628-26-000465', 3661e6, 1365e6, 168.2], ['MLM', '0001193125-26-447418', 2369e6, 1846e6, 28.3]]) {
      const o = read(ticker), g = o.derived.growthYoY, c = o.comparison;
      assert.deepEqual([c.start, c.end, c.revenue.value, c.revenue.accn, c.revenue.derivation, c.revenue.label], ['2025-07-01', '2025-09-30', ago, accn, 'reported-3M', o.quarters[0].revenue.label], ticker);
      assert.deepEqual([Math.round(g.value * 10) / 10, g.derivation, g.accns, g.priorEnd], [percent, 'against-own-comparison', [accn], '2025-09-30'], ticker);
      assert.deepEqual(g.parts, [{ start: '2026-07-01', end: '2026-09-30', accn, val: now }, { start: '2025-07-01', end: '2025-09-30', accn, val: ago }], ticker);
    }
  });

  test('the disputed quarter stays empty in the series, and nothing but this growth rests on the comparison', () => {
    const o = read('HL'), old = read('HL', () => {}, { filings: undefined });
    assert.equal(old.comparison, undefined, 'without the list of filings nobody knows whether a later report came');
    assert.equal(old.derived.growthYoY.reason, 'year-ago:restatement-conflict:two-versions-of-one-period');
    const { comparison, ...rest } = o;
    assert.deepEqual({ ...rest, derived: { ...rest.derived, growthYoY: old.derived.growthYoY } }, old);
    assert.equal(o.quarters.find((q) => q.end === '2025-09-30').revenue.reason, 'restatement-conflict:two-versions-of-one-period');
    assert.equal(o.derived.ttm.revenue.value, null, 'no sum over the disputed fourth quarter');
  });

  test('one version: the series gives the growth as before, without a comparison', () => {
    // Hecla with the older version taken away (invented): only the filings of 2026 speak of 2025.
    const o = read('HL', (x) => { for (const r of sales(x.prints, HL25)) { r.values[AGO] = 315998e3; r.values['202509|9'] = 740324e3; }
      for (const f of facts(x)) if (f.accn === HL25 && f.end === '2025-09-30') f.val = f.start === '2025-07-01' ? 315998e3 : 740324e3;
      x.filings = x.filings.filter((f) => f.filed >= '2025-11-01'); const kept = new Set(x.filings.map((f) => f.accn));
      for (const n of Object.values(x.facts['us-gaap'])) n.units.USD = n.units.USD.filter((f) => kept.has(f.accn) && !(f.end === '2025-12-31' && f.start)); });
    assert.deepEqual([o.comparison, o.derived.growthYoY.derivation, Math.round(o.derived.growthYoY.value * 10) / 10], [undefined, 'against-year-ago', 24.9]);
    assert.equal(filedStatements({ facts: JSON.parse(TEXT).HL.facts }, { asOf: DAY, filings: JSON.parse(TEXT).HL.filings }).comparison, undefined, 'without printed rows there is no column to show');
  });

  test('a report or correction received on that day or later forbids the comparison, one of a day not yet known does not', () => {
    const late = (form, filed, more) => read('HL', file(HL25, 'late', form, filed), more).comparison;
    for (const [form, filed] of [['10-Q/A', '2026-12-01'], ['10-K', '2026-12-01'], ['10-Q', '2026-11-04']]) assert.equal(late(form, filed), undefined, form + ' ' + filed);
    assert.ok(late('10-Q/A', '2026-11-03'), 'the newest report was written after it');
    assert.ok(late('10-Q/A', '2026-12-21'), 'a filing of a later day is not known on the data day');
    assert.ok(read('HL', (x) => x.filings.push({ form: '8-K', filed: '2026-12-01', accn: 'note' })).comparison, 'only periodic reports');
  });

  test('no comparison without the newest report\'s own two printed quarters', () => {
    const without = (key, start) => (x) => { for (const r of sales(x.prints, HL)) delete r.values[key]; for (const n of Object.values(x.facts['us-gaap'])) n.units.USD = n.units.USD.filter((f) => !(f.accn === HL && f.start === start)); };
    const ago = read('HL', without(AGO, '2025-07-01')), now = read('HL', without(NOW, '2026-07-01'));
    assert.deepEqual([ago.comparison, ago.derived.growthYoY.value], [undefined, null], 'the quarter a year before is not printed; no older filing steps in');
    assert.deepEqual([now.comparison, now.derived.growthYoY.value], [undefined, null], 'a calculated newest quarter has no column of its own');
  });

  test('two rows of one label are two rows: another concept in the year-ago column gives no comparison', () => {
    // Hecla's report changed: the column of 2025 stands in a second row "Sales" under another concept, with its own amount or with 50 million.
    const split = (amount) => (x) => {
      for (const p of x.prints[HL]) for (const r of p.rows.filter((q) => /Revenue/.test(q.concept)).slice(0, 1)) {
        const other = { ...structuredClone(r), concept: 'us-gaap:Revenues' };
        for (const k of Object.keys(r.values)) delete (k.startsWith('2025') ? r : other).values[k];
        if (amount) other.values[AGO] = amount;
        p.rows.splice(p.rows.indexOf(r) + 1, 0, other);
      }
      const nodes = x.facts['us-gaap'], node = Object.entries(nodes).find(([c, n]) => /Revenue/.test(c) && n.units.USD.some((f) => f.accn === HL))[1];
      const moved = node.units.USD.filter((f) => f.accn === HL && f.end < '2026');
      node.units.USD = node.units.USD.filter((f) => !moved.includes(f));
      (nodes.Revenues ||= { units: { USD: [] } }).units.USD.push(...moved.map((f) => (amount && f.start === '2025-07-01' && f.end === '2025-09-30' ? { ...f, val: amount } : f)));
    };
    for (const amount of [null, 50e6]) { const o = read('HL', split(amount)); assert.deepEqual([o.quarters[0].revenue.value, o.comparison, o.derived.growthYoY.value], [394820e3, undefined, null], String(amount)); }
  });

  test('every condition of the comparison refuses by itself', () => {
    const o = read('HL'), c = o.comparison, q = o.quarters, filings = JSON.parse(TEXT).HL.filings, alone = [q[0], { start: c.start, end: c.end, revenue: c.revenue }];
    const of = (rows, own, tol = 500, newest = o.newest) => ownComparison(rows, (accn) => { assert.equal(accn, HL); return own; }, { asOf: DAY, newest, filings, tolOf: () => tol });
    assert.deepEqual(of(q, alone), c);
    const cell = (row, more) => ({ ...row, revenue: { ...row.revenue, ...more } });
    for (const more of [{ derivation: 'YTD-minus-YTD' }, { value: null }]) assert.equal(of([cell(q[0], more), ...q.slice(1)], alone), null, JSON.stringify(more));
    const then = (revenue) => of(q.map((r) => (r.end === '2025-09-30' ? { ...r, revenue } : r)), alone);
    assert.equal(then({ value: null, reason: 'not-on-statement' }), null, 'only for two versions, not for any other empty quarter');
    assert.equal(then({ value: 409542e3 }), null, 'a figure in the series is never replaced');
    assert.ok(then({ value: null, reason: 'restatement-conflict:more-than-rounding' }));
    assert.equal(of(q.filter((r) => r.end !== '2025-09-30'), alone), null, 'no quarter a year before');
    for (const more of [{ value: 1 }, { start: '2026-07-05' }, { end: '2026-09-26' }, { label: 'Total sales' }, { derivation: 'YTD-minus-YTD' }]) assert.equal(of(q, [cell(q[0], more), alone[1]]), null, 'newest ' + JSON.stringify(more));
    for (const more of [{ value: null }, { value: 0 }, { value: -1 }, { accn: HL25 }, { label: 'Total sales' }, { concept: 'Revenues' }, { derivation: 'YTD-minus-YTD' }]) assert.equal(of(q, [alone[0], cell(alone[1], more)]), null, 'year before ' + JSON.stringify(more));
    assert.equal(of(q, [alone[0], { ...cell(alone[1], { end: '2025-09-22' }), end: '2025-09-22' }]), null, 'another quarter end');
    assert.equal(of(q, []), null);
    assert.equal(of(q, alone, 500, { ...o.newest, accn: 'later' }), null, 'the newest quarter stands in the newest report itself');
    assert.equal(of(q, alone, 3159981), null, 'printed rounding above one percent of the quarter a year before: no rate');
    assert.ok(of(q, alone, 3159979));
  });

  test('the reader sees one filing alone, whatever the others say', () => {
    const { cik, facts: own, prints, filings } = JSON.parse(TEXT).HL, [f, x] = onlyFiling({ cik, facts: own }, HL, { asOf: DAY, sic: 1040, filings, prints });
    const rows = Object.values(f.facts['us-gaap']).flatMap((n) => Object.values(n.units).flat());
    assert.ok(rows.length > 0 && rows.every((r) => r.accn === HL));
    assert.deepEqual([Object.keys(x.prints), x.filings.map((r) => r.accn), x.asOf, x.sic, f.cik], [[HL], [HL], DAY, 1040, cik]);
  });

  test('a producer gets the comparison before its price hedges too, or a reason', () => {
    const o = read('HL'), seen = [];
    const p = withRevenueBeforeHedging(o, '1311', (accn) => { seen.push(accn); return []; });
    assert.ok(p.comparison.revenueBeforeHedging && 'value' in p.comparison.revenueBeforeHedging && seen.includes(HL));
    assert.equal(p.comparison.revenue, o.comparison.revenue);
    assert.equal(withRevenueBeforeHedging(o, '1000', () => []), o);
  });
}

test('a quarter says whether its filing gives the figure of a year ago unchanged (S&P Global 2026: 3,443 where 3,888 had been reported)', () => {
  const state = (then, again, name = 'NetIncomeLoss') => {
    const rows = [...(then === null ? [] : [f('2025-07-01', '2025-09-30', then, '2025-11-04', 'q325')]), ...(again === null ? [] : [f('2025-07-01', '2025-09-30', again, '2026-10-28', 'q326')]), f('2026-07-01', '2026-09-30', 3678 * M, '2026-10-28', 'q326')];
    return row(filedStatements(firm({ [name]: rows }, 'USD', 1e9), { asOf: DAY }), '2026-09-30').netIncome.yearAgo;
  };
  assert.deepEqual([state(3888 * M, 3443 * M), state(3888 * M, 3888 * M), state(3888 * M, null), state(null, 3888 * M)], ['moved', 'unchanged', 'not-checkable', 'not-checkable']);
  assert.deepEqual([state(12 * M, 12.4 * M), state(12 * M, 14 * M)], ['unchanged', 'moved'], 'rounding anew is no other basis, two millions are');
  // The newest filing before counts, not the first: a correction in between already gave the new figure.
  const between = [f('2025-07-01', '2025-09-30', 3888 * M, '2025-11-04', 'q325'), f('2025-07-01', '2025-09-30', 3443 * M, '2026-03-02', 'q325a'), f('2025-07-01', '2025-09-30', 3443 * M, '2026-10-28', 'q326'), f('2026-07-01', '2026-09-30', 3678 * M, '2026-10-28', 'q326')];
  const corrected = filedStatements(firm({ NetIncomeLoss: between }, 'USD', 1e9), { asOf: DAY });
  assert.deepEqual([row(corrected, '2026-09-30').netIncome.yearAgo, row(corrected, '2025-09-30').netIncome.value], ['unchanged', null]);
  // A fourth quarter is a difference: the year decides.
  const q4 = (prior) => row(filedStatements(firm({ Revenues: YEAR(1, prior) }), { asOf: DAY }), '2025-12-31').revenue.yearAgo;
  assert.deepEqual([q4(1), q4(1.0005)], ['unchanged', 'moved']);
});
