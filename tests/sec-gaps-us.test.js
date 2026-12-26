'use strict';
// tests/sec-gaps-us.test.js: readings that give US firms a free cash flow or its sign where the statement proves it (W17 step s8).
// The rows are those of the named firms' newest annual reports, in millions of dollars unless a comment says otherwise.
const test = require('node:test'), assert = require('node:assert/strict');
const { printedLines, investmentKind } = require('../lib/sec-printed-lines.js');
const { officialStatements } = require('../lib/sec-official-statements.js');

const KEY = '202512|12', G = (c) => (c.startsWith(':') ? 'us-gaap' + c : c);
const OCF = ':NetCashProvidedByUsedInOperatingActivities', INV = ':NetCashProvidedByUsedInInvestingActivities', FIN = ':NetCashProvidedByUsedInFinancingActivities', GO = 'ContinuingOperations', PPE = ':PaymentsToAcquirePropertyPlantAndEquipment', FIRMS = ':PaymentsToAcquireBusinessesNetOfCashAcquired';
const [D_OP, D_INV, D_FIN] = ['Operating', 'Investing', 'Financing'].map((k) => ':CashProvidedByUsedIn' + k + 'ActivitiesDiscontinuedOperations'), D_ALL = ':NetCashProvidedByUsedInDiscontinuedOperations', FX = ':EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', CHANGE = ':CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect';
const pages = (rows, tol) => [{ kind: 'cash', tol, rows: rows.map(([c, label, v]) => ({ concept: G(c), label, values: { [KEY]: v } })) }];
const ask = (rows, line = 'operatingCashFlow', tol = 0.5) => { const a = printedLines(pages(rows, tol))(line, KEY); return a.rows ? a.rows.reduce((s, r) => s + r.values[KEY], 0) : a.reason; };
/** The year 2025 as the store gives it, amounts in millions. */
function year(rows, sic = 2834) {
  const gaap = {}, f = (val) => ({ start: '2025-01-01', end: '2025-12-31', val, filed: '2026-02-20', accn: 'k25', form: '10-K' });
  for (const [c, , v] of rows) if (c.startsWith(':')) (gaap[c.slice(1)] ||= { units: { USD: [] } }).units.USD = [f(/^:(Payments|Proceeds)/.test(c) ? Math.abs(v) * 1e6 : v * 1e6)];
  return officialStatements({ cik: 1, facts: { 'us-gaap': gaap } }, { asOf: '2026-12-19', sic, prints: { k25: pages(rows.map(([c, l, v]) => [c, l, v * 1e6]), 5e4) } }).years[0];
}
const flow = (ocf, ...rows) => [[OCF, 'Net cash provided by operating activities', ocf], ...rows, [INV, 'Net cash used in investing activities', -1], [FIN, 'Net cash used in financing activities', -1]];
const kind = (label, concept = 'own:X') => investmentKind({ concept: G(concept), label });
const PART = 'only-continuing-operations-on-statement';

