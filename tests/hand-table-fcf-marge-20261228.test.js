'use strict';
// 28.12.2026: China Great Wall Securities (002939.SZ) showed an FCF margin of 7.4 % and a Rule-of-X companion of 74.6. The vendor
// divides by a trailing revenue of 4,137 m CNY without the result of associates, the firm's reports give 5,078 m for the same twelve
// months, and the annual revenue of this firm comes from its report. Margin and companion stay empty with one German sentence until a person removes the row (reviewHolds); no computed margin is entered.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fcf-marge-'));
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
const fixture = require('./fixtures/hand-table-fcf-marge-20261228.json');
const TICKER = '002939.SZ', CONTROL = 'CONTROL.SZ', WRITER = path.join(root, 'scripts', 'write-findash-export.js');
const hold = H.reviewHold(TICKER);

const packet = () => structuredClone(fixture.snapshot);
// The same packet under a name without hand-table rows; it carries the filed years itself, so its growth is shown too.
const control = () => {
  const s = packet(), fx = s.meta.fxRateApplied; s.meta.ticker = CONTROL;
  s.annual.annualRev = [5195751651.24, 4020172277.70, 3991223756.79, null].map(v => v === null ? null : { value: v * fx });
  return s;
};
for (const s of [packet(), control()]) for (const dir of [main, small]) fs.writeFileSync(path.join(dir, s.meta.ticker + '.json'), JSON.stringify(s));

// A fresh writer with its own snapshot cache; edit changes the source in memory only.
function writer(edit = s => s) {
  const m = new Module(WRITER, module); m.filename = WRITER; m.paths = Module._nodeModulePaths(path.dirname(WRITER));
  m._compile(edit(fs.readFileSync(WRITER, 'utf8')), WRITER); return m.exports;
}
function withoutRow(run) {
  const rows = H.table.reviewHolds; H.table.reviewHolds = rows.filter(h => h !== hold);
  try { return run(); } finally { H.table.reviewHolds = rows; }
}
function boardRow(W, raw, flat, store) {
  const s = prepareSnapshot(raw), leg = revGrowthLeg(s), ov = overviewMetric(s);
  const row = { ticker: s.meta.ticker, name: s.meta.name, score: 60, track: 'profitable', lamps: [], revGrowthYoYPct: leg.pct, marketCap: null,
    ...(flat ? { overviewKind: ov.kind, overviewValue: ov.value, overviewCompanion: ov.companion, overviewPeriod: ov.period } : { overview: ov }) };
  return W[flat ? 'mapOverviewRow' : 'mapBoardRow'](row, 0, store);
}
const companion = (r, flat) => flat ? r.overviewCompanion : r.overview.companion;
const filterRow = s => F.buildUniverse({ snapshots: [prepareSnapshot(s)], excluded: new Map([[s.meta.ticker, ['test']]]), athEntries: {},
  generatedAt: '2026-12-26T12:00:00Z' }).rows[0];

function checkBoards(W) {
  for (const store of ['main', 'smallcap']) for (const flat of [false, true]) {
    const r = boardRow(W, packet(), flat, store), at = `${store} ${flat ? 'overview' : 'board'}`;
    assert.equal(companion(r, flat), null, at + ': no companion');
    if (Object.hasOwn(r, 'fcfMarginReason') || Object.hasOwn(r, 'fcfMarginPct')) {
      assert.deepEqual([r.fcfMarginPct, r.fcfMarginSource, r.fcfMarginPeriodEnd, r.fcfMarginReason], [undefined, undefined, undefined, 'implausible'], at);
    }
    assert.equal(r.financialDataReasons.filter(x => x === hold.reason).length, 1, at + ': the sentence stands once');
    assert.equal(Math.round(r.revGrowthYoYPct * 10) / 10, 29.2, at + ': the filed growth stays');
  }
}
function checkFilter() {
  const r = filterRow(packet());
  assert.deepEqual([r.fcf, r.fp, r.r40], [undefined, undefined, undefined]);
  assert.equal(r.aus.filter(x => x === hold.reason).length, 1);
  assert.equal(Math.round(r.g * 10) / 10, 29.2);
}

