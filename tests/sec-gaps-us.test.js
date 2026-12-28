'use strict';
// tests/sec-gaps-us.test.js: readings that give US firms a free cash flow or its sign where the statement proves it (W17 step s8).
// The rows are those of the named firms' newest annual reports, in millions of dollars unless a comment says otherwise.
const test = require('node:test'), assert = require('node:assert/strict');
const { printedLines, investmentKind, lineFacts } = require('../lib/sec-printed-lines.js');
const { officialStatements } = require('../lib/sec-official-statements.js');

const KEY = '202512|12', G = (c) => (c.startsWith(':') ? 'us-gaap' + c : c);
const OCF = ':NetCashProvidedByUsedInOperatingActivities', INV = ':NetCashProvidedByUsedInInvestingActivities', FIN = ':NetCashProvidedByUsedInFinancingActivities', GO = 'ContinuingOperations', PPE = ':PaymentsToAcquirePropertyPlantAndEquipment', FIRMS = ':PaymentsToAcquireBusinessesNetOfCashAcquired';
const [D_OP, D_INV, D_FIN] = ['Operating', 'Investing', 'Financing'].map((k) => ':CashProvidedByUsedIn' + k + 'ActivitiesDiscontinuedOperations'), D_ALL = ':NetCashProvidedByUsedInDiscontinuedOperations', FX = ':EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', CHANGE = ':CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect';
const pages = (rows, tol) => [{ kind: 'cash', tol, rows: rows.map(([c, label, v]) => ({ concept: G(c), label, values: { [KEY]: v } })) }];
const ask = (rows, line = 'operatingCashFlow', tol = 0.5) => { const a = printedLines(pages(rows, tol))(line, KEY); return a.rows ? a.rows.reduce((s, r) => s + r.values[KEY], 0) : a.reason; };
/** The year 2025 as the store gives it, amounts in millions. */
function year(rows, sic = 2834, options = {}) {
  const gaap = {}, f = (val) => ({ start: '2025-01-01', end: '2025-12-31', val, filed: '2026-02-20', accn: 'k25', form: '10-K' });
  for (const [c, , v] of rows) if (c.startsWith(':')) (gaap[c.slice(1)] ||= { units: { USD: [] } }).units.USD = [f(/^:(Payments|Proceeds)/.test(c) ? Math.abs(v) * 1e6 : v * 1e6)];
  return officialStatements({ cik: 1, facts: { 'us-gaap': gaap } }, { asOf: '2026-12-19', sic, prints: { k25: pages(rows.map(([c, l, v]) => [c, l, v * 1e6]), 5e4) }, ...options }).years[0];
}
const flow = (ocf, ...rows) => [[OCF, 'Net cash provided by operating activities', ocf], ...rows, [INV, 'Net cash used in investing activities', -1], [FIN, 'Net cash used in financing activities', -1]];
const kind = (label, concept = 'own:X') => investmentKind({ concept: G(concept), label });
const PART = 'only-continuing-operations-on-statement';

