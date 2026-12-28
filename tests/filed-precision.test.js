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
const facts = (c, store = STORE) => (c.parts || [{ ...c, val: c.value }]).map((p) => { const f = { accn: p.accn, concept: c.concept, start: p.start, end: p.end, unit: c.unit, value: p.val }; return { ...f, ...P.lookUp(store, f) }; });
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
  assert.deepEqual(['32767', 'INF', '-32768', '', ' ', '\t', null, '-6', '2', -3].map(P.readDecimals), [Infinity, Infinity, null, null, null, null, null, -6, 2, -3]);
  for (const bad of ['about', '2.5', '31', true, []]) assert.throws(() => P.readDecimals(bad), /unreadable decimals/);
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
  const other = { ...again, ...P.lookUp(STORE, again) }, q = P.deriveFigure(year, [other]);
  assert.deepEqual([q.state, q.derived, q.uncertainty], ['too-rough', 0, 1000]);
});

test('Oracle, real: a filing we have not downloaded empties a derived quarter and keeps a printed one', () => {
  const capex = cellOf('ORCL', 'capex', '2026-11-30'), q = figure(capex), income = figure(cellOf('ORCL', 'netIncome', '2026-11-30'));
  assert.deepEqual([q.state, q.value, q.reason, q.derived], ['unknown-precision', null, 'precision-unknown:filing-not-in-input', 30825000000]);
  assert.deepEqual([income.value, income.uncertainty, income.state], [4958000000, null, 'printed']);
  assert.equal(P.lookUp(STORE, facts(capex)[0]).cause, 'filing-not-in-input');
  // A company that states none is another cause: the same filing with its decimals taken out.
  const [year, nine] = UEC(), bare = P.precisionStore(factsOf(FIRMS).map((f) => (f.accn === nine.accn ? { ...f, decimals: null } : f)));
  assert.equal(P.lookUp(bare, nine).cause, 'decimals-not-stated');
  assert.equal(P.deriveFigure(year, [{ ...nine, ...P.lookUp(bare, nine) }]).reason, 'precision-unknown:decimals-not-stated');
  const lost = { ...year, precision: null, cause: 'filing-not-in-input' }, silent = { ...nine, precision: null, cause: 'decimals-not-stated' };
  assert.equal(P.deriveFigure(silent, [lost]).reason, 'precision-unknown:filing-not-in-input', 'what we can mend ourselves is named first');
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
  assert.deepEqual([P.yearCheck(P.printedFigure(f), [cells[0], P.printedFigure({ ...cells[1].parts[0], precision: null }), cells[2], cells[3]])].map((x) => [x.state, x.reason])[0], ['not-checkable', 'precision-unknown']);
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
  const ratio = { kind: 'ratio' };
  assert.deepEqual(P.safeRatio(zero, cash, ratio), { value: null, reason: 'sign-not-certain' });
  assert.equal(P.safeRatio(zero, { ...cash, value: 242000000 }, { kind: 'margin', signMatters: false }).value, 0);
  assert.deepEqual(P.safeRatio(cash, zero, ratio), { value: null, reason: 'denominator-near-zero' });
  assert.deepEqual(P.safeGrowth(cash, zero), { value: null, reason: 'denominator-near-zero' });
  const at = (value) => P.safeRatio(cash, { ...zero, value }, ratio).reason;
  assert.deepEqual([at(500000), at(-500000), at(500001)], ['denominator-near-zero', 'denominator-near-zero', 'uncertainty-too-large']);
});

test('growth: percent, only between certainly positive figures of known precision', () => {
  const now = figure(cellOf('HUBS', 'revenue', '2026-09-30')), ago = figure(cellOf('HUBS', 'revenue', '2025-09-30')), g = P.safeGrowth(now, ago);
  assert.equal(g.value.toFixed(6), ((now.value / ago.value - 1) * 100).toFixed(6));
  assert.ok(g.uncertainty > 0 && g.uncertainty < 0.001);
  assert.equal(P.safeGrowth(now, figure(cellOf('HUBS', 'netIncome', '2025-06-30'))).reason, 'not-positive');
  assert.equal(P.safeGrowth({ ...now, uncertainty: null, parts: [{ ...now.parts[0], precision: null, cause: 'filing-not-in-input' }] }, ago).reason, 'precision-unknown:filing-not-in-input');
  assert.equal(P.safeRatio(P.deriveFigure(UEC()[0], [UEC()[1]]), now, { kind: 'ratio' }).reason, 'rounding-uncertainty-too-large');
});

test('Avnet, real: the finest decimals filed with the amount count; a second amount settles nothing unless it agrees', () => {
  const year = { accn: '0000008858-23-000029', start: '2022-07-03', end: '2023-07-01', unit: 'USD' };
  const oi = P.lookUp(ONE, { ...year, concept: 'OperatingIncomeLoss', value: 1186800000 }).precision;
  assert.deepEqual([oi.decimals, oi.halfUnit, oi.ambiguous], [-3, 500, true]);
  const sales = { ...year, concept: 'RevenueFromContractWithCustomerExcludingAssessedTax', value: 26536881000 };
  const twice = P.lookUp(ONE, sales); // 26,536,881 thousand on the statement, 26,536.9 million in a note
  assert.deepEqual([twice.cause, twice.precision.halfUnit, twice.precision.ambiguous], [null, 500, true]);
  assert.equal(P.lookUp(ONE, { ...sales, value: 26536900000 }).precision.halfUnit, 50000, 'the amount of the note has the decimals of the note');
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
  assert.deepEqual(['us-gaap:Revenues', 'Revenues', 'frt:Capex', 'own:Capex', 'ifrs-full:Revenue', 'ifrs:Revenue'].map(P.conceptName), ['Revenues', 'Revenues', 'own:Capex', 'own:Capex', 'ifrs-full:Revenue', 'ifrs-full:Revenue']);
});

