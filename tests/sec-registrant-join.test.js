'use strict';
// tests/sec-registrant-join.test.js: two registrants of one firm on filed rows of Expro and Exxon Mobil (W17 s8).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { checkedChanges } = require('../lib/official-registrant.js');
const { readChange, reportsAlone, joinFacts, joinFilings, joinWithdrawn, markRegistrant } = require('../lib/sec-registrant-join.js');
const { predecessor, knownOf } = require('../scripts/sec-official-report.js');
const precision = require('../scripts/filed-precision-report.js');

const { expro, exxonAssets } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-registrant-join', 'reports.json'), 'utf8'));
const CHANGES = checkedChanges(require('../configs/registrant-changes.json')), AS_OF = '2026-12-19', OLD = '0001575828', NEW = '0002126198', XOM = '0002115436';
const FORTH = '0001437749-26-004727', LAST_OLD = '0001437749-26-014876', FIRST_NEW = '0001437749-26-024670', NEWEST = '0001437749-26-034661';
const changeOf = (cik) => readChange(CHANGES, cik, AS_OF).change, copy = structuredClone;
const facts = (cik, rows, unit = 'USD') => ({ cik: Number(cik), facts: { 'us-gaap': { Assets: { units: { [unit]: rows } } } } });
const exxon = (old, now, asOf = AS_OF) => joinFacts(changeOf(XOM), facts('0000034088', old), facts(XOM, now), asOf);

