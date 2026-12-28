'use strict';
// tests/sec-long-years.test.js: two fiscal years out of one filing (lib/sec-long-years.js, W17, method decision of 2026-12-28, points 5 and 6).
// Fortune Brands is cut from its stored pages and companyfacts; the made-up firm prints three years of flows in every 10-K, as real ones do.
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
const { officialStatements } = require('../lib/sec-official-statements.js');
const { yearPairs } = require('../lib/sec-long-years.js');
const ASOF = '2026-12-19', M = 1e6, EX = 'RevenueFromContractWithCustomerExcludingAssessedTax';
const accnOf = (k) => `0000000001-${String(k + 1).slice(2)}-000001`;
const PRETAX = 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest';
const LINES = { Revenues: (y) => (100 + y - 2000) * M, [PRETAX]: (y) => 4 * M + y, IncomeTaxExpenseBenefit: () => M, OperatingIncomeLoss: (y) => (y % 2 ? 5 : -5) * M, NetIncomeLoss: (y) => 3 * M + y, NetCashProvidedByUsedInOperatingActivities: (y) => 4 * M + y };
const LABEL = { Revenues: 'Total revenues', [EX]: 'Revenue', OperatingIncomeLoss: 'Operating income (loss)', [PRETAX]: 'Income before income taxes', IncomeTaxExpenseBenefit: 'Income tax expense', NetIncomeLoss: 'Net income (loss)' };
/**
 * Calendar years; `lines[concept](year, filedFor)` is the figure of a year as the 10-K of the year `filedFor` prints it. Filings for 2021 and later have
 * a stored page (data sets begin with 2022), older ones stand in companyfacts only. `columns` years per filing, `edit` changes the input before it is read.
 */
function read(lines = {}, { from = 2017, to = 2025, columns = 3, pageFrom = 2021, skip = [], edit = () => {}, more = {} } = {}) {
  const gaap = {}, prints = {}, filings = [];
  for (let k = to; k >= from; k--) if (!skip.includes(k)) filings.push({ accn: accnOf(k), form: '10-K', filed: `${k + 1}-02-20`, reportDate: `${k}-12-31` });
  for (const [concept, value] of Object.entries({ ...LINES, ...lines })) {
    if (!value) continue;
    const rows = [];
    for (const f of filings) for (let i = 0; i < columns; i++) {
      const k = Number(f.reportDate.slice(0, 4)), y = k - i, val = value(y, k);
      if (!Number.isFinite(val)) continue;
      rows.push({ ...(concept !== 'Assets' && { start: `${y}-01-01` }), end: `${y}-12-31`, val, accn: f.accn, form: '10-K', filed: f.filed });
      if (k >= pageFrom && LABEL[concept]) {
        const page = (prints[f.accn] ||= [{ kind: 'income', tol: 0.01, rows: [] }])[0].rows, row = page.find((r) => r.concept === 'us-gaap:' + concept) || page[page.push({ concept: 'us-gaap:' + concept, label: LABEL[concept], values: {} }) - 1];
        row.values[`${y}12|12`] = val;
      }
    }
    if (rows.length) gaap[concept] = { units: { USD: rows } };
  }
  const input = { facts: { cik: 1, entityName: 'Test', facts: { 'us-gaap': gaap } }, options: { asOf: ASOF, sic: 3674, filings, prints, ...more } };
  edit(input);
  const official = officialStatements(input.facts, input.options);
  assert.equal(official.status, 'ok');
  return yearPairs(input.facts, official, { years: 7, ...input.options });
}
const mio = (c) => (c ? [c.newer / M, c.older / M] : null), of = (r, line) => r.pairs.map((p) => mio(p[line])), filedFor = (r) => r.pairs.map((p) => (p.accn ? 2000 + Number(p.accn.slice(11, 13)) - 1 : null));

