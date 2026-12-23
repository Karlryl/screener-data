'use strict';
// tests/sec-business-exits.test.js: a report that still covers a business that has left the firm is not shown (W17), on real filing lists and the real table.
const test = require('node:test'), assert = require('node:assert/strict');
const { exitTable, businessExit, tableMark, LEFT, DEAL_NOT_READ } = require('../lib/sec-business-exits.js');
const { signature, EXITS } = require('../lib/sec-latest-report.js');
const ENTRIES = require('../configs/sec-business-exits.json').entries, NONE = new Map(), DAY = '2026-12-22';
/** SEC's filing list of a firm: rows of [form, filed, day on the cover, items, accession number]. */
const subs = (cik, rows) => ({ cik, formerNames: [], filings: { files: [], recent: { form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), reportDate: rows.map((r) => r[2]), items: rows.map((r) => r[3]), accessionNumber: rows.map((r) => r[4]) } } });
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

test('the block ends with the first report whose period ends on or after the day the business left (invented report)', () => {
  assert.equal(why(subs(1755672, [LATER('10-K', '2026-12-31'), ...CTVA]), '2027-02-12'), null);
  assert.equal(why(subs(1755672, [LATER('10-K', '2026-12-31'), ...CTVA]), '2027-02-10'), LEFT, 'not before it is filed');
  assert.equal(why(subs(1755672, [LATER('10-Q', '2026-10-01'), ...CTVA]), '2027-02-12'), null, 'on the day itself');
  assert.equal(why(subs(1755672, [LATER('10-Q/A', '2026-12-31'), ...CTVA]), '2027-02-12'), LEFT, 'a correction with another day on its cover is no newer report');
});

test('a purchase and a business already shown as discontinued keep their figures; each 8-K has to be read', () => {
  assert.deepEqual([why(subs(4127, SWKS)), why(subs(4127, SWKS), DAY, NONE)], [null, DEAL_NOT_READ]);
  assert.deepEqual([why(subs(1764046, CLVT)), why(subs(1764046, CLVT), DAY, NONE)], [null, DEAL_NOT_READ]);
  const next = ['8-K', '2026-12-21', '2026-12-18', '2.01,9.01', '0000004127-26-999999']; // invented: a second deal of a firm the table already knows
  assert.deepEqual(businessExit(subs(4127, [next, ...SWKS]), DAY, EXITS), { reason: DEAL_NOT_READ, unread: ['0000004127-26-999999'] });
  const old = ['8-K', '2026-09-10', '2026-09-08', '2.01,9.01', '0000004127-26-999998']; // invented: filed before the end of the period, so the report covers it
  assert.equal(why(subs(4127, [...SWKS, old])), null);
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
