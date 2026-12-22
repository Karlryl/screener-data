'use strict';
// tests/sec-official-boards.test.js: what the scoring can still compute from official figures alone (W17, shadow).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), zlib = require('node:zlib'), { spawnSync } = require('node:child_process');
const { filedStatements } = require('../lib/sec-official-statements.js');
const { officialSnapshot, assess } = require('../scripts/sec-official-boards.js');
const aapl = filedStatements(JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-official-statements', 'aapl.json'), 'utf8')), { asOf: '2026-12-19', sic: 3571 });
const today = { meta: { ticker: 'AAPL', name: 'Apple Inc.', sector: 'Technology', industry: 'Consumer Electronics', country: 'United States', exchangeName: 'NMS', reportingCurrency: 'USD', tradingCurrency: 'USD', opIncSource: 'yahoo-adjusted', statementPeriods: { annualRev: [1] } },
  marketCap: { value: 3e12 }, price: { regularMarketPrice: 200 }, external: { x: 1 }, secAnnual: { annualOpInc: [1] },
  metrics: { revenueTTM: { value: 1 }, beta: { value: 1.1 }, returnOnEquity: { value: 9 } }, timeseries: { revenueQ: [{ value: 111 }], foreign: [1] }, annual: { annualRev: [{ value: 222 }], annualSBC: [333] } };

test('no company figure of the vendor survives: official or null, with the official period ends; market data stays', () => {
  const s = officialSnapshot(today, aapl);
  assert.deepEqual([s.timeseries.revenueQ[0].value, s.timeseries.revenueQEnds[0], s.timeseries.revenueQ.length, s.timeseries.foreign], [114477e6, '2026-09-26', 8, undefined]);
  assert.deepEqual([s.annual.annualRev[0].value, s.annual.annualCapex[0], s.annual.annualSBC[0]], [478834e6, -9041e6, null], 'share-based pay is not in the fixture, so it is empty and not 333');
  assert.deepEqual([s.metrics.revenueTTM.value, s.metrics.beta.value, s.metrics.returnOnEquity], [478834e6, 1.1, undefined]);
  assert.deepEqual([s.secAnnual, s.meta.opIncSource, s.meta.statementPeriods, s.marketCap.value], [undefined, undefined, undefined, 3e12]);
  assert.equal(today.timeseries.revenueQ[0].value, 111, 'the input is not changed');
});
test('the scoring code itself says which axes are left; without revenue the listing loses its board', () => {
  const a = assess(officialSnapshot(today, aapl));
  assert.deepEqual([a.on, a.board, a.missing], [true, 'tech-hardware', ['capitalEfficiency', 'dilution']]);
  const none = { ...aapl, quarters: aapl.quarters.map((q) => ({ ...q, revenue: { value: null, reason: 'x' } })), years: aapl.years.map((y) => ({ ...y, revenue: { value: null, reason: 'x' } })), derived: {} };
  assert.deepEqual(assess(officialSnapshot(today, none)).on, false);
});
test('CON is found under the name its snapshot has on disk (_CON.json, a reserved name on Windows)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-boards-'));
  try {
    fs.mkdirSync(path.join(dir, 'snapshots'));
    fs.writeFileSync(path.join(dir, 'snapshots', '_CON.json'), JSON.stringify(today));
    fs.writeFileSync(path.join(dir, 'listings.json'), JSON.stringify([{ ticker: 'CON', cik: '1', board: 'tech-hardware' }]));
    fs.writeFileSync(path.join(dir, 'statements.ndjson.gz'), zlib.gzipSync(JSON.stringify({ ...aapl, cik: '1', status: 'ok' }) + '\n'));
    const run = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'sec-official-boards.js'), '--store', dir, '--snapshots', path.join(dir, 'snapshots')], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(JSON.parse(run.stdout).total.listings, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
