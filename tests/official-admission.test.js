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

const opt = { asOf: '2026-12-19', fetchedAt: '2026-12-22' };
/** The gate's input for one real case, wired by the report script; edit changes the raw inputs first. */
function inputOf(t, edit, readings = {}) {
  const x = structuredClone(cases[t]);
  edit?.(x);
  const one = (k, v) => new Map([[k, v]]);
  return evidenceOf(x.dates, { listed: one(t, x.listing), firms: one(x.dates.cik, x.statement), size: one(t, x.size), sector: one(t, x.sector), release, readings,
    reports: { size: { floorUsd: 800000000 }, statements: { withdrawn: {} } } }, opt);
}
const decide = (t, edit, readings) => admission(inputOf(t, edit, readings));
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
  only('ADBE', 'size', /^below-floor:full-value-below-floor$/, (x) => { x.size = { ...structuredClone(cases.WLFC.size), cik: x.size.cik }; });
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
  assert.match(why(decide('ADBE', edit((q) => { q.revenue.days = 273; })), 'revenue'), /length-of-the-period/);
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

test('a half-year reporter passes with its real half-year and gets no quarters', () => {
  // Invented: no input carries half-years yet. The real quarter row gets the length and derivation of a half-year.
  const half = (edit) => decide('ADBE', (x) => {
    x.statement.halfYears = [x.statement.quarters[0], x.statement.quarters[4]].map((q) => ({ end: q.end, revenue: { ...q.revenue, days: 181, derivation: 'reported-6M' } }));
    x.statement.quarters = [];
    edit?.(x);
  });
  const r = half();
  assert.deepEqual([r.admitted, r.evidence.revenue.kind, r.evidence.revenue.proof.days], [true, 'half-year', 181]);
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
  const cik = cases.ACM.dates.cik, say = (reader, board, more) => ({ reader, board, accn: '0000000000-26-000001', passage: 'INVENTED FOR THE TEST', ...more });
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
  assert.equal(why(read([say('a', 'it-services'), say('b', 'it-services')], null, 'ADBE'), 'board'), 'industry-code-and-reading-differ');
  const silent = decide('ACM', null, { [cik]: { readers: [say('a', 'industrials'), say('b', 'industrials')] } });
  assert.equal(why(silent, 'board'), 'exclusions-not-checked', 'a reading must answer the exclusion question');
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
  assert.match(cells, /twelveMonths:operatingCashFlow/);
  const gone = { value: null, reason: 'withdrawn-by-issuer' };
  const onlySum = (x) => { x.statement.derived.ttm.revenue = { value: null, reason: 'quarter-4:withdrawn-by-issuer' }; };
  assert.equal(why(decide('ADBE', onlySum), 'withdrawn'), 'withdrawn-figure-in-a-needed-period:twelveMonths:revenue');
  assert.match(why(decide('ADBE', (x) => { x.statement.quarters[4].revenue = gone; }), 'withdrawn'), /revenue$/, 'year-ago quarter');
  assert.equal(decide('ADBE', (x) => { x.statement.quarters[5].revenue = gone; }).admitted, true, 'five quarters back');
  assert.match(why(decide('ADBE', (x) => { x.listing.withdrawn = { hold: null, notices: [{ accn: 'x', filed: '2026-10-01', state: 'notice-not-read' }] }; }), 'withdrawn'), /notice-open/);
});

test('report script: every listing once, no vendor field decides, exit codes 0, 1 and 2', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'b3-admission-'));
  const log = console.log, error = console.error;
  try {
    const all = Object.values(structuredClone(cases));
    const write = (list, name) => {
      const at = (...p) => path.join(root, name, ...p), put = (f, v) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)); };
      put('dates/listings.json', list.map((x) => x.dates)); put('dates/report.json', { asOf: opt.asOf, errors: [], linkedListings: list.length });
      put('statements/listings.json', list.map((x) => x.listing)); put('statements/report.json', { asOf: opt.asOf, errors: [], withdrawn: {} });
      put('statements/statements.ndjson.gz', zlib.gzipSync(list.map((x) => JSON.stringify(x.statement)).join('\n') + '\n'));
      put('size/listings.json', list.map((x) => x.size)); put('size/report.json', { asOf: opt.asOf, floorUsd: 800000000 });
      const cols = Object.keys(list[0].sector);
      put('sector/listings.csv', [cols, ...list.map((x) => cols.map((c) => '"' + String(x.sector[c]).replace(/"/g, '""') + '"'))].map((r) => r.join(',') + '\n').join('')); put('sector/report.json', { asOf: opt.asOf, errors: [] });
      put('release.json', release);
      return ['--dates', at('dates'), '--statements', at('statements'), '--size', at('size'), '--sector', at('sector'), '--code-release', at('release.json'), '--as-of', opt.asOf, '--fetched-at', opt.fetchedAt, '--out', at('out')];
    };
    let said = '';
    console.log = () => {}; console.error = (m) => { said = String(m); };
    const args = write(all, 'a'), read = (n, f) => fs.readFileSync(path.join(root, n, 'out', f), 'utf8');
    assert.equal(main(args), 0);
    const rows = JSON.parse(read('a', 'listings.json')), report = JSON.parse(read('a', 'report.json')), dropped = read('a', 'dropped.csv').trim().split('\n');
    assert.deepEqual(rows.map((r) => r.ticker), Object.keys(cases));
    assert.deepEqual([report.admitted, report.refused, dropped.length - 1], [3, all.length - 3, all.length - 3]);
    assert.ok(rows.every((r) => r.admitted || (r.failedPoints.length && r.failedPoints.every((f) => f.reasons.length))));
    assert.match(dropped.find((l) => l.startsWith('ACM,')), /nicht zugeordnet/);
    assert.deepEqual(report.overdue.map((o) => o.ticker), ['DRVN', 'GSHD']);
    // Every vendor field in the inputs turned upside down: the decisions stay byte for byte the same.
    for (const x of all) { x.dates.board = 'vendor'; x.size.today = 1; Object.assign(x.sector, { boardToday: 'vendor', sectorToday: 'vendor', industryToday: 'vendor' }); }
    assert.equal(main(write(all, 'b')), 0);
    assert.equal(read('b', 'listings.json'), read('a', 'listings.json'));
    // Unreadable or inconsistent input is never an empty one.
    const broken = (name, f, content) => { const b = write(all, name); fs.writeFileSync(path.join(root, name, f), content); return main(b); };
    assert.equal(broken('c', 'dates/listings.json', '[{"ticker":'), 1);
    assert.equal(broken('d', 'size/listings.json', '[]'), 1);
    assert.equal(broken('e', 'statements/report.json', JSON.stringify({ asOf: '2026-12-18' })), 1);
    assert.equal(broken('f', 'sector/listings.csv', 'ticker,cik\n'), 1);
    assert.equal(broken('g', 'size/listings.json', JSON.stringify(all.slice(1).map((x) => x.size))), 1);
    assert.match(said, /size: ADBE missing/, 'a listing one input lacks is named');
    const empty = write(all, 'h');
    fs.writeFileSync(path.join(root, 'h', 'dates/listings.json'), '[]');
    fs.writeFileSync(path.join(root, 'h', 'dates/report.json'), JSON.stringify({ asOf: opt.asOf, errors: [], linkedListings: 0 }));
    assert.equal(main(empty), 1, 'no listing at all is no result');
    assert.equal(main(args.slice(0, -2)), 2);
    assert.equal(main([...args, '--shares', 'x']), 2);
  } finally { console.log = log; console.error = error; fs.rmSync(root, { recursive: true, force: true }); }
});

process.exitCode = failed ? 1 : 0;
