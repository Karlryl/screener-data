'use strict';
// tests/sec-total-debt.test.js: the total debt of a balance sheet is the long and the due part, both printed; what is not printed is not nothing (W17 step 4h).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { printedLines } = require('../lib/sec-printed-lines.js');
const { officialStatements, checkedDebt } = require('../lib/sec-official-statements.js');
const { officialSnapshot } = require('../lib/official-snapshot.js');
const D = '202512|0';
/** A balance sheet of invented amounts in millions; now and later are the rows of the current and of the other liabilities. */
const sheet = (now, later, split = true) => [{ kind: 'balance', tol: 0.5, rows: [[':Assets', 'Total assets', 1000], ...now, ...(split ? [[':LiabilitiesCurrent', 'Total current liabilities', 200]] : []), ...later, [':Liabilities', 'Total liabilities', 700], [':StockholdersEquity', 'Total equity', 300], [':LiabilitiesAndStockholdersEquity', 'Total liabilities and equity', 1000]]
  .map(([concept, label, value]) => ({ concept: concept.startsWith(':') ? 'us-gaap' + concept : concept, label, values: { [D]: value } })) }];
const total = (...a) => { const x = printedLines(sheet(...a))('totalDebt', D); return x.rows ? x.rows.reduce((s, r) => s + r.values[D], 0) : x.reason; };
const DUE = [':LongTermDebtCurrent', 'Current portion of long-term debt', 30], SHORT = [':ShortTermBorrowings', 'Short-term borrowings', 20], LONG = [':LongTermDebtNoncurrent', 'Long-term debt, net', 400], PAYABLE = [':AccountsPayableCurrent', 'Accounts payable', 90];

test('the total is every loan of both parts, once', () => {
  assert.equal(total([PAYABLE, DUE], [LONG]), 430);
  assert.equal(total([PAYABLE, SHORT, DUE], [LONG]), 450);
  assert.equal(total([[':DebtCurrent', 'Short-term debt', 50]], [LONG]), 450, 'short and due in one row: the total does not need the cut');
  assert.equal(total([[':LongTermDebtCurrent', 'Current portion of long-term debt', 0]], [LONG]), 400, 'a printed nothing is known');
  assert.equal(total([DUE, SHORT, [':DebtCurrent', 'Total debt due within one year', 50]], [LONG]), 450, 'a printed total stands for its rows');
});
test('a part that is not printed is not nothing', () => {
  assert.equal(total([PAYABLE], [LONG]), 'only-long-term-debt-on-statement');
  assert.equal(total([DUE], []), 'only-current-debt-on-statement');
  assert.equal(total([PAYABLE], []), 'no-debt-on-statement');
  assert.equal(total([[':LongTermDebtCurrent', 'Current portion of long-term debt', null]], [LONG]), 'printed-only-for-parts-of-the-firm');
});
test('a part with another reason gives the total that reason', () => {
  assert.equal(total([DUE], [[':LongTermDebtAndCapitalLeaseObligations', 'Long-term debt and finance leases', 400]]), 'debt-together-with-leases');
  assert.equal(total([[':NotesPayableCurrent', 'Accounts and notes payable', 60]], [LONG]), 'debt-together-with-other-payables');
});
test('beside money received that is not clearly debt no total stands', () => {
  for (const [concept, label] of [['x:FinancingObligationsNoncurrent', 'Long-term financing obligations'], ['x:Own', 'Sale lease-back financing'], ['x:SaleLeasebackLiability', 'Liability for buildings'], ['x:L', 'Liability related to sale of future royalties'],
    ['x:R', 'Royalty obligation, non-current'], ['x:V', 'Revenue interest liability'], [':SecuritiesSoldUnderAgreementsToRepurchase', 'Securities sold under agreements to repurchase']])
    assert.equal(total([DUE], [LONG, [concept, label, 100]]), 'other-financing-on-statement', label);
  assert.equal(total([DUE], [LONG, ['x:F', 'Long-term financing obligations', 0]]), 430, 'nothing owed');
  assert.equal(total([DUE], [LONG, ['x:F', 'Finance lease liabilities', 50], ['x:A', 'Accrued royalties', 8], ['x:O', 'Operating lease liabilities', 70]]), 430, 'leases and royalties due stay outside');
  assert.equal(total([DUE], [[':LongTermDebtNoncurrent', 'Long-term debt and financing obligations', 400]]), 430, 'a row that is counted is not beside it');
});

