'use strict';
// W17: the ticker of a firm with two share classes does not change by accident. Two official records of one firm carry the same market
// value; without the table the alphabet decides, and nine firms change their ticker (measured on data day 2026-12-19).
// Method decision of 2026-12-28 (third round, B): the choice is fixed and reads no market value; a tracking share never stands for its firm.
const test = require('node:test'), assert = require('node:assert/strict');
const S = require('../src/scoring/score.js'), { shownClasses, compareShownClass, isTrackingShare } = require('../lib/share-class-shown.js'), { isOfficialRecord, STAMP } = require('../lib/official-record.js');
const table = require('../configs/share-class-shown.json');
const NINE = [['MOG-B', 'MOG-A'], ['RUSHB', 'RUSHA'], ['BELFB', 'BELFA'], ['BH-A', 'BH'], ['UAA', 'UA'], ['MKC-V', 'MKC'], ['TAP-A', 'TAP'], ['FWONK', 'FWONA'], ['ZG', 'Z']];
const leg = (ticker, change) => {
  const s = { officialRecord: STAMP, identifier: { value: ticker }, meta: { ticker, name: 'Two Class Inc', country: 'United States', exchangeName: 'NYSE', tradingCurrency: 'USD' }, marketCap: { value: 9e9 } };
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
test('a firm outside the table goes by the ASCII order of the tickers, then of the exchange codes, whatever the market values say', () => {
  const small = (s) => { s.marketCap = { value: 1e9 }; };
  for (const [first, second] of [['AAA', 'AAB'], ['AB-A', 'ABA'], ['ZB', 'Za']]) {
    assert.deepEqual(S.issuerDedupDecision(leg(first, small), leg(second)), { key: 'ticker', d: -1 }, first + ' ' + second);
    assert.deepEqual(S.issuerDedupDecision(leg(first), leg(second, small)), { key: 'ticker', d: -1 }, first + ' ' + second);
    assert.equal(S.issuerDedupDecision(leg(second), leg(first, small)).d, 1);
  }
  assert.deepEqual(S.issuerDedupDecision(leg('AAA'), leg('AAA', (s) => { s.meta.exchangeName = 'NASDAQ'; })), { key: 'ticker', d: 1 });
  assert.equal(compareShownClass('MOG-B', 'UA'), 0, 'classes of two firms');
});
test('an empty market value, a mere bound or a missing axis never changes the class', () => {
  const bound = (s) => { s.marketCapLowerBound = { value: 1e9, currency: 'USD' }; s.marketCap = { value: null }; }, none = (s) => { s.marketCap = { value: null }; };
  for (const empty of [bound, none]) for (const [today, other] of [...NINE, ['GOOGL', 'GOOG']]) {
    assert.deepEqual(S.issuerDedupDecision(leg(today, empty), leg(other)), { key: 'gezeigteKlasse', d: -1 }, today);
    assert.equal(S.issuerDedupDecision(leg(other), leg(today, empty)).d, 1, today);
  }
  assert.deepEqual(S.issuerDedupDecision(leg('AAA', none), leg('AAB')), { key: 'ticker', d: -1 });
  const covered = (ticker, n) => ({ ...leg(ticker), _dedupCoverage: { n, m: 10, rankable: n > 5 } });
  assert.equal(S.issuerDedupDecision(covered('MOG-B', 2), covered('MOG-A', 10)).key, 'gezeigteKlasse');
  assert.equal(S.issuerDedupDecision(covered('AAA', 2), covered('AAB', 10)).key, 'ticker');
});
test('a class the table does not name yet stands behind the one shown today; without that one the ASCII order decides', () => {
  assert.deepEqual(S.issuerDedupDecision(leg('MOG-B'), leg('MOG')), { key: 'gezeigteKlasse', d: -1 });
  assert.equal(S.issuerDedupDecision(leg('MOG'), leg('MOG-B')).d, 1);
  assert.deepEqual(S.issuerDedupDecision(leg('FWONA'), leg('FWONB')), { key: 'ticker', d: -1 });
});
test('a class that lost its listing on a US exchange stands behind one that has it', () => {
  const gone = (s) => { s.meta.exchangeName = 'OTC Markets OTCPK'; };
  assert.deepEqual(S.issuerDedupDecision(leg('MOG-B', gone), leg('MOG-A')), { key: 'vorrangUsOderFx', d: 1 });
});
test('a record of today never reads the table, and a market value there still comes before a mere bound', () => {
  const bound = (s) => { s.marketCapLowerBound = { value: 1e9, currency: 'USD' }; s.marketCap = { value: null }; };
  const [a, b] = [leg('MOG-B', vendor), leg('MOG-A', vendor)];
  assert.ok(!isOfficialRecord(a.snapshot)); assert.equal(S.issuerDedupDecision(a, b).key, 'marketCap');
  assert.equal(S.issuerDedupDecision(leg('MOG-B', bound), b).key, 'nurMindestwert');
});
test('a tracking share never stands for its firm, not even as the class shown today', () => {
  const firms = table.firms, liberty = firms['0001560385'], file = require.resolve('../lib/share-class-shown.js'), engine = require.resolve('../src/scoring/score.js');
  assert.ok(!Object.values(firms).flatMap((f) => [f.shown, ...f.others]).some(isTrackingShare), 'none today');
  const fresh = () => { for (const f of [file, engine]) delete require.cache[f]; return require(engine); };
  liberty.tracking = ['FWONK'];
  try {
    const E = fresh(), s = leg('FWONK').snapshot, a = leg('FWONA').snapshot;
    assert.equal(E.isDataSuspect(s, [], 'survival'), true); assert.equal(E.isDataSuspect(a, [], 'survival'), false, 'its sister class passes the same question');
    const row = E.scoreUniverse([s], {}, { classify: () => ({ action: 'route', formulaId: 'software-comm-services' }) })[0];
    assert.deepEqual([row.action, row.reason, row.score], ['exclude', 'tracking-share', null]); assert.match(row.reasonText, /nur einem Teil des Konzerns.*Deshalb ohne Rang\.$/);
    assert.equal(E.isDataSuspect(leg('FWONK', vendor).snapshot, [], 'survival'), false, 'the table says nothing of a record of today');
  } finally { delete liberty.tracking; fresh(); }
});
test('the table: every class once, and a malformed one stops', () => {
  assert.ok(Object.keys(table.firms).length >= 30);
  for (const [today, other] of NINE) assert.ok(Object.values(table.firms).some((f) => f.shown === today && f.others.includes(other)), today);
  assert.throws(() => shownClasses({}), /no firms/);
  assert.throws(() => shownClasses({ firms: { '0000000001': { shown: 'A', others: [] } } }), /needs a CIK/);
  assert.throws(() => shownClasses({ firms: { '0000000001': { shown: 'A', others: ['B'], tracking: ['C'] } } }), /tracking names a class/);
  assert.throws(() => shownClasses({ firms: { '0000000001': { shown: 'A', others: ['B'] }, '0000000002': { shown: 'B', others: ['C'] } } }), /stands twice/);
});
