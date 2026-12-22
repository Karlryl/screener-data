'use strict';
/**
 * Guard for scripts/w21-split-check.js (W21 activation point 7): a finished run is split everywhere or nowhere.
 * Every case breaks one written file of a small synthetic run and must name exactly that file.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run, main } = require('../scripts/w21-split-check.js');

const AT = '2026-12-19T09:32:26.499Z';
const BEFORE = '2026-12-19T09:31:14.000Z'; // boards are stamped shortly before index.json
const YESTERDAY = '2026-12-18T09:32:26.499Z';
const HEAD = { classes: ['micro', 'small'], belowUsd: 2e9 };
const small = r => r.mcapKlasse === 'micro' || r.mcapKlasse === 'small';
/** Own ranks from 1; a row marked noRank stays in the list without one. */
const ranked = rows => { let n = 0; return rows.map(({ noRank, ...r }) => ({ ...r, rank: noRank ? null : ++n, rankGrund: noRank ? 'dupIssuer' : null })); };
const lengths = (file, keys) => Object.fromEntries(keys.map(k => [k, file[k].length]));
const listed = rows => rows.map(r => ({ ticker: r.ticker, rank: r.rank }));

/** 230 profitable rows per board (both board lists and both overview lists hit their caps), 6 unprofitable, one class missing, one rank missing. */
function cohort(id) {
  const rows = (track, n, top) => Array.from({ length: n }, (_, i) => ({ ticker: `${id}-${track[0]}${i}`, formulaId: id, track, score: top - i * 0.1,
    mcapKlasse: i === 4 ? null : i % 2 ? 'small' : 'large', ...(i === 7 ? { noRank: true } : {}) }));
  return { profitable: rows('profitable', 230, id === 'a' ? 90 : 88), unprofitable: rows('unprofitable', 6, 50) };
}

/** Writes one complete run and returns its paths plus a helper that rewrites one file. */
function fixture(t, split) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w21-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const v1 = path.join(root, 'v1'), history = path.join(root, 'history');
  const write = (rel, data) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(data)); };
  const counts = {}, all = [], comparison = [];
  for (const id of ['a', 'b']) {
    const full = cohort(id);
    counts[id] = { profitable: 230, unprofitable: 6 };
    all.push(...full.profitable, ...full.unprofitable);
    write(`v1/full/${id}.json`, { generated_at: BEFORE, profitable: ranked(full.profitable), unprofitable: ranked(full.unprofitable) });
    const board = { generated_at: BEFORE }, total = { main: {}, small: {} };
    for (const track of ['profitable', 'unprofitable']) {
      const main = split ? full[track].filter(r => !small(r)) : full[track], own = full[track].filter(small);
      board[track] = ranked(main).slice(0, 100);
      total.main[track] = { total: main.length };
      if (split) { board[track + 'Smallcap'] = ranked(own).slice(0, 100); total.small[track] = { total: own.length }; }
    }
    board.cohortDelivery = total.main;
    if (split) board.smallcapSplit = { ...HEAD, cohortDelivery: total.small, ohneKlasse: { profitable: 1, unprofitable: 1 }, rowsExpected: lengths(board, ['profitable', 'profitableSmallcap', 'unprofitable', 'unprofitableSmallcap']) };
    write(`v1/${id}.json`, board);
    write(`history/${id}.json`, { calibrationGeneratedAt: BEFORE, profitable: [], ...(split ? { listen: { ...HEAD, haupt: { profitable: listed(board.profitable), unprofitable: listed(board.unprofitable) },
      smallcap: { profitable: listed(board.profitableSmallcap), unprofitable: listed(board.unprofitableSmallcap) } } } : {}) });
    const rows = (split ? board.profitableSmallcap : board.profitable).slice(2, 22);
    comparison.push({ branch: id, poolZeilen: 200, hinweis: null, rows: rows.map(r => ({ ticker: r.ticker, track: 'profitable', hyperGrowthRang: r.rank,
      ...(split ? { hyperGrowthListe: 'smallcap', hyperGrowthRangGrund: r.rank === null ? 'ohne-rang' : null } : {}) })) });
  }
  write('v1/index.json', { generated_at: AT, branches: ['a', 'b'], counts });
  write('history/survival.json', { rows: [] });
  const sorted = [...all].sort((x, y) => y.score - x.score);
  const overview = split ? { rows: ranked(sorted.filter(r => !small(r)).slice(0, 200)), rowsSmallcap: ranked(sorted.filter(small).slice(0, 200)) } : { rows: ranked(sorted.slice(0, 40)) };
  if (split) overview.smallcapSplit = { ...HEAD, rowsTotal: sorted.filter(r => !small(r)).length, rowsSmallcapTotal: sorted.filter(small).length, ohneKlasse: 4, rowsExpected: lengths(overview, ['rows', 'rowsSmallcap']) };
  overview.generated_at = BEFORE;
  write('v1/overview.json', overview);
  const r40 = { ...JSON.parse(JSON.stringify(overview)), generated_at: AT };
  if (split) { // the Rule of 40 delivers up to 300 large companies per group, so nothing is cut here
    r40.rows = sorted.filter(r => !small(r)); r40.rowsSmallcap = sorted.filter(small);
    r40.smallcapSplit.rowsExpected = lengths(r40, ['rows', 'rowsSmallcap']);
  }
  for (const key of ['rows', 'rowsSmallcap']) for (const r of r40[key] || []) r.r40 = r.score;
  for (const key of ['rows', 'rowsSmallcap']) if (r40[key]) r40[key] = ranked(r40[key].map(({ noRank, ...r }) => r)); // the Rule of 40 ranks every row
  write('v1/rule40/overview.json', r40);
  write('v1/rule40/index.json', { generated_at: AT, rule40: { counts: { exported: r40.rows.length + (r40.rowsSmallcap || []).length, above40: all.length } } });
  write('v1/vergleich/umsatzwachstum.json', { exportGeneratedAt: AT, ...(split ? { smallcapSplit: HEAD } : {}), boards: comparison });
  const edit = (rel, fn) => { const f = path.join(root, rel), data = JSON.parse(fs.readFileSync(f, 'utf8')); fn(data); fs.writeFileSync(f, JSON.stringify(data)); };
  return { root, v1, history, edit, check: expect => run({ expect, v1, history }).errs };
}

