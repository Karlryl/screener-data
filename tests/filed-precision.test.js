'use strict';
// tests/filed-precision.test.js: filed precision of US figures and what may be derived from it (W17 b2, shadow). Reads the fixtures in
// tests/fixtures/filed-precision, which are rows cut unchanged from the real inputs, and writes only into a temporary folder.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const P = require('../lib/filed-precision.js');
const ROOT = path.resolve(__dirname, '..'), FIX = path.join(__dirname, 'fixtures', 'filed-precision');
const FIRMS = JSON.parse(fs.readFileSync(path.join(FIX, 'firms.json'), 'utf8')), SINGLE = JSON.parse(fs.readFileSync(path.join(FIX, 'single-filings.json'), 'utf8'));
const factsOf = (f) => f.num.map(P.factReader(f.columns.num));
const STORE = P.precisionStore(factsOf(FIRMS), { filings: FIRMS.sub.map((s) => s[0]) }), ONE = P.precisionStore(factsOf(SINGLE));
const firm = (ticker) => FIRMS.firms.find((f) => f.cik === FIRMS.listings.find((l) => l.ticker === ticker).cik);
const cellOf = (ticker, line, end, table = 'quarters') => firm(ticker)[table].find((r) => r.end === end)[line];
/** The facts of a cell with their filed precision, as the wiring would hand them over. */
const facts = (c, store = STORE) => (c.parts || [{ ...c, val: c.value }]).map((p) => { const f = { accn: p.accn, concept: c.concept, start: p.start, end: p.end, unit: c.unit, value: p.val }; return { ...f, precision: P.precisionOf(store, f) }; });
const figure = (c) => { const f = facts(c); return c.parts ? P.deriveFigure(f[0], f.slice(1)) : P.printedFigure(f[0]); };
const UEC = () => facts(cellOf('UEC', 'operatingCashFlow', '2025-07-31'));

test('the rounded dates of the data set give the printed start and end of every kind of period', () => {
  const at = (concept, value) => factsOf(SINGLE).filter((f) => f.concept === concept && f.value === value).map((f) => [f.start, f.end, f.decimals])[0];
  assert.deepEqual(at('RevenueFromContractWithCustomerExcludingAssessedTax', 26536881000), ['2022-07-03', '2023-07-01', -3], 'a year of 52 weeks that ends a day after the month');
  assert.deepEqual(at('RevenueFromContractWithCustomerExcludingAssessedTax', 19534679000), ['2020-06-28', '2021-07-03', -3], 'a year of 53 weeks');
  assert.deepEqual(at('WeightedAverageNumberOfDilutedSharesOutstanding', 212238117), ['2023-07-01', '2023-09-30', 0]);
  assert.deepEqual(at('PaymentsForConstructionInProcess', 252300000), ['2026-01-01', '2026-09-30', -5]);
});

test('decimals: exact, not stated and unreadable are three things', () => {
  assert.deepEqual(['32767', 'INF', '-32768', '', null, '-6', '2'].map(P.readDecimals), [Infinity, Infinity, null, null, null, -6, 2]);
  assert.throws(() => P.readDecimals('about'), /unreadable decimals/);
});

test('United Energy, real: a year in thousands less nine months in millions carries both roundings, not the smaller one twice', () => {
  const [year, nine] = UEC(), q = P.deriveFigure(year, [nine]);
  assert.deepEqual([year.precision.halfUnit, nine.precision.halfUnit], [500, 500000]);
  assert.deepEqual([q.state, q.value, q.reason, q.derived, q.uncertainty], ['too-rough', null, 'rounding-uncertainty-too-large', -23458000, 500500]);
  assert.deepEqual(q.parts.map((p) => [p.sign, p.accn, p.precision.source.accn]), [[1, year.accn, year.accn], [-1, nine.accn, nine.accn]]);
});

test('Genesis Energy, real: figures filed as exact stay exact, whatever zeros they end in', () => {
  const c = cellOf('GEL', 'netIncome', '2026-03-31'), [f] = facts(c);
  assert.deepEqual([c.value, f.precision.decimals, f.precision.halfUnit], [6800000, Infinity, 0]);
  const q = figure(cellOf('GEL', 'netIncome', '2025-12-31'));
  assert.deepEqual([q.state, q.value, q.uncertainty], ['exact', 19871000, 0]);
});

