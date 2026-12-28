'use strict';
// tests/sec-long-years.test.js: fiscal years older than the printed statements (lib/sec-long-years.js, W17). The three real firms are cut
// from their companyfacts file: annual figures of the 10-Ks, the lines the reader and its proofs need.
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
const { filedStatements } = require('../lib/sec-official-statements.js');
const { longYears } = require('../lib/sec-long-years.js');
const ASOF = '2026-12-19', opt = (more) => ({ asOf: ASOF, sic: 3674, ...more });
const real = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-long-years', name + '.json'), 'utf8'));
const EX = 'RevenueFromContractWithCustomerExcludingAssessedTax', M = 1e6;
const mio = (c) => (c?.value === null || c === undefined ? null : Math.round(c.value / 1e5) / 10);
const years = (long, line) => long.years.map((y) => [y.end.slice(0, 4), mio(y[line])]);

/**
 * A made-up firm with calendar years. `line(year, filedFor)` gives the figure of a year as the 10-K of the year `filedFor` prints it; every
 * 10-K prints three years of flows and two balance sheets, as real ones do.
 */
const LINES = { OperatingIncomeLoss: (y) => (y % 3 ? 5 : -5) * M + y, NetIncomeLoss: (y) => 3 * M + y, NetCashProvidedByUsedInOperatingActivities: (y) => 4 * M + y, Revenues: (y) => 100 * M + (y - 2000) * M + 1, Assets: (y) => 900 * M + y, LiabilitiesCurrent: (y) => 80 * M + y };
const INSTANT = new Set(['Assets', 'LiabilitiesCurrent']);
function firm(lines = {}, { from = 2012, to = 2025, skip = [], unit = 'USD', day = '02-20' } = {}) {
  const gaap = {};
  for (const [concept, value] of Object.entries({ ...LINES, ...lines })) {
    const rows = [];
    for (let k = from; k <= to; k++) if (!skip.includes(k)) for (const y of INSTANT.has(concept) ? [k, k - 1] : [k, k - 1, k - 2]) {
      const val = value && value(y, k);
      if (Number.isFinite(val)) rows.push({ ...(!INSTANT.has(concept) && { start: `${y}-01-01` }), end: `${y}-12-31`, val, accn: `0000000001-${String(k + 1).slice(2)}-000001`, form: '10-K', filed: `${k + 1}-${day}` });
    }
    if (rows.length) gaap[concept] = { units: { [unit]: rows } };
  }
  return { cik: 1, entityName: 'Test', facts: { 'us-gaap': gaap } };
}
/** The printed statements stand in: seven years as the facts give them; `edit` changes what the pages say. */
const official = (facts, edit = () => {}, more) => { const o = JSON.parse(JSON.stringify(filedStatements(facts, opt(more)))); delete o.beforeFaceCheck; edit(o); return o; };
const long = (facts, edit, more) => longYears(facts, official(facts, edit, more), opt(more));
const notRead = { value: null, reason: 'statement-not-read' };

test('seven years stay seven years: the depth is an option of the reader, and nothing changes without it', () => {
  const facts = firm(), seven = filedStatements(facts, opt());
  assert.equal(seven.years.length, 7);
  assert.equal(filedStatements(facts, opt({ years: 20, lookbackDays: 7300 })).years.length, 16);
  assert.deepEqual(filedStatements(facts, opt({ years: 7, lookbackDays: 2900 })), seven);
  assert.equal(filedStatements(facts, opt({ lookbackDays: 7300 })).years.length, 7, 'the number of years holds by itself');
  assert.ok(filedStatements(facts, opt({ years: 20 })).years.length <= 8, 'and so does the look back');
});

test('the older years follow the printed ones without a gap, each figure with its filing', () => {
  const l = long(firm());
  assert.deepEqual(l.years.map((y) => y.end.slice(0, 4)), ['2018', '2017', '2016', '2015', '2014', '2013', '2012', '2011', '2010']);
  assert.deepEqual(l.years[0].operatingIncome, { value: -5 * M + 2018 + (2018 % 3 ? 10 * M : 0), start: '2018-01-01', end: '2018-12-31', unit: 'USD', concept: 'OperatingIncomeLoss', accn: '0000000001-21-000001', form: '10-K', filed: '2021-02-20', derivation: 'reported-year' });
  assert.deepEqual(['revenue', 'assets', 'currentLiabilities'].map((k) => mio(l.years[0][k])), [118, 900, 80]);
  assert.equal(long(firm({}, { from: 2021 })), null, 'a young firm has no older years');
});

