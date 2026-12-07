'use strict';
/**
 * W21 small-cap split (draft, switch W21_SMALLCAP_SPLIT=1, off by default) — guard.
 *
 * Fails when the split
 *   (a) leaks a small cap (micro/small) onto a main list,
 *   (b) drops a non-small row (every row must land in exactly one list, order kept),
 *   (c) treats a missing market cap / missing class as small (T2: unknown stays on the main list),
 *   (d) changes anything with the switch off (produceRankings returns the same object as before).
 * It RUNS the split code (lib/smallcap-split.js, the export writer's board split and --check guard,
 * the rule40 split) on fixture rows; nothing reads the production snapshots or outputs.
 *
 * Usage:  node tests/w21-smallcap-split.test.js   (Exit 0/1)
 */
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
// Own snapshot store before the writer is loaded (same pattern as tests/belegpunkte.test.js).
const FIXTURE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'w21-split-'));
process.env.FINDASH_SNAPSHOTS_DIR = FIXTURE_DIR;
delete process.env.W21_SMALLCAP_SPLIT;
const { teileNachGroesse, smallcapSplitOn } = require('../lib/smallcap-split.js');
// Own predicate, independent of the code under test (score.js MCAP_KLASSEN_USD: micro and small are below 2 bn USD).
const istSmallcap = (k) => k === 'micro' || k === 'small';
const { produceRankings } = require('../src/scoring/score.js');
const wx = require('../scripts/write-findash-export.js');
const r40 = require('../scripts/write-rule40-export.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.error('FAIL   ' + name + '\n       ' + e.message); }
}

// Score-ordered fixture: every class, a null class and a row without market cap.
const KLASSEN = ['mega', 'small', 'mid', null, 'micro', 'large', 'small', 'mid', null, 'small'];
const rows = KLASSEN.map((k, i) => ({ ticker: 'T' + i, score: 90 - i, mcapKlasse: k }));

/** The two invariants the owner cares about, on any split result. */
function assertSplit(input, { main, small }, klasseOf) {
  for (const r of main) assert.ok(!istSmallcap(klasseOf(r)), `small cap ${r.ticker} leaked onto the main list`);
  for (const r of small) assert.ok(istSmallcap(klasseOf(r)), `${r.ticker} (${klasseOf(r)}) on the small-cap list`);
  const nonSmall = input.filter((r) => !istSmallcap(klasseOf(r))).map((r) => r.ticker);
  assert.deepEqual(main.map((r) => r.ticker), nonSmall, 'a non-small row was dropped or reordered');
  assert.equal(main.length + small.length, input.length, 'every row lands in exactly one list');
}

check('(a)(b)(c) lib split: no leak, nothing dropped, null class stays on the main list', () => {
  const teile = teileNachGroesse(rows, (r) => r.mcapKlasse);
  assertSplit(rows, teile, (r) => r.mcapKlasse);
  assert.deepEqual(teile.small.map((r) => r.ticker), ['T1', 'T4', 'T6', 'T9']);
  assert.ok(teile.main.some((r) => r.mcapKlasse === null), 'unknown size must stay on the main list');
});

check('switch reads exactly W21_SMALLCAP_SPLIT=1, default off', () => {
  assert.equal(smallcapSplitOn({}), false);
  assert.equal(smallcapSplitOn({ W21_SMALLCAP_SPLIT: 'true' }), false);
  assert.equal(smallcapSplitOn({ W21_SMALLCAP_SPLIT: '1' }), true);
  assert.equal(smallcapSplitOn(), false, 'the test process must run with the switch off');
});

check('(d) produceRankings: without the option the result is unchanged, with it overviewFull is the whole sorted list', () => {
  const results = rows.map((r, i) => ({ ticker: r.ticker, action: 'route', formulaId: i % 2 ? 'energy' : 'utilities',
    track: 'profitable', score: r.score, lamps: [], overview: null, mcapKlasse: r.mcapKlasse }));
  const off = produceRankings(results, { topN: 2 });
  assert.equal(JSON.stringify(produceRankings(results, { topN: 2, overviewFull: false })), JSON.stringify(off));
  assert.ok(!('overviewFull' in off));
  const on = produceRankings(results, { topN: 2, overviewFull: true });
  assert.equal(JSON.stringify({ ...on, overviewFull: undefined }), JSON.stringify(off), 'the option adds a key, nothing else');
  assert.deepEqual(on.overviewFull.map((r) => r.ticker), rows.map((r) => r.ticker), 'uncapped, score order');
});

