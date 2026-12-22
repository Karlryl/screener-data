'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { countQuarterLag, nextQuarter } = require('../scripts/board-quarter-lag.js');

const ROOT = path.join(__dirname, '..');
const input = [{ board: 'consumer-staples', ticker: 'TEST', series: {
  revenueQ: [{ period: '2026-06-30', value: 100 }],
  grossProfitQ: [{ period: '2026-06-30', value: 40 }],
} }];
const result = countQuarterLag(input, () => [{ source: 'sec-xbrl', field: 'revenueQ', period: '2026-09-30' }]);
assert.equal(result.tickerCount, 1, 'a reported newer quarter must be counted');
assert.equal(result.byBoard['consumer-staples'].bySource['sec-xbrl'], 1);
assert.deepEqual(result.tickers, ['TEST']);
assert.equal(result.rows[0].storedPeriod, '2026-06-30');
assert.equal(result.rows[0].reportedPeriod, '2026-09-30');
assert.equal(countQuarterLag(input, () => [{ source: 'sec-xbrl', field: 'revenueQ', period: '2026-06-30' }]).tickerCount, 0,
  'the same quarter is not a lag');
assert.equal(countQuarterLag([{ board: 'consumer-staples', ticker: 'EMPTY', series: {
  revenueQ: [], grossProfitQ: [] } }], () => [{ source: 'sec-xbrl', field: 'revenueQ', period: '2026-09-30' }]).tickerCount, 1,
  'a wholly missing stored quarter also lags a confirmed source');
assert.equal(countQuarterLag(input, () => [{ source: 'sec-xbrl', field: 'revenueQ', period: '2026-07-02' }]).tickerCount, 0,
  'a shifted fiscal end is not a newer quarter');
assert.equal(countQuarterLag(input, () => [{ source: 'sec-xbrl', field: 'revenueQ', period: '2026-07-14' }]).tickerCount, 0,
  'a fiscal end up to 15 days later is the same quarter');
assert.equal(countQuarterLag(input, () => [{ source: 'sec-xbrl', field: 'revenueQ', period: '2026-07-20' }]).tickerCount, 1,
  'one 20 days later is a newer quarter');
assert.equal(nextQuarter('2026-08-31'), '2026-11-30');
// Codex review of 2d1c4c84 (F5): a ticker behind its source on two boards is a row and a count on both boards; the
// global ticker count, bySource and the ticker list count it once.
{
  const two = countQuarterLag(['alpha', 'beta'].map(board => ({ board, ticker: 'T', series: { revenueQ: [{ period: '2026-06-30', value: 1 }] } })),
    () => [{ source: 'sec-xbrl', field: 'revenueQ', period: '2026-09-30' }]);
  assert.equal(two.byBoard.alpha.tickerCount, 1);
  assert.equal(two.byBoard.beta.tickerCount, 1, 'the second board counts the same ticker too');
  assert.equal(two.byBoard.beta.bySource['sec-xbrl'], 1);
  assert.deepEqual(two.rows.map(r => r.board), ['alpha', 'beta'], 'one row per board');
  assert.equal(two.tickerCount, 1, 'the global ticker count stays deduplicated');
  assert.equal(two.bySource['sec-xbrl'], 1);
  assert.deepEqual(two.tickers, ['T']);
  const again = countQuarterLag(['alpha', 'alpha'].map(board => ({ board, ticker: 'T', series: { revenueQ: [{ period: '2026-06-30', value: 1 }] } })),
    () => [{ source: 'sec-xbrl', field: 'revenueQ', period: '2026-09-30' }]);
  assert.equal(again.rows.length, 1, 'the same ticker twice on one board is one row');
}

// The watcher mirrors the unexported exchangeSeries of the sealed lib/exchange-quarter-check.js. The original is
// compiled here from its unchanged source with one test-only export and must agree on every CN and TW store company.
{
  const Module = require('module');
  const { exchangeQuarters } = require('../scripts/board-quarter-lag.js');
  const file = path.join(ROOT, 'lib', 'exchange-quarter-check.js');
  const original = new Module(file, module);
  original.filename = file;
  original.paths = Module._nodeModulePaths(path.dirname(file));
  original._compile(fs.readFileSync(file, 'utf8') + '\nmodule.exports.__exchangeSeries = exchangeSeries;\n', file);
  const { __exchangeSeries: exchangeSeries, loadStores } = original.exports;
  const stores = loadStores();
  let companies = 0, periods = 0;
  for (const [key, market] of [['cn', 'CN'], ['tw', 'TW']]) {
    assert.ok(stores[key], key + ' store loads');
    for (const ticker of Object.keys(stores[key].companies)) {
      const a = exchangeSeries(stores[key], market, ticker), b = exchangeQuarters(stores[key], market, ticker);
      companies++;
      assert.equal(b.why, a.why, ticker + ' why');
      if (a.why) continue;
      assert.deepEqual(b.lines, a.lines, ticker + ' lines');
      assert.deepEqual(b.quarters, a.quarters, ticker + ' quarters');
      for (const p of new Set(a.lines.flatMap(line => Object.keys(a.quarters[line])))) {
        periods++;
        const pa = a.provenance(p), pb = b.provenance(p);
        assert.deepEqual(pb && { noticeDate: pb.noticeDate, fetchedAt: pb.fetchedAt },
          pa && { noticeDate: pa.noticeDate || null, fetchedAt: pa.fetchedAt }, ticker + ' ' + p + ' provenance');
      }
    }
  }
  assert.ok(companies > 100 && periods > 1000, 'mirror compared on ' + companies + ' companies, ' + periods + ' periods');
  // Branches today's stores never reach: a newer run that re-read only the Q3 YTD (mixed vintages null the derived
  // quarter) and a confirmation whose own fetch time differs from its source run (CN provenance uses the source).
  const cn = structuredClone(stores.cn), probe = Object.keys(cn.companies).find(t => cn.companies[t].ytd?.['2026-09-30']?.length &&
    cn.companies[t].ytd?.['2026-06-30']?.length && exchangeSeries(cn, 'CN', t).quarters?.[exchangeSeries(cn, 'CN', t).lines[0]]?.['2026-09-30'] != null);
  assert.ok(probe, 'a CN company with a derived 2026-09-30 quarter');
  cn.sources['zz-probe'] = { fetchedAt: '2099-01-01T00:00:00.000Z', periods: ['2026-09-30'] };
  const q3 = cn.companies[probe].ytd['2026-09-30'].at(-1);
  q3.confirmedBy = [...(q3.confirmedBy || []), { src: q3.confirmedBy.at(-1).src, fetchedAt: '1999-01-01T00:00:00.000Z' }];
  const a = exchangeSeries(cn, 'CN', probe), b = exchangeQuarters(cn, 'CN', probe);
  assert.equal(a.quarters[a.lines[0]]['2026-09-30'], null, 'probe reaches the mixed-vintage rule');
  assert.deepEqual(b.quarters, a.quarters, 'mirror nulls the mixed-vintage quarter like the original');
  assert.equal(b.provenance('2026-09-30').fetchedAt, a.provenance('2026-09-30').fetchedAt, 'CN provenance from the source run');
  assert.notEqual(b.provenance('2026-09-30').fetchedAt, '1999-01-01T00:00:00.000Z');
  assert.deepEqual(exchangeQuarters({ companies: {} }, 'CN', 'X.SS'), { why: 'no-store-entry' });
  for (const [key, market, field, ticker] of [['cn', 'CN', 'ytd', probe], ['tw', 'TW', 'seasons', '6919.TW']]) {
    for (const [shape, value] of [['missing', undefined], ['null', null], ['array', []], ['number', 1], ['period not a list', { bad: {} }]]) {
      const company = { ...stores[key].companies[ticker], [field]: value };
      if (shape === 'missing') delete company[field];
      const store = { ...stores[key], companies: { ...stores[key].companies, [ticker]: company } };
      assert.deepEqual(exchangeQuarters(store, market, ticker), { why: 'store-entry-invalid' }, `${market} ${shape} is unreadable`);
    }
  }
  const emptyTw = Object.keys(stores.tw.companies).find(t => !Object.keys(stores.tw.companies[t].seasons).length);
  assert.ok(emptyTw, 'an intact TW entry with no observations exists');
  assert.equal(exchangeQuarters(stores.tw, 'TW', emptyTw).why, 'no-store-entry', 'an intact empty TW entry is not unreadable');

  // Codex review of cfdabfb8 (P2, 2): a history day picks the last observation known on that day; a later correction
  // (here a December restatement of 2451.TW Q3) must not remove the quarter as it was known on 12.12.
  const tw = structuredClone(stores.tw), twTicker = '2451.TW';
  const before = exchangeQuarters(stores.tw, 'TW', twTicker, '2026-12-12');
  assert.ok(before.quarters?.printed?.['2026-09-30'] != null, '2451.TW has a Q3 known on 12.12.');
  const q3list = tw.companies[twTicker].seasons['115Q3'];
  const restated = structuredClone(q3list.at(-1));
  // The observation known then was read again after 12.12.; its provenance stays the confirmation known on 12.12.
  q3list.at(-1).confirmedBy.push({ src: 'tw-zz-reread', fetchedAt: '2026-12-19T00:00:00.000Z', updateDate: 'x' });
  restated.columns = restated.columns.map(([label, v]) => [label, v + 1000]);
  restated.confirmedBy = [{ src: 'tw-zz-later', fetchedAt: '2026-12-20T00:00:00.000Z', updateDate: null }];
  q3list.push(restated);
  const asOf = exchangeQuarters(tw, 'TW', twTicker, '2026-12-12');
  assert.deepEqual(asOf.quarters, before.quarters, 'the correction of 20.12. does not change the quarters known on 12.12.');
  assert.ok(asOf.provenance('2026-09-30').fetchedAt <= '2026-12-12', 'provenance of the observation known then');
  assert.notDeepEqual(exchangeQuarters(tw, 'TW', twTicker).quarters, before.quarters, 'without a day the newest observation counts');
  const cnLater = structuredClone(stores.cn), cnTicker = probe;
  const cnBefore = exchangeQuarters(stores.cn, 'CN', cnTicker, '2026-12-12');
  const cnList = cnLater.companies[cnTicker].ytd['2026-09-30'];
  const cnFix = structuredClone(cnList.at(-1));
  for (const line of ['total', 'operate']) if (Number.isFinite(cnFix[line])) cnFix[line] += 1000;
  cnFix.noticeDate = '2026-12-20';
  cnFix.confirmedBy = [{ src: 'cn-zz-later', fetchedAt: '2026-12-20T00:00:00.000Z', updateDate: '2026-12-20' }];
  cnLater.sources['cn-zz-later'] = { fetchedAt: '2026-12-20T00:00:00.000Z', periods: ['2026-09-30'] };
  cnList.push(cnFix);
  assert.deepEqual(exchangeQuarters(cnLater, 'CN', cnTicker, '2026-12-12').quarters, cnBefore.quarters,
    'a CN correction of 20.12. does not change the quarters known on 12.12.');
  // The history run hands its day to the mirror: the board of 12.12. reads the same lag for 6919.TW with a later
  // correction of its Q3 in the store as without it.
  const lagTicker = '6919.TW', twLater = structuredClone(stores.tw);
  const lagQ3 = twLater.companies[lagTicker].seasons['115Q3'];
  lagQ3.push({ ...structuredClone(lagQ3.at(-1)), columns: lagQ3.at(-1).columns.map(([l, v]) => [l, v + 1000]),
    confirmedBy: [{ src: 'tw-zz-later', fetchedAt: '2026-12-20T00:00:00.000Z', updateDate: null }] });
  const storeDir = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'bql-tw-'));
  try {
    const historyRun = store => {
      fs.writeFileSync(path.join(storeDir, 'tw.json'), JSON.stringify(store));
      fs.copyFileSync(path.join(ROOT, 'external-data', 'exchange-quarters', 'cn.json'), path.join(storeDir, 'cn.json'));
      const out = path.join(storeDir, 'out.json');
      execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'board-quarter-lag.js'), '--history', '2026-12-12'], {
        cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, EXCHANGE_QUARTERS_DIR: storeDir, SEC_QUARTERS_CACHE_DIR: path.join(storeDir, 'no-sec'), BOARD_QUARTER_LAG_OUT: out } });
      return JSON.parse(fs.readFileSync(out, 'utf8')).rows.filter(r => r.ticker === lagTicker);
    };
    const plain = historyRun(stores.tw);
    assert.ok(plain.some(r => r.source === 'exchange' && r.reportedPeriod === '2026-09-30'), '6919.TW lags behind its Q3 on 12.12.');
    assert.deepEqual(historyRun(twLater), plain, 'a later correction does not change the history day');
  } finally { fs.rmSync(storeDir, { recursive: true, force: true }); }
}

