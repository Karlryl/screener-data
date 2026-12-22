'use strict';
// tests/annual-report-readings.test.js: the board of a firm from two readings of its annual report (W17 step 5c, shadow).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const file = require('../configs/annual-report-readings.json');
const { EXCLUSIONS, boardOfReading, resultOf, indexReadings } = require('../lib/annual-report-readings.js');

// Invented readings, no real firm.
const say = (main, rows = [], more = {}) => ({ reader: 'a', main, sure: 80, basis: rows.length ? 'product' : 'description', rows, passage: 'we sell things', why: '', ...more });
const both = (x, y) => resultOf([x, { ...y, reader: 'b' }]);
const why = (r) => { const x = boardOfReading(r); assert.equal(x.board ?? x.exclusion, null); return x.why; };

test('the rows decide, not the word of the reader', () => {
  assert.deepEqual(boardOfReading(say('energy', [['Oil', 0.7, 'energy'], ['Power', 0.3, 'utilities']])), { board: 'energy', exclusion: null, why: 'rows' });
  assert.equal(why(say('utilities', [['Oil', 0.7, 'energy'], ['Power', 0.3, 'utilities']])), 'rows-and-reader-differ');
  assert.equal(boardOfReading(say('energy', [['Oil', 0.45, 'energy'], ['Power', 0.3, 'utilities'], ['Steel', 0.25, 'materials']])).why, 'plurality');
  assert.equal(why(say('energy', [['Europe', 1, 'none']])), 'no-row-placed');
});

test('a small lead, unplaced revenue that could turn it, and an unsure reader leave the firm open', () => {
  assert.equal(why(say('energy', [['Oil', 0.54, 'energy'], ['Power', 0.46, 'utilities']])), 'lead-below-10-points');
  assert.equal(boardOfReading(say('energy', [['Oil', 0.56, 'energy'], ['Power', 0.44, 'utilities']])).board, 'energy');
  assert.equal(why(say('energy', [['Oil', 0.45, 'energy'], ['Power', 0.25, 'utilities'], ['Other', 0.3, 'none']])), 'unplaced-revenue-could-change-it');
  assert.equal(why(say('energy', [['Oil', 0.45, 'energy'], ['Power', 0.25, 'utilities']])), 'unplaced-revenue-could-change-it', 'rows that do not add up');
  assert.equal(boardOfReading(say('energy', [['Oil', 0.5, 'energy'], ['Power', 0.3, 'utilities'], ['Other', 0.2, 'none']])).board, 'energy', 'exactly the lead');
  assert.equal(why(say('energy', [], { sure: 59 })), 'reader-below-60-percent');
  assert.equal(boardOfReading(say('energy', [], { sure: 60 })).board, 'energy');
  assert.equal(why(say('unclear')), 'reader-open');
});

test('only two readings that agree give a board', () => {
  assert.deepEqual(both(say('energy'), say('energy')), { board: 'energy', state: 'agreed', reason: 'both-readers' });
  assert.deepEqual(both(say('energy'), say('utilities')), { board: null, state: 'open', reason: 'readers-differ' });
  assert.deepEqual(both(say('energy'), say('unclear')), { board: null, state: 'open', reason: 'reader-open' });
  assert.deepEqual(both(say('bank'), say('bank')), { board: null, state: 'excluded', reason: 'bank' });
  assert.deepEqual(both(say('bank'), say('lender')), { board: null, state: 'open', reason: 'readers-differ' });
  assert.deepEqual(both(say('bank'), say('financials')), { board: null, state: 'open', reason: 'readers-differ' });
  assert.throws(() => resultOf([say('energy'), say('energy')]), /two different readers/);
  assert.throws(() => resultOf([say('energy')]), /two different readers/);
});

test('the file passes its own checks, its criteria exist and every firm has a link and two quotes', () => {
  const results = indexReadings(file);
  assert.equal(results.size, Object.keys(file.firms).length);
  assert.ok(results.size > 900);
  assert.ok(fs.existsSync(path.join(__dirname, '..', file.criteria)));
  for (const [cik, r] of results) assert.equal(r.board !== null, r.state === 'agreed', cik);
  const text = fs.readFileSync(path.join(__dirname, '..', 'docs', 'w17', 'board-criteria.md'), 'utf8').split('## Exclusions')[1].split('\n## ')[0];
  assert.deepEqual(text.split('\n').map((l) => l.match(/^\| ([a-z ]+) \|/)?.[1]).filter(Boolean).map((x) => x.replace(' ', '-')), [...EXCLUSIONS]);
});

test('a broken entry is refused, never read as a board', () => {
  const [cik] = Object.keys(file.firms), broken = (change) => { const f = { ...file, firms: { [cik]: structuredClone(file.firms[cik]) } }; change(f.firms[cik], f); return () => indexReadings(f); };
  assert.doesNotThrow(broken(() => {}));
  assert.throws(broken((f) => { f.url = 'https://example.org/x.htm'; }), /link and filing/);
  assert.throws(broken((f) => { f.accn = '0000000000-26-000001'; }), /link and filing/);
  assert.throws(broken((f) => { f.form = '10-Q'; }), /form or period/);
  assert.throws(broken((f) => { f.period = ''; }), /form or period/);
  assert.throws(broken((f) => { f.readers.pop(); }), /two different readers/);
  assert.throws(broken((f) => { f.readers[1].reader = f.readers[0].reader; }), /two different readers/);
  assert.throws(broken((f) => { f.readers[0].passage = ''; }), /reader or passage/);
  assert.throws(broken((f) => { f.readers[0].main = 'oil'; }), /answer oil/);
  assert.throws(broken((f) => { delete f.readers[0].sure; }), /answer/);
  assert.throws(broken((f) => { Object.assign(f.readers[0], { basis: 'product', rows: [] }); }), /basis and rows/);
  assert.throws(broken((f) => { Object.assign(f.readers[0], { basis: 'product', rows: [['Oil', null, 'energy']] }); }), /row Oil/);
  assert.throws(broken((f) => { Object.assign(f.readers[0], { basis: 'product', rows: [['Oil', 1, 'oil']] }); }), /row Oil/);
  assert.throws(broken((f, all) => { all.firms = { 16058: f }; }), /ten digit/);
  assert.throws(broken((f, all) => { all.schema = 'x'; }), /schema/);
});

test('nothing in scoring, export or the scripts reads it', () => {
  const root = path.join(__dirname, '..'), walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name]));
  const hits = ['src', 'lib', 'scripts', 'methods'].filter((d) => fs.existsSync(path.join(root, d))).flatMap(walk)
    .filter((f) => /\.(js|py)$/.test(f) && f !== 'lib/annual-report-readings.js' && /annual-report-readings/.test(fs.readFileSync(path.join(root, f), 'utf8')));
  assert.deepEqual(hits, []);
});
