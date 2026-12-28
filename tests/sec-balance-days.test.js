'use strict';
// tests/sec-balance-days.test.js: a later filing that repeats a few rows of an older day never replaces the whole sheet of that day (W17, method question 9).
// Dow and CSX are cut from SEC's data sets and pages; the made-up firm prints a small sheet that adds up.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { officialStatements } = require('../lib/sec-official-statements.js');
const { ownConcepts } = require('../lib/sec-statement-page.js');
const OTHER_MEASURES = require('../configs/sec-other-measures.json').entries;
const real = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-balance-days', name + '.json'), 'utf8'));
const day = (c, end, asOf = '2026-12-19') => officialStatements({ cik: c.cik, facts: c.facts }, { asOf, prints: c.prints }).balance.find((r) => r.end === end);
const mio = (c) => (c.value === null ? c.reason : Math.round(c.value / 1e4) / 100);
const lines = (row, ...names) => names.map((n) => mio(row[n]));

const SHEET = { cash: ['CashAndCashEquivalentsAtCarryingValue', 'Cash and cash equivalents', 100], marketable: ['ShortTermInvestments', 'Short-term investments', 50], receivables: ['AccountsReceivableNetCurrent', 'Accounts receivable, net', 80], currentAssets: ['AssetsCurrent', 'Total current assets', 230],
  plant: ['PropertyPlantAndEquipmentNet', 'Property, plant and equipment, net', 270], assets: ['Assets', 'Total assets', 500], payables: ['AccountsPayableCurrent', 'Accounts payable', 60], due: ['LongTermDebtCurrent', 'Current portion of long-term debt', 20], currentLiabilities: ['LiabilitiesCurrent', 'Total current liabilities', 80],
  debt: ['LongTermDebtNoncurrent', 'Long-term debt', 120], liabilities: ['Liabilities', 'Total liabilities', 200], capital: ['CommonStockValue', 'Common stock', 40], retained: ['RetainedEarningsAccumulatedDeficit', 'Retained earnings', 260], equity: ['StockholdersEquity', "Total stockholders' equity", 300], total: ['LiabilitiesAndStockholdersEquity', "Total liabilities and stockholders' equity", 500] };
const D = '2025-06-30', E = '2026-06-30';
/** A firm with the full report of June 2025 and later filings; `at` gives the amounts in millions each one prints for June 2025, null for a row it leaves out. */
function firm(...later) {
  const gaap = {}, prints = {}, file = (concept, x) => ((gaap[concept] ||= { units: { USD: [] } }).units.USD.push(x));
  for (const { accn, form = '10-Q', filed, own, at } of [{ accn: 'first', filed: '2025-08-01', own: D, at: {} }, ...later]) {
    const only = own !== D && !at.whole, keep = (k) => (k in at ? at[k] : only ? null : SHEET[k][2]), rows = [];
    for (const [k, [concept, label, base]] of Object.entries({ cash: SHEET.cash, ...at.add, ...SHEET })) {
      const old = at.add?.[k] ? base : keep(k), now = own === D ? null : at.now && k in at.now ? at.now[k] : base, values = {};
      if (old !== null) { values['202506|0'] = old * 1e6; file(concept, { end: D, val: old * 1e6, accn, form, filed }); }
      if (now !== null) { values[own.slice(0, 4) + own.slice(5, 7) + '|0'] = now * 1e6; file(concept, { end: own, val: now * 1e6, accn, form, filed }); }
      if (Object.keys(values).length) rows.push({ concept: 'us-gaap:' + concept, label, values });
    }
    file('NetIncomeLoss', { start: own.slice(0, 5) + '04-01', end: own, val: 7e6 + 1, accn, form, filed });
    prints[accn] = [{ kind: 'balance', tol: 0.5e6, rows }];
  }
  return { cik: 1, facts: { 'us-gaap': gaap }, prints };
}
const next = (at) => ({ accn: 'next', filed: '2026-08-01', own: E, at });
const ALL = ['cash', 'shortTermInvestments', 'receivables', 'currentAssets', 'netPPE', 'assets', 'longTermDebtNoncurrent', 'debtCurrent', 'totalDebt', 'currentLiabilities', 'liabilities', 'equity'], FULL = [100, 50, 80, 230, 270, 500, 120, 20, 140, 80, 200, 300];