test('a completely split run passes as on and fails as off', t => {
  const f = fixture(t, true);
  assert.deepEqual(f.check('on'), []);
  assert.ok(f.check('off').length >= 7); // 2 boards, 2 vintages, overview, rule40, comparison list
});

test('an unsplit run passes as off and fails as on', t => {
  const f = fixture(t, false);
  assert.deepEqual(f.check('off'), []);
  assert.equal(f.check('on').length, 7); // the same seven files, each named once
});

const BREAKS = [
  ['last row of a small-cap list lost', 'v1/a.json', d => d.profitableSmallcap.pop(), /^a\.profitableSmallcap: 99 rows, rowsExpected 100/],
  ['row and expected length both lost', 'v1/a.json', d => { d.profitable.pop(); d.smallcapSplit.rowsExpected.profitable--; }, /^a\.profitable: not the first 100/],
  ['small cap on the main list', 'v1/b.json', d => { d.unprofitable[0].mcapKlasse = 'small'; }, /^b\.unprofitable: b-u0 has size class "small"/],
  ['ticker on both lists', 'v1/a.json', d => { d.unprofitableSmallcap[0].ticker = d.unprofitable[0].ticker; }, /a-u0 on both lists or twice/],
  ['cohort rank instead of own rank', 'v1/a.json', d => { d.profitableSmallcap[0].rank = 2; }, /^a\.profitableSmallcap: a-p1 has rank 2, expected 1/],
  ['another size border', 'v1/a.json', d => { d.smallcapSplit.belowUsd = 1e9; }, /^a: smallcapSplit names another border/],
  ['wrong total', 'v1/a.json', d => { d.cohortDelivery.profitable.total = 230; }, /^a\.profitable: total 230, full\/ has 115/],
  ['wrong index count', 'v1/index.json', d => { d.counts.b.unprofitable = 5; }, /^b\.unprofitable: index\.json counts 5/],
  ['one board not split', 'v1/b.json', d => { delete d.smallcapSplit; }, /^b: smallcapSplit missing/],
  ['overview leaves out a better company', 'v1/overview.json', d => { d.rowsSmallcap[3].ticker = 'a-p229'; }, /^overview\.rowsSmallcap: 1 companies with a higher score are missing/],
  ['overview not split', 'v1/overview.json', d => { delete d.smallcapSplit; delete d.rowsSmallcap; }, /^overview: smallcapSplit missing/],
  ['Rule of 40 not split (switch missing in its step)', 'v1/rule40/overview.json', d => { delete d.smallcapSplit; delete d.rowsSmallcap; }, /^rule40\/overview: smallcapSplit missing/],
  ['Rule of 40 out of order', 'v1/rule40/overview.json', d => { d.rows[1].r40 = 999; }, /^rule40\/overview\.rows: .* is out of r40 order/],
  ['comparison list with undivided ranks', 'v1/vergleich/umsatzwachstum.json', d => { delete d.smallcapSplit; }, /still refers to the undivided ranks/],
  ['comparison list names another rank', 'v1/vergleich/umsatzwachstum.json', d => { d.boards[0].rows[0].hyperGrowthRang = 77; }, /a\/a-p5 says \["smallcap",77,null\], expected \["smallcap",3,null\]/],
  ['comparison list: small cap called main list, no rank', 'v1/vergleich/umsatzwachstum.json', d => { Object.assign(d.boards[0].rows[0], { hyperGrowthListe: 'haupt', hyperGrowthRang: null, hyperGrowthRangGrund: 'nicht-ausgeliefert' }); }, /a\/a-p5 says \["haupt",null,"nicht-ausgeliefert"\]/],
  ['comparison list: wrong reason', 'v1/vergleich/umsatzwachstum.json', d => { d.boards[0].rows[0].hyperGrowthRangGrund = 'ohne-rang'; }, /a\/a-p5 says/],
  ['comparison list without boards', 'v1/vergleich/umsatzwachstum.json', d => { d.boards = []; }, /does not cover every board once/],
  ['comparison list from another run', 'v1/vergleich/umsatzwachstum.json', d => { d.exportGeneratedAt = '2026-12-18T09:00:00.000Z'; }, /not the same run/],
  ['Rule of 40 from another run', 'v1/rule40/overview.json', d => { d.generated_at = '2026-12-18T09:00:00.000Z'; }, /^rule40\/overview: stamped .* not the same run/],
  ['Rule of 40 small caps empty, length agrees with itself', 'v1/rule40/overview.json', d => { d.rowsSmallcap = []; d.smallcapSplit.rowsExpected.rowsSmallcap = 0; }, /^rule40\/overview\.rowsSmallcap: 0 rows of a total of 236/],
  ['Rule of 40 without any rank', 'v1/rule40/overview.json', d => { for (const r of d.rows) r.rank = null; }, /^rule40\/overview\.rows: .* has rank null and rankGrund null/],
  ['board row without rank and without reason', 'v1/a.json', d => { d.profitableSmallcap[3].rankGrund = null; }, /^a\.profitableSmallcap: a-p7 has rank null and rankGrund null/],
  ['board row with rank and with a reason', 'v1/a.json', d => { d.profitable[0].rankGrund = 'dupIssuer'; }, /^a\.profitable: a-p0 has rank 1 and rankGrund "dupIssuer"/],
  ['Rule of 40 main list cut, length agrees with itself', 'v1/rule40/overview.json', d => { d.rows.length = 5; d.smallcapSplit.rowsExpected.rows = 5; }, /^rule40\/overview\.rows: 5 rows of a total of 236, at least 232 expected/],
  ['Rule of 40 main list cut above the minimum', 'v1/rule40/overview.json', d => { d.rows.length = 233; d.smallcapSplit.rowsExpected.rows = 233; }, /^rule40: 469 rows on both lists, rule40\/index\.json counts 472 exported/],
  ['Rule of 40 index from another run', 'v1/rule40/index.json', d => { d.generated_at = '2026-12-18T09:00:00.000Z'; }, /^rule40\/index: stamped .* not the same run/],
  ['Rule of 40 with another total', 'v1/rule40/overview.json', d => { d.smallcapSplit.rowsTotal = 9999; }, /^rule40: totals of both lists 10235, rule40\/index\.json counts 472 above the limit/],
  ['overview of the day before', 'v1/overview.json', d => { d.generated_at = YESTERDAY; }, /^overview: stamped 2026-12-18.* not the same run/],
  ['board of the day before', 'v1/a.json', d => { d.generated_at = YESTERDAY; }, /^a: stamped 2026-12-18.* not the same run/],
  ['full board of the day before', 'v1/full/a.json', d => { d.generated_at = YESTERDAY; }, /^full\/a: stamped 2026-12-18.* not the same run/],
  ['board without a stamp', 'v1/a.json', d => { delete d.generated_at; }, /^a: stamped undefined/],
  ['vintage of the day before', 'history/a.json', d => { d.calibrationGeneratedAt = YESTERDAY; }, /^board-history\/a: stamped 2026-12-18.* not the same run/],
  ['vintage with another size border', 'history/a.json', d => { d.listen.classes = ['micro']; }, /^board-history\/a: listen names another border/],
  ['comparison list with another size border', 'v1/vergleich/umsatzwachstum.json', d => { d.smallcapSplit = {}; }, /umsatzwachstum: smallcapSplit names another border/],
  ['board states another number of companies without a size class', 'v1/a.json', d => { d.smallcapSplit.ohneKlasse.profitable = 40; }, /^a\.profitable: states 40 companies without a size class, full\/ has 1/],
  ['board does not state its companies without a size class', 'v1/a.json', d => { delete d.smallcapSplit.ohneKlasse; }, /^a\.profitable: states undefined companies without a size class/],
  ['overview six rows short', 'v1/overview.json', d => { d.rows.length = 194; d.smallcapSplit.rowsExpected.rows = 194; }, /^overview\.rows: 194 rows, 200 expected/],
  ['comparison list: a board without rows', 'v1/vergleich/umsatzwachstum.json', d => { d.boards[1].rows = []; }, /umsatzwachstum: b has 0 rows, 20 expected from a pool of 200/],
  ['comparison list: a board with a cut list', 'v1/vergleich/umsatzwachstum.json', d => { d.boards[1].rows.pop(); }, /umsatzwachstum: b has 19 rows, 20 expected/],
  ['comparison list: a board without its pool size', 'v1/vergleich/umsatzwachstum.json', d => { delete d.boards[1].poolZeilen; }, /umsatzwachstum: b has 20 rows, 0 expected from a pool of undefined/],
  ['Rule of 40 with another size class than full/', 'v1/rule40/overview.json', d => { const [r] = d.rowsSmallcap.splice(-1); d.smallcapSplit.rowsExpected.rowsSmallcap--; r.mcapKlasse = 'mid'; r.rank = d.rows.at(-1).rank + 1; r.r40 = 1; d.rows.push(r); d.smallcapSplit.rowsExpected.rows++; }, /has size class "mid", full\/ says "small"/],
  ['overview main list cut, length agrees with itself', 'v1/overview.json', d => { d.rows.length = 5; d.smallcapSplit.rowsExpected.rows = 5; }, /^overview\.rows: 5 rows, 200 expected/],
  ['overview with another total', 'v1/overview.json', d => { d.smallcapSplit.rowsSmallcapTotal--; }, /^overview\.rowsSmallcap: total 235, the full\/ boards have 236/],
  ['full board without a track', 'v1/full/a.json', d => { delete d.unprofitable; }, /^full\/a: a track is missing/],
  ['vintage without listen (switch missing in the history step)', 'history/a.json', d => { delete d.listen; }, /^board-history\/a: listen missing/],
  ['vintage with another rank', 'history/b.json', d => { d.listen.smallcap.profitable[0].rank = 9; }, /^board-history\/b: listen\.smallcap\.profitable differs/],
  ['survival with listen', 'history/survival.json', d => { d.listen = {}; }, /survival is not split/],
];
for (const [name, file, change, expected] of BREAKS) {
  test('on, broken: ' + name, t => {
    const f = fixture(t, true);
    f.edit(file, change);
    const errs = f.check('on');
    assert.ok(errs.some(e => expected.test(e)), errs.join('\n') || 'no problem reported');
  });
}