test('Matson, real: a figure of two printed rows has the rounding of both, and none without its rows', () => {
  const c = SINGLE.cells.twoRows, [f] = facts(c, ONE), rows = [['PaymentsForConstructionInProcess', 252300000], ['PaymentsToAcquireOtherProductiveAssets', 97500000]].map(([concept, value]) => ({ concept, value }));
  assert.deepEqual(P.lookUp(ONE, { ...f, rows: undefined }), { precision: null, cause: 'rows-not-carried' });
  const both = P.lookUp(ONE, { ...f, rows }).precision;
  assert.deepEqual([both.halfUnit, both.decimals], [100000, -5]);
  assert.equal(P.lookUp(ONE, { ...f, value: 2 * f.value, filedValue: f.value, splitRatio: 2, rows }).precision.halfUnit, 200000);
  assert.equal(P.lookUp(ONE, { ...f, value: -f.value, rows: rows.map((r) => ({ ...r, value: -r.value })) }).cause, 'parts-with-different-signs', 'a minus no filing has');
  assert.equal(P.lookUp(ONE, { ...f, rows: [] }).cause, 'rows-not-carried');
  assert.equal(P.lookUp(ONE, { ...f, value: 154800000, rows: [rows[0], { ...rows[1], value: -97500000 }] }).cause, 'parts-with-different-signs');
  assert.equal(P.lookUp(ONE, { ...f, rows: rows.slice(0, 1) }).cause, 'rows-do-not-give-the-value');
});

test('Entergy, real: a share count restated for a split keeps the precision of the filed count, times the ratio', () => {
  const s = SINGLE.cells.shares, only = P.precisionStore(factsOf(SINGLE).filter((f) => f.value === s.filedValue)), f = { ...s, precision: undefined };
  assert.deepEqual([s.value, s.filedValue, s.splitRatio], [424476234, 212238117, 2]);
  const p = P.lookUp(only, f).precision;
  assert.deepEqual([p.decimals, p.halfUnit], [0, 1]);
  assert.equal(P.lookUp(only, { ...f, value: 999999 }).cause, 'split-does-not-give-the-value');
  assert.equal(P.lookUp(only, { ...f, splitRatio: undefined }).cause, 'split-ratio-missing');
  assert.equal(P.lookUp(only, { ...f, filedValue: undefined, splitRatio: undefined }).cause, 'value-differs', 'the restated count was never filed');
});

test('amounts of two units are never added', () => {
  const [year, nine] = UEC();
  assert.equal(P.deriveFigure(year, [{ ...nine, unit: 'CAD' }]).reason, 'units-differ');
});

/** Facts of one concept from [accession number, start, end, amount, decimals]; the store holds exactly these. */
const filed = (rows, concept = 'Revenues') => {
  const list = rows.map(([accn, start, end, value, decimals]) => ({ accn, concept, start, end, unit: 'USD', value, decimals })), store = P.precisionStore(list);
  return { as: (i, more) => { const f = { ...list[i], ...more }; return { ...f, ...P.lookUp(store, f) }; } };
};
const plain = (value, halfUnit, more) => P.printedFigure({ accn: 'a', concept: 'Revenues', start: '2025-01-01', end: '2025-03-31', unit: 'USD', value, precision: halfUnit === null ? null : { halfUnit }, ...more });

test('Eaton 2024, real: a rounder repetition in a note does not widen the year check', () => {
  const e = filed([['0001551182-25-000006', '2024-01-01', '2024-12-31', 24878000000, -6], ['0001551182-25-000006', '2024-01-01', '2024-12-31', 25000000000, -9], ['0001551182-24-000041', '2024-01-01', '2024-09-30', 18638000000, -6],
    ['0001551182-24-000041', '2024-07-01', '2024-09-30', 6345000000, -6], ['0001551182-24-000035', '2024-04-01', '2024-06-30', 6350000000, -6], ['0001551182-24-000013', '2024-01-01', '2024-03-31', 5943000000, -6], ['0001551182-26-000007', '2024-01-01', '2024-12-31', 24878000000, -6]]); // the year as the next annual report prints it
  const check = (off) => P.yearCheck(P.printedFigure(e.as(6)), [P.deriveFigure(e.as(0), [e.as(2)]), P.printedFigure({ ...e.as(3), value: 6345000000 + off }), P.printedFigure(e.as(4)), P.printedFigure(e.as(5))]);
  assert.deepEqual([check(0).state, check(400000000).state], ['fits', 'does-not-fit']);
});

test('signs, real: an outlay filed with a minus is found, a mixture is empty, and a minus the filing does not have proves nothing', () => {
  const ppc = [['0000802481-25-000143', '2024-12-30', '2025-09-28', -441146000, -3], ['0000802481-25-000110', '2024-12-30', '2025-06-29', -259283000, -3]]; // Pilgrim's Pride
  const mos = [['0001285785-26-000147', '2026-01-01', '2026-09-30', 958600000, -5], ['0001285785-26-000112', '2026-01-01', '2026-06-30', 677100000, -5]]; // Mosaic
  const table = [ // filed, amounts used, state, value, reason
    [ppc, [441146000, 259283000], 'usable', 181863000, undefined], [ppc, [-441146000, -259283000], 'usable', -181863000, undefined], // as filed: refusing a negative outlay is the statement reader's part
    [ppc, [441146000, -259283000], 'refused', null, 'parts-with-different-signs'], [mos, [958600000, 677100000], 'usable', 281500000, undefined],
    [mos, [-958600000, -677100000], 'refused', null, 'parts-with-different-signs'],
    [[ppc[0], [...ppc[1].slice(0, 3), 259283000, -3]], [441146000, 259283000], 'usable', 181863000, undefined], // the annual and the quarterly report file it with different signs, both are used as an outlay
    [[ppc[0], [...ppc[1].slice(0, 3), 0, -3]], [441146000, 0], 'usable', 441146000, undefined]]; // a zero has no sign
  for (const [rows, used, state, value, reason] of table) { const f = filed(rows), r = P.deriveFigure(f.as(0, { value: used[0] }), [f.as(1, { value: used[1] })]); assert.deepEqual([r.state, r.value, r.reason], [state, value, reason], used.join(' ')); }
  assert.equal(filed([...ppc, [...ppc[0].slice(0, 3), 441146000, -3]]).as(0).cause, 'two-values-filed', 'filed with both signs');
  // Zurn Elkay, real: 16.1 million came out of a sum as 16,100,000.000000002.
  assert.deepEqual([16100000.000000002, 16100001].map((value) => filed([['z', '2026-01-01', '2026-09-30', 16100000, -5]]).as(0, { value }).cause), [null, 'value-differs']);
});

