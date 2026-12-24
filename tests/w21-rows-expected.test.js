'use strict';
/**
 * W21 activation point 10 (19.12.2026): every split head carries rowsExpected, the length of each list after
 * every cap and drop, and --check refuses a list whose delivered length differs (a list that lost rows on the
 * way is no longer indistinguishable from one that is short on purpose).
 *
 * Fails when
 *   (a) the findash board or overview writer leaves rowsExpected out or writes a wrong length,
 *   (b) findash --check (validateFile) accepts a board or overview list shorter than its rowsExpected,
 *       or a split file without rowsExpected,
 *   (c) Rule of 40 --check accepts a list whose length differs from smallcapSplit.rowsExpected or a missing one.
 * Fixture rows only; nothing reads production snapshots or outputs. The switch stays unset here.
 *
 * Usage:  node tests/w21-rows-expected.test.js   (Exit 0/1)
 */
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const FIXTURE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'w21-rexp-'));
process.env.FINDASH_SNAPSHOTS_DIR = FIXTURE_DIR;
delete process.env.W21_SMALLCAP_SPLIT;
const { writeOverviewFiles } = require('../lib/smallcap-split.js');
const { writeJsonAtomic } = require('../lib/atomic-write.js');
const wx = require('../scripts/write-findash-export.js');
const r40 = require('../scripts/write-rule40-export.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.error('FAIL   ' + name + '\n       ' + e.message); }
}

const MC = { small: 1.5e9, mid: 5e9 };
const snap = (t) => fs.writeFileSync(path.join(FIXTURE_DIR, safeSnapshotFilename(t)), JSON.stringify({
  meta: { ticker: t, name: 'Fixture ' + t, tradingCurrency: 'USD', tradingCurrencyAssumed: false }, timeseries: {} }));
function langeListe(prefix, n, nSmall) {
  return Array.from({ length: n }, (_, i) => {
    const t = prefix + String(i).padStart(4, '0'); snap(t);
    const k = i < nSmall ? 'small' : 'mid';
    return { ticker: t, formulaId: 'energy', score: 99 - i * 0.01, track: 'profitable', lamps: [], overview: null,
      overviewKind: null, overviewValue: null, overviewCompanion: null, name: 'Fixture ' + t, coverageAxes: '7/7', cohortN: n, cohortFallback: false, coverageWeight: 1, marketCap: MC[k], mcapKlasse: k };
  });
}
const rexp = (errs) => errs.filter((e) => /rowsExpected/.test(e));

check('(a)(b) findash board: rowsExpected per list, a shortened list or a missing head is refused', () => {
  const lang = langeListe('B', 160, 60);
  const board = wx.buildSplitBoard('energy', null, { profitable: lang, unprofitable: [] },
    { profitable: new Set(lang.map((r) => r.ticker)), unprofitable: new Set() });
  assert.deepEqual(board.smallcapSplit.rowsExpected, { profitable: 100, unprofitable: 0, profitableSmallcap: 60, unprofitableSmallcap: 0 });
  const opt = { deliveryMode: 'topN', cohortCounts: { profitable: 100, unprofitable: 0 } };
  const ok = [];
  wx.validateFile(board, 'energy', ok, opt);
  assert.deepEqual(rexp(ok), [], ok.join(' | '));
  const kurz = structuredClone(board);
  kurz.profitableSmallcap.pop();
  const e1 = [];
  wx.validateFile(kurz, 'energy', e1, opt);
  assert.ok(e1.some((e) => /energy\.profitableSmallcap: 59 rows delivered, smallcapSplit\.rowsExpected\.profitableSmallcap=60/.test(e)), e1.join(' | '));
  const lang2 = structuredClone(board);
  lang2.unprofitableSmallcap.push(structuredClone(board.profitableSmallcap[0]));
  const e3 = [];
  wx.validateFile(lang2, 'energy', e3, opt);
  assert.ok(e3.some((e) => /energy\.unprofitableSmallcap: 1 rows delivered, smallcapSplit\.rowsExpected\.unprofitableSmallcap=0/.test(e)), 'one row too many: ' + e3.join(' | '));
  const ohne = structuredClone(board);
  delete ohne.smallcapSplit.rowsExpected;
  const e2 = [];
  wx.validateFile(ohne, 'energy', e2, opt);
  assert.ok(e2.some((e) => /energy: smallcapSplit\.rowsExpected missing/.test(e)), e2.join(' | '));
});

check('(a)(b) findash overview: rowsExpected for rows and rowsSmallcap, a shortened main list is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w21-rexp-hg-'));
  try {
    const lang = langeListe('O', 400, 150);
    fs.mkdirSync(path.join(dir, 'w21'));
    writeOverviewFiles(dir, lang.slice(0, 200), lang, writeJsonAtomic);
    const ov = wx.buildSplitOverview(null, dir);
    assert.deepEqual(ov.smallcapSplit.rowsExpected, { rows: 200, rowsSmallcap: 150 });
    const ok = [];
    wx.validateFile(ov, 'overview', ok, {});
    assert.deepEqual(rexp(ok), [], ok.join(' | '));
    const kurz = structuredClone(ov);
    kurz.rows.pop();
    const e1 = [];
    wx.validateFile(kurz, 'overview', e1, {});
    assert.ok(e1.some((e) => /overview\.rows: 199 rows delivered, smallcapSplit\.rowsExpected\.rows=200/.test(e)), e1.join(' | '));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('(c) rule40 --check: list length must equal smallcapSplit.rowsExpected, a missing one is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w21-rexp-r40-'));
  try {
    const out = path.join(dir, 'rule40');
    fs.mkdirSync(out);
    const huelle = { schema: r40.SCHEMA, generated_at: '2026-12-05T00:00:00.000Z', coverage: null };
    fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ ...huelle, boardStatus: {}, counts: {} }));
    const klein = [{ ticker: 'S', rank: 1, onBoard: true, mcapKlasse: 'small' }];
    const schreibe = (rowsExpected) => fs.writeFileSync(path.join(out, 'overview.json'), JSON.stringify({ ...huelle, rows: [],
      rowsSmallcap: klein, smallcapSplit: { rowsTotal: 0, rowsSmallcapTotal: 1, ...(rowsExpected ? { rowsExpected } : {}) } }));
    const fehler = () => r40.check({ v1Dir: dir, outDir: out }).errors.filter((e) => /rowsExpected/.test(e));
    schreibe({ rows: 0, rowsSmallcap: 1 });
    assert.deepEqual(fehler(), []);
    schreibe({ rows: 0, rowsSmallcap: 2 });
    assert.ok(fehler().some((e) => /rowsExpected\.rowsSmallcap 2 passt nicht zu 1 gelieferten Zeilen/.test(e)), fehler().join(' | '));
    schreibe(null);
    const ohne = fehler();
    assert.equal(ohne.length, 2, 'both lists must be refused without rowsExpected: ' + ohne.join(' | '));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('(a) rule40 writer records rowsExpected from the lists it publishes', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'write-rule40-export.js'), 'utf8');
  assert.ok(/splitKopf\(\{ \.\.\.smallcapTotals, rowsExpected: \{ rows: rows\.length, rowsSmallcap: rowsSmallcap\.length \} \}\)/.test(src),
    'build() must write rowsExpected from rows and rowsSmallcap');
});

fs.rmSync(FIXTURE_DIR, { recursive: true, force: true });
console.log(`\n${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