test('the series ends after seventeen years, for every filer alike', () => {
  const l = long(firm({}, { from: 2009 })); // the first tagged report also prints 2008 and 2007
  assert.deepEqual([l.years.length + 7, l.years.at(-1).end], [17, '2009-12-31']);
});

test('a line is continued only where the filed figure is the printed one', () => {
  // The page prints another operating income than the tag holds: whatever the tag says about older years is not that line.
  assert.equal(long(firm(), (o) => o.years.forEach((y) => { y.operatingIncome.value += 7 * M; })), null, 'without operating income there is no pair and no series');
  // One year of the overlap contradicts: the tag is refused, not outvoted.
  assert.equal(long(firm(), (o) => { o.years[3].revenue.value *= 1.05; }), null);
  // A line that no printed year holds is not opened by the facts either.
  assert.equal(long(firm(), (o) => o.years.forEach((y) => { y.operatingIncome = { value: null, reason: 'not-on-statement' }; })), null);
  // The balance lines stand by themselves.
  const l = long(firm(), (o) => o.balance.forEach((b) => { b.currentLiabilities.value += M; }));
  assert.deepEqual([mio(l.years[0].revenue), mio(l.years[0].assets), l.years[0].currentLiabilities], [118, 900, undefined]);
});

test('the tag itself is held against the page, also in a year the facts alone cannot settle', () => {
  // Ecolab: a lease line beside revenue keeps the facts-only reader from naming a total; the tag still holds the printed figure in all seven years.
  const unsettled = (o) => o.years.forEach((y) => { const n = Number(y.end.slice(0, 4)); y.revenue = { value: LINES.Revenues(n), end: y.end, concept: EX, accn: `0000000001-${Math.min(n + 2, 2025) - 1999}-000001`, filed: `${Math.min(n + 2, 2025) + 1}-02-20` }; });
  const facts = firm({ Revenues: null, [EX]: LINES.Revenues, OperatingLeaseLeaseIncome: (y) => (y >= 2019 ? 2 * M + y : undefined) });
  assert.match(filedStatements(facts, opt()).years[0].revenue.reason, /^no-proven-total/);
  const l = long(facts, unsettled);
  assert.deepEqual([l.years.length, mio(l.years[0].revenue), l.years[0].revenue.concept], [9, 118, EX]);
  // The same tag with another figure than the page in one of those years is refused.
  assert.equal(long(facts, (o) => { unsettled(o); o.years[5].revenue.value += 9 * M; }), null);
});

test('a tag that is a part of the printed total in its own filing is refused, an older filing of it before a restatement is not held against the page', () => {
  // Wyndham Hotels: 1,430 of contracts within 2,053 in the filing the printed 2019 comes from. The tag gives no older total either.
  const part = firm({ [EX]: (y, k) => (y <= 2018 ? LINES.Revenues(y) : k >= 2021 ? 70 * M + y : undefined), Revenues: (y) => (y >= 2018 ? LINES.Revenues(y) : undefined) });
  assert.equal(long(part), null);
  // Synopsys: the old tag holds 2020 as first filed, the page of a later report prints it restated under the new one.
  const moved = firm({ Revenues: (y, k) => (k <= 2020 ? LINES.Revenues(y) : undefined), [EX]: (y, k) => (k > 2020 ? LINES.Revenues(y) - (y === 2020 ? 9 * M : 0) : undefined) });
  assert.deepEqual(long(moved).years.slice(0, 2).map((y) => [mio(y.revenue), y.revenue.concept]), [[118, 'Revenues'], [117, 'Revenues']]);
});

