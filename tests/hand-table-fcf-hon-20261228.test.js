'use strict';
// 28.12.2026: the trailing revenue of Honeywell mixed the year 2025 with the Aerospace business and nine months 2025 without it (37,743 instead of
// 20,246 m USD). FCF margin, P/S and EV/Sales stood on it. They stay empty with one German sentence until a person removes the row (reviewHolds);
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

// Every sentence of a reason is a dated finding, a figure of the reports, or a consequence of the hold itself; none speaks of what the vendor or our
// store holds at the moment of reading, because that may have changed since.
function onlyDated(reason) {
  const [first, ...rest] = reason.replace(/(Mio|Mrd)\. /g, '$1.\u00a0').split(/(?<=\.) (?=[A-ZÄÖÜ])/);
  assert.match(first, /nicht gezeigt, weil .*von Hand geprüft werden (muss|müssen)\.$/, 'the lasting reason is the open check');
  for (const s of rest) assert.match(s, /20\d\d|(^D|ergeben d)ie Berichte |^Rule of X .*bleib(t|en) deshalb auch leer\.$/, 'undated: ' + s);
  assert.doesNotMatch(reason, /(^|[^a-zäöüß])(mischt|mischen|stammt|beruht|steckt|steht|liefert|verwendet|nutzt|sonst|hier|weiterhin|derzeit)([^a-zäöüß]|$)/i);
}

test('the filings refute the trailing revenue for the same twelve months', () => {
  const n = hold.sources.slice(0, 5).map(s => s.quote.match(/\d[\d,]*/g).map(x => Number(x.replace(/,/g, ''))));
  const [[year], [q4], [, , now, prior], [yearRecast], [, ...quarters]] = n, m = 1e6, shown = fixture.row.revenue;
  assert.equal(fixture.row.end, '2026-09-30');
  assert.equal(year - prior * m + now * m, shown, 'filed year minus recast nine months'); assert.ok((shown - now * m) / q4 > 2.3, 'the same report gives less than half for the fourth quarter');
  // Same definition: the first three quarters of the net sales line are the nine months of the 10-Q, all four are the year. Segment sales (19,915) fail here.
  assert.match(hold.sources[3].quote, /^Total Net sales from continuing operations/); assert.equal(quarters[0] + quarters[1] + quarters[2], prior); assert.equal(quarters.reduce((a, b) => a + b), yearRecast);
  assert.equal(yearRecast - prior + now, 20246); assert.ok(shown / (20246 * m) > 1.86); assert.ok(hold.reason.includes('Ohne sie ergeben die Berichte 20.246 Mio. USD.'));
  assert.ok(Math.abs(fixture.snapshot.metrics.revenueTTM.value - shown) < 1e4, 'P/S and EV/Sales divide by the same sum');
  assert.equal(round(fixture.snapshot.metrics.priceSales.value * shown / (20246 * m), 1), 3.7);
  assert.equal(round(fixture.snapshot.metrics.enterpriseToRevenue.value * shown / (20246 * m), 1), 4.1);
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

test('the vendor delivers other figures tomorrow: the three fields wait for the check, and the reason does not speak of the present', () => {
  const s = packet(), m = s.metrics; s.meta.fetchedAt = '2027-03-01T10:00:00Z';
  for (const [k, v] of [['fcfMarginTTM', 9], ['priceSales', 3.7], ['enterpriseToRevenue', 4.1], ['revenueTTM', 20246e6]]) m[k] = { ...m[k], value: v };
  const row = () => F.buildUniverse({ snapshots: [prepareSnapshot(structuredClone(s))], excluded: new Map([['HON', ['test']]]), athEntries: {}, generatedAt: '2026-12-29T12:00:00Z' }).rows[0];
  const rows = H.table.reviewHolds; H.table.reviewHolds = rows.filter(h => h !== hold);
  try { const f = row(); assert.deepEqual([f.fcf, f.ps, f.evs], [9, 3.7, 4.1], 'the new values have arrived'); } finally { H.table.reviewHolds = rows; }
  const f = row(); assert.deepEqual([f.fcf, f.ps, f.evs], [undefined, undefined, undefined]);
  assert.equal(f.aus.filter(x => x === hold.reason).length, 1); onlyDated(hold.reason);
});
