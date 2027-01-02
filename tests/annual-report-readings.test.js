'use strict';
// tests/annual-report-readings.test.js: the board of a firm from two readings of its annual report (W17 step 5c, shadow).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const file = require('../configs/annual-report-readings.json');
const { EXCLUSIONS, boardOfReading, resultOf, parseReadings, indexReadings, forAdmissionGate } = require('../lib/annual-report-readings.js');

// Invented readings, no real firm.
const say = (main, rows = [], more = {}) => ({ reader: 'a', main, sure: 80, basis: rows.length ? 'product' : 'description', rows, passage: 'we sell things', why: '', ...more });
const both = (x, y) => resultOf([x, { ...y, reader: 'b' }]);
const why = (r, twice) => { const x = boardOfReading(r, twice); assert.equal(x.board ?? x.exclusion, null); return x.why; };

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
  for (const rest of [[['Other', 0.2, 'none']], []]) assert.equal(why(say('energy', [['Oil', 0.5, 'energy'], ['Power', 0.3, 'utilities'], ...rest])), 'unplaced-revenue-could-change-it', 'a rest as large as the lead could make a tie');
  assert.equal(boardOfReading(say('energy', [['Oil', 0.501, 'energy'], ['Power', 0.3, 'utilities'], ['Other', 0.199, 'none']])).board, 'energy', 'just below the lead');
  assert.equal(why(say('energy', [], { sure: 59 })), 'reader-below-60-percent');
  assert.equal(boardOfReading(say('energy', [], { sure: 60 })).board, 'energy');
  assert.equal(why(say('unclear')), 'reader-open');
  // The limits themselves, on both sides, and the sums they are taken from.
  assert.equal(boardOfReading(say('energy', [['Oil', 0.555, 'energy'], ['Power', 0.445, 'utilities']])).board, 'energy', '11 points');
  assert.equal(why(say('energy', [['Oil', 0.547, 'energy'], ['Power', 0.453, 'utilities']])), 'lead-below-10-points', '9.4 points');
  assert.equal(boardOfReading(say('energy', [['Oil', 0.55, 'energy'], ['Power', 0.45, 'utilities']])).board, 'energy', 'exactly 10 points');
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
  // Review round 2 (invented): the rest can be a further exclusion and carry all of them past the board.
  const fees = (rest) => say('financials', [['Fees', 0.45, 'financials'], ['Network access', 0.2, 'telecom'], ['Net interest', 0.15, 'bank'], ['Unclassified', 0.2, rest]]);
  assert.equal(why(fees('none')), 'unplaced-revenue-could-change-it');
  assert.equal(why(fees('telecom')), 'exclusions-together-larger');
  assert.equal(boardOfReading(fees('financials')).board, 'financials');
});

test('interest has to be more than all other income together, not only more than the next row', () => {
  const rows = (a, b, c) => [['Net interest', a, 'bank'], ['Fees', b, 'financials'], ['Other income', c, 'industrials']];
  assert.equal(why(say('bank', rows(0.45, 0.3, 0.25))), 'interest-not-above-all-other-income');
  assert.equal(why(say('bank', rows(0.54, 0.26, 0.2))), 'interest-not-above-all-other-income', 'a lead of 8 points');
  assert.equal(boardOfReading(say('bank', rows(0.55, 0.25, 0.2))).exclusion, 'bank');
  assert.equal(why(say('lender', [['Net interest', 0.5, 'lender'], ['Fees', 0.1, 'financials']])), 'interest-not-above-all-other-income', 'revenue that no row names counts as other income');
  assert.equal(why(say('lender', [['Net interest', 0.6, 'lender'], ['Fees', 0.1, 'financials'], ['Else', 0.6, 'none']])), 'interest-not-above-all-other-income');
  assert.equal(boardOfReading(say('insurer', [['Premiums', 0.45, 'insurer'], ['Fees', 0.3, 'financials'], ['Other income', 0.25, 'industrials']])).exclusion, 'insurer', 'premiums only have to be the largest');
});

