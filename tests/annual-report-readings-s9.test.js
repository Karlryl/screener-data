'use strict';
// tests/annual-report-readings-s9.test.js: the readings of the US firms that stood on no board (docs/w17/s9-ohne-board.md) keep the rules of the first file.
const assert = require('node:assert/strict'), { test } = require('node:test');
const { indexReadings, forAdmissionGate } = require('../lib/annual-report-readings.js');
const file = require('../configs/annual-report-readings-s9.json'), first = require('../configs/annual-report-readings.json');

test('every entry passes the checks of the first file, and none is in both files', () => {
  const results = indexReadings(file);
  assert.equal(results.size, 49);
  assert.deepEqual([file.schema, file.criteria], [first.schema, first.criteria]);
  assert.deepEqual([...results.keys()].filter((cik) => Object.hasOwn(first.firms, cik)), []);
});

test('the firms that come in have one board from both readers; Trupanion and Exzeo get none', () => {
  const results = indexReadings(file), board = (cik) => results.get(cik).board;
  assert.deepEqual(['0000798354', '0002054696', '0001796022', '0001088856', '0001757715'].map(board), ['financials', 'software-comm-services', 'financials', 'health-care', 'consumer-discretionary']);
  assert.deepEqual([results.get('0001371285')?.reason, board('0001873951')], ['insurer', null]);
  assert.equal(forAdmissionGate(file)['0000798354'].readers.length, 2);
});