test('the limit of one percent holds at the limit and not beyond', () => {
  const [year, nine] = UEC(), at = (value) => P.deriveFigure({ ...year, value: nine.value + value }, [nine]).state;
  assert.deepEqual([at(50050000), at(50049999)], ['usable', 'too-rough']);
});

test('the same fact of the same filing cancels out: twelve months of cumulative cash flows keep only what is left', () => {
  // Oracle, real: Q4 = year - 9M, Q3 = 9M - 6M, Q2 = 6M - 3M, Q1 printed; everything but the year goes away.
  const cells = ['2026-05-31', '2026-02-28', '2025-11-30', '2025-08-31'].map((e) => figure(cellOf('ORCL', 'capex', e))), year = cellOf('ORCL', 'capex', '2026-05-31', 'years');
  const sum = P.sumFigures(cells);
  assert.deepEqual([sum.value, sum.uncertainty, sum.state], [year.value, 500000, 'usable']);
  const [f] = facts(cells[0].parts ? cellOf('ORCL', 'capex', '2026-02-28') : null);
  assert.deepEqual([P.deriveFigure(f, [f]).uncertainty, P.deriveFigure(f, [f]).state], [0, 'exact']);
});

test('equal amounts from two filings are two roundings and never cancel', () => {
  // United Energy prints the year to July 2025 in its report of 2025 and again, unchanged, in that of 2026.
  const [year] = UEC(), again = factsOf(FIRMS).find((f) => f.concept === year.concept && f.start === year.start && f.end === year.end && f.accn !== year.accn);
  assert.equal(again.value, year.value);
  const other = { ...again, precision: P.precisionOf(STORE, again) }, q = P.deriveFigure(year, [other]);
  assert.deepEqual([q.state, q.derived, q.uncertainty], ['too-rough', 0, 1000]);
});

test('Oracle, real: a filing we have not downloaded empties a derived quarter and keeps a printed one', () => {
  const capex = cellOf('ORCL', 'capex', '2026-11-30'), q = figure(capex), income = figure(cellOf('ORCL', 'netIncome', '2026-11-30'));
  assert.deepEqual([q.state, q.value, q.reason, q.derived], ['unknown-precision', null, 'precision-not-stated', 30825000000]);
  assert.deepEqual([income.value, income.uncertainty, income.state], [4958000000, null, 'printed']);
  assert.equal(P.lookUp(STORE, facts(capex)[0]).cause, 'filing-not-in-input');
  // A company that states none is another cause: the same filing with its decimals taken out.
  const [year, nine] = UEC(), bare = P.precisionStore(factsOf(FIRMS).map((f) => (f.accn === nine.accn ? { ...f, decimals: null } : f)));
  assert.equal(P.lookUp(bare, nine).cause, 'decimals-not-stated');
  assert.equal(P.deriveFigure(year, [{ ...nine, precision: P.precisionOf(bare, nine) }]).reason, 'precision-not-stated');
});

test('an unknown part does no harm where it cancels out', () => {
  const [year, nine] = UEC(), unknown = { ...nine, precision: null };
  const printed = P.printedFigure(facts(cellOf('UEC', 'operatingCashFlow', '2024-10-31'))[0]);
  const rest = P.deriveFigure(unknown, printed.parts), sum = P.sumFigures([P.deriveFigure(year, [unknown]), rest, printed, printed]);
  assert.equal(P.deriveFigure(year, [unknown]).state, 'unknown-precision');
  assert.notEqual(sum.state, 'unknown-precision');
  assert.equal(sum.derived ?? sum.value, year.value + printed.value);
});

test('a sum needs four quarters and keeps to half a percent', () => {
  const four = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31'].map((e) => figure(cellOf('HUBS', 'netIncome', e)));
  assert.equal(P.sumFigures(four.slice(1)).reason, 'not-four-quarters');
  assert.equal(P.sumFigures(four).state, 'usable');
  const rough = (value) => P.sumFigures(four.map((c, i) => (i ? P.printedFigure({ ...c.parts[0], end: 'x' + i, value: 0 }) : P.printedFigure({ ...c.parts[0], value })))).state;
  assert.deepEqual([rough(400000), rough(399999)], ['usable', 'too-rough'], 'four half thousands are 2,000');
});