test('Dow, real: the reports of 2026 repeat four rows of a day in 2025; the full sheet of 2025 stands', () => {
  const june = day(real('dow'), D), march = day(real('dow'), '2025-03-31');
  assert.deepEqual(lines(june, 'assets', 'cash', 'equity'), [58991, 2399, 17231]);
  assert.deepEqual(lines(march, 'assets', 'cash', 'equity'), [57499, 1465, 16788]);
  assert.deepEqual([june.assets.accn, march.assets.accn], ['0001751788-25-000145', '0001751788-25-000129']);
});

test('CSX, real: a table of corrected figures prints both totals and 17 of 34 rows; it is no sheet, and what it corrects is empty', () => {
  const r = day(real('csx'), '2023-09-30');
  assert.deepEqual(lines(r, 'cash', 'receivables', 'currentLiabilities', 'shortTermInvestments'), [1360, 1399, 2934, 79], 'repeated unchanged, or not touched because the printed corrections explain the whole change of the sum');
  assert.deepEqual(lines(r, 'assets', 'currentAssets', 'liabilities'), Array(3).fill('later-filing-prints-another-figure'));
  assert.equal(r.equity.value, null);
  assert.deepEqual(r.assets.other, [41589e6]);
});

test('a whole sheet of a later filing replaces the older one, restated amounts included', () => {
  const r = day(firm(next({ whole: true, cash: 90, marketable: 60 })), D);
  assert.deepEqual(lines(r, ...ALL), [90, 60, ...FULL.slice(2)]);
  assert.equal(r.cash.accn, 'next');
});

test('a part of a sheet that repeats the same amounts changes nothing, with or without totals', () => {
  for (const at of [{ cash: 100, equity: 300, capital: 40 }, { assets: 500, total: 500, equity: 300, cash: 100 }, { cash: 100 }]) {
    const r = day(firm(next(at)), D);
    assert.deepEqual(lines(r, ...ALL), FULL, JSON.stringify(at));
    assert.equal(r.assets.accn, 'first');
  }
});

test('a move between two rows with the same equity: both rows and the sum the part does not repeat are empty', () => {
  const r = day(firm(next({ cash: 70, marketable: 80, equity: 300 })), D);
  assert.deepEqual(lines(r, 'cash', 'shortTermInvestments'), Array(2).fill('later-filing-prints-another-figure'));
  assert.deepEqual(lines(r, 'currentAssets', 'assets'), Array(2).fill('depends-on-a-restated-figure'));
  assert.deepEqual(lines(r, 'receivables', 'netPPE', 'equity', 'totalDebt'), [80, 270, 300, 140]);
  const kept = day(firm(next({ cash: 70, marketable: 80, currentAssets: 230, equity: 300 })), D);
  assert.deepEqual(lines(kept, 'currentAssets', 'assets'), [230, 500], 'a sum printed again unchanged stands');
});

test('one restated part of the debt empties the total debt, and a restated sum the parts nobody can tell apart', () => {
  const debt = day(firm(next({ debt: 130, equity: 300, assets: 500 })), D);
  assert.deepEqual(lines(debt, 'longTermDebtNoncurrent', 'totalDebt', 'debtCurrent', 'assets'), ['later-filing-prints-another-figure', 'later-filing-prints-another-figure', 20, 500], 'the total is read from both rows');
  const sum = day(firm(next({ currentAssets: 240, cash: 100, equity: 300 })), D);
  assert.deepEqual(lines(sum, 'cash', 'currentAssets', 'receivables', 'shortTermInvestments'), [100, 'later-filing-prints-another-figure', 'depends-on-a-restated-figure', 'depends-on-a-restated-figure']);
});

