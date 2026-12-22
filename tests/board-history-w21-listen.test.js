'use strict';
// W21 display orders must come from the delivered board, while every measurement stays on the full cohort.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { eigenerTempOrdner } = require('./hilfen/eigener-temp-ordner.js');
const W = require('../scripts/write-board-history.js');

const DAY1 = '2026-07-13';
const DAY2 = '2026-07-14';
const DAY3 = '2026-07-15';
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
const vintageFile = (base, day, board) => path.join(base, 'board-history', day, board + '.json');
const row = (ticker, score) => ({ ticker, score, scoreBase: score - 1, scoreShrunk: score - 0.5,
  coverageAxes: '7/7', lamps: [], axisBreakdown: [] });
const splitBoard = {
  branch: 'energy',
  generated_at: DAY1 + 'T10:00:00.000Z',
  profitable: [{ ticker: 'AAA', rank: 1 }, { ticker: 'BBB', rank: 2 }],
  unprofitable: [{ ticker: 'CCC', rank: 1 }],
  profitableSmallcap: [{ ticker: 'SML', rank: 1 }],
  unprofitableSmallcap: [{ ticker: 'MCR', rank: 1 }],
  cohortDelivery: { profitable: { delivered: 2 }, unprofitable: { delivered: 1 } },
  smallcapSplit: { belowUsd: 2000000000, classes: ['micro', 'small'],
    cohortDelivery: { profitable: { delivered: 1 }, unprofitable: { delivered: 1 } } },
};

function fixture(base, exportBoard) {
  write(path.join(base, 'outputs', 'calibration.json'), { schema: 'calibration/v4', generated_at: 'fixture' });
  write(path.join(base, 'outputs', 'hypergrowth', 'full', 'energy.json'), {
    profitable: [row('AAA', 90), row('SML', 80), row('BBB', 70)],
    unprofitable: [row('CCC', 60), row('MCR', 50)],
  });
  write(path.join(base, 'outputs', 'hypergrowth', 'full', 'survival.json'), [{ ticker: 'SV', runwayQuarters: 4 }]);
  if (exportBoard !== undefined) write(path.join(base, 'outputs', 'findash-export', 'v1', 'energy.json'), exportBoard);
}

function produced(base) {
  const found = {};
  for (const root of ['board-history', 'data-health']) {
    const visit = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) visit(file);
        else found[path.relative(base, file).replace(/\\/g, '/')] = hash(fs.readFileSync(file));
      }
    };
    visit(path.join(base, root));
  }
  return found;
}

function runCase(split, exportBoard, days = [DAY1, DAY2], customize) {
  const base = eigenerTempOrdner('bh-w21-listen-');
  fixture(base, exportBoard);
  if (customize) customize(base);
  const oldSwitch = process.env.W21_SMALLCAP_SPLIT;
  const oldSha = process.env.GITHUB_SHA;
  const oldLog = console.log, oldWarn = console.warn, oldError = console.error, oldRead = fs.readFileSync;
  const logs = [], warnings = [], lines = [], runs = [], snapshots = [];
  let exportReads = 0;
  try {
    if (split) process.env.W21_SMALLCAP_SPLIT = '1';
    else delete process.env.W21_SMALLCAP_SPLIT;
    process.env.GITHUB_SHA = 'fixture-commit';
    for (const kind of ['log', 'warn', 'error']) console[kind] = (...parts) => {
      const line = parts.join(' ');
      lines.push([kind, line]);
      if (kind === 'log') logs.push(line);
      if (kind === 'warn') warnings.push(line);
    };
    fs.readFileSync = function(file, ...args) {
      if (typeof file === 'string' && path.resolve(file).startsWith(path.join(base, 'outputs', 'findash-export') + path.sep)) exportReads++;
      return oldRead.call(this, file, ...args);
    };
    for (const day of days) {
      if (day === DAY2) {
        write(path.join(base, 'outputs', 'hypergrowth', 'full', 'energy.json'), {
          profitable: [row('AAA', 91), row('SML', 81), row('BBB', 71)],
          unprofitable: [row('CCC', 61), row('MCR', 51)],
        });
        if (exportBoard && typeof exportBoard === 'object' && exportBoard.generated_at) {
          write(path.join(base, 'outputs', 'findash-export', 'v1', 'energy.json'),
            { ...exportBoard, generated_at: DAY2 + 'T10:00:00.000Z' });
        }
      }
      runs.push(W.run({ baseDir: base, date: day }));
      snapshots.push(produced(base));
    }
  } finally {
    fs.readFileSync = oldRead;
    console.log = oldLog; console.warn = oldWarn; console.error = oldError;
    if (oldSwitch === undefined) delete process.env.W21_SMALLCAP_SPLIT;
    else process.env.W21_SMALLCAP_SPLIT = oldSwitch;
    if (oldSha === undefined) delete process.env.GITHUB_SHA;
    else process.env.GITHUB_SHA = oldSha;
    W._setPaths(null);
  }
  return { base, logs, warnings, lines, exportReads, runs, snapshots };
}