test('on, a short list whose companies all lack a rank for a stated reason is no problem', t => {
  const f = fixture(t, true);
  const noRank = r => { r.rank = null; r.rankGrund = 'dupIssuer'; };
  f.edit('v1/a.json', d => d.unprofitableSmallcap.forEach(noRank));
  f.edit('history/a.json', d => d.listen.smallcap.unprofitable.forEach(r => { r.rank = null; }));
  assert.deepEqual(f.check('on'), []);
});

test('on, a company the size guard drops after the cap leaves the overview one row short: no problem, but counted', t => {
  const f = fixture(t, true), gone = 'a-u0'; // on no comparison list
  const drop = rows => ranked(rows.filter(r => r.ticker !== gone).map(({ rank, ...r }) => ({ ...r, noRank: rank === null })));
  f.edit('v1/full/a.json', d => { d.unprofitable = drop(d.unprofitable); });
  f.edit('v1/index.json', d => { d.counts.a.unprofitable = 5; });
  f.edit('v1/a.json', d => { d.unprofitable = drop(d.unprofitable); d.cohortDelivery.unprofitable.total = 2; d.smallcapSplit.rowsExpected.unprofitable = 2; });
  f.edit('history/a.json', d => { d.listen.haupt.unprofitable = [{ ticker: 'a-u2', rank: 1 }, { ticker: 'a-u4', rank: 2 }]; });
  f.edit('v1/overview.json', d => { d.rows = drop(d.rows); d.rows.length = 199; d.smallcapSplit.rowsTotal--; d.smallcapSplit.rowsExpected.rows = 199; });
  const { errs, notes, stand } = run({ expect: 'on', v1: f.v1, history: f.history });
  assert.deepEqual(errs, []);
  assert.equal(stand.overviewShort, 1);
  assert.equal(stand.ohneKlasse, 4);
  assert.ok(notes.includes('a.profitable: 1 of 230 companies have no size class and stay on the main list'));
});