// main() on a frozen board-history day (read-only, immutable PIT), writing its report outside the repository.
const DAY = '2026-12-12';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'board-quarter-lag-'));
const run = (secDir, name) => {
  const out = path.join(tmp, name + '.json');
  const log = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'board-quarter-lag.js'), '--history', DAY], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SEC_QUARTERS_CACHE_DIR: secDir, BOARD_QUARTER_LAG_OUT: out },
  });
  return { report: JSON.parse(fs.readFileSync(out, 'utf8')), log };
};
const liveReport = path.join(ROOT, 'data-health', 'board-quarter-lag.json');
const liveBefore = fs.existsSync(liveReport) ? fs.readFileSync(liveReport) : null;
try {
  // Codex P2 (13.12.): a missing SEC manifest leaves that one source out; the watcher still runs and says so.
  const missing = run(path.join(tmp, 'no-store'), 'missing');
  assert.ok(missing.report.boardRows > 0, 'board rows read without the SEC store');
  assert.deepEqual(missing.report.sources.sec, { available: false, reason: 'manifest-missing', companyFilesMissing: 0, companyFilesUnreadable: 0 });
  assert.equal(missing.report.bySource['sec-xbrl'], undefined, 'no SEC lag counted without the store');
  assert.match(missing.log, /::warning::Board quarter lag watcher ran without the SEC store \(manifest-missing\)/);

  const broken = path.join(tmp, 'broken');
  fs.mkdirSync(broken);
  fs.writeFileSync(path.join(broken, '_manifest.json'), '{"entries": ');
  const unreadable = run(broken, 'unreadable');
  assert.equal(unreadable.report.sources.sec.available, false);
  assert.match(unreadable.report.sources.sec.reason, /^manifest-unreadable: /, 'a corrupt manifest is named, not hidden');
  assert.equal(unreadable.report.boardRows, missing.report.boardRows, 'the other sources still ran');
  assert.ok(missing.report.rows.length > 0, 'exchange and calendar rows without the SEC store');
  assert.deepEqual(unreadable.report.rows, missing.report.rows, 'a corrupt manifest leaves the exchange and calendar checks as they are');

  // With the store: one board ticker gets an SEC quarter one quarter after its stored newest quarter.
  let target = null;
  for (const file of fs.readdirSync(path.join(ROOT, 'board-history', DAY)).filter(x => x.endsWith('.json')).sort()) {
    const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'board-history', DAY, file), 'utf8'));
    const rows = [...(doc.cohort?.profitable || doc.profitable || []), ...(doc.cohort?.unprofitable || doc.unprofitable || [])];
    target = rows.find(r => /^[A-Z]{1,5}$/.test(r.ticker) && /^\d{4}-\d{2}-\d{2}$/.test(r.pit?.revenueQEnds?.[0] || '') &&
      Number.isFinite(r.pit?.revenueQ?.[0]) && !missing.report.tickers.includes(r.ticker));
    if (target) break;
  }
  assert.ok(target, 'fixture needs a board ticker with a dated stored quarter and no lag yet');
  const stored = target.pit.revenueQEnds[0];
  const end = nextQuarter(stored);
  const start = new Date(Date.parse(stored) + 86400000).toISOString().slice(0, 10);
  const store = path.join(tmp, 'store');
  fs.mkdirSync(store);
  fs.writeFileSync(path.join(store, '_manifest.json'), JSON.stringify({ entries: { '0000000001': { ticker: target.ticker, tickers: [target.ticker] } } }));
  fs.writeFileSync(path.join(store, '0000000001.json'), JSON.stringify({ cik: 1, facts: { 'us-gaap': { Revenues: { units: { USD: [
    { start, end, val: 100, form: '10-Q', filed: '2026-12-01', accn: '0000000001-26-000001', fy: 2026, fp: 'Q3' },
    { start, end, val: 200, form: '10-Q', filed: '2026-12-13', accn: '0000000001-26-000002', fy: 2026, fp: 'Q3' },
  ] } } } } }));
  const withSec = run(store, 'with-sec');
  assert.deepEqual(withSec.report.sources.sec, { available: true, reason: null, companyFilesMissing: 0, companyFilesUnreadable: 0,
    boardTickers: 1, withQuarters: 1 });
  const secRow = withSec.report.rows.find(r => r.ticker === target.ticker && r.source === 'sec-xbrl');
  assert.ok(secRow, 'a newer SEC quarter of a board ticker is counted');
  assert.equal(secRow.storedPeriod, stored);
  assert.equal(secRow.reportedPeriod, end);
  assert.equal(withSec.report.boardRows, missing.report.boardRows);

  // A filing after the data day is not yet known on that day.
  const future = JSON.parse(fs.readFileSync(path.join(store, '0000000001.json'), 'utf8'));
  for (const f of future.facts['us-gaap'].Revenues.units.USD) f.filed = '2026-12-20';
  fs.writeFileSync(path.join(store, '0000000001.json'), JSON.stringify(future));
  assert.equal(run(store, 'future').report.rows.some(r => r.ticker === target.ticker && r.source === 'sec-xbrl'), false,
    'a filing after the data day does not count');
  // Codex review of c0bd8268 (P2, 3): a frozen history day uses the report dates frozen in its PIT rows, not today's
  // calendar (ROST on 01.12.: report 19.11., revenue until 31.07.; today's calendar says 04.03.2027).
  const rostDay = '2026-12-01';
  const rostOut = path.join(tmp, 'rost.json');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'board-quarter-lag.js'), '--history', rostDay], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SEC_QUARTERS_CACHE_DIR: path.join(tmp, 'no-store'), BOARD_QUARTER_LAG_OUT: rostOut } });
  const rost = JSON.parse(fs.readFileSync(rostOut, 'utf8'));
  assert.ok(rost.rows.some(r => r.ticker === 'ROST' && r.source === 'earnings-calendar' && r.reportedPeriod === '2026-10-31'),
    'history mode flags ROST from its frozen report date 19.11.');

  // Live mode on a small fixture board (BOARD_QUARTER_LAG_BOARD_DIR), data day 12.12.
  const liveBoard = path.join(tmp, 'live-board'), snaps = path.join(tmp, 'snaps'), liveStore = path.join(tmp, 'live-store');
  for (const d of [liveBoard, snaps, liveStore]) fs.mkdirSync(d);
  // Codex review of c0bd8268 (P2, 1): run-screener writes full/survival.json as a flat array.
  fs.writeFileSync(path.join(liveBoard, 'survival.json'), JSON.stringify([{ ticker: 'SURV' }]));
  fs.writeFileSync(path.join(liveBoard, 'growth.json'), JSON.stringify({ cohort: { profitable: [{ ticker: 'CALX' }, { ticker: 'CALY' }, { ticker: 'CALZ' }], unprofitable: [] } }));
  const snap = ticker => ({ meta: { ticker, reportingCurrency: 'USD', reportingCurrencyOriginal: 'USD', fxRateApplied: 1 },
    timeseries: { revenueQ: [100, 90], revenueQEnds: ['2026-06-30', '2026-03-31'], grossProfitQ: [40, 30], grossProfitQEnds: ['2026-06-30', '2026-03-31'] } });
  // Cycle 3: a board ticker without a snapshot is no longer counted (an empty stored series made up a lag row), so SURV
  // gets a snapshot that stops at 30.06.
  for (const t of ['CALX', 'CALY', 'SURV']) fs.writeFileSync(path.join(snaps, t + '.json'), JSON.stringify(snap(t)));
  // Codex review of cfdabfb8 (P2, 1): CALZ has revenue until 30.09. but gross profit only until 30.06.; after its report
  // of 20.11. the gross-profit lag is flagged from its own series, the revenue (already current) is not.
  const calz = snap('CALZ');
  calz.timeseries.revenueQ = [110, 100, 90]; calz.timeseries.revenueQEnds = ['2026-09-30', '2026-06-30', '2026-03-31'];
  fs.writeFileSync(path.join(snaps, 'CALZ.json'), JSON.stringify(calz));
  fs.writeFileSync(path.join(liveStore, '_manifest.json'), JSON.stringify({ entries: { '0000000002': { ticker: 'SURV', tickers: ['SURV'] } } }));
  fs.writeFileSync(path.join(liveStore, '0000000002.json'), JSON.stringify({ cik: 2, facts: { 'us-gaap': { Revenues: { units: { USD: [
    { start: '2026-07-01', end: '2026-09-30', val: 5, form: '10-Q', filed: '2026-11-01', accn: '0000000002-26-000001', fy: 2026, fp: 'Q3' }] } } } } }));
  // Codex review of c0bd8268 (P2, 2): the calendar keeps a past report date only three days once the next date is
  // known; the watcher remembers past dates in its own report. CALX rolled over (memory 20.11.), CALY not yet (25.11.).
  const calendarFile = path.join(tmp, 'calendar.json');
  fs.writeFileSync(calendarFile, JSON.stringify({ CALX: { date: '2027-02-10' }, CALY: { date: '2026-11-25' }, CALZ: { date: '2026-11-20' } }));
  const liveOut = path.join(tmp, 'live.json');
  // Opus review of ec30e86b (B2): remembered dates are kept up to 180 days, also for tickers not on today's board
  // (GONE); only dates older than 180 days, after the data day or not a day are dropped.
  // Opus pre-check of d2f8a7a2 (B4, B7): a date after the run day (left by a later run day) is kept too; dates 175 days
  // old are kept, 185 days old dropped.
  fs.writeFileSync(liveOut, JSON.stringify({ pastEarnings: { CALX: '2026-11-20', GONE: '2026-11-01', OLD: '2026-05-01', FUT: '2027-01-01', BAD: 'x',
    D175: '2026-06-20', D185: '2026-06-10' } }));
  const liveRun = () => execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'board-quarter-lag.js')], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: liveBoard, FINDASH_SNAPSHOTS_DIR: snaps,
      SEC_QUARTERS_CACHE_DIR: liveStore, SEC_EARNINGS_CALENDAR_PATH: calendarFile, BOARD_QUARTER_LAG_OUT: liveOut } });
  liveRun();
  const live = JSON.parse(fs.readFileSync(liveOut, 'utf8'));
  assert.ok(live.rows.some(r => r.board === 'survival' && r.ticker === 'SURV' && r.source === 'sec-xbrl'), 'the flat survival board is watched');
  assert.ok(live.rows.some(r => r.ticker === 'CALX' && r.source === 'earnings-calendar' && r.reportedPeriod === '2026-09-30'),
    'a remembered past report date still flags the lag after the calendar rolled over');
  assert.ok(live.rows.some(r => r.ticker === 'CALY' && r.source === 'earnings-calendar'), 'a past date in the calendar flags the lag');
  assert.ok(live.rows.some(r => r.ticker === 'CALZ' && r.field === 'grossProfitQ' && r.source === 'earnings-calendar' &&
    r.storedPeriod === '2026-06-30' && r.reportedPeriod === '2026-09-30'), 'a stale gross-profit series is flagged although revenue is current');
  assert.ok(!live.rows.some(r => r.ticker === 'CALZ' && r.field === 'revenueQ'), 'the current revenue series is not flagged');
  const kept = { CALX: '2026-11-20', CALY: '2026-11-25', CALZ: '2026-11-20', GONE: '2026-11-01', FUT: '2027-01-01', D175: '2026-06-20' };
  assert.deepEqual(live.pastEarnings, kept, 'past dates remembered up to 180 days, also off the board; old and broken ones dropped');
  liveRun();
  assert.deepEqual(JSON.parse(fs.readFileSync(liveOut, 'utf8')).pastEarnings, kept, 'the memory carries over from run to run');
  // Opus pre-check of d2f8a7a2 (B6): a calendar date up to 30 days after the remembered one is the same report moved
  // to a later day; the remembered date is dropped and no lag is flagged from it. A date 96 days later is the next
  // report and keeps the remembered one. A past report date only 5 days ago is still in its 10-day wait (B7).
  {
    const pBoard = path.join(tmp, 'p-board'), pSnaps = path.join(tmp, 'p-snaps'), pCal = path.join(tmp, 'p-cal.json'), pOut = path.join(tmp, 'p-out.json');
    fs.mkdirSync(pBoard); fs.mkdirSync(pSnaps);
    fs.writeFileSync(path.join(pBoard, 'growth.json'), JSON.stringify({ cohort: { profitable: ['POST', 'NEXTQ', 'WAIT', 'LATER'].map(ticker => ({ ticker })), unprofitable: [] } }));
    for (const t of ['POST', 'NEXTQ', 'WAIT', 'LATER']) fs.writeFileSync(path.join(pSnaps, t + '.json'), JSON.stringify(snap(t)));
    fs.writeFileSync(pCal, JSON.stringify({ POST: { date: '2026-12-20' }, NEXTQ: { date: '2027-01-05' }, WAIT: { date: '2026-12-07' }, LATER: { date: '2026-11-01' } }));
    fs.writeFileSync(pOut, JSON.stringify({ pastEarnings: { POST: '2026-11-20', NEXTQ: '2026-10-01', LATER: '2026-12-20' } }));
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'board-quarter-lag.js')], { cwd: ROOT, stdio: 'ignore',
      env: { ...process.env, RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: pBoard, FINDASH_SNAPSHOTS_DIR: pSnaps,
        SEC_QUARTERS_CACHE_DIR: liveStore, SEC_EARNINGS_CALENDAR_PATH: pCal, BOARD_QUARTER_LAG_OUT: pOut } });
    const p = JSON.parse(fs.readFileSync(pOut, 'utf8'));
    assert.ok(!p.rows.some(r => r.ticker === 'POST'), 'a moved report date flags no lag');
    assert.ok(!('POST' in p.pastEarnings), 'and is no longer remembered');
    assert.ok(p.rows.some(r => r.ticker === 'NEXTQ' && r.source === 'earnings-calendar' && r.reportedPeriod === '2026-09-30'), 'the next report keeps the remembered one');
    assert.ok(!p.rows.some(r => r.ticker === 'WAIT'), 'a report 5 days ago is still in its 10-day wait');
    assert.equal(p.pastEarnings.WAIT, '2026-12-07');
    assert.equal(p.pastEarnings.LATER, '2026-12-20', 'a remembered date after the run day is not replaced by an earlier one (B4)');
  }
  // B2 two-day case: CALY's snapshot is missing for a day while the calendar rolls over to its next date; its
  // remembered date survives that day, so the next day still flags its lag.
  const calySnap = path.join(snaps, 'CALY.json'), calySaved = fs.readFileSync(calySnap);
  fs.unlinkSync(calySnap);
  fs.writeFileSync(calendarFile, JSON.stringify({ CALX: { date: '2027-02-10' }, CALY: { date: '2027-03-01' }, CALZ: { date: '2026-11-20' } }));
  liveRun();
  assert.equal(JSON.parse(fs.readFileSync(liveOut, 'utf8')).pastEarnings.CALY, '2026-11-25', 'a day without snapshot keeps the remembered date');
  fs.writeFileSync(calySnap, calySaved);
  liveRun();
  assert.ok(JSON.parse(fs.readFileSync(liveOut, 'utf8')).rows.some(r => r.ticker === 'CALY' && r.source === 'earnings-calendar'),
    'the day after, the lag is flagged from the remembered date');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
