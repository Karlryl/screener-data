'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cashRunwayQuarters, overviewMetric } = require('../src/scoring/overview.js');
const { shortRunway } = require('../src/scoring/lamps.js');
const { produceRankings, scoreUniverse } = require('../src/scoring/score.js');
const formulas = require('../src/scoring/formulas/index.js');
const { onDay } = require('./helpers/comparison-day.js');
const W = require('../scripts/write-findash-export.js');
const pull = require('../pull-yahoo.js');
require('./fixtures/fx/pin-fx.js').pinFx();
// Execute the real mapper without expanding the public pull API.
const source = fs.readFileSync(path.join(__dirname, '../pull-yahoo.js'), 'utf8');
const extract = name => {
  const start = source.indexOf('function ' + name + '(');
  assert.ok(start >= 0);
  return source.slice(start, source.indexOf('\n}', start) + 2);
};
const mapBalance = Function(extract('_ftsValue') + '\n' + extract('mapFTSToBalance') + '\nreturn mapFTSToBalance;')();
// Vendor fields and amounts supplied in the correction brief, checked there on 27.12.2026.
const vendors = {
  ELVN: { date: '2025-12-31', cashAndCashEquivalents: 98896000,
    cashCashEquivalentsAndShortTermInvestments: 462621000, currentAssets: 474878000, freeCashFlow: -70459000 },
  JOBY: { date: '2025-12-31', cashAndCashEquivalents: 240810000,
    cashCashEquivalentsAndShortTermInvestments: 1407916000, currentAssets: 1445754000,
    accountsReceivable: 7139000, freeCashFlow: -563811000 },
  IONS: { date: '2025-12-31', cashAndCashEquivalents: 372260000,
    cashCashEquivalentsAndShortTermInvestments: 2677436000, currentAssets: 2990635000,
    accountsReceivable: 66059000, freeCashFlow: -325667000 },
};
const snap = (rows, fcf, bsEnds, cfEnds) => ({ meta: { reportingCurrency: 'USD' }, annual: {
  annualBalance: rows, annualFCF: fcf.map(value => value === null ? null : { value }),
  ...(bsEnds ? { annualBalanceEnds: bsEnds } : {}), ...(cfEnds ? { annualFCFEnds: cfEnds } : {}),
} });
function vendor(ticker, withFunds) {
  const v = vendors[ticker];
  return snap([{ totalCash: v.cashAndCashEquivalents, currentAssets: v.currentAssets,
    accountsReceivable: v.accountsReceivable,
    ...(withFunds ? { liquidFunds: v.cashCashEquivalentsAndShortTermInvestments } : {}) }],
  [v.freeCashFlow], [v.date], [v.date]);
}
test('mapper stores combined funds without changing cash or its fallback order', () => {
  for (const v of Object.values(vendors)) {
    const [row] = mapBalance([v]);
    assert.equal(row.liquidFunds, v.cashCashEquivalentsAndShortTermInvestments);
    assert.equal(row.totalCash, v.cashAndCashEquivalents);
  }
  for (const key of ['cashAndShortTermInvestments', 'cashCashEquivalentsAndShortTermInvestments']) {
    assert.equal(mapBalance([{ [key]: 800 }])[0].totalCash, 800);
    assert.equal(mapBalance([{ cashAndCashEquivalents: 100, [key]: 800 }])[0].liquidFunds, 800);
  }
});
test('mapper: no line leaves no key, an unusable input leaves null, a line below cash stays visible', () => {
  const line = 'cashCashEquivalentsAndShortTermInvestments', map = more => mapBalance([{ cashAndCashEquivalents: 100, ...more }])[0];
  for (const funds of [undefined, null]) assert.equal(Object.hasOwn(map({ [line]: funds }), 'liquidFunds'), false);
  for (const funds of [99, -5]) assert.equal(map({ [line]: funds }).liquidFunds, funds);
  for (const x of [NaN, Infinity, '800']) for (const key of [line, 'cashAndShortTermInvestments', 'currentAssets', 'accountsReceivable', 'cashAndCashEquivalents'])
    assert.equal(map({ [key]: x }).liquidFunds, null, key + ' ' + x);
  assert.equal(map({ [line]: 800, cashAndShortTermInvestments: 700 }).liquidFunds, null);   // two different lines
  assert.equal(map({ [line]: 800, cashAndShortTermInvestments: 800 }).liquidFunds, 800);
  assert.equal(mapBalance([{ cashAndCashEquivalents: 100, cashCashEquivalentsAndShortTermInvestments: 100 }])[0].liquidFunds, 100);
});
test('actual FX conversion scales mapped liquid funds with their row', () => {
  const s = vendor('ELVN', false);
  s.annual.annualBalance = mapBalance([vendors.ELVN]);
  s.meta = { ticker: 'RUNWAY-FX', reportingCurrency: 'EUR', currency: 'EUR' };
  const out = pull._convertSnapshotToUSD(s), factor = out.meta.fxRateApplied;
  assert.ok(factor > 0);
  assert.equal(out.annual.annualBalance[0].liquidFunds, 462621000 * factor);
  assert.equal(out.annual.annualBalance[0].totalCash, 98896000 * factor);
});
test('INDOMIM scales liquid funds together with totalCash', () => {
  const { applyFinancialCases } = require('../lib/financial-known-cases.js');
  const s = structuredClone(require('./fixtures/p140-indomim-ns-20261006.json'));
  s.annual.annualBalance[0].liquidFunds = s.annual.annualBalance[0].totalCash * 2;
  const out = applyFinancialCases(s).snapshot;
  assert.equal(out.annual.annualBalance[0].liquidFunds, s.annual.annualBalance[0].liquidFunds * 10);
  assert.equal(out.annual.annualBalance[0].totalCash, s.annual.annualBalance[0].totalCash * 10);
});
test('ELVN shows 26.26 quarters with funds; without them the 5.61 of bare cash is withheld and stays the comparison', () => {
  assert.equal(cashRunwayQuarters(vendor('ELVN', true)).toFixed(2), '26.26');
  assert.equal(cashRunwayQuarters(vendor('ELVN', false)), null);
  const metric = overviewMetric(vendor('ELVN', false), { specialTrack: 'biotech' });
  assert.equal(metric.runwayBasis, 'unproven');
  assert.equal(metric.runwayQuartersCashOnly.toFixed(2), '5.61');
});
for (const ticker of Object.keys(vendors)) {
  test(ticker + ' lamp false with funds', () => assert.equal(shortRunway(vendor(ticker, true)), false));
  test(ticker + ' lamp unknown without funds', () => assert.equal(shortRunway(vendor(ticker, false)), null));
}
test('WOLF remains proven short across both fiscal years', () => {
  assert.equal(shortRunway(snap([
    { totalCash: 576300000, currentAssets: 1589400000, accountsReceivable: 96900000 },
    { totalCash: 467200000, currentAssets: 2542200000, accountsReceivable: 176100000 },
  ], [null, -1748000000], ['2026-06-30', '2025-06-30'], ['2026-06-30', '2025-06-30'])), true);
});
test('4023.T lamp unknown across ends; the figure of bare cash is withheld', () => {
  const s = snap([
    { totalCash: 184199935, currentAssets: 686941951, accountsReceivable: 201909799 },
    { totalCash: 133226758, currentAssets: 649241877, accountsReceivable: 193662134 },
  ], [-88685645], ['2026-03-31', '2025-03-31'], ['2025-03-31']);
  assert.equal(shortRunway(s), null);
  assert.equal(cashRunwayQuarters(s), null);
});
test('upper bound proves short but is never displayed; it is never raised to cash', () => {
  const s = snap([{ totalCash: 200, currentAssets: 1000, accountsReceivable: 300 }], [-400]);
  assert.equal(shortRunway(s), true);
  assert.equal(cashRunwayQuarters(s), null); // 2 to 7 quarters: proven short, no provable figure
  assert.equal(shortRunway(snap([{ totalCash: 200, currentAssets: 700 }], [-400])), true);
  assert.equal(shortRunway(snap([{ totalCash: 800, currentAssets: 100, accountsReceivable: 900 }], [-400])), null);
  assert.equal(shortRunway(snap([{ totalCash: 200, currentAssets: 800 }], [-400])), null);
});
test('different ends without a matching balance leave the lamp unknown', () => {
  const s = snap([{ totalCash: 200, liquidFunds: 300 }], [-400], ['2026-06-30'], ['2025-06-30']);
  assert.equal(shortRunway(s), null);
  assert.equal(cashRunwayQuarters(s), 3);
});
test('without stored dates the selected row stands alone; an unusable date withholds figure and verdict; tolerance is seven days', () => {
  const at = (bs, cf) => { const s = snap([{ totalCash: 100, liquidFunds: 800 }], [-400], bs, cf); return [cashRunwayQuarters(s), shortRunway(s)]; };
  for (const [bs, cf] of [[undefined, undefined], [['2026-06-30'], ['2026-06-23']]]) assert.deepEqual(at(bs, cf), [8, false]);
  for (const [bs, cf] of [[undefined, ['2025-06-30']], [['2026-06-30'], undefined], [[], ['2025-06-30']], [['2026-06-30'], []],
    [['2026-02-30'], ['2025-06-30']], [[null], ['2025-06-30']], [['2026-06-30'], [null]]]) assert.deepEqual(at(bs, cf), [null, null], JSON.stringify([bs, cf]));
  assert.equal(shortRunway(snap([{ totalCash: 100, liquidFunds: 800 }], [-400], ['2026-06-30'], ['2026-06-22'])), null);
});
test('different ends require two agreeing verdicts and validate funds on each row', () => {
  for (const [first, second, expected] of [[300, 400, true], [800, 900, false], [300, 900, null], [800, 300, null], [300, 50, null]]) {
    assert.equal(shortRunway(snap([{ totalCash: 100, liquidFunds: first }, { totalCash: 100, liquidFunds: second }],
      [-400], ['2026-06-30', '2025-06-24'], ['2025-06-30'])), expected);
  }
});
test('selected indexes retain own ends; bad funds ignored; no borrowing from other row', () => {
  const s = snap([{ liquidFunds: 9999 }, { totalCash: 100, liquidFunds: 800 }],
    [null, -400], ['2026-06-30', '2025-06-30'], ['2026-06-30', '2025-06-30']);
  assert.equal(cashRunwayQuarters(s), 8);
  assert.equal(shortRunway(s), false);
  s.annual.annualBalance[1].liquidFunds = 99;
  assert.equal(cashRunwayQuarters(s), null);
  assert.equal(shortRunway(s), null);
});
test('non-burning and missing-input contracts; no basis without dividing burn', () => {
  for (const fcf of [0, 100]) {
    const s = snap([{ totalCash: 100, liquidFunds: 800 }], [fcf]);
    assert.equal(cashRunwayQuarters(s), 9999);
    assert.equal(shortRunway(s), false);
    const metric = overviewMetric(s, { specialTrack: 'biotech' });
    assert.equal(metric.runwayBasis, null);
    assert.equal(metric.runwayQuartersCashOnly, 9999);
    assert.equal(cashRunwayQuarters(snap([], [fcf])), null);
    assert.equal(shortRunway(snap([], [fcf])), false);
  }
  assert.equal(cashRunwayQuarters(snap([{ totalCash: 100 }], [null])), null);
  assert.equal(shortRunway(snap([{ totalCash: 100 }], [null])), null);
  assert.equal(shortRunway(snap([], [-400])), null);
});
test('SURVIVAL sorts new figure and exports cash comparison before and from end day', () => {
  const rows = produceRankings([['ELVN', vendor('ELVN', true)], ['CASH', snap([{ totalCash: 1000, currentAssets: 1010 }], [-400])]]
    .map(([ticker, s]) => ({ ticker, action: 'survival', overview: overviewMetric(s, { specialTrack: 'biotech' }), lamps: [] }))).survival;
  assert.deepEqual(rows.map(r => r.ticker), ['ELVN', 'CASH']);
  assert.equal(rows[0].runwayBasis, 'cash-and-short-term-investments');
  assert.equal(rows[1].runwayBasis, 'cash-only');
  assert.equal(rows[0].runwayQuartersCashOnly.toFixed(2), '5.61');
  for (const day of ['2026-12-28', '2027-01-24', '2027-01-25', '2027-02-01']) onDay(day, () => {
    const out = W.mapSurvivalRow(rows[0], 0);
    assert.equal(out.runwayBasis, rows[0].runwayBasis);
    assert.equal(out.runwayQuartersCashOnly, day < '2027-01-25' ? rows[0].runwayQuartersCashOnly : null);
    assert.ok(Object.hasOwn(out, 'runwayQuartersCashOnly'));
  });
});
test('route metrics and ranking/export rows carry neither field; score and rank unchanged', () => {
  const s = require('./scoring/fixtures/CRDO.json');
  const results = scoreUniverse([structuredClone(s)], formulas);
  assert.equal(results[0].action, 'route');
  const ranking = produceRankings(results), board = Object.values(ranking.branches)[0].profitable[0];
  for (const row of [overviewMetric(s), ...ranking.overview, board, W.mapOverviewRow(ranking.overview[0], 0), W.mapBoardRow(board, 0)]) {
    assert.equal(Object.hasOwn(row, 'runwayBasis'), false);
    assert.equal(Object.hasOwn(row, 'runwayQuartersCashOnly'), false);
  }
  const changed = structuredClone(s);
  for (const row of changed.annual.annualBalance) if (row?.totalCash != null) row.liquidFunds = row.totalCash * 10;
  const rerun = scoreUniverse([changed], formulas);
  assert.equal(rerun[0].score, results[0].score);
  assert.equal(rerun[0].action, results[0].action);
  assert.deepEqual(produceRankings(rerun).overview.map(r => [r.ticker, r.score]), ranking.overview.map(r => [r.ticker, r.score]));
});
