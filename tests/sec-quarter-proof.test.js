'use strict';
// W17, method decision of 2026-12-28 (third round, C): a newest quarter that jumps (newestQtrSuspect) is released only by evidence, the filed amounts held against
// the printed page of the report. The case is Corcept's quarter to 2026-09-30; the counter-tests are those the decision names.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
process.env.RUN_DATE_UTC = '2026-12-19';
const { readPage } = require('../lib/sec-statement-page.js'), { fromPage } = require('../lib/sec-printed-lines.js');
const { quarterProof, proofFault } = require('../lib/sec-quarter-proof.js'), { officialSnapshot } = require('../lib/official-snapshot.js');
const { STAMP, BASIS, provenNewestQuarter } = require('../lib/official-record.js');
const F = require('./fixtures/sec-quarter-proof/corcept.json'), ACCN = F.statements.newest.accn, REVENUE = 'RevenueFromContractWithCustomerExcludingAssessedTax';

const page = (html, name = 'R3.htm') => { const p = readPage(html); return { ...fromPage(p, 'income'), page: { name, unit: p.unit, currency: p.currency } }; };
/** Corcept's evidence with one thing changed: `see` changes the inputs, `html` the text of the page. */
const judge = (see = () => {}, html = (h) => h) => {
  const input = { statements: structuredClone(F.statements), facts: structuredClone(F.facts), filings: structuredClone(F.filings), cik: F.statements.cik, prints: { [ACCN]: [page(html(F.page.html))] } };
  see(input); return quarterProof(input);
};
const why = (...a) => { const p = judge(...a); return p.status === 'open' ? p.reason : p.status; };
const quarter = (i) => i.statements.quarters[0];

test('Corcept: every amount of the quarter is found in its place on the page', () => {
  const p = judge();
  assert.deepEqual([p.status, p.cik, p.accn, p.form, p.start, p.end, p.currency], ['proven', '0001088856', ACCN, '10-Q', '2026-07-01', '2026-09-30', 'USD']);
  assert.deepEqual(Object.entries(p.lines).map(([k, l]) => [k, l.value, l.places.map((x) => [x.page, x.row, x.column, x.printed, x.unit])]), [
    ['revenue', 340472000, [['R3.htm', 'Product revenue, net', '202609|3', 340472, 1000]]],
    ['operatingIncome', 114724000, [['R3.htm', 'Income from operations', '202609|3', 114724, 1000]]],
    ['grossProfit', 335864000, [['R3.htm', 'Product revenue, net', '202609|3', 340472, 1000], ['R3.htm', 'Cost of sales', '202609|3', 4608, 1000]]],
  ]);
  assert.equal(proofFault(p, F.statements), null);
});

test('a wrong unit or currency on the page', () => {
  assert.equal(why(undefined, (h) => h.replace('$ in Thousands', '$ in Millions')), 'page-and-filed-amount-differ');
  assert.equal(why(undefined, (h) => h.replace(', $ in Thousands', '')), 'page-and-filed-amount-differ');
  assert.equal(why(undefined, (h) => h.replace('USD ($)', 'EUR (€)').replace(', $ in', ', € in')), 'another-currency-on-the-page');
  assert.equal(why((i) => { quarter(i).operatingIncome.unit = 'EUR'; }), 'another-currency');
});

test('the nine-month column is no quarter', () => {
  assert.equal(why((i) => { quarter(i).operatingIncome.value = 106423000; }), 'no-filed-amount-beside-the-page');
  // Even when the filer tags the nine months as three: the page shows the quarter in its own column.
  assert.equal(why((i) => { quarter(i).operatingIncome.value = 106423000; for (const f of i.facts.facts['us-gaap'].OperatingIncomeLoss.units.USD) if (f.start === '2026-07-01') f.val = 106423000; }), 'page-and-filed-amount-differ');
  assert.equal(why(undefined, (h) => h.replace('3 Months Ended', '6 Months Ended')), 'not-in-the-column-of-the-page');
  assert.equal(why((i) => { for (const k of ['revenue', 'operatingIncome', 'grossProfit']) quarter(i)[k].start = '2026-01-01'; }), 'not-the-three-months');
});

