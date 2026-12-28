'use strict';
// W17: the ticker of a firm with two share classes does not change by accident. Two official records of one firm carry the same market
// value; without the table the alphabet decides, and nine firms change their ticker (measured on data day 2026-12-19).
const test = require('node:test'), assert = require('node:assert/strict');
const S = require('../src/scoring/score.js'), { shownClasses, compareShownClass } = require('../lib/share-class-shown.js'), { isOfficialRecord, STAMP } = require('../lib/official-record.js');
const table = require('../configs/share-class-shown.json');
const NINE = [['MOG-B', 'MOG-A'], ['RUSHB', 'RUSHA'], ['BELFB', 'BELFA'], ['BH-A', 'BH'], ['UAA', 'UA'], ['MKC-V', 'MKC'], ['TAP-A', 'TAP'], ['FWONK', 'FWONA'], ['ZG', 'Z']];
const leg = (ticker, change) => {
  const s = { officialRecord: STAMP, identifier: { value: ticker }, meta: { ticker, name: 'Two Class Inc', country: 'United States', exchange: 'NYQ', tradingCurrency: 'USD' }, marketCap: { value: 9e9 } };
  if (change) change(s);
  return { ticker, snapshot: s };
};
const vendor = (s) => { delete s.officialRecord; };

test('the nine firms keep the ticker of today, in either order', () => {
  assert.ok(isOfficialRecord(leg('X').snapshot), 'the made-up record carries the stamp');
  for (const [today, other] of NINE) {
    assert.deepEqual(S.issuerDedupDecision(leg(today), leg(other)), { key: 'gezeigteKlasse', d: -1 }, today);
    assert.equal(S.issuerDedupDecision(leg(other), leg(today)).d, 1, today);
  }
});
test('a firm outside the table, and two firms of the table, go by the old keys', () => {
  assert.equal(S.issuerDedupDecision(leg('AAA'), leg('AAB')).key, 'marketCap');
  assert.equal(compareShownClass('MOG-B', 'UA'), 0);
});
test('a market value still comes before a mere bound, and a record of today never reads the table', () => {
  const bound = (s) => { s.marketCapLowerBound = { value: 1e9, currency: 'USD' }; s.marketCap = { value: null }; };
  assert.equal(S.issuerDedupDecision(leg('MOG-B', bound), leg('MOG-A')).key, 'nurMindestwert');
  const [a, b] = [leg('MOG-B', vendor), leg('MOG-A', vendor)];
  assert.ok(!isOfficialRecord(a.snapshot)); assert.equal(S.issuerDedupDecision(a, b).key, 'marketCap');
});
test('the table: every class once, and a malformed one stops', () => {
  assert.ok(Object.keys(table.firms).length >= 30);
  for (const [today, other] of NINE) assert.ok(Object.values(table.firms).some((f) => f.shown === today && f.others.includes(other)), today);
  assert.throws(() => shownClasses({}), /no firms/);
  assert.throws(() => shownClasses({ firms: { '0000000001': { shown: 'A', others: [] } } }), /needs a CIK/);
  assert.throws(() => shownClasses({ firms: { '0000000001': { shown: 'A', others: ['B'] }, '0000000002': { shown: 'B', others: ['C'] } } }), /stands twice/);
});
