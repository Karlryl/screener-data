'use strict';
// tests/sec-quarter-series.test.js: the newest eight official quarters per US listing (W17 step 2c), on Apple's real companyfacts and printed income statements.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), zlib = require('node:zlib');
const { twelveMonths } = require('../lib/sec-twelve-months.js');
const L = require('../lib/sec-quarter-series.js'), W = require('../scripts/write-sec-quarter-series.js'), S = require('../scripts/sec-latest-report.js');
const { signature } = require('../lib/sec-latest-report.js');
const { exitTable } = require('../lib/sec-business-exits.js');
const fixture = (...p) => fs.readFileSync(path.join(__dirname, 'fixtures', ...p), 'utf8');
const CIK = '0000320193', Q = '0000320193-26-000020', K = '0000320193-26-000026', MID = '0000320193-25-000073', DAY = '2026-12-19';
const FACTS = fixture('sec-official-statements', 'aapl.json'), { filings: FILINGS, prints: PRINTS } = JSON.parse(fixture('sec-quarter-series', 'aapl.json'));
const plus = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10), clone = (x) => structuredClone(x);

/** SEC's filing list of Apple on a day; `more` adds rows [form, filed, end, accn, items]. */
function subsOn(day, more = [], names = []) {
  const f = [...more, ...FILINGS].filter((x) => x[1] <= day), col = (i) => f.map((x) => x[i] || '');
  return { cik: 320193, sic: '3571', formerNames: names, filings: { files: [], recent: { form: col(0), filingDate: col(1), reportDate: col(2), accessionNumber: col(3), items: col(4), primaryDocument: f.map(() => 'a.htm'), isXBRL: f.map(() => 1), isInlineXBRL: f.map(() => 1) } } };
}
const without = (accn) => { const f = JSON.parse(FACTS); for (const n of Object.values(f.facts['us-gaap'])) for (const u of Object.keys(n.units)) n.units[u] = n.units[u].filter((x) => x.accn !== accn); return f; };
const full = (day, o = {}) => L.readSeries({ subs: subsOn(day), facts: JSON.parse(FACTS), prints: PRINTS, asOf: day, ...o });
const APPLE = full(DAY).firm;
const ends = (f) => f.quarters.map((q) => q.end), cells = (f) => f.quarters.flatMap((q) => L.LINES.map((n) => q[n]));

/** A record of the reader with four plain quarters, changed by f. */
function record(f = () => {}) {
  const e = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31'], s = ['2026-07-01', '2026-04-01', '2026-01-01', '2025-10-01'];
  const cell = (i, label) => ({ value: 100 + i, unit: 'USD', start: s[i], end: e[i], form: '10-Q', filed: plus(e[i], 30), accn: '0000000009-26-00000' + i, label, derivation: 'reported-3M', parts: [{ accn: '0000000009-26-00000' + i }] });
  const r = { cik: '0000000009', status: 'ok', currency: 'USD', newest: { end: e[0], form: '10-Q', filed: plus(e[0], 30), accn: '0000000009-26-000000' }, years: [], balance: [],
    quarters: e.map((end, i) => ({ end, revenue: cell(i, 'Revenue'), grossProfit: cell(i, 'Gross profit'), operatingIncome: cell(i, 'Operating income'), netIncome: cell(i, 'Net income') })) };
  f(r);
  return r;
}
const one = (f) => L.firmSeries(record(f));

test('Apple: eight quarters newest first, printed ones as printed, fourth quarters marked as calculated with both filings', () => {
  assert.deepEqual(ends(APPLE), ['2026-09-26', '2026-06-27', '2026-03-28', '2025-12-27', '2025-09-27', '2025-06-28', '2025-03-29', '2024-12-28']);
  assert.deepEqual([APPLE.cik, APPLE.currency, APPLE.newestFiled], [CIK, 'USD', '2026-11-03']);
  const [k, q] = APPLE.quarters, page = fixture('sec-statement-page', 'aapl-10q-income.htm');
  assert.ok(L.LINES.every((n) => page.includes((q[n].value / 1e6).toLocaleString('en-US'))), 'the four figures stand on the page of the 10-Q');
  assert.deepEqual(q.revenue, { value: 109417000000, unit: 'USD', label: 'Net sales', derivation: 'reported-3M', form: '10-Q', filed: '2026-07-31', accn: Q, url: 'https://www.sec.gov/Archives/edgar/data/320193/000032019326000020/0000320193-26-000020-index.htm' });
  assert.deepEqual([k.netIncome.derivation, k.netIncome.accn, k.netIncome.basis.accn, k.netIncome.uncertainty], ['year-minus-9M', K, Q, 1000000]);
  assert.equal(APPLE.quarters.slice(0, 4).reduce((s, x) => s + x.revenue.value, 0), 478834000000, 'the four quarters add up to the printed year');
  assert.deepEqual(L.firmErrors(JSON.parse(L.firmText('AAPL', APPLE))), []);
});

test('a cell that does not fit is empty with its own reason, never the wrong figure and never 0', () => {
  const reason = (f, n = 'netIncome', i = 1) => { const c = one((r) => f(r.quarters[i][n], r)).firm.quarters[i][n]; assert.deepEqual([Object.keys(c), c.value], [['value', 'reason'], null]); return c.reason; };
  assert.equal(reason((c) => { c.start = '2026-03-29'; }), 'period-differs-from-the-quarter');
  assert.equal(reason((c) => { c.end = '2026-06-27'; }), 'period-differs-from-the-quarter');
  assert.equal(reason((c) => { c.unit = 'CAD'; }), 'currency-differs-from-the-newest-report');
  assert.equal(reason((c) => { delete c.accn; }), 'source-incomplete');
  for (const label of ['Net income attributable to noncontrolling interests', 'NET INCOME (LOSS) INCLUDING NON-CONTROLLING INTEREST', 'Net income from continuing operations', 'Comprehensive income']) assert.equal(reason((c) => { c.label = label; }), 'label-names-another-line', label);
  assert.equal(reason((c, r) => { r.quarters[1].grossProfit = { value: null, reason: 'not-reported' }; }, 'grossProfit'), 'not-reported');
  assert.equal(reason((c, r) => { delete r.quarters[1].grossProfit; }, 'grossProfit'), 'line-not-built');
  // The reader's record also carries the other amount; the file does not (L3Harris: the year under the dates of its last quarter).
  for (const why of ['later-filing-prints-another-figure', 'year-printed-as-a-quarter', 'quarter-as-large-as-a-year']) {
    const file = one((r) => { r.quarters[1].revenue = { value: null, reason: why, label: 'Revenue', other: [21865000000], accn: '0000000009-26-000001' }; }).firm;
    assert.deepEqual([file.quarters[1].revenue, L.firmErrors(JSON.parse(L.firmText('AAA', file)))], [{ value: null, reason: why }, []]);
  }
  assert.equal(one((r) => { r.quarters[1].operatingIncome.value = 0; }).firm.quarters[1].operatingIncome.value, 0, 'a printed zero is a figure');
});

test('the filing day is that of the filing named, not the day a part of the sum was filed again', () => {
  const late = (r) => { Object.assign(r.quarters[0].revenue, { derivation: 'year-minus-9M', form: '10-K', filed: '2027-04-30', accn: '0000000009-26-000009', parts: [{ accn: '0000000009-26-000009' }, { accn: '0000000009-26-000001' }] }); }, r = record(late);
  assert.equal(L.firmSeries(r).firm.quarters[0].revenue.reason, 'source-incomplete', 'nobody knows the day: no figure');
  const facts = { facts: { 'us-gaap': { Assets: { units: { USD: [{ end: '2026-09-30', val: 1, accn: '0000000009-26-000009', form: '10-K', filed: '2026-11-20' }] } } } } }, c = L.firmSeries(r, facts).firm.quarters[0].revenue;
  assert.deepEqual([c.form, c.filed, c.basis.filed], ['10-K', '2026-11-20', '2026-07-30']);
  const two = JSON.parse(L.firmText('AAPL', APPLE)); two.quarters[0].netIncome.filed = '2026-11-04';
  assert.match(L.firmErrors(two).join(), /with two filing days/);
});

test('a second filing is named only where there is exactly one and the record knows it', () => {
  const make = (parts) => one((r) => Object.assign(r.quarters[0].revenue, { derivation: 'year-minus-9M', uncertainty: 1, parts: parts.map((accn) => ({ accn })) })).firm.quarters[0].revenue.basis;
  assert.deepEqual(make(['0000000009-26-000000', '0000000009-26-000001']), { form: '10-Q', filed: '2026-07-30', accn: '0000000009-26-000001', url: 'https://www.sec.gov/Archives/edgar/data/9/000000000926000001/0000000009-26-000001-index.htm' });
  assert.equal(make(['0000000009-26-000000']), undefined);
  assert.equal(make(['0000000009-26-000000', '0000000009-26-000001', '0000000009-26-000002']), undefined, 'two others: none is named');
  assert.equal(make(['0000000009-26-000000', '0000000009-26-000077']), undefined, 'a filing the record does not know is not made up');
});

/** Real records of the reader for two firms that print no gross profit. */
const CALCULATED_GROSS = JSON.parse(fixture('sec-quarter-series', 'calculated-gross.json'));

