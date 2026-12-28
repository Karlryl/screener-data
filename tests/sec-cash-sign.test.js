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
function year(ocf, rows, { sic = 2834, tol = 5e5, edit, readings } = {}) {
  const all = statement(ocf, rows), gaap = {}, f = (val) => ({ start: '2025-01-01', end: '2025-12-31', val, filed: '2026-02-20', accn: 'k25', form: '10-K' });
  for (const [c, , v] of all) if (c.startsWith(':')) (gaap[c.slice(1)] ||= { units: { USD: [] } }).units.USD = [f(/^:(Payments|Proceeds)/.test(c) ? Math.abs(v) * 1e6 : v * 1e6)];
  if (edit) edit(gaap, f);
  const o = officialStatements({ cik: 1, facts: { 'us-gaap': gaap } }, { asOf: '2026-12-19', sic, readings, prints: { k25: [{ kind: 'cash', tol, rows: all.map(([c, label, v]) => ({ concept: G(c), label, values: { [KEY]: v * 1e6 } })) }] } });
  return o.years[0];
}
const short = (y) => { const s = y.freeCashFlowSign; return s ? [s.value, s.atLeast === null ? null : s.atLeast / 1e6, s.atMost / 1e6] : [y.freeCashFlow.value === null ? y.freeCashFlow.reason.replace('capex:', '') : y.freeCashFlow.value / 1e6]; };
const CAP = (v) => [PPE, 'Purchases of property and equipment', v], IPRD = (v) => ['x:R', 'Purchases of in-process research and development', v],
  FUEL = (v, label = 'Nuclear fuel expenditures') => ['x:N', label, v], OPEN = 'investment-row-not-understood'; // a pure payment whose content the reader does not know

test('a pure payment bounds the purchases: both ends on one side of zero prove the sign', () => {
  assert.deepEqual(short(year(16813, [CAP(-7841), FUEL(-3008)])), [1, 5964, 8972]);
  assert.deepEqual(short(year(100, [CAP(-30), FUEL(-70)])), [OPEN], 'an end of zero proves nothing');
  assert.deepEqual(short(year(100, [CAP(-30), FUEL(-90)])), [OPEN], 'the span crosses zero');
  assert.deepEqual(short(year(100, [CAP(-130), FUEL(-90)])), [-1, -120, -30]);
  assert.deepEqual(short(year(100, [CAP(-100), FUEL(-90)])), [OPEN], 'an upper end of zero is no loss');
});
test('the rounding of the printed rows is no proof', () => {
  assert.deepEqual(short(year(100, [CAP(-30), FUEL(-69)])), [OPEN], 'one million left, three rows printed to the million');
  assert.deepEqual(short(year(100, [CAP(-30), FUEL(-68)])), [1, 2, 70]);
  assert.deepEqual(short(year(100, [CAP(-20), ['x:S', 'Purchases of software', -10], FUEL(-68)])), [OPEN], 'four rows');
  assert.deepEqual(short(year(100, [CAP(-101), FUEL(-9)])), [OPEN]);
  assert.deepEqual(short(year(100, [CAP(-102), FUEL(-9)])), [-1, -11, -2]);
});
test('a row that sets receipts off can hide larger purchases: it never proves a positive sign, a negative upper end stands without it', () => {
  const NET = [['x:A', 'Acquisition of companies, net of cash acquired and divestitures, and purchases of intangible and other assets'], ['x:B', 'Escrow (funding) release associated with acquisitions'], ['x:C', 'Acquisitions of businesses and assets, net'], ['x:D', 'Asset acquisitions and other'],
    [':PaymentsForProceedsFromProductiveAssets', 'Asset acquisitions'], ['x:E', 'Deposits']];
  for (const [c, l] of NET) {
    assert.deepEqual(year(1000, [CAP(-100), [c, l, -5]]).freeCashFlowSign, undefined, l);
    assert.deepEqual(short(year(100, [CAP(-300), [c, l, -5]])), [-1, null, -200], l);
  }
  assert.equal(year(1000, [CAP(-100), ['x:F', 'Asset acquisitions', 5]]).freeCashFlowSign, undefined, 'a receipt under the name of a payment');
  assert.equal(year(1000, [CAP(-100), FUEL(-5), ['x:F', 'Asset acquisitions', 5]]).freeCashFlowSign, undefined);
});
test('no sign beside an amount, without a certain purchase, for vehicles for rent, or when print and filing differ', () => {
  const plain = year(100, [CAP(-30)]); assert.deepEqual([plain.freeCashFlow.value, plain.freeCashFlowSign], [70e6, undefined]);
  assert.equal(year(100, [FUEL(-30)]).freeCashFlowSign, undefined, 'no row says what was bought for certain');
  assert.equal(year(100, [CAP(-30), ['x:V', 'Investment in vehicles', -10], FUEL(-5)], { sic: 7510 }).freeCashFlowSign, undefined);
  assert.equal(year(100, [CAP(-30), ['x:V', 'Investment in vehicles', -10], ['x:E', 'Payments of initial direct lease costs', -5]]).freeCashFlowSign, undefined);
  assert.equal(year(100, [CAP(-30), FUEL(-5)], { edit: (g, f) => { g.PaymentsToAcquirePropertyPlantAndEquipment.units.USD = [f(45e6)]; } }).freeCashFlowSign, undefined);
  assert.equal(year(100, [CAP(-30), [':PaymentsToAcquireOtherProductiveAssets', 'Nuclear fuel expenditures', -5]], { edit: (g, f) => { g.PaymentsToAcquireOtherProductiveAssets.units.USD = [f(95e6)]; } }).freeCashFlowSign, undefined);
});
test('every kind of undecided payment counts into the lower end', () => {
  assert.deepEqual(short(year(500, [CAP(-100), ['x:L', 'Payments of initial direct lease costs', -20], ['x:M', 'Purchases of businesses and intangible assets', -30], ['x:N', 'Nuclear fuel expenditures', -40]])), [1, 310, 400]);
  assert.deepEqual(short(year(500, [CAP(-100), ['x:E', 'Acquisition and development of real estate assets', -60], FUEL(-30)])), [1, 310, 340], 'land, buildings and the work on them are certain purchases (CBRE)');
  assert.deepEqual(short(year(500, [CAP(-100), ['x:F', 'Purchases of rental equipment', -200], FUEL(-30)])), [1, 170, 200], 'a fleet is a certain purchase');
  assert.deepEqual(short(year(500, [CAP(-100), ['x:S', 'Purchases of software', -50], FUEL(-30)])), [1, 320, 350], 'software is a certain purchase');
});
test('intellectual property in a mixed row takes nothing from the printed purchases of plant (Intuitive Surgical)', () => {
  const y = year(3031, [CAP(-540), ['x:I', 'Acquisition of businesses, net of cash, and intellectual property and other investing activities', -40]]);
  assert.deepEqual([y.capex.value, y.freeCashFlow.value, y.freeCashFlowSign], [540e6, null, undefined]);
});