// Pinned from this fixture run against the unchanged writer before W21 listen was added.
// It covers every file that writer produced, including both dated sidecars and the gate sidecars.
const EXPECTED_OFF_DAY1 = {
  'board-history/2026-07-13/calibration.json': '0a29635a0d517245880c2f91f3906d86f9e0678e2bdafb4f7a43a7f1111dbdad',
  'board-history/2026-07-13/energy.json': '09447681df7fb9d18f0cac5479736da3adf9cee97c644ff2cf8c256306ad8fad',
  'board-history/2026-07-13/regime.json': 'b0f9e2762bc7993fd807bed8ae8f78f9e2810b3527a202d41f79e46b40d2992e',
  'board-history/2026-07-13/survival.json': '0591e0b5c645acd49cfc6755306d8771c55b1e2cdae05cf604ac015c03f87e42',
  'board-history/_excluded.json': '214ec842e83a43a64022d451f42e746e3409b4f688d55ed6e6a72bd803d8dca8',
  'board-history/_gate-calibration.json': 'bb7ae0be249919be5dd9fccc5ac119c9286d8cdc9f7f01a5e9013ed6992d6145',
  'data-health/p99-delta-history.json': '865e027fb0578404dd539b87a625de63b8be67b507c3fe47bf3d81a70d7d6ea5',
};
const EXPECTED_OFF_DAY2 = {
  'board-history/2026-07-13/calibration.json': '0a29635a0d517245880c2f91f3906d86f9e0678e2bdafb4f7a43a7f1111dbdad',
  'board-history/2026-07-13/energy.json': '09447681df7fb9d18f0cac5479736da3adf9cee97c644ff2cf8c256306ad8fad',
  'board-history/2026-07-13/regime.json': 'b0f9e2762bc7993fd807bed8ae8f78f9e2810b3527a202d41f79e46b40d2992e',
  'board-history/2026-07-13/survival.json': '0591e0b5c645acd49cfc6755306d8771c55b1e2cdae05cf604ac015c03f87e42',
  'board-history/2026-07-14/calibration.json': '81621de545364de8d91243062fc2d28a630bc5adaa88da03b9d204151cb42880',
  'board-history/2026-07-14/energy.json': '1b2f3071f67bee1c0ebfaea518df2ce62d1d8a2ffe401e0d0500ae91a3f52b4d',
  'board-history/2026-07-14/regime.json': '51fd66ed0d77e87d89ea6aab150e1b199cf2156d40ce230495cd9e64d9c37001',
  'board-history/2026-07-14/survival.json': '71986bed59d8ac1bc8e9a8e0d2b14082cdbb97242ac1ffc76c14787c8779ef96',
  'board-history/_excluded.json': '214ec842e83a43a64022d451f42e746e3409b4f688d55ed6e6a72bd803d8dca8',
  'board-history/_gate-calibration.json': '51d5d11d13838dad20df204c2a611c1a6899facb1b657ee21291de498917cc77',
  'data-health/p99-delta-history.json': '867555914cea10dd403d8be9c3e825bc1e6ed4981818c373fe48bdb64abc9e45',
};

