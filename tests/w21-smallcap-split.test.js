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
 *   (e) splits AFTER a cap (main list shorter than its cap although enough non-small rows exist).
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
const { teileNachGroesse, smallcapSplitOn, overviewBinding, writeOverviewFiles } = require('../lib/smallcap-split.js');
const { writeJsonAtomic } = require('../lib/atomic-write.js');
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

// ---- Split BEFORE the cap (review R1 S1/M3): small caps on top of a list longer than the cap ----------
const snap = (t) => fs.writeFileSync(path.join(FIXTURE_DIR, safeSnapshotFilename(t)), JSON.stringify({
  meta: { ticker: t, name: 'Fixture ' + t, tradingCurrency: 'USD', tradingCurrencyAssumed: false }, timeseries: {} }));
/** n rows, the first nSmall of them small caps, score-descending. */
function langeListe(prefix, n, nSmall) {
  return Array.from({ length: n }, (_, i) => {
    const t = prefix + String(i).padStart(4, '0'); snap(t);
    const k = i < nSmall ? 'small' : 'mid';
    return { ticker: t, formulaId: 'energy', score: 99 - i * 0.01, track: 'profitable', lamps: [], overview: null,
      overviewKind: null, overviewValue: null, overviewCompanion: null, name: 'Fixture ' + t, coverageAxes: '7/7', cohortN: n, cohortFallback: false, coverageWeight: 1, marketCap: MC[k], mcapKlasse: k };
  });
}
const mitSchalter = (fn) => { process.env.W21_SMALLCAP_SPLIT = '1'; try { return fn(); } finally { delete process.env.W21_SMALLCAP_SPLIT; } };

check('Galaxy split: both tracks and size lists share the issuer rule, with or without supplied rankings', () => {
  const guard = require('../lib/market-cap-guard.js');
  for (const ticker of ['GLXY', '0P0.DE']) { delete guard.table[ticker]; delete guard.holds[ticker]; snap(ticker); }
  for (const [legClass, homeClass] of [['small', 'mid'], ['mid', 'small']]) {
    const make = (ticker, score, track, size) => ({ ...engineRows[0], ticker, score, track,
      marketCap: MC[size], mcapKlasse: size, formulaId: 'financials', cohortN: 3, cohortFallback: false });
    const source = { profitable: [make('0P0.DE', 80, 'profitable', legClass), make('T0', 70, 'profitable', legClass)],
      unprofitable: [make('GLXY', 60, 'unprofitable', homeClass)] };
    const rankings = { profitable: new Set(['0P0.DE', 'T0']), unprofitable: new Set(['GLXY']) };
    for (const supplied of [rankings, undefined]) {
      const board = wx.buildSplitBoard('financials', null, source, supplied);
      const legList = legClass === 'small' ? 'profitableSmallcap' : 'profitable';
      const homeList = homeClass === 'small' ? 'unprofitableSmallcap' : 'unprofitable';
      assert.deepEqual(board[legList].map(r => [r.ticker, r.rank, r.rankGrund, r.score]),
        [['0P0.DE', null, 'dupIssuer', 80], ['T0', 1, null, 70]]);
      assert.deepEqual(board[homeList].map(r => [r.ticker, r.rank, r.score]), [['GLXY', 1, 60]]);
      assert.equal(board.cohortDelivery.profitable.total + board.smallcapSplit.cohortDelivery.profitable.total, 2);
      for (const options of [{}, { rankings }]) {
        const errors = [];
        wx.validateFile(board, 'financials', errors, options);
        assert.deepEqual(errors, []);
        const broken = structuredClone(board);
        broken[legList][0].rank = 1; broken[legList][0].rankGrund = null; broken[legList][1].rank = 2;
        const bad = [];
        wx.validateFile(broken, 'financials', bad, options);
        assert.ok(bad.some(e => e.includes(legList + '[0]') && /dupIssuer/.test(e)), bad.join('\n'));
      }
    }
  }
});