// The twelve months to the newest report (method decision of 2026-12-28, point 1): the year, and the nine months of this year and of the last one.
const PARTS = [['k25', '10-K', '2026-02-20', '2025-01-01', '2025-12-31', '202512|12'], ['q26', '10-Q', '2026-10-30', '2026-01-01', '2026-09-30', '202609|9'], ['q26', '10-Q', '2026-10-30', '2025-01-01', '2025-09-30', '202509|9']];
/** A firm with an annual report and a later quarterly one, amounts in millions; `more` adds filings. */
function firm12(full, now, before, { edit = () => {}, tol = 5e5, readings } = {}) {
  const gaap = {}, prints = {};
  const add = ([accn, form, filed, start, end, key], [ocf, rows, invested]) => {
    const printed = (prints[accn] ||= [{ kind: 'cash', tol, rows: [] }])[0].rows;
    for (const [c, label, v] of statement(ocf, rows, invested)) {
      if (v === null && c === OCF) continue;
      if (c.startsWith(':') && v !== null) (gaap[c.slice(1)] ||= { units: { USD: [] } }).units.USD.push({ start, end, val: (/^:(Payments|Proceeds)/.test(c) ? Math.abs(v) : v) * 1e6, filed, accn, form });
      let row = printed.find((r) => r.label === label);
      if (!row) { const total = printed.findIndex((r) => /InvestingActivities$/.test(r.concept)); printed.splice(total < 0 || /NetCash/.test(c) ? printed.length : total, 0, row = { concept: G(c), label, values: {} }); } // a row of one column only stands in the section too
      if (v !== null) row.values[key] = v * 1e6; // null: the row is printed, the column is blank
    }
  };
  [full, now, before].forEach((x, i) => x && add(PARTS[i], x)); edit(add, gaap);
  return officialStatements({ cik: 1, facts: { 'us-gaap': gaap } }, { asOf: '2026-12-19', sic: 2834, prints, readings });
}
const sign12 = (...a) => { const s = firm12(...a).derived.freeCashFlowSign; return s ? [s.value, s.atLeast === null ? null : s.atLeast / 1e6, s.atMost / 1e6] : null; };
const MIXED = (v) => ['x:M', 'Acquisitions, net of cash acquired, and purchases of intangible and other assets', v];
test('the constructed counterexample proves nothing: a set-off row of 10 hides purchases of 110', () => {
  // Cash flow 100, plant 20, intangible assets 110 bought and sales of 100 set off: the free cash flow is -30, not at least 70.
  const y = year(100, [CAP(-20), MIXED(-10)]); assert.deepEqual([y.freeCashFlow.value, y.freeCashFlowSign], [null, undefined]);
  const net = ['x:N', 'Acquisition of intangible assets, net of proceeds from disposals', -10], twice = year(100, [CAP(-20), net, FUEL(-1)]); assert.deepEqual([twice.freeCashFlow.value, twice.freeCashFlowSign], [null, undefined], 'also where the name of the row reads as a purchase');
  assert.equal(sign12([100, [CAP(-20), MIXED(-10)]], [100, [CAP(-20), MIXED(-10)]], [50, [CAP(-10), MIXED(-5)]]), null);
  assert.equal(sign12([100, [CAP(-20), net, FUEL(-1)]], [100, [CAP(-20), net, FUEL(-1)]], [50, [CAP(-10), net, FUEL(-1)]]), null);
  assert.deepEqual(short(year(100, [CAP(-200), net, FUEL(-1)])), [-1, null, -110], 'what is paid at least is paid all the same');
});
test('twelve months: the year, the months since and the same months a year before, which enter with their opposite end', () => {
  const OTHER = (v) => FUEL(v, 'Purchases of nuclear fuel'); // another row than in the year, so nothing cancels out
  assert.deepEqual(sign12([1000, [CAP(-100), FUEL(-200)]], [900, [CAP(-100), FUEL(-300)]], [700, [CAP(-50), OTHER(-150)]]), [1, 550, 1200]);
  assert.deepEqual(sign12([1000, [CAP(-100), FUEL(-200)]], [900, [CAP(-100), FUEL(-300)]], [700, [CAP(-50), FUEL(-150)]]), [1, 700, 1050], 'the same row');
  // low = (300-100-150) + (200-100-60) - (320-100) = -130; with the ends of the subtracted months swapped it would be 50 + 40 - 60 = 30.
  assert.equal(sign12([300, [CAP(-100), FUEL(-150)]], [200, [CAP(-100), FUEL(-60)]], [320, [CAP(-100), OTHER(-160)]]), null);
  // top = (100-90) + (100-150) - (100-90-5) = -45; swapped it is -50 all the same, but with 60 undecided a year before it is +10 against -50.
  assert.deepEqual(sign12([100, [CAP(-90), FUEL(-5)]], [100, [CAP(-150), FUEL(-5)]], [100, [CAP(-90), OTHER(-5)]]), [-1, -60, -45]);
  assert.equal(sign12([100, [CAP(-90), FUEL(-5)]], [100, [CAP(-150), FUEL(-5)]], [100, [CAP(-90), OTHER(-60)]]), null);
});
test('a fiscal year never stands in for the twelve months', () => {
  const full = [1000, [CAP(-100), FUEL(-200)]], old = [700, [CAP(-50), FUEL(-150)]];
  const o = firm12(full, [400, [CAP(-900), FUEL(-300)]], old); assert.deepEqual([o.years[0].freeCashFlowSign.value, o.derived.freeCashFlowSign.value], [1, -1], 'the year is positive, the twelve months are not');
  // The newest report prints a profit, but its cash flow statement has no operating cash flow of the nine months.
  const income = { edit: (add, gaap) => { gaap.NetIncomeLoss = { units: { USD: [{ start: '2026-07-01', end: '2026-09-30', val: 5e7, filed: '2026-10-30', accn: 'q26', form: '10-Q' }] } }; } };
  for (const [now, before] of [[[null, [CAP(-100)]], old], [[400, [CAP(-100), MIXED(-5)]], old], [[400, [CAP(-100), FUEL(-5)]], null], [[400, [CAP(-100), FUEL(-5)]], [null, [CAP(-50)]]]]) { const x = firm12(full, now, before, income); assert.equal(x.quarters[0].end, '2026-09-30'); assert.deepEqual([x.years[0].freeCashFlowSign.value, x.derived.freeCashFlowSign], [1, undefined]); }
  const late = firm12([1000, [CAP(-100)]], [400, [CAP(-900), FUEL(-20)]], [700, [CAP(-50)]]); assert.deepEqual([late.years[0].freeCashFlow.value, late.derived.freeCashFlowSign.value], [900e6, -1], 'also where the amount of the year is known');
  assert.equal(firm12([1000, [CAP(-100)]], [400, [CAP(-100), MIXED(-5)]], [700, [CAP(-50)]]).derived.freeCashFlowSign, undefined, 'and where the twelve months stay open');
  const only = firm12(full); assert.deepEqual([only.derived.freeCashFlowSign.value, only.derived.freeCashFlowSign.end], [1, '2025-12-31'], 'the year is the newest report');
  assert.deepEqual(firm12(full, [900, [CAP(-100), FUEL(-300)]], old).derived.freeCashFlowSign.parts.map((p) => p.end), ['2025-12-31', '2026-09-30', '2025-09-30']);
});
// Decision of 2026-12-28, second round, point 2: the newest twelve months decide the group, also beside a full amount of the year. Amounts as printed, in millions.
test('Arcutis and Mirum: the year and the twelve months to September 2026 lie on opposite sides of zero', () => {
  const MILE = (v) => ROW('Milestone payment for intangible asset', v, ':PaymentsToAcquireIntangibleAssets'), ADDED = (v) => ROW('Payments made for additions to intangible assets', v, ':PaymentsToAcquireIntangibleAssets');
  const arqt = firm12([-5.625, [CAP(-0.686), MILE(-10)]], [33.776, [MILE(0), CAP(-0.255)]], [-31.81, [MILE(-10), CAP(-0.686)]], { tol: 500 }), mirm = firm12([55.827, [CAP(-0.954), ADDED(0)]], [-277.326, [CAP(-1.992), ADDED(-35)]], [49.76, [CAP(-0.354), ADDED(0)]], { tol: 500 });
  const both = (o) => [o.years[0].freeCashFlow.value, o.derived.freeCashFlowSign.atMost, o.derived.freeCashFlowSign.atLeast].map((v) => +(v / 1e6).toFixed(3)).concat(o.derived.freeCashFlowSign.value);
  assert.deepEqual([both(arqt), both(mirm)], [[-16.311, 59.706, 59.706, 1], [54.873, -308.851, -308.851, -1]]);
});
test('the year decides only where it is the twelve months; an amount within its rounding of zero has no sign', () => {
  const at = (v, tol) => firm12([v, [CAP(-10)]], null, null, { tol }).derived.freeCashFlowSign?.value ?? null;
  assert.deepEqual([at(30, 5e5), at(2, 5e5), at(10, 5e5), at(11, 5e5), at(9, 5e5), at(11, 500)], [1, -1, null, null, null, 1]);
});
test('the same payment in the year and in its first nine months cancels out; equal amounts alone prove nothing', () => {
  // The nine months are a part of the year: what one and the same printed row pays in them, it pays in the year too.
  const at = (y, b, now = [120, [CAP(-10)]]) => sign12([150, [CAP(-10), ...y]], now, [100, [CAP(-5), ...b]]);
  assert.deepEqual(at([FUEL(-110)], [FUEL(-110)]), [1, 155, 155], 'nothing of it falls into the twelve months');
  assert.deepEqual(at([FUEL(-110)], [FUEL(-90)]), [1, 135, 155], 'only the rest does');
  assert.deepEqual(at([FUEL(-110)], [FUEL(-110)], [120, [CAP(-10), FUEL(-30)]]), [1, 125, 155]);
  // low = (150-10-300) + (120-10) - (100-5) = -145 where the two rows are not proven to be the same payment.
  assert.equal(at([FUEL(-300)], [FUEL(-300, 'Purchases of nuclear fuel')]), null, 'the same amount under another name');
  assert.deepEqual(at([FUEL(-300)], [FUEL(-300)]), [1, 155, 155]);
  assert.equal(at([FUEL(-250)], [FUEL(-300)]), null, 'a year smaller than its nine months is no sum of payments');
  assert.deepEqual(at([], [FUEL(-110)]), [1, 155, 170], 'a year without the row; no more than the operating cash flow');
  // Plant 90 in the year, 150 in the months since: -50 only if at most 90 of the year fell into its first nine months, which a row of unknown content or one net of disposals leaves open.
  const top = (...b) => sign12([100, [CAP(-90)]], [100, [CAP(-150)]], [100, b]); assert.deepEqual(top(CAP(-90)), [-1, -50, -50]);
  assert.deepEqual([top(CAP(-90), MIXED(-5)), top([PPE, 'Purchases of property and equipment, net of disposals', -90])], [null, null]);
});
test('Alphabet: the collected row turns 19,747 into -14,523 million, so no sign is proven', () => {
  const o = [[164713, [CAP(-91447), MIXED(-1592)]], [127149, [CAP(-131953), MIXED(-34103)]], [112311, [CAP(-63596), MIXED(-1425)]]];
  assert.equal(sign12(...o), null);
  const pure = o.map(([c, [p, [, , v]]]) => [c, [p, FUEL(v)]]); assert.deepEqual(sign12(...pure), null, 'also as a pure payment the span crosses zero');
});
test('twelve months: receipts, missing plant rows, rounding and older versions prove nothing', () => {
  const three = (rows, edit) => sign12([1000, rows], [900, rows], [700, rows], { edit });
  assert.deepEqual(three([CAP(-100), FUEL(-20)]), [1, 1080, 1100]);
  assert.equal(three([CAP(-100), ['x:F', 'Asset acquisitions', 5]]), null, 'a net receipt under the name of a payment');
  assert.equal(three([['x:S', 'Purchases of software', -100], FUEL(-20)]), null, 'no row for plant');
  assert.equal(three([[PPE, 'Purchases of property and equipment, net of disposals', -100], FUEL(-20)]), null, 'sales set off in the row for plant');
  assert.deepEqual(three([[PPE, 'Purchases of property and equipment and other', -100], FUEL(-20)]), [1, 1080, 1100], 'the tag files all of it as purchases of plant; alone the row gave an amount before, too');
  assert.equal(three([['own:PurchasesOfPropertyAndEquipmentAndOther', 'Purchases of property and equipment and other', -100], FUEL(-20)]), null);
  assert.deepEqual(sign12([-50, []], [-20, []], [-30, []]), [-1, null, -40], 'investments only reduce it: cash used in operations proves the loss');
  assert.equal(sign12([-50, []], [100, []], [-30, []]), null, 'a year of cash used does not prove it for the twelve months');
  // Half a million for each of the eight printed rows behind the lower end: four are not proven, five are.
  const near0 = (before) => sign12([100, [CAP(-50), FUEL(-20)]], [100, [CAP(-50), FUEL(-20)]], [before, [CAP(-50), FUEL(-20, 'Purchases of nuclear fuel')]]); assert.deepEqual([near0(106), near0(105)], [null, [1, 5, 65]]);
  // A later filing gives the months of the last year otherwise than the filing of that year: the year still holds the old version.
  const was = (add) => add(['q25', '10-Q', '2025-10-30', '2025-01-01', '2025-09-30', '202509|9'], [650, [CAP(-100), FUEL(-20)]]); assert.equal(three([CAP(-100), FUEL(-20)], was), null);
  const same = (add) => add(['q25', '10-Q', '2025-10-30', '2025-01-01', '2025-09-30', '202509|9'], [700, [CAP(-100), FUEL(-20)]]); assert.deepEqual(three([CAP(-100), FUEL(-20)], same), [1, 1080, 1100]);
  // A correction of the older report that came after the newest one prints a row the newest one lacks: the months of last year would come from two filings.
  const later = (add, gaap) => { add(['q25a', '10-Q/A', '2026-11-20', '2025-01-01', '2025-09-30', '202509|9'], [700, [CAP(-100), FUEL(-20)]]); gaap.NetIncomeLoss = { units: { USD: [{ start: '2025-01-01', end: '2025-09-30', val: 5e7, filed: '2026-11-20', accn: 'q25a', form: '10-Q/A' }] } }; };
  assert.equal(sign12([1000, [CAP(-100), FUEL(-20)]], [900, [CAP(-100), FUEL(-20)]], [700, [CAP(-100)]], { edit: later }), null);
});