test('on, size classes lost in one short track: red, although every file agrees', t => {
  const f = fixture(t, true), lost = r => ({ ...r, mcapKlasse: null });
  f.edit('v1/full/a.json', d => { d.unprofitable = d.unprofitable.map(lost); });
  f.edit('v1/a.json', d => {
    d.unprofitable = ranked([...d.unprofitable, ...d.unprofitableSmallcap].sort((x, y) => y.score - x.score).map(({ rank, ...r }) => lost(r))); d.unprofitableSmallcap = [];
    d.cohortDelivery.unprofitable.total = 6; d.smallcapSplit.cohortDelivery.unprofitable.total = 0; d.smallcapSplit.ohneKlasse.unprofitable = 6;
    Object.assign(d.smallcapSplit.rowsExpected, { unprofitable: 6, unprofitableSmallcap: 0 });
  });
  assert.ok(f.check('on').includes('a.unprofitable: 6 of 6 companies have no size class'));
});

test('on, a board whose pool is too small for a comparison list has none', t => {
  const f = fixture(t, true);
  f.edit('v1/vergleich/umsatzwachstum.json', d => { Object.assign(d.boards[1], { poolZeilen: 39, rows: [], hinweis: 'zu wenige' }); });
  assert.deepEqual(f.check('on'), []);
});

