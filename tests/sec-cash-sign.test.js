'use strict';
// tests/sec-cash-sign.test.js: the proven sign of a free cash flow whose amount is unknown, and the purchases a name decides (W17 step s4e,
// method verdict of 2026-12-24, point 3). The rows are those of the named firms' annual reports, in millions.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { printedLines, investmentKind } = require('../lib/sec-printed-lines.js');
const { officialStatements } = require('../lib/sec-official-statements.js');
const { officialSnapshot } = require('../lib/official-snapshot.js');
const { provenCashSide, STAMP } = require('../lib/official-record.js');
const S = require('../src/scoring/score.js'), formulas = require('../src/scoring/formulas/index.js');

const KEY = '202512|12', G = (c) => (c.startsWith(':') ? 'us-gaap' + c : c), OCF = ':NetCashProvidedByUsedInOperatingActivities', PPE = ':PaymentsToAcquirePropertyPlantAndEquipment', FIRMS = ':PaymentsToAcquireBusinessesNetOfCashAcquired';
const statement = (ocf, rows, invested = -1) => [[':DepreciationDepletionAndAmortization', 'Depreciation and amortization', 5], [OCF, 'Net cash provided by operating activities', ocf], ...rows, [':NetCashProvidedByUsedInInvestingActivities', 'Net cash used in investing activities', invested], [':NetCashProvidedByUsedInFinancingActivities', 'Net cash used in financing activities', -1]];
/** The year 2025 of a firm with this cash flow statement, amounts in millions. */
function year(ocf, rows, { sic = 2834, tol = 5e5, edit } = {}) {
  const all = statement(ocf, rows), gaap = {}, f = (val) => ({ start: '2025-01-01', end: '2025-12-31', val, filed: '2026-02-20', accn: 'k25', form: '10-K' });
  for (const [c, , v] of all) if (c.startsWith(':')) (gaap[c.slice(1)] ||= { units: { USD: [] } }).units.USD = [f(/^:(Payments|Proceeds)/.test(c) ? Math.abs(v) * 1e6 : v * 1e6)];
  if (edit) edit(gaap, f);
  const o = officialStatements({ cik: 1, facts: { 'us-gaap': gaap } }, { asOf: '2026-12-19', sic, prints: { k25: [{ kind: 'cash', tol, rows: all.map(([c, label, v]) => ({ concept: G(c), label, values: { [KEY]: v * 1e6 } })) }] } });
  return o.years[0];
}
const short = (y) => { const s = y.freeCashFlowSign; return s ? [s.value, s.atLeast === null ? null : s.atLeast / 1e6, s.atMost / 1e6] : [y.freeCashFlow.value === null ? y.freeCashFlow.reason.replace('capex:', '') : y.freeCashFlow.value / 1e6]; };
const CAP = (v) => [PPE, 'Purchases of property and equipment', v], IPRD = (v) => ['x:R', 'Purchases of in-process research and development', v];

