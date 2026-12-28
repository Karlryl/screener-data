'use strict';
// 28.12.2026: the trailing revenue of Honeywell mixed the year 2025 with the Aerospace business and nine months 2025 without it (37,743 instead of
// 20,216 m USD). FCF margin, P/S and EV/Sales stood on it. They stay empty with one German sentence until a person removes the row (reviewHolds);
// no figure of our own is entered. Growth compares two recast quarters and stays.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fcf-hon-'));
const main = path.join(tmp, 'main'), small = path.join(tmp, 'small');
for (const dir of [main, small]) fs.mkdirSync(dir);
process.env.RUN_DATE_UTC = '2026-12-26';
process.env.FINDASH_SNAPSHOTS_DIR = main;
process.env.FINDASH_SMALLCAP_SNAPSHOTS_DIR = small;
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const H = require('../lib/financial-known-cases.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { overviewMetric } = require('../src/scoring/overview.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const F = require('../scripts/write-filter-universe.js');
const WRITER = require.resolve('../scripts/write-findash-export.js');
const fixture = require('./fixtures/hand-table-fcf-hon-20261228.json');

const LISTINGS = ['HON', '1HON.MI', 'ALD0.DE', 'HON2.VI'];
const hold = H.reviewHold('HON');
const packet = () => structuredClone(fixture.snapshot);
for (const dir of [main, small]) fs.writeFileSync(path.join(dir, 'HON.json'), JSON.stringify(packet()));
const round = (x, n) => Math.round(x * 10 ** n) / 10 ** n;

function board() {
  delete require.cache[WRITER]; const W = require(WRITER); // fresh each time: it caches what it read of a snapshot
  const s = prepareSnapshot(packet());
  return W.mapBoardRow({ ticker: 'HON', name: s.meta.name, score: 60, track: 'profitable', lamps: [], revGrowthYoYPct: revGrowthLeg(s).pct,
    marketCap: null, overview: overviewMetric(s) }, 0, 'main');
}
const filter = () => F.buildUniverse({ snapshots: [prepareSnapshot(packet())], excluded: new Map([['HON', ['test']]]), athEntries: {},
  generatedAt: '2026-12-26T12:00:00Z' }).rows[0];
function check() {
  const r = board(), f = filter();
  assert.equal(r.fcfMarginPct, undefined); assert.equal(r.fcfMarginReason, 'implausible'); assert.equal(r.overview.companion, null);
  assert.equal(r.financialDataReasons.filter(x => x === hold.reason).length, 1); assert.equal(round(r.revGrowthYoYPct, 2), 1.32);
  assert.deepEqual([f.fcf, f.fp, f.r40, f.ps, f.evs], Array(5).fill(undefined));
  assert.equal(f.aus.filter(x => x === hold.reason).length, 1); assert.equal(f.g, 1.32);
}

test('the filings refute the trailing revenue for the same twelve months', () => {
  const n = hold.sources.slice(0, 4).map(s => s.quote.match(/\d[\d,]*/g).map(x => Number(x.replace(/,/g, ''))));
  const [[year], [q4], [, , now, prior], [, , yearRecast]] = n, m = 1e6, shown = fixture.row.revenue;
  assert.equal(fixture.row.end, '2026-09-30');
  assert.equal(year - prior * m + now * m, shown, 'filed year minus recast nine months'); assert.ok((shown - now * m) / q4 > 2.3, 'the same report gives less than half for the fourth quarter');
  assert.equal(yearRecast - prior + now, 20216); assert.ok(shown / (20216 * m) > 1.86);
  assert.ok(Math.abs(fixture.snapshot.metrics.revenueTTM.value - shown) < 1e4, 'P/S and EV/Sales divide by the same sum');
  assert.equal(round(fixture.snapshot.metrics.priceSales.value * shown / (20216 * m), 1), 3.7);
  assert.equal(round(fixture.snapshot.metrics.enterpriseToRevenue.value * shown / (20216 * m), 1), 4.1);
});

test('one dated reason, all listings of the firm, exactly three figures; Honeywell Aerospace is not held', () => {
  assert.deepEqual(hold.metrics, ['fcfMarginTTM', 'priceSales', 'enterpriseToRevenue']);
  assert.match(hold.reason, /^FCF-Marge, P\/S und EV\/Sales werden nicht gezeigt, weil .*von Hand geprüft werden müssen\..*Abrufen im Dezember 2026/);
  assert.doesNotMatch(hold.reason, /[–—]/); assert.equal(hold.recheckBy, '2027-04-30');
  for (const t of LISTINGS) assert.equal(H.reviewHold(t), hold); assert.ok(!H.reviewHold('HONA'));
});

test('HON: empty with the sentence; red without the row', () => {
  check();
  const rows = H.table.reviewHolds; H.table.reviewHolds = rows.filter(h => h !== hold);
  try {
    const r = board(), f = filter();
    assert.deepEqual([r.fcfMarginPct, round(r.overview.companion, 1), f.fcf, f.r40, f.ps, f.evs], [2.6, 5.6, 2.56, 3.88, 1.97, 2.22]);
    assert.throws(check, assert.AssertionError);
  } finally { H.table.reviewHolds = rows; }
  const once = prepareSnapshot(packet()); assert.deepEqual(prepareSnapshot(once), once);
});
