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
const statement = (ocf, rows) => [[':DepreciationDepletionAndAmortization', 'Depreciation and amortization', 5], [OCF, 'Net cash provided by operating activities', ocf], ...rows, [':NetCashProvidedByUsedInInvestingActivities', 'Net cash used in investing activities', -1], [':NetCashProvidedByUsedInFinancingActivities', 'Net cash used in financing activities', -1]];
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
test('quarters carry no sign, and the reader names no bounds where the purchases are known', () => {
  const read = printedLines([{ kind: 'cash', tol: 0.5, rows: statement(100, [CAP(-30)]).map(([c, label, v]) => ({ concept: G(c), label, values: { [KEY]: v } })) }]);
  assert.deepEqual([read('certainPurchases', KEY).reason, read('undecidedPurchases', KEY).reason], ['no-undecided-row', 'no-undecided-row']);
});

const load = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'official-snapshot', name + '.json'), 'utf8'));
/** A real store record whose newest free cash flow is unknown. */
function firm(sign, edit = () => {}) {
  const s = load('statements').air, y = s.years[0], c = y.operatingCashFlow, cash = c.value;
  y.freeCashFlow = { value: null, reason: 'capex:investment-row-cannot-be-split' }; s.derived.margins.freeCashFlow = { value: null, reason: 'x' };
  if (sign) y.freeCashFlowSign = { value: 1, atMost: cash * 0.8, atLeast: cash * 0.5, start: c.start, end: c.end, unit: c.unit, accn: c.accn, form: c.form, filed: c.filed, concept: 'A - B', derivation: 'sign-only', ...sign };
  edit(y, s); return officialSnapshot(load('raw').AIR, { statements: s });
}
const software = formulas['software-comm-services'];
test('the loader takes the sign and neither of its ends, and the scoring takes the group from it and nothing else', () => {
  const none = firm(null), up = firm({}), down = firm({ value: -1, atMost: -5, atLeast: null });
  assert.equal(none.snapshot.freeCashFlowSign, undefined); assert.ok(!Object.keys(none.empty).some((k) => k.startsWith('freeCashFlowSign')));
  assert.deepEqual([up.snapshot.freeCashFlowSign.value, down.snapshot.freeCashFlowSign.value, Object.keys(up.snapshot.freeCashFlowSign)], [1, -1, ['value', 'end']]);
  assert.ok(up.sources['freeCashFlowSign.value'].accns.length && up.sources['freeCashFlowSign.end']);
  // PROPOSAL W17 s8-g: AAR earns on every known line, so without a sign it is measured with the profitable firms; a loss or a gap on any line decides nothing.
  assert.deepEqual([none, up, down].map((x) => S.trackOf(x.snapshot, software)), ['profitable', 'profitable', 'unprofitable']);
  const other = (field, value) => { const c = structuredClone(none.snapshot), row = c.annual[field][0]; c.annual[field][0] = value === null ? null : typeof row === 'object' ? { ...row, value } : value; return S.trackOf(c, software); };
  assert.deepEqual(['annualOpInc', 'annualNetIncome', 'annualCapex'].map((f) => other(f, null)), Array(3).fill('undecided'));
  assert.deepEqual([other('annualOpInc', -1e6), other('annualNetIncome', -1e6), other('annualCapex', 9e12), other('annualOCF', 1)], Array(4).fill('undecided'));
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
  assert.equal(at((c) => { c.annual.annualOCF[0] = { value: -3 }; c.freeCashFlowSign.value = 1; }), 'unprofitable');
  assert.deepEqual([provenCashSide(s), provenCashSide({}), provenCashSide(null), provenCashSide({ officialRecord: STAMP, freeCashFlowSign: { value: 0 } })], ['unprofitable', null, null, null]);
  assert.throws(() => provenCashSide({ meta: { ticker: 'T' }, freeCashFlowSign: { value: 1 } }), /without the stamp/);
});
test('the rule for missing margins: a proven negative sign is settled and gets no stand-in, a positive one stays a gap', () => {
  const { marginState, axisInput } = require('../lib/margin-gap.js'), up = firm({}).snapshot, down = firm({ value: -1, atMost: -5, atLeast: null }).snapshot, none = firm(null).snapshot;
  assert.deepEqual([up, down, none].map((s) => marginState(s).kind), ['gap', 'negative', 'gap']);
  assert.deepEqual(marginState(up), marginState(none), 'a positive sign says nothing about the margin');
  assert.deepEqual(axisInput(down, 40, 40), { raw: 40, growth: 40, settled: true, note: null }); assert.equal(axisInput(up, 40, 40).raw, null);
  const known = structuredClone(down); known.annual.annualFCF[0] = { value: 7 }; known.meta.statementPeriods.annualFCF[0] = known.meta.statementPeriods.annualOCF[0]; assert.notEqual(marginState(known).kind, 'negative', 'a known amount goes before the sign');
});