test('a pure payment bounds the purchases: both ends on one side of zero prove the sign', () => {
  assert.deepEqual(short(year(16813, [CAP(-7841), IPRD(-3008)])), [1, 5964, 8972], 'Eli Lilly 2025');
  assert.deepEqual(short(year(100, [CAP(-30), IPRD(-70)])), ['investment-row-cannot-be-split'], 'an end of zero proves nothing');
  assert.deepEqual(short(year(100, [CAP(-30), IPRD(-90)])), ['investment-row-cannot-be-split'], 'the span crosses zero');
  assert.deepEqual(short(year(100, [CAP(-130), IPRD(-90)])), [-1, -120, -30]);
  assert.deepEqual(short(year(100, [CAP(-100), IPRD(-90)])), ['investment-row-cannot-be-split'], 'an upper end of zero is no loss');
});
test('the rounding of the printed rows is no proof', () => {
  assert.deepEqual(short(year(100, [CAP(-30), IPRD(-69)])), ['investment-row-cannot-be-split'], 'one million left, three rows printed to the million');
  assert.deepEqual(short(year(100, [CAP(-30), IPRD(-68)])), [1, 2, 70]);
  assert.deepEqual(short(year(100, [CAP(-20), ['x:S', 'Purchases of software', -10], IPRD(-68)])), ['investment-row-cannot-be-split'], 'four rows');
  assert.deepEqual(short(year(100, [CAP(-101), IPRD(-9)])), ['investment-row-cannot-be-split']);
  assert.deepEqual(short(year(100, [CAP(-102), IPRD(-9)])), [-1, -11, -2]);
});
test('a row that sets receipts off can hide larger purchases: it never proves a positive sign, a negative upper end stands without it', () => {
  const NET = [['x:A', 'Acquisition of companies, net of cash acquired and divestitures, and purchases of intangible and other assets'], ['x:B', 'Escrow (funding) release associated with acquisitions'], ['x:C', 'Acquisitions of businesses and assets, net'], ['x:D', 'Asset acquisitions and other'],
    [':PaymentsForProceedsFromProductiveAssets', 'Asset acquisitions'], ['x:E', 'Deposits']];
  for (const [c, l] of NET) {
    assert.deepEqual(year(1000, [CAP(-100), [c, l, -5]]).freeCashFlowSign, undefined, l);
    assert.deepEqual(short(year(100, [CAP(-300), [c, l, -5]])), [-1, null, -200], l);
  }
  assert.equal(year(1000, [CAP(-100), ['x:F', 'Asset acquisitions', 5]]).freeCashFlowSign, undefined, 'a receipt under the name of a payment');
  assert.equal(year(1000, [CAP(-100), IPRD(-5), ['x:F', 'Asset acquisitions', 5]]).freeCashFlowSign, undefined);
});
test('no sign beside an amount, without a certain purchase, for vehicles for rent, or when print and filing differ', () => {
  const plain = year(100, [CAP(-30)]); assert.deepEqual([plain.freeCashFlow.value, plain.freeCashFlowSign], [70e6, undefined]);
  assert.equal(year(100, [IPRD(-30)]).freeCashFlowSign, undefined, 'no row says what was bought for certain');
  assert.equal(year(100, [CAP(-30), ['x:V', 'Investment in vehicles', -10], IPRD(-5)], { sic: 7510 }).freeCashFlowSign, undefined);
  assert.equal(year(100, [CAP(-30), ['x:V', 'Investment in vehicles', -10], ['x:E', 'Acquisition and development of real estate assets', -5]]).freeCashFlowSign, undefined);
  assert.equal(year(100, [CAP(-30), IPRD(-5)], { edit: (g, f) => { g.PaymentsToAcquirePropertyPlantAndEquipment.units.USD = [f(45e6)]; } }).freeCashFlowSign, undefined);
  assert.equal(year(100, [CAP(-30), [':PaymentsToAcquireInProcessResearchAndDevelopment', 'Purchases of in-process research and development', -5]], { edit: (g, f) => { g.PaymentsToAcquireInProcessResearchAndDevelopment.units.USD = [f(95e6)]; } }).freeCashFlowSign, undefined);
});
test('every kind of undecided payment counts into the lower end', () => {
  assert.deepEqual(short(year(500, [CAP(-100), ['x:L', 'Payments of initial direct lease costs', -20], IPRD(-30), ['x:N', 'Nuclear fuel expenditures', -40]])), [1, 310, 400]);
  assert.deepEqual(short(year(500, [CAP(-100), ['x:E', 'Acquisition and development of real estate assets', -60], IPRD(-30)])), [1, 310, 400], 'CBRE');
  assert.deepEqual(short(year(500, [CAP(-100), ['x:F', 'Purchases of rental equipment', -200], IPRD(-30)])), [1, 170, 200], 'a fleet is a certain purchase');
  assert.deepEqual(short(year(500, [CAP(-100), ['x:S', 'Purchases of software', -50], IPRD(-30)])), [1, 320, 350], 'software is a certain purchase');
});
test('intellectual property in a mixed row takes nothing from the printed purchases of plant (Intuitive Surgical)', () => {
  const y = year(3031, [CAP(-540), ['x:I', 'Acquisition of businesses, net of cash, and intellectual property and other investing activities', -40]]);
  assert.deepEqual([y.capex.value, y.freeCashFlow.value, y.freeCashFlowSign], [540e6, null, undefined]);
});