test('a printed zero is an amount: it restates a figure, and it stands on a whole sheet', () => {
  assert.equal(mio(day(firm(next({ marketable: 0, cash: 100, equity: 300 })), D).shortTermInvestments), 'later-filing-prints-another-figure');
  const whole = day(firm(next({ whole: true, marketable: 0, cash: 150 })), D);
  assert.deepEqual(lines(whole, 'cash', 'shortTermInvestments', 'currentAssets'), [150, 0, 230]);
});

test('a correction (10-K/A or 10-Q/A) with a few rows is a part like any other; one with a whole sheet counts', () => {
  const amended = (at) => day(firm({ accn: 'amended', form: '10-Q/A', filed: '2025-10-01', own: D, at }), D), none = Object.fromEntries(Object.keys(SHEET).map((k) => [k, null]));
  assert.deepEqual(lines(amended({ ...none, assets: 510, equity: 310, total: 510 }), 'cash', 'assets', 'equity', 'netPPE').map((x) => typeof x), ['string', 'string', 'string', 'string'], 'nobody can tell which part of the assets grew');
  assert.deepEqual(lines(amended({ plant: 280, assets: 510, retained: 270, equity: 310, total: 510 }), 'cash', 'assets', 'equity', 'netPPE'), [100, 510, 310, 280]);
});

test('a whole sheet under other names replaces the older one; without the amounts adding up only a sheet that lacks no row does', () => {
  const renamed = { whole: true, marketable: null, add: { other: ['MarketableSecuritiesCurrent', 'Marketable securities', 50] } };
  assert.equal(day(firm(next(renamed)), D).assets.accn, 'next', 'the rows add up');
  const lost = { whole: true, capital: null };   // SEC's data sets drop rows that are printed per share class
  assert.equal(day(firm(next(lost)), D).assets.accn, 'first', 'the later sheet lacks a row the older one and its own newest column print');
  assert.equal(day(firm(next({ ...lost, now: { capital: null } })), D).assets.accn, 'next', 'the row is gone from the whole filing');
});

test('a day known only from a part of a sheet has no figure', () => {
  const c = firm(next({ cash: 100, assets: 500, total: 500 })), without = { ...c, prints: { next: c.prints.next }, facts: { 'us-gaap': Object.fromEntries(Object.entries(c.facts['us-gaap']).map(([k, n]) => [k, { units: { USD: n.units.USD.filter((f) => f.accn === 'next') } }])) } };
  const o = officialStatements({ cik: 1, facts: without.facts }, { asOf: '2026-12-19', prints: without.prints, filings: [{ form: '10-Q', filed: '2025-08-01', reportDate: D, accn: 'first' }] }), r = o.balance.find((x) => x.end === D);
  assert.deepEqual(lines(r, 'cash', 'assets', 'debtCurrent'), Array(3).fill('only-a-part-of-the-sheet-printed'));
});

test('only the unit the later sheet is printed in makes an amount a rounding, never its zeros at the end (Franklin Electric, Ally Financial)', () => {
  const exact = (now, was, tol) => {
    const c = firm(next({ assets: now, equity: 300 }));
    for (const [accn, half] of [['first', 500], ['next', tol]]) { c.prints[accn][0].tol = half; if (half === 500) c.prints[accn][0].rows.push({ concept: 'us-gaap:Goodwill', label: 'Goodwill', values: { '202412|0': 1001e3 } }); }
    for (const both of ['Assets', 'LiabilitiesAndStockholdersEquity']) {
      c.prints.first[0].rows.find((r) => r.concept === 'us-gaap:' + both).values['202506|0'] = was;
      for (const f of c.facts['us-gaap'][both].units.USD) if (f.accn === 'first') f.val = was;
    }
    return mio(day(c, D).assets);
  };
  const other = 'later-filing-prints-another-figure', close = 'later-filing-prints-a-close-figure-rounding-not-proven';
  assert.equal(exact(500, 500012e3, 5e5), 500.01, 'the later sheet is printed in millions');
  assert.deepEqual([exact(501, 500012e3, 5e5), exact(500, 500012e3, 500), exact(192800, 192877e6, 500), exact(192800, 192877e6, 5e5), exact(3000, 2600e6, 500)], [close, close, other, other, other], 'close is one unit, or the right rounding of up to one percent; neither gives a figure');
});

