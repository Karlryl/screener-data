'use strict';
// Codex review 13.12.2026 (P1, PR 197): a board vintage for an earlier day (--date --allow-backfill) must fill SEC
// quarters only from filings up to that day, never from today's store. Runs in its own process, because the SEC
// store directory is read once per process (lib/yahoo-q4-known-cases.js).
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'bh-sec-asof-'));
const secDir = path.join(root, 'sec-quarters');
fs.mkdirSync(secDir); fs.mkdirSync(path.join(root, 'snapshots'));
process.env.SEC_QUARTERS_CACHE_DIR = secDir;
const { compactSecQuarters } = require('../lib/sec-quarter-store.js');
const writer = require('../scripts/write-board-history.js');
const fact = (start, end, val, form = '10-Q', filed = '2026-11-01', accn = '0000000000-26-000001', fy = 2026, fp = 'Q3') =>
  ({ start, end, val, form, filed, accn, fy, fp });
const cf = { cik: 123, facts: { 'us-gaap': { Revenues: { units: { USD: [
  fact('2026-07-01', '2026-09-30', 100),
  fact('2026-04-01', '2026-06-30', 90, '10-Q', '2026-08-01', '0000000000-26-000004', 2026, 'Q2'),
  fact('2025-07-01', '2025-09-30', 80, '10-Q', '2025-11-01', '0000000000-25-000001', 2025),
] } } } } };
fs.writeFileSync(path.join(secDir, '_manifest.json'), JSON.stringify({ entries: { '0000000123': { ticker: 'SECT' } } }));
fs.writeFileSync(path.join(secDir, '0000000123.json'), JSON.stringify(compactSecQuarters(cf, '2026-12-12T12:00:00Z')));
const ends = ['2026-06-30', '2025-09-30'];
fs.writeFileSync(path.join(root, 'snapshots', 'SECT.json'), JSON.stringify({
  meta: { ticker: 'SECT', reportingCurrency: 'USD', reportingCurrencyOriginal: 'USD', fxRateApplied: 1, asOf: '2026-07-10T03:00:00Z',
    statementPeriods: { revenueQ: ends.map(end => ({ end, duration: '3M' })) } },
  timeseries: { revenueQ: [{ value: 90 }, { value: 80 }], revenueQEnds: ends.slice(),
    grossProfitQ: [null, null], grossProfitQEnds: ends.slice(), opIncQ: [null, null], opIncQEnds: ends.slice(), netIncomeQ: [null, null] },
}));
const pitEnds = date => {
  writer._setPaths(root);
  try {
    const v = writer.buildBoardVintage('fixture', [{ ticker: 'SECT', score: 50 }], date, {});
    const row = Object.values(v.cohort).flat().find(r => r.ticker === 'SECT');
    assert.ok(row && row.pit, 'fixture row has a PIT block');
    return row.pit.revenueQEnds || [];
  } finally { writer._setPaths(); }
};
try {
  assert.ok(!pitEnds('2026-07-15').includes('2026-09-30'), 'backfill for 15.07.: no quarter filed on 01.11.');
  assert.ok(pitEnds('2026-12-12').includes('2026-09-30'), 'control: the vintage of 12.12. carries the filed quarter');
  console.log('board-history-sec-asof: the vintage day bounds the SEC quarter fill');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