// Three of the nine firms the rule of 2026-12-28 took the rank from, with the amounts as printed: the rule was wider than the decision for Jazz and Harmony.
const ROW = (label, v, concept = 'x:' + label.replace(/\W/g, '')) => [concept, label, v], LAST_AUTUMN = ['q25', '10-Q', '2025-10-30', '2025-01-01', '2025-09-30', '202509|9'];
test('Jazz: a payment that relates to a sale sets nothing off, and a coarser print of the same months is no other version', () => {
  const IP = (v) => [':PaymentsToAcquireIntangibleAssets', 'Acquisition of intangible assets', v], VOUCHER = 'Payments related to sale of priority review voucher';
  const jazz = ({ label = VOUCHER, ocf = 993.255, plant = -42.023 } = {}) => { const v = (x) => ROW(label, x, ':PaymentsToAcquireOtherProductiveAssets');
    return sign12([1355.773, [CAP(-58.752), IP(-108.5), IPRD(-42.5)]], [1330, [CAP(-54), IP(0), IPRD(-77), v(-77.2)]], [993.3, [CAP(-42), IP(-55), IPRD(-42.5), v(0)]], { tol: 5e4, edit: (add) => add(LAST_AUTUMN, [ocf, [CAP(plant), IP(-55), IPRD(-42.5)]]) })?.map((x) => +x.toFixed(3)) ?? null; };
  assert.deepEqual(jazz(), [1, 1414.021, 1491.221], 'the voucher payment counts in full');
  for (const label of ['Payments related to vouchers, net of sales of vouchers', 'Payments for and sales of priority review vouchers', 'Payments related to sale of priority review voucher, net of proceeds']) assert.equal(jazz({ label }), null, label);
  assert.equal(jazz({ plant: -42.2 }), null, 'the two prints of the plant row lie further apart than their rounding');
  assert.equal(jazz({ ocf: 992.9 }), null, 'or those of the operating cash flow');
  // A small row shows it alone: 4.2 in the newest print, before 4.178 (its rounding) or 4.1 (another version).
  const small = (was) => sign12([100, [CAP(-10), FUEL(-5)]], [90, [CAP(-9), FUEL(-5)]], [80, [CAP(-4.2)]], { tol: 5e4, edit: (add) => add(LAST_AUTUMN, [80, [CAP(was)]]) })?.map((x) => +x.toFixed(3)) ?? null;
  assert.deepEqual([small(-4.178), small(-4.1)], [[1, 85.2, 95.2], null]);
});
test('Boston Scientific: a row that a later report splits into payments and receipts was net in the year', () => {
  const TECH = (v) => ROW('Payments for investments and acquisitions of certain technologies', v), SOLD = ROW('Proceeds from sale of investments and dispositions of certain technologies', 60);
  assert.equal(sign12([4534, [CAP(-876), TECH(-254)]], [2870, [CAP(-552), TECH(-1801)]], [3170, [CAP(-525), TECH(-240), SOLD]], { edit: (add) => add(LAST_AUTUMN, [3170, [CAP(-525), TECH(-180)]]) }), null, '240 paid less 60 received stood as 180 in the report of that year');
  // Before the later report came, only the firm's own tag told that the row was net.
  for (const [tag, want] of [['own:PaymentsForCertainTechnologies', [1, 3474, 3801]], ['own:ProceedsFromPaymentsForCertainTechnologies', null], ['bsx:PaymentForProceedsFromCertainTechnologies', null]]) {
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
  assert.deepEqual([[ROW('Purchase of intangible assets, net', -40, ':PaymentsToAcquireIntangibleAssets')], [ROW('Acquisition of Widget, net of cash acquired', -40)], [ROW('Deposits', -40)], [ROW('Payments of lease costs', -40)]].map((more) => harmony(-347.472, CAP(-0.203), more)), [null, null, null, null], 'nor beside a row that is netted, unclear or unknown');
  assert.deepEqual([harmony(-347.472, CAP(-0.203), [ROW('Purchase of software', -40)]), harmony(-347.472, CAP(-0.203), [ROW('Acquisitions of businesses, net of cash acquired', -40, FIRMS)])], [[1, 231.679, 250.929], [1, 271.679, 290.929]], 'what is known does no harm');
  // The payment of 20 and the total of the section, each printed to the million, can hide one million of plant: beside the three for the other six rows 4 above zero prove nothing.
  const near = (cash) => sign12([100, [CAP(-10)]], [cash, [CAP(null), UP(-20)], -20], [100, [CAP(-1)]]); assert.deepEqual([near(33), near(34)], [null, [1, 5, 5]]);
  assert.deepEqual([harmony(null), harmony(null, CAP(-0.203), [ROW('Proceeds from sale of bonds', 307.472)])], [null, null], 'without its total the section proves nothing, also where its rows cancel out');
  assert.equal(harmony(-307.472, null), null, 'no row for plant on the statement at all');
  assert.equal(harmony(-307.472, ROW('Purchase of property and equipment, net of disposals', -0.203, PPE)), null, 'a row that sets receipts off is empty also where both cancel out');
  assert.equal(harmony(-307.872, CAP(-0.203), [ROW('Other', -0.4)]), null, 'the plant can stand in the remainder');
  assert.equal(harmony(-307.072, CAP(-0.203), [ROW('Widget programme', 0.4)]), null, 'or in a row nobody can place');
  assert.equal(harmony(-307.872, CAP(-0.203), [ROW('Purchases of investments and other', -0.4)]), null, 'or behind securities, in the rest of their row');
  assert.equal(harmony(-302.972, CAP(-0.203), [ROW('Proceeds from sale of investments and property', 4.5)]), null, 'or set off against what the sale of both brought');
  assert.equal(harmony(-347.472, CAP(-0.203), [ROW('Loss of cash on deconsolidation', -40)]), null, 'or in a row that is no purchase by its name and neither securities nor a takeover');
  assert.equal(harmony(-302.972, CAP(-0.203), [ROW('Proceeds from Sale of Property, Plant, and Equipment', 4.5, ':ProceedsFromSaleOfPropertyPlantAndEquipment')]), null, 'or in a net row that is a receipt this time (Franklin)');
  const water = [{ kind: 'cash', tol: 500, rows: statement(300, [ROW('Additions to utility plant:', null, ':PaymentsToAcquireProductiveAssetsAbstract'), ROW('Company-funded', -304.091, 'hto:PaymentsToAcquireWaterSystemsUsingCompanyFunds'), UP(-5)], -309.091).map(([c, label, v]) => ({ concept: G(c), label, values: { [KEY]: v === null ? null : v * 1e6 } })) }];
  assert.notEqual(printedLines(water)('capex', KEY).reason, 'nothing-paid-for-plant', 'a heading is no row for plant (H2O America)');
  water[0].rows.find((r) => r.label === 'Company-funded').label = 'Purchases of software'; assert.equal(printedLines(water)('capex', KEY).reason, 'not-on-statement', 'also where every other row is known');
  const houses = year(1000, [['x:S', 'Purchases of software', -10], ROW('Acquisitions of real estate', -50)]); assert.deepEqual([houses.capex.reason, houses.freeCashFlowSign], ['only-aircraft-rental-or-real-estate-purchases-on-statement', undefined], 'no undecided row is no proof that all purchases are known');
  const none = year(1000, [['x:S', 'Purchases of software', -10], ROW('Acquisitions of real estate', 0)]); assert.deepEqual([none.capex.reason, none.freeCashFlow.value, none.freeCashFlowSign], ['not-on-statement', null, undefined], 'nor where the houses were none this year and no row for plant is printed');
});

// Decision of 2026-12-28, second round, point 3: a purchase printed less the sales is no amount of purchases; it bounds the free cash flow from above and never from below.
const NETTED = (v, label = 'Purchases of property and equipment, net of disposals') => [PPE, label, v], SOFT = (v) => ['x:S', 'Purchases of software', v], NET = 'row-sets-receipts-off';
const SOLD_PLANT = (v, label = 'Proceeds from sale of property and equipment', concept = ':ProceedsFromSaleOfPropertyPlantAndEquipment') => [concept, label, v];
test('a purchase printed less the sales gives no amount and no positive sign, alone and beside any other row', () => {
  // Constructed: 110 bought and 100 sold stand as 10; the cash flow of 100 leaves -10, not 90.
  for (const [concept, label] of [[PPE, 'Purchases of property and equipment, net of disposals'], [PPE, 'Purchases of property and equipment, net'], [PPE, 'Net purchases of property and equipment'], [':PaymentsForProceedsFromProductiveAssets', 'Capital expenditures'], ['own:PaymentsForProceedsFromPropertyPlantAndEquipment', 'Property and equipment purchases, net'], ['own:ProceedsPaymentsFromCapitalExpenditures', 'Capital expenditures']]) for (const more of [[], [SOFT(-1)], [FUEL(-1)], [['x:B', 'Acquisitions of businesses', -5]]]) {
    const y = year(100, [[concept, label, -10], ...more]); assert.deepEqual([y.capex.reason, y.freeCashFlow.value, y.freeCashFlowSign], [NET, null, undefined], label);
    if (!more.includes(more.find((r) => r[1].startsWith('Nuclear')))) assert.equal(y.freeCashFlow.reason, 'capex:' + NET);
    assert.deepEqual(short(year(5, [[concept, label, -10], ...more.map((r) => r.with(2, -1))])), [-1, null, more[0] && /Software/i.test(more[0][1]) ? -6 : -5], 'at least that much was paid: ' + label);
  }
  const soft = year(100, [CAP(-20), [':PaymentsToAcquireIntangibleAssets', 'Purchase of intangible assets, net', -5]]); assert.deepEqual([soft.capex.value, soft.freeCashFlow.reason], [20e6, 'capex:' + NET], 'the plant stays, the sum of the purchases does not');
});
test('Madrigal 2025: 0.467 million of plant net of disposals and 3.000 of intangible assets prove the loss and no amount', () => {
  const y = year(-189.553, [NETTED(-0.467), [':PaymentsToAcquireIntangibleAssets', 'Purchase of intangible assets', -3]], { tol: 500 });
  assert.deepEqual([y.freeCashFlow.value, y.freeCashFlow.reason, y.freeCashFlowSign.value, y.freeCashFlowSign.atLeast, +(y.freeCashFlowSign.atMost / 1e6).toFixed(3)], [null, 'capex:' + NET, -1, null, -193.02]);
});
test('more came in than went out: the row says nothing about the purchases', () => {
  const IN = ['x:N', 'Purchases of property and equipment, net of disposals', 5];
  assert.deepEqual([short(year(100, [IN, SOFT(-20)])), short(year(100, [IN]))], [[NET], [NET]]);
  assert.deepEqual(short(year(100, [IN, SOFT(-120)])), [-1, null, -20], 'the other purchases still bound it');
});
test('a row that only says net stays an amount where the sales stand in a row of their own', () => {
  const at = (rows) => { const y = year(100, rows); return y.freeCashFlow.value === null ? y.freeCashFlow.reason.replace('capex:', '') : y.freeCashFlow.value / 1e6; }, BARE = NETTED(-10, 'Purchases of property and equipment, net');
  assert.deepEqual([at([BARE, SOLD_PLANT(3)]), at([BARE, SOLD_PLANT(3, 'Proceeds from disposal of assets', 'x:P')]), at([['x:H', 'Acquisition of hotel properties, net', -10], ['x:Q', 'Proceeds from sale of hotel properties, net', 4], CAP(-1)])], [90, 90, 89], 'Analog Devices, Green Plains, Apple Hospitality');
  for (const row of [SOLD_PLANT(3, 'Proceeds from sale of building', 'x:P'), SOLD_PLANT(3, 'Proceeds from sale of ships', 'x:P'), SOLD_PLANT(3, 'Proceeds from sale of investments', 'x:P'), SOLD_PLANT(3, 'Proceeds from sale of intangible assets', 'x:P'), SOLD_PLANT(3, 'Proceeds from sale of a business', 'x:P')]) assert.equal(at([BARE, row]), NET, row[1]);
  assert.equal(at([NETTED(-10), SOLD_PLANT(3)]), NET, 'a name that says net of disposals means it, whatever stands beside it');
  assert.equal(at([CAP(-20), [':PaymentsToAcquireIntangibleAssets', 'Purchase of intangible assets, net', -5], SOLD_PLANT(3)]), NET, 'sold plant says nothing about sold rights');
  assert.equal(at([CAP(-20), [':PaymentsToAcquireIntangibleAssets', 'Purchase of intangible assets, net', -5], SOLD_PLANT(3, 'Proceeds from sale of intangible assets', 'x:P')]), 75);
});
test('American Express: the sales set off in the row are filed beside it, so the full payment is known', () => {
  const sold = (v) => ({ edit: (g, f) => { g.ProceedsFromSaleOfPropertyPlantAndEquipment = { units: { USD: [f(v)] } }; } }), AXP = 'Purchase of premises and equipment, net of sales';
  const y = year(18426, [NETTED(-2435, AXP)], sold(1e6)); assert.deepEqual([y.capex.value, y.freeCashFlow.value], [2436e6, 15990e6]);
  assert.deepEqual([short(year(18426, [NETTED(-2435, AXP)])), short(year(18426, [NETTED(-2435, 'Purchase of premises and equipment, net')], sold(1e6)))], [[NET], [NET]], 'not without the filed amount, and not where the name does not say what is set off');
});
test('net is not always net of sales: these rows are payments', () => {
  for (const [label, concept] of [['Asset acquisition resulting in net intangible assets', ':PaymentsToAcquireIntangibleAssets'], ['Capital expenditures, net of related payables'], ['Capital expenditures, net of construction payables and retention'], ['Capital expenditures (less allowance for equity funds used during construction)'], ['Purchases of property, plant and equipment, net of financings'], ['Additions to property and equipment, net of $35, $46 and $32, respectively, of non-cash capital expenditures'], ['Capital expenditures, net of cost of removal'], ['Pre-delivery deposits for flight equipment, net of refunds'], ['Net cash paid for property and equipment']]) assert.equal(year(100, [concept ? CAP(-1) : SOFT(-1), [concept || PPE, label, -10]]).freeCashFlow.value, 89e6, label);
});
test('a row "other" that may hold purchases proves neither an amount nor a bound; a pure payment for several things bounds the purchases in it', () => {
  const OTHER = 'collective-row-other', at = (label, concept, v = -5) => { const y = year(1000, [CAP(-100), [concept, label, v]]); return [...short(y), y.freeCashFlow.reason]; };
  for (const [l, c] of [['Other (including capitalized licenses and milestones)', ':PaymentsForProceedsFromOtherInvestingActivities'], ['Purchase of intangible assets and other investing activities', ':PaymentsForProceedsFromOtherInvestingActivities'], ['Acquisition of intangible assets and other', 'lvs:PaymentsToAcquireIntangibleAssetsAndOther']]) assert.deepEqual([at(l, c), at(l, c, 5)], [[OTHER, 'capex:' + OTHER], [OTHER, 'capex:' + OTHER]], l);
  assert.deepEqual(at('Purchases of businesses and intangible assets', 'x:G', -200), [1, 700, 900, 'capex:investment-row-cannot-be-split']);
  assert.equal(year(1000, [CAP(-100), ['x:O', 'Other investing activities, net', -5]]).freeCashFlow.value, 900e6, 'a row that names no purchase is none');
});
test('twelve months need the same basis in all three periods', () => {
  // Constructed after Humana: gross in the annual report, net in the quarterly ones. What the year's nine months hold in sales is unknown.
  const o = (cash) => firm12([cash, [CAP(-100)]], [900, [NETTED(-80)]], [700, [NETTED(-60)]]).derived.freeCashFlowSign;
  assert.equal(o(1000), undefined); assert.equal(sign12([1000, [CAP(-100)]], [900, [CAP(-80)]], [700, [CAP(-60)]])[1], 1080);
  assert.deepEqual(sign12([-400, [CAP(-100)]], [-300, [NETTED(-80)]], [-200, [NETTED(-60)]]), [-1, null, -500], 'only the cash used proves the loss: the older months may hold larger purchases than printed');
});

// Point 4: the business that was bought decides, not the shell and not the cash that came with it.
const READ = (holds, more = {}) => [{ cik: 1, line: 'acquisition', holds, from: 202501, until: 202609, concept: 'x:A', label: 'Asset acquisition, net of cash acquired', accn: 'note', ...more }];
test('a proven takeover stays out, rights count in whatever shell they came, and an unclear acquisition leaves the amount open', () => {
  const at = (label, concept = 'x:A', options) => short(year(1000, [CAP(-100), [concept, label, -50]], options)), UNCLEAR = 'acquisition-content-unclear';
  for (const [l, c] of [['Acquisition of businesses, net of cash acquired', FIRMS], ['Acquisitions, net of cash acquired', FIRMS], ['Acquisitions of companies, net of cash acquired'], ['Merger, net of cash acquired'], ['Acquisitions, net of cash acquired', 'own:PaymentsToAcquireOtherBusinessesNetOfCashAcquired'], ['Net assets acquired in business combination', 'own:PaymentsToAcquireAssetsBusinessCombination'], ['Oil & gas reserve business combinations', FIRMS]]) assert.deepEqual(at(l, c), [900], l);
  for (const l of ['Acquisition of gaming rights, net of cash acquired', 'Acquisition of in-process research and development, net of cash acquired', 'Purchases of IPR&D, net of cash acquired', 'Product candidate license acquisitions', 'Payments to acquire in process research and development']) assert.deepEqual(at(l), [850], l);
  for (const [l, c] of [['Asset acquisition, net of cash acquired'], ['Acquisition, net of cash acquired'], ['Acquisitions of businesses and technologies, net of cash acquired', FIRMS], ['Asset and business acquisitions, net of cash acquired', FIRMS], ['Acquisitions, net of cash acquired', ':PaymentsToAcquireIntangibleAssets'], ['Acquisition of midstream assets', FIRMS]]) {
    assert.deepEqual(at(l, c), [UNCLEAR], l); assert.deepEqual(short(year(50, [CAP(-100), [c || 'x:A', l, -50]])), [-1, null, -50], 'the loss is proven without it: ' + l);
  }
  for (const l of ['Proceeds from acquisition of a business', 'Purchase of shares for the acquisition of treasury stock', 'Acquisition of bitcoin', 'Purchase of life insurance policy acquired']) assert.deepEqual(at(l), [900], l);
  assert.deepEqual([at('Business combinations and asset acquisitions'), year(1000, [CAP(-100), ['x:A', 'Business combinations and asset acquisitions', -50]]).freeCashFlow.reason], [[1, 850, 900], 'capex:' + UNCLEAR], 'a payment and nothing else: the amount is open, both ends are known');
  assert.equal(investmentKind({ concept: 'us-gaap:ProceedsFromPreviousAcquisition', label: 'Measurement period adjustments related to prior year acquisition' }), null, 'only a business has a measurement period');
});
test('what somebody read in the acquisition note decides an unclear row, for the months it was read for', () => {
  const rows = [CAP(-100), ['x:A', 'Asset acquisition, net of cash acquired', -50]], at = (readings) => { const y = year(1000, rows, { readings }); return y.freeCashFlow.value === null ? y.freeCashFlow.reason : y.freeCashFlow.value / 1e6; }, UNCLEAR = 'capex:acquisition-content-unclear';
  assert.deepEqual([at(READ('purchase')), at(READ('business')), at([])], [850, 900, UNCLEAR]);
  const firms = (readings) => short(year(1000, [CAP(-100), [FIRMS, 'Payments for acquisitions, net of cash acquired', -50]], { readings }))[0]; assert.deepEqual([firms([]), firms(READ('unclear', { concept: 'us-gaap' + FIRMS, label: 'Payments for acquisitions, net of cash acquired' }))], [900, 'acquisition-content-unclear'], 'Astrana: another report of the firm calls the same payment one for businesses and assets');
  assert.deepEqual([at(READ('purchase', { until: 202509 })), at(READ('purchase', { from: 202601 })), at(READ('purchase', { label: 'Asset acquisition' })), at(READ('purchase', { concept: 'x:B' }))], Array(4).fill(UNCLEAR), 'another period, name or tag is not what was read');
  const jazz = (readings) => sign12([1355.773, [CAP(-58.752), ROW('Asset acquisition, net of cash acquired', -858.053, 'x:A')]], [1330, [CAP(-54), ROW('Asset acquisition, net of cash acquired', -830.8, 'x:A')]], [993.3, [CAP(-42), ROW('Asset acquisition, net of cash acquired', -858.1, 'x:A')]], { tol: 5e4, readings })?.map((x) => +x.toFixed(3)) ?? null;
  assert.deepEqual([jazz(READ('purchase')), jazz([])], [[1, 790.968, 790.968], null], 'the months before cancel the payment of 2025 out');
});
test('every reading of an acquisition names its months, its report and a short quote, and is needed', () => {
  const list = require('../configs/sec-line-readings.json').entries.filter((x) => x.line === 'acquisition'), seen = new Set(); assert.ok(list.length > 15);
  for (const x of list) {
    const what = x.ticker + ' ' + x.label, key = [x.cik, x.concept, x.label].join('|'), isMonth = (m) => Number.isInteger(m) && m > 202000 && m < 203000 && m % 100 >= 1 && m % 100 <= 12;
    assert.ok(['purchase', 'business', 'unclear'].includes(x.holds) && isMonth(x.from) && isMonth(x.until) && x.from <= x.until && /^\d{10}-\d{2}-\d{6}$/.test(x.accn) && x.why, what); assert.ok(!seen.has(key), what + ' twice'); seen.add(key);
    for (const [, q] of x.why.matchAll(/"([^"]+)"/g)) assert.ok(q.split(/\s+/).length < 15, what);
    // Beside the takeover of a whole firm the name of a row is not enough (Halozyme, second round, point 4): such an entry names the other row, and it says what the name says.
    if (x.beside) assert.deepEqual([x.beside !== x.label, investmentKind(x)], [true, x.holds === 'purchase' ? 'intangible' : null], what + ' contradicts its name');
    else if (x.holds !== 'unclear' && !/without its minus/.test(x.why)) assert.equal(investmentKind(x), 'acquisition', what + ' is decided by its name already');
  }
});
test('research or single assets bought beside a whole firm: the note of each was read (Halozyme, Teladoc, Biogen, Cal-Maine, Eli Lilly)', () => {
  const list = require('../configs/sec-line-readings.json').entries, of = (t) => list.filter((x) => x.ticker === t && x.beside).map((x) => ({ ...x, cik: 1 })), RND = 'PaymentToAcquireInProcessResearchAndDevelopmentNetOfCashAcquired';
  // The annual report of 2025 as printed: Elektrofi is a business combination, Surf Bio "did not meet the definition of a business".
  const at = (readings) => { const y = year(651.558, [[FIRMS, 'Acquisition of business, net of cash acquired', -725.965], ['halo:' + RND, 'Acquisition of in-process research and development, net of cash acquired', -287.771], CAP(-6.97)], { tol: 500, readings }); return y.freeCashFlow.value === null ? y.freeCashFlow.reason : y.freeCashFlow.value / 1e6; };
  assert.deepEqual(of('HALO').map((x) => x.holds), ['business', 'purchase']); assert.equal(at(of('HALO')), 356.817);
  for (const i of [0, 1]) assert.equal(at(of('HALO').map((x, n) => (n === i ? { ...x, holds: 'unclear' } : x))), 'capex:acquisition-content-unclear', 'a note that decides nothing leaves the amount open');
  assert.equal(at(of('HALO').map((x) => ({ ...x, holds: 'purchase' }))).toFixed(3), '-369.148', 'both rows are read, not named'); assert.equal(at(of('HALO').map((x) => ({ ...x, holds: 'business' }))), 644.588);
  for (const [t, month, concept] of [['TDOC', 202512, 'PaymentsToAcquireIntangibleAssets'], ['TDOC', 202609, 'PaymentsToAcquireIntangibleAssets'], ['BIIB', 202512, 'PaymentsToAcquireInProcessResearchAndDevelopment'], ['CALM', 202605, 'PaymentsToAcquireIntangibleAssets'], ['LLY', 202512, 'PaymentsToAcquireInProcessResearchAndDevelopment']]) {
    assert.deepEqual(of(t).filter((x) => x.concept === 'us-gaap:' + concept && month >= x.from && month <= x.until).map((x) => x.holds), ['purchase'], t + ' ' + month);
  }
});
test('finished buildings are purchases, a debt taken over with them is not paid, and an empty cell is no zero', () => {
  const at = (...rows) => { const y = year(1000, [CAP(-100), ...rows], { sic: 6798 }); return y.freeCashFlow.value === null ? y.freeCashFlow.reason.replace('capex:', '') : y.freeCashFlow.value / 1e6; };
  assert.deepEqual([at(ROW('Acquisitions of real estate', -50)), at(ROW('Acquisition of new communities', -14)), at(ROW('Purchase of manufactured home communities, net of mortgages assumed', -50)), at(ROW('Net investment in real estate property', -50))], [850, 886, 850, NET]);
  const y = year(1000, [CAP(-100), ROW('Acquisitions of real estate', null)], { sic: 6798 }); assert.equal(y.freeCashFlow.value, 900e6, 'nothing printed in the cell of another year');
  const debt = printedLines([{ kind: 'cash', tol: 0.5, rows: [...statement(1000, [CAP(-100)]), ROW('Mortgages assumed in the acquisition of real estate', 70), ROW('Acquisition of real estate through the assumption of debt', -70)].map(([c, label, v]) => ({ concept: G(c), label, values: { [KEY]: v } })) }]); assert.equal(debt('investment', KEY).rows.length, 1, 'the notes below the statement are no payments');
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
  assert.deepEqual([kind('Acquisition of VectivBio Holding AG, net of cash acquired', 'own:PaymentsToAcquireProductiveAssetsNetOfCashAcquired'), kind('Purchase of crypto assets held', 'own:PaymentsToAcquireIndefiniteLivedIntangibleCryptoAssets')], ['acquisition', null], 'Ironwood filed VectivBio as productive assets');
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
  const at = (label, concept = FIRMS, sic = 7841) => { const y = year(1000, [CAP(-100), [concept, label, -50]], { sic }); return y.freeCashFlow.value === null ? y.freeCashFlow.reason : y.freeCashFlow.value / 1e6; }, OPEN = 'capex:acquisition-content-unclear';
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
});
test('the proven twelve months go before every figure of the year, and a record of today must not carry a sign', () => {
  const s = firm({ value: -1, atMost: -5, atLeast: null }).snapshot, at = (edit) => { const c = structuredClone(s); edit(c); return S.trackOf(c, software); };
  const known = (v) => (c) => { c.annual.annualFCF[0] = { value: v }; c.meta.statementPeriods.annualFCF[0] = c.meta.statementPeriods.annualOCF[0]; };
  assert.deepEqual([at(known(3)), at((c) => { known(-3)(c); c.freeCashFlowSign.value = 1; })], ['unprofitable', 'profitable']);
  assert.equal(at((c) => { known(3)(c); delete c.freeCashFlowSign; }), 'undecided', 'the amount of the year is no sign of the twelve months');
  const beside = firm({}, (y) => { y.freeCashFlow = load('statements').air.years[0].freeCashFlow; }); assert.deepEqual([beside.snapshot.freeCashFlowSign.value, Number.isFinite(beside.snapshot.annual.annualFCF[0].value)], [1, true], 'the loader takes it beside an amount');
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
  const known = structuredClone(down); known.annual.annualFCF[0] = { value: 7 }; known.meta.statementPeriods.annualFCF[0] = known.meta.statementPeriods.annualOCF[0]; assert.equal(marginState(known).kind, 'negative', 'the proven twelve months go before the amount of the year');
  // A margin of the year on the other side of zero than the twelve months is no stand-in for theirs.
  const year = (side, v) => { const c = structuredClone(up); for (const f of ['annualFCF', 'annualOCF']) { c.annual[f] = [{ value: v }]; } c.annual.annualRev = [{ value: 100 }]; for (const f of ['annualFCF', 'annualOCF', 'annualRev']) c.meta.statementPeriods[f] = [c.meta.statementPeriods.annualOCF[0]]; if (side) c.freeCashFlowSign.value = side; else delete c.freeCashFlowSign; c.annual.annualFCF.push({ value: 30 }); c.annual.annualOCF.push({ value: 30 }); for (const f of ['annualFCF', 'annualOCF']) c.meta.statementPeriods[f].push(c.meta.statementPeriods.annualOCF[0]); return marginState(c); };
  assert.deepEqual([year(1, 20).kind, year(1, -20).kind, year(1, -20).reason, year(-1, 20).kind, year(null, 20).kind], ['year', 'gap', 'year-margin-contradicts-the-twelve-months', 'negative', 'year']);
});
