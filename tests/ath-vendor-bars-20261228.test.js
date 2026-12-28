'use strict';
// 28.12.2026: the stored all-time high of two ranked firms rested on a bar Yahoo had not restated. RF.PA: 08. and 09.02.2001 at ten times the price (split 10:1).
// 300628.SZ: the first trading day 17.03.2017 (one share became 16.8 since). The distance stays empty in filter and boards until the row in
// configs/financial-known-cases.json is removed; nothing else of the firm moves. Hermetic: stored entries, snapshot and export are built here.
// Break switch: --prove-red-rows (the table without the two rows, as before the change).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ath-vendor-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const TODAY = new Date().toISOString().slice(0, 10), OTHER = 'KBH';
// Entries of external-data/ath-state.json on 26.12.2026; only lastDate is today, else the stale-price hold empties the field for another reason.
const ENTRIES = {
  'RF.PA': { ath: 304.0973205566406, athDate: '2001-02-08', lastClose: 48.84000015258789, lastDate: TODAY, needsReseed: false },
  '300628.SZ': { ath: 101.17214965820312, athDate: '2017-03-17', lastClose: 46.709999084472656, lastDate: TODAY, needsReseed: false },
  [OTHER]: { ath: 100, athDate: '2026-01-05', lastClose: 80, lastDate: TODAY, needsReseed: false },
};
const FIRMS = { 'RF.PA': ['financials', -83.9, 'weil der Höchststand von Eurazeo '], '300628.SZ': ['tech-hardware', -53.8, 'weil der Höchststand von Yealink '] };
process.env.FINDASH_PRICES_DIR = dir;
process.env.FINDASH_ATH_STATE = path.join(dir, 'ath.json');
fs.writeFileSync(process.env.FINDASH_ATH_STATE, JSON.stringify({ entries: ENTRIES }));

const F = require('../lib/financial-known-cases.js');
const withRows = F.table.reviewHolds, withoutRows = withRows.filter((h) => !Object.hasOwn(FIRMS, h.ticker));
if (process.argv.includes('--prove-red-rows')) F.table.reviewHolds = withoutRows;
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { buildUniverse, validateUniverse } = require('../scripts/write-filter-universe.js');
const { displayFor, advanceEntry } = require('../scripts/update-ath-state.js');
const { athUndKurs } = require('../scripts/write-findash-export.js');
const { run } = require('../scripts/tageslauf-erwartungen.js');

const base = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'hand-table-zahlen-20261223.json'), 'utf8')).snapshots.KBH;
const snap = (ticker) => {
  const s = structuredClone(base); s.meta.ticker = ticker;
  s.marketCap.regularMarketTime = new Date().toISOString();
  return s;
};
const row = (ticker) => {
  const feed = buildUniverse({ snapshots: [prepareSnapshot(snap(ticker))], excluded: new Map([[ticker, ['dup-issuer']]]), athEntries: ENTRIES, generatedAt: '2026-12-29T10:00:00.000Z' });
  assert.deepEqual(validateUniverse(feed, 1000), []);
  return feed.rows[0];
};
const before = (fn) => { const now = F.table.reviewHolds; F.table.reviewHolds = withoutRows; try { return fn(); } finally { F.table.reviewHolds = now; } };
const sentences = (r) => r.aus.filter((a) => a.startsWith('Abstand zum Allzeithoch wird nicht gezeigt, weil '));

// Every sentence of a reason is a dated finding, or continues the one before it in the past tense; none speaks of what the vendor or our
// store holds at the moment of reading, because that may have changed since.
function onlyDated(reason) {
  const [first, ...rest] = reason.replace(/(Mio|Mrd)\. /g, '$1.\u00a0').split(/(?<=\.) (?=[A-ZÄÖÜ])/);
  assert.match(first, /nicht gezeigt, weil .*von Hand geprüft werden (muss|müssen)\.$/, 'the lasting reason is the open check');
  for (const s of rest) assert.match(s, /20\d\d|^Dort stand /, 'undated: ' + s);
  assert.doesNotMatch(reason, /(^|[^a-zäöüß])(mischt|mischen|stammt|beruht|steckt|steht|liefert|verwendet|nutzt|sonst|hier|weiterhin|derzeit)([^a-zäöüß]|$)/i);
}

test('the stored highs give the wrong distances that were shown on 26.12.2026', () => {
  for (const [t, [, shown]] of Object.entries(FIRMS)) {
    assert.equal(displayFor(ENTRIES[t]).distancePct, shown, t);
    before(() => { assert.equal(row(t).ath, shown, t); assert.equal(athUndKurs(t).ath.distancePct, shown, t); });
  }
});