test('a wrong firm or a wrong report', () => {
  assert.equal(why((i) => { i.facts.cik = 1750; }), 'figures-of-another-firm');
  assert.equal(why((i) => { i.cik = '0000001750'; }), 'figures-of-another-firm');
  assert.equal(why((i) => { i.filings = i.filings.slice(1); }), 'filing-not-in-the-list-of-the-firm');
  assert.equal(why((i) => { quarter(i).operatingIncome.accn = F.filings[1].accn; }), 'not-from-the-newest-report');
  assert.equal(why((i) => { i.statements.newest.end = '2026-12-31'; }), 'newest-report-not-read');
  assert.equal(why((i) => { i.statements.newest.missing = ['revenue']; }), 'newest-report-not-read');
});

test('a newer correction of the report takes the evidence away', () => {
  const later = (filed) => (i) => { i.filings.unshift({ form: '10-Q/A', filed, reportDate: '2026-09-30', accn: '0001628280-26-079999' }); };
  assert.equal(why(later('2026-12-01')), 'later-version-of-the-report');
  assert.equal(why(later('2027-01-15')), 'proven', 'not known on the data day');
});

test('neither the official source, nor the same report, nor the same data field again is evidence', () => {
  assert.equal(why((i) => { delete i.prints[ACCN]; }), 'page-of-the-report-not-read');
  assert.equal(why((i) => { delete i.prints[ACCN][0].page; }), 'page-of-the-report-not-read', 'a statement of the data sets carries no page');
  assert.equal(why((i) => { i.facts.facts['us-gaap'][REVENUE].units.USD = []; }), 'no-filed-amount-beside-the-page');
  assert.equal(why(undefined, (h) => h.replace('114,724', '114,725')), 'page-and-filed-amount-differ');
  assert.equal(why(undefined, (h) => h.replace('114,724', '(114,724)')), 'page-and-filed-amount-differ');
  assert.equal(why(undefined, (h) => h.replace('Income from operations', 'Income from something else')), 'not-in-the-column-of-the-page');
});

test('a gross profit nobody printed: revenue and its whole cost, both in this column of this page', () => {
  assert.equal(why((i) => { quarter(i).grossProfit.proof = 'one-of-several-cost-rows'; }), 'cost-of-revenue-not-complete');
  assert.equal(why((i) => { quarter(i).grossProfit.terms[0].value = 1; }), 'cost-of-revenue-not-complete');
  assert.equal(why(undefined, (h) => h.replace('4,608', '')), 'not-in-the-column-of-the-page');
  // The cost stands on another page of the report only: no statement shows the two side by side.
  const costRow = /<tr><td class="pl"><a[^>]*CostOfGoodsAndServicesSold.*?<\/tr>/, heading = F.page.html.slice(0, F.page.html.indexOf('<tr><td class="pl">'));
  assert.equal(why((i) => { i.prints[ACCN].push(page(heading + F.page.html.match(costRow)[0] + '</table>', 'R9.htm')); }, (h) => h.replace(costRow, '')), 'not-in-the-column-of-the-page');
  assert.equal(why((i) => { quarter(i).grossProfit = null; }), 'no-figure');
  assert.equal(why((i) => { quarter(i).grossProfit.value += 1000; }), 'amounts-do-not-give-the-figure');
});