test('only a read change with the old registrant as accounting predecessor names a pair, from its day on', () => {
  assert.equal(readChange(CHANGES, NEW, AS_OF).change.oldCik, OLD);
  assert.equal(readChange(CHANGES, NEW, AS_OF).refused, null);
  assert.equal(readChange(CHANGES, NEW, '2026-07-12'), null, 'the day before the change');
  assert.equal(readChange(CHANGES, '0000320193', AS_OF), null);
  const own = CHANGES.filter((c) => c.newCik === NEW);
  assert.equal(readChange([{ ...own[0], accountingPredecessor: '0000000009' }], NEW, AS_OF).refused.reason, 'another-accounting-predecessor');
  assert.equal(readChange([...own, { ...own[0], oldCik: '0000000009' }], NEW, AS_OF).refused.reason, 'several-predecessors');
});
test('Exxon Mobil and Expro: total assets of 31 December 2025 agree to the unit and join the two', () => {
  const x = exxon(exxonAssets.old, exxonAssets.now), e = joinFacts(changeOf(NEW), expro.old.facts, expro.now.facts, AS_OF);
  assert.deepEqual([x.joined, x.cik, x.proof], [true, '0000034088', { line: 'Assets', end: '2025-12-31', unit: 'USD', accnsBefore: ['0000034088-26-000045', '0000034088-26-000067'], accnsAfter: ['0000034088-26-000093', '0002115436-26-000020'], value: 448980000000 }]);
  assert.deepEqual([e.joined, e.proof.value, e.proof.end], [true, 2259435000, '2025-12-31']);
  assert.equal(e.facts.cik, expro.now.facts.cik, 'the firm keeps the number of today');
  assert.deepEqual([...new Set(e.facts.facts['us-gaap'].NetIncomeLoss.units.USD.map((f) => f.accn))].sort(), [FORTH, LAST_OLD, FIRST_NEW, NEWEST]);
});
test('without the proof the two stay apart, each with its reason and without figures', () => {
  const { old, now } = exxonAssets, off = (rows, by = 1e6) => rows.map((f) => (f.end === '2025-12-31' ? { ...f, val: f.val + by } : f)), reason = (r) => [r.joined, r.reason, r.facts];
  assert.deepEqual(reason(exxon(old, off(now))), [false, 'predecessor-figures-differ', undefined], 'one million of 449 billion is another amount');
  assert.deepEqual(reason(exxon(old, off(now, 1))), [false, 'predecessor-figures-differ', undefined]);
  assert.deepEqual(reason(exxon([old[0], old[1], ...off([old[2]]), old[3]], now)), [false, 'predecessor-figures-differ', undefined], 'the old registrant filed two amounts itself');
  assert.deepEqual(reason(exxon(old, now.filter((f) => f.end > '2026-01-01'))), [false, 'no-common-balance-date', undefined]);
  assert.deepEqual(reason(exxon(old, now.map((f) => ({ ...f, form: '8-K' })))), [false, 'no-common-balance-date', undefined], 'only periodic reports prove');
  assert.deepEqual(reason(exxon(old, now, '2026-08-02')), [false, 'no-common-balance-date', undefined], 'no report of the new registrant on the data day');
  assert.deepEqual(reason(joinFacts(changeOf(XOM), facts('0000034088', old), facts(XOM, now, 'EUR'), AS_OF)), [false, 'no-common-balance-date', undefined], 'another currency');
  assert.deepEqual(reason(joinFacts(changeOf(XOM), null, facts(XOM, now), AS_OF)), [false, 'predecessor-not-on-disk', undefined]);
  assert.deepEqual(reason(joinFacts(changeOf(XOM), facts('0000034088', old), null, AS_OF)), [false, 'no-figures-of-the-new-registrant', undefined]);
  assert.throws(() => joinFacts(changeOf(XOM), facts('0000000009', old), facts(XOM, now), AS_OF), /companyfacts of 0000000009 instead of 0000034088/);
});
test('the day of the change decides whose report counts, not the accession number', () => {
  const [, , , last] = exxonAssets.old, onDay = { ...last, accn: '0000034088-26-000099', end: '2026-05-31', filed: '2026-07-01', val: 3 }, early = { ...exxonAssets.now[0], accn: '0002115436-26-000001', filed: '2026-07-01', val: 2 };
  const r = exxon([...exxonAssets.old, onDay], [...exxonAssets.now, early]), accns = r.facts.facts['us-gaap'].Assets.units.USD.map((f) => f.accn);
  assert.equal(r.joined, true);
  assert.deepEqual([accns.includes(onDay.accn), accns.includes(early.accn), accns.includes('0000034088-26-000093')], [true, false, true], 'on the day itself the old one counts');
  const list = joinFilings(changeOf(XOM), [{ accn: 'o', filed: '2026-05-04' }, { accn: 'same', filed: '2026-08-03' }], [{ accn: 'same', filed: '2026-08-03' }, { accn: 'e', filed: '2026-06-30' }]);
  assert.deepEqual(list.map((f) => f.accn), ['same', 'o'], 'a report filed under both numbers stands there once');
});
test('a report the old registrant files alone after the change leaves the two apart, for nobody reads what it corrects', () => {
  const [, , , last] = exxonAssets.old, late = { ...last, accn: '0000034088-26-000099', form: '10-K/A', filed: '2026-07-02' }, both = { ...late, accn: exxonAssets.now[0].accn };
  assert.deepEqual([exxon([...exxonAssets.old, late], exxonAssets.now).reason, exxon([...exxonAssets.old, both], exxonAssets.now).joined], ['predecessor-still-reports-alone', true], 'one filed under both numbers is read under the new one');
  assert.equal(exxon([...exxonAssets.old, { ...late, form: '8-K' }], exxonAssets.now).joined, true);
  assert.equal(exxon([...exxonAssets.old, { ...late, filed: '2026-12-20' }], exxonAssets.now).joined, true, 'not known on the data day');
  assert.equal(reportsAlone(changeOf(XOM), [{ accn: 'a', form: '10-Q', filed: '2026-08-04' }], [], AS_OF), true);
});
test('a merger or a fresh start is not joined, and two shells with total assets of zero prove nothing', () => {
  const own = CHANGES.find((c) => c.newCik === NEW);
  for (const kind of ['fresh-start', 'reorganization-with-acquisition']) assert.equal(readChange([{ ...own, kind }], NEW, AS_OF).refused.reason, 'kind-of-change-not-joined');
  const none = (rows) => rows.map((f) => ({ ...f, val: 0 })); assert.equal(exxon(none(exxonAssets.old), none(exxonAssets.now)).reason, 'no-common-balance-date');
  const twice = (rows, val) => [...rows, { ...rows[0], end: '2020-12-31', val }]; assert.equal(exxon(twice(exxonAssets.old, 1), twice(exxonAssets.now, 2)).proof.end, '2025-12-31', 'the newest common day proves');
});
test('withdrawal notices of both count, one filed under both only once', () => {
  const now = { hold: null, rules: [{ notice: 'n' }], notices: [{ accn: 'n' }] }, old = { hold: null, rules: [{ notice: 'n' }, { notice: 'o' }], notices: [{ accn: 'n' }, { accn: 'o' }] };
  assert.deepEqual(joinWithdrawn(now, old), { hold: null, rules: [{ notice: 'n' }, { notice: 'o' }], notices: [{ accn: 'n' }, { accn: 'o' }] });
});
test('every accession number gets the registrant it counts under', () => {
  const cell = { value: 1, accn: 'b', parts: [{ accn: 'a' }, { accn: 'b' }], accns: ['a', 'b'] };
  assert.deepEqual(markRegistrant({ quarters: [{ revenue: cell }] }, new Set(['a']), { oldCik: 'OLD', newCik: 'NEW' }).quarters[0].revenue, { value: 1, accn: 'b', cik: 'NEW', parts: [{ accn: 'a', cik: 'OLD' }, { accn: 'b', cik: 'NEW' }], accns: ['a', 'b'], ciks: ['OLD', 'NEW'] });
});