test('a gross profit the reader calculated is empty in the series with its reason, and the firm keeps everything else (Alphabet, Corcept)', () => {
  for (const [ticker, cik, revenue, annual, filed] of [['GOOGL', '0001652044', 127577000000, '0001652044-26-000018', '2026-02-05'], ['CORT', '0001088856', 340472000, '0001628280-26-011091', '2026-02-24']]) {
    // The filing day of the annual report comes from companyfacts, as in readSeries.
    const facts = { facts: { 'us-gaap': { Assets: { units: { USD: [{ end: '2025-12-31', val: 1, accn: annual, form: '10-K', filed }] } } } } };
    const r = Object.values(CALCULATED_GROSS).find((x) => x.cik === cik), { firm, reason } = L.firmSeries(r, facts), file = JSON.parse(L.firmText(ticker, firm));
    assert.ok(r.quarters.every((q) => q.grossProfit.derivation === 'revenue-less-cost-of-revenue' && q.grossProfit.uncertainty > 0), 'the reader has the figure');
    assert.deepEqual([reason, L.firmErrors(file)], [null, []], ticker);
    assert.deepEqual(file.quarters.map((q) => q.grossProfit), r.quarters.map(() => ({ value: null, reason: 'not-on-statement' })));
    assert.ok(file.quarters.every((q) => [q.revenue, q.operatingIncome, q.netIncome].every((c) => c.value !== null)) && file.quarters[0].revenue.value === revenue);
    assert.equal(file.quarters[3].revenue.basis.form, '10-Q', 'the calculated fourth quarter of the revenue stands as before');
    // The same record as a reader without the calculation gives it: the file is the same, byte for byte.
    const before = clone(r); for (const q of before.quarters) q.grossProfit = { value: null, reason: 'not-on-statement' };
    assert.equal(L.firmText(ticker, firm), L.firmText(ticker, L.firmSeries(before, facts).firm));
  }
  // Its period must not decide the period of the quarter either (constructed): two lines against one.
  const two = (gross) => one((x) => { const q = x.quarters[1]; for (const n of ['operatingIncome', 'netIncome']) q[n].start = '2026-03-30'; q.grossProfit = gross(q.grossProfit); }).firm.quarters[1];
  assert.deepEqual(two((g) => ({ ...g, derivation: 'revenue-less-cost-of-revenue', uncertainty: 1 })), two(() => ({ value: null, reason: 'not-on-statement' })));
});

