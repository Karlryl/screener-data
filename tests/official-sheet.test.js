'use strict';
// W17 step 7: rows of the printed balance sheet that the statement store did not take. Pure rules on made-up sheets with real names of rows.
const assert = require('node:assert/strict');
const { sheetOf, besideDebt, besideCash, whyNoCash } = require('../lib/official-sheet.js');

let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (error) { failed++; console.error('FAIL ' + name + '\n  ' + error.message.split('\n').slice(0, 8).join('\n  ')); } };

const END = '2026-09-30', KEY = '202609|0';
const row = ([concept, label, value]) => ({ concept: concept.includes(':') ? concept : 'us-gaap:' + concept, label, values: { [KEY]: value, '202512|0': 1 } });
const page = (rows, more) => ({ kind: 'balance', tol: 0.5, rows: rows.map(row), ...more });
/** A sheet of 1,000: 100 cash, 200 other current assets, 700 plant; the liabilities hold a loan of 300. */
const ASSETS = [['CashAndCashEquivalentsAtCarryingValue', 'Cash and cash equivalents', 100], ['OtherAssetsCurrent', 'Other current assets', 200], ['AssetsCurrent', 'Total current assets', 300], ['PropertyPlantAndEquipmentNet', 'Property and equipment', 700], ['Assets', 'Total assets', 1000]];
const EQUITY = [['CommonStockValue', 'Common stock', 1], ['x:EsopReserve', 'Reserve for ESOP debt retirement', -5], ['StockholdersEquity', "Total shareholders' equity", 400], ['LiabilitiesAndStockholdersEquity', 'Total liabilities and equity', 1000]];
const DEBT = { value: 300, concept: 'LongTermDebtNoncurrent' }, CASH = { value: 100, concept: 'CashAndCashEquivalentsAtCarryingValue' };
const sheet = (assets, liabilities, equity = EQUITY) => sheetOf([page([...assets, ...liabilities, ...equity])], END, 1000);
const LOAN = ['LongTermDebtNoncurrent', 'Long-term debt', 300];
const beside = (rows, debt = DEBT, equity) => besideDebt(sheet(ASSETS, rows, equity), debt);
const names = (rows) => rows.map((r) => r.label);
const financing = (label, concept = 'x:Row') => names(beside([['AccountsPayableCurrent', 'Accounts payable', 50], [concept, label, 40], LOAN]).financing);

test('the sheet is that of the day and of the firm with these total assets', () => {
  const other = page([['Assets', 'Total assets', 900], LOAN]), own = page([...ASSETS, LOAN]);
  assert.equal(sheetOf([other, own], END, 1000).rows.length, 6);
  assert.equal(sheetOf([other], END, 1000), null);
  assert.equal(sheetOf([own], '2026-06-30', 1000), null);
  assert.equal(sheetOf([{ ...own, kind: 'income' }], END, 1000), null);
  assert.equal(sheetOf(null, END, 1000), null);
  assert.equal(sheetOf([page([['Assets', 'Total assets', 999.9999999]])], END, 1000).rows.length, 1);
  // A year of 52 weeks that ends in the first days of a month stands in the column of the month before.
  assert.equal(sheetOf([own], '2026-10-03', 1000).rows.length, 6);
});
// The rows of the six firms of the former hand list, then the nine of the blind reading of 2026-12-26.
const REAL = ['Liabilities on borrowed metals', 'Product financing arrangements', 'Accounts payable-inventory financing', 'Obligations under inventory financing agreements', 'Accounts payable—inventory financing facilities', 'Forward repurchase obligation due currently', 'Margin deposits financing with affiliate', 'Vendor financing arrangement, short-term',
  'Construction finance liabilities - current portion', 'Finance obligations', 'Financial obligations - net of current', 'Bank acceptance payable', 'Supply chain finance program', 'Structured accounts payable arrangements', 'Litigation finance payable, current', 'Obligation under Inventory Intermediation Agreement', 'Structured payables',
  'Book overdraft', 'Obligation to return collateral', 'Notes payable, net of deferred financing costs', 'Convertible senior notes', 'Floor plan payable', 'Failed sale-leaseback', 'Long-term debt and finance lease obligations', 'Liability related to the sale of future royalties', 'Revolving credit facility'];