check('(e) board: 60 small caps above 100 mid caps -> main list still delivers 100 (split before the cap)', () => {
  const lang = langeListe('B', 160, 60);
  const board = wx.buildSplitBoard('energy', null, { profitable: lang, unprofitable: [] },
    { profitable: new Set(lang.map((r) => r.ticker)), unprofitable: new Set() });
  assert.equal(board.profitable.length, 100, 'main list lost rows: the split ran after the cap');
  assert.ok(board.profitable.every((r) => r.mcapKlasse === 'mid'));
  assert.equal(board.profitableSmallcap.length, 60);
  assert.equal(board.cohortDelivery.profitable.total, 100);
  assert.equal(board.smallcapSplit.cohortDelivery.profitable.total, 60);
  const errs = [];
  wx.validateFile(board, 'energy', errs, { deliveryMode: 'topN', cohortCounts: { profitable: 100, unprofitable: 0 } });
  assert.deepEqual(errs.filter((e) => /small|Smallcap|main list/i.test(e)), [], errs.join(' | '));
  // validateFile turns red on a leaky file: a small cap moved onto the main list
  const leck = JSON.parse(JSON.stringify(board));
  leck.profitable.push({ ...leck.profitableSmallcap[0], rank: 101 });
  const e2 = [];
  wx.validateFile(leck, 'energy', e2, { deliveryMode: 'topN', cohortCounts: { profitable: 101, unprofitable: 0 } });
  assert.ok(e2.some((e) => /small cap on the main list/.test(e)), e2.join(' | '));
});

