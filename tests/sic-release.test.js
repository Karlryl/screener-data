'use strict';
// tests/sic-release.test.js: which SEC industry codes decide a board alone (W17 step 5c, shadow).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const file = require('../configs/sic-code-release.json');
const { BOARDS, indexSicRelease, releaseFor, countRelease } = require('../lib/sic-release.js');
const index = indexSicRelease(file);
const broken = (code, change) => { const c = structuredClone(file); Object.assign(c.codes[code], change); return () => indexSicRelease(c); };

test('the file passes its own checks and its boards are those of the written criteria', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'docs', 'w17', 'board-criteria.md'), 'utf8').split('## Boards')[1].split('## Exclusions')[0];
  const written = text.split('\n').map((l) => l.match(/^\| ([a-z-]+) \|/)?.[1]).filter((n) => n && !/^-+$/.test(n));
  assert.deepEqual([...written].sort(), [...BOARDS].sort());
  assert.ok(index.byCode.size > 300);
});

test('a release without a basis is refused', () => {
  assert.throws(broken('1311', { definitionRead: 'no' }), /without its definition/);
  assert.throws(broken('1311', { board: 'oil' }), /unknown board/);
  assert.throws(broken('3674', { board: 'semiconductors' }), /carries a board/);
  assert.throws(broken('1311', { url: 'https://example.org/1311' }), /official URL/);
  assert.throws(broken('1311', { reason: '' }), /reason/);
});

test('known counterexamples from filings are read', () => {
  for (const c of ['0100', '2320', '2670', '2840', '2844', '3357', '3559', '3570', '3577', '3663', '3679', '3711', '3812', '3823', '3825', '3827', '3829', '3841',
    '4922', '4924', '5200', '6512', '6798', '7340', '7370', '7371', '7374', '7990']) assert.equal(releaseFor(c, index).state, 'read', c);
});

test('only a released code decides; no code and an unlisted code are read', () => {
  assert.deepEqual(releaseFor('1311', index), { sic: '1311', state: 'alone', board: 'energy', why: 'released' });
  assert.equal(releaseFor('100', index).why, 'code-to-be-read'); // the SEC drops the leading zero
  assert.equal(releaseFor('', index).why, 'no-code');
  assert.equal(releaseFor(null, index).why, 'no-code');
  assert.deepEqual(releaseFor('9999', index), { sic: '9999', state: 'read', board: null, why: 'code-not-listed' });
});

test('counts carry both sides', () => {
  const rows = [{ ticker: 'A', cik: '1', sic: '1311' }, { ticker: 'B', cik: '2', sic: '3674' }, { ticker: 'C', cik: '3', sic: '' }];
  assert.deepEqual(countRelease(rows, index), { alone: { listings: 1, firms: 1, codes: 1 }, read: { listings: 2, firms: 2, codes: 1, why: { 'code-to-be-read': 1, 'no-code': 1 } } });
});

test('nothing in scoring, export or the other scripts reads the release', () => {
  const root = path.join(__dirname, '..'), allowed = new Set(['lib/sic-release.js', 'scripts/sic-reading-packs.js', 'lib/annual-report-readings.js',
    'lib/us-start-list.js', 'scripts/us-start-list.js', // the start list of the chain, guarded by tests/us-start-list.test.js
    'lib/official-admission.js', 'scripts/official-admission-report.js', // the admission gate, itself kept out of the chain by tests/official-admission.test.js
    'scripts/official-store-build.js']); // the daily store: off, run by official-store.yml only (tests/official-store.test.js)
  const walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name]));
  const hits = ['src', 'lib', 'scripts', 'methods'].filter((d) => fs.existsSync(path.join(root, d))).flatMap(walk)
    .filter((f) => /\.(js|py)$/.test(f) && !allowed.has(f) && /sic-release|sic-code-release/.test(fs.readFileSync(path.join(root, f), 'utf8')));
  assert.deepEqual(hits, []);
});
