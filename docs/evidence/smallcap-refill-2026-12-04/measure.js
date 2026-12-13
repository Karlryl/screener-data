// Before/after of the small-cap board on one data day: same store snapshots, same reference.
// Usage: RUN_DATE_UTC=2026-12-04 node measure.js <repo> <storeBefore> <wlBefore> <storeAfter> <wlAfter> <outJson>
// RUN_DATE_UTC is required: without it the age rule is off (scripts that only require() the screener are not
// stopped by requireDataDay) and FTW (annual figures from 2024-12-31, 703 days old) stays on smallcap-energy: 183 rows, not 182.
'use strict';
const path = require('path');
const fs = require('fs');
const [repo, sB, wB, sA, wA, outJson] = process.argv.slice(2);
const rs = require(path.join(repo, 'src/scoring/run-screener.js'));
const T = path.dirname(outJson);
function board(store, wl, tag) {
  const u = rs.loadSmallcapUniverse(store, wl);
  const out = path.join(T, 'board-' + tag);
  fs.rmSync(out, { recursive: true, force: true });
  rs.runSmallcapPass(u, 100, out);
  const idx = JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'));
  const rows = new Map();
  for (const id of idx.boards) {
    const b = JSON.parse(fs.readFileSync(path.join(out, id + '.json'), 'utf8'));
    for (const track of ['profitable', 'unprofitable']) {
      (b[track] || []).forEach((r, i) => rows.set(id + '/' + track + '|' + r.ticker, { board: id + '/' + track, ticker: r.ticker, name: r.name, rank: i + 1, score: r.score, mcap: r.marketCap }));
    }
  }
  return { idx, rows, universe: u.length, keys: Object.keys(JSON.parse(fs.readFileSync(path.join(out, idx.boards[0] + '.json'), 'utf8'))) };
}
const b = board(sB, wB, 'vorher');
const a = board(sA, wA, 'nachher');
const added = [...a.rows.keys()].filter((k) => !b.rows.has(k)).map((k) => a.rows.get(k));
const removed = [...b.rows.keys()].filter((k) => !a.rows.has(k)).map((k) => b.rows.get(k));
const common = [...b.rows.keys()].filter((k) => a.rows.has(k));
let scoreChanged = 0, rankChanged = 0, orderBroken = 0;
const shifts = [];
for (const k of common) {
  const x = b.rows.get(k), y = a.rows.get(k);
  if (x.score !== y.score) scoreChanged++;
  if (x.rank !== y.rank) { rankChanged++; shifts.push({ ...y, vorher: x.rank, nachher: y.rank }); }
}
// relative order of the common rows per board
const byBoard = (rows) => { const m = {}; for (const r of rows.values()) (m[r.board] = m[r.board] || []).push(r); for (const id in m) m[id].sort((p, q) => p.rank - q.rank); return m; };
const bb = byBoard(b.rows), ab = byBoard(a.rows);
for (const id in bb) {
  const set = new Set((ab[id] || []).map((r) => r.ticker));
  const oldOrder = bb[id].map((r) => r.ticker).filter((t) => set.has(t));
  const keep = new Set(oldOrder);
  const newOrder = (ab[id] || []).map((r) => r.ticker).filter((t) => keep.has(t));
  if (oldOrder.join() !== newOrder.join()) orderBroken++;
}
const res = {
  universe: { vorher: b.universe, nachher: a.universe },
  boards: { vorher: b.idx.boards, nachher: a.idx.boards },
  counts: { vorher: b.idx.counts, nachher: a.idx.counts },
  excluded: { vorher: b.idx.excluded, nachher: a.idx.excluded },
  rows: { vorher: b.rows.size, nachher: a.rows.size },
  added, removed, common: common.length, scoreChanged, rankChanged, boardsWithOrderChange: orderBroken,
  shifts, boardKeys: b.keys,
};
fs.writeFileSync(outJson, JSON.stringify(res, null, 2));
console.log(JSON.stringify({ universe: res.universe, rows: res.rows, added: added.length, removed: removed.length, common: res.common, scoreChanged, rankChanged, orderBroken, keys: b.keys }, null, 1));
// Compact board rows of both sides (board/track, rank, ticker, score), one per line, for diffing.
for (const [tag, side] of [['vorher', b], ['nachher', a]]) {
  const lines = [...side.rows.values()].sort((p, q) => (p.board < q.board ? -1 : p.board > q.board ? 1 : p.rank - q.rank))
    .map((r) => [r.board, r.rank, r.ticker, r.score].join('\t'));
  fs.writeFileSync(path.join(T, 'boards-' + tag + '.tsv'), 'board\trank\tticker\tscore\n' + lines.join('\n') + '\n');
}
