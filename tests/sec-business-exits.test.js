'use strict';
// tests/sec-business-exits.test.js: a report that still covers a business that has left the firm is not shown (W17), on real filing lists and the real table.
const test = require('node:test'), assert = require('node:assert/strict');
const { exitTable, businessExit, tableMark, LEFT, DEAL_NOT_READ, BOUGHT } = require('../lib/sec-business-exits.js');
const { signature, EXITS } = require('../lib/sec-latest-report.js');
const ENTRIES = require('../configs/sec-business-exits.json').entries, NONE = new Map(), DAY = '2026-12-22';
/** SEC's filing list of a firm: rows of [form, filed, day on the cover, items, accession number]. */
const subs = (cik, rows) => ({ cik, formerNames: [], filings: { files: [], recent: { form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), reportDate: rows.map((r) => r[2]), items: rows.map((r) => r[3]), accessionNumber: rows.map((r) => r[4]) } } });
const QORVO_TYPO = '0001104659-26-113538';
const why = (s, day = DAY, table = EXITS) => businessExit(s, day, table).reason;

// Real rows of SEC's lists. Corteva: the 8-K names 2026-09-29 on its cover, the seed business left on 2026-10-01.
const CTVA = [['10-Q', '2026-11-12', '2026-09-30', '', '0001755672-26-000035'], ['8-K', '2026-10-05', '2026-09-29', '1.01,2.01,9.01', '0001193125-26-414490'], ['10-Q', '2026-07-31', '2026-06-30', '', '0001755672-26-000025']];
const SWKS = [['10-K', '2026-11-10', '2026-10-02', '', '0000004127-26-000055'], ['8-K', '2026-10-05', '2026-10-05', '2.01,5.02,8.01,9.01', '0001104659-26-113538']], CLVT = [['10-Q', '2026-11-03', '2026-09-30', '', '0001764046-26-000126'], ['8-K/A', '2026-10-13', '2026-10-06', '2.01,9.01', '0001764046-26-000122'], ['8-K', '2026-10-06', '2026-10-06', '2.01,5.02,8.01,9.01', '0001764046-26-000117']];
/** Invented: a report of Corteva that does not exist yet. */
const LATER = (form, end) => [form, '2027-02-11', end, '', '0001755672-27-000001'];

test('Corteva: no figure while the newest report still covers the seed business, whatever day stands on the cover of the 8-K', () => {
  assert.deepEqual(businessExit(subs(1755672, CTVA), DAY, EXITS), { reason: LEFT, unread: [] });
  assert.deepEqual(businessExit(subs(1755672, CTVA), DAY, NONE), { reason: DEAL_NOT_READ, unread: ['0001193125-26-414490'] }, 'before anybody had read it');
  assert.equal(why(subs(1755672, CTVA), '2026-10-06'), LEFT, 'the report to June covers it too');
  assert.equal(why(subs(1755672, CTVA), '2026-09-30'), null, 'the day before it left');
});

test('a report whose first day is not known still ends what lies more than a long year before its end (Greif: new fiscal year, deals of 2019)', () => {
  const at = (filed) => why(subs(43920, [['10-K', '2026-11-20', '2026-09-30', '', '0000043920-26-000050'], ['8-K', filed, filed, '2.01', '0000043920-19-000014']]), DAY, NONE);
  assert.deepEqual([at('2019-02-13'), at('2025-09-15'), at('2025-09-16')], [null, null, DEAL_NOT_READ]);
});

test('the block ends with the first report whose period begins on or after the day of the deal; unread, the day it was reported counts (invented reports)', () => {
  for (const table of [EXITS, NONE]) {
    const at = (rows, day) => why(subs(1755672, [...rows, ...CTVA]), day, table), blocked = table === NONE ? DEAL_NOT_READ : LEFT;
    assert.equal(at([LATER('10-Q', '2026-12-31')], '2027-02-12'), table === NONE ? DEAL_NOT_READ : null, 'the quarter from 1 October, reported on 5 October');
    assert.equal(at([LATER('10-Q', '2026-12-31')], '2027-02-10'), blocked, 'not before it is filed');
    assert.equal(at([LATER('10-K', '2026-12-31')], '2027-02-12'), blocked, 'the year holds nine months of the seed business');
    assert.equal(at([['10-Q', '2027-05-04', '2027-03-31', '', '0001755672-27-000002'], LATER('10-K', '2026-12-31')], '2027-05-04'), null);
    assert.equal(at([['10-K', '2028-02-10', '2027-12-31', '', '0001755672-28-000001'], ['10-Q', '2027-05-04', '2027-03-31', '', '0001755672-27-000002'], LATER('10-K', '2026-12-31')], '2028-02-10'), null, 'and the year that begins after it is free');
    assert.equal(at([LATER('10-Q/A', '2026-12-31')], '2027-02-12'), blocked, 'a correction with another day on its cover is no newer report');
  }
});

