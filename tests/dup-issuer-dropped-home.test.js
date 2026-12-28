'use strict';
/**
 * A home listing whose market cap is rejected never reaches the written board. Builder and validator
 * must then agree that the second listing keeps the issuer's rank, otherwise the firm has none.
 *
 * Own file on purpose: tests/dup-issuer-rank.test.js makes the GLXY market-cap case inert, here it must
 * fire (GLXY has a case and no snapshot, so the mapper drops the row).
 *
 * Usage: node tests/dup-issuer-dropped-home.test.js (Exit 0/1)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const emptyStore = fs.mkdtempSync(path.join(os.tmpdir(), 'dropped-home-'));
after(() => fs.rmSync(emptyStore, { recursive: true, force: true }));
// Hermetic: a real GLXY snapshot in the clone must not decide this test.
process.env.FINDASH_SNAPSHOTS_DIR = emptyStore;
process.env.FINDASH_SMALLCAP_SNAPSHOTS_DIR = emptyStore;
const file = require.resolve('../scripts/write-findash-export.js');
const writer = new (require('node:module').Module)(file, module);
writer.filename = file; writer.paths = module.paths;
writer._compile(fs.readFileSync(file, 'utf8') + '\nmodule.exports.testBuilders = { buildQualityBoard, buildSmallcapBoard };', file);
const wfe = writer.exports;

const row = (ticker, score, track = 'profitable') => ({
  ticker, name: ticker + ' Ltd.', score, track, lamps: [], coverageAxes: '7/7',
  overview: { kind: 'gp', value: 0.2, companion: 50 }, formulaId: 'financials',
  country: 'United States', region: 'North America', sector: 'Financial Services',
  marketCap: 1e10, phase: 'established', mcapBand: 'large', mcapKlasse: 'large', ipoRecency: 'mature',
  profitTier: 'langfristig-profitabel', ipoYear: 1999, cohortN: 90, cohortFallback: false,
});
const ranks = (list) => list.map((r) => [r.ticker, r.rank, r.rankGrund]);
const errorsOf = (out, opts = {}) => { const errors = []; wfe.validateFile(out, 'financials', errors, opts); return errors; };
const quiet = (fn) => { const error = console.error; console.error = () => {}; try { return fn(); } finally { console.error = error; } };
const EXPECTED = [['A', 1, null], ['0P0.DE', 2, null], ['B', 3, null]];
const boards = {
  'other track': { profitable: [row('A', 90), row('0P0.DE', 80), row('B', 70)], unprofitable: [row('GLXY', 60, 'unprofitable'), row('C', 50, 'unprofitable')] },
  'same track': { profitable: [row('A', 90), row('GLXY', 85), row('0P0.DE', 80), row('B', 70)], unprofitable: [row('C', 50, 'unprofitable')] },
};
const setsOf = (board) => Object.fromEntries(['profitable', 'unprofitable'].map((t) => [t, new Set(board[t].map((r) => r.ticker))]));

for (const [where, board] of Object.entries(boards)) {
  test(`full board, dropped home on the ${where}: the second listing ranks and the file validates`, () => {
    const out = quiet(() => wfe.buildBoard('financials', null, { sourceBoard: board, rangOpts: { warn: false } }));
    assert.ok(![...out.profitable, ...out.unprofitable].some((r) => r.ticker === 'GLXY'), 'GLXY must be dropped, else this test proves nothing');
    assert.deepEqual(ranks(out.profitable), EXPECTED);
    assert.deepEqual(errorsOf(out), []);
  });

  test(`short list, dropped home on the ${where}: the supplied cohort does not count it`, () => {
    const short = { profitable: board.profitable.filter((r) => r.ticker !== 'GLXY'), unprofitable: [] };
    const out = quiet(() => wfe.buildBoard('financials', null, { sourceBoard: short, rankings: setsOf(board), rangOpts: { warn: false } }));
    assert.deepEqual(ranks(out.profitable), EXPECTED);
    const written = quiet(() => wfe.buildBoard('financials', null, { sourceBoard: board, rangOpts: { warn: false } }));
    assert.deepEqual(errorsOf(out, { rankings: setsOf(written) }), [], 'checked against the written full board, as --check does');
  });

  for (const [prefix, build] of [['quality', 'buildQualityBoard'], ['smallcap', 'buildSmallcapBoard']]) {
    test(`${prefix} board, dropped home on the ${where}: the second listing ranks and the file validates`, () => {
      const name = `${prefix}-financials.json`;
      fs.writeFileSync(path.join(emptyStore, name), JSON.stringify(board));
      const out = quiet(() => wfe.testBuilders[build](name, null, emptyStore));
      assert.ok(![...out.profitable, ...out.unprofitable].some((r) => r.ticker === 'GLXY'), 'GLXY must be dropped, else this test proves nothing');
      assert.deepEqual(ranks(out.profitable), EXPECTED);
      assert.deepEqual(errorsOf(out, { forceDiagnostic: true }), []);
    });
  }
}
