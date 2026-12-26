'use strict';
// tests/kr-dart-statements.test.js — standalone runner (node tests/kr-dart-statements.test.js, exit 0/1).
// The second OpenDART shadow store: lib/kr-dart-statements.js, its wiring in scripts/fetch-kr-dart-quarters.js and the
// coverage part of scripts/kr-dart-shadow-report.js. Offline, writes only to temp directories, live files unchanged.
// REAL rows: tests/fixtures/kr-dart, tests/fixtures/kr-opendart-hynix-fy2025.json, external-data/kr-secannual.json.
// INVENTED rows: everything built with row() or filing() below, with small made-up amounts.
// rule(): every rule runs once on the module and once on a copy with that rule broken, where it has to turn red.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');

https.get = () => { throw new Error('live network access in a test'); };
https.request = () => { throw new Error('live network access in a test'); };

const ROOT = path.join(__dirname, '..');
const LIB = path.join(ROOT, 'lib', 'kr-dart-statements.js');
const X = require(LIB);
const F = require('../scripts/fetch-kr-dart-quarters.js');
const R = require('../scripts/kr-dart-shadow-report.js');
const { assertAppendOnly } = require('../lib/exchange-quarter-store.js');

const LIVE = [F.LIVE_STORE, F.statementsFileOf(F.LIVE_STORE), LIB];
const hashes = () => LIVE.map((f) => (fs.existsSync(f) ? crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') : 'absent'));
const before = hashes();
const TMP = fs.mkdtempSync(path.join(process.env.KR_DART_TEST_TMP || os.tmpdir(), 'krstmt-'));
const tmp = () => fs.mkdtempSync(path.join(TMP, 'd-'));

let failed = 0;
async function t(name, fn) {
  try { await fn(); console.log('  ok  ' + name); } catch (e) { failed += 1; console.log('  FAIL ' + name + '\n       ' + String(e.stack).split('\n').slice(0, 6).join('\n       ')); }
}
const source = fs.readFileSync(LIB, 'utf8').replace(/\r\n/g, '\n');
let copies = 0;
function broken(anchor, replacement) {
  assert.equal(source.split(anchor).length, 2, 'anchor must stand exactly once: ' + anchor);
  const file = path.join(TMP, 'copy-' + (copies += 1) + '.js');
  assert.notEqual(path.dirname(file), path.dirname(LIB));
  fs.writeFileSync(file, source.replace(anchor, () => replacement).replace("'./kr-dart-quarters.js'", JSON.stringify(path.join(ROOT, 'lib', 'kr-dart-quarters.js'))));
  return require(file);
}
const rule = (name, check, ...breaks) => t(name, () => {
  check(X);
  assert.ok(breaks.length, 'every rule needs a broken copy');
  for (const [anchor, replacement] of breaks) assert.throws(() => check(broken(anchor, replacement)), undefined, 'stays green when broken: ' + anchor);
});

const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', n + '.json'), 'utf8'));
/** INVENTED row. c: {v, y, p, pq, py} as numbers or printed text. */
const row = (sj, id, c, extra = {}) => ({ rcept_no: '20990101000001', sj_div: sj, account_id: id, account_nm: '', currency: 'KRW',
  thstrm_amount: String(c.v ?? ''), thstrm_add_amount: String(c.y ?? ''), frmtrm_amount: String(c.p ?? ''), frmtrm_q_amount: String(c.pq ?? ''), frmtrm_add_amount: String(c.py ?? ''), ...extra });
const by = (line, c, extra) => row(X.LINES[line].sj[0], X.LINES[line].ids[0], c, extra);
/** INVENTED report: {line: columns}, or an array of rows. */
const filing = (S, lines, basis = 'CFS', receipt = 'r') => [{ ...S.pickStatements(Array.isArray(lines) ? lines : Object.entries(lines).map(([n, c]) => by(n, c)), basis), confirmedBy: [{ updateDate: receipt }] }];
const DEC = { accMt: '12', reports: {} };
const read = (S, reports) => S.readStatements({ reports }, DEC);
const at = (rows, end, line) => rows.find((r) => r.end === end)[line];
const pick = (S, rows, basis = 'CFS') => S.pickStatements(rows, basis).lines;

(async () => {
  // ── picking ────────────────────────────────────────────────────────────────────────────────────────────────
  await rule('REAL FY2025 answer: every line from its own statement, equal to external-data/kr-secannual.json, in any row order', (S) => {
    // the recorded rows were trimmed without their currency column; it is added here
    const list = fx('kr-opendart-hynix-fy2025').list.map((r) => ({ ...r, currency: 'KRW' }));
    const annual = JSON.parse(fs.readFileSync(path.join(ROOT, 'external-data', 'kr-secannual.json'), 'utf8'))['000660.KS'];
    const i = annual.fys.findIndex((y) => Number(y) === 2025);
    assert.ok(i >= 0);
    for (const rows of [list, [...list].reverse()]) {
      const l = pick(S, rows);
      for (const [line, field] of [['revenue', 'annualRev'], ['grossProfit', 'annualGrossProfit'], ['operatingIncome', 'annualOpInc'], ['netIncomeTotal', 'annualNetIncome'],
        ['assets', 'annualAssets'], ['equityTotal', 'annualEquity'], ['operatingCashFlow', 'annualOCF']]) assert.equal(l[line].v, annual[field][i].value, line);
    }
  }, [' && def.sj.includes(r.sj_div)', '']);

  await rule('REAL interim answers: three months, year to date and both comparison columns as filed; revenue as in the revenue store', (S) => {
    const list = fx('kr-dart/hynix-2026-11014-cfs').list;
    const l = pick(S, list);
    assert.deepEqual(l.revenue, { a: 'ifrs-full_Revenue', v: 104615483000000, y: 236510516000000, pq: 24448929000000, py: 64320022000000 });
    assert.equal(l.revenue.v, require('../lib/kr-dart-quarters.js').pickRevenue(list).value);
    assert.deepEqual(l.assets, { a: 'ifrs-full_Assets', v: 391800038000000, p: 176107659000000 });
    assert.equal(l.equityTotal.gap, 'missing', 'the fixture holds equity only in the SCE');
  }, [", py: 'frmtrm_add_amount'", '']);

  await rule('fixed order of the ids, then the printed label by name; never by size, never a label that names a loss', (S) => {
    const two = [row('IS', 'ifrs-full_ProfitLossFromOperatingActivities', { v: 900 }), row('IS', 'dart_OperatingIncomeLoss', { v: 5 })];
    assert.deepEqual(pick(S, two).operatingIncome, { a: 'dart_OperatingIncomeLoss', v: 5 });
    assert.equal(pick(S, two.slice(0, 1)).operatingIncome.v, 900);
    const own = (nm, v) => row('IS', '-표준계정코드 미사용-', { v }, { account_nm: nm });
    assert.deepEqual(pick(S, [own('Ⅳ. 영업이익 (손실)', 7)]).operatingIncome, { a: '영업이익', v: 7 });
    assert.equal(pick(S, [own('영업이익', 900), two[1]]).operatingIncome.v, 5, 'the id outranks a label');
    assert.equal(pick(S, [own('영업손실', 7)]).operatingIncome.gap, 'missing');
  }, ['for (const id of def.ids) if (!hits.length)', 'for (const id of [...def.ids].reverse()) if (!hits.length)'], [".replace(/\\(손실\\)/g, '')", '']);

  await rule('named gaps: missing, ambiguous, currency, unreadable, empty; the same line twice counts once', (S) => {
    const g = (...rows) => pick(S, rows).costOfSales;
    assert.equal(g().gap, 'missing');
    assert.equal(g(by('costOfSales', { v: 1 }), row('CIS', 'ifrs-full_CostOfSales', { v: 2 })).gap, 'ambiguous');
    assert.equal(g(by('costOfSales', { v: 1 }), row('CIS', 'ifrs-full_CostOfSales', { v: 1 })).v, 1);
    assert.equal(g(by('costOfSales', {}), row('CIS', 'ifrs-full_CostOfSales', { v: 1 })).v, 1, 'a heading row without amounts is no second value');
    assert.equal(g(by('costOfSales', { v: 1 }, { currency: 'USD' })).gap, 'currency-not-krw');
    assert.equal(g(by('costOfSales', { v: 1 }, { currency: '' })).gap, 'currency-missing');
    assert.equal(g(by('costOfSales', { v: '(1)' })).gap, 'unreadable');
    assert.equal(g(by('costOfSales', {})).gap, 'empty');
  }, ["distinct.length > 1 ? { gap: 'ambiguous' }", "false ? { gap: 'ambiguous' }"], ["r.currency !== 'KRW'", 'false']);

  await rule('an unusable comparison column is named and leaves the line itself alone', (S) => {
    assert.deepEqual(pick(S, [by('costOfSales', { v: 5, pq: 'n/a' })]).costOfSales, { a: 'ifrs-full_CostOfSales', v: 5, cmp: 'unreadable' });
    assert.equal(at(read(S, { '2025-11013': filing(S, { costOfSales: { v: 5, y: 5, pq: 'n/a' } }) }).quarters, '2025-03-31', 'costOfSales').growth.gap, 'comparison-column-unreadable');
  }, ["before.gap !== 'empty' && { cmp: before.gap }", 'false']);

  await rule('earnings per share: decimals allowed, no year-to-date chain, no fourth quarter', (S) => {
    const r = read(S, { '2025-11013': filing(S, { dilutedEps: { v: '1,234.5', y: '1,234.5' } }), '2025-11012': filing(S, { dilutedEps: { v: -10, y: 1300 } }), '2025-11011': filing(S, { dilutedEps: { v: 2000 } }) });
    assert.equal(at(r.quarters, '2025-03-31', 'dilutedEps').value, 1234.5);
    assert.equal(at(r.quarters, '2025-06-30', 'dilutedEps').value, -10);
    assert.equal(at(r.quarters, '2025-12-31', 'dilutedEps').gap, 'per-share-has-no-derived-quarter');
    assert.equal(at(r.years, '2025-12-31', 'dilutedEps').value, 2000);
  }, ['def.perShare ? parsePerShare : K.parseAmount', 'K.parseAmount'], ['if (!perShare) return', 'return']);

  // ── checks inside one report ───────────────────────────────────────────────────────────────────────────────
  const M = 1e6;
  await rule('checks: a sum that does not add up withholds the lines concerned and keeps the printed amounts as evidence', (S) => {
    const sheet = (assets) => ({ assets: { v: assets }, liabilities: { v: 40 * M }, equityTotal: { v: 60 * M }, cash: { v: M } });
    const l = pick(S, Object.entries(sheet(103 * M)).map(([n, c]) => by(n, c)));
    for (const n of ['assets', 'liabilities', 'equityTotal']) assert.equal(l[n].gap, 'assets-differ-from-liabilities-plus-equity');
    assert.deepEqual([l.assets.v, l.assets.raw.v, l.cash.v], [undefined, 103 * M, M]);
    assert.equal(pick(S, Object.entries(sheet(100 * M)).map(([n, c]) => by(n, c))).assets.v, 100 * M);
    // the year-to-date column counts as well
    const inc = pick(S, [by('revenue', { v: 10 * M, y: 30 * M }), by('costOfSales', { v: 4 * M, y: 12 * M }), by('grossProfit', { v: 6 * M, y: 25 * M })]);
    for (const n of ['revenue', 'costOfSales', 'grossProfit']) assert.equal(inc[n].gap, 'revenue-less-cost-differs-from-gross-profit');
    assert.equal(pick(S, [by('revenue', { v: 10 * M }), by('grossProfit', { v: 25 * M })]).grossProfit.v, 25 * M, 'only where all three exist');
    const eq = pick(S, [by('equityOwners', { v: 50 * M }), by('nonControllingEquity', { v: 5 * M }), by('equityTotal', { v: 60 * M })]);
    assert.deepEqual([eq.equityOwners.gap, eq.equityTotal.gap, eq.nonControllingEquity], ['equity-parts-differ-from-total', 'equity-parts-differ-from-total', undefined]);
    const ni = pick(S, [by('netIncomeOwners', { v: 5 * M }), by('nonControllingIncome', { v: -2 * M }), by('netIncomeTotal', { v: 5 * M })]);
    assert.equal(ni.netIncomeOwners.gap, 'net-income-parts-differ-from-total');
    assert.equal(pick(S, [by('netIncomeOwners', { v: 5 * M }), by('nonControllingIncome', { v: -2 * M }), by('netIncomeTotal', { v: 3 * M })]).netIncomeOwners.v, 5 * M);
  }, ['> printedUnit([sum, ...rest]);', '> Infinity;']);

  await rule('checks: one unit of the printed amounts is rounding, more is not', (S) => {
    const gap = (unit, off) => pick(S, [by('assets', { v: 101 * unit + off }), by('liabilities', { v: 41 * unit }), by('equityTotal', { v: 60 * unit })]).assets.gap;
    assert.deepEqual([gap(M, M), gap(1000, 1000), gap(1, 1)], [undefined, undefined, undefined]);
    assert.ok(gap(M, 2 * M) && gap(1000, 2000) && gap(1, 2));
    assert.ok(gap(M, 5000), 'amounts printed in thousands get no tolerance of a million');
  }, ['> printedUnit([sum, ...rest]);', '> 0;'], ['> printedUnit([sum, ...rest]);', '> 1e6;']);

  await rule('separate statements: the owners\' result is taken from the total and marked; in consolidated ones it is missing', (S) => {
    const rows = [by('netIncomeTotal', { v: 9, y: 9 })];
    assert.deepEqual(pick(S, rows, 'OFS').netIncomeOwners, { a: 'ifrs-full_ProfitLoss', v: 9, y: 9, from: 'netIncomeTotal' });
    assert.equal(pick(S, rows).netIncomeOwners.gap, 'missing');
    const c = at(read(S, { '2025-11013': filing(S, rows, 'OFS') }).quarters, '2025-03-31', 'netIncome');
    assert.deepEqual([c.value, c.basis, c.from], [9, 'OFS', 'netIncomeTotal']);
  }, ["basis === 'OFS' && ", '']);

  // ── reading ────────────────────────────────────────────────────────────────────────────────────────────────
  /** INVENTED year of one line: [Q1, H1, 9M, FY] columns; a missing entry is a missing report. */
  const year = (S, y, line, cols, { basis = [], extra = () => ({}) } = {}) => Object.fromEntries(['11013', '11012', '11014', '11011'].map((code, i) => [y + '-' + code,
    cols[i] && filing(S, { [line]: cols[i], ...extra(i) }, basis[i] || 'CFS', 'r' + y + code)]).filter(([, f]) => f));
  const ends = ['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31'];
  const shown = (S, reports, line) => { const q = read(S, reports).quarters; return ends.map((e) => { const r = q.find((x) => x.end === e); return !r ? 'absent' : r[line].gap || r[line].value; }); };

  await rule('income lines: chain rule of the revenue store, a loss and a negative fourth quarter are values', (S) => {
    const loss = year(S, 2025, 'operatingIncome', [{ v: 10, y: 10 }, { v: -30, y: -20 }, { v: 50, y: 30 }, { v: 5 }]);
    assert.deepEqual(shown(S, loss, 'operatingIncome'), [10, -30, 50, -25]);
    const chain = year(S, 2025, 'operatingIncome', [{ v: 10, y: 10 }, { v: 30, y: 90 }, { v: 50, y: 140 }, { v: 200 }]);
    assert.deepEqual(shown(S, chain, 'operatingIncome'), [10, 'ytd-chain-differs', 'earlier-ytd-chain-differs', 'year-chain-contradiction']);
    // printed in millions: a rounding of one million on a small year to date is no contradiction
    const small = year(S, 2025, 'operatingIncome', [{ v: 300 * M, y: 300 * M }, { v: -100 * M, y: 201 * M }]);
    assert.equal(shown(S, small, 'operatingIncome')[1], -100 * M);
    const c = at(read(S, loss).quarters, '2025-12-31', 'operatingIncome');
    assert.deepEqual([c.derived, c.basis, c.account, c.start, c.end, c.receipts], [true, 'CFS', 'dart_OperatingIncomeLoss', '2025-10-01', '2025-12-31', ['r202511011', 'r202511014']]);
  }, ['{ signed, step: printedUnit }', '{}'], ['{ signed, step: printedUnit }', '{ signed }']);

  await rule('cash flow: quarter = year to date minus the previous one; a missing report, another basis or account is a gap', (S) => {
    const cols = [{ v: 10 }, { v: 25 }, { v: 45 }, { v: 40 }];
    assert.deepEqual(shown(S, year(S, 2025, 'operatingCashFlow', cols), 'operatingCashFlow'), [10, 15, 20, -5]);
    assert.deepEqual(shown(S, year(S, 2025, 'operatingCashFlow', [cols[0], null, cols[2]]), 'operatingCashFlow'), [10, 'absent', 'no-previous-report', 'absent']);
    assert.equal(shown(S, year(S, 2025, 'operatingCashFlow', cols, { basis: ['OFS'] }), 'operatingCashFlow')[1], 'basis-mixed');
    const label = [row('CF', '-표준계정코드 미사용-', { v: 25 }, { account_nm: '영업활동 현금흐름' })];
    assert.equal(shown(S, { ...year(S, 2025, 'operatingCashFlow', cols), '2025-11012': filing(S, label) }, 'operatingCashFlow')[1], 'account-mixed');
  }, ['value: now.ytd - prev.ytd', 'value: now.ytd'], ["prev.basis !== now.basis ? 'basis-mixed'", "false ? ''"], ["prev.account !== now.account ? 'account-mixed'", "false ? ''"]);

  await rule('cash flow period (assumption): two different columns are cash-flow-period-unclear, never a guess', (S) => {
    assert.deepEqual(shown(S, year(S, 2025, 'operatingCashFlow', [{ v: 10, y: 10 }, { v: 15, y: 25 }, { v: 45 }]), 'operatingCashFlow').slice(0, 3),
      [10, 'cash-flow-period-unclear', 'previous-cash-flow-period-unclear']);
  }, ['o.value !== null && o.ytd !== null && o.value !== o.ytd', 'false']);

  await rule('cash flow period (assumption): an amount paid that falls during the year withholds the whole cash flow of that report', (S) => {
    const capex = [20, 50, 30]; // 30 after 50 cannot be the year to date
    const r = year(S, 2025, 'operatingCashFlow', [{ v: 10 }, { v: 25 }, { v: 45 }, { v: 60 }], { extra: (i) => (capex[i] ? { capex: { v: -capex[i] } } : {}) });
    assert.deepEqual(shown(S, r, 'operatingCashFlow'), [10, 15, 'cash-flow-period-unclear', 'previous-cash-flow-period-unclear']);
    assert.deepEqual(shown(S, r, 'capex').slice(0, 3), [20, 30, 'cash-flow-period-unclear']);
    // a year below its nine months speaks against the nine-month report, the year itself stays
    const low = read(S, year(S, 2025, 'capex', [{ v: 1 }, { v: 2 }, { v: 9 }, { v: 5 }]));
    assert.deepEqual([at(low.quarters, '2025-09-30', 'capex').gap, at(low.years, '2025-12-31', 'capex').value], ['cash-flow-period-unclear', 5]);
  }, ['out.add(key.endsWith', 'void (key.endsWith']);

  await rule('signs: stored as filed, purchases, dividends and repurchases read as positive amounts paid', (S) => {
    for (const n of ['capex', 'intangiblesBought', 'dividendsPaid', 'repurchases']) {
      const r = year(S, 2025, n, [{ v: -10 }, { v: 25 }]);
      assert.equal(r['2025-11013'][0].lines[n].v, -10, 'raw sign in the store');
      assert.deepEqual(shown(S, r, n).slice(0, 2), [10, 15]);
    }
    assert.equal(shown(S, year(S, 2025, 'operatingCashFlow', [{ v: -10 }]), 'operatingCashFlow')[0], -10);
  }, ['ytd: outflow ? Math.abs(ytd) : ytd', 'ytd']);

  await rule('free cash flow: operating cash flow minus PPE purchases, only with both for the same period', (S) => {
    const r = read(S, year(S, 2025, 'operatingCashFlow', [{ v: 10 }, { v: 25 }, { v: 45 }, { v: 60 }], { extra: (i) => (i === 1 ? {} : { capex: { v: -4 * (i + 1) } }) }));
    assert.equal(at(r.quarters, '2025-03-31', 'freeCashFlow').value, 6);
    assert.equal(at(r.quarters, '2025-06-30', 'freeCashFlow').gap, 'capex:missing');
    assert.equal(at(r.years, '2025-12-31', 'freeCashFlow').value, 44);
  }, ["capex.gap ? 'capex:' + capex.gap : null", 'null'], ['ocf.value - capex.value', 'ocf.value + capex.value']);

  const nine = [{ v: 10, y: 10 }, { v: 10, y: 20 }, { v: 10, y: 30 }, { v: 44 }];
  await rule('Q4: a later report that prints other nine months withholds it, the same nine months confirm it, none leaves a note', (S) => {
    for (const line of ['revenue', 'operatingCashFlow']) {
      const cash = line === 'operatingCashFlow';
      const cols = cash ? nine.map((c) => ({ v: c.y ?? c.v })) : nine;
      const q4 = (later, basis) => at(read(S, { ...year(S, 2025, line, cols), ...(later && { '2026-11014': filing(S, { [line]: later }, basis) }) }).quarters, '2025-12-31', line);
      const now = cash ? { v: 50 } : { v: 20, y: 50 };
      assert.deepEqual([q4().value, q4().note], [14, 'scope-unconfirmed']);
      assert.deepEqual([q4({ ...now, py: 30 }).value, q4({ ...now, py: 30 }).note], [14, undefined]);
      assert.deepEqual([q4({ ...now, py: 25 }).value, q4({ ...now, py: 25 }).gap], [null, 'nine-months-restated']);
      assert.equal(q4(now).note, 'scope-unconfirmed', 'a report without the column confirms nothing');
      assert.equal(q4({ ...now, py: 30 }, 'OFS').note, 'scope-unconfirmed', 'another basis confirms nothing');
      // the first quarter and the half year of the next year show a restatement months before its Q3 report
      const early = (reports) => at(read(S, { ...year(S, 2025, line, cols), ...Object.fromEntries(Object.entries(reports).map(([k, c]) => ['2026-' + k, filing(S, { [line]: c })])) }).quarters, '2025-12-31', line);
      const q1 = (n) => (cash ? { v: 12, py: n } : { v: 12, y: 12, pq: n, py: n }), half = (n) => (cash ? { v: 24, py: n } : { v: 12, y: 24, py: n });
      assert.deepEqual([early({ 11013: q1(8) }).value, early({ 11013: q1(8) }).gap], [null, 'first-quarter-restated']);
      assert.deepEqual([early({ 11012: half(18) }).value, early({ 11012: half(18) }).gap], [null, 'half-year-restated']);
      assert.equal(early({ 11013: q1(8), 11014: { ...now, py: 30 } }).gap, 'first-quarter-restated', 'any restated part withholds it');
      assert.deepEqual([early({ 11013: q1(10), 11012: half(20) }).value, early({ 11013: q1(10), 11012: half(20) }).note], [14, 'scope-unconfirmed'], 'the same half year does not confirm nine months');
    }
    const fcf = read(S, year(S, 2025, 'operatingCashFlow', [1, 2, 3, 9].map((v) => ({ v })), { extra: (i) => ({ capex: { v: i + 1 } }) }));
    assert.deepEqual([at(fcf.quarters, '2025-12-31', 'freeCashFlow').value, at(fcf.quarters, '2025-12-31', 'freeCashFlow').note], [5, 'scope-unconfirmed']);
  }, ['if (differs(again.value, own)) return', 'if (false) return'], [", ['-11012', 'half-year-restated']", ''], [", ['-11013', 'first-quarter-restated']", ''],
    ["if (code === '-11014') confirmed", 'confirmed'], ["note: 'scope-unconfirmed'", 'note: undefined']);

  await rule('a firm that moves from separate to consolidated statements: no figure and no comparison across the two', (S) => {
    for (const [line, cols] of [['revenue', nine], ['operatingCashFlow', nine.map((c) => ({ v: c.y ?? c.v }))]]) {
      const r = read(S, { ...year(S, 2025, line, cols, { basis: ['OFS', 'OFS', 'OFS', 'CFS'] }), '2026-11013': filing(S, { [line]: { v: 30, y: 30, pq: 15, py: 15 } }) });
      assert.equal(at(r.quarters, '2025-12-31', line).gap, 'basis-mixed');
      const q1 = at(r.quarters, '2025-03-31', line), now = at(r.quarters, '2026-03-31', line);
      assert.deepEqual([q1.basis, q1.value, q1.asRestated], ['OFS', 10, undefined], 'the other basis is no restatement');
      assert.deepEqual([now.basis, now.growth.value], ['CFS', 100], 'growth stays inside the consolidated report');
    }
  }, ['a.basis === b.basis && a.account === b.account', 'a.account === b.account']);

  await rule('growth: the two columns of the same report, never two reports; a derived quarter has none', (S) => {
    const reports = { ...year(S, 2025, 'revenue', [{ v: 80, y: 80 }, { v: 90, y: 170 }, { v: 100, y: 270 }, { v: 400, p: 200 }]), '2026-11013': filing(S, { revenue: { v: 120, y: 120, pq: 60, py: 60 } }) };
    const r = read(S, reports);
    const q1 = at(r.quarters, '2026-03-31', 'revenue');
    assert.deepEqual([q1.yearBefore, q1.growth.value], [{ value: 60, column: 'comparison column of the same report' }, 100]);
    assert.equal(at(r.years, '2025-12-31', 'revenue').growth.value, 100);
    assert.equal(at(r.quarters, '2025-12-31', 'revenue').gap, 'first-quarter-restated', '80 filed, 60 printed a year later');
    const { '2026-11013': _later, ...unrestated } = reports;
    assert.equal(at(read(S, unrestated).quarters, '2025-12-31', 'revenue').growth.gap, 'derived-quarter-has-no-comparison-column');
    assert.equal(at(r.quarters, '2025-03-31', 'revenue').growth.gap, 'no-comparison-column');
    const op = (pq) => at(read(S, { '2026-11013': filing(S, { operatingIncome: { v: 5, y: 5, pq, py: pq } }) }).quarters, '2026-03-31', 'operatingIncome').growth;
    assert.equal(op(-5).gap, 'year-before-not-positive');
    // zero is a filed amount, not a gap, but no base for a growth rate
    assert.equal(op(0).gap, 'year-before-not-positive');
    const zero = read(S, year(S, 2025, 'revenue', [{ v: 0, y: 0, pq: 4, py: 4 }, { v: 0, y: 0 }, { v: 0, y: 0 }, { v: 0 }])).quarters;
    assert.deepEqual(zero.map((q) => q.revenue.value), [0, 0, 0, 0]);
    assert.equal(at(zero, '2025-03-31', 'revenue').growth.value, -100);
    // three months against three months, not against the year to date
    assert.equal(at(read(S, { '2026-11012': filing(S, { revenue: { v: 30, y: 50, pq: 15, py: 45 } }) }).quarters, '2026-06-30', 'revenue').growth.value, 100);
  }, ['let n = toDate ? o.py : o.pq;', 'let n = o.py;'], ['prior.value > 0 ?', 'true ?']);

  await rule('a past period: the figure as first filed and as restated one year later, when they differ by more than rounding', (S) => {
    const of = (pq) => at(read(S, { '2025-11013': filing(S, { revenue: { v: 80 * M, y: 80 * M } }), '2026-11013': filing(S, { revenue: { v: 90 * M, y: 90 * M, pq, py: pq } }, 'CFS', 'later') }).quarters, '2025-03-31', 'revenue');
    const c = of(70 * M);
    assert.deepEqual([c.value, c.asFirstFiled, c.asRestated], [80 * M, 80 * M, { value: 70 * M, report: '2026-11013', receipts: ['later'] }]);
    assert.equal(of(81 * M).asRestated, undefined, 'one printed unit is rounding');
    const y = read(S, { '2025-11011': filing(S, { capex: { v: -80 } }), '2026-11011': filing(S, { capex: { v: -90, p: -70 } }) }).years[1].capex;
    assert.deepEqual([y.value, y.asRestated.value, y.asRestated.report], [80, 70, '2026-11011']);
  }, ['again.value !== null && differs(again.value, c.value)', 'false'], ['again.value !== null && differs(again.value, c.value)', 'again.value !== null && again.value !== c.value']);

  await rule('balance sheet: the figure at the period end beside the previous year end; names as in lib/official-snapshot.js', (S) => {
    const r = read(S, { '2026-11014': filing(S, { assets: { v: 10, p: 7 }, equityOwners: { v: 6 }, equityTotal: { v: 8 } }) });
    const b = r.balance[0];
    assert.deepEqual([b.assets.value, b.assets.yearBefore.value, b.assets.growth, b.assets.end, b.assets.start], [10, 7, undefined, '2026-09-30', undefined]);
    assert.deepEqual([b.equity.value, b.equityTotal.value], [6, 8]);
    for (const n of ['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'operatingCashFlow', 'capex', 'freeCashFlow', 'dividendsPaid', 'repurchases', 'sellingGeneralAdministrative']) assert.ok(r.quarters[0][n], n);
    for (const n of ['cash', 'receivables', 'netPPE', 'currentAssets', 'currentLiabilities', 'liabilities']) assert.ok(b[n], n);
    assert.equal(b.totalDebt, undefined, 'borrowings only in their printed parts');
  }, ["equityOwners: 'equity'", "equityTotal: 'equity'"]);

  await rule('December fiscal years only, and none after a changed year end', (S) => {
    const c = { reports: { '2026-11013': filing(S, { revenue: { v: 1, y: 1 } }) } };
    assert.deepEqual([S.readStatements(c, { accMt: '03' }), S.readStatements(c, { accMt: '12', yearEnd: { seen: [] } }), S.readStatements(undefined, DEC)].map((r) => [r.status, r.quarters.length]),
      [['non-december-fy', 0], ['fiscal-year-end-changed', 0], ['not-fetched', 0]]);
  }, ["firm.accMt !== '12'", 'false'], ['if (firm.yearEnd)', 'if (false)']);

  // ── fetch script ───────────────────────────────────────────────────────────────────────────────────────────
  const KEY = 'e'.repeat(8) + '0123456789abcdef0123456789abcdef'; // 40 characters, not a real key
  const setUp = () => {
    const dir = tmp(), day = path.join(dir, 'board', '2026-12-18');
    fs.mkdirSync(day, { recursive: true });
    fs.writeFileSync(path.join(day, 'x.json'), JSON.stringify({ cohort: { profitable: [{ ticker: '000660.KS', pit: null }] } }));
    const file = path.join(dir, 'revenue.json');
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, market: 'KR', tickers: { '000660.KS': { corpCode: '00164779', name: 'x', mapping: 'direct' } }, fetchState: {}, sources: {},
      companies: { '00164779': { accMt: '12', reports: {} } } }));
    const calls = [];
    const go = (iso, change = (l) => l, extra = {}) => F.main({ argv: [], key: KEY, liveStore: file, boardDir: day, pauseMs: 0, now: () => new Date(iso), log: () => {},
      getBuffer: async () => { throw new Error('mapping is complete'); },
      getJson: async (u) => {
        const q = new URL(u).searchParams, name = `hynix-${q.get('bsns_year')}-${q.get('reprt_code')}-cfs`;
        if (u.includes('company.json')) return { status: '000', acc_mt: '12' };
        calls.push(name);
        if (q.get('fs_div') !== 'CFS' || !fs.existsSync(path.join(__dirname, 'fixtures', 'kr-dart', name + '.json'))) return { status: '013' };
        const j = fx('kr-dart/' + name);
        return { ...j, list: change(j.list) };
      }, ...extra });
    return { file, second: F.statementsFileOf(file), go, calls, json: (f) => JSON.parse(fs.readFileSync(f, 'utf8')) };
  };

  await t('fetch: the same answers fill both stores, the revenue store gets nothing new, a re-read only appends', async () => {
    const s = setUp();
    assert.equal((await s.go('2026-12-19T13:00:00Z')).exitCode, 0);
    const a = s.json(s.file), b = s.json(s.second);
    assert.equal(s.calls.length, 10, 'seven reports, three of them asked again as separate statements: no call for the statements');
    assert.deepEqual(Object.keys(b.companies['00164779'].reports).sort(), Object.keys(a.companies['00164779'].reports).sort());
    const o = a.companies['00164779'].reports['2026-11014'][0], p = b.companies['00164779'].reports['2026-11014'][0];
    assert.deepEqual(Object.keys(o).sort(), ['account', 'basis', 'confirmedBy', 'sjDiv', 'value', 'ytd']);
    assert.deepEqual([p.basis, p.lines.grossProfit.v, p.confirmedBy], ['CFS', 89652936000000, o.confirmedBy]);
    assert.ok(!Object.values(a.sources)[0].statements && !JSON.stringify(a).includes('GrossProfit'));
    assert.ok(!fs.readFileSync(s.second, 'utf8').includes(KEY));
    const r = X.readStatements(b.companies['00164779'], a.companies['00164779']);
    assert.equal(at(r.quarters, '2026-09-30', 'grossProfit').value, 89652936000000);
    // INVENTED change of one amount 40 days later; an unreadable statement cell is a gap and no failed call
    const changed = await s.go('2027-01-28T13:00:00Z', (l) => l.map((x) => (x.account_id === 'ifrs-full_Assets' ? { ...x, thstrm_amount: 'x' } : x)));
    assert.equal(changed.failures, 0);
    const list = s.json(s.second).companies['00164779'].reports['2026-11014'];
    assert.deepEqual([list.length, list[0].lines.assets.v, list[1].lines.assets.gap], [2, 391800038000000, 'unreadable']);
    assert.equal(s.json(s.file).companies['00164779'].reports['2026-11014'].length, 1, 'the revenue did not change');
    const lost = s.json(s.second); lost.companies['00164779'].reports['2026-11014'].pop();
    assert.throws(() => assertAppendOnly(s.json(s.second), lost), /append-only/);
  });

  await t('fetch: --store-out moves both stores; the statements are on disk before the revenue store is written', async () => {
    const s = setUp(), out = path.join(tmp(), 'revenue.json');
    fs.mkdirSync(out); // a directory in the way: the second write fails
    await assert.rejects(s.go('2026-12-19T13:00:00Z', undefined, { storeOut: out }));
    assert.ok(fs.existsSync(F.statementsFileOf(out)) && !fs.existsSync(s.second));
  });

  await t('fetch: the key never reaches the statement store', async () => {
    const s = setUp();
    await assert.rejects(s.go('2026-12-19T13:00:00Z', (l) => l.map((x) => ({ ...x, rcept_no: KEY }))), /key found/);
    assert.ok(!fs.existsSync(s.second));
  });

  await t('fetch: the write path runs both guards on the statement store too, before either store is written', async () => {
    const Q = require('../lib/exchange-quarter-store.js'), K = require('../lib/kr-dart-quarters.js');
    for (const [mod, name, mine] of [[Q, 'assertAppendOnly', (prev, next) => /statement lines/.test(next.source)], [K, 'assertNoKey', (text, key, where) => /-statements\.json$/.test(where)]]) {
      const s = setUp(), old = fs.readFileSync(s.file, 'utf8'), real = mod[name];
      mod[name] = (...args) => { if (mine(...args)) throw new Error('statement guard ' + name); return real(...args); };
      try { await assert.rejects(s.go('2026-12-19T13:00:00Z'), new RegExp('statement guard ' + name)); } finally { mod[name] = real; }
      assert.deepEqual([fs.existsSync(s.second), fs.readFileSync(s.file, 'utf8')], [false, old], name + ' runs before both writes');
    }
  });

  // ── coverage report ────────────────────────────────────────────────────────────────────────────────────────
  await t('coverage: listings and firms with a value and per named gap add up to the board; board gross profit within 1 %', () => {
    const pit = (gp) => ({ grossProfitQ: gp.map((n) => n / 1000), grossProfitQEnds: ['2026-09-30', '2026-06-30'], reportingCurrencyOriginal: 'KRW', fxRateApplied: 0.001 });
    const rows = new Map([['000010.KS', { pit: pit([100, 50]) }], ['000015.KS', { pit: pit([110, 50]) }], ['000020.KS', { pit: pit([7, 7]) }], ['000030.KS', { pit: null }], ['000040.KS', { pit: null }]]);
    const mapped = (corpCode) => ({ corpCode });
    const store = { tickers: { '000010.KS': mapped('A'), '000015.KS': mapped('A'), '000020.KS': mapped('B'), '000030.KS': mapped('C') }, companies: { A: DEC, B: DEC, C: { accMt: '03' } } };
    const statements = { companies: { A: { reports: { '2026-11014': filing(X, { grossProfit: { v: 100, y: 300 } }) } }, B: { reports: { '2026-11014': filing(X, {}) } }, C: { reports: {} } } };
    const res = R.statementCoverage(store, statements, rows);
    assert.deepEqual([res.listings, res.firms], [5, 4]);
    const c = res.lines.grossProfit['2026-09-30'];
    assert.deepEqual(c, { value: { listings: 2, firms: 1 }, gaps: { missing: { listings: 1, firms: 1 }, 'non-december-fy': { listings: 1, firms: 1 }, unmatched: { listings: 1, firms: 1 } } });
    assert.ok(res.lines.assets['at 2026-09-30'] && !res.lines.assets['2026-09-30']);
    assert.deepEqual(res.grossProfit.cells, { agree: 1, 'board-only': 3, disagree: 1, 'dart-gap': 1 });
    assert.deepEqual(res.grossProfit.disagree.map((d) => d.ticker), ['000015.KS']);
  });

  // ── guards on the repository ───────────────────────────────────────────────────────────────────────────────
  const allowed = new Set(['lib/kr-dart-statements.js', 'scripts/fetch-kr-dart-quarters.js', 'scripts/kr-dart-shadow-report.js', '.github/workflows/kr-dart-quarters.yml',
    'tests/kr-dart-statements.test.js', 'tests/fixtures/yahoo-q4-reader-policy.json']);
  /** Tracked program, workflow, page and config files that name the store, its library or its path function. */
  const readers = (root, files) => files.filter((rel) => /\.(js|cjs|mjs|ts|py|ya?ml|sh|ps1|html)$|^(configs|protocol|tests\/fixtures)\/.*\.json$|^[^/]+\.json$/.test(rel) && !allowed.has(rel))
    .filter((rel) => fs.existsSync(path.join(root, rel)))
    .filter((rel) => /kr-statements|kr-dart-statements|statementsFileOf|statementCoverage/.test(fs.readFileSync(path.join(root, rel), 'utf8').replace(/['"`]\s*\+\s*['"`]/g, '')));

  await t('shadow guard: no scoring, export or board file reads the statement store; red on a copy that does', () => {
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
    for (const known of ['src/scoring/run-screener.js', 'pull-yahoo.js', 'lib/exchange-quarter-check.js']) assert.ok(files.includes(known) && fs.existsSync(path.join(ROOT, known)), known);
    assert.deepEqual(readers(ROOT, files), [], 'the store is no longer a shadow: this needs the formula path first');
    const dir = tmp(), rel = 'src/scoring/probe.js';
    fs.mkdirSync(path.join(dir, 'src/scoring'), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), "const f = 'ordinary.json';\n");
    assert.deepEqual(readers(dir, [rel]), []);
    for (const line of ["const f = 'external-data/exchange-quarters/kr-statements.json';", "const f = 'kr-' + 'statements.json';", "require('../../lib/kr-dart-statements.js');"]) {
      fs.writeFileSync(path.join(dir, rel), line + '\n');
      assert.deepEqual(readers(dir, [rel]), [rel], 'RED on purpose: ' + line);
    }
  });

  await t('workflow: the statement store is committed with the revenue store, each on its own add line; red on a copy without it', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'kr-dart-quarters.yml'), 'utf8').replace(/\r\n/g, '\n');
    const name = path.basename(F.statementsFileOf(F.LIVE_STORE));
    const line = `\n          git add external-data/exchange-quarters/${name} 2>/dev/null || true\n`;
    const guard = (text) => { const at = text.indexOf(line); assert.ok(at > 0 && at < text.indexOf('git commit -m "chore: kr-dart-quarters store')); };
    guard(wf);
    assert.throws(() => guard(wf.replace(line, '\n')));
  });

  assert.deepEqual(hashes(), before, 'a live file changed during the test');
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
