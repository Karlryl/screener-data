'use strict';
// tests/sec-cash-scope.test.js: no margin from a free cash flow that holds operations the revenue leaves out (W17 step s4g). The rows are
// those of Crown Castle's annual report 2025 where a firm is named, in millions.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { discontinuedAmount } = require('../lib/sec-printed-lines.js');
const { officialStatements } = require('../lib/sec-official-statements.js');
const { officialSnapshot } = require('../lib/official-snapshot.js');
const { cashFlowOfOtherScope, STAMP } = require('../lib/official-record.js');
const { marginState, yearMargin } = require('../lib/margin-gap.js');

const REASON = 'cash-flow-holds-discontinued-operations', OCF = 'us-gaap:NetCashProvidedByUsedInOperatingActivities', GONE_CASH = 'us-gaap:CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations', GONE = 'us-gaap:IncomeLossFromDiscontinuedOperationsNetOfTax';
const K = '202512|12', row = (concept, label, v, key = K) => ({ concept, label, values: { [key]: v } }), page = (kind, ...rows) => ({ kind, tol: 0.5, rows });

test('the amount: the printed cash flow goes before the result, no row per share, no total that includes everything', () => {
  const income = page('income', row(GONE, 'Loss from discontinued operations, net of tax', -916)), cash = (...r) => page('cash', ...r);
  assert.equal(discontinuedAmount([income, cash(row(GONE_CASH, 'Net cash provided by operating activities', 1185), row(GONE, 'Loss from discontinued operations', 916))], K), 1185, 'Crown Castle');
  assert.equal(discontinuedAmount([income, cash(row(OCF, 'Net cash provided by operating activities', 3057))], K), 916);
  assert.equal(discontinuedAmount([page('income', row('x:L', '(Loss) income from discontinued operations', -40))], K), 40);
  assert.equal(discontinuedAmount([income, cash(row('x:C', 'Net cash used in operating activities - discontinued operations', -7))], K), 7);
  assert.equal(discontinuedAmount([income, cash(row(GONE_CASH, 'x', 0))], K), 0, 'the filing says that no cash was left there');
  assert.equal(discontinuedAmount([income], '202412|12'), 0);
  assert.equal(discontinuedAmount([income, cash(row('x:J', 'Loss from discontinued operations', 500))], K), 916, 'the adjustment above the total is no cash flow');
  assert.equal(discontinuedAmount([page('income', row(GONE, 'Result of the business sold', 30))], K), 30, 'told by the tag');
  const plant = page('income', row('us-gaap:DiscontinuedOperationGainLossOnDisposalOfDiscontinuedOperationNetOfTax', 'Gain on the sale of Hawesville', 288), row('us-gaap:DisposalGroupNotDiscontinuedOperationGainLossOnDisposal', 'Gain on disposition of Quail Tools', 414));
  assert.equal(discontinuedAmount([plant], K), 0, 'Century Aluminum, Nabors: a plant sold by a firm that goes on, whatever the tag');
  const none = [['Cash, cash equivalents and restricted cash of discontinued operations at September 30', -854], ['Net cash from discontinued operations', 59], ['Net cash used for discontinued operations', -81], ['Income from operations of discontinued operations', 700]].map(([l, v]) => row('x:N' + v, l, v));
  assert.equal(discontinuedAmount([cash(...none)], K), 0, 'General Electric, SPX, Restaurant Brands');
  for (const l of ['Cash provided by operations - discontinued operations', 'Operating cash flow from discontinued operations', 'Net cash provided by discontinued operating activities']) assert.equal(discontinuedAmount([income, cash(...none, row('x:O', l, 12))], K), 12, l);
  assert.equal(discontinuedAmount([page('income', row(GONE + 'PerBasicShare', 'Discontinued operations', 5), row('x:A', 'Discontinued operations, diluted', 5), row('x:B', 'Income from continuing operations before discontinued operations', 900))], K), 0);
  assert.equal(discontinuedAmount([cash(row('x:I', 'Net cash used in investing activities of discontinued operations', -50), row('x:T', 'Operating cash flow including discontinued operations', 700), row('x:F', 'Cash from discontinued financing and operating activities', 3))], K), 0);
  assert.equal(discontinuedAmount([], K), 0);
});