// The twelve months to the newest report (method decision of 2026-12-28, point 1): the year, and the nine months of this year and of the last one.
const PARTS = [['k25', '10-K', '2026-02-20', '2025-01-01', '2025-12-31', '202512|12'], ['q26', '10-Q', '2026-10-30', '2026-01-01', '2026-09-30', '202609|9'], ['q26', '10-Q', '2026-10-30', '2025-01-01', '2025-09-30', '202509|9']];
/** A firm with an annual report and a later quarterly one, amounts in millions; `more` adds filings. */
function firm12(full, now, before, { edit = () => {}, tol = 5e5 } = {}) {
  const gaap = {}, prints = {};
  const add = ([accn, form, filed, start, end, key], [ocf, rows, invested]) => {
    const printed = (prints[accn] ||= [{ kind: 'cash', tol, rows: [] }])[0].rows;
    for (const [c, label, v] of statement(ocf, rows, invested)) {
      if (v === null && c === OCF) continue;
      if (c.startsWith(':') && v !== null) (gaap[c.slice(1)] ||= { units: { USD: [] } }).units.USD.push({ start, end, val: (/^:(Payments|Proceeds)/.test(c) ? Math.abs(v) : v) * 1e6, filed, accn, form });
      const row = printed.find((r) => r.label === label) || printed[printed.push({ concept: G(c), label, values: {} }) - 1]; if (v !== null) row.values[key] = v * 1e6; // null: the row is printed, the column is blank
    }
  };
  [full, now, before].forEach((x, i) => x && add(PARTS[i], x)); edit(add, gaap);
  return officialStatements({ cik: 1, facts: { 'us-gaap': gaap } }, { asOf: '2026-12-19', sic: 2834, prints });
}
const sign12 = (...a) => { const s = firm12(...a).derived.freeCashFlowSign; return s ? [s.value, s.atLeast === null ? null : s.atLeast / 1e6, s.atMost / 1e6] : null; };
const MIXED = (v) => ['x:M', 'Acquisitions, net of cash acquired, and purchases of intangible and other assets', v];
test('the constructed counterexample proves nothing: a set-off row of 10 hides purchases of 110', () => {
  // Cash flow 100, plant 20, intangible assets 110 bought and sales of 100 set off: the free cash flow is -30, not at least 70.
  const y = year(100, [CAP(-20), MIXED(-10)]); assert.deepEqual([y.freeCashFlow.value, y.freeCashFlowSign], [null, undefined]);
  const net = ['x:N', 'Acquisition of intangible assets, net of proceeds from disposals', -10], twice = year(100, [CAP(-20), net, IPRD(-1)]); assert.deepEqual([twice.freeCashFlow.value, twice.freeCashFlowSign], [null, undefined], 'also where the name of the row reads as a purchase');
  assert.equal(sign12([100, [CAP(-20), MIXED(-10)]], [100, [CAP(-20), MIXED(-10)]], [50, [CAP(-10), MIXED(-5)]]), null);
  assert.equal(sign12([100, [CAP(-20), net, IPRD(-1)]], [100, [CAP(-20), net, IPRD(-1)]], [50, [CAP(-10), net, IPRD(-1)]]), null);
  assert.deepEqual(short(year(100, [CAP(-200), net, IPRD(-1)])), [-1, null, -110], 'what is paid at least is paid all the same');
});
test('twelve months: the year, the months since and the same months a year before, which enter with their opposite end', () => {
  assert.deepEqual(sign12([1000, [CAP(-100), IPRD(-200)]], [900, [CAP(-100), IPRD(-300)]], [700, [CAP(-50), IPRD(-150)]]), [1, 550, 1200]);
  // low = (300-100-150) + (200-100-60) - (320-100) = -130; with the ends of the subtracted months swapped it would be 50 + 40 - 60 = 30.
  assert.equal(sign12([300, [CAP(-100), IPRD(-150)]], [200, [CAP(-100), IPRD(-60)]], [320, [CAP(-100), IPRD(-160)]]), null);
  // top = (100-90) + (100-150) - (100-90-5) = -45; swapped it is -50 all the same, but with 60 undecided a year before it is +10 against -50.
  assert.deepEqual(sign12([100, [CAP(-90), IPRD(-5)]], [100, [CAP(-150), IPRD(-5)]], [100, [CAP(-90), IPRD(-5)]]), [-1, -60, -45]);
  assert.equal(sign12([100, [CAP(-90), IPRD(-5)]], [100, [CAP(-150), IPRD(-5)]], [100, [CAP(-90), IPRD(-60)]]), null);
});
test('a fiscal year never stands in for the twelve months', () => {
  const full = [1000, [CAP(-100), IPRD(-200)]], old = [700, [CAP(-50), IPRD(-150)]];
  const o = firm12(full, [400, [CAP(-900), IPRD(-300)]], old); assert.deepEqual([o.years[0].freeCashFlowSign.value, o.derived.freeCashFlowSign.value], [1, -1], 'the year is positive, the twelve months are not');
  // The newest report prints a profit, but its cash flow statement has no operating cash flow of the nine months.
  const income = { edit: (add, gaap) => { gaap.NetIncomeLoss = { units: { USD: [{ start: '2026-07-01', end: '2026-09-30', val: 5e7, filed: '2026-10-30', accn: 'q26', form: '10-Q' }] } }; } };
  for (const [now, before] of [[[null, [CAP(-100)]], old], [[400, [CAP(-100), MIXED(-5)]], old], [[400, [CAP(-100), IPRD(-5)]], null], [[400, [CAP(-100), IPRD(-5)]], [null, [CAP(-50)]]]]) { const x = firm12(full, now, before, income); assert.equal(x.quarters[0].end, '2026-09-30'); assert.deepEqual([x.years[0].freeCashFlowSign.value, x.derived.freeCashFlowSign], [1, undefined]); }
  assert.equal(firm12([1000, [CAP(-100)]], [900, [CAP(-100), IPRD(-20)]], [700, [CAP(-50)]]).derived.freeCashFlowSign, undefined, 'the amount of the year is known, and the group follows it');
  const only = firm12(full); assert.deepEqual([only.derived.freeCashFlowSign.value, only.derived.freeCashFlowSign.end], [1, '2025-12-31'], 'the year is the newest report');
  assert.deepEqual(firm12(full, [900, [CAP(-100), IPRD(-300)]], old).derived.freeCashFlowSign.parts.map((p) => p.end), ['2025-12-31', '2026-09-30', '2025-09-30']);
});
test('Alphabet: the collected row turns 19,747 into -14,523 million, so no sign is proven', () => {
  const o = [[164713, [CAP(-91447), MIXED(-1592)]], [127149, [CAP(-131953), MIXED(-34103)]], [112311, [CAP(-63596), MIXED(-1425)]]];
  assert.equal(sign12(...o), null);
  const pure = o.map(([c, [p, [, , v]]]) => [c, [p, IPRD(v)]]); assert.deepEqual(sign12(...pure), null, 'also as a pure payment the span crosses zero');
});
test('twelve months: receipts, missing plant rows, rounding and older versions prove nothing', () => {
  const three = (rows, edit) => sign12([1000, rows], [900, rows], [700, rows], { edit });
  assert.deepEqual(three([CAP(-100), IPRD(-20)]), [1, 1060, 1120]);
  assert.equal(three([CAP(-100), ['x:F', 'Asset acquisitions', 5]]), null, 'a net receipt under the name of a payment');
  assert.equal(three([['x:S', 'Purchases of software', -100], IPRD(-20)]), null, 'no row for plant');
  assert.equal(three([[PPE, 'Purchases of property and equipment, net of disposals', -100], IPRD(-20)]), null, 'sales set off in the row for plant');
  assert.equal(three([[PPE, 'Purchases of property and equipment and other', -100], IPRD(-20)]), null);
  assert.deepEqual(sign12([-50, []], [-20, []], [-30, []]), [-1, null, -40], 'investments only reduce it: cash used in operations proves the loss');
  assert.equal(sign12([-50, []], [100, []], [-30, []]), null, 'a year of cash used does not prove it for the twelve months');
  // Half a million for each of the eight printed rows behind the lower end: four are not proven, five are.
  const near0 = (before) => sign12([100, [CAP(-50), IPRD(-20)]], [100, [CAP(-50), IPRD(-20)]], [before, [CAP(-50), IPRD(-20)]]); assert.deepEqual([near0(106), near0(105)], [null, [1, 5, 65]]);
  // A later filing gives the months of the last year otherwise than the filing of that year: the year still holds the old version.
  const was = (add) => add(['q25', '10-Q', '2025-10-30', '2025-01-01', '2025-09-30', '202509|9'], [650, [CAP(-100), IPRD(-20)]]); assert.equal(three([CAP(-100), IPRD(-20)], was), null);
  const same = (add) => add(['q25', '10-Q', '2025-10-30', '2025-01-01', '2025-09-30', '202509|9'], [700, [CAP(-100), IPRD(-20)]]); assert.deepEqual(three([CAP(-100), IPRD(-20)], same), [1, 1060, 1120]);
  // A correction of the older report that came after the newest one prints a row the newest one lacks: the months of last year would come from two filings.
  const later = (add, gaap) => { add(['q25a', '10-Q/A', '2026-11-20', '2025-01-01', '2025-09-30', '202509|9'], [700, [CAP(-100), IPRD(-20)]]); gaap.NetIncomeLoss = { units: { USD: [{ start: '2025-01-01', end: '2025-09-30', val: 5e7, filed: '2026-11-20', accn: 'q25a', form: '10-Q/A' }] } }; };
  assert.equal(sign12([1000, [CAP(-100), IPRD(-20)]], [900, [CAP(-100), IPRD(-20)]], [700, [CAP(-100)]], { edit: later }), null);
});