const off = runCase(false, '{invalid export deliberately unreadable while switch is off');
assert.deepEqual(off.snapshots[0], EXPECTED_OFF_DAY1, 'off day 1 differs from unchanged writer');
assert.deepEqual(off.snapshots[1], EXPECTED_OFF_DAY2, 'off day 2 differs from unchanged writer');
assert.equal(off.warnings.filter((w) => w.includes('[w21 listen]')).length, 0);
assert.equal(off.exportReads, 0, 'switch-off path read the findash export');
// Every log/warn/error line and its order, pinned from the unchanged writer with only the temp root normalized.
// The [exchange-check] line depends on which vintages the repository itself still carries, not on this fixture.
assert.equal(hash(JSON.stringify(off.lines.filter(([, line]) => !line.includes('[exchange-check]')).map(([kind, line]) => [kind, line.replaceAll(off.base, '<BASE>').replaceAll(path.sep, '/')]))),
  'bd295c78d36e5e12883bd9fd5bab73f5b829afcf8c8858582f6e0b9062685a7f',
  'switch-off console output differs from unchanged writer');

const on = runCase(true, splitBoard);
assert.equal(on.warnings.filter((w) => w.includes('[w21 listen]')).length, 0);
for (const day of [DAY1, DAY2]) {
  const file = vintageFile(on.base, day, 'energy');
  const current = JSON.parse(fs.readFileSync(file, 'utf8'));
  const baseline = JSON.parse(fs.readFileSync(vintageFile(off.base, day, 'energy'), 'utf8'));
  assert.equal(Object.keys(current).at(-1), 'listen', 'listen must be the last top-level key');
  assert.deepEqual(current.listen, {
    belowUsd: splitBoard.smallcapSplit.belowUsd, classes: splitBoard.smallcapSplit.classes,
    haupt: { profitable: splitBoard.profitable, unprofitable: splitBoard.unprofitable },
    smallcap: { profitable: splitBoard.profitableSmallcap, unprofitable: splitBoard.unprofitableSmallcap },
  });
  assert.deepEqual({ ...current, listen: undefined }, { ...baseline, listen: undefined }, 'cohort and gate changed');
  assert.ok(!Object.hasOwn(JSON.parse(fs.readFileSync(vintageFile(on.base, day, 'survival'))), 'listen'));
}
const smallTickers = Array.from({ length: 8 }, (_, i) => 'S' + (i + 1)).concat(['600501.SS', 'FIRSTCRY.NS']);
const smallRanks = smallTickers.map((ticker, i) => ({ ticker, rank: i === 8 ? null : i === 9 ? 9 : i + 1 }));
const gapBoard = { ...splitBoard,
  profitable: [{ ticker: 'AAA', rank: 1 }, { ticker: 'BBB', rank: 3 }],
  unprofitableSmallcap: smallRanks,
  smallcapSplit: { ...splitBoard.smallcapSplit,
    cohortDelivery: { ...splitBoard.smallcapSplit.cohortDelivery, unprofitable: { delivered: smallRanks.length } } },
};
const gaps = runCase(true, gapBoard, [DAY1], (base) => {
  write(path.join(base, 'outputs', 'hypergrowth', 'full', 'energy.json'), {
    profitable: [row('AAA', 90), row('SML', 80), row('BBB', 70)],
    unprofitable: [row('CCC', 60), ...smallTickers.map((ticker, i) => row(ticker, 50 - i))],
  });
  write(path.join(base, 'outputs', 'findash-export', 'v1', 'energy.json'), gapBoard);
});
assert.equal(gaps.warnings.filter((w) => w.includes('[w21 listen]')).length, 0);
const gapListen = JSON.parse(fs.readFileSync(vintageFile(gaps.base, DAY1, 'energy'), 'utf8')).listen;
assert.deepEqual(gapListen.smallcap.unprofitable[8], { ticker: '600501.SS', rank: null }, 'unranked row disappeared');
assert.deepEqual(gapListen.smallcap.unprofitable[9], { ticker: 'FIRSTCRY.NS', rank: 9 }, 'rank was recomputed from position');
assert.deepEqual(gapListen.haupt.profitable, gapBoard.profitable, 'main-list rank gap was filled');
assert.deepEqual(on.runs, off.runs, 'results, row counts and gate verdicts must ignore listen');
assert.deepEqual(on.logs.filter((s) => s.startsWith('[quartal-lane SHADOW]')),
  off.logs.filter((s) => s.startsWith('[quartal-lane SHADOW]')), 'quarter shadow changed');