test('the total of another day under this day is a wrong date, no restatement (General Dynamics, Commercial Metals)', () => {
  const c = firm({ accn: 'autumn', filed: '2025-11-01', own: '2025-09-30', at: {} }, next({ assets: 612.345, equity: 300 }));
  c.prints.autumn = [{ kind: 'balance', tol: 500, rows: [{ concept: 'us-gaap:Assets', label: 'Total assets', values: { '202509|0': 612.345e6 } }] }];
  assert.deepEqual(lines(day(c, D), 'assets', 'cash'), [500, 100]);
  delete c.prints.autumn;
  assert.equal(day(c, D).assets.value, null, 'without that other day it is another figure');
});

test('of several later parts the newest that prints a row decides (H&R Block)', () => {
  const two = (a, b) => mio(day(firm({ accn: 'autumn', filed: '2025-11-01', own: E, at: { equity: a, cash: 100 } }, next({ equity: b, cash: 100 })), D).equity);
  assert.deepEqual([two(280, 300), two(300, 280)], [300, 'later-filing-prints-another-figure']);
});

test('a table of sums alone adds up and is no sheet', () => {
  const r = day(firm(next({ currentAssets: 230, plant: 270, assets: 500, liabilities: 200, equity: 300, total: 500 })), D);
  assert.deepEqual(lines(r, ...ALL), FULL);
});

test('another equity alone leaves both sides of the sheet open; a part filed before the whole sheet leaves nothing open', () => {
  assert.deepEqual(lines(day(firm(next({ equity: 280, cash: 100 })), D), 'equity', 'assets', 'liabilities', 'cash'), ['later-filing-prints-another-figure', 'depends-on-a-restated-figure', 'depends-on-a-restated-figure', 100]);
  const r = day(firm({ accn: 'autumn', filed: '2025-11-01', own: '2025-09-30', at: { equity: 280, cash: 100 } }, next({ whole: true })), D);
  assert.deepEqual([mio(r.equity), r.equity.accn], [300, 'next']);
});

test('share counts beside the preferred stock are no amounts a sheet could lack (Compass Diversified)', () => {
  const c = firm(next({ whole: true, cash: 90, marketable: 60, add: {} })), count = (values) => ({ concept: 'us-gaap:PreferredStockSharesIssued', label: 'Preferred stock, shares issued', unit: 'shares', values });
  c.prints.first[0].rows.splice(9, 0, count({ '202506|0': 20109000 }));
  c.prints.next[0].rows.splice(9, 0, count({ '202606|0': 20109000 }));
  c.prints.next[0].rows.find((r) => r.concept === 'us-gaap:CommonStockValue').values['202506|0'] = 30e6;   // does not add up, so that only the rows can show it
  assert.deepEqual(lines(day(c, D), 'cash', 'shortTermInvestments', 'assets'), [90, 60, 500]);
});

test('a fund prints net assets and no total of the other side; its whole sheet counts, a part of it does not (MidCap Financial)', () => {
  const fund = (...later) => { const c = firm(...later); for (const s of Object.values(c.prints).flat()) s.rows = s.rows.filter((r) => r.concept !== 'us-gaap:LiabilitiesAndStockholdersEquity'); delete c.facts['us-gaap'].LiabilitiesAndStockholdersEquity; return c; };
  const alone = fund(next({ whole: true, cash: 90, marketable: 60 })); delete alone.prints.first;
  for (const c of [alone, fund(next({ whole: true, cash: 90, marketable: 60 }))]) { const r = day(c, D); assert.deepEqual(lines(r, 'cash', 'assets', 'liabilities', 'equity'), [90, 500, 200, 300]); assert.equal(r.assets.accn, 'next'); }
  assert.equal(mio(day(fund(next({ whole: true, liabilities: 230 })), D).liabilities), 'later-filing-prints-another-figure', 'net assets and liabilities must give the total');
  const part = day(fund(next({ assets: 500, liabilities: 200, equity: 300, cash: 90 })), D);
  assert.deepEqual([mio(part.assets), part.assets.accn, mio(part.cash)], [500, 'first', 'later-filing-prints-another-figure']);
});