test('the same revenue printed a second time by "Product" and "Service" is no open revenue where somebody has checked it', () => {
  // Amazon 2025, as both readers wrote it down.
  const amazon = [['Service', 0.587, 'none'], ['Product', 0.413, 'none'], ['Online Stores', 0.376, 'consumer-discretionary'], ['Third-Party Seller Services', 0.24, 'consumer-discretionary'], ['Amazon Web Services', 0.18, 'it-services'],
    ['Advertising', 0.096, 'software-comm-services'], ['Subscription Services', 0.069, 'consumer-discretionary'], ['Physical Stores', 0.031, 'consumer-discretionary'], ['Other Services', 0.008, 'none']];
  assert.equal(boardOfReading(say('consumer-discretionary', amazon), true).board, 'consumer-discretionary');
  assert.equal(why(say('consumer-discretionary', amazon)), 'unplaced-revenue-could-change-it', 'the sums alone prove nothing');
  assert.equal(why(say('energy', [['Oil total', 0.35, 'energy'], ['Oil subset', 0.3, 'energy'], ['Power', 0.35, 'utilities'], ['Unclassified sales', 1, 'none']])), 'unplaced-revenue-could-change-it', 'parts that add up to the whole by chance (review round 1)');
  assert.ok(Object.keys(file.secondSplits).every((cik) => indexReadings(file).get(cik).state === 'agreed'), 'an entry that changes nothing has no place in the file');
  const rest = [['Product', 0.6, 'none'], ['Service', 0.4, 'none']], oil = (a, b) => [['Oil', a, 'energy'], ['Power', b, 'utilities']];
  assert.equal(why(say('energy', [...oil(0.6, 0.35), ...rest]), true), 'unplaced-revenue-could-change-it', 'the placed rows are not the whole revenue');
  assert.equal(why(say('energy', [...oil(0.7, 0.4), ...rest]), true), 'unplaced-revenue-could-change-it', 'the placed rows overlap themselves');
  assert.equal(why(say('energy', [...oil(0.6, 0.4), ['Service', 0.4, 'none']]), true), 'unplaced-revenue-could-change-it', 'the second split is not whole');
  assert.equal(why(say('energy', [...oil(0.54, 0.46), ...rest]), true), 'lead-below-10-points', 'the lead is still needed');
  // The limits: 2 % of rounding on either side.
  assert.equal(boardOfReading(say('energy', [...oil(0.6, 0.38), ...rest]), true).board, 'energy');
  assert.equal(why(say('energy', [...oil(0.6, 0.37), ...rest]), true), 'unplaced-revenue-could-change-it');
  assert.equal(boardOfReading(say('energy', [...oil(0.62, 0.4), ['Product', 0.98, 'none']]), true).board, 'energy');
  assert.equal(why(say('energy', [...oil(0.6, 0.4), ['Product', 0.97, 'none']]), true), 'unplaced-revenue-could-change-it');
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
  assert.deepEqual([results.size, count('agreed'), count('excluded'), count('open')], [1005, 880, 23, 102], 'the numbers of docs/w17/annual-report-readings.md');
  assert.deepEqual(parseReadings(fs.readFileSync(path.join(__dirname, '..', 'configs', 'annual-report-readings.json'), 'utf8')), file, 'no key twice');
  assert.ok(fs.existsSync(path.join(__dirname, '..', file.criteria)));
  for (const [cik, r] of results) assert.equal(r.board !== null, r.state === 'agreed', cik);
  const text = fs.readFileSync(path.join(__dirname, '..', 'docs', 'w17', 'board-criteria.md'), 'utf8').split('## Exclusions')[1].split('\n## ')[0];
  assert.deepEqual(text.split('\n').map((l) => l.match(/^\| ([a-z ]+) \|/)?.[1]).filter(Boolean).map((x) => x.replace(' ', '-')), [...EXCLUSIONS]);
});

test('a checked second split holds for its filing and its rows only', () => {
  const cik = '0001018724', other = (change) => { const f = { ...file, objections: {}, firms: { [cik]: structuredClone(file.firms[cik]) }, secondSplits: { [cik]: { ...file.secondSplits[cik] } } }; change(f.firms[cik], f.secondSplits[cik]); return () => indexReadings(f); };
  assert.doesNotThrow(other(() => {}));
  for (const change of [(f) => { f.readers[0].rows[2][1] = 0.377; }, (f) => { f.readers[1].rows[2][2] = 'energy'; }, (f) => { f.readers[1].rows.pop(); }, (f, split) => { delete split.rows; }]) assert.throws(other(change), /checked with another filing or other rows/);
  assert.throws(other((f) => { f.url = f.url.replace(f.accn.replace(/-/g, ''), '000101872426999999'); f.accn = '0001018724-26-999999'; }), /checked with another filing or other rows/);
});