/** A sheet without a current part whose rows add up to the liabilities but for gap; part: rows whose amounts stand only in the columns of a part of the firm. */
const whole = (rows, part = [], gap = 0) => { const s = sheet([], [...rows, [':DueToAffiliate', 'Amounts due to the manager', 700 - rows.filter((r) => !/^total/i.test(r[1])).reduce((t, r) => t + r[2], 0) - gap]], false); s[0].rows.unshift({ concept: 'x:Lent', label: 'Loans to customers, net', values: { [D]: 600 } }); s[0].rows.push(...part.map(([concept, label]) => ({ concept, label, values: {}, parts: [D] }))); const x = printedLines(s)('totalDebt', D); return x.rows ? x.rows.reduce((t, r) => t + r.values[D], 0) : x.reason; };
const NOTES = [':UnsecuredDebt', 'Unsecured notes, net', 300], MORTGAGE = [':SecuredDebt', 'Mortgages payable, net', 80], CREDIT = [':LineOfCredit', 'Revolving credit facility', 25], OTHER = [':OtherLiabilities', 'Other liabilities', 60];
test('a sheet without a current part: every loan row, whatever its term, once', () => {
  assert.equal(whole([NOTES, MORTGAGE, CREDIT, OTHER]), 405, 'a landlord');
  assert.equal(whole([NOTES, MORTGAGE, CREDIT, [':DebtLongtermAndShorttermCombinedAmount', 'Total debt', 405], OTHER]), 405, 'a printed total stands for its rows');
  assert.equal(whole([[':Deposits', 'Deposits of customers', 500], [':ShortTermBorrowings', 'Short-term borrowings', 20], [':LongTermDebt', 'Long-term debt', 70]]), 90, 'a bank: deposits are no loans');
  assert.equal(whole([NOTES, [':LineOfCredit', 'Revolving credit facility', 0]]), 300, 'nothing drawn');
  assert.equal(whole([NOTES, ['x:L', 'Operating lease liabilities', 40], [':InterestPayableCurrentAndNoncurrent', 'Accrued interest on notes payable', 4], ['x:S', 'Financial instruments sold, not yet purchased', 9]]), 300, 'leases, interest and sold instruments stay outside');
  assert.equal(whole([OTHER]), 'no-debt-on-statement');
});
test('a sheet without a current part: one row that may be borrowed money and is not counted empties the total', () => {
  for (const [reason, concept, label] of [
    ['other-financing-on-statement', ':SecuritiesSoldUnderAgreementsToRepurchase', 'Securities sold under agreements to repurchase'], ['other-financing-on-statement', ':SecuritiesLoaned', 'Securities loaned'], ['other-financing-on-statement', 'x:F', 'Financing obligations'],
    ['debt-of-consolidated-funds', 'x:C', 'Loans payable of Consolidated Funds'], ['debt-of-consolidated-funds', 'x:T', 'Debt issued by consolidated trusts'], ['debt-of-consolidated-funds', 'x:M', 'Debt securities of consolidated trusts held by third parties'],
    ['debt-row-not-understood', 'x:G', 'Loans subject to repurchase right from Ginnie Mae'], ['debt-row-not-understood', 'x:P', 'Payable to securitization note holders'], ['debt-row-not-understood', 'x:I', 'Financial payables to the former parent'], ['debt-row-not-understood', 'x:D', 'Federal funds purchased'],
    ['debt-together-with-other-payables', 'x:V', 'Debt and other liabilities'], ['debt-together-with-leases', ':LongTermDebtAndCapitalLeaseObligations', 'Notes payable and finance leases']]) {
    assert.equal(whole([NOTES, [concept, label, 50]]), reason, label);
    assert.equal(whole([NOTES, [concept, label, 0]]), 300, 'nothing owed: ' + label);
  }
  assert.equal(whole([[':LongTermDebt', 'Long-term debt (includes debt issued by consolidated variable interest entities of 12)', 300]]), 300, 'named in brackets only');
});
test('a sheet without a current part: the liabilities must add up, or a page that names the missing one', () => {
  assert.equal(whole([NOTES, OTHER], [], 90), 'liability-missing-on-statement', 'Franklin Resources: the debt of its funds is not among the rows');
  assert.equal(whole([NOTES, OTHER], [[':OtherLiabilities', 'Payables to affiliates']], 90), 300, 'named, and no loan');
  assert.equal(whole([NOTES, OTHER], [[':CashAndCashEquivalentsAtCarryingValue', 'Cash and cash equivalents']], 90), 'liability-missing-on-statement');
  assert.equal(whole([NOTES, MORTGAGE, ['x:S', 'Total of both', 380], OTHER]), 380, 'a sum of the rows above it is not counted twice');
});
test('a sheet of which a filing prints single rows only for the day gives no total', () => {
  const s = (rows) => { const x = printedLines([{ kind: 'balance', tol: 0.5, rows: rows.map(([concept, label, v]) => ({ concept: 'us-gaap:' + concept, label, values: v === null ? { '202412|0': 5 } : { [D]: v } })) }])('totalDebt', D); return x.rows ? x.rows.reduce((t, r) => t + r.values[D], 0) : x.reason; };
  const ugi = (current, last) => s([['Assets', 'Total assets', 1000], ['ShortTermBorrowings', 'Short-term borrowings', 40], ...(current ? [['LiabilitiesCurrent', 'Total current liabilities', null]] : []), ['LongTermDebt', 'Long-term debt', last ? 300 : null], ['OtherLiabilities', 'Other liabilities', last && 660], ['Liabilities', 'Total liabilities', last], ['StockholdersEquity', 'Total equity', 0], ['LiabilitiesAndStockholdersEquity', 'Total liabilities and equity', last]]);
  assert.deepEqual([ugi(true, null), ugi(true, 1000), ugi(false, null), ugi(false, 1000)], [...Array(3).fill('balance-sheet-not-complete-for-this-day'), 340]);
});
test('a sheet without a current part: a liability printed only for a part of the firm empties the total', () => {
  assert.equal(whole([NOTES], [['x:R', 'Payables for collateral on derivatives and securities to repurchase']]), 'printed-only-for-parts-of-the-firm');
  assert.equal(whole([NOTES], [[':NotesReceivable', 'Loans and notes receivable'], ['x:B', 'Securities purchased under agreements to resell'], ['x:Q', 'Receivables from repurchase agreements'], [':OtherLiabilities', 'Other liabilities']]), 300, 'assets and other rows do not');
});