test('a sheet the issuer has withdrawn gives no figure, but it shows whether its replacement is whole (Compass Diversified, Weis Markets, Century Aluminum)', () => {
  // The replacement prints a row for its own day that June 2025 does not have, and one amount keeps it from adding up.
  const withdrawn = { hold: null, notices: [], rules: [{ notice: 'n', end: D, kind: 'quarter', from: '2026-08-01' }] }, corrected = (at) => { const c = firm(next(at)); c.prints.next[0].rows.splice(0, 0, { concept: 'us-gaap:AssetsOfDisposalGroupIncludingDiscontinuedOperationCurrent', label: 'Held for sale', values: { '202606|0': 5e6 } }); return c; };
  const read = (c) => officialStatements({ cik: 1, facts: c.facts }, { asOf: '2026-12-19', prints: c.prints, withdrawn, filings: [{ form: '10-Q', filed: '2025-08-01', reportDate: D, accn: 'first' }, { form: '10-Q', filed: '2026-08-01', reportDate: E, accn: 'next' }] }).balance.find((r) => r.end === D);
  const whole = read(corrected({ whole: true, cash: 90, marketable: 60, capital: 10 }));
  assert.deepEqual([mio(whole.cash), mio(whole.assets), whole.assets.accn], [90, 500, 'next']);
  const part = read(corrected({ assets: 500, total: 500, equity: 300, cash: 90 }));
  assert.deepEqual([part.cash.value, part.assets.value], [null, null], 'neither the part nor the withdrawn sheet');
  const again = read(firm({ accn: 'next', form: '10-Q/A', filed: '2026-08-01', own: D, at: { cash: 95, marketable: null } }));
  assert.deepEqual([mio(again.cash), mio(again.assets)], [95, 500], 'the corrected report of the day itself needs no proof against the withdrawn one');
});

test('a corrected total read in the final column of the correction stands alone, and nothing beside it (Weis Markets)', () => {
  const at = { receivables: 60, currentAssets: 210, assets: 480, currentLiabilities: 75, liabilities: 195, retained: 245, equity: 285, total: 480 };
  const read = (c, totalsBy = 'next') => officialStatements({ cik: 1, facts: c.facts }, { asOf: '2026-12-19', prints: c.prints, withdrawn: { hold: null, notices: [], rules: [{ notice: 'n', end: D, kind: 'quarter', from: '2026-08-01', ...(totalsBy && { totalsBy }) }] },
    filings: [{ form: '10-Q', filed: '2025-08-01', reportDate: D, accn: 'first' }, { form: '10-Q', filed: '2026-08-01', reportDate: E, accn: 'next' }] }).balance.find((r) => r.end === D);
  const TOTALS = ['assets', 'currentAssets', 'liabilities', 'currentLiabilities', 'equity'], none = Array(5).fill(null), values = (r, names = TOTALS) => names.map((n) => r[n].value);
  const r = read(firm(next(at)));
  assert.deepEqual(lines(r, ...TOTALS), [480, 210, 195, 75, 285]);
  assert.deepEqual(TOTALS.map((n) => r[n].accn), Array(5).fill('next'));
  assert.deepEqual(values(r, ['cash', 'shortTermInvestments', 'receivables', 'netPPE', 'longTermDebtNoncurrent', 'debtCurrent', 'totalDebt']), Array(7).fill(null), 'no row beside the totals, printed or not');
  assert.deepEqual(values(read(firm(next(at)), null)), none, 'nobody has read the column');
  assert.deepEqual(values(read(firm(next(at)), 'other')), none, 'read in another filing');
  assert.deepEqual(values(read(firm(next({ ...at, total: 470 })))), none, 'the two sides differ');
  assert.deepEqual(values(read(firm(next({ ...at, total: null, liabilities: null })))), none, 'the other side is not printed');
  assert.deepEqual(lines(read(firm(next({ ...at, currentAssets: null }))), 'currentAssets', 'assets'), ['only-a-part-of-the-sheet-printed', 480], 'a total that is not printed');
  const again = { accn: 'third', filed: '2026-11-01', own: '2026-09-30', at: { equity: 280 } };
  assert.deepEqual(lines(read(firm(next(at), again)), 'equity'), ['later-filing-prints-another-figure'], 'corrected once more');
  const whole = read(firm(next(at), { accn: 'third', filed: '2026-11-01', own: '2026-09-30', at: { whole: true, cash: 90, marketable: 60 } }));
  assert.deepEqual([...lines(whole, 'assets', 'cash'), whole.assets.accn], [500, 90, 'third'], 'a whole sheet filed later answers for the day');
  const group = firm(next({ ...at, equity: null, add: { minority: ['MinorityInterest', 'Noncontrolling interests', 5], group: ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'Total equity', 285] } }));
  assert.deepEqual(lines(read(group), 'equity', 'assets'), ['only-a-part-of-the-sheet-printed', 480], 'the equity of the group is not that of the shareholders (Century Aluminum)');
});