/** A fourth quarter as the year less nine months, each amount on the page of its own report. */
const FOURTH = (see = () => {}) => {
  const K = '0000000001-27-000001', Q = '0000000001-26-000009', cost = 'us-gaap_GrossProfit';
  const sheet = (days, months, year, amounts) => page(`<table class="report"><tr><th class="tl" colspan="1" rowspan="2"><div>INCOME - USD ($)<br> $ in Thousands</div></th><th class="th" colspan="1">${months} Months Ended</th></tr><tr><th class="th"><div>${days}, ${year}</div></th></tr>`
    + [['us-gaap_Revenues', 'Revenue'], ['us-gaap_OperatingIncomeLoss', 'Operating income'], [cost, 'Gross profit']].map(([c, l], i) => `<tr><td class="pl"><a onclick="top.Show.showAR( this, 'defref_${c}', window );">${l}</a></td><td class="nump">${amounts[i]}</td></tr>`).join('') + '</table>', months === 12 ? 'R4.htm' : 'R3.htm');
  const year = [1000, 300, 900], nine = [600, 100, 520], names = ['Revenues', 'OperatingIncomeLoss', 'GrossProfit'], fact = (end, accn, v) => ({ start: '2026-01-01', end, accn, val: v * 1000 });
  const cell = (i) => ({ value: (year[i] - nine[i]) * 1000, start: '2026-10-01', end: '2026-12-31', unit: 'USD', concept: names[i], label: ['Revenue', 'Operating income', 'Gross profit'][i], accn: K, derivation: 'year-minus-9M', yearAgo: 'unchanged', parts: [fact('2026-12-31', K, year[i]), fact('2026-09-30', Q, nine[i])] });
  const input = {
    statements: { status: 'ok', cik: '0000000001', asOf: '2027-03-01', currency: 'USD', newest: { end: '2026-12-31', form: '10-K', filed: '2027-02-20', accn: K }, quarters: [{ end: '2026-12-31', revenue: cell(0), operatingIncome: cell(1), grossProfit: cell(2) }] },
    facts: { cik: 1, facts: { 'us-gaap': Object.fromEntries(names.map((n, i) => [n, { units: { USD: [fact('2026-12-31', K, year[i]), fact('2026-09-30', Q, nine[i])] } }])) } },
    filings: [{ form: '10-K', filed: '2027-02-20', reportDate: '2026-12-31', accn: K }, { form: '10-Q', filed: '2026-11-01', reportDate: '2026-09-30', accn: Q }], cik: '0000000001',
    prints: { [K]: [sheet('Dec. 31', 12, 2026, year)], [Q]: [sheet('Sep. 30', 9, 2026, nine)] },
  };
  see(input, { K, Q }); const p = quarterProof(input); return p.status === 'open' ? p.reason : p;
};

test('a fourth quarter as the year less nine months: only from two reports on one basis', () => {
  const p = FOURTH();
  assert.deepEqual([p.status, p.lines.revenue.value, p.lines.revenue.places.map((x) => [x.accn, x.page, x.column, x.printed, x.sign])], ['proven', 400000, [['0000000001-27-000001', 'R4.htm', '202612|12', 1000, 1], ['0000000001-26-000009', 'R3.htm', '202609|9', 600, -1]]]);
  assert.equal(FOURTH((i) => { quarter(i).operatingIncome.yearAgo = 'moved'; }), 'reports-not-comparable');
  assert.equal(FOURTH((i) => { quarter(i).revenue.yearAgo = 'not-checkable'; }), 'reports-not-comparable');
  assert.equal(FOURTH((i) => { quarter(i).revenue.parts[1].start = '2025-12-20'; }), 'year-and-nine-months-do-not-fit');
  assert.equal(FOURTH((i) => { quarter(i).revenue.parts[1].end = '2026-06-30'; }), 'year-and-nine-months-do-not-fit');
  assert.equal(FOURTH((i, { Q }) => { delete i.prints[Q]; }), 'page-of-the-report-not-read');
  assert.equal(FOURTH((i) => { i.filings.push({ form: '10-Q/A', filed: '2026-12-01', reportDate: '2026-09-30', accn: '0000000001-26-000010' }); }), 'later-version-of-the-report');
  assert.equal(FOURTH((i) => { quarter(i).operatingIncome.derivation = 'reported-3M'; }), 'quarter-calculated-another-way', 'the three lines come from one way of reading');
  assert.equal(FOURTH((i) => { quarter(i).revenue.derivation = 'year-minus-three-quarters'; }), 'quarter-calculated-another-way');
  assert.equal(why((i) => { for (const k of ['revenue', 'operatingIncome']) quarter(i)[k].derivation = 'x'; quarter(i).grossProfit.from = 'x'; }), 'quarter-calculated-another-way', 'a way nobody has judged');
});

