'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { main, selectTargetedBoardTickers, latestQuarterPeriod } = require('../pull-sec-xbrl.js');
const fixture = require('./fixtures/sec-xbrl/targeted-refresh.json');
const manifest = { entries: structuredClone(fixture.entries) };
const selected = selectTargetedBoardTickers(fixture.tickers, manifest, fixture.calendar,
  fixture.lagTickers, fixture.today, () => true);
assert.deepEqual(selected.map(x => x.ticker), fixture.expectedSelection,
  'lag and earnings get priority; fresh periods are excluded');
const fact = { facts: { 'us-gaap': { Revenues: { units: { USD: [
  { form: '10-Q', start: '2026-07-01', end: '2026-09-30', val: 4, filed: '2026-11-01' },
] } } } } };
assert.equal(latestQuarterPeriod(fact), '2026-09-30');
const temp = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'sec-board-refresh-'));
const cacheDir = path.join(temp, 'cache'), historyDir = path.join(temp, 'history');
fs.mkdirSync(cacheDir); fs.mkdirSync(path.join(historyDir, '2026-12-11'), { recursive: true });
fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({
  cohort: { profitable: fixture.tickers.map(x => ({ ticker: x.ticker })), unprofitable: [] },
}));
fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify(manifest));
for (const x of fixture.tickers) fs.writeFileSync(path.join(cacheDir, x.cik + '.json'), JSON.stringify(fact));
const oldBody = fs.readFileSync(path.join(cacheDir, fixture.tickers[0].cik + '.json'), 'utf8');
const requested = [], sleeps = [];
main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'),
  argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '2'],
  fetchSecTickers: async () => new Map(fixture.tickers.map(x => [x.ticker, x])),
  calendar: fixture.calendar, lagTickers: fixture.lagTickers,
  get: async url => { requested.push(url); if (url.includes(fixture.tickers[0].cik)) throw new Error('test outage');
    return { body: JSON.stringify(fact), lastModified: null }; },
  sleep: async ms => { sleeps.push(ms); },
}).then(async () => {
  const updated = JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8'));
  assert.deepEqual(requested.map(x => x.match(/CIK(\d+)\.json/)[1]),
    [fixture.tickers[0].cik, fixture.tickers[1].cik], 'request cap and priority hold');
  assert.equal(fs.readFileSync(path.join(cacheDir, fixture.tickers[0].cik + '.json'), 'utf8'), oldBody,
    'failed fetch preserves old companyfacts');
  assert.equal(updated.summary.errors, 1);
  assert.equal(updated.summary.pulled, 1);
  assert.deepEqual(sleeps, [200, 200, 200], 'ticker-list request and companyfacts stay at five per second');
  const legacy = { ticker: 'LEGACY', cik: '0000000006' };
  fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({
    cohort: { profitable: [legacy], unprofitable: [] },
  }));
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify({ entries: {
    [legacy.cik]: { ticker: legacy.ticker, fetchedAt: '2026-12-01T10:00:00Z', lastQuarterPeriod: '2026-06-30' },
  } }));
  fs.writeFileSync(path.join(cacheDir, legacy.cik + '.json'), JSON.stringify(fact));
  let recovered = false;
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '1'],
    fetchSecTickers: async () => new Map(), calendar: {}, lagTickers: [], sleep: async () => {},
    get: async url => { recovered = url.includes(legacy.cik); return { body: JSON.stringify(fact) }; },
  });
  assert.equal(recovered, true, 'a board CIK retained in the manifest is refreshed if absent from the current ticker list');
  console.log('sec-board-refresh: priority, cap, rate and failed-fetch cache preservation green');
}).catch(e => { console.error(e); process.exitCode = 1; });