const gz = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, zlib.gzipSync(typeof data === 'string' ? data : JSON.stringify(data))); };
/** Runs the statement reader on Expro alone. */
function run(dir, { old = expro.old, now = expro.now, join = true } = {}) {
  const p = (...x) => path.join(dir, ...x), put = (root, cik, s) => { gz(p(root, 'facts', cik + '.json.gz'), s.facts); gz(p(root, 'subs', cik + '.json.gz'), s.subs); gz(p(root, 'print', cik, '2026q3.json.gz'), s.print); };
  fs.rmSync(p('old'), { recursive: true, force: true }); put('sec', NEW, now); fs.mkdirSync(p('old'), { recursive: true }); fs.mkdirSync(p('snaps'), { recursive: true });
  if (old) put('old', OLD, old);
  fs.writeFileSync(p('sec', 'ciks.json'), JSON.stringify({ ciks: { [NEW]: ['XPRO'] } })); fs.writeFileSync(p('u.json'), JSON.stringify({ rows: [{ t: 'XPRO', b: 'energy' }] }));
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'sec-official-report.js'), '--sec', p('sec'), '--universe', p('u.json'), '--snapshots', p('snaps'), '--as-of', AS_OF, '--print', p('sec', 'print'), '--out', p('out'), '--workers', '1', ...(join ? ['--predecessors', p('old')] : [])], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { firm: JSON.parse(zlib.gunzipSync(fs.readFileSync(p('out', 'statements.ndjson.gz'))).toString('utf8').trim()), report: JSON.parse(fs.readFileSync(p('out', 'report.json'), 'utf8')), listing: JSON.parse(fs.readFileSync(p('out', 'listings.json'), 'utf8'))[0] };
}
const inDir = (fn) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'registrant-join-')); try { fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); } };