test('another name of the revenue line is joined where one year carries both with the same figure', () => {
  const both = (last) => firm({ Revenues: null, [EX]: (y, k) => (k >= 2018 && (y >= 2017 || last(y) === 'same') ? LINES.Revenues(y) : k >= 2018 && y === 2016 ? 90 * M : undefined), SalesRevenueNet: (y, k) => (k < 2018 ? LINES.Revenues(y) : undefined) });
  const l = long(both(() => 'same'));
  assert.deepEqual([l.years[1].revenue.concept, l.years[2].revenue.concept, l.years[3].revenue.concept].map((c) => c.slice(0, 7)), ['Revenue', 'Revenue', 'SalesRe']);
  assert.equal(l.years.at(-1).end, '2010-12-31');
});

test('without such a year only the own sum of the filing proves the other name to be the whole line', () => {
  // The new standard changed every year it was applied to: 2016 and 2017 differ under the two names.
  const lines = { Revenues: null, [EX]: (y, k) => (k >= 2018 ? LINES.Revenues(y) : undefined), SalesRevenueNet: (y, k) => (k < 2018 ? LINES.Revenues(y) * 1.02 : undefined) };
  const cut = long(firm(lines));
  assert.deepEqual(cut.years.map((y) => y.end.slice(0, 4)), ['2018', '2017', '2016'], 'the years under the old name are not joined');
  const proven = long(firm({ ...lines, CostOfRevenue: (y, k) => (k < 2018 ? 60 * M : undefined), GrossProfit: (y, k) => (k < 2018 ? lines.SalesRevenueNet(y, k) - 60 * M : undefined) }));
  assert.deepEqual([proven.years.at(-1).end, proven.years[3].revenue.proof], ['2010-12-31', 'gross-profit']);
});

test('a name the pages have contradicted stays out even with a sum of its own', () => {
  // Two printed years give a total above the tag's figure, five agree under another tag: the years that carry only the contradicted tag stay empty.
  const facts = firm({ Revenues: (y, k) => (k >= 2024 || k <= 2017 ? LINES.Revenues(y) : undefined), [EX]: (y, k) => (k > 2017 && k < 2024 ? LINES.Revenues(y) : undefined), CostOfRevenue: () => 60 * M, GrossProfit: (y) => LINES.Revenues(y) - 60 * M });
  const agreed = long(facts), l = long(facts, (o) => { for (const y of o.years) if (y.revenue.concept === 'Revenues') y.revenue.value *= 1.2; });
  assert.equal(agreed.years.at(-1).end, '2010-12-31');
  assert.deepEqual([l.years.at(-1).end, l.years.at(-1).revenue.concept], ['2016-12-31', EX]);
});

test('a restated year: the newest printed value counts, and the first one is named', () => {
  const l = long(firm({ OperatingIncomeLoss: (y, k) => LINES.OperatingIncomeLoss(y) - (y === 2016 && k === 2018 ? 9 * M : 0) }));
  const c = l.years.find((y) => y.end === '2016-12-31').operatingIncome;
  assert.deepEqual([mio(c), mio({ value: c.restated.from }), c.filed], [-14, -5, '2019-02-20']);
});

test('only a year that the statements of a report print counts: three for flows, two for balances; an older one comes from a note', () => {
  // The report for 2018 names revenue and assets of 2015 and 2016 in a note, on another basis (Qualys: 197.9 instead of 164.3 for 2015).
  const facts = firm(), add = (c, y, val) => facts.facts['us-gaap'][c].units.USD.push({ ...(!INSTANT.has(c) && { start: `${y}-01-01` }), end: `${y}-12-31`, val, accn: '0000000001-19-000001', form: '10-K', filed: '2019-02-20' });
  add('Revenues', 2015, 170 * M); add('Assets', 2016, 500 * M);
  const l = long(facts), y = (n) => l.years.find((x) => x.end.startsWith(n));
  assert.deepEqual([mio(y('2015').revenue), y('2015').revenue.filed, mio(y('2016').assets), y('2016').assets.filed], [115, '2018-02-20', 900, '2018-02-20']);
});