for (const label of REAL) test('financing outside total debt: ' + label, () => assert.deepEqual(financing(label), [label]));
for (const label of ['Construction payables', 'Accounts and construction payables', 'Return of premium payable', 'Finance lease liabilities, current', 'Operating lease liabilities', 'Accrued interest on notes', 'Interest payable on long-term debt', 'Deferred financing fees', 'Derivative financial instruments', 'Tax liabilities on bonds', 'Advances from customers', 'Customer deposits', 'Less: debt issuance costs', 'Net unamortized debt issuance premiums', 'Total capitalization and long-term debt', 'Convertible preferred stock', 'Other liabilities'])
  test('no financing: ' + label, () => assert.deepEqual(financing(label), []));
test('the concept speaks where the printed name says nothing, but not against it', () => {
  assert.deepEqual(financing('Community development district obligations', 'us-gaap:SpecialAssessmentBondNoncurrent'), ['Community development district obligations']);
  assert.deepEqual(financing('Other non-current liabilities', 'us-gaap:LiabilitiesOtherThanLongtermDebtNoncurrent'), []);
  assert.deepEqual(financing('Financial leases', 'x:SecuredBorrowingCurrent'), []);
  assert.deepEqual(financing('Accrued interest', 'x:InterestOnNotes'), []);
});
test('rows of equity, empty rows and rows of the assets are no financing', () => {
  assert.deepEqual(beside([LOAN]).financing, []);
  assert.deepEqual(beside([['x:Notes', 'Notes payable', 0], LOAN]).financing, []);
  assert.deepEqual(besideDebt(sheet([['x:Loans', 'Loans', 5], ...ASSETS], [LOAN]), DEBT).financing, []);
});
test('the parts of a counted total, and a total of counted rows, are not missing', () => {
  const total = ['LongTermDebtNoncurrent', 'Total long-term debt', 300], parts = [['x:Bonds', 'Securitization bonds', 100], ['x:Notes', 'Senior notes', 200]];
  assert.deepEqual(beside([...parts, total]).financing, []);
  assert.deepEqual(beside([total, ...parts]).financing, []);
  assert.deepEqual(names(beside([['x:Bonds', 'Securitization bonds', 110], ['x:Notes', 'Senior notes', 200], total]).financing), ['Securitization bonds', 'Senior notes']);
  assert.deepEqual(beside([...parts, ['x:Sum', 'Total debt', 300]], { value: 300, concept: 'x:Bonds + x:Notes' }).financing, []);
});
test('a loan printed behind the last total is found, and equity above the debt is left out', () => {
  assert.deepEqual(beside([['OtherLiabilities', 'Other', 1]], DEBT, [...EQUITY, LOAN]).financing, []);
  assert.deepEqual(besideDebt(sheet(ASSETS, [...EQUITY.slice(0, 3), LOAN], EQUITY.slice(3)), DEBT).financing, []);
});
test('rows that add up by chance are no parts: a debt total holds a loan and nothing foreign', () => {
  // AMC: leases, an agreement and deferred tax add up to its borrowings. Energizer: a lease as large as a small note.
  const b = beside([['x:F', 'Finance lease liabilities', 43], ['x:O', 'Operating lease liabilities', 200], ['x:T', 'Deferred tax liability', 57], LOAN]);
  assert.deepEqual(b.financeLeases.map((r) => r.value), [43]);
  assert.deepEqual(beside([['x:F', 'Current portion of finance leases', 300], LOAN]).financeLeases.length, 1);
  assert.deepEqual(names(beside([['x:N', 'Notes payable', 100], ['x:A', 'Accounts payable', 200], LOAN]).financing), ['Notes payable']);
  // Flowers Foods: a total of the loan and the leases.
  assert.deepEqual(beside([LOAN, ['x:O', 'Operating lease liabilities', 50], ['x:S', 'Total long-term debt and right-of-use lease liabilities', 350]]).financing, []);
  assert.deepEqual(beside([['x:N', 'Senior notes', 310], ['x:C', 'Less unamortized debt issuance costs', -10], LOAN]).financing, []);
});
test('deposits of a bank, not those of customers, tenants or subscribers', () => {
  const deposits = (label, concept = 'x:D') => names(beside([[concept, label, 60], LOAN]).deposits);
  for (const label of ['Short-term deposits, net', 'Long-term deposits', 'Customer deposits at Pitney Bowes Bank', 'Bank deposits', 'Interest-bearing deposits', 'Total deposits', 'Deposits']) assert.deepEqual(deposits(label), [label], label);
  for (const label of ['Customer deposits', 'Subscription deposits', 'Tenant security deposits', 'Deposits from customers', 'Deferred revenue and deposits']) assert.deepEqual(deposits(label, 'us-gaap:DepositLiabilityCurrent'), [], label);
});
test('rows that do not give the total debt prove nothing', () => {
  assert.equal(beside([['LongTermDebtNoncurrent', 'Long-term debt', 250]]), null);
  assert.equal(beside([['x:Other', 'Other', 300]]), null);
});
test('finance leases and redeemable claims are named once, without their total', () => {
  const b = beside([['FinanceLeaseLiabilityCurrent', 'Finance lease liabilities, current', 10], LOAN, ['FinanceLeaseLiabilityNoncurrent', 'Long-term portion', 20], ['OperatingLeaseLiabilityNoncurrent', 'Operating lease liabilities', 7], ['RedeemableNoncontrollingInterestEquityCarryingAmount', 'Minority interests', 30], ['x:Mezz', 'Series A redeemable preferred stock', 5], ['x:Sum', 'Total temporary equity', 35]]);
  assert.deepEqual(b.financeLeases.map((r) => r.value), [10, 20]);
  assert.deepEqual(b.redeemable.map((r) => r.value), [30, 5]);
  assert.deepEqual(b.financing, []);
  assert.deepEqual(beside([['x:R', 'Total liabilities and redeemable noncontrolling interests', 30], LOAN]).redeemable, []);
  // Lucid, Sunrun: a claim that only names the redeemable one. Lindblad prints the same amount again as the total.
  assert.deepEqual(beside([['DerivativeLiabilitiesNoncurrent', 'Derivative liabilities associated with redeemable convertible preferred stock', 48], ['x:D', 'Distributions payable to redeemable noncontrolling interests', 52], LOAN]).redeemable, []);
  assert.equal(beside([['RedeemableNoncontrollingInterestEquityCarryingAmount', 'Redeemable noncontrolling interests', 78], ['x:T', 'Temporary equity, including noncontrolling interest', 78], LOAN]).redeemable.length, 1);
  // Host Hotels prints the other kind beside it, Keurig Dr Pepper the number of shares.
  assert.deepEqual(beside([['MinorityInterest', 'Non-redeemable non-controlling interests', 4], ['TemporaryEquitySharesAuthorized', 'Temporary equity, shares authorized', 5], LOAN]).redeemable, []);
  assert.equal(beside([['x:RedeemablePerformanceSharesCarryingAmount', 'Contingently redeemable performance share awards', 76], LOAN]).redeemable.length, 1);
  assert.deepEqual(beside([['x:R', 'Operating and finance lease liabilities', 30], LOAN]).financeLeases, []);
});