test('HubSpot, real: a year fits its quarters within the half units and one unit more does not', () => {
  const ends = ['2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31'], check = (line, more = 0) => {
    const [f] = facts(cellOf('HUBS', line, '2025-12-31', 'years')), cells = ends.map((e) => figure(cellOf('HUBS', line, e)));
    // The year of the check is taken from a filing of its own, so that it does not cancel against the year inside the fourth quarter.
    return P.yearCheck(P.printedFigure(more === 0 ? f : { ...f, accn: 'another-report', value: f.value + more }), cells);
  };
  assert.deepEqual([check('netIncome').state, check('netIncome').allowed], ['fits', 2000]);
  const oi = check('operatingIncome');
  assert.deepEqual([oi.state, oi.difference, oi.allowed], ['does-not-fit', -3000, 2000], '0.04 percent of the year, but more than rounding');
  const off = check('netIncome').difference, limit = 3000; // two more half thousands: the year of the other report and the year inside the fourth quarter
  assert.deepEqual([check('netIncome', limit - off).state, check('netIncome', limit - off + 1000).state], ['fits', 'does-not-fit']);
});

test('a year check needs four quarters and a precision for everything that is left', () => {
  const ends = ['2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31'], cells = ends.map((e) => figure(cellOf('HUBS', 'netIncome', e))), [f] = facts(cellOf('HUBS', 'netIncome', '2025-12-31', 'years'));
  assert.equal(P.yearCheck(P.printedFigure(f), cells.slice(1)).state, 'not-checkable');
  assert.deepEqual([P.yearCheck(P.printedFigure(f), [cells[0], P.printedFigure({ ...cells[1].parts[0], precision: null }), cells[2], cells[3]])].map((x) => [x.state, x.reason])[0], ['not-checkable', 'precision-not-stated']);
  const three = facts(cellOf('HUBS', 'netIncome', '2025-12-31', 'years')).concat(cells.slice(1).map((c) => c.parts[0])), q4 = P.deriveFigure(three[0], three.slice(1));
  assert.deepEqual([P.yearCheck(P.printedFigure(f), [q4, ...cells.slice(1)])].map((x) => [x.state, x.identity])[0], ['fits', true], 'a year less its three quarters proves nothing');
});

test('binary fractions of cents are no difference', () => {
  const f = (value, end) => ({ accn: 'a', concept: 'Revenues', start: null, end, unit: 'USD', value, precision: { halfUnit: 0 } });
  assert.notEqual(0.1 + 0.2 + 0.3 + 0.4 - 1.1, -0.1);
  assert.equal(P.yearCheck(P.printedFigure(f(0.7, 'y')), [0.1, 0.2, 0.3, 0.1].map((v, i) => P.printedFigure(f(v, 'q' + i)))).state, 'fits');
});

test('NCR Voyix, real: a profit that may be a loss gives no margin, and a figure that may be zero no divisor', () => {
  const zero = figure(cellOf('VYX', 'netIncome', '2025-06-30')), cash = figure(cellOf('VYX', 'operatingCashFlow', '2025-06-30'));
  assert.deepEqual([zero.value, zero.uncertainty], [0, 500000]);
  assert.deepEqual(P.safeRatio(zero, cash), { value: null, reason: 'sign-not-certain' });
  assert.equal(P.safeRatio(zero, cash, { signMatters: false }).value, 0);
  assert.deepEqual(P.safeRatio(cash, zero), { value: null, reason: 'denominator-near-zero' });
  assert.deepEqual(P.safeGrowth(cash, zero), { value: null, reason: 'denominator-near-zero' });
  const at = (value) => P.safeRatio(cash, { ...zero, value }).reason || 'stands';
  assert.deepEqual([at(500000), at(-500000), at(500001)], ['denominator-near-zero', 'denominator-near-zero', 'stands']);
});

test('growth: percent, only between certainly positive figures of known precision', () => {
  const now = figure(cellOf('HUBS', 'revenue', '2026-09-30')), ago = figure(cellOf('HUBS', 'revenue', '2025-09-30')), g = P.safeGrowth(now, ago);
  assert.equal(g.value.toFixed(6), ((now.value / ago.value - 1) * 100).toFixed(6));
  assert.ok(g.uncertainty > 0 && g.uncertainty < 0.001);
  assert.equal(P.safeGrowth(now, figure(cellOf('HUBS', 'netIncome', '2025-06-30'))).reason, 'not-positive');
  assert.equal(P.safeGrowth({ ...now, uncertainty: null }, ago).reason, 'precision-not-stated');
  assert.equal(P.safeRatio(P.deriveFigure(UEC()[0], [UEC()[1]]), now).reason, 'rounding-uncertainty-too-large');
});