// Three of the nine firms the rule of 2026-12-28 took the rank from, with the amounts as printed: the rule was wider than the decision for Jazz and Harmony.
const ROW = (label, v, concept = 'x:' + label.replace(/\W/g, '')) => [concept, label, v], LAST_AUTUMN = ['q25', '10-Q', '2025-10-30', '2025-01-01', '2025-09-30', '202509|9'];
test('Jazz: a payment that relates to a sale sets nothing off, and a coarser print of the same months is no other version', () => {
  const IP = (v) => [':PaymentsToAcquireIntangibleAssets', 'Acquisition of intangible assets', v], VOUCHER = 'Payments related to sale of priority review voucher';
  const jazz = ({ label = VOUCHER, ocf = 993.255, plant = -42.023 } = {}) => { const v = (x) => ROW(label, x, ':PaymentsToAcquireOtherProductiveAssets');
    return sign12([1355.773, [CAP(-58.752), IP(-108.5), IPRD(-42.5)]], [1330, [CAP(-54), IP(0), IPRD(-77), v(-77.2)]], [993.3, [CAP(-42), IP(-55), IPRD(-42.5), v(0)]], { tol: 5e4, edit: (add) => add(LAST_AUTUMN, [ocf, [CAP(plant), IP(-55), IPRD(-42.5)]]) })?.map((x) => +x.toFixed(3)) ?? null; };
  assert.deepEqual(jazz(), [1, 1371.521, 1610.721], 'the voucher payment counts in full');
  for (const label of ['Payments related to vouchers, net of sales of vouchers', 'Payments for and sales of priority review vouchers', 'Payments related to sale of priority review voucher, net of proceeds']) assert.equal(jazz({ label }), null, label);
  assert.equal(jazz({ plant: -42.2 }), null, 'the two prints of the plant row lie further apart than their rounding');
  assert.equal(jazz({ ocf: 992.9 }), null, 'or those of the operating cash flow');
});
test('Boston Scientific: a row that a later report splits into payments and receipts was net in the year', () => {
  const TECH = (v) => ROW('Payments for investments and acquisitions of certain technologies', v), SOLD = ROW('Proceeds from sale of investments and dispositions of certain technologies', 60);
  assert.equal(sign12([4534, [CAP(-876), TECH(-254)]], [2870, [CAP(-552), TECH(-1801)]], [3170, [CAP(-525), TECH(-240), SOLD]], { edit: (add) => add(LAST_AUTUMN, [3170, [CAP(-525), TECH(-180)]]) }), null, '240 paid less 60 received stood as 180 in the report of that year');
  // Before the later report came, only the firm's own tag told that the row was net.
  for (const [tag, want] of [['own:PaymentsForCertainTechnologies', [1, 3347, 3928]], ['own:ProceedsFromPaymentsForCertainTechnologies', null], ['bsx:PaymentForProceedsFromCertainTechnologies', null]]) {
    const at = (v) => [tag, 'Payments for investments and acquisitions of certain technologies', v]; assert.deepEqual(sign12([4534, [CAP(-876), at(-254)]], [2300, [CAP(-500), at(-200)]], [2000, [CAP(-343), at(-127)]]), want, tag);
  }
});
test('Harmony: a printed row for plant without an amount is nothing paid only where the section adds up without it', () => {
  const UP = (v) => ROW('Payment of upfront fee related to license agreements', v), MILE = (v) => ROW('Payment of milestones', v), BONDS = (v) => ROW('Purchase of investment securities', v, ':PaymentsToAcquireInvestments'), SOLD = (v) => ROW('Proceeds from maturities and sales of investment securities', v, ':ProceedsFromSaleMaturityAndCollectionsOfInvestments');
  const harmony = (total, plant = CAP(-0.203), more = []) => sign12([348.199, [CAP(-0.31), UP(-15), MILE(-19.25)]], [196.885, [BONDS(-369.946), SOLD(94.474), ...(plant ? [plant.with(2, null)] : []), UP(-32), ...more], total], [222.048, [BONDS(-67.313), SOLD(60.5), ...(plant ? [plant] : []), UP(-15)], -22.016], { tol: 500 })?.map((x) => +x.toFixed(3)) ?? null;
  assert.deepEqual(harmony(-307.472), [1, 271.679, 290.929]);
  const later = (v) => firm12([900, [CAP(-10), UP(-5), MILE(-5)]], [500, [CAP(null), UP(-20)], -20], [400, [CAP(v), UP(-30)]]).derived.freeCashFlowSign;
  assert.deepEqual([later(-1).atLeast / 1e6, later(-1).atMost / 1e6, later(-1).filed], [991, 996, '2026-10-30']);
  assert.equal(later(null), undefined, 'a row blank in every column can carry amounts for parts of the firm only');
  assert.equal(harmony(-347.472), null, '40 of the section stand in no printed row');
  assert.deepEqual([harmony(null), harmony(null, CAP(-0.203), [ROW('Proceeds from sale of bonds', 307.472)])], [null, null], 'without its total the section proves nothing, also where its rows cancel out');
  assert.equal(harmony(-307.472, null), null, 'no row for plant on the statement at all');
  assert.equal(harmony(-307.472, ROW('Purchase of property and equipment, net of disposals', -0.203, PPE)), null, 'a row that sets receipts off is empty also where both cancel out');
  assert.equal(harmony(-307.872, CAP(-0.203), [ROW('Other', -0.4)]), null, 'the plant can stand in the remainder');
  assert.equal(harmony(-307.072, CAP(-0.203), [ROW('Widget programme', 0.4)]), null, 'or in a row nobody can place');
  assert.equal(harmony(-302.972, CAP(-0.203), [ROW('Proceeds from Sale of Property, Plant, and Equipment', 4.5, ':ProceedsFromSaleOfPropertyPlantAndEquipment')]), null, 'or in a net row that is a receipt this time (Franklin)');
  const water = [{ kind: 'cash', tol: 500, rows: statement(300, [ROW('Additions to utility plant:', null, ':PaymentsToAcquireProductiveAssetsAbstract'), ROW('Company-funded', -304.091, 'hto:PaymentsToAcquireWaterSystemsUsingCompanyFunds'), UP(-5)], -309.091).map(([c, label, v]) => ({ concept: G(c), label, values: { [KEY]: v === null ? null : v * 1e6 } })) }];
  assert.notEqual(printedLines(water)('capex', KEY).reason, 'nothing-paid-for-plant', 'a heading is no row for plant (H2O America)');
  const houses = year(1000, [['x:S', 'Purchases of software', -10], ROW('Acquisitions of real estate', -50)]); assert.deepEqual([houses.capex.reason, houses.freeCashFlowSign], ['only-aircraft-rental-or-real-estate-purchases-on-statement', undefined], 'no undecided row is no proof that all purchases are known');
});