test('filter and boards: the distance is empty, one German sentence says why; another firm keeps its value', () => {
  for (const [t, [, , why]] of Object.entries(FIRMS)) {
    const r = row(t);
    assert.equal(r.ath, undefined, t);
    assert.equal(sentences(r).length, 1, t); assert.ok(sentences(r)[0].includes(why), t);
    assert.deepEqual([athUndKurs(t).ath, athUndKurs(t).athReason], [null, 'reseed-needed'], t);
  }
  assert.equal(row(OTHER).ath, -20); assert.equal(sentences(row(OTHER)).length, 0);
  assert.equal(athUndKurs(OTHER).ath.distancePct, -20);
});

test('nothing else moves: the snapshot the score reads and every other field of the row are the same without the hold', () => {
  for (const t of Object.keys(FIRMS)) {
    const s = snap(t);
    assert.deepEqual(prepareSnapshot(structuredClone(s)), before(() => prepareSnapshot(structuredClone(s))), t);
    const { ath: a, aus: x, ...now } = row(t), { ath: b, aus: y, ...then } = before(() => row(t));
    assert.deepEqual(now, then, t);
    assert.deepEqual([a, x.length], [undefined, y.length + 1], t); assert.ok(Number.isFinite(b), t);
  }
});

test('the expectations of the first day are met with the hold and red without it', async () => {
  const measured = async () => {
    const out = fs.mkdtempSync(path.join(dir, 'x-')), write = (p, x) => { fs.mkdirSync(path.dirname(path.join(out, p)), { recursive: true }); fs.writeFileSync(path.join(out, p), JSON.stringify(x)); };
    write('index.json', { generated_at: '2026-12-29T10:00:00.000Z', branches: Object.values(FIRMS).map(([b]) => b) });
    write('filter/universum.json', { rows: [OTHER, ...Object.keys(FIRMS)].map(row) });
    for (const [t, [b]] of Object.entries(FIRMS)) { const { ath, athReason } = athUndKurs(t); write(`full/${b}.json`, { profitable: [{ ticker: t, ath, ...(athReason ? { athReason } : {}) }], unprofitable: [] }); }
    const file = path.join(__dirname, '..', 'data-health', 'erwartungen', 'pr307.json');
    const { report } = await run({ exportBase: out, erwartungen: file });
    return report.ergebnisse.filter((e) => e.id.startsWith('ath1228-')).map((e) => e.urteil);
  };
  assert.deepEqual(await measured(), Array(8).fill('erfüllt'));
  const now = F.table.reviewHolds; F.table.reviewHolds = withoutRows;
  try { assert.ok((await measured()).every((u) => u !== 'erfüllt')); } finally { F.table.reviewHolds = now; }
});

test('a new high or a rebuilt store tomorrow: the distance waits for the check, and the reason does not speak of the present', () => {
  const back = (n) => new Date(Date.parse(TODAY) - n * 864e5).toISOString().slice(0, 10);
  for (const [t, [, , why]] of Object.entries(FIRMS)) {
    const old = { ...ENTRIES[t], lastDate: back(2), refDate: back(2), refClose: ENTRIES[t].lastClose }, high = Math.ceil(old.ath) + 9;
    const next = advanceEntry(old, [{ date: back(2), close: old.lastClose }, { date: back(1), close: high }, { date: TODAY, close: high * 0.9 }]);
    assert.deepEqual([next.ath, next.athDate, displayFor(next).distancePct], [high, back(1), -10], t);
    for (const entry of [next, { ...ENTRIES[t], ath: 60, athDate: '2025-06-02' }]) {
      const kept = { ...ENTRIES[t] }; Object.assign(ENTRIES[t], entry);
      try {
        before(() => assert.ok(Number.isFinite(row(t).ath), t + ': the new value has arrived'));
        const r = row(t); assert.equal(r.ath, undefined, t); assert.equal(sentences(r).length, 1, t); assert.ok(sentences(r)[0].includes(why), t); onlyDated(sentences(r)[0]);
      } finally { for (const k of Object.keys(ENTRIES[t])) delete ENTRIES[t][k]; Object.assign(ENTRIES[t], kept); }
    }
  }
  assert.throws(() => onlyDated('Abstand zum Allzeithoch wird nicht gezeigt, weil der Kurs erst von Hand geprüft werden muss. Unser Höchststand beruht darauf.'), assert.AssertionError);
});