test('evidence holds for these amounts, this quarter and this report only', () => {
  const p = judge(), at = (see) => { const s = structuredClone(F.statements); see(s, s.quarters[0]); return proofFault(p, s); };
  assert.equal(at((s, q) => { q.operatingIncome.value += 1000; }), 'refused:evidence-for-another-amount');
  assert.equal(at((s) => { s.newest.accn = '0001628280-26-079999'; }), 'refused:evidence-of-another-quarter');
  assert.equal(at((s) => { s.cik = '0000001750'; }), 'refused:evidence-of-another-firm');
  assert.equal(at((s) => { s.quarters.unshift({ end: '2026-12-31' }); }), 'refused:evidence-of-another-quarter');
  const placeless = structuredClone(p); delete placeless.lines.revenue.places[0].column; assert.equal(proofFault(placeless, F.statements), 'refused:evidence-without-its-place');
  const claimed = structuredClone(p); claimed.lines.revenue.places[0].printed = 1; assert.equal(proofFault(claimed, F.statements), 'refused:evidence-without-its-place');
  assert.equal(proofFault({ status: 'open', reason: 'page-of-the-report-not-read' }, F.statements), 'statements:page-of-the-report-not-read');
  assert.equal(proofFault(undefined, F.statements), 'statements:no-evidence-for-the-newest-quarter', 'a store from before this evidence');
});

const cut = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/official-snapshot', name + '.json')));
/** AAR's stored record through the loader, with evidence made for its own newest quarter. */
const loaded = (see = () => {}) => {
  const RAW = cut('raw').AIR, s = structuredClone(cut('statements').air), PARTS = cut('parts'), q = s.quarters[0], filedAt = { cik: s.cik, accn: q.revenue.accn, form: q.revenue.form, filed: q.revenue.filed };
  const line = (c) => ({ value: c.value, places: [{ accn: c.accn, page: 'R4.htm', row: 'x', column: '202608|3', printed: c.value / 1e5, unit: 1e5, currency: 'USD', filed: c.value, sign: 1 }] });
  s.quarterProof = { status: 'proven', ...filedAt, start: q.revenue.start, end: q.revenue.end, currency: s.currency, lines: { revenue: line(q.revenue), operatingIncome: line(q.operatingIncome), grossProfit: line(q.grossProfit) } };
  see(s); const listing = { ticker: 'AIR', cik: '0000001750', source: 'SEC company_tickers_exchange.json', asOf: '2026-12-19' };
  return officialSnapshot(RAW, { statements: s, fx: { rates: PARTS.usdPerUnit }, size: { ...PARTS.size.full, cik: listing.cik }, sector: { ...PARTS.sector.mapped, sic: s.sic }, dates: PARTS.dates.air, admission: PARTS.admission, listing });
};

test('the loader takes the evidence over with the series it speaks for, and nothing without it', () => {
  const { snapshot, sources } = loaded(), p = snapshot.newestQuarterProof;
  assert.deepEqual([p.revenue, p.operatingIncome, p.grossProfit], ['revenueQ', 'opIncQ', 'grossProfitQ'].map((k) => snapshot.timeseries[k][0].value ?? snapshot.timeseries[k][0]));
  assert.equal(sources['newestQuarterProof.revenue'].derivation, 'compared-with-the-page'); assert.equal(provenNewestQuarter(snapshot)?.end, p.end);
  for (const see of [(s) => { delete s.quarterProof; }, (s) => { s.quarterProof = { status: 'open', reason: 'page-of-the-report-not-read' }; }, (s) => { s.quarterProof.lines.revenue.value += 1; }, (s) => { s.quarterProof.cik = '0000000001'; }]) {
    const r = loaded(see); assert.equal(r.snapshot.newestQuarterProof, undefined); assert.match(r.empty['newestQuarterProof.revenue'], /^(statements|refused):/); assert.equal(provenNewestQuarter(r.snapshot), null);
  }
});