test('the row names the two filings, dates what the vendor sent, and carries no margin of ours', () => {
  assert.deepEqual([hold.metrics, hold.revision, hold.recheckBy], [['fcfMarginTTM'], '2026-12-28-fcfmarge', '2027-04-30']);
  const [nine26, nine25] = hold.sources[0].quote.match(/[\d,]+\.\d\d/g).map(x => Number(x.replace(/,/g, '')));
  const year25 = Number(hold.sources[1].quote.match(/[\d,]+\.\d\d/)[0].replace(/,/g, ''));
  const filed = year25 - nine25 + nine26, v = fixture.vendorTrailing;
  assert.equal(filed.toFixed(2), '5077992996.17');
  assert.equal(v.end, '2026-09-30');
  assert.equal((filed - v.revenue).toFixed(2), '940659700.46', 'the vendor row leaves out the result of associates and joint ventures');
  assert.ok(Math.abs(fixture.snapshot.metrics.revenueTTM.value / fixture.snapshot.meta.fxRateApplied / filed - 1) < 0.0001, 'the vendor quote data has the filed sum');
  // The hold outlives every vendor value, so the reason itself says nothing about what the vendor sends today; the finding is dated.
  const [lasting, dated, filing] = hold.reason.split(/(?<=\.) (?!CNY)/);
  assert.match(lasting, /^FCF-Marge wird nicht gezeigt, weil der Jahresumsatz .* aus dem Geschäftsbericht stammt und .* von Hand .* geprüft werden muss\.$/);
  assert.doesNotMatch(lasting, /\d/);
  assert.match(dated, /^Beim Abruf vom 01\.12\.2026 rechnete Yahoo .* bis 30\.09\.2026 mit 4\.137 Mio\. CNY Umsatz, ohne die Ergebnisse aus Beteiligungen\.$/);
  assert.match(filing, /5\.078 Mio\. CNY\.$/); assert.equal(hold.reason.split('4.137').length, 2);
  assert.doesNotMatch(JSON.stringify(hold), /6[.,]02/);
});

test('boards and filter: margin and companion empty with the sentence; red without the row', () => {
  checkBoards(writer()); checkFilter();
  withoutRow(() => {
    const W = writer(), r = boardRow(W, packet(), false, 'main');
    assert.deepEqual([r.fcfMarginPct, Math.round(r.overview.companion * 10) / 10], [7.4, 74.6], 'the wrong figures of 26.12.2026');
    assert.throws(() => checkBoards(W), assert.AssertionError); assert.throws(checkFilter, assert.AssertionError);
  });
  const line = '  if (derivations.fcfHeld) {\n', source = fs.readFileSync(WRITER, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(source.split(line).length, 2);
  const W = writer(() => source.replace(line, '  if (false) {\n'));
  assert.equal(Math.round(boardRow(W, packet(), false, 'main').overview.companion * 10) / 10, 67.3, 'growth alone would stand in for the companion');
  assert.throws(() => checkBoards(W), assert.AssertionError);
});

test('no new vendor value and no overlay run releases the hold', () => {
  const held = s => assert.equal(prepareSnapshot(s).metrics.fcfMarginTTM.value, null);
  const events = value => { const s = packet(); s.metrics.fcfMarginTTM.value = value; held(s);
    return H.applyFinancialCases(s).events.filter(e => e.caseId === hold.caseId && e.reasonCode === 'metric-value-changed').length; };
  assert.deepEqual([7.389770742836241, 7.0, 12, -3].map(events), [0, 0, 1, 1]);
  const once = prepareSnapshot(packet()); assert.deepEqual(prepareSnapshot(once), once);
  const next = structuredClone(once);
  applyChoice(next, chooseFcfMargin({ sec: null, vendor: fixture.vendorTrailing, newestQuarterEnd: '2026-09-30', today: '2026-12-29' }), '2026-12-29');
  assert.equal(next.metrics.fcfMarginTTM.value, fixture.vendorTrailing.margin, 'the overlay writes the raw value back');
  held(next);
});

test('a firm without the row keeps margin, companion and filter value', () => {
  const W = writer(), run = () => [...['main', 'smallcap'].flatMap(store => [false, true].map(flat => boardRow(W, control(), flat, store))), filterRow(control())];
  const now = run(), before = withoutRow(() => { const O = writer(source => source.replace('  if (derivations.fcfHeld) {', '  if (false) {'));
    return [...['main', 'smallcap'].flatMap(store => [false, true].map(flat => boardRow(O, control(), flat, store))), filterRow(control())]; });
  assert.deepEqual(now, before);
  assert.deepEqual([now[0].fcfMarginPct, Math.round(now[0].overview.companion * 10) / 10, now.at(-1).fcf], [7.4, 74.6, 7.39]);
});