test('seven fiscal years at most, each pair out of the newest filing that prints both', () => {
  const r = read();
  assert.deepEqual(r.ends.map((e) => e.slice(0, 4)), ['2025', '2024', '2023', '2022', '2021', '2020', '2019']);
  assert.deepEqual(filedFor(r), [2025, 2025, 2024, 2023, 2022, 2021]);
  assert.deepEqual(of(r, 'revenue')[0], [125, 124]);
  assert.ok(r.pairs.every((p) => !p.open && p.revenue && p.operatingIncome));
  assert.deepEqual([r.pairs[0].newer, r.pairs[0].older, r.pairs[0].form, r.pairs[0].filed, r.pairs[0].revenue.unit, r.pairs[0].revenue.concept], ['2025-12-31', '2024-12-31', '10-K', '2026-02-20', 'USD', 'Revenues']);
});

test('the store keeps up to seventeen years, by the same rules', () => {
  const r = read({}, { from: 2005, more: { years: undefined } });
  assert.deepEqual([r.ends.length, r.ends.at(-1), r.pairs.some((p) => p.open), filedFor(r).at(-1)], [17, '2009-12-31', false, 2011]);
  assert.deepEqual(r.pairs.slice(0, 6), read({}, { from: 2005 }).pairs, 'the seven newest years are the same in both');
});

test('old 100, the comparison year newly 70: each pair stays on its own basis', () => {
  // From the filing for 2023 on, every year is printed without the business that was sold.
  const r = read({ Revenues: (y, k) => (k >= 2023 ? 70 : 100) * M });
  assert.deepEqual(of(r, 'revenue'), [[70, 70], [70, 70], [70, 70], [70, 70], [100, 100], [100, 100]]);
});

test('Fortune Brands: the spin-off of 2022 is no fall, year by year from the pages', () => {
  const f = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-long-years', 'fbin.json'), 'utf8')), options = { asOf: ASOF, sic: f.sic, filings: f.filings, prints: f.prints };
  const official = officialStatements(f.facts, options), r = yearPairs(f.facts, official, { ...options, years: 7 }), one = (x) => Math.round(x * 10) / 10;
  assert.deepEqual(of(r, 'revenue').map((p) => p.map(one)), [[4463.2, 4609], [4609, 4626.2], [4626.2, 4723], [4723, 4801.1], [4801.1, 3621.3], [6090.3, 5764.6]]);
  assert.ok(r.pairs.every((p) => p.operatingIncome.newer > 0 && p.operatingIncome.older > 0));
  // The newest single value of each year would show a fall of 37 percent from 2019 to 2020 that no filing prints.
  const single = official.years.map((y) => y.revenue.value);
  assert.ok(single[5] / single[6] < 0.64 && r.pairs[5].revenue.newer / r.pairs[5].revenue.older > 1.05);
});

test('a firm that prints two years: the seventh year comes from a filing without a stored page, by the printed line only', () => {
  const r = read({}, { columns: 2 });
  assert.deepEqual([r.ends.length, filedFor(r)[5], r.pairs[5].source, mio(r.pairs[5].revenue)], [7, 2020, 'companyfacts', [120, 119]]);
  assert.equal(r.pairs[4].source, 'page');
  // From 2021 on the page prints a total under another tag and this tag is a part of it: it is not that line, and the older pair stays open.
  const tag = read({ [EX]: (y, k) => (k >= 2021 ? 200 * M : NaN) }, { columns: 2, edit: ({ options }) => { for (const p of Object.values(options.prints)) p[0].rows = p[0].rows.filter((r) => r.concept !== 'us-gaap:Revenues'); } }).pairs[5];
  assert.match(tag.open.revenue, /^not-proven-to-be-the-printed-line:Revenues/);
  assert.equal(tag.revenue, undefined);
  assert.ok(tag.operatingIncome, 'the other line stands on its own proof');
  // A larger total beside the figure in the same old filing: a part, not the whole.
  const part = read({ SalesRevenueGoodsNet: (y, k) => (k <= 2020 ? 300 * M : NaN) }, { columns: 2 }).pairs[5];
  assert.match(part.open.revenue, /^larger-total-in-the-filing:SalesRevenueGoodsNet/);
});