check('(e) overview: 150 small caps above 250 mid caps -> main list keeps the overview length; stale file refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w21-hg-'));
  try {
    const lang = langeListe('O', 400, 150);
    fs.mkdirSync(path.join(dir, 'w21'));
    // through the engine's own write path (run-screener.js -> writeOverviewFiles)
    const schreibeLauf = (capped, voll) => writeOverviewFiles(dir, capped, voll, writeJsonAtomic);
    schreibeLauf(lang.slice(0, 200), lang);
    const ov = wx.buildSplitOverview(null, dir);
    assert.equal(ov.rows.length, 200, 'main overview lost rows: the split ran after the cap');
    assert.ok(ov.rows.every((r) => r.mcapKlasse === 'mid'));
    assert.equal(ov.rowsSmallcap.length, 150);
    assert.equal(ov.smallcapSplit.rowsTotal, 250);
    assert.equal(ov.smallcapSplit.rowsSmallcapTotal, 150);
    const errs = [];
    wx.validateFile(ov, 'overview', errs, {});
    assert.deepEqual(errs.filter((e) => /small|main list|Total/i.test(e)), [], errs.join(' | '));
    const leck = JSON.parse(JSON.stringify(ov));
    leck.rows.push({ ...leck.rowsSmallcap[0], rank: 201, score: 0 });
    const e2 = [];
    wx.validateFile(leck, 'overview', e2, {});
    assert.ok(e2.some((e) => /small cap on the main list/.test(e)), e2.join(' | '));
    // a file from another run (different head) is refused instead of read
    fs.writeFileSync(path.join(dir, 'overview.json'), JSON.stringify(lang.slice(1, 201)));
    assert.throws(() => wx.buildSplitOverview(null, dir), /same run/);
    // Codex review 13.12.2026: same tickers, newer values in overview.json, full overview from the earlier run
    const alt = lang.map((r) => ({ ...r, score: r.score - 50 }));
    schreibeLauf(alt.slice(0, 200), alt);
    const altFull = fs.readFileSync(path.join(dir, 'w21', 'overview-full.json'));
    fs.writeFileSync(path.join(dir, 'overview.json'), JSON.stringify(lang.slice(0, 200)));
    assert.throws(() => wx.buildSplitOverview(null, dir), /overview\.json hash differs/, 'stale values with the same tickers were accepted');
    // same hash forged onto other rows: the row-by-row head check still refuses
    const forged = JSON.parse(altFull);
    forged.overviewSha256 = overviewBinding(fs.readFileSync(path.join(dir, 'overview.json')));
    fs.writeFileSync(path.join(dir, 'w21', 'overview-full.json'), JSON.stringify(forged));
    assert.throws(() => wx.buildSplitOverview(null, dir), /head differs/);
    // the old unbound format (a bare array) is refused
    fs.writeFileSync(path.join(dir, 'w21', 'overview-full.json'), JSON.stringify(lang));
    assert.throws(() => wx.buildSplitOverview(null, dir), /no run binding/);
    // Codex review round 2: a later run with the same first 200 rows and a changed row behind the cap. The
    // engine write path replaces the full overview, so the export shows the new value, never the old one.
    schreibeLauf(lang.slice(0, 200), lang);
    const neu = lang.map((r, i) => (i === 203 ? { ...r, marketCap: r.marketCap + 1e6 } : r));
    assert.equal(neu[203].mcapKlasse, 'mid', 'fixture: row 204 must be a mid cap (main list)');
    schreibeLauf(neu.slice(0, 200), neu);
    const ov2 = wx.buildSplitOverview(null, dir);
    const zeile = ov2.rows.find((r) => r.ticker === neu[203].ticker);
    assert.ok(zeile, 'row 204 not on the main list');
    assert.equal(zeile.marketCap, neu[203].marketCap, 'the full overview of the earlier run survived the new run');
    // a run with the switch off leaves no full overview behind, and the export stops instead of reading an old one
    writeOverviewFiles(dir, neu.slice(0, 200), undefined, writeJsonAtomic);
    assert.ok(!fs.existsSync(path.join(dir, 'w21', 'overview-full.json')), 'a run with the switch off left a full overview behind');
    assert.throws(() => wx.buildSplitOverview(null, dir), /missing/);
    // with the switch off the engine writes overview.json exactly as before (same bytes as writeJsonAtomic alone)
    const direkt = path.join(dir, 'direkt.json');
    writeJsonAtomic(direkt, neu.slice(0, 200));
    assert.equal(fs.readFileSync(path.join(dir, 'overview.json'), 'utf8'), fs.readFileSync(direkt, 'utf8'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

/** Rule of 40 candidates in one group ('other'): nSmall small caps (higher r40) above nMid mid caps, all off-board. */
function r40Kandidaten(nSmall, nMid) {
  return Array.from({ length: nSmall + nMid }, (_, i) => {
    const t = 'R' + String(i).padStart(4, '0');
    return { ticker: t, branch: 'energy', track: 'profitable', onBoard: false, row: null, meta: { longName: 'Fixture ' + t },
      marketCap: i < nSmall ? 1.5e9 : 5e9, industry: 'Oil & Gas E&P', wachstumRoh: 10, fcfMarginPct: i < nSmall ? 90 : 50,
      ebitdaMarginPct: null, quartalsEnde: '2026-09-30', wachstumBein: null };
  });
}

check('(e) rule40: 100 small caps above 350 mid caps -> main group keeps its 300-row pot (split before the pots)', () => {
  const kand = r40Kandidaten(100, 350);
  const aus = r40.baueZeilen(structuredClone(kand));
  assert.ok(!('rowsSmallcap' in aus), 'switch off: no split');
  const an = mitSchalter(() => r40.baueZeilen(structuredClone(kand)));
  assert.equal(an.rows.length, 300, 'main list lost rows: the split ran after the pot cap');
  assert.ok(an.rows.every((r) => r40.klasseR40(r) === 'mid'));
  assert.equal(an.rowsSmallcap.length, 100);
  assert.deepEqual(an.rowsSmallcap.map((r) => r.rank).slice(0, 3), [1, 2, 3], 'own ranks');
  assert.equal(an.smallcapTotals.rowsTotal, 350);
  assert.equal(an.smallcapTotals.rowsSmallcapTotal, 100);
});

check('(a)(c) rule40 class: board name keeps the export class (guard null stays main), off-board by USD size', () => {
  assert.equal(r40.klasseR40({ onBoard: true, mcapKlasse: null, marketCap: 9e8 }), null, 'guard-corrected board row stays main, as on HG');
  assert.equal(r40.klasseR40({ onBoard: true, mcapKlasse: 'small', marketCap: 1.5e9 }), 'small');
  assert.equal(r40.klasseR40({ onBoard: false, marketCap: 9e8 }), 'small');
  assert.equal(r40.klasseR40({ onBoard: false, marketCap: null }), null, 'no proven size: main list (T2)');
  assert.equal(r40.klasseR40({ onBoard: false, marketCap: 2e9 }), 'mid', 'exactly 2.0 bn is mid');
});

check('(a) rule40 --check turns red on a leaky file and on a total below the list', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w21-r40-'));
  try {
    const out = path.join(dir, 'rule40');
    fs.mkdirSync(out);
    const huelle = { schema: r40.SCHEMA, generated_at: '2026-12-05T00:00:00.000Z', coverage: null };
    fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ ...huelle, boardStatus: {}, counts: {} }));
    fs.writeFileSync(path.join(out, 'overview.json'), JSON.stringify({ ...huelle,
      rows: [{ ticker: 'A', rank: 1, onBoard: true, mcapKlasse: 'small' }],
      rowsSmallcap: [{ ticker: 'B', rank: 1, onBoard: true, mcapKlasse: 'mid' }, { ticker: 'A', rank: 2, onBoard: true, mcapKlasse: 'small' }],
      smallcapSplit: { rowsTotal: 0, rowsSmallcapTotal: 2 } }));
    const { errors } = r40.check({ v1Dir: dir, outDir: out });
    const alle = errors.join(' | ');
    assert.ok(/A\): Small Cap auf der Hauptliste/.test(alle), alle);
    assert.ok(/B\): keine Small Cap/.test(alle), alle);
    assert.ok(/Ticker A steht zweimal/.test(alle), alle);
    assert.ok(/rowsTotal 0 passt nicht/.test(alle), alle);
    assert.ok(/Small-Cap-Zeile 0 \(B\): Pflichtfeld/.test(alle), 'content checks must run over the small-cap list too: ' + alle);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Codex review round 3 (13.12.2026, P2): when only small caps reach the Rule of 40 lists, the main list is
