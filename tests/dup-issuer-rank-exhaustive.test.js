'use strict';
/**
 * One issuer, one rank: every state of an issuer with a home listing and three second listings.
 * Each listing is absent, dropped for its market cap, present without enough covered axes, or present and
 * rankable, on either track of the board: 7^4 = 2,401 states for the boards, 4^4 = 256 for the flat overview.
 *
 * Oracle: the rank belongs to the first listing (home first, then the order of the hand table) that is in the
 * written file and passes the coverage gate. So never two ranks, and exactly one as soon as one listing can
 * hold it. There is no exception: a home listing that is present but cannot hold a rank does not take it from
 * a second listing, on the same track or the other one.
 * The validator accepts every built file, and rejects it once a second rank is put in or the only one is taken out.
 *
 * Usage: node tests/dup-issuer-rank-exhaustive.test.js (Exit 0/1)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const emptyStore = fs.mkdtempSync(path.join(os.tmpdir(), 'rank-exhaustive-'));
after(() => fs.rmSync(emptyStore, { recursive: true, force: true }));
// No snapshot, price or all-time-high file of the clone is read. outputs/calibration.json is, if a local run left one:
// it feeds display bounds only, never a rank or a coverage.
process.env.FINDASH_SNAPSHOTS_DIR = emptyStore;
process.env.FINDASH_SMALLCAP_SNAPSHOTS_DIR = emptyStore;
process.env.FINDASH_PRICES_DIR = emptyStore;
process.env.FINDASH_ATH_STATE = path.join(emptyStore, 'ath-state.json');
fs.writeFileSync(process.env.FINDASH_ATH_STATE, JSON.stringify({ entries: {} }));
const file = require.resolve('../scripts/write-findash-export.js');
const writer = new (require('node:module').Module)(file, module);
writer.filename = file; writer.paths = module.paths;
writer._compile(fs.readFileSync(file, 'utf8') + '\nmodule.exports.testSeam = { buildQualityBoard, cohortRankings, marketCapVerwerfGrund, clearSnapshots: () => _snapCache.clear() };', file);
const wfe = writer.exports;
const guard = require('../lib/market-cap-guard.js');
const { loadDupIssuerShadowTable } = require('../lib/dup-issuer-shadow-table.js');

const issuer = loadDupIssuerShadowTable()['ge-aerospace'];
const HOME = issuer.homeListingProposal;
const ORDER = [HOME, ...issuer.tickers.filter((t) => t !== HOME)];
const TRACKS = ['profitable', 'unprofitable'];
const SCORE = [60, 70, 80, 90]; // the home listing stands lowest, so score order never does the rule's work
const KINDS = ['dropped', 'thin', 'rankable'];
const STATES = [null, ...KINDS.flatMap((kind) => TRACKS.map((track) => ({ kind, track })))];

const row = (ticker, score, track, coverageAxes = '7/7') => ({
  ticker, name: ticker + ' Ltd.', score, track, lamps: [], coverageAxes,
  overview: { kind: 'gp', value: 0.2, companion: 50 }, formulaId: 'industrials',
  overviewKind: 'gp', overviewValue: 0.2, overviewCompanion: 50,
  country: 'United States', region: 'North America', sector: 'Industrials',
  marketCap: 1e10, phase: 'established', mcapBand: 'large', mcapKlasse: 'large', ipoRecency: 'mature',
  profitTier: 'langfristig-profitabel', ipoYear: 1999, cohortN: 90, cohortFallback: false,
});
const product = (choices, n) => (n === 0 ? [[]] : product(choices, n - 1).flatMap((head) => choices.map((c) => [...head, c])));
const quiet = (fn) => { const { error, warn } = console; console.error = console.warn = () => {}; try { return fn(); } finally { Object.assign(console, { error, warn }); } };

/** Engine rows of one state; a dropped listing gets a market-cap hold without a snapshot, as in production. */
let held = null;
function rowsOf(state) {
  const dropped = ORDER.filter((_, i) => state[i] && state[i].kind === 'dropped');
  if (dropped.join() !== held) {
    for (const ticker of ORDER) { delete guard.table[ticker]; delete guard.holds[ticker]; }
    for (const ticker of dropped) guard.holds[ticker] = {};
    wfe.testSeam.clearSnapshots(); // the writer remembers per ticker whether its row is dropped
    held = dropped.join();
  }
  return ORDER.flatMap((ticker, i) => {
    if (!state[i]) return [];
    return [row(ticker, SCORE[i], state[i].track, state[i].kind === 'thin' ? '3/7' : '7/7')];
  });
}
/** Board source of one state: two unrelated rows per track, or a track head of 100 rows above the home listing. */
function sourceOf(state, head = 1) {
  const rows = rowsOf(state);
  return Object.fromEntries(TRACKS.map((track) => [track, [
    ...Array.from({ length: head }, (_, i) => row(`TOP${i}-${track[0]}`, 95 - i * 0.01, track)),
    row(`LOW-${track[0]}`, 5, track), ...rows.filter((r) => r.track === track),
  ].sort((a, b) => b.score - a.score)]));
}
const carrierOf = (state) => ORDER.find((_, i) => state[i] && state[i].kind === 'rankable') ?? null;
const writtenOf = (state) => ORDER.filter((_, i) => state[i] && state[i].kind !== 'dropped');
const rowsIn = (board) => TRACKS.flatMap((track) => board[track]);
const errorsOf = (board, opts = {}) => { const errors = []; wfe.validateFile(board, board.branch, errors, opts); return errors; };

