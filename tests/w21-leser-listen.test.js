'use strict';
/** W21 activation point 6: readers of the published boards must also see the small-cap lists of a split export. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('../scripts/tageslauf-erwartungen.js');
const { readPages } = require('../scripts/qualitaetsmesser-ziehen.js');
const { boardUniverse } = require('../scripts/backfill-prices-max.js');
const { buildNameMap } = require('../scripts/build-findash-name-map.js');
const { buildReport } = require('../scripts/mcap-classes-shadow-report.js');
const { compareExports } = require('../scripts/check-export-additive.js');
const { ROW_FIELDS } = require('../lib/export-provenance.js');
const { readGeneration } = require('../scripts/non-operating-shadow-report.js');

const DAY = '2026-12-19', AT = DAY + 'T08:00:00.000Z';
const row = (ticker, rank, extra = {}) => ({ ticker, name: ticker + ' AG', rank, rankGrund: null, score: 50, track: 'profitable', ...extra });

/** Split export with one company per list; returns the gh-pages root and its v1 directory. */
function tree(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w21-leser-')), v1 = path.join(root, 'outputs', 'findash-export', 'v1');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (rel, data) => { const f = path.join(root, 'outputs', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(data)); };
  const flat = { schema: 'findash-export/v1', generated_at: AT, smallcapSplit: {}, rows: [row('BIG', 1)], rowsSmallcap: [row('TINY', 1)] };
  write('findash-export/v1/index.json', { schema: 'findash-export/v1', generated_at: AT, branches: ['energy'] });
  write('findash-export/v1/energy.json', { schema: 'findash-export/v1', branch: 'energy', generated_at: AT, smallcapSplit: {}, profitable: [row('BIG', 1)], unprofitable: [],
    profitableSmallcap: [row('TINY', 1)], unprofitableSmallcap: [row('LOSS', 1, { track: 'unprofitable' })] });
  write('findash-export/v1/overview.json', flat);
  write('findash-export/v1/rule40/overview.json', flat);
  write('findash-export/v1/full/energy.json', { schema: 'findash-export/v1', generated_at: AT, profitable: [], unprofitable: [] });
  write('findash-export/v1/filter/universum.json', { rows: [] });
  for (const dir of ['quality', 'smallcap']) fs.mkdirSync(path.join(v1, dir));
  write('hypergrowth/energy.json', {});
  return { root, v1 };
}

test('expectations: a small cap is found, "absent" does not pass because it moved lists', async t => {
  const { root, v1 } = tree(t);
  const e = fields => ({ pr: 188, gueltigAb: DAY, grund: 'Test.', ...fields });
  fs.writeFileSync(path.join(root, 'e.json'), JSON.stringify([
    e({ id: 'a', board: 'rule40/overview', ticker: 'TINY', op: 'absent' }),
    e({ id: 'b', board: 'energy', ticker: 'LOSS', op: 'present' }),
    e({ id: 'c', board: 'energy', ticker: 'TINY', feld: 'rank', op: 'eq', wert: 1 }),
  ]));
  const r = await run({ exportBase: v1, erwartungen: path.join(root, 'e.json') });
  assert.deepEqual(r.report.ergebnisse.map(x => x.urteil), ['nicht erfüllt', 'erfüllt', 'erfüllt'], r.lines.join('\n'));
});

test('quality sample: the Rule of 40 population holds both lists', t => {
  const { root, v1 } = tree(t);
  assert.deepEqual(readPages(root).rule40.map(r => [r.ticker, r.smallcapList]), [['BIG', undefined], ['TINY', true]]);
  const file = path.join(v1, 'rule40', 'overview.json'), { rowsSmallcap, smallcapSplit, ...unsplit } = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify(unsplit));
  assert.deepEqual(readPages(root).rule40, unsplit.rows);
});

test('name map: a company on the small-cap list of the overview needs a name too', () => {
  const overviewBytes = Buffer.from(JSON.stringify({ schema: 'findash-export/v1', rows: [{ ticker: 'BIG' }], rowsSmallcap: [{ ticker: 'TINY' }] }));
  assert.equal(buildNameMap({ overviewBytes, snapshots: [], watchlist: [] }).rowCount, 2);
});

test('share class report: small-cap rows are counted under a track of their own', t => {
  const { root, v1 } = tree(t);
  const report = buildReport(root, v1, {});
  const seen = report.boards.map(b => `${b.board}:${b.track}:${b.population}`);
  for (const want of ['energy.json:profitableSmallcap:1', 'energy.json:unprofitableSmallcap:1', 'overview.json:profitableSmallcap:1', 'rule40/overview.json:profitableSmallcap:1']) assert.ok(seen.includes(want), want + ' missing in ' + seen.join(' '));
});

test('price backfill: small caps stay in the ticker set', t => {
  assert.deepEqual(boardUniverse(tree(t).v1).sort(), ['BIG', 'LOSS', 'TINY']);
});

test('non-operating report: every small-cap list is a ranking sequence of its own', t => {
  const { root } = tree(t);
  const lists = JSON.stringify(readGeneration(path.join(root, 'outputs')));
  for (const key of ['profitableSmallcap', 'unprofitableSmallcap', 'rowsSmallcap']) assert.ok(lists.includes(`"${key}"`), key);
});

test('additive compare: an approved annotation is allowed on a small-cap row, a changed value is not', t => {
  const a = tree(t), b = tree(t);
  const edit = (rel, fn) => { const f = path.join(b.v1, rel), d = JSON.parse(fs.readFileSync(f, 'utf8')); fn(d); fs.writeFileSync(f, JSON.stringify(d)); };
  const [field] = ROW_FIELDS;
  edit('energy.json', d => { d.profitableSmallcap[0][field] = {}; });
  edit('rule40/overview.json', d => { d.rowsSmallcap[0][field] = {}; });
  assert.equal(compareExports(a.v1, b.v1, () => {}).differences, 0);
  edit('energy.json', d => { d.profitableSmallcap[0].score = 51; });
  assert.equal(compareExports(a.v1, b.v1, () => {}).differences, 1);
});
