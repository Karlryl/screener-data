'use strict';
/**
 * Revenue comparison list: one listing per issuer, whichever listing holds the board rank.
 * The boards come from the real board writer, the list from the real comparison writer.
 *
 * Three listings of one issuer (home, two second listings), each absent, or with too few covered axes or rankable, on
 * either track, with or without a usable quarter: 9^3 = 729 states, firms with two listings included.
 * Oracle: the rank carrier stays when its quarter is usable; otherwise the first usable listing without enough axes, in
 * table order (rows without a board rank stay admissible). A listing the board calls 'dupIssuer' never stands in.
 * So never two, and a usable home listing (or first listing present) never costs the firm its place.
 *
 * Usage: node tests/umsatz-vergleich-eine-notierung.test.js (Exit 0/1)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const store = fs.mkdtempSync(path.join(os.tmpdir(), 'uv-eine-notierung-'));
after(() => fs.rmSync(store, { recursive: true, force: true }));
// No snapshot, price or all-time-high file of the clone is read; the snapshots here only prove the currency of the market cap.
process.env.FINDASH_SNAPSHOTS_DIR = process.env.FINDASH_SMALLCAP_SNAPSHOTS_DIR = process.env.FINDASH_PRICES_DIR = store;
process.env.FINDASH_ATH_STATE = path.join(store, 'ath-state.json');
fs.writeFileSync(process.env.FINDASH_ATH_STATE, JSON.stringify({ entries: {} }));
const wfe = require('../scripts/write-findash-export.js');
const { buildFeed, validate, MIN_POOL } = require('../scripts/write-umsatz-vergleich-export.js');
const { loadDupIssuerShadowTable } = require('../lib/dup-issuer-shadow-table.js');

const GEN = '2026-12-26T04:00:00.000Z', DAY = '2026-12-26';
const TRACKS = ['profitable', 'unprofitable'];
const TABLE = loadDupIssuerShadowTable();
const ORDER = ['GE', 'GCP.DE', '1GE.MI'];
const row = (ticker, score, track, extra = {}) => ({
  ticker, name: ticker + ' Ltd.', score, track, lamps: [], coverageAxes: '7/7',
  overview: { kind: 'gp', value: 0.2, companion: 50 }, formulaId: 'industrials',
  overviewKind: 'gp', overviewValue: 0.2, overviewCompanion: 50,
  country: 'United States', region: 'North America', sector: 'Industrials',
  marketCap: 1e10, phase: 'established', mcapBand: 'large', mcapKlasse: 'large', ipoRecency: 'mature',
  profitTier: 'langfristig-profitabel', ipoYear: 1999, cohortN: 90, cohortFallback: false, ...extra,
});
const quiet = (fn) => { const { error, warn, log } = console; console.error = console.warn = console.log = () => {}; try { return fn(); } finally { Object.assign(console, { error, warn, log }); } };
const product = (choices, n) => (n === 0 ? [[]] : product(choices, n - 1).flatMap((head) => choices.map((c) => [...head, c])));
const sourceOf = (rows) => Object.fromEntries(TRACKS.map((t) => [t, rows.filter((r) => r.track === t).sort((a, b) => b.score - a.score)]));
const boardOf = (rows) => quiet(() => wfe.buildBoard('industrials', null, { sourceBoard: sourceOf(rows), rangOpts: { warn: false } }));
const quarter = (growth, usable = true) => ({ revenueQ: [usable ? 100 + growth : null, 100], revenueQEnds: ['2026-09-30', '2025-09-30'] });
const FILL_TICKERS = Array.from({ length: MIN_POOL }, (_, i) => 'OTHER' + i);
for (const ticker of [...Object.values(TABLE).flatMap((r) => r.tickers), ...FILL_TICKERS]) {
  fs.writeFileSync(path.join(store, ticker + '.json'), JSON.stringify({ meta: { ticker, name: ticker + ' Ltd.', tradingCurrency: 'USD', tradingCurrencyAssumed: false }, timeseries: {} }));
}
// Other firms behind the issuer rows, exactly enough that the list is shown; mapped once by the real writer.
const FILL = boardOf(FILL_TICKERS.map((t, i) => row(t, 30 - i / 10, 'profitable'))).profitable;

/** Feed for one industrials board: `rows` are engine rows, `quarters` the stored quarters by ticker. */
function feedOf(rows, quarters, split = false) {
  const withFill = (board) => ({ ...board, generated_at: GEN, coverage: { generated_at: GEN }, profitable: [...board.profitable, ...FILL] });
  const full = withFill(boardOf(rows));
  const counts = Object.fromEntries(TRACKS.map((t) => [t, full[t].length])), total = counts.profitable + counts.unprofitable;
  full.cohortDelivery = { cap: null, fullBoard: null, ...Object.fromEntries(TRACKS.map((t) => [t, { delivered: counts[t], total: counts[t], truncated: false }])) };
  const codes = ['wachstum-extrem', 'doppelte-firma', 'boersenwert-sprung', 'quartalspaar-abstand'];
  const feed = buildFeed({
    index: { generated_at: GEN, coverage: { generated_at: GEN }, branches: ['industrials'], counts: { industrials: counts }, boardStatus: { industrials: 'core' } },
    fullBoards: { industrials: full },
    quarterBoards: { industrials: Object.fromEntries([...full.profitable, ...full.unprofitable].map((r) => [r.ticker, quarters[r.ticker] || quarter(1)])) },
    watcher: { status: 'ok', vollstaendig: true, exportGeneratedAt: GEN, generatedAt: GEN, faelle: [], zusammenfassung: Object.fromEntries(codes.map((c) => [c, 0])),
      quellen: { boardsErwartet: 1, boardsGelesen: 1, boardsAbweichend: [], boardZeilen: total, snapshotsGelesen: total, snapshotsFehlend: 0 } },
    splitBoards: split ? { industrials: withFill(quiet(() => wfe.buildSplitBoard('industrials', null, sourceOf(rows)))) } : null,
    day: DAY, generatedAt: GEN,
  });
  assert.deepEqual(validate(feed, 1), []);
  return { full, feed, board: feed.boards[0] };
}
const shown = (board, tickers) => board.rows.filter((r) => tickers.includes(r.ticker)).map((r) => r.ticker);