test('net assets bought with a company and filed as a business are a takeover', () => {
  for (const l of ['Purchase of net assets of acquired companies, net of cash and restricted cash acquired', 'Net assets of businesses acquired']) { assert.equal(kind(l, FIRMS), null, l); assert.equal(kind(l), 'mixed', 'another tag: ' + l); }
  for (const l of ['Assets and liabilities acquired in connection with acquisition', 'Acquisition of businesses and assets, net', 'Purchase of net assets of acquired companies and software', 'Acquisitions of businesses and intangible assets, net of cash acquired']) assert.equal(kind(l, FIRMS), 'mixed', l);
  const y = year(flow(265.6, [PPE, 'Purchase of property and equipment', -7.8], [':PaymentsToDevelopSoftware', 'Capitalized software development costs', -54.2], [FIRMS, 'Purchase of net assets of acquired companies, net of cash and restricted cash acquired', -0.7]), 7372);
  assert.equal(Math.round(y.freeCashFlow.value / 1e5), 2036, 'Blackbaud 2025, 0001280058-26-000006');
});
test('a currency trade for the price of a takeover, publication rights and an acquisition of intangible assets alone say what they are', () => {
  assert.equal(kind('Settlement of foreign currency derivatives related to acquisition'), null, 'Wabtec');
  assert.equal(kind('Escrow (funding) release associated with acquisitions'), 'mixed', 'Verisk: stays undecided');
  assert.equal(kind('Acquisitions of publishing rights'), 'intangible');
  assert.equal(kind('Acquisitions of publication rights and other'), 'unknown', 'Wiley 0001628280-26-045111: a net row that turned positive in the half year to 10/2024');
  assert.notEqual(kind('Settlement of foreign currency contracts and property acquisitions'), null, 'property stands in it');
  for (const c of ['own:AdvancePaymentRelatedToPropertyPlantAndEquipment', 'uthr:AdvancePaymentRelatedToPropertyPlantAndEquipment']) assert.equal(kind('Deposits', c), 'plant', 'United Therapeutics in the data sets and on the page of 0001082554-26-000035');
  assert.notEqual(kind('Deposits', ':AdvancePaymentRelatedToPropertyPlantAndEquipment'), 'plant');
  const TDOC = 'Asset acquisition resulting in net intangible assets', SOFT = ':PaymentsToAcquireIntangibleAssets';
  assert.deepEqual([kind(TDOC, SOFT), kind(TDOC), kind('Asset acquisitions', SOFT)], ['intangible', 'mixed', 'mixed']);
});
test("deposits are plant only under the firm's own tag that says so (United Therapeutics)", () => {
  const OWN = 'own:AdvancePaymentRelatedToPropertyPlantAndEquipment';
  assert.deepEqual([kind('Deposits', OWN), kind('Deposits'), kind('Deposits returned', OWN), kind('Deposits', OWN + 'HeldForSale')], ['plant', 'unknown', 'unknown', 'unknown']);
  const y = year(flow(1561.2, [PPE, 'Purchases of property, plant, and equipment', -520.5], [':PaymentsToAcquireIntangibleAssets', 'Acquired lease intangible assets', -5.5], [OWN, 'Deposits', -10.4]));
  assert.equal(Math.round(y.freeCashFlow.value / 1e5), 10248, '0001082554-26-000006');
});
test('intangible assets alone prove a negative free cash flow, never a positive one (Travere, AppLovin)', () => {
  const soft = (ocf, paid) => { const y = year(flow(ocf, [':PaymentsToAcquireIntangibleAssets', 'Purchase of intangible assets', paid])); return [y.freeCashFlow.value, y.freeCashFlow.reason, y.freeCashFlowSign?.value, y.freeCashFlowSign?.atLeast]; };
  assert.deepEqual(soft(37.8, -58.2), [null, 'capex:not-on-statement', -1, null], '0001438533-26-000014');
  assert.deepEqual(soft(3971.1, -28.3), [null, 'capex:not-on-statement', undefined, undefined], '0001751008-26-000010: no row names the plant');
  assert.equal(year(flow(100)).freeCashFlowSign, undefined, 'no purchase at all');
});

