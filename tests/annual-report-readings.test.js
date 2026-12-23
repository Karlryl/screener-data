'use strict';
// tests/annual-report-readings.test.js: the board of a firm from two readings of its annual report (W17 step 5c, shadow).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const file = require('../configs/annual-report-readings.json');
const { EXCLUSIONS, boardOfReading, resultOf, indexReadings, forAdmissionGate } = require('../lib/annual-report-readings.js');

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
  // The limits themselves, on both sides, and the sums they are taken from.
  assert.equal(boardOfReading(say('energy', [['Oil', 0.555, 'energy'], ['Power', 0.445, 'utilities']])).board, 'energy', '11 points');
  assert.equal(why(say('energy', [['Oil', 0.547, 'energy'], ['Power', 0.453, 'utilities']])), 'lead-below-10-points', '9.4 points');
  assert.equal(boardOfReading(say('energy', [['Oil', 0.5, 'energy'], ['Power', 0.4, 'utilities'], ['Other', 0.1, 'none']])).board, 'energy', 'exactly 10 points');
  assert.equal(why(say('energy', [['Oil', 0.3, 'energy'], ['Power', 0.22, 'utilities']])), 'lead-below-10-points', 'points of the whole revenue');
  assert.equal(why(say('energy', [['Oil', 0.6, 'energy'], ['Power', 0.3, 'utilities'], ['Other', 0.35, 'none'], ['Between segments', -0.3, 'none']])), 'unplaced-revenue-could-change-it', 'an elimination hides no unplaced revenue');
});

test('one board alone needs the larger part of the revenue too', () => {
  assert.equal(why(say('energy', [['Oil', 0.46, 'energy'], ['Europe', 0.54, 'none']])), 'unplaced-revenue-could-change-it');
  assert.equal(why(say('energy', [['Oil', 0.46, 'energy']])), 'unplaced-revenue-could-change-it');
  assert.equal(why(say('insurer', [['Premiums', 0.43, 'insurer']])), 'unplaced-revenue-could-change-it');
  assert.equal(boardOfReading(say('energy', [['Oil', 0.54, 'energy']])).board, 'energy');
  for (const share of [0.05, 0, -0.3]) assert.equal(why(say('energy', [['Oil', share, 'energy']])), 'lead-below-10-points');
});

test('rows that overlap, or exclusions that are larger together, give no board', () => {
  assert.equal(why(say('energy', [['Products', 0.5, 'energy'], ['Oil', 0.5, 'energy'], ['Power', 0.5, 'utilities']])), 'rows-overlap');
  assert.equal(boardOfReading(say('energy', [['Oil', 0.9, 'energy'], ['Gas', 0.3, 'energy']])).board, 'energy', 'one board on every row');
  assert.equal(boardOfReading(say('energy', [['Oil', 0.56, 'energy'], ['Power', 0.455, 'utilities']])).board, 'energy', 'rounding is no overlap');
  assert.equal(why(say('financials', [['Interest', 0.3, 'bank'], ['Loans', 0.3, 'lender'], ['Fees', 0.4, 'financials']])), 'exclusions-together-larger');
});

test('the same revenue printed a second time by "Product" and "Service" is no open revenue', () => {
  // Amazon 2025, as both readers wrote it down.
  const amazon = [['Service', 0.587, 'none'], ['Product', 0.413, 'none'], ['Online Stores', 0.376, 'consumer-discretionary'], ['Third-Party Seller Services', 0.24, 'consumer-discretionary'], ['Amazon Web Services', 0.18, 'it-services'],
    ['Advertising', 0.096, 'software-comm-services'], ['Subscription Services', 0.069, 'consumer-discretionary'], ['Physical Stores', 0.031, 'consumer-discretionary'], ['Other Services', 0.008, 'none']];
  assert.equal(boardOfReading(say('consumer-discretionary', amazon)).board, 'consumer-discretionary');
  const rest = [['Product', 0.6, 'none'], ['Service', 0.4, 'none']], oil = (a, b) => [['Oil', a, 'energy'], ['Power', b, 'utilities']];
  assert.equal(why(say('energy', [...oil(0.6, 0.35), ...rest])), 'unplaced-revenue-could-change-it', 'the placed rows are not the whole revenue');
  assert.equal(why(say('energy', [...oil(0.7, 0.4), ...rest])), 'unplaced-revenue-could-change-it', 'the placed rows overlap themselves');
  assert.equal(why(say('energy', [...oil(0.6, 0.4), ['Service', 0.4, 'none']])), 'unplaced-revenue-could-change-it', 'the second split is not whole');
  assert.equal(why(say('energy', [...oil(0.54, 0.46), ...rest])), 'lead-below-10-points', 'the lead is still needed');
  // The limits: 2 % of rounding on either side.
  assert.equal(boardOfReading(say('energy', [...oil(0.6, 0.38), ...rest])).board, 'energy');
  assert.equal(why(say('energy', [...oil(0.6, 0.37), ...rest])), 'unplaced-revenue-could-change-it');
  assert.equal(boardOfReading(say('energy', [...oil(0.62, 0.4), ['Product', 0.98, 'none']])).board, 'energy');
  assert.equal(why(say('energy', [...oil(0.6, 0.4), ['Product', 0.97, 'none']])), 'unplaced-revenue-could-change-it');
});