test('729 states of a firm with up to three listings: the list keeps one, the rank carrier first', () => {
  const single = [null, ...['thin', 'rankable'].flatMap((kind) => TRACKS.flatMap((track) => [true, false].map((usable) => ({ kind, track, usable }))))];
  const states = product(single, 3);
  assert.equal(states.length, 729);
  const seen = { one: 0, none: 0, secondCarries: 0, two: 0 };
  for (const state of states) {
    const label = ORDER.map((t, i) => `${t}=${state[i] ? Object.values(state[i]).join('/') : 'absent'}`).join(' ');
    const rows = ORDER.flatMap((t, i) => (state[i] ? [row(t, 60 + 10 * i, state[i].track, state[i].kind === 'thin' ? { coverageAxes: '3/7' } : {})] : []));
    const { board, full } = feedOf(rows, Object.fromEntries(ORDER.map((t, i) => [t, quarter(50, state[i]?.usable)])));
    const carrier = state.findIndex((s) => s?.kind === 'rankable');
    const keeper = state[carrier]?.usable ? carrier : state.findIndex((s) => s?.kind === 'thin' && s.usable);
    assert.deepEqual(shown(board, ORDER), keeper < 0 ? [] : [ORDER[keeper]], label);
    assert.equal(board.poolZeilen, MIN_POOL + (keeper < 0 ? 0 : 1), label);
    assert.ok(keeper >= 0 || !state.find(Boolean)?.usable, `${label}: the home listing is usable, the firm must stay`);
    if (keeper >= 0) {
      const rank = TRACKS.flatMap((t) => full[t]).find((r) => r.ticker === ORDER[keeper]).rank;
      assert.equal(Number.isInteger(rank), keeper === carrier, label);
      assert.equal(board.rows[0].hyperGrowthRang, rank, label);
    }
    seen[keeper < 0 ? 'none' : 'one']++;
    if (carrier > 0 && state[0] && keeper === carrier) seen.secondCarries++;
    if (state.filter((s) => s?.usable).length > 1) seen.two++;
  }
  assert.ok(seen.secondCarries > 50 && seen.two > 200 && seen.none > 50, JSON.stringify(seen));
});

test('small-cap split: the one listing keeps the rank and the name of its own list', () => {
  const kinds = [null, ...['thin', 'rankable'].flatMap((kind) => TRACKS.map((track) => ({ kind, track })))];
  const small = { mcapKlasse: 'small', mcapBand: 'small', marketCap: 1e9 };
  for (const state of product(kinds, 3)) for (const smallAt of [[0], [1, 2], [2]]) {
    const label = JSON.stringify([state, smallAt]);
    const rows = ORDER.flatMap((t, i) => (state[i] ? [row(t, 60 + 10 * i, state[i].track, { ...(smallAt.includes(i) ? small : {}), ...(state[i].kind === 'thin' ? { coverageAxes: '3/7' } : {}) })] : []));
    const { board } = feedOf(rows, Object.fromEntries(ORDER.map((t) => [t, quarter(50)])), true);
    const carrier = state.findIndex((s) => s?.kind === 'rankable'), keeper = carrier >= 0 ? carrier : state.findIndex(Boolean);
    assert.deepEqual(shown(board, ORDER), keeper < 0 ? [] : [ORDER[keeper]], label);
    if (keeper < 0) continue;
    const r = board.rows[0];
    assert.equal(r.hyperGrowthListe, smallAt.includes(keeper) ? 'smallcap' : 'haupt', label);
    assert.deepEqual([Number.isInteger(r.hyperGrowthRang), r.hyperGrowthRangGrund], carrier >= 0 ? [true, null] : [false, 'ohne-rang'], label);
  }
});

test('a second listing without enough axes beside a ranked home listing (Anthropic, board of 26.12.2026) counts once', () => {
  const tickers = ['ANT', 'ANT.VI', '1ANT.DE'];
  const rows = [row('ANT', 80, 'unprofitable'), row('ANT.VI', 79, 'unprofitable'), row('1ANT.DE', 78, 'unprofitable', { coverageAxes: '1/7' })];
  const { board } = feedOf(rows, Object.fromEntries(tickers.map((t) => [t, quarter(1127)])));
  assert.deepEqual(shown(board, tickers), ['ANT']);
  assert.equal(board.ausgeschlossen.zweitnotierung, 2);
});

test('an issuer whose home listing is still open keeps both rows, as on the board', () => {
  const { tickers, homeListingProposal } = TABLE['grupo-aeromexico'];
  assert.equal(homeListingProposal, null);
  const { board } = feedOf(tickers.map((t, i) => row(t, 80 - i, 'profitable')), Object.fromEntries(tickers.map((t) => [t, quarter(50)])));
  assert.deepEqual(shown(board, tickers).sort(), [...tickers].sort());
});

test('red-once: the check refuses a list with two listings of one issuer', () => {
  const { feed } = feedOf([row('GE', 80, 'profitable')], { GE: quarter(50) });
  feed.boards[0].rows[1] = { ...feed.boards[0].rows[0], platz: 2, ticker: 'GE.VI' };
  assert.deepEqual(validate(feed, 1), ['board industrials row 2 GE.VI: second listing of an issuer already on the list']);
});