test('a figure lost for want of proof says so, a real change keeps its name, and what rests on both follows the change', () => {
  const close = 'later-filing-prints-a-close-figure-rounding-not-proven', near = 'depends-on-a-figure-without-proof', other = 'later-filing-prints-another-figure', restated = 'depends-on-a-restated-figure';
  const read = (at, tol) => { const c = firm(next(at)); c.prints.first[0].tol = 500; c.prints.first[0].rows.push({ concept: 'us-gaap:Goodwill', label: 'Goodwill', values: { '202412|0': 1001e3 } }); c.prints.next[0].tol = tol; return day(c, D); };
  assert.deepEqual(lines(read({ cash: 107 }, 5e6), 'cash', 'currentAssets', 'assets', 'receivables'), [close, near, near, 80]);
  assert.deepEqual(lines(read({ cash: 118 }, 5e6), 'cash', 'currentAssets', 'assets', 'receivables'), [other, restated, restated, 80]);
  assert.deepEqual(lines(read({ cash: 107, marketable: 70 }, 5e6), 'cash', 'shortTermInvestments', 'currentAssets', 'assets'), [close, other, restated, restated]);
  assert.deepEqual(lines(read({ assets: 507 }, 5e6), 'assets', 'liabilities', 'equity'), [close, near, near]);
});

test('an amount of another measure is no change of the figure; it stays empty with that reason (Welltower: principal beside the carrying amount)', () => {
  const at = (accn) => { const c = firm({ accn, filed: '2026-08-01', own: E, at: { debt: 135 } }); return lines(day(c, D), 'longTermDebtNoncurrent', 'totalDebt', 'assets'); };
  assert.deepEqual(at('next'), ['later-filing-prints-another-figure', 'later-filing-prints-another-figure', 500]);
  OTHER_MEASURES.push({ accn: 'gross', concept: 'us-gaap:LongTermDebtNoncurrent', day: D, value: 135e6 });
  try { assert.deepEqual(at('gross'), ['later-filing-prints-another-measure', 'later-filing-prints-another-measure', 500]); } finally { OTHER_MEASURES.pop(); }
  for (const x of OTHER_MEASURES) assert.ok(/^\d{10}-\d{2}-\d{6}$/.test(x.accn) && /^us-gaap:\w+$/.test(x.concept) && /^\d{4}-\d{2}-\d{2}$/.test(x.day) && Number.isInteger(x.value) && x.source.length > 40);
});