const readVintage = (base, day) => JSON.parse(fs.readFileSync(vintageFile(base, day, 'energy'), 'utf8'));
const offNow = readVintage(off.base, DAY2), offPrior = readVintage(off.base, DAY1);
const onNow = readVintage(on.base, DAY2), onPrior = readVintage(on.base, DAY1);
assert.deepEqual(onNow.cohortCount, offNow.cohortCount, 'full-cohort counts changed');
assert.equal(on.runs[1].boards.find((b) => b.board === 'energy').rows, 5, 'result rows count is not the full cohort');
const gateState = { dailyP99Samples: [], frozen: false };
const gateOff = W.evaluateGate(offNow, offPrior, gateState, null, 'energy', {});
const gateOn = W.evaluateGate(onNow, onPrior, gateState, null, 'energy', {});
assert.deepEqual(gateOn, gateOff, 'gate reads listen from a stored vintage');
const shadow = (now, prior, gate) => {
  const old = console.log, lines = [];
  try {
    console.log = (...parts) => lines.push(parts.join(' '));
    return { result: W.quartalLaneShadow(now, prior, gate, gateState, null, 'energy', {}, DAY2), lines };
  } finally { console.log = old; }
};
assert.deepEqual(shadow(onNow, onPrior, gateOn), shadow(offNow, offPrior, gateOff), 'stored listen changed quarter shadow');
for (const [file, digest] of Object.entries(off.snapshots[1])) {
  if (/board-history\/20.*\/energy\.json$/.test(file)) continue;
  assert.equal(on.snapshots[1][file], digest, file + ' changed with the block');
}

const missingGeneratedAt = { ...splitBoard };
delete missingGeneratedAt.generated_at;
const badCases = [
  ['missing', undefined],
  ['foreign ticker', { ...splitBoard, profitableSmallcap: [{ ticker: 'OTHER' }] }],
  ['missing header', { ...splitBoard, smallcapSplit: undefined }],
  ['old generated_at', { ...splitBoard, generated_at: '2025-01-01T10:00:00.000Z' }],
  ['missing generated_at', missingGeneratedAt],
  ['older export file', splitBoard, (base) => {
    const file = path.join(base, 'outputs', 'findash-export', 'v1', 'energy.json');
    fs.utimesSync(file, new Date('2026-07-12T00:00:00Z'), new Date('2026-07-12T00:00:00Z'));
  }],
  ['wrong classes', { ...splitBoard, smallcapSplit: { ...splitBoard.smallcapSplit, classes: ['large'] } }],
  ['empty classes', { ...splitBoard, smallcapSplit: { ...splitBoard.smallcapSplit, classes: [] } }],
  ['wrong belowUsd', { ...splitBoard, smallcapSplit: { ...splitBoard.smallcapSplit, belowUsd: -1 } }],
  ['main delivered mismatch', { ...splitBoard,
    cohortDelivery: { ...splitBoard.cohortDelivery, profitable: { delivered: 3 } } }],
  ['smallcap delivered mismatch', { ...splitBoard, smallcapSplit: { ...splitBoard.smallcapSplit,
    cohortDelivery: { ...splitBoard.smallcapSplit.cohortDelivery, profitable: { delivered: 2 } } } }],
  ['duplicate non-null rank', { ...splitBoard,
    profitable: [{ ticker: 'AAA', rank: 1 }, { ticker: 'BBB', rank: 1 }] }],
  ['falling ranks', { ...splitBoard, profitable: [{ ticker: 'AAA', rank: 2 }, { ticker: 'BBB', rank: 1 }] }],
  ['rank below 1', { ...splitBoard, unprofitable: [{ ticker: 'CCC', rank: 0 }] }],
  ['rank not a whole number', { ...splitBoard, unprofitable: [{ ticker: 'CCC', rank: 1.5 }] }],
  ['rank key missing', { ...splitBoard, unprofitable: [{ ticker: 'CCC' }] }],
  ['same ticker on both lists', { ...splitBoard, profitableSmallcap: [{ ticker: 'BBB', rank: 1 }] }],
  ['board of another sector', { ...splitBoard, branch: 'utilities' }],
  ['list missing', { ...splitBoard, unprofitableSmallcap: undefined }],
  ['main delivered count missing', { ...splitBoard, cohortDelivery: undefined }],
  ['smallcap delivered count missing', { ...splitBoard, smallcapSplit: { ...splitBoard.smallcapSplit, cohortDelivery: { profitable: { delivered: 1 } } } }],
  ['rowsExpected mismatch', { ...splitBoard, smallcapSplit: { ...splitBoard.smallcapSplit,
    rowsExpected: { profitable: 3, unprofitable: 1, profitableSmallcap: 1, unprofitableSmallcap: 1 } } }],
];
for (const [label, board, customize] of badCases) {
  const bad = runCase(true, board, [DAY1], customize);
  assert.equal(bad.warnings.filter((w) => w.startsWith('::warning::[w21 listen] energy: ')).length, 1, label);
  assert.equal(hash(fs.readFileSync(vintageFile(bad.base, DAY1, 'energy'))),
    hash(fs.readFileSync(vintageFile(off.base, DAY1, 'energy'))), label + ': vintage changed');
  assert.deepEqual(bad.snapshots[0], off.snapshots[0], label + ': another output changed');
}

