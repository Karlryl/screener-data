'use strict';
// W17 step 7: the rules on rows and amounts of real filings, both firms a rule is meant for and firms it must leave alone.
const assert = require('node:assert/strict');
const { cashBalanceRow } = require('../lib/official-cash-balance.js');
const { firms } = require('./fixtures/official-real-filings.json');
const { entries } = require('../configs/official-special-dividends.json');

let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (error) { failed++; console.error('FAIL ' + name + '\n  ' + error.message.split('\n').slice(0, 8).join('\n  ')); } };
const reason = (cell, code) => { assert.equal(cell.value === undefined ? cell.count : cell.value, null); assert.equal(cell.reason, code); };

/** Industry code, and the concepts of total debt and short-term investments as the statement store gives them; the store is not in the repository. */
const TAKEN = {
  NVDA: ['3674', 'LongTermDebtNoncurrent + DebtCurrent', 'DebtSecuritiesCurrent'], HHH: ['6798', 'NotesAndLoansPayable', 'ShortTermInvestments'], WEX: ['7389', 'LongTermDebtNoncurrent + DebtCurrent', 'ShortTermInvestments'],
  HOG: ['3751', 'LongTermDebtNoncurrent + ShortTermBorrowings + LongTermDebtCurrent'], PBI: ['3579', 'LongTermDebtNoncurrent + LongTermDebtCurrent', 'ShortTermInvestments'],
  INOD: ['7374', 'inod:NoncurrentPortionOfLongTermObligations + inod:CurrentPortionOfLongTermObligations'], CVNA: ['5500', 'LongTermDebtNoncurrent + LinesOfCreditCurrent + NotesPayableCurrent'],
  HNI: ['2522', 'LongTermDebtNoncurrent + LongTermDebtCurrent + OtherLiabilitiesCurrent', 'ShortTermInvestments'],
  GOOGL: ['7370', 'only-long-term-debt-on-statement', 'MarketableSecuritiesCurrent'], BOBS: ['5712', 'SecuredLongTermDebt + SecuredDebtCurrent'], BSY: ['7372', 'LongTermDebtNoncurrent + LongTermDebtCurrent'],
  ACN: ['7389', 'LongTermDebtAndCapitalLeaseObligations + DebtCurrent', 'ShortTermInvestments'], MCK: ['5122', 'LongTermDebtAndCapitalLeaseObligations + LongTermDebtAndCapitalLeaseObligationsCurrent'],
};
const QUARTERS = [['2026-07-01', '2026-09-30'], ['2026-04-01', '2026-06-30'], ['2026-01-01', '2026-03-31'], ['2025-10-01', '2025-12-31'], ['2025-07-01', '2025-09-30']];
function rowOf(ticker) {
  const { cik, end, accn, tol, key, sheet = [], facts, classes, countDay } = firms[ticker], [sic, debt, securities] = TAKEN[ticker] || ['9999'];
  const amount = (c) => { const r = sheet.find(([concept]) => concept.replace('us-gaap:', '') === c); assert.ok(r, ticker + ' ' + c); return r[2]; };
  const cell = (concept) => (!concept ? { value: null, reason: 'not-on-statement' } : /^[a-z-]+$/.test(concept) ? { value: null, reason: concept } : { value: concept.split(' + ').reduce((s, c) => s + amount(c), 0), concept, unit: 'USD', end, accn });
  const record = { cik, sic, status: 'ok', currency: 'USD', newest: { end }, quarters: QUARTERS.map(([start, last]) => ({ end: last, revenue: { start, end: last, value: 1 } })), years: [],
    balance: sheet.length ? [{ end, cash: cell('CashAndCashEquivalentsAtCarryingValue'), shortTermInvestments: cell(securities), totalDebt: cell(debt), assets: cell('Assets') }] : [] };
  for (const k of ['currentAssets', 'currentLiabilities', 'liabilities', 'equity']) if (record.balance[0]) record.balance[0][k] = cell();
  return cashBalanceRow({ view: { ticker, cik, currency: 'USD', end }, record, printed: sheet.length ? [{ kind: 'balance', tol, rows: sheet.map(([concept, label, value]) => ({ concept, label, values: { [key]: value } })) }] : null,
    listing: { cik, asOf: countDay, accn, value: null, reason: 'class-not-listed', classes }, printedIn: () => null, asOf: '2026-12-19', facts: facts ? { facts: { 'us-gaap': facts } } : null, marks: entries[cik] }).row;
}
/** Amounts of the rows a cell names, in millions. */
const named = (cell) => cell.rows.map((r) => r.value / 1e6);