const K = 'k25', Q = 'q126';
/** One firm whose annual report and next quarterly report print the balance sheet of the year end; `rows(accn)` gives the debt rows [current, later] of each. */
function firm(rows) {
  const facts = {}, prints = {}, add = (concept, f) => ((facts[concept] ||= { units: { USD: [] } }).units.USD.push(f));
  for (const [accn, form, filed, start, end] of [[K, '10-K', '2026-02-20', '2025-01-01', '2025-12-31'], [Q, '10-Q', '2026-05-05', '2026-01-01', '2026-03-31']]) {
    const pages = sheet(...rows(accn)), income = { kind: 'income', tol: 0.5, rows: [['us-gaap:Revenues', 'Total revenues', 400], ['us-gaap:ResearchAndDevelopmentExpense', 'Research and development', 100], ['us-gaap:NetIncomeLoss', 'Net income', 80]].map(([concept, label, v]) => ({ concept, label, values: { [accn === K ? '202512|12' : '202603|3']: v } })) };
    for (const r of pages[0].rows) if (r.concept.startsWith('us-gaap:') && r.values[D] !== null) add(r.concept.slice(8), { end: '2025-12-31', val: r.values[D], accn, form, filed });
    for (const r of income.rows) add(r.concept.slice(8), { start, end, val: Object.values(r.values)[0], accn, form, filed });
    prints[accn] = [income, ...pages];
  }
  return officialStatements({ cik: 1, facts: { 'us-gaap': facts } }, { asOf: '2026-06-30', prints }).balance.find((b) => b.end === '2025-12-31');
}
const cell = (rows) => { const c = firm(rows).totalDebt; return c.value ?? c.reason; };
test('the record: the newest filing decides, and the total is the sum of the parts beside it', () => {
  const b = firm(() => [[DUE, SHORT], [LONG]]);
  assert.deepEqual([b.totalDebt.value, b.longTermDebtNoncurrent.value, b.debtCurrent.value, b.totalDebt.accn, b.totalDebt.concept], [450, 400, 50, Q, 'LongTermDebtNoncurrent + LongTermDebtCurrent + ShortTermBorrowings']);
  assert.equal(cell((a) => (a === Q ? [[DUE], [[':LongTermDebtNoncurrent', 'Long-term debt, net', 420]]] : [[DUE], [LONG]])), 450, 'restated');
  assert.equal(typeof cell((a) => (a === Q ? [[PAYABLE], [LONG]] : [[DUE], [LONG]])), 'string', 'the newer sheet no longer prints the due part');
});
test('without a current part the total needs no parts, but is never less than the long-term debt', () => {
  const none = { value: null, reason: 'balance-sheet-without-a-current-part' }, c = (value, accn = 'a') => ({ value, accn, concept: 'X' }), check = (all, o = {}) => { const r = checkedDebt({ totalDebt: c(90e6), longTermDebtNoncurrent: none, debtCurrent: none, longTermDebtTotal: all, shortTermBorrowings: none, ...o }); return r.value ?? r.reason; };
  assert.deepEqual([check(c(70e6)), check(c(90e6)), check({ value: null, reason: 'long-term-debt-not-named-apart' })], [90e6, 90e6, 90e6]);
  assert.deepEqual([check(c(95e6)), check(c(70e6, 'b'))], Array(2).fill('debt-parts-do-not-add-up'));
  assert.equal(check(c(70e6), { debtCurrent: c(20e6, 'b') }), 'debt-parts-from-two-filings', 'an older filing with a current part');
});
test('the total falls where the parts beside it do not carry it', () => {
  const c = (value, accn = 'a') => ({ value, accn, concept: 'X' }), none = { value: null, reason: 'not-on-statement' };
  const check = (o) => { const r = checkedDebt({ totalDebt: c(450e6), longTermDebtNoncurrent: c(400e6), debtCurrent: c(50e6), longTermDebtTotal: c(430e6), shortTermBorrowings: c(20e6), ...o }); return r.value ?? r.reason; };
  assert.deepEqual([check({}), check({ longTermDebtTotal: c(450e6), shortTermBorrowings: none }), check({ longTermDebtTotal: { value: null, reason: 'short-term-and-long-term-debt-in-one-row' } })], [450e6, 450e6, 450e6]);
  assert.deepEqual([check({ debtCurrent: c(50e6, 'b') }), check({ longTermDebtNoncurrent: c(400e6, 'b') }), check({ longTermDebtNoncurrent: { value: null, reason: 'withdrawn-by-issuer' } })], Array(3).fill('debt-parts-from-two-filings'), 'Core Scientific 2024');
  assert.deepEqual([check({ debtCurrent: c(70e6) }), check({ longTermDebtTotal: c(500e6) }), check({ shortTermBorrowings: none })], Array(3).fill('debt-parts-do-not-add-up'));
  assert.equal(check({ shortTermBorrowings: { value: null, reason: 'debt-row-not-understood' } }), 450e6, 'an unknown part proves nothing against it');
  assert.equal(checkedDebt({ totalDebt: none }).reason, 'not-on-statement');
});
test('the loader takes the total as printed, and keeps the reason of an empty one', () => {
  const load = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'official-snapshot', name + '.json'), 'utf8'));
  const taken = (total) => { const s = load('statements').air; s.balance.find((b) => b.yearEnd).totalDebt = total(s.balance.find((b) => b.yearEnd).longTermDebtNoncurrent); const r = officialSnapshot(load('raw').AIR, { statements: s }); return [r.snapshot.annual.annualBalance[0].totalDebt, r.empty['annual.annualBalance[0].totalDebt'] ?? null, r.sources['annual.annualBalance[0].totalDebt']?.concepts ?? null]; };
  assert.deepEqual(taken((long) => ({ ...long, value: 900e6, concept: 'A + B' })), [900e6, null, ['A + B']]);
  assert.deepEqual(taken(() => ({ value: null, reason: 'only-long-term-debt-on-statement' })), [null, 'statements:only-long-term-debt-on-statement', null]);
});