// Writer: the class the export row will carry decides. USD-traded fixture snapshots keep the class,
// a row without snapshot loses it (no proven USD conversion) and must stay on the main list.
for (const r of rows.slice(0, 9)) {
  fs.writeFileSync(path.join(FIXTURE_DIR, safeSnapshotFilename(r.ticker)), JSON.stringify({
    meta: { ticker: r.ticker, name: 'Fixture ' + r.ticker, tradingCurrency: 'USD', tradingCurrencyAssumed: false }, timeseries: {},
  }));
}
const MC = { micro: 2e8, small: 1e9, mid: 5e9, large: 50e9, mega: 300e9 };
const engineRows = rows.map((r) => ({ ticker: r.ticker, score: r.score, track: 'profitable', lamps: [], overview: null,
  name: 'Fixture ' + r.ticker, coverageAxes: '7/7', marketCap: r.mcapKlasse ? MC[r.mcapKlasse] : null, mcapKlasse: r.mcapKlasse }));

check('(a)(b)(c) writer split board: export class decides, own ranks, guard silent on a clean board', () => {
  assert.equal(wx.exportMcapKlasse(engineRows[9]), null, 'T9 has no snapshot: no proven USD size, so no class');
  const source = { profitable: engineRows, unprofitable: [] };
  const rankings = { profitable: new Set(engineRows.map((r) => r.ticker)), unprofitable: new Set() };
  const board = wx.buildSplitBoard('energy', null, source, rankings);
  assertSplit(engineRows, { main: board.profitable, small: board.profitableSmallcap }, (r) => wx.exportMcapKlasse(r));
  assert.deepEqual(board.profitableSmallcap.map((r) => r.ticker), ['T1', 'T4', 'T6']);
  assert.ok(board.profitable.some((r) => r.ticker === 'T9'), 'T9 (small by engine, unproven at export) stays on the main list');
  assert.deepEqual(board.profitableSmallcap.map((r) => r.rank), [1, 2, 3], 'small-cap list has its own ranks');
  assert.deepEqual(board.profitable.map((r) => r.rank), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(board.smallcapSplit.cohortDelivery.profitable.total, 3);
  assert.equal(board.cohortDelivery.profitable.total, 7);
  const errs = [];
  wx.checkSmallcapSplit(board.profitable, board.profitableSmallcap, 'energy.profitable', errs);
  assert.deepEqual(errs, []);
});

check('(a) --check guard turns red when a small cap sits on the main list or a ticker is on both', () => {
  const main = [{ ticker: 'A', rank: 1, score: 9, mcapKlasse: 'mid' }, { ticker: 'B', rank: 2, score: 8, mcapKlasse: 'small' }];
  const small = [{ ticker: 'A', rank: 1, score: 9, mcapKlasse: 'small' }, { ticker: 'C', rank: 2, score: 7, mcapKlasse: null }];
  const errs = [];
  wx.checkSmallcapSplit(main, small, 'x', errs);
  assert.ok(errs.some((e) => /B: small cap on the main list/.test(e)), errs.join(' | '));
  assert.ok(errs.some((e) => /A: also on the main list/.test(e)), errs.join(' | '));
  assert.ok(errs.some((e) => /C: mcapKlasse null on the small-cap list/.test(e)), errs.join(' | '));
});

check('(a)(b)(c) rule40 split: off-board USD market cap classified by the same bounds, null market cap stays main', () => {
  const r40rows = [
    { ticker: 'R1', rank: 1, mcapKlasse: 'large', marketCap: 5e10 },
    { ticker: 'R2', rank: 2, mcapKlasse: null, marketCap: 9e8 },   // off-board, USD-traded: small
    { ticker: 'R3', rank: 3, mcapKlasse: null, marketCap: null },  // off-board, no proven size: main
    { ticker: 'R4', rank: 4, mcapKlasse: 'small', marketCap: 1.5e9 },
    { ticker: 'R5', rank: 5, mcapKlasse: 'mid', marketCap: 2e9 },  // exactly 2.0 bn is mid (half-open)
  ];
  const input = r40rows.map((r) => ({ ...r }));
  const ov = r40.teileRule40({ rows: r40rows });
  const klasse = (r) => r.mcapKlasse ?? (r.marketCap == null ? null : r.marketCap < 2e9 ? 'small' : 'mid');
  assertSplit(input, { main: ov.rows, small: ov.rowsSmallcap }, klasse);
  assert.deepEqual(ov.rows.map((r) => [r.ticker, r.rank]), [['R1', 1], ['R3', 2], ['R5', 3]]);
  assert.deepEqual(ov.rowsSmallcap.map((r) => [r.ticker, r.rank]), [['R2', 1], ['R4', 2]]);
  assert.equal(ov.smallcapSplit.unterUsd, 2e9);
});

fs.rmSync(FIXTURE_DIR, { recursive: true, force: true });
console.log(`\n${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