test('a total of zero, or one below a net part of the same filing, is no total', () => {
  const l = long(firm({ Revenues: (y) => (y === 2015 ? 0 : y === 2013 ? 40 * M : LINES.Revenues(y)), SalesRevenueGoodsNet: (y) => (y === 2013 ? 90 * M : y === 2016 ? 50 * M : undefined), RealEstateRevenueNet: (y) => (y === 2011 ? 120 * M : undefined) }));
  const y = (n) => l.years.find((x) => x.end.startsWith(n)).revenue;
  assert.deepEqual([y('2015').reason, y('2013').reason, y('2011').reason, mio(y('2016')), mio(y('2014'))], ['zero-revenue', 'larger-total-in-the-filing:SalesRevenueGoodsNet', 'larger-total-in-the-filing:RealEstateRevenueNet', 116, 114]);
});

test('two totals in one filing: the smaller one is not the line, even where its own sum fits', () => {
  // Intercontinental Exchange 2015: 4,682 of revenue, 3,338 less transaction-based expenses, and only the second one fits operating expenses and result.
  const l = long(firm({ [EX]: (y) => (y === 2015 ? 80 * M : LINES.Revenues(y)), Revenues: (y) => (y <= 2016 ? LINES.Revenues(y) : undefined), OperatingExpenses: (y) => (y === 2015 ? 80 * M - LINES.OperatingIncomeLoss(y) : undefined) }));
  const y = (n) => l.years.find((x) => x.end.startsWith(n)).revenue;
  assert.deepEqual([y('2015').value, y('2015').reason, mio(y('2016')), mio(y('2014'))], [null, 'larger-total-in-the-filing:Revenues', 116, 114]);
});

test('another business under the same number: the years before it are cut off', () => {
  // From the report for 2017 on every figure is that of the firm that took the registrant over; nothing repeats the report for 2016.
  const other = Object.fromEntries(Object.entries(LINES).map(([c, v]) => [c, (y, k) => (k >= 2017 ? v(y) : v(y) * 3.3)]));
  const l = long(firm(other));
  assert.deepEqual(l.years.map((y) => y.end.slice(0, 4)), ['2018', '2017', '2016', '2015']);
  assert.deepEqual(l.cut, { filed: '2018-02-20', year: '2016-12-31', why: 'no-figure-of-the-year-before-repeated' });
  // One repeated figure is enough: a sold business changes revenue and profit of the past, not its net income.
  const sold = long(firm({ ...other, NetIncomeLoss: LINES.NetIncomeLoss }));
  assert.deepEqual([sold.years.at(-1).end, sold.cut], ['2010-12-31', undefined]);
});

test('a missing fiscal year or a changed year end stops the series', () => {
  const facts = firm({}, { skip: [2014, 2015, 2016] }); // the report for 2017 still prints 2015
  assert.equal(long(facts).years.at(-1).end, '2015-12-31');
  // Years to September before 2016, calendar years since: the reports go on repeating each other, the fifteen months between do not count as a step.
  const moved = firm();
  for (const { units } of Object.values(moved.facts['us-gaap'])) for (const f of units.USD) if (f.end < '2016') Object.assign(f, f.start && { start: `${Number(f.start.slice(0, 4)) - 1}-10-01` }, { end: f.end.slice(0, 4) + '-09-30' });
  assert.equal(long(moved).years.at(-1).end, '2016-12-31');
});

test('a year without an admissible figure stays empty with its reason, older ones follow', () => {
  const l = long(firm({ OperatingIncomeLoss: (y, k) => (y === 2015 && k === 2017 ? -LINES.OperatingIncomeLoss(y) : y === 2015 && k !== 2015 ? undefined : LINES.OperatingIncomeLoss(y)) }));
  const y = l.years.find((x) => x.end === '2015-12-31');
  assert.deepEqual([y.operatingIncome.value, y.operatingIncome.reason, mio(y.revenue)], [null, 'sign-differs-between-filings', 115]);
  assert.equal(l.years.at(-1).end, '2010-12-31');
});

test('the series ends with the oldest year that has both revenue and operating income', () => {
  const l = long(firm({ OperatingIncomeLoss: (y) => (y >= 2014 ? LINES.OperatingIncomeLoss(y) : undefined) }));
  assert.equal(l.years.at(-1).end, '2014-12-31');
});