const current = (label, concept = 'x:Row') => [ASSETS[0], [concept, label, 50], ['OtherAssetsCurrent', 'Other', 150], ...ASSETS.slice(2)];
const securities = (assets, cash = CASH) => besideCash(sheet(assets, [LOAN]), cash);
for (const label of ['Investments', 'Investment securities', 'Available for sale investments, at fair value', 'Marketable equity securities', 'Investments in equity securities', 'Time deposits', 'Certificates of deposit', 'U.S. Treasury bills', 'Short-term deposits'])
  test('securities among the current assets: ' + label, () => assert.deepEqual([names(securities(current(label)).rows), securities(current(label)).divided], [[label], true]));
for (const label of ['Restricted investments', 'Investments receivable', 'Assets held for sale: investments', 'Loans held for investment', 'Net investment in sales-type leases', 'Temporary cash investments', 'Investments in unconsolidated affiliates', 'Equity method investments', 'Beneficial interests in securitizations', 'Customer deposits', 'Derivative investments', 'Prepaid investment tax'])
  test('no securities of the firm: ' + label, () => assert.deepEqual(securities(current(label)).rows, []));
test('a securities concept under another name is seen, and counted securities are not named again', () => {
  assert.deepEqual(names(securities(current('Beneficial interests in securitizations', 'us-gaap:AvailableForSaleSecuritiesDebtSecurities')).rows), ['Beneficial interests in securitizations']);
  assert.deepEqual(securities(current('Restricted assets', 'us-gaap:AvailableForSaleSecuritiesDebtSecurities')).rows, []);
  assert.deepEqual(securities(current('Accrued investment income')).rows, []);
  assert.deepEqual(besideCash(sheet(current('Investments'), [LOAN]), CASH, { value: 50, concept: 'x:Row' }).rows, []);
  assert.equal(besideCash(sheet(current('Investments'), [LOAN]), CASH, { value: 51.9, concept: 'x:Other' }).rows.length, 1);
});
test('long-term investments above the current assets are not short-term ones', () => {
  const utility = [['x:Plant', 'Utility plant', 600], ['OtherLongTermInvestments', 'Other investments', 100], ...ASSETS.slice(0, 3), ASSETS[4]];
  assert.deepEqual(securities(utility).rows, []);
  // The rows do not add up to the total: then the current assets begin at cash.
  assert.deepEqual(names(securities([['x:Plant', 'Utility plant', 600], ['OtherLongTermInvestments', 'Other investments', 110], ASSETS[0], ['x:Row', 'Investments', 50], ['x:Row2', 'Other', 1], ASSETS[2], ASSETS[4]]).rows), ['Investments']);
  assert.deepEqual(names(securities([['x:Row', 'Investments', 50], ASSETS[0], ['x:Row2', 'Other', 150], ASSETS[2], ASSETS[3], ASSETS[4]]).rows), ['Investments']);
});
test('a sheet without current assets proves nothing about the term of a row', () => {
  const landlord = (...rows) => securities([ASSETS[0], ...rows, ASSETS[4]]);
  assert.deepEqual([landlord(['x:S', 'Available-for-sale securities', 290]).divided, landlord(['x:S', 'Available-for-sale securities', 290]).rows.length], [false, 1]);
  assert.deepEqual(landlord(['RealEstateInvestments', 'Net investments', 700], ['x:J', 'Investments in partially owned entities', 5]).rows, []);
  const buildings = [['x:A', 'Buildings', 500], ['x:B', 'Mortgages', 100], ['Investments', 'Total investments', 600]];
  assert.deepEqual(landlord(...buildings).rows, []);
  assert.equal(landlord(['x:A', 'Buildings', 550], buildings[2]).rows.length, 1);
});
test('a part of the counted cash is not a security beside it', () => {
  const rows = [['Cash', 'Cash', 40], ['x:T', 'Short-term investments with original maturities under three months', 60], ['CashAndCashEquivalentsAtCarryingValue', 'Total cash and cash equivalents', 100], ...ASSETS.slice(1)];
  assert.deepEqual(securities(rows).rows, []);
  assert.equal(securities(rows, { value: null }).rows.length, 1);
  // Cash and securities above their common total.
  assert.deepEqual(names(securities([ASSETS[0], ['x:S', 'Investments', 50], ['x:T', 'Total cash and investments', 150], ['OtherAssetsCurrent', 'Other', 150], ...ASSETS.slice(2)]).rows), ['Investments']);
});
test('why a sheet with cash gives none', () => {
  const why = (label, concept = 'x:C') => whyNoCash(sheet([[concept, label, 100], ...ASSETS.slice(1)], [LOAN]));
  for (const label of ['Cash, cash equivalents and restricted cash', 'Cash and restricted cash', 'Cash, restricted cash, and cash equivalents', 'Cash and cash equivalents (includes restricted cash of $39,764)']) assert.equal(why(label), 'cash-together-with-restricted-cash', label);
  assert.equal(why('Cash', 'us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'), 'cash-together-with-restricted-cash');
  assert.equal(why('Cash and due from banks'), 'cash-row-not-understood');
  for (const label of ['Restricted cash', 'Restricted cash and cash equivalents', 'Restricted cash and restricted cash equivalents', 'Cash held for customers', 'Receivables']) assert.equal(why(label), null, label);
});

console.log(`official-sheet: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