const S = require('../src/scoring/score.js'), { newestQtrSuspect } = require('../src/scoring/lamps.js'), formulas = require('../src/scoring/formulas/index.js'), { datenSuspekt } = require('../scripts/write-rule40-export.js');
const M = 1e6, ENDS = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30'];
/** An official record with Corcept's five quarters, with the evidence unless it is taken away. */
const record = (see = () => {}) => {
  const s = structuredClone(loaded().snapshot), t = s.timeseries, put = (k, v) => { t[k] = v.map((value) => value * M); t[k + 'Ends'] = ENDS.slice(0, v.length); s.meta.statementPeriods[k] = v.map(() => ({ duration: '3M', basis: BASIS, unit: 'currency' })); };
  put('revenueQ', [340.472, 256.147, 164.903, 202.125, 207.638]); put('opIncQ', [114.724, 41.3, -49.601, 4.487, 10.219]); put('grossProfitQ', [335.864]);
  s.meta.mostRecentQuarter = '2026-09-30'; s.metrics.revenueTTM.value = 963.647 * M;
  Object.assign(s.newestQuarterProof, { revenue: 340.472 * M, operatingIncome: 114.724 * M, grossProfit: 335.864 * M, start: '2026-07-01', end: '2026-09-30' });
  // A whole chain of even years: without it the open cycle deduction keeps the firm out of the ranking (tests/scoring/compared-years.test.js).
  const ends = s.annual.annualRevEnds.filter(Boolean), of = (v) => ends.slice(1).map(() => v); assert.ok(ends.length > 2);
  s.yearPairs = { ends, revenueChange: of(1), signNewer: of(1), signOlder: of(1), noOperatingIncome: of(false), withoutPair: [] };
  see(s); return s;
};
const suspect = (s) => S.isDataSuspect(s, newestQtrSuspect(s) ? ['newestQtrSuspect'] : [], 'route');

test('the scoring releases the proven quarter, and the Rule of 40 list by the same decision', () => {
  const proven = record(); assert.ok(STAMP && proven.officialRecord); assert.equal(newestQtrSuspect(proven), true, 'the signal itself stays');
  assert.deepEqual([suspect(proven), datenSuspekt(proven)], [false, false]);
  const cases = {
    'the official source alone': (s) => { delete s.newestQuarterProof; }, 'another amount in the series': (s) => { s.timeseries.opIncQ[0] += 1; }, 'another amount in the evidence': (s) => { s.newestQuarterProof.revenue += 1; },
    'a newer quarter is known': (s) => { s.meta.mostRecentQuarter = '2026-12-31'; }, 'a newer report nobody has read': (s) => { s.meta.reportNotRead = { form: '10-Q', filed: '2026-12-18' }; },
    'an amount of another quarter beside it': (s) => { s.timeseries.grossProfitQEnds[0] = '2026-06-30'; }, 'evidence of another quarter': (s) => { s.newestQuarterProof.end = '2026-06-30'; }, 'a gross profit that is no quarter': (s) => { s.meta.statementPeriods.grossProfitQ[0].duration = '9M'; },
    'the two lamps together': (s) => { s.leak = true; },
  };
  for (const [name, see] of Object.entries(cases)) {
    const s = record(see); assert.equal(newestQtrSuspect(s), true, name);
    if (s.leak) { assert.equal(S.isDataSuspect(s, ['newestQtrSuspect', 'annualCurrencyLeak'], 'route'), true, name); continue; }
    assert.deepEqual([suspect(s), datenSuspekt(s)], [true, true], name);
  }
  assert.throws(() => provenNewestQuarter(record((s) => { delete s.officialRecord; })), /without the stamp/); assert.throws(() => provenNewestQuarter(record((s) => { delete s.newestQuarterProof.basis; })), /mark of its source/);
});

