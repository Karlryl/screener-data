'use strict';
// tests/annual-report-readings-guard.test.js: nothing that somebody decided about the readings of annual reports gets lost (W17 step 5c).
// Up to 27.12.2026 three states of the file stood side by side. The newest answers had no second splits and only one objection, so Amazon and Cisco
// had no board and four withdrawn boards were back, while every test was green. The lists below are written out on purpose: taken from the file they
// would shrink with it. Who removes an entry for a good reason changes the list here in the same commit.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { indexReadings, parseReadings, resultOf } = require('../lib/annual-report-readings.js');
const read = (name) => parseReadings(fs.readFileSync(path.join(__dirname, '..', 'configs', name), 'utf8'));

const SPLITS = { '0000070866': 'software-comm-services', '0000858877': 'tech-hardware', '0000866291': 'semiconductors', '0001018724': 'consumer-discretionary', '0001398659': 'it-services',
  '0001704715': 'materials', '0001710155': 'consumer-discretionary', '0001767258': 'consumer-discretionary', '0001803696': 'software-comm-services' };
const OBJECTIONS = ['0000726958', '0001024478', '0001037646', '0001078075', '0001403568'];   // Casey's, Rockwell, Mettler-Toledo, NetScout, Ulta
const OBJECTIONS_S9 = ['0001390777', '0001757715'];                                            // BNY, Aterian
const READ_AGAIN = { '0000895421': 'opus-rules-2', '0002023554': 'opus-rules-2' };              // only the reading of 25.12.2026 has them
// The reading of 28.12.2026: 20 boards, one bank (Capital One), and five firms read twice without a board, kept so that nobody reads them a third time.
const READ_28 = { '0000004127': 'semiconductors', '0000010795': 'health-care', '0000055785': 'consumer-staples', '0000064040': 'financials', '0000067347': 'industrials', '0000073124': 'financials',
  '0000089089': 'consumer-discretionary', '0000794170': 'consumer-discretionary', '0000815097': 'consumer-discretionary', '0000818686': 'health-care', '0000927628': 'bank', '0001159152': 'industrials',
  '0001297996': 'real-estate', '0001326801': 'software-comm-services', '0001381197': 'open', '0001423902': 'energy', '0001575965': 'real-estate', '0001632970': 'health-care', '0001651308': 'health-care',
  '0001717115': 'health-care', '0001802768': 'open', '0001811074': 'energy', '0001815442': 'health-care', '0001824920': 'open', '0002012383': 'open', '0002078416': 'open' };
const FIRMS = 1005;

/** What is missing in the file, in words; an empty list when all of it is there. */
function lost(file) {
  const out = [];
  for (const cik of Object.keys(SPLITS)) if (!file.secondSplits?.[cik]) out.push('second split ' + cik);
  for (const cik of OBJECTIONS) if (!file.objections?.[cik]) out.push('objection ' + cik);
  for (const [cik, reader] of Object.entries(READ_AGAIN)) if (!file.firms?.[cik]?.readers.some((r) => r.reader === reader)) out.push('reading ' + cik);
  if (Object.keys(file.firms).length < FIRMS) out.push('only ' + Object.keys(file.firms).length + ' firms');
  const results = indexReadings(file);
  for (const [cik, board] of Object.entries(SPLITS)) if (results.get(cik)?.board !== board || results.get(cik).state !== 'agreed') out.push('board ' + cik);
  for (const [cik, want] of Object.entries(READ_28)) { const r = results.get(cik); if ((r?.board || (r?.state === 'excluded' ? r.reason : r?.state)) !== want) out.push('reading of 28.12. ' + cik); }
  for (const cik of OBJECTIONS) if (results.get(cik)?.reason !== 'objection') out.push('refusal ' + cik);
  return out;
}

test('every second split, objection and newest reading is in the file, and Amazon and Cisco have their board', () => {
  const file = read('annual-report-readings.json'), results = indexReadings(file);
  assert.deepEqual(lost(file), []);
  assert.deepEqual([results.get('0001018724').board, results.get('0000858877').board], ['consumer-discretionary', 'tech-hardware'], 'Amazon, Cisco');
  const s9 = read('annual-report-readings-s9.json'), indexed = indexReadings(s9);
  for (const cik of OBJECTIONS_S9) assert.equal(indexed.get(cik)?.reason, 'objection', cik);
});

test('the guard goes red for each of these losses', () => {
  const file = read('annual-report-readings.json'), broken = (change) => { const f = { ...file, objections: { ...file.objections }, secondSplits: { ...file.secondSplits }, firms: { ...file.firms } }; change(f); return lost(f); };
  for (const cik of Object.keys(SPLITS)) assert.ok(broken((f) => { delete f.secondSplits[cik]; }).includes('second split ' + cik), cik);
  for (const cik of OBJECTIONS) assert.deepEqual(broken((f) => { delete f.objections[cik]; }), ['objection ' + cik, 'refusal ' + cik]);
  for (const cik of ['0001018724', '0000858877']) {
    assert.deepEqual(broken((f) => { delete f.secondSplits[cik]; }), ['second split ' + cik, 'board ' + cik], 'the entry carries the board');
    assert.deepEqual(broken((f) => { const [a, b] = f.firms[cik].readers; f.firms[cik] = { ...f.firms[cik], readers: [a, { ...b, sure: 59 }] }; }), ['board ' + cik], 'the entry stands, the reading no longer agrees');
  }
  assert.deepEqual(broken((f) => { delete f.firms['0002023554']; }), ['reading 0002023554', 'only 1004 firms']);
  assert.equal(Object.keys(READ_28).length, 26);
  for (const cik of Object.keys(READ_28)) assert.deepEqual(broken((f) => { delete f.firms[cik]; }), ['only 1004 firms', 'reading of 28.12. ' + cik]);
});

test('without its objection a firm would have a board again; Casey\'s has none since it was read again', () => {
  const { firms } = read('annual-report-readings.json');
  assert.deepEqual(OBJECTIONS.map((cik) => resultOf(firms[cik].readers).board), [null, 'industrials', 'tech-hardware', 'software-comm-services', 'consumer-staples']);
});