/** The oracle, on every issuer row the file shows. */
function assertRanks(rows, state, label) {
  const carrier = carrierOf(state);
  for (const r of rows) {
    const i = ORDER.indexOf(r.ticker);
    if (i < 0) { assert.ok(Number.isInteger(r.rank), `${label}: ${r.ticker} is another firm and keeps its rank`); continue; }
    if (r.ticker === carrier) assert.ok(Number.isInteger(r.rank) && r.rankGrund === null, `${label}: ${r.ticker} is the only carrier, got ${r.rankGrund}`);
    else {
      assert.equal(r.rank, null, `${label}: ${r.ticker} must not hold a second rank`);
      assert.equal(r.rankGrund, state[i].kind === 'thin' ? 'zuWenigBelegteAchsen' : 'dupIssuer', `${label}: reason of ${r.ticker}`);
    }
  }
}
/** The validator turns red on a second rank and on a lost only rank. Returns how many breaks were tried. */
function assertBreaks(board, state, opts, label) {
  const carrier = carrierOf(state);
  let tried = 0;
  for (const track of TRACKS) board[track].forEach((r, i) => {
    if (!ORDER.includes(r.ticker)) return;
    const broken = { ...board, [track]: board[track].map((x, k) => (k !== i ? x
      : r.ticker === carrier ? { ...x, rank: null, rankGrund: 'dupIssuer' } : { ...x, rank: 1, rankGrund: null })) };
    assert.ok(errorsOf(broken, opts).some((e) => e.startsWith(`${board.branch}.${track}[${i}]: rank`)), `${label}: validator misses the break on ${r.ticker}`);
    tried++;
  });
  return tried;
}
const nameOf = (state) => ORDER.map((t, i) => `${t}=${state[i] ? state[i].kind + (state[i].track ? '/' + state[i].track : '') : 'absent'}`).join(' ');

test('the issuer of this test has a home listing and three second listings', () => {
  assert.equal(ORDER.length, 4);
  assert.deepEqual(ORDER, ['GE', 'GCP.DE', 'GE.VI', '1GE.MI']);
});

test('boards: 2,401 states, one carrier each, builder and validator agree', () => {
  const states = product(STATES, 4);
  assert.equal(states.length, 2401);
  const seen = { withRank: 0, without: 0, breaks: 0 };
  for (const state of states) {
    const label = nameOf(state), source = sourceOf(state);
    const full = quiet(() => wfe.buildBoard('industrials', null, { sourceBoard: source, rangOpts: { warn: false } }));
    assert.deepEqual(rowsIn(full).map((r) => r.ticker).filter((t) => ORDER.includes(t)).sort(), writtenOf(state).sort(), `${label}: exactly the dropped rows are missing`);
    assertRanks(rowsIn(full), state, label);
    assert.deepEqual(errorsOf(full), [], label);
    seen.breaks += assertBreaks(full, state, {}, label);
    seen[carrierOf(state) ? 'withRank' : 'without']++;
  }
  // Five of the seven choices of a listing cannot carry a rank: absent, dropped and thin, the last two on either track.
  assert.deepEqual({ withRank: seen.withRank, without: seen.without }, { withRank: 2401 - 625, without: 625 });
  assert.ok(seen.breaks > 5000, `only ${seen.breaks} breaks tried`);
});

test('short lists: the home listing behind the cap still counts, and only if it can hold a rank', () => {
  let hidden = 0;
  const oneTrack = STATES.filter((s) => !s || s.track === 'profitable');
  for (const [home, first, last] of STATES.flatMap((h) => product(oneTrack, 2).map((rest) => [h, ...rest]))) {
    const state = [home, first, null, last], label = 'short ' + nameOf(state);
    const source = sourceOf(state, wfe.BOARD_TRACK_CAP - 2);
    const full = quiet(() => wfe.buildBoard('industrials', null, { sourceBoard: source, rangOpts: { warn: false } }));
    // build() removes dropped rows before it hands the cohort to the short lists.
    const kept = Object.fromEntries(TRACKS.map((track) => [track, source[track].filter((r) => !wfe.testSeam.marketCapVerwerfGrund(r))]));
    const short = quiet(() => wfe.buildSplitBoard('industrials', null, kept));
    if (rowsIn(full).length > rowsIn(short).length && home && home.kind !== 'dropped' && !rowsIn(short).some((r) => r.ticker === HOME)) hidden++;
    assertRanks(rowsIn(short), state, label);
    for (const track of TRACKS) assert.deepEqual(short[track].map((r) => [r.ticker, r.rank]), full[track].slice(0, short[track].length).map((r) => [r.ticker, r.rank]), label);
    // --check compares a short list with the written full board; both sides must derive the same set.
    assert.deepEqual(errorsOf(short, { rankings: wfe.testSeam.cohortRankings(full) }), [], label);
  }
  assert.ok(hidden > 0, 'no state hides the home listing behind the cap');
});

test('quality boards and the flat overview follow the same rule', () => {
  const single = [null, ...KINDS.map((kind) => ({ kind, track: 'profitable' }))];
  for (const state of product(single, 4)) {
    const label = 'one list ' + nameOf(state), source = sourceOf(state);
    fs.writeFileSync(path.join(emptyStore, 'quality-industrials.json'), JSON.stringify(source));
    const quality = quiet(() => wfe.testSeam.buildQualityBoard('quality-industrials.json', null, emptyStore));
    assertRanks(rowsIn(quality), state, label);
    assert.deepEqual(errorsOf(quality, { forceDiagnostic: true }), [], label);
    const overview = quiet(() => wfe.vergebeRaenge(source.profitable.map((r, i) => wfe.mapOverviewRow(r, i)).filter(Boolean), 'overview', { warn: false }));
    assertRanks(overview, state, label);
    const errors = [];
    wfe.validateFile({ schema: wfe.SCHEMA, generated_at: 'x', coverage: null, mcapBounds: null, rows: overview }, 'overview', errors);
    assert.deepEqual(errors, [], label);
  }
});