test('another currency, a held firm or a withdrawn year give nothing', () => {
  assert.equal(long(firm(), (o) => { o.currency = 'CAD'; }), null);
  assert.equal(long(firm(), (o) => { o.status = 'registrant-history-unclear'; }), null);
  assert.equal(longYears(firm(), official(firm()), opt({ withdrawn: { hold: 'notice-not-read', rules: [] } })), null);
  const l = longYears(firm(), official(firm()), opt({ filings: [{ form: '10-K', filed: '2017-02-20', reportDate: '2016-12-31', accn: '0000000001-17-000001' }], withdrawn: { hold: null, rules: [{ from: '2026-01-01', end: '2016-12-31', kind: 'year' }] } })), y = l.years.find((x) => x.end === '2016-12-31');
  assert.deepEqual([y.revenue.value, y.revenue.reason, l.years.at(-1).end], [null, 'withdrawn-by-issuer', '2010-12-31']);
});

test('the last printed year without a page is read as an older one, a refused one stays empty', () => {
  const page = long(firm(), (o) => { o.years[6].revenue = o.years[6].operatingIncome = notRead; });
  assert.deepEqual(page.years.slice(0, 2).map((y) => [y.end.slice(0, 4), mio(y.revenue), mio(y.assets)]), [['2019', 119, null], ['2018', 118, 900]]);
  const refused = long(firm(), (o) => { o.years[6].revenue = { value: null, reason: 'several-revenue-rows-without-a-total' }; });
  assert.equal(refused.years[0].end, '2018-12-31');
  // A page missing between two read ones is a gap of the printed series and is not filled.
  const between = long(firm(), (o) => { o.years[3].revenue = notRead; });
  assert.equal(between.years[0].end, '2018-12-31');
});

/** Where the page and the facts alone differ in the seven years of the two firms: NRG 2021 (the facts-only reader takes the contract part), Vicor 2025 (two totals). */
const nrgPage = (o) => { Object.assign(o.years.find((y) => y.end === '2021-12-31').revenue, { value: 26989 * M, concept: 'Revenues' }); };
const vicrPage = (o) => { o.years[0].revenue = { value: null, reason: 'two-revenue-totals-on-the-statement' }; };

test('NRG, real: sign changes and the fall of revenue from 2014 on, each year as its newest 10-K prints it', () => {
  const l = longYears(real('nrg'), official(real('nrg'), nrgPage, { sic: 4911 }), opt({ sic: 4911 }));
  assert.deepEqual(years(l, 'operatingIncome').slice(0, 8), [['2018', 982], ['2017', -741], ['2016', 33], ['2015', -4051], ['2014', 1271], ['2013', 343], ['2012', 350], ['2011', 635]]);
  assert.deepEqual(years(l, 'revenue').slice(0, 6), [['2018', 9478], ['2017', 9074], ['2016', 8915], ['2015', 12328], ['2014', 15868], ['2013', 11295]]);
});

test('Vicor, real: the contract revenue of 2018 and the sales line before it are one line, the filings show both for 2017', () => {
  const l = longYears(real('vicr'), official(real('vicr'), vicrPage, { sic: 3679 }), opt({ sic: 3679 }));
  assert.deepEqual(years(l, 'revenue').slice(0, 5), [['2018', 291.2], ['2017', 227.8], ['2016', 200.3], ['2015', 220.2], ['2014', 225.7]]);
  assert.deepEqual([...new Set(l.years.map((y) => y.revenue.concept))], [EX, 'SalesRevenueNet']);
});

test('Knight-Swift, real: the years of Swift under this number are cut off, Knight took it over in 2017', () => {
  const l = longYears(real('knx'), official(real('knx'), () => {}, { sic: 4213 }), opt({ sic: 4213 }));
  assert.deepEqual([l.years.map((y) => y.end.slice(0, 4)), l.cut.filed], [['2018', '2017', '2016', '2015'], '2018-03-01']);
  assert.deepEqual(years(l, 'revenue')[2], ['2016', 1118]);
});