const kind = (label, concept = 'x:X') => investmentKind({ concept: G(concept), label });
test('an investment in software or intangible assets is a purchase of them', () => {
  for (const l of ['Investment in software', 'Investments in developed software', 'Investments in internally developed software', 'Investments in capitalized software', 'Investment in software development costs', 'Investment in website development and internal-use software', 'Investments in intangible assets', 'Investments in intangible assets and licenses']) assert.equal(kind(l), 'intangible', l);
  assert.equal(kind('Investment in capitalized software, leasehold improvements and EDP equipment'), 'plant');
  assert.notEqual(kind('Investment in software companies'), 'intangible'); assert.equal(kind('Investments in intangible assets and equity securities'), 'mixed');
});
test("a firm's own tag that names a purchase keeps the amount open where the label does not (Wendy's 2025)", () => {
  const FUND = 'own:PaymentsToAcquireProductiveAssetsFranchiseDevelopmentFund';
  assert.deepEqual([kind('Franchise development fund', FUND), kind('Franchise development fund'), kind('Investment in properties', 'own:PaymentsForCapitalImprovementsAndDevelopmentsOfRealEstate')], ['unknown', null, 'unknown']);
  assert.deepEqual([kind('Acquisition of VectivBio Holding AG, net of cash acquired', 'own:PaymentsToAcquireProductiveAssetsNetOfCashAcquired'), kind('Purchase of crypto assets held', 'own:PaymentsToAcquireIndefiniteLivedIntangibleCryptoAssets')], [null, null]);
  const SAND = 'own:PaymentsToAcquireIntangibleAssetsSandLogistics'; assert.deepEqual([kind('Sale of equity securities', SAND), kind('Sand logistics', SAND)], [null, 'unknown'], 'Liberty Energy');
  assert.equal(year(610, [CAP(-595), [SAND, 'Sale of equity securities', 151]]).freeCashFlow.value, 15e6);
  const y = year(345, [CAP(-102), [FUND, 'Franchise development fund', 38]]); assert.deepEqual([y.freeCashFlow.value, y.freeCashFlowSign], [null, undefined], 'printed as a receipt although it is paid');
});
test('purchases and sales of securities in one row are no purchase of plant (Pfizer)', () => {
  assert.equal(kind('Net (purchases of)/proceeds from redemptions/sales of short-term investments with original maturities of three months or less'), null);
  assert.equal(kind('Purchases and originations of notes receivable, net of proceeds from repayments'), null);
  for (const l of ['(Purchases of) proceeds from investments and other', 'Purchases of property and equipment and proceeds from sale property and equipment', 'Purchases of investments and other assets, net of proceeds', 'Purchases of securities and software, net of proceeds', 'Purchases of securities and equipment, net of proceeds', 'Purchases of widgets, net of proceeds']) assert.equal(kind(l), 'mixed', l);
});
test('"Acquisitions" and no more, filed as the purchase of businesses, is a takeover; other names, tags and trades stay open', () => {
  const at = (label, concept = FIRMS, sic = 7841) => { const y = year(1000, [CAP(-100), [concept, label, -50]], { sic }); return y.freeCashFlow.value === null ? y.freeCashFlow.reason : y.freeCashFlow.value / 1e6; }, OPEN = 'capex:investment-row-cannot-be-split';
  for (const l of ['Acquisitions', 'Cash paid for acquisitions', 'Net cash paid for acquisitions', 'Payment for acquisitions', 'Cash used in acquisitions', 'Net cash invested in acquisition', 'Consideration paid for acquisitions']) assert.equal(at(l), 900, l);
  assert.deepEqual([at('Asset acquisitions'), at('Acquisitions, including in-process research and development'), at('Deposits on acquisitions'), at('Acquisitions', 'x:A'), at('Acquisitions', ':PaymentsToAcquireOtherProductiveAssets')], Array(5).fill(OPEN));
  assert.deepEqual([at('Acquisitions', FIRMS, 1311), at('Acquisitions', FIRMS, 6798), at('Acquisitions', FIRMS, 1500), at('Acquisitions', FIRMS, 6800), at('Acquisitions', FIRMS, 999), at('Acquisitions', FIRMS, 6499)], [OPEN, OPEN, 900, 900, 900, 900], 'fields of a driller, buildings of a landlord');
});
test('the reader names no bounds where the purchases are known', () => {
  const read = printedLines([{ kind: 'cash', tol: 0.5, rows: statement(100, [CAP(-30)]).map(([c, label, v]) => ({ concept: G(c), label, values: { [KEY]: v } })) }]);
  assert.deepEqual([read('certainPurchases', KEY).reason, read('undecidedPurchases', KEY).reason], ['no-undecided-row', 'no-undecided-row']);
});