// rightly empty; --check must not call the overview empty (the CLI would then replace the whole export by _failed).
check('(a) rule40 --check: an empty main list is fine when the small-cap list has rows; both empty stays red', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w21-r40e-'));
  try {
    const out = path.join(dir, 'rule40');
    fs.mkdirSync(out);
    const huelle = { schema: r40.SCHEMA, generated_at: '2026-12-05T00:00:00.000Z', coverage: null };
    fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ ...huelle, boardStatus: {}, counts: {} }));
    const schreibe = (klein) => fs.writeFileSync(path.join(out, 'overview.json'), JSON.stringify({ ...huelle, rows: [],
      rowsSmallcap: klein, smallcapSplit: { rowsTotal: 0, rowsSmallcapTotal: klein.length } }));
    schreibe([{ ticker: 'S', rank: 1, onBoard: true, mcapKlasse: 'small' }]);
    const nurKlein = r40.check({ v1Dir: dir, outDir: out }).errors.join(' | ');
    assert.ok(!/overview\.rows ist leer/.test(nurKlein), 'small-cap-only result reported as empty: ' + nurKlein);
    schreibe([]);
    const leer = r40.check({ v1Dir: dir, outDir: out }).errors.join(' | ');
    assert.ok(/overview\.rows ist leer/.test(leer), 'both lists empty must stay red: ' + leer);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Codex review 14.12.2026 (new cycle, round 1, P2): the checks of the small-cap lists hung on the head