test('a run with the old registrant gives Expro its year 2025; every figure keeps its registrant and its link', () => inDir((dir) => {
  const { firm, report, listing } = run(dir), [year] = firm.years, cell = (c) => [c.value, c.accn, c.cik];
  assert.deepEqual([year.end, cell(year.operatingIncome), cell(year.netIncome), cell(year.operatingCashFlow)], ['2025-12-31', [81138000, FORTH, OLD], [51686000, FORTH, OLD], [210172000, FORTH, OLD]]);
  assert.deepEqual([firm.cik, firm.quarters[0].end, cell(firm.quarters[0].revenue)], [NEW, '2026-09-30', [439943000, NEWEST, NEW]]);
  assert.deepEqual(cell(firm.quarters.find((q) => q.end === '2026-03-31').revenue), [367573000, LAST_OLD, OLD]);
  assert.equal(firm.predecessor.proof.value, 2259435000);
  assert.deepEqual(report.predecessors.map((x) => [x.ticker, x.joined, x.cik]), [['XPRO', true, OLD]]);
  assert.deepEqual(listing.figures.operatingCashFlow.links, ['https://www.sec.gov/Archives/edgar/data/1575828/000143774926004727/xpro20251231_10k.htm']);
  assert.deepEqual(listing.figures.revenue.links, ['https://www.sec.gov/Archives/edgar/data/2126198/000143774926034661/xprol20260930_10q.htm']);
}));
test('a report of the old registrant that its figures lack is named as missing', () => inDir((dir) => {
  const old = copy(expro.old); for (const x of Object.values(old.facts.facts['us-gaap'])) for (const [u, rows] of Object.entries(x.units)) x.units[u] = rows.filter((r) => r.accn !== LAST_OLD);
  const { firm } = run(dir, { old }), cell = firm.quarters.find((q) => q.end === '2026-03-31').revenue;
  assert.deepEqual([firm.predecessor.joined, cell.value, cell.reason], [true, null, 'filing-not-in-companyfacts']);
}));
test('without the option, without the files and without agreement the firm keeps its own reports alone', () => inDir((dir) => {
  const plain = run(dir, { join: false });
  assert.deepEqual([plain.firm.years.length, 'predecessor' in plain.firm, 'predecessors' in plain.report, 'cik' in plain.firm.quarters[0].revenue], [0, false, false, false]);
  const same = (r, reason) => { const { predecessor, ...rest } = r.firm; assert.deepEqual([predecessor.joined, predecessor.reason], [false, reason]); assert.deepEqual(rest, plain.firm); };
  same(run(dir, { old: null }), 'predecessor-not-on-disk');
  const other = copy(expro.old); for (const f of other.facts.facts['us-gaap'].Assets.units.USD) f.val += 1000;
  same(run(dir, { old: other }), 'predecessor-figures-differ');
}));
test('the filing list of the old registrant must hold its reports and show none filed alone later', () => inDir((dir) => {
  const listed = (fn) => { const old = copy(expro.old), r = old.subs.filings.recent; fn(r); return run(dir, { old }).firm; };
  const short = listed((r) => { const i = r.accessionNumber.indexOf(FORTH); assert.ok(i >= 0); for (const k of Object.keys(r)) r[k].splice(i, 1); });
  assert.deepEqual([short.predecessor.joined, short.predecessor.reason, short.years.length], [false, 'predecessor-filing-list-too-short', 0]);
  const alone = listed((r) => { for (const [k, v] of Object.entries({ accessionNumber: 'x', form: '10-K/A', filingDate: '2026-09-01', reportDate: '2025-12-31', items: '', primaryDocument: 'x.htm' })) r[k].push(v); });
  assert.deepEqual([alone.predecessor.reason, alone.years.length], ['predecessor-still-reports-alone', 0]);
}));
test('an old registrant whose own history is unclear, or whose reports were withdrawn, adds nothing', () => inDir((dir) => {
  const withEvent = (filed, items) => { const old = copy(expro.old), r = old.subs.filings.recent; for (const [k, v] of Object.entries({ accessionNumber: 'x-' + filed, form: '8-K', filingDate: filed, reportDate: filed, items, primaryDocument: 'x.htm' })) r[k].push(v); return old; };
  const bought = withEvent('2026-03-02', '2.01,5.01,9.01'); bought.subs.formerNames = [{ name: 'Another Business', from: '2020-01-01T00:00:00.000Z', to: '2026-03-02T00:00:00.000Z' }];
  const renamed = run(dir, { old: bought }).firm;
  assert.deepEqual([renamed.predecessor.joined, renamed.predecessor.reason, renamed.years.length], [false, 'predecessor:name-change-with-acquisition-or-change-in-control', 0]);
  const pulled = run(dir, { old: withEvent('2026-03-02', '4.02') }).firm;
  assert.deepEqual([pulled.predecessor.joined, pulled.predecessor.reason, pulled.years.length], [false, 'predecessor:notice-not-read', 0]);
}));
test('beside the figures both registrants count: reports, notices, read row names, splits; a refused change adds nothing', () => {
  const notice = { notice: 'n', from: '2025-05-01' }, of = (cik) => ({ found: { cik }, change: changeOf(NEW), reports: [{ accn: LAST_OLD, filed: '2026-05-05' }], withdrawn: { hold: null, rules: [notice], notices: [{ accn: 'n' }] } });
  const joined = knownOf(NEW, expro.now.subs, AS_OF, of('0001494259')), alone = knownOf(NEW, expro.now.subs, AS_OF, null); // CarGurus: a read row name; Canadian Pacific: a split
  assert.deepEqual([joined.filings.map((f) => f.accn), joined.withdrawn.rules, joined.readings.map((x) => x.ticker)], [[FIRST_NEW, NEWEST, LAST_OLD], [notice], ['CARG']]);
  assert.deepEqual([alone.filings.map((f) => f.accn), alone.withdrawn.rules, alone.readings, alone.splits], [[FIRST_NEW, NEWEST], [], [], []]);
  assert.deepEqual(knownOf(NEW, expro.now.subs, AS_OF, of('0000016875')).splits.map((x) => x.factor), [5]);
  const other = [{ ...changeOf(NEW), accountingPredecessor: '0000000009' }];
  assert.deepEqual(predecessor({ predecessors: 'nowhere', asOf: AS_OF }, NEW, expro.now.facts, other), { found: { joined: false, cik: OLD, change: changeOf(NEW).accn, reason: 'another-accounting-predecessor' } });
});
test('the rounding step looks for the report of an old registrant in the folder of that registrant', () => inDir((dir) => {
  const p = (...x) => path.join(dir, ...x), cell = (accn, cik, start, end, value) => ({ value, unit: 'USD', start, end, accn, ...(cik && { cik }), concept: 'us-gaap:NetIncomeLoss', filed: '2026-05-05', step: 1000 });
  const statements = (cik) => { fs.mkdirSync(p('st'), { recursive: true }); fs.writeFileSync(p('st', 'listings.json'), JSON.stringify([{ ticker: 'XPRO', cik: NEW }])); gz(p('st', 'statements.ndjson.gz'), JSON.stringify({ cik: NEW, asOf: AS_OF, status: 'ok', quarters: [{ end: '2026-03-31', ...Object.fromEntries(['revenue', 'grossProfit', 'operatingIncome', 'operatingCashFlow', 'capex'].map((l) => [l, { value: null, reason: 'not-in-filing' }])), netIncome: cell(LAST_OLD, cik, '2026-01-01', '2026-03-31', -1000000) }], years: [] })); };
  gz(p('dcml', '2026q1.json.gz'), { columns: { sub: ['adsh', 'filed'], num: ['adsh', 'tag', 'version', 'ddate', 'qtrs', 'uom', 'value', 'dcml', 'iprx', 'durp', 'datp', 'dimh', 'coreg'] }, sub: [['z', '20260101']], num: [['z', 'NetIncomeLoss', 'us-gaap/2025', '20251231', 4, 'USD', 1, 0, 0, 0, 0, '', '']] });
  gz(p('inst', OLD, LAST_OLD + '.xml.gz'), '<xbrl xmlns="http://www.xbrl.org/2003/instance" xmlns:us-gaap="http://fasb.org/us-gaap/2025"><context id="c"><entity><identifier scheme="http://www.sec.gov/CIK">' + OLD + '</identifier></entity><period><startDate>2026-01-01</startDate><endDate>2026-03-31</endDate></period></context><unit id="u"><measure>iso4217:USD</measure></unit><us-gaap:NetIncomeLoss contextRef="c" unitRef="u" decimals="-3">-1000000</us-gaap:NetIncomeLoss></xbrl>');
  const log = console.log, error = console.error, go = (cik) => { statements(cik); console.log = console.error = () => {}; try { return precision.main(['--statements', p('st'), '--precision', p('dcml'), '--instances', p('inst'), '--out', p('rnd')]); } finally { console.log = log; console.error = error; } };
  assert.equal(go(OLD), 0);
  assert.deepEqual([JSON.parse(fs.readFileSync(p('rnd', 'report.json'), 'utf8')).input.fromInstances, JSON.parse(fs.readFileSync(p('rnd', 'missing-filings.json'), 'utf8'))], [1, []]);
  assert.equal(go(null), 1, 'under the number of today nothing lies there');
}));