const liveAfter = fs.existsSync(liveReport) ? fs.readFileSync(liveReport) : null;
assert.ok(liveBefore === null ? liveAfter === null : liveBefore.equals(liveAfter), 'the test never writes the live report');

// Workflow: the watcher runs read-only in the scoring job with its own cap, its report is committed, and the job
// cap keeps room for the SEC refresh, the revenue comparison list (#209), the watcher and its verdict at their caps on
// top of the longest scoring job without them, plus a reserve (Codex review of 2d1c4c84, F6, and of ca81bd40, F1). Measured over all 24 scoring jobs of 19.11.-19.12.2026:
// longest 33.1 minutes (run 50462063286, with 7.5 minutes of SEC refresh), longest without the refresh 29.90 (run
// 50009832444); the steps after the watcher (vintage, commit, publish) took at most 0.5 minutes together.
const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'daily-pull.yml'), 'utf8');
const scoring = workflow.slice(workflow.indexOf('\n  scoring:'), workflow.indexOf('\n  druckenmiller-guard:'));
const jobCap = Number(/\n    timeout-minutes: (\d+)/.exec(scoring)?.[1]);
const capOf = (name, until) => {
  const at = scoring.indexOf('name: ' + name);
  assert.ok(at > 0, name + ' step in the scoring job');
  return Number(/timeout-minutes: (\d+)/.exec(scoring.slice(at, scoring.indexOf(until, at)))?.[1]);
};
const lagCap = capOf('Board quarter lag watcher', 'run: node scripts/board-quarter-lag.js');
const refreshCap = capOf('Refresh reported US board quarters from SEC', 'run: node pull-sec-xbrl.js --board-targeted');
assert.ok(lagCap > 0 && lagCap <= 5, 'watcher step cap ' + lagCap);
const verdictCap = capOf('Board quarter lag watcher verdict', 'run: node scripts/board-quarter-lag-check.js');
assert.ok(verdictCap > 0 && verdictCap <= 1, 'verdict step cap ' + verdictCap);
const comparisonCap = capOf('Build and check Umsatzwachstum comparison list (additive, fail-soft)', 'run: |');
assert.ok(comparisonCap > 0 && comparisonCap <= 4, 'comparison list step cap ' + comparisonCap);
const LONGEST_WITHOUT_NEW_STEPS = 30, RESERVE = 5;
assert.ok(LONGEST_WITHOUT_NEW_STEPS >= Math.ceil(29.90), 'the measured 29.90-minute scoring job must be budgeted');
assert.ok(jobCap >= LONGEST_WITHOUT_NEW_STEPS + refreshCap + comparisonCap + lagCap + verdictCap + RESERVE,
  `scoring job cap ${jobCap} < ${LONGEST_WITHOUT_NEW_STEPS} + refresh ${refreshCap} + comparison list ${comparisonCap} + watcher ${lagCap} + verdict ${verdictCap} + reserve ${RESERVE}`);
const lagStep = scoring.slice(scoring.indexOf('name: Board quarter lag watcher'), scoring.indexOf('run: node scripts/board-quarter-lag.js'));
assert.match(lagStep, /continue-on-error: true/, 'a watcher failure never stops the board publish');
assert.ok(scoring.indexOf('name: Board quarter lag watcher') < scoring.indexOf('name: Write board-history vintage (2.3)'));
assert.ok(scoring.includes('if [ -f data-health/board-quarter-lag.json ]; then git add data-health/board-quarter-lag.json; fi'));
console.log('board-quarter-lag: lag counted, missing or corrupt SEC store tolerated, workflow caps green');