test('another name of revenue in the old filing joins only where one filing carries both with one figure', () => {
  const lines = (both) => ({ Revenues: (y, k) => (k >= 2021 ? (100 + y - 2000) * M : NaN), [EX]: (y, k) => (k <= 2020 || (both && k === 2021) ? (100 + y - 2000) * M : NaN) });
  const page = ({ options }) => { for (const p of Object.values(options.prints)) p[0].rows = p[0].rows.filter((r) => r.concept !== 'us-gaap:' + EX); };
  assert.deepEqual(mio(read(lines(true), { columns: 2, edit: page }).pairs[5].revenue), [120, 119]);
  assert.match(read(lines(false), { columns: 2, edit: page }).pairs[5].open.revenue, /^not-proven-to-be-the-printed-line/);
});

test('the newest filing that prints both years decides, readable or not: no older version stands in', () => {
  const r = read({}, { edit: ({ options }) => { const [s] = options.prints[accnOf(2024)]; s.rows = s.rows.filter((x) => x.label !== 'Operating income (loss)'); } });
  // 2023 and 2022 stand in the filing for 2024 and in the older one for 2023.
  assert.equal(filedFor(r)[2], 2024);
  assert.ok(r.pairs[2].open.operatingIncome && r.pairs[2].revenue && r.pairs[2].operatingIncome === undefined);
});

test('an empty newest year opens its own pair and leaves the years before it proven', () => {
  const r = read({}, { edit: ({ options }) => { const [s] = options.prints[accnOf(2025)]; s.rows = s.rows.filter((x) => x.label !== 'Operating income (loss)'); } });
  assert.deepEqual(r.pairs.map((p) => !!p.operatingIncome), [false, false, true, true, true, true]);
  assert.ok(r.pairs.every((p) => p.revenue));
});

test('withdrawn filings: the pair is open, its years still count, and no older filing stands in', () => {
  // The notice of 2023 withdraws the figures of 2021 as first filed; the reports from then on give them anew.
  const rules = [{ from: '2023-06-01', end: '2021-12-31', kind: 'year' }], r = read({}, { columns: 2, more: { withdrawn: { hold: null, notices: [], rules } } });
  assert.deepEqual([r.ends.length, r.cut, filedFor(r)[3], r.pairs[3].open.revenue, r.pairs[4].open.revenue], [7, undefined, 2022, 'not-in-the-filing', 'withdrawn-by-issuer']);
  assert.deepEqual(r.pairs.map((p) => !p.open), [true, true, true, false, false, true]);
});

test('reports that are missing in companyfacts leave an open pair, not a shorter history', () => {
  const gone = [accnOf(2021), accnOf(2020)], r = read({}, { edit: ({ facts }) => { for (const n of Object.values(facts.facts['us-gaap'])) n.units.USD = n.units.USD.filter((f) => !gone.includes(f.accn)); } });
  assert.deepEqual([r.ends.length, r.cut, r.pairs[5].open?.revenue], [7, undefined, 'no-filing-prints-both-years']);
  assert.ok(r.pairs.slice(0, 5).every((p) => !p.open));
});

test('a notice nobody has read yet withdraws what was filed before it: open, however many years there are', () => {
  const withdrawn = { hold: null, notices: [], rules: [{ notice: 'n', from: '2024-06-01' }] };
  const r = read({}, { columns: 2, more: { withdrawn } });
  assert.deepEqual([r.ends.length, r.pairs.map((p) => !p.open)], [7, [true, true, false, false, false, false]]);
});