test('Avnet, real: two precisions for one value give the coarser one; a second value counts only if it agrees', () => {
  const year = { accn: '0000008858-23-000029', start: '2022-07-03', end: '2023-07-01', unit: 'USD' };
  const oi = P.precisionOf(ONE, { ...year, concept: 'OperatingIncomeLoss', value: 1186800000 });
  assert.deepEqual([oi.decimals, oi.halfUnit, oi.ambiguous], [-5, 50000, true]);
  const sales = { ...year, concept: 'RevenueFromContractWithCustomerExcludingAssessedTax', value: 26536881000 };
  const twice = P.lookUp(ONE, sales); // 26,536,881 thousand on the statement, 26,536.9 million in a note
  assert.deepEqual([twice.cause, twice.precision.halfUnit, twice.precision.ambiguous], [null, 50000, true]);
  const far = P.precisionStore([...factsOf(SINGLE), { ...sales, value: 27000000000, decimals: -3 }]);
  assert.equal(P.lookUp(far, sales).cause, 'two-values-filed');
  const silent = P.precisionStore([{ ...sales, decimals: -3 }, { ...sales, value: 26536900000, decimals: null }]);
  assert.equal(P.lookUp(silent, sales).cause, 'two-values-filed', 'a second amount of unknown precision settles nothing');
});

test('the instance of a filing gives the same facts as the data set, before the month is out', () => {
  const context = (id, cik, dates, more = '') => `<context id="${id}"><entity><identifier scheme="x">${cik}</identifier>${more}</entity><period>${dates}</period></context>`;
  const year = '<startDate>2025-11-01</startDate><endDate>2026-10-31</endDate>';
  const xml = '<?xml version="1.0"?><xbrl xmlns="http://www.xbrl.org/2003/instance" xmlns:g="http://fasb.org/us-gaap/2026" xmlns:abc="http://abc.com/2026">' +
    context('y', '0000000007', year) + context('b', '0000000007', '<instant>2026-10-31</instant>') + context('s', '0000000007', year, '<segment>part</segment>') + context('o', '0000000008', year) +
    '<unit id="u"><measure>iso4217:USD</measure></unit>' +
    '<g:Revenues contextRef="y" decimals="-6" unitRef="u">5000000</g:Revenues><g:Revenues contextRef="s" decimals="-3" unitRef="u">1</g:Revenues><g:Revenues contextRef="o" decimals="-3" unitRef="u">2</g:Revenues>' +
    '<abc:Special contextRef="y" decimals="INF" unitRef="u">12.5</abc:Special><g:Assets contextRef="b" unitRef="u">9</g:Assets><g:Nothing contextRef="y" unitRef="u" xsi:nil="true"/></xbrl>';
  const filing = { cik: '0000000007', accn: 'a-1' }, base = { accn: 'a-1', unit: 'USD' };
  assert.deepEqual(P.instanceFacts(xml, filing), [
    { ...base, concept: 'Revenues', start: '2025-11-01', end: '2026-10-31', value: 5000000, decimals: -6 },
    { ...base, concept: 'own:Special', start: '2025-11-01', end: '2026-10-31', value: 12.5, decimals: Infinity },
    { ...base, concept: 'Assets', start: null, end: '2026-10-31', value: 9, decimals: null }]);
  assert.throws(() => P.instanceFacts(xml, { ...filing, cik: '0000000009' }), /no fact of CIK 9/);
  const alone = xml.replace(context('o', '0000000008', year), '');
  assert.equal(P.instanceFacts(alone, { ...filing, cik: '0000000009' }).length, 3, 'one entity only: a report under a successor number, Exxon Mobil 2026');
  assert.throws(() => P.instanceFacts('<html></html>', filing), /no XBRL instance/);
  assert.throws(() => P.instanceFacts(xml.replace('"-6"', '"x"'), filing), /unreadable decimals/);
  const { found, notListed } = namedFilings([{ cik: '7', accn: 'a-1' }, { cik: '7', accn: 'a-2' }, { cik: '7', accn: 'a-3' }], () => ({ filings: { recent: { accessionNumber: ['a-1', 'a-2'], isInlineXBRL: [1, 0], form: ['10-K', '10-Q'], filingDate: ['2026-12-10', 'x'], reportDate: ['2026-10-31', 'x'], primaryDocument: ['a.htm', 'x'] } } }));
  assert.deepEqual([[...found], notListed], [[['7', [{ accn: 'a-1', form: '10-K', filed: '2026-12-10', reportDate: '2026-10-31', document: 'a.htm' }]]], ['a-2', 'a-3']]);
});