const Q = [['2024-12-31', 'k24', '10-K', '2025-02-20'], ['2025-03-31', 'q125', '10-Q', '2025-05-05'], ['2025-06-30', 'q225', '10-Q', '2025-08-05'], ['2025-09-30', 'q325', '10-Q', '2025-11-05'], ['2025-12-31', 'k25', '10-K', '2026-02-20']];
/** A firm with revenue of 100 a quarter; `gone(accn, months)` gives the cash flow of operations given up that a filing prints for its own period. */
function firm(gone) {
  const facts = {}, prints = {}, add = (c, f) => (facts[c] ||= { units: { USD: [] } }).units.USD.push(f), LINES = { Revenues: 100, NetCashProvidedByUsedInOperatingActivities: 40, PaymentsToAcquirePropertyPlantAndEquipment: 10 };
  for (const [end, accn, form, filed] of Q) {
    const y = end.slice(0, 4), n = +end.slice(5, 7), rows = { income: [], cash: [] };
    for (const [c, per] of Object.entries(LINES)) for (const m of c === 'Revenues' && n > 3 && n < 12 ? [3, n] : [n]) {
      const start = `${y}-${String(n - m + 1).padStart(2, '0')}-01`, val = per * (m / 3) * 1e6; add(c, { start, end, val, accn, form, filed });
      const kind = c === 'Revenues' ? 'income' : 'cash', label = { Revenues: 'Total revenues', NetCashProvidedByUsedInOperatingActivities: 'Net cash provided by operating activities', PaymentsToAcquirePropertyPlantAndEquipment: 'Purchases of property and equipment' }[c];
      let r = rows[kind].find((x) => x.label === label); if (!r) rows[kind].push(r = { concept: 'us-gaap:' + c, label, values: {} }); r.values[`${y}${end.slice(5, 7)}|${m}`] = c.startsWith('Payments') ? -val : val;
    }
    rows.cash.push(row('us-gaap:NetCashProvidedByUsedInInvestingActivities', 'Net cash used in investing activities', -1e6, `${y}${end.slice(5, 7)}|${n}`), row('us-gaap:NetCashProvidedByUsedInFinancingActivities', 'Net cash used in financing activities', -1e6, `${y}${end.slice(5, 7)}|${n}`));
    const g = gone(accn); if (g) rows.cash.splice(1, 0, row(GONE_CASH, 'Net cash provided by discontinued operating activities', g * 1e6, `${y}${end.slice(5, 7)}|${n}`));
    const under = (concept, label, share) => ({ concept, label, values: Object.fromEntries(Object.entries(rows.income[0].values).map(([k, v]) => [k, v * share])) }); // a statement of one row is none
    prints[accn] = [page('income', rows.income[0], under('us-gaap:ResearchAndDevelopmentExpense', 'Research and development', 0.5), under('us-gaap:NetIncomeLoss', 'Net income', 0.4)), page('cash', ...rows.cash)];
    add('Assets', { end, val: 1e9 + 1, accn, form, filed });
  }
  return officialStatements({ cik: 1, facts: { 'us-gaap': facts } }, { asOf: '2026-12-19', prints });
}
const seen = (gone) => { const o = firm(gone), y = o.years[0]; assert.equal(o.derived.year.margins.freeCashFlow.reason ?? null, y.cashFlowScope ?? null); return [o.derived.margins.freeCashFlow.value ?? o.derived.margins.freeCashFlow.reason, y.cashFlowScope ?? null, y.freeCashFlow.value]; };
test('a margin falls where the filing prints one percent of revenue or more, the amount stays', () => {
  assert.deepEqual(seen(() => 0), [30, null, 120e6]);
  assert.deepEqual(seen((a) => (a === 'k25' ? 100 : 0)), [REASON, REASON, 120e6]);
  assert.deepEqual([seen((a) => (a === 'k25' ? 4 : 0))[0], seen((a) => (a === 'k25' ? -4 : 0))[0], seen((a) => (a === 'k25' ? 3.9 : 0))[0]], [REASON, REASON, 30], 'one percent of 400');
  assert.deepEqual(seen((a) => (a === 'k24' ? 100 : 0)), [30, null, 120e6], 'the year before says nothing about this one');
  assert.deepEqual(seen((a) => (a === 'q225' ? 100 : 0)), [REASON, null, 120e6], 'a report inside the twelve months');
});

const load = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'official-snapshot', name + '.json'), 'utf8'));
const record = (edit) => { const s = load('statements').air; s.derived.margins.freeCashFlow = { value: null, reason: REASON }; edit(s.years[0]); return officialSnapshot(load('raw').AIR, { statements: s }); };
test('the loader carries the note, the margin rule obeys it, and nothing else changes', () => {
  const plain = record(() => {}), noted = record((y) => { y.cashFlowScope = REASON; }), blank = record((y) => { y.cashFlowScope = REASON; y.freeCashFlow = { value: null, reason: 'x' }; });
  assert.deepEqual(noted.snapshot.cashFlowScope, { value: REASON, end: noted.snapshot.annual.annualFCFEnds?.[0] ?? load('statements').air.years[0].end });
  assert.ok(noted.sources['cashFlowScope.value'].accns.length && noted.sources['cashFlowScope.end']);
  const { cashFlowScope, ...rest } = noted.snapshot; assert.deepEqual(rest, plain.snapshot); assert.equal(blank.snapshot.cashFlowScope, undefined);
  assert.equal(yearMargin(noted.snapshot).reason, 'year-cash-flow-holds-discontinued-operations'); assert.notEqual(yearMargin(plain.snapshot).reason, 'year-cash-flow-holds-discontinued-operations');
  assert.equal(marginState(noted.snapshot).margin, undefined);
  assert.deepEqual([cashFlowOfOtherScope(noted.snapshot), cashFlowOfOtherScope(plain.snapshot), cashFlowOfOtherScope({}), cashFlowOfOtherScope(null), cashFlowOfOtherScope({ officialRecord: STAMP, cashFlowScope: null })], [true, false, false, false, false]);
  assert.throws(() => cashFlowOfOtherScope({ meta: { ticker: 'T' }, cashFlowScope: { value: 'x' } }), /without the stamp/);
});