const load = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'official-snapshot', name + '.json'), 'utf8'));
/** A real store record whose newest free cash flow is unknown. */
function firm(sign, edit = () => {}) {
  const s = load('statements').air, y = s.years[0], c = s.quarters[0].operatingCashFlow, cash = 200e6;
  y.freeCashFlow = { value: null, reason: 'capex:investment-row-cannot-be-split' }; s.derived.margins.freeCashFlow = { value: null, reason: 'x' };
  if (sign) s.derived.freeCashFlowSign = { value: 1, atMost: cash * 0.8, atLeast: cash * 0.5, cash, start: '2025-09-01', end: c.end, unit: c.unit, accn: c.accn, form: c.form, filed: c.filed, concept: 'A - B', derivation: 'sign-only', ...sign };
  y.freeCashFlowSign = { ...s.derived.freeCashFlowSign, value: 1, start: y.operatingCashFlow.start, end: y.end }; // the sign of the year alone is never read
  edit(y, s); return officialSnapshot(load('raw').AIR, { statements: s });
}
const software = formulas['software-comm-services'];
test('the loader takes the sign and neither of its ends, and the scoring takes the group from it and nothing else', () => {
  const none = firm(null), up = firm({}), down = firm({ value: -1, atMost: -5, atLeast: null });
  assert.equal(none.snapshot.freeCashFlowSign, undefined); assert.ok(!Object.keys(none.empty).some((k) => k.startsWith('freeCashFlowSign')));
  assert.deepEqual([up.snapshot.freeCashFlowSign.value, down.snapshot.freeCashFlowSign.value, Object.keys(up.snapshot.freeCashFlowSign)], [1, -1, ['value', 'end']]);
  assert.ok(up.sources['freeCashFlowSign.value'].accns.length && up.sources['freeCashFlowSign.end']);
  assert.deepEqual([none, up, down].map((x) => S.trackOf(x.snapshot, software)), ['undecided', 'profitable', 'unprofitable']);
  const { freeCashFlowSign, ...rest } = up.snapshot; assert.deepEqual(rest, none.snapshot, 'nothing else changes');
  const axes = (x, t) => ['ruleOfX', 'fcfMargin', 'revGrowthLevel', 'marginLevel'].map((k) => S.rawAxisValue(x.snapshot, k, software, t, null, null)); assert.deepEqual(axes(up, 'profitable'), axes(none, 'profitable'));
});
test('the loader refuses a sign that does not follow from its ends or belongs to nothing', () => {
  const why = (...a) => { const r = firm(...a); assert.equal(r.snapshot.freeCashFlowSign, undefined); assert.equal(r.empty['freeCashFlowSign.end'], r.empty['freeCashFlowSign.value']); return r.empty['freeCashFlowSign.value']; }, BAD = 'refused:sign-does-not-follow-from-its-ends';
  for (const s of [{ value: -1 }, { atLeast: null }, { atLeast: 0 }, { atLeast: 9e12, atMost: 8e12 }, { atMost: 9e12 }, { atMost: null }, { value: 2 }, { value: -1, atMost: 0 }, { atLeast: 90e6, atMost: 1 }]) assert.equal(why(s), BAD, JSON.stringify(s));
  assert.equal(why({ accn: null }), 'refused:label-incomplete:accn'); assert.equal(why({ end: '2024-05-31' }), 'refused:period-differs-from-its-row');
  assert.equal(why({}, (y) => { y.operatingCashFlow = { value: null, reason: 'x' }; }), 'operating-cash-flow-is-empty');
  const known = load('statements').air.years[0].freeCashFlow; assert.equal(why({}, (y) => { y.freeCashFlow = known; }), 'free-cash-flow-is-known');
});
test('a figure of the newest year goes before the sign, and a record of today must not carry one', () => {
  const s = firm({ value: -1, atMost: -5, atLeast: null }).snapshot, at = (edit) => { const c = structuredClone(s); edit(c); return S.trackOf(c, software); };
  assert.equal(at((c) => { c.annual.annualFCF[0] = { value: 3 }; c.meta.statementPeriods.annualFCF[0] = c.meta.statementPeriods.annualOCF[0]; }), 'profitable');
  assert.equal(at((c) => { c.annual.annualOCF[0] = { value: -3 }; c.freeCashFlowSign.value = 1; }), 'profitable', 'the operating cash flow of a year is not that of the twelve months');
  assert.equal(at((c) => { c.annual.annualOCF[0] = { value: -3 }; delete c.freeCashFlowSign; }), 'undecided');
  assert.deepEqual([provenCashSide(s), provenCashSide({}), provenCashSide(null), provenCashSide({ officialRecord: STAMP, freeCashFlowSign: { value: 0 } })], ['unprofitable', null, null, null]);
  assert.throws(() => provenCashSide({ meta: { ticker: 'T' }, freeCashFlowSign: { value: 1 } }), /without the stamp/);
});
test('the rule for missing margins: a proven negative sign is settled and gets no stand-in, a positive one stays a gap', () => {
  const { marginState, axisInput } = require('../lib/margin-gap.js'), up = firm({}).snapshot, down = firm({ value: -1, atMost: -5, atLeast: null }).snapshot, none = firm(null).snapshot;
  assert.deepEqual([up, down, none].map((s) => marginState(s).kind), ['gap', 'negative', 'gap']);
  const loss = (s) => { const c = structuredClone(s); c.annual.annualOCF[0] = { value: -3 }; return c; }; assert.deepEqual([up, down, none].map((s) => marginState(loss(s)).kind), ['gap', 'negative', 'gap'], 'as the group: the year does not decide');
  assert.deepEqual(marginState(up), marginState(none), 'a positive sign says nothing about the margin');
  assert.deepEqual(axisInput(down, 40, 40), { raw: 40, growth: 40, settled: true, note: null }); assert.equal(axisInput(up, 40, 40).raw, null);
  const known = structuredClone(down); known.annual.annualFCF[0] = { value: 7 }; known.meta.statementPeriods.annualFCF[0] = known.meta.statementPeriods.annualOCF[0]; assert.notEqual(marginState(known).kind, 'negative', 'a known amount goes before the sign');
});