test('net assets bought with a company and filed as a business are a takeover', () => {
  for (const l of ['Purchase of net assets of acquired companies, net of cash and restricted cash acquired', 'Net assets of businesses acquired']) { assert.equal(kind(l, FIRMS), null, l); assert.equal(kind(l), 'acquisition', 'another tag: ' + l); }
  for (const l of ['Assets and liabilities acquired in connection with acquisition', 'Acquisition of businesses and assets, net', 'Purchase of net assets of acquired companies and software', 'Acquisitions of businesses and intangible assets, net of cash acquired']) assert.equal(kind(l, FIRMS), 'acquisition', l);
  const y = year(flow(265.6, [PPE, 'Purchase of property and equipment', -7.8], [':PaymentsToDevelopSoftware', 'Capitalized software development costs', -54.2], [FIRMS, 'Purchase of net assets of acquired companies, net of cash and restricted cash acquired', -0.7]), 7372);
  assert.equal(Math.round(y.freeCashFlow.value / 1e5), 2036, 'Blackbaud 2025, 0001280058-26-000006');
});
test('a currency trade for the price of a takeover, publication rights and an acquisition of intangible assets alone say what they are', () => {
  assert.equal(kind('Settlement of foreign currency derivatives related to acquisition'), null, 'Wabtec');
  assert.equal(kind('Escrow (funding) release associated with acquisitions'), 'mixed', 'Verisk: stays undecided');
  assert.equal(kind('Acquisitions of publishing rights'), 'intangible');
  assert.equal(kind('Acquisitions of publication rights and other'), 'acquisition', 'Wiley 0001628280-26-045111: a net row that turned positive in the half year to 10/2024');
  for (const label of ['Settlement of foreign currency contracts and property acquisitions', 'Settlement of foreign currency forward contracts related to land acquisition', 'Settlement of foreign currency forwards for software license acquisitions']) assert.notEqual(kind(label), null, label);
  for (const c of ['own:PaymentsForCapitalImprovementsAndDevelopments', 'wen:PaymentsForCapitalImprovementsAndDevelopments']) assert.equal(kind('Franchise development fund', c), kind('Franchise development fund', 'own:PaymentsForCapitalImprovementsAndDevelopments'), c);
  assert.notEqual(kind('Franchise development fund', 'wen:PaymentsForCapitalImprovementsAndDevelopments'), kind('Franchise development fund', 'us-gaap:PaymentsForCapitalImprovementsAndDevelopments'), 'only a tag of the firm itself');
  for (const c of ['own:AdvancePaymentRelatedToPropertyPlantAndEquipment', 'uthr:AdvancePaymentRelatedToPropertyPlantAndEquipment']) assert.equal(kind('Deposits', c), 'plant', 'United Therapeutics in the data sets and on the page of 0001082554-26-000035');
  assert.notEqual(kind('Deposits', ':AdvancePaymentRelatedToPropertyPlantAndEquipment'), 'plant');
  const TDOC = 'Asset acquisition resulting in net intangible assets', SOFT = ':PaymentsToAcquireIntangibleAssets';
  assert.deepEqual([kind(TDOC, SOFT), kind(TDOC), kind('Asset acquisitions', SOFT)], ['intangible', 'acquisition', 'acquisition']);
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
  assert.equal(ask(divided(4029, -900, -2500, [[D_OP, 'Net cash used by discontinued operations', -6]], 623)), PART, 'one amount for all three sections under the operating tag, as General Dynamics prints it in 2026 (amounts constructed)');
  for (const label of ['Net cash used in discontinued operations - operating, investing and financing activities', 'Net cash used by discontinued operating segments', 'Operations of discontinued businesses']) assert.equal(ask(divided(100, -50, -20, [[D_OP, label, -9]], 21)), PART, label);
  assert.equal(ask(divided(100, -50, -20, [[D_OP, 'Cash provided by operations - discontinued operations', 9]], 39)), 109, 'Walt Disney 2022 and DuPont name the operations before the dash');
});
test('only the printed change in the cash of the whole firm proves the parts', () => {
  const op = [D_OP, 'Operating activities of discontinued operations', 244], base = (more) => [...divided(100, -50, -20, [op], null), ...more], NOTHING = 'Net change in cash and cash equivalents';
  assert.equal(ask(base([[CHANGE, NOTHING, 274]])), 344);
  for (const label of ['Net change in cash from continuing operations', 'Change in cash before the effect of exchange rates', 'Change in cash held for sale', 'Change in held-for-sale cash', 'Net change in cash, excluding the parts sold']) assert.equal(ask(base([[CHANGE, label, 274]])), PART, label);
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

test('a payment that lost its minus is turned where the section gives its total only that way (DigitalOcean)', () => {
  const page = (soft, total, label = 'Purchase of intangible assets', ppe = -129.1) => [[OCF, 'Net cash provided by operating activities', 309.6], [PPE, 'Capital expenditures - property and equipment', ppe], [':PaymentsToDevelopSoftware', 'Capital expenditures - internal-use software', -10.8], [':PaymentsToAcquireEquipmentOnLease', 'Acquisition of equipment under financing arrangements', -126.8], [':PaymentsToAcquireIntangibleAssets', label, soft], [':ProceedsFromSaleOfPropertyPlantAndEquipment', 'Proceeds from sale of equipment', 0.2], [INV, 'Net cash used in investing activities', total], [FIN, 'Net cash used in financing activities', -216.9]];
  const fcf = (...a) => year(page(...a), 7370).freeCashFlow, AGAINST = 'capex:purchases-with-opposite-signs';
  assert.equal(Math.round(fcf(1.8, -268.3).value / 1e5), 411, '0001582961-26-000019');
  assert.equal(fcf(1.8, -264.7).reason, AGAINST, 'the page adds up with the plus: money came back');
  assert.equal(fcf(0.1, -266.4).reason, AGAINST, 'too small to tell: the page adds up either way within its rounding');
  assert.equal(fcf(1.8, -290).reason, AGAINST, 'neither way gives the total');
  assert.equal(fcf(1.8, -268.3, 'Payments to Acquire Intangible Assets').reason, AGAINST, 'the words of the tag are not the printed name (EPR 0001045450-26-000042)');
  assert.equal(Math.round(fcf(1.8, -268.2).value / 1e5), 411, 'a total rounded by itself');
  const read = [{ line: 'acquisition', holds: 'purchase', from: 202401, until: 203012, concept: 'us-gaap:PaymentsToAcquireIntangibleAssets', label: 'Payments to Acquire Intangible Assets', accn: 'page' }];
  assert.equal(Math.round(year(page(1.8, -268.3, read[0].label), 7370, { readings: read }).freeCashFlow.value / 1e5), 411, 'the words of the tag are the printed name where somebody has read the page (Biogen)');
  assert.equal(year(page(1.8, -264.7, read[0].label), 7370, { readings: read }).freeCashFlow.reason, AGAINST, 'the section has to prove the minus all the same');
  const firm = page(1.8, -318.3, read[0].label); firm.splice(firm.findIndex(([c]) => c === INV), 0, [':OtherPaymentsToAcquireBusinesses', 'Acquisition of Apellis, net of cash acquired', 50]);
  assert.equal(Math.round(year(firm, 7370, { readings: read }).freeCashFlow.value / 1e5), 411, 'a takeover beside it lost its minus as well (Biogen 0000875045-26-000096)');
  const net = page(1.8, -267.3), at = net.findIndex(([c]) => c === INV); net.splice(at, 0, [':PaymentsForProceedsFromOtherInvestingActivities', 'Other, net', 1.0]);
  assert.equal(Math.round(year(net, 7370).freeCashFlow.value / 1e5), 411, 'a net row above zero brought money in and is not turned');
  // A refund the firm filed as a negative payment stays one, whatever the sum says.
  const line = (filed) => printedLines(pages(page(1.8, -268.3), 0.05), [], (c) => (c === 'PaymentsToAcquireIntangibleAssets' ? filed : null), 7370)('investment', KEY);
  assert.equal(line(-1.8).reason, 'purchases-with-opposite-signs');
  assert.ok(line(1.8).rows);
});
test('an own row turned for its lost minus counts as a payment, and a page without minus signs stays as it was', () => {
  const own = (label, a, b, total) => year([[OCF, 'Net cash provided by operating activities', 172], [PPE, 'Acquisition of property and equipment', a], ['own:PaymentsForLeaseholdImprovements', label, b], [':PaymentsToAcquireInvestments', 'Purchase of investment securities', -41.4 * Math.sign(-a)], [':ProceedsFromSaleMaturityAndCollectionsOfInvestments', 'Proceeds from sale of investment securities', 77.3], [INV, 'Net cash provided by investing activities', total], [FIN, 'Net cash used in financing activities', -183]], 6282).freeCashFlow;
  assert.equal(Math.round(own('Improvements of leased offices', -0.4, 0.3, 35.2).value / 1e5), 1713);
  const gaap = { NetCashProvidedByUsedInOperatingActivities: 172, PaymentsToAcquirePropertyPlantAndEquipment: 0.4 }, facts = Object.fromEntries(Object.entries(gaap).map(([c, v]) => [c, { units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: v * 1e6, filed: '2026-02-20', accn: 'k25', form: '10-K' }] } }]));
  // Payments without a minus below the statement do not turn the row a second time.
  const more = [[OCF, 'Net cash provided by operating activities', 172], [PPE, 'Acquisition of property and equipment', -0.4], ['own:PaymentsForLeaseholdImprovements', 'Improvements of leased offices', 0.3], [INV, 'Net cash used in investing activities', -0.7], [FIN, 'Net cash used in financing activities', -183], ...['Interest', 'Taxes', 'Rent'].map((l, i) => [':PaymentsFor' + l, l + ' paid', 5 + i])];
  assert.equal(Math.round(officialStatements({ cik: 1, facts: { 'us-gaap': facts } }, { asOf: '2026-12-19', sic: 6282, prints: { k25: pages(more.map(([c, l, v]) => [c, l, v * 1e6]), 5e4) } }).years[0].freeCashFlow.value / 1e5), 1713);
  // The turned row keeps the unit of its page also where it stands first.
  const first = pages([[OCF, 'Net cash provided by operating activities', 172e6], [':PaymentsToAcquirePropertyPlantAndEquipment', 'Purchases of property', 1e6], [':PaymentsToDevelopSoftware', 'Software', -9e6], [INV, 'Net cash used in investing activities', -10e6], [FIN, 'Net cash used in financing activities', -1e6]], 5e5);
  const fact = (val) => [{ start: '2025-01-01', end: '2025-12-31', val, accn: 'k25', form: '10-K', filed: '2026-02-20' }], got = lineFacts({ accn: 'k25', form: '10-K', filed: '2026-02-20' }, first, new Map([['NetCashProvidedByUsedInOperatingActivities', fact(172e6)], ['PaymentsToAcquirePropertyPlantAndEquipment', fact(1e6)], ['PaymentsToDevelopSoftware', fact(9e6)]]));
  assert.deepEqual([got.facts.investment[0].val, got.facts.investment[0].tol], [10e6, 1e6], 'two rows, each rounded to half a million');
  assert.equal(got.tolOf(got.why('investment', KEY).rows[0]), 5e5, 'the printed unit is asked for on the page of the row it was turned from');
  assert.equal(own('Payments For Leasehold Improvements', -0.4, 0.3, 35.2).reason, 'capex:purchases-with-opposite-signs', 'Artisan Partners 0001517302-26-000047 has no printed name for it');
  const plain = printedLines(pages([[OCF, 'Net cash provided by operating activities', 900], [PPE, 'Purchases of property and equipment', 300], ['own:PaymentsForLeaseholdImprovements', 'Improvements of leased offices', 100], [':PaymentsToAcquireInvestments', 'Purchase of investments', 50], [INV, 'Net cash used in investing activities', -450], [FIN, 'Net cash used in financing activities', -9]], 0.5))('investment', KEY);
  assert.deepEqual(plain.rows.map((r) => r.values[KEY]), [300, 100], 'no payment stands below zero: nothing lost its sign');
});
test('a row without a filed amount goes the way the section prints its payments, whatever the rows of the financing do', () => {
  const FACT = (val) => [{ start: '2025-01-01', end: '2025-12-31', val, accn: 'k25', form: '10-K', filed: '2026-02-20' }], LOANS = ['RepaymentsOfDebt', 'PaymentsOfDividends', 'PaymentsForRepurchaseOfCommonStock'].map((c, i) => [':' + c, 'Paid ' + i, 10e6]);
  const read = (rows, total, filed) => lineFacts({ accn: 'k25', form: '10-K', filed: '2026-02-20' }, pages([[OCF, 'Net cash provided by operating activities', 900e6], ...rows, [INV, 'Net cash used in investing activities', total], ...LOANS, [FIN, 'Net cash used in financing activities', -30e6]], 5e4), new Map(Object.entries({ NetCashProvidedByUsedInOperatingActivities: 900e6, ...filed }).map(([c, v]) => [c, FACT(v)])), [], 'USD').facts;
  const turned = read([[PPE, 'Purchases of plant and machines', 100e6], ['own:PaymentsForSoftware', 'Software purchased', -30e6], [':PaymentsToAcquireInvestments', 'Bonds bought', -10e6]], -140e6, { PaymentsToAcquirePropertyPlantAndEquipment: 100e6, PaymentsToAcquireInvestments: 10e6 });
  assert.equal(turned.investment[0].val, 130e6);
  const OIL = 'PaymentsToExploreAndDevelopOilAndGasProperties', unpaidRow = ['own:W', 'Changes in working capital associated with crude oil and natural gas property additions', 6e6];
  assert.equal(read([[':' + OIL, 'Additions to crude oil and natural gas properties', -100e6], unpaidRow], -94e6, { [OIL]: 100e6 }).investment[0].val, 94e6);
  assert.equal(read([unpaidRow, [':' + OIL, 'Additions to crude oil and natural gas properties', -100e6]], -94e6, { [OIL]: 100e6 }).investment[0].val, 94e6, 'in either order');
  assert.equal(read([[':' + OIL, 'Additions to crude oil and natural gas properties', 100e6], [...unpaidRow.slice(0, 2), -6e6]], 94e6, { [OIL]: 100e6 }).investment[0].val, 94e6, 'a page that prints payments with a plus');
  const lost = [[':' + OIL, 'Additions to crude oil and natural gas properties', 100e6], unpaidRow];
  assert.equal(read(lost, -94e6, { [OIL]: 100e6 }).investment, undefined, 'the only payment lost its minus: 94, not 106, and nothing on the page says so');
  assert.equal(read([[PPE, 'Purchases of plant', 0], ...lost.map(([c, l, v]) => [c, l, c === 'own:W' ? v : -v])], -94e6, { PaymentsToAcquirePropertyPlantAndEquipment: 3e4, [OIL]: 100e6 }).investment[0].val >= 94e6 - 1e5, true, 'a row printed as zero shows no direction');
  const tag = [[PPE, 'us-gaap_PaymentsToAcquirePropertyPlantAndEquipment', 100e6], [':PaymentsToDevelopSoftware', 'Software', -10e6]];
  assert.equal(read(tag, -110e6, { PaymentsToAcquirePropertyPlantAndEquipment: 100e6, PaymentsToDevelopSoftware: 10e6 }).investment, undefined, 'the name of the tag itself is no printed name');
});
test('what was added and not yet paid belongs to the additions with either sign (HighPeak)', () => {
  const ADD = 'Changes in working capital associated with crude oil and natural gas property additions', rows = (label, concept = 'own:W', v = 6.3) => [[':PaymentsToExploreAndDevelopOilAndGasProperties', 'Additions to crude oil and natural gas properties', -515.4], [concept, label, v], [':PaymentsToAcquireOilAndGasProperty', 'Acquisitions of crude oil and natural gas properties', -6.7]];
  const HPK = (...a) => year(flow(511.6, ...rows(...a)), 1381).freeCashFlow;
  assert.equal(Math.round(HPK(ADD).value / 1e5), -42, '0001437749-26-007770');
  assert.equal(Math.round(HPK('Changes in working capital associated with additions to oil and natural gas properties').value / 1e5), -42, 'the words of Magnolia, 0001698990-26-000005');
  assert.equal(HPK('Refund of crude oil and natural gas property additions').value, null);
  assert.equal(HPK(ADD, ':IncreaseDecreaseInAccountsPayable').value, null, 'the standard tag counts the other way round');
  // The row for the unpaid part does not tell in which direction the purchases run, wherever it stands.
  const [a, b, c] = rows(ADD), odd = ['own:X', 'Midstream project spending', -120];
  assert.deepEqual([[a, b, c, odd], [b, a, c, odd]].map((x) => year(flow(511.6, ...x), 1381).freeCashFlow.value), [null, null]);
});