test('a new fiscal year end is a gap: the years do not follow each other, nothing is joined across it', () => {
  const r = read({}, { edit: ({ facts, options }) => {
    const shift = (d) => (d < '2023-01-01' ? d.replace('-12-31', '-06-30').replace(/^(\d{4})-01-01/, (_, y) => `${y - 1}-07-01`) : d);
    for (const n of Object.values(facts.facts['us-gaap'])) for (const f of n.units.USD) { f.start = shift(f.start); f.end = shift(f.end); }
    for (const p of Object.values(options.prints)) for (const row of p[0].rows) row.values = Object.fromEntries(Object.entries(row.values).map(([k, v]) => [k < '202301' ? k.replace('12|', '06|') : k, v]));
  } });
  const i = r.pairs.findIndex((p) => p.open?.revenue === 'years-do-not-follow');
  assert.deepEqual([r.pairs[i].newer, r.pairs[i].older], ['2023-12-31', '2022-06-30']);
  assert.equal(r.pairs[i].open.operatingIncome, 'years-do-not-follow');
  assert.ok(r.ends.at(-1) >= '2019-12-01', 'the window ends seven years back, also with a gap');
});

test('a young firm has the years it has, and no pair is open', () => {
  const r = read({}, { from: 2023, columns: 2 });
  assert.deepEqual([r.ends.length, r.pairs.some((p) => p.open)], [4, false]);
  assert.equal(read({}, { from: 2025, columns: 1 }).pairs.length, 0);
});

test('no revenue, or a negative one, proves no change; the sign of the result stands all the same', () => {
  for (const v of [0, -3 * M]) {
    const r = read({ Revenues: (y) => (y === 2022 ? v : 100 * M) });
    assert.deepEqual(r.pairs.map((p) => p.open?.revenue || null), v ? [null, null, 'negative-revenue', 'negative-revenue', null, null] : [null, null, 'zero-revenue', 'zero-revenue', null, null]);
    assert.ok(r.pairs.every((p) => p.operatingIncome));
  }
  for (const v of [0, -3 * M]) assert.ok(read({ Revenues: (y) => (y === 2018 ? v : 100 * M) }, { from: 2016, more: { years: 9 } }).pairs.filter((p) => /2018/.test(p.newer + p.older)).every((p) => p.open?.revenue), 'a filing without a stored page');
});

test('another business under the same number: its own filings are no history of this one', () => {
  // Up to the filing for 2021 the number belonged to another firm: the filing for 2022 repeats none of its figures.
  const other = (f) => (y, k) => (k <= 2021 ? 7 * f(y) + 13 : f(y));
  const r = read(Object.fromEntries(Object.entries(LINES).map(([c, f]) => [c, other(f)])));
  assert.deepEqual([r.ends.at(-1), r.cut.year], ['2020-12-31', '2021-12-31']);
  assert.deepEqual(filedFor(r), [2025, 2025, 2024, 2023, 2022]);
  // The filing for 2022 leaves out the flows of 2021. Only the other firm's filing for 2021 prints 2021 beside 2020, and it stays out.
  const all = Object.fromEntries(Object.entries({ ...LINES, Assets: (y) => (9000 + y) * M }).map(([c, f]) => [c, other(f)]));
  const w = read(all, { edit: ({ facts }) => { for (const node of Object.values(facts.facts['us-gaap'])) node.units.USD = node.units.USD.filter((f) => !(f.start && f.accn === accnOf(2022) && f.end === '2021-12-31')); } });
  assert.deepEqual([w.cut?.year, filedFor(w).at(-1), w.pairs.at(-1).open?.revenue], ['2021-12-31', null, 'no-filing-prints-both-years']);
});

test('the same business whose figures were all restated keeps its history: its balance sheet total of that day hardly moved (Penske 2024: 17,121 after 16,721)', () => {
  // Every flow of the years up to 2021 is another one in the filing for 2022, by a business that came in from the parent.
  const moved = (by) => { const other = (f) => (y, k) => (k <= 2021 ? by * f(y) : f(y)); return Object.fromEntries(Object.entries(LINES).map(([c, f]) => [c, other(f)])); };
  const last = (total) => { const r = read({ ...moved(0.955), Assets: (y, k) => (k <= 2021 ? total(y) : 9000 + y) * M }); return [r.ends.length, r.cut?.year]; };
  assert.deepEqual(last((y) => (9000 + y) / 1.024), [7, undefined], 'Penske Automotive 1.02, Chewy 1.00, Travel & Leisure 1.00');
  assert.deepEqual(last((y) => (9000 + y) / 1.07), [6, '2021-12-31'], 'Onto 1.11 after Nanometrics, USA Compression 1.15 after its predecessor: another business');
});

