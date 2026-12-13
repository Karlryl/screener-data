'use strict';
const assert = require('node:assert/strict');
const { countQuarterLag, nextQuarter } = require('../scripts/board-quarter-lag.js');
const input = [{ board: 'consumer-staples', ticker: 'TEST', series: {
  revenueQ: [{ period: '2026-06-30', value: 100 }],
  grossProfitQ: [{ period: '2026-06-30', value: 40 }],
} }];
const reported = process.argv.includes('--break') ? '2026-06-30' : '2026-09-30';
const result = countQuarterLag(input, () => [{ source: 'sec-xbrl', field: 'revenueQ', period: reported }]);
assert.equal(result.tickerCount, 1, 'a reported newer quarter must be counted');
assert.equal(result.byBoard['consumer-staples'].bySource['sec-xbrl'], 1);
assert.deepEqual(result.tickers, ['TEST']);
assert.equal(result.rows[0].storedPeriod, '2026-06-30');
assert.equal(result.rows[0].reportedPeriod, '2026-09-30');
assert.equal(countQuarterLag([{ board: 'consumer-staples', ticker: 'EMPTY', series: {
  revenueQ: [], grossProfitQ: [] } }], () => [{ source: 'sec-xbrl', field: 'revenueQ', period: '2026-09-30' }]).tickerCount, 1,
  'a wholly missing stored quarter also lags a confirmed source');
assert.equal(countQuarterLag(input, () => [{ source: 'sec-xbrl', field: 'revenueQ', period: '2026-07-02' }]).tickerCount, 0,
  'a shifted fiscal end is not a newer quarter');
assert.equal(nextQuarter('2026-08-31'), '2026-11-30');
console.log('board-quarter-lag: reported newer quarter counted; calendar month-end green');