test('a fact is found only under its own concept, period and amount', () => {
  const [f] = UEC(), cause = (more) => P.lookUp(STORE, { ...f, ...more }).cause;
  assert.deepEqual([cause({}), cause({ concept: 'ProfitLoss' }), cause({ start: '2024-07-31' }), cause({ value: f.value + 1000 }), cause({ unit: 'CAD' })], [null, 'concept-not-in-filing', 'period-not-in-filing', 'value-differs', 'concept-not-in-filing']);
  assert.deepEqual(['us-gaap:Revenues', 'Revenues', 'frt:Capex', 'own:Capex', 'ifrs-full:Revenue'].map(P.conceptName), ['Revenues', 'Revenues', 'own:Capex', 'own:Capex', 'ifrs-full:Revenue']);
});

test('Matson, real: a figure of two printed rows has the rounding of both, and none without its rows', () => {
  const c = SINGLE.cells.twoRows, [f] = facts(c, ONE), rows = [['PaymentsForConstructionInProcess', 252300000], ['PaymentsToAcquireOtherProductiveAssets', 97500000]].map(([concept, value]) => ({ concept, value }));
  assert.deepEqual(P.lookUp(ONE, { ...f, rows: undefined }), { precision: null, cause: 'rows-not-carried' });
  assert.deepEqual([P.precisionOf(ONE, { ...f, rows }).halfUnit, P.precisionOf(ONE, { ...f, rows }).decimals], [100000, -5]);
  assert.equal(P.lookUp(ONE, { ...f, rows: rows.slice(0, 1) }).cause, 'rows-do-not-give-the-value');
});

test('Entergy, real: a share count restated for a split keeps the precision of the filed count, times the ratio', () => {
  const s = SINGLE.cells.shares, only = P.precisionStore(factsOf(SINGLE).filter((f) => f.value === s.filedValue)), f = { ...s, precision: undefined };
  assert.deepEqual([s.value, s.filedValue, s.splitRatio], [424476234, 212238117, 2]);
  assert.deepEqual([P.precisionOf(only, f).decimals, P.precisionOf(only, f).halfUnit], [0, 1]);
  assert.equal(P.lookUp(only, { ...f, splitRatio: undefined }).cause, 'split-ratio-missing');
  assert.equal(P.lookUp(only, { ...f, filedValue: undefined, splitRatio: undefined }).cause, 'value-differs', 'the restated count was never filed');
});

test('amounts of two units are never added', () => {
  const [year, nine] = UEC();
  assert.equal(P.deriveFigure(year, [{ ...nine, unit: 'CAD' }]).reason, 'units-differ');
});

