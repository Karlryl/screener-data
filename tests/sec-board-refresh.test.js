'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { main, selectTargetedBoardTickers, latestQuarterPeriod } = require('../pull-sec-xbrl.js');
const { compactSecQuarters } = require('../lib/sec-quarter-store.js');
const { parseFormIndex } = require('../lib/sec-daily-index.js');
const fixture = require('./fixtures/sec-xbrl/targeted-refresh.json');
// SEC publishes company.*.idx only since 07.12.2026 (form.*.idx answers 403); the board refresh reads the company layout.
const formIndex = fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-quarters', 'company-20261211.idx'), 'utf8');
const blankIndex = formIndex.split(/\r?\n/).slice(0, 11).join('\n');
const { isDailyIndexText } = require('../lib/sec-daily-index.js');
assert.equal(isDailyIndexText(blankIndex), true, 'header-only company index is a valid empty day');
assert.equal(isDailyIndexText('<html>Access Denied</html>'), false, 'an error page is not an index');
const oldLayout = parseFormIndex(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-quarters', 'form-20261211.idx'), 'utf8'));
assert.deepEqual(oldLayout.map(x => x.form + ':' + x.cik), ['10-Q:0000000004', '8-K:0000000003', '10-K/A:0000000099'],
  'the form.idx layout parses to the same rows');
const real = parseFormIndex(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-quarters', 'company-20261210-excerpt.idx'), 'utf8'));
assert.deepEqual(real.filter(x => x.form === '10-Q').map(x => x.cik), ['0002124080', '0000885245'],
  'real company.idx excerpt of 10.12.2026: 10-Q rows found at the form column');
assert.ok(real.some(x => x.form === '4') && real.some(x => x.form === 'SCHEDULE 13G/A'),
  'numeric and multi-word form types parse');
const rows = parseFormIndex(formIndex);
assert.equal(rows.find(x => x.form === '10-Q').cik, '0000000004');
assert.equal(rows.find(x => x.form === '8-K').cik, '0000000003');
assert.equal(rows.find(x => x.form === '10-K/A').cik, '0000000099');
const manifest = { entries: structuredClone(fixture.entries), lastIndexDay: '2026-12-10',
  retryIndexDays: [], pendingCiks: {} };
const selected = selectTargetedBoardTickers(fixture.tickers, manifest, fixture.calendar,
  fixture.lagTickers, fixture.today, () => true, new Set(['0000000004']));
assert.deepEqual(selected.map(x => x.ticker), fixture.expectedSelection,
  '10-Q filer first, lag and earnings second; 8-K-only and old periods excluded');
assert.equal(selectTargetedBoardTickers(fixture.tickers, manifest, {}, [], fixture.today, () => false).length,
  fixture.tickers.length, 'an empty compact cache backfills every board CIK before the CLI cap');
const firstRun = Array.from({ length: 225 }, (_, i) => ({ ticker: 'T' + i, cik: String(i + 100).padStart(10, '0') }));
assert.equal(selectTargetedBoardTickers(firstRun, { entries: {} }, {}, firstRun.map(x => x.ticker),
  fixture.today, () => false).length, 225, 'the secondary priority cap never truncates an empty-cache backfill');
const fact = { cik: 4, facts: { 'us-gaap': { Revenues: { units: { USD: [
  { form: '10-Q', start: '2026-07-01', end: '2026-09-30', val: 4,
    filed: '2026-12-11', accn: '0000000004-26-000001', fy: 2026, fp: 'Q3' },
] } } } } };
assert.equal(latestQuarterPeriod(fact), '2026-09-30');
const temp = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'sec-board-refresh-'));
const cacheDir = path.join(temp, 'cache'), historyDir = path.join(temp, 'history');
fs.mkdirSync(cacheDir); fs.mkdirSync(path.join(historyDir, '2026-12-11'), { recursive: true });
fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({
  cohort: { profitable: fixture.tickers.map(x => ({ ticker: x.ticker })), unprofitable: [] },
}));
fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify(manifest));
const compact = compactSecQuarters(fact, '2026-12-01T10:00:00Z');
for (const x of fixture.tickers) fs.writeFileSync(path.join(cacheDir, x.cik + '.json'), JSON.stringify(compact));
const oldBody = fs.readFileSync(path.join(cacheDir, '0000000004.json'), 'utf8');
const requested = [], sleeps = [];
let indexFail = true, companyFail = true;
const get = async (url, _ifModified, _depth, compressed) => {
  assert.equal(compressed, true, 'daily index and companyfacts request compressed responses');
  if (url.includes('/company.')) {
    if (url.includes('20261208') && indexFail) return { notFound: true };
    if (url.includes('20261209') && indexFail) { const e = new Error('HTTP 403'); e.statusCode = 403; throw e; }
    return { body: url.includes('20261211') ? formIndex : blankIndex };
  }
  requested.push(url);
  if (url.includes('0000000004') && companyFail) throw new Error('test outage');
  return { body: JSON.stringify({ ...fact, cik: Number(url.match(/CIK(\d+)\.json/)[1]) }), lastModified: null };
};
(async () => {
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '2'],
    fetchSecTickers: async () => new Map(fixture.tickers.map(x => [x.ticker, x])),
    calendar: fixture.calendar, lagTickers: fixture.lagTickers, get,
    sleep: async ms => { sleeps.push(ms); },
  });
  const updated = JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8'));
  assert.deepEqual(requested.map(x => x.match(/CIK(\d+)\.json/)[1]),
    ['0000000004', '0000000001'], '10-Q and lag priority respect the request cap');
  assert.equal(fs.readFileSync(path.join(cacheDir, '0000000004.json'), 'utf8'), oldBody,
    'failed fetch preserves old compact entry');
  assert.equal(updated.summary.errors, 1);
  assert.equal(updated.summary.pulled, 1);
  assert.equal(updated.summary.indexErrors, 2);
  assert.deepEqual(updated.retryIndexDays, ['2026-12-08', '2026-12-09'],
    '404 and 403 index days are retained for retry');
  assert.ok(sleeps.length >= 7 && sleeps.every(x => x === 200), 'all SEC requests stay at five per second');
  indexFail = false; companyFail = false;
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '2'],
    fetchSecTickers: async () => new Map(fixture.tickers.map(x => [x.ticker, x])),
    calendar: fixture.calendar, lagTickers: fixture.lagTickers, get, sleep: async () => {},
  });
  const retried = JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8'));
  assert.deepEqual(retried.retryIndexDays, [], '403 and 404 days were retried and consumed');
  assert.equal(retried.entries['0000000004'].lastQuarterFiled, '2026-12-11');
  assert.notEqual(fs.readFileSync(path.join(cacheDir, '0000000004.json'), 'utf8'), oldBody);
  const output = path.join(temp, 'step-output');
  const priorOutput = process.env.GITHUB_OUTPUT;
  process.env.GITHUB_OUTPUT = output;
  try {
    await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'),
      argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '2225'],
      fetchSecTickers: async () => new Map(fixture.tickers.map(x => [x.ticker, x])),
      calendar: {}, lagTickers: [], get, sleep: async () => {},
    });
  } finally {
    if (priorOutput === undefined) delete process.env.GITHUB_OUTPUT; else process.env.GITHUB_OUTPUT = priorOutput;
  }
  assert.equal(fs.readFileSync(output, 'utf8').trim(), 'changed=false', 'unchanged store skips the Actions cache save');
  const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'daily-pull.yml'), 'utf8');
  assert.ok(workflow.includes('external-data/sec-quarters') && workflow.includes('--board-targeted --max 2225') &&
    workflow.includes("steps.sec_quarter_refresh.outputs.changed == 'true'"));
  // The refresh step has its own 10-minute cap, and the scoring job keeps room for it: the job ran up to 27.5 minutes
  // on 10.-12.12.2026, so a job cap of 30 could be hit and would skip the board publish.
  const job = workflow.slice(workflow.indexOf('\n  scoring:'), workflow.indexOf('\n    steps:', workflow.indexOf('\n  scoring:')) + 1);
  const jobCap = Number(/\n    timeout-minutes: (\d+)/.exec(job)?.[1]);
  const step = workflow.slice(workflow.indexOf('name: Refresh reported US board quarters from SEC'), workflow.indexOf('run: node pull-sec-xbrl.js --board-targeted'));
  const stepCap = Number(/timeout-minutes: (\d+)/.exec(step)?.[1]);
  assert.equal(stepCap, 10, 'SEC refresh step cap');
  assert.ok(jobCap >= 28 + stepCap, 'scoring job cap ' + jobCap + ' leaves no room for the SEC refresh step');
  const legacy = { ticker: 'LEGACY', cik: '0000000006' };
  fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({
    cohort: { profitable: [legacy], unprofitable: [] },
  }));
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify({ entries: {
    [legacy.cik]: { ticker: legacy.ticker, fetchedAt: '2026-12-01T10:00:00Z', lastQuarterPeriod: '2026-06-30' },
  }, lastIndexDay: '2026-12-10', retryIndexDays: [], pendingCiks: {} }));
  fs.writeFileSync(path.join(cacheDir, legacy.cik + '.json'), JSON.stringify(compact));
  let recovered = false;
  const legacyIndex = blankIndex + '\n' + 'Legacy Inc'.padEnd(62) + '10-Q'.padEnd(17) + '6'.padEnd(12) + '20261211    edgar/data/6/0000000006-26-000001.txt\n';
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '1'],
    fetchSecTickers: async () => new Map(), calendar: {}, lagTickers: [], sleep: async () => {},
    get: async url => { if (url.includes('/company.')) return { body: url.includes('20261211') ? legacyIndex : blankIndex };
      recovered = url.includes(legacy.cik); return { body: JSON.stringify({ ...fact, cik: 6 }) }; },
  });
  assert.equal(recovered, true, 'manifest CIK remains eligible when ticker list is unavailable');
  // Time budget counts from process start (the step timeout is 10 minutes): a spent budget fetches nothing,
  // still writes the manifest, and a filed CIK that stayed pending longer than 14 days is dropped.
  const staleManifest = JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8'));
  staleManifest.pendingCiks = { [legacy.cik]: '2026-11-20' };
  staleManifest.pendingSince = { [legacy.cik]: '2026-11-20' };
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify(staleManifest));
  const lateRequests = [], lateIndex = [];
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'), startedAt: 0,
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => new Map(), calendar: {}, lagTickers: [legacy.ticker], sleep: async () => {},
    get: async url => { if (url.includes('/company.')) { lateIndex.push(url); return { body: blankIndex }; }
      lateRequests.push(url); return { body: JSON.stringify({ ...fact, cik: 6 }) }; },
  });
  const late = JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8'));
  assert.deepEqual(lateRequests, [], 'a spent time budget starts no companyfacts request');
  // Codex review of 421dbffde1 (P2): the budget also holds the index loop; unread days wait as retries.
  assert.deepEqual(lateIndex, [], 'a spent time budget reads no daily index');
  assert.ok(late.retryIndexDays.length > 0, 'the unread index days are kept for the next run');
  assert.equal(late.summary.selected, 1, 'the manifest is still written with the selection');
  assert.deepEqual(late.pendingCiks, {}, 'a filing pending for more than 14 days is dropped');
  assert.equal(late.summary.pendingExpired, 1);
  assert.deepEqual(late.pendingSince, {}, 'the start day goes with the expired filing');
  // Codex review of 421dbffde1 (P2): companyfacts fetched after the filing day but still without the filing
  // (lastQuarterFiled older than the filing) keeps the filer pending; the fetch day alone proves nothing.
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify({ entries: {
    [legacy.cik]: { ticker: legacy.ticker, fetchedAt: '2026-12-11T01:00:00Z', lastQuarterPeriod: '2026-06-30', lastQuarterFiled: '2026-08-01' },
  }, lastIndexDay: '2026-12-09', retryIndexDays: [], pendingCiks: {} }));
  const staleFetch = [];
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'), startedAt: Date.now(),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => new Map(), calendar: {}, lagTickers: [], sleep: async () => {},
    get: async url => { if (url.includes('/company.')) return { body: url.includes('20261210') ? legacyIndex : blankIndex };
      staleFetch.push(url); return { body: JSON.stringify({ ...fact, cik: 6 }) }; },
  });
  assert.ok(staleFetch.some(u => u.includes(legacy.cik)), 'a filing newer than the stored content is fetched although fetchedAt is later');
  // Codex review of 86271d17c8 (P2): two board tickers of one CIK (Z and ZG) are fetched once and both stay mapped.
  const shared = [{ ticker: 'Z', cik: '0000000007' }, { ticker: 'ZG', cik: '0000000007' }];
  fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({ cohort: { profitable: shared, unprofitable: [] } }));
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify({ entries: {}, lastIndexDay: '2026-12-10', retryIndexDays: [], pendingCiks: {} }));
  const sharedFetch = [];
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'), startedAt: Date.now(),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => new Map(shared.map(x => [x.ticker, x])), calendar: {}, lagTickers: [], sleep: async () => {},
    get: async url => { if (url.includes('/company.')) return { body: blankIndex }; sharedFetch.push(url); return { body: JSON.stringify({ ...fact, cik: 7 }) }; },
  });
  const sharedManifest = JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8'));
  assert.equal(sharedFetch.length, 1, 'one companyfacts request per CIK');
  assert.deepEqual(sharedManifest.entries['0000000007'].tickers, ['Z', 'ZG'], 'both board tickers of the CIK are kept');
  const { manifestTickerMap } = require('../lib/sec-quarter-store.js');
  const map = manifestTickerMap(sharedManifest.entries);
  assert.equal(map.get('Z'), '0000000007'); assert.equal(map.get('ZG'), '0000000007', 'ZG still finds its SEC quarters');
  assert.equal(manifestTickerMap({ '0000000008': { ticker: 'OLD' } }).get('OLD'), '0000000008', 'an older entry without tickers still maps');
  // Codex review of 6d977afae8 (P2): the stored entry knows only Z; ZG joins the board. No filing, no earnings and no
  // lag trigger a fetch, yet ZG must be mapped in the same run and the changed flag must save the cache.
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify({ entries: {
    '0000000007': { ticker: 'Z', tickers: ['Z'], fetchedAt: '2026-12-11T01:00:00Z', lastQuarterPeriod: '2026-09-30', lastQuarterFiled: '2026-11-01' },
  }, lastIndexDay: '2026-12-10', retryIndexDays: [], pendingCiks: {} }));
  fs.writeFileSync(path.join(cacheDir, '0000000007.json'), JSON.stringify(compact));
  const zgFetch = [], zgOutput = path.join(temp, 'step-output-zg');
  process.env.GITHUB_OUTPUT = zgOutput;
  try {
    await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'), startedAt: Date.now(),
      argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
      fetchSecTickers: async () => new Map(shared.map(x => [x.ticker, x])), calendar: {}, lagTickers: [], sleep: async () => {},
      get: async url => { if (url.includes('/company.')) return { body: blankIndex }; zgFetch.push(url); return { body: JSON.stringify({ ...fact, cik: 7 }) }; },
    });
  } finally {
    if (priorOutput === undefined) delete process.env.GITHUB_OUTPUT; else process.env.GITHUB_OUTPUT = priorOutput;
  }
  const zgManifest = JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8'));
  assert.deepEqual(zgFetch, [], 'no companyfacts request without a trigger');
  assert.deepEqual(zgManifest.entries['0000000007'].tickers, ['Z', 'ZG'], 'ZG is mapped without a refetch');
  assert.equal(manifestTickerMap(zgManifest.entries).get('ZG'), '0000000007');
  assert.equal(fs.readFileSync(zgOutput, 'utf8').trim(), 'changed=true', 'the new mapping saves the Actions cache');
  // ZG leaves the board for a day: the stored mapping is kept (no daily flip-flop, no change, no cache save).
  fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({ cohort: { profitable: [shared[0]], unprofitable: [] } }));
  const keepOutput = path.join(temp, 'step-output-keep');
  process.env.GITHUB_OUTPUT = keepOutput;
  try {
    await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'), startedAt: Date.now(),
      argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
      fetchSecTickers: async () => new Map(shared.map(x => [x.ticker, x])), calendar: {}, lagTickers: [], sleep: async () => {},
      get: async url => { if (url.includes('/company.')) return { body: blankIndex }; throw new Error('unexpected fetch ' + url); },
    });
  } finally {
    if (priorOutput === undefined) delete process.env.GITHUB_OUTPUT; else process.env.GITHUB_OUTPUT = priorOutput;
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8')).entries['0000000007'].tickers, ['Z', 'ZG']);
  assert.equal(fs.readFileSync(keepOutput, 'utf8').trim(), 'changed=false', 'an unchanged mapping does not save the cache');
  // A reused ticker: SEC now lists ZG under another CIK. It leaves the old entry, so ZG never maps to two firms.
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'), startedAt: Date.now(),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => new Map([['Z', shared[0]], ['ZG', { ticker: 'ZG', cik: '0000000009' }]]),
    calendar: {}, lagTickers: [], sleep: async () => {},
    get: async url => { if (url.includes('/company.')) return { body: blankIndex }; throw new Error('unexpected fetch ' + url); },
  });
  const moved = JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8'));
  assert.deepEqual(moved.entries['0000000007'].tickers, ['Z'], 'a ticker SEC assigns to another CIK is dropped');
  assert.equal(manifestTickerMap(moved.entries).get('ZG'), undefined, 'ZG no longer reads the old firm\'s SEC quarters');
  // Without the SEC ticker list nothing is rewritten (the fallback cannot tell a reused ticker).
  const noList = JSON.stringify(moved.entries);
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'), startedAt: Date.now(),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => new Map(), calendar: {}, lagTickers: [], sleep: async () => {},
    get: async url => { if (url.includes('/company.')) return { body: blankIndex }; throw new Error('unexpected fetch ' + url); },
  });
  assert.equal(JSON.stringify(JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8')).entries), noList);
  // Codex review of 03e7c47c (P2, 1): an index read late after an outage finds a filing of 20.11. on 12.12.; it is
  // fetched, not dropped, because the 14 days count from the day it was first seen.
  const late2 = { ticker: 'LATE', cik: '0000000010' };
  fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({ cohort: { profitable: [late2], unprofitable: [] } }));
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify({ entries: {
    [late2.cik]: { ticker: late2.ticker, tickers: [late2.ticker], fetchedAt: '2026-11-01T10:00:00Z', lastQuarterPeriod: '2026-06-30', lastQuarterFiled: '2026-08-01' },
  }, lastIndexDay: '2026-12-11', retryIndexDays: ['2026-11-20'], pendingCiks: {} }));
  fs.writeFileSync(path.join(cacheDir, late2.cik + '.json'), JSON.stringify(compact));
  const lateRow = blankIndex + '\n' + 'Late Inc'.padEnd(62) + '10-Q'.padEnd(17) + '10'.padEnd(12) + '20261120    edgar/data/10/0000000010-26-000001.txt\n';
  const late2Fetch = [];
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'), startedAt: Date.now(),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => new Map([[late2.ticker, late2]]), calendar: {}, lagTickers: [], sleep: async () => {},
    get: async url => { if (url.includes('/company.')) return { body: url.includes('20261120') ? lateRow : blankIndex };
      late2Fetch.push(url); return { body: JSON.stringify({ ...fact, cik: 10 }) }; },
  });
  assert.ok(late2Fetch.some(u => u.includes(late2.cik)), 'a filing first read 22 days after filing is still fetched');
  // Codex review of 03e7c47c (P2, 2): a stored firm off the board on 08.12. files a 10-Q; it returns on 12.12., outside
  // the two-day look-back. The filing stayed pending while it was away and is fetched on return.
  const away = { ticker: 'AWAY', cik: '0000000011' };
  const other = { ticker: 'OTHER', cik: '0000000012' };
  fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({ cohort: { profitable: [other], unprofitable: [] } }));
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify({ entries: {
    [away.cik]: { ticker: away.ticker, tickers: [away.ticker], fetchedAt: '2026-12-01T10:00:00Z', lastQuarterPeriod: '2026-06-30', lastQuarterFiled: '2026-08-01' },
    [other.cik]: { ticker: other.ticker, tickers: [other.ticker], fetchedAt: '2026-12-01T10:00:00Z', lastQuarterPeriod: '2026-09-30', lastQuarterFiled: '2026-11-01' },
  }, lastIndexDay: '2026-12-07', retryIndexDays: [], pendingCiks: {} }));
  fs.writeFileSync(path.join(cacheDir, away.cik + '.json'), JSON.stringify(compact));
  fs.writeFileSync(path.join(cacheDir, other.cik + '.json'), JSON.stringify(compact));
  const awayRow = blankIndex + '\n' + 'Away Inc'.padEnd(62) + '10-Q'.padEnd(17) + '11'.padEnd(12) + '20261208    edgar/data/11/0000000011-26-000001.txt\n';
  const awayFetch = [];
  const awayGet = async url => { if (url.includes('/company.')) return { body: url.includes('20261208') ? awayRow : blankIndex };
    awayFetch.push(url); return { body: JSON.stringify({ ...fact, cik: Number(url.match(/CIK(\d+)\.json/)[1]) }) }; };
  const both = new Map([[away.ticker, away], [other.ticker, other]]);
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date('2026-12-08T12:00:00Z'), startedAt: Date.now(),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => both, calendar: {}, lagTickers: [], sleep: async () => {}, get: awayGet });
  assert.deepEqual(awayFetch, [], 'off the board: no fetch');
  assert.equal(JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8')).pendingCiks[away.cik], '2026-12-08',
    'the filing of a stored firm off the board stays pending');
  fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({ cohort: { profitable: [other, away], unprofitable: [] } }));
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'), startedAt: Date.now(),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => both, calendar: {}, lagTickers: [], sleep: async () => {}, get: awayGet });
  assert.ok(awayFetch.some(u => u.includes(away.cik)), 'the firm is fetched on its return');
  // A lag found in SEC XBRL itself cannot be closed by a refetch; only exchange and earnings-calendar lags take a
  // priority slot, so they never crowd out earnings-driven refreshes (about 137 SEC-lag firms on 13.12.).
  const { lagTickersFromReport } = require('../pull-sec-xbrl.js');
  assert.deepEqual(lagTickersFromReport({ tickers: ['A', 'B', 'C'], rows: [
    { ticker: 'A', source: 'sec-xbrl' }, { ticker: 'B', source: 'exchange' }, { ticker: 'C', source: 'earnings-calendar' },
    { ticker: 'B', source: 'sec-xbrl' }] }), ['B', 'C']);
  assert.deepEqual(lagTickersFromReport({ tickers: ['A'] }), [], 'a report without rows prioritises nothing');
  assert.deepEqual(lagTickersFromReport(null), []);
  const lagPath = path.join(temp, 'lag.json');
  fs.writeFileSync(lagPath, JSON.stringify({ rows: [{ ticker: 'Z', source: 'sec-xbrl' }] }));
  fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({ cohort: { profitable: [shared[0]], unprofitable: [] } }));
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify({ entries: {
    '0000000007': { ticker: 'Z', tickers: ['Z'], fetchedAt: '2026-12-11T01:00:00Z', lastQuarterPeriod: '2026-09-30', lastQuarterFiled: '2026-11-01' },
  }, lastIndexDay: '2026-12-11', retryIndexDays: [], pendingCiks: {} }));
  const lagFetch = [];
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'), startedAt: Date.now(), lagReportPath: lagPath,
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => new Map([['Z', shared[0]]]), calendar: {}, sleep: async () => {},
    get: async url => { if (url.includes('/company.')) return { body: blankIndex }; lagFetch.push(url); return { body: JSON.stringify({ ...fact, cik: 7 }) }; } });
  assert.deepEqual(lagFetch, [], 'an SEC-sourced lag row from the report file triggers no refetch');
  fs.writeFileSync(lagPath, JSON.stringify({ rows: [{ ticker: 'Z', source: 'earnings-calendar' }] }));
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date(fixture.today + 'T12:00:00Z'), startedAt: Date.now(), lagReportPath: lagPath,
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => new Map([['Z', shared[0]]]), calendar: {}, sleep: async () => {},
    get: async url => { if (url.includes('/company.')) return { body: blankIndex }; lagFetch.push(url); return { body: JSON.stringify({ ...fact, cik: 7 }) }; } });
  assert.equal(lagFetch.length, 1, 'a calendar lag from the report file triggers one refetch');

  // Codex review of c064f302 (P2, 1): a 10-Q/A filed on the same day as the stored 10-Q is a new filing. It is judged by
  // its accession number, it stays pending until companyfacts carries it, and a known accession is never re-marked.
  const same = { ticker: 'SAME', cik: '0000000013' };
  fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({ cohort: { profitable: [same], unprofitable: [] } }));
  const sameFact = (accn, form) => ({ form, start: '2026-07-01', end: '2026-09-30', val: 13, filed: '2026-12-11', accn, fy: 2026, fp: 'Q3' });
  const sameBody = facts => JSON.stringify({ cik: 13, facts: { 'us-gaap': { Revenues: { units: { USD: facts } } } } });
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify({ entries: {
    [same.cik]: { ticker: same.ticker, tickers: [same.ticker], fetchedAt: '2026-12-11T20:00:00Z', lastQuarterPeriod: '2026-09-30',
      lastQuarterFiled: '2026-12-11', filedDay: '2026-12-11', filedAccns: ['0000000013-26-000001'] },
  }, lastIndexDay: '2026-12-10', retryIndexDays: [], pendingCiks: {} }));
  fs.writeFileSync(path.join(cacheDir, same.cik + '.json'), JSON.stringify(compact));
  const sameRows = blankIndex + '\n' +
    'Same Inc'.padEnd(62) + '10-Q'.padEnd(17) + '13'.padEnd(12) + '20261211    edgar/data/13/0000000013-26-000001.txt\n' +
    'Same Inc'.padEnd(62) + '10-Q/A'.padEnd(17) + '13'.padEnd(12) + '20261211    edgar/data/13/0000000013-26-000002.txt\n';
  let sameFacts = [sameFact('0000000013-26-000001', '10-Q')];
  const sameFetch = [];
  const sameRun = () => main({ cacheDir, boardHistoryDir: historyDir, now: new Date('2026-12-12T12:00:00Z'), startedAt: Date.now(),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => new Map([[same.ticker, same]]), calendar: {}, lagTickers: [], sleep: async () => {},
    get: async url => { if (url.includes('/company.')) return { body: url.includes('20261211') ? sameRows : blankIndex };
      sameFetch.push(url); return { body: sameBody(sameFacts) }; } });
  await sameRun();
  let sameManifest = JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8'));
  assert.equal(sameFetch.length, 1, 'a same-day amendment is fetched');
  assert.equal(sameManifest.pendingCiks[same.cik], '2026-12-11', 'companyfacts without the amendment keeps it pending');
  sameFacts = [...sameFacts, sameFact('0000000013-26-000002', '10-Q/A')];
  sameManifest.retryIndexDays = ['2026-12-11'];
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify(sameManifest));
  await sameRun();
  sameManifest = JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8'));
  assert.equal(sameFetch.length, 2, 'still pending: fetched again');
  assert.equal(sameManifest.pendingCiks[same.cik], undefined, 'the amendment arrived: no longer pending');
  assert.deepEqual(sameManifest.entries[same.cik].filedAccns, ['0000000013-26-000001', '0000000013-26-000002']);
  sameManifest.retryIndexDays = ['2026-12-11'];
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify(sameManifest));
  await sameRun();
  assert.equal(sameFetch.length, 2, 'both accessions stored: re-reading the index marks nothing');

  // Codex review of c064f302 (P2, 2): a newer filing found while an older one waits gets its own 14 days. Pending since
  // 27.11., the index of 04.12. is read late on 12.12.: the new filing is fetched, not expired with the old one.
  const wait = { ticker: 'WAIT', cik: '0000000014' };
  fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({ cohort: { profitable: [wait], unprofitable: [] } }));
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify({ entries: {
    [wait.cik]: { ticker: wait.ticker, tickers: [wait.ticker], fetchedAt: '2026-11-27T20:00:00Z', lastQuarterPeriod: '2026-06-30', lastQuarterFiled: '2026-08-01' },
  }, lastIndexDay: '2026-12-11', retryIndexDays: ['2026-12-04'], pendingCiks: { [wait.cik]: '2026-11-27' }, pendingSince: { [wait.cik]: '2026-11-27' } }));
  fs.writeFileSync(path.join(cacheDir, wait.cik + '.json'), JSON.stringify(compact));
  const waitRow = blankIndex + '\n' + 'Wait Inc'.padEnd(62) + '10-Q'.padEnd(17) + '14'.padEnd(12) + '20261204    edgar/data/14/0000000014-26-000003.txt\n';
  const waitFetch = [];
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date('2026-12-12T12:00:00Z'), startedAt: Date.now(),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => new Map([[wait.ticker, wait]]), calendar: {}, lagTickers: [], sleep: async () => {},
    get: async url => { if (url.includes('/company.')) return { body: url.includes('20261204') ? waitRow : blankIndex };
      waitFetch.push(url); return { body: JSON.stringify({ ...fact, cik: 14 }) }; } });
  const waited = JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8'));
  assert.ok(waitFetch.some(u => u.includes(wait.cik)), 'the newer filing is fetched');
  assert.equal(waited.summary.pendingExpired, 0, 'the newer filing does not expire with the older one');

  // Codex review of c064f302 (P2, 3): permanently failing old index days never crowd out the newest days. The recent
  // window is always read; retries older than 30 days are dropped with a count (as in scripts/fcf-ttm-overlay.js).
  const crowd = { ticker: 'CROWD', cik: '0000000015' };
  fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({ cohort: { profitable: [crowd], unprofitable: [] } }));
  fs.writeFileSync(path.join(cacheDir, crowd.cik + '.json'), JSON.stringify(compact));
  const oldDays = [];
  for (let t = Date.parse('2026-12-04'); oldDays.length < 40; t -= 86400000) {
    const d = new Date(t).toISOString().slice(0, 10), w = new Date(t).getUTCDay();
    if (w !== 0 && w !== 6) oldDays.push(d);
  }
  fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify({ entries: {
    [crowd.cik]: { ticker: crowd.ticker, tickers: [crowd.ticker], fetchedAt: '2026-12-11T20:00:00Z', lastQuarterPeriod: '2026-09-30', lastQuarterFiled: '2026-11-01' },
  }, lastIndexDay: '2026-12-10', retryIndexDays: oldDays.sort(), pendingCiks: {} }));
  const crowdIndex = [];
  await main({ cacheDir, boardHistoryDir: historyDir, now: new Date('2026-12-12T09:00:00Z'), startedAt: Date.now(),
    argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'],
    fetchSecTickers: async () => new Map([[crowd.ticker, crowd]]), calendar: {}, lagTickers: [], sleep: async () => {},
    get: async url => { if (url.includes('/company.')) { crowdIndex.push(url); if (!url.includes('20261211')) return { notFound: true }; return { body: blankIndex }; }
      return { body: JSON.stringify({ ...fact, cik: 15 }) }; } });
  const crowded = JSON.parse(fs.readFileSync(path.join(cacheDir, '_manifest.json'), 'utf8'));
  assert.ok(crowdIndex.some(u => u.includes('20261211')), 'Friday\x27s index is read on Saturday despite 40 failing old days');
  assert.equal(crowded.lastIndexDay, '2026-12-11');
  assert.ok(crowded.retryIndexDays.every(d => d >= '2026-11-12'), 'retry days older than 30 days are dropped');
  assert.ok(crowded.summary.retryDropped > 0, 'dropped retry days are counted');
  assert.ok(crowdIndex.length <= 30, 'at most 30 index requests per run');
  console.log('sec-board-refresh: index filing selection, 403 retry, cap, rate and cache preservation green');
})().catch(e => { console.error(e); process.exitCode = 1; });