test('the annual report brings the block back: its year holds half a year of the business the last quarter was free of (CareDx, invented reports)', () => {
  const rows = [['10-Q', '2026-11-05', '2026-09-30', '', '0001755672-26-000101'], ['10-Q', '2026-08-05', '2026-06-30', '', '0001755672-26-000102'], ['8-K', '2026-06-30', '2026-06-30', '2.01', '0001755672-26-000090'], ['10-K', '2026-02-20', '2025-12-31', '', '0001755672-26-000103']];
  assert.equal(why(subs(1755672, rows), DAY, NONE), null, 'the quarter from 1 July');
  assert.equal(why(subs(1755672, [['10-K', '2027-02-20', '2026-12-31', '', '0001755672-27-000104'], ...rows]), '2027-02-21', NONE), DEAL_NOT_READ);
});

test('a firm that was bought itself stays out until the table says otherwise: no report ends that (Organon, MarketAxess)', () => {
  const OGN = [['8-K', '2026-12-11', '2026-12-11', '2.01,3.01,5.01', '0001193125-26-493929'], ['10-Q', '2026-11-05', '2026-09-30', '', '0001821825-26-000101'], ['10-Q', '2026-08-05', '2026-06-30', '', '0001821825-26-000102']];
  assert.deepEqual([businessExit(subs(1821825, OGN), DAY, EXITS), why(subs(1821825, OGN), '2026-12-10')], [{ reason: BOUGHT, unread: [] }, null]);
  assert.equal(why(subs(1821825, [['10-Q', '2027-05-05', '2027-03-31', '', '0001821825-27-000103'], ['10-K', '2027-02-05', '2026-12-31', '', '0001821825-27-000104'], ...OGN]), '2027-05-06'), BOUGHT);
  assert.ok(ENTRIES['0001278021'].some((r) => r.kind === 'bought'));
});

test('a business sold within the newest quarter blocks too: the quarter holds it for a part of its days (Yum, Pizza Hut)', () => {
  const YUM = [['10-Q', '2026-11-06', '2026-09-30', '', '0001041061-26-000210'], ['8-K', '2026-08-07', '2026-08-07', '1.01,2.01,7.01,9.01', '0001104659-26-092305'], ['10-Q', '2026-08-05', '2026-06-30', '', '0001041061-26-000160']];
  assert.deepEqual([why(subs(1041061, YUM)), why(subs(1041061, YUM), DAY, NONE), why(subs(1041061, YUM), '2026-08-06')], [LEFT, DEAL_NOT_READ, null]);
});

test('discontinued operations in a report end no block by themselves; a reader who saw that they are this business does (Resideo, ADI left on 2026-08-03)', () => {
  const REZI = subs(1740332, [['10-Q', '2026-11-10', '2026-10-03', '', '0001740332-26-000031'], ['10-Q', '2026-08-12', '2026-07-04', '', '0001740332-26-000025'], ['8-K', '2026-08-04', '2026-07-31', '1.01,2.01,3.03,5.02,7.01,8.01,9.01', '0001213900-26-084874'], ['10-Q', '2026-05-12', '2026-04-04', '', '0001740332-26-000018']]);
  assert.deepEqual([why(REZI, DAY, NONE), why(REZI)], [DEAL_NOT_READ, null]);
});

test('a guessed first day of a period ends no block (invented lists)', () => {
  const at = (...rows) => why(subs(1755672, rows), '2027-03-01', NONE), deal = (filed) => ['8-K', filed, filed, '2.01', '0001755672-26-000090'];
  const q = (form, filed, end, n) => [form, filed, end, '', '0001755672-26-00010' + n];
  assert.equal(at(q('10-Q', '2026-11-05', '2026-09-30', 1), deal('2026-07-02')), DEAL_NOT_READ, 'the first report of a firm: its quarter has 92 days, not 91');
  assert.equal(at(q('10-Q', '2026-11-05', '2026-09-30', 1), q('10-Q', '2026-08-05', '2026-06-30', 2), deal('2026-07-01')), null, 'with the report before the day is known');
  assert.equal(at(q('10-K', '2026-11-05', '2026-10-03', 1), deal('2025-09-30')), DEAL_NOT_READ, 'a first year of 53 weeks');
  assert.equal(at(q('10-K', '2026-11-05', '2026-10-03', 1), q('10-K', '2025-11-05', '2025-09-27', 2), deal('2025-09-28')), null);
  assert.equal(at(q('10-QT', '2026-11-05', '2026-10-31', 1), q('10-Q', '2026-08-05', '2026-06-30', 2), deal('2026-07-01')), DEAL_NOT_READ, 'a changed fiscal year');
});

test('the day on the cover of an 8-K nobody has read is no day of a sale (invented: cover 2026-06-30, sold on 2026-07-02)', () => {
  const rows = [['10-Q', '2026-11-05', '2026-09-30', '', '0001755672-26-000101'], ['10-Q', '2026-08-05', '2026-06-30', '', '0001755672-26-000102'], ['8-K', '2026-07-06', '2026-06-30', '2.01', '0001755672-26-000090']];
  assert.equal(why(subs(1755672, rows), DAY, NONE), DEAL_NOT_READ);
});