test('a part cancels only if everything about it is the same', () => {
  const f = { accn: 'a', concept: 'Revenues', start: '2025-01-01', end: '2025-12-31', unit: 'USD', value: 900, precision: { halfUnit: 1 } }, left = (more) => P.deriveFigure(f, [{ ...f, ...more }]).uncertainty;
  assert.equal(left({}), 0);
  for (const more of [{ accn: 'b' }, { concept: 'ProfitLoss' }, { start: '2025-02-01' }, { end: '2025-11-30' }, { value: 901 }]) assert.equal(left(more), 2, JSON.stringify(more));
  const twice = P.sumFigures([P.printedFigure({ ...f, precision: null }), P.printedFigure(f), ...[1, 2].map((n) => plain(0, 0, { accn: 'c' + n }))]);
  assert.deepEqual([twice.state, twice.value, twice.uncertainty], ['usable', 1800, 2], 'the same fact twice, once handed over without its precision');
});

test('year check: every way to fail to be a proof', () => {
  const quarters = (last, halfUnit = 0, more) => [250, 250, 250].map((v, i) => plain(v, 0, { end: 'q' + i })).concat(plain(last, halfUnit, { end: 'q3', ...more })), year = plain(1000, 0), missing = { cause: 'filing-not-in-input' };
  const table = [[quarters(250), 'fits', 0, undefined], [quarters(249), 'does-not-fit', 1, undefined], [quarters(249, 1), 'fits', 1, undefined],
    [quarters(260, null, missing), 'not-checkable', -10, 'precision-unknown:filing-not-in-input'], [quarters(239, null, missing), 'does-not-fit', 11, 'precision-unknown:filing-not-in-input'],
    [quarters(250, 0, { unit: 'CAD' }), 'not-checkable', null, 'units-differ'], [quarters(250).slice(1), 'not-checkable', null, 'not-four-quarters'], [[...quarters(250), plain(0, 0)], 'not-checkable', null, 'not-four-quarters']];
  for (const [four, state, difference, reason] of table) { const r = P.yearCheck(year, four); assert.deepEqual([r.state, r.difference, r.reason], [state, difference, reason]); }
});

test('a refused quarter refuses the sum and the free cash flow, one that is only too rough may cancel out', () => {
  const spans = [['y', '2025-01-01', '2025-12-31'], ['n', '2025-01-01', '2025-09-30'], ['h', '2025-01-01', '2025-06-30'], ['q', '2025-01-01', '2025-03-31']], decimals = [0, -4, 0, 0];
  // The outlays are filed with a minus and used as a plus, as Pilgrim's Pride does.
  const line = (amounts, sign, concept) => { const f = filed(spans.map((s, i) => [...s, sign * amounts[i], decimals[i]]), concept), as = (i) => f.as(i, { value: amounts[i] }); return [0, 1, 2].map((i) => P.deriveFigure(as(i), [as(i + 1)])).concat(P.printedFigure(as(3))); };
  const cells = line([1000000, 990000, 500000, 250000], 1, 'Cash'), capex = line([100000, 90000, 50000, 20000], -1, 'Capex'), sum = P.sumFigures(cells);
  assert.deepEqual([cells[0].state, sum.state, sum.value], ['too-rough', 'usable', 1000000]);
  const refused = cells.map((c, i) => (i === 1 ? P.refuseFigure(c, 'open') : c)), bad = P.sumFigures(refused);
  assert.deepEqual([bad.state, bad.value, bad.reason, bad.derived], ['refused', null, refused[1].reason, 1000000]);
  assert.deepEqual([P.refuseFigure(cells[3], 'open').reason, P.refuseFigure(cells[3], 'open').derived, P.refuseFigure(cells[0], 'open').reason], ['open', 250000, 'rounding-uncertainty-too-large'], 'an empty figure keeps its reason');
  assert.equal(P.sumFigures([...cells, cells[3]]).reason, 'not-four-quarters');
  const free = cells.map((c, i) => P.freeCashFlowFigure(c, capex[i])), year = P.sumFigures(free);
  assert.deepEqual([free.map((c) => c.value ?? c.derived), free[3].state, free[3].uncertainty, year.value, year.uncertainty], [[0, 450000, 220000, 230000], 'usable', 1, 900000, 1]);
  const reasons = [[P.refuseFigure(cells[3], 'open'), capex[3]], [cells[3], P.refuseFigure(capex[3], 'open')], [cells[3], { value: null, reason: 'x' }]].map(([a, b]) => P.freeCashFlowFigure(a, b)).map((r) => [r.value, r.reason]);
  assert.deepEqual(reasons, [[null, 'open'], [null, 'open'], [null, 'figure-missing']]);
});