// The parts of an operating cash flow. Each case: continuing, investing, financing, rows behind them, change in cash.
const divided = (op, inv, fin, more, change, label = 'Net cash provided by operating activities from continuing operations') => [[OCF + GO, label, op], [INV + GO, 'Net cash used in investing activities from continuing operations', inv], [FIN + GO, 'Net cash used in financing activities from continuing operations', fin], ...more, ...(change === null ? [] : [[CHANGE, 'Net change in cash and cash equivalents, including discontinued operations', change]])];
test('continuing and discontinued operations together are the whole firm where the page adds up', () => {
  assert.equal(ask(divided(1237, -539, -1014, [[D_OP, 'Net cash used in operating activities from discontinued operations', -6], [D_INV, 'Investing activities from discontinued operations', 0], [D_FIN, 'Financing activities from discontinued operations', 0], [D_ALL, 'Net cash used in discontinued operations', -6]], -322)), 1231, 'News Corp 2026, 0001564708-26-000175');
  assert.equal(ask(divided(908, -3202, 694, [[FX, 'Effect of foreign exchange rate changes on cash', 16], [D_OP, 'Cash provided (used) by operating activities', -38], [D_FIN, 'Cash provided (used) by financing activities', -286], [D_ALL, 'Net cash provided (used) by discontinued operations', -324]], -1908)), 870, 'Liberty Media 2025, 0001104659-26-020653');
  assert.equal(ask(divided(1987, -1047, 617, [[D_OP, 'Cash from (used for) operating activities - discontinued operations', 0], [FX, 'Effect of foreign currency rate changes', 66]], 1623)), 1987, 'GE HealthCare 2025, 0001932393-26-000007');
});
test('a total that carries the tag of continuing operations is the whole where the page adds up without other rows', () => {
  const inside = [['own:L', 'Loss from discontinued operations, net of tax', 1.0], [D_OP, 'Net cash used in operating activities of discontinued operations', -1.4]];
  assert.equal(ask([...inside, ...divided(1175.6, -764.6, -431.2, [], -20.2, 'Net cash provided by operating activities')], undefined, 0.05), 1175.6, 'Encompass Health 2025, 0000785161-26-000081');
  assert.equal(ask([...inside, ...divided(1175.6, -764.6, -431.2, [], -40.2, 'Net cash provided by operating activities')], undefined, 0.05), PART, 'twenty millions are missing');
});
test('the parts stay unread where the discontinued operations invested, a row is unnamed or the page does not add up', () => {
  const op = [D_OP, 'Operating activities of discontinued operations', 244], TFX = [op, [D_INV, 'Net cash used in investing activities', -36.5], [D_ALL, 'Net cash provided by discontinued operations', 207.5], [FX, 'Effect of exchange rate changes', 23.2]];
  assert.equal(ask(divided(96.7, -812.7, 611.5, TFX, 126.2), undefined, 0.05), PART, 'Teleflex 2025: their purchases stand in one net amount');
  assert.equal(ask(divided(100, -50, -20, [op], 274)), 344);
  assert.equal(ask(divided(100, -50, -20, [op], 290)), PART, 'does not add up');
  assert.equal(ask(divided(100, -50, -20, [op], null)), PART, 'no printed change in cash');
  assert.equal(ask(divided(100, -50, -20, [[D_ALL, 'Net cash of discontinued operations', 244]], 274)), PART, 'one amount for all three sections');
  assert.equal(ask(divided(100, -50, -20, [op, [D_ALL, 'Net cash of discontinued operations', 200]], 274)), PART, 'the printed sum is another one');
  assert.equal(ask(divided(100, -50, -20, [op, ['own:H', 'Cash of discontinued operations held for sale', 5]], 274)), PART, 'a row no name covers');
  assert.equal(ask(divided(100, -50, -20, [op, op], 518)), PART, 'two rows of one name');
  assert.equal(ask(divided(4029, -900, -2500, [[D_OP, 'Net cash used by discontinued operations', -6]], 623)), PART, 'General Dynamics 2026: one amount for all three sections under the operating tag');
});
test('only the printed change in the cash of the whole firm proves the parts', () => {
  const op = [D_OP, 'Operating activities of discontinued operations', 244], base = (more) => [...divided(100, -50, -20, [op], null), ...more], NOTHING = 'Net change in cash and cash equivalents';
  assert.equal(ask(base([[CHANGE, NOTHING, 274]])), 344);
  for (const label of ['Net change in cash from continuing operations', 'Change in cash before the effect of exchange rates', 'Change in cash held for sale', 'Net change in cash, excluding discontinued operations']) assert.equal(ask(base([[CHANGE, label, 274]])), PART, label);
  assert.equal(ask([...divided(100, -50, -20, [], null), [CHANGE, 'Net change in cash from continuing operations', 30], ['own:D', 'Net cash used in operating activities of discontinued operations', -9]], undefined), PART, 'the other operations stand behind the change');
  assert.equal(ask(base([[CHANGE, NOTHING, 274], [CHANGE, NOTHING, 250]])), PART, 'two changes that differ');
  assert.equal(ask(base([[CHANGE, NOTHING, 274], [CHANGE, NOTHING, 274]])), 344, 'one change printed twice');
  assert.equal(ask(base([[CHANGE, NOTHING, 274], [FX, 'Effect of exchange rate changes', 40]])), 344, 'a currency effect behind the change is not in it');
  assert.equal(ask(base([[FX, 'Effect of exchange rate changes', 40], [CHANGE, NOTHING, 274]])), PART, 'before it, it is');
  // Both totals are printed: the one of the whole firm counts, not the one of the continuing operations.
  const both = [[OCF + GO, 'Net cash provided by operating activities from continuing operations', 100], [INV + GO, 'Investing activities, continuing', -50], [INV, 'Net cash used in investing activities', -60], [FIN, 'Net cash used in financing activities', -20], op];
  assert.equal(ask([...both, [CHANGE, NOTHING, 264]]), 344);
  assert.equal(ask([...both, [CHANGE, NOTHING, 274]]), PART);
});