test('securities of another kind beside the counted ones (Nvidia, Howard Hughes)', () => {
  const nvda = rowOf('NVDA'), hhh = rowOf('HHH');
  reason(nvda.balance.shortTermInvestments, 'securities-row-not-counted'); assert.deepEqual(named(nvda.netDebt), [44219]);
  reason(hhh.netDebt, 'shortTermInvestments:securities-row-of-unknown-term'); assert.deepEqual(named(hhh.netDebt), [11.036, 1263.521]);
  assert.deepEqual([nvda.balance.totalDebt.value, hhh.balance.totalDebt.value], [32371e6, 5703949e3]);
});
test('securities that only the concept names (Carvana)', () => { const { netDebt } = rowOf('CVNA'); reason(netDebt, 'shortTermInvestments:securities-row-not-counted'); assert.deepEqual(named(netDebt), [557]); });
test('stakes outside the current assets and a total of cash and securities are nothing uncounted (Alphabet)', () => {
  const { balance, netDebt } = rowOf('GOOGL');
  assert.equal(balance.shortTermInvestments.value, 208764e6); reason(netDebt, 'totalDebt:only-long-term-debt-on-statement');
});
test('deposits of a bank of the firm (WEX, Harley-Davidson, Pitney Bowes)', () => {
  for (const [ticker, debt, rows] of [['WEX', 5321.1, [6180.5]], ['HOG', 2339.435, [255.439, 281.974]], ['PBI', 1887.421, [576.949, 71]]]) {
    const { balance, netDebt } = rowOf(ticker);
    reason(netDebt, 'bank-deposits-on-the-sheet'); assert.deepEqual(named(netDebt), rows, ticker); assert.equal(balance.totalDebt.value / 1e6, debt, ticker);
  }
});
test('deposits of customers and subscribers are no bank deposits (Bob\'s, Bentley)', () => {
  const bobs = rowOf('BOBS').netDebt;
  assert.deepEqual([bobs.value, bobs.financeLeasesNotCounted.value], [-109881e3, 83358e3]); assert.equal(rowOf('BSY').netDebt.value, 1011372e3);
});
test('long-term obligations that no word shows to be debt (Innodata, HNI)', () => {
  for (const [ticker, rows] of [['INOD', [8.89, 2.37]], ['HNI', [14.7]]]) { const { balance, netDebt } = rowOf(ticker); reason(balance.totalDebt, 'debt-row-not-understood'); assert.deepEqual(named(netDebt), rows, ticker); }
});
test('a count that holds the treasury shares (Accenture), and counts without them (McKesson, Howard Hughes, Janus Living)', () => {
  reason(rowOf('ACN').shares, 'count-holds-treasury-shares');
  // McKesson holds 165 million beside 115 million outstanding. Janus Living lies 37 % above the average because it issued shares.
  for (const [ticker, count] of [['MCK', 115456664], ['HHH', 59716007], ['JAN', 310290776]]) assert.equal(rowOf(ticker).shares.count, count, ticker);
});
test('exchangeable partnership units are no shares (Restaurant Brands); paired shares are (Carvana)', () => {
  reason(rowOf('QSR').shares, 'count-holds-partnership-units'); assert.equal(rowOf('CVNA').shares.count, 1103261100);
});
test('the yearly rate on every quarter (AAON), and a larger payment in one quarter (NOV)', () => {
  const aaon = rowOf('AAON').dividends, nov = rowOf('NOV').dividends;
  reason(aaon.paidTtm, 'each-quarter-shows-the-declared-year'); assert.deepEqual([aaon.declaredTtm.value, aaon.regularTtm.value], [0.4, 0.4]);
  assert.deepEqual([nov.paidTtm.value, nov.declaredTtm.value], [0.435, 0.435]); assert.deepEqual(nov.paidTtm.quarters.map((q) => q.value), [0.09, 0.18, 0.09, 0.075]);
  reason(nov.regularTtm, 'special-not-excluded');
});
test('equal quarters with a variable part give no regular dividend (Freeport-McMoRan)', () => {
  const { declaredTtm, regularTtm, specialTtm } = rowOf('FCX').dividends;
  assert.equal(declaredTtm.value, 0.6); for (const cell of [regularTtm, specialTtm]) reason(cell, 'part-of-the-dividend-is-variable');
});

console.log(`official-real-filings: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