test('a key that stands twice is refused wherever it stands and however it is written', () => {
  for (const bad of ['{"a":1,"a":2}', '{"firms":{"0000001800":{"name":"x"},\n  "0000001800": {"name":"y"}}}', '{"a":[{"b":1,"\\u0062":2}]}', '{"a":{"x":"}"},"a":1}']) assert.throws(() => parseReadings(bad), /stands twice/, bad);
  for (const good of ['{"a":{"b":1},"c":{"b":1}}', '[{"a":1},{"a":2}]', '{"a":"a","b":"a\\":","c":["a","a"]}']) assert.deepEqual(parseReadings(good), JSON.parse(good));
});

test('a broken entry is refused, never read as a board', () => {
  const cik = '0000001800', other = '0000002488';
  const broken = (change) => { const f = { ...file, objections: {}, secondSplits: {}, firms: { [cik]: structuredClone(file.firms[cik]) } }; change(f.firms[cik], f); return () => indexReadings(f); };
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
  for (const part of ['objections', 'secondSplits']) refused(new RegExp(part), (f, all) => { all[part] = { [other]: 'no such firm' }; }, (f, all) => { all[part] = { [cik]: part === 'secondSplits' ? { rows: 'x', why: ' ' } : ' ' }; }, (f, all) => { delete all[part]; });
});

test('an objection takes a board away and never gives one', () => {
  const cik = '0001024478'; // Rockwell; Casey's, the first case, has no board from its readers any more since 25.12.2026
  assert.ok(file.objections[cik]);
  assert.equal(resultOf(file.firms[cik].readers).board, 'industrials');
  assert.deepEqual(indexReadings(file).get(cik), { board: null, state: 'open', reason: 'objection' });
});

test('the admission gate gets the computed board, not the word of the reader', () => {
  const gate = forAdmissionGate(file), results = indexReadings(file);
  assert.equal(Object.keys(gate).length, results.size, 'a firm left out would look unread, and its industry code could decide alone');
  for (const cik of Object.keys(file.objections)) assert.deepEqual(gate[cik].readers.map((r) => [r.board, r.exclusion]), [[null, undefined], [null, undefined]], cik);
  for (const [cik, g] of Object.entries(gate)) {
    const boards = new Set(g.readers.map((r) => r.board)), r = results.get(cik);
    assert.equal(r.state === 'agreed', boards.size === 1 && !boards.has(null), cik);
    if (r.state === 'open') assert.ok(g.readers.every((x) => x.exclusion === undefined) && (r.reason === 'readers-differ' || g.readers.every((x) => x.board === null)), cik + ': an open reading is no finding');
    if (r.state === 'excluded') assert.deepEqual([g.openExclusion, ...g.readers.map((x) => x.exclusion)], [r.reason, r.reason, r.reason], cik);
    if (r.state === 'agreed') assert.equal(g.openExclusion, null, cik);
    assert.ok(g.readers.every((x) => x.accn === file.firms[cik].accn && x.passage), cik);
  }
});

test('an exclusion that only one reader saw is an open question for the gate (Schwab, Sharplink)', () => {
  const gate = forAdmissionGate(file), indexed = indexReadings(file), one = Object.entries(gate).filter(([, g]) => g.openExclusion && !g.readers.some((r) => r.exclusion)).map(([cik]) => file.firms[cik].name);
  assert.ok(one.some((n) => /SCHWAB/i.test(n)) && one.some((n) => /Sharplink/i.test(n)), one.join(', '));
  // Named by a reader whose rows or certainty do not carry it: still a question, not settled (review round 2).
  assert.deepEqual([gate['0001126328'].openExclusion, gate['0001280784'].openExclusion], ['insurer', 'lender'], 'Principal Financial, Hercules Capital');
  for (const [cik, g] of Object.entries(gate)) assert.equal(g.openExclusion !== null, indexed.get(cik).state !== 'agreed' && file.firms[cik].readers.some((r) => EXCLUSIONS.includes(r.main)), cik);
});

test('nothing in scoring, export or the scripts reads it, except the step that hands it to the admission gate of the daily store', () => {
  const root = path.join(__dirname, '..'), walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name]));
  const hits = ['src', 'lib', 'scripts', 'methods'].filter((d) => fs.existsSync(path.join(root, d))).flatMap(walk)
    .filter((f) => /\.(js|py)$/.test(f) && !['lib/annual-report-readings.js', 'scripts/annual-report-readings-input.js', 'scripts/official-store-build.js'].includes(f) && /annual-report-readings/.test(fs.readFileSync(path.join(root, f), 'utf8')));
  assert.deepEqual(hits, []);
});
