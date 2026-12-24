#!/usr/bin/env node
'use strict';
/**
 * The day a source leaves the board quarter lag watcher (23.12.2026: IN, the store of the Indian exchange).
 *
 * The watcher reads its own report of the day before (remembered dates, reference levels). That committed report still
 * lists `sources.in` with 182 board tickers. The next run must drop the source without calling it missing, collapsed or
 * fallen, and the verdict (board-quarter-lag-check.js) must stay ok. Everything is written to a temp folder.
 *
 * Run: node tests/board-quarter-lag-quelle-entfernt.test.js   (exit 0/1)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');
const { checkLagReport } = require('../scripts/board-quarter-lag-check.js');

const ROOT = path.join(__dirname, '..');
const COMMITTED = path.join(ROOT, 'data-health', 'board-quarter-lag.json');
const EX = path.join(ROOT, 'external-data', 'exchange-quarters');
const before = fs.readFileSync(COMMITTED);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lag-quelle-'));
const write = (file, doc) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(doc)); };
const nextDay = day => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);

try {
  const prior = JSON.parse(before);
  // The committed report of 23.12.2026 lists the source; once a later run has rewritten it, the same entry is put back
  // here, so the transition stays tested.
  prior.sources.in ??= { available: true, reason: null, entriesUnreadable: 0, boardTickers: 182, withQuarters: 182,
    reference: { days: [{ day: prior.dataDay, boardTickers: 182, withQuarters: 182 }] } };
  assert.ok(prior.sources.in.reference.days.length, 'the report of the day before carries a reference for IN');
  const runDate = nextDay(prior.dataDay);

  // A small board with firms of every source that stays, and Indian firms that no source covers any more.
  const read = f => JSON.parse(fs.readFileSync(path.join(EX, f), 'utf8'));
  const cn = Object.keys(read('cn.json').companies).filter(t => /\.(SS|SZ)$/.test(t)).slice(0, 6);
  const tw = Object.keys(read('tw.json').companies).slice(0, 6), br = Object.keys(read('br.json').tickers).slice(0, 6);
  const india = ['CUPID.NS', 'BOSCHLTD.NS', 'BOSCHLTD.BO'];
  const tickers = [...new Set([...cn, ...tw, ...br, ...india, 'USONE'])];
  write(path.join(dir, 'board', 'growth.json'), { cohort: { profitable: tickers.map(ticker => ({ ticker })), unprofitable: [] } });
  for (const t of tickers) write(path.join(dir, 'snaps', safeSnapshotFilename(t)),
    { meta: { ticker: t }, timeseries: { revenueQEnds: ['2026-03-31'], revenueQ: [1], grossProfitQEnds: ['2026-03-31'], grossProfitQ: [1] } });
  write(path.join(dir, 'sec', '_manifest.json'), { entries: { '0000000001': { ticker: 'USONE', tickers: ['USONE'] } } });
  write(path.join(dir, 'sec', '0000000001.json'), { cik: 1, facts: { 'us-gaap': { Revenues: { units: { USD: [
    { start: '2026-01-01', end: '2026-03-31', val: 1, form: '10-Q', filed: '2026-05-01', accn: '0000000001-26-000001', fy: 2026, fp: 'Q1' }] } } } } });
  write(path.join(dir, 'calendar.json'), { USONE: { date: runDate } });

  const run = (name, priorReport, exchangeDir = EX) => {
    const out = path.join(dir, name + '.json');
    write(out, priorReport);
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'board-quarter-lag.js')], { cwd: ROOT, encoding: 'utf8', env: {
      ...process.env, RUN_DATE_UTC: runDate, BOARD_QUARTER_LAG_OUT: out, BOARD_QUARTER_LAG_BOARD_DIR: path.join(dir, 'board'),
      FINDASH_SNAPSHOTS_DIR: path.join(dir, 'snaps'), SEC_QUARTERS_CACHE_DIR: path.join(dir, 'sec'), EXCHANGE_QUARTERS_DIR: exchangeDir,
      SEC_EARNINGS_CALENDAR_PATH: path.join(dir, 'calendar.json'), BOARD_QUARTER_LAG_ACCEPT_PATH: path.join(dir, 'no-accept.json') } });
    assert.equal(r.status, 0, name + ': ' + (r.stderr || '').slice(-400));
    return { report: JSON.parse(fs.readFileSync(out, 'utf8')), stdout: r.stdout, verdict: checkLagReport({ outcome: 'success', file: out, runDate }) };
  };
  const withoutIndia = (x, what) => {
    assert.ok(!('in' in x.report.sources), what + ': the new report no longer lists the source');
    assert.ok(!/\bIN\b/.test(x.stdout), what + ': no warning about the source: ' + x.stdout);
    assert.ok(!/(^|[:;] )in /.test(x.verdict.reason), what + ': the verdict does not name it: ' + x.verdict.reason);
    assert.ok(!x.report.rows.some(r => india.includes(r.ticker) && r.source === 'exchange'), what + ': no exchange row for an Indian firm');
    assert.equal(x.report.dataDay, runDate);
  };

  // 1. The committed report as it is. The fixture board is far smaller than the real one, so the sources that stay are
  //    named as fallen; that proves the reference levels of the day before were read, and IN is not among them.
  const real = run('committed', prior);
  withoutIndia(real, 'committed report');
  assert.match(real.verdict.reason, /cn boardTickers fell from \d+/, 'the references of the day before were read');

  // 2. The same report without the reference levels of the other sources: nothing is left to complain about.
  const only = structuredClone(prior);
  for (const [key, s] of Object.entries(only.sources)) if (key !== 'in') delete s.reference;
  const clean = run('only-in', only);
  withoutIndia(clean, 'only IN remembered');
  assert.deepEqual([clean.verdict.ok, clean.verdict.kind], [true, 'ok'], 'the verdict is ok: ' + clean.verdict.reason);
  for (const key of ['cn', 'tw', 'br', 'sec', 'calendar']) assert.equal(clean.report.sources[key].available, true, key + ' is still read');

  // 3. Not vacuous: a source that stays in the watcher and loses its store is still named.
  const exNoBr = path.join(dir, 'ex-no-br');
  fs.mkdirSync(exNoBr);
  for (const f of ['cn.json', 'tw.json']) fs.copyFileSync(path.join(EX, f), path.join(exNoBr, f));
  const lost = run('br-lost', only, exNoBr);
  assert.equal(lost.verdict.ok, false);
  assert.match(lost.verdict.reason, /br not read \(missing\)/);

  assert.ok(fs.readFileSync(COMMITTED).equals(before), 'the committed report is unchanged');
  console.log(`board-quarter-lag-quelle-entfernt: IN of ${prior.dataDay} leaves the report of ${runDate} without a red, a lost BR store is still named`);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