// Opus review of 3a1cfc00 (round 3, P2) and the self-audit that followed: no source drops out silently and no unreadable
// source file stops the watcher. Every source states in the report whether it was read; a history day reads BR as
// known then; --history needs its day and its own output file.
{
  const dir = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'bql-sources-'));
  const run = (args, env) => {
    try {
      const stdout = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'board-quarter-lag.js'), ...args], {
        cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
      return { status: 0, stdout };
    } catch (e) { return { status: e.status, stdout: String(e.stdout || ''), stderr: String(e.stderr || '') }; }
  };
  // Codex review of 2d1c4c84 (F4): the cases that check the guard against the live report, the repository and a missing
  // BOARD_QUARTER_LAG_OUT run a copy of the code in a temp root, so a broken guard writes into that copy and never into
  // this checkout. The hashes below then check the copy's live report and this checkout's alike.
  const fakeRoot = path.join(dir, 'fake-root');
  for (const part of ['scripts', 'lib', 'configs', 'src', 'merge-sec-xbrl.js']) fs.cpSync(path.join(ROOT, part), path.join(fakeRoot, part), { recursive: true });
  fs.mkdirSync(path.join(fakeRoot, 'data-health'));
  fs.mkdirSync(path.join(fakeRoot, 'board-history', '2026-12-12'), { recursive: true });
  fs.writeFileSync(path.join(fakeRoot, 'board-history', '2026-12-12', 'survival.json'), '[]');
  const runFake = (args, env) => {
    try {
      const stdout = execFileSync(process.execPath, [path.join(fakeRoot, 'scripts', 'board-quarter-lag.js'), ...args], {
        cwd: fakeRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules'), ...env } });
      return { status: 0, stdout };
    } catch (e) { return { status: e.status, stdout: String(e.stdout || ''), stderr: String(e.stderr || '') }; }
  };
  try {
    const exDir = path.join(ROOT, 'external-data', 'exchange-quarters');
    // Live fixture boards below read their stored series from these snapshots (empty series: every reported quarter lags).
    fs.mkdirSync(path.join(dir, 'snaps'));
    for (const t of ['GMAT3.SA', 'CUPID.NS', 'ABEV3.SA', '6919.TW']) fs.writeFileSync(path.join(dir, 'snaps', require('../lib/snapshot-fs.js').safeSnapshotFilename(t)),
      JSON.stringify({ meta: { ticker: t }, timeseries: { revenueQEnds: [], revenueQ: [], grossProfitQEnds: [], grossProfitQ: [] } }));
    // 1. A SEC company file listed in the manifest that is corrupt or missing is counted and warned, the run goes on.
    const secDir = path.join(dir, 'sec');
    fs.mkdirSync(secDir);
    fs.writeFileSync(path.join(secDir, '_manifest.json'), JSON.stringify({ entries: {
      '0000320193': { ticker: 'AAPL', tickers: ['AAPL'] }, '0000789019': { ticker: 'MSFT', tickers: ['MSFT'] } } }));
    fs.writeFileSync(path.join(secDir, '0000320193.json'), '{broken');
    const out1 = path.join(dir, 'o1.json');
    const r1 = run(['--history', '2026-12-12'], { SEC_QUARTERS_CACHE_DIR: secDir, BOARD_QUARTER_LAG_OUT: out1 });
    assert.equal(r1.status, 0, 'a corrupt SEC company file does not stop the watcher: ' + (r1.stderr || '').slice(-300));
    const rep1 = JSON.parse(fs.readFileSync(out1, 'utf8'));
    assert.equal(rep1.sources.sec.companyFilesUnreadable, 1, 'the corrupt company file is counted');
    assert.equal(rep1.sources.sec.companyFilesMissing, 1, 'the company file listed but missing is counted');
    assert.match(r1.stdout, /::warning::.*SEC company file/, 'and warned');
    for (const key of ['cn', 'tw', 'br', 'in', 'calendar']) assert.equal(rep1.sources[key]?.available, true, key + ' read');

    // 2. Missing exchange stores are named in the report and warned, not dropped silently.
    const emptyEx = path.join(dir, 'empty-ex');
    fs.mkdirSync(emptyEx);
    const out2 = path.join(dir, 'o2.json');
    const r2 = run(['--history', '2026-12-12'], { SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), EXCHANGE_QUARTERS_DIR: emptyEx, BOARD_QUARTER_LAG_OUT: out2 });
    assert.equal(r2.status, 0);
    const rep2 = JSON.parse(fs.readFileSync(out2, 'utf8'));
    for (const key of ['cn', 'tw', 'br', 'in']) {
      assert.equal(rep2.sources[key]?.available, false, key + ' missing is reported');
      assert.match(r2.stdout, new RegExp('::warning::.*' + key.toUpperCase() + ' '), key + ' missing is warned');
    }
    // A corrupt BR or IN store is reported the same way and does not stop the run.
    const badEx = path.join(dir, 'bad-ex');
    fs.mkdirSync(badEx);
    for (const f of ['cn.json', 'tw.json']) fs.copyFileSync(path.join(exDir, f), path.join(badEx, f));
    fs.writeFileSync(path.join(badEx, 'br.json'), '{broken');
    fs.writeFileSync(path.join(badEx, 'in.json'), JSON.stringify({ version: 2 }));
    const out3 = path.join(dir, 'o3.json');
    const r3 = run(['--history', '2026-12-12'], { SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), EXCHANGE_QUARTERS_DIR: badEx, BOARD_QUARTER_LAG_OUT: out3 });
    assert.equal(r3.status, 0, 'a corrupt BR store does not stop the watcher');
    const rep3 = JSON.parse(fs.readFileSync(out3, 'utf8'));
    assert.match(rep3.sources.br.reason, /unreadable/);
    assert.match(rep3.sources.in.reason, /unexpected shape/);

    // 3. A history day reads BR as known then: a later re-filing of GMAT3.SA (received 20.12.) leaves 12.12. unchanged.
    const brLater = path.join(dir, 'br-later');
    fs.mkdirSync(brLater);
    for (const f of ['cn.json', 'tw.json', 'in.json']) fs.copyFileSync(path.join(exDir, f), path.join(brLater, f));
    const br = JSON.parse(fs.readFileSync(path.join(exDir, 'br.json'), 'utf8'));
    const gmat = br.companies[br.tickers['GMAT3.SA'].cnpj];
    for (const list of Object.values(gmat.docs)) {
      const later = structuredClone(list.at(-1));
      later.received = '2026-12-20'; later.idDoc = 'zz-later';
      later.values = Object.fromEntries(Object.entries(later.values).map(([k, v]) => [k, v + 1000]));
      list.push(later);
    }
    fs.writeFileSync(path.join(brLater, 'br.json'), JSON.stringify(br));
    const gmatRows = ex => {
      const out = path.join(dir, 'gmat.json');
      const r = run(['--history', '2026-12-12'], { SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), EXCHANGE_QUARTERS_DIR: ex, BOARD_QUARTER_LAG_OUT: out });
      assert.equal(r.status, 0);
      return JSON.parse(fs.readFileSync(out, 'utf8')).rows.filter(x => x.ticker === 'GMAT3.SA');
    };
    const plainGmat = gmatRows(exDir);
    assert.ok(plainGmat.length > 0, 'GMAT3.SA lags on 12.12.');
    assert.deepEqual(gmatRows(brLater), plainGmat, 'a later BR re-filing does not change the history day');
    // A re-filing without a receipt date was not known on the history day either (Opus r1 on e6bd430f).
    const brNoDate = path.join(dir, 'br-nodate');
    fs.mkdirSync(brNoDate);
    for (const f of ['cn.json', 'tw.json', 'in.json']) fs.copyFileSync(path.join(exDir, f), path.join(brNoDate, f));
    const brN = JSON.parse(fs.readFileSync(path.join(exDir, 'br.json'), 'utf8'));
    for (const list of Object.values(brN.companies[brN.tickers['GMAT3.SA'].cnpj].docs)) {
      const later = structuredClone(list.at(-1));
      delete later.received; later.idDoc = 'zz-nodate';
      list.push(later);
    }
    fs.writeFileSync(path.join(brNoDate, 'br.json'), JSON.stringify(brN));
    assert.deepEqual(gmatRows(brNoDate), plainGmat, 'a BR document without receipt date does not change the history day');

    // 4. --history needs a valid day and its own output file, so it never overwrites the live report and its memory.
    // With a readable live board the old code ran the live mode silently; now the missing day stops the run.
    const dayBoard = path.join(dir, 'day-board');
    fs.mkdirSync(dayBoard);
    fs.writeFileSync(path.join(dayBoard, 'growth.json'), JSON.stringify({ cohort: { profitable: [], unprofitable: [] } }));
    const noDay = run(['--history'], { BOARD_QUARTER_LAG_OUT: path.join(dir, 'x.json'), BOARD_QUARTER_LAG_BOARD_DIR: dayBoard,
      SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec') });
    assert.notEqual(noDay.status, 0, '--history without a day fails');
    assert.match(noDay.stderr, /--history needs a day/);
    const r4 = runFake(['--history', '2026-12-12'], { BOARD_QUARTER_LAG_OUT: '' });
    assert.notEqual(r4.status, 0, '--history without BOARD_QUARTER_LAG_OUT fails instead of overwriting the live report');
    // Nor when BOARD_QUARTER_LAG_OUT names the live report itself, absolute, in other letter case or relative.
    const live = path.join(fakeRoot, 'data-health', 'board-quarter-lag.json');
    const fileHash = f => (fs.existsSync(f) ? require('crypto').createHash('sha256').update(fs.readFileSync(f)).digest('hex') : 'absent');
    const liveHash = () => fileHash(live) + '|' + fileHash(path.join(ROOT, 'data-health', 'board-quarter-lag.json'));
    const before = liveHash();
    for (const target of [live, process.platform === 'win32' ? live.toUpperCase() : live, path.join('data-health', 'board-quarter-lag.json')]) {
      const r = runFake(['--history', '2026-12-12'], { BOARD_QUARTER_LAG_OUT: target, SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec') });
      assert.notEqual(r.status, 0, '--history refuses the live report as target: ' + target);
      assert.match(r.stderr, /may not point into the repository/);
    }
    assert.equal(liveHash(), before, 'the live report is unchanged');
    // Opus reviews of ec30e86b (B3) and d2f8a7a2 (B1, B3): nowhere inside the repository, in either mode, also not
    // in the UNC spelling of the same folder. The targets lie in folders that do not exist, so even a broken guard
    // could not write there (the write would fail); the message is what is checked.
    const histHash = () => { const h = require('crypto').createHash('sha256'), d = path.join(fakeRoot, 'board-history', '2026-12-12');
      for (const n of fs.readdirSync(d).sort()) h.update(n).update(fs.readFileSync(path.join(d, n))); return h.digest('hex'); };
    const histBefore = histHash();
    const unc = p => '\\\\localhost\\' + p[0] + '$' + p.slice(2);
    const uncOk = process.platform === 'win32' && (() => { try { fs.statSync(unc(fakeRoot)); return true; } catch { return false; } })();
    const guardTargets = [['--history', path.join(fakeRoot, 'board-history', '0000-guard-test', 'x.json')],
      ['live', path.join(fakeRoot, 'board-history', '0000-guard-test', 'x.json')],
      ['live', path.join(fakeRoot, 'data-health', '0000-guard-test', 'x.json')],
      ['--history', path.join(fakeRoot, 'picks-history', '0000-guard-test', 'x.json')],
      ['live', path.join(fakeRoot, '0000-guard-test', 'x.json')],
      ...(uncOk ? [['--history', unc(path.join(fakeRoot, 'board-history', '0000-guard-test', 'x.json'))]] : [])];
    if (!uncOk) console.log('note: \\\\localhost\\C$ not reachable here, the UNC spelling was not run end to end');
    for (const [mode, target] of guardTargets) {
      const r = runFake(mode === 'live' ? [] : ['--history', '2026-12-12'], { BOARD_QUARTER_LAG_OUT: target, RUN_DATE_UTC: '2026-12-12',
        BOARD_QUARTER_LAG_BOARD_DIR: dayBoard, SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec') });
      assert.notEqual(r.status, 0, mode + ' refuses ' + target);
      assert.match(r.stderr, /may not point into the repository/, mode + ' names the repository for ' + target);
      assert.ok(!fs.existsSync(path.dirname(target)), 'nothing created for ' + target);
    }
    assert.equal(histHash(), histBefore, 'the frozen board day is unchanged');
    // Both names refer to one file. BOARD_QUARTER_LAG_OUT must fail before its atomic replacement, even though that
    // replacement alone would leave the checkout link unchanged.
    const linkedClone = path.join(dir, 'linked-clone');
    fs.mkdirSync(path.join(linkedClone, '.git'), { recursive: true });
    const linkedCheckout = path.join(linkedClone, 'report.json'), linkedOutput = path.join(dir, 'linked-output.json');
    fs.writeFileSync(linkedCheckout, 'keep checkout');
    fs.linkSync(linkedCheckout, linkedOutput);
    const linkedRun = runFake(['--history', '2026-12-12'], { BOARD_QUARTER_LAG_OUT: linkedOutput,
      SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec') });
    assert.equal(linkedRun.status, 1, 'a hardlinked BOARD_QUARTER_LAG_OUT is refused');
    assert.match(linkedRun.stderr, /more than one hard link/);
    assert.equal(fs.readFileSync(linkedCheckout, 'utf8'), 'keep checkout', 'the checkout link keeps its content');
    // The guard itself on a temp root: through directory links (junctions on Windows), a file that exists and one that
    // does not, any protected file, and the UNC spelling.
    const { insideRoot } = require('../scripts/board-quarter-lag.js');
    const zr = path.join(dir, 'zone-root'), zo = path.join(dir, 'zone-out');
    fs.mkdirSync(path.join(zr, 'data-health'), { recursive: true });
    fs.mkdirSync(path.join(zr, 'board-history', '2026-12-12'), { recursive: true });
    fs.mkdirSync(zo);
    const zLive = path.join(zr, 'data-health', 'board-quarter-lag.json');
    fs.writeFileSync(zLive, '{}');
    fs.writeFileSync(path.join(zr, 'earnings-calendar.json'), '{}');
    fs.writeFileSync(path.join(zr, 'board-history', '2026-12-12', 'survival.json'), '[]');
    fs.symlinkSync(path.join(zr, 'data-health'), path.join(zo, 'jdh'), 'junction');
    fs.symlinkSync(path.join(zr, 'board-history'), path.join(zo, 'jbh'), 'junction');
    const zoneCases = [[zLive, true], [process.platform === 'win32' ? zLive.toUpperCase() : zLive, true],
      [path.join(zo, 'jdh', 'board-quarter-lag.json'), true], [path.join(zo, 'jbh', '2026-12-12', 'survival.json'), true],
      [path.join(zo, 'jbh', '2027-01-01', 'new.json'), true], [path.join(zr, 'earnings-calendar.json'), true],
      [path.join(zr, 'picks-history', 'x.json'), true], [path.join(zo, 'free.json'), false], [path.join(zo, 'new', 'free.json'), false],
      ...(uncOk ? [[unc(path.join(zr, 'board-history', '2026-12-12', 'survival.json')), true], [unc(path.join(zr, 'data-health', 'new.json')), true],
        [unc(path.join(zo, 'free.json')), false]] : [])];
    for (const [target, inside] of zoneCases) assert.equal(insideRoot(target, zr), inside, 'inside the root: ' + target);
    fs.unlinkSync(zLive);
    assert.equal(insideRoot(path.join(zo, 'jdh', 'board-quarter-lag.json'), zr), true, 'a link into the root while the live report is missing');
    // Opus pre-check of d2f8a7a2 (B1): a link left at the temp file's name is removed, never written through.
    const victim = path.join(dir, 'victim.json');
    fs.writeFileSync(victim, 'keep me');
    const tOut = path.join(dir, 't-out.json');
    fs.linkSync(victim, tOut + '.tmp');
    const rT = run([], { RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: dayBoard, SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), BOARD_QUARTER_LAG_OUT: tOut });
    assert.equal(rT.status, 0, (rT.stderr || '').slice(-300));
    assert.equal(fs.readFileSync(victim, 'utf8'), 'keep me', 'the file behind a link at the temp name is unchanged');
    assert.equal(JSON.parse(fs.readFileSync(tOut, 'utf8')).dataDay, '2026-12-12');
    // Opus pre-check of d2f8a7a2 (B4): a run day after tomorrow or not a day stops the live run.
    for (const bad of ['2099-01-01', '2026-13-45x', '2026-02-30']) {
      const rF = run([], { RUN_DATE_UTC: bad, BOARD_QUARTER_LAG_BOARD_DIR: dayBoard, SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), BOARD_QUARTER_LAG_OUT: path.join(dir, 'f-out.json') });
      assert.notEqual(rF.status, 0, 'RUN_DATE_UTC ' + bad + ' is refused');
      assert.match(rF.stderr, /RUN_DATE_UTC .* is not a day up to/);
    }
    assert.ok(!fs.existsSync(path.join(dir, 'f-out.json')), 'and nothing is written');

    // 5. A truncated report of the day before is warned, and the new report is written whole.
    const liveOut = path.join(dir, 'live.json');
    fs.writeFileSync(liveOut, '{"pastEarnings": {"AAPL"');
    const liveBoard = path.join(dir, 'board');
    fs.mkdirSync(liveBoard);
    fs.writeFileSync(path.join(liveBoard, 'growth.json'), JSON.stringify({ cohort: { profitable: [{ ticker: 'NOSNAP' }], unprofitable: [] } }));
    const r5 = run([], { RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: liveBoard, FINDASH_SNAPSHOTS_DIR: path.join(dir, 'snaps'),
      SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), BOARD_QUARTER_LAG_OUT: liveOut });
    assert.equal(r5.status, 0);
    assert.match(r5.stdout, /::warning::.*remembered report dates/, 'an unreadable memory is warned');
    assert.equal(JSON.parse(fs.readFileSync(liveOut, 'utf8')).dataDay, '2026-12-12');
    assert.equal(JSON.parse(fs.readFileSync(liveOut, 'utf8')).sources.snapshots.missing, 1, 'a board ticker without snapshot is counted');

    // 6. Opus r1 on e6bd430f (P2): one broken entry in the BR or IN store skips that firm, counted and warned; the run goes on.
    const nullEx = path.join(dir, 'null-ex');
    fs.mkdirSync(nullEx);
    for (const f of ['cn.json', 'tw.json']) fs.copyFileSync(path.join(exDir, f), path.join(nullEx, f));
    const brNull = JSON.parse(fs.readFileSync(path.join(exDir, 'br.json'), 'utf8'));
    Object.values(brNull.companies[brNull.tickers['GMAT3.SA'].cnpj].docs)[0].push(null);
    fs.writeFileSync(path.join(nullEx, 'br.json'), JSON.stringify(brNull));
    const inNull = JSON.parse(fs.readFileSync(path.join(exDir, 'in.json'), 'utf8'));
    Object.values(inNull.companies[inNull.aliases['CUPID.NS']].quarterly)[0].push(null);
    fs.writeFileSync(path.join(nullEx, 'in.json'), JSON.stringify(inNull));
    const nullBoard = path.join(dir, 'null-board');
    fs.mkdirSync(nullBoard);
    fs.writeFileSync(path.join(nullBoard, 'growth.json'), JSON.stringify({ cohort: { profitable:
      [{ ticker: 'GMAT3.SA' }, { ticker: 'CUPID.NS' }, { ticker: 'ABEV3.SA' }], unprofitable: [] } }));
    const out6 = path.join(dir, 'o6.json');
    const r6 = run([], { RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: nullBoard, FINDASH_SNAPSHOTS_DIR: path.join(dir, 'snaps'),
      SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), EXCHANGE_QUARTERS_DIR: nullEx, BOARD_QUARTER_LAG_OUT: out6 });
    assert.equal(r6.status, 0, 'a broken BR or IN entry does not stop the watcher: ' + (r6.stderr || '').slice(-300));
    const rep6 = JSON.parse(fs.readFileSync(out6, 'utf8'));
    assert.equal(rep6.sources.br.entriesUnreadable, 1, 'the broken BR entry is counted');
    assert.equal(rep6.sources.in.entriesUnreadable, 1, 'the broken IN entry is counted');
    assert.match(r6.stdout, /::warning::.*BR entry of GMAT3\.SA unreadable/);
    assert.match(r6.stdout, /::warning::.*IN entry of CUPID\.NS unreadable/);
    assert.ok(rep6.rows.some(x => x.ticker === 'ABEV3.SA' && x.source === 'exchange'), 'the other BR firms are still checked');
    // A history day keeps only BR documents with a receipt date on or before that day.
    const out6h = path.join(dir, 'o6h.json');
    const r6h = run(['--history', '2026-12-12'], { SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), EXCHANGE_QUARTERS_DIR: nullEx, BOARD_QUARTER_LAG_OUT: out6h });
    assert.equal(r6h.status, 0, 'history with a broken entry runs: ' + (r6h.stderr || '').slice(-300));

    // 7. Opus r1 (P3, same data-loss path as --history): the test board seam never writes the live report.
    const liveBefore7 = liveHash();
    const r7 = runFake([], { RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: nullBoard, FINDASH_SNAPSHOTS_DIR: path.join(dir, 'snaps'),
      SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), BOARD_QUARTER_LAG_OUT: '' });
    assert.notEqual(r7.status, 0, 'BOARD_QUARTER_LAG_BOARD_DIR without BOARD_QUARTER_LAG_OUT fails');
    assert.match(r7.stderr, /BOARD_QUARTER_LAG_BOARD_DIR.* needs? BOARD_QUARTER_LAG_OUT/);
    assert.equal(liveHash(), liveBefore7, 'the live report is unchanged');

    // 8. Opus r1 (P3): a history day takes its report dates from the frozen board, so the calendar file is not its
    // source; live, the report names the calendar file it read, and a staged calendar that is missing is warned.
    const badCal = path.join(dir, 'bad-calendar.json');
    fs.writeFileSync(badCal, '{broken');
    const out8 = path.join(dir, 'o8.json');
    const r8 = run(['--history', '2026-12-12'], { SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), SEC_EARNINGS_CALENDAR_PATH: badCal, BOARD_QUARTER_LAG_OUT: out8 });
    assert.equal(r8.status, 0);
    const rep8 = JSON.parse(fs.readFileSync(out8, 'utf8'));
    const { boardTickers: calTickers, withPastReport: calPast, ...calSource } = rep8.sources.calendar;
    assert.deepEqual(calSource, { available: true, reason: null, file: 'board-history pit.earningsDate' });
    assert.ok(calTickers > 0 && calPast > 0 && calPast <= calTickers, 'the frozen report dates cover board tickers');
    assert.doesNotMatch(r8.stdout, /CALENDAR source not read/);
    assert.ok(rep8.rows.some(x => x.source === 'earnings-calendar'), 'the frozen report dates still count');
    const out8l = path.join(dir, 'o8l.json');
    const r8l = run([], { RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: nullBoard, FINDASH_SNAPSHOTS_DIR: path.join(dir, 'snaps'),
      SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), SEC_EARNINGS_CALENDAR_PATH: path.join(dir, 'no-calendar.json'), BOARD_QUARTER_LAG_OUT: out8l });
    assert.equal(r8l.status, 0);
    assert.equal(JSON.parse(fs.readFileSync(out8l, 'utf8')).sources.calendar.file, 'earnings-calendar.json', 'the fallback calendar is named');
    assert.match(r8l.stdout, /::warning::.*staged earnings calendar .*no-calendar\.json missing/, 'a missing staged calendar is warned');
    // Opus review of ec30e86b (B4): and the verdict is not ok for it.
    assert.equal(JSON.parse(fs.readFileSync(out8l, 'utf8')).sources.calendar.stagedMissing, true);
    assert.match(require('../scripts/board-quarter-lag-check.js').checkLagReport({ outcome: 'success', file: out8l, runDate: '2026-12-12' }).reason, /calendar of this run missing/);

    // 9. Opus r2 on 18c3027d (P2): a broken CN or TW entry is counted and warned like BR and IN, never dropped silently
    // and never a crash. History: one CN source run with a number as fetch time; live: a TW confirmation the same way.
    const cnBadEx = path.join(dir, 'cn-bad-ex');
    fs.mkdirSync(cnBadEx);
    for (const f of ['tw.json', 'br.json', 'in.json']) fs.copyFileSync(path.join(exDir, f), path.join(cnBadEx, f));
    const cnBad = JSON.parse(fs.readFileSync(path.join(exDir, 'cn.json'), 'utf8'));
    const firstRun = Object.keys(cnBad.sources).sort()[0];
    cnBad.sources[firstRun].fetchedAt = 20261002;
    fs.writeFileSync(path.join(cnBadEx, 'cn.json'), JSON.stringify(cnBad));
    const out9 = path.join(dir, 'o9.json');
    const r9 = run(['--history', '2026-12-12'], { SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), EXCHANGE_QUARTERS_DIR: cnBadEx, BOARD_QUARTER_LAG_OUT: out9 });
    assert.equal(r9.status, 0, (r9.stderr || '').slice(-300));
    const rep9 = JSON.parse(fs.readFileSync(out9, 'utf8'));
    assert.ok(rep9.sources.cn.entriesUnreadable > 0, 'CN entries that cannot be read are counted, not dropped silently');
    assert.match(r9.stdout, /::warning::.*CN entry of \S+ unreadable/);
    const twBadEx = path.join(dir, 'tw-bad-ex');
    fs.mkdirSync(twBadEx);
    for (const f of ['cn.json', 'br.json', 'in.json']) fs.copyFileSync(path.join(exDir, f), path.join(twBadEx, f));
    const twBad = JSON.parse(fs.readFileSync(path.join(exDir, 'tw.json'), 'utf8'));
    for (const list of Object.values(twBad.companies['6919.TW'].seasons)) for (const o of list) for (const c of o.confirmedBy || []) c.fetchedAt = 20261108;
    fs.writeFileSync(path.join(twBadEx, 'tw.json'), JSON.stringify(twBad));
    const twBoard = path.join(dir, 'tw-board');
    fs.mkdirSync(twBoard);
    fs.writeFileSync(path.join(twBoard, 'growth.json'), JSON.stringify({ cohort: { profitable: [{ ticker: '6919.TW' }, { ticker: 'GMAT3.SA' }], unprofitable: [] } }));
    const out9l = path.join(dir, 'o9l.json');
    const r9l = run([], { RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: twBoard, FINDASH_SNAPSHOTS_DIR: path.join(dir, 'snaps'),
      SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), EXCHANGE_QUARTERS_DIR: twBadEx, BOARD_QUARTER_LAG_OUT: out9l });
    assert.equal(r9l.status, 0, 'a broken TW entry does not stop the live run: ' + (r9l.stderr || '').slice(-300));
    const rep9l = JSON.parse(fs.readFileSync(out9l, 'utf8'));
    assert.equal(rep9l.sources.tw.entriesUnreadable, 1, 'the broken TW entry is counted');
    assert.match(r9l.stdout, /::warning::.*TW entry of 6919\.TW unreadable/);
    assert.ok(rep9l.rows.some(x => x.ticker === 'GMAT3.SA'), 'the other firms are still checked');
    for (const key of ['cn', 'tw']) assert.equal(rep6.sources[key].entriesUnreadable, 0, key + ' counts zero on intact stores');
    // Codex review of 2d1c4c84 (F3): a CN or TW entry in a format the watcher cannot read (unknown or mixed table or
    // line, a broken fiscal-year chain) is unchecked: counted, warned and red in the verdict, never left out silently.
    {
      const { checkLagReport } = require('../scripts/board-quarter-lag-check.js');
      const fmtEx = path.join(dir, 'fmt-ex');
      fs.mkdirSync(fmtEx);
      for (const f of ['br.json', 'in.json']) fs.copyFileSync(path.join(exDir, f), path.join(fmtEx, f));
      const cnFmt = JSON.parse(fs.readFileSync(path.join(exDir, 'cn.json'), 'utf8'));
      const cnTicker = Object.keys(cnFmt.companies).filter(t => /\.(SS|SZ)$/.test(t) && Object.keys(cnFmt.companies[t].ytd || {}).length).sort()[0];
      for (const list of Object.values(cnFmt.companies[cnTicker].ytd)) for (const o of list) o.table = 'RENAMED';
      fs.writeFileSync(path.join(fmtEx, 'cn.json'), JSON.stringify(cnFmt));
      const twFmt = JSON.parse(fs.readFileSync(path.join(exDir, 'tw.json'), 'utf8'));
      for (const list of Object.values(twFmt.companies['6919.TW'].seasons)) for (const o of list) o.line = 'RENAMED';
      fs.writeFileSync(path.join(fmtEx, 'tw.json'), JSON.stringify(twFmt));
      fs.writeFileSync(path.join(dir, 'snaps', require('../lib/snapshot-fs.js').safeSnapshotFilename(cnTicker)),
        JSON.stringify({ meta: { ticker: cnTicker }, timeseries: { revenueQEnds: [], revenueQ: [], grossProfitQEnds: [], grossProfitQ: [] } }));
      const fmtBoard = path.join(dir, 'fmt-board');
      fs.mkdirSync(fmtBoard);
      fs.writeFileSync(path.join(fmtBoard, 'growth.json'), JSON.stringify({ cohort: { profitable: [{ ticker: cnTicker }, { ticker: '6919.TW' }, { ticker: 'GMAT3.SA' }], unprofitable: [] } }));
      const outFmt = path.join(dir, 'o-fmt.json');
      const rFmt = run([], { RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: fmtBoard, FINDASH_SNAPSHOTS_DIR: path.join(dir, 'snaps'),
        SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), EXCHANGE_QUARTERS_DIR: fmtEx, BOARD_QUARTER_LAG_OUT: outFmt });
      assert.equal(rFmt.status, 0, 'an unreadable format does not stop the run: ' + (rFmt.stderr || '').slice(-300));
      const repFmt = JSON.parse(fs.readFileSync(outFmt, 'utf8'));
      assert.equal(repFmt.sources.cn.entriesUnreadable, 1, 'the CN entry with an unknown table is counted');
      assert.equal(repFmt.sources.tw.entriesUnreadable, 1, 'the TW entry with an unknown line is counted');
      assert.match(rFmt.stdout, new RegExp('::warning::.*CN entry of ' + cnTicker.replace('.', '\\.') + ' unreadable \\(store entry in an unreadable format \\(unknown-table\\)\\)'));
      assert.match(rFmt.stdout, /::warning::.*TW entry of 6919\.TW unreadable \(store entry in an unreadable format \(unknown-line\)\)/);
      assert.ok(rFmt.stdout.length && repFmt.rows.every(r => r.ticker !== cnTicker || r.source !== 'exchange'));
      const vFmt = checkLagReport({ outcome: 'success', file: outFmt, runDate: '2026-12-12' });
      assert.equal(vFmt.kind, 'incomplete', 'the verdict names the unchecked entries');
      assert.match(vFmt.reason, /1 cn entries unreadable/);
      assert.match(vFmt.reason, /1 tw entries unreadable/);
      const renamedEx = path.join(dir, 'renamed-ex');
      fs.mkdirSync(renamedEx);
      for (const f of ['br.json', 'in.json']) fs.copyFileSync(path.join(exDir, f), path.join(renamedEx, f));
      const cnRenamed = JSON.parse(fs.readFileSync(path.join(exDir, 'cn.json'), 'utf8'));
      cnRenamed.companies[cnTicker].renamedYtd = cnRenamed.companies[cnTicker].ytd;
      delete cnRenamed.companies[cnTicker].ytd;
      fs.writeFileSync(path.join(renamedEx, 'cn.json'), JSON.stringify(cnRenamed));
      const twRenamed = JSON.parse(fs.readFileSync(path.join(exDir, 'tw.json'), 'utf8'));
      twRenamed.companies['6919.TW'].renamedSeasons = twRenamed.companies['6919.TW'].seasons;
      delete twRenamed.companies['6919.TW'].seasons;
      fs.writeFileSync(path.join(renamedEx, 'tw.json'), JSON.stringify(twRenamed));
      const outRenamed = path.join(dir, 'o-renamed.json');
      const rRenamed = run([], { RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: fmtBoard, FINDASH_SNAPSHOTS_DIR: path.join(dir, 'snaps'),
        SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), EXCHANGE_QUARTERS_DIR: renamedEx, BOARD_QUARTER_LAG_OUT: outRenamed });
      assert.equal(rRenamed.status, 0, 'renamed fields do not stop the watcher: ' + (rRenamed.stderr || '').slice(-300));
      const repRenamed = JSON.parse(fs.readFileSync(outRenamed, 'utf8'));
      assert.equal(repRenamed.sources.cn.entriesUnreadable, 1, 'renamed CN ytd is counted as unreadable');
      assert.equal(repRenamed.sources.tw.entriesUnreadable, 1, 'renamed TW seasons is counted as unreadable');
      assert.match(rRenamed.stdout, /::warning::.*CN entry of \S+ unreadable/);
      assert.match(rRenamed.stdout, /::warning::.*TW entry of 6919\.TW unreadable/);
      const vRenamed = checkLagReport({ outcome: 'success', file: outRenamed, runDate: '2026-12-12' });
      assert.equal(vRenamed.kind, 'incomplete', 'renamed store fields leave the report incomplete');
      assert.match(vRenamed.reason, /1 cn entries unreadable/);
      assert.match(vRenamed.reason, /1 tw entries unreadable/);
    }

    // 10. Opus r2 (P3): the report is written through a temp file; when that write fails, the old report stays whole.
    const atomicOut = path.join(dir, 'atomic.json');
    fs.writeFileSync(atomicOut, '{"old": true}');
    fs.mkdirSync(atomicOut + '.tmp');
    const r10 = run(['--history', '2026-12-12'], { SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), BOARD_QUARTER_LAG_OUT: atomicOut });
    assert.notEqual(r10.status, 0, 'a failed write is not reported as success');
    assert.equal(fs.readFileSync(atomicOut, 'utf8'), '{"old": true}', 'the old report is untouched by a failed write');

    // 11. Opus r2 (P3): an SEC manifest without entries is no SEC source; it is named and warned like a missing one.
    const emptySec = path.join(dir, 'empty-sec');
    fs.mkdirSync(emptySec);
    fs.writeFileSync(path.join(emptySec, '_manifest.json'), JSON.stringify({ entries: {} }));
    const out11 = path.join(dir, 'o11.json');
    const r11 = run(['--history', '2026-12-12'], { SEC_QUARTERS_CACHE_DIR: emptySec, BOARD_QUARTER_LAG_OUT: out11 });
    assert.equal(r11.status, 0);
    assert.equal(JSON.parse(fs.readFileSync(out11, 'utf8')).sources.sec.reason, 'manifest-empty');
    assert.match(r11.stdout, /::warning::Board quarter lag watcher ran without the SEC store \(manifest-empty\)/);

    // Cycle 3 (systematic pass after Opus r3 on ddc0846e). Q3: no argument form or test seam writes the live report.
    const liveBefore12 = liveHash();
    const out12 = path.join(dir, 'o12.json');
    const eq = run(['--history=2026-12-12'], { SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), BOARD_QUARTER_LAG_OUT: out12 });
    assert.equal(eq.status, 0, '--history=DAY is the history mode: ' + (eq.stderr || '').slice(-200));
    assert.equal(JSON.parse(fs.readFileSync(out12, 'utf8')).dataDay, '2026-12-12', '--history=DAY reads that day');
    for (const args of [['--history=2026-12-12'], ['--history='], ['--histroy', '2026-12-12'], ['2026-12-12'],
      ['--history', '2026-12-12', 'extra'], ['--history', '2026-12-12', '--history', '2026-12-11'], ['-history', '2026-12-12']]) {
      const env = args[0] === '--history=2026-12-12' ? { BOARD_QUARTER_LAG_OUT: '' } : { BOARD_QUARTER_LAG_OUT: '', SEC_QUARTERS_CACHE_DIR: '' };
      const r = runFake(args, env);
      assert.notEqual(r.status, 0, 'refused: ' + args.join(' '));
      const expected = args[0] === '--history=2026-12-12' ? /--history needs BOARD_QUARTER_LAG_OUT/ : args[0] === '--history=' ? /--history needs a day/ : /unknown arguments/;
      assert.match(r.stderr, expected, 'named: ' + args.join(' '));
    }
    for (const seam of ['FINDASH_SNAPSHOTS_DIR', 'SEC_QUARTERS_CACHE_DIR', 'EXCHANGE_QUARTERS_DIR', 'BOARD_QUARTER_LAG_HISTORY_DIR', 'BOARD_QUARTER_LAG_ACCEPT_PATH']) {
      const r = runFake([], { RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_OUT: '', [seam]: path.join(dir, 'seam') });
      assert.notEqual(r.status, 0, seam + ' without BOARD_QUARTER_LAG_OUT is refused');
      assert.match(r.stderr, new RegExp(seam + '.* needs? BOARD_QUARTER_LAG_OUT'));
    }
    assert.equal(liveHash(), liveBefore12, 'the live report is unchanged');

    // Q1/Q2: a board file in an unknown format, rows without ticker and broken snapshot series are counted and warned,
    // skipped tickers never become lag rows, and the verdict is not ok.
    const { checkLagReport } = require('../scripts/board-quarter-lag-check.js');
    const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');
    const qBoard = path.join(dir, 'q-board'), qSnaps = path.join(dir, 'q-snaps');
    fs.mkdirSync(qBoard); fs.mkdirSync(qSnaps);
    fs.writeFileSync(path.join(qBoard, 'growth.json'), JSON.stringify({ weird: { rows: [{ ticker: 'AAPL' }] } }));
    fs.writeFileSync(path.join(qBoard, 'value.json'), JSON.stringify({ cohort: { profitable: [{ ticker: 'GMAT3.SA' }, { ticker: 'BADSER' },
      { ticker: 'NULLSNAP' }, { ticker: 'NOSNAP2' }, { name: 'no ticker' }], unprofitable: [] } }));
    const snap = (t, ts) => fs.writeFileSync(path.join(qSnaps, safeSnapshotFilename(t)), JSON.stringify(ts === undefined ? null : { meta: { ticker: t }, timeseries: ts }));
    snap('GMAT3.SA', { revenueQEnds: [], revenueQ: [], grossProfitQEnds: [], grossProfitQ: [] });
    snap('BADSER', { revenueQEnds: 'x', revenueQ: [], grossProfitQEnds: [], grossProfitQ: [] });
    snap('NULLSNAP');
    const out13 = path.join(dir, 'o13.json');
    const r13 = run([], { RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: qBoard, FINDASH_SNAPSHOTS_DIR: qSnaps,
      SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), BOARD_QUARTER_LAG_OUT: out13 });
    assert.equal(r13.status, 0, 'a broken snapshot series does not stop the run: ' + (r13.stderr || '').slice(-300));
    const rep13 = JSON.parse(fs.readFileSync(out13, 'utf8'));
    const { reference: ref13, tickers: t13, withStoredQuarter: w13, withStoredGrossProfit: g13, ...board13 } = rep13.sources.board;
    assert.deepEqual([t13, w13, g13, Array.isArray(ref13?.days)], [1, 0, 0, true], 'the one readable ticker (empty fixture series) has no stored quarter');
    assert.deepEqual(board13, { files: 2, rows: 4, filesWithoutRows: ['growth.json'], rowsWithoutTicker: 1, rowsUnreadable: 0 });
    assert.match(r13.stdout, /::warning::.*board file growth\.json has no rows/);
    assert.match(r13.stdout, /::warning::.*1 board rows have no ticker/);
    assert.equal(rep13.sources.snapshots.unreadable, 2, 'a series in the wrong shape and a null snapshot are unreadable');
    assert.equal(rep13.sources.snapshots.missing, 1);
    assert.match(r13.stdout, /::warning::.*snapshot of BADSER unreadable \(revenueQ series is not a list\)/);
    assert.match(r13.stdout, /::warning::.*snapshot of NULLSNAP unreadable \(not a snapshot object\)/);
    assert.ok(!rep13.rows.some(x => ['BADSER', 'NULLSNAP', 'NOSNAP2'].includes(x.ticker)), 'a skipped ticker never becomes a lag row');
    assert.equal(rep13.boardRows, 1, 'only the readable ticker is counted');
    const v13 = checkLagReport({ outcome: 'success', file: out13, runDate: '2026-12-12' });
    assert.equal(v13.ok, false, 'the verdict is not ok when something was skipped');
    for (const part of [/growth\.json/, /without ticker/, /2 snapshots unreadable/, /1 snapshots missing/]) assert.match(v13.reason, part);

    // B1: a hand-table failure is a run failure, as for every other reader, never an "unreadable snapshot".
    const preload = path.join(dir, 'hand-table-fail.js');
    fs.writeFileSync(preload, `const m = require(${JSON.stringify(path.join(ROOT, 'lib', 'yahoo-q4-known-cases.js'))});
m.prepareSnapshot = () => { const e = new Error('Yahoo Q4 hand table failed: test'); e.code = m.FAILURE_CODE; throw e; };`);
    let hand;
    try {
      execFileSync(process.execPath, ['-r', preload, path.join(ROOT, 'scripts', 'board-quarter-lag.js')], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: qBoard, FINDASH_SNAPSHOTS_DIR: qSnaps,
          SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), BOARD_QUARTER_LAG_OUT: path.join(dir, 'o-hand.json') } });
      hand = { status: 0, stderr: '' };
    } catch (e) { hand = { status: e.status, stderr: String(e.stderr || '') }; }
    assert.notEqual(hand.status, 0, 'a hand-table failure stops the watcher (red verdict)');
    assert.match(hand.stderr, /Yahoo Q4 hand table failed/);
    assert.ok(!fs.existsSync(path.join(dir, 'o-hand.json')), 'and writes no report');

    // Q1: a store that suddenly yields no quarter at all for many board tickers (format change) is named, not quiet.
    const cnFlatEx = path.join(dir, 'cn-flat-ex');
    fs.mkdirSync(cnFlatEx);
    for (const f of ['tw.json', 'br.json', 'in.json']) fs.copyFileSync(path.join(exDir, f), path.join(cnFlatEx, f));
    const cnFlat = JSON.parse(fs.readFileSync(path.join(exDir, 'cn.json'), 'utf8'));
    const cnTickers = Object.keys(cnFlat.companies).filter(t => /\.(SS|SZ)$/.test(t)).slice(0, 6);
    for (const t of cnTickers) for (const list of Object.values(cnFlat.companies[t].ytd || {})) for (const o of list) o.table = 'RENAMED';
    fs.writeFileSync(path.join(cnFlatEx, 'cn.json'), JSON.stringify(cnFlat));
    const cnBoard = path.join(dir, 'cn-board'), cnSnaps = path.join(dir, 'cn-snaps');
    fs.mkdirSync(cnBoard); fs.mkdirSync(cnSnaps);
    fs.writeFileSync(path.join(cnBoard, 'growth.json'), JSON.stringify({ cohort: { profitable: cnTickers.map(ticker => ({ ticker })), unprofitable: [] } }));
    for (const t of cnTickers) fs.writeFileSync(path.join(cnSnaps, safeSnapshotFilename(t)), JSON.stringify({ meta: { ticker: t }, timeseries: { revenueQEnds: [], revenueQ: [], grossProfitQEnds: [], grossProfitQ: [] } }));
    const cnEnv = { RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: cnBoard, FINDASH_SNAPSHOTS_DIR: cnSnaps, SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec') };
    const outCnOk = path.join(dir, 'o-cn-ok.json');
    assert.equal(run([], { ...cnEnv, EXCHANGE_QUARTERS_DIR: exDir, BOARD_QUARTER_LAG_OUT: outCnOk }).status, 0);
    const cnOk = JSON.parse(fs.readFileSync(outCnOk, 'utf8')).sources.cn;
    assert.equal(cnOk.boardTickers, 6);
    assert.ok(cnOk.withQuarters > 0 && !cnOk.collapsed, 'the intact store yields quarters');
    const outCn = path.join(dir, 'o-cn.json');
    const rCn = run([], { ...cnEnv, EXCHANGE_QUARTERS_DIR: cnFlatEx, BOARD_QUARTER_LAG_OUT: outCn });
    assert.equal(rCn.status, 0);
    const cnRep = JSON.parse(fs.readFileSync(outCn, 'utf8'));
    assert.deepEqual([cnRep.sources.cn.boardTickers, cnRep.sources.cn.withQuarters, cnRep.sources.cn.collapsed], [6, 0, true]);
    assert.match(rCn.stdout, /::warning::.*CN source yields no quarter for any of its 6 board tickers/);
    assert.match(checkLagReport({ outcome: 'success', file: outCn, runDate: '2026-12-12' }).reason, /cn yields no quarter/);

    // The calendar likewise: board tickers with a past report date, and a calendar without dates is named.
    const calBoard = path.join(dir, 'cal-board'), calSnaps = path.join(dir, 'cal-snaps');
    fs.mkdirSync(calBoard); fs.mkdirSync(calSnaps);
    const many = Array.from({ length: 50 }, (_, i) => 'CAL' + i);
    fs.writeFileSync(path.join(calBoard, 'growth.json'), JSON.stringify({ cohort: { profitable: many.map(ticker => ({ ticker })), unprofitable: [] } }));
    for (const t of many) fs.writeFileSync(path.join(calSnaps, safeSnapshotFilename(t)), JSON.stringify({ meta: { ticker: t }, timeseries: { revenueQEnds: ['2026-03-31'], revenueQ: [1], grossProfitQEnds: [], grossProfitQ: [] } }));
    const calEnv = { RUN_DATE_UTC: '2026-12-12', BOARD_QUARTER_LAG_BOARD_DIR: calBoard, FINDASH_SNAPSHOTS_DIR: calSnaps, SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec') };
    const calGood = path.join(dir, 'cal-good.json'), calBad = path.join(dir, 'cal-bad.json');
    fs.writeFileSync(calGood, JSON.stringify(Object.fromEntries(many.map(t => [t, { date: '2026-11-01' }]))));
    fs.writeFileSync(calBad, JSON.stringify(Object.fromEntries(many.map(t => [t, { when: '2026-11-01' }]))));
    const outCalGood = path.join(dir, 'o-cal-good.json'), outCalBad = path.join(dir, 'o-cal-bad.json');
    assert.equal(run([], { ...calEnv, SEC_EARNINGS_CALENDAR_PATH: calGood, BOARD_QUARTER_LAG_OUT: outCalGood }).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(outCalGood, 'utf8')).sources.calendar.withPastReport, 50);
    const rCal = run([], { ...calEnv, SEC_EARNINGS_CALENDAR_PATH: calBad, BOARD_QUARTER_LAG_OUT: outCalBad });
    assert.equal(rCal.status, 0);
    assert.equal(JSON.parse(fs.readFileSync(outCalBad, 'utf8')).sources.calendar.collapsed, true);
    assert.match(rCal.stdout, /::warning::.*CALENDAR source yields no past report date for any of its 50 board tickers/);

    // Opus review of ec30e86b (B1, master decision 14.12.): a source falling below three quarters of its reference is
    // named, and stays named while it stays low (the reference is the last day without a drop); a recovery or an
    // accepted level lifts it. Day by day on one output file, as the live report carries its reference.
    const seq = path.join(dir, 'o-seq.json'), acceptFile = path.join(dir, 'accept.json');
    const exVariant = (name, edit) => {
      const d = path.join(dir, name);
      fs.mkdirSync(d);
      for (const f of ['tw.json', 'br.json', 'in.json']) fs.copyFileSync(path.join(exDir, f), path.join(d, f));
      if (edit) { const cn = JSON.parse(fs.readFileSync(path.join(exDir, 'cn.json'), 'utf8')); edit(cn); fs.writeFileSync(path.join(d, 'cn.json'), JSON.stringify(cn)); }
      return d;
    };
    const cnNoKeys = exVariant('cn-nokeys-ex', cn => { for (const t of cnTickers) delete cn.companies[t]; });
    const cnLess1 = exVariant('cn-less1-ex', cn => { delete cn.companies[cnTickers[0]]; });
    const cnLess2 = exVariant('cn-less2-ex', cn => { delete cn.companies[cnTickers[0]]; delete cn.companies[cnTickers[1]]; });
    const cnAbsent = exVariant('cn-absent-ex', null);
    const day = (d, ex, extra = {}) => {
      const r = run([], { ...cnEnv, RUN_DATE_UTC: d, EXCHANGE_QUARTERS_DIR: ex, BOARD_QUARTER_LAG_OUT: seq, BOARD_QUARTER_LAG_ACCEPT_PATH: acceptFile, ...extra });
      assert.equal(r.status, 0, d + ': ' + (r.stderr || '').slice(-300));
      return { ...JSON.parse(fs.readFileSync(seq, 'utf8')).sources.cn, stdout: r.stdout };
    };
    const fell = (x, metric) => (x.dropped || []).find(y => y.metric === metric);
    const d1 = day('2026-12-01', exDir);
    assert.match(d1.stdout, /no earlier reference for .*cn/, 'the first run says the drop check starts with the next run');
    assert.ok(d1.withQuarters >= 5 && !d1.dropped, 'the intact store yields for at least 5 tickers');
    assert.deepEqual(d1.reference, { days: [{ day: '2026-12-01', boardTickers: 6, withQuarters: d1.withQuarters }] });
    // Opus pre-check of d2f8a7a2 (B5, B7): a decline in small steps is named once it reaches a quarter of the best of
    // the last healthy runs (6 to 5 is 0.83, not named; 5 to 4 is 0.8 of yesterday but 0.67 of the best run).
    const d2 = day('2026-12-02', cnLess1);
    assert.ok(!d2.dropped, '6 to 5 board tickers is not named');
    const d3 = day('2026-12-03', cnLess2);
    assert.deepEqual(fell(d3, 'boardTickers'), { metric: 'boardTickers', reference: 6, referenceDay: '2026-12-01', today: 4 }, 'the slow decline is named');
    assert.match(d3.stdout, /::warning::.*CN boardTickers fell from 6 \(2026-12-01\) to 4/);
    const d4 = day('2026-12-04', exDir);
    assert.ok(!d4.dropped, 'the recovered source is no longer named');
    assert.deepEqual(d4.reference.days.map(x => x.day), ['2026-12-01', '2026-12-02', '2026-12-04'], 'a named day does not enter the reference');
    const d5 = day('2026-12-05', cnFlatEx);
    assert.deepEqual(fell(d5, 'withQuarters'), { metric: 'withQuarters', reference: d1.withQuarters, referenceDay: '2026-12-01', today: 0 });
    const v5 = checkLagReport({ outcome: 'success', file: seq, runDate: '2026-12-05' });
    assert.equal(v5.kind, 'incomplete');
    assert.match(v5.reason, /cn withQuarters fell from/);
    // A day without the CN store keeps the reference (B7), so the broken store is still named the day after.
    const d6 = day('2026-12-06', cnAbsent);
    assert.equal(d6.available, false);
    assert.deepEqual(d6.reference.days.map(x => x.day), ['2026-12-01', '2026-12-02', '2026-12-04'], 'an unread source keeps its reference');
    assert.equal(fell(day('2026-12-07', cnFlatEx), 'withQuarters')?.referenceDay, '2026-12-01', 'a source that stays broken stays named');
    fs.writeFileSync(acceptFile, JSON.stringify({ cn: { day: '2026-12-08', reason: 'ok' } }));
    assert.ok(day('2026-12-08', cnFlatEx).dropped, 'an acceptance without a reason is not applied');
    fs.writeFileSync(acceptFile, JSON.stringify({ cn: { day: '2026-12-09', reason: 'checked by hand: the store really lost these quarters' } }));
    const d9 = day('2026-12-09', cnFlatEx);
    assert.ok(!d9.dropped && d9.accepted, 'an accepted level lifts the drop');
    assert.deepEqual(d9.reference, { days: [{ day: '2026-12-09', boardTickers: 6, withQuarters: 0 }] });
    // The acceptance applies once: left in place, it does not silence the next drop (B7).
    const d10 = day('2026-12-10', cnNoKeys);
    assert.deepEqual(d10.dropped, [{ metric: 'boardTickers', reference: 6, referenceDay: '2026-12-09', today: 0 }], 'a key change that empties the coverage is named');
    assert.ok(!day('2026-12-11', exDir).dropped, 'the recovered source is no longer named');
    const again = day('2026-12-11', exDir);
    assert.equal(new Set(again.reference.days.map(x => x.day)).size, again.reference.days.length, 'a second run of the same day replaces its entry');
    // The calendar: board tickers with any valid date in today's calendar.
    const seqCal = path.join(dir, 'o-seq-cal.json');
    assert.equal(run([], { ...calEnv, RUN_DATE_UTC: '2026-12-01', SEC_EARNINGS_CALENDAR_PATH: calGood, BOARD_QUARTER_LAG_OUT: seqCal }).status, 0);
    const cal1 = JSON.parse(fs.readFileSync(seqCal, 'utf8')).sources;
    assert.equal(cal1.calendar.withDate, 50);
    assert.deepEqual([cal1.board.tickers, cal1.board.withStoredQuarter], [50, 50], 'the board measure counts tickers with a dated stored quarter');
    assert.equal(run([], { ...calEnv, RUN_DATE_UTC: '2026-12-02', SEC_EARNINGS_CALENDAR_PATH: calBad, BOARD_QUARTER_LAG_OUT: seqCal }).status, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(seqCal, 'utf8')).sources.calendar.dropped,
      [{ metric: 'withDate', reference: 50, referenceDay: '2026-12-01', today: 0 }], 'a calendar without dates is named against its reference');
    // Opus pre-check of d2f8a7a2 (B2): the board's own series empty for every ticker (a field emptied upstream) is
    // named as collapsed and as a drop, not counted as 50 lags.
    const emptySnaps = path.join(dir, 'cal-snaps-empty');
    fs.mkdirSync(emptySnaps);
    for (const t of many) fs.writeFileSync(path.join(emptySnaps, safeSnapshotFilename(t)), JSON.stringify({ meta: { ticker: t }, timeseries: { revenueQEnds: [], revenueQ: [], grossProfitQEnds: [], grossProfitQ: [] } }));
    const rEmpty = run([], { ...calEnv, RUN_DATE_UTC: '2026-12-03', FINDASH_SNAPSHOTS_DIR: emptySnaps, SEC_EARNINGS_CALENDAR_PATH: calGood, BOARD_QUARTER_LAG_OUT: seqCal });
    assert.equal(rEmpty.status, 0);
    const emptyRep = JSON.parse(fs.readFileSync(seqCal, 'utf8'));
    assert.deepEqual([emptyRep.sources.board.withStoredQuarter, emptyRep.sources.board.collapsed], [0, true]);
    assert.deepEqual(emptyRep.sources.board.dropped, [{ metric: 'withStoredQuarter', reference: 50, referenceDay: '2026-12-01', today: 0 }]);
    assert.match(rEmpty.stdout, /::warning::.*no board ticker has a stored revenue quarter \(50 tickers\)/);
    const vEmpty = checkLagReport({ outcome: 'success', file: seqCal, runDate: '2026-12-03' });
    assert.match(vEmpty.reason, /no stored revenue quarter for any of the 50 board tickers/);
    assert.match(vEmpty.reason, /board withStoredQuarter fell from 50/);
    // Renamed series fields in the snapshots are unreadable snapshots, not empty series.
    const renSnaps = path.join(dir, 'cal-snaps-renamed');
    fs.mkdirSync(renSnaps);
    for (const t of many) fs.writeFileSync(path.join(renSnaps, safeSnapshotFilename(t)), JSON.stringify({ meta: { ticker: t }, timeseries: { revenueQuarterlyEnds: ['2026-03-31'], revenueQuarterly: [1] } }));
    const outRen = path.join(dir, 'o-ren.json');
    const rRen = run([], { ...calEnv, FINDASH_SNAPSHOTS_DIR: renSnaps, SEC_EARNINGS_CALENDAR_PATH: calGood, BOARD_QUARTER_LAG_OUT: outRen });
    assert.equal(rRen.status, 0);
    const ren = JSON.parse(fs.readFileSync(outRen, 'utf8'));
    assert.deepEqual([ren.sources.snapshots.unreadable, ren.rows.length], [50, 0], 'renamed fields: 50 unreadable snapshots, no invented lag');
    assert.match(rRen.stdout, /snapshot of CAL0 unreadable \(revenueQ series missing\)/);
    assert.match(checkLagReport({ outcome: 'success', file: outRen, runDate: '2026-12-12' }).reason, /50 snapshots unreadable/);
    // Opus round on efabdd39 (G1): the same for renamed gross-profit fields (revenue intact), and an emptied stored
    // gross profit across the board is named as a drop of the board's second measure.
    const gpSnaps = (name, gp) => { const d = path.join(dir, name); fs.mkdirSync(d);
      for (const t of many) fs.writeFileSync(path.join(d, safeSnapshotFilename(t)), JSON.stringify({ meta: { ticker: t }, timeseries: { revenueQEnds: ['2026-03-31'], revenueQ: [1], ...gp } }));
      return d; };
    const outGpRen = path.join(dir, 'o-gpren.json');
    const rGpRen = run([], { ...calEnv, FINDASH_SNAPSHOTS_DIR: gpSnaps('gp-renamed', { grossProfitQuarterlyEnds: ['2026-03-31'], grossProfitQuarterly: [1] }),
      SEC_EARNINGS_CALENDAR_PATH: calGood, BOARD_QUARTER_LAG_OUT: outGpRen });
    assert.equal(rGpRen.status, 0);
    const gpRen = JSON.parse(fs.readFileSync(outGpRen, 'utf8'));
    assert.deepEqual([gpRen.sources.snapshots.unreadable, gpRen.rows.length], [50, 0], 'renamed gross-profit fields: 50 unreadable, no invented lag');
    assert.match(rGpRen.stdout, /snapshot of CAL0 unreadable \(grossProfitQ series missing\)/);
    const seqGp = path.join(dir, 'o-seq-gp.json');
    for (const [d, snapsDir] of [['2026-12-01', gpSnaps('gp-full', { grossProfitQEnds: ['2026-03-31'], grossProfitQ: [1] })], ['2026-12-02', gpSnaps('gp-empty', { grossProfitQEnds: [], grossProfitQ: [] })]]) {
      assert.equal(run([], { ...calEnv, RUN_DATE_UTC: d, FINDASH_SNAPSHOTS_DIR: snapsDir, SEC_EARNINGS_CALENDAR_PATH: calGood, BOARD_QUARTER_LAG_OUT: seqGp }).status, 0);
    }
    const gpBoard = JSON.parse(fs.readFileSync(seqGp, 'utf8')).sources.board;
    assert.deepEqual([gpBoard.withStoredQuarter, gpBoard.withStoredGrossProfit, !!gpBoard.collapsed], [50, 0, false]);
    assert.deepEqual(gpBoard.dropped, [{ metric: 'withStoredGrossProfit', reference: 50, referenceDay: '2026-12-01', today: 0 }]);
    assert.match(checkLagReport({ outcome: 'success', file: seqGp, runDate: '2026-12-02' }).reason, /board withStoredGrossProfit fell from 50 \(2026-12-01\) to 0/);

    // A history row whose series is not a list is skipped, counted and warned (master 14.12.: tested on a temp copy of
    // the frozen day through BOARD_QUARTER_LAG_HISTORY_DIR; the protected board-history stays byte for byte as it was).
    const realDay = path.join(ROOT, 'board-history', '2026-12-12');
    const dayHash = () => { const h = require('crypto').createHash('sha256');
      for (const n of fs.readdirSync(realDay).sort()) h.update(n).update(fs.readFileSync(path.join(realDay, n))); return h.digest('hex'); };
    const dayBefore = dayHash();
    const histRoot = path.join(dir, 'history'), histDay = path.join(histRoot, '2026-12-12');
    fs.mkdirSync(histDay, { recursive: true });
    let brokenTicker = null;
    for (const n of fs.readdirSync(realDay)) {
      const doc = JSON.parse(fs.readFileSync(path.join(realDay, n), 'utf8'));
      const list = Array.isArray(doc) ? doc : [...(doc?.cohort?.profitable || []), ...(doc?.cohort?.unprofitable || [])];
      const row = !brokenTicker && list.find(r => r?.ticker && Array.isArray(r.pit?.revenueQEnds) && r.pit.revenueQEnds.length);
      if (row) { brokenTicker = row.ticker; row.pit.revenueQEnds = 'not a list'; }
      fs.writeFileSync(path.join(histDay, n), JSON.stringify(doc));
    }
    assert.ok(brokenTicker, 'a frozen row with a revenue series exists');
    const outH = path.join(dir, 'o-hist.json');
    const rH = run(['--history', '2026-12-12'], { SEC_QUARTERS_CACHE_DIR: path.join(dir, 'no-sec'), BOARD_QUARTER_LAG_HISTORY_DIR: histRoot, BOARD_QUARTER_LAG_OUT: outH });
    assert.equal(rH.status, 0, 'a broken history row does not stop the run: ' + (rH.stderr || '').slice(-300));
    const repH = JSON.parse(fs.readFileSync(outH, 'utf8'));
    assert.equal(repH.sources.board.rowsUnreadable, 1, 'the broken history row is counted');
    assert.match(rH.stdout, new RegExp('::warning::.*board row ' + brokenTicker.replace(/\./g, '\\.') + ' in .* unreadable \\(revenueQ series is not a list\\)'));
    assert.equal(repH.boardRows, JSON.parse(fs.readFileSync(out12, 'utf8')).boardRows - 1, 'exactly that row is not counted');
    assert.equal(dayHash(), dayBefore, 'the protected board-history day is unchanged');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Master decision 14.12.2026: a crashed watcher turns a red X, without stopping the data run or the other guard jobs.
{
  const { checkLagReport } = require('../scripts/board-quarter-lag-check.js');
  const { spawnSync } = require('child_process');
  const dir = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'bql-verdict-'));
  try {
    const file = path.join(dir, 'lag.json');
    const write = doc => fs.writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc));
    // A complete report of a healthy run (every source read, nothing skipped).
    const good = dataDay => ({ dataDay, boardRows: 3, rows: [], sources: { board: { files: 1, rows: 3, filesWithoutRows: [], rowsWithoutTicker: 0, rowsUnreadable: 0 },
      snapshots: { missing: 0, unreadable: 0 }, sec: { available: true, reason: null, companyFilesMissing: 0, companyFilesUnreadable: 0, boardTickers: 3, withQuarters: 3 },
      calendar: { available: true, reason: null, boardTickers: 3, withPastReport: 3 },
      ...Object.fromEntries(['cn', 'tw', 'br', 'in'].map(k => [k, { available: true, reason: null, entriesUnreadable: 0, boardTickers: 0, withQuarters: 0 }])) } });
    write(good('2026-12-15'));
    assert.equal(checkLagReport({ outcome: 'success', file, runDate: '2026-12-15' }).ok, true, 'today\'s report is ok');
    assert.equal(checkLagReport({ outcome: 'success', file, runDate: '2026-12-15' }).kind, 'ok');
    // Each left-out part alone makes the verdict not ok (cycle 3), a missing SEC manifest too (Codex review of
    // 2d1c4c84, F2: without it the whole US source is out for the day).
    const { lagProblems } = require('../scripts/board-quarter-lag-check.js');
    const bad = patch => { const r = good('2026-12-15'); patch(r); return lagProblems(r); };
    assert.deepEqual(lagProblems(good('2026-12-15')), []);
    const secOut = reason => r => { r.sources.sec.available = false; r.sources.sec.reason = reason; };
    for (const [what, patch] of [['missing SEC manifest', secOut('manifest-missing')], ['empty SEC manifest', secOut('manifest-empty')],
      ['unreadable SEC manifest', secOut('manifest-unreadable: x')], ['no TW source', r => { delete r.sources.tw; }],
      ['TW not read', r => { r.sources.tw.available = false; r.sources.tw.reason = 'missing'; }], ['broken BR entry', r => { r.sources.br.entriesUnreadable = 1; }],
      ['missing SEC company file', r => { r.sources.sec.companyFilesMissing = 1; }], ['unreadable SEC company file', r => { r.sources.sec.companyFilesUnreadable = 1; }],
      ['collapsed IN', r => { r.sources.in.collapsed = true; }], ['zero board rows', r => { r.boardRows = 0; }], ['unreadable board row', r => { r.sources.board.rowsUnreadable = 1; }],
      ['no snapshots part', r => { delete r.sources.snapshots; }], ['staged calendar missing', r => { r.sources.calendar.stagedMissing = true; }],
      ['CN fell', r => { r.sources.cn.dropped = [{ metric: 'withQuarters', reference: 100, referenceDay: '2026-12-14', today: 2 }]; }]]) assert.equal(bad(patch).length, 1, what + ' is one problem');
    const incomplete = good('2026-12-15'); incomplete.sources.br.entriesUnreadable = 1; write(incomplete);
    assert.equal(checkLagReport({ outcome: 'success', file, runDate: '2026-12-15' }).kind, 'incomplete', 'written but something left out');
    for (const outcome of ['failure', 'cancelled', 'skipped', '', undefined]) {
      assert.equal(checkLagReport({ outcome, file, runDate: '2026-12-15' }).ok, false, 'step outcome ' + outcome + ' is not ok');
    }
    write(good('2026-12-14'));
    const stale = checkLagReport({ outcome: 'success', file, runDate: '2026-12-15' });
    assert.equal(stale.ok, false, 'the report of the day before (left by a crash) is not ok');
    assert.match(stale.reason, /not today/);
    assert.equal(stale.kind, 'missing');
    write('{"dataDay": "2026-12-15", "rows": [');
    assert.match(checkLagReport({ outcome: 'success', file, runDate: '2026-12-15' }).reason, /unreadable/);
    write({ dataDay: '2026-12-15' });
    assert.equal(checkLagReport({ outcome: 'success', file, runDate: '2026-12-15' }).ok, false, 'a report without rows is not ok');
    assert.match(checkLagReport({ outcome: 'success', file: path.join(dir, 'none.json'), runDate: '2026-12-15' }).reason, /missing/);
    // CLI: the verdict reaches GITHUB_OUTPUT and the check itself never fails the step.
    const ghOut = path.join(dir, 'gh-out');
    write(good('2026-12-14'));
    const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'board-quarter-lag-check.js')], { encoding: 'utf8',
      env: { ...process.env, LAG_WATCHER_OUTCOME: 'success', RUN_DATE_UTC: '2026-12-15', BOARD_QUARTER_LAG_OUT: file, GITHUB_OUTPUT: ghOut } });
    assert.equal(cli.status, 0);
    assert.match(fs.readFileSync(ghOut, 'utf8'), /^ok=false\nkind=missing\nreason=report is for 2026-12-14, not today 2026-12-15\n$/);
    // Codex review of 2d1c4c84 (F1): GITHUB_OUTPUT is written only in a temp folder outside any git checkout. A refused
    // path writes nothing and fails the step, so the job reads no verdict and turns red. The targets are a folder in
    // temp that holds a .git (another checkout) and a folder outside temp that does not exist.
    const { outputRefusal } = require('../scripts/board-quarter-lag-check.js');
    const otherClone = path.join(dir, 'other-clone');
    fs.mkdirSync(path.join(otherClone, '.git'), { recursive: true });
    const outsideTemp = path.join(path.parse(ROOT).root, 'bql-no-such-folder-' + process.pid, 'gh-out');
    assert.ok(outputRefusal(path.join(ROOT, 'bql-gh-out')), 'this checkout is refused (not written to, also not by the CLI)');
    for (const target of [path.join(otherClone, 'gh-out'), path.join(otherClone, 'data-health', 'board-quarter-lag.json'), outsideTemp]) {
      assert.ok(outputRefusal(target), 'refused: ' + target);
      const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'board-quarter-lag-check.js')], { encoding: 'utf8',
        env: { ...process.env, LAG_WATCHER_OUTCOME: 'success', RUN_DATE_UTC: '2026-12-15', BOARD_QUARTER_LAG_OUT: file, GITHUB_OUTPUT: target } });
      assert.equal(r.status, 1, 'a refused GITHUB_OUTPUT fails the step: ' + target);
      assert.match(r.stdout, /::error::GITHUB_OUTPUT /);
      assert.ok(!fs.existsSync(target), 'nothing written to ' + target);
    }
    assert.equal(outputRefusal(''), 'is empty');
    assert.equal(outputRefusal(ghOut), null, 'a file in temp outside any checkout is allowed');
    // On the runner GITHUB_OUTPUT lies under RUNNER_TEMP (/home/runner/work/_temp/_runner_file_commands), which is not
    // the child's temp folder here: TEMP, TMP and TMPDIR point elsewhere, so only RUNNER_TEMP allows the file.
    const runnerTemp = path.join(dir, 'runner'), childTemp = path.join(dir, 'child-temp');
    const cmdFile = path.join(runnerTemp, '_runner_file_commands', 'set_output_x');
    fs.mkdirSync(path.dirname(cmdFile), { recursive: true });
    fs.mkdirSync(childTemp);
    const runVerdict = (runner, target = cmdFile) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'board-quarter-lag-check.js')], { encoding: 'utf8',
      env: { ...process.env, LAG_WATCHER_OUTCOME: 'success', RUN_DATE_UTC: '2026-12-14', BOARD_QUARTER_LAG_OUT: file, GITHUB_OUTPUT: target,
        TEMP: childTemp, TMP: childTemp, TMPDIR: childTemp, RUNNER_TEMP: runner } });
    const noRunner = runVerdict('');
    assert.equal(noRunner.status, 1, 'without RUNNER_TEMP that file is outside every temp folder');
    assert.ok(!fs.existsSync(cmdFile));
    const withRunner = runVerdict(runnerTemp);
    assert.equal(withRunner.status, 0, 'GITHUB_OUTPUT under RUNNER_TEMP is written: ' + withRunner.stdout);
    assert.match(fs.readFileSync(cmdFile, 'utf8'), /^ok=true\nkind=ok\n/);
    assert.equal(fs.statSync(cmdFile).nlink, 1, 'runner output has one link');
    const singleAgain = runVerdict(runnerTemp);
    assert.equal(singleAgain.status, 0, 'an existing single-link runner output is still written');
    assert.match(fs.readFileSync(cmdFile, 'utf8'), /^ok=true\nkind=ok\n.*\nok=true\nkind=ok\n/s);
    const checkoutFile = path.join(otherClone, 'linked-output'), linkedCmd = path.join(runnerTemp, '_runner_file_commands', 'linked_output');
    fs.writeFileSync(checkoutFile, 'keep checkout');
    fs.linkSync(checkoutFile, linkedCmd);
    const linkedVerdict = runVerdict(runnerTemp, linkedCmd);
    assert.equal(linkedVerdict.status, 1, 'a hardlinked GITHUB_OUTPUT fails the verdict step');
    assert.match(linkedVerdict.stdout, /::error::GITHUB_OUTPUT .*more than one hard link/);
    assert.equal(fs.readFileSync(checkoutFile, 'utf8'), 'keep checkout', 'the checkout file is not changed');
    assert.equal(fs.readFileSync(linkedCmd, 'utf8'), 'keep checkout', 'the temp link is not changed');
    // Codex review of 4975085 (F1): a symbolic link as output, also a dangling one whose target in a checkout does not
    // exist yet, is refused before any write. In-process on every platform (lstat reports a link), and with a real
    // dangling link where the system allows creating one (Linux CI; Windows without developer mode answers EPERM).
    {
      const { outputRefusal: refusal } = require('../scripts/board-quarter-lag-check.js');
      const fakeLink = path.join(runnerTemp, '_runner_file_commands', 'fake_link_output');
      const realLstat = fs.lstatSync;
      fs.lstatSync = (p, ...rest) => (path.resolve(p) === path.resolve(fakeLink)
        ? { isSymbolicLink: () => true, isFile: () => false } : realLstat(p, ...rest));
      const prevRunner = process.env.RUNNER_TEMP;
      process.env.RUNNER_TEMP = runnerTemp;
      try { assert.equal(refusal(fakeLink), 'is a symbolic link', 'a link as output is refused'); }
      finally { fs.lstatSync = realLstat; if (prevRunner === undefined) delete process.env.RUNNER_TEMP; else process.env.RUNNER_TEMP = prevRunner; }
      const missingInCheckout = path.join(otherClone, 'new-output.txt'), danglingCmd = path.join(runnerTemp, '_runner_file_commands', 'dangling_output');
      let linked = true;
      try { fs.symlinkSync(missingInCheckout, danglingCmd, 'file'); } catch (e) {
        if (e.code !== 'EPERM') throw e;
        linked = false;
        console.log('board-quarter-lag: real dangling-symlink case not run here: creating symbolic links is not allowed (EPERM)');
      }
      if (linked) {
        const danglingVerdict = runVerdict(runnerTemp, danglingCmd);
        assert.equal(danglingVerdict.status, 1, 'a dangling symlink as GITHUB_OUTPUT fails the verdict step');
        assert.match(danglingVerdict.stdout, /::error::GITHUB_OUTPUT .*symbolic link/);
        assert.ok(!fs.existsSync(missingInCheckout), 'no file is created in the checkout through the link');
      }
    }

    // Wiring in daily-pull.yml.
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'daily-pull.yml'), 'utf8').replace(/\r\n/g, '\n');
    const block = (from, to) => { const a = wf.indexOf(from), b = wf.indexOf(to, a + 1); assert.ok(a >= 0 && b > a, 'block ' + from.trim()); return wf.slice(a, b); };
    const scoring = block('\n  scoring:\n', '\n  druckenmiller-guard:\n');
    assert.match(scoring, /\n {6}lag_watcher_ok: \$\{\{ steps\.lag_verdict\.outputs\.ok \}\}\n/, 'scoring hands the verdict on');
    assert.match(scoring, /\n {6}lag_watcher_reason: \$\{\{ steps\.lag_verdict\.outputs\.reason \}\}\n/);
    assert.match(scoring, /\n {6}lag_watcher_kind: \$\{\{ steps\.lag_verdict\.outputs\.kind \}\}\n/);
    const step = name => { const a = scoring.indexOf('\n      - name: ' + name + '\n'); assert.ok(a >= 0, 'step ' + name);
      const b = scoring.indexOf('\n      - name: ', a + 1); return scoring.slice(a, b < 0 ? undefined : b); };
    const watcher = step('Board quarter lag watcher'), verdict = step('Board quarter lag watcher verdict');
    assert.match(watcher, /\n {8}id: lag_watcher\n/);
    assert.match(watcher, /\n {8}continue-on-error: true\n/, 'the watcher never stops the data run');
    assert.match(verdict, /\n {8}id: lag_verdict\n/);
    assert.match(verdict, /\n {8}if: \$\{\{ !cancelled\(\) \}\}\n/, 'the verdict is also written after an earlier failed step');
    assert.match(verdict, /\n {8}continue-on-error: true\n/, 'the verdict step never stops the data run');
    assert.match(verdict, /\n {10}LAG_WATCHER_OUTCOME: \$\{\{ steps\.lag_watcher\.outcome \}\}\n/);
    assert.match(verdict, /\n {8}run: node scripts\/board-quarter-lag-check\.js\n/);
    assert.ok(scoring.indexOf(verdict) === scoring.indexOf(watcher) + watcher.length, 'the verdict follows the watcher directly');
    const job = block('\n  quartals-rueckstand-waechter:\n', '\n  laufstatus:\n');
    assert.match(job, /\n {4}needs: scoring\n/);
    assert.match(job, /\n {4}if: \$\{\{ !cancelled\(\) && needs\.scoring\.result == 'success' \}\}\n/, 'the job does not add a second red to a failed scoring');
    assert.match(job, /\n {10}LAG_OK: \$\{\{ needs\.scoring\.outputs\.lag_watcher_ok \}\}\n/);
    assert.match(job, /\n {10}LAG_KIND: \$\{\{ needs\.scoring\.outputs\.lag_watcher_kind \}\}\n/);
    assert.match(block('\n  laufstatus:\n', '\n    runs-on:'), /needs: \[[^\]]*\bquartals-rueckstand-waechter\b[^\]]*\]/, 'the status marker waits for the job');
    // The job's shell turns anything but ok=true red (an empty verdict too) and passes ok=true.
    const shell = job.slice(job.indexOf('run: |\n') + 'run: |\n'.length).split('\n').map(l => l.slice(10)).join('\n');
    const bash = spawnSync('bash', ['--version'], { encoding: 'utf8' });
    if (bash.status === 0) {
      const runJob = env => spawnSync('bash', ['-e', '-c', shell], { encoding: 'utf8', env: { ...process.env, LAG_OK: '', LAG_REASON: '', LAG_KIND: '', ...env } });
      assert.equal(runJob({ LAG_OK: 'true', LAG_REASON: 'report of 2026-12-15 written' }).status, 0, 'ok stays green');
      for (const ok of ['false', '']) {
        const r = runJob({ LAG_OK: ok });
        assert.equal(r.status, 1, 'verdict "' + ok + '" turns the job red');
        assert.match(r.stdout, /::error::Der Quartals-Rueckstand-Waechter hat heute keinen gueltigen Bericht geschrieben/);
        // Codex review of 2d1c4c84 (F7): which report tomorrow's US refresh reads is not known here.
        assert.match(r.stdout, /ungeklaert/);
        assert.doesNotMatch(r.stdout, /richtet sich nach dem alten Bericht/);
      }
      // Opus review of ec30e86b (B5): a report written today but incomplete is not called missing.
      const inc = runJob({ LAG_OK: 'false', LAG_KIND: 'incomplete' });
      assert.equal(inc.status, 1, 'an incomplete report turns the job red');
      assert.match(inc.stdout, /::error::Der Quartals-Rueckstand-Waechter konnte heute nicht alle Quellen vollstaendig auswerten/);
      assert.doesNotMatch(inc.stdout, /keinen gueltigen Bericht/);
      assert.match(runJob({ LAG_OK: 'false', LAG_KIND: 'missing' }).stdout, /keinen gueltigen Bericht/);
    } else console.log('note: bash not found, the job shell was not executed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
