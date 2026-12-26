'use strict';
// tests/kr-dart-statements.test.js — standalone runner (node tests/kr-dart-statements.test.js, exit 0/1).
// The second OpenDART shadow store: lib/kr-dart-statements.js, its wiring in scripts/fetch-kr-dart-quarters.js and the
// coverage part of scripts/kr-dart-shadow-report.js. Offline, writes only to temp directories, live files unchanged.
// REAL rows: tests/fixtures/kr-dart, tests/fixtures/kr-opendart-hynix-fy2025.json, external-data/kr-secannual.json.
// INVENTED rows: everything built with row(), filing() or year() below, with small made-up amounts, and every board row.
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
const row = (sj, id, c, extra = {}) => ({ rcept_no: '20990101000001', thstrm_nm: '제 9 기', sj_div: sj, account_id: id, account_nm: '', currency: 'KRW',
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

  await t('LINES: statement, ids, labels and sign of every line, written out; the ids seen in a real answer are exactly those of the fixtures', () => {
    const table = {
      revenue: ['IS', ['ifrs-full_Revenue'], ['매출액', '수익(매출액)', '매출', '영업수익']],
      costOfSales: ['IS', ['ifrs-full_CostOfSales'], ['매출원가']],
      grossProfit: ['IS', ['ifrs-full_GrossProfit'], ['매출총이익'], 'signed'],
      operatingIncome: ['IS', ['dart_OperatingIncomeLoss', 'ifrs-full_ProfitLossFromOperatingActivities'], ['영업이익'], 'signed'],
      netIncomeOwners: ['IS', ['ifrs-full_ProfitLossAttributableToOwnersOfParent'], ['지배기업의소유주에게귀속되는당기순이익'], 'signed'],
      netIncomeTotal: ['IS', ['ifrs-full_ProfitLoss'], ['당기순이익'], 'signed'],
      sellingGeneralAdministrative: ['IS', ['dart_TotalSellingGeneralAdministrativeExpenses'], ['판매비와관리비', '판매비및관리비', '판매비및일반관리비']],
      dilutedEps: ['IS', ['ifrs-full_DilutedEarningsLossPerShare'], ['희석주당이익'], 'signed perShare'],
      operatingCashFlow: ['CF', ['ifrs-full_CashFlowsFromUsedInOperatingActivities'], ['영업활동현금흐름', '영업활동으로인한현금흐름', '영업활동순현금흐름', '영업활동으로인한순현금흐름'], 'signed'],
      capex: ['CF', ['ifrs-full_PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'], ['유형자산의취득', '유형자산취득'], 'outflow parts'],
      intangiblesBought: ['CF', ['ifrs-full_PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities'], ['무형자산의취득', '무형자산취득'], 'outflow parts'],
      dividendsPaid: ['CF', ['ifrs-full_DividendsPaidClassifiedAsFinancingActivities'], ['배당금의지급', '배당금지급', '배당금의지급액', '배당금지급액'], 'outflow parts'],
      repurchases: ['CF', ['ifrs-full_PaymentsToAcquireOrRedeemEntitysShares'], ['자기주식의취득', '자기주식취득'], 'outflow parts'],
      openingCash: ['CF', ['dart_CashAndCashEquivalentsAtBeginningOfPeriodCf'], ['기초현금및현금성자산', '기초의현금및현금성자산'], 'proof'],
      assets: ['BS', ['ifrs-full_Assets'], ['자산총계']],
      currentAssets: ['BS', ['ifrs-full_CurrentAssets'], ['유동자산']],
      cash: ['BS', ['ifrs-full_CashAndCashEquivalents'], ['현금및현금성자산']],
      receivables: ['BS', ['ifrs-full_CurrentTradeReceivables', 'dart_ShortTermTradeReceivable'], ['매출채권']],
      netPPE: ['BS', ['ifrs-full_PropertyPlantAndEquipment'], ['유형자산']],
      liabilities: ['BS', ['ifrs-full_Liabilities'], ['부채총계']],
      currentLiabilities: ['BS', ['ifrs-full_CurrentLiabilities'], ['유동부채']],
      equityOwners: ['BS', ['ifrs-full_EquityAttributableToOwnersOfParent'], ['지배기업의소유주에게귀속되는자본', '지배기업소유주지분'], 'signed'],
      equityTotal: ['BS', ['ifrs-full_Equity'], ['자본총계'], 'signed'],
      shortTermBorrowings: ['BS', ['ifrs-full_ShorttermBorrowings'], ['단기차입금']],
      longTermBorrowingsCurrentPortion: ['BS', ['ifrs-full_CurrentPortionOfLongtermBorrowings'], ['유동성장기차입금']],
      longTermBorrowings: ['BS', ['ifrs-full_LongtermBorrowings'], ['장기차입금']],
      currentBonds: ['BS', ['ifrs-full_CurrentBondsIssuedAndCurrentPortionOfNoncurrentBondsIssued'], []],
      nonCurrentBonds: ['BS', ['ifrs-full_NoncurrentPortionOfNoncurrentBondsIssued'], ['사채']],
      nonControllingEquity: ['BS', ['ifrs-full_NoncontrollingInterests'], ['비지배지분'], 'helper signed'],
      nonControllingIncome: ['IS', ['ifrs-full_ProfitLossAttributableToNoncontrollingInterests'], ['비지배지분에귀속되는당기순이익'], 'helper signed'],
    };
    assert.deepEqual(Object.fromEntries(Object.entries(X.LINES).map(([n, { sj, ids, names, ...flags }]) => [n, [sj[0], [...ids], [...names], ...(Object.keys(flags).length ? [Object.keys(flags).sort().join(' ')] : [])]])),
      Object.fromEntries(Object.entries(table).map(([n, [sj, ids, names, flags]]) => [n, [sj, ids, names, ...(flags ? [flags.split(' ').sort().join(' ')] : [])]])));
    const real = ['kr-opendart-hynix-fy2025', ...['2025-11011', '2026-11012', '2026-11013', '2026-11014'].map((k) => 'kr-dart/hynix-' + k + '-cfs')].flatMap((n) => fx(n).list);
    const seen = Object.values(X.LINES).flatMap(({ sj, ids }) => ids.filter((id) => real.some((r) => r.account_id === id && sj.includes(r.sj_div))));
    assert.deepEqual([...X.SEEN_IDS].sort(), seen.sort());
    assert.equal(X.unprovenIds().revenue, undefined);
    assert.deepEqual([X.unprovenIds().capex, X.unprovenIds().operatingIncome], [table.capex[1], ['ifrs-full_ProfitLossFromOperatingActivities']]);
  });

  const own = (sj, nm, c) => row(sj, '-표준계정코드 미사용-', c, { account_nm: nm });
  await rule('rows of one line: the first id names the account, a label counts without an id; rows that contradict each other are a gap', (S) => {
    const two = (v) => [row('IS', 'ifrs-full_ProfitLossFromOperatingActivities', { v }), row('IS', 'dart_OperatingIncomeLoss', { v: 5 })];
    assert.deepEqual(pick(S, two(5)).operatingIncome, { a: 'dart_OperatingIncomeLoss', v: 5 });
    assert.equal(pick(S, two(900)).operatingIncome.gap, 'ambiguous');
    assert.equal(pick(S, two(900).slice(0, 1)).operatingIncome.v, 900);
    assert.deepEqual(pick(S, [own('IS', 'Ⅳ. 영업이익 (손실)', { v: 7 })]).operatingIncome, { a: '영업이익', v: 7 });
    assert.deepEqual(pick(S, [own('IS', '분기순이익', { v: 7 })]).netIncomeTotal, { a: '당기순이익', v: 7 }, 'one account name in all reports of a year');
    // the id on a sub-line, the total under the firm's own id
    assert.equal(pick(S, [own('IS', '매출액', { v: 100 }), row('IS', 'ifrs-full_Revenue', { v: 30 }, { account_nm: '제품매출' })]).revenue.gap, 'ambiguous');
    assert.equal(pick(S, [own('IS', '매출액', { v: 30 }), row('IS', 'ifrs-full_Revenue', { v: 30 })]).revenue.v, 30);
  }, ['def.ids.find((i)', '[...def.ids].reverse().find((i)'], ['.replace(/\\([△▲-]?손실\\)/g, \'\')', ''], [".replace(/(분기|반기)순/, '당기순')", ''],
    ['def.ids.includes(r.account_id)), ...named])]', 'def.ids.includes(r.account_id)), ...(id ? [] : named)])]']);

  await rule('a label on another standard id is a gap that names the id: a wider, narrower or unchecked quantity', (S) => {
    const on = (id, nm) => pick(S, [row('BS', id, { v: 500 }, { account_nm: nm })]);
    assert.deepEqual(on('ifrs-full_TradeAndOtherCurrentReceivables', '매출채권').receivables, { gap: 'label-on-other-id', a: 'ifrs-full_TradeAndOtherCurrentReceivables' });
    assert.equal(on('ifrs-full_NoncurrentTradeReceivables', '매출채권').receivables.gap, 'label-on-other-id');
    assert.equal(on('ifrs-full_CurrentBondsIssued', '사채').nonCurrentBonds.gap, 'label-on-other-id');
    assert.equal(on('dart_Something', '유형자산').netPPE.gap, 'label-on-other-id');
    assert.equal(on('entity00164779_x', '유형자산').netPPE.v, 500, 'the firm\'s own element says nothing else');
  }, ['if (other) return', 'if (false) return']);

  await rule('a label that names a loss: the sign is unclear, with or without the id', (S) => {
    const l = pick(S, [row('IS', 'dart_OperatingIncomeLoss', { v: 500 }, { account_nm: '영업손실' }), row('IS', 'ifrs-full_ProfitLoss', { v: 400 }, { account_nm: '당기순손실' }), row('IS', 'ifrs-full_GrossProfit', { v: 3 }, { account_nm: '매출총이익(손실)' })]);
    assert.deepEqual([l.operatingIncome, l.netIncomeTotal.gap, l.grossProfit.v], [{ gap: 'sign-unclear', raw: { a: 'dart_OperatingIncomeLoss', v: 500 } }, 'sign-unclear', 3]);
    assert.equal(pick(S, [own('IS', '영업손실', { v: 7 })]).operatingIncome.gap, 'missing');
  }, ["includes('손실')", "includes('nothing')"]);

  await rule('purchases printed in parts beside the line are a gap, by label or by id; an empty part is none', (S) => {
    const with_ = (line, ...rows) => pick(S, [by(line, { v: -40 }, { account_nm: 'x' }), ...rows])[line];
    assert.deepEqual(with_('capex', own('CF', '건설중인자산의 취득', { v: -300 })), { gap: 'printed-in-parts', part: '건설중인자산의취득', raw: { a: 'ifrs-full_PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities', v: -40 } });
    assert.equal(with_('capex', row('CF', 'dart_PurchaseOfLand', { y: -60 })).part, 'dart_PurchaseOfLand');
    assert.equal(with_('intangiblesBought', own('CF', '개발비의 증가', { v: -3 })).gap, 'printed-in-parts');
    assert.equal(with_('capex', own('CF', '토지의 취득', { v: 0 }), own('CF', '토지의 처분', { v: 9 }), own('CF', '개발비의 증가', { v: -3 })).v, -40);
    // unknown to every list: a gap for both kinds of purchase
    for (const nm of ['금빛의 취득', '입목의 매입', '기타비유동자산의 구입']) for (const line of ['capex', 'intangiblesBought']) assert.equal(with_(line, own('CF', nm, { v: -60 })).gap, 'printed-in-parts', nm);
    assert.equal(with_('capex', row('CF', 'dart_PurchaseOfShips', { v: -60 })).gap, 'printed-in-parts');
    // every word and id of the lists, written out: its own line sees a part, the other one does not
    const plant = '유형자산 토지 건물 구축물 기계 차량 공구 기구 비품 집기 시설 설비 금형 선박 항공기 건설중인자산'.split(' '), intangible = '무형자산 영업권 개발비 개발중인자산 산업재산권 특허권 저작권 소프트웨어 회원권'.split(' ');
    const plantIds = 'Land Building Structure Machinery Vehicle Tool Fixture OfficeEquipment ConstructionInProgress OtherPropertyPlantAndEquipment'.split(' ');
    const intangibleIds = 'Development IndustrialProperty Patent Software ComputerSoftware Membership OtherIntangibleAssets Goodwill'.split(' ');
    const is = (words, make, yes, no) => { for (const w of words) assert.deepEqual([with_(yes, make(w)).gap, with_(no, make(w)).gap], ['printed-in-parts', undefined], w); };
    const more = (w) => own('CF', '기타의' + w + '의 증가', { v: -60 }), bought = (w) => row('CF', 'dart_PurchaseOf' + w, { v: -60 });
    is(plant, more, 'capex', 'intangiblesBought'); is(plantIds, bought, 'capex', 'intangiblesBought');
    is(intangible, more, 'intangiblesBought', 'capex'); is(intangibleIds, bought, 'intangiblesBought', 'capex');
    assert.equal(with_('capex', own('CF', '유무형자산의 취득', { v: -9 })).gap, 'printed-in-parts', 'both kinds in one row');
    const else_ = ['기타포괄손익-공정가치측정금융자산의 취득', '단기금융상품의 취득', '파생상품의 취득', '투자자산의 취득', '투자부동산의 취득', '매도가능증권의 취득', '상장주식의 취득', '전환우선주의 취득', '출자금의 취득', '전환사채의 취득', '국공채의 취득',
      '대출채권의 매입', '정기예금의 취득', '보증금의 취득', '대여금의 취득', '종속기업의 취득', '종속회사의 취득', '관계기업투자의 취득', '관계회사의 취득', '공동기업의 취득', '사업결합으로 인한 취득', '사업양수에 따른 취득', '비지배지분의 취득', '사용권자산의 취득',
      '매입채무의 증가(감소)', '재고자산의 매입', '자기주식의 취득'].map((nm) => own('CF', nm, { v: -60 }))
      .concat('FinancialAssets Securities InvestmentProperty InterestsAccountedForUsingEquityMethod Subsidiaries Associates JointVentures Businesses TreasuryShares RightofuseAssets Inventories'.split(' ').map(bought), row('CF', 'ifrs-full_PaymentsToAcquireOrRedeemEntitysShares', { v: -60 }));
    for (const r of else_) for (const line of ['capex', 'intangiblesBought']) assert.equal(with_(line, r).v, -40, r.account_nm + r.account_id);
    // a second row of the same payment
    for (const r of [own('CF', '중간배당금의 지급', { v: -5 }), own('CF', '비지배지분에 대한 배당금 지급', { v: -5 }), row('CF', 'ifrs-full_DividendsPaidToNoncontrollingInterests', { v: -5 })]) assert.equal(with_('dividendsPaid', r).gap, 'printed-in-parts');
    assert.equal(with_('dividendsPaid', own('CF', '배당금의 수취', { v: 5 })).v, -40);
    for (const r of [own('CF', '자기주식 취득을 위한 신탁계약', { v: -5 }), own('CF', '자사주 매입', { v: -5 }), bought('TreasuryShares')]) assert.equal(with_('repurchases', r).gap, 'printed-in-parts');
    assert.equal(with_('repurchases', own('CF', '자기주식의 처분', { v: 5 })).v, -40);
    const c = at(read(S, { '2026-11013': filing(S, [by('capex', { v: -40 }), own('CF', '금형의 취득', { v: -60 })]) }).quarters, '2026-03-31', 'capex');
    assert.deepEqual([c.value, c.gap, c.part], [null, 'printed-in-parts', '금형의취득'], 'the reader names the row');
  }, ["part ? 'printed-in-parts' : null", 'null'], [' && /[1-9]/.test(r.thstrm_amount', ' || /[1-9]/.test(r.thstrm_amount'], ['|| !known.some((k) => k.test(text)))', '&& true)'], ['|| !known.some((k) => k.test(text)))', '|| true)'],
    ['|금형|', '|'], ['|저작권|', '|'], ['Building|Structure|', ''], ['|Patent|', '|'], ['유[·ㆍ]?무형|', ''], ['parts: (text) => /배당', 'parts: (text) => /없음'], ['parts: (text) => /(자기주식|자사주)', 'parts: (text) => /(없음)']);

  await rule('the right id under a label that names more than the line is a gap; "cash and cash equivalents" is one thing', (S) => {
    const on = (line, nm) => { const x = pick(S, [by(line, { v: 5 }, { account_nm: nm })])[line]; return x.gap || x.v; };
    for (const [line, nm] of [['receivables', '매출채권 및 기타채권'], ['receivables', '매출채권과 기타채권'], ['shortTermBorrowings', '단기차입금 및 유동성장기부채'], ['longTermBorrowings', '장기차입금ㆍ사채'], ['capex', '유형자산 및 무형자산의 취득']]) assert.equal(on(line, nm), 'label-names-more', nm);
    for (const [line, nm] of [['receivables', '유동매출채권'], ['cash', '현금 및 현금성자산'], ['openingCash', '당기초의 현금 및 현금성자산'], ['sellingGeneralAdministrative', '판매비 및 관리비']]) assert.equal(on(line, nm), 5, nm);
  }, ["{ gap: 'label-names-more', a }", '{ a, v: 5 }'], [".replace('현금및현금성자산', '')", '']);

  await rule('a line that cannot be negative is no value when filed negative; the printed amount stays as evidence', (S) => {
    const l = pick(S, [by('sellingGeneralAdministrative', { v: -20, y: -45 }), by('costOfSales', { v: 5, y: 9, pq: -4, py: 8 }), by('capex', { v: -7 }), by('equityTotal', { v: -8 }), by('operatingCashFlow', { v: -9 })]);
    assert.deepEqual(l.sellingGeneralAdministrative, { gap: 'negative-amount', raw: { a: 'dart_TotalSellingGeneralAdministrativeExpenses', v: -20, y: -45 } });
    assert.equal(pick(S, [by('sellingGeneralAdministrative', { v: 20, y: -45 })]).sellingGeneralAdministrative.gap, 'negative-amount');
    assert.deepEqual([l.costOfSales.v, l.costOfSales.cmp, l.capex.v, l.equityTotal.v, l.operatingCashFlow.v], [5, 'negative-amount', -7, -8, -9]);
  }, ["negative(now) ? 'negative-amount'", "false ? ''"], ["negative(before) && 'negative-amount'", 'false']);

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
  }, ["before.gap !== 'empty' && before.gap", 'false']);

  await rule('earnings per share: decimals allowed, no year-to-date chain, no fourth quarter', (S) => {
    const r = read(S, { '2025-11013': filing(S, { dilutedEps: { v: '1,234.5', y: '1,234.5' } }), '2025-11012': filing(S, { dilutedEps: { v: -10, y: 1300 } }), '2025-11011': filing(S, { dilutedEps: { v: 2000 } }) });
    assert.equal(at(r.quarters, '2025-03-31', 'dilutedEps').value, 1234.5);
    assert.equal(at(r.quarters, '2025-06-30', 'dilutedEps').value, -10);
    assert.equal(at(r.quarters, '2025-12-31', 'dilutedEps').gap, 'per-share-has-no-derived-quarter');
    assert.equal(at(read(S, { '2025-11012': filing(S, { dilutedEps: { v: 1300, y: 1300 } }) }).quarters, '2025-06-30', 'dilutedEps').gap, 'three-month-equals-ytd');
    assert.equal(at(read(S, { '2025-11012': filing(S, { dilutedEps: { v: 1300 } }) }).quarters, '2025-06-30', 'dilutedEps').gap, 'no-year-to-date');
    assert.equal(at(r.years, '2025-12-31', 'dilutedEps').value, 2000);
  }, ['def.perShare ? parsePerShare : K.parseAmount', 'K.parseAmount'], ['if (!perShare) return', 'return'], ['o.value === o.ytd && o.value !== 0', 'false'], ["o.ytd === null ? 'no-year-to-date'", "false ? ''"]);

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
  }, ['> printedUnit([sum, ...rest]);', '> Infinity;'], ['own = failed(Object.keys(COLUMNS))', "own = failed(['v'])"], ["whole: 'netIncomeTotal', parts: ['netIncomeOwners', 'nonControllingIncome']", "whole: 'netIncomeTotal', parts: ['netIncomeTotal']"]);

  await rule('checks on the comparison columns: a sum that does not add up empties the comparison and leaves the figure', (S) => {
    const r = read(S, { '2026-11013': filing(S, { revenue: { v: 90 * M, y: 90 * M, pq: 60 * M, py: 60 * M }, costOfSales: { v: 40 * M, y: 40 * M, pq: 10 * M, py: 10 * M }, grossProfit: { v: 50 * M, y: 50 * M, pq: 20 * M, py: 20 * M } }) });
    const c = at(r.quarters, '2026-03-31', 'grossProfit'), gap = 'comparison-column-revenue-less-cost-differs-from-gross-profit';
    assert.deepEqual([c.value, c.yearBefore.value, c.yearBefore.gap, c.growth.gap], [50 * M, null, gap, gap]);
  }, ['before = failed(Object.keys(COMPARISON))', 'before = []']);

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
  /** Cash flow of a report is proven by its opening cash; a subtraction needs the revenue chain of the same reports. */
  const PROVEN = { openingCash: { v: 9 }, cash: { v: 5, p: 9 } }, CHAIN = [{ v: 10, y: 10 }, { v: 10, y: 20 }, { v: 10, y: 30 }, { v: 44 }];
  /** INVENTED year of one line: [Q1, H1, 9M, FY] columns; a missing entry is a missing report. */
  const year = (S, y, line, cols, { basis = [], extra = () => ({}) } = {}) => Object.fromEntries(['11013', '11012', '11014', '11011'].map((code, i) => [y + '-' + code,
    cols[i] && filing(S, { ...(X.LINES[line].sj[0] === 'CF' && { ...PROVEN, revenue: CHAIN[i] }), [line]: cols[i], ...extra(i) }, basis[i] || 'CFS', 'r' + y + code)]).filter(([, f]) => f));
  const ends = ['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31'];
  const shown = (S, reports, line) => { const q = read(S, reports).quarters; return ends.map((e) => { const r = q.find((x) => x.end === e); return !r ? 'absent' : r[line].computed !== undefined ? 'computed ' + r[line].computed : r[line].gap || r[line].value; }); };

  await rule('income lines: chain rule of the revenue store, a loss and a negative fourth quarter are values', (S) => {
    const loss = year(S, 2025, 'operatingIncome', [{ v: 10, y: 10 }, { v: -30, y: -20 }, { v: 50, y: 30 }, { v: 5 }]);
    assert.deepEqual(shown(S, loss, 'operatingIncome'), [10, -30, 50, 'computed -25']);
    const chain = year(S, 2025, 'operatingIncome', [{ v: 10, y: 10 }, { v: 30, y: 90 }, { v: 50, y: 140 }, { v: 200 }]);
    assert.deepEqual(shown(S, chain, 'operatingIncome'), [10, 'ytd-chain-differs', 'earlier-ytd-chain-differs', 'year-chain-contradiction']);
    // printed in millions: a rounding of one million on a small year to date is no contradiction
    const small = year(S, 2025, 'operatingIncome', [{ v: 300 * M, y: 300 * M }, { v: -100 * M, y: 201 * M }]);
    assert.equal(shown(S, small, 'operatingIncome')[1], -100 * M);
    assert.equal(at(read(S, chain).quarters, '2025-03-31', 'operatingIncome').yearContradicted, true, 'the first quarter keeps its value and the mark');
    const c = at(read(S, { ...loss, '2026-11014': filing(S, { operatingIncome: { v: 1, y: 2, py: 30 } }) }).quarters, '2025-12-31', 'operatingIncome');
    assert.deepEqual([c.value, c.derived, c.basis, c.account, c.start, c.end, c.receipts], [-25, true, 'CFS', 'dart_OperatingIncomeLoss', '2025-10-01', '2025-12-31', ['r202511011', 'r202511014']]);
  }, ['{ signed, step', '{ step'], ['step: coarsestUnit, ', '']);

  await rule('a contradicted year is marked on its quarters, on the year and on earnings per share; the values stay', (S) => {
    const low = year(S, 2025, 'netIncomeOwners', [{ v: 10, y: 10 }, { v: 12, y: 90 }, { v: 1, y: 91 }, { v: 95 }], { extra: () => ({ dilutedEps: { v: 3, y: 7 }, revenue: { v: 5 } }) });
    const r = read(S, { ...low, '2024-11011': filing(S, { netIncomeOwners: { v: 4 }, dilutedEps: { v: 4 } }) });
    const seen = (rows, end, line) => { const c = at(rows, end, line); return [c.value, c.yearContradicted]; };
    assert.deepEqual([seen(r.quarters, '2025-03-31', 'netIncome'), seen(r.years, '2025-12-31', 'netIncome')], [[10, true], [95, true]]);
    assert.deepEqual([seen(r.quarters, '2025-03-31', 'dilutedEps'), seen(r.years, '2025-12-31', 'dilutedEps')], [[3, true], [3, true]]);
    assert.deepEqual([seen(r.years, '2024-12-31', 'dilutedEps'), seen(r.years, '2025-12-31', 'revenue')], [[4, undefined], [5, undefined]], 'not another year, not another line');
    const paid = read(S, year(S, 2025, 'revenue', [{ v: 10, y: 10 }, { v: 10, y: 20 }, { v: 10, y: 30 }, { v: 4 }]));
    assert.deepEqual(seen(paid.years, '2025-12-31', 'revenue'), [4, true], 'an annual figure below its nine months');
  }, ['contradicted(name, key) && {', 'false && {'], ["LINES[name].perShare ? ['netIncomeOwners', 'netIncomeTotal'] : [name]", '[name]'], ['end.slice(0, 4) === key.slice(0, 4) && ', '']);

  await rule('first and second term: no year figure from a first term, no comparison with it; without a term number no growth of the year', (S) => {
    const term = (n, lines) => filing(S, Object.entries(lines).map(([l, c]) => by(l, c, { thstrm_nm: n })));
    const first = Object.fromEntries(Object.entries({ 11013: CHAIN[0], 11012: CHAIN[1], 11014: CHAIN[2], 11011: { v: 44 } }).map(([k, c]) => ['2025-' + k, term('제 1 기', { revenue: c, operatingCashFlow: { v: 4 }, capex: { v: 1 }, dilutedEps: { v: 2, y: 3 }, assets: { v: 7 } })]));
    const r = read(S, { ...first, '2026-11014': term('제 2 기 3분기', { revenue: { v: 20, y: 50, pq: 10, py: 30 } }), '2026-11011': term('제 2 기', { revenue: { v: 88, p: 44 } }) });
    const y = at(r.years, '2025-12-31', 'revenue'), gap = 'first-term-may-be-short';
    assert.deepEqual([y.value, y.gap, y.growth], [null, gap, undefined]);
    assert.deepEqual(['operatingCashFlow', 'capex', 'dilutedEps'].map((l) => at(r.years, '2025-12-31', l).gap), [gap, gap, gap]);
    assert.equal(at(r.years, '2025-12-31', 'freeCashFlow').value, null);
    assert.deepEqual([at(r.quarters, '2025-12-31', 'revenue').gap, at(r.quarters, '2025-12-31', 'revenue').computed], [gap, undefined]);
    assert.deepEqual([at(r.quarters, '2025-09-30', 'revenue').value, at(r.balance, '2025-12-31', 'assets').value], [10, 7], 'printed quarters and the balance sheet stay');
    for (const c of [at(r.years, '2026-12-31', 'revenue'), at(r.quarters, '2026-09-30', 'revenue')]) assert.deepEqual([c.value > 0, c.yearBefore.value, c.growth.gap], [true, null, 'year-before-may-be-short']);
    const later = (n) => { const x = read(S, { '2026-11011': term(n, { revenue: { v: 88, p: 44 } }), '2026-11013': term(n, { revenue: { v: 9, y: 9, pq: 6, py: 6 } }) }); return [at(x.years, '2026-12-31', 'revenue').growth, at(x.quarters, '2026-03-31', 'revenue').growth.value]; };
    assert.deepEqual(later('제 3 기'), [{ value: 100 }, 50]);
    assert.deepEqual(later('제12(당)기'), [{ value: 100 }, 50]);
    assert.deepEqual(later('2026년'), [{ value: null, gap: 'term-unread' }, 50], 'only the growth of the year');
    assert.equal(S.pickStatements([by('assets', { v: 1 }), by('cash', { v: 1 }, { thstrm_nm: '제 8 기' })], 'CFS').term, undefined, 'two numbers are none');
    assert.equal(S.pickStatements(fx('kr-dart/hynix-2026-11014-cfs').list, 'CFS').term, 79, 'REAL');
  }, ['o.term === 1 && ', 'false && '], ["term <= 2 ? 'year-before-may-be-short'", "false ? ''"], ["months === 12 && !term ? 'term-unread'", "false ? ''"], ['terms.size === 1 &&', 'terms.size &&'], ['LINES[name].sj !== BALANCE) return { ...base, gap: ', 'true) return { ...base, gap: ']);


  await rule('cash flow: quarter = year to date minus the previous one; a missing report, another basis or account is a gap', (S) => {
    const cols = [{ v: 10 }, { v: 25 }, { v: 45 }, { v: 40 }];
    assert.deepEqual(shown(S, year(S, 2025, 'operatingCashFlow', cols), 'operatingCashFlow'), [10, 15, 20, 'computed -5']);
    assert.deepEqual(shown(S, year(S, 2025, 'operatingCashFlow', cols.map(({ v }) => ({ y: v })), { extra: () => ({ openingCash: { y: 9 } }) }), 'operatingCashFlow'), [10, 15, 20, 'computed -5'], 'amounts only in the year-to-date column');
    assert.deepEqual(shown(S, year(S, 2025, 'operatingCashFlow', [cols[0], null, cols[2]]), 'operatingCashFlow'), [10, 'absent', 'no-previous-report', 'absent']);
    assert.equal(shown(S, year(S, 2025, 'operatingCashFlow', cols, { basis: ['OFS'] }), 'operatingCashFlow')[1], 'basis-mixed');
    const label = [own('CF', '영업활동 현금흐름', { v: 25 }), ...Object.entries({ ...PROVEN, revenue: CHAIN[1] }).map(([n, c]) => by(n, c))];
    assert.equal(shown(S, { ...year(S, 2025, 'operatingCashFlow', cols), '2025-11012': filing(S, label) }, 'operatingCashFlow')[1], 'account-mixed');
  }, ['value: now.ytd - prev.ytd', 'value: now.ytd'], ["prev.basis !== now.basis ? 'basis-mixed'", "false ? ''"], ["prev.account !== now.account ? 'account-mixed'", "false ? ''"], ['v !== null ? \'v\' : \'y\')', "'v')"], ['outflow ? Math.abs(v ?? y) : v ?? y', 'outflow ? Math.abs(v ?? y) : v']);

  await rule('cash flow period: two different columns are cash-flow-period-unclear, never a guess', (S) => {
    assert.deepEqual(shown(S, year(S, 2025, 'operatingCashFlow', [{ v: 10, y: 10 }, { v: 15, y: 25 }, { v: 45 }]), 'operatingCashFlow').slice(0, 3),
      [10, 'cash-flow-period-unclear', 'previous-cash-flow-period-unclear']);
  }, ['v !== null && y !== null && v !== y', 'false']);

  await rule('cash flow period: a half-year or Q3 column counts only when its opening cash is the cash at the previous year end', (S) => {
    const cols = [{ v: 10 }, { v: 25 }, { v: 45 }, { v: 60 }], of = (extra) => shown(S, year(S, 2025, 'operatingCashFlow', cols, { extra }), 'operatingCashFlow');
    const none = 'cash-flow-period-unproven', other = none + ':opening-cash-differs', lost = none + ':opening-cash-not-found';
    assert.deepEqual(of(() => ({})), [10, 15, 20, 'computed 15']);
    assert.deepEqual(of(() => ({ openingCash: {} })), [10, none, none, 'previous-' + none], 'the row is there without an amount');
    const { openingCash: _none, ...rest } = { ...PROVEN, revenue: CHAIN[1], operatingCashFlow: { v: 25 } }, rows = Object.entries(rest).map(([n, c]) => by(n, c));
    for (const more of [[], [row('CF', 'ifrs-full_CashAndCashEquivalents', { v: 9 }, { account_nm: '기초현금및현금성자산' })]]) assert.equal(at(read(S, { '2025-11012': filing(S, [...rows, ...more]) }).quarters, '2025-06-30', 'operatingCashFlow').gap, lost);
    assert.deepEqual(of(() => ({ cash: { v: 5 } })), [10, none, none, 'previous-' + none], 'no previous year end on the balance sheet');
    assert.deepEqual(of(() => ({ openingCash: { y: 9 } })), [10, none, none, 'previous-' + none], 'the proof has to stand in the column of the amount');
    assert.deepEqual(of(() => ({ openingCash: { v: 0 }, cash: { v: 5, p: 0 } }))[1], none, 'zero cash proves nothing');
    // columns of three months: each opens with the cash of the quarter before
    assert.deepEqual(of((i) => (i === 2 ? { openingCash: { v: 7 } } : {})), [10, 15, other, 'previous-' + other]);
    assert.deepEqual(of((i) => (i === 1 ? { openingCash: { v: 7 } } : {})), [10, other, 'previous-' + other, 'computed 15']);
    const r = read(S, year(S, 2025, 'operatingCashFlow', cols, { extra: () => ({ openingCash: {} }) }));
    assert.deepEqual([at(r.years, '2025-12-31', 'operatingCashFlow').value, at(r.years, '2025-12-31', 'operatingCashFlow').start, r.quarters[0].openingCash], [60, '2025-01-01', undefined], 'the year needs no proof, the proof is no line');
    // rounding: opening cash in thousands, balance sheet in millions
    assert.equal(of(() => ({ openingCash: { v: 7000400000 }, cash: { v: 1, p: 7000000000 } }))[1], 15);
  }, ["if (!opening || yearEnd === undefined) return 'cash-flow-period-unproven';", 'if (!opening || yearEnd === undefined) return null;'], ['differs(opening, yearEnd) ?', 'false ?'],
    ['if (!/-110(12|14)$/', 'if (!/-110(12)$/'], ['if (!/-110(12|14)$/', 'if (!/-110(14)$/'], ['opening = openingCash[column]', 'opening = openingCash.v ?? openingCash.y'], ['!LINES[n].proof && ', ''], ["openingCash.gap === 'label-on-other-id') return 'cash-flow-period-unproven:opening-cash-not-found'", "false) return 'cash-flow-period-unproven:opening-cash-not-found'"]);

  await rule('cash flow: an amount paid that is lower than in the report before is no quarter', (S) => {
    const paid = (v) => shown(S, year(S, 2025, 'operatingCashFlow', [{ v: 10 }, { v: 25 }, { v: 45 }, { v: 60 }], { extra: (i) => (v[i] ? { capex: { v: -v[i] } } : {}) }), 'capex');
    assert.deepEqual(paid([20, 50, 30, 60]), [20, 30, 'paid-amount-falls-in-year', 'computed 30']);
    assert.equal(paid([20, 50, 60, 40])[3], 'paid-amount-falls-in-year');
  }, ["LINES[name].outflow && now.ytd < prev.ytd ? 'paid-amount-falls-in-year'", "false ? ''"]);

  await rule('cash flow by subtraction: the revenue of the same two reports has to add up, otherwise the scope changed or is unchecked', (S) => {
    const of = (chain, basis) => shown(S, year(S, 2025, 'operatingCashFlow', [{ v: 10 }, { v: 25 }, { v: 45 }, { v: 60 }], { basis, extra: (i) => ({ revenue: chain[i] || {} }) }), 'operatingCashFlow');
    assert.deepEqual(of(CHAIN), [10, 15, 20, 'computed 15']);
    assert.deepEqual(of([{ v: 14 }, CHAIN[1], CHAIN[2], CHAIN[3]])[1], 'scope-changed-in-year', 'a first quarter without year to date stands for itself');
    assert.deepEqual(of([CHAIN[0], { v: 10, y: 24 * M }, { v: 10, y: 34 * M }, CHAIN[3]]).slice(1, 3), ['scope-changed-in-year', 'scope-changed-in-year']);
    assert.equal(of([{ v: 10 * M, y: 10 * M }, { v: 10 * M, y: 21 * M }])[1], 15, 'one printed unit is rounding');
    assert.equal(of([{ v: 10 * M, y: 10 * M }, { v: 10 * M, y: 22 * M }])[1], 'scope-changed-in-year');
    for (const chain of [[], [CHAIN[0]], [null, CHAIN[1]], [CHAIN[0], { v: 10 }], [CHAIN[0], { y: 20 }], [{ v: 0, y: 0 }, { v: 0, y: 0 }]]) assert.equal(of(chain)[1], 'scope-unchecked-in-year', JSON.stringify(chain));
    const label = year(S, 2025, 'operatingCashFlow', [{ v: 10 }, { v: 25 }]);
    label['2025-11012'] = filing(S, [own('IS', '영업수익', CHAIN[1]), ...Object.entries({ ...PROVEN, operatingCashFlow: { v: 25 } }).map(([n, c]) => by(n, c))]);
    assert.equal(shown(S, label, 'operatingCashFlow')[1], 'scope-unchecked-in-year', 'revenue under another account');
  }, ["? 'scope-changed-in-year' : null", '? null : null'], ["return 'scope-unchecked-in-year'", 'return null'], [" || !now.ytd) return", ') return'], ['now.account !== prev.account || now.value', 'now.value']);

  await rule('signs: stored as filed, purchases, dividends and repurchases read as positive amounts paid', (S) => {
    for (const n of ['capex', 'intangiblesBought', 'dividendsPaid', 'repurchases']) {
      const r = year(S, 2025, n, [{ v: -10 }, { v: 25 }]); // the subtraction runs on amounts paid
      assert.equal(r['2025-11013'][0].lines[n].v, -10, 'raw sign in the store');
      assert.deepEqual(shown(S, r, n).slice(0, 2), [10, 15]);
    }
    assert.equal(shown(S, year(S, 2025, 'operatingCashFlow', [{ v: -10 }]), 'operatingCashFlow')[0], -10);
  }, ['outflow ? Math.abs(v ?? y) : v ?? y', 'outflow ? v ?? y : v ?? y']);

  await rule('free cash flow: operating cash flow minus PPE purchases, only with both for the same period', (S) => {
    const r = read(S, year(S, 2025, 'operatingCashFlow', [{ v: 10 }, { v: 25 }, { v: 45 }, { v: 60 }], { extra: (i) => (i === 1 ? {} : { capex: { v: -4 * (i + 1) } }) }));
    assert.equal(at(r.quarters, '2025-03-31', 'freeCashFlow').value, 6);
    assert.equal(at(r.quarters, '2025-06-30', 'freeCashFlow').gap, 'capex:missing');
    assert.equal(at(r.years, '2025-12-31', 'freeCashFlow').value, 44);
  }, ["capex.gap ? 'capex:' + capex.gap : null", 'null'], ['ocf.value - capex.value', 'ocf.value + capex.value']);

  const nine = CHAIN;
  await rule('Q4 is a value only when a later report prints the same nine months; until then the difference stands in computed', (S) => {
    for (const line of ['revenue', 'operatingCashFlow']) {
      const cash = line === 'operatingCashFlow';
      const cols = cash ? nine.map((c) => ({ v: c.y ?? c.v })) : nine, more = cash && { ...PROVEN, revenue: CHAIN[2] };
      const q4 = (later, basis) => at(read(S, { ...year(S, 2025, line, cols), ...(later && { '2026-11014': filing(S, { ...more, [line]: later }, basis) }) }).quarters, '2025-12-31', line);
      const now = cash ? { v: 50 } : { v: 20, y: 50 };
      const open = (c) => [c.value, c.gap, c.computed], unconfirmed = [null, 'scope-unconfirmed', 14];
      assert.deepEqual(open(q4()), unconfirmed);
      assert.deepEqual(open(q4({ ...now, py: 30 })), [14, undefined, undefined]);
      assert.deepEqual(open(q4({ ...now, py: 25 })), [null, 'nine-months-restated', undefined]);
      assert.deepEqual(open(q4(now)), unconfirmed, 'a report without the column confirms nothing');
      assert.deepEqual(open(q4({ ...now, py: 30 }, 'OFS')), unconfirmed, 'another basis confirms nothing');
      // the first quarter and the half year of the next year show a restatement months before its Q3 report
      const early = (reports, first = cols[0]) => at(read(S, { ...year(S, 2025, line, [first, ...cols.slice(1)]), ...Object.fromEntries(Object.entries(reports).map(([k, c]) => ['2026-' + k, filing(S, { ...more, [line]: c })])) }).quarters, '2025-12-31', line);
      const q1 = (n) => (cash ? { v: 12, py: n } : { v: 12, y: 12, pq: n, py: n }), half = (n) => (cash ? { v: 24, py: n } : { v: 12, y: 24, py: n });
      assert.deepEqual(open(early({ 11013: q1(8) })), [null, 'first-quarter-restated', undefined]);
      assert.deepEqual(open(early({ 11013: q1(8) }, { v: 10 })), [null, 'first-quarter-restated', undefined], 'a first quarter filed without year to date');
      assert.deepEqual(open(early({ 11012: half(18) })), [null, 'half-year-restated', undefined]);
      assert.equal(early({ 11013: q1(8), 11014: { ...now, py: 30 } }).gap, 'first-quarter-restated', 'any restated part withholds it');
      assert.deepEqual(open(early({ 11013: q1(10), 11012: half(20) })), unconfirmed, 'the same half year does not confirm nine months');
    }
    const cashYear = year(S, 2025, 'operatingCashFlow', [1, 2, 3, 9].map((v) => ({ v })), { extra: (i) => ({ capex: { v: i + 1 } }) });
    const fcf = (later) => at(read(S, { ...cashYear, ...later }).quarters, '2025-12-31', 'freeCashFlow');
    assert.deepEqual([fcf().value, fcf().gap], [null, 'operatingCashFlow:scope-unconfirmed']);
    assert.equal(fcf({ '2026-11014': filing(S, { ...PROVEN, operatingCashFlow: { v: 5, py: 3 }, capex: { v: 5, py: 3 } }) }).value, 5);
  }, ['if (differs(again.value, own)) return', 'if (false) return'], ["['11014', '11012', '11013'] : ", "['11014', '11013'] : "], ["['11014', '11012', '11013'] : ", "['11014', '11012'] : "],
    ["if (part === '11014') confirmed", 'confirmed'], ['return !annual || confirmed ? cell', 'return true ? cell'], ['=== CASH ? filed.ytd : filed.value', '=== CASH ? filed.ytd : filed.ytd'],
    ['!later || !sameSource(later, filed)) continue;', '!later) continue;']);

  await t('Q4 of CJ CheilJedang 2025: the filed amounts give 5,457,442 million won, which is no value; another nine months later withhold it', () => {
    // REAL revenue as filed (097950.KS); the Q1 report is not stored, its amount is half year minus second quarter
    const cj = year(X, 2025, 'revenue', [{ v: 7208471055000, y: 7208471055000 }, { v: 7237175773000, y: 14445646828000 }, { v: 7439500106000, y: 21885146934000 }, { v: 27342589100000 }]);
    const q4 = (reports) => at(read(X, reports).quarters, '2025-12-31', 'revenue');
    assert.deepEqual([q4(cj).value, q4(cj).gap, q4(cj).computed], [null, 'scope-unconfirmed', 5457442166000]);
    // INVENTED report; its nine months are a PRESS figure ("about"), not taken from an official answer
    assert.deepEqual([q4({ ...cj, '2026-11014': filing(X, { revenue: { v: M, y: 3 * M, py: 20336900 * M } }) })].map((c) => [c.value, c.gap]), [[null, 'nine-months-restated']]);
  });

  await rule('cash flow Q2 and Q3: a part that a later report prints with another amount withholds the quarter', (S) => {
    const cols = [{ v: 10 }, { v: 30 }, { v: 45 }], of = (later) => shown(S, { ...year(S, 2025, 'operatingCashFlow', cols), ...Object.fromEntries(Object.entries(later).map(([k, c]) => ['2026-' + k, filing(S, { ...PROVEN, operatingCashFlow: c })])) }, 'operatingCashFlow');
    assert.deepEqual(of({ 11013: { v: 1, py: 14 } }).slice(0, 3), [10, 'first-quarter-restated', 15]);
    assert.deepEqual(of({ 11012: { v: 1, py: 33 } }).slice(0, 3), [10, 'half-year-restated', 'half-year-restated']);
    assert.deepEqual(of({ 11013: { v: 1, py: 10 }, 11012: { v: 1, py: 30 } }).slice(0, 3), [10, 20, 15]);
  }, ['if (cell.value === null || !cell.derived) return cell;', "if (cell.value === null || !key.endsWith('11011')) return cell;"]);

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
    assert.equal(at(read(S, { ...unrestated, '2026-11014': filing(S, { revenue: { v: 1, y: 2, py: 270 } }) }).quarters, '2025-12-31', 'revenue').growth.gap, 'derived-quarter-has-no-comparison-column');
    assert.equal(at(r.quarters, '2025-03-31', 'revenue').growth.gap, 'no-comparison-column');
    const op = (pq) => at(read(S, { '2026-11013': filing(S, { operatingIncome: { v: 5, y: 5, pq, py: pq } }) }).quarters, '2026-03-31', 'operatingIncome').growth;
    assert.equal(op(-5).gap, 'year-before-not-positive');
    // zero is a filed amount, not a gap, but no base for a growth rate
    assert.equal(op(0).gap, 'year-before-not-positive');
    const zero = read(S, year(S, 2025, 'revenue', [{ v: 0, y: 0, pq: 4, py: 4 }, { v: 0, y: 0 }, { v: 0, y: 0 }, { v: 0 }])).quarters;
    assert.deepEqual(zero.map((q) => q.revenue.value ?? 'computed ' + q.revenue.computed), ['computed 0', 0, 0, 0]);
    assert.equal(at(zero, '2025-03-31', 'revenue').growth.value, -100);
    // three months against three months, not against the year to date
    assert.equal(at(read(S, { '2026-11012': filing(S, { revenue: { v: 30, y: 50, pq: 15, py: 45 } }) }).quarters, '2026-06-30', 'revenue').growth.value, 100);
    // the three-month comparison column holds the year to date
    const same = at(read(S, { '2026-11014': filing(S, { revenue: { v: 100, y: 300, pq: 250, py: 250 } }) }).quarters, '2026-09-30', 'revenue');
    assert.deepEqual([same.value, same.yearBefore.value, same.growth.gap], [100, null, 'comparison-three-month-equals-ytd']);
    // cash flow: two different comparison columns are unclear, frmtrm_amount of an interim report may be the whole year before
    const cash = (c) => at(read(S, { '2026-11013': filing(S, { operatingCashFlow: { v: 12, ...c } }) }).quarters, '2026-03-31', 'operatingCashFlow').growth;
    assert.deepEqual([cash({ pq: 8, py: 9 }).gap, cash({ p: 6 }).gap, cash({ p: 6, py: 8 }).value], ['cash-flow-period-unclear', 'no-comparison-column', 50]);
  }, ['let n = toDate ? o.py : o.pq;', 'let n = o.py;'], ['prior.value > 0 ?', 'true ?'], ['&& o.pq && o.pq === o.py)', '&& false)'],
    ["if (o.py !== undefined && o.pq !== undefined && o.py !== o.pq) return", 'if (false) return'], ['n = o.py ?? o.pq;', 'n = o.p ?? o.py ?? o.pq;']);

  await rule('a past period: the figure as first filed and as restated one year later, when they differ by more than rounding', (S) => {
    const of = (pq) => at(read(S, { '2025-11013': filing(S, { revenue: { v: 80 * M, y: 80 * M } }), '2026-11013': filing(S, { revenue: { v: 90 * M, y: 90 * M, pq, py: pq } }, 'CFS', 'later') }).quarters, '2025-03-31', 'revenue');
    const c = of(70 * M);
    assert.deepEqual([c.value, c.firstSeen, c.asRestated], [80 * M, 80 * M, { value: 70 * M, report: '2026-11013', receipts: ['later'] }]);
    assert.equal(of(81 * M).asRestated, undefined, 'one printed unit is rounding');
    // filed in thousands, printed a year later in millions
    const unit = at(read(S, { '2025-11013': filing(S, { revenue: { v: 330001277000, y: 330001277000 } }), '2026-11013': filing(S, { revenue: { v: M, y: M, pq: 330001 * M, py: 330001 * M } }) }).quarters, '2025-03-31', 'revenue');
    assert.deepEqual([unit.asRestated, unit.firstSeen], [undefined, undefined], 'the coarser of the two units is the rounding');
    const gone = at(read(S, { '2025-11013': filing(S, { revenue: { v: 5000, y: 5000 } }), '2026-11013': filing(S, { revenue: { v: 1, y: 1, pq: 0, py: 0 } }) }).quarters, '2025-03-31', 'revenue');
    assert.equal(gone.asRestated.value, 0, 'a zero has no unit');
    // amended filing: value is the newest one, firstSeen the first
    const amended = { '2025-11013': [...filing(S, { revenue: { v: 80 * M, y: 80 * M } }), ...filing(S, { revenue: { v: 75 * M, y: 75 * M } })] };
    const a = at(read(S, { ...amended, '2026-11013': filing(S, { revenue: { v: 90 * M, y: 90 * M, pq: 70 * M, py: 70 * M } }) }).quarters, '2025-03-31', 'revenue');
    assert.deepEqual([a.value, a.firstSeen, a.asRestated.value], [75 * M, 80 * M, 70 * M]);
    const blank = at(read(S, { '2025-11013': [...filing(S, { revenue: { y: 80 * M } }), ...amended['2025-11013']] }).quarters, '2025-03-31', 'revenue');
    assert.equal(blank.firstSeen, 80 * M, 'an observation without the amount is not the first');
    assert.deepEqual([at(read(S, amended).quarters, '2025-03-31', 'revenue')].map((x) => [x.firstSeen, x.asRestated]), [[80 * M, undefined]]);
    // a per-share figure has no printed unit
    const eps = at(read(S, { '2025-11013': filing(S, { dilutedEps: { v: 2000, y: 2000 } }), '2026-11013': filing(S, { dilutedEps: { v: 1, y: 1, pq: 3000, py: 3000 } }) }).quarters, '2025-03-31', 'dilutedEps');
    assert.equal(eps.asRestated.value, 3000);
    const y = read(S, { '2025-11011': filing(S, { capex: { v: -80 } }), '2026-11011': filing(S, { capex: { v: -90, p: -70 } }) }).years[1].capex;
    assert.deepEqual([y.value, y.asRestated.value, y.asRestated.report], [80, 70, '2026-11011']);
  }, ['again.value !== null && differs(again.value, c.value, perShare)', 'false'], ['again.value !== null && differs(again.value, c.value, perShare)', 'again.value !== null && again.value !== c.value'],
    ['> coarsestUnit([a, b]));', '> printedUnit([a, b]));'], ['amounts.filter((n) => n).map', 'amounts.map'], ['perShare ? a !== b : ', ''], ['.find((x) => !x.gap && sameSource(x, o)', '.reverse().find((x) => !x.gap && sameSource(x, o)'], [' && amountOf(x, name) !== null), name)', '), name)']);

  await rule('balance sheet: the figure at the period end beside the previous year end; names as in lib/official-snapshot.js of branch amtlich/gesamt', (S) => {
    const r = read(S, { '2026-11014': filing(S, { assets: { v: 10, p: 7 }, equityOwners: { v: 6 }, equityTotal: { v: 8 } }) });
    const b = r.balance[0];
    assert.deepEqual([b.assets.value, b.assets.yearBefore.value, b.assets.yearBefore.end, b.assets.growth, b.assets.end, b.assets.start], [10, 7, '2025-12-31', undefined, '2026-09-30', undefined]);
    assert.deepEqual([b.equity.value, b.equityTotal.value], [6, 8]);
    for (const n of ['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'operatingCashFlow', 'capex', 'freeCashFlow', 'dividendsPaid', 'repurchases', 'sellingGeneralAdministrative']) assert.ok(r.quarters[0][n], n);
    for (const n of ['cash', 'receivables', 'netPPE', 'currentAssets', 'currentLiabilities', 'liabilities']) assert.ok(b[n], n);
    assert.equal(b.totalDebt, undefined, 'borrowings only in their printed parts');
  }, ["equityOwners: 'equity'", "equityTotal: 'equity'"], ["if (sj === BALANCE || key.endsWith('11011')) n = o.p;", "if (key.endsWith('11011')) n = o.p;"]);

  await rule('a report stored before a line was in the table: line-not-read, the other lines stay', (S) => {
    const old = filing(S, { revenue: { v: 1, y: 1 }, assets: { v: 3 } });
    delete old[0].lines.netPPE; delete old[0].lines.dilutedEps; delete old[0].lines.grossProfit;
    const r = read(S, { '2026-11013': old });
    assert.deepEqual([r.balance[0].netPPE.gap, r.quarters[0].dilutedEps.gap, r.quarters[0].grossProfit.gap, r.quarters[0].revenue.value], ['line-not-read', 'line-not-read', 'line-not-read', 1]);
  }, ["|| { gap: 'line-not-read' }", '']);

  await rule('December fiscal years only, and none after a changed year end', (S) => {
    const c = { reports: { '2026-11013': filing(S, { revenue: { v: 1, y: 1 } }) } };
    assert.deepEqual([S.readStatements(c, { accMt: '03' }), S.readStatements(c, { accMt: '12', yearEnd: { seen: [] } }), S.readStatements(undefined, DEC), S.readStatements(undefined, { accMt: '03' }), S.readStatements(c, undefined)].map((r) => [r.status, r.quarters.length]),
      [['non-december-fy', 0], ['fiscal-year-end-changed', 0], ['not-fetched', 0], ['non-december-fy', 0], ['not-fetched', 0]], 'the script stores no statement entry for such a firm');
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
    const calls = [], logs = [];
    const go = (iso, change = (l) => l, { fsDiv = 'CFS', ...extra } = {}) => F.main({ argv: [], key: KEY, liveStore: file, boardDir: day, pauseMs: 0, now: () => new Date(iso), log: (m) => logs.push(m),
      getBuffer: async () => { throw new Error('mapping is complete'); },
      getJson: async (u) => {
        const q = new URL(u).searchParams, name = `hynix-${q.get('bsns_year')}-${q.get('reprt_code')}-cfs`;
        if (u.includes('company.json')) return { status: '000', acc_mt: '12' };
        calls.push(name);
        if (q.get('fs_div') !== fsDiv || !fs.existsSync(path.join(__dirname, 'fixtures', 'kr-dart', name + '.json'))) return { status: '013' };
        const j = fx('kr-dart/' + name);
        return { ...j, list: change(j.list) };
      }, ...extra });
    return { file, second: F.statementsFileOf(file), go, calls, logs, day, json: (f) => JSON.parse(fs.readFileSync(f, 'utf8')) };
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

  await t('fetch: separate statements are stored as separate, in both stores', async () => {
    const s = setUp();
    await s.go('2026-12-19T13:00:00Z', undefined, { fsDiv: 'OFS' }); // INVENTED: the recorded consolidated answer given as the separate one
    for (const f of [s.file, s.second]) assert.equal(s.json(f).companies['00164779'].reports['2026-11014'][0].basis, 'OFS');
  });

  await t('fetch: the store says what it assumes and which ids are unproven, also over an older header; both stores keep their sources apart', async () => {
    const s = setUp(), iso = '2026-12-19T13:00:00Z', first = fs.readFileSync(s.file);
    await s.go(iso);
    const head = s.json(s.second);
    assert.deepEqual([head.assumptions, head.unprovenIds], [X.ASSUMPTIONS, X.unprovenIds()]);
    delete head.assumptions; head.unprovenIds = {}; fs.writeFileSync(s.second, JSON.stringify(head));
    fs.writeFileSync(s.file, first); // a run killed between the two writes
    await s.go(iso);
    const after = s.json(s.second);
    assert.deepEqual([after.assumptions, after.unprovenIds, Object.keys(after.sources).length], [X.ASSUMPTIONS, X.unprovenIds(), 2]);
  });

  await t('fetch: a report without its statements is asked again; unusable amounts and failed calls are one warning each', async () => {
    const s = setUp();
    await s.go('2026-12-19T13:00:00Z');
    assert.ok(!s.logs.some((l) => l.startsWith('::warning::')));
    fs.unlinkSync(s.second); s.calls.length = 0;
    await s.go('2026-12-20T13:00:00Z', (l) => l.map((x) => (x.account_id === 'ifrs-full_GrossProfit' ? { ...x, thstrm_amount: '1x' } : x)));
    assert.equal(s.calls.length, 4, 'the four stored reports');
    // consolidated before, 013 on the re-read: the separate statements are not even asked, the stored ones stay
    const kept = [s.file, s.second].map((f) => s.json(f).companies), asked = s.calls.length;
    await s.go('2027-01-22T13:00:00Z', undefined, { fsDiv: 'OFS' });
    assert.deepEqual([s.file, s.second].map((f) => s.json(f).companies), kept);
    assert.equal(s.calls.length - asked, 8 + 4, 'separate ones only for the four reports never stored');
    assert.equal(s.logs.filter((l) => /^::warning::.*answered with 013 now, the stored ones stay: 00164779 2026-11014, /.test(l)).length, 1);
    assert.equal(s.logs.filter((l) => /^::warning::.*\{"unreadable":4\}/.test(l)).length, 1);
    await s.go('2027-01-28T13:00:00Z', () => []);
    assert.equal(s.logs.filter((l) => /^::warning::kr-dart: 4 of \d+ calls failed/.test(l)).length, 1);
  });

  await t('fetch: reports that failed before wait behind all others, and an outage still ends the run with exit 1', async () => {
    const s = setUp();
    let fifth = 0;
    const bad = (key, n) => ['2026-11014', '2026-11012', '2026-11013'].slice(0, n).includes(key);
    const asking = (n) => ({ getJson: async (u) => { const q = new URL(u).searchParams, key = q.get('bsns_year') + '-' + q.get('reprt_code'); if (u.includes('company.json')) return { status: '000', acc_mt: '12' }; s.calls.push(key); if (bad(key, n)) { fifth += 1; return { status: '014' }; } return { status: '013' }; } });
    await s.go('2026-12-19T13:00:00Z', undefined, asking(3));
    s.calls.length = 0;
    await s.go('2026-12-23T13:00:00Z', undefined, asking(3));
    assert.deepEqual(s.calls.slice(-3).sort(), ['2026-11012', '2026-11013', '2026-11014'], 'the three failed ones come last');
    assert.ok(fifth === 6 && s.calls.length > 3);
    const down = await setUp().go('2026-12-19T13:00:00Z', undefined, { getJson: async (u) => { if (u.includes('company.json')) return { status: '000', acc_mt: '12' }; throw new Error('HTTP 500'); } });
    assert.equal(down.exitCode, 1);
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
    const store = { tickers: { '000010.KS': mapped('A'), '000015.KS': mapped('A'), '000020.KS': { corpCode: 'B', name: 'firm b' }, '000030.KS': mapped('C') }, companies: { A: DEC, B: DEC, C: { accMt: '03' } } };
    const statements = { companies: { A: { reports: { '2026-11014': filing(X, { grossProfit: { v: 100, y: 300 } }), '2025-11011': filing(X, { grossProfit: { v: 70 } }) } }, B: { reports: { '2026-11014': filing(X, {}) } } } };
    const res = R.statementCoverage(store, statements, rows);
    assert.deepEqual([res.listings, res.firms], [5, 4]);
    const c = res.lines.grossProfit['2026-09-30'], one = (names) => ({ listings: 1, firms: 1, names });
    assert.deepEqual(c, { value: { listings: 2, firms: 1 }, gaps: { missing: one('firm b'), 'non-december-fy': one('000030.KS'), unmatched: one('000040.KS') } });
    assert.deepEqual([res.lines.grossProfit['FY 2025-12-31'].value.listings, res.lines.grossProfit['FY 2025-12-31'].gaps['report-not-stored'].names], [2, 'firm b']);
    assert.equal(res.lines.grossProfit['2025-12-31'].value.listings, 0, 'a year is no quarter');
    assert.deepEqual(res.grossProfit.boardErrors, { 'board row without pit block': ['000030.KS', '000040.KS'] });
    // a quarter of a year that contradicts itself is no value
    const bad = { A: { reports: year(X, 2025, 'grossProfit', [{ v: 10, y: 10 }, { v: 10, y: 90 }]) } };
    const k = R.statementCoverage(store, { companies: bad }, rows).lines.grossProfit['2025-03-31'];
    assert.deepEqual([k.value.listings, k.gaps['year-contradicted'].listings], [0, 2]);
    assert.ok(res.lines.assets['at 2026-09-30'] && !res.lines.assets['2026-09-30']);
    assert.deepEqual(res.grossProfit.cells, { agree: 1, 'board-only': 3, disagree: 1, 'dart-gap': 1 });
    assert.deepEqual(res.grossProfit.disagree.map((d) => d.ticker), ['000015.KS']);
  });

  await t('report: main() writes the coverage beside the revenue part, with assumptions and unproven ids; a confirmed Q4 is compared, any other is not', () => {
    const dir = tmp(), day = path.join(dir, '2026-12-18'), storeFile = path.join(dir, 'revenue.json'), out = path.join(dir, 'out', 'shadow.json');
    fs.mkdirSync(day);
    const pit = { revenueQ: [14], revenueQEnds: ['2025-12-31'], reportingCurrencyOriginal: 'KRW', fxRateApplied: 1 };
    fs.writeFileSync(path.join(day, 'x.json'), JSON.stringify({ cohort: { p: [{ ticker: '000010.KS', pit }] } }));
    const reports = year(X, 2025, 'revenue', nine), id = 'ifrs-full_Revenue';
    const revenue = Object.fromEntries(Object.entries(reports).map(([k, [o]]) => [k, [{ basis: 'CFS', account: id, sjDiv: 'IS', value: o.lines.revenue.v, ytd: o.lines.revenue.y ?? null, confirmedBy: [] }]]));
    fs.writeFileSync(storeFile, JSON.stringify({ tickers: { '000010.KS': { corpCode: 'A', name: 'a' } }, sources: {}, companies: { A: { accMt: '12', reports: revenue } } }));
    const logs = [], run = (statements) => {
      if (statements) fs.writeFileSync(F.statementsFileOf(storeFile), JSON.stringify({ companies: { A: { reports: statements } } }));
      return R.main(['--store=' + storeFile, '--board-dir=' + day, '--out=' + out], (m) => logs.push(m)).summary.quarterCells;
    };
    assert.deepEqual(run(), { 'q4-unconfirmed': 1 });
    assert.ok(logs.some((l) => /^::warning::.*no statement store/.test(l)));
    assert.deepEqual(run(reports), { 'q4-unconfirmed': 1 });
    const again = (py) => ({ ...reports, '2026-11014': filing(X, { revenue: { v: 20, y: 50, py } }) });
    assert.deepEqual(run(again(25)), { 'q4-unconfirmed': 1 });
    assert.deepEqual(run(again(30)), { agree: 1 });
    assert.deepEqual(run({ ...again(30), '2025-11011': filing(X, { revenue: { v: 45 } }) }), { 'q4-unconfirmed': 1 }, 'the two stores hold another year');
    // a quarter the statement store withholds is no official value in the revenue part either
    pit.revenueQ = [10]; pit.revenueQEnds = ['2025-03-31'];
    fs.writeFileSync(path.join(day, 'x.json'), JSON.stringify({ cohort: { p: [{ ticker: '000010.KS', pit }] } }));
    assert.deepEqual(run(reports).agree, 1);
    const twoRows = filing(X, [by('revenue', { v: 10, y: 10 }, { account_nm: '제품매출' }), own('IS', '매출액', { v: 100, y: 100 })]);
    assert.deepEqual([run({ ...reports, '2025-11013': twoRows }).agree, logs.length > 0], [undefined, true]);
    run(again(30));
    const res = JSON.parse(fs.readFileSync(F.statementsFileOf(out), 'utf8'));
    assert.deepEqual([res.assumptions, res.unprovenIds, res.lines.revenue['2025-12-31'].value.listings], [X.ASSUMPTIONS, X.unprovenIds(), 1]);
    assert.deepEqual(res.termUnread, []);
    const noTerm = X.pickStatements([by('revenue', { v: 44 }, { thstrm_nm: '' })], 'CFS');
    run({ ...again(30), '2025-11011': [{ ...noTerm, confirmedBy: [] }] });
    assert.deepEqual(JSON.parse(fs.readFileSync(F.statementsFileOf(out), 'utf8')).termUnread, ['a']);
    assert.ok(logs.some((l) => /no growth of the year: 1 firms a$/.test(l)));
    assert.ok(logs.some((l) => l.includes(X.ASSUMPTIONS[0])) && logs.some((l) => l.includes(X.LINES.capex.ids[0])));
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

  await t('workflow: the statement store is committed with the revenue store, each on its own add line, and the self-check runs both tests; red on a copy without it', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'kr-dart-quarters.yml'), 'utf8').replace(/\r\n/g, '\n');
    const name = path.basename(F.statementsFileOf(F.LIVE_STORE));
    const line = `\n          git add external-data/exchange-quarters/${name} 2>/dev/null || true\n`;
    const guard = (text) => { const at = text.indexOf(line); assert.ok(at > 0 && at < text.indexOf('git commit -m "chore: kr-dart-quarters store')); };
    guard(wf);
    assert.ok(wf.includes('\n        run: node tests/kr-dart-quarters.test.js && node tests/kr-dart-statements.test.js\n'));
    assert.throws(() => guard(wf.replace(line, '\n')));
  });

  assert.deepEqual(hashes(), before, 'a live file changed during the test');
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