const { namedFilings } = require('../scripts/sec-instance-fetch.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'filed-precision-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
/** Runs the script on the fixture firms; change may alter the input first. */
function run(name, change = () => {}) {
  const dir = path.join(TMP, name), input = structuredClone(FIRMS);
  change(input);
  for (const d of ['statements', 'precision']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, 'statements', 'listings.json'), JSON.stringify(input.listings));
  fs.writeFileSync(path.join(dir, 'statements', 'statements.ndjson.gz'), zlib.gzipSync(input.firms.map((f) => JSON.stringify(f)).join('\n') + '\n'));
  if (input.num) fs.writeFileSync(path.join(dir, 'precision', '2026-11.json.gz'), input.broken || zlib.gzipSync(JSON.stringify({ columns: input.columns, sub: input.sub, num: input.num })));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/filed-precision-report.js'), '--statements', path.join(dir, 'statements'), '--precision', path.join(dir, 'precision'), '--out', path.join(dir, 'out')], { encoding: 'utf8' });
  return { code: r.status, err: r.stderr, report: fs.existsSync(path.join(dir, 'out', 'report.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'out', 'report.json'), 'utf8')) : null };
}

test('report on five real firms: both rules, the reasons, and our missing download apart from a missing statement', () => {
  const { code, err, report } = run('whole');
  assert.equal(code, 0, err);
  const cash = report.derivedQuarters.operatingCashFlow;
  assert.equal(cash.whyEmptied['rounding-uncertainty-too-large'], 2, 'United Energy, the third and the fourth quarter around its nine months in millions');
  assert.ok(cash.whyEmptied['precision-not-stated:filing-not-in-input'] > 0, 'Oracle, December 2026');
  assert.equal(cash.old - cash.filledToEmpty + cash.emptyToFilled, cash.now);
  assert.deepEqual(report.yearChecks.operatingIncome.now['does-not-fit'], 1, 'HubSpot');
  assert.equal(report.derivedQuarters.operatingIncome.whyEmptied['quarters-do-not-add-up-to-the-year'], 1);
  assert.ok(report.factsWithoutPrecision.ofTheQuarters.cause['filing-not-in-input'] > 0);
  assert.equal(report.factsWithoutPrecision.ofTheQuarters.cause['decimals-not-stated'], undefined);
  const bare = run('bare', (x) => { const i = x.columns.num.indexOf('dcml'), uec = '0001437749-25-019033'; for (const r of x.num) if (r[0] === uec) r[i] = '-32768'; }).report;
  assert.ok(bare.factsWithoutPrecision.ofTheQuarters.cause['decimals-not-stated'] > 0);
  assert.equal(bare.factsWithoutPrecision.ofTheQuarters.cause['filing-not-in-input'], report.factsWithoutPrecision.ofTheQuarters.cause['filing-not-in-input']);
});

test('report: a quarter whose two ways agreed only under a unit larger than the filed one is emptied', () => {
  const { code, err, report } = run('settled', (x) => { const c = x.firms.find((f) => f.cik === firm('HUBS').cik).quarters.find((q) => q.end === '2025-12-31').netIncome; Object.assign(c, { settledRounding: true, step: 10000, uncertainty: 10000 }); });
  assert.equal(code, 0, err);
  assert.deepEqual(report.settledRounding, { 'unit-confirmed': 2, 'unit-was-too-large': 1 });
  assert.equal(report.derivedQuarters.netIncome.whyEmptied['two-ways-agreed-only-under-a-larger-unit'], 1);
});

test('report: input that cannot be read or does not hold together ends with 1, wrong arguments with 2', () => {
  assert.equal(run('broken', (x) => { x.broken = Buffer.from('not gzip'); }).code, 1);
  const none = run('none', (x) => { delete x.num; });
  assert.equal(none.code, 1); assert.match(none.err, /no precision files/);
  assert.equal(run('column', (x) => { x.columns.num[x.columns.num.indexOf('dcml')] = 'other'; }).code, 1);
  const shifted = run('shifted', (x) => { const i = x.columns.num.indexOf('datp'); for (const r of x.num) r[i] = String(Number(r[i]) + 1); });
  assert.equal(shifted.code, 1); assert.match(shifted.err, /periods do not match/);
  const step = run('step', (x) => { for (const f of x.firms) for (const q of f.quarters) if (q.capex.parts) q.capex.step *= 1e6; });
  assert.equal(step.code, 1); assert.match(step.err, /the old rule does not give/);
  assert.equal(spawnSync(process.execPath, [path.join(ROOT, 'scripts/filed-precision-report.js'), '--statements'], { encoding: 'utf8' }).status, 2);
});

test('shadow: nothing that scores, exports or runs daily reads the module or its report', () => {
  const own = new Set(['lib/filed-precision.js', 'scripts/filed-precision-report.js', 'scripts/sec-instance-fetch.js']), hits = [];
  let read = 0;
  (function walk(dir) {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir ? dir + '/' + e.name : e.name;
      if (e.isDirectory()) { if (['lib', 'src', 'scripts', 'methods', '.github'].includes(rel.split('/')[0])) walk(rel); continue; }
      if (!/\.(js|cjs|mjs|ya?ml|ps1)$/.test(e.name) && e.name !== 'package.json') continue;
      read++;
      if (!own.has(rel) && /filed-precision/.test(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) hits.push(rel);
    }
  })('');
  assert.ok(read > 200, 'the scan saw the repository (' + read + ')');
  assert.deepEqual(hits, []);
});
