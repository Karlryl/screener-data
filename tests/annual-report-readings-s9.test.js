'use strict';
// tests/annual-report-readings-s9.test.js: the readings of the US firms that stood on no board (docs/w17/s9-ohne-board.md) keep the rules of the first file.
const assert = require('node:assert/strict'), { test } = require('node:test');
const { indexReadings, forAdmissionGate } = require('../lib/annual-report-readings.js');
const file = require('../configs/annual-report-readings-s9.json'), first = require('../configs/annual-report-readings.json');

test('every entry passes the checks of the first file, and none is in both files', () => {
  const results = indexReadings(file);
  assert.equal(results.size, 184);
  assert.deepEqual([file.schema, file.criteria], [first.schema, first.criteria]);
  assert.deepEqual([...results.keys()].filter((cik) => Object.hasOwn(first.firms, cik)), []);
});

test('boards only where both readers agree; Trupanion, Exzeo, the sold business of Aterian and the misread revenue of BNY get none', () => {
  const results = indexReadings(file), of = (cik) => results.get(cik), board = (cik) => of(cik).board;
  // Fiserv, NIQ, StepStone, Corcept, CVR Partners, NGL Energy, Array
  assert.deepEqual(['0000798354', '0002054696', '0001796022', '0001088856', '0001425292', '0001504461', '0000821130'].map(board),
    ['financials', 'software-comm-services', 'financials', 'health-care', 'materials', 'energy', 'real-estate']);
  assert.deepEqual([of('0001371285').reason, board('0001873951'), of('0001757715').reason], ['insurer', null, 'objection']);
  // Bank of New York Mellon: the board is agreed, its revenue is not read as a total yet.
  assert.deepEqual([of('0001390777').reason, board('0001390777')], ['objection', null]);
  assert.equal(forAdmissionGate(file)['0000798354'].readers.length, 2);
});
