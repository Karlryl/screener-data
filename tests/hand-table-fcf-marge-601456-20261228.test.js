'use strict';
// 28.12.2026: Guolian Minsheng Securities (601456.SS, 1456.HK) showed an FCF margin of -145.4 % beside annual revenues of the mainland
// report. The vendor's cash flow is the one of the Hong Kong report, whose revenue is 35 % higher. Margin and companion stay empty with
// one German sentence until a person removes the row (reviewHolds); no computed margin is entered.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fcf-marge-601456-'));
const main = path.join(tmp, 'main'), small = path.join(tmp, 'small');
for (const dir of [main, small]) fs.mkdirSync(dir);
process.env.RUN_DATE_UTC = '2026-12-26';
process.env.FINDASH_SNAPSHOTS_DIR = main;
process.env.FINDASH_SMALLCAP_SNAPSHOTS_DIR = small;
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const H = require('../lib/financial-known-cases.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { applyChoice } = require('../scripts/fcf-ttm-overlay.js');
const { chooseFcfMargin } = require('../lib/fcf-ttm.js');
const { overviewMetric } = require('../src/scoring/overview.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const F = require('../scripts/write-filter-universe.js');
const WRITER = require.resolve('../scripts/write-findash-export.js');
const fixture = require('./fixtures/hand-table-fcf-marge-601456-20261228.json');
const LISTINGS = ['601456.SS', '1456.HK'];
const hold = H.reviewHold(LISTINGS[0]);

const packet = ticker => { const s = structuredClone(fixture.snapshot); s.meta.ticker = ticker; return s; };
for (const t of LISTINGS) for (const dir of [main, small]) fs.writeFileSync(path.join(dir, t + '.json'), JSON.stringify(packet(t)));

// A fresh writer each time, because it caches what it read of a snapshot.
function writer() { delete require.cache[WRITER]; return require(WRITER); }
function withoutRow(run) {
  const rows = H.table.reviewHolds; H.table.reviewHolds = rows.filter(h => h !== hold);
  try { return run(); } finally { H.table.reviewHolds = rows; }
}
function boardRow(W, ticker, flat, store) {
  const s = prepareSnapshot(packet(ticker)), leg = revGrowthLeg(s), ov = overviewMetric(s);
  const row = { ticker, name: s.meta.name, score: 60, track: 'profitable', lamps: [], revGrowthYoYPct: leg.pct, marketCap: null,
    ...(flat ? { overviewKind: ov.kind, overviewValue: ov.value, overviewCompanion: ov.companion, overviewPeriod: ov.period } : { overview: ov }) };
  return W[flat ? 'mapOverviewRow' : 'mapBoardRow'](row, 0, store);
}
const companion = (r, flat) => flat ? r.overviewCompanion : r.overview.companion;
const filterRow = ticker => F.buildUniverse({ snapshots: [prepareSnapshot(packet(ticker))], excluded: new Map([[ticker, ['test']]]), athEntries: {},
  generatedAt: '2026-12-26T12:00:00Z' }).rows[0];
const sentences = list => list.filter(x => x === hold.reason).length;

function checkBoards(W, ticker) {
  for (const store of ['main', 'smallcap']) for (const flat of [false, true]) {
    const r = boardRow(W, ticker, flat, store), at = `${ticker} ${store} ${flat ? 'overview' : 'board'}`;
    assert.equal(companion(r, flat), null, at + ': no companion');
    assert.deepEqual([r.fcfMarginPct, r.fcfMarginSource, r.fcfMarginPeriodEnd], [undefined, undefined, undefined], at);
    if (!flat) assert.equal(r.fcfMarginReason, 'implausible', at);
    assert.equal(sentences(r.financialDataReasons), 1, at + ': the sentence stands once');
    assert.equal(Math.round(r.revGrowthYoYPct * 10) / 10, 186, at + ': the filed growth stays');
  }
}
function checkFilter(ticker) {
  const r = filterRow(ticker);
  assert.deepEqual([r.fcf, r.fp, r.r40], [undefined, undefined, undefined]);
  assert.equal(sentences(r.aus), 1);
  assert.equal(Math.round(r.g * 10) / 10, 186);
}

// Every sentence of a reason is a dated finding, a figure of the reports, or a consequence of the hold itself; none speaks of what the vendor or our
// store holds at the moment of reading, because that may have changed since.
function onlyDated(reason) {
  const [first, ...rest] = reason.replace(/(Mio|Mrd)\. /g, '$1.\u00a0').split(/(?<=\.) (?=[A-ZÄÖÜ])/);
  assert.match(first, /nicht gezeigt, weil .*von Hand geprüft werden (muss|müssen)\.$/, 'the lasting reason is the open check');
  for (const s of rest) assert.match(s, /20\d\d|^Die Berichte |^Rule of X .*bleib(t|en) deshalb auch leer\.$/, 'undated: ' + s);
  assert.doesNotMatch(reason, /(^|[^a-zäöüß])(mischt|mischen|stammt|beruht|steckt|steht|liefert|verwendet|nutzt|sonst|hier|weiterhin|derzeit)([^a-zäöüß]|$)/i);
}

test('the row proves the mix: the cash flow is the Hong Kong one, the shown annual revenue the mainland one', () => {
  assert.deepEqual([hold.metrics, hold.listingAliases, hold.revision, hold.recheckBy, hold.seenValue],
    [['fcfMarginTTM'], ['1456.HK'], '2026-12-28-fcfmarge', '2027-04-30', undefined]);
  const numbers = i => hold.sources[i].quote.match(/\(?[\d,]+(\.\d\d)?\)?/g).filter(x => /\d,\d/.test(x))
    .map(x => Number(x.replace(/[(),]/g, '')) * (x.startsWith('(') ? -1 : 1));
  const [year, half, hkYear, hkCashYear, hkHalf, hkCashHalf] = [0, 1, 2, 3, 4, 5].map(numbers), v = fixture.vendorTrailing;
  const trailing = (y, h) => y[0] - h[1] + h[0];
  assert.equal(v.end, '2026-06-30');
  assert.equal(trailing(hkCashYear, hkCashHalf) * 1000, v.ocf, 'the vendor has the Hong Kong cash flow');
  assert.equal(trailing(year, half).toFixed(2), '8232278340.64');
  assert.equal(trailing(hkYear, hkHalf), 11131750);
  assert.ok(Math.abs(v.revenue / 11131750000 - 1) < 0.015 && v.revenue / trailing(year, half) > 1.37, 'the vendor revenue follows the Hong Kong report');
  assert.equal(H.table.cases.find(c => c.ticker === LISTINGS[0] && c.field === 'annualRev' && c.period === '2025-12-31').replacementValue, year[0]);
  // What the vendor did carries the day of the fetch, so the sentence stays true when the vendor changes its figure.
  assert.equal(v.fetchedAt.slice(0, 10), '2026-11-18');
  assert.match(hold.reason, /^FCF-Marge wird nicht gezeigt, weil .*von Hand geprüft werden muss\..*Beim Abruf vom 18\.11\.2026.*Hongkonger Bericht.*Festland.*11\.132 Mio\. CNY.*8\.232 Mio\. CNY/);
});

for (const ticker of LISTINGS) test(`${ticker}: margin and companion empty with the sentence; red without the row`, () => {
  checkBoards(writer(), ticker); checkFilter(ticker);
  withoutRow(() => {
    const W = writer(), r = boardRow(W, ticker, false, 'main');
    // The companion was growth alone before (2.3 times 186.0): the engine does not trust a margin after two years of cash burn (G3).
    // For the same reason the filter never showed the margin, so there only the sentence is new.
    assert.deepEqual([r.fcfMarginPct, Math.round(r.overview.companion * 10) / 10, filterRow(ticker).fcf], [-145.4, 427.8, undefined]);
    assert.throws(() => checkBoards(W, ticker), assert.AssertionError); assert.throws(() => checkFilter(ticker), assert.AssertionError);
  });
});

test('no overlay run releases the hold', () => {
  const once = prepareSnapshot(packet(LISTINGS[0])); assert.deepEqual(prepareSnapshot(once), once);
  const next = structuredClone(once);
  applyChoice(next, chooseFcfMargin({ sec: null, vendor: fixture.vendorTrailing, newestQuarterEnd: '2026-06-30', today: '2026-12-29' }), '2026-12-29');
  assert.equal(next.metrics.fcfMarginTTM.value, fixture.vendorTrailing.margin, 'the overlay writes the raw value back');
  assert.equal(prepareSnapshot(next).metrics.fcfMarginTTM.value, null);
});

test('the vendor moves to the mainland report: the margin waits for the check, and the reason stays true', () => {
  // Reports for the mainland, CNY, year 2025 minus half year 2025 plus half year 2026.
  const revenue = 7673396283.93 - 4011202732.16 + 4570084788.87, ocf = -5445492821.34 - 499267887.04 + 479801999.77, capex = 300976885.69 - 97341511.25 + 120966216.79;
  const vendor = { ...fixture.vendorTrailing, revenue, ocf, capex, fcf: ocf - capex, margin: (ocf - capex) / revenue * 100, fetchedAt: '2026-12-29T10:00:00Z' };
  const s = packet(LISTINGS[0]);
  applyChoice(s, chooseFcfMargin({ sec: null, vendor, newestQuarterEnd: '2026-06-30', today: '2026-12-29' }), '2026-12-29');
  assert.equal(Math.round(s.metrics.fcfMarginTTM.value * 10) / 10, -70.3, 'the new value has arrived');
  const r = F.buildUniverse({ snapshots: [prepareSnapshot(s)], excluded: new Map([[LISTINGS[0], ['test']]]), athEntries: {}, generatedAt: '2026-12-29T12:00:00Z' }).rows[0];
  assert.equal(r.fcf, undefined); assert.equal(sentences(r.aus), 1); onlyDated(hold.reason);
  assert.throws(() => onlyDated('FCF-Marge wird nicht gezeigt, weil diese Zeile sonst zwei Berichte mischen würde.'), assert.AssertionError);
});