test('the hint stays: no fault of the data, no lasting growth; nothing without a jump', () => {
  const e = S.routeEntry(record(), formulas), held = S.routeEntry(record((s) => { delete s.newestQuarterProof; }), formulas);
  assert.ok(['route', 'survival'].includes(e.action), e.reason); assert.ok(!e.lamps.includes('einmalertrag'), 'a one-off below the limit of that lamp has this hint only'); assert.ok(!e.lamps.includes('newestQtrSuspect'), 'the words of the lamp call it a fault of the data');
  assert.equal(e.quarterJump.end, '2026-09-30'); assert.match(e.quarterJump.text, /30\.09\.2026.*weit über.*stimmen mit dem Bericht.*einmalig/); assert.doesNotMatch(e.quarterJump.text, /fehler|dauerhaft|nachhaltig|[–—]/i);
  assert.deepEqual([held.action, held.reason, held.lamps.includes('newestQtrSuspect'), held.quarterJump], ['exclude', 'data-suspect', true, undefined]);
  const calm = S.routeEntry(record((s) => { s.timeseries.opIncQ[0] = 20 * M; s.newestQuarterProof.operatingIncome = 20 * M; }), formulas); assert.equal(calm.quarterJump, undefined);
});

test('the proof of the quarter and the open cycle deduction act side by side: released from the guard, and without a rank all the same', () => {
  const ranked = (see) => S.scoreUniverse([record(see)], formulas, {})[0], gap = (s) => { for (const k of ['revenueChange', 'signNewer', 'signOlder', 'noOperatingIncome']) s.yearPairs[k] = s.yearPairs[k].map(() => null); };
  const whole = ranked(), open = ranked(gap), unproven = ranked((s) => { gap(s); delete s.newestQuarterProof; });
  assert.deepEqual([whole.action === 'exclude', open.action, open.reason, unproven.reason], [false, 'exclude', 'cycle-year-missing', 'data-suspect']);
  assert.deepEqual([whole.quarterJump?.end, open.quarterJump?.end], ['2026-09-30', '2026-09-30']);
});

test('the lists carry the hint: board rows, and a row of the Rule of 40 list that stands on no board', () => {
  const row = S.produceRankings(S.scoreUniverse([record()], formulas, {}), { topN: 50, overviewFull: true }); assert.match(JSON.stringify(row), /"quarterJump":\{"end":"2026-09-30"/);
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'quarter-proof-')), put = (f, v) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), JSON.stringify(v)); };
  put('v1/index.json', { schema: 'findash-export/v1', generated_at: '2026-12-19T09:00:00.000Z', branches: ['industrials'] }); put('v1/full/industrials.json', { profitable: [], unprofitable: [] });
  const listed = (s) => { put('snap/AIR.json', s); process.env.W17_OFFICIAL_ONLY = '1'; try { return require('../scripts/write-rule40-export.js').sammleKandidaten({ v1Dir: path.join(dir, 'v1'), snapshotsDir: path.join(dir, 'snap') }); } finally { delete process.env.W17_OFFICIAL_ONLY; } };
  try {
    const proven = listed(record()), open = listed(record((s) => { delete s.newestQuarterProof; }));
    assert.deepEqual([proven.kandidaten.length, proven.kandidaten[0]?.quarterJump?.end, open.kandidaten.length], [1, '2026-09-30', 0], JSON.stringify(proven.meta || proven.abgewiesen || {}));
    assert.match(JSON.stringify(require('../scripts/write-rule40-export.js').baueZeilen(proven.kandidaten)), /"quarterJump":\{"end":"2026-09-30"/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the list of revenue comparisons shows the hint', () => {
  const { hinweiseOf } = require('../scripts/write-umsatz-vergleich-export.js'), { quarterJump } = S.routeEntry(record(), formulas);
  assert.deepEqual(hinweiseOf({ ticker: 'AIR', lamps: [], quarterJump }, []).map((h) => [h.quelle, h.text]), [['quarterJump', quarterJump.text]]);
});

test('the check in front of the publication refuses the hint without evidence for that quarter', () => {
  const { differences } = require('../scripts/official-export-check.js'), row = (end) => ({ ticker: 'AIR', quarterJump: { end, text: 'x' } });
  assert.deepEqual(differences(row('2026-09-30'), record()), []);
  for (const [end, see] of [['2026-06-30', undefined], ['2026-09-30', (s) => { delete s.newestQuarterProof; }], [undefined, undefined]]) assert.match(differences(row(end), record(see)).join(), /quarterJump .*without evidence/);
});