// `smallcapSplit` alone. A file without the head but with small-cap rows passed with broken ranks and scores.
// Any of the new fields turns the checks on, and a file carrying only some of them is refused.
check('(a) --check: small-cap lists are checked without their head, an incomplete set of split fields is refused', () => {
  const lang = langeListe('H', 160, 60);
  const board = wx.buildSplitBoard('energy', null, { profitable: lang, unprofitable: [] },
    { profitable: new Set(lang.map((r) => r.ticker)), unprofitable: new Set() });
  const ohneKopf = JSON.parse(JSON.stringify(board));
  delete ohneKopf.smallcapSplit;
  ohneKopf.profitableSmallcap[0].rank = 99999;
  ohneKopf.profitableSmallcap[0].score = 99999;
  const eB = [];
  wx.validateFile(ohneKopf, 'energy', eB, { deliveryMode: 'topN', cohortCounts: { profitable: 100, unprofitable: 0 } });
  const alleB = eB.join(' | ');
  assert.ok(/W21 split fields incomplete/.test(alleB), 'board without head accepted: ' + alleB);
  assert.ok(/profitableSmallcap\[0\]|smallcap list/.test(alleB), 'small-cap rows of a board without head unchecked: ' + alleB);
  const ohneListe = JSON.parse(JSON.stringify(board));
  delete ohneListe.unprofitableSmallcap;
  const eL = [];
  wx.validateFile(ohneListe, 'energy', eL, { deliveryMode: 'topN', cohortCounts: { profitable: 100, unprofitable: 0 } });
  assert.ok(eL.some((e) => /W21 split fields incomplete/.test(e)), 'board with head but one list missing accepted: ' + eL.join(' | '));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w21-kopf-'));
  try {
    const lov = langeListe('K', 400, 150);
    fs.mkdirSync(path.join(dir, 'w21'));
    writeOverviewFiles(dir, lov.slice(0, 200), lov, writeJsonAtomic);
    const ov = wx.buildSplitOverview(null, dir);
    const ovOhne = JSON.parse(JSON.stringify(ov));
    delete ovOhne.smallcapSplit;
    ovOhne.rowsSmallcap[0].rank = 99999;
    ovOhne.rowsSmallcap[0].score = 99999;
    const eO = [];
    wx.validateFile(ovOhne, 'overview', eO, {});
    const alleO = eO.join(' | ');
    assert.ok(/W21 split fields incomplete/.test(alleO), 'overview without head accepted: ' + alleO);
    assert.ok(/overview\.smallcap/.test(alleO), 'small-cap rows of an overview without head unchecked: ' + alleO);

    const out = path.join(dir, 'rule40');
    fs.mkdirSync(out);
    const huelle = { schema: r40.SCHEMA, generated_at: '2026-12-05T00:00:00.000Z', coverage: null };
    fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ ...huelle, boardStatus: {}, counts: {} }));
    fs.writeFileSync(path.join(out, 'overview.json'), JSON.stringify({ ...huelle,
      rows: [{ ticker: 'M', rank: 1, onBoard: true, mcapKlasse: 'mid' }],
      rowsSmallcap: [{ ticker: 'S', rank: 99999, onBoard: true, mcapKlasse: 'mid' }] }));
    const alleR = r40.check({ v1Dir: dir, outDir: out }).errors.join(' | ');
    assert.ok(/W21-Felder unvollstaendig/.test(alleR), 'rule40 overview without head accepted: ' + alleR);
    assert.ok(/Small-Cap-Zeile 0 \(S\): rank 99999/.test(alleR), 'rule40 small-cap rows without head unchecked: ' + alleR);
    assert.ok(/S\): keine Small Cap/.test(alleR), 'rule40 class check skipped without head: ' + alleR);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Lane F walk 14.12.2026: with the switch set in the environment of the test gate, tests that expect the unsplit
// lists went red (tests/rule40-source-ends.test.js). The gate keeps the switch out of every test file.
check('test gate: W21_SMALLCAP_SPLIT never reaches a test file', () => {
  const { testChildEnvironment } = require('../scripts/test-gate.js');
  process.env.W21_SMALLCAP_SPLIT = '1';
  try {
    const env = testChildEnvironment();
    assert.ok(!Object.keys(env).some((k) => k.toUpperCase() === 'W21_SMALLCAP_SPLIT'), 'switch leaked into the test environment');
  } finally { delete process.env.W21_SMALLCAP_SPLIT; }
});

fs.rmSync(FIXTURE_DIR, { recursive: true, force: true });
console.log(`\n${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