test('ratio, margin and growth: every reason to have none, and the limits on what rounding may move', () => {
  const f = (value, uncertainty = 0) => ({ value, uncertainty }), of = (kind, a, b) => (kind === 'growth' ? P.safeGrowth(a, b) : P.safeRatio(a, b, { kind })), wide = 'uncertainty-too-large', zero = 'denominator-near-zero';
  const table = [ // Aurora, real: revenue of 3 against 1 million filed in millions; loss of 223 on revenue of 1 million
    ['growth', f(3e6, 5e5), f(1e6, 5e5), wide], ['margin', f(-223e6, 5e5), f(1e6, 5e5), wide],
    ['growth', f(100, 4.9), f(100)], ['growth', f(100, 5.1), f(100), wide], ['growth', f(100), f(100, 4.7)], ['growth', f(100), f(100, 4.9), wide],
    ['margin', f(10, 0.99), f(100)], ['margin', f(10, 1.01), f(100), wide], ['margin', f(90), f(100, 1.05)], ['margin', f(90), f(100, 1.2), wide],
    ['ratio', f(100, 4.9), f(100)], ['ratio', f(100, 5.1), f(100), wide], ['ratio', f(-100, 4.9), f(100)], ['ratio', f(100), f(100, 4.9), wide],
    ['ratio', f(5), f(0), zero], ['growth', f(5), f(0), zero], ['margin', f(5), f(1, 2), zero], ['margin', f(5), f(0), 'revenue-not-positive'], ['margin', f(-10e6), f(-5e6), 'revenue-not-positive'],
    ['growth', f(-5), f(5), 'not-positive'], ['growth', f(-5), f(-5), 'not-positive'], ['growth', f(0), f(5), 'not-positive'], ['ratio', f(5), null, 'amount-missing'], ['ratio', f(5, null), f(5), 'precision-unknown']];
  for (const [kind, a, b, reason] of table) assert.equal(of(kind, a, b).reason, reason, [kind, JSON.stringify(a), JSON.stringify(b)].join(' '));
  assert.throws(() => P.safeRatio(f(1), f(2)), /kind of ratio not named/);
  const lost = P.safeGrowth(f(3e6, 5e5), f(1e6, 5e5));
  assert.deepEqual([lost.value, Math.round(lost.derived), Math.round(lost.uncertainty)], [null, 200, 400], 'a true 3.5 against 0.5 million would be 600 percent');
});

test('rows of the data set: nil and foreign ones give no fact, unreadable ones stop', () => {
  const columns = FIRMS.columns.num, base = FIRMS.num.find((r) => r[columns.indexOf('tag')] === 'NetIncomeLoss'), read = (more) => P.factReader(columns)(columns.map((c, i) => more[c] ?? base[i]));
  assert.equal(read({}).value, Number(base[columns.indexOf('value')]));
  for (const none of [{ value: '' }, { dimh: '0x12ab' }, { coreg: 'SubsidiaryCo' }]) assert.equal(read(none), null, JSON.stringify(none));
  for (const bad of [{ value: ' ' }, { value: 'n/a' }, { datp: '' }, { durp: '' }, { qtrs: '' }, { ddate: '' }]) assert.throws(() => read(bad), /unreadable row/, JSON.stringify(bad));
  assert.deepEqual([{ version: base[0] }, { version: 'ifrs/2025' }, { version: 'srt/2025' }].map((v) => read(v).concept), ['own:NetIncomeLoss', 'ifrs-full:NetIncomeLoss', 'srt:NetIncomeLoss']);
  assert.throws(() => P.factReader(columns.filter((c) => c !== 'dimh')), /column missing: dimh/);
});

const { namedFilings } = require('../scripts/sec-instance-fetch.js'), S = require('../scripts/filed-precision-report.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'filed-precision-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
/** Runs the script on the fixture firms; change may alter the input first and add `instances`: path in their folder -> XML. */
function run(name, change = () => {}) {
  const dir = path.join(TMP, name), input = structuredClone(FIRMS);
  change(input);
  for (const d of ['statements', 'precision']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, 'statements', 'listings.json'), JSON.stringify(input.listings));
  fs.writeFileSync(path.join(dir, 'statements', 'statements.ndjson.gz'), zlib.gzipSync(input.firms.map((f) => JSON.stringify(f)).join('\n') + '\n'));
  if (input.num) fs.writeFileSync(path.join(dir, 'precision', '2026-11.json.gz'), input.broken || zlib.gzipSync(JSON.stringify({ columns: input.columns, sub: input.sub, num: input.num })));
  for (const [name, xml] of Object.entries(input.instances || {})) { fs.mkdirSync(path.join(dir, 'instances', path.dirname(name)), { recursive: true }); fs.writeFileSync(path.join(dir, 'instances', name), zlib.gzipSync(xml)); }
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/filed-precision-report.js'), '--statements', path.join(dir, 'statements'), '--precision', path.join(dir, 'precision'), '--out', path.join(dir, 'out'), ...(input.instances ? ['--instances', path.join(dir, 'instances')] : [])], { encoding: 'utf8' });
  const result = (file) => (fs.existsSync(path.join(dir, 'out', file)) ? JSON.parse(fs.readFileSync(path.join(dir, 'out', file), 'utf8')) : null);
  return { code: r.status, err: r.stderr, report: result('report.json'), missing: result('missing-filings.json') };
}