test('a figure repeated in whole or tenths of a million is the same figure (Forestar: 50.3 after 50.254)', () => {
  const other = (f) => (y, k) => (k <= 2021 ? 7 * f(y) + 13 : f(y)), all = Object.fromEntries(Object.entries(LINES).map(([c, f]) => [c, other(f)]));
  const cut = (own) => read({ ...all, NetIncomeLoss: (y, k) => (k <= 2021 ? own : 50.3) * M }).cut?.year;
  assert.deepEqual([cut(50.254), cut(50.24)], [undefined, '2021-12-31']);
});

test('one amount with two signs: the filing that turned it proves nothing, the sign of more filings stands (Onto 2021: 156.4 in two 10-Ks, minus 156.4 in the third)', () => {
  const turned = (by, from = 2024) => read({ OperatingIncomeLoss: (y, k) => (y === 2022 ? (k >= from ? -by : 7) : 5) * M });
  assert.deepEqual(turned(7).pairs.map((p) => p.open?.operatingIncome || null), [null, null, 'sign-differs-between-filings', null, null, null]);
  assert.deepEqual(turned(7, 2023).pairs.map((p) => p.open?.operatingIncome || null), Array(6).fill(null), 'two filings corrected the one before them');
  assert.ok(turned(7).pairs.every((p) => p.revenue), 'the revenue of these years stands');
  assert.deepEqual(turned(8).pairs.map((p) => p.open || null), Array(6).fill(null), 'another amount is a restatement');
});

test('only an annual report gives a pair: full years in a 10-Q or recast in an 8-K do not', () => {
  for (const form of ['10-Q', '8-K']) {
    const recast = ({ facts, options }) => { options.filings.push({ accn: '0000000001-26-000088', form, filed: '2026-06-01', reportDate: '2026-03-31' });
      for (const [c, node] of Object.entries(facts.facts['us-gaap'])) for (const [start, end] of [['2026-01-01', '2026-03-31'], ['2025-01-01', '2025-12-31'], ['2024-01-01', '2024-12-31']]) node.units.USD.push({ start, end, val: c === 'Revenues' ? 99 * M : 9 * M, accn: '0000000001-26-000088', form, filed: '2026-06-01' }); };
    assert.deepEqual(read({}, { edit: recast }).pairs.map((p) => p.accn), read().pairs.map((p) => p.accn), form);
  }
});

test('a filing that prints its statements in another currency gives no pair in this one', () => {
  const accn = accnOf(2022), euros = ({ facts, options }) => {
    for (const node of Object.values(facts.facts['us-gaap'])) node.units.EUR = node.units.USD.filter((f) => f.accn === accn).map((f) => ({ ...f }));
    const page = options.prints[accn][0]; for (const r of page.rows) r.unit = 'EUR';
    for (const kind of ['cash', 'balance']) options.prints[accn].push({ kind, tol: 0.01, rows: [{ concept: 'us-gaap:NetCashProvidedByUsedInOperatingActivities', label: 'Net cash', unit: 'EUR', values: { '202212|12': 4 * M } }] });
  };
  const r = read({}, { edit: euros, columns: 2 });
  assert.deepEqual(r.pairs.map((p) => p.open?.revenue || null), [null, null, null, 'another-unit', null, null]);
});

test('two columns that do not stand in one row are no pair', () => {
  const r = read({}, { edit: ({ options }) => { const rows = options.prints[accnOf(2021)][0].rows, i = rows.findIndex((x) => x.label === 'Total revenues'), row = rows[i];
    rows.splice(i, 1, { ...row, label: 'Total revenues', values: { '202112|12': row.values['202112|12'], '202012|12': row.values['202012|12'] } }, { concept: 'us-gaap:Revenues', label: 'Total net revenues', values: { '201912|12': row.values['201912|12'] } }); } });
  assert.ok(r.pairs[5].open?.revenue, JSON.stringify(r.pairs[5]));
});
