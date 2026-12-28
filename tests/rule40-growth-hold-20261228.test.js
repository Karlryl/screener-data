'use strict';
// 28.12.2026 (#301): the Rule-of-40 board applies the same growth hold as the boards, the filter and the excluded list
// (lib/shown-growth-hold.js). 600897.SS has no trailing margin today; with one, its growth of -14.9 %, which the exchange
// comparison rejects, and a Rule-of-40 sum built on it would have stood on this board.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r40-hold-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const v1Dir = path.join(tmp, 'v1'), snapshotsDir = path.join(tmp, 'snapshots'), exchange = path.join(tmp, 'exchange');
for (const dir of [path.join(v1Dir, 'full'), snapshotsDir, exchange]) fs.mkdirSync(dir, { recursive: true });
process.env.RUN_DATE_UTC = '2026-12-26';
process.env.FINDASH_SNAPSHOTS_DIR = snapshotsDir;
process.env.EXCHANGE_QUARTERS_DIR = exchange;
const fixture = require('./fixtures/rule40-growth-hold-20261228.json');
fs.writeFileSync(path.join(exchange, 'cn.json'), JSON.stringify(fixture.store));
const generated_at = '2026-12-26T12:00:00Z', TICKER = '600897.SS', WRITER = path.join(root, 'scripts', 'write-rule40-export.js');
fs.writeFileSync(path.join(v1Dir, 'index.json'), JSON.stringify({ schema: 'findash-export/v1', generated_at, branches: ['industrials'] }));
fs.writeFileSync(path.join(v1Dir, 'full', 'industrials.json'), JSON.stringify({ generated_at, profitable: [], unprofitable: [] }));

const { shownGrowthHold } = require('../lib/shown-growth-hold.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const now = require('../scripts/write-rule40-export.js');
const gate = '    if (shownGrowthHold(snapshot)) { abgewiesen.keinWachstum++; continue; }\n';
const source = fs.readFileSync(WRITER, 'utf8').replace(/\r\n/g, '\n');
assert.equal(source.split(gate).length, 2, 'the gate stands once');
const before = new Module(WRITER, module); before.filename = WRITER; before.paths = Module._nodeModulePaths(path.dirname(WRITER));
before._compile(source.replace(gate, ''), WRITER);

// The stored packet; margin null = as stored, without a trailing margin.
function packet(ticker, margin) {
  const s = structuredClone(fixture.snapshot); s.meta.ticker = ticker;
  if (margin !== null) { s.metrics.fcfMarginTTM = { value: margin, source: 'yahoo-fts-ttm', periodEnd: '2026-09-30' }; delete s.meta.fcfMarginTTMSuppressed; }
  return s;
}
function run(writer, snapshot) {
  for (const f of fs.readdirSync(snapshotsDir)) fs.rmSync(path.join(snapshotsDir, f));
  fs.writeFileSync(path.join(snapshotsDir, snapshot.meta.ticker + '.json'), JSON.stringify(snapshot));
  const c = writer.sammleKandidaten({ v1Dir, snapshotsDir });
  return { rejected: c.abgewiesen, rows: writer.baueZeilen(c.kandidaten).rows };
}

test('held growth reaches neither the growth field nor a Rule-of-40 sum; red without the gate', () => {
  assert.equal(shownGrowthHold(prepareSnapshot(packet(TICKER, 55)))?.rule, 'exchange');
  const old = run(before.exports, packet(TICKER, 55));
  assert.deepEqual(old.rows.map(r => [r.ticker, r.revGrowthYoYPct, r.r40]), [[TICKER, -14.9, 40.1]], 'what the board would have shown');
  const r = run(now, packet(TICKER, 55));
  assert.deepEqual(r.rows, []);
  const noGrowth = packet(TICKER, 55); noGrowth.timeseries.revenueQ = []; noGrowth.timeseries.revenueQEnds = [];
  noGrowth.annual.annualRev = noGrowth.annual.annualRev.map((v, i) => i ? null : v);
  const none = run(now, noGrowth);
  assert.deepEqual([r.rejected.keinWachstum, none.rejected.keinWachstum, none.rows], [1, 1, []], 'treated like a firm without growth');
});

test('the stored packet and a firm the comparison does not reject are untouched', () => {
  const stored = run(now, packet(TICKER, null));
  assert.deepEqual(stored, run(before.exports, packet(TICKER, null)));
  assert.equal(stored.rejected.keinWachstum, 0, 'without a margin the margin gate counts it, as before');
  const control = run(now, packet('CONTROL.SS', 55));
  assert.equal(control.rows.length, 1); assert.deepEqual(control.rejected, run(before.exports, packet('CONTROL.SS', 55)).rejected);
});