test('two sheets in the same unit that differ by one unit are a correction, never a rounding (Chemours, CSX, NCR Voyix)', () => {
  const other = 'later-filing-prints-another-figure';
  // Chemours, first quarter of 2024, "As revised" in the 10-Q of May 2025: total current liabilities 2,231 -> 2,232, equity 752 -> 753, in millions.
  const read = (was, now, units = [5e5, 5e5]) => {
    const c = firm(next({ currentLiabilities: now / 1e6 }));
    for (const [accn, half] of [['first', units[0]], ['next', units[1]]]) c.prints[accn][0].tol = half;
    if (units[0] < 5e5) c.prints.first[0].rows.push({ concept: 'us-gaap:Goodwill', label: 'Goodwill', values: { '202412|0': 1001e3 } });
    c.prints.first[0].rows.find((r) => r.concept === 'us-gaap:LiabilitiesCurrent').values['202506|0'] = was;
    c.facts['us-gaap'].LiabilitiesCurrent.units.USD.find((f) => f.accn === 'first').val = was;
    return day(c, D).currentLiabilities;
  };
  assert.deepEqual([read(2231e6, 2232e6), read(2232e6, 2231e6)].map(mio), [other, other]);
  assert.equal(mio(read(2231e6, 2231e6)), 2231);
  // Thousands against millions: exactly half a million may be rounded either way; more than that is no rounding.
  assert.deepEqual([read(2231500e3, 2231e6, [500, 5e5]), read(2231500e3, 2232e6, [500, 5e5])].map(mio), [2231.5, 2231.5]);
  assert.equal(read(2231501e3, 2231e6, [500, 5e5]).value, null, 'one thousand beyond the half');
});

test('a page in millions that prints a decimal is as fine as its decimal: a correction by 0.3 million is seen', () => {
  // Two own rows of the size of the others; every amount carries a decimal, as on the pages of Carlisle ("$ in Millions", 5,496.0).
  const read = (now, decimals) => {
    const c = firm(next({ currentLiabilities: 80, cash: 100 }));
    for (const accn of ['first', 'next']) if (decimals) for (const [i, k] of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'].entries()) c.prints[accn][0].rows.push({ concept: 'own:Row' + k, label: 'Row ' + k, values: { [accn === 'first' ? '202506|0' : '202606|0']: (i + 1) * 1e6 + 3e5 } });
    c.prints.next[0].rows.find((r) => r.concept === 'us-gaap:LiabilitiesCurrent').values['202506|0'] = now;
    return mio(day(c, D).currentLiabilities);
  };
  assert.deepEqual([read(80.3e6, true), read(80e6, true)], ['later-filing-prints-another-figure', 80]);
  assert.equal(read(80.3e6, false), 80, 'whole millions beside it: the amount can be a rounding');
});

test("a firm's own row has one name in the data sets and in the pages of a filing (Apnimed)", () => {
  const own = (c, accn, prefix) => { for (const r of c.prints[accn][0].rows) if (/PropertyPlant/.test(r.concept)) r.concept = prefix + ':Rigs'; };
  const read = (at, map = ownConcepts) => { const c = firm({ accn: 'next', form: '10-Q/A', filed: '2026-08-01', own: D, at }); own(c, 'first', 'own'); own(c, 'next', 'apmd'); map(c.prints.next); return c; };
  // The corrected report of the day, read from a page, with equity rows that give no sum: it answers for the day, although the first one names a row otherwise.
  const whole = (map) => { const c = read({ whole: true, cash: 90, marketable: 60, capital: null, retained: null }, map); for (const p of ['first', 'next']) c.prints[p][0].rows = c.prints[p][0].rows.filter((r) => !/CommonStock|Retained/.test(r.concept)); return day(c, D).cash; };
  assert.deepEqual([mio(whole()), whole().accn], [90, 'next']);
  assert.equal(whole((x) => x).value, null, 'without one name the sheet passes as a part and its new amount as a contradiction');
  // The other direction: a later part that prints the own row with another amount.
  const debt = (now, map = ownConcepts) => { const c = firm(next({ debt: now })); c.prints.first[0].rows.find((r) => r.label === 'Long-term debt').concept = 'own:LongTermDebtNet'; c.prints.next[0].rows.find((r) => r.label === 'Long-term debt').concept = 'apmd:LongTermDebtNet'; map(c.prints.next); return mio(day(c, D).longTermDebtNoncurrent); };
  assert.deepEqual([debt(130), debt(120)], ['later-filing-prints-another-figure', 120]);
  assert.equal(debt(130, (x) => x), 120, 'without one name the correction is not seen');
});