test('a payment that lost its minus is turned where the section gives its total only that way (DigitalOcean, Artisan Partners)', () => {
  const page = (soft, total) => year([[OCF, 'Net cash provided by operating activities', 309.6], [PPE, 'Capital expenditures - property and equipment', -129.1], [':PaymentsToDevelopSoftware', 'Capital expenditures - internal-use software', -10.8], [':PaymentsToAcquireEquipmentOnLease', 'Acquisition of equipment under financing arrangements', -126.8], [':PaymentsToAcquireIntangibleAssets', 'Purchase of intangible assets', soft], [':ProceedsFromSaleOfPropertyPlantAndEquipment', 'Proceeds from sale of equipment', 0.2], [INV, 'Net cash used in investing activities', total], [FIN, 'Net cash used in financing activities', -216.9]], 7370).freeCashFlow;
  assert.equal(Math.round(page(1.8, -268.3).value / 1e5), 411, '0001582961-26-000019');
  assert.equal(page(1.8, -264.7).reason, 'capex:purchases-with-opposite-signs', 'the page adds up with the plus: money came back');
  assert.equal(page(0.1, -266.4).reason, 'capex:purchases-with-opposite-signs', 'too small to tell: the page adds up either way within its rounding');
  assert.equal(page(1.8, -290).reason, 'capex:purchases-with-opposite-signs', 'neither way gives the total');
  // An own concept has no filed amount: the turned one counts (Artisan 2025: 172.0 less 0.4 less 0.3).
  const own = year([[OCF, 'Net cash provided by operating activities', 172], [PPE, 'Acquisition of property and equipment', -0.4], ['own:PaymentsForLeaseholdImprovements', 'Payments For Leasehold Improvements', 0.3], [':PaymentsToAcquireInvestments', 'Purchase of investment securities', -41.4], [':ProceedsFromSaleMaturityAndCollectionsOfInvestments', 'Proceeds from sale of investment securities', 77.3], [INV, 'Net cash provided by investing activities', 35.2], [FIN, 'Net cash used in financing activities', -183]], 6282).freeCashFlow;
  assert.equal(Math.round(own.value / 1e5), 1713, '0001517302-26-000047');
});
test('what was added and not yet paid belongs to the additions with either sign (HighPeak)', () => {
  const HPK = (label) => year(flow(511.6, [':PaymentsToExploreAndDevelopOilAndGasProperties', 'Additions to crude oil and natural gas properties', -515.4], ['own:W', label, 6.3], [':PaymentsToAcquireOilAndGasProperty', 'Acquisitions of crude oil and natural gas properties', -6.7]), 1381).freeCashFlow;
  assert.equal(Math.round(HPK('Changes in working capital associated with crude oil and natural gas property additions').value / 1e5), -42, '0001437749-26-007770');
  assert.equal(HPK('Refund of crude oil and natural gas property additions').value, null);
});
