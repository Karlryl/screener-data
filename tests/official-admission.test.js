'use strict';
// Run standalone: node tests/official-admission.test.js
// Reads the cut official inputs in tests/fixtures/official-admission; the script test writes into its own temp folder and removes
// it. Cases are real rows; what a test changes or invents is said there.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { admission, boardEvidence, POINTS } = require('../lib/official-admission.js');
const { main, evidenceOf } = require('../scripts/official-admission-report.js');
const { cases } = require('./fixtures/official-admission/listings.json');
const release = require('./fixtures/official-admission/code-release.json');
const earlier = require('./fixtures/official-admission/earlier-map.json').byTicker;
const { changes } = require('../configs/registrant-changes.json');

const opt = { asOf: '2026-12-19', fetchedAt: '2026-12-22' };
/** The gate's input for one real case, wired by the report script; edit changes the raw inputs first. */
function inputOf(t, edit, readings = {}, read = changes) {
  const x = structuredClone(cases[t]);
  edit?.(x);
  const one = (k, v) => new Map([[k, v]]);
  return evidenceOf(x.dates, { listed: one(t, x.listing), firms: one(x.dates.cik, x.statement), size: one(t, x.size), sector: one(t, x.sector), release, readings,
    earlier, changes: read, reports: { size: { floorUsd: 800000000 }, statements: { withdrawn: {} } } }, opt);
}
const decide = (t, edit, readings, read) => admission(inputOf(t, edit, readings, read));
/** The decision after a change of the finished input, for evidence that no raw input carries. */
const gate = (t, change, edit) => { const x = inputOf(t, edit); change(x); return admission(x); };
const annual = (t) => cases[t].dates.periods.find((p) => /^10-K/.test(p.regulatoryFilingDate.source.form)).regulatoryFilingDate.source.accn;
const gone = { value: null, reason: 'withdrawn-by-issuer' };
/** A quarter row turned into a half-year row of the same end; invented, no input carries half-years yet. */
const halfRow = (q) => ({ end: q.end, revenue: { ...q.revenue, start: new Date(Date.parse(q.end) - 180 * 86400000).toJSON().slice(0, 10), days: 181, derivation: 'reported-6M' } });
/** Runs fn on every row and names all rows that fail, not only the first. */
const each = (rows, fn) => { const bad = rows.flatMap((x) => { try { fn(...x); return []; } catch (e) { return [String(x[0]) + ' ' + String(x[1]) + ' ' + String(x[2]) + ' -> ' + e.message.split('\n').slice(0, 5).join(' ')]; } }); if (bad.length) throw new Error(bad.length + ' rows\n  ' + bad.join('\n  ')); };
const points = (r) => r.failedPoints.map((f) => f.point);
const why = (r, point) => (r.failedPoints.find((f) => f.point === point)?.reasons || []).join('|');
const codes = (r) => r.notes.map((n) => n.code);
let failed = 0;
const test = (name, fn) => { try { fn(); console.log('ok ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); } };

test('admitted: a 10-Q firm, a fourth quarter from the annual report, a size known only from below', () => {
  for (const [t, kind, basis] of [['ADBE', 'reported-3M', 'market-value'], ['AAPL', 'year-minus-9M', 'market-value'], ['DELL', 'reported-3M', 'lower-bound']]) {
    const r = decide(t);
    assert.deepEqual([r.admitted, points(r)], [true, []], t);
    assert.deepEqual([r.evidence.revenue.proof.derivation, r.evidence.size.basis], [kind, basis], t);
  }
});

test('an admitted firm has a source and a filled proof for every point', () => {
  const r = decide('ADBE');
  assert.deepEqual(Object.keys(r.evidence), POINTS);
  for (const p of POINTS) assert.ok(r.evidence[p].source, p);
  assert.ok(r.evidence.identifier.cik && r.evidence.period.accn && r.evidence.revenue.proof.accn && r.evidence.size.value >= 8e8 && r.evidence.board.board && r.evidence.withdrawn.periods.length >= 5);
  for (const p of POINTS) {
    const x = inputOf('ADBE');
    delete x[p].source;
    assert.deepEqual([points(admission(x)), why(admission(x), p)], [[p], 'no-source-named'], p);
    const y = inputOf('ADBE');
    delete y[p];
    assert.ok(points(admission(y)).includes(p), p + ' without evidence');
  }
  assert.deepEqual(points(admission(undefined)), [...POINTS]);
});

test('one refusal per point, each with its reason; everything else of the firm stays as filed', () => {
  const only = (t, point, reason, edit) => { const r = decide(t, edit); assert.deepEqual(points(r), [point], t); assert.match(why(r, point), reason, t); };
  only('ADBE', 'identifier', /^cik-differs-in:size$/, (x) => { x.size.cik = '0000320193'; });
  only('ADBE', 'identifier', /^registrant-change-open:registration-ended:15-12G/, (x) => { x.dates.deregistration = structuredClone(cases.BBUC.dates.deregistration); });
  only('GFF', 'revenue', /annual-revenue-alone/);
  only('ADBE', 'size', /^not-proven:listed-value-under-floor$/, (x) => { x.size = { ...structuredClone(cases.WLFC.size), cik: x.size.cik }; });
  only('ACM', 'board', /^annual-report-not-read:code-does-not-decide-alone$/);
  only('ADBE', 'withdrawn', /^withdrawn-by-issuer:correction-outstanding$/, (x) => { x.listing.withdrawn = structuredClone(cases.DRVN.listing.withdrawn); });
  const x = inputOf('ADBE');
  Object.assign(x.period, { state: 'newer-report-unread', reason: 'newer-report-filed:10-Q' });
  assert.deepEqual(points(admission(x)), ['period']);
});

test('several failed points are all named, in the fixed order', () => {
  assert.deepEqual(points(decide('AZO')), ['period', 'revenue']);
  assert.match(why(decide('AZO'), 'period'), /^newer-report-unread:/);
  assert.deepEqual(points(decide('SUPN')), [...POINTS]);
  const r = decide('ACM', (x) => { x.sector.openExclusion = 'mortgage-reit'; });
  assert.deepEqual(r.failedPoints, [{ point: 'board', reasons: ['annual-report-not-read:code-does-not-decide-alone', 'open-exclusion:mortgage-reit'] }]);
});

test('overdue but read stays with a note; the overdue firms of the data day are refused for their withdrawn statements', () => {
  const r = decide('ADBE', (x) => { x.dates.next = structuredClone(cases.DRVN.dates.next); });
  assert.equal(r.admitted, true);
  assert.deepEqual([r.notes.find((n) => n.code === 'overdue').lastDay, r.evidence.period.due.overdue], ['2026-11-10', true]);
  for (const t of ['DRVN', 'GSHD']) { const w = decide(t); assert.ok(codes(w).includes('overdue') && points(w).includes('withdrawn'), t); }
});

test('announced results without a filed report are a note', () => {
  assert.deepEqual(decide('ADBE').notes.find((n) => n.code === 'newer-results-announced-not-filed').days, cases.ADBE.dates.unmatchedResults);
});

test('a current annual revenue alone refuses, and names why the fourth quarter is empty', () => {
  assert.equal(why(decide('GFF'), 'revenue'), 'annual-revenue-alone|restatement-conflict:more-than-rounding');
});

test('unknown revenue is never zero: empty with a reason, no row, figure of another report, nine months', () => {
  assert.equal(why(decide('SSMR'), 'revenue'), 'zero-revenue', 'value null with a reason is empty, whatever the reason says');
  const edit = (f) => (x) => f(x.statement.quarters[0], x.statement);
  assert.match(why(decide('ADBE', edit((q) => { q.revenue = { value: null }; })), 'revenue'), /not-in-our-data/);
  assert.match(why(decide('ADBE', edit((q, s) => { s.quarters.shift(); })), 'revenue'), /judged-period-not-in-our-data/);
  assert.match(why(decide('ADBE', edit((q) => { q.revenue.accn = '0000796343-26-000001'; })), 'revenue'), /figure-of-another-report/);
  assert.match(why(decide('ADBE', edit((q) => { q.revenue.days = 273; })), 'revenue'), /length-of-the-period-does-not-fit/);
  assert.match(why(decide('ADBE', edit((q) => { q.revenue.unit = 'EUR'; })), 'revenue'), /currency-differs/);
  assert.match(why(decide('ADBE', edit((q) => { q.revenue.value = -1; })), 'revenue'), /negative-revenue/);
});

test('no revenue, proven by a filed zero', () => {
  const r = decide('ADBE', (x) => { x.statement.quarters[0].revenue.value = 0; });   // invented: no firm of the data day carries the number 0
  assert.deepEqual([r.admitted, r.evidence.revenue.kind], [true, 'filed-zero']);
  assert.ok(codes(r).includes('no-revenue'));
});

test('no revenue, proven by a complete statement without the line; it replaces only the revenue point', () => {
  assert.equal(why(decide('CLDX'), 'revenue'), 'not-on-statement|no-revenue-line-not-proven', 'the reader not finding a line is no proof');
  // Invented: the proof that the whole statement was read. No input delivers it yet.
  const proof = (x, more) => { x.statement.noRevenueLine = { complete: true, accn: x.statement.newest.accn, periodEnd: x.statement.newest.end, source: 'test', ...more }; };
  const r = decide('CLDX', (x) => proof(x));
  assert.deepEqual([r.admitted, r.evidence.revenue.kind], [true, 'no-revenue-line']);
  assert.ok(r.evidence.revenue.proof.operatingIncome.value < 0 && r.evidence.revenue.proof.netIncome.accn === r.evidence.period.accn);
  assert.deepEqual(points(decide('CLDX', (x) => { proof(x); x.size.proof = cases.PBLS.size.proof; })), ['size']);
  assert.deepEqual(points(decide('CLDX', (x) => proof(x, { accn: '0000000000-26-000001' }))), ['revenue']);
  assert.deepEqual(points(decide('CLDX', (x) => { proof(x); x.statement.quarters[0].netIncome = { value: null, reason: 'not-on-statement' }; })), ['revenue']);
});

test('an operating profit without a revenue line is a contradiction, not a proof (Xencor)', () => {
  const r = decide('XNCR', (x) => { x.statement.noRevenueLine = { complete: true, accn: x.statement.newest.accn, periodEnd: x.statement.newest.end, source: 'test' }; });
  assert.match(why(r, 'revenue'), /no-revenue-line-but-an-operating-profit/);
});

/** Invented: the firm files a 40-F, it was read, and its half-year reports on 6-K are listed. */
function foreign(x) {
  x.dates.periods[0].regulatoryFilingDate.source.form = x.statement.newest.form = '40-F';
  x.dates.interims = { complete: true, reports: [] };
  for (const c of Object.values(x.statement.quarters[0])) if (c.form) c.form = '40-F';
}

test('a half-year reporter passes the revenue point with its real half-year and gets no quarters', () => {
  // Invented: no input carries half-years yet. The real quarter row gets the length and derivation of a half-year, the firm a 40-F.
  const half = (edit) => decide('ADBE', (x) => {
    foreign(x);
    x.statement.halfYears = [x.statement.quarters[0], x.statement.quarters[4]].map(halfRow);
    x.statement.quarters = [];
    edit?.(x);
  });
  const r = half();
  assert.deepEqual([points(r), r.evidence.revenue.kind, r.evidence.revenue.proof.days], [['withdrawn'], 'half-year', 181]);
  assert.equal(why(r, 'withdrawn'), 'withdrawals-on-6-K-are-no-input');
  assert.ok(codes(r).includes('quarterly-axes-empty') && !codes(r).some((c) => c.startsWith('year-ago')));
  assert.match(why(half((x) => { x.statement.halfYears[0].revenue.days = 91; }), 'revenue'), /length-of-the-period/);
  assert.match(why(half((x) => { x.statement.halfYears[0].revenue.derivation = 'year-minus-6M'; }), 'revenue'), /derivation-not-allowed/);
});

test('a year-ago period that does not exist and one that is only missing here give different notes, no refusal', () => {
  const note = (t) => { const r = decide(t); assert.ok(!points(r).includes('revenue'), t); return r.notes.find((n) => n.code.startsWith('year-ago')); };
  assert.deepEqual([note('AEHR').code, note('AEHR').growth], ['year-ago-period-does-not-exist', null]);
  assert.equal(note('PBLS').code, 'year-ago-period-does-not-exist');
  assert.deepEqual([note('PURR').code, note('PURR').reason], ['year-ago-period-missing-in-our-data', 'year-ago-report-filed-but-not-in-our-data']);
  assert.equal(note('ADBE'), undefined);
});

test('size: only a proven floor passes, and the value must agree with the proof', () => {
  const size = (edit) => why(decide('ADBE', (x) => edit(x.size)), 'size');
  assert.equal(size((s) => { s.proof = { status: 'not-proven', basis: 'lower-bound', reason: 'lower-bound-under-floor' }; }), 'not-proven:lower-bound-under-floor');
  assert.equal(size((s) => { s.proof = { status: 'above-ceiling', basis: 'market-value', reason: 'full-value-above-ceiling' }; }), 'above-ceiling:full-value-above-ceiling');
  assert.match(size((s) => { s.evidence.marketCap.value = 799999999; }), /proof-contradicts-its-value/);
  assert.match(size((s) => { s.evidence.marketCap = { value: null, reason: 'x' }; }), /proof-contradicts-its-value/);
});

test('board: unread, read without a fit, disagreement, exclusion and an ambiguous code are different reasons', () => {
  // The readings are invented. Nobody has read this annual report for the test; the passages say so.
  const cik = cases.ACM.dates.cik, say = (reader, board, more) => ({ reader, board, accn: annual('ACM'), passage: 'INVENTED FOR THE TEST', ...more });
  const read = (readers, openExclusion = null, t = 'ACM') => decide(t, null, { [cases[t].dates.cik]: { openExclusion, readers } });
  const ok = read([say('a', 'industrials'), say('b', 'industrials')]);
  assert.deepEqual([ok.admitted, ok.evidence.board.board, ok.evidence.board.basis, ok.evidence.identifier.cik], [true, 'industrials', 'annual-report', cik]);
  assert.equal(why(read([say('a', null), say('b', null)]), 'board'), 'read-no-board-fits');
  assert.equal(why(read([say('a', 'industrials'), say('b', 'it-services')]), 'board'), 'readers-disagree');
  assert.equal(read([say('a', 'industrials'), say('b', 'it-services'), say('c', 'industrials')]).admitted, true);
  assert.equal(why(read([say('a', null, { exclusion: 'bank' }), say('b', null, { exclusion: 'bank' })]), 'board'), 'excluded:bank');
  assert.equal(why(read([say('a', 'industrials'), say('b', 'industrials')], 'mortgage-reit'), 'board'), 'open-exclusion:mortgage-reit');
  assert.equal(why(read([say('a', 'industrials')]), 'board'), 'reading-needs-two-readers');
  assert.equal(why(read([say('a', 'industrials'), say('a', 'industrials')]), 'board'), 'reading-needs-two-readers');
  assert.equal(why(read([say('a', 'industrials'), say('b', 'industrials', { passage: '' })]), 'board'), 'reading-without-document-or-passage');
  assert.equal(why(read([say('a', 'industry'), say('b', 'industry')]), 'board'), 'unknown-board:industry');
  assert.equal(why(read([say('a', 'it-services', { accn: annual('ADBE') }), say('b', 'it-services', { accn: annual('ADBE') })], null, 'ADBE'), 'board'), 'industry-code-and-reading-differ');
  const silent = decide('ACM', null, { [cik]: { readers: [say('a', 'industrials'), say('b', 'industrials')] } });
  assert.equal(why(silent, 'board'), 'exclusions-not-checked', 'a reading must answer the exclusion question');
  // Any exclusion a reader names refuses, also beside a board and also from a minority.
  for (const readers of [[say('a', 'industrials', { exclusion: 'bank' }), say('b', 'industrials')], [say('a', 'industrials'), say('b', 'industrials'), say('c', null, { exclusion: 'bank' })]]) assert.equal(why(read(readers), 'board'), 'excluded:bank');
  assert.equal(why(read([say('a', null, { exclusion: 'bank' }), say('b', null, { exclusion: 'mortgage-reit' })]), 'board'), 'excluded:bank|excluded:mortgage-reit');
  assert.equal(why(read([say('a', 'industrials'), say('b', 'industrials'), say('b', 'industrials')]), 'board'), 'reading-needs-two-readers', 'one reader twice');
  assert.equal(why(read([say('a', 'industrials'), say('b', 'industrials'), say('c', 'it-services'), say('d', 'it-services')]), 'board'), 'readers-disagree', 'two against two');
  assert.equal(why(read([say('a', 'industrials'), say('b', 'industrials', { accn: cases.ACM.dates.periods[1].regulatoryFilingDate.source.accn })]), 'board'), 'reading-of-another-report', 'a 10-Q');
  assert.equal(why(read([say('a', 'industrials', { accn: cases.ACM.dates.periods[4].regulatoryFilingDate.source.accn }), say('b', 'industrials')]), 'board'), 'reading-of-another-report', 'the annual report before');
  for (const wrong of ['', false, 0, []]) assert.throws(() => read([say('a', 'industrials'), say('b', 'industrials')], wrong), /exclusion/, JSON.stringify(wrong));
  assert.throws(() => read([say('a', 'industrials', { exclusion: false }), say('b', 'industrials')]), /exclusion/);
  assert.match(why(decide('ACM', (x) => { x.statement.sic = ''; x.sector.sic = ''; }), 'board'), /no-industry-code/);
  assert.match(why(decide('ACM', (x) => { x.statement.sic = '9999'; x.sector.sic = '9999'; }), 'board'), /code-not-listed/);
  assert.match(why(decide('ADBE', (x) => { x.sector.sic = '3571'; }), 'board'), /industry-code-differs-between-inputs/);
  assert.equal(boardEvidence({ sic: '3571', release, openExclusion: null }).boards[0], 'tech-hardware');
});

test('a broken code release stops instead of leaving firms unread', () => {
  assert.throws(() => boardEvidence({ sic: '7372', release: {}, openExclusion: null }));
  const bad = structuredClone(release);
  bad.codes['7372'].board = 'software';
  assert.throws(() => boardEvidence({ sic: '7372', release: bad, openExclusion: null }), /not usable/);
});

test('withdrawn: a figure in a needed period, a sum that rests on one, an unknown notice; older periods do not matter', () => {
  const cells = why(decide('APMD'), 'withdrawn');
  assert.match(cells, /2026-06-30:operatingCashFlow/);
  assert.match(cells, /derived:ttm:operatingCashFlow/);
  const onlySum = (x) => { x.statement.derived.ttm.revenue = { value: null, reason: 'quarter-4:withdrawn-by-issuer' }; };
  assert.equal(why(decide('ADBE', onlySum), 'withdrawn'), 'withdrawn-figure-in-a-needed-period:derived:ttm:revenue');
  assert.match(why(decide('ADBE', (x) => { x.statement.quarters[4].revenue = gone; }), 'withdrawn'), /revenue$/, 'year-ago quarter');
  assert.equal(decide('ADBE', (x) => { x.statement.quarters[5].revenue = gone; }).admitted, true, 'five quarters back');
  assert.match(why(decide('ADBE', (x) => { x.listing.withdrawn = { hold: null, notices: [{ accn: 'x', filed: '2026-10-01', state: 'notice-not-read' }] }; }), 'withdrawn'), /notice-open/);
});

test('a changed CIK is open until exactly this pair was read; a ticker of another firm is its own reason', () => {
  const r = decide('XOM', null, {}, []);
  assert.deepEqual([points(r), why(r, 'identifier')], [['identifier'], 'registrant-change-open:cik-differs-from-the-earlier-map:0000034088']);
  for (const t of ['XOM', 'XPRO']) assert.equal(decide(t).admitted, true, t + ': its change stands in configs/registrant-changes.json');
  const pair = changes.find((c) => c.newCik === cases.XOM.dates.cik), other = (edit) => why(decide('XOM', null, {}, [{ ...pair, ...edit }]), 'identifier');
  assert.match(other({ oldCik: '0000000001' }), /cik-differs/);
  assert.match(other({ newCik: '0000000001' }), /cik-differs/);
  assert.match(other({ accountingPredecessor: '0000000001' }), /another-accounting-predecessor/, 'the figures before the change belong to another firm');
  assert.match(why(decide('SUPN'), 'identifier'), /ticker-of-another-firm-before:0001356576/);
  assert.match(why(decide('SUPN'), 'identifier'), /name-change-with-acquisition/, 'the reason of the filing list stays beside it');
});

test('every rule refuses with its reason', () => {
  const q = (f) => (x) => f(x.statement.quarters[0], x.statement), noLine = (x) => { x.statement.noRevenueLine = { complete: true, accn: x.statement.newest.accn, periodEnd: x.statement.newest.end, source: 'test' }; };
  const raw = [
    ['ADBE', 'identifier', 'registrant-change-open:deregistration-not-checked', (x) => { delete x.dates.deregistration; }],
    ['ADBE', 'identifier', 'registrant-change-open:registrant-history-unclear', (x) => { x.dates.status = 'changed-registrant'; }],
    ['ADBE', 'identifier', 'registrant-change-open:registrant-history-unclear', (x) => { x.statement.status = 'registrant-history-unclear'; }],
    ['TPL', 'identifier', 'registrant-change-open:named-by-the-size-step:corporate-action-after-count:successor-registrant'],
    ['DELL', 'identifier', 'registrant-change-open:named-by-the-size-step:corporate-action-after-count:successor-registrant', (x) => { x.size.evidence.marketCap.reason = cases.TPL.size.proof.reason; }],
    ['ADBE', 'revenue', 'value-with-a-reason-against-it:x', q((c) => { c.revenue.reason = 'x'; })],
    ['ADBE', 'revenue', 'figure-of-another-report', q((c) => { c.revenue.end = '2026-05-29'; })],
    ['ADBE', 'revenue', 'length-of-the-period-contradicts-its-dates', q((c) => { c.revenue.start = '2025-11-29'; })],
    ['ADBE', 'revenue', 'length-of-the-period-contradicts-its-dates', q((c) => { delete c.revenue.start; })],
    ['ADBE', 'revenue', 'fourth-quarter-without-an-annual-report', q((c) => { c.revenue.derivation = 'year-minus-9M'; })],
    ['ADBE', 'revenue', 'no-figures:x', q((c, s) => { s.status = 'x'; })],
    ['ADBE', 'revenue', 'two-rows-for-one-period', q((c, s) => { s.quarters.push(c); })],
    ['ADBE', 'revenue', 'negative-revenue', q((c) => { c.revenue.value = -1; })],
    ['AAPL', 'revenue', 'zero-is-derived-not-filed', q((c) => { Object.assign(c.revenue, { value: 0, uncertainty: 1e6 }); })],
    ['IESC', 'revenue', 'figure-of-another-report'],                                                  // the quarter is there, from the 10-K before the 10-K/A
    ['CLDX', 'revenue', 'not-on-statement|no-revenue-line-not-proven', (x) => { noLine(x); delete x.statement.noRevenueLine.source; }],
    ['CLDX', 'revenue', 'not-on-statement', (x) => { noLine(x); x.statement.quarters[0].netIncome = { value: null, reason: 'x' }; }],
    ['CLDX', 'revenue', 'not-on-statement', (x) => { noLine(x); x.statement.quarters[0].operatingIncome = { value: null, reason: 'x' }; }],
    ['ADBE', 'size', 'not-proven:basis-unknown', (x) => { x.size.proof.basis = 'x'; }],
    ['ADBE', 'size', 'not-proven:proof-contradicts-its-value', (x) => { x.size.evidence.marketCap.currency = 'CAD'; }],
    ['ADBE', 'withdrawn', 'no-figures-to-check:x', (x) => { x.statement.status = 'x'; }],
    ['ADBE', 'withdrawn', 'no-period-to-check', (x) => { x.dates.status = 'no-filing-list'; }],
    ['ADBE', 'withdrawn', 'withdrawals-on-6-K-are-no-input', foreign],
    ['ADBE', 'withdrawn', 'withdrawals-on-6-K-are-no-input', (x) => {                                 // the amendment of the 40-F is the one read
      foreign(x);
      const p = x.dates.periods[0], a = { form: '40-F/A', filed: '2026-12-01', accn: p.regulatoryFilingDate.source.accn };
      p.amendments = [a]; Object.assign(x.statement.newest, a);
    }],
    ['AEM', 'withdrawn', 'withdrawals-on-6-K-are-no-input|no-figures-to-check:files-20-F'],
  ];
  each(raw, (t, point, reason, edit) => assert.equal(why(decide(t, edit), point), reason));
  const finished = [
    ['identifier', 'no-cik', (x) => { Object.assign(x.identifier, { cik: '796343', linked: { a: '796343', b: '796343' } }); }],
    ['identifier', 'cik-not-confirmed-by-a-second-input', (x) => { x.identifier.linked = { size: x.identifier.cik }; }],
    ['identifier', 'registrant-history-not-checked', (x) => { delete x.identifier.registrantChange; }],
    ['size', 'not-proven:proof-contradicts-its-value', (x) => { x.size.floorUsd = 0; }],
    ['board', 'several-boards', (x) => { x.board.boards.push('it-services'); }],
    ['board', 'no-board-evidence', (x) => { x.board.boards = []; }],
    ['board', 'exclusions-not-checked', (x) => { delete x.board.openExclusion; }],
    ['board', 'open-exclusion:false', (x) => { x.board.openExclusion = false; }],
    ['withdrawn', 'withdrawals-not-checked', (x) => { x.withdrawn.checked = undefined; }],
  ];
  each(finished, (point, reason, change) => { const r = gate('ADBE', change); assert.deepEqual([points(r), why(r, point)], [[point], reason]); });
});

test('a half-year never stands in for the missing quarter of a 10-Q or 10-K filer', () => {
  for (const t of ['ADBE', 'AAPL']) {
    const r = decide(t, (x) => { const q = x.statement.quarters.shift(); x.statement.halfYears = [halfRow(q)]; });
    assert.match(why(r, 'revenue'), /judged-period-not-in-our-data/, t);
  }
});

test('withdrawn: every figure the board figures rest on, and only those', () => {
  const open = (f) => why(decide('AAPL', (x) => f(x.statement)), 'withdrawn').replace('withdrawn-figure-in-a-needed-period:', '');
  assert.equal(open((s) => { s.years[0].revenue = gone; }), 'year 2026-09-26:revenue', 'the fourth quarter is still derived from it');
  assert.equal(open((s) => { s.years[1].revenue = gone; }), 'year 2025-09-27:revenue');
  assert.equal(open((s) => { s.balance[0].cash = gone; }), 'balance 2026-09-26:cash');
  for (const [name, f] of [['ttm:revenue', (d) => { d.ttm.revenue = gone; }], ['growthYoY', (d) => { d.growthYoY = gone; }], ['margins:operating', (d) => { d.margins.operating = gone; }], ['dilutedSharesYoY', (d) => { d.dilutedSharesYoY = gone; }],
    ['year:revenueGrowth', (d) => { d.year.revenueGrowth = gone; }], ['year:margins:net', (d) => { d.year.margins.net = gone; }]]) assert.equal(open((s) => f(s.derived)), 'derived:' + name);
  assert.equal(open((s) => { s.halfYears = [{ end: '2026-03-28', revenue: gone }]; }), '2026-03-28:revenue');
  assert.equal(open((s) => { s.years[1].propertyPurchases = gone; s.quarters[0].propertyPurchases = gone; }), '', 'no board figure rests on this line, the purchases in it count into the investment');
  assert.equal(open((s) => { s.years[2].revenue = gone; s.balance[1].cash = gone; s.quarters[5].revenue = gone; }), '', 'older than what a board figure rests on');
});

test('an unread amendment of an older needed quarter is a note with its accession number', () => {
  const a = { form: '10-Q/A', filed: '2026-12-18', accn: '0000796343-26-000999' };                     // invented
  const note = (edit) => { const r = decide('ADBE', edit); assert.equal(r.admitted, true); return r.notes.filter((n) => n.code === 'older-report-amended-not-read'); };
  assert.deepEqual(note((x) => { x.dates.periods[1].amendments = [a]; }), [{ point: 'period', code: 'older-report-amended-not-read', periodEnd: '2026-05-29', ...a }]);
  assert.deepEqual(note((x) => { x.dates.periods[1].laterFilings = [a]; }).length, 1, 'wherever the list names it');
  assert.deepEqual(note((x) => { x.dates.periods[1].amendments = [a]; x.statement.quarters[1].revenue.accn = a.accn; }), [], 'read');
  assert.deepEqual(note((x) => { x.dates.periods[1].amendments = [{ ...a, filed: '2026-12-20' }]; }), [], 'after the data day');
  assert.deepEqual(note((x) => { x.dates.periods[6].amendments = [a]; }), [], 'of a quarter nobody needs');
  assert.deepEqual(note((x) => { x.dates.periods[1].laterFilings = [{ ...a, form: '10-Q' }]; }), [], 'no amendment');
  assert.ok(!codes(decide('IESC')).includes('older-report-amended-not-read'), 'the judged report itself is a refusal of the period point');
});

test('report script: every listing once, every refusal named, no vendor field decides, inconsistent input ends with exit 1', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'b3-admission-')), log = console.log, error = console.error;
  const FILES = { 'dates/listings.json': (l) => l.map((x) => x.dates), 'statements/listings.json': (l) => l.map((x) => x.listing), 'size/listings.json': (l) => [...l.map((x) => ({ board: 'x', ...x.size })), NO_CIK, { ticker: 'SMALL', cik: '0000000009' }],
    'dates/report.json': (l) => ({ asOf: opt.asOf, errors: [], linkedListings: l.length, notLinked: { withoutCik: ['ATVK'] } }), 'statements/report.json': () => ({ asOf: opt.asOf, errors: [], withdrawn: {}, notLinked: { withoutCik: ['ATVK'] } }),
    'size/report.json': () => ({ asOf: opt.asOf, floorUsd: 800000000 }), 'sector/report.json': () => ({ asOf: opt.asOf, errors: [], notLinked: { withoutCik: { onBoard: ['ATVK'], outside: 0 } } }),
    'release.json': () => release, 'map.json': () => ({ fetchedAt: '2026-05-16T21:55:07.348Z', byTicker: earlier }), 'changes.json': () => ({ changes }), 'readings.json': () => ({}) };
  // The real row of a listing without a CIK, cut.
  const NO_CIK = { ticker: 'ATVK', name: 'GlobalTek Ventures, Inc.', board: 'industrials', cik: null, evidence: { marketCap: { value: null, reason: 'no-cik' }, marketCapLowerBound: null }, proof: { status: 'not-proven', basis: null, reason: 'no-cik' } };
  const all = () => Object.values(structuredClone(cases));
  let runs = 0, said = '';
  /** One run in a folder of its own; change edits the content of single files, more are further arguments. */
  const run = (list, change = {}, more = [], again = null) => {
    const dir = again || path.join(root, String(++runs)), at = (...p) => path.join(dir, ...p);
    const put = (f, v) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)); };
    for (const [f, make] of Object.entries(FILES)) { const v = make(list); put(f, change[f] ? change[f](v) ?? v : v); }
    const firms = [...new Map(list.map((x) => [x.statement.cik, x.statement])).values()];
    put('statements/statements.ndjson.gz', zlib.gzipSync((change.firms ? change.firms(firms) : firms).map((x) => JSON.stringify(x)).join('\n') + '\n'));
    const cols = Object.keys(list[0].sector), rows = list.map((x) => cols.map((c) => '"' + String(x.sector[c]).replace(/"/g, '""') + '"'));
    put('sector/listings.csv', [cols, ...rows, ...(change.sector || [])].map((r) => r.join(',') + '\n').join(''));
    const args = ['--dates', at('dates'), '--statements', at('statements'), '--size', at('size'), '--sector', at('sector'), '--code-release', at('release.json'), '--earlier-map', at('map.json'),
      '--registrant-changes', at('changes.json'), '--readings', at('readings.json'), '--as-of', opt.asOf, '--fetched-at', opt.fetchedAt, '--out', at('out')];
    for (let i = 0; i < more.length; i += 2) { const k = args.indexOf(more[i]); if (k < 0) args.push(more[i], more[i + 1]); else args[k + 1] = more[i + 1]; }
    said = '';
    const code = main(args), out = (f) => (fs.existsSync(at('out', f)) ? fs.readFileSync(at('out', f), 'utf8') : null);
    return { code, dir, out, files: fs.existsSync(at('out')) ? fs.readdirSync(at('out')).sort() : [] };
  };
  try {
    console.log = () => {}; console.error = (m) => { said += m; };
    const a = run(all());
    assert.equal(a.code, 0, said);
    const rows = JSON.parse(a.out('listings.json')), report = JSON.parse(a.out('report.json')), dropped = a.out('dropped.csv').trim().split('\n'), n = all().length;
    assert.deepEqual(rows.map((r) => r.ticker), [...Object.keys(cases), 'ATVK']);
    assert.deepEqual([report.listings, report.withCik, report.withoutCik, report.admitted, report.refused, dropped.length - 1], [n + 1, n, 1, 5, n - 4, n - 4]);
    assert.ok(rows.every((r) => r.admitted || (r.failedPoints.length && r.failedPoints.every((f) => f.reasons.length))));
    assert.match(dropped.find((l) => l.startsWith('ACM,')), /nicht zugeordnet/);
    assert.match(dropped.find((l) => l.startsWith('ATVK,')), /GlobalTek.*industrials.*identifier: no-cik/);
    assert.equal(report.refusedPerPoint.identifier.reasons['no-cik'], 1);
    assert.deepEqual(report.overdue.map((o) => o.ticker), ['DRVN', 'GSHD']);
    assert.deepEqual([report.earlierMap.ageDays, report.earlierMap.differing.map((x) => x.ticker), report.earlierMap.notInMap.listings], [217, ['SUPN', 'XOM', 'XPRO'], Object.keys(cases).filter((t) => !earlier[t]).length]);
    // Every vendor field in the inputs turned upside down: the decisions stay byte for byte the same.
    const list = all();
    for (const x of list) { x.dates.board = 'vendor'; x.size.today = 1; Object.assign(x.sector, { boardToday: 'vendor', sectorToday: 'vendor', industryToday: 'vendor' }); }
    assert.equal(run(list).out('listings.json'), a.out('listings.json'));

    // Unreadable or inconsistent input is never an empty one.
    const json = (f, edit) => ({ [f]: edit }), A = cases.ADBE.dates.cik, extra = { ...cases.ADBE.listing, ticker: 'EXTRA' }, col = Object.keys(cases.ADBE.sector);
    const broken = [
      ['not JSON', json('dates/listings.json', () => '[{"ticker":'), /dates/],
      ['no size row', json('size/listings.json', () => []), /size: no rows/],
      ['another data day', json('statements/report.json', (v) => { v.asOf = '2026-12-18'; }), /statements: data day/],
      ['errors as an object', json('statements/report.json', (v) => { v.errors = { count: 7 }; }), /statements: its own report names errors/],
      ['errors as a number', json('size/report.json', (v) => { v.errors = 7; }), /size: its own report names errors/],
      ['errors in the list', json('dates/report.json', (v) => { v.errors = ['x']; }), /dates: its own report names errors/],
      ['count of the filing list', json('dates/report.json', (v) => { v.linkedListings++; }), /its report counts/],
      ['no listing at all', { ...json('dates/listings.json', () => []), ...json('dates/report.json', (v) => { v.linkedListings = 0; }) }, /dates: no rows/],
      ['size lacks a listing', json('size/listings.json', (v) => v.slice(1)), /size: ADBE missing/],
      ['statements lack a firm', { firms: (v) => v.slice(1) }, /statements: ADBE missing/],
      ['dates lack a listing of the statements', json('statements/listings.json', (v) => [...v, extra]), /dates: EXTRA of statements listings missing/],
      ['dates lack a board listing of the size', json('size/listings.json', (v) => [...v, { ...cases.ADBE.size, ticker: 'EXTRA', board: 'x' }]), /dates: EXTRA of size missing/],
      ['dates lack a started listing of the size', json('size/listings.json', (v) => [...v, { ...cases.ADBE.size, ticker: 'EXTRA', board: null, start: true }]), /dates: EXTRA of size missing/],
      ['a started listing stands in the size report without its mark', { ...json('dates/listings.json', (v) => v.map((x) => (x.ticker === 'ADBE' ? { ...x, board: null } : x))), ...json('size/listings.json', (v) => v.map((x) => (x.ticker === 'ADBE' ? { ...x, board: null } : x))) }, /size: ADBE without the start mark/],
      ['dates lack a board listing of the sector', { sector: [col.map((c) => ({ ticker: 'EXTRA', boardToday: 'x' })[c] || '')] }, /dates: EXTRA of sector missing/],
      ['dates lack a firm of the statements', { firms: (v) => [...v, { ...v[0], cik: '0000000009' }] }, /dates: firm 0000000009 of statements missing/],
      ['listings without a CIK not named', json('dates/report.json', (v) => { delete v.notLinked; }), /without a CIK/],
      ['listings without a CIK named nowhere', Object.fromEntries(['dates', 'statements', 'sector'].map((k) => [k + '/report.json', (v) => { delete v.notLinked; }])), /without a CIK/],
      ['listings without a CIK differ', json('statements/report.json', (v) => { v.notLinked.withoutCik = []; }), /without a CIK/],
      ['listings without a CIK differ in the sector', json('sector/report.json', (v) => { v.notLinked.withoutCik.onBoard = []; }), /without a CIK/],
      ['listing without a CIK has no size row', json('size/listings.json', (v) => v.filter((x) => x.ticker !== 'ATVK')), /size: ATVK missing/],
      ['another floor', json('size/report.json', (v) => { v.floorUsd = 1; }), /size: its report has the floor 1/],
      ['no floor', json('size/report.json', (v) => { delete v.floorUsd; }), /size: its report has the floor/],
      ['earlier map without a day', json('map.json', (v) => { delete v.fetchedAt; }), /earlier map/],
      ['earlier map as young as the data day', json('map.json', (v) => { v.fetchedAt = opt.asOf + 'T00:00:00Z'; }), /earlier map/],
      ['earlier map empty', json('map.json', (v) => { v.byTicker = {}; }), /earlier map/],
      ['read change without its accession number', json('changes.json', (v) => { v.changes = v.changes.map((c) => ({ ...c, accn: '' })); }), /registrant change/],
      ['read change with a long passage', json('changes.json', (v) => { v.changes = v.changes.map((c) => ({ ...c, passage: 'x '.repeat(16) })); }), /registrant change/],
      ['read changes without a list', json('changes.json', () => ({})), /registrant change/],
      ['readings as a list', json('readings.json', () => []), /readings/],
      ['reading under an unpadded CIK', json('readings.json', () => ({ [String(Number(A))]: { openExclusion: null, readers: [] } })), /readings/],
      ['reading of an unknown firm', json('readings.json', () => ({ '0000000009': { openExclusion: null, readers: [] } })), /readings/],
      ['reading without readers', json('readings.json', () => ({ [A]: { openExclusion: null } })), /readings/],
      ['reading without the exclusion answer', json('readings.json', () => ({ [A]: { readers: [] } })), /readings/],
    ];
    each(broken, (name, change, message) => { assert.equal(run(all(), change).code, 1); assert.match(said, message); });
    const cut = all();
    cut[0].sector = { ticker: 'ADBE', cik: A };
    assert.equal(run(cut).code, 1, 'columns missing');

    // A failed run marks the older output, the next good one takes the mark away.
    const bad = run(all(), json('size/listings.json', () => []), [], a.dir);
    assert.deepEqual([bad.code, bad.files.includes('NOT-CURRENT.txt'), bad.out('report.json') === a.out('report.json')], [1, true, true]);
    assert.deepEqual(run(all(), {}, [], a.dir).files, ['dropped.csv', 'listings.json', 'report.json']);
    // Wrong arguments.
    for (const more of [['--shares', 'x'], ['--fetched-at', '2031-01-01'], ['--as-of', '2031-01-01'], ['--as-of', '2026-02-30'], ['--out', '']]) assert.equal(run(all(), {}, more).code, 2, more.join(' '));
  } finally { console.log = log; console.error = error; fs.rmSync(root, { recursive: true, force: true }); }
});

process.exitCode = failed ? 1 : 0;