// Compaction strips PIT rows, but keeps the delivered order in both copies.
W._setPaths(on.base);
const dated = vintageFile(on.base, DAY1, 'energy');
const listenBefore = JSON.stringify(JSON.parse(fs.readFileSync(dated, 'utf8')).listen);
W.compact('2027-07-01', false);
const archived = path.join(on.base, 'board-history-archive', DAY1, 'energy.json');
const lean = JSON.parse(fs.readFileSync(dated, 'utf8'));
const archive = JSON.parse(fs.readFileSync(archived, 'utf8'));
assert.equal(JSON.stringify(lean.listen), listenBefore, 'lean copy changed listen');
assert.equal(JSON.stringify(archive.listen), listenBefore, 'archive copy changed listen');
assert.deepEqual(lean.gate, offPrior.gate, 'compaction changed the gate result');
W._setPaths(null);

// A new W21 day neither backfills older dates nor refuses a same-day rerun.
const older = [DAY1, DAY2].map((day) => hash(fs.readFileSync(vintageFile(off.base, day, 'energy'))));
write(path.join(off.base, 'outputs', 'findash-export', 'v1', 'energy.json'),
  { ...splitBoard, generated_at: DAY3 + 'T10:00:00.000Z' });
const oldSwitch = process.env.W21_SMALLCAP_SPLIT;
const oldLog = console.log, oldWarn = console.warn;
try {
  process.env.W21_SMALLCAP_SPLIT = '1';
  console.log = () => {}; console.warn = () => {};
  W.run({ baseDir: off.base, date: DAY3 });
  const firstHash = hash(fs.readFileSync(vintageFile(off.base, DAY3, 'energy')));
  assert.ok(Object.hasOwn(JSON.parse(fs.readFileSync(vintageFile(off.base, DAY3, 'energy'), 'utf8')), 'listen'));
  write(path.join(off.base, 'outputs', 'hypergrowth', 'full', 'energy.json'), {
    profitable: [row('AAA', 96), row('SML', 81), row('BBB', 71)],
    unprofitable: [row('CCC', 61), row('MCR', 51)],
  });
  write(path.join(off.base, 'outputs', 'findash-export', 'v1', 'energy.json'),
    { ...splitBoard, generated_at: DAY3 + 'T10:00:00.000Z' });
  W.run({ baseDir: off.base, date: DAY3 });
  assert.notEqual(hash(fs.readFileSync(vintageFile(off.base, DAY3, 'energy'))), firstHash, 'same-day rerun did not replace its vintage');
} finally {
  console.log = oldLog; console.warn = oldWarn;
  if (oldSwitch === undefined) delete process.env.W21_SMALLCAP_SPLIT;
  else process.env.W21_SMALLCAP_SPLIT = oldSwitch;
}
assert.deepEqual([DAY1, DAY2].map((day) => hash(fs.readFileSync(vintageFile(off.base, day, 'energy')))), older,
  'an older dated vintage was rewritten or backfilled');
W._setPaths(null);
console.log('board-history W21 listen: all checks passed');