test('report on five real firms: both rules, the reasons, and our missing download apart from a missing statement', () => {
  const { code, err, report } = run('whole');
  assert.equal(code, 0, err);
  const cash = report.derivedQuarters.operatingCashFlow;
  assert.equal(cash.whyEmptied['rounding-uncertainty-too-large'], 2, 'United Energy, the third and the fourth quarter around its nine months in millions');
  assert.ok(cash.whyEmptied['precision-unknown:filing-not-in-input'] > 0, 'Oracle, December 2026');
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

test('report: the rules of one firm', () => {
  const Q4 = '2025-12-31', LINE = 'netIncome', cell = (f, line, end, table = 'quarters') => f[table].find((r) => r.end === end)[line];
  const judge = (change = () => {}, rows = []) => { const f = structuredClone(firm('HUBS')); change(f); return S.judgeFirm(f, P.precisionStore([...factsOf(FIRMS), ...rows], { filings: FIRMS.sub.map((s) => s[0]) })); };
  const answer = (x) => (x.now ? x.amount : x.reason), quarter = (j, line = LINE) => answer(j.quarters.find((x) => x.line === line && x.end === Q4)), sum = (j) => answer(j.sums.find((x) => x.line === LINE));
  assert.deepEqual([quarter(judge()), sum(judge()), quarter(judge(), 'operatingIncome')], [54426000, 213289000, 'quarters-do-not-add-up-to-the-year']);
  // Two ways that agree only under a unit of 10,000: the quarter is open, and so are the twelve months with it.
  const open = judge((f) => Object.assign(cell(f, LINE, Q4), { settledRounding: true, step: 10000, uncertainty: 10000 })), ways = 'two-ways-agreed-only-under-a-larger-unit';
  assert.deepEqual([quarter(open), sum(open)], [ways, ways]);
  // The year adds up, but one printed quarter is of unknown precision: the derived quarter goes, the printed ones stand. Off by more than 1 %, all go.
  const lost = (off) => judge((f) => { const c = cell(f, LINE, '2025-06-30'); c.accn = 'not-downloaded'; c.value += off; }), near = lost(0), far = lost(1000000), year = (j) => { const y = j.years.find((x) => x.line === LINE && x.end === Q4); return [y.state, y.reason]; };
  assert.deepEqual([quarter(near), sum(near), near.eight[LINE].now, ...year(near)], ['year-not-checkable', 'year-not-checkable', 'year-not-checkable', 'not-checkable', 'precision-unknown:filing-not-in-input']);
  assert.deepEqual([quarter(far), ...year(far)], ['quarters-do-not-add-up-to-the-year', 'does-not-fit', 'precision-unknown:filing-not-in-input']);
  const printed = judge((f) => { cell(f, LINE, '2025-06-30').accn = 'not-downloaded'; delete cell(f, LINE, Q4).parts; });
  assert.deepEqual([year(printed)[0], printed.eight[LINE].now], ['not-checkable', 'basis-changed-between-filings'], 'only the gap that was there before');
  // A quarter the newest filing prints against older ones: the statements hold no sum across it, and the report must not call that a contradiction.
  const mark = (at, stored) => judge((f) => { f.quarters[at][LINE].settledByNewestFiling = true; if (stored) f.derived.ttm[LINE] = { value: null, reason: stored }; }), other = ':later-filing-gives-another-sum';
  for (const at of [0, 2]) { const j = mark(at, 'quarter-' + (at + 2) + other); assert.deepEqual([sum(j), j.inconsistent], ['quarter-' + (at + 2) + other, []]); }
  assert.deepEqual([sum(mark(3)), mark(3).inconsistent, mark(1).inconsistent.length], [213289000, [], 1], 'the oldest of the four has no older one in the sum; a store of the old rule is noticed');
  // The newest year stands for its four quarters unless they contradict it; the start of this one keeps it out of the year checks above.
  const newest = (more, also = () => {}) => sum(judge((f) => { f.quarters = f.quarters.filter((q) => q.end <= Q4); also(f); const y = cell(f, LINE, Q4, 'years'); y.start = '2025-01-11'; y.value += more; }));
  assert.deepEqual([newest(0), newest(5000000)], [45911000, 'quarters-do-not-add-up-to-the-year']);
  assert.equal(newest(0, (f) => { f.quarters[1][LINE].settledByNewestFiling = true; }), 45911000, 'a printed year joins no quarters');
  // A part whose concept no cell names: the coarsest answer of the firm's concepts counts, and an amount as filed goes before a turned one.
  const nine = cell(firm('HUBS'), LINE, Q4).parts[1], row = factsOf(FIRMS).find((x) => x.accn === nine.accn && x.concept === 'NetIncomeLoss' && x.start === nine.start && x.end === nine.end && x.value === nine.val);
  const second = (more) => { const p = judge((f) => { cell(f, LINE, '2024-09-30').concept = 'ProfitLoss'; }, [{ ...row, concept: 'ProfitLoss', ...more }]).facts.find((x) => x.line === LINE && x.accn === nine.accn && x.start === nine.start && x.end === nine.end).precision; return [p.halfUnit, !!p.turned]; };
  assert.deepEqual([second({ decimals: -5 }), second({ decimals: 0 }), second({ value: -row.value, decimals: -5 })], [[50000, false], [500, false], [500, false]]);
});

/* Meta Platforms (CIK 1326801), in millions, every amount filed with decimals -6: revenue and cost of revenue of seven quarters and of 2025. The fourth quarter is the year less nine months. */
const META_SALES = 'RevenueFromContractWithCustomerExcludingAssessedTax', META = [['2026-07-01', '2026-09-30', '0001628280-26-066773', 64601, 13369], ['2026-04-01', '2026-06-30', '0001628280-26-050705', 60801, 11330], ['2026-01-01', '2026-03-31', '0001628280-26-028526', 56311, 10218],
  [['2025-01-01', '2025-12-31', '0001628280-26-003942', 200966, 36175], ['2025-01-01', '2025-09-30', '0001628280-25-047240', 141073, 25269]], ['2025-07-01', '2025-09-30', '0001628280-25-047240', 51242, 9206], ['2025-04-01', '2025-06-30', '0001628280-25-036791', 47516, 8491], ['2025-01-01', '2025-03-31', '0001326801-25-000054', 42314, 7572]];
/** A calculated gross profit as the statements hold it, from rows [start, end, accn, revenue, cost]; several rows are the longer period less the others. */
function calculatedCell(rows, scale = 1e6) {
  const [first, ...less] = rows, start = less.length ? new Date(Date.parse(less[0][1]) + 86400000).toISOString().slice(0, 10) : first[0];
  const term = (i, concept) => ({ start, end: first[1], accn: first[2], concept, step: scale, value: rows.reduce((a, r, k) => a + (k ? -1 : 1) * r[i] * scale, 0), ...(less.length && { parts: rows.map((r) => ({ start: r[0], end: r[1], accn: r[2], val: r[i] * scale })) }) });
  const terms = [term(3, META_SALES), term(4, 'CostOfRevenue')], value = terms[0].value - terms[1].value, uncertainty = scale * rows.length, rough = uncertainty > 0.01 * Math.abs(value);
  return { value: rough ? null : value, ...(rough && { derived: value, reason: 'rounding-uncertainty-too-large' }), start, end: first[1], accn: first[2], filed: '2026-11-01', unit: 'USD', concept: META_SALES + ' - CostOfRevenue', derivation: 'revenue-less-cost-of-revenue', calculated: true, terms, step: scale, uncertainty };
}
/** A firm with calculated gross profits; the other lines are empty. */
function calculatedFirm(quarters = META, years = [META[3][0]], scale = 1e6, ttm = undefined) {
  const row = (rows) => { const cell = calculatedCell(Array.isArray(rows[0]) ? rows : [rows], scale); return { end: cell.end, ...Object.fromEntries(['revenue', 'operatingIncome', 'netIncome', 'operatingCashFlow', 'capex'].map((l) => [l, { value: null, reason: 'left-out' }])), grossProfit: cell }; };
  const f = { cik: '0001326801', status: 'ok', asOf: '2026-12-19', quarters: quarters.map(row), years: years.map(row) }, four = f.quarters.slice(0, 4).map((q) => q.grossProfit), sum = four.reduce((a, c) => a + (c.value ?? c.derived), 0);
  f.derived = { ttm: { grossProfit: ttm === undefined ? { value: sum } : ttm } };
  return f;
}
/** The filed facts behind such rows; decimals(concept, row) may differ from the usual ones. */
const filedRows = (rows, decimals = () => -6, scale = 1e6) => rows.flatMap((r) => (Array.isArray(r[0]) ? r : [r])).flatMap((r) => [[META_SALES, r[3]], ['CostOfRevenue', r[4]]].map(([concept, v]) => ({ accn: r[2], concept, start: r[0], end: r[1], unit: 'USD', value: v * scale, decimals: decimals(concept, r) })));
const grossOf = (f, rows, filings = META.flat(2).filter((x) => /^\d{10}-/.test(x))) => { const j = S.judgeFirm(f, P.precisionStore(rows, { filings })), sum = j.sums.find((x) => x.line === 'grossProfit'); return { j, sum, quarters: j.quarters.filter((q) => q.line === 'grossProfit'), year: j.years.find((y) => y.line === 'grossProfit') }; };

test('a calculated gross profit, Meta, real: every filed fact behind both terms counts with its own sign, concept and filing', () => {
  const { j, sum, quarters, year } = grossOf(calculatedFirm(), filedRows(META));
  assert.deepEqual([sum.now, sum.amount / 1e6, sum.uncertainty / 1e6, sum.parts.length, j.inconsistent], [true, 195783, 5, 10, []], 'ten facts of half a million each');
  assert.deepEqual(quarters.map((q) => [q.fresh.value / 1e6, q.fresh.uncertainty / 1e6]), [[51232, 1], [49471, 1], [46093, 1], [48987, 2], [42036, 1], [39025, 1], [34742, 1]]);
  assert.deepEqual([year.state, year.difference / 1e6, year.allowed / 1e6], ['fits', 1, 4], 'the two facts of the year stand on both sides and cancel');
  assert.deepEqual(sum.parts.slice(-4).map((p) => [p.sign, p.concept, p.accn, p.value / 1e6]), [[1, META_SALES, '0001628280-26-003942', 200966], [-1, META_SALES, '0001628280-25-047240', 141073], [-1, 'CostOfRevenue', '0001628280-26-003942', 36175], [1, 'CostOfRevenue', '0001628280-25-047240', 25269]]);
  // Each fact with its own decimals: one cost filed in hundreds of millions moves only what rests on it.
  const coarse = grossOf(calculatedFirm(), filedRows(META, (c, r) => (c === 'CostOfRevenue' && r[1] === '2026-06-30' ? -8 : -6)));
  assert.deepEqual([coarse.quarters[1].fresh.uncertainty / 1e6, coarse.quarters[0].fresh.uncertainty / 1e6, coarse.sum.uncertainty / 1e6], [50.5, 1, 54.5]);
  // The mark of a quarter that the newest filing settled stays with the calculated figure: no sum across it, and no contradiction to the statements.
  const reason = 'quarter-2:later-filing-gives-another-sum', f = calculatedFirm(META, undefined, 1e6, { value: null, reason });
  f.quarters[0].grossProfit.settledByNewestFiling = true;
  const marked = grossOf(f, filedRows(META));
  assert.deepEqual([marked.sum.reason, marked.sum.now, marked.j.inconsistent], [reason, false, []]);
});

test('a calculated gross profit without the precision of one fact is empty with that cause', () => {
  const without = (drop, change = () => {}) => { const f = calculatedFirm(); change(f); return grossOf(f, filedRows(META).filter((r) => !drop(r))); }, june = (r) => r.concept === 'CostOfRevenue' && r.end === '2026-06-30';
  assert.deepEqual((({ sum, quarters }) => [sum.now, sum.reason, quarters[1].reason, quarters[0].now])(without(june)), [false, 'precision-unknown:concept-not-in-filing', 'precision-unknown:concept-not-in-filing', true]);
  assert.equal(without(() => false, (f) => { f.quarters[1].grossProfit.terms[1].concept = 'CostOfGoodsSold + CostOfServices'; }).sum.reason, 'precision-unknown:rows-not-carried', 'a cost of several rows');
  // The nine months can stand under a name of the revenue that only the revenue itself shows.
  const renamed = (named) => { const f = calculatedFirm(); if (named) f.quarters[4].revenue = { value: 51242e6, start: '2025-07-01', end: '2025-09-30', accn: '0001628280-25-047240', unit: 'USD', concept: 'Revenues', step: 1e6 };
    return grossOf(f, filedRows(META).map((r) => (r.accn === '0001628280-25-047240' && r.concept === META_SALES && r.start === '2025-01-01' ? { ...r, concept: 'Revenues' } : r))).quarters[3]; };
  assert.deepEqual([renamed(true).now, renamed(false).reason], [true, 'precision-unknown:concept-of-the-part-not-carried']);
});

test('a calculated gross profit, Pulse Biosciences (CIK 1625101), real: too rough stays empty in quarters and sum, under both rules', () => {
  // Thousands: 395 - 191, 434 - 273, 401 - 370 and the year 350 - 539 less nine months 86 - 279; two facts are filed with decimals -4.
  const rows = [['2026-07-01', '2026-09-30', '0001437749-26-035267', 395, 191], ['2026-04-01', '2026-06-30', '0001437749-26-026288', 434, 273], ['2026-01-01', '2026-03-31', '0001437749-26-016897', 401, 370], [['2025-01-01', '2025-12-31', '0001437749-26-004724', 350, 539], ['2025-01-01', '2025-09-30', '0001437749-25-033354', 86, 279]]];
  const decimals = (c, r) => ((c === 'CostOfRevenue' && r[4] === 370) || (c === META_SALES && r[3] === 350) ? -4 : -3), f = calculatedFirm(rows, [], 1e3, { value: null, reason: 'rounding-uncertainty-too-large', derived: 400e3 });
  const { j, sum, quarters } = grossOf(f, filedRows(rows, decimals, 1e3), rows.flat(2).filter((x) => /^\d{10}-/.test(x)));
  assert.deepEqual([sum.old, sum.now, sum.reason, sum.amount, sum.uncertainty, j.inconsistent], [false, false, 'rounding-uncertainty-too-large', 400000, 14000, []]);
  assert.deepEqual(quarters.map((q) => [q.old, q.now, q.amount]), [[true, true, 204000], [true, true, 161000], [false, false, 31000], [false, false, 4000]]);
});

test('a calculated year: checked against its quarters, judged on its own two facts as twelve months', () => {
  const at = (rows, change = () => {}) => { const f = calculatedFirm(META.slice(3)); change(f); f.derived.ttm.grossProfit = { value: f.years[0].grossProfit.value }; return grossOf(f, rows); };
  const good = at(filedRows(META));
  assert.deepEqual([good.sum.now, good.sum.amount / 1e6, good.sum.uncertainty / 1e6, good.sum.unchecked, good.j.inconsistent], [true, 164791, 1, false, []]);
  assert.deepEqual([good.year.state, good.year.difference / 1e6, good.year.allowed / 1e6], ['fits', 1, 4]);
  // Without the precision of a cost behind the second quarter the year proves nothing: the difference of periods goes, what is printed for its period stays.
  const open = at(filedRows(META).filter((r) => !(r.concept === 'CostOfRevenue' && r.end === '2025-06-30')));
  assert.deepEqual([open.year.state, open.year.reason, open.quarters.map((q) => q.reason)], ['not-checkable', 'precision-unknown:concept-not-in-filing', ['year-not-checkable', null, 'precision-unknown:concept-not-in-filing', null]]);
  // And without that of the year's own cost there are no twelve months.
  const bare = at(filedRows(META).filter((r) => !(r.concept === 'CostOfRevenue' && r.end === '2025-12-31')));
  assert.deepEqual([bare.sum.now, bare.sum.reason], [false, 'precision-unknown:concept-not-in-filing']);
});

test('equal facts of one filing cancel in the sum of calculated quarters; a cost filed with a minus is no mixture', () => {
  const X = '0001628280-25-047240', K = '0001628280-26-003942', H = '0001628280-25-036791', Q1 = META[6], quarters = [META[3], [['2025-01-01', '2025-09-30', X, 141073, 25269], ['2025-01-01', '2025-06-30', H, 89830, 16063]], [['2025-01-01', '2025-06-30', H, 89830, 16063], Q1], Q1];
  const { sum } = grossOf(calculatedFirm(quarters, []), filedRows(quarters));
  assert.deepEqual([sum.now, sum.amount / 1e6, sum.uncertainty / 1e6], [true, 164791, 1], 'only the two facts of the year are left');
  const minus = filedRows(META).map((r) => (r.concept === 'CostOfRevenue' ? { ...r, value: -r.value } : r)), turned = grossOf(calculatedFirm(), minus);
  assert.deepEqual([turned.sum.now, turned.sum.amount / 1e6], [true, 195783]);
  assert.equal(P.calculatedFigure([{ accn: K, concept: 'A', line: 'a', start: '2025-01-01', end: '2025-12-31', unit: 'USD', value: 100, sign: 1, precision: { decimals: 0, halfUnit: 0.5 } }, { accn: K, concept: 'B', line: 'b', start: '2025-01-01', end: '2025-12-31', unit: 'USD', value: 40, sign: -1, precision: { decimals: 0, halfUnit: 0.6 } }]).state, 'too-rough', '1.1 of 60');
});

test('report: the filings and tags behind a calculated gross profit are read, printed figures stay as they are', () => {
  const plain = run('without-meta'), cik = '0001326801', accns = [...new Set(META.flat(2).filter((x) => /^\d{10}-/.test(x)))];
  const xml = (accn) => '<xbrl xmlns="http://www.xbrl.org/2003/instance" xmlns:us-gaap="http://fasb.org/us-gaap/2026"><unit id="u"><measure>iso4217:USD</measure></unit>' + filedRows(META).filter((r) => r.accn === accn).map((r, i) => '<context id="c' + i + '"><entity><identifier scheme="x">' + cik + '</identifier></entity><period><startDate>' + r.start + '</startDate><endDate>' + r.end + '</endDate></period></context><us-gaap:' + r.concept + ' contextRef="c' + i + '" decimals="-6" unitRef="u">' + r.value + '</us-gaap:' + r.concept + '>').join('') + '</xbrl>';
  const meta = run('with-meta', (x) => { x.listings.push({ ticker: 'META', cik }); x.firms.push(calculatedFirm()); x.instances = Object.fromEntries(accns.map((a) => [cik + '/' + a + '.xml.gz', xml(a)])); });
  assert.equal(meta.code, 0, meta.err);
  const [a, b] = [plain, meta].map((r) => r.report.twelveMonths.grossProfit);
  assert.deepEqual([b.old - a.old, b.now - a.now, b.filledToEmpty - a.filledToEmpty], [1, 1, 0]);
  for (const line of ['revenue', 'operatingIncome', 'netIncome', 'operatingCashFlow', 'capex']) assert.deepEqual(meta.report.derivedQuarters[line], plain.report.derivedQuarters[line], line);
});

test('report: filings the data sets lack come from their instance, the rest is listed to be fetched', () => {
  const cik = firm('ORCL').cik, cells = ['revenue', 'operatingIncome', 'netIncome', 'operatingCashFlow', 'capex'].map((l) => cellOf('ORCL', l, '2026-11-30')), accn = cells[0].accn, known = FIRMS.sub.find((s) => Number(s[1]) === Number(cik))[0];
  const xml = '<xbrl xmlns="http://www.xbrl.org/2003/instance" xmlns:us-gaap="http://fasb.org/us-gaap/2026"><unit id="u"><measure>iso4217:USD</measure></unit>' + cells.map((c, i) => { const p = c.parts ? c.parts[0] : { ...c, val: c.value };
    return `<context id="c${i}"><entity><identifier scheme="x">${cik}</identifier></entity><period><startDate>${p.start}</startDate><endDate>${p.end}</endDate></period></context><us-gaap:${c.concept} contextRef="c${i}" decimals="-6" unitRef="u">${p.val}</us-gaap:${c.concept}>`; }).join('') + '</xbrl>';
  const file = (name) => cik + '/' + name + '.xml.gz', without = run('sets-only'), withIt = run('with-instance', (x) => { x.instances = { [file(accn)]: xml, [file(known)]: xml }; }), list = (r) => r.missing.filter((m) => m.cik === cik).map((m) => m.accn);
  assert.equal(withIt.code, 0, withIt.err);
  assert.deepEqual([without.report.input.fromInstances, withIt.report.input.fromInstances], [0, 1], 'a filing of the sets is not read a second time');
  assert.deepEqual([without, withIt].map((r) => r.report.factsWithoutPrecision.ofTheQuarters.cause['filing-not-in-input']), [9, 4], 'five facts of Oracle; four of United Energy are still missing');
  assert.deepEqual([list(without).includes(accn), list(withIt).includes(accn), without.report.input.missingFilings], [true, false, without.missing.length]);
  // Behind a year only: listed if filed since the first day of the sets, not if filed before.
  const alone = (day) => list(run('year-only-' + day, (x) => { const y = x.firms.find((f) => f.cik === cik).years[2]; for (const c of Object.values(y)) if (c?.accn) { c.accn = 'year-only'; c.filed = day; } })).includes('year-only');
  assert.deepEqual([alone('2026-12-04'), alone('2001-01-01')], [true, false]);
  for (const [name, instances, message] of [['no-wanted-instance', { [file('another')]: xml }, /none of the wanted filings/], ['no-instance-folder', {}, /no such folder/]]) { const r = run(name, (x) => { x.instances = instances; }); assert.equal(r.code, 1); assert.match(r.err, message); }
  const fetch = spawnSync(process.execPath, [path.join(ROOT, 'scripts/sec-instance-fetch.js'), '--sec', TMP, '--out', TMP, '--filings', 'x.json', '--only', 'ORCL'], { encoding: 'utf8' });
  assert.equal(fetch.status, 2); assert.match(fetch.stderr, /--only/);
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
  const own = new Set(['lib/filed-precision.js', 'scripts/filed-precision-report.js', 'scripts/sec-instance-fetch.js',
    'lib/official-parts.js', 'scripts/official-snapshot-shadow.js',
    'lib/official-store-inputs.js', 'scripts/official-store-build.js', 'scripts/sec-precision-fetch.js',
    'scripts/official-cash-balance.js']), hits = []; // the shadow run of step 6, kept out of the chain by tests/official-parts.test.js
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

test('a huge rate is judged by its own size: the points limit holds up to 100 %, beyond that the same share', () => {
  const at = (value, uncertainty) => ({ value, uncertainty }), one = at(100, 0);
  for (const [n, u, ok] of [[-1400, 13.9, true], [-1400, 14.1, false], [99, 1, true], [99, 1.01, false], [-300, 3, true], [-300, 3.1, false]]) // a margin of -1,400 % may be off by 14 points, one of 99 % by one
    assert.equal(P.safeRatio(at(n, u), one, { kind: 'margin' }).value !== null, ok, 'margin ' + n + ' ' + u);
  for (const [n, u, ok] of [[1100, 49.9, true], [1100, 50.1, false], [200, 5, true], [150, 5.1, false], [60, 5.1, false]]) // growth of 1,000 % may be off by 50 points, one of 50 % or less by five
    assert.equal(P.safeGrowth(at(n, u), one).value !== null, ok, 'growth ' + n + ' ' + u);
});
test('a turned outlay beside a negative cash flow is no mixture: the two are different lines', () => {
  const f = (concept, value, turned) => ({ accn: 'a', concept, start: '2026-01-01', end: '2026-03-31', unit: 'USD', value, precision: { halfUnit: 1, ...(turned && { turned }) } });
  const flow = P.freeCashFlowFigure(P.printedFigure(f('NetCashProvidedByUsedInOperatingActivities', -5000)), P.printedFigure(f('PaymentsToAcquirePropertyPlantAndEquipment', 3000, true)));
  assert.deepEqual([flow.state, flow.value], ['usable', -8000]);
});