test('on, a fail-soft step without output is a note, not a split problem; its own step reports it', t => {
  const f = fixture(t, true);
  fs.rmSync(path.join(f.v1, 'vergleich'), { recursive: true });
  fs.rmSync(path.join(f.v1, 'rule40'), { recursive: true });
  const { errs, notes } = run({ expect: 'on', v1: f.v1, history: f.history });
  assert.deepEqual(errs, []);
  assert.deepEqual(notes.filter(n => !/size class/.test(n)), ['rule40/overview: no output, split not checked', 'vergleich/umsatzwachstum: no output, split not checked']);
});

test('on, Rule of 40 marked as failed: its files are not judged', t => {
  const f = fixture(t, true);
  f.edit('v1/rule40/overview.json', d => { delete d.smallcapSplit; });
  fs.writeFileSync(path.join(f.v1, 'rule40', '_failed'), '');
  const { errs, notes } = run({ expect: 'on', v1: f.v1, history: f.history });
  assert.deepEqual(errs, []);
  assert.deepEqual(notes.filter(n => !/size class/.test(n)), ['rule40/overview: marked as failed (_failed), split not checked']);
});

test('on, a fail-soft output that exists but is broken stays a problem', t => {
  const f = fixture(t, true);
  fs.writeFileSync(path.join(f.v1, 'vergleich', 'umsatzwachstum.json'), '{');
  assert.deepEqual(f.check('on'), ['vergleich/umsatzwachstum: not readable (no valid JSON)']);
});

test('off, one step still split is named', t => {
  const f = fixture(t, false);
  f.edit('v1/rule40/overview.json', d => { d.rowsSmallcap = []; });
  f.edit('history/a.json', d => { d.listen = {}; });
  assert.deepEqual(f.check('off'), ['board-history/a: carries listen', 'rule40/overview: carries rowsSmallcap']);
});

test('command line: exit 0 consistent, 1 problems, 2 wrong call or no index', t => {
  const f = fixture(t, true), log = console.log, error = console.error;
  console.log = console.error = () => {};
  try {
    assert.equal(main(['--expect', 'on', '--v1', f.v1, '--history', f.history]), 0);
    assert.equal(main(['--expect', 'off', '--v1', f.v1]), 1);
    const lines = []; console.log = l => lines.push(l);
    main(['--expect', 'off', '--v1', f.v1]);
    assert.ok(lines.some(l => /board-history was NOT checked/.test(l)));
    console.log = () => {};
    assert.equal(main(['--expect', 'on', '--v1', f.v1]), 2);
    assert.equal(main(['--v1', f.v1]), 2);
    assert.equal(main(['--expect', 'off', '--v1', path.join(f.root, 'none')]), 2);
  } finally { console.log = log; console.error = error; }
});
