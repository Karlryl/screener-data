'use strict';
// tests/sec-official-shadow.test.js: the official SEC statements (W17 step 4/4a) are a shadow. Nothing that scores, exports or runs
// daily may load the module or read its store before the visible cut; only the files named here may mention them.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
// The box and the quarters on findash's company page (display only, no board reads them) are the one place where the reader leaves the shadow:
// docs/w17/letzte-meldung.md and docs/w17/firmenreihen.md.
const BOX = ['lib/sec-latest-report.js', 'scripts/sec-latest-report.js', 'tests/sec-latest-report.test.js',
  'lib/sec-quarter-series.js', 'scripts/write-sec-quarter-series.js', 'scripts/sec-quarter-series-seed.js', 'tests/sec-quarter-series.test.js'];
// The list sec-official-view (docs/w17/amtliche-ansicht.md) reads only the published quarters, never the reader: its name is no hit, a call of the reader from it is one.
const OWN = new Set([...BOX, 'lib/sec-official-statements.js', 'lib/sec-single-quarters.js', 'lib/sec-balance-days.js', 'tests/sec-balance-days.test.js', 'lib/sec-xbrl-instance.js', 'lib/sec-registrant-history.js', 'lib/sec-withdrawn-statements.js', 'lib/sec-long-years.js', 'tests/sec-long-years.test.js', 'tests/official-long-series.test.js', 'tests/sec-withdrawn-statements.test.js', 'lib/sec-statement-page.js', 'lib/sec-printed-lines.js', 'tests/sec-printed-lines.test.js', 'lib/sec-twelve-months.js', 'scripts/sec-statement-sets.js', 'tests/sec-statement-sets.test.js', 'scripts/sec-statement-fetch.js', 'tests/sec-statement-page.test.js', 'tests/sec-registrant-history.test.js', 'scripts/sec-official-report.js', 'scripts/sec-instance-fetch.js', 'scripts/sec-official-boards.js',
  'tests/sec-official-statements.test.js', 'tests/sec-single-quarters.test.js', 'tests/sec-official-shadow.test.js', 'tests/sec-official-report.test.js', 'tests/sec-official-boards.test.js', 'tests/sec-xbrl-instance.test.js', 'lib/sec-splits.js', 'tests/sec-splits.test.js',
  'lib/filed-precision.js', 'scripts/filed-precision-report.js', 'tests/filed-precision.test.js',
  // The other shadow parts of W17, each with a guard of its own.
  'lib/official-snapshot.js', 'lib/sec-business-pack.js', 'lib/sec-official-shares.js', 'scripts/official-size-report.js', 'scripts/report-dates-report.js', 'scripts/sec-official-shares-report.js',
  'scripts/sec-share-events-fetch.js', 'scripts/sic-sector-report.js', 'tests/official-size.test.js', 'tests/share-class-rights.test.js', 'tests/sec-official-shares-report.test.js', 'tests/sec-official-shares.test.js',
  'lib/sec-hedge-revenue.js', 'tests/sec-hedge-revenue.test.js', 'tests/sec-cash-sign.test.js', 'tests/sec-cash-scope.test.js', 'lib/sec-quarter-proof.js', 'tests/sec-quarter-proof.test.js', 'tests/sec-total-debt.test.js', 'tests/sec-net-income-us.test.js', 'tests/sec-gaps-us.test.js', 'tests/official-split-chain.test.js', 'tests/sec-calculated-gross-profit.test.js', 'lib/sec-registrant-join.js', 'tests/sec-registrant-join.test.js',
  'lib/sec-cover-own-shares.js', 'tests/share-events-firms.test.js',
  'lib/us-start-list.js', 'tests/us-start-list.test.js',
  'lib/official-cash-balance.js', 'lib/official-sheet.js', 'scripts/official-cash-balance.js', 'tests/official-cash-balance.test.js',
  'lib/official-parts.js', 'lib/official-store-inputs.js', 'scripts/official-store-build.js', 'tests/official-store.test.js', 'tests/official-store-fetch.test.js', 'tests/official-snapshot.test.js']); // the last one only names this test in its own guard
const MARK = /sec-official(?!-view)|sec-registrant|sec-withdrawn|sec-statement-page|sec-printed-lines|sec-line-readings|sec-statement-sets|sec-statement-fetch|sec-single-quarters|sec-balance-days|sec-xbrl-instance|sec-instance-fetch|sec-splits|sec-hedge-revenue|sec-long-years/;
const SKIP = new Set(['node_modules', '.git', 'outputs', 'snapshots', 'docs', 'fixtures', 'board-history', 'methods-history', 'picks-history', 'score-history', 'r40rx-history', 'external-data']);
for (const f of ['lib/sec-stated-accuracy.js', 'tests/sec-stated-accuracy.test.js', 'tests/official-parts.test.js']) OWN.add(f);

/** Every code, workflow and package file under a folder that mentions the shadow and is not one of its own files. */
function mentions(root) {
  const hits = [];
  let read = 0;
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, e.name), rel = path.relative(root, file).split(path.sep).join('/');
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(file); continue; }
      if (!/\.(js|cjs|mjs|ts|tsx|py|ya?ml|ps1|sh)$/.test(e.name) && e.name !== 'package.json') continue;
      read++;
      if (!OWN.has(rel) && MARK.test(fs.readFileSync(file, 'utf8'))) hits.push(rel);
    }
  })(root);
  return { hits, read };
}

test('no scoring, export or daily file loads the shadow module or reads its store', () => {
  const { hits, read } = mentions(ROOT);
  assert.ok(read > 300, 'the scan saw the repository (' + read + ' files)');
  for (const must of ['src/scoring/score.js', 'pull-yahoo.js', '.github/workflows/daily-pull.yml']) assert.ok(fs.existsSync(path.join(ROOT, must)), must);
  assert.deepEqual(hits, []);
});

test('the scan finds a reader when there is one', () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'sec-shadow-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'a.js'), "require('../lib/sec-official-statements.js');\n");
    fs.writeFileSync(path.join(dir, 'src', 'b.js'), 'module.exports = 1;\n');
    assert.deepEqual(mentions(dir).hits, ['src/a.js']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the module itself names no vendor source and loads only the derivation files and the printed-statement check', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'sec-official-statements.js'), 'utf8');
  assert.deepEqual([...src.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]).sort(), ['./sec-balance-days.js', './sec-pit.js', './sec-printed-lines.js', './sec-single-quarters.js', './sec-splits.js', './sec-withdrawn-statements.js']);
  assert.doesNotMatch(src, /yahoo|snapshot/i);
});