test('a correction has to be read too, whatever its cover says, and a cover day far back does not hide a deal', () => {
  const FIX = ['8-K/A', '2026-12-15', '2026-10-05', '2.01,9.01', '0001104659-26-140000']; // invented: the figures of Qorvo filed later
  assert.deepEqual(businessExit(subs(4127, [FIX, ...SWKS]), DAY, EXITS), { reason: DEAL_NOT_READ, unread: [FIX[4]] }, 'it can add a sale to the purchase that was read (review round 4)');
  assert.equal(why(subs(4127, [FIX, SWKS[0]])), DEAL_NOT_READ, 'without the first one it counts');
  assert.equal(why(subs(4127, [SWKS[0], ['8-K', '2026-10-05', '2024-10-05', '2.01', QORVO_TYPO]]), DAY, NONE), DEAL_NOT_READ, 'a wrong year on the cover');
});

test('a purchase and a business already shown as discontinued keep their figures; each 8-K has to be read', () => {
  assert.deepEqual([why(subs(4127, SWKS)), why(subs(4127, SWKS), DAY, NONE)], [null, DEAL_NOT_READ]);
  assert.deepEqual([why(subs(1764046, CLVT)), why(subs(1764046, CLVT), DAY, NONE)], [null, DEAL_NOT_READ]);
  const next = ['8-K', '2026-12-21', '2026-12-18', '2.01,9.01', '0000004127-26-999999']; // invented: a second deal of a firm the table already knows
  assert.deepEqual(businessExit(subs(4127, [next, ...SWKS]), DAY, EXITS), { reason: DEAL_NOT_READ, unread: ['0000004127-26-999999'] });
  const old = ['8-K', '2025-09-10', '2025-09-08', '2.01,9.01', '0000004127-25-999998']; // invented, like the number of the year before: a deal before the first day of the year reported
  assert.equal(why(subs(4127, [...SWKS, ['10-K', '2025-11-04', '2025-10-03', '', '0000004127-25-999997'], old])), null);
});

test('the signature of a row changes with the block and with nothing else', () => {
  const at = (rows, cik, table) => signature(subs(cik, rows), DAY, table);
  assert.notEqual(at(CTVA, 1755672, EXITS), at(CTVA.filter((r) => r[0] !== '8-K'), 1755672, NONE));
  assert.notEqual(at(CTVA, 1755672, EXITS), at(CTVA, 1755672, NONE));
  assert.equal(at(SWKS, 4127, EXITS), at(SWKS.filter((r) => r[0] !== '8-K'), 4127, NONE), 'stored rows of all other firms stand');
});

test('a wrong row of the table throws', () => {
  const good = () => structuredClone(ENTRIES['0001755672'][0]), one = (f, cik = '0001755672') => { const r = good(); f(r); return () => exitTable({ [cik]: [r] }); };
  assert.doesNotThrow(one(() => {}));
  for (const [name, f] of Object.entries({
    'no link': (r) => { delete r.filing; }, 'link elsewhere': (r) => { r.filing = r.filing.replace('www.sec.gov', 'example.org'); }, 'link of another firm': (r) => { r.filing = r.filing.replace('/1755672/', '/1755673/'); },
    'no day': (r) => { delete r.left; }, 'day as 01.10.2026': (r) => { r.left = '01.10.2026'; }, 'no such day': (r) => { r.left = '2026-02-30'; }, 'left after it was read': (r) => { r.left = '2027-10-01'; },
    'day of reading': (r) => { r.read = '23.12.2026'; }, 'no quote': (r) => { r.quote = ' '; }, 'no reader': (r) => { delete r.reader; }, 'unknown kind': (r) => { r.kind = 'sale'; }, 'a purchase with a day it left': (r) => { r.kind = 'purchase'; },
  })) assert.throws(one(f), /\[sec-business-exits\] 0001755672 row 1/, name);
  for (const cik of ['1755672', 'CIK0001755672', '000175567X']) assert.throws(one(() => {}, cik), /ten digits/, cik);
  assert.throws(() => exitTable({ '0001755672': [good(), good()] }), /twice/);
  assert.throws(() => exitTable({ '0001755672': [] }), /no rows/);
});

test('the real table: every exit names its day, and the mark of a firm changes with its rows', () => {
  assert.equal(EXITS.size, Object.keys(ENTRIES).length);
  const left = Object.entries(ENTRIES).flatMap(([cik, rows]) => rows.filter((r) => r.kind === 'exit').map((r) => cik + ' ' + r.left));
  for (const x of ['0000051434 2026-12-07', '0000067347 2026-10-01', '0001130310 2026-10-01', '0001561032 2026-12-10', '0001636519 2026-10-26', '0001755672 2026-10-01']) assert.ok(left.includes(x), x);
  assert.equal(tableMark('0000320193', EXITS), undefined);
  const row = ENTRIES['0001755672'][0], { left: _day, ...rest } = row;
  assert.notEqual(tableMark('0001755672', EXITS), tableMark('0001755672', exitTable({ '0001755672': [{ ...rest, kind: 'other' }] })));
});