test('every mark the reader can write has its place in the series, and a mark nobody knows refuses the firm', () => {
  // The marks as they stand in the source of the reader and of every file it loads, so that a new one turns this red until its place is decided.
  const seen = new Map(), dir = path.join(__dirname, '..', 'lib');
  const load = (name) => { if (seen.has(name)) return; const text = fs.readFileSync(path.join(dir, name), 'utf8'); seen.set(name, text); for (const m of text.matchAll(/require\('\.\/([\w-]+\.js)'\)/g)) load(m[1]); };
  load('sec-official-statements.js');
  const marks = new Set(), names = new Set(), quoted = (s) => { for (const m of s.matchAll(/'([^']+)'/g)) marks.add(m[1]); };
  for (const text of seen.values()) {
    const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const [, value] of code.matchAll(/\bderivation: ?((?:\w+\(\w+\)|[^,(){}])+)/g)) { quoted(value); for (const m of value.replace(/'[^']*'/g, '').replace(/^.*\?/, '').matchAll(/[A-Za-z_][\w.]*/g)) names.add(m[0]); }
    for (const [, value] of code.matchAll(/(?<![.\w])add\(([^,{]+),/g)) quoted(value);
    for (const [, value] of code.matchAll(/tableReader\([^)]*, ('[^']+')\)/g)) quoted(value);
    for (const [, value] of code.matchAll(/\bconst CALCULATED = ('[^']+')/g)) quoted(value);
  }
  assert.deepEqual([...names].sort(), ['CALCULATED', 'first.derivation', 'ocf.derivation', 'q.derivation', 'revenue.derivation', 'w.derivation'], 'handed on from a cell that was marked before');
  const shown = ['reported-3M', 'YTD-minus-YTD', 'year-minus-9M', 'year-minus-three-quarters'], emptied = ['revenue-less-cost-of-revenue'];
  // These stand on a year, a balance sheet, a share count or a ratio, or on a quarter that is empty; never on one of the four lines of a quarter.
  const elsewhere = ['restatement-conflict', 'reported-year', 'reported-date', 'calculated-year', 'printed-year', 'sign-only', 'sum-of-two-lines', 'sum-of-four-quarters', 'against-year-ago', 'against-own-comparison', 'ratio', 'operating-income-plus-depreciation'];
  assert.deepEqual([...marks].sort(), [...shown, ...emptied, ...elsewhere].sort());
  const marked = (name, derivation) => { const firm = one((r) => Object.assign(r.quarters[1][name], { derivation }, derivation !== 'reported-3M' && { uncertainty: 1 })).firm; return [firm.quarters[1][name], L.firmErrors(JSON.parse(L.firmText('AAA', firm)))]; };
  for (const name of L.LINES) {
    for (const d of shown) { const [c, wrong] = marked(name, d); assert.deepEqual([c.value, c.derivation, c.uncertainty, wrong], [101, d, d === 'reported-3M' ? undefined : 1, []], name + ' ' + d); }
    for (const d of [...elsewhere, 'a-mark-nobody-knows']) assert.match(marked(name, d)[1].join(), new RegExp(name + ': fields'), name + ' ' + d);
  }
  for (const d of emptied) {
    assert.deepEqual(marked('grossProfit', d), [{ value: null, reason: 'not-on-statement' }, []]);
    for (const name of ['revenue', 'operatingIncome', 'netIncome']) assert.match(marked(name, d)[1].join(), new RegExp(name + ': fields'), 'it is a mark of the gross profit alone');
  }
});

test('a missing quarter stays a gap; an empty one keeps its place only when its days are known', () => {
  const empty = (r, i) => { for (const n of L.LINES) r.quarters[i][n] = { value: null, reason: 'quarter-not-derivable' }; };
  assert.deepEqual(ends(one((r) => r.quarters.splice(1, 1)).firm), ['2026-09-30', '2026-03-31', '2025-12-31'], 'not closed up');
  const inside = one((r) => empty(r, 1)).firm.quarters[1];
  assert.deepEqual([inside.start, inside.end, inside.revenue.reason], ['2026-04-01', '2026-06-30', 'quarter-not-derivable'], 'starts the day after the quarter before it');
  assert.deepEqual(ends(one((r) => { empty(r, 1); r.quarters[1].end = '2026-05-20'; }).firm), ['2026-09-30', '2026-03-31', '2025-12-31'], 'a day that is no quarter of the firm');
});

test('months never count twice: a quarter of the old fiscal calendar beside those of the new one is left out, also an empty one (Greif, J&J Snack Foods)', () => {
  const old = (r, empty) => { const q = clone(r.quarters[1]); q.end = '2026-07-31'; for (const n of L.LINES) q[n] = empty ? { value: null, reason: 'x' } : { ...q[n], start: '2026-05-01', end: '2026-07-31', accn: '0000000009-26-000005', filed: '2026-08-30' }; r.quarters.splice(1, 0, q); };
  for (const empty of [false, true]) assert.deepEqual(ends(one((r) => old(r, empty)).firm), ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31']);
  // Ferguson: the old calendar (August to October) reaches into the new one; the quarter a year before the newest one is the one to keep, empty or not.
  const moved = one((r) => { const at = (from, start, end) => { const q = clone(r.quarters[from]); q.end = end; for (const n of L.LINES) q[n] = { ...q[n], start, end, accn: '0000000009-26-000005', filed: '2026-08-30' }; return q; };
    r.quarters.splice(3, r.quarters.length, at(1, '2025-08-01', '2025-10-31'), at(1, '2025-07-01', '2025-09-30'), at(1, '2025-05-01', '2025-07-31'), at(1, '2025-04-01', '2025-06-30')); }).firm;
  assert.deepEqual(ends(moved), ['2026-09-30', '2026-06-30', '2026-03-31', '2025-09-30', '2025-06-30']);
  // J&J Snack Foods: the same quarter named a week apart. Both are on the calendar, so the newer one stays.
  const week = one((r) => { const q = clone(r.quarters[1]); q.end = '2026-06-24'; for (const n of L.LINES) q[n] = { value: null, reason: 'x' }; r.quarters.splice(2, 0, q); }).firm;
  assert.deepEqual(ends(week), ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31']);
  // YETI: the year ends on 3 January, and the next quarter begins on that same day. The quarter stays.
  const touching = (day) => ends(one((r) => { const q = r.quarters[1]; q.end = day; for (const n of L.LINES) if (q[n].end) q[n].end = day; }).firm);
  assert.deepEqual([touching('2026-07-04')[1], touching('2026-07-05')[1]], ['2026-07-04', '2026-03-31']);
  const file = JSON.parse(L.firmText('AAA', one().firm)), wrong = (day) => { file.quarters[1].end = day; return /overlaps the quarter behind it/.test(L.firmErrors(file).join()); };
  assert.deepEqual([wrong('2026-07-04'), wrong('2026-07-05')], [false, true]);
});

test('a firm whose newest report has no figures shows none of its older ones', () => {
  assert.deepEqual(one((r) => { r.newest.missing = 'withdrawn-by-issuer'; }), { firm: null, reason: 'withdrawn-by-issuer' });
  assert.deepEqual(one((r) => { r.newest.missing = 'report-without-figures'; }), { firm: null, reason: 'newest-report-not-read-yet' });
  assert.deepEqual(L.firmSeries({ cik: '0000000009', status: 'files-20-F' }), { firm: null, reason: 'files-20-F' });
  assert.equal(one((r) => { for (const q of r.quarters) for (const n of L.LINES) q[n] = { value: null, reason: 'x' }; }).reason, 'no-figure-in-any-quarter');
});

/** A folder of Apple under a few names. */
const folder = (o = {}) => L.buildFolder({ asOf: DAY, generatedAt: '2026-12-19T06:00:00.000Z', indexedThrough: '2026-12-18', tickers: { AAPL: CIK, CON: CIK, PEP: CIK, NOCIK: null }, firms: { [CIK]: { firm: APPLE } }, ...o });

test('the folder: names Windows can hold, tickers as values, counts in both directions, no run day in a firm file', () => {
  const files = folder(), index = JSON.parse(files.get('index.json')), names = new Set();
  assert.deepEqual([...files.keys()], [CIK + '-AAPL.json', CIK + '-CON.json', CIK + '-PEP.json', 'index.json']);
  for (const text of files.values()) JSON.parse(text, (k, v) => { names.add(k.toLowerCase()); return v; });
  assert.ok(!names.has('pep') && !names.has('aapl'), 'the guard over the public tree forbids PEP as a key');
  assert.deepEqual([index.schema, index.counts.listings, index.counts.rows, index.without], ['sec-quarter-series-index/v1', 4, 3, [{ ticker: 'NOCIK', reason: 'not-in-sec-ticker-list' }]]);
  assert.deepEqual(index.rows[0], { ticker: 'AAPL', file: CIK + '-AAPL.json', newestFiled: '2026-11-03' });
  assert.deepEqual(index.counts.newestFourQuarters.revenue, { complete: 3, incomplete: 1 });
  assert.deepEqual(L.folderErrors(files, DAY), []);
  const later = folder({ asOf: '2026-12-22', generatedAt: '2026-12-22T06:00:00.000Z', indexedThrough: '2026-12-21', firms: { [CIK]: full('2026-12-22') } });
  assert.equal(later.get(CIK + '-AAPL.json'), files.get(CIK + '-AAPL.json'), 'nothing filed, not one byte changed');
  assert.notEqual(later.get('index.json'), files.get('index.json'));
});

test('one odd firm loses its own file, not the folder', () => {
  const odd = clone(APPLE); odd.quarters[0].revenue.label = '<b>Net sales</b>';
  const files = folder({ tickers: { AAPL: CIK, ODD: '0000000001' }, firms: { [CIK]: { firm: APPLE }, '0000000001': { firm: odd } } });
  assert.deepEqual(JSON.parse(files.get('index.json')).without, [{ ticker: 'ODD', reason: 'series-check-failed' }]);
});

test('the check of a firm file refuses every kind of wrong cell', () => {
  const bad = (f) => { const c = JSON.parse(L.firmText('AAPL', APPLE)); f(c, c.quarters[0].revenue, c.quarters[1].revenue); return L.firmErrors(c).join('; '); };
  for (const [name, f] of Object.entries({
    'schema or fields': (c) => { c.asOf = DAY; }, ticker: (c) => { c.ticker = 'a b'; }, 'cik or currency': (c) => { c.currency = '$'; }, 'newest filing': (c) => { c.newestUrl = 'https://example.org/'; }, '9 quarters': (c) => { c.quarters.push(clone(c.quarters[7])); },
    order: (c) => { c.quarters.reverse(); }, period: (c) => { c.quarters[2].start = '2026-01-28'; }, 'no figure at all': (c) => { c.quarters = [Object.fromEntries(Object.entries(c.quarters[0]).map(([k, v]) => [k, typeof v === 'string' ? v : { value: null, reason: 'x' }]))]; },
    'empty without a reason': (c) => { c.quarters[1].revenue = { value: null }; }, fields: (c, k, q) => { q.reason = 'x'; }, 'revenue: fields': (c, k) => { delete k.uncertainty; }, 'revenue: value': (c, k, q) => { q.value = 0; }, unit: (c, k, q) => { q.unit = 'EUR'; }, 'revenue: label': (c, k, q) => { q.label = ''; },
    'name of another line': (c) => { c.quarters[1].netIncome.label = 'Comprehensive income'; }, uncertainty: (c, k) => { k.uncertainty = k.value; }, basis: (c, k) => { k.basis.accn = k.accn; }, 'revenue: url': (c, k, q) => { q.url = q.url.replace('www.sec.gov', 'example.org'); }, source: (c, k, q) => { q.form = '8-K'; }, 'filing day': (c, k, q) => { q.filed = '2026-06-01'; },
  })) assert.match(bad(f), new RegExp(name), name);
  assert.equal(bad(() => {}), '');
});

/** Apple in August 2026, had the report of the year before printed and filed one billion less for its quarter and its nine months (invented). */
const TWICE = (change = () => {}, more = {}) => {
  const facts = JSON.parse(FACTS), rows = facts.facts['us-gaap'].RevenueFromContractWithCustomerExcludingAssessedTax.units.USD, prints = clone(PRINTS);
  for (const f of rows) if (f.accn === MID && f.end === '2025-06-28') f.val -= 1e9;
  for (const page of prints[MID]) for (const r of page.rows) for (const k of ['202506|3', '202506|9']) if (r.concept.endsWith(':RevenueFromContractWithCustomerExcludingAssessedTax') && r.values[k]) r.values[k] -= 1e9;
  change(rows, prints);
  return full('2026-08-15', { facts, prints, ...more }).firm;
};

test('a year before that two filings give differently stays empty in the series; the newest report\'s own column stands beside it', () => {
  const plain = full('2026-08-15').firm, f = TWICE(), ago = f.quarters.find((q) => q.end === '2025-06-28');
  assert.equal(plain.comparison, undefined, 'no second version, no comparison');
  assert.match(ago.revenue.reason, /^restatement-conflict:/);
  assert.deepEqual([f.comparison.start, f.comparison.end, f.comparison.revenue.value, f.comparison.revenue.accn, f.comparison.revenue.derivation], ['2025-03-30', '2025-06-28', 94036e6, Q, 'reported-3M']);
  assert.equal(f.comparison.revenue.label, f.quarters[0].revenue.label);
  const { comparison, ...rest } = f;
  assert.deepEqual(Object.keys(rest), Object.keys(plain), 'the other fields are those of every firm');
  assert.deepEqual(L.firmErrors(JSON.parse(L.firmText('AAPL', f))), []);
});

test('no comparison without the newest report\'s own printed quarter, and never from another filing', () => {
  const gone = (keys) => (rows, prints) => {
    rows.splice(0, rows.length, ...rows.filter((x) => !(x.accn === Q && x.end === '2025-06-28' && (keys.length === 2 || x.start === '2025-03-30'))));
    for (const page of prints[Q]) for (const r of page.rows) for (const k of keys) delete r.values[k];
  };
  assert.equal(TWICE(gone(['202506|3', '202506|9'])).comparison, undefined, 'the newest report does not give it');
  assert.equal(TWICE(gone(['202506|3'])).comparison, undefined, 'nine months are not a quarter');
  const firm = TWICE(), alone = { firm: { quarters: [firm.quarters[0], { start: firm.comparison.start, end: firm.comparison.end, revenue: firm.comparison.revenue }] } }, of = (f, a) => L.comparisonOf(f, () => a);
  assert.ok(of(firm, alone));
  const now = (more) => ({ ...firm, quarters: [{ ...firm.quarters[0], revenue: { ...firm.quarters[0].revenue, ...more } }, ...firm.quarters.slice(1)] });
  assert.equal(of(now({ derivation: 'year-minus-9M' }), alone), null, 'a calculated fourth quarter has no column of its own');
  assert.equal(of(now({ value: 1 }), alone), null, 'the filing alone must give the same newest quarter');
  assert.equal(of(now({ label: 'Total revenue' }), alone), null, 'and the same row');
  const ago = (more) => ({ firm: { quarters: [alone.firm.quarters[0], { ...alone.firm.quarters[1], ...more }] } });
  for (const more of [{ end: '2025-06-27' }, { revenue: { ...firm.comparison.revenue, derivation: 'YTD-minus-YTD' } }, { revenue: { ...firm.comparison.revenue, accn: MID } }, { revenue: { ...firm.comparison.revenue, label: 'Products' } }, { revenue: { value: null, reason: 'x' } }]) assert.equal(of(firm, ago(more)), null, JSON.stringify(more).slice(0, 80));
  const own = (more) => ({ firm: { quarters: [{ ...alone.firm.quarters[0], ...more }, alone.firm.quarters[1]] } });
  for (const more of [{ start: '2026-03-28' }, { end: '2026-06-28' }, { revenue: { ...firm.quarters[0].revenue, label: 'Total revenue' } }]) assert.equal(of(firm, own(more)), null, Object.keys(more)[0]);
  assert.equal(of(firm, { firm: null, reason: 'x' }), null);
  const other = { ...firm, quarters: firm.quarters.map((q) => (q.end === '2025-06-28' ? { ...q, revenue: { value: null, reason: 'not-on-statement' } } : q)) };
  assert.equal(of(other, alone), null, 'only for two versions, not for any other empty cell');
  const named = (reason) => of({ ...firm, quarters: firm.quarters.map((q) => (q.end === '2025-06-28' ? { ...q, revenue: { value: null, reason } } : q)) }, alone) !== null;
  assert.deepEqual(['later-filing-gives-another-figure', 'later-filing-gives-another-sum', 'later-filing-prints-another-figure', 'own-filing-gives-another-quarter', 'parts-on-two-bases', 'total-includes-other-income'].map(named), [true, true, true, true, true, false]);
});

test('a filing read alone is judged by the whole list of filings: one report cannot tell that a firm only changed its name (CoStar, Harmonic)', () => {
  const subs = subsOn('2026-08-15'); subs.formerNames = [{ name: 'Before Inc.', to: '2025-05-01T00:00:00.000Z' }]; subs.filings.files = [{ name: 'older.json' }];
  assert.ok(subs.filings.recent.filingDate.some((d) => d < '2025-03-01'), 'the list reaches back before the new name');
  assert.equal(TWICE(() => {}, { subs }).comparison.revenue.value, 94036e6);
});

test('no comparison once any quarterly or annual report or correction came after the newest report: it may have changed that quarter again', () => {
  const firm = TWICE(), alone = { firm: { quarters: [firm.quarters[0], { start: firm.comparison.start, end: firm.comparison.end, revenue: firm.comparison.revenue }] } }, of = (...r) => L.comparisonOf(firm, () => alone, r) !== null;
  assert.deepEqual([of({ accn: Q, filed: '2026-07-31' }), of({ accn: MID, filed: '2026-07-30' }), of({ accn: MID, filed: '2026-07-31' }), of({ accn: MID, filed: '2026-08-10' })], [true, true, false, false]);
  assert.ok(TWICE(() => {}, { subs: subsOn('2026-08-20', [['10-Q', '2026-08-20', '2026-06-27', '0000320193-26-000022', '']]) }).comparison, 'a report of a later day is not known on the data day');
  // The whole reader: a 10-Q/A of August, for the newest quarter or for last year's, lowers only the year before by three billion (invented). The old column must not come back.
  const C = 'RevenueFromContractWithCustomerExcludingAssessedTax', FIX = '0000320193-26-000021';
  for (const [of, end, form] of [[Q, '2026-06-27', '10-Q/A'], [MID, '2025-06-28', '10-Q/A'], [MID, '2025-06-28', '10-Q']]) {
    const facts = JSON.parse(FACTS), prints = clone(PRINTS);
    for (const n of Object.values(facts.facts['us-gaap'])) for (const u of Object.values(n.units)) for (const f of u.filter((x) => x.accn === of)) u.push({ ...f, accn: FIX, form, filed: '2026-08-10' });
    for (const f of facts.facts['us-gaap'][C].units.USD) if (f.accn === FIX && f.end === '2025-06-28') f.val -= 3e9;
    prints[FIX] = clone(prints[of]);
    for (const page of prints[FIX]) for (const r of page.rows) for (const k of ['202506|3', '202506|9']) if (r.concept.endsWith(':' + C) && r.values[k]) r.values[k] -= 3e9;
    const { firm: f } = L.readSeries({ subs: subsOn('2026-08-15', [[form, '2026-08-10', end, FIX, '']]), facts, prints, asOf: '2026-08-15' });
    assert.match(f.quarters.find((q) => q.end === '2025-06-28').revenue.reason, /^restatement-conflict:/);
    assert.equal(f.comparison, undefined, end);
  }
});

test('the reader sees one filing alone, whatever the others say', () => {
  const only = L.onlyFiling(Q, { subs: subsOn('2026-08-15'), facts: JSON.parse(FACTS), instances: [{ accn: Q, concepts: {} }, { accn: MID, concepts: {} }], prints: PRINTS, asOf: '2026-08-15' });
  assert.deepEqual([only.subs.filings.recent.accessionNumber, only.subs.filings.recent.filingDate, only.instances.map((x) => x.accn), Object.keys(only.prints)], [[Q], ['2026-07-31'], [Q], [Q]]);
  const rows = Object.values(only.facts.facts['us-gaap']).flatMap((n) => Object.values(n.units).flat());
  assert.ok(rows.length > 0 && rows.every((f) => f.accn === Q));
});

test('the check refuses a comparison that is not the other column of the newest quarter', () => {
  const bad = (change) => { const c = JSON.parse(L.firmText('AAPL', TWICE())); change(c.comparison, c); return L.firmErrors(c).join('; '); };
  assert.equal(bad(() => {}), '');
  for (const change of [(c) => { c.end = '2025-06-27'; }, (c) => { c.start = '2025-04-13'; }, (c) => { c.start = '2025-05-01'; }, (c) => { c.start = '2025-02-01'; }, (c) => { c.start = 'x'; }, (c) => { c.more = 1; }, (c) => { c.revenue.value = 0; }, (c) => { c.revenue.label = 'Products'; }, (c) => { c.revenue = { value: null, reason: 'x' }; }, (c) => { c.revenue.derivation = 'YTD-minus-YTD'; }, (c, f) => { f.newestFiled = '2026-08-01'; },
    (c, f) => { const old = f.quarters[1].revenue; Object.assign(c.revenue, { accn: old.accn, url: old.url, filed: old.filed }); }, (c, f) => { f.quarters.find((q) => q.end === c.end).revenue = c.revenue; }, (c, f) => { f.quarters = f.quarters.filter((q) => q.end !== c.end); }]) assert.match(bad(change), /comparison/, String(change));
  for (const change of [(c) => { c.revenue.filed = '2026-08-14'; }, (c) => { c.revenue.form = '10-K'; }]) assert.match(bad(change), /with two filing days/, String(change));
});

test('the check of the folder refuses stale files, wrong counts, an old index and a reader that has gone blind', () => {
  const bad = (f, today = DAY) => { const m = folder(), i = JSON.parse(m.get('index.json')); f(i, m); m.set('index.json', JSON.stringify(i)); return L.folderErrors(m, today).join('; '); };
  assert.equal(bad(() => {}), '');
  for (const [name, f] of Object.entries({ 'schema or fields': (i) => { i.extra = 1; }, 'file of no listing': (i, m) => m.set('0000000005-GONE.json', '{}'), 'no readable file': (i, m) => m.delete(CIK + '-AAPL.json'), 'index and file differ': (i) => { i.rows[0].newestFiled = '2026-11-02'; },
    'counts do not match': (i) => { i.counts.rows = 2; }, 'filing days behind': (i) => { i.indexedThrough = '2026-12-10'; }, 'indexedThrough': (i) => { i.indexedThrough = '2027-01-01'; }, 'twice or out of order': (i) => { i.without[0].ticker = 'AAPL'; }, 'NOCIK: reason': (i) => { i.without[0].reason = '<b>'; },
    'only 1 of 4 listings': (i, m) => { for (const t of ['CON', 'PEP']) { m.delete(CIK + '-' + t + '.json'); i.without.push({ ticker: t, reason: 'x' }); } i.rows.length = 1; } })) assert.match(bad(f), new RegExp(name), name);
  assert.match(bad(() => {}, '2026-12-20'), /not for 2026-12-20/);
  assert.match(bad(() => {}, '2026-10-01'), /filed after the day of the run/);
  const blind = clone(APPLE); for (const n of ['revenue', 'netIncome']) blind.quarters[0][n] = { value: null, reason: 'printed-figure-not-found' };
  assert.match(L.folderErrors(folder({ firms: { [CIK]: { firm: blind } } }), DAY).join(), /^only 0 of 3 firms have revenue or net income/);
});

test('on disk: unchanged files are not written again, a dropped listing leaves no file, a guarded term keeps the folder away', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-quarters-')), saved = process.env.FONDS_GUARD_TERMS;
  try {
    process.env.FONDS_GUARD_TERMS = '';
    assert.deepEqual(W.writeFolder(dir, folder()), { written: 3, same: 0, removed: 0 });
    assert.deepEqual(W.checkFolder(dir, DAY), []);
    assert.deepEqual(W.writeFolder(dir, folder({ tickers: { AAPL: CIK, PEP: CIK } })), { written: 0, same: 2, removed: 1 });
    assert.deepEqual([fs.readdirSync(dir).length, W.checkFolder(dir, DAY)], [3, []]);
    process.env.FONDS_GUARD_TERMS = 'NET SALES';
    assert.match(W.checkFolder(dir, DAY).join(), /a guarded term/);
    assert.deepEqual(W.checkFolder(path.join(dir, 'none'), DAY), ['no folder']);
    assert.deepEqual([W.main(['check', '--out', path.join(dir, 'none'), '--as-of', DAY]), W.main(['check', '--out', dir, '--as-of', DAY])], [1, 3], 'nothing arrived is no word against the content');
  } finally { if (saved === undefined) delete process.env.FONDS_GUARD_TERMS; else process.env.FONDS_GUARD_TERMS = saved; fs.rmSync(dir, { recursive: true, force: true }); }
});

// The daily step, with a made-up SEC that serves the real files of Apple.
const SUMMARY = '<FilingSummary>' + ['Statements of Operations', 'Statements of Cash Flows'].map((n, i) => '<Report><HtmlFileName>R' + (i + 2) + '.htm</HtmlFileName><ShortName>' + n + '</ShortName><MenuCategory>Statements</MenuCategory></Report>').join('') + '</FilingSummary>\n';
const list = JSON.stringify(Object.fromEntries([['AAPL', 320193], ...Array.from({ length: 5000 }, (_, i) => ['X' + i, 9000000 + i])].map(([ticker, cik_str], i) => [i, { ticker, cik_str }])));
function sec(day, { more = [], names = [], facts = FACTS, gone = () => false } = {}) {
  const asked = [];
  const get = async (url) => {
    asked.push(url);
    if (gone(url)) return null;
    const form = url.includes(Q.replace(/-/g, '')) ? 'aapl-10q-' : url.includes(K.replace(/-/g, '')) ? 'aapl-10k-' : null;
    if (url.endsWith('company_tickers.json')) return list;
    if (url.includes('/submissions/')) return JSON.stringify(subsOn(plus(day, -1), more, names));
    if (url.includes('/companyfacts/')) return typeof facts === 'string' ? facts : JSON.stringify(facts);
    return !form ? null : url.endsWith('FilingSummary.xml') ? SUMMARY : url.endsWith('R2.htm') ? fixture('sec-statement-page', form + 'income.htm') : url.endsWith('R3.htm') ? fixture('sec-statement-page', form + 'cash.htm') : null;
  };
  return { get, asked };
}
const seedFill = { statements: async (accn) => PRINTS[accn] || null, instance: async () => null };
const seeded = async (day) => ({ firms: { [CIK]: await L.updateSeries(undefined, { subs: subsOn(day), facts: JSON.parse(FACTS), instances: [], prints: {}, asOf: day, sig: signature(subsOn(day), day), version: S.VERSION, seed: true }, seedFill) } });
async function step(state, series, day, server, late = () => false) {
  const r = await S.update(state && clone(state), { asOf: day, universe: [{ t: 'AAPL', b: 'tech' }], get: server.get, late }, series), inUpdate = server.asked.length;
  const fill = await S.fillSeries(series, r.state, { asOf: day, get: server.get, late }), files = S.publishSeries(series, r.state, day, day + 'T06:00:00.000Z'), index = JSON.parse(files.get('index.json')), text = files.get(CIK + '-AAPL.json');
  return { state: r.state, fill, inUpdate, box: S.publish(r.state, day), firm: text ? JSON.parse(text) : null, text, why: index.without[0]?.reason };
}

/** The text of a firm file as the daily step writes it: with the twelve months. */
const published = (firm) => L.firmText('AAPL', { ...firm, twelveMonths: twelveMonths(firm, PRINTS) });

test('a kept series plus the filings since then equals the full reader, and asks SEC for nothing the box did not need', async () => {
  const series = await seeded('2026-07-01');
  assert.equal(series.firms[CIK].firm.quarters[0].end, '2026-03-28');
  const plain = sec('2026-08-05'); await S.update(null, { asOf: '2026-08-05', universe: [{ t: 'AAPL', b: 'tech' }], get: plain.get, late: () => false });
  const summer = sec('2026-08-05'), a = await step(null, series, '2026-08-05', summer);
  assert.equal(a.text, published(full('2026-08-05').firm));
  assert.equal(a.firm.quarters[0].end, '2026-06-27');
  assert.deepEqual([summer.asked.length, a.fill], [plain.asked.length, { filled: 0, left: 0, failed: [] }]);
  const b = await step(a.state, series, DAY, sec(DAY));
  assert.equal(b.text, published(APPLE));
  assert.ok(!Object.keys(series.firms[CIK].prints).some((x) => !FILINGS.some((f) => f[3] === x)));
});

test('trouble with the twelve months costs one firm only the block; trouble for everybody is an error', async () => {
  const series = await seeded('2026-07-01'), a = await step(null, series, '2026-08-05', sec('2026-08-05')), log = console.error, said = [];
  const kept = series.firms[CIK], again = () => { console.error = (x) => said.push(x); try { return JSON.parse(S.publishSeries(series, a.state, '2026-08-05', '2026-08-05T06:00:00.000Z').get(CIK + '-AAPL.json')); } finally { console.error = log; } };
  const quarters = a.firm.quarters, prints = kept.prints;
  kept.prints = { get [Object.keys(prints)[0]]() { throw new Error('broken page'); } };
  const broken = again();
  assert.deepEqual([broken.twelveMonths, broken.quarters], [undefined, quarters]);
  kept.prints = prints; const firm = kept.firm, newest = firm.quarters[0].revenue.accn;
  kept.firm = JSON.parse(JSON.stringify(firm), (k, v) => (v?.accn === newest && v.form ? { ...v, form: '10-K' } : v));
  const refused = again(); kept.firm = firm;
  assert.deepEqual([refused.twelveMonths, refused.quarters.length], [undefined, quarters.length], 'a block its own check refuses');
  assert.deepEqual([said.length, said.every((x) => /AAPL|0000320193/.test(x)), !!again().twelveMonths], [2, true, true]);
});

test('the check of the folder: most firms need their twelve months, and most of these a revenue', () => {
  const many = (blocks, sums) => { const firms = {}, tickers = {}; for (let i = 0; i < 120; i++) { const cik = String(i + 1).padStart(10, '0'); tickers['A' + String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26)] = cik;
    const url = (x) => JSON.parse(JSON.stringify(x).replaceAll('/320193/', '/' + (i + 1) + '/')), t = twelveMonths(APPLE, PRINTS); if (i >= sums) t.revenue = { value: null, reason: 'a-quarter-is-empty' };
    firms[cik] = { firm: { ...url(APPLE), cik, ...(i < blocks && { twelveMonths: t }) } }; }
  return L.folderErrors(L.buildFolder({ asOf: DAY, generatedAt: DAY + 'T06:00:00.000Z', indexedThrough: DAY, tickers, firms }), DAY); };
  assert.deepEqual([many(108, 72), many(107, 107), many(120, 71), many(0, 0)], [[], ['only 107 of 120 firms have twelve months, 107 with revenue'], ['only 120 of 120 firms have twelve months, 71 with revenue'], ['only 0 of 120 firms have twelve months, 0 with revenue']]);
});

test('a quarter the annual report files with another amount is empty in the series, the others stand (rule of lib/sec-later-filings.js)', () => {
  const facts = JSON.parse(FACTS), rows = facts.facts['us-gaap'].NetIncomeLoss.units.USD, spring = rows.find((x) => x.end === '2026-03-28' && Date.parse(x.end) - Date.parse(x.start) < 100 * 864e5);
  rows.push({ ...spring, accn: K, form: '10-K', filed: '2026-10-30', val: spring.val + 1e9 });
  const at = (f, end) => f.quarters.find((q) => q.end === end).netIncome, now = full(DAY, { facts }).firm;
  assert.deepEqual([at(APPLE, '2026-03-28').value, at(now, '2026-03-28')], [spring.val, { value: null, reason: 'later-filing-gives-another-figure' }]);
  assert.deepEqual(at(now, '2026-06-27'), at(APPLE, '2026-06-27'));
});

test('the second step keeps the series of a listed firm the run did not reach, and drops only one that is no longer listed', async () => {
  const series = await seeded('2026-07-01'), a = await step(null, series, '2026-08-05', sec('2026-08-05'));
  Object.assign(series.firms, { '0000000007': { reason: 'x' }, '0000000008': { reason: 'x' } }); a.state.tickers.LATER = '0000000007';
  await S.fillSeries(series, a.state, { asOf: '2026-08-05', get: async () => null, late: () => true });
  assert.deepEqual(Object.keys(series.firms).sort(), ['0000000007', CIK]);
});

test('a day whose index never came keeps the series away until the list of the firm was read after it', async () => {
  const series = await seeded('2026-07-01'), a = await step(null, series, '2026-08-05', sec('2026-08-05')), why = (seen) => { const s = clone(a.state); s.gaps = ['2026-07-10']; s.firms[CIK].seen = seen; return JSON.parse(S.publishSeries(series, s, '2026-08-05', '2026-08-05T06:00:00.000Z').get('index.json')).without[0]?.reason; };
  assert.deepEqual([why('2026-07-10'), why('2026-07-11')], ['newest-report-not-read-yet', undefined]);
});

test('until the new report is read there is no series, also not the old one; a withdrawal takes it away', async () => {
  const series = await seeded('2026-07-01'), a = await step(null, series, '2026-08-05', sec('2026-08-05')), kept = clone(series);
  const page = await step(a.state, series, DAY, sec(DAY, { gone: (u) => u.endsWith('R2.htm') }));
  assert.deepEqual([page.firm, page.why], [null, 'newest-report-not-read-yet']);
  const again = await step(page.state, series, '2026-12-22', sec('2026-12-22'));
  assert.equal(again.text, published(APPLE), 'the next run reads it');
  const recall = await step(a.state, kept, DAY, sec(DAY, { more: [['8-K', '2026-12-01', '2026-11-30', '0000320193-26-000098', '4.02']] }));
  assert.deepEqual([recall.firm, recall.why], [null, 'withdrawn-by-issuer']);
});

test('a page or a list of pages that breaks off leaves neither the old series nor a hole, and is read again the next day (invented)', async () => {
  const series = await seeded('2026-07-01'), a = await step(null, series, '2026-08-05', sec('2026-08-05'));
  for (const name of ['FilingSummary.xml', 'R2.htm']) {
    const kept = clone(series), whole = sec(DAY), cut = { asked: whole.asked, get: async (u) => { const b = await whole.get(u); return b && u.endsWith(name) ? b.slice(0, b.length * 0.6) : b; } };
    const bad = await step(a.state, kept, DAY, cut);
    assert.deepEqual([bad.firm, bad.why, bad.box.rows.length], [null, 'report-not-readable', 0], name);
    assert.equal((await step(bad.state, kept, '2026-12-22', sec('2026-12-22'))).text, published(APPLE), name);
  }
});

test('a business that left after the newest report, or a deal nobody has read, takes the whole series away; a purchase brings it back', async () => {
  // Apple stands in for Corteva; the deal is invented. The rule itself: tests/sec-business-exits.test.js.
  const deal = ['8-K', '2026-12-01', '2026-11-30', '0000320193-26-000095', '2.01,9.01'], none = new Map();
  const table = (kind, left) => exitTable({ [CIK]: [{ kind, what: 'x', ...(left && { left }), filing: 'https://www.sec.gov/Archives/edgar/data/320193/000032019326000095/a.htm', quote: 'x', reader: 'test', read: DAY }] }), exit = table('exit', '2026-11-30'), purchase = table('purchase');
  const read = (exits) => L.readSeries({ subs: subsOn(DAY, [deal]), facts: JSON.parse(FACTS), prints: PRINTS, asOf: DAY, exits });
  assert.deepEqual([read(exit), read(none)], [{ firm: null, reason: 'business-left-after-the-report' }, { firm: null, reason: 'deal-not-read-yet' }]);
  assert.deepEqual(read(purchase).firm, APPLE);
  assert.equal(read(table('exit', '2026-09-26')).reason, 'business-left-after-the-report', 'the year began before it left');
  assert.deepEqual(read(table('exit', '2025-09-01')).firm, APPLE, 'the year began after it left');
  // The daily step: the same reason as the box, for a series that stood the day before.
  const go = async (state, series, day, exits, late = () => false) => {
    const get = sec(day, { more: [deal] }).get, r = await S.update(state && clone(state), { asOf: day, universe: [{ t: 'AAPL', b: 'tech' }], get, late, exits }, series);
    await S.fillSeries(series, r.state, { asOf: day, get, late, exits });
    const files = S.publishSeries(series, r.state, day, day + 'T06:00:00.000Z', exits);
    return { state: r.state, text: files.get(CIK + '-AAPL.json'), why: JSON.parse(files.get('index.json')).without[0]?.reason, box: S.publish(r.state, day, exits).without[0]?.reason };
  };
  const series = await seeded('2026-07-01'), a = await go(null, series, DAY, purchase), kept = clone(series);
  assert.equal(a.text, published(APPLE));
  const b = await go(a.state, series, '2026-12-22', exit);
  assert.deepEqual([b.text, b.why, b.box], [undefined, 'business-left-after-the-report', 'business-left-after-the-report']);
  const c = await go(a.state, kept, '2026-12-22', exit, () => true);
  assert.deepEqual([c.text, c.why], [undefined, 'newest-report-not-read-yet'], 'not even for the day on which the run had no time for it');
  // Older rules may have let the series stand: not shown under a state never checked under the present ones, and gone at the next look at the firm.
  const loose = clone(b.state), old = clone(series), stood = { ...old.firms[CIK], firm: APPLE }; delete stood.reason; old.firms[CIK] = stood;
  delete loose.firms[CIK].checked;
  assert.equal(S.publishSeries(old, loose, '2026-12-22', '2026-12-22T06:00:00.000Z', exit).get(CIK + '-AAPL.json'), undefined);
  loose.firms[CIK] = { ...b.state.firms[CIK], seen: '2026-12-10' };
  const d = await go(loose, old, '2026-12-23', exit);
  assert.deepEqual([d.text, d.why, old.firms[CIK].firm], [undefined, 'business-left-after-the-report', undefined]);
  assert.equal((await go(b.state, series, '2026-12-23', purchase)).text, published(APPLE), 'the kept pages are still there');
});

test('a changed registrant is judged by the filing list of the day, not by the kept series', async () => {
  const names = [{ name: 'OTHER CORP', from: '1990-01-01T00:00:00.000Z', to: '2026-10-01T00:00:00.000Z' }], series = await seeded('2026-07-01');
  const got = await step(null, series, DAY, sec(DAY, { names })), want = L.readSeries({ subs: subsOn(DAY, [], names), facts: JSON.parse(FACTS), prints: PRINTS, asOf: DAY });
  assert.deepEqual([got.firm === null, got.why], [want.firm === null, want.reason || undefined]);
});

test('a missing older report means waiting without figures, first in the second step, and never a silent hole', async () => {
  const series = { firms: {} }, server = sec(DAY), a = await step(null, series, DAY, server);
  assert.deepEqual([a.firm, a.why, a.box.rows.length], [null, 'older-report-not-read-yet', 1], 'the box is there all the same');
  assert.ok(!server.asked.slice(0, a.inUpdate).some((u) => u.includes('000032019326000013') || u.includes('000032019325')), 'older reports are not fetched before the box is safe');
  assert.ok(server.asked.slice(a.inUpdate).some((u) => u.includes('000032019326000013')));
  const partly = await seeded(DAY); delete partly.firms[CIK].prints[MID]; partly.firms[CIK].sig = 'old';
  const b = await step(a.state, partly, DAY, sec(DAY));
  assert.deepEqual([b.firm, b.why], [null, 'older-report-not-read-yet']);
  const c = await step(a.state, { firms: {} }, DAY, sec(DAY), () => true);
  assert.deepEqual([c.fill.left, c.firm], [1, null], 'no time left: waits too');
});

test('an older report that companyfacts lacks is read from its own XBRL or waited for', async () => {
  const facts = without(MID), base = { subs: subsOn(DAY), facts, instances: [], prints: {}, asOf: DAY, sig: 's', version: 'v', seed: true };
  const waits = await L.updateSeries(undefined, base, seedFill);
  assert.deepEqual([waits.firm, waits.reason, waits.retry], [undefined, 'older-report-not-read-yet', true]);
  const concepts = {};
  for (const [c, n] of Object.entries(JSON.parse(FACTS).facts['us-gaap'])) for (const [u, rows] of Object.entries(n.units)) { const own = rows.filter((x) => x.accn === MID); if (own.length) (concepts[c] = concepts[c] || {})[u] = own; }
  const read = await L.updateSeries(undefined, base, { ...seedFill, instance: async (accn) => (accn === MID ? { concepts } : null) });
  assert.deepEqual(read.firm, APPLE);
  const text = await L.updateSeries(undefined, base, { ...seedFill, instance: async () => ({}) });
  assert.deepEqual([text.bare, text.firm.quarters.some((q) => cells({ quarters: [q] }).some((c) => c.accn === MID))], [[MID], false], 'a filing without own figures is remembered and not asked for again');
  const later = await L.updateSeries(text, { ...base, facts: JSON.parse(FACTS) }, seedFill);
  assert.deepEqual(later.firm, APPLE, 'once companyfacts has it, it counts');
  const own = await L.updateSeries(read, { ...base, facts: JSON.parse(FACTS) }, null);
  assert.deepEqual([Object.keys(read.inst), Object.keys(own.inst), own.firm], [[MID], [], APPLE], 'and the own XBRL is let go');
  const old = await L.updateSeries({ ...own, prints: { ...own.prints, '0000320193-20-000001': [] } }, { ...base, facts: JSON.parse(FACTS) }, null);
  assert.deepEqual(Object.keys(old.prints).sort(), Object.keys(PRINTS).sort(), 'pages behind the window are let go');
});

test('an error in the quarters leaves the box as it is and is tried again', async () => {
  const series = await seeded('2026-07-01'); series.firms[CIK].prints[K] = 5; series.firms[CIK].prints[Q] = 5;
  const a = await step(null, series, DAY, sec(DAY)), alone = await S.update(null, { asOf: DAY, universe: [{ t: 'AAPL', b: 'tech' }], get: sec(DAY).get, late: () => false });
  assert.deepEqual([a.box, a.firm, a.why, series.firms[CIK].retry], [S.publish(alone.state, DAY), null, 'report-not-readable', true]);
  assert.ok(series.failed.length > 0);
});

test('what only the quarters lack never costs the box a row that stands (review round 1)', async () => {
  const series = await seeded(DAY), { state } = await step(null, series, DAY, sec(DAY)), day = '2026-12-29'; // a week later: the filing list is looked at again
  for (const facts of ['BROKEN JSON', FACTS]) for (const kept of [{ firms: {} }, { firms: { [CIK]: { ...clone(series.firms[CIK]), retry: true } } }]) {
    const server = sec(day, { facts }), a = await step(state, kept, day, server);
    assert.deepEqual([a.box.rows.length, server.asked.slice(0, a.inUpdate).some((u) => /companyfacts|Archives.*\.(htm|xml)$/.test(u))], [1, false], 'the first step only looks at the list');
    if (facts !== FACTS) assert.deepEqual([a.firm, a.fill.failed.length], [null, 1]);
  }
  const refused = await step(state, { firms: {} }, day, { ...sec(day), get: async (u) => { if (u.includes('/companyfacts/')) throw Object.assign(new Error('SEC answered 503'), { network: true }); return sec(day).get(u); }, asked: [] });
  assert.deepEqual([refused.box.rows.length, refused.firm], [1, null]);
});

test('a series of an older reader, or one to be tried again, is not published while there is no time to read it (review round 1)', async () => {
  const series = await seeded(DAY), { state } = await step(null, series, DAY, sec(DAY));
  for (const [change, why] of [[{ version: '0.1' }, 'not-calculated-again-yet'], [{ version: '0.1', reason: 'not-reported' }, 'not-calculated-again-yet'], [{ version: '0.1', retry: true }, 'older-report-not-read-yet'], [{ sig: 'of another list' }, 'older-report-not-read-yet'], [{ retry: true }, 'newest-report-not-read-yet'], [{ retry: true, reason: 'older-report-not-read-yet' }, 'older-report-not-read-yet']]) {
    const old = clone(series); Object.assign(old.firms[CIK], change);
    const a = await step(state, old, DAY, sec(DAY), () => true);
    assert.deepEqual([a.firm, a.why, a.fill.left], [null, why, 1], JSON.stringify(change));
  }
});

test('a series that is missing beside a report that was read names the older reports, never the newest', async () => {
  const { state } = await step(null, await seeded(DAY), DAY, sec(DAY)), why = (entry) => JSON.parse(S.publishSeries({ firms: {} }, { ...clone(state), firms: { [CIK]: { ...clone(state.firms[CIK]), ...entry } } }, DAY, DAY + 'T06:00:00.000Z').get('index.json')).without;
  assert.deepEqual([{}, { row: undefined, reason: 'net-income-not-clean' }, { row: undefined, reason: 'transition-report' }, { row: undefined, reason: 'files-20-F' }, { row: undefined }].map((x) => why(x)[0].reason), ['older-report-not-read-yet', 'older-report-not-read-yet', 'older-report-not-read-yet', 'files-20-F', 'newest-report-not-read-yet']);
});

test('five firms SEC refuses every day do not keep the others waiting: who was tried in vain goes last', async () => {
  const { state } = await step(null, await seeded(DAY), DAY, sec(DAY)), series = await seeded('2026-07-01'), bad = [1, 2, 3, 4, 5].map((n) => String(n).padStart(10, '0'));
  for (const cik of bad) { state.firms[cik] = clone(state.firms[CIK]); state.tickers['BAD' + cik.at(-1)] = cik; } // the kept series of the good firm is of an older list
  const good = sec(DAY), asked = [], get = async (url) => { const cik = bad.find((x) => url.includes('CIK' + x)); if (/submissions/.test(url)) asked.push(cik || CIK); return cik ? null : good.get(url); }, day = (asOf) => S.fillSeries(series, state, { asOf, get, late: () => false });
  const first = await day(DAY);
  assert.deepEqual([first.filled, first.left, asked.splice(0)], [0, 1, bad], 'the run gives up after five');
  assert.deepEqual([(await day('2026-12-20')).filled, asked.splice(0)], [1, [CIK, ...bad]]);
  assert.equal(series.firms[CIK].tried, undefined, 'a series that stands forgets it');
  series.firms[bad[4]].tried = '2026-12-19'; await day('2026-12-21');
  assert.deepEqual(asked, [bad[4], ...bad.slice(0, 4)], 'the longest ago first');
});

test('a series without a row in the box, and a row without a series, stop nobody', async () => {
  const { state } = await step(null, await seeded(DAY), DAY, sec(DAY)), series = await seeded(DAY), index = (s, change) => { const b = clone(state); Object.assign(b.firms[CIK], change); return JSON.parse(S.publishSeries(s, b, DAY, DAY + 'T06:00:00.000Z').get('index.json')); };
  series.firms[CIK].sig = state.firms[CIK].sig;
  assert.equal(index(series, { row: undefined, reason: 'revenue-not-clean' }).rows.length, 1, 'the quarters stand without the box');
  const bare = clone(series); delete bare.firms[CIK].firm; bare.firms[CIK].reason = 'no-figure-in-any-quarter';
  assert.deepEqual(index(bare, {}).without, [{ ticker: 'AAPL', reason: 'no-figure-in-any-quarter' }]);
});

test('a firm whose older pages are out of reach is not counted as filled', async () => {
  const { state } = await step(null, await seeded(DAY), DAY, sec(DAY)), series = { firms: {} }, shut = async (url) => (/FilingSummary/.test(url) ? null : sec(DAY).get(url));
  assert.deepEqual(await S.fillSeries(series, state, { asOf: DAY, get: shut, late: () => false }), { filled: 0, left: 1, failed: [] });
});

test('a series whose newest quarter gives another amount than the box for the same days stays away', async () => {
  const day = '2026-08-05', series = await seeded(day), { state, firm } = await step(null, series, day, sec(day)), row = state.firms[CIK].row, q = firm.quarters[0];
  assert.deepEqual([row.kind, row.start, row.end, row.revenue.value, row.netIncome.value], ['quarter', q.start, q.end, q.revenue.value, q.netIncome.value]);
  const index = (change) => { const b = clone(state); Object.assign(b.firms[CIK].row, change); return JSON.parse(S.publishSeries(series, b, day, day + 'T06:00:00.000Z').get('index.json')); };
  for (const [k, by] of [['revenue', 1], ['revenue', -1], ['netIncome', 1], ['netIncome', -1]]) assert.deepEqual(index({ [k]: { ...row[k], value: row[k].value + by } }).without, [{ ticker: 'AAPL', reason: 'series-check-failed' }], k);
  const empty = clone(series); empty.firms[CIK].firm.quarters[0].revenue = { value: null, reason: 'more-than-rounding' };
  assert.ok(S.publishSeries(empty, state, day, day + 'T06:00:00.000Z').get(CIK + '-AAPL.json'), 'an empty cell contradicts nothing');
  // Only the same days are the same figure: another span, or the year, says nothing about the quarter.
  for (const other of [{ start: '2026-01-01' }, { end: '2026-06-28' }, { kind: 'year' }]) assert.equal(index({ ...other, revenue: { value: 1 } }).rows.length, 1, JSON.stringify(other));
});

test('the start state never takes a correction it has not read for one of the text alone (review round 1)', async () => {
  const { seedFirm } = require('../scripts/sec-quarter-series-seed.js'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-seed-')), at = (...n) => path.join(dir, ...n);
  try {
    for (const d of ['sec/facts', 'sec/subs', 'print/' + CIK, 'instances']) fs.mkdirSync(at(d), { recursive: true });
    const gz = (name, x) => fs.writeFileSync(at(name), zlib.gzipSync(JSON.stringify(x))), seed = (subs) => { gz('sec/subs/' + CIK + '.json.gz', subs); return seedFirm(CIK, { sec: at('sec'), print: at('print'), instances: at('instances'), asOf: DAY }); };
    gz('sec/facts/' + CIK + '.json.gz', JSON.parse(FACTS)); gz('print/' + CIK + '/all.json.gz', PRINTS);
    assert.deepEqual((await seed(subsOn(DAY))).firm, APPLE);
    for (const [form, end] of [['10-Q/A', '2026-06-27'], ['10-K/A', '2025-09-27']]) {
      const got = await seed(subsOn(DAY, [[form, '2026-12-10', end, '0000320193-26-000098']]));
      assert.deepEqual([got.firm, got.reason, got.retry, got.bare], [undefined, 'older-report-not-read-yet', true, []], form);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the kept series on disk: whole or not at all, then the seed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-quarters-')), at = (n) => path.join(dir, n), series = await seeded(DAY), text = S.seriesStateText(series);
  try {
    fs.writeFileSync(at('good'), zlib.gzipSync(text)); fs.writeFileSync(at('cut'), zlib.gzipSync(text.split('\n')[0] + '\n')); fs.writeFileSync(at('odd'), 'x');
    assert.deepEqual(S.readSeriesState(at('good')), JSON.parse(JSON.stringify(series)));
    assert.deepEqual([S.readSeriesState(at('cut'), at('good')), S.readSeriesState(at('odd')), S.readSeriesState(at('none'))], [JSON.parse(JSON.stringify(series)), { firms: {} }, { firms: {} }]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the two commands of the job: the box first, then the folder, the contact in no file and no output', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-quarters-')), at = (n) => path.join(dir, n), real = globalThis.fetch, contact = process.env.SEC_CONTACT, log = console.log, said = [], server = sec(DAY);
  try {
    process.env.SEC_CONTACT = 'dummy-contact@example.org'; console.log = (x) => said.push(String(x));
    globalThis.fetch = async (url) => { const body = await server.get(url); return new Response(body, { status: body === null ? 404 : 200 }); };
    const series = await seeded('2026-07-01');
    fs.writeFileSync(at('seed'), zlib.gzipSync(S.seriesStateText(series))); fs.writeFileSync(at('universe'), JSON.stringify({ rows: [{ t: 'AAPL', b: 'tech' }] }));
    const files = ['--state', at('state'), '--series-state', at('kept'), '--series-seed', at('seed'), '--as-of', DAY];
    assert.equal(await S.main(['update', '--universe', at('universe'), '--out', at('box.json'), ...files]), 0);
    assert.equal(JSON.parse(fs.readFileSync(at('box.json'))).rows.length, 1);
    const before = server.asked.length;
    assert.equal(await S.main(['quarters', '--series-out', at('quarters'), ...files]), 0);
    const pages = [...new Set(server.asked.slice(before).filter((u) => /Archives/.test(u)).map((u) => u.split('/').at(-2)))];
    assert.deepEqual(pages, [K, Q].map((x) => x.replace(/-/g, '')), 'the report between the seed and the newest one is fetched, no other older one');
    assert.equal(fs.readFileSync(path.join(at('quarters'), CIK + '-AAPL.json'), 'utf8'), published(APPLE));
    const again = server.asked.length;
    assert.deepEqual([await S.main(['quarters', '--series-out', at('quarters'), ...files]), server.asked.length], [0, again], 'nothing is missing, nothing is fetched');
    const boxed = fs.readFileSync(at('state')), other = JSON.parse(zlib.gunzipSync(boxed)); other.firms[CIK].row.revenue.value++; other.firms[CIK].row.kind = 'quarter'; Object.assign(other.firms[CIK].row, { start: APPLE.quarters[0].start, end: APPLE.quarters[0].end });
    fs.writeFileSync(at('state'), zlib.gzipSync(JSON.stringify(other)));
    assert.equal(await S.main(['quarters', '--series-out', at('quarters'), ...files]), 0);
    assert.match(said.at(-1), /^::warning::.* 1 firms empty: box and quarters disagree.*AAPL/);
    fs.writeFileSync(at('state'), boxed);
    fs.writeFileSync(at('kept'), 'broken'); fs.rmSync(at('seed'));
    globalThis.fetch = async () => { throw new Error('offline'); };
    assert.equal(await S.main(['quarters', '--series-out', at('quarters'), '--budget-min', '0.0001', ...files]), 0);
    assert.deepEqual(fs.readdirSync(at('quarters')), ['index.json'], 'a lost state gives an empty folder, which the check refuses');
    const all = said.join('\n') + ['box.json', 'state', 'kept'].map((n) => { const b = fs.readFileSync(at(n)); return b[0] === 0x1f ? zlib.gunzipSync(b) : b; }).join('\n') + fs.readFileSync(path.join(at('quarters'), 'index.json'), 'utf8');
    assert.ok(!all.includes('dummy-contact'));
  } finally { console.log = log; globalThis.fetch = real; if (contact === undefined) delete process.env.SEC_CONTACT; else process.env.SEC_CONTACT = contact; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the data run: the quarters come after the box, cost nothing but themselves and are checked before the guard over the export', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'daily-pull.yml'), 'utf8').replace(/\r\n/g, '\n'), jobs = Object.fromEntries(yml.slice(yml.indexOf('\njobs:\n') + 6).split(/\n {2}(?=[\w-]+:\n)/).slice(1).map((j) => [j.split(':')[0], j]));
  const steps = Object.fromEntries(jobs['sec-latest'].split(/\n {6}- /).slice(1).map((s) => [s.split('\n')[0].replace('name: ', ''), s])), names = Object.keys(steps), nth = (n) => names.indexOf(n);
  const update = steps['Update newest SEC reports (fail-soft)'], write = steps['Write official SEC quarters (fail-soft)'], [restore, save, upload] = ['Restore state of the official SEC quarters', 'Save state of the official SEC quarters', 'Upload official SEC quarters'].map((n) => steps[n]);
  const KEPT = '--series-state outputs/sec-latest/quarters-state.ndjson.gz --series-seed external-data/sec-quarter-series-state.ndjson.gz';
  assert.ok(update.includes(KEPT) && write.includes(KEPT) && fs.existsSync(path.join(__dirname, '..', 'external-data', 'sec-quarter-series-state.ndjson.gz')));
  for (const s of [restore, write, save, upload]) assert.match(s, /\n {8}continue-on-error: true\n/);
  const good = steps['Check official SEC quarters (fail-soft)'];
  assert.ok(save.includes("if: steps.quarters.outcome == 'success'") && good.includes("if: steps.quarters.outcome == 'success'"), 'what was read is kept even when the folder is still too small');
  assert.ok(good.includes('\n        id: folder\n') && upload.includes("if: steps.folder.outcome == 'success'"), 'a folder that did not pass its check is not handed on');
  assert.match(good, /\n {8}continue-on-error: true\n {8}run: node scripts\/write-sec-quarter-series\.js check --out outputs\/sec-latest\/quarters --as-of "\$RUN_DATE_UTC"\s*$/);
  assert.ok(nth('Write official SEC quarters (fail-soft)') < nth('Save state of the official SEC quarters') && nth('Check official SEC quarters (fail-soft)') < nth('Upload official SEC quarters'));
  assert.match(save, /github\.ref == 'refs\/heads\/main'/);
  // Two attempts of one run share their artifacts and the day. Only the attempt in both names keeps the second from publishing what the first one built.
  const scoring = Object.fromEntries(jobs.scoring.split(/\n {6}- /).slice(1).map((s) => [s.split('\n')[0].replace('name: ', ''), s]));
  for (const [up, down, name] of [['Upload newest SEC reports', 'Download newest SEC reports (fail-soft)', 'sec-latest-report'], ['Upload official SEC quarters', 'Download official SEC quarters (fail-soft)', 'sec-quarter-series']]) {
    for (const s of [steps[up], scoring[down]]) assert.deepEqual(s.match(/\n {10}(name|pattern|run-id): .*/g), ['\n          name: ' + name + '-${{ github.run_attempt }}'], up);
    assert.match(scoring[down], /\n {8}continue-on-error: true\n/);
  }
  const key = (x) => /key: ([\w-]+-)\$/.exec(x)[1], again = (x) => /restore-keys: \|\n\s+([\w-]+-)/.exec(x)[1], boxes = [steps['Restore state of the newest SEC reports'], steps['Save state of the newest SEC reports']];
  assert.deepEqual([key(restore), again(restore), key(save), key(boxes[0]), again(boxes[0]), key(boxes[1])], [...Array(3).fill('sec-quarter-series-'), ...Array(3).fill('sec-latest-report-')], 'the box and the quarters keep their states apart');
  // One failed answer must not make the start state count: what is saved from it would replace the good one.
  for (const [n, id] of [['Restore state of the newest SEC reports', 'box'], ['Restore state of the official SEC quarters', 'series']]) {
    const again = steps[n + ' (second try)'], body = (s) => s.slice(s.indexOf('        continue-on-error')).split('\n      #')[0].trimEnd();
    assert.ok(steps[n].includes('\n        id: ' + id + '\n') && again.includes('\n        if: steps.' + id + ".outputs.cache-matched-key == ''\n") && nth(n + ' (second try)') === nth(n) + 2, n);
    assert.equal(steps['Wait before the second try (' + id + ')'].split('\n      #')[0].trimEnd(), 'name: Wait before the second try (' + id + ")\n        if: steps." + id + ".outputs.cache-matched-key == ''\n        run: sleep 90");
    assert.equal(body(again), body(steps[n]), n);
  }
  for (const s of [restore, save, ...boxes]) assert.match(s, /key: [\w-]+\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}(\n|$)/, 'a second attempt can save what it read');
  assert.ok(write.includes('sec-latest-report.js quarters') && !write.includes('series.js check') && !/\|\| true|exit 0/.test(write));
  for (const s of [restore, save]) assert.ok(s.includes('path: outputs/sec-latest/quarters-state.ndjson.gz\n'));
  assert.ok(nth('Restore state of the official SEC quarters') < nth('Update newest SEC reports (fail-soft)') && nth('Upload newest SEC reports') < nth('Write official SEC quarters (fail-soft)'), 'the box is safe before the quarters begin');
  const minutes = [...jobs['sec-latest'].matchAll(/timeout-minutes: (\d+)/g)].map((m) => +m[1]), budgets = [...jobs['sec-latest'].matchAll(/--budget-min (\d+)/g)].map((m) => +m[1]);
  assert.ok(minutes[0] >= minutes[1] + minutes[2] + 8 && budgets.length === 2 && budgets.every((b, i) => b < minutes[i + 1]), 'both steps end before the job is cut off: ' + minutes + ' / ' + budgets);
  const at = ['rm -rf outputs/findash-export/v1/sec;', 'name: sec-quarter-series-${{ github.run_attempt }}\n          path: outputs/findash-export/v1/sec/quarters', 'write-sec-quarter-series.js check --out outputs/findash-export/v1/sec/quarters', 'rm -rf outputs/findash-export/v1/sec/quarters;', 'kein-signal-im-oeffentlichen-baum.test.js\n'].map((x) => jobs.scoring.lastIndexOf(x));
  assert.ok(at.every((x, i) => x > (at[i - 1] || 0)), 'behind the check of the box, before the guard over the export: ' + at);
});
