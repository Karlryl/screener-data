'use strict';
// Lane A part B: the compact SEC quarter store keeps exactly the US filing facts the quarter extractor needs.
const assert = require('node:assert/strict');
const { compactSecQuarters, manifestTickerMap } = require('../lib/sec-quarter-store.js');
const { latestQuarterFiled } = require('../pull-sec-xbrl.js');

const fact = (start, end, val, form = '10-Q', filed = '2026-11-01', accn = '0000000000-26-000001', fy = 2026, fp = 'Q3') =>
  ({ start, end, val, form, filed, accn, fy, fp });
const cf = { cik: 123, facts: { 'us-gaap': {
  Revenues: { units: { USD: [
    { ...fact('2026-07-01', '2026-09-30', 100), frame: 'CY2026Q3' },
    fact('2026-01-01', '2026-09-30', 290),
    fact('2026-01-01', '2026-06-30', 190, '10-Q', '2026-08-01', '0000000000-26-000004', 2026, 'Q2'),
    fact('2026-07-01', '2026-09-30', 105, '10-Q/A', '2026-11-05', '0000000000-26-000002'),
    fact('2026-07-01', '2026-09-30', 99, '8-K', '2026-10-20', '0000000000-26-000009'),
    fact('2026-01-01', '2026-12-31', 400, '10-K', '2027-02-01', '0000000000-27-000001', 2026, 'FY'),
    fact('2026-10-01', '2026-12-31', 110, '10-K', '2027-02-01', '0000000000-27-000001', 2026, 'Q4'),
  ], EUR: [fact('2026-07-01', '2026-09-30', 90)] } },
  OperatingIncomeLoss: { units: { USD: [fact('2026-07-01', '2026-09-30', 30)] } },
  AccountsPayableCurrent: { units: { USD: [fact('2026-07-01', '2026-09-30', 7)] } },
} } };

const compact = compactSecQuarters(cf, '2026-12-12T12:00:00Z');
const rev = compact.facts['us-gaap'].Revenues.units.USD;
assert.deepEqual(rev.map(x => x.form + ':' + x.start + '..' + x.end),
  ['10-Q:2026-07-01..2026-09-30', '10-Q:2026-01-01..2026-09-30', '10-Q/A:2026-07-01..2026-09-30', '10-K:2026-01-01..2026-12-31'],
  'three-month and nine-month 10-Q facts and the FY 10-K stay; six months, 8-K and a non-FY 10-K row are dropped');
assert.equal(rev[0].frame, undefined, 'SEC frame is not stored');
assert.deepEqual(Object.keys(rev[0]).sort(), ['accn', 'end', 'filed', 'form', 'fp', 'fy', 'start', 'val']);
assert.equal(compact.facts['us-gaap'].Revenues.units.EUR, undefined, 'only USD facts');
assert.equal(compact.facts['us-gaap'].AccountsPayableCurrent, undefined, 'only the quarter concepts');
assert.equal(compact.facts['us-gaap'].OperatingIncomeLoss.units.USD.length, 1);
assert.equal(compact.lastQuarterPeriod, '2026-12-31');
assert.equal(compact.fetchedAt, '2026-12-12T12:00:00Z');
assert.equal(latestQuarterFiled(compact), '2027-02-01');
assert.throws(() => compactSecQuarters({ cik: 'x', facts: {} }, 'now'), /invalid SEC companyfacts shape/);
assert.throws(() => compactSecQuarters(null, 'now'), /invalid SEC companyfacts shape/);

const map = manifestTickerMap({ '0000000007': { ticker: 'Z', tickers: ['Z', 'ZG'] }, '0000000008': { ticker: 'OLD' },
  '0000000009': { ticker: null, tickers: [] } });
assert.deepEqual([...map.entries()].sort(), [['OLD', '0000000008'], ['Z', '0000000007'], ['ZG', '0000000007']],
  'share classes map to one CIK, older entries by ticker, an emptied entry maps nothing');
console.log('sec-quarter-store: compact filter and ticker map green');