test('only two readings that agree give a board', () => {
  assert.deepEqual(both(say('energy'), say('energy')), { board: 'energy', state: 'agreed', reason: 'both-readers' });
  assert.deepEqual(both(say('energy'), say('utilities')), { board: null, state: 'open', reason: 'readers-differ' });
  assert.deepEqual(both(say('energy'), say('unclear')), { board: null, state: 'open', reason: 'reader-open' });
  assert.deepEqual(both(say('bank'), say('bank')), { board: null, state: 'excluded', reason: 'bank' });
  assert.deepEqual(both(say('bank'), say('lender')), { board: null, state: 'open', reason: 'readers-differ' });
  assert.deepEqual(both(say('bank'), say('financials')), { board: null, state: 'open', reason: 'readers-differ' });
  const small = [['Oil', 0.45, 'energy'], ['Power', 0.3, 'utilities'], ['Steel', 0.25, 'materials']];
  assert.equal(both(say('energy', small), say('energy')).reason, 'both-readers, plurality');
  assert.throws(() => resultOf([say('energy'), say('energy')]), /two different readers/);
  assert.throws(() => resultOf([say('energy')]), /two different readers/);
});

test('the file passes its own checks, its criteria exist and every firm has a link and two quotes', () => {
  const results = indexReadings(file);
  assert.equal(results.size, Object.keys(file.firms).length);
  const count = (state) => [...results.values()].filter((r) => r.state === state).length;
  assert.deepEqual([results.size, count('agreed'), count('excluded'), count('open')], [947, 812, 21, 114], 'the numbers of docs/w17/annual-report-readings.md');
  // JSON.parse keeps the last of two equal keys without a word.
  const raw = fs.readFileSync(path.join(__dirname, '..', 'configs', 'annual-report-readings.json'), 'utf8').match(/^"\d{10}":\{/gm);
  assert.equal(raw.length, results.size);
  assert.equal(new Set(raw).size, results.size);
  assert.ok(fs.existsSync(path.join(__dirname, '..', file.criteria)));
  for (const [cik, r] of results) assert.equal(r.board !== null, r.state === 'agreed', cik);
  const text = fs.readFileSync(path.join(__dirname, '..', 'docs', 'w17', 'board-criteria.md'), 'utf8').split('## Exclusions')[1].split('\n## ')[0];
  assert.deepEqual(text.split('\n').map((l) => l.match(/^\| ([a-z ]+) \|/)?.[1]).filter(Boolean).map((x) => x.replace(' ', '-')), [...EXCLUSIONS]);
});

test('a broken entry is refused, never read as a board', () => {
  const cik = '0000001800', other = '0000002488';
  const broken = (change) => { const f = { ...file, objections: {}, firms: { [cik]: structuredClone(file.firms[cik]) } }; change(f.firms[cik], f); return () => indexReadings(f); };
  const refused = (part, ...changes) => changes.forEach((c, i) => assert.throws(broken(c), part, String(part) + ' case ' + (i + 1)));
  assert.doesNotThrow(broken(() => {}));
  refused(/link and filing/, (f) => { f.url = 'https://example.org/x.htm'; }, (f) => { f.accn = '0000000000-26-000001'; }, (f) => { f.accn = f.accn.replace(/-/g, ''); },
    (f) => { f.url = f.url.slice(0, f.url.lastIndexOf('/') + 1); }, (f) => { f.url += '/../x'; });
  refused(/form or period/, (f) => { f.form = '10-Q'; }, (f) => { f.period = ''; }, (f) => { f.period = '2025-99-99'; }, (f) => { f.period = '2025-02-30'; }, (f) => { f.period = '2031-12-31'; });
  refused(/no name/, (f) => { delete f.name; }, (f, all) => { all.firms = { 1800: f }; }, (f, all) => { all.firms = { '0000000000': f }; });
  refused(/two different readers/, (f) => { f.readers.pop(); }, (f) => { f.readers.push({ ...f.readers[0], reader: 'c' }); }, (f) => { f.readers[1].reader = f.readers[0].reader; });
  refused(/reader, passage or reason/, (f) => { f.readers[0].passage = ' '; }, (f) => { f.readers[0].passage = 'word '.repeat(31).trim(); }, (f) => { f.readers[1].reader = f.readers[0].reader + ' '; },
    (f) => { delete f.readers[0].reader; }, (f) => { delete f.readers[1].why; });
  refused(/answer/, (f) => { f.readers[0].main = 'oil'; }, (f) => { delete f.readers[0].sure; }, (f) => { f.readers[0].sure = '95'; }, (f) => { f.readers[0].sure = 101; }, (f) => { f.readers[0].sure = -1; });
  const rows = (list, basis = 'product') => (f) => { Object.assign(f.readers[0], { basis, rows: list }); };
  refused(/basis and rows/, rows([]), rows([['Oil', 1, 'energy']], 'description'), rows([['Oil', 1, 'energy']], 'table'), rows(undefined));
  refused(/: row/, rows([['Oil', null, 'energy']]), rows([['Oil', 1, 'oil']]), rows([['', 1, 'energy']]), rows([['Oil', 52, 'energy'], ['Gas', 48, 'energy']]));
  refused(/a row twice/, rows([['Oil', 0.5, 'energy'], ['Oil', 0.5, 'energy']]));
  refused(/copies of the first/, (f) => { f.readers[1] = { ...structuredClone(f.readers[0]), reader: 'b' }; });
  refused(/schema, criteria or reading day/, (f, all) => { all.schema = 'x'; }, (f, all) => { all.criteria = 'docs/none.md'; }, (f, all) => { delete all.readOn; });
  refused(/missing|no firms/, (f, all) => { all.firms = {}; }, (f, all) => { all.firms = []; }, (f, all) => { delete all.objections; });
  refused(/objection/, (f, all) => { all.objections = { [other]: 'no such firm' }; }, (f, all) => { all.objections = { [cik]: ' ' }; });
});

test('an objection takes a board away and never gives one', () => {
  const cik = '0000726958';
  assert.ok(file.objections[cik]);
  assert.equal(resultOf(file.firms[cik].readers).board, 'consumer-staples');
  assert.deepEqual(indexReadings(file).get(cik), { board: null, state: 'open', reason: 'objection' });
});

test('the admission gate gets the computed board, not the word of the reader', () => {
  const gate = forAdmissionGate(file), results = indexReadings(file);
  assert.equal(gate['0000726958'], undefined);
  assert.equal(Object.keys(gate).length, results.size - Object.keys(file.objections).length);
  for (const [cik, g] of Object.entries(gate)) {
    const boards = new Set(g.readers.map((r) => r.board)), r = results.get(cik);
    assert.equal(r.state === 'agreed', boards.size === 1 && !boards.has(null), cik);
    if (r.state === 'excluded') assert.deepEqual([g.openExclusion, ...g.readers.map((x) => x.exclusion)], [r.reason, r.reason, r.reason], cik);
    if (r.state === 'agreed') assert.equal(g.openExclusion, null, cik);
    assert.ok(g.readers.every((x) => x.accn === file.firms[cik].accn && x.passage), cik);
  }
});

test('nothing in scoring, export or the scripts reads it', () => {
  const root = path.join(__dirname, '..'), walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name]));
  const hits = ['src', 'lib', 'scripts', 'methods'].filter((d) => fs.existsSync(path.join(root, d))).flatMap(walk)
    .filter((f) => /\.(js|py)$/.test(f) && f !== 'lib/annual-report-readings.js' && /annual-report-readings/.test(fs.readFileSync(path.join(root, f), 'utf8')));
  assert.deepEqual(hits, []);
});
